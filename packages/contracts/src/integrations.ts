import { ImagePath, IsoDateTime, Nullable, Slug, UserSummary, Uuid, WebUrl } from "./common.js";
import { Question } from "./events.js";
import { type Static, T } from "./typebox.js";

// ── Calendars ───────────────────────────────────────────────────────────────

export const CalendarProvider = T.Union([
  T.Literal("caldav"),
  T.Literal("google"),
  T.Literal("microsoft"),
]);
export type CalendarProvider = Static<typeof CalendarProvider>;

/** `reference` calendars are kept by the provider: holidays, birthdays. */
export const CalendarKind = T.Union([
  T.Literal("own"),
  T.Literal("shared"),
  T.Literal("subscribed"),
  T.Literal("reference"),
]);
export type CalendarKind = Static<typeof CalendarKind>;

export const ConnectedCalendar = T.Object({
  id: Uuid,
  name: T.String(),
  color: Nullable(T.String()),
  kind: CalendarKind,
  readOnly: T.Boolean(),
  checkConflicts: T.Boolean(),
  /** Left out of the review. It never blocks bookings. */
  ignored: T.Boolean(),
  /** Set when the calendar appeared after the account was connected. */
  foundAt: Nullable(IsoDateTime),
  /** The account no longer lists it. */
  missing: T.Boolean(),
});
export type ConnectedCalendar = Static<typeof ConnectedCalendar>;

export const CalendarConnection = T.Object({
  id: Uuid,
  provider: CalendarProvider,
  account: T.String(),
  status: T.Union([T.Literal("ok"), T.Literal("error")]),
  lastError: Nullable(T.String()),
  lastSyncedAt: Nullable(IsoDateTime),
  calendars: T.Array(ConnectedCalendar),
});
export type CalendarConnection = Static<typeof CalendarConnection>;

export const CalendarsOverview = T.Object({
  connections: T.Array(CalendarConnection),
  destinationCalendarId: Nullable(Uuid),
  videoHost: Nullable(T.String()),
  providers: T.Object({ google: T.Boolean(), microsoft: T.Boolean() }),
  /** The person can compare their calendars with each other. */
  review: T.Boolean(),
});
export type CalendarsOverview = Static<typeof CalendarsOverview>;

export const CaldavConnectInput = T.Object(
  {
    serverUrl: T.String({ format: "uri", maxLength: 500 }),
    username: T.String({ minLength: 1, maxLength: 200 }),
    password: T.String({ minLength: 1, maxLength: 500 }),
  },
  { additionalProperties: false },
);
export type CaldavConnectInput = Static<typeof CaldavConnectInput>;

export const CalendarUpdate = T.Object(
  { checkConflicts: T.Boolean() },
  { additionalProperties: false },
);

/** Busy times block bookings, or the calendar is only listed, or it is left alone. */
export const CalendarUse = T.Union([T.Literal("block"), T.Literal("show"), T.Literal("ignore")]);
export type CalendarUse = Static<typeof CalendarUse>;

export const CalendarsUse = T.Object(
  { calendarIds: T.Array(Uuid, { minItems: 1, maxItems: 1000 }), use: CalendarUse },
  { additionalProperties: false },
);
export type CalendarsUse = Static<typeof CalendarsUse>;

/** Calendars whose events one request can read. */
export const CALENDARS_PER_READING = 10;
export const CalendarReadingsInput = T.Object(
  { calendarIds: T.Array(Uuid, { minItems: 1, maxItems: CALENDARS_PER_READING }) },
  { additionalProperties: false },
);

/** What a calendar holds now, for the review. Marscal does not keep it. */
export const CalendarReading = T.Object({
  id: Uuid,
  externalId: T.String(),
  /** False when the provider refused or did not answer. */
  readable: T.Boolean(),
  /** The last event of the past year, when there are no upcoming ones. */
  lastEventAt: Nullable(IsoDateTime),
  /** The next three months. */
  events: T.Array(
    T.Object({
      uid: T.String(),
      title: T.String(),
      start: IsoDateTime,
      end: IsoDateTime,
      allDay: T.Boolean(),
      busy: T.Boolean(),
    }),
  ),
});
export type CalendarReading = Static<typeof CalendarReading>;

export const DestinationInput = T.Object(
  { calendarId: Nullable(Uuid) },
  { additionalProperties: false },
);

