import {
  CALENDARS_PER_READING,
  type CalendarConnection,
  type CalendarReading,
  type CalendarsOverview,
  type CalendarUse,
  type ConnectedCalendar,
} from "@marscal/contracts";
import { type CalendarFinding, type ReviewCalendar, reviewCalendars } from "@marscal/core";
import { DateTime } from "luxon";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router";
import { api } from "../../api";
import { isNew } from "../../components/calendars/ConnectionCard";
import "../../components/calendars/calendars.css";
import "../../components/calendars/review.css";
import { Icon } from "../../components/icons";
import {
  Alert,
  BackLink,
  Badge,
  Button,
  buttonClass,
  Checkbox,
  Empty,
  ErrorNote,
  errorMessage,
  PageChrome,
  PageHead,
  SearchInput,
  Section,
  Segmented,
  Skeleton,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";

const USES: CalendarUse[] = ["block", "show", "ignore"];
const HIDDEN_KEY = "marscal.calendarReview.hidden";

type Row = ConnectedCalendar & { connection: CalendarConnection; destination: boolean };

const currentUse = (c: ConnectedCalendar): CalendarUse =>
  c.ignored ? "ignore" : c.checkConflicts ? "block" : "show";

/** Reads the calendars a few at a time, so the page fills up and no request takes long. */
function useReadings(ids: string[]) {
  const [readings, setReadings] = useState<ReadonlyMap<string, CalendarReading>>(new Map());
  const waiting = ids.filter((id) => !readings.has(id));
  const next = waiting.slice(0, CALENDARS_PER_READING).join();
  useEffect(() => {
    if (!next) return;
    let current = true;
    const asked = next.split(",");
    void api
      .readCalendars(asked)
      .catch((): CalendarReading[] => [])
      .then((found) => {
        if (!current) return;
        setReadings((before) => {
          const after = new Map(before);
          for (const id of asked)
            after.set(
              id,
              found.find((r) => r.id === id) ?? {
                id,
                externalId: id,
                readable: false,
                lastEventAt: null,
                events: [],
              },
            );
          return after;
        });
      });
    return () => {
      current = false;
    };
  }, [next]);
  return { readings, waiting: waiting.length, again: () => setReadings(new Map()) };
}

/** Suggestions the person hid, in this browser. One that changes appears again. */
function useHidden() {
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
      return Array.isArray(stored) ? stored.map(String) : [];
    } catch {
      return [];
    }
  });
  const save = (keys: string[]) => {
    setHidden(keys);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(keys));
    } catch {
      // Private windows may refuse: then it stays hidden until the page closes.
    }
  };
  return { hidden, save };
}

const keyOf = (f: CalendarFinding) =>
  JSON.stringify([
    f.rule,
    [...f.calendarIds].sort(),
    f.rule === "different_times" ? [f.title, ...f.copies.map((c) => c.start)] : null,
  ]);

function toReview(row: Row, reading: CalendarReading): ReviewCalendar {
  return {
    id: row.id,
    externalId: reading.externalId,
    name: row.name,
    kind: row.kind,
    readOnly: row.readOnly,
    blocks: row.checkConflicts,
    destination: row.destination,
    isNew: isNew(row),
    lastEventAt: reading.lastEventAt ? Date.parse(reading.lastEventAt) : null,
    events: reading.events.map((e) => ({
      ...e,
      start: Date.parse(e.start),
      end: Date.parse(e.end),
    })),
  };
}

/** Compares every connected calendar and helps to put them in order. */
export function CalendarReviewPage() {
  const t = useT();
  const { data, error, reload, setData } = useLoad(() => api.calendars());
  const crumbs = [
    { label: t("nav.availability"), to: "/app/availability" },
    { label: t("availability.tab.calendars"), to: "/app/availability?tab=calendars" },
    { label: t("review.title") },
  ];
  if (data && !data.review) return <Navigate to="/app/calendars" replace />;
  return (
    <div className="review">
      <PageChrome crumbs={crumbs} />
      {error && !data ? (
        <ErrorNote error={error} title={t("calendars.loadError")} onRetry={() => void reload()} />
      ) : data ? (
        <Review overview={data} onChange={setData} />
      ) : (
        <>
          <PageHead title={t("review.title")} lead={t("review.lead")} />
          <Skeleton height={160} />
        </>
      )}
    </div>
  );
}

