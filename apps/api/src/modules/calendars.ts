import {
  CaldavConnectInput,
  CalendarReading,
  CalendarReadingsInput,
  CalendarsOverview,
  CalendarsUse,
  CalendarUpdate,
  DestinationInput,
  meetingLinkUrl,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import { google, microsoft } from "../calendars/oauth-clients.js";
import { audit } from "../lib/audit.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";

const OAUTH_COOKIE = "marscal_cal_oauth";

export async function calendarRoutes(
  app: TypedApp,
  { db, config, calendars }: AppDeps,
): Promise<void> {
  const secure = config.publicUrl.startsWith("https://");
  const redirectUri = (provider: string) =>
    `${config.publicUrl}/api/calendars/${provider}/callback`;

  const reviewers = new Set(config.calendarReview);
  const canReview = (email: string) => reviewers.has("*") || reviewers.has(email.toLowerCase());

  async function overview({ id: userId, email }: Pick<SessionUser, "id" | "email">) {
    const { rows } = await db.query(
      `SELECT cc.id, cc.provider, cc.account, cc.status, cc.last_error AS "lastError", cc.last_synced_at AS "lastSyncedAt",
              COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'color', c.color, 'kind', c.kind,
                       'readOnly', c.read_only, 'checkConflicts', c.check_conflicts, 'ignored', c.ignored, 'foundAt', c.found_at,
                       'missing', c.missing_since IS NOT NULL) ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL), '[]') AS calendars
         FROM calendar_connections cc LEFT JOIN calendars c ON c.connection_id = cc.id
        WHERE cc.user_id = $1 GROUP BY cc.id ORDER BY cc.created_at`,
      [userId],
    );
    const dest = await db.query<{ destination_calendar_id: string | null }>(
      "SELECT destination_calendar_id FROM users WHERE id = $1",
      [userId],
    );
    return {
      connections: rows,
      destinationCalendarId: dest.rows[0]?.destination_calendar_id ?? null,
      videoHost: meetingLinkUrl(config.videoUrlTemplate)?.hostname ?? null,
      providers: { google: !!config.google, microsoft: !!config.microsoft },
      review: canReview(email),
    };
  }

  app.get("/api/calendars", { schema: { response: { 200: CalendarsOverview } } }, async (req) =>
    overview(requireUser(req)),
  );

  app.patch(
    "/api/calendars",
    { schema: { body: CalendarsUse, response: { 200: CalendarsOverview } } },
    async (req) => {
      const user = requireUser(req);
      if (!(await calendars.useCalendars(user.id, req.body.calendarIds, req.body.use)))
        throw notFound("Calendar");
      return overview(user);
    },
  );

  // Titles and times of the person's events, only for the page where they compare calendars.
  app.post(
    "/api/calendars/readings",
    {
      schema: { body: CalendarReadingsInput, response: { 200: T.Array(CalendarReading) } },
      config: { rateLimit: { max: 200, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const user = requireUser(req);
      if (user.viaApiKey) throw forbidden("Sign in to review your calendars");
      if (!canReview(user.email)) throw notFound("Calendar review");
      reply.header("cache-control", "no-store");
      return calendars.readCalendarsOf(user.id, req.body.calendarIds);
    },
  );

  app.post(
    "/api/calendars/caldav",
    { schema: { body: CaldavConnectInput, response: { 201: CalendarsOverview } } },
    async (req, reply) => {
      const user = requireUser(req);
      const { serverUrl, username, password } = req.body;
      const id = await calendars.addConnection(
        user.id,
        "caldav",
        `${username} @ ${new URL(serverUrl).host}`,
        { serverUrl, username, password },
      );
      await audit(
        db,
        req,
        "calendar.connect",
        { type: "calendar_connection", id },
        { provider: "caldav", server: new URL(serverUrl).host },
      );
      return reply.code(201).send(await overview(user));
    },
  );

  // OAuth providers: the user is sent to Google/Microsoft and comes back to the callback.
  for (const provider of ["google", "microsoft"] as const) {
    app.get<{ Querystring: { reconnect?: string } }>(
      `/api/calendars/${provider}/connect`,
      { schema: { querystring: T.Object({ reconnect: T.Optional(Uuid) }) } },
      async (req, reply) => {
        const user = requireUser(req);
        const account = req.query.reconnect
          ? (
              await db.query<{ account: string }>(
                "SELECT account FROM calendar_connections WHERE id = $1 AND user_id = $2 AND provider = $3",
                [req.query.reconnect, user.id, provider],
              )
            ).rows[0]?.account
          : undefined;
        const state = crypto.randomUUID();
        reply.setCookie(OAUTH_COOKIE, state, {
          path: "/api/calendars",
          httpOnly: true,
          sameSite: "lax",
          secure,
          signed: true,
          maxAge: 600,
        });
        if (provider === "google" && config.google)
          return reply.redirect(
            google.authorizeUrl(config.google, redirectUri(provider), state, account),
          );
        if (provider === "microsoft" && config.microsoft)
          return reply.redirect(
            microsoft.authorizeUrl(config.microsoft, redirectUri(provider), state, account),
          );
        throw badRequest(
          "provider_not_configured",
          `${provider} calendars are not configured on this instance`,
        );
      },
    );

    app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
      `/api/calendars/${provider}/callback`,
      async (req, reply) => {
        const user = requireUser(req);
        const raw = req.cookies[OAUTH_COOKIE];
        const expected = raw ? req.unsignCookie(raw) : undefined;
        reply.clearCookie(OAUTH_COOKIE, { path: "/api/calendars" });
        const back = (status: string) => reply.redirect(`/app/calendars?${status}`);
        if (
          req.query.error ||
          !req.query.code ||
          !expected?.valid ||
          expected.value !== req.query.state
        )
          return back("error=oauth_failed");
        try {
          const { creds, account } =
            provider === "google" && config.google
              ? await google.exchange(config.google, redirectUri(provider), req.query.code)
              : provider === "microsoft" && config.microsoft
                ? await microsoft.exchange(config.microsoft, redirectUri(provider), req.query.code)
                : (() => {
                    throw new Error("provider not configured");
                  })();
          const id = await calendars.addConnection(user.id, provider, account, creds);
          await audit(
            db,
            req,
            "calendar.connect",
            { type: "calendar_connection", id },
            { provider },
          );
          return back("connected=1");
        } catch (err) {
          req.log.warn({ err, provider }, "calendar OAuth failed");
          return back("error=oauth_failed");
        }
      },
    );
  }

  app.post(
    "/api/calendars/connections/:id/refresh",
    { schema: { params: T.Object({ id: Uuid }), response: { 200: CalendarsOverview } } },
    async (req) => {
      const user = requireUser(req);
      const owned = await db.query(
        "SELECT 1 FROM calendar_connections WHERE id = $1 AND user_id = $2",
        [req.params.id, user.id],
      );
      if (!owned.rowCount) throw notFound("Calendar connection");
      await calendars.refreshConnection(req.params.id);
      return overview(user);
    },
  );

  app.delete(
    "/api/calendars/connections/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      if (!(await calendars.removeConnection(user.id, req.params.id)))
        throw notFound("Calendar connection");
      await audit(db, req, "calendar.disconnect", {
        type: "calendar_connection",
        id: req.params.id,
      });
      return reply.code(204).send();
    },
  );

  app.patch(
    "/api/calendars/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: CalendarUpdate,
        response: { 200: CalendarsOverview },
      },
    },
    async (req) => {
      const user = requireUser(req);
      const { rowCount } = await db.query(
        `UPDATE calendars c SET check_conflicts = $3, ignored = c.ignored AND NOT $3 FROM calendar_connections cc
        WHERE c.id = $1 AND cc.id = c.connection_id AND cc.user_id = $2`,
        [req.params.id, user.id, req.body.checkConflicts],
      );
      if (!rowCount) throw notFound("Calendar");
      return overview(user);
    },
  );

  app.put(
    "/api/calendars/destination",
    { schema: { body: DestinationInput, response: { 200: CalendarsOverview } } },
    async (req) => {
      const user = requireUser(req);
      if (req.body.calendarId) {
        const { rows } = await db.query<{ read_only: boolean }>(
          "SELECT c.read_only FROM calendars c JOIN calendar_connections cc ON cc.id = c.connection_id WHERE c.id = $1 AND cc.user_id = $2",
          [req.body.calendarId, user.id],
        );
        if (!rows[0]) throw notFound("Calendar");
        if (rows[0].read_only) throw badRequest("read_only_calendar", "That calendar is read-only");
      }
      await db.query("UPDATE users SET destination_calendar_id = $2 WHERE id = $1", [
        user.id,
        req.body.calendarId,
      ]);
      // The new destination receives the upcoming bookings, and they leave the former one.
      await calendars.reconcileDestinations(user.id);
      return overview(user);
    },
  );
}
