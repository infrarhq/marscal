import { MAX_ADDED_ATTENDEES, type PublicBooking } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { AddAttendeeDialog, RemoveAttendeeDialog } from "../../components/bookings/AttendeeDialogs";
import { Icon, type IconName } from "../../components/icons";
import { googleCalendarUrl, outlookCalendarUrl } from "../../components/public/calendarLinks";
import {
  locationIcon,
  PublicProblem,
  PublicShell,
  publicHref,
  useDocumentTitle,
  useHour12,
} from "../../components/public/PublicLayout";
import {
  Avatar,
  Badge,
  Button,
  buttonClass,
  Checkbox,
  CopyButton,
  Dialog,
  ErrorNote,
  Field,
  IconButton,
  Skeleton,
  StatusDot,
  type Tone,
  useAction,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, type TFunction, useT } from "../../i18n";
import { browserZone, formatDuration, timeFormat, zoneLabel } from "../../lib/time";
import "./public-pages.css";

type View = "booked" | "pending" | "cancelled" | "declined" | "seatCancelled" | "past";

function viewOf(b: PublicBooking): View {
  if (b.attendee.cancelled) return "seatCancelled";
  if (b.status === "cancelled") return "cancelled";
  if (b.status === "rejected") return "declined";
  if (DateTime.fromISO(b.endAt) < DateTime.now()) return "past";
  return b.status === "pending" ? "pending" : "booked";
}

const RIBBON_TONE: Record<View, Tone> = {
  booked: "success",
  pending: "warning",
  cancelled: "neutral",
  declined: "danger",
  seatCancelled: "neutral",
  past: "neutral",
};

const SERIES_TONE: Record<PublicBooking["status"], Tone> = {
  accepted: "success",
  pending: "warning",
  cancelled: "neutral",
  rejected: "danger",
};

/** Location label for a resolved location kind, from this page's own strings. */
function locationLabel(t: TFunction, kind: string): string {
  return ["video", "google_meet", "microsoft_teams", "link", "in_person", "phone"].includes(kind)
    ? t(`pp.location.${kind}`)
    : t("pp.location.other");
}

/** Kinds that join a video meeting, so Join shows the camera icon. */
const VIDEO_KINDS = ["video", "google_meet", "microsoft_teams"];

const isHttpUrl = (v: string) => /^https?:\/\//i.test(v);

/** Sentences can start with the host's name or the "the host" fallback: capitalise the first letter. */
const capFirst = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export function ManageBookingPage({ uid, embedded: inFrame }: { uid: string; embedded?: boolean }) {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const done = params.get("done") === "1";
  const embedded = !!inFrame || params.get("embed") === "1";
  const { data, error, reload, setData } = useLoad(
    () =>
      token
        ? api.publicBooking(uid, token)
        : Promise.reject(new ApiError(404, "not_found", "Not found")),
    [uid, token],
  );
  useDocumentTitle(data?.title);
  const waitingForMeeting =
    data?.status === "accepted" &&
    !data.attendee.cancelled &&
    ["google_meet", "microsoft_teams"].includes(data.location.kind) &&
    !data.location.value;
  useEffect(() => {
    if (!waitingForMeeting) return;
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.publicBooking(uid, token);
        if (!stopped) setData(next);
      } catch {
        /* The booking remains visible if a refresh fails. */
      }
      if (!stopped && ++attempts < 60) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waitingForMeeting, uid, token, setData]);

  return (
    <PublicShell embedded={embedded} brand={data} narrow>
      {error && !data ? (
        <PublicProblem error={error} onRetry={reload} />
      ) : !data ? (
        <ManageSkeleton />
      ) : (
        <ManageView
          booking={data}
          uid={uid}
          token={token}
          done={done}
          embedded={embedded}
          onChanged={reload}
        />
      )}
    </PublicShell>
  );
}

