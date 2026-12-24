import { randomInt } from "node:crypto";
import {
  AuthenticationOverview,
  EmailLoginStarted,
  EmailRecoveryOverview,
  ScimOverview,
  SsoDraftId,
  SsoDraftInput,
  SsoRecoveryCode,
  SsoRedirect,
} from "@marscal/contracts";
import type { FastifyRequest } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin, requireUser } from "../auth/guard.js";
import { beginOidc, SESSION_COOKIE } from "../auth/routes.js";
import { loadCloudState, requireCloudTeam } from "../cloud.js";
import { withTx } from "../db/pool.js";
import { cancelGroup, enqueue } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { hashesEqual, keyedHash, newToken, sha256 } from "../lib/crypto.js";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../lib/errors.js";
import { recoveryCodeEmail } from "../notifications/account-emails.js";

function webUser(req: FastifyRequest, admin = false) {
  const user = admin ? requireAdmin(req) : requireUser(req);
  if (user.viaApiKey || user.enrollmentRequired)
    throw forbidden("Use your signed-in web session with the required account security");
  return user;
}

export async function authenticationRoutes(app: TypedApp, deps: AppDeps) {
  const { authentication: service, config, db } = deps;
  app.get(
    "/api/admin/authentication",
    { schema: { response: { 200: AuthenticationOverview } } },
    async (req) =>
      service.overview(webUser(req, true).id, sha256(req.cookies[SESSION_COOKIE] ?? "")),
  );
  app.post(
    "/api/admin/authentication/draft",
    {
      schema: { body: SsoDraftInput, response: { 200: AuthenticationOverview } },
      config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
    },
    async (req) => {
      const user = webUser(req, true);
      await requireCloudTeam(db, config);
      const draftId = await service.saveDraft(user.id, req.body);
      await audit(db, req, "sso.draft.save", { type: "authentication", id: draftId ?? "instance" });
      return service.overview(user.id, sha256(req.cookies[SESSION_COOKIE] ?? ""));
    },
  );
  app.post(
    "/api/admin/authentication/test",
    {
      schema: { body: SsoDraftId, response: { 200: SsoRedirect } },
      config: { rateLimit: { max: 15, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const user = webUser(req, true);
      await requireCloudTeam(db, config);
      const draft = await service.draft(req.body.draftId, user.id);
      const token = req.cookies[SESSION_COOKIE];
      if (!token) throw forbidden();
      try {
        return {
          url: await beginOidc(reply, config, draft.oidc, "/app/admin?tab=authentication", {
            purpose: "configure",
            actorId: user.id,
            sessionHash: sha256(token).toString("hex"),
            configurationId: req.body.draftId,
            ssoRevision: draft.revision,
          }),
        };
      } catch {
        throw badRequest(
          "sso_connection_failed",
          "Could not connect to this provider. Check the issuer and client settings",
        );
      }
    },
  );
  app.post(
    "/api/admin/authentication/activate",
    { schema: { body: SsoDraftId, response: { 200: AuthenticationOverview } } },
    async (req) => {
      const user = webUser(req, true);
      await requireCloudTeam(db, config);
      await service.activate(user.id, req.body.draftId, sha256(req.cookies[SESSION_COOKIE] ?? ""));
      await audit(db, req, "sso.activate", { type: "authentication", id: req.body.draftId });
      return service.overview(user.id, sha256(req.cookies[SESSION_COOKIE] ?? ""));
    },
  );
  app.delete(
    "/api/admin/authentication",
    { schema: { response: { 200: AuthenticationOverview } } },
    async (req) => {
      const user = webUser(req, true);
      await service.disable(user.id, sha256(req.cookies[SESSION_COOKIE] ?? ""));
      await audit(db, req, "sso.disable", { type: "authentication", id: "instance" });
      return service.overview(user.id, sha256(req.cookies[SESSION_COOKIE] ?? ""));
    },
  );
  const scimOverview = async (token?: string): Promise<ScimOverview> => ({
    managed: !!config.cloud?.shared,
    enabled: !!config.scimToken || !!(await db.query("SELECT 1 FROM scim_tokens LIMIT 1")).rowCount,
    url: `${config.publicUrl}/scim/v2`,
    ...(token ? { token } : {}),
  });
  const managedScim = () => {
    if (!config.cloud?.shared) throw notFound("SCIM token management");
  };
  app.get("/api/admin/scim", { schema: { response: { 200: ScimOverview } } }, async (req) => {
    webUser(req, true);
    return scimOverview();
  });
  app.post(
    "/api/admin/scim",
    {
      schema: { response: { 200: ScimOverview } },
      config: { rateLimit: { max: 10, timeWindow: "1 hour" } },
    },
    async (req, reply) => {
      managedScim();
      const user = webUser(req, true);
      await requireCloudTeam(db, config);
      const token = `mscim_${newToken()}`;
      await withTx(db, async (tx) => {
        // One token at a time: creating another replaces the previous one.
        await loadCloudState(tx, "UPDATE");
        await tx.query("DELETE FROM scim_tokens");
        await tx.query("INSERT INTO scim_tokens (token_hash, created_by) VALUES ($1, $2)", [
          sha256(token),
          user.id,
        ]);
        await audit(tx, req, "scim.token.create", { type: "authentication", id: "instance" });
      });
      reply.header("Cache-Control", "no-store");
      return scimOverview(token);
    },
  );
  app.delete("/api/admin/scim", { schema: { response: { 200: ScimOverview } } }, async (req) => {
    managedScim();
    webUser(req, true);
    await db.query("DELETE FROM scim_tokens");
    await audit(db, req, "scim.token.revoke", { type: "authentication", id: "instance" });
    return scimOverview();
  });
  app.post(
    "/api/auth/sso/link",
    {
      schema: { response: { 200: SsoRedirect } },
      config: { rateLimit: { max: 15, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const user = webUser(req);
      const active = await service.active();
      if (!active) throw notFound("Company SSO");
      const token = req.cookies[SESSION_COOKIE];
      if (!token) throw forbidden();
      return {
        url: await beginOidc(reply, config, active.oidc, "/app/settings?sso=linked", {
          purpose: "link",
          actorId: user.id,
          sessionHash: sha256(token).toString("hex"),
          configurationId: active.id,
          ssoRevision: active.revision,
        }),
      };
    },
  );

  app.get(
    "/api/auth/recovery",
    { schema: { response: { 200: EmailRecoveryOverview } } },
    async (req) => {
      const user = webUser(req);
      const actor = await service.actor(db, user.id, false);
      const available = service.recoveryAvailable(actor.email);
      return {
        available,
        ready: available && actor.auth_kind === "email",
        fresh: await service.emailProof(db, user.id, sha256(req.cookies[SESSION_COOKIE] ?? "")),
        email: actor.email,
      };
    },
  );
  app.post(
    "/api/auth/recovery/start",
    {
      schema: { response: { 200: EmailLoginStarted } },
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (req) => {
      const user = webUser(req);
      await withTx(db, async (tx) => {
        await loadCloudState(tx, "SHARE");
        const actor = await service.actor(tx, user.id, false);
        if (!service.recoveryAvailable(actor.email))
          throw conflict(
            "email_recovery_unavailable",
            "Email recovery is unavailable for this address",
          );
        await tx.query(
          "DELETE FROM sso_recovery_codes WHERE created_at < now() - interval '1 day'",
        );
        const recent = await tx.query(
          "SELECT 1 FROM sso_recovery_codes WHERE user_id = $1 AND created_at > now() - interval '15 minutes'",
          [user.id],
        );
        if ((recent.rowCount ?? 0) >= 3)
          throw new HttpError(429, "rate_limited", "Wait before requesting another recovery code");
        await tx.query(
          "UPDATE sso_recovery_codes SET expires_at = now() WHERE user_id = $1 AND expires_at > now()",
          [user.id],
        );
        await cancelGroup(tx, `sso-recovery:${user.id}`);
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        await tx.query(
          "INSERT INTO sso_recovery_codes (user_id, email, code_hash) VALUES ($1, $2, $3)",
          [
            user.id,
            actor.email,
            keyedHash(config.encryptionKey, "sso-recovery", `${user.id}:${actor.email}:${code}`),
          ],
        );
        await enqueue(
          tx,
          "email.send",
          recoveryCodeEmail(
            {
              instanceName: config.instanceName,
              publicUrl: config.publicUrl,
              secret: config.encryptionKey,
            },
            actor.email,
            code,
          ),
          { groupKey: `sso-recovery:${user.id}`, maxAttempts: 3 },
        );
      });
      return { sent: true as const };
    },
  );
  app.post(
    "/api/auth/recovery/verify",
    {
      schema: { body: SsoRecoveryCode, response: { 200: EmailLoginStarted } },
      config: { rateLimit: { max: 20, timeWindow: "15 minutes" } },
    },
    async (req) => {
      const user = webUser(req);
      const outcome = await withTx(db, async (tx) => {
        await loadCloudState(tx, "SHARE");
        const actor = await service.actor(tx, user.id, false);
        if (!service.recoveryAvailable(actor.email)) return "invalid";
        const { rows } = await tx.query<{
          id: string;
          code_hash: Buffer;
          attempts: number;
          email: string;
        }>(
          "SELECT id, code_hash, attempts, email FROM sso_recovery_codes WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
          [user.id],
        );
        const code = rows[0];
        if (!code || code.email.toLowerCase() !== actor.email.toLowerCase()) return "invalid";
        if (code.attempts >= 5) return "locked";
        if (
          !hashesEqual(
            code.code_hash,
            keyedHash(
              config.encryptionKey,
              "sso-recovery",
              `${user.id}:${actor.email}:${req.body.code}`,
            ),
          )
        ) {
          await tx.query("UPDATE sso_recovery_codes SET attempts = attempts + 1 WHERE id = $1", [
            code.id,
          ]);
          return code.attempts >= 4 ? "locked" : "invalid";
        }
        await service.enableEmailRecovery(user.id, actor.email, tx);
        await tx.query(
          "UPDATE sessions SET email_verified_at = now(), verified_email = $3 WHERE token_hash = $1 AND user_id = $2",
          [sha256(req.cookies[SESSION_COOKIE] ?? ""), user.id, actor.email],
        );
        await tx.query("DELETE FROM sso_recovery_codes WHERE user_id = $1", [user.id]);
        await audit(tx, req, "auth.email_recovery.enable", { type: "user", id: user.id });
        return "ok";
      });
      if (outcome !== "ok")
        throw new HttpError(
          outcome === "locked" ? 429 : 400,
          outcome === "locked" ? "too_many_attempts" : "invalid_code",
          "The recovery code is invalid or expired",
        );
      return { sent: true as const };
    },
  );
}
