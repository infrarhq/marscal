import { parentPort, workerData } from "node:worker_threads";
import type { Interval } from "@marscal/core";
import ICAL from "ical.js";
import { DateTime, IANAZone } from "luxon";
import type { RemoteEvent } from "./types.js";

/**
 * Reads calendar data that strangers write: a calendar server chosen by a member, an event
 * from an invitation. One recurrence rule can keep the expansion busy for hours without
 * yielding, so production code goes through ical-busy.ts, which runs this file in a worker
 * thread and ends it. Imports are packages only: Node loads this file directly in development.
 */

/** Hard cap on expanded occurrences per recurring event, against runaway rules. */
const MAX_OCCURRENCES = 20_000;
/** Longer titles and ids are cut: a stranger can write a book there. */
const MAX_TEXT = 500;

export interface IcalWork {
  marscalIcal: true;
  documents: string[];
  range: Interval;
  zone: string;
  /** Titles and ids too, for the review; otherwise only busy intervals. */
  details: boolean;
}

function toMillis(time: ICAL.Time, zone: string): number {
  // All-day and floating times have no zone of their own: read them in the host's zone.
  if (time.isDate || time.zone === ICAL.Timezone.localTimezone || !time.zone) {
    return DateTime.fromObject(
      {
        year: time.year,
        month: time.month,
        day: time.day,
        hour: time.hour,
        minute: time.minute,
        second: time.second,
      },
      { zone },
    ).toMillis();
  }
  return time.toJSDate().getTime();
}

/** Busy intervals from iCalendar data: skips events marked as free and clips to `range`. */
export function busyFromIcs(data: string, range: Interval, zone: string): Interval[] {
  return eventsFromIcs(data, range, zone)
    .filter((e) => e.busy)
    .map((e) => ({ start: Math.max(e.start, range.start), end: Math.min(e.end, range.end) }));
}

/** The events that touch `range`: expands recurrences and exceptions, skips cancelled ones. */
export function eventsFromIcs(data: string, range: Interval, zone: string): RemoteEvent[] {
  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(data));
  } catch {
    return [];
  }
  // Definitions count for this document only: another one may give the same name other rules.
  ICAL.TimezoneService.reset();
  for (const vtz of root.getAllSubcomponents("vtimezone")) {
    const tzid = vtz.getFirstPropertyValue("tzid");
    if (typeof tzid === "string" && tzid) ICAL.TimezoneService.register(vtz);
  }

  const vevents = root.getAllSubcomponents("vevent");
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Component[] = [];
  for (const v of vevents) {
    if (v.hasProperty("recurrence-id")) exceptions.push(v);
    else masters.set(String(v.getFirstPropertyValue("uid") ?? Math.random()), new ICAL.Event(v));
  }
  for (const ex of exceptions) {
    const master = masters.get(String(ex.getFirstPropertyValue("uid")));
    if (master) master.relateException(ex);
    else masters.set(`${Math.random()}`, new ICAL.Event(ex));
  }

  const out: RemoteEvent[] = [];
  const text = (c: ICAL.Component, name: string) => String(c.getFirstPropertyValue(name) ?? "");
  /** Some servers name a zone without defining it: the name is enough when it is a known one. */
  const zoneOf = (comp: ICAL.Component) => {
    const tzid = comp.getFirstProperty("dtstart")?.getParameter("tzid");
    return typeof tzid === "string" && IANAZone.isValidZone(tzid) ? tzid : zone;
  };
  const push = (start: ICAL.Time, end: ICAL.Time, comp: ICAL.Component) => {
    if (text(comp, "status").toUpperCase() === "CANCELLED") return;
    const s = toMillis(start, zoneOf(comp));
    const e = toMillis(end, zoneOf(comp));
    if (e > range.start && s < range.end)
      out.push({
        uid: text(comp, "uid").slice(0, MAX_TEXT),
        title: text(comp, "summary").slice(0, MAX_TEXT),
        start: s,
        end: e,
        allDay: start.isDate,
        busy: text(comp, "transp").toUpperCase() !== "TRANSPARENT",
      });
  };

  for (const ev of masters.values()) {
    if (!ev.isRecurring()) {
      push(ev.startDate, ev.endDate, ev.component);
      continue;
    }
    const eventZone = zoneOf(ev.component);
    const it = ev.iterator();
    for (let i = 0; i < MAX_OCCURRENCES; i++) {
      const next = it.next();
      if (!next) break;
      if (toMillis(next, eventZone) >= range.end) break;
      const detail = ev.getOccurrenceDetails(next);
      push(detail.startDate, detail.endDate, detail.item.component);
    }
  }
  return out;
}

const work = workerData as IcalWork | null;
if (parentPort && work?.marscalIcal) {
  parentPort.postMessage("ready");
  for (const document of work.documents)
    parentPort.postMessage(
      (work.details ? eventsFromIcs : busyFromIcs)(document, work.range, work.zone),
    );
  parentPort.close();
}
