// The Feedback module's service part: the logs of every service a failing request crossed
// (Infrar's Modules and the Feedback module, §2.8). Fitted from Infrar's Node reference.
//
//   1. One id per request path. The widget sends `x-infrar-report-session` on the page's
//      requests; this service reads it for each request (`runWithSession`, the Fastify hooks in
//      ./routes.ts) and passes it on to the services it calls (`sessionHeaders()`).
//   2. A short memory of its own logs. While a request carries an id, the lines this service
//      logs and the errors it raises are kept for that id in a bounded buffer, REDACTED HERE
//      (credentials, bearer tokens, cookies, email addresses, card numbers), and forgotten after
//      `retentionSeconds`.
//   3. One internal way to ask. `GET /.infrar/feedback/logs?session=<id>` with
//      `Authorization: Bearer <INFRAR_FEEDBACK_SECRET_KEY>`, from the internal network only,
//      answers `{ service, lines: [{ t, level, msg }] }`.
//
// Nothing here logs the secret key or a line it keeps. Never remove a redaction rule.

import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

/** The header that carries the report session's id on every request of the path. */
export const REPORT_SESSION_HEADER = "x-infrar-report-session";
/** The internal endpoint every service answers. */
export const LOGS_PATH = "/.infrar/feedback/logs";
/** An id the widget made: opaque, url-safe. Anything else is not an id. */
export const SESSION_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** The ready values, the same as the marker's `settings.logs`. */
export const DEFAULT_MAX_LINES_PER_SESSION = 200;
export const DEFAULT_RETENTION_SECONDS = 900;
/** The longest line kept, in characters; a longer one is cut and says so. */
export const MAX_LINE_CHARS = 2000;
/** How many sessions one service remembers at most, and how many bytes in all. */
export const DEFAULT_MAX_SESSIONS = 1000;
export const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

const LEVELS = new Set(["trace", "debug", "info", "warn", "error", "fatal"]);

export interface LogLine {
  t: string;
  level: string;
  msg: string;
}

// Redaction, at the source. Every line is redacted before it enters the buffer, so nothing that
// leaves this service can carry a credential or a person's contact data.

