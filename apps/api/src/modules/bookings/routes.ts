import {
  AddAttendee,
  Booking,
  BookingScope,
  CancelBooking,
  ChangeMeetingLink,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../../app.js";
import { requireUser } from "../../auth/guard.js";
import type { SessionUser } from "../../auth/sessions.js";
import type { Queryable } from "../../db/pool.js";
import { notFound } from "../../lib/errors.js";
import { loadBookingDetails } from "../../notifications/booking-details.js";
import { bookingIcs } from "../../notifications/ics.js";

export const BOOKING_SELECT = `
  SELECT b.uid, b.title, b.start_at AS "startAt", b.end_at AS "endAt", b.status, b.event_type_id AS "eventTypeId",
         e.title AS "eventTypeTitle", COALESCE(e.questions, '[]') AS questions,
         b.location, b.ical_sequence AS "icalSequence",
         CASE WHEN b.link_change_id IS NULL THEN NULL
              WHEN EXISTS (SELECT 1 FROM jobs j WHERE j.group_key = b.link_change_id::text
                           AND j.done_at IS NULL AND j.failed_at IS NULL) THEN 'pending'
              ELSE 'failed' END AS "linkChange",
         b.seats_total AS "seatsTotal", COALESCE(b.recurrence_id, (SELECT a.recurrence_id FROM booking_attendees a WHERE a.booking_id = b.id AND a.cancelled_at IS NULL AND a.recurrence_id IS NOT NULL LIMIT 1)) AS "recurrenceId",
         b.cancellation_reason AS "cancellationReason", b.cancelled_by AS "cancelledBy", b.created_at AS "createdAt",
         (SELECT COALESCE(json_agg(json_build_object(
                   'id', a.id, 'name', a.name, 'email', a.email, 'timezone', a.timezone, 'notes', a.notes,
                   'responses', a.responses, 'cancelled', a.cancelled_at IS NOT NULL, 'addedBy', a.added_by) ORDER BY a.created_at), '[]')
            FROM booking_attendees a WHERE a.booking_id = b.id) AS attendees,
         (SELECT COALESCE(json_agg(json_build_object(
                   'user', json_build_object('id', u.id, 'name', u.name, 'username', u.username, 'email', u.email),
                   'isOrganizer', h.is_organizer) ORDER BY h.is_organizer DESC, u.name), '[]')
            FROM booking_hosts h JOIN users u ON u.id = h.user_id WHERE h.booking_id = b.id) AS hosts
    FROM bookings b LEFT JOIN event_types e ON e.id = b.event_type_id`;

const FILTERS: Record<BookingScope, string> = {
  upcoming: "b.end_at >= now() AND b.status = 'accepted'",
  pending: "b.end_at >= now() AND b.status = 'pending'",
  past: "b.end_at < now() AND b.status = 'accepted'",
  cancelled: "b.status IN ('cancelled', 'rejected')",
  recurring:
    "EXISTS (SELECT 1 FROM booking_attendees a WHERE a.booking_id = b.id AND a.recurrence_id IS NOT NULL AND a.cancelled_at IS NULL) AND b.end_at >= now() AND b.status IN ('accepted', 'pending')",
};

export interface BookingQuery {
  scope?: BookingScope;
  teamId?: string;
  q?: string;
  limit?: number;
  eventTypeId?: string;
  /** Bookings that start from this moment on, and before the other one. */
  from?: Date;
  before?: Date;
  /** The last booking of the page before this one. */
  after?: { startAt: Date; uid: string };
}

/**
 * Hosts see their bookings; team managers see their team's. Instance admins
 * can also manage preserved bookings belonging to removed members.
 */
export async function listBookings(
  db: Queryable,
  user: Pick<SessionUser, "id" | "isAdmin">,
  query: BookingQuery,
): Promise<Booking[]> {
  const scope = query.scope ?? "upcoming";
  const order =
    scope === "upcoming" || scope === "pending" || scope === "recurring" ? "ASC" : "DESC";
  const { rows } = await db.query<Booking>(
    `${BOOKING_SELECT}
      WHERE (($5 AND EXISTS (SELECT 1 FROM booking_hosts rh JOIN users ru ON ru.id = rh.user_id WHERE rh.booking_id = b.id AND ru.removed_at IS NOT NULL)) OR b.id IN (SELECT booking_id FROM booking_hosts WHERE user_id = $1)
             OR e.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin')))
        AND ($2::uuid IS NULL OR e.team_id = $2)
        AND ($3::text IS NULL OR b.title ILIKE '%' || $3 || '%'
             OR EXISTS (SELECT 1 FROM booking_attendees a WHERE a.booking_id = b.id AND (a.name ILIKE '%' || $3 || '%' OR a.email ILIKE '%' || $3 || '%')))
        AND ${FILTERS[scope]}
        AND ($6::uuid IS NULL OR b.event_type_id = $6)
        AND ($7::timestamptz IS NULL OR b.start_at >= $7)
        AND ($8::timestamptz IS NULL OR b.start_at < $8)
        AND ($9::timestamptz IS NULL OR (b.start_at, b.uid) ${order === "ASC" ? ">" : "<"} ($9, $10::text))
      ORDER BY b.start_at ${order}, b.uid ${order} LIMIT $4`,
    [
      user.id,
      query.teamId ?? null,
      query.q?.trim() || null,
      query.limit ?? 200,
      user.isAdmin,
      query.eventTypeId ?? null,
      query.from ?? null,
      query.before ?? null,
      query.after?.startAt ?? null,
      query.after?.uid ?? null,
    ],
  );
  return rows;
}

export async function getBooking(
  db: Queryable,
  user: Pick<SessionUser, "id" | "isAdmin">,
  uid: string,
): Promise<Booking> {
  const { rows } = await db.query<Booking>(
    `${BOOKING_SELECT}
    WHERE b.uid = $2 AND ($3 OR b.id IN (SELECT booking_id FROM booking_hosts WHERE user_id = $1)
          OR e.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin')))`,
    [user.id, uid, user.isAdmin],
  );
  if (!rows[0]) throw notFound("Booking");
  return rows[0];
}

export async function bookingRoutes(
  app: TypedApp,
  { db, bookings, config }: AppDeps,
): Promise<void> {
  app.get(
    "/api/bookings",
    {
      schema: {
        querystring: T.Object({
          scope: T.Optional(BookingScope),
          teamId: T.Optional(T.String({ format: "uuid" })),
          q: T.Optional(T.String({ maxLength: 100 })),
          limit: T.Optional(T.Integer({ minimum: 1, maximum: 500 })),
        }),
        response: { 200: T.Array(Booking) },
      },
    },
    async (req) => {
      return listBookings(db, requireUser(req), req.query);
    },
  );

  app.get(
    "/api/bookings/:uid",
    { schema: { params: T.Object({ uid: T.String() }), response: { 200: Booking } } },
    async (req) => {
      return getBooking(db, requireUser(req), req.params.uid);
    },
  );

  app.get(
    "/api/bookings/:uid/ics",
    { schema: { params: T.Object({ uid: T.String() }) } },
    async (req, reply) => {
      const user = requireUser(req);
      const { rows } = await db.query<{ id: string }>(
        `SELECT b.id FROM bookings b LEFT JOIN event_types e ON e.id = b.event_type_id
          WHERE b.uid = $2 AND ($3 OR b.id IN (SELECT booking_id FROM booking_hosts WHERE user_id = $1)
                OR e.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin')))`,
        [user.id, req.params.uid, user.isAdmin],
      );
      const details = rows[0] ? await loadBookingDetails(db, rows[0].id) : undefined;
      if (!details) throw notFound("Booking");
      return reply
        .type("text/calendar; charset=utf-8")
        .header("content-disposition", `attachment; filename="${details.uid}.ics"`)
        .send(
          bookingIcs(details, {
            method: "PUBLISH",
            instanceName: config.instanceName,
            publicUrl: config.publicUrl,
          }),
        );
    },
  );

  for (const action of ["confirm", "reject", "cancel", "request_reschedule"] as const) {
    app.post(
      `/api/bookings/:uid/${action.replace("_", "-")}`,
      { schema: { params: T.Object({ uid: T.String() }), body: T.Optional(CancelBooking) } },
      async (req, reply) => {
        const user = requireUser(req);
        await bookings.hostAction(req.params.uid, user, action, req.body?.reason);
        return reply.code(204).send();
      },
    );
  }

  app.post(
    "/api/bookings/:uid/meeting-link",
    {
      schema: { params: T.Object({ uid: T.String() }), body: ChangeMeetingLink },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      await bookings.changeMeetingLink(req.params.uid, requireUser(req), req.body);
      return reply.code(202).send();
    },
  );

  app.post(
    "/api/bookings/:uid/attendees",
    {
      schema: { params: T.Object({ uid: T.String() }), body: AddAttendee },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const user = requireUser(req);
      await bookings.addAttendeeAsHost(req.params.uid, user, req.body);
      return reply.code(204).send();
    },
  );

  app.delete(
    "/api/bookings/:uid/attendees/:attendeeId",
    {
      schema: {
        params: T.Object({ uid: T.String(), attendeeId: T.String({ format: "uuid" }) }),
        querystring: T.Object({ series: T.Optional(T.Boolean()) }),
      },
    },
    async (req, reply) => {
      const user = requireUser(req);
      await bookings.removeAttendeeAsHost(req.params.uid, user, req.params.attendeeId, {
        series: req.query.series,
      });
      return reply.code(204).send();
    },
  );
}
