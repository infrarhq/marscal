import { Info } from "luxon";
import { useEffect, useState } from "react";
import { plural, useT } from "../../i18n";
import { weekdays } from "../../lib/time";
import { Icon } from "../icons";
import { Button, IconButton, Popover, Switch } from "../ui";
import type { DayState } from "./scheduleForm";
import { WORKDAY } from "./scheduleForm";
import { capFirst, formatHours, rangesMinutes } from "./schedulePreview";
import { RangesEditor, RangesText, rangesIssue, useRangeLabels } from "./time";

const sameDay = (a: DayState | undefined, b: DayState) =>
  Boolean(a) && JSON.stringify(a) === JSON.stringify(b);

/** Seven day rows: switch, time range chips, the day total and copy to other days. */
export function WeeklyHours({
  days,
  baseline,
  onChange,
}: {
  days: DayState[];
  /** Saved state, to mark the days that changed. */
  baseline?: DayState[];
  onChange: (d: DayState[]) => void;
}) {
  const t = useT();
  const names = weekdays("long");
  const labels = useRangeLabels();
  const [copyFrom, setCopyFrom] = useState<number | null>(null);
  const [flash, setFlash] = useState<number[]>([]);

  useEffect(() => {
    if (flash.length === 0) return;
    const timer = setTimeout(() => setFlash([]), 700);
    return () => clearTimeout(timer);
  }, [flash]);

  const setDay = (i: number, patch: Partial<DayState>) =>
    onChange(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <div className="av-days">
      {days.map((d, i) => {
        const name = names[i] ?? "";
        const issue = d.enabled ? rangesIssue(d.ranges) : null;
        const changed = baseline ? !sameDay(baseline[i], d) : false;
        const cls = [
          "av-day",
          !d.enabled && "off",
          issue && "has-issue",
          flash.includes(i) && "flash",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <div key={name} id={`av-day-${i}`} className={cls}>
            <div className="av-day-name">
              <Switch
                checked={d.enabled}
                label={t("availability.day.toggle", { day: name })}
                onChange={(enabled) =>
                  setDay(i, {
                    enabled,
                    ranges: enabled && d.ranges.length === 0 ? [{ ...WORKDAY }] : d.ranges,
                  })
                }
              />
              <span className="truncate">{capFirst(name)}</span>
              {changed && (
                <span className="av-changed" title={t("availability.day.changed")}>
                  <span className="sr-only">{t("availability.day.changed")}</span>
                </span>
              )}
            </div>
            <div className="av-day-hours">
              {d.enabled ? (
                <RangesEditor
                  ranges={d.ranges}
                  labels={labels}
                  onChange={(ranges) => setDay(i, { ranges, enabled: ranges.length > 0 })}
                />
              ) : (
                <span className="av-day-off">{t("availability.day.unavailable")}</span>
              )}
            </div>
            <div className="av-day-total figure-s">
              {d.enabled && !issue && (
                <>
                  {formatHours(rangesMinutes(d.ranges))} {t("availability.hoursUnit")}
                </>
              )}
            </div>
            <div className="av-day-tools">
              {d.enabled && (
                <CopyTimes
                  open={copyFrom === i}
                  onOpen={() => setCopyFrom(i)}
                  onClose={() => setCopyFrom(null)}
                  from={i}
                  day={d}
                  names={names}
                  onApply={(targets) => {
                    onChange(
                      days.map((day, j) =>
                        targets.includes(j)
                          ? { enabled: true, ranges: d.ranges.map((r) => ({ ...r })) }
                          : day,
                      ),
                    );
                    setCopyFrom(null);
                    setFlash(targets);
                  }}
                />
              )}
            </div>
            {issue && (
              <div className="av-day-error" role="alert">
                <Icon name="alertCircle" size={14} />
                {t(`availability.issue.${issue}`)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Popover that stamps one day's hours onto other days. */
function CopyTimes({
  open,
  onOpen,
  onClose,
  from,
  day,
  names,
  onApply,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  from: number;
  day: DayState;
  names: string[];
  onApply: (targets: number[]) => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState<number[]>([]);
  const narrow = Info.weekdays("narrow");
  const others = names.map((_, i) => i).filter((i) => i !== from);
  const weekdaysOnly = others.filter((i) => i < 5);
  const toggle = (i: number) =>
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

  return (
    <div className="mc-pop-wrap">
      <IconButton
        icon="copy"
        size="sm"
        label={t("availability.copy.button")}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (open) return onClose();
          setPicked([]);
          onOpen();
        }}
      />
      <Popover open={open} onClose={onClose} align="end" label={t("availability.copy.button")}>
        <div className="av-copy">
          <div className="av-copy-source">
            <span className="overline">
              {t("availability.copy.title", { day: names[from] ?? "" })}
            </span>
            <span className="av-copy-hours">
              <RangesText ranges={day.ranges} />
            </span>
          </div>
          <fieldset className="av-copy-days">
            <legend className="sr-only">{t("availability.copy.to")}</legend>
            {names.map((name, i) => {
              const source = i === from;
              const on = picked.includes(i);
              return (
                <button
                  key={name}
                  type="button"
                  className={`av-daydot${on ? " on" : ""}${source ? " source" : ""}`}
                  aria-pressed={source ? undefined : on}
                  aria-label={source ? t("availability.copy.source", { day: name }) : name}
                  title={name}
                  disabled={source}
                  onClick={() => toggle(i)}
                >
                  {narrow[i]}
                </button>
              );
            })}
          </fieldset>
          <div className="av-copy-presets">
            <button
              type="button"
              className={`link-btn${same(picked, weekdaysOnly) ? " active" : ""}`}
              onClick={() => setPicked(weekdaysOnly)}
            >
              {t("availability.copy.weekdays")}
            </button>
            <button
              type="button"
              className={`link-btn${same(picked, others) ? " active" : ""}`}
              onClick={() => setPicked(others)}
            >
              {t("availability.copy.all")}
            </button>
          </div>
          <div className="av-copy-foot">
            <Button size="sm" variant="ghost" onClick={onClose}>
              {t("action.cancel")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={picked.length === 0}
              title={picked.length === 0 ? t("availability.copy.pickFirst") : undefined}
              onClick={() => onApply(picked)}
            >
              {picked.length === 0
                ? t("availability.copy.apply")
                : plural(t, "availability.copy.applyTo", picked.length)}
            </Button>
          </div>
        </div>
      </Popover>
    </div>
  );
}
