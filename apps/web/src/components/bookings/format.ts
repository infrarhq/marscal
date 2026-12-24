import type { Booking, Responses } from "@marscal/contracts";
import type { TFunction } from "../../i18n";
import { plural } from "../../i18n";
import type { IconName } from "../icons";
import type { Tone } from "../ui";

/** The API marks the old half of a guest reschedule with this reason. */
export const RESCHEDULED_REASON = "Rescheduled";

/** Join opens this long before the start (and stays during the meeting). */
export const JOIN_WINDOW_MS = 15 * 60 * 1000;

export type { Tone };

export function isRescheduled(b: Booking): boolean {
  return b.status === "cancelled" && b.cancellationReason === RESCHEDULED_REASON;
}

/**
 * Status label and tone, including who closed the booking. Cancellation is
 * not an error: every Cancelled is neutral, Rejected stays danger and a guest
 * reschedule is info.
 */
export function statusBadge(t: TFunction, b: Booking): { label: string; tone: Tone } {
  if (isRescheduled(b)) return { label: t("bookings.status.rescheduled"), tone: "info" };
  switch (b.status) {
    case "pending":
      return { label: t("bookings.status.pending"), tone: "warning" };
    case "accepted":
      return { label: t("bookings.status.accepted"), tone: "success" };
    case "rejected":
      return { label: t("bookings.status.rejected"), tone: "danger" };
    case "cancelled":
      if (b.cancelledBy === "host")
        return { label: t("bookings.status.cancelledByHost"), tone: "neutral" };
      if (b.cancelledBy === "attendee")
        return { label: t("bookings.status.cancelledByGuest"), tone: "neutral" };
      return { label: t("bookings.status.cancelled"), tone: "neutral" };
  }
}

export function isOpen(b: Booking): boolean {
  return b.status === "pending" || b.status === "accepted";
}

/** Confirmed and happening right now. */
export function isLive(b: Booking, now: number): boolean {
  return b.status === "accepted" && Date.parse(b.startAt) <= now && Date.parse(b.endAt) > now;
}

/** URL a host can open to join the meeting, for video and link locations. */
export function joinUrl(b: Booking): string | null {
  if (!isOpen(b)) return null;
  if (!["video", "link", "google_meet", "microsoft_teams"].includes(b.location.kind)) return null;
  return /^https?:\/\//i.test(b.location.value) ? b.location.value : null;
}

/** The join link when the meeting starts within 15 minutes or is in progress. */
export function joinNow(b: Booking, now: number): string | null {
  const url = joinUrl(b);
  if (!url || b.status !== "accepted") return null;
  const start = Date.parse(b.startAt);
  return start - now <= JOIN_WINDOW_MS && Date.parse(b.endAt) > now ? url : null;
}

export function locationLabel(t: TFunction, kind: string): string {
  switch (kind) {
    case "google_meet":
      return "Google Meet";
    case "microsoft_teams":
      return "Microsoft Teams";
    case "video":
      return t("bookings.location.video");
    case "link":
      return t("bookings.location.link");
    case "in_person":
      return t("bookings.location.inPerson");
    case "phone":
      return t("bookings.location.phone");
    default:
      return kind;
  }
}

export function locationIcon(kind: string): IconName {
  switch (kind) {
    case "video":
    case "google_meet":
    case "microsoft_teams":
      return "video";
    case "link":
      return "link";
    case "phone":
      return "phone";
    default:
      return "pin";
  }
}

const PROVIDERS: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/i, "Google Meet"],
  [/(^|\.)teams\.(microsoft|live)\.com$/i, "Microsoft Teams"],
  [/(^|\.)zoom\.us$/i, "Zoom"],
  [/(^|\.)jit\.si$/i, "Jitsi Meet"],
  [/(^|\.)whereby\.com$/i, "Whereby"],
  [/(^|\.)webex\.com$/i, "Webex"],
];

/** A short name for where the meeting happens: provider, address or kind. */
export function locationName(t: TFunction, b: Booking): string {
  const { kind, value } = b.location;
  if (kind === "in_person" && value.trim()) return value.trim();
  if ((kind === "video" || kind === "link") && /^https?:\/\//i.test(value)) {
    try {
      const host = new URL(value).hostname;
      const known = PROVIDERS.find(([re]) => re.test(host));
      if (known) return known[1];
    } catch {
      // Not a URL after all: fall back to the kind.
    }
  }
  return locationLabel(t, kind);
}

/** Upper cases the first letter, for text that starts a label. */
export function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

export function activeAttendees(b: Booking) {
  return b.attendees.filter((a) => !a.cancelled);
}

/** "Marco Bianchi and Tom Harris", or "8 guests" for a crowd. */
export function guestList(t: TFunction, names: string[]): string {
  if (names.length > 3) return plural(t, "bookings.guestCount", names.length);
  try {
    return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

export function durationMinutes(b: Booking): number {
  return Math.max(0, Math.round((Date.parse(b.endAt) - Date.parse(b.startAt)) / 60000));
}

function formatAnswer(t: TFunction, value: Responses[string]): string {
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? t("bookings.yes") : t("bookings.no");
  return String(value);
}

/** Pairs an attendee's answers with the question labels, in question order. */
export function answers(
  t: TFunction,
  b: Booking,
  responses: Responses,
): { key: string; label: string; value: string }[] {
  const out: { key: string; label: string; value: string }[] = [];
  const seen = new Set<string>();
  for (const q of b.questions) {
    seen.add(q.id);
    const v = responses[q.id];
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    out.push({ key: q.id, label: q.label, value: formatAnswer(t, v) });
  }
  for (const [key, v] of Object.entries(responses)) {
    if (seen.has(key) || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    out.push({
      key,
      label: key === "phone" ? t("bookings.phone") : key,
      value: formatAnswer(t, v),
    });
  }
  return out;
}
