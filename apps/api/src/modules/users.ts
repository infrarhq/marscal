import {
  ApiKey,
  ApiKeyCreated,
  ApiKeyInput,
  Me,
  UpdateMe,
  UserSummary,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import { DateTime } from "luxon";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import { RESERVED_USERNAMES } from "../auth/provision.js";
import {
  API_KEY_PREFIX,
  HAS_SECOND_FACTOR,
  newApiKey,
  TWO_FACTOR_REQUIRED,
} from "../auth/sessions.js";
import { withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { sha256 } from "../lib/crypto.js";
import { badRequest, conflict, forbidden, notFound, PG, pgCode } from "../lib/errors.js";
import { PICTURE_ROUTE, pictureRoutes, replaceImage } from "../lib/images.js";
import { imagePath } from "../lib/people.js";
import { loadSettings } from "./admin.js";

export async function userRoutes(
  app: TypedApp,
  { db, config, authentication }: AppDeps,
): Promise<void> {
  async function loadMe(userId: string) {
    const { rows } = await db.query(
      `SELECT (SELECT slug FROM organisation_profile WHERE id = true) AS "organisationSlug", (SELECT ${imagePath("logo_id")} FROM organisation_profile WHERE id = true) AS "organisationLogo", $2::text AS deployment, u.id, u.email, u.name, u.username, u.timezone, u.time_format AS "timeFormat", u.bio, ${imagePath("u.image_id")} AS image,
              u.setup_dismissed_at IS NOT NULL AS "setupDismissed", u.is_admin AS "isAdmin", u.idp_groups AS "idpGroups", u.destination_calendar_id AS "destinationCalendarId",
              COALESCE(json_agg(json_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'role', m.role)
                       ORDER BY t.name) FILTER (WHERE t.id IS NOT NULL), '[]') AS teams,
              u.auth_kind AS "authMethod", (u.oidc_subject IS NOT NULL AND u.oidc_issuer = $3) AS "ssoLinked",
              json_build_object(
                'totp', EXISTS (SELECT 1 FROM user_totp WHERE user_id = u.id AND confirmed_at IS NOT NULL),
                'passkeys', (SELECT count(*)::int FROM passkeys WHERE user_id = u.id),
                'recoveryCodesLeft', (SELECT count(*)::int FROM recovery_codes WHERE user_id = u.id AND used_at IS NULL),
                'enrollmentRequired', u.auth_kind = 'email' AND ${TWO_FACTOR_REQUIRED} AND NOT ${HAS_SECOND_FACTOR},
                'suggest', u.auth_kind = 'email' AND u.mfa_suggestion_dismissed_at IS NULL AND NOT ${HAS_SECOND_FACTOR}
                           AND EXISTS (SELECT 1 FROM booking_hosts bh WHERE bh.user_id = u.id)
              ) AS security
         FROM users u
         LEFT JOIN team_members m ON m.user_id = u.id
         LEFT JOIN teams t ON t.id = m.team_id
        WHERE u.id = $1
        GROUP BY u.id`,
      [
        userId,
        config.cloud ? "cloud" : "self_hosted",
        (await authentication.active())?.settings.issuer ?? null,
      ],
    );
    return { ...rows[0], organisationName: (await loadSettings(db)).organizationName };
  }

  app.get("/api/me", { schema: { response: { 200: Me } } }, async (req) =>
    loadMe(requireUser(req).id),
  );

  app.patch("/api/me", { schema: { body: UpdateMe, response: { 200: Me } } }, async (req) => {
    const user = requireUser(req);
    const { name, username, timezone, timeFormat, bio, setupDismissed } = req.body;
    if (username && RESERVED_USERNAMES.has(username))
      throw badRequest("username_reserved", "That username is reserved");
    if (timezone && !DateTime.local().setZone(timezone).isValid)
      throw badRequest("invalid_timezone", `Unknown time zone ${timezone}`);
    try {
      await db.query(
        `UPDATE users SET name = COALESCE($2, name), username = COALESCE($3, username), timezone = COALESCE($4, timezone),
                time_format = COALESCE($5, time_format), bio = COALESCE($6, bio), setup_dismissed_at = CASE WHEN $7::boolean IS NULL THEN setup_dismissed_at WHEN $7 THEN now() ELSE NULL END, updated_at = now()
          WHERE id = $1`,
        [
          user.id,
          name ?? null,
          username ?? null,
          timezone ?? null,
          timeFormat ?? null,
          bio ?? null,
          setupDismissed ?? null,
        ],
      );
    } catch (err) {
      if (pgCode(err) === PG.uniqueViolation)
        throw conflict("username_taken", "That username is taken");
      throw err;
    }
    return loadMe(user.id);
  });

  await pictureRoutes(app, (scope) => {
    scope.put(
      "/api/me/photo",
      { ...PICTURE_ROUTE, schema: { ...PICTURE_ROUTE.schema, response: { 200: Me } } },
      async (req) => {
        const user = requireUser(req);
        await withTx(db, (tx) => replaceImage(tx, { user: user.id }, req.body));
        return loadMe(user.id);
      },
    );
  });

  app.delete("/api/me/photo", { schema: { response: { 200: Me } } }, async (req) => {
    const user = requireUser(req);
    await withTx(db, (tx) => replaceImage(tx, { user: user.id }, null));
    return loadMe(user.id);
  });

  app.get(
    "/api/users",
    {
      schema: {
        querystring: T.Object({ q: T.Optional(T.String({ maxLength: 100 })) }),
        response: { 200: T.Array(UserSummary) },
      },
    },
    async (req) => {
      requireUser(req);
      const q = req.query.q?.trim();
      const { rows } = await db.query(
        `SELECT id, name, username, email, ${imagePath("image_id")} AS image FROM users
          WHERE disabled_at IS NULL
            AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%' OR username ILIKE '%' || $1 || '%')
          ORDER BY name LIMIT 50`,
        [q || null],
      );
      return rows;
    },
  );

  // ── API keys ────────────────────────────────────────────────────────────

  const keyColumns = `id, name, prefix, last_used_at AS "lastUsedAt", expires_at AS "expiresAt", created_at AS "createdAt"`;

  app.get("/api/api-keys", { schema: { response: { 200: T.Array(ApiKey) } } }, async (req) => {
    const user = requireUser(req);
    const { rows } = await db.query(
      `SELECT ${keyColumns} FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
      [user.id],
    );
    return rows;
  });

  app.post(
    "/api/api-keys",
    { schema: { body: ApiKeyInput, response: { 201: ApiKeyCreated } } },
    async (req, reply) => {
      const user = requireUser(req);
      // Keys cannot mint more keys: a leaked key must not be able to persist itself.
      if (user.viaApiKey) throw forbidden("Create API keys from the web app");
      const key = newApiKey();
      const { rows } = await db.query(
        `INSERT INTO api_keys (user_id, name, prefix, key_hash, expires_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(days => $5::int) END)
       RETURNING ${keyColumns}`,
        [
          user.id,
          req.body.name,
          key.slice(0, API_KEY_PREFIX.length + 6),
          sha256(key),
          req.body.expiresInDays ?? null,
        ],
      );
      await audit(db, req, "api_key.create", { type: "api_key", id: rows[0].id });
      return reply.code(201).send({ ...rows[0], key });
    },
  );

  app.delete(
    "/api/api-keys/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      const { rowCount } = await db.query("DELETE FROM api_keys WHERE id = $1 AND user_id = $2", [
        req.params.id,
        user.id,
      ]);
      if (!rowCount) throw notFound("API key");
      await audit(db, req, "api_key.delete", { type: "api_key", id: req.params.id });
      return reply.code(204).send();
    },
  );
}
