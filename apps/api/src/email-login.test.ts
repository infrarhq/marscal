import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentStep, totpAt } from "./auth/totp.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";
import { SoftAuthenticator } from "./test/soft-authenticator.js";

const dbUp = await databaseAvailable();

describe.skipIf(!dbUp)("email sign in and two-factor", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());

  const post = async (url: string, payload: object, cookies: Record<string, string> = {}) => {
    const res = await h.app.inject({ method: "POST", url, payload, cookies });
    const cookie = (name: string) => res.cookies.find((c) => c.name === name)?.value;
    return { status: res.statusCode, body: res.body ? res.json() : undefined, cookie };
  };

  const lastMailTo = (email: string) =>
    h.mailer.sent.filter((m) => m.to === email.toLowerCase()).at(-1);
  const codeFor = (email: string) => {
    const code = lastMailTo(email)?.subject.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`no code sent to ${email}`);
    return code;
  };

  /** Asks for a code and enters it; returns the verify response. */
  const signIn = async (email: string, extra: object = {}) => {
    await h.db.query("DELETE FROM login_codes WHERE email = $1", [email]);
    expect((await post("/api/auth/email/start", { email })).body).toEqual({ sent: true });
    return post("/api/auth/email/verify", { email, code: codeFor(email), ...extra });
  };

  const session = async (email: string) => {
    const res = await signIn(email);
    expect(res.body.status).toBe("signed_in");
    return res.cookie("marscal_session") as string;
  };

  describe("codes by email", () => {
    it("creates the account on first sign in and signs in with the code", async () => {
      const res = await signIn("Grace@Example.com", {
        timezone: "Europe/Rome",
        returnTo: "/app/bookings",
      });
      expect(res.body).toEqual({ status: "signed_in", returnTo: "/app/bookings" });
      const me = await client(h, res.cookie("marscal_session"))("GET", "/api/me");
      expect(me.body).toMatchObject({
        email: "grace@example.com",
        username: "grace",
        timezone: "Europe/Rome",
        isAdmin: false,
        authMethod: "email",
        security: {
          totp: false,
          passkeys: 0,
          recoveryCodesLeft: 0,
          enrollmentRequired: false,
          suggest: false,
        },
      });
      const schedules = await client(h, res.cookie("marscal_session"))("GET", "/api/schedules");
      expect(schedules.body).toHaveLength(1);
    });

    it("sends the code, never storing it in clear", async () => {
      await signIn("grace@example.com");
      const mail = lastMailTo("grace@example.com");
      expect(mail?.subject).toMatch(/^Your sign in code: \d{6}$/);
      const code = codeFor("grace@example.com");
      const { rows } = await h.db.query("SELECT code_hash FROM login_codes");
      expect(JSON.stringify(rows)).not.toContain(code);
    });

    it("refuses wrong codes and locks the code after five tries", async () => {
      const email = "lock@example.com";
      await post("/api/auth/email/start", { email });
      const good = codeFor(email);
      const wrong = good === "000000" ? "111111" : "000000";
      for (let i = 0; i < 4; i++) {
        const res = await post("/api/auth/email/verify", { email, code: wrong });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("invalid_code");
      }
      expect((await post("/api/auth/email/verify", { email, code: wrong })).status).toBe(429);
      const late = await post("/api/auth/email/verify", { email, code: good });
      expect(late.body.error).toBe("too_many_attempts");
    });

    it("invalidates earlier codes and caps emails per address", async () => {
      const email = "many@example.com";
      await post("/api/auth/email/start", { email });
      const first = codeFor(email);
      await post("/api/auth/email/start", { email });
      const second = codeFor(email);
      if (first !== second)
        expect((await post("/api/auth/email/verify", { email, code: first })).status).toBe(400);
      const before = h.mailer.sent.length;
      expect((await post("/api/auth/email/start", { email })).body).toEqual({ sent: true });
      expect((await post("/api/auth/email/start", { email })).body).toEqual({ sent: true });
      expect(h.mailer.sent.length).toBe(before + 1);
    });

    it("answers the same for SSO accounts, which get a notice instead of a code", async () => {
      await h.login({ subject: "sso-1", email: "sso@example.com" });
      expect((await post("/api/auth/email/start", { email: "sso@example.com" })).body).toEqual({
        sent: true,
      });
      const mail = lastMailTo("sso@example.com");
      expect(mail?.subject).toBe("Sign in to marscal test");
      expect(mail?.text).toContain("signs in through Test");
      expect(mail?.subject).not.toMatch(/\d{6}/);
    });

    it("keeps SSO and email accounts apart", async () => {
      await session("split@example.com");
      await expect(h.login({ subject: "sso-2", email: "split@example.com" })).rejects.toThrow(
        /email_in_use/,
      );
    });

    it("makes configured addresses admins", async () => {
      const me = await client(h, await session("owner@example.com"))("GET", "/api/me");
      expect(me.body.isAdmin).toBe(true);
    });

    it("does not send disabled accounts a code", async () => {
      await session("gone@example.com");
      await h.db.query("UPDATE users SET disabled_at = now() WHERE email = 'gone@example.com'");
      const before = h.mailer.sent.length;
      expect((await post("/api/auth/email/start", { email: "gone@example.com" })).body).toEqual({
        sent: true,
      });
      expect(h.mailer.sent.length).toBe(before);
    });

    it("signs out without sending email accounts to the identity provider", async () => {
      const s = await session("grace@example.com");
      const res = await post("/api/auth/logout", {}, { marscal_session: s });
      expect(res.body).toEqual({ redirectUrl: null });
    });
  });

  describe("authenticator app and recovery codes", () => {
    const email = "totp@example.com";
    let call: ReturnType<typeof client>;
    let secret: string;
    let recovery: string[];

    it("sets up an authenticator app and hands out recovery codes once", async () => {
      call = client(h, await session(email));
      const setup = await call("POST", "/api/me/totp/setup", {});
      expect(setup.body.otpauthUrl).toMatch(
        /^otpauth:\/\/totp\/marscal%20test%3Atotp%40example\.com\?/,
      );
      secret = setup.body.secret;
      expect((await call("POST", "/api/me/totp/confirm", { code: "123456" })).status).toBe(400);
      const confirm = await call("POST", "/api/me/totp/confirm", {
        code: totpAt(secret, currentStep()),
      });
      expect(confirm.status).toBe(200);
      recovery = confirm.body.recoveryCodes;
      expect(recovery).toHaveLength(10);
      expect(recovery[0]).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
      expect((await call("GET", "/api/me")).body.security).toMatchObject({
        totp: true,
        recoveryCodesLeft: 10,
      });
      expect((await call("POST", "/api/me/totp/setup", {})).status).toBe(409);
    });

    it("asks for the second factor after the email code", async () => {
      const res = await signIn(email, { returnTo: "/app/teams" });
      expect(res.body).toEqual({
        status: "mfa_required",
        methods: { totp: true, passkey: false },
      });
      expect(res.cookie("marscal_session")).toBeUndefined();
      const mfa = { marscal_mfa: res.cookie("marscal_mfa") as string };
      // The code accepted at confirmation cannot be replayed.
      const replay = await post("/api/auth/mfa/code", { code: totpAt(secret, currentStep()) }, mfa);
      expect(replay.status).toBe(400);
      const next = await post(
        "/api/auth/mfa/code",
        { code: totpAt(secret, currentStep() + 1) },
        mfa,
      );
      expect(next.body).toEqual({ status: "signed_in", returnTo: "/app/teams" });
      expect(next.cookie("marscal_session")).toBeTruthy();
      expect((await post("/api/auth/mfa/code", { code: "999999" }, mfa)).status).toBe(401);
    });

    it("accepts each recovery code once, in any case or spacing", async () => {
      const first = await signIn(email);
      const mfa = { marscal_mfa: first.cookie("marscal_mfa") as string };
      const code = (recovery[0] as string).toUpperCase().replace("-", " ");
      expect((await post("/api/auth/mfa/code", { code }, mfa)).body.status).toBe("signed_in");
      const again = await signIn(email);
      const mfa2 = { marscal_mfa: again.cookie("marscal_mfa") as string };
      const reused = await post("/api/auth/mfa/code", { code: recovery[0] as string }, mfa2);
      expect(reused.body.error).toBe("invalid_code");
      expect((await call("GET", "/api/me")).body.security.recoveryCodesLeft).toBe(9);
    });

    it("locks the second step after five wrong codes", async () => {
      const res = await signIn(email);
      const mfa = { marscal_mfa: res.cookie("marscal_mfa") as string };
      for (let i = 0; i < 4; i++)
        expect((await post("/api/auth/mfa/code", { code: "abcd-efgh" }, mfa)).status).toBe(400);
      expect((await post("/api/auth/mfa/code", { code: "abcd-efgh" }, mfa)).status).toBe(429);
      const good = await post("/api/auth/mfa/code", { code: recovery[1] as string }, mfa);
      expect(good.status).toBe(429);
    });

    it("removes the authenticator app and its recovery codes", async () => {
      expect((await call("DELETE", "/api/me/totp")).status).toBe(204);
      expect((await call("GET", "/api/me")).body.security).toMatchObject({
        totp: false,
        recoveryCodesLeft: 0,
      });
      expect((await signIn(email)).body.status).toBe("signed_in");
    });
  });

  describe("passkeys", () => {
    const email = "passkey@example.com";
    const authenticator = new SoftAuthenticator("marscal.test", "http://marscal.test");
    let call: ReturnType<typeof client>;
    let cookies: Record<string, string>;

    const register = async (name: string, device: SoftAuthenticator) => {
      const options = await h.app.inject({
        method: "POST",
        url: "/api/me/passkeys/options",
        payload: {},
        cookies,
      });
      expect(options.statusCode).toBe(200);
      const reg = options.cookies.find((c) => c.name === "marscal_passkey")?.value as string;
      const res = await h.app.inject({
        method: "POST",
        url: "/api/me/passkeys",
        payload: { name, response: device.register(options.json()) },
        cookies: { ...cookies, marscal_passkey: reg },
      });
      return { status: res.statusCode, body: res.json() };
    };

    it("registers a passkey with a verified attestation", async () => {
      cookies = { marscal_session: await session(email) };
      call = client(h, cookies.marscal_session);
      const res = await register("Mac", authenticator);
      expect(res.status).toBe(200);
      expect(res.body.passkey).toMatchObject({ name: "Mac", backedUp: true, lastUsedAt: null });
      expect(res.body.recoveryCodes).toHaveLength(10);
      const second = await register(
        "iPhone",
        new SoftAuthenticator("marscal.test", "http://marscal.test"),
      );
      expect(second.body.recoveryCodes).toBeNull();
      expect((await call("GET", "/api/me/passkeys")).body).toHaveLength(2);
    });

    it("refuses a registration made for another site", async () => {
      const evil = new SoftAuthenticator("marscal.test", "https://evil.example");
      expect((await register("Evil", evil)).body.error).toBe("passkey_failed");
    });

    it("signs in with the passkey as second step", async () => {
      const res = await signIn(email);
      expect(res.body.methods).toEqual({ totp: false, passkey: true });
      const mfa = { marscal_mfa: res.cookie("marscal_mfa") as string };
      const options = await post("/api/auth/mfa/passkey/options", {}, mfa);
      expect(options.body.allowCredentials).toHaveLength(2);
      const done = await post(
        "/api/auth/mfa/passkey/verify",
        { response: authenticator.authenticate(options.body) },
        mfa,
      );
      expect(done.body.status).toBe("signed_in");
      const list = (await call("GET", "/api/me/passkeys")).body;
      expect(list.find((p: { name: string }) => p.name === "Mac").lastUsedAt).not.toBeNull();
    });

    it("refuses a passkey answer to a different challenge", async () => {
      const res = await signIn(email);
      const mfa = { marscal_mfa: res.cookie("marscal_mfa") as string };
      await post("/api/auth/mfa/passkey/options", {}, mfa);
      const forged = authenticator.authenticate({ challenge: "bm90LXRoZS1jaGFsbGVuZ2U" });
      const out = await post("/api/auth/mfa/passkey/verify", { response: forged }, mfa);
      expect(out.body.error).toBe("passkey_failed");
    });

    it("renames and removes passkeys", async () => {
      const [first] = (await call("GET", "/api/me/passkeys")).body;
      const renamed = await call("PATCH", `/api/me/passkeys/${first.id}`, { name: "Work Mac" });
      expect(renamed.body.name).toBe("Work Mac");
      expect((await call("DELETE", `/api/me/passkeys/${first.id}`)).status).toBe(204);
      expect((await call("GET", "/api/me/passkeys")).body).toHaveLength(1);
    });
  });

  describe("policy and suggestions", () => {
    it("keeps second factors for email accounts only", async () => {
      const sso = await h.login({ subject: "sso-3", email: "sso3@example.com" });
      const call = client(h, sso);
      expect((await call("POST", "/api/me/totp/setup", {})).status).toBe(403);
      expect((await call("GET", "/api/me")).body.authMethod).toBe("sso");
    });

    it("suggests a second factor after the first booking, until dismissed", async () => {
      const call = client(h, await session("host@example.com"));
      expect((await call("GET", "/api/me")).body.security.suggest).toBe(false);
      const et = await call("POST", "/api/event-types", {
        slug: "chat",
        title: "Chat",
        durationMinutes: 30,
        minimumNoticeMinutes: 0,
      });
      const booked = await client(h)("POST", "/api/public/bookings", {
        eventTypeId: et.body.id,
        start: `${upcomingMonday()}T10:00:00.000Z`,
        attendee: { name: "Guest", email: "guest@example.com", timezone: "UTC" },
      });
      expect(booked.status).toBe(201);
      expect((await call("GET", "/api/me")).body.security.suggest).toBe(true);
      expect((await call("POST", "/api/me/security/dismiss-suggestion", {})).status).toBe(204);
      expect((await call("GET", "/api/me")).body.security.suggest).toBe(false);
    });

    it("requires a second factor when the instance says so", async () => {
      const admin = client(h, await session("owner@example.com"));
      // An admin without a second factor would lock themselves out.
      const early = await admin("PUT", "/api/admin/settings", { requireTwoFactor: true });
      expect(early.body.error).toBe("two_factor_required");
      const own = await admin("POST", "/api/me/totp/setup", {});
      await admin("POST", "/api/me/totp/confirm", {
        code: totpAt(own.body.secret, currentStep()),
      });
      const put = await admin("PUT", "/api/admin/settings", { requireTwoFactor: true });
      expect(put.body.requireTwoFactor).toBe(true);

      const call = client(h, await session("newbie@example.com"));
      expect((await call("GET", "/api/me")).body.security.enrollmentRequired).toBe(true);
      const blocked = await call("GET", "/api/event-types");
      expect(blocked.status).toBe(403);
      expect(blocked.body.error).toBe("two_factor_required");

      const setup = await call("POST", "/api/me/totp/setup", {});
      const confirm = await call("POST", "/api/me/totp/confirm", {
        code: totpAt(setup.body.secret, currentStep()),
      });
      expect(confirm.status).toBe(200);
      expect((await call("GET", "/api/event-types")).status).toBe(200);
      expect((await call("DELETE", "/api/me/totp")).body.error).toBe("two_factor_required");

      const users = await admin("GET", "/api/admin/users?q=newbie");
      expect(users.body[0]).toMatchObject({ authMethod: "email", twoFactor: true, pending: false });
      await admin("PUT", "/api/admin/settings", { requireTwoFactor: false });
    });
  });
});
