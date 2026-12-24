import type { Schedule, ScheduleInput } from "@marscal/contracts";
import { type Range, type RangeIssue, rangesIssue, sortRanges } from "./time";

export interface DayState {
  enabled: boolean;
  ranges: Range[];
}

export interface OverrideState {
  date: string;
  ranges: Range[];
}

export interface ScheduleForm {
  name: string;
  timezone: string;
  /** Index 0 is Monday (ISO weekday 1). */
  days: DayState[];
  overrides: OverrideState[];
}

export const WORKDAY: Range = { startMinute: 9 * 60, endMinute: 17 * 60 };

export function fromSchedule(s: Schedule): ScheduleForm {
  const days: DayState[] = Array.from({ length: 7 }, (_, i) => {
    const ranges = sortRanges(
      s.rules
        .filter((r) => r.weekday === i + 1)
        .map((r) => ({ startMinute: r.startMinute, endMinute: r.endMinute })),
    );
    return { enabled: ranges.length > 0, ranges };
  });
  const overrides = s.overrides
    .map((o) => ({
      date: o.date,
      ranges: sortRanges(
        o.ranges.map((r) => ({ startMinute: r.startMinute, endMinute: r.endMinute })),
      ),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { name: s.name, timezone: s.timezone, days, overrides };
}

/** Request body built field by field (the API rejects unknown properties). */
export function toScheduleInput(f: ScheduleForm, isDefault?: boolean): ScheduleInput {
  const input: ScheduleInput = {
    name: f.name.trim(),
    timezone: f.timezone,
    rules: f.days.flatMap((d, i) =>
      d.enabled
        ? sortRanges(d.ranges).map((r) => ({
            weekday: i + 1,
            startMinute: r.startMinute,
            endMinute: r.endMinute,
          }))
        : [],
    ),
    overrides: f.overrides.map((o) => ({
      date: o.date,
      ranges: sortRanges(o.ranges).map((r) => ({
        startMinute: r.startMinute,
        endMinute: r.endMinute,
      })),
    })),
  };
  if (isDefault) input.isDefault = true;
  return input;
}

/** Monday to Friday, 9:00 to 17:00. */
export function defaultScheduleInput(name: string, timezone: string): ScheduleInput {
  return {
    name,
    timezone,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, ...WORKDAY })),
    overrides: [],
  };
}

export type ScheduleProblem =
  | { kind: "name" }
  | { kind: "timezone" }
  | { kind: "day"; index: number; issue: RangeIssue }
  | { kind: "override"; date: string; issue: RangeIssue };

export function scheduleProblem(f: ScheduleForm): ScheduleProblem | null {
  if (!f.name.trim()) return { kind: "name" };
  if (!f.timezone) return { kind: "timezone" };
  for (const [index, d] of f.days.entries()) {
    if (!d.enabled) continue;
    const issue = rangesIssue(d.ranges);
    if (issue) return { kind: "day", index, issue };
  }
  for (const o of f.overrides) {
    const issue = rangesIssue(o.ranges);
    if (issue) return { kind: "override", date: o.date, issue };
  }
  return null;
}