function Review({
  overview,
  onChange,
}: {
  overview: CalendarsOverview;
  onChange: (o: CalendarsOverview) => void;
}) {
  const t = useT();
  const toast = useToast();
  const { hidden, save } = useHidden();
  const [saving, setSaving] = useState(false);
  const rows = useMemo(
    () =>
      overview.connections.flatMap((connection) =>
        connection.calendars.map(
          (c): Row => ({
            ...c,
            connection,
            destination: c.id === overview.destinationCalendarId,
          }),
        ),
      ),
    [overview],
  );
  const compared = useMemo(
    () => rows.filter((r) => !r.ignored && !r.missing && r.connection.status === "ok"),
    [rows],
  );
  const { readings, waiting, again } = useReadings(compared.map((r) => r.id));
  const findings = useMemo(() => {
    if (waiting) return [];
    return reviewCalendars(
      compared.flatMap((row) => {
        const reading = readings.get(row.id);
        return reading?.readable ? [toReview(row, reading)] : [];
      }),
    );
  }, [compared, readings, waiting]);

  const visible = findings.filter((f) => !hidden.includes(keyOf(f)));
  const names = new Map(rows.map((r) => [r.id, r]));
  const broken = overview.connections.filter((c) => c.status === "error");
  const unreadable = compared.filter((r) => readings.get(r.id)?.readable === false);

  /** Applies each change in order; the toast can put every calendar back. */
  async function change(changes: { ids: string[]; use: CalendarUse }[]) {
    const real = changes
      .map(({ ids, use }) => ({
        use,
        ids: ids.filter((id) => {
          const row = names.get(id);
          return row && currentUse(row) !== use;
        }),
      }))
      .filter((c) => c.ids.length);
    if (!real.length) return;
    const touched = real.flatMap((c) => c.ids);
    const before = USES.map((use) => ({
      use,
      ids: touched.filter((id) => currentUse(names.get(id) as Row) === use),
    })).filter((c) => c.ids.length);
    const apply = async (list: typeof real) => {
      setSaving(true);
      try {
        for (const { ids, use } of list) onChange(await api.setCalendarsUse(ids, use));
        return true;
      } catch (err) {
        toast(errorMessage(err), "danger");
        return false;
      } finally {
        setSaving(false);
      }
    };
    if (await apply(real))
      toast(plural(t, "review.done", touched.length), "success", {
        action: { label: t("review.undo"), onClick: () => void apply(before) },
      });
  }

  if (!rows.length)
    return (
      <>
        <PageHead title={t("review.title")} lead={t("review.lead")} />
        <div className="card">
          <Empty
            title={t("review.empty.title")}
            action={
              <Link className={buttonClass({ variant: "primary" })} to="/app/calendars">
                {t("review.empty.action")}
              </Link>
            }
          >
            {t("review.empty.body")}
          </Empty>
        </div>
      </>
    );

  return (
    <>
      <PageHead
        title={t("review.title")}
        lead={t("review.lead")}
        back={<BackLink to="/app/calendars" label={t("availability.tab.calendars")} />}
        actions={
          <Button icon="refresh" onClick={again} disabled={waiting > 0}>
            {t("review.again")}
          </Button>
        }
      />

      <div className="review-notices">
        {broken.length > 0 && (
          <Alert
            tone="warning"
            title={plural(t, "review.broken.title", broken.length)}
            action={
              <Link className={buttonClass({ size: "sm" })} to="/app/calendars">
                {t("review.empty.action")}
              </Link>
            }
          >
            {t("review.broken.body", { accounts: broken.map((c) => c.account).join(", ") })}
          </Alert>
        )}
        {!waiting && unreadable.length > 0 && (
          <Alert tone="warning" title={plural(t, "review.unreadable.title", unreadable.length)}>
            {unreadable.map((r) => r.name).join(", ")}
          </Alert>
        )}
      </div>

      {waiting > 0 ? (
        <div className="card review-progress" role="status">
          <span>
            {t("review.reading", {
              done: Math.min(compared.length - waiting + 1, compared.length),
              total: compared.length,
            })}
          </span>
          <progress value={compared.length - waiting} max={compared.length} />
        </div>
      ) : (
        <Section
          title={
            visible.length ? (
              <>
                {t("review.findings")} <span className="review-count">{visible.length}</span>
              </>
            ) : (
              t("review.fine.title")
            )
          }
          description={
            visible.length ? undefined : t("review.fine.body", { count: compared.length })
          }
          actions={
            findings.length > visible.length && (
              <span className="review-hidden">
                {plural(t, "review.dismissed", findings.length - visible.length)}
                <Button size="sm" variant="ghost" onClick={() => save([])}>
                  {t("review.dismissed.show")}
                </Button>
              </span>
            )
          }
        >
          {visible.length > 0 && (
            <ul className="review-findings">
              {visible.map((f) => (
                <FindingCard
                  key={keyOf(f)}
                  finding={f}
                  rows={names}
                  saving={saving}
                  onChange={(changes) => void change(changes)}
                  onHide={() => save([...hidden, keyOf(f)])}
                />
              ))}
            </ul>
          )}
        </Section>
      )}

      <Inventory
        rows={rows}
        readings={readings}
        saving={saving}
        onChange={(ids, use) => void change([{ ids, use }])}
      />
    </>
  );
}

