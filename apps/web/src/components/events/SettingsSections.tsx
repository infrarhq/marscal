import type { HostInput, Schedule, TeamMember } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useId, useState } from "react";
import { Link } from "react-router";
import { plural, useT } from "../../i18n";
import { formatDuration, timeFormat, weekdays } from "../../lib/time";
import { useMe } from "../../session";
import { Icon, type IconName } from "../icons";
import {
  Alert,
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  Checkbox,
  ErrorNote,
  Field,
  IconButton,
  Input,
  OverflowMenu,
  SearchInput,
  Segmented,
  Skeleton,
  TimeZoneSelect,
  ToggleRow,
} from "../ui";
import { type SectionProps, SettingsGroup } from "./BasicsSection";
import {
  BUFFER_OPTIONS,
  hostNamer,
  INTERVAL_OPTIONS,
  minutesOf,
  rotationShares,
  type Unit,
} from "./eventForm";

/** Minutes from midnight as a time of day in the user's 12 or 24 hour clock. */
function useClock() {
  const me = useMe();
  const hour12 = me.timeFormat === 12;
  return (m: number) =>
    m >= 1440 && !hour12
      ? "24:00"
      : DateTime.fromObject({ hour: 0 }).plus({ minutes: m }).toFormat(timeFormat(hour12));
}

/** "Anna, Pieter and Luca" */
function joinNames(t: (k: string, v?: Record<string, string | number>) => string, names: string[]) {
  if (names.length <= 1) return names.join("");
  return t("events.list.and", {
    items: names.slice(0, -1).join(", "),
    last: names[names.length - 1] ?? "",
  });
}

function ErrorHint({ show, text }: { show: boolean; text: string }) {
  if (!show) return null;
  return (
    <span className="field-error" role="alert">
      <Icon name="alertCircle" size={14} />
      <span>{text}</span>
    </span>
  );
}

/** A number plus a unit (minutes, hours, days), shared by notice and cancellation. */
function UnitInput({
  value,
  unit,
  onChange,
  label,
  invalid,
}: {
  value: string;
  unit: Unit;
  onChange: (v: { value?: string; unit?: Unit }) => void;
  label: string;
  invalid?: boolean;
}) {
  const t = useT();
  return (
    <div className="ev-inline">
      <Input
        className="ev-num"
        type="number"
        min={0}
        inputMode="numeric"
        value={value}
        aria-label={label}
        invalid={invalid}
        onChange={(e) => onChange({ value: e.target.value })}
      />
      <select
        value={unit}
        aria-label={t("events.unit.label")}
        onChange={(e) => onChange({ unit: e.target.value as Unit })}
      >
        <option value="minutes">{t("events.unit.minutes")}</option>
        <option value="hours">{t("events.unit.hours")}</option>
        <option value="days">{t("events.unit.days")}</option>
      </select>
    </div>
  );
}

/** "2 h", "3 d", "45 min": compact spans for the visuals. */
export function shortSpan(
  t: (k: string, v?: Record<string, string | number>) => string,
  m: number,
) {
  if (m > 0 && m % 1440 === 0) return t("events.short.days", { count: m / 1440 });
  return formatDuration(t, m);
}

