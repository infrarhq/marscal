import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityClaims } from "./auth/oidc.js";
import { client, createHarness, databaseAvailable, type Harness } from "./test/harness.js";

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("organisation-managed SSO", () => {
  let h: Harness;
  let ownerToken: string;
  let owner: ReturnType<typeof client>;
  let memberToken: string;
  let member: ReturnType<typeof client>;
  let ownerId: string;
  let draftId: string;
  let dynamicClaims: IdentityClaims;
  const issuer = "https://company.example/oidc";
  const secret = "never-return-this-secret";
  const claim = (overrides: Partial<IdentityClaims> = {}): IdentityClaims => ({
    issuer,
    subject: "owner-new",
    email: "owner@example.com",
    emailVerified: true,
    name: "Owner",
    preferredUsername: undefined,
    groups: ["company-admins"],
    idToken: "new-id-token",
    ...overrides,
  });
  const input = (revision = 0, extras: object = {}) => ({
    providerName: "Company SSO",
    issuer,
    clientId: "company-client",
    tokenEndpointAuthMethod: "client_secret_post",
    clientSecret: secret,
    scopes: "openid email profile",
    groupsClaim: "groups",
    adminGroups: ["company-admins"],
    revision,
    ...extras,
  });
  const cookie = (res: { cookies: { name: string; value: string }[] }) =>
    res.cookies.find((c) => c.name === "marscal_oidc")?.value ?? "missing";
  async function testStart(id = draftId, token = ownerToken) {
    return h.app.inject({
      method: "POST",
      url: "/api/admin/authentication/test",
      cookies: { marscal_session: token },
      payload: { draftId: id },
    });
  }
  async function callback(pending: string, token?: string) {
    return h.app.inject({
      method: "GET",
      url: "/api/auth/callback?code=test&state=s",
      cookies: { marscal_oidc: pending, ...(token ? { marscal_session: token } : {}) },
    });
  }
  async function testLogin(id = draftId, claims = claim(), token = ownerToken) {
    dynamicClaims = claims;
    const start = await testStart(id, token);
    expect(start.statusCode).toBe(200);
    return callback(cookie(start), token);
  }
  async function normalLogin(claims = claim()) {
    dynamicClaims = claims;
    const start = await h.app.inject({ method: "GET", url: "/api/auth/login" });
    return callback(cookie(start));
  }
  const recoveryCode = (email: string) => {
    const code = h.mailer.sent.findLast((m) => m.to === email)?.subject.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error("Missing code");
    return code;
  };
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
      oidcFactory: (settings) => ({
        start: async (returnTo) => {
          if (settings.issuer.includes("unavailable")) throw new Error("unreachable");
          return {
            url: new URL(`${settings.issuer}/authorize`),
            pending: { state: "s", nonce: "n", verifier: "v", returnTo },
          };
        },
        finish: async () => dynamicClaims,
        endSessionUrl: async () => `${settings.issuer}/logout`,
      }),
    });
    ownerToken = await h.login({
      subject: "owner",
      email: "owner@example.com",
      groups: ["marscal-admins"],
    });
    owner = client(h, ownerToken);
    ownerId = (await owner("GET", "/api/me")).body.id;
    memberToken = await h.login({ subject: "member", email: "member@example.com" });
    member = client(h, memberToken);
    h.config.waitlistOnly = true;
  });
  afterAll(() => h?.close());

  it("shows bootstrap SSO without exposing its secret, protects settings and validates public HTTPS input", async () => {
    const initial = await owner("GET", "/api/admin/authentication");
    expect(initial.body).toMatchObject({
      source: "environment",
      revision: 0,
      canConfigure: true,
      emailRecoveryReady: false,
      callbackUrl: "http://marscal.test/api/auth/callback",
    });
    expect(JSON.stringify(initial.body)).not.toContain('"clientSecret"');
    expect((await member("GET", "/api/admin/authentication")).status).toBe(403);
    expect((await client(h)("GET", "/api/admin/authentication")).status).toBe(401);
    const key = (await owner("POST", "/api/api-keys", { name: "no-sso-config" })).body.key;
    expect((await client(h, key)("POST", "/api/admin/authentication/draft", input())).status).toBe(
      403,
    );
    for (const url of [
      "http://idp.example",
      "https://127.0.0.1",
      "https://[::1]",
      "https://identity.internal",
      "https://idp.example?x=1",
    ]) {
      expect(
        (await owner("POST", "/api/admin/authentication/draft", input(0, { issuer: url }))).body
          .error,
      ).toBe("invalid_sso_issuer");
    }
    expect(
      (await owner("POST", "/api/admin/authentication/draft", input(0, { scopes: "profile" })))
        .status,
    ).toBe(400);
  });
  it("stores an encrypted draft without changing live sign-in, and rejects activation without test or recovery", async () => {
    const saved = await owner("POST", "/api/admin/authentication/draft", input());
    expect(saved.status).toBe(200);
    draftId = saved.body.draft.id;
    expect(JSON.stringify(saved.body)).not.toContain(secret);
    expect((await owner("GET", "/api/auth/config")).body.providerName).toBe("Test");
    const sealed = (
      await h.db.query("SELECT settings FROM sso_configurations WHERE id = $1", [draftId])
    ).rows[0].settings as Buffer;
    expect(sealed.toString("utf8")).not.toContain(secret);
    expect(
      (await owner("POST", "/api/admin/authentication/activate", { draftId })).body.error,
    ).toBe("sso_recovery_required");
    const unreachable = await owner(
      "POST",
      "/api/admin/authentication/draft",
      input(0, { issuer: "https://unavailable.example" }),
    );
    expect(
      (
        await owner("POST", "/api/admin/authentication/test", {
          draftId: unreachable.body.draft.id,
        })
      ).body.error,
    ).toBe("sso_connection_failed");
    expect((await owner("GET", "/api/auth/config")).body.providerName).toBe("Test");
  });
  it("requires email proof to enable recovery and preserves the SSO identity", async () => {
    expect((await testLogin(draftId, claim({ emailVerified: false }))).headers.location).toContain(
      "sso_identity_mismatch",
    );
    expect((await owner("POST", "/api/auth/recovery/start")).status).toBe(200);
    await h.drain();
    expect((await owner("POST", "/api/auth/recovery/verify", { code: "999999" })).status).toBe(400);
    const proof = recoveryCode("owner@example.com");
    expect((await owner("POST", "/api/auth/recovery/verify", { code: proof })).status).toBe(200);
    expect((await owner("GET", "/api/me")).body).toMatchObject({
      authMethod: "email",
      ssoLinked: true,
    });
    expect((await owner("GET", "/api/admin/authentication")).body).toMatchObject({
      emailRecoveryReady: true,
      emailVerificationFresh: true,
    });
    expect((await owner("POST", "/api/auth/recovery/verify", { code: proof })).status).toBe(400);
    expect(
      (await owner("POST", "/api/admin/authentication/activate", { draftId })).body.error,
    ).toBe("sso_test_required");
  });
  it("binds tests to their initiating session and identity, requires admin groups and never creates a test account", async () => {
    const start = await testStart();
    dynamicClaims = claim();
    const wrongSession = await callback(cookie(start), memberToken);
    expect(wrongSession.headers.location).toContain("ssoError=");
    expect((await owner("GET", "/api/admin/authentication")).body.draft?.tested).not.toBe(true);
    const wrongEmail = await testLogin(draftId, claim({ email: "outsider@external.test" }));
    expect(wrongEmail.headers.location).toContain("sso_identity_mismatch");
    expect(
      (await h.db.query("SELECT 1 FROM users WHERE email = 'outsider@external.test'")).rowCount,
    ).toBe(0);
    expect((await testLogin(draftId, claim({ emailVerified: false }))).headers.location).toContain(
      "sso=tested",
    );
    expect((await testLogin(draftId, claim({ groups: [] }))).headers.location).toContain(
      "sso_admin_group_missing",
    );
    const result = await testLogin();
    expect(result.headers.location).toBe("/app/admin?tab=authentication&sso=tested");
    expect(result.cookies.some((c) => c.name === "marscal_session")).toBe(false);
    expect((await owner("GET", "/api/auth/config")).body.providerName).toBe("Test");
  });
  it("activates only a fresh tested draft, uses it for login without restart and rejects old login states", async () => {
    const oldLogin = await h.app.inject({ method: "GET", url: "/api/auth/login" });
    const activated = await owner("POST", "/api/admin/authentication/activate", { draftId });
    expect(activated.status).toBe(200);
    expect(activated.body).toMatchObject({
      source: "organisation",
      revision: 1,
      active: { providerName: "Company SSO" },
      draft: null,
    });
    expect((await owner("GET", "/api/auth/config")).body.providerName).toBe("Company SSO");
    expect((await callback(cookie(oldLogin))).headers.location).toBe("/login?error=login_expired");
    const logged = await normalLogin();
    expect(logged.cookies.some((c) => c.name === "marscal_session")).toBe(true);
    const row = (
      await h.db.query("SELECT oidc_issuer, oidc_subject, auth_kind FROM users WHERE id = $1", [
        ownerId,
      ])
    ).rows[0];
    expect(row).toMatchObject({
      oidc_issuer: issuer,
      oidc_subject: "owner-new",
      auth_kind: "email",
    });
    // Existing invited/known SSO members can migrate by verified email to the explicitly selected provider.
    const migrated = await normalLogin(
      claim({ subject: "member-new", email: "member@example.com", groups: [] }),
    );
    expect(migrated.cookies.some((c) => c.name === "marscal_session")).toBe(true);
  });
  it("retains the waitlist gate and requires explicit account linking for existing email members", async () => {
    const closed = await normalLogin(
      claim({ subject: "unknown", email: "unknown@external.test", groups: [] }),
    );
    expect(closed.headers.location).toBe("/login?error=waitlist_only");
    await owner("POST", "/api/invitations", { email: "email-member@external.test" });
    await client(h)("POST", "/api/auth/email/start", { email: "email-member@external.test" });
    const signed = await h.app.inject({
      method: "POST",
      url: "/api/auth/email/verify",
      payload: {
        email: "email-member@external.test",
        code: recoveryCode("email-member@external.test"),
      },
    });
    const token = signed.cookies.find((c) => c.name === "marscal_session")?.value ?? "missing";
    const emailMember = client(h, token);
    const claims = claim({
      subject: "email-member",
      email: "email-member@external.test",
      groups: [],
    });
    expect((await normalLogin(claims)).headers.location).toContain("email_in_use");
    await emailMember("POST", "/api/auth/recovery/start");
    await h.drain();
    expect(
      (
        await emailMember("POST", "/api/auth/recovery/verify", {
          code: recoveryCode("email-member@external.test"),
        })
      ).status,
    ).toBe(200);
    dynamicClaims = { ...claims, emailVerified: false };
    const link = await h.app.inject({
      method: "POST",
      url: "/api/auth/sso/link",
      cookies: { marscal_session: token },
    });
    expect((await callback(cookie(link), token)).headers.location).toBe("/app/settings?sso=linked");
    expect((await emailMember("GET", "/api/me")).body).toMatchObject({
      authMethod: "email",
      ssoLinked: true,
    });
    expect((await normalLogin(claims)).cookies.some((c) => c.name === "marscal_session")).toBe(
      true,
    );
  });
  it("admits verified identities from the organisation provider after public signup opens, as bookable members", async () => {
    h.config.waitlistOnly = false;
    const result = await normalLogin(
      claim({ subject: "org-member", email: "org-member@external.test", groups: [] }),
    );
    const token = result.cookies.find((c) => c.name === "marscal_session")?.value ?? "missing";
    expect((await client(h, token)("GET", "/api/me")).status).toBe(200);
    expect(
      (await owner("GET", "/api/cloud")).body.members.find(
        (u: { email: string }) => u.email === "org-member@external.test",
      ),
    ).toMatchObject({ bookable: true });
    expect(
      (
        await normalLogin(
          claim({
            subject: "unverified",
            email: "unverified@external.test",
            emailVerified: false,
            groups: [],
          }),
        )
      ).headers.location,
    ).toContain("sso_email_verification_required");
    h.config.waitlistOnly = true;
  });
  it("supports secret-preserving drafts, rejects stale revisions and requires a new test after edits", async () => {
    const edited = await owner("POST", "/api/admin/authentication/draft", {
      ...input(1),
      clientSecret: undefined,
      providerName: "Renamed SSO",
    });
    expect(edited.status).toBe(200);
    expect(edited.body.draft.tested).toBe(false);
    const editedId = edited.body.draft.id;
    expect(
      (await owner("POST", "/api/admin/authentication/activate", { draftId: editedId })).body.error,
    ).toBe("sso_test_required");
    const savedAgain = await owner("POST", "/api/admin/authentication/draft", {
      ...input(1),
      clientSecret: undefined,
      secretFromDraftId: editedId,
      providerName: "Again",
    });
    expect(savedAgain.status).toBe(200);
    expect((await owner("POST", "/api/admin/authentication/draft", input(0))).body.error).toBe(
      "sso_changed",
    );
    expect(
      (await owner("POST", "/api/admin/authentication/activate", { draftId })).body.error,
    ).toBe("sso_draft_expired");
    const tested = savedAgain.body.draft.id;
    await testLogin(tested);
    await h.db.query(
      "UPDATE sso_configurations SET tested_at = now() - interval '16 minutes' WHERE id = $1",
      [tested],
    );
    expect(
      (await owner("POST", "/api/admin/authentication/activate", { draftId: tested })).body.error,
    ).toBe("sso_test_required");
  });
  it("requires fresh email verification for changes and keeps SSO login working after Team access ends", async () => {
    await h.db.query(
      "UPDATE sessions SET email_verified_at = now() - interval '16 minutes' WHERE user_id = $1",
      [ownerId],
    );
    expect((await owner("DELETE", "/api/admin/authentication")).body.error).toBe(
      "sso_recovery_required",
    );
    if (!h.config.cloud) throw new Error("Missing test cloud config");
    h.config.cloud.teamAccessUntil = "2000-01-01T00:00:00Z";
    expect((await owner("POST", "/api/admin/authentication/draft", input(1))).body.error).toBe(
      "team_plan_required",
    );
    expect((await normalLogin()).cookies.some((c) => c.name === "marscal_session")).toBe(true);
    if (!h.config.cloud) throw new Error("Missing test cloud config");
    h.config.cloud.teamAccessUntil = "2030-01-01T00:00:00Z";
    await owner("POST", "/api/auth/recovery/start");
    await h.drain();
    expect(
      (
        await owner("POST", "/api/auth/recovery/verify", {
          code: recoveryCode("owner@example.com"),
        })
      ).status,
    ).toBe(200);
  });
  it("disables SSO explicitly, keeps email recovery usable and does not resurrect the environment provider", async () => {
    const disabled = await owner("DELETE", "/api/admin/authentication");
    expect(disabled.status).toBe(200);
    expect(disabled.body).toMatchObject({ source: "disabled", active: null });
    expect((await owner("GET", "/api/auth/config")).body.providerName).toBeNull();
    expect((await h.app.inject({ method: "GET", url: "/api/auth/login" })).statusCode).toBe(404);
    await client(h)("POST", "/api/auth/email/start", { email: "owner@example.com" });
    expect(
      (
        await client(h)("POST", "/api/auth/email/verify", {
          email: "owner@example.com",
          code: recoveryCode("owner@example.com"),
        })
      ).body.status,
    ).toBe("signed_in");
    expect(
      (await owner("GET", "/api/admin/audit")).body.some(
        (a: { action: string }) => a.action === "sso.activate",
      ),
    ).toBe(true);
  });
});

