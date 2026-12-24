import type { EventType, Question, Route, RouteAction, RouteCondition } from "@marscal/contracts";
import { Fragment, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { type TFunction, useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useMe } from "../../session";
import { Icon, type IconName } from "../icons";
import { newId } from "../teams/util";
import {
  Alert,
  Button,
  ErrorNote,
  IconButton,
  type MenuItem,
  OverflowMenu,
  Segmented,
} from "../ui";
import {
  conditionValues,
  isHttpUrl,
  isMultiValue,
  newCondition,
  normalizeValue,
  type Op,
  opLabel,
  opsFor,
} from "./model";

export const MAX_ROUTES = 50;

/** Event types are loading (true), failed to load ("failed"), or known (false). */
export type EventsPending = boolean | "failed";
export const MAX_CONDITIONS = 20;

/** "Sales Italia · round robin · 30 min" for an event type. */
export function useEventMeta() {
  const t = useT();
  const me = useMe();
  return (e: EventType) => {
    const parts: string[] = [];
    if (e.teamId) {
      parts.push(me.teams.find((team) => team.id === e.teamId)?.name ?? t("forms.routing.team"));
      if (e.schedulingType !== "personal") parts.push(t(`forms.scheduling.${e.schedulingType}`));
    }
    parts.push(formatDuration(t, e.durationMinutes));
    return parts.join(" · ");
  };
}

/** Icon, verb and object of an action, for summaries and the Try a guest result. */
export function describeAction(
  t: TFunction,
  action: RouteAction,
  eventTypes: EventType[],
  /** Event types are still loading (or failed): do not call a set one missing. */
  pending: EventsPending = false,
): { icon: IconName; verb: string; label: string; event?: EventType; missing?: boolean } {
  if (action.type === "event_type") {
    const event = eventTypes.find((e) => e.id === action.eventTypeId);
    const waiting = pending && !event && !!action.eventTypeId;
    return {
      icon: "calendar",
      verb: t("forms.summary.book"),
      label: event
        ? event.title
        : waiting
          ? pending === "failed"
            ? t("forms.routing.eventNotLoaded")
            : t("state.loading")
          : action.eventTypeId
            ? t("forms.routing.unknownEvent")
            : t("forms.routing.pickEvent"),
      event,
      missing: !event && !waiting,
    };
  }
  if (action.type === "url")
    return {
      icon: "external",
      verb: t("forms.summary.redirect"),
      label: action.url.trim().replace(/^https?:\/\//, "") || t("forms.routing.noUrl"),
      missing: !action.url.trim(),
    };
  return {
    icon: "info",
    verb: t("forms.summary.message"),
    label: action.message.trim() || t("forms.routing.noMessage"),
    missing: !action.message.trim(),
  };
}

/** The destination as a chip: icon, title and quiet meta. */
function DestinationToken({
  action,
  eventTypes,
  pending,
}: {
  action: RouteAction;
  eventTypes: EventType[];
  pending: EventsPending;
}) {
  const t = useT();
  const eventMeta = useEventMeta();
  const d = describeAction(t, action, eventTypes, pending);
  const unknown = action.type === "event_type" && action.eventTypeId && !d.event;
  return (
    <span
      className={`rf-token dest${action.type === "url" ? " url" : ""}${action.type === "message" ? " message" : ""}${d.missing ? (unknown ? " invalid" : " blank") : ""}`}
    >
      <Icon name={d.icon} size={14} />
      <span className="rf-token-text">{d.label}</span>
      {d.event && <span className="rf-token-meta">{eventMeta(d.event)}</span>}
    </span>
  );
}

/** One route as a sentence: If Field is Value and ... then book Event. */
function RouteSentence({
  route,
  fields,
  eventTypes,
  pending,
}: {
  route: Route;
  fields: Question[];
  eventTypes: EventType[];
  pending: EventsPending;
}) {
  const t = useT();
  const d = describeAction(t, route.action, eventTypes);
  return (
    <span className="rf-sentence">
      <span className="rf-line">
        {route.conditions.length === 0 ? (
          <span className="rf-kw strong-kw">{t("forms.summary.always")}</span>
        ) : (
          <>
            <span className="rf-kw">{t("forms.routing.if")}</span>
            {route.conditions.map((c, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id
              <Fragment key={k}>
                {k > 0 && <span className="rf-kw">{t("forms.routing.and")}</span>}
                <ConditionTokens condition={c} fields={fields} />
              </Fragment>
            ))}
          </>
        )}
      </span>
      <span className="rf-line">
        <span className="rf-kw">{d.verb}</span>
        <DestinationToken action={route.action} eventTypes={eventTypes} pending={pending} />
      </span>
    </span>
  );
}

function ConditionTokens({ condition, fields }: { condition: RouteCondition; fields: Question[] }) {
  const t = useT();
  const field = fields.find((f) => f.id === condition.fieldId);
  const values = conditionValues(condition);
  return (
    <>
      <span className={`rf-token${field ? "" : " invalid"}`}>
        {field ? field.label : t("forms.routing.missingField")}
      </span>
      <span className="rf-op">{opLabel(t, condition.op, field?.type)}</span>
      {field?.type !== "checkbox" &&
        (values.length === 0 ? (
          <span className="rf-token blank">{t("forms.summary.noValue")}</span>
        ) : (
          values.map((v, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: values may repeat while typing
            <Fragment key={i}>
              {i > 0 && <span className="rf-op">{t("forms.summary.or")}</span>}
              <span className="rf-token value">{v}</span>
            </Fragment>
          ))
        ))}
    </>
  );
}

function OptionPicker({
  options,
  value,
  onChange,
  label,
}: {
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
  label: string;
}) {
  return (
    <fieldset className="option-picker" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <label key={o} className={`option-pill ${on ? "on" : ""}`}>
            <input
              type="checkbox"
              checked={on}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? options.filter((x) => x === o || value.includes(x))
                    : value.filter((x) => x !== o),
                )
              }
            />
            {on && <Icon name="check" size={12} />}
            {o}
          </label>
        );
      })}
    </fieldset>
  );
}

