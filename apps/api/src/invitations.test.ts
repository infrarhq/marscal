import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("optional setup and member invitations", () => {
  let h: Harness;
  let owner: ReturnType<typeof client>;
  let member: ReturnType<typeof client>;
  let teamId: string;
  const codeFor = (email: string) => {
    const code = h.mailer.sent.findLast((m) => m.to === email)?.subject.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error("Missing test login code");
    return code;
  };
  beforeAll(async () => {
    h = await createHarness({
      config: {
        cloud: {
          allowedEmails: [],
          allowedDomains: ["example.com"],
          hostLimit: 20,
          teamAccessUntil: undefined,
        },
      },
    });
    owner = client(
      h,
      await h.login({ subject: "owner", email: "owner@example.com", groups: ["marscal-admins"] }),
    );
    member = client(h, await h.login({ subject: "member", email: "member@example.com" }));
    h.config.waitlistOnly = true;
  });
  afterAll(() => h?.close());

  it("persists optional setup dismissal and lets the user reopen it, without a plan change", async () => {
    expect((await owner("GET", "/api/me")).body.setupDismissed).toBe(false);
    expect((await owner("PATCH", "/api/me", { setupDismissed: true })).body.setupDismissed).toBe(
      true,
    );
    expect((await owner("GET", "/api/cloud")).body.memberCount).toBe(2);
    expect((await owner("PATCH", "/api/me", { setupDismissed: false })).body.setupDismissed).toBe(
      false,
    );
  });
  it("requires Team access and an administrator before inviting", async () => {
    expect((await owner("GET", "/api/invitations")).body.available).toBe(false);
    const denied = await owner("POST", "/api/invitations", { email: "first@external.test" });
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe("team_plan_required");
    expect((await owner("POST", "/api/cloud/trial", {})).status).toBe(200);
    expect(
      (await member("POST", "/api/invitations", { email: "first@external.test" })).status,
    ).toBe(403);
    expect((await client(h)("GET", "/api/invitations")).status).toBe(401);
    teamId = (await owner("POST", "/api/teams", { name: "Sales", slug: "sales" })).body.id;
  });
  it("queues an invitation without creating an account, then admits only its verified address", async () => {
    const before = h.mailer.sent.length;
    const result = await owner("POST", "/api/invitations", {
      email: "COLLEAGUE@external.test",
      teamId,
    });
    expect(result.status).toBe(201);
    expect(result.body.email).toBe("colleague@external.test");
    expect(h.mailer.sent).toHaveLength(before);
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'colleague@external.test'")).rowCount,
    ).toBe(0);
    await h.drain();
    const mail = h.mailer.sent.findLast((m) => m.to === "colleague@external.test");
    if (!mail) throw new Error("Missing invitation email");
    expect(mail.subject).toContain("You're invited to");
    expect(mail.text).toContain("7 days");
    expect(mail.html).toContain("email=colleague%40external.test");
    const guest = client(h);
    await guest("POST", "/api/auth/email/start", { email: "colleague@external.test" });
    const accepted = await guest("POST", "/api/auth/email/verify", {
      email: "colleague@external.test",
      code: codeFor("colleague@external.test"),
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe("signed_in");
    const sessions = await h.db.query(
      "SELECT u.id, u.is_admin, u.invited_at, m.role FROM users u LEFT JOIN team_members m ON m.user_id = u.id WHERE u.email = 'colleague@external.test'",
    );
    expect(sessions.rows[0]).toMatchObject({ is_admin: false, role: "member" });
    expect(sessions.rows[0].invited_at).toBeTruthy();
    const auth = accepted.headers["set-cookie"] as string;
    const invited = client(h, auth.split(";")[0]?.slice("marscal_session=".length));
    expect((await invited("GET", "/api/me")).status).toBe(200);
    const cloud = (await owner("GET", "/api/cloud")).body;
    expect(
      cloud.members.find((m: { email: string }) => m.email === "colleague@external.test"),
    ).toMatchObject({ bookable: true });
    // Each accepted invitation is one more paid user on Team.
    expect(cloud).toMatchObject({ memberCount: 3, totalCents: 3 * 12000 });
    const event = await invited("POST", "/api/event-types", {
      slug: "hello",
      title: "Hello",
      durationMinutes: 30,
    });
    expect(event.status).toBe(201);
    const day = upcomingMonday();
    const slots = await client(h)(
      "GET",
      `/api/public/slots?eventTypeId=${event.body.id}&start=${day}T00:00:00Z&end=${day}T23:00:00Z`,
    );
    expect(slots.status).toBe(200);
    expect(slots.body.slots.length).toBeGreaterThan(0);
    const invitations = (await owner("GET", "/api/invitations")).body.invitations;
    expect(
      invitations.find((i: { email: string }) => i.email === "colleague@external.test").acceptedAt,
    ).toBeTruthy();
    expect((await owner("DELETE", `/api/invitations/${result.body.id}`)).status).toBe(404);
    expect(
      (await owner("POST", "/api/invitations", { email: "colleague@external.test" })).body.error,
    ).toBe("already_member");
  });
  it("does not open registration for other addresses", async () => {
    const before = h.mailer.sent.length;
    await client(h)("POST", "/api/auth/email/start", { email: "stranger@external.test" });
    expect(h.mailer.sent).toHaveLength(before);
    await expect(h.login({ subject: "stranger", email: "stranger@external.test" })).rejects.toThrow(
      "organisation_access_denied",
    );
    await expect(
      h.login({ subject: "stranger-inside", email: "stranger@example.com" }),
    ).rejects.toThrow("waitlist_only");
  });
  it("rechecks revocation at email-code verification and cancels queued invitation mail", async () => {
    const invite = await owner("POST", "/api/invitations", { email: "revoked@external.test" });
    await client(h)("POST", "/api/auth/email/start", { email: "revoked@external.test" });
    const code = codeFor("revoked@external.test");
    expect((await owner("DELETE", `/api/invitations/${invite.body.id}`)).status).toBe(204);
    const result = await client(h)("POST", "/api/auth/email/verify", {
      email: "revoked@external.test",
      code,
    });
    expect(result.status).toBe(400);
    await h.drain();
    expect(h.mailer.sent.filter((m) => m.to === "revoked@external.test")).toHaveLength(1); // login code only
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'revoked@external.test'")).rowCount,
    ).toBe(0);
  });
  it("rejects expired invitations and pending invitations after Team access ends", async () => {
    await owner("POST", "/api/invitations", { email: "expired@external.test" });
    await h.db.query(
      "UPDATE organisation_invitations SET expires_at = now() - interval '1 minute' WHERE email = 'expired@external.test'",
    );
    const before = h.mailer.sent.length;
    await client(h)("POST", "/api/auth/email/start", { email: "expired@external.test" });
    expect(h.mailer.sent).toHaveLength(before);
    await expect(h.login({ subject: "expired", email: "expired@external.test" })).rejects.toThrow(
      "organisation_access_denied",
    );
    await owner("POST", "/api/invitations", { email: "later@external.test" });
    await h.db.query("UPDATE cloud_settings SET trial_ends_at = now() - interval '1 minute'");
    await expect(h.login({ subject: "later", email: "later@external.test" })).rejects.toThrow(
      "organisation_access_denied",
    );
    // Accepted membership survives plan expiry, just like existing users.
    await client(h)("POST", "/api/auth/email/start", { email: "colleague@external.test" });
    expect(
      (
        await client(h)("POST", "/api/auth/email/verify", {
          email: "colleague@external.test",
          code: codeFor("colleague@external.test"),
        })
      ).status,
    ).toBe(200);
    await h.db.query("UPDATE cloud_settings SET trial_ends_at = now() + interval '1 day'");
  });
  it("requires verified SSO for a new invite, retains existing linked identity rules, and does not bypass disabled accounts", async () => {
    await owner("POST", "/api/invitations", { email: "sso@external.test" });
    await expect(
      h.login({ subject: "sso", email: "sso@external.test", emailVerified: false }),
    ).rejects.toThrow("organisation_access_denied");
    const cookie = await h.login({
      subject: "sso",
      email: "sso@external.test",
      emailVerified: true,
    });
    expect((await client(h, cookie)("GET", "/api/me")).status).toBe(200);
    expect(
      await h.login({ subject: "sso", email: "sso@external.test", emailVerified: false }),
    ).toBeTruthy();
    await h.db.query("UPDATE users SET disabled_at = now() WHERE email = 'sso@external.test'");
    await expect(
      h.login({ subject: "sso", email: "sso@external.test", emailVerified: true }),
    ).rejects.toThrow("organisation_access_denied");
    expect((await owner("POST", "/api/invitations", { email: "sso@external.test" })).status).toBe(
      409,
    );
  });
  it("keeps invitations unrestricted on self-hosted instances without consuming a cloud trial", async () => {
    h.config.cloud = undefined;
    expect(
      (await owner("POST", "/api/invitations", { email: "selfhost@external.test" })).status,
    ).toBe(201);
    expect((await owner("GET", "/api/invitations")).body.available).toBe(true);
  });
  it("counts live invitations for onboarding before acceptance, excluding expired, revoked and disabled invitees", async () => {
    await h.db.query("DELETE FROM organisation_invitations");
    const completed = async () =>
      (await owner("GET", "/api/invitations")).body.hasInvitedColleagues;
    expect(await completed()).toBe(false);
    const { rows } = await h.db.query<{ id: string }>(
      "INSERT INTO organisation_invitations (email) VALUES ('onboarding@external.test') RETURNING id",
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("Missing invitation");
    expect(await completed()).toBe(true);
    await h.db.query(
      "UPDATE organisation_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [id],
    );
    expect(await completed()).toBe(false);
    await h.db.query(
      "UPDATE organisation_invitations SET expires_at = now() + interval '1 day', revoked_at = now() WHERE id = $1",
      [id],
    );
    expect(await completed()).toBe(false);
    await h.db.query(
      "UPDATE organisation_invitations SET revoked_at = NULL, accepted_at = now(), expires_at = now() - interval '1 minute', accepted_user_id = (SELECT id FROM users WHERE email = 'colleague@external.test') WHERE id = $1",
      [id],
    );
    expect(await completed()).toBe(true);
    await h.db.query(
      "UPDATE users SET disabled_at = now() WHERE email = 'colleague@external.test'",
    );
    expect(await completed()).toBe(false);
    // The onboarding summary must also see live invitations outside the list's latest 100 rows.
    await h.db.query(
      "INSERT INTO organisation_invitations (email, created_at) VALUES ('older@external.test', now() - interval '10 minutes')",
    );
    await h.db.query(
      "INSERT INTO organisation_invitations (email, revoked_at) SELECT 'revoked-' || n || '@external.test', now() FROM generate_series(1, 101) AS n",
    );
    const overview = (await owner("GET", "/api/invitations")).body;
    expect(overview.invitations).toHaveLength(100);
    expect(overview.invitations.every((i: { revokedAt: string | null }) => !!i.revokedAt)).toBe(
      true,
    );
    expect(overview.hasInvitedColleagues).toBe(true);
  });
});
