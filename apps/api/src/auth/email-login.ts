import { randomInt } from "node:crypto";
import {
  EmailLoginResult,
  EmailLoginStart,
  EmailLoginStarted,
  EmailLoginVerify,
  LEGAL_VERSION,
  LoginResult,
  MfaCode,
  PasskeyAssertion,
  WebAuthnOptions,
} from "@marscal/contracts";
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { FastifyReply, FastifyRequest } from "fastify";
import { DateTime } from "luxon";
import type { AppDeps, TypedApp } from "../app.js";
import { claimPersonalHost, withinMemberLimit } from "../cloud.js";
import { withTx } from "../db/pool.js";
import { initialiseWorkspace } from "../db/shared.js";
import { audit, clientIp } from "../lib/audit.js";
import { hashesEqual, keyedHash, newToken, sha256 } from "../lib/crypto.js";
import { badRequest, HttpError, notFound } from "../lib/errors.js";
import { loginCodeEmail, loginSsoNoticeEmail } from "../notifications/account-emails.js";
import {
  asCredential,
  type PasskeyRow,
  relyingParty,
  useRecoveryCode,
  userFactors,
  useTotpCode,
} from "./factors.js";
import {
  acceptInvitation,
  identityAdmitted,
  pendingInvitation,
  restoreInvitedMember,
} from "./invitations.js";
import {
  accountExists,
  createDefaultSchedule,
  freeUsername,
  provenElsewhere,
  usernameCandidate,
} from "./provision.js";
import { safeReturnTo, startSession } from "./routes.js";

const CODE_TTL_MINUTES = 10;
/** Wrong guesses allowed per code, and per second step. */
const MAX_ATTEMPTS = 5;
/** Emails sent per address in 15 minutes; more requests are accepted silently. */
const MAX_CODES_PER_WINDOW = 3;
const MFA_COOKIE = "marscal_mfa";
const MFA_TTL_MINUTES = 10;

const tooManyAttempts = () =>
  new HttpError(429, "too_many_attempts", "Too many wrong codes. Ask for a new one.");
const invalidCode = () => badRequest("invalid_code", "That code is not valid or has expired");
const mfaExpired = () =>
  new HttpError(401, "mfa_expired", "This sign in has expired. Please start again.");

interface Challenge {
  token_hash: Buffer;
  user_id: string;
  return_to: string;
  webauthn_challenge: string | null;
  attempts: number;
}

