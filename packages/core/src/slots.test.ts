import { describe, expect, it } from "vitest";
import { pickPooledHost } from "./round-robin.js";
import type { Schedule } from "./schedule.js";
import { computeSlots, findSlot, type HostAvailability, type SlotRules } from "./slots.js";

const H = (h: number, m = 0) => Date.UTC(2026, 9, 19, h, m); // Mon 2026-10-19, UTC
const utc9to12: Schedule = {
  timezone: "UTC",
  rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 720 })),
  overrides: [],
};
const rules: SlotRules = {
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeMinutes: 0,
  bookingWindowDays: null,
};
const day = { start: H(0), end: H(24) };
const now = H(0);
const host = (userId: string, extra: Partial<HostAvailability> = {}): HostAvailability => ({
  userId,
  role: "fixed",
  schedule: utc9to12,
  busy: [],
  ...extra,
});
const hours = (slots: { start: number }[]) =>
  slots.map((s) => new Date(s.start).getUTCHours() + new Date(s.start).getUTCMinutes() / 60);

describe("computeSlots", () => {
  it("steps through the window by the duration", () => {
    expect(hours(computeSlots({ hosts: [host("a")], rules, range: day, now }))).toEqual([
      9, 10, 11,
    ]);
  });

  it("honours a custom interval", () => {
    const s = computeSlots({
      hosts: [host("a")],
      rules: { ...rules, slotIntervalMinutes: 30 },
      range: day,
      now,
    });
    expect(hours(s)).toEqual([9, 9.5, 10, 10.5, 11]);
  });

  it("removes slots overlapping busy time, including buffers", () => {
    const busy = [{ start: H(10), end: H(10, 30) }];
    expect(hours(computeSlots({ hosts: [host("a", { busy })], rules, range: day, now }))).toEqual([
      9, 11,
    ]);
    const buffered = { ...rules, bufferAfterMinutes: 15, slotIntervalMinutes: 15 };
    const s = computeSlots({
      hosts: [host("a", { busy: [{ start: H(11), end: H(11, 30) }] })],
      rules: buffered,
      range: day,
      now,
    });
    // 09:45-10:45 + 15 min buffer touches 11:00 exactly: still allowed; 10:00 is not.
    expect(hours(s)).toEqual([9, 9.25, 9.5, 9.75]);
  });

  it("applies minimum notice and booking window", () => {
    expect(
      hours(
        computeSlots({
          hosts: [host("a")],
          rules: { ...rules, minimumNoticeMinutes: 90 },
          range: day,
          now: H(9),
        }),
      ),
    ).toEqual([11]);
    const twoDays = { start: H(0), end: H(48) };
    const s = computeSlots({
      hosts: [host("a")],
      rules: { ...rules, bookingWindowDays: 1 },
      range: twoDays,
      now: H(8),
    });
    expect(s.every((x) => x.start < H(32))).toBe(true);
    expect(s).toHaveLength(3);
  });

  it("collective: every fixed host must be free", () => {
    const s = computeSlots({
      hosts: [host("a"), host("b", { busy: [{ start: H(9), end: H(10) }] })],
      rules,
      range: day,
      now,
    });
    expect(hours(s)).toEqual([10, 11]);
    expect(s[0]?.hostIds).toEqual(["a", "b"]);
  });

  it("round robin: any pooled host free is enough and is listed", () => {
    const s = computeSlots({
      hosts: [
        host("a", { role: "pooled", busy: [{ start: H(9), end: H(11) }] }),
        host("b", { role: "pooled", busy: [{ start: H(10), end: H(12) }] }),
      ],
      rules,
      range: day,
      now,
    });
    expect(s.map((x) => [hours([x])[0], x.hostIds])).toEqual([
      [9, ["b"]],
      [11, ["a"]],
    ]);
  });

  it("mixed: fixed host plus at least one pooled host", () => {
    const s = computeSlots({
      hosts: [
        host("lead", { busy: [{ start: H(11), end: H(12) }] }),
        host("a", { role: "pooled", busy: [{ start: H(9), end: H(10) }] }),
      ],
      rules,
      range: day,
      now,
    });
    expect(s.map((x) => [hours([x])[0], x.hostIds])).toEqual([[10, ["lead", "a"]]]);
  });

  it("findSlot re-validates a single start", () => {
    const q = { hosts: [host("a")], rules, now };
    expect(findSlot(q, H(10))?.hostIds).toEqual(["a"]);
    expect(findSlot(q, H(10, 15))).toBeUndefined();
    expect(
      findSlot({ ...q, hosts: [host("a", { busy: [{ start: H(10), end: H(11) }] })] }, H(10)),
    ).toBeUndefined();
  });
});

describe("pickPooledHost", () => {
  it("prefers priority, then fair share by weight, then longest wait", () => {
    const base = { priority: 0, weight: 1, recentBookings: 0, lastBookedAt: null };
    expect(
      pickPooledHost([
        { ...base, userId: "a" },
        { ...base, userId: "b", priority: 1 },
      ])?.userId,
    ).toBe("b");
    expect(
      pickPooledHost([
        { ...base, userId: "a", recentBookings: 2, weight: 1 },
        { ...base, userId: "b", recentBookings: 3, weight: 2 },
      ])?.userId,
    ).toBe("b");
    expect(
      pickPooledHost([
        { ...base, userId: "a", recentBookings: 1, lastBookedAt: 200 },
        { ...base, userId: "b", recentBookings: 1, lastBookedAt: 100 },
      ])?.userId,
    ).toBe("b");
    expect(pickPooledHost([])).toBeUndefined();
  });
});

describe("booking limits and seats", () => {
  it("drops days that reached the daily cap and weeks at the weekly cap", () => {
    const limits = { perDay: 2, perWeek: null, timezone: "UTC", existingStarts: [H(9), H(10)] };
    expect(computeSlots({ hosts: [host("a")], rules, range: day, now, limits })).toEqual([]);
    const one = { ...limits, existingStarts: [H(9)] };
    expect(
      hours(
        computeSlots({
          hosts: [host("a", { busy: [{ start: H(9), end: H(10) }] })],
          rules,
          range: day,
          now,
          limits: one,
        }),
      ),
    ).toEqual([10, 11]);
    const weekly = { perDay: null, perWeek: 1, timezone: "UTC", existingStarts: [H(-48)] }; // Saturday before: other ISO week
    expect(
      hours(computeSlots({ hosts: [host("a")], rules, range: day, now, limits: weekly })),
    ).toEqual([9, 10, 11]);
    const sameWeek = { ...weekly, existingStarts: [H(48)] }; // Wednesday, same ISO week
    expect(computeSlots({ hosts: [host("a")], rules, range: day, now, limits: sameWeek })).toEqual(
      [],
    );
  });

  it("keeps a seated booking open until it is full", () => {
    const booked = { start: H(10), end: H(11), taken: 3, hostIds: ["a"] };
    const busy = [{ start: H(10), end: H(11) }];
    const s = computeSlots({
      hosts: [host("a", { busy })],
      rules,
      range: day,
      now,
      seats: { capacity: 4, existing: [booked] },
    });
    expect(s.map((x) => [hours([x])[0], x.seatsLeft, x.joinsExisting ?? false])).toEqual([
      [9, 4, false],
      [10, 1, true],
      [11, 4, false],
    ]);
    const full = computeSlots({
      hosts: [host("a", { busy })],
      rules,
      range: day,
      now,
      seats: { capacity: 3, existing: [booked] },
    });
    expect(hours(full)).toEqual([9, 11]);
  });
});
