// Infrar's Feedback module in the API process: the relay routes the widget calls, and the
// service part of the logs (request hooks, the pino hook, the internal logs endpoint).
//
//   POST /api/feedback          forward a report (10 MiB body limit, JSON only)
//   GET  /api/feedback          forward the state question (`?clientIds=a,b`)
//   POST /api/feedback/notice   Infrar's signed notice at resolution (raw body, no CSRF needed)
//   GET  /.infrar/feedback/logs internal only: this service's lines for one report session
//
// The API also serves the web app, so it is the one service of `settings.logs.services`
// (`api`); the relay reads its lines directly (`localLogs`) and asks the services of
// INFRAR_FEEDBACK_LOG_SERVICES over HTTP, if any.

import type { FastifyReply, FastifyRequest, FastifyServerOptions } from "fastify";
import type { TypedApp } from "../app.js";
import type { Config } from "../config.js";
import {
  createFeedbackRelay,
  DEFAULT_FEEDBACK_API_URL,
  type FeedbackNotice,
  problem,
} from "./relay.js";
import {
  createSessionLogs,
  currentSession,
  LOGS_PATH,
  type PlainResponse,
  REPORT_SESSION_HEADER,
  runWithSession,
  type SessionLogs,
  sessionOf,
} from "./service-logs.js";

export const FEEDBACK_PATH = "/api/feedback";
export const FEEDBACK_NOTICE_PATH = "/api/feedback/notice";

declare module "fastify" {
  interface FastifyRequest {
    infrarStarted?: number;
    infrarSession?: string;
  }
}

export function createFeedbackLogs(config: Config): SessionLogs {
  const feedback = config.feedback;
  return createSessionLogs({
    service: feedback?.serviceName ?? "api",
    secretKey: feedback?.secretKey ?? "",
    ...(feedback?.maxLinesPerService ? { maxLinesPerSession: feedback.maxLinesPerService } : {}),
    ...(feedback?.retentionSeconds ? { retentionSeconds: feedback.retentionSeconds } : {}),
  });
}

const PINO_LEVELS: Record<number, string> = {
  10: "trace",
  20: "debug",
  30: "info",
  40: "warn",
  50: "error",
  60: "fatal",
};

/** One readable line from pino's arguments: the message, and the error when there is one. */
function pinoLine(args: unknown[]): string | undefined {
  const [first, ...rest] = args;
  if (first && typeof first === "object" && !(first instanceof Error)) {
    // Fastify's own "incoming request" and "request completed" lines: the request hooks below
    // already keep one line per request.
    if ("req" in first || "res" in first) return undefined;
    const err = (first as { err?: unknown }).err;
    const message = rest.map(String).join(" ");
    if (err instanceof Error) return `${message}: ${err.name}: ${err.message}`;
    return message || undefined;
  }
  if (first instanceof Error)
    return `${first.name}: ${first.message} ${rest.map(String).join(" ")}`;
  return args.map(String).join(" ");
}

/**
 * The server's logger options with a pino hook that also keeps what the API logs for the report
 * session of the request being served. Off (`false`) stays off.
 */
export function withFeedbackLogger(
  logger: FastifyServerOptions["logger"],
  logs: SessionLogs,
): FastifyServerOptions["logger"] {
  if (logger === false || logger === undefined) return logger;
  const base = typeof logger === "object" ? logger : {};
  return {
    // Query strings carry guest links and sign in codes: logs keep the path only.
    serializers: {
      req: (req: FastifyRequest) => ({
        method: req.method,
        url: req.url.split("?")[0],
        host: req.host,
        remoteAddress: req.ip,
      }),
    },
    ...base,
    hooks: {
      logMethod(this: unknown, args: unknown[], method: unknown, level: number) {
        if (currentSession()) {
          const line = pinoLine(args);
          if (line) logs.record(PINO_LEVELS[level] ?? "info", line);
        }
        return Reflect.apply(method as (...a: unknown[]) => unknown, this, args);
      },
    },
  } as FastifyServerOptions["logger"];
}

function send(reply: FastifyReply, answer: PlainResponse) {
  reply.code(answer.status).headers(answer.headers);
  return answer.status === 204 ? reply.send() : reply.send(answer.body);
}

/** A request that came through a proxy (Caddy, an ingress) is not from the internal network. */
function forwarded(req: FastifyRequest): boolean {
  return Boolean(req.headers["x-forwarded-for"] || req.headers.forwarded);
}

