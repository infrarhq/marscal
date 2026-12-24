import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BookingDetails } from "../notifications/booking-details.js";
import { bookingIcs, calendarObjectIcs } from "../notifications/ics.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "../test/harness.js";
import { CaldavClient } from "./caldav.js";
import { busyFromIcs } from "./ical-worker.js";

const RADICALE = process.env.MARSCAL_TEST_CALDAV_URL ?? "http://localhost:5232";
const radicaleUp = await fetch(`${RADICALE}/`, { signal: AbortSignal.timeout(1500) }).then(
  () => true,
  () => false,
);
const dbUp = await databaseAvailable();
// SabreDAV (Baïkal, Nextcloud, Infomaniak) validates stored objects strictly, unlike
// Radicale. `pnpm dev:infra` starts a provisioned Baïkal (deploy/baikal/provision.sh).
const SABREDAV = process.env.MARSCAL_TEST_SABREDAV_URL ?? "http://localhost:5233/dav.php/";
const sabredavUp = await fetch(SABREDAV, { signal: AbortSignal.timeout(1500) }).then(
  () => true,
  () => false,
);

const details = (): BookingDetails => ({
  id: "b1",
  uid: "bk1",
  icalUid: `bk${randomBytes(4).toString("hex")}@marscal`,
  icalSequence: 0,
  title: "Intro call with a title long enough to fold the lines of the calendar object",
  startAt: new Date("2026-11-02T09:00:00Z"),
  endAt: new Date("2026-11-02T10:00:00Z"),
  status: "accepted",
  location: { kind: "video", value: "https://meet.example.com/abc" },
  cancellationReason: null,
  seatsTotal: null,
  recurrenceId: null,
  rescheduledFrom: null,
  eventType: {
    id: "e1",
    slug: "intro",
    title: "Intro call",
    teamId: null,
    userId: "h1",
    questions: [],
    bookingPath: "/host/intro",
  },
  hosts: [
    {
      id: "h1",
      name: "Host With A Rather Long Display Name",
      email: "host.with.a.long.address@example.com",
      timezone: "UTC",
      isOrganizer: true,
      timeFormat: 24,
      hasDestinationCalendar: true,
    },
    {
      id: "h2",
      name: "Cohost",
      email: "cohost@example.com",
      timezone: "UTC",
      isOrganizer: false,
      timeFormat: 24,
      hasDestinationCalendar: false,
    },
  ],
  attendees: [
    {
      id: "a1",
      name: "Guest",
      email: "guest@example.com",
      timezone: "UTC",
      notes: "",
      responses: {},
      cancelledAt: null,
      addedBy: null,
      addedByName: null,
    },
  ],
});

const opts = { instanceName: "Marscal", publicUrl: "https://cal.example.com" };
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "");

