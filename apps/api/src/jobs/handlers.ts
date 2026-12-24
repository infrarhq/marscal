import {
  attendeePayload,
  bookingPayload,
  deliverWebhook,
  enqueueWebhooks,
} from "../automation/webhooks.js";
import { reminderGroup, runWorkflow, scheduleWorkflows } from "../automation/workflows.js";
import type { CalendarService } from "../calendars/service.js";
import { cloudAccess, loadCloudState, requireEmailAllowance } from "../cloud.js";
import type { Config } from "../config.js";
import { type Db, withTx } from "../db/pool.js";
import type { SecretBox } from "../lib/secretbox.js";
import type { BookingEvent } from "../modules/bookings/notifier.js";
import type { MeetingLinkJob } from "../modules/bookings/service.js";
import { loadBookingDetails } from "../notifications/booking-details.js";
import { bookingEmails } from "../notifications/booking-emails.js";
import type { EmailContext } from "../notifications/email-layout.js";
import type { Mailer, MailMessage } from "../notifications/mailer.js";
import { cancelGroup, enqueue, type JobWorker } from "./queue.js";

export interface HandlerDeps {
  config?: Pick<Config, "cloud" | "allowPrivateWebhooks">;
  db: Db;
  box: SecretBox;
  mailer: Mailer;
  calendars: CalendarService;
  email: EmailContext;
  /** Called for every booking event, e.g. to update metrics. */
  onBookingEvent?: (event: BookingEvent) => void;
}

const WEBHOOK_EVENT: Record<BookingEvent["type"], string> = {
  created: "booking.created",
  rescheduled: "booking.rescheduled",
  confirmed: "booking.confirmed",
  rejected: "booking.rejected",
  cancelled: "booking.cancelled",
  seat_added: "booking.seat_added",
  seat_cancelled: "booking.seat_cancelled",
  reschedule_requested: "booking.cancelled",
  attendee_added: "booking.attendee_added",
  attendee_removed: "booking.attendee_removed",
};

/**
 * Fans a committed booking event out into independent, retryable jobs:
 * one per email, calendar write, webhook delivery and workflow run. The
 * fan-out itself is one transaction, so a retry never duplicates work.
 */
async function dispatchBookingEvent(deps: HandlerDeps, event: BookingEvent): Promise<void> {
  await deps.calendars.ensureMeeting(event.bookingId);
  const b = await loadBookingDetails(deps.db, event.bookingId);
  if (!b) return;
  const messages = bookingEmails(deps.email, event, b);

  await withTx(deps.db, async (tx) => {
    for (const m of messages) await enqueue(tx, "email.send", m, { maxAttempts: 6 });

    switch (event.type) {
      case "created":
      case "confirmed":
      case "seat_added":
      case "seat_cancelled":
      case "attendee_added":
      case "attendee_removed":
        await enqueue(tx, "calendar.sync", { bookingId: b.id, action: "upsert" });
        break;
      case "rescheduled":
        await enqueue(tx, "calendar.sync", {
          bookingId: event.previousBookingId,
          action: "delete",
        });
        await enqueue(tx, "calendar.sync", { bookingId: b.id, action: "upsert" });
        await cancelGroup(tx, reminderGroup(event.previousBookingId));
        break;
      case "cancelled":
      case "rejected":
      case "reschedule_requested":
        await enqueue(tx, "calendar.sync", { bookingId: b.id, action: "delete" });
        await cancelGroup(tx, reminderGroup(b.id));
        break;
    }

    if (event.type === "created" || event.type === "confirmed") {
      if (event.type === "created" && b.status === "pending") {
        // Reminders wait for confirmation.
      } else await scheduleWorkflows(tx, b, "booked");
    } else if (event.type === "rescheduled") await scheduleWorkflows(tx, b, "rescheduled");
    else if (event.type === "cancelled" || event.type === "rejected")
      await scheduleWorkflows(tx, b, "cancelled");

    await enqueueWebhooks(
      tx,
      WEBHOOK_EVENT[event.type],
      {
        userIds: [
          ...new Set([
            ...b.hosts.map((h) => h.id),
            ...(b.eventType?.userId ? [b.eventType.userId] : []),
          ]),
        ],
        teamId: b.eventType?.teamId ?? null,
      },
      {
        ...bookingPayload(b),
        ...("reason" in event && event.reason ? { reason: event.reason } : {}),
        ...(event.type === "rescheduled" ? { previousBookingId: event.previousBookingId } : {}),
        ...(event.type === "attendee_added" || event.type === "attendee_removed"
          ? { attendee: attendeePayload(b, event.attendeeId), by: event.by }
          : {}),
      },
    );
  });
  deps.onBookingEvent?.(event);
}

