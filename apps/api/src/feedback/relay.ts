// The Feedback module's server relay, framework-free (fitted from Infrar's Node reference).
// The widget posts a report to Marscal's own server; this forwards it to Infrar with the
// namespace's secret key and, for a signed-in user, an opaque reference to who they are. It also
// forwards the widget's state question and verifies Infrar's signed notice when a report is
// resolved. With a bug report it collects the logs of every service the request crossed.
//
// The HTTP contract is Infrar's filing contract v1 (`POST /api/feedback/v1/reports`). Nothing
// here logs the secret key, the headers it sends or the request it forwards.

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  collectReportLogs,
  DEFAULT_MAX_BYTES_PER_REPORT,
  DEFAULT_MAX_LINES_PER_SERVICE,
  type LocalLogs,
  type LogService,
} from "./collect-logs.js";
import type { PlainResponse } from "./service-logs.js";
import { sessionOf } from "./service-logs.js";

/** Infrar's origin for the namespace that holds Marscal's Feedback module. */
export const DEFAULT_FEEDBACK_API_URL = "https://test.app.infrar.io";
export const DEFAULT_TIMEOUT_MS = 15_000;
/** Three screenshots of 2 MiB in base64, and the text. */
export const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Anywhere in a reference: `Ada <ada@example.com>` is contact data too.
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const SIGNATURE = /^sha256=([0-9a-f]{64})$/i;
const USER_AGENT = "infrar-feedback-relay/1 (node; marscal)";

export interface Reporter {
  ref: string;
  name?: string;
}

export interface FeedbackNotice {
  event: "feedback.resolved";
  reference: string;
  number?: number;
  reporterRef?: string;
  pullRequestUrl?: string;
  resolvedAt?: string;
}

export interface RelayOptions {
  secretKey: string | undefined;
  /** Infrar's origin. */
  apiUrl: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  exposeIssueUrl?: boolean;
  fetch?: typeof fetch;
  warn?: (message: string) => void;
  logServices?: LogService[];
  localLogs?: LocalLogs;
  maxLinesPerService?: number;
  maxBytesPerReport?: number;
  logsTimeoutMs?: number;
}

export type FeedbackRelay = ReturnType<typeof createFeedbackRelay>;

function json(status: number, value: unknown, extra: Record<string, string> = {}): PlainResponse {
  return {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
    body: JSON.stringify(value),
  };
}

export function problem(status: number, code: string, message: string): PlainResponse {
  return json(status, { code, message });
}

function byteLength(body: string | Uint8Array): number {
  return typeof body === "string" ? Buffer.byteLength(body) : body.byteLength;
}

function asText(body: string | Uint8Array): string {
  return typeof body === "string" ? body : Buffer.from(body).toString("utf8");
}

/**
 * Whether `signature` (the `X-Infrar-Signature` header) is the HMAC of the raw body with the
 * secret key. Constant time; false for anything missing or malformed.
 */
