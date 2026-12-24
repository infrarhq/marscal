import type { CalendarKind } from "@marscal/contracts";
import type { Interval } from "@marscal/core";

export interface RemoteCalendar {
  externalId: string;
  name: string;
  color: string | null;
  readOnly: boolean;
  /** Whose calendar it is; `own` when the provider does not say. */
  kind?: CalendarKind;
  /** Hidden by the person at the provider: never imported, but known ones stay. */
  hidden?: boolean;
}

export interface CalendarEvent {
  icalUid: string;
  /** Full iCalendar object; CalDAV stores it verbatim. */
  ics: string;
  title: string;
  description: string;
  location: string;
  start: Date;
  end: Date;
}

/** What the review needs to know about an event: no guests, notes or places. */
export interface RemoteEvent extends Interval {
  uid: string;
  title: string;
  allDay: boolean;
  /** Not marked as free and not declined. */
  busy: boolean;
}

/** One connected account. Implementations refresh OAuth tokens through `onCredentials`. */
export interface CalendarClient {
  listCalendars(): Promise<RemoteCalendar[]>;
  /** Busy intervals across the given calendars. `zone` resolves all-day and floating events. */
  busy(calendarIds: string[], range: Interval, zone: string): Promise<Interval[]>;
  /** The events of one calendar, repeating ones as separate dates. Fails when it is gone. */
  events(calendarId: string, range: Interval, zone: string): Promise<RemoteEvent[]>;
  /** Writes an event; returns the provider's id for later deletion. */
  createEvent(calendarId: string, event: CalendarEvent): Promise<string>;
  deleteEvent(calendarId: string, externalId: string): Promise<void>;
  /** Creates a native conference idempotently; null means the provider is still preparing it. */
  createConference?(
    calendarId: string,
    event: CalendarEvent,
    key: string,
    externalId?: string,
  ): Promise<{ externalId: string; joinUrl: string | null }>;
}

export interface CaldavCredentials {
  serverUrl: string;
  username: string;
  password: string;
}

export interface OAuthCredentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export class CalendarAuthError extends Error {}
export class CalendarProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