interface LinkEmail {
  message: MailMessage;
  bookingId: string;
  link: string;
  attendeeId: string | null;
}

async function changeMeetingLink(deps: HandlerDeps, change: MeetingLinkJob) {
  const ready = await withTx(deps.db, async (tx) => {
    const b = await deps.calendars.replaceMeetingLink(tx, change);
    if (b === "pending") return false;
    if (!b) return true;
    await enqueue(tx, "calendar.sync", { bookingId: b.id, action: "upsert" });
    const guests = new Map(b.attendees.filter((a) => !a.cancelledAt).map((a) => [a.email, a.id]));
    for (const message of bookingEmails(deps.email, { type: "meeting_link_changed" }, b)) {
      const mail: LinkEmail = {
        message,
        bookingId: b.id,
        link: b.location.value,
        attendeeId: guests.get(message.to) ?? null,
      };
      await enqueue(tx, "booking.link_email", mail, { maxAttempts: 6 });
    }
    return true;
  });
  // Commit a pending provider reference before the worker schedules its retry.
  if (!ready) throw new Error("Meeting link is still being prepared");
}

export function registerHandlers(worker: JobWorker, deps: HandlerDeps): void {
  worker.register("booking.change_link", async (change: MeetingLinkJob, { lastAttempt }) => {
    try {
      await changeMeetingLink(deps, change);
    } catch (error) {
      if (lastAttempt) await deps.calendars.discardPendingLink(deps.db, change.requestId);
      throw error;
    }
  });
  worker.register("calendar.discard_room", (p: { referenceId: string }) =>
    deps.calendars.discardRoom(p.referenceId),
  );
  worker.register(
    "booking.link_email",
    async ({ bookingId, message, link, attendeeId }: LinkEmail) => {
      // A queued retry must not send a superseded link or invite a removed guest.
      const { rowCount } = await deps.db.query(
        `SELECT 1 FROM bookings b WHERE b.id = $1 AND b.status = 'accepted' AND b.start_at > now()
       AND b.location->>'value' = $2 AND (
         EXISTS (SELECT 1 FROM booking_attendees WHERE booking_id = b.id AND cancelled_at IS NULL AND email = $3 AND id = $4)
         OR EXISTS (SELECT 1 FROM booking_hosts h JOIN users u ON u.id = h.user_id
                    WHERE $4 IS NULL AND h.booking_id = b.id AND h.active AND u.email = $3 AND u.disabled_at IS NULL AND u.removed_at IS NULL))`,
        [bookingId, link, message.to, attendeeId],
      );
      if (!rowCount) return;
      if (deps.config) await requireEmailAllowance(deps.db, deps.config);
      await deps.mailer.send(message);
    },
  );
  worker.register("booking.event", (event: BookingEvent) => dispatchBookingEvent(deps, event));
  worker.register("email.send", async (m: MailMessage) => {
    if (deps.config) await requireEmailAllowance(deps.db, deps.config);
    await deps.mailer.send(m);
  });
  worker.register("calendar.sync", (p: { bookingId: string; action: "upsert" | "delete" }) =>
    deps.calendars.syncBooking(p.bookingId, p.action),
  );
  worker.register("webhook.deliver", async (p: Parameters<typeof deliverWebhook>[2]) => {
    if (deps.config?.cloud && !cloudAccess(deps.config, await loadCloudState(deps.db)).teamFeatures)
      return;
    await deliverWebhook(deps.db, deps.box, p, deps.config?.allowPrivateWebhooks);
  });
  worker.register("workflow.run", (p: Parameters<typeof runWorkflow>[3]) =>
    runWorkflow(
      deps.db,
      deps.email,
      (m) => enqueue(deps.db, "email.send", m, { maxAttempts: 6 }),
      p,
      deps.config,
    ),
  );
  worker.register(
    "routing.webhook",
    async (p: { userIds: string[]; teamId: string | null; data: unknown }) => {
      await enqueueWebhooks(
        deps.db,
        "routing_form.submitted",
        { userIds: p.userIds, teamId: p.teamId },
        p.data,
      );
    },
  );
}
