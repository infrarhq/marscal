import {
  BookingCreated,
  BookingRequest,
  PublicAddAttendee,
  PublicBooking,
  PublicEventType,
  type PublicEventType as PublicEventTypeT,
  PublicProfile,
  PublicRemoveAttendee,
  SlotsQuery,
  SlotsResponse,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import type { Queryable } from "../db/pool.js";
import { notFound } from "../lib/errors.js";
import { imagePath } from "../lib/people.js";
import { loadBookingDetails } from "../notifications/booking-details.js";
import { bookingIcs } from "../notifications/ics.js";
import { loadSettings } from "./admin.js";
import { organisationBrand } from "./organisation.js";

/** Current or upcoming-today absence of a user, with where to send guests instead. */
async function outOfOffice(q: Queryable, userId: string) {
  const { rows } = await q.query(
    `SELECT upper(o.period) AS until, ''::text AS reason,
            CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('name', r.name, 'path', public_path('/' || r.username)) END AS redirect
       FROM out_of_office o LEFT JOIN users r ON r.id = o.redirect_user_id AND r.disabled_at IS NULL
      WHERE o.user_id = $1 AND o.period @> now()
      ORDER BY upper(o.period) DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

/** A guest gets the meeting link once the host accepts, and only while they take part. */
function guestLocation<L extends { kind: string; value: string }>(
  location: L,
  status: string,
  left: boolean,
): L {
  const online = ["video", "link", "google_meet", "microsoft_teams"].includes(location.kind);
  return left || (online && status !== "accepted") ? { ...location, value: "" } : location;
}

/**
 * Unauthenticated endpoints behind the public booking pages. They expose only
 * names and event details, never host emails or other people's bookings.
 */
export async function publicRoutes(
  app: TypedApp,
  { db, bookings, config }: AppDeps,
): Promise<void> {
  const summaries = (path: string) => `
    COALESCE(json_agg(json_build_object('slug', e.slug, 'title', e.title, 'description', e.description,
             'durationMinutes', e.duration_minutes, 'durationOptions', e.duration_options, 'color', e.color,
             'bookingPath', public_path(${path} || e.slug)) ORDER BY e.position, e.title)
             FILTER (WHERE e.id IS NOT NULL), '[]') AS "eventTypes"`;

  async function withSettings<T extends object>(row: T) {
    const { bookingFooter } = await loadSettings(db);
    return { ...row, ...(await organisationBrand(db, config)), bookingFooter };
  }

  // Photos and logos. Whoever sees a page sees them, so the address is the only key.
  app.get(
    "/api/public/images/:id",
    {
      schema: { params: T.Object({ id: Uuid }) },
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const { rows } = await db.query<{ content_type: string; content: Buffer }>(
        "SELECT content_type, content FROM images WHERE id = $1",
        [req.params.id],
      );
      if (!rows[0]) throw notFound("Image");
      return (
        reply
          .type(rows[0].content_type)
          .header("cache-control", "public, max-age=31536000, immutable")
          .header("content-security-policy", "default-src 'none'; sandbox")
          // Mail programs on the web show the logo in an email.
          .header("cross-origin-resource-policy", "cross-origin")
          .send(rows[0].content)
      );
    },
  );

  app.get(
    "/api/public/users/:username",
    { schema: { params: T.Object({ username: T.String() }), response: { 200: PublicProfile } } },
    async (req) => {
      const { rows } = await db.query(
        `SELECT u.id, 'user' AS kind, u.username AS slug, u.name, ${imagePath("u.image_id")} AS image, u.bio AS description, ${summaries("'/' || u.username || '/'")}
         FROM users u LEFT JOIN event_types e ON e.user_id = u.id AND NOT e.hidden
        WHERE u.username = $1 AND u.disabled_at IS NULL GROUP BY u.id`,
        [req.params.username],
      );
      if (!rows[0]) throw notFound("Page");
      return withSettings({ ...rows[0], outOfOffice: await outOfOffice(db, rows[0].id) });
    },
  );

  app.get(
    "/api/public/teams/:slug",
    { schema: { params: T.Object({ slug: T.String() }), response: { 200: PublicProfile } } },
    async (req) => {
      const { rows } = await db.query(
        `SELECT 'team' AS kind, t.slug, t.name, NULL AS image, t.description, ${summaries("'/team/' || t.slug || '/'")}
         FROM teams t LEFT JOIN event_types e ON e.team_id = t.id AND NOT e.hidden
        WHERE t.slug = $1 GROUP BY t.id`,
        [req.params.slug],
      );
      if (!rows[0]) throw notFound("Page");
      return withSettings({ ...rows[0], outOfOffice: null });
    },
  );

  const publicEvent = `
    SELECT e.id, e.title, e.description, e.duration_minutes AS "durationMinutes", e.duration_options AS "durationOptions",
           e.location->>'kind' AS "locationKind",
           CASE WHEN e.location->>'kind' = 'in_person' THEN e.location->>'address' END AS "locationAddress", e.requires_confirmation AS "requiresConfirmation",
           e.seats_per_slot AS "seatsPerSlot", e.recurrence, e.locked_timezone AS "lockedTimezone",
           e.success_redirect_url AS "successRedirectUrl", e.questions, e.color, e.user_id AS "ownerUserId",
           CASE WHEN e.team_id IS NULL
                THEN json_build_object('kind', 'user', 'slug', ou.username, 'name', ou.name, 'image', ${imagePath("ou.image_id")})
                ELSE json_build_object('kind', 'team', 'slug', t.slug, 'name', t.name, 'image', NULL) END AS owner,
           CASE WHEN e.team_id IS NULL THEN json_build_array(json_build_object('name', ou.name, 'image', ${imagePath("ou.image_id")}))
                ELSE COALESCE((SELECT json_agg(json_build_object('name', u.name, 'image', ${imagePath("u.image_id")}) ORDER BY u.name)
                                 FROM event_type_hosts h JOIN users u ON u.id = h.user_id
                                WHERE h.event_type_id = e.id), '[]') END AS hosts
      FROM event_types e LEFT JOIN users ou ON ou.id = e.user_id LEFT JOIN teams t ON t.id = e.team_id`;

  async function eventResponse(
    row: ({ ownerUserId: string | null } & Record<string, unknown>) | undefined,
  ): Promise<PublicEventTypeT> {
    if (!row) throw notFound("Event");
    const { ownerUserId, ...rest } = row;
    return (await withSettings({
      ...rest,
      outOfOffice: ownerUserId ? await outOfOffice(db, ownerUserId) : null,
    })) as unknown as PublicEventTypeT;
  }

  app.get(
    "/api/public/users/:username/:eventSlug",
    {
      schema: {
        params: T.Object({ username: T.String(), eventSlug: T.String() }),
        response: { 200: PublicEventType },
      },
    },
    async (req) => {
      const { rows } = await db.query(
        `${publicEvent} WHERE ou.username = $1 AND e.slug = $2 AND ou.disabled_at IS NULL`,
        [req.params.username, req.params.eventSlug],
      );
      return eventResponse(rows[0]);
    },
  );

  app.get(
    "/api/public/teams/:teamSlug/:eventSlug",
    {
      schema: {
        params: T.Object({ teamSlug: T.String(), eventSlug: T.String() }),
        response: { 200: PublicEventType },
      },
    },
    async (req) => {
      const { rows } = await db.query(`${publicEvent} WHERE t.slug = $1 AND e.slug = $2`, [
        req.params.teamSlug,
        req.params.eventSlug,
      ]);
      return eventResponse(rows[0]);
    },
  );

  app.get(
    "/api/public/slots",
    {
      schema: { querystring: SlotsQuery, response: { 200: SlotsResponse } },
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (req) => {
      const slots = await bookings.slots(
        req.query.eventTypeId,
        { start: Date.parse(req.query.start), end: Date.parse(req.query.end) },
        { durationMinutes: req.query.durationMinutes },
      );
      return {
        slots: slots.map((s) => ({
          start: new Date(s.start).toISOString(),
          ...(s.seatsLeft !== undefined ? { seatsLeft: s.seatsLeft } : {}),
        })),
      };
    },
  );

  app.post(
    "/api/public/bookings",
    {
      schema: { body: BookingRequest, response: { 201: BookingCreated } },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => reply.code(201).send(await bookings.book(req.body)),
  );

  app.get(
    "/api/public/bookings/:uid",
    {
      schema: {
        params: T.Object({ uid: T.String() }),
        querystring: T.Object({ token: T.String() }),
        response: { 200: PublicBooking },
      },
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (req) => {
      const access = await bookings.verifyToken(req.params.uid, req.query.token);
      if (!access) throw notFound("Booking");
      const { rows } = await db.query(
        `SELECT b.uid, b.title, b.start_at AS "startAt", b.end_at AS "endAt", b.status, b.location, b.seats_total AS "seatsTotal",
                b.event_type_id AS "eventTypeId",
                CASE WHEN e.id IS NULL THEN NULL
                     WHEN e.team_id IS NULL THEN public_path('/' || ou.username || '/' || e.slug)
                     ELSE public_path('/team/' || t.slug || '/' || e.slug) END AS "bookingPath",
                CASE WHEN e.id IS NULL THEN NULL
                     WHEN e.team_id IS NULL THEN public_path('/' || ou.username)
                     ELSE public_path('/team/' || t.slug) END AS "ownerPath",
                (b.start_at - make_interval(mins => COALESCE(e.minimum_cancel_notice_minutes, 0))) > now() AS "canChange",
                json_build_object('name', a.name, 'email', a.email, 'timezone', a.timezone, 'cancelled', a.cancelled_at IS NOT NULL,
                                  'added', a.added_by IS NOT NULL) AS attendee,
                CASE WHEN a.added_by IS NULL THEN NULL
                     ELSE COALESCE((SELECT name FROM users WHERE id = a.added_by_user_id),
                                   (SELECT name FROM booking_attendees WHERE id = a.added_by_attendee_id)) END AS "addedByName",
                CASE WHEN a.added_by IS NULL THEN
                  (SELECT COALESCE(json_agg(json_build_object('id', x.id, 'name', x.name, 'email', x.email, 'addedBy', x.added_by,
                                                              'removable', x.added_by = 'attendee' AND x.added_by_attendee_id = a.id)
                                            ORDER BY x.created_at), '[]')
                     FROM booking_attendees x WHERE x.booking_id = b.id AND x.added_by IS NOT NULL AND x.cancelled_at IS NULL)
                ELSE '[]' END AS "addedAttendees",
                (a.added_by IS NULL AND a.cancelled_at IS NULL AND b.status IN ('pending', 'accepted') AND b.start_at > now()
                 AND b.seats_total IS NULL AND COALESCE(e.guests_can_add_attendees, false)) AS "canAddAttendees",
                CASE WHEN COALESCE(e.seats_show_attendees, false) THEN
                  (SELECT COALESCE(json_agg(json_build_object('name', o.name) ORDER BY o.created_at), '[]')
                     FROM booking_attendees o WHERE o.booking_id = b.id AND o.id <> a.id AND o.cancelled_at IS NULL)
                ELSE '[]' END AS "otherAttendees",
                (SELECT COALESCE(json_agg(json_build_object('name', u.name, 'image', ${imagePath("u.image_id")}) ORDER BY h.is_organizer DESC, u.name), '[]')
                   FROM booking_hosts h JOIN users u ON u.id = h.user_id WHERE h.booking_id = b.id) AS hosts,
                CASE WHEN a.recurrence_id IS NULL THEN '[]' ELSE
                  (SELECT json_agg(json_build_object('uid', s.uid, 'startAt', s.start_at, 'status', CASE WHEN sa.cancelled_at IS NOT NULL THEN 'cancelled' ELSE s.status END) ORDER BY s.start_at)
                     FROM bookings s JOIN booking_attendees sa ON sa.booking_id = s.id AND sa.email = a.email
                    WHERE sa.recurrence_id = a.recurrence_id) END AS series
           FROM bookings b
           JOIN booking_attendees a ON a.id = $2
           LEFT JOIN event_types e ON e.id = b.event_type_id
           LEFT JOIN users ou ON ou.id = e.user_id
           LEFT JOIN teams t ON t.id = e.team_id
          WHERE b.id = $1`,
        [access.bookingId, access.attendeeId],
      );
      const b = rows[0];
      if (!b) throw notFound("Booking");
      return {
        ...b,
        location: guestLocation(b.location, b.status, b.attendee.cancelled),
        ...(await organisationBrand(db, config)),
      };
    },
  );

  app.get(
    "/api/public/bookings/:uid/ics",
    {
      schema: {
        params: T.Object({ uid: T.String() }),
        querystring: T.Object({ token: T.String() }),
      },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const access = await bookings.verifyToken(req.params.uid, req.query.token);
      const details = access ? await loadBookingDetails(db, access.bookingId) : undefined;
      if (!access || !details) throw notFound("Booking");
      const me = details.attendees.filter((a) => a.id === access.attendeeId);
      // A person who left or was removed keeps a read only link, not the meeting's location.
      const left = !me[0] || me[0].cancelledAt !== null;
      return reply
        .type("text/calendar; charset=utf-8")
        .header("content-disposition", `attachment; filename="${details.uid}.ics"`)
        .send(
          bookingIcs(
            { ...details, location: guestLocation(details.location, details.status, left) },
            {
              method: left ? "CANCEL" : "PUBLISH",
              instanceName: config.instanceName,
              publicUrl: config.publicUrl,
              attendees: me,
              withoutHosts: true,
            },
          ),
        );
    },
  );

  app.post(
    "/api/public/bookings/:uid/cancel",
    {
      schema: {
        params: T.Object({ uid: T.String() }),
        body: T.Object(
          {
            token: T.String(),
            reason: T.Optional(T.String({ maxLength: 1000 })),
            series: T.Optional(T.Boolean()),
          },
          { additionalProperties: false },
        ),
      },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      await bookings.cancelAsAttendee(req.params.uid, req.body.token, req.body.reason, {
        series: req.body.series,
      });
      return reply.code(204).send();
    },
  );

  app.post(
    "/api/public/bookings/:uid/attendees",
    {
      schema: { params: T.Object({ uid: T.String() }), body: PublicAddAttendee },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const { token, ...person } = req.body;
      await bookings.addAttendeeAsGuest(req.params.uid, token, person);
      return reply.code(204).send();
    },
  );

  // Without attendeeId the token's own attendee leaves; the guest who booked removes people they added.
  app.delete(
    "/api/public/bookings/:uid/attendees",
    {
      schema: { params: T.Object({ uid: T.String() }), body: PublicRemoveAttendee },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      await bookings.removeAttendeeAsGuest(req.params.uid, req.body.token, req.body.attendeeId, {
        series: req.body.series,
      });
      return reply.code(204).send();
    },
  );
}
