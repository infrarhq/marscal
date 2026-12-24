import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router";

/** Moves the checked option with the arrow keys, as a radio group does. */
function radioKeys<T>(
  e: KeyboardEvent<HTMLElement>,
  values: { value: T; disabled?: boolean }[],
  current: T,
  onChange: (v: T) => void,
) {
  const forward = e.key === "ArrowRight" || e.key === "ArrowDown";
  const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
  if (!forward && !back) return;
  e.preventDefault();
  const enabled = values.filter((v) => !v.disabled);
  const i = enabled.findIndex((v) => v.value === current);
  const next = enabled[(i + (forward ? 1 : -1) + enabled.length) % enabled.length];
  if (!next) return;
  onChange(next.value);
  const buttons = e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)");
  buttons[enabled.indexOf(next)]?.focus();
}

/** Segmented control for modes and filters (a radio group). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size,
  className,
}: {
  value: T;
  options: {
    value: T;
    label: ReactNode;
    count?: number;
    disabled?: boolean;
    title?: string;
  }[];
  onChange: (v: T) => void;
  /** Accessible name of the group. */
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div
      className={`segmented${size === "sm" ? " sm" : ""}${className ? ` ${className}` : ""}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => radioKeys(e, options, value, onChange)}
    >
      {options.map((o) => (
        // biome-ignore lint/a11y/useSemanticElements: a segmented control is a radio group drawn as buttons
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          className={value === o.value ? "active" : ""}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count !== undefined && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export interface TabItem<T extends string = string> {
  value: T;
  label: ReactNode;
  count?: number;
  /** A small status dot after the label, with its meaning for screen readers. */
  dot?: string;
  disabled?: boolean;
}

/**
 * Horizontal overflow of a tab bar: fades the edge that has more tabs behind
 * it (classes `fade-start` and `fade-end`) and keeps the current tab in view.
 */
function useTabsOverflow(ref: RefObject<HTMLElement | null>, current: unknown, count: number) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `count` re-observes the tabs when they change
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      el.classList.toggle("fade-start", max > 1 && el.scrollLeft > 1);
      el.classList.toggle("fade-end", max > 1 && max - el.scrollLeft > 1);
    };
    // Sizes change as fonts load or the window resizes: keep the current tab in view.
    const onResize = () => {
      revealCurrentTab(el);
      update();
    };
    onResize();
    el.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => el.removeEventListener("scroll", update);
    }
    const observer = new ResizeObserver(onResize);
    observer.observe(el);
    for (const tab of el.querySelectorAll(".tab")) observer.observe(tab);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [ref, count]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the current tab changes
  useEffect(() => {
    if (ref.current) revealCurrentTab(ref.current);
  }, [ref, current]);
}

/** Scrolls a tab bar so its current tab sits clear of the edge fades. */
function revealCurrentTab(el: HTMLElement) {
  if (el.scrollWidth <= el.clientWidth) return;
  const tab = el.querySelector<HTMLElement>('.tab.active, .tab[aria-selected="true"]');
  if (!tab) return;
  const box = el.getBoundingClientRect();
  const r = tab.getBoundingClientRect();
  if (r.left < box.left + 40) el.scrollLeft += r.left - box.left - 40;
  else if (r.right > box.right - 40) el.scrollLeft += r.right - box.right + 40;
}

/** Underline tabs for page views, with optional muted counts. */
export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
  label,
}: {
  value: T;
  tabs: TabItem<T>[];
  onChange: (v: T) => void;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useTabsOverflow(ref, value, tabs.length);
  return (
    <div
      ref={ref}
      className="tabs"
      role="tablist"
      aria-label={label}
      onKeyDown={(e) => radioKeys(e, tabs, value, onChange)}
    >
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          tabIndex={value === tab.value ? 0 : -1}
          className={`tab ${value === tab.value ? "active" : ""}`}
          disabled={tab.disabled}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="count">{tab.count}</span>}
          {tab.dot && (
            <span className="tab-dot" title={tab.dot}>
              <span className="sr-only">{tab.dot}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Underline tabs that are routes (Settings, Availability, Admin). */
export function RouteTabs({
  tabs,
  label,
}: {
  tabs: {
    to: string;
    label: ReactNode;
    end?: boolean;
    count?: number;
    /** A small status dot, with its meaning for screen readers. */
    dot?: string;
    /** Draws a short divider before this tab (to separate groups). */
    separatorBefore?: boolean;
  }[];
  label?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useTabsOverflow(ref, pathname, tabs.length);
  return (
    <nav ref={ref} className="tabs" aria-label={label}>
      {tabs.map((tab) => (
        <span key={tab.to} style={{ display: "contents" }}>
          {tab.separatorBefore && <span className="tab-sep" aria-hidden="true" />}
          <NavLink
            to={tab.to}
            end={tab.end}
            className={({ isActive }) => `tab ${isActive ? "active" : ""}`}
          >
            {tab.label}
            {tab.count !== undefined && <span className="count">{tab.count}</span>}
            {tab.dot && (
              <span className="tab-dot" title={tab.dot}>
                <span className="sr-only">{tab.dot}</span>
              </span>
            )}
          </NavLink>
        </span>
      ))}
    </nav>
  );
}
