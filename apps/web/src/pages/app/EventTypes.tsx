import type { EventType } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../api";
import { DeleteEventDialog } from "../../components/events/EventDialogs";
import {
  allDurations,
  eventColorVars,
  inputFromEvent,
  type LocationKind,
} from "../../components/events/eventForm";
import "../../components/events/events.css";
import { Icon, type IconName } from "../../components/icons";
import {
  Avatar,
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  errorMessage,
  Menu,
  type MenuItem,
  OverflowMenu,
  PageChrome,
  PageHead,
  Popover,
  SearchInput,
  Segmented,
  Skeleton,
  Switch,
  useLoad,
  useToast,
} from "../../components/ui";
import { type TFunction, useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useMe } from "../../session";

interface Group {
  key: string;
  name: string;
  path: string;
  teamId: string | null;
  role?: string;
  canManage: boolean;
  /** Every event of the group, in public page order. */
  events: EventType[];
}

type Filter = "all" | "visible" | "hidden";

const byPosition = (a: EventType, b: EventType) =>
  a.position - b.position || a.title.localeCompare(b.title);

export const LOCATION_ICONS: Record<LocationKind, IconName> = {
  video: "video",
  google_meet: "video",
  microsoft_teams: "video",
  link: "link",
  in_person: "pin",
  phone: "phone",
};

/** A short location label for rows: the kind, the link's host or the address. */
export function locationLabel(t: TFunction, l: EventType["location"]): string {
  if (l.kind === "link") {
    try {
      return new URL(l.url).host;
    } catch {
      return t("events.location.link");
    }
  }
  if (l.kind === "in_person") return l.address;
  return t(`events.location.${l.kind}`);
}

