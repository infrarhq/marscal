import { type Attendee, type Booking, MAX_ADDED_ATTENDEES } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useEffect, useEffectEvent, useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  IconButton,
  Inspector,
  isNotFound,
  KeyValue,
  Skeleton,
  StatusDot,
} from "../ui";
import { AddAttendeeDialog, RemoveAttendeeDialog } from "./AttendeeDialogs";
import { type ReasonAction, TimeRange } from "./BookingDialogs";
import {
  activeAttendees,
  answers,
  capitalize,
  durationMinutes,
  guestList,
  isLive,
  isOpen,
  isRescheduled,
  joinUrl,
  locationIcon,
  locationLabel,
  locationName,
  statusBadge,
} from "./format";
import { MeetingLinkDialog } from "./MeetingLinkDialog";

interface Nav {
  position?: { index: number; total: number };
  onPrevious?: () => void;
  onNext?: () => void;
}

/** Inspector while the deep linked booking loads, or when it cannot be found. */
export function BookingInspectorPlaceholder({
  error,
  onClose,
  onRetry,
}: {
  error?: unknown;
  onClose: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <Inspector label={t("bookings.inspector")} onClose={onClose}>
      {error ? (
        isNotFound(error) ? (
          <Empty icon="search" title={t("bookings.notFound.title")}>
            {t("bookings.notFound.body")}
          </Empty>
        ) : (
          <div className="bk-insp-pad">
            <ErrorNote error={error} onRetry={onRetry} />
          </div>
        )
      ) : (
        <div className="bk-insp-skeleton" aria-busy="true">
          <Skeleton height={18} width="40%" />
          <Skeleton height={30} width="70%" />
          <Skeleton height={36} width="60%" />
          <Skeleton height={60} />
          <Skeleton height={18} width="50%" />
          <Skeleton height={34} />
          <Skeleton height={34} />
        </div>
      )}
    </Inspector>
  );
}

/**
 * The docked inspector for one booking: status and time first, where and who,
 * answers and details, then the next step in the footer.
 */
