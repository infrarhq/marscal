import { Children, type ReactNode } from "react";
import { Link } from "react-router";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Skeleton } from "./feedback";

/**
 * The head of a page: optional overline and back link, the display title,
 * a lead sentence and right aligned actions.
 */
export function PageHead({
  title,
  subtitle,
  lead,
  overline,
  actions,
  back,
  meta,
  compact,
}: {
  title: ReactNode;
  /** Same as `lead` (kept for older call sites). */
  subtitle?: ReactNode;
  lead?: ReactNode;
  overline?: ReactNode;
  actions?: ReactNode;
  /** A back link above the title, e.g. <BackLink to="/app/teams" label="Teams" />. */
  back?: ReactNode;
  /** Extra line under the lead (badges, link, status). */
  meta?: ReactNode;
  compact?: boolean;
}) {
  const text = lead ?? subtitle;
  return (
    <div className={`page-head${compact ? " compact" : ""}`}>
      <div className="head-text">
        {back}
        {overline && <div className="overline">{overline}</div>}
        <h1>{title}</h1>
        {text && <p className="lead">{text}</p>}
        {meta}
      </div>
      {actions && <div className="head-actions">{actions}</div>}
    </div>
  );
}

/** A quiet back link for detail pages. */
export function BackLink({ to, label }: { to: string; label: ReactNode }) {
  return (
    <Link to={to} className="back-link">
      <Icon name="arrowLeft" size={14} />
      {label}
    </Link>
  );
}

/** One line under a hub's tabs: what this tab is for, and its main action. */
export function SubHead({ subtitle, actions }: { subtitle?: ReactNode; actions?: ReactNode }) {
  if (!subtitle && !actions) return null;
  return (
    <div className="sub-head">
      {subtitle ? <p className="muted">{subtitle}</p> : <span />}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>{title}</h2>
          {description && <p className="muted small">{description}</p>}
        </div>
        {actions && <div className="row">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Flat card on a hairline. `pad={false}` for lists that run edge to edge. */
export function Card({
  title,
  description,
  actions,
  footer,
  children,
  pad = true,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  pad?: boolean;
  className?: string;
}) {
  return (
    <div className={`card${className ? ` ${className}` : ""}`}>
      {title && (
        <div className="card-head">
          <div>
            <h3>{title}</h3>
            {description && <p className="muted small">{description}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      <div className={pad ? "card-body" : undefined}>{children}</div>
      {footer && <div className="card-foot">{footer}</div>}
    </div>
  );
}

/** A row of stat tiles in one bordered strip. */
export function StatStrip({ children, columns }: { children: ReactNode; columns?: number }) {
  const count = columns ?? Children.count(children);
  return (
    <div className="stat-strip" style={{ ["--stat-cols" as string]: count }}>
      {children}
    </div>
  );
}

/**
 * One figure with its label. `value` null or undefined means unknown and
 * shows "No data yet", never 0. `loading` shows a skeleton.
 */
export function StatTile({
  label,
  value,
  unit,
  note,
  noteTone,
  loading,
}: {
  label: ReactNode;
  value: ReactNode | null | undefined;
  unit?: ReactNode;
  note?: ReactNode;
  noteTone?: "success" | "danger";
  loading?: boolean;
}) {
  const t = useT();
  return (
    <div className="stat">
      <span className="label">{label}</span>
      {loading ? (
        <Skeleton height={36} width="60%" />
      ) : value === null || value === undefined ? (
        <span className="unknown">{t("state.noData")}</span>
      ) : (
        <span className="value-row">
          <span className="value">{value}</span>
          {unit && <span className="unit">{unit}</span>}
        </span>
      )}
      {note && !loading && <span className={`note ${noteTone ?? ""}`}>{note}</span>}
    </div>
  );
}

/** Label and value pairs (inspectors, summaries). */
export function KeyValue({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="kv">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional pairs
        <div key={i} style={{ display: "contents" }}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The shared row anatomy: lead (colour bar, avatar or icon tile), title and
 * meta, trailing slot (status, figure, actions). With `to` the whole row is a
 * link, with `onClick` a button: then keep interactive controls out of `trail`.
 */
export function ListRow({
  lead,
  title,
  meta,
  trail,
  to,
  onClick,
  selected,
  compact,
  divided,
  past,
  className,
}: {
  lead?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  trail?: ReactNode;
  to?: string;
  onClick?: () => void;
  selected?: boolean;
  compact?: boolean;
  divided?: boolean;
  past?: boolean;
  className?: string;
}) {
  const cls = [
    "list-row",
    compact && "compact",
    divided && "divided",
    selected && "selected",
    past && "past",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const inner = (
    <>
      {lead && <span className="lead">{lead}</span>}
      <span className="body">
        <span className="title">{title}</span>
        {meta && <span className="meta">{meta}</span>}
      </span>
      {trail && <span className="trail">{trail}</span>}
    </>
  );
  if (to)
    return (
      <Link to={to} className={cls} aria-current={selected ? "true" : undefined}>
        {inner}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} aria-pressed={selected ?? undefined}>
        {inner}
      </button>
    );
  return <div className={cls}>{inner}</div>;
}