describe.skipIf(!dbUp)("email-first cloud organisation onboarding", () => {
  it("configures and uses SSO entirely through the app with no operator OIDC settings", async () => {
    const claims: IdentityClaims = {
      issuer: "https://new-company.example/oidc",
      subject: "new-owner",
      email: "owner@example.com",
      emailVerified: false,
      name: "New owner",
      preferredUsername: undefined,
      groups: [],
      idToken: "company-token",
    };
    const h = await createHarness({
      config: {
        oidc: undefined,
        cloud: {
          allowedEmails: ["owner@example.com"],
          allowedDomains: [],
          hostLimit: 5,
          teamAccessUntil: "2030-01-01T00:00:00Z",
        },
      },
      oidcFactory: (settings) => ({
        start: async (returnTo) => ({
          url: new URL(`${settings.issuer}/authorize`),
          pending: { state: "s", nonce: "n", verifier: "v", returnTo },
        }),
        finish: async () => claims,
        endSessionUrl: async () => null,
      }),
    });
    try {
      const guest = client(h);
      expect((await guest("GET", "/api/auth/config")).body.providerName).toBeNull();
      await guest("POST", "/api/auth/email/start", { email: claims.email });
      const latestCode = () =>
        h.mailer.sent.findLast((m) => m.to === claims.email)?.subject.match(/\b(\d{6})\b/)?.[1] ??
        "missing";
      const login = await h.app.inject({
        method: "POST",
        url: "/api/auth/email/verify",
        payload: { email: claims.email, code: latestCode() },
      });
      const token = login.cookies.find((c) => c.name === "marscal_session")?.value ?? "missing";
      const owner = client(h, token);
      expect((await owner("GET", "/api/me")).body.isAdmin).toBe(true);
      const data = await owner("POST", "/api/admin/authentication/draft", {
        providerName: "New company",
        issuer: claims.issuer,
        clientId: "new-company-client",
        clientSecret: "new-company-secret",
        tokenEndpointAuthMethod: "client_secret_basic",
        scopes: "openid email profile",
        groupsClaim: "groups",
        adminGroups: [],
        revision: 0,
      });
      expect(data.status).toBe(200);
      const draftId = data.body.draft.id;
      expect(
        (await owner("POST", "/api/admin/authentication/activate", { draftId })).body.error,
      ).toBe("sso_recovery_required");
      await owner("POST", "/api/auth/recovery/start");
      await h.drain();
      expect(
        (await owner("POST", "/api/auth/recovery/verify", { code: latestCode() })).status,
      ).toBe(200);
      const start = await h.app.inject({
        method: "POST",
        url: "/api/admin/authentication/test",
        cookies: { marscal_session: token },
        payload: { draftId },
      });
      expect(start.statusCode).toBe(200);
      const pending = start.cookies.find((c) => c.name === "marscal_oidc")?.value ?? "missing";
      const tested = await h.app.inject({
        method: "GET",
        url: "/api/auth/callback?code=test&state=s",
        cookies: { marscal_oidc: pending, marscal_session: token },
      });
      expect(tested.headers.location).toBe("/app/admin?tab=authentication&sso=tested");
      expect((await owner("POST", "/api/admin/authentication/activate", { draftId })).status).toBe(
        200,
      );
      expect((await guest("GET", "/api/auth/config")).body.providerName).toBe("New company");
      const normal = await h.app.inject({ method: "GET", url: "/api/auth/login" });
      const signed = await h.app.inject({
        method: "GET",
        url: "/api/auth/callback?code=test&state=s",
        cookies: {
          marscal_oidc: normal.cookies.find((c) => c.name === "marscal_oidc")?.value ?? "missing",
        },
      });
      const newToken = signed.cookies.find((c) => c.name === "marscal_session")?.value ?? "missing";
      expect((await client(h, newToken)("GET", "/api/me")).body).toMatchObject({
        isAdmin: true,
        authMethod: "email",
        ssoLinked: true,
      });
      expect((await owner("GET", "/api/cloud")).body).toMatchObject({
        memberCount: 1,
        paymentsConnected: false,
      });
      expect(h.config.oidc).toBeUndefined();
    } finally {
      await h.close();
    }
  });
});
