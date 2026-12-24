import { AuthConfig, LogoutResult } from "@marscal/contracts";
import type { FastifyReply } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import { claimPersonalHost, loadCloudState, withinMemberLimit } from "../cloud.js";
import type { Config } from "../config.js";
import { type Queryable, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { sha256 } from "../lib/crypto.js";
import { forbidden, HttpError, notFound } from "../lib/errors.js";
import type { OidcMethods } from "./authentication.js";
import { requireUser } from "./guard.js";
import {
  acceptInvitation,
  identityAdmitted,
  pendingInvitation,
  restoreInvitedMember,
} from "./invitations.js";
import type { PendingLogin } from "./oidc.js";
import { provisionUser } from "./provision.js";
import { createSession, deleteSession } from "./sessions.js";

export const SESSION_COOKIE = "marscal_session";
export const LOGIN_COOKIE = "marscal_oidc";

/**
 * Only same-origin relative paths. Browsers drop tabs and line breaks and read a backslash as a
 * slash, so `/<tab>/evil.com` and `/\evil.com` would both leave the site.
 */
export function safeReturnTo(value: unknown): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the attack.
  if (typeof value !== "string" || /[\u0000-\u001f\u007f\\]/.test(value)) return "/";
  return /^\/(?!\/)/.test(value) ? value : "/";
}

/** Opens a session and sets its cookie. */
export async function startSession(
  reply: FastifyReply,
  db: Queryable,
  config: Pick<Config, "publicUrl" | "sessionTtlHours">,
  userId: string,
  idToken?: string,
  oidcIssuer?: string,
): Promise<void> {
  const token = await createSession(db, userId, config.sessionTtlHours, idToken, oidcIssuer);
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.publicUrl.startsWith("https://"),
    maxAge: config.sessionTtlHours * 3600,
  });
}

export async function beginOidc(
  reply: FastifyReply,
  config: AppDeps["config"],
  oidc: OidcMethods,
  returnTo: string,
  context: Partial<PendingLogin> = {},
) {
  const { url, pending } = await oidc.start(returnTo);
  reply.setCookie(LOGIN_COOKIE, JSON.stringify({ ...pending, ...context }), {
    path: "/api/auth",
    httpOnly: true,
    sameSite: "lax",
    secure: config.publicUrl.startsWith("https://"),
    signed: true,
    maxAge: 600,
  });
  return url.href;
}

