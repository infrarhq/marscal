import { Schedule, ScheduleInput, Uuid } from "@marscal/contracts";
import { InvalidScheduleError, validateSchedule } from "@marscal/core";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import { withTx } from "../db/pool.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";

const Params = T.Object({ id: Uuid });
const columns = `id, name, timezone, rules, overrides, is_default AS "isDefault"`;

function validate(input: ScheduleInput): void {
  try {
    validateSchedule(input);
  } catch (err) {
    if (err instanceof InvalidScheduleError) throw badRequest("invalid_schedule", err.message);
    throw err;
  }
}

export async function scheduleRoutes(app: TypedApp, { db }: AppDeps): Promise<void> {
  app.get("/api/schedules", { schema: { response: { 200: T.Array(Schedule) } } }, async (req) => {
    const user = requireUser(req);
    const { rows } = await db.query(
      `SELECT ${columns} FROM schedules WHERE user_id = $1 ORDER BY is_default DESC, name`,
      [user.id],
    );
    return rows;
  });

  app.post(
    "/api/schedules",
    { schema: { body: ScheduleInput, response: { 201: Schedule } } },
    async (req, reply) => {
      const user = requireUser(req);
      validate(req.body);
      const row = await withTx(db, async (tx) => {
        const hasDefault = (
          await tx.query("SELECT 1 FROM schedules WHERE user_id = $1 AND is_default", [user.id])
        ).rowCount;
        const makeDefault = req.body.isDefault === true || !hasDefault;
        if (makeDefault)
          await tx.query("UPDATE schedules SET is_default = false WHERE user_id = $1", [user.id]);
        const { rows } = await tx.query(
          `INSERT INTO schedules (user_id, name, timezone, rules, overrides, is_default)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${columns}`,
          [
            user.id,
            req.body.name,
            req.body.timezone,
            JSON.stringify(req.body.rules),
            JSON.stringify(req.body.overrides),
            makeDefault,
          ],
        );
        return rows[0];
      });
      return reply.code(201).send(row);
    },
  );

  app.put(
    "/api/schedules/:id",
    { schema: { params: Params, body: ScheduleInput, response: { 200: Schedule } } },
    async (req) => {
      const user = requireUser(req);
      validate(req.body);
      return withTx(db, async (tx) => {
        if (req.body.isDefault === true) {
          await tx.query(
            "UPDATE schedules SET is_default = false WHERE user_id = $1 AND id <> $2",
            [user.id, req.params.id],
          );
        }
        const { rows } = await tx.query(
          `UPDATE schedules SET name = $3, timezone = $4, rules = $5, overrides = $6,
                  is_default = is_default OR $7, updated_at = now()
            WHERE id = $1 AND user_id = $2 RETURNING ${columns}`,
          [
            req.params.id,
            user.id,
            req.body.name,
            req.body.timezone,
            JSON.stringify(req.body.rules),
            JSON.stringify(req.body.overrides),
            req.body.isDefault === true,
          ],
        );
        if (!rows[0]) throw notFound("Schedule");
        return rows[0];
      });
    },
  );

  app.delete("/api/schedules/:id", { schema: { params: Params } }, async (req, reply) => {
    const user = requireUser(req);
    const { rows } = await db.query<{ is_default: boolean }>(
      "SELECT is_default FROM schedules WHERE id = $1 AND user_id = $2",
      [req.params.id, user.id],
    );
    if (!rows[0]) throw notFound("Schedule");
    if (rows[0].is_default)
      throw conflict("default_schedule", "Make another schedule the default first");
    await db.query("DELETE FROM schedules WHERE id = $1", [req.params.id]);
    return reply.code(204).send();
  });
}
