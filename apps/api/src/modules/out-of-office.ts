import { OutOfOffice, OutOfOfficeInput, Uuid } from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import type { Queryable } from "../db/pool.js";
import { badRequest, notFound } from "../lib/errors.js";

const columns = `o.id, lower(o.period) AS start, upper(o.period) AS "end", o.reason,
  CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('id', r.id, 'name', r.name, 'username', r.username, 'email', r.email) END AS "redirectUser"`;

async function load(db: Queryable, id: string): Promise<OutOfOffice> {
  const { rows } = await db.query<OutOfOffice>(
    `SELECT ${columns} FROM out_of_office o LEFT JOIN users r ON r.id = o.redirect_user_id WHERE o.id = $1`,
    [id],
  );
  return rows[0] as OutOfOffice;
}

function check(userId: string, body: OutOfOfficeInput): void {
  if (Date.parse(body.end) <= Date.parse(body.start))
    throw badRequest("invalid_range", "The end must be after the start");
  if (body.redirectUserId === userId)
    throw badRequest("self_redirect", "Redirect to a colleague, not yourself");
}

/** Planned, current and the last 30 days. */
export async function listTimeAway(db: Queryable, userId: string): Promise<OutOfOffice[]> {
  const { rows } = await db.query<OutOfOffice>(
    `SELECT ${columns} FROM out_of_office o LEFT JOIN users r ON r.id = o.redirect_user_id
      WHERE o.user_id = $1 AND upper(o.period) > now() - interval '30 days' ORDER BY lower(o.period)`,
    [userId],
  );
  return rows;
}

export async function addTimeAway(
  db: Queryable,
  userId: string,
  body: OutOfOfficeInput,
): Promise<OutOfOffice> {
  check(userId, body);
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO out_of_office (user_id, period, reason, redirect_user_id) VALUES ($1, tstzrange($2, $3), $4, $5) RETURNING id",
    [userId, body.start, body.end, body.reason ?? "", body.redirectUserId ?? null],
  );
  return load(db, rows[0]?.id as string);
}

export async function deleteTimeAway(db: Queryable, userId: string, id: string): Promise<void> {
  const { rowCount } = await db.query("DELETE FROM out_of_office WHERE id = $1 AND user_id = $2", [
    id,
    userId,
  ]);
  if (!rowCount) throw notFound("Out-of-office entry");
}

export async function outOfOfficeRoutes(app: TypedApp, { db }: AppDeps): Promise<void> {
  app.get("/api/out-of-office", { schema: { response: { 200: T.Array(OutOfOffice) } } }, (req) =>
    listTimeAway(db, requireUser(req).id),
  );

  app.post(
    "/api/out-of-office",
    { schema: { body: OutOfOfficeInput, response: { 201: OutOfOffice } } },
    async (req, reply) =>
      reply.code(201).send(await addTimeAway(db, requireUser(req).id, req.body)),
  );

  app.put(
    "/api/out-of-office/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: OutOfOfficeInput,
        response: { 200: OutOfOffice },
      },
    },
    async (req) => {
      const user = requireUser(req);
      check(user.id, req.body);
      const { rowCount } = await db.query(
        "UPDATE out_of_office SET period = tstzrange($3, $4), reason = $5, redirect_user_id = $6 WHERE id = $1 AND user_id = $2",
        [
          req.params.id,
          user.id,
          req.body.start,
          req.body.end,
          req.body.reason ?? "",
          req.body.redirectUserId ?? null,
        ],
      );
      if (!rowCount) throw notFound("Out-of-office entry");
      return load(db, req.params.id);
    },
  );

  app.delete(
    "/api/out-of-office/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      await deleteTimeAway(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
}
