import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();
describe("cloud configuration", () => {
  const env = {
    MARSCAL_COOKIE_SECRET: "test-cookie-secret-01234567890123456789",
    MARSCAL_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    MARSCAL_PUBLIC_URL: "https://tenant.example.com",
    DATABASE_URL: "postgres://localhost/marscal",
    OIDC_ISSUER: "https://idp.example.com",
    OIDC_CLIENT_ID: "marscal",
    OIDC_CLIENT_SECRET: "test",
  };
  it("leaves self-hosting unrestricted by default", () =>
    expect(loadConfig(env).cloud).toBeUndefined());
  it("refuses unbounded cloud signups and implicit administrator bootstrap", () => {
    expect(() => loadConfig({ ...env, MARSCAL_DEPLOYMENT: "cloud" })).toThrow("ALLOWED");
    expect(() =>
      loadConfig({
        ...env,
        MARSCAL_DEPLOYMENT: "cloud",
        MARSCAL_CLOUD_ALLOWED_DOMAINS: "example.com",
      }),
    ).toThrow("OIDC_ADMIN_GROUPS");
  });
});

describe.skipIf(!dbUp)("cloud hosting controls", () => {
  let h: Harness;
  let admin: ReturnType<typeof client>;
  let member: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  let ownerId: string;
  let memberId: string;
  let eventId: string;
  let token: string;
  let bookingUid: string;
  let key: string;
  const at = (hour: string) => `${upcomingMonday()}T${hour}:00.000Z`;
  beforeAll(async () => {
    h = await createHarness({
      config: { cloud: { allowedEmails: [], allowedDomains: ["example.com"], hostLimit: 10 } },
    });
    admin = client(
      h,
      await h.login({ subject: "owner", email: "owner@example.com", groups: ["marscal-admins"] }),
    );
    member = client(h, await h.login({ subject: "member", email: "member@example.com" }));
    guest = client(h);
    ownerId = (await admin("GET", "/api/me")).body.id;
    memberId = (await member("GET", "/api/me")).body.id;
    const e = await member("POST", "/api/event-types", {
      slug: "cloud-demo",
      title: "Cloud demo",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
    });
    expect(e.status).toBe(201);
    eventId = e.body.id;
  });
  afterAll(() => h?.close());
  it("identifies managed cloud before sign-in so its service documents can be shown", async () => {
    const config = await guest("GET", "/api/auth/config");
    expect(config.status).toBe(200);
    expect(config.body.deployment).toBe("cloud");
  });

  it("requires an administrator and books only the retained host on Personal", async () => {
    expect((await member("GET", "/api/cloud")).status).toBe(403);
    const plan = await admin("GET", "/api/cloud");
    expect(plan.body).toMatchObject({
      status: "personal",
      memberCount: 2,
      pendingInvitations: 0,
      memberLimit: 10,
      paymentsConnected: false,
      monthlyUnitCents: 1200,
      annualUnitCents: 12000,
      billingInterval: "year",
      totalCents: 24000,
    });
    const bookable = Object.fromEntries(
      plan.body.members.map((u: { id: string; bookable: boolean }) => [u.id, u.bookable]),
    );
    expect(bookable).toEqual({ [ownerId]: true, [memberId]: false });
    const b = await guest("POST", "/api/public/bookings", {
      eventTypeId: eventId,
      start: at("09:00"),
      attendee: { name: "Guest", email: "guest@outside.test", timezone: "UTC" },
    });
    expect(b.status).toBe(409);
  });
  it("saves the billing preference directly and retires host selection", async () => {
    expect((await member("PUT", "/api/cloud/billing", { billingInterval: "month" })).status).toBe(
      403,
    );
    expect(
      (await admin("PUT", "/api/cloud/billing", { billingInterval: "month", memberIds: [] }))
        .status,
    ).toBe(400);
    const saved = await admin("PUT", "/api/cloud/billing", { billingInterval: "month" });
    expect(saved.body).toMatchObject({
      billingInterval: "month",
      memberCount: 2,
      totalCents: 2400,
    });
    expect(saved.body.revision).toBeGreaterThan(0);
    expect(
      (await admin("POST", "/api/cloud/quotes", { memberIds: [], billingInterval: "year" })).status,
    ).toBe(404);
    expect((await admin("PUT", "/api/cloud/billing", { billingInterval: "year" })).status).toBe(
      200,
    );
  });
  it("starts one 14-day trial even under concurrent requests", async () => {
    const attempts = await Promise.all([
      admin("POST", "/api/cloud/trial"),
      admin("POST", "/api/cloud/trial"),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    const plan = (await admin("GET", "/api/cloud")).body;
    expect(plan.status).toBe("trial");
    expect(Date.parse(plan.trialEndsAt) - Date.now()).toBeGreaterThan(13.9 * 86400000);
    expect(plan.canStartTrial).toBe(false);
    expect(plan.members.every((u: { bookable: boolean }) => u.bookable)).toBe(true);
    const createdKey = await member("POST", "/api/api-keys", { name: "test" });
    expect(createdKey.status).toBe(201);
    key = createdKey.body.key;
  });
  it("counts a person provisioned through SCIM as an active, bookable member", async () => {
    const imported = await h.app.inject({
      method: "POST",
      url: "/scim/v2/Users",
      headers: { authorization: "Bearer scim-test-token" },
      payload: {
        userName: "imported@example.com",
        name: { givenName: "Imported" },
        active: true,
        emails: [{ value: "imported@example.com", primary: true }],
      },
    });
    expect(imported.statusCode).toBe(201);
    const plan = (await admin("GET", "/api/cloud")).body;
    expect(plan).toMatchObject({ memberCount: 3, totalCents: 36000 });
    expect(
      plan.members.find((u: { email: string }) => u.email === "imported@example.com"),
    ).toMatchObject({ bookable: true });
  });
  it("authenticates an already linked SSO identity without relying on email verification", async () => {
    const session = await h.login({
      subject: "owner",
      email: "owner@example.com",
      groups: ["marscal-admins"],
      emailVerified: false,
    });
    expect((await client(h, session)("GET", "/api/cloud")).status).toBe(200);
  });
  it("requires verified email for new SSO identities, including SCIM links", async () => {
    for (const email of ["new@example.com", "imported@example.com", "owner@example.com"])
      await expect(
        h.login({ subject: "unverified-new", email, emailVerified: false }),
      ).rejects.toThrow("organisation_access_denied");
    expect(
      (await h.db.query("SELECT oidc_subject FROM users WHERE email = 'imported@example.com'"))
        .rows[0].oidc_subject,
    ).toBeNull();
  });
  it("rejects issuer substitutions and unverified changes to a linked identity's email", async () => {
    await expect(
      h.login({
        subject: "owner",
        issuer: "http://other-idp.test",
        email: "owner@example.com",
        emailVerified: false,
      }),
    ).rejects.toThrow("organisation_access_denied");
    await expect(
      h.login({ subject: "owner", email: "changed@example.com", emailVerified: false }),
    ).rejects.toThrow("organisation_access_denied");
    expect(
      (await h.db.query("SELECT email FROM users WHERE id = $1", [ownerId])).rows[0].email,
    ).toBe("owner@example.com");
  });
  it("lets every member take bookings during a trial", async () => {
    const b = await guest("POST", "/api/public/bookings", {
      eventTypeId: eventId,
      start: at("09:00"),
      attendee: { name: "Guest", email: "guest@outside.test", timezone: "UTC" },
    });
    expect(b.status).toBe(201);
    token = b.body.manageToken;
    bookingUid = b.body.uid;
  });
  it("expires without charging, preserves existing bookings and returns to the Personal host", async () => {
    await h.db.query("UPDATE cloud_settings SET trial_ends_at = now() - interval '1 second'");
    const plan = (await admin("GET", "/api/cloud")).body;
    expect(plan).toMatchObject({
      status: "expired",
      teamFeatures: false,
      paymentsConnected: false,
    });
    expect(
      plan.members
        .filter((u: { bookable: boolean }) => u.bookable)
        .map((u: { id: string }) => u.id),
    ).toEqual([ownerId]);
    expect(
      (
        await guest("POST", "/api/public/bookings", {
          eventTypeId: eventId,
          start: at("11:00"),
          attendee: { name: "Guest", email: "guest@outside.test", timezone: "UTC" },
        })
      ).status,
    ).toBe(409);
    expect((await admin("POST", "/api/cloud/trial")).status).toBe(409);
    expect((await admin("POST", "/api/teams", { slug: "blocked", name: "Blocked" })).status).toBe(
      403,
    );
    expect((await client(h, key)("GET", "/api/bookings")).status).toBe(403);
    expect((await guest("GET", `/api/public/bookings/${bookingUid}?token=${token}`)).status).toBe(
      200,
    );
    expect(
      (await guest("POST", `/api/public/bookings/${bookingUid}/cancel`, { token })).status,
    ).toBe(204);
  });
  it("does not admit identities from a different organisation", async () => {
    await expect(
      h.login({ subject: "outsider", email: "outsider@elsewhere.test" }),
    ).rejects.toThrow("login failed");
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'outsider@elsewhere.test'")).rowCount,
    ).toBe(0);
    const start = await guest("POST", "/api/auth/email/start", {
      email: "outsider@elsewhere.test",
    });
    expect(start.body).toEqual({ sent: true });
    expect(
      (await h.db.query("SELECT 1 FROM login_codes WHERE email = 'outsider@elsewhere.test'"))
        .rowCount,
    ).toBe(0);
  });
  it("stops counting a disabled member and counts them again when re-enabled", async () => {
    await h.db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [memberId]);
    expect((await admin("GET", "/api/cloud")).body.memberCount).toBe(2);
    await h.db.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [memberId]);
    expect((await admin("GET", "/api/cloud")).body.memberCount).toBe(3);
  });
});

