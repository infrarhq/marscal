import { type BookingCreated, type PublicEventType, publicPath } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api } from "../../api";
import { BookingForm, type RescheduleContext } from "../../components/public/BookingForm";
import { EventMeta, FigureRange, TimeTicket, ZonePicker } from "../../components/public/EventMeta";
import { MonthCalendar } from "../../components/public/MonthCalendar";
import {
  OutOfOfficeBanner,
  PublicFooter,
  PublicProblem,
  PublicShell,
  postToParent,
  publicHref,
  useDocumentTitle,
  useHour12,
} from "../../components/public/PublicLayout";
import { monthStart, type Slot, useMonthSlots } from "../../components/public/useMonthSlots";
import {
  Alert,
  Button,
  buttonClass,
  ErrorNote,
  Segmented,
  Skeleton,
  useLoad,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { browserZone, timeFormat } from "../../lib/time";
import { useSession } from "../../session";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Booker width from which the times sit beside the calendar (container, not viewport). */
const SIDE_BY_SIDE = 680;

type DayPart = "morning" | "afternoon" | "evening";

export function BookingPage({
  kind,
  embedded,
  slug,
  eventSlug,
}: {
  kind: "user" | "team";
  embedded?: boolean;
  slug: string;
  eventSlug: string;
}) {
  const t = useT();
  const { config } = useSession();
  const organisation = config?.organisationSlug || undefined;
  const [params] = useSearchParams();
  const rescheduleUid = params.get("reschedule");
  const rescheduleToken = params.get("token");

  const event = useLoad(
    () => api.publicEvent({ kind, slug }, eventSlug, organisation),
    [kind, slug, eventSlug, organisation],
  );
  const original = useLoad(
    () =>
      rescheduleUid && rescheduleToken
        ? api.publicBooking(rescheduleUid, rescheduleToken)
        : Promise.resolve(null),
    [rescheduleUid, rescheduleToken],
  );
  useDocumentTitle(event.data ? `${event.data.title} · ${event.data.owner.name}` : undefined);

  const data = event.data;
  const footer = data ? (
    <PublicFooter organizationName={data.organizationName} bookingFooter={data.bookingFooter} />
  ) : undefined;
  const ownerPath = publicHref(
    publicPath(config?.organisationSlug ?? "", kind === "team" ? `/team/${slug}` : `/${slug}`),
    embedded,
  );

  let body: ReactNode;
  if (event.error && !data)
    body = (
      <PublicProblem
        error={event.error}
        onRetry={event.reload}
        action={
          <Link className={buttonClass()} to={ownerPath}>
            {t("public.problem.otherWays")}
          </Link>
        }
      />
    );
  else if (!data || (rescheduleUid && original.loading)) body = <BookerSkeleton />;
  else {
    const reschedule: RescheduleContext | null =
      rescheduleUid && rescheduleToken && original.data
        ? {
            uid: rescheduleUid,
            token: rescheduleToken,
            booking: original.data,
            series: params.get("series") === "1",
          }
        : null;
    body = (
      <>
        {data.outOfOffice && (
          <OutOfOfficeBanner notice={data.outOfOffice} name={data.owner.name} embedded={embedded} />
        )}
        {rescheduleUid && original.error ? (
          <div className="pub-notice">
            <Alert tone="warning">{t("public.reschedule.invalid")}</Alert>
          </div>
        ) : null}
        <Booker key={data.id} event={data} embedded={embedded} reschedule={reschedule} />
      </>
    );
  }

  return (
    <PublicShell
      embedded={embedded}
      footer={footer}
      brand={data}
      narrow={Boolean(event.error && !data)}
    >
      {body}
    </PublicShell>
  );
}

function Booker({
  event,
  embedded,
  reschedule,
}: {
  event: PublicEventType;
  embedded?: boolean;
  reschedule: RescheduleContext | null;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { config } = useSession();
  const [params, setParams] = useSearchParams();
  const [zone, setZone] = useState(event.lockedTimezone ?? browserZone);
  const [hour12, setHour12] = useHour12();
  const [conflict, setConflict] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const timesRef = useRef<HTMLElement>(null);
  const bookerRef = useRef<HTMLDivElement>(null);

  // Duration, selected day and slot live in the URL so links and the back button work.
  const durations = useMemo(
    () => [...new Set([event.durationMinutes, ...event.durationOptions])].sort((a, b) => a - b),
    [event.durationMinutes, event.durationOptions],
  );
  const durationParam = Number(params.get("duration"));
  const duration = durations.includes(durationParam) ? durationParam : event.durationMinutes;
  const dateParam = params.get("date");
  const date =
    dateParam && ISO_DATE.test(dateParam) && DateTime.fromISO(dateParam).isValid ? dateParam : null;
  const slotParam = params.get("slot");
  const slot = slotParam && DateTime.fromISO(slotParam).isValid ? slotParam : null;

  const update = useCallback(
    (changes: Record<string, string | null>, push = false) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v === null) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: !push },
      );
    },
    [setParams],
  );

  const nowMonth = DateTime.now().setZone(zone).toFormat("yyyy-MM");
  const [monthKey, setMonthKey] = useState(() => {
    const fromDate = date?.slice(0, 7);
    return fromDate && fromDate >= nowMonth ? fromDate : nowMonth;
  });
  const month = useMemo(() => monthStart(monthKey, zone), [monthKey, zone]);
  const {
    slots,
    error: slotsError,
    refresh,
  } = useMonthSlots(
    event.id,
    monthKey,
    zone,
    duration === event.durationMinutes ? undefined : duration,
  );

  const byDay = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of slots ?? []) {
      const day = DateTime.fromISO(s.start, { zone }).toISODate() ?? "";
      const list = map.get(day);
      if (list) list.push(s);
      else map.set(day, [s]);
    }
    return map;
  }, [slots, zone]);
  const available = useMemo(() => new Set(byDay.keys()), [byDay]);

  const sideBySide = () => (bookerRef.current?.offsetWidth ?? 0) >= SIDE_BY_SIDE;

  // Jump ahead (up to two months) to the first month with open times, then
  // preselect its first day when the times sit beside the calendar.
  const [autoJumps, setAutoJumps] = useState(date ? 0 : 2);
  const [autoPick, setAutoPick] = useState(!date);
  const [jumped, setJumped] = useState(false);
  useEffect(() => {
    if (!slots) return;
    if (slots.length === 0 && autoJumps > 0) {
      setAutoJumps((n) => n - 1);
      setJumped(true);
      setMonthKey((m) => monthStart(m, zone).plus({ months: 1 }).toFormat("yyyy-MM"));
      return;
    }
    setAutoJumps(0);
    if (autoPick) {
      setAutoPick(false);
      const first = [...available][0];
      if (first && !date && (bookerRef.current?.offsetWidth ?? 0) >= SIDE_BY_SIDE)
        update({ date: first });
    }
  }, [slots, autoJumps, autoPick, available, date, zone, update]);

  const goMonth = (delta: number) => {
    setAutoJumps(0);
    setAutoPick(false);
    setJumped(false);
    setMonthKey(month.plus({ months: delta }).toFormat("yyyy-MM"));
  };

  const backToToday = () => {
    setAutoJumps(0);
    setAutoPick(false);
    setJumped(false);
    setMonthKey(nowMonth);
  };

  const pickDay = (iso: string) => {
    setConflict(null);
    setPicked(null);
    update({ date: iso, slot: null });
    // Embeds never scroll the host page; the iframe grows to fit instead.
    if (!embedded && !sideBySide()) {
      requestAnimationFrame(() =>
        timesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  };

  const confirmSlot = (iso: string) => {
    setConflict(null);
    update({ slot: iso }, true);
    if (!embedded && !sideBySide()) {
      requestAnimationFrame(() =>
        bookerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  };

  const backToTimes = () => {
    setPicked(slot);
    refocusSlot.current = true;
    update({ slot: null });
  };

  // Back from the details step: focus returns to the picked time.
  const refocusSlot = useRef(false);
  useEffect(() => {
    if (slot || !refocusSlot.current) return;
    refocusSlot.current = false;
    bookerRef.current?.querySelector<HTMLElement>(".pub-slot.selected")?.focus();
  }, [slot]);

  const onConflict = (code: string) => {
    setConflict(code === "slot_full" ? t("public.conflict.full") : t("public.conflict.taken"));
    setPicked(null);
    update({ slot: null });
    refresh();
    showConflict.current = true;
  };

  // One column: the conflict notice sits with the times, below the calendar,
  // so bring it into view once the time step is back.
  const showConflict = useRef(false);
  useEffect(() => {
    if (slot || !conflict || !showConflict.current) return;
    showConflict.current = false;
    if (!embedded && (bookerRef.current?.offsetWidth ?? 0) < SIDE_BY_SIDE)
      timesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [slot, conflict, embedded]);

  const onBooked = (res: BookingCreated) => {
    const start = slot ?? "";
    if (embedded) postToParent({ type: "marscal:booked", uid: res.uid, start });
    if (event.successRedirectUrl) {
      try {
        const url = new URL(event.successRedirectUrl);
        url.searchParams.set("uid", res.uid);
        url.searchParams.set("start", start);
        window.location.href = url.toString();
        return;
      } catch {
        // An invalid redirect falls back to our own confirmation page.
      }
    }
    const qs = new URLSearchParams({ token: res.manageToken, done: "1" });
    if (embedded) qs.set("embed", "1");
    navigate(
      `${publicHref(publicPath(config?.organisationSlug ?? "", `/booking/${encodeURIComponent(res.uid)}`), embedded)}?${qs}`,
    );
  };

  // The times follow the visible month; a day picked in another month waits.
  const shownDate = date?.startsWith(monthKey) ? date : null;
  const daySlots = shownDate ? (byDay.get(shownDate) ?? []) : [];
  const fmt = timeFormat(hour12);
  const loadingMonth = slots === undefined && !slotsError;
  const monthEmpty = Boolean(slots && slots.length === 0 && autoJumps === 0);
  const dayTitle = shownDate ? DateTime.fromISO(shownDate, { zone }) : null;
  const local = (iso: string) => DateTime.fromISO(iso, { zone });
  const pickedSlot = picked && daySlots.some((s) => s.start === picked) ? picked : null;

  const groups = useMemo(() => {
    const out: { part: DayPart; slots: Slot[] }[] = [];
    for (const s of daySlots) {
      const h = DateTime.fromISO(s.start, { zone }).hour;
      const part: DayPart = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
      const last = out[out.length - 1];
      if (last?.part === part) last.slots.push(s);
      else out.push({ part, slots: [s] });
    }
    return out;
  }, [daySlots, zone]);

  const hourToggle = (
    <Segmented
      value={hour12 ? "12" : "24"}
      onChange={(v) => setHour12(v === "12")}
      label={t("public.slots.hourFormat")}
      options={[
        { value: "24", label: t("public.meta.hour24") },
        { value: "12", label: t("public.meta.hour12") },
      ]}
    />
  );

  const start = slot ? local(slot) : null;
  const nextMonth = month.plus({ months: 1 }).toFormat("LLLL");

  const current = reschedule ? local(reschedule.booking.startAt) : null;

  return (
    <>
      {current && (
        <div className="pub-notice">
          <Alert
            tone="info"
            title={t(
              reschedule?.series ? "public.reschedule.bannerSeries" : "public.reschedule.banner",
            )}
          >
            <span className="pub-notice-current">
              {t("public.reschedule.current")}{" "}
              <s>
                {current.toFormat("ccc d LLL")}, {current.toFormat(fmt)}
              </s>
            </span>
          </Alert>
        </div>
      )}
      <div
        ref={bookerRef}
        className={`card pub-booker pub-fade ${slot ? "step-details" : "step-time"}`}
      >
        <EventMeta
          event={event}
          durations={durations}
          duration={duration}
          onDuration={
            slot
              ? undefined
              : (d) => {
                  setPicked(null);
                  update({ duration: d === event.durationMinutes ? null : String(d), slot: null });
                }
          }
          step={slot ? 2 : 1}
        >
          {start ? (
            <TimeTicket
              start={start}
              end={start.plus({ minutes: duration })}
              zone={zone}
              hour12={hour12}
            />
          ) : (
            <ZonePicker
              zone={zone}
              onZone={setZone}
              locked={event.lockedTimezone}
              hour12={hour12}
            />
          )}
        </EventMeta>

        {slot ? (
          <BookingForm
            event={event}
            slot={slot}
            duration={duration}
            zone={zone}
            hour12={hour12}
            reschedule={reschedule}
            onBack={backToTimes}
            onBooked={onBooked}
            onConflict={onConflict}
          />
        ) : (
          <>
            <section className="pub-cal-col" aria-label={t("public.cal.label")}>
              <MonthCalendar
                month={month}
                available={available}
                selected={date}
                loading={loadingMonth}
                canGoPrev={monthKey > nowMonth}
                onSelect={pickDay}
                onPrev={() => goMonth(-1)}
                onNext={() => goMonth(1)}
              />
              {jumped && !loadingMonth && !monthEmpty && !slotsError && (
                <p className="pub-cal-note">
                  {t("public.cal.jumped", { month: month.toFormat("LLLL") })}{" "}
                  <button type="button" className="link-btn" onClick={backToToday}>
                    {t("public.cal.backToToday")}
                  </button>
                </p>
              )}
              {slotsError ? (
                <div className="pub-cal-msg">
                  <ErrorNote error={slotsError} onRetry={refresh} />
                </div>
              ) : (
                monthEmpty && (
                  <div className="pub-cal-msg pub-cal-empty" role="status">
                    <p className="pub-cal-empty-title">
                      {jumped
                        ? t("public.cal.rangeEmpty", {
                            from: monthStart(nowMonth, zone).toFormat("LLLL"),
                            to: month.toFormat("LLLL"),
                          })
                        : t("public.cal.monthEmpty", {
                            month: month.toFormat("LLLL"),
                          })}
                    </p>
                    <p className="pub-cal-empty-text">{t("public.cal.monthEmptyText")}</p>
                    <Button size="sm" iconEnd="chevronRight" onClick={() => goMonth(1)}>
                      {t("public.cal.tryMonth", { month: nextMonth })}
                    </Button>
                  </div>
                )
              )}
            </section>

            <section ref={timesRef} className="pub-times" aria-labelledby="pub-times-title">
              <div className="pub-times-head">
                <div className="pub-times-day">
                  <h2 id="pub-times-title" className="pub-day-title">
                    {dayTitle ? (
                      <>
                        <span className="wide">{dayTitle.toFormat("cccc d")}</span>
                        <span className="narrow">{dayTitle.toFormat("cccc d LLLL")}</span>
                      </>
                    ) : (
                      t("public.slots.pickDay")
                    )}
                  </h2>
                  {dayTitle && !loadingMonth && daySlots.length > 0 && (
                    <p className="pub-times-count">
                      {plural(t, "public.slots.count", daySlots.length)}
                    </p>
                  )}
                </div>
                <div className="pub-times-prefs">
                  <ZonePicker
                    zone={zone}
                    onZone={setZone}
                    locked={event.lockedTimezone}
                    hour12={hour12}
                    compact
                  />
                  {hourToggle}
                </div>
              </div>

              <div className="pub-times-body" aria-live="polite">
                {conflict && (
                  <div className="pub-times-alert">
                    <Alert tone="warning">{conflict}</Alert>
                  </div>
                )}
                {loadingMonth ? (
                  <div className="pub-slot-list loading" aria-busy="true">
                    <Skeleton height={16} width={64} />
                    {[0, 1, 2, 3, 4].map((i) => (
                      <Skeleton key={i} height={44} radius={8} />
                    ))}
                  </div>
                ) : !shownDate ? (
                  <p className="pub-times-empty">
                    {slotsError
                      ? t("public.slots.errorHint")
                      : monthEmpty
                        ? t("public.slots.monthEmptyHint")
                        : t("public.slots.pickDayHint")}
                  </p>
                ) : daySlots.length === 0 ? (
                  <p className="pub-times-empty">{t("public.slots.noneThisDay")}</p>
                ) : (
                  <div className="pub-slot-list">
                    {groups.map((g) => (
                      // biome-ignore lint/a11y/useSemanticElements: a labelled group of time buttons
                      <div
                        key={`${g.part}-${g.slots[0]?.start}`}
                        className="pub-slot-group"
                        role="group"
                        aria-labelledby={`pub-part-${g.part}`}
                      >
                        <h3 id={`pub-part-${g.part}`} className="overline">
                          {t(`public.slots.${g.part}`)}
                        </h3>
                        {g.slots.map((s) => {
                          const selected = s.start === pickedSlot;
                          const lastSeat = s.seatsLeft === 1;
                          return (
                            <div
                              key={s.start}
                              className={`pub-slot-row${selected ? " picked" : ""}`}
                            >
                              <button
                                type="button"
                                className={`pub-slot${selected ? " selected" : ""}`}
                                aria-pressed={selected}
                                onClick={(e) => {
                                  setPicked(s.start);
                                  // On phones the Next bar appears at the bottom; keep the
                                  // picked time above it (scroll-margin in public.css).
                                  if (!embedded) {
                                    const el = e.currentTarget;
                                    requestAnimationFrame(() => {
                                      const bar = document.querySelector(".pub-pickbar");
                                      if (!(bar instanceof HTMLElement) || !bar.offsetParent)
                                        return;
                                      const covered =
                                        el.getBoundingClientRect().bottom >
                                        bar.getBoundingClientRect().top - 12;
                                      if (covered)
                                        el.scrollIntoView({ behavior: "smooth", block: "end" });
                                    });
                                  }
                                }}
                              >
                                <span className="pub-slot-time">
                                  {local(s.start).toFormat(fmt)}
                                </span>
                                {s.seatsLeft !== undefined && (
                                  <span className={`pub-slot-seats${lastSeat ? " last" : ""}`}>
                                    {plural(t, "public.slots.seatsLeft", s.seatsLeft)}
                                  </span>
                                )}
                              </button>
                              {selected && (
                                <Button
                                  variant="primary"
                                  className="pub-slot-next"
                                  onClick={() => confirmSlot(s.start)}
                                >
                                  {t("public.slots.next")}
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {pickedSlot && (
              <div className="pub-pickbar">
                <div className="pub-pickbar-summary">
                  <span>{local(pickedSlot).toFormat("ccc d LLLL")}</span>
                  <span className="pub-pickbar-range">
                    <FigureRange
                      start={local(pickedSlot).toFormat(fmt)}
                      end={local(pickedSlot).plus({ minutes: duration }).toFormat(fmt)}
                    />
                  </span>
                </div>
                <Button variant="primary" block onClick={() => confirmSlot(pickedSlot)}>
                  {t("public.slots.next")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

function BookerSkeleton() {
  return (
    <div className="card pub-booker step-time pub-skeleton" aria-busy="true">
      <div className="pub-host-panel">
        <div className="pub-host">
          <div className="skeleton pub-skel-avatar" />
          <div className="stack-sm grow">
            <Skeleton height={16} width="70%" />
            <Skeleton height={14} width="45%" />
          </div>
        </div>
        <div className="stack">
          <Skeleton height={28} width="75%" />
          <Skeleton height={16} width="40%" />
          <Skeleton height={16} width="55%" />
        </div>
        <div className="stack-sm">
          <Skeleton height={14} />
          <Skeleton height={14} width="90%" />
          <Skeleton height={14} width="60%" />
        </div>
      </div>
      <div className="pub-cal-col">
        <div className="pub-cal-head">
          <Skeleton height={28} width={180} />
          <Skeleton height={36} width={76} />
        </div>
        <div className="pub-cal-grid">
          {Array.from({ length: 35 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
            <div key={i} className="pub-day skeleton" />
          ))}
        </div>
      </div>
      <div className="pub-times">
        <div className="stack-sm">
          <Skeleton height={22} width="60%" />
          <Skeleton height={14} width="40%" />
        </div>
        <div className="pub-slot-list loading">
          <Skeleton height={16} width={64} />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={44} radius={8} />
          ))}
        </div>
      </div>
    </div>
  );
}
