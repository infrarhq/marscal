import { randomInt } from "node:crypto";
import type { WebAuthnCredential } from "@simplewebauthn/server";
import type { Config } from "../config.js";
import type { Queryable } from "../db/pool.js";
import { keyedHash } from "../lib/crypto.js";
import type { SecretBox } from "../lib/secretbox.js";
import { verifyTotp } from "./totp.js";

/** No 0/o, 1/l/i: recovery codes are often copied by hand. */
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const RECOVERY_COUNT = 10;

function recoveryCode(): string {
  const pick = () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  const part = () => Array.from({ length: 4 }, pick).join("");
  return `${part()}-${part()}`;
}

const normalizeRecovery = (code: string) => code.trim().toLowerCase().replace(/[\s-]/g, "");

/** Replaces the user's recovery codes; returns the new ones (shown once). */
export async function replaceRecoveryCodes(
  q: Queryable,
  key: Buffer,
  userId: string,
): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_COUNT }, recoveryCode);
  await q.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
  await q.query("INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::bytea[])", [
    userId,
    codes.map((c) => keyedHash(key, "recovery", normalizeRecovery(c))),
  ]);
  return codes;
}

/** Gives a user recovery codes with their first factor; null when they already have some. */
export async function recoveryCodesForFirstFactor(
  q: Queryable,
  key: Buffer,
  userId: string,
): Promise<string[] | null> {
  const { rowCount } = await q.query(
    "SELECT 1 FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL LIMIT 1",
    [userId],
  );
  return rowCount ? null : replaceRecoveryCodes(q, key, userId);
}

export async function useRecoveryCode(
  q: Queryable,
  key: Buffer,
  userId: string,
  code: string,
): Promise<boolean> {
  const { rowCount } = await q.query(
    "UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL",
    [userId, keyedHash(key, "recovery", normalizeRecovery(code))],
  );
  return (rowCount ?? 0) > 0;
}

/** Checks a confirmed authenticator code and records its step against replay. */
export async function useTotpCode(
  q: Queryable,
  box: SecretBox,
  userId: string,
  code: string,
): Promise<boolean> {
  const { rows } = await q.query<{ secret: Buffer; last_used_step: string | null }>(
    "SELECT secret, last_used_step FROM user_totp WHERE user_id = $1 AND confirmed_at IS NOT NULL",
    [userId],
  );
  const row = rows[0];
  if (!row) return false;
  const step = verifyTotp(
    box.open(row.secret),
    code,
    row.last_used_step === null ? null : Number(row.last_used_step),
  );
  if (step === null) return false;
  const { rowCount } = await q.query(
    "UPDATE user_totp SET last_used_step = $2 WHERE user_id = $1 AND (last_used_step IS NULL OR last_used_step < $2)",
    [userId, step],
  );
  return (rowCount ?? 0) > 0;
}

/** Second factors the user can use at sign in. */
export async function userFactors(
  q: Queryable,
  userId: string,
): Promise<{ totp: boolean; passkey: boolean }> {
  const { rows } = await q.query<{ totp: boolean; passkey: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM user_totp WHERE user_id = $1 AND confirmed_at IS NOT NULL) AS totp,
            EXISTS (SELECT 1 FROM passkeys WHERE user_id = $1) AS passkey`,
    [userId],
  );
  return rows[0] ?? { totp: false, passkey: false };
}

/** WebAuthn relying party: the host users see, and its origin. */
export function relyingParty(config: Pick<Config, "publicUrl" | "instanceName">) {
  const url = new URL(config.publicUrl);
  return { id: url.hostname, origin: url.origin, name: config.instanceName };
}

export interface PasskeyRow {
  id: string;
  credential_id: string;
  public_key: Buffer;
  counter: string;
  transports: string[];
}

export function asCredential(row: PasskeyRow): WebAuthnCredential {
  return {
    id: row.credential_id,
    publicKey: new Uint8Array(row.public_key),
    counter: Number(row.counter),
    transports: row.transports,
  };
}
