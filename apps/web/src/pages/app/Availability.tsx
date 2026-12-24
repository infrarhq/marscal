import type { CalendarsOverview, OutOfOffice, Schedule } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../../api";
import "../../components/availability/availability.css";
import { OutOfOfficeTab } from "../../components/availability/OutOfOffice";
import { ScheduleEditor } from "../../components/availability/ScheduleEditor";
import { defaultScheduleInput, WORKDAY } from "../../components/availability/scheduleForm";
import {
  awayView,
  capFirst,
  daysSummary,
  formatHours,
  liveStatus,
  scheduleDays,
  weekMinutes,
} from "../../components/availability/schedulePreview";
import { useMinuteLabel } from "../../components/availability/time";
import { Icon } from "../../components/icons";
import {
  Badge,
  Button,
  Dialog,
  Empty,
  ErrorNote,
  Field,
  Input,
  PageChrome,
  PageHead,
  Skeleton,
  Tabs,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { CalendarsPanel } from "./Calendars";

type Tab = "schedules" | "ooo" | "calendars";

export function AvailabilityPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = raw === "ooo" || raw === "calendars" ? raw : "schedules";
  const schedules = useLoad(() => api.schedules());
  const away = useLoad(() => api.outOfOffice());
  const [calendarAttention, setCalendarAttention] = useState(false);

  // The calendars dot and status: checked when the tab changes and when the
  // window regains focus. The Calendars tab reports every change itself.
  const onCalendarsOverview = useCallback((c: CalendarsOverview) => {
    setCalendarAttention(c.connections.some((x) => x.status === "error"));
  }, []);
  useEffect(() => {
    if (tab === "calendars") return;
    const check = () => api.calendars().then(onCalendarsOverview, () => {});
    void check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [tab, onCalendarsOverview]);

  const confirm = useConfirm();
  // Unsaved schedule edits, shared with the schedules tab so switching tabs asks first.
  const dirtyRef = useRef(false);

  const setTab = async (next: Tab) => {
    if (next === tab) return;
    if (tab === "schedules" && dirtyRef.current) {
      const ok = await confirm({
        title: t("availability.leave.title"),
        message: t("availability.leave.message"),
        confirmLabel: t("availability.leave.confirm"),
        cancelLabel: t("availability.leave.keep"),
      });
      if (!ok) return;
      dirtyRef.current = false;
    }
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (next === "schedules") n.delete("tab");
        else n.set("tab", next);
        n.delete("connected");
        n.delete("error");
        return n;
      },
      { replace: true },
    );
  };

  const now = DateTime.now();
  const activeAway = away.data?.filter((o) => DateTime.fromISO(o.end) > now).length;
  const tabLabel = {
    schedules: t("availability.tab.schedules"),
    ooo: t("availability.tab.ooo"),
    calendars: t("availability.tab.calendars"),
  };

  return (
    <div className="av-page">
      <PageChrome
        crumbs={[
          { label: t("nav.availability"), to: "/app/availability" },
          { label: tabLabel[tab] },
        ]}
      />
      <PageHead
        title={t("nav.availability")}
        lead={t("availability.subtitle")}
        actions={
          <LiveStatus
            schedules={schedules.data}
            away={away.data}
            loading={(schedules.loading && !schedules.data) || (away.loading && !away.data)}
            awayFailed={Boolean(away.error) && !away.data}
            calendarAttention={calendarAttention}
            onCalendars={() => setTab("calendars")}
          />
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        label={t("nav.availability")}
        tabs={[
          { value: "schedules", label: tabLabel.schedules },
          { value: "ooo", label: tabLabel.ooo, count: activeAway || undefined },
          {
            value: "calendars",
            label: tabLabel.calendars,
            dot: calendarAttention ? t("availability.status.calendarAttention") : undefined,
          },
        ]}
      />
      <div role="tabpanel" aria-label={tabLabel[tab]}>
        {tab === "schedules" ? (
          <SchedulesTab
            data={schedules.data}
            error={schedules.error}
            loading={schedules.loading}
            reload={schedules.reload}
            setData={schedules.setData}
            dirtyRef={dirtyRef}
          />
        ) : tab === "ooo" ? (
          <OutOfOfficeTab
            entries={away.data}
            error={away.error}
            loading={away.loading}
            reload={away.reload}
          />
        ) : (
          <CalendarsPanel onOverview={onCalendarsOverview} />
        )}
      </div>
    </div>
  );
}

