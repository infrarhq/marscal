import { createContext, type ReactNode, useContext, useId, useLayoutEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import type { TFunction } from "../i18n";
import { Icon, type IconName } from "./icons";

/**
 * Page chrome: the 56px top bar of the app sheet (breadcrumbs on the left,
 * page actions on the right) and the width of the page area. The Shell owns
 * the slots; pages fill them with <PageChrome>. See docs/design-system.md.
 */

export interface Crumb {
  label: ReactNode;
  /** Link target; omit for the current page (always the last crumb). */
  to?: string;
}

/** Page area width: default caps at 1280, narrow at 880, wide fills, full also drops the padding. */
export type PageWidth = "default" | "narrow" | "wide" | "full";

export interface ChromeApi {
  /** DOM slot for the breadcrumbs (filled through a portal). */
  crumbsEl: HTMLElement | null;
  /** DOM slot for the top bar actions (filled through a portal). */
  actionsEl: HTMLElement | null;
  /** Called by PageChrome when it provides its own crumbs; returns the release function. */
  claimCrumbs: (id: string) => () => void;
  /** Called by PageChrome to set the page width; returns the reset function. */
  claimWidth: (id: string, width: PageWidth) => () => void;
  /** Called by PageChrome to set the browser tab title; returns the release function. */
  claimTitle: (id: string, title: string) => () => void;
  /** Reload the counts shown in the navigation (pending requests). */
  refreshCounts: () => void;
  /** Open the command menu, optionally with a query. */
  openCommandMenu: (query?: string) => void;
}

export const ChromeContext = createContext<ChromeApi | null>(null);

/** A sub page of a section (Settings, Organisation): its tab, crumb and command. */
export interface SectionTab {
  to: string;
  label: string;
  icon: IconName;
  /** Starts a new group in the tab bar. */
  separatorBefore?: boolean;
}

/**
 * Organisation sub pages for instance admins, in tab order: the company and
 * its people first, then access and the instance. Billing exists in cloud mode.
 * Shared by the Organisation tabs, the Shell's breadcrumbs and the command menu.
 */
export function organisationTabs(t: TFunction, cloud: boolean): SectionTab[] {
  return [
    { to: "/app/company", label: t("nav.company"), icon: "globe" },
    { to: "/app/members", label: t("nav.members"), icon: "users" },
    ...(cloud ? [{ to: "/app/billing", label: t("nav.billing"), icon: "layers" as const }] : []),
    {
      to: "/app/authentication",
      label: t("nav.authentication"),
      icon: "fingerprint",
      separatorBefore: true,
    },
    { to: "/app/admin", label: t("nav.advanced"), icon: "shield" },
  ];
}

/** The chrome API for pages inside the app shell; null on public pages. */
export function useChrome(): ChromeApi | null {
  return useContext(ChromeContext);
}

/** Breadcrumb list, used by the Shell for its defaults and by PageChrome. */
export function CrumbList({ items }: { items: Crumb[] }) {
  return (
    <ol className="crumbs">
      {items.map((c, i) => {
        const last = i === items.length - 1;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: crumbs are positional
          <li key={i}>
            {i > 0 && <Icon name="chevronRight" size={14} />}
            {last || !c.to ? (
              <span aria-current={last ? "page" : undefined}>{c.label}</span>
            ) : (
              <Link to={c.to}>{c.label}</Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Declares the breadcrumbs, the top bar actions and the page width for the
 * current page. Render it once near the top of a page component:
 *
 *   <PageChrome
 *     crumbs={[{ label: t("nav.eventTypes"), to: "/app/event-types" }, { label: title }]}
 *     actions={<Button variant="primary" icon="plus">{t("events.new")}</Button>}
 *   />
 *
 * Without `crumbs` the Shell shows the section's default crumbs. `title`
 * (or a string last crumb) also sets the browser tab title.
 */
export function PageChrome({
  crumbs,
  actions,
  width,
  title,
}: {
  crumbs?: Crumb[];
  actions?: ReactNode;
  width?: PageWidth;
  title?: string;
}) {
  const chrome = useChrome();
  const id = useId();
  const hasCrumbs = Boolean(crumbs && crumbs.length > 0);
  const claimCrumbs = chrome?.claimCrumbs;
  const claimWidth = chrome?.claimWidth;
  const claimTitle = chrome?.claimTitle;

  useLayoutEffect(() => {
    if (!hasCrumbs || !claimCrumbs) return;
    return claimCrumbs(id);
  }, [hasCrumbs, claimCrumbs, id]);

  useLayoutEffect(() => {
    if (!width || !claimWidth) return;
    return claimWidth(id, width);
  }, [width, claimWidth, id]);

  const last = crumbs?.[crumbs.length - 1]?.label;
  const docTitle = title ?? (typeof last === "string" ? last : undefined);
  // Inside the Shell the title is a claim, so the section default never
  // overwrites it; elsewhere it is set directly.
  useLayoutEffect(() => {
    if (!docTitle) return;
    if (claimTitle) return claimTitle(id, docTitle);
    const before = document.title;
    document.title = `${docTitle} · Marscal`;
    return () => {
      document.title = before;
    };
  }, [docTitle, claimTitle, id]);

  const crumbsNode = useMemo(
    () => (hasCrumbs && crumbs ? <CrumbList items={crumbs} /> : null),
    [hasCrumbs, crumbs],
  );

  if (!chrome) return null;
  return (
    <>
      {crumbsNode && chrome.crumbsEl && createPortal(crumbsNode, chrome.crumbsEl)}
      {actions && chrome.actionsEl && createPortal(actions, chrome.actionsEl)}
    </>
  );
}
