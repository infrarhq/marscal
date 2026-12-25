import type { EventType, Team, TeamMember, TeamRole } from "@marscal/contracts";
import { useMemo, useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { Icon } from "../icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Empty,
  ErrorNote,
  IconButton,
  type MenuItem,
  OverflowMenu,
  Popover,
  RefetchLine,
  SearchInput,
  Segmented,
  Skeleton,
  useToast,
} from "../ui";
import { RoleBadge, RolePicker, SourceLabel } from "./TeamParts";
import { apiErrorText } from "./util";

type RoleFilter = "all" | TeamRole;

/** What the viewer may do with one member, and why not. */
export interface MemberRules {
  canManage: boolean;
  canAppointOwner: boolean;
  meId: string;
  ownerCount: number;
}

/** Why the role of this member cannot change here, or undefined when it can. */
export function roleLockReason(
  t: (k: string) => string,
  m: TeamMember,
  rules: MemberRules,
): string | undefined {
  if (m.source !== "manual") return t("teams.members.syncedRole");
  if (m.role === "owner" && rules.ownerCount <= 1) return t("teams.members.lastOwner");
  return undefined;
}

/** Why this member cannot be removed (or leave), or undefined when they can. */
export function removeLockReason(
  t: (k: string) => string,
  m: TeamMember,
  rules: MemberRules,
): string | undefined {
  const self = m.user.id === rules.meId;
  if (m.source !== "manual")
    return self ? t("teams.leave.synced") : t("teams.members.cannotRemoveIdp");
  if (m.role === "owner" && rules.ownerCount <= 1)
    return self ? t("teams.leave.lastOwner") : t("teams.members.lastOwnerRemove");
  return undefined;
}

