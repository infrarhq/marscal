import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("administrator membership removal", () => {
  let h: Harness;
  let owner: ReturnType<typeof client>;
  let target: ReturnType<typeof client>;
  let bystander: ReturnType<typeof client>;
  let targetId: string;
  let ownerId: string;
  let teamId: string;
  let eventId: string;
  let bookingUid: string;
  let apiKey: string;
  let invitationId: string;
  const email = "colleague@example.com";
  const codeFor = (email: string) => {
    const code = h.mailer.sent.findLast((m) => m.to === email)?.subject.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error("Missing code");
    return code;
  };
  async function emailSignIn() {
    await client(h)("POST", "/api/auth/email/start", { email });
    return client(h)("POST", "/api/auth/email/verify", { email, code: codeFor(email) });
  }
  beforeAll(async () => {
    h = await createHarness({
      config: {
        cloud: {
          allowedEmails: [],
          allowedDomains: ["example.com"],
          hostLimit: 20,
          teamAccessUntil: "2030-01-01T00:00:00Z",
        },
      },
    });
    owner = client(
      h,
      await h.login({ subject: "owner", email: "owner@example.com", groups: ["marscal-admins"] }),
    );
    ownerId = (await owner("GET", "/api/me")).body.id;
    bystander = client(h, await h.login({ subject: "bystander", email: "bystander@example.com" }));
    const session = await emailSignIn();
    target = client(
      h,
      (session.headers["set-cookie"] as string).split(";")[0]?.slice("marscal_session=".length),
    );
    targetId = (await target("GET", "/api/me")).body.id;
    await h.db.query("UPDATE users SET is_admin = true WHERE id = $1", [targetId]);
    teamId = (await target("POST", "/api/teams", { name: "Sales", slug: "sales" })).body.id;
    apiKey = (await target("POST", "/api/api-keys", { name: "Test key" })).body.key;
    await h.db.query(
      "INSERT INTO oauth_grants (user_id, client_id, client_name, scopes) VALUES ($1, 'https://app.test/id', 'App', '{marscal:read}')",
      [targetId],
    );
    invitationId = (await target("POST", "/api/invitations", { email: "pending@external.test" }))
      .body.id;
    eventId = (
      await target("POST", "/api/event-types", {
        slug: "intro",
        title: "Intro",
        durationMinutes: 30,
      })
    ).body.id;
    const day = upcomingMonday();
    const slots = await client(h)(
      "GET",
      `/api/public/slots?eventTypeId=${eventId}&start=${day}T00:00:00Z&end=${day}T23:00:00Z`,
    );
    expect(slots.body.slots.length).toBeGreaterThan(0);
    const booked = await client(h)("POST", "/api/public/bookings", {
      eventTypeId: eventId,
      start: slots.body.slots[0].start,
      attendee: { name: "Guest", email: "guest@external.test", timezone: "UTC" },
    });
    expect(booked.status).toBe(201);
    bookingUid = booked.body.uid;
    h.config.waitlistOnly = true;
  });
  afterAll(() => h?.close());

  it("requires a signed-in administrator, refuses API keys and prevents self-removal", async () => {
    expect((await client(h)("DELETE", `/api/admin/users/${targetId}`)).status).toBe(401);
    expect((await bystander("DELETE", `/api/admin/users/${targetId}`)).status).toBe(403);
    expect((await client(h, apiKey)("DELETE", `/api/admin/users/${ownerId}`)).status).toBe(403);
    const self = await owner("DELETE", `/api/admin/users/${ownerId}`);
    expect(self.status).toBe(400);
    expect(self.body.error).toBe("self_lockout");
    expect(
      (await owner("GET", "/api/admin/users")).body.some((u: { id: string }) => u.id === targetId),
    ).toBe(true);
  });
  it("removes membership, sessions, keys, hosts and pending invites in one transaction, retaining bookings", async () => {
    expect((await owner("DELETE", `/api/admin/users/${targetId}`)).status).toBe(204);
    expect((await target("GET", "/api/me")).status).toBe(401);
    expect((await client(h, apiKey)("GET", "/api/me")).status).toBe(401);
    expect(
      (await owner("GET", "/api/admin/users")).body.some((u: { id: string }) => u.id === targetId),
    ).toBe(false);
    expect(
      (await owner("GET", "/api/cloud")).body.members.some(
        (u: { id: string }) => u.id === targetId,
      ),
    ).toBe(false);
    expect(
      (await owner("GET", "/api/users")).body.some((u: { id: string }) => u.id === targetId),
    ).toBe(false);
    expect((await owner("GET", `/api/teams/${teamId}/members`)).body).toEqual([
      expect.objectContaining({ user: expect.objectContaining({ id: ownerId }), role: "owner" }),
    ]);
    expect((await owner("GET", `/api/bookings/${bookingUid}`)).body.status).toBe("accepted");
    expect(
      (await owner("GET", "/api/bookings")).body.some((b: { uid: string }) => b.uid === bookingUid),
    ).toBe(true);
    expect(
      (await bystander("GET", "/api/bookings")).body.some(
        (b: { uid: string }) => b.uid === bookingUid,
      ),
    ).toBe(false);
    const invites = (await owner("GET", "/api/invitations")).body.invitations;
    expect(invites.find((i: { id: string }) => i.id === invitationId).revokedAt).toBeTruthy();
    const day = upcomingMonday();
    expect(
      (
        await client(h)(
          "GET",
          `/api/public/slots?eventTypeId=${eventId}&start=${day}T00:00:00Z&end=${day}T23:00:00Z`,
        )
      ).body.slots,
    ).toHaveLength(0);
    expect(
      (await owner("GET", "/api/admin/audit")).body.some(
        (a: { action: string; targetId: string }) =>
          a.action === "user.remove" && a.targetId === targetId,
      ),
    ).toBe(true);
    expect(
      (
        await h.db.query("SELECT count(*)::int AS n FROM oauth_grants WHERE user_id = $1", [
          targetId,
        ])
      ).rows[0].n,
    ).toBe(0);
    expect(
      (await h.db.query("SELECT count(*)::int AS n FROM sessions WHERE user_id = $1", [targetId]))
        .rows[0].n,
    ).toBe(0);
  });
  it("cannot simply re-enable or re-add a removed member", async () => {
    expect((await owner("PATCH", `/api/admin/users/${targetId}`, { disabled: false })).status).toBe(
      404,
    );
    expect(
      (await owner("PUT", `/api/teams/${teamId}/members/${targetId}`, { role: "member" })).status,
    ).toBe(404);
    expect((await owner("DELETE", `/api/admin/users/${targetId}`)).status).toBe(404);
    await expect(
      h.db.query(
        "INSERT INTO api_keys (user_id, name, prefix, key_hash) VALUES ($1, 'Stale request', 'mcal_test', $2)",
        [targetId, Buffer.alloc(32, 1)],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      h.db.query(
        "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
        [targetId, Buffer.alloc(32, 2)],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      h.db.query(
        "INSERT INTO oauth_grants (user_id, client_id, client_name, scopes) VALUES ($1, 'https://app.test/id', 'App', '{marscal:read}')",
        [targetId],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    const before = h.mailer.sent.length;
    await client(h)("POST", "/api/auth/email/start", { email });
    expect(h.mailer.sent).toHaveLength(before);
    await expect(
      h.db.query(
        "INSERT INTO team_members (team_id, user_id, role, source) VALUES ($1, $2, 'member', 'manual')",
        [teamId, targetId],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
  it("permits rejoining only after a fresh invite and verified login, without restoring keys, teams or paid hosts", async () => {
    const invite = await owner("POST", "/api/invitations", { email });
    expect(invite.status).toBe(201);
    const session = await emailSignIn();
    expect(session.body.status).toBe("signed_in");
    const joined = client(
      h,
      (session.headers["set-cookie"] as string).split(";")[0]?.slice("marscal_session=".length),
    );
    const me = (await joined("GET", "/api/me")).body;
    expect(me.id).toBe(targetId);
    expect(me.isAdmin).toBe(false);
    expect(me.teams).toEqual([]);
    expect((await client(h, apiKey)("GET", "/api/me")).status).toBe(401);
    expect(
      (await owner("GET", "/api/cloud")).body.members.find(
        (u: { id: string }) => u.id === targetId,
      ),
    ).toMatchObject({ bookable: true });
    expect(
      (await joined("GET", "/api/event-types")).body.find((e: { id: string }) => e.id === eventId)
        .hidden,
    ).toBe(true);
    expect((await joined("GET", `/api/bookings/${bookingUid}`)).status).toBe(200);
  });
  it("blocks automatic SSO and SCIM resurrection, and requires the original verified SSO identity to rejoin", async () => {
    const sso = await h.login({ subject: "sso", email: "sso@example.com" }).catch(() => undefined);
    expect(sso).toBeUndefined(); // waitlist still closed
    await owner("POST", "/api/invitations", { email: "sso@example.com" });
    const cookie = await h.login({ subject: "sso", email: "sso@example.com" });
    const id = (await client(h, cookie)("GET", "/api/me")).body.id;
    expect((await owner("DELETE", `/api/admin/users/${id}`)).status).toBe(204);
    await expect(h.login({ subject: "sso", email: "sso@example.com" })).rejects.toThrow();
    const scim = (method: "GET" | "POST" | "PATCH", path: string, payload?: object) =>
      h.app.inject({
        method,
        url: `/scim/v2${path}`,
        headers: { authorization: `Bearer ${h.config.scimToken}` },
        payload,
      });
    expect(
      (
        await scim("PATCH", `/Users/${id}`, {
          Operations: [{ op: "replace", path: "active", value: true }],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await scim("POST", "/Users", { userName: "sso@example.com", active: true })).statusCode,
    ).toBe(409);
    const listed = (
      await scim("GET", "/Users?filter=emails.value%20eq%20%22sso@example.com%22")
    ).json();
    expect(listed.totalResults).toBe(0);
    await h.db.query(
      "UPDATE organisation_invitations SET created_at = now() - interval '2 minutes' WHERE email = 'sso@example.com'",
    );
    await owner("POST", "/api/invitations", { email: "sso@example.com" });
    await expect(
      h.login({ subject: "sso", email: "sso@example.com", emailVerified: false }),
    ).rejects.toThrow();
    await expect(
      h.login({ subject: "different-identity", email: "sso@example.com" }),
    ).rejects.toThrow();
    expect(await h.login({ subject: "sso", email: "sso@example.com" })).toBeTruthy();
  });
  it("also removes temporarily disabled members and works without a cloud plan on self-hosted instances", async () => {
    h.config.cloud = undefined;
    const id = (await bystander("GET", "/api/me")).body.id;
    expect((await owner("PATCH", `/api/admin/users/${id}`, { disabled: true })).status).toBe(200);
    expect((await owner("DELETE", `/api/admin/users/${id}`)).status).toBe(204);
    expect(
      (await owner("GET", "/api/admin/users")).body.some((u: { id: string }) => u.id === id),
    ).toBe(false);
  });
  it("keeps one administrator when two administrators concurrently try to remove each other", async () => {
    h.config.waitlistOnly = false;
    const second = client(
      h,
      await h.login({
        subject: "second-admin",
        email: "second@example.com",
        groups: ["marscal-admins"],
      }),
    );
    const id = (await second("GET", "/api/me")).body.id;
    const results = await Promise.all([
      owner("DELETE", `/api/admin/users/${id}`),
      second("DELETE", `/api/admin/users/${ownerId}`),
    ]);
    expect(results.filter((r) => r.status === 204)).toHaveLength(1);
    expect([401, 403]).toContain(results.find((r) => r.status !== 204)?.status);
    expect(
      (
        await h.db.query(
          "SELECT count(*)::int AS n FROM users WHERE is_admin AND disabled_at IS NULL",
        )
      ).rows[0].n,
    ).toBe(1);
  });
});