function ConditionRow({
  condition,
  fields,
  onChange,
  onRemove,
  showErrors,
}: {
  condition: RouteCondition;
  fields: Question[];
  onChange: (c: RouteCondition) => void;
  onRemove: () => void;
  /** Mark empty values once a save was attempted, not while composing. */
  showErrors: boolean;
}) {
  const t = useT();
  const field = fields.find((f) => f.id === condition.fieldId);
  const ops = opsFor(field?.type);
  const multi = isMultiValue(condition.op, field?.type);

  const setField = (fieldId: string) => {
    const next = fields.find((f) => f.id === fieldId);
    const nextOps = opsFor(next?.type);
    const op = nextOps.includes(condition.op) ? condition.op : (nextOps[0] ?? "equals");
    onChange({ fieldId, op, value: normalizeValue(condition.value, op, next) });
  };
  const setOp = (op: Op) =>
    onChange({ ...condition, op, value: normalizeValue(condition.value, op, field) });

  let valueInput: ReactNode = null;
  if (!field) {
    valueInput = null;
  } else if (field.type === "checkbox") {
    valueInput = null;
  } else if (field.options && multi) {
    valueInput = (
      <OptionPicker
        options={field.options}
        value={Array.isArray(condition.value) ? condition.value : []}
        label={t("forms.routing.value")}
        onChange={(value) => onChange({ ...condition, value })}
      />
    );
  } else if (field.options) {
    valueInput = (
      <select
        value={typeof condition.value === "string" ? condition.value : ""}
        aria-label={t("forms.routing.value")}
        aria-invalid={(showErrors && !condition.value) || undefined}
        onChange={(e) => onChange({ ...condition, value: e.target.value })}
      >
        <option value="" disabled>
          {t("forms.routing.pickOption")}
        </option>
        {field.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else {
    valueInput = (
      <input
        type={field.type === "number" ? "number" : "text"}
        value={typeof condition.value === "string" ? condition.value : condition.value.join(", ")}
        placeholder={t("forms.routing.valuePlaceholder")}
        aria-label={t("forms.routing.value")}
        aria-invalid={(showErrors && !conditionValues(condition).length) || undefined}
        onChange={(e) => onChange({ ...condition, value: e.target.value })}
      />
    );
  }

  const shape =
    field?.type === "checkbox" || !field ? " no-value" : multi && field.options ? " multi" : "";
  return (
    <div className={`cond-row${shape}`}>
      <select
        value={condition.fieldId}
        aria-label={t("forms.routing.field")}
        aria-invalid={!field || undefined}
        onChange={(e) => setField(e.target.value)}
      >
        {!field && (
          <option value={condition.fieldId} disabled>
            {condition.fieldId ? t("forms.routing.missingField") : t("forms.routing.pickField")}
          </option>
        )}
        {fields.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label || f.id}
          </option>
        ))}
      </select>
      <select
        value={condition.op}
        aria-label={t("forms.routing.operator")}
        onChange={(e) => setOp(e.target.value as Op)}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {opLabel(t, op, field?.type)}
          </option>
        ))}
      </select>
      {valueInput !== null && <div className="cond-value">{valueInput}</div>}
      <IconButton
        icon="x"
        size="sm"
        className="cond-remove"
        onClick={onRemove}
        label={t("forms.routing.removeCondition")}
      />
    </div>
  );
}

