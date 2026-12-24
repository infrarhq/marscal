import type {
  Question,
  QuestionType,
  Route,
  RouteAction,
  RouteCondition,
  RoutingForm,
  RoutingFormInput,
} from "@marscal/contracts";
import type { TFunction } from "../../i18n";
import { SLUG_RE } from "../teams/util";

export type Op = RouteCondition["op"];
export type Tab = "form" | "routing" | "responses";

const TEXT_OPS: Op[] = ["equals", "not_equals", "contains"];
const CHOICE_OPS: Op[] = ["equals", "not_equals", "any_of"];
const MULTI_OPS: Op[] = ["any_of", "not_equals"];
const NUMBER_OPS: Op[] = ["equals", "not_equals", "gte", "lte"];
const CHECKBOX_OPS: Op[] = ["equals", "not_equals"];

/** Operators that make sense for a field type. */
export function opsFor(type: QuestionType | undefined): Op[] {
  switch (type) {
    case "number":
      return NUMBER_OPS;
    case "select":
    case "radio":
      return CHOICE_OPS;
    case "multiselect":
      return MULTI_OPS;
    case "checkbox":
      return CHECKBOX_OPS;
    default:
      return TEXT_OPS;
  }
}

/** Human label of an operator, worded for the field type. */
export function opLabel(t: TFunction, op: Op, type: QuestionType | undefined): string {
  if (type === "checkbox") return t(op === "equals" ? "forms.op.checked" : "forms.op.unchecked");
  if (type === "multiselect")
    return t(op === "any_of" ? "forms.op.includesAny" : "forms.op.includesNone");
  return t(`forms.op.${op}`);
}

/** Whether the condition value is a list of options. */
export function isMultiValue(op: Op, type: QuestionType | undefined): boolean {
  return op === "any_of" || type === "multiselect";
}

/** Value reset to the right shape after the field or operator changes. */
export function normalizeValue(
  value: RouteCondition["value"],
  op: Op,
  field: Question | undefined,
): RouteCondition["value"] {
  if (field?.type === "checkbox") return "true";
  const multi = isMultiValue(op, field?.type);
  if (multi) {
    const list = Array.isArray(value) ? value : value ? [value] : [];
    return field?.options ? list.filter((v) => field.options?.includes(v)) : list;
  }
  const single = Array.isArray(value) ? (value[0] ?? "") : value;
  if (field?.options && single && !field.options.includes(single)) return "";
  return single;
}

export function newCondition(field: Question | undefined): RouteCondition {
  const op = opsFor(field?.type)[0] ?? "equals";
  return { fieldId: field?.id ?? "", op, value: normalizeValue("", op, field) };
}

export interface FormDraft {
  name: string;
  slug: string;
  description: string;
  teamId: string | null;
  fields: Question[];
  routes: Route[];
  fallback: RouteAction;
}

export function draftFromForm(f: RoutingForm): FormDraft {
  return {
    name: f.name,
    slug: f.slug,
    description: f.description,
    teamId: f.teamId,
    fields: f.fields,
    routes: f.routes,
    fallback: f.fallback,
  };
}

function cleanQuestion(q: Question): Question {
  const out: Question = { id: q.id, type: q.type, label: q.label.trim(), required: q.required };
  if (q.placeholder) out.placeholder = q.placeholder;
  if (q.options) out.options = q.options.map((o) => o.trim());
  return out;
}

export function cleanAction(a: RouteAction): RouteAction {
  if (a.type === "event_type") return { type: "event_type", eventTypeId: a.eventTypeId };
  if (a.type === "url") return { type: "url", url: a.url.trim() };
  return { type: "message", message: a.message.trim() };
}

