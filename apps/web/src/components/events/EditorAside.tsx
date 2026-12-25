import type { Schedule, TeamMember } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useMemo, useState } from "react";
import { type TFunction, useT } from "../../i18n";
import { formatDuration, timeFormat, weekdays } from "../../lib/time";
import { QuestionPreview } from "../forms/QuestionBuilder";
import { Icon, type IconName } from "../icons";
import { Avatar, AvatarGroup, IconButton, Skeleton } from "../ui";
import {
  allDurations,
  type EditorTab,
  type EventForm,
  eventColorVars,
  hostImage,
  hostNamer,
  type LocationKind,
  minutesOf,
  rotationShares,
} from "./eventForm";

const LOCATION_ICON: Record<LocationKind, IconName> = {
  video: "video",
  google_meet: "video",
  microsoft_teams: "video",
  link: "link",
  in_person: "pin",
  phone: "phone",
};

function joinList(t: TFunction, items: string[]): string {
  if (items.length <= 1) return items.join("");
  return t("events.list.and", {
    items: items.slice(0, -1).join(", "),
    last: items[items.length - 1] ?? "",
  });
}
function joinOr(t: TFunction, items: string[]): string {
  if (items.length <= 1) return items.join("");
  return t("events.list.or", {
    items: items.slice(0, -1).join(", "),
    last: items[items.length - 1] ?? "",
  });
}

function locationText(t: TFunction, form: EventForm): string {
  if (form.locationKind === "in_person" && form.locationAddress.trim())
    return form.locationAddress.trim();
  if (form.locationKind === "link" && form.locationUrl.trim()) {
    try {
      return new URL(form.locationUrl.trim()).host;
    } catch {
      /* fall through to the kind */
    }
  }
  return t(`events.location.${form.locationKind}`);
}

/**
 * The booking page as guests will see it, from the unsaved form: host,
 * title, lengths, place, then either open days and sample times (from the
 * schedule) or the booking form.
 */
export function BookingPreview({
  form,
  host,
  hosts,
  mode,
  schedule,
  scheduleLoading,
  hour12,
}: {
  form: EventForm;
  /** The person or the team whose event it is. */
  host: { name: string; image?: string | null };
  /** Team events: the people who host. */
  hosts?: { name: string; image?: string | null }[];
  mode: "calendar" | "form";
  /** The schedule used, null for team events (each host's own). */
  schedule: Schedule | null | undefined;
  scheduleLoading: boolean;
  hour12: boolean;
}) {
  const t = useT();
  const durations = allDurations(form);
  return (
    <div className="ev-preview" style={eventColorVars(form.color)}>
      <div className="ev-preview-host">
        {hosts && hosts.length > 0 ? (
          <AvatarGroup people={hosts} size="xs" max={3} />
        ) : (
          <Avatar name={host.name} image={host.image} size="xs" />
        )}
        <span className="small text-2 truncate">{host.name}</span>
      </div>
      <h3 className="ev-preview-title">{form.title.trim() || t("events.untitled")}</h3>
      <div className="ev-preview-facts">
        <span>
          <Icon name="clock" size={14} />
          {joinOr(
            t,
            durations.map((d) => formatDuration(t, d)),
          )}
        </span>
        <span>
          <Icon name={LOCATION_ICON[form.locationKind]} size={14} />
          <span className="truncate">{locationText(t, form)}</span>
        </span>
        {form.seatsEnabled && Number(form.seats) >= 2 && (
          <span>
            <Icon name="users" size={14} />
            {t("events.badge.seats", { count: Number(form.seats) })}
          </span>
        )}
      </div>
      {form.description.trim() && <p className="ev-preview-desc">{form.description.trim()}</p>}
      {form.hidden && (
        <p className="ev-preview-note">
          <Icon name="eyeOff" size={14} />
          {t("events.preview.hidden")}
        </p>
      )}
      <div className="ev-preview-divider" />
      {mode === "form" ? (
        <FormPreview form={form} />
      ) : schedule === null ? (
        <p className="small muted">{t("events.preview.teamTimes")}</p>
      ) : scheduleLoading && !schedule ? (
        <Skeleton height={220} />
      ) : schedule ? (
        <MonthPreview form={form} schedule={schedule} hour12={hour12} />
      ) : (
        <p className="small muted">{t("events.preview.noSchedule")}</p>
      )}
    </div>
  );
}

