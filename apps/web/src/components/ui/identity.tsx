import type { ReactNode } from "react";
import { Icon } from "../icons";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

/**
 * Tinted pill. Use it for states that need action (Pending, Needs attention,
 * Failed) with `dot`, and plain for meta labels (Admin, Host). In dense rows
 * prefer <StatusDot>. `accent` is reserved for selection (This one).
 */
export function Badge({
  children,
  tone,
  dot,
  outline,
  title,
}: {
  children: ReactNode;
  tone?: Tone;
  dot?: boolean;
  outline?: boolean;
  title?: string;
}) {
  const cls = ["badge", tone && tone !== "neutral" && tone, outline && "outline"]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={cls} title={title}>
      {dot && <span className="badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Status as a dot plus a word, for dense rows: <StatusDot tone="success">Confirmed</StatusDot>. */
export function StatusDot({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`status ${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";
export type AvatarTint = "azure" | "magenta" | "cyan" | "steel";
const AVATAR_TINTS: AvatarTint[] = ["azure", "magenta", "cyan", "steel"];

/** Deterministic tint for a name, so a person keeps their colour everywhere. */
export function avatarTint(name: string): AvatarTint {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length] ?? "steel";
}

/** Initials on a quiet tint. Sizes: xs 20, sm 24, md 32 (default), lg 40, xl 64. */
export function Avatar({
  name,
  size = "md",
  tint,
  stack,
}: {
  name: string;
  size?: AvatarSize;
  tint?: AvatarTint;
  /** Stacking order inside an overlapping group (AvatarGroup sets it). */
  stack?: number;
}) {
  const letters = initials(name);
  return (
    <span
      className={`avatar ${size === "md" ? "" : size} ${tint ?? avatarTint(name)}`}
      style={stack === undefined ? undefined : { zIndex: stack }}
      aria-hidden="true"
    >
      {letters || <Icon name="user" size={size === "xl" ? 24 : 14} />}
    </span>
  );
}

/**
 * Overlapping avatars with a +N chip after `max`. Earlier avatars sit on top,
 * so the first person's initials stay readable.
 */
export function AvatarGroup({
  names,
  max = 3,
  size = "sm",
}: {
  names: string[];
  max?: number;
  size?: AvatarSize;
}) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  return (
    <span className={`avatar-group ${size}`} title={names.join(", ")}>
      {shown.map((n, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
        <Avatar key={i} name={n} size={size} stack={shown.length - i + 1} />
      ))}
      {rest > 0 && <span className={`avatar more ${size === "md" ? "" : size}`}>+{rest}</span>}
    </span>
  );
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}
