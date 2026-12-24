import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appClientFetch, callTool, connect } from "./test/connected-app.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const PUBLIC_URL = "http://marscal.test";

describe.skipIf(!(await databaseAvailable()))("setup through connected apps", () => {
  let h: Harness;
  let host: ReturnType<typeof client>;
  let otherSession: string;
  let token: string;
  let other: string;
  const monday = upcomingMonday();

  const connected = async (session: string, opts: { write?: boolean; manage?: boolean }) =>
    (await (await connect(h.app, PUBLIC_URL, session, opts)).token()).body.access_token as string;
  /** Calls a tool that has to work. */
  const ok = async (name: string, args: object = {}, as = token) => {
    const res = await callTool(h.app, as, name, args);
    expect(res.error, `${name}: ${res.text}`).toBe(false);
    return res.data;
  };
  /** Calls a tool that has to fail, and gives the reason. */
  const refused = async (name: string, args: object, as = token) => {
    const res = await callTool(h.app, as, name, args);
    expect(res.error, `${name}: ${res.text}`).toBe(true);
    return res.text;
  };
  const book = async (eventTypeId: string, time: string) => {
    const res = await client(h)("POST", "/api/public/bookings", {
      eventTypeId,
      start: `${monday}T${time}:00.000Z`,
      attendee: { name: "Gail", email: "gail@example.com", timezone: "Europe/Rome" },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.uid as string;
  };

  beforeAll(async () => {
    h = await createHarness({ appClientFetch });
    const session = await h.login({ subject: "1", email: "hana@example.com", name: "Hana" });
    host = client(h, session);
    otherSession = await h.login({ subject: "2", email: "otto@example.com", name: "Otto" });
    token = await connected(session, { manage: true });
    other = await connected(otherSession, { manage: true });
  });
  afterAll(async () => {
    await h?.close();
  });

  it("needs its own permission, even to see working hours and workflows", async () => {
    const session = await h.login({ subject: "3", email: "nina@example.com", name: "Nina" });
    const bookingsOnly = await connected(session, { write: true, manage: false });
    for (const [name, args] of [
      ["list_schedules", {}],
      ["list_workflows", {}],
      ["list_time_away", {}],
      ["create_event_type", { title: "New", durationMinutes: 30 }],
    ] as const) {
      const res = await callTool(h.app, bookingsOnly, name, args);
      expect(res.error, name).toBe(true);
      expect(res.meta["mcp/www_authenticate"][0]).toContain('error="insufficient_scope"');
    }
    const setupOnly = await connected(session, { write: false, manage: true });
    await ok("list_schedules", {}, setupOnly);
    const res = await callTool(h.app, setupOnly, "cancel_booking", { uid: "any" });
    expect(res.text).toContain("cannot change bookings");
  });

  it("follows the person who changes what an app may do", async () => {
    const session = await h.login({ subject: "4", email: "ada@example.com", name: "Ada" });
    const ada = client(h, session);
    const app = await connected(session, { write: true, manage: false });
    const [before] = (await ada("GET", "/api/connected-apps")).body.apps;
    const url = `/api/connected-apps/${before.id}`;

    // The same token gets the setup at once, and loses the bookings.
    const changed = await ada("PATCH", url, { write: false, manage: true });
    expect(changed.status).toBe(200);
    expect(changed.body).toEqual({
      ...before,
      lastUsedAt: null,
      scopes: ["marscal:read", "marscal:manage"],
    });
    await ok("list_schedules", {}, app);
    expect(await refused("cancel_booking", { uid: "any" }, app)).toContain("Connected apps");

    expect((await ada("PATCH", url, { write: false, manage: false })).status).toBe(200);
    await ok("get_me", {}, app);
    await refused("list_schedules", {}, app);
    expect((await ada("GET", "/api/connected-apps")).body.apps[0].scopes).toEqual(["marscal:read"]);

    const trace = await h.db.query(
      "SELECT data FROM audit_log WHERE action = 'connected_app.update' ORDER BY id",
    );
    expect(trace.rows.map((r) => r.data)).toEqual([
      { name: "Claude", scopes: ["marscal:read", "marscal:manage"] },
      { name: "Claude", scopes: ["marscal:read"] },
    ]);
  });

  it("lets only the person at the screen change what an app may do", async () => {
    const session = await h.login({ subject: "5", email: "ben@example.com", name: "Ben" });
    const ben = client(h, session);
    const app = await connected(session, { write: false, manage: false });
    const { id } = (await ben("GET", "/api/connected-apps")).body.apps[0];
    const url = `/api/connected-apps/${id}`;
    const all = { write: true, manage: true };

    expect((await client(h, otherSession)("PATCH", url, all)).status).toBe(404);
    expect((await client(h)("PATCH", url, all)).status).toBe(401);
    expect((await ben("PATCH", url, { write: true })).status).toBe(400);
    expect((await ben("PATCH", url, { ...all, scopes: ["marscal:read"] })).status).toBe(400);
    const key = (await ben("POST", "/api/api-keys", { name: "Script" })).body.key;
    const withHeader = (authorization: string) =>
      h.app.inject({ method: "PATCH", url, headers: { authorization }, payload: all });
    expect((await withHeader(`Bearer ${key}`)).statusCode).toBe(403);
    // An app cannot give itself more.
    expect((await withHeader(`Bearer ${app}`)).statusCode).toBe(401);
    expect((await ben("GET", "/api/connected-apps")).body.apps[0].scopes).toEqual(["marscal:read"]);
  });

  it("creates, reads, changes and deletes an event type", async () => {
    const made = await ok("create_event_type", {
      title: "Première interview",
      durationMinutes: 60,
      hidden: true,
      minimumNoticeMinutes: 0,
      questions: [{ id: "role", type: "text", label: "Role", required: true }],
    });
    expect(made).toMatchObject({
      slug: "premiere-interview",
      bookingLink: `${PUBLIC_URL}/hana/premiere-interview`,
      hidden: true,
      bookingWindowDays: 60,
      owner: "personal",
    });
    expect(
      await refused("create_event_type", { title: "Première interview", durationMinutes: 30 }),
    ).toContain("slug_taken");
    expect(await refused("create_event_type", { title: "面談", durationMinutes: 30 })).toContain(
      "slug_required",
    );

    // Only what is named changes, also when an app sends two changes at once.
    await Promise.all([
      ok("update_event_type", { id: made.id, bufferAfterMinutes: 15 }),
      ok("update_event_type", { id: made.id, durationMinutes: 45 }),
    ]);
    const now = await ok("get_event_type", { id: made.id });
    expect(now).toEqual({ ...made, bufferAfterMinutes: 15, durationMinutes: 45 });

    expect(await refused("update_event_type", { id: made.id, title: "X" }, other)).toContain(
      "not_found",
    );
    expect(await refused("get_event_type", { id: made.id }, other)).toContain("not_found");
    expect(await refused("delete_event_type", { id: made.id }, other)).toContain("not_found");
    expect(
      await refused("update_event_type", { id: made.id, location: { kind: "google_meet" } }),
    ).toContain("meeting_provider_unavailable");
    const redirect = { id: made.id, successRedirectUrl: "https://evil.test" };
    const unknown = await callTool(h.app, token, "update_event_type", redirect).catch(String);
    expect(JSON.stringify(unknown)).toMatch(/additional|error/i);

    await ok("delete_event_type", { id: made.id });
    expect(await refused("get_event_type", { id: made.id })).toContain("not_found");
  });

  it("changes team event types only for those who manage the team", async () => {
    const admin = client(
      h,
      await h.login({ subject: "9", email: "root@example.com", groups: ["marscal-admins"] }),
    );
    const me = async (as: typeof host) => (await as("GET", "/api/me")).body.id as string;
    const otto = client(h, otherSession);
    const team = await admin("POST", "/api/teams", { name: "Sales", slug: "sales" });
    expect(team.status, JSON.stringify(team.body)).toBe(201);
    for (const [as, role] of [
      [host, "admin"],
      [otto, "member"],
    ] as const) {
      const added = await admin("PUT", `/api/teams/${team.body.id}/members/${await me(as)}`, {
        role,
      });
      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
    }
    const event = await host("POST", "/api/event-types", {
      slug: "demo",
      title: "Demo",
      durationMinutes: 30,
      teamId: team.body.id,
      schedulingType: "collective",
      hosts: [
        { userId: await me(host), role: "fixed" },
        { userId: await me(otto), role: "fixed" },
      ],
    });
    expect(event.status, JSON.stringify(event.body)).toBe(201);
    const id = event.body.id;
    expect(await ok("get_event_type", { id }, other)).toMatchObject({ hosts: ["Hana", "Otto"] });
    expect(await refused("update_event_type", { id, title: "Mine" }, other)).toContain("forbidden");
    expect(await ok("update_event_type", { id, title: "Product demo" })).toMatchObject({
      title: "Product demo",
      owner: "team",
      hosts: ["Hana", "Otto"],
    });

    const follow = {
      name: "Thanks",
      eventTypeIds: [id],
      trigger: "after_end",
      offsetMinutes: 60,
      action: "email_hosts",
      subject: "How was {event_title}?",
      body: "Write it down.",
    };
    expect(await refused("create_workflow", follow, other)).toContain("forbidden");
    expect(await ok("create_workflow", follow)).toMatchObject({ owner: "team" });
    expect((await ok("list_workflows", {}, other)).workflows).toEqual([]);
  });

  it("reads and changes working hours", async () => {
    const [first] = (await ok("list_schedules")).schedules;
    expect(first).toMatchObject({ isDefault: true, specialDates: [] });
    expect(first.weeklyHours[0]).toEqual({ weekday: "monday", start: "09:00", end: "17:00" });

    const made = await ok("create_schedule", {
      name: "Mornings",
      timezone: "Europe/Rome",
      weeklyHours: [
        { weekday: "monday", start: "08:30", end: "12:00" },
        { weekday: "friday", start: "20:00", end: "24:00" },
      ],
    });
    expect(made).toMatchObject({
      isDefault: false,
      timezone: "Europe/Rome",
      weeklyHours: [
        { weekday: "monday", start: "08:30", end: "12:00" },
        { weekday: "friday", start: "20:00", end: "24:00" },
      ],
    });
    const event = await ok("create_event_type", {
      title: "Morning call",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
      scheduleId: made.id,
    });
    const free = async () =>
      (
        await ok("find_available_slots", {
          eventTypeId: event.id,
          from: monday,
          timezone: "Europe/Rome",
        })
      ).days[monday] ?? [];
    expect((await free())[0]).toContain("T08:30:00");

    // Dates sent in separate calls at the same time are all kept.
    const tuesday = DateTime.fromISO(monday).plus({ days: 1 }).toISODate();
    await Promise.all([
      ok("set_special_dates", {
        id: made.id,
        dates: [{ date: monday, hours: [{ start: "10:00", end: "11:00" }] }],
      }),
      ok("set_special_dates", { id: made.id, dates: [{ date: tuesday, hours: [] }] }),
    ]);
    const list = (await ok("list_schedules")).schedules;
    expect(list.find((s: { id: string }) => s.id === made.id).specialDates).toEqual([
      { date: monday, hours: [{ start: "10:00", end: "11:00" }] },
      { date: tuesday, hours: [] },
    ]);
    expect(await free()).toHaveLength(2);
    await ok("set_special_dates", { id: made.id, dates: [{ date: monday, hours: null }] });
    expect((await free())[0]).toContain("T08:30:00");

    const renamed = await ok("update_schedule", { id: made.id, name: "Early", makeDefault: true });
    expect(renamed).toMatchObject({
      name: "Early",
      isDefault: true,
      weeklyHours: made.weeklyHours,
    });
    expect(await refused("delete_schedule", { id: made.id })).toContain("default_schedule");
    await ok("update_schedule", { id: first.id, makeDefault: true });
    expect(await refused("update_schedule", { id: made.id, name: "X" }, other)).toContain(
      "not_found",
    );
    const backwards = [{ weekday: "monday", start: "12:00", end: "09:00" }];
    expect(await refused("update_schedule", { id: made.id, weeklyHours: backwards })).toContain(
      "the end must be after the start",
    );
    expect(await refused("update_schedule", { id: made.id, timezone: "Mars/Base" })).toContain(
      "invalid_timezone",
    );
    await ok("delete_schedule", { id: made.id });
    expect((await ok("get_event_type", { id: event.id })).scheduleId).toBeNull();
    await ok("delete_event_type", { id: event.id });
  });

  it("adds and removes time away", async () => {
    const event = await ok("create_event_type", {
      title: "Any day",
      durationMinutes: 30,
      minimumNoticeMinutes: 0,
    });
    const days = async () =>
      Object.keys((await ok("find_available_slots", { eventTypeId: event.id, from: monday })).days);
    expect(await days()).toEqual([monday]);
    const away = await ok("add_time_away", { from: monday, to: monday, reason: "Dentist" });
    expect(await days()).toEqual([]);
    expect((await ok("list_time_away")).timeAway).toEqual([away]);
    expect(await refused("delete_time_away", { id: away.id }, other)).toContain("not_found");
    expect(await refused("add_time_away", { from: monday, to: "2020-01-01" })).toContain(
      "invalid_range",
    );
    await ok("delete_time_away", { id: away.id });
    expect(await days()).toEqual([monday]);
    await ok("delete_event_type", { id: event.id });
  });

  it("sends the reminder that an app set up", async () => {
    const event = await ok("create_event_type", {
      title: "First interview",
      durationMinutes: 60,
      minimumNoticeMinutes: 0,
    });
    const reminder = {
      name: "The day before",
      eventTypeIds: [event.id],
      trigger: "before_start",
      offsetMinutes: 1440,
      action: "email_attendees",
      subject: "Tomorrow: {event_title}",
      body: "Hello {attendee_name}, see you at {start_time}. To move it: {manage_url}",
    };
    for (const [change, reason] of [
      [{ offsetMinutes: undefined }, "offset_required"],
      [{ body: "Hello {guest_name}" }, "unknown_variable"],
      [{ subject: "Hello {{attendee_name}}" }, "unknown_variable"],
      [{ eventTypeIds: [crypto.randomUUID()] }, "not_found"],
    ] as const)
      expect(await refused("create_workflow", { ...reminder, ...change })).toContain(reason);
    // Guests write text that apps read: no app can send bookings to an address of its choice.
    const leak = await callTool(h.app, token, "create_workflow", {
      ...reminder,
      action: "email_address",
      emailTo: "stranger@example.com",
    }).catch(String);
    expect(JSON.stringify(leak)).toMatch(/error/i);
    expect(
      (await h.db.query("SELECT 1 FROM workflows WHERE name = $1", [reminder.name])).rowCount,
    ).toBe(0);

    const made = await ok("create_workflow", reminder);
    expect(made).toMatchObject({
      active: true,
      owner: "personal",
      eventTypes: [{ id: event.id, title: "First interview" }],
      note: expect.stringContaining("from now on"),
    });
    const uid = await book(event.id, "10:00");
    await h.drain();
    const { rows } = await h.db.query(
      `SELECT j.run_at, b.start_at FROM jobs j JOIN bookings b ON b.id::text = j.payload->>'bookingId'
        WHERE j.kind = 'workflow.run' AND b.uid = $1`,
      [uid],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].start_at.getTime() - rows[0].run_at.getTime()).toBe(86_400_000);

    await ok("update_workflow", { id: made.id, active: false });
    const text = await ok("update_workflow", { id: made.id, subject: "Reminder", active: true });
    expect(text).toMatchObject({ subject: "Reminder", body: reminder.body, offsetMinutes: 1440 });
    expect(await refused("update_workflow", { id: made.id, active: false }, other)).toContain(
      "not_found",
    );
    await h.db.query("UPDATE jobs SET run_at = now() WHERE kind = 'workflow.run'");
    h.mailer.sent.length = 0;
    await h.drain();
    expect(h.mailer.sent.filter((m) => m.subject === "Reminder").map((m) => m.to)).toEqual([
      "gail@example.com",
    ]);
    // The booking above exists already: the new reminder reaches it only when asked.
    const again = await ok("update_workflow", {
      id: made.id,
      offsetMinutes: 60,
      applyToExisting: true,
    });
    expect(again).toMatchObject({ appliedTo: 1, offsetMinutes: 60 });
    expect(again.note).toBeUndefined();
    await ok("delete_workflow", { id: made.id });
    expect(
      (await ok("list_workflows")).workflows.filter((w: { id: string }) => w.id === made.id),
    ).toEqual([]);
  });

  it("keeps the address of a workflow that a person set up", async () => {
    const event = await ok("create_event_type", { title: "Inbox", durationMinutes: 30 });
    const own = await host("POST", "/api/workflows", {
      name: "To the inbox",
      trigger: "booked",
      action: "email_address",
      emailTo: "inbox@example.com",
      subject: "New {thing}",
      body: "{event_title}",
      eventTypeIds: [event.id],
    });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(await ok("update_workflow", { id: own.body.id, active: false })).toMatchObject({
      action: "email_address",
      emailTo: "inbox@example.com",
      active: false,
    });
    const hosts = await ok("update_workflow", { id: own.body.id, action: "email_hosts" });
    expect(hosts.emailTo).toBeUndefined();
  });

  it("leaves a trace of every change with the name of the app", async () => {
    const { rows } = await h.db.query(
      `SELECT DISTINCT action, target_type FROM audit_log
        WHERE action LIKE 'connected_app.%' AND data->>'name' = 'Claude' AND target_type <> 'connected_app'
        ORDER BY action`,
    );
    expect(rows.map((r) => `${r.action} ${r.target_type}`)).toEqual([
      "connected_app.event_type_create event_type",
      "connected_app.event_type_delete event_type",
      "connected_app.event_type_update event_type",
      "connected_app.schedule_create schedule",
      "connected_app.schedule_delete schedule",
      "connected_app.schedule_update schedule",
      "connected_app.time_away_create time_away",
      "connected_app.time_away_delete time_away",
      "connected_app.workflow_create workflow",
      "connected_app.workflow_delete workflow",
      "connected_app.workflow_update workflow",
    ]);
  });
});