export function LimitsSection({
  form,
  set,
  invalid,
  team,
  schedules,
  schedulesLoading,
}: SectionProps & {
  team: boolean;
  schedules: Schedule[] | undefined;
  schedulesLoading: boolean;
}) {
  const t = useT();
  const defaultSchedule = schedules?.find((s) => s.isDefault);
  const selected = form.scheduleId
    ? schedules?.find((s) => s.id === form.scheduleId)
    : defaultSchedule;
  const missing = Boolean(
    form.scheduleId && schedules && !schedules.some((s) => s.id === form.scheduleId),
  );
  const minutesLabel = (m: number) => (m === 0 ? t("events.limits.none") : formatDuration(t, m));

  return (
    <div className="ev-blocks">
      <SettingsGroup
        title={t("events.limits.availabilityTitle")}
        description={t("events.limits.availabilityHint")}
      >
        {team ? (
          <div className="ev-static">
            <span className="field-label">{t("events.limits.schedule")}</span>
            <span className="ev-static-value">
              <Icon name="users" size={16} />
              {t("events.limits.scheduleTeamValue")}
            </span>
            <span className="hint">{t("events.limits.scheduleTeam")}</span>
          </div>
        ) : (
          <Field
            label={t("events.limits.schedule")}
            hint={t("events.limits.scheduleHint")}
            labelEnd={
              <Link
                className="small"
                to={selected ? `/app/availability?schedule=${selected.id}` : "/app/availability"}
              >
                {t("events.limits.editSchedules")}
              </Link>
            }
          >
            {schedulesLoading && !schedules ? (
              <Skeleton height={36} />
            ) : (
              <select
                value={form.scheduleId}
                aria-invalid={missing || undefined}
                onChange={(e) => set({ scheduleId: e.target.value })}
              >
                <option value="">
                  {defaultSchedule
                    ? t("events.limits.defaultScheduleNamed", { name: defaultSchedule.name })
                    : t("events.limits.defaultSchedule")}
                </option>
                {(schedules ?? [])
                  .filter((s) => !s.isDefault)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                {missing && (
                  <option value={form.scheduleId}>{t("events.limits.unknownSchedule")}</option>
                )}
              </select>
            )}
          </Field>
        )}
        {missing && (
          <Alert tone="warning" title={t("events.limits.unknownSchedule")}>
            {t("events.limits.unknownScheduleHint")}
          </Alert>
        )}
        {!team && selected && <WeekStrip schedule={selected} />}

        <Field
          label={t("events.limits.notice")}
          hint={t("events.limits.noticeHint")}
          error={invalid.has("notice") ? t("events.error.notice") : undefined}
        >
          <UnitInput
            value={form.noticeValue}
            unit={form.noticeUnit}
            label={t("events.limits.notice")}
            invalid={invalid.has("notice")}
            onChange={(v) =>
              set({
                noticeValue: v.value ?? form.noticeValue,
                noticeUnit: v.unit ?? form.noticeUnit,
              })
            }
          />
        </Field>
        <div className="field">
          <span className="field-label">{t("events.limits.window")}</span>
          <div className="ev-inline wrap">
            <Segmented
              value={form.windowUnlimited ? "unlimited" : "days"}
              onChange={(v) => set({ windowUnlimited: v === "unlimited" })}
              label={t("events.limits.window")}
              options={[
                { value: "days", label: t("events.limits.windowDaysOption") },
                { value: "unlimited", label: t("events.limits.windowUnlimited") },
              ]}
            />
            {!form.windowUnlimited && (
              <Input
                className="ev-num ev-num-wide"
                type="number"
                min={1}
                max={730}
                inputMode="numeric"
                value={form.windowDays}
                aria-label={t("events.limits.window")}
                invalid={invalid.has("window")}
                suffix={t("events.limits.daysAhead")}
                onChange={(e) => set({ windowDays: e.target.value })}
              />
            )}
          </div>
          {invalid.has("window") ? (
            <ErrorHint show text={t("events.error.window")} />
          ) : (
            <span className="hint">{t("events.limits.windowHint")}</span>
          )}
        </div>
        <HorizonBar form={form} />
      </SettingsGroup>

      <SettingsGroup
        title={t("events.limits.spacingTitle")}
        description={t("events.limits.spacingHint")}
      >
        <div className="grid-2 ev-grid">
          <Field label={t("events.limits.bufferBefore")} hint={t("events.limits.buffersHint")}>
            <select
              value={form.bufferBefore}
              onChange={(e) => set({ bufferBefore: Number(e.target.value) })}
            >
              {withValue(BUFFER_OPTIONS, form.bufferBefore).map((m) => (
                <option key={m} value={m}>
                  {minutesLabel(m)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("events.limits.bufferAfter")}>
            <select
              value={form.bufferAfter}
              onChange={(e) => set({ bufferAfter: Number(e.target.value) })}
            >
              {withValue(BUFFER_OPTIONS, form.bufferAfter).map((m) => (
                <option key={m} value={m}>
                  {minutesLabel(m)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t("events.limits.interval")} hint={t("events.limits.intervalHint")}>
          <select
            value={form.slotInterval ?? ""}
            onChange={(e) => set({ slotInterval: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">
              {t("events.limits.intervalDefault", {
                duration: formatDuration(t, form.durationMinutes),
              })}
            </option>
            {withValue(INTERVAL_OPTIONS, form.slotInterval ?? undefined).map((m) => (
              <option key={m} value={m}>
                {t("events.limits.intervalEvery", { duration: formatDuration(t, m) })}
              </option>
            ))}
          </select>
        </Field>
        <SlotTimeline form={form} />
      </SettingsGroup>

      <SettingsGroup
        title={t("events.limits.policyTitle")}
        description={t("events.limits.policyHint")}
      >
        <div className="grid-2 ev-grid">
          <Field
            label={t("events.limits.perDay")}
            error={invalid.has("maxPerDay") ? t("events.error.maxPerDay") : undefined}
            hint={t("events.limits.maxHint")}
          >
            <Input
              type="number"
              min={1}
              max={1000}
              inputMode="numeric"
              value={form.maxPerDay}
              placeholder={t("events.limits.noLimit")}
              invalid={invalid.has("maxPerDay")}
              onChange={(e) => set({ maxPerDay: e.target.value })}
            />
          </Field>
          <Field
            label={t("events.limits.perWeek")}
            error={invalid.has("maxPerWeek") ? t("events.error.maxPerWeek") : undefined}
          >
            <Input
              type="number"
              min={1}
              max={5000}
              inputMode="numeric"
              value={form.maxPerWeek}
              placeholder={t("events.limits.noLimit")}
              invalid={invalid.has("maxPerWeek")}
              onChange={(e) => set({ maxPerWeek: e.target.value })}
            />
          </Field>
        </div>
        <Field
          label={t("events.limits.cancel")}
          hint={t("events.limits.cancelHint")}
          error={invalid.has("cancel") ? t("events.error.cancel") : undefined}
        >
          <UnitInput
            value={form.cancelValue}
            unit={form.cancelUnit}
            label={t("events.limits.cancel")}
            invalid={invalid.has("cancel")}
            onChange={(v) =>
              set({
                cancelValue: v.value ?? form.cancelValue,
                cancelUnit: v.unit ?? form.cancelUnit,
              })
            }
          />
        </Field>
      </SettingsGroup>
    </div>
  );
}

function withValue(options: number[], value: number | undefined): number[] {
  if (value === undefined || options.includes(value)) return options;
  return [...options, value].sort((a, b) => a - b);
}

/** The weekly hours of a schedule as seven small day bars (06:00 to 22:00). */
export function WeekStrip({ schedule }: { schedule: Schedule }) {
  const t = useT();
  const names = weekdays("short");
  const clock = useClock();
  const from = 360;
  const span = 960;
  return (
    <div
      className="ev-week"
      role="img"
      aria-label={t("events.limits.weekLabel", { name: schedule.name })}
    >
      {names.map((name, i) => {
        const ranges = schedule.rules.filter((r) => r.weekday === i + 1);
        return (
          <div key={name} className={`ev-week-day${ranges.length ? "" : " off"}`}>
            <span className="ev-week-name">{name.slice(0, 2)}</span>
            <span className="ev-week-track">
              {ranges.map((r) => (
                <span
                  key={r.startMinute}
                  className="ev-week-range"
                  style={{
                    left: `${(Math.max(0, r.startMinute - from) / span) * 100}%`,
                    width: `${((Math.min(from + span, r.endMinute) - Math.max(from, r.startMinute)) / span) * 100}%`,
                  }}
                  title={t("time.range", {
                    start: clock(r.startMinute),
                    end: clock(r.endMinute),
                  })}
                />
              ))}
            </span>
          </div>
        );
      })}
      <span className="ev-week-scale" aria-hidden="true">
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>22</span>
      </span>
    </div>
  );
}

/** From now to the end of the booking window, with the notice gap at the start. */
function HorizonBar({ form }: { form: SectionProps["form"] }) {
  const t = useT();
  const notice = minutesOf(form.noticeValue, form.noticeUnit);
  const windowDays = Number(form.windowDays);
  const validWindow = form.windowUnlimited || (Number.isInteger(windowDays) && windowDays > 0);
  if (notice === null || !validWindow) return null;
  const windowMinutes = form.windowUnlimited ? 60 * 1440 : windowDays * 1440;
  const gap = Math.min(0.5, Math.max(notice > 0 ? 0.04 : 0, notice / windowMinutes));
  return (
    <div className="ev-horizon" aria-hidden="true">
      <div className={`ev-horizon-track${form.windowUnlimited ? " open" : ""}`}>
        <span className="ev-horizon-gap" style={{ width: `${gap * 100}%` }} />
        <span className="ev-horizon-open" style={{ left: `${gap * 100}%` }} />
      </div>
      <div className="ev-horizon-labels">
        <span>{t("events.horizon.now")}</span>
        {notice > 0 && <span>{t("events.horizon.from", { span: shortSpan(t, notice) })}</span>}
        <span className="end figure-s">
          {form.windowUnlimited
            ? t("events.horizon.noEnd")
            : t("events.horizon.until", { count: windowDays })}
        </span>
      </div>
    </div>
  );
}

/**
 * What one booking does to the next start: the meeting, its buffers and the
 * next start time on the grid, from 09:00 as an example.
 */
function SlotTimeline({ form }: { form: SectionProps["form"] }) {
  const t = useT();
  const clock = useClock();
  const d = form.durationMinutes;
  if (!Number.isInteger(d) || d < 5) return null;
  const step = form.slotInterval ?? d;
  const start = 540;
  const busyEnd = start + d + form.bufferAfter;
  let next = start + step;
  while (next - form.bufferBefore < busyEnd) next += step;
  const viewStart = start - form.bufferBefore - 15;
  const viewEnd = next + d + 15;
  const span = viewEnd - viewStart;
  const pos = (m: number) => `${((m - viewStart) / span) * 100}%`;
  const width = (m: number) => `${(m / span) * 100}%`;
  return (
    <div className="ev-timeline">
      <div className="ev-timeline-track" aria-hidden="true">
        {form.bufferBefore > 0 && (
          <span
            className="ev-tl-buffer"
            style={{ left: pos(start - form.bufferBefore), width: width(form.bufferBefore) }}
          />
        )}
        <span className="ev-tl-booked" style={{ left: pos(start), width: width(d) }}>
          <span className="truncate">{t("events.timeline.booked")}</span>
        </span>
        {form.bufferAfter > 0 && (
          <span
            className="ev-tl-buffer"
            style={{ left: pos(start + d), width: width(form.bufferAfter) }}
          />
        )}
        <span className="ev-tl-next" style={{ left: pos(next), width: width(d) }}>
          <span className="truncate">{t("events.timeline.next")}</span>
        </span>
        {[start, next].map((m) => (
          <span key={m} className="ev-tl-tick" style={{ left: pos(m) }}>
            <span className="figure-s">{clock(m)}</span>
          </span>
        ))}
      </div>
      <p className="small muted">
        {t("events.timeline.sentence", {
          start: clock(start),
          next: clock(next),
        })}
      </p>
    </div>
  );
}

type Format = "single" | "seats";

export function AdvancedSection({ form, set, invalid }: SectionProps) {
  const t = useT();
  const seats = form.seatsEnabled;
  const format: Format = seats ? "seats" : "single";
  const setFormat = (f: Format) => set({ seatsEnabled: f === "seats" });
  const formats: { value: Format; icon: IconName }[] = [
    { value: "single", icon: "user" },
    { value: "seats", icon: "users" },
  ];
  const recurCount = Number(form.recurMax);
  return (
    <div className="ev-blocks">
      <SettingsGroup
        title={t("events.advanced.whoTitle")}
        description={t("events.advanced.whoHint")}
      >
        <ToggleRow
          title={t("events.advanced.confirmation")}
          description={
            seats
              ? t("events.advanced.groupConfirmationHint")
              : t("events.advanced.confirmationHint")
          }
          checked={form.requiresConfirmation}
          onChange={(requiresConfirmation) => set({ requiresConfirmation })}
        />
      </SettingsGroup>

      <SettingsGroup
        title={t("events.advanced.formatTitle")}
        description={t("events.advanced.formatHint")}
      >
        <div className="ev-options" role="radiogroup" aria-label={t("events.advanced.formatTitle")}>
          {formats.map((f) => (
            // biome-ignore lint/a11y/useSemanticElements: option cards drawn as buttons
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={format === f.value}
              className="ev-option"
              onClick={() => setFormat(f.value)}
            >
              <span className="ev-option-top">
                <span className="icon-tile">
                  <Icon name={f.icon} size={16} />
                </span>
                <span className="ev-radio" aria-hidden="true" />
              </span>
              <span className="label">{t(`events.advanced.format.${f.value}`)}</span>
              <span className="desc">{t(`events.advanced.format.${f.value}Hint`)}</span>
            </button>
          ))}
        </div>
        {format === "seats" && (
          <div className="ev-extra-panel">
            <Field
              label={t("events.advanced.seatsCount")}
              error={invalid.has("seats") ? t("events.error.seats") : undefined}
            >
              <Input
                className="ev-num"
                type="number"
                min={2}
                max={1000}
                inputMode="numeric"
                value={form.seats}
                invalid={invalid.has("seats")}
                suffix={t("events.advanced.seatsUnit")}
                onChange={(e) => set({ seats: e.target.value })}
              />
            </Field>
            <Checkbox
              checked={form.seatsShowAttendees}
              onChange={(seatsShowAttendees) => set({ seatsShowAttendees })}
              label={t("events.advanced.showAttendees")}
              description={t("events.advanced.showAttendeesHint")}
            />
          </div>
        )}
        <ToggleRow
          title={t("events.advanced.guestsAdd")}
          description={
            seats ? t("events.advanced.guestsAddSeatsHint") : t("events.advanced.guestsAddHint")
          }
          checked={!seats && form.guestsCanAddAttendees}
          disabled={seats}
          onChange={(guestsCanAddAttendees) => set({ guestsCanAddAttendees })}
        />
        <ToggleRow
          title={t("events.advanced.format.recurring")}
          description={t("events.advanced.format.recurringHint")}
          checked={form.recurringEnabled}
          onChange={(recurringEnabled) => set({ recurringEnabled })}
        />
        {form.recurringEnabled && (
          <div className="ev-extra-panel">
            <div className="ev-inline wrap">
              <span className="small strong">{t("events.advanced.repeatsEvery")}</span>
              <Segmented
                size="sm"
                value={form.recurInterval}
                onChange={(recurInterval) => set({ recurInterval })}
                label={t("events.advanced.repeatsEvery")}
                options={[
                  { value: "week", label: t("events.advanced.week") },
                  { value: "month", label: t("events.advanced.month") },
                ]}
              />
              <span className="small strong">{t("events.advanced.upTo")}</span>
              <Input
                className="ev-num"
                type="number"
                min={2}
                max={52}
                inputMode="numeric"
                value={form.recurMax}
                aria-label={t("events.advanced.occurrences")}
                invalid={invalid.has("recurMax")}
                suffix={t("events.advanced.occurrences")}
                onChange={(e) => set({ recurMax: e.target.value })}
              />
            </div>
            <ErrorHint show={invalid.has("recurMax")} text={t("events.error.recurMax")} />
            {Number.isInteger(recurCount) && recurCount >= 2 && recurCount <= 52 && (
              <p className="small muted">
                {t(`events.advanced.recurSentence.${form.recurInterval}`, { count: recurCount })}
              </p>
            )}
            {seats && <p className="small muted">{t("events.advanced.seatsSeries")}</p>}
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title={t("events.advanced.tzTitle")} description={t("events.advanced.tzHint")}>
        <ToggleRow
          title={t("events.advanced.lockTz")}
          description={t("events.advanced.lockTzHint")}
          checked={form.lockTimezone}
          onChange={(lockTimezone) => set({ lockTimezone })}
        />
        {form.lockTimezone && (
          <div className="ev-extra-panel">
            <TimeZoneSelect
              value={form.lockedTimezone}
              onChange={(lockedTimezone) => set({ lockedTimezone })}
            />
            <ErrorHint show={invalid.has("lockedTimezone")} text={t("events.error.timezone")} />
          </div>
        )}
        <ToggleRow
          title={t("events.advanced.redirect")}
          description={t("events.advanced.redirectHint")}
          checked={form.redirectEnabled}
          onChange={(redirectEnabled) => set({ redirectEnabled })}
        />
        {form.redirectEnabled && (
          <div className="ev-extra-panel">
            <Field
              label={t("events.advanced.redirectUrl")}
              error={invalid.has("redirectUrl") ? t("events.error.url") : undefined}
            >
              <Input
                type="url"
                icon="external"
                value={form.redirectUrl}
                placeholder="https://"
                invalid={invalid.has("redirectUrl")}
                onChange={(e) => set({ redirectUrl: e.target.value })}
              />
            </Field>
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}

const PRIORITIES = [4, 3, 2, 1, 0];

/** Weight stepper: minus, value, plus. */
function Stepper({
  value,
  onChange,
  label,
  min,
  max,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  min: number;
  max: number;
}) {
  const t = useT();
  return (
    <span className="ev-stepper">
      <IconButton
        icon="minus"
        size="sm"
        label={t("events.hosts.less", { label })}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      />
      <input
        type="number"
        min={min}
        max={max}
        inputMode="numeric"
        value={value}
        aria-label={label}
        aria-invalid={value < min || value > max || undefined}
        onChange={(e) => onChange(Math.round(Number(e.target.value)))}
      />
      <IconButton
        icon="plus"
        size="sm"
        label={t("events.hosts.more", { label })}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      />
    </span>
  );
}

export function HostsSection({
  form,
  set,
  invalid,
  members,
  membersError,
  membersLoading,
  onRetry,
  meId,
  savedNames,
}: SectionProps & {
  members: TeamMember[] | undefined;
  membersError: unknown;
  membersLoading: boolean;
  onRetry: () => void;
  meId: string;
  /** Host names from the saved event, for hosts who have left the team. */
  savedNames?: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const searchId = useId();
  const [query, setQuery] = useState("");
  const rr = form.schedulingType === "round_robin";
  const hostOf = (id: string) => form.hosts.find((h) => h.userId === id);
  const updateHost = (id: string, patch: Partial<HostInput>) =>
    set({ hosts: form.hosts.map((h) => (h.userId === id ? { ...h, ...patch } : h)) });
  const toggle = (id: string, on: boolean) =>
    set({
      hosts: on
        ? [...form.hosts, { userId: id, role: rr ? "pooled" : "fixed", priority: 2, weight: 1 }]
        : form.hosts.filter((h) => h.userId !== id),
    });
  const allSelected =
    members !== undefined && members.length > 0 && members.every((m) => hostOf(m.user.id));
  const shares = rotationShares(form.hosts);
  const q = query.trim().toLowerCase();
  const shown = (members ?? []).filter(
    (m) => !q || `${m.user.name} ${m.user.email}`.toLowerCase().includes(q),
  );
  const hostCount = (members ?? []).filter((m) => hostOf(m.user.id)).length;
  // Hosts who have left the team: the API refuses to save them, so say who
  // they are and offer to remove them.
  const stale = members
    ? form.hosts.filter((h) => !members.some((m) => m.user.id === h.userId))
    : [];
  const staleName = hostNamer(undefined, savedNames, t("events.hosts.formerMember"));
  // Rows are grouped by who hosted when the section opened, so a row never
  // jumps away (and loses focus) while its checkbox is toggled.
  const [initialHosts] = useState(() => new Set(form.hosts.map((h) => h.userId)));
  const [showOthers, setShowOthers] = useState(false);
  const grouped = initialHosts.size > 0;
  const firstGroup = grouped ? shown.filter((m) => initialHosts.has(m.user.id)) : shown;
  const others = grouped ? shown.filter((m) => !initialHosts.has(m.user.id)) : [];
  const othersOpen = showOthers || q !== "" || others.some((m) => hostOf(m.user.id));

  const renderRow = (m: TeamMember, inOthers: boolean) => {
    const host = hostOf(m.user.id);
    const share = host ? shares.get(m.user.id) : undefined;
    return (
      <div key={m.user.id} className={`ev-host${host ? "" : " off"}`}>
        <label className="ev-host-who">
          <input
            type="checkbox"
            checked={Boolean(host)}
            onChange={(e) => toggle(m.user.id, e.target.checked)}
            aria-label={t("events.hosts.pick", { name: m.user.name })}
          />
          <Avatar name={m.user.name} image={m.user.image} size="md" />
          <span className="ev-host-meta">
            <span className="strong truncate">
              {m.user.name}
              {m.user.id === meId && <span className="muted"> {t("events.hosts.you")}</span>}
            </span>
            <span className="muted xsmall truncate">{m.user.email}</span>
          </span>
        </label>
        <span className="ev-host-end">
          {!host ? (
            !inOthers && <span className="muted small">{t("events.hosts.notHosting")}</span>
          ) : !rr ? (
            <Badge>{t("events.hosts.attends")}</Badge>
          ) : host.role === "pooled" ? (
            <ShareCell share={share ?? null} />
          ) : (
            <span className="ev-host-fixed muted small">
              <Icon name="check" size={14} />
              {t("events.hosts.fixed")}
            </span>
          )}
          {host && rr && (
            <OverflowMenu
              label={t("events.hosts.role", { name: m.user.name })}
              items={[
                host.role === "pooled"
                  ? {
                      label: t("events.hosts.setFixed"),
                      icon: "users",
                      onSelect: () => updateHost(m.user.id, { role: "fixed" }),
                    }
                  : {
                      label: t("events.hosts.setPooled"),
                      icon: "repeat",
                      onSelect: () => updateHost(m.user.id, { role: "pooled" }),
                    },
                {
                  label: t("events.hosts.remove"),
                  icon: "x",
                  divider: true,
                  onSelect: () => toggle(m.user.id, false),
                },
              ]}
            />
          )}
        </span>
        {host && rr && host.role === "pooled" && (
          <div className="ev-host-ctl">
            <label className="ev-host-field">
              <span>{t("events.hosts.priority")}</span>
              <select
                value={host.priority ?? 2}
                aria-label={t("events.hosts.priorityOf", { name: m.user.name })}
                onChange={(e) => updateHost(m.user.id, { priority: Number(e.target.value) })}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`events.hosts.priority${p}`)}
                  </option>
                ))}
              </select>
            </label>
            <span className="ev-host-field">
              <span aria-hidden="true">{t("events.hosts.weight")}</span>
              <Stepper
                value={host.weight ?? 1}
                min={1}
                max={100}
                label={t("events.hosts.weightOf", { name: m.user.name })}
                onChange={(weight) => updateHost(m.user.id, { weight })}
              />
            </span>
          </div>
        )}
      </div>
    );
  };
  const hostsError = invalid.has("hosts")
    ? form.hosts.length === 0
      ? t("events.error.noHosts")
      : rr && !form.hosts.some((h) => h.role === "pooled")
        ? t("events.error.noPool")
        : t("events.error.weight")
    : null;

  return (
    <div className="ev-blocks">
      <SettingsGroup
        title={t("events.hosts.assignment")}
        description={t("events.hosts.assignmentHint")}
      >
        <Segmented
          value={form.schedulingType}
          label={t("events.hosts.assignment")}
          onChange={(type) =>
            set({
              schedulingType: type,
              hosts:
                type === "round_robin" && !form.hosts.some((h) => h.role === "pooled")
                  ? form.hosts.map((h) => ({ ...h, role: "pooled" as const }))
                  : form.hosts,
            })
          }
          options={[
            { value: "collective", label: t("events.hosts.collective") },
            { value: "round_robin", label: t("events.hosts.round_robin") },
          ]}
        />
        <p className="small text-2">{t(`events.hosts.${form.schedulingType}Hint`)}</p>
      </SettingsGroup>

      <SettingsGroup
        title={
          <>
            {t("events.hosts.title")}
            {members && members.length > 0 && (
              <span className="ev-count figure-s">
                {t("events.hosts.count", { count: hostCount, total: members.length })}
              </span>
            )}
          </>
        }
        description={rr ? t("events.hosts.rrHint") : t("events.hosts.membersHint")}
        aside={
          members && members.length > 0 ? (
            <button
              type="button"
              className="link-btn small"
              onClick={() =>
                set({
                  hosts: allSelected
                    ? []
                    : members.map(
                        (m) =>
                          hostOf(m.user.id) ?? {
                            userId: m.user.id,
                            role: rr ? "pooled" : "fixed",
                            priority: 2,
                            weight: 1,
                          },
                      ),
                })
              }
            >
              {allSelected ? t("events.hosts.clear") : t("events.hosts.selectAll")}
            </button>
          ) : undefined
        }
      >
        {hostsError && <Alert tone="danger">{hostsError}</Alert>}
        {stale.length > 0 && (
          <Alert tone="warning" title={plural(t, "events.hosts.stale.title", stale.length)}>
            <p>
              {plural(t, "events.hosts.stale.body", stale.length, {
                names: joinNames(
                  t,
                  stale.map((h) => staleName(h.userId)),
                ),
              })}
            </p>
            {/* In the body, not the side slot: it keeps the text readable on phones. */}
            <Button
              size="sm"
              className="ev-stale-remove"
              onClick={() =>
                set({
                  hosts: form.hosts.filter((h) => !stale.some((s) => s.userId === h.userId)),
                })
              }
            >
              {t("events.hosts.stale.remove")}
            </Button>
          </Alert>
        )}
        {membersLoading && !members ? (
          <div className="ev-hosts card" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="ev-host">
                <span className="ev-host-who">
                  <Skeleton height={32} width={32} radius="50%" />
                  <span className="ev-host-meta stack-sm" style={{ flex: 1 }}>
                    <Skeleton height={14} width="40%" />
                    <Skeleton height={12} width="55%" />
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : membersError ? (
          <ErrorNote error={membersError} onRetry={onRetry} />
        ) : !members || members.length === 0 ? (
          <p className="qb-empty">{t("events.hosts.noMembers")}</p>
        ) : (
          <>
            {members.length > 6 && (
              <SearchInput
                id={searchId}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("events.hosts.search")}
                aria-label={t("events.hosts.search")}
              />
            )}
            <div className="ev-hosts card">
              {shown.length === 0 && (
                <p className="ev-host-empty small muted">
                  {t("events.hosts.noMatch", { query: query.trim() })}
                </p>
              )}
              {firstGroup.map((m) => renderRow(m, false))}
              {others.length > 0 && (
                <div className="ev-hosts-group">
                  <span className="strong">{t("events.hosts.notHosting")}</span>
                  {!othersOpen && (
                    <>
                      <AvatarGroup people={others.map((m) => m.user)} size="xs" max={3} />
                      <span className="truncate muted">
                        {joinNames(
                          t,
                          others.map((m) => m.user.name),
                        )}
                      </span>
                    </>
                  )}
                  {q === "" && !others.some((m) => hostOf(m.user.id)) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconEnd={othersOpen ? "chevronUp" : "chevronDown"}
                      aria-expanded={othersOpen}
                      onClick={() => setShowOthers(!othersOpen)}
                    >
                      {othersOpen
                        ? t("events.hosts.hideOthers")
                        : t("events.hosts.showOthers", { count: others.length })}
                    </Button>
                  )}
                </div>
              )}
              {othersOpen && others.map((m) => renderRow(m, true))}
              {rr && (
                <p className="ev-host-foot">
                  <Icon name="info" size={14} />
                  {t("events.hosts.weightHint")}
                </p>
              )}
            </div>
          </>
        )}
      </SettingsGroup>
    </div>
  );
}

function ShareCell({ share }: { share: number | null }) {
  const t = useT();
  if (share === null)
    return (
      <span className="ev-share backup muted small">
        <Icon name="shield" size={14} />
        {t("events.hosts.backup")}
      </span>
    );
  return (
    <span className="ev-share">
      <span className="ev-share-track" aria-hidden="true">
        <span style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      <span className="figure-s">{Math.round(share * 100)}%</span>
    </span>
  );
}
