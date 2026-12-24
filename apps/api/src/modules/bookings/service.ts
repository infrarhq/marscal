import {
  type AddAttendee,
  type BookingCreated,
  type BookingRequest,
  type BookingStatus,
  type ChangeMeetingLink,
  type Location,
  MAX_ADDED_ATTENDEES,
  meetingLinkUrl,
  type Question,
  type Recurrence,
  type ResolvedLocation,
  type Responses,
} from "@marscal/contracts";
import {
  computeSlots,
  DAY,
  findSlot,
  type HostAvailability,
  type Interval,
  MINUTE,
  pickPooledHost,
  type Schedule,
  type Slot,
  type SlotQuery,
  type SlotRules,
} from "@marscal/core";
import { DateTime } from "luxon";
import { cloudAccess, cloudIdentityAllowed, loadCloudState } from "../../cloud.js";
import type { Config } from "../../config.js";
import { type Db, type Queryable, withTx } from "../../db/pool.js";
import { enqueue } from "../../jobs/queue.js";
import { manageToken, newUid, sha256 } from "../../lib/crypto.js";
import { badRequest, conflict, forbidden, notFound, PG, pgCode } from "../../lib/errors.js";
import type { Notifier } from "./notifier.js";
import { validateResponses } from "./validation.js";

/** Extra busy time from outside marscal's own bookings (connected calendars). */
export interface BusyProvider {
  busy(userIds: string[], range: Interval): Promise<Map<string, Interval[]>>;
}

interface SchedulingEvent {
  id: string;
  title: string;
  teamId: string | null;
  requiresConfirmation: boolean;
  location: Location;
  durationOptions: number[];
  seatsPerSlot: number | null;
  recurrence: Recurrence | null;
  questions: Question[];
  maxPerDay: number | null;
  maxPerWeek: number | null;
  rules: SlotRules;
}

interface SchedulingHost {
  userId: string;
  name: string;
  role: "fixed" | "pooled";
  priority: number;
  weight: number;
  schedule: Schedule | null;
}

interface AttendeeInput {
  name: string;
  email: string;
  timezone: string;
}

/** Who added a person to an existing booking. */
type AddedBy = { by: "host"; userId: string | null } | { by: "attendee"; attendeeId: string };

interface LockedAttendee {
  attendee_id: string;
  booking_id: string;
  uid: string;
  status: BookingStatus;
  start_at: Date;
  event_type_id: string | null;
  ical_uid: string;
  ical_sequence: number;
  seats_total: number | null;
  recurrence_id: string | null;
  name: string;
  email: string;
  timezone: string;
  notes: string;
  responses: Responses;
  minimum_cancel_notice_minutes: number | null;
  added_by: "host" | "attendee" | null;
  guests_can_add_attendees: boolean | null;
}

export interface MeetingLinkJob {
  bookingId: string;
  requestId: string;
  calendarId: string | null;
  location: ResolvedLocation;
}

interface HostBooking {
  location: ResolvedLocation;
  ical_sequence: number;
  link_change_id: string | null;
  id: string;
  status: BookingStatus;
  start_at: Date;
  end_at: Date;
  recurrence_id: string | null;
  seats_total: number | null;
  team_id: string | null;
}

type NewAttendee = Omit<AddAttendee, "series">;

interface AddedRow {
  id: string;
  booking_id: string;
  email: string;
  recurrence_id: string | null;
  added_by: "host" | "attendee" | null;
  added_by_attendee_id: string | null;
  cancelled_at: Date | null;
  start_at: Date;
}

interface Created {
  uid: string;
  startAt: Date;
  bookingId: string;
  attendeeId: string;
  status: BookingStatus;
  joined: boolean;
}

const EMPTY_SCHEDULE: Schedule = { timezone: "UTC", rules: [], overrides: [] };

/**
 * Each guest of a seated booking has their own series, and the booking's own
 * recurrence_id may belong to nobody still there: people change one occurrence at a time.
 */
const seriesOnSeats = () =>
  badRequest(
    "series_not_supported",
    "On seated bookings, add or remove people one occurrence at a time",
  );

export const MAX_SLOT_RANGE_DAYS = 62;

const LOCK_ATTENDEE_SQL = `
  SELECT a.id AS attendee_id, b.id AS booking_id, b.uid, b.status, b.start_at, b.event_type_id, b.ical_uid, b.ical_sequence,
         b.seats_total, a.recurrence_id, a.name, a.email, a.timezone, a.notes, a.responses,
         e.minimum_cancel_notice_minutes, a.added_by, e.guests_can_add_attendees
    FROM bookings b
    JOIN booking_attendees a ON a.booking_id = b.id AND a.cancelled_at IS NULL
    LEFT JOIN event_types e ON e.id = b.event_type_id`;

export interface BookingServiceDeps {
  db: Db;
  config: Pick<Config, "videoUrlTemplate" | "encryptionKey" | "cloud" | "google" | "microsoft">;
  notifier: Notifier;
  busyProviders?: BusyProvider[];
}

export class BookingService {
  private readonly db: Db;
  private readonly config: BookingServiceDeps["config"];
  private readonly notifier: Notifier;
  private readonly busyProviders: BusyProvider[];

  constructor(deps: BookingServiceDeps) {
    this.db = deps.db;
    this.config = deps.config;
    this.notifier = deps.notifier;
    this.busyProviders = deps.busyProviders ?? [];
  }

  /** The private token in an attendee's manage link (derived, never stored). */
  tokenFor(attendeeId: string): string {
    return manageToken(this.config.encryptionKey, attendeeId);
  }

  // ── Loading ─────────────────────────────────────────────────────────────

