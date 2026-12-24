// The relay against a fake Infrar on 127.0.0.1: the core, then the Fastify routes the widget
// calls (no database needed). Fitted from Infrar's Node reference tests.

import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TypedApp } from "../app.js";
import type { SessionUser } from "../auth/sessions.js";
import type { Config } from "../config.js";
import { createFeedbackRelay, verifyNotice } from "./relay.js";
import {
  createFeedbackLogs,
  feedbackRoutes,
  registerFeedbackLogs,
  withFeedbackLogger,
} from "./routes.js";

const SECRET = "sk_EXAMPLE00000000000_in_a_log_0123456789";
const CLIENT_ID = "7d0c8f4e-0b1a-4c5e-9a43-2f1c9d6e8b10";
const SESSION = "s3ss10n_0123456789abcdef";
const REPORT = { clientId: CLIENT_ID, kind: "bug", title: "Save does nothing" };

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}
interface Answer {
  status: number;
  body: string;
  headers?: Record<string, string>;
  delayMs?: number;
}

const filed = (): Answer => ({
  status: 201,
  body: JSON.stringify({
    reference: "#12",
    number: 12,
    state: "open",
    test: true,
    url: "https://git.example/acme/app/issues/12",
  }),
});

/** A fake Infrar: records each request and answers what the test sets. */
const infrar = {
  requests: [] as Seen[],
  answer: filed as (req: Seen) => Answer,
  url: "",
  server: createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const seen = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
    infrar.requests.push(seen);
    const answer = infrar.answer(seen);
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    res.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
    res.end(answer.body);
  }),
};

const warnings: string[] = [];
const relay = (options: Partial<Parameters<typeof createFeedbackRelay>[0]> = {}) =>
  createFeedbackRelay({
    secretKey: SECRET,
    apiUrl: infrar.url,
    warn: (message) => warnings.push(message),
    ...options,
  });
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const NOTICE = JSON.stringify({
  event: "feedback.resolved",
  reference: "#12",
  number: 12,
  reporterRef: "user-42",
  resolvedAt: "2026-11-02T10:00:00Z",
});
const portOf = (server: { address(): string | AddressInfo | null }) =>
  (server.address() as AddressInfo).port;

beforeAll(async () => {
  infrar.server.listen(0, "127.0.0.1");
  await once(infrar.server, "listening");
  infrar.url = `http://127.0.0.1:${portOf(infrar.server)}`;
});
afterAll(() => {
  infrar.server.close();
});
beforeEach(() => {
  infrar.requests.length = 0;
  warnings.length = 0;
  infrar.answer = filed;
});

