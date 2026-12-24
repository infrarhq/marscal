import type { EventType, Question, Responses, Route, RouteAction } from "@marscal/contracts";
import { useEffect, useMemo, useState } from "react";
import { plural, useT } from "../../i18n";
import { Icon } from "../icons";
import { cleanResponses, FormFields } from "../public/FormFields";
import { Button } from "../ui";
import { answerText, evaluate, failureText } from "./model";
import { describeAction, type EventsPending, useEventMeta } from "./RouteEditor";

/**
 * Try a guest: sample answers run through the same first match rules as the
 * public form, without saving anything. Reports the winning route (index,
 * -1 for Otherwise, null while nothing is filled in) through `onMatch`.
 */
export function TryGuest({
  fields,
  routes,
  fallback,
  eventTypes,
  eventsPending = false,
  onMatch,
}: {
  fields: Question[];
  routes: Route[];
  fallback: RouteAction;
  eventTypes: EventType[];
  /** Event types are not known yet (loading or failed). */
  eventsPending?: EventsPending;
  onMatch: (index: number | null) => void;
}) {
  const t = useT();
  const eventMeta = useEventMeta();
  const [values, setValues] = useState<Responses>({});
  const answers = useMemo(() => cleanResponses(fields, values), [fields, values]);
  // Without questions every guest is the same guest, so show where they go.
  const touched = fields.length === 0 || Object.keys(answers).length > 0;
  const result = useMemo(() => evaluate(routes, fallback, answers), [routes, fallback, answers]);
  // Only light up the flow for answers someone typed in.
  const matched = Object.keys(answers).length > 0 ? result.index : null;

  useEffect(() => {
    onMatch(matched);
  }, [matched, onMatch]);
  useEffect(() => () => onMatch(null), [onMatch]);

  const d = describeAction(t, result.action, eventTypes, eventsPending);
  const answered = Object.keys(answers).length;
  const note =
    result.action.type === "event_type"
      ? answered > 0
        ? plural(t, "forms.try.prefilled", answered)
        : t("forms.try.prefilledNone")
      : result.action.type === "url"
        ? t("forms.try.redirects")
        : t("forms.try.shows");
  const headline =
    result.action.type === "event_type"
      ? t("forms.try.book", { title: d.label })
      : result.action.type === "url"
        ? t("forms.try.redirect")
        : t("forms.try.message");
  const detail =
    result.action.type === "event_type"
      ? d.event
        ? eventMeta(d.event)
        : undefined
      : result.action.type === "url"
        ? result.action.url
        : result.action.message;

  const reason = (i: number) => {
    const step = result.trace[i];
    const route = routes[i];
    if (!step || !route) return "";
    if (step.status === "skipped") {
      const field = fields.find((f) => f.id === step.failed.fieldId);
      return failureText(t, step.failed, field, answers[step.failed.fieldId]);
    }
    if (step.status === "matched") {
      if (route.conditions.length === 0) return t("forms.try.always");
      const seen = new Set<string>();
      return route.conditions
        .filter((c) => !seen.has(c.fieldId) && seen.add(c.fieldId))
        .map((c) => {
          const field = fields.find((f) => f.id === c.fieldId);
          const value = answerText(t, answers[c.fieldId]);
          return value ? `${field?.label ?? c.fieldId} ${value}` : (field?.label ?? c.fieldId);
        })
        .join(", ");
    }
    return "";
  };

  return (
    <aside className="rf-try" aria-labelledby="rf-try-title">
      <div className="rf-try-head">
        <div className="stack-sm">
          <h2 id="rf-try-title">{t("forms.try.title")}</h2>
          <p className="muted small">{t("forms.try.lead")}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon="refresh"
          disabled={Object.keys(values).length === 0}
          title={Object.keys(values).length === 0 ? t("forms.try.resetDisabled") : undefined}
          onClick={() => setValues({})}
        >
          {t("forms.try.reset")}
        </Button>
      </div>

      <div className="rf-try-result" aria-live="polite">
        {!touched ? (
          <p className="muted small">{t("forms.try.empty")}</p>
        ) : (
          <>
            <div className="rf-try-match">
              <span className="rf-node sm matched" aria-hidden="true">
                {result.index >= 0 ? result.index + 1 : <Icon name="arrowRight" size={12} />}
              </span>
              <span className="strong">
                {result.index >= 0
                  ? t("forms.try.matches", { n: result.index + 1 })
                  : t("forms.try.fallback")}
              </span>
            </div>
            <div className="rf-try-dest">
              <span className="icon-tile">
                <Icon name={d.icon} size={16} />
              </span>
              <div className="rf-try-dest-text">
                <span className="strong">{headline}</span>
                {detail && <span className="muted small rf-clamp">{detail}</span>}
              </div>
            </div>
            <p className="muted small rf-try-note">{note}</p>
          </>
        )}
      </div>

      <div className="rf-try-section">
        <span className="overline">{t("forms.try.sample")}</span>
        {fields.length === 0 ? (
          <p className="muted small">{t("forms.try.noFields")}</p>
        ) : (
          <div className="rf-try-fields">
            <FormFields questions={fields} values={values} onChange={setValues} idPrefix="try" />
          </div>
        )}
      </div>
      {touched && routes.length > 0 && (
        <div className="rf-try-section">
          <span className="overline">{t("forms.try.order")}</span>
          <ol className="rf-trace">
            {routes.map((r, i) => {
              const status = result.trace[i]?.status ?? "unreached";
              return (
                <li key={r.id} className={`rf-trace-row ${status}`}>
                  <span className="rf-node xs" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="rf-trace-status">
                    <span className="sr-only">{t("forms.routing.routeN", { n: i + 1 })}: </span>
                    {t(`forms.try.status.${status}`)}
                  </span>
                  <span className="rf-trace-reason">{reason(i)}</span>
                </li>
              );
            })}
            {result.index < 0 && (
              <li className="rf-trace-row matched">
                <span className="rf-node xs" aria-hidden="true">
                  <Icon name="arrowRight" size={10} />
                </span>
                <span className="rf-trace-status">{t("forms.try.status.applied")}</span>
                <span className="rf-trace-reason">{t("forms.routing.fallback")}</span>
              </li>
            )}
          </ol>
        </div>
      )}
    </aside>
  );
}