/** One line on what guests see right now, from the default schedule and time away. */
function LiveStatus({
  schedules,
  away,
  loading,
  awayFailed,
  calendarAttention,
  onCalendars,
}: {
  schedules: Schedule[] | undefined;
  away: OutOfOffice[] | undefined;
  loading: boolean;
  /** Time away failed to load, so "bookable now" cannot be known. */
  awayFailed: boolean;
  calendarAttention: boolean;
  onCalendars: () => void;
}) {
  const t = useT();
  const me = useMe();
  const hour12 = me.timeFormat === 12;
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  if (loading) return <Skeleton width={240} height={34} radius={999} />;
  // Schedules or time away failed to load: say nothing rather than a guess.
  if ((!schedules || awayFailed) && !calendarAttention) return null;
  if (calendarAttention) {
    return (
      <button type="button" className="av-live warning" onClick={onCalendars}>
        <span className="status-dot" aria-hidden="true" />
        <span className="strong">{t("availability.status.calendarAttention")}</span>
        <Icon name="chevronRight" size={14} />
      </button>
    );
  }
  const status = liveStatus(schedules, away, me.timezone);
  const time = (d: DateTime) => d.toFormat(timeFormat(hour12));
  const dayTime = (d: DateTime) => {
    const local = d;
    const today = DateTime.now().setZone(d.zone);
    if (local.hasSame(today, "day")) return t("availability.status.todayAt", { time: time(d) });
    if (local.hasSame(today.plus({ days: 1 }), "day"))
      return t("availability.status.tomorrowAt", { time: time(d) });
    return `${local.toFormat("ccc d LLL")}, ${time(d)}`;
  };
  let tone = "";
  let text = "";
  let zone: string | undefined;
  if (status.kind === "away") {
    const v = awayView(status.entry, me.timezone, DateTime.now());
    tone = "away";
    text = v.allDay
      ? t("availability.status.awayUntil", { date: v.lastDay.toFormat("ccc d LLL") })
      : t("availability.status.awayUntil", { date: dayTime(v.end) });
  } else if (status.kind === "open") {
    tone = "success";
    text = status.until.hasSame(DateTime.now().setZone(status.until.zone), "day")
      ? t("availability.status.openUntil", { time: time(status.until) })
      : t("availability.status.openUntilDay", { date: dayTime(status.until) });
    zone = status.zone;
  } else if (status.kind === "next") {
    text = t("availability.status.next", { when: dayTime(status.at) });
    zone = status.zone;
  } else if (status.kind === "closed") {
    text = t("availability.status.closed");
  } else {
    text = t("availability.status.none");
  }
  const basis = schedules?.find((s) => s.isDefault)?.name;
  return (
    <div
      className={`av-live ${tone}`}
      role="status"
      title={basis ? t("availability.status.basis", { name: basis }) : undefined}
    >
      {tone === "away" ? (
        <Icon name="palm" size={14} />
      ) : (
        <span className="status-dot" aria-hidden="true" />
      )}
      <span className="strong">{text}</span>
      {zone && <span className="muted">{zone.replaceAll("_", " ")}</span>}
    </div>
  );
}