function ManageView({
  booking: b,
  uid,
  token,
  done,
  embedded,
  onChanged,
}: {
  booking: PublicBooking;
  uid: string;
  token: string;
  done: boolean;
  embedded: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  const [hour12] = useHour12();
  const [cancelling, setCancelling] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const view = viewOf(b);
  const active = view === "booked" || view === "pending";
  // The brand moment: only right after booking, and only for a confirmed meeting.
  const celebrate = done && view === "booked";
  const justRequested = done && view === "pending";
  const host = b.hosts[0]?.name ?? t("pp.theHost");

  const zone = browserZone;
  const start = DateTime.fromISO(b.startAt, { zone });
  const end = DateTime.fromISO(b.endAt, { zone });
  const fmt = timeFormat(hour12);
  const minutes = Math.round(end.diff(start, "minutes").minutes);

  const manage = new URL(window.location.href);
  manage.searchParams.delete("done");
  manage.searchParams.delete("embed");
  const manageUrl = manage.toString();
  const reschedulePath = b.bookingPath
    ? `${publicHref(b.bookingPath, embedded)}?${new URLSearchParams({ reschedule: uid, token })}`
    : null;
  // A recurring series can move this meeting and every later one in one go.
  const seriesReschedulePath =
    reschedulePath && b.series.length > 1 ? `${reschedulePath}&series=1` : null;
  const ownerHref = b.ownerPath ? publicHref(b.ownerPath, embedded) : null;
  const bookHref = b.bookingPath ? publicHref(b.bookingPath, embedded) : null;

  // Someone added this person: they can view the meeting and leave it, nothing more.
  const invited = b.attendee.added && active;
  const title = invited
    ? t("attendees.invitedTitle")
    : t(view === "booked" && done ? "pp.title.bookedNew" : `pp.title.${view}`);
  const changeable = active && b.canChange && !b.attendee.added;
  const notStarted = DateTime.fromISO(b.startAt) > DateTime.now();
  // Changes to people apply to this meeting and, on request, the later ones in the series.
  const position = b.series.findIndex((s) => s.uid === b.uid);
  const laterActive =
    position < 0
      ? 0
      : b.series
          .slice(position + 1)
          .filter((s) => s.status === "accepted" || s.status === "pending").length;
  const seriesLabel = (key: string) => (laterActive > 0 ? t(key) : undefined);
  const ribbon = !celebrate;

  // What sits under the perforation, per state.
  let stub: ReactNode = null;
  if (invited) {
    stub = (
      <>
        {notStarted && (
          <div className="pp-actions-2">
            <Button size="lg" variant="danger" icon="x" onClick={() => setLeaving(true)}>
              {t("attendees.leave.open")}
            </Button>
          </div>
        )}
        <p className="pp-note">
          <Icon name="info" size={16} />
          <span>{t("attendees.invitedNote")}</span>
        </p>
      </>
    );
  } else if (active && (celebrate || justRequested)) {
    stub = (
      <>
        {celebrate && <CalendarTiles booking={b} uid={uid} token={token} manageUrl={manageUrl} />}
        {changeable ? (
          <ChangeLine reschedulePath={reschedulePath} onCancel={() => setCancelling(true)} />
        ) : (
          <p className="pp-change-line">{t("pp.change.tooLate", { host })}</p>
        )}
      </>
    );
  } else if (active) {
    stub = changeable ? (
      <>
        <div className="pp-actions-2">
          {reschedulePath && (
            <Link className={buttonClass({ size: "lg" })} to={reschedulePath}>
              <Icon name="refresh" size={16} />
              {t("pp.change.rescheduleButton")}
            </Link>
          )}
          <Button size="lg" variant="danger" icon="x" onClick={() => setCancelling(true)}>
            {t("pp.change.cancelButton")}
          </Button>
        </div>
        <p className="pp-note">
          <Icon name="info" size={16} />
          <span>{t("pp.change.note", { host })}</span>
        </p>
      </>
    ) : (
      <p className="pp-note">
        <Icon name="info" size={16} />
        <span>{t("pp.change.tooLate", { host })}</span>
      </p>
    );
  } else if (bookHref || ownerHref) {
    stub = (
      <div className="pp-after">
        {bookHref && (
          <Link className={buttonClass({ variant: "primary", size: "lg" })} to={bookHref}>
            <Icon name="calendar" size={16} />
            {t(view === "past" ? "pp.after.bookAgain" : "pp.after.bookAnother")}
          </Link>
        )}
        {ownerHref && (
          <Link className="pp-link" to={ownerHref}>
            {t("pp.after.seeAll", { host })}
            <Icon name="arrowRight" size={14} />
          </Link>
        )}
      </div>
    );
  }

  return (
    <>
      <div className={`pp-manage pub-fade${embedded ? " is-embedded" : ""}`}>
        <header className="pp-status">
          {(celebrate || justRequested) && (
            <span
              className={`pp-status-ring ${celebrate ? "success" : "warning"}`}
              aria-hidden="true"
            >
              <span className="pp-ring-core">
                <Icon name={celebrate ? "check" : "clock"} size={22} />
              </span>
            </span>
          )}
          <h1>{title}</h1>
          <p>
            {capFirst(
              invited
                ? t("attendees.invitedBy", { name: b.addedByName ?? host, email: b.attendee.email })
                : t(`pp.text.${view}`, { email: b.attendee.email, host }),
            )}
          </p>
        </header>

        <div className={`pp-ticket-wrap${celebrate ? " celebrate" : ""}`}>
          {celebrate && <span className="pp-glow" aria-hidden="true" />}
          <article
            className={`pp-ticket${active || view === "past" ? "" : " inactive"}${justRequested ? " requested" : ""}`}
            aria-label={t("pp.ticket.label")}
          >
            {celebrate && (
              <span className="pp-edge" aria-hidden="true">
                <span className="pp-edge-line" />
              </span>
            )}
            {ribbon && (
              <div className="pp-ribbon">
                {view === "pending" ? (
                  <Badge tone="warning" dot>
                    {t("pp.ribbon.pending")}
                  </Badge>
                ) : (
                  <StatusDot tone={RIBBON_TONE[view]}>{t(`pp.ribbon.${view}`)}</StatusDot>
                )}
              </div>
            )}

            <div className="pp-ticket-body">
              <div className="pp-what">
                <h2>{b.title}</h2>
                <p>
                  {t("pp.ticket.with", {
                    duration: formatDuration(t, minutes),
                    names: b.hosts.map((h) => h.name).join(", ") || host,
                  })}
                </p>
              </div>

              <div className="pp-when">
                <div className="pp-when-cell">
                  <span className="overline">{t("pp.ticket.date")}</span>
                  <span className="pp-figure">{start.toFormat("d LLL")}</span>
                  <span className="pp-caption pp-cap-first">{start.toFormat("cccc, yyyy")}</span>
                </div>
                <div className="pp-when-cell">
                  <span className="overline">{t("pp.ticket.start")}</span>
                  <span className="pp-figure">{start.toFormat(fmt)}</span>
                  <span className="pp-caption truncate" title={zoneLabel(zone)}>
                    {zone.replaceAll("_", " ")}
                  </span>
                </div>
                <div className="pp-when-cell">
                  <span className="overline">{t("pp.ticket.end")}</span>
                  <span className="pp-figure">{end.toFormat(fmt)}</span>
                  <span className="pp-caption">{formatDuration(t, minutes)}</span>
                </div>
              </div>
              {b.attendee.timezone && b.attendee.timezone !== zone && (
                <p className="pp-zone-note">
                  <Icon name="globe" size={14} />
                  {t("pp.ticket.bookedIn", { zone: zoneLabel(b.attendee.timezone) })}
                </p>
              )}

              <div className="pp-rows">
                <WhereRow
                  booking={b}
                  active={active}
                  confirmed={view === "booked"}
                  host={host}
                  start={start}
                  end={end}
                />
                <WhoRow
                  booking={b}
                  ownerHref={ownerHref}
                  onAdd={b.canAddAttendees ? () => setAdding(true) : undefined}
                  onRemove={active && notStarted ? setRemoving : undefined}
                />
              </div>

              {b.series.length > 1 && (
                <SeriesList
                  booking={b}
                  zone={zone}
                  fmt={fmt}
                  reschedulePath={changeable ? seriesReschedulePath : null}
                />
              )}
            </div>

            {stub && (
              <>
                <div className="pp-perforation" aria-hidden="true" />
                <div className="pp-stub">{stub}</div>
              </>
            )}
          </article>
        </div>

        {view === "booked" && !celebrate && (
          <div className="pp-cal-line">
            <span>{t("pp.calendar.title")}</span>
            <CalendarLinks booking={b} uid={uid} token={token} manageUrl={manageUrl} />
          </div>
        )}
      </div>
      {cancelling && (
        <CancelDialog
          booking={b}
          uid={uid}
          token={token}
          host={host}
          when={`${start.toFormat("ccc d LLL")} · ${t("pp.ticket.range", {
            start: start.toFormat(fmt),
            end: end.toFormat(fmt),
          })}`}
          reschedulePath={reschedulePath}
          onClose={() => setCancelling(false)}
          onCancelled={() => {
            setCancelling(false);
            onChanged();
          }}
        />
      )}
      {adding && (
        <AddAttendeeDialog
          className="pp-dialog"
          description={t("attendees.add.guestDescription", { host })}
          seriesLabel={seriesLabel("attendees.add.series")}
          onSubmit={(person, series) =>
            api.addPublicAttendee(uid, { token, ...person, ...(series ? { series: true } : {}) })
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
          className="pp-dialog"
          name={removing.name}
          seriesLabel={seriesLabel("attendees.remove.series")}
          onSubmit={(series) =>
            api.removePublicAttendee(uid, {
              token,
              attendeeId: removing.id,
              ...(series ? { series: true } : {}),
            })
          }
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            onChanged();
          }}
        />
      )}
      {leaving && (
        <RemoveAttendeeDialog
          className="pp-dialog"
          self
          name={b.attendee.name}
          seriesLabel={seriesLabel("attendees.leave.series")}
          onSubmit={(series) =>
            api.removePublicAttendee(uid, { token, ...(series ? { series: true } : {}) })
          }
          onClose={() => setLeaving(false)}
          onDone={() => {
            setLeaving(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function DetailRow({
  icon,
  label,
  children,
  action,
}: {
  icon: IconName;
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="pp-row">
      <span className="icon-tile" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <div className="pp-row-body">
        <span className="sr-only">{label}</span>
        {children}
      </div>
      {action && <div className="pp-row-action">{action}</div>}
    </div>
  );
}

function WhereRow({
  booking: b,
  active,
  confirmed,
  host,
  start,
  end,
}: {
  booking: PublicBooking;
  active: boolean;
  /** Accepted by the host; a request still waiting never pushes Join forward. */
  confirmed: boolean;
  host: string;
  start: DateTime;
  end: DateTime;
}) {
  const t = useT();
  const { kind, value } = b.location;
  const label = locationLabel(t, kind);
  let detail: ReactNode = null;
  let action: ReactNode = null;

  if (kind === "phone") {
    if (value)
      detail = (
        <span className="pp-row-meta">
          {capFirst(t("pp.ticket.phoneCall", { host, phone: value }))}
        </span>
      );
  } else if (kind === "in_person") {
    if (value) {
      detail = <span className="pp-row-meta">{value}</span>;
      action = (
        <a
          className={buttonClass({ variant: "ghost", size: "sm" })}
          href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(value)}`}
          target="_blank"
          rel="noreferrer"
        >
          <Icon name="pin" size={14} />
          {t("pp.ticket.openMap")}
        </a>
      );
    }
  } else if (value) {
    const url = isHttpUrl(value);
    detail = (
      <span className={`pp-row-meta${url ? " mono truncate" : ""}`} title={url ? value : undefined}>
        {url ? value.replace(/^https?:\/\//i, "") : value}
      </span>
    );
    if (url && active) {
      // The join button turns primary from 15 minutes before the start until the end,
      // once the meeting is confirmed.
      const now = DateTime.now();
      const soon = confirmed && now >= start.minus({ minutes: 15 }) && now <= end;
      action = (
        <>
          <a
            className={buttonClass({ variant: soon ? "primary" : "secondary", size: "sm" })}
            href={value}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name={VIDEO_KINDS.includes(kind) ? "video" : "external"} size={14} />
            {t("pp.ticket.join")}
          </a>
          <CopyButton text={value} label={t("pp.ticket.copyLink")} variant="ghost" iconOnly />
        </>
      );
    }
  } else if (active) {
    detail = <span className="pp-row-meta">{t("pp.ticket.linkLater")}</span>;
  }

  return (
    <DetailRow icon={locationIcon(kind)} label={t("pp.ticket.where")} action={action}>
      <span className="pp-row-title">{label}</span>
      {detail}
    </DetailRow>
  );
}

function WhoRow({
  booking: b,
  ownerHref,
  onAdd,
  onRemove,
}: {
  booking: PublicBooking;
  ownerHref: string | null;
  /** The guest who booked may add people. */
  onAdd?: () => void;
  /** Removes someone the guest added. */
  onRemove?: (person: { id: string; name: string }) => void;
}) {
  const t = useT();
  const full = b.addedAttendees.length >= MAX_ADDED_ATTENDEES;
  return (
    <DetailRow
      icon="users"
      label={t("pp.ticket.who")}
      action={
        onAdd &&
        !full && (
          <Button size="sm" variant="ghost" icon="plus" onClick={onAdd}>
            {t("attendees.add.open")}
          </Button>
        )
      }
    >
      <ul className="pp-people">
        {b.hosts.map((h, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: host names can repeat
          <li key={`h${i}`}>
            <Avatar name={h.name} image={h.image} size="xs" />
            <span className="pp-person">
              {i === 0 && ownerHref ? (
                <Link className="pp-person-name" to={ownerHref}>
                  {h.name}
                </Link>
              ) : (
                <span className="pp-person-name">{h.name}</span>
              )}
              <Badge>{t("pp.ticket.host")}</Badge>
            </span>
          </li>
        ))}
        <li>
          <Avatar name={b.attendee.name} size="xs" />
          <span className="pp-person">
            <span className="pp-person-name">{b.attendee.name}</span>
            <span className="pp-person-meta">{b.attendee.email}</span>
          </span>
        </li>
        {b.addedAttendees.map((a) => (
          <li key={a.id}>
            <Avatar name={a.name} size="xs" />
            <span className="pp-person">
              <span className="pp-person-name">{a.name}</span>
              <span className="pp-person-meta">{a.email}</span>
              {a.addedBy === "host" && <Badge>{t("attendees.addedBy.host")}</Badge>}
            </span>
            {a.removable && onRemove && (
              <IconButton
                className="pp-person-remove"
                size="sm"
                icon="x"
                label={t("attendees.remove.open", { name: a.name })}
                onClick={() => onRemove({ id: a.id, name: a.name })}
              />
            )}
          </li>
        ))}
        {b.otherAttendees.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: guest names can repeat
          <li key={`a${i}`}>
            <Avatar name={a.name} size="xs" />
            <span className="pp-person">
              <span className="pp-person-name">{a.name}</span>
            </span>
          </li>
        ))}
      </ul>
      {b.seatsTotal && (
        <span className="pp-row-meta">{t("pp.ticket.groupEvent", { count: b.seatsTotal })}</span>
      )}
      {onAdd && full && (
        <span className="pp-row-meta">
          {t("attendees.add.limit", { count: MAX_ADDED_ATTENDEES })}
        </span>
      )}
    </DetailRow>
  );
}

function SeriesList({
  booking: b,
  zone,
  fmt,
  reschedulePath,
}: {
  booking: PublicBooking;
  zone: string;
  fmt: string;
  /** Reschedules this meeting and every later active one; null when changes are closed. */
  reschedulePath: string | null;
}) {
  const t = useT();
  return (
    <section className="pp-series">
      <div className="pp-series-head">
        <h3 className="overline">{plural(t, "pp.series.title", b.series.length)}</h3>
        {reschedulePath && (
          <Link className="pp-text-link" to={reschedulePath}>
            {t("public.manage.rescheduleSeries")}
          </Link>
        )}
      </div>
      <ol>
        {b.series.map((s) => {
          const when = DateTime.fromISO(s.startAt, { zone });
          const current = s.uid === b.uid;
          return (
            <li
              key={s.uid}
              className={current ? "current" : undefined}
              aria-current={current || undefined}
            >
              <span className="pp-series-when">
                <span className="pp-cap-first">{when.toFormat("ccc d LLL")}</span>
                <span className="figure">{when.toFormat(fmt)}</span>
              </span>
              <span className="pp-series-state">
                {current && (
                  <Badge tone="accent" dot>
                    {t("pp.series.thisOne")}
                  </Badge>
                )}
                <StatusDot tone={SERIES_TONE[s.status]}>
                  {t(`pp.series.status.${s.status}`)}
                </StatusDot>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function calendarTargets(b: PublicBooking, uid: string, token: string, manageUrl: string) {
  return {
    google: googleCalendarUrl(b, manageUrl),
    outlook: outlookCalendarUrl(b, manageUrl),
    ics: api.publicBookingIcsUrl(uid, token),
  };
}

/** Three equal tiles under the perforation, right after booking. */
function CalendarTiles({
  booking: b,
  uid,
  token,
  manageUrl,
}: {
  booking: PublicBooking;
  uid: string;
  token: string;
  manageUrl: string;
}) {
  const t = useT();
  const links = calendarTargets(b, uid, token, manageUrl);
  return (
    <div className="pp-cal">
      <h3 className="pp-cal-title">{t("pp.calendar.title")}</h3>
      <div className="pp-cal-tiles">
        <a
          className={buttonClass({ size: "lg" })}
          href={links.google}
          target="_blank"
          rel="noreferrer"
          aria-label={t("pp.calendar.googleLong")}
        >
          <Icon name="calendar" size={16} />
          <span className="pp-long">{t("pp.calendar.googleLong")}</span>
          <span className="pp-short">{t("pp.calendar.google")}</span>
        </a>
        <a
          className={buttonClass({ size: "lg" })}
          href={links.outlook}
          target="_blank"
          rel="noreferrer"
          aria-label={t("pp.calendar.outlookLong")}
        >
          <Icon name="calendar" size={16} />
          <span className="pp-long">{t("pp.calendar.outlookLong")}</span>
          <span className="pp-short">{t("pp.calendar.outlook")}</span>
        </a>
        <a className={buttonClass({ size: "lg" })} href={links.ics} download={`${b.title}.ics`}>
          <Icon name="download" size={16} />
          {t("pp.calendar.ics")}
        </a>
      </div>
    </div>
  );
}

/** Quiet text links under the ticket, for returning visits. */
function CalendarLinks({
  booking: b,
  uid,
  token,
  manageUrl,
}: {
  booking: PublicBooking;
  uid: string;
  token: string;
  manageUrl: string;
}) {
  const t = useT();
  const links = calendarTargets(b, uid, token, manageUrl);
  return (
    <span className="pp-cal-links">
      <a
        className={buttonClass({ variant: "ghost", size: "sm" })}
        href={links.google}
        target="_blank"
        rel="noreferrer"
        aria-label={t("pp.calendar.googleLong")}
      >
        <Icon name="calendar" size={14} />
        {t("pp.calendar.google")}
      </a>
      <a
        className={buttonClass({ variant: "ghost", size: "sm" })}
        href={links.outlook}
        target="_blank"
        rel="noreferrer"
        aria-label={t("pp.calendar.outlookLong")}
      >
        <Icon name="calendar" size={14} />
        {t("pp.calendar.outlook")}
      </a>
      <a
        className={buttonClass({ variant: "ghost", size: "sm" })}
        href={links.ics}
        download={`${b.title}.ics`}
      >
        <Icon name="download" size={14} />
        {t("pp.calendar.ics")}
      </a>
    </span>
  );
}

/** "Need to change something? Reschedule or cancel": quiet, cancel is not red. */
function ChangeLine({
  reschedulePath,
  onCancel,
}: {
  reschedulePath: string | null;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <p className="pp-change-line">
      {t("pp.change.question")}{" "}
      {reschedulePath ? (
        <>
          <Link className="pp-text-link" to={reschedulePath}>
            {t("pp.change.reschedule")}
          </Link>{" "}
          {t("pp.change.or")}{" "}
          <button type="button" className="pp-text-link" onClick={onCancel}>
            {t("pp.change.cancel")}
          </button>
        </>
      ) : (
        <button type="button" className="pp-text-link" onClick={onCancel}>
          {t("pp.change.cancelButton")}
        </button>
      )}
    </p>
  );
}

function CancelDialog({
  booking,
  uid,
  token,
  host,
  when,
  reschedulePath,
  onClose,
  onCancelled,
}: {
  booking: PublicBooking;
  uid: string;
  token: string;
  host: string;
  when: string;
  reschedulePath: string | null;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [series, setSeries] = useState(false);
  const { busy, error, run } = useAction();
  const index = booking.series.findIndex((s) => s.uid === booking.uid);
  const later =
    index < 0
      ? 0
      : booking.series
          .slice(index + 1)
          .filter((s) => s.status === "accepted" || s.status === "pending").length;
  const hasLater = booking.series.length > 1 && index >= 0 && index < booking.series.length - 1;

  async function confirm() {
    const ok = await run(async () => {
      await api.cancelPublicBooking(uid, token, {
        reason: reason.trim() || undefined,
        series: hasLater && series,
      });
      return true;
    });
    if (ok) {
      toast(t("pp.cancel.done"), "success");
      onCancelled();
    }
  }

  return (
    <Dialog
      className="pp-dialog"
      tone="danger"
      title={t("pp.cancel.title")}
      description={t("pp.cancel.description", { host })}
      onClose={onClose}
      busy={busy}
      footerStart={
        reschedulePath && (
          <Link className="pp-text-link" to={reschedulePath} onClick={onClose}>
            {t("pp.cancel.rescheduleInstead")}
          </Link>
        )
      }
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("pp.cancel.keep")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={confirm}>
            {busy ? t("pp.cancel.cancelling") : t("pp.cancel.confirm")}
          </Button>
        </>
      }
    >
      <div className="pp-cancel">
        <div className="pp-chip">
          <div className="pp-chip-body">
            <span className="pp-chip-title">{booking.title}</span>
            <span className="pp-chip-when">{when}</span>
          </div>
          {booking.hosts[0] && (
            <Avatar name={booking.hosts[0].name} image={booking.hosts[0].image} size="sm" />
          )}
        </div>
        <Field
          label={t("pp.cancel.reason")}
          optional
          htmlFor="cancel-reason"
          labelEnd={`${reason.length} / 1000`}
        >
          <textarea
            id="cancel-reason"
            rows={3}
            maxLength={1000}
            placeholder={t("pp.cancel.reasonPlaceholder")}
            value={reason}
            disabled={busy}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {hasLater && later > 0 && (
          <div className="pp-series-option">
            <Checkbox
              checked={series}
              onChange={setSeries}
              disabled={busy}
              label={plural(t, "pp.cancel.series", later)}
            />
          </div>
        )}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function ManageSkeleton() {
  return (
    <div className="pp-manage" aria-busy="true">
      <div className="pp-status">
        <Skeleton height={32} width={260} radius={8} />
        <Skeleton height={16} width={320} />
      </div>
      <div className="pp-ticket">
        <div className="pp-ticket-body">
          <div className="pp-what">
            <Skeleton height={26} width="50%" />
            <Skeleton height={14} width="65%" />
          </div>
          <div className="pp-when">
            {[0, 1, 2].map((i) => (
              <div key={i} className="pp-when-cell">
                <Skeleton height={12} width={40} />
                <Skeleton height={34} width={90} />
                <Skeleton height={14} width={80} />
              </div>
            ))}
          </div>
          <div className="pp-rows">
            {[0, 1].map((i) => (
              <div key={i} className="pp-row">
                <Skeleton height={32} width={32} radius={8} />
                <div className="pp-row-body">
                  <Skeleton height={16} width="40%" />
                  <Skeleton height={14} width="70%" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