  private async loadEvent(
    q: Queryable,
    eventTypeId: string,
  ): Promise<{ event: SchedulingEvent; hosts: SchedulingHost[] }> {
    const { rows: events } = await q.query(
      `SELECT id, title, team_id, requires_confirmation, location, duration_minutes, duration_options, slot_interval_minutes,
              buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, booking_window_days,
              max_bookings_per_day, max_bookings_per_week, seats_per_slot, recurrence, questions
         FROM event_types WHERE id = $1`,
      [eventTypeId],
    );
    const e = events[0];
    if (!e) throw notFound("Event type");
    const { rows: hosts } = await q.query(
      `SELECT u.id AS "userId", u.name, u.email, COALESCE(h.role, 'fixed') AS role,
              COALESCE(h.priority, 2) AS priority, COALESCE(h.weight, 1) AS weight,
              s.timezone, s.rules, s.overrides, u.disabled_at, u.invited_at, u.sso_admitted_at,
              EXISTS (SELECT 1 FROM calendars c JOIN calendar_connections cc ON cc.id = c.connection_id
                      WHERE c.id = u.destination_calendar_id AND NOT c.read_only AND cc.status = 'ok'
                      AND cc.provider::text = CASE e.location->>'kind' WHEN 'google_meet' THEN 'google' WHEN 'microsoft_teams' THEN 'microsoft' END) AS native_ready
         FROM event_types e
         LEFT JOIN event_type_hosts h ON h.event_type_id = e.id
         JOIN users u ON u.id = COALESCE(h.user_id, e.user_id)
         LEFT JOIN schedules s ON s.id = COALESCE(
                CASE WHEN e.team_id IS NULL THEN e.schedule_id END,
                (SELECT id FROM schedules WHERE user_id = u.id AND is_default))
        WHERE e.id = $1`,
      [eventTypeId],
    );
    const nativeMeeting = ["google_meet", "microsoft_teams"].includes(e.location.kind);
    const eligible = (h: { disabled_at: Date | null; native_ready: boolean }) =>
      !h.disabled_at && (!nativeMeeting || h.native_ready);
    let availableHosts = hosts.some((h) => h.role === "fixed" && !eligible(h))
      ? []
      : hosts.filter(eligible);
    if (this.config.cloud) {
      // A share lock also serialises booking transactions with membership and plan changes.
      const state = await loadCloudState(q, "SHARE");
      const access = cloudAccess(this.config, state);
      if (e.team_id && !access.teamFeatures) throw notFound("Event type");
      // Every active member is bookable on Team; Personal and expired plans book one host.
      const allowed = (h: {
        userId: string;
        email: string;
        invited_at: Date | null;
        sso_admitted_at: Date | null;
      }) =>
        cloudIdentityAllowed(this.config, h.email, !!h.invited_at || !!h.sso_admitted_at) &&
        (access.teamFeatures || h.userId === state.personal_host_id);
      // Never silently drop a fixed participant from a collective or mixed event.
      availableHosts = availableHosts.some((h) => h.role === "fixed" && !allowed(h))
        ? []
        : availableHosts.filter(allowed);
    }
    return {
      event: {
        id: e.id,
        title: e.title,
        teamId: e.team_id,
        requiresConfirmation: e.requires_confirmation,
        location: e.location,
        durationOptions: e.duration_options ?? [],
        seatsPerSlot: e.seats_per_slot,
        recurrence: e.recurrence,
        questions: e.questions ?? [],
        maxPerDay: e.max_bookings_per_day,
        maxPerWeek: e.max_bookings_per_week,
        rules: {
          durationMinutes: e.duration_minutes,
          slotIntervalMinutes: e.slot_interval_minutes,
          bufferBeforeMinutes: e.buffer_before_minutes,
          bufferAfterMinutes: e.buffer_after_minutes,
          minimumNoticeMinutes: e.minimum_notice_minutes,
          bookingWindowDays: e.booking_window_days,
        },
      },
      hosts: availableHosts.map((h) => ({
        userId: h.userId,
        name: h.name,
        role: h.role,
        priority: h.priority,
        weight: h.weight,
        schedule: h.timezone
          ? { timezone: h.timezone, rules: h.rules, overrides: h.overrides }
          : null,
      })),
    };
  }

  private async busy(
    q: Queryable,
    userIds: string[],
    range: Interval,
    ignoreBookingId?: string,
    external?: Map<string, Interval[]>,
  ): Promise<Map<string, Interval[]>> {
    const out = new Map<string, Interval[]>(userIds.map((id) => [id, []]));
    const { rows } = await q.query<{ user_id: string; s: Date; e: Date }>(
      `SELECT user_id, lower(period) AS s, upper(period) AS e FROM booking_hosts
        WHERE active AND user_id = ANY($1::uuid[]) AND period && tstzrange($2, $3)
          AND ($4::uuid IS NULL OR booking_id <> $4)
       UNION ALL
       SELECT user_id, lower(period), upper(period) FROM out_of_office
        WHERE user_id = ANY($1::uuid[]) AND period && tstzrange($2, $3)`,
      [userIds, new Date(range.start), new Date(range.end), ignoreBookingId ?? null],
    );
    for (const r of rows) out.get(r.user_id)?.push({ start: r.s.getTime(), end: r.e.getTime() });
    for (const map of external ? [external] : await this.externalBusy(userIds, [range]))
      for (const [userId, list] of map)
        for (const i of list)
          if (i.end > range.start && i.start < range.end) out.get(userId)?.push(i);
    return out;
  }

  /** Busy times from connected calendars: remote calls, so never inside a transaction. */
  private async externalBusy(userIds: string[], ranges: Interval[]) {
    const out: Map<string, Interval[]>[] = [];
    // A yearly series spans months: a few at a time, so one booking cannot flood a provider.
    for (let i = 0; i < ranges.length; i += 4)
      for (const maps of await Promise.all(
        ranges
          .slice(i, i + 4)
          .map((range) => Promise.all(this.busyProviders.map((p) => p.busy(userIds, range)))),
      ))
        out.push(...maps);
    return out;
  }

  /**
   * Reads the calendars for every start a booking may take, before its transaction opens: a
   * slow calendar then holds no database connection. Marscal's own bookings are checked
   * again inside the transaction.
   */
  private async prefetchBusy(
    event: SchedulingEvent,
    hosts: SchedulingHost[],
    durationMinutes: number | undefined,
    starts: number[],
  ): Promise<Map<string, Interval[]>> {
    const rules = this.rulesFor(event, durationMinutes);
    const pad =
      (rules.durationMinutes + rules.bufferBeforeMinutes + rules.bufferAfterMinutes) * MINUTE;
    const ranges: Interval[] = [];
    for (const start of [...starts].sort((a, b) => a - b)) {
      const next = { start: start - pad, end: start + 1 + pad };
      const last = ranges.at(-1);
      if (last && next.end - last.start <= 31 * DAY) last.end = Math.max(last.end, next.end);
      else ranges.push(next);
    }
    const out = new Map<string, Interval[]>();
    const userIds = hosts.map((h) => h.userId);
    for (const map of await this.externalBusy(userIds, ranges))
      for (const [userId, list] of map) out.set(userId, [...(out.get(userId) ?? []), ...list]);
    return out;
  }

  /** Assembles the full slot query: host availability, booking limits and open seats. */
  private async slotQuery(
    q: Queryable,
    event: SchedulingEvent,
    hosts: SchedulingHost[],
    rules: SlotRules,
    range: Interval,
    now: number,
    ignoreBookingId?: string,
    external?: Map<string, Interval[]>,
  ): Promise<SlotQuery> {
    const pad =
      (rules.durationMinutes + rules.bufferBeforeMinutes + rules.bufferAfterMinutes) * MINUTE;
    const busy = await this.busy(
      q,
      hosts.map((h) => h.userId),
      { start: range.start - pad, end: range.end + pad },
      ignoreBookingId,
      external,
    );
    const query: SlotQuery = {
      hosts: hosts.map<HostAvailability>((h) => ({
        userId: h.userId,
        role: h.role,
        schedule: h.schedule ?? EMPTY_SCHEDULE,
        busy: busy.get(h.userId) ?? [],
      })),
      rules,
      range,
      now,
    };

    if (event.maxPerDay !== null || event.maxPerWeek !== null) {
      const { rows } = await q.query<{ start_at: Date }>(
        `SELECT start_at FROM bookings
          WHERE event_type_id = $1 AND status IN ('pending', 'accepted') AND start_at >= $2 AND start_at < $3
            AND ($4::uuid IS NULL OR id <> $4)`,
        [
          event.id,
          new Date(range.start - 8 * DAY),
          new Date(range.end + 8 * DAY),
          ignoreBookingId ?? null,
        ],
      );
      query.limits = {
        perDay: event.maxPerDay,
        perWeek: event.maxPerWeek,
        timezone: hosts[0]?.schedule?.timezone ?? "UTC",
        existingStarts: rows.map((r) => r.start_at.getTime()),
      };
    }

    if (event.seatsPerSlot) {
      const { rows } = await q.query<{
        start_at: Date;
        end_at: Date;
        taken: number;
        host_ids: string[];
      }>(
        `SELECT b.start_at, b.end_at,
                (SELECT count(*)::int FROM booking_attendees a WHERE a.booking_id = b.id AND a.cancelled_at IS NULL AND a.added_by IS NULL) AS taken,
                (SELECT array_agg(user_id) FROM booking_hosts h WHERE h.booking_id = b.id) AS host_ids
           FROM bookings b
          WHERE b.event_type_id = $1 AND b.status IN ('pending', 'accepted') AND b.seats_total IS NOT NULL
            AND b.start_at >= $2 AND b.start_at < $3 AND b.end_at - b.start_at = make_interval(mins => $4)`,
        [event.id, new Date(range.start), new Date(range.end), rules.durationMinutes],
      );
      query.seats = {
        capacity: event.seatsPerSlot,
        existing: rows
          .filter((r) => r.host_ids?.every((id) => hosts.some((h) => h.userId === id)))
          .map((r) => ({
            start: r.start_at.getTime(),
            end: r.end_at.getTime(),
            taken: r.taken,
            hostIds: r.host_ids ?? [],
          })),
      };
    }
    return query;
  }