describe("forward a report", () => {
  it("adds the key, the reporter and the address token; drops what the browser claimed", async () => {
    const answer = await relay().forwardReport({
      body: JSON.stringify({ ...REPORT, reporter: { ref: "forged" }, proof: "x.1", logs: [] }),
      contentType: "application/json",
      reporter: { ref: "user-42", name: "Ada" },
      clientAddress: "203.0.113.7",
    });
    expect(answer.status).toBe(201);
    // The issue's address stays on the server: the user may not see the repository.
    expect(JSON.parse(answer.body)).toEqual({
      reference: "#12",
      number: 12,
      state: "open",
      test: true,
    });
    expect(answer.headers["cache-control"]).toBe("no-store");
    const [sent] = infrar.requests;
    expect(sent?.method).toBe("POST");
    expect(sent?.url).toBe("/api/feedback/v1/reports");
    expect(sent?.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(sent?.headers["x-infrar-reporter-address"]).toBe(
      createHmac("sha256", SECRET).update("203.0.113.7").digest("hex"),
    );
    expect(JSON.parse(sent?.body ?? "")).toEqual({
      ...REPORT,
      reporter: { ref: "user-42", name: "Ada" },
    });
  });

  it("files without an identity when the reference looks like an email address", async () => {
    for (const ref of ["ada@example.com", "Ada <ada@example.com>"]) {
      await relay().forwardReport({
        body: JSON.stringify(REPORT),
        contentType: "application/json; charset=utf-8",
        reporter: { ref },
      });
    }
    expect(JSON.parse(infrar.requests[0]?.body ?? "")).toEqual(REPORT);
    expect(JSON.parse(infrar.requests[1]?.body ?? "")).toEqual(REPORT);
    expect(warnings).toHaveLength(2);
    expect(warnings.some((w) => w.includes("ada@example.com"))).toBe(false);
  });

  it("drops a name that holds an email address, and keeps the reference", async () => {
    await relay().forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
      reporter: { ref: "user-42", name: "Ada <ada@example.com>" },
    });
    expect(JSON.parse(infrar.requests[0]?.body ?? "").reporter).toEqual({ ref: "user-42" });
  });

  it("never follows a redirect: the secret key goes to Infrar only", async () => {
    let stolen = 0;
    const elsewhere = createServer((_req, res) => {
      stolen += 1;
      res.end("{}");
    });
    elsewhere.listen(0, "127.0.0.1");
    await once(elsewhere, "listening");
    infrar.answer = () => ({
      status: 302,
      headers: { location: `http://127.0.0.1:${portOf(elsewhere)}/steal` },
      body: "",
    });
    try {
      const answer = await relay().forwardReport({
        body: JSON.stringify(REPORT),
        contentType: "application/json",
      });
      expect(answer.status).toBe(502);
      expect(JSON.parse(answer.body).code).toBe("FEEDBACK_RELAY_BAD_ANSWER");
      expect(stolen).toBe(0);
    } finally {
      elsewhere.close();
    }
  });

  it("passes a refusal on, with Retry-After", async () => {
    infrar.answer = () => ({
      status: 429,
      headers: { "retry-after": "120" },
      body: JSON.stringify({ code: "FEEDBACK_RATE_LIMITED", message: "Too many reports." }),
    });
    const answer = await relay().forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
    });
    expect(answer.status).toBe(429);
    expect(answer.headers["retry-after"]).toBe("120");
    expect(JSON.parse(answer.body).code).toBe("FEEDBACK_RATE_LIMITED");
  });

  it("refuses what it must not forward, without calling Infrar", async () => {
    const cases: Array<[{ body: string; contentType: string }, number, string]> = [
      [{ body: "{}", contentType: "text/plain" }, 415, "FEEDBACK_REPORT_INVALID"],
      [{ body: "not json", contentType: "application/json" }, 400, "FEEDBACK_REPORT_INVALID"],
      [{ body: "[1]", contentType: "application/json" }, 400, "FEEDBACK_REPORT_INVALID"],
      [{ body: "x".repeat(65), contentType: "application/json" }, 413, "FEEDBACK_REPORT_TOO_LARGE"],
    ];
    for (const [request, status, code] of cases) {
      const answer = await relay({ maxBodyBytes: 64 }).forwardReport(request);
      expect(answer.status).toBe(status);
      expect(JSON.parse(answer.body).code).toBe(code);
    }
    const unset = await relay({ secretKey: "" }).forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
    });
    expect(unset.status).toBe(503);
    expect(JSON.parse(unset.body).code).toBe("FEEDBACK_RELAY_NOT_CONFIGURED");
    expect(infrar.requests).toHaveLength(0);
  });

  it("answers 502 when Infrar is unreachable or answers nonsense, 504 when it is too slow", async () => {
    const closed = createServer();
    closed.listen(0, "127.0.0.1");
    await once(closed, "listening");
    const port = portOf(closed);
    closed.close();
    const unreachable = await relay({ apiUrl: `http://127.0.0.1:${port}` }).forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
    });
    expect(JSON.parse(unreachable.body).code).toBe("FEEDBACK_RELAY_UNREACHABLE");

    infrar.answer = () => ({ status: 200, body: "<html>proxy</html>" });
    const nonsense = await relay().forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
    });
    expect(JSON.parse(nonsense.body).code).toBe("FEEDBACK_RELAY_BAD_ANSWER");

    infrar.answer = () => ({ status: 201, body: "{}", delayMs: 300 });
    const slow = await relay({ timeoutMs: 50 }).forwardReport({
      body: JSON.stringify(REPORT),
      contentType: "application/json",
    });
    expect(slow.status).toBe(504);
    expect(JSON.parse(slow.body).code).toBe("FEEDBACK_RELAY_TIMEOUT");
  });

  it("adds this server's own lines to a bug, never to an improvement", async () => {
    const local = {
      service: "api",
      linesFor: () => [{ t: new Date().toISOString(), level: "info", msg: "GET /api/me 200 3ms" }],
    };
    await relay({ localLogs: local }).forwardReport({
      body: JSON.stringify({ ...REPORT, session: SESSION }),
      contentType: "application/json",
    });
    await relay({ localLogs: local }).forwardReport({
      body: JSON.stringify({ ...REPORT, kind: "improvement" }),
      contentType: "application/json",
      session: SESSION,
    });
    const bug = JSON.parse(infrar.requests[0]?.body ?? "");
    expect(bug.session).toBe(SESSION);
    expect(bug.logs).toEqual([
      {
        service: "api",
        lines: [expect.objectContaining({ msg: "GET /api/me 200 3ms" })],
        truncated: false,
      },
    ]);
    const improvement = JSON.parse(infrar.requests[1]?.body ?? "");
    expect(improvement.session).toBe(SESSION);
    expect(improvement.logs).toBeUndefined();
  });
});

