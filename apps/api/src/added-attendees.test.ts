import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { manageToken } from "./lib/crypto.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const dbUp = await databaseAvailable();

describe.skipIf(!dbUp)("adding and removing attendees", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let anon: ReturnType<typeof client>;
  const monday = upcomingMonday();
  const day = (n: number) =>
    new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const at = (time: string, date: string) => `${date}T${time}:00.000Z`;
  const person = (email: string, name = email.split("@")[0] ?? email) => ({
    name,
    email,
    timezone: "Europe/Rome",
  });
  const newEvent = async (body: Record<string, unknown>) => {
    const res = await host("POST", "/api/event-types", {
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; guestsCanAddAttendees: boolean };
  };
  const book = async (eventTypeId: string, start: string, email: string, extra = {}) => {
    const res = await anon("POST", "/api/public/bookings", {
      eventTypeId,
      start,
      attendee: person(email),
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as {
      uid: string;
      manageToken: string;
      series: { uid: string; startAt: string }[];
    };
  };
  const view = (uid: string, token: string) =>
    anon("GET", `/api/public/bookings/${uid}?token=${encodeURIComponent(token)}`);
  const hostView = async (uid: string) => (await host("GET", `/api/bookings/${uid}`)).body;
  const addedId = async (uid: string, email: string): Promise<string> => {
    const b = await hostView(uid);
    const a = b.attendees.find(
      (x: { email: string; cancelled: boolean }) => x.email === email && !x.cancelled,
    );
    expect(a, `${email} on ${uid}`).toBeTruthy();
    return a.id;
  };
  const tokenOf = (attendeeId: string) => manageToken(h.config.encryptionKey, attendeeId);

  beforeAll(async () => {
    h = await createHarness();
    host = client(
      h,
      await h.login({ subject: "host", email: "host@example.com", name: "Hilda Host" }),
    );
    anon = client(h);
  });
  afterAll(() => h?.close());

  it("lets the guest add someone who can only view the booking and leave it", async () => {
    const e = await newEvent({ slug: "intro", title: "Intro" });
    expect(e.guestsCanAddAttendees).toBe(true);
    const b = await book(e.id, at("09:00", day(0)), "booker@example.com");
    const before = (await view(b.uid, b.manageToken)).body;
    expect(before.canAddAttendees).toBe(true);
    expect(before.addedAttendees).toEqual([]);
    const sequence = async () =>
      (
        await h.db.query<{ ical_sequence: number }>(
          "SELECT ical_sequence FROM bookings WHERE uid = $1",
          [b.uid],
        )
      ).rows[0]?.ical_sequence;
    const seq0 = await sequence();

    await h.drain();
    h.mailer.sent.length = 0;
    const add = await anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
      token: b.manageToken,
      ...person("friend@example.com", "Friend"),
    });
    expect(add.status, JSON.stringify(add.body)).toBe(204);
    expect(h.events.at(-1)).toMatchObject({ type: "attendee_added", by: "attendee" });
    expect(await sequence()).toBe((seq0 ?? 0) + 1);

    const hb = await hostView(b.uid);
    expect(
      hb.attendees.map((a: { email: string; addedBy: string | null }) => [a.email, a.addedBy]),
    ).toEqual([
      ["booker@example.com", null],
      ["friend@example.com", "attendee"],
    ]);

    await h.drain();
    const invite = h.mailer.sent.find((m) => m.to === "friend@example.com");
    expect(invite?.subject).toBe("Invitation: Intro");
    expect(invite?.ics?.method).toBe("REQUEST");
    expect(invite?.text).toContain("View or leave");
    const toHost = h.mailer.sent.find((m) => m.to === "host@example.com");
    expect(toHost?.subject).toBe("Attendee added: Intro");
    expect(toHost?.ics?.content).toContain("friend@example.com");

    // The booker sees whom they added; the added person sees who added them.
    const mine = (await view(b.uid, b.manageToken)).body;
    expect(mine.addedAttendees).toMatchObject([
      { email: "friend@example.com", addedBy: "attendee", removable: true },
    ]);
    const friendId = await addedId(b.uid, "friend@example.com");
    const friendToken = tokenOf(friendId);
    const theirs = (await view(b.uid, friendToken)).body;
    expect(theirs.attendee).toMatchObject({ email: "friend@example.com", added: true });
    expect(theirs.addedByName).toBe("booker");
    expect(theirs.canAddAttendees).toBe(false);
    expect(theirs.addedAttendees).toEqual([]);

    // Their link cannot cancel, reschedule or add anyone.
    expect(
      (await anon("POST", `/api/public/bookings/${b.uid}/cancel`, { token: friendToken })).status,
    ).toBe(403);
    expect(
      (
        await anon("POST", "/api/public/bookings", {
          eventTypeId: e.id,
          start: at("11:00", day(0)),
          rescheduleUid: b.uid,
          manageToken: friendToken,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
          token: friendToken,
          ...person("other@example.com"),
        })
      ).status,
    ).toBe(403);
    // The booker cannot "leave" their own booking: they cancel it.
    expect(
      (await anon("DELETE", `/api/public/bookings/${b.uid}/attendees`, { token: b.manageToken }))
        .status,
    ).toBe(400);

    h.mailer.sent.length = 0;
    expect(
      (await anon("DELETE", `/api/public/bookings/${b.uid}/attendees`, { token: friendToken }))
        .status,
    ).toBe(204);
    expect(h.events.at(-1)).toMatchObject({ type: "attendee_removed", by: "self" });
    expect((await hostView(b.uid)).status).toBe("accepted");
    await h.drain();
    const left = h.mailer.sent.find((m) => m.to === "friend@example.com");
    expect(left?.ics?.method).toBe("CANCEL");
    expect(h.mailer.sent.find((m) => m.to === "host@example.com")?.subject).toBe(
      "Attendee removed: Intro",
    );
  });

  it("rejects duplicates and more than ten added people", async () => {
    const e = await newEvent({ slug: "crowd", title: "Crowd" });
    const b = await book(e.id, at("10:00", day(1)), "crowd@example.com");
    const add = (email: string) =>
      anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
        token: b.manageToken,
        ...person(email),
      });
    expect((await add("crowd@example.com")).body.error).toBe("already_attending");
    expect((await add("host@example.com")).body.error).toBe("already_attending");
    for (let i = 0; i < 10; i++) expect((await add(`p${i}@example.com`)).status).toBe(204);
    expect((await add("p0@example.com")).status).toBe(409);
    const over = await add("p10@example.com");
    expect(over.status).toBe(409);
    expect(over.body.error).toBe("too_many_attendees");
  });

  it("follows the event option and never lets guests add people to seated events", async () => {
    const closed = await newEvent({
      slug: "closed",
      title: "Closed",
      guestsCanAddAttendees: false,
    });
    expect(closed.guestsCanAddAttendees).toBe(false);
    const b = await book(closed.id, at("11:00", day(1)), "closed@example.com");
    expect((await view(b.uid, b.manageToken)).body.canAddAttendees).toBe(false);
    expect(
      (
        await anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
          token: b.manageToken,
          ...person("x@example.com"),
        })
      ).status,
    ).toBe(403);
    // Hosts can still add people.
    expect(
      (await host("POST", `/api/bookings/${b.uid}/attendees`, person("x@example.com"))).status,
    ).toBe(204);

    const seated = await newEvent({
      slug: "seated",
      title: "Seated",
      seatsPerSlot: 2,
      guestsCanAddAttendees: true,
    });
    expect(seated.guestsCanAddAttendees).toBe(false);
    const s = await book(seated.id, at("12:00", day(1)), "seat1@example.com");
    expect(
      (
        await anon("POST", `/api/public/bookings/${s.uid}/attendees`, {
          token: s.manageToken,
          ...person("y@example.com"),
        })
      ).status,
    ).toBe(403);
    expect(
      (await host("POST", `/api/bookings/${s.uid}/attendees`, person("y@example.com"))).status,
    ).toBe(204);
    expect(
      (await host("POST", `/api/bookings/${s.uid}/attendees`, person("z@example.com"))).status,
    ).toBe(204);
    // Added people hold no seat: one seat is still free.
    const slots = await anon(
      "GET",
      `/api/public/slots?${new URLSearchParams({
        eventTypeId: seated.id,
        start: `${day(1)}T00:00:00.000Z`,
        end: `${day(1)}T23:59:59.000Z`,
      })}`,
    );
    expect(
      slots.body.slots.find((x: { start: string }) => x.start.includes("T12:00"))?.seatsLeft,
    ).toBe(1);
    const second = await book(seated.id, at("12:00", day(1)), "seat2@example.com");
    expect(second.uid).toBe(s.uid);
    // When the second guest cancels, the booking stays for the first one.
    expect(
      (
        await anon("POST", `/api/public/bookings/${second.uid}/cancel`, {
          token: second.manageToken,
        })
      ).status,
    ).toBe(204);
    expect((await hostView(s.uid)).status).toBe("accepted");
  });

  it("lets hosts remove anyone added, and guests only the people they added", async () => {
    const e = await newEvent({ slug: "mixed", title: "Mixed" });
    const b = await book(e.id, at("14:00", day(2)), "mixed@example.com");
    expect(
      (await host("POST", `/api/bookings/${b.uid}/attendees`, person("byhost@example.com"))).status,
    ).toBe(204);
    expect(
      (
        await anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
          token: b.manageToken,
          ...person("byguest@example.com"),
        })
      ).status,
    ).toBe(204);
    const byHost = await addedId(b.uid, "byhost@example.com");
    const byGuest = await addedId(b.uid, "byguest@example.com");
    const booker = await addedId(b.uid, "mixed@example.com");
    expect((await view(b.uid, b.manageToken)).body.addedAttendees).toMatchObject([
      { email: "byhost@example.com", addedBy: "host", removable: false },
      { email: "byguest@example.com", addedBy: "attendee", removable: true },
    ]);
    expect((await view(b.uid, tokenOf(byHost))).body.addedByName).toBe("Hilda Host");

    const guestRemove = (attendeeId: string) =>
      anon("DELETE", `/api/public/bookings/${b.uid}/attendees`, {
        token: b.manageToken,
        attendeeId,
      });
    expect((await guestRemove(byHost)).status).toBe(403);
    expect((await guestRemove(byGuest)).status).toBe(204);
    expect(h.events.at(-1)).toMatchObject({ type: "attendee_removed", by: "attendee" });
    // The booker is not an added attendee: hosts cancel instead.
    expect((await host("DELETE", `/api/bookings/${b.uid}/attendees/${booker}`)).status).toBe(400);
    expect((await host("DELETE", `/api/bookings/${b.uid}/attendees/${byHost}`)).status).toBe(204);
    expect((await host("DELETE", `/api/bookings/${b.uid}/attendees/${byHost}`)).status).toBe(409);
    // Other users cannot touch the booking.
    const stranger = client(h, await h.login({ subject: "s", email: "stranger@example.com" }));
    expect(
      (await stranger("POST", `/api/bookings/${b.uid}/attendees`, person("q@example.com"))).status,
    ).toBe(403);
  });

  it("adds to and removes from the current and later occurrences of a series", async () => {
    const e = await newEvent({
      slug: "weekly",
      title: "Weekly",
      recurrence: { interval: "week", maxCount: 4 },
    });
    const b = await book(e.id, at("15:00", day(3)), "series@example.com", { recurringCount: 3 });
    expect(b.series).toHaveLength(3);
    const [first, second, third] = b.series.map((s) => s.uid) as [string, string, string];
    const secondToken = tokenOf(await addedId(second, "series@example.com"));

    // From the second occurrence: the second and third get the new person, the first does not.
    expect(
      (
        await anon("POST", `/api/public/bookings/${second}/attendees`, {
          token: secondToken,
          ...person("pal@example.com"),
          series: true,
        })
      ).status,
    ).toBe(204);
    const has = async (uid: string, email: string) =>
      (await hostView(uid)).attendees.some(
        (a: { email: string; cancelled: boolean }) => a.email === email && !a.cancelled,
      );
    expect(await has(first, "pal@example.com")).toBe(false);
    expect(await has(second, "pal@example.com")).toBe(true);
    expect(await has(third, "pal@example.com")).toBe(true);
    // The added person sees their own occurrences.
    const palToken = tokenOf(await addedId(second, "pal@example.com"));
    expect((await view(second, palToken)).body.series.map((s: { uid: string }) => s.uid)).toEqual([
      second,
      third,
    ]);

    // A host adds someone to the whole remaining series from the first occurrence.
    expect(
      (
        await host("POST", `/api/bookings/${first}/attendees`, {
          ...person("boss@example.com"),
          series: true,
        })
      ).status,
    ).toBe(204);
    for (const uid of [first, second, third]) expect(await has(uid, "boss@example.com")).toBe(true);

    // The added person leaves the rest of the series.
    expect(
      (
        await anon("DELETE", `/api/public/bookings/${second}/attendees`, {
          token: palToken,
          series: true,
        })
      ).status,
    ).toBe(204);
    expect(await has(second, "pal@example.com")).toBe(false);
    expect(await has(third, "pal@example.com")).toBe(false);

    // A host removes the boss from the second occurrence onwards.
    const bossSecond = await addedId(second, "boss@example.com");
    expect(
      (await host("DELETE", `/api/bookings/${second}/attendees/${bossSecond}?series=true`)).status,
    ).toBe(204);
    expect(await has(first, "boss@example.com")).toBe(true);
    expect(await has(second, "boss@example.com")).toBe(false);
    expect(await has(third, "boss@example.com")).toBe(false);
  });

  it("keeps added people when the guest reschedules", async () => {
    const e = await newEvent({ slug: "move", title: "Move" });
    const b = await book(e.id, at("09:00", day(4)), "mover@example.com");
    await anon("POST", `/api/public/bookings/${b.uid}/attendees`, {
      token: b.manageToken,
      ...person("tagalong@example.com"),
    });
    h.mailer.sent.length = 0;
    const moved = await anon("POST", "/api/public/bookings", {
      eventTypeId: e.id,
      start: at("13:00", day(4)),
      rescheduleUid: b.uid,
      manageToken: b.manageToken,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    const nb = await hostView(moved.body.uid);
    expect(
      nb.attendees.map((a: { email: string; addedBy: string | null }) => [a.email, a.addedBy]),
    ).toEqual([
      ["mover@example.com", null],
      ["tagalong@example.com", "attendee"],
    ]);
    // The new booking's link works for the added person and lets the booker remove them.
    const tag = await addedId(moved.body.uid, "tagalong@example.com");
    expect((await view(moved.body.uid, tokenOf(tag))).status).toBe(200);
    expect(
      (await view(moved.body.uid, moved.body.manageToken)).body.addedAttendees[0]?.removable,
    ).toBe(true);
    await h.drain();
    const update = h.mailer.sent.find((m) => m.to === "tagalong@example.com");
    expect(update?.subject).toBe("Rescheduled: Move");
    expect(update?.text).toContain("View or leave");
  });

  it("does not copy an added person who becomes the host of the rescheduled booking", async () => {
    const admin = client(
      h,
      await h.login({ subject: "boss", email: "boss@example.com", groups: ["marscal-admins"] }),
    );
    const colleague = client(
      h,
      await h.login({ subject: "colleague", email: "colleague@example.com", name: "Cole" }),
    );
    const hostId = (await host("GET", "/api/me")).body.id;
    const colleagueId = (await colleague("GET", "/api/me")).body.id;
    const team = (await admin("POST", "/api/teams", { slug: "duo", name: "Duo" })).body;
    for (const id of [hostId, colleagueId])
      await admin("PUT", `/api/teams/${team.id}/members/${id}`, { role: "member" });
    const rr = await admin("POST", "/api/event-types", {
      slug: "duo-call",
      title: "Duo call",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      teamId: team.id,
      schedulingType: "round_robin",
      hosts: [
        { userId: hostId, role: "pooled" },
        { userId: colleagueId, role: "pooled" },
      ],
    });
    expect(rr.status, JSON.stringify(rr.body)).toBe(201);
    // Blocks one host at a time so round robin picks the other.
    const block = async (owner: ReturnType<typeof client>, slug: string, start: string) => {
      const e = await owner("POST", "/api/event-types", {
        slug,
        title: slug,
        durationMinutes: 30,
        minimumNoticeMinutes: 0,
      });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      await book(e.body.id, start, `${slug}@example.com`);
    };
    await block(colleague, "cole-busy", at("10:00", day(2)));
    const b = await book(rr.body.id, at("10:00", day(2)), "duo@example.com");
    type Hosted = { hosts: { user: { id: string } }[]; attendees: { email: string }[] };
    const adminView = async (uid: string) =>
      (await admin("GET", `/api/bookings/${uid}`)).body as Hosted;
    expect((await adminView(b.uid)).hosts.map((x) => x.user.id)).toEqual([hostId]);
    expect(
      (await host("POST", `/api/bookings/${b.uid}/attendees`, person("colleague@example.com")))
        .status,
    ).toBe(204);

    await block(host, "host-busy", at("11:00", day(2)));
    const moved = await anon("POST", "/api/public/bookings", {
      eventTypeId: rr.body.id,
      start: at("11:00", day(2)),
      rescheduleUid: b.uid,
      manageToken: b.manageToken,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    const nb = await adminView(moved.body.uid);
    expect(nb.hosts.map((x) => x.user.id)).toEqual([colleagueId]);
    expect(nb.attendees.map((a) => a.email)).toEqual(["duo@example.com"]);
  });

  it("changes seated recurring bookings one occurrence at a time", async () => {
    const e = await newEvent({
      slug: "seated-weekly",
      title: "Seated weekly",
      seatsPerSlot: 3,
      recurrence: { interval: "week", maxCount: 3 },
    });
    const b = await book(e.id, at("16:00", day(3)), "seatseries@example.com", {
      recurringCount: 2,
    });
    const [first, second] = b.series.map((s) => s.uid) as [string, string];
    expect(
      (
        await host("POST", `/api/bookings/${first}/attendees`, {
          ...person("extra@example.com"),
          series: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (await host("POST", `/api/bookings/${first}/attendees`, person("extra@example.com"))).status,
    ).toBe(204);
    const extra = await addedId(first, "extra@example.com");
    expect(
      (await host("DELETE", `/api/bookings/${first}/attendees/${extra}?series=true`)).status,
    ).toBe(400);
    expect((await host("DELETE", `/api/bookings/${first}/attendees/${extra}`)).status).toBe(204);
    expect((await hostView(second)).attendees.map((a: { email: string }) => a.email)).toEqual([
      "seatseries@example.com",
    ]);
  });

  it("rejects series changes on a seated booking whose first guest booked once", async () => {
    const e = await newEvent({
      slug: "seated-mixed",
      title: "Seated mixed",
      seatsPerSlot: 3,
      recurrence: { interval: "week", maxCount: 3 },
    });
    const once = await book(e.id, at("15:00", day(4)), "once@example.com");
    const weekly = await book(e.id, at("15:00", day(4)), "weekly@example.com", {
      recurringCount: 2,
    });
    expect(weekly.uid).toBe(once.uid);
    const later = weekly.series[1]?.uid as string;
    // The booking itself belongs to no series: only the joining guest's seat does.
    const { rows } = await h.db.query<{ recurrence_id: string | null }>(
      "SELECT recurrence_id FROM bookings WHERE uid = $1",
      [once.uid],
    );
    expect(rows[0]?.recurrence_id).toBeNull();

    const seriesAdd = await host("POST", `/api/bookings/${once.uid}/attendees`, {
      ...person("extra@example.com"),
      series: true,
    });
    expect(seriesAdd.status).toBe(400);
    expect(seriesAdd.body.error).toBe("series_not_supported");
    expect(
      (await host("POST", `/api/bookings/${once.uid}/attendees`, person("extra@example.com")))
        .status,
    ).toBe(204);
    const extra = await addedId(once.uid, "extra@example.com");
    const seriesRemove = await host(
      "DELETE",
      `/api/bookings/${once.uid}/attendees/${extra}?series=true`,
    );
    expect(seriesRemove.status).toBe(400);
    expect(seriesRemove.body.error).toBe("series_not_supported");
    const seriesLeave = await anon("DELETE", `/api/public/bookings/${once.uid}/attendees`, {
      token: tokenOf(extra),
      series: true,
    });
    expect(seriesLeave.status).toBe(400);
    expect(seriesLeave.body.error).toBe("series_not_supported");
    expect(
      (
        await anon("DELETE", `/api/public/bookings/${once.uid}/attendees`, {
          token: tokenOf(extra),
        })
      ).status,
    ).toBe(204);
    expect((await hostView(later)).attendees.map((a: { email: string }) => a.email)).toEqual([
      "weekly@example.com",
    ]);
  });

  it("gives someone who left a cancellation without the meeting location", async () => {
    const e = await newEvent({
      slug: "private-room",
      title: "Private room",
      location: { kind: "link", url: "https://meet.example.com/private-room" },
    });
    const b = await book(e.id, at("14:00", day(1)), "owner@example.com");
    const ics = (token: string) =>
      anon("GET", `/api/public/bookings/${b.uid}/ics?token=${encodeURIComponent(token)}`);
    expect(
      (await host("POST", `/api/bookings/${b.uid}/attendees`, person("gone@example.com"))).status,
    ).toBe(204);
    const gone = tokenOf(await addedId(b.uid, "gone@example.com"));
    const before = await ics(gone);
    expect(before.status).toBe(200);
    expect(before.body).toContain("METHOD:PUBLISH");
    expect(before.body).toContain("meet.example.com/private-room");

    expect(
      (await anon("DELETE", `/api/public/bookings/${b.uid}/attendees`, { token: gone })).status,
    ).toBe(204);
    const after = await ics(gone);
    expect(after.status).toBe(200);
    expect(after.body).toContain("METHOD:CANCEL");
    expect(after.body).toContain("STATUS:CANCELLED");
    expect(after.body).not.toContain("meet.example.com");
    // The guest who booked still gets the meeting as it is.
    const kept = await ics(b.manageToken);
    expect(kept.body).toContain("METHOD:PUBLISH");
    expect(kept.body).toContain("meet.example.com/private-room");
  });
});