describe.skipIf(!dbUp)("operator-granted cloud Team with public signup gated", () => {
  let h: Harness;
  let admin: ReturnType<typeof client>;
  beforeAll(async () => {
    h = await createHarness({
      config: {
        cloud: {
          allowedEmails: [],
          allowedDomains: ["example.com"],
          hostLimit: 10,
          teamAccessUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
        },
      },
    });
    admin = client(
      h,
      await h.login({
        subject: "operator",
        email: "owner@example.com",
        groups: ["marscal-admins"],
      }),
    );
    h.config.waitlistOnly = true;
  });
  afterAll(() => h?.close());
  it("exposes the cloud plan, preserves operator login and accepts waitlist responses", async () => {
    const session = await h.login({
      subject: "operator",
      email: "owner@example.com",
      groups: ["marscal-admins"],
      emailVerified: false,
    });
    expect((await client(h, session)("GET", "/api/me")).body.deployment).toBe("cloud");
    expect((await admin("GET", "/api/cloud")).body).toMatchObject({
      status: "team",
      teamFeatures: true,
      canStartTrial: false,
      trialEndsAt: null,
      memberCount: 1,
      paymentsConnected: false,
    });
    const form = await admin("POST", "/api/routing-forms", {
      slug: "waitlist",
      name: "Waitlist",
      fields: [{ id: "email", label: "Email", type: "email", required: true }],
      routes: [],
      fallback: { type: "message", message: "Thanks" },
    });
    expect(form.status).toBe(201);
    expect(
      (
        await client(h)("POST", "/api/public/forms/waitlist", {
          responses: { email: "waiting@outside.test" },
        })
      ).status,
    ).toBe(200);
    await expect(
      h.login({ subject: "new", email: "new@example.com", groups: ["marscal-admins"] }),
    ).rejects.toThrow("waitlist_only");
  });
});

