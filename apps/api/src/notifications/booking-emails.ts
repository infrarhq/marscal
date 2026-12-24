/** Emails about a booking, for guests and hosts. */

import { DateTime } from "luxon";
import { manageToken } from "../lib/crypto.js";
import {
  type AttendeeDetails,
  activeAttendees,
  type BookingDetails,
  type PersonDetails,
} from "./booking-details.js";
import {
  type EmailAction,
  type EmailContext,
  type EmailTicket,
  type Figure,
  renderEmail,
  type TicketItem,
  type Tone,
} from "./email-layout.js";
import { type MessageKey, t } from "./i18n.js";
import { bookingIcs } from "./ics.js";
import type { MailMessage } from "./mailer.js";

export type BookingEventType =
  | "meeting_link_changed"
  | "created"
  | "rescheduled"
  | "confirmed"
  | "rejected"
  | "cancelled"
  | "seat_added"
  | "seat_cancelled"
  | "reschedule_requested"
  | "attendee_added"
  | "attendee_removed";

export function formatWhen(start: Date, end: Date, zone: string, timeFormat: 12 | 24 = 24): string {
  const s = DateTime.fromJSDate(start, { zone });
  const e = DateTime.fromJSDate(end, { zone });
  const time = timeFormat === 12 ? "h:mm a" : "HH:mm";
  return `${s.toFormat("cccc d LLLL yyyy")}, ${s.toFormat(time)} → ${e.toFormat(time)} (${zone})`;
}

export function manageUrl(ctx: EmailContext, b: BookingDetails, a: AttendeeDetails): string {
  return `${ctx.publicUrl}${b.managePath ?? `/booking/${b.uid}`}?token=${manageToken(ctx.secret, a.id)}`;
}

/** The attendee's own iCalendar file, served by the public API with the manage token. */
export function icsUrl(ctx: EmailContext, b: BookingDetails, a: AttendeeDetails): string {
  const token = encodeURIComponent(manageToken(ctx.secret, a.id));
  return `${ctx.publicUrl}/api/public/bookings/${encodeURIComponent(b.uid)}/ics?token=${token}`;
}

function responseRows(b: BookingDetails, a: AttendeeDetails): [string, string][] {
  const questions = b.eventType?.questions ?? [];
  const rows: [string, string][] = [];
  for (const q of questions) {
    const v = a.responses[q.id];
    if (v === undefined || v === null || v === "") continue;
    rows.push([q.label, Array.isArray(v) ? v.join(", ") : String(v)]);
  }
  return rows;
}

function detailRows(
  b: BookingDetails,
  viewer: PersonDetails & { timeFormat?: 12 | 24 },
  attendees: AttendeeDetails[],
): [string, string][] {
  const hosts = b.hosts.map((h) => h.name).join(", ");
  const guests = attendees.map((a) => a.name).join(", ");
  return [
    [t("label_what"), b.eventType?.title ?? b.title],
    [t("label_when"), formatWhen(b.startAt, b.endAt, viewer.timezone, viewer.timeFormat)],
    [t("label_who"), [hosts, guests].filter(Boolean).join(", ")],
    [t("label_where"), b.location.value],
  ];
}

const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

