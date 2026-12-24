import type { Booking } from "@marscal/contracts";
import { DateTime } from "luxon";
import { Fragment, useId } from "react";
import { plural, type TFunction, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { Icon } from "../icons";
import { Badge, Button, buttonClass, Skeleton, StatusDot } from "../ui";
import {
  activeAttendees,
  capitalize,
  durationMinutes,
  isLive,
  joinNow,
  locationIcon,
  locationName,
  statusBadge,
} from "./format";

export type Grouping = "day" | "week";

interface Group {
  key: string;
  label: string;
  /** The date under a relative label ("Saturday 24 October" under "Today"). */
  sub: string;
  today: boolean;
  items: Booking[];
}

function groupRows(rows: Booking[], grouping: Grouping, zone: string, t: TFunction): Group[] {
  const now = DateTime.now().setZone(zone);
  const today = now.startOf("day");
  const thisWeek = now.startOf("week");
  const groups: Group[] = [];
  for (const b of rows) {
    const start = DateTime.fromISO(b.startAt, { zone });
    const unit = grouping === "week" ? start.startOf("week") : start.startOf("day");
    const key = unit.toISODate() ?? b.startAt;
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const year = unit.year === today.year ? "" : " yyyy";
      if (grouping === "week") {
        const weeks = Math.round(unit.diff(thisWeek, "weeks").weeks);
        const end = unit.endOf("week");
        const range = t("bookings.weekRange", {
          start: unit.toFormat("d LLL"),
          end: end.toFormat(`d LLL${year}`),
        });
        const label =
          weeks === 0
            ? t("bookings.thisWeek")
            : weeks === 1
              ? t("bookings.nextWeek")
              : weeks === -1
                ? t("bookings.lastWeek")
                : t("bookings.weekOf", { date: unit.toFormat(`d LLLL${year}`) });
        group = { key, label, sub: range, today: false, items: [] };
      } else {
        const diff = Math.round(unit.diff(today, "days").days);
        const relative =
          diff === 0
            ? t("bookings.today")
            : diff === 1
              ? t("bookings.tomorrow")
              : diff === -1
                ? t("bookings.yesterday")
                : null;
        group = relative
          ? {
              key,
              label: relative,
              sub: unit.toFormat(`cccc d LLLL${year}`),
              today: diff === 0,
              items: [],
            }
          : {
              key,
              label: capitalize(unit.toFormat("cccc")),
              sub: unit.toFormat(`d LLLL${year}`),
              today: false,
              items: [],
            };
      }
      groups.push(group);
    }
    group.items.push(b);
  }
  return groups;
}

export interface RowActions {
  /** Inline Accept and Reject on pending rows. */
  inline: boolean;
  accepting: (uid: string) => boolean;
  onAccept: (b: Booking) => void;
  onReject: (b: Booking) => void;
}

/**
 * Agenda grouped by day (or week): time figures, a 2px bar that turns into
 * the red tick when selected, title and guests, where, and status. Today
 * carries the live now line.
 */
