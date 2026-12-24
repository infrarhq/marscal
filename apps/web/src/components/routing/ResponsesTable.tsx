import type { EventType, Question, RoutingResponse } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type KeyboardEvent, useMemo, useState } from "react";
import { api } from "../../api";
import { plural, type TFunction, useDateTime, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { Icon, type IconName } from "../icons";
import {
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  Inspector,
  RefetchLine,
  SearchInput,
  Skeleton,
  StatStrip,
  StatTile,
  useLoad,
} from "../ui";
import { answerText } from "./model";

export const RESPONSE_LIMIT = 500;

export interface Destination {
  key: string;
  kind: "event" | "url" | "message" | "none";
  icon: IconName;
  label: string;
  detail?: string;
  /** Where the guest was sent, with the prefilled answers. */
  href?: string;
}

/** Where a response went, named after the event type when we can tell. */
export function destinationOf(
  t: TFunction,
  routedTo: Record<string, unknown>,
  eventTypes: EventType[],
): Destination {
  if (routedTo.type === "redirect" && typeof routedTo.url === "string") {
    const url = routedTo.url;
    const path = url.split("?")[0] ?? url;
    const event =
      (typeof routedTo.eventTypeId === "string"
        ? eventTypes.find((e) => e.id === routedTo.eventTypeId)
        : undefined) ?? eventTypes.find((e) => e.bookingPath === path);
    if (event)
      return {
        key: `event:${event.id}`,
        kind: "event",
        icon: "calendar",
        label: event.title,
        detail: t("forms.responses.booked"),
        href: url,
      };
    if (path.startsWith("/"))
      return {
        key: `event:${path}`,
        kind: "event",
        icon: "calendar",
        label: path,
        detail: t("forms.responses.booked"),
        href: url,
      };
    return {
      key: `url:${url}`,
      kind: "url",
      icon: "external",
      label: url.replace(/^https?:\/\//, ""),
      detail: t("forms.responses.redirect"),
      href: url,
    };
  }
  if (routedTo.type === "message" && typeof routedTo.message === "string")
    return {
      key: `message:${routedTo.message}`,
      kind: "message",
      icon: "info",
      label: t("forms.responses.message"),
      detail: routedTo.message,
    };
  return { key: "none", kind: "none", icon: "minus", label: t("state.none") };
}

interface Row {
  response: RoutingResponse;
  destination: Destination;
}

/**
 * Responses of a form, newest first, with search, a destination filter and
 * the open response. Loads only once `enabled` (the Responses tab was opened).
 */
export function useResponses(
  formId: string | undefined,
  enabled: boolean,
  eventTypes: EventType[],
  openId: string | null,
) {
  const t = useT();
  const load = useLoad(
    () => (formId && enabled ? api.routingResponses(formId) : Promise.resolve(undefined)),
    [formId, enabled],
  );
  const [query, setQuery] = useState("");
  const [dest, setDest] = useState("all");

  const all = useMemo<Row[]>(
    () =>
      [...(load.data ?? [])]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((response) => ({
          response,
          destination: destinationOf(t, response.routedTo, eventTypes),
        })),
    [load.data, eventTypes, t],
  );
  const destinations = useMemo(() => {
    const counts = new Map<string, { destination: Destination; count: number }>();
    for (const row of all) {
      const entry = counts.get(row.destination.key);
      if (entry) entry.count += 1;
      else counts.set(row.destination.key, { destination: row.destination, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count);
  }, [all]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((row) => {
      if (dest !== "all" && row.destination.key !== dest) return false;
      if (!q) return true;
      const haystack = [
        row.destination.label,
        row.destination.detail ?? "",
        ...Object.values(row.response.response).map((v) => answerText(t, v)),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [all, dest, query, t]);
  const selectedIndex = openId ? rows.findIndex((r) => r.response.id === openId) : -1;
  const selected =
    selectedIndex >= 0
      ? rows[selectedIndex]
      : openId
        ? all.find((r) => r.response.id === openId)
        : undefined;

  return {
    ...load,
    all,
    rows,
    destinations,
    query,
    setQuery,
    dest,
    setDest,
    selected,
    selectedIndex,
  };
}

export type ResponsesState = ReturnType<typeof useResponses>;

function useWhen() {
  const me = useMe();
  const dt = useDateTime();
  return (iso: string, withYear = true) =>
    dt(iso, me.timezone).toFormat(
      `${withYear ? "d LLL yyyy" : "ccc d LLL"}, ${timeFormat(me.timeFormat === 12)}`,
    );
}

/** The responses list: destination figures, search and filter, and the table. */
export function ResponsesView({
  state,
  fields,
  publicUrl,
  total,
  onOpen,
}: {
  state: ResponsesState;
  fields: Question[];
  publicUrl: string;
  /** Stored response count; the list itself stops at the latest 500. */
  total: number;
  onOpen: (id: string | null) => void;
}) {
  const t = useT();
  const when = useWhen();
  const { data, error, loading, reload, all, rows, destinations, query, dest, selected } = state;

  if (error && !data)
    return <ErrorNote title={t("forms.responses.loadError")} error={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="stack-lg" aria-busy="true">
        <StatStrip columns={3}>
          <StatTile label={<Skeleton height={12} width={80} />} value={undefined} loading />
          <StatTile label={<Skeleton height={12} width={80} />} value={undefined} loading />
          <StatTile label={<Skeleton height={12} width={80} />} value={undefined} loading />
        </StatStrip>
        <div className="card rf-resp-skeleton">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="rf-resp-skeleton-row">
              <Skeleton height={14} width={120} />
              <Skeleton height={14} width={160} />
              <Skeleton height={14} width="40%" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (all.length === 0) {
    return (
      <div className="card">
        <Empty
          icon="list"
          title={t("forms.responses.empty")}
          action={<CopyButton text={publicUrl} label={t("action.copyLink")} size="md" />}
          secondaryAction={
            <a href={publicUrl} target="_blank" rel="noreferrer" className={buttonClass()}>
              <Icon name="external" size={16} />
              {t("forms.openPublic")}
            </a>
          }
        >
          {t("forms.responses.emptyBody")}
        </Empty>
      </div>
    );
  }

  const columns = fields.slice(0, 2);
  const more = Math.max(0, fields.length - columns.length);
  // Answers this response has beyond the visible columns, so "+N more" is true per row.
  const rest = (r: RoutingResponse) =>
    fields.slice(columns.length).filter((f) => answerText(t, r.response[f.id])).length;
  const tiles = destinations.slice(0, 3);
  const focusRow = (id: string) =>
    document.querySelector<HTMLButtonElement>(`[data-response="${id}"]`)?.focus();
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const target = e.key === "ArrowDown" ? rows[i + 1] : e.key === "ArrowUp" ? rows[i - 1] : null;
    if (!target) return;
    e.preventDefault();
    if (selected) onOpen(target.response.id);
    focusRow(target.response.id);
  };

  return (
    <div className="stack-lg rf-resp">
      <StatStrip columns={tiles.length + 1}>
        <StatTile
          label={t("forms.responses.total")}
          value={Math.max(total, all.length)}
          note={all.length >= RESPONSE_LIMIT ? t("forms.responses.limit") : undefined}
        />
        {tiles.map(({ destination, count }) => {
          const on = dest === destination.key;
          const name =
            destination.kind === "message" && destination.detail
              ? destination.detail
              : destination.label;
          return (
            <button
              key={destination.key}
              type="button"
              className={`stat rf-dest-tile${on ? " on" : ""}`}
              aria-pressed={on}
              title={on ? t("forms.responses.showAll") : t("forms.responses.filterTo", { name })}
              onClick={() => state.setDest(on ? "all" : destination.key)}
            >
              <span className="label rf-tile-label">
                <Icon name={destination.icon} size={12} />
                <span className="truncate">{name}</span>
              </span>
              <span className="value-row">
                <span className="value">{count}</span>
              </span>
            </button>
          );
        })}
      </StatStrip>

      <div className="rf-toolbar">
        <SearchInput
          value={query}
          onChange={(e) => state.setQuery(e.target.value)}
          placeholder={t("forms.responses.search")}
          aria-label={t("forms.responses.search")}
          className="rf-search"
        />
        <select
          className="rf-filter"
          value={dest}
          aria-label={t("forms.responses.routedTo")}
          onChange={(e) => state.setDest(e.target.value)}
        >
          <option value="all">{t("forms.responses.allDestinations")}</option>
          {destinations.map(({ destination, count }) => (
            <option key={destination.key} value={destination.key}>
              {`${destination.kind === "message" && destination.detail ? destination.detail : destination.label} (${count})`}
            </option>
          ))}
        </select>
        <span className="grow" />
        <span className="muted small nowrap rf-count">
          {rows.length === all.length
            ? plural(t, "forms.responses.count", all.length)
            : plural(t, "forms.responses.countFiltered", all.length, { shown: rows.length })}
        </span>
        <Button size="sm" variant="ghost" icon="refresh" loading={loading} onClick={reload}>
          {t("action.refresh")}
        </Button>
      </div>

      {error ? (
        <ErrorNote title={t("forms.responses.loadError")} error={error} onRetry={reload} />
      ) : null}

      {rows.length === 0 ? (
        <div className="card">
          <Empty
            kind="filtered"
            title={t("forms.responses.noMatch")}
            action={
              <Button
                size="sm"
                onClick={() => {
                  state.setQuery("");
                  state.setDest("all");
                }}
              >
                {t("forms.responses.clearFilters")}
              </Button>
            }
          />
        </div>
      ) : (
        <div className="card table-wrap rf-resp-card">
          <RefetchLine active={loading} />
          <table className="table rf-resp-table">
            <thead>
              <tr>
                <th>{t("forms.responses.submitted")}</th>
                <th>{t("forms.responses.routedTo")}</th>
                {columns.map((c) => (
                  <th key={c.id} className="rf-col-answer">
                    {c.label}
                  </th>
                ))}
                {more > 0 && (
                  <th className="rf-col-more">
                    <span className="sr-only">{t("forms.responses.moreAnswers")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const r = row.response;
                const isOpen = selected?.response.id === r.id;
                return (
                  <tr
                    key={r.id}
                    className={`clickable${isOpen ? " selected" : ""}`}
                    onClick={() => onOpen(isOpen ? null : r.id)}
                  >
                    <td className="rf-col-when">
                      <button
                        type="button"
                        className="rf-row-open"
                        data-response={r.id}
                        aria-pressed={isOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(isOpen ? null : r.id);
                        }}
                        onKeyDown={(e) => onKey(e, i)}
                        title={DateTime.fromISO(r.createdAt).toISO() ?? undefined}
                      >
                        {when(r.createdAt)}
                      </button>
                    </td>
                    <td className="rf-col-dest">
                      <span className="rf-dest">
                        <Icon name={row.destination.icon} size={14} />
                        <span className="truncate">{row.destination.label}</span>
                      </span>
                      {row.destination.detail && (
                        <span className="rf-dest-detail truncate">{row.destination.detail}</span>
                      )}
                    </td>
                    {columns.map((c) => {
                      const text = answerText(t, r.response[c.id]);
                      return (
                        <td key={c.id} className="rf-col-answer">
                          {text ? (
                            <span className="truncate" title={text}>
                              {text}
                            </span>
                          ) : (
                            <span className="muted">{t("forms.responses.noAnswerShort")}</span>
                          )}
                        </td>
                      );
                    })}
                    {more > 0 && (
                      <td className="rf-col-more muted">
                        {rest(r) > 0 ? t("forms.responses.more", { count: rest(r) }) : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** One response in the docked inspector: destination first, then every answer. */
export function ResponseInspector({
  state,
  fields,
  onOpen,
}: {
  state: ResponsesState;
  fields: Question[];
  onOpen: (id: string | null) => void;
}) {
  const t = useT();
  const when = useWhen();
  const { selected, selectedIndex, rows } = state;
  if (!selected) return null;
  const r = selected.response;
  const d = selected.destination;
  const known = new Set(fields.map((f) => f.id));
  const removed = Object.keys(r.response).filter((k) => !known.has(k));
  const prev = selectedIndex > 0 ? rows[selectedIndex - 1] : undefined;
  const next = selectedIndex >= 0 ? rows[selectedIndex + 1] : undefined;

  const value = (v: unknown) => {
    if (Array.isArray(v) && v.length)
      return (
        <span className="rf-chips">
          {v.map((x) => (
            <Badge key={String(x)}>{String(x)}</Badge>
          ))}
        </span>
      );
    const text = answerText(t, v);
    return text ? (
      <span className="rf-answer-text">{text}</span>
    ) : (
      <span className="muted">{t("forms.responses.noAnswer")}</span>
    );
  };

  return (
    <Inspector
      label={t("forms.responses.inspectorLabel", { when: when(r.createdAt) })}
      onClose={() => onOpen(null)}
      position={selectedIndex >= 0 ? { index: selectedIndex + 1, total: rows.length } : undefined}
      onPrevious={prev ? () => onOpen(prev.response.id) : undefined}
      onNext={next ? () => onOpen(next.response.id) : undefined}
      footer={
        d.href ? (
          <a href={d.href} target="_blank" rel="noreferrer" className={buttonClass({ size: "sm" })}>
            <Icon name="external" size={14} />
            {d.kind === "event" ? t("forms.responses.openBooking") : t("forms.responses.openLink")}
          </a>
        ) : undefined
      }
    >
      <div className="rf-insp">
        <div className="stack-sm">
          <span className="overline">{t("forms.responses.submitted")}</span>
          <span className="figure-m">{when(r.createdAt)}</span>
        </div>
        <div className="rf-insp-dest">
          <span className="icon-tile">
            <Icon name={d.icon} size={16} />
          </span>
          <div className="rf-insp-dest-text">
            <span className="muted small">{t("forms.responses.routedTo")}</span>
            <span className="strong">{d.label}</span>
            {d.detail && <span className="muted small rf-clamp">{d.detail}</span>}
          </div>
        </div>
        <div className="stack">
          <span className="overline">{t("forms.responses.answers")}</span>
          {fields.length === 0 ? (
            <p className="muted small">{t("forms.responses.noQuestions")}</p>
          ) : (
            <dl className="rf-answers">
              {fields.map((f) => (
                <div key={f.id}>
                  <dt>{f.label}</dt>
                  <dd>{value(r.response[f.id])}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {removed.length > 0 && (
          <div className="stack">
            <span className="overline">{t("forms.responses.removed")}</span>
            <dl className="rf-answers removed">
              {removed.map((k) => (
                <div key={k}>
                  <dt className="mono">{k}</dt>
                  <dd>{value(r.response[k])}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </Inspector>
  );
}