  private rulesFor(event: SchedulingEvent, durationMinutes: number | undefined): SlotRules {
    const duration = durationMinutes ?? event.rules.durationMinutes;
    if (duration !== event.rules.durationMinutes && !event.durationOptions.includes(duration)) {
      throw badRequest("invalid_duration", "This length is not offered for the event");
    }
    return { ...event.rules, durationMinutes: duration };
  }

  // ── Availability ────────────────────────────────────────────────────────

  async slots(
    eventTypeId: string,
    range: Interval,
    opts: { durationMinutes?: number; now?: number } = {},
  ): Promise<Slot[]> {
    if (!(range.end > range.start)) throw badRequest("invalid_range", "end must be after start");
    if (range.end - range.start > MAX_SLOT_RANGE_DAYS * DAY) {
      throw badRequest("range_too_large", `Ask for at most ${MAX_SLOT_RANGE_DAYS} days at a time`);
    }
    const now = opts.now ?? Date.now();
    const { event, hosts } = await this.loadEvent(this.db, eventTypeId);
    const rules = this.rulesFor(event, opts.durationMinutes);
    return computeSlots(await this.slotQuery(this.db, event, hosts, rules, range, now));
  }

  // ── Booking ─────────────────────────────────────────────────────────────

  /** Creates a booking (or a recurring series, or a seat), or moves one when `rescheduleUid` is set. */
  async book(req: BookingRequest, now = Date.now()): Promise<BookingCreated> {
    if (req.rescheduleSeries) return this.moveSeries(req, now);
    const first = Date.parse(req.start);
    if (Number.isNaN(first)) throw badRequest("invalid_start", "start must be an ISO date-time");
    const { event, hosts } = await this.loadEvent(this.db, req.eventTypeId);
    const zone = hosts[0]?.schedule?.timezone ?? "UTC";
    const starts = this.occurrences(first, req.recurringCount, event.recurrence, zone);
    const external = await this.prefetchBusy(event, hosts, req.durationMinutes, starts);
    return withTx(this.db, (tx) => this.bookInTransaction(tx, req, now, external));
  }

  private async bookInTransaction(
    tx: Queryable,
    req: BookingRequest,
    now: number,
    external: Map<string, Interval[]>,
    moved?: { previous: LockedAttendee; released: string | undefined },
  ): Promise<BookingCreated> {
    const firstStart = Date.parse(req.start);
    if (Number.isNaN(firstStart))
      throw badRequest("invalid_start", "start must be an ISO date-time");
    if (req.attendee && !DateTime.local().setZone(req.attendee.timezone).isValid) {
      throw badRequest("invalid_timezone", "Unknown attendee time zone");
    }
    if (!req.attendee && !req.rescheduleUid)
      throw badRequest("attendee_required", "Attendee details are required");

    let previous: LockedAttendee | undefined = moved?.previous;
    if (req.rescheduleUid) {
      previous ??= await this.lockAttendee(tx, req.rescheduleUid, req.manageToken, now);
      if (previous.event_type_id !== req.eventTypeId)
        throw badRequest("event_mismatch", "Reschedule within the same event type");
      if (req.recurringCount && req.recurringCount > 1)
        throw badRequest("reschedule_series", "Reschedule one occurrence at a time");
    }

    const { event, hosts } = await this.loadEvent(tx, req.eventTypeId);
    const rules = this.rulesFor(event, req.durationMinutes);
    const attendee: AttendeeInput = req.attendee
      ? req.attendee
      : {
          name: previous?.name ?? "",
          email: previous?.email ?? "",
          timezone: previous?.timezone ?? "UTC",
        };
    const responses = req.attendee
      ? validateResponses(event.questions, req.responses, {
          requirePhone: event.location.kind === "phone",
        })
      : (previous?.responses ?? {});
    const notes = req.attendee ? (req.notes ?? "") : (previous?.notes ?? "");

    const released = moved
      ? moved.released
      : previous
        ? await this.releaseForMove(tx, previous)
        : undefined;

    const starts = this.occurrences(
      firstStart,
      req.recurringCount,
      event.recurrence,
      hosts[0]?.schedule?.timezone ?? "UTC",
    );
    const recurrenceId =
      starts.length > 1 ? crypto.randomUUID() : (previous?.recurrence_id ?? null);
    // Moving a one-to-one booking keeps its iCalendar identity so clients update it in place.
    const keepIdentity = previous && released && !previous.seats_total;
    const created: Created[] = [];
    let preferredPooled: string | undefined;

    for (const start of starts) {
      const query = await this.slotQuery(
        tx,
        event,
        hosts,
        rules,
        { start, end: start + 1 },
        now,
        released,
        external,
      );
      const slot = findSlot(query, start);
      if (!slot) {
        throw conflict(
          "slot_unavailable",
          starts.length > 1
            ? `The occurrence on ${new Date(start).toISOString().slice(0, 10)} is not available`
            : "That time is no longer available",
        );
      }
      if (slot.joinsExisting) {
        created.push(
          await this.joinSeat(
            tx,
            event,
            slot,
            attendee,
            responses,
            notes,
            rules.durationMinutes,
            recurrenceId,
          ),
        );
        continue;
      }
      const hostIds = await this.chooseHosts(tx, event, hosts, slot, preferredPooled);
      preferredPooled ??= hostIds.find(
        (id) => hosts.find((h) => h.userId === id)?.role === "pooled",
      );
      created.push(
        await this.insertBooking(tx, {
          event,
          hosts,
          hostIds,
          slot,
          attendee,
          responses,
          notes,
          recurrenceId,
          icalUid: keepIdentity ? previous?.ical_uid : undefined,
          icalSequence: keepIdentity ? (previous?.ical_sequence ?? 0) + 2 : 0,
          rescheduledFrom: released ?? null,
        }),
      );
    }

    // People added to the replaced booking follow it to the new time.
    if (released)
      for (const c of created)
        if (!c.joined) await this.carryAddedAttendees(tx, released, c, recurrenceId);

    for (const c of created) {
      if (c.joined) {
        if (released)
          await this.notifier.notify(tx, {
            type: "cancelled",
            bookingId: released,
            by: "attendee",
            reason: "Rescheduled",
          });
        await this.notifier.notify(tx, {
          type: "seat_added",
          bookingId: c.bookingId,
          attendeeId: c.attendeeId,
        });
      } else if (released)
        await this.notifier.notify(tx, {
          type: "rescheduled",
          bookingId: c.bookingId,
          previousBookingId: released,
        });
      else await this.notifier.notify(tx, { type: "created", bookingId: c.bookingId });
    }
    if (previous && !released) {
      await this.notifier.notify(tx, {
        type: "seat_cancelled",
        bookingId: previous.booking_id,
        attendeeId: previous.attendee_id,
        reason: "Rescheduled",
      });
    }

    const first = created[0];
    if (!first) throw badRequest("nothing_booked", "No booking was created");
    return {
      uid: first.uid,
      status: first.status,
      manageToken: this.tokenFor(first.attendeeId),
      series:
        created.length > 1
          ? created.map((c) => ({ uid: c.uid, startAt: c.startAt.toISOString() }))
          : [],
    };
  }

