import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { LEGAL_VERSION } from "@marscal/contracts";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type TypedApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { installShared } from "./db/shared.js";
import { MemoryMailer } from "./notifications/mailer.js";
import { adminUrl, client, databaseAvailable } from "./test/harness.js";
import { fixture, settings } from "./test/stripe-fixture.js";

describe.skipIf(!(await databaseAvailable()))("shared service, billing", () => {
  const name = `billing_${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  const admin = createPool(adminUrl);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const owner = createPool(target.href);
  target.username = name;
  target.password = password;
  const runtime = new pg.Pool({ connectionString: target.href, max: 3 });
  const mailer = new MemoryMailer();
  const { fake, sdk } = fixture();
  let app: TypedApp;

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
    await installShared(owner, name);
    const config = loadConfig({
      DATABASE_URL: target.href,
      MARSCAL_PUBLIC_URL: "https://cloud.example.test",
      MARSCAL_DEPLOYMENT: "shared",
      MARSCAL_COOKIE_SECRET: randomBytes(32).toString("hex"),
      MARSCAL_METRICS_TOKEN: randomBytes(32).toString("hex"),
      MARSCAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      MARSCAL_WAITLIST_ONLY: "false",
      MARSCAL_EMAIL_LOGIN: "true",
      SMTP_HOST: "mail.example.test",
      MARSCAL_STRIPE_MODE: "sandbox",
      MARSCAL_STRIPE_SANDBOX_ID: settings.account,
      MARSCAL_STRIPE_TEST_KEY: settings.key,
      MARSCAL_STRIPE_WEBHOOK_SECRET: settings.webhookSecret,
      MARSCAL_STRIPE_PORTAL_CONFIGURATION: settings.portal,
    });
    app = await buildApp({
      db: runtime,
      config,
      mailer,
      logger: false,
      rateLimit: false,
      stripeClient: sdk,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await Promise.all([owner.end(), runtime.end()]);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`DROP ROLE IF EXISTS ${name}`);
    await admin.end();
  });

  async function member(email: string) {
    await client({ app })("POST", "/api/auth/email/start", { email });
    const code = mailer.sent.findLast((m) => m.to === email)?.subject.match(/\d{6}/)?.[0];
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/email/verify",
      payload: { email, code, acceptTerms: LEGAL_VERSION },
    });
    const cookie = res.cookies.find((c) => c.name === "marscal_session")?.value;
    assert(cookie, res.body);
    const request = client({ app }, cookie);
    return { cookie, request, plan: async () => (await request("GET", "/api/cloud")).body };
  }
  async function deliver(id: string, type: string, object: object, session?: string) {
    const payload = JSON.stringify({ id, type, livemode: false, data: { object } });
    const res = await app.inject({
      method: "POST",
      url: "/api/cloud/stripe/webhook",
      headers: {
        "content-type": "application/json",
        "stripe-signature": sdk.webhooks.generateTestHeaderString({
          payload,
          secret: settings.webhookSecret,
        }),
      },
      cookies: session ? { marscal_session: session } : {},
      payload,
    });
    return res.statusCode;
  }

  it("bills one organisation through its whole subscription and never changes the other", async () => {
    const [a, b] = [await member("ada@acme.test"), await member("bob@globex.test")];
    const untouched = await b.plan();
    ok(await a.request("PUT", "/api/cloud/billing", { billingInterval: "month" }));
    const order = { quantity: 2, billingInterval: "month", revision: (await a.plan()).revision };
    // Upgrade straight from Personal: no trial and no new workspace.
    const checkout = await a.request("POST", "/api/cloud/checkout", order);
    ok(checkout);
    expect((await a.plan()).teamFeatures).toBe(false);

    fake.paid = true;
    // A subscription can be announced first. Its metadata alone selects nobody.
    expect(await deliver("evt_early", "customer.subscription.created", fake.sub)).toBe(204);
    expect((await a.plan()).teamFeatures).toBe(false);
    expect(await deliver("evt_other", "checkout.session.completed", { id: "cs_unknown" })).toBe(
      204,
    );
    // The browser session on the request belongs to the other organisation.
    const done = { id: fake.open.id };
    expect(await deliver("evt_done", "checkout.session.completed", done, b.cookie)).toBe(204);
    expect(await a.plan()).toMatchObject({ status: "team", teamFeatures: true, memberLimit: 2 });

    const reads = fake.reads;
    expect(await deliver("evt_done", "checkout.session.completed", done)).toBe(204);
    expect(fake.reads).toBe(reads);
    expect(await deliver("evt_forged", "invoice.paid", { id: "in_x", customer: "cus_other" })).toBe(
      204,
    );

    // The portal opens only for the organisation that has a customer.
    ok(await a.request("POST", "/api/cloud/portal", {}));
    expect((await b.request("POST", "/api/cloud/portal", {})).status).toBe(409);

    // A renewal arrives by customer and moves only this organisation's paid period.
    const item = fake.sub.items.data[0];
    assert(item);
    item.current_period_start = item.current_period_end;
    item.current_period_end += 31 * 86400;
    fake.line.period = { start: item.current_period_start, end: item.current_period_end };
    const renewal = { id: "in_paid", customer: "cus_team" };
    expect(await deliver("evt_renewed", "invoice.paid", renewal, b.cookie)).toBe(204);
    expect((await a.plan()).payments.paidUntil).toBe(
      new Date(item.current_period_end * 1000).toISOString(),
    );
    expect(await b.plan()).toEqual(untouched);

    // Metadata naming this order does not attach a stranger's subscription.
    const stranger = { ...fake.sub, id: "sub_other", customer: "cus_other" };
    expect(await deliver("evt_meta", "customer.subscription.deleted", stranger)).toBe(204);
    expect((await a.plan()).teamFeatures).toBe(true);

    fake.sub.status = "canceled";
    expect(await deliver("evt_end", "customer.subscription.deleted", { id: "sub_team" })).toBe(204);
    expect(await a.plan()).toMatchObject({ teamFeatures: false, memberLimit: 1 });
    // A late success cannot bring the subscription back.
    expect(await deliver("evt_late", "invoice.paid", { id: "in_paid", customer: "cus_team" })).toBe(
      204,
    );
    expect((await a.plan()).teamFeatures).toBe(false);
    expect(await b.plan()).toEqual(untouched);
    const { rows } = await owner.query("SELECT DISTINCT workspace_id FROM stripe_events");
    expect(rows).toHaveLength(1);
  });

  it("does not let two organisations hold the same Stripe customer", async () => {
    await expect(
      owner.query("UPDATE cloud_settings SET stripe_customer = 'cus_team'"),
    ).rejects.toMatchObject({ code: "23505" });
  });

  const ok = (res: { status: number; body: unknown }) =>
    expect(res.status, JSON.stringify(res.body)).toBe(200);
});
