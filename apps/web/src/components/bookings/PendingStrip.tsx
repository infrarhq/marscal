import type { Booking } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useId } from "react";
import { plural, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { Badge, Button } from "../ui";
import { activeAttendees, capitalize, locationName } from "./format";

/** At most this many requests show in the strip; View all opens the tab. */
const MAX_SHOWN = 3;

/**
 * Requests waiting for the host, pinned above the agenda with inline Reject
 * and Accept so they become one click decisions.
 */
export function PendingStrip({
  rows,
  zone,
  hour12,
  selectedUid,
  accepting,
  onAccept,
  onReject,
  onOpen,
  onViewAll,
}: {
  rows: Booking[];
  zone: string;
  hour12: boolean;
  selectedUid: string | null;
  accepting: (uid: string) => boolean;
  onAccept: (b: Booking) => void;
  onReject: (b: Booking) => void;
  onOpen: (b: Booking) => void;
  onViewAll: () => void;
}) {
  const t = useT();
  const headId = useId();
  if (rows.length === 0) return null;
  const fmt = timeFormat(hour12);
  const shown = rows.slice(0, MAX_SHOWN);
  return (
    <section className="bk-strip" aria-labelledby={headId}>
      <div className="bk-strip-head">
        <Badge tone="warning" dot>
          {plural(t, "bookings.strip.count", rows.length)}
        </Badge>
        <h2 id={headId} className="bk-strip-text">
          {t("bookings.strip.text")}
        </h2>
        <Button size="sm" variant="ghost" iconEnd="chevronRight" onClick={onViewAll}>
          {t("bookings.strip.viewAll")}
        </Button>
      </div>
      <ul>
        {shown.map((b) => {
          const start = DateTime.fromISO(b.startAt, { zone });
          const people = activeAttendees(b);
          const id = `${headId}-${b.uid}`;
          return (
            <li key={b.uid} className={b.uid === selectedUid ? "selected" : undefined}>
              <button
                type="button"
                className="bk-row-hit"
                onClick={() => onOpen(b)}
                aria-labelledby={`${id}-w ${id}-t ${id}-m`}
                aria-current={b.uid === selectedUid ? "true" : undefined}
              />
              <span className="bk-strip-when" id={`${id}-w`}>
                <span className="bk-start">{start.toFormat(fmt)}</span>
                <span className="bk-end">{capitalize(start.toFormat("ccc d LLL"))}</span>
              </span>
              <span className="bk-body">
                <span className="bk-title" id={`${id}-t`}>
                  {b.eventTypeTitle ?? b.title}
                </span>
                <span className="bk-meta truncate" id={`${id}-m`}>
                  {people.length > 0
                    ? people.map((a) => a.name).join(", ")
                    : t("bookings.noAttendees")}
                  {" · "}
                  {locationName(t, b)}
                </span>
              </span>
              <span className="bk-strip-actions">
                <Button size="sm" onClick={() => onReject(b)}>
                  {t("bookings.action.reject")}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon="check"
                  loading={accepting(b.uid)}
                  onClick={() => onAccept(b)}
                >
                  {t("bookings.action.accept")}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length > MAX_SHOWN && (
        <p className="bk-strip-more">{plural(t, "bookings.strip.more", rows.length - MAX_SHOWN)}</p>
      )}
    </section>
  );
}
