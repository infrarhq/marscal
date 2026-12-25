import {
  AdminUser,
  AdminUserUpdate,
  AuditEntry,
  GroupMapping,
  GroupMappingInput,
  InstanceSettings,
  InstanceSettingsUpdate,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import { syncGroupMemberships } from "../auth/provision.js";
import { HAS_SECOND_FACTOR } from "../auth/sessions.js";
import { withinMemberLimit } from "../cloud.js";
import { type Db, type Queryable, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound, PG, pgCode } from "../lib/errors.js";
import { imagePath, userSummary } from "../lib/people.js";

import { lockMemberAdministration, removeMember } from "./remove-member.js";

const mappingColumns = `id, idp_group AS "idpGroup", team_id AS "teamId", role`;

/** Applies mapping changes right away to users who last logged in with the group. */
export async function resyncGroup(db: Db, group: string): Promise<void> {
  await withTx(db, async (tx) => {
    const { rows } = await tx.query<{ id: string; idp_groups: string[] }>(
      "SELECT id, idp_groups FROM users WHERE $1 = ANY(idp_groups)",
      [group],
    );
    for (const u of rows) await syncGroupMemberships(tx, u.id, u.idp_groups);
  });
}

export const DEFAULT_SETTINGS: InstanceSettings = {
  organizationName: "",
  bookingFooter: "",
  requireTwoFactor: false,
  allowConnectedApps: true,
};

export async function loadSettings(q: Queryable): Promise<InstanceSettings> {
  const { rows } = await q.query<{ value: InstanceSettings }>(
    "SELECT value FROM instance_settings WHERE key = 'general'",
  );
  return { ...DEFAULT_SETTINGS, ...(rows[0]?.value ?? {}) };
}

export async function adminRoutes(
  app: TypedApp,
  { db, config, authentication }: AppDeps,
): Promise<void> {
  // ── Group mappings ──────────────────────────────────────────────────────

  app.get(
    "/api/admin/group-mappings",
    { schema: { response: { 200: T.Array(GroupMapping) } } },
    async (req) => {
      requireAdmin(req);
      const { rows } = await db.query(
        `SELECT ${mappingColumns} FROM group_mappings ORDER BY idp_group`,
      );
      return rows;
    },
  );

  app.post(
    "/api/admin/group-mappings",
    { schema: { body: GroupMappingInput, response: { 201: GroupMapping } } },
    async (req, reply) => {
      requireAdmin(req);
      const { idpGroup, teamId, role } = req.body;
      const { rows } = await db
        .query(
          `INSERT INTO group_mappings (idp_group, team_id, role) VALUES ($1, $2, $3) RETURNING ${mappingColumns}`,
          [idpGroup, teamId, role],
        )
        .catch((err) => {
          if (pgCode(err) === PG.uniqueViolation)
            throw conflict("mapping_exists", "This group is already mapped to the team");
          if (pgCode(err) === PG.foreignKeyViolation) throw notFound("Team");
          throw err;
        });
      await resyncGroup(db, idpGroup);
      await audit(
        db,
        req,
        "group_mapping.create",
        { type: "group_mapping", id: rows[0].id },
        req.body,
      );
      return reply.code(201).send(rows[0]);
    },
  );

  app.delete(
    "/api/admin/group-mappings/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      requireAdmin(req);
      const { rows } = await db.query<{ idp_group: string }>(
        "DELETE FROM group_mappings WHERE id = $1 RETURNING idp_group",
        [req.params.id],
      );
      if (!rows[0]) throw notFound("Group mapping");
      await resyncGroup(db, rows[0].idp_group);
      await audit(
        db,
        req,
        "group_mapping.delete",
        { type: "group_mapping", id: req.params.id },
        { idpGroup: rows[0].idp_group },
      );
      return reply.code(204).send();
    },
  );

  // ── Users ───────────────────────────────────────────────────────────────

  const userColumns = `id, name, email, username, ${imagePath("image_id")} AS image, is_admin AS "isAdmin", disabled_at IS NOT NULL AS disabled,
                       idp_groups AS "idpGroups", (auth_kind = 'sso' AND oidc_subject IS NULL) AS pending,
                       auth_kind AS "authMethod", (auth_kind = 'email' AND ${HAS_SECOND_FACTOR}) AS "twoFactor", created_at AS "createdAt"`;

  app.get(
    "/api/admin/users",
    {
      schema: {
        querystring: T.Object({ q: T.Optional(T.String({ maxLength: 100 })) }),
        response: { 200: T.Array(AdminUser) },
      },
    },
    async (req) => {
      requireAdmin(req);
      const q = req.query.q?.trim() || null;
      const { rows } = await db.query(
        `SELECT ${userColumns} FROM users u
          WHERE removed_at IS NULL AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%')
          ORDER BY disabled_at NULLS FIRST, name LIMIT 500`,
        [q],
      );
      return rows;
    },
  );

  app.patch(
    "/api/admin/users/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: AdminUserUpdate,
        response: { 200: AdminUser },
      },
    },
    async (req) => {
      const admin = requireAdmin(req);
      if (admin.viaApiKey && req.body.isAdmin !== undefined)
        throw forbidden("Change admin rights from the web app");
      if (req.params.id === admin.id && (req.body.disabled || req.body.isAdmin === false)) {
        throw badRequest(
          "self_lockout",
          "You cannot disable yourself or remove your own admin rights",
        );
      }
      return withTx(db, async (tx) => {
        await lockMemberAdministration(tx, admin.id);
        const target = await tx.query<{ auth_kind: string; oidc_subject: string | null }>(
          "SELECT auth_kind, oidc_subject FROM users WHERE id = $1 AND removed_at IS NULL",
          [req.params.id],
        );
        if (
          req.body.isAdmin !== undefined &&
          target.rows[0]?.oidc_subject &&
          ((await authentication.active(tx))?.settings.adminGroups.length ?? 0) > 0
        ) {
          throw conflict(
            "admin_from_idp",
            "Admin rights come from OIDC_ADMIN_GROUPS; change the user's groups in your identity provider",
          );
        }
        // Re-enabling a member takes a seat again.
        const { rows } = await withinMemberLimit(tx, config, () =>
          tx.query(
            `UPDATE users u SET is_admin = COALESCE($2, is_admin),
              disabled_at = CASE WHEN $3::boolean IS NULL THEN disabled_at WHEN $3 THEN COALESCE(disabled_at, now()) ELSE NULL END,
              updated_at = now()
        WHERE id = $1 AND removed_at IS NULL RETURNING ${userColumns}`,
            [req.params.id, req.body.isAdmin ?? null, req.body.disabled ?? null],
          ),
        );
        if (!rows[0]) throw notFound("User");
        // Disabling signs the user out everywhere.
        if (req.body.disabled)
          await tx.query("DELETE FROM sessions WHERE user_id = $1", [req.params.id]);
        await audit(tx, req, "user.update", { type: "user", id: req.params.id }, req.body);
        return rows[0];
      });
    },
  );

  app.delete(
    "/api/admin/users/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const admin = requireAdmin(req);
      if (admin.viaApiKey) throw forbidden("Remove members from the web app");
      if (req.params.id === admin.id)
        throw badRequest("self_lockout", "You cannot remove your own account");
      await withTx(db, async (tx) => {
        await lockMemberAdministration(tx, admin.id);
        await removeMember(tx, { ip: req.ip, user: admin }, req.params.id);
      });
      return reply.code(204).send();
    },
  );

  // ── Audit log ───────────────────────────────────────────────────────────

  app.get(
    "/api/admin/audit",
    {
      schema: {
        querystring: T.Object({
          before: T.Optional(T.String({ pattern: "^[0-9]+$" })),
          limit: T.Optional(T.Integer({ minimum: 1, maximum: 200 })),
        }),
        response: { 200: T.Array(AuditEntry) },
      },
    },
    async (req) => {
      requireAdmin(req);
      const { rows } = await db.query(
        `SELECT l.id::text, l.action, l.target_type AS "targetType", l.target_id AS "targetId", l.data, host(l.ip) AS ip,
                l.created_at AS "createdAt",
                CASE WHEN u.id IS NULL THEN NULL
                     ELSE ${userSummary("u")} END AS actor
           FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
          WHERE $1::bigint IS NULL OR l.id < $1::bigint
          ORDER BY l.id DESC LIMIT $2`,
        [req.query.before ?? null, req.query.limit ?? 100],
      );
      return rows;
    },
  );

  // ── Instance settings ───────────────────────────────────────────────────

  app.get(
    "/api/admin/settings",
    { schema: { response: { 200: InstanceSettings } } },
    async (req) => {
      requireAdmin(req);
      return loadSettings(db);
    },
  );

  app.put(
    "/api/admin/settings",
    { schema: { body: InstanceSettingsUpdate, response: { 200: InstanceSettings } } },
    async (req) => {
      const admin = requireAdmin(req);
      if (admin.viaApiKey && req.body.requireTwoFactor !== undefined)
        throw forbidden("Change the two-factor requirement from the web app");
      if (admin.viaApiKey && req.body.allowConnectedApps !== undefined)
        throw forbidden("Allow or block connected apps from the web app");
      const next = { ...(await loadSettings(db)), ...req.body };
      if (next.requireTwoFactor && admin.authMethod === "email") {
        const { rows } = await db.query<{ ok: boolean }>(
          `SELECT ${HAS_SECOND_FACTOR} AS ok FROM users u WHERE u.id = $1`,
          [admin.id],
        );
        if (!rows[0]?.ok)
          throw conflict(
            "two_factor_required",
            "Add a passkey or an authenticator app to your own account before requiring two-factor",
          );
      }
      await db.query(
        `INSERT INTO instance_settings (key, value) VALUES ('general', $1)
       ON CONFLICT ON CONSTRAINT instance_settings_pkey DO UPDATE SET value = instance_settings.value || EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(req.body)],
      );
      await audit(db, req, "settings.update", { type: "settings", id: "general" }, req.body);
      return loadSettings(db);
    },
  );
}
