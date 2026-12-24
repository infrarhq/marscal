import { Outlet } from "react-router";
import { useT } from "../i18n";
import { useMe } from "../session";
import { PageHead, RouteTabs } from "./ui";

/**
 * Settings: personal setup first (Profile, Security), then the developer
 * integrations (Connected apps, Embed, Webhooks, API keys) after a divider. Breadcrumbs
 * (Settings / <tab>) come from the Shell's defaults.
 */
export function SettingsLayout() {
  const t = useT();
  const me = useMe();
  const emailAccount = me.authMethod === "email";
  // Until a second factor exists (when required), only security is reachable.
  const gated = emailAccount && me.security.enrollmentRequired;
  const twoFactorOn = me.security.totp || me.security.passkeys > 0;
  const security = {
    to: "/app/security",
    label: t("nav.security"),
    dot: twoFactorOn ? t("nav.twoFactorOn") : undefined,
  };
  const tabs = gated
    ? [security]
    : [
        { to: "/app/settings", label: t("nav.profile"), end: true },
        ...(emailAccount ? [security] : []),
        { to: "/app/connected-apps", label: t("nav.connectedApps"), separatorBefore: true },
        { to: "/app/embed", label: t("nav.embed") },
        { to: "/app/webhooks", label: t("nav.webhooks") },
        { to: "/app/api-keys", label: t("nav.apiKeys") },
      ];
  return (
    <div>
      <PageHead title={t("nav.settings")} compact />
      <RouteTabs tabs={tabs} label={t("nav.settingsTabs")} />
      <Outlet />
    </div>
  );
}
