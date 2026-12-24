import { describe, expect, it } from "vitest";
import { type ReviewCalendar, type ReviewEvent, reviewCalendars } from "./calendar-review.js";

const HOUR = 3_600_000;
const event = (title: string, at: number, more: Partial<ReviewEvent> = {}): ReviewEvent => ({
  uid: `${title}@test`,
  title,
  start: at * HOUR,
  end: (at + 1) * HOUR,
  allDay: false,
  busy: true,
  ...more,
});
const calendar = (id: string, more: Partial<ReviewCalendar> = {}): ReviewCalendar => ({
  id,
  externalId: id,
  name: id,
  kind: "own",
  readOnly: false,
  blocks: true,
  destination: false,
  isNew: false,
  lastEventAt: null,
  events: [event(`only in ${id}`, 100)],
  ...more,
});
const rules = (...calendars: ReviewCalendar[]) => reviewCalendars(calendars).map((f) => f.rule);
const three = [event("One", 1), event("Two", 5), event("Three", 9)];

describe("calendar review", () => {
  it("has nothing to say about calendars in order", () => {
    expect(rules(calendar("work", { destination: true }), calendar("home"))).toEqual([]);
  });

  it("finds busy times that do not block bookings", () => {
    const work = calendar("work", { events: [event("Copied", 1)] });
    const luma = calendar("luma", {
      kind: "subscribed",
      blocks: false,
      events: [event("Copied", 1), event("Meetup", 5), event("Maybe", 9, { busy: false })],
    });
    expect(reviewCalendars([work, luma])).toEqual([
      { rule: "not_blocking", calendarIds: ["luma"], events: 1, use: "block" },
    ]);
    // The time of a colleague is not the person's.
    expect(rules(work, { ...luma, kind: "shared" })).toEqual([]);
  });

  it("keeps one of the calendars that several accounts see", () => {
    const seen = calendar("b", { externalId: "a", kind: "shared", readOnly: true });
    const finding = { rule: "same_calendar", keepId: "a", calendarIds: ["b"], use: "ignore" };
    expect(reviewCalendars([seen, calendar("a")])).toEqual([{ ...finding, keepBlocks: true }]);
    // The kept one takes over blocking, or busy times would be lost.
    expect(reviewCalendars([seen, calendar("a", { blocks: false })])).toEqual([
      { ...finding, keepBlocks: true },
    ]);
    const quiet = [{ ...seen, blocks: false }, calendar("a", { blocks: false })];
    expect(reviewCalendars(quiet)).toMatchObject([
      { rule: "not_blocking", calendarIds: ["a"] },
      { ...finding, keepBlocks: false },
    ]);
    // The calendar that receives the bookings is never ignored.
    expect(reviewCalendars([calendar("a"), { ...seen, destination: true }])).toMatchObject([
      { keepId: "b", calendarIds: ["a"] },
    ]);
  });

  it("recognises a whole copy by its events, and not by a few or by most of them", () => {
    const renamed = three.map((e) => ({ ...e, uid: `other ${e.uid}` }));
    const copy = (events: ReviewEvent[]) =>
      rules(calendar("a", { events: three }), calendar("b", { events }));
    expect(copy(renamed)).toEqual(["same_calendar"]);
    expect(copy([...renamed, event("Four", 20)])).toEqual(["repeated"]);
    expect(copy(renamed.slice(0, 2))).toEqual(["repeated"]);
  });

  it("asks about calendars of other people and holidays that block bookings", () => {
    const day = event("Christmas", 24, { allDay: true });
    const found = reviewCalendars([
      calendar("work"),
      calendar("bob", { kind: "shared" }),
      calendar("ann", { kind: "shared", blocks: false }),
      calendar("team", { kind: "shared", destination: true }),
      calendar("holidays", { kind: "reference", readOnly: true, events: [day] }),
      calendar("birthdays", {
        kind: "reference",
        readOnly: true,
        events: [{ ...day, title: "Bob", uid: "b", busy: false }],
      }),
    ]);
    expect(found).toEqual([
      { rule: "shared_blocks", calendarIds: ["bob"], use: "show" },
      { rule: "reference_blocks", calendarIds: ["holidays"], use: "show" },
    ]);
  });

  it("knows a holiday calendar by its name when the server does not say what it is", () => {
    const day = event("Natale", 0, { allDay: true, end: 24 * HOUR });
    const found = reviewCalendars([
      calendar("a", { name: "🇮🇹 Giorni festivi Italia", events: [day] }),
      // Days somebody takes off are theirs, and a festival has times.
      calendar("b", { name: "Ferie", events: [{ ...day, title: "Mare", uid: "m" }] }),
      calendar("c", { name: "Festival", events: [event("Concert", 40)] }),
    ]);
    expect(found).toEqual([{ rule: "reference_blocks", calendarIds: ["a"], use: "show" }]);
  });

  it("proposes to ignore calendars without events for a year, except new ones", () => {
    const empty = { events: [] };
    expect(
      reviewCalendars([
        calendar("old", empty),
        calendar("recent", { ...empty, lastEventAt: 5 }),
        calendar("new", { ...empty, isNew: true }),
        calendar("target", { ...empty, destination: true }),
      ]),
    ).toEqual([{ rule: "unused", calendarIds: ["old"], use: "ignore" }]);
  });

  it("shows an event that has different times in two calendars", () => {
    const invited = calendar("work", { events: [event("Dinner", 20)] });
    const feed = calendar("luma", { kind: "subscribed", events: [event("Dinner", 18)] });
    expect(reviewCalendars([invited, feed])).toEqual([
      {
        rule: "different_times",
        title: "Dinner",
        calendarIds: ["work", "luma"],
        copies: [
          { calendarId: "work", start: 20 * HOUR, allDay: false },
          { calendarId: "luma", start: 18 * HOUR, allDay: false },
        ],
      },
      { rule: "slow_updates", calendarIds: ["luma"] },
    ]);
  });

  it("names a calendar once when two accounts see it", () => {
    const work = calendar("work", { events: [event("Dinner", 20)] });
    const again = { ...work, id: "again", kind: "shared" as const };
    const feed = calendar("luma", { kind: "subscribed", events: [event("Dinner", 18)] });
    expect(reviewCalendars([work, again, feed])[0]).toMatchObject({
      rule: "different_times",
      calendarIds: ["work", "luma"],
    });
  });

  it("does not take the dates of a repeating event for different times", () => {
    const weekly = [1, 169, 337].map((at) => event("Weekly", at));
    expect(
      rules(calendar("a", { events: weekly }), calendar("b", { events: weekly.slice(1) })),
    ).toEqual(["repeated"]);
  });

  it("stays quick with a thousand calendars", () => {
    const many = Array.from({ length: 1000 }, (_, i) =>
      calendar(`c${i}`, { events: three.map((e) => ({ ...e, uid: `${i}`, title: `${i}` })) }),
    );
    const started = performance.now();
    reviewCalendars(many);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
