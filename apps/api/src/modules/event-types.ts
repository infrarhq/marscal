import { EventType, EventTypeInput, type HostInput, Uuid } from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import { DateTime } from "luxon";
import type { AppDeps, TypedApp } from "../app.js";
import { type Actor, actorOf, requireTeamManager, requireUser, teamRole } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import { type Db, type Queryable, type Tx, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound, PG, pgCode } from "../lib/errors.js";

const Params = T.Object({ id: Uuid });

export const EVENT_TYPE_SELECT = `
  SELECT e.id, e.slug, e.title, e.description, e.color, e.position,
         e.duration_minutes AS "durationMinutes", e.duration_options AS "durationOptions",
         e.slot_interval_minutes AS "slotIntervalMinutes",
         e.buffer_before_minutes AS "bufferBeforeMinutes", e.buffer_after_minutes AS "bufferAfterMinutes",
         e.minimum_notice_minutes AS "minimumNoticeMinutes", e.booking_window_days AS "bookingWindowDays",
         e.max_bookings_per_day AS "maxBookingsPerDay", e.max_bookings_per_week AS "maxBookingsPerWeek",
         e.minimum_cancel_notice_minutes AS "minimumCancelNoticeMinutes",
         e.seats_per_slot AS "seatsPerSlot", e.seats_show_attendees AS "seatsShowAttendees",
         e.guests_can_add_attendees AS "guestsCanAddAttendees", e.recurrence,
         e.requires_confirmation AS "requiresConfirmation", e.hidden, e.locked_timezone AS "lockedTimezone",
         e.success_redirect_url AS "successRedirectUrl", e.location, e.questions,
         e.schedule_id AS "scheduleId", e.team_id AS "teamId", e.user_id AS "userId",
         e.scheduling_type AS "schedulingType",
         CASE WHEN e.team_id IS NULL THEN public_path('/' || ou.username || '/' || e.slug)
              ELSE public_path('/team/' || t.slug || '/' || e.slug) END AS "bookingPath",
         COALESCE((
           SELECT json_agg(json_build_object(
                    'user', json_build_object('id', u.id, 'name', u.name, 'username', u.username, 'email', u.email),
                    'role', h.role, 'priority', h.priority, 'weight', h.weight) ORDER BY u.name)
             FROM event_type_hosts h JOIN users u ON u.id = h.user_id
            WHERE h.event_type_id = e.id), '[]') AS hosts
    FROM event_types e
    LEFT JOIN users ou ON ou.id = e.user_id
    LEFT JOIN teams t ON t.id = e.team_id`;

export async function loadEventType(db: Queryable, id: string): Promise<EventType> {
  const { rows } = await db.query<EventType>(`${EVENT_TYPE_SELECT} WHERE e.id = $1`, [id]);
  if (!rows[0]) throw notFound("Event type");
  return rows[0];
}

/** A person's own event types and those of their teams; administrators see every team. */
export async function listEventTypes(
  db: Queryable,
  user: Pick<SessionUser, "id" | "isAdmin">,
): Promise<EventType[]> {
  const { rows } = await db.query<EventType>(
    `${EVENT_TYPE_SELECT}
    WHERE e.user_id = $1 OR e.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)
       OR ($2 AND e.team_id IS NOT NULL)
    ORDER BY e.team_id NULLS FIRST, e.position, e.title`,
    [user.id, user.isAdmin],
  );
  return rows;
}

export async function visibleEventType(
  db: Queryable,
  user: Pick<SessionUser, "id" | "isAdmin">,
  id: string,
): Promise<EventType> {
  const e = await loadEventType(db, id);
  if (e.teamId ? !(user.isAdmin || (await teamRole(db, e.teamId, user.id))) : e.userId !== user.id)
    throw notFound("Event type");
  return e;
}

export async function assertCanEditEvent(
  db: Queryable,
  e: Pick<EventType, "teamId" | "userId">,
  user: SessionUser,
): Promise<void> {
  if (e.teamId) return requireTeamManager(db, e.teamId, user);
  if (e.userId !== user.id) throw forbidden();
}

async function writeHosts(
  tx: Tx,
  eventTypeId: string,
  teamId: string,
  type: string,
  hosts: HostInput[],
): Promise<void> {
  if (hosts.length === 0) throw badRequest("no_hosts", "A team event needs at least one host");
  const ids = hosts.map((h) => h.userId);
  if (new Set(ids).size !== ids.length)
    throw badRequest("duplicate_host", "Each host can appear once");
  const { rows } = await tx.query<{ user_id: string }>(
    "SELECT user_id FROM team_members WHERE team_id = $1 AND user_id = ANY($2::uuid[])",
    [teamId, ids],
  );
  if (rows.length !== ids.length)
    throw badRequest("host_not_member", "Every host must be a member of the team");
  if (type === "round_robin" && !hosts.some((h) => h.role === "pooled")) {
    throw badRequest("no_pool", "A round-robin event needs at least one pooled host");
  }
  await tx.query("DELETE FROM event_type_hosts WHERE event_type_id = $1", [eventTypeId]);
  for (const h of hosts) {
    // Collective events have no pool: everyone attends.
    await tx.query(
      "INSERT INTO event_type_hosts (event_type_id, user_id, role, priority, weight) VALUES ($1, $2, $3, $4, $5)",
      [
        eventTypeId,
        h.userId,
        type === "collective" ? "fixed" : h.role,
        h.priority ?? 2,
        h.weight ?? 1,
      ],
    );
  }
}

