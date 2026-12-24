import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eventsFromDocuments } from "./calendars/ical-busy.js";
import { GoogleCalendarClient, MicrosoftCalendarClient } from "./calendars/oauth-clients.js";
import {
  CalendarAuthError,
  type CalendarClient,
  type OAuthCredentials,
  type RemoteCalendar,
  type RemoteEvent,
} from "./calendars/types.js";
import { client, createHarness, databaseAvailable, type Harness } from "./test/harness.js";

const creds: OAuthCredentials = {
  accessToken: "a",
  refreshToken: "r",
  expiresAt: Date.now() + 3_600_000,
};
const app = { clientId: "id", clientSecret: "secret", tenant: "common" };

describe("people with many calendars", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads every page of the Google list and says whose calendar each one is", async () => {
    const pages: Record<string, unknown> = {
      "": {
        items: [
          { id: "ada@example.com", summary: "ada@example.com", accessRole: "owner" },
          { id: "bob@example.com", summary: "Bob", accessRole: "reader" },
        ],
        nextPageToken: "two",
      },
      two: {
        items: [
          { id: "x@import.calendar.google.com", summary: "Luma", accessRole: "reader" },
          { id: "it#holiday@group.v.calendar.google.com", summary: "Days", accessRole: "reader" },
          {
            id: "old@group.calendar.google.com",
            summary: "Old",
            accessRole: "owner",
            hidden: true,
          },
        ],
      },
    };
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(pages[new URL(url).searchParams.get("pageToken") ?? ""]),
    );
    const list = await new GoogleCalendarClient(app, creds, async () => {}).listCalendars();
    expect(list.map((c) => [c.name, c.kind, c.readOnly, c.hidden])).toEqual([
      ["ada@example.com", "own", false, false],
      ["Bob", "shared", true, false],
      ["Luma", "subscribed", true, false],
      ["Days", "reference", true, false],
      ["Old", "own", false, true],
    ]);
  });

  it("asks Google about 50 calendars at a time and keeps every answer", async () => {
    const asked: number[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const { items } = JSON.parse(String(init.body)) as { items: { id: string }[] };
      asked.push(items.length);
      const busy = [{ start: "2027-01-11T09:00:00Z", end: "2027-01-11T10:00:00Z" }];
      return Response.json({ calendars: { [items[0]?.id as string]: { busy } } });
    });
    const google = new GoogleCalendarClient(app, creds, async () => {});
    const ids = Array.from({ length: 120 }, (_, i) => `c${i}`);
    expect(await google.busy(ids, { start: 0, end: 1 })).toHaveLength(3);
    expect(asked).toEqual([50, 50, 20]);
  });

  it("follows Microsoft's next pages and recognises calendars of other people", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.endsWith("/me/calendars")
          ? {
              value: [
                {
                  id: "1",
                  name: "Calendar",
                  canEdit: true,
                  isDefaultCalendar: true,
                  owner: { address: "Ada@example.com" },
                },
              ],
              "@odata.nextLink": "https://graph.microsoft.com/v1.0/next",
            }
          : { value: [{ id: "2", name: "Bob", canEdit: false, owner: { address: "bob@e.com" } }] },
      ),
    );
    const list = await new MicrosoftCalendarClient(app, creds, async () => {}).listCalendars();
    expect(list.map((c) => [c.name, c.kind])).toEqual([
      ["Calendar", "own"],
      ["Bob", "shared"],
    ]);
  });
});