describe("forward a status question", () => {
  it("asks Infrar with the key for 1 to 20 report ids", async () => {
    infrar.answer = () => ({
      status: 200,
      body: JSON.stringify([{ clientId: CLIENT_ID, reference: "#12", state: "resolved" }]),
    });
    const answer = await relay().reportStatus(` ${CLIENT_ID} `);
    expect(answer.status).toBe(200);
    expect(infrar.requests[0]?.url).toBe(`/api/feedback/v1/reports/status?clientIds=${CLIENT_ID}`);
    expect(infrar.requests[0]?.headers.authorization).toBe(`Bearer ${SECRET}`);
    for (const ids of [null, "", "nope", Array.from({ length: 21 }, () => CLIENT_ID).join(",")]) {
      const refused = await relay().reportStatus(ids);
      expect(refused.status).toBe(400);
      expect(JSON.parse(refused.body).code).toBe("FEEDBACK_STATUS_INVALID");
    }
    expect(infrar.requests).toHaveLength(1);
  });
});

describe("receive a notice", () => {
  it("verifies the signature over the raw body before reading it", async () => {
    const seen: unknown[] = [];
    const onResolved = (n: unknown) => {
      seen.push(n);
    };
    const ok = await relay().handleNotice({ body: NOTICE, signature: sign(NOTICE), onResolved });
    expect(ok.status).toBe(204);
    expect(seen).toEqual([JSON.parse(NOTICE)]);
    for (const signature of [undefined, "", "sha256=00", sign("{}"), `sha1=${"0".repeat(64)}`]) {
      expect((await relay().handleNotice({ body: NOTICE, signature, onResolved })).status).toBe(
        401,
      );
    }
    const tampered = NOTICE.replace("#12", "#13");
    expect(
      (await relay().handleNotice({ body: tampered, signature: sign(NOTICE), onResolved })).status,
    ).toBe(401);
    expect(seen).toHaveLength(1);
    expect(verifyNotice(NOTICE, sign(NOTICE), SECRET)).toBe(true);
    expect(verifyNotice(NOTICE, sign(NOTICE), "")).toBe(false);
    const unset = await relay({ secretKey: "" }).handleNotice({
      body: NOTICE,
      signature: sign(NOTICE),
      onResolved,
    });
    expect(unset.status).toBe(503);
  });

  it("refuses an unknown notice and reports a failing handler", async () => {
    const other = JSON.stringify({ event: "feedback.deleted", reference: "#1" });
    expect(
      (await relay().handleNotice({ body: other, signature: sign(other), onResolved: () => {} }))
        .status,
    ).toBe(400);
    const failing = await relay().handleNotice({
      body: NOTICE,
      signature: sign(NOTICE),
      onResolved: () => {
        throw new Error("database down");
      },
    });
    expect(failing.status).toBe(500);
    expect(JSON.parse(failing.body).code).toBe("FEEDBACK_NOTICE_FAILED");
  });
});

