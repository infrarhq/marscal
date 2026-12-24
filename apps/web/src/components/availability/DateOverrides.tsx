import { DateTime } from "luxon";
import { useState } from "react";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Alert, Button, Dialog, IconButton, Segmented, useToast } from "../ui";
import { MonthPicker } from "./MonthPicker";
import type { DayState, OverrideState } from "./scheduleForm";
import { WORKDAY } from "./scheduleForm";
import { capFirst } from "./schedulePreview";
import { RangesEditor, RangesText, rangesIssue, useRangeLabels, useRangesLabel } from "./time";

/** Date overrides as a short agenda: upcoming rows, past ones folded away. */
export function DateOverrides({
  overrides,
  update,
  zone,
  days,
  invalidDate,
}: {
  overrides: OverrideState[];
  /** Functional update, so an Undo from a toast never reverts later edits. */
  update: (fn: (prev: OverrideState[]) => OverrideState[]) => void;
  zone: string;
  /** Weekly hours, to show the usual hours next to an override. */
  days: DayState[];
  /** Date of an override that fails validation. */
  invalidDate?: string;
}) {
  const t = useT();
  const toast = useToast();
  const [editing, setEditing] = useState<OverrideState | "new" | null>(null);
  const [showPast, setShowPast] = useState(false);
  const today = DateTime.now().setZone(zone).toISODate() ?? "";
  const upcoming = overrides.filter((o) => o.date >= today);
  const past = overrides.filter((o) => o.date < today);

  const put = (o: OverrideState, replacing?: string) =>
    update((prev) =>
      [...prev.filter((x) => x.date !== o.date && x.date !== replacing), o].sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
    );

  const save = (o: OverrideState, replacing?: string) => {
    put(o, replacing);
    setEditing(null);
  };

  const remove = (o: OverrideState) => {
    update((prev) => prev.filter((x) => x.date !== o.date));
    const label = DateTime.fromISO(o.date).toFormat("d LLLL");
    toast(t("availability.overrides.removed", { date: label }), "default", {
      action: { label: t("availability.undo"), onClick: () => put(o) },
    });
  };

  const row = (o: OverrideState, isPast: boolean) => (
    <OverrideRow
      key={o.date}
      override={o}
      past={isPast}
      invalid={o.date === invalidDate}
      usual={days[DateTime.fromISO(o.date).weekday - 1]}
      onEdit={() => setEditing(o)}
      onRemove={() => remove(o)}
    />
  );

  return (
    <section className="card av-side-card" aria-labelledby="av-overrides-title">
      <div className="av-side-head">
        <h3 id="av-overrides-title">
          {t("availability.overrides.title")}
          {overrides.length > 0 && <span className="count">{overrides.length}</span>}
        </h3>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => setEditing("new")}>
          {t("action.add")}
          <span className="sr-only"> {t("availability.overrides.addTitle")}</span>
        </Button>
      </div>
      {overrides.length === 0 ? (
        <p className="av-side-empty">{t("availability.overrides.empty")}</p>
      ) : (
        <>
          {upcoming.length > 0 ? (
            <ul className="av-overrides">{upcoming.map((o) => row(o, false))}</ul>
          ) : (
            <p className="av-side-empty">{t("availability.overrides.noneUpcoming")}</p>
          )}
          {past.length > 0 && (
            <div className="av-past">
              <button
                type="button"
                className="av-disclosure"
                aria-expanded={showPast}
                onClick={() => setShowPast((v) => !v)}
              >
                <span>
                  {t("availability.overrides.pastGroup")}
                  <span className="count">{past.length}</span>
                </span>
                <Icon name={showPast ? "chevronUp" : "chevronDown"} size={14} />
              </button>
              {showPast && <ul className="av-overrides">{past.map((o) => row(o, true))}</ul>}
            </div>
          )}
        </>
      )}
      {editing && (
        <OverrideDialog
          initial={editing === "new" ? null : editing}
          existing={overrides.map((o) => o.date)}
          today={today}
          days={days}
          onClose={() => setEditing(null)}
          onSave={(o) => save(o, editing === "new" ? undefined : editing.date)}
        />
      )}
    </section>
  );
}

