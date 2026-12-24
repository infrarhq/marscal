import { Navigate, Outlet } from "react-router";
import { useT } from "../i18n";
import { useMe } from "../session";
import { organisationTabs } from "./chrome";
import { PageHead, RouteTabs } from "./ui";
import "./organisation.css";

/**
 * Organisation (instance admins): the company and its people first (Company
 * profile, Members, Billing in cloud mode), then access and the instance
 * (Authentication, Advanced) after a divider. Like Settings: the page head
 * and underline tabs, breadcrumbs (Organisation / <tab>) from the Shell's
 * defaults, and pages render only their content under the tabs. A tab with a
 * triage inspector uses <InspectorLayout dock="sheet">, pinned beside the
 * head and tabs.
 */
export function OrganisationLayout() {
  const t = useT();
  const me = useMe();
  if (!me.isAdmin) return <Navigate to="/app" replace />;
  const tabs = organisationTabs(t, me.deployment === "cloud").map(
    ({ to, label, separatorBefore }) => ({ to, label, separatorBefore }),
  );
  return (
    <div>
      <PageHead title={t("nav.organisation")} compact />
      <RouteTabs tabs={tabs} label={t("nav.organisationTabs")} />
      <Outlet />
    </div>
  );
}
