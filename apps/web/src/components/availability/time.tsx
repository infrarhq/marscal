import { DateTime } from "luxon";
import { Fragment, useCallback } from "react";
import { useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { Icon } from "../icons";
import { IconButton } from "../ui";

export interface Range {
  startMinute: number;
  endMinute: number;
}

export type RangeIssue = "inverted" | "overlap";

/** First problem in a day's ranges, if any. */
export function rangesIssue(ranges: Range[]): RangeIssue | null {
  if (ranges.some((r) => r.endMinute <= r.startMinute)) return "inverted";
  const sorted = [...ranges].sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (prev && cur && cur.startMinute < prev.endMinute) return "overlap";
  }
  return null;
}

export const sortRanges = (ranges: Range[]): Range[] =>
  [...ranges].sort((a, b) => a.startMinute - b.startMinute);

/** Formats minutes from midnight with the user's 12/24 hour preference. */
export function useMinuteLabel() {
  const me = useMe();
  const t = useT();
  return useCallback(
    (m: number) => {
      if (m >= 1440) return me.timeFormat === 12 ? t("availability.midnight") : "24:00";
      return DateTime.fromObject({ hour: Math.floor(m / 60), minute: m % 60 }).toFormat(
        timeFormat(me.timeFormat === 12),
      );
    },
    [me.timeFormat, t],
  );
}

/** "09:00 to 12:00, 13:00 to 17:00" */
export function useRangesLabel() {
  const label = useMinuteLabel();
  const t = useT();
  return useCallback(
    (ranges: Range[]) =>
      sortRanges(ranges)
        .map((r) => t("time.range", { start: label(r.startMinute), end: label(r.endMinute) }))
        .join(", "),
    [label, t],
  );
}

/**
 * Compact ranges for dense rows, in the chip notation: "09:00 → 13:00, 14:00
 * → 18:00". The arrow is decorative; screen readers hear the
 * shared range sentence ("09:00 to 13:00").
 */
export function RangesText({ ranges }: { ranges: Range[] }) {
  const label = useMinuteLabel();
  const t = useT();
  return (
    <span className="av-ranges-text">
      {sortRanges(ranges).map((r, i) => (
        <Fragment key={`${r.startMinute}-${r.endMinute}`}>
          {i > 0 && ", "}
          <span className="nowrap" aria-hidden="true">
            {label(r.startMinute)}
            <Icon name="arrowRight" size={11} />
            {label(r.endMinute)}
          </span>
          <span className="sr-only">
            {t("time.range", { start: label(r.startMinute), end: label(r.endMinute) })}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

export function TimeSelect({
  value,
  onChange,
  min = 0,
  max = 1440,
  step = 15,
  label,
  invalid,
  chip,
  id,
}: {
  value: number;
  onChange: (m: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  invalid?: boolean;
  /** Borderless, for use inside a time range chip. */
  chip?: boolean;
  id?: string;
}) {
  const format = useMinuteLabel();
  const options: number[] = [];
  for (let m = min; m <= max; m += step) options.push(m);
  if (!options.includes(value)) {
    options.push(value);
    options.sort((a, b) => a - b);
  }
  return (
    <select
      id={id}
      className={chip ? "av-chip-time" : "av-time"}
      value={value}
      aria-label={label}
      aria-invalid={invalid || undefined}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {options.map((m) => (
        <option key={m} value={m}>
          {format(m)}
        </option>
      ))}
    </select>
  );
}

/** Next sensible range after the last one, e.g. 17:00 → 18:00 to 19:00. */
export function nextRange(ranges: Range[]): Range {
  const last = sortRanges(ranges).at(-1);
  if (!last) return { startMinute: 9 * 60, endMinute: 17 * 60 };
  const start = Math.min(last.endMinute + 60, 1380);
  return { startMinute: start, endMinute: Math.min(start + 60, 1440) };
}

export interface RangeLabels {
  start: string;
  end: string;
  add: string;
  remove: string;
}

/**
 * Time ranges as chips ("09:00 → 13:00"), each with two time pickers in 15
 * minute steps and a remove button, then an add button at the end of the row.
 */
export function RangesEditor({
  ranges,
  onChange,
  labels,
  allowEmpty,
}: {
  ranges: Range[];
  onChange: (r: Range[]) => void;
  labels: RangeLabels;
  allowEmpty?: boolean;
}) {
  const issue = rangesIssue(ranges);
  const update = (i: number, patch: Partial<Range>) =>
    onChange(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const removable = allowEmpty || ranges.length > 1;
  return (
    <div className="av-ranges">
      {ranges.map((r, i) => {
        const bad = r.endMinute <= r.startMinute || (issue === "overlap" && overlaps(ranges, i));
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: ranges are edited in place
            key={i}
            className={`av-chip${bad ? " invalid" : ""}${removable ? " removable" : ""}`}
          >
            <TimeSelect
              chip
              value={r.startMinute}
              max={1425}
              label={labels.start}
              invalid={bad}
              onChange={(startMinute) => update(i, { startMinute })}
            />
            <Icon name="arrowRight" size={12} />
            <TimeSelect
              chip
              value={r.endMinute}
              min={15}
              label={labels.end}
              invalid={bad}
              onChange={(endMinute) => update(i, { endMinute })}
            />
            {removable && (
              <button
                type="button"
                className="av-chip-x"
                aria-label={labels.remove}
                title={labels.remove}
                onClick={() => onChange(ranges.filter((_, j) => j !== i))}
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
        );
      })}
      <IconButton
        icon="plus"
        size="sm"
        label={labels.add}
        onClick={() => onChange([...ranges, nextRange(ranges)])}
      />
    </div>
  );
}

function overlaps(ranges: Range[], i: number): boolean {
  const r = ranges[i];
  if (!r) return false;
  return ranges.some(
    (o, j) => j !== i && o.startMinute < r.endMinute && r.startMinute < o.endMinute,
  );
}

/** Labels for RangesEditor from the availability dictionary. */
export function useRangeLabels(): RangeLabels {
  const t = useT();
  return {
    start: t("availability.range.start"),
    end: t("availability.range.end"),
    add: t("availability.range.add"),
    remove: t("availability.range.remove"),
  };
}
