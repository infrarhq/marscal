import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import {
  InvalidScheduleError,
  type Schedule,
  scheduleWindows,
  validateSchedule,
} from "./schedule.js";

const rome = (iso: string) => DateTime.fromISO(iso, { zone: "Europe/Rome" }).toMillis();
const fmt = (ms: number) =>
  DateTime.fromMillis(ms, { zone: "Europe/Rome" }).toFormat("yyyy-MM-dd HH:mm");

const weekdays9to17: Schedule = {
  timezone: "Europe/Rome",
  rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  overrides: [],
};

describe("scheduleWindows", () => {
  it("expands weekly rules in the schedule's zone and skips weekends", () => {
    // Fri 2026-10-16 to Mon 2026-10-19
    const w = scheduleWindows(weekdays9to17, {
      start: rome("2026-10-16T00:00"),
      end: rome("2026-10-20T00:00"),
    });
    expect(w.map((i) => `${fmt(i.start)}-${fmt(i.end)}`)).toEqual([
      "2026-10-16 09:00-2026-10-16 17:00",
      "2026-10-19 09:00-2026-10-19 17:00",
    ]);
  });

  it("keeps wall-clock hours across the autumn DST change", () => {
    // Europe/Rome leaves DST on Sun 2026-10-25; Mon 26 is UTC+1.
    const w = scheduleWindows(weekdays9to17, {
      start: rome("2026-10-23T00:00"),
      end: rome("2026-10-27T00:00"),
    });
    expect(w.map((i) => fmt(i.start))).toEqual(["2026-10-23 09:00", "2026-10-26 09:00"]);
    expect(new Date(w[0]?.start ?? 0).toISOString()).toBe("2026-10-23T07:00:00.000Z");
    expect(new Date(w[1]?.start ?? 0).toISOString()).toBe("2026-10-26T08:00:00.000Z");
  });

  it("lets a date override replace or cancel a day", () => {
    const s: Schedule = {
      ...weekdays9to17,
      overrides: [
        { date: "2026-10-19", ranges: [] },
        { date: "2026-10-20", ranges: [{ startMinute: 600, endMinute: 660 }] },
      ],
    };
    const w = scheduleWindows(s, {
      start: rome("2026-10-19T00:00"),
      end: rome("2026-10-21T00:00"),
    });
    expect(w.map((i) => `${fmt(i.start)}-${fmt(i.end)}`)).toEqual([
      "2026-10-20 10:00-2026-10-20 11:00",
    ]);
  });

  it("supports windows running until midnight", () => {
    const s: Schedule = {
      timezone: "UTC",
      rules: [{ weekday: 5, startMinute: 1320, endMinute: 1440 }],
      overrides: [],
    };
    const start = Date.UTC(2026, 9, 16);
    const w = scheduleWindows(s, { start, end: start + 86_400_000 });
    expect(w).toEqual([{ start: Date.UTC(2026, 9, 16, 22), end: Date.UTC(2026, 9, 17) }]);
  });
});

describe("validateSchedule", () => {
  it("rejects unknown zones and inverted ranges", () => {
    expect(() => validateSchedule({ ...weekdays9to17, timezone: "Mars/Olympus" })).toThrow(
      InvalidScheduleError,
    );
    expect(() =>
      validateSchedule({
        ...weekdays9to17,
        rules: [{ weekday: 1, startMinute: 600, endMinute: 540 }],
      }),
    ).toThrow(InvalidScheduleError);
    expect(() => validateSchedule(weekdays9to17)).not.toThrow();
  });
});
