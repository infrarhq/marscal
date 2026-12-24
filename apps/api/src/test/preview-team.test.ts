import {
  type Booking,
  type BookingRequest,
  type EmailLoginStart,
  type EmailLoginVerify,
  type EventType,
  parsePublicPath,
  type SlotsResponse,
} from "@marscal/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./harness.js";
import { seedPreviewTeam } from "./preview-team.js";

const first = `infrar-${"a".repeat(32)}@example.test`;
const second = `infrar-${"b".repeat(32)}@example.test`;
const addresses = [first, second] as const;

async function signIn(h: Harness, email: string) {
  const request = await client(h)("POST", "/api/auth/email/start", {
    email,
  } satisfies EmailLoginStart);
  expect(request.body).toEqual({ sent: true });
  const code = h.mailer.sent.findLast((mail) => mail.to === email)?.subject.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error("Missing sign-in code");
  const response = await h.app.inject({
    method: "POST",
    url: "/api/auth/email/verify",
    payload: { email, code } satisfies EmailLoginVerify,
  });
  expect(response.json()).toMatchObject({ status: "signed_in" });
  const cookie = response.cookies.find((item) => item.name === "marscal_session");
  if (!cookie) throw new Error("Missing host session");
  const host = client(h, cookie.value);
  expect((await host("GET", "/api/me")).body).toMatchObject({ email, isAdmin: false });
  return host;
}

describe.skipIf(!(await databaseAvailable()))("Preview team", () => {
  let h: Harness;
  beforeEach(async () => {
    h = await createHarness();
  });
  afterEach(() => h?.close());

  it("lets two hosts discover a round robin event and gives each a different guest at the same time", async () => {
    await seedPreviewTeam(h.db, addresses);
    expect((await h.db.query("SELECT user_id FROM sessions")).rowCount).toBe(0);
    const hosts = [await signIn(h, first), await signIn(h, second)];
    const events = await Promise.all(
      hosts.map(async (host) => {
        const teams = await host("GET", "/api/teams");
        expect(teams.body).toHaveLength(1);
        const team = teams.body[0];
        expect(team.memberCount).toBe(2);
        expect(team.myRole).not.toBeNull();
        const { body } = await host("GET", "/api/event-types");
        const entries = (body as EventType[]).filter((entry) => entry.teamId === team.id);
        expect(entries).toHaveLength(1);
        return entries[0];
      }),
    );
    const event = events[0];
    if (!event) throw new Error("Missing team event");
    expect(events[1]).toEqual(event);
    expect(event.schedulingType).toBe("round_robin");
    expect(event.hosts.map((host) => host.role)).toEqual(["pooled", "pooled"]);

    expect(event.bookingPath).toMatch(/^\/team\/qa-[a-z]{10}\/rr$/);
    const route = parsePublicPath(event.bookingPath, "");
    if (route?.kind !== "team" || !route.event) throw new Error("Missing public team event");
    const guest = client(h);
    const page = await guest("GET", `/api/public/teams/${route.slug}/${route.event}`);
    expect(page.body.id).toBe(event.id);
    const eventTypeId = page.body.id;
    const day = upcomingMonday();
    const start = `${day}T10:00:00.000Z`;
    const available = async () => {
      const query = new URLSearchParams({
        eventTypeId,
        start: `${day}T00:00:00.000Z`,
        end: `${day}T23:59:59.000Z`,
      });
      const { body } = await guest("GET", `/api/public/slots?${query}`);
      return (body as SlotsResponse).slots.some((slot) => slot.start === start);
    };
    const book = (email: string) =>
      guest("POST", "/api/public/bookings", {
        eventTypeId,
        start,
        attendee: { name: "Guest", email, timezone: "UTC" },
      } satisfies BookingRequest);

    expect(await available()).toBe(true);
    const a = await book("one@example.test");
    expect(a.status).toBe(201);
    // Retrying the fixture must preserve the first booking and remaining capacity.
    await seedPreviewTeam(h.db, addresses);
    expect(await available()).toBe(true);
    const b = await book("two@example.test");
    expect(b.status).toBe(201);
    expect(a.body.uid).not.toBe(b.body.uid);
    expect(await available()).toBe(false);
    expect((await book("three@example.test")).status).toBe(409);

    const bookings = await Promise.all(
      hosts.map(async (host, index) => {
        const { body } = await host("GET", "/api/bookings");
        // The team owner can also see the other host's bookings.
        expect(body).toHaveLength(index === 0 ? 2 : 1);
        const own = (body as Booking[]).filter((entry) =>
          entry.hosts.some(({ user }) => user.email === addresses[index]),
        );
        expect(own).toHaveLength(1);
        const booking = own[0];
        if (!booking) throw new Error("Missing host assignment");
        expect(booking).toMatchObject({
          eventTypeId,
          startAt: start,
          status: "accepted",
          hosts: [{ user: { email: addresses[index] } }],
        });
        return booking;
      }),
    );
    expect(bookings.map((item) => item.uid).sort()).toEqual([a.body.uid, b.body.uid].sort());
    expect(
      bookings.flatMap((item) => item.attendees.map((attendee) => attendee.email)).sort(),
    ).toEqual(["one@example.test", "two@example.test"]);
  });

  it("rejects malformed, duplicate or incomplete address pairs before seeding", async () => {
    for (const invalid of [
      [first],
      [first, second, first],
      [first, first],
      [first, second.toUpperCase()],
      [first, "infrar-abc@example.test"],
      [first, second.replace("example.test", "example.com")],
    ])
      await expect(seedPreviewTeam(h.db, invalid)).rejects.toThrow();
    expect((await h.db.query("SELECT id FROM users")).rowCount).toBe(0);
    expect((await h.db.query("SELECT id FROM teams")).rowCount).toBe(0);
  });

  it("leaves an existing email account outside the fixture and rolls back the other host", async () => {
    const existing = await signIn(h, second);
    await expect(seedPreviewTeam(h.db, addresses)).rejects.toThrow();
    expect((await existing("GET", "/api/teams")).body).toEqual([]);
    expect((await h.db.query("SELECT email FROM users")).rows).toEqual([{ email: second }]);
    expect((await h.db.query("SELECT user_id FROM team_members")).rowCount).toBe(0);
  });
});