  /** Release this guest's reservation before validating a replacement. */
  private async releaseForMove(
    tx: Queryable,
    previous: LockedAttendee,
  ): Promise<string | undefined> {
    let released: string | undefined;
    if ((await this.otherSeats(tx, previous)) > 0) {
      await tx.query("UPDATE booking_attendees SET cancelled_at = now() WHERE id = $1", [
        previous.attendee_id,
      ]);
      await tx.query(
        "UPDATE bookings SET ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
        [previous.booking_id],
      );
    } else {
      await this.close(tx, previous.booking_id, "cancelled", "Rescheduled", "attendee");
      released = previous.booking_id;
    }
    await tx.query("UPDATE booking_attendees SET recurrence_id = NULL WHERE id = $1", [
      previous.attendee_id,
    ]);
    return released;
  }

  private async moveSeries(req: BookingRequest, now: number): Promise<BookingCreated> {
    if (!req.rescheduleUid || !req.manageToken || !Number.isFinite(Date.parse(req.start)))
      throw badRequest(
        "invalid_series_move",
        "Choose a new start and provide this reservation's management link",
      );
    const external = await this.prefetchSeries(req);
    return withTx(this.db, async (tx) => {
      const first = await this.lockAttendee(tx, req.rescheduleUid as string, req.manageToken, now);
      if (!first.recurrence_id || first.event_type_id !== req.eventTypeId)
        throw badRequest(
          "invalid_series_move",
          "This reservation does not belong to this event's recurring series",
        );
      const { rows: later } = await tx.query<LockedAttendee>(
        `${LOCK_ATTENDEE_SQL} WHERE a.recurrence_id = $1 AND a.email = $2 AND b.start_at > $3
         AND a.added_by IS NULL AND b.status IN ('pending', 'accepted') ORDER BY b.start_at, b.id FOR UPDATE OF b`,
        [first.recurrence_id, first.email, first.start_at],
      );
      const targets = [first, ...later];
      const { event, hosts } = await this.loadEvent(tx, req.eventTypeId);
      const starts = this.movedStarts(
        targets.map((t) => t.start_at),
        event,
        hosts,
        req.start,
      );
      const released: (string | undefined)[] = [];
      // Release every affected reservation before revalidation, so moves can overlap old times.
      for (const target of targets) released.push(await this.releaseForMove(tx, target));
      let result: BookingCreated | undefined;
      const series: { uid: string; startAt: string }[] = [];
      for (const [index, target] of targets.entries()) {
        const start = starts[index] as string;
        const next = await this.bookInTransaction(
          tx,
          {
            eventTypeId: req.eventTypeId,
            start,
            durationMinutes: req.durationMinutes,
            rescheduleUid: target.uid,
            manageToken: this.tokenFor(target.attendee_id),
          },
          now,
          external,
          { previous: target, released: released[index] },
        );
        result ??= next;
        series.push({ uid: next.uid, startAt: start });
      }
      if (!result) throw badRequest("nothing_booked", "No reservations to move");
      return { ...result, series };
    });
  }

  /** Where each reservation of a series goes when its first one moves to `newStart`. */
  private movedStarts(
    current: Date[],
    event: SchedulingEvent,
    hosts: SchedulingHost[],
    newStart: string,
  ): string[] {
    const zone = hosts[0]?.schedule?.timezone ?? "UTC";
    const anchor = DateTime.fromJSDate(current[0] as Date, { zone }).startOf("day");
    const first = DateTime.fromISO(newStart, { zone });
    return current.map((date) => {
      const original = DateTime.fromJSDate(date, { zone });
      const days = original.startOf("day").diff(anchor, "days").days;
      const months = (original.year - anchor.year) * 12 + original.month - anchor.month;
      const start = first
        .plus(event.recurrence?.interval === "month" ? { months } : { days })
        .toISO();
      if (!start) throw badRequest("invalid_start", "Invalid series start");
      return start;
    });
  }

  /** Calendars for a series move. The transaction checks the token and the series again. */
  private async prefetchSeries(req: BookingRequest): Promise<Map<string, Interval[]>> {
    const { rows } = await this.db.query<{ start_at: Date }>(
      `SELECT b.start_at FROM booking_attendees f
         JOIN bookings fb ON fb.id = f.booking_id AND fb.uid = $1
         JOIN booking_attendees a ON a.recurrence_id = f.recurrence_id AND a.email = f.email
          AND a.cancelled_at IS NULL AND a.added_by IS NULL
         JOIN bookings b ON b.id = a.booking_id AND b.start_at >= fb.start_at
          AND b.status IN ('pending', 'accepted')
        WHERE f.manage_token_hash = $2 AND f.cancelled_at IS NULL AND fb.event_type_id = $3
        ORDER BY b.start_at, b.id`,
      [req.rescheduleUid, sha256(req.manageToken as string), req.eventTypeId],
    );
    // Nothing to move: the transaction explains why.
    if (!rows.length) return new Map();
    const { event, hosts } = await this.loadEvent(this.db, req.eventTypeId);
    const starts = this.movedStarts(
      rows.map((r) => r.start_at),
      event,
      hosts,
      req.start,
    );
    return this.prefetchBusy(
      event,
      hosts,
      req.durationMinutes,
      starts.map((s) => Date.parse(s)),
    );
  }

  /** Start times of a recurring series, keeping the wall-clock time in the host's zone. */
  private occurrences(
    first: number,
    count: number | undefined,
    recurrence: Recurrence | null,
    zone: string,
  ): number[] {
    if (!count || count <= 1) return [first];
    if (!recurrence) throw badRequest("not_recurring", "This event does not repeat");
    if (count > recurrence.maxCount)
      throw badRequest("too_many_occurrences", `Book at most ${recurrence.maxCount} occurrences`);
    const base = DateTime.fromMillis(first, { zone });
    return Array.from({ length: count }, (_, i) =>
      base.plus(recurrence.interval === "week" ? { weeks: i } : { months: i }).toMillis(),
    );
  }

