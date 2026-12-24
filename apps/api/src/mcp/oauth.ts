import formbody from "@fastify/formbody";
import {
  APP_SCOPES,
  type AppScope,
  AuthorizationDecision,
  AuthorizationQuery,
  type AuthorizationQuery as AuthorizationQueryT,
  AuthorizationRequest,
  AuthorizationResult,
  ConnectedApp,
  ConnectedApps,
  ConnectedAppUpdate,
  Uuid,
} from "@marscal/contracts";
import { Type as T } from "@sinclair/typebox";
import type { FastifyRequest } from "fastify";
import type { AppDeps, TypedApp } from "../app.js";
import { requireUser } from "../auth/guard.js";
import type { SessionUser } from "../auth/sessions.js";
import type { Config } from "../config.js";
import { type Queryable, type Tx, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { hashesEqual, newToken, sha256 } from "../lib/crypto.js";
import { badRequest, forbidden, HttpError, notFound } from "../lib/errors.js";
import { loadSettings } from "../modules/admin.js";
import { type AppClient, AppClients, clientHost, isLoopback, redirectAllowed } from "./clients.js";

/**
 * Marscal as an OAuth 2.1 authorization server for its own MCP endpoint. Apps identify
 * themselves with a metadata document (no registration), use PKCE and hold no secret.
 */

export const AUTHORIZE_PATH = "/oauth/authorize";
const CODE_SECONDS = 120;
const ACCESS_SECONDS = 3600;
const REFRESH_SECONDS = 30 * 86_400;
/** Two requests can refresh at once, or an answer can get lost: the old token works a bit more. */
const REFRESH_GRACE_SECONDS = 60;

const PREFIX = { code: "mccode_", access: "mcat_", refresh: "mcrt_" } as const;
type TokenKind = keyof typeof PREFIX;

export const mcpUrl = (config: Pick<Config, "publicUrl">) => `${config.publicUrl}/mcp`;
export const resourceMetadataUrl = (config: Pick<Config, "publicUrl">) =>
  `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`;

/** Reported to the app at its own address, unlike an HttpError, which the person sees. */
class RequestRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const isOurs = (config: Config, resource: string | undefined) =>
  resource === undefined || resource.replace(/\/$/, "") === mcpUrl(config);

function answerUrl(config: Config, request: AuthorizationQueryT, answer: Record<string, string>) {
  const url = new URL(request.redirect_uri ?? "");
  for (const [key, value] of Object.entries(answer)) url.searchParams.set(key, value);
  if (request.state !== undefined) url.searchParams.set("state", request.state);
  // RFC 9207: the app can tell which server answered.
  url.searchParams.set("iss", config.publicUrl);
  return url.href;
}

/** Unknown scopes are ignored. An app that names none gets the choice of all. */
function requestedScopes(scope: string | undefined): AppScope[] {
  const asked = new Set((scope ?? "").split(/\s+/).filter(Boolean));
  const known = APP_SCOPES.filter((s) => asked.has(s));
  // Changing bookings without seeing them makes no sense.
  return known.length
    ? APP_SCOPES.filter((s) => s === "marscal:read" || asked.has(s))
    : [...APP_SCOPES];
}

/** What a person allows with the switches of the web app. */
const allowedScopes = ({ write, manage }: ConnectedAppUpdate): AppScope[] => [
  "marscal:read",
  ...(write ? (["marscal:write"] as const) : []),
  ...(manage ? (["marscal:manage"] as const) : []),
];

function checkRequest(config: Config, request: AuthorizationQueryT): AppScope[] {
  if (request.response_type !== "code")
    throw new RequestRefused("unsupported_response_type", "Use response_type=code");
  if (
    request.code_challenge_method !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(request.code_challenge ?? "")
  )
    throw new RequestRefused("invalid_request", "PKCE with S256 is required");
  if (!isOurs(config, request.resource))
    throw new RequestRefused("invalid_target", `The resource is ${mcpUrl(config)}`);
  return requestedScopes(request.scope);
}

async function issue(
  tx: Tx,
  grantId: string,
  kind: TokenKind,
  seconds: number,
  code?: { redirectUri: string; challenge: string },
): Promise<string> {
  const token = PREFIX[kind] + newToken();
  await tx.query(
    `INSERT INTO oauth_tokens (grant_id, kind, token_hash, expires_at, redirect_uri, code_challenge)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4), $5, $6)`,
    [grantId, kind, sha256(token), seconds, code?.redirectUri ?? null, code?.challenge ?? null],
  );
  return token;
}

async function issuePair(tx: Tx, grantId: string, scopes: string[]) {
  return {
    access_token: await issue(tx, grantId, "access", ACCESS_SECONDS),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: await issue(tx, grantId, "refresh", REFRESH_SECONDS),
    scope: scopes.join(" "),
  };
}

const invalidGrant = () =>
  badRequest("invalid_grant", "The code or token is not valid any more. Connect the app again");

const TokenRequest = T.Object({
  grant_type: T.String(),
  client_id: T.Optional(T.String()),
  code: T.Optional(T.String()),
  redirect_uri: T.Optional(T.String()),
  code_verifier: T.Optional(T.String()),
  refresh_token: T.Optional(T.String()),
  resource: T.Optional(T.String()),
});

/** The secret in an OAuth body that selects the workspace on the shared service. */
export function oauthSecret(body: unknown): string | undefined {
  const b = (body ?? {}) as Record<string, unknown>;
  const secret = b.code ?? b.refresh_token ?? b.token;
  return typeof secret === "string" ? secret : undefined;
}

interface TokenRow {
  id: string;
  grant_id: string;
  client_id: string;
  scopes: string[];
  redirect_uri: string | null;
  code_challenge: string | null;
  used_at: Date | null;
  recently_used: boolean;
}

/** Finds a live token and locks its grant, so parallel requests take turns. */
async function lockToken(tx: Tx, kind: TokenKind, token: string, clientId: string | undefined) {
  const locked = await tx.query<{ id: string }>(
    `SELECT g.id FROM oauth_grants g JOIN oauth_tokens t ON t.grant_id = g.id
      WHERE t.token_hash = $1 AND t.kind = $2 FOR UPDATE OF g`,
    [sha256(token), kind],
  );
  if (!locked.rowCount) return undefined;
  const { rows } = await tx.query<TokenRow>(
    `SELECT t.id, t.grant_id, g.client_id, g.scopes, t.redirect_uri, t.code_challenge, t.used_at,
            COALESCE(t.used_at > now() - make_interval(secs => $3), false) AS recently_used
       FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id
      WHERE t.token_hash = $1 AND t.kind = $2 AND t.expires_at > now() AND u.disabled_at IS NULL`,
    [sha256(token), kind, REFRESH_GRACE_SECONDS],
  );
  const row = rows[0];
  return row && row.client_id === clientId ? row : undefined;
}

export interface OAuthDeps extends Pick<AppDeps, "config" | "db"> {
  clients?: AppClients;
}

export async function oauthRoutes(app: TypedApp, deps: OAuthDeps): Promise<void> {
  const { config, db } = deps;
  const clients = deps.clients ?? new AppClients();

  // ── Discovery ───────────────────────────────────────────────────────────

  const hidden = { schema: { hide: true } };
  const protectedResource = {
    resource: mcpUrl(config),
    resource_name: config.instanceName,
    authorization_servers: [config.publicUrl],
    scopes_supported: APP_SCOPES,
    bearer_methods_supported: ["header"],
  };
  for (const path of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ])
    app.get(path, hidden, async () => protectedResource);
  app.get("/.well-known/oauth-authorization-server", hidden, async () => ({
    issuer: config.publicUrl,
    authorization_endpoint: `${config.publicUrl}${AUTHORIZE_PATH}`,
    token_endpoint: `${config.publicUrl}/oauth/token`,
    revocation_endpoint: `${config.publicUrl}/oauth/revoke`,
    scopes_supported: APP_SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }));

  // ── Consent, called by the web app at /oauth/authorize ──────────────────

  /** Consent belongs to a person at the screen, never to an API key. */
  async function consenting(req: FastifyRequest): Promise<SessionUser> {
    const user = requireUser(req);
    if (user.viaApiKey) throw forbidden("Connect apps from the web app");
    if (!(await loadSettings(db)).allowConnectedApps)
      throw new HttpError(
        403,
        "connected_apps_off",
        "An administrator has turned connected apps off",
      );
    return user;
  }

  /** Until app and return address are proven to belong together nothing is sent to it. */
  async function identify(request: AuthorizationQueryT): Promise<AppClient> {
    const client = await clients.load(request.client_id ?? "");
    if (!redirectAllowed(client.redirectUris, request.redirect_uri ?? ""))
      throw badRequest(
        "unknown_redirect",
        `${client.host} does not list the address this request would return to`,
      );
    return client;
  }

  app.get(
    "/api/oauth/authorization",
    {
      schema: { querystring: AuthorizationQuery, response: { 200: AuthorizationRequest } },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (req) => {
      await consenting(req);
      const client = await identify(req.query);
      try {
        const scopes = checkRequest(config, req.query);
        const uri = req.query.redirect_uri ?? "";
        return {
          status: "consent" as const,
          name: client.name,
          host: client.host,
          returnHost: isLoopback(uri) ? null : new URL(uri).host,
          scopes,
        };
      } catch (err) {
        if (!(err instanceof RequestRefused)) throw err;
        const answer = { error: err.code, error_description: err.message };
        return { status: "redirect" as const, url: answerUrl(config, req.query, answer) };
      }
    },
  );

  app.post(
    "/api/oauth/authorization",
    {
      schema: { body: AuthorizationDecision, response: { 200: AuthorizationResult } },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (req) => {
      const user = await consenting(req);
      const { request, approve, write, manage = false } = req.body;
      const client = await identify(request);
      try {
        const asked = checkRequest(config, request);
        if (!approve) throw new RequestRefused("access_denied", "The person did not allow it");
        const allowed = allowedScopes({ write, manage });
        const scopes = asked.filter((s) => allowed.includes(s));
        const { id, code } = await withTx(db, async (tx) => {
          const { rows } = await tx.query<{ id: string }>(
            "INSERT INTO oauth_grants (user_id, client_id, client_name, scopes) VALUES ($1, $2, $3, $4) RETURNING id",
            [user.id, client.id, client.name, scopes],
          );
          const id = rows[0]?.id ?? "";
          await audit(
            tx,
            req,
            "connected_app.create",
            { type: "connected_app", id },
            { name: client.name, host: client.host, scopes },
          );
          const code = await issue(tx, id, "code", CODE_SECONDS, {
            redirectUri: request.redirect_uri ?? "",
            challenge: request.code_challenge ?? "",
          });
          return { id, code };
        });
        return { id, url: answerUrl(config, request, { code }) };
      } catch (err) {
        if (!(err instanceof RequestRefused)) throw err;
        const answer = { error: err.code, error_description: err.message };
        return { id: null, url: answerUrl(config, request, answer) };
      }
    },
  );

  // ── Tokens, called by the app itself ────────────────────────────────────

  await app.register(async (scope) => {
    // Form bodies are accepted here only: these endpoints use no cookies.
    await scope.register(formbody);
    scope.addHook("onSend", async (_req, reply) => {
      reply.header("cache-control", "no-store");
    });
    scope.setErrorHandler((err, req, reply) => {
      const e = err as {
        statusCode?: number;
        code?: string;
        message: string;
        validation?: unknown;
      };
      const status = e.validation ? 400 : (e.statusCode ?? 500);
      if (status >= 500) req.log.error({ err }, "oauth request failed");
      return reply
        .code(status)
        .send(
          err instanceof HttpError
            ? { error: err.code, error_description: err.message }
            : status === 429
              ? { error: "temporarily_unavailable", error_description: "Too many requests" }
              : status >= 500
                ? { error: "server_error", error_description: "Something went wrong" }
                : { error: "invalid_request", error_description: e.message },
        );
    });
    // Apps in the cloud call from few addresses for all their users, so the limit is generous.
    const limit = { rateLimit: { max: 600, timeWindow: "1 minute" } };

    scope.post(
      "/oauth/token",
      { schema: { hide: true, body: TokenRequest }, config: limit },
      async (req) => {
        const body = req.body as typeof TokenRequest.static;
        if (!isOurs(config, body.resource))
          throw badRequest("invalid_target", `The resource is ${mcpUrl(config)}`);
        const kind =
          body.grant_type === "authorization_code"
            ? "code"
            : body.grant_type === "refresh_token"
              ? "refresh"
              : undefined;
        if (!kind)
          throw badRequest("unsupported_grant_type", "Use authorization_code or refresh_token");
        const secret = kind === "code" ? body.code : body.refresh_token;
        if (!secret || !body.client_id)
          throw badRequest("invalid_request", "client_id and the code or token are required");

        const tokens = await withTx(db, async (tx) => {
          const row = await lockToken(tx, kind, secret, body.client_id);
          if (!row) return null;
          if (kind === "code") {
            const proof = sha256(body.code_verifier ?? "");
            if (
              // OAuth 2.1 dropped it from this request: PKCE already ties the code to the app.
              (body.redirect_uri !== undefined && row.redirect_uri !== body.redirect_uri) ||
              !hashesEqual(proof, Buffer.from(row.code_challenge ?? "", "base64url"))
            )
              return null;
          }
          // Used before: somebody has a copy, so the whole connection ends.
          if (row.used_at && (kind === "code" || !row.recently_used)) {
            await tx.query("DELETE FROM oauth_grants WHERE id = $1", [row.grant_id]);
            return null;
          }
          await tx.query(
            "UPDATE oauth_tokens SET used_at = COALESCE(used_at, now()) WHERE id = $1",
            [row.id],
          );
          return issuePair(tx, row.grant_id, row.scopes);
        });
        if (!tokens) throw invalidGrant();
        return tokens;
      },
    );

    scope.post(
      "/oauth/revoke",
      { schema: { hide: true, body: T.Object({ token: T.String() }) }, config: limit },
      async (req, reply) => {
        const { token } = req.body as { token: string };
        await db.query(
          "DELETE FROM oauth_grants WHERE id = (SELECT grant_id FROM oauth_tokens WHERE token_hash = $1)",
          [sha256(token)],
        );
        return reply.code(200).send();
      },
    );
  });

  // ── Settings → Connected apps ───────────────────────────────────────────

  async function list(user: SessionUser): Promise<ConnectedApp[]> {
    const { rows } = await db.query<Omit<ConnectedApp, "host"> & { clientId: string }>(
      `SELECT g.id, g.client_name AS name, g.client_id AS "clientId", g.scopes,
              g.last_used_at AS "lastUsedAt", g.created_at AS "createdAt"
         FROM oauth_grants g
        WHERE g.user_id = $1 AND EXISTS (
              SELECT 1 FROM oauth_tokens t WHERE t.grant_id = g.id AND t.kind <> 'code'
                 AND t.used_at IS NULL AND t.expires_at > now())
        ORDER BY g.created_at DESC`,
      [user.id],
    );
    return rows.map(({ clientId, ...row }) => ({ ...row, host: clientHost(clientId) }));
  }

  app.get("/api/connected-apps", { schema: { response: { 200: ConnectedApps } } }, async (req) => ({
    serverUrl: mcpUrl(config),
    allowed: (await loadSettings(db)).allowConnectedApps,
    apps: await list(requireUser(req)),
  }));

  // The scopes are read at every call, so a change counts for the tokens the app already has.
  app.patch(
    "/api/connected-apps/:id",
    {
      schema: {
        params: T.Object({ id: Uuid }),
        body: ConnectedAppUpdate,
        response: { 200: ConnectedApp },
      },
    },
    async (req) => {
      const user = await consenting(req);
      const known = (await list(user)).find((one) => one.id === req.params.id);
      if (!known) throw notFound("Connected app");
      const scopes = allowedScopes(req.body);
      await withTx(db, async (tx) => {
        await tx.query("UPDATE oauth_grants SET scopes = $3 WHERE id = $1 AND user_id = $2", [
          known.id,
          user.id,
          scopes,
        ]);
        await audit(
          tx,
          req,
          "connected_app.update",
          { type: "connected_app", id: known.id },
          { name: known.name, scopes },
        );
      });
      return { ...known, scopes };
    },
  );

  app.delete(
    "/api/connected-apps/:id",
    { schema: { params: T.Object({ id: Uuid }) } },
    async (req, reply) => {
      const user = requireUser(req);
      const { rows } = await db.query<{ client_name: string }>(
        "DELETE FROM oauth_grants WHERE id = $1 AND user_id = $2 RETURNING client_name",
        [req.params.id, user.id],
      );
      if (!rows[0]) throw notFound("Connected app");
      await audit(
        db,
        req,
        "connected_app.delete",
        { type: "connected_app", id: req.params.id },
        { name: rows[0].client_name },
      );
      return reply.code(204).send();
    },
  );
}

/** Without the shared service's own cleanup: expired tokens, and connections left with none. */
export async function pruneConnectedApps(db: Queryable): Promise<void> {
  await db.query("DELETE FROM oauth_tokens WHERE expires_at <= now()");
  await db.query(
    "DELETE FROM oauth_grants g WHERE NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.grant_id = g.id)",
  );
}
