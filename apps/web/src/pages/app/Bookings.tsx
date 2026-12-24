import type { Booking, BookingScope } from "@marscal/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../../api";
import { BookingActionDialog, type ReasonAction } from "../../components/bookings/BookingDialogs";
import {
  BookingInspector,
  BookingInspectorPlaceholder,
} from "../../components/bookings/BookingInspector";
import {
  BookingList,
  BookingListSkeleton,
  type Grouping,
} from "../../components/bookings/BookingList";
import { PendingStrip } from "../../components/bookings/PendingStrip";
import { useDebounced } from "../../components/bookings/useDebounced";
import "../../components/bookings/bookings.css";
import type { IconName } from "../../components/icons";
import {
  Alert,
  Button,
  CopyButton,
  Empty,
  ErrorNote,
  errorMessage,
  InspectorLayout,
  Kbd,
  PageChrome,
  PageHead,
  RefetchLine,
  SearchInput,
  Segmented,
  Tabs,
  useChrome,
  useLoad,
  useToast,
} from "../../components/ui";
import { useT } from "../../i18n";
import { useMe } from "../../session";

const SCOPES: BookingScope[] = ["upcoming", "pending", "recurring", "past", "cancelled"];
const EMPTY_ICON: Record<BookingScope, IconName> = {
  upcoming: "calendar",
  pending: "checkCircle",
  recurring: "repeat",
  past: "clock",
  cancelled: "calendar",
};
/** The API returns at most this many rows per request. */
const LIMIT = 200;
const GROUPING_KEY = "marscal.bookings.grouping";

function isScope(v: string | null): v is BookingScope {
  return SCOPES.includes(v as BookingScope);
}

function readGrouping(): Grouping {
  try {
    return localStorage.getItem(GROUPING_KEY) === "week" ? "week" : "day";
  } catch {
    return "day";
  }
}

/** Ticks every 30 seconds so the now line, Join and relative times stay current. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Phones group by day only, like the mobile design; the control is hidden there. */
function useNarrow(): boolean {
  const query = "(max-width: 600px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT"
  );
}

