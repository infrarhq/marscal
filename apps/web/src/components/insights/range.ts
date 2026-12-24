import { DateTime } from "luxon";

export type RangePreset = "7d" | "30d" | "90d" | "thisMonth" | "lastMonth" | "custom";
export const PRESETS: RangePreset[] = ["7d", "30d", "90d", "thisMonth", "lastMonth", "custom"];
/** Presets shown directly in the segmented control; the rest live in the range popover. */
export const QUICK_PRESETS = ["7d", "30d", "90d"] as const;

/** The longest span the API accepts, in days. */
export const MAX_DAYS = 366;

export interface Range {
  /** Inclusive start of the first day, in the user's zone. */
  from: DateTime;
  /** Exclusive end: start of the day after the last one. */
  to: DateTime;
}

export interface CustomDates {
  from: string;
  to: string;
}

/** Why a custom span cannot be applied, or null when it can. */
export function customError(custom: CustomDates, zone: string): "order" | "length" | null {
  const from = DateTime.fromISO(custom.from, { zone });
  const to = DateTime.fromISO(custom.to, { zone });
  if (!from.isValid || !to.isValid || to < from) return "order";
  if (to.plus({ days: 1 }).diff(from, "days").days > MAX_DAYS) return "length";
  return null;
}

/** Resolves a preset (or custom yyyy-MM-dd dates) to day boundaries in `zone`. */
export function resolveRange(preset: RangePreset, zone: string, custom: CustomDates): Range | null {
  const today = DateTime.now().setZone(zone).startOf("day");
  switch (preset) {
    case "7d":
    case "30d":
    case "90d": {
      const days = Number.parseInt(preset, 10);
      return { from: today.minus({ days: days - 1 }), to: today.plus({ days: 1 }) };
    }
    case "thisMonth":
      return { from: today.startOf("month"), to: today.startOf("month").plus({ months: 1 }) };
    case "lastMonth": {
      const start = today.startOf("month").minus({ months: 1 });
      return { from: start, to: start.plus({ months: 1 }) };
    }
    case "custom": {
      if (customError(custom, zone)) return null;
      const from = DateTime.fromISO(custom.from, { zone });
      const to = DateTime.fromISO(custom.to, { zone });
      return { from, to: to.plus({ days: 1 }) };
    }
  }
}

/**
 * The period just before `range`, used for comparisons: the previous month
 * for the month presets, otherwise the same number of days immediately before.
 */
export function previousRange(preset: RangePreset, range: Range): Range {
  if (preset === "thisMonth" || preset === "lastMonth")
    return { from: range.from.minus({ months: 1 }), to: range.from };
  const days = Math.round(range.to.diff(range.from, "days").days);
  return { from: range.from.minus({ days }), to: range.from };
}

/** Number of calendar days in the range. */
export function dayCount(range: Range): number {
  return Math.round(range.to.diff(range.from, "days").days);
}

/** Every calendar day in the range, in the range's zone. */
export function daysIn(range: Range): DateTime[] {
  const out: DateTime[] = [];
  for (let d = range.from; d < range.to; d = d.plus({ days: 1 })) out.push(d);
  return out;
}

/** "25 Sep" and "24 Oct 2026" (the year once when both days share it). */
export function spanParts(
  first: DateTime,
  last: DateTime,
  withYear = true,
): { from: string; to: string } {
  const sameYear = first.year === last.year;
  return {
    from: first.toFormat(sameYear ? "d LLL" : "d LLL yyyy"),
    to: last.toFormat(withYear || !sameYear ? "d LLL yyyy" : "d LLL"),
  };
}

/** Round, integer axis ticks from 0 up to a value covering `max`. */
export function niceTicks(max: number, target = 3): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = Math.max(1, Math.ceil((norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag));
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return ticks;
}
