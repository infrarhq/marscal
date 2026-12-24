import type { FastifyRequest } from "fastify";
import type { Queryable } from "../db/pool.js";
import { forbidden, unauthorized } from "../lib/errors.js";
import type { SessionUser } from "./sessions.js";

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser | undefined;
  }
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** Who makes a change and from where: a request, or a connected app acting for a person. */
export interface Actor {
  user: SessionUser;
  ip: string;
}

export const actorOf = (req: FastifyRequest): Actor => ({ user: requireUser(req), ip: req.ip });

export function requireAdmin(req: FastifyRequest): SessionUser {
  const user = requireUser(req);
  if (!user.isAdmin) throw forbidden("Instance admin required");
  return user;
}

export type TeamRole = "owner" | "admin" | "member";

export async function teamRole(
  db: Queryable,
  teamId: string,
  userId: string,
): Promise<TeamRole | undefined> {
  const { rows } = await db.query<{ role: TeamRole }>(
    "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
    [teamId, userId],
  );
  return rows[0]?.role;
}

/** Instance admins and team owners/admins may manage a team and its events. */
export async function requireTeamManager(
  db: Queryable,
  teamId: string,
  user: SessionUser,
): Promise<void> {
  if (user.isAdmin) return;
  const role = await teamRole(db, teamId, user.id);
  if (role !== "owner" && role !== "admin") throw forbidden("Team owner or admin required");
}
