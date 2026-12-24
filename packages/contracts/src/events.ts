import { IsoDate, IsoDateTime, Nullable, Slug, UserSummary, Uuid, WebUrl } from "./common.js";
import { type Static, T } from "./typebox.js";

// ── Availability ────────────────────────────────────────────────────────────

export const TimeRange = T.Object({
  startMinute: T.Integer({ minimum: 0, maximum: 1439 }),
  endMinute: T.Integer({ minimum: 1, maximum: 1440 }),
});

export const ScheduleInput = T.Object(
  {
    name: T.String({ minLength: 1, maxLength: 120 }),
    timezone: T.String({ minLength: 1 }),
    rules: T.Array(
      T.Intersect([T.Object({ weekday: T.Integer({ minimum: 1, maximum: 7 }) }), TimeRange]),
      { maxItems: 100 },
    ),
    overrides: T.Array(T.Object({ date: IsoDate, ranges: T.Array(TimeRange, { maxItems: 20 }) }), {
      maxItems: 500,
    }),
    isDefault: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type ScheduleInput = Static<typeof ScheduleInput>;

export const Schedule = T.Intersect([
  T.Omit(ScheduleInput, ["isDefault"]),
  T.Object({ id: Uuid, isDefault: T.Boolean() }),
]);
export type Schedule = Static<typeof Schedule>;

export const OutOfOffice = T.Object({
  id: Uuid,
  start: IsoDateTime,
  end: IsoDateTime,
  reason: T.String(),
  redirectUser: Nullable(UserSummary),
});
export type OutOfOffice = Static<typeof OutOfOffice>;

export const OutOfOfficeInput = T.Object(
  {
    start: IsoDateTime,
    end: IsoDateTime,
    reason: T.Optional(T.String({ maxLength: 500 })),
    redirectUserId: T.Optional(Nullable(Uuid)),
  },
  { additionalProperties: false },
);
export type OutOfOfficeInput = Static<typeof OutOfOfficeInput>;

// ── Event types ─────────────────────────────────────────────────────────────

export const SchedulingType = T.Union([
  T.Literal("personal"),
  T.Literal("collective"),
  T.Literal("round_robin"),
]);
export type SchedulingType = Static<typeof SchedulingType>;

export const Location = T.Union([
  /** A unique meeting link per booking, from the instance's video template (kMeet, Jitsi). */
  T.Object({ kind: T.Literal("video") }),
  T.Object({ kind: T.Literal("google_meet") }),
  T.Object({ kind: T.Literal("microsoft_teams") }),
  T.Object({ kind: T.Literal("link"), url: WebUrl }),
  T.Object({ kind: T.Literal("in_person"), address: T.String({ minLength: 1 }) }),
  /** The host calls the guest on the phone number they enter. */
  T.Object({ kind: T.Literal("phone") }),
]);
export type Location = Static<typeof Location>;

export const QuestionType = T.Union([
  T.Literal("text"),
  T.Literal("textarea"),
  T.Literal("email"),
  T.Literal("phone"),
  T.Literal("number"),
  T.Literal("select"),
  T.Literal("radio"),
  T.Literal("multiselect"),
  T.Literal("checkbox"),
]);
export type QuestionType = Static<typeof QuestionType>;

/** A booking form field beyond name, email and notes. */
export const Question = T.Object({
  id: T.String({ pattern: "^[a-z][a-z0-9_]{0,39}$" }),
  type: QuestionType,
  label: T.String({ minLength: 1, maxLength: 200 }),
  required: T.Boolean(),
  placeholder: T.Optional(T.String({ maxLength: 200 })),
  options: T.Optional(T.Array(T.String({ minLength: 1, maxLength: 200 }), { maxItems: 50 })),
});
export type Question = Static<typeof Question>;

export const Recurrence = T.Object({
  interval: T.Union([T.Literal("week"), T.Literal("month")]),
  maxCount: T.Integer({ minimum: 2, maximum: 52 }),
});
export type Recurrence = Static<typeof Recurrence>;

export const HostInput = T.Object({
  userId: Uuid,
  role: T.Union([T.Literal("fixed"), T.Literal("pooled")]),
  priority: T.Optional(T.Integer({ minimum: 0, maximum: 4 })),
  weight: T.Optional(T.Integer({ minimum: 1, maximum: 100 })),
});
export type HostInput = Static<typeof HostInput>;

export const EventTypeInput = T.Object(
  {
    slug: Slug,
    title: T.String({ minLength: 1, maxLength: 200 }),
    description: T.Optional(T.String({ maxLength: 5000 })),
    color: T.Optional(Nullable(T.String({ pattern: "^#[0-9a-fA-F]{6}$" }))),
    position: T.Optional(T.Integer({ minimum: 0, maximum: 10000 })),
    durationMinutes: T.Integer({ minimum: 5, maximum: 720 }),
    durationOptions: T.Optional(T.Array(T.Integer({ minimum: 5, maximum: 720 }), { maxItems: 8 })),
    slotIntervalMinutes: T.Optional(Nullable(T.Integer({ minimum: 5, maximum: 720 }))),
    bufferBeforeMinutes: T.Optional(T.Integer({ minimum: 0, maximum: 240 })),
    bufferAfterMinutes: T.Optional(T.Integer({ minimum: 0, maximum: 240 })),
    minimumNoticeMinutes: T.Optional(T.Integer({ minimum: 0, maximum: 525600 })),
    bookingWindowDays: T.Optional(Nullable(T.Integer({ minimum: 1, maximum: 730 }))),
    maxBookingsPerDay: T.Optional(Nullable(T.Integer({ minimum: 1, maximum: 1000 }))),
    maxBookingsPerWeek: T.Optional(Nullable(T.Integer({ minimum: 1, maximum: 5000 }))),
    minimumCancelNoticeMinutes: T.Optional(T.Integer({ minimum: 0, maximum: 43200 })),
    seatsPerSlot: T.Optional(Nullable(T.Integer({ minimum: 2, maximum: 1000 }))),
    seatsShowAttendees: T.Optional(T.Boolean()),
    /** Guests may add people to their booking; never on events with seats. Defaults to true. */
    guestsCanAddAttendees: T.Optional(T.Boolean()),
    recurrence: T.Optional(Nullable(Recurrence)),
    requiresConfirmation: T.Optional(T.Boolean()),
    hidden: T.Optional(T.Boolean()),
    lockedTimezone: T.Optional(Nullable(T.String({ minLength: 1 }))),
    successRedirectUrl: T.Optional(Nullable(WebUrl)),
    location: T.Optional(Location),
    questions: T.Optional(T.Array(Question, { maxItems: 30 })),
    /** Personal events only; team hosts always use their default schedule. */
    scheduleId: T.Optional(Nullable(Uuid)),
    /** Set on create to make a team event; cannot change later. */
    teamId: T.Optional(Nullable(Uuid)),
    schedulingType: T.Optional(SchedulingType),
    hosts: T.Optional(T.Array(HostInput, { maxItems: 100 })),
  },
  { additionalProperties: false },
);
export type EventTypeInput = Static<typeof EventTypeInput>;

export const EventType = T.Object({
  id: Uuid,
  slug: T.String(),
  title: T.String(),
  description: T.String(),
  color: Nullable(T.String()),
  position: T.Integer(),
  durationMinutes: T.Integer(),
  durationOptions: T.Array(T.Integer()),
  slotIntervalMinutes: Nullable(T.Integer()),
  bufferBeforeMinutes: T.Integer(),
  bufferAfterMinutes: T.Integer(),
  minimumNoticeMinutes: T.Integer(),
  bookingWindowDays: Nullable(T.Integer()),
  maxBookingsPerDay: Nullable(T.Integer()),
  maxBookingsPerWeek: Nullable(T.Integer()),
  minimumCancelNoticeMinutes: T.Integer(),
  seatsPerSlot: Nullable(T.Integer()),
  seatsShowAttendees: T.Boolean(),
  guestsCanAddAttendees: T.Boolean(),
  recurrence: Nullable(Recurrence),
  requiresConfirmation: T.Boolean(),
  hidden: T.Boolean(),
  lockedTimezone: Nullable(T.String()),
  successRedirectUrl: Nullable(T.String()),
  location: Location,
  questions: T.Array(Question),
  scheduleId: Nullable(Uuid),
  teamId: Nullable(Uuid),
  userId: Nullable(Uuid),
  schedulingType: SchedulingType,
  hosts: T.Array(
    T.Object({ user: UserSummary, role: T.String(), priority: T.Integer(), weight: T.Integer() }),
  ),
  /** Path of the public booking page, e.g. `/ada/intro` or `/team/sales/demo`. */
  bookingPath: T.String(),
});
export type EventType = Static<typeof EventType>;
