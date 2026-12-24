import ical, {
  foldLines,
  ICalAttendeeRole,
  type ICalAttendeeScheduleAgent,
  ICalAttendeeStatus,
  ICalCalendarMethod,
  ICalEventStatus,
} from "ical-generator";
import type { AttendeeDetails, BookingDetails } from "./booking-details.js";

export interface IcsOptions {
  method: "REQUEST" | "CANCEL" | "PUBLISH";
  instanceName: string;
  publicUrl: string;
  /** Limits the attendee list, e.g. to one seat of a group event. */
  attendees?: AttendeeDetails[];
  description?: string;
  /** Leaves out the hosts, whose addresses the booking page does not show. */
  withoutHosts?: boolean;
}

/**
 * iCalendar (RFC 5545 + iTIP) for a booking. The UID survives reschedules and
 * SEQUENCE increases on every change, so clients update the same event.
 */
export function bookingIcs(b: BookingDetails, opts: IcsOptions): string {
  return render(b, opts, false);
}

/**
 * The booking as a CalDAV calendar object resource for the host's own
 * calendar. RFC 4791 §4.1 forbids METHOD in stored objects, and
 * SCHEDULE-AGENT=CLIENT (RFC 6638 §7.1) stops the server from sending its own
 * invitations: Marscal already emails the guests.
 */
export function calendarObjectIcs(b: BookingDetails, opts: Omit<IcsOptions, "method">): string {
  const ics = render(b, { ...opts, method: "PUBLISH" }, true);
  // ical-generator has no SCHEDULE-AGENT for the organizer: add it to the unfolded line.
  return foldLines(
    ics
      .replace(/\r\n[ \t]/g, "")
      .replace(/^ORGANIZER([;:])/m, (_, sep: string) =>
        sep === ";" ? "ORGANIZER;SCHEDULE-AGENT=CLIENT;" : "ORGANIZER;SCHEDULE-AGENT=CLIENT:",
      ),
  );
}

function render(b: BookingDetails, opts: IcsOptions, stored: boolean): string {
  const cal = ical({ name: opts.instanceName, prodId: { company: "marscal", product: "marscal" } });
  if (!stored) cal.method(ICalCalendarMethod[opts.method]);
  // The enum is exported as a type only.
  const scheduleAgent = stored ? ("CLIENT" as ICalAttendeeScheduleAgent) : undefined;
  const organizer = b.hosts.find((h) => h.isOrganizer) ?? b.hosts[0];
  const attendees = (opts.attendees ?? b.attendees).filter(
    (a) => !a.cancelledAt || opts.method === "CANCEL",
  );
  const cancelled = opts.method === "CANCEL" || b.status === "cancelled" || b.status === "rejected";
  const online = ["video", "link", "google_meet", "microsoft_teams"].includes(b.location.kind);
  cal.createEvent({
    id: b.icalUid,
    sequence: b.icalSequence,
    start: b.startAt,
    end: b.endAt,
    stamp: new Date(),
    summary: b.title,
    description: opts.description ?? null,
    location: b.location.value,
    url: online && b.location.value ? b.location.value : null,
    status: cancelled
      ? ICalEventStatus.CANCELLED
      : b.status === "pending"
        ? ICalEventStatus.TENTATIVE
        : ICalEventStatus.CONFIRMED,
    organizer:
      organizer && !opts.withoutHosts
        ? { name: organizer.name, email: organizer.email }
        : undefined,
    attendees: [
      ...b.hosts
        .filter((h) => h.id !== organizer?.id && !opts.withoutHosts)
        .map((h) => ({
          name: h.name,
          email: h.email,
          role: ICalAttendeeRole.REQ,
          status: ICalAttendeeStatus.ACCEPTED,
          scheduleAgent,
        })),
      ...attendees.map((a) => ({
        name: a.name,
        email: a.email,
        role: ICalAttendeeRole.REQ,
        rsvp: false,
        status: ICalAttendeeStatus.ACCEPTED,
        scheduleAgent,
      })),
    ],
  });
  return cal.toString();
}
