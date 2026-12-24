import {
  FactorAdded,
  MfaCode,
  Passkey,
  PasskeyCreated,
  PasskeyRegistration,
  PasskeyRename,
  RecoveryCodes,
  TotpSetup,
  Uuid,
  WebAuthnOptions,
} from "@marscal/contracts";
import {
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { Type as T } from "@sinclair/typebox";
import type { FastifyRequest } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import {
  recoveryCodesForFirstFactor,
  relyingParty,
  replaceRecoveryCodes,
} from "../auth/factors.js";
import { requireUser } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import { newTotpSecret, otpauthUrl, verifyTotp } from "../auth/totp.js";
import { type Queryable, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { loadSettings } from "./admin.js";

const REGISTRATION_COOKIE = "marscal_passkey";

const passkeyColumns = `id, name, backed_up AS "backedUp", created_at AS "createdAt", last_used_at AS "lastUsedAt"`;

/** Second factors belong to email accounts; SSO accounts follow their identity provider. */
function requireEmailAccount(req: FastifyRequest): SessionUser {
  const user = requireUser(req);
  if (user.viaApiKey) throw forbidden("Security settings need a signed in session");
  if (user.authMethod !== "email")
    throw forbidden("Your identity provider manages two-factor for this account");
  return user;
}

async function factorCount(q: Queryable, userId: string): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM passkeys WHERE user_id = $1)
          + (SELECT count(*) FROM user_totp WHERE user_id = $1 AND confirmed_at IS NOT NULL) AS n`,
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function securityRoutes(app: TypedApp, { db, box, config }: AppDeps): Promise<void> {
  const secure = config.publicUrl.startsWith("https://");
  const key = config.encryptionKey;

  /** Removing the last factor is refused when the instance requires one; otherwise recovery codes go too. */
  async function beforeRemovingFactor(q: Queryable, userId: string): Promise<void> {
    if ((await factorCount(q, userId)) > 1) return;
    if ((await loadSettings(q)).requireTwoFactor)
      throw conflict(
        "two_factor_required",
        "Your organisation requires two-factor. Add another method before removing this one.",
      );
  }
  async function afterRemovingFactor(q: Queryable, userId: string): Promise<void> {
    if ((await factorCount(q, userId)) === 0)
      await q.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
  }

  // ── Passkeys ────────────────────────────────────────────────────────────

  app.get("/api/me/passkeys", { schema: { response: { 200: T.Array(Passkey) } } }, async (req) => {
    const user = requireEmailAccount(req);
    const { rows } = await db.query(
      `SELECT ${passkeyColumns} FROM passkeys WHERE user_id = $1 ORDER BY created_at`,
      [user.id],
    );
    return rows;
  });

  app.post(
    "/api/me/passkeys/options",
    { schema: { response: { 200: WebAuthnOptions } } },
    async (req, reply) => {
      const user = requireEmailAccount(req);
      const { rows } = await db.query<{ credential_id: string; transports: string[] }>(
        "SELECT credential_id, transports FROM passkeys WHERE user_id = $1",
        [user.id],
      );
      const rp = relyingParty(config);
      const options = await generateRegistrationOptions({
        rpName: rp.name,
        rpID: rp.id,
        userName: user.email,
        userDisplayName: user.name,
        userID: new TextEncoder().encode(user.id),
        attestationType: "none",
        excludeCredentials: rows.map((r) => ({ id: r.credential_id, transports: r.transports })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      });
      reply.setCookie(REGISTRATION_COOKIE, `${user.id}.${options.challenge}`, {
        path: "/api/me/passkeys",
        httpOnly: true,
        sameSite: "strict",
        secure,
        signed: true,
        maxAge: 300,
      });
      return options;
    },
  );

  app.post(
    "/api/me/passkeys",
    { schema: { body: PasskeyRegistration, response: { 200: PasskeyCreated } } },
    async (req, reply) => {
      const user = requireEmailAccount(req);
      const raw = req.cookies[REGISTRATION_COOKIE];
      const unsigned = raw ? req.unsignCookie(raw) : undefined;
      const [cookieUser, challenge] = unsigned?.valid ? (unsigned.value ?? "").split(".") : [];
      reply.clearCookie(REGISTRATION_COOKIE, { path: "/api/me/passkeys" });
      if (cookieUser !== user.id || !challenge)
        throw badRequest("passkey_expired", "Start adding the passkey again");
      const rp = relyingParty(config);
      const result = await verifyRegistrationResponse({
        response: req.body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.id,
        requireUserVerification: false,
      }).catch((err) => {
        req.log.info({ err }, "passkey registration rejected");
        return null;
      });
      if (!result?.verified)
        throw badRequest("passkey_failed", "The passkey could not be verified");
      const { credential, credentialBackedUp } = result.registrationInfo;
      return withTx(db, async (tx) => {
        const { rows } = await tx.query(
          `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, backed_up, name)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (credential_id) DO NOTHING
           RETURNING ${passkeyColumns}`,
          [
            user.id,
            credential.id,
            Buffer.from(credential.publicKey),
            credential.counter,
            credential.transports ?? [],
            credentialBackedUp,
            req.body.name.trim(),
          ],
        );
        if (!rows[0]) throw conflict("passkey_exists", "This passkey is already registered");
        const recoveryCodes = await recoveryCodesForFirstFactor(tx, key, user.id);
        await audit(
          tx,
          req,
          "security.passkey_added",
          { type: "user", id: user.id },
          {
            name: req.body.name,
          },
        );
        return { passkey: rows[0], recoveryCodes };
      });
    },
  );

  app.patch(
    "/api/me/passkeys/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: PasskeyRename,
        response: { 200: Passkey },
      },
    },
    async (req) => {
      const user = requireEmailAccount(req);
      const { rows } = await db.query(
        `UPDATE passkeys SET name = $3 WHERE id = $1 AND user_id = $2 RETURNING ${passkeyColumns}`,
        [req.params.id, user.id, req.body.name.trim()],
      );
      if (!rows[0]) throw notFound("Passkey");
      return rows[0];
    },
  );

  app.delete(
    "/api/me/passkeys/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireEmailAccount(req);
      await withTx(db, async (tx) => {
        await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]);
        await beforeRemovingFactor(tx, user.id);
        const { rowCount } = await tx.query("DELETE FROM passkeys WHERE id = $1 AND user_id = $2", [
          req.params.id,
          user.id,
        ]);
        if (!rowCount) throw notFound("Passkey");
        await afterRemovingFactor(tx, user.id);
        await audit(tx, req, "security.passkey_removed", { type: "user", id: user.id });
      });
      return reply.code(204).send();
    },
  );

  // ── Authenticator app (TOTP) ────────────────────────────────────────────

  app.post("/api/me/totp/setup", { schema: { response: { 200: TotpSetup } } }, async (req) => {
    const user = requireEmailAccount(req);
    const secret = newTotpSecret();
    const { rowCount } = await db.query(
      `INSERT INTO user_totp (user_id, secret) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, created_at = now()
       WHERE user_totp.confirmed_at IS NULL`,
      [user.id, box.seal(secret)],
    );
    if (!rowCount) throw conflict("totp_already_enabled", "An authenticator app is already set up");
    return { secret, otpauthUrl: otpauthUrl(secret, user.email, config.instanceName) };
  });

  app.post(
    "/api/me/totp/confirm",
    { schema: { body: MfaCode, response: { 200: FactorAdded } } },
    async (req) => {
      const user = requireEmailAccount(req);
      return withTx(db, async (tx) => {
        const { rows } = await tx.query<{ secret: Buffer; confirmed_at: Date | null }>(
          "SELECT secret, confirmed_at FROM user_totp WHERE user_id = $1 FOR UPDATE",
          [user.id],
        );
        const row = rows[0];
        if (!row) throw badRequest("totp_not_started", "Set up the authenticator app first");
        if (row.confirmed_at)
          throw conflict("totp_already_enabled", "An authenticator app is already set up");
        const step = verifyTotp(box.open(row.secret), req.body.code.trim(), null);
        if (step === null) throw badRequest("invalid_code", "That code is not valid");
        await tx.query(
          "UPDATE user_totp SET confirmed_at = now(), last_used_step = $2 WHERE user_id = $1",
          [user.id, step],
        );
        const recoveryCodes = await recoveryCodesForFirstFactor(tx, key, user.id);
        await audit(tx, req, "security.totp_enabled", { type: "user", id: user.id });
        return { recoveryCodes };
      });
    },
  );

  app.delete("/api/me/totp", async (req, reply) => {
    const user = requireEmailAccount(req);
    await withTx(db, async (tx) => {
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      const { rows } = await tx.query<{ confirmed: boolean }>(
        "SELECT confirmed_at IS NOT NULL AS confirmed FROM user_totp WHERE user_id = $1",
        [user.id],
      );
      if (!rows[0]) throw notFound("Authenticator app");
      if (rows[0].confirmed) await beforeRemovingFactor(tx, user.id);
      await tx.query("DELETE FROM user_totp WHERE user_id = $1", [user.id]);
      await afterRemovingFactor(tx, user.id);
      await audit(tx, req, "security.totp_removed", { type: "user", id: user.id });
    });
    return reply.code(204).send();
  });

  // ── Recovery codes and the suggestion ───────────────────────────────────

  app.post(
    "/api/me/recovery-codes",
    { schema: { response: { 200: RecoveryCodes } } },
    async (req) => {
      const user = requireEmailAccount(req);
      return withTx(db, async (tx) => {
        if ((await factorCount(tx, user.id)) === 0)
          throw badRequest(
            "no_second_factor",
            "Add a passkey or an authenticator app before creating recovery codes",
          );
        const recoveryCodes = await replaceRecoveryCodes(tx, key, user.id);
        await audit(tx, req, "security.recovery_codes_regenerated", { type: "user", id: user.id });
        return { recoveryCodes };
      });
    },
  );

  app.post("/api/me/security/dismiss-suggestion", async (req, reply) => {
    const user = requireUser(req);
    await db.query("UPDATE users SET mfa_suggestion_dismissed_at = now() WHERE id = $1", [user.id]);
    return reply.code(204).send();
  });
}