describe.skipIf(!dbUp)("cloud member limit", () => {
  let h: Harness;
  let admin: ReturnType<typeof client>;
  let memberId: string;
  beforeAll(async () => {
    h = await createHarness({
      config: {
        cloud: {
          allowedEmails: [],
          allowedDomains: ["example.com"],
          hostLimit: 2,
          teamAccessUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
        },
      },
    });
    admin = client(
      h,
      await h.login({ subject: "owner", email: "owner@example.com", groups: ["marscal-admins"] }),
    );
    const member = client(h, await h.login({ subject: "member", email: "member@example.com" }));
    memberId = (await member("GET", "/api/me")).body.id;
  });
  afterAll(() => h?.close());
  it("blocks sign ins and invitations beyond MARSCAL_CLOUD_HOST_LIMIT", async () => {
    expect((await admin("GET", "/api/cloud")).body).toMatchObject({
      memberCount: 2,
      memberLimit: 2,
    });
    await expect(h.login({ subject: "third", email: "third@example.com" })).rejects.toThrow(
      "member_limit",
    );
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'third@example.com'")).rowCount,
    ).toBe(0);
    const invite = await admin("POST", "/api/invitations", { email: "guest@external.test" });
    expect(invite.status).toBe(403);
    expect(invite.body.error).toBe("member_limit");
    // Existing members keep signing in at the limit.
    await expect(h.login({ subject: "member", email: "member@example.com" })).resolves.toBeTruthy();
  });
  it("lets a pending invitation reserve a freed seat until it is revoked", async () => {
    expect((await admin("PATCH", `/api/admin/users/${memberId}`, { disabled: true })).status).toBe(
      200,
    );
    const invite = await admin("POST", "/api/invitations", { email: "guest@external.test" });
    expect(invite.status).toBe(201);
    expect((await admin("GET", "/api/cloud")).body).toMatchObject({
      memberCount: 1,
      pendingInvitations: 1,
    });
    await expect(h.login({ subject: "third", email: "third@example.com" })).rejects.toThrow(
      "member_limit",
    );
    const reenabled = await admin("PATCH", `/api/admin/users/${memberId}`, { disabled: false });
    expect(reenabled.status).toBe(403);
    expect(reenabled.body.error).toBe("member_limit");
    expect((await admin("DELETE", `/api/invitations/${invite.body.id}`)).status).toBe(204);
    expect((await admin("PATCH", `/api/admin/users/${memberId}`, { disabled: false })).status).toBe(
      200,
    );
  });
  it("rejects SCIM provisioning beyond the limit", async () => {
    const imported = await h.app.inject({
      method: "POST",
      url: "/scim/v2/Users",
      headers: { authorization: "Bearer scim-test-token" },
      payload: {
        userName: "imported@example.com",
        active: true,
        emails: [{ value: "imported@example.com", primary: true }],
      },
    });
    expect(imported.statusCode).toBe(403);
    expect((await admin("GET", "/api/cloud")).body.memberCount).toBe(2);
  });
});
