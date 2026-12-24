import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { LEGAL_VERSION } from "@marscal/contracts";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type TypedApp } from "./app.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, withTx } from "./db/pool.js";
import { checkDeployment, installShared } from "./db/shared.js";
import { enqueue, RetryLater } from "./jobs/queue.js";
import { EMPTY_COMPANY } from "./modules/company.js";
import { MemoryMailer } from "./notifications/mailer.js";
import { APPS, appClientFetch, callTool, connect, form, rpc } from "./test/connected-app.js";
import { adminUrl, client, databaseAvailable, upcomingMonday } from "./test/harness.js";

describe.skipIf(!(await databaseAvailable()))("shared service, Personal", () => {
  const name = `personal_${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  const admin = createPool(adminUrl);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const owner = createPool(target.href);
  target.username = name;
  target.password = password;
  const runtime = new pg.Pool({ connectionString: target.href, max: 2 });
  const mailer = new MemoryMailer();
  const env = {
    DATABASE_URL: target.href,
    MARSCAL_PUBLIC_URL: "https://personal.example.test",
    MARSCAL_DEPLOYMENT: "shared",
    MARSCAL_COOKIE_SECRET: randomBytes(32).toString("hex"),
    MARSCAL_METRICS_TOKEN: randomBytes(32).toString("hex"),
    MARSCAL_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    MARSCAL_WAITLIST_ONLY: "false",
    MARSCAL_EMAIL_LOGIN: "true",
    SMTP_HOST: "mail.example.test",
  };
  const config = loadConfig(env);
  let app: TypedApp;
  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
    await installShared(owner, name);
    await checkDeployment(runtime, true);
    app = await buildApp({
      db: runtime,
      config,
      mailer,
      logger: false,
      rateLimit: false,
      appClientFetch,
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
  const guest = () => client({ app });
  async function codeFor(email: string) {
    const res = await guest()("POST", "/api/auth/email/start", { email });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const code = mailer.sent.findLast((m) => m.to === email)?.subject.match(/\d{6}/)?.[0];
    assert(code);
    return code;
  }
  async function signIn(email: string) {
    const code = await codeFor(email);
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/email/verify",
      payload: { email, code, acceptTerms: LEGAL_VERSION },
    });
    expect(login.statusCode, login.body).toBe(200);
    const cookie = login.cookies.find((c) => c.name === "marscal_session")?.value;
    assert(cookie);
    const request = client({ app }, cookie);
    const me = await request("GET", "/api/me");
    expect(me.status, JSON.stringify(me.body)).toBe(200);
    expect(me.body).toMatchObject({ email, isAdmin: true });
    return { request, me: me.body, cookie };
  }

  it("fails closed on mode mismatches, privileged roles and missing context", async () => {
    await expect(checkDeployment(owner, true)).rejects.toThrow("row security");
    await expect(checkDeployment(runtime, false)).rejects.toThrow("mode");
    expect(await migrate(owner)).toEqual([]);
    const relationships = await owner.query(
      "SELECT conname FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND cardinality(conkey)<>2",
    );
    expect(relationships.rows).toEqual([]);
    await owner.query("ALTER TABLE users DISABLE ROW LEVEL SECURITY");
    try {
      await expect(checkDeployment(runtime, true)).rejects.toThrow("row security");
    } finally {
      await owner.query("ALTER TABLE users ENABLE ROW LEVEL SECURITY");
    }
    await expect(installShared(owner, name)).rejects.toThrow("empty");
    expect(() => loadConfig({ ...env, MARSCAL_WAITLIST_ONLY: undefined })).toThrow("WAITLIST");
    expect(() => loadConfig({ ...env, MARSCAL_CLOUD_TEAM_ACCESS_UNTIL: "2100-01-01" })).toThrow(
      "grants",
    );
    expect((await guest()("GET", "/api/auth/config")).status).toBe(200);
    expect((await guest()("GET", "/api/me")).status).toBe(401);
    expect((await guest()("GET", "/api/company")).status).toBe(401);
    expect((await guest()("GET", "/healthz")).status).toBe(200);
    await expect(app.marscal.shared?.query("SELECT * FROM users")).rejects.toThrow("workspace");
  });

  it("gives every workspace a turn, whatever another one has queued", async () => {
    const shared = app.marscal.shared;
    assert(shared);
    const [slow, other] = [await signIn("slow@example.test"), await signIn("turn@example.test")];
    const workspace = async (id: string) =>
      (await owner.query("SELECT workspace_id FROM users WHERE id=$1", [id])).rows[0].workspace_id;
    const [a, b] = [await workspace(slow.me.id), await workspace(other.me.id)];
    const ran: string[] = [];
    app.marscal.worker.register("test.turn", async (p: { of: string; ms: number }) => {
      await new Promise((r) => setTimeout(r, p.ms));
      ran.push(p.of);
    });
    app.marscal.worker.register("test.wait", async () => {
      throw new RetryLater("over the allowance", 3600);
    });
    await shared.run(a, () =>
      shared.query(
        `INSERT INTO jobs (kind, payload, run_at)
         SELECT 'test.turn', '{"of":"slow","ms":200}', now() - interval '1 hour' FROM generate_series(1, 60)`,
      ),
    );
    await shared.run(b, () => enqueue(shared, "test.turn", { of: "other", ms: 0 }));
    await shared.run(b, () => enqueue(shared, "test.wait", {}, { maxAttempts: 1 }));
    await app.marscal.worker.runOnce();
    expect(ran.indexOf("other")).toBeGreaterThanOrEqual(0);
    expect(ran.indexOf("other")).toBeLessThan(3);
    const { rows } = await owner.query(
      "SELECT attempts, failed_at, run_at > now() + interval '50 minutes' AS later FROM jobs WHERE kind='test.wait'",
    );
    expect(rows).toEqual([{ attempts: 0, failed_at: null, later: true }]);
    await owner.query("DELETE FROM jobs WHERE kind LIKE 'test.%'");

    // A Personal workspace: the address may be written in another way, the plan is the same.
    for (const url of ["/api/teams", "/api/%74eams"])
      expect((await other.request("POST", url, { name: "T", slug: "t" })).body.error).toBe(
        "team_plan_required",
      );
    const dav = await other.request("POST", "/api/calendars/caldav", {
      serverUrl: "http://127.0.0.1:5432/",
      username: "a",
      password: "b",
    });
    expect(dav.body).toMatchObject({ message: "The address must be publicly reachable" });
  }, 30_000);

  it("opens a workspace only once the current terms are accepted, and records it", async () => {
    const email = "terms@example.test";
    const code = await codeFor(email);
    const verify = (extra: object) =>
      guest()("POST", "/api/auth/email/verify", { email, code, ...extra });
    for (const extra of [{}, { acceptTerms: "2020-01-01" }])
      expect((await verify(extra)).body).toEqual({
        status: "terms_required",
        version: LEGAL_VERSION,
      });
    expect((await owner.query("SELECT 1 FROM users WHERE email=$1", [email])).rowCount).toBe(0);
    expect((await verify({ acceptTerms: LEGAL_VERSION })).body.status).toBe("signed_in");
    const { rows } = await owner.query(
      "SELECT version, user_id FROM terms_acceptances WHERE email=$1",
      [email],
    );
    expect(rows).toEqual([{ version: LEGAL_VERSION, user_id: expect.any(String) }]);
    // Signing in later asks nothing.
    const again = await codeFor(email);
    expect(
      (await guest()("POST", "/api/auth/email/verify", { email, code: again })).body.status,
    ).toBe("signed_in");
  });

  it("creates independent owners only after proof and isolates admin reads on a reused pool", async () => {
    config.waitlistOnly = true;
    const before = mailer.sent.length;
    expect(
      (await guest()("POST", "/api/auth/email/start", { email: "wait@example.test" })).status,
    ).toBe(200);
    expect(mailer.sent).toHaveLength(before);
    config.waitlistOnly = false;
    await codeFor("unverified@example.test");
    expect(
      (await owner.query("SELECT * FROM cloud_settings WHERE personal_host_id IS NULL")).rowCount,
    ).toBe(0);
    const [a, b] = await Promise.all([signIn("test@one.test"), signIn("test@two.test")]);
    expect(a.me.username).not.toBe(b.me.username);
    for (const u of [a, b]) {
      const cloud = await u.request("GET", "/api/cloud");
      expect(cloud.body).toMatchObject({
        status: "personal",
        memberCount: 1,
        canStartTrial: true,
        memberLimit: 1,
      });
      expect(cloud.body.members[0]).toMatchObject({ email: u.me.email, bookable: true });
      expect((await u.request("POST", "/api/teams", { name: "T", slug: "t" })).status).toBe(403);
      expect((await u.request("POST", "/api/invitations", { email: "x@y.test" })).status).toBe(403);
      expect(
        (
          await u.request("PUT", "/api/company", {
            ...EMPTY_COMPANY,
            legalName: u.me.email,
            revision: 0,
          })
        ).status,
      ).toBe(200);
      expect(
        (await u.request("PUT", "/api/organisation", { name: u.me.email, slug: "", revision: 0 }))
          .status,
      ).toBe(200);
    }
    await Promise.all(
      Array.from({ length: 24 }, async (_, i) => {
        const u = i % 2 ? a : b;
        expect((await u.request("GET", "/api/company")).body.legalName).toBe(u.me.email);
        expect((await u.request("GET", "/api/organisation")).body.name).toBe(u.me.email);
        const users = await u.request("GET", "/api/admin/users");
        expect(users.body).toHaveLength(1);
        expect(users.body[0].email).toBe(u.me.email);
      }),
    );
    expect((await runtime.query("SELECT * FROM users")).rowCount).toBe(0);
    const db = app.marscal.shared;
    assert(db);
    const wa = await db.resolve("email", a.me.email);
    const wb = await db.resolve("email", b.me.email);
    assert(wa && wb && wa !== wb);
    await db.run(wa, async () => {
      await expect(db.query("UPDATE users SET workspace_id=$1", [wb])).rejects.toMatchObject({
        code: "42501",
      });
      await expect(
        db.query("UPDATE cloud_settings SET personal_host_id=$1", [b.me.id]),
      ).rejects.toMatchObject({ code: "23503" });
      await expect(
        withTx(db, async (tx) => {
          await tx.query("DELETE FROM company_profile");
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
    });
    expect((await runtime.query("SELECT * FROM users")).rowCount).toBe(0);
    config.waitlistOnly = true;
    expect((await signIn(a.me.email)).me.id).toBe(a.me.id);
    config.waitlistOnly = false;
  });

  it("connects apps on Personal, each to the workspace of its own person", async () => {
    const people = await Promise.all([signIn("app@one.test"), signIn("app@two.test")]);
    const connected = await Promise.all(
      people.map(async ({ request, me, cookie }) => {
        const event = await request("POST", "/api/event-types", {
          slug: "intro",
          title: `With ${me.email}`,
          durationMinutes: 30,
          minimumNoticeMinutes: 0,
        });
        expect(event.status, JSON.stringify(event.body)).toBe(201);
        const { token } = await connect(app, config.publicUrl, cookie);
        const res = await token();
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return { me, eventTypeId: event.body.id as string, tokens: res.body };
      }),
    );
    const [a, b] = connected;
    assert(a && b);
    await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const own = i % 2 ? a : b;
        const { data } = await callTool(app, own.tokens.access_token, "list_event_types");
        expect(data.eventTypes.map((e: { title: string }) => e.title)).toEqual([
          `With ${own.me.email}`,
        ]);
      }),
    );
    const book = (eventTypeId: string) =>
      callTool(app, a.tokens.access_token, "create_booking", {
        eventTypeId,
        start: `${upcomingMonday()}T10:00:00Z`,
        guest: { name: "Guest", email: "guest@example.test" },
      });
    expect((await book(b.eventTypeId)).text).toContain("not_found");
    expect((await book(a.eventTypeId)).data).toMatchObject({ status: "accepted" });

    // The setup of one's own workspace, with the limits of its plan.
    const setup = await (
      await connect(app, config.publicUrl, people[0]?.cookie ?? "", { manage: true })
    ).token();
    const manage = (name: string, args: object) =>
      callTool(app, setup.body.access_token, name, args);
    const reminder = {
      name: "Reminder",
      eventTypeIds: [a.eventTypeId],
      trigger: "before_start",
      offsetMinutes: 1440,
      action: "email_attendees",
      subject: "Tomorrow",
      body: "See you at {start_time}",
    };
    const made = await manage("create_workflow", reminder);
    expect(made.error, made.text).toBe(false);
    expect((await manage("create_workflow", { ...reminder, trigger: "booked" })).text).toContain(
      "team_plan_required",
    );
    const paid = { id: made.data.id, action: "email_hosts" };
    expect((await manage("update_workflow", paid)).text).toContain("team_plan_required");
    const applied = await manage("update_workflow", { id: made.data.id, applyToExisting: true });
    expect(applied.error, applied.text).toBe(false);
    // Planned in the workspace of the person, for its own booking only.
    expect(applied.data.appliedTo).toBe(1);
    const planned = await owner.query(
      "DELETE FROM jobs WHERE kind = 'workflow.run' AND done_at IS NULL RETURNING workspace_id",
    );
    const own = await owner.query("SELECT workspace_id FROM users WHERE id = $1", [a.me.id]);
    expect(planned.rows).toEqual(own.rows);
    const foreign = { ...reminder, eventTypeIds: [b.eventTypeId] };
    expect((await manage("create_workflow", foreign)).text).toContain("not_found");
    const theirs = { id: b.eventTypeId, title: "Mine now" };
    expect((await manage("update_event_type", theirs)).text).toContain("not_found");
    expect((await manage("list_schedules", {})).data.schedules).toHaveLength(1);
    expect((await manage("delete_workflow", { id: made.data.id })).error).toBe(false);

    const refreshed = await form(app, "/oauth/token", {
      grant_type: "refresh_token",
      client_id: APPS.claude.client_id,
      refresh_token: a.tokens.refresh_token,
    });
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    for (const token of [undefined, "mcat_unknown", a.tokens.refresh_token])
      expect((await rpc(app, token, "tools/list")).status).toBe(401);
    const unknown = { grant_type: "refresh_token", client_id: "x", refresh_token: "mcrt_unknown" };
    expect((await form(app, "/oauth/token", unknown)).body.error).toBe("invalid_grant");
    expect((await form(app, "/oauth/revoke", { token: refreshed.body.access_token })).status).toBe(
      200,
    );
    expect((await rpc(app, a.tokens.access_token, "tools/list")).status).toBe(401);
    expect((await rpc(app, b.tokens.access_token, "tools/list")).status).toBe(200);

    await owner.query("UPDATE oauth_tokens SET expires_at = now()");
    await app.marscal.shared?.prune();
    expect((await owner.query("SELECT 1 FROM oauth_grants")).rowCount).toBe(0);
    // The emails of this booking are not for the next test to count.
    await app.marscal.worker.drain();
  });

  it("consumes a verified code once, closes registration without removing users and revokes sessions", async () => {
    const email = "single-use@example.test";
    const code = await codeFor(email);
    const results = await Promise.all(
      [0, 1, 2, 3].map(() =>
        guest()("POST", "/api/auth/email/verify", {
          email,
          code,
          acceptTerms: LEGAL_VERSION,
        }),
      ),
    );
    expect(results.map((x) => x.status).sort()).toEqual([200, 400, 400, 400]);
    const user = await signIn(email);
    expect((await user.request("POST", "/api/auth/logout")).status).toBe(200);
    expect((await user.request("GET", "/api/me")).status).toBe(401);
    const original = await codeFor("closed@example.test");
    config.waitlistOnly = true;
    try {
      expect(
        (
          await guest()("POST", "/api/auth/email/verify", {
            email: "closed@example.test",
            code: original,
          })
        ).status,
      ).toBe(400);
      expect(
        (await owner.query("SELECT 1 FROM users WHERE email = 'closed@example.test'")).rowCount,
      ).toBe(0);
    } finally {
      config.waitlistOnly = false;
    }
  });

  it("checks the accounts of every workspace and writes to their owners only", async () => {
    const shared = app.marscal.shared;
    assert(shared);
    const [a, b] = [await signIn("cal-a@example.test"), await signIn("cal-b@example.test")];
    // Credentials nobody can open: each check fails.
    await owner.query(
      `WITH added AS (
         INSERT INTO calendar_connections (user_id, workspace_id, provider, account, credentials, failing_since)
         SELECT id, workspace_id, 'caldav', email, 'x', now() - interval '2 days' FROM users WHERE id = ANY($1)
         RETURNING id, workspace_id)
       INSERT INTO calendars (connection_id, workspace_id, external_id, name)
       SELECT id, workspace_id, 'work', 'Work' FROM added`,
      [[a.me.id, b.me.id]],
    );
    mailer.sent.length = 0;
    const checked: number[] = [];
    const check = () =>
      shared.each("calendar_checks", async () => {
        const n = await app.marscal.calendars.checkConnections();
        checked.push(n);
        return n;
      });
    await check();
    await check();
    expect(checked).toEqual([1, 1]);
    await app.marscal.worker.drain();
    expect(mailer.sent.map((m) => [m.to, m.subject.includes(m.to)]).sort()).toEqual([
      ["cal-a@example.test", true],
      ["cal-b@example.test", true],
    ]);
    expect((await a.request("GET", "/api/calendars")).body.connections).toMatchObject([
      { account: "cal-a@example.test", status: "error" },
    ]);
  });

  it("routes guest requests and workers by the resource even when the visitor owns a different workspace", async () => {
    const [a, b] = await Promise.all([signIn("alpha@example.test"), signIn("beta@example.test")]);
    const created = await Promise.all(
      [a, b].map((u) =>
        u.request("POST", "/api/event-types", {
          slug: "intro",
          title: u.me.username,
          durationMinutes: 30,
        }),
      ),
    );
    const publicPage = await b.request("GET", "/api/public/users/alpha/intro");
    expect(publicPage.body.title).toBe("alpha");
    const page = await b.request("GET", "/api/public/users/alpha");
    expect(page.body.eventTypes[0].bookingPath).toBe("/alpha/intro");
    const start = `${upcomingMonday()}T10:00:00Z`;
    const end = `${upcomingMonday()}T12:00:00Z`;
    const booked = await Promise.all(
      created.map(async (r, i) => {
        expect(r.status).toBe(201);
        const eventTypeId = r.body.id;
        const slots = await guest()(
          "GET",
          `/api/public/slots?${new URLSearchParams({ eventTypeId, start, end })}`,
        );
        expect(slots.status).toBe(200);
        const booking = await guest()("POST", "/api/public/bookings", {
          eventTypeId,
          start,
          attendee: { name: "Guest", email: `guest${i}@example.test`, timezone: "UTC" },
        });
        expect(booking.status, JSON.stringify(booking.body)).toBe(201);
        return booking.body;
      }),
    );
    const first = booked[0];
    expect((await b.request("GET", `/api/bookings/${first.uid}`)).status).toBe(404);
    expect((await b.request("GET", "/api/bookings")).body).toHaveLength(1);
    expect(
      (await b.request("GET", `/api/public/bookings/${first.uid}?token=${first.manageToken}`))
        .status,
    ).toBe(200);
    mailer.sent.length = 0;
    await app.marscal.worker.drain();
    expect((await owner.query("SELECT 1 FROM jobs WHERE done_at IS NULL")).rowCount).toBe(0);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([
      "alpha@example.test",
      "beta@example.test",
      "guest0@example.test",
      "guest1@example.test",
    ]);
    expect(mailer.sent.find((m) => m.to === "guest0@example.test")?.text).not.toContain(
      "beta@example.test",
    );
    await app.marscal.shared?.prune();
    await app.marscal.shared?.each("destinations", () =>
      app.marscal.calendars.reconcileDestinations(),
    );
  });
});
