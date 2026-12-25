import type { AdminUser } from "@marscal/contracts";
import type { ReactNode } from "react";
import { useT } from "../../i18n";
import { Alert, Avatar, Badge, Button, CopyButton, Inspector, KeyValue, OverflowMenu } from "../ui";

/**
 * Docked details for one account: admin rights and disable in the footer,
 * removal from the organisation in the header menu.
 */
export function UserInspector({
  user,
  self,
  provider,
  busy,
  adminFromIdp,
  joined,
  twoFactor,
  status,
  position,
  onPrevious,
  onNext,
  onClose,
  onSetAdmin,
  onSetDisabled,
  onRemove,
}: {
  user: AdminUser;
  self: boolean;
  provider: string | null;
  /** The action in flight: its button shows the spinner, the others are disabled. */
  busy: "admin" | "disabled" | "remove" | null;
  /** The server told us admin rights of SSO accounts follow the identity provider. */
  adminFromIdp: boolean;
  joined: string;
  twoFactor: ReactNode;
  status: ReactNode;
  position?: { index: number; total: number };
  onPrevious?: () => void;
  onNext?: () => void;
  onClose: () => void;
  onSetAdmin: (isAdmin: boolean) => void;
  onSetDisabled: (disabled: boolean) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const name = user.name || user.email;
  const sso = user.authMethod === "sso";

  const adminReason =
    self && user.isAdmin
      ? t("admin.users.cannotDemoteSelf")
      : adminFromIdp
        ? t("admin.users.adminFromIdp")
        : undefined;
  const disableReason = self ? t("admin.users.cannotDisableSelf") : undefined;
  const removeReason = self ? t("admin.users.cannotRemoveSelf") : undefined;

  return (
    <Inspector
      label={t("admin.user.label", { name })}
      onClose={onClose}
      position={position}
      onPrevious={onPrevious}
      onNext={onNext}
      headerActions={
        <OverflowMenu
          label={t("admin.user.actions", { name })}
          items={[
            {
              label: t("admin.user.remove"),
              icon: "trash",
              danger: true,
              disabled: Boolean(busy) || Boolean(removeReason),
              reason: removeReason,
              onSelect: onRemove,
            },
          ]}
        />
      }
      footer={
        <>
          <span title={adminReason}>
            <Button
              size="sm"
              icon="shield"
              loading={busy === "admin"}
              disabled={Boolean(busy) || Boolean(adminReason)}
              onClick={() => onSetAdmin(!user.isAdmin)}
            >
              {user.isAdmin ? t("admin.user.removeAdmin") : t("admin.user.makeAdmin")}
            </Button>
          </span>
          <span className="foot-end">
            {user.disabled ? (
              <Button
                size="sm"
                loading={busy === "disabled"}
                disabled={Boolean(busy)}
                onClick={() => onSetDisabled(false)}
              >
                {t("admin.user.enable")}
              </Button>
            ) : (
              <span title={disableReason}>
                <Button
                  size="sm"
                  variant="danger"
                  loading={busy === "disabled"}
                  disabled={Boolean(busy) || Boolean(disableReason)}
                  onClick={() => onSetDisabled(true)}
                >
                  {t("admin.user.disable")}
                </Button>
              </span>
            )}
          </span>
        </>
      }
    >
      <div className="adm-insp">
        <div className="adm-insp-person">
          <Avatar name={name} image={user.image} size="lg" />
          <div className="adm-insp-id">
            <h2 className="adm-insp-name">{name}</h2>
            <span className="adm-insp-email">
              <span className="truncate">{user.email}</span>
              <CopyButton
                text={user.email}
                iconOnly
                variant="ghost"
                label={t("admin.user.copyEmail")}
              />
            </span>
            <span className="mono muted truncate">@{user.username}</span>
            <span className="adm-insp-status">
              {status}
              {self && <Badge outline>{t("admin.users.you")}</Badge>}
              {user.isAdmin && <Badge>{t("admin.users.adminBadge")}</Badge>}
            </span>
          </div>
        </div>

        {user.disabled ? (
          <Alert tone="neutral" title={t("admin.user.disabledTitle")}>
            {t("admin.user.disabled")}
          </Alert>
        ) : user.pending ? (
          <Alert tone="warning" title={t("admin.user.pendingTitle")}>
            {t("admin.user.pending")}
          </Alert>
        ) : null}
        {sso && (
          <Alert
            tone="neutral"
            title={
              provider
                ? t("admin.user.managedTitle", { provider })
                : t("admin.user.managedTitlePlain")
            }
          >
            {t("admin.user.managed")}
          </Alert>
        )}
        {self ? (
          <p className="muted small">{t("admin.user.selfNote")}</p>
        ) : adminFromIdp ? (
          <p className="muted small">{t("admin.users.adminFromIdp")}</p>
        ) : null}

        <section className="adm-insp-section">
          <h3 className="overline">{t("admin.user.signIn")}</h3>
          <KeyValue
            items={[
              {
                label: t("admin.user.method"),
                value: sso
                  ? provider
                    ? t("admin.users.methodLong.sso", { provider })
                    : t("admin.users.methodLong.ssoPlain")
                  : t("admin.users.methodLong.email"),
              },
              { label: t("admin.user.twoFactor"), value: twoFactor },
              {
                label: t("admin.user.role"),
                value: user.isAdmin ? t("admin.user.role.admin") : t("admin.user.role.member"),
              },
              { label: t("admin.user.joined"), value: joined },
            ]}
          />
        </section>

        <section className="adm-insp-section">
          <h3 className="overline">
            {t("admin.user.groups")}
            {user.idpGroups.length > 0 && (
              <span className="adm-overline-count">{user.idpGroups.length}</span>
            )}
          </h3>
          {user.idpGroups.length === 0 ? (
            <p className="muted small">{t("admin.user.noGroups")}</p>
          ) : (
            <ul className="adm-chips">
              {user.idpGroups.map((g) => (
                <li key={g} className="adm-chip" title={g}>
                  {g}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Inspector>
  );
}
