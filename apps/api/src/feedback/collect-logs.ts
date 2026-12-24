// The relay's side of the logs: when a bug report is sent, ask every service of
// INFRAR_FEEDBACK_LOG_SERVICES (and this server's own memory, `local`) for the lines it holds for
// the report's session id, merge them by time, bound them and add them to the report as
// `logs: [{ service, lines: [{ t, level, msg }], truncated }]`.
//
// A service that does not answer never stops the report: its section says why its lines are
// missing. Every line is redacted again here.

import {
  type LogLine,
  MAX_LINE_CHARS,
  normalizeLevel,
  redact,
  SESSION_PATTERN,
} from "./service-logs.js";

/** The ready values, the same as the marker's `settings.logs`. */
export const DEFAULT_MAX_LINES_PER_SERVICE = 200;
export const DEFAULT_MAX_BYTES_PER_REPORT = 65_536;
/** How long the server waits for all the services together. */
export const DEFAULT_COLLECT_TIMEOUT_MS = 3_000;
const MAX_ANSWER_BYTES = 1024 * 1024;

export interface LogService {
  name: string;
  url: string;
}

export interface ServiceLogs {
  service: string;
  lines: LogLine[];
  truncated: boolean;
}

export interface LocalLogs {
  service: string;
  linesFor: (session: string) => LogLine[];
}

/**
 * The services to ask, from `INFRAR_FEEDBACK_LOG_SERVICES`: `name=url` pairs separated by commas
 * or spaces, for example `api=http://api:3000,billing=http://billing:9000`.
 */
export function parseLogServices(value: string | undefined): LogService[] {
  return String(value ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .flatMap((pair) => {
      const at = pair.indexOf("=");
      if (at <= 0) return [];
      const name = pair.slice(0, at).trim();
      const url = pair
        .slice(at + 1)
        .trim()
        .replace(/\/+$/, "");
      return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name) && /^https?:\/\//.test(url)
        ? [{ name, url }]
        : [];
    });
}

function lineBytes(line: LogLine): number {
  return Buffer.byteLength(JSON.stringify(line)) + 1;
}

function checkedLine(value: unknown): LogLine | null {
  if (!value || typeof value !== "object") return null;
  const { t, level, msg } = value as Record<string, unknown>;
  if (typeof t !== "string" || Number.isNaN(Date.parse(t)) || typeof msg !== "string") return null;
  return {
    t: new Date(Date.parse(t)).toISOString(),
    level: normalizeLevel(level),
    msg: redact(msg.slice(0, MAX_LINE_CHARS * 2)),
  };
}

/**
 * Merge and bound: each service's lines in time order, at most `maxLinesPerService` of its newest;
 * then, while the whole is larger than `maxBytesPerReport`, the oldest line of all goes. A service
 * that lost lines says `truncated: true`.
 */
export function boundLogs(
  sections: ServiceLogs[],
  bounds: { maxLinesPerService?: number; maxBytesPerReport?: number } = {},
): ServiceLogs[] {
  const maxLines = bounds.maxLinesPerService ?? DEFAULT_MAX_LINES_PER_SERVICE;
  const maxBytes = bounds.maxBytesPerReport ?? DEFAULT_MAX_BYTES_PER_REPORT;
  const out = sections.map((s) => {
    const lines = [...s.lines].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    const kept = lines.slice(Math.max(0, lines.length - maxLines));
    return {
      service: s.service,
      lines: kept,
      truncated: s.truncated || kept.length < lines.length,
    };
  });
  let total = out.reduce(
    (sum, s) =>
      sum + Buffer.byteLength(s.service) + 40 + s.lines.reduce((n, l) => n + lineBytes(l), 0),
    0,
  );
  if (total <= maxBytes) return out;
  // The merged timeline, oldest first: the oldest lines leave first, from whichever service.
  const timeline = out
    .flatMap((s) => s.lines.map((line) => ({ s, line })))
    .sort((a, b) => Date.parse(a.line.t) - Date.parse(b.line.t));
  const dropped = new Set<LogLine>();
  for (const entry of timeline) {
    if (total <= maxBytes) break;
    dropped.add(entry.line);
    entry.s.truncated = true;
    total -= lineBytes(entry.line);
  }
  for (const s of out) s.lines = s.lines.filter((line) => !dropped.has(line));
  return out;
}

export interface CollectOptions {
  session: string | null | undefined;
  services: LogService[];
  secretKey: string;
  local?: LocalLogs;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxLinesPerService?: number;
  maxBytesPerReport?: number;
  now?: () => number;
}

/**
 * Ask every service for the lines of `session`, at once, within `timeoutMs` in all.
 * Undefined when there is nothing to ask.
 */
export async function collectReportLogs(
  options: CollectOptions,
): Promise<ServiceLogs[] | undefined> {
  const session = options.session;
  if (!session || !SESSION_PATTERN.test(session)) return undefined;
  const services = options.services ?? [];
  const local = options.local;
  if (services.length === 0 && !local) return undefined;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_COLLECT_TIMEOUT_MS);
  const missing = (service: string, why: string): ServiceLogs => ({
    service,
    lines: [
      {
        t: new Date(now()).toISOString(),
        level: "warn",
        msg: `Infrar feedback: no lines from this service (${why}).`,
      },
    ],
    truncated: false,
  });

  const ask = async (service: LogService): Promise<ServiceLogs> => {
    if (local && service.name === local.service) {
      return { service: service.name, lines: local.linesFor(session), truncated: false };
    }
    let response: Response;
    try {
      response = await fetchImpl(
        `${service.url}/.infrar/feedback/logs?session=${encodeURIComponent(session)}`,
        {
          method: "GET",
          // The request carries the secret key: it goes to this address and nowhere else.
          redirect: "manual",
          headers: { authorization: `Bearer ${options.secretKey}`, accept: "application/json" },
          signal,
        },
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return missing(
        service.name,
        name === "TimeoutError" || name === "AbortError"
          ? "it did not answer in time"
          : "it could not be reached",
      );
    }
    if (!response.ok) return missing(service.name, `it answered ${response.status}`);
    let value: { lines?: unknown } | null;
    try {
      const text = await response.text();
      if (Buffer.byteLength(text) > MAX_ANSWER_BYTES)
        return missing(service.name, "its answer was too large");
      value = JSON.parse(text);
    } catch {
      return missing(service.name, "its answer was not JSON");
    }
    const raw = Array.isArray(value?.lines) ? (value.lines as unknown[]) : null;
    if (!raw) return missing(service.name, "its answer had no lines");
    const lines = raw.map(checkedLine).filter((line): line is LogLine => line !== null);
    return { service: service.name, lines, truncated: lines.length < raw.length };
  };

  const list = [...services];
  if (local && !list.some((s) => s.name === local.service)) {
    list.unshift({ name: local.service, url: "" });
  }
  const sections = await Promise.all(list.map(ask));
  return boundLogs(sections, {
    ...(options.maxLinesPerService ? { maxLinesPerService: options.maxLinesPerService } : {}),
    ...(options.maxBytesPerReport ? { maxBytesPerReport: options.maxBytesPerReport } : {}),
  });
}