function FormPreview({ form }: { form: EventForm }) {
  const t = useT();
  return (
    <div className="ev-preview-form">
      <span className="overline">{t("events.preview.yourDetails")}</span>
      <div className="qp" inert>
        <span className="qp-label">{t("events.preview.name")}</span>
        <span className="qp-box" />
      </div>
      <div className="qp" inert>
        <span className="qp-label">{t("events.preview.email")}</span>
        <span className="qp-box" />
      </div>
      {form.locationKind === "phone" && (
        <div className="qp" inert>
          <span className="qp-label">{t("events.preview.phone")}</span>
          <span className="qp-box" />
        </div>
      )}
      {form.questions.map((q) => (
        <QuestionPreview key={q.id} q={q} />
      ))}
      <div className="qp" inert>
        <span className="qp-label">
          {t("events.preview.notes")} <span className="qp-optional">{t("state.optional")}</span>
        </span>
        <span className="qp-box tall" />
      </div>
    </div>
  );
}

function MonthPreview({
  form,
  schedule,
  hour12,
}: {
  form: EventForm;
  schedule: Schedule;
  hour12: boolean;
}) {
  const t = useT();
  const zone = schedule.timezone;
  const now = useMemo(() => DateTime.now().setZone(zone), [zone]);
  const [month, setMonth] = useState(() => now.startOf("month"));
  const [picked, setPicked] = useState<string | null>(null);

  const duration = form.durationMinutes;
  const step = form.slotInterval ?? duration;
  const notice = minutesOf(form.noticeValue, form.noticeUnit) ?? 0;
  const windowDays = Number(form.windowDays);
  const earliest = now.plus({ minutes: notice });
  const latest =
    form.windowUnlimited || !Number.isInteger(windowDays) || windowDays < 1
      ? null
      : now.startOf("day").plus({ days: windowDays }).endOf("day");
  const lastMonth = latest ? latest.startOf("month") : now.startOf("month").plus({ months: 11 });

  const slotsFor = (day: DateTime): DateTime[] => {
    if (!Number.isInteger(duration) || duration < 5 || step < 5) return [];
    const iso = day.toISODate();
    const override = schedule.overrides.find((o) => o.date === iso);
    const ranges = override
      ? override.ranges
      : schedule.rules.filter((r) => r.weekday === day.weekday);
    const out: DateTime[] = [];
    for (const r of ranges) {
      for (let m = r.startMinute; m + duration <= r.endMinute; m += step) {
        const s = day.startOf("day").plus({ minutes: m });
        if (s < earliest) continue;
        if (latest && s > latest) continue;
        out.push(s);
      }
    }
    return out.sort((a, b) => a.toMillis() - b.toMillis());
  };

  const days = Array.from({ length: month.daysInMonth ?? 30 }, (_, i) => month.plus({ days: i }));
  const open = new Map(days.map((d) => [d.toISODate() ?? "", slotsFor(d)]));
  const firstOpen = days.find((d) => (open.get(d.toISODate() ?? "")?.length ?? 0) > 0);
  const selectedIso =
    picked && (open.get(picked)?.length ?? 0) > 0 ? picked : (firstOpen?.toISODate() ?? null);
  const selected = selectedIso ? DateTime.fromISO(selectedIso, { zone }) : null;
  const times = selectedIso ? (open.get(selectedIso) ?? []) : [];
  const names = weekdays("short");
  const fmt = timeFormat(hour12);

  return (
    <div className="ev-month">
      <div className="ev-month-head">
        <span className="strong">{month.toFormat("LLLL yyyy")}</span>
        <span className="row" style={{ gap: 2 }}>
          <IconButton
            icon="chevronLeft"
            size="sm"
            label={t("events.preview.prevMonth")}
            disabled={month <= now.startOf("month")}
            onClick={() => setMonth(month.minus({ months: 1 }))}
          />
          <IconButton
            icon="chevronRight"
            size="sm"
            label={t("events.preview.nextMonth")}
            disabled={month >= lastMonth}
            onClick={() => setMonth(month.plus({ months: 1 }))}
          />
        </span>
      </div>
      <div className="ev-month-grid">
        {names.map((n) => (
          <span key={n} className="ev-month-wd" aria-hidden="true">
            {n.slice(0, 2)}
          </span>
        ))}
        {Array.from({ length: month.weekday - 1 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: leading blanks
          <span key={`b${i}`} />
        ))}
        {days.map((d) => {
          const iso = d.toISODate() ?? "";
          const bookable = (open.get(iso)?.length ?? 0) > 0;
          const isToday = d.hasSame(now, "day");
          return (
            <button
              key={iso}
              type="button"
              className={[
                "ev-day",
                bookable && "open",
                iso === selectedIso && "selected",
                isToday && "today",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={!bookable}
              aria-pressed={iso === selectedIso}
              aria-label={d.toFormat("cccc d LLLL")}
              onClick={() => setPicked(iso)}
            >
              {d.day}
            </button>
          );
        })}
      </div>
      {selected ? (
        <div className="ev-times">
          <span className="small strong">{selected.toFormat("cccc d LLLL")}</span>
          <div className="ev-times-grid">
            {times.slice(0, 6).map((s) => (
              <span key={s.toMillis()} className="ev-time figure-s">
                {s.toFormat(fmt)}
              </span>
            ))}
          </div>
          {times.length > 6 && (
            <span className="xsmall muted">
              {t("events.preview.moreTimes", { count: times.length - 6 })}
            </span>
          )}
        </div>
      ) : (
        <p className="small muted">{t("events.preview.noOpenDays")}</p>
      )}
      <p className="ev-preview-caption">
        {t("events.preview.caption", { name: schedule.name, zone: zone.replaceAll("_", " ") })}
      </p>
    </div>
  );
}

/** Plain language summary of the settings; each line opens its section. */
export function AtAGlance({
  form,
  team,
  hostCount,
  scheduleName,
  onOpen,
}: {
  form: EventForm;
  team: boolean;
  hostCount: number;
  scheduleName: string | null;
  onOpen: (tab: EditorTab) => void;
}) {
  const t = useT();
  const lines: { tab: EditorTab; text: string }[] = [];
  const extra = allDurations(form).filter((d) => d !== form.durationMinutes);
  lines.push({
    tab: "basics",
    text:
      extra.length > 0
        ? t("events.glance.lengthMore", {
            length: formatDuration(t, form.durationMinutes),
            others: joinOr(
              t,
              extra.map((d) => formatDuration(t, d)),
            ),
            place: locationText(t, form),
          })
        : t("events.glance.length", {
            length: formatDuration(t, form.durationMinutes),
            place: locationText(t, form),
          }),
  });
  const notice = minutesOf(form.noticeValue, form.noticeUnit);
  const windowDays = Number(form.windowDays);
  const windowValid = form.windowUnlimited || (Number.isInteger(windowDays) && windowDays >= 1);
  if (notice !== null && windowValid) {
    const ahead = form.windowUnlimited
      ? t("events.glance.noEnd")
      : t(windowDays === 1 ? "events.glance.ahead_one" : "events.glance.ahead_other", {
          count: windowDays,
        });
    lines.push({
      tab: "limits",
      text:
        notice > 0
          ? t("events.glance.window", { notice: formatDuration(t, notice), ahead })
          : t("events.glance.windowNow", { ahead }),
    });
  }
  if (scheduleName && !team)
    lines.push({ tab: "limits", text: t("events.glance.schedule", { name: scheduleName }) });
  if (form.slotInterval && form.slotInterval !== form.durationMinutes)
    lines.push({
      tab: "limits",
      text: t("events.glance.interval", { step: formatDuration(t, form.slotInterval) }),
    });
  if (form.bufferBefore > 0 || form.bufferAfter > 0)
    lines.push({
      tab: "limits",
      text:
        form.bufferBefore > 0 && form.bufferAfter > 0
          ? t("events.glance.buffers", {
              before: formatDuration(t, form.bufferBefore),
              after: formatDuration(t, form.bufferAfter),
            })
          : form.bufferAfter > 0
            ? t("events.glance.bufferAfter", { after: formatDuration(t, form.bufferAfter) })
            : t("events.glance.bufferBefore", { before: formatDuration(t, form.bufferBefore) }),
    });
  const perDay = form.maxPerDay.trim();
  const perWeek = form.maxPerWeek.trim();
  if (perDay || perWeek)
    lines.push({
      tab: "limits",
      text:
        perDay && perWeek
          ? t("events.glance.maxBoth", { day: perDay, week: perWeek })
          : perDay
            ? t("events.glance.maxDay", { day: perDay })
            : t("events.glance.maxWeek", { week: perWeek }),
    });
  const cancel = minutesOf(form.cancelValue, form.cancelUnit);
  if (cancel !== null)
    lines.push({
      tab: "limits",
      text:
        cancel > 0
          ? t("events.glance.cancel", { notice: formatDuration(t, cancel) })
          : t("events.glance.cancelAny"),
    });
  if (form.questions.length > 0)
    lines.push({
      tab: "form",
      text: t(
        form.questions.length === 1
          ? "events.glance.questions_one"
          : "events.glance.questions_other",
        { count: form.questions.length },
      ),
    });
  if (form.requiresConfirmation)
    lines.push({ tab: "advanced", text: t("events.glance.confirmation") });
  if (form.seatsEnabled && Number(form.seats) >= 2)
    lines.push({ tab: "advanced", text: t("events.glance.seats", { count: Number(form.seats) }) });
  if (form.recurringEnabled && Number(form.recurMax) >= 2)
    lines.push({
      tab: "advanced",
      text: t(`events.advanced.recurSentence.${form.recurInterval}`, {
        count: Number(form.recurMax),
      }),
    });
  if (form.lockTimezone)
    lines.push({
      tab: "advanced",
      text: t("events.glance.lockTz", { zone: form.lockedTimezone.replaceAll("_", " ") }),
    });
  if (form.redirectEnabled && form.redirectUrl.trim())
    lines.push({ tab: "advanced", text: t("events.glance.redirect") });
  if (team)
    lines.push({
      tab: "hosts",
      text:
        form.schedulingType === "round_robin"
          ? t("events.glance.roundRobin", { count: hostCount })
          : t("events.glance.collective", { count: hostCount }),
    });

  return (
    <section className="ev-glance" aria-label={t("events.glance.title")}>
      <span className="overline">{t("events.glance.title")}</span>
      <ul>
        {lines.map((l) => (
          <li key={l.text}>
            <button type="button" onClick={() => onOpen(l.tab)}>
              {l.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const SHARE_COLORS = ["var(--chart-ink)", "var(--chart-2)", "var(--chart-1)", "var(--chart-4)"];

/** Who hosts: the expected round robin share, or everyone who attends. */
export function HostsAside({
  form,
  members,
  savedNames,
  loading,
  failed,
}: {
  form: EventForm;
  members: TeamMember[] | undefined;
  /** Host names from the saved event, for hosts who have left the team. */
  savedNames?: ReadonlyMap<string, string>;
  loading: boolean;
  failed: boolean;
}) {
  const t = useT();
  // Names come from the member list: without it the summary has nothing to say.
  if (!members) {
    if (failed || !loading) return null;
    return (
      <section className="ev-glance" aria-busy="true">
        <Skeleton height={12} width="60%" />
        <Skeleton height={8} />
        <Skeleton height={14} width="80%" />
        <Skeleton height={14} width="70%" />
      </section>
    );
  }
  const name = hostNamer(members, savedNames, t("events.hosts.formerMember"));
  const rr = form.schedulingType === "round_robin";
  const shares = rotationShares(form.hosts);
  const fixed = form.hosts.filter((h) => h.role === "fixed" || !rr);
  const lead = form.hosts.filter((h) => rr && h.role === "pooled" && shares.get(h.userId) != null);
  const backup = form.hosts.filter(
    (h) => rr && h.role === "pooled" && shares.get(h.userId) == null,
  );

  if (!rr)
    return (
      <section className="ev-glance">
        <span className="overline">{t("events.hostsAside.everyBooking")}</span>
        {fixed.length === 0 ? (
          <p className="small muted">{t("events.error.noHosts")}</p>
        ) : (
          <ul className="ev-host-list">
            {fixed.map((h) => (
              <li key={h.userId}>
                <Avatar name={name(h.userId)} image={hostImage(members, h.userId)} size="sm" />
                <span className="small truncate">{name(h.userId)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">{t("events.hostsAside.collectiveNote")}</p>
      </section>
    );

  return (
    <section className="ev-glance">
      <span className="overline">{t("events.hostsAside.title")}</span>
      {lead.length === 0 ? (
        <p className="small muted">{t("events.error.noPool")}</p>
      ) : (
        <>
          <div className="ev-share-bar" aria-hidden="true">
            {lead.map((h, i) => (
              <span
                key={h.userId}
                style={{
                  flexGrow: shares.get(h.userId) ?? 0,
                  background: SHARE_COLORS[i % SHARE_COLORS.length],
                }}
              />
            ))}
          </div>
          <ul className="ev-share-legend">
            {lead.map((h, i) => (
              <li key={h.userId}>
                <span
                  className="sw"
                  style={{ background: SHARE_COLORS[i % SHARE_COLORS.length] }}
                  aria-hidden="true"
                />
                <span className="truncate">{name(h.userId)}</span>
                <span className="figure-s">{Math.round((shares.get(h.userId) ?? 0) * 100)}%</span>
              </li>
            ))}
            {backup.map((h) => (
              <li key={h.userId} className="muted">
                <span className="sw empty" aria-hidden="true" />
                <span className="truncate">{name(h.userId)}</span>
                <span>{t("events.hosts.backup")}</span>
              </li>
            ))}
          </ul>
          <ol className="ev-steps">
            <li>
              {t(lead.length === 1 ? "events.hostsAside.leadOne" : "events.hostsAside.lead", {
                names: joinList(
                  t,
                  lead.map((h) => name(h.userId)),
                ),
              })}
            </li>
            {lead.length > 1 && <li>{t("events.hostsAside.weight")}</li>}
            {backup.length > 0 && (
              <li>
                {t("events.hostsAside.backup", {
                  names: joinList(
                    t,
                    backup.map((h) => name(h.userId)),
                  ),
                })}
              </li>
            )}
          </ol>
        </>
      )}
      {rr && fixed.length > 0 && (
        <p className="small muted">
          {t("events.hostsAside.fixed", {
            names: joinList(
              t,
              fixed.map((h) => name(h.userId)),
            ),
          })}
        </p>
      )}
    </section>
  );
}
