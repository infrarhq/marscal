import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { Interval } from "@marscal/core";
import type { IcalWork } from "./ical-worker.js";
import type { RemoteEvent } from "./types.js";

/** An ordinary event takes well under a millisecond. */
const DOCUMENT_MS = 1000;
const START_MS = 5000;
const MAX_WORKERS = 4;
const MAX_UNREADABLE = 3;
const REMEMBERED = 1000;

/** Next to this file in the sources, next to main.js in the bundle. */
const workerFile = new URL(
  import.meta.url.endsWith(".ts") ? "./ical-worker.ts" : "./ical-worker.js",
  import.meta.url,
);

/** Documents that had to be interrupted: asking again must not cost another second. */
const unreadable = new Set<string>();
const fingerprint = (document: string) => createHash("sha256").update(document).digest("base64");

let running = 0;
const waiting: (() => void)[] = [];

/** Reads documents in order until one of them takes too long; `failed` is its position. */
function read<T>(documents: string[], range: Interval, zone: string, details: boolean) {
  return new Promise<{ found: T[]; failed: number | undefined }>((resolve, reject) => {
    const workerData: IcalWork = { marscalIcal: true, documents, range, zone, details };
    const worker = new Worker(workerFile, {
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const found: T[] = [];
    let ready = false;
    let done = 0;
    const settle = (act: () => void) => {
      clearTimeout(timer);
      worker.removeAllListeners();
      worker.on("error", () => {});
      void worker.terminate();
      act();
    };
    const stuck = () =>
      settle(() =>
        ready
          ? resolve({ found, failed: done })
          : reject(new Error("The calendar reader did not start")),
      );
    let timer = setTimeout(stuck, START_MS);
    worker.on("message", (message: "ready" | T[]) => {
      clearTimeout(timer);
      if (message === "ready") ready = true;
      else {
        for (const item of message) found.push(item);
        done++;
      }
      if (done === documents.length) settle(() => resolve({ found, failed: undefined }));
      else timer = setTimeout(stuck, DOCUMENT_MS);
    });
    // Out of memory, or a document the parser rejects with an exception.
    worker.on("error", stuck);
  });
}

/** Busy intervals of iCalendar documents. */
export const busyFromDocuments = (documents: string[], range: Interval, zone: string) =>
  readAll<Interval>(documents, range, zone, false);

/** Events of iCalendar documents, with their titles. */
export const eventsFromDocuments = (documents: string[], range: Interval, zone: string) =>
  readAll<RemoteEvent>(documents, range, zone, true);

/**
 * Reads iCalendar documents outside the main thread. A document that takes too long is
 * skipped, as an unreadable one is; several of them fail the whole calendar.
 */
async function readAll<T>(
  documents: string[],
  range: Interval,
  zone: string,
  details: boolean,
): Promise<T[]> {
  let left = documents.filter((d) => !unreadable.size || !unreadable.has(fingerprint(d)));
  if (!left.length) return [];
  if (running >= MAX_WORKERS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    const out: T[] = [];
    for (let skipped = 0; left.length; skipped++) {
      if (skipped > MAX_UNREADABLE) throw new Error("The calendar has events that cannot be read");
      const { found, failed } = await read<T>(left, range, zone, details);
      for (const item of found) out.push(item);
      if (failed === undefined) break;
      if (unreadable.size >= REMEMBERED) unreadable.clear();
      unreadable.add(fingerprint(left[failed] as string));
      left = left.slice(failed + 1);
    }
    return out;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
