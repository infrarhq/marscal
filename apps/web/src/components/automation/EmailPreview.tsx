import type { Booking, EventType, Me, WorkflowAction } from "@marscal/contracts";
import { DateTime } from "luxon";
import type { ReactNode } from "react";
import { type TFunction, useT } from "../../i18n";
import { useMe } from "../../session";
import { Wordmark } from "../ui";

/** Values for the workflow variables, from a real booking or a clearly labelled sample. */
export type PreviewVars = Record<string, string>;

/**
 * Mirrors the API's start time format, which always uses the 24 hour clock:
 * "Friday 25 October 2026, 10:00 → 10:30 (Europe/Rome)".
 */
function formatWhen(startIso: string, endIso: string, zone: string): string {
  const s = DateTime.fromISO(startIso, { zone });
  const e = DateTime.fromISO(endIso, { zone });
  const time = "HH:mm";
  return `${s.toFormat("cccc d LLLL yyyy")}, ${s.toFormat(time)} → ${e.toFormat(time)} (${zone})`;
}

/**
 * Builds the variables the way the API fills them for one recipient, so the
 * preview reads like the email that will be sent.
 */
export function previewVars({
  t,
  me,
  action,
  emailTo,
  booking,
  eventType,
}: {
  t: TFunction;
  me: Me;
  action: WorkflowAction;
  emailTo: string;
  booking: Booking | null;
  eventType: EventType | undefined;
}): { vars: PreviewVars; to: string } {
  const origin = window.location.origin;
  if (booking) {
    const attendees = booking.attendees.filter((a) => !a.cancelled);
    const first = attendees[0];
    const organizer = booking.hosts.find((h) => h.isOrganizer) ?? booking.hosts[0];
    const zone = action === "email_attendees" ? (first?.timezone ?? me.timezone) : me.timezone;
    const to =
      action === "email_attendees"
        ? (first?.email ?? "")
        : action === "email_hosts"
          ? (organizer?.user.email ?? me.email)
          : emailTo;
    return {
      to,
      vars: {
        attendee_name: attendees.map((a) => a.name).join(", "),
        attendee_email: attendees.map((a) => a.email).join(", "),
        host_name: organizer?.user.name ?? me.name,
        event_title: booking.eventTypeTitle ?? booking.title,
        start_time: formatWhen(booking.startAt, booking.endAt, zone),
        end_time: booking.endAt,
        timezone: zone,
        location: booking.location.value,
        manage_url:
          action === "email_attendees"
            ? `${origin}/booking/${booking.uid}?token=…`
            : `${origin}/app/bookings`,
        notes:
          attendees
            .map((a) => a.notes)
            .filter(Boolean)
            .join("\n") || "",
      },
    };
  }
  const start = DateTime.now()
    .setZone(me.timezone)
    .plus({ days: 1 })
    .set({ hour: 10, minute: 0, second: 0, millisecond: 0 });
  const end = start.plus({ minutes: eventType?.durationMinutes ?? 30 });
  const guest = t("workflows.preview.sampleGuest");
  const guestEmail = "guest@example.com";
  return {
    to: action === "email_attendees" ? guestEmail : action === "email_hosts" ? me.email : emailTo,
    vars: {
      attendee_name: guest,
      attendee_email: guestEmail,
      host_name: me.name,
      event_title: eventType?.title ?? t("workflows.preview.sampleEvent"),
      start_time: formatWhen(start.toISO() ?? "", end.toISO() ?? "", me.timezone),
      end_time: end.toUTC().toISO() ?? "",
      timezone: me.timezone,
      location: t("workflows.preview.sampleLocation"),
      manage_url: action === "email_attendees" ? `${origin}/booking/…` : `${origin}/app/bookings`,
      notes: t("workflows.preview.sampleNotes"),
    },
  };
}

const isUrl = (v: string) => /^https?:\/\//.test(v);

/** Replaces {variables} with their values, marked so the reader sees what was filled in. */
function fill(text: string, vars: PreviewVars, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    const name = m[1] ?? "";
    const at = m.index ?? 0;
    if (!(name in vars)) continue;
    if (at > last) out.push(text.slice(last, at));
    const value = vars[name] ?? "";
    out.push(
      <mark
        key={`${keyPrefix}-${i++}`}
        className={`wf-var${isUrl(value) ? " is-link" : ""}${value ? "" : " is-empty"}`}
        title={`{${name}}`}
      >
        {value || `{${name}}`}
      </mark>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The workflow email as the recipient will see it, in the shape of the Marscal email layout. */
export function EmailPreview({
  subject,
  body,
  vars,
  to,
}: {
  subject: string;
  body: string;
  vars: PreviewVars;
  to: string;
}) {
  const t = useT();
  const me = useMe();
  const paragraphs = body
    .trim()
    .split(/\n\s*\n/)
    .filter((p) => p.trim());
  return (
    <div className="wf-preview">
      <div className="wf-mail">
        <div className="wf-mail-bar" aria-hidden="true" />
        <div className="wf-mail-head">
          {me.organisationLogo ? (
            <img className="wf-mail-logo" src={me.organisationLogo} alt={me.organisationName} />
          ) : (
            <Wordmark size={18} />
          )}
          <span className="wf-mail-to truncate" title={to}>
            {to ? t("workflows.preview.to", { email: to }) : t("workflows.preview.noRecipient")}
          </span>
        </div>
        <div className="wf-mail-body">
          <h3 className="wf-mail-subject">
            {subject.trim() ? (
              fill(subject, vars, "s")
            ) : (
              <span className="muted">{t("workflows.preview.noSubject")}</span>
            )}
          </h3>
          {paragraphs.length === 0 ? (
            <p className="muted">{t("workflows.preview.noBody")}</p>
          ) : (
            paragraphs.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs are positional
              <p key={i}>{fill(p.trim(), vars, `p${i}`)}</p>
            ))
          )}
        </div>
        <div className="wf-mail-foot">
          {me.organisationLogo && me.organisationName
            ? t("workflows.preview.footerOrganisation", { name: me.organisationName })
            : t("workflows.preview.footer")}
        </div>
      </div>
    </div>
  );
}