function formatDuration(start: Date, end: Date): string {
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function whenParts(b: BookingDetails, zone: string, timeFormat: 12 | 24 = 24): EmailTicket["when"] {
  const s = DateTime.fromJSDate(b.startAt, { zone });
  const e = DateTime.fromJSDate(b.endAt, { zone });
  const figure = (d: DateTime): Figure =>
    timeFormat === 12
      ? { time: d.toFormat("h:mm"), suffix: d.toFormat("a") }
      : { time: d.toFormat("HH:mm") };
  const sameDay = s.hasSame(e, "day");
  return {
    weekday: s.toFormat("ccc").replace(/\.$/, ""),
    day: s.toFormat("d"),
    month: s.toFormat("LLL").replace(/\.$/, ""),
    start: figure(s),
    end: figure(e),
    range: t("time_range", { start: "{start}", end: "{end}" }),
    date: capitalise(
      sameDay
        ? s.toFormat("cccc d LLLL yyyy")
        : `${s.toFormat("cccc d LLLL")} → ${e.toFormat("cccc d LLLL yyyy")}`,
    ),
    zone,
  };
}

/** Where the meeting happens, in words the reader can act on. */
function whereItem(
  b: BookingDetails,
  viewer: "attendee" | "host",
  names: { host: string; attendee: string },
  live: boolean,
): TicketItem | undefined {
  const { kind, value } = b.location;
  const label = t("label_where");
  const isUrl = /^https?:\/\//i.test(value);
  switch (kind) {
    case "google_meet":
    case "microsoft_teams":
    case "video":
    case "link":
      return {
        label,
        value:
          kind === "google_meet"
            ? "Google Meet"
            : kind === "microsoft_teams"
              ? "Microsoft Teams"
              : t(kind === "video" ? "location_video" : "location_link"),
        detail: value ? value.replace(/^https?:\/\//i, "") : undefined,
        mono: true,
        link: live && isUrl ? { label: t("action_join"), url: value } : undefined,
      };
    case "in_person":
      return { label, value: t("location_in_person"), detail: value || undefined };
    case "phone":
      return {
        label,
        value:
          viewer === "attendee" && names.host
            ? t("location_phone_attendee", { host: names.host })
            : viewer === "host" && names.attendee
              ? t("location_phone_host", { attendee: names.attendee })
              : t("location_phone"),
        detail: value || undefined,
      };
    default:
      return value
        ? {
            label,
            value,
            link: live && isUrl ? { label: t("action_join"), url: value } : undefined,
          }
        : undefined;
  }
}

type StatusKey = "confirmed" | "pending" | "cancelled" | "declined" | "new_time";
const STATUS_TONE: Record<StatusKey, Tone> = {
  confirmed: "success",
  pending: "warning",
  cancelled: "neutral",
  declined: "neutral",
  new_time: "warning",
};
const STATUS_OF: Record<BookingDetails["status"], StatusKey> = {
  accepted: "confirmed",
  pending: "pending",
  cancelled: "cancelled",
  rejected: "declined",
};

const hostOf = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/**
 * Builds every email a booking event sends. Attendees get their private manage
 * link; hosts get the attendee's answers and a link to the dashboard.
 */
export function bookingEmails(
  ctx: EmailContext,
  event: {
    type: BookingEventType;
    attendeeId?: string;
    reason?: string;
    by?: "attendee" | "host" | "system" | "self";
  },
  b: BookingDetails,
): MailMessage[] {
  const out: MailMessage[] = [];
  const one = event.attendeeId ? b.attendees.find((a) => a.id === event.attendeeId) : undefined;
  // The outbox renders the booking as it is when the job runs. If it was cancelled or
  // declined in the meantime, that event sends its own email; announcing the meeting
  // as booked, confirmed or moved would be untrue.
  const announces =
    event.type === "created" ||
    event.type === "confirmed" ||
    event.type === "rescheduled" ||
    event.type === "seat_added" ||
    event.type === "attendee_added";
  if (announces && (b.status === "cancelled" || b.status === "rejected")) return out;
  if ((event.type === "seat_added" || event.type === "attendee_added") && one?.cancelledAt)
    return out;
  const attendees = activeAttendees(b);
  const subjectVars = { title: b.eventType?.title ?? b.title };
  const organizer = b.hosts.find((h) => h.isOrganizer) ?? b.hosts[0];
  const icsBase = { instanceName: ctx.instanceName, publicUrl: ctx.publicUrl };
  const dashboard = `${ctx.publicUrl}/app/bookings`;
  const bookingPage = b.eventType ? `${ctx.publicUrl}${b.eventType.bookingPath}` : undefined;
  const reasonRow = (): [string, string][] =>
    event.reason ? [[t("label_reason"), event.reason]] : [];
  const reasonItem = (): TicketItem[] =>
    event.reason ? [{ label: t("label_reason"), value: event.reason }] : [];

  const ticket = (
    viewer: PersonDetails & { timeFormat?: 12 | 24 },
    role: "attendee" | "host",
    status: StatusKey,
    people: { hosts: string; guests: string; with: string },
    extra: TicketItem[],
  ): EmailTicket => {
    const live = status === "confirmed" || status === "pending";
    const duration = formatDuration(b.startAt, b.endAt);
    // Joining is offered only once the time is confirmed, not while it waits for the host.
    const where = whereItem(
      b,
      role,
      { host: organizer?.name ?? "", attendee: people.guests },
      status === "confirmed" && !(event.type === "meeting_link_changed" && role === "attendee"),
    );
    const who: TicketItem | undefined =
      people.hosts || people.guests
        ? {
            label: t("label_who"),
            value: people.hosts || people.guests,
            detail: people.hosts ? people.guests || undefined : undefined,
          }
        : undefined;
    // The stored title repeats the names for calendars; the ticket lists them under Who.
    return {
      title: subjectVars.title,
      subtitle: people.with ? t("duration_with", { duration, names: people.with }) : duration,
      status: { label: t(`status_${status}` as MessageKey), tone: STATUS_TONE[status] },
      struck: !live,
      when: whenParts(b, viewer.timezone, viewer.timeFormat),
      items: [where, who, ...extra].filter((x): x is TicketItem => !!x),
    };
  };

  const sentences = (...parts: (string | undefined | false)[]) =>
    parts.filter(Boolean).join(" ") || undefined;

  const provider = { google_meet: "Google Meet", microsoft_teams: "Microsoft Teams" }[
    b.location.kind as string
  ];
  // The provider did not answer in time: nobody should look for a link that is not there.
  const linkIsLate = b.status === "accepted" && provider !== undefined && !b.location.value;

  const toAttendee = (
    a: AttendeeDetails,
    subject: MessageKey,
    heading: MessageKey,
    opts: {
      intro?: string;
      ics?: "REQUEST" | "CANCEL";
      action?: "manage" | "pick" | "rebook" | "join";
      status?: StatusKey;
    } = {},
  ) => {
    const status = opts.status ?? STATUS_OF[b.status];
    // Added people can view the booking and leave it, but not move, cancel or rebook it.
    const manage = {
      label: t(a.addedBy ? "action_view" : "action_manage"),
      url: manageUrl(ctx, b, a),
    };
    let action: EmailAction | undefined;
    const links: EmailAction[] = [];
    if (opts.action === "join") {
      action = { label: t("action_join"), url: b.location.value };
      links.push(manage);
    } else if (opts.action === "manage") {
      // A confirmed meeting leads with the calendar; a request leads with managing it.
      if (status === "confirmed") {
        action = { label: t("action_add_calendar"), url: icsUrl(ctx, b, a) };
        links.push(manage);
      } else action = manage;
    } else if (opts.action === "pick" && bookingPage && !a.addedBy)
      action = { label: t("action_pick_time"), url: bookingPage };
    else if (opts.action === "rebook" && bookingPage && !a.addedBy)
      action = { label: t("action_book_again"), url: bookingPage };
    const hostNames = b.hosts.map((h) => h.name).join(", ");
    const why = [
      t(a.addedBy ? "why_added" : "why_attendee", {
        title: subjectVars.title,
        page: hostOf(bookingPage ?? ctx.publicUrl),
      }),
      opts.action === "manage" || opts.action === "join" ? t("why_private") : "",
    ]
      .filter(Boolean)
      .join(" ");
    const { html, text } = renderEmail(ctx, {
      heading: t(heading, {
        host: organizer?.name ?? "",
        attendee: a.name,
        inviter: a.addedByName ?? organizer?.name ?? "",
      }),
      intro: sentences(opts.intro, linkIsLate && t("link_late_guest")),
      rows: [...detailRows(b, a, [a]), ...reasonRow()],
      ticket: ticket(
        a,
        "attendee",
        status,
        { hosts: hostNames, guests: t("you", { name: a.name }), with: hostNames },
        reasonItem(),
      ),
      action,
      links,
      aside: organizer?.email ? t("reply_to", { name: organizer.name }) : undefined,
      why,
      preheader: formatWhen(b.startAt, b.endAt, a.timezone),
    });
    out.push({
      to: a.email,
      replyTo: organizer?.email,
      subject: t(subject, subjectVars),
      html,
      text,
      ics: opts.ics
        ? {
            method: opts.ics,
            content: bookingIcs(b, { ...icsBase, method: opts.ics, attendees: [a] }),
          }
        : undefined,
    });
  };

  const toHosts = (
    subject: MessageKey,
    heading: MessageKey,
    opts: {
      attendee?: AttendeeDetails;
      intro?: (ics: boolean) => string | undefined;
      ics?: "REQUEST" | "CANCEL";
    } = {},
  ) => {
    const subjectAttendee =
      event.type === "meeting_link_changed" ? undefined : (opts.attendee ?? attendees[0]);
    for (const h of b.hosts) {
      if (event.type === "meeting_link_changed" && h.hasDestinationCalendar) continue;
      // Hosts whose calendar Marscal writes to do not need a second copy as an invite.
      const ics =
        opts.ics && !h.hasDestinationCalendar
          ? { method: opts.ics, content: bookingIcs(b, { ...icsBase, method: opts.ics }) }
          : undefined;
      const guestNames = attendees.map((a) => a.name).join(", ");
      const extra: TicketItem[] = [
        ...(subjectAttendee
          ? [{ label: t("label_email"), value: subjectAttendee.email, quiet: true }]
          : []),
        ...(subjectAttendee?.notes
          ? [{ label: t("label_notes"), value: subjectAttendee.notes, quiet: true }]
          : []),
        ...(subjectAttendee
          ? responseRows(b, subjectAttendee).map(([label, value]) => ({
              label,
              value,
              quiet: true,
            }))
          : []),
        ...reasonItem(),
      ];
      const { html, text } = renderEmail(ctx, {
        heading: t(heading, {
          attendee: subjectAttendee?.name ?? "",
          host: organizer?.name ?? "",
        }),
        intro: sentences(
          opts.intro?.(!!ics),
          linkIsLate && t("link_late_host", { provider: provider ?? "" }),
        ),
        rows: [
          ...detailRows(b, h, attendees),
          ...(subjectAttendee
            ? ([[t("label_email"), subjectAttendee.email]] as [string, string][])
            : []),
          ...(subjectAttendee?.notes
            ? ([[t("label_notes"), subjectAttendee.notes]] as [string, string][])
            : []),
          ...(subjectAttendee ? responseRows(b, subjectAttendee) : []),
          ...reasonRow(),
        ],
        ticket: ticket(
          h,
          "host",
          STATUS_OF[b.status],
          {
            hosts: b.hosts
              .map((x) => (x.id === h.id ? t("you", { name: x.name }) : x.name))
              .join(", "),
            guests: guestNames,
            with: guestNames,
          },
          extra,
        ),
        action: { label: t("action_open"), url: dashboard },
        aside: subjectAttendee ? t("reply_to", { name: subjectAttendee.name }) : undefined,
        why: t("why_host", { title: subjectVars.title, instance: ctx.instanceName }),
        preheader: formatWhen(b.startAt, b.endAt, h.timezone, h.timeFormat),
      });
      out.push({
        to: h.email,
        replyTo: subjectAttendee?.email,
        subject: t(subject, subjectVars),
        html,
        text,
        ics,
      });
    }
  };

  switch (event.type) {
    case "created": {
      // People added before this job ran get their own invitation instead.
      const bookers = attendees.filter((a) => !a.addedBy);
      if (b.status === "pending") {
        for (const a of bookers)
          toAttendee(a, "requested_subject", "requested_heading", {
            intro: t("requested_body", { host: organizer?.name ?? "" }),
            action: "manage",
          });
        toHosts("host_requested_subject", "host_requested_heading", {
          intro: () => t("host_requested_body"),
        });
      } else {
        for (const a of bookers)
          toAttendee(a, "booked_subject", "booked_heading", {
            intro: t("booked_body"),
            ics: "REQUEST",
            action: "manage",
          });
        toHosts("host_booked_subject", "host_booked_heading", { ics: "REQUEST" });
      }
      break;
    }
    case "seat_added":
      if (one)
        toAttendee(
          one,
          b.status === "pending" ? "requested_subject" : "booked_subject",
          b.status === "pending" ? "requested_heading" : "booked_heading",
          {
            intro:
              b.status === "pending"
                ? t("requested_body", { host: organizer?.name ?? "" })
                : t("booked_body"),
            ics: "REQUEST",
            action: "manage",
          },
        );
      toHosts("seat_subject", "seat_heading", { attendee: one, ics: "REQUEST" });
      break;
    case "seat_cancelled":
      if (one)
        toAttendee(one, "cancelled_subject", "cancelled_heading", {
          intro: t("cancelled_body_ics"),
          ics: "CANCEL",
          action: "rebook",
          status: "cancelled",
        });
      toHosts("cancelled_subject", one ? "seat_cancelled_heading" : "cancelled_heading", {
        attendee: one,
        intro: () => (one ? t("seat_cancelled_body") : undefined),
        ics: "REQUEST",
      });
      break;
    case "attendee_added":
      if (one)
        toAttendee(one, "added_subject", "added_heading", {
          intro:
            b.status === "pending"
              ? t("added_body_pending", { host: organizer?.name ?? "" })
              : t("added_body"),
          ics: "REQUEST",
          action: "manage",
        });
      toHosts("host_added_subject", "host_added_heading", {
        attendee: one,
        intro: () =>
          one?.addedByName ? t("host_added_body", { inviter: one.addedByName }) : undefined,
        ics: "REQUEST",
      });
      break;
    case "attendee_removed":
      if (one)
        toAttendee(
          one,
          "removed_subject",
          event.by === "self" ? "left_heading" : "removed_heading",
          {
            intro: t("cancelled_body_ics"),
            ics: "CANCEL",
            status: "cancelled",
          },
        );
      toHosts("host_removed_subject", "host_removed_heading", {
        attendee: one,
        intro: () => t("seat_cancelled_body"),
        ics: "REQUEST",
      });
      break;
    case "meeting_link_changed":
      if (b.status !== "accepted" || !b.location.value.startsWith("https://")) break;
      for (const a of attendees)
        toAttendee(a, "link_subject", "link_heading", {
          intro: t("link_body"),
          ics: "REQUEST",
          action: "join",
        });
      toHosts("link_subject", "link_heading", {
        intro: () => t("link_body"),
        ics: "REQUEST",
      });
      break;
    case "rescheduled":
      for (const a of attendees)
        toAttendee(a, "rescheduled_subject", "rescheduled_heading", {
          intro: t("rescheduled_body"),
          ics: "REQUEST",
          action: "manage",
        });
      toHosts("rescheduled_subject", "rescheduled_heading", { ics: "REQUEST" });
      break;
    case "confirmed":
      for (const a of attendees)
        toAttendee(a, "confirmed_subject", "confirmed_heading", {
          intro: t("confirmed_body", { host: organizer?.name ?? "" }),
          ics: "REQUEST",
          action: "manage",
        });
      break;
    case "rejected":
      for (const a of b.attendees.filter((x) => !(x.addedBy && x.cancelledAt)))
        toAttendee(a, "rejected_subject", "rejected_heading", {
          intro: t("rejected_body", { host: organizer?.name ?? "" }),
          action: "rebook",
          status: "declined",
        });
      break;
    case "cancelled": {
      // Who cancelled is only certain for the host, or for the one guest of a booking.
      const bookers = b.attendees.filter((a) => !a.addedBy);
      const guest = bookers.length === 1 ? bookers[0] : undefined;
      const byHost =
        event.by === "host" && organizer
          ? t("cancelled_body_host", { host: organizer.name })
          : undefined;
      const byGuest = event.by === "attendee" ? guest : undefined;
      // People who left or were removed before already received their own update.
      for (const a of b.attendees.filter(
        (x) => !x.cancelledAt || (b.status === "cancelled" && !x.addedBy),
      )) {
        toAttendee(a, "cancelled_subject", "cancelled_heading", {
          intro: sentences(
            byGuest ? t("cancelled_body_attendee") : byHost,
            t("cancelled_body_ics"),
          ),
          ics: "CANCEL",
          action: "rebook",
          status: "cancelled",
        });
      }
      toHosts("cancelled_subject", "cancelled_heading", {
        intro: (ics) =>
          sentences(
            byGuest ? t("cancelled_body_guest", { attendee: byGuest.name }) : byHost,
            ics && t("cancelled_body_ics"),
          ),
        ics: "CANCEL",
      });
      break;
    }
    case "reschedule_requested":
      // Only the guest who booked picks the new time; added people see the meeting go.
      for (const a of b.attendees.filter((x) => !(x.addedBy && x.cancelledAt)))
        if (a.addedBy)
          toAttendee(a, "cancelled_subject", "cancelled_heading", {
            intro: sentences(
              organizer && t("cancelled_body_host", { host: organizer.name }),
              t("cancelled_body_ics"),
            ),
            ics: "CANCEL",
            status: "cancelled",
          });
        else
          toAttendee(a, "reschedule_request_subject", "reschedule_request_heading", {
            intro: t("reschedule_request_body"),
            ics: "CANCEL",
            action: "pick",
            status: "new_time",
          });
      break;
  }
  return out;
}
