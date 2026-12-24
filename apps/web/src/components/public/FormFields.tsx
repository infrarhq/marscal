import type { Question, Responses } from "@marscal/contracts";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Field } from "../ui";

type Value = Responses[string];

/** Options this short fit two to a row as option cards. */
const SHORT_OPTION = 22;

/**
 * Renders custom questions (booking form and routing forms) as controlled
 * inputs. Required is the default; optional questions carry an Optional tag.
 * `errors` maps question ids to an inline message under that question.
 */
export function FormFields({
  questions,
  values,
  onChange,
  idPrefix = "q",
  disabled,
  errors,
}: {
  questions: Question[];
  values: Responses;
  onChange: (next: Responses) => void;
  idPrefix?: string;
  disabled?: boolean;
  errors?: Record<string, string | undefined>;
}) {
  const set = (id: string, v: Value) => onChange({ ...values, [id]: v });
  return (
    <>
      {questions.map((q) => (
        <QuestionField
          key={q.id}
          question={q}
          value={values[q.id]}
          onChange={(v) => set(q.id, v)}
          inputId={`${idPrefix}-${q.id}`}
          disabled={disabled}
          error={errors?.[q.id]}
        />
      ))}
    </>
  );
}

function QuestionField({
  question: q,
  value,
  onChange,
  inputId,
  disabled,
  error,
}: {
  question: Question;
  value: Value | undefined;
  onChange: (v: Value) => void;
  inputId: string;
  disabled?: boolean;
  error?: string;
}) {
  const t = useT();
  const errorId = `${inputId}-error`;
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  const placeholder = q.placeholder || undefined;
  const options = q.options ?? [];
  const optional = !q.required;
  const twoUp = options.length > 1 && options.every((o) => o.length <= SHORT_OPTION);

  switch (q.type) {
    case "textarea":
      return (
        <Field label={q.label} optional={optional} htmlFor={inputId} error={error}>
          <textarea
            id={inputId}
            rows={3}
            value={text}
            required={q.required}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
      );
    case "select":
      return (
        <Field label={q.label} optional={optional} htmlFor={inputId} error={error}>
          <select
            id={inputId}
            value={text}
            required={q.required}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">{placeholder ?? t("public.form.choose")}</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Field>
      );
    case "radio":
    case "multiselect": {
      const multi = q.type === "multiselect";
      const selected = Array.isArray(value) ? value : [];
      return (
        <fieldset
          id={inputId}
          className="pub-fieldset"
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          tabIndex={-1}
        >
          <legend className="field-label">
            <span>
              {q.label}
              {optional && " "}
              {optional && <span className="optional">{t("state.optional")}</span>}
            </span>
          </legend>
          <div className={`pub-options${twoUp ? " two-up" : ""}`}>
            {options.map((o) =>
              multi ? (
                <label key={o} className="pub-option">
                  <input
                    type="checkbox"
                    value={o}
                    checked={selected.includes(o)}
                    onChange={(e) =>
                      onChange(
                        e.target.checked ? [...selected, o] : selected.filter((s) => s !== o),
                      )
                    }
                  />
                  <span>{o}</span>
                </label>
              ) : (
                <label key={o} className="pub-option">
                  <input
                    type="radio"
                    name={inputId}
                    value={o}
                    checked={text === o}
                    required={q.required}
                    onChange={() => onChange(o)}
                  />
                  <span>{o}</span>
                </label>
              ),
            )}
          </div>
          {error && <FieldError id={errorId} message={error} />}
        </fieldset>
      );
    }
    case "checkbox":
      return (
        <div className="pub-consent">
          <label className="check" htmlFor={inputId}>
            <input
              id={inputId}
              type="checkbox"
              checked={value === true}
              required={q.required}
              disabled={disabled}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(e) => onChange(e.target.checked)}
            />
            <span>
              {/* One inline run, so the Optional tag follows the label instead of a new line. */}
              <span>
                {q.label}
                {optional && " "}
                {optional && <span className="optional">{t("state.optional")}</span>}
              </span>
            </span>
          </label>
          {error && <FieldError id={errorId} message={error} />}
        </div>
      );
    default: {
      const type =
        q.type === "email"
          ? "email"
          : q.type === "phone"
            ? "tel"
            : q.type === "number"
              ? "number"
              : "text";
      return (
        <Field label={q.label} optional={optional} htmlFor={inputId} error={error}>
          <input
            id={inputId}
            type={type}
            inputMode={q.type === "number" ? "decimal" : undefined}
            autoComplete={q.type === "email" ? "email" : q.type === "phone" ? "tel" : undefined}
            value={text}
            required={q.required}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
        </Field>
      );
    }
  }
}

function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <span className="field-error" id={id}>
      <Icon name="alertCircle" size={14} />
      <span>{message}</span>
    </span>
  );
}

/** Answers carried in the URL (routing forms redirect with them), matched to the questions. */
export function prefillResponses(questions: Question[], params: URLSearchParams): Responses {
  const out: Responses = {};
  for (const q of questions) {
    const raw = params.get(q.id);
    if (raw === null || raw === "") continue;
    if (q.type === "multiselect") {
      const values = raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => (q.options ?? []).includes(s));
      if (values.length) out[q.id] = values;
    } else if (q.type === "checkbox") {
      if (raw === "true" || raw === "1" || raw === "on") out[q.id] = true;
    } else if (q.type === "select" || q.type === "radio") {
      if ((q.options ?? []).includes(raw)) out[q.id] = raw;
    } else {
      out[q.id] = raw;
    }
  }
  return out;
}

/** Required multiple choice questions with nothing picked (the browser cannot check those). */
export function missingRequired(questions: Question[], values: Responses): Question | undefined {
  return questions.find((q) => {
    if (!q.required || q.type !== "multiselect") return false;
    const v = values[q.id];
    return !Array.isArray(v) || v.length === 0;
  });
}

/** Normalised answers for the API: known ids only, empty answers dropped, numbers as numbers. */
export function cleanResponses(questions: Question[], values: Responses): Responses {
  const out: Responses = {};
  for (const q of questions) {
    const v = values[q.id];
    if (v === undefined) continue;
    switch (q.type) {
      case "checkbox":
        if (v === true) out[q.id] = true;
        break;
      case "multiselect":
        if (Array.isArray(v) && v.length) out[q.id] = v;
        break;
      case "number": {
        const s = String(v).trim();
        if (s !== "" && Number.isFinite(Number(s))) out[q.id] = Number(s);
        break;
      }
      default: {
        const s = typeof v === "string" ? v.trim() : "";
        if (s) out[q.id] = s;
      }
    }
  }
  return out;
}
