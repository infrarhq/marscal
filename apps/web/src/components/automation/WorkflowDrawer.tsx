import {
  type Booking,
  type EventType,
  WORKFLOW_VARIABLES,
  type Workflow,
  type WorkflowAction,
  type WorkflowInput,
  type WorkflowTrigger,
} from "@marscal/contracts";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { plural, useDateTime, useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useMe } from "../../session";
import { Icon, type IconName } from "../icons";
import { apiErrorText, useManagedTeams } from "../teams/util";
import {
  Alert,
  Button,
  Checkbox,
  ErrorNote,
  Field,
  Input,
  Kbd,
  Menu,
  Popover,
  Radio,
  SearchInput,
  Segmented,
  Sheet,
  Skeleton,
  Switch,
  useAction,
  useConfirm,
  useLoad,
} from "../ui";
import { EmailPreview, previewVars } from "./EmailPreview";
import {
  ACTION_ICON,
  ACTIONS,
  formatOffset,
  isTimed,
  MAX_OFFSET_MINUTES,
  OFFSET_UNITS,
  type OffsetUnit,
  splitOffset,
  TRIGGER_ICON,
  TRIGGERS,
  UNIT_MINUTES,
} from "./workflowText";

export interface WorkflowDraft {
  name: string;
  teamId: string | null;
  trigger: WorkflowTrigger;
  offsetValue: string;
  offsetUnit: OffsetUnit;
  action: WorkflowAction;
  emailTo: string;
  subject: string;
  body: string;
  active: boolean;
  eventTypeIds: string[];
  /** Also plans the email for bookings already made, on this save only. */
  applyToExisting?: boolean;
}