export function verifyNotice(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  secretKey: string | null | undefined,
): boolean {
  if (!secretKey || typeof signature !== "string") return false;
  const match = SIGNATURE.exec(signature.trim());
  if (!match?.[1]) return false;
  const expected = createHmac("sha256", secretKey).update(rawBody).digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function createFeedbackRelay(options: RelayOptions) {
  const secretKey = options.secretKey?.trim() ?? "";
  const apiUrl = options.apiUrl.replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const exposeIssueUrl = options.exposeIssueUrl ?? false;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const logServices = options.logServices ?? [];
  const maxLinesPerService = options.maxLinesPerService ?? DEFAULT_MAX_LINES_PER_SERVICE;
  const maxBytesPerReport = options.maxBytesPerReport ?? DEFAULT_MAX_BYTES_PER_REPORT;

  const notConfigured = () =>
    problem(503, "FEEDBACK_RELAY_NOT_CONFIGURED", "Feedback is not set up on this server.");

  /** The reporter `identify` answered, or null when it must not be sent. */
  const acceptedReporter = (reporter: unknown): Reporter | null => {
    if (!reporter || typeof reporter !== "object") return null;
    const { ref, name } = reporter as { ref?: unknown; name?: unknown };
    if (typeof ref !== "string" || !ref.trim() || ref.length > 200) {
      warn("infrar feedback relay: reporter reference refused (empty or longer than 200)");
      return null;
    }
    if (EMAIL.test(ref.trim())) {
      // Infrar keeps no contact data of the application's users: an internal id, never an address.
      warn("infrar feedback relay: reporter reference refused (it looks like an email address)");
      return null;
    }
    return {
      ref: ref.trim(),
      ...(typeof name === "string" && name.trim() && name.length <= 200 && !EMAIL.test(name)
        ? { name: name.trim() }
        : {}),
    };
  };

  /** Call Infrar and pass its answer on. */
  const upstream = async (
    path: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<PlainResponse> => {
    let response: Response;
    try {
      response = await fetchImpl(`${apiUrl}${path}`, {
        ...init,
        // The request carries the secret key: it goes to Infrar and nowhere else.
        redirect: "manual",
        headers: {
          authorization: `Bearer ${secretKey}`,
          accept: "application/json",
          "user-agent": USER_AGENT,
          ...init.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return name === "TimeoutError" || name === "AbortError"
        ? problem(504, "FEEDBACK_RELAY_TIMEOUT", "Infrar did not answer in time. Try again.")
        : problem(502, "FEEDBACK_RELAY_UNREACHABLE", "Infrar could not be reached. Try again.");
    }
    let value: unknown;
    try {
      value = JSON.parse(await response.text());
    } catch {
      return problem(502, "FEEDBACK_RELAY_BAD_ANSWER", "Infrar answered something unexpected.");
    }
    if (response.ok && !exposeIssueUrl && value && typeof value === "object") {
      delete (value as { url?: unknown }).url;
    }
    const retryAfter = response.headers.get("retry-after");
    return json(response.status, value, retryAfter ? { "retry-after": retryAfter } : {});
  };

  return {
    maxBodyBytes,
    configured: Boolean(secretKey),

    /**
     * Forward a report the widget posted. `session` is the request's `x-infrar-report-session`
     * header, used when the report names none.
     */
    async forwardReport(request: {
      body: string | Uint8Array;
      contentType?: string | null;
      reporter?: unknown;
      clientAddress?: string | null;
      session?: unknown;
    }): Promise<PlainResponse> {
      if (!secretKey) return notConfigured();
      if (!/^application\/json\b/i.test(request.contentType ?? "")) {
        return problem(415, "FEEDBACK_REPORT_INVALID", "Send the report as JSON.");
      }
      if (byteLength(request.body) > maxBodyBytes) {
        return problem(413, "FEEDBACK_REPORT_TOO_LARGE", "The report is too large.");
      }
      let report: Record<string, unknown> | null;
      try {
        report = JSON.parse(asText(request.body));
      } catch {
        report = null;
      }
      if (!report || typeof report !== "object" || Array.isArray(report)) {
        return problem(400, "FEEDBACK_REPORT_INVALID", "The report is not a JSON object.");
      }
      // Only this server says who the user is and collects the logs: the browser's claims go.
      delete report.reporter;
      delete report.proof;
      delete report.logs;
      const accepted = acceptedReporter(request.reporter);
      if (accepted) report.reporter = accepted;
      const id = sessionOf(report.session) ?? sessionOf(request.session);
      if (id) report.session = id;
      else delete report.session;
      if (report.kind === "bug" && id) {
        const logs = await collectReportLogs({
          session: id,
          services: logServices,
          secretKey,
          ...(options.localLogs ? { local: options.localLogs } : {}),
          fetch: fetchImpl,
          ...(options.logsTimeoutMs ? { timeoutMs: options.logsTimeoutMs } : {}),
          maxLinesPerService,
          maxBytesPerReport,
        });
        if (logs && logs.length > 0) report.logs = logs;
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (request.clientAddress) {
        // An opaque value per user address: Infrar can count it for its limits, never read it.
        headers["x-infrar-reporter-address"] = createHmac("sha256", secretKey)
          .update(request.clientAddress)
          .digest("hex");
      }
      return upstream("/api/feedback/v1/reports", {
        method: "POST",
        headers,
        body: JSON.stringify(report),
      });
    },

    /** Forward the widget's question about the reports this browser sent (`clientIds=a,b`). */
    async reportStatus(clientIds: string | null | undefined): Promise<PlainResponse> {
      if (!secretKey) return notConfigured();
      const ids = (clientIds ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length === 0 || ids.length > 20 || !ids.every((id) => UUID.test(id))) {
        return problem(400, "FEEDBACK_STATUS_INVALID", "Ask for 1 to 20 report ids.");
      }
      return upstream(
        `/api/feedback/v1/reports/status?clientIds=${encodeURIComponent(ids.join(","))}`,
        { method: "GET", headers: {} },
      );
    },

    /** Verify and handle Infrar's notice that a report was resolved. */
    async handleNotice(request: {
      body: string | Uint8Array;
      signature?: string | null;
      onResolved: (notice: FeedbackNotice) => unknown;
    }): Promise<PlainResponse> {
      if (!secretKey) return notConfigured();
      if (!verifyNotice(request.body, request.signature, secretKey)) {
        return problem(401, "FEEDBACK_NOTICE_SIGNATURE_INVALID", "The signature does not match.");
      }
      let notice: Record<string, unknown> | null;
      try {
        notice = JSON.parse(asText(request.body));
      } catch {
        notice = null;
      }
      if (
        !notice ||
        typeof notice !== "object" ||
        notice.event !== "feedback.resolved" ||
        typeof notice.reference !== "string"
      ) {
        return problem(400, "FEEDBACK_NOTICE_INVALID", "The notice is not one this server knows.");
      }
      try {
        await request.onResolved(notice as unknown as FeedbackNotice);
      } catch {
        return problem(500, "FEEDBACK_NOTICE_FAILED", "The notice could not be handled.");
      }
      return { status: 204, headers: {}, body: "" };
    },
  };
}