function validate(input: EventTypeInput): void {
  const ids = (input.questions ?? []).map((q) => q.id);
  if (new Set(ids).size !== ids.length)
    throw badRequest("duplicate_question", "Question ids must be unique");
  if (ids.some((id) => ["name", "email", "notes", "phone"].includes(id))) {
    throw badRequest("reserved_question", "name, email, notes and phone are built-in fields");
  }
  for (const q of input.questions ?? []) {
    if (["select", "radio", "multiselect"].includes(q.type) && !(q.options?.length ?? 0)) {
      throw badRequest("question_options", `${q.label}: add at least one option`);
    }
  }
  if (input.lockedTimezone && !DateTime.local().setZone(input.lockedTimezone).isValid) {
    throw badRequest("invalid_timezone", "Unknown locked time zone");
  }
}

/** Column values in the order of the INSERT/UPDATE statements below. */
function columnsFrom(input: EventTypeInput, position: number) {
  return [
    input.slug,
    input.title,
    input.description ?? "",
    input.color ?? null,
    position,
    input.durationMinutes,
    [...new Set((input.durationOptions ?? []).filter((d) => d !== input.durationMinutes))].sort(
      (a, b) => a - b,
    ),
    input.slotIntervalMinutes ?? null,
    input.bufferBeforeMinutes ?? 0,
    input.bufferAfterMinutes ?? 0,
    input.minimumNoticeMinutes ?? 120,
    input.bookingWindowDays === undefined ? 60 : input.bookingWindowDays,
    input.maxBookingsPerDay ?? null,
    input.maxBookingsPerWeek ?? null,
    input.minimumCancelNoticeMinutes ?? 0,
    input.seatsPerSlot ?? null,
    input.seatsShowAttendees ?? false,
    // Seated events never let guests add people: an added person would look like a free seat.
    !input.seatsPerSlot && (input.guestsCanAddAttendees ?? true),
    input.recurrence ? JSON.stringify(input.recurrence) : null,
    input.requiresConfirmation ?? false,
    input.hidden ?? false,
    input.lockedTimezone ?? null,
    input.successRedirectUrl ?? null,
    JSON.stringify(input.location ?? { kind: "video" }),
    JSON.stringify(input.questions ?? []),
  ];
}

const COLUMNS = `slug, title, description, color, position, duration_minutes, duration_options, slot_interval_minutes,
  buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, booking_window_days, max_bookings_per_day,
  max_bookings_per_week, minimum_cancel_notice_minutes, seats_per_slot, seats_show_attendees, guests_can_add_attendees,
  recurrence, requires_confirmation, hidden, locked_timezone, success_redirect_url, location, questions`;
const COLUMN_COUNT = 25;

function translate(err: unknown): never {
  if (pgCode(err) === PG.uniqueViolation)
    throw conflict("slug_taken", "An event with this slug already exists here");
  throw err;
}

type Deps = Pick<AppDeps, "db" | "config">;

async function assertMeetingProvider(
  db: Queryable,
  config: AppDeps["config"],
  input: EventTypeInput,
  hostIds: string[],
) {
  const kind = input.location?.kind;
  if (kind !== "google_meet" && kind !== "microsoft_teams") return;
  const provider = kind === "google_meet" ? "google" : "microsoft";
  if (!config[provider])
    throw badRequest(
      "meeting_provider_unavailable",
      "This meeting provider is not configured on this instance",
    );
  const { rows } = await db.query(
    `SELECT u.id FROM users u JOIN calendars c ON c.id = u.destination_calendar_id
     JOIN calendar_connections cc ON cc.id = c.connection_id
     WHERE u.id = ANY($1::uuid[]) AND NOT c.read_only AND cc.provider = $2 AND cc.status = 'ok'`,
    [hostIds, provider],
  );
  if (!hostIds.length || rows.length !== new Set(hostIds).size)
    throw badRequest(
      "meeting_calendar_required",
      "Every potential host needs a writable destination calendar for this meeting provider. Connect it in Calendars first",
    );
}

