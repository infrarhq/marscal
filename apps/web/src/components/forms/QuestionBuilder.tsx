import type { Question, QuestionType } from "@marscal/contracts";
import { type DragEvent, type KeyboardEvent, useEffect, useId, useState } from "react";
import { useT } from "../../i18n";
import "../events/questions.css";
import { Icon, type IconName } from "../icons";
import {
  Badge,
  Button,
  Field,
  IconButton,
  Input,
  Menu,
  type MenuItem,
  Popover,
  Switch,
} from "../ui";

export const QUESTION_TYPES: QuestionType[] = [
  "text",
  "textarea",
  "email",
  "phone",
  "number",
  "select",
  "radio",
  "multiselect",
  "checkbox",
];
export const QUESTION_ICONS: Record<QuestionType, IconName> = {
  text: "edit",
  textarea: "list",
  email: "mail",
  phone: "phone",
  number: "code",
  select: "chevronsUpDown",
  radio: "checkCircle",
  multiselect: "layers",
  checkbox: "check",
};
const WITH_OPTIONS: QuestionType[] = ["select", "radio", "multiselect"];
/** Built into every booking form; questions may not reuse these ids. */
const RESERVED_IDS = ["name", "email", "notes", "phone"];

/** Stable machine id from a label: "Company size" → "company_size". */
export function questionId(label: string, taken: string[]): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^[^a-z]+/, "")
      .slice(0, 32) || "question";
  let id = base;
  for (let i = 2; taken.includes(id) || RESERVED_IDS.includes(id); i++) id = `${base}_${i}`;
  return id;
}

/** What is wrong with a question, as an i18n key, or null. */
export function questionProblem(q: Question): string | null {
  if (!q.label.trim()) return "events.error.questionLabel";
  if (WITH_OPTIONS.includes(q.type) && !(q.options ?? []).some((o) => o.trim()))
    return "events.error.questionOptions";
  return null;
}

/**
 * Edits a list of booking form questions (also used for routing form fields).
 * Ids are generated from labels on creation and stay stable afterwards, since
 * stored answers and routing rules refer to them. Questions reorder by drag
 * or with the arrow keys on their handle.
 */