const HEADER_LINE =
  /\b(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-infrar-feedback-key)(\s*[:=]\s*)[^\r\n]*/gi;
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
const AUTH_SCHEME = /\b(bearer|basic|token)(\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g;
const KEY_SHAPED = /\b(?:sk|pk|rk)_[A-Za-z0-9_-]{16,}/g;
// Marscal's own secrets: personal API keys (`mcal_...`) and the tokens of connected apps.
const MARSCAL_API_KEY = /\bmc(?:al|code|at|rt)_[A-Za-z0-9_-]{8,}/g;
const CREDENTIAL_PAIR =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|session[_-]?id|sessionid|credentials?|cookie))(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CARD_LIKE = /\b\d(?:[ -]?\d){12,18}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * The text with credentials, bearer tokens, cookies, email addresses and card numbers replaced
 * by `[redacted]`, and cut to `MAX_LINE_CHARS`.
 */
export function redact(value: unknown): string {
  let text = typeof value === "string" ? value : String(value);
  text = text
    .replace(HEADER_LINE, (_m, name: string, sep: string) => `${name}${sep}[redacted]`)
    .replace(URL_USERINFO, (_m, scheme: string) => `${scheme}[redacted]@`)
    .replace(AUTH_SCHEME, (_m, scheme: string, space: string) => `${scheme}${space}[redacted]`)
    .replace(JWT, "[redacted]")
    .replace(KEY_SHAPED, "[redacted]")
    .replace(MARSCAL_API_KEY, "[redacted]")
    .replace(CREDENTIAL_PAIR, (_m, name: string, sep: string) => `${name}${sep}[redacted]`)
    .replace(EMAIL, "[redacted email]")
    .replace(CARD_LIKE, (match) => {
      const digits = match.replace(/[ -]/g, "");
      return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? "[redacted card]" : match;
    });
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS - 12)} [line cut]` : text;
}

/** A level the reference names: one of trace, debug, info, warn, error, fatal. */
export function normalizeLevel(level: unknown): string {
  const word = String(level ?? "info").toLowerCase();
  if (word === "warning") return "warn";
  if (word === "critical" || word === "panic") return "fatal";
  if (word === "err") return "error";
  return LEVELS.has(word) ? word : "info";
}

// The session of the request being served, across awaits.

const current = new AsyncLocalStorage<{ session?: string }>();

/** The id of the request being served, when it carried one. */
export function currentSession(): string | undefined {
  return current.getStore()?.session;
}

/** Run `fn` as part of the request path `session` names (anything that is not an id: none). */
export function runWithSession<T>(session: unknown, fn: () => T): T {
  const id = sessionOf(session);
  return id ? current.run({ session: id }, fn) : fn();
}

export function sessionOf(value: unknown): string | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" && SESSION_PATTERN.test(text.trim()) ? text.trim() : undefined;
}

/** The headers to add to a call to another service, so it keeps the same id. */
export function sessionHeaders(): Record<string, string> {
  const session = currentSession();
  return session ? { [REPORT_SESSION_HEADER]: session } : {};
}

export interface SessionLogsOptions {
  service?: string;
  secretKey?: string;
  maxLinesPerSession?: number;
  retentionSeconds?: number;
  maxSessions?: number;
  maxTotalBytes?: number;
  internalOnly?: boolean;
  now?: () => number;
}

export interface LogsRequest {
  method?: string;
  session?: string | null;
  authorization?: string | null;
  remoteAddress?: string | null;
}

export interface PlainResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export type SessionLogs = ReturnType<typeof createSessionLogs>;

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function lineSize(line: LogLine): number {
  return line.t.length + line.level.length + Buffer.byteLength(line.msg) + 8;
}

/**
 * The service's memory of its recent lines per session id, and its internal endpoint.
 * Options default to the environment: INFRAR_FEEDBACK_SERVICE_NAME, INFRAR_FEEDBACK_SECRET_KEY,
 * INFRAR_FEEDBACK_LOG_MAX_LINES and INFRAR_FEEDBACK_LOG_RETENTION_SECONDS.
 */
export function createSessionLogs(options: SessionLogsOptions = {}) {
  const env = process.env;
  const service = options.service ?? env.INFRAR_FEEDBACK_SERVICE_NAME ?? "api";
  const secretKey = (options.secretKey ?? env.INFRAR_FEEDBACK_SECRET_KEY ?? "").trim();
  const maxLines =
    options.maxLinesPerSession ??
    positive(env.INFRAR_FEEDBACK_LOG_MAX_LINES, DEFAULT_MAX_LINES_PER_SESSION);
  const retentionMs =
    1000 *
    (options.retentionSeconds ??
      positive(env.INFRAR_FEEDBACK_LOG_RETENTION_SECONDS, DEFAULT_RETENTION_SECONDS));
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const internalOnly = options.internalOnly ?? true;
  const now = options.now ?? Date.now;

  const sessions = new Map<string, { lines: LogLine[]; bytes: number; touched: number }>();
  let totalBytes = 0;

  const forget = (id: string) => {
    const entry = sessions.get(id);
    if (!entry) return;
    totalBytes -= entry.bytes;
    sessions.delete(id);
  };

  const expire = () => {
    const oldest = now() - retentionMs;
    // Map order is the order sessions were last written: the oldest come first.
    for (const [id, entry] of sessions) {
      if (entry.touched >= oldest) break;
      forget(id);
    }
  };

  /** Keep one line for `session` (default: the request being served), redacted first. */
  const record = (
    level: unknown,
    message: unknown,
    where: { session?: string; at?: number } = {},
  ) => {
    const id = where.session ?? currentSession();
    if (!id || !SESSION_PATTERN.test(id)) return;
    expire();
    const line: LogLine = {
      t: new Date(where.at ?? now()).toISOString(),
      level: normalizeLevel(level),
      msg: redact(message),
    };
    const size = lineSize(line);
    let entry = sessions.get(id);
    if (entry) sessions.delete(id);
    else entry = { lines: [], bytes: 0, touched: 0 };
    entry.lines.push(line);
    entry.bytes += size;
    totalBytes += size;
    while (entry.lines.length > maxLines) {
      const dropped = entry.lines.shift() as LogLine;
      const freed = lineSize(dropped);
      entry.bytes -= freed;
      totalBytes -= freed;
    }
    entry.touched = now();
    sessions.set(id, entry);
    for (const [oldest] of sessions) {
      if (sessions.size <= maxSessions && totalBytes <= maxTotalBytes) break;
      if (oldest === id) break;
      forget(oldest);
    }
  };

  /** The lines kept for one id, oldest first. */
  const linesFor = (session: string): LogLine[] => {
    expire();
    return (sessions.get(session)?.lines ?? []).map((line) => ({ ...line }));
  };

  /** Record an error raised while serving a request: its name, message and first stack lines. */
  const recordError = (error: unknown, session?: string) => {
    const where = session ? { session } : {};
    if (error instanceof Error) {
      const stack = (error.stack ?? "").split("\n").slice(1, 6).join("\n");
      record("error", `${error.name}: ${error.message}${stack ? `\n${stack}` : ""}`, where);
    } else {
      record("error", `Error: ${String(error)}`, where);
    }
  };

  /** One line for a finished request: method, path without its query, status, duration. */
  const recordRequest = (request: {
    method?: string;
    url?: string;
    status: number;
    ms: number;
    session?: string;
  }) => {
    const path = String(request.url ?? "/").split("?")[0];
    if (path === LOGS_PATH) return;
    const status = request.status;
    record(
      status >= 500 ? "error" : status >= 400 ? "warn" : "info",
      `${request.method ?? "GET"} ${path} ${status} ${Math.round(request.ms)}ms`,
      request.session ? { session: request.session } : {},
    );
  };

  /** The internal endpoint, framework-free: `GET /.infrar/feedback/logs?session=<id>`. */
  const handleLogsRequest = ({
    method,
    session,
    authorization,
    remoteAddress,
  }: LogsRequest): PlainResponse => {
    const answer = (status: number, value: unknown): PlainResponse => ({
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
      body: JSON.stringify(value),
    });
    if ((method ?? "GET").toUpperCase() !== "GET")
      return answer(405, { code: "FEEDBACK_LOGS_METHOD", message: "Ask with GET." });
    if (!secretKey)
      return answer(503, {
        code: "FEEDBACK_LOGS_NOT_CONFIGURED",
        message: "Feedback logs are not set up on this service.",
      });
    if (internalOnly && !isInternalAddress(remoteAddress))
      return answer(403, {
        code: "FEEDBACK_LOGS_INTERNAL_ONLY",
        message: "Feedback logs answer the internal network only.",
      });
    if (!bearerMatches(authorization, secretKey))
      return answer(401, { code: "FEEDBACK_LOGS_KEY_INVALID", message: "The key does not match." });
    const id = sessionOf(session);
    if (!id)
      return answer(400, {
        code: "FEEDBACK_LOGS_SESSION_INVALID",
        message: "Name one report session.",
      });
    return answer(200, { service, lines: linesFor(id) });
  };

  return {
    service,
    record,
    recordError,
    recordRequest,
    linesFor,
    handleLogsRequest,
    /** How many sessions are remembered now (tests and health checks). */
    get size() {
      expire();
      return sessions.size;
    },
  };
}

function bearerMatches(authorization: string | null | undefined, secretKey: string): boolean {
  const match = /^Bearer\s+(\S+)$/i.exec(String(authorization ?? "").trim());
  if (!match?.[1]) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(secretKey);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Whether an address is on a private network: loopback, RFC 1918, link local, unique local IPv6,
 * or the shared address space of carrier and cluster networks.
 */
export function isInternalAddress(address: string | null | undefined): boolean {
  if (!address) return false;
  let ip = String(address).trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  const kind = isIP(ip);
  if (kind === 4) {
    const [a = -1, b = -1] = ip.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (kind === 6) {
    const lower = ip.toLowerCase();
    return lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return false;
}
