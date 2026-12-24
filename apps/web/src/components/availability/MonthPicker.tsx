import { DateTime, Info } from "luxon";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { IconButton } from "../ui";

/**
 * A month of days to pick a date (or the two ends of a range). Arrow keys
 * move by day and week, Page Up and Page Down by month, Enter picks.
 * Selected days are ink, never red; marked days get a small dot.
 */
export function MonthPicker({
  start,
  end,
  today,
  onPick,
  marked,
  markedLabel,
  min,
  label,
}: {
  /** ISO date of the selection (or of the start of the range). */
  start: string;
  /** ISO date of the end of a range; omit for a single date. */
  end?: string;
  today: string;
  onPick: (iso: string) => void;
  /** Days with a dot (existing overrides), and what the dot means. */
  marked?: Set<string>;
  markedLabel?: string;
  /** Days before this one cannot be picked. */
  min?: string;
  /** Accessible name of the grid. */
  label: string;
}) {
  const t = useT();
  const anchor = start || today;
  const [view, setView] = useState<DateTime>(() => DateTime.fromISO(anchor).startOf("month"));
  const [focus, setFocus] = useState(anchor);
  const grid = useRef<HTMLFieldSetElement>(null);
  const moved = useRef(false);

  // Follow the selection when it changes from outside (typed or reset).
  useEffect(() => {
    if (!start) return;
    setFocus(start);
    setView((v) => {
      const s = DateTime.fromISO(start);
      return s.hasSame(v, "month") ? v : s.startOf("month");
    });
  }, [start]);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${focus}"]`)?.focus();
  }, [focus]);

  const first = view.startOf("week");
  const last = view.endOf("month").endOf("week");
  const cells: DateTime[] = [];
  for (let d = first; d <= last; d = d.plus({ days: 1 })) cells.push(d);
  const heads = Info.weekdays("short");
  const lo = end && start && end < start ? end : start;
  const hi = end && start && end < start ? start : end;

  const move = (to: DateTime) => {
    const iso = to.toISODate() ?? focus;
    moved.current = true;
    setFocus(iso);
    if (!to.hasSame(view, "month")) setView(to.startOf("month"));
  };

  const onKey = (e: KeyboardEvent<HTMLFieldSetElement>) => {
    const f = DateTime.fromISO(focus);
    const map: Record<string, () => DateTime> = {
      ArrowLeft: () => f.minus({ days: 1 }),
      ArrowRight: () => f.plus({ days: 1 }),
      ArrowUp: () => f.minus({ weeks: 1 }),
      ArrowDown: () => f.plus({ weeks: 1 }),
      PageUp: () => f.minus({ months: 1 }),
      PageDown: () => f.plus({ months: 1 }),
      Home: () => f.startOf("week"),
      End: () => f.endOf("week").startOf("day"),
    };
    const next = map[e.key];
    if (!next) return;
    e.preventDefault();
    move(next());
  };

  return (
    <div className="av-month">
      <div className="av-month-head">
        <span className="av-month-title" aria-live="polite">
          {view.toFormat("LLLL yyyy")}
        </span>
        <IconButton
          icon="chevronLeft"
          size="sm"
          label={t("availability.month.previous")}
          onClick={() => setView((v) => v.minus({ months: 1 }))}
        />
        <IconButton
          icon="chevronRight"
          size="sm"
          label={t("availability.month.next")}
          onClick={() => setView((v) => v.plus({ months: 1 }))}
        />
      </div>
      <fieldset className="av-month-grid" ref={grid} onKeyDown={onKey}>
        <legend className="sr-only">{label}</legend>
        {heads.map((h) => (
          <span key={h} className="av-month-dow" aria-hidden="true">
            {h}
          </span>
        ))}
        {cells.map((d) => {
          const iso = d.toISODate() ?? "";
          const outside = !d.hasSame(view, "month");
          const edge = iso === lo || iso === hi;
          const inside = Boolean(lo && hi && iso > lo && iso < hi);
          const disabled = Boolean(min && iso < min);
          const focusable = d.hasSame(view, "month")
            ? iso === focus || (!DateTime.fromISO(focus).hasSame(view, "month") && d.day === 1)
            : false;
          const cls = [
            "av-month-day",
            outside && "outside",
            edge && "selected",
            inside && "in-range",
            hi && iso === lo && lo !== hi && "range-start",
            hi && iso === hi && lo !== hi && "range-end",
            iso === today && "today",
            iso < today && "past",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={iso}
              type="button"
              data-date={iso}
              className={cls}
              tabIndex={focusable ? 0 : -1}
              disabled={disabled}
              aria-pressed={edge}
              aria-current={iso === today ? "date" : undefined}
              aria-label={`${d.toFormat("cccc d LLLL yyyy")}${
                marked?.has(iso) && markedLabel ? `, ${markedLabel}` : ""
              }`}
              onClick={() => {
                setFocus(iso);
                onPick(iso);
              }}
            >
              <span className="figure">{d.day}</span>
              {marked?.has(iso) && <span className="mark" aria-hidden="true" />}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}
