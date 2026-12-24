import type { Invitation, InvitationsOverview, Team } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { UsersTab } from "../../components/admin/UsersTab";
import "../../components/admin/admin.css";
import { Icon } from "../../components/icons";
import {
  Alert,
  Button,
  buttonClass,
  Dialog,
  Empty,
  ErrorNote,
  errorMessage,
  Field,
  Input,
  RefetchLine,
  Segmented,
  Skeleton,
  StatusDot,
  type Tone,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { type TFunction, useT } from "../../i18n";
import { useMe } from "../../session";
import "../../components/organisation.css";

type View = "members" | "invitations";
type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";

const STATUS_TONE: Record<InvitationStatus, Tone> = {
  pending: "warning",
  accepted: "success",
  revoked: "neutral",
  expired: "neutral",
};

function statusOf(invitation: Invitation): InvitationStatus {
  if (invitation.acceptedAt) return "accepted";
  if (invitation.revokedAt) return "revoked";
  return Date.parse(invitation.expiresAt) <= Date.now() ? "expired" : "pending";
}

/** Known invitation errors get their own sentence; the rest show the server message. */
function inviteError(t: TFunction, error: unknown): string {
  if (
    error instanceof ApiError &&
    ["already_member", "invite_recent", "email_domain_not_allowed", "member_limit"].includes(
      error.code,
    )
  )
    return t(`members.error.${error.code}`);
  return errorMessage(error) || t("members.failed");
}

/**
 * Organisation › Members: the people directory (with its docked inspector)
 * and the invitations. In cloud mode every member is bookable and billed.
 */
export function MembersPage() {
  const me = useMe();
  return me.isAdmin ? <Members /> : <Navigate to="/app/settings" replace />;
}

function Members() {
  const me = useMe();
  const t = useT();
  const confirm = useConfirm();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const cloud = me.deployment === "cloud";
  const raw = params.get("tab");
  const view: View = raw === "invitations" ? "invitations" : "members";
  const [inviteOpen, setInviteOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = useLoad(async () => {
    const [overview, teams] = await Promise.all([api.invitations(), api.teams()]);
    return { overview, teams };
  });
  const overview = load.data?.overview;
  const pending = overview?.invitations.filter((i) => statusOf(i) === "pending").length;

  function setView(next: View) {
    setParams(next === "members" ? {} : { tab: next });
  }

  async function refreshInvitations() {
    const next = await api.invitations();
    load.setData((current) => current && { ...current, overview: next });
  }

  async function resend(invitation: Invitation) {
    setBusyId(invitation.id);
    try {
      await api.inviteMember({
        email: invitation.email,
        ...(invitation.teamId ? { teamId: invitation.teamId } : {}),
      });
      await refreshInvitations();
      toast(t("members.sent", { email: invitation.email }), "success");
    } catch (err) {
      toast(inviteError(t, err), "danger");
    } finally {
      setBusyId(null);
    }
  }

  async function revoke(invitation: Invitation) {
    if (
      !(await confirm({
        title: t("members.revokeTitle", { email: invitation.email }),
        consequences: [
          { icon: "link", text: t("members.revokeLink") },
          { icon: "mail", text: t("members.revokeAgain") },
        ],
        confirmLabel: t("members.revoke"),
      }))
    )
      return;
    setBusyId(invitation.id);
    try {
      await api.revokeInvitation(invitation.id);
      await refreshInvitations();
      toast(t("members.revoked", { email: invitation.email }), "success");
    } catch (err) {
      toast(errorMessage(err) || t("members.failed"), "danger");
    } finally {
      setBusyId(null);
    }
  }

  const inviteButton = (
    <Button variant="primary" icon="plus" onClick={() => setInviteOpen(true)}>
      {t("members.invite")}
    </Button>
  );

  return (
    <div className="org-members">
      <div className="org-subnav">
        <div className="org-subnav-views">
          <Segmented
            value={view}
            onChange={setView}
            label={t("members.views")}
            options={[
              { value: "members", label: t("members.directory") },
              {
                value: "invitations",
                label: t("members.invitations"),
                count: pending || undefined,
              },
            ]}
          />
        </div>
        {inviteButton}
      </div>
      <p className="muted org-subnav-lead">{t("members.subtitle")}</p>

      {view === "members" && <UsersTab />}
      {view === "invitations" && (
        <InvitationsList
          load={load}
          busyId={busyId}
          onInvite={() => setInviteOpen(true)}
          onResend={(i) => void resend(i)}
          onRevoke={(i) => void revoke(i)}
          cloud={cloud}
        />
      )}

      {inviteOpen && (
        <InviteDialog
          overview={overview}
          teams={load.data?.teams ?? []}
          loading={!load.data && !load.error}
          initialTeam={params.get("team") ?? ""}
          cloud={cloud}
          onClose={() => setInviteOpen(false)}
          onSent={async (email) => {
            setInviteOpen(false);
            setParams({ tab: "invitations" });
            toast(t("members.sent", { email }), "success");
            try {
              await refreshInvitations();
            } catch {
              void load.reload();
            }
          }}
        />
      )}
    </div>
  );
}

function InvitationsList({
  load,
  busyId,
  onInvite,
  onResend,
  onRevoke,
  cloud,
}: {
  load: {
    data?: { overview: InvitationsOverview; teams: Team[] };
    error: unknown;
    loading: boolean;
    reload: () => Promise<void>;
  };
  busyId: string | null;
  onInvite: () => void;
  onResend: (invitation: Invitation) => void;
  onRevoke: (invitation: Invitation) => void;
  cloud: boolean;
}) {
  const t = useT();
  const me = useMe();
  const data = load.data?.overview;
  const date = (iso: string) => DateTime.fromISO(iso, { zone: me.timezone }).toFormat("d LLL yyyy");

  if (load.error && !data)
    return (
      <ErrorNote
        title={t("members.loadError")}
        error={load.error}
        onRetry={() => void load.reload()}
      />
    );
  if (!data)
    return (
      <div className="card org-invites" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="org-invite-row">
            <Skeleton height={32} width={32} radius={8} />
            <div className="org-invite-body">
              <Skeleton height={14} width={`${46 - i * 8}%`} />
              <Skeleton height={12} width="30%" />
            </div>
          </div>
        ))}
      </div>
    );

  const unavailable = !data.available && (
    <Alert
      tone="info"
      title={t("members.unavailableTitle")}
      action={
        cloud ? (
          <Link className={buttonClass({ size: "sm" })} to="/app/billing">
            {t("members.openBilling")}
          </Link>
        ) : undefined
      }
    >
      {t("members.teamRequired")}
    </Alert>
  );

  return (
    <div className="org-invites-view">
      <RefetchLine active={load.loading} />
      {unavailable}
      {data.invitations.length === 0 ? (
        <div className="card">
          <Empty
            icon="mail"
            title={t("members.emptyTitle")}
            action={
              data.available ? (
                <Button icon="plus" onClick={onInvite}>
                  {t("members.invite")}
                </Button>
              ) : undefined
            }
          >
            {t("members.emptyBody")}
          </Empty>
        </div>
      ) : (
        <ul className="card org-invites" aria-label={t("members.invitations")}>
          {data.invitations.map((invitation) => {
            const status = statusOf(invitation);
            const busy = busyId === invitation.id;
            return (
              <li
                key={invitation.id}
                className={`org-invite-row${status !== "pending" ? " past" : ""}`}
              >
                <span className="icon-tile">
                  <Icon name="mail" size={16} />
                </span>
                <span className="org-invite-body">
                  <span className="org-invite-email">{invitation.email}</span>
                  <span className="org-invite-meta">
                    {invitation.teamName ?? t("members.noTeamMeta")}
                    {status === "pending" && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {t("members.expires", { date: date(invitation.expiresAt) })}
                      </>
                    )}
                  </span>
                </span>
                <span className="org-invite-status">
                  <StatusDot tone={STATUS_TONE[status]}>{t(`members.status.${status}`)}</StatusDot>
                </span>
                <span className="org-invite-actions">
                  {status !== "accepted" && data.available && (
                    <Button
                      size="sm"
                      icon="send"
                      loading={busy}
                      disabled={busyId !== null}
                      onClick={() => onResend(invitation)}
                    >
                      {t("members.resend")}
                    </Button>
                  )}
                  {status === "pending" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId !== null}
                      aria-label={t("members.revokeTitle", { email: invitation.email })}
                      onClick={() => onRevoke(invitation)}
                    >
                      {t("members.revokeShort")}
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function InviteDialog({
  overview,
  teams,
  loading,
  initialTeam,
  cloud,
  onClose,
  onSent,
}: {
  overview?: InvitationsOverview;
  teams: Team[];
  loading: boolean;
  initialTeam: string;
  cloud: boolean;
  onClose: () => void;
  onSent: (email: string) => Promise<void>;
}) {
  const t = useT();
  const [email, setEmail] = useState("");
  const [teamId, setTeamId] = useState(initialTeam);
  // A team from the link counts only once it is one of the loaded teams.
  const team = teams.some((item) => item.id === teamId) ? teamId : "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (!address || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.inviteMember({ email: address, ...(team ? { teamId: team } : {}) });
      await onSent(address);
    } catch (err) {
      setError(inviteError(t, err));
      setBusy(false);
    }
  }

  const available = overview?.available;
  return (
    <Dialog
      title={t("members.invite")}
      description={t("members.explanation")}
      onClose={onClose}
      busy={busy}
      icon="mail"
      footer={
        available ? (
          <>
            <Button onClick={onClose} disabled={busy}>
              {t("action.cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="invite-member"
              icon="send"
              loading={busy}
              disabled={!email.trim()}
            >
              {t("members.send")}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>{t("action.close")}</Button>
        )
      }
    >
      {loading ? (
        <div className="stack-sm" aria-busy="true">
          <Skeleton height={36} radius={8} />
          <Skeleton height={36} radius={8} />
        </div>
      ) : !overview ? (
        <ErrorNote error={t("members.loadError")} />
      ) : available ? (
        <form id="invite-member" className="stack" onSubmit={submit} noValidate>
          {error && <ErrorNote error={error} />}
          <Field label={t("members.email")}>
            <Input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              data-autofocus
            />
          </Field>
          <Field label={t("members.team")} hint={t("members.teamHint")}>
            <select value={team} onChange={(e) => setTeamId(e.target.value)} disabled={busy}>
              <option value="">{t("members.noTeam")}</option>
              {teams.map((team) => (
                <option value={team.id} key={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </Field>
          {cloud && <Alert tone="info">{t("members.seatNotice")}</Alert>}
          <p className="hint org-invite-note">
            <Icon name="info" size={14} />
            <span>{t(overview.emailLogin ? "members.signinEmail" : "members.signinSso")}</span>
          </p>
        </form>
      ) : (
        <Alert
          tone="info"
          title={t("members.unavailableTitle")}
          action={
            cloud ? (
              <Link className={buttonClass({ size: "sm" })} to="/app/billing" onClick={onClose}>
                {t("members.openBilling")}
              </Link>
            ) : undefined
          }
        >
          {t("members.teamRequired")}
        </Alert>
      )}
    </Dialog>
  );
}
