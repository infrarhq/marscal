import type { AdminUser, AuditEntry } from "@marscal/contracts";
import { DateTime } from "luxon";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { api } from "../../api";
import { plural, type TFunction, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Avatar,
  Button,
  CopyButton,
  Empty,
  ErrorNote,
  IconButton,
  KeyValue,
  RefetchLine,
  Segmented,
  Skeleton,
  useLoad,
} from "../ui";

const PAGE = 100;
const SYSTEM = "system";

type Category = "all" | "signins" | "people" | "teams" | "events" | "integrations" | "settings";
const CATEGORIES: Category[] = [
  "all",
  "signins",
  "people",
  "teams",
  "events",
  "integrations",
  "settings",
];

function categoryOf(action: string): Category | null {
  const prefix = action.split(".")[0];
  switch (prefix) {
    case "auth":
    case "security":
    case "sso":
      return "signins";
    case "user":
    case "invitation":
    case "group_mapping":
      return "people";
    case "team":
      return "teams";
    case "event_type":
      return "events";
    case "calendar":
    case "api_key":
    case "connected_app":
    case "webhook":
      return "integrations";
    case "settings":
    case "organisation":
    case "company":
    case "cloud":
      return "settings";
    default:
      return null;
  }
}

/** The label key for an action; user updates read as what actually changed. */
function actionKey(e: AuditEntry): string {
  if (e.action === "user.update") {
    if (e.data.disabled === true) return "user.disable";
    if (e.data.disabled === false) return "user.enable";
    if (e.data.isAdmin === true) return "user.grantAdmin";
    if (e.data.isAdmin === false) return "user.revokeAdmin";
  }
  return e.action;
}