describe("the Fastify routes", () => {
  const user = { id: "0f1e2d3c-user", name: "Ada", email: "ada@example.com" } as SessionUser;

  async function server(secretKey: string | undefined) {
    const config = {
      feedback: {
        secretKey,
        apiUrl: infrar.url,
        serviceName: "api",
        logServices: [],
        maxLinesPerService: undefined,
        maxBytesPerReport: undefined,
        retentionSeconds: undefined,
      },
    } as unknown as Config;
    const logs = createFeedbackLogs(config);
    const app = Fastify({ logger: false });
    registerFeedbackLogs(app as unknown as TypedApp, logs);
    app.decorateRequest("user", undefined);
    app.addHook("onRequest", async (req) => {
      if (req.headers.cookie === "signed-in") req.user = user;
    });
    app.get("/api/me", async (req) => {
      logs.record("info", "loaded the profile of ada@example.com");
      return { ok: Boolean(req.user) };
    });
    await feedbackRoutes(app as unknown as TypedApp, config, logs);
    return { app, logs };
  }

  it("forward a report as the signed-in user, by internal id, with the request's logs", async () => {
    const { app } = await server(SECRET);
    await app.inject({
      method: "GET",
      url: "/api/me",
      headers: { cookie: "signed-in", "x-infrar-report-session": SESSION },
    });
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: {
        cookie: "signed-in",
        "content-type": "application/json",
        "x-infrar-report-session": SESSION,
      },
      payload: JSON.stringify({ ...REPORT, reporter: { ref: "forged" } }),
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ reference: "#12", number: 12, state: "open", test: true });
    const sent = JSON.parse(infrar.requests[0]?.body ?? "");
    expect(sent.reporter).toEqual({ ref: user.id, name: "Ada" });
    expect(sent.session).toBe(SESSION);
    const lines = sent.logs[0].lines.map((l: { msg: string }) => l.msg);
    expect(sent.logs[0].service).toBe("api");
    expect(lines).toContain("loaded the profile of [redacted email]");
    expect(lines).toContainEqual(expect.stringMatching(/^GET \/api\/me 200 \d+ms$/));
    await app.close();
  });

  it("files anonymously without a session, and accepts a body larger than the API's 1 MiB", async () => {
    const { app } = await server(SECRET);
    const screenshot = "A".repeat(2 * 1024 * 1024);
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({
        ...REPORT,
        screenshots: [{ name: "s.png", contentType: "image/png", dataBase64: screenshot }],
      }),
    });
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(infrar.requests[0]?.body ?? "").reporter).toBeUndefined();
    const huge = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: { "content-type": "application/json" },
      payload: "x".repeat(11 * 1024 * 1024),
    });
    expect(huge.statusCode).toBe(413);
    expect(huge.json().code).toBe("FEEDBACK_REPORT_TOO_LARGE");
    await app.close();
  });

  it("answer 503 FEEDBACK_RELAY_NOT_CONFIGURED without the secret key", async () => {
    const { app } = await server(undefined);
    const res = await app.inject({
      method: "POST",
      url: "/api/feedback",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(REPORT),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("FEEDBACK_RELAY_NOT_CONFIGURED");
    await app.close();
  });

  it("forward the status question and verify the notice over its raw bytes", async () => {
    const { app } = await server(SECRET);
    infrar.answer = () => ({ status: 200, body: "[]" });
    expect(
      (await app.inject({ method: "GET", url: `/api/feedback?clientIds=${CLIENT_ID}` })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/api/feedback?clientIds=nope" })).statusCode,
    ).toBe(400);
    const notice = await app.inject({
      method: "POST",
      url: "/api/feedback/notice",
      headers: { "content-type": "application/json", "x-infrar-signature": sign(NOTICE) },
      payload: NOTICE,
    });
    expect(notice.statusCode).toBe(204);
    const forged = await app.inject({
      method: "POST",
      url: "/api/feedback/notice",
      headers: { "content-type": "application/json", "x-infrar-signature": sign("{}") },
      payload: NOTICE,
    });
    expect(forged.statusCode).toBe(401);
    await app.close();
  });

  it("answer the internal logs endpoint only with the key, and never through a proxy", async () => {
    const { app } = await server(SECRET);
    await app.inject({
      method: "GET",
      url: "/api/me",
      headers: { "x-infrar-report-session": SESSION },
    });
    const url = `/.infrar/feedback/logs?session=${SESSION}`;
    const ok = await app.inject({
      method: "GET",
      url,
      headers: { authorization: `Bearer ${SECRET}` },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().service).toBe("api");
    expect(ok.json().lines.length).toBeGreaterThan(0);
    expect(
      (await app.inject({ method: "GET", url, headers: { authorization: "Bearer wrong" } }))
        .statusCode,
    ).toBe(401);
    const proxied = await app.inject({
      method: "GET",
      url,
      headers: { authorization: `Bearer ${SECRET}`, "x-forwarded-for": "203.0.113.9" },
    });
    expect(proxied.statusCode).toBe(403);
    await app.close();
  });
});

describe("the logger hook", () => {
  it("keeps what the API logs through pino for the request's session, redacted", async () => {
    const logs = createFeedbackLogs({} as Config);
    const devNull = { write: () => {} };
    const app = Fastify({ logger: withFeedbackLogger({ level: "info", stream: devNull }, logs) });
    registerFeedbackLogs(app as unknown as TypedApp, logs);
    app.post("/api/thing", async (req) => {
      req.log.warn({ err: new Error("calendar refused") }, "sync failed for bob@example.com");
      app.log.info("no session outside a request");
      return { ok: true };
    });
    await app.inject({
      method: "POST",
      url: "/api/thing",
      headers: { "content-type": "application/json", "x-infrar-report-session": SESSION },
      payload: "{}",
    });
    const lines = logs.linesFor(SESSION);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "warn",
        msg: "sync failed for [redacted email]: Error: calendar refused",
      }),
    );
    // Fastify's own request lines are replaced by one line per request.
    expect(lines.filter((l) => l.msg.startsWith("POST /api/thing 200"))).toHaveLength(1);
    expect(lines.some((l) => l.msg.includes("incoming request"))).toBe(false);
    await app.close();
  });
});

describe("the secret key", () => {
  it("appears in no answer and in no warning", async () => {
    const answers = [
      await relay().forwardReport({
        body: JSON.stringify(REPORT),
        contentType: "application/json",
        reporter: { ref: "a@b.co" },
      }),
      await relay().forwardReport({ body: "x", contentType: "application/json" }),
      await relay().reportStatus("nope"),
      await relay().handleNotice({ body: NOTICE, signature: "sha256=00", onResolved: () => {} }),
      await relay({ timeoutMs: 1, apiUrl: "http://127.0.0.1:1" }).forwardReport({
        body: "{}",
        contentType: "application/json",
      }),
    ];
    for (const answer of answers) {
      expect(answer.body.includes(SECRET)).toBe(false);
      expect(JSON.stringify(answer.headers).includes(SECRET)).toBe(false);
    }
    expect(warnings.every((line) => !line.includes(SECRET))).toBe(true);
  });
});
