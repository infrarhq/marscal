import type { Team, TeamMember } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import {
  AddPeopleDialog,
  ConvertMemberDialog,
  DeleteTeamDialog,
  RemoveMemberDialog,
} from "../../components/teams/TeamDialogs";
import { TeamEvents } from "../../components/teams/TeamEvents";
import {
  type MemberRules,
  removeLockReason,
  TeamMembers,
} from "../../components/teams/TeamMembers";
import {
  CreateTeamDialog,
  LinkPill,
  RoleBadge,
  teamPublicUrl,
} from "../../components/teams/TeamParts";
import { TeamSettings } from "../../components/teams/TeamSettings";
import { isManagerRole } from "../../components/teams/util";
import {
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  isNotFound,
  ListRow,
  type MenuItem,
  OverflowMenu,
  PageChrome,
  PageHead,
  SearchInput,
  Skeleton,
  Tabs,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe, useSession } from "../../session";
import "../../components/teams/teams.css";

// ── Teams list ──────────────────────────────────────────────────────────────

/** A team the viewer belongs to: identity, figure, role and quick link actions. */
function TeamCard({ team }: { team: Team }) {
  const me = useMe();
  const t = useT();
  const url = teamPublicUrl(me.organisationSlug, team.slug);
  return (
    <article className="team-card">
      <div className="team-card-top">
        <Avatar name={team.name} size="lg" />
        <div className="grow">
          <Link to={`/app/teams/${team.id}`} className="team-card-link" title={team.name}>
            {team.name}
          </Link>
          <div className="mono muted truncate team-slug">
            {publicPath(me.organisationSlug, `/team/${team.slug}`)}
          </div>
        </div>
        <span className="team-card-quick">
          <CopyButton
            text={url}
            iconOnly
            variant="ghost"
            label={t("teams.copyLinkOf", { name: team.name })}
          />
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            aria-label={t("teams.openPublicOf", { name: team.name })}
            title={t("teams.openPublic")}
          >
            <Icon name="external" size={14} />
          </a>
        </span>
      </div>
      {team.description ? (
        <p className="team-desc">{team.description}</p>
      ) : (
        <p className="team-desc muted">{t("teams.noDescription")}</p>
      )}
      <div className="team-card-foot">
        <span className="team-figure">
          <span className="figure-m">{team.memberCount}</span>
          <span className="muted small">{plural(t, "teams.memberLabel", team.memberCount)}</span>
        </span>
        {team.myRole && <RoleBadge role={team.myRole} />}
      </div>
    </article>
  );
}

