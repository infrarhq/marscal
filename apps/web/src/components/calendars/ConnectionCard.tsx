import type { CalendarConnection, CalendarProvider, ConnectedCalendar } from "@marscal/contracts";
import { DateTime } from "luxon";
import { api } from "../../api";
import { useT } from "../../i18n";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  IconButton,
  OverflowMenu,
  StatusDot,
  Switch,
} from "../ui";

/** Provider mark: a tinted tile with the provider initial, or a calendar glyph for CalDAV. */
export function ProviderMark({
  provider,
  size = "md",
}: {
  provider: CalendarProvider;
  size?: "xs" | "sm" | "md";
}) {
  return (
    <span className={`cal-mark ${size} cal-mark-${provider}`} aria-hidden="true">
      {provider === "caldav" ? (
        <Icon name="calendar" size={size === "md" ? 18 : size === "sm" ? 16 : 12} />
      ) : provider === "google" ? (
        "G"
      ) : (
        "M"
      )}
    </span>
  );
}

export function providerName(provider: CalendarProvider): string {
  return provider === "google" ? "Google" : provider === "microsoft" ? "Microsoft 365" : "CalDAV";
}

/** "Synced 3 minutes ago" style relative time, or null. */
export function useSyncedLabel(iso: string | null): string | null {
  return iso ? DateTime.fromISO(iso).toRelative() : null;
}

/** Found by Marscal in the last two weeks, after the account was connected. */
export const isNew = (c: ConnectedCalendar) =>
  !c.missing && !!c.foundAt && DateTime.fromISO(c.foundAt) > DateTime.now().minus({ weeks: 2 });

/** Why a provider cannot be connected, for the person who reads it. */
export function useUnavailable(): (providers: string) => string {
  const t = useT();
  const me = useMe();
  const reader = me.deployment === "cloud" ? "cloud" : me.isAdmin ? "admin" : "member";
  return (providers) => t(`calendars.unavailable.${reader}`, { providers });
}

