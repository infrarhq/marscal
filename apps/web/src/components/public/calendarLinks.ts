import type { PublicBooking } from "@marscal/contracts";
import { DateTime } from "luxon";

function details(b: PublicBooking, manageUrl: string): { text: string; location: string } {
  const location = b.location.value;
  const lines = [b.hosts.map((h) => h.name).join(", "), location, manageUrl].filter(Boolean);
  return { text: lines.join("\n"), location };
}

/** Google Calendar "create event" template link. */
export function googleCalendarUrl(b: PublicBooking, manageUrl: string): string {
  const fmt = (iso: string) => DateTime.fromISO(iso).toUTC().toFormat("yyyyLLdd'T'HHmmss'Z'");
  const { text, location } = details(b, manageUrl);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: b.title,
    dates: `${fmt(b.startAt)}/${fmt(b.endAt)}`,
    details: text,
    location,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** Outlook on the web compose link (works for personal and work accounts). */
export function outlookCalendarUrl(b: PublicBooking, manageUrl: string): string {
  const iso = (v: string) => DateTime.fromISO(v).toUTC().toISO({ suppressMilliseconds: true }) ?? v;
  const { text, location } = details(b, manageUrl);
  const params = new URLSearchParams({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: b.title,
    startdt: iso(b.startAt),
    enddt: iso(b.endAt),
    body: text,
    location,
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params}`;
}