export function QuestionBuilder({
  value,
  onChange,
  showErrors = false,
}: {
  value: Question[];
  onChange: (q: Question[]) => void;
  /** Mark questions that block saving (after a failed save). */
  showErrors?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const [focusGrip, setFocusGrip] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    if (!focusGrip) return;
    document.querySelector<HTMLElement>(`[data-qgrip="${focusGrip}"]`)?.focus();
    setFocusGrip(null);
  }, [focusGrip]);

  const update = (i: number, patch: Partial<Question>) =>
    onChange(value.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const moveTo = (from: number, to: number) => {
    if (to < 0 || to >= value.length || to === from) return;
    const next = [...value];
    const [item] = next.splice(from, 1);
    if (!item) return;
    next.splice(to, 0, item);
    onChange(next);
    setAnnounce(t("questions.moved", { label: item.label, position: to + 1, total: next.length }));
  };
  const add = (type: QuestionType) => {
    const label = t("questions.newLabel");
    const q: Question = {
      id: questionId(
        label,
        value.map((x) => x.id),
      ),
      type,
      label,
      required: false,
    };
    if (WITH_OPTIONS.includes(type)) q.options = [t("questions.option", { n: 1 })];
    onChange([...value, q]);
    setOpen(q.id);
  };

  const addItems: MenuItem[] = QUESTION_TYPES.map((type) => ({
    label: t(`questions.type.${type}`),
    icon: QUESTION_ICONS[type],
    onSelect: () => add(type),
  }));

  const isAfter = (e: DragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY > r.top + r.height / 2;
  };

  return (
    <div className="qb">
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {value.length === 0 ? (
        <p className="qb-empty">{t("questions.empty")}</p>
      ) : (
        <ul className="qb-list">
          {value.map((q, i) => {
            const expanded = open === q.id;
            const problem = showErrors ? questionProblem(q) : null;
            const onGripKey = (e: KeyboardEvent<HTMLButtonElement>) => {
              if (e.key === "ArrowUp" && i > 0) {
                e.preventDefault();
                moveTo(i, i - 1);
                setFocusGrip(q.id);
              } else if (e.key === "ArrowDown" && i < value.length - 1) {
                e.preventDefault();
                moveTo(i, i + 1);
                setFocusGrip(q.id);
              }
            };
            const drop = drag?.over === q.id && drag.id !== q.id ? drag.after : undefined;
            return (
              <li
                key={q.id}
                className={[
                  "qb-item",
                  expanded && "open",
                  problem && "invalid",
                  drag?.id === q.id && "dragging",
                  drop === true && "drop-after",
                  drop === false && "drop-before",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onDragOver={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  const after = isAfter(e);
                  if (drag.over !== q.id || drag.after !== after)
                    setDrag({ ...drag, over: q.id, after });
                }}
                onDrop={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  const from = value.findIndex((x) => x.id === drag.id);
                  let to = i + (isAfter(e) ? 1 : 0);
                  if (from < to) to -= 1;
                  setDrag(null);
                  moveTo(from, to);
                }}
              >
                <div className="qb-head">
                  {value.length > 1 && (
                    <button
                      type="button"
                      className="qb-grip"
                      data-qgrip={q.id}
                      draggable
                      aria-label={t("questions.handle", { label: q.label || q.id })}
                      title={t("questions.handleHint")}
                      onKeyDown={onGripKey}
                      onDragStart={(e) => {
                        const row = e.currentTarget.closest("li");
                        if (row) e.dataTransfer.setDragImage(row, 20, 20);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", q.id);
                        setDrag({ id: q.id });
                      }}
                      onDragEnd={() => setDrag(null)}
                    >
                      <Icon name="grip" size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="qb-toggle"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : q.id)}
                  >
                    <span className="icon-tile qb-type">
                      <Icon name={QUESTION_ICONS[q.type]} size={16} />
                    </span>
                    <span className="qb-text">
                      <span className={`qb-label${q.label.trim() ? "" : " empty"}`}>
                        {q.label.trim() || t("questions.untitled")}
                      </span>
                      <span className="qb-meta">{t(`questions.type.${q.type}`)}</span>
                    </span>
                    {problem && (
                      <span className="qb-error-dot" role="img" aria-label={t(problem)} />
                    )}
                    {q.required && <Badge outline>{t("state.required")}</Badge>}
                    <Icon name={expanded ? "chevronUp" : "chevronDown"} size={16} />
                  </button>
                </div>
                {expanded && (
                  <QuestionPanel
                    q={q}
                    index={i}
                    total={value.length}
                    problem={problem}
                    onUpdate={(patch) => update(i, patch)}
                    onMove={(dir) => moveTo(i, i + dir)}
                    onRemove={() => {
                      onChange(value.filter((_, j) => j !== i));
                      setOpen(null);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mc-pop-wrap">
        <Button
          icon="plus"
          aria-haspopup="menu"
          aria-expanded={adding}
          onClick={() => setAdding((a) => !a)}
        >
          {t("questions.add")}
        </Button>
        <Popover open={adding} onClose={() => setAdding(false)} label={t("questions.add")}>
          <Menu items={addItems} onDone={() => setAdding(false)} />
        </Popover>
      </div>
    </div>
  );
}

function QuestionPanel({
  q,
  index,
  total,
  problem,
  onUpdate,
  onMove,
  onRemove,
}: {
  q: Question;
  index: number;
  total: number;
  problem: string | null;
  onUpdate: (patch: Partial<Question>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const typeLabel = useId();
  const requiredId = useId();
  const [focusOption, setFocusOption] = useState<number | null>(null);
  const options = q.options ?? [];

  useEffect(() => {
    if (focusOption === null) return;
    document.querySelector<HTMLInputElement>(`[data-qopt="${q.id}-${focusOption}"]`)?.focus();
    setFocusOption(null);
  }, [focusOption, q.id]);

  const setType = (type: QuestionType) =>
    onUpdate({
      type,
      options: WITH_OPTIONS.includes(type)
        ? options.length
          ? options
          : [t("questions.option", { n: 1 })]
        : undefined,
      placeholder: WITH_OPTIONS.includes(type) || type === "checkbox" ? undefined : q.placeholder,
    });
  const addOption = (at = options.length) => {
    const next = [...options];
    next.splice(at, 0, t("questions.option", { n: options.length + 1 }));
    onUpdate({ options: next });
    setFocusOption(at);
  };

  return (
    <div className="qb-panel">
      <div className="qb-preview">
        <span className="overline">{t("questions.preview")}</span>
        <QuestionPreview q={q} />
      </div>
      <Field
        label={t("questions.label")}
        error={problem === "events.error.questionLabel" ? t(problem) : undefined}
      >
        <Input
          value={q.label}
          maxLength={200}
          onChange={(e) => onUpdate({ label: e.target.value })}
        />
      </Field>
      <div className="field">
        <span className="field-label" id={typeLabel}>
          {t("questions.typeLabel")}
        </span>
        <div className="qb-types" role="radiogroup" aria-labelledby={typeLabel}>
          {QUESTION_TYPES.map((type) => (
            // biome-ignore lint/a11y/useSemanticElements: a grid of answer types drawn as buttons
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={q.type === type}
              className="qb-type-opt"
              onClick={() => setType(type)}
            >
              <Icon name={QUESTION_ICONS[type]} size={14} />
              <span className="truncate">{t(`questions.type.${type}`)}</span>
            </button>
          ))}
        </div>
      </div>
      {q.type !== "checkbox" && !WITH_OPTIONS.includes(q.type) && (
        <Field label={t("questions.placeholder")} optional>
          <Input
            value={q.placeholder ?? ""}
            maxLength={200}
            onChange={(e) => onUpdate({ placeholder: e.target.value || undefined })}
          />
        </Field>
      )}
      {WITH_OPTIONS.includes(q.type) && (
        <div className="field">
          <span className="field-label">{t("questions.options")}</span>
          <div className="qb-options">
            {options.map((opt, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: options are edited in place
              <div key={k} className="qb-option">
                <Input
                  data-qopt={`${q.id}-${k}`}
                  value={opt}
                  maxLength={200}
                  aria-label={t("questions.optionLabel", { n: k + 1 })}
                  onChange={(e) =>
                    onUpdate({ options: options.map((o, m) => (m === k ? e.target.value : o)) })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addOption(k + 1);
                    }
                  }}
                />
                <IconButton
                  icon="x"
                  size="sm"
                  label={
                    options.length <= 1
                      ? t("questions.lastOption")
                      : t("questions.removeOption", { n: k + 1 })
                  }
                  disabled={options.length <= 1}
                  onClick={() => onUpdate({ options: options.filter((_, m) => m !== k) })}
                />
              </div>
            ))}
          </div>
          {problem === "events.error.questionOptions" && (
            <span className="field-error">
              <Icon name="alertCircle" size={14} />
              <span>{t(problem)}</span>
            </span>
          )}
          <div className="row" style={{ gap: 8 }}>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => addOption()}>
              {t("questions.addOption")}
            </Button>
            <span className="hint">{t("questions.enterHint")}</span>
          </div>
        </div>
      )}
      <div className="qb-foot">
        <label className="qb-required" htmlFor={requiredId}>
          <Switch
            id={requiredId}
            checked={q.required}
            onChange={(required) => onUpdate({ required })}
          />
          <span>{t("state.required")}</span>
        </label>
        <span className="qb-id">{t("questions.idHint", { id: q.id })}</span>
        <span className="qb-foot-actions">
          {total > 1 && (
            <>
              <IconButton
                icon="arrowUp"
                size="sm"
                label={t("questions.moveUp")}
                disabled={index === 0}
                onClick={() => onMove(-1)}
              />
              <IconButton
                icon="arrowDown"
                size="sm"
                label={t("questions.moveDown")}
                disabled={index === total - 1}
                onClick={() => onMove(1)}
              />
            </>
          )}
          <Button size="sm" variant="danger" icon="trash" onClick={onRemove}>
            {t("questions.remove")}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** A quiet, inert rendering of a question as guests see it on the booking page. */
export function QuestionPreview({ q }: { q: Question }) {
  const t = useT();
  const label = (
    <span className="qp-label">
      {q.label.trim() || t("questions.untitled")}
      {!q.required && " "}
      {!q.required && <span className="qp-optional">{t("state.optional")}</span>}
    </span>
  );
  const opts = (q.options ?? []).filter((o) => o.trim());
  return (
    <div className="qp" inert>
      {q.type !== "checkbox" && label}
      {q.type === "textarea" ? (
        <span className="qp-box tall">{q.placeholder}</span>
      ) : q.type === "select" ? (
        <span className="qp-box">
          <span className="grow">{opts[0] ?? ""}</span>
          <Icon name="chevronDown" size={14} />
        </span>
      ) : q.type === "radio" || q.type === "multiselect" ? (
        <span className="qp-choices">
          {(opts.length ? opts : [""]).slice(0, 4).map((o, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: preview only
            <span key={k} className="qp-choice">
              <span className={q.type === "radio" ? "qp-radio" : "qp-check"} />
              {o}
            </span>
          ))}
          {opts.length > 4 && (
            <span className="qp-more">
              {t("questions.moreOptions", { count: opts.length - 4 })}
            </span>
          )}
        </span>
      ) : q.type === "checkbox" ? (
        <span className="qp-choice">
          <span className="qp-check" />
          {label}
        </span>
      ) : (
        <span className="qp-box">{q.placeholder}</span>
      )}
    </div>
  );
}
