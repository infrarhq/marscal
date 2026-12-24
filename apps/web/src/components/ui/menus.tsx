import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon, type IconName } from "../icons";
import { type ButtonSize, IconButton } from "./buttons";
import { useOverlayLayer } from "./layers";

/**
 * Closes on outside click and Escape. Render inside an element with
 * `mc-pop-wrap`. `onClose` receives why it closed, so a trigger can take
 * focus back after Escape.
 */
export function Popover({
  open,
  onClose,
  children,
  align = "start",
  placement = "down",
  float,
  full,
  label,
  className,
}: {
  open: boolean;
  onClose: (reason?: "escape" | "outside") => void;
  children: ReactNode;
  align?: "start" | "end";
  placement?: "down" | "up";
  /**
   * Opens over the page instead of inside its parent, so a card or a list that
   * hides its overflow does not cut it. Goes above when there is no room below.
   */
  float?: boolean;
  full?: boolean;
  label?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useOverlayLayer(() => closeRef.current("escape"), open);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const wrap = ref.current?.parentElement;
      if (wrap && !wrap.contains(e.target as Node)) closeRef.current("outside");
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  useLayoutEffect(() => {
    const el = ref.current;
    const wrap = el?.parentElement;
    if (!open || !float || !el || !wrap) return;
    el.showPopover();
    const place = () => {
      const at = wrap.getBoundingClientRect();
      const [width, height, gap, edge] = [el.offsetWidth, el.offsetHeight, 6, 8];
      const below = at.bottom + gap;
      const above = at.top - gap - height;
      const left = align === "end" ? at.right - width : at.left;
      const fits = below + height <= window.innerHeight - edge;
      el.style.top = `${Math.round(fits || above < edge ? below : above)}px`;
      el.style.left = `${Math.round(Math.max(edge, Math.min(left, window.innerWidth - edge - width)))}px`;
    };
    place();
    window.addEventListener("resize", place);
    // Any scrolling parent moves the button that the menu belongs to.
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, float, align]);
  // Sized to its content, so near a screen edge (an end aligned menu on a
  // phone) it could reach past the window: nudge it back to a 16px gutter.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const fit = () => {
      el.style.translate = "";
      if (getComputedStyle(el).position === "fixed") return;
      const r = el.getBoundingClientRect();
      const edge = 16;
      let dx = 0;
      // Only a popover that leaves the window moves; one that fits stays put.
      if (r.right > window.innerWidth) dx = window.innerWidth - edge - r.right;
      if (r.left + dx < 0) dx = edge - r.left;
      if (dx) el.style.translate = `${Math.round(dx)}px 0`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [open]);
  if (!open) return null;
  const cls = [
    "mc-popover",
    float ? "float" : align,
    placement === "up" && "up",
    full && "full",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      ref={ref}
      className={cls}
      role="dialog"
      aria-label={label}
      popover={float ? "manual" : undefined}
    >
      {children}
    </div>
  );
}

/** Three-dot glyph for overflow menus (now part of the icon set). */
export function MoreIcon({ size = 16 }: { size?: number }) {
  return <Icon name="more" size={size} />;
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  /** Error coloured item (Delete); the action itself still confirms. */
  danger?: boolean;
  /** Draws a divider above the item. */
  divider?: boolean;
  shortcut?: string;
  /**
   * Inert but still focusable (aria-disabled), so keyboard and screen reader
   * users reach it and hear `reason` (or `title`) as its description.
   */
  disabled?: boolean;
  /** Tooltip, e.g. why the item is disabled. */
  title?: string;
  /** A second, muted line under the label (what a role or option means). */
  description?: string;
  /** Why the item is disabled, shown under the label while `disabled`. */
  reason?: string;
}

/** Arrow key navigation between the items of a menu. */
function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const items = [
    // Disabled items (aria-disabled) stay in the loop, so their reason is heard.
    ...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
  ];
  if (items.length === 0) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : e.key === "ArrowDown"
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  items[next]?.focus();
}

/**
 * A list of menu items, for popovers that hold more than a menu. `note` is a
 * caption under the items, for example why some of them are disabled.
 */
export function Menu({
  items,
  onDone,
  note,
}: {
  items: MenuItem[];
  onDone?: () => void;
  note?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const baseId = useId();
  useEffect(() => {
    const menu = ref.current;
    (
      menu?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ??
      menu?.querySelector<HTMLElement>('[role="menuitem"]')
    )?.focus();
  }, []);
  const menu = (
    <div ref={ref} className="mc-menu" role="menu" onKeyDown={onMenuKey}>
      {items.map((item, i) => {
        const second = item.disabled && item.reason ? item.reason : item.description;
        const cls = [item.danger && "danger", second && "two-line"].filter(Boolean).join(" ");
        // The visible second line, or a hidden copy of the tooltip, describes the item.
        const descId = `${baseId}-${i}`;
        const hiddenReason = item.disabled && !second ? item.title : undefined;
        return (
          <div key={item.label}>
            {item.divider && <hr />}
            <button
              type="button"
              role="menuitem"
              className={cls || undefined}
              aria-disabled={item.disabled || undefined}
              aria-describedby={second || hiddenReason ? descId : undefined}
              title={item.title ?? (item.disabled ? item.reason : undefined)}
              onClick={() => {
                if (item.disabled) return;
                onDone?.();
                item.onSelect();
              }}
            >
              {item.icon && <Icon name={item.icon} />}
              {second ? (
                <span className="menu-text">
                  <span className="menu-label">{item.label}</span>
                  <span className="menu-desc" id={descId}>
                    {second}
                  </span>
                </span>
              ) : (
                item.label
              )}
              {hiddenReason && (
                <span className="sr-only" id={descId}>
                  {hiddenReason}
                </span>
              )}
              {item.shortcut && <span className="shortcut">{item.shortcut}</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
  if (!note) return menu;
  return (
    <>
      {menu}
      <p className="menu-note">{note}</p>
    </>
  );
}

/**
 * An overflow menu behind a "more" icon button. Focus returns to the button
 * after Escape or a pick, so a dialog opened from the menu hands focus back
 * to it when it closes.
 */
export function OverflowMenu({
  items,
  label,
  icon = "more",
  align = "end",
  size = "sm",
  note,
}: {
  items: MenuItem[];
  label: string;
  icon?: IconName;
  align?: "start" | "end";
  size?: ButtonSize;
  /** Caption under the items, e.g. why some are disabled. */
  note?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="mc-pop-wrap">
      <IconButton
        ref={trigger}
        icon={icon}
        size={size}
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      />
      <Popover
        open={open}
        onClose={(reason) => {
          setOpen(false);
          if (reason === "escape") trigger.current?.focus();
        }}
        align={align}
        float
        label={label}
      >
        <Menu
          items={items}
          note={note}
          onDone={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      </Popover>
    </div>
  );
}