function OverrideRow({
  override: o,
  past,
  invalid,
  usual,
  onEdit,
  onRemove,
}: {
  override: OverrideState;
  past: boolean;
  invalid: boolean;
  usual: DayState | undefined;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const rangesLabel = useRangesLabel();
  const d = DateTime.fromISO(o.date);
  const sameYear = d.hasSame(DateTime.now(), "year");
  const usualOff = !(usual?.enabled && usual.ranges.length > 0);
  const usualText = usualOff ? t("availability.day.unavailable") : rangesLabel(usual.ranges);
  const nowText =
    o.ranges.length === 0 ? t("availability.overrides.unavailable") : rangesLabel(o.ranges);
  // Struck "usually" hours only when the override actually changes something.
  const showUsual = usualText !== nowText && !(usualOff && o.ranges.length === 0);
  const cls = ["av-override", past && "past", invalid && "invalid"].filter(Boolean).join(" ");
  return (
    <li className={cls}>
      <div className="av-date-tile" aria-hidden="true">
        <span className="mon">{d.toFormat("LLL")}</span>
        <span className="day figure">{d.day}</span>
      </div>
      <div className="av-override-text">
        <span className="title truncate">
          {capFirst(d.toFormat(sameYear ? "cccc d LLLL" : "cccc d LLLL yyyy"))}
        </span>
        <span className="detail">
          <span className={o.ranges.length === 0 ? "off" : undefined}>
            {o.ranges.length === 0 ? nowText : <RangesText ranges={o.ranges} />}
          </span>
          {showUsual && (
            <span className="usual">
              <span className="sr-only">{t("availability.overrides.usually")} </span>
              <s>{usualOff || !usual ? usualText : <RangesText ranges={usual.ranges} />}</s>
            </span>
          )}
        </span>
      </div>
      <div className="av-row-tools">
        <IconButton icon="edit" size="sm" label={t("action.edit")} onClick={onEdit} />
        <IconButton icon="trash" size="sm" label={t("action.remove")} onClick={onRemove} />
      </div>
    </li>
  );
}

/** Today, or the first later date that has no override yet (within a year). */
function firstFreeDate(today: string, existing: string[]): string {
  let d = DateTime.fromISO(today);
  for (let i = 0; i < 366; i++) {
    const iso = d.toISODate() ?? today;
    if (!existing.includes(iso)) return iso;
    d = d.plus({ days: 1 });
  }
  return today;
}

function OverrideDialog({
  initial,
  existing,
  today,
  days,
  onClose,
  onSave,
}: {
  initial: OverrideState | null;
  existing: string[];
  today: string;
  days: DayState[];
  onClose: () => void;
  onSave: (o: OverrideState) => void;
}) {
  const t = useT();
  const labels = useRangeLabels();
  const rangesLabel = useRangesLabel();
  const [date, setDate] = useState(() => initial?.date ?? firstFreeDate(today, existing));
  const [mode, setMode] = useState<"off" | "hours">(
    initial && initial.ranges.length > 0 ? "hours" : "off",
  );
  const [ranges, setRanges] = useState(initial?.ranges.length ? initial.ranges : [{ ...WORKDAY }]);
  const issue = mode === "hours" ? rangesIssue(ranges) : null;
  const clash = date !== initial?.date && existing.includes(date);
  const valid = Boolean(date) && !issue && (mode === "off" || ranges.length > 0);
  const picked = date ? DateTime.fromISO(date) : null;
  const usual = picked ? days[picked.weekday - 1] : undefined;

  return (
    <Dialog
      size="lg"
      title={initial ? t("availability.overrides.editTitle") : t("availability.overrides.addTitle")}
      description={t("availability.overrides.dialogHint")}
      onClose={onClose}
      footerStart={<span className="muted small">{t("availability.overrides.savedWith")}</span>}
      footer={
        <>
          <Button onClick={onClose}>{t("action.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => onSave({ date, ranges: mode === "off" ? [] : ranges })}
          >
            {t("availability.overrides.apply")}
          </Button>
        </>
      }
    >
      <div className="av-override-dialog">
        <MonthPicker
          start={date}
          today={today}
          onPick={setDate}
          marked={new Set(existing.filter((d) => d !== initial?.date))}
          markedLabel={t("availability.overrides.hasOverride")}
          label={t("availability.overrides.date")}
        />
        <div className="av-override-form">
          <div className="stack-sm">
            <span className="t-display-m">
              {picked ? capFirst(picked.toFormat("cccc d LLLL")) : null}
            </span>
            <span className="muted small">
              {usual?.enabled && usual.ranges.length > 0
                ? t("availability.overrides.usual", { hours: rangesLabel(usual.ranges) })
                : t("availability.overrides.usualOff")}
            </span>
          </div>
          <div className="stack-sm">
            <span className="field-label">{t("availability.overrides.availability")}</span>
            <Segmented
              value={mode}
              onChange={setMode}
              label={t("availability.overrides.availability")}
              options={[
                { value: "off", label: t("availability.overrides.unavailable") },
                { value: "hours", label: t("availability.overrides.customHours") },
              ]}
            />
          </div>
          {mode === "hours" && (
            <div className="stack-sm">
              {ranges.length === 0 ? (
                <div>
                  <Button size="sm" icon="plus" onClick={() => setRanges([{ ...WORKDAY }])}>
                    {t("availability.range.add")}
                  </Button>
                </div>
              ) : (
                <RangesEditor ranges={ranges} onChange={setRanges} labels={labels} />
              )}
              {issue && (
                <span className="field-error" role="alert">
                  <Icon name="alertCircle" size={14} />
                  <span>{t(`availability.issue.${issue}`)}</span>
                </span>
              )}
            </div>
          )}
          {clash && <Alert tone="info">{t("availability.overrides.replaces")}</Alert>}
        </div>
      </div>
    </Dialog>
  );
}