// ── Webhooks ────────────────────────────────────────────────────────────────

export const WebhookEvent = T.Union([
  T.Literal("booking.created"),
  T.Literal("booking.rescheduled"),
  T.Literal("booking.cancelled"),
  T.Literal("booking.confirmed"),
  T.Literal("booking.rejected"),
  T.Literal("booking.seat_added"),
  T.Literal("booking.seat_cancelled"),
  T.Literal("booking.attendee_added"),
  T.Literal("booking.attendee_removed"),
  T.Literal("routing_form.submitted"),
]);
export type WebhookEvent = Static<typeof WebhookEvent>;
export const WEBHOOK_EVENTS: WebhookEvent[] = [
  "booking.created",
  "booking.rescheduled",
  "booking.cancelled",
  "booking.confirmed",
  "booking.rejected",
  "booking.seat_added",
  "booking.seat_cancelled",
  "booking.attendee_added",
  "booking.attendee_removed",
  "routing_form.submitted",
];

export const Webhook = T.Object({
  id: Uuid,
  url: T.String(),
  events: T.Array(WebhookEvent),
  active: T.Boolean(),
  teamId: Nullable(Uuid),
  createdAt: IsoDateTime,
});
export type Webhook = Static<typeof Webhook>;

export const WebhookInput = T.Object(
  {
    url: T.String({ format: "uri", maxLength: 1000 }),
    events: T.Array(WebhookEvent, { minItems: 1 }),
    active: T.Optional(T.Boolean()),
    teamId: T.Optional(Nullable(Uuid)),
  },
  { additionalProperties: false },
);
export type WebhookInput = Static<typeof WebhookInput>;

/** The signing secret is returned once, at creation. */
export const WebhookCreated = T.Intersect([Webhook, T.Object({ secret: T.String() })]);
export type WebhookCreated = Static<typeof WebhookCreated>;

export const WebhookDelivery = T.Object({
  id: T.String(),
  event: T.String(),
  statusCode: Nullable(T.Integer()),
  success: T.Boolean(),
  error: Nullable(T.String()),
  durationMs: Nullable(T.Integer()),
  createdAt: IsoDateTime,
});
export type WebhookDelivery = Static<typeof WebhookDelivery>;

// ── Workflows ───────────────────────────────────────────────────────────────

export const WorkflowTrigger = T.Union([
  T.Literal("booked"),
  T.Literal("cancelled"),
  T.Literal("rescheduled"),
  T.Literal("before_start"),
  T.Literal("after_end"),
]);
export type WorkflowTrigger = Static<typeof WorkflowTrigger>;

export const WorkflowAction = T.Union([
  T.Literal("email_attendees"),
  T.Literal("email_hosts"),
  T.Literal("email_address"),
]);
export type WorkflowAction = Static<typeof WorkflowAction>;

