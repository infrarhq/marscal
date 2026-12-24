import { RESERVED_PUBLIC_NAMES } from "@marscal/contracts";
import type { Queryable, Tx } from "../db/pool.js";
import { conflict, HttpError } from "../lib/errors.js";
import type { IdentityClaims } from "./oidc.js";

const ROLE_RANK = { member: 0, admin: 1, owner: 2 } as const;
type Role = keyof typeof ROLE_RANK;

/** Top-level paths of the web app; a username must never shadow them. */
export const RESERVED_USERNAMES = RESERVED_PUBLIC_NAMES;

export function usernameCandidate(
  claims: Pick<IdentityClaims, "preferredUsername" | "email">,
): string {
  const raw = (claims.preferredUsername ?? claims.email.split("@")[0] ?? "user")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  if (RESERVED_USERNAMES.has(raw)) return `${raw}-user`;
  return raw.length >= 2 ? raw : `user-${raw}`.slice(0, 32);
}

/** Shared service: this address already signs in by email to another organisation. */
export async function provenElsewhere(q: Queryable, email: string) {
  const { rowCount } = await q.query(
    "SELECT 1 WHERE marscal_shared.resolve('email', $1) <> marscal_shared.current_workspace()",
    [email],
  );
  return !!rowCount;
}
export const accountExists = () =>
  conflict(
    "account_exists",
    "This email already has a Marscal account in another organisation. Ask to be invited with a different address",
  );

/** Monday to Friday, 09:00 to 17:00: every new user starts bookable. */
export async function createDefaultSchedule(
  tx: Queryable,
  userId: string,
  timezone: string,
): Promise<void> {
  await tx.query(
    `INSERT INTO schedules (user_id, name, timezone, rules, is_default) VALUES ($1, 'Working hours', $2, $3, true)`,
    [
      userId,
      timezone,
      JSON.stringify(
        [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
      ),
    ],
  );
}

export async function freeUsername(tx: Queryable, base: string, shared = false): Promise<string> {
  if (shared) await tx.query("SELECT pg_advisory_xact_lock(hashtext('marscal_public_names'))");
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const { rowCount } = await tx.query(
      shared
        ? "SELECT 1 WHERE marscal_shared.resolve('name', $1) IS NOT NULL"
        : "SELECT 1 FROM users WHERE username = $1",
      [candidate],
    );
    if (!rowCount) return candidate;
  }
  return `${base.slice(0, 27)}-${Date.now().toString(36)}`;
}

/**
 * Creates or updates the user behind an OIDC login, then syncs admin rights
 * and team memberships from IdP groups. Runs inside the login transaction.
 */