async function assertOwnSchedule(db: Queryable, scheduleId: string, userId: string): Promise<void> {
  const { rowCount } = await db.query("SELECT 1 FROM schedules WHERE id = $1 AND user_id = $2", [
    scheduleId,
    userId,
  ]);
  if (!rowCount) throw badRequest("invalid_schedule", "Schedule not found");
}

/** Every editable setting of an event type, to change some of them and keep the rest. */
export function eventTypeInput(e: EventType): EventTypeInput {
  const { id, userId, hosts, bookingPath, teamId, schedulingType, ...settings } = e;
  return teamId ? { ...settings, schedulingType } : settings;
}

export async function createEventType(
  deps: Deps,
  actor: Actor,
  input: EventTypeInput,
): Promise<EventType> {
  const { db, config } = deps;
  const { user } = actor;
  validate(input);
  const teamId = input.teamId ?? null;
  if (teamId) {
    await requireTeamManager(db, teamId, user);
    if (input.schedulingType !== "collective" && input.schedulingType !== "round_robin") {
      throw badRequest("invalid_scheduling_type", "Team events are collective or round_robin");
    }
  } else if (input.schedulingType && input.schedulingType !== "personal") {
    throw badRequest(
      "invalid_scheduling_type",
      "Collective and round-robin events belong to a team",
    );
  }
  if (input.scheduleId && teamId)
    throw badRequest("schedule_on_team_event", "Team hosts use their default schedule");
  if (input.scheduleId) await assertOwnSchedule(db, input.scheduleId, user.id);
  await assertMeetingProvider(
    db,
    config,
    input,
    teamId ? (input.hosts ?? []).map((h) => h.userId) : [user.id],
  );

  const placeholders = Array.from({ length: COLUMN_COUNT + 4 }, (_, i) => `$${i + 1}`).join(", ");
  const id = await withTx(db, async (tx) => {
    // New events go to the end of their owner's list unless placed explicitly.
    const next = await tx.query<{ pos: number }>(
      "SELECT COALESCE(max(position) + 1, 0) AS pos FROM event_types WHERE (user_id = $1 AND $2::uuid IS NULL) OR team_id = $2",
      [user.id, teamId],
    );
    const { rows } = await tx
      .query<{ id: string }>(
        `INSERT INTO event_types (${COLUMNS}, user_id, team_id, scheduling_type, schedule_id) VALUES (${placeholders}) RETURNING id`,
        [
          ...columnsFrom(input, input.position ?? next.rows[0]?.pos ?? 0),
          teamId ? null : user.id,
          teamId,
          teamId ? input.schedulingType : "personal",
          input.scheduleId ?? null,
        ],
      )
      .catch(translate);
    const eventTypeId = rows[0]?.id as string;
    if (teamId)
      await writeHosts(tx, eventTypeId, teamId, input.schedulingType as string, input.hosts ?? []);
    await audit(
      tx,
      actor,
      "event_type.create",
      { type: "event_type", id: eventTypeId },
      { slug: input.slug, teamId },
    );
    return eventTypeId;
  });
  return loadEventType(db, id);
}

/** `change` sees the event type as it is now. The lock keeps changes at the same time apart. */
export async function updateEventType(
  { db, config }: Deps,
  actor: Actor,
  id: string,
  change: (current: EventType) => EventTypeInput,
): Promise<EventType> {
  const { user } = actor;
  return withTx(db, async (tx) => {
    await tx.query("SELECT 1 FROM event_types WHERE id = $1 FOR NO KEY UPDATE", [id]);
    const current = await loadEventType(tx, id);
    await assertCanEditEvent(tx, current, user);
    const input = change(current);
    validate(input);
    if ((input.teamId ?? current.teamId) !== current.teamId)
      throw badRequest("team_immutable", "An event cannot move between owners");
    const type = current.teamId ? (input.schedulingType ?? current.schedulingType) : "personal";
    if (current.teamId && type === "personal")
      throw badRequest("invalid_scheduling_type", "Team events are collective or round_robin");
    if (input.scheduleId && current.teamId)
      throw badRequest("schedule_on_team_event", "Team hosts use their default schedule");
    if (input.scheduleId) await assertOwnSchedule(tx, input.scheduleId, user.id);
    await assertMeetingProvider(
      tx,
      config,
      input,
      current.teamId
        ? (input.hosts?.map((h) => h.userId) ?? current.hosts.map((h) => h.user.id))
        : [user.id],
    );

    const sets = COLUMNS.split(",")
      .map((c, i) => `${c.trim()} = $${i + 1}`)
      .join(", ");
    await tx
      .query(
        `UPDATE event_types SET ${sets}, scheduling_type = $${COLUMN_COUNT + 1}, schedule_id = $${COLUMN_COUNT + 2}, updated_at = now()
        WHERE id = $${COLUMN_COUNT + 3}`,
        [
          ...columnsFrom(input, input.position ?? current.position),
          type,
          input.scheduleId ?? null,
          current.id,
        ],
      )
      .catch(translate);
    if (current.teamId) {
      const hosts =
        input.hosts ??
        current.hosts.map((h) => ({
          userId: h.user.id,
          role: h.role as "fixed" | "pooled",
          priority: h.priority,
          weight: h.weight,
        }));
      await writeHosts(tx, current.id, current.teamId, type, hosts);
    }
    await audit(tx, actor, "event_type.update", { type: "event_type", id: current.id });
    return loadEventType(tx, current.id);
  });
}