describe("CalDAV calendar objects", () => {
  it("omit METHOD and mark the organizer and every attendee SCHEDULE-AGENT=CLIENT", () => {
    const ics = calendarObjectIcs(details(), opts);
    const lines = unfold(ics).split("\r\n");
    expect(lines.some((l) => l.startsWith("METHOD"))).toBe(false);
    const people = lines.filter((l) => /^(ORGANIZER|ATTENDEE)[;:]/.test(l));
    expect(people).toHaveLength(3);
    for (const line of people) expect(line).toContain(";SCHEDULE-AGENT=CLIENT");
    expect(lines.find((l) => l.startsWith("ORGANIZER"))).toContain(
      "mailto:host.with.a.long.address@example.com",
    );
    // Still folded at 75 octets.
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it("leave email invitations unchanged", () => {
    const ics = unfold(bookingIcs(details(), { ...opts, method: "REQUEST" }));
    expect(ics).toContain("METHOD:REQUEST");
    expect(ics).not.toContain("SCHEDULE-AGENT");
  });
});

describe.skipIf(!sabredavUp)("CalDAV against SabreDAV", () => {
  const creds = {
    serverUrl: SABREDAV,
    username: process.env.MARSCAL_TEST_SABREDAV_USER ?? "marscal",
    password: process.env.MARSCAL_TEST_SABREDAV_PASSWORD ?? "pw",
  };
  const auth = {
    authorization: `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString("base64")}`,
  };

  it("stores booking events, which a METHOD would make it reject", async () => {
    const c = new CaldavClient(creds, true);
    const cal = (await c.listCalendars())[0];
    expect(cal).toBeTruthy();
    const b = details();
    const event = {
      icalUid: b.icalUid,
      ics: bookingIcs(b, { ...opts, method: "PUBLISH" }),
      title: b.title,
      description: "",
      location: "",
      start: b.startAt,
      end: b.endAt,
    };
    await expect(c.createEvent(cal?.externalId as string, event)).rejects.toThrow(/415/);
    const id = await c.createEvent(cal?.externalId as string, {
      ...event,
      ics: calendarObjectIcs(b, opts),
    });
    const stored = unfold(await (await fetch(id, { headers: auth })).text());
    expect(stored).not.toContain("METHOD:");
    expect(stored).toMatch(/^ORGANIZER;[^\r\n]*SCHEDULE-AGENT=CLIENT/m);
    await c.deleteEvent(cal?.externalId as string, id);
    expect((await fetch(id, { headers: auth })).status).toBe(404);
  });
});

const vevent = (uid: string, start: string, end: string, extra = "") => `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VEVENT
UID:${uid}
DTSTAMP:20260101T000000Z
DTSTART:${start}
DTEND:${end}
SUMMARY:Busy
${extra}END:VEVENT
END:VCALENDAR`;

describe("iCalendar busy parsing", () => {
  const week = { start: Date.UTC(2026, 10, 2), end: Date.UTC(2026, 10, 9) }; // Mon 2 Nov to Mon 9 Nov 2026

  it("expands recurrences and honours exceptions", () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VEVENT
UID:daily
DTSTAMP:20260101T000000Z
DTSTART:20261102T090000Z
DTEND:20261102T100000Z
RRULE:FREQ=DAILY;COUNT=3
EXDATE:20261103T090000Z
END:VEVENT
BEGIN:VEVENT
UID:daily
RECURRENCE-ID:20261104T090000Z
DTSTAMP:20260101T000000Z
DTSTART:20261104T140000Z
DTEND:20261104T150000Z
END:VEVENT
END:VCALENDAR`;
    const busy = busyFromIcs(ics, week, "UTC").map((i) => new Date(i.start).toISOString());
    expect(busy.sort()).toEqual(["2026-11-02T09:00:00.000Z", "2026-11-04T14:00:00.000Z"]);
  });

  it("ignores free and cancelled events and reads all-day events in the host's zone", () => {
    expect(
      busyFromIcs(
        vevent("t", "20261102T090000Z", "20261102T100000Z", "TRANSP:TRANSPARENT\n"),
        week,
        "UTC",
      ),
    ).toEqual([]);
    expect(
      busyFromIcs(
        vevent("c", "20261102T090000Z", "20261102T100000Z", "STATUS:CANCELLED\n"),
        week,
        "UTC",
      ),
    ).toEqual([]);
    const allDay = busyFromIcs(
      vevent("d", "20261103", "20261104")
        .replace("DTSTART:", "DTSTART;VALUE=DATE:")
        .replace("DTEND:", "DTEND;VALUE=DATE:"),
      week,
      "Europe/Rome",
    );
    expect(allDay.map((i) => new Date(i.start).toISOString())).toEqual([
      "2026-11-02T23:00:00.000Z",
    ]);
  });

  it("resolves TZID times through embedded VTIMEZONE data", () => {
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VTIMEZONE
TZID:Europe/Rome
BEGIN:STANDARD
DTSTART:19701025T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:rome
DTSTAMP:20260101T000000Z
DTSTART;TZID=Europe/Rome:20261102T090000
DTEND;TZID=Europe/Rome:20261102T100000
END:VEVENT
END:VCALENDAR`;
    expect(busyFromIcs(ics, week, "UTC").map((i) => new Date(i.start).toISOString())).toEqual([
      "2026-11-02T08:00:00.000Z",
    ]);
  });
});

describe.skipIf(!radicaleUp)("CalDAV against Radicale", () => {
  const user = `u${randomBytes(4).toString("hex")}`;
  const home = `${RADICALE}/${user}/`;
  const auth = { authorization: `Basic ${Buffer.from(`${user}:pw`).toString("base64")}` };
  const monday = upcomingMonday();
  const ymd = monday.replaceAll("-", "");

  beforeAll(async () => {
    await fetch(`${home}work/`, { method: "MKCALENDAR", headers: auth });
    // A weekly external meeting every Monday 10:00 to 11:00 UTC.
    await fetch(`${home}work/external.ics`, {
      method: "PUT",
      headers: { ...auth, "content-type": "text/calendar" },
      body: vevent("external", `${ymd}T100000Z`, `${ymd}T110000Z`, "RRULE:FREQ=WEEKLY;COUNT=4\n"),
    });
  });

  it("lists calendars, reads busy time and writes and deletes events", async () => {
    const c = new CaldavClient({ serverUrl: home, username: user, password: "pw" }, true);
    const cals = await c.listCalendars();
    const work = cals.find((x) => x.externalId.endsWith("/work/"));
    expect(work).toBeTruthy();
    const range = {
      start: Date.parse(`${monday}T00:00:00Z`),
      end: Date.parse(`${monday}T00:00:00Z`) + 14 * 86_400_000,
    };
    const busy = await c.busy([work?.externalId as string], range, "UTC");
    expect(busy.map((b) => new Date(b.start).toISOString()).sort()).toEqual([
      `${monday}T10:00:00.000Z`,
      new Date(Date.parse(`${monday}T10:00:00Z`) + 7 * 86_400_000).toISOString(),
    ]);
    const events = await c.events(work?.externalId as string, range, "UTC");
    expect(
      events
        .filter((e) => e.busy)
        .map((e) => e.start)
        .sort(),
    ).toEqual(busy.map((b) => b.start).sort());
    expect(events.every((e) => e.title && e.uid && !e.allDay)).toBe(true);
    const id = await c.createEvent(work?.externalId as string, {
      icalUid: "marscal-test@marscal",
      ics: vevent("marscal-test@marscal", `${ymd}T140000Z`, `${ymd}T150000Z`),
      title: "Test",
      description: "",
      location: "",
      start: new Date(),
      end: new Date(),
    });
    expect((await fetch(id, { headers: auth })).status).toBe(200);
    await c.deleteEvent(work?.externalId as string, id);
    expect((await fetch(id, { headers: auth })).status).toBe(404);
  });

  it("rejects wrong servers with a readable error", async () => {
    const c = new CaldavClient(
      { serverUrl: "http://127.0.0.1:9/", username: "x", password: "y" },
      true,
    );
    await expect(c.listCalendars()).rejects.toThrow(/CalDAV/);
  });

  describe.skipIf(!dbUp)("end to end", () => {
    let h: Harness;
    afterAll(() => h?.close());

    it("blocks slots from the calendar and writes bookings into it", async () => {
      h = await createHarness();
      const host = client(
        h,
        await h.login({ subject: "cal", email: "cal@example.com", name: "Cal" }),
      );
      const conn = await host("POST", "/api/calendars/caldav", {
        serverUrl: home,
        username: user,
        password: "pw",
      });
      expect(conn.status, JSON.stringify(conn.body)).toBe(201);
      const e = (
        await host("POST", "/api/event-types", {
          slug: "dav",
          title: "DAV",
          durationMinutes: 60,
          minimumNoticeMinutes: 0,
        })
      ).body;
      const q = new URLSearchParams({
        eventTypeId: e.id,
        start: `${monday}T00:00:00Z`,
        end: `${monday}T23:59:00Z`,
      });
      const slots = (await client(h)("GET", `/api/public/slots?${q}`)).body.slots.map(
        (s: { start: string }) => s.start.slice(11, 16),
      );
      expect(slots).not.toContain("10:00");
      expect(slots).toContain("09:00");

      const b = await client(h)("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: `${monday}T13:00:00.000Z`,
        attendee: { name: "Guest", email: "g@example.com", timezone: "UTC" },
      });
      expect(b.status).toBe(201);
      await h.drain();
      const ref = await h.db.query<{ external_id: string }>(
        "SELECT external_id FROM booking_references",
      );
      expect(ref.rows).toHaveLength(1);
      const stored = await fetch(ref.rows[0]?.external_id as string, { headers: auth });
      expect(await stored.text()).toContain("SUMMARY:DAV (Cal\\, Guest)");

      await client(h)("POST", `/api/public/bookings/${b.body.uid}/cancel`, {
        token: b.body.manageToken,
      });
      await h.drain();
      expect((await fetch(ref.rows[0]?.external_id as string, { headers: auth })).status).toBe(404);
    });
  });
});
