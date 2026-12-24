import type { Interval } from "./interval.js";

/** An event as the review sees it: no guests, notes or places. */
export interface ReviewEvent extends Interval {
  uid: string;
  title: string;
  allDay: boolean;
  /** It takes the person's time: not marked as free, not declined. */
  busy: boolean;
}

export interface ReviewCalendar {
  id: string;
  /** The provider's id. Two accounts that see one calendar give the same. */
  externalId: string;
  name: string;
  kind: "own" | "shared" | "subscribed" | "reference";
  readOnly: boolean;
  /** Its busy times block bookings. */
  blocks: boolean;
  /** It receives the new bookings. */
  destination: boolean;
  /** It appeared a short while ago: no events yet says nothing. */
  isNew: boolean;
  /** The last event of the past year, for a calendar without upcoming ones. */
  lastEventAt: number | null;
  /** The upcoming events. */
  events: ReviewEvent[];
}

/** What a calendar does in Marscal. */
export type CalendarUse = "block" | "show" | "ignore";

/** Something worth a look. `use` is the proposal for `calendarIds`; without it there is nothing to change. */
export type CalendarFinding =
  | {
      rule: "different_times";
      calendarIds: string[];
      title: string;
      copies: { calendarId: string; start: number; allDay: boolean }[];
    }
  | { rule: "not_blocking"; calendarIds: string[]; events: number; use: "block" }
  | {
      rule: "same_calendar";
      keepId: string;
      /** The one to keep takes over blocking bookings from the others. */
      keepBlocks: boolean;
      calendarIds: string[];
      use: "ignore";
    }
  | { rule: "shared_blocks"; calendarIds: string[]; use: "show" }
  | { rule: "reference_blocks"; calendarIds: string[]; use: "show" }
  | { rule: "unused"; calendarIds: string[]; use: "ignore" }
  | { rule: "slow_updates"; calendarIds: string[] }
  | { rule: "repeated"; calendarIds: string[]; events: number };

/** Fewer equal events may be a coincidence. */
const SAME_EVENTS = 3;

/** CalDAV servers do not say what a calendar is for, so its name and whole days have to tell. */
const REFERENCE_NAME =
  /holiday|festiv|feiertag|férié|feriado|birthday|complean|geburtstag|anniversaire|cumplea/i;

/** Two copies of an event share its id, or its title and times when a provider renames the id. */
function keys(e: ReviewEvent): string[] {
  const title = e.title.trim().toLowerCase();
  return [`id ${e.uid} ${e.start}`, ...(title ? [`at ${e.start} ${e.end} ${title}`] : [])];
}

/** All the busy events in one text, or undefined when they are too few to compare. */
function fingerprint(c: ReviewCalendar): string | undefined {
  const busy = c.events.filter((e) => e.busy && e.title.trim());
  if (busy.length < SAME_EVENTS || busy.length !== c.events.filter((e) => e.busy).length) return;
  return JSON.stringify(busy.map((e) => keys(e)[1]).sort());
}

/**
 * Compares the calendars a person connected and says what does not add up. The most urgent
 * first: what can lead to a double booking, then what hides free time, then tidiness.
 * Calendars that could not be read, or that the person ignores, do not belong in the input.
 */
