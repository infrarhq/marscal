import {
  type EventType,
  EventTypeInput,
  type Schedule,
  ScheduleInput,
  slugify,
  Uuid,
  WORKFLOW_VARIABLES,
  type Workflow,
  WorkflowInput,
} from "@marscal/contracts";
import { type Static, Type as T, type TSchema } from "@sinclair/typebox";
import { DateTime } from "luxon";
import { requireCloudTeam } from "../cloud.js";
import { badRequest, notFound } from "../lib/errors.js";
import {
  createWorkflow,
  deleteWorkflow,
  isPersonalReminder,
  listWorkflows,
  updateWorkflow,
} from "../modules/automation.js";
import {
  createEventType,
  deleteEventType,
  eventTypeInput,
  listEventTypes,
  updateEventType,
  visibleEventType,
} from "../modules/event-types.js";
import { addTimeAway, deleteTimeAway, listTimeAway } from "../modules/out-of-office.js";
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  updateSchedule,
} from "../modules/schedules.js";
import {
  countWrite,
  dayRange,
  input,
  local,
  READ,
  recordWrite,
  Timezone,
  type Tool,
  type ToolContext,
  tool,
  zoneFor,
} from "./tool.js";

/** The setup decides what guests can book. Nobody gets an email when it changes. */
const ADD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const REPLACE = { ...ADD, destructiveHint: true, idempotentHint: true };
/** Workflows send emails to guests later on. */
const OUTSIDE = { openWorldHint: true };

const about = <S extends TSchema>(schema: S, description: string): S => ({
  ...schema,
  description,
});
const optional = <P extends Record<string, TSchema>>(properties: P) =>
  T.Partial(T.Object(properties)).properties;

type Target = "event_type" | "schedule" | "time_away" | "workflow";

/** One change to the setup: counted against the hourly limit first, in the audit log after. */
async function change<R>(
  ctx: ToolContext,
  target: Target,
  verb: "create" | "update" | "delete",
  run: () => Promise<R>,
  id: (result: R) => string,
): Promise<R> {
  await countWrite(ctx);
  const result = await run();
  await recordWrite(ctx, `${target}_${verb}`, { type: target, id: id(result) });
  return result;
}

async function remove(ctx: ToolContext, target: Target, id: string, run: () => Promise<void>) {
  await change(ctx, target, "delete", run, () => id);
}

// ── Event types ───────────────────────────────────────────────────────────

const e = EventTypeInput.properties;
const EVENT_SETTINGS = {
  title: about(e.title, "Shown to guests."),
  durationMinutes: about(e.durationMinutes, "Length of the meeting."),
  slug: about(e.slug, "Last part of the booking link. Changing it breaks links already shared."),
  description: about(e.description, "Shown to guests on the booking page."),
  durationOptions: about(e.durationOptions, "Other lengths guests can choose."),
  hidden: about(e.hidden, "True keeps it off the public page: only people with the link can book."),
  requiresConfirmation: about(e.requiresConfirmation, "True when a host approves each booking."),
  location: about(
    e.location,
    "Where it takes place. google_meet and microsoft_teams need a connected calendar of that provider as the destination. video is a meeting link made by Marscal.",
  ),
  questions: about(
    e.questions,
    "Questions beyond name, email and notes, which are always there. The list replaces the one before. id is lowercase with underscores. select, radio and multiselect need options.",
  ),
  scheduleId: about(
    e.scheduleId,
    "Working hours from list_schedules. Null uses the default ones. Only for personal event types.",
  ),
  minimumNoticeMinutes: about(e.minimumNoticeMinutes, "How long before the start guests can book."),
  bookingWindowDays: about(
    e.bookingWindowDays,
    "How many days ahead guests can book. Null: no limit.",
  ),
  bufferBeforeMinutes: about(e.bufferBeforeMinutes, "Free time kept before each meeting."),
  bufferAfterMinutes: about(e.bufferAfterMinutes, "Free time kept after each meeting."),
  slotIntervalMinutes: about(
    e.slotIntervalMinutes,
    "Distance between start times. Null: the length of the meeting.",
  ),
  maxBookingsPerDay: about(e.maxBookingsPerDay, "Null: no limit."),
  maxBookingsPerWeek: about(e.maxBookingsPerWeek, "Null: no limit."),
  minimumCancelNoticeMinutes: about(
    e.minimumCancelNoticeMinutes,
    "How long before the start guests can still cancel or move it.",
  ),
  seatsPerSlot: about(e.seatsPerSlot, "How many guests can book the same time. Null: one."),
  seatsShowAttendees: about(e.seatsShowAttendees, "Guests with a seat see each other."),
  guestsCanAddAttendees: about(e.guestsCanAddAttendees, "Guests can add more people."),
  recurrence: about(e.recurrence, "Lets guests book a series. Null: single bookings."),
  lockedTimezone: about(e.lockedTimezone, "Shows times in this IANA zone only. Null: the guest's."),
};
const EventTypeId = about(Uuid, "From list_event_types.");

