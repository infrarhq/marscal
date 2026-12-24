import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { client, createHarness, databaseAvailable } from "../test/harness.js";
import { fixture, settings } from "../test/stripe-fixture.js";
import { StripeBilling } from "./stripe.js";

const cloud = {
  stripe: settings,
  hostLimit: 4,
  allowedEmails: [],
  allowedDomains: ["example.com"],
};
const env = {
  MARSCAL_DEPLOYMENT: "cloud",
  MARSCAL_CLOUD_ALLOWED_DOMAINS: "example.com",
  MARSCAL_EMAIL_LOGIN: "true",
  MARSCAL_ADMIN_EMAILS: "owner@example.com",
  SMTP_HOST: "localhost",
  MARSCAL_COOKIE_SECRET: "c".repeat(32),
  MARSCAL_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
  DATABASE_URL: "postgres://localhost/example",
  MARSCAL_PUBLIC_URL: "https://cloud.example.com",
  MARSCAL_STRIPE_MODE: "sandbox",
  MARSCAL_STRIPE_SANDBOX_ID: settings.account,
  MARSCAL_STRIPE_TEST_KEY: settings.key,
  MARSCAL_STRIPE_WEBHOOK_SECRET: settings.webhookSecret,
  MARSCAL_STRIPE_PORTAL_CONFIGURATION: settings.portal,
};
it("enables only test billing with a matching account, portal and active tax registration", async () => {
  expect(loadConfig(env).cloud?.stripe).toEqual(settings);
  for (const override of [
    { MARSCAL_STRIPE_TEST_KEY: "sk_live_example" },
    { MARSCAL_STRIPE_MODE: "live" },
    { MARSCAL_STRIPE_WEBHOOK_SECRET: "" },
    { MARSCAL_DEPLOYMENT: "self_hosted" },
    { MARSCAL_CLOUD_TEAM_ACCESS_UNTIL: "2030-01-01" },
    { MARSCAL_PUBLIC_URL: "http://untrusted.test" },
  ])
    expect(() => loadConfig({ ...env, ...override })).toThrow();
  const { fake, sdk } = fixture();
  await expect(
    StripeBilling.connect({ ...settings, account: "acct_other" }, "http://localhost", sdk),
  ).rejects.toThrow("Marscal Stripe account");
  // Live needs its own settings, and never accepts what belongs to the sandbox.
  const live = {
    ...env,
    MARSCAL_STRIPE_MODE: "live",
    MARSCAL_STRIPE_ACCOUNT_ID: settings.account,
    MARSCAL_STRIPE_LIVE_KEY: "rk_live_example",
  };
  const liveSettings = loadConfig(live).cloud?.stripe;
  expect(liveSettings).toEqual({ ...settings, live: true, key: "rk_live_example" });
  expect(() => loadConfig({ ...live, MARSCAL_PUBLIC_URL: "http://localhost" })).toThrow("HTTPS");
  expect(() => loadConfig({ ...live, MARSCAL_STRIPE_LIVE_KEY: settings.key })).toThrow("live");
  await expect(
    StripeBilling.connect(
      { ...settings, live: true, key: "rk_live_example" },
      "https://x.test",
      sdk,
    ),
  ).rejects.toThrow("product and prices");
  fake.registered = false;
  await expect(StripeBilling.connect(settings, "http://localhost", sdk)).rejects.toThrow(
    "registration",
  );
});

