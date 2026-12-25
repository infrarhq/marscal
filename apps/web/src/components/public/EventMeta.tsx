import type { PublicEventType } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useEffect, useId, useState } from "react";
import { plural, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { Icon, type IconName } from "../icons";
import { Avatar, AvatarGroup, Segmented, TimeZoneSelect } from "../ui";
import { BookingSteps, locationIcon, locationLabelKey } from "./PublicLayout";

/** Descriptions longer than this are clamped with Show more. */
const LONG_DESCRIPTION = 260;

/**
 * Host panel of the booker: who, what, how long, where. `children` sit at
 * the bottom of the panel (the time zone picker, or the time ticket once a
 * time is picked).
 */
export function EventMeta({
  event,
  durations,
  duration,
  onDuration,
  step,
  children,
}: {
  event: PublicEventType;
  durations: number[];
  duration: number;
  /** Omit to show the duration as a fact (the details step). */
  onDuration?: (minutes: number) => void;
  step: 1 | 2;
  children?: ReactNode;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const showHosts =
    event.hosts.length > 1 || (event.owner.kind === "team" && event.hosts.length > 0);
  const description = event.description.trim();
  const long = description.length > LONG_DESCRIPTION;
  const org = event.organizationName.trim();

  return (
    <aside className="pub-host-panel" aria-label={event.title}>
      <div className="pub-host">
        <Avatar name={event.owner.name} image={event.owner.image} size="xl" />
        <div className="pub-host-name">
          <span className="pub-host-title">{event.owner.name}</span>
          {org && org !== event.owner.name && <span className="pub-host-org">{org}</span>}
        </div>
        <BookingSteps step={step} />
      </div>

      <div className="pub-event">
        <h1 className="pub-event-title">{event.title}</h1>
        <ul className="pub-facts">
          {durations.length > 1 && onDuration ? (
            <li className="pub-fact pub-fact-durations">
              <Icon name="clock" />
              <Segmented
                value={String(duration)}
                onChange={(v) => onDuration(Number(v))}
                label={t("public.meta.chooseDuration")}
                options={durations.map((d) => ({
                  value: String(d),
                  label: formatDuration(t, d),
                }))}
              />
            </li>
          ) : (
            <Fact icon="clock">{formatDuration(t, duration)}</Fact>
          )}
          <Fact icon={locationIcon(event.locationKind)}>
            {event.locationAddress ?? t(locationLabelKey(event.locationKind))}
          </Fact>
          {event.requiresConfirmation && (
            <Fact icon="shield">{t("public.meta.requiresConfirmation")}</Fact>
          )}
          {event.seatsPerSlot && (
            <Fact icon="users">{t("public.meta.seats", { count: event.seatsPerSlot })}</Fact>
          )}
          {event.recurrence && (
            <Fact icon="repeat">
              {plural(
                t,
                `public.meta.recurring.${event.recurrence.interval}`,
                event.recurrence.maxCount,
              )}
            </Fact>
          )}
          {showHosts && (
            <li className="pub-fact pub-fact-hosts">
              <AvatarGroup people={event.hosts} max={3} size="sm" />
              <span>
                <span className="sr-only">{t("public.meta.hosts")}: </span>
                {event.hosts.map((h) => h.name).join(", ")}
              </span>
            </li>
          )}
        </ul>
      </div>

      {description && (
        <div className="pub-desc-wrap">
          <p className={`pub-desc${long && !expanded ? " clamped" : ""}`}>{description}</p>
          {long && (
            <button
              type="button"
              className="link-btn pub-desc-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? t("public.meta.showLess") : t("public.meta.showMore")}
            </button>
          )}
        </div>
      )}

      {children && <div className="pub-host-foot">{children}</div>}
    </aside>
  );
}

function Fact({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <li className="pub-fact">
      <Icon name={icon} />
      <span>{children}</span>
    </li>
  );
}

/** "Europe/Rome", "America/New York": short enough for the 226px pill. */
function zoneName(zone: string): string {
  return zone.replaceAll("_", " ");
}

/** Current time in a zone, refreshed every minute. */
function useNowIn(zone: string): DateTime {
  const [now, setNow] = useState(() => DateTime.now().setZone(zone));
  useEffect(() => {
    setNow(DateTime.now().setZone(zone));
    const id = window.setInterval(() => setNow(DateTime.now().setZone(zone)), 30_000);
    return () => window.clearInterval(id);
  }, [zone]);
  return now;
}

/**
 * Time zone the times are shown in: a searchable picker, or a static note
 * with a lock when the host fixed the zone. Shows the current time there.
 */
export function ZonePicker({
  zone,
  onZone,
  locked,
  hour12,
  compact,
}: {
  zone: string;
  onZone: (zone: string) => void;
  locked: string | null;
  hour12: boolean;
  /** Pill only, without the label row (times header on phones). */
  compact?: boolean;
}) {
  const t = useT();
  const id = useId();
  const now = useNowIn(locked ?? zone);
  const time = now.toFormat(timeFormat(hour12));

  if (locked) {
    return (
      <p className={`pub-zone-locked${compact ? " compact" : ""}`}>
        <Icon name="lock" size={14} />
        <span>{t("public.meta.lockedZone", { zone: zoneName(locked) })}</span>
      </p>
    );
  }
  return (
    <div className={`pub-zone${compact ? " compact" : ""}`}>
      {compact ? (
        <label className="sr-only" htmlFor={id}>
          {t("time.timezone")}
        </label>
      ) : (
        <div className="pub-zone-label">
          <label htmlFor={id}>{t("time.timezone")}</label>
          <span>
            {t("public.meta.now")} <span className="pub-zone-now">{time}</span>
          </span>
        </div>
      )}
      <div className="pub-zone-pill" title={compact ? t("time.timezone") : undefined}>
        <Icon name="globe" size={16} />
        <TimeZoneSelect
          id={id}
          value={zone}
          onChange={onZone}
          formatValue={zoneName}
          // The full picker sits at the bottom of the host panel; the compact one in the times header.
          placement={compact ? "down" : "up"}
        />
      </div>
    </div>
  );
}

// Placeholders kept as is by interpolation, then swapped for the figures.
const START = "{start}";
const END = "{end}";

/**
 * "09:00 to 09:30" with the times as figures and the connecting words in the
 * text face, so they stay quiet.
 */
export function FigureRange({ start, end }: { start: string; end: string }) {
  const t = useT();
  const parts = t("public.time.range", { start: START, end: END }).split(/(\{start\}|\{end\})/);
  return (
    <span className="pub-range">
      {parts.map((part, i) =>
        part === START || part === END ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the template order never changes
          <span key={i} className="pub-range-time">
            {part === START ? start : end}
          </span>
        ) : part.trim() ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the template order never changes
          <span key={i} className="pub-range-word">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  );
}

/** "Your meeting": the picked date and time, shown once a time is chosen. */
export function TimeTicket({
  start,
  end,
  zone,
  hour12,
}: {
  start: DateTime;
  end: DateTime;
  zone: string;
  hour12: boolean;
}) {
  const t = useT();
  const fmt = timeFormat(hour12);
  return (
    <section className="pub-ticket" aria-label={t("public.ticket.title")}>
      <span className="pub-ticket-tick" aria-hidden="true" />
      <div className="pub-ticket-body">
        <span className="overline">{t("public.ticket.title")}</span>
        <div className="pub-ticket-date">
          <span className="pub-ticket-day">{start.toFormat("d")}</span>
          <span className="pub-ticket-dayname">
            <span className="pub-ticket-weekday">{start.toFormat("cccc")}</span>
            <span className="pub-ticket-month">{start.toFormat("LLLL yyyy")}</span>
          </span>
        </div>
        <hr className="pub-ticket-rule" />
        <div className="pub-ticket-time">
          <span className="pub-ticket-range">
            <FigureRange start={start.toFormat(fmt)} end={end.toFormat(fmt)} />
          </span>
          <span className="pub-ticket-zone">
            <Icon name="globe" size={14} />
            {zoneName(zone)}
          </span>
        </div>
      </div>
    </section>
  );
}
