import type { AdminUser, AdminUserUpdate } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { plural, useT } from "../../i18n";
import { useMe, useSession } from "../../session";
import { useDebounced } from "../bookings/useDebounced";
import type { IconName } from "../icons";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  ErrorNote,
  errorMessage,
  InspectorLayout,
  RefetchLine,
  SearchInput,
  Segmented,
  Skeleton,
  StatusDot,
  useConfirm,
  useLoad,
  useToast,
} from "../ui";
import { matches } from "./shared";
import { UserInspector } from "./UserInspector";

/** The server returns at most this many users per request. */
const LIMIT = 500;

type BusyKind = "admin" | "disabled" | "remove";

type Filter = "all" | "active" | "pending" | "disabled" | "admins" | "no2fa";
const FILTERS: Filter[] = ["all", "active", "pending", "disabled", "admins", "no2fa"];
/** Shown only while they match someone (or are selected). */
const OPTIONAL: Filter[] = ["pending", "no2fa"];

function isFilter(v: string | null): v is Filter {
  return FILTERS.includes(v as Filter);
}

function keep(u: AdminUser, f: Filter): boolean {
  switch (f) {
    case "active":
      return !u.disabled && !u.pending;
    case "pending":
      return u.pending && !u.disabled;
    case "disabled":
      return u.disabled;
    case "admins":
      return u.isAdmin;
    case "no2fa":
      return u.authMethod === "email" && !u.twoFactor && !u.disabled;
    default:
      return true;
  }
}

/**
 * The people directory: dense table with search and filters, and a docked
 * inspector (`?user=<id>`) pinned to the sheet edge. Used by Organisation ›
 * Members under its own head and tabs; `?filter=` picks a filter.
 */
