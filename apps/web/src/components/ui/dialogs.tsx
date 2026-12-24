import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
} from "react";
import { useT } from "../../i18n";
import { Icon, type IconName } from "../icons";
import { Button, IconButton } from "./buttons";
import { ConsequenceList } from "./feedback";
import { useFocusTrap, useOverlayLayer } from "./layers";

/**
 * Centred dialog (radius 16, scrim). Sizes sm 440, md 520, lg 720. For a
 * destructive confirm set `tone="danger"`, name the object in the title, list
 * the consequences and finish with a `destructive` button.
 */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  footerStart,
  wide,
  size,
  tone,
  icon,
  busy,
  label,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  /**
   * Left aligned footer content (a tertiary or destructive action, a note).
   * When the footer stacks on phones it comes first, above the buttons.
   */
  footerStart?: ReactNode;
  /** Same as size="lg". */
  wide?: boolean;
  size?: "sm" | "md" | "lg";
  /** `danger` tints the icon tile with the error family, `success` with the success family. */
  tone?: "default" | "danger" | "success";
  /** Icon tile above the title. */
  icon?: IconName;
  /** While saving: Escape, the scrim and the close button do nothing. */
  busy?: boolean;
  /** Accessible name when the title is not plain text. */
  label?: string;
  /**
   * Extra class on the dialog box, e.g. to set `--control-field` and
   * `--control-button` to 44px on guest pages.
   */
  className?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  useOverlayLayer(close);
  useFocusTrap(ref);
  const sz = size ?? (wide ? "lg" : "md");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click mirrors the Escape key and the close button
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        className={`dialog ${sz}${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={label ? undefined : titleId}
        aria-label={label}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
      >
        <div className="dialog-head">
          <div>
            {icon && (
              <span
                className={`icon-tile lg${tone === "danger" || tone === "success" ? ` ${tone}` : ""}`}
              >
                <Icon name={icon} size={20} />
              </span>
            )}
            <h2 id={titleId}>{title}</h2>
            {description && (
              <p id={descId} className="dialog-desc">
                {description}
              </p>
            )}
          </div>
          <IconButton
            icon="x"
            label={t("action.close")}
            size="sm"
            onClick={close}
            disabled={busy}
          />
        </div>
        {children && <div className="dialog-body">{children}</div>}
        {(footer || footerStart) && (
          <div className="dialog-foot">
            {footerStart && <div className="foot-start">{footerStart}</div>}
            {footer && <div className="foot-end">{footer}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Overlay sheet from the right, for composing (workflow, webhook, time away).
 * Header with title, meta line and header actions; scrolling body; footer
 * with an optional left note.
 */
export function Sheet({
  title,
  description,
  meta,
  headerActions,
  onClose,
  children,
  footer,
  footerStart,
  wide,
  busy,
  label,
}: {
  title: ReactNode;
  /** Same as `meta` (a quiet line under the title). */
  description?: ReactNode;
  meta?: ReactNode;
  headerActions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  footerStart?: ReactNode;
  wide?: boolean;
  busy?: boolean;
  label?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  useOverlayLayer(close);
  useFocusTrap(ref);
  const sub = meta ?? description;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click mirrors the Escape key and the close button
    <div
      className="overlay drawer-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <aside
        ref={ref}
        className={`drawer${wide ? " wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={label ? undefined : titleId}
        aria-label={label}
        tabIndex={-1}
      >
        <div className="drawer-head">
          <div className="head-text">
            <h2 id={titleId}>{title}</h2>
            {sub && <div className="head-meta">{sub}</div>}
          </div>
          <div className="head-actions">
            {headerActions}
            <IconButton icon="x" label={t("action.close")} onClick={close} disabled={busy} />
          </div>
        </div>
        <div className="drawer-body">{children}</div>
        {(footer || footerStart) && (
          <div className="drawer-foot">
            {footerStart && <div className="foot-start">{footerStart}</div>}
            {footer && <div className="foot-end">{footer}</div>}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Older name for <Sheet>; same props. */
export const Drawer = Sheet;

/**
 * Docked inspector for triage lists (bookings, admin users, responses,
 * deliveries). Put it in <InspectorLayout>. Below 1100px it floats over the
 * page, below 900px it becomes a bottom sheet.
 */
export function Inspector({
  label,
  title,
  subtitle,
  onClose,
  position,
  onPrevious,
  onNext,
  headerActions,
  footer,
  children,
}: {
  /** Accessible name, e.g. the booking title. */
  label: string;
  /** Title on the header row (Display/M); without it the header holds only controls. */
  title?: ReactNode;
  /** A quiet line under the title (status, endpoint, time). */
  subtitle?: ReactNode;
  onClose: () => void;
  /** "2 of 12" in the header. */
  position?: { index: number; total: number };
  onPrevious?: () => void;
  onNext?: () => void;
  /** Extra header controls (an OverflowMenu). */
  headerActions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  useOverlayLayer(onClose);
  return (
    <aside className="inspector" aria-label={label}>
      <div className={`inspector-head${title ? " titled" : ""}`}>
        {title && (
          <div className="inspector-title">
            <h2>{title}</h2>
            {subtitle && <div className="inspector-subtitle">{subtitle}</div>}
          </div>
        )}
        {(onPrevious || onNext) && (
          <>
            <IconButton
              icon="chevronUp"
              size="sm"
              label={t("action.previous")}
              onClick={onPrevious}
              disabled={!onPrevious}
            />
            <IconButton
              icon="chevronDown"
              size="sm"
              label={t("action.next")}
              onClick={onNext}
              disabled={!onNext}
            />
          </>
        )}
        {position && (
          <span className="position">
            {t("inspector.position", { index: position.index, total: position.total })}
          </span>
        )}
        {/* With a title the spacer only shows on the bottom sheet, where the title moves below the controls. */}
        <span className="spacer" />
        {headerActions}
        <IconButton icon="x" size="sm" label={t("action.close")} onClick={onClose} />
      </div>
      <div className="inspector-body">{children}</div>
      {footer && <div className="inspector-foot">{footer}</div>}
    </aside>
  );
}

/**
 * Page layout with a docked inspector column on the right. Use it with
 * <PageChrome width="full" /> so the inspector reaches the sheet edge, and
 * give the main column its own padding (class "page").
 *
 * `dock="sheet"` is for pages that keep the normal page padding, such as a
 * settings tab under the shared Settings head and tabs: above 1100px the
 * inspector is pinned to the right edge of the sheet, under the top bar, and
 * the page makes room for it. Below 1100px it floats and becomes a bottom
 * sheet, as usual.
 */
export function InspectorLayout({
  children,
  inspector,
  onDismiss,
  dock = "column",
}: {
  children: ReactNode;
  inspector?: ReactNode;
  /** Called when the scrim behind a floating inspector is clicked. */
  onDismiss?: () => void;
  /** `column` (default): a grid column of the layout. `sheet`: pinned to the sheet edge. */
  dock?: "column" | "sheet";
}) {
  return (
    <div
      className={`inspector-layout${inspector ? " has-inspector" : ""}${dock === "sheet" ? " dock-sheet" : ""}`}
    >
      <div className="inspector-main">{children}</div>
      {inspector && (
        <>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the scrim mirrors the close button */}
          <div className="inspector-scrim" onMouseDown={onDismiss} />
          {inspector}
        </>
      )}
    </div>
  );
}

interface ConfirmOptions {
  title?: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Destructive by default: solid error button. Pass false for a neutral confirm. */
  danger?: boolean;
  /** Who is notified and what changes, shown as a list. */
  consequences?: { icon?: IconName; text: ReactNode }[];
}
const ConfirmContext = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [pending, setPending] = useState<
    (ConfirmOptions & { resolve: (v: boolean) => void }) | null
  >(null);
  const confirm = useCallback(
    (o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...o, resolve })),
    [],
  );
  const close = (v: boolean) => {
    pending?.resolve(v);
    setPending(null);
  };
  const danger = pending?.danger !== false;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <Dialog
          size="sm"
          tone={danger ? "danger" : "default"}
          title={pending.title ?? t("confirm.title")}
          description={pending.consequences ? undefined : (pending.message ?? t("confirm.delete"))}
          onClose={() => close(false)}
          footer={
            <>
              <Button onClick={() => close(false)}>
                {pending.cancelLabel ?? t("action.cancel")}
              </Button>
              <Button
                variant={danger ? "destructive" : "primary"}
                onClick={() => close(true)}
                autoFocus
              >
                {pending.confirmLabel ?? t("action.confirm")}
              </Button>
            </>
          }
        >
          {pending.consequences && (
            <div className="stack">
              {pending.message && <p className="text-2">{pending.message}</p>}
              <ConsequenceList items={pending.consequences} />
            </div>
          )}
        </Dialog>
      )}
    </ConfirmContext.Provider>
  );
}

/** `if (await confirm({ title: "Delete Intro call?", message, confirmLabel })) ...` */
export function useConfirm() {
  return useContext(ConfirmContext);
}
