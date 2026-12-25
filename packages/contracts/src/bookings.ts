import { ImagePath, IsoDateTime, Nullable, UserSummary, Uuid, WebUrl } from "./common.js";
import { Question, Recurrence } from "./events.js";
import { type Static, T } from "./typebox.js";

export const BookingStatus = T.Union([
  T.Literal("pending"),
  T.Literal("accepted"),
  T.Literal("cancelled"),
  T.Literal("rejected"),
]);
export type BookingStatus = Static<typeof BookingStatus>;

export const ResolvedLocation = T.Object({ kind: T.String(), value: T.String() });
export type ResolvedLocation = Static<typeof ResolvedLocation>;

export const Responses = T.Record(
  T.String(),
  T.Union([T.String(), T.Number(), T.Boolean(), T.Array(T.String())]),
);
export type Responses = Static<typeof Responses>;

export const Attendee = T.Object({
  id: Uuid,
  name: T.String(),
  email: T.String(),
  timezone: T.String(),
  notes: T.String(),
  responses: Responses,
  cancelled: T.Boolean(),
  /** Set for people added after booking: they hold no seat and cannot change the booking. */
  addedBy: Nullable(T.Union([T.Literal("host"), T.Literal("attendee")])),
});
export type Attendee = Static<typeof Attendee>;

/** Changing a link never moves the booking or edits the event type. */
export const ChangeMeetingLink = T.Object(
  {
    sequence: T.Integer({ minimum: 0 }),
    location: T.Union([
      T.Object({ kind: T.Literal("google_meet") }, { additionalProperties: false }),
      T.Object({ kind: T.Literal("microsoft_teams") }, { additionalProperties: false }),
      T.Object({ kind: T.Literal("video") }, { additionalProperties: false }),
      T.Object({ kind: T.Literal("link"), url: WebUrl }, { additionalProperties: false }),
    ]),
  },
  { additionalProperties: false },
);
export type ChangeMeetingLink = Static<typeof ChangeMeetingLink>;