export function reviewCalendars(calendars: readonly ReviewCalendar[]): CalendarFinding[] {
  const findings: CalendarFinding[] = [];
  const add = (f: CalendarFinding) => {
    if (f.calendarIds.length) findings.push(f);
  };
  // One calendar seen from several accounts, or copied whole, counts as one from here on.
  const groups: { prints: Set<string>; members: ReviewCalendar[] }[] = [];
  for (const c of calendars) {
    const prints = [`id ${c.externalId}`, fingerprint(c)].filter((p) => p !== undefined);
    const group = groups.find((g) => prints.some((p) => g.prints.has(p)));
    if (!group) groups.push({ prints: new Set(prints), members: [c] });
    else {
      group.members.push(c);
      for (const p of prints) group.prints.add(p);
    }
  }
  const rank = (c: ReviewCalendar) =>
    (c.destination ? 8 : 0) +
    (c.kind === "own" ? 4 : 0) +
    (c.readOnly ? 0 : 2) +
    (c.blocks ? 1 : 0);
  const single: ReviewCalendar[] = [];
  const repeated: CalendarFinding[] = [];
  for (const { members } of groups) {
    const [keep, ...others] = members.sort((a, b) => rank(b) - rank(a));
    if (!keep) continue;
    const blocks = members.some((c) => c.blocks);
    single.push({ ...keep, blocks });
    if (others.length)
      repeated.push({
        rule: "same_calendar",
        keepId: keep.id,
        keepBlocks: blocks,
        calendarIds: others.map((c) => c.id),
        use: "ignore",
      });
  }

  const known = new Map(
    single.map((c) => [c.id, new Set(c.events.filter((e) => e.busy).flatMap(keys))]),
  );
  const has = (c: ReviewCalendar, e: ReviewEvent) => keys(e).some((k) => known.get(c.id)?.has(k));
  const blocking = single.filter((c) => c.blocks && c.events.length);

  addDifferentTimes(single, add);

  // Busy times that nothing blocks. Calendars of other people are not the person's time.
  for (const c of single) {
    if (c.blocks || (c.kind !== "own" && c.kind !== "subscribed")) continue;
    const events = c.events.filter((e) => e.busy && !blocking.some((b) => has(b, e))).length;
    if (events) add({ rule: "not_blocking", calendarIds: [c.id], events, use: "block" });
  }
  for (const f of repeated) add(f);

  const ids = (test: (c: ReviewCalendar) => boolean) => single.filter(test).map((c) => c.id);
  const isReference = (c: ReviewCalendar) =>
    c.kind === "reference" ||
    ((c.readOnly || REFERENCE_NAME.test(c.name)) && c.events.every((e) => e.allDay));
  const inTheWay = (c: ReviewCalendar) =>
    c.blocks && !c.destination && c.events.some((e) => e.busy);
  add({
    rule: "shared_blocks",
    calendarIds: ids((c) => inTheWay(c) && c.kind === "shared"),
    use: "show",
  });
  add({
    rule: "reference_blocks",
    calendarIds: ids((c) => inTheWay(c) && c.kind !== "shared" && isReference(c)),
    use: "show",
  });
  add({
    rule: "unused",
    calendarIds: ids(
      (c) => !c.events.length && c.lastEventAt === null && !c.destination && !c.isNew,
    ),
    use: "ignore",
  });
  add({
    rule: "slow_updates",
    calendarIds: ids((c) => c.kind === "subscribed" && c.blocks && c.events.length > 0),
  });

  for (const [i, a] of blocking.entries())
    for (const b of blocking.slice(i + 1)) {
      const events = a.events.filter((e) => e.busy && has(b, e)).length;
      if (events) add({ rule: "repeated", calendarIds: [a.id, b.id], events });
    }
  return findings;
}

/**
 * Copies of one event that disagree on when it is: an invitation that was moved while a
 * subscription still has the old time. Repeating events share one id, so an id that a
 * calendar has more than once says nothing.
 */
function addDifferentTimes(
  calendars: readonly ReviewCalendar[],
  add: (f: CalendarFinding) => void,
): void {
  const byId = new Map<string, { calendarId: string; event: ReviewEvent }[]>();
  for (const c of calendars)
    for (const event of c.events) {
      const found = byId.get(event.uid);
      if (found) found.push({ calendarId: c.id, event });
      else byId.set(event.uid, [{ calendarId: c.id, event }]);
    }
  const different = [...byId.values()].filter(
    (found) =>
      new Set(found.map((f) => f.calendarId)).size === found.length &&
      new Set(found.map((f) => `${f.event.start} ${f.event.end}`)).size > 1,
  );
  const first = (found: { event: ReviewEvent }[]) => Math.min(...found.map((f) => f.event.start));
  for (const found of different.sort((a, b) => first(a) - first(b)))
    add({
      rule: "different_times",
      calendarIds: found.map((f) => f.calendarId),
      title: found.find((f) => f.event.title)?.event.title ?? "",
      copies: found.map(({ calendarId, event }) => ({
        calendarId,
        start: event.start,
        allDay: event.allDay,
      })),
    });
}