  private async chooseHosts(
    tx: Queryable,
    event: SchedulingEvent,
    hosts: SchedulingHost[],
    slot: Slot,
    preferredPooled?: string,
  ): Promise<string[]> {
    const byId = new Map(hosts.map((h) => [h.userId, h]));
    const fixed = slot.hostIds.filter((id) => byId.get(id)?.role === "fixed");
    const pool = slot.hostIds.filter((id) => byId.get(id)?.role === "pooled");
    if (pool.length === 0) return fixed;
    // A recurring series keeps the same pooled host while they are free.
    if (preferredPooled && pool.includes(preferredPooled)) return [...fixed, preferredPooled];
    const { rows } = await tx.query<{ user_id: string; recent: string; last: Date | null }>(
      `SELECT bh.user_id,
              count(*) FILTER (WHERE b.created_at > now() - interval '30 days') AS recent,
              max(b.created_at) AS last
         FROM booking_hosts bh JOIN bookings b ON b.id = bh.booking_id
        WHERE b.event_type_id = $1 AND b.status IN ('pending', 'accepted') AND bh.user_id = ANY($2::uuid[])
        GROUP BY bh.user_id`,
      [event.id, pool],
    );
    const stats = new Map(rows.map((r) => [r.user_id, r]));
    const picked = pickPooledHost(
      pool.map((userId) => ({
        userId,
        priority: byId.get(userId)?.priority ?? 2,
        weight: byId.get(userId)?.weight ?? 1,
        recentBookings: Number(stats.get(userId)?.recent ?? 0),
        lastBookedAt: stats.get(userId)?.last?.getTime() ?? null,
      })),
    );
    return picked ? [...fixed, picked.userId] : fixed;
  }

  private resolveLocation(
    location: Location,
    responses: Responses,
  ): { kind: string; value: string } {
    switch (location.kind) {
      case "video":
        return {
          kind: "video",
          value: this.config.videoUrlTemplate.replace("{uuid}", crypto.randomUUID()),
        };
      case "google_meet":
      case "microsoft_teams":
        return { kind: location.kind, value: "" };
      case "link":
        return { kind: "link", value: location.url };
      case "in_person":
        return { kind: "in_person", value: location.address };
      case "phone":
        return { kind: "phone", value: String(responses.phone ?? "") };
    }
  }

  private async insertAttendee(
    tx: Queryable,
    bookingId: string,
    a: AttendeeInput,
    responses: Responses,
    notes: string,
    recurrenceId: string | null = null,
    added?: AddedBy,
  ): Promise<string> {
    const id = crypto.randomUUID();
    await tx
      .query(
        `INSERT INTO booking_attendees (id, booking_id, name, email, timezone, notes, responses, manage_token_hash, recurrence_id,
                added_by, added_by_user_id, added_by_attendee_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          bookingId,
          a.name,
          a.email,
          a.timezone,
          notes,
          JSON.stringify(responses),
          sha256(this.tokenFor(id)),
          recurrenceId,
          added?.by ?? null,
          added && "userId" in added ? added.userId : null,
          added && "attendeeId" in added ? added.attendeeId : null,
        ],
      )
      .catch((err) => {
        if (pgCode(err) === PG.uniqueViolation)
          throw added
            ? conflict("already_attending", "This person is already in this meeting")
            : conflict("already_booked", "This email already has a seat in this meeting");
        throw err;
      });
    return id;
  }

  private async insertBooking(
    tx: Queryable,
    p: {
      event: SchedulingEvent;
      hosts: SchedulingHost[];
      hostIds: string[];
      slot: Slot;
      attendee: AttendeeInput;
      responses: Responses;
      notes: string;
      recurrenceId: string | null;
      icalUid: string | undefined;
      icalSequence: number;
      rescheduledFrom: string | null;
    },
  ): Promise<Created> {
    const organizerId = p.hostIds[0] as string;
    const organizer = p.hosts.find((h) => h.userId === organizerId);
    const uid = newUid();
    const status: BookingStatus = p.event.requiresConfirmation ? "pending" : "accepted";
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO bookings (uid, event_type_id, title, start_at, end_at, status, location, ical_uid, ical_sequence,
              seats_total, recurrence_id, rescheduled_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        uid,
        p.event.id,
        p.event.seatsPerSlot
          ? p.event.title
          : // Language neutral: host and guest may read different languages.
            `${p.event.title} (${[organizer?.name, p.attendee.name].filter(Boolean).join(", ")})`,
        new Date(p.slot.start),
        new Date(p.slot.end),
        status,
        JSON.stringify(this.resolveLocation(p.event.location, p.responses)),
        p.icalUid ?? `${uid}@marscal`,
        p.icalSequence,
        p.event.seatsPerSlot,
        p.recurrenceId,
        p.rescheduledFrom,
      ],
    );
    const bookingId = rows[0]?.id as string;
    for (const userId of p.hostIds) {
      await tx
        .query(
          "INSERT INTO booking_hosts (booking_id, user_id, period, is_organizer) VALUES ($1, $2, tstzrange($3, $4), $5)",
          [bookingId, userId, new Date(p.slot.start), new Date(p.slot.end), userId === organizerId],
        )
        .catch((err) => {
          // Another guest won the race for this host between our check and insert.
          if (pgCode(err) === PG.exclusionViolation)
            throw conflict("slot_unavailable", "That time was just booked");
          throw err;
        });
    }
    const attendeeId = await this.insertAttendee(
      tx,
      bookingId,
      p.attendee,
      p.responses,
      p.notes,
      p.recurrenceId,
    );
    return { uid, startAt: new Date(p.slot.start), bookingId, attendeeId, status, joined: false };
  }

  /** Adds an attendee to a seated booking; the row lock serialises seat counting. */
  private async joinSeat(
    tx: Queryable,
    event: SchedulingEvent,
    slot: Slot,
    attendee: AttendeeInput,
    responses: Responses,
    notes: string,
    durationMinutes: number,
    recurrenceId: string | null,
  ): Promise<Created> {
    const { rows } = await tx.query<{
      id: string;
      uid: string;
      status: BookingStatus;
      seats_total: number;
    }>(
      `SELECT id, uid, status, seats_total FROM bookings
        WHERE event_type_id = $1 AND start_at = $2 AND end_at = $3 AND status IN ('pending', 'accepted') AND seats_total IS NOT NULL
        ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [event.id, new Date(slot.start), new Date(slot.start + durationMinutes * MINUTE)],
    );
    const b = rows[0];
    if (!b) throw conflict("slot_unavailable", "That time is no longer available");
    const taken = Number(
      (
        await tx.query(
          "SELECT count(*) FROM booking_attendees WHERE booking_id = $1 AND cancelled_at IS NULL AND added_by IS NULL",
          [b.id],
        )
      ).rows[0]?.count,
    );
    if (taken >= b.seats_total) throw conflict("slot_full", "All seats for this time are taken");
    const attendeeId = await this.insertAttendee(
      tx,
      b.id,
      attendee,
      responses,
      notes,
      recurrenceId,
    );
    await tx.query(
      "UPDATE bookings SET ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
      [b.id],
    );
    return {
      uid: b.uid,
      startAt: new Date(slot.start),
      bookingId: b.id,
      attendeeId,
      status: b.status,
      joined: true,
    };
  }

  // ── Changes by the attendee ─────────────────────────────────────────────