describe.skipIf(!(await databaseAvailable()))("dedicated subscription lifecycle", () => {
  it("only exposes payment routes on explicitly enabled dedicated instances", async () => {
    const h = await createHarness();
    try {
      const guest = client(h);
      for (const route of ["checkout", "checkout/discard", "portal", "stripe/webhook"])
        expect((await guest("POST", `/api/cloud/${route}`, {})).status).toBe(404);
    } finally {
      await h.close();
    }
  });

  it("reserves invited seats during checkout and keeps trial access after abandonment", async () => {
    const { fake, sdk } = fixture();
    const h = await createHarness({ config: { cloud }, stripeClient: sdk });
    try {
      const owner = client(
        h,
        await h.login({ email: "owner@example.com", subject: "owner", groups: ["marscal-admins"] }),
      );
      await owner("POST", "/api/cloud/trial");
      expect((await owner("POST", "/api/invitations", { email: "next@example.com" })).status).toBe(
        201,
      );
      const plan = async () => (await owner("GET", "/api/cloud")).body;
      const before = await plan();
      expect(before).toMatchObject({ status: "trial", pendingInvitations: 1, totalCents: 24000 });
      const order = { revision: before.revision, quantity: 2, billingInterval: "year" };
      expect((await owner("POST", "/api/cloud/checkout", { ...order, quantity: 1 })).status).toBe(
        409,
      );
      expect((await owner("POST", "/api/cloud/checkout", order)).status).toBe(200);
      expect(fake.requests[0]?.get("line_items[0][price]")).toBe("price_year");
      expect((await owner("POST", "/api/invitations", { email: "extra@example.com" })).status).toBe(
        403,
      );
      expect(
        (
          await owner("POST", "/api/cloud/checkout/discard", {
            ...order,
            revision: (await plan()).revision,
          })
        ).status,
      ).toBe(204);
      expect(await plan()).toMatchObject({
        status: "trial",
        trialEndsAt: before.trialEndsAt,
        memberLimit: 4,
      });
    } finally {
      await h.close();
    }
  });

  it("binds the selected seats and period, applies only verified payments once, and recovers from late events", async () => {
    const { fake, sdk } = fixture();
    const h = await createHarness({ config: { cloud }, stripeClient: sdk });
    try {
      const health = await h.app.inject({ url: "/healthz" });
      expect(health.headers["content-security-policy"]).toContain("upgrade-insecure-requests");
      const admin = client(
        h,
        await h.login({ subject: "a", email: "owner@example.com", groups: ["marscal-admins"] }),
      );
      const member = client(h, await h.login({ subject: "b", email: "b@example.com" }));
      const overview = async () => (await admin("GET", "/api/cloud")).body;
      const save = async (billingInterval: string) =>
        admin("PUT", "/api/cloud/billing", { billingInterval });
      const plan = (await save("month")).body;
      const request = { quantity: 2, billingInterval: "month", revision: plan.revision };
      const checkout = "/api/cloud/checkout";
      const portal = "/api/cloud/portal";
      expect((await client(h)("POST", checkout, request)).status).toBe(401);
      expect((await member("POST", checkout, request)).status).toBe(403);
      expect((await admin("POST", portal, {})).status).toBe(409);
      expect((await admin("POST", checkout, { ...request, customer: "cus_other" })).status).toBe(
        400,
      );
      for (const override of [
        { quantity: 1 },
        { quantity: 5 },
        { billingInterval: "year" },
        { revision: plan.revision + 1 },
      ])
        expect((await admin("POST", checkout, { ...request, ...override })).status).toBe(409);
      expect(fake.requests).toHaveLength(0);
      fake.failCreate = true;
      expect((await admin("POST", checkout, request)).status).toBe(503);
      fake.failCreate = false;
      const started = await Promise.all([
        admin("POST", checkout, request),
        admin("POST", checkout, request),
      ]);
      for (const result of started) expect(result.body).toEqual({ url: fake.open.url });
      expect(fake.keys.size).toBe(1);
      expect(new Set(fake.requests.map((params) => params.toString())).size).toBe(1);
      expect(fake.requests[0]?.get("integration_identifier")).toMatch(/^marscal_team_[a-z]{8}$/);
      expect([...fake.keys][0]).toMatch(/^marscal-order-/);
      expect(fake.sub.metadata.marscal_order).toBe(fake.open.client_reference_id);
      expect(Object.fromEntries(fake.requests[0] ?? [])).toMatchObject({
        "line_items[0][price]": "price_month",
        "line_items[0][quantity]": "2",
        "automatic_tax[enabled]": "true",
        "tax_id_collection[enabled]": "true",
        mode: "subscription",
        success_url: "http://marscal.test/app/billing?checkout=return",
      });
      expect((await save("year")).status).toBe(409);
      expect((await admin("GET", "/api/cloud?checkout=return")).body.teamFeatures).toBe(false);
      expect((await admin("POST", "/api/cloud/trial")).status).toBe(409);
      const deliver = async (
        id: string,
        type = "checkout.session.completed",
        object: object = { id: fake.open.id },
        bad = false,
        live = false,
      ) => {
        const payload = JSON.stringify({ id, type, livemode: live, data: { object } }, null, 2);
        const signature = sdk.webhooks.generateTestHeaderString({
          payload,
          secret: settings.webhookSecret,
        });
        const result = await h.app.inject({
          method: "POST",
          url: "/api/cloud/stripe/webhook",
          headers: { "content-type": "application/json", "stripe-signature": signature },
          payload: bad ? `${payload} ` : payload,
        });
        return result.statusCode;
      };
      expect(await deliver("evt_1")).toBe(503);
      fake.paid = true;
      expect(await deliver("evt_bad", undefined, undefined, true)).toBe(400);
      expect(await deliver("evt_live", undefined, undefined, false, true)).toBe(400);
      expect(await deliver("evt_other", undefined, { id: "cs_test_other" })).toBe(204);
      expect((await overview()).teamFeatures).toBe(false);
      fake.failRead = true;
      expect(await deliver("evt_1")).toBe(503);
      fake.failRead = false;
      fake.invoice.status = "open";
      expect(await deliver("evt_1")).toBe(204);
      expect((await overview()).teamFeatures).toBe(false);
      fake.invoice.status = "paid";
      fake.line.quantity = 1;
      const notify = (id: string) =>
        deliver(id, "invoice.paid", { id: "in_paid", customer: "cus_team" });
      expect(await notify("evt_mismatch")).toBe(204);
      expect((await overview()).teamFeatures).toBe(false);
      fake.line.quantity = 2;
      // Bookings take this same share lock. Simulate a booking during Stripe I/O.
      fake.onRead = async () => {
        await h.db.query("SELECT id FROM cloud_settings WHERE id FOR SHARE NOWAIT");
      };
      const reads = fake.reads;
      expect(await Promise.all([notify("evt_2"), notify("evt_2")])).toEqual([204, 204]);
      expect(fake.reads).toBe(reads + 1);
      expect(await overview()).toMatchObject({
        teamFeatures: true,
        status: "team",
        memberLimit: 2,
        paymentsConnected: true,
        payments: { status: "active", quantity: 2, portalAvailable: true, cancelAtEnd: false },
      });
      expect((await admin("POST", checkout, request)).status).toBe(409);
      expect((await admin("POST", "/api/invitations", { email: "c@example.com" })).status).toBe(
        403,
      );
      expect((await member("POST", portal, {})).status).toBe(403);
      expect((await admin("POST", portal, { customer: "cus_other" })).status).toBe(400);
      const apiKey = (await admin("POST", "/api/api-keys", { name: "billing-test" })).body.key;
      expect(apiKey).toMatch(/^mcal_/);
      expect((await client(h, apiKey)("POST", portal, {})).status).toBe(403);
      expect((await admin("POST", portal, {})).status).toBe(200);
      expect(Object.fromEntries(fake.portals[0] ?? [])).toEqual({
        configuration: settings.portal,
        customer: "cus_team",
        return_url: "http://marscal.test/app/billing",
      });
      const item = fake.sub.items.data[0];
      if (!item) throw new Error("Missing test item");
      item.current_period_start = item.current_period_end;
      item.current_period_end += 31 * 86400;
      await notify("evt_unmatched_renewal");
      expect((await overview()).teamFeatures).toBe(false);
      fake.line.period = { start: item.current_period_start, end: item.current_period_end };
      await notify("evt_renewed");
      expect((await overview()).payments.paidUntil).toBe(
        new Date(item.current_period_end * 1000).toISOString(),
      );
      fake.sub.status = "past_due";
      await deliver("evt_3", "invoice.payment_failed", { customer: "cus_team" });
      expect(await overview()).toMatchObject({
        teamFeatures: false,
        payments: { status: "past_due" },
      });
      fake.sub.status = "active";
      fake.sub.cancel_at_period_end = true;
      await notify("evt_4");
      expect(await overview()).toMatchObject({
        teamFeatures: true,
        payments: { cancelAtEnd: true },
      });
      await h.db.query("UPDATE cloud_settings SET stripe_paid_until=now()-interval '1 second'");
      expect((await overview()).teamFeatures).toBe(false);
      fake.sub.status = "canceled";
      expect(await deliver("evt_5", "customer.subscription.deleted", { id: "sub_team" })).toBe(204);
      await notify("evt_late_paid");
      expect(await overview()).toMatchObject({
        teamFeatures: false,
        payments: { status: "canceled", quantity: null, portalAvailable: true },
      });
      expect(JSON.stringify(await overview())).not.toContain("cus_team");
    } finally {
      await h.close();
    }
  });
  it("resumes or discards an abandoned checkout without losing the free account", async () => {
    const { fake, sdk } = fixture();
    const h = await createHarness({
      config: { cloud, publicUrl: "http://127.0.0.1:39767" },
      stripeClient: sdk,
    });
    try {
      const health = await h.app.inject({ url: "/healthz" });
      expect(health.headers["content-security-policy"]).not.toContain("upgrade-insecure-requests");
      const owner = client(
        h,
        await h.login({ email: "owner@example.com", subject: "owner", groups: ["marscal-admins"] }),
      );
      const plan = async () => (await owner("GET", "/api/cloud")).body;
      const initial = await plan();
      const order = { quantity: 3, billingInterval: "year", revision: initial.revision };
      expect((await owner("POST", "/api/cloud/checkout", order)).status).toBe(200);
      expect((await owner("POST", "/api/cloud/checkout", order)).status).toBe(200);
      expect(fake.requests.length).toBe(1);
      expect((await owner("POST", "/api/cloud/checkout/discard", order)).status).toBe(409);
      const revision = (await plan()).revision;
      expect(
        (await owner("POST", "/api/cloud/checkout/discard", { ...order, revision })).status,
      ).toBe(204);
      expect(fake.open.status).toBe("expired");
      expect(await plan()).toMatchObject({
        status: "personal",
        teamFeatures: false,
        memberLimit: 4,
        payments: { status: "expired", portalAvailable: false },
      });
    } finally {
      await h.close();
    }
  });
});
