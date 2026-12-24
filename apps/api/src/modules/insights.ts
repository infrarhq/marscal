import { Insights, InsightsQuery } from "@marscal/contracts";
import type { AppDeps, TypedApp } from "../app.js";
import { requireTeamManager, requireUser } from "../auth/guard.js";
import { badRequest } from "../lib/errors.js";

export async function insightsRoutes(app: TypedApp, { db }: AppDeps): Promise<void> {
  app.get(
    "/api/insights",
    { schema: { querystring: InsightsQuery, response: { 200: Insights } } },
    async (req) => {
      const user = requireUser(req);
      const from = new Date(req.query.from);
      const to = new Date(req.query.to);
      if (!(to > from) || to.getTime() - from.getTime() > 366 * 86_400_000)
        throw badRequest("invalid_range", "Pick a range of up to one year");
      const teamId = req.query.teamId ?? null;
      if (teamId) await requireTeamManager(db, teamId, user);

      // Scope: a team's bookings, or the bookings the user hosted.
      const scope = `
      WITH scoped AS (
        SELECT b.* FROM bookings b LEFT JOIN event_types e ON e.id = b.event_type_id
         WHERE b.start_at >= $1 AND b.start_at < $2
           AND (CASE WHEN $3::uuid IS NOT NULL THEN e.team_id = $3
                     ELSE b.id IN (SELECT booking_id FROM booking_hosts WHERE user_id = $4) END))`;
      const params = [from, to, teamId, user.id];

      const [totals, byDay, byEventType, byHost, byHour] = await Promise.all([
        db.query(
          `${scope}
         SELECT count(*)::int AS created,
                count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
                count(*) FILTER (WHERE status = 'pending')::int AS pending,
                count(*) FILTER (WHERE status = 'cancelled' AND COALESCE(cancellation_reason, '') <> 'Rescheduled')::int AS cancelled,
                count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                count(*) FILTER (WHERE rescheduled_from IS NOT NULL)::int AS rescheduled,
                (SELECT count(*)::int FROM booking_attendees a JOIN scoped s ON s.id = a.booking_id
                  WHERE a.cancelled_at IS NULL AND s.status = 'accepted') AS attendees
           FROM scoped`,
          params,
        ),
        db.query(
          `${scope}
         SELECT to_char(date_trunc('day', start_at AT TIME ZONE $5), 'YYYY-MM-DD') AS date,
                count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
                count(*) FILTER (WHERE status = 'cancelled' AND COALESCE(cancellation_reason, '') <> 'Rescheduled')::int AS cancelled
           FROM scoped GROUP BY 1 ORDER BY 1`,
          [...params, req.user?.timezone ?? "UTC"],
        ),
        db.query(
          `${scope}
         SELECT s.event_type_id AS id, COALESCE(e.title, 'Deleted event') AS title, count(*)::int AS count
           FROM scoped s LEFT JOIN event_types e ON e.id = s.event_type_id
          WHERE s.status = 'accepted' GROUP BY 1, 2 ORDER BY count DESC LIMIT 20`,
          params,
        ),
        db.query(
          `${scope}
         SELECT json_build_object('id', u.id, 'name', u.name, 'username', u.username, 'email', u.email) AS user, count(*)::int AS count
           FROM scoped s JOIN booking_hosts h ON h.booking_id = s.id JOIN users u ON u.id = h.user_id
          WHERE s.status = 'accepted' GROUP BY u.id ORDER BY count DESC LIMIT 20`,
          params,
        ),
        db.query(
          `${scope}
         SELECT extract(hour FROM start_at AT TIME ZONE $5)::int AS hour, count(*)::int AS count
           FROM scoped WHERE status = 'accepted' GROUP BY 1 ORDER BY 1`,
          [...params, req.user?.timezone ?? "UTC"],
        ),
      ]);
      return {
        totals: totals.rows[0],
        byDay: byDay.rows,
        byEventType: byEventType.rows,
        byHost: byHost.rows,
        byHour: byHour.rows,
      };
    },
  );
}
