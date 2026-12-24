import { Schedule, ScheduleInput, Uuid } from "@marscal/contracts";
import { InvalidScheduleError, validateSchedule } from "@marscal/core";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import { type Db, type Queryable, withTx } from "../db/pool.js";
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

export async function listSchedules(db: Queryable, userId: string): Promise<Schedule[]> {
  const { rows } = await db.query<Schedule>(
    `SELECT ${columns} FROM schedules WHERE user_id = $1 ORDER BY is_default DESC, name`,
    [userId],
  );
  return rows;
}

export async function createSchedule(
  db: Db,
  userId: string,
  input: ScheduleInput,
): Promise<Schedule> {
  validate(input);
  return withTx(db, async (tx) => {
    const hasDefault = (
      await tx.query("SELECT 1 FROM schedules WHERE user_id = $1 AND is_default", [userId])
    ).rowCount;
    const makeDefault = input.isDefault === true || !hasDefault;
    if (makeDefault)
      await tx.query("UPDATE schedules SET is_default = false WHERE user_id = $1", [userId]);
    const { rows } = await tx.query<Schedule>(
      `INSERT INTO schedules (user_id, name, timezone, rules, overrides, is_default)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${columns}`,
      [
        userId,
        input.name,
        input.timezone,
        JSON.stringify(input.rules),
        JSON.stringify(input.overrides),
        makeDefault,
      ],
    );
    return rows[0] as Schedule;
  });
}

/** `change` sees the schedule as it is now. The lock keeps changes at the same time apart. */
export async function updateSchedule(
  db: Db,
  userId: string,
  id: string,
  change: (current: Schedule) => ScheduleInput,
): Promise<Schedule> {
  return withTx(db, async (tx) => {
    const current = await tx.query<Schedule>(
      `SELECT ${columns} FROM schedules WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE`,
      [id, userId],
    );
    if (!current.rows[0]) throw notFound("Schedule");
    const input = change(current.rows[0]);
    validate(input);
    if (input.isDefault === true)
      await tx.query("UPDATE schedules SET is_default = false WHERE user_id = $1 AND id <> $2", [
        userId,
        id,
      ]);
    const { rows } = await tx.query<Schedule>(
      `UPDATE schedules SET name = $3, timezone = $4, rules = $5, overrides = $6,
              is_default = is_default OR $7, updated_at = now()
        WHERE id = $1 AND user_id = $2 RETURNING ${columns}`,
      [
        id,
        userId,
        input.name,
        input.timezone,
        JSON.stringify(input.rules),
        JSON.stringify(input.overrides),
        input.isDefault === true,
      ],
    );
    return rows[0] as Schedule;
  });
}

/** Event types that used it fall back to the default schedule. */
export async function deleteSchedule(db: Queryable, userId: string, id: string): Promise<void> {
  const { rows } = await db.query<{ is_default: boolean }>(
    "SELECT is_default FROM schedules WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  if (!rows[0]) throw notFound("Schedule");
  if (rows[0].is_default)
    throw conflict("default_schedule", "Make another schedule the default first");
  await db.query("DELETE FROM schedules WHERE id = $1", [id]);
}

export async function scheduleRoutes(app: TypedApp, { db }: AppDeps): Promise<void> {
  app.get("/api/schedules", { schema: { response: { 200: T.Array(Schedule) } } }, async (req) =>
    listSchedules(db, requireUser(req).id),
  );

  app.post(
    "/api/schedules",
    { schema: { body: ScheduleInput, response: { 201: Schedule } } },
    async (req, reply) =>
      reply.code(201).send(await createSchedule(db, requireUser(req).id, req.body)),
  );

  app.put(
    "/api/schedules/:id",
    { schema: { params: Params, body: ScheduleInput, response: { 200: Schedule } } },
    async (req) => updateSchedule(db, requireUser(req).id, req.params.id, () => req.body),
  );

  app.delete("/api/schedules/:id", { schema: { params: Params } }, async (req, reply) => {
    await deleteSchedule(db, requireUser(req).id, req.params.id);
    return reply.code(204).send();
  });
}