export async function provisionUser(
  tx: Tx,
  claims: IdentityClaims,
  opts: {
    shared?: boolean;
    adminGroups: string[];
    defaultTimezone: string;
    previousIssuers?: string[];
  },
): Promise<string> {
  const groupAdmin =
    opts.adminGroups.length > 0 ? claims.groups.some((g) => opts.adminGroups.includes(g)) : null;

  const existing = await tx.query<{ id: string; disabled_at: Date | null }>(
    "SELECT id, disabled_at FROM users WHERE oidc_issuer = $1 AND oidc_subject = $2",
    [claims.issuer, claims.subject],
  );
  let userId = existing.rows[0]?.id;
  if (existing.rows[0]?.disabled_at) throw conflict("account_disabled", "This account is disabled");

  if (!userId && claims.emailVerified && opts.previousIssuers?.length) {
    const migration = await tx.query<{ id: string }>(
      `UPDATE users SET oidc_issuer = $1, oidc_subject = $2 WHERE email = $3 AND auth_kind = 'sso'
       AND disabled_at IS NULL AND oidc_issuer <> $1 AND oidc_issuer = ANY($4::text[]) RETURNING id`,
      [claims.issuer, claims.subject, claims.email, opts.previousIssuers],
    );
    userId = migration.rows[0]?.id;
  }

  if (!userId) {
    // Users pre-provisioned through SCIM are linked on their first sign in. Only a verified
    // address proves it is them: some providers let people type any address.
    if (!claims.emailVerified) {
      const waiting = await tx.query(
        "SELECT 1 FROM users WHERE email = $1 AND oidc_subject IS NULL AND auth_kind = 'sso'",
        [claims.email],
      );
      if (waiting.rowCount)
        throw new HttpError(
          403,
          "sso_email_unverified",
          "The identity provider did not confirm this email address. Ask an admin to verify it there",
        );
    }
    const pending = await tx.query<{ id: string; disabled_at: Date | null }>(
      "UPDATE users SET oidc_issuer = $1, oidc_subject = $2 WHERE email = $3 AND oidc_subject IS NULL AND auth_kind = 'sso' RETURNING id, disabled_at",
      [claims.issuer, claims.subject, claims.email],
    );
    if (pending.rows[0]?.disabled_at)
      throw conflict("account_disabled", "This account is disabled");
    userId = pending.rows[0]?.id;
  }

  if (userId) {
    await tx.query(
      `UPDATE users SET email = $2, name = $3, idp_groups = $4,
              is_admin = COALESCE($5, is_admin), updated_at = now()
        WHERE id = $1`,
      [userId, claims.email, claims.name, claims.groups, groupAdmin],
    );
  } else {
    const emailTaken = await tx.query("SELECT 1 FROM users WHERE email = $1", [claims.email]);
    if (emailTaken.rowCount) {
      throw conflict(
        "email_in_use",
        "This email belongs to another identity. Ask an admin to merge the accounts.",
      );
    }
    // Without admin groups configured, the very first user bootstraps the instance.
    const isFirst = (await tx.query("SELECT 1 FROM users LIMIT 1")).rowCount === 0;
    const username = await freeUsername(tx, usernameCandidate(claims), opts.shared);
    const created = await tx.query<{ id: string }>(
      `INSERT INTO users (oidc_issuer, oidc_subject, email, name, username, timezone, is_admin, idp_groups)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        claims.issuer,
        claims.subject,
        claims.email,
        claims.name,
        username,
        opts.defaultTimezone,
        groupAdmin ?? isFirst,
        claims.groups,
      ],
    );
    userId = created.rows[0]?.id as string;
    await createDefaultSchedule(tx, userId, opts.defaultTimezone);
  }

  await syncGroupMemberships(tx, userId, claims.groups);
  return userId;
}

/**
 * IdP-sourced memberships mirror the group mappings exactly. Manual
 * memberships are never touched, so an admin can always add someone by hand.
 */
export async function syncGroupMemberships(
  tx: Queryable,
  userId: string,
  groups: string[],
): Promise<void> {
  const current = await tx.query("SELECT 1 FROM users WHERE id = $1 AND removed_at IS NULL", [
    userId,
  ]);
  if (!current.rowCount) return;
  const { rows } = await tx.query<{ team_id: string; role: Role }>(
    "SELECT team_id, role FROM group_mappings WHERE idp_group = ANY($1::text[])",
    [groups],
  );
  const desired = new Map<string, Role>();
  for (const r of rows) {
    const prev = desired.get(r.team_id);
    if (!prev || ROLE_RANK[r.role] > ROLE_RANK[prev]) desired.set(r.team_id, r.role);
  }
  await tx.query(
    "DELETE FROM team_members WHERE user_id = $1 AND source = 'idp' AND NOT (team_id = ANY($2::uuid[]))",
    [userId, [...desired.keys()]],
  );
  for (const [teamId, role] of desired) {
    await tx.query(
      `INSERT INTO team_members (team_id, user_id, role, source) VALUES ($1, $2, $3, 'idp')
       ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role WHERE team_members.source = 'idp'`,
      [teamId, userId, role],
    );
  }
}