function SchedulesTab({
  data,
  error,
  loading,
  reload,
  setData,
  dirtyRef,
}: {
  data: Schedule[] | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
  setData: (s: Schedule[]) => void;
  dirtyRef: { current: boolean };
}) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const minuteLabel = useMinuteLabel();
  const onDirtyChange = useCallback(
    (d: boolean) => {
      dirtyRef.current = d;
    },
    [dirtyRef],
  );

  const requested = params.get("schedule");
  const selected =
    data?.find((s) => s.id === requested) ?? data?.find((s) => s.isDefault) ?? data?.[0];
  const defaultName = data?.find((s) => s.isDefault)?.name;

  const select = async (id: string) => {
    if (id === selected?.id) return;
    if (dirtyRef.current) {
      const ok = await confirm({
        title: t("availability.leave.title"),
        message: t("availability.leave.message"),
        confirmLabel: t("availability.leave.confirm"),
        cancelLabel: t("availability.leave.keep"),
      });
      if (!ok) return;
      dirtyRef.current = false;
    }
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set("schedule", id);
        return n;
      },
      { replace: true },
    );
  };

  const summary = (s: Schedule) => {
    const form = scheduleDays(s);
    const days = daysSummary(
      form.days.map((d) => d.enabled),
      t,
    );
    if (!days) return t("availability.summary.none");
    const parts = [days, `${formatHours(weekMinutes(form.days))} ${t("availability.hoursUnit")}`];
    if (s.timezone !== me.timezone)
      parts.push(s.timezone.split("/").at(-1)?.replaceAll("_", " ") ?? "");
    return capFirst(parts.join(" · "));
  };

  const newDialog = creating && (
    <NewScheduleDialog
      onClose={() => setCreating(false)}
      onCreate={async (name) => {
        const created = await api.createSchedule(defaultScheduleInput(name, me.timezone));
        setCreating(false);
        setData([...(data ?? []), created]);
        toast(t("availability.toast.created"), "success");
        dirtyRef.current = false;
        setParams(
          (p) => {
            const n = new URLSearchParams(p);
            n.set("schedule", created.id);
            return n;
          },
          { replace: true },
        );
        void reload();
      }}
    />
  );

  if (loading && !data) {
    return (
      <div className="av-workspace" aria-busy="true">
        <div className="av-rail">
          <Skeleton height={16} width={90} />
          {[0, 1, 2].map((i) => (
            <div key={i} className="av-rail-skeleton">
              <Skeleton height={16} width="70%" />
              <Skeleton height={12} width="50%" />
            </div>
          ))}
        </div>
        <div className="card av-editor">
          <Skeleton height={30} width="45%" />
          <Skeleton height={36} width={240} />
          {Array.from({ length: 7 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
            <Skeleton key={i} height={34} />
          ))}
        </div>
        <div className="av-side">
          <div className="card av-side-card">
            <Skeleton height={190} />
          </div>
        </div>
      </div>
    );
  }
  if (error && !data) {
    return <ErrorNote error={error} onRetry={reload} />;
  }

  if (!data || data.length === 0 || !selected) {
    return (
      <div className="card">
        <Empty
          icon="clock"
          title={t("availability.empty.title")}
          action={
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              {t("availability.empty.action")}
            </Button>
          }
        >
          <p>{t("availability.empty.body")}</p>
          <p className="muted xsmall av-empty-note">
            {t("availability.empty.note", {
              from: minuteLabel(WORKDAY.startMinute),
              to: minuteLabel(WORKDAY.endMinute),
            })}
          </p>
        </Empty>
        {newDialog}
      </div>
    );
  }

  return (
    <div className="av-workspace">
      <nav className="av-rail" aria-label={t("availability.tab.schedules")}>
        <div className="av-rail-head">
          <span className="overline">{t("availability.tab.schedules")}</span>
          <span className="count">{data.length}</span>
        </div>
        <ul className="av-rail-list">
          {data.map((s) => {
            const current = s.id === selected.id;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={`av-rail-item${current ? " selected" : ""}`}
                  aria-current={current || undefined}
                  onClick={() => select(s.id)}
                >
                  <span className="name">
                    <span className="truncate">{s.name}</span>
                    {s.isDefault && <Badge>{t("availability.default")}</Badge>}
                  </span>
                  <span className="meta truncate">{summary(s)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => setCreating(true)}>
          {t("availability.new")}
        </Button>
      </nav>
      <ScheduleEditor
        key={selected.id}
        schedule={selected}
        defaultName={selected.isDefault ? undefined : defaultName}
        onDirtyChange={onDirtyChange}
        onSaved={(saved) => {
          setData((data ?? []).map((s) => (s.id === saved.id ? saved : s)));
          if (saved.isDefault) void reload();
        }}
        onDeleted={() => {
          dirtyRef.current = false;
          setParams(
            (p) => {
              const n = new URLSearchParams(p);
              n.delete("schedule");
              return n;
            },
            { replace: true },
          );
          void reload();
        }}
      />
      {newDialog}
    </div>
  );
}

function NewScheduleDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const t = useT();
  const me = useMe();
  const label = useMinuteLabel();
  const [name, setName] = useState("");
  const action = useAction();
  const submit = () => {
    if (name.trim()) void action.run(() => onCreate(name.trim()));
  };
  const days = DateTime.now().startOf("week");
  return (
    <Dialog
      size="sm"
      title={t("availability.newTitle")}
      description={t("availability.newHint")}
      onClose={onClose}
      busy={action.busy}
      footer={
        <>
          <Button onClick={onClose} disabled={action.busy}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="av-new-schedule"
            disabled={!name.trim()}
            title={!name.trim() ? t("availability.problem.name") : undefined}
            loading={action.busy}
          >
            {t("availability.create")}
          </Button>
        </>
      }
    >
      <form
        id="av-new-schedule"
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t("availability.name")}>
          <Input
            autoFocus
            value={name}
            maxLength={120}
            placeholder={t("availability.namePlaceholder")}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="av-starter">
          <div className="av-starter-week" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => days.plus({ days: i })).map((d) => (
              <span key={d.weekday} className="col">
                <span className={`lane${d.weekday <= 5 ? " on" : ""}`} />
                <span className="dow">{d.toFormat("ccccc")}</span>
              </span>
            ))}
          </div>
          <p className="muted small">
            {t("availability.starter", {
              from: label(WORKDAY.startMinute),
              to: label(WORKDAY.endMinute),
              zone: me.timezone.replaceAll("_", " "),
            })}
          </p>
        </div>
        <ErrorNote error={action.error} />
      </form>
    </Dialog>
  );
}
