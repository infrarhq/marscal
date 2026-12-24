import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleCalendarClient, MicrosoftCalendarClient } from "./calendars/oauth-clients.js";
import {
  CalendarAuthError,
  type CalendarClient,
  type OAuthCredentials,
  type RemoteCalendar,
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

describe.skipIf(!(await databaseAvailable()))("background check of connected accounts", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let id: string;
  let list: RemoteCalendar[];
  let failure: Error | undefined;
  let asked: string[] = [];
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
      config: { google: { clientId: "id", clientSecret: "secret" } },
      calendarClientFactory: (): CalendarClient => ({
        listCalendars: async () => {
          if (failure) throw failure;
          return list;
        },
        busy: async (ids) => {
          asked = ids;
          return [];
        },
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