export function BookingList({
  rows,
  zone,
  hour12,
  grouping,
  now,
  nowLine,
  closed,
  selectedUid,
  actions,
  onOpen,
}: {
  rows: Booking[];
  zone: string;
  hour12: boolean;
  grouping: Grouping;
  now: number;
  /** Show the now line in today's group (ascending lists only). */
  nowLine: boolean;
  /** The Cancelled tab: no totals, quieter rows. */
  closed?: boolean;
  selectedUid: string | null;
  actions: RowActions;
  onOpen: (b: Booking) => void;
}) {
  const t = useT();
  const groups = groupRows(rows, grouping, zone, t);
  const fmt = timeFormat(hour12);
  return (
    <div className={`bk-agenda${hour12 ? " h12" : ""}${actions.inline ? " has-actions" : ""}`}>
      {groups.map((g) => {
        const minutes = g.items
          .filter((b) => b.status === "accepted" || b.status === "pending")
          .reduce((sum, b) => sum + durationMinutes(b), 0);
        const nowIndex =
          nowLine && g.today ? g.items.findIndex((b) => Date.parse(b.startAt) > now) : -2;
        return (
          <section key={g.key} className="bk-group" aria-label={`${g.label}, ${g.sub}`}>
            <h3 className="bk-group-head">
              <span className="bk-group-label">{g.label}</span>
              <span className="bk-group-sub">{g.sub}</span>
              <span className="bk-group-meta">
                {plural(t, closed ? "bookings.count" : "bookings.meetings", g.items.length)}
                {!closed && minutes > 0 && <> · {formatDuration(t, minutes)}</>}
              </span>
            </h3>
            <ul className="bk-rows">
              {g.items.map((b, i) => (
                <Fragment key={b.uid}>
                  {nowIndex === i && <NowLine now={now} zone={zone} fmt={fmt} />}
                  <BookingRow
                    booking={b}
                    zone={zone}
                    fmt={fmt}
                    now={now}
                    week={grouping === "week"}
                    selected={b.uid === selectedUid}
                    actions={actions}
                    onOpen={onOpen}
                  />
                </Fragment>
              ))}
              {nowIndex === -1 && <NowLine now={now} zone={zone} fmt={fmt} />}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function NowLine({ now, zone, fmt }: { now: number; zone: string; fmt: string }) {
  const t = useT();
  const time = DateTime.fromMillis(now).setZone(zone).toFormat(fmt);
  return (
    <li className="bk-now" aria-label={t("bookings.now", { time })}>
      <span className="bk-now-time figure-s">{time}</span>
      <span className="bk-now-dot" aria-hidden="true" />
      <span className="bk-now-line" aria-hidden="true" />
    </li>
  );
}

function BookingRow({
  booking: b,
  zone,
  fmt,
  now,
  week,
  selected,
  actions,
  onOpen,
}: {
  booking: Booking;
  zone: string;
  fmt: string;
  now: number;
  week: boolean;
  selected: boolean;
  actions: RowActions;
  onOpen: (b: Booking) => void;
}) {
  const t = useT();
  const id = useId();
  const start = DateTime.fromISO(b.startAt, { zone });
  const end = DateTime.fromISO(b.endAt, { zone });
  const people = activeAttendees(b);
  const shown = b.seatsTotal ? people.slice(0, 2) : people.slice(0, 3);
  const more = people.length - shown.length;
  const status = statusBadge(t, b);
  const live = isLive(b, now);
  const ended = Date.parse(b.endAt) <= now;
  const join = joinNow(b, now);
  const closed = b.status === "cancelled" || b.status === "rejected";
  const inline = actions.inline && b.status === "pending" && !ended;
  const where = locationName(t, b);
  const cls = [
    "bk-row",
    selected && "selected",
    live && "live",
    b.status === "pending" && "pending",
    closed && "closed",
    ended && !closed && "ended",
    inline && "with-actions",
  ]
    .filter(Boolean)
    .join(" ");

  const guests =
    people.length > 0
      ? `${shown.map((a) => a.name).join(", ")}${more > 0 ? ` ${t("bookings.moreAttendees", { count: more })}` : ""}`
      : t("bookings.noAttendees");

  return (
    <li className={cls}>
      <button
        type="button"
        className="bk-row-hit"
        onClick={() => onOpen(b)}
        aria-labelledby={`${id}-t ${id}-n ${id}-m${inline ? "" : ` ${id}-s`}`}
        aria-current={selected ? "true" : undefined}
      />
      <span className="bk-time" id={`${id}-t`}>
        <span className="bk-start">{start.toFormat(fmt)}</span>
        <span className="bk-end">
          {week ? capitalize(start.toFormat("ccc d")) : end.toFormat(fmt)}
        </span>
      </span>
      <span className="bk-bar" aria-hidden="true" />
      <span className="bk-body">
        {/* The event name, not the stored title. */}
        <span className="bk-title" id={`${id}-n`}>
          {b.eventTypeTitle ?? b.title}
        </span>
        <span className="bk-meta" id={`${id}-m`}>
          {b.recurrenceId && (
            <span className="bk-meta-icon" title={t("bookings.recurring")}>
              <Icon name="repeat" size={13} />
              <span className="sr-only">{t("bookings.recurring")}</span>
            </span>
          )}
          <span className="truncate">
            {guests}
            {b.seatsTotal !== null && (
              <span className="figure">
                {" · "}
                {t("bookings.seats", { taken: people.length, total: b.seatsTotal })}
              </span>
            )}
            <span className="bk-meta-where"> · {where}</span>
          </span>
        </span>
      </span>
      <span className="bk-where" title={where}>
        {join ? (
          <a
            className={buttonClass({ variant: "primary", size: "sm", className: "bk-join" })}
            href={join}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="video" size={14} />
            {t("bookings.join")}
          </a>
        ) : (
          <>
            <Icon name={locationIcon(b.location.kind)} size={14} />
            <span className="truncate">{where}</span>
          </>
        )}
      </span>
      <span className="bk-trail" id={inline ? undefined : `${id}-s`}>
        {inline ? (
          <>
            <Button size="sm" onClick={() => actions.onReject(b)}>
              {t("bookings.action.reject")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon="check"
              loading={actions.accepting(b.uid)}
              onClick={() => actions.onAccept(b)}
            >
              {t("bookings.action.accept")}
            </Button>
          </>
        ) : b.status === "pending" ? (
          <Badge tone="warning" dot>
            {status.label}
          </Badge>
        ) : live ? (
          <StatusDot tone="accent">{t("bookings.status.live")}</StatusDot>
        ) : ended && b.status === "accepted" ? (
          <StatusDot>{t("bookings.status.done")}</StatusDot>
        ) : (
          <StatusDot tone={status.tone}>{status.label}</StatusDot>
        )}
      </span>
    </li>
  );
}

/** Placeholder rows with the agenda's geometry. */
export function BookingListSkeleton() {
  return (
    <div className="bk-agenda" aria-busy="true">
      {[3, 2].map((n, g) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <div key={g} className="bk-group">
          <div className="bk-group-head">
            <Skeleton height={18} width={160} />
          </div>
          <div className="bk-rows">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <div key={i} className="bk-row bk-row-skeleton">
                <span className="bk-time">
                  <Skeleton height={14} width={36} />
                  <Skeleton height={12} width={32} />
                </span>
                <span className="bk-bar" />
                <span className="bk-body">
                  <Skeleton height={14} width={`${60 - i * 10}%`} />
                  <Skeleton height={12} width={`${45 - i * 5}%`} />
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
