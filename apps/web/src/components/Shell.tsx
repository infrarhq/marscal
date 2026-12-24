import { publicPath } from "@marscal/contracts";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { api } from "../api";
import { plural, useT } from "../i18n";
import { type Theme, useMe, useSession, useTheme } from "../session";
import { CloudLegalLinks } from "./CloudLegalLinks";
import { CommandMenu, type CommandPage } from "./CommandMenu";
import {
  type ChromeApi,
  ChromeContext,
  type Crumb,
  CrumbList,
  organisationTabs,
  type PageWidth,
} from "./chrome";
import { Icon, type IconName } from "./icons";
import {
  Avatar,
  IconButton,
  Kbd,
  Menu,
  Popover,
  Segmented,
  useCopy,
  useFocusTrap,
  useOverlayLayer,
  useShortcut,
  Wordmark,
} from "./ui";

const SECURITY_PATH = "/app/security";
const SETTINGS_PATHS = [
  "/app/settings",
  SECURITY_PATH,
  "/app/connected-apps",
  "/app/embed",
  "/app/webhooks",
  "/app/api-keys",
];
/** Organisation pages (instance admins); /app/plan redirects to billing. */
const ORGANISATION_PATHS = [
  "/app/company",
  "/app/members",
  "/app/billing",
  "/app/plan",
  "/app/authentication",
  "/app/admin",
];
/** Refresh the pending count at most this often when navigating. */
const COUNT_TTL = 30_000;

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Match the path exactly (the home page at /app). */
  end?: boolean;
  /** Other paths that belong to this item (pages grouped under it). */
  also?: string[];
  count?: number;
  countLabel?: string;
}

function isActive(item: NavItem, pathname: string): boolean {
  if (item.end) return pathname === item.to;
  return (
    pathname === item.to ||
    pathname.startsWith(`${item.to}/`) ||
    Boolean(item.also?.some((p) => pathname === p || pathname.startsWith(`${p}/`)))
  );
}

function NavItems({
  items,
  locked,
  lockedReason,
}: {
  items: NavItem[];
  locked?: boolean;
  lockedReason?: string;
}) {
  const { pathname } = useLocation();
  return (
    <>
      {items.map((n) =>
        locked ? (
          <span key={n.to} className="nav-item locked" aria-disabled="true" title={lockedReason}>
            <Icon name={n.icon} />
            <span className="label">{n.label}</span>
            <Icon name="lock" size={12} />
          </span>
        ) : (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={() => `nav-item${isActive(n, pathname) ? " active" : ""}`}
            aria-current={isActive(n, pathname) ? "page" : undefined}
          >
            <Icon name={n.icon} />
            <span className="label">{n.label}</span>
            {n.count !== undefined && n.count > 0 && (
              <span className="count" title={n.countLabel}>
                {n.count}
                {n.countLabel && <span className="sr-only">{n.countLabel}</span>}
              </span>
            )}
          </NavLink>
        ),
      )}
    </>
  );
}

/**
 * "Your booking page" card: the link to share, with copy and open. With a
 * `reason` (no visible personal event types, so the page would be empty) both
 * actions are disabled and the reason shows under the link.
 */
function BookingCard({ path, reason }: { path: string; reason?: string }) {
  const t = useT();
  const [copied, copy] = useCopy();
  const noteId = useId();
  const url = `${window.location.origin}${path}`;
  return (
    <div className={`booking-card${reason ? " unavailable" : ""}`}>
      <span className="caption">{t("nav.bookingPage")}</span>
      <div className="url-row">
        {/* Clipped at the start (an rtl box around ltr text), so the end of
            the link, the username, always stays readable. */}
        <span className="url" title={url}>
          <span dir="ltr">{`${window.location.host}${path}`}</span>
        </span>
        {reason ? (
          <>
            <IconButton
              icon="copy"
              size="sm"
              label={t("nav.copyBookingLink")}
              title={reason}
              aria-describedby={noteId}
              disabled
            />
            <IconButton
              icon="external"
              size="sm"
              label={t("nav.openBookingPage")}
              title={reason}
              aria-describedby={noteId}
              disabled
            />
          </>
        ) : (
          <>
            <IconButton
              icon={copied ? "check" : "copy"}
              size="sm"
              label={copied ? t("action.copied") : t("nav.copyBookingLink")}
              onClick={() => void copy(url)}
            />
            <a
              className="btn ghost icon sm"
              href={path}
              target="_blank"
              rel="noreferrer"
              aria-label={t("nav.openBookingPage")}
              title={t("nav.openBookingPage")}
            >
              <Icon name="external" size={14} />
            </a>
          </>
        )}
      </div>
      {reason && (
        <p className="booking-card-note" id={noteId}>
          {reason}
        </p>
      )}
    </div>
  );
}

