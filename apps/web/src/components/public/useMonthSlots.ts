import type { SlotsResponse } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";

export type Slot = SlotsResponse["slots"][number];

/** First day of a "yyyy-MM" month in a zone. */
export function monthStart(monthKey: string, zone: string): DateTime {
  return DateTime.fromISO(`${monthKey}-01`, { zone }).startOf("month");
}

/** Slot range for a month in the display zone, starting no earlier than now. */
function monthRange(month: DateTime): { start: string; end: string } | null {
  const now = DateTime.now();
  const end = month.plus({ months: 1 });
  if (end <= now) return null;
  const start = month < now ? now : month;
  return {
    start: start.toUTC().toISO({ suppressMilliseconds: true }) ?? "",
    end: end.toUTC().toISO({ suppressMilliseconds: true }) ?? "",
  };
}

/**
 * Open slots for the visible month, cached per month, zone and duration, with
 * the next month prefetched so paging forward feels instant.
 */
export function useMonthSlots(
  eventTypeId: string,
  monthKey: string,
  zone: string,
  durationMinutes: number | undefined,
) {
  const [cache, setCache] = useState<Record<string, Slot[]>>({});
  const [failure, setFailure] = useState<{ key: string; error: unknown }>();
  const [version, setVersion] = useState(0);
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const inflight = useRef(new Set<string>());

  const keyOf = useCallback(
    (m: string) => `${eventTypeId}|${durationMinutes ?? ""}|${zone}|${m}|${version}`,
    [eventTypeId, durationMinutes, zone, version],
  );

  useEffect(() => {
    const load = async (m: DateTime, primary: boolean) => {
      const k = keyOf(m.toFormat("yyyy-MM"));
      if (inflight.current.has(k) || k in cacheRef.current) return;
      const range = monthRange(m);
      if (!range) {
        setCache((c) => ({ ...c, [k]: [] }));
        return;
      }
      inflight.current.add(k);
      try {
        const res = await api.slots(eventTypeId, range.start, range.end, durationMinutes);
        setCache((c) => ({ ...c, [k]: res.slots }));
      } catch (error) {
        if (primary) setFailure({ key: k, error });
      } finally {
        inflight.current.delete(k);
      }
    };
    const month = monthStart(monthKey, zone);
    void load(month, true).then(() => load(month.plus({ months: 1 }), false));
  }, [eventTypeId, durationMinutes, monthKey, zone, keyOf]);

  const refresh = useCallback(() => {
    setFailure(undefined);
    setVersion((v) => v + 1);
  }, []);

  const key = keyOf(monthKey);
  return { slots: cache[key], error: failure?.key === key ? failure.error : undefined, refresh };
}
