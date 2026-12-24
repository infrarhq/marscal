// The service part and the server part of the logs: redaction at the source, the bounded memory,
// the internal endpoint, and the collection the relay sends with a bug report. Fitted from
// Infrar's Node reference tests.

import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boundLogs, collectReportLogs, parseLogServices } from "./collect-logs.js";
import {
  createSessionLogs,
  currentSession,
  isInternalAddress,
  REPORT_SESSION_HEADER,
  redact,
  runWithSession,
  sessionHeaders,
} from "./service-logs.js";

const SECRET = "sk_EXAMPLE00000000000_in_a_log_0123456789";
const SESSION = "Ses5ion_ABCDEFGHIJKLmnop";
// A card number that passes the Luhn check, built from parts so no scanner reads it as one.
const CARD = ["4111", "1111", "1111", "1111"].join(" ");

describe("redaction at the source", () => {
  it("removes credentials, bearer tokens, cookies, emails and card numbers", () => {
    const cases: Array<[string, string]> = [
      ["Authorization: Bearer abcdefghijklmnop", "Authorization: [redacted]"],
      ["sent bearer abcdefghijklmnop to billing", "sent bearer [redacted] to billing"],
      ["Cookie: sid=abc; theme=dark", "Cookie: [redacted]"],
      ["set-cookie=sid=abc", "set-cookie=[redacted]"],
      ["password=hunter22 user=7", "password=[redacted] user=7"],
      ['{"api_key":"abc123def","id":4}', '{"api_key":"[redacted]","id":4}'],
      ["client_secret: s3cr3t", "client_secret: [redacted]"],
      ["mail ada@example.com failed", "mail [redacted email] failed"],
      [`charged ${CARD} ok`, "charged [redacted card] ok"],
      ["postgres://app:pw@db:5432/app", "postgres://[redacted]@db:5432/app"],
      [`key ${SECRET}`, "key [redacted]"],
      ["jwt eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl", "jwt [redacted]"],
      ["api key mcal_0123456789abcdef used", "api key [redacted] used"],
    ];
    for (const [input, expected] of cases) expect(redact(input), input).toBe(expected);
  });

  it("keeps ids and times that only look like numbers, and cuts long lines", () => {
    expect(redact("order 1234567890123 at 2026-11-03")).toBe("order 1234567890123 at 2026-11-03");
    const line = redact("x".repeat(5000));
    expect(line.length).toBeLessThanOrEqual(2000);
    expect(line.endsWith("[line cut]")).toBe(true);
  });
});

describe("the bounded memory", () => {
  it("keeps lines only for a request that carries an id", () => {
    const logs = createSessionLogs({ service: "api", secretKey: SECRET });
    logs.record("info", "no session: not kept");
    runWithSession(SESSION, () => logs.record("error", "boom for ada@example.com"));
    runWithSession("not an id!", () => logs.record("info", "not kept either"));
    expect(logs.linesFor(SESSION).map((l) => [l.level, l.msg])).toEqual([
      ["error", "boom for [redacted email]"],
    ]);
    expect(logs.size).toBe(1);
  });

  it("keeps the newest lines of a session within its limit", () => {
    const logs = createSessionLogs({ secretKey: SECRET, maxLinesPerSession: 3 });
    for (let i = 1; i <= 5; i += 1) logs.record("info", `line ${i}`, { session: SESSION });
    expect(logs.linesFor(SESSION).map((l) => l.msg)).toEqual(["line 3", "line 4", "line 5"]);
  });

  it("forgets a session after its retention, and the oldest past the session limit", () => {
    let now = 1_000_000;
    const logs = createSessionLogs({
      secretKey: SECRET,
      retentionSeconds: 60,
      maxSessions: 2,
      now: () => now,
    });
    logs.record("info", "first", { session: SESSION });
    now += 61_000;
    expect(logs.linesFor(SESSION)).toEqual([]);
    logs.record("info", "a", { session: "aaaaaaaaaaaaaaaa" });
    logs.record("info", "b", { session: "bbbbbbbbbbbbbbbb" });
    logs.record("info", "c", { session: "cccccccccccccccc" });
    expect(logs.size).toBe(2);
    expect(logs.linesFor("aaaaaaaaaaaaaaaa")).toEqual([]);
  });

  it("stays within its total bytes", () => {
    const logs = createSessionLogs({ secretKey: SECRET, maxTotalBytes: 4000 });
    for (let i = 0; i < 20; i += 1)
      logs.record("info", "y".repeat(500), {
        session: `session-number-${String(i).padStart(4, "0")}`,
      });
    expect(logs.size).toBeLessThanOrEqual(8);
  });

  it("follows the session across awaits and names it for outgoing calls", async () => {
    await runWithSession(SESSION, async () => {
      await Promise.resolve();
      expect(currentSession()).toBe(SESSION);
      expect(sessionHeaders()).toEqual({ [REPORT_SESSION_HEADER]: SESSION });
    });
    expect(sessionHeaders()).toEqual({});
  });
});

