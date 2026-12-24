import { cloudAccess, loadCloudState } from "../cloud.js";
import type { Config } from "../config.js";
import type { Db, Queryable } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import {
  activeAttendees,
  type BookingDetails,
  loadBookingDetails,
} from "../notifications/booking-details.js";
import { formatWhen, manageUrl } from "../notifications/booking-emails.js";
import { type EmailContext, renderEmail } from "../notifications/email-layout.js";
import { t } from "../notifications/i18n.js";
import type { MailMessage } from "../notifications/mailer.js";

type Trigger = "booked" | "cancelled" | "rescheduled" | "before_start" | "after_end";

interface WorkflowRow {
  id: string;
  trigger: Trigger;
  offset_minutes: number;
  action: "email_attendees" | "email_hosts" | "email_address";
  email_to: string | null;
  subject: string;
  body: string;
}

/** Group key so a booking's pending reminders can be dropped together. */
export const reminderGroup = (bookingId: string) => `workflows:${bookingId}`;

async function workflowsFor(
  q: Queryable,
  eventTypeId: string,
  triggers: Trigger[],
): Promise<WorkflowRow[]> {
  const { rows } = await q.query<WorkflowRow>(
    `SELECT w.id, w.trigger, w.offset_minutes, w.action, w.email_to, w.subject, w.body
       FROM workflows w JOIN workflow_event_types we ON we.workflow_id = w.id
      WHERE w.active AND we.event_type_id = $1 AND w.trigger = ANY($2::text[])`,
    [eventTypeId, triggers],
  );
  return rows;
}

/**
 * Schedules workflow runs for a booking event: immediate ones now, reminders
 * before the start or follow-ups after the end at their due time.
 */
export async function scheduleWorkflows(
  q: Queryable,
  b: BookingDetails,
  trigger: "booked" | "cancelled" | "rescheduled",
): Promise<void> {
  if (!b.eventType) return;
  const now = Date.now();
  const immediate = await workflowsFor(q, b.eventType.id, [trigger]);
  for (const w of immediate)
    await enqueue(q, "workflow.run", { workflowId: w.id, bookingId: b.id }, { maxAttempts: 4 });
  if (trigger === "cancelled" || b.status !== "accepted") return;

  for (const w of await workflowsFor(q, b.eventType.id, ["before_start", "after_end"])) {
    const at =
      w.trigger === "before_start"
        ? b.startAt.getTime() - w.offset_minutes * 60_000
        : b.endAt.getTime() + w.offset_minutes * 60_000;
    if (at < now && w.trigger === "before_start") continue; // booked too late for this reminder
    await enqueue(
      q,
      "workflow.run",
      { workflowId: w.id, bookingId: b.id },
      { runAt: new Date(Math.max(at, now)), groupKey: reminderGroup(b.id), maxAttempts: 4 },
    );
  }
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? (vars[name] as string) : m,
  );
}

/** Job handler: renders and sends a workflow's emails, if the booking still qualifies. */
export async function runWorkflow(
  db: Db,
  ctx: EmailContext,
  send: (m: MailMessage) => Promise<void>,
  job: { workflowId: string; bookingId: string },
  config?: Pick<Config, "cloud">,
): Promise<void> {
  const { rows } = await db.query<WorkflowRow & { active: boolean; team_id: string | null }>(
    "SELECT * FROM workflows WHERE id = $1",
    [job.workflowId],
  );
  const w = rows[0];
  if (!w?.active) return;
  if (
    config?.cloud &&
    !cloudAccess(config, await loadCloudState(db)).teamFeatures &&
    (w.team_id || w.trigger !== "before_start" || w.action !== "email_attendees")
  )
    return;
  const b = await loadBookingDetails(db, job.bookingId);
  if (!b) return;
  const timed = w.trigger === "before_start" || w.trigger === "after_end";
  if (timed && b.status !== "accepted") return;

  const organizer = b.hosts.find((h) => h.isOrganizer) ?? b.hosts[0];
  const attendees = w.trigger === "cancelled" ? b.attendees : activeAttendees(b);
  const recipients: {
    email: string;
    name: string;
    timezone: string;
    manage?: string;
    notes?: string;
  }[] = [];
  if (w.action === "email_attendees") {
    for (const a of attendees)
      recipients.push({ ...a, manage: manageUrl(ctx, b, a), notes: a.notes });
  } else if (w.action === "email_hosts") {
    for (const h of b.hosts)
      recipients.push({
        ...h,
        notes: attendees
          .map((a) => a.notes)
          .filter(Boolean)
          .join("\n"),
      });
  } else if (w.email_to) {
    recipients.push({
      email: w.email_to,
      name: w.email_to,
      timezone: organizer?.timezone ?? "UTC",
    });
  }

  for (const r of recipients) {
    const vars: Record<string, string> = {
      attendee_name: attendees.map((a) => a.name).join(", "),
      attendee_email: attendees.map((a) => a.email).join(", "),
      host_name: organizer?.name ?? "",
      event_title: b.eventType?.title ?? b.title,
      start_time: formatWhen(b.startAt, b.endAt, r.timezone),
      end_time: b.endAt.toISOString(),
      timezone: r.timezone,
      location: b.location.value,
      manage_url: r.manage ?? `${ctx.publicUrl}/app/bookings`,
      notes: r.notes ?? "",
    };
    const subject = fill(w.subject, vars);
    const bodyText = fill(w.body, vars);
    const { html, text } = renderEmail(ctx, {
      heading: subject,
      intro: bodyText,
      rows: [],
      why: t("why_workflow", { instance: ctx.instanceName }),
    });
    await send({ to: r.email, subject, html, text });
  }
}
