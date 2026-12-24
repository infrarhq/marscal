import type { EventType } from "@marscal/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { Icon } from "../icons";
import {
  AvatarGroup,
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  RefetchLine,
  Segmented,
  Skeleton,
} from "../ui";

type Filter = "all" | "round_robin" | "collective";

export function TeamEvents({
  teamId,
  events,
  loading,
  error,
  reload,
  canManage,
  visible,
}: {
  teamId: string;
  events: EventType[] | undefined;
  loading: boolean;
  error: unknown;
  reload: () => void;
  canManage: boolean;
  /** False when the viewer is neither a member nor an instance admin. */
  visible: boolean;
}) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>("all");
  const all = events ?? [];
  const shown = all.filter((e) => filter === "all" || e.schedulingType === filter);
  const count = (type: Filter) => all.filter((e) => e.schedulingType === type).length;

  const newButton = canManage ? (
    <Link
      to={`/app/event-types/new?team=${teamId}`}
      className={buttonClass({ variant: "primary" })}
    >
      <Icon name="plus" size={16} />
      {t("teams.events.new")}
    </Link>
  ) : null;

  if (!visible) {
    return (
      <div className="card">
        <Empty icon="lock" title={t("teams.events.hiddenTitle")}>
          {t("teams.events.hiddenBody")}
        </Empty>
      </div>
    );
  }

  return (
    <div className="team-tab">
      <div className="team-toolbar">
        {all.length > 0 && (
          <Segmented
            size="sm"
            label={t("teams.events.filter")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("teams.members.all") },
              {
                value: "round_robin",
                label: t("teams.scheduling.round_robin"),
                count: count("round_robin"),
              },
              {
                value: "collective",
                label: t("teams.scheduling.collective"),
                count: count("collective"),
              },
            ]}
          />
        )}
        <p className="muted small grow team-tab-lead">{t("teams.events.description")}</p>
        {newButton && all.length > 0 && <span className="toolbar-end">{newButton}</span>}
      </div>

      {loading && !events ? (
        <div className="card" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="member-skeleton">
              <Skeleton width={4} height={40} radius={2} />
              <div className="grow stack-sm">
                <Skeleton height={14} width="35%" />
                <Skeleton height={12} width="55%" />
              </div>
              <Skeleton height={22} width={96} />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorNote title={t("teams.events.loadError")} error={error} onRetry={reload} />
      ) : all.length === 0 ? (
        <div className="card">
          <Empty icon="calendar" title={t("teams.events.empty")} action={newButton ?? undefined}>
            {canManage ? t("teams.events.emptyManager") : t("teams.events.emptyMember")}
          </Empty>
        </div>
      ) : (
        <div className="card events-card">
          <RefetchLine active={loading} />
          {shown.length === 0 ? (
            <Empty
              kind="filtered"
              title={t("teams.events.noMatch")}
              action={
                <Button size="sm" variant="ghost" onClick={() => setFilter("all")}>
                  {t("teams.members.clearFilter")}
                </Button>
              }
            />
          ) : (
            <ul className="team-events">
              {shown.map((e) => {
                const url = `${window.location.origin}${e.bookingPath}`;
                return (
                  <li key={e.id} className="team-event">
                    <span
                      className="bar"
                      style={e.color ? { background: e.color } : undefined}
                      aria-hidden="true"
                    />
                    <div className="grow">
                      <div className="row-nowrap" style={{ gap: 6 }}>
                        <Link
                          to={`/app/event-types/${e.id}`}
                          className="team-event-link strong truncate"
                        >
                          {e.title}
                        </Link>
                        {e.hidden && <Badge outline>{t("teams.events.hidden")}</Badge>}
                      </div>
                      <div className="muted small row-nowrap event-meta">
                        <span className="figure-s nowrap">
                          {formatDuration(t, e.durationMinutes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="mono truncate">{e.bookingPath}</span>
                      </div>
                    </div>
                    <span className="event-kind">
                      <Badge outline>
                        <Icon
                          name={e.schedulingType === "round_robin" ? "refresh" : "users"}
                          size={12}
                        />
                        {t(`teams.scheduling.${e.schedulingType}`)}
                      </Badge>
                    </span>
                    <span className="event-hosts">
                      {e.hosts.length > 0 ? (
                        <AvatarGroup names={e.hosts.map((h) => h.user.name)} max={3} size="sm" />
                      ) : (
                        <span className="muted small nowrap">{t("teams.events.noHosts")}</span>
                      )}
                    </span>
                    <span className="event-actions">
                      <CopyButton
                        text={url}
                        iconOnly
                        variant="ghost"
                        label={t("teams.events.copyLink", { title: e.title })}
                      />
                      <a
                        href={e.bookingPath}
                        target="_blank"
                        rel="noreferrer"
                        className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
                        aria-label={t("teams.events.openPublic", { title: e.title })}
                        title={t("teams.events.openPublic", { title: e.title })}
                      >
                        <Icon name="external" size={14} />
                      </a>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
