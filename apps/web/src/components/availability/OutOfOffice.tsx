import type { OutOfOffice, OutOfOfficeInput, UserSummary } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useState } from "react";
import { api } from "../../api";
import { plural, type TFunction, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Avatar,
  Button,
  Empty,
  ErrorNote,
  Field,
  OverflowMenu,
  Sheet,
  Skeleton,
  Switch,
  useAction,
  useConfirm,
  useToast,
} from "../ui";
import { MonthPicker } from "./MonthPicker";
import { type AwayView, awayView, capFirst } from "./schedulePreview";
import { TimeSelect } from "./time";
import { UserPicker } from "./UserPicker";

/**
 * "Mon 9 Nov to Thu 12 Nov 2026", "Thursday 24 December 2026",
 * "Wed 4 Nov, 10:00 to 12:30".
 */
function rangeText(v: AwayView, t: TFunction, hour12: boolean): string {
  const { start: s, end: e, lastDay } = v;
  const year = s.hasSame(DateTime.now(), "year") && lastDay.hasSame(s, "year") ? "" : " yyyy";
  const time = timeFormat(hour12);
  if (v.allDay) {
    return lastDay.hasSame(s, "day")
      ? s.toFormat(`cccc d LLLL${year}`)
      : t("availability.when.days", {
          from: s.toFormat("ccc d LLL"),
          to: lastDay.toFormat(`ccc d LLL${year}`),
        });
  }
  if (e.hasSame(s, "day")) {
    return t("availability.when.times", {
      day: s.toFormat(`ccc d LLL${year}`),
      from: s.toFormat(time),
      to: e.toFormat(time),
    });
  }
  const fmt = `ccc d LLL, ${time}`;
  return t("availability.when.days", { from: s.toFormat(fmt), to: e.toFormat(fmt) });
}

function durationText(v: AwayView, t: TFunction): string {
  if (v.allDay) return plural(t, "time.days", Math.round(v.end.diff(v.start, "days").days));
  return v.minutes < 1440
    ? formatDuration(t, v.minutes)
    : plural(t, "time.days", Math.round(v.minutes / 1440));
}

