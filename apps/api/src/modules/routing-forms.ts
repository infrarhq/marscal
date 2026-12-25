import {
  PublicRoutingForm,
  type Responses,
  type Route,
  type RouteAction,
  type RouteCondition,
  RoutingForm,
  RoutingFormInput,
  RoutingResponse,
  RoutingResult,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireTeamManager, requireUser } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import type { Queryable } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { badRequest, conflict, forbidden, notFound, PG, pgCode } from "../lib/errors.js";
import { validateResponses } from "./bookings/validation.js";
import { organisationBrand } from "./organisation.js";

function matches(c: RouteCondition, answer: unknown): boolean {
  const values = Array.isArray(answer)
    ? answer.map(String)
    : answer === undefined || answer === null
      ? []
      : [String(answer)];
  const target = Array.isArray(c.value) ? c.value : [c.value];
  const lower = (s: string) => s.toLowerCase();
  switch (c.op) {
    case "equals":
      return values.some((v) => target.some((t) => lower(v) === lower(t)));
    case "not_equals":
      return !values.some((v) => target.some((t) => lower(v) === lower(t)));
    case "contains":
      return values.some((v) => target.some((t) => lower(v).includes(lower(t))));
    case "any_of":
      return values.some((v) => target.map(lower).includes(lower(v)));
    case "gte":
      return values.some((v) => Number(v) >= Number(target[0]));
    case "lte":
      return values.some((v) => Number(v) <= Number(target[0]));
  }
}

/** First route whose conditions all hold wins; otherwise the fallback. */
export function route(routes: Route[], fallback: RouteAction, answers: Responses): RouteAction {
  return (
    routes.find((r) => r.conditions.every((c) => matches(c, answers[c.fieldId])))?.action ??
    fallback
  );
}

const FORM_SELECT = `
  SELECT f.id, f.slug, f.name, f.description, f.team_id AS "teamId", f.fields, f.routes, f.fallback,
         (SELECT count(*)::int FROM routing_form_responses r WHERE r.form_id = f.id) AS "responseCount"
    FROM routing_forms f`;

