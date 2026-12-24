import { DateTime } from "luxon";
import { contains, DAY, type Interval, MINUTE, overlapsAny } from "./interval.js";
import { type Schedule, scheduleWindows } from "./schedule.js";

/**
 * How a host participates in an event:
 * - `fixed`: must attend; every fixed host has to be free.
 * - `pooled`: round-robin pool; at least one pooled host has to be free.
 *
 * Personal event = one fixed host. Collective = all fixed. Round robin = all
 * pooled. Mixed (fixed + pool) is allowed, as in cal.com.
 */
export type HostRole = "fixed" | "pooled";

export interface HostAvailability {
  userId: string;
  role: HostRole;
  schedule: Schedule;
  /** Times the host is already taken: bookings and external calendar events. */
  busy: Interval[];
}

export interface SlotRules {
  durationMinutes: number;
  /** Step between candidate starts. Defaults to the duration. */
  slotIntervalMinutes?: number | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeMinutes: number;
  /** How far ahead guests may book; null means no limit. */
  bookingWindowDays: number | null;
}

/** Caps on how many bookings an event type accepts per calendar day or week. */
export interface BookingLimits {
  perDay: number | null;
  perWeek: number | null;
  /** Zone that defines "day" and "week" (ISO weeks, Monday first). */
  timezone: string;
  /** Start times of the event type's active bookings around the range. */
  existingStarts: number[];
}

/** Group events: several attendees share one booking until it is full. */
export interface SeatsConfig {
  capacity: number;
  /** Active seated bookings of this event type with their attendee count. */
  existing: { start: number; end: number; taken: number; hostIds: string[] }[];
}

export interface SlotQuery {
  hosts: HostAvailability[];
  rules: SlotRules;
  range: Interval;
  now: number;
  limits?: BookingLimits;
  seats?: SeatsConfig;
}

export interface Slot {
  start: number;
  end: number;
  /** Fixed hosts plus every pooled host free at this time. */
  hostIds: string[];
  /** Seated events: seats still free (capacity for a new booking). */
  seatsLeft?: number;
  /** Seated events: joining this existing booking rather than creating one. */
  joinsExisting?: boolean;
}

function limitKeys(limits: BookingLimits, t: number): { day: string; week: string } {
  const d = DateTime.fromMillis(t, { zone: limits.timezone });
  return { day: d.toISODate() as string, week: `${d.weekYear}-W${d.weekNumber}` };
}

/** Removes slots on days or weeks that already reached the event's booking cap. */
function applyLimits(slots: Slot[], limits: BookingLimits): Slot[] {
  if (limits.perDay === null && limits.perWeek === null) return slots;
  const perDay = new Map<string, number>();
  const perWeek = new Map<string, number>();
  for (const t of limits.existingStarts) {
    const k = limitKeys(limits, t);
    perDay.set(k.day, (perDay.get(k.day) ?? 0) + 1);
    perWeek.set(k.week, (perWeek.get(k.week) ?? 0) + 1);
  }
  return slots.filter((s) => {
    if (s.joinsExisting) return true; // taking a seat does not add a booking
    const k = limitKeys(limits, s.start);
    if (limits.perDay !== null && (perDay.get(k.day) ?? 0) >= limits.perDay) return false;
    if (limits.perWeek !== null && (perWeek.get(k.week) ?? 0) >= limits.perWeek) return false;
    return true;
  });
}

interface PreparedHost {
  host: HostAvailability;
  windows: Interval[];
}

function isFree(p: PreparedHost, slot: Interval, rules: SlotRules): boolean {
  if (!p.windows.some((w) => contains(w, slot))) return false;
  const guarded: Interval = {
    start: slot.start - rules.bufferBeforeMinutes * MINUTE,
    end: slot.end + rules.bufferAfterMinutes * MINUTE,
  };
  return !overlapsAny(guarded, p.host.busy);
}

export function computeSlots({ hosts, rules, range, now, limits, seats }: SlotQuery): Slot[] {
  if (hosts.length === 0 || rules.durationMinutes <= 0) return [];
  const duration = rules.durationMinutes * MINUTE;
  const step = (rules.slotIntervalMinutes || rules.durationMinutes) * MINUTE;
  const earliest = Math.max(range.start, now + rules.minimumNoticeMinutes * MINUTE);
  const latest =
    rules.bookingWindowDays === null
      ? range.end
      : Math.min(range.end, now + rules.bookingWindowDays * DAY);
  if (earliest >= latest) return [];

  const lookup: Interval = { start: range.start - duration, end: range.end + duration };
  const prepared: PreparedHost[] = hosts.map((host) => ({
    host,
    windows: scheduleWindows(host.schedule, lookup),
  }));
  const fixed = prepared.filter((p) => p.host.role === "fixed");
  const pooled = prepared.filter((p) => p.host.role === "pooled");

  // Candidate starts follow each window's own grid (09:00, 09:30, ...).
  const candidates = new Set<number>();
  for (const p of fixed.length > 0 ? fixed : pooled) {
    for (const w of p.windows) {
      for (let t = w.start; t + duration <= w.end; t += step) {
        if (t >= earliest && t < latest) candidates.add(t);
      }
    }
  }

  // Seated bookings that still have room are offered as-is: their hosts look
  // busy only because of the booking being joined.
  const joinable = new Map<number, Slot>();
  for (const b of seats?.existing ?? []) {
    if (b.taken < (seats?.capacity ?? 0) && b.start >= earliest && b.start < latest) {
      joinable.set(b.start, {
        start: b.start,
        end: b.end,
        hostIds: b.hostIds,
        seatsLeft: (seats?.capacity ?? 0) - b.taken,
        joinsExisting: true,
      });
    }
  }

  const slots: Slot[] = [];
  for (const start of [...candidates].sort((a, b) => a - b)) {
    if (joinable.has(start)) continue;
    const slot: Interval = { start, end: start + duration };
    if (!fixed.every((p) => isFree(p, slot, rules))) continue;
    const freePool = pooled.filter((p) => isFree(p, slot, rules));
    if (pooled.length > 0 && freePool.length === 0) continue;
    slots.push({
      start,
      end: slot.end,
      hostIds: [...fixed, ...freePool].map((p) => p.host.userId),
      ...(seats ? { seatsLeft: seats.capacity } : {}),
    });
  }
  const merged = [...slots, ...joinable.values()].sort((a, b) => a.start - b.start);
  return limits ? applyLimits(merged, limits) : merged;
}

/** Re-checks one requested start, e.g. right before a booking is written. */
export function findSlot(query: Omit<SlotQuery, "range">, start: number): Slot | undefined {
  return computeSlots({ ...query, range: { start, end: start + 1 } }).find(
    (s) => s.start === start,
  );
}