describe("the internal endpoint", () => {
  const logs = createSessionLogs({ service: "api", secretKey: SECRET });
  logs.record("warn", "slot refused", { session: SESSION });
  const ask = (overrides: Record<string, unknown> = {}) =>
    logs.handleLogsRequest({
      method: "GET",
      session: SESSION,
      authorization: `Bearer ${SECRET}`,
      remoteAddress: "10.0.3.7",
      ...overrides,
    });

  it("answers the lines of one id to the secret key on the internal network", () => {
    const answer = ask();
    expect(answer.status).toBe(200);
    const body = JSON.parse(answer.body);
    expect(body.service).toBe("api");
    expect(body.lines.map((l: { msg: string }) => l.msg)).toEqual(["slot refused"]);
  });

  it("refuses a wrong key, an outside address, a bad id and another method", () => {
    expect(ask({ authorization: "Bearer sk_EXAMPLE_wrong" }).status).toBe(401);
    expect(ask({ authorization: null }).status).toBe(401);
    expect(ask({ remoteAddress: "203.0.113.9" }).status).toBe(403);
    expect(ask({ session: "x" }).status).toBe(400);
    expect(ask({ method: "POST" }).status).toBe(405);
    const unset = createSessionLogs({ secretKey: "" });
    expect(
      unset.handleLogsRequest({ method: "GET", session: SESSION, remoteAddress: "127.0.0.1" })
        .status,
    ).toBe(503);
    for (const answer of [ask({ authorization: "Bearer nope" }), ask({ remoteAddress: "8.8.8.8" })])
      expect(answer.body.includes(SECRET)).toBe(false);
  });

  it("knows the private networks", () => {
    for (const a of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "::1",
      "fd00::1",
      "::ffff:10.0.0.1",
      "100.64.0.5",
    ])
      expect(isInternalAddress(a), a).toBe(true);
    for (const a of ["8.8.8.8", "172.32.0.1", "2001:db8::1", "", null])
      expect(isInternalAddress(a), String(a)).toBe(false);
  });
});

describe("collection for a bug report", () => {
  const billing = createSessionLogs({ service: "billing", secretKey: SECRET });
  let billingUrl = "";
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const answer = billing.handleLogsRequest({
      method: req.method,
      session: url.searchParams.get("session"),
      authorization: req.headers.authorization ?? null,
      remoteAddress: req.socket.remoteAddress ?? null,
    });
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body);
  });

  beforeAll(async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    billingUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    billing.record("error", "charge refused for ada@example.com", { session: SESSION });
  });
  afterAll(() => {
    server.close();
  });

  it("reads the services of INFRAR_FEEDBACK_LOG_SERVICES", () => {
    expect(
      parseLogServices("api=http://api:3000/, billing=http://billing:9000 bad nope=ftp://x"),
    ).toEqual([
      { name: "api", url: "http://api:3000" },
      { name: "billing", url: "http://billing:9000" },
    ]);
  });

  it("asks every service at once, reads its own lines directly, and names a silent one", async () => {
    const local = {
      service: "api",
      linesFor: () => [
        { t: new Date().toISOString(), level: "info", msg: "POST /api/bookings 409 12ms" },
      ],
    };
    const logs = await collectReportLogs({
      session: SESSION,
      services: [
        { name: "billing", url: billingUrl },
        { name: "mail", url: "http://127.0.0.1:1" },
      ],
      secretKey: SECRET,
      local,
    });
    expect(logs?.map((s) => s.service)).toEqual(["api", "billing", "mail"]);
    expect(logs?.[0]?.lines[0]?.msg).toBe("POST /api/bookings 409 12ms");
    expect(logs?.[1]?.lines[0]?.msg).toBe("charge refused for [redacted email]");
    expect(logs?.[2]?.lines[0]?.msg).toMatch(/^Infrar feedback: no lines from this service \(/);
    expect(
      await collectReportLogs({ session: "x", services: [], secretKey: SECRET, local }),
    ).toBeUndefined();
  });

  it("bounds the lines per service and the bytes per report, the oldest first", () => {
    const at = (s: number) => new Date(Date.UTC(2026, 10, 3, 10, 0, s)).toISOString();
    const sections = [
      {
        service: "api",
        lines: [1, 3, 5].map((s) => ({ t: at(s), level: "info", msg: `api ${s}` })),
        truncated: false,
      },
      {
        service: "billing",
        lines: [2, 4].map((s) => ({ t: at(s), level: "info", msg: `billing ${s}` })),
        truncated: false,
      },
    ];
    const perService = boundLogs(sections, { maxLinesPerService: 2 });
    expect(perService[0]?.lines.map((l) => l.msg)).toEqual(["api 3", "api 5"]);
    expect(perService[0]?.truncated).toBe(true);
    expect(perService[1]?.truncated).toBe(false);
    const small = boundLogs(sections, { maxBytesPerReport: 260 });
    const kept = small.flatMap((s) => s.lines.map((l) => l.msg));
    expect(kept).not.toContain("api 1");
    expect(kept).toContain("api 5");
  });
});