/** The request body, built field by field so no response-only keys leak in. */
export function toInput(d: FormDraft, includeTeam: boolean): RoutingFormInput {
  const body: RoutingFormInput = {
    slug: d.slug,
    name: d.name.trim(),
    description: d.description.trim(),
    fields: d.fields.map(cleanQuestion),
    routes: d.routes.map((r) => ({
      id: r.id,
      conditions: r.conditions.map((c) => ({
        fieldId: c.fieldId,
        op: c.op,
        value: Array.isArray(c.value) ? [...c.value] : c.value.trim(),
      })),
      action: cleanAction(r.action),
    })),
    fallback: cleanAction(d.fallback),
  };
  if (includeTeam) body.teamId = d.teamId;
  return body;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function actionProblem(t: TFunction, a: RouteAction): string | null {
  if (a.type === "event_type" && !a.eventTypeId) return t("forms.validate.eventType");
  if (a.type === "url" && !isHttpUrl(a.url)) return t("forms.validate.url");
  if (a.type === "message" && !a.message.trim()) return t("forms.validate.message");
  return null;
}

/** Where a problem lives, so the editor can mark the right field or route. */
export type ProblemTarget = "name" | "slug" | "fields" | `route:${number}` | "fallback";

export interface Problem {
  tab: Tab;
  message: string;
  target: ProblemTarget;
}

/** Client-side checks mirroring the API schema, grouped by editor tab. */
export function validate(t: TFunction, d: FormDraft): Problem[] {
  const out: Problem[] = [];
  if (!d.name.trim()) out.push({ tab: "form", target: "name", message: t("forms.validate.name") });
  if (!SLUG_RE.test(d.slug))
    out.push({ tab: "form", target: "slug", message: t("forms.validate.slug") });
  d.fields.forEach((f, i) => {
    const label = f.label.trim() || t("forms.validate.fieldN", { n: i + 1 });
    if (!f.label.trim())
      out.push({
        tab: "form",
        target: "fields",
        message: t("forms.validate.fieldLabel", { n: i + 1 }),
      });
    if (f.options?.some((o) => !o.trim()))
      out.push({
        tab: "form",
        target: "fields",
        message: t("forms.validate.fieldOptions", { label }),
      });
  });
  const fieldIds = new Set(d.fields.map((f) => f.id));
  d.routes.forEach((r, i) => {
    const n = i + 1;
    const target = `route:${i}` as const;
    for (const c of r.conditions) {
      const field = d.fields.find((f) => f.id === c.fieldId);
      if (!c.fieldId || !fieldIds.has(c.fieldId)) {
        out.push({ tab: "routing", target, message: t("forms.validate.conditionField", { n }) });
      } else if (field?.type !== "checkbox") {
        const empty = Array.isArray(c.value) ? c.value.length === 0 : !c.value.trim();
        if (empty)
          out.push({
            tab: "routing",
            target,
            message: t("forms.validate.conditionValue", { n, field: field?.label ?? "" }),
          });
        else if ((c.op === "gte" || c.op === "lte") && !Number.isFinite(Number(c.value)))
          out.push({ tab: "routing", target, message: t("forms.validate.conditionNumber", { n }) });
      }
    }
    const problem = actionProblem(t, r.action);
    if (problem)
      out.push({ tab: "routing", target, message: t("forms.validate.route", { n, problem }) });
  });
  const fallback = actionProblem(t, d.fallback);
  if (fallback)
    out.push({
      tab: "routing",
      target: "fallback",
      message: t("forms.validate.fallback", { problem: fallback }),
    });
  return out;
}

// ── Matching (mirrors apps/api/src/modules/routing-forms.ts) ────────────────

/** Whether one condition holds for an answer, exactly as the API decides it. */
export function conditionMatches(c: RouteCondition, answer: unknown): boolean {
  const values = Array.isArray(answer)
    ? answer.map(String)
    : answer === undefined || answer === null
      ? []
      : [String(answer)];
  const target = Array.isArray(c.value) ? c.value : [c.value];
  const lower = (s: string) => s.toLowerCase();
  switch (c.op) {
    case "equals":
      return values.some((v) => target.some((x) => lower(v) === lower(x)));
    case "not_equals":
      return !values.some((v) => target.some((x) => lower(v) === lower(x)));
    case "contains":
      return values.some((v) => target.some((x) => lower(v).includes(lower(x))));
    case "any_of":
      return values.some((v) => target.map(lower).includes(lower(v)));
    case "gte":
      return values.some((v) => Number(v) >= Number(target[0]));
    case "lte":
      return values.some((v) => Number(v) <= Number(target[0]));
  }
}

export type TraceStep =
  | { status: "matched" }
  | { status: "skipped"; failed: RouteCondition }
  | { status: "unreached" };

export interface Evaluation {
  /** Index of the winning route, or -1 when the fallback applies. */
  index: number;
  action: RouteAction;
  trace: TraceStep[];
}

/**
 * Where a guest with these answers goes: the first route whose conditions
 * all hold, otherwise the fallback. `answers` must be cleaned the way the
 * public form submits them (cleanResponses).
 */
export function evaluate(
  routes: Route[],
  fallback: RouteAction,
  answers: Record<string, unknown>,
): Evaluation {
  let index = -1;
  const trace: TraceStep[] = routes.map((r, i) => {
    if (index >= 0) return { status: "unreached" };
    const failed = r.conditions.find((c) => !conditionMatches(c, answers[c.fieldId]));
    if (failed) return { status: "skipped", failed };
    index = i;
    return { status: "matched" };
  });
  const action = index >= 0 ? (routes[index]?.action ?? fallback) : fallback;
  return { index, action, trace };
}

/** An answer as plain text: lists joined, booleans as Yes or No. */
export function answerText(t: TFunction, value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "boolean") return value ? t("forms.responses.yes") : t("forms.responses.no");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** The values of a condition as display strings. */
export function conditionValues(c: RouteCondition): string[] {
  return (Array.isArray(c.value) ? c.value : [c.value]).filter((v) => v !== "");
}

/**
 * Why a condition failed for a guest, in words: "Country is not Italy",
 * "Already a customer is not checked", "Budget has no answer".
 */
export function failureText(
  t: TFunction,
  c: RouteCondition,
  field: Question | undefined,
  answer: unknown,
): string {
  const label = field?.label ?? t("forms.routing.missingField");
  const values = conditionValues(c).join(", ");
  if (field?.type === "checkbox")
    return t(c.op === "equals" ? "forms.try.not.checked" : "forms.try.not.unchecked", { label });
  const missing =
    answer === undefined || answer === null || (Array.isArray(answer) && answer.length === 0);
  if (missing && c.op !== "not_equals") return t("forms.try.noAnswer", { label });
  if (field?.type === "multiselect")
    return t(c.op === "any_of" ? "forms.try.not.includesAny" : "forms.try.not.includesNone", {
      label,
      values,
    });
  return t(`forms.try.not.${c.op}`, { label, values });
}