export function UsersTab() {
  const t = useT();
  const me = useMe();
  const { config } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const rawFilter = params.get("filter");
  const filter: Filter = isFilter(rawFilter) ? rawFilter : "all";
  const openId = params.get("user");
  const users = useLoad(() => api.adminUsers());

  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 250);
  const base = users.data;
  // The full list is loaded once; past the server limit, search goes to the server.
  const capped = (base?.length ?? 0) >= LIMIT;
  const remote = useLoad(
    () => (capped && q ? api.adminUsers(q) : Promise.resolve(undefined)),
    [capped, q],
  );
  // Which account is being updated, and which of its two actions is running.
  const [busy, setBusy] = useState<{ id: string; kind: BusyKind } | null>(null);
  // Learnt from the server: admin rights of SSO accounts follow the identity provider.
  const [adminFromIdp, setAdminFromIdp] = useState(false);

  const searched = capped && q ? remote.data : base?.filter((u) => matches(q, u.name, u.email));
  const rows = useMemo(() => searched?.filter((u) => keep(u, filter)), [searched, filter]);
  const counts = useMemo(() => {
    const c = Object.fromEntries(FILTERS.map((f) => [f, 0])) as Record<Filter, number>;
    for (const u of searched ?? []) for (const f of FILTERS) if (keep(u, f)) c[f] += 1;
    return c;
  }, [searched]);

  const index = rows?.findIndex((u) => u.id === openId) ?? -1;
  const selected =
    (index >= 0 ? rows?.[index] : undefined) ??
    base?.find((u) => u.id === openId) ??
    remote.data?.find((u) => u.id === openId);

  function setParam(key: string, value: string | null) {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p, { replace: true });
  }
  const select = (id: string | null) => setParam("user", id);

  // Keep the open row in view when stepping with previous and next.
  const tableRef = useRef<HTMLTableElement>(null);
  useEffect(() => {
    if (!openId) return;
    tableRef.current
      ?.querySelector(`[data-user="${CSS.escape(openId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [openId]);

  const provider = config?.providerName ?? null;
  const joinedFmt = (iso: string) =>
    DateTime.fromISO(iso, { zone: me.timezone }).toFormat("d LLL yyyy");

  function replace(next: AdminUser) {
    const swap = (list: AdminUser[] | undefined) => list?.map((r) => (r.id === next.id ? next : r));
    users.setData(swap);
    remote.setData(swap);
  }

  async function update(user: AdminUser, body: AdminUserUpdate, success: string) {
    setBusy({ id: user.id, kind: "isAdmin" in body ? "admin" : "disabled" });
    try {
      replace(await api.updateAdminUser(user.id, body));
      toast(success, "success");
    } catch (err) {
      if (err instanceof ApiError && err.code === "admin_from_idp") {
        setAdminFromIdp(true);
        toast(t("admin.users.adminFromIdp"), "danger");
      } else toast(errorMessage(err), "danger");
    } finally {
      setBusy(null);
    }
  }

  async function remove(user: AdminUser) {
    const name = user.name || user.email;
    const ok = await confirm({
      title: t("admin.users.removeTitle", { name }),
      message: <PersonSummary user={user} />,
      consequences: [
        { icon: "logout", text: t("admin.users.removeAccess") },
        { icon: "calendar", text: t("admin.users.removeHistory") },
        { icon: "users", text: t("admin.users.removeTeams") },
        { icon: "alert", text: t("admin.users.removeEvents") },
        { icon: "mail", text: t("admin.users.removeRejoin") },
      ],
      confirmLabel: t("admin.users.removeConfirm"),
    });
    if (!ok) return;
    setBusy({ id: user.id, kind: "remove" });
    try {
      await api.removeAdminUser(user.id);
      const drop = (list: AdminUser[] | undefined) => list?.filter((r) => r.id !== user.id);
      users.setData(drop);
      remote.setData(drop);
      if (openId === user.id) select(null);
      toast(t("admin.users.toast.removed", { name }), "success");
    } catch (err) {
      toast(
        err instanceof ApiError && err.code === "self_lockout"
          ? t("admin.users.cannotRemoveSelf")
          : errorMessage(err),
        "danger",
      );
    } finally {
      setBusy(null);
    }
  }

  async function setDisabled(user: AdminUser, disabled: boolean) {
    const name = user.name || user.email;
    if (disabled) {
      const consequences = [
        { icon: "logout" as IconName, text: t("admin.users.disableSignedOut") },
        { icon: "lock" as const, text: t("admin.users.disableNoSignIn") },
        { icon: "calendar" as const, text: t("admin.users.disableBookings") },
      ];
      if (user.authMethod === "sso")
        consequences.push({ icon: "refresh" as const, text: t("admin.users.disableScim") });
      const ok = await confirm({
        title: t("admin.users.disableTitle", { name }),
        message: <PersonSummary user={user} />,
        consequences,
        confirmLabel: t("admin.user.disable"),
      });
      if (!ok) return;
    }
    await update(
      user,
      { disabled },
      disabled
        ? t("admin.users.toast.disabled", { name })
        : t("admin.users.toast.enabled", { name }),
    );
  }

  async function setAdmin(user: AdminUser, isAdmin: boolean) {
    const name = user.name || user.email;
    const ok = await confirm({
      title: isAdmin
        ? t("admin.users.makeAdminTitle", { name })
        : t("admin.users.removeAdminTitle", { name }),
      message: <PersonSummary user={user} />,
      consequences: [
        {
          icon: "shield",
          text: isAdmin ? t("admin.users.makeAdminMessage") : t("admin.users.removeAdminMessage"),
        },
      ],
      confirmLabel: isAdmin ? t("admin.user.makeAdmin") : t("admin.user.removeAdmin"),
      danger: false,
    });
    if (!ok) return;
    await update(
      user,
      { isAdmin },
      isAdmin
        ? t("admin.users.toast.madeAdmin", { name })
        : t("admin.users.toast.removedAdmin", { name }),
    );
  }

  const twoFactor = (u: AdminUser) =>
    u.authMethod === "sso" ? (
      <span title={t("admin.users.twoFactorIdpHint")}>
        <StatusDot>
          {provider
            ? t("admin.users.twoFactor.idp", { provider })
            : t("admin.users.twoFactor.idpPlain")}
        </StatusDot>
      </span>
    ) : u.twoFactor ? (
      <span title={t("admin.users.twoFactorOnHint")}>
        <StatusDot tone="success">{t("admin.users.twoFactor.on")}</StatusDot>
      </span>
    ) : (
      <span title={t("admin.users.twoFactorOffHint")}>
        <StatusDot tone="warning">{t("admin.users.twoFactor.off")}</StatusDot>
      </span>
    );

  const status = (u: AdminUser) =>
    u.disabled ? (
      <StatusDot>{t("admin.users.status.disabled")}</StatusDot>
    ) : u.pending ? (
      <Badge tone="warning" dot title={t("admin.users.pendingHint")}>
        {t("admin.users.status.pending")}
      </Badge>
    ) : (
      <StatusDot tone="success">{t("admin.users.status.active")}</StatusDot>
    );

  const filterOptions = FILTERS.filter(
    (f) => !OPTIONAL.includes(f) || counts[f] > 0 || f === filter,
  );
  const filtered = Boolean(q) || filter !== "all";
  const loadError = users.error && !base;
  const searchError = capped && q && remote.error && !remote.data;

  const inspector = selected ? (
    <UserInspector
      user={selected}
      self={selected.id === me.id}
      provider={provider}
      busy={busy?.id === selected.id ? busy.kind : null}
      adminFromIdp={adminFromIdp && selected.authMethod === "sso"}
      joined={joinedFmt(selected.createdAt)}
      twoFactor={twoFactor(selected)}
      status={status(selected)}
      position={rows && index >= 0 ? { index: index + 1, total: rows.length } : undefined}
      onPrevious={rows && index > 0 ? () => select(rows[index - 1]?.id ?? null) : undefined}
      onNext={
        rows && index >= 0 && index < rows.length - 1
          ? () => select(rows[index + 1]?.id ?? null)
          : undefined
      }
      onClose={() => select(null)}
      onSetAdmin={(v) => void setAdmin(selected, v)}
      onSetDisabled={(v) => void setDisabled(selected, v)}
      onRemove={() => void remove(selected)}
    />
  ) : null;

  return (
    <InspectorLayout inspector={inspector} onDismiss={() => select(null)} dock="sheet">
      <div className="adm-users-page">
        <div className="adm-toolbar">
          <SearchInput
            className="adm-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("admin.users.searchPlaceholder")}
            aria-label={t("admin.users.search")}
            maxLength={100}
          />
          <Segmented
            className="adm-wide-only"
            value={filter}
            onChange={(f) => setParam("filter", f === "all" ? null : f)}
            label={t("admin.users.filter")}
            options={filterOptions.map((f) => ({
              value: f,
              label: t(`admin.users.filter.${f}`),
              count: searched ? counts[f] : undefined,
            }))}
          />
          <select
            className="adm-select adm-narrow-only"
            value={filter}
            onChange={(e) => setParam("filter", e.target.value === "all" ? null : e.target.value)}
            aria-label={t("admin.users.filter")}
          >
            {filterOptions.map((f) => (
              <option key={f} value={f}>
                {t(`admin.users.filter.${f}`)}
                {searched ? ` (${counts[f]})` : ""}
              </option>
            ))}
          </select>
        </div>

        <RefetchLine active={(users.loading && Boolean(base)) || (remote.loading && capped)} />

        {loadError ? (
          <ErrorNote
            title={t("admin.users.loadError")}
            error={users.error}
            onRetry={() => void users.reload()}
          />
        ) : searchError ? (
          <ErrorNote
            title={t("admin.users.searchError")}
            error={remote.error}
            onRetry={() => void remote.reload()}
          />
        ) : !rows ? (
          <UsersSkeleton />
        ) : rows.length === 0 ? (
          filtered ? (
            <div className="card">
              <Empty
                kind="filtered"
                title={t("admin.users.noMatchTitle")}
                action={
                  <Button
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setParam("filter", null);
                    }}
                  >
                    {t("admin.users.clear")}
                  </Button>
                }
              >
                {q ? t("admin.users.noMatch", { q }) : t("admin.users.noMatchFilter")}
              </Empty>
            </div>
          ) : (
            <div className="card">
              <Empty icon="users" title={t("admin.users.emptyTitle")}>
                {t("admin.users.empty")}
              </Empty>
            </div>
          )
        ) : (
          <div className="card adm-table-card">
            <div className="table-wrap">
              <table ref={tableRef} className="table adm-table adm-users">
                <thead>
                  <tr>
                    <th>{t("admin.users.col.user")}</th>
                    <th className="adm-col-signin">{t("admin.users.col.signIn")}</th>
                    <th className="adm-col-2fa">{t("admin.users.col.twoFactor")}</th>
                    <th className="adm-col-joined">{t("admin.users.col.joined")}</th>
                    <th className="adm-col-status">{t("admin.users.col.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => {
                    const name = u.name || u.email;
                    const isSelected = u.id === selected?.id;
                    return (
                      <tr
                        key={u.id}
                        data-user={u.id}
                        className={[
                          "clickable",
                          isSelected && "selected",
                          u.disabled && "is-disabled",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => select(isSelected ? null : u.id)}
                      >
                        <td>
                          <div className="adm-user">
                            <Avatar name={name} image={u.image} size="md" />
                            <div className="adm-user-text">
                              <span className="adm-user-name">
                                <button
                                  type="button"
                                  className="adm-row-link truncate"
                                  aria-label={t("admin.users.open", { name })}
                                  aria-expanded={isSelected}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    select(isSelected ? null : u.id);
                                  }}
                                >
                                  {name}
                                </button>
                                {u.id === me.id && <Badge outline>{t("admin.users.you")}</Badge>}
                                {u.isAdmin && <Badge>{t("admin.users.adminBadge")}</Badge>}
                              </span>
                              <span className="adm-user-email truncate">{u.email}</span>
                            </div>
                          </div>
                        </td>
                        <td className="adm-col-signin">
                          {u.authMethod === "sso"
                            ? t("admin.users.method.sso")
                            : t("admin.users.method.email")}
                        </td>
                        <td className="adm-col-2fa nowrap">{twoFactor(u)}</td>
                        <td className="adm-col-joined nowrap">{joinedFmt(u.createdAt)}</td>
                        <td className="adm-col-status nowrap">{status(u)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="adm-table-foot">
              <span>
                {filtered && searched
                  ? t("admin.users.countOf", { count: rows.length, total: searched.length })
                  : plural(t, "admin.users.count", rows.length)}
              </span>
              {(capped && !q) || (remote.data?.length ?? 0) >= LIMIT ? (
                <span>{t("admin.users.limit")}</span>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </InspectorLayout>
  );
}

/** Avatar, name and email: names the person in confirmations. */
export function PersonSummary({ user }: { user: AdminUser }) {
  const name = user.name || user.email;
  return (
    <span className="adm-person-summary">
      <Avatar name={name} image={user.image} size="md" />
      <span className="adm-user-text">
        <span className="strong truncate">{name}</span>
        <span className="muted small truncate">{user.email}</span>
      </span>
    </span>
  );
}

function UsersSkeleton() {
  const t = useT();
  return (
    <div className="card adm-table-card" aria-busy="true">
      <div className="table-wrap">
        <table className="table adm-table adm-users">
          <thead>
            <tr>
              <th>{t("admin.users.col.user")}</th>
              <th className="adm-col-signin">{t("admin.users.col.signIn")}</th>
              <th className="adm-col-2fa">{t("admin.users.col.twoFactor")}</th>
              <th className="adm-col-joined">{t("admin.users.col.joined")}</th>
              <th className="adm-col-status">{t("admin.users.col.status")}</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 6 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <tr key={i}>
                <td>
                  <div className="adm-user">
                    <Skeleton width={32} height={32} radius="50%" />
                    <div className="adm-user-text">
                      <Skeleton width={120 + ((i * 37) % 60)} height={14} />
                      <Skeleton width={160} height={12} />
                    </div>
                  </div>
                </td>
                <td className="adm-col-signin">
                  <Skeleton width={40} height={12} />
                </td>
                <td className="adm-col-2fa">
                  <Skeleton width={96} height={12} />
                </td>
                <td className="adm-col-joined">
                  <Skeleton width={72} height={12} />
                </td>
                <td className="adm-col-status">
                  <Skeleton width={56} height={12} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