describe("events for the review", () => {
  afterEach(() => vi.unstubAllGlobals());
  const range = { start: Date.parse("2027-01-01T00:00Z"), end: Date.parse("2027-04-01T00:00Z") };
  const iso = (e: RemoteEvent) => [
    e.title,
    new Date(e.start).toISOString(),
    new Date(e.end).toISOString(),
    e.allDay,
    e.busy,
  ];
  const expected = [
    ["Call", "2027-01-11T09:00:00.000Z", "2027-01-11T10:00:00.000Z", false, true],
    // Midnight in Rome, whatever the provider writes.
    ["Trip", "2027-01-11T23:00:00.000Z", "2027-01-12T23:00:00.000Z", true, false],
    ["No", "2027-01-13T09:00:00.000Z", "2027-01-13T10:00:00.000Z", false, false],
  ];

  it("asks Google for titles and times only, not for guests, notes or places", async () => {
    let asked = new URLSearchParams();
    vi.stubGlobal("fetch", async (url: string) => {
      asked = new URL(url).searchParams;
      const timed = (day: number) => ({
        start: { dateTime: `2027-01-${day}T10:00:00+01:00` },
        end: { dateTime: `2027-01-${day}T11:00:00+01:00` },
      });
      return Response.json({
        items: [
          { iCalUID: "1", summary: "Call", ...timed(11) },
          {
            iCalUID: "2",
            summary: "Trip",
            start: { date: "2027-01-12" },
            end: { date: "2027-01-13" },
            transparency: "transparent",
          },
          {
            iCalUID: "3",
            summary: "No",
            ...timed(13),
            attendees: [{ self: true, responseStatus: "declined" }],
          },
        ],
      });
    });
    const google = new GoogleCalendarClient(app, creds, async () => {});
    expect((await google.events("a", range, "Europe/Rome")).map(iso)).toEqual(expected);
    expect(asked.get("fields")).not.toMatch(/description|location|email/);
  });

  it("asks Microsoft for the same", async () => {
    let asked = "";
    vi.stubGlobal("fetch", async (url: string) => {
      asked = new URL(url).searchParams.get("$select") ?? "";
      const at = (day: number, hour: string) => ({ dateTime: `2027-01-${day}T${hour}:00.0000000` });
      const timed = (day: number) => ({ start: at(day, "09:00"), end: at(day, "10:00") });
      const more = { isAllDay: false, isCancelled: false, showAs: "busy" };
      return Response.json({
        value: [
          { ...more, iCalUId: "1", subject: "Call", ...timed(11) },
          {
            ...more,
            iCalUId: "2",
            subject: "Trip",
            start: at(12, "00:00"),
            end: at(13, "00:00"),
            isAllDay: true,
            showAs: "free",
          },
          {
            ...more,
            iCalUId: "3",
            subject: "No",
            ...timed(13),
            responseStatus: { response: "declined" },
          },
          { ...more, iCalUId: "4", subject: "Gone", ...timed(14), isCancelled: true },
        ],
      });
    });
    const outlook = new MicrosoftCalendarClient(app, creds, async () => {});
    expect((await outlook.events("a", range, "Europe/Rome")).map(iso)).toEqual(expected);
    expect(asked).not.toMatch(/body|location|attendees|organizer/);
  });

  it("reads titles from iCalendar data", async () => {
    const lines = (...more: string[]) =>
      ["BEGIN:VCALENDAR", "VERSION:2.0", ...more, "END:VCALENDAR"].join("\r\n");
    const item = (uid: string, title: string, ...more: string[]) => [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `SUMMARY:${title}`,
      ...more,
      "END:VEVENT",
    ];
    const found = await eventsFromDocuments(
      [
        lines(...item("1", "Call", "DTSTART:20270111T090000Z", "DTEND:20270111T100000Z")),
        lines(
          ...item("2", "Trip", "DTSTART;VALUE=DATE:20270112", "DTEND;VALUE=DATE:20270113"),
        ).replace("SUMMARY", "TRANSP:TRANSPARENT\r\nSUMMARY"),
      ],
      range,
      "Europe/Rome",
    );
    expect(found.map(iso)).toEqual(expected.slice(0, 2));
  });

  it("says when a calendar is gone, and renews one token for calls made together", async () => {
    let renewals = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (!url.includes("/token")) return new Response("", { status: 404 });
      renewals++;
      return Response.json({ access_token: "b", expires_in: 3600 });
    });
    const google = new GoogleCalendarClient(app, { ...creds, expiresAt: 0 }, async () => {});
    const answers = await Promise.allSettled(
      ["a", "b"].map((id) => google.events(id, range, "UTC")),
    );
    expect(answers.map((a) => a.status)).toEqual(["rejected", "rejected"]);
    expect(renewals).toBe(1);
  });
});

