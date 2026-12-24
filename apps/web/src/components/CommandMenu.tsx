import type { Booking, EventType } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { DateTime } from "luxon";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import { api } from "../api";
import { plural, useT } from "../i18n";
import { formatDuration, timeFormat } from "../lib/time";
import { type Theme, useMe, useTheme } from "../session";
import { guestList } from "./bookings/format";
import { Icon, type IconName } from "./icons";
import { Kbd, useFocusTrap, useOverlayLayer, useToast } from "./ui";

/** A page the menu can jump to. The Shell passes the same list as its navigation. */
export interface CommandPage {
  label: string;
  to: string;
  icon: IconName;
  /** Extra words that should match (for example "profile" for Settings). */
  keywords?: string;
}

interface Command {
  id: string;
  group: "pages" | "bookings" | "eventTypes" | "actions";
  label: string;
  icon: IconName;
  meta?: string;
  keywords?: string;
  /** Shown but not runnable; `meta` then carries the reason. */
  disabled?: boolean;
  run: () => void;
}

interface Found {
  upcoming: Booking[];
  pending: Booking[];
  eventTypes: EventType[];
}

/** Lower case, accents removed, so "cafe" finds "café". */
function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Wraps the first match of `query` in <mark>. */
function highlight(label: string, query: string): ReactNode {
  if (!query) return label;
  const i = fold(label).indexOf(fold(query));
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <mark>{label.slice(i, i + query.length)}</mark>
      {label.slice(i + query.length)}
    </>
  );
}

/**
 * ⌘K / Ctrl K menu: jump to any page, find a booking or an event type, and
 * run the common actions (copy booking link, new event type, theme, sign out).
 * Rendered by the Shell; open it with `useChrome().openCommandMenu()`.
 */
