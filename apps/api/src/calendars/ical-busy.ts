import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { Interval } from "@marscal/core";
import type { IcalWork } from "./ical-worker.js";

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
function read(documents: string[], range: Interval, zone: string) {
  return new Promise<{ busy: Interval[]; failed: number | undefined }>((resolve, reject) => {
    const workerData: IcalWork = { marscalIcal: true, documents, range, zone };
    const worker = new Worker(workerFile, {
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const busy: Interval[] = [];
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
          ? resolve({ busy, failed: done })
          : reject(new Error("The calendar reader did not start")),
      );
    let timer = setTimeout(stuck, START_MS);
    worker.on("message", (message: "ready" | Interval[]) => {
      clearTimeout(timer);
      if (message === "ready") ready = true;
      else {
        for (const interval of message) busy.push(interval);
        done++;
      }
      if (done === documents.length) settle(() => resolve({ busy, failed: undefined }));
      else timer = setTimeout(stuck, DOCUMENT_MS);
    });
    // Out of memory, or a document the parser rejects with an exception.
    worker.on("error", stuck);
  });
}

/**
 * Busy intervals of iCalendar documents, read outside the main thread. A document that takes
 * too long is skipped, as an unreadable one is; several of them fail the whole calendar.
 */
export async function busyFromDocuments(
  documents: string[],
  range: Interval,
  zone: string,
): Promise<Interval[]> {
  let left = documents.filter((d) => !unreadable.size || !unreadable.has(fingerprint(d)));
  if (!left.length) return [];
  if (running >= MAX_WORKERS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    const out: Interval[] = [];
    for (let skipped = 0; left.length; skipped++) {
      if (skipped > MAX_UNREADABLE) throw new Error("The calendar has events that cannot be read");
      const { busy, failed } = await read(left, range, zone);
      for (const interval of busy) out.push(interval);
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
