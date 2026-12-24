import { meetingLinkUrl } from "@marscal/contracts";
import type { Interval } from "@marscal/core";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import { type Db, type Queryable, withTx } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { badRequest } from "../lib/errors.js";
import type { SecretBox } from "../lib/secretbox.js";
import type { MeetingLinkJob } from "../modules/bookings/service.js";
import { type BookingDetails, loadBookingDetails } from "../notifications/booking-details.js";
import { formatWhen } from "../notifications/booking-emails.js";
import { calendarObjectIcs } from "../notifications/ics.js";
import { CaldavClient } from "./caldav.js";
import { GoogleCalendarClient, MicrosoftCalendarClient } from "./oauth-clients.js";
import {
  type CaldavCredentials,
  CalendarAuthError,
  type CalendarClient,
  type OAuthCredentials,
  type RemoteCalendar,
} from "./types.js";

type Provider = "caldav" | "google" | "microsoft";

interface ConnectionRow {
  id: string;
  user_id: string;
  provider: Provider;
  credentials: Buffer;
}

/** Calls slower than this are treated as failures so booking pages stay fast. */
const PROVIDER_TIMEOUT_MS = 8000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("calendar provider timed out")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export type ClientFactory = (
  provider: Provider,
  creds: unknown,
  persist: (c: OAuthCredentials) => Promise<void>,
) => CalendarClient;

export class CalendarService {
  private readonly factory: ClientFactory;

  constructor(
    private readonly db: Db,
    private readonly box: SecretBox,
    private readonly config: Pick<
      Config,
      "google" | "microsoft" | "instanceName" | "publicUrl" | "allowPrivateCalendars"
    >,
    private readonly log: FastifyBaseLogger,
    factory?: ClientFactory,
  ) {
    this.factory =
      factory ??
      ((provider, creds, persist) => {
        if (provider === "caldav")
          return new CaldavClient(creds as CaldavCredentials, config.allowPrivateCalendars);
        if (provider === "google" && config.google)
          return new GoogleCalendarClient(config.google, creds as OAuthCredentials, persist);
        if (provider === "microsoft" && config.microsoft) {
          return new MicrosoftCalendarClient(config.microsoft, creds as OAuthCredentials, persist);
        }
        throw new Error(`${provider} calendars are not configured on this instance`);
      });
  }

  private clientFor(row: ConnectionRow): CalendarClient {
    return this.factory(row.provider, this.box.openJson(row.credentials), async (c) => {
      await this.db.query("UPDATE calendar_connections SET credentials = $2 WHERE id = $1", [
        row.id,
        this.box.sealJson(c),
      ]);
    });
  }

  private async markError(connectionId: string, err: unknown): Promise<void> {
    const message = err instanceof Error ? err.message : String(err);
    await this.db.query(
      "UPDATE calendar_connections SET status = 'error', last_error = $2 WHERE id = $1",
      [connectionId, message.slice(0, 500)],
    );
  }

  private async markOk(connectionId: string): Promise<void> {
    await this.db.query(
      "UPDATE calendar_connections SET status = 'ok', last_error = NULL, last_synced_at = now() WHERE id = $1 AND (status <> 'ok' OR last_synced_at IS NULL OR last_synced_at < now() - interval '1 minute')",
      [connectionId],
    );
  }

  // ── Connecting accounts ─────────────────────────────────────────────────

  /** Stores a connection after proving the credentials work, and imports its calendars. */
  async addConnection(
    userId: string,
    provider: Provider,
    account: string,
    creds: CaldavCredentials | OAuthCredentials,
  ): Promise<string> {
    let calendars: RemoteCalendar[];
    try {
      calendars = await withTimeout(
        this.factory(provider, creds, async () => {}).listCalendars(),
        15000,
      );
    } catch (err) {
      throw badRequest(
        "calendar_connect_failed",
        err instanceof Error ? err.message : "Could not connect the calendar",
      );
    }
    if (calendars.length === 0)
      throw badRequest("no_calendars", "No calendars were found for this account");
    const { rows } = await this.db.query<{ id: string }>(
      "INSERT INTO calendar_connections (user_id, provider, account, credentials, last_synced_at) VALUES ($1, $2, $3, $4, now()) RETURNING id",
      [userId, provider, account, this.box.sealJson(creds)],
    );
    const connectionId = rows[0]?.id as string;
    await this.upsertCalendars(connectionId, calendars);
    // First writable calendar becomes the destination when the user has none.
    await this.db.query(
      `UPDATE users SET destination_calendar_id = (
         SELECT id FROM calendars WHERE connection_id = $2 AND NOT read_only ORDER BY name LIMIT 1)
        WHERE id = $1 AND destination_calendar_id IS NULL`,
      [userId, connectionId],
    );
    await this.reconcileDestinations(userId);
    return connectionId;
  }

