import { cloudAccess, cloudIdentityAllowed, loadCloudState } from "../cloud.js";
import type { Config } from "../config.js";
import type { Queryable } from "../db/pool.js";

interface PendingInvitation {
  id: string;
  team_id: string | null;
}

/** Invitation grants are explicit membership, independent of the operator's domain bootstrap list. */
export async function identityAdmitted(
  q: Queryable,
  config: Config,
  email: string,
): Promise<boolean> {
  if (cloudIdentityAllowed(config, email)) return true;
  const found = await q.query(
    "SELECT 1 FROM users WHERE email = $1 AND (invited_at IS NOT NULL OR sso_admitted_at IS NOT NULL) AND disabled_at IS NULL",
    [email],
  );
  return !!found.rowCount;
}

/** Possessing an invitation URL proves nothing. Acceptance still requires a verified sign in. */
export async function pendingInvitation(
  q: Queryable,
  config: Config,
  email: string,
  lock = false,
): Promise<PendingInvitation | undefined> {
  // No workspace selected yet: nobody can have invited this address to it.
  if (config.cloud?.shared && !(await q.query("SELECT 1 FROM cloud_settings")).rowCount) return;
  const state = await loadCloudState(q, lock ? "SHARE" : "");
  if (config.cloud && !cloudAccess(config, state).teamFeatures) return;
  const { rows } = await q.query<PendingInvitation>(
    `SELECT id, team_id FROM organisation_invitations WHERE email = $1
     AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()${lock ? " FOR UPDATE" : ""}`,
    [email],
  );
  return rows[0];
}

export async function acceptInvitation(
  q: Queryable,
  invite: PendingInvitation | undefined,
  userId: string,
) {
  if (!invite) return;
  await q.query(
    "UPDATE organisation_invitations SET accepted_at = now(), accepted_user_id = $2 WHERE id = $1",
    [invite.id, userId],
  );
  await q.query("UPDATE users SET invited_at = now() WHERE id = $1", [userId]);
  if (invite.team_id)
    await q.query(
      `INSERT INTO team_members (team_id, user_id, role, source) VALUES ($1, $2, 'member', 'manual') ON CONFLICT DO NOTHING`,
      [invite.team_id, userId],
    );
}

/** Only a fresh administrator invitation and the original authentication identity can restore membership. */
export async function restoreInvitedMember(
  q: Queryable,
  invite: PendingInvitation | undefined,
  identity: {
    email: string;
    kind: "email" | "sso";
    issuer?: string;
    subject?: string;
    previousIssuers?: string[];
  },
) {
  if (!invite) return;
  await q.query(
    `UPDATE users SET removed_at = NULL, disabled_at = NULL, setup_dismissed_at = NULL, updated_at = now()
     WHERE email = $1 AND auth_kind = $2 AND removed_at IS NOT NULL
       AND ($2 = 'email' OR (oidc_subject IS NULL OR (oidc_issuer = $3 AND oidc_subject = $4) OR (oidc_issuer <> $3 AND oidc_issuer = ANY($5::text[]))))`,
    [
      identity.email,
      identity.kind,
      identity.issuer ?? null,
      identity.subject ?? null,
      identity.previousIssuers ?? [],
    ],
  );
}
