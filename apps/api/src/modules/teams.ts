import { SetMember, Team, TeamInput, TeamMember, Uuid } from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin, requireTeamManager, requireUser, teamRole } from "../auth/guard.js";
import { withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { conflict, forbidden, notFound, PG, pgCode } from "../lib/errors.js";

const TeamParams = T.Object({ id: Uuid });
const MemberParams = T.Object({ id: Uuid, userId: Uuid });

export async function teamRoutes(app: TypedApp, { db }: AppDeps): Promise<void> {
  const selectTeams = `
    SELECT t.id, t.slug, t.name, t.description, m.role AS "myRole",
           (SELECT count(*)::int FROM team_members x WHERE x.team_id = t.id) AS "memberCount"
      FROM teams t LEFT JOIN team_members m ON m.team_id = t.id AND m.user_id = $1`;

  async function getTeam(id: string, userId: string) {
    const { rows } = await db.query(`${selectTeams} WHERE t.id = $2`, [userId, id]);
    if (!rows[0]) throw notFound("Team");
    return rows[0];
  }

  const slugConflict = (err: unknown): never => {
    if (pgCode(err) === PG.uniqueViolation)
      throw conflict("slug_taken", "A team with this slug exists");
    throw err;
  };

  app.get("/api/teams", { schema: { response: { 200: T.Array(Team) } } }, async (req) => {
    const user = requireUser(req);
    const { rows } = await db.query(`${selectTeams} ORDER BY t.name`, [user.id]);
    return rows;
  });

  app.post(
    "/api/teams",
    { schema: { body: TeamInput, response: { 201: Team } } },
    async (req, reply) => {
      const user = requireAdmin(req);
      const { slug, name, description } = req.body;
      const id = await withTx(db, async (tx) => {
        const { rows } = await tx
          .query<{ id: string }>(
            "INSERT INTO teams (slug, name, description) VALUES ($1, $2, $3) RETURNING id",
            [slug, name, description ?? ""],
          )
          .catch(slugConflict);
        const teamId = rows[0]?.id as string;
        await tx.query(
          "INSERT INTO team_members (team_id, user_id, role, source) VALUES ($1, $2, 'owner', 'manual')",
          [teamId, user.id],
        );
        await audit(tx, req, "team.create", { type: "team", id: teamId }, { slug, name });
        return teamId;
      });
      return reply.code(201).send(await getTeam(id, user.id));
    },
  );

  app.get(
    "/api/teams/:id",
    { schema: { params: TeamParams, response: { 200: Team } } },
    async (req) => getTeam(req.params.id, requireUser(req).id),
  );

  app.patch(
    "/api/teams/:id",
    { schema: { params: TeamParams, body: T.Partial(TeamInput), response: { 200: Team } } },
    async (req) => {
      const user = requireUser(req);
      await requireTeamManager(db, req.params.id, user);
      const { slug, name, description } = req.body;
      await db
        .query(
          `UPDATE teams SET slug = COALESCE($2, slug), name = COALESCE($3, name),
                description = COALESCE($4, description), updated_at = now() WHERE id = $1`,
          [req.params.id, slug ?? null, name ?? null, description ?? null],
        )
        .catch(slugConflict);
      await audit(db, req, "team.update", { type: "team", id: req.params.id }, req.body);
      return getTeam(req.params.id, user.id);
    },
  );

  app.delete("/api/teams/:id", { schema: { params: TeamParams } }, async (req, reply) => {
    const user = requireUser(req);
    if (!user.isAdmin && (await teamRole(db, req.params.id, user.id)) !== "owner") {
      throw forbidden("Only team owners and instance admins can delete a team");
    }
    const { rowCount } = await db.query("DELETE FROM teams WHERE id = $1", [req.params.id]);
    if (!rowCount) throw notFound("Team");
    await audit(db, req, "team.delete", { type: "team", id: req.params.id });
    return reply.code(204).send();
  });

  const protectOwner = async (teamId: string, userId: string) => {
    if ((await teamRole(db, teamId, userId)) === "owner")
      throw forbidden("Only owners can change or remove an owner");
  };

  app.get(
    "/api/teams/:id/members",
    { schema: { params: TeamParams, response: { 200: T.Array(TeamMember) } } },
    async (req) => {
      requireUser(req);
      const { rows } = await db.query(
        `SELECT json_build_object('id', u.id, 'name', u.name, 'username', u.username, 'email', u.email) AS user, m.role, m.source
         FROM team_members m JOIN users u ON u.id = m.user_id
        WHERE m.team_id = $1 ORDER BY u.name`,
        [req.params.id],
      );
      return rows;
    },
  );

  app.put(
    "/api/teams/:id/members/:userId",
    { schema: { params: MemberParams, body: SetMember } },
    async (req, reply) => {
      const user = requireUser(req);
      await requireTeamManager(db, req.params.id, user);
      if (!user.isAdmin && (await teamRole(db, req.params.id, user.id)) !== "owner") {
        if (req.body.role === "owner") throw forbidden("Only owners can appoint owners");
        await protectOwner(req.params.id, req.params.userId);
        // A manual membership outlives the group in the identity provider.
        if (req.params.userId === user.id) throw forbidden("Only owners can change their own role");
      }
      // Setting a role by hand turns an IdP membership into a manual one.
      const { rowCount } = await db
        .query(
          `INSERT INTO team_members (team_id, user_id, role, source) SELECT $1, id, $3, 'manual' FROM users WHERE id = $2 AND removed_at IS NULL
         ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role, source = 'manual'`,
          [req.params.id, req.params.userId, req.body.role],
        )
        .catch((err) => {
          if (pgCode(err) === PG.foreignKeyViolation) throw notFound("User or team");
          throw err;
        });
      if (!rowCount) throw notFound("User");
      await audit(
        db,
        req,
        "team.member.set",
        { type: "team", id: req.params.id },
        { userId: req.params.userId, role: req.body.role },
      );
      return reply.code(204).send();
    },
  );

  app.delete(
    "/api/teams/:id/members/:userId",
    { schema: { params: MemberParams } },
    async (req, reply) => {
      const user = requireUser(req);
      await requireTeamManager(db, req.params.id, user);
      if (!user.isAdmin && (await teamRole(db, req.params.id, user.id)) !== "owner")
        await protectOwner(req.params.id, req.params.userId);
      const { rows } = await db.query<{ source: string }>(
        "SELECT source FROM team_members WHERE team_id = $1 AND user_id = $2",
        [req.params.id, req.params.userId],
      );
      if (!rows[0]) throw notFound("Membership");
      if (rows[0].source !== "manual") {
        throw conflict(
          "idp_managed",
          "This membership comes from an IdP group mapping; change the group in your IdP",
        );
      }
      await db.query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2", [
        req.params.id,
        req.params.userId,
      ]);
      await audit(
        db,
        req,
        "team.member.remove",
        { type: "team", id: req.params.id },
        { userId: req.params.userId },
      );
      return reply.code(204).send();
    },
  );
}