/** Readable label for an audit action, falling back to a humanised form. */
function actionLabel(t: TFunction, e: AuditEntry): string {
  const key = `admin.audit.action.${actionKey(e)}`;
  const label = t(key);
  if (label !== key) return label;
  const words = e.action.replace(/[._]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function targetLabel(t: TFunction, type: string | null): string | null {
  if (!type) return null;
  const key = `admin.audit.target.${type}`;
  const label = t(key);
  return label !== key ? label : type.replace(/_/g, " ");
}

/** A short, human detail: the person for user targets, else a field from the data. */
function detail(e: AuditEntry, people: Map<string, string>): string | null {
  if (e.targetType === "user" && e.targetId) {
    const name = people.get(e.targetId);
    if (name && e.targetId !== e.actor?.id) return name;
  }
  for (const k of ["idpGroup", "name", "title", "provider", "server", "url", "email", "slug"]) {
    const v = e.data[k];
    if (typeof v === "string" && v) return v;
  }
  return null;
}

/** Day headers start a line. */
function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase() + s.slice(1);
}

function show(v: unknown): string {
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

export function AuditTab({ users }: { users: AdminUser[] | undefined }) {
  const t = useT();
  const me = useMe();
  const first = useLoad(() => api.audit());
  const [more, setMore] = useState<AuditEntry[]>([]);
  const [done, setDone] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>();
  const [category, setCategory] = useState<Category>("all");
  const [actor, setActor] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const hour12 = me.timeFormat === 12;
  const zone = me.timezone;
  const rows = useMemo(() => [...(first.data ?? []), ...more], [first.data, more]);
  const exhausted = done || (first.data !== undefined && first.data.length < PAGE);
  const people = useMemo(
    () => new Map((users ?? []).map((u) => [u.id, u.name || u.email])),
    [users],
  );

  const actors = useMemo(() => {
    const map = new Map<string, string>();
    let system = false;
    for (const e of rows) {
      if (e.actor) map.set(e.actor.id, e.actor.name || e.actor.email);
      else system = true;
    }
    const list = [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    if (system) list.push([SYSTEM, t("admin.audit.system")]);
    return list;
  }, [rows, t]);

  const visible = rows.filter(
    (e) =>
      (category === "all" || categoryOf(e.action) === category) &&
      (!actor || (actor === SYSTEM ? !e.actor : e.actor?.id === actor)),
  );

  /** Day blocks in the viewer's zone, newest first (entries already are). */
  const days = useMemo(() => {
    const today = DateTime.now().setZone(zone).startOf("day");
    const out: { key: string; label: string; entries: AuditEntry[] }[] = [];
    for (const e of visible) {
      const dt = DateTime.fromISO(e.createdAt, { zone });
      const key = dt.toISODate() ?? "";
      let block = out[out.length - 1];
      if (!block || block.key !== key) {
        const diff = Math.round(today.diff(dt.startOf("day"), "days").days);
        const label =
          diff === 0
            ? t("admin.today")
            : diff === 1
              ? t("admin.yesterday")
              : capitalize(
                  dt.toFormat(dt.year === today.year ? "cccc d LLLL" : "cccc d LLLL yyyy"),
                );
        block = { key, label, entries: [] };
        out.push(block);
      }
      block.entries.push(e);
    }
    return out;
  }, [visible, zone, t]);

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last) return;
    setLoadingMore(true);
    setMoreError(undefined);
    try {
      const next = await api.audit(last.id);
      setMore((m) => [...m, ...next]);
      if (next.length < PAGE) setDone(true);
    } catch (err) {
      setMoreError(err);
    } finally {
      setLoadingMore(false);
    }
  }

  function refresh() {
    setMore([]);
    setDone(false);
    setMoreError(undefined);
    void first.reload();
  }

  const zoneName = zone.replaceAll("_", " ");

  const toolbar = (
    <div className="adm-toolbar">
      <Segmented
        className="adm-wide-only"
        value={category}
        onChange={setCategory}
        label={t("admin.audit.category")}
        options={CATEGORIES.map((c) => ({ value: c, label: t(`admin.audit.cat.${c}`) }))}
      />
      <select
        className="adm-select adm-narrow-only"
        value={category}
        onChange={(e) => setCategory(e.target.value as Category)}
        aria-label={t("admin.audit.category")}
      >
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {t(`admin.audit.cat.${c}`)}
          </option>
        ))}
      </select>
      <select
        className="adm-select"
        value={actor}
        onChange={(e) => setActor(e.target.value)}
        aria-label={t("admin.audit.actor")}
        disabled={!first.data}
      >
        <option value="">{t("admin.audit.anyone")}</option>
        {actors.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <span className="adm-toolbar-end">
        <span className="muted small nowrap">{t("admin.audit.zone", { zone: zoneName })}</span>
        <IconButton
          icon="refresh"
          size="sm"
          label={t("action.refresh")}
          onClick={refresh}
          disabled={first.loading}
        />
      </span>
    </div>
  );

  if (first.error && !first.data)
    return (
      <div className="stack">
        {toolbar}
        <ErrorNote title={t("admin.audit.loadError")} error={first.error} onRetry={refresh} />
      </div>
    );
  if (!first.data)
    return (
      <div className="stack">
        {toolbar}
        <AuditSkeleton />
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="card">
        <Empty icon="list" title={t("admin.audit.emptyTitle")}>
          {t("admin.audit.empty")}
        </Empty>
      </div>
    );

  const time = (iso: string) => DateTime.fromISO(iso, { zone }).toFormat(timeFormat(hour12));

  return (
    <div className="stack">
      {toolbar}
      <RefetchLine active={first.loading} />

      {visible.length === 0 ? (
        <div className="card">
          <Empty
            kind="filtered"
            title={t("admin.audit.noMatch")}
            action={
              <Button
                size="sm"
                onClick={() => {
                  setCategory("all");
                  setActor("");
                }}
              >
                {t("admin.audit.clear")}
              </Button>
            }
            secondaryAction={
              !exhausted && (
                <Button size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                  {t("admin.audit.loadMore")}
                </Button>
              )
            }
          >
            {!exhausted && t("admin.audit.noMatchMore")}
          </Empty>
        </div>
      ) : (
        <div className="card adm-table-card">
          <div className="table-wrap">
            <table className="table adm-table adm-audit">
              <thead>
                <tr>
                  <th className="adm-col-time">{t("admin.audit.col.time")}</th>
                  <th className="adm-col-actor">{t("admin.audit.col.actor")}</th>
                  <th>{t("admin.audit.col.action")}</th>
                  <th className="adm-col-target">{t("admin.audit.col.target")}</th>
                  <th className="adm-col-ip">{t("admin.audit.col.ip")}</th>
                  <th className="adm-col-actions">
                    <span className="sr-only">{t("admin.audit.details")}</span>
                  </th>
                </tr>
              </thead>
              {days.map((day) => (
                <tbody key={day.key}>
                  <tr className="adm-group-head">
                    <th colSpan={6} scope="colgroup">
                      <span className="adm-group-title">{day.label}</span>
                    </th>
                  </tr>
                  {day.entries.map((e) => {
                    const isOpen = open === e.id;
                    const info = detail(e, people);
                    const actorName = e.actor
                      ? e.actor.name || e.actor.email
                      : t("admin.audit.system");
                    const toggle = () => setOpen(isOpen ? null : e.id);
                    return (
                      <Fragment key={e.id}>
                        <tr className={`clickable${isOpen ? " is-open" : ""}`} onClick={toggle}>
                          <td className="adm-col-time figure-s nowrap">{time(e.createdAt)}</td>
                          <td className="adm-col-actor">
                            <span className="adm-actor" title={e.actor?.email}>
                              {e.actor ? (
                                <Avatar name={actorName} image={e.actor.image} size="sm" />
                              ) : (
                                <SystemAvatar />
                              )}
                              <span className="truncate">{actorName}</span>
                            </span>
                          </td>
                          <td className="adm-col-action">
                            <span className="adm-action">
                              <span className="adm-action-label">{actionLabel(t, e)}</span>
                              {info && <span className="adm-action-detail truncate">{info}</span>}
                            </span>
                          </td>
                          <td className="adm-col-target nowrap text-2">
                            {targetLabel(t, e.targetType) ?? (
                              <span className="muted">{t("state.none")}</span>
                            )}
                          </td>
                          <td className="adm-col-ip mono nowrap muted">
                            {e.ip ?? t("state.none")}
                          </td>
                          <td className="adm-col-actions">
                            <IconButton
                              icon={isOpen ? "chevronUp" : "chevronDown"}
                              size="sm"
                              label={
                                isOpen ? t("admin.audit.hideDetails") : t("admin.audit.showDetails")
                              }
                              aria-expanded={isOpen}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                toggle();
                              }}
                            />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="adm-audit-detail">
                            <td colSpan={6}>
                              <AuditDetail entry={e} hour12={hour12} zone={zone} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
          <div className="adm-table-foot">
            <span>{plural(t, "admin.audit.loaded", rows.length)}</span>
          </div>
        </div>
      )}

      <ErrorNote
        title={t("admin.audit.moreError")}
        error={moreError}
        onRetry={() => void loadMore()}
      />
      <div className="adm-more">
        {exhausted ? (
          <span className="muted small">{t("admin.audit.end")}</span>
        ) : (
          moreError === undefined && (
            <Button loading={loadingMore} onClick={() => void loadMore()}>
              {t("admin.audit.loadMore")}
            </Button>
          )
        )}
      </div>
    </div>
  );
}

/** Entries without a person (SCIM, jobs, the server) get a gear, not initials. */
function SystemAvatar() {
  return (
    <span className="avatar sm steel" aria-hidden="true">
      <Icon name="settings" size={12} />
    </span>
  );
}

function AuditDetail({
  entry,
  hour12,
  zone,
}: {
  entry: AuditEntry;
  hour12: boolean;
  zone: string;
}) {
  const t = useT();
  const recorded = DateTime.fromISO(entry.createdAt, { zone }).toFormat(
    `cccc d LLLL yyyy, ${hour12 ? "h:mm:ss a" : "HH:mm:ss"} ZZZZ`,
  );
  const items: { label: ReactNode; value: ReactNode }[] = [
    { label: t("admin.audit.detail.time"), value: recorded },
    // Phones hide the actor's name in the row, so the detail always names them.
    {
      label: t("admin.audit.col.actor"),
      value: entry.actor
        ? [entry.actor.name, entry.actor.email].filter(Boolean).join(" · ")
        : t("admin.audit.system"),
    },
    { label: t("admin.audit.detail.action"), value: <code>{entry.action}</code> },
  ];
  if (entry.targetType)
    items.push({
      label: t("admin.audit.detail.targetType"),
      value: <code>{entry.targetType}</code>,
    });
  if (entry.targetId)
    items.push({
      label: t("admin.audit.detail.targetId"),
      value: (
        <span className="adm-copy-line">
          <code className="truncate">{entry.targetId}</code>
          <CopyButton
            text={entry.targetId}
            iconOnly
            variant="ghost"
            label={t("admin.audit.copyId")}
          />
        </span>
      ),
    });
  if (entry.ip) items.push({ label: t("admin.audit.detail.ip"), value: <code>{entry.ip}</code> });
  for (const [k, v] of Object.entries(entry.data))
    items.push({ label: <code>{k}</code>, value: <code className="adm-data">{show(v)}</code> });
  items.push({ label: t("admin.audit.detail.entry"), value: <code>{entry.id}</code> });
  return (
    <div className="adm-detail">
      <KeyValue items={items} />
    </div>
  );
}

function AuditSkeleton() {
  return (
    <div className="card adm-table-card" aria-busy="true">
      <div className="adm-skel-head">
        <Skeleton width={80} height={12} />
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <div key={i} className="adm-skel-row">
          <Skeleton width={40} height={12} />
          <Skeleton width={24} height={24} radius="50%" />
          <Skeleton width={`${30 + ((i * 13) % 25)}%`} height={12} />
          <Skeleton width={72} height={12} />
        </div>
      ))}
    </div>
  );
}
