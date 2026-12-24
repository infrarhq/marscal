import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { google, microsoft } from "./calendars/oauth-clients.js";
import type { CalendarClient, CalendarEvent } from "./calendars/types.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();

/** In-memory calendar provider: one calendar with configurable busy time. */
class FakeCalendar implements CalendarClient {
  static busyTimes: { start: number; end: number }[] = [];
  static events = new Map<string, CalendarEvent>();
  static nextId = 1;
  async listCalendars() {
    return [{ externalId: "cal-1", name: "Work", color: "#d42c50", readOnly: false }];
  }
  async busy() {
    return FakeCalendar.busyTimes;
  }
  async events() {
    return [];
  }
  async createEvent(_cal: string, e: CalendarEvent) {
    const id = `evt-${FakeCalendar.nextId++}`;
    FakeCalendar.events.set(id, e);
    return id;
  }
  async deleteEvent(_cal: string, id: string) {
    FakeCalendar.events.delete(id);
  }
}

it("asks which account to connect, so a second one can be added", () => {
  const app = { clientId: "id", clientSecret: "secret", tenant: "common" };
  const prompt = (url: string) => new URL(url).searchParams.get("prompt")?.split(" ");
  const back = "https://marscal.test/callback";
  expect(prompt(microsoft.authorizeUrl(app, back, "s"))).toContain("select_account");
  // Google returns a refresh token for a known account only after a new consent.
  expect(prompt(google.authorizeUrl(app, back, "s"))).toEqual(["consent", "select_account"]);
});