  /** Finds the attendee a manage token belongs to and locks their booking. */
  private async lockAttendee(
    q: Queryable,
    uid: string,
    token: string | undefined,
    now: number,
    opts: { checkNotice?: boolean; allowAdded?: boolean } = {},
  ): Promise<LockedAttendee> {
    if (!token) throw notFound("Booking");
    // Serialise changes to a guest's recurring reservation before locking any sessions.
    const reservation = await q.query<{ recurrence_id: string | null }>(
      `SELECT a.recurrence_id FROM booking_attendees a JOIN bookings b ON b.id = a.booking_id
       WHERE b.uid = $1 AND a.manage_token_hash = $2 AND a.cancelled_at IS NULL`,
      [uid, sha256(token)],
    );
    if (reservation.rows[0]?.recurrence_id)
      await q.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        reservation.rows[0].recurrence_id,
      ]);
    const { rows } = await q.query<LockedAttendee>(
      `${LOCK_ATTENDEE_SQL} WHERE b.uid = $1 AND a.manage_token_hash = $2 FOR UPDATE OF b`,
      [uid, sha256(token)],
    );
    const a = rows[0];
    if (!a) throw notFound("Booking");
    // An added person's link can view the booking and leave it, nothing more.
    if (a.added_by && !opts.allowAdded)
      throw forbidden("Only the guest who booked can cancel or reschedule this meeting");
    if (opts.checkNotice !== false && a.start_at.getTime() <= now)
      throw forbidden("This meeting has already started");
    if (a.status !== "pending" && a.status !== "accepted")
      throw conflict("booking_closed", "This booking is no longer active");
    if (
      opts.checkNotice !== false &&
      a.minimum_cancel_notice_minutes &&
      a.start_at.getTime() - now < a.minimum_cancel_notice_minutes * MINUTE
    ) {
      throw forbidden("It is too late to change this booking online; please contact the host");
    }
    return a;
  }

  private async otherSeats(q: Queryable, a: LockedAttendee): Promise<number> {
    if (!a.seats_total) return 0;
    const { rows } = await q.query(
      "SELECT count(*) FROM booking_attendees WHERE booking_id = $1 AND cancelled_at IS NULL AND added_by IS NULL AND id <> $2",
      [a.booking_id, a.attendee_id],
    );
    return Number(rows[0]?.count ?? 0);
  }

  async cancelAsAttendee(
    uid: string,
    token: string,
    reason: string | undefined,
    opts: { series?: boolean; now?: number } = {},
  ): Promise<void> {
    const now = opts.now ?? Date.now();
    await withTx(this.db, async (tx) => {
      const first = await this.lockAttendee(tx, uid, token, now);
      const targets = [first];
      if (opts.series && first.recurrence_id) {
        // The same attendee's later bookings in the series.
        const { rows } = await tx.query<LockedAttendee>(
          `${LOCK_ATTENDEE_SQL}
            WHERE a.recurrence_id = $1 AND b.id <> $2 AND a.email = $3 AND a.added_by IS NULL
              AND b.status IN ('pending', 'accepted') AND b.start_at > $4
            ORDER BY b.start_at, b.id
            FOR UPDATE OF b`,
          [first.recurrence_id, first.booking_id, first.email, first.start_at],
        );
        targets.push(...rows);
      }
      for (const t of targets) await this.cancelAttendee(tx, t, reason);
    });
  }

  private async cancelAttendee(
    tx: Queryable,
    a: LockedAttendee,
    reason: string | undefined,
  ): Promise<void> {
    if ((await this.otherSeats(tx, a)) > 0) {
      await tx.query("UPDATE booking_attendees SET cancelled_at = now() WHERE id = $1", [
        a.attendee_id,
      ]);
      await tx.query(
        "UPDATE bookings SET ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
        [a.booking_id],
      );
      await this.notifier.notify(tx, {
        type: "seat_cancelled",
        bookingId: a.booking_id,
        attendeeId: a.attendee_id,
        reason,
      });
      return;
    }
    await this.close(tx, a.booking_id, "cancelled", reason ?? null, "attendee");
    await this.notifier.notify(tx, {
      type: "cancelled",
      bookingId: a.booking_id,
      by: "attendee",
      reason,
    });
  }

  /** Verifies a manage token for read-only views. */
  async verifyToken(
    uid: string,
    token: string,
  ): Promise<{ attendeeId: string; bookingId: string } | undefined> {
    const { rows } = await this.db.query<{ attendee_id: string; booking_id: string }>(
      `SELECT a.id AS attendee_id, b.id AS booking_id
         FROM bookings b JOIN booking_attendees a ON a.booking_id = b.id
        WHERE b.uid = $1 AND a.manage_token_hash = $2`,
      [uid, sha256(token)],
    );
    const r = rows[0];
    return r ? { attendeeId: r.attendee_id, bookingId: r.booking_id } : undefined;
  }

  // ── Changes by hosts ────────────────────────────────────────────────────

  async changeMeetingLink(
    uid: string,
    user: { id: string; isAdmin: boolean },
    input: ChangeMeetingLink,
  ): Promise<void> {
    await withTx(this.db, async (tx) => {
      const b = await this.lockAsHost(tx, uid, user);
      // A native room is created with the organiser's own calendar grant.
      const organizer = await tx.query(
        "SELECT 1 FROM booking_hosts WHERE booking_id = $1 AND user_id = $2 AND is_organizer AND active",
        [b.id, user.id],
      );
      if (!organizer.rowCount) throw forbidden("Only the organiser can change the meeting link");
      if (
        b.status !== "accepted" ||
        b.start_at.getTime() <= Date.now() ||
        !["video", "link", "google_meet", "microsoft_teams"].includes(b.location.kind) ||
        !b.location.value
      )
        throw conflict(
          "link_unavailable",
          "Choose a confirmed online booking that has not started yet",
        );
      if (b.ical_sequence !== input.sequence)
        throw conflict("booking_changed", "Reload the booking to see the latest changes");
      if (b.link_change_id) {
        const pending = await tx.query(
          "SELECT 1 FROM jobs WHERE group_key = $1 AND done_at IS NULL AND failed_at IS NULL",
          [b.link_change_id],
        );
        if (pending.rowCount)
          throw conflict("link_pending", "A new link is already being prepared");
      }

      const location = this.resolveLocation(input.location, {});
      let calendarId: string | null = null;
      if (location.kind === "google_meet" || location.kind === "microsoft_teams") {
        const provider = location.kind === "google_meet" ? "google" : "microsoft";
        const dest = await tx.query<{ id: string }>(
          `SELECT c.id FROM users u JOIN calendars c ON c.id = u.destination_calendar_id
           JOIN calendar_connections cc ON cc.id = c.connection_id AND cc.user_id = u.id
           WHERE u.id = $1 AND NOT c.read_only AND cc.provider = $2 AND cc.status = 'ok'`,
          [user.id, provider],
        );
        if (!this.config[provider] || !dest.rows[0])
          throw badRequest(
            "meeting_calendar_required",
            "Choose a writable destination calendar for this meeting provider first",
          );
        calendarId = dest.rows[0].id;
      } else {
        const url = meetingLinkUrl(location.value);
        if (!url)
          throw badRequest(
            "invalid_meeting_link",
            "Enter an HTTPS meeting link without credentials",
          );
        location.value = url.href;
        if (url.href === meetingLinkUrl(b.location.value)?.href)
          throw conflict("same_meeting_link", "Use a different meeting link");
      }

      const requestId = crypto.randomUUID();
      await tx.query("UPDATE bookings SET link_change_id = $2 WHERE id = $1", [b.id, requestId]);
      const job: MeetingLinkJob = { bookingId: b.id, requestId, calendarId, location };
      await enqueue(tx, "booking.change_link", job, { groupKey: requestId });
    });
  }

  async hostAction(
    uid: string,
    user: { id: string; isAdmin: boolean },
    action: "confirm" | "reject" | "cancel" | "request_reschedule",
    reason?: string,
  ): Promise<void> {
    await withTx(this.db, async (tx) => {
      const b = await this.lockAsHost(tx, uid, user);

      if (action === "confirm") {
        if (b.status !== "pending")
          throw conflict("not_pending", "Only pending bookings can be confirmed");
        await tx.query(
          "UPDATE bookings SET status = 'accepted', ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
          [b.id],
        );
        await this.notifier.notify(tx, { type: "confirmed", bookingId: b.id });
        return;
      }
      if (action === "reject" && b.status !== "pending")
        throw conflict("not_pending", "Only pending bookings can be rejected");
      if (b.status !== "pending" && b.status !== "accepted")
        throw conflict("booking_closed", "This booking is no longer active");
      await this.close(
        tx,
        b.id,
        action === "reject" ? "rejected" : "cancelled",
        reason ?? null,
        "host",
      );
      if (action === "reject")
        await this.notifier.notify(tx, { type: "rejected", bookingId: b.id, reason });
      else if (action === "request_reschedule")
        await this.notifier.notify(tx, { type: "reschedule_requested", bookingId: b.id, reason });
      else
        await this.notifier.notify(tx, { type: "cancelled", bookingId: b.id, by: "host", reason });
    });
  }

  // ── Added attendees ─────────────────────────────────────────────────────

  /**
   * Copies the people added to a replaced booking onto its replacement, except
   * anyone who is already there, such as a person now chosen as its host.
   */
  private async carryAddedAttendees(
    tx: Queryable,
    fromBookingId: string,
    to: Created,
    recurrenceId: string | null,
  ): Promise<void> {
    const { rows } = await tx.query<{
      name: string;
      email: string;
      timezone: string;
      added_by: "host" | "attendee";
      added_by_user_id: string | null;
    }>(
      `SELECT a.name, a.email, a.timezone, a.added_by, a.added_by_user_id FROM booking_attendees a
        WHERE a.booking_id = $1 AND a.added_by IS NOT NULL AND a.cancelled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM booking_attendees x
                           WHERE x.booking_id = $2 AND x.cancelled_at IS NULL AND x.email = a.email)
          AND NOT EXISTS (SELECT 1 FROM booking_hosts h JOIN users u ON u.id = h.user_id
                           WHERE h.booking_id = $2 AND lower(u.email) = lower(a.email))
        ORDER BY a.created_at`,
      [fromBookingId, to.bookingId],
    );
    for (const r of rows) {
      const added: AddedBy =
        r.added_by === "attendee"
          ? { by: "attendee", attendeeId: to.attendeeId }
          : { by: "host", userId: r.added_by_user_id };
      await this.insertAttendee(tx, to.bookingId, r, {}, "", recurrenceId, added);
    }
    // Only the replacement still belongs to the series.
    await tx.query(
      "UPDATE booking_attendees SET recurrence_id = NULL WHERE booking_id = $1 AND added_by IS NOT NULL",
      [fromBookingId],
    );
  }

  /**
   * Adds one person to a booking. Later occurrences of a series skip people who
   * are already there; the occurrence the request names reports it as a conflict.
   */
  private async addToBooking(
    tx: Queryable,
    bookingId: string,
    person: NewAttendee & { timezone: string },
    added: AddedBy,
    recurrenceId: string | null,
    opts: { skipExisting: boolean },
  ): Promise<string | undefined> {
    const { rows } = await tx.query<{ added: number; present: boolean }>(
      `SELECT (SELECT count(*)::int FROM booking_attendees
                WHERE booking_id = $1 AND cancelled_at IS NULL AND added_by IS NOT NULL) AS added,
              EXISTS (SELECT 1 FROM booking_attendees WHERE booking_id = $1 AND cancelled_at IS NULL AND email = $2)
              OR EXISTS (SELECT 1 FROM booking_hosts h JOIN users u ON u.id = h.user_id
                          WHERE h.booking_id = $1 AND lower(u.email) = lower($2)) AS present`,
      [bookingId, person.email],
    );
    const state = rows[0];
    if (state?.present) {
      if (opts.skipExisting) return undefined;
      throw conflict("already_attending", "This person is already in this meeting");
    }
    if ((state?.added ?? 0) >= MAX_ADDED_ATTENDEES)
      throw conflict(
        "too_many_attendees",
        `At most ${MAX_ADDED_ATTENDEES} people can be added to one meeting`,
      );
    const attendeeId = await this.insertAttendee(
      tx,
      bookingId,
      person,
      {},
      "",
      recurrenceId,
      added,
    );
    await tx.query(
      "UPDATE bookings SET ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
      [bookingId],
    );
    await this.notifier.notify(tx, {
      type: "attendee_added",
      bookingId,
      attendeeId,
      by: added.by,
    });
    return attendeeId;
  }

  private async removeAdded(
    tx: Queryable,
    rows: AddedRow[],
    by: "host" | "attendee" | "self",
  ): Promise<void> {
    for (const r of rows) {
      await tx.query("UPDATE booking_attendees SET cancelled_at = now() WHERE id = $1", [r.id]);
      await tx.query(
        "UPDATE bookings SET ical_sequence = ical_sequence + 1, updated_at = now() WHERE id = $1",
        [r.booking_id],
      );
      await this.notifier.notify(tx, {
        type: "attendee_removed",
        bookingId: r.booking_id,
        attendeeId: r.id,
        by,
      });
    }
  }

  private validPerson(input: NewAttendee, fallback: { timezone: string }) {
    const timezone = input.timezone ?? fallback.timezone;
    if (!DateTime.local().setZone(timezone).isValid)
      throw badRequest("invalid_timezone", "Unknown attendee time zone");
    return {
      name: input.name.trim(),
      email: input.email.trim(),
      timezone,
    };
  }

  /** The same added person in later occurrences of a series, still attending. */
  private async laterAdded(tx: Queryable, first: AddedRow, adderEmail?: string) {
    if (!first.recurrence_id) return [];
    const { rows } = await tx.query<AddedRow>(
      `SELECT a.id, a.booking_id, a.email, a.recurrence_id, a.added_by, a.added_by_attendee_id, a.cancelled_at, b.start_at
         FROM booking_attendees a JOIN bookings b ON b.id = a.booking_id
         LEFT JOIN booking_attendees adder ON adder.id = a.added_by_attendee_id
        WHERE a.recurrence_id = $1 AND a.email = $2 AND a.added_by IS NOT NULL AND a.cancelled_at IS NULL
          AND b.start_at > $3 AND b.status IN ('pending', 'accepted')
          AND ($4::text IS NULL OR (a.added_by = 'attendee' AND adder.email = $4))
        ORDER BY b.start_at, b.id
        FOR UPDATE OF b`,
      [first.recurrence_id, first.email, first.start_at, adderEmail ?? null],
    );
    return rows;
  }

  private async findAdded(tx: Queryable, bookingId: string, attendeeId: string) {
    const { rows } = await tx.query<AddedRow>(
      `SELECT a.id, a.booking_id, a.email, a.recurrence_id, a.added_by, a.added_by_attendee_id, a.cancelled_at, b.start_at
         FROM booking_attendees a JOIN bookings b ON b.id = a.booking_id
        WHERE a.id = $1 AND a.booking_id = $2`,
      [attendeeId, bookingId],
    );
    const row = rows[0];
    if (!row) throw notFound("Attendee");
    if (!row.added_by)
      throw badRequest(
        "not_added",
        "This guest booked the meeting: cancel the booking or their seat instead",
      );
    if (row.cancelled_at) throw conflict("already_removed", "This person already left");
    return row;
  }

  /** A host, team manager or administrator adds someone to a booking (and later occurrences). */
  async addAttendeeAsHost(
    uid: string,
    user: { id: string; isAdmin: boolean },
    input: AddAttendee,
    now = Date.now(),
  ): Promise<void> {
    await withTx(this.db, async (tx) => {
      const b = await this.lockAsHost(tx, uid, user);
      if (b.status !== "pending" && b.status !== "accepted")
        throw conflict("booking_closed", "This booking is no longer active");
      if (b.end_at.getTime() <= now) throw forbidden("This meeting has already ended");
      if (input.series && b.seats_total) throw seriesOnSeats();
      const booker = await tx.query<{ timezone: string }>(
        `SELECT timezone FROM booking_attendees
          WHERE booking_id = $1 AND added_by IS NULL ORDER BY cancelled_at NULLS FIRST, created_at LIMIT 1`,
        [b.id],
      );
      const person = this.validPerson(input, booker.rows[0] ?? { timezone: "UTC" });
      const added: AddedBy = { by: "host", userId: user.id };
      // A seated booking's series is the guest's who created it, not the added person's.
      const recurrenceId = b.seats_total ? null : b.recurrence_id;
      await this.addToBooking(tx, b.id, person, added, recurrenceId, { skipExisting: false });
      if (!input.series || !b.recurrence_id) return;
      const { rows: later } = await tx.query<{ id: string }>(
        `SELECT id FROM bookings WHERE recurrence_id = $1 AND start_at > $2 AND status IN ('pending', 'accepted')
          ORDER BY start_at, id FOR UPDATE`,
        [b.recurrence_id, b.start_at],
      );
      for (const next of later)
        await this.addToBooking(tx, next.id, person, added, b.recurrence_id, {
          skipExisting: true,
        });
    });
  }

  /** A host, team manager or administrator removes an added person. */
  async removeAttendeeAsHost(
    uid: string,
    user: { id: string; isAdmin: boolean },
    attendeeId: string,
    opts: { series?: boolean } = {},
  ): Promise<void> {
    await withTx(this.db, async (tx) => {
      const b = await this.lockAsHost(tx, uid, user);
      if (b.status !== "pending" && b.status !== "accepted")
        throw conflict("booking_closed", "This booking is no longer active");
      if (opts.series && b.seats_total) throw seriesOnSeats();
      const first = await this.findAdded(tx, b.id, attendeeId);
      const rows = [first, ...(opts.series ? await this.laterAdded(tx, first) : [])];
      await this.removeAdded(tx, rows, "host");
    });
  }

  /** The guest who booked adds someone, when the event allows it. */
  async addAttendeeAsGuest(
    uid: string,
    token: string,
    input: AddAttendee,
    now = Date.now(),
  ): Promise<void> {
    await withTx(this.db, async (tx) => {
      const me = await this.lockAttendee(tx, uid, token, now, { checkNotice: false });
      if (me.start_at.getTime() <= now) throw forbidden("This meeting has already started");
      if (me.seats_total || !me.guests_can_add_attendees)
        throw forbidden("The host does not let guests add people to this meeting");
      const person = this.validPerson(input, me);
      const targets = [me];
      if (input.series && me.recurrence_id) {
        const { rows } = await tx.query<LockedAttendee>(
          `${LOCK_ATTENDEE_SQL}
            WHERE a.recurrence_id = $1 AND a.email = $2 AND a.added_by IS NULL AND b.id <> $3
              AND b.status IN ('pending', 'accepted') AND b.start_at > $4
            ORDER BY b.start_at, b.id FOR UPDATE OF b`,
          [me.recurrence_id, me.email, me.booking_id, me.start_at],
        );
        targets.push(...rows);
      }
      for (const [i, t] of targets.entries())
        await this.addToBooking(
          tx,
          t.booking_id,
          person,
          { by: "attendee", attendeeId: t.attendee_id },
          t.recurrence_id,
          { skipExisting: i > 0 },
        );
    });
  }

  /**
   * With a manage token: the guest who booked removes someone they added, or an
   * added person leaves (no `attendeeId`, or their own).
   */
  async removeAttendeeAsGuest(
    uid: string,
    token: string,
    attendeeId: string | undefined,
    opts: { series?: boolean; now?: number } = {},
  ): Promise<void> {
    const now = opts.now ?? Date.now();
    await withTx(this.db, async (tx) => {
      const caller = await this.lockAttendee(tx, uid, token, now, {
        checkNotice: false,
        allowAdded: true,
      });
      if (caller.start_at.getTime() <= now) throw forbidden("This meeting has already started");
      if (opts.series && caller.seats_total) throw seriesOnSeats();
      if (!attendeeId || attendeeId === caller.attendee_id) {
        if (!caller.added_by)
          throw badRequest("not_added", "You booked this meeting: cancel it instead");
        const first = await this.findAdded(tx, caller.booking_id, caller.attendee_id);
        const rows = [first, ...(opts.series ? await this.laterAdded(tx, first) : [])];
        await this.removeAdded(tx, rows, "self");
        return;
      }
      if (caller.added_by) throw forbidden("Only the guest who booked can remove other people");
      const first = await this.findAdded(tx, caller.booking_id, attendeeId);
      if (first.added_by !== "attendee" || first.added_by_attendee_id !== caller.attendee_id)
        throw forbidden("Only the host can remove people the host added");
      const rows = [first, ...(opts.series ? await this.laterAdded(tx, first, caller.email) : [])];
      await this.removeAdded(tx, rows, "attendee");
    });
  }

  /** Locks a booking for a host, team manager or administrator. */
  private async lockAsHost(
    tx: Queryable,
    uid: string,
    user: { id: string; isAdmin: boolean },
  ): Promise<HostBooking> {
    const { rows } = await tx.query<HostBooking>(
      `SELECT b.id, b.status, b.start_at, b.end_at, b.recurrence_id, b.seats_total, b.location, b.ical_sequence, b.link_change_id, e.team_id
         FROM bookings b LEFT JOIN event_types e ON e.id = b.event_type_id
        WHERE b.uid = $1 FOR UPDATE OF b`,
      [uid],
    );
    const b = rows[0];
    if (!b) throw notFound("Booking");
    const isHost = (
      await tx.query("SELECT 1 FROM booking_hosts WHERE booking_id = $1 AND user_id = $2", [
        b.id,
        user.id,
      ])
    ).rowCount;
    const isTeamManager =
      b.team_id &&
      (
        await tx.query(
          "SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2 AND role IN ('owner','admin')",
          [b.team_id, user.id],
        )
      ).rowCount;
    if (!isHost && !isTeamManager && !user.isAdmin) throw forbidden();
    return b;
  }

  private async close(
    q: Queryable,
    bookingId: string,
    status: "cancelled" | "rejected",
    reason: string | null,
    by: "attendee" | "host" | "system",
  ): Promise<void> {
    await q.query(
      `UPDATE bookings SET status = $2, link_change_id = NULL, cancellation_reason = $3, cancelled_by = $4, ical_sequence = ical_sequence + 1, updated_at = now()
        WHERE id = $1`,
      [bookingId, status, reason, by],
    );
    await q.query("UPDATE booking_hosts SET active = false WHERE booking_id = $1", [bookingId]);
  }
}
