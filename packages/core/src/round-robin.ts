export interface PoolMember {
  userId: string;
  /** Higher priority hosts are always preferred when free. */
  priority: number;
  /** Relative share of bookings; a weight of 2 receives twice as many as 1. */
  weight: number;
  /** Accepted bookings of this event type in the fairness period. */
  recentBookings: number;
  /** Epoch ms of the host's latest booking of this event type, if any. */
  lastBookedAt: number | null;
}

/**
 * Picks the pooled host for a booking among those free at the slot.
 * Order: highest priority, then lowest bookings-to-weight ratio, then whoever
 * waited longest since their last booking, then user id for determinism.
 */
export function pickPooledHost(free: readonly PoolMember[]): PoolMember | undefined {
  return [...free].sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    const ra = a.recentBookings / Math.max(a.weight, 1e-9);
    const rb = b.recentBookings / Math.max(b.weight, 1e-9);
    if (ra !== rb) return ra - rb;
    const la = a.lastBookedAt ?? Number.NEGATIVE_INFINITY;
    const lb = b.lastBookedAt ?? Number.NEGATIVE_INFINITY;
    if (la !== lb) return la - lb;
    return a.userId < b.userId ? -1 : 1;
  })[0];
}
