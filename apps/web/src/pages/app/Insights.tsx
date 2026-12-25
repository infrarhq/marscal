import type { Insights } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import {
  BarChart,
  type ChartDatum,
  type ChartSeries,
  Legend,
} from "../../components/insights/BarChart";
import { RangePicker } from "../../components/insights/RangePicker";
import "../../components/insights/insights.css";
import { Icon } from "../../components/icons";
import {
  type CustomDates,
  dayCount,
  daysIn,
  previousRange,
  type Range,
  type RangePreset,
  resolveRange,
  spanParts,
} from "../../components/insights/range";
import {
  Avatar,
  Button,
  Empty,
  ErrorNote,
  PageChrome,
  RefetchLine,
  Segmented,
  Skeleton,
  StatStrip,
  StatTile,
  useLoad,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";

interface Formatters {
  /** Whole numbers, grouped for the locale. */
  num: (n: number) => string;
  /** Compact axis numbers (1.2K). */
  compact: (n: number) => string;
  /** A percentage from a ratio (0.115 → "11.5%"). */
  pct: (ratio: number) => string;
  /** A signed percentage change (+13%, −8%). */
  delta: (ratio: number) => string;
  /** One decimal (1.7). */
  dec: (n: number) => string;
}

export function InsightsPage() {
  const t = useT();
  const me = useMe();
  const zone = me.timezone;
  const managedTeams = me.teams.filter((team) => team.role === "owner" || team.role === "admin");

  const [preset, setPreset] = useState<RangePreset>("30d");
  const [custom, setCustom] = useState<CustomDates>(() => {
    const today = DateTime.now().setZone(zone);
    return { from: today.minus({ days: 29 }).toISODate() ?? "", to: today.toISODate() ?? "" };
  });
  const [teamId, setTeamId] = useState("");

  const range = resolveRange(preset, zone, custom);
  const fromIso = range?.from.toUTC().toISO() ?? "";
  const toIso = range?.to.toUTC().toISO() ?? "";
  // The preset is part of the key: it decides the wording and the comparison period.
  const key = `${preset}|${fromIso}|${toIso}|${teamId}`;
  const load = useLoad(
    async () =>
      range
        ? {
            key,
            data: await api.insights(fromIso, toIso, teamId || undefined),
            // What the figures describe, so a refetch never labels old figures with the new range.
            preset,
            range,
            teamId,
          }
        : null,
    [key],
  );
  // The preceding period, for the comparisons. Failures only hide them.
  const prev = range ? previousRange(preset, range) : null;
  const prevFrom = prev?.from.toUTC().toISO() ?? "";
  const prevTo = prev?.to.toUTC().toISO() ?? "";
  const prevLoad = useLoad(async () => {
    if (!prev) return null;
    try {
      return { key, data: await api.insights(prevFrom, prevTo, teamId || undefined) };
    } catch {
      return { key, data: null };
    }
  }, [key]);

  const shown = load.data ?? undefined;
  const current = shown?.key === key ? shown.data : undefined;
  const previous =
    shown && prevLoad.data?.key === shown.key ? (prevLoad.data.data ?? undefined) : undefined;

  const fmt = useMemo<Formatters>(() => {
    const number = new Intl.NumberFormat("en");
    const compact = new Intl.NumberFormat("en", {
      notation: "compact",
      maximumFractionDigits: 1,
    });
    const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
    const signed = new Intl.NumberFormat("en", {
      style: "percent",
      maximumFractionDigits: 0,
      signDisplay: "exceptZero",
    });
    const dec = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
    return {
      num: (n) => number.format(n),
      compact: (n) => (n >= 1000 ? compact.format(n) : number.format(n)),
      pct: (r) => percent.format(r),
      delta: (r) => signed.format(r),
      dec: (n) => dec.format(n),
    };
  }, []);

  // The head describes the figures on screen: while a new range loads, the old one.
  const headRange = shown?.range ?? range;
  const team = managedTeams.find((x) => x.id === (shown?.teamId ?? teamId));
  const caption = headRange
    ? t("insights.span", spanParts(headRange.from, headRange.to.minus({ days: 1 })))
    : "";
  const overline = [
    caption,
    team?.name ?? (managedTeams.length > 0 ? t("insights.myBookings") : ""),
  ]
    .filter(Boolean)
    .join(" · ");

  function changeRange(p: RangePreset, c?: CustomDates) {
    if (c) setCustom(c);
    setPreset(p);
  }

  const filters = (
    <div className="ins-filters">
      <RangePicker
        preset={preset}
        custom={custom}
        range={range}
        zone={zone}
        onChange={changeRange}
      />
      {managedTeams.length > 0 && (
        <select
          className="ins-scope"
          aria-label={t("insights.scope")}
          value={teamId}
          onChange={(e) => setTeamId(e.target.value)}
        >
          <option value="">{t("insights.myBookings")}</option>
          {managedTeams.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );

  return (
    <>
      <PageChrome />
      {/* The breadcrumb names the page on wider screens; phones show the title. */}
      <h1 className="ins-title">{t("insights.title")}</h1>
      {!range ? (
        <>
          <div className="ins-head">
            <div className="ins-headline">
              <p className="t-lead muted">{t("insights.subtitle")}</p>
            </div>
            {filters}
          </div>
          <ErrorNote error={new Error(t("insights.invalidRange"))} />
        </>
      ) : load.error && !current && !load.loading ? (
        // While a retry or a new range loads, the skeleton or refetch line replaces the error.
        <>
          <div className="ins-head">
            <div className="ins-headline">
              <div className="overline">{overline}</div>
              <p className="t-lead muted">{t("insights.subtitle")}</p>
            </div>
            {filters}
          </div>
          <ErrorNote
            title={t("insights.loadFailed")}
            error={load.error}
            onRetry={() => void load.reload()}
          />
        </>
      ) : (
        <>
          <RefetchLine active={load.loading && Boolean(shown)} />
          <div className="ins-head">
            <Headline
              data={shown?.data}
              previous={previous}
              preset={shown?.preset ?? preset}
              range={shown?.range ?? range}
              overline={overline}
              fmt={fmt}
            />
            {filters}
          </div>
          {shown ? (
            <Dashboard
              data={shown.data}
              previous={previous}
              range={shown.range}
              teamScope={Boolean(shown.teamId)}
              fmt={fmt}
              onTryLonger={preset === "90d" ? undefined : () => changeRange("90d")}
            />
          ) : (
            <LoadingDashboard />
          )}
        </>
      )}
    </>
  );
}

/** "121 accepted meetings in the last 30 days", with the comparison under it. */
function Headline({
  data,
  previous,
  preset,
  range,
  overline,
  fmt,
}: {
  data: Insights | undefined;
  previous: Insights | undefined;
  preset: RangePreset;
  range: Range;
  overline: string;
  fmt: Formatters;
}) {
  const t = useT();
  const days = dayCount(range);
  const periodKey =
    preset === "thisMonth" || preset === "lastMonth"
      ? preset
      : preset === "custom"
        ? "custom"
        : "days";
  const accepted = data?.totals.accepted;
  return (
    <div className="ins-headline">
      <div className="overline">{overline}</div>
      {accepted === undefined ? (
        <div className="ins-headline-figure" aria-busy="true">
          <Skeleton width={72} height={56} />
          <div className="ins-sentence">
            <Skeleton width={320} height={26} />
            <Skeleton width={240} height={16} />
          </div>
        </div>
      ) : (
        <div className="ins-headline-figure">
          <span className="figure-xl">{fmt.num(accepted)}</span>
          <div className="ins-sentence">
            <p className="ins-sentence-text">
              {plural(t, "insights.headline", accepted, {
                period: t(`insights.period.${periodKey}`, { days }),
              })}
            </p>
            <Comparison
              current={accepted}
              previous={previous?.totals.accepted}
              periodKey={periodKey}
              days={days}
              fmt={fmt}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Comparison({
  current,
  previous,
  periodKey,
  days,
  fmt,
}: {
  current: number;
  previous: number | undefined;
  periodKey: "days" | "thisMonth" | "lastMonth" | "custom";
  days: number;
  fmt: Formatters;
}) {
  const t = useT();
  // Hidden rather than "+100%" when there is nothing to compare with.
  if (previous === undefined || previous === 0) return <p className="ins-compare" />;
  const which = periodKey === "custom" ? "days" : periodKey;
  if (current === previous)
    return <p className="ins-compare">{t(`insights.compare.same.${which}`, { days })}</p>;
  const up = current > previous;
  const ratio = Math.abs(current - previous) / previous;
  return (
    <p className="ins-compare">
      <span className={`ins-compare-delta${up ? " up" : ""}`}>
        <Icon name={up ? "arrowUpRight" : "arrowDownRight"} size={14} />
        {t(up ? "insights.compare.more" : "insights.compare.fewer", {
          pct: fmt.pct(ratio),
        })}
      </span>{" "}
      {t(`insights.compare.than.${which}`, { days, count: fmt.num(previous) })}
    </p>
  );
}

function LoadingDashboard() {
  return (
    <div className="ins-stack" aria-busy="true">
      <StatStrip columns={6}>
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
          <StatTile key={i} label={<Skeleton height={12} width={88} />} value={undefined} loading />
        ))}
      </StatStrip>
      <section className="card ins-card">
        <Skeleton height={20} width={180} />
        <Skeleton height={14} width={320} />
        <div className="ins-skel-chart">
          <Skeleton height={168} />
        </div>
      </section>
      <div className="ins-breakdown">
        {[0, 1, 2].map((i) => (
          <section key={i} className="card ins-card">
            <Skeleton height={20} width={140} />
            <Skeleton height={14} width="70%" />
            <div className="ins-skel-rows">
              <Skeleton height={14} />
              <Skeleton height={14} width="85%" />
              <Skeleton height={14} width="70%" />
              <Skeleton height={14} width="55%" />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function CardHead({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ins-card-head">
      <div className="ins-card-titles">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="ins-card-actions">{children}</div>}
    </div>
  );
}

function Dashboard({
  data,
  previous,
  range,
  teamScope,
  fmt,
  onTryLonger,
}: {
  data: Insights;
  previous: Insights | undefined;
  range: Range;
  teamScope: boolean;
  fmt: Formatters;
  onTryLonger?: () => void;
}) {
  const t = useT();
  const { totals } = data;
  const share = (n: number) =>
    totals.created > 0 ? t("insights.ofBookings", { pct: fmt.pct(n / totals.created) }) : null;
  const createdDelta =
    previous && previous.totals.created > 0
      ? (totals.created - previous.totals.created) / previous.totals.created
      : null;
  const empty = totals.created === 0;
  // In "My bookings" the host list can only ever be the user (and co-hosts);
  // a status breakdown says more there.
  const showHosts = teamScope || data.byHost.length > 1;

  return (
    <div className="ins-stack">
      <StatStrip columns={6}>
        <StatTile
          label={t("insights.stat.created")}
          value={fmt.num(totals.created)}
          unit={
            createdDelta !== null && createdDelta !== 0 ? (
              <span
                className={`ins-delta${createdDelta > 0 ? " up" : ""}`}
                title={t("insights.vsPrevious", { count: fmt.num(previous?.totals.created ?? 0) })}
              >
                {fmt.delta(createdDelta)}
              </span>
            ) : undefined
          }
        />
        <StatTile
          label={t("insights.stat.cancelled")}
          value={fmt.num(totals.cancelled)}
          unit={share(totals.cancelled)}
        />
        <StatTile
          label={t("insights.stat.rescheduled")}
          value={fmt.num(totals.rescheduled)}
          unit={share(totals.rescheduled)}
        />
        <StatTile
          label={t("insights.stat.rejected")}
          value={fmt.num(totals.rejected)}
          unit={share(totals.rejected)}
        />
        <StatTile
          label={t("insights.stat.pending")}
          value={fmt.num(totals.pending)}
          unit={
            totals.pending > 0 && !teamScope ? (
              <Link className="ins-review" to="/app/bookings?tab=pending">
                {t("insights.review")}
                <Icon name="arrowRight" size={14} />
              </Link>
            ) : undefined
          }
        />
        <StatTile
          label={t("insights.stat.attendees")}
          value={fmt.num(totals.attendees)}
          unit={
            totals.accepted > 0
              ? t("insights.perMeeting", { count: fmt.dec(totals.attendees / totals.accepted) })
              : undefined
          }
        />
      </StatStrip>

      {empty ? (
        <section className="card">
          <Empty
            icon="chart"
            title={t("insights.empty.title")}
            action={
              onTryLonger ? (
                <Button onClick={onTryLonger}>{t("insights.empty.tryLonger")}</Button>
              ) : undefined
            }
          >
            {t("insights.empty.body")}
          </Empty>
        </section>
      ) : (
        <>
          <PerDayCard data={data} range={range} fmt={fmt} />
          <div className={`ins-breakdown${showHosts ? "" : " no-hosts"}`}>
            <BusiestCard data={data} fmt={fmt} />
            <EventTypesCard data={data} fmt={fmt} />
            {showHosts ? <HostsCard data={data} fmt={fmt} /> : <StatusCard data={data} fmt={fmt} />}
          </div>
        </>
      )}
    </div>
  );
}

function PerDayCard({ data, range, fmt }: { data: Insights; range: Range; fmt: Formatters }) {
  const t = useT();
  const [view, setView] = useState<"chart" | "table">("chart");
  const series: ChartSeries[] = [
    { key: "accepted", label: t("insights.series.accepted"), color: "var(--chart-1)" },
    { key: "cancelled", label: t("insights.series.cancelled"), color: "var(--chart-2)" },
  ];
  const byDate = new Map(data.byDay.map((d) => [d.date, d]));
  const all = daysIn(range);
  const multiYear = range.from.year !== range.to.minus({ days: 1 }).year;
  const shadeWeekends = all.length <= 120;
  const days: ChartDatum[] = all.map((d) => {
    const key = d.toISODate() ?? "";
    const row = byDate.get(key);
    const local = d;
    return {
      key,
      tick: local.toFormat(multiYear ? "d LLL yy" : "d LLL"),
      title: capitalize(local.toFormat(multiYear ? "cccc d LLLL yyyy" : "cccc d LLLL")),
      values: [row?.accepted ?? 0, row?.cancelled ?? 0],
      shaded: shadeWeekends && d.weekday >= 6,
    };
  });
  // Label every day when it fits, else Mondays, else the first of each month.
  const mondays = all.flatMap((d, i) => (d.weekday === 1 ? [i] : []));
  const monthStarts = all.flatMap((d, i) => (d.day === 1 ? [i] : []));
  const levels = [mondays, monthStarts].filter((l) => l.length > 1);
  const sumAccepted = data.byDay.reduce((a, d) => a + d.accepted, 0);
  const sumCancelled = data.byDay.reduce((a, d) => a + d.cancelled, 0);
  const rows = days.filter((d) => d.values.some((v) => v > 0));

  return (
    <section className="card ins-card">
      <CardHead title={t("insights.byDay.title")} description={t("insights.byDay.description")}>
        <Legend series={series} totals={[sumAccepted, sumCancelled]} formatNumber={fmt.num} />
        <Segmented
          size="sm"
          label={t("insights.view.label")}
          value={view}
          onChange={setView}
          options={[
            { value: "chart", label: t("insights.view.chart") },
            { value: "table", label: t("insights.view.table") },
          ]}
        />
      </CardHead>
      {view === "chart" ? (
        <BarChart
          data={days}
          series={series}
          label={t("insights.byDay.chartLabel")}
          formatNumber={fmt.compact}
          totalLabel={t("insights.total")}
          labelLevels={levels}
        />
      ) : (
        <div className="ins-day-table">
          <table className="table ins-table">
            <thead>
              <tr>
                <th>{t("insights.col.date")}</th>
                <th className="num">{t("insights.series.accepted")}</th>
                <th className="num">{t("insights.series.cancelled")}</th>
                <th className="num">{t("insights.total")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.key}>
                  <td>{d.title}</td>
                  <td className="num">{fmt.num(d.values[0] ?? 0)}</td>
                  <td className="num">{fmt.num(d.values[1] ?? 0)}</td>
                  <td className="num">{fmt.num((d.values[0] ?? 0) + (d.values[1] ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function BusiestCard({ data, fmt }: { data: Insights; fmt: Formatters }) {
  const t = useT();
  const me = useMe();
  const hour12 = me.timeFormat === 12;
  const counts = new Map(data.byHour.map((h) => [h.hour, h.count]));
  const busy = data.byHour.filter((h) => h.count > 0).map((h) => h.hour);
  // Show the working day, widened to every hour that has bookings; nights stay out.
  const first = Math.min(9, ...busy);
  const last = Math.min(23, Math.max(17, ...busy));
  const base = DateTime.now().setZone(me.timezone).startOf("day");
  const time = (h: number) => base.set({ hour: h }).toFormat(hour12 ? "h a" : "HH:mm");
  const hours: ChartDatum[] = [];
  for (let h = first; h <= last; h++) {
    const at = base.set({ hour: h });
    hours.push({
      key: String(h),
      tick: at.toFormat(hour12 ? "ha" : "HH"),
      title: t("insights.hourSpan", {
        from: at.toFormat(hour12 ? "h:mm a" : "HH:mm"),
        to: at.plus({ hours: 1 }).toFormat(hour12 ? "h:mm a" : "HH:mm"),
      }),
      values: [counts.get(h) ?? 0],
    });
  }
  const peak = data.byHour.reduce<{ hour: number; count: number } | null>(
    (best, h) => (h.count > (best?.count ?? 0) ? h : best),
    null,
  );
  const series: ChartSeries[] = [
    { key: "accepted", label: t("insights.series.accepted"), color: "var(--chart-1)" },
  ];
  const everyOther = hours.flatMap((_, i) => (i % 2 === 0 ? [i] : []));

  return (
    <section className="card ins-card ins-busiest">
      <CardHead
        title={t("insights.byHour.title")}
        description={t("insights.byHour.description", { zone: me.timezone.replaceAll("_", " ") })}
      />
      {data.byHour.length === 0 ? (
        <p className="ins-none">{t("insights.noAccepted")}</p>
      ) : (
        <>
          <BarChart
            data={hours}
            series={series}
            label={t("insights.byHour.title")}
            formatNumber={fmt.compact}
            height={164}
            minLabelGap={hour12 ? 40 : 30}
            labelLevels={[everyOther]}
          />
          {peak && (
            <div className="ins-card-foot">
              <span>
                {t("insights.peak")} <span className="figure ins-peak">{time(peak.hour)}</span>
              </span>
              <span className="muted">
                {plural(t, "insights.peakCount", peak.count, { count: fmt.num(peak.count) })}
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const TOP_ROWS = 6;

function EventTypesCard({ data, fmt }: { data: Insights; fmt: Formatters }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const total = data.byEventType.reduce((a, e) => a + e.count, 0);
  const rows = all ? data.byEventType : data.byEventType.slice(0, TOP_ROWS);
  return (
    <section className="card ins-card">
      <CardHead title={t("insights.topEvents")} description={t("insights.topEvents.description")} />
      {data.byEventType.length === 0 ? (
        <p className="ins-none">{t("insights.noAccepted")}</p>
      ) : (
        <>
          <table className="ins-table ins-rank">
            <colgroup>
              <col />
              <col className="ins-col-count" />
              <col className="ins-col-share" />
            </colgroup>
            <thead>
              <tr>
                <th>{t("insights.col.eventType")}</th>
                <th className="num">{t("insights.col.bookings")}</th>
                <th className="num">{t("insights.col.share")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const ratio = total > 0 ? e.count / total : 0;
                return (
                  <tr key={e.id ?? e.title} className={e.id ? undefined : "is-deleted"}>
                    <td>
                      <span className="truncate" title={e.id ? e.title : undefined}>
                        {e.id ? e.title : t("insights.deletedEvent")}
                      </span>
                    </td>
                    <td className="num">{fmt.num(e.count)}</td>
                    <td className="num">
                      <span className="ins-share">
                        <span className="ins-share-track" aria-hidden="true">
                          <span className="ins-share-fill" style={{ width: `${ratio * 100}%` }} />
                        </span>
                        <span className="ins-share-pct">
                          {fmt.pct(Math.round(ratio * 100) / 100)}
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.byEventType.length > TOP_ROWS && (
            <div className="ins-card-foot">
              <button type="button" className="link-btn" onClick={() => setAll((v) => !v)}>
                {all
                  ? t("insights.showFewer")
                  : t("insights.showAll", { count: data.byEventType.length })}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function HostsCard({ data, fmt }: { data: Insights; fmt: Formatters }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const total = data.byHost.reduce((a, h) => a + h.count, 0);
  const rows = all ? data.byHost : data.byHost.slice(0, TOP_ROWS);
  return (
    <section className="card ins-card">
      <CardHead title={t("insights.topHosts")} description={t("insights.topHosts.description")} />
      {data.byHost.length === 0 ? (
        <p className="ins-none">{t("insights.noAccepted")}</p>
      ) : (
        <>
          <table className="ins-table ins-hosts">
            <colgroup>
              <col />
              <col className="ins-col-num" />
              <col className="ins-col-pct" />
            </colgroup>
            <thead className="sr-only">
              <tr>
                <th>{t("insights.col.host")}</th>
                <th>{t("insights.col.bookings")}</th>
                <th>{t("insights.col.share")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <tr key={h.user.id}>
                  <td>
                    <span className="ins-host">
                      <Avatar name={h.user.name} image={h.user.image} size="sm" />
                      <span className="truncate" title={h.user.email}>
                        {h.user.name}
                      </span>
                    </span>
                  </td>
                  <td className="num">{fmt.num(h.count)}</td>
                  <td className="num muted">
                    {total > 0 ? fmt.pct(Math.round((h.count / total) * 100) / 100) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.byHost.length > TOP_ROWS && (
            <div className="ins-card-foot">
              <button type="button" className="link-btn" onClick={() => setAll((v) => !v)}>
                {all
                  ? t("insights.showFewer")
                  : t("insights.showAll", { count: data.byHost.length })}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** How the bookings in the range ended up, for the personal scope. */
function StatusCard({ data, fmt }: { data: Insights; fmt: Formatters }) {
  const t = useT();
  const { totals } = data;
  const parts = [
    { key: "accepted", count: totals.accepted, color: "var(--chart-1)" },
    { key: "pending", count: totals.pending, color: "var(--chart-4)" },
    { key: "cancelled", count: totals.cancelled, color: "var(--chart-2)" },
    { key: "rejected", count: totals.rejected, color: "var(--chart-3)" },
  ];
  // Bookings closed by a reschedule are not counted as cancelled; list them so
  // the rows add up to All bookings.
  const moved = totals.created - parts.reduce((a, p) => a + p.count, 0);
  if (moved > 0) parts.push({ key: "moved", count: moved, color: "var(--chart-ink)" });
  const sum = totals.created;
  return (
    <section className="card ins-card">
      <CardHead title={t("insights.status.title")} description={t("insights.status.description")} />
      <div className="ins-status-bar" aria-hidden="true">
        {parts.map((p) =>
          p.count > 0 ? (
            <span key={p.key} style={{ flexGrow: p.count, background: p.color }} />
          ) : null,
        )}
      </div>
      <table className="ins-table ins-hosts">
        <colgroup>
          <col />
          <col className="ins-col-num" />
          <col className="ins-col-pct" />
        </colgroup>
        <thead className="sr-only">
          <tr>
            <th>{t("insights.col.status")}</th>
            <th>{t("insights.col.bookings")}</th>
            <th>{t("insights.col.share")}</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((p) => (
            <tr key={p.key}>
              <td>
                <span className="ins-host">
                  <span className="ins-swatch" style={{ background: p.color }} />
                  {t(p.key === "moved" ? "insights.status.moved" : `insights.stat.${p.key}`)}
                </span>
              </td>
              <td className="num">{fmt.num(p.count)}</td>
              <td className="num muted">
                {sum > 0 ? fmt.pct(Math.round((p.count / sum) * 100) / 100) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Upper case first letter only. */
function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