function eventTypeDetail(ctx: ToolContext, event: EventType) {
  const { position, color, schedulingType, ...settings } = eventTypeInput(event);
  return {
    id: event.id,
    owner: event.teamId ? "team" : "personal",
    schedulingType: event.schedulingType,
    hosts: event.teamId ? event.hosts.map((h) => h.user.name) : undefined,
    bookingLink: `${ctx.config.publicUrl}${event.bookingPath}`,
    ...settings,
  };
}

const EVENT_TYPE_TOOLS = [
  tool({
    name: "get_event_type",
    title: "Get an event type",
    description:
      "All settings of one event type: length, place, questions, limits, notice and working hours.",
    scope: "marscal:read",
    annotations: READ,
    input: input({ id: EventTypeId }),
    run: async (ctx, { id }) => eventTypeDetail(ctx, await visibleEventType(ctx.db, ctx.user, id)),
  }),
  tool({
    name: "create_event_type",
    title: "Create an event type",
    description:
      "Creates a personal event type that guests can book right away. Settings left out get the usual defaults: 2 hours of notice, 60 days ahead, listed on the public page.",
    scope: "marscal:manage",
    annotations: ADD,
    input: input({
      ...optional(EVENT_SETTINGS),
      title: EVENT_SETTINGS.title,
      durationMinutes: EVENT_SETTINGS.durationMinutes,
    }),
    async run(ctx, args) {
      const slug = args.slug ?? slugify(args.title);
      if (!slug) throw badRequest("slug_required", "Give a slug with letters from a to z");
      const event = await change(
        ctx,
        "event_type",
        "create",
        () => createEventType(ctx, ctx, { ...args, slug }),
        (made) => made.id,
      );
      return eventTypeDetail(ctx, event);
    },
  }),
  tool({
    name: "update_event_type",
    title: "Change an event type",
    description:
      "Changes the settings you name and keeps the others. Applies to new bookings. Bookings already made stay as they are.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({ id: EventTypeId, ...optional(EVENT_SETTINGS) }),
    async run(ctx, { id, ...settings }) {
      const event = await change(
        ctx,
        "event_type",
        "update",
        async () => {
          await visibleEventType(ctx.db, ctx.user, id);
          return updateEventType(ctx, ctx, id, (current) => ({
            ...eventTypeInput(current),
            ...settings,
          }));
        },
        () => id,
      );
      return eventTypeDetail(ctx, event);
    },
  }),
  tool({
    name: "delete_event_type",
    title: "Delete an event type",
    description:
      "Deletes an event type. Its booking link stops working. Bookings already made stay. It cannot be undone. To stop showing it, set hidden with update_event_type instead.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({ id: EventTypeId }),
    async run(ctx, { id }) {
      const event = await visibleEventType(ctx.db, ctx.user, id);
      await remove(ctx, "event_type", id, () => deleteEventType(ctx.db, ctx, id));
      return { deleted: event.title };
    },
  }),
];

