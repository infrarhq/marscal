import type { OutOfOfficeNotice } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useT } from "../../i18n";
import { useSession } from "../../session";
import { CloudLegalLinks } from "../CloudLegalLinks";
import { Icon, type IconName } from "../icons";
import { Button, buttonClass, Empty, errorMessage, isNotFound, Wordmark } from "../ui";
import "./public.css";

// ── Embedding ───────────────────────────────────────────────────────────────

/** Theme requested by the embedding site, read once from the first URL the iframe loaded. */
const initialTheme = new URLSearchParams(window.location.search).get("theme");
const embedTheme: "light" | "dark" | "auto" =
  initialTheme === "dark" || initialTheme === "auto" ? initialTheme : "light";

/** Posts a message to the embedding page, if any. */
export function postToParent(message: Record<string, unknown>): void {
  if (window.parent === window) return;
  window.parent.postMessage(message, "*");
}

/** Prefixes an in-app public path with `/embed` when rendered inside an iframe. */
export function publicHref(path: string, embedded?: boolean): string {
  return embedded ? `/embed${path}` : path;
}

/**
 * Embedded pages: transparent background, the theme the host asked for, and
 * the page height posted to the parent so the iframe can grow and shrink.
 * Returns a ref callback for the root element.
 */
export function useEmbedFrame(embedded: boolean | undefined) {
  const [el, setEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!embedded) return;
    const html = document.documentElement;
    const prev = {
      html: html.style.background,
      body: document.body.style.background,
      theme: html.getAttribute("data-theme"),
    };
    html.style.background = "transparent";
    document.body.style.background = "transparent";
    if (embedTheme === "auto") html.removeAttribute("data-theme");
    else html.setAttribute("data-theme", embedTheme);
    return () => {
      html.style.background = prev.html;
      document.body.style.background = prev.body;
      if (prev.theme) html.setAttribute("data-theme", prev.theme);
      else html.removeAttribute("data-theme");
    };
  }, [embedded]);

  useEffect(() => {
    if (!embedded || !el) return;
    let last = -1;
    const post = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      postToParent({ type: "marscal:resize", height });
    };
    const observer = new ResizeObserver(post);
    observer.observe(el);
    post();
    return () => observer.disconnect();
  }, [embedded, el]);

  return setEl;
}

export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    const prev = document.title;
    document.title = title;
    return () => {
      document.title = prev;
    };
  }, [title]);
}

// ── Preferences ─────────────────────────────────────────────────────────────

function defaultHour12(): boolean {
  try {
    return (
      new Intl.DateTimeFormat(navigator.language, { hour: "numeric" }).resolvedOptions().hour12 ??
      false
    );
  } catch {
    return false;
  }
}

/** The guest's 12/24 hour preference, remembered on this device. */
export function useHour12(): [boolean, (v: boolean) => void] {
  const [hour12, setState] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem("marscal.hour12");
      if (stored === "1" || stored === "0") return stored === "1";
    } catch {
      // Storage may be blocked (private mode, third-party iframe).
    }
    return defaultHour12();
  });
  const set = useCallback((v: boolean) => {
    setState(v);
    try {
      localStorage.setItem("marscal.hour12", v ? "1" : "0");
    } catch {
      // Not persisted; the choice still applies to this visit.
    }
  }, []);
  return [hour12, set];
}

// ── Locations ───────────────────────────────────────────────────────────────

export function locationIcon(kind: string): IconName {
  switch (kind) {
    case "video":
    case "google_meet":
    case "microsoft_teams":
      return "video";
    case "link":
      return "link";
    case "in_person":
      return "pin";
    case "phone":
      return "phone";
    default:
      return "globe";
  }
}

export function locationLabelKey(kind: string): string {
  switch (kind) {
    case "video":
    case "google_meet":
    case "microsoft_teams":
    case "link":
    case "in_person":
    case "phone":
      return `public.location.${kind}`;
    default:
      return "public.location.other";
  }
}

// ── Chrome ──────────────────────────────────────────────────────────────────

/** "Powered by" and the Marscal lockup. */
export function PoweredBy() {
  const t = useT();
  return (
    <span className="pub-powered">
      {t("public.footer.poweredBy")}
      <Wordmark size={18} />
    </span>
  );
}

