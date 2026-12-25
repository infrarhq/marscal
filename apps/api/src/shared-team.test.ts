import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { LEGAL_VERSION } from "@marscal/contracts";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type TypedApp } from "./app.js";
import type { IdentityClaims } from "./auth/oidc.js";
import { loadConfig } from "./config.js";
import { createPool, withTx } from "./db/pool.js";
import { installShared } from "./db/shared.js";
import { MemoryMailer } from "./notifications/mailer.js";
import { adminUrl, client, databaseAvailable, upcomingMonday } from "./test/harness.js";
import { png, sendPicture } from "./test/pictures.js";

type Request = ReturnType<typeof client>;
interface Member {
  request: Request;
  cookie: string;
  // biome-ignore lint/suspicious/noExplicitAny: tests read response bodies ad hoc.
  me: any;
}

/** Two organisations on one database, through the HTTP API and the restricted role. */
describe.skipIf(!(await databaseAvailable()))("shared service, Team", () => {
  const name = `team_${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  const admin = createPool(adminUrl);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const owner = createPool(target.href);
  target.username = name;
  target.password = password;
  const runtime = new pg.Pool({ connectionString: target.href, max: 3 });
  const mailer = new MemoryMailer();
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
  });
  let app: TypedApp;
  let claims: IdentityClaims | undefined;
  let acme: Member;
  let globex: Member;

  const guest = () => client({ app });
  const ok = (res: { status: number; body: unknown }, status = 200) =>
    expect(res.status, JSON.stringify(res.body)).toBe(status);

  async function signIn(email: string, invitation?: string) {
    const extra = invitation ? { invitation } : {};
    mailer.sent.length = 0;
    ok(await guest()("POST", "/api/auth/email/start", { email, ...extra }));
    const code = mailer.sent.findLast((m) => m.to === email)?.subject.match(/\d{6}/)?.[0];
    if (!code) return { status: 0, body: { error: "no_code" } };
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/email/verify",
      payload: { email, code, acceptTerms: LEGAL_VERSION, ...extra },
    });
    const cookie = res.cookies.find((c) => c.name === "marscal_session")?.value;
    return { status: res.statusCode, body: res.json(), cookie };
  }
  async function member(email: string, invitation?: string): Promise<Member> {
    const res = await signIn(email, invitation);
    ok(res);
    assert("cookie" in res && res.cookie);
    const request = client({ app }, res.cookie);
    return { request, cookie: res.cookie, me: (await request("GET", "/api/me")).body };
  }
  async function toTeam(m: Member, slug: string) {
    ok(await m.request("POST", "/api/cloud/trial"));
    ok(await m.request("PUT", "/api/organisation", { name: slug, slug, revision: 0 }));
  }
  const invite = async (m: Member, email: string) => {
    const res = await m.request("POST", "/api/invitations", { email });
    ok(res, 201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
    await installShared(owner, name);
    app = await buildApp({
      db: runtime,
      config,
      mailer,
      logger: false,
      rateLimit: false,
      oidcFactory: () => ({
        start: async (returnTo) => ({
          url: new URL("https://idp.example.test/authorize"),
          pending: { state: "s", nonce: "n", verifier: "v", returnTo },
        }),
        finish: async () => {
          assert(claims);
          return claims;
        },
        endSessionUrl: async () => "https://idp.example.test/logout",
      }),
    });
    await app.ready();
    acme = await member("ada@acme.test");
    globex = await member("bob@globex.test");
  });
  afterAll(async () => {
    await app?.close();
    await Promise.all([owner.end(), runtime.end()]);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`DROP ROLE IF EXISTS ${name}`);
    await admin.end();
  });

  it("moves one organisation from Personal to Team without changing its links or the others", async () => {
    ok(
      await acme.request("POST", "/api/event-types", {
        slug: "intro",
        title: "Intro",
        durationMinutes: 30,
      }),
      201,
    );
    ok(await acme.request("POST", "/api/cloud/trial"));
    ok(await guest()("GET", "/api/public/users/ada/intro"));
    expect((await acme.request("GET", "/api/me")).body.id).toBe(acme.me.id);
    expect((await acme.request("GET", "/api/cloud")).body.teamFeatures).toBe(true);
    expect((await globex.request("GET", "/api/cloud")).body).toMatchObject({
      status: "personal",
      memberLimit: 1,
    });
    // Team pages need the company address first.
    const early = await acme.request("POST", "/api/teams", { name: "Sales", slug: "sales" });
    expect(early.body.error).toBe("organisation_address_required");
    ok(await acme.request("PUT", "/api/organisation", { name: "Acme", slug: "acme", revision: 0 }));
    await toTeam(globex, "globex");
  });

  it("refuses an address held by someone else and keeps one that is in use", async () => {
    const { logo, ...profile } = (await globex.request("GET", "/api/organisation")).body;
    expect(logo).toBeNull();
    for (const slug of ["acme", "ada"]) {
      const res = await globex.request("PUT", "/api/organisation", { ...profile, slug });
      expect(res.body.error).toBe("organisation_slug_taken");
    }
    for (const m of [acme, globex])
      ok(await m.request("POST", "/api/teams", { name: "Sales", slug: "sales" }), 201);
    const cleared = await globex.request("PUT", "/api/organisation", { ...profile, slug: "" });
    expect(cleared.body.error).toBe("organisation_address_in_use");
  });

  it("serves each organisation's team page only under its own address", async () => {
    expect((await guest()("GET", "/api/public/teams/sales")).status).toBe(404);
    for (const slug of ["acme", "globex"]) {
      const page = await globex.request("GET", `/api/public/teams/sales?organisation=${slug}`);
      ok(page);
      expect(page.body.organizationName.toLowerCase()).toBe(slug);
    }
    const at = async (path: string) =>
      (await guest()("GET", `/api/auth/config?path=${encodeURIComponent(path)}`)).body
        .organisationSlug;
    expect(await at("/acme/team/sales")).toBe("acme");
    expect(await at("/embed/globex/team/sales")).toBe("globex");
    expect(await at("/nobody/team/sales")).toBe("");
  });

  it("shows each organisation's pictures to guests and keeps them in its own workspace", async () => {
    const photo = await sendPicture({ app }, acme.cookie, "/api/me/photo", png(64, 64));
    const logo = await sendPicture({ app }, globex.cookie, "/api/organisation/logo", png(90, 30));
    ok(photo);
    ok(logo);
    expect((await guest()("GET", "/api/public/users/ada")).body).toMatchObject({
      image: photo.body.image,
      organizationLogo: null,
    });
    const page = await guest()("GET", "/api/public/teams/sales?organisation=globex");
    expect(page.body.organizationLogo).toBe(logo.body.logo);
    // The address of a picture finds its workspace, also for a member of another organisation.
    for (const request of [guest(), acme.request, globex.request])
      for (const url of [photo.body.image, logo.body.logo]) ok(await request("GET", url));
    const unknown = "/api/public/images/00000000-0000-4000-8000-000000000000";
    expect((await guest()("GET", unknown)).status).toBe(404);
    const { rows } = await owner.query("SELECT count(DISTINCT workspace_id)::int AS n FROM images");
    expect(rows[0].n).toBe(2);
    ok(await acme.request("DELETE", "/api/me/photo"));
    expect((await guest()("GET", photo.body.image)).status).toBe(404);
    ok(await guest()("GET", logo.body.logo));
  });

  it("joins an organisation only through its invitation link", async () => {
    const id = await invite(acme, "carol@example.test");
    await app.marscal.worker.drain();
    expect(mailer.sent.find((m) => m.to === "carol@example.test")?.text).toContain(
      `invitation=${id}`,
    );
    // Somebody else's invitation id is useless.
    expect((await signIn("mallory@example.test", id)).status).not.toBe(200);
    const carol = await member("carol@example.test", id);
    expect(carol.me.isAdmin).toBe(false);
    const users = await acme.request("GET", "/api/admin/users");
    expect(users.body.map((u: { email: string }) => u.email).sort()).toEqual([
      "ada@acme.test",
      "carol@example.test",
    ]);
    // An invited person who signs up on their own gets their own workspace.
    await invite(acme, "dave@example.test");
    const dave = await member("dave@example.test");
    expect(dave.me.isAdmin).toBe(true);
    expect((await dave.request("GET", "/api/admin/users")).body).toHaveLength(1);
  });

  it("refuses an invitation for an address that already has an account", async () => {
    const id = await invite(globex, "dave@example.test");
    const res = await signIn("dave@example.test", id);
    expect(res.body.error).toBe("account_exists");
    expect((await globex.request("GET", "/api/admin/users")).body).toHaveLength(1);
  });

  it("lets a removed member start again on their own", async () => {
    const carol = (await acme.request("GET", "/api/admin/users")).body.find(
      (u: { email: string }) => u.email === "carol@example.test",
    );
    const db = app.marscal.shared;
    assert(db);
    const workspace = await db.resolve("email", "ada@acme.test");
    assert(workspace);
    await db.run(workspace, () =>
      withTx(db, (tx) =>
        tx.query("UPDATE users SET removed_at = now(), disabled_at = now() WHERE id = $1", [
          carol.id,
        ]),
      ),
    );
    const again = await member("carol@example.test");
    expect(again.me.id).not.toBe(carol.id);
    expect((await again.request("GET", "/api/admin/users")).body).toHaveLength(1);
  });

  it("keeps API keys inside their organisation", async () => {
    const created = await acme.request("POST", "/api/api-keys", { name: "CI" });
    ok(created, 201);
    const key = created.body.key ?? created.body.token;
    const teams = await client({ app }, key)("GET", "/api/teams");
    ok(teams);
    expect(teams.body).toHaveLength(1);
    // The key wins over a browser session of another organisation.
    const res = await app.inject({
      url: "/api/me",
      headers: { authorization: `Bearer ${key}` },
      cookies: { marscal_session: globex.cookie },
    });
    expect(res.json().email).toBe("ada@acme.test");
  });

  it("provisions people with SCIM without touching accounts elsewhere", async () => {
    const created = await acme.request("POST", "/api/admin/scim");
    ok(created);
    const { token } = created.body;
    expect((await acme.request("GET", "/api/admin/scim")).body).not.toHaveProperty("token");
    const scim = (method: "GET" | "POST" | "PUT", url: string, payload?: object, bearer = token) =>
      app.inject({
        method,
        url: `/scim/v2/${url}`,
        payload,
        headers: { authorization: `Bearer ${bearer}` },
      });
    expect((await scim("GET", "Users", undefined, "wrong")).statusCode).toBe(401);
    expect((await scim("GET", "Users")).json().totalResults).toBe(1);
    // An address that belongs to another organisation's owner.
    const made = await scim("POST", "Users", {
      userName: "bob",
      emails: [{ value: "bob@globex.test", primary: true }],
    });
    expect(made.statusCode, made.body).toBe(201);
    expect((await member("bob@globex.test")).me.id).toBe(globex.me.id);
    // Renaming a proven account to somebody else's address drops its email sign in.
    const eve = await member("eve@example.test", await invite(acme, "eve@example.test"));
    const moved = await scim("PUT", `Users/${eve.me.id}`, {
      userName: "eve",
      emails: [{ value: "victim@example.test", primary: true }],
    });
    expect(moved.statusCode, moved.body).toBe(200);
    const victim = await member("victim@example.test");
    expect(victim.me.id).not.toBe(eve.me.id);
    ok(await acme.request("POST", "/api/admin/scim"));
    expect((await scim("GET", "Users")).statusCode).toBe(401);
  });

  it("signs people in with their own organisation's provider", async () => {
    const db = app.marscal.shared;
    assert(db);
    const workspace = await db.resolve("organisation", "acme");
    assert(workspace);
    await db.run(workspace, () =>
      withTx(db, async (tx) => {
        await tx.query(
          "UPDATE sessions SET email_verified_at = now(), verified_email = 'ada@acme.test' WHERE user_id = $1",
          [acme.me.id],
        );
      }),
    );
    const draft = await acme.request("POST", "/api/admin/authentication/draft", {
      issuer: "https://idp.example.test/",
      clientId: "marscal",
      clientSecret: "secret",
      providerName: "Acme ID",
      scopes: "openid email profile",
      groupsClaim: "groups",
      adminGroups: [],
      tokenEndpointAuthMethod: "client_secret_post",
      revision: 0,
    });
    ok(draft);
    const draftId = draft.body.draft.id;
    const finish = async (start: Awaited<ReturnType<typeof app.inject>>, session?: string) => {
      const pending = start.cookies.find((c) => c.name === "marscal_oidc")?.value;
      assert(pending, start.body);
      return app.inject({
        url: "/api/auth/callback?code=x&state=s",
        cookies: { marscal_oidc: pending, ...(session ? { marscal_session: session } : {}) },
      });
    };
    const identity = (subject: string, email: string): IdentityClaims => ({
      issuer: "https://idp.example.test/",
      subject,
      email,
      emailVerified: true,
      name: subject,
      preferredUsername: subject,
      groups: [],
      idToken: "token",
    });
    claims = identity("ada", "ada@acme.test");
    const test = await app.inject({
      method: "POST",
      url: "/api/admin/authentication/test",
      payload: { draftId },
      cookies: { marscal_session: acme.cookie },
    });
    expect((await finish(test, acme.cookie)).headers.location).toContain("sso=tested");
    ok(await acme.request("POST", "/api/admin/authentication/activate", { draftId }));

    const provider = async (slug: string) =>
      (await guest()("GET", `/api/auth/config?organisation=${slug}`)).body.providerName;
    expect(await provider("acme")).toBe("Acme ID");
    expect(await provider("globex")).toBeNull();
    expect((await guest()("GET", "/api/auth/config")).body.providerName).toBeNull();
    expect((await app.inject({ url: "/api/auth/login?organisation=globex" })).statusCode).toBe(404);

    // The provider also claims an address that is proven in the other organisation.
    claims = identity("bob-at-acme", "bob@globex.test");
    const login = await app.inject({ url: "/api/auth/login?organisation=acme&returnTo=/app" });
    // A browser signed in to the other organisation does not change the outcome.
    const done = await finish(login, globex.cookie);
    expect(done.headers.location).toBe("/app");
    const cookie = done.cookies.find((c) => c.name === "marscal_session")?.value;
    const me = (await client({ app }, cookie)("GET", "/api/me")).body;
    expect(me.id).not.toBe(globex.me.id);
    expect(me.organisationSlug).toBe("acme");
    expect((await member("bob@globex.test")).me.id).toBe(globex.me.id);
  });

  it("books a round robin team event and keeps jobs in the right organisation", async () => {
    const team = (await globex.request("GET", "/api/teams")).body[0];
    const event = await globex.request("POST", "/api/event-types", {
      teamId: team.id,
      slug: "demo",
      title: "Globex demo",
      durationMinutes: 30,
      schedulingType: "round_robin",
      hosts: [{ userId: globex.me.id, role: "pooled" }],
    });
    ok(event, 201);
    ok(await guest()("GET", "/api/public/teams/sales/demo?organisation=globex"));
    expect((await guest()("GET", "/api/public/teams/sales/demo?organisation=acme")).status).toBe(
      404,
    );
    await app.marscal.worker.drain();
    mailer.sent.length = 0;
    const booked = await guest()("POST", "/api/public/bookings", {
      eventTypeId: event.body.id,
      start: `${upcomingMonday()}T10:00:00Z`,
      attendee: { name: "Guest", email: "guest@example.test", timezone: "UTC" },
    });
    ok(booked, 201);
    expect((await acme.request("GET", "/api/bookings")).body).toEqual([]);
    await app.marscal.worker.drain();
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(["bob@globex.test", "guest@example.test"]);
    expect(mailer.sent.find((m) => m.to === "guest@example.test")?.text).toContain("/globex/");
  });

  it("applies a trial's end to one organisation and keeps its bookings", async () => {
    await owner.query(
      `UPDATE cloud_settings SET trial_ends_at = now() - interval '1 day'
        WHERE workspace_id = marscal_shared.resolve('organisation', 'globex')`,
    );
    expect((await globex.request("GET", "/api/cloud")).body).toMatchObject({
      status: "expired",
      memberLimit: 1,
    });
    expect((await globex.request("POST", "/api/invitations", { email: "z@z.test" })).status).toBe(
      403,
    );
    expect((await globex.request("GET", "/api/bookings")).body).toHaveLength(1);
    expect((await acme.request("GET", "/api/cloud")).body.teamFeatures).toBe(true);
  });

  it("asks anonymous and unknown callers to sign in", async () => {
    for (const request of [guest(), client({ app }, "mcal_unknown")])
      for (const url of ["/api/teams", "/api/routing-forms", "/api/webhooks", "/api/api-keys"])
        expect((await request("POST", url, { name: "x", slug: "xx" })).status, url).toBeLessThan(
          500,
        );
    expect((await guest()("GET", "/api/teams")).status).toBe(401);
  });

  it("leaves nothing readable without a workspace", async () => {
    for (const table of ["users", "bookings", "teams", "scim_tokens", "api_keys", "cloud_settings"])
      expect((await runtime.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
  });
});