export function CommandMenu({
  pages,
  initialQuery = "",
  bookingLinkReason,
  onClose,
  onSignOut,
}: {
  pages: CommandPage[];
  initialQuery?: string;
  /** Why the booking link actions are unavailable (the page has nothing to book). */
  bookingLinkReason?: string;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const me = useMe();
  const navigate = useNavigate();
  const toast = useToast();
  const [, setTheme] = useTheme();
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const [past, setPast] = useState<Booking[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useOverlayLayer(onClose);
  useFocusTrap(panelRef);

  // Bookings and event types load once per opening.
  useEffect(() => {
    let live = true;
    Promise.all([
      api.bookings("upcoming").catch(() => [] as Booking[]),
      api.bookings("pending").catch(() => [] as Booking[]),
      api.eventTypes().catch(() => [] as EventType[]),
    ]).then(([upcoming, pending, eventTypes]) => {
      if (live) setFound({ upcoming, pending, eventTypes });
    });
    return () => {
      live = false;
    };
  }, []);

  // Older bookings come from the server search, once the query is specific enough.
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) {
      setPast([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api
        .bookings("past", { q })
        .then((rows) => live && setPast(rows.slice(0, 5)))
        .catch(() => live && setPast([]));
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);

  const bookingPath = publicPath(me.organisationSlug, `/${me.username}`);
  const bookingUrl = `${window.location.origin}${bookingPath}`;
  const bookingHost = bookingUrl.replace(/^https?:\/\//, "");

  const commands = useMemo<Command[]>(() => {
    const when = (iso: string): string => {
      const dt = DateTime.fromISO(iso).setZone(me.timezone);
      const time = dt.toFormat(timeFormat(me.timeFormat === 12));
      const today = DateTime.now().setZone(me.timezone).startOf("day");
      const day = dt.startOf("day");
      if (+day === +today) return t("cmd.today", { time });
      if (+day === +today.plus({ days: 1 })) return t("cmd.tomorrow", { time });
      return dt.toFormat(`ccc d LLL ${timeFormat(me.timeFormat === 12)}`);
    };

    const close = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const list: Command[] = pages.map((p) => ({
      id: `page:${p.to}`,
      group: "pages",
      label: p.label,
      icon: p.icon,
      keywords: p.keywords,
      run: close(() => navigate(p.to)),
    }));

    const bookingCommand = (b: Booking, tab?: string): Command => {
      const guests = b.attendees.filter((a) => !a.cancelled);
      // Same title as the bookings list: the event type, then who it is with.
      const title = b.eventTypeTitle ?? b.title;
      const names = guests.map((a) => a.name || a.email);
      return {
        id: `booking:${b.uid}`,
        group: "bookings",
        label: names.length ? t("cmd.bookingWith", { title, names: guestList(t, names) }) : title,
        icon:
          b.location.kind === "phone" ? "phone" : b.location.kind === "in_person" ? "pin" : "video",
        meta: b.status === "pending" ? `${when(b.startAt)} · ${t("cmd.pending")}` : when(b.startAt),
        keywords: [b.title, ...guests.map((a) => `${a.name} ${a.email}`)].join(" "),
        run: close(() =>
          navigate(`/app/bookings?${tab ? `tab=${tab}&` : ""}open=${encodeURIComponent(b.uid)}`),
        ),
      };
    };
    if (found) {
      const seen = new Set<string>();
      for (const b of found.pending) {
        seen.add(b.uid);
        list.push(bookingCommand(b, "pending"));
      }
      for (const b of found.upcoming) {
        if (seen.has(b.uid)) continue;
        seen.add(b.uid);
        list.push(bookingCommand(b));
      }
      for (const b of past) if (!seen.has(b.uid)) list.push(bookingCommand(b, "past"));
      for (const e of found.eventTypes)
        list.push({
          id: `event:${e.id}`,
          group: "eventTypes",
          label: e.title,
          icon: "calendar",
          meta: formatDuration(t, e.durationMinutes),
          keywords: e.slug,
          run: close(() => navigate(`/app/event-types/${e.id}`)),
        });
    }

    const themeAction = (theme: Theme, key: string, icon: IconName): Command => ({
      id: `theme:${theme}`,
      group: "actions",
      label: t(key),
      icon,
      keywords: t("nav.theme"),
      run: close(() => setTheme(theme)),
    });
    list.push(
      {
        id: "action:copy-link",
        group: "actions",
        label: t("cmd.action.copyLink"),
        icon: "copy",
        meta: bookingLinkReason ?? bookingHost,
        disabled: Boolean(bookingLinkReason),
        run: close(() => {
          navigator.clipboard.writeText(bookingUrl).then(
            () => toast(t("nav.linkCopied"), "success"),
            () => toast(t("action.copyFailed"), "danger"),
          );
        }),
      },
      {
        id: "action:new-event-type",
        group: "actions",
        label: t("cmd.action.newEventType"),
        icon: "plus",
        run: close(() => navigate("/app/event-types/new")),
      },
      {
        id: "action:open-page",
        group: "actions",
        label: t("cmd.action.openPage"),
        icon: "external",
        meta: bookingLinkReason ?? bookingHost,
        disabled: Boolean(bookingLinkReason),
        run: close(() => window.open(bookingPath, "_blank", "noopener")),
      },
      themeAction("light", "cmd.action.themeLight", "sun"),
      themeAction("dark", "cmd.action.themeDark", "moon"),
      themeAction("system", "cmd.action.themeSystem", "monitor"),
      {
        id: "action:sign-out",
        group: "actions",
        label: t("cmd.action.signOut"),
        icon: "logout",
        run: close(onSignOut),
      },
    );
    return list;
  }, [
    pages,
    found,
    past,
    t,
    me,
    navigate,
    onClose,
    onSignOut,
    setTheme,
    toast,
    bookingPath,
    bookingUrl,
    bookingHost,
    bookingLinkReason,
  ]);

  const results = useMemo(() => {
    if (!q) {
      // No query: every page, the next few bookings and the actions.
      const bookings = commands.filter((c) => c.group === "bookings").slice(0, 4);
      return [
        ...commands.filter((c) => c.group === "pages"),
        ...bookings,
        ...commands.filter((c) => c.group === "actions"),
      ];
    }
    const needle = fold(q);
    const scored = commands
      .map((c) => {
        const label = fold(c.label);
        const extra = fold(`${c.keywords ?? ""} ${c.meta ?? ""}`);
        const score = label.startsWith(needle)
          ? 0
          : label.includes(` ${needle}`)
            ? 1
            : label.includes(needle)
              ? 2
              : extra.includes(needle)
                ? 3
                : -1;
        return { c, score };
      })
      .filter((x) => x.score >= 0);
    const order: Command["group"][] = ["pages", "bookings", "eventTypes", "actions"];
    return order.flatMap((g) =>
      scored
        .filter((x) => x.c.group === g)
        .sort((a, b) => a.score - b.score)
        .slice(0, g === "bookings" ? 6 : 8)
        .map((x) => x.c),
    );
  }, [commands, q]);

  // Keep the highlight on a real row and in view.
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, results.length - 1)));
  }, [results.length]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, results.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = results[active];
      if (pick && !pick.disabled) pick.run();
    }
  };

  const groupLabel: Record<Command["group"], string> = {
    pages: t("cmd.group.pages"),
    bookings: q ? t("cmd.group.bookings") : t("cmd.comingUp"),
    eventTypes: t("cmd.group.eventTypes"),
    actions: t("cmd.group.actions"),
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click mirrors the Escape key
    <div
      className="overlay cmd-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panelRef}
        className="cmd"
        role="dialog"
        aria-modal="true"
        aria-label={t("cmd.title")}
      >
        <div className="cmd-search">
          <Icon name="search" size={20} />
          <input
            value={query}
            placeholder={t("cmd.placeholder")}
            aria-label={t("cmd.placeholder")}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: the menu opens to type a query
            autoFocus
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            className="cmd-close"
            onClick={onClose}
            aria-label={t("action.close")}
            title={t("action.close")}
          >
            <Kbd>esc</Kbd>
          </button>
        </div>
        <div
          ref={listRef}
          className="cmd-list"
          id={listId}
          role="listbox"
          aria-label={t("cmd.title")}
        >
          {results.map((c, i) => (
            <div key={c.id} style={{ display: "contents" }}>
              {(i === 0 || results[i - 1]?.group !== c.group) && (
                <div className="cmd-group" role="presentation">
                  {groupLabel[c.group]}
                </div>
              )}
              <div
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                tabIndex={-1}
                aria-selected={i === active}
                aria-disabled={c.disabled || undefined}
                className={`cmd-item${i === active ? " active" : ""}${c.disabled ? " disabled" : ""}`}
                onMouseMove={() => i !== active && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => !c.disabled && c.run()}
                onKeyDown={() => {}}
              >
                <Icon name={c.icon} />
                <span className="label">{highlight(c.label, q)}</span>
                {c.meta && <span className="meta">{c.meta}</span>}
                <span className="enter">
                  <Kbd>
                    <Icon name="enter" size={12} />
                  </Kbd>
                </span>
              </div>
            </div>
          ))}
          {q && !found && <div className="cmd-empty">{t("cmd.loading")}</div>}
          {q && found && results.length === 0 && (
            <div className="cmd-empty">{t("cmd.empty", { query: q })}</div>
          )}
        </div>
        <div className="cmd-foot">
          <span className="hint">
            <Kbd>
              <Icon name="arrowUp" size={12} />
            </Kbd>
            <Kbd>
              <Icon name="arrowDown" size={12} />
            </Kbd>
            {t("cmd.hint.move")}
          </span>
          <span className="hint">
            <Kbd>
              <Icon name="enter" size={12} />
            </Kbd>
            {t("cmd.hint.open")}
          </span>
          <span className="hint">
            <Kbd>esc</Kbd>
            {t("cmd.hint.close")}
          </span>
          <span className="count" aria-live="polite">
            {plural(t, "cmd.results", results.length)}
          </span>
        </div>
      </div>
    </div>
  );
}
