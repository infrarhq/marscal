import type { Booking, CalendarsOverview, EventType, Me } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../api";
import {
  activeAttendees,
  joinUrl,
  locationLabel,
  RESCHEDULED_REASON,
} from "../../components/bookings/format";
import { eventColorVars } from "../../components/events/eventForm";
import { Icon, type IconName } from "../../components/icons";
import {
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  errorMessage,
  type MenuItem,
  OverflowMenu,
  PageChrome,
  PageHead,
  Skeleton,
  StatStrip,
  StatTile,
  useCopy,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, type TFunction, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { useMe, useSession } from "../../session";
import "./overview.css";

/** The API returns at most this many bookings per scope (its default limit). */
const API_PAGE = 200;
/** Agenda rows on the card: today first, then the next days. */
const AGENDA_ROWS = 8;
/** Event types listed on the booking link card. */
const LINK_TYPES = 4;

interface Core {
  upcoming: Booking[];
  pending: Booking[];
  eventTypes: EventType[];
}

/** Past and cancelled bookings feed the figures only; null when they could not load. */
interface History {
  past: Booking[] | null;
  cancelled: Booking[] | null;
}

type StepKey = "eventType" | "calendar" | "security";
type StepState = "done" | "todo" | "error";
interface Step {
  key: StepKey;
  state: StepState;
  to: string;
  /** What was set up, shown on done step cards. */
  detail?: string;
  /** The step can be skipped ("Not now"); only the passkey suggestion. */
  skippable?: boolean;
}

/** Re-renders every half minute so the now line and relative times stay true. */
function useNow(): DateTime {
  const [now, setNow] = useState(() => DateTime.now());
  useEffect(() => {
    const id = setInterval(() => setNow(DateTime.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function readDismissed(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/** Time helpers bound to the person's zone, locale and clock. */
function useClock(me: Me) {
  const fmt = timeFormat(me.timeFormat === 12);
  const at = (iso: string) => DateTime.fromISO(iso, { zone: me.timezone });
  return { at, time: (iso: string) => at(iso).toFormat(fmt), fmt };
}

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** The meeting app behind a join link, for "Join Google Meet". */
function videoProvider(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "meet.google.com") return "Google Meet";
  if (host.endsWith("zoom.us")) return "Zoom";
  if (host.startsWith("teams.") || host.endsWith("teams.microsoft.com")) return "Microsoft Teams";
  if (host.includes("jitsi") || host === "meet.jit.si") return "Jitsi";
  if (host.startsWith("kmeet.")) return "kMeet";
  if (host.endsWith("whereby.com")) return "Whereby";
  if (host.endsWith("webex.com")) return "Webex";
  return null;
}

function where(t: TFunction, b: Booking): { icon: IconName; label: string } {
  const { kind, value } = b.location;
  switch (kind) {
    case "video":
      return { icon: "video", label: videoProvider(value) ?? locationLabel(t, kind) };
    case "google_meet":
    case "microsoft_teams":
      return { icon: "video", label: locationLabel(t, kind) };
    case "link":
      return { icon: "link", label: videoProvider(value) ?? locationLabel(t, kind) };
    case "phone":
      return { icon: "phone", label: locationLabel(t, kind) };
    case "in_person":
      return { icon: "pin", label: value || locationLabel(t, kind) };
    default:
      return { icon: "pin", label: value || kind };
  }
}

function who(t: TFunction, b: Booking): string {
  const guests = activeAttendees(b);
  if (b.seatsTotal) return t("overview.seats", { taken: guests.length, total: b.seatsTotal });
  const names = guests.map((a) => a.name);
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

const titleOf = (b: Booking) => b.eventTypeTitle ?? b.title;

/** The first page after sign in: today at a glance, what is next, what waits, what is left to set up. */
export function OverviewPage() {
  const t = useT();
  const me = useMe();
  const now = useNow();
  const clock = useClock(me);

  const core = useLoad<Core>(async () => {
    const [upcoming, pending, eventTypes] = await Promise.all([
      api.bookings("upcoming"),
      api.bookings("pending"),
      api.eventTypes(),
    ]);
    return { upcoming, pending, eventTypes };
  });
  const history = useLoad<History>(async () => {
    const [past, cancelled] = await Promise.all([
      api.bookings("past").catch(() => null),
      api.bookings("cancelled").catch(() => null),
    ]);
    return { past, cancelled };
  });
  const calendars = useLoad<CalendarsOverview>(() => api.calendars());

  // Coming back to the tab (for example after setting up elsewhere) refreshes the page.
  const reloadCore = core.reload;
  const reloadHistory = history.reload;
  const reloadCalendars = calendars.reload;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void reloadCore();
      void reloadHistory();
      void reloadCalendars();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reloadCore, reloadHistory, reloadCalendars]);

  const readyKey = `marscal.overview.ready.${me.id}`;
  const [readyDismissed, setReadyDismissed] = useState(() => readDismissed(readyKey));
  const dismissReady = () => {
    setReadyDismissed(true);
    try {
      localStorage.setItem(readyKey, "1");
    } catch {
      // Storage may be blocked; the card stays hidden for this visit.
    }
  };

  const zoneNow = now.setZone(me.timezone);
  const firstName = me.name.split(" ")[0] || me.name;
  const hour = zoneNow.hour;
  const greeting = t(
    hour >= 5 && hour < 12
      ? "overview.greeting.morning"
      : hour >= 12 && hour < 18
        ? "overview.greeting.afternoon"
        : "overview.greeting.evening",
    { name: firstName },
  );
  const dateLine = zoneNow.toFormat("cccc d LLLL");
  const profileUrl = `${window.location.origin}${publicPath(me.organisationSlug, `/${me.username}`)}`;

  const data = core.data;
  const hist = history.data;

  // Setup steps: event type, calendar, and a second factor for email accounts.
  const steps: Step[] = [];
  if (data) {
    const first = data.eventTypes[0];
    steps.push({
      key: "eventType",
      state: first ? "done" : "todo",
      to: "/app/event-types/new",
      detail: first ? `${first.title} · ${formatDuration(t, first.durationMinutes)}` : undefined,
    });
    const conn = calendars.data?.connections[0];
    steps.push({
      key: "calendar",
      state: calendars.error ? "error" : conn ? "done" : "todo",
      to: "/app/availability?tab=calendars",
      detail: conn
        ? `${t(`overview.setup.calendar.${conn.provider}`)} · ${conn.account}`
        : undefined,
    });
    // The passkey step follows the API suggestion once there are bookings, so
    // "Not now" (dismissSecuritySuggestion) takes it off the list for good.
    const hadBookings =
      data.upcoming.length > 0 ||
      data.pending.length > 0 ||
      (hist?.past?.length ?? 0) > 0 ||
      (hist?.cancelled?.length ?? 0) > 0;
    const done = me.security.passkeys > 0 || me.security.totp;
    if (me.authMethod === "email" && (done || !hadBookings || me.security.suggest)) {
      steps.push({
        key: "security",
        state: done ? "done" : "todo",
        to: "/app/security",
        skippable: !done && me.security.suggest,
        detail: done
          ? me.security.passkeys > 0
            ? plural(t, "overview.setup.security.passkeys", me.security.passkeys)
            : t("overview.setup.security.totp")
          : undefined,
      });
    }
  }
  const stepsLeft = steps.filter((s) => s.state !== "done").length;
  // Wait for the calendar check before judging setup, so the checklist does not flash.
  const setupKnown = Boolean(data) && (Boolean(calendars.data) || Boolean(calendars.error));
  const noBookings =
    Boolean(data && hist) &&
    data?.upcoming.length === 0 &&
    data?.pending.length === 0 &&
    hist?.past?.length === 0;
  const visibleTypes = data?.eventTypes.filter((e) => !e.hidden) ?? [];
  // The profile page lists only personal, visible event types; team types live on the team page.
  const canShare = visibleTypes.some((e) => e.teamId === null);
  // Same reasons as the Shell's booking link actions, so both places say the same thing.
  const shareReason = t(
    data && data.eventTypes.length > 0 ? "nav.bookingPageEmpty" : "nav.bookingPageNeedsType",
  );
  // Setup is optional: once put off ("Later"), it shrinks to a "Continue setup" button.
  const setupDismissed = me.setupDismissed;
  const firstRun = setupKnown && stepsLeft > 0 && noBookings && !setupDismissed;
  const showReady = setupKnown && stepsLeft === 0 && noBookings && canShare && !readyDismissed;

  const actions = (
    <>
      {canShare || !data ? (
        <CopyButton
          text={profileUrl}
          label={t("nav.copyBookingLink")}
          className={buttonClass({ className: "ov-hide-phone" })}
        />
      ) : (
        <Button icon="copy" className="ov-hide-phone" disabled title={shareReason}>
          {t("nav.copyBookingLink")}
        </Button>
      )}
      <Link
        className={buttonClass({ variant: firstRun ? "secondary" : "primary" })}
        to="/app/event-types/new"
      >
        <Icon name="plus" size={16} />
        {t("overview.newEventType")}
      </Link>
    </>
  );

  if (core.error) {
    return (
      <div className="ov">
        <PageChrome actions={actions} />
        <PageHead overline={dateLine} title={greeting} />
        <ErrorNote error={core.error} onRetry={core.reload} />
      </div>
    );
  }

  if (!data || !hist || !setupKnown) {
    return (
      <div className="ov">
        <PageChrome actions={actions} />
        <PageHead
          overline={dateLine}
          title={greeting}
          lead={<span className="skeleton ov-lead-skeleton" />}
        />
        <OverviewSkeleton />
      </div>
    );
  }

  if (firstRun) {
    return (
      <div className="ov">
        <PageChrome actions={actions} />
        <PageHead
          overline={dateLine}
          title={t("overview.welcome", { name: firstName })}
          lead={plural(t, "overview.lead.firstRun", stepsLeft)}
        />
        <FirstRunSetup
          steps={steps}
          canShare={canShare}
          profileUrl={profileUrl}
          retryCalendars={calendars.reload}
          retrying={calendars.loading}
        />
        <FirstRunPreview />
      </div>
    );
  }

  const figures = computeFigures(data, hist, zoneNow, clock.at);
  const lead = leadSentence(t, figures, clock, zoneNow);

  return (
    <div className="ov">
      <PageChrome actions={actions} />
      <PageHead overline={dateLine} title={greeting} lead={lead} />

      {showReady && <ReadyMoment profileUrl={profileUrl} onDismiss={dismissReady} />}

      <section aria-label={t("overview.stats.label")} className="ov-stats">
        <StatStrip>
          <StatTile
            label={t("overview.stats.today")}
            value={figures.todayCount}
            unit={plural(t, "overview.stats.meetings", figures.todayCount ?? 0)}
            note={
              figures.todayCount
                ? figures.todayLeft > 0
                  ? plural(t, "overview.stats.left", figures.todayLeft)
                  : t("overview.stats.allDone")
                : undefined
            }
          />
          <StatTile
            label={t("overview.stats.week")}
            value={figures.weekCount}
            unit={plural(t, "overview.stats.bookings", figures.weekCount ?? 0)}
            note={<WeekNote figures={figures} />}
            noteTone={
              figures.weekCount !== null &&
              figures.lastWeekCount !== null &&
              figures.lastWeekCount > 0 &&
              figures.weekCount > figures.lastWeekCount
                ? "success"
                : undefined
            }
          />
          <StatTile
            label={t("overview.stats.time")}
            value={
              figures.weekMinutes === null
                ? null
                : new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(
                    figures.weekMinutes / 60,
                  )
            }
            unit={plural(t, "overview.stats.hours", figures.weekMinutes === 60 ? 1 : 2)}
          />
          <StatTile
            label={t("overview.stats.cancellations")}
            value={figures.weekCancelled}
            unit={t("overview.stats.thisWeek")}
          />
        </StatStrip>
      </section>

      <div className="ov-cols">
        <div className="ov-main">
          <Agenda
            figures={figures}
            upcoming={data.upcoming}
            now={zoneNow}
            canShare={canShare}
            profileUrl={profileUrl}
            emptyAction={!showReady}
          />
        </div>
        <div className="ov-side">
          {figures.upNext && <UpNext booking={figures.upNext} now={zoneNow} />}
          {data.pending.length > 0 && <PendingCard pending={data.pending} />}
          {stepsLeft > 0 &&
            (setupDismissed ? (
              <SetupResume />
            ) : (
              <SetupCard
                steps={steps}
                retryCalendars={calendars.reload}
                retrying={calendars.loading}
              />
            ))}
          <LinkCard
            profileUrl={profileUrl}
            eventTypes={visibleTypes}
            canShare={canShare}
            shareReason={shareReason}
          />
        </div>
      </div>
    </div>
  );
}

// ── Figures ──────────────────────────────────────────────────────────────────

interface Figures {
  /** Accepted bookings that start today, ended ones included; sorted by start. */
  today: Booking[];
  /** Null when the past bookings could not be read in full. */
  todayCount: number | null;
  todayLeft: number;
  weekCount: number | null;
  lastWeekCount: number | null;
  weekMinutes: number | null;
  weekCancelled: number | null;
  live: Booking | null;
  nextToday: Booking | null;
  /** The meeting in progress, or the next one on any day. */
  upNext: Booking | null;
  /** First booking after today, for the lead when today is clear. */
  nextLater: Booking | null;
}

function computeFigures(
  data: Core,
  hist: History,
  now: DateTime,
  at: (iso: string) => DateTime,
): Figures {
  const dayStart = now.startOf("day");
  const dayEnd = dayStart.plus({ days: 1 });
  const weekStart = now.startOf("week");
  const weekEnd = weekStart.plus({ weeks: 1 });
  const lastWeekStart = weekStart.minus({ weeks: 1 });
  const start = (b: Booking) => at(b.startAt);
  const end = (b: Booking) => at(b.endAt);
  const within = (b: Booking, from: DateTime, to: DateTime) => start(b) >= from && start(b) < to;

  const past = hist.past;
  // The lists are capped: a full page only covers a range when it reaches past it.
  const lastOf = (list: Booking[]) => list[list.length - 1];
  const pastCovers = (from: DateTime) => {
    if (!past) return false;
    const last = lastOf(past);
    return past.length < API_PAGE || (last !== undefined && start(last) < from);
  };
  const upcomingLast = lastOf(data.upcoming);
  const upcomingCovers = (to: DateTime) =>
    data.upcoming.length < API_PAGE || (upcomingLast !== undefined && start(upcomingLast) >= to);

  const seen = new Set<string>();
  const accepted: Booking[] = [];
  for (const b of [...(past ?? []), ...data.upcoming]) {
    if (seen.has(b.uid)) continue;
    seen.add(b.uid);
    accepted.push(b);
  }
  accepted.sort((a, b) => a.startAt.localeCompare(b.startAt));

  const today = accepted.filter((b) => within(b, dayStart, dayEnd));
  const todayKnown = pastCovers(dayStart);
  const weekKnown = pastCovers(weekStart) && upcomingCovers(weekEnd);
  const week = accepted.filter((b) => within(b, weekStart, weekEnd));
  const lastWeek = accepted.filter((b) => within(b, lastWeekStart, weekStart));

  const cancelled = hist.cancelled;
  const cancelledLast = cancelled ? lastOf(cancelled) : undefined;
  const cancelledKnown =
    cancelled !== null &&
    (cancelled.length < API_PAGE ||
      (cancelledLast !== undefined && start(cancelledLast) < weekStart));

  const live = today.find((b) => start(b) <= now && end(b) > now) ?? null;
  const nextToday = today.find((b) => start(b) > now) ?? null;
  const upNext = live ?? data.upcoming.find((b) => end(b) > now) ?? null;

  return {
    today,
    todayCount: todayKnown ? today.length : null,
    todayLeft: today.filter((b) => end(b) > now).length,
    weekCount: weekKnown ? week.length : null,
    lastWeekCount: pastCovers(lastWeekStart) ? lastWeek.length : null,
    weekMinutes: weekKnown
      ? week.reduce((sum, b) => sum + end(b).diff(start(b), "minutes").minutes, 0)
      : null,
    weekCancelled: cancelledKnown
      ? (cancelled ?? []).filter(
          (b) =>
            b.status === "cancelled" &&
            b.cancellationReason !== RESCHEDULED_REASON &&
            within(b, weekStart, weekEnd),
        ).length
      : null,
    live,
    nextToday,
    upNext,
    nextLater: data.upcoming.find((b) => start(b) >= dayEnd) ?? null,
  };
}

/** Compared with last week; hidden when last week had nothing to compare with (as Insights does). */
function WeekNote({ figures: f }: { figures: Figures }) {
  const t = useT();
  if (f.weekCount === null || f.lastWeekCount === null || f.lastWeekCount === 0) return null;
  const diff = f.weekCount - f.lastWeekCount;
  if (diff === 0) return <>{t("overview.stats.same")}</>;
  return (
    <span className="ov-trend">
      <Icon name={diff > 0 ? "arrowUpRight" : "arrowDownRight"} size={14} />
      {diff > 0
        ? t("overview.stats.more", { count: diff })
        : t("overview.stats.fewer", { count: -diff })}
    </span>
  );
}

/** Minutes until a time, as "25 min" or "1 h 40 min". */
function until(t: TFunction, now: DateTime, then: DateTime): string {
  return formatDuration(t, Math.max(1, Math.ceil(then.diff(now, "minutes").minutes)));
}

/** One honest sentence about today: how many, and what is next. */
function leadSentence(
  t: TFunction,
  f: Figures,
  clock: ReturnType<typeof useClock>,
  now: DateTime,
): string {
  const parts: string[] = [];
  const count = f.todayCount ?? (f.today.length > 0 ? null : 0);
  if (count === 0) parts.push(t("overview.lead.none"));
  else if (count !== null) parts.push(plural(t, "overview.lead.count", count));
  if (f.live) {
    parts.push(t("overview.lead.live", { title: titleOf(f.live), time: clock.time(f.live.endAt) }));
  } else if (f.nextToday) {
    parts.push(
      t("overview.lead.next", {
        title: titleOf(f.nextToday),
        rel: until(t, now, clock.at(f.nextToday.startAt)),
      }),
    );
  } else if (f.nextLater) {
    if (count !== 0 && count !== null) parts.push(t("overview.lead.allDone"));
    const start = clock.at(f.nextLater.startAt);
    parts.push(
      t("overview.lead.later", {
        title: titleOf(f.nextLater),
        day: dayLabel(t, start, now, false),
        time: start.toFormat(clock.fmt),
      }),
    );
  } else if (count === 0) {
    return t("overview.lead.empty");
  } else {
    parts.push(t("overview.lead.allDone"));
  }
  return parts.join(" ");
}

/** "Tomorrow" or "Monday 26 October"; lower case inside a sentence. */
function dayLabel(t: TFunction, day: DateTime, now: DateTime, start = true): string {
  if (day.hasSame(now.plus({ days: 1 }), "day")) {
    const word = t("overview.agenda.tomorrow");
    return start ? word : word.toLocaleLowerCase();
  }
  const text = day.toFormat("cccc d LLLL");
  return start ? capitalize(text) : text;
}

// ── Agenda ───────────────────────────────────────────────────────────────────

function Agenda({
  figures,
  upcoming,
  now,
  canShare,
  profileUrl,
  emptyAction,
}: {
  figures: Figures;
  upcoming: Booking[];
  now: DateTime;
  canShare: boolean;
  profileUrl: string;
  /** False while the setup complete moment above already offers the link. */
  emptyAction: boolean;
}) {
  const t = useT();
  const me = useMe();
  const clock = useClock(me);
  const [copied, copy] = useCopy();
  const dayEnd = now.startOf("day").plus({ days: 1 });
  const today = figures.today;
  const later = upcoming
    .filter((b) => clock.at(b.startAt) >= dayEnd)
    .slice(0, Math.max(3, AGENDA_ROWS - today.length));
  const highlight = figures.live ?? figures.nextToday;
  // The now line sits before the first meeting that has not started yet.
  const nowIndex = today.findIndex((b) => clock.at(b.startAt) > now);

  const groups = new Map<string, Booking[]>();
  for (const b of later) {
    const key = clock.at(b.startAt).toISODate() ?? "";
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }

  const empty = today.length === 0 && later.length === 0;
  const rows: ReactNode[] = today.map((b) => {
    const s = clock.at(b.startAt);
    const e = clock.at(b.endAt);
    const state = e <= now ? "done" : s <= now ? "live" : "upcoming";
    return <AgendaRow key={b.uid} booking={b} state={state} highlight={b.uid === highlight?.uid} />;
  });
  if (today.length > 0) {
    rows.splice(
      nowIndex === -1 ? rows.length : nowIndex,
      0,
      <li key="now" className="ov-now">
        <span className="ov-now-time">{now.toFormat(clock.fmt)}</span>
        <span className="sr-only">
          {t("overview.agenda.now", { time: now.toFormat(clock.fmt) })}
        </span>
        <span className="ov-now-dot" aria-hidden="true" />
        <span className="ov-now-line" aria-hidden="true" />
      </li>,
    );
  }

  return (
    <section
      className={`card ov-agenda${me.timeFormat === 12 ? " h12" : ""}`}
      aria-labelledby="ov-agenda-title"
    >
      <div className="ov-card-head">
        <h2 id="ov-agenda-title">{t("overview.agenda.today")}</h2>
        <Link to="/app/bookings" className={buttonClass({ variant: "ghost", size: "sm" })}>
          {t("overview.agenda.all")}
          <Icon name="chevronRight" size={14} />
        </Link>
      </div>
      {empty ? (
        <Empty
          icon="calendar"
          title={t("overview.next.emptyTitle")}
          action={
            !emptyAction ? undefined : canShare ? (
              <Button icon={copied ? "check" : "copy"} onClick={() => void copy(profileUrl)}>
                {copied ? t("action.copied") : t("overview.link.copy")}
              </Button>
            ) : (
              <Link className={buttonClass({ variant: "primary" })} to="/app/event-types/new">
                <Icon name="plus" size={16} />
                {t("overview.newEventType")}
              </Link>
            )
          }
        >
          {canShare ? t("overview.next.emptyBody") : t("overview.next.emptyNoTypes")}
        </Empty>
      ) : (
        <div className="ov-agenda-body">
          {today.length === 0 ? (
            <p className="ov-none">{t("overview.agenda.none")}</p>
          ) : (
            <ul className="ov-rows">{rows}</ul>
          )}
          {[...groups.entries()].map(([key, list]) => {
            const first = list[0];
            if (!first) return null;
            return (
              <div key={key} className="ov-group">
                <h3 className="ov-day">{dayLabel(t, clock.at(first.startAt), now)}</h3>
                <ul className="ov-rows">
                  {list.map((b) => (
                    <AgendaRow key={b.uid} booking={b} state="upcoming" highlight={false} />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function AgendaRow({
  booking: b,
  state,
  highlight,
}: {
  booking: Booking;
  state: "done" | "live" | "upcoming";
  highlight: boolean;
}) {
  const t = useT();
  const me = useMe();
  const clock = useClock(me);
  const join = state === "done" ? null : joinUrl(b);
  const place = where(t, b);
  const guests = activeAttendees(b).map((a) => a.name);
  const meta = [who(t, b), place.label].filter(Boolean).join(" · ");
  const to =
    state === "done" ? `/app/bookings?tab=past&open=${b.uid}` : `/app/bookings?open=${b.uid}`;
  const cls = ["ov-row", state, highlight && "highlight"].filter(Boolean).join(" ");
  return (
    <li className={cls}>
      <span className="ov-when">
        <span className="ov-start">{clock.time(b.startAt)}</span>
        <span className="ov-end">{clock.time(b.endAt)}</span>
      </span>
      <span className="ov-bar" aria-hidden="true" />
      <span className="ov-what">
        <Link to={to} className="ov-title">
          <span className="truncate">{titleOf(b)}</span>
          {b.recurrenceId && (
            <span className="ov-repeat" title={t("overview.agenda.recurring")}>
              <Icon name="repeat" size={12} />
              <span className="sr-only">{t("overview.agenda.recurring")}</span>
            </span>
          )}
        </Link>
        <span className="ov-meta">
          <Icon name={place.icon} size={14} />
          <span className="truncate">{meta}</span>
        </span>
      </span>
      <span className="ov-trail">
        {guests.length > 0 && !b.seatsTotal && (
          <span className="ov-avatars">
            <AvatarGroup people={guests.map((name) => ({ name }))} max={2} size="sm" />
          </span>
        )}
        {state === "done" && <Badge>{t("overview.agenda.done")}</Badge>}
        {state === "live" && !highlight && (
          <Badge tone="success">{t("overview.agenda.live")}</Badge>
        )}
        {join &&
          (highlight ? (
            <a
              className={buttonClass({ variant: "primary", size: "sm" })}
              href={join}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="video" size={14} />
              {t("overview.join")}
            </a>
          ) : (
            <a
              className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
              href={join}
              target="_blank"
              rel="noreferrer"
              aria-label={`${t("overview.join")}: ${titleOf(b)}`}
              title={t("overview.join")}
            >
              <Icon name="video" size={14} />
            </a>
          ))}
      </span>
    </li>
  );
}

// ── Up next ──────────────────────────────────────────────────────────────────

function UpNext({ booking: b, now }: { booking: Booking; now: DateTime }) {
  const t = useT();
  const me = useMe();
  const clock = useClock(me);
  const [, copy] = useCopy();
  const toast = useToast();
  const navigate = useNavigate();
  const start = clock.at(b.startAt);
  const end = clock.at(b.endAt);
  const live = start <= now;
  const join = joinUrl(b);
  const provider = join ? videoProvider(join) : null;
  const place = where(t, b);
  const guests = activeAttendees(b);
  const lead = guests[0];
  const minutes = Math.round(end.diff(start, "minutes").minutes);
  const when = live
    ? t("overview.upNext.until", { time: clock.time(b.endAt) })
    : start.hasSame(now, "day")
      ? t("overview.upNext.in", { rel: until(t, now, start) })
      : dayLabel(t, start, now);
  const openTo = `/app/bookings?open=${b.uid}`;

  const menu: MenuItem[] = [
    ...(join
      ? [
          {
            label: t("overview.upNext.open"),
            icon: "arrowRight" as IconName,
            onSelect: () => navigate(openTo),
          },
          {
            label: t("overview.upNext.copyJoin"),
            icon: "copy" as IconName,
            // A menu closes on select, so the inline check cannot show: confirm with a toast.
            onSelect: () =>
              void copy(join).then((ok) => {
                if (ok) toast(t("overview.upNext.copied"), "success");
              }),
          },
        ]
      : []),
    {
      label: t("overview.upNext.ics"),
      icon: "download",
      onSelect: () => {
        window.location.assign(api.bookingIcsUrl(b.uid));
      },
    },
  ];

  return (
    <section className="ov-next" aria-labelledby="ov-next-title">
      <p className="ov-next-over">
        {live ? t("overview.upNext.now") : t("overview.upNext.label")} · {when}
      </p>
      <h2 id="ov-next-title" className="ov-next-title">
        {titleOf(b)}
      </h2>
      <p className="ov-next-time">
        {capitalize(t("time.range", { start: clock.time(b.startAt), end: clock.time(b.endAt) }))} ·{" "}
        {formatDuration(t, minutes)}
      </p>
      {b.seatsTotal ? (
        <p className="ov-next-person">
          <span className="ov-next-icon" aria-hidden="true">
            <Icon name="users" size={16} />
          </span>
          <span className="ov-next-who">
            <span className="ov-next-name">{who(t, b)}</span>
            <span className="ov-next-sub truncate">{place.label}</span>
          </span>
        </p>
      ) : lead ? (
        <p className="ov-next-person">
          <Avatar name={lead.name} size="md" />
          <span className="ov-next-who">
            <span className="ov-next-name truncate">{lead.name}</span>
            <span className="ov-next-sub truncate">
              {guests.length > 1
                ? plural(t, "overview.upNext.moreGuests", guests.length - 1)
                : lead.email}
            </span>
          </span>
        </p>
      ) : null}
      {!join && !b.seatsTotal && (
        <p className="ov-next-place">
          <Icon name={place.icon} size={14} />
          <span className="truncate">{place.label}</span>
        </p>
      )}
      <div className="ov-next-actions">
        {join ? (
          <a className="btn ov-next-main" href={join} target="_blank" rel="noreferrer">
            <Icon name="video" size={16} />
            {provider ? t("overview.joinWith", { provider }) : t("overview.join")}
          </a>
        ) : (
          <Link className="btn ov-next-main" to={openTo}>
            {t("overview.upNext.open")}
            <Icon name="arrowRight" size={16} />
          </Link>
        )}
        <OverflowMenu
          items={menu}
          label={t("overview.upNext.more", { title: titleOf(b) })}
          size="md"
        />
      </div>
    </section>
  );
}

// ── Pending requests ─────────────────────────────────────────────────────────

function PendingCard({ pending }: { pending: Booking[] }) {
  const t = useT();
  const me = useMe();
  const clock = useClock(me);
  const shown = pending.slice(0, 3);
  return (
    <section className="card ov-pending" aria-labelledby="ov-pending-title">
      <div className="ov-card-head">
        <h2 id="ov-pending-title">{t("overview.pending.title")}</h2>
        <Badge tone="warning" dot>
          {plural(t, "overview.pending.count", pending.length)}
        </Badge>
      </div>
      <ul className="ov-pending-list">
        {shown.map((b) => {
          const guests = activeAttendees(b).map((a) => a.name);
          const start = clock.at(b.startAt);
          return (
            <li key={b.uid}>
              <Link to={`/app/bookings?tab=pending&open=${b.uid}`} className="ov-pending-row">
                <Avatar name={guests[0] ?? titleOf(b)} size="sm" />
                <span className="ov-pending-body">
                  <span className="ov-pending-name truncate">
                    {guests.join(", ") || titleOf(b)}
                  </span>
                  <span className="ov-pending-meta truncate">
                    {titleOf(b)} · {capitalize(start.toFormat("ccc d LLL"))},{" "}
                    <span className="figure">{start.toFormat(clock.fmt)}</span>
                  </span>
                </span>
                <span className="ov-pending-go">
                  {t("overview.pending.review")}
                  <Icon name="chevronRight" size={14} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {pending.length > shown.length && (
        <Link to="/app/bookings?tab=pending" className="ov-card-foot">
          {t("overview.pending.all", { count: pending.length })}
          <Icon name="chevronRight" size={14} />
        </Link>
      )}
    </section>
  );
}

// ── Setup ────────────────────────────────────────────────────────────────────

function Progress({ done, total }: { done: number; total: number }) {
  const t = useT();
  return (
    <div
      className="ov-progress"
      role="progressbar"
      aria-label={t("overview.setup.progressLabel")}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={t("overview.setup.progress", { done, total })}
    >
      <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  );
}

/** Compact checklist on the dashboard; gone once everything is done. */
function SetupCard({
  steps,
  retryCalendars,
  retrying,
}: {
  steps: Step[];
  retryCalendars: () => void;
  /** The calendar check is running again: the retry button shows its spinner. */
  retrying: boolean;
}) {
  const t = useT();
  const [busy, dismiss] = useSetupDismissed();
  const done = steps.filter((s) => s.state === "done").length;
  return (
    <section className="card ov-setup" aria-labelledby="ov-setup-title">
      <div className="ov-card-head">
        <h2 id="ov-setup-title">{t("overview.setup.title")}</h2>
        <span className="row-nowrap">
          <span className="ov-setup-count">
            {t("overview.setup.progressShort", { done, total: steps.length })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            loading={busy}
            onClick={() => void dismiss(true)}
            title={t("overview.setup.optional")}
          >
            {t("overview.setup.later")}
          </Button>
        </span>
      </div>
      <div className="ov-setup-bar">
        <Progress done={done} total={steps.length} />
      </div>
      <ul className="ov-checks">
        {steps.map((s) => (
          <li key={s.key}>
            {s.state === "done" ? (
              <span className="ov-check done">
                <span className="ov-box" aria-hidden="true">
                  <Icon name="check" size={12} />
                </span>
                <span className="ov-check-label">{t(`overview.setup.${s.key}.title`)}</span>
                <span className="sr-only">{t("overview.setup.done")}</span>
              </span>
            ) : s.state === "error" ? (
              <span className="ov-check error">
                <span className="ov-box" aria-hidden="true" />
                <span className="ov-check-label">{t("overview.setup.calendar.error")}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="refresh"
                  loading={retrying}
                  onClick={retryCalendars}
                >
                  {t("action.retry")}
                </Button>
              </span>
            ) : s.skippable ? (
              <span className="ov-check-split">
                <Link to={s.to} className="ov-check">
                  <span className="ov-box" aria-hidden="true" />
                  <span className="ov-check-label">{t(`overview.setup.${s.key}.title`)}</span>
                </Link>
                <SkipSuggestion />
              </span>
            ) : (
              <Link to={s.to} className="ov-check">
                <span className="ov-box" aria-hidden="true" />
                <span className="ov-check-label">{t(`overview.setup.${s.key}.title`)}</span>
                <Icon name="chevronRight" size={14} />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Puts the optional setup off ("Later") or brings it back; stored on the account. */
function useSetupDismissed(): [boolean, (value: boolean) => Promise<void>] {
  const { refresh } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const set = async (value: boolean) => {
    setBusy(true);
    try {
      await api.updateMe({ setupDismissed: value });
      await refresh();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusy(false);
    }
  };
  return [busy, set];
}

/** Setup put off: one quiet way back to the checklist. */
function SetupResume() {
  const t = useT();
  const [busy, dismiss] = useSetupDismissed();
  return (
    <div>
      <Button
        size="sm"
        variant="ghost"
        icon="list"
        loading={busy}
        onClick={() => void dismiss(false)}
      >
        {t("overview.setup.reopen")}
      </Button>
    </div>
  );
}

/** "Not now" on the passkey suggestion: dismissed on the server, then `me` reloads without it. */
function SkipSuggestion() {
  const t = useT();
  const { refresh } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const skip = async () => {
    setBusy(true);
    try {
      await api.dismissSecuritySuggestion();
      await refresh();
    } catch (err) {
      toast(errorMessage(err), "danger");
      setBusy(false);
    }
  };
  return (
    <Button
      size="sm"
      variant="ghost"
      className="ov-check-skip"
      loading={busy}
      onClick={() => void skip()}
      aria-label={t("overview.setup.security.notNowLabel")}
    >
      {t("overview.setup.security.notNow")}
    </Button>
  );
}

/** First run: setup is the page. Numbered step cards, the next one in ink. */
function FirstRunSetup({
  steps,
  canShare,
  profileUrl,
  retryCalendars,
  retrying,
}: {
  steps: Step[];
  canShare: boolean;
  profileUrl: string;
  retryCalendars: () => void;
  retrying: boolean;
}) {
  const t = useT();
  const [busy, dismiss] = useSetupDismissed();
  const done = steps.filter((s) => s.state === "done").length;
  const nextKey = steps.find((s) => s.state !== "done")?.key;
  return (
    <section className="card ov-firstrun" aria-labelledby="ov-firstrun-title">
      <div className="ov-firstrun-head">
        <div>
          <h2 id="ov-firstrun-title">{t("overview.setup.firstRunTitle")}</h2>
          <p>
            {t("overview.setup.firstRunBody")} {t("overview.setup.optional")}
          </p>
        </div>
        <div className="row">
          <p className="ov-firstrun-count">
            <span className="ov-firstrun-done">{done}</span>
            <span>{t("overview.setup.ofTotal", { total: steps.length })}</span>
          </p>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void dismiss(true)}>
            {t("overview.setup.later")}
          </Button>
        </div>
      </div>
      <Progress done={done} total={steps.length} />
      <ol className="ov-steps" style={{ "--steps": steps.length } as CSSProperties}>
        {steps.map((s, i) => {
          const isNext = s.key === nextKey;
          const number = String(i + 1).padStart(2, "0");
          const cls = ["ov-step", s.state, isNext && "next"].filter(Boolean).join(" ");
          return (
            <li key={s.key} className={cls}>
              <div className="ov-step-top">
                {s.state === "done" ? (
                  <span className="ov-step-ok" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                ) : isNext ? (
                  <span className="ov-step-next">
                    <span className="ov-step-ring" aria-hidden="true" />
                    {t("overview.setup.next")}
                  </span>
                ) : (
                  <span />
                )}
                <span className="ov-step-num" aria-hidden="true">
                  {number}
                </span>
              </div>
              <h3 className="ov-step-title">
                {s.state === "done"
                  ? t(`overview.setup.${s.key}.doneTitle`)
                  : s.state === "error"
                    ? t("overview.setup.calendar.error")
                    : t(`overview.setup.${s.key}.title`)}
                {s.state === "done" && (
                  <span className="sr-only">. {t("overview.setup.done")}</span>
                )}
              </h3>
              <p className="ov-step-body">
                {s.state === "done"
                  ? s.detail
                  : s.state === "error"
                    ? t("overview.setup.calendar.errorBody")
                    : t(`overview.setup.${s.key}.body`)}
              </p>
              {s.state === "todo" && (
                <Link
                  to={s.to}
                  className={buttonClass({
                    variant: isNext ? "primary" : "secondary",
                    size: "sm",
                    className: "ov-step-action",
                  })}
                >
                  {t(`overview.setup.${s.key}.action`)}
                </Link>
              )}
              {s.state === "error" && (
                <Button
                  size="sm"
                  icon="refresh"
                  className="ov-step-action"
                  loading={retrying}
                  onClick={retryCalendars}
                >
                  {t("action.retry")}
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      {canShare && (
        <div className="ov-firstrun-link">
          <span className="ov-url">
            <Icon name="link" size={14} />
            <span className="mono truncate">{profileUrl.replace(/^https?:\/\//, "")}</span>
          </span>
          <CopyButton text={profileUrl} label={t("overview.link.copy")} />
          <a
            className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t("nav.openBookingPage")}
            title={t("nav.openBookingPage")}
          >
            <Icon name="external" size={14} />
          </a>
        </div>
      )}
    </section>
  );
}

/** What Home becomes once bookings arrive, shown quietly under the first run steps. */
function FirstRunPreview() {
  const t = useT();
  const ghostRows = ["a", "b", "c"];
  return (
    <section className="ov-preview" aria-labelledby="ov-preview-label">
      <p id="ov-preview-label" className="ov-preview-label">
        <Icon name="eye" size={14} />
        {t("overview.preview.label")}
      </p>
      <div className="ov-cols ov-preview-cols" aria-hidden="true">
        <div className="card ov-preview-card">
          <div className="ov-card-head">
            <h3>{t("overview.agenda.today")}</h3>
            <span className="ov-preview-muted">{t("overview.agenda.all")}</span>
          </div>
          <div className="ov-preview-agenda">
            <div className="ov-ghosts">
              {ghostRows.map((k) => (
                <div key={k} className="ov-ghost-row">
                  <span className="ov-ghost-time">
                    <i />
                    <i />
                  </span>
                  <span className="ov-ghost-bar" />
                  <span className="ov-ghost-text">
                    <i />
                    <i />
                  </span>
                </div>
              ))}
            </div>
            <div className="ov-preview-empty">
              <p className="ov-preview-title">{t("overview.next.emptyTitle")}</p>
              <p>{t("overview.next.emptyBody")}</p>
            </div>
          </div>
        </div>
        <div className="card ov-preview-card">
          <div className="ov-card-head">
            <h3>{t("overview.preview.week")}</h3>
          </div>
          <dl className="ov-preview-week">
            {(["bookings", "time", "cancellations"] as const).map((k) => (
              <div key={k}>
                <dt>{t(`overview.preview.${k}`)}</dt>
                <dd>
                  <i />
                  {t(`overview.preview.${k}Body`)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

/** Setup complete with nothing booked yet: the one brand moment on Home. */
function ReadyMoment({ profileUrl, onDismiss }: { profileUrl: string; onDismiss: () => void }) {
  const t = useT();
  return (
    <section className="ov-ready" aria-labelledby="ov-ready-title">
      <span className="ov-ready-mark" aria-hidden="true">
        <Icon name="check" size={20} />
      </span>
      <div className="ov-ready-text">
        <h2 id="ov-ready-title">{t("overview.ready.title")}</h2>
        <p>{t("overview.ready.body")}</p>
        <div className="ov-ready-actions">
          <span className="ov-url">
            <Icon name="link" size={14} />
            <span className="mono truncate">{profileUrl.replace(/^https?:\/\//, "")}</span>
          </span>
          <CopyButton
            text={profileUrl}
            label={t("overview.link.copy")}
            variant="primary"
            size="md"
          />
          <a
            className={buttonClass({ variant: "ghost" })}
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="external" size={16} />
            {t("nav.openBookingPage")}
          </a>
        </div>
      </div>
      <Button size="sm" variant="ghost" className="ov-ready-close" onClick={onDismiss}>
        {t("overview.ready.dismiss")}
      </Button>
    </section>
  );
}

// ── Booking link ─────────────────────────────────────────────────────────────

function LinkCard({
  profileUrl,
  eventTypes,
  canShare,
  shareReason,
}: {
  profileUrl: string;
  eventTypes: EventType[];
  canShare: boolean;
  /** Why the profile link cannot be copied yet. */
  shareReason: string;
}) {
  const t = useT();
  const shown = eventTypes.slice(0, LINK_TYPES);
  const more = eventTypes.length - shown.length;
  return (
    <section className="card ov-link" aria-labelledby="ov-link-title">
      <div className="ov-card-head stacked">
        <h2 id="ov-link-title">{t("overview.link.title")}</h2>
        <p>{t("overview.link.body")}</p>
      </div>
      <div className="ov-link-body">
        <span className="ov-url">
          <Icon name="link" size={14} />
          <span className="mono truncate" title={profileUrl}>
            {profileUrl.replace(/^https?:\/\//, "")}
          </span>
        </span>
        <div className="ov-link-actions">
          {canShare ? (
            <CopyButton text={profileUrl} label={t("overview.link.copy")} />
          ) : (
            <Button size="sm" icon="copy" disabled title={shareReason}>
              {t("overview.link.copy")}
            </Button>
          )}
          <a
            className={buttonClass({ variant: "ghost", size: "sm" })}
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="external" size={14} />
            {t("overview.link.open")}
          </a>
        </div>
        {!canShare && <p className="ov-link-note">{shareReason}</p>}
      </div>
      {shown.length > 0 && (
        <ul className="ov-types">
          {shown.map((e) => (
            <li key={e.id}>
              <span
                className="ov-type-dot"
                aria-hidden="true"
                style={eventColorVars(e.color) as CSSProperties}
              />
              <span className="ov-type-title truncate">{e.title}</span>
              <span className="ov-type-len">{formatDuration(t, e.durationMinutes)}</span>
              <CopyButton
                text={`${window.location.origin}${e.bookingPath}`}
                label={t("overview.link.copyType", { title: e.title })}
                variant="ghost"
                iconOnly
              />
            </li>
          ))}
        </ul>
      )}
      {(more > 0 || eventTypes.length === 0) && (
        <Link to="/app/event-types" className="ov-card-foot">
          {more > 0 ? plural(t, "overview.link.moreTypes", more) : t("overview.link.allTypes")}
          <Icon name="chevronRight" size={14} />
        </Link>
      )}
    </section>
  );
}

// ── Loading ──────────────────────────────────────────────────────────────────

function OverviewSkeleton() {
  const t = useT();
  const tiles = [
    "overview.stats.today",
    "overview.stats.week",
    "overview.stats.time",
    "overview.stats.cancellations",
  ];
  const rows = ["a", "b", "c", "d"];
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        {t("state.loading")}
      </span>
      <div className="ov-stats">
        <StatStrip>
          {tiles.map((k) => (
            <StatTile key={k} label={t(k)} value={undefined} loading />
          ))}
        </StatStrip>
      </div>
      <div className="ov-cols">
        <div className="ov-main">
          <div className="card ov-agenda">
            <div className="ov-card-head">
              <Skeleton height={22} width={88} />
            </div>
            <div className="ov-agenda-body">
              {rows.map((k) => (
                <div key={k} className="ov-row skeleton-row">
                  <span className="ov-when">
                    <Skeleton height={18} width={48} />
                    <Skeleton height={12} width={36} />
                  </span>
                  <span className="ov-bar" />
                  <span className="ov-what">
                    <Skeleton height={14} width="45%" />
                    <Skeleton height={12} width="70%" />
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="ov-side">
          <div className="card ov-skel-card">
            <Skeleton height={12} width={96} />
            <Skeleton height={26} width="60%" />
            <Skeleton height={14} width="40%" />
            <Skeleton height={36} />
          </div>
          <div className="card ov-skel-card">
            <Skeleton height={18} width="50%" />
            <Skeleton height={36} />
            <Skeleton height={14} width="80%" />
            <Skeleton height={14} width="70%" />
          </div>
        </div>
      </div>
    </div>
  );
}