/** Bookings that were made with it stay. */
export async function deleteEventType(db: Db, actor: Actor, id: string): Promise<void> {
  const { user } = actor;
  const current = await loadEventType(db, id);
  await assertCanEditEvent(db, current, user);
  await db.query("DELETE FROM event_types WHERE id = $1", [current.id]);
  await audit(
    db,
    actor,
    "event_type.delete",
    { type: "event_type", id: current.id },
    { slug: current.slug },
  );
}

export async function eventTypeRoutes(app: TypedApp, deps: AppDeps): Promise<void> {
  const { db } = deps;

  app.get(
    "/api/event-types",
    { schema: { response: { 200: T.Array(EventType) } } },
    async (req) => {
      return listEventTypes(db, requireUser(req));
    },
  );

  app.post(
    "/api/event-types",
    { schema: { body: EventTypeInput, response: { 201: EventType } } },
    async (req, reply) => {
      return reply.code(201).send(await createEventType(deps, actorOf(req), req.body));
    },
  );

  app.get(
    "/api/event-types/:id",
    { schema: { params: Params, response: { 200: EventType } } },
    async (req) => {
      return visibleEventType(db, requireUser(req), req.params.id);
    },
  );

  app.put(
    "/api/event-types/:id",
    { schema: { params: Params, body: EventTypeInput, response: { 200: EventType } } },
    async (req) => {
      return updateEventType(deps, actorOf(req), req.params.id, () => req.body);
    },
  );

  app.post(
    "/api/event-types/:id/duplicate",
    { schema: { params: Params, response: { 201: EventType } } },
    async (req, reply) => {
      const user = requireUser(req);
      const source = await loadEventType(db, req.params.id);
      await assertCanEditEvent(db, source, user);
      const id = await withTx(db, async (tx) => {
        let slug = `${source.slug}-copy`.slice(0, 63);
        for (let i = 2; ; i++) {
          const taken = await tx.query(
            "SELECT 1 FROM event_types WHERE slug = $1 AND (user_id = $2 OR team_id = $3)",
            [slug, source.userId, source.teamId],
          );
          if (!taken.rowCount) break;
          slug = `${source.slug}-copy-${i}`.slice(0, 63);
        }
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO event_types (${COLUMNS}, user_id, team_id, scheduling_type, schedule_id)
         SELECT $2, title || ' (copy)', description, color, position + 1, duration_minutes, duration_options, slot_interval_minutes,
                buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, booking_window_days, max_bookings_per_day,
                max_bookings_per_week, minimum_cancel_notice_minutes, seats_per_slot, seats_show_attendees, guests_can_add_attendees,
                recurrence, requires_confirmation, true, locked_timezone, success_redirect_url, location, questions,
                user_id, team_id, scheduling_type, schedule_id
           FROM event_types WHERE id = $1 RETURNING id`,
          [source.id, slug],
        );
        const copyId = rows[0]?.id as string;
        await tx.query(
          "INSERT INTO event_type_hosts (event_type_id, user_id, role, priority, weight) SELECT $2, user_id, role, priority, weight FROM event_type_hosts WHERE event_type_id = $1",
          [source.id, copyId],
        );
        await tx.query(
          "INSERT INTO workflow_event_types (workflow_id, event_type_id) SELECT workflow_id, $2 FROM workflow_event_types WHERE event_type_id = $1",
          [source.id, copyId],
        );
        return copyId;
      });
      return reply.code(201).send(await loadEventType(db, id));
    },
  );

  app.put(
    "/api/event-types/order",
    {
      schema: {
        body: T.Object({ ids: T.Array(Uuid, { maxItems: 500 }) }, { additionalProperties: false }),
      },
    },
    async (req, reply) => {
      const user = requireUser(req);
      await withTx(db, async (tx) => {
        for (const [position, id] of req.body.ids.entries()) {
          const e = await loadEventType(tx, id);
          await assertCanEditEvent(tx, e, user);
          await tx.query("UPDATE event_types SET position = $2 WHERE id = $1", [id, position]);
        }
      });
      return reply.code(204).send();
    },
  );

  app.delete("/api/event-types/:id", { schema: { params: Params } }, async (req, reply) => {
    await deleteEventType(db, actorOf(req), req.params.id);
    return reply.code(204).send();
  });
}
