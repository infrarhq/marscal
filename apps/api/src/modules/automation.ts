import {
  Uuid,
  Webhook,
  WebhookCreated,
  WebhookDelivery,
  WebhookInput,
  Workflow,
  WorkflowInput,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireTeamManager, requireUser } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import { type Queryable, withTx } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { newToken } from "../lib/crypto.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { checkUrl } from "../lib/public-fetch.js";

/** Personal resources belong to their user; team resources to team owners and admins. */
async function assertOwner(
  db: Queryable,
  row: { user_id: string | null; team_id: string | null },
  user: SessionUser,
): Promise<void> {
  if (row.team_id) return requireTeamManager(db, row.team_id, user);
  if (row.user_id !== user.id) throw forbidden();
}

async function assertScope(
  db: Queryable,
  teamId: string | null | undefined,
  user: SessionUser,
): Promise<void> {
  if (teamId) await requireTeamManager(db, teamId, user);
}

/** Rejects destinations inside the server's own network; delivery checks the address again. */
function assertPublicUrl(raw: string, allowPrivate: boolean): void {
  try {
    checkUrl(raw, allowPrivate);
  } catch (err) {
    throw badRequest("private_url", (err as Error).message);
  }
}

export async function automationRoutes(app: TypedApp, { db, box, config }: AppDeps): Promise<void> {
  const allowPrivate = config.allowPrivateWebhooks;

  // ── Webhooks ────────────────────────────────────────────────────────────

  const hookColumns = `id, url, events, active, team_id AS "teamId", created_at AS "createdAt"`;

  async function ownedHook(id: string, user: SessionUser) {
    const { rows } = await db.query<{ user_id: string | null; team_id: string | null }>(
      "SELECT user_id, team_id FROM webhooks WHERE id = $1",
      [id],
    );
    if (!rows[0]) throw notFound("Webhook");
    await assertOwner(db, rows[0], user);
  }

  app.get("/api/webhooks", { schema: { response: { 200: T.Array(Webhook) } } }, async (req) => {
    const user = requireUser(req);
    const { rows } = await db.query(
      `SELECT ${hookColumns} FROM webhooks
        WHERE user_id = $1 OR team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
           OR ($2 AND team_id IS NOT NULL)
        ORDER BY created_at`,
      [user.id, user.isAdmin],
    );
    return rows;
  });

  app.post(
    "/api/webhooks",
    { schema: { body: WebhookInput, response: { 201: WebhookCreated } } },
    async (req, reply) => {
      const user = requireUser(req);
      await assertScope(db, req.body.teamId, user);
      assertPublicUrl(req.body.url, allowPrivate);
      const secret = newToken();
      const { rows } = await db.query(
        `INSERT INTO webhooks (user_id, team_id, url, secret, events, active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${hookColumns}`,
        [
          req.body.teamId ? null : user.id,
          req.body.teamId ?? null,
          req.body.url,
          box.seal(secret),
          req.body.events,
          req.body.active ?? true,
        ],
      );
      await audit(
        db,
        req,
        "webhook.create",
        { type: "webhook", id: rows[0].id },
        { url: req.body.url },
      );
      return reply.code(201).send({ ...rows[0], secret });
    },
  );

  app.put(
    "/api/webhooks/:id",
    { schema: { params: T.Object({ id: Uuid }), body: WebhookInput, response: { 200: Webhook } } },
    async (req) => {
      const user = requireUser(req);
      await ownedHook(req.params.id, user);
      assertPublicUrl(req.body.url, allowPrivate);
      const { rows } = await db.query(
        `UPDATE webhooks SET url = $2, events = $3, active = $4 WHERE id = $1 RETURNING ${hookColumns}`,
        [req.params.id, req.body.url, req.body.events, req.body.active ?? true],
      );
      return rows[0];
    },
  );

  app.delete(
    "/api/webhooks/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      await ownedHook(req.params.id, user);
      await db.query("DELETE FROM webhooks WHERE id = $1", [req.params.id]);
      await audit(db, req, "webhook.delete", { type: "webhook", id: req.params.id });
      return reply.code(204).send();
    },
  );

  app.post(
    "/api/webhooks/:id/ping",
    {
      schema: { params: T.Object({ id: Uuid }) },
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const user = requireUser(req);
      await ownedHook(req.params.id, user);
      await enqueue(
        db,
        "webhook.deliver",
        {
          webhookId: req.params.id,
          event: "ping",
          body: { event: "ping", createdAt: new Date().toISOString(), data: {} },
        },
        { maxAttempts: 1 },
      );
      return reply.code(202).send();
    },
  );

  app.get(
    "/api/webhooks/:id/deliveries",
    { schema: { params: T.Object({ id: Uuid }), response: { 200: T.Array(WebhookDelivery) } } },
    async (req) => {
      const user = requireUser(req);
      await ownedHook(req.params.id, user);
      const { rows } = await db.query(
        `SELECT id::text, event, status_code AS "statusCode", success, error, duration_ms AS "durationMs", created_at AS "createdAt"
         FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.params.id],
      );
      return rows;
    },
  );

  // ── Workflows ───────────────────────────────────────────────────────────

  const workflowSelect = `
    SELECT w.id, w.name, w.trigger, w.offset_minutes AS "offsetMinutes", w.action, w.email_to AS "emailTo",
           w.subject, w.body, w.active, w.team_id AS "teamId",
           COALESCE((SELECT array_agg(event_type_id) FROM workflow_event_types WHERE workflow_id = w.id), '{}') AS "eventTypeIds"
      FROM workflows w`;

  async function ownedWorkflow(id: string, user: SessionUser) {
    const { rows } = await db.query<{ user_id: string | null; team_id: string | null }>(
      "SELECT user_id, team_id FROM workflows WHERE id = $1",
      [id],
    );
    if (!rows[0]) throw notFound("Workflow");
    await assertOwner(db, rows[0], user);
    return rows[0];
  }

  /** Workflows may only target events their owner controls. */
  async function linkEventTypes(
    tx: Queryable,
    workflowId: string,
    ids: string[],
    owner: { userId: string | null; teamId: string | null },
  ) {
    if (ids.length) {
      const { rows } = await tx.query<{ id: string }>(
        "SELECT id FROM event_types WHERE id = ANY($1::uuid[]) AND (($2::uuid IS NOT NULL AND user_id = $2) OR ($3::uuid IS NOT NULL AND team_id = $3))",
        [ids, owner.userId, owner.teamId],
      );
      if (rows.length !== new Set(ids).size)
        throw badRequest("invalid_event_types", "Pick event types owned by the same user or team");
    }
    await tx.query("DELETE FROM workflow_event_types WHERE workflow_id = $1", [workflowId]);
    for (const id of new Set(ids))
      await tx.query(
        "INSERT INTO workflow_event_types (workflow_id, event_type_id) VALUES ($1, $2)",
        [workflowId, id],
      );
  }

  function validateWorkflow(b: WorkflowInput): void {
    if (b.action === "email_address" && !b.emailTo)
      throw badRequest("email_required", "Enter the address to email");
  }

  app.get("/api/workflows", { schema: { response: { 200: T.Array(Workflow) } } }, async (req) => {
    const user = requireUser(req);
    const { rows } = await db.query(
      `${workflowSelect}
        WHERE w.user_id = $1 OR w.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
           OR ($2 AND w.team_id IS NOT NULL)
        ORDER BY w.created_at`,
      [user.id, user.isAdmin],
    );
    return rows;
  });

  app.post(
    "/api/workflows",
    { schema: { body: WorkflowInput, response: { 201: Workflow } } },
    async (req, reply) => {
      const user = requireUser(req);
      validateWorkflow(req.body);
      await assertScope(db, req.body.teamId, user);
      const owner = { userId: req.body.teamId ? null : user.id, teamId: req.body.teamId ?? null };
      const id = await withTx(db, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO workflows (user_id, team_id, name, trigger, offset_minutes, action, email_to, subject, body, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [
            owner.userId,
            owner.teamId,
            req.body.name,
            req.body.trigger,
            req.body.offsetMinutes ?? 0,
            req.body.action,
            req.body.emailTo ?? null,
            req.body.subject,
            req.body.body,
            req.body.active ?? true,
          ],
        );
        await linkEventTypes(tx, rows[0]?.id as string, req.body.eventTypeIds, owner);
        return rows[0]?.id as string;
      });
      const { rows } = await db.query(`${workflowSelect} WHERE w.id = $1`, [id]);
      return reply.code(201).send(rows[0]);
    },
  );

  app.put(
    "/api/workflows/:id",
    {
      schema: { params: T.Object({ id: Uuid }), body: WorkflowInput, response: { 200: Workflow } },
    },
    async (req) => {
      const user = requireUser(req);
      validateWorkflow(req.body);
      const current = await ownedWorkflow(req.params.id, user);
      await withTx(db, async (tx) => {
        await tx.query(
          `UPDATE workflows SET name = $2, trigger = $3, offset_minutes = $4, action = $5, email_to = $6, subject = $7, body = $8,
                active = $9, updated_at = now() WHERE id = $1`,
          [
            req.params.id,
            req.body.name,
            req.body.trigger,
            req.body.offsetMinutes ?? 0,
            req.body.action,
            req.body.emailTo ?? null,
            req.body.subject,
            req.body.body,
            req.body.active ?? true,
          ],
        );
        await linkEventTypes(tx, req.params.id, req.body.eventTypeIds, {
          userId: current.user_id,
          teamId: current.team_id,
        });
      });
      const { rows } = await db.query(`${workflowSelect} WHERE w.id = $1`, [req.params.id]);
      return rows[0];
    },
  );

  app.delete(
    "/api/workflows/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      await ownedWorkflow(req.params.id, user);
      await db.query("DELETE FROM workflows WHERE id = $1", [req.params.id]);
      return reply.code(204).send();
    },
  );
}
