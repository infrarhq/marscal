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
import { useT } from "../../i18n";
import { timeFormat, timeZones, zoneLabel } from "../../lib/time";
import { useSession } from "../../session";
import { Icon } from "../icons";
import { Popover } from "./menus";

/** The current time in `zone`, refreshed every minute while `active`. */
function useZoneNow(zone: string, hour12: boolean, active: boolean): string {
  // Re-rendering every minute is enough: the time is read during render.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      // Wake up just after the next minute starts.
      timer = setTimeout(
        () => {
          setTick((n) => n + 1);
          schedule();
        },
        60_000 - (Date.now() % 60_000) + 50,
      );
    };
    schedule();
    return () => clearTimeout(timer);
  }, [active]);
  if (!active || !zone) return "";
  const now = DateTime.now().setZone(zone);
  return now.isValid ? now.toFormat(timeFormat(hour12)) : "";
}

/**
 * Searchable time zone picker: type a city, region or offset. The trigger
 * shows "Europe/Rome (GMT+02:00)"; `showNow` shows "Europe/Rome · 09:05 now"
 * instead (12 or 24 hour clock from the signed in user, or `hour12`), and
 * `formatValue` replaces the trigger label entirely.
 */
export function TimeZoneSelect({
  value,
  onChange,
  disabled,
  id,
  showNow,
  hour12,
  formatValue,
  placement = "down",
}: {
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
  id?: string;
  /** Append the current local time in the selected zone to the trigger. */
  showNow?: boolean;
  /** 12 hour clock for `showNow`; defaults to the signed in user's preference. */
  hour12?: boolean;
  /** Custom trigger label for the selected zone, e.g. `(z) => z.replaceAll("_", " ")`. */
  formatValue?: (zone: string) => ReactNode;
  /** Open the list above the trigger (for pickers at the bottom of a panel). */
  placement?: "down" | "up";
}) {
  const t = useT();
  const { me } = useSession();
  const clock12 = hour12 ?? me?.timeFormat === 12;
  const now = useZoneNow(value, clock12, Boolean(showNow && value && !formatValue));
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const options = useMemo(() => {
    const zones = timeZones();
    if (value && !zones.includes(value)) zones.unshift(value);
    return zones.map((zone) => ({
      zone,
      label: zoneLabel(zone),
      search: zoneLabel(zone).toLowerCase(),
    }));
  }, [value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replaceAll("_", " ");
    return q ? options.filter((o) => o.search.includes(q)) : options;
  }, [options, query]);

  const openList = () => {
    setQuery("");
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.zone === value),
      ),
    );
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (zone: string) => {
    onChange(zone);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = filtered[active];
      if (pick) choose(pick.zone);
    }
  };

  return (
    <div className="mc-pop-wrap block">
      <button
        id={id}
        type="button"
        className="mc-combo-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openList())}
      >
        <span className="truncate">
          {!value
            ? t("availability.tz.choose")
            : formatValue
              ? formatValue(value)
              : showNow && now
                ? t("time.zoneNow", { zone: value.replaceAll("_", " "), time: now })
                : zoneLabel(value)}
        </span>
        <Icon name="chevronDown" size={14} />
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        full
        placement={placement}
        label={t("time.timezone")}
      >
        <input
          // biome-ignore lint/a11y/noAutofocus: the picker opens on purpose to search
          autoFocus
          value={query}
          placeholder={t("availability.tz.search")}
          aria-label={t("availability.tz.search")}
          aria-controls={listId}
          role="combobox"
          aria-expanded="true"
          aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div ref={listRef} id={listId} className="mc-combo-list" role="listbox">
          {filtered.map((o, i) => (
            <div
              key={o.zone}
              tabIndex={-1}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={o.zone === value}
              className={`mc-combo-opt${i === active ? " active" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o.zone);
              }}
            >
              <span className="truncate">{o.label}</span>
              {o.zone === value && <Icon name="check" size={14} />}
            </div>
          ))}
        </div>
        {filtered.length === 0 && <div className="mc-combo-empty">{t("availability.tz.none")}</div>}
      </Popover>
    </div>
  );
}