// ── Working hours ─────────────────────────────────────────────────────────

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
const MAX_DATES = ScheduleInput.properties.overrides.maxItems ?? 500;

const Clock = T.String({
  pattern: "^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$",
  description: "HH:MM on a 24 hour clock.",
});
const Hours = { start: Clock, end: Clock };
const WeeklyHours = T.Array(
  input({
    weekday: T.Unsafe<(typeof WEEKDAYS)[number]>({ type: "string", enum: [...WEEKDAYS] }),
    ...Hours,
  }),
  {
    maxItems: 100,
    description:
      "All working hours of a week. Several entries for a day make a break. A day without one is off.",
  },
);
const ScheduleId = about(Uuid, "From list_schedules.");
const ScheduleSettings = {
  name: ScheduleInput.properties.name,
  timezone: Timezone,
  makeDefault: T.Optional(
    T.Literal(true, { description: "Event types without their own working hours use it." }),
  ),
};

const minute = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clock = (value: number) =>
  `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

function toRange({ start, end }: { start: string; end: string }) {
  const range = { startMinute: minute(start), endMinute: minute(end) };
  if (range.endMinute <= range.startMinute)
    throw badRequest("invalid_hours", `${start} to ${end}: the end must be after the start`);
  return range;
}
const toHours = (r: { startMinute: number; endMinute: number }) => ({
  start: clock(r.startMinute),
  end: clock(r.endMinute),
});
const toRules = (hours: Static<typeof WeeklyHours>) =>
  hours.map((h) => ({ weekday: WEEKDAYS.indexOf(h.weekday) + 1, ...toRange(h) }));

function scheduleView(s: Schedule) {
  const today = DateTime.now().setZone(s.timezone).toISODate() ?? "";
  return {
    id: s.id,
    name: s.name,
    timezone: s.timezone,
    isDefault: s.isDefault,
    weeklyHours: s.rules.map((r) => ({ weekday: WEEKDAYS[r.weekday - 1], ...toHours(r) })),
    specialDates: s.overrides
      .filter((o) => o.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((o) => ({ date: o.date, hours: o.ranges.map(toHours) })),
  };
}

const saveSchedule = async (
  ctx: ToolContext,
  id: string,
  edit: (current: Schedule) => ScheduleInput,
) =>
  scheduleView(
    await change(
      ctx,
      "schedule",
      "update",
      () => updateSchedule(ctx.db, ctx.user.id, id, edit),
      () => id,
    ),
  );

const scheduleInput = ({ id, isDefault, ...rest }: Schedule): ScheduleInput => rest;

const SCHEDULE_TOOLS = [
  tool({
    name: "list_schedules",
    title: "List working hours",
    description:
      "The person's schedules: weekly working hours and special dates from today on, with their own hours or none when the day is off.",
    scope: "marscal:manage",
    annotations: READ,
    input: input({}),
    run: async (ctx) => ({
      schedules: (await listSchedules(ctx.db, ctx.user.id)).map(scheduleView),
    }),
  }),
  tool({
    name: "create_schedule",
    title: "Create working hours",
    description:
      "Creates another set of weekly working hours. An event type uses it after you set its scheduleId with update_event_type.",
    scope: "marscal:manage",
    annotations: ADD,
    input: input({ ...ScheduleSettings, weeklyHours: WeeklyHours }),
    async run(ctx, args) {
      const made = await change(
        ctx,
        "schedule",
        "create",
        () =>
          createSchedule(ctx.db, ctx.user.id, {
            name: args.name,
            timezone: zoneFor(ctx, args.timezone),
            rules: toRules(args.weeklyHours),
            overrides: [],
            isDefault: args.makeDefault,
          }),
        (schedule) => schedule.id,
      );
      return scheduleView(made);
    },
  }),
  tool({
    name: "update_schedule",
    title: "Change working hours",
    description:
      "Changes the name, time zone or weekly hours of a schedule, or makes it the default. What you leave out stays. Every event type that uses it changes too. Bookings already made stay.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({
      id: ScheduleId,
      ...ScheduleSettings,
      name: T.Optional(ScheduleSettings.name),
      timezone: T.Optional(about(T.String({ maxLength: 64 }), "IANA time zone.")),
      weeklyHours: T.Optional(WeeklyHours),
    }),
    run: (ctx, args) =>
      saveSchedule(ctx, args.id, (current) => ({
        ...scheduleInput(current),
        ...(args.name ? { name: args.name } : {}),
        ...(args.timezone ? { timezone: zoneFor(ctx, args.timezone) } : {}),
        ...(args.weeklyHours ? { rules: toRules(args.weeklyHours) } : {}),
        isDefault: args.makeDefault,
      })),
  }),
  tool({
    name: "set_special_dates",
    title: "Set hours for some dates",
    description:
      "Gives single dates of a schedule their own hours, in place of the weekly ones. For whole days off in every schedule use add_time_away.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({
      id: ScheduleId,
      dates: T.Array(
        input({
          date: T.String({ format: "date", description: "YYYY-MM-DD." }),
          hours: T.Union([T.Array(input(Hours), { maxItems: 20 }), T.Null()], {
            description: "Empty: not available that day. Null: back to the weekly hours.",
          }),
        }),
        { minItems: 1, maxItems: 62 },
      ),
    }),
    run: (ctx, { id, dates }) =>
      saveSchedule(ctx, id, (current) => {
        const special = new Map(current.overrides.map((o) => [o.date, o]));
        for (const { date, hours } of dates)
          if (hours) special.set(date, { date, ranges: hours.map(toRange) });
          else special.delete(date);
        if (special.size > MAX_DATES)
          throw badRequest("too_many_dates", `A schedule can hold ${MAX_DATES} special dates`);
        return { ...scheduleInput(current), overrides: [...special.values()] };
      }),
  }),
  tool({
    name: "delete_schedule",
    title: "Delete working hours",
    description:
      "Deletes a schedule. Event types that use it go back to the default one, which cannot be deleted. It cannot be undone.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({ id: ScheduleId }),
    async run(ctx, { id }) {
      await remove(ctx, "schedule", id, () => deleteSchedule(ctx.db, ctx.user.id, id));
      return { deleted: true };
    },
  }),
];

// ── Time away ─────────────────────────────────────────────────────────────

const timeAwayView = (
  ctx: ToolContext,
  entry: { id: string; start: string; end: string; reason: string },
) => ({
  id: entry.id,
  start: local(entry.start, ctx.user.timezone),
  end: local(entry.end, ctx.user.timezone),
  reason: entry.reason || undefined,
});

const TIME_AWAY_TOOLS = [
  tool({
    name: "list_time_away",
    title: "List time away",
    description: "Holidays and other time away: planned, current and of the last 30 days.",
    scope: "marscal:manage",
    annotations: READ,
    input: input({}),
    run: async (ctx) => ({
      timeAway: (await listTimeAway(ctx.db, ctx.user.id)).map((o) => timeAwayView(ctx, o)),
    }),
  }),
  tool({
    name: "add_time_away",
    title: "Add time away",
    description:
      "Marks whole days as away, in the person's time zone. Guests cannot book them with any event type. Bookings already made on those days stay, so look for them with list_bookings.",
    scope: "marscal:manage",
    annotations: ADD,
    input: input({
      from: T.String({ format: "date", description: "First day, YYYY-MM-DD." }),
      to: T.String({ format: "date", description: "Last day, included." }),
      reason: T.Optional(T.String({ maxLength: 500, description: "A note for the person." })),
    }),
    async run(ctx, args) {
      const { start, end } = dayRange(args.from, args.to, ctx.user.timezone);
      const entry = await change(
        ctx,
        "time_away",
        "create",
        () =>
          addTimeAway(ctx.db, ctx.user.id, {
            start: start.toJSDate().toISOString(),
            end: end.toJSDate().toISOString(),
            reason: args.reason,
          }),
        (made) => made.id,
      );
      return timeAwayView(ctx, entry);
    },
  }),
  tool({
    name: "delete_time_away",
    title: "Delete time away",
    description: "Removes one entry, so guests can book those days again.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({ id: about(Uuid, "From list_time_away.") }),
    async run(ctx, { id }) {
      await remove(ctx, "time_away", id, () => deleteTimeAway(ctx.db, ctx.user.id, id));
      return { deleted: true };
    },
  }),
];

// ── Workflows ─────────────────────────────────────────────────────────────

const w = WorkflowInput.properties;
const WORKFLOW_SETTINGS = {
  name: about(w.name, "Only the person sees it."),
  eventTypeIds: T.Array(Uuid, {
    minItems: 1,
    maxItems: 200,
    description:
      "Event types it runs for, from list_event_types. All personal, or all of the same team.",
  }),
  trigger: about(w.trigger, "When it runs. before_start and after_end also need offsetMinutes."),
  offsetMinutes: about(
    w.offsetMinutes,
    "Minutes before the start or after the end. A day is 1440.",
  ),
  // A fixed address is left out on purpose: a guest's text could talk an app into sending the
  // details of every booking to a stranger. People set one up in Marscal.
  action: T.Union([T.Literal("email_attendees"), T.Literal("email_hosts")], {
    description: "Who gets the email: the guests or the hosts.",
  }),
  subject: w.subject,
  body: about(
    w.body,
    `Plain text. Marscal fills in these variables, also in the subject: ${WORKFLOW_VARIABLES.map((v) => `{${v}}`).join(", ")}. {manage_url} lets a guest cancel or move the booking.`,
  ),
  active: about(w.active, "False pauses it."),
  applyToExisting: about(
    w.applyToExisting,
    "Only for before_start and after_end. True also plans the email for bookings already made, once, when its time is still ahead. It replaces what this workflow had planned. Ask the person first.",
  ),
};
const WorkflowId = about(Uuid, "From list_workflows.");
const TIMED_NOTE =
  "It applies to bookings made or moved from now on. Bookings already made keep the emails that were planned for them, unless applyToExisting is true.";

const isTimed = (trigger: Workflow["trigger"]) =>
  trigger === "before_start" || trigger === "after_end";

async function workflowViews(ctx: ToolContext, workflows: Workflow[]) {
  const events = new Map((await listEventTypes(ctx.db, ctx.user)).map((e) => [e.id, e.title]));
  return workflows.map(({ teamId, eventTypeIds, emailTo, offsetMinutes, ...rest }) => ({
    ...rest,
    offsetMinutes: isTimed(rest.trigger) ? offsetMinutes : undefined,
    emailTo: emailTo ?? undefined,
    owner: teamId ? "team" : "personal",
    eventTypes: eventTypeIds.map((id) => ({ id, title: events.get(id) })),
  }));
}

/** Checks what the app wrote, and the plan rule that `app.ts` has for the REST routes. */
async function checkWorkflow(
  ctx: ToolContext,
  workflow: WorkflowInput,
  written: Partial<WorkflowInput>,
): Promise<void> {
  const timed = written.trigger !== undefined || written.offsetMinutes !== undefined;
  if (timed && workflow.trigger === "before_start" && !workflow.offsetMinutes)
    throw badRequest("offset_required", "Say how many minutes before the start with offsetMinutes");
  const text = `${written.subject ?? ""}\n${written.body ?? ""}`;
  for (const [, open, name] of text.matchAll(/(\{+)(\w+)\}/g))
    if (open !== "{" || !(WORKFLOW_VARIABLES as readonly string[]).includes(name ?? ""))
      throw badRequest(
        "unknown_variable",
        `${open}${name}} is not a variable. Use ${WORKFLOW_VARIABLES.map((v) => `{${v}}`).join(", ")}`,
      );
  if (!isPersonalReminder(workflow)) await requireCloudTeam(ctx.db, ctx.config);
}

async function workflowAnswer(ctx: ToolContext, workflow: Workflow) {
  const [view] = await workflowViews(ctx, [workflow]);
  const note = isTimed(workflow.trigger) && workflow.appliedTo === undefined;
  return { ...view, ...(note ? { note: TIMED_NOTE } : {}) };
}

const WORKFLOW_TOOLS = [
  tool({
    name: "list_workflows",
    title: "List workflows",
    description:
      "Automatic emails around bookings, such as reminders and follow ups: when they run, for which event types, and their text.",
    scope: "marscal:manage",
    annotations: READ,
    input: input({}),
    run: async (ctx) => ({
      workflows: await workflowViews(ctx, await listWorkflows(ctx.db, ctx.user)),
    }),
  }),
  tool({
    name: "create_workflow",
    title: "Create a workflow",
    description: `Creates an automatic email, such as a reminder to guests 1440 minutes before the start. It goes out for every matching booking without asking again, so show the person the text, the time and the event types first. ${TIMED_NOTE}`,
    scope: "marscal:manage",
    annotations: { ...ADD, ...OUTSIDE },
    input: input(WORKFLOW_SETTINGS),
    async run(ctx, args) {
      const chosen = (await listEventTypes(ctx.db, ctx.user)).filter((event) =>
        args.eventTypeIds.includes(event.id),
      );
      if (chosen.length !== new Set(args.eventTypeIds).size) throw notFound("Event type");
      const workflow: WorkflowInput = { ...args, teamId: chosen[0]?.teamId ?? null };
      await checkWorkflow(ctx, workflow, args);
      const made = await change(
        ctx,
        "workflow",
        "create",
        () => createWorkflow(ctx.db, ctx.user, workflow),
        (created) => created.id,
      );
      return workflowAnswer(ctx, made);
    },
  }),
  tool({
    name: "update_workflow",
    title: "Change a workflow",
    description:
      "Changes what you name and keeps the rest. active false pauses it. eventTypeIds replaces the list. A new time applies to bookings made or moved from now on, and with applyToExisting also to those already made. A new text applies to every email not sent yet.",
    scope: "marscal:manage",
    annotations: { ...REPLACE, ...OUTSIDE },
    input: input({ id: WorkflowId, ...optional(WORKFLOW_SETTINGS) }),
    async run(ctx, { id, ...settings }) {
      const merge = ({ id: _, ...current }: Workflow): WorkflowInput => ({
        ...current,
        ...settings,
        // The address goes with the action that needs it.
        ...(settings.action ? { emailTo: null } : {}),
      });
      const current = (await listWorkflows(ctx.db, ctx.user)).find((one) => one.id === id);
      if (!current) throw notFound("Workflow");
      await checkWorkflow(ctx, merge(current), settings);
      const saved = await change(
        ctx,
        "workflow",
        "update",
        () => updateWorkflow(ctx.db, ctx.user, id, merge),
        () => id,
      );
      return workflowAnswer(ctx, saved);
    },
  }),
  tool({
    name: "delete_workflow",
    title: "Delete a workflow",
    description:
      "Deletes an automatic email. Emails it had planned are not sent. It cannot be undone. To stop it for a while, set active to false with update_workflow instead.",
    scope: "marscal:manage",
    annotations: REPLACE,
    input: input({ id: WorkflowId }),
    async run(ctx, { id }) {
      await remove(ctx, "workflow", id, () => deleteWorkflow(ctx.db, ctx.user, id));
      return { deleted: true };
    },
  }),
];

export const SETUP_TOOLS: Tool[] = [
  ...EVENT_TYPE_TOOLS,
  ...SCHEDULE_TOOLS,
  ...TIME_AWAY_TOOLS,
  ...WORKFLOW_TOOLS,
];
