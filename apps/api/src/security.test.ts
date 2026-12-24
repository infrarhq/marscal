import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { safeReturnTo } from "./auth/routes.js";
import { currentStep, totpAt } from "./auth/totp.js";
import { CaldavClient } from "./calendars/caldav.js";
import { busyFromDocuments } from "./calendars/ical-busy.js";
import { checkUrl, publicFetch } from "./lib/public-fetch.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";

const day = { start: Date.parse("2026-11-02T00:00:00Z"), end: Date.parse("2026-11-03T00:00:00Z") };
const event = (body: string, extra = "") =>
  `BEGIN:VCALENDAR\r\n${extra}BEGIN:VEVENT\r\nUID:${Math.random()}\r\n${body}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
const starts = (list: { start: number }[]) => list.map((i) => new Date(i.start).toISOString());

describe("calendar data written by strangers", () => {
  const good = event("DTSTART:20261102T090000Z\r\nDTEND:20261102T100000Z");
  it("interrupts a rule that never ends and still reads the other events", async () => {
    const endless = event(
      "DTSTART:20200101T090000Z\r\nDTEND:20200101T100000Z\r\nRRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
    );
    let ticks = 0;
    const timer = setInterval(() => ticks++, 50);
    const busy = await busyFromDocuments([good, endless, good], day, "UTC");
    clearInterval(timer);
    expect(starts(busy)).toEqual(["2026-11-02T09:00:00.000Z", "2026-11-02T09:00:00.000Z"]);
    // The process kept working meanwhile.
    expect(ticks).toBeGreaterThan(5);
    const again = Date.now();
    await busyFromDocuments([endless], day, "UTC");
    expect(Date.now() - again).toBeLessThan(500);
  }, 15_000);

  it("keeps a time zone defined by one calendar out of the others", async () => {
    const fake =
      "BEGIN:VTIMEZONE\r\nTZID:Europe/Rome\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:-1000\r\nTZOFFSETTO:-1000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n";
    const at = "DTSTART;TZID=Europe/Rome:20261102T100000\r\nDTEND;TZID=Europe/Rome:20261102T110000";
    const busy = await busyFromDocuments([event(at, fake), event(at)], day, "UTC");
    expect(starts(busy)).toEqual(["2026-11-02T20:00:00.000Z", "2026-11-02T09:00:00.000Z"]);
  });
});

describe("requests to addresses people choose", () => {
  let server: Server;
  let origin: string;
  let hits: string[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
      if (req.url === "/big")
        return res
          .setHeader("content-encoding", "gzip")
          .end(gzipSync(Buffer.alloc(5 * 1024 * 1024)));
      if (req.url === "/away")
        return res.writeHead(302, { location: `http://localhost:${port()}/there` }).end();
      res.writeHead(500, { "content-type": "text/plain" }).end("internal secret");
    });
    const port = () => (server.address() as AddressInfo).port;
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${port()}`;
  });
  afterAll(() => server.close());

  it.each([
    "http://localhost/",
    "http://localhost./",
    "http://postgres:5432/",
    "http://db.internal/",
    "http://127.1/",
    "http://10.0.0.1/",
    "http://100.64.0.1/",
    "http://169.254.169.254/",
    "http://[::]/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fd00::1]/",
    "ftp://example.com/",
    "http://user:pw@example.com/",
  ])("refuses %s", (url) => {
    expect(() => checkUrl(url)).toThrow();
  });

  it("checks the resolved address, not only the name", async () => {
    // A public name that points to loopback.
    hits = [];
    await expect(publicFetch()(origin.replace("127.0.0.1", "localtest.me"))).rejects.toThrow();
    expect(hits).toEqual([]);
  });

  it("limits the answer after decompression and keeps passwords from other origins", async () => {
    await expect(
      publicFetch({ allowPrivate: true, maxBytes: 1024 * 1024 })(`${origin}/big`),
    ).rejects.toThrow("too large");
    hits = [];
    await publicFetch({ allowPrivate: true })(`${origin}/away`, {
      headers: { authorization: "Basic secret" },
    });
    expect(hits).toEqual(["GET /away Basic secret", "GET /there "]);
  });

  it("reaches no private calendar server when that is off, and never repeats an answer", async () => {
    const creds = { serverUrl: origin, username: "a", password: "b" };
    hits = [];
    await expect(new CaldavClient(creds).listCalendars()).rejects.toThrow("publicly reachable");
    expect(hits).toEqual([]);
    const err = await new CaldavClient(creds, true).listCalendars().catch((e: Error) => e);
    expect(String(err)).not.toContain("secret");
  });
});

describe("return addresses", () => {
  it.each(["/\t/evil.com", "/\n/evil.com", "/\\evil.com", "//evil.com", "https://evil.com"])(
    "refuses %j",
    (value) => expect(safeReturnTo(value)).toBe("/"),
  );
  it("keeps a path with a query", () =>
    expect(safeReturnTo("/app/bookings?tab=past#x")).toBe("/app/bookings?tab=past#x"));
});

describe.skipIf(!(await databaseAvailable()))("access", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h?.close());
  const as = (cookie: string) => client(h, cookie);

  it("counts parallel second factor guesses one by one", async () => {
    const email = "mfa@example.com";
    const post = (url: string, payload: object, cookies = {}) =>
      h.app.inject({ method: "POST", url, payload, cookies });
    const signIn = async () => {
      await h.db.query("DELETE FROM login_codes");
      await post("/api/auth/email/start", { email });
      const code = h.mailer.sent.at(-1)?.subject.match(/\d{6}/)?.[0];
      return post("/api/auth/email/verify", { email, code });
    };
    const cookie = (await signIn()).cookies.find((c) => c.name === "marscal_session")?.value;
    const api = as(cookie as string);
    const setup = await api("POST", "/api/me/totp/setup", {});
    const secret = setup.body.secret as string;
    const step = currentStep();
    await api("POST", "/api/me/totp/confirm", { code: totpAt(secret, step - 1) });
    const mfa = (await signIn()).cookies.find((c) => c.name === "marscal_mfa")?.value as string;
    const right = totpAt(secret, step + 1);
    const wrong = right === "000000" ? "111111" : "000000";
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        post("/api/auth/mfa/code", { code: wrong }, { marscal_mfa: mfa }),
      ),
    );
    expect(answers.filter((a) => a.statusCode === 400)).toHaveLength(4);
    const late = await post("/api/auth/mfa/code", { code: right }, { marscal_mfa: mfa });
    expect(late.json().error).toBe("too_many_attempts");
  });

  it("links a provisioned account only to a verified address", async () => {
    await h.db.query(
      "INSERT INTO users (auth_kind, email, name, username) VALUES ('sso', 'scim@example.com', 'Scim', 'scim')",
    );
    await expect(
      h.login({ subject: "stranger", email: "scim@example.com", emailVerified: false }),
    ).rejects.toThrow();
    const { rows } = await h.db.query(
      "SELECT oidc_subject FROM users WHERE email = 'scim@example.com'",
    );
    expect(rows[0].oidc_subject).toBeNull();
  });

  it("keeps team admins from changing owners or their own role", async () => {
    const id = async (cookie: string) => (await as(cookie)("GET", "/api/me")).body.id as string;
    const root = await h.login({ subject: "root2", email: "root2@example.com" });
    await h.db.query("UPDATE users SET is_admin = true WHERE email = 'root2@example.com'");
    const owner = await h.login({ subject: "owner", email: "owner@example.com" });
    const admin = await h.login({ subject: "tadmin", email: "tadmin@example.com" });
    const [ownerId, adminId] = [await id(owner), await id(admin)];
    await h.db.query("UPDATE users SET is_admin = false WHERE id = ANY($1)", [[ownerId, adminId]]);
    const team = await as(root)("POST", "/api/teams", { name: "Sales", slug: "sales-sec" });
    const members = `/api/teams/${team.body.id}/members`;
    expect((await as(root)("PUT", `${members}/${ownerId}`, { role: "owner" })).status).toBe(204);
    expect((await as(owner)("PUT", `${members}/${adminId}`, { role: "admin" })).status).toBe(204);
    expect((await as(admin)("PUT", `${members}/${ownerId}`, { role: "member" })).status).toBe(403);
    expect((await as(admin)("DELETE", `${members}/${ownerId}`)).status).toBe(403);
    expect((await as(admin)("PUT", `${members}/${adminId}`, { role: "admin" })).status).toBe(403);
  });

  it("uses the address the proxy saw, and records changes whatever is forwarded", async () => {
    const cookie = await h.login({ subject: "ip", email: "ip@example.com" });
    await h.db.query("UPDATE users SET is_admin = true WHERE email = 'ip@example.com'");
    const call = (forwarded: string) =>
      h.app.inject({
        method: "POST",
        url: "/api/teams",
        payload: { name: "Ip", slug: `ip-${Math.random().toString(36).slice(2, 8)}` },
        cookies: { marscal_session: cookie },
        headers: { "x-forwarded-for": forwarded },
      });
    expect((await call("1.2.3.4, 203.0.113.9")).statusCode).toBeLessThan(300);
    expect((await call("not-an-address")).statusCode).toBeLessThan(300);
    const { rows } = await h.db.query(
      "SELECT host(ip) AS ip FROM audit_log WHERE action = 'team.create' ORDER BY id DESC LIMIT 2",
    );
    expect(rows.map((r) => r.ip)).toEqual([null, "203.0.113.9"]);
  });
});

describe.skipIf(!(await databaseAvailable()))("slow calendars", () => {
  it("holds no database connection while a booking waits for them", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let slow = false;
    let waiting = 0;
    const h = await createHarness({
      calendarClientFactory: () => ({
        listCalendars: async () => [{ externalId: "c", name: "C", color: null, readOnly: false }],
        busy: async () => {
          if (slow) {
            waiting++;
            await gate;
          }
          return [];
        },
        events: async () => [],
        createEvent: async () => "e",
        deleteEvent: async () => {},
      }),
    });
    try {
      const cookie = await h.login({ subject: "host", email: "host@example.com" });
      const api = client(h, cookie);
      expect(
        (
          await api("POST", "/api/calendars/caldav", {
            serverUrl: "https://dav.example.com",
            username: "a",
            password: "b",
          })
        ).status,
      ).toBe(201);
      const created = await api("POST", "/api/event-types", {
        title: "Intro",
        slug: "intro",
        durationMinutes: 30,
      });
      slow = true;
      const monday = upcomingMonday();
      const bookings = Array.from({ length: 12 }, (_, i) =>
        h.app.inject({
          method: "POST",
          url: "/api/public/bookings",
          payload: {
            eventTypeId: created.body.id,
            start: `${monday}T${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}:00Z`,
            attendee: { name: "G", email: `g${i}@example.com`, timezone: "UTC" },
          },
        }),
      );
      const all = Promise.all(bookings);
      while (waiting < 12) await new Promise((r) => setTimeout(r, 20));
      expect((h.db as pg.Pool).waitingCount).toBe(0);
      expect((await h.db.query("SELECT 1 AS ok")).rows[0].ok).toBe(1);
      release();
      expect((await all).map((r) => r.statusCode)).toEqual(Array(12).fill(201));
    } finally {
      release();
      await h.close();
    }
  }, 20_000);
});
