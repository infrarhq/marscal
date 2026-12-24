import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();
describe.skipIf(!dbUp)("recurring group reservations and session approval", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  let eventId: string;
  const start = (week: number, hour = "09:00") => {
    const d = new Date(`${upcomingMonday()}T${hour}:00.000Z`);
    d.setUTCDate(d.getUTCDate() + week * 7);
    return d.toISOString();
  };
  const reserve = (email: string, week: number, count: number) =>
    guest("POST", "/api/public/bookings", {
      eventTypeId: eventId,
      start: start(week),
      recurringCount: count,
      attendee: { name: email, email, timezone: "UTC" },
    });
  beforeAll(async () => {
    h = await createHarness();
    host = client(h, await h.login({ subject: "host", email: "host@example.com" }));
    guest = client(h);
    const e = await host("POST", "/api/event-types", {
      slug: "class",
      title: "Class",
      durationMinutes: 60,
      minimumNoticeMinutes: 0,
      seatsPerSlot: 3,
      recurrence: { interval: "week", maxCount: 4 },
      requiresConfirmation: true,
    });
    expect(e.status).toBe(201);
    eventId = e.body.id;
  });
  afterAll(() => h?.close());
  it("tracks each guest's series when the reservations share only some sessions", async () => {
    const alice = await reserve("alice@example.com", 0, 3);
    const bob = await reserve("bob@example.com", 1, 3);
    expect(alice.status).toBe(201);
    expect(bob.status).toBe(201);
    expect(alice.body.status).toBe("pending");
    expect(bob.body.status).toBe("pending");
    const aView = await guest(
      "GET",
      `/api/public/bookings/${alice.body.uid}?token=${alice.body.manageToken}`,
    );
    const bView = await guest(
      "GET",
      `/api/public/bookings/${bob.body.uid}?token=${bob.body.manageToken}`,
    );
    expect(
      aView.body.series.map((b: { startAt: string }) => new Date(b.startAt).toISOString()),
    ).toEqual([start(0), start(1), start(2)]);
    expect(
      bView.body.series.map((b: { startAt: string }) => new Date(b.startAt).toISOString()),
    ).toEqual([start(1), start(2), start(3)]);
    const single = await reserve("single@example.com", 1, 1);
    expect(
      (
        await guest(
          "GET",
          `/api/public/bookings/${single.body.uid}?token=${single.body.manageToken}`,
        )
      ).body.series,
    ).toEqual([]);
    await h.drain();
    const pendingEmail = h.mailer.sent.find((m) => m.to === "bob@example.com");
    expect(pendingEmail?.subject.toLowerCase()).not.toContain("confirmed");
    expect((await host("POST", `/api/bookings/${bob.body.uid}/confirm`, {})).status).toBe(204);
    await h.drain();
    expect(
      h.mailer.sent.some(
        (m) => m.to === "bob@example.com" && m.subject.toLowerCase().includes("confirmed"),
      ),
    ).toBe(true);
    expect(
      (
        await guest("POST", `/api/public/bookings/${alice.body.uid}/cancel`, {
          token: alice.body.manageToken,
          series: true,
        })
      ).status,
    ).toBe(204);
    const bobAfter = await guest(
      "GET",
      `/api/public/bookings/${bob.body.uid}?token=${bob.body.manageToken}`,
    );
    expect(bobAfter.body.attendee.cancelled).toBe(false);
    expect(bobAfter.body.series).toHaveLength(3);
    expect(bobAfter.body.series.every((b: { status: string }) => b.status !== "cancelled")).toBe(
      true,
    );
    const singleAfter = await guest(
      "GET",
      `/api/public/bookings/${single.body.uid}?token=${single.body.manageToken}`,
    );
    expect(singleAfter.body.attendee.cancelled).toBe(false);
  });
  it("rolls back the whole reservation if any later session is full", async () => {
    for (const email of ["c1@example.com", "c2@example.com"])
      expect((await reserve(email, 3, 1)).status).toBe(201);
    const before = await h.db.query("SELECT count(*)::int AS n FROM booking_attendees");
    const failed = await reserve("atomic@example.com", 2, 3);
    expect(failed.status).toBe(409);
    expect((await h.db.query("SELECT count(*)::int AS n FROM booking_attendees")).rows[0]?.n).toBe(
      before.rows[0]?.n,
    );
  });
  it("reschedules a whole series atomically and preserves it after an individual move", async () => {
    const e = await host("POST", "/api/event-types", {
      slug: "move-series",
      title: "Move series",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      recurrence: { interval: "week", maxCount: 4 },
    });
    expect(e.status).toBe(201);
    const original = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: start(0, "11:00"),
      recurringCount: 3,
      attendee: { name: "Mover", email: "mover@example.com", timezone: "UTC" },
    });
    expect(original.status).toBe(201);
    const blocker = await host("POST", "/api/event-types", {
      slug: "blocker",
      title: "Blocker",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
    });
    expect(
      (
        await guest("POST", "/api/public/bookings", {
          eventTypeId: blocker.body.id,
          start: start(1, "13:00"),
          attendee: { name: "Blocker", email: "block@example.com", timezone: "UTC" },
        })
      ).status,
    ).toBe(201);
    const move = (hour: string) =>
      guest("POST", "/api/public/bookings", {
        eventTypeId: e.body.id,
        start: start(0, hour),
        rescheduleUid: original.body.uid,
        manageToken: original.body.manageToken,
        rescheduleSeries: true,
      });
    const before = (await h.db.query("SELECT count(*)::int AS n FROM bookings")).rows[0]?.n;
    expect((await move("13:00")).status).toBe(409);
    expect((await h.db.query("SELECT count(*)::int AS n FROM bookings")).rows[0]?.n).toBe(before);
    expect(
      (
        await guest(
          "GET",
          `/api/public/bookings/${original.body.uid}?token=${original.body.manageToken}`,
        )
      ).body.series.every((b: { status: string }) => b.status === "accepted"),
    ).toBe(true);
    const moved = await move("12:00");
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    expect(moved.body.series).toHaveLength(3);
    expect(
      moved.body.series.every((b: { startAt: string }) => new Date(b.startAt).getUTCHours() === 12),
    ).toBe(true);
    const single = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: start(0, "14:00"),
      rescheduleUid: moved.body.uid,
      manageToken: moved.body.manageToken,
    });
    expect(single.status).toBe(201);
    const view = await guest(
      "GET",
      `/api/public/bookings/${single.body.uid}?token=${single.body.manageToken}`,
    );
    expect(view.body.series).toHaveLength(3);
    expect(view.body.series.every((b: { status: string }) => b.status === "accepted")).toBe(true);
  });
  it("keeps monthly cadence and local meeting time across daylight-saving changes", async () => {
    const schedule = (await host("GET", "/api/schedules")).body[0];
    expect(
      (
        await host("PUT", `/api/schedules/${schedule.id}`, {
          name: "Every day",
          timezone: "Europe/Rome",
          rules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            startMinute: 540,
            endMinute: 1020,
          })),
          overrides: [],
          isDefault: true,
        })
      ).status,
    ).toBe(200);
    const year = new Date().getUTCFullYear() + 1;
    const e = await host("POST", "/api/event-types", {
      slug: "monthly-move",
      title: "Monthly",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      bookingWindowDays: 730,
      recurrence: { interval: "month", maxCount: 4 },
    });
    const original = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: `${year}-02-15T14:00:00Z`,
      recurringCount: 3,
      attendee: { name: "Monthly", email: "monthly@example.com", timezone: "Europe/Rome" },
    });
    expect(original.status).toBe(201);
    const moved = await guest("POST", "/api/public/bookings", {
      eventTypeId: e.body.id,
      start: `${year}-03-16T14:00:00Z`,
      rescheduleUid: original.body.uid,
      manageToken: original.body.manageToken,
      rescheduleSeries: true,
    });
    expect(moved.status).toBe(201);
    expect(
      moved.body.series.map((b: { startAt: string }) => new Date(b.startAt).toISOString()),
    ).toEqual([
      `${year}-03-16T14:00:00.000Z`,
      `${year}-04-16T13:00:00.000Z`,
      `${year}-05-16T13:00:00.000Z`,
    ]);
  });
});
