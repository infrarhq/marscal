import { Invitation, InvitationsOverview, InviteMember, Uuid } from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import { cloudAccess, loadCloudState, requireCloudTeam, withinMemberLimit } from "../cloud.js";
import { withTx } from "../db/pool.js";
import { cancelGroup, enqueue } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { invitationEmail } from "../notifications/account-emails.js";

const columns = `i.id, i.email, i.team_id AS "teamId", t.name AS "teamName", i.expires_at AS "expiresAt", i.accepted_at AS "acceptedAt", i.revoked_at AS "revokedAt"`;
export async function invitationRoutes(app: TypedApp, { db, config }: AppDeps) {
  app.get(
    "/api/invitations",
    { schema: { response: { 200: InvitationsOverview } } },
    async (req) => {
      requireAdmin(req);
      const { rows } = await db.query(
        `SELECT ${columns} FROM organisation_invitations i LEFT JOIN teams t ON t.id = i.team_id ORDER BY i.created_at DESC LIMIT 100`,
      );
      const summary = await db.query<{ hasInvitedColleagues: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM organisation_invitations i WHERE i.revoked_at IS NULL
             AND ((i.accepted_at IS NULL AND i.expires_at > now())
               OR (i.accepted_at IS NOT NULL AND EXISTS (
                 SELECT 1 FROM users u WHERE u.id = i.accepted_user_id AND u.disabled_at IS NULL
               )))
         ) AS "hasInvitedColleagues"`,
      );
      return {
        available: cloudAccess(config, await loadCloudState(db)).teamFeatures,
        emailLogin: config.emailLogin.enabled,
        hasInvitedColleagues: summary.rows[0]?.hasInvitedColleagues ?? false,
        invitations: rows,
      };
    },
  );
  app.post(
    "/api/invitations",
    {
      schema: { body: InviteMember, response: { 201: Invitation } },
      config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
    },
    async (req, reply) => {
      const actor = requireAdmin(req);
      if (actor.viaApiKey) throw forbidden("Invite members from the web app");
      await requireCloudTeam(db, config);
      const email = req.body.email.trim().toLowerCase();
      const domain = email.split("@")[1] ?? "";
      if (
        config.emailLogin.enabled &&
        config.emailLogin.domains.length &&
        !config.emailLogin.domains.includes(domain)
      )
        throw badRequest("email_domain_not_allowed", "This email domain cannot sign in here");
      const id = await withTx(db, async (tx) => {
        const state = await loadCloudState(tx, "UPDATE");
        const activeAdmin = await tx.query(
          "SELECT 1 FROM users WHERE id = $1 AND is_admin AND disabled_at IS NULL FOR SHARE",
          [actor.id],
        );
        if (!activeAdmin.rowCount) throw forbidden("An active administrator is required");
        if (config.cloud && !cloudAccess(config, state).teamFeatures)
          await requireCloudTeam(tx, config);
        if (
          (await tx.query("SELECT 1 FROM users WHERE email = $1 AND removed_at IS NULL", [email]))
            .rowCount
        )
          throw conflict(
            "already_member",
            "This person already has an account. Add them from the team's member search",
          );
        if (
          req.body.teamId &&
          !(await tx.query("SELECT 1 FROM teams WHERE id = $1", [req.body.teamId])).rowCount
        )
          throw notFound("Team");
        const previous = await tx.query<{ id: string; created_at: Date }>(
          "SELECT id, created_at FROM organisation_invitations WHERE email = $1 FOR UPDATE",
          [email],
        );
        if (previous.rows[0] && previous.rows[0].created_at.getTime() > Date.now() - 60_000)
          throw conflict("invite_recent", "Wait a minute before sending this invitation again");
        if (previous.rows[0]) await cancelGroup(tx, `invitation:${previous.rows[0].id}`);
        // Each invitation reserves one member seat until it is accepted, revoked or expires.
        const { rows } = await withinMemberLimit(tx, config, () =>
          tx.query<{ id: string }>(
            `INSERT INTO organisation_invitations (email, team_id, invited_by) VALUES ($1, $2, $3)
         ON CONFLICT ON CONSTRAINT organisation_invitations_email_key DO UPDATE SET team_id = EXCLUDED.team_id, invited_by = EXCLUDED.invited_by,
         created_at = now(), expires_at = now() + interval '7 days', accepted_at = NULL, accepted_user_id = NULL, revoked_at = NULL RETURNING id`,
            [email, req.body.teamId ?? null, actor.id],
          ),
        );
        const id = rows[0]?.id;
        if (!id) throw new Error("Could not create an invitation");
        const { rows: settings } = await tx.query(
          "SELECT value->>'organizationName' AS name FROM instance_settings WHERE key = 'general'",
        );
        await enqueue(
          tx,
          "email.send",
          invitationEmail(
            {
              instanceName: settings[0]?.name || config.instanceName,
              publicUrl: config.publicUrl,
              secret: config.encryptionKey,
            },
            email,
            config.emailLogin.enabled,
            config.cloud?.shared ? id : undefined,
          ),
          { groupKey: `invitation:${id}`, maxAttempts: 6 },
        );
        await audit(
          tx,
          req,
          "invitation.create",
          { type: "invitation", id },
          { email, teamId: req.body.teamId ?? null },
        );
        return id;
      });
      const { rows } = await db.query(
        `SELECT ${columns} FROM organisation_invitations i LEFT JOIN teams t ON t.id = i.team_id WHERE i.id = $1`,
        [id],
      );
      return reply.code(201).send(rows[0]);
    },
  );
  app.delete(
    "/api/invitations/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const actor = requireAdmin(req);
      if (actor.viaApiKey) throw forbidden("Manage invitations from the web app");
      await withTx(db, async (tx) => {
        const { rowCount } = await tx.query(
          "UPDATE organisation_invitations SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL",
          [req.params.id],
        );
        if (!rowCount) throw notFound("Pending invitation");
        await cancelGroup(tx, `invitation:${req.params.id}`);
        await audit(tx, req, "invitation.revoke", { type: "invitation", id: req.params.id });
      });
      return reply.code(204).send();
    },
  );
}