function FindingCard({
  finding: f,
  rows,
  saving,
  onChange,
  onHide,
}: {
  finding: CalendarFinding;
  rows: ReadonlyMap<string, Row>;
  saving: boolean;
  onChange: (changes: { ids: string[]; use: CalendarUse }[]) => void;
  onHide: () => void;
}) {
  const t = useT();
  const me = useMe();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(f.calendarIds));
  const name = (id: string) => rows.get(id)?.name ?? "";
  const first = f.rule === "same_calendar" ? f.keepId : (f.calendarIds[0] as string);
  const count = f.calendarIds.length;
  const use = "use" in f ? f.use : undefined;
  const choice = use !== undefined && count > 1;

  const when = (c: { start: number; allDay: boolean }) =>
    DateTime.fromMillis(c.start, { zone: me.timezone }).toFormat(
      c.allDay ? "cccc d LLLL" : `cccc d LLLL, ${timeFormat(me.timeFormat === 12)}`,
    );
  const title =
    f.rule === "different_times"
      ? f.title
        ? t("review.different_times.title", { title: f.title })
        : t("review.different_times.untitled")
      : f.rule === "not_blocking" || f.rule === "same_calendar"
        ? t(`review.${f.rule}.title`, { calendar: name(first) })
        : f.rule === "reference_blocks"
          ? t("review.reference_blocks.title")
          : plural(t, `review.${f.rule}.title`, f.rule === "repeated" ? f.events : count);
  const body =
    f.rule === "not_blocking"
      ? plural(t, "review.not_blocking.body", f.events)
      : t(`review.${f.rule}.body`, { calendar: name(first) });

  function apply() {
    if (!use) return;
    const ids = f.calendarIds.filter((id) => chosen.has(id));
    // The calendar to keep blocks first, so no busy time is free in between.
    const keep =
      f.rule === "same_calendar" && f.keepBlocks
        ? [{ ids: [f.keepId], use: "block" as const }]
        : [];
    onChange([...keep, { ids, use }]);
  }

  return (
    <li className="card review-finding">
      <Icon
        name={use || f.rule === "different_times" ? "alert" : "info"}
        className={use === "block" || f.rule === "different_times" ? "urgent" : undefined}
      />
      <div className="review-finding-body">
        <h3>{title}</h3>
        <p>{body}</p>
        {f.rule === "different_times" ? (
          <ul className="review-names">
            {f.copies.map((c) => (
              <li key={c.calendarId}>
                <strong>{when(c)}</strong> <Where row={rows.get(c.calendarId)} />
              </li>
            ))}
          </ul>
        ) : (
          (count > 1 || f.rule !== "not_blocking") && (
            <ul className="review-names">
              {f.calendarIds.map((id) => (
                <li key={id}>
                  {choice ? (
                    <Checkbox
                      checked={chosen.has(id)}
                      onChange={(on) =>
                        setChosen((before) => {
                          const after = new Set(before);
                          if (on) after.add(id);
                          else after.delete(id);
                          return after;
                        })
                      }
                      label={<Where row={rows.get(id)} />}
                    />
                  ) : (
                    <Where row={rows.get(id)} />
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </div>
      <div className="review-finding-actions">
        {use && (
          <Button size="sm" variant="primary" onClick={apply} disabled={saving || !chosen.size}>
            {t(`review.do.${use}`)}
            {choice && ` (${chosen.size})`}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onHide}>
          {t("review.dismiss")}
        </Button>
      </div>
    </li>
  );
}

/** "Work · ada@example.com": two accounts often have calendars with one name. */
function Where({ row }: { row: Row | undefined }): ReactNode {
  if (!row) return null;
  return (
    <span className="review-where">
      {row.name}
      {row.name !== row.connection.account && <span> · {row.connection.account}</span>}
    </span>
  );
}

function Inventory({
  rows,
  readings,
  saving,
  onChange,
}: {
  rows: Row[];
  readings: ReadonlyMap<string, CalendarReading>;
  saving: boolean;
  onChange: (ids: string[], use: CalendarUse) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | CalendarUse>("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const wanted = query.trim().toLowerCase();
  const found = rows.filter(
    (r) =>
      (filter === "all" || currentUse(r) === filter) &&
      `${r.name} ${r.connection.account}`.toLowerCase().includes(wanted),
  );
  // What a filter hides is not changed by a button below it.
  const chosen = found.filter((r) => selected.has(r.id));
  const select = (ids: string[], on: boolean) =>
    setSelected((before) => {
      const after = new Set(before);
      for (const id of ids)
        if (on) after.add(id);
        else after.delete(id);
      return after;
    });

  function activity(r: Row): string {
    const reading = readings.get(r.id);
    if (!reading || r.ignored) return "";
    if (!reading.readable) return t("review.unread");
    // "Blocks bookings" next to events that are all free would promise too much.
    const free = r.checkConflicts && !reading.events.some((e) => e.busy);
    if (reading.events.length)
      return plural(t, free ? "review.eventsFree" : "review.events", reading.events.length);
    return reading.lastEventAt
      ? t("review.lastEvent", { when: DateTime.fromISO(reading.lastEventAt).toFormat("LLLL yyyy") })
      : t("review.noEvents");
  }

  return (
    <Section title={t("review.all")} description={t("review.all.description")}>
      <div className="review-tools">
        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("review.search")}
          aria-label={t("review.search")}
        />
        <Segmented
          size="sm"
          label={t("review.filter")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("review.filter.all"), count: rows.length },
            ...USES.map((use) => ({
              value: use,
              label: t(`review.use.${use}`),
              count: rows.filter((r) => currentUse(r) === use).length,
            })),
          ]}
        />
      </div>
      <div className="card review-list">
        <div className="review-bulk">
          <Checkbox
            checked={found.length > 0 && chosen.length === found.length}
            indeterminate={chosen.length > 0 && chosen.length < found.length}
            disabled={!found.length}
            onChange={(on) =>
              select(
                found.map((r) => r.id),
                on,
              )
            }
            label={
              chosen.length ? plural(t, "review.selected", chosen.length) : t("review.selectAll")
            }
          />
          {chosen.length > 0 && (
            <span className="review-bulk-actions">
              {USES.map((use) => (
                <Button
                  key={use}
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    // The calendar that receives bookings cannot be left alone.
                    const ids = chosen
                      .filter((r) => use !== "ignore" || !r.destination)
                      .map((r) => r.id);
                    onChange(ids, use);
                    setSelected(new Set());
                  }}
                >
                  {t(`review.do.${use}`)}
                </Button>
              ))}
            </span>
          )}
        </div>
        {found.length === 0 ? (
          <Empty kind="filtered" title={t("review.none")} />
        ) : (
          <ul>
            {found.map((r) => (
              <li key={r.id} className={`review-row${r.ignored ? " ignored" : ""}`}>
                <input
                  type="checkbox"
                  checked={selected.has(r.id)}
                  onChange={(e) => select([r.id], e.target.checked)}
                  aria-label={t("review.select", { calendar: r.name })}
                />
                <span
                  className="cal-dot"
                  style={r.color ? { background: r.color } : undefined}
                  aria-hidden="true"
                />
                <span className="review-row-name">
                  <span className="truncate" title={r.name}>
                    {r.name}
                  </span>
                  <span className="truncate muted small">
                    {[
                      r.name === r.connection.account ? "" : r.connection.account,
                      r.kind === "own" ? "" : t(`review.kind.${r.kind}`),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="review-row-tags">
                  {r.destination && <Badge>{t("calendars.destinationBadge")}</Badge>}
                  {isNew(r) && <Badge>{t("calendars.new")}</Badge>}
                  {r.missing && <Badge tone="warning">{t("calendars.missing")}</Badge>}
                </span>
                <span className="review-row-activity muted small">{activity(r)}</span>
                <select
                  value={currentUse(r)}
                  disabled={saving}
                  aria-label={t("review.useOf", { calendar: r.name })}
                  onChange={(e) => onChange([r.id], e.target.value as CalendarUse)}
                >
                  {USES.map((use) => (
                    <option key={use} value={use} disabled={use === "ignore" && r.destination}>
                      {t(`review.use.${use}`)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
