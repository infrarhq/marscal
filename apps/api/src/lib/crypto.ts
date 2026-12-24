import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** URL-safe random token with 256 bits of entropy. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Short public identifier for bookings (not a secret). */
export function newUid(): string {
  return randomBytes(12).toString("base64url");
}

export function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function tokenMatches(token: string, hash: Buffer): boolean {
  const candidate = sha256(token);
  return candidate.length === hash.length && timingSafeEqual(candidate, hash);
}

/**
 * The attendee's private manage token, derived rather than stored so emails can
 * be rendered later by the job worker. Only its sha256 is kept in the database.
 */
export function manageToken(secret: Buffer, attendeeId: string): string {
  return createHmac("sha256", secret).update(`manage:${attendeeId}`).digest("base64url");
}

/**
 * Keyed hash for short secrets (sign in codes, recovery codes): a leaked
 * database alone is not enough to brute force them offline.
 */
export function keyedHash(key: Buffer, purpose: string, value: string): Buffer {
  return createHmac("sha256", key).update(`${purpose}:${value}`).digest();
}

export function hashesEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hex HMAC-SHA256 used to sign webhook bodies. */
export function signBody(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}
