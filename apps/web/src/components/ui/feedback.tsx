import type { ReactNode } from "react";
import { ApiError } from "../../api";
import { useT } from "../../i18n";
import { Icon, type IconName } from "../icons";
import { Button } from "./buttons";

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** An error from an API call, with an optional Try again. Renders nothing without an error. */
export function ErrorNote({
  error,
  onRetry,
  title,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: ReactNode;
}) {
  const t = useT();
  if (!error) return null;
  return (
    <div className="alert danger" role="alert">
      <Icon name="alertCircle" />
      <div className="alert-body">
        {title && <span className="alert-title">{title}</span>}
        <span>{errorMessage(error)}</span>
      </div>
      {onRetry && (
        <span className="alert-action">
          <Button size="sm" icon="refresh" onClick={onRetry}>
            {t("action.retry")}
          </Button>
        </span>
      )}
    </div>
  );
}

/** Inline notice. info is azure, neutral grey; warning and danger use their families. */
export function Alert({
  tone = "info",
  title,
  action,
  children,
}: {
  tone?: "info" | "neutral" | "success" | "warning" | "danger";
  title?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const icon: IconName =
    tone === "success"
      ? "checkCircle"
      : tone === "info" || tone === "neutral"
        ? "info"
        : tone === "danger"
          ? "alertCircle"
          : "alert";
  return (
    <div className={`alert ${tone}`} role={tone === "danger" ? "alert" : undefined}>
      <Icon name={icon} />
      <div className="alert-body">
        {title && <span className="alert-title">{title}</span>}
        {children && <div>{children}</div>}
      </div>
      {action && <span className="alert-action">{action}</span>}
    </div>
  );
}

/**
 * Empty state. `first-run` (default): neutral icon tile, title, body and
 * actions. `filtered`: text only, for a search or filter with no results.
 */
export function Empty({
  icon = "calendar",
  title,
  children,
  action,
  secondaryAction,
  kind = "first-run",
  compact,
}: {
  icon?: IconName;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  kind?: "first-run" | "filtered";
  compact?: boolean;
}) {
  const filtered = kind === "filtered";
  return (
    <div className={`empty${filtered ? " filtered" : ""}${compact ? " compact" : ""}`}>
      {!filtered && (
        <div className="empty-icon">
          <Icon name={icon} size={20} />
        </div>
      )}
      {title && <h3>{title}</h3>}
      {children && <div className="empty-body">{children}</div>}
      {(action || secondaryAction) && (
        <div className="empty-actions">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export function Skeleton({
  height = 16,
  width = "100%",
  radius,
}: {
  height?: number;
  width?: number | string;
  radius?: number | string;
}) {
  return <div className="skeleton" style={{ height, width, borderRadius: radius }} />;
}

export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="card card-body stack" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <Skeleton key={i} height={18} width={`${90 - i * 12}%`} />
      ))}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  const t = useT();
  return <span className="spinner" role="status" aria-label={label ?? t("state.loading")} />;
}

/** 2px hairline at the top of a list while it refreshes; content stays readable. */
export function RefetchLine({ active }: { active: boolean }) {
  const t = useT();
  if (!active) return null;
  return <div className="refetch-line" role="status" aria-label={t("state.loading")} />;
}

/** Consequences named in a destructive dialog: who is notified, what changes. */
export function ConsequenceList({ items }: { items: { icon?: IconName; text: ReactNode }[] }) {
  return (
    <ul className="consequences">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional list
        <li key={i}>
          <Icon name={item.icon ?? "info"} />
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}