/** The account row and its menu: theme, security, sign out. */
function AccountMenu({
  showSecurity,
  onSignOut,
}: {
  showSecurity: boolean;
  onSignOut: () => void;
}) {
  const t = useT();
  const me = useMe();
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // biome-ignore lint/correctness/useExhaustiveDependencies: close the menu on navigation
  useEffect(() => setOpen(false), [pathname]);
  const themeIcon: IconName = theme === "dark" ? "moon" : theme === "light" ? "sun" : "monitor";
  return (
    <div className="mc-pop-wrap block">
      <button
        type="button"
        className="account-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t("nav.account")}: ${me.name}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Avatar name={me.name || me.email} size="md" />
        <span className="who">
          <span className="name">{me.name || me.email}</span>
          <span className="email">{me.email}</span>
        </span>
        <Icon name={themeIcon} />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        placement="up"
        full
        label={t("nav.account")}
        className="account-menu"
      >
        <div className="account-head">
          <span className="strong truncate">{me.name}</span>
          <span className="muted xsmall truncate">{me.email}</span>
        </div>
        <div className="theme-row">
          <span className="muted xsmall">{t("nav.theme")}</span>
          <Segmented<Theme>
            size="sm"
            label={t("nav.theme")}
            value={theme}
            onChange={setTheme}
            options={[
              { value: "system", label: t("theme.system") },
              { value: "light", label: t("theme.light") },
              { value: "dark", label: t("theme.dark") },
            ]}
          />
        </div>
        <hr style={{ margin: "4px 0" }} />
        <Menu
          onDone={() => setOpen(false)}
          items={[
            ...(showSecurity
              ? [
                  {
                    label: t("nav.security"),
                    icon: "lock" as const,
                    onSelect: () => navigate(SECURITY_PATH),
                  },
                ]
              : []),
            { label: t("nav.signOut"), icon: "logout", onSelect: onSignOut },
          ]}
        />
        <CloudLegalLinks compact />
      </Popover>
    </div>
  );
}

/**
 * The signed in frame: warm canvas, 240px sidebar, and the white sheet with
 * its 56px top bar (breadcrumbs, page actions). Pages fill the top bar with
 * <PageChrome>. Below 900px the sidebar becomes a drawer.
 */
