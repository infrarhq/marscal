import assert from "node:assert/strict";
import type { Booking, BookingCreated } from "@marscal/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CalendarClient } from "./calendars/types.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const meet = { kind: "google_meet" };
const custom = { kind: "link", url: "https://calls.example.org/replacement" };

describe.skipIf(!(await databaseAvailable()))("change a confirmed meeting link", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  let pending = false;
  const events = new Map<string, string>();
  const calls: { key: string; existing?: string }[] = [];
  const provider: CalendarClient = {
    listCalendars: async () => [{ externalId: "work", name: "Work", color: null, readOnly: false }],
    busy: async () => [],
    events: async () => [],
    createEvent: async (_calendar, e) => {
      events.set(e.icalUid, e.location);
      return e.icalUid;
    },
    deleteEvent: async (_calendar, id) => {
      events.delete(id);
    },
    createConference: async (_calendar, _event, key, existing) => {
      calls.push({ key, existing });
      const externalId = `room-${key}`;
      const joinUrl = pending ? null : `https://meet.google.com/${key}`;
      events.set(externalId, joinUrl ?? "pending");
      return { externalId, joinUrl };
    },
  };
  beforeAll(async () => {
    h = await createHarness({
      config: { google: { clientId: "test", clientSecret: "test" } },
      calendarClientFactory: () => provider,
    });
    host = client(h, await h.login({ subject: "host", email: "host@example.com" }));
    guest = client(h);
    const connection = await host("POST", "/api/calendars/caldav", {
      serverUrl: "https://calendar.example.com",
      username: "test",
      password: "test",
    });
    expect(connection.status).toBe(201);
    await h.db.query("UPDATE calendar_connections SET provider = 'google'");
  });
  afterAll(() => h?.close());
  beforeEach(() => {
    pending = false;
    calls.length = 0;
  });

  async function book(
    hour: number,
    extra: object = {},
    count = 1,
    minute = "00",
  ): Promise<BookingCreated> {
    const event = await host("POST", "/api/event-types", {
      slug: `intro-${hour}-${minute}`,
      title: "Intro",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      location: { kind: "video" },
      ...extra,
    });
    expect(event.status).toBe(201);
    const result = await guest("POST", "/api/public/bookings", {
      eventTypeId: event.body.id,
      start: `${upcomingMonday()}T${String(hour).padStart(2, "0")}:${minute}:00Z`,
      attendee: {
        name: "Guest",
        email: "guest@example.com",
        timezone: "Europe/Rome",
      },
      recurringCount: count,
    });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    await h.drain();
    h.mailer.sent.length = 0;
    return result.body;
  }
  async function read(uid: string): Promise<Booking> {
    const response = await host("GET", `/api/bookings/${uid}`);
    expect(response.status).toBe(200);
    return response.body;
  }
  const change = (b: Booking, location: object = meet) =>
    host("POST", `/api/bookings/${b.uid}/meeting-link`, { sequence: b.icalSequence, location });
  async function retry() {
    await h.db.query(
      "UPDATE jobs SET run_at = now() WHERE kind = 'booking.change_link' AND done_at IS NULL AND failed_at IS NULL",
    );
    await h.drain();
  }

  it("keeps the original link until Meet is ready and updates one occurrence, its invite and its calendar", async () => {
    const booking = await book(9, { recurrence: { interval: "week", maxCount: 3 } }, 2);
    const { uid, manageToken } = booking;
    assert(booking.series[1]);
    const second = await read(booking.series[1].uid);
    const before = await read(uid);
    expect(before.location.value).toContain("kmeet.example");
    pending = true;
    const attempts = await Promise.all([change(before), change(before)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(calls).toHaveLength(0);
    await h.drain();
    expect(await read(uid)).toMatchObject({ linkChange: "pending", location: before.location });
    expect(events.get(`${uid}@marscal`)).toBe(before.location.value);
    expect(h.mailer.sent).toHaveLength(0);
    const key = calls[0]?.key;
    pending = false;
    await retry();
    expect(calls).toEqual([
      { key, existing: undefined },
      { key, existing: `room-${key}` },
    ]);
    const url = `https://meet.google.com/${key}`;
    const after = await read(uid);
    expect(after).toMatchObject({
      startAt: before.startAt,
      endAt: before.endAt,
      status: "accepted",
      uid,
      location: { kind: "google_meet", value: url },
      icalSequence: before.icalSequence + 1,
      linkChange: null,
    });
    expect(await read(second.uid)).toEqual(second);
    expect((await host("GET", `/api/event-types/${before.eventTypeId}`)).body.location.kind).toBe(
      "video",
    );
    expect(
      (await guest("GET", `/api/public/bookings/${uid}?token=${manageToken}`)).body.location.value,
    ).toBe(url);
    expect(events.has(`${uid}@marscal`)).toBe(false);
    expect(events.get(`room-${key}`)).toBe(url);
    expect(h.mailer.sent).toHaveLength(1);
    const email = h.mailer.sent[0];
    assert(email);
    expect(email.to).toBe("guest@example.com");
    expect(email.subject).toBe("New meeting link for Intro");
    expect(email.text).toContain("The date and time are the same");
    expect(email.html).toContain(url);
    expect(email.text).not.toContain(before.location.value);
    expect(email.ics?.method).toBe("REQUEST");
    const ics = email.ics?.content.replace(/\r\n /g, "");
    expect(ics).toContain(`UID:${uid}@marscal`);
    expect(ics).toContain(`SEQUENCE:${after.icalSequence}`);
    expect(ics).toContain(`LOCATION:${url}`);
    expect(ics).not.toContain("CANCEL");
    expect((await change(before)).status).toBe(409);
    // Replay the committed job as if a worker lost its acknowledgement.
    await h.db.query(
      "UPDATE jobs SET done_at=NULL,run_at=now() WHERE kind='booking.change_link' AND group_key=$1",
      [key],
    );
    await h.drain();
    expect(h.mailer.sent).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it("rotates a native room, then replaces it with a pasted URL without changing the schedule", async () => {
    const { uid } = await book(10, { location: meet });
    const old = await read(uid);
    expect((await change(old)).status).toBe(202);
    await h.drain();
    const next = await read(uid);
    expect(next.location.value).not.toBe(old.location.value);
    expect(events.has(`room-${uid}`)).toBe(false);
    expect((await change(next, custom)).status).toBe(202);
    await h.drain();
    expect(events.get(`${uid}@marscal`)).toBe(custom.url);
    expect([...events.values()]).not.toContain(next.location.value);
    expect((await read(uid)).location.value).toBe(custom.url);
    expect(h.mailer.sent).toHaveLength(2);
    expect((await change(await read(uid), { kind: "video" })).status).toBe(202);
    await h.drain();
    const generated = (await read(uid)).location.value;
    expect(generated).toMatch(/^https:\/\/kmeet\.example\//);
    expect(events.get(`${uid}@marscal`)).toBe(generated);
    expect(h.mailer.sent.at(-1)?.text).toContain(generated);
  });

  it("keeps the old link and discards an unfinished room after the last attempt, allowing a retry", async () => {
    const { uid } = await book(11);
    const before = await read(uid);
    pending = true;
    await change(before);
    await h.db.query(
      "UPDATE jobs SET max_attempts=1 WHERE kind='booking.change_link' AND done_at IS NULL",
    );
    await h.drain();
    expect(await read(uid)).toMatchObject({
      linkChange: "failed",
      location: before.location,
      icalSequence: before.icalSequence,
    });
    expect(events.has(`room-${calls[0]?.key}`)).toBe(false);
    expect(h.mailer.sent).toHaveLength(0);
    expect((await change(before, custom)).status).toBe(202);
    await h.drain();
    expect((await read(uid)).location.value).toBe(custom.url);
    expect(h.mailer.sent).toHaveLength(1);
  });

  it("only lets the organiser change a future confirmed online booking, with a matching calendar or a valid new URL", async () => {
    const { uid } = await book(12);
    const b = await read(uid);
    const other = client(
      h,
      await h.login({ subject: "other", email: "other@example.com", groups: ["marscal-admins"] }),
    );
    const path = `/api/bookings/${uid}/meeting-link`;
    const request = { sequence: b.icalSequence, location: meet };
    expect((await guest("POST", path, request)).status).toBe(401);
    expect((await other("POST", path, request)).status).toBe(403);
    expect((await host("POST", path, { ...request, start: b.startAt })).status).toBe(400);
    expect((await change(b, { ...meet, url: custom.url })).status).toBe(400);
    expect((await change(b, { kind: "microsoft_teams" })).status).toBe(400);
    expect((await change(b, { kind: "link", url: b.location.value })).status).toBe(409);
    for (const url of [
      "http://example.org",
      "https://user@example.com/room",
      "mailto:x@example.com",
    ]) {
      expect((await change(b, { kind: "link", url })).status).toBe(400);
    }
    const unconfirmed = await book(13, { requiresConfirmation: true });
    expect((await change(await read(unconfirmed.uid))).status).toBe(409);
    const offline = await book(14, { location: { kind: "in_person", address: "Office" } });
    expect((await change(await read(offline.uid))).status).toBe(409);
    await h.db.query(
      "UPDATE bookings SET start_at=now()-interval '10 minutes',end_at=now()+interval '20 minutes' WHERE uid=$1",
      [uid],
    );
    expect((await change(b)).status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it("sends the update privately to each active guest and skips a removed guest", async () => {
    const { uid } = await book(15);
    const path = `/api/bookings/${uid}/attendees`;
    for (const name of ["Added", "Removed"]) {
      expect((await host("POST", path, { name, email: `${name}@example.com` })).status).toBe(204);
    }
    const removed = (await read(uid)).attendees.find((a) => a.name === "Removed");
    assert(removed);
    expect((await host("DELETE", `${path}/${removed.id}`)).status).toBe(204);
    await h.drain();
    h.mailer.sent.length = 0;
    expect((await change(await read(uid), custom)).status).toBe(202);
    await h.drain();
    expect(h.mailer.sent.map((m) => m.to.toLowerCase()).sort()).toEqual([
      "added@example.com",
      "guest@example.com",
    ]);
    const added = h.mailer.sent.find((m) => m.to.toLowerCase() === "added@example.com");
    expect(added?.subject).toBe("New meeting link for Intro");
    expect(added?.ics?.content).not.toContain("guest@example.com");
    expect(added?.text).toContain(custom.url);
  });

  it("discards a pending conference if the booking is cancelled before the provider replies", async () => {
    const { uid } = await book(16);
    const before = await read(uid);
    pending = true;
    expect((await change(before)).status).toBe(202);
    await h.drain();
    const room = `room-${calls[0]?.key}`;
    expect(events.get(room)).toBe("pending");
    expect((await host("POST", `/api/bookings/${uid}/cancel`, {})).status).toBe(204);
    pending = false;
    await retry();
    expect(calls).toHaveLength(1);
    expect(events.has(room)).toBe(false);
    expect((await read(uid)).location).toEqual(before.location);
    expect(h.mailer.sent.some((m) => m.subject.includes("New meeting link"))).toBe(false);
  });

  it("skips a delayed update after cancellation", async () => {
    const { uid } = await book(16, {}, 1, "30");
    const b = await read(uid);
    expect((await change(b, custom)).status).toBe(202);
    await h.app.marscal.worker.runOnce();
    expect((await read(uid)).location.value).toBe(custom.url);
    expect((await host("POST", `/api/bookings/${uid}/cancel`, {})).status).toBe(204);
    await h.drain();
    expect(h.mailer.sent.some((m) => m.subject.includes("New meeting link"))).toBe(false);
    expect((await change(b)).status).toBeGreaterThanOrEqual(400);
    expect(events.has(`${uid}@marscal`)).toBe(false);
  });
});
