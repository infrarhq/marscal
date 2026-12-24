import type { Interval } from "@marscal/core";
import { type DAVCalendar, DAVClient } from "tsdav";
import { FetchRefused, publicFetch } from "../lib/public-fetch.js";
import { busyFromDocuments, eventsFromDocuments } from "./ical-busy.js";
import {
  type CaldavCredentials,
  CalendarAuthError,
  type CalendarClient,
  type CalendarEvent,
  type RemoteCalendar,
  type RemoteEvent,
} from "./types.js";

class CaldavError extends Error {}

/**
 * CalDAV (RFC 4791): Infomaniak, Nextcloud, Fastmail, iCloud, Radicale, Baïkal...
 * Calendars are identified by their collection URL.
 */
export class CaldavClient implements CalendarClient {
  private client: Promise<DAVClient> | undefined;

  constructor(
    private readonly creds: CaldavCredentials,
    private readonly allowPrivate = false,
  ) {}

  /**
   * What the person sees when a call fails. The library puts the server's answer in its
   * errors, and that server may be anything the address reaches: only the status passes.
   */
  private async explain<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof CalendarAuthError || err instanceof CaldavError) throw err;
      if (err instanceof FetchRefused) throw new CaldavError(err.message, { cause: err });
      const status = /\b[45]\d\d\b/.exec(err instanceof Error ? err.message : "")?.[0];
      throw new CaldavError(
        status ? `The CalDAV server answered ${status}` : "Could not reach the CalDAV server",
        { cause: err },
      );
    }
  }

  private connect(): Promise<DAVClient> {
    this.client ??= (async () => {
      const c = new DAVClient({
        serverUrl: this.creds.serverUrl,
        credentials: { username: this.creds.username, password: this.creds.password },
        authMethod: "Basic",
        defaultAccountType: "caldav",
        fetch: publicFetch({ allowPrivate: this.allowPrivate }) as typeof fetch,
      });
      try {
        await c.login();
      } catch (err) {
        this.client = undefined;
        const message = err instanceof Error ? err.message : String(err);
        throw /401|403|unauthori[sz]ed|invalid credentials/i.test(message)
          ? new CalendarAuthError("The server rejected the username or password")
          : err;
      }
      return c;
    })();
    return this.client;
  }

  listCalendars(): Promise<RemoteCalendar[]> {
    return this.explain(async () => {
      const c = await this.connect();
      const calendars = await c.fetchCalendars();
      return calendars
        .filter((cal) => !cal.components || cal.components.includes("VEVENT"))
        .map((cal) => ({
          externalId: cal.url,
          name:
            typeof cal.displayName === "string" && cal.displayName
              ? cal.displayName
              : decodeURIComponent(cal.url.split("/").filter(Boolean).at(-1) ?? "Calendar"),
          color: (cal as DAVCalendar & { calendarColor?: string }).calendarColor ?? null,
          readOnly: false,
        }));
    });
  }

  private async documents(calendarIds: string[], range: Interval): Promise<string[]> {
    const c = await this.connect();
    const timeRange = {
      start: new Date(range.start).toISOString(),
      end: new Date(range.end).toISOString(),
    };
    const results = await Promise.all(
      calendarIds.map((url) =>
        c.fetchCalendarObjects({ calendar: { url } as DAVCalendar, timeRange }),
      ),
    );
    return results.flat().flatMap((o) => (typeof o.data === "string" ? [o.data] : []));
  }

  busy(calendarIds: string[], range: Interval, zone: string): Promise<Interval[]> {
    return this.explain(async () =>
      busyFromDocuments(await this.documents(calendarIds, range), range, zone),
    );
  }

  events(calendarId: string, range: Interval, zone: string): Promise<RemoteEvent[]> {
    return this.explain(async () =>
      eventsFromDocuments(await this.documents([calendarId], range), range, zone),
    );
  }

  createEvent(calendarId: string, event: CalendarEvent): Promise<string> {
    return this.explain(async () => {
      const c = await this.connect();
      const filename = `${event.icalUid.replace(/[^A-Za-z0-9._-]/g, "_")}.ics`;
      const res = await c.createCalendarObject({
        calendar: { url: calendarId } as DAVCalendar,
        filename,
        iCalString: event.ics,
      });
      if (!res.ok && res.status !== 412)
        throw new CaldavError(`CalDAV PUT failed with ${res.status}`);
      return new URL(filename, calendarId.endsWith("/") ? calendarId : `${calendarId}/`).href;
    });
  }

  deleteEvent(_calendarId: string, externalId: string): Promise<void> {
    return this.explain(async () => {
      const c = await this.connect();
      const res = await c.deleteCalendarObject({
        calendarObject: { url: externalId, etag: undefined } as never,
      });
      if (!res.ok && res.status !== 404 && res.status !== 410)
        throw new CaldavError(`CalDAV DELETE failed with ${res.status}`);
    });
  }
}
