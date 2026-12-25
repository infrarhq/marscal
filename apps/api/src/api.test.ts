import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, databaseAvailable, type Harness, upcomingMonday } from "./test/harness.js";

const dbUp = await databaseAvailable();
if (!dbUp)
  console.warn("Postgres not reachable: skipping API integration tests (run `pnpm dev:infra`)");

describe.skipIf(!dbUp)("marscal API", () => {
  let h: Harness;
  let admin: string;
  let ada: string;
  let bob: string;
  const monday = upcomingMonday();
  const at = (time: string) => `${monday}T${time}:00.000Z`;

  const call = async (
    cookie: string | undefined,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
  ) => {
    const res = await h.app.inject({
      method,
      url,
      payload,
      cookies: cookie ? { marscal_session: cookie } : {},
    });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };
  const slotsFor = async (eventTypeId: string) => {
    const q = new URLSearchParams({
      eventTypeId,
      start: at("00:00"),
      end: `${monday}T23:59:59.000Z`,
    });
    const res = await call(undefined, "GET", `/api/public/slots?${q}`);
    expect(res.status).toBe(200);
    return (res.body.slots as { start: string }[]).map((s) => s.start.slice(11, 16));
  };
  const book = (eventTypeId: string, time: string, email = "guest@example.com") =>
    call(undefined, "POST", "/api/public/bookings", {
      eventTypeId,
      start: at(time),
      attendee: { name: "Guest", email, timezone: "Europe/Rome" },
    });

  beforeAll(async () => {
    h = await createHarness();
    admin = await h.login({ subject: "1", email: "root@example.com", groups: ["marscal-admins"] });
    ada = await h.login({ subject: "2", email: "ada@example.com", name: "Ada" });
    bob = await h.login({ subject: "3", email: "bob@example.com", name: "Bob" });
  });
  afterAll(() => h?.close());

  describe("SSO and identity", () => {
    it("identifies a self-hosted operator before sign-in", async () => {
      const config = await call(undefined, "GET", "/api/auth/config");
      expect(config.status).toBe(200);
      expect(config.body.deployment).toBe("self_hosted");
    });

    it("offers feedback only when the server has a key to forward it", async () => {
      const feedback = async () => (await call(undefined, "GET", "/api/auth/config")).body.feedback;
      expect(await feedback()).toBe(false);
      h.config.feedback = { secretKey: "secret" } as typeof h.config.feedback;
      expect(await feedback()).toBe(true);
      h.config.feedback = undefined;
    });

    it("provisions users with admin rights from IdP groups", async () => {
      const me = await call(admin, "GET", "/api/me");
      expect(me.body).toMatchObject({ email: "root@example.com", username: "root", isAdmin: true });
      expect((await call(ada, "GET", "/api/me")).body.isAdmin).toBe(false);
    });

    it("rejects unauthenticated calls and blocks non-admin team creation", async () => {
      expect((await call(undefined, "GET", "/api/me")).status).toBe(401);
      expect((await call(ada, "POST", "/api/teams", { slug: "x", name: "X" })).status).toBe(403);
    });

    it("revokes admin when the group disappears at next login", async () => {
      const temp = await h.login({
        subject: "9",
        email: "temp@example.com",
        groups: ["marscal-admins"],
      });
      expect((await call(temp, "GET", "/api/me")).body.isAdmin).toBe(true);
      const again = await h.login({ subject: "9", email: "temp@example.com", groups: [] });
      expect((await call(again, "GET", "/api/me")).body.isAdmin).toBe(false);
    });

    it("never redirects a login outside the instance", async () => {
      const res = await h.app.inject({
        method: "GET",
        url: "/api/auth/login?returnTo=//evil.example",
      });
      const raw = res.cookies.find((c) => c.name === "marscal_oidc")?.value ?? "";
      const unsigned = h.app.unsignCookie(decodeURIComponent(raw));
      expect(unsigned.valid).toBe(true);
      expect(JSON.parse(unsigned.value ?? "{}").returnTo).toBe("/");
    });
  });

  describe("teams and IdP group mappings", () => {
    let teamId: string;

    it("lets an admin create a team and map an IdP group to it", async () => {
      const team = await call(admin, "POST", "/api/teams", { slug: "sales", name: "Sales" });
      expect(team.status).toBe(201);
      teamId = team.body.id;
      const mapping = await call(admin, "POST", "/api/admin/group-mappings", {
        idpGroup: "sales-team",
        teamId,
        role: "member",
      });
      expect(mapping.status).toBe(201);
    });

    it("adds and removes memberships from groups at login", async () => {
      const carol = await h.login({
        subject: "4",
        email: "carol@example.com",
        groups: ["sales-team"],
      });
      let members = (await call(admin, "GET", `/api/teams/${teamId}/members`)).body;
      expect(
        members.find((m: { user: { email: string } }) => m.user.email === "carol@example.com"),
      ).toMatchObject({
        role: "member",
        source: "idp",
      });
      // IdP-owned memberships cannot be removed by hand...
      const carolId = (await call(carol, "GET", "/api/me")).body.id;
      expect((await call(admin, "DELETE", `/api/teams/${teamId}/members/${carolId}`)).status).toBe(
        409,
      );
      // ...they follow the IdP instead.
      await h.login({ subject: "4", email: "carol@example.com", groups: [] });
      members = (await call(admin, "GET", `/api/teams/${teamId}/members`)).body;
      expect(
        members.some((m: { user: { email: string } }) => m.user.email === "carol@example.com"),
      ).toBe(false);
    });
  });

  describe("personal booking flow", () => {
    let eventTypeId: string;

    it("creates an event type with a public booking path", async () => {
      const res = await call(ada, "POST", "/api/event-types", {
        slug: "intro",
        title: "Intro call",
        durationMinutes: 60,
        minimumNoticeMinutes: 0,
      });
      expect(res.status).toBe(201);
      expect(res.body.bookingPath).toBe("/ada/intro");
      eventTypeId = res.body.id;
      const page = await call(undefined, "GET", "/api/public/users/ada");
      expect(page.body.eventTypes).toHaveLength(1);
      expect(JSON.stringify(page.body)).not.toContain("ada@example.com");
    });

    it("offers slots from the default 09:00-17:00 schedule", async () => {
      expect(await slotsFor(eventTypeId)).toEqual([
        "09:00",
        "10:00",
        "11:00",
        "12:00",
        "13:00",
        "14:00",
        "15:00",
        "16:00",
      ]);
    });

    it("books a slot, gives it a unique video link and removes it from availability", async () => {
      const res = await book(eventTypeId, "10:00");
      expect(res.status).toBe(201);
      expect(res.body.status).toBe("accepted");
      expect(await slotsFor(eventTypeId)).not.toContain("10:00");
      const mine = await call(ada, "GET", "/api/bookings");
      expect(mine.body).toHaveLength(1);
      expect(mine.body[0].location.value).toMatch(/^https:\/\/kmeet\.example\/[0-9a-f-]{36}$/);
      expect(h.events.at(-1)).toMatchObject({ type: "created" });
    });

    it("refuses double booking, also under concurrency", async () => {
      expect((await book(eventTypeId, "10:00")).status).toBe(409);
      const race = await Promise.all([
        book(eventTypeId, "14:00", "a@x.io"),
        book(eventTypeId, "14:00", "b@x.io"),
        book(eventTypeId, "14:00", "c@x.io"),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    });

    it("lets the attendee view, reschedule and cancel with the manage token only", async () => {
      const created = await book(eventTypeId, "11:00");
      const { uid, manageToken } = created.body;
      expect((await call(undefined, "GET", `/api/public/bookings/${uid}?token=wrong`)).status).toBe(
        404,
      );
      const view = (
        await call(undefined, "GET", `/api/public/bookings/${uid}?token=${manageToken}`)
      ).body;
      expect(view.hosts).toEqual([{ name: "Ada", image: null }]);
      expect(view.bookingPath).toBe("/ada/intro");

      const moved = await call(undefined, "POST", "/api/public/bookings", {
        eventTypeId,
        start: at("12:00"),
        rescheduleUid: uid,
        manageToken,
      });
      expect(moved.status).toBe(201);
      const slots = await slotsFor(eventTypeId);
      expect(slots).toContain("11:00");
      expect(slots).not.toContain("12:00");
      expect(h.events.at(-1)).toMatchObject({ type: "rescheduled" });
      // The attendee carries over and the old token no longer works.
      expect(
        (
          await call(
            undefined,
            "GET",
            `/api/public/bookings/${moved.body.uid}?token=${moved.body.manageToken}`,
          )
        ).body.attendee.name,
      ).toBe("Guest");
      expect(
        (
          await call(undefined, "POST", `/api/public/bookings/${uid}/cancel`, {
            token: manageToken,
          })
        ).status,
      ).toBe(409);

      const cancel = await call(
        undefined,
        "POST",
        `/api/public/bookings/${moved.body.uid}/cancel`,
        { token: moved.body.manageToken },
      );
      expect(cancel.status).toBe(204);
      expect(await slotsFor(eventTypeId)).toContain("12:00");
    });

    it("holds slots for bookings that need confirmation until the host decides", async () => {
      await call(ada, "PUT", `/api/event-types/${eventTypeId}`, {
        slug: "intro",
        title: "Intro call",
        durationMinutes: 60,
        minimumNoticeMinutes: 0,
        requiresConfirmation: true,
      });
      const res = await book(eventTypeId, "15:00");
      expect(res.body.status).toBe("pending");
      expect(await slotsFor(eventTypeId)).not.toContain("15:00");
      expect((await call(bob, "POST", `/api/bookings/${res.body.uid}/reject`, {})).status).toBe(
        403,
      );
      expect((await call(ada, "POST", `/api/bookings/${res.body.uid}/reject`, {})).status).toBe(
        204,
      );
      expect(await slotsFor(eventTypeId)).toContain("15:00");
    });
  });

  describe("team events", () => {
    let teamId: string;
    let adaId: string;
    let bobId: string;

    beforeAll(async () => {
      adaId = (await call(ada, "GET", "/api/me")).body.id;
      bobId = (await call(bob, "GET", "/api/me")).body.id;
      teamId = (await call(admin, "POST", "/api/teams", { slug: "support", name: "Support" })).body
        .id;
      for (const id of [adaId, bobId])
        await call(admin, "PUT", `/api/teams/${teamId}/members/${id}`, { role: "member" });
    });

    it("only lets team managers create team events, with members as hosts", async () => {
      const input = {
        slug: "demo",
        title: "Demo",
        durationMinutes: 30,
        teamId,
        schedulingType: "round_robin",
        hosts: [],
      };
      expect(
        (
          await call(ada, "POST", "/api/event-types", {
            ...input,
            hosts: [{ userId: adaId, role: "pooled" }],
          })
        ).status,
      ).toBe(403);
      expect((await call(admin, "POST", "/api/event-types", input)).status).toBe(400);
    });

    it("round robin spreads simultaneous bookings across free hosts", async () => {
      const res = await call(admin, "POST", "/api/event-types", {
        slug: "demo",
        title: "Demo",
        durationMinutes: 30,
        minimumNoticeMinutes: 0,
        teamId,
        schedulingType: "round_robin",
        hosts: [
          { userId: adaId, role: "pooled" },
          { userId: bobId, role: "pooled" },
        ],
      });
      expect(res.status).toBe(201);
      expect(res.body.bookingPath).toBe("/team/support/demo");
      const id = res.body.id;
      // Ada is busy at 10:00 with her personal intro call, so Bob takes it.
      const first = await book(id, "10:00", "r1@x.io");
      expect(first.status).toBe(201);
      expect(await slotsFor(id)).not.toContain("10:00");

      const a = await book(id, "16:00", "r2@x.io");
      const b = await book(id, "16:00", "r3@x.io");
      expect([a.status, b.status]).toEqual([201, 201]);
      expect((await book(id, "16:00", "r4@x.io")).status).toBe(409);
      const hosts = async (cookie: string) =>
        (await call(cookie, "GET", "/api/bookings")).body.filter((x: { startAt: string }) =>
          x.startAt.includes("T16:00"),
        );
      expect((await hosts(ada)).length + (await hosts(bob)).length).toBe(2);
      expect((await hosts(ada)).length).toBe(1);
    });

    it("collective events need every host free", async () => {
      const res = await call(admin, "POST", "/api/event-types", {
        slug: "panel",
        title: "Panel",
        durationMinutes: 60,
        minimumNoticeMinutes: 0,
        teamId,
        schedulingType: "collective",
        hosts: [
          { userId: adaId, role: "fixed" },
          { userId: bobId, role: "fixed" },
        ],
      });
      const slots = await slotsFor(res.body.id);
      expect(slots).not.toContain("10:00"); // Ada and Bob both have a 10:00 booking
      expect(slots).toContain("09:00");
      const booked = await book(res.body.id, "09:00", "p@x.io");
      expect(booked.status).toBe(201);
      expect(
        (await call(bob, "GET", "/api/bookings")).body.some(
          (x: { uid: string }) => x.uid === booked.body.uid,
        ),
      ).toBe(true);
      expect(
        (await call(ada, "GET", "/api/bookings")).body.some(
          (x: { uid: string }) => x.uid === booked.body.uid,
        ),
      ).toBe(true);
    });
  });
});
