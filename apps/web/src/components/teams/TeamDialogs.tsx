import type { Team, TeamMember, TeamRole, UserSummary } from "@marscal/contracts";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  ConsequenceList,
  Dialog,
  Field,
  Input,
  Skeleton,
  useAction,
  useToast,
} from "../ui";
import {
  displayUrl,
  onListKeys,
  RoleBadge,
  RolePicker,
  SourceLabel,
  teamPublicUrl,
} from "./TeamParts";
import { apiErrorText } from "./util";

const MEMBER_ERRORS = { idp_managed: "teams.members.idpManagedError" };

// ── Add people ──────────────────────────────────────────────────────────────

/**
 * Find people on the instance and add them with the chosen role, several in
 * a row: the query stays, added rows show a check.
 */
export function AddPeopleDialog({
  team,
  existing,
  canAppointOwner,
  onAdded,
  onClose,
}: {
  team: Team;
  existing: Set<string>;
  canAppointOwner: boolean;
  onAdded: (user: UserSummary) => Promise<void> | void;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [role, setRole] = useState<TeamRole>("member");
  const [results, setResults] = useState<UserSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<unknown>();
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<Map<string, TeamRole>>(new Map());
  const [rowError, setRowError] = useState<{ id: string; error: unknown } | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults(null);
      setSearching(false);
      setSearchError(undefined);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const handle = setTimeout(() => {
      api.users(term).then(
        (users) => {
          if (cancelled) return;
          setResults(users);
          setSearchError(undefined);
          setSearching(false);
          setActive(0);
        },
        (err) => {
          if (cancelled) return;
          setResults([]);
          setSearchError(err);
          setSearching(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [q]);

  const add = async (user: UserSummary) => {
    if (adding || existing.has(user.id) || added.has(user.id)) return;
    setAdding(user.id);
    setRowError(null);
    try {
      await api.setMember(team.id, user.id, role);
      setAdded((m) => new Map(m).set(user.id, role));
      toast(t("teams.members.added", { name: user.name }));
      await onAdded(user);
    } catch (error) {
      setRowError({ id: user.id, error });
    } finally {
      setAdding(null);
    }
  };

  const list = results ?? [];
  const roleName = t(`role.${role}`);

  return (
    <Dialog
      title={t("teams.add.title", { team: team.name })}
      onClose={onClose}
      busy={adding !== null}
      size="md"
      footerStart={
        added.size > 0 ? (
          <span className="small text-2" aria-live="polite">
            {plural(t, "teams.add.count", added.size)}
          </span>
        ) : undefined
      }
      footer={
        <Button variant="primary" onClick={onClose} disabled={adding !== null}>
          {t("action.done")}
        </Button>
      }
    >
      <div className="add-people">
        <div className="add-people-search">
          <Input
            icon="search"
            type="search"
            value={q}
            autoFocus
            data-autofocus
            placeholder={t("teams.members.searchPlaceholder")}
            aria-label={t("teams.members.search")}
            aria-controls="add-people-results"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (list.length === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, list.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const user = list[active];
                if (user) void add(user);
              }
            }}
          />
          <RolePicker
            value={role}
            onChange={setRole}
            canAppointOwner={canAppointOwner}
            label={t("teams.members.roleForNew")}
            prefix={t("teams.add.as")}
            size="md"
          />
        </div>

        <div className="add-people-results" aria-live="polite">
          {!q.trim() ? (
            <p className="muted small add-people-hint">{t("teams.add.idle")}</p>
          ) : searching && !results ? (
            <div className="stack-sm" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="add-row skeleton-row">
                  <Skeleton width={32} height={32} radius="50%" />
                  <div className="grow stack-sm">
                    <Skeleton height={14} width="40%" />
                    <Skeleton height={12} width="55%" />
                  </div>
                </div>
              ))}
            </div>
          ) : searchError ? (
            <Alert tone="danger">{apiErrorText(t, searchError)}</Alert>
          ) : list.length === 0 ? (
            <div className="add-people-hint">
              <p className="small">{t("teams.members.noResults", { q: q.trim() })}</p>
              <p className="muted small">{t("teams.add.noResultsHint")}</p>
            </div>
          ) : (
            <ul
              id="add-people-results"
              ref={listRef}
              className="add-list"
              onKeyDown={(e) => onListKeys(e, "button.add-btn:not(:disabled)")}
            >
              {list.map((u, i) => {
                const addedRole = added.get(u.id);
                const member = existing.has(u.id) && !addedRole;
                const failed = rowError?.id === u.id ? rowError.error : undefined;
                return (
                  <li
                    key={u.id}
                    className={`add-row${i === active ? " active" : ""}`}
                    onMouseEnter={() => setActive(i)}
                  >
                    <div className="add-row-main">
                      <Avatar name={u.name} image={u.image} />
                      <div className="grow">
                        <div className="strong truncate">{u.name}</div>
                        <div className="muted small truncate">{u.email}</div>
                      </div>
                      {addedRole ? (
                        <span className="added">
                          <Icon name="check" size={14} />
                          {t("teams.add.added")}
                        </span>
                      ) : member ? (
                        <span className="muted small nowrap">
                          {t("teams.members.alreadyMember")}
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          className="add-btn"
                          icon="plus"
                          loading={adding === u.id}
                          disabled={adding !== null && adding !== u.id}
                          onClick={() => void add(u)}
                        >
                          {t("teams.add.addAs", { role: roleName })}
                        </Button>
                      )}
                    </div>
                    {failed ? (
                      <p className="field-error add-row-error" role="alert">
                        <Icon name="alertCircle" size={14} />
                        <span>{apiErrorText(t, failed, MEMBER_ERRORS)}</span>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// ── Remove a member or leave ────────────────────────────────────────────────

/** Remove someone, or leave the team yourself. Stays open on failure. */
export function RemoveMemberDialog({
  team,
  member,
  isMe,
  isAdmin = false,
  onRemoved,
  onClose,
}: {
  team: Team;
  member: TeamMember;
  isMe: boolean;
  /** Instance admins keep access after leaving, so the consequence differs. */
  isAdmin?: boolean;
  onRemoved: () => Promise<void> | void;
  onClose: () => void;
}) {
  const t = useT();
  const { busy, error, run } = useAction();
  const confirm = async () => {
    const ok = await run(async () => {
      await api.removeMember(team.id, member.user.id);
      return true;
    });
    if (ok) await onRemoved();
  };
  return (
    <Dialog
      size="sm"
      tone="danger"
      title={
        isMe
          ? t("teams.leave.title", { team: team.name })
          : t("teams.members.removeTitle", { name: member.user.name })
      }
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            {isMe ? t("teams.leave.confirm") : t("teams.members.removeConfirm")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="person-block">
          <Avatar name={member.user.name} image={member.user.image} size="lg" />
          <div className="grow">
            <div className="row-nowrap" style={{ gap: 6 }}>
              <span className="strong truncate">{member.user.name}</span>
              {isMe && (
                <Badge tone="warning" dot>
                  {t("teams.leave.thisIsYou")}
                </Badge>
              )}
            </div>
            <div className="muted small truncate">{member.user.email}</div>
          </div>
          <RoleBadge role={member.role} />
        </div>
        <ConsequenceList
          items={[
            {
              icon: "calendar",
              text: isMe ? t("teams.leave.hosting") : t("teams.members.removeMessage"),
            },
            ...(isMe
              ? [
                  isAdmin
                    ? { icon: "shield" as const, text: t("teams.members.removeSelfAdmin") }
                    : { icon: "lock" as const, text: t("teams.members.removeSelf") },
                ]
              : []),
          ]}
        />
        {error ? <Alert tone="danger">{apiErrorText(t, error, MEMBER_ERRORS)}</Alert> : null}
      </div>
    </Dialog>
  );
}

// ── Make a synced membership manual ─────────────────────────────────────────

/**
 * Setting a role by hand turns an identity provider membership into a manual
 * one. `role` is the role to set (the current one to only convert).
 */
export function ConvertMemberDialog({
  team,
  member,
  role,
  onDone,
  onClose,
}: {
  team: Team;
  member: TeamMember;
  role: TeamRole;
  onDone: () => Promise<void> | void;
  onClose: () => void;
}) {
  const t = useT();
  const { busy, error, run } = useAction();
  const confirm = async () => {
    const ok = await run(async () => {
      await api.setMember(team.id, member.user.id, role);
      return true;
    });
    if (ok) await onDone();
  };
  return (
    <Dialog
      size="sm"
      title={t("teams.members.convertTitle")}
      description={t("teams.members.convertMessage", { name: member.user.name })}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void confirm()}>
            {role === member.role
              ? t("teams.members.manageManually")
              : t("teams.members.convertConfirm")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="convert-line" role="img" aria-label={t("teams.members.convertAria")}>
          <SourceLabel source={member.source} />
          <Icon name="arrowRight" size={14} />
          <span className="strong">{t("teams.source.manualLong")}</span>
          {role !== member.role && (
            <span className="muted small">
              {t(`role.${member.role}`)} <Icon name="arrowRight" size={12} /> {t(`role.${role}`)}
            </span>
          )}
        </div>
        {error ? <Alert tone="danger">{apiErrorText(t, error, MEMBER_ERRORS)}</Alert> : null}
      </div>
    </Dialog>
  );
}

// ── Delete the team ─────────────────────────────────────────────────────────

/** The most destructive action in the area: lists what goes and asks to type the address. */
export function DeleteTeamDialog({
  team,
  eventCount,
  onDeleted,
  onClose,
}: {
  team: Team;
  /** Team event types, or null when unknown. */
  eventCount: number | null;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const me = useMe();
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  const matches = typed.trim() === team.slug;
  const confirm = async () => {
    if (!matches) return;
    const ok = await run(async () => {
      await api.deleteTeam(team.id);
      return true;
    });
    if (ok) onDeleted();
  };
  return (
    <Dialog
      size="md"
      tone="danger"
      icon="trash"
      title={t("teams.delete.confirmTitle", { name: team.name })}
      description={t("teams.delete.confirmMessage")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="destructive"
            type="submit"
            form="delete-team"
            loading={busy}
            disabled={!matches}
          >
            {t("teams.delete.button")}
          </Button>
        </>
      }
    >
      <form
        id="delete-team"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <ConsequenceList
          items={[
            {
              icon: "calendar",
              text:
                eventCount === null
                  ? t("teams.delete.eventsUnknown")
                  : plural(t, "teams.delete.events", eventCount),
            },
            {
              icon: "link",
              text: t("teams.delete.links", {
                url: displayUrl(teamPublicUrl(me.organisationSlug, team.slug)),
              }),
            },
            { icon: "zap", text: t("teams.delete.automations") },
            { icon: "users", text: plural(t, "teams.delete.members", team.memberCount) },
          ]}
        />
        <Field label={t("teams.delete.typeToConfirm", { slug: team.slug })}>
          <Input
            value={typed}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="mono"
            data-autofocus
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
        {error ? <Alert tone="danger">{apiErrorText(t, error)}</Alert> : null}
      </form>
    </Dialog>
  );
}