export function BookingsPage() {
  const t = useT();
  const me = useMe();
  const chrome = useChrome();
  const toast = useToast();
  const now = useNow();
  const narrow = useNarrow();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const scope: BookingScope = isScope(tab) ? tab : "upcoming";
  const openUid = params.get("open");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const [eventType, setEventType] = useState("");
  const [grouping, setGroupingState] = useState<Grouping>(readGrouping);
  const [dialog, setDialog] = useState<{ action: ReasonAction; booking: Booking } | null>(null);
  const [accepting, setAccepting] = useState<Set<string>>(() => new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  const managedTeams = me.teams.filter((team) => team.role === "owner" || team.role === "admin");
  // The team filter lives in the URL (?team=<id>), so other pages can link to a team's bookings.
  const teamParam = params.get("team");
  const teamId = managedTeams.some((item) => item.id === teamParam) ? (teamParam ?? "") : "";
  const hour12 = me.timeFormat === 12;
  const team = teamId || undefined;

  // useLoad keeps only the newest response, so a slow earlier search never wins.
  const list = useLoad(
    async () => ({
      scope,
      rows: await api.bookings(scope, { teamId: team, q: q || undefined }),
    }),
    [scope, teamId, q],
  );
  const pending = useLoad(() => api.bookings("pending", { teamId: team }), [teamId]);
  // The Upcoming count when the list on screen is another tab or a search.
  const needUpcoming = scope !== "upcoming" || Boolean(q);
  const upcoming = useLoad(
    async () => (needUpcoming ? api.bookings("upcoming", { teamId: team }) : null),
    [teamId, needUpcoming],
  );

  // Same tab: keep the rows on screen while a search or filter refetches.
  const rows = list.data?.scope === scope ? list.data.rows : undefined;
  const eventTypes = useMemo(() => {
    const titles = new Set((rows ?? []).map((b) => b.eventTypeTitle ?? b.title));
    if (eventType) titles.add(eventType);
    return [...titles].sort((a, b) => a.localeCompare(b));
  }, [rows, eventType]);
  const visible = useMemo(
    () => rows?.filter((b) => !eventType || (b.eventTypeTitle ?? b.title) === eventType),
    [rows, eventType],
  );

  const upcomingCount = needUpcoming ? upcoming.data?.length : rows?.length;
  const pendingCount = pending.data?.length;
  const countOf = (n: number | undefined) => (n !== undefined && n < LIMIT ? n : undefined);

  // ── Selection lives in the URL (?open=<uid>), so links open the inspector on any tab.
  const update = useCallback(
    (change: (p: URLSearchParams) => void) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          change(p);
          return p;
        },
        { replace: true },
      ),
    [setParams],
  );
  /** Closes the inspector if it still shows this booking. */
  const deselect = useCallback(
    (uid: string) =>
      update((p) => {
        if (p.get("open") === uid) p.delete("open");
      }),
    [update],
  );
  const select = useCallback(
    (uid: string | null) =>
      update((p) => {
        if (uid) p.set("open", uid);
        else p.delete("open");
      }),
    [update],
  );
  function setScope(next: BookingScope) {
    update((p) => {
      if (next === "upcoming") p.delete("tab");
      else p.set("tab", next);
      p.delete("open");
    });
  }
  function setTeamId(next: string) {
    update((p) => {
      if (next) p.set("team", next);
      else p.delete("team");
    });
  }
  function setGrouping(next: Grouping) {
    setGroupingState(next);
    try {
      localStorage.setItem(GROUPING_KEY, next);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }

  const index = visible && openUid ? visible.findIndex((b) => b.uid === openUid) : -1;
  const known =
    (index >= 0 ? visible?.[index] : undefined) ??
    rows?.find((b) => b.uid === openUid) ??
    pending.data?.find((b) => b.uid === openUid);
  const needFetch = Boolean(openUid && rows && !known);
  const fetched = useLoad(
    async () => (needFetch && openUid ? api.booking(openUid) : null),
    [openUid, needFetch],
  );
  const fetchedBooking = fetched.data && fetched.data.uid === openUid ? fetched.data : undefined;
  const selected = known ?? fetchedBooking;

  // ── Actions
  function refresh() {
    void list.reload();
    void pending.reload();
    if (needUpcoming) void upcoming.reload();
    chrome?.refreshCounts();
  }
  async function accept(b: Booking) {
    setAccepting((s) => new Set(s).add(b.uid));
    try {
      await api.bookingAction(b.uid, "confirm");
      toast(t("bookings.toast.accepted"), "success");
      deselect(b.uid);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setAccepting((s) => {
        const next = new Set(s);
        next.delete(b.uid);
        return next;
      });
    }
  }
  const isAccepting = (uid: string) => accepting.has(uid);

  // ── Keyboard: / searches, j and k step through the list.
  const stepRef = useRef<(delta: number) => void>(() => {});
  stepRef.current = (delta: number) => {
    if (!visible || visible.length === 0) return;
    const next = index < 0 ? (delta > 0 ? 0 : visible.length - 1) : index + delta;
    const b = visible[Math.max(0, Math.min(visible.length - 1, next))];
    if (b) select(b.uid);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector(".overlay, .cmd-overlay")) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "j") stepRef.current(1);
      else if (e.key === "k") stepRef.current(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keep the open row in view: a link with ?open= or j and k can pick a row
  // below the fold. Once per booking, so a refetch never moves the list back.
  const scrolledUid = useRef<string | null>(null);
  useEffect(() => {
    if (!openUid || !visible || scrolledUid.current === openUid) return;
    const row = document.querySelector<HTMLElement>(
      ".bk-page .bk-row.selected, .bk-page .bk-strip li.selected",
    );
    if (!row) return;
    scrolledUid.current = openUid;
    row.scrollIntoView({ block: "nearest" });
  }, [openUid, visible]);

  const filtered = Boolean(q || eventType);
  const showStrip = scope === "upcoming" && !filtered && (pending.data?.length ?? 0) > 0;
  const bookingUrl = `${window.location.origin}/${me.username}`;

  const inspector = openUid ? (
    selected ? (
      <BookingInspector
        key={selected.uid}
        booking={selected}
        now={now}
        notInList={!known}
        nav={
          index >= 0 && visible
            ? {
                position: { index: index + 1, total: visible.length },
                onPrevious: index > 0 ? () => select(visible[index - 1]?.uid ?? null) : undefined,
                onNext:
                  index < visible.length - 1
                    ? () => select(visible[index + 1]?.uid ?? null)
                    : undefined,
              }
            : {}
        }
        accepting={isAccepting(selected.uid)}
        onAccept={() => void accept(selected)}
        onAction={(action) => setDialog({ action, booking: selected })}
        onChanged={() => {
          refresh();
          if (fetchedBooking) void fetched.reload();
        }}
        onClose={() => select(null)}
      />
    ) : (
      <BookingInspectorPlaceholder
        error={fetched.loading ? undefined : fetched.error}
        onClose={() => select(null)}
        onRetry={() => void fetched.reload()}
      />
    )
  ) : null;

  return (
    <>
      <PageChrome
        width="full"
        actions={
          <span className="bk-top-actions">
            <CopyButton text={bookingUrl} label={t("nav.copyBookingLink")} size="md" />
          </span>
        }
      />
      <InspectorLayout inspector={inspector} onDismiss={() => select(null)}>
        <div className="page bk-page">
          <PageHead title={t("bookings.title")} compact />

          <Tabs
            value={scope}
            onChange={setScope}
            label={t("bookings.tabs")}
            tabs={SCOPES.map((s) => ({
              value: s,
              label: t(`bookings.tab.${s}`),
              count:
                s === "upcoming"
                  ? countOf(upcomingCount)
                  : s === "pending" && pendingCount
                    ? countOf(pendingCount)
                    : undefined,
            }))}
          />

          <div className="bk-filters">
            <SearchInput
              ref={searchRef}
              className="bk-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("bookings.searchPlaceholder")}
              aria-label={t("bookings.search")}
              maxLength={100}
            />
            <select
              className="bk-select"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              aria-label={t("bookings.eventTypeFilter")}
            >
              <option value="">{t("bookings.allEventTypes")}</option>
              {eventTypes.map((title) => (
                <option key={title} value={title}>
                  {title}
                </option>
              ))}
            </select>
            {managedTeams.length > 0 && (
              <select
                className="bk-select"
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                aria-label={t("bookings.teamFilter")}
              >
                <option value="">{t("bookings.allBookings")}</option>
                {managedTeams.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            )}
            <Segmented
              className="bk-grouping"
              size="sm"
              value={grouping}
              onChange={setGrouping}
              label={t("bookings.grouping")}
              options={[
                { value: "day", label: t("bookings.group.day") },
                { value: "week", label: t("bookings.group.week") },
              ]}
            />
          </div>

          <RefetchLine active={list.loading && Boolean(rows)} />

          {showStrip && pending.data && (
            <PendingStrip
              rows={pending.data}
              zone={me.timezone}
              hour12={hour12}
              selectedUid={openUid}
              accepting={isAccepting}
              onAccept={(b) => void accept(b)}
              onReject={(b) => setDialog({ action: "reject", booking: b })}
              onOpen={(b) => select(b.uid)}
              onViewAll={() => setScope("pending")}
            />
          )}

          {list.error && !rows ? (
            <ErrorNote error={list.error} onRetry={() => void list.reload()} />
          ) : !rows || !visible ? (
            <BookingListSkeleton />
          ) : visible.length === 0 ? (
            filtered ? (
              <Empty
                kind="filtered"
                title={t("bookings.empty.searchTitle")}
                action={
                  <Button
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setEventType("");
                    }}
                  >
                    {t("bookings.clearFilters")}
                  </Button>
                }
              >
                {q
                  ? t("bookings.empty.search", { q, tab: t(`bookings.tab.${scope}`) })
                  : t("bookings.empty.filter", { tab: t(`bookings.tab.${scope}`) })}
              </Empty>
            ) : (
              <div className="bk-empty">
                <Empty
                  icon={EMPTY_ICON[scope]}
                  title={t(`bookings.empty.${scope}.title`)}
                  action={
                    scope === "upcoming" ? (
                      <CopyButton
                        text={bookingUrl}
                        label={t("nav.copyBookingLink")}
                        variant="primary"
                        size="md"
                      />
                    ) : undefined
                  }
                >
                  {t(`bookings.empty.${scope}.body`)}
                </Empty>
              </div>
            )
          ) : (
            <>
              {list.error ? (
                <ErrorNote error={list.error} onRetry={() => void list.reload()} />
              ) : null}
              {rows.length >= LIMIT && <Alert tone="neutral">{t("bookings.limitNote")}</Alert>}
              <BookingList
                rows={visible}
                zone={me.timezone}
                hour12={hour12}
                grouping={narrow ? "day" : grouping}
                now={now}
                nowLine={scope === "upcoming" || scope === "recurring"}
                closed={scope === "cancelled"}
                selectedUid={openUid}
                actions={{
                  inline: scope === "pending",
                  accepting: isAccepting,
                  onAccept: (b) => void accept(b),
                  onReject: (b) => setDialog({ action: "reject", booking: b }),
                }}
                onOpen={(b) => select(b.uid)}
              />
              <p className="bk-keys" aria-hidden="true">
                <Kbd>j</Kbd>
                <Kbd>k</Kbd> {t("bookings.keys.move")}
                <span className="bk-keys-sep" />
                <Kbd>/</Kbd> {t("bookings.keys.search")}
                <span className="bk-keys-sep" />
                <Kbd>esc</Kbd> {t("bookings.keys.close")}
              </p>
            </>
          )}
        </div>
      </InspectorLayout>

      {dialog && (
        <BookingActionDialog
          action={dialog.action}
          booking={dialog.booking}
          onClose={() => setDialog(null)}
          onDone={() => {
            deselect(dialog.booking.uid);
            setDialog(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
