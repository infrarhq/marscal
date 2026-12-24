import type { Queryable } from "../db/pool.js";

export interface PersonDetails {
  id: string;
  name: string;
  email: string;
  timezone: string;
}

export interface HostDetails extends PersonDetails {
  isOrganizer: boolean;
  timeFormat: 12 | 24;
  hasDestinationCalendar: boolean;
}

export interface AttendeeDetails extends PersonDetails {
  notes: string;
  responses: Record<string, unknown>;
  cancelledAt: Date | null;
  /** Added after booking by a host or the guest: invited, but cannot change the booking. */
  addedBy: "host" | "attendee" | null;
  /** Name of whoever added them. */
  addedByName: string | null;
}

export interface Question {
  id: string;
  type: string;
  label: string;
  required?: boolean;
  options?: string[];
}

/** Everything side effects need to describe a booking: emails, invites, webhooks. */
export interface BookingDetails {
  id: string;
  uid: string;
  managePath?: string;
  icalUid: string;
  icalSequence: number;
  title: string;
  startAt: Date;
  endAt: Date;
  status: "pending" | "accepted" | "cancelled" | "rejected";
  location: { kind: string; value: string };
  cancellationReason: string | null;
  seatsTotal: number | null;
  recurrenceId: string | null;
  rescheduledFrom: string | null;
  eventType: {
    id: string;
    slug: string;
    title: string;
    teamId: string | null;
    userId: string | null;
    questions: Question[];
    bookingPath: string;
  } | null;
  hosts: HostDetails[];
  attendees: AttendeeDetails[];
}

export async function loadBookingDetails(
  q: Queryable,
  bookingId: string,
): Promise<BookingDetails | undefined> {
  const { rows } = await q.query(
    `SELECT public_path('/booking/' || b.uid) AS "managePath", b.id, b.uid, b.ical_uid AS "icalUid", b.ical_sequence AS "icalSequence", b.title,
            b.start_at AS "startAt", b.end_at AS "endAt", b.status, b.location,
            b.cancellation_reason AS "cancellationReason", b.seats_total AS "seatsTotal",
            b.recurrence_id AS "recurrenceId", b.rescheduled_from AS "rescheduledFrom",
            CASE WHEN e.id IS NULL THEN NULL ELSE json_build_object(
              'id', e.id, 'slug', e.slug, 'title', e.title, 'teamId', e.team_id, 'userId', e.user_id,
              'questions', e.questions,
              'bookingPath', CASE WHEN e.team_id IS NULL THEN public_path('/' || ou.username || '/' || e.slug)
                                  ELSE public_path('/team/' || t.slug || '/' || e.slug) END) END AS "eventType",
            (SELECT COALESCE(json_agg(json_build_object(
                'id', u.id, 'name', u.name, 'email', u.email, 'timezone', u.timezone,
                'timeFormat', u.time_format, 'isOrganizer', h.is_organizer,
                'hasDestinationCalendar', u.destination_calendar_id IS NOT NULL)
                ORDER BY h.is_organizer DESC, u.name), '[]')
               FROM booking_hosts h JOIN users u ON u.id = h.user_id WHERE h.booking_id = b.id) AS hosts,
            (SELECT COALESCE(json_agg(json_build_object(
                'id', a.id, 'name', a.name, 'email', a.email, 'timezone', a.timezone,
                'notes', a.notes, 'responses', a.responses, 'cancelledAt', a.cancelled_at,
                'addedBy', a.added_by, 'addedByName', COALESCE(au.name, aa.name))
                ORDER BY a.created_at), '[]')
               FROM booking_attendees a
               LEFT JOIN users au ON au.id = a.added_by_user_id
               LEFT JOIN booking_attendees aa ON aa.id = a.added_by_attendee_id
              WHERE a.booking_id = b.id) AS attendees
       FROM bookings b
       LEFT JOIN event_types e ON e.id = b.event_type_id
       LEFT JOIN users ou ON ou.id = e.user_id
       LEFT JOIN teams t ON t.id = e.team_id
      WHERE b.id = $1`,
    [bookingId],
  );
  const row = rows[0];
  if (!row) return undefined;
  return {
    ...row,
    attendees: row.attendees.map((a: AttendeeDetails & { cancelledAt: string | null }) => ({
      ...a,
      cancelledAt: a.cancelledAt ? new Date(a.cancelledAt) : null,
    })),
  };
}

export function activeAttendees(b: BookingDetails): AttendeeDetails[] {
  return b.attendees.filter((a) => !a.cancelledAt);
}
