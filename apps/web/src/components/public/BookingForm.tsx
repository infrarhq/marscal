import type {
  BookingCreated,
  BookingRequest,
  PublicBooking,
  PublicEventType,
  Responses,
} from "@marscal/contracts";
import { DateTime } from "luxon";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { plural, useT } from "../../i18n";
import { browserZone, formatDuration, timeFormat } from "../../lib/time";
import { Icon } from "../icons";
import { Alert, Button, ErrorNote, Field, IconButton } from "../ui";
import { FigureRange } from "./EventMeta";
import { cleanResponses, FormFields, missingRequired, prefillResponses } from "./FormFields";
import { BookingSteps, locationIcon, locationLabelKey } from "./PublicLayout";

export interface RescheduleContext {
  uid: string;
  token: string;
  booking: PublicBooking;
  series?: boolean;
}

const NOTES_MAX = 5000;
/** Recurring preview: dates listed before "and N more". */
const PREVIEW_DATES = 6;

/** Second step of the booker: who is coming and what they want to share. */
export function BookingForm({
  event,
  slot,
  duration,
  zone,
  hour12,
  reschedule,
  onBack,
  onBooked,
  onConflict,
}: {
  event: PublicEventType;
  slot: string;
  duration: number;
  zone: string;
  hour12: boolean;
  reschedule: RescheduleContext | null;
  onBack: () => void;
  onBooked: (res: BookingCreated) => void;
  onConflict: (code: string) => void;
}) {
  const t = useT();
  const [params] = useSearchParams();
  const [name, setName] = useState(() => params.get("name") ?? "");
  const [email, setEmail] = useState(() => params.get("email") ?? "");
  const [notes, setNotes] = useState(() => params.get("notes") ?? "");
  const [phone, setPhone] = useState(() => params.get("phone") ?? "");
  const [values, setValues] = useState<Responses>(() => prefillResponses(event.questions, params));
  const [count, setCount] = useState(event.recurrence?.maxCount ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // The time step unmounts the button that had focus: continue from the title.
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  const prefilled = useMemo(
    () =>
      ["name", "email", "notes", "phone", ...event.questions.map((q) => q.id)].some((k) =>
        params.get(k),
      ),
    [params, event.questions],
  );

  const start = DateTime.fromISO(slot, { zone });
  const end = start.plus({ minutes: duration });
  const fmt = timeFormat(hour12);
  const range = <FigureRange start={start.toFormat(fmt)} end={end.toFormat(fmt)} />;
  const needsPhone =
    event.locationKind === "phone" && !event.questions.some((q) => q.id === "phone");
  const recurrence = reschedule ? null : event.recurrence;
  const location = event.locationAddress ?? t(locationLabelKey(event.locationKind));

  const occurrences = useMemo(() => {
    if (!recurrence) return [];
    return Array.from({ length: count }, (_, i) =>
      start.plus(recurrence.interval === "week" ? { weeks: i } : { months: i }),
    );
  }, [recurrence, count, start]);
  const last = occurrences.length > 1 ? occurrences[occurrences.length - 1] : undefined;

  const changeAnswers = (next: Responses) => {
    setValues(next);
    if (Object.values(fieldErrors).some(Boolean)) setFieldErrors({});
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const missing = missingRequired(event.questions, values);
    if (missing) {
      // The message sits under the question, so it does not repeat the label.
      setFieldErrors({ [missing.id]: t("public.form.pickOne") });
      // Option groups: focus lands on the first option, so the keyboard can answer at once.
      requestAnimationFrame(() => {
        const field = formRef.current?.querySelector<HTMLElement>(`#bk-${CSS.escape(missing.id)}`);
        (field?.querySelector<HTMLElement>("input") ?? field)?.focus({ preventScroll: true });
        // Centred, so a sticky action bar on phones never covers it.
        field?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      return;
    }
    const body: BookingRequest = { eventTypeId: event.id, start: slot };
    if (duration !== event.durationMinutes) body.durationMinutes = duration;
    if (reschedule) {
      body.rescheduleUid = reschedule.uid;
      body.manageToken = reschedule.token;
      if (reschedule.series) body.rescheduleSeries = true;
    } else {
      body.attendee = {
        name: name.trim(),
        email: email.trim(),
        timezone: event.lockedTimezone ? browserZone : zone,
      };
      if (notes.trim()) body.notes = notes.trim();
      const responses = cleanResponses(event.questions, values);
      if (needsPhone) responses.phone = phone.trim();
      if (Object.keys(responses).length) body.responses = responses;
      if (recurrence && count > 1) body.recurringCount = count;
    }
    setBusy(true);
    setError(undefined);
    try {
      onBooked(await api.book(body));
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        (err.code === "slot_unavailable" || err.code === "slot_full")
      ) {
        onConflict(err.code);
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  }

  const submitLabel = reschedule
    ? t(reschedule.series ? "public.form.rescheduleSeries" : "public.form.reschedule")
    : event.requiresConfirmation
      ? t("public.form.request")
      : t("public.form.confirm");

  const subtitle = reschedule
    ? t("public.form.subtitle.reschedule")
    : event.requiresConfirmation
      ? t("public.form.subtitle.request", { name: event.owner.name })
      : t(`public.form.subtitle.${subtitleKind(event.locationKind)}`);

  const oldStart = reschedule ? DateTime.fromISO(reschedule.booking.startAt, { zone }) : null;
  const oldEnd = reschedule ? DateTime.fromISO(reschedule.booking.endAt, { zone }) : null;

  return (
    <section className="pub-form-col pub-fade" aria-labelledby="bk-title">
      <div className="pub-form-top">
        <Button variant="ghost" icon="chevronLeft" className="pub-back-top" onClick={onBack}>
          {t("public.form.back")}
        </Button>
        <BookingSteps step={2} />
      </div>

      <header className="pub-form-head">
        <h2 id="bk-title" ref={titleRef} tabIndex={-1} className="pub-form-title">
          {reschedule ? t("public.form.rescheduleTitle") : t("public.form.title")}
        </h2>
        <p className="pub-form-sub">{subtitle}</p>
      </header>

      {reschedule?.series && <Alert tone="info">{t("public.reschedule.seriesNotice")}</Alert>}

      {/* Phones: the host panel is hidden on this step, so the ticket sits on top.
          A reschedule shows the From and To cards instead. */}
      {!reschedule && (
        <div className="pub-mticket">
          <div className="pub-mticket-main">
            <span className="pub-mticket-date" aria-hidden="true">
              <span className="pub-mticket-wd">{start.toFormat("ccc")}</span>
              <span className="pub-mticket-day">{start.toFormat("d")}</span>
              <span className="pub-mticket-mo">{start.toFormat("LLL")}</span>
            </span>
            <span className="pub-mticket-info">
              <span className="sr-only">{start.toLocaleString(DateTime.DATE_HUGE)}</span>
              <span className="pub-mticket-range">{range}</span>
              <span className="pub-mticket-title">
                {t("public.ticket.with", { title: event.title, name: event.owner.name })}
              </span>
              <span className="pub-mticket-meta">
                <Icon name={locationIcon(event.locationKind)} size={14} />
                <span>
                  {location} · {formatDuration(t, duration)}
                </span>
              </span>
            </span>
          </div>
          <div className="pub-mticket-foot">
            <span className="pub-mticket-zone">
              <Icon name="globe" size={14} />
              {zone.replaceAll("_", " ")}
            </span>
            <button type="button" className="link-btn pub-change-time" onClick={onBack}>
              {t("public.ticket.changeTime")}
            </button>
          </div>
        </div>
      )}

      {reschedule && oldStart && oldEnd && (
        <div className="pub-move">
          <div className="pub-move-card from">
            <span className="overline">{t("public.form.from")}</span>
            <span className="pub-move-when">
              <s>
                {oldStart.toFormat("ccc d LLL")} ·{" "}
                <FigureRange start={oldStart.toFormat(fmt)} end={oldEnd.toFormat(fmt)} />
              </s>
            </span>
          </div>
          <Icon name="arrowRight" size={16} />
          <div className="pub-move-card to">
            <span className="overline">{t("public.form.to")}</span>
            <span className="pub-move-when">
              {start.toFormat("ccc d LLL")} · {range}
            </span>
          </div>
        </div>
      )}

      <form ref={formRef} id="bk-form" className="pub-form" onSubmit={submit}>
        <fieldset className="pub-form-fields" disabled={busy}>
          {!reschedule && (
            <>
              {prefilled && (
                <p className="pub-prefilled">
                  <Icon name="check" size={14} />
                  {t("public.form.prefilled")}
                </p>
              )}
              <div className="pub-form-pair">
                <Field label={t("public.form.name")} htmlFor="bk-name">
                  <input
                    id="bk-name"
                    autoComplete="name"
                    required
                    maxLength={200}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field label={t("public.form.email")} htmlFor="bk-email">
                  <input
                    id="bk-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={320}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
              </div>
              {needsPhone && (
                <Field
                  label={t("public.form.phone")}
                  hint={t("public.form.phoneHint")}
                  htmlFor="bk-phone"
                >
                  <input
                    id="bk-phone"
                    type="tel"
                    autoComplete="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </Field>
              )}
              <FormFields
                questions={event.questions}
                values={values}
                onChange={changeAnswers}
                idPrefix="bk"
                errors={fieldErrors}
              />
              <Field label={t("public.form.notes")} optional htmlFor="bk-notes">
                <div className="pub-textarea">
                  <textarea
                    id="bk-notes"
                    rows={3}
                    maxLength={NOTES_MAX}
                    placeholder={t("public.form.notesPlaceholder")}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                  {notes.length > 0 && (
                    <span className="pub-counter" aria-hidden="true">
                      {notes.length} / {NOTES_MAX}
                    </span>
                  )}
                </div>
              </Field>
              {recurrence && (
                <div className="pub-recurring">
                  <div className="pub-recurring-head">
                    <span className="pub-recurring-label">
                      <Icon name="repeat" size={16} />
                      <span id="bk-repeat-label">
                        {t(`public.form.repeat.${recurrence.interval}`)}
                      </span>
                    </span>
                    {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of stepper buttons */}
                    <div className="pub-stepper" role="group" aria-labelledby="bk-repeat-label">
                      <IconButton
                        icon="minus"
                        size="sm"
                        variant="secondary"
                        label={t("public.form.repeat.less")}
                        disabled={count <= 1}
                        onClick={() => setCount((c) => Math.max(1, c - 1))}
                      />
                      <output className="pub-stepper-value" aria-live="polite">
                        <span aria-hidden="true">{count}</span>
                        <span className="sr-only">
                          {plural(t, "public.form.occurrences", count)}
                        </span>
                      </output>
                      <IconButton
                        icon="plus"
                        size="sm"
                        variant="secondary"
                        label={t("public.form.repeat.more")}
                        disabled={count >= recurrence.maxCount}
                        onClick={() => setCount((c) => Math.min(recurrence.maxCount, c + 1))}
                      />
                    </div>
                  </div>
                  {occurrences.length > 1 && (
                    <ul className="pub-recurring-dates">
                      {occurrences.slice(0, PREVIEW_DATES).map((d) => (
                        <li key={d.toISO()}>{d.toFormat("ccc d LLL")}</li>
                      ))}
                      {occurrences.length > PREVIEW_DATES && (
                        <li className="more">
                          {plural(
                            t,
                            "public.form.repeat.andMore",
                            occurrences.length - PREVIEW_DATES,
                          )}
                        </li>
                      )}
                    </ul>
                  )}
                  <span className="pub-recurring-note">
                    {last
                      ? t("public.form.repeatUntil", { date: last.toFormat("ccc d LLL") })
                      : t("public.form.repeatOnce")}
                  </span>
                </div>
              )}
            </>
          )}
        </fieldset>

        <ErrorNote error={error} />

        <div className="pub-form-actions">
          <Button icon="chevronLeft" className="pub-back" onClick={onBack} disabled={busy}>
            {t("public.form.back")}
          </Button>
          {!reschedule && (
            <span className="pub-privacy">
              <Icon name="lock" size={14} />
              {t("public.form.sharedWith", { name: event.owner.name })}
            </span>
          )}
          <Button type="submit" variant="primary" className="pub-submit" loading={busy}>
            {busy ? t("public.form.booking") : submitLabel}
          </Button>
        </div>
      </form>
    </section>
  );
}

function subtitleKind(kind: string): "online" | "phone" | "in_person" | "other" {
  if (["video", "google_meet", "microsoft_teams", "link"].includes(kind)) return "online";
  if (kind === "phone" || kind === "in_person") return kind;
  return "other";
}
