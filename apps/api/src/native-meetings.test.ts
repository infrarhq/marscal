import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GoogleCalendarClient, MicrosoftCalendarClient } from "./calendars/oauth-clients.js";
import type { CalendarClient, CalendarEvent } from "./calendars/types.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const event: CalendarEvent = {
  icalUid: "test@marscal",
  ics: "",
  title: "Demo",
  description: "Demo details",
  location: "",
  start: new Date("2027-01-11T09:00:00Z"),
  end: new Date("2027-01-11T10:00:00Z"),
};
const credentials = () => ({
  accessToken: "test",
  refreshToken: "refresh",
  expiresAt: Date.now() + 3600000,
});
describe("native video provider adapters", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("requests Google conference data and polls the same event when generation is pending", async () => {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      return Response.json(
        calls.length === 1
          ? {
              id: "conference-id",
              conferenceData: { createRequest: { status: { statusCode: "pending" } } },
            }
          : { id: "conference-id", hangoutLink: "https://meet.google.com/abc-defg-hij" },
      );
    });
    const provider = new GoogleCalendarClient(
      { clientId: "test", clientSecret: "secret" },
      credentials(),
      async () => {},
    );
    expect(await provider.createConference("primary", event, "booking-1")).toEqual({
      externalId: "conference-id",
      joinUrl: null,
    });
    expect(await provider.createConference("primary", event, "booking-1", "conference-id")).toEqual(
      { externalId: "conference-id", joinUrl: "https://meet.google.com/abc-defg-hij" },
    );
    expect(calls[0]?.url).toContain("conferenceDataVersion=1");
    expect(calls[0]?.body).toMatchObject({
      conferenceData: { createRequest: { conferenceSolutionKey: { type: "hangoutsMeet" } } },
    });
    expect(calls[1]?.url.endsWith("/events/conference-id")).toBe(true);
    expect(calls[1]?.body).toBeNull();
  });
  it("recovers an already-created Google event after a lost response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: "duplicate" }, { status: 409 }))
      .mockResolvedValueOnce(
        Response.json({
          id: "existing",
          conferenceData: {
            entryPoints: [{ entryPointType: "video", uri: "https://meet.google.com/existing" }],
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new GoogleCalendarClient(
      { clientId: "test", clientSecret: "secret" },
      credentials(),
      async () => {},
    );
    expect((await provider.createConference("primary", event, "booking-1")).joinUrl).toBe(
      "https://meet.google.com/existing",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("creates a Teams meeting using a stable provider transaction ID", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      Response.json({
        id: "teams-event",
        onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/test" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new MicrosoftCalendarClient(
      { clientId: "test", clientSecret: "secret", tenant: "common" },
      credentials(),
      async () => {},
    );
    expect((await provider.createConference("work", event, "booking-1")).joinUrl).toContain(
      "teams.microsoft.com",
    );
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body);
    expect(body).toMatchObject({
      transactionId: "booking-1",
      isOnlineMeeting: true,
      onlineMeetingProvider: "teamsForBusiness",
    });
    await provider.createConference("work", event, "booking-1", "teams-event");
    expect(fetchMock.mock.calls[1]?.[0]).toContain("/me/events/teams-event");
  });
});

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("conference creation through the booking outbox", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  let creates = 0;
  let mirrors = 0;
  let pending = false;
  const polled: (string | undefined)[] = [];
  const deleted: string[] = [];
  const provider: CalendarClient = {
    listCalendars: async () => [
      { externalId: "primary", name: "Work", color: null, readOnly: false },
    ],
    busy: async () => [],
    events: async () => [],
    createEvent: async () => {
      mirrors++;
      return "mirror";
    },
    deleteEvent: async (_calendar, id) => {
      deleted.push(id);
    },
    createConference: async (_calendar, _event, key, existingId) => {
      creates++;
      polled.push(existingId);
      return {
        externalId: `native-${key}`,
        joinUrl: pending ? null : "https://meet.google.com/test-room",
      };
    },
  };
  beforeAll(async () => {
    h = await createHarness({
      config: { google: { clientId: "test", clientSecret: "secret" } },
      calendarClientFactory: () => provider,
    });
    host = client(h, await h.login({ subject: "host", email: "host@example.com" }));
    guest = client(h);
    await host("POST", "/api/calendars/caldav", {
      serverUrl: "https://calendar.example.com",
      username: "test",
      password: "test",
    });
    const overview = (await host("GET", "/api/calendars")).body;
    const calendarId = overview.connections[0].calendars[0].id;
    await host("PUT", "/api/calendars/destination", { calendarId });
    await h.db.query("UPDATE calendar_connections SET provider = 'google'");
  });
  afterAll(() => h?.close());
  it("creates the meeting after approval, sends the real link and retains it when a guest joins", async () => {
    const e = await host("POST", "/api/event-types", {
      slug: "native",
      title: "Native demo",
      durationMinutes: 60,
      minimumNoticeMinutes: 0,
      location: { kind: "google_meet" },
      requiresConfirmation: true,
      seatsPerSlot: 3,
    });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    const reserve = (email: string) =>
      guest("POST", "/api/public/bookings", {
        eventTypeId: e.body.id,
        start: `${upcomingMonday()}T09:00:00.000Z`,
        attendee: { name: "Guest", email, timezone: "UTC" },
      });
    const b = await reserve("one@example.com");
    expect(b.status).toBe(201);
    await h.drain();
    expect(creates).toBe(0);
    expect((await host("POST", `/api/bookings/${b.body.uid}/confirm`, {})).status).toBe(204);
    await h.drain();
    expect(creates).toBe(1);
    const managed = await guest(
      "GET",
      `/api/public/bookings/${b.body.uid}?token=${b.body.manageToken}`,
    );
    expect(managed.body.location.value).toBe("https://meet.google.com/test-room");
    expect(
      h.mailer.sent.some(
        (m) => m.to === "one@example.com" && m.html.includes("https://meet.google.com/test-room"),
      ),
    ).toBe(true);
    expect((await reserve("two@example.com")).body.status).toBe("accepted");
    await h.drain();
    expect(creates).toBe(1);
    expect(mirrors).toBe(0);
    expect(deleted).toEqual([]);
    expect((await host("POST", `/api/bookings/${b.body.uid}/cancel`, {})).status).toBe(204);
    await h.drain();
    expect(deleted).toHaveLength(1);
  });
  it("confirms without the link when the provider takes too long and sends it later", async () => {
    const e = await host("POST", "/api/event-types", {
      slug: "late-room",
      title: "Late room",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      location: { kind: "google_meet" },
    });
    pending = true;
    const b = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: `${upcomingMonday()}T11:00:00Z`,
      attendee: { name: "Late", email: "late@example.com", timezone: "UTC" },
    });
    expect(b.status).toBe(201);
    const toGuest = () => h.mailer.sent.filter((m) => m.to === "late@example.com");
    const runDue = async (kind: string) => {
      await h.db.query(
        "UPDATE jobs SET run_at = now() WHERE kind = $1 AND done_at IS NULL AND failed_at IS NULL",
        [kind],
      );
      await h.drain();
    };
    await h.drain();
    for (let i = 0; i < 2; i++) await runDue("booking.event");
    expect(toGuest()).toHaveLength(0);
    await runDue("booking.event");
    expect(toGuest()).toHaveLength(1);
    expect(toGuest()[0]?.html).toContain("The meeting link follows in another email.");
    expect(
      h.mailer.sent.some((m) =>
        m.html.includes("Google Meet has not created the meeting link yet"),
      ),
    ).toBe(true);

    await runDue("booking.late_link");
    expect(toGuest()).toHaveLength(1);
    pending = false;
    await runDue("booking.late_link");
    expect(toGuest()).toHaveLength(2);
    expect(toGuest()[1]?.html).toContain("https://meet.google.com/test-room");
    await runDue("booking.late_link");
    expect(toGuest()).toHaveLength(2);
    // The organiser's calendar holds one event for the booking, the one with the room.
    const refs = await h.db.query(
      "SELECT r.is_conference FROM booking_references r JOIN bookings b ON b.id = r.booking_id WHERE b.uid = $1",
      [b.body.uid],
    );
    expect(refs.rows).toEqual([{ is_conference: true }]);
  });
  it("persists a pending conference reference and retries it before sending confirmations", async () => {
    const e = await host("POST", "/api/event-types", {
      slug: "pending-room",
      title: "Pending room",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      location: { kind: "google_meet" },
    });
    pending = true;
    const b = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: `${upcomingMonday()}T10:00:00Z`,
      attendee: { name: "Pending", email: "pending@example.com", timezone: "UTC" },
    });
    expect(b.status).toBe(201);
    await h.drain();
    const reference = await h.db.query(
      "SELECT r.external_id FROM booking_references r JOIN bookings b ON b.id = r.booking_id WHERE b.uid = $1 AND r.is_conference",
      [b.body.uid],
    );
    expect(reference.rows).toHaveLength(1);
    expect(h.mailer.sent.some((m) => m.to === "pending@example.com")).toBe(false);
    // A destination change must not orphan the provider event while its link is pending.
    await host("PUT", "/api/calendars/destination", { calendarId: null });
    pending = false;
    await h.db.query(
      "UPDATE jobs SET run_at = now() WHERE kind = 'booking.event' AND done_at IS NULL AND failed_at IS NULL",
    );
    await h.drain();
    expect(polled.at(-1)).toBe(reference.rows[0].external_id);
    expect(
      h.mailer.sent.some(
        (m) =>
          m.to === "pending@example.com" && m.html.includes("https://meet.google.com/test-room"),
      ),
    ).toBe(true);
  });
  it("rejects native meetings when a matching destination calendar is missing", async () => {
    await host("PUT", "/api/calendars/destination", { calendarId: null });
    expect(
      (
        await host("POST", "/api/event-types", {
          slug: "missing",
          title: "Missing",
          durationMinutes: 30,
          location: { kind: "google_meet" },
        })
      ).body.error,
    ).toBe("meeting_calendar_required");
  });
});
