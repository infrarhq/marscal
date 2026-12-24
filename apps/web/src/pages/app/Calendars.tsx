import type { CalendarConnection, CalendarProvider, CalendarsOverview } from "@marscal/contracts";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router";
import { api } from "../../api";
import { CaldavDialog } from "../../components/calendars/CaldavDialog";
import {
  ConnectionCard,
  ProviderMark,
  providerName,
  useUnavailable,
} from "../../components/calendars/ConnectionCard";
import "../../components/calendars/calendars.css";
import { Icon } from "../../components/icons";
import {
  Alert,
  Button,
  buttonClass,
  Empty,
  ErrorNote,
  errorMessage,
  RefetchLine,
  Skeleton,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe, useSession } from "../../session";

type OAuthProvider = "google" | "microsoft";
const PROVIDERS: CalendarProvider[] = ["microsoft", "google", "caldav"];
const SETUP_GUIDE = "https://github.com/infrarhq/marscal/blob/main/docs/integrations.md#calendars";

/** Short tile names; the full product name is in the accessible label. */
const TILE_NAME: Record<CalendarProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
  caldav: "CalDAV",
};
/** Above this many calendars the summary keeps the figure and drops the bar. */
const MAX_BAR = 16;

/**
 * Connected calendars, shown as a tab of Availability (which owns the
 * breadcrumbs and the attention dot). `onOverview` reports every loaded or
 * changed overview, so the page can keep that dot in step after a refresh,
 * reconnect or disconnect.
 */
