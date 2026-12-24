import type { Schedule } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { weekdays } from "../../lib/time";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Badge,
  ErrorNote,
  type MenuItem,
  OverflowMenu,
  SaveCapsule,
  TimeZoneSelect,
  useAction,
  useConfirm,
  useToast,
} from "../ui";
import { DateOverrides } from "./DateOverrides";
import { fromSchedule, type ScheduleForm, scheduleProblem, toScheduleInput } from "./scheduleForm";
import { formatHours, weekMinutes } from "./schedulePreview";
import { WeekGlance } from "./WeekGlance";
import { WeeklyHours } from "./WeeklyHours";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The schedule editor (name, time zone, weekly hours) and its side column
 * (week at a glance, date overrides). Rendered as two grid cells of the
 * schedules workspace; saved with the floating capsule.
 */
export function ScheduleEditor({
  schedule,
  defaultName,
  onSaved,
  onDeleted,
  onDirtyChange,
}: {
  schedule: Schedule;
  /** Name of the default schedule, the fallback named when deleting. */
  defaultName?: string;
  onSaved: (s: Schedule) => void;
  onDeleted: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const save = useAction();
  const side = useAction();
  const [baseline, setBaseline] = useState<ScheduleForm>(() => fromSchedule(schedule));
  const [form, setForm] = useState<ScheduleForm>(baseline);
  const [showProblem, setShowProblem] = useState(false);

  const dirty = useMemo(() => !same(form, baseline), [form, baseline]);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const problem = scheduleProblem(form);
  const problemText = (() => {
    if (!problem) return null;
    if (problem.kind === "name") return t("availability.problem.name");
    if (problem.kind === "timezone") return t("availability.problem.timezone");
    if (problem.kind === "day")
      return t("availability.problem.day", {
        day: weekdays("long")[problem.index] ?? "",
        issue: t(`availability.issue.${problem.issue}`),
      });
    return t("availability.problem.override", {
      date: DateTime.fromISO(problem.date).toFormat("d LLLL"),
      issue: t(`availability.issue.${problem.issue}`),
    });
  })();

  const changed = {
    details: form.name !== baseline.name || form.timezone !== baseline.timezone,
    days: !same(form.days, baseline.days),
    overrides: !same(form.overrides, baseline.overrides),
  };
  const changedText =
    changed.days && !changed.details && !changed.overrides
      ? t("availability.unsaved.weekly")
      : changed.overrides && !changed.details && !changed.days
        ? t("availability.unsaved.overrides")
        : undefined;

  function revealProblem() {
    if (!problem) return;
    const el =
      problem.kind === "day"
        ? document.getElementById(`av-day-${problem.index}`)
        : problem.kind === "name"
          ? document.getElementById("av-name")
          : null;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (problem.kind === "name") document.getElementById("av-name")?.focus();
  }

  async function onSave() {
    if (problem) {
      setShowProblem(true);
      revealProblem();
      return;
    }
    const saved = await save.run(() => api.updateSchedule(schedule.id, toScheduleInput(form)));
    if (saved) {
      const next = fromSchedule(saved);
      setBaseline(next);
      setForm(next);
      setShowProblem(false);
      toast(t("availability.toast.saved"), "success");
      onSaved(saved);
    }
  }

  async function makeDefault() {
    const saved = await side.run(() =>
      api.updateSchedule(schedule.id, toScheduleInput(fromSchedule(schedule), true)),
    );
    if (saved) {
      toast(t("availability.toast.default", { name: saved.name }), "success");
      onSaved(saved);
    }
  }

  async function remove() {
    const overrides = schedule.overrides.length;
    const ok = await confirm({
      title: t("availability.delete.title", { name: schedule.name }),
      consequences: [
        {
          icon: "calendar",
          text: defaultName
            ? t("availability.delete.messageNamed", { name: defaultName })
            : t("availability.delete.message"),
        },
        {
          icon: "clock",
          text:
            overrides > 0
              ? plural(t, "availability.delete.hoursOverrides", overrides)
              : t("availability.delete.hours"),
        },
        { icon: "info", text: t("availability.delete.bookings") },
      ],
      confirmLabel: t("availability.delete.confirm"),
    });
    if (!ok) return;
    const done = await side.run(async () => {
      await api.deleteSchedule(schedule.id);
      return true;
    });
    if (done) {
      onDirtyChange(false);
      toast(t("availability.toast.deleted"), "success");
      onDeleted();
    }
  }

  const menu: MenuItem[] = schedule.isDefault
    ? [
        {
          label: t("availability.delete.action"),
          icon: "trash",
          danger: true,
          disabled: true,
          reason: t("availability.delete.defaultReason"),
          onSelect: () => {},
        },
      ]
    : [
        {
          label: t("availability.setDefault"),
          icon: "check",
          disabled: side.busy,
          onSelect: makeDefault,
        },
        {
          label: t("availability.delete.action"),
          icon: "trash",
          danger: true,
          divider: true,
          disabled: side.busy,
          onSelect: remove,
        },
      ];

  const total = weekMinutes(form.days);
  const nameInvalid = showProblem && problem?.kind === "name";

  return (
    <>
      <div className="card av-editor">
        <div className="av-editor-head">
          <div className="av-title-row">
            <label className="av-title" title={t("availability.rename")}>
              <span className="sr-only">{t("availability.name")}</span>
              <input
                id="av-name"
                value={form.name}
                maxLength={120}
                placeholder={t("availability.namePlaceholder")}
                aria-invalid={nameInvalid || undefined}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
              <Icon name="edit" size={14} />
            </label>
            {schedule.isDefault && <Badge>{t("availability.default")}</Badge>}
            <span className="av-title-spacer" />
            <OverflowMenu label={t("availability.menu")} items={menu} />
          </div>
          {nameInvalid && (
            <span className="field-error" role="alert">
              <Icon name="alertCircle" size={14} />
              <span>{t("availability.problem.name")}</span>
            </span>
          )}
          <div className="av-meta-row">
            <div className="av-zone">
              <span className="sr-only">{t("time.timezone")}</span>
              <TimeZoneSelect
                value={form.timezone}
                onChange={(timezone) => setForm((f) => ({ ...f, timezone }))}
                showNow
              />
            </div>
            <p className="av-meta-hint">
              <Icon name="info" size={14} />
              <span>
                {schedule.isDefault
                  ? t("availability.defaultHint")
                  : t("availability.notDefaultHint")}
              </span>
            </p>
          </div>
          <ErrorNote error={side.error} />
        </div>

        <div className="av-weekly">
          <div className="av-weekly-head">
            <div>
              <h3>{t("availability.weekly.title")}</h3>
              <p className="muted small">{t("availability.weekly.hint")}</p>
            </div>
            <div className="av-week-total">
              {total > 0 ? (
                <>
                  <span className="figure-m">{formatHours(total)}</span>
                  <span className="muted xsmall">{t("availability.weekly.perWeek")}</span>
                </>
              ) : (
                <span className="muted xsmall">{t("availability.summary.none")}</span>
              )}
            </div>
          </div>
          <WeeklyHours
            days={form.days}
            baseline={baseline.days}
            onChange={(days) => setForm((f) => ({ ...f, days }))}
          />
        </div>
        {showProblem &&
          problemText &&
          (problem?.kind === "timezone" || problem?.kind === "override") && (
            <Alert tone="danger">{problemText}</Alert>
          )}
        <ErrorNote error={save.error} />
      </div>

      <div className="av-side">
        <WeekGlance form={form} />
        <DateOverrides
          overrides={form.overrides}
          zone={form.timezone || me.timezone}
          days={form.days}
          invalidDate={problem?.kind === "override" ? problem.date : undefined}
          update={(fn) => setForm((f) => ({ ...f, overrides: fn(f.overrides) }))}
        />
      </div>

      <SaveCapsule
        dirty={dirty}
        saving={save.busy}
        onSave={onSave}
        onDiscard={() => {
          setForm(baseline);
          setShowProblem(false);
          save.setError(undefined);
        }}
        error={Boolean(save.error) || (showProblem && Boolean(problem))}
        message={
          save.error
            ? t("state.saveFailed")
            : showProblem && problem
              ? t("availability.unsaved.fix")
              : changedText
        }
      />
    </>
  );
}