describe.skipIf(!dbUp)("marscal features", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let admin: ReturnType<typeof client>;
  let anon: ReturnType<typeof client>;
  let _hostId: string;
  const monday = upcomingMonday();
  const at = (time: string, date = monday) => `${date}T${time}:00.000Z`;
  const plusDays = (n: number) =>
    new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  const slotsFor = async (eventTypeId: string, opts: { date?: string; duration?: number } = {}) => {
    const date = opts.date ?? monday;
    const q = new URLSearchParams({
      eventTypeId,
      start: `${date}T00:00:00.000Z`,
      end: `${date}T23:59:59.000Z`,
    });
    if (opts.duration) q.set("durationMinutes", String(opts.duration));
    const res = await anon("GET", `/api/public/slots?${q}`);
    expect(res.status).toBe(200);
    return res.body.slots as { start: string; seatsLeft?: number }[];
  };
  const times = (slots: { start: string }[]) => slots.map((s) => s.start.slice(11, 16));
  const guest = (email = "guest@example.com", name = "Guest") => ({
    name,
    email,
    timezone: "Europe/Rome",
  });
  const newEvent = async (body: Record<string, unknown>) => {
    const res = await host("POST", "/api/event-types", {
      durationMinutes: 60,
      minimumNoticeMinutes: 0,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; bookingPath: string };
  };

  beforeAll(async () => {
    FakeCalendar.busyTimes = [];
    h = await createHarness({
      config: { allowPrivateWebhooks: true },
      calendarClientFactory: () => new FakeCalendar(),
    });
    admin = client(
      h,
      await h.login({
        subject: "1",
        email: "root@example.com",
        name: "Root",
        groups: ["marscal-admins"],
      }),
    );
    host = client(
      h,
      await h.login({ subject: "2", email: "ada@example.com", name: "Ada Lovelace" }),
    );
    anon = client(h);
    _hostId = (await host("GET", "/api/me")).body.id;
  });
  afterAll(() => h?.close());

  describe("emails and invites", () => {
    it("sends the guest an invite with a working manage link, and the host a notice", async () => {
      const e = await newEvent({ slug: "email-test", title: "Email test" });
      const res = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00"),
        attendee: guest("eve@example.com", "Eve"),
      });
      expect(res.status).toBe(201);
      h.mailer.sent.length = 0;
      await h.drain();
      const toGuest = h.mailer.sent.find((m) => m.to === "eve@example.com");
      const toHost = h.mailer.sent.find((m) => m.to === "ada@example.com");
      expect(toGuest?.subject).toBe("Booked: Email test");
      expect(toGuest?.ics?.method).toBe("REQUEST");
      expect(toGuest?.ics?.content).toContain("METHOD:REQUEST");
      expect(toGuest?.ics?.content).toMatch(/UID:.+@marscal/);
      expect(toHost?.subject).toBe("New booking: Email test");
      // The emailed link carries a derived token that the public API accepts.
      const link = toGuest?.text.match(/http:\/\/marscal\.test\/booking\/(\S+)\?token=(\S+)/);
      expect(link).toBeTruthy();
      expect(
        (await anon("GET", `/api/public/bookings/${link?.[1]}?token=${link?.[2]}`)).status,
      ).toBe(200);

      h.mailer.sent.length = 0;
      await anon("POST", `/api/public/bookings/${res.body.uid}/cancel`, {
        token: res.body.manageToken,
        reason: "Conflict",
      });
      await h.drain();
      const cancel = h.mailer.sent.find((m) => m.to === "ada@example.com");
      expect(cancel?.subject).toBe("Cancelled: Email test");
      expect(cancel?.ics?.content).toContain("METHOD:CANCEL");
      expect(cancel?.text).toContain("Conflict");
    });

    it("keeps the same iCalendar UID with a higher SEQUENCE on reschedule", async () => {
      const e = await newEvent({ slug: "resched-ics", title: "Moves" });
      const b = (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("10:00", plusDays(1)),
          attendee: guest("mo@example.com"),
        })
      ).body;
      await h.drain();
      const uid1 = h.mailer.sent
        .findLast((m) => m.to === "mo@example.com")
        ?.ics?.content.match(/UID:(\S+)/)?.[1];
      const moved = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("11:00", plusDays(1)),
        rescheduleUid: b.uid,
        manageToken: b.manageToken,
      });
      expect(moved.status).toBe(201);
      await h.drain();
      const invite = h.mailer.sent.findLast((m) => m.to === "mo@example.com");
      expect(invite?.subject).toBe("Rescheduled: Moves");
      expect(invite?.ics?.content.match(/UID:(\S+)/)?.[1]).toBe(uid1);
      expect(Number(invite?.ics?.content.match(/SEQUENCE:(\d+)/)?.[1])).toBeGreaterThan(0);
    });

    it("emails the guest a link to pick a new time when the host asks", async () => {
      const e = await newEvent({ slug: "host-resched", title: "Ask to move" });
      const b = (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("13:00", plusDays(1)),
          attendee: guest("ask@example.com"),
        })
      ).body;
      expect(
        (await host("POST", `/api/bookings/${b.uid}/request-reschedule`, { reason: "Sick" }))
          .status,
      ).toBe(204);
      await h.drain();
      const m = h.mailer.sent.findLast((x) => x.to === "ask@example.com");
      expect(m?.subject).toBe("Please pick a new time: Ask to move");
      expect(m?.text).toContain(`http://marscal.test${e.bookingPath}`);
    });
  });

  describe("booking form and options", () => {
    it("validates custom questions and stores the answers", async () => {
      const e = await newEvent({
        slug: "questions",
        title: "Questions",
        questions: [
          { id: "company", type: "text", label: "Company", required: true },
          {
            id: "size",
            type: "select",
            label: "Team size",
            required: false,
            options: ["1-10", "11-50"],
          },
        ],
      });
      const bad = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", plusDays(2)),
        attendee: guest(),
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toContain("Company");
      const wrongOption = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", plusDays(2)),
        attendee: guest(),
        responses: { company: "Infrar", size: "500" },
      });
      expect(wrongOption.status).toBe(400);
      const ok = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", plusDays(2)),
        attendee: guest(),
        responses: { company: "Infrar", size: "1-10", junk: "dropped" },
      });
      expect(ok.status).toBe(201);
      const booking = (await host("GET", `/api/bookings/${ok.body.uid}`)).body;
      expect(booking.attendees[0].responses).toEqual({ company: "Infrar", size: "1-10" });
      await h.drain();
      expect(h.mailer.sent.findLast((m) => m.to === "ada@example.com")?.text).toContain(
        "Company: Infrar",
      );
    });

    it("offers extra durations and rejects lengths not on the list", async () => {
      const e = await newEvent({
        slug: "durations",
        title: "Durations",
        durationMinutes: 30,
        durationOptions: [60],
        slotIntervalMinutes: 30,
      });
      const thirty = times(await slotsFor(e.id, { date: plusDays(3) }));
      const sixty = times(await slotsFor(e.id, { date: plusDays(3), duration: 60 }));
      expect(thirty.at(-1)).toBe("16:30");
      expect(sixty.at(-1)).toBe("16:00");
      expect(
        (
          await anon(
            "GET",
            `/api/public/slots?eventTypeId=${e.id}&start=${at("00:00")}&end=${at("23:00")}&durationMinutes=45`,
          )
        ).status,
      ).toBe(400);
      const b = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("10:00", plusDays(3)),
        durationMinutes: 60,
        attendee: guest(),
      });
      expect(b.status).toBe(201);
      const booking = (await host("GET", `/api/bookings/${b.body.uid}`)).body;
      expect(booking.endAt.slice(11, 16)).toBe("11:00");
    });

    it("collects the phone number for phone-call events", async () => {
      const e = await newEvent({ slug: "phone", title: "Phone call", location: { kind: "phone" } });
      expect(
        (
          await anon("POST", "/api/public/bookings", {
            eventTypeId: e.id,
            start: at("11:00", plusDays(2)),
            attendee: guest(),
          })
        ).status,
      ).toBe(400);
      const ok = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("11:00", plusDays(2)),
        attendee: guest(),
        responses: { phone: "+39 333 1234567" },
      });
      expect(ok.status).toBe(201);
      expect((await host("GET", `/api/bookings/${ok.body.uid}`)).body.location).toEqual({
        kind: "phone",
        value: "+39 333 1234567",
      });
    });

    it("caps bookings per day", async () => {
      const e = await newEvent({ slug: "capped", title: "Capped", maxBookingsPerDay: 1 });
      expect(await slotsFor(e.id, { date: plusDays(4) })).not.toHaveLength(0);
      await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", plusDays(4)),
        attendee: guest(),
      });
      expect(await slotsFor(e.id, { date: plusDays(4) })).toHaveLength(0);
      expect(await slotsFor(e.id, { date: plusDays(7) })).not.toHaveLength(0);
    });

    it("blocks online changes inside the cancellation notice", async () => {
      const e = await newEvent({
        slug: "strict",
        title: "Strict",
        minimumCancelNoticeMinutes: 60 * 24 * 20,
      });
      const b = (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("15:00", plusDays(2)),
          attendee: guest(),
        })
      ).body;
      const view = await anon("GET", `/api/public/bookings/${b.uid}?token=${b.manageToken}`);
      expect(view.body.canChange).toBe(false);
      expect(
        (await anon("POST", `/api/public/bookings/${b.uid}/cancel`, { token: b.manageToken }))
          .status,
      ).toBe(403);
      // Hosts can still cancel.
      expect((await host("POST", `/api/bookings/${b.uid}/cancel`, {})).status).toBe(204);
    });
  });

  describe("group events with seats", () => {
    it("fills one booking until the seats run out", async () => {
      const e = await newEvent({
        slug: "workshop",
        title: "Workshop",
        seatsPerSlot: 2,
        seatsShowAttendees: true,
      });
      const date = plusDays(8);
      expect((await slotsFor(e.id, { date }))[0]?.seatsLeft).toBe(2);
      const a = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", date),
        attendee: guest("s1@example.com", "Seat One"),
      });
      expect(
        (await slotsFor(e.id, { date })).find((s) => s.start.includes("T09:00"))?.seatsLeft,
      ).toBe(1);
      expect(
        (
          await anon("POST", "/api/public/bookings", {
            eventTypeId: e.id,
            start: at("09:00", date),
            attendee: guest("s1@example.com"),
          })
        ).status,
      ).toBe(409);
      const b = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("09:00", date),
        attendee: guest("s2@example.com", "Seat Two"),
      });
      expect(b.body.uid).toBe(a.body.uid);
      expect(times(await slotsFor(e.id, { date }))).not.toContain("09:00");
      expect(
        (await anon("GET", `/api/public/bookings/${a.body.uid}?token=${a.body.manageToken}`)).body
          .otherAttendees,
      ).toEqual([{ name: "Seat Two" }]);

      // One seat cancels: the booking stays, the seat reopens.
      expect(
        (
          await anon("POST", `/api/public/bookings/${b.body.uid}/cancel`, {
            token: b.body.manageToken,
          })
        ).status,
      ).toBe(204);
      expect((await host("GET", `/api/bookings/${a.body.uid}`)).body.status).toBe("accepted");
      expect(
        (await slotsFor(e.id, { date })).find((s) => s.start.includes("T09:00"))?.seatsLeft,
      ).toBe(1);
      expect(h.events.at(-1)).toMatchObject({ type: "seat_cancelled" });
    });
  });

  describe("recurring events", () => {
    it("books a weekly series and cancels the rest of it", async () => {
      const e = await newEvent({
        slug: "weekly",
        title: "Weekly",
        recurrence: { interval: "week", maxCount: 4 },
      });
      const res = await anon("POST", "/api/public/bookings", {
        eventTypeId: e.id,
        start: at("16:00", plusDays(14)),
        attendee: guest("r@example.com"),
        recurringCount: 3,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.series.map((s: { startAt: string }) => s.startAt.slice(0, 10))).toEqual([
        plusDays(14),
        plusDays(21),
        plusDays(28),
      ]);
      expect(
        (
          await anon("POST", "/api/public/bookings", {
            eventTypeId: e.id,
            start: at("15:00", plusDays(14)),
            attendee: guest(),
            recurringCount: 5,
          })
        ).status,
      ).toBe(400);
      const view = await anon(
        "GET",
        `/api/public/bookings/${res.body.uid}?token=${res.body.manageToken}`,
      );
      expect(view.body.series).toHaveLength(3);
      await anon("POST", `/api/public/bookings/${res.body.uid}/cancel`, {
        token: res.body.manageToken,
        series: true,
      });
      const statuses = await h.db.query(
        "SELECT status FROM bookings WHERE recurrence_id = (SELECT recurrence_id FROM bookings WHERE uid = $1)",
        [res.body.uid],
      );
      expect(statuses.rows.map((r) => r.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
    });
  });

  describe("out of office", () => {
    it("blocks slots and points guests to a colleague", async () => {
      const bob = client(h, await h.login({ subject: "3", email: "bob@example.com", name: "Bob" }));
      const bobId = (await bob("GET", "/api/me")).body.id;
      const e = await newEvent({ slug: "ooo", title: "OOO" });
      const date = plusDays(9);
      expect(await slotsFor(e.id, { date })).not.toHaveLength(0);
      const ooo = await host("POST", "/api/out-of-office", {
        start: `${date}T00:00:00Z`,
        end: `${date}T23:59:00Z`,
        reason: "Holiday",
        redirectUserId: bobId,
      });
      expect(ooo.status).toBe(201);
      expect(await slotsFor(e.id, { date })).toHaveLength(0);
      const now = new Date();
      await host("POST", "/api/out-of-office", {
        start: new Date(now.getTime() - 3600_000).toISOString(),
        end: new Date(now.getTime() + 3600_000).toISOString(),
        reason: "Private medical appointment",
        redirectUserId: bobId,
      });
      const page = await anon("GET", "/api/public/users/ada");
      expect(page.body.outOfOffice.redirect).toEqual({ name: "Bob", path: "/bob" });
      expect(page.body.outOfOffice.reason).toBe("");
    });
  });

  describe("calendars", () => {
    it("connects a calendar, checks its busy time and writes bookings into it", async () => {
      const conn = await host("POST", "/api/calendars/caldav", {
        serverUrl: "https://dav.example.com/",
        username: "ada",
        password: "secret",
      });
      expect(conn.status, JSON.stringify(conn.body)).toBe(201);
      expect(conn.body.connections[0].calendars[0].name).toBe("Work");
      expect(conn.body.destinationCalendarId).toBe(conn.body.connections[0].calendars[0].id);
      // Credentials are sealed, never stored in clear text.
      const raw = await h.db.query("SELECT credentials FROM calendar_connections");
      expect(raw.rows[0].credentials.toString()).not.toContain("secret");

      const e = await newEvent({ slug: "cal", title: "Calendar" });
      const date = plusDays(10);
      FakeCalendar.busyTimes = [
        { start: Date.parse(at("09:00", date)), end: Date.parse(at("10:30", date)) },
      ];
      expect(times(await slotsFor(e.id, { date }))).toEqual([
        "11:00",
        "12:00",
        "13:00",
        "14:00",
        "15:00",
        "16:00",
      ]);
      FakeCalendar.busyTimes = [];

      const b = (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("11:00", date),
          attendee: guest("cal@example.com"),
        })
      ).body;
      await h.drain();
      const failed = await h.db.query(
        "SELECT kind, last_error FROM jobs WHERE last_error IS NOT NULL",
      );
      expect(failed.rows).toEqual([]);
      expect(
        [...FakeCalendar.events.values()].some((x) => x.start.toISOString() === at("11:00", date)),
      ).toBe(true);
      // Hosts with a destination calendar get no duplicate invite.
      expect(h.mailer.sent.findLast((m) => m.to === "ada@example.com")?.ics).toBeUndefined();
      await anon("POST", `/api/public/bookings/${b.uid}/cancel`, { token: b.manageToken });
      await h.drain();
      expect(
        [...FakeCalendar.events.values()].some((x) => x.start.toISOString() === at("11:00", date)),
      ).toBe(false);
    });
  });

  describe("webhooks", () => {
    it("delivers signed payloads and logs deliveries", async () => {
      const received: { headers: IncomingMessage["headers"]; body: string }[] = [];
      const server = createServer((req, res) => {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          received.push({ headers: req.headers, body });
          res.end("ok");
        });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
      try {
        const hook = await host("POST", "/api/webhooks", { url, events: ["booking.created"] });
        expect(hook.status).toBe(201);
        const e = await newEvent({ slug: "hooked", title: "Hooked" });
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("09:00", plusDays(11)),
          attendee: guest("wh@example.com"),
        });
        await h.drain();
        const got = received.find((r) => r.headers["x-marscal-event"] === "booking.created");
        expect(got).toBeTruthy();
        const expected = createHmac("sha256", hook.body.secret)
          .update(got?.body ?? "")
          .digest("hex");
        expect(got?.headers["x-marscal-signature"]).toBe(`sha256=${expected}`);
        expect(JSON.parse(got?.body ?? "{}").data.attendees[0].email).toBe("wh@example.com");
        const log = await host("GET", `/api/webhooks/${hook.body.id}/deliveries`);
        expect(log.body[0]).toMatchObject({ success: true, statusCode: 200 });
      } finally {
        server.close();
      }
    });

    it("rejects private webhook targets unless explicitly allowed", async () => {
      const h2 = await createHarness();
      try {
        const u = client(h2, await h2.login({ subject: "x", email: "x@example.com" }));
        expect(
          (
            await u("POST", "/api/webhooks", {
              url: "http://169.254.169.254/latest",
              events: ["booking.created"],
            })
          ).status,
        ).toBe(400);
      } finally {
        await h2.close();
      }
    });
  });

  describe("workflows", () => {
    it("sends confirmations right away and schedules reminders before the start", async () => {
      const e = await newEvent({ slug: "reminded", title: "Reminded" });
      const wf = await host("POST", "/api/workflows", {
        name: "Reminder",
        trigger: "before_start",
        offsetMinutes: 60,
        action: "email_attendees",
        subject: "Tomorrow: {event_title}",
        body: "Hi {attendee_name}, see you at {start_time}. {manage_url}",
        eventTypeIds: [e.id],
      });
      expect(wf.status).toBe(201);
      await host("POST", "/api/workflows", {
        name: "Thanks",
        trigger: "booked",
        action: "email_address",
        emailTo: "sales@example.com",
        subject: "New lead {attendee_name}",
        body: "{attendee_email}",
        eventTypeIds: [e.id],
      });
      const b = (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("10:00", plusDays(11)),
          attendee: guest("wf@example.com", "Wanda"),
        })
      ).body;
      await h.drain();
      const lead = h.mailer.sent.find((m) => m.to === "sales@example.com");
      expect(lead?.subject).toBe("New lead Wanda");
      expect(lead?.text).toContain(
        "You received this email because of an automation on marscal test.",
      );
      const job = await h.db.query(
        "SELECT run_at FROM jobs WHERE kind = 'workflow.run' AND done_at IS NULL AND failed_at IS NULL",
      );
      expect(job.rows[0].run_at.toISOString()).toBe(at("09:00", plusDays(11)));
      // Cancelling drops the pending reminder.
      await anon("POST", `/api/public/bookings/${b.uid}/cancel`, { token: b.manageToken });
      await h.drain();
      const pending = await h.db.query(
        "SELECT 1 FROM jobs WHERE kind = 'workflow.run' AND done_at IS NULL AND failed_at IS NULL",
      );
      expect(pending.rowCount).toBe(0);
    });

    it("applies a timed workflow to bookings already made, once for each", async () => {
      const e = await newEvent({ slug: "already", title: "Already" });
      const other = await newEvent({ slug: "already-other", title: "Other" });
      const book = async (eventTypeId: string, start: string, email: string) => {
        const res = await anon("POST", "/api/public/bookings", {
          eventTypeId,
          start,
          attendee: guest(email, "Ada"),
        });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        return res.body as { uid: string; manageToken: string };
      };
      const planned = async () =>
        (
          await h.db.query(
            `SELECT b.uid, j.run_at FROM jobs j JOIN bookings b ON b.id::text = j.payload->>'bookingId'
              WHERE j.kind = 'workflow.run' AND j.done_at IS NULL AND j.failed_at IS NULL ORDER BY j.run_at`,
          )
        ).rows.map((r) => [r.uid, r.run_at.toISOString()]);
      const first = await book(e.id, at("10:00", plusDays(11)), "one@example.com");
      const second = await book(e.id, at("11:00", plusDays(11)), "two@example.com");
      const cancelled = await book(e.id, at("12:00", plusDays(11)), "three@example.com");
      await anon("POST", `/api/public/bookings/${cancelled.uid}/cancel`, {
        token: cancelled.manageToken,
      });
      await book(other.id, at("14:00", plusDays(11)), "four@example.com");
      await h.drain();

      const input = {
        name: "Reminder",
        trigger: "before_start",
        offsetMinutes: 60,
        action: "email_attendees",
        subject: "Soon: {event_title}",
        body: "Hi {attendee_name}",
        eventTypeIds: [e.id],
      };
      const plain = await host("POST", "/api/workflows", input);
      expect(plain.body.appliedTo).toBeUndefined();
      expect(await planned()).toEqual([]);
      await host("DELETE", `/api/workflows/${plain.body.id}`);

      // A booking whose event is still in the queue must not get the email twice.
      const third = await book(e.id, at("15:00", plusDays(11)), "five@example.com");
      const made = await host("POST", "/api/workflows", { ...input, applyToExisting: true });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect(made.body.appliedTo).toBe(3);
      await h.drain();
      expect(await planned()).toEqual([
        [first.uid, at("09:00", plusDays(11))],
        [second.uid, at("10:00", plusDays(11))],
        [third.uid, at("14:00", plusDays(11))],
      ]);

      // A new time replaces the old one only when asked.
      const url = `/api/workflows/${made.body.id}`;
      await host("PUT", url, { ...input, offsetMinutes: 120 });
      expect((await planned())[0]).toEqual([first.uid, at("09:00", plusDays(11))]);
      const moved = await host("PUT", url, { ...input, offsetMinutes: 120, applyToExisting: true });
      expect(moved.body.appliedTo).toBe(3);
      expect((await planned()).map(([, time]) => time)).toEqual([
        at("08:00", plusDays(11)),
        at("09:00", plusDays(11)),
        at("13:00", plusDays(11)),
      ]);

      // Thirty days before the start is in the past for all of them.
      const late = await host("PUT", url, {
        ...input,
        offsetMinutes: 43200,
        applyToExisting: true,
      });
      expect(late.body.appliedTo).toBe(0);
      expect(await planned()).toEqual([]);

      const after = { ...input, trigger: "after_end", offsetMinutes: 0, applyToExisting: true };
      expect((await host("PUT", url, after)).body.appliedTo).toBe(3);
      const cancel = { token: first.manageToken };
      await anon("POST", `/api/public/bookings/${first.uid}/cancel`, cancel);
      await h.drain();
      expect((await planned()).map(([uid]) => uid)).toEqual([second.uid, third.uid]);
      await h.db.query("UPDATE jobs SET run_at = now() WHERE kind = 'workflow.run'");
      h.mailer.sent.length = 0;
      await h.drain();
      expect(
        h.mailer.sent
          .filter((m) => m.subject === "Soon: Already")
          .map((m) => m.to)
          .sort(),
      ).toEqual(["five@example.com", "two@example.com"]);

      const booked = { ...input, trigger: "booked", applyToExisting: true };
      expect((await host("PUT", url, booked)).body.error).toBe("not_timed");
      await host("DELETE", url);
    });
  });

  describe("routing forms", () => {
    it("routes answers to an event, a URL or a message", async () => {
      const e = await newEvent({ slug: "enterprise", title: "Enterprise demo" });
      const form = await host("POST", "/api/routing-forms", {
        slug: "contact",
        name: "Contact",
        fields: [
          {
            id: "size",
            type: "select",
            label: "Company size",
            required: true,
            options: ["small", "large"],
          },
          { id: "email", type: "email", label: "Work email", required: true },
        ],
        routes: [
          {
            id: "r1",
            conditions: [{ fieldId: "size", op: "equals", value: "large" }],
            action: { type: "event_type", eventTypeId: e.id },
          },
          {
            id: "r2",
            conditions: [{ fieldId: "email", op: "contains", value: "@gmail." }],
            action: { type: "url", url: "https://example.com/self-serve" },
          },
        ],
        fallback: { type: "message", message: "We will email you." },
      });
      expect(form.status, JSON.stringify(form.body)).toBe(201);
      expect((await anon("GET", "/api/public/forms/contact")).body.fields).toHaveLength(2);
      const large = await anon("POST", "/api/public/forms/contact", {
        responses: { size: "large", email: "cto@corp.com" },
      });
      expect(large.body).toEqual({
        type: "redirect",
        url: `${e.bookingPath}?size=large&email=cto%40corp.com`,
      });
      expect(
        (
          await anon("POST", "/api/public/forms/contact", {
            responses: { size: "small", email: "me@gmail.com" },
          })
        ).body.url,
      ).toBe("https://example.com/self-serve");
      expect(
        (
          await anon("POST", "/api/public/forms/contact", {
            responses: { size: "small", email: "me@corp.com" },
          })
        ).body,
      ).toEqual({ type: "message", message: "We will email you." });
      expect((await host("GET", `/api/routing-forms/${form.body.id}/responses`)).body).toHaveLength(
        3,
      );
    });
  });

  describe("API keys and docs", () => {
    it("authenticates REST calls with a key that cannot mint more keys", async () => {
      const created = await host("POST", "/api/api-keys", { name: "CI" });
      expect(created.body.key).toMatch(/^mcal_/);
      const viaKey = client(h, created.body.key);
      expect((await viaKey("GET", "/api/event-types")).status).toBe(200);
      expect((await viaKey("POST", "/api/api-keys", { name: "nested" })).status).toBe(403);
      await host("DELETE", `/api/api-keys/${created.body.id}`);
      expect((await viaKey("GET", "/api/event-types")).status).toBe(401);
      expect((await anon("GET", "/api/docs/json")).body.info.title).toBe("Marscal API");
    });
  });

  describe("insights", () => {
    it("summarises bookings for the host", async () => {
      const res = await host(
        "GET",
        `/api/insights?from=${plusDays(-1)}T00:00:00Z&to=${plusDays(40)}T00:00:00Z`,
      );
      expect(res.status).toBe(200);
      expect(res.body.totals.created).toBeGreaterThan(5);
      expect(res.body.totals.cancelled).toBeGreaterThan(0);
      expect(res.body.byEventType.length).toBeGreaterThan(0);
      expect(res.body.byHost[0].user.email).toBe("ada@example.com");
    });
  });

  describe("administration", () => {
    it("lists and disables users, signing them out, and records an audit trail", async () => {
      const victim = await h.login({ subject: "9", email: "temp@example.com" });
      const id = (await client(h, victim)("GET", "/api/me")).body.id;
      expect(
        (await admin("GET", "/api/admin/users")).body.some(
          (u: { email: string }) => u.email === "temp@example.com",
        ),
      ).toBe(true);
      expect((await host("GET", "/api/admin/users")).status).toBe(403);
      expect(
        (await admin("PATCH", `/api/admin/users/${id}`, { disabled: true })).body.disabled,
      ).toBe(true);
      expect((await client(h, victim)("GET", "/api/me")).status).toBe(401);
      // Admin rights come from IdP groups here, so they cannot be toggled by hand.
      expect((await admin("PATCH", `/api/admin/users/${id}`, { isAdmin: true })).status).toBe(409);
      const log = await admin("GET", "/api/admin/audit");
      expect(log.body.some((l: { action: string }) => l.action === "user.update")).toBe(true);
    });

    it("shows instance settings on public pages", async () => {
      await admin("PUT", "/api/admin/settings", {
        organizationName: "Infrar",
        bookingFooter: "Privacy: infrar.io/privacy",
      });
      const page = await anon("GET", "/api/public/users/ada");
      expect(page.body).toMatchObject({
        organizationName: "Infrar",
        bookingFooter: "Privacy: infrar.io/privacy",
      });
    });

    it("exposes Prometheus metrics", async () => {
      const res = await h.app.inject({ method: "GET", url: "/metrics" });
      expect(res.body).toContain("marscal_http_request_duration_seconds");
      expect(res.body).toContain('marscal_booking_events_total{type="created"}');
    });

    it("ends the IdP session on logout", async () => {
      const s = await h.login({ subject: "2", email: "ada@example.com", name: "Ada Lovelace" });
      const res = await h.app.inject({
        method: "POST",
        url: "/api/auth/logout",
        cookies: { marscal_session: s },
      });
      expect(res.json()).toEqual({ redirectUrl: "http://idp.test/logout" });
    });
  });

  describe("SCIM provisioning", () => {
    const scim = async (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      url: string,
      payload?: object,
    ) => {
      const res = await h.app.inject({
        method,
        url: `/scim/v2${url}`,
        payload: payload ? JSON.stringify(payload) : undefined,
        headers: {
          authorization: "Bearer scim-test-token",
          "content-type": "application/scim+json",
        },
      });
      return { status: res.statusCode, body: res.body ? res.json() : undefined };
    };

    it("pre-provisions users, maps groups to teams and deprovisions", async () => {
      expect(
        (
          await h.app.inject({
            method: "GET",
            url: "/scim/v2/Users",
            headers: { authorization: "Bearer nope" },
          })
        ).statusCode,
      ).toBe(401);
      const user = await scim("POST", "/Users", {
        userName: "grace",
        displayName: "Grace Hopper",
        emails: [{ value: "grace@example.com", primary: true }],
        active: true,
        externalId: "ak-1",
      });
      expect(user.status).toBe(201);
      expect((await scim("GET", '/Users?filter=userName eq "grace"')).body.totalResults).toBe(1);

      const team = (await admin("POST", "/api/teams", { slug: "navy", name: "Navy" })).body;
      await admin("POST", "/api/admin/group-mappings", {
        idpGroup: "navy-crew",
        teamId: team.id,
        role: "member",
      });
      const group = await scim("POST", "/Groups", {
        displayName: "navy-crew",
        members: [{ value: user.body.id }],
      });
      expect(group.status).toBe(201);
      const members = (await admin("GET", `/api/teams/${team.id}/members`)).body;
      expect(members.map((m: { user: { email: string } }) => m.user.email)).toContain(
        "grace@example.com",
      );

      // First OIDC sign in links the pre-provisioned account.
      const session = await h.login({
        subject: "oidc-grace",
        email: "grace@example.com",
        groups: ["navy-crew"],
      });
      expect((await client(h, session)("GET", "/api/me")).body.id).toBe(user.body.id);

      await scim("PATCH", `/Groups/${group.body.id}`, {
        Operations: [{ op: "remove", path: `members[value eq "${user.body.id}"]` }],
      });
      expect((await admin("GET", `/api/teams/${team.id}/members`)).body).toHaveLength(1); // only the admin who created it

      await scim("PATCH", `/Users/${user.body.id}`, {
        Operations: [{ op: "replace", path: "active", value: false }],
      });
      expect((await client(h, session)("GET", "/api/me")).status).toBe(401);
    });
  });

  describe("event type management", () => {
    it("duplicates and reorders event types", async () => {
      const e = await newEvent({
        slug: "original",
        title: "Original",
        questions: [{ id: "why", type: "textarea", label: "Why", required: false }],
      });
      const copy = await host("POST", `/api/event-types/${e.id}/duplicate`);
      expect(copy.status).toBe(201);
      expect(copy.body).toMatchObject({
        slug: "original-copy",
        title: "Original (copy)",
        hidden: true,
      });
      expect(copy.body.questions).toHaveLength(1);
      expect(
        (await host("PUT", "/api/event-types/order", { ids: [copy.body.id, e.id] })).status,
      ).toBe(204);
      const ids = (await host("GET", "/api/event-types")).body.map((x: { id: string }) => x.id);
      expect(ids.indexOf(copy.body.id)).toBeLessThan(ids.indexOf(e.id));
    });
  });
});