export async function authRoutes(app: TypedApp, deps: AppDeps): Promise<void> {
  const { config, db } = deps;
  const { authentication } = deps;
  app.get(
    "/api/auth/config",
    { schema: { response: { 200: AuthConfig } } },
    async (): Promise<AuthConfig> => ({
      deployment: config.cloud ? "cloud" : "self_hosted",
      shared: !!config.cloud?.shared,
      organisationSlug:
        (await db.query<{ slug: string }>("SELECT slug FROM organisation_profile WHERE id = true"))
          .rows[0]?.slug ?? "",
      providerName: (await authentication.active())?.settings.providerName ?? null,
      emailLogin: config.emailLogin.enabled,
      instanceName: config.instanceName,
      calendarProviders: { google: !!config.google, microsoft: !!config.microsoft },
      feedback: !!config.feedback?.secretKey,
      sourceUrl: config.sourceUrl ?? null,
    }),
  );
  app.get<{ Querystring: { returnTo?: string } }>("/api/auth/login", async (req, reply) => {
    const active = await authentication.active();
    if (!active) throw notFound("Single sign on");
    return reply.redirect(
      await beginOidc(reply, config, active.oidc, safeReturnTo(req.query.returnTo), {
        configurationId: active.id,
        ssoRevision: active.revision,
        workspace: "workspace" in db ? db.workspace : undefined,
      }),
    );
  });

  app.get("/api/auth/callback", async (req, reply) => {
    const fail = (code: string) =>
      reply.clearCookie(LOGIN_COOKIE, { path: "/api/auth" }).redirect(`/login?error=${code}`);
    const raw = req.cookies[LOGIN_COOKIE];
    const unsigned = raw ? req.unsignCookie(raw) : undefined;
    if (!unsigned?.valid || !unsigned.value) return fail("login_expired");

    let userId: string;
    let returnTo: string;
    let idToken: string | undefined;
    let issuer: string | undefined;
    let purpose: PendingLogin["purpose"];
    try {
      const pending = JSON.parse(unsigned.value) as PendingLogin;
      purpose = pending.purpose;
      returnTo = safeReturnTo(pending.returnTo);
      if (pending.purpose) {
        const actor = requireUser(req);
        if (
          actor.viaApiKey ||
          actor.enrollmentRequired ||
          actor.id !== pending.actorId ||
          !req.cookies[SESSION_COOKIE] ||
          sha256(req.cookies[SESSION_COOKIE]).toString("hex") !== pending.sessionHash
        )
          throw forbidden("Restart this test from your signed-in account");
        if (pending.purpose === "configure") {
          if (!actor.isAdmin || !pending.configurationId) throw forbidden();
          const draft = await authentication.draft(pending.configurationId, actor.id);
          if (draft.revision !== pending.ssoRevision) throw forbidden();
          const claims = await draft.oidc.finish(new URL(req.url, config.publicUrl), pending);
          await authentication.recordTest(
            pending.configurationId,
            actor.id,
            claims,
            sha256(req.cookies[SESSION_COOKIE] ?? ""),
          );
          await audit(db, req, "sso.test", { type: "authentication", id: pending.configurationId });
        } else {
          const active = await authentication.active();
          if (
            !active ||
            active.revision !== pending.ssoRevision ||
            active.id !== pending.configurationId
          )
            throw forbidden();
          const claims = await active.oidc.finish(new URL(req.url, config.publicUrl), pending);
          authentication.assertIssuer(active.settings, claims);
          await withTx(db, async (tx) => {
            await loadCloudState(tx, "SHARE");
            const state = await authentication.state(tx, "SHARE");
            if (state.revision !== active.revision) throw forbidden();
            await authentication.bindIdentity(
              tx,
              actor.id,
              claims,
              false,
              sha256(req.cookies[SESSION_COOKIE] ?? ""),
            );
            await provisionUser(tx, claims, {
              shared: config.cloud?.shared,
              adminGroups: active.settings.adminGroups,
              defaultTimezone: config.defaultTimezone,
            });
            await audit(tx, req, "auth.sso.link", { type: "user", id: actor.id });
          });
        }
        reply.clearCookie(LOGIN_COOKIE, { path: "/api/auth" });
        return reply.redirect(
          pending.purpose === "configure"
            ? "/app/admin?tab=authentication&sso=tested"
            : "/app/settings?sso=linked",
        );
      }
      const active = await authentication.active();
      if (
        !active ||
        active.revision !== (pending.ssoRevision ?? 0) ||
        active.id !== (pending.configurationId ?? null)
      )
        throw new HttpError(400, "login_expired", "Authentication settings changed; start again");
      const { oidc, settings: oidcConfig } = active;
      const claims = await oidc.finish(new URL(req.url, config.publicUrl), pending);
      authentication.assertIssuer(oidcConfig, claims);
      issuer = claims.issuer;
      idToken = claims.idToken;
      userId = await withTx(db, async (tx) => {
        // Cloud: exclusive, so concurrent sign ins cannot overrun the member limit together; taken
        // before any users row so withinMemberLimit never upgrades it. Self-hosted has no limit.
        await loadCloudState(tx, config.cloud ? "UPDATE" : "SHARE");
        const authState = await authentication.state(tx, "SHARE");
        if (authState.revision !== active.revision)
          throw new HttpError(400, "login_expired", "Authentication settings changed; start again");
        const organisationSso = active.source === "organisation" && claims.emailVerified;
        const invitation = claims.emailVerified
          ? await pendingInvitation(tx, config, claims.email, true)
          : undefined;
        if (active.source === "organisation" && !claims.emailVerified) {
          const linked = await tx.query(
            "SELECT 1 FROM users WHERE oidc_issuer = $1 AND oidc_subject = $2 AND email = $3 AND disabled_at IS NULL",
            [claims.issuer, claims.subject, claims.email],
          );
          if (!linked.rowCount)
            throw new HttpError(
              403,
              "sso_email_verification_required",
              "Sign in by email, verify your address and connect company SSO in Settings",
            );
        }
        if (!(await identityAdmitted(tx, config, claims.email)) && !invitation && !organisationSso)
          throw new HttpError(
            403,
            "organisation_access_denied",
            "This identity cannot sign in to this organisation",
          );
        if (config.cloud && !claims.emailVerified) {
          // An already linked identity authenticates by its validated issuer/subject.
          // Require a verified email before linking a new identity or changing its email.
          const linked = await tx.query(
            `SELECT 1 FROM users WHERE oidc_issuer = $1 AND oidc_subject = $2
             AND email = $3 AND disabled_at IS NULL FOR UPDATE`,
            [claims.issuer, claims.subject, claims.email],
          );
          if (!linked.rowCount)
            throw new HttpError(
              403,
              "organisation_access_denied",
              "Verify your email before linking this identity to the organisation",
            );
        }
        if (config.waitlistOnly) {
          const admitted = await tx.query(
            `SELECT 1 FROM users WHERE disabled_at IS NULL
             AND ((oidc_issuer = $1 AND oidc_subject = $2)
               OR (email = $3 AND oidc_subject IS NULL AND auth_kind = 'sso' AND $4)
               OR (email = $3 AND $4 AND $5 AND (auth_kind = 'email' OR (oidc_issuer <> $1 AND oidc_issuer = ANY($6::text[])))))`,
            [
              claims.issuer,
              claims.subject,
              claims.email,
              claims.emailVerified,
              active.source === "organisation",
              active.previousIssuers,
            ],
          );
          if (!admitted.rowCount && !invitation)
            throw new HttpError(
              403,
              "waitlist_only",
              "Cloud registration is closed. Join the waitlist at https://marscal.io/#waitlist",
            );
        }
        const id = await withinMemberLimit(tx, config, async () => {
          await restoreInvitedMember(tx, invitation, {
            email: claims.email,
            kind: "sso",
            issuer: claims.issuer,
            subject: claims.subject,
            previousIssuers: active.previousIssuers,
          });
          const id = await provisionUser(tx, claims, {
            shared: config.cloud?.shared,
            adminGroups: oidcConfig.adminGroups,
            defaultTimezone: config.defaultTimezone,
            previousIssuers: active.source === "organisation" ? active.previousIssuers : [],
          });
          if (organisationSso)
            await tx.query("UPDATE users SET sso_admitted_at = now() WHERE id = $1", [id]);
          await acceptInvitation(tx, invitation, id);
          return id;
        });
        await claimPersonalHost(tx, config, id);
        await audit(
          tx,
          { ip: req.ip, user: { id } },
          "auth.login",
          { type: "user", id },
          { groups: claims.groups },
        );
        return id;
      });
    } catch (err) {
      if (purpose) {
        req.log.warn(
          { code: err instanceof HttpError ? err.code : "sso_connection_failed" },
          "SSO verification failed",
        );
        reply.clearCookie(LOGIN_COOKIE, { path: "/api/auth" });
        const reason = err instanceof HttpError ? err.code : "sso_connection_failed";
        return reply.redirect(
          `${purpose === "configure" ? "/app/admin?tab=authentication" : "/app/settings?tab=profile"}&ssoError=${encodeURIComponent(reason)}`,
        );
      }
      req.log.warn(
        { code: err instanceof HttpError ? err.code : "login_failed" },
        "OIDC login failed",
      );
      return fail(err instanceof HttpError ? err.code : "login_failed");
    }

    reply.clearCookie(LOGIN_COOKIE, { path: "/api/auth" });
    await startSession(reply, db, config, userId, idToken, issuer);
    return reply.redirect(returnTo);
  });

  app.post(
    "/api/auth/logout",
    { schema: { response: { 200: LogoutResult } } },
    async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE];
      const ended = token ? await deleteSession(db, token) : null;
      const active = await authentication.active();
      reply.clearCookie(SESSION_COOKIE, { path: "/" });
      // SSO sessions also end the IdP session, so "sign out" really signs out.
      // Email sessions have no ID token and stay on marscal.
      return {
        redirectUrl:
          ended?.idToken && active && ended.issuer === active.settings.issuer
            ? await active.oidc.endSessionUrl(ended.idToken, `${config.publicUrl}/login`)
            : null,
      };
    },
  );
}