export function draftFromWorkflow(w: Workflow): WorkflowDraft {
  const { value, unit } = splitOffset(w.offsetMinutes);
  return {
    name: w.name,
    teamId: w.teamId,
    trigger: w.trigger,
    offsetValue: String(value),
    offsetUnit: unit,
    action: w.action,
    emailTo: w.emailTo ?? "",
    subject: w.subject,
    body: w.body,
    active: w.active,
    eventTypeIds: [...w.eventTypeIds],
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VARIABLES: readonly string[] = WORKFLOW_VARIABLES;

type Pop = "to" | "offset" | "trigger" | "events" | "vars" | null;
type TextField = "subject" | "body";

/** One clickable part of the sentence builder; opens its popover. */
function Token({
  icon,
  label,
  open,
  onClick,
  tone,
  ariaLabel,
}: {
  icon?: IconName;
  label: ReactNode;
  open: boolean;
  onClick: (e: MouseEvent<HTMLElement>) => void;
  tone?: "invalid" | "warning";
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`wf-token${tone ? ` ${tone}` : ""}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={ariaLabel}
      aria-invalid={tone === "invalid" || undefined}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={14} />}
      <span className="wf-token-label">{label}</span>
      <Icon name="chevronDown" size={14} />
    </button>
  );
}

/** A choice inside a token popover: icon, label, optional hint, check when selected. */
function Option({
  icon,
  label,
  hint,
  selected,
  onSelect,
}: {
  icon?: IconName;
  label: ReactNode;
  hint?: ReactNode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a list of choices drawn as buttons, like the segmented control
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={`wf-option${selected ? " selected" : ""}`}
      onClick={onSelect}
    >
      {icon && <Icon name={icon} size={16} />}
      <span className="wf-option-text">
        <span>{label}</span>
        {hint && <span className="wf-option-hint">{hint}</span>}
      </span>
      {selected && <Icon name="check" size={16} />}
    </button>
  );
}

/** The message text with every known {variable} marked, drawn behind the textarea. */
function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (!VARIABLES.includes(m[1] ?? "")) continue;
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(<mark key={i++}>{m[0]}</mark>);
    last = at + m[0].length;
  }
  out.push(`${text.slice(last)}\n`);
  return out;
}

/**
 * The workflow composer: a sentence that says when the email goes out and to
 * whom, the subject and message with variables, and a live preview of the
 * email filled with a real upcoming booking or a labelled sample.
 */
export function WorkflowComposer({
  workflowId,
  initial,
  eventTypes,
  eventTypesError,
  onRetryEventTypes,
  focusEvents,
  onClose,
  onSaved,
}: {
  workflowId: string | null;
  initial: WorkflowDraft;
  eventTypes: EventType[] | undefined;
  /** Set when the event types could not be loaded. */
  eventTypesError?: unknown;
  onRetryEventTypes?: () => void;
  /** Open with the event types popover, for "Link event types". */
  focusEvents?: boolean;
  onClose: () => void;
  onSaved: (w: Workflow, created: boolean) => void;
}) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const confirm = useConfirm();
  const managedTeams = useManagedTeams();
  const [draft, setDraft] = useState<WorkflowDraft>(initial);
  const [touched, setTouched] = useState(false);
  const [pop, setPop] = useState<Pop>(focusEvents ? "events" : null);
  const [eventQuery, setEventQuery] = useState("");
  /** null: the first real booking when there is one; "": the sample. */
  const [previewUid, setPreviewUid] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const lastField = useRef<TextField>("body");
  /** Where a typed "{" opened the variable menu, so the pick replaces it. */
  const brace = useRef<{ field: TextField; at: number } | null>(null);

  const set = (patch: Partial<WorkflowDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const [popAlign, setPopAlign] = useState<"start" | "end">("start");
  /** Opens a token popover, right aligned when it would overflow the sheet. */
  const toggle = (p: Exclude<Pop, null>, e?: MouseEvent<HTMLElement>) => {
    const wrap = e?.currentTarget.closest(".mc-pop-wrap");
    const sheet = e?.currentTarget.closest(".drawer");
    if (wrap && sheet) {
      const r = wrap.getBoundingClientRect();
      const s = sheet.getBoundingClientRect();
      const width = Math.min(340, s.width - 32);
      setPopAlign(
        r.left + width > s.right - 12 && r.right - width >= s.left + 12 ? "end" : "start",
      );
    }
    setPop((cur) => (cur === p ? null : p));
  };
  const timed = isTimed(draft.trigger);
  const offsetMinutes = timed
    ? Math.round(Number(draft.offsetValue) * UNIT_MINUTES[draft.offsetUnit])
    : 0;

  const available = (eventTypes ?? []).filter((e) =>
    draft.teamId ? e.teamId === draft.teamId : e.teamId === null && e.userId === me.id,
  );
  const linked = available.filter((e) => draft.eventTypeIds.includes(e.id));
  const team = draft.teamId ? me.teams.find((x) => x.id === draft.teamId) : null;
  const eventsFailed = eventTypes === undefined && Boolean(eventTypesError);

  const problems = {
    name: !draft.name.trim(),
    offset:
      timed &&
      (draft.offsetValue.trim() === "" ||
        !Number.isFinite(offsetMinutes) ||
        offsetMinutes < 0 ||
        offsetMinutes > MAX_OFFSET_MINUTES),
    emailTo: draft.action === "email_address" && !EMAIL_RE.test(draft.emailTo.trim()),
    subject: !draft.subject.trim(),
    body: !draft.body.trim(),
  };
  const valid = !Object.values(problems).some(Boolean);
  const show = (p: boolean) => touched && p;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  // Real upcoming bookings of the linked event types make the preview concrete.
  const bookings = useLoad(
    () => api.bookings("upcoming", draft.teamId ? { teamId: draft.teamId } : {}),
    [draft.teamId],
  );
  const previewable = useMemo(
    () =>
      (bookings.data ?? [])
        .filter((b) => b.eventTypeId && draft.eventTypeIds.includes(b.eventTypeId))
        .slice(0, 12),
    [bookings.data, draft.eventTypeIds],
  );
  const previewBooking: Booking | null =
    previewUid === null
      ? (previewable[0] ?? null)
      : (previewable.find((b) => b.uid === previewUid) ?? null);
  const preview = previewVars({
    t,
    me,
    action: draft.action,
    emailTo: draft.emailTo.trim(),
    booking: previewBooking,
    eventType: linked[0] ?? available[0],
  });

  // The message grows with its text, so the highlight layer never needs to scroll.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resize when the text changes
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 168)}px`;
  }, [draft.body]);

  const fieldEl = (f: TextField) => (f === "subject" ? subjectRef.current : bodyRef.current);

  const insertVariable = (name: string) => {
    const token = `{${name}}`;
    const b = brace.current;
    const key = b?.field ?? lastField.current;
    const el = fieldEl(key);
    const current = draft[key];
    let start = el?.selectionStart ?? current.length;
    let end = el?.selectionEnd ?? current.length;
    if (b && current[b.at] === "{") {
      start = b.at;
      end = Math.max(end, b.at + 1);
    }
    brace.current = null;
    const next = current.slice(0, start) + token + current.slice(end);
    set(key === "subject" ? { subject: next } : { body: next });
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const closeVars = () => {
    setPop(null);
    const b = brace.current;
    brace.current = null;
    if (!b) return;
    const el = fieldEl(b.field);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(b.at + 1, b.at + 1);
    });
  };

  // Emails are planned ahead, so the bookings already made need a decision: always for a new
  // workflow, and later only for a change that moves emails or adds bookings.
  const replans =
    draft.active &&
    (!initial.active ||
      draft.trigger !== initial.trigger ||
      draft.offsetValue !== initial.offsetValue ||
      draft.offsetUnit !== initial.offsetUnit ||
      draft.eventTypeIds.some((id) => !initial.eventTypeIds.includes(id)));
  const asksExisting = timed && (!workflowId || (replans && linked.length > 0));
  /** Bookings that would get it now. Only for reminders: other emails can follow past bookings. */
  const waiting = useMemo(() => {
    if (draft.trigger !== "before_start" || !draft.eventTypeIds.length) return null;
    // A full page may not be all of them.
    if (!bookings.data || bookings.data.length >= 200) return null;
    return bookings.data.filter(
      (b) =>
        b.eventTypeId &&
        draft.eventTypeIds.includes(b.eventTypeId) &&
        Date.parse(b.startAt) - offsetMinutes * 60_000 > Date.now(),
    ).length;
  }, [bookings.data, draft.trigger, draft.eventTypeIds, offsetMinutes]);

  /** Typing a character while the brace menu is open keeps writing in the field. */
  const onVarsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const b = brace.current;
    if (!b || e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const current = draft[b.field];
    const at = b.at + 1;
    const next = current.slice(0, at) + e.key + current.slice(at);
    set(b.field === "subject" ? { subject: next } : { body: next });
    brace.current = null;
    setPop(null);
    const el = fieldEl(b.field);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + 1, at + 1);
    });
  };

  const onText = (field: TextField) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    const pos = e.target.selectionStart ?? value.length;
    const typedBrace = value.length === draft[field].length + 1 && value[pos - 1] === "{";
    set(field === "subject" ? { subject: value } : { body: value });
    if (typedBrace) {
      brace.current = { field, at: pos - 1 };
      lastField.current = field;
      setPop("vars");
    }
  };

  const save = async () => {
    setTouched(true);
    setPop(null);
    if (!valid) return;
    const body: WorkflowInput = {
      name: draft.name.trim(),
      trigger: draft.trigger,
      offsetMinutes,
      action: draft.action,
      emailTo: draft.action === "email_address" ? draft.emailTo.trim() : null,
      subject: draft.subject.trim(),
      body: draft.body,
      active: draft.active,
      eventTypeIds: draft.eventTypeIds.filter((id) => available.some((e) => e.id === id)),
      ...(asksExisting && draft.applyToExisting ? { applyToExisting: true } : {}),
    };
    const saved = await run(() =>
      workflowId
        ? api.updateWorkflow(workflowId, body)
        : api.createWorkflow({ ...body, teamId: draft.teamId }),
    );
    if (saved) onSaved(saved, !workflowId);
  };

  const requestClose = async () => {
    if (busy) return;
    if (
      dirty &&
      !(await confirm({
        title: t("workflows.discard.title"),
        message: t("workflows.discard.body"),
        confirmLabel: t("workflows.discard.confirm"),
        cancelLabel: t("workflows.discard.keep"),
      }))
    )
      return;
    onClose();
  };

  const recipientLabel =
    draft.action === "email_address" && EMAIL_RE.test(draft.emailTo.trim())
      ? t("workflows.to.address", { email: draft.emailTo.trim() })
      : t(`workflows.to.${draft.action}`);

  const shownEvents = linked.length > 3 ? linked.slice(0, 2) : linked;
  const hiddenEvents = linked.length - shownEvents.length;
  const filteredEvents = eventQuery.trim()
    ? available.filter((e) => e.title.toLowerCase().includes(eventQuery.trim().toLowerCase()))
    : available;
  const allLinked = available.length > 0 && linked.length === available.length;

  const ownerMeta =
    !workflowId && managedTeams.length > 0 ? (
      <span className="wf-owner">
        <Icon name={draft.teamId ? "users" : "user"} size={14} />
        <select
          className="wf-owner-select"
          aria-label={t("workflows.owner.label")}
          title={t("workflows.field.ownerHint")}
          value={draft.teamId ?? ""}
          onChange={(e) => set({ teamId: e.target.value || null, eventTypeIds: [] })}
        >
          <option value="">{t("workflows.owner.personal")}</option>
          {managedTeams.map((x) => (
            <option key={x.id} value={x.id}>
              {t("workflows.owner.team", { name: x.name })}
            </option>
          ))}
        </select>
      </span>
    ) : (
      <span className="wf-owner">
        <Icon name={draft.teamId ? "users" : "user"} size={14} />
        {draft.teamId
          ? t("workflows.owner.team", { name: team?.name ?? t("workflows.teamFallback") })
          : t("workflows.owner.personal")}
      </span>
    );

  const consequence =
    linked.length === 0 && eventTypes !== undefined ? (
      <p className="wf-consequence warning">
        <Icon name="alert" size={14} />
        {t("workflows.events.emptyWarning")}
      </p>
    ) : timed && !workflowId ? null : (
      <p className="wf-consequence">
        <Icon name={timed ? "clock" : "mail"} size={14} />
        {timed
          ? t(
              `workflows.consequence.${asksExisting && draft.applyToExisting ? "existing" : "timed"}`,
            )
          : t(`workflows.consequence.${draft.trigger}`)}
      </p>
    );

  return (
    <Sheet
      wide
      label={workflowId ? t("workflows.edit") : t("workflows.new")}
      busy={busy}
      onClose={() => void requestClose()}
      title={
        <span className="wf-name">
          <input
            className="wf-name-input"
            value={draft.name}
            maxLength={120}
            placeholder={t("workflows.field.namePlaceholder")}
            aria-label={t("workflows.field.name")}
            aria-invalid={show(problems.name) || undefined}
            aria-describedby={show(problems.name) ? "wf-name-error" : undefined}
            data-autofocus={!workflowId && !initial.name ? true : undefined}
            onChange={(e) => set({ name: e.target.value })}
          />
          <Icon name="edit" size={16} />
        </span>
      }
      meta={
        <>
          {ownerMeta}
          {show(problems.name) && (
            <span className="field-error" id="wf-name-error">
              <Icon name="alertCircle" size={14} />
              {t("workflows.field.nameRequired")}
            </span>
          )}
        </>
      }
      headerActions={
        <span className="wf-status" title={t("workflows.field.activeHint")}>
          <span aria-hidden="true">
            {draft.active ? t("workflows.state.on") : t("workflows.state.paused")}
          </span>
          <Switch
            checked={draft.active}
            label={t("workflows.field.active")}
            onChange={(active) => set({ active })}
          />
          <span className="wf-rule" aria-hidden="true" />
        </span>
      }
      footerStart={
        eventsFailed ? (
          <span className="wf-summary warning">
            <Icon name="alert" size={14} />
            {t("workflows.events.loadError")}
          </span>
        ) : eventTypes === undefined ? null : linked.length === 0 ? (
          <span className="wf-summary warning">
            <Icon name="alert" size={14} />
            {t("workflows.neverRuns")}
          </span>
        ) : (
          <span className="wf-summary">
            <Icon name="calendar" size={14} />
            {plural(t, "workflows.summary.runs", linked.length)}
          </span>
        )
      }
      footer={
        <>
          <Button onClick={() => void requestClose()} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {busy ? t("action.saving") : workflowId ? t("action.save") : t("workflows.create")}
          </Button>
        </>
      }
    >
      <form
        id="workflow-form"
        className="wf-composer"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error ? (
          <Alert tone="danger">
            {apiErrorText(t, error, {
              email_required: "workflows.error.emailRequired",
              invalid_event_types: "workflows.error.eventTypes",
            })}
          </Alert>
        ) : touched && !valid ? (
          <Alert tone="danger">{t("workflows.error.fix")}</Alert>
        ) : null}

        <fieldset className="wf-sentence-card" aria-label={t("workflows.sentence.label")}>
          <div className="wf-sentence">
            <span className="wf-word">{t("workflows.sentence.lead")}</span>

            <span className="mc-pop-wrap">
              <Token
                icon={ACTION_ICON[draft.action]}
                label={recipientLabel}
                open={pop === "to"}
                tone={show(problems.emailTo) ? "invalid" : undefined}
                onClick={(e) => toggle("to", e)}
              />
              <Popover
                open={pop === "to"}
                onClose={() => setPop(null)}
                align={popAlign}
                label={t("workflows.recipient.title")}
                className="wf-pop"
              >
                <div className="wf-pop-title">{t("workflows.recipient.title")}</div>
                <div role="radiogroup" aria-label={t("workflows.recipient.title")}>
                  {ACTIONS.map((a) => (
                    <Option
                      key={a}
                      icon={ACTION_ICON[a]}
                      label={t(`workflows.recipient.${a}`)}
                      hint={t(`workflows.recipient.${a}.hint`)}
                      selected={draft.action === a}
                      onSelect={() => {
                        set({ action: a });
                        if (a === "email_address")
                          requestAnimationFrame(() => emailRef.current?.focus());
                        else setPop(null);
                      }}
                    />
                  ))}
                </div>
                {draft.action === "email_address" && (
                  <div className="wf-pop-field">
                    <Field
                      label={t("workflows.field.emailTo")}
                      error={
                        show(problems.emailTo) ? t("workflows.field.emailToInvalid") : undefined
                      }
                      hint={t("workflows.field.emailToHint")}
                    >
                      <Input
                        ref={emailRef}
                        type="email"
                        value={draft.emailTo}
                        placeholder="team@example.com"
                        onChange={(e) => set({ emailTo: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            setPop(null);
                          }
                        }}
                      />
                    </Field>
                  </div>
                )}
              </Popover>
            </span>

            {timed && (
              <span className="mc-pop-wrap">
                <Token
                  icon="clock"
                  label={
                    problems.offset
                      ? `${draft.offsetValue || "?"} ${t(`workflows.unitName.${draft.offsetUnit}`).toLowerCase()}`
                      : formatOffset(t, offsetMinutes)
                  }
                  open={pop === "offset"}
                  tone={problems.offset ? "invalid" : undefined}
                  onClick={(e) => toggle("offset", e)}
                />
                <Popover
                  open={pop === "offset"}
                  onClose={() => setPop(null)}
                  align={popAlign}
                  label={t("workflows.timing.title")}
                  className="wf-pop"
                >
                  <div className="wf-pop-title">{t("workflows.timing.title")}</div>
                  <div className="wf-pop-field wf-offset-edit">
                    <Input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={draft.offsetValue}
                      aria-label={t("workflows.field.offsetValue")}
                      invalid={problems.offset}
                      autoFocus
                      onChange={(e) => set({ offsetValue: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          setPop(null);
                        }
                      }}
                    />
                    <Segmented
                      size="sm"
                      label={t("workflows.field.offsetUnit")}
                      value={draft.offsetUnit}
                      onChange={(offsetUnit) => set({ offsetUnit })}
                      options={OFFSET_UNITS.map((u) => ({
                        value: u,
                        label: t(`workflows.unitName.${u}`),
                      }))}
                    />
                  </div>
                  {problems.offset && (
                    <p className="field-error wf-pop-note">
                      <Icon name="alertCircle" size={14} />
                      {t("workflows.field.offsetInvalid")}
                    </p>
                  )}
                </Popover>
              </span>
            )}

            <span className="mc-pop-wrap">
              <Token
                icon={timed ? undefined : TRIGGER_ICON[draft.trigger]}
                label={t(`workflows.phrase.${draft.trigger}`)}
                open={pop === "trigger"}
                onClick={(e) => toggle("trigger", e)}
              />
              <Popover
                open={pop === "trigger"}
                onClose={() => setPop(null)}
                align={popAlign}
                label={t("workflows.trigger.title")}
                className="wf-pop"
              >
                <div className="wf-pop-title">{t("workflows.trigger.title")}</div>
                <div role="radiogroup" aria-label={t("workflows.trigger.title")}>
                  {TRIGGERS.map((tr) => (
                    <Option
                      key={tr}
                      icon={TRIGGER_ICON[tr]}
                      label={t(`workflows.trigger.${tr}`)}
                      selected={draft.trigger === tr}
                      onSelect={() => {
                        set({ trigger: tr });
                        setPop(null);
                      }}
                    />
                  ))}
                </div>
              </Popover>
            </span>

            <span className="mc-pop-wrap wf-events">
              <span className="wf-word">{t("workflows.sentence.for")}</span>
              {eventsFailed ? (
                <Token
                  icon="alert"
                  label={t("workflows.events.unavailable")}
                  tone="warning"
                  open={pop === "events"}
                  onClick={(e) => toggle("events", e)}
                />
              ) : eventTypes === undefined ? (
                <Skeleton width={120} height={32} radius={8} />
              ) : linked.length === 0 ? (
                <Token
                  icon="alert"
                  label={t("workflows.sentence.noEvents")}
                  tone="warning"
                  open={pop === "events"}
                  onClick={(e) => toggle("events", e)}
                />
              ) : (
                <>
                  {shownEvents.map((e, i) => (
                    <span key={e.id} className="wf-event-token">
                      {i === 1 && shownEvents.length === 2 && hiddenEvents === 0 && (
                        <span className="wf-word">{t("workflows.sentence.and")}</span>
                      )}
                      <Token
                        icon="calendar"
                        label={e.title}
                        open={pop === "events"}
                        onClick={(e) => toggle("events", e)}
                      />
                    </span>
                  ))}
                  {hiddenEvents > 0 && (
                    <Token
                      label={t("workflows.sentence.more", { count: hiddenEvents })}
                      open={pop === "events"}
                      onClick={(e) => toggle("events", e)}
                    />
                  )}
                  {!allLinked && (
                    <button
                      type="button"
                      className="wf-token add"
                      aria-label={t("workflows.sentence.addEvent")}
                      title={t("workflows.sentence.addEvent")}
                      aria-haspopup="dialog"
                      aria-expanded={pop === "events"}
                      onClick={(e) => toggle("events", e)}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  )}
                </>
              )}
              <Popover
                open={pop === "events"}
                onClose={() => setPop(null)}
                align={popAlign}
                label={t("workflows.events.title")}
                className="wf-pop wf-pop-events"
              >
                <div className="wf-pop-head">
                  <span className="wf-pop-title">{t("workflows.events.title")}</span>
                  {available.length > 0 && (
                    <button
                      type="button"
                      className="link-btn small"
                      onClick={() =>
                        set({ eventTypeIds: allLinked ? [] : available.map((e) => e.id) })
                      }
                    >
                      {allLinked ? t("workflows.events.none_action") : t("workflows.events.all")}
                    </button>
                  )}
                </div>
                <p className="wf-pop-note muted">
                  {draft.teamId
                    ? t("workflows.events.hintTeam")
                    : t("workflows.events.hintPersonal")}
                </p>
                {eventsFailed ? (
                  <div className="wf-pop-field">
                    <ErrorNote
                      error={eventTypesError}
                      title={t("workflows.events.loadError")}
                      onRetry={onRetryEventTypes}
                    />
                  </div>
                ) : eventTypes === undefined ? (
                  <div className="stack-sm wf-pop-field">
                    <Skeleton height={32} />
                    <Skeleton height={32} width="80%" />
                  </div>
                ) : available.length === 0 ? (
                  <div className="wf-pop-field stack-sm">
                    <p className="small text-2">{t("workflows.events.none")}</p>
                    <Link className="small" to="/app/event-types">
                      {t("workflows.events.goCreate")}
                    </Link>
                  </div>
                ) : (
                  <>
                    {available.length > 6 && (
                      <div className="wf-pop-field">
                        <SearchInput
                          value={eventQuery}
                          placeholder={t("workflows.events.search")}
                          aria-label={t("workflows.events.search")}
                          onChange={(e) => setEventQuery(e.target.value)}
                        />
                      </div>
                    )}
                    <div className="wf-check-list">
                      {filteredEvents.length === 0 ? (
                        <p className="small muted wf-pop-note">{t("workflows.events.noMatch")}</p>
                      ) : (
                        filteredEvents.map((e) => (
                          <Checkbox
                            key={e.id}
                            checked={draft.eventTypeIds.includes(e.id)}
                            onChange={(on) =>
                              set({
                                eventTypeIds: on
                                  ? [...draft.eventTypeIds, e.id]
                                  : draft.eventTypeIds.filter((x) => x !== e.id),
                              })
                            }
                            label={e.title}
                            description={`${formatDuration(t, e.durationMinutes)} · ${e.bookingPath}`}
                          />
                        ))
                      )}
                    </div>
                    <p className="wf-pop-foot">
                      {t("workflows.events.selected", {
                        count: linked.length,
                        total: available.length,
                      })}
                    </p>
                  </>
                )}
              </Popover>
            </span>
          </div>
          {consequence}
          {asksExisting &&
            (workflowId ? (
              <Checkbox
                checked={draft.applyToExisting ?? false}
                onChange={(on) => set({ applyToExisting: on || undefined })}
                label={t("workflows.existing.label")}
                description={t("workflows.existing.edit")}
              />
            ) : (
              <div className="wf-scope" role="radiogroup" aria-labelledby="wf-scope-title">
                <span className="field-label" id="wf-scope-title">
                  {t("workflows.scope.title")}
                </span>
                <Radio
                  name="wf-scope"
                  checked={!draft.applyToExisting}
                  onChange={() => set({ applyToExisting: undefined })}
                  label={t("workflows.scope.new")}
                  description={t("workflows.scope.newHint")}
                />
                <Radio
                  name="wf-scope"
                  checked={Boolean(draft.applyToExisting)}
                  onChange={() => set({ applyToExisting: true })}
                  label={t("workflows.scope.all")}
                  description={
                    waiting === null
                      ? t("workflows.scope.allHint")
                      : waiting === 0
                        ? t("workflows.scope.waiting_none")
                        : plural(t, "workflows.scope.waiting", waiting)
                  }
                />
              </div>
            ))}
        </fieldset>

        <Field
          label={t("workflows.field.subject")}
          error={show(problems.subject) ? t("workflows.field.subjectRequired") : undefined}
        >
          <Input
            ref={subjectRef}
            value={draft.subject}
            maxLength={300}
            onFocus={() => {
              lastField.current = "subject";
            }}
            onChange={onText("subject")}
          />
        </Field>

        <div className="wf-message">
          <span className="field-label" id="wf-body-label">
            {t("workflows.field.body")}
          </span>
          <div className={`wf-editor${show(problems.body) ? " invalid" : ""}`}>
            <div className="wf-editor-bar">
              <span className="mc-pop-wrap">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="code"
                  aria-haspopup="menu"
                  aria-expanded={pop === "vars"}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    brace.current = null;
                    toggle("vars");
                  }}
                >
                  {t("workflows.variables.insert")}
                </Button>
                <Popover
                  open={pop === "vars"}
                  onClose={closeVars}
                  label={t("workflows.variables.menu")}
                  className="wf-vars"
                >
                  {/* biome-ignore lint/a11y/noStaticElementInteractions: forwards typing back to the field */}
                  <div onKeyDown={onVarsKey}>
                    <Menu
                      onDone={() => setPop(null)}
                      items={WORKFLOW_VARIABLES.map((v) => ({
                        label: t(`workflows.var.${v}`),
                        shortcut: `{${v}}`,
                        onSelect: () => insertVariable(v),
                      }))}
                    />
                  </div>
                </Popover>
              </span>
              <span className="wf-editor-hint">
                {t("workflows.variables.type")} <Kbd>{"{"}</Kbd> {t("workflows.variables.toInsert")}
              </span>
            </div>
            <div className="wf-editor-area">
              <div className="wf-hl" aria-hidden="true">
                {highlight(draft.body)}
              </div>
              <textarea
                ref={bodyRef}
                value={draft.body}
                maxLength={10000}
                aria-labelledby="wf-body-label"
                aria-invalid={show(problems.body) || undefined}
                aria-describedby={show(problems.body) ? "wf-body-error" : undefined}
                onFocus={() => {
                  lastField.current = "body";
                }}
                onChange={onText("body")}
              />
            </div>
          </div>
          {show(problems.body) && (
            <span className="field-error" id="wf-body-error">
              <Icon name="alertCircle" size={14} />
              <span>{t("workflows.field.bodyRequired")}</span>
            </span>
          )}
        </div>

        <section className="wf-preview-block" aria-labelledby="wf-preview-title">
          <div className="wf-preview-head">
            <h3 id="wf-preview-title">{t("workflows.preview.title")}</h3>
            <label className="wf-preview-with">
              <span>{t("workflows.preview.with")}</span>
              <select
                value={previewBooking?.uid ?? ""}
                onChange={(e) => setPreviewUid(e.target.value)}
              >
                <option value="">{t("workflows.preview.sample")}</option>
                {previewable.map((b) => {
                  const guest = b.attendees.find((a) => !a.cancelled)?.name;
                  const when = dt(b.startAt, me.timezone).toFormat(
                    me.timeFormat === 12 ? "ccc d LLL, h:mm a" : "ccc d LLL, HH:mm",
                  );
                  return (
                    <option key={b.uid} value={b.uid}>
                      {[b.eventTypeTitle ?? b.title, guest, when].filter(Boolean).join(" · ")}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
          <EmailPreview
            subject={draft.subject}
            body={draft.body}
            vars={preview.vars}
            to={preview.to}
          />
          {!previewBooking && (
            <p className="wf-preview-note">{t("workflows.preview.sampleNote")}</p>
          )}
        </section>
      </form>
    </Sheet>
  );
}