/** What happens next: book an event type, redirect to a URL or show a message. */
export function ActionEditor({
  action,
  onChange,
  eventTypes,
  showErrors = false,
  pending = false,
}: {
  action: RouteAction;
  onChange: (a: RouteAction) => void;
  eventTypes: EventType[];
  /** Mark an empty destination once a save was attempted. */
  showErrors?: boolean;
  /** Event types are still loading or failed to load. */
  pending?: EventsPending;
}) {
  const t = useT();
  const me = useMe();
  const personal = eventTypes.filter((e) => e.teamId === null);
  const teamIds = [...new Set(eventTypes.map((e) => e.teamId).filter((id): id is string => !!id))];
  const teamLabel = (id: string) =>
    me.teams.find((team) => team.id === id)?.name ?? t("forms.routing.team");
  const missing =
    !pending &&
    action.type === "event_type" &&
    action.eventTypeId &&
    !eventTypes.some((e) => e.id === action.eventTypeId);
  const waiting =
    pending &&
    action.type === "event_type" &&
    action.eventTypeId &&
    !eventTypes.some((e) => e.id === action.eventTypeId);
  const option = (e: EventType) => (
    <option key={e.id} value={e.id}>
      {`${e.title} · ${formatDuration(t, e.durationMinutes)}`}
    </option>
  );

  const setType = (type: RouteAction["type"]) => {
    if (type === action.type) return;
    if (type === "event_type") onChange({ type, eventTypeId: "" });
    else if (type === "url") onChange({ type, url: "" });
    else onChange({ type, message: "" });
  };

  return (
    <div className="action-editor">
      <Segmented<RouteAction["type"]>
        size="sm"
        value={action.type}
        onChange={setType}
        label={t("forms.routing.actionType")}
        options={[
          { value: "event_type", label: t("forms.action.short.event_type") },
          { value: "url", label: t("forms.action.short.url") },
          { value: "message", label: t("forms.action.short.message") },
        ]}
      />
      {action.type === "event_type" && (
        <select
          value={action.eventTypeId}
          aria-label={t("forms.routing.eventType")}
          aria-invalid={(showErrors && !action.eventTypeId) || !!missing || undefined}
          onChange={(e) => onChange({ type: "event_type", eventTypeId: e.target.value })}
        >
          <option value="" disabled>
            {eventTypes.length || pending
              ? t("forms.routing.pickEvent")
              : t("forms.routing.noEvents")}
          </option>
          {waiting && (
            <option value={action.eventTypeId} disabled>
              {pending === "failed" ? t("forms.routing.eventNotLoaded") : t("state.loading")}
            </option>
          )}
          {missing && (
            <option value={action.eventTypeId} disabled>
              {t("forms.routing.unknownEvent")}
            </option>
          )}
          {personal.length > 0 && (
            <optgroup label={t("forms.routing.personal")}>{personal.map(option)}</optgroup>
          )}
          {teamIds.map((id) => (
            <optgroup key={id} label={teamLabel(id)}>
              {eventTypes.filter((e) => e.teamId === id).map(option)}
            </optgroup>
          ))}
        </select>
      )}
      {action.type === "event_type" && !pending && eventTypes.length === 0 && (
        <p className="muted small">
          {t("forms.routing.noEventsHint")}{" "}
          <Link to="/app/event-types/new">{t("forms.routing.createEvent")}</Link>
        </p>
      )}
      {action.type === "url" && (
        <input
          type="url"
          inputMode="url"
          value={action.url}
          placeholder="https://example.com/contact"
          aria-label={t("forms.routing.url")}
          aria-invalid={(showErrors && !isHttpUrl(action.url)) || undefined}
          onChange={(e) => onChange({ type: "url", url: e.target.value })}
        />
      )}
      {action.type === "message" && (
        <textarea
          value={action.message}
          rows={2}
          maxLength={2000}
          placeholder={t("forms.routing.messagePlaceholder")}
          aria-label={t("forms.routing.message")}
          aria-invalid={(showErrors && !action.message.trim()) || undefined}
          onChange={(e) => onChange({ type: "message", message: e.target.value })}
        />
      )}
    </div>
  );
}

