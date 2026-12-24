import { createHash } from "node:crypto";
import { createDefaultSchedule } from "../auth/provision.js";
import { type Db, withTx } from "../db/pool.js";

/** Only called by the development Preview recipe. Never adopt an existing
 * user, grant instance permissions, or create sessions on behalf of a host. */
export async function seedPreviewTeam(db: Db, emails: readonly string[]): Promise<void> {
  if (
    emails.length !== 2 ||
    emails[0] === emails[1] ||
    !emails.every((email) => /^infrar-[a-f0-9]{32}@example\.test$/.test(email))
  )
    throw new Error("Expected two distinct Preview addresses");
  // Keep the whole public path short and alphabetic so it can be shared in a check.
  const key = Array.from(
    createHash("sha256").update(emails.join(",")).digest().subarray(0, 10),
    (byte) => String.fromCharCode(97 + (byte % 26)),
  ).join("");
  const slug = `qa-${key}`;
  await withTx(db, async (tx) => {
    const team = await tx.query<{ id: string }>(
      "INSERT INTO teams (slug, name) VALUES ($1, 'Preview hosts') ON CONFLICT (slug) DO NOTHING RETURNING id",
      [slug],
    );
    const teamId = team.rows[0]?.id;
    if (!teamId) {
      // A retry with the same pair must preserve bookings and any UI edits.
      const members = await tx.query(
        `SELECT u.email FROM teams t JOIN team_members m ON m.team_id = t.id
         JOIN users u ON u.id = m.user_id WHERE t.slug = $1 AND u.auth_kind = 'email'
         AND NOT u.is_admin AND u.email IN ($2, $3)`,
        [slug, ...emails],
      );
      if (members.rowCount !== 2) throw new Error("Unexpected Preview team");
      return;
    }
    const event = await tx.query<{ id: string }>(
      `INSERT INTO event_types (team_id, slug, title, scheduling_type, duration_minutes, minimum_notice_minutes)
       VALUES ($1, 'rr', 'Preview round robin', 'round_robin', 30, 0) RETURNING id`,
      [teamId],
    );
    for (const [i, email] of emails.entries()) {
      const host = await tx.query<{ id: string }>(
        `INSERT INTO users (auth_kind, email, name, username, is_admin, mfa_suggestion_dismissed_at, setup_dismissed_at)
         VALUES ('email', $1, $2, $3, false, now(), now()) RETURNING id`,
        [email, i === 0 ? "Preview Ada" : "Preview Bob", `${slug}-${i + 1}`],
      );
      const userId = host.rows[0]?.id;
      if (!userId) throw new Error("Missing Preview host");
      await createDefaultSchedule(tx, userId, "UTC");
      await tx.query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)", [
        teamId,
        userId,
        i === 0 ? "owner" : "member",
      ]);
      await tx.query(
        "INSERT INTO event_type_hosts (event_type_id, user_id, role) VALUES ($1, $2, 'pooled')",
        [event.rows[0]?.id, userId],
      );
    }
  });
}
