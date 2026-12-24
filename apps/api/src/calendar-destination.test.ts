import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CaldavCredentials, CalendarClient, RemoteCalendar } from "./calendars/types.js";
import { defaultMigrationsDir } from "./db/migrate.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();

/** Each fake account (the CalDAV username) has its own calendars. */
const ACCOUNTS: Record<string, RemoteCalendar[]> = {
  a: [
    { externalId: "a-zeta", name: "Zeta", color: null, readOnly: false },
    { externalId: "a-personal", name: "Personal", color: null, readOnly: false },
  ],
  b: [
    { externalId: "b-beta", name: "Beta", color: null, readOnly: true },
    { externalId: "b-gamma", name: "Gamma", color: null, readOnly: false },
  ],
  c: [{ externalId: "c-omega", name: "Omega", color: null, readOnly: false }],
};

describe.skipIf(!dbUp)("destination calendar", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let failWrites = false;
  /** Calendars currently holding a written event, by external calendar id. */
  const events = new Map<string, number>();

  beforeAll(async () => {
    h = await createHarness({
      calendarClientFactory: (_provider, creds): CalendarClient => {
        const account = (creds as CaldavCredentials).username;
        return {
          listCalendars: async () => ACCOUNTS[account] ?? [],
          busy: async () => [],
          events: async () => [],
          createEvent: async (calendarId) => {
            if (failWrites) throw new Error("CalDAV PUT failed with 415");
            events.set(calendarId, (events.get(calendarId) ?? 0) + 1);
            return `${calendarId}-event`;
          },
          deleteEvent: async (calendarId) => {
            events.set(calendarId, (events.get(calendarId) ?? 1) - 1);
          },
        };
      },
    });
    host = client(h, await h.login({ subject: "dest", email: "dest@example.com" }));
  });
  afterAll(() => h?.close());

  const connect = async (username: string) => {
    const res = await host("POST", "/api/calendars/caldav", {
      serverUrl: "https://dav.example.com/",
      username,
      password: "pw",
    });
    expect(res.status).toBe(201);
    return res.body.connections.find((c: { account: string }) =>
      c.account.startsWith(`${username} @`),
    ).id as string;
  };
  const destinationName = async () => {
    const o = (await host("GET", "/api/calendars")).body;
    return (
      o.connections
        .flatMap((c: { calendars: { id: string; name: string }[] }) => c.calendars)
        .find((c: { id: string }) => c.id === o.destinationCalendarId)?.name ?? null
    );
  };
  const disconnect = async (id: string) =>
    expect((await host("DELETE", `/api/calendars/connections/${id}`)).status).toBe(204);

  it("moves to the first writable calendar by name when its connection is deleted", async () => {
    const a = await connect("a");
    expect(await destinationName()).toBe("Personal");
    const b = await connect("b");
    expect(await destinationName()).toBe("Personal");
    await disconnect(a);
    expect(await destinationName()).toBe("Gamma");
    await disconnect(b);
    expect(await destinationName()).toBeNull();
  });

  it("keeps a destination when connections are deleted concurrently", async () => {
    const a = await connect("a");
    const b = await connect("b");
    const c = await connect("c");
    expect(await destinationName()).toBe("Personal");
    // Hold both connections so the two disconnects start together. Without a
    // per user lock, deleting a falls back to Gamma while b, which holds Gamma,
    // is deleted by a transaction that saw no destination there.
    const blocker = await h.db.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT 1 FROM calendar_connections WHERE id = ANY($1) FOR UPDATE", [
      [a, b],
    ]);
    const both = Promise.all([disconnect(a), disconnect(b)]);
    for (let waiting = 0; waiting < 2; ) {
      await new Promise((r) => setTimeout(r, 20));
      const { rows } = await h.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      waiting = rows[0]?.n ?? 0;
    }
    await blocker.query("COMMIT");
    blocker.release();
    await both;
    expect(await destinationName()).toBe("Omega");
    await disconnect(c);
  });

  it("keeps an explicit choice of no calendar when another connection is deleted", async () => {
    const a = await connect("a");
    const b = await connect("b");
    await host("PUT", "/api/calendars/destination", { calendarId: null });
    await disconnect(b);
    expect(await destinationName()).toBeNull();
    await disconnect(a);
  });

  it("gives users left without a destination one through the migration", async () => {
    const a = await connect("a");
    await h.db.query("UPDATE users SET destination_calendar_id = NULL");
    await h.db.query(
      await readFile(join(defaultMigrationsDir, "0013_destination_fallback.sql"), "utf8"),
    );
    expect(await destinationName()).toBe("Personal");
    await disconnect(a);
  });

  it("clears a write error from its connection once a booking syncs", async () => {
    const a = await connect("a");
    const e = (
      await host("POST", "/api/event-types", {
        slug: "dest",
        title: "Dest",
        durationMinutes: 30,
        minimumNoticeMinutes: 0,
      })
    ).body;
    const monday = upcomingMonday();
    failWrites = true;
    const book = (time: string) =>
      client(h)("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: `${monday}T${time}:00.000Z`,
        attendee: { name: "Guest", email: "g@example.com", timezone: "UTC" },
      });
    expect((await book("13:00")).status).toBe(201);
    await h.drain();
    let conn = (await host("GET", "/api/calendars")).body.connections[0];
    expect(conn.status).toBe("error");
    expect(conn.lastError).toContain("415");
    failWrites = false;
    expect((await book("14:00")).status).toBe(201);
    await h.drain();
    conn = (await host("GET", "/api/calendars")).body.connections[0];
    expect(conn).toMatchObject({ status: "ok", lastError: null });
    await disconnect(a);
  });
  describe("keeps destination calendars complete", () => {
    // Each test has its own host: the reconcile also writes the bookings of earlier tests.
    let n = 0;
    const fresh = async () => {
      n += 1;
      const me = client(
        h,
        await h.login({ subject: `complete-${n}`, email: `complete-${n}@example.com` }),
      );
      const res = await me("POST", "/api/calendars/caldav", {
        serverUrl: "https://dav.example.com/",
        username: "a",
        password: "pw",
      });
      expect(res.status).toBe(201);
      const connection = res.body.connections[0].id as string;
      const e = (
        await me("POST", "/api/event-types", {
          slug: `complete-${n}`,
          title: "Complete",
          durationMinutes: 30,
          minimumNoticeMinutes: 0,
        })
      ).body;
      const book = async () => {
        const booked = await client(h)("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: `${upcomingMonday()}T10:00:00.000Z`,
          attendee: { name: "Guest", email: "g@example.com", timezone: "UTC" },
        });
        expect(booked.status).toBe(201);
        await h.drain();
      };
      const calendar = async (name: string) =>
        (await me("GET", "/api/calendars")).body.connections[0].calendars.find(
          (c: { name: string }) => c.name === name,
        ).id as string;
      const choose = async (calendarId: string | null) => {
        expect((await me("PUT", "/api/calendars/destination", { calendarId })).status).toBe(200);
        await h.drain();
      };
      return { me, connection, book, calendar, choose };
    };

    it("writes bookings made before a destination was chosen once one is", async () => {
      const f = await fresh();
      await f.choose(null);
      events.clear();
      await f.book();
      expect(events.get("a-personal") ?? 0).toBe(0);
      await f.choose(await f.calendar("Personal"));
      expect(events.get("a-personal")).toBe(1);
    });

    it("moves upcoming bookings to a new destination", async () => {
      const f = await fresh();
      events.clear();
      await f.book();
      expect(events.get("a-personal")).toBe(1);
      await f.choose(await f.calendar("Zeta"));
      expect(events.get("a-personal")).toBe(0);
      expect(events.get("a-zeta")).toBe(1);
    });

    it("writes again a booking whose write used up its retries once the account syncs", async () => {
      const f = await fresh();
      failWrites = true;
      await f.book();
      failWrites = false;
      // The write's retries ran out hours ago, as for the 415 writes before SabreDAV support.
      await h.db.query(
        `UPDATE jobs SET failed_at = now() - interval '7 hours', attempts = max_attempts
          WHERE kind = 'calendar.sync' AND done_at IS NULL AND failed_at IS NULL`,
      );
      events.clear();
      const refreshed = await f.me("POST", `/api/calendars/connections/${f.connection}/refresh`);
      expect(refreshed.status).toBeLessThan(300);
      await h.drain();
      expect(events.get("a-personal")).toBe(1);
    });

    it("leaves a booking whose write just failed to its own retries", async () => {
      const f = await fresh();
      failWrites = true;
      await f.book();
      failWrites = false;
      await h.db.query("UPDATE calendar_connections SET status = 'ok' WHERE id = $1", [
        f.connection,
      ]);
      expect(await h.app.marscal.calendars.reconcileDestinations()).toBe(0);
    });
  });
});