export function ProblemList({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <ul className="rf-card-problems">
      {messages.map((m) => (
        <li key={m}>
          <Icon name="alertCircle" size={14} />
          <span>{m}</span>
        </li>
      ))}
    </ul>
  );
}

function RouteCard({
  route,
  index,
  count,
  fields,
  eventTypes,
  open,
  onOpen,
  onClose,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
  problems,
  canDuplicate,
  pending,
}: {
  route: Route;
  index: number;
  count: number;
  fields: Question[];
  eventTypes: EventType[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: (patch: Partial<Route>) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  problems: string[];
  canDuplicate: boolean;
  pending: EventsPending;
}) {
  const t = useT();
  const n = index + 1;
  const shadowing = route.conditions.length === 0 && index < count - 1;
  const menu: MenuItem[] = [
    { label: t("action.edit"), icon: "edit", onSelect: onOpen },
    {
      label: t("forms.routing.moveUp"),
      icon: "arrowUp",
      onSelect: () => onMove(-1),
      disabled: index === 0,
      reason: index === 0 ? t("forms.routing.alreadyFirst") : undefined,
    },
    {
      label: t("forms.routing.moveDown"),
      icon: "arrowDown",
      onSelect: () => onMove(1),
      disabled: index === count - 1,
      reason: index === count - 1 ? t("forms.routing.alreadyLast") : undefined,
    },
    {
      label: t("action.duplicate"),
      icon: "copy",
      onSelect: onDuplicate,
      disabled: !canDuplicate,
      reason: canDuplicate ? undefined : t("forms.routing.limitRoutes", { max: MAX_ROUTES }),
    },
    {
      label: t("forms.routing.removeRoute"),
      icon: "trash",
      danger: true,
      divider: true,
      onSelect: onRemove,
    },
  ];

  if (!open) {
    return (
      <div className={`rf-card${problems.length ? " invalid" : ""}`}>
        <button type="button" className="rf-card-summary" aria-expanded={false} onClick={onOpen}>
          <span className="sr-only">{t("forms.routing.editRoute", { n })}</span>
          <RouteSentence route={route} fields={fields} eventTypes={eventTypes} pending={pending} />
          {shadowing && (
            <span className="rf-card-note warning">
              <Icon name="alert" size={14} />
              {t("forms.routing.shadows")}
            </span>
          )}
        </button>
        <ProblemList messages={problems} />
        <span className="rf-card-menu">
          <OverflowMenu label={t("forms.routing.routeActions", { n })} items={menu} />
        </span>
      </div>
    );
  }

  const conditions = route.conditions;
  return (
    <section
      className={`rf-card open${problems.length ? " invalid" : ""}`}
      aria-label={t("forms.routing.routeN", { n })}
    >
      <div className="rf-card-head">
        <span className="overline">{t("forms.routing.routeN", { n })}</span>
        <span className="grow" />
        <IconButton
          icon="arrowUp"
          size="sm"
          label={t("forms.routing.moveUp")}
          title={index === 0 ? t("forms.routing.alreadyFirst") : t("forms.routing.moveUp")}
          disabled={index === 0}
          onClick={() => onMove(-1)}
        />
        <IconButton
          icon="arrowDown"
          size="sm"
          label={t("forms.routing.moveDown")}
          title={index === count - 1 ? t("forms.routing.alreadyLast") : t("forms.routing.moveDown")}
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        />
        <IconButton
          icon="trash"
          size="sm"
          label={t("forms.routing.removeRoute")}
          onClick={onRemove}
        />
        <Button size="sm" onClick={onClose}>
          {t("action.done")}
        </Button>
      </div>
      <div className="rf-block">
        <span className="rf-kw lead">{t("forms.routing.if")}</span>
        {conditions.length === 0 ? (
          <p className="muted small">{t("forms.routing.always")}</p>
        ) : (
          <div className="rf-conds">
            {conditions.map((c, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id and are edited in place
              <Fragment key={`${route.id}-${k}`}>
                {k > 0 && <span className="rf-and">{t("forms.routing.and")}</span>}
                <ConditionRow
                  condition={c}
                  fields={fields}
                  onChange={(next) =>
                    onChange({ conditions: conditions.map((x, m) => (m === k ? next : x)) })
                  }
                  onRemove={() => onChange({ conditions: conditions.filter((_, m) => m !== k) })}
                  showErrors={problems.length > 0}
                />
              </Fragment>
            ))}
          </div>
        )}
        {fields.length > 0 && (
          <div>
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              disabled={conditions.length >= MAX_CONDITIONS}
              title={
                conditions.length >= MAX_CONDITIONS
                  ? t("forms.routing.limitConditions", { max: MAX_CONDITIONS })
                  : undefined
              }
              onClick={() => onChange({ conditions: [...conditions, newCondition(fields[0])] })}
            >
              {t("forms.routing.addCondition")}
            </Button>
          </div>
        )}
      </div>
      <div className="rf-block">
        <span className="rf-kw lead">{t("forms.routing.then")}</span>
        <ActionEditor
          action={route.action}
          eventTypes={eventTypes}
          onChange={(action) => onChange({ action })}
          showErrors={problems.length > 0}
          pending={pending}
        />
      </div>
      <ProblemList messages={problems} />
    </section>
  );
}

function OtherwiseCard({
  fallback,
  onChange,
  eventTypes,
  problems,
  pending,
}: {
  fallback: RouteAction;
  onChange: (a: RouteAction) => void;
  eventTypes: EventType[];
  problems: string[];
  pending: EventsPending;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const d = describeAction(t, fallback, eventTypes, pending);
  const head = (
    <span className="rf-otherwise-head">
      <span className="strong">{t("forms.routing.fallback")}</span>
      <span className="muted small">{t("forms.routing.fallbackHint")}</span>
    </span>
  );
  if (!open) {
    return (
      <div className={`rf-card otherwise${problems.length ? " invalid" : ""}`}>
        <button
          type="button"
          className="rf-card-summary"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <span className="sr-only">{t("forms.routing.editFallback")}</span>
          {head}
          <span className="rf-line">
            <span className="rf-kw">{d.verb}</span>
            <DestinationToken action={fallback} eventTypes={eventTypes} pending={pending} />
          </span>
        </button>
        <ProblemList messages={problems} />
        <span className="rf-card-menu">
          <IconButton
            icon="edit"
            size="sm"
            label={t("forms.routing.editFallback")}
            onClick={() => setOpen(true)}
          />
        </span>
      </div>
    );
  }
  return (
    <section
      className={`rf-card otherwise open${problems.length ? " invalid" : ""}`}
      aria-label={t("forms.routing.fallback")}
    >
      <div className="rf-card-head">
        {head}
        <span className="grow" />
        <Button size="sm" onClick={() => setOpen(false)}>
          {t("action.done")}
        </Button>
      </div>
      <div className="rf-block">
        <span className="rf-kw lead">{t("forms.routing.then")}</span>
        <ActionEditor
          action={fallback}
          eventTypes={eventTypes}
          onChange={onChange}
          showErrors={problems.length > 0}
          pending={pending}
        />
      </div>
      <ProblemList messages={problems} />
    </section>
  );
}

/**
 * Ordered routes on a vertical spine: the first route whose conditions all
 * match wins, and Otherwise closes the flow. `matched` highlights the route
 * the Try a guest panel picked (-1 for Otherwise).
 */
export function RoutesEditor({
  fields,
  routes,
  onChange,
  fallback,
  onFallback,
  eventTypes,
  eventsError,
  onRetryEvents,
  eventsPending = false,
  matched,
  problems,
  onGoToQuestions,
}: {
  fields: Question[];
  routes: Route[];
  onChange: (r: Route[]) => void;
  fallback: RouteAction;
  onFallback: (a: RouteAction) => void;
  eventTypes: EventType[];
  eventsError?: unknown;
  onRetryEvents?: () => void;
  /** Event types are not known yet (loading or failed). */
  eventsPending?: EventsPending;
  matched: number | null;
  /** Problem messages by target: "route:0", "fallback". */
  problems: Record<string, string[]>;
  onGoToQuestions: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [carryOver, setCarryOver] = useState(false);
  const toggle = (id: string, on: boolean) =>
    setOpen((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const update = (i: number, patch: Partial<Route>) =>
    onChange(routes.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...routes];
    const [item] = next.splice(i, 1);
    if (item) next.splice(i + dir, 0, item);
    onChange(next);
  };
  const full = routes.length >= MAX_ROUTES;
  const add = () => {
    const id = newId("route");
    onChange([
      ...routes,
      {
        id,
        conditions: fields[0] ? [newCondition(fields[0])] : [],
        action: { type: "event_type", eventTypeId: "" },
      },
    ]);
    toggle(id, true);
  };
  const duplicate = (i: number) => {
    const source = routes[i];
    if (!source || full) return;
    const copy: Route = {
      id: newId("route"),
      conditions: source.conditions.map((c) => ({
        ...c,
        value: Array.isArray(c.value) ? [...c.value] : c.value,
      })),
      action: { ...source.action },
    };
    const next = [...routes];
    next.splice(i + 1, 0, copy);
    onChange(next);
    toggle(copy.id, true);
  };

  return (
    <div className="rf-flow">
      <div className="rf-flow-head">
        <div className="stack-sm">
          <h2>{t("forms.routing.title")}</h2>
          <p className="muted small">{t("forms.routing.lead")}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon="info"
          aria-expanded={carryOver}
          onClick={() => setCarryOver((v) => !v)}
        >
          {t("forms.routing.carryOver")}
        </Button>
      </div>
      {carryOver && <Alert tone="info">{t("forms.routing.explainer")}</Alert>}
      {fields.length === 0 && (
        <Alert
          tone="neutral"
          action={
            <Button size="sm" onClick={onGoToQuestions}>
              {t("forms.routing.goToQuestions")}
            </Button>
          }
        >
          {t("forms.routing.noFields")}
        </Alert>
      )}
      {eventsError ? (
        <ErrorNote
          title={t("forms.routing.eventsLoadError")}
          error={eventsError}
          onRetry={onRetryEvents}
        />
      ) : null}

      <ol className="rf-spine">
        {routes.map((r, i) => (
          <li key={r.id} className={`rf-step${matched === i ? " matched" : ""}`}>
            <span className="rf-node" aria-hidden="true">
              {i + 1}
            </span>
            {matched === i && <span className="sr-only">{t("forms.try.matchedHere")}</span>}
            <RouteCard
              route={r}
              index={i}
              count={routes.length}
              fields={fields}
              eventTypes={eventTypes}
              open={open.has(r.id)}
              onOpen={() => toggle(r.id, true)}
              onClose={() => toggle(r.id, false)}
              onChange={(patch) => update(i, patch)}
              onMove={(dir) => move(i, dir)}
              onDuplicate={() => duplicate(i)}
              onRemove={() => onChange(routes.filter((_, j) => j !== i))}
              problems={problems[`route:${i}`] ?? []}
              canDuplicate={!full}
              pending={eventsPending}
            />
          </li>
        ))}
        <li className="rf-step add">
          <span className="rf-node ghost" aria-hidden="true">
            <Icon name="plus" size={14} />
          </span>
          <div className="rf-add">
            <Button
              size="sm"
              variant="ghost"
              onClick={add}
              disabled={full}
              title={full ? t("forms.routing.limitRoutes", { max: MAX_ROUTES }) : undefined}
            >
              {routes.length === 0 ? t("forms.routing.addFirst") : t("forms.routing.addRoute")}
            </Button>
            <span className="muted small rf-add-count">
              {t("forms.routing.countOf", { count: routes.length, max: MAX_ROUTES })}
            </span>
          </div>
        </li>
        <li className={`rf-step otherwise${matched === -1 ? " matched" : ""}`}>
          <span className="rf-node" aria-hidden="true">
            <Icon name="arrowRight" size={14} />
          </span>
          {matched === -1 && <span className="sr-only">{t("forms.try.matchedHere")}</span>}
          <OtherwiseCard
            fallback={fallback}
            onChange={onFallback}
            eventTypes={eventTypes}
            problems={problems.fallback ?? []}
            pending={eventsPending}
          />
        </li>
      </ol>
    </div>
  );
}
