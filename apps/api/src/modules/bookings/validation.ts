import type { Question, Responses } from "@marscal/contracts";
import { badRequest } from "../../lib/errors.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ()./-]{6,25}$/;

/**
 * Checks booking-form answers against the event's questions and returns only
 * known fields, normalised. Unknown keys are dropped rather than stored.
 */
export function validateResponses(
  questions: Question[],
  input: Responses | undefined,
  opts: { requirePhone: boolean },
): Responses {
  const answers = input ?? {};
  const out: Responses = {};
  const fail = (q: Question | { label: string }, why: string) => {
    throw badRequest("invalid_response", `${q.label}: ${why}`);
  };

  for (const q of questions) {
    const raw = answers[q.id];
    const empty =
      raw === undefined ||
      raw === null ||
      raw === "" ||
      (Array.isArray(raw) && raw.length === 0) ||
      raw === false;
    if (empty) {
      if (q.required) fail(q, "this field is required");
      continue;
    }
    switch (q.type) {
      case "text":
      case "textarea":
        if (typeof raw !== "string" || raw.length > (q.type === "text" ? 500 : 5000))
          fail(q, "invalid text");
        out[q.id] = (raw as string).trim();
        break;
      case "email":
        if (typeof raw !== "string" || !EMAIL.test(raw)) fail(q, "invalid email address");
        out[q.id] = (raw as string).trim();
        break;
      case "phone":
        if (typeof raw !== "string" || !PHONE.test(raw)) fail(q, "invalid phone number");
        out[q.id] = (raw as string).trim();
        break;
      case "number": {
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(n)) fail(q, "must be a number");
        out[q.id] = n;
        break;
      }
      case "select":
      case "radio":
        if (typeof raw !== "string" || !(q.options ?? []).includes(raw))
          fail(q, "choose one of the options");
        out[q.id] = raw as string;
        break;
      case "multiselect": {
        const values = Array.isArray(raw) ? raw : [raw];
        if (!values.every((v) => typeof v === "string" && (q.options ?? []).includes(v)))
          fail(q, "choose from the options");
        out[q.id] = values as string[];
        break;
      }
      case "checkbox":
        if (raw !== true && raw !== "true") fail(q, "must be checked");
        out[q.id] = true;
        break;
    }
  }

  if (opts.requirePhone) {
    const phone = answers.phone;
    if (typeof phone !== "string" || !PHONE.test(phone))
      fail({ label: "Phone number" }, "required for a phone call");
    out.phone = (phone as string).trim();
  }
  return out;
}