export async function routingFormRoutes(app: TypedApp, { db, config }: AppDeps): Promise<void> {
  async function owned(id: string, user: SessionUser) {
    const { rows } = await db.query<{ user_id: string | null; team_id: string | null }>(
      "SELECT user_id, team_id FROM routing_forms WHERE id = $1",
      [id],
    );
    if (!rows[0]) throw notFound("Routing form");
    if (rows[0].team_id) await requireTeamManager(db, rows[0].team_id, user);
    else if (rows[0].user_id !== user.id) throw forbidden();
    return rows[0];
  }

  /** Routes may only point at event types of the form's owner. */
  async function validateTargets(
    q: Queryable,
    input: RoutingFormInput,
    owner: { userId: string | null; teamId: string | null },
  ) {
    const fieldIds = new Set(input.fields.map((f) => f.id));
    const ids = new Set<string>();
    for (const r of input.routes) {
      for (const c of r.conditions)
        if (!fieldIds.has(c.fieldId))
          throw badRequest("unknown_field", `Route condition uses unknown field ${c.fieldId}`);
      if (r.action.type === "event_type") ids.add(r.action.eventTypeId);
    }
    if (input.fallback.type === "event_type") ids.add(input.fallback.eventTypeId);
    if (ids.size === 0) return;
    const { rows } = await q.query<{ id: string }>(
      `SELECT e.id FROM event_types e
        WHERE e.id = ANY($1::uuid[]) AND (e.user_id = $2 OR ($3::uuid IS NOT NULL AND e.team_id = $3)
              OR e.team_id IN (SELECT team_id FROM team_members WHERE user_id = $2))`,
      [[...ids], owner.userId, owner.teamId],
    );
    if (rows.length !== ids.size)
      throw badRequest(
        "invalid_route_target",
        "Routes can only lead to your own or your teams' event types",
      );
  }

  const translate = (err: unknown): never => {
    if (pgCode(err) === PG.uniqueViolation)
      throw conflict("slug_taken", "A form with this slug exists");
    throw err;
  };

  app.get(
    "/api/routing-forms",
    { schema: { response: { 200: T.Array(RoutingForm) } } },
    async (req) => {
      const user = requireUser(req);
      const { rows } = await db.query(
        `${FORM_SELECT} WHERE f.user_id = $1 OR f.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
           OR ($2 AND f.team_id IS NOT NULL)
       ORDER BY f.created_at`,
        [user.id, user.isAdmin],
      );
      return rows;
    },
  );

  app.post(
    "/api/routing-forms",
    { schema: { body: RoutingFormInput, response: { 201: RoutingForm } } },
    async (req, reply) => {
      const user = requireUser(req);
      const teamId = req.body.teamId ?? null;
      if (teamId) await requireTeamManager(db, teamId, user);
      await validateTargets(db, req.body, { userId: user.id, teamId });
      const { rows } = await db
        .query<{ id: string }>(
          `INSERT INTO routing_forms (user_id, team_id, slug, name, description, fields, routes, fallback)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            teamId ? null : user.id,
            teamId,
            req.body.slug,
            req.body.name,
            req.body.description ?? "",
            JSON.stringify(req.body.fields),
            JSON.stringify(req.body.routes),
            JSON.stringify(req.body.fallback),
          ],
        )
        .catch(translate);
      const created = await db.query(`${FORM_SELECT} WHERE f.id = $1`, [rows[0]?.id]);
      return reply.code(201).send(created.rows[0]);
    },
  );

  app.put(
    "/api/routing-forms/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: RoutingFormInput,
        response: { 200: RoutingForm },
      },
    },
    async (req) => {
      const user = requireUser(req);
      const current = await owned(req.params.id, user);
      await validateTargets(db, req.body, {
        userId: current.user_id ?? user.id,
        teamId: current.team_id,
      });
      await db
        .query(
          `UPDATE routing_forms SET slug = $2, name = $3, description = $4, fields = $5, routes = $6, fallback = $7, updated_at = now()
          WHERE id = $1`,
          [
            req.params.id,
            req.body.slug,
            req.body.name,
            req.body.description ?? "",
            JSON.stringify(req.body.fields),
            JSON.stringify(req.body.routes),
            JSON.stringify(req.body.fallback),
          ],
        )
        .catch(translate);
      const { rows } = await db.query(`${FORM_SELECT} WHERE f.id = $1`, [req.params.id]);
      return rows[0];
    },
  );

  app.get(
    "/api/routing-forms/:id",
    { schema: { params: T.Object({ id: Uuid }), response: { 200: RoutingForm } } },
    async (req) => {
      const user = requireUser(req);
      await owned(req.params.id, user);
      const { rows } = await db.query(`${FORM_SELECT} WHERE f.id = $1`, [req.params.id]);
      return rows[0];
    },
  );

  app.delete(
    "/api/routing-forms/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      await owned(req.params.id, user);
      await db.query("DELETE FROM routing_forms WHERE id = $1", [req.params.id]);
      return reply.code(204).send();
    },
  );

  app.get(
    "/api/routing-forms/:id/responses",
    { schema: { params: T.Object({ id: Uuid }), response: { 200: T.Array(RoutingResponse) } } },
    async (req) => {
      const user = requireUser(req);
      await owned(req.params.id, user);
      const { rows } = await db.query(
        `SELECT id::text, response, routed_to AS "routedTo", created_at AS "createdAt"
           FROM routing_form_responses WHERE form_id = $1 ORDER BY created_at DESC LIMIT 500`,
        [req.params.id],
      );
      return rows;
    },
  );

  // ── Public ──────────────────────────────────────────────────────────────

  app.get(
    "/api/public/forms/:slug",
    { schema: { params: T.Object({ slug: T.String() }), response: { 200: PublicRoutingForm } } },
    async (req) => {
      const { rows } = await db.query(
        "SELECT slug, name, description, fields FROM routing_forms WHERE slug = $1",
        [req.params.slug],
      );
      if (!rows[0]) throw notFound("Form");
      return { ...rows[0], ...(await organisationBrand(db, config)) };
    },
  );

  app.post(
    "/api/public/forms/:slug",
    {
      schema: {
        params: T.Object({ slug: T.String() }),
        body: T.Object(
          {
            responses: T.Record(
              T.String(),
              T.Union([T.String(), T.Number(), T.Boolean(), T.Array(T.String())]),
            ),
          },
          { additionalProperties: false },
        ),
        response: { 200: RoutingResult },
      },
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (req) => {
      const { rows } = await db.query(
        "SELECT id, user_id, team_id, fields, routes, fallback FROM routing_forms WHERE slug = $1",
        [req.params.slug],
      );
      const form = rows[0];
      if (!form) throw notFound("Form");
      const answers = validateResponses(form.fields, req.body.responses, { requirePhone: false });
      const action = route(form.routes, form.fallback, answers);

      let result: { type: "redirect"; url: string } | { type: "message"; message: string };
      if (action.type === "event_type") {
        const { rows: ev } = await db.query<{ path: string }>(
          `SELECT CASE WHEN e.team_id IS NULL THEN public_path('/' || u.username || '/' || e.slug) ELSE public_path('/team/' || t.slug || '/' || e.slug) END AS path
             FROM event_types e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN teams t ON t.id = e.team_id WHERE e.id = $1`,
          [action.eventTypeId],
        );
        const path = ev[0]?.path;
        if (!path) result = { type: "message", message: "Thank you, we will get back to you." };
        else {
          // Prefill the booking form with what the guest already told us.
          const params = new URLSearchParams();
          for (const [k, v] of Object.entries(answers))
            params.set(k, Array.isArray(v) ? v.join(",") : String(v));
          result = { type: "redirect", url: `${path}${params.size ? `?${params}` : ""}` };
        }
      } else if (action.type === "url") result = { type: "redirect", url: action.url };
      else result = { type: "message", message: action.message };

      await db.query(
        "INSERT INTO routing_form_responses (form_id, response, routed_to) VALUES ($1, $2, $3)",
        [
          form.id,
          JSON.stringify(answers),
          JSON.stringify(
            action.type === "event_type" ? { ...result, eventTypeId: action.eventTypeId } : result,
          ),
        ],
      );
      await enqueue(db, "routing.webhook", {
        userIds: form.user_id ? [form.user_id] : [],
        teamId: form.team_id,
        data: { form: req.params.slug, responses: answers, routedTo: result },
      });
      return result;
    },
  );
}
