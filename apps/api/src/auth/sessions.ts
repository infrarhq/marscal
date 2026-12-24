import type { Queryable } from "../db/pool.js";
import { newToken, sha256 } from "../lib/crypto.js";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  username: string;
  timezone: string;
  isAdmin: boolean;
  idpGroups: string[];
  authMethod: "sso" | "email";
  /** Two-factor is required for email accounts and this one has none yet. */
  enrollmentRequired: boolean;
  /** Set when the request authenticated with an API key instead of a session. */
  viaApiKey?: boolean;
  /** Set when a connected app made the request with the token this person allowed it. */
  app?: { grantId: string; clientId: string; name: string; scopes: string[] };
}

/** True when the email account has a confirmed authenticator app or a passkey. */
export const HAS_SECOND_FACTOR = `(EXISTS (SELECT 1 FROM user_totp t WHERE t.user_id = u.id AND t.confirmed_at IS NOT NULL)
   OR EXISTS (SELECT 1 FROM passkeys p WHERE p.user_id = u.id))`;

export const TWO_FACTOR_REQUIRED = `COALESCE((SELECT (value->>'requireTwoFactor')::boolean FROM instance_settings WHERE key = 'general'), false)`;

const USER_COLUMNS = `u.id, u.email, u.name, u.username, u.timezone, u.is_admin AS "isAdmin", u.idp_groups AS "idpGroups",
  u.auth_kind AS "authMethod",
  (u.auth_kind = 'email' AND ${TWO_FACTOR_REQUIRED} AND NOT ${HAS_SECOND_FACTOR}) AS "enrollmentRequired"`;

export async function createSession(
  db: Queryable,
  userId: string,
  ttlHours: number,
  idToken?: string,
  oidcIssuer?: string,
): Promise<string> {
  const token = newToken();
  await db.query(
    "INSERT INTO sessions (token_hash, user_id, id_token, expires_at, oidc_issuer) VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5)",
    [sha256(token), userId, idToken ?? null, ttlHours, oidcIssuer ?? null],
  );
  return token;
}

export async function findSessionUser(
  db: Queryable,
  token: string,
): Promise<SessionUser | undefined> {
  const { rows } = await db.query<SessionUser>(
    `SELECT ${USER_COLUMNS}
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
    [sha256(token)],
  );
  return rows[0];
}

/** Ends a session and returns its ID token for RP-initiated logout. */
export async function deleteSession(
  db: Queryable,
  token: string,
): Promise<{ idToken: string | null; issuer: string | null } | null> {
  const { rows } = await db.query<{ id_token: string | null; oidc_issuer: string | null }>(
    "DELETE FROM sessions WHERE token_hash = $1 RETURNING id_token, oidc_issuer",
    [sha256(token)],
  );
  return rows[0] ? { idToken: rows[0].id_token, issuer: rows[0].oidc_issuer } : null;
}

export async function pruneExpiredSessions(db: Queryable): Promise<void> {
  await db.query("DELETE FROM sessions WHERE expires_at <= now()");
}

export const API_KEY_PREFIX = "mcal_";

export function newApiKey(): string {
  return `${API_KEY_PREFIX}${newToken()}`;
}

/** Resolves `Authorization: Bearer mcal_...` to its owner. */
export async function findApiKeyUser(db: Queryable, key: string): Promise<SessionUser | undefined> {
  const { rows } = await db.query<SessionUser & { key_id: string }>(
    `SELECT ${USER_COLUMNS}, k.id AS key_id
       FROM api_keys k JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = $1 AND (k.expires_at IS NULL OR k.expires_at > now()) AND u.disabled_at IS NULL`,
    [sha256(key)],
  );
  const row = rows[0];
  if (!row) return undefined;
  await db.query(
    "UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
    [row.key_id],
  );
  const { key_id: _, ...user } = row;
  return { ...user, viaApiKey: true };
}

/** Resolves the access token of a connected app to the person who allowed it. */
export async function findAppUser(db: Queryable, token: string): Promise<SessionUser | undefined> {
  const { rows } = await db.query<SessionUser>(
    `SELECT ${USER_COLUMNS}, json_build_object('grantId', g.id, 'clientId', g.client_id,
              'name', g.client_name, 'scopes', g.scopes) AS app
       FROM oauth_tokens o JOIN oauth_grants g ON g.id = o.grant_id JOIN users u ON u.id = g.user_id
      WHERE o.token_hash = $1 AND o.kind = 'access' AND o.expires_at > now() AND u.disabled_at IS NULL`,
    [sha256(token)],
  );
  const user = rows[0];
  if (user?.app)
    await db.query(
      "UPDATE oauth_grants SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
      [user.app.grantId],
    );
  return user;
}
