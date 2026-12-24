import type { GroupMapping, Team, TeamRole } from "@marscal/contracts";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { Icon } from "../icons";
import {
  Avatar,
  Button,
  buttonClass,
  Dialog,
  Empty,
  ErrorNote,
  errorMessage,
  Field,
  Input,
  OverflowMenu,
  RefetchLine,
  SearchInput,
  Segmented,
  Skeleton,
  StatusDot,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "../ui";
import { type Loaded, matches } from "./shared";

const ROLES: TeamRole[] = ["member", "admin", "owner"];
type View = "group" | "team";

export function MappingsTab({ mappings }: { mappings: Loaded<GroupMapping[]> }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const teams = useLoad(() => api.teams());
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("group");
  const [adding, setAdding] = useState(false);

  const teamOf = (id: string): Team | undefined => teams.data?.find((team) => team.id === id);
  const teamName = (id: string) => teamOf(id)?.name ?? t("admin.mappings.unknownTeam");
  const noTeams = teams.data !== undefined && teams.data.length === 0;

  const rows = useMemo(
    () =>
      mappings.data
        ?.filter((m) =>
          matches(query, m.idpGroup, teams.data?.find((x) => x.id === m.teamId)?.name),
        )
        .sort((a, b) => a.idpGroup.localeCompare(b.idpGroup)),
    [mappings.data, teams.data, query],
  );

  /** By team: one block per team, teams by name, unknown teams last. */
  const groups = useMemo(() => {
    const byTeam = new Map<string, GroupMapping[]>();
    for (const m of rows ?? []) byTeam.set(m.teamId, [...(byTeam.get(m.teamId) ?? []), m]);
    return [...byTeam.entries()].sort(([a], [b]) => {
      const ta = teams.data?.find((x) => x.id === a)?.name;
      const tb = teams.data?.find((x) => x.id === b)?.name;
      if (!ta || !tb) return ta ? -1 : tb ? 1 : 0;
      return ta.localeCompare(tb);
    });
  }, [rows, teams.data]);

  async function remove(m: GroupMapping) {
    const team = teamName(m.teamId);
    const role = t(`role.${m.role}`);
    const ok = await confirm({
      title: t("admin.mappings.removeTitle", { group: m.idpGroup }),
      message: (
        <span className="adm-map-summary">
          <code className="adm-chip">{m.idpGroup}</code>
          <Icon name="arrowRight" size={14} />
          <span className="strong">{team}</span>
          <span className="muted">{role}</span>
        </span>
      ),
      consequences: [
        { icon: "users", text: t("admin.mappings.removeMessage", { group: m.idpGroup, team }) },
        { icon: "check", text: t("admin.mappings.removeManual", { team }) },
      ],
      confirmLabel: t("admin.mappings.remove"),
    });
    if (!ok) return;
    try {
      await api.deleteGroupMapping(m.id);
      mappings.setData((list) => list?.filter((r) => r.id !== m.id));
      toast(t("admin.mappings.toast.removed"), "success");
    } catch (err) {
      toast(errorMessage(err), "danger");
    }
  }

  const addButton = (
    <span
      title={
        noTeams
          ? t("admin.mappings.noTeams")
          : teams.error && !teams.data
            ? t("admin.mappings.teamsFailed")
            : undefined
      }
    >
      <Button
        variant="primary"
        icon="plus"
        disabled={!teams.data || noTeams}
        onClick={() => setAdding(true)}
      >
        {t("admin.mappings.add")}
      </Button>
    </span>
  );

  const row = (m: GroupMapping, showTeam: boolean) => {
    const team = teamOf(m.teamId);
    return (
      <tr key={m.id}>
        <td className="adm-col-group">
          <code className="adm-chip" title={m.idpGroup}>
            {m.idpGroup}
          </code>
          {/* Narrow tables fold the team and role under the group. */}
          <span className="adm-map-meta">
            <Icon name="arrowRight" size={12} />
            {showTeam && (
              <span className="truncate">
                {team
                  ? team.name
                  : teams.data
                    ? t("admin.mappings.unknownTeam")
                    : teams.error
                      ? t("admin.mappings.teamUnavailable")
                      : t("state.loading")}
              </span>
            )}
            {showTeam && <span aria-hidden="true">·</span>}
            <span>{t(`role.${m.role}`)}</span>
          </span>
        </td>
        {showTeam && (
          <td className="adm-col-arrow" aria-hidden="true">
            <Icon name="arrowRight" size={14} />
          </td>
        )}
        {showTeam && (
          <td className="adm-col-team">
            {team ? (
              <Link to={`/app/teams/${team.id}`} className="adm-team-link">
                <Avatar name={team.name} size="sm" />
                <span className="truncate">{team.name}</span>
              </Link>
            ) : teams.data ? (
              <span title={t("admin.mappings.unknownTeamHint")}>
                <StatusDot tone="warning">
                  <em>{t("admin.mappings.unknownTeam")}</em>
                </StatusDot>
              </span>
            ) : teams.error ? (
              // The teams failed to load (the error above offers Try again): no fake name.
              <span className="muted">{t("admin.mappings.teamUnavailable")}</span>
            ) : (
              <Skeleton width={120} height={12} />
            )}
          </td>
        )}
        <td className="adm-col-role">{t(`role.${m.role}`)}</td>
        <td className="adm-col-actions">
          <OverflowMenu
            label={t("admin.mappings.actionsFor", { group: m.idpGroup })}
            items={[
              {
                label: t("admin.mappings.remove"),
                icon: "trash",
                danger: true,
                onSelect: () => void remove(m),
              },
            ]}
          />
        </td>
      </tr>
    );
  };

  const head = (showTeam: boolean) => (
    <thead>
      <tr>
        <th>{t("admin.mappings.col.group")}</th>
        {showTeam && <th />}
        {showTeam && <th>{t("admin.mappings.col.team")}</th>}
        <th>{t("admin.mappings.col.role")}</th>
        <th>
          <span className="sr-only">{t("action.more")}</span>
        </th>
      </tr>
    </thead>
  );

  let body: ReactNode;
  if (mappings.error && !mappings.data)
    body = (
      <ErrorNote
        title={t("admin.mappings.loadError")}
        error={mappings.error}
        onRetry={() => void mappings.reload()}
      />
    );
  else if (!mappings.data || !rows) body = <MappingsSkeleton />;
  else if (mappings.data.length === 0)
    body = (
      <div className="card">
        <Empty
          icon="layers"
          title={t("admin.mappings.emptyTitle")}
          action={!noTeams && addButton}
          secondaryAction={
            noTeams && (
              <Link className={buttonClass({})} to="/app/teams">
                {t("admin.mappings.goToTeams")}
              </Link>
            )
          }
        >
          {noTeams ? t("admin.mappings.noTeams") : t("admin.mappings.empty")}
        </Empty>
      </div>
    );
  else if (rows.length === 0)
    body = (
      <div className="card">
        <Empty
          kind="filtered"
          title={t("admin.users.noMatchTitle")}
          action={
            <Button size="sm" onClick={() => setQuery("")}>
              {t("admin.audit.clear")}
            </Button>
          }
        >
          {t("admin.mappings.noMatch", { q: query.trim() })}
        </Empty>
      </div>
    );
  else if (view === "group")
    body = (
      <div className="card adm-table-card">
        <div className="table-wrap">
          <table className="table adm-table adm-maps">
            {head(true)}
            <tbody>{rows.map((m) => row(m, true))}</tbody>
          </table>
        </div>
        <div className="adm-table-foot">
          <span>{plural(t, "admin.mappings.count", rows.length)}</span>
        </div>
      </div>
    );
  else
    body = (
      <div className="card adm-table-card">
        <div className="table-wrap">
          <table className="table adm-table adm-maps by-team">
            {head(false)}
            {groups.map(([teamId, list]) => {
              const team = teamOf(teamId);
              return (
                <tbody key={teamId}>
                  <tr className="adm-group-head">
                    <th colSpan={3} scope="colgroup">
                      <span className="adm-group-title">
                        {team ? (
                          <Link to={`/app/teams/${team.id}`} className="adm-team-link">
                            <Avatar name={team.name} size="sm" />
                            <span className="truncate">{team.name}</span>
                          </Link>
                        ) : teams.data ? (
                          <span title={t("admin.mappings.unknownTeamHint")}>
                            <StatusDot tone="warning">
                              <em>{t("admin.mappings.unknownTeam")}</em>
                            </StatusDot>
                          </span>
                        ) : teams.error ? (
                          <span className="muted">{t("admin.mappings.teamUnavailable")}</span>
                        ) : (
                          <Skeleton width={120} height={14} />
                        )}
                        <span className="count">{list.length}</span>
                      </span>
                    </th>
                  </tr>
                  {list.map((m) => row(m, false))}
                </tbody>
              );
            })}
          </table>
        </div>
        <div className="adm-table-foot">
          <span>{plural(t, "admin.mappings.count", rows.length)}</span>
        </div>
      </div>
    );

  return (
    <div className="adm-split">
      <div className="adm-split-main stack">
        <div className="adm-toolbar">
          <SearchInput
            className="adm-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("admin.mappings.search")}
            aria-label={t("admin.mappings.search")}
            maxLength={100}
          />
          <Segmented
            value={view}
            onChange={setView}
            label={t("admin.mappings.view")}
            options={[
              { value: "group", label: t("admin.mappings.byGroup") },
              { value: "team", label: t("admin.mappings.byTeam") },
            ]}
          />
          <span className="adm-toolbar-end">{addButton}</span>
        </div>
        {noTeams && (mappings.data?.length ?? 0) > 0 && (
          <p className="muted small">
            {t("admin.mappings.noTeams")}{" "}
            <Link to="/app/teams">{t("admin.mappings.goToTeams")}</Link>
          </p>
        )}
        <ErrorNote
          title={t("admin.mappings.teamsError")}
          error={teams.error}
          onRetry={() => void teams.reload()}
        />
        <RefetchLine active={mappings.loading && Boolean(mappings.data)} />
        {body}
      </div>

      <aside className="card adm-rail" aria-labelledby="adm-sync-title">
        <div className="card-body stack">
          <h2 id="adm-sync-title" className="adm-rail-title">
            {t("admin.mappings.explainerTitle")}
          </h2>
          <ol className="adm-steps">
            <li>
              <span className="adm-step-icon">
                <Icon name="users" size={14} />
              </span>
              <span>{t("admin.mappings.step.group")}</span>
            </li>
            <li>
              <span className="adm-step-icon">
                <Icon name="layers" size={14} />
              </span>
              <span>{t("admin.mappings.step.team")}</span>
            </li>
            <li>
              <span className="adm-step-icon">
                <Icon name="shield" size={14} />
              </span>
              <span>{t("admin.mappings.step.role")}</span>
            </li>
          </ol>
          <p className="small text-2">{t("admin.mappings.explainer")}</p>
          <p className="small text-2">{t("admin.mappings.explainerScim")}</p>
          <p className="small muted">{t("admin.mappings.explainerTeams")}</p>
        </div>
      </aside>

      {adding && teams.data && teams.data.length > 0 && (
        <AddMappingDialog
          teams={teams.data}
          onClose={() => setAdding(false)}
          onCreated={(created) => {
            mappings.setData((list) => [...(list ?? []), created]);
            setAdding(false);
            toast(t("admin.mappings.toast.created"), "success");
          }}
        />
      )}
    </div>
  );
}

function AddMappingDialog({
  teams,
  onClose,
  onCreated,
}: {
  teams: Team[];
  onClose: () => void;
  onCreated: (m: GroupMapping) => void;
}) {
  const t = useT();
  const create = useAction();
  const [group, setGroup] = useState("");
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [role, setRole] = useState<TeamRole>("member");
  const idpGroup = group.trim();
  const team = teams.find((x) => x.id === teamId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!idpGroup || !teamId) return;
    const created = await create.run(() => api.createGroupMapping({ idpGroup, teamId, role }));
    if (created) onCreated(created);
  }

  return (
    <Dialog
      size="sm"
      icon="layers"
      title={t("admin.mappings.addTitle")}
      description={t("admin.mappings.addDescription")}
      onClose={onClose}
      busy={create.busy}
      footer={
        <>
          <Button onClick={onClose} disabled={create.busy}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="adm-add-mapping"
            loading={create.busy}
            disabled={!idpGroup || !teamId}
          >
            {t("admin.mappings.add")}
          </Button>
        </>
      }
    >
      <form id="adm-add-mapping" className="stack" onSubmit={submit}>
        <Field label={t("admin.mappings.group")}>
          <Input
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            placeholder={t("admin.mappings.groupPlaceholder")}
            maxLength={200}
            required
            autoFocus
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
          />
        </Field>
        <div className="adm-form-pair">
          <Field label={t("admin.mappings.team")}>
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {teams.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("admin.mappings.role")}>
            <select value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {idpGroup && team && (
          <p className="adm-consequence small text-2">
            <Icon name="info" size={14} />
            <span>
              {t("admin.mappings.preview", {
                group: idpGroup,
                team: team.name,
                role: t(`role.${role}`).toLowerCase(),
              })}
            </span>
          </p>
        )}
        <ErrorNote error={create.error} />
      </form>
    </Dialog>
  );
}

function MappingsSkeleton() {
  return (
    <div className="card adm-table-card" aria-busy="true">
      <div className="table-wrap">
        <table className="table adm-table adm-maps">
          <tbody>
            {Array.from({ length: 4 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <tr key={i}>
                <td className="adm-col-group">
                  <Skeleton width={100 + ((i * 29) % 50)} height={20} radius={6} />
                </td>
                <td className="adm-col-arrow" />
                <td className="adm-col-team">
                  <Skeleton width={140} height={14} />
                </td>
                <td className="adm-col-role">
                  <Skeleton width={56} height={12} />
                </td>
                <td className="adm-col-actions" />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
