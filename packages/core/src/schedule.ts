import { DateTime } from "luxon";
import { type Interval, normalize } from "./interval.js";

/** Minutes from local midnight; `end` may be 1440 for "until midnight". */
export interface TimeRange {
  startMinute: number;
  endMinute: number;
}

/** A recurring weekly window. `weekday` follows ISO 8601: 1 = Monday, 7 = Sunday. */
export interface WeeklyRule extends TimeRange {
  weekday: number;
}

/**
 * Replaces the weekly rules for one calendar date (in the schedule's zone).
 * An empty `ranges` list marks the whole day as unavailable.
 */
export interface DateOverride {
  date: string;
  ranges: TimeRange[];
}

export interface Schedule {
  timezone: string;
  rules: WeeklyRule[];
  overrides: DateOverride[];
}

export class InvalidScheduleError extends Error {}

export function validateSchedule(s: Schedule): void {
  if (!DateTime.local().setZone(s.timezone).isValid) {
    throw new InvalidScheduleError(`unknown time zone: ${s.timezone}`);
  }
  const ranges: TimeRange[] = [...s.rules, ...s.overrides.flatMap((o) => o.ranges)];
  for (const r of ranges) {
    if (
      !Number.isInteger(r.startMinute) ||
      !Number.isInteger(r.endMinute) ||
      r.startMinute < 0 ||
      r.endMinute > 1440 ||
      r.endMinute <= r.startMinute
    ) {
      throw new InvalidScheduleError(`invalid range ${r.startMinute}-${r.endMinute}`);
    }
  }
  for (const rule of s.rules) {
    if (!Number.isInteger(rule.weekday) || rule.weekday < 1 || rule.weekday > 7) {
      throw new InvalidScheduleError(`invalid weekday ${rule.weekday}`);
    }
  }
  for (const o of s.overrides) {
    if (!DateTime.fromISO(o.date, { zone: s.timezone }).isValid) {
      throw new InvalidScheduleError(`invalid override date ${o.date}`);
    }
  }
}

/**
 * Wall-clock time on a local date. Times skipped by a DST jump resolve forward
 * (Luxon's behaviour), so 02:30 on a spring-forward day becomes 03:30.
 */
function localInstant(day: DateTime, minute: number): number {
  if (minute >= 1440) return day.plus({ days: 1 }).startOf("day").toMillis();
  return day.set({ hour: Math.floor(minute / 60), minute: minute % 60 }).toMillis();
}

/**
 * Concrete availability windows (UTC instants) of a schedule that overlap `range`.
 * Windows are not clipped to the range, so slot grids keep their natural start
 * (09:00, not whatever instant the query happened to begin at).
 */
export function scheduleWindows(schedule: Schedule, range: Interval): Interval[] {
  const zone = schedule.timezone;
  const overrides = new Map(schedule.overrides.map((o) => [o.date, o.ranges]));
  const out: Interval[] = [];
  // Walk local dates; start a day early so windows crossing UTC midnight are included.
  let day = DateTime.fromMillis(range.start, { zone }).startOf("day").minus({ days: 1 });
  const last = DateTime.fromMillis(range.end, { zone }).startOf("day");
  while (day <= last) {
    const date = day.toISODate() as string;
    const ranges = overrides.get(date) ?? schedule.rules.filter((r) => r.weekday === day.weekday);
    for (const r of ranges) {
      const start = localInstant(day, r.startMinute);
      const end = localInstant(day, r.endMinute);
      if (end > start && start < range.end && end > range.start) out.push({ start, end });
    }
    day = day.plus({ days: 1 });
  }
  return normalize(out);
}
