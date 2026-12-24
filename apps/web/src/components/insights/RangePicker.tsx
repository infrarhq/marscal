import { DateTime, Info } from "luxon";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Button, Field, IconButton, Input, Popover, Segmented, useFocusTrap } from "../ui";
import {
  type CustomDates,
  customError,
  PRESETS,
  QUICK_PRESETS,
  type Range,
  type RangePreset,
  spanParts,
} from "./range";

/** A label starts with a capital, as in "Dall'8 ott all'11 ott". */
function sentenceStart(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** Phones show one month in a bottom sheet (matches the 640px rule in insights.css). */
const PHONE = "(max-width: 640px)";

function usePhone(): boolean {
  const [phone, setPhone] = useState(
    () => typeof window !== "undefined" && window.matchMedia(PHONE).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

type Segment = (typeof QUICK_PRESETS)[number] | "more";

/**
 * Range control: a segmented control for the common spans and a last segment
 * that opens a popover with every preset and a two month calendar for a
 * custom span. A custom span is validated before it applies, so the
 * dashboard never shows a half typed range.
 */
export function RangePicker({
  preset,
  custom,
  range,
  zone,
  onChange,
}: {
  preset: RangePreset;
  custom: CustomDates;
  range: Range | null;
  zone: string;
  onChange: (preset: RangePreset, custom?: CustomDates) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const quick = (QUICK_PRESETS as readonly string[]).includes(preset);

  const moreLabel =
    preset === "thisMonth" || preset === "lastMonth"
      ? t(`insights.preset.${preset}`)
      : preset === "custom" && range
        ? sentenceStart(
            t(
              "insights.span",
              spanParts(
                range.from,
                range.to.minus({ days: 1 }),
                range.to.minus({ days: 1 }).year !== DateTime.now().setZone(zone).year,
              ),
            ),
          )
        : t("insights.seg.custom");

  return (
    <div className="mc-pop-wrap ins-range">
      <Segmented<Segment>
        label={t("insights.range")}
        value={quick ? (preset as Segment) : "more"}
        onChange={(v) => {
          if (v === "more") setOpen(true);
          else {
            setOpen(false);
            onChange(v);
          }
        }}
        options={[
          ...QUICK_PRESETS.map((p) => ({ value: p, label: t(`insights.seg.${p}`) })),
          {
            value: "more" as const,
            label: (
              <>
                <span className="ins-range-more">{moreLabel}</span>
                <span className="ins-range-caret">
                  <Icon name="chevronDown" size={14} />
                </span>
              </>
            ),
          },
        ]}
      />
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        align="end"
        label={t("insights.range")}
        className="ins-range-pop"
      >
        <RangePanel
          preset={preset}
          custom={
            range
              ? {
                  from: range.from.toISODate() ?? custom.from,
                  to: range.to.minus({ days: 1 }).toISODate() ?? custom.to,
                }
              : custom
          }
          zone={zone}
          onCancel={() => setOpen(false)}
          onApply={(p, c) => {
            setOpen(false);
            onChange(p, c);
          }}
        />
      </Popover>
    </div>
  );
}

function RangePanel({
  preset,
  custom,
  zone,
  onApply,
  onCancel,
}: {
  preset: RangePreset;
  custom: CustomDates;
  zone: string;
  onApply: (preset: RangePreset, custom?: CustomDates) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const panelRef = useRef<HTMLDivElement>(null);
  // Focus moves to the current preset and returns to the range control on close.
  useFocusTrap(panelRef);
  const [draft, setDraft] = useState<{ from: string; to: string | null }>(custom);
  const [customActive, setCustomActive] = useState(preset === "custom");
  // Typing a date moves the calendar to it.
  const [jump, setJump] = useState<string | null>(null);
  const toDraft: CustomDates = { from: draft.from, to: draft.to ?? draft.from };
  const pending = draft.to === null;
  const error = pending ? null : customError(toDraft, zone);

  function pick(iso: string) {
    setCustomActive(true);
    setDraft((d) => {
      if (d.to !== null || !d.from) return { from: iso, to: null };
      return iso < d.from ? { from: iso, to: d.from } : { from: d.from, to: iso };
    });
  }

  return (
    <div className="ins-range-panel" ref={panelRef}>
      <div className="ins-presets" role="listbox" aria-label={t("insights.presets")}>
        {PRESETS.map((p) => {
          const selected = p === "custom" ? customActive : !customActive && p === preset;
          return (
            <button
              key={p}
              type="button"
              role="option"
              aria-selected={selected}
              className={selected ? "is-selected" : undefined}
              data-autofocus={selected ? true : undefined}
              onClick={() => {
                if (p === "custom") setCustomActive(true);
                else onApply(p);
              }}
            >
              <span className="ins-preset-dot" aria-hidden="true" />
              {t(`insights.preset.${p}`)}
            </button>
          );
        })}
      </div>
      <div className="ins-range-main">
        <RangeCalendar
          zone={zone}
          from={draft.from}
          to={draft.to}
          initialMonth={draft.to ?? draft.from}
          jump={jump}
          onPick={pick}
        />
        <div className="ins-range-fields">
          <Field label={t("insights.from")}>
            <Input
              type="date"
              value={draft.from}
              onChange={(e) => {
                setCustomActive(true);
                setDraft((d) => ({ ...d, from: e.target.value }));
                if (e.target.value) setJump(e.target.value);
              }}
            />
          </Field>
          <Field label={t("insights.to")}>
            <Input
              type="date"
              value={draft.to ?? ""}
              min={draft.from}
              onChange={(e) => {
                setCustomActive(true);
                setDraft((d) => ({ ...d, to: e.target.value || null }));
                if (e.target.value) setJump(e.target.value);
              }}
            />
          </Field>
        </div>
        <div className="ins-range-foot">
          <p className={`ins-range-msg${error ? " is-error" : ""}`} aria-live="polite">
            {error
              ? t("insights.invalidRange")
              : pending
                ? t("insights.pickEnd")
                : !customActive
                  ? t("insights.pickDatesFirst")
                  : null}
          </p>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("action.cancel")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!customActive || pending || error !== null}
            title={
              !customActive
                ? t("insights.pickDatesFirst")
                : pending
                  ? t("insights.pickEnd")
                  : (error && t("insights.invalidRange")) || undefined
            }
            onClick={() => onApply("custom", toDraft)}
          >
            {t("insights.apply")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Two months side by side (one on phones), Monday first, with arrow key navigation. */
function RangeCalendar({
  zone,
  from,
  to,
  initialMonth,
  jump,
  onPick,
}: {
  zone: string;
  from: string;
  to: string | null;
  initialMonth: string;
  /** A day to bring into view (the right hand month). */
  jump: string | null;
  onPick: (iso: string) => void;
}) {
  const t = useT();
  const today = DateTime.now().setZone(zone).startOf("day");
  const todayIso = today.toISODate() ?? "";
  const anchor = DateTime.fromISO(initialMonth, { zone });
  // The right hand month shows the end of the span (or today).
  const [month, setMonth] = useState(() =>
    (anchor.isValid ? anchor : today).startOf("month").minus({ months: 1 }),
  );
  const [focusIso, setFocusIso] = useState(to ?? (from || todayIso));
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // On phones only the right hand month (the end of the span) is shown.
  const single = usePhone();

  useEffect(() => {
    if (!jump) return;
    const d = DateTime.fromISO(jump, { zone });
    if (d.isValid && d.year > 1900) setMonth(d.startOf("month").minus({ months: 1 }));
  }, [jump, zone]);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-iso="${focusIso}"]`)?.focus();
  }, [focusIso]);

  const months = single ? [month.plus({ months: 1 })] : [month, month.plus({ months: 1 })];
  const lastVisible = month.plus({ months: 2 }).minus({ days: 1 }).toISODate() ?? "";
  const firstVisible = (months[0] ?? month).toISODate() ?? "";
  const tabbable =
    focusIso >= firstVisible && focusIso <= lastVisible
      ? focusIso
      : (month.plus({ months: 1 }).toISODate() ?? "");
  const end = to ?? (from && hoverIso && hoverIso > from ? hoverIso : null);
  const names = Info.weekdays("short");

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const step = steps[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = DateTime.fromISO(tabbable, { zone }).plus({ days: step });
    const nextIso = next.toISODate() ?? "";
    if (nextIso < firstVisible) setMonth((m) => m.minus({ months: 1 }));
    if (nextIso > lastVisible) setMonth((m) => m.plus({ months: 1 }));
    moved.current = true;
    setFocusIso(nextIso);
  }

  return (
    <div className="ins-cal">
      <div className="ins-cal-nav">
        <IconButton
          icon="chevronLeft"
          size="sm"
          variant="ghost"
          label={t("insights.cal.prev")}
          onClick={() => setMonth((m) => m.minus({ months: 1 }))}
        />
        <IconButton
          icon="chevronRight"
          size="sm"
          variant="ghost"
          label={t("insights.cal.next")}
          onClick={() => setMonth((m) => m.plus({ months: 1 }))}
        />
      </div>
      <div className="ins-cal-months" ref={gridRef}>
        {months.map((m) => {
          const lead = m.weekday - 1;
          const days = Array.from({ length: m.daysInMonth ?? 30 }, (_, i) => m.plus({ days: i }));
          return (
            <div key={m.toISODate()} className="ins-cal-month">
              <div className="ins-cal-title" aria-live="polite">
                {m.toFormat("LLLL yyyy")}
              </div>
              <div className="ins-cal-grid">
                {names.map((n) => (
                  <div key={n} className="ins-cal-dow" aria-hidden="true">
                    {n.slice(0, 2)}
                  </div>
                ))}
                {lead > 0 && <div style={{ gridColumn: `span ${lead}` }} />}
                {days.map((d) => {
                  const iso = d.toISODate() ?? "";
                  const isStart = iso === from;
                  const isEnd = iso === end;
                  const inSpan = Boolean(from && end && iso > from && iso < end);
                  const cls = [
                    "ins-cal-day",
                    inSpan && "in-span",
                    isStart && "is-start",
                    isEnd && "is-end",
                    isStart && end && end !== from && "has-end",
                    iso === todayIso && "is-today",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <button
                      key={iso}
                      type="button"
                      data-iso={iso}
                      className={cls}
                      tabIndex={iso === tabbable ? 0 : -1}
                      aria-pressed={isStart || isEnd || inSpan}
                      aria-label={d.toFormat("cccc d LLLL yyyy")}
                      onClick={() => {
                        setFocusIso(iso);
                        onPick(iso);
                      }}
                      onKeyDown={onKey}
                      onPointerEnter={() => setHoverIso(iso)}
                      onPointerLeave={() => setHoverIso(null)}
                    >
                      {d.day}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
