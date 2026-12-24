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
import { applyToExisting } from "../automation/workflows.js";
import { type Db, type Queryable, withTx } from "../db/pool.js";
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

// ── Workflows ─────────────────────────────────────────────────────────────

/** A reminder to the guests of one's own events is part of Personal. The rest needs Team. */
export const isPersonalReminder = (w: Partial<WorkflowInput> | undefined): boolean =>
  w?.trigger === "before_start" && w.action === "email_attendees" && !w.teamId;

const workflowSelect = `
  SELECT w.id, w.name, w.trigger, w.offset_minutes AS "offsetMinutes", w.action, w.email_to AS "emailTo",
         w.subject, w.body, w.active, w.team_id AS "teamId",
         COALESCE((SELECT array_agg(event_type_id) FROM workflow_event_types WHERE workflow_id = w.id), '{}') AS "eventTypeIds"
    FROM workflows w`;

async function ownedWorkflow(db: Queryable, id: string, user: SessionUser) {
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
  if (b.applyToExisting && b.trigger !== "before_start" && b.trigger !== "after_end")
    throw badRequest(
      "not_timed",
      "Only emails before the start or after the end can be planned for bookings already made",
    );
}

/** The answer to a save, after planning the email for bookings already made when asked. */
async function savedWorkflow(tx: Queryable, id: string, input: WorkflowInput): Promise<Workflow> {
  const appliedTo = input.applyToExisting ? await applyToExisting(tx, id) : undefined;
  return { ...(await loadWorkflow(tx, id)), appliedTo };
}

async function loadWorkflow(db: Queryable, id: string): Promise<Workflow> {
  const { rows } = await db.query<Workflow>(`${workflowSelect} WHERE w.id = $1`, [id]);
  return rows[0] as Workflow;
}

export async function listWorkflows(
  db: Queryable,
  user: Pick<SessionUser, "id" | "isAdmin">,
): Promise<Workflow[]> {
  const { rows } = await db.query<Workflow>(
    `${workflowSelect}
      WHERE w.user_id = $1 OR w.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
         OR ($2 AND w.team_id IS NOT NULL)
      ORDER BY w.created_at`,
    [user.id, user.isAdmin],
  );
  return rows;
}

export async function createWorkflow(
  db: Db,
  user: SessionUser,
  input: WorkflowInput,
): Promise<Workflow> {
  validateWorkflow(input);
  await assertScope(db, input.teamId, user);
  const owner = { userId: input.teamId ? null : user.id, teamId: input.teamId ?? null };
  return withTx(db, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO workflows (user_id, team_id, name, trigger, offset_minutes, action, email_to, subject, body, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        owner.userId,
        owner.teamId,
        input.name,
        input.trigger,
        input.offsetMinutes ?? 0,
        input.action,
        input.emailTo ?? null,
        input.subject,
        input.body,
        input.active ?? true,
      ],
    );
    const id = rows[0]?.id as string;
    await linkEventTypes(tx, id, input.eventTypeIds, owner);
    return savedWorkflow(tx, id, input);
  });
}

/** `change` sees the workflow as it is now. The lock keeps changes at the same time apart. */
export async function updateWorkflow(
  db: Db,
  user: SessionUser,
  id: string,
  change: (current: Workflow) => WorkflowInput,
): Promise<Workflow> {
  return withTx(db, async (tx) => {
    await tx.query("SELECT 1 FROM workflows WHERE id = $1 FOR NO KEY UPDATE", [id]);
    const owner = await ownedWorkflow(tx, id, user);
    const input = change(await loadWorkflow(tx, id));
    validateWorkflow(input);
    await tx.query(
      `UPDATE workflows SET name = $2, trigger = $3, offset_minutes = $4, action = $5, email_to = $6, subject = $7, body = $8,
              active = $9, updated_at = now() WHERE id = $1`,
      [
        id,
        input.name,
        input.trigger,
        input.offsetMinutes ?? 0,
        input.action,
        input.emailTo ?? null,
        input.subject,
        input.body,
        input.active ?? true,
      ],
    );
    await linkEventTypes(tx, id, input.eventTypeIds, {
      userId: owner.user_id,
      teamId: owner.team_id,
    });
    return savedWorkflow(tx, id, input);
  });
}

export async function deleteWorkflow(db: Queryable, user: SessionUser, id: string): Promise<void> {
  await ownedWorkflow(db, id, user);
  await db.query("DELETE FROM workflows WHERE id = $1", [id]);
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

  app.get("/api/workflows", { schema: { response: { 200: T.Array(Workflow) } } }, async (req) =>
    listWorkflows(db, requireUser(req)),
  );

  app.post(
    "/api/workflows",
    { schema: { body: WorkflowInput, response: { 201: Workflow } } },
    async (req, reply) =>
      reply.code(201).send(await createWorkflow(db, requireUser(req), req.body)),
  );

  app.put(
    "/api/workflows/:id",
    {
      schema: { params: T.Object({ id: Uuid }), body: WorkflowInput, response: { 200: Workflow } },
    },
    async (req) => updateWorkflow(db, requireUser(req), req.params.id, () => req.body),
  );

  app.delete(
    "/api/workflows/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      await deleteWorkflow(db, requireUser(req), req.params.id);
      return reply.code(204).send();
    },
  );
}