/** The service part: register before every other route, so the hooks see every request. */
export function registerFeedbackLogs(app: TypedApp, logs: SessionLogs): void {
  app.get(
    LOGS_PATH,
    { schema: { hide: true } },
    async (req: FastifyRequest<{ Querystring: { session?: string } }>, reply) => {
      // Never through the public ingress: proxied callers are refused before the key is checked.
      const answer = forwarded(req)
        ? {
            status: 403,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
            body: JSON.stringify({
              code: "FEEDBACK_LOGS_INTERNAL_ONLY",
              message: "Feedback logs answer the internal network only.",
            }),
          }
        : logs.handleLogsRequest({
            method: req.method,
            session: req.query.session ?? null,
            authorization: req.headers.authorization ?? null,
            remoteAddress: req.socket.remoteAddress ?? null,
          });
      return send(reply, answer);
    },
  );

  const isLogsPath = (req: FastifyRequest) => (req.url.split("?")[0] ?? "") === LOGS_PATH;

  // The session is entered in onRequest and again in preHandler: a body parsed from the socket
  // can resume outside the async context, and the handler must run inside it.
  app.addHook("onRequest", (req, _reply, done) => {
    if (isLogsPath(req)) return done();
    req.infrarStarted = performance.now();
    req.infrarSession = sessionOf(req.headers[REPORT_SESSION_HEADER]);
    runWithSession(req.infrarSession, () => done());
  });
  app.addHook("preHandler", (req, _reply, done) => {
    runWithSession(req.infrarSession, () => done());
  });
  app.addHook("onError", (req, _reply, error, done) => {
    logs.recordError(error, req.infrarSession);
    done();
  });
  app.addHook("onResponse", (req, reply, done) => {
    if (!req.infrarSession || isLogsPath(req)) return done();
    logs.recordRequest({
      method: req.method,
      url: req.url,
      status: reply.statusCode,
      ms: performance.now() - (req.infrarStarted ?? performance.now()),
      session: req.infrarSession,
    });
    done();
  });
}

/** The relay: the widget's routes and Infrar's notice. */
export async function feedbackRoutes(
  app: TypedApp,
  config: Config,
  logs: SessionLogs,
): Promise<void> {
  const feedback = config.feedback;
  const relay = createFeedbackRelay({
    secretKey: feedback?.secretKey,
    apiUrl: feedback?.apiUrl ?? DEFAULT_FEEDBACK_API_URL,
    logServices: feedback?.logServices ?? [],
    localLogs: { service: logs.service, linesFor: logs.linesFor },
    ...(feedback?.maxLinesPerService ? { maxLinesPerService: feedback.maxLinesPerService } : {}),
    ...(feedback?.maxBytesPerReport ? { maxBytesPerReport: feedback.maxBytesPerReport } : {}),
    warn: (message) => app.log.warn(message),
  });

  await app.register(async (scope) => {
    // The relay reads raw bytes: the report is checked and parsed by the relay itself, and the
    // notice's signature is over the exact bytes Infrar sent.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      "*",
      { parseAs: "buffer", bodyLimit: relay.maxBodyBytes },
      (_req, body, done) => done(null, body),
    );
    scope.setErrorHandler((err, req, reply) => {
      const status = (err as { statusCode?: number }).statusCode ?? 500;
      if (status === 413)
        return send(reply, problem(413, "FEEDBACK_REPORT_TOO_LARGE", "The report is too large."));
      if (status === 429)
        return send(reply, problem(429, "FEEDBACK_RATE_LIMITED", "Too many reports from here."));
      if (status < 500)
        return send(
          reply,
          problem(
            status,
            "FEEDBACK_REPORT_INVALID",
            err instanceof Error ? err.message : "Bad request",
          ),
        );
      req.log.error({ err }, "feedback relay failed");
      return send(reply, problem(500, "FEEDBACK_RELAY_FAILED", "Something went wrong."));
    });

    scope.post(
      FEEDBACK_PATH,
      {
        bodyLimit: relay.maxBodyBytes,
        schema: { hide: true },
        config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      },
      async (req, reply) => {
        const user = req.user;
        // Who the user is comes from Marscal's own session only: the internal id, never an
        // email address. Guests on public pages report anonymously.
        const answer = await relay.forwardReport({
          body: Buffer.isBuffer(req.body) ? req.body : new Uint8Array(),
          contentType: req.headers["content-type"] ?? null,
          reporter: user ? { ref: user.id, name: user.name } : null,
          clientAddress: req.ip,
          session: req.headers[REPORT_SESSION_HEADER],
        });
        return send(reply, answer);
      },
    );

    scope.get(
      FEEDBACK_PATH,
      { schema: { hide: true }, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
      async (req: FastifyRequest<{ Querystring: { clientIds?: string } }>, reply) =>
        send(reply, await relay.reportStatus(req.query.clientIds)),
    );

    scope.post(
      FEEDBACK_NOTICE_PATH,
      { schema: { hide: true }, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
      async (req, reply) =>
        send(
          reply,
          await relay.handleNotice({
            body: Buffer.isBuffer(req.body) ? req.body : new Uint8Array(),
            signature: (req.headers["x-infrar-signature"] as string | undefined) ?? null,
            // Marscal does not message reporters yet; the notice is idempotent by reference.
            onResolved: (notice: FeedbackNotice) =>
              req.log.info({ reference: notice.reference }, "feedback report resolved"),
          }),
        ),
    );
  });
}