function TeamsSkeleton() {
  return (
    <div className="team-grid" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="team-card">
          <div className="team-card-top">
            <Skeleton width={40} height={40} radius="50%" />
            <div className="grow stack-sm">
              <Skeleton height={16} width="60%" />
              <Skeleton height={12} width="45%" />
            </div>
          </div>
          <Skeleton height={14} width="85%" />
          <div className="team-card-foot">
            <Skeleton height={20} width={88} />
            <Skeleton height={20} width={56} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TeamsPage() {
  const t = useT();
  const me = useMe();
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useSession();
  const { data, error, loading, reload } = useLoad(() => api.teams());
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");

  const term = q.trim().toLowerCase();
  const matches = (team: Team) =>
    !term ||
    team.name.toLowerCase().includes(term) ||
    team.slug.includes(term) ||
    team.description.toLowerCase().includes(term);
  const mine = (data ?? []).filter((team) => team.myRole && matches(team));
  const others = (data ?? []).filter((team) => !team.myRole && matches(team));
  const anyMine = (data ?? []).some((team) => team.myRole);
  const anyOthers = (data ?? []).some((team) => !team.myRole);
  const showSearch = (data?.length ?? 0) > 4;

  const newTeam = me.isAdmin ? (
    <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
      {t("teams.new")}
    </Button>
  ) : null;

  return (
    <>
      <PageChrome actions={newTeam} />
      <PageHead title={t("nav.teams")} lead={t("teams.subtitle")} />
      {loading && !data ? (
        <TeamsSkeleton />
      ) : error ? (
        <ErrorNote title={t("teams.loadError")} error={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <div className="card">
          <Empty icon="users" title={t("teams.empty.title")} action={newTeam ?? undefined}>
            {me.isAdmin ? t("teams.empty.admin") : t("teams.empty.member")}
          </Empty>
        </div>
      ) : (
        <div className="stack-xl">
          {showSearch && (
            <SearchInput
              className="teams-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("teams.search")}
              aria-label={t("teams.search")}
            />
          )}
          {term && mine.length === 0 && others.length === 0 ? (
            <Empty
              kind="filtered"
              title={t("teams.noMatch", { q: q.trim() })}
              action={
                <Button size="sm" variant="ghost" onClick={() => setQ("")}>
                  {t("teams.clearSearch")}
                </Button>
              }
            />
          ) : (
            <>
              {anyMine ? (
                mine.length > 0 && (
                  <section className="team-group">
                    <h2 className="team-group-title">
                      {t("teams.mine")}
                      <span className="figure-s muted">{mine.length}</span>
                    </h2>
                    <div className="team-grid">
                      {mine.map((team) => (
                        <TeamCard key={team.id} team={team} />
                      ))}
                    </div>
                  </section>
                )
              ) : (
                <div className="team-inset">
                  <Icon name="users" size={16} />
                  <div>
                    <p className="strong small">{t("teams.noMembership")}</p>
                    <p className="muted small">{t("teams.noMembershipHint")}</p>
                  </div>
                </div>
              )}
              {anyOthers && others.length > 0 && (
                <section className="team-group">
                  <h2 className="team-group-title">
                    {t("teams.others")}
                    <span className="figure-s muted">{others.length}</span>
                  </h2>
                  <div className="card team-list">
                    {others.map((team) => (
                      <ListRow
                        key={team.id}
                        to={`/app/teams/${team.id}`}
                        compact
                        divided
                        lead={<Avatar name={team.name} />}
                        title={team.name}
                        meta={
                          <>
                            <span className="mono">
                              {publicPath(me.organisationSlug, `/team/${team.slug}`)}
                            </span>
                            {team.description && (
                              <span className="team-row-desc"> · {team.description}</span>
                            )}
                          </>
                        }
                        trail={
                          <>
                            <span className="team-figure">
                              <span className="figure-s">{team.memberCount}</span>
                              <span className="muted small">
                                {plural(t, "teams.memberLabel", team.memberCount)}
                              </span>
                            </span>
                            <span className="muted small nowrap team-row-note">
                              {t("teams.notMember")}
                            </span>
                            <Icon name="chevronRight" size={16} />
                          </>
                        }
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
      {creating && (
        <CreateTeamDialog
          onClose={() => setCreating(false)}
          onCreated={(team) => {
            toast(t("teams.created", { name: team.name }), "success");
            void refresh();
            navigate(`/app/teams/${team.id}`);
          }}
        />
      )}
    </>
  );
}

// ── Team detail ─────────────────────────────────────────────────────────────

type TeamTab = "members" | "events" | "settings";

function TeamSkeleton() {
  return (
    <div aria-busy="true">
      <div className="team-hero">
        <Skeleton width={64} height={64} radius="50%" />
        <div className="grow stack">
          <Skeleton height={32} width={260} />
          <Skeleton height={16} width="50%" />
          <Skeleton height={20} width={200} />
        </div>
      </div>
      <div className="tabs">
        <Skeleton height={16} width={260} />
      </div>
      <div className="card" style={{ padding: 16 }}>
        <div className="stack">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={32} width={`${92 - i * 8}%`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function TeamPage() {
  const { id = "" } = useParams();
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [params, setParams] = useSearchParams();
  const team = useLoad(() => api.team(id), [id]);
  const members = useLoad(() => api.members(id), [id]);
  const eventTypes = useLoad(() => api.eventTypes(), [id]);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [converting, setConverting] = useState<TeamMember | null>(null);
  const [deleting, setDeleting] = useState(false);

  const data = team.data;
  const myRole = data?.myRole ?? null;
  const canManage = me.isAdmin || isManagerRole(myRole);
  const canAppointOwner = me.isAdmin || myRole === "owner";
  const canDelete = me.isAdmin || myRole === "owner";
  const eventsVisible = me.isAdmin || myRole !== null;
  const events = useMemo(
    () => (eventTypes.data ?? []).filter((e) => e.teamId === id),
    [eventTypes.data, id],
  );
  const memberList = members.data ?? [];
  const existing = useMemo(() => new Set(memberList.map((m) => m.user.id)), [memberList]);
  const rules: MemberRules = {
    canManage,
    canAppointOwner,
    meId: me.id,
    ownerCount: memberList.filter((m) => m.role === "owner").length,
  };

  const requested = params.get("tab");
  const tab: TeamTab =
    requested === "events" || (requested === "settings" && canManage)
      ? (requested as TeamTab)
      : "members";
  const setTab = (next: TeamTab) => {
    const p = new URLSearchParams(params);
    if (next === "members") p.delete("tab");
    else p.set("tab", next);
    setParams(p, { replace: true });
  };

  const crumbs = [
    { label: t("nav.teams"), to: "/app/teams" },
    {
      label:
        data?.name ??
        (team.error
          ? isNotFound(team.error)
            ? t("teams.notFoundCrumb")
            : t("teams.loadFailedCrumb")
          : "…"),
    },
  ];

  if (team.loading && !data) {
    return (
      <>
        <PageChrome crumbs={crumbs} />
        <TeamSkeleton />
      </>
    );
  }
  if (team.error || !data) {
    const notFound = isNotFound(team.error);
    return (
      <>
        <PageChrome crumbs={crumbs} title={t("nav.teams")} />
        <div className="card">
          <Empty
            icon="users"
            title={notFound ? t("teams.notFound") : t("teams.loadFailed")}
            action={
              <Link to="/app/teams" className={buttonClass()}>
                <Icon name="arrowLeft" size={16} />
                {t("teams.backToTeams")}
              </Link>
            }
            secondaryAction={
              notFound ? undefined : (
                <Button icon="refresh" onClick={team.reload}>
                  {t("action.retry")}
                </Button>
              )
            }
          >
            {notFound ? t("teams.notFoundBody") : <ErrorNote error={team.error} />}
          </Empty>
        </div>
      </>
    );
  }

  const publicUrl = teamPublicUrl(me.organisationSlug, data.slug);
  const synced = memberList.filter((m) => m.source !== "manual").length;
  const myMembership = memberList.find((m) => m.user.id === me.id);

  const afterMemberChange = async (userId: string) => {
    await members.reload();
    void team.reload();
    if (userId === me.id) void refresh();
  };

  const leaveReason = !myMembership
    ? undefined
    : !canManage
      ? t("teams.leave.askManager")
      : removeLockReason(t, myMembership, rules);
  const headerMenu: MenuItem[] = [];
  if (myMembership) {
    headerMenu.push({
      label: t("teams.leave.button"),
      icon: "logout",
      danger: true,
      disabled: Boolean(leaveReason),
      reason: leaveReason,
      onSelect: () => setRemoving(myMembership),
    });
  }
  if (canDelete) {
    headerMenu.push({
      label: t("teams.delete.button"),
      icon: "trash",
      danger: true,
      divider: headerMenu.length > 0,
      onSelect: () => setDeleting(true),
    });
  }

  return (
    <>
      <PageChrome crumbs={crumbs} />
      <header className="team-hero">
        <Avatar name={data.name} size="xl" />
        <div className="team-hero-text">
          <div className="team-hero-title">
            <h1>{data.name}</h1>
            {myRole ? (
              <Badge>{t(`teams.youAre.${myRole}`)}</Badge>
            ) : (
              <Badge outline>{t("teams.notMember")}</Badge>
            )}
          </div>
          {data.description && <p className="team-hero-desc">{data.description}</p>}
          <div className="team-hero-meta">
            {memberList.length > 0 && (
              <AvatarGroup names={memberList.map((m) => m.user.name)} max={4} size="sm" />
            )}
            <span>
              <span className="figure-s">{data.memberCount}</span>{" "}
              {plural(t, "teams.memberLabel", data.memberCount)}
            </span>
            {synced > 0 && (
              <>
                <span className="meta-sep" aria-hidden="true">
                  ·
                </span>
                <span>{plural(t, "teams.syncedCount", synced)}</span>
              </>
            )}
          </div>
        </div>
        <div className="team-hero-actions">
          <LinkPill url={publicUrl} />
          <a href={publicUrl} target="_blank" rel="noreferrer" className={buttonClass()}>
            <Icon name="external" size={16} />
            {t("teams.openPublic")}
          </a>
          {headerMenu.length > 0 && (
            <OverflowMenu label={t("teams.moreActions")} items={headerMenu} />
          )}
        </div>
      </header>

      <Tabs
        label={t("teams.tabs")}
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "members", label: t("teams.members.title"), count: members.data?.length },
          {
            value: "events",
            label: t("teams.events.tab"),
            count: eventsVisible && eventTypes.data ? events.length : undefined,
          },
          ...(canManage ? [{ value: "settings" as const, label: t("teams.settings.tab") }] : []),
        ]}
      />

      <div role="tabpanel" hidden={tab !== "members"} aria-label={t("teams.members.title")}>
        <TeamMembers
          team={data}
          members={members.data}
          loading={members.loading}
          error={members.error}
          reload={members.reload}
          events={eventsVisible && eventTypes.data ? events : null}
          rules={rules}
          onAddPeople={() => setAdding(true)}
          onRemove={setRemoving}
          onConvert={setConverting}
          onChanged={afterMemberChange}
        />
      </div>
      <div role="tabpanel" hidden={tab !== "events"} aria-label={t("teams.events.tab")}>
        <TeamEvents
          teamId={id}
          events={eventTypes.data ? events : undefined}
          loading={eventTypes.loading}
          error={eventTypes.error}
          reload={eventTypes.reload}
          canManage={canManage}
          visible={eventsVisible}
        />
      </div>
      {canManage && (
        <div role="tabpanel" hidden={tab !== "settings"} aria-label={t("teams.settings.tab")}>
          <TeamSettings
            team={data}
            canDelete={canDelete}
            onSaved={(next) => {
              team.setData(next);
              void refresh();
            }}
            onDelete={() => setDeleting(true)}
          />
        </div>
      )}

      {adding && (
        <AddPeopleDialog
          team={data}
          existing={existing}
          canAppointOwner={canAppointOwner}
          onAdded={(user) => afterMemberChange(user.id)}
          onClose={() => setAdding(false)}
        />
      )}
      {removing && (
        <RemoveMemberDialog
          team={data}
          member={removing}
          isMe={removing.user.id === me.id}
          isAdmin={me.isAdmin}
          onClose={() => setRemoving(null)}
          onRemoved={async () => {
            const self = removing.user.id === me.id;
            setRemoving(null);
            if (self) {
              toast(t("teams.leave.done", { team: data.name }), "success");
              void refresh();
              navigate("/app/teams");
              return;
            }
            toast(t("teams.members.removed", { name: removing.user.name }), "success");
            await afterMemberChange(removing.user.id);
          }}
        />
      )}
      {converting && (
        <ConvertMemberDialog
          team={data}
          member={converting}
          role={converting.role}
          onClose={() => setConverting(null)}
          onDone={async () => {
            toast(t("teams.members.converted", { name: converting.user.name }), "success");
            setConverting(null);
            await afterMemberChange(converting.user.id);
          }}
        />
      )}
      {deleting && (
        <DeleteTeamDialog
          team={data}
          eventCount={eventsVisible && eventTypes.data ? events.length : null}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            toast(t("teams.delete.done", { name: data.name }), "success");
            void refresh();
            navigate("/app/teams");
          }}
        />
      )}
    </>
  );
}