export function Shell() {
  const t = useT();
  const me = useMe();
  const { refresh } = useSession();
  const location = useLocation();
  const { pathname } = location;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cmd, setCmd] = useState<{ query: string } | null>(null);
  const [crumbsEl, setCrumbsEl] = useState<HTMLElement | null>(null);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [crumbClaims, setCrumbClaims] = useState<string[]>([]);
  const [widthClaims, setWidthClaims] = useState<{ id: string; width: PageWidth }[]>([]);
  const [titleClaims, setTitleClaims] = useState<{ id: string; title: string }[]>([]);
  const [pending, setPending] = useState<number | undefined>();
  // Whether the public profile lists anything: it shows only visible personal
  // event types. Unknown (loading or failed) keeps the link actions enabled.
  const [shareable, setShareable] = useState<"yes" | "noTypes" | "nothingVisible">();
  const lastCount = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const [copiedMobile, copyMobile] = useCopy();

  const emailAccount = me.authMethod === "email";
  // The instance requires two-factor and this account has none: only security settings work.
  const gated = emailAccount && me.security.enrollmentRequired;
  const onSecurity = pathname === SECURITY_PATH;

  // Close the mobile menu and go back to the top on navigation.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on route change
  useEffect(() => {
    setDrawerOpen(false);
    bodyRef.current?.scrollTo({ top: 0 });
    if (window.innerWidth <= 900) window.scrollTo({ top: 0 });
  }, [pathname]);

  const loadShareable = useCallback(() => {
    api.eventTypes().then(
      (types) =>
        setShareable(
          types.some((e) => !e.hidden && e.teamId === null)
            ? "yes"
            : types.length === 0
              ? "noTypes"
              : "nothingVisible",
        ),
      () => setShareable(undefined),
    );
  }, []);
  const loadCounts = useCallback(
    (force?: boolean) => {
      if (gated) return;
      const now = Date.now();
      if (!force && now - lastCount.current < COUNT_TTL) return;
      lastCount.current = now;
      api.bookings("pending").then(
        (rows) => setPending(rows.length),
        () => setPending(undefined),
      );
      loadShareable();
    },
    [gated, loadShareable],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh the count as the person moves around
  useEffect(() => loadCounts(), [pathname, loadCounts]);
  // Until the booking page has something to show, recheck on every navigation,
  // so creating or showing an event type enables the link right away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: recheck on route change
  useEffect(() => {
    if (!gated && shareable !== undefined && shareable !== "yes") loadShareable();
  }, [pathname]);
  useEffect(() => {
    const onFocus = () => loadCounts();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadCounts]);

  const openCommandMenu = useCallback(
    (query = "") => {
      if (!gated) setCmd({ query });
    },
    [gated],
  );
  useShortcut({ key: "k", mod: true }, (e) => {
    e.preventDefault();
    setCmd((c) => (c ? null : gated ? null : { query: "" }));
  });

  const signOut = useCallback(async () => {
    const { redirectUrl } = await api.logout();
    await refresh();
    window.location.href = redirectUrl ?? "/login";
  }, [refresh]);

  const chrome = useMemo<ChromeApi>(
    () => ({
      crumbsEl,
      actionsEl,
      claimCrumbs: (id) => {
        setCrumbClaims((c) => [...c, id]);
        return () => setCrumbClaims((c) => c.filter((x) => x !== id));
      },
      claimWidth: (id, width) => {
        setWidthClaims((c) => [...c.filter((x) => x.id !== id), { id, width }]);
        return () => setWidthClaims((c) => c.filter((x) => x.id !== id));
      },
      claimTitle: (id, title) => {
        setTitleClaims((c) => [...c.filter((x) => x.id !== id), { id, title }]);
        return () => setTitleClaims((c) => c.filter((x) => x.id !== id));
      },
      refreshCounts: () => loadCounts(true),
      openCommandMenu,
    }),
    [crumbsEl, actionsEl, loadCounts, openCommandMenu],
  );

  // Daily work first, occasional tools next, setup last.
  const { main, tools, setup } = useMemo(() => {
    const main: NavItem[] = [
      { to: "/app", label: t("nav.home"), icon: "home", end: true },
      {
        to: "/app/bookings",
        label: t("nav.bookings"),
        icon: "clock",
        count: pending,
        countLabel: pending ? plural(t, "nav.pendingCount", pending) : undefined,
      },
      { to: "/app/event-types", label: t("nav.eventTypes"), icon: "calendar" },
      {
        to: "/app/availability",
        label: t("nav.availability"),
        icon: "hours",
        also: ["/app/calendars"],
      },
      { to: "/app/teams", label: t("nav.teams"), icon: "users" },
    ];
    const tools: NavItem[] = [
      { to: "/app/routing-forms", label: t("nav.routingForms"), icon: "route" },
      { to: "/app/workflows", label: t("nav.workflows"), icon: "zap" },
      { to: "/app/insights", label: t("nav.insights"), icon: "chart" },
    ];
    const setup: NavItem[] = [
      { to: "/app/settings", label: t("nav.settings"), icon: "settings", also: SETTINGS_PATHS },
      ...(me.isAdmin
        ? [
            {
              to: "/app/company",
              label: t("nav.organisation"),
              icon: "shield" as const,
              also: ORGANISATION_PATHS,
            },
          ]
        : []),
    ];
    return { main, tools, setup };
  }, [t, pending, me.isAdmin]);

  // Every page the command menu can open, with the settings sub pages.
  const commandPages = useMemo<CommandPage[]>(
    () => [
      ...[...main, ...tools].map((n) => ({ label: n.label, to: n.to, icon: n.icon })),
      { label: t("nav.calendars"), to: "/app/calendars", icon: "calendar" },
      { label: `${t("nav.settings")} · ${t("nav.profile")}`, to: "/app/settings", icon: "user" },
      ...(emailAccount
        ? [
            {
              label: `${t("nav.settings")} · ${t("nav.security")}`,
              to: SECURITY_PATH,
              icon: "lock" as const,
            },
          ]
        : []),
      {
        label: `${t("nav.settings")} · ${t("nav.connectedApps")}`,
        to: "/app/connected-apps",
        icon: "zap",
      },
      { label: `${t("nav.settings")} · ${t("nav.embed")}`, to: "/app/embed", icon: "code" },
      {
        label: `${t("nav.settings")} · ${t("nav.webhooks")}`,
        to: "/app/webhooks",
        icon: "webhook",
      },
      { label: `${t("nav.settings")} · ${t("nav.apiKeys")}`, to: "/app/api-keys", icon: "key" },
      ...(me.isAdmin
        ? organisationTabs(t, me.deployment === "cloud").map((tab) => ({
            label: `${t("nav.organisation")} · ${tab.label}`,
            to: tab.to,
            icon: tab.icon,
            // Advanced is the former Admin page (users, groups, audit log).
            keywords: tab.to === "/app/admin" ? t("nav.admin") : undefined,
          }))
        : []),
    ],
    [main, tools, t, emailAccount, me.isAdmin, me.deployment],
  );

  // Default breadcrumbs, used until a page declares its own with <PageChrome>.
  const defaultCrumbs = useMemo<Crumb[]>(() => {
    const settingsTab: Record<string, string> = {
      "/app/settings": t("nav.profile"),
      [SECURITY_PATH]: t("nav.security"),
      "/app/connected-apps": t("nav.connectedApps"),
      "/app/embed": t("nav.embed"),
      "/app/webhooks": t("nav.webhooks"),
      "/app/api-keys": t("nav.apiKeys"),
    };
    const tab = settingsTab[pathname];
    if (tab) return [{ label: t("nav.settings"), to: "/app/settings" }, { label: tab }];
    const orgTab = organisationTabs(t, true).find(
      (o) => pathname === o.to || pathname.startsWith(`${o.to}/`),
    );
    if (orgTab)
      return [{ label: t("nav.organisation"), to: "/app/company" }, { label: orgTab.label }];
    if (pathname.startsWith("/app/calendars"))
      return [
        { label: t("nav.availability"), to: "/app/availability" },
        { label: t("nav.calendars") },
      ];
    const item = [...main, ...tools, ...setup].find((n) => isActive(n, pathname));
    return [{ label: item?.label ?? t("nav.home") }];
  }, [main, tools, setup, pathname, t]);

  // Browser tab title: the page's own (PageChrome), else the section.
  const pageTitle = titleClaims[titleClaims.length - 1]?.title;
  const defaultTitle = defaultCrumbs[defaultCrumbs.length - 1]?.label;
  useEffect(() => {
    const name = pageTitle ?? (typeof defaultTitle === "string" ? defaultTitle : undefined);
    document.title = name ? `${name} · Marscal` : "Marscal";
  }, [pageTitle, defaultTitle]);

  const width = widthClaims[widthClaims.length - 1]?.width ?? "default";
  const pageClass = width === "default" ? "page" : `page ${width}`;

  // Leaving the phone layout (rotation, resize) closes the drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const wide = window.matchMedia("(min-width: 901px)");
    const onChange = () => wide.matches && setDrawerOpen(false);
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [drawerOpen]);
  // The phone drawer behaves as a modal: Escape closes it and Tab stays inside.
  useOverlayLayer(() => setDrawerOpen(false), drawerOpen);
  useFocusTrap(sidebarRef, drawerOpen);

  if (gated && !onSecurity) return <Navigate to={SECURITY_PATH} replace />;

  const bookingPath = publicPath(me.organisationSlug, `/${me.username}`);
  const bookingUrl = `${window.location.origin}${bookingPath}`;
  const shareReason =
    shareable === "noTypes"
      ? t("nav.bookingPageNeedsType")
      : shareable === "nothingVisible"
        ? t("nav.bookingPageEmpty")
        : undefined;

  return (
    <ChromeContext.Provider value={chrome}>
      <a className="skip-link" href="#main">
        {t("nav.skipToContent")}
      </a>
      <div className="app">
        <header className="mobile-bar">
          <Link to="/app" className="wordmark-link" aria-label={t("nav.homeLink")}>
            <Wordmark size={22} />
          </Link>
          {!gated &&
            (shareReason ? (
              <IconButton
                icon="copy"
                label={t("nav.copyBookingLink")}
                title={shareReason}
                disabled
              />
            ) : (
              <IconButton
                icon={copiedMobile ? "check" : "copy"}
                label={copiedMobile ? t("action.copied") : t("nav.copyBookingLink")}
                onClick={() => void copyMobile(bookingUrl)}
              />
            ))}
          <IconButton
            icon="menu"
            label={t("nav.menu")}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          />
        </header>
        {drawerOpen && (
          // biome-ignore lint/a11y/noStaticElementInteractions: the scrim mirrors the close button
          <div className="sidebar-scrim" onMouseDown={() => setDrawerOpen(false)} />
        )}
        <aside
          ref={sidebarRef}
          className={`sidebar${drawerOpen ? " open" : ""}`}
          aria-label={t("nav.primary")}
        >
          <div className="sidebar-brand">
            <Link to="/app" aria-label={t("nav.homeLink")}>
              <Wordmark size={24} />
            </Link>
            {drawerOpen && (
              <IconButton
                icon="x"
                label={t("nav.closeMenu")}
                onClick={() => setDrawerOpen(false)}
                autoFocus
              />
            )}
          </div>
          <button
            type="button"
            className="search-trigger"
            onClick={() => openCommandMenu()}
            disabled={gated}
            aria-haspopup="dialog"
          >
            <Icon name="search" size={14} />
            <span className="label">{t("nav.search")}</span>
            <Kbd mod>K</Kbd>
          </button>
          <div className="gap" />
          {gated ? (
            <>
              <NavItems items={[{ to: SECURITY_PATH, label: t("nav.security"), icon: "lock" }]} />
              <p className="nav-note">{t("nav.lockedNote")}</p>
              <div className="gap" />
              <NavItems items={main} locked lockedReason={t("nav.locked")} />
              <div className="gap" />
              <div className="nav-group">{t("nav.groupTools")}</div>
              <NavItems items={tools} locked lockedReason={t("nav.locked")} />
              <div className="spacer" />
              <NavItems items={setup} locked lockedReason={t("nav.locked")} />
            </>
          ) : (
            <>
              <NavItems items={main} />
              <div className="gap" />
              <div className="nav-group">{t("nav.groupTools")}</div>
              <NavItems items={tools} />
              <div className="spacer" />
              <BookingCard path={bookingPath} reason={shareReason} />
              <NavItems items={setup} />
            </>
          )}
          <div className="sidebar-divider" />
          <AccountMenu
            showSecurity={emailAccount && !onSecurity}
            onSignOut={() => void signOut()}
          />
        </aside>
        <div className="main-area">
          <div className="sheet">
            <div className="topbar">
              <nav
                ref={setCrumbsEl}
                className="crumbs-nav grow"
                aria-label={t("nav.breadcrumbs")}
              />
              <div ref={setActionsEl} className="topbar-actions" />
            </div>
            <div className="sheet-body" ref={bodyRef}>
              <main id="main" className={pageClass} tabIndex={-1}>
                <Outlet />
              </main>
            </div>
          </div>
        </div>
      </div>
      {crumbClaims.length === 0 &&
        crumbsEl &&
        createPortal(<CrumbList items={defaultCrumbs} />, crumbsEl)}
      {cmd && (
        <CommandMenu
          pages={commandPages}
          initialQuery={cmd.query}
          bookingLinkReason={shareReason}
          onClose={() => setCmd(null)}
          onSignOut={() => void signOut()}
        />
      )}
    </ChromeContext.Provider>
  );
}
