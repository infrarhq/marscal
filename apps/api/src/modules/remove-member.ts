import type { FastifyRequest } from "fastify";
import type { SessionUser } from "../auth/sessions.js";
import { loadCloudState } from "../cloud.js";
import type { Tx } from "../db/pool.js";
import { cancelGroup } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { forbidden, notFound } from "../lib/errors.js";
import { replaceImage } from "../lib/images.js";

/** Serialize administrative membership changes and recheck a possibly stale session. */
export async function lockMemberAdministration(tx: Tx, actorId: string) {
  await loadCloudState(tx, "UPDATE");
  const { rows } = await tx.query<{ id: string }>(
    "SELECT id FROM users WHERE is_admin AND disabled_at IS NULL ORDER BY id FOR UPDATE",
  );
  if (!rows.some((u) => u.id === actorId)) throw forbidden("An active administrator is required");
}

export async function removeMember(
  tx: Tx,
  req: Pick<FastifyRequest, "ip"> & { user: SessionUser },
  id: string,
) {
  const { rows } = await tx.query<{ email: string }>(
    "SELECT email FROM users WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
    [id],
  );
  const target = rows[0];
  if (!target) throw notFound("User");

  // An organisation admin takes over teams that would otherwise lose their last owner.
  await tx.query(
    `INSERT INTO team_members (team_id, user_id, role, source)
     SELECT m.team_id, $2, 'owner', 'manual' FROM team_members m
     WHERE m.user_id = $1 AND m.role = 'owner'
       AND NOT EXISTS (SELECT 1 FROM team_members other JOIN users u ON u.id = other.user_id
                       WHERE other.team_id = m.team_id AND other.user_id <> $1 AND other.role = 'owner' AND u.disabled_at IS NULL)
     ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'owner', source = 'manual'`,
    [id, req.user.id],
  );
  await tx.query(
    "UPDATE users SET removed_at = now(), disabled_at = COALESCE(disabled_at, now()), is_admin = false, invited_at = NULL, sso_admitted_at = NULL, updated_at = now() WHERE id = $1",
    [id],
  );
  for (const table of [
    "sessions",
    "api_keys",
    "oauth_grants",
    "mfa_challenges",
    "sso_recovery_codes",
    "user_totp",
    "passkeys",
    "recovery_codes",
    "team_members",
    "scim_group_members",
  ]) {
    await tx.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
  }
  await replaceImage(tx, { user: id }, null);
  await tx.query("DELETE FROM login_codes WHERE email = $1", [target.email]);
  await tx.query(
    "UPDATE cloud_settings SET personal_host_id = CASE WHEN personal_host_id = $1 THEN NULL ELSE personal_host_id END, revision = revision + 1 WHERE id = true",
    [id],
  );
  await tx.query("UPDATE event_types SET hidden = true WHERE user_id = $1", [id]);
  await tx.query("UPDATE workflows SET active = false WHERE user_id = $1", [id]);
  await tx.query("UPDATE webhooks SET active = false WHERE user_id = $1", [id]);
  await tx.query("UPDATE out_of_office SET redirect_user_id = NULL WHERE redirect_user_id = $1", [
    id,
  ]);
  const invitations = await tx.query<{ id: string }>(
    `UPDATE organisation_invitations SET revoked_at = now() WHERE accepted_at IS NULL AND revoked_at IS NULL
     AND (email = $1 OR invited_by = $2) RETURNING id`,
    [target.email, id],
  );
  await cancelGroup(tx, `sso-recovery:${id}`);
  for (const invite of invitations.rows) await cancelGroup(tx, `invitation:${invite.id}`);
  await audit(tx, req, "user.remove", { type: "user", id });
}