export function BookingInspector({
  booking: b,
  now,
  nav,
  notInList,
  accepting,
  onAccept,
  onAction,
  onChanged,
  onClose,
}: {
  booking: Booking;
  now: number;
  nav: Nav;
  /** Opened from a link but not part of the list on screen. */
  notInList?: boolean;
  accepting: boolean;
  onAccept: () => void;
  onAction: (action: ReasonAction) => void;
  /** Refresh after a guest or link change. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const me = useMe();
  const zone = me.timezone;
  const fmt = timeFormat(me.timeFormat === 12);
  const start = DateTime.fromISO(b.startAt, { zone });
  const end = DateTime.fromISO(b.endAt, { zone });
  const minutes = durationMinutes(b);
  const status = statusBadge(t, b);
  const people = activeAttendees(b);
  // People added after booking hold no seat.
  const seated = people.filter((a) => !a.addedBy);
  const addedCount = people.length - seated.length;
  const cancelledSeats = b.attendees.filter((a) => a.cancelled);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Attendee | null>(null);
  const emails = people.map((a) => a.email).join(", ");
  const join = joinUrl(b);
  const open = isOpen(b);
  const live = isLive(b, now);
  const ended = Date.parse(b.endAt) <= now;
  const upcoming = !ended;
  const title = b.eventTypeTitle ?? b.title;
  const names = people.map((a) => a.name);
  const canEditPeople = open && upcoming;
  const [editingLink, setEditingLink] = useState(false);
  // A room that Google or Microsoft has not created yet can be replaced with another link.
  const linkMissing =
    ["google_meet", "microsoft_teams"].includes(b.location.kind) && !b.location.value;
  const canEditLink =
    (join || linkMissing) &&
    b.status === "accepted" &&
    Date.parse(b.startAt) > now &&
    b.hosts.some((host) => host.isOrganizer && host.user.id === me.id);
  const reload = useEffectEvent(onChanged);
  useEffect(() => {
    if (!canEditLink || b.linkChange !== "pending") return;
    let stopped = false;
    let delay = 2000;
    async function check() {
      try {
        const latest = await api.booking(b.uid);
        if (stopped) return;
        if (latest.linkChange !== "pending") {
          reload();
          return;
        }
      } catch {
        // Keep the existing link visible during a temporary connection failure.
      }
      delay = Math.min(delay * 2, 30000);
      if (!stopped) timer = window.setTimeout(check, delay);
    }
    let timer = window.setTimeout(check, delay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [canEditLink, b.uid, b.linkChange]);
  // Seated bookings hold several guests' series: people change one occurrence at a time.
  const seriesLabel = (key: string) =>
    b.recurrenceId && b.seatsTotal === null ? t(key) : undefined;

  const relative = !open
    ? null
    : live
      ? t("bookings.rel.live", { time: end.toFormat(fmt) })
      : ended
        ? t("bookings.rel.ended", { rel: end.toRelative({ base: DateTime.fromMillis(now) }) ?? "" })
        : t("bookings.rel.starts", {
            rel: start.toRelative({ base: DateTime.fromMillis(now) }) ?? "",
          });

  const footer =
    b.status === "pending" ? (
      <>
        {/* A request whose time has passed can still be declined, so the guest hears back. */}
        {upcoming && (
          <Button size="sm" variant="primary" icon="check" loading={accepting} onClick={onAccept}>
            {t("bookings.action.accept")}
          </Button>
        )}
        <span className="foot-end">
          <Button size="sm" variant="danger" onClick={() => onAction("reject")}>
            {t("bookings.action.reject")}
          </Button>
        </span>
      </>
    ) : b.status === "accepted" && upcoming ? (
      <>
        <Button size="sm" icon="refresh" onClick={() => onAction("request-reschedule")}>
          {t("bookings.action.reschedule")}
        </Button>
        <span className="foot-end">
          <Button size="sm" variant="danger" onClick={() => onAction("cancel")}>
            {t("bookings.action.cancel")}
          </Button>
        </span>
      </>
    ) : undefined;

  return (
    <Inspector
      label={title}
      onClose={onClose}
      position={nav.position}
      onPrevious={nav.onPrevious}
      onNext={nav.onNext}
      headerActions={
        <a
          className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
          href={api.bookingIcsUrl(b.uid)}
          download
          aria-label={t("bookings.downloadIcs")}
          title={t("bookings.downloadIcs")}
        >
          <Icon name="download" size={14} />
        </a>
      }
      footer={footer}
    >
      <div className={`bk-insp${!open || ended ? " is-done" : ""}`}>
        {notInList && <p className="bk-insp-note">{t("bookings.notInList")}</p>}

        <div className="bk-insp-status">
          {b.status === "pending" ? (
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
          {relative && (
            <span className="bk-insp-rel">
              <Icon name="clock" size={14} />
              {relative}
            </span>
          )}
        </div>

        <div className="bk-insp-title">
          <h2>{title}</h2>
          {names.length > 0 && <p>{t("bookings.with", { names: guestList(t, names) })}</p>}
        </div>

        <div className="bk-insp-time">
          <div className="bk-insp-times">
            <TimeRange start={start.toFormat(fmt)} end={end.toFormat(fmt)} figure="figure-l" />
          </div>
          <p>
            {capitalize(
              start.toFormat(
                start.year === DateTime.fromMillis(now).year ? "cccc d LLLL" : "cccc d LLLL yyyy",
              ),
            )}
            {" · "}
            <span className="figure">{formatDuration(t, minutes)}</span>
            {" · "}
            {zone.replaceAll("_", " ")}
          </p>
        </div>

        {b.status === "pending" &&
          (upcoming ? (
            <Alert
              tone="warning"
              title={
                names.length > 0
                  ? plural(t, "bookings.waiting", names.length, {
                      names: guestList(t, names),
                    })
                  : t("bookings.waitingNoGuests")
              }
            >
              {t("bookings.waitingBody")}
            </Alert>
          ) : (
            <Alert tone="neutral" title={t("bookings.expired.title")}>
              {t("bookings.expired.body")}
            </Alert>
          ))}

        {!open && (
          <Alert
            tone="neutral"
            title={
              b.status === "rejected"
                ? t("bookings.rejectionReason")
                : isRescheduled(b)
                  ? t("bookings.status.rescheduled")
                  : t("bookings.cancellationReason")
            }
          >
            {isRescheduled(b) ? (
              t("bookings.rescheduledNote")
            ) : b.cancellationReason ? (
              <span className="bk-pre">{b.cancellationReason}</span>
            ) : (
              t("bookings.noReason")
            )}
          </Alert>
        )}

        <div className="bk-insp-where">
          <span className="icon-tile">
            <Icon name={locationIcon(b.location.kind)} />
          </span>
          <div className="bk-insp-where-text">
            <span className="strong truncate">{locationName(t, b)}</span>
            <LocationValue booking={b} />
            {canEditLink && b.linkChange !== "pending" && (
              <button type="button" className="bk-change-link" onClick={() => setEditingLink(true)}>
                {t("bookings.link.change")}
              </button>
            )}
          </div>
          {/* Join only once the host has confirmed: a request is not a meeting yet. */}
          {join && b.status === "accepted" && upcoming && (
            <a
              className={buttonClass({ variant: "primary", size: "sm" })}
              href={join}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="video" size={14} />
              {t("bookings.join")}
            </a>
          )}
        </div>

        {canEditLink && b.linkChange === "pending" && (
          <div role="status">
            <Alert>{t("bookings.link.pending")}</Alert>
          </div>
        )}
        {canEditLink && b.linkChange === "failed" && (
          <Alert tone="danger">{t("bookings.link.failed")}</Alert>
        )}

        <section className="bk-insp-section" aria-labelledby={`bk-people-${b.uid}`}>
          <div className="bk-insp-head">
            <h3 className="overline" id={`bk-people-${b.uid}`}>
              {t("bookings.attendees")}
              <span className="figure">{people.length + b.hosts.length}</span>
            </h3>
            <span className="row-nowrap">
              {canEditPeople && addedCount < MAX_ADDED_ATTENDEES && (
                <Button size="sm" variant="ghost" icon="plus" onClick={() => setAdding(true)}>
                  {t("attendees.add.open")}
                </Button>
              )}
              {people.length > 0 && (
                <CopyButton text={emails} label={t("bookings.copyEmails")} variant="ghost" />
              )}
            </span>
          </div>
          {b.seatsTotal !== null && (
            <div className="bk-seats">
              <span className="small text-2">
                {t("bookings.seatsTaken", { taken: seated.length, total: b.seatsTotal })}
              </span>
              <span className="bk-meter" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.min(100, (seated.length / Math.max(1, b.seatsTotal)) * 100)}%`,
                  }}
                />
              </span>
            </div>
          )}
          {people.length === 0 && <p className="muted small">{t("bookings.noAttendees")}</p>}
          <ul className="bk-people">
            {people.map((a) => (
              <Person
                key={a.id}
                attendee={a}
                booking={b}
                onRemove={canEditPeople && a.addedBy ? () => setRemoving(a) : undefined}
              />
            ))}
            {b.hosts.map((h) => (
              <li key={h.user.id}>
                <Avatar name={h.user.name} image={h.user.image} />
                <div className="bk-person">
                  <span className="strong truncate">{h.user.name}</span>
                  <span className="small muted truncate">
                    <a href={`mailto:${h.user.email}`}>{h.user.email}</a>
                  </span>
                </div>
                <span className="bk-person-end">
                  {h.isOrganizer ? t("bookings.organizer") : t("bookings.host")}
                </span>
              </li>
            ))}
          </ul>
          {cancelledSeats.length > 0 && (
            <details className="bk-cancelled-seats">
              <summary>
                <Icon name="chevronRight" size={14} />
                {t(
                  cancelledSeats.length === 1
                    ? "bookings.cancelledSeats_one"
                    : "bookings.cancelledSeats_other",
                  { count: cancelledSeats.length },
                )}
              </summary>
              <ul className="bk-people">
                {cancelledSeats.map((a) => (
                  <Person key={a.id} attendee={a} booking={b} />
                ))}
              </ul>
            </details>
          )}
        </section>

        <section className="bk-insp-section" aria-labelledby={`bk-details-${b.uid}`}>
          <h3 className="overline" id={`bk-details-${b.uid}`}>
            {t("bookings.details")}
          </h3>
          <KeyValue
            items={[
              {
                label: t("bookings.eventType"),
                value: b.eventTypeId ? (
                  <>
                    {b.eventTypeTitle ?? b.title} · {formatDuration(t, minutes)}
                  </>
                ) : (
                  <span className="muted">{t("bookings.deletedEventType")}</span>
                ),
              },
              ...(b.eventTypeTitle && b.title !== b.eventTypeTitle
                ? [{ label: t("bookings.bookingTitle"), value: b.title }]
                : []),
              { label: t("bookings.locationLabel"), value: locationLabel(t, b.location.kind) },
              ...(b.recurrenceId
                ? [
                    {
                      label: t("bookings.recurring"),
                      value: (
                        <span className="row-nowrap">
                          <Icon name="repeat" size={14} />
                          {t("bookings.recurringNote")}
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                label: t("bookings.bookedOn"),
                value: DateTime.fromISO(b.createdAt, { zone }).toFormat(`d LLL yyyy, ${fmt}`),
              },
              {
                label: t("bookings.bookingId"),
                value: (
                  <span className="bk-id">
                    <span className="mono">{b.uid}</span>
                    <CopyButton
                      text={b.uid}
                      iconOnly
                      variant="ghost"
                      label={t("bookings.copyId")}
                    />
                  </span>
                ),
              },
            ]}
          />
        </section>

        {people.map((a) => (
          <Answers key={a.id} attendee={a} booking={b} many={people.length > 1} />
        ))}
      </div>
      {editingLink && canEditLink && (
        <MeetingLinkDialog
          booking={b}
          onClose={() => setEditingLink(false)}
          onDone={() => {
            setEditingLink(false);
            onChanged();
          }}
        />
      )}
      {adding && (
        <AddAttendeeDialog
          description={t("attendees.add.hostDescription")}
          seriesLabel={seriesLabel("attendees.add.series")}
          onSubmit={(person, series) =>
            api.addBookingAttendee(b.uid, { ...person, ...(series ? { series: true } : {}) })
          }
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            onChanged();
          }}
        />
      )}
      {removing && (
        <RemoveAttendeeDialog
          name={removing.name}
          seriesLabel={seriesLabel("attendees.remove.series")}
          onSubmit={(series) => api.removeBookingAttendee(b.uid, removing.id, series)}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            onChanged();
          }}
        />
      )}
    </Inspector>
  );
}

function Person({
  attendee: a,
  booking: b,
  onRemove,
}: {
  attendee: Attendee;
  booking: Booking;
  /** Added people can be removed while the booking is open. */
  onRemove?: () => void;
}) {
  const t = useT();
  const me = useMe();
  const fmt = timeFormat(me.timeFormat === 12);
  const theirs =
    a.timezone !== me.timezone ? DateTime.fromISO(b.startAt, { zone: a.timezone }) : null;
  return (
    <li className={a.cancelled ? "is-cancelled" : undefined}>
      <Avatar name={a.name} />
      <div className="bk-person">
        <span className="strong truncate">{a.name}</span>
        <span className="small muted truncate">
          <a href={`mailto:${a.email}`}>{a.email}</a>
          {theirs && <> · {a.timezone.replaceAll("_", " ")}</>}
        </span>
      </div>
      {a.cancelled ? (
        <span className="bk-person-end">{t("bookings.seatCancelled")}</span>
      ) : (
        theirs && (
          <span className="bk-person-end" title={a.timezone.replaceAll("_", " ")}>
            {t("bookings.theirTime", { time: theirs.toFormat(fmt) })}
          </span>
        )
      )}
      {a.addedBy && !a.cancelled && (
        <span className="bk-person-end row-nowrap">
          <Badge
            title={t(a.addedBy === "host" ? "attendees.addedBy.host" : "attendees.addedBy.guest")}
          >
            {t("attendees.added")}
          </Badge>
          {onRemove && (
            <IconButton
              size="sm"
              variant="ghost"
              icon="x"
              label={t("attendees.remove.open", { name: a.name })}
              onClick={onRemove}
            />
          )}
        </span>
      )}
    </li>
  );
}

function Answers({
  attendee: a,
  booking: b,
  many,
}: {
  attendee: Attendee;
  booking: Booking;
  /** Several guests: name each one in full. */
  many: boolean;
}) {
  const t = useT();
  const items = answers(t, b, a.responses);
  if (!a.notes && items.length === 0) return null;
  const first = a.name.split(/\s+/)[0] || a.name;
  return (
    <section className="bk-insp-section plain">
      <h3 className="overline">{t("bookings.answersFrom", { name: many ? a.name : first })}</h3>
      <dl className="bk-answers">
        {a.notes && (
          <div>
            <dt>{t("bookings.notes")}</dt>
            <dd className="bk-pre">{a.notes}</dd>
          </div>
        )}
        {items.map((item) => (
          <div key={item.key}>
            <dt>{item.label}</dt>
            <dd className="bk-pre">
              {item.key === "phone" ? <a href={`tel:${item.value}`}>{item.value}</a> : item.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function LocationValue({ booking: b }: { booking: Booking }) {
  const { kind, value } = b.location;
  if (!value) return null;
  if (/^https?:\/\//i.test(value))
    return (
      <a
        className="mono truncate bk-loc-url"
        href={value}
        target="_blank"
        rel="noreferrer"
        title={value}
      >
        {value.replace(/^https?:\/\//i, "")}
      </a>
    );
  if (kind === "phone")
    return (
      <a className="small" href={`tel:${value}`}>
        {value}
      </a>
    );
  // In person: the name already shows the address.
  if (kind === "in_person") return null;
  return <span className="small text-2 bk-break">{value}</span>;
}