export function PublicFooter({
  organizationName,
  bookingFooter,
}: {
  organizationName?: string;
  bookingFooter?: string;
}) {
  const t = useT();
  const { config } = useSession();
  return (
    <footer className="public-footer">
      {bookingFooter?.trim() && <p className="pub-footer-text">{bookingFooter.trim()}</p>}
      {organizationName?.trim() && (
        <span className="pub-footer-org">{organizationName.trim()}</span>
      )}
      <PoweredBy />
      {config?.sourceUrl && (
        <a className="pub-source" href={config.sourceUrl} target="_blank" rel="noreferrer">
          {t("public.sourceCode")}
        </a>
      )}
      <CloudLegalLinks />
    </footer>
  );
}

/**
 * Outer frame for every public page; drops the chrome when embedded. The wide
 * booker sits centred on the canvas; narrow pages (profile, manage booking,
 * routing form, problems) start at the top, as in the Figma frames.
 */
export function PublicShell({
  embedded,
  narrow,
  align = narrow ? "top" : "center",
  footer,
  brand,
  children,
}: {
  embedded?: boolean;
  narrow?: boolean;
  /** Whose page it is. An embedded page is already on the organisation's own site. */
  brand?: { organizationName: string; organizationLogo: string | null };
  /** Vertical position of short content on the canvas. */
  align?: "center" | "top";
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useEmbedFrame(embedded);
  return (
    <div
      ref={ref}
      className={`public${embedded ? " embedded" : ""}${align === "top" ? " top" : ""}`}
    >
      <div className={`frame${narrow ? " narrow" : ""}`}>
        {brand?.organizationLogo && !embedded && (
          <div className="pub-brand">
            <img src={brand.organizationLogo} alt={brand.organizationName} />
          </div>
        )}
        {children}
        {embedded ? (
          <div className="pub-embed-foot">
            <PoweredBy />
            <CloudLegalLinks compact />
          </div>
        ) : (
          (footer ?? <PublicFooter />)
        )}
      </div>
    </div>
  );
}

/** Where the guest is in the booking flow: Time, Details, Done. */
export function BookingSteps({ step }: { step: 1 | 2 | 3 }) {
  const t = useT();
  const names = [t("public.steps.time"), t("public.steps.details"), t("public.steps.done")];
  return (
    <div className="pub-steps">
      <span className="pub-steps-name" aria-hidden="true">
        {names[step - 1]}
      </span>
      <span className="sr-only">
        {t("public.steps.current", { step, total: 3, name: names[step - 1] ?? "" })}
      </span>
      <span className="pub-steps-bars" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span key={n} className={n < step ? "done" : n === step ? "current" : undefined} />
        ))}
      </span>
    </div>
  );
}

/** Friendly not found or error state for public pages. */
export function PublicProblem({
  error,
  onRetry,
  action,
}: {
  error: unknown;
  onRetry?: () => void;
  /** A way forward, for example a link back to the host's page. */
  action?: ReactNode;
}) {
  const t = useT();
  if (isNotFound(error)) {
    return (
      <div className="card pub-problem pub-fade">
        <Empty icon="search" title={t("public.notFoundTitle")} action={action}>
          {t("public.notFound")}
        </Empty>
      </div>
    );
  }
  return (
    <div className="card pub-problem pub-fade">
      <Empty
        icon="alert"
        title={t("public.errorTitle")}
        action={
          onRetry && (
            <Button variant="primary" icon="refresh" onClick={onRetry}>
              {t("action.retry")}
            </Button>
          )
        }
        secondaryAction={action}
      >
        <div className="stack-sm pub-problem-body">
          <span>{t("public.errorText")}</span>
          {errorMessage(error) && <span className="pub-problem-detail">{errorMessage(error)}</span>}
        </div>
      </Empty>
    </div>
  );
}

export function OutOfOfficeBanner({
  notice,
  name,
  embedded,
}: {
  notice: OutOfOfficeNotice;
  name: string;
  embedded?: boolean;
}) {
  const t = useT();
  // Day before month, like every other date on the booker.
  const until = DateTime.fromISO(notice.until).toFormat("d LLLL yyyy");
  return (
    <div className="pub-ooo pub-fade" role="status">
      <span className="pub-ooo-icon">
        <Icon name="palm" size={18} />
      </span>
      <div className="pub-ooo-body">
        <p className="pub-ooo-title">{t("public.ooo.title", { name, until })}</p>
        {notice.reason.trim() && <p className="pub-ooo-reason">{notice.reason.trim()}</p>}
      </div>
      {notice.redirect && (
        <Link
          className={buttonClass({ className: "pub-ooo-action" })}
          to={publicHref(notice.redirect.path, embedded)}
        >
          {t("public.ooo.redirect", { name: notice.redirect.name })}
          <Icon name="arrowRight" size={16} />
        </Link>
      )}
    </div>
  );
}