/** A meeting link is opened by every guest, including from the calendar invitation. */
export function meetingLinkUrl(value: string): URL | null {
  if (!/^https:\/\/[^\s/]/i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

export const Booking = T.Object({
  uid: T.String(),
  title: T.String(),
  startAt: IsoDateTime,
  endAt: IsoDateTime,
  status: BookingStatus,
  eventTypeId: Nullable(Uuid),
  eventTypeTitle: Nullable(T.String()),
  questions: T.Array(Question),
  attendees: T.Array(Attendee),
  location: ResolvedLocation,
  icalSequence: T.Integer(),
  linkChange: Nullable(T.Union([T.Literal("pending"), T.Literal("failed")])),
  hosts: T.Array(T.Object({ user: UserSummary, isOrganizer: T.Boolean() })),
  seatsTotal: Nullable(T.Integer()),
  recurrenceId: Nullable(Uuid),
  cancellationReason: Nullable(T.String()),
  cancelledBy: Nullable(T.String()),
  createdAt: IsoDateTime,
});
export type Booking = Static<typeof Booking>;

export const BookingScope = T.Union([
  T.Literal("upcoming"),
  T.Literal("pending"),
  T.Literal("past"),
  T.Literal("cancelled"),
  T.Literal("recurring"),
]);
export type BookingScope = Static<typeof BookingScope>;

/** At most this many people can be added to one booking. */
export const MAX_ADDED_ATTENDEES = 10;

export const AddAttendee = T.Object(
  {
    name: T.String({ minLength: 1, maxLength: 200 }),
    email: T.String({ format: "email", maxLength: 320 }),
    /** Defaults to the time zone of the guest who booked. */
    timezone: T.Optional(T.String({ minLength: 1, maxLength: 64 })),
    /** Recurring bookings: also add them to every later occurrence. */
    series: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type AddAttendee = Static<typeof AddAttendee>;

export const PublicAddAttendee = T.Object(
  {
    token: T.String(),
    name: T.String({ minLength: 1, maxLength: 200 }),
    email: T.String({ format: "email", maxLength: 320 }),
    timezone: T.Optional(T.String({ minLength: 1, maxLength: 64 })),
    series: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type PublicAddAttendee = Static<typeof PublicAddAttendee>;

/** Removes an added attendee; without `attendeeId`, the token's own attendee leaves. */
export const PublicRemoveAttendee = T.Object(
  {
    token: T.String(),
    attendeeId: T.Optional(Uuid),
    series: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type PublicRemoveAttendee = Static<typeof PublicRemoveAttendee>;

export const CancelBooking = T.Object(
  { reason: T.Optional(T.String({ maxLength: 1000 })) },
  { additionalProperties: false },
);

// ── Public booking flow ─────────────────────────────────────────────────────

export const PublicEventSummary = T.Object({
  slug: T.String(),
  title: T.String(),
  description: T.String(),
  durationMinutes: T.Integer(),
  durationOptions: T.Array(T.Integer()),
  color: Nullable(T.String()),
  bookingPath: T.String(),
});
export type PublicEventSummary = Static<typeof PublicEventSummary>;

export const OutOfOfficeNotice = T.Object({
  until: IsoDateTime,
  reason: T.String(),
  redirect: Nullable(T.Object({ name: T.String(), path: T.String() })),
});
export type OutOfOfficeNotice = Static<typeof OutOfOfficeNotice>;

export const PublicProfile = T.Object({
  kind: T.Union([T.Literal("user"), T.Literal("team")]),
  slug: T.String(),
  name: T.String(),
  /** The person's photo. Teams have none. */
  image: ImagePath,
  description: T.String(),
  eventTypes: T.Array(PublicEventSummary),
  outOfOffice: Nullable(OutOfOfficeNotice),
  organizationName: T.String(),
  organizationLogo: ImagePath,
  bookingFooter: T.String(),
});
export type PublicProfile = Static<typeof PublicProfile>;

export const PublicEventType = T.Object({
  id: Uuid,
  title: T.String(),
  description: T.String(),
  durationMinutes: T.Integer(),
  durationOptions: T.Array(T.Integer()),
  locationKind: T.String(),
  /** In-person events only: the address guests travel to. */
  locationAddress: Nullable(T.String()),
  requiresConfirmation: T.Boolean(),
  seatsPerSlot: Nullable(T.Integer()),
  recurrence: Nullable(Recurrence),
  lockedTimezone: Nullable(T.String()),
  successRedirectUrl: Nullable(T.String()),
  questions: T.Array(Question),
  color: Nullable(T.String()),
  owner: T.Object({
    kind: T.Union([T.Literal("user"), T.Literal("team")]),
    slug: T.String(),
    name: T.String(),
    image: ImagePath,
  }),
  hosts: T.Array(T.Object({ name: T.String(), image: ImagePath })),
  outOfOffice: Nullable(OutOfOfficeNotice),
  organizationName: T.String(),
  organizationLogo: ImagePath,
  bookingFooter: T.String(),
});
export type PublicEventType = Static<typeof PublicEventType>;

export const SlotsQuery = T.Object({
  eventTypeId: Uuid,
  start: IsoDateTime,
  end: IsoDateTime,
  durationMinutes: T.Optional(T.Integer({ minimum: 5, maximum: 720 })),
});
export type SlotsQuery = Static<typeof SlotsQuery>;

export const SlotsResponse = T.Object({
  slots: T.Array(T.Object({ start: IsoDateTime, seatsLeft: T.Optional(T.Integer()) })),
});
export type SlotsResponse = Static<typeof SlotsResponse>;

export const BookingRequest = T.Object(
  {
    eventTypeId: Uuid,
    start: IsoDateTime,
    /** One of the event's duration options; defaults to its main length. */
    durationMinutes: T.Optional(T.Integer({ minimum: 5, maximum: 720 })),
    /** Required for new bookings; a reschedule keeps the original attendee when omitted. */
    attendee: T.Optional(
      T.Object({
        name: T.String({ minLength: 1, maxLength: 200 }),
        email: T.String({ format: "email", maxLength: 320 }),
        timezone: T.String({ minLength: 1, maxLength: 64 }),
      }),
    ),
    notes: T.Optional(T.String({ maxLength: 5000 })),
    responses: T.Optional(Responses),
    /** Recurring events: number of occurrences to book, up to the event's maximum. */
    recurringCount: T.Optional(T.Integer({ minimum: 1, maximum: 52 })),
    /** Booking being moved; requires its manage token. */
    rescheduleUid: T.Optional(T.String()),
    /** Move this guest's current and later reservations in the series atomically. */
    rescheduleSeries: T.Optional(T.Boolean()),
    manageToken: T.Optional(T.String()),
  },
  { additionalProperties: false },
);
export type BookingRequest = Static<typeof BookingRequest>;

export const BookingCreated = T.Object({
  uid: T.String(),
  status: BookingStatus,
  /** Secret token letting the attendee cancel or reschedule without an account. */
  manageToken: T.String(),
  /** Recurring series: every booking created, in order. */
  series: T.Array(T.Object({ uid: T.String(), startAt: IsoDateTime })),
});
export type BookingCreated = Static<typeof BookingCreated>;

export const PublicBooking = T.Object({
  uid: T.String(),
  title: T.String(),
  startAt: IsoDateTime,
  endAt: IsoDateTime,
  status: BookingStatus,
  location: ResolvedLocation,
  hosts: T.Array(T.Object({ name: T.String(), image: ImagePath })),
  attendee: T.Object({
    name: T.String(),
    email: T.String(),
    timezone: T.String(),
    cancelled: T.Boolean(),
    /** True when someone else added this person: they can only view and leave. */
    added: T.Boolean(),
  }),
  /** Who added this person, for added attendees. */
  addedByName: Nullable(T.String()),
  /** People the guest or a host added; only shown to the guest who booked. */
  addedAttendees: T.Array(
    T.Object({
      id: Uuid,
      name: T.String(),
      email: T.String(),
      addedBy: T.Union([T.Literal("host"), T.Literal("attendee")]),
      /** The guest may remove people they added, not those a host added. */
      removable: T.Boolean(),
    }),
  ),
  /** The guest who booked may add people now. */
  canAddAttendees: T.Boolean(),
  /** Other attendees of a group event, when the host chose to show them. */
  otherAttendees: T.Array(T.Object({ name: T.String() })),
  eventTypeId: Nullable(Uuid),
  /** Booking page of the event type, for rescheduling; null if it was deleted. */
  bookingPath: Nullable(T.String()),
  /** Public page of the host or team, for a link back. */
  ownerPath: Nullable(T.String()),
  /** False once the event's minimum cancellation notice has passed. */
  canChange: T.Boolean(),
  seatsTotal: Nullable(T.Integer()),
  series: T.Array(T.Object({ uid: T.String(), startAt: IsoDateTime, status: BookingStatus })),
  organizationName: T.String(),
  organizationLogo: ImagePath,
});
export type PublicBooking = Static<typeof PublicBooking>;