export function TeamMembers({
  team,
  members,
  loading,
  error,
  reload,
  events,
  rules,
  onAddPeople,
  onRemove,
  onConvert,
  onChanged,
}: {
  team: Team;
  members: TeamMember[] | undefined;
  loading: boolean;
  error: unknown;
  reload: () => void;
  /** Team event types, or null when the viewer cannot see them. */
  events: EventType[] | null;
  rules: MemberRules;
  onAddPeople: () => void;
  onRemove: (m: TeamMember) => void;
  onConvert: (m: TeamMember) => void;
  onChanged: (userId: string) => Promise<void>;
}) {
  const t = useT();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<RoleFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>();
  const [syncOpen, setSyncOpen] = useState(false);

  const all = members ?? [];
  const synced = all.filter((m) => m.source !== "manual").length;
  const counts = useMemo(() => {
    const c = { owner: 0, admin: 0, member: 0 };
    for (const m of all) c[m.role] += 1;
    return c;
  }, [all]);
  const term = q.trim().toLowerCase();
  const shown = all.filter(
    (m) =>
      (filter === "all" || m.role === filter) &&
      (!term ||
        m.user.name.toLowerCase().includes(term) ||
        m.user.email.toLowerCase().includes(term)),
  );
  const showHosts = events !== null && events.length > 0;
  const hostCount = (userId: string) =>
    (events ?? []).filter((e) => e.hosts.some((h) => h.user.id === userId)).length;

  const changeRole = async (m: TeamMember, role: TeamRole) => {
    if (role === m.role) return;
    setActionError(undefined);
    setBusyId(m.user.id);
    try {
      await api.setMember(team.id, m.user.id, role);
      toast(t("teams.members.roleChanged", { name: m.user.name, role: t(`role.${role}`) }));
      await onChanged(m.user.id);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  };

  const filtered = term !== "" || filter !== "all";

  return (
    <div className="team-tab">
      <div className="team-toolbar">
        {all.length > 0 && (
          <>
            <SearchInput
              className="team-filter"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("teams.members.filter")}
              aria-label={t("teams.members.filter")}
            />
            <Segmented
              size="sm"
              label={t("teams.members.roleFilter")}
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: t("teams.members.all") },
                { value: "owner", label: t("teams.members.owners"), count: counts.owner },
                { value: "admin", label: t("teams.members.admins"), count: counts.admin },
                { value: "member", label: t("teams.members.members"), count: counts.member },
              ]}
            />
          </>
        )}
        {rules.canManage && (
          <span className="toolbar-end">
            <Button variant="primary" icon="plus" onClick={onAddPeople}>
              {t("teams.add.button")}
            </Button>
          </span>
        )}
      </div>

      {!rules.canManage && (
        <p className="muted small team-tab-lead">{t("teams.members.description")}</p>
      )}

      {actionError ? (
        <Alert
          tone="danger"
          action={
            <IconButton
              icon="x"
              size="sm"
              label={t("action.dismiss")}
              onClick={() => setActionError(undefined)}
            />
          }
        >
          {apiErrorText(t, actionError, { idp_managed: "teams.members.idpManagedError" })}
        </Alert>
      ) : null}

      {loading && !members ? (
        <div className="card members-card" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="member-skeleton">
              <Skeleton width={32} height={32} radius="50%" />
              <div className="grow stack-sm">
                <Skeleton height={14} width="30%" />
                <Skeleton height={12} width="45%" />
              </div>
              <Skeleton height={28} width={120} />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorNote title={t("teams.members.loadError")} error={error} onRetry={reload} />
      ) : all.length === 0 ? (
        <div className="card">
          <Empty
            icon="users"
            title={t("teams.members.empty")}
            action={
              rules.canManage ? (
                <Button variant="primary" icon="plus" onClick={onAddPeople}>
                  {t("teams.add.button")}
                </Button>
              ) : undefined
            }
          >
            {rules.canManage ? t("teams.members.emptyManager") : undefined}
          </Empty>
        </div>
      ) : (
        <div className="card members-card">
          <RefetchLine active={loading} />
          {shown.length === 0 ? (
            <Empty
              kind="filtered"
              title={
                term ? t("teams.members.noMatch", { q: q.trim() }) : t("teams.members.noMatchRole")
              }
              action={
                filtered ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setQ("");
                      setFilter("all");
                    }}
                  >
                    {t("teams.members.clearFilter")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <table className={`table members-table${showHosts ? "" : " no-hosts"}`}>
              <thead>
                <tr>
                  <th scope="col">{t("teams.members.person")}</th>
                  {showHosts && <th scope="col">{t("teams.members.hosts")}</th>}
                  <th scope="col">{t("teams.members.source")}</th>
                  <th scope="col">{t("teams.members.role")}</th>
                  {rules.canManage && (
                    <th scope="col">
                      <span className="sr-only">{t("teams.members.actions")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => {
                  const isMe = m.user.id === rules.meId;
                  const roleLock = roleLockReason(t, m, rules);
                  const removeLock = removeLockReason(t, m, rules);
                  const hosting = hostCount(m.user.id);
                  const items: MenuItem[] = [];
                  // Converting keeps the role, and only owners may set the owner role.
                  const convertLock =
                    m.source !== "manual" && m.role === "owner" && !rules.canAppointOwner
                      ? t("teams.role.ownerLocked")
                      : undefined;
                  if (m.source !== "manual") {
                    items.push({
                      label: t("teams.members.manageManually"),
                      icon: "edit",
                      disabled: Boolean(convertLock),
                      reason: convertLock,
                      onSelect: () => onConvert(m),
                    });
                  }
                  items.push({
                    label: isMe ? t("teams.leave.button") : t("teams.members.removeFromTeam"),
                    icon: isMe ? "logout" : "trash",
                    danger: true,
                    divider: items.length > 0,
                    disabled: Boolean(removeLock),
                    reason: removeLock,
                    onSelect: () => onRemove(m),
                  });
                  return (
                    <tr key={m.user.id}>
                      <td className="cell-person">
                        <div className="person">
                          <Avatar name={m.user.name} image={m.user.image} />
                          <div className="grow">
                            <div className="row-nowrap" style={{ gap: 6 }}>
                              <span className="strong truncate">{m.user.name}</span>
                              {isMe && <Badge outline>{t("teams.members.you")}</Badge>}
                            </div>
                            <div className="muted small truncate">{m.user.email}</div>
                          </div>
                        </div>
                      </td>
                      {showHosts && (
                        <td className="cell-hosts">
                          <span className="cell-label">{t("teams.members.hosts")}</span>
                          {hosting > 0 ? (
                            <span className="text-2">
                              <span className="figure-s hosts-figure">{hosting}</span>{" "}
                              {plural(t, "teams.members.hostsOf", events?.length ?? 0)}
                            </span>
                          ) : (
                            <span className="muted">{t("teams.members.notHosting")}</span>
                          )}
                        </td>
                      )}
                      <td className="cell-source">
                        <span className="cell-label">{t("teams.members.source")}</span>
                        <SourceLabel source={m.source} />
                      </td>
                      <td className="cell-role">
                        <span className="cell-label">{t("teams.members.role")}</span>
                        {rules.canManage ? (
                          <RolePicker
                            value={m.role}
                            onChange={(role) => void changeRole(m, role)}
                            canAppointOwner={rules.canAppointOwner}
                            label={t("teams.members.roleFor", { name: m.user.name })}
                            busy={busyId === m.user.id}
                            disabled={Boolean(roleLock)}
                            disabledReason={roleLock}
                          />
                        ) : (
                          <RoleBadge role={m.role} />
                        )}
                      </td>
                      {rules.canManage && (
                        <td className="cell-actions">
                          <OverflowMenu
                            label={t("teams.members.actionsFor", { name: m.user.name })}
                            items={items}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {synced > 0 && (
            <div className="sync-note">
              <Icon name="shield" size={14} />
              <span className="grow">{plural(t, "teams.members.syncSummary", synced)}</span>
              <div className="mc-pop-wrap">
                <button
                  type="button"
                  className="link-btn"
                  aria-expanded={syncOpen}
                  onClick={() => setSyncOpen((o) => !o)}
                >
                  {t("teams.members.howSync")}
                </button>
                <Popover
                  open={syncOpen}
                  onClose={() => setSyncOpen(false)}
                  align="end"
                  placement="up"
                  label={t("teams.members.howSync")}
                  className="sync-pop"
                >
                  <p className="strong small">{t("teams.members.howSync")}</p>
                  <p className="small text-2">{t("teams.members.idpNote")}</p>
                </Popover>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
