import type { Db, Queryable } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { signBody } from "../lib/crypto.js";
import { FetchRefused, publicFetch } from "../lib/public-fetch.js";
import type { SecretBox } from "../lib/secretbox.js";
import type { BookingDetails } from "../notifications/booking-details.js";

/** Stable JSON shape sent to webhook receivers. */
export function bookingPayload(b: BookingDetails) {
  return {
    uid: b.uid,
    title: b.title,
    startAt: b.startAt,
    endAt: b.endAt,
    status: b.status,
    location: b.location,
    seatsTotal: b.seatsTotal,
    recurrenceId: b.recurrenceId,
    cancellationReason: b.cancellationReason,
    eventType: b.eventType
      ? {
          id: b.eventType.id,
          slug: b.eventType.slug,
          title: b.eventType.title,
          teamId: b.eventType.teamId,
        }
      : null,
    hosts: b.hosts.map((h) => ({
      name: h.name,
      email: h.email,
      timezone: h.timezone,
      isOrganizer: h.isOrganizer,
    })),
    attendees: b.attendees.map((a) => ({
      name: a.name,
      email: a.email,
      timezone: a.timezone,
      notes: a.notes,
      responses: a.responses,
      cancelled: a.cancelledAt !== null,
      addedBy: a.addedBy,
    })),
  };
}

/** The person an `attendee_added` or `attendee_removed` event is about. */
export function attendeePayload(b: BookingDetails, attendeeId: string) {
  const a = b.attendees.find((x) => x.id === attendeeId);
  return a ? { name: a.name, email: a.email, timezone: a.timezone, addedBy: a.addedBy } : null;
}

/**
 * Queues one delivery per subscribed webhook. Personal events notify the
 * owner's webhooks; team events notify the team's webhooks and each host's.
 */
export async function enqueueWebhooks(
  q: Queryable,
  event: string,
  scope: { userIds: string[]; teamId: string | null },
  data: unknown,
): Promise<void> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT id FROM webhooks
      WHERE active AND $1 = ANY(events)
        AND (user_id = ANY($2::uuid[]) OR ($3::uuid IS NOT NULL AND team_id = $3))`,
    [event, scope.userIds, scope.teamId],
  );
  const body = { event, createdAt: new Date().toISOString(), data };
  for (const w of rows)
    await enqueue(q, "webhook.deliver", { webhookId: w.id, event, body }, { maxAttempts: 6 });
}

/** Job handler: POSTs the payload, signed with HMAC-SHA256, and logs the delivery. */
export async function deliverWebhook(
  db: Db,
  box: SecretBox,
  job: { webhookId: string; event: string; body: unknown },
  allowPrivate = false,
): Promise<void> {
  const { rows } = await db.query<{ url: string; secret: Buffer; active: boolean }>(
    "SELECT url, secret, active FROM webhooks WHERE id = $1",
    [job.webhookId],
  );
  const hook = rows[0];
  if (!hook?.active) return;
  const body = JSON.stringify(job.body);
  const started = Date.now();
  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await publicFetch({ allowPrivate, maxBytes: 1024 * 1024 })(hook.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "marscal-webhooks/1",
        "x-marscal-event": job.event,
        "x-marscal-signature": `sha256=${signBody(box.open(hook.secret), body)}`,
      },
      body,
      redirect: "manual",
    });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err instanceof FetchRefused ? err.message : "The endpoint could not be reached";
  }
  await db.query(
    "INSERT INTO webhook_deliveries (webhook_id, event, status_code, success, error, duration_ms) VALUES ($1, $2, $3, $4, $5, $6)",
    [job.webhookId, job.event, status, error === null, error, Date.now() - started],
  );
  if (error) throw new Error(`webhook delivery failed: ${error}`);
}