export function EventTypesPage() {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const { data, error, loading, reload, setData } = useLoad(() => api.eventTypes());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<EventType | null>(null);
  const [announce, setAnnounce] = useState("");
  const [focusGrip, setFocusGrip] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);

  const groups: Group[] = useMemo(
    () => [
      {
        key: "me",
        name: me.name,
        path: publicPath(me.organisationSlug, `/${me.username}`),
        teamId: null,
        canManage: true,
        events: (data ?? []).filter((e) => !e.teamId && e.userId === me.id).sort(byPosition),
      },
      ...me.teams.map((team) => ({
        key: team.id,
        name: team.name,
        path: publicPath(me.organisationSlug, `/team/${team.slug}`),
        teamId: team.id,
        role: team.role,
        canManage: me.isAdmin || team.role === "owner" || team.role === "admin",
        events: (data ?? []).filter((e) => e.teamId === team.id).sort(byPosition),
      })),
    ],
    [data, me],
  );

  const all = groups.flatMap((g) => g.events);
  const counts = {
    all: all.length,
    visible: all.filter((e) => !e.hidden).length,
    hidden: all.filter((e) => e.hidden).length,
  };
  const q = query.trim().toLowerCase();
  const narrowed = filter !== "all" || q !== "";
  const matches = (e: EventType) =>
    (filter === "all" || (filter === "hidden") === e.hidden) &&
    (!q || `${e.title} ${e.slug} ${e.description}`.toLowerCase().includes(q));
  const anyMatch = all.some(matches);

  useEffect(() => {
    if (!focusGrip) return;
    document.querySelector<HTMLElement>(`[data-grip="${focusGrip}"]`)?.focus();
    setFocusGrip(null);
  }, [focusGrip]);

  const replace = (next: EventType) =>
    setData((data ?? []).map((e) => (e.id === next.id ? next : e)));

  async function toggleHidden(e: EventType) {
    const hidden = !e.hidden;
    setBusyId(e.id);
    replace({ ...e, hidden });
    try {
      const saved = await api.updateEventType(e.id, inputFromEvent(e, { hidden }));
      replace(saved);
      toast(
        hidden
          ? t("events.toast.hidden", { title: e.title })
          : t("events.toast.shown", { title: e.title }),
      );
    } catch (err) {
      replace(e);
      toast(errorMessage(err), "danger");
    } finally {
      setBusyId(null);
    }
  }

  async function reorder(group: Group, id: string, target: number) {
    const list = [...group.events];
    const from = list.findIndex((e) => e.id === id);
    const item = list[from];
    if (!item || target < 0 || target >= list.length || target === from) return;
    list.splice(from, 1);
    list.splice(target, 0, item);
    const positions = new Map(list.map((e, i) => [e.id, i]));
    const before = data;
    setData(
      (data ?? []).map((e) =>
        positions.has(e.id) ? { ...e, position: positions.get(e.id) ?? 0 } : e,
      ),
    );
    setAnnounce(
      t("events.reorder.moved", { title: item.title, position: target + 1, total: list.length }),
    );
    try {
      await api.reorderEventTypes(list.map((e) => e.id));
    } catch (err) {
      setData(before);
      toast(errorMessage(err), "danger");
    }
  }

  async function duplicate(e: EventType) {
    setBusyId(e.id);
    try {
      const copy = await api.duplicateEventType(e.id);
      toast(t("events.toast.duplicated"));
      navigate(`/app/event-types/${copy.id}`);
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusyId(null);
    }
  }

  const onDrop = (group: Group, overId: string, after: boolean) => {
    if (!drag) return;
    const list = group.events;
    const from = list.findIndex((e) => e.id === drag.id);
    let to = list.findIndex((e) => e.id === overId) + (after ? 1 : 0);
    if (from < to) to -= 1;
    setDrag(null);
    if (from >= 0) void reorder(group, drag.id, to);
  };

  const showFirstRun = !loading && !error && data !== undefined && all.length === 0;

  return (
    <>
      <PageChrome />
      <PageHead
        title={t("nav.eventTypes")}
        lead={t("events.subtitle")}
        actions={
          <>
            {all.length > 0 && (
              <SearchInput
                className="ev-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("events.search")}
                aria-label={t("events.search")}
              />
            )}
            <NewEventButton />
          </>
        }
      />

      {all.length > 0 && (
        <div className="ev-toolbar">
          <Segmented
            value={filter}
            onChange={setFilter}
            label={t("events.filter.label")}
            options={[
              { value: "all", label: t("events.filter.all"), count: counts.all },
              { value: "visible", label: t("events.filter.visible"), count: counts.visible },
              { value: "hidden", label: t("events.filter.hidden"), count: counts.hidden },
            ]}
          />
          {!narrowed && groups.some((g) => g.canManage && g.events.length > 1) && (
            <span className="ev-drag-hint">
              <Icon name="grip" size={14} />
              {t("events.reorder.hint")}
            </span>
          )}
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {announce}
      </div>

      {loading && !data ? (
        <ListSkeleton />
      ) : error && !data ? (
        <ErrorNote title={t("events.listLoadError")} error={error} onRetry={reload} />
      ) : showFirstRun && groups.length === 1 ? (
        <div className="card">
          <Empty
            icon="calendarPlus"
            title={t("events.empty.title")}
            action={
              <Link to="/app/event-types/new" className={buttonClass({ variant: "primary" })}>
                <Icon name="plus" size={16} />
                {t("events.new")}
              </Link>
            }
          >
            {t("events.empty.body")}
          </Empty>
        </div>
      ) : narrowed && !anyMatch ? (
        <Empty
          kind="filtered"
          title={
            q ? t("events.noMatch.query", { query: query.trim() }) : t(`events.noMatch.${filter}`)
          }
          action={
            <Button
              size="sm"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
            >
              {t("events.noMatch.showAll")}
            </Button>
          }
        />
      ) : (
        <div className="ev-groups">
          {groups.map((group) => {
            const visible = group.events.filter(matches);
            if (narrowed && visible.length === 0) return null;
            const personal = group.teamId === null;
            const canReorder = group.canManage && !narrowed && group.events.length > 1;
            const live = group.events.filter((e) => !e.hidden).length;
            return (
              <section key={group.key} className="ev-group" aria-label={group.name}>
                <div className="ev-group-head">
                  <Avatar name={group.name} image={personal ? me.image : null} size="sm" />
                  <span className="ev-group-name">
                    <span className="strong">
                      {personal ? t("events.group.yourPage") : group.name}
                    </span>
                    <span className="muted">
                      {personal
                        ? t("events.group.personal")
                        : t("events.group.team", { role: t(`role.${group.role}`).toLowerCase() })}
                    </span>
                  </span>
                  <LinkPill path={group.path} />
                  <span className="ev-group-end">
                    {group.events.length > 0 && (
                      <span className="ev-live">
                        <span className="figure-s">
                          {t("events.group.liveCount", { live, total: group.events.length })}
                        </span>{" "}
                        {t("events.group.live")}
                      </span>
                    )}
                    {group.teamId && group.canManage && group.events.length > 0 && (
                      <Link
                        className={buttonClass({ variant: "ghost", size: "sm" })}
                        to={`/app/event-types/new?team=${group.teamId}`}
                      >
                        <Icon name="plus" size={14} />
                        {t("events.newTeam")}
                      </Link>
                    )}
                  </span>
                </div>

                {group.events.length === 0 ? (
                  <div className="card ev-group-empty">
                    <span className="small muted">
                      {personal
                        ? t("events.personalEmpty")
                        : group.canManage
                          ? t("events.teamEmpty.manager")
                          : t("events.teamEmpty.member")}
                    </span>
                    {group.canManage && (
                      <Link
                        className={buttonClass({ size: "sm" })}
                        to={
                          personal
                            ? "/app/event-types/new"
                            : `/app/event-types/new?team=${group.teamId}`
                        }
                      >
                        <Icon name="plus" size={14} />
                        {personal ? t("events.new") : t("events.newTeam")}
                      </Link>
                    )}
                  </div>
                ) : (
                  <ul className="ev-list card">
                    {visible.map((e) => {
                      const index = group.events.indexOf(e);
                      return (
                        <EventRow
                          key={e.id}
                          event={e}
                          canManage={group.canManage}
                          canReorder={canReorder}
                          reorderBlocked={narrowed && group.canManage && group.events.length > 1}
                          busy={busyId === e.id}
                          first={index === 0}
                          last={index === group.events.length - 1}
                          drop={
                            drag?.over === e.id && drag.id !== e.id
                              ? drag.after
                                ? "after"
                                : "before"
                              : undefined
                          }
                          dragging={drag?.id === e.id}
                          onMove={(dir) => {
                            void reorder(group, e.id, index + dir);
                            setFocusGrip(e.id);
                          }}
                          onDragStart={() => setDrag({ id: e.id })}
                          onDragEnd={() => setDrag(null)}
                          onDragOver={(after) =>
                            drag &&
                            group.events.some((x) => x.id === drag.id) &&
                            (drag.over !== e.id || drag.after !== after) &&
                            setDrag({ ...drag, over: e.id, after })
                          }
                          onDrop={(after) => onDrop(group, e.id, after)}
                          onToggleHidden={() => toggleHidden(e)}
                          onDuplicate={() => duplicate(e)}
                          onDelete={() => setDeleting(e)}
                        />
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {deleting && (
        <DeleteEventDialog
          event={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setData((data ?? []).filter((x) => x.id !== deleting.id));
            setDeleting(null);
            toast(t("events.toast.deleted"), "success");
          }}
        />
      )}
    </>
  );
}

/** Primary "New event type"; with teams to manage it asks who the event is for. */
function NewEventButton() {
  const t = useT();
  const me = useMe();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const teams = me.teams.filter((x) => me.isAdmin || x.role === "owner" || x.role === "admin");
  if (teams.length === 0)
    return (
      <Link to="/app/event-types/new" className={buttonClass({ variant: "primary" })}>
        <Icon name="plus" size={16} />
        {t("events.new")}
      </Link>
    );
  const items: MenuItem[] = [
    {
      label: t("events.newFor.personal"),
      icon: "user",
      onSelect: () => navigate("/app/event-types/new"),
    },
    ...teams.map((team, i) => ({
      label: t("events.newFor.team", { team: team.name }),
      icon: "users" as const,
      divider: i === 0,
      onSelect: () => navigate(`/app/event-types/new?team=${team.id}`),
    })),
  ];
  return (
    <div className="mc-pop-wrap">
      <Button
        variant="primary"
        icon="plus"
        iconEnd="chevronDown"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t("events.new")}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} align="end" label={t("events.new")}>
        <Menu items={items} onDone={() => setOpen(false)} />
      </Popover>
    </div>
  );
}

/** The public page link of a group, with copy and open. */
function LinkPill({ path }: { path: string }) {
  const t = useT();
  const url = `${window.location.origin}${path}`;
  return (
    <span className="ev-link-pill">
      <span className="mono truncate">{`${window.location.host}${path}`}</span>
      <CopyButton text={url} iconOnly variant="ghost" label={t("events.copyPageLink")} />
      <a
        className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
        href={path}
        target="_blank"
        rel="noreferrer"
        aria-label={t("events.viewPage")}
        title={t("events.viewPage")}
      >
        <Icon name="external" size={14} />
      </a>
    </span>
  );
}

function EventRow({
  event: e,
  canManage,
  canReorder,
  reorderBlocked,
  busy,
  first,
  last,
  drop,
  dragging,
  onMove,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onToggleHidden,
  onDuplicate,
  onDelete,
}: {
  event: EventType;
  canManage: boolean;
  canReorder: boolean;
  /** Reordering is possible, but not while the list is filtered. */
  reorderBlocked: boolean;
  busy: boolean;
  first: boolean;
  last: boolean;
  drop?: "before" | "after";
  dragging: boolean;
  onMove: (dir: -1 | 1) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (after: boolean) => void;
  onDrop: (after: boolean) => void;
  onToggleHidden: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const editUrl = `/app/event-types/${e.id}`;
  const extra = allDurations(e).filter((d) => d !== e.durationMinutes);
  const team = e.schedulingType !== "personal";

  const isAfter = (ev: DragEvent<HTMLLIElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    return ev.clientY > r.top + r.height / 2;
  };
  const onGripKey = (ev: KeyboardEvent<HTMLButtonElement>) => {
    if (ev.key === "ArrowUp" && !first) {
      ev.preventDefault();
      onMove(-1);
    } else if (ev.key === "ArrowDown" && !last) {
      ev.preventDefault();
      onMove(1);
    }
  };

  const facts: { icon: IconName; text: string; tone?: "warning" }[] = [
    { icon: LOCATION_ICONS[e.location.kind], text: locationLabel(t, e.location) },
  ];
  if (extra.length > 0)
    facts.push({
      icon: "clock",
      text: t("events.fact.alsoLengths", {
        lengths: joinOr(
          t,
          extra.map((d) => formatDuration(t, d)),
        ),
      }),
    });
  if (e.seatsPerSlot !== null)
    facts.push({ icon: "users", text: t("events.badge.seats", { count: e.seatsPerSlot }) });
  if (e.recurrence)
    facts.push({ icon: "repeat", text: t(`events.badge.recurring.${e.recurrence.interval}`) });
  if (team)
    facts.push({
      icon: "users",
      text: t(e.hosts.length === 1 ? "events.fact.hosts_one" : "events.fact.hosts_other", {
        type: t(`events.badge.${e.schedulingType}`),
        count: e.hosts.length,
      }),
    });
  if (e.requiresConfirmation) facts.push({ icon: "check", text: t("events.badge.confirmation") });

  return (
    <li
      className={[
        "ev-row",
        e.hidden && "is-hidden",
        dragging && "dragging",
        drop && `drop-${drop}`,
        canReorder && "reorderable",
      ]
        .filter(Boolean)
        .join(" ")}
      style={eventColorVars(e.color)}
      onDragOver={(ev) => {
        if (!canReorder) return;
        ev.preventDefault();
        onDragOver(isAfter(ev));
      }}
      onDrop={(ev) => {
        if (!canReorder) return;
        ev.preventDefault();
        onDrop(isAfter(ev));
      }}
    >
      {canReorder && (
        <button
          type="button"
          className="ev-grip"
          data-grip={e.id}
          draggable
          aria-label={t("events.reorder.handle", { title: e.title })}
          title={t("events.reorder.handleHint")}
          onKeyDown={onGripKey}
          onDragStart={(ev) => {
            const row = ev.currentTarget.closest("li");
            if (row) ev.dataTransfer.setDragImage(row, 24, 24);
            ev.dataTransfer.effectAllowed = "move";
            ev.dataTransfer.setData("text/plain", e.id);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
        >
          <Icon name="grip" size={14} />
        </button>
      )}
      <span className="ev-bar" aria-hidden="true" />
      <span className="ev-dur" aria-hidden="true">
        <span className="num">{e.durationMinutes}</span>
        <span className="unit">{t("events.unit.min")}</span>
      </span>
      <div className="ev-body">
        <div className="ev-title-line">
          <Link to={editUrl} className="ev-title">
            {e.title}
            <span className="sr-only">{`, ${formatDuration(t, e.durationMinutes)}`}</span>
          </Link>
          {e.hidden && <Badge>{t("events.badge.hidden")}</Badge>}
        </div>
        <div className="ev-facts">
          <span className="mono ev-slug">{`/${e.slug}`}</span>
          {facts.map((f) => (
            <span key={`${f.icon}-${f.text}`} className="ev-fact">
              <Icon name={f.icon} size={14} />
              <span className="truncate">{f.text}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="ev-actions">
        <CopyButton
          text={`${window.location.origin}${e.bookingPath}`}
          iconOnly
          variant="ghost"
          label={t("events.copyLinkFor", { title: e.title })}
        />
        <a
          className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
          href={e.bookingPath}
          target="_blank"
          rel="noreferrer"
          aria-label={t("events.previewFor", { title: e.title })}
          title={t("action.preview")}
        >
          <Icon name="external" size={14} />
        </a>
        {canManage && (
          <OverflowMenu
            label={t("events.more", { title: e.title })}
            items={[
              { label: t("action.edit"), icon: "edit", onSelect: () => navigate(editUrl) },
              { label: t("action.duplicate"), icon: "copy", onSelect: onDuplicate },
              ...(canReorder && !first
                ? [
                    {
                      label: t("events.moveUpShort"),
                      icon: "arrowUp" as const,
                      onSelect: () => onMove(-1),
                    },
                  ]
                : []),
              ...(canReorder && !last
                ? [
                    {
                      label: t("events.moveDownShort"),
                      icon: "arrowDown" as const,
                      onSelect: () => onMove(1),
                    },
                  ]
                : []),
              ...(reorderBlocked
                ? [
                    {
                      label: t("events.reorder.menu"),
                      icon: "sort" as const,
                      disabled: true,
                      reason: t("events.reorder.blocked"),
                      onSelect: () => {},
                    },
                  ]
                : []),
              {
                label: t("action.delete"),
                icon: "trash",
                onSelect: onDelete,
                danger: true,
                divider: true,
              },
            ]}
          />
        )}
        {canManage && (
          <span
            className="ev-switch"
            title={e.hidden ? t("events.hiddenShort") : t("events.visibleShort")}
          >
            <Switch
              checked={!e.hidden}
              disabled={busy}
              onChange={onToggleHidden}
              label={t("events.toggleVisible", { title: e.title })}
            />
          </span>
        )}
      </div>
    </li>
  );
}

/** "15, 30 or 45 min" style lists. */
export function joinOr(t: TFunction, items: string[]): string {
  if (items.length <= 1) return items.join("");
  return t("events.list.or", {
    items: items.slice(0, -1).join(", "),
    last: items[items.length - 1] ?? "",
  });
}

function ListSkeleton() {
  return (
    <div className="ev-groups" aria-busy="true">
      {[3, 2].map((rows) => (
        <section key={rows} className="ev-group">
          <div className="ev-group-head">
            <Skeleton height={24} width={24} radius="50%" />
            <Skeleton height={14} width={160} />
          </div>
          <div className="card ev-list">
            {Array.from({ length: rows }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <div key={i} className="ev-row ev-row-skeleton">
                <Skeleton height={36} width={3} radius={2} />
                <Skeleton height={28} width={48} />
                <div className="ev-body stack-sm">
                  <Skeleton height={14} width="34%" />
                  <Skeleton height={12} width="56%" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