/** Numbers in the figure font, units in the text font: "4 days", "1 h 30 min". */
function Figures({ text }: { text: string }) {
  return (
    <span className="av-figures">
      {text.split(/(\d+(?:[.,]\d+)?)/).map((part, i) =>
        /^\d/.test(part) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
          <span key={i} className="figure-s">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  );
}

/** "Back on Mon 26 Oct" or "Back at 12:30". */
export function backText(v: AwayView, t: TFunction, hour12: boolean): string {
  if (v.allDay) return t("availability.ooo.backOn", { date: v.end.toFormat("ccc d LLL") });
  if (v.end.hasSame(DateTime.now().setZone(v.end.zone), "day"))
    return t("availability.ooo.backAt", { time: v.end.toFormat(timeFormat(hour12)) });
  return t("availability.ooo.backOn", {
    date: v.end.toFormat(`ccc d LLL, ${timeFormat(hour12)}`),
  });
}

/** Time away: away now, upcoming by month, ended folded away; composed in a sheet. */
export function OutOfOfficeTab({
  entries,
  error,
  loading,
  reload,
}: {
  entries: OutOfOffice[] | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useAction();
  const [editing, setEditing] = useState<OutOfOffice | "new" | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const zone = me.timezone;
  const hour12 = me.timeFormat === 12;
  const now = DateTime.now();

  const views = (entries ?? [])
    .map((o) => awayView(o, zone, now))
    .sort((a, b) => a.start.toMillis() - b.start.toMillis());
  const current = views.filter((v) => v.status === "now");
  const upcoming = views.filter((v) => v.status === "upcoming");
  const ended = views.filter((v) => v.status === "ended").reverse();

  async function onDelete(v: AwayView) {
    const redirectUser = v.entry.redirectUser;
    const ok = await confirm({
      title: t("availability.ooo.deleteTitle", { range: rangeText(v, t, hour12) }),
      consequences: [
        { icon: "calendar", text: t("availability.ooo.deleteMessage") },
        ...(redirectUser
          ? [
              {
                icon: "arrowRight" as const,
                text: t("availability.ooo.deleteRedirect", { name: redirectUser.name }),
              },
            ]
          : []),
      ],
      confirmLabel: t("availability.ooo.deleteConfirm"),
    });
    if (!ok) return;
    const done = await remove.run(async () => {
      await api.deleteOutOfOffice(v.entry.id);
      return true;
    });
    if (done) {
      toast(t("availability.ooo.deleted"), "success");
      reload();
    }
  }

  const menu = (v: AwayView) => (
    <OverflowMenu
      label={t("availability.ooo.actions", { range: rangeText(v, t, hour12) })}
      items={[
        { label: t("action.edit"), icon: "edit", onSelect: () => setEditing(v.entry) },
        {
          label: t("action.remove"),
          icon: "trash",
          danger: true,
          divider: true,
          disabled: remove.busy,
          onSelect: () => void onDelete(v),
        },
      ]}
    />
  );

  const redirect = (u: UserSummary) => (
    <span className="av-redirect" title={t("availability.ooo.redirectsTo", { name: u.name })}>
      <Icon name="arrowRight" size={14} />
      <Avatar name={u.name} image={u.image} size="xs" />
      <span className="truncate">
        <span className="sr-only">{t("availability.ooo.redirectsToLead")} </span>
        {u.name}
      </span>
    </span>
  );

  const row = (v: AwayView) => (
    <li key={v.entry.id} className={`av-away-row${v.status === "ended" ? " past" : ""}`}>
      <button type="button" className="av-away-main" onClick={() => setEditing(v.entry)}>
        <span className="av-date-tile" aria-hidden="true">
          <span className="mon">{v.start.toFormat("LLL")}</span>
          <span className="day figure">{v.start.day}</span>
        </span>
        <span className="av-away-text">
          <span className="title">{capFirst(rangeText(v, t, hour12))}</span>
          <span className="meta">
            <Figures text={durationText(v, t)} />
            {v.entry.reason && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="truncate">{v.entry.reason}</span>
              </>
            )}
          </span>
        </span>
      </button>
      <div className="av-away-trail">
        {v.entry.redirectUser && redirect(v.entry.redirectUser)}
        {menu(v)}
      </div>
    </li>
  );

  // Upcoming grouped by the month they start in.
  const months: { key: string; label: string; items: AwayView[] }[] = [];
  for (const v of upcoming) {
    const key = v.start.toFormat("yyyy-LL");
    const group = months.find((m) => m.key === key);
    if (group) group.items.push(v);
    else months.push({ key, label: v.start.toFormat("LLLL yyyy"), items: [v] });
  }

  const addButton = (
    <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
      {t("availability.ooo.add")}
    </Button>
  );

  // The empty state carries its own add button; every other state shows it in the head.
  const showsEmpty = !(loading && !entries) && !(error && !entries) && views.length === 0;

  let body: ReactNode;
  if (loading && !entries) {
    body = (
      <div className="card av-away-list" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="av-away-skeleton">
            <Skeleton width={40} height={44} radius={8} />
            <div className="grow stack-sm">
              <Skeleton height={16} width={`${60 - i * 10}%`} />
              <Skeleton height={12} width="30%" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (error && !entries) {
    body = <ErrorNote title={t("availability.ooo.loadError")} error={error} onRetry={reload} />;
  } else if (views.length === 0) {
    body = (
      <div className="card">
        <Empty icon="palm" title={t("availability.ooo.emptyTitle")} action={addButton}>
          {t("availability.ooo.emptyBody")}
        </Empty>
      </div>
    );
  } else {
    body = (
      <div className="stack-lg">
        {current.map((v) => (
          <section
            key={v.entry.id}
            className="card av-away-now"
            aria-label={t("availability.ooo.status.now")}
          >
            <span className="icon-tile lg" aria-hidden="true">
              <Icon name="palm" size={20} />
            </span>
            <div className="av-away-now-text">
              <span className="overline">{t("availability.ooo.status.now")}</span>
              <span className="t-display-m">{backText(v, t, hour12)}</span>
              <span className="muted small">
                {capFirst(rangeText(v, t, hour12))}
                {v.entry.reason && ` · ${v.entry.reason}`}
              </span>
              {v.entry.redirectUser && (
                <span className="av-away-now-redirect">
                  <Avatar
                    name={v.entry.redirectUser.name}
                    image={v.entry.redirectUser.image}
                    size="xs"
                  />
                  {t("availability.ooo.redirectsTo", { name: v.entry.redirectUser.name })}
                </span>
              )}
            </div>
            <div className="av-away-now-actions">
              <Button size="sm" icon="edit" onClick={() => setEditing(v.entry)}>
                {t("action.edit")}
              </Button>
              {menu(v)}
            </div>
          </section>
        ))}

        <section aria-labelledby="av-upcoming">
          <h3 id="av-upcoming" className="av-group-title">
            {t("availability.ooo.status.upcoming")}
            {upcoming.length > 0 && <span className="count">{upcoming.length}</span>}
          </h3>
          {upcoming.length === 0 ? (
            <p className="muted small">{t("availability.ooo.nothingPlanned")}</p>
          ) : (
            <div className="card av-away-list">
              {months.map((m) => (
                <div key={m.key}>
                  <div className="av-month-label overline">{m.label}</div>
                  <ul>{m.items.map(row)}</ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {ended.length > 0 && (
          <section className="av-past">
            <button
              type="button"
              className="av-disclosure"
              aria-expanded={showEnded}
              onClick={() => setShowEnded((s) => !s)}
            >
              <span>
                {t("availability.ooo.status.ended")}
                <span className="count">{ended.length}</span>
              </span>
              <Icon name={showEnded ? "chevronUp" : "chevronDown"} size={14} />
            </button>
            {showEnded && (
              <div className="card av-away-list">
                <ul>{ended.map(row)}</ul>
              </div>
            )}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="av-away">
      <div className="av-tab-head">
        <div>
          <h2>{t("availability.ooo.title")}</h2>
          <p className="muted small">{t("availability.ooo.subtitle")}</p>
        </div>
        {!showsEmpty && addButton}
      </div>
      <ErrorNote error={remove.error} />
      {body}
      <p className="muted xsmall av-footnote">{t("availability.ooo.retention", { zone })}</p>
      {editing && (
        <OutOfOfficeSheet
          entry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(created) => {
            setEditing(null);
            toast(
              created ? t("availability.ooo.created") : t("availability.ooo.updated"),
              "success",
            );
            reload();
          }}
        />
      )}
    </div>
  );
}

function isMidnight(d: DateTime): boolean {
  return d.hour === 0 && d.minute === 0 && d.second === 0;
}

/** Compose or edit one time away entry: dates, times, reason and a colleague. */
function OutOfOfficeSheet({
  entry,
  onClose,
  onSaved,
}: {
  entry: OutOfOffice | null;
  onClose: () => void;
  onSaved: (created: boolean) => void;
}) {
  const t = useT();
  const me = useMe();
  const zone = me.timezone;
  const action = useAction();
  const today = DateTime.now().setZone(zone).toISODate() ?? "";

  const initial = (() => {
    if (!entry) {
      return {
        allDay: true,
        startDate: today,
        endDate: today,
        startTime: 9 * 60,
        endTime: 17 * 60,
      };
    }
    const s = DateTime.fromISO(entry.start, { zone });
    const e = DateTime.fromISO(entry.end, { zone });
    const allDay = isMidnight(s) && isMidnight(e);
    return {
      allDay,
      startDate: s.toISODate() ?? "",
      endDate: (allDay ? e.minus({ days: 1 }) : e).toISODate() ?? "",
      startTime: allDay ? 9 * 60 : s.hour * 60 + s.minute,
      endTime: allDay ? 17 * 60 : e.hour * 60 + e.minute,
    };
  })();

  const [allDay, setAllDay] = useState(initial.allDay);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [pickingEnd, setPickingEnd] = useState(false);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [reason, setReason] = useState(entry?.reason ?? "");
  const [redirect, setRedirect] = useState<UserSummary | null>(entry?.redirectUser ?? null);

  const start = startDate
    ? DateTime.fromISO(startDate, { zone }).plus({ minutes: allDay ? 0 : startTime })
    : null;
  const end = endDate
    ? allDay
      ? DateTime.fromISO(endDate, { zone }).plus({ days: 1 })
      : DateTime.fromISO(endDate, { zone }).plus({ minutes: endTime })
    : null;
  const rangeError = start && end && end <= start ? t("availability.ooo.endBeforeStart") : null;
  const valid = Boolean(start?.isValid && end?.isValid) && !rangeError;
  const preview =
    start && end && valid
      ? awayView(
          {
            id: "",
            start: start.toISO() ?? "",
            end: end.toISO() ?? "",
            reason: "",
            redirectUser: null,
          },
          zone,
          DateTime.now(),
        )
      : null;

  // First click picks the start, the second the end (or a new start if earlier).
  const pick = (iso: string) => {
    if (!pickingEnd || iso < startDate) {
      setStartDate(iso);
      setEndDate(iso);
      setPickingEnd(true);
    } else {
      setEndDate(iso);
      setPickingEnd(false);
    }
  };

  async function submit() {
    if (!start || !end || !valid) return;
    const body: OutOfOfficeInput = {
      start: start.toUTC().toISO() ?? "",
      end: end.toUTC().toISO() ?? "",
      reason: reason.trim(),
      redirectUserId: redirect?.id ?? null,
    };
    const ok = await action.run(async () => {
      if (entry) await api.updateOutOfOffice(entry.id, body);
      else await api.createOutOfOffice(body);
      return true;
    });
    if (ok) onSaved(!entry);
  }

  const hour12 = me.timeFormat === 12;
  const dayLabel = (iso: string) => (iso ? DateTime.fromISO(iso).toFormat("ccc d LLL yyyy") : "");

  return (
    <Sheet
      title={entry ? t("availability.ooo.editTitle") : t("availability.ooo.addTitle")}
      meta={t("availability.ooo.dialogHint", { zone: zone.replaceAll("_", " ") })}
      onClose={onClose}
      busy={action.busy}
      footer={
        <>
          <Button onClick={onClose} disabled={action.busy}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            title={!valid ? (rangeError ?? undefined) : undefined}
            loading={action.busy}
            onClick={submit}
          >
            {action.busy
              ? t("action.saving")
              : entry
                ? t("action.save")
                : t("availability.ooo.add")}
          </Button>
        </>
      }
    >
      <div className="av-sheet">
        <div className={`av-away-summary${rangeError ? " invalid" : ""}`} aria-live="polite">
          {rangeError ? (
            <span className="field-error" role="alert">
              <Icon name="alertCircle" size={14} />
              <span>{rangeError}</span>
            </span>
          ) : (
            preview && (
              <>
                <span className="t-display-l">
                  {t("availability.ooo.awayFor", { duration: durationText(preview, t) })}
                </span>
                <span className="muted small">{capFirst(rangeText(preview, t, hour12))}</span>
              </>
            )
          )}
        </div>

        <div className="av-allday">
          <span id="av-allday" className="strong">
            {t("availability.ooo.allDay")}
          </span>
          <Switch checked={allDay} onChange={setAllDay} label={t("availability.ooo.allDay")} />
        </div>

        <div className="av-range-pick">
          <MonthPicker
            start={startDate}
            end={endDate}
            today={today}
            onPick={pick}
            label={t("availability.ooo.dates")}
          />
          <div className="av-range-fields">
            <div className="av-range-end">
              <span className="field-label">{t("availability.ooo.start")}</span>
              <span className="figure">{dayLabel(startDate)}</span>
              {!allDay && (
                <TimeSelect
                  value={startTime}
                  max={1425}
                  label={t("availability.ooo.startTime")}
                  onChange={setStartTime}
                />
              )}
            </div>
            <div className="av-range-end">
              <span className="field-label">
                {allDay ? t("availability.ooo.lastDay") : t("availability.ooo.end")}
              </span>
              <span className="figure">{dayLabel(endDate)}</span>
              {!allDay && (
                <TimeSelect
                  value={endTime}
                  max={1425}
                  label={t("availability.ooo.endTime")}
                  invalid={Boolean(rangeError)}
                  onChange={setEndTime}
                />
              )}
            </div>
            <p className="muted xsmall">
              {pickingEnd ? t("availability.ooo.pickEnd") : t("availability.ooo.pickHint")}
            </p>
          </div>
        </div>

        <Field
          label={t("availability.ooo.reason")}
          optional
          hint={
            <span className="av-private">
              <Icon name="lock" size={12} />
              {t("availability.ooo.reasonHint")}
            </span>
          }
        >
          <textarea
            value={reason}
            maxLength={500}
            rows={2}
            placeholder={t("availability.ooo.reasonPlaceholder")}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>

        <div className="field">
          <span className="field-label">
            <span>
              {t("availability.ooo.redirect")}{" "}
              <span className="optional">{t("state.optional")}</span>
            </span>
          </span>
          <UserPicker value={redirect} onChange={setRedirect} excludeId={me.id} />
          {redirect ? (
            <span className="av-sheet-note">
              <Icon name="arrowRight" size={14} />
              {t("availability.ooo.redirectPreview", { name: redirect.name })}
            </span>
          ) : (
            <span className="hint">{t("availability.ooo.redirectHint")}</span>
          )}
        </div>

        <ErrorNote error={action.error} />
      </div>
    </Sheet>
  );
}
