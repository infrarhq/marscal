import type { OutOfOffice, Schedule } from "@marscal/contracts";
import { DateTime, Info } from "luxon";
import type { TFunction } from "../../i18n";
import type { DayState, OverrideState, ScheduleForm } from "./scheduleForm";
import { type Range, rangesIssue, sortRanges } from "./time";

/** Upper cases the first letter, for text that starts a label. */
export function capFirst(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s;
}

/** Minutes covered by a list of ranges (overlaps are not merged; callers validate first). */
export function rangesMinutes(ranges: Range[]): number {
  return ranges.reduce((sum, r) => sum + Math.max(0, r.endMinute - r.startMinute), 0);
}

/** Total weekly minutes of the enabled, valid days. */
export function weekMinutes(days: DayState[]): number {
  return days.reduce(
    (sum, d) => sum + (d.enabled && !rangesIssue(d.ranges) ? rangesMinutes(d.ranges) : 0),
    0,
  );
}

/** "8", "9.5": hours with at most two decimals. */
export function formatHours(minutes: number): string {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(minutes / 60);
}

/** The ranges that apply on a date: its override, else the weekly hours of that weekday. */
export function rangesOn(form: Pick<ScheduleForm, "days" | "overrides">, date: DateTime): Range[] {
  const iso = date.toISODate();
  const override = form.overrides.find((o) => o.date === iso);
  if (override) return sortRanges(override.ranges);
  const day = form.days[date.weekday - 1];
  return day?.enabled ? sortRanges(day.ranges) : [];
}

export function overrideOn(overrides: OverrideState[], date: DateTime): OverrideState | undefined {
  const iso = date.toISODate();
  return overrides.find((o) => o.date === iso);
}

/**
 * "Mon to Fri", "Sat and Sun", "Mon, Wed and Fri": the weekdays with hours,
 * runs of three or more collapsed into a span. Empty when no day has hours.
 */
export function daysSummary(enabled: boolean[], t: TFunction): string {
  const names = Info.weekdays("short");
  const runs: [number, number][] = [];
  enabled.forEach((on, i) => {
    if (!on) return;
    const last = runs.at(-1);
    if (last && last[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  });
  const parts: string[] = [];
  for (const [a, b] of runs) {
    if (b - a >= 2)
      parts.push(t("availability.summary.span", { from: names[a] ?? "", to: names[b] ?? "" }));
    else for (let i = a; i <= b; i++) parts.push(names[i] ?? "");
  }
  if (parts.length === 0) return "";
  return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(parts);
}

/** The form-like view of a saved schedule, for summaries and the live status. */
export function scheduleDays(s: Schedule): Pick<ScheduleForm, "days" | "overrides"> {
  const days: DayState[] = Array.from({ length: 7 }, (_, i) => {
    const ranges = s.rules
      .filter((r) => r.weekday === i + 1)
      .map((r) => ({ startMinute: r.startMinute, endMinute: r.endMinute }));
    return { enabled: ranges.length > 0, ranges };
  });
  return {
    days,
    overrides: s.overrides.map((o) => ({
      date: o.date,
      ranges: o.ranges.map((r) => ({ startMinute: r.startMinute, endMinute: r.endMinute })),
    })),
  };
}

interface Interval {
  start: DateTime;
  end: DateTime;
}

/** Open windows of a schedule from yesterday to `days` ahead, merged and minus time away. */
function openWindows(
  form: Pick<ScheduleForm, "days" | "overrides">,
  zone: string,
  now: DateTime,
  away: Interval[],
  days = 15,
): Interval[] {
  const today = now.setZone(zone).startOf("day");
  const raw: Interval[] = [];
  for (let i = -1; i <= days; i++) {
    const date = today.plus({ days: i });
    for (const r of rangesOn(form, date)) {
      if (r.endMinute <= r.startMinute) continue;
      raw.push({
        start: date.plus({ minutes: r.startMinute }),
        end: date.plus({ minutes: r.endMinute }),
      });
    }
  }
  raw.sort((a, b) => a.start.toMillis() - b.start.toMillis());
  const merged: Interval[] = [];
  for (const w of raw) {
    const last = merged.at(-1);
    if (last && w.start <= last.end) {
      if (w.end > last.end) last.end = w.end;
    } else merged.push({ ...w });
  }
  // Subtract time away.
  let result = merged;
  for (const a of away) {
    const next: Interval[] = [];
    for (const w of result) {
      if (a.end <= w.start || a.start >= w.end) {
        next.push(w);
        continue;
      }
      if (a.start > w.start) next.push({ start: w.start, end: a.start });
      if (a.end < w.end) next.push({ start: a.end, end: w.end });
    }
    result = next;
  }
  return result;
}

export type LiveStatus =
  | { kind: "away"; entry: OutOfOffice; end: DateTime; allDay: boolean }
  | { kind: "open"; until: DateTime; zone: string }
  | { kind: "next"; at: DateTime; zone: string }
  | { kind: "closed"; zone: string }
  | { kind: "none" };

function isMidnight(d: DateTime): boolean {
  return d.hour === 0 && d.minute === 0 && d.second === 0;
}

/**
 * What a guest sees right now, from the default schedule and time away
 * (calendar events and existing bookings are not counted).
 */
export function liveStatus(
  schedules: Schedule[] | undefined,
  away: OutOfOffice[] | undefined,
  userZone: string,
  now = DateTime.now(),
): LiveStatus {
  const intervals = (away ?? []).map((o) => ({
    entry: o,
    start: DateTime.fromISO(o.start, { zone: userZone }),
    end: DateTime.fromISO(o.end, { zone: userZone }),
  }));
  const current = intervals.find((i) => i.start <= now && now < i.end);
  if (current) {
    return {
      kind: "away",
      entry: current.entry,
      end: current.end,
      allDay: isMidnight(current.start) && isMidnight(current.end),
    };
  }
  const schedule = schedules?.find((s) => s.isDefault) ?? schedules?.[0];
  if (!schedule) return { kind: "none" };
  const zone = schedule.timezone;
  const windows = openWindows(scheduleDays(schedule), zone, now, intervals);
  const open = windows.find((w) => w.start <= now && now < w.end);
  if (open) return { kind: "open", until: open.end.setZone(zone), zone };
  const next = windows.find((w) => w.start > now);
  if (next) return { kind: "next", at: next.start.setZone(zone), zone };
  return { kind: "closed", zone };
}

/** Whether a time away entry has ended, is happening or is still to come. */
export type AwayStatus = "now" | "upcoming" | "ended";

export interface AwayView {
  entry: OutOfOffice;
  status: AwayStatus;
  start: DateTime;
  end: DateTime;
  /** Whole days: start and end at midnight. */
  allDay: boolean;
  /** The last day away (all day entries end at the following midnight). */
  lastDay: DateTime;
  minutes: number;
}

export function awayView(o: OutOfOffice, zone: string, now: DateTime): AwayView {
  const start = DateTime.fromISO(o.start, { zone });
  const end = DateTime.fromISO(o.end, { zone });
  const allDay = isMidnight(start) && isMidnight(end);
  const status: AwayStatus = end <= now ? "ended" : start <= now ? "now" : "upcoming";
  return {
    entry: o,
    status,
    start,
    end,
    allDay,
    lastDay: allDay ? end.minus({ days: 1 }) : end,
    minutes: Math.round(end.diff(start, "minutes").minutes),
  };
}