describe.skipIf(!(await databaseAvailable()))("background check of connected accounts", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let id: string;
  let list: RemoteCalendar[];
  let failure: Error | undefined;
  let asked: string[] = [];
  let events: (calendarId: string, past: boolean) => RemoteEvent[] = () => [];
  const calendar = (name: string, more: Partial<RemoteCalendar> = {}): RemoteCalendar => ({
    externalId: name.toLowerCase(),
    name,
    color: null,
    readOnly: false,
    kind: "own",
    ...more,
  });

  beforeAll(async () => {
    h = await createHarness({
      config: {
        google: { clientId: "id", clientSecret: "secret" },
        calendarReview: ["ada@example.com"],
      },
      calendarClientFactory: (): CalendarClient => ({
        listCalendars: async () => {
          if (failure) throw failure;
          return list;
        },
        busy: async (ids) => {
          asked = ids;
          return [];
        },
        events: async (calendarId, range) => events(calendarId, range.end <= Date.now()),
        createEvent: async () => "event",
        deleteEvent: async () => {},
      }),
    });
    host = client(h, await h.login({ subject: "ada", email: "ada@example.com" }));
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.db.query("DELETE FROM calendar_connections");
    await h.db.query("DELETE FROM jobs");
    h.mailer.sent.length = 0;
    failure = undefined;
    events = () => [];
    list = [calendar("Work"), calendar("Bob", { kind: "shared", readOnly: true })];
    id = await connect();
  });

  const connect = async (password = "pw") => {
    const res = await host("POST", "/api/calendars/caldav", {
      serverUrl: "https://dav.example.com/",
      username: "ada",
      password,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.connections[0].id as string;
  };
  /** The check of an hour later, with every recorded time moved back. */
  const later = async (interval = "1 hour") => {
    await h.db.query(
      `UPDATE calendar_connections SET checked_at = checked_at - $1::interval,
              last_synced_at = last_synced_at - $1::interval, failing_since = failing_since - $1::interval`,
      [interval],
    );
    const checked = await h.app.marscal.calendars.checkConnections();
    await h.drain();
    return checked;
  };
  const calendars = async () =>
    (await host("GET", "/api/calendars")).body.connections[0].calendars as {
      id: string;
      name: string;
      checkConflicts: boolean;
      ignored: boolean;
      foundAt: string | null;
      missing: boolean;
    }[];

  it("checks each account once an hour, on one replica only", async () => {
    const both = await Promise.all([
      h.app.marscal.calendars.checkConnections(),
      h.app.marscal.calendars.checkConnections(),
    ]);
    expect(both.sort()).toEqual([0, 1]);
    expect(await h.app.marscal.calendars.checkConnections()).toBe(0);
    expect(await later()).toBe(1);
  });

  it("finds new calendars, and only the person's own block bookings at once", async () => {
    expect((await calendars()).map((c) => [c.name, c.checkConflicts, c.foundAt])).toEqual([
      ["Bob", true, null],
      ["Work", true, null],
    ]);
    list.push(calendar("Side"), calendar("Team", { kind: "shared" }));
    list.push(calendar("Secret", { hidden: true }));
    await later();
    const found = (await calendars()).filter((c) => c.foundAt);
    expect(found.map((c) => [c.name, c.checkConflicts])).toEqual([
      ["Side", true],
      ["Team", false],
    ]);
  });

  it("notices removed calendars, stops asking for them and forgets them after a month", async () => {
    const work = list[0] as RemoteCalendar;
    list = [calendar("Bob", { kind: "shared", readOnly: true, hidden: true })];
    await later();
    expect((await calendars()).map((c) => [c.name, c.missing])).toEqual([
      ["Bob", false],
      ["Work", true],
    ]);
    const { id: user } = (await host("GET", "/api/me")).body;
    await h.app.marscal.calendars.busy([user], { start: 0, end: 1 });
    expect(asked).toEqual(["bob"]);

    // The destination stays until the person chooses another one.
    await h.db.query(
      "UPDATE calendars SET missing_since = now() - interval '31 days' WHERE name = 'Work'",
    );
    await later();
    expect(await calendars()).toHaveLength(2);
    list.push(work);
    await later();
    expect((await calendars()).every((c) => !c.missing)).toBe(true);

    await host("PUT", "/api/calendars/destination", { calendarId: null });
    await h.db.query(
      "UPDATE calendars SET missing_since = now() - interval '31 days' WHERE name = 'Work'",
    );
    list = [calendar("Bob")];
    await later();
    expect((await calendars()).map((c) => c.name)).toEqual(["Bob"]);
  });

  it("does not take an empty answer for an account without calendars", async () => {
    list = [];
    await later();
    expect((await calendars()).some((c) => c.missing)).toBe(false);
  });

  it("writes once when a sign in is refused twice, and again after the next failure", async () => {
    failure = new CalendarAuthError("Token revoked");
    await later();
    expect(h.mailer.sent).toHaveLength(0);
    await later();
    await later();
    expect(h.mailer.sent.map((m) => [m.to, m.subject])).toEqual([
      ["ada@example.com", "Reconnect ada @ dav.example.com: your calendar is not being checked"],
    ]);
    expect(h.mailer.sent[0]?.text).toContain("http://marscal.test/app/calendars");
    failure = undefined;
    await later();
    failure = new CalendarAuthError("Token revoked");
    await later();
    await later();
    expect(h.mailer.sent).toHaveLength(2);
  });

  it("waits a day before writing about a provider that does not answer", async () => {
    failure = new Error("calendar provider timed out");
    await later();
    await later();
    await later("20 hours");
    expect(h.mailer.sent).toHaveLength(0);
    await later("4 hours");
    expect(h.mailer.sent).toHaveLength(1);
  });

  it("does not write about an account the person does not use", async () => {
    for (const c of await calendars())
      await host("PATCH", `/api/calendars/${c.id}`, { checkConflicts: false });
    await host("PUT", "/api/calendars/destination", { calendarId: null });
    failure = new CalendarAuthError("Token revoked");
    await later();
    await later("2 days");
    expect(h.mailer.sent).toHaveLength(0);
  });

  it("reconnects an account in place, with its settings and its destination", async () => {
    const work = (await calendars()).find((c) => c.name === "Work");
    await host("PATCH", `/api/calendars/${work?.id}`, { checkConflicts: false });
    failure = new CalendarAuthError("Token revoked");
    await later();
    failure = undefined;
    expect(await connect("new")).toBe(id);
    const after = (await host("GET", "/api/calendars")).body;
    expect(after.connections).toHaveLength(1);
    expect(after.connections[0].status).toBe("ok");
    expect(after.destinationCalendarId).toBe(work?.id);
    expect((await calendars()).find((c) => c.name === "Work")?.checkConflicts).toBe(false);

    // The same username on another server of that host is another account.
    list = [calendar("Elsewhere")];
    await connect();
    expect((await host("GET", "/api/calendars")).body.connections).toHaveLength(2);
  });

  it("reads calendars for the review, and one that fails does not stop the others", async () => {
    list.push(calendar("Quiet"), calendar("Broken"));
    await later();
    const start = Date.now() + 3_600_000;
    const event = { uid: "1", title: "Call", start, end: start + 1, allDay: false, busy: true };
    events = (calendarId, past) => {
      if (calendarId === "broken") throw new Error("503");
      if (calendarId === "quiet") return past ? [{ ...event, start: 86_400_000 }] : [];
      return [event];
    };
    const mine = await calendars();
    const res = await host("POST", "/api/calendars/readings", {
      calendarIds: mine.map((c) => c.id),
    });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const read = new Map(
      res.body.map((r: { externalId: string }) => [r.externalId, r] as [string, unknown]),
    );
    expect(read.get("work")).toMatchObject({
      readable: true,
      lastEventAt: null,
      events: [{ title: "Call", start: new Date(start).toISOString() }],
    });
    expect(read.get("quiet")).toMatchObject({
      readable: true,
      events: [],
      lastEventAt: "1970-01-02T00:00:00.000Z",
    });
    expect(read.get("broken")).toMatchObject({ readable: false, events: [] });
  });

  it("keeps the review to the people it is on for, in the browser, and to their calendars", async () => {
    const calendarIds = (await calendars()).map((c) => c.id);
    expect((await host("GET", "/api/calendars")).body.review).toBe(true);
    const key = (await host("POST", "/api/api-keys", { name: "script" })).body;
    const script = client(h, key.key ?? key.token);
    expect((await script("GET", "/api/calendars")).status).toBe(200);
    expect((await script("POST", "/api/calendars/readings", { calendarIds })).status).toBe(403);

    const eve = client(h, await h.login({ subject: "eve", email: "eve@example.com" }));
    expect((await eve("GET", "/api/calendars")).body.review).toBe(false);
    expect((await eve("POST", "/api/calendars/readings", { calendarIds })).status).toBe(404);
    expect((await eve("PATCH", "/api/calendars", { calendarIds, use: "ignore" })).status).toBe(404);
    expect((await calendars()).some((c) => c.ignored)).toBe(false);
  });

  it("changes many calendars at once, and an ignored one never blocks", async () => {
    const all = await calendars();
    const calendarIds = all.map((c) => c.id);
    const use = async (value: string) => {
      const res = await host("PATCH", "/api/calendars", { calendarIds, use: value });
      expect(res.status).toBe(200);
      return res.body.connections[0].calendars.map(
        (c: { checkConflicts: boolean; ignored: boolean }) => [c.checkConflicts, c.ignored],
      );
    };
    expect(await use("ignore")).toEqual(all.map(() => [false, true]));
    expect(await use("show")).toEqual(all.map(() => [false, false]));
    expect(await use("block")).toEqual(all.map(() => [true, false]));
    await use("ignore");
    await host("PATCH", `/api/calendars/${calendarIds[0]}`, { checkConflicts: true });
    expect((await calendars()).find((c) => c.id === calendarIds[0])?.ignored).toBe(false);
  });

  it("signs in again to the account being reconnected, and only to one's own", async () => {
    await h.db.query("UPDATE calendar_connections SET provider = 'google', account = 'ada@g.com'");
    const other = client(h, await h.login({ subject: "eve", email: "eve@example.com" }));
    const hint = async (who: typeof host) => {
      const res = await who("GET", `/api/calendars/google/connect?reconnect=${id}`);
      expect(res.status).toBe(302);
      return new URL(String(res.headers.location)).searchParams.get("login_hint");
    };
    expect(await hint(host)).toBe("ada@g.com");
    expect(await hint(other)).toBeNull();
  });
});