export function ConnectionCard({
  connection: c,
  destinationId,
  refreshing,
  togglingId,
  showColumns,
  highlighted,
  oauthAvailable,
  onRefresh,
  onDisconnect,
  onToggle,
  onReconnectCaldav,
}: {
  connection: CalendarConnection;
  destinationId: string | null;
  refreshing: boolean;
  togglingId: string | null;
  /** Column headings over the calendar list (first account only). */
  showColumns: boolean;
  /** Just connected: a brief highlight. */
  highlighted?: boolean;
  /** Whether this OAuth provider is configured, so Reconnect can run. */
  oauthAvailable: boolean;
  onRefresh: () => void;
  onDisconnect: () => void;
  onToggle: (calendarId: string, checkConflicts: boolean) => void;
  onReconnectCaldav: () => void;
}) {
  const t = useT();
  const unavailable = useUnavailable();
  const synced = useSyncedLabel(c.lastSyncedAt);
  const failing = c.status === "error";
  const name = providerName(c.provider);

  const reconnect =
    c.provider === "caldav" ? (
      <Button size="sm" variant="primary" icon="refresh" onClick={onReconnectCaldav}>
        {t("calendars.reconnect")}
      </Button>
    ) : oauthAvailable ? (
      <a
        className={buttonClass({ variant: "primary", size: "sm" })}
        href={api.oauthConnectUrl(c.provider, c.id)}
      >
        <Icon name="refresh" size={14} />
        {t("calendars.reconnect")}
      </a>
    ) : (
      <Button size="sm" variant="primary" icon="refresh" disabled title={unavailable(name)}>
        {t("calendars.reconnect")}
      </Button>
    );

  return (
    <article
      className={`card cal-account${failing ? " failing" : ""}${highlighted ? " fresh" : ""}`}
      aria-label={`${name} · ${c.account}`}
    >
      <header className="cal-account-head">
        <ProviderMark provider={c.provider} />
        <div className="cal-account-id">
          <h3 className="truncate">{name}</h3>
          <p className="truncate" title={c.account}>
            {c.account}
            {failing && synced && (
              <span className="cal-meta-extra">
                {" "}
                · {t("calendars.lastSynced", { when: synced })}
              </span>
            )}
            {!failing && (
              <span className="cal-meta-sync">
                {" · "}
                {synced ? t("calendars.synced", { when: synced }) : t("calendars.neverSynced")}
              </span>
            )}
          </p>
        </div>
        <div className="cal-account-trail">
          {failing ? (
            <Badge tone="warning" dot>
              {t("calendars.status.error")}
            </Badge>
          ) : (
            <span className="cal-account-sync">
              <StatusDot tone="success">
                {synced ? t("calendars.synced", { when: synced }) : t("calendars.neverSynced")}
              </StatusDot>
            </span>
          )}
          {!failing && (
            <IconButton
              icon="refresh"
              size="sm"
              className={refreshing ? "cal-spin" : undefined}
              label={t("calendars.refreshAccount", { account: c.account })}
              onClick={onRefresh}
              disabled={refreshing}
              aria-busy={refreshing || undefined}
            />
          )}
          <OverflowMenu
            label={t("calendars.accountMenu", { account: c.account })}
            items={[
              {
                label: t("action.refresh"),
                icon: "refresh",
                onSelect: onRefresh,
                disabled: refreshing,
              },
              {
                label: t("calendars.disconnect"),
                icon: "trash",
                danger: true,
                divider: true,
                onSelect: onDisconnect,
              },
            ]}
          />
        </div>
      </header>

      {failing && (
        <div className="cal-attention">
          <Alert
            tone="warning"
            title={t("calendars.errorTitle")}
            action={
              <span className="cal-attention-actions">
                {reconnect}
                <Button size="sm" variant="ghost" loading={refreshing} onClick={onRefresh}>
                  {t("action.refresh")}
                </Button>
              </span>
            }
          >
            <span className="cal-attention-error">
              {c.lastError ?? t("calendars.errorUnknown")}
            </span>{" "}
            {t("calendars.errorImpact")}
            <span className="cal-attention-note">
              {c.provider === "caldav" || oauthAvailable
                ? t("calendars.reconnectNote")
                : unavailable(name)}
            </span>
          </Alert>
        </div>
      )}

      {c.calendars.length === 0 ? (
        <p className="cal-none">{t("calendars.noCalendars")}</p>
      ) : (
        <>
          {showColumns && (
            <div className="cal-columns" aria-hidden="true">
              <span>{t("calendars.calendar")}</span>
              <span>{t("calendars.checkConflicts")}</span>
            </div>
          )}
          <ul className="cal-rows">
            {[...c.calendars]
              .sort((a, b) => Number(a.ignored) - Number(b.ignored))
              .map((cal) => (
                <li key={cal.id} className="cal-row">
                  <span
                    className="cal-dot"
                    style={cal.color ? { background: cal.color } : undefined}
                    aria-hidden="true"
                  />
                  <span className="cal-row-name">
                    <span className="truncate" title={cal.name}>
                      {cal.name}
                    </span>
                    {cal.id === destinationId && <Badge>{t("calendars.destinationBadge")}</Badge>}
                    {cal.missing && <Badge tone="warning">{t("calendars.missing")}</Badge>}
                    {cal.ignored && <span className="cal-tag">{t("review.use.ignore")}</span>}
                    {isNew(cal) && <Badge>{t("calendars.new")}</Badge>}
                    {cal.readOnly && (
                      <span className="cal-tag">
                        <Icon name="lock" size={12} />
                        {t("calendars.readOnly")}
                      </span>
                    )}
                    {failing && cal.checkConflicts && (
                      <span className="cal-tag">{t("calendars.paused")}</span>
                    )}
                  </span>
                  <Switch
                    checked={cal.checkConflicts}
                    disabled={togglingId === cal.id}
                    onChange={(v) => onToggle(cal.id, v)}
                    label={t("calendars.checkConflictsFor", { name: cal.name })}
                  />
                </li>
              ))}
          </ul>
        </>
      )}
    </article>
  );
}