  /**
   * Deletes a connection with its calendars. When it held the destination, the
   * first writable calendar by name among the remaining connections takes
   * over, as when connecting. Returns false when the user does not own it.
   *
   * The user row is locked first so that concurrent disconnects of the same
   * user run one after the other: otherwise each could read the destination
   * before the other committed, and the fallback could pick a calendar that
   * the other transaction is deleting, leaving the user without one.
   */
  async removeConnection(userId: string, connectionId: string): Promise<boolean> {
    const removed = await withTx(this.db, async (tx) => {
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
      const { rows } = await tx.query<{ held_destination: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM users u JOIN calendars c ON c.id = u.destination_calendar_id
                         WHERE u.id = $2 AND c.connection_id = $1) AS held_destination
           FROM calendar_connections WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [connectionId, userId],
      );
      if (!rows[0]) return false;
      await tx.query("DELETE FROM calendar_connections WHERE id = $1", [connectionId]);
      if (rows[0].held_destination)
        await tx.query(
          `UPDATE users SET destination_calendar_id = (
             SELECT c.id FROM calendars c JOIN calendar_connections cc ON cc.id = c.connection_id
              WHERE cc.user_id = $1 AND NOT c.read_only ORDER BY c.name, cc.created_at, c.id LIMIT 1)
            WHERE id = $1 AND destination_calendar_id IS NULL`,
          [userId],
        );
      return true;
    });
    // A fallback destination receives the upcoming bookings.
    if (removed) await this.reconcileDestinations(userId);
    return removed;
  }

  private async upsertCalendars(connectionId: string, calendars: RemoteCalendar[]): Promise<void> {
    for (const c of calendars) {
      await this.db.query(
        `INSERT INTO calendars (connection_id, external_id, name, color, read_only, check_conflicts)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (connection_id, external_id) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color, read_only = EXCLUDED.read_only`,
        [connectionId, c.externalId, c.name, c.color, c.readOnly],
      );
    }
  }

  /** Re-reads the calendar list of a connection (renamed or new calendars). */
  async refreshConnection(connectionId: string): Promise<void> {
    const row = await this.connection(connectionId);
    try {
      await this.upsertCalendars(
        connectionId,
        await withTimeout(this.clientFor(row).listCalendars(), 15000),
      );
      await this.db.query(
        "UPDATE calendar_connections SET status = 'ok', last_error = NULL, last_synced_at = now() WHERE id = $1",
        [connectionId],
      );
    } catch (err) {
      await this.markError(connectionId, err);
      throw badRequest(
        "calendar_refresh_failed",
        err instanceof Error ? err.message : "Refresh failed",
      );
    }
    await this.reconcileDestinations(row.user_id);
  }

  private async connection(id: string): Promise<ConnectionRow> {
    const { rows } = await this.db.query<ConnectionRow>(
      "SELECT id, user_id, provider, credentials FROM calendar_connections WHERE id = $1",
      [id],
    );
    if (!rows[0]) throw new Error("calendar connection not found");
    return rows[0];
  }

  // ── Conflict checking ───────────────────────────────────────────────────

  /**
   * Busy time from every calendar the hosts marked for conflict checking.
   * A failing provider is recorded on the connection and skipped: a broken
   * calendar must not take the booking page down.
   */
  async busy(userIds: string[], range: Interval): Promise<Map<string, Interval[]>> {
    const out = new Map<string, Interval[]>(userIds.map((id) => [id, []]));
    if (userIds.length === 0) return out;
    const { rows } = await this.db.query<
      ConnectionRow & { timezone: string; calendar_ids: string[] }
    >(
      `SELECT cc.id, cc.user_id, cc.provider, cc.credentials, u.timezone,
              array_agg(c.external_id) AS calendar_ids
         FROM calendar_connections cc
         JOIN users u ON u.id = cc.user_id
         JOIN calendars c ON c.connection_id = cc.id AND c.check_conflicts
        WHERE cc.user_id = ANY($1::uuid[])
        GROUP BY cc.id, u.timezone`,
      [userIds],
    );
    await Promise.all(
      rows.map(async (row) => {
        try {
          const busy = await withTimeout(
            this.clientFor(row).busy(row.calendar_ids, range, row.timezone),
            PROVIDER_TIMEOUT_MS,
          );
          out.get(row.user_id)?.push(...busy);
          await this.markOk(row.id);
        } catch (err) {
          this.log.warn({ err, connectionId: row.id }, "calendar busy lookup failed");
          await this.markError(row.id, err);
        }
      }),
    );
    return out;
  }

  // ── Writing bookings into calendars ─────────────────────────────────────

  /** Runs only from the outbox, before invitations are composed. */
  async ensureMeeting(bookingId: string): Promise<void> {
    const ready = await withTx(this.db, async (tx) => {
      await tx.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
      const b = await loadBookingDetails(tx, bookingId);
      if (
        b?.status !== "accepted" ||
        !["google_meet", "microsoft_teams"].includes(b.location.kind) ||
        b.location.value
      )
        return true;
      const link = await this.nativeLink(tx, b);
      if (!link) return false;
      await tx.query(
        "UPDATE bookings SET location = jsonb_set(location, '{value}', to_jsonb($2::text)), updated_at = now() WHERE id = $1",
        [b.id, link],
      );
      return true;
    });
    // Persist the provider event reference even while conference creation is pending.
    if (!ready) throw new Error("The meeting provider is still preparing the conference; retrying");
  }

  /** The booking lock serialises creation and polling. A replacement has its own
   * provider key so even a second room on the same calendar is distinct. */
  private async nativeLink(tx: Queryable, b: BookingDetails, change?: MeetingLinkJob) {
    const organizer = b.hosts.find((h) => h.isOrganizer);
    const kind = change?.location.kind ?? b.location.kind;
    const { rows } = await tx.query<
      ConnectionRow & {
        calendar_id: string;
        external_calendar_id: string;
        existing_id: string | null;
      }
    >(
      `SELECT cc.*, c.id AS calendar_id, c.external_id AS external_calendar_id, r.external_id AS existing_id
         FROM users u LEFT JOIN booking_references r ON r.booking_id = $3
           AND (CASE WHEN $4::uuid IS NULL THEN r.is_conference ELSE r.pending_link_id = $4 END)
         JOIN calendars c ON c.id = COALESCE(r.calendar_id, u.destination_calendar_id)
         JOIN calendar_connections cc ON cc.id = c.connection_id AND cc.user_id = u.id
         WHERE u.id = $1 AND NOT c.read_only AND cc.provider = $2
           AND ($5::uuid IS NULL OR (u.disabled_at IS NULL AND u.removed_at IS NULL AND c.id = $5 AND u.destination_calendar_id = $5 AND cc.status = 'ok'))`,
      [
        organizer?.id,
        kind === "google_meet" ? "google" : "microsoft",
        b.id,
        change?.requestId ?? null,
        change?.calendarId ?? null,
      ],
    );
    const row = rows[0];
    if (!row)
      throw new Error(
        "The organiser needs a writable destination calendar for this meeting provider",
      );
    const provider = this.clientFor(row);
    if (!provider.createConference)
      throw new Error("This calendar provider does not support native meetings");
    const conference = await withTimeout(
      provider.createConference(
        row.external_calendar_id,
        {
          icalUid: b.icalUid,
          ics: "",
          title: b.title,
          description: `${this.config.publicUrl}/app/bookings`,
          location: "",
          start: b.startAt,
          end: b.endAt,
        },
        change?.requestId ?? b.uid,
        row.existing_id ?? undefined,
      ),
      15000,
    );
    if (!row.existing_id) {
      await tx.query(
        `INSERT INTO booking_references (booking_id, calendar_id, external_id, is_conference, pending_link_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [b.id, row.calendar_id, conference.externalId, !change, change?.requestId ?? null],
      );
    }
    if (!conference.joinUrl) return null;
    const url = meetingLinkUrl(conference.joinUrl);
    // Keep an invalid replacement staged for retry and eventual cleanup.
    if (!url && change) return null;
    if (!url) throw new Error("The provider returned an invalid meeting link");
    return url.href;
  }

  /** Called by the outbox. The link swap and the notification jobs commit together.
   * A replay after commit no longer matches link_change_id. */
  async replaceMeetingLink(
    tx: Queryable,
    change: MeetingLinkJob,
  ): Promise<BookingDetails | "pending" | undefined> {
    const { bookingId, requestId, location } = change;
    const locked = await tx.query(
      "SELECT id FROM bookings WHERE id = $1 AND link_change_id = $2 FOR UPDATE",
      [bookingId, requestId],
    );
    if (!locked.rowCount) return;
    const b = await loadBookingDetails(tx, bookingId);
    const value =
      b?.status === "accepted" && b.startAt.getTime() > Date.now() && change.calendarId
        ? await this.nativeLink(tx, b, change)
        : location.value;
    // The provider may have replied after the meeting started.
    if (b?.status !== "accepted" || b.startAt.getTime() <= Date.now()) {
      await tx.query("UPDATE bookings SET link_change_id = NULL WHERE id = $1", [bookingId]);
      await this.discardPendingLink(tx, requestId);
      return;
    }
    if (!value) return "pending";

    // Ordinary sync retires the old room and any mirror after the swap.
    await tx.query(
      "UPDATE booking_references SET is_conference = false WHERE booking_id = $1 AND is_conference",
      [bookingId],
    );
    if (change.calendarId) {
      await tx.query(
        "UPDATE booking_references SET is_conference = true, pending_link_id = NULL WHERE pending_link_id = $1",
        [requestId],
      );
    }
    await tx.query(
      `UPDATE bookings SET location = $2, link_change_id = NULL, ical_sequence = ical_sequence + 1,
          updated_at = now() WHERE id = $1`,
      [bookingId, { kind: location.kind, value }],
    );
    return { ...b, location: { kind: location.kind, value }, icalSequence: b.icalSequence + 1 };
  }

  async discardPendingLink(tx: Queryable, requestId: string): Promise<void> {
    const { rows } = await tx.query<{ id: string }>(
      "SELECT id FROM booking_references WHERE pending_link_id = $1",
      [requestId],
    );
    if (rows[0]) await enqueue(tx, "calendar.discard_room", { referenceId: rows[0].id });
  }

  /**
   * Makes the destination calendars complete: queues the write of every accepted, upcoming
   * booking that is missing from an active host's destination calendar. That covers writes
   * that used up their retries, a destination chosen or changed after the booking, and an
   * account that syncs again; the write itself moves an event out of a former destination.
   * Bookings with a write queued, or whose write failed in the last 6 hours, wait. Runs when a
   * destination or connection changes and periodically from main.ts. Returns how many it queued.
   */
  async reconcileDestinations(userId?: string): Promise<number> {
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT DISTINCT b.id
         FROM bookings b
         JOIN booking_hosts h ON h.booking_id = b.id AND h.active
         JOIN users u ON u.id = h.user_id
         JOIN calendars c ON c.id = u.destination_calendar_id AND NOT c.read_only
         JOIN calendar_connections cc ON cc.id = c.connection_id AND cc.status = 'ok'
        WHERE b.status = 'accepted' AND b.end_at > now()
          AND ($1::uuid IS NULL OR h.user_id = $1)
          AND NOT EXISTS (SELECT 1 FROM booking_references r
                           WHERE r.booking_id = b.id AND r.calendar_id = c.id AND r.pending_link_id IS NULL)
          AND NOT EXISTS (SELECT 1 FROM jobs j
                           WHERE j.kind = 'calendar.sync' AND j.payload->>'bookingId' = b.id::text
                             AND ((j.done_at IS NULL AND j.failed_at IS NULL)
                                  OR j.failed_at > now() - interval '6 hours'))
        LIMIT 200`,
      [userId ?? null],
    );
    for (const row of rows)
      await enqueue(this.db, "calendar.sync", { bookingId: row.id, action: "upsert" });
    if (rows.length)
      this.log.info({ userId, queued: rows.length }, "calendar destinations reconciled");
    return rows.length;
  }

  /** Job handler: mirrors a booking into each host's destination calendar. */
  async syncBooking(bookingId: string, action: "upsert" | "delete"): Promise<void> {
    await this.deleteReferences(bookingId, action === "upsert");
    if (action === "delete") return;
    const b = await loadBookingDetails(this.db, bookingId);
    if (b?.status !== "accepted") return;

    const { rows } = await this.db.query<
      ConnectionRow & {
        calendar_id: string;
        external_calendar_id: string;
        read_only: boolean;
        host_id: string;
        timezone: string;
      }
    >(
      `SELECT cc.id, cc.user_id, cc.provider, cc.credentials, c.id AS calendar_id, c.external_id AS external_calendar_id,
              c.read_only, u.id AS host_id, u.timezone
         FROM booking_hosts h
         JOIN users u ON u.id = h.user_id
         JOIN calendars c ON c.id = u.destination_calendar_id
         JOIN calendar_connections cc ON cc.id = c.connection_id
        WHERE h.booking_id = $1 AND h.active`,
      [bookingId],
    );
    // Connected hosts without a destination silently get no event: make it visible.
    const unrouted = await this.db.query<{ user_id: string }>(
      `SELECT h.user_id FROM booking_hosts h JOIN users u ON u.id = h.user_id
        WHERE h.booking_id = $1 AND h.active AND u.destination_calendar_id IS NULL
          AND EXISTS (SELECT 1 FROM calendar_connections cc WHERE cc.user_id = u.id)`,
      [bookingId],
    );
    for (const host of unrouted.rows)
      this.log.warn(
        { bookingId, userId: host.user_id },
        "host has connected calendars but no destination calendar; booking not written",
      );
    const errors: string[] = [];
    const conference = await this.db.query<{ calendar_id: string }>(
      "SELECT calendar_id FROM booking_references WHERE booking_id = $1 AND is_conference",
      [bookingId],
    );
    for (const row of rows) {
      if (row.read_only) continue;
      if (conference.rows.some((r) => r.calendar_id === row.calendar_id)) continue;
      const attendees = b.attendees.filter((a) => !a.cancelledAt);
      const description = [
        formatWhen(b.startAt, b.endAt, row.timezone),
        b.location.value,
        ...attendees.map((a) => `${a.name} <${a.email}>${a.notes ? `: ${a.notes}` : ""}`),
        `${this.config.publicUrl}/app/bookings`,
      ].join("\n");
      try {
        const externalId = await withTimeout(
          this.clientFor(row).createEvent(row.external_calendar_id, {
            icalUid: b.icalUid,
            ics: calendarObjectIcs(b, {
              instanceName: this.config.instanceName,
              publicUrl: this.config.publicUrl,
              description,
            }),
            title: b.title,
            description,
            location: b.location.value,
            start: b.startAt,
            end: b.endAt,
          }),
          15000,
        );
        await this.db.query(
          "INSERT INTO booking_references (booking_id, calendar_id, external_id) VALUES ($1, $2, $3)",
          [bookingId, row.calendar_id, externalId],
        );
        await this.markOk(row.id);
      } catch (err) {
        await this.markError(row.id, err);
        // Auth errors will not fix themselves on retry; anything else will be retried.
        if (!(err instanceof CalendarAuthError))
          errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    if (errors.length) throw new Error(`calendar sync failed: ${errors.join("; ")}`);
  }

  async discardRoom(referenceId: string): Promise<void> {
    await this.deleteReferences(null, false, referenceId);
  }

  private async deleteReferences(
    bookingId: string | null,
    preserveConference = false,
    referenceId?: string,
  ): Promise<void> {
    const { rows } = await this.db.query<
      ConnectionRow & { ref_id: string; external_id: string; external_calendar_id: string }
    >(
      `SELECT r.id AS ref_id, r.external_id, c.external_id AS external_calendar_id, cc.id, cc.user_id, cc.provider, cc.credentials
         FROM booking_references r
         JOIN calendars c ON c.id = r.calendar_id
         JOIN calendar_connections cc ON cc.id = c.connection_id
        WHERE (r.booking_id = $1 AND (NOT $2 OR (NOT r.is_conference AND r.pending_link_id IS NULL)))
            OR (r.id = $3 AND NOT r.is_conference AND r.pending_link_id IS NOT NULL)`,
      [bookingId, preserveConference, referenceId ?? null],
    );
    for (const row of rows) {
      try {
        await withTimeout(
          this.clientFor(row).deleteEvent(row.external_calendar_id, row.external_id),
          15000,
        );
      } catch (err) {
        this.log.warn({ err, bookingId }, "could not delete calendar event");
        if (!(err instanceof CalendarAuthError)) throw err;
      }
      await this.db.query("DELETE FROM booking_references WHERE id = $1", [row.ref_id]);
    }
    // References whose calendar was disconnected can only be forgotten.
    await this.db.query(
      "DELETE FROM booking_references WHERE (booking_id = $1 OR id = $2) AND calendar_id IS NULL",
      [bookingId, referenceId ?? null],
    );
  }
}

/** Lets other modules read CalendarService without importing the whole graph. */
export type CalendarBusy = Pick<CalendarService, "busy">;
export type { Queryable };
