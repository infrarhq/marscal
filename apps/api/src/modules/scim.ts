import { timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import {
  createDefaultSchedule,
  freeUsername,
  syncGroupMemberships,
  usernameCandidate,
} from "../auth/provision.js";
import { requireCloudTeam, withinMemberLimit } from "../cloud.js";
import { type Db, type Queryable, withTx } from "../db/pool.js";
import { sha256 } from "../lib/crypto.js";
import { HttpError } from "../lib/errors.js";

/**
 * SCIM 2.0 (RFC 7643/7644) for provisioning from Authentik, Entra, Okta...
 * Users can exist before their first sign in and are disabled on deprovision;
 * SCIM groups feed the same group mappings as OIDC group claims.
 */
const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";

class ScimError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly scimType?: string,
  ) {
    super(message);
  }
}

interface ScimUserBody {
  userName?: string;
  externalId?: string;
  displayName?: string;
  name?: { formatted?: string; givenName?: string; familyName?: string };
  emails?: { value: string; primary?: boolean }[];
  active?: boolean;
}

interface PatchOp {
  op: string;
  path?: string;
  value?: unknown;
}

function displayName(b: ScimUserBody): string | undefined {
  return (
    b.displayName ||
    b.name?.formatted ||
    [b.name?.givenName, b.name?.familyName].filter(Boolean).join(" ") ||
    undefined
  );
}

function primaryEmail(b: ScimUserBody): string | undefined {
  return (
    (b.emails?.find((e) => e.primary) ?? b.emails?.[0])?.value ??
    (b.userName?.includes("@") ? b.userName : undefined)
  );
}

/** Parses the simple `attr eq "value"` filters identity providers send. */
function parseFilter(filter: string | undefined): { attr: string; value: string } | undefined {
  const m = filter?.match(/^\s*([\w.]+)\s+eq\s+"([^"]*)"\s*$/i);
  return m ? { attr: (m[1] as string).toLowerCase(), value: m[2] as string } : undefined;
}