export function CalendarsPanel({
  onOverview,
}: {
  onOverview?: (overview: CalendarsOverview) => void;
} = {}) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { refresh: refreshSession } = useSession();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload, setData } = useLoad(() => api.calendars());
  const [caldav, setCaldav] = useState<{ reconnect?: string } | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [savingDest, setSavingDest] = useState(false);
  const [freshId, setFreshId] = useState<string | null>(null);
  const highlightNewest = useRef(false);

  // Result of the OAuth round trip: show it once, then clean the URL.
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    const connected = params.get("connected");
    const failed = params.get("error");
    if (!connected && !failed) return;
    handled.current = true;
    if (connected) {
      toast(t("calendars.toast.connected"), "success");
      highlightNewest.current = true;
    } else
      toast(
        failed === "oauth_failed"
          ? t("calendars.toast.oauthFailed")
          : t("calendars.toast.connectFailed"),
        "danger",
      );
    const next = new URLSearchParams(params);
    next.delete("connected");
    next.delete("error");
    setParams(next, { replace: true });
  }, [params, setParams, toast, t]);

  const reportRef = useRef(onOverview);
  reportRef.current = onOverview;
  useEffect(() => {
    if (data) reportRef.current?.(data);
  }, [data]);

  // After an OAuth connect, the newest synced account is the one just added.
  useEffect(() => {
    if (!highlightNewest.current || !data) return;
    highlightNewest.current = false;
    const newest = [...data.connections]
      .filter((c) => c.lastSyncedAt)
      .sort((a, b) => (b.lastSyncedAt ?? "").localeCompare(a.lastSyncedAt ?? ""))[0];
    if (newest) setFreshId(newest.id);
  }, [data]);

  useEffect(() => {
    if (!freshId) return;
    const timer = window.setTimeout(() => setFreshId(null), 2400);
    return () => window.clearTimeout(timer);
  }, [freshId]);

  async function mutate(fn: () => Promise<CalendarsOverview>, success?: string): Promise<boolean> {
    try {
      setData(await fn());
      if (success) toast(success, "success");
      return true;
    } catch (err) {
      toast(errorMessage(err), "danger");
      return false;
    }
  }

  async function onRefresh(c: CalendarConnection) {
    setRefreshingId(c.id);
    try {
      setData(await api.refreshCalendarConnection(c.id));
      toast(t("calendars.toast.refreshed"), "success");
    } catch {
      // The server recorded the error on this connection: reload so its card shows it.
      toast(t("calendars.toast.refreshFailed", { account: c.account }), "danger");
      await reload();
    }
    setRefreshingId(null);
  }

  async function onDisconnect(c: CalendarConnection) {
    const destination = c.calendars.find((cal) => cal.id === data?.destinationCalendarId);
    // The server moves the destination to another writable calendar when there is one.
    const fallback = data?.connections.some(
      (o) => o.id !== c.id && o.calendars.some((cal) => !cal.readOnly),
    );
    const ok = await confirm({
      title: t("calendars.disconnectTitle", { provider: providerName(c.provider) }),
      message: c.account,
      consequences: [
        { icon: "calendar", text: t("calendars.disconnect.blocking") },
        { icon: "check", text: t("calendars.disconnect.events") },
        ...(destination
          ? [
              {
                icon: "info" as const,
                text: fallback
                  ? t("calendars.disconnect.destinationMoved", { calendar: destination.name })
                  : t("calendars.disconnect.destination", { calendar: destination.name }),
              },
            ]
          : []),
      ],
      confirmLabel: t("calendars.disconnect"),
    });
    if (!ok) return;
    try {
      await api.deleteCalendarConnection(c.id);
      toast(t("calendars.toast.disconnected"), "success");
      await reload();
      void refreshSession();
    } catch (err) {
      toast(errorMessage(err), "danger");
    }
  }

  async function onToggle(calendarId: string, checkConflicts: boolean) {
    setTogglingId(calendarId);
    await mutate(
      () => api.updateCalendar(calendarId, checkConflicts),
      checkConflicts ? t("calendars.toast.conflictsOn") : t("calendars.toast.conflictsOff"),
    );
    setTogglingId(null);
  }

  async function onDestination(value: string) {
    setSavingDest(true);
    const ok = await mutate(
      () => api.setDestinationCalendar(value || null),
      t("calendars.toast.destinationSaved"),
    );
    setSavingDest(false);
    if (ok) void refreshSession();
  }

  if (error && !data)
    return (
      <div className="cal-panel">
        <ErrorNote error={error} title={t("calendars.loadError")} onRetry={() => void reload()} />
      </div>
    );
  if (!data)
    return (
      <div className="cal-panel">
        <CalendarsSkeleton />
      </div>
    );

  // Accounts that need attention come first, so the problem is never below the fold.
  const connections = [...data.connections].sort(
    (a, b) => Number(b.status === "error") - Number(a.status === "error"),
  );
  const providers = data.providers;
  const oauthReady = (p: CalendarProvider) => p === "caldav" || providers[p as OAuthProvider];
  const firstWithCalendars = connections.find((c) => c.calendars.length > 0)?.id;

  return (
    <div className="cal-panel">
      <RefetchLine active={loading} />
      <div className="cal-workspace">
        <div className="cal-main">
          {connections.length === 0 ? (
            <div className="card">
              <Empty
                icon="calendar"
                title={t("calendars.empty.title")}
                action={
                  <div className="cal-empty-actions">
                    <div className="cal-empty-providers">
                      {PROVIDERS.map((p) => (
                        <ProviderButton
                          key={p}
                          provider={p}
                          primary={p === PROVIDERS.find(oauthReady)}
                          available={oauthReady(p)}
                          onCaldav={() => setCaldav({})}
                        />
                      ))}
                    </div>
                    <NotConfiguredNote providers={providers} />
                  </div>
                }
              >
                {t("calendars.empty.body")}
              </Empty>
            </div>
          ) : (
            <>
              <AccountsHead connections={connections} review={data.review} />
              <div className="cal-accounts">
                {connections.map((c) => (
                  <ConnectionCard
                    key={c.id}
                    connection={c}
                    destinationId={data.destinationCalendarId}
                    refreshing={refreshingId === c.id}
                    togglingId={togglingId}
                    showColumns={c.id === firstWithCalendars}
                    highlighted={freshId === c.id}
                    oauthAvailable={c.provider !== "caldav" && providers[c.provider]}
                    onRefresh={() => void onRefresh(c)}
                    onDisconnect={() => void onDisconnect(c)}
                    onToggle={(id, v) => void onToggle(id, v)}
                    onReconnectCaldav={() => setCaldav({ reconnect: c.account })}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        <aside className="cal-rail" aria-label={t("calendars.title")}>
          {connections.length === 0 ? (
            <>
              <RoleCard
                icon="shield"
                title={t("calendars.role.conflicts.title")}
                body={t("calendars.role.conflicts.body")}
              />
              <RoleCard
                icon="calendarPlus"
                title={t("calendars.role.destination.title")}
                body={t("calendars.role.destination.body")}
              />
            </>
          ) : (
            <>
              <DestinationCard
                overview={data}
                saving={savingDest}
                onChange={(v) => void onDestination(v)}
              />
              <section className="card cal-rail-card" aria-labelledby="cal-connect-title">
                <h2 id="cal-connect-title">{t("calendars.connect.title")}</h2>
                <p className="cal-rail-lead">{t("calendars.connect.description")}</p>
                <div className="cal-tiles">
                  {PROVIDERS.map((p) => (
                    <ProviderTile
                      key={p}
                      provider={p}
                      available={oauthReady(p)}
                      connected={connections.some((c) => c.provider === p)}
                      onCaldav={() => setCaldav({})}
                    />
                  ))}
                </div>
                <NotConfiguredNote providers={providers} />
                <p className="cal-note">
                  <Icon name="shield" size={14} />
                  <span>{t("calendars.connect.encrypted")}</span>
                </p>
              </section>
            </>
          )}
        </aside>
      </div>

      {caldav && (
        <CaldavDialog
          reconnectAccount={caldav.reconnect}
          onClose={() => setCaldav(null)}
          onConnected={(overview) => {
            const known = new Set(connections.map((c) => c.id));
            setData(overview);
            setCaldav(null);
            setFreshId(overview.connections.find((c) => !known.has(c.id))?.id ?? null);
            toast(t("calendars.toast.connected"), "success");
            void refreshSession();
          }}
        />
      )}
    </div>
  );
}

/** "Connected accounts 2" with the conflict summary: 3 of 5 checked, 1 not syncing. */
function AccountsHead({
  connections,
  review,
}: {
  connections: CalendarConnection[];
  review: boolean;
}) {
  const t = useT();
  const cells = connections.flatMap((c) =>
    c.calendars.map((cal) =>
      !cal.checkConflicts ? "off" : c.status === "error" ? "paused" : ("on" as const),
    ),
  );
  const total = cells.length;
  const checked = cells.filter((c) => c === "on").length;
  const paused = cells.filter((c) => c === "paused").length;
  return (
    <div className="cal-accounts-head">
      <div className="cal-accounts-title">
        <h2>
          {t("calendars.connected.title")}
          <span className="cal-count figure">{connections.length}</span>
        </h2>
        <p>{t("calendars.connected.description")}</p>
      </div>
      {total > 0 && (
        <p
          className="cal-summary"
          role="img"
          aria-label={`${t("calendars.summary.aria", { checked, total })}${
            paused ? `, ${plural(t, "calendars.summary.paused", paused)}` : ""
          }`}
        >
          {total <= MAX_BAR && (
            <span className="cal-bar" aria-hidden="true">
              {[...cells]
                .sort((a, b) => order(a) - order(b))
                .map((cell, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: positional cells of a summary bar
                  <span key={i} className={`cal-cell ${cell}`} />
                ))}
            </span>
          )}
          <span aria-hidden="true">
            <span className="figure cal-summary-figure">
              {t("calendars.summary.checked", { checked, total })}
            </span>{" "}
            {t("calendars.summary.label")}
            {paused > 0 && <> · {plural(t, "calendars.summary.paused", paused)}</>}
          </span>
        </p>
      )}
      {review && (
        <Link className={buttonClass({ size: "sm" })} to="/app/calendars/review">
          {t("review.open")}
        </Link>
      )}
    </div>
  );
}

function order(cell: "on" | "paused" | "off"): number {
  return cell === "on" ? 0 : cell === "paused" ? 1 : 2;
}

function DestinationCard({
  overview,
  saving,
  onChange,
}: {
  overview: CalendarsOverview;
  saving: boolean;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const writable = overview.connections.filter((c) => c.calendars.some((cal) => !cal.readOnly));
  const gone = overview.connections
    .flatMap((c) => c.calendars)
    .find((cal) => cal.missing && cal.id === overview.destinationCalendarId);
  const many = writable.length > 1;
  return (
    <section className="card cal-rail-card" aria-labelledby="cal-dest-title">
      <h2 id="cal-dest-title">{t("calendars.destination.title")}</h2>
      <p className="cal-rail-lead">{t("calendars.role.destination.body")}</p>
      {!overview.destinationCalendarId && (
        <Alert tone="warning" title={t("calendars.destination.missingTitle")}>
          {writable.length === 0
            ? t("calendars.destination.missingNoWritable")
            : t("calendars.destination.missing")}
        </Alert>
      )}
      {gone && (
        <Alert tone="warning" title={t("calendars.destination.goneTitle")}>
          {t("calendars.destination.gone", { calendar: gone.name })}
        </Alert>
      )}
      <select
        className="cal-dest-select"
        aria-labelledby="cal-dest-title"
        value={overview.destinationCalendarId ?? ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={saving || writable.length === 0}
        aria-busy={saving || undefined}
      >
        <option value="">{t("calendars.destination.none")}</option>
        {writable.map((c) => (
          <optgroup key={c.id} label={`${providerName(c.provider)} · ${c.account}`}>
            {c.calendars
              .filter((cal) => !cal.readOnly)
              .map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {many
                    ? t("calendars.destination.option", {
                        calendar: cal.name,
                        provider: providerName(c.provider),
                      })
                    : cal.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      <p className="cal-note">
        <Icon name="lock" size={12} />
        <span>
          {writable.length === 0
            ? t("calendars.destination.noneWritable")
            : t("calendars.destination.readOnlyNote")}
        </span>
      </p>
    </section>
  );
}

function ProviderTile({
  provider,
  available,
  connected,
  onCaldav,
}: {
  provider: CalendarProvider;
  available: boolean;
  /** An account of this provider is already connected: the button adds another one. */
  connected: boolean;
  onCaldav: () => void;
}) {
  const t = useT();
  const unavailable = useUnavailable();
  const label = t(connected ? "calendars.connect.addFor" : "calendars.connect.buttonFor", {
    provider: providerName(provider),
  });
  const action = t(connected ? "calendars.connect.add" : "calendars.connect.button");
  return (
    <div className={`cal-tile${available ? "" : " off"}`}>
      <ProviderMark provider={provider} size="sm" />
      <span className="cal-tile-text">
        <span className="cal-tile-name">{TILE_NAME[provider]}</span>
        <span className="cal-tile-sub">
          {!available
            ? t("calendars.connect.short.unavailable")
            : connected
              ? t("calendars.connect.short.connected")
              : t(`calendars.connect.short.${provider}`)}
        </span>
      </span>
      {provider === "caldav" ? (
        <Button
          size="sm"
          onClick={onCaldav}
          aria-label={label}
          title={t("calendars.connect.caldav")}
        >
          {action}
        </Button>
      ) : available ? (
        <a
          className={buttonClass({ size: "sm" })}
          href={api.oauthConnectUrl(provider)}
          aria-label={label}
          title={t(`calendars.connect.${provider}`)}
        >
          {action}
        </a>
      ) : (
        <Button size="sm" disabled aria-label={label} title={unavailable(providerName(provider))}>
          {action}
        </Button>
      )}
    </div>
  );
}

/** Large connect buttons for the empty state. */
function ProviderButton({
  provider,
  primary,
  available,
  onCaldav,
}: {
  provider: CalendarProvider;
  primary: boolean;
  available: boolean;
  onCaldav: () => void;
}) {
  const t = useT();
  const unavailable = useUnavailable();
  const label = t("calendars.connect.oauthButton", { provider: providerName(provider) });
  const variant = primary ? "primary" : "secondary";
  if (provider === "caldav")
    return (
      <Button variant={variant} onClick={onCaldav}>
        <ProviderMark provider="caldav" size="xs" />
        {t("calendars.connect.caldavButton")}
      </Button>
    );
  if (!available)
    return (
      <Button disabled title={unavailable(providerName(provider))}>
        <ProviderMark provider={provider} size="xs" />
        {label}
      </Button>
    );
  return (
    <a className={buttonClass({ variant })} href={api.oauthConnectUrl(provider as OAuthProvider)}>
      <ProviderMark provider={provider} size="xs" />
      {label}
    </a>
  );
}

function NotConfiguredNote({ providers }: { providers: CalendarsOverview["providers"] }) {
  const t = useT();
  const me = useMe();
  const unavailable = useUnavailable();
  const missing = (["microsoft", "google"] as const).filter((p) => !providers[p]);
  if (missing.length === 0) return null;
  return (
    <p className="cal-note cal-not-configured">
      <Icon name="info" size={14} />
      <span>
        {unavailable(missing.map(providerName).join(", "))}
        {me.isAdmin && me.deployment !== "cloud" && (
          <>
            {" "}
            <a href={SETUP_GUIDE} target="_blank" rel="noreferrer">
              {t("calendars.unavailable.guide")}
            </a>
          </>
        )}
      </span>
    </p>
  );
}

function RoleCard({
  icon,
  title,
  body,
}: {
  icon: "shield" | "calendarPlus";
  title: string;
  body: string;
}) {
  return (
    <section className="card cal-rail-card cal-role">
      <span className="icon-tile">
        <Icon name={icon} size={16} />
      </span>
      <h2>{title}</h2>
      <p className="cal-rail-lead">{body}</p>
    </section>
  );
}

/** Same geometry as the loaded page: accounts on the left, the rail on the right. */
function CalendarsSkeleton() {
  const t = useT();
  return (
    <div
      className="cal-workspace"
      role="status"
      aria-busy="true"
      aria-label={t("calendars.loading")}
    >
      <div className="cal-main">
        <div className="cal-accounts-head">
          <div className="cal-accounts-title">
            <Skeleton height={20} width={180} />
            <Skeleton height={14} width={280} />
          </div>
        </div>
        <div className="cal-accounts">
          {[3, 1].map((rows) => (
            <div key={rows} className="card cal-account">
              <div className="cal-account-head">
                <Skeleton height={36} width={36} radius={8} />
                <div className="cal-account-id">
                  <Skeleton height={16} width={140} />
                  <Skeleton height={14} width={200} />
                </div>
              </div>
              <ul className="cal-rows">
                {Array.from({ length: rows }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
                  <li key={i} className="cal-row">
                    <Skeleton height={8} width={8} radius={4} />
                    <span className="cal-row-name">
                      <Skeleton height={14} width={`${50 - i * 10}%`} />
                    </span>
                    <Skeleton height={18} width={32} radius={9} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <div className="cal-rail">
        {[0, 1].map((i) => (
          <div key={i} className="card cal-rail-card">
            <Skeleton height={18} width={160} />
            <Skeleton height={14} width="90%" />
            <Skeleton height={36} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Old address (OAuth callbacks still return here): keep the query, open the tab. */
export function CalendarsPage() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set("tab", "calendars");
  return <Navigate to={`/app/availability?${params}`} replace />;
}