export async function emailLoginRoutes(app: TypedApp, deps: AppDeps): Promise<void> {
  const { config, db, box, mailer } = deps;
  const secure = config.publicUrl.startsWith("https://");
  const emailCtx = {
    instanceName: config.instanceName,
    publicUrl: config.publicUrl,
    secret: config.encryptionKey,
  };
  const codeHash = (email: string, code: string) =>
    keyedHash(config.encryptionKey, "login", `${email}:${code}`);

  const enabled = () => {
    if (!config.emailLogin.enabled) throw notFound("Email sign in");
  };

  /** Sending happens in the background so response time says nothing about the account. */
  const sendInBackground = (req: FastifyRequest, message: Parameters<typeof mailer.send>[0]) => {
    mailer.send(message).catch((err) => req.log.error({ err }, "sign in email failed"));
  };

  app.post(
    "/api/auth/email/start",
    {
      schema: { body: EmailLoginStart, response: { 200: EmailLoginStarted } },
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (req) => {
      enabled();
      const email = req.body.email.trim().toLowerCase();
      const invitation = await pendingInvitation(db, config, email);
      if (!(await identityAdmitted(db, config, email)) && !invitation)
        return { sent: true as const };
      const domain = email.split("@")[1] ?? "";
      if (config.emailLogin.domains.length && !config.emailLogin.domains.includes(domain))
        throw badRequest("email_domain_not_allowed", "This email domain cannot sign in here");

      await db.query("DELETE FROM login_codes WHERE created_at < now() - interval '1 day'");
      const recent = await db.query(
        "SELECT 1 FROM login_codes WHERE email = $1 AND created_at > now() - interval '15 minutes'",
        [email],
      );
      const { rows } = await db.query<{
        auth_kind: "sso" | "email";
        removed_at: Date | null;
        disabled_at: Date | null;
      }>("SELECT auth_kind, removed_at, disabled_at FROM users WHERE email = $1", [email]);
      const user = rows[0];
      if (config.waitlistOnly && !user && !invitation) return { sent: true as const };
      if (
        (user?.disabled_at && !(user.removed_at && invitation)) ||
        (recent.rowCount ?? 0) >= MAX_CODES_PER_WINDOW
      )
        return { sent: true as const };

      // Supersede earlier codes; their rows still count towards the limit.
      await db.query(
        "UPDATE login_codes SET expires_at = now() WHERE email = $1 AND expires_at > now()",
        [email],
      );
      if (user?.auth_kind === "sso") {
        // No code for SSO accounts: their identity provider decides. The row
        // only counts towards the limit, so notices cannot flood the inbox.
        await db.query(
          "INSERT INTO login_codes (email, code_hash, ip, expires_at) VALUES ($1, $2, $3, now())",
          [email, sha256(newToken()), clientIp(req)],
        );
        const sso = await deps.authentication.active();
        if (sso)
          sendInBackground(req, loginSsoNoticeEmail(emailCtx, email, sso.settings.providerName));
        return { sent: true as const };
      }

      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      await db.query(
        `INSERT INTO login_codes (email, code_hash, ip, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
        [email, codeHash(email, code), clientIp(req), CODE_TTL_MINUTES],
      );
      sendInBackground(req, loginCodeEmail(emailCtx, email, code));
      return { sent: true as const };
    },
  );

  app.post(
    "/api/auth/email/verify",
    {
      schema: { body: EmailLoginVerify, response: { 200: EmailLoginResult } },
      config: { rateLimit: { max: 30, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      enabled();
      const email = req.body.email.trim().toLowerCase();

      const { rows } = await db.query<{ id: string; code_hash: Buffer; attempts: number }>(
        `SELECT id, code_hash, attempts FROM login_codes
          WHERE email = $1 AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
        [email],
      );
      const row = rows[0];
      if (!row) throw invalidCode();
      // Counted before the code is compared, so parallel guesses cannot share one attempt.
      const attempt = await db.query<{ attempts: number }>(
        `UPDATE login_codes SET attempts = attempts + 1
          WHERE id = $1 AND expires_at > now() RETURNING attempts`,
        [row.id],
      );
      // Used by a request that ran at the same time, such as a double click.
      if (!attempt.rows[0]) throw invalidCode();
      if (attempt.rows[0].attempts > MAX_ATTEMPTS) throw tooManyAttempts();
      if (!hashesEqual(row.code_hash, codeHash(email, req.body.code))) {
        if (attempt.rows[0].attempts >= MAX_ATTEMPTS) throw tooManyAttempts();
        throw invalidCode();
      }
      // Opening a workspace is the moment someone becomes a customer: ask for the terms
      // first. The code stays valid, so the same one completes the sign up.
      const opening =
        !!config.cloud?.shared &&
        !req.body.invitation &&
        !(await db.query("SELECT 1 FROM cloud_settings")).rowCount;
      if (opening && !config.waitlistOnly && req.body.acceptTerms !== LEGAL_VERSION) {
        // The right code is not a guess: give the attempt back.
        await db.query("UPDATE login_codes SET attempts = attempts - 1 WHERE id = $1", [row.id]);
        return { status: "terms_required" as const, version: LEGAL_VERSION };
      }
      const userId = await withTx(db, async (tx) => {
        const consumed = await tx.query(
          "DELETE FROM login_codes WHERE id = $1 AND expires_at > now()",
          [row.id],
        );
        if (!consumed.rowCount) throw invalidCode();
        // Whoever opens a workspace administers it. Everyone else needs an invitation
        // to it, whatever their address.
        const opensWorkspace =
          !!config.cloud?.shared && !(await tx.query("SELECT 1 FROM cloud_settings")).rowCount;
        const isAdminEmail = opensWorkspace || config.emailLogin.adminEmails.includes(email);
        if (opensWorkspace) await initialiseWorkspace(tx);
        if (!config.cloud?.shared)
          await tx.query("DELETE FROM login_codes WHERE email = $1", [email]);
        const userId = await withinMemberLimit(tx, config, async () => {
          const invitation = await pendingInvitation(tx, config, email, true);
          if (!(await identityAdmitted(tx, config, email)) && !invitation) throw invalidCode();
          // Safe to say: the code has just proved who owns the address.
          if (config.cloud?.shared && (await provenElsewhere(tx, email))) throw accountExists();
          await restoreInvitedMember(tx, invitation, { email, kind: "email" });
          const existing = await tx.query<{
            id: string;
            auth_kind: string;
            disabled_at: Date | null;
          }>("SELECT id, auth_kind, disabled_at FROM users WHERE email = $1 FOR UPDATE", [email]);
          const found = existing.rows[0];
          if (
            !found &&
            !invitation &&
            (config.waitlistOnly || (config.cloud?.shared && !opensWorkspace))
          )
            throw invalidCode();
          if (found?.disabled_at)
            throw new HttpError(403, "account_disabled", "This account is disabled");
          if (found && found.auth_kind !== "email")
            throw badRequest("use_sso", "This account signs in with single sign on");

          let id = found?.id;
          if (id) {
            if (isAdminEmail)
              await tx.query("UPDATE users SET is_admin = true WHERE id = $1", [id]);
          } else {
            const tz = req.body.timezone;
            const timezone =
              tz && DateTime.local().setZone(tz).isValid ? tz : config.defaultTimezone;
            const username = await freeUsername(
              tx,
              usernameCandidate({ email, preferredUsername: undefined }),
              config.cloud?.shared,
            );
            const created = await tx.query<{ id: string }>(
              `INSERT INTO users (auth_kind, email, name, username, timezone, is_admin)
               VALUES ('email', $1, $2, $3, $4, $5) RETURNING id`,
              [email, email.split("@")[0] ?? email, username, timezone, isAdminEmail],
            );
            id = created.rows[0]?.id as string;
            await createDefaultSchedule(tx, id, timezone);
          }
          if (opensWorkspace)
            await tx.query(
              "INSERT INTO terms_acceptances (user_id, email, version) VALUES ($1, $2, $3)",
              [id, email, LEGAL_VERSION],
            );
          await acceptInvitation(tx, invitation, id);
          await audit(
            tx,
            { ip: req.ip, user: { id } },
            "auth.login",
            { type: "user", id },
            {
              method: "email",
              created: !found,
            },
          );
          return id;
        });
        await claimPersonalHost(tx, config, userId);
        return userId;
      });

      const returnTo = safeReturnTo(req.body.returnTo);
      const methods = await userFactors(db, userId);
      if (methods.totp || methods.passkey) {
        const token = newToken();
        await db.query("DELETE FROM mfa_challenges WHERE expires_at <= now()");
        await db.query(
          `INSERT INTO mfa_challenges (token_hash, user_id, return_to, expires_at)
           VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
          [sha256(token), userId, returnTo, MFA_TTL_MINUTES],
        );
        reply.setCookie(MFA_COOKIE, token, {
          path: "/api/auth",
          httpOnly: true,
          sameSite: "lax",
          secure,
          maxAge: MFA_TTL_MINUTES * 60,
        });
        return { status: "mfa_required" as const, methods };
      }
      await startSession(reply, db, config, userId);
      return { status: "signed_in" as const, returnTo };
    },
  );

  async function loadChallenge(req: FastifyRequest): Promise<Challenge> {
    const token = req.cookies[MFA_COOKIE];
    if (!token) throw mfaExpired();
    const { rows } = await db.query<Challenge>(
      `SELECT token_hash, user_id, return_to, webauthn_challenge, attempts FROM mfa_challenges
        WHERE token_hash = $1 AND expires_at > now()`,
      [sha256(token)],
    );
    const challenge = rows[0];
    if (!challenge) throw mfaExpired();
    if (challenge.attempts >= MAX_ATTEMPTS) throw tooManyAttempts();
    return challenge;
  }

  /** Counts the attempt before the factor is checked, so parallel guesses cannot share one. */
  async function takeAttempt(req: FastifyRequest): Promise<Challenge> {
    const challenge = await loadChallenge(req);
    const { rows } = await db.query<{ attempts: number }>(
      `UPDATE mfa_challenges SET attempts = attempts + 1
        WHERE token_hash = $1 AND expires_at > now() RETURNING attempts`,
      [challenge.token_hash],
    );
    if (!rows[0]) throw mfaExpired();
    if (rows[0].attempts > MAX_ATTEMPTS) throw tooManyAttempts();
    return { ...challenge, attempts: rows[0].attempts };
  }

  function failChallenge(challenge: Challenge, error: HttpError): never {
    if (challenge.attempts >= MAX_ATTEMPTS) throw tooManyAttempts();
    throw error;
  }

  async function finishChallenge(
    req: FastifyRequest,
    reply: FastifyReply,
    challenge: Challenge,
    method: string,
  ) {
    const used = await db.query("DELETE FROM mfa_challenges WHERE token_hash = $1", [
      challenge.token_hash,
    ]);
    if (!used.rowCount) throw mfaExpired();
    reply.clearCookie(MFA_COOKIE, { path: "/api/auth" });
    await audit(
      db,
      { ip: req.ip, user: { id: challenge.user_id } },
      "auth.second_factor",
      { type: "user", id: challenge.user_id },
      { method },
    );
    await startSession(reply, db, config, challenge.user_id);
    return { status: "signed_in" as const, returnTo: challenge.return_to };
  }

  app.post(
    "/api/auth/mfa/code",
    {
      schema: { body: MfaCode, response: { 200: LoginResult } },
      config: { rateLimit: { max: 30, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const challenge = await takeAttempt(req);
      const code = req.body.code.trim();
      const isTotp = /^\d{6}$/.test(code);
      const ok = isTotp
        ? await useTotpCode(db, box, challenge.user_id, code)
        : await useRecoveryCode(db, config.encryptionKey, challenge.user_id, code);
      if (!ok) return failChallenge(challenge, invalidCode());
      return finishChallenge(req, reply, challenge, isTotp ? "totp" : "recovery_code");
    },
  );

  app.post(
    "/api/auth/mfa/passkey/options",
    {
      schema: { response: { 200: WebAuthnOptions } },
      config: { rateLimit: { max: 30, timeWindow: "15 minutes" } },
    },
    async (req) => {
      const challenge = await loadChallenge(req);
      const { rows } = await db.query<PasskeyRow>(
        "SELECT credential_id, transports FROM passkeys WHERE user_id = $1",
        [challenge.user_id],
      );
      const options = await generateAuthenticationOptions({
        rpID: relyingParty(config).id,
        allowCredentials: rows.map((r) => ({ id: r.credential_id, transports: r.transports })),
        userVerification: "preferred",
      });
      await db.query("UPDATE mfa_challenges SET webauthn_challenge = $2 WHERE token_hash = $1", [
        challenge.token_hash,
        options.challenge,
      ]);
      return options;
    },
  );

  app.post(
    "/api/auth/mfa/passkey/verify",
    {
      schema: { body: PasskeyAssertion, response: { 200: LoginResult } },
      config: { rateLimit: { max: 30, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const challenge = await takeAttempt(req);
      const failed = () => badRequest("passkey_failed", "The passkey could not be verified");
      const response = req.body.response as unknown as AuthenticationResponseJSON;
      if (!challenge.webauthn_challenge || typeof response.id !== "string")
        return failChallenge(challenge, failed());
      const { rows } = await db.query<PasskeyRow>(
        "SELECT id, credential_id, public_key, counter, transports FROM passkeys WHERE user_id = $1 AND credential_id = $2",
        [challenge.user_id, response.id],
      );
      const passkey = rows[0];
      if (!passkey) return failChallenge(challenge, failed());
      const rp = relyingParty(config);
      const result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.webauthn_challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        credential: asCredential(passkey),
        requireUserVerification: false,
      }).catch((err) => {
        req.log.info({ err }, "passkey sign in rejected");
        return null;
      });
      if (!result?.verified) return failChallenge(challenge, failed());
      await db.query(
        "UPDATE passkeys SET counter = $2, backed_up = $3, last_used_at = now() WHERE id = $1",
        [
          passkey.id,
          result.authenticationInfo.newCounter,
          result.authenticationInfo.credentialBackedUp,
        ],
      );
      return finishChallenge(req, reply, challenge, "passkey");
    },
  );
}
