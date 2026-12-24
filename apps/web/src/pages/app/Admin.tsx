import { useEffect, useRef } from "react";
import { Navigate, useSearchParams } from "react-router";
import { AuditTab } from "../../components/admin/AuditTab";
import { MappingsTab } from "../../components/admin/MappingsTab";
import { SettingsTab } from "../../components/admin/SettingsTab";
import { instanceLabel } from "../../components/admin/shared";
import "../../components/admin/admin.css";
import { api } from "../../api";
import { PageChrome, Segmented, useLoad } from "../../components/ui";
import { useT } from "../../i18n";
import { useMe, useSession } from "../../session";

type AdminTab = "groups" | "audit" | "settings";
const TABS: AdminTab[] = ["settings", "groups", "audit"];

function isTab(v: string | null): v is AdminTab {
  return TABS.includes(v as AdminTab);
}

/**
 * Organisation › Advanced: instance settings, group mappings and the audit
 * log. People live in Members, company sign in in Authentication; the old
 * `?tab=users` and `?tab=authentication` links redirect there.
 */
export function AdminPage() {
  const me = useMe();
  const [params] = useSearchParams();
  const raw = params.get("tab");
  if (!me.isAdmin) return <Navigate to="/app" replace />;
  if (raw === "users") {
    const next = new URLSearchParams(params);
    next.delete("tab");
    const query = next.toString();
    return <Navigate to={`/app/members${query ? `?${query}` : ""}`} replace />;
  }
  if (raw === "authentication") return <Navigate to="/app/authentication" replace />;
  return <Admin />;
}

function Admin() {
  const t = useT();
  const { config } = useSession();
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: AdminTab = isTab(raw) ? raw : "settings";

  // Shared by the views: users feed the audit log names and the 2FA note in
  // settings; mappings give the view count.
  const users = useLoad(() => api.adminUsers());
  const mappings = useLoad(() => api.groupMappings());
  const settings = useLoad(() => api.settings());

  function setTab(next: AdminTab) {
    const p = new URLSearchParams();
    if (next !== "settings") p.set("tab", next);
    setParams(p, { replace: true });
  }

  // On narrow screens the view switch scrolls sideways: keep the current view in sight.
  const subnavRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const group = subnavRef.current?.querySelector<HTMLElement>(".segmented");
    const active = group?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!group || !active || !tab) return;
    const box = group.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.right > box.right) group.scrollLeft += item.right - box.right + 4;
    else if (item.left < box.left) group.scrollLeft -= box.left - item.left + 4;
  }, [tab]);

  const org = settings.data?.organizationName.trim() || instanceLabel(config?.instanceName);
  const tabLabel = t(`admin.tab.${tab}`);

  return (
    <div className="adm-page">
      <PageChrome
        crumbs={[
          { label: t("nav.organisation"), to: "/app/company" },
          { label: t("nav.advanced"), to: "/app/admin" },
          { label: tabLabel },
        ]}
        title={`${tabLabel} · ${t("nav.advanced")}`}
      />
      <div className="adm-subnav" ref={subnavRef}>
        <Segmented
          value={tab}
          onChange={setTab}
          label={t("admin.tabs")}
          options={TABS.map((v) => ({
            value: v,
            label: t(`admin.tab.${v}`),
            count: v === "groups" && mappings.data ? mappings.data.length : undefined,
          }))}
        />
        <p className="muted adm-subnav-lead">{t(`admin.lead.${tab}`, { org })}</p>
      </div>
      {tab === "groups" && <MappingsTab mappings={mappings} />}
      {tab === "audit" && <AuditTab users={users.data} />}
      {tab === "settings" && <SettingsTab settings={settings} users={users.data} />}
    </div>
  );
}
