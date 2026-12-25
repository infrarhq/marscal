import type { UserSummary } from "@marscal/contracts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import { Avatar, IconButton, Input, Popover, Spinner } from "../ui";

/** Search people on this instance and pick one. */
export function UserPicker({
  value,
  onChange,
  excludeId,
  id,
}: {
  value: UserSummary | null;
  onChange: (u: UserSummary | null) => void;
  excludeId?: string;
  id?: string;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<UserSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<"down" | "up">("down");

  // Open below the field, or above it when the scrolling container (a sheet
  // body, the page) has no room left underneath.
  const show = () => {
    const el = wrap.current;
    if (el && !open) {
      const rect = el.getBoundingClientRect();
      let top = 0;
      let bottom = window.innerHeight;
      for (let p = el.parentElement; p; p = p.parentElement) {
        const overflow = getComputedStyle(p).overflowY;
        if (overflow === "auto" || overflow === "scroll") {
          const box = p.getBoundingClientRect();
          top = Math.max(top, box.top);
          bottom = Math.min(bottom, box.bottom);
          break;
        }
      }
      const below = bottom - rect.bottom;
      const above = rect.top - top;
      setPlacement(below < 280 && above > below ? "up" : "down");
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setResults(null);
    const timer = setTimeout(() => {
      api.users(query.trim()).then(
        (users) => {
          if (cancelled) return;
          setFailed(false);
          setResults(users.filter((u) => u.id !== excludeId));
        },
        () => {
          if (cancelled) return;
          setFailed(true);
          setResults([]);
        },
      );
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, excludeId]);

  const options = () => [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      show();
      options()[0]?.focus();
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = options();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowUp" && i <= 0) return input.current?.focus();
    items[Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))]?.focus();
  };

  if (value) {
    return (
      <div className="av-user-chip">
        <Avatar name={value.name} image={value.image} size="sm" />
        <div className="who">
          <span className="name truncate">{value.name}</span>
          <span className="email truncate">{value.email}</span>
        </div>
        <IconButton
          icon="x"
          size="sm"
          label={t("availability.ooo.clearRedirect")}
          onClick={() => onChange(null)}
        />
      </div>
    );
  }

  return (
    <div className="mc-pop-wrap block" ref={wrap}>
      <Input
        ref={input}
        id={id}
        icon="search"
        value={query}
        placeholder={t("availability.ooo.searchPeople")}
        aria-label={t("availability.ooo.searchPeople")}
        aria-expanded={open}
        aria-haspopup="dialog"
        autoComplete="off"
        onFocus={show}
        onKeyDown={onInputKey}
        onChange={(e) => {
          setQuery(e.target.value);
          show();
        }}
      />
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        full
        placement={placement}
        label={t("availability.ooo.searchPeople")}
      >
        {results === null ? (
          <div className="av-user-state">
            <Spinner />
          </div>
        ) : results.length === 0 ? (
          <div className="av-user-state" role={failed ? "alert" : "status"}>
            {failed ? t("availability.ooo.searchFailed") : t("availability.ooo.noPeople")}
          </div>
        ) : (
          <ul className="av-user-results" ref={list} onKeyDown={onListKey}>
            {results.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(u);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <Avatar name={u.name} image={u.image} size="sm" />
                  <span className="who">
                    <span className="name truncate">{u.name}</span>
                    <span className="email truncate">{u.email}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
    </div>
  );
}
