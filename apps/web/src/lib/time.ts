import { DateTime, Info } from "luxon";
import type { TFunction } from "../i18n";

export const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function timeZones(): string[] {
  const zones =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

/** "Europe/Rome (GMT+2)" style label, for zone pickers. */
export function zoneLabel(zone: string): string {
  const offset = DateTime.now().setZone(zone).toFormat("ZZ");
  return `${zone.replaceAll("_", " ")} (GMT${offset})`;
}

/** "09:00" <-> minutes from midnight. 1440 renders as "24:00". */
export function minutesToHHMM(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function hhmmToMinutes(v: string): number {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Time of day honouring the user's 12/24 hour preference. */
export function timeFormat(hour12: boolean): string {
  return hour12 ? "h:mm a" : "HH:mm";
}

export function formatDuration(t: TFunction, minutes: number): string {
  if (minutes < 60) return t("time.minutes", { count: minutes });
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? t("time.hoursMinutes", { h, m }) : t("time.hours", { count: h });
}

/** Weekday names, Monday first. */
export function weekdays(format: "long" | "short" = "long"): string[] {
  return Info.weekdays(format);
}