export async function scimRoutes(app: TypedApp, { db, config }: AppDeps): Promise<void> {
  if (!config.scimToken && !config.cloud?.shared) return;
  const expected = config.scimToken ? Buffer.from(config.scimToken) : undefined;
  const base = `${config.publicUrl}/scim/v2`;

  app.addContentTypeParser("application/scim+json", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  const auth = async (req: FastifyRequest) => {
    const got = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!expected) {
      // The token selected the workspace, so only that organisation's token is visible here.
      const found = await db.query("SELECT 1 FROM scim_tokens WHERE token_hash = $1", [
        sha256(got),
      ]);
      if (!found.rowCount) throw new ScimError(401, "Invalid SCIM token");
      return requireCloudTeam(db, config);
    }
    const value = Buffer.from(got);
    if (value.length !== expected.length || !timingSafeEqual(value, expected))
      throw new ScimError(401, "Invalid SCIM token");
  };

  const send = (reply: FastifyReply, status: number, body: unknown) =>
    reply.code(status).type("application/scim+json").send(body);

  async function scim<T>(req: FastifyRequest, reply: FastifyReply, fn: () => Promise<[number, T]>) {
    try {
      await auth(req);
      const [status, body] = await fn();
      return status === 204 ? reply.code(204).send() : send(reply, status, body);
    } catch (err) {
      if (err instanceof ScimError)
        return send(reply, err.status, {
          schemas: [ERROR_SCHEMA],
          status: String(err.status),
          detail: err.message,
          scimType: err.scimType,
        });
      if (err instanceof HttpError && ["member_limit", "team_plan_required"].includes(err.code))
        return send(reply, 403, { schemas: [ERROR_SCHEMA], status: "403", detail: err.message });
      throw err;
    }
  }

  // ── Representations ─────────────────────────────────────────────────────

  const userRow = `id, username, name, email, scim_external_id, disabled_at, created_at, updated_at`;
  type UserRow = {
    id: string;
    username: string;
    name: string;
    email: string;
    scim_external_id: string | null;
    disabled_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };

  const toUser = (u: UserRow) => ({
    schemas: [USER_SCHEMA],
    id: u.id,
    externalId: u.scim_external_id ?? undefined,
    userName: u.username,
    displayName: u.name,
    name: { formatted: u.name },
    emails: [{ value: u.email, primary: true, type: "work" }],
    active: u.disabled_at === null,
    meta: {
      resourceType: "User",
      created: u.created_at,
      lastModified: u.updated_at,
      location: `${base}/Users/${u.id}`,
    },
  });

  async function loadUser(q: Queryable, id: string): Promise<UserRow> {
    const { rows } = await q.query<UserRow>(
      `SELECT ${userRow} FROM users WHERE id = $1 AND removed_at IS NULL`,
      [id],
    );
    if (!rows[0]) throw new ScimError(404, "User not found");
    return rows[0];
  }

  async function toGroup(
    q: Queryable,
    g: { id: string; display_name: string; external_id: string | null; created_at: Date },
  ) {
    const { rows } = await q.query<{ id: string; name: string }>(
      "SELECT u.id, u.name FROM scim_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = $1",
      [g.id],
    );
    return {
      schemas: [GROUP_SCHEMA],
      id: g.id,
      externalId: g.external_id ?? undefined,
      displayName: g.display_name,
      members: rows.map((r) => ({ value: r.id, display: r.name, $ref: `${base}/Users/${r.id}` })),
      meta: { resourceType: "Group", created: g.created_at, location: `${base}/Groups/${g.id}` },
    };
  }

  async function loadGroup(q: Queryable, id: string) {
    const { rows } = await q.query(
      "SELECT id, display_name, external_id, created_at FROM scim_groups WHERE id = $1",
      [id],
    );
    if (!rows[0]) throw new ScimError(404, "Group not found");
    return rows[0];
  }

  /** Users' group lists = their non-SCIM groups plus the SCIM groups they belong to. */
  async function resyncUsers(tx: Queryable, userIds: string[]) {
    const { rows: all } = await tx.query<{ display_name: string }>(
      "SELECT display_name FROM scim_groups",
    );
    const scimNames = new Set(all.map((g) => g.display_name));
    for (const userId of new Set(userIds)) {
      const { rows } = await tx.query<{ idp_groups: string[]; scim: string[] }>(
        `SELECT u.idp_groups, COALESCE((SELECT array_agg(g.display_name) FROM scim_group_members m JOIN scim_groups g ON g.id = m.group_id
                                         WHERE m.user_id = u.id), '{}') AS scim
           FROM users u WHERE u.id = $1`,
        [userId],
      );
      const r = rows[0];
      if (!r) continue;
      const groups = [...new Set([...r.idp_groups.filter((g) => !scimNames.has(g)), ...r.scim])];
      await tx.query("UPDATE users SET idp_groups = $2 WHERE id = $1", [userId, groups]);
      await syncGroupMemberships(tx, userId, groups);
    }
  }

  async function setMembers(
    tx: Queryable,
    groupId: string,
    userIds: string[],
    mode: "add" | "remove" | "replace",
  ) {
    const { rows: before } = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM scim_group_members WHERE group_id = $1",
      [groupId],
    );
    if (mode === "replace")
      await tx.query("DELETE FROM scim_group_members WHERE group_id = $1", [groupId]);
    for (const id of userIds) {
      if (mode === "remove")
        await tx.query("DELETE FROM scim_group_members WHERE group_id = $1 AND user_id = $2", [
          groupId,
          id,
        ]);
      else
        await tx.query(
          "INSERT INTO scim_group_members (group_id, user_id) SELECT $1, id FROM users WHERE id::text = $2 AND removed_at IS NULL ON CONFLICT DO NOTHING",
          [groupId, id],
        );
    }
    await resyncUsers(tx, [
      ...before.map((b) => b.user_id),
      ...userIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
    ]);
  }

  // ── Discovery ───────────────────────────────────────────────────────────

  app.get("/scim/v2/ServiceProviderConfig", (req, reply) =>
    scim(req, reply, async () => [
      200,
      {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 200 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
          { type: "oauthbearertoken", name: "Bearer token", description: "MARSCAL_SCIM_TOKEN" },
        ],
      },
    ]),
  );

  app.get("/scim/v2/ResourceTypes", (req, reply) =>
    scim(req, reply, async () => [
      200,
      {
        schemas: [LIST_SCHEMA],
        totalResults: 2,
        Resources: [
          { id: "User", name: "User", endpoint: "/Users", schema: USER_SCHEMA },
          { id: "Group", name: "Group", endpoint: "/Groups", schema: GROUP_SCHEMA },
        ],
      },
    ]),
  );

  // ── Users ───────────────────────────────────────────────────────────────

  app.get<{ Querystring: { filter?: string; startIndex?: string; count?: string } }>(
    "/scim/v2/Users",
    (req, reply) =>
      scim(req, reply, async () => {
        const f = parseFilter(req.query.filter);
        const start = Math.max(Number(req.query.startIndex ?? 1), 1);
        const count = Math.min(Math.max(Number(req.query.count ?? 100), 0), 200);
        const where =
          f?.attr === "username"
            ? "username = $3 OR email = $3"
            : f?.attr === "externalid"
              ? "scim_external_id = $3"
              : f?.attr?.startsWith("emails")
                ? "email = $3"
                : "$3::text IS NULL";
        const params = [count, start - 1, f?.value ?? null];
        const { rows } = await db.query<UserRow>(
          `SELECT ${userRow} FROM users WHERE removed_at IS NULL AND (${where}) ORDER BY created_at LIMIT $1 OFFSET $2`,
          params,
        );
        const total = await db.query(
          `SELECT count(*)::int AS n FROM users WHERE removed_at IS NULL AND (${where.replaceAll("$3", "$1")})`,
          [f?.value ?? null],
        );
        return [
          200,
          {
            schemas: [LIST_SCHEMA],
            totalResults: total.rows[0]?.n ?? rows.length,
            startIndex: start,
            itemsPerPage: rows.length,
            Resources: rows.map(toUser),
          },
        ];
      }),
  );

  app.get<{ Params: { id: string } }>("/scim/v2/Users/:id", (req, reply) =>
    scim(req, reply, async () => [200, toUser(await loadUser(db, req.params.id))]),
  );

  app.post<{ Body: ScimUserBody }>("/scim/v2/Users", (req, reply) =>
    scim(req, reply, async () => {
      const email = primaryEmail(req.body);
      if (!email) throw new ScimError(400, "A primary email is required", "invalidValue");
      const id = await withTx(db, (tx) =>
        withinMemberLimit(tx, config, async () => {
          const existing = await tx.query<{
            id: string;
            scim_external_id: string | null;
            removed_at: Date | null;
          }>("SELECT id, scim_external_id, removed_at FROM users WHERE email = $1", [email]);
          if (existing.rows[0]?.removed_at)
            throw new ScimError(
              409,
              "This user was removed by an administrator. A new invitation is required",
              "uniqueness",
            );
          if (existing.rows[0]) {
            if (
              existing.rows[0].scim_external_id &&
              existing.rows[0].scim_external_id !== req.body.externalId
            ) {
              throw new ScimError(409, "A user with this email exists", "uniqueness");
            }
            // Adopt a user who already signed in through OIDC.
            await tx.query(
              "UPDATE users SET scim_external_id = $2, updated_at = now() WHERE id = $1",
              [existing.rows[0].id, req.body.externalId ?? null],
            );
            return existing.rows[0].id;
          }
          const username = await freeUsername(
            tx,
            usernameCandidate({ preferredUsername: req.body.userName?.split("@")[0], email }),
            config.cloud?.shared,
          );
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO users (email, name, username, timezone, scim_external_id, disabled_at)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN NULL ELSE now() END) RETURNING id`,
            [
              email,
              displayName(req.body) ?? email,
              username,
              config.defaultTimezone,
              req.body.externalId ?? null,
              req.body.active !== false,
            ],
          );
          const userId = rows[0]?.id as string;
          await createDefaultSchedule(tx, userId, config.defaultTimezone);
          return userId;
        }),
      );
      return [201, toUser(await loadUser(db, id))];
    }),
  );

  async function applyUser(dbq: Db, id: string, b: ScimUserBody) {
    await loadUser(dbq, id);
    const email = primaryEmail(b);
    // Activating a person or changing their email may take a member seat.
    await withTx(dbq, (tx) =>
      withinMemberLimit(tx, config, () =>
        tx.query(
          `UPDATE users SET name = COALESCE($2, name), email = COALESCE($3, email), scim_external_id = COALESCE($4, scim_external_id),
              disabled_at = CASE WHEN $5::boolean IS NULL THEN disabled_at WHEN $5 THEN NULL ELSE COALESCE(disabled_at, now()) END,
              updated_at = now()
        WHERE id = $1 AND removed_at IS NULL`,
          [id, displayName(b) ?? null, email ?? null, b.externalId ?? null, b.active ?? null],
        ),
      ),
    );
    if (b.active === false) await dbq.query("DELETE FROM sessions WHERE user_id = $1", [id]);
  }

  app.put<{ Params: { id: string }; Body: ScimUserBody }>("/scim/v2/Users/:id", (req, reply) =>
    scim(req, reply, async () => {
      await applyUser(db, req.params.id, req.body);
      return [200, toUser(await loadUser(db, req.params.id))];
    }),
  );

  app.patch<{ Params: { id: string }; Body: { schemas?: string[]; Operations?: PatchOp[] } }>(
    "/scim/v2/Users/:id",
    (req, reply) =>
      scim(req, reply, async () => {
        const patch: ScimUserBody = {};
        for (const op of req.body.Operations ?? []) {
          if (op.op.toLowerCase() === "remove") continue;
          const value = op.value as Record<string, unknown> | string | boolean;
          const path = op.path?.toLowerCase();
          if (!path && typeof value === "object") Object.assign(patch, value);
          else if (path === "active")
            patch.active = value === true || value === "true" || value === "True";
          else if (path === "displayname" || path === "name.formatted")
            patch.displayName = String(value);
          else if (path?.startsWith("emails"))
            patch.emails = [
              {
                value: String(Array.isArray(value) ? (value[0] as { value: string }).value : value),
                primary: true,
              },
            ];
          else if (path === "externalid") patch.externalId = String(value);
        }
        await applyUser(db, req.params.id, patch);
        return [200, toUser(await loadUser(db, req.params.id))];
      }),
  );

  app.delete<{ Params: { id: string } }>("/scim/v2/Users/:id", (req, reply) =>
    scim(req, reply, async () => {
      // Deprovisioning disables rather than deletes, so bookings keep their history.
      await applyUser(db, req.params.id, { active: false });
      return [204, null];
    }),
  );

  // ── Groups ──────────────────────────────────────────────────────────────

  app.get<{ Querystring: { filter?: string; startIndex?: string; count?: string } }>(
    "/scim/v2/Groups",
    (req, reply) =>
      scim(req, reply, async () => {
        const f = parseFilter(req.query.filter);
        const where =
          f?.attr === "displayname"
            ? "display_name = $1"
            : f?.attr === "externalid"
              ? "external_id = $1"
              : "$1::text IS NULL";
        const { rows } = await db.query(
          `SELECT id, display_name, external_id, created_at FROM scim_groups WHERE ${where} ORDER BY display_name LIMIT 200`,
          [f?.value ?? null],
        );
        const resources = await Promise.all(rows.map((g) => toGroup(db, g)));
        return [
          200,
          {
            schemas: [LIST_SCHEMA],
            totalResults: resources.length,
            startIndex: 1,
            itemsPerPage: resources.length,
            Resources: resources,
          },
        ];
      }),
  );

  app.get<{ Params: { id: string } }>("/scim/v2/Groups/:id", (req, reply) =>
    scim(req, reply, async () => [200, await toGroup(db, await loadGroup(db, req.params.id))]),
  );

  app.post<{ Body: { displayName?: string; externalId?: string; members?: { value: string }[] } }>(
    "/scim/v2/Groups",
    (req, reply) =>
      scim(req, reply, async () => {
        if (!req.body.displayName)
          throw new ScimError(400, "displayName is required", "invalidValue");
        const id = await withTx(db, async (tx) => {
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO scim_groups (display_name, external_id) VALUES ($1, $2)
           ON CONFLICT ON CONSTRAINT scim_groups_display_name_key DO UPDATE SET external_id = COALESCE(EXCLUDED.external_id, scim_groups.external_id) RETURNING id`,
            [req.body.displayName, req.body.externalId ?? null],
          );
          const groupId = rows[0]?.id as string;
          await setMembers(
            tx,
            groupId,
            (req.body.members ?? []).map((m) => m.value),
            "replace",
          );
          return groupId;
        });
        return [201, await toGroup(db, await loadGroup(db, id))];
      }),
  );

  app.put<{
    Params: { id: string };
    Body: { displayName?: string; members?: { value: string }[] };
  }>("/scim/v2/Groups/:id", (req, reply) =>
    scim(req, reply, async () => {
      await withTx(db, async (tx) => {
        await loadGroup(tx, req.params.id);
        if (req.body.displayName)
          await tx.query("UPDATE scim_groups SET display_name = $2 WHERE id = $1", [
            req.params.id,
            req.body.displayName,
          ]);
        await setMembers(
          tx,
          req.params.id,
          (req.body.members ?? []).map((m) => m.value),
          "replace",
        );
      });
      return [200, await toGroup(db, await loadGroup(db, req.params.id))];
    }),
  );

  app.patch<{ Params: { id: string }; Body: { Operations?: PatchOp[] } }>(
    "/scim/v2/Groups/:id",
    (req, reply) =>
      scim(req, reply, async () => {
        await withTx(db, async (tx) => {
          await loadGroup(tx, req.params.id);
          for (const op of req.body.Operations ?? []) {
            const kind = op.op.toLowerCase() as "add" | "remove" | "replace";
            const path = op.path ?? "";
            // `members[value eq "<id>"]` targets one member in a remove.
            const filtered = path.match(/^members\[value eq "([^"]+)"\]$/i);
            if (filtered) {
              await setMembers(tx, req.params.id, [filtered[1] as string], "remove");
            } else if (
              path.toLowerCase() === "members" ||
              (!path && Array.isArray((op.value as { members?: unknown })?.members))
            ) {
              const list = (
                Array.isArray(op.value)
                  ? op.value
                  : ((op.value as { members?: unknown[] })?.members ?? [])
              ) as { value: string }[];
              await setMembers(
                tx,
                req.params.id,
                list.map((m) => m.value),
                kind,
              );
            } else if (
              path.toLowerCase() === "displayname" ||
              (!path && typeof op.value === "object" && op.value && "displayName" in op.value)
            ) {
              const name =
                typeof op.value === "string"
                  ? op.value
                  : String((op.value as { displayName: string }).displayName);
              await tx.query("UPDATE scim_groups SET display_name = $2 WHERE id = $1", [
                req.params.id,
                name,
              ]);
            }
          }
        });
        return [200, await toGroup(db, await loadGroup(db, req.params.id))];
      }),
  );

  app.delete<{ Params: { id: string } }>("/scim/v2/Groups/:id", (req, reply) =>
    scim(req, reply, async () => {
      await withTx(db, async (tx) => {
        const { rows } = await tx.query<{ user_id: string }>(
          "SELECT user_id FROM scim_group_members WHERE group_id = $1",
          [req.params.id],
        );
        const g = await loadGroup(tx, req.params.id);
        await tx.query("DELETE FROM scim_groups WHERE id = $1", [req.params.id]);
        // The group name no longer counts as a SCIM group: strip it explicitly.
        await tx.query(
          "UPDATE users SET idp_groups = array_remove(idp_groups, $1) WHERE id = ANY($2::uuid[])",
          [g.display_name, rows.map((r) => r.user_id)],
        );
        await resyncUsers(
          tx,
          rows.map((r) => r.user_id),
        );
      });
      return [204, null];
    }),
  );
}