export const WorkflowInput = T.Object(
  {
    name: T.String({ minLength: 1, maxLength: 120 }),
    trigger: WorkflowTrigger,
    /** Minutes before the start or after the end, for timed triggers. */
    offsetMinutes: T.Optional(T.Integer({ minimum: 0, maximum: 43200 })),
    action: WorkflowAction,
    emailTo: T.Optional(Nullable(T.String({ format: "email" }))),
    subject: T.String({ minLength: 1, maxLength: 300 }),
    /** Plain text with {variables}: attendee_name, host_name, event_title, start_time, location, manage_url... */
    body: T.String({ minLength: 1, maxLength: 10000 }),
    active: T.Optional(T.Boolean()),
    teamId: T.Optional(Nullable(Uuid)),
    eventTypeIds: T.Array(Uuid, { maxItems: 200 }),
    /**
     * For timed triggers, once, on this save: also plans the email for bookings already made
     * whose time for it is still ahead. It replaces what this workflow had planned.
     */
    applyToExisting: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type WorkflowInput = Static<typeof WorkflowInput>;

export const Workflow = T.Object({
  id: Uuid,
  name: T.String(),
  trigger: WorkflowTrigger,
  offsetMinutes: T.Integer(),
  action: WorkflowAction,
  emailTo: Nullable(T.String()),
  subject: T.String(),
  body: T.String(),
  active: T.Boolean(),
  teamId: Nullable(Uuid),
  eventTypeIds: T.Array(Uuid),
  /** After `applyToExisting`: how many bookings already made have the email planned. */
  appliedTo: T.Optional(T.Integer()),
});
export type Workflow = Static<typeof Workflow>;

export const WORKFLOW_VARIABLES = [
  "attendee_name",
  "attendee_email",
  "host_name",
  "event_title",
  "start_time",
  "end_time",
  "timezone",
  "location",
  "manage_url",
  "notes",
] as const;

// ── Routing forms ───────────────────────────────────────────────────────────

export const RouteAction = T.Union([
  T.Object({ type: T.Literal("event_type"), eventTypeId: Uuid }),
  T.Object({ type: T.Literal("url"), url: WebUrl }),
  T.Object({ type: T.Literal("message"), message: T.String({ minLength: 1, maxLength: 2000 }) }),
]);
export type RouteAction = Static<typeof RouteAction>;

export const RouteCondition = T.Object({
  fieldId: T.String(),
  op: T.Union([
    T.Literal("equals"),
    T.Literal("not_equals"),
    T.Literal("contains"),
    T.Literal("any_of"),
    T.Literal("gte"),
    T.Literal("lte"),
  ]),
  value: T.Union([T.String(), T.Array(T.String())]),
});
export type RouteCondition = Static<typeof RouteCondition>;

export const Route = T.Object({
  id: T.String(),
  /** All conditions must hold. An empty list always matches. */
  conditions: T.Array(RouteCondition, { maxItems: 20 }),
  action: RouteAction,
});
export type Route = Static<typeof Route>;

export const RoutingFormInput = T.Object(
  {
    slug: Slug,
    name: T.String({ minLength: 1, maxLength: 120 }),
    description: T.Optional(T.String({ maxLength: 2000 })),
    teamId: T.Optional(Nullable(Uuid)),
    fields: T.Array(Question, { maxItems: 30 }),
    routes: T.Array(Route, { maxItems: 50 }),
    fallback: RouteAction,
  },
  { additionalProperties: false },
);
export type RoutingFormInput = Static<typeof RoutingFormInput>;

export const RoutingForm = T.Intersect([
  T.Omit(RoutingFormInput, ["teamId", "description"]),
  T.Object({
    id: Uuid,
    teamId: Nullable(Uuid),
    description: T.String(),
    responseCount: T.Integer(),
  }),
]);
export type RoutingForm = Static<typeof RoutingForm>;

export const PublicRoutingForm = T.Object({
  slug: T.String(),
  name: T.String(),
  description: T.String(),
  fields: T.Array(Question),
  organizationName: T.String(),
  organizationLogo: ImagePath,
});
export type PublicRoutingForm = Static<typeof PublicRoutingForm>;

/** Where the guest goes next; event bookings carry prefilled query parameters. */
export const RoutingResult = T.Union([
  T.Object({ type: T.Literal("redirect"), url: T.String() }),
  T.Object({ type: T.Literal("message"), message: T.String() }),
]);
export type RoutingResult = Static<typeof RoutingResult>;

export const RoutingResponse = T.Object({
  id: T.String(),
  response: T.Record(T.String(), T.Unknown()),
  routedTo: T.Record(T.String(), T.Unknown()),
  createdAt: IsoDateTime,
});
export type RoutingResponse = Static<typeof RoutingResponse>;

// ── Insights ────────────────────────────────────────────────────────────────

export const InsightsQuery = T.Object({
  from: IsoDateTime,
  to: IsoDateTime,
  teamId: T.Optional(Uuid),
});
export type InsightsQuery = Static<typeof InsightsQuery>;

export const Insights = T.Object({
  totals: T.Object({
    created: T.Integer(),
    accepted: T.Integer(),
    pending: T.Integer(),
    cancelled: T.Integer(),
    rejected: T.Integer(),
    rescheduled: T.Integer(),
    attendees: T.Integer(),
  }),
  byDay: T.Array(T.Object({ date: T.String(), accepted: T.Integer(), cancelled: T.Integer() })),
  byEventType: T.Array(T.Object({ id: Nullable(Uuid), title: T.String(), count: T.Integer() })),
  byHost: T.Array(T.Object({ user: UserSummary, count: T.Integer() })),
  byHour: T.Array(T.Object({ hour: T.Integer(), count: T.Integer() })),
});
export type Insights = Static<typeof Insights>;
