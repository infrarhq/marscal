import type { FastifyRequest } from "fastify";
import type { TypedApp } from "./app.js";
import type { PendingLogin } from "./auth/oidc.js";
import { LOGIN_COOKIE, SESSION_COOKIE } from "./auth/routes.js";
import { API_KEY_PREFIX } from "./auth/sessions.js";
import type { Config } from "./config.js";
import type { SharedDatabase } from "./db/shared.js";
import { keyedHash, sha256 } from "./lib/crypto.js";
import { notFound } from "./lib/errors.js";
import { oauthSecret } from "./mcp/oauth.js";
import { MCP_PATH } from "./mcp/server.js";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hash = (value: string) => sha256(value).toString("hex");

/** The organisation or person whose name starts a public link, embedded or not. */
export async function resolvePath(db: SharedDatabase, path: string) {
  const parts = path.split("?")[0]?.split("/").filter(Boolean) ?? [];
  if (parts[0] === "embed") parts.shift();
  const [first, second] = parts;
  if (!first) return null;
  if (first === "booking") return second ? db.resolve("booking", second) : null;
  return db.resolve("name", first);
}

/**
 * Where an address signs in: the workspace of its proven account, or else one of
 * its own. Before proof that workspace holds only expiring login challenges. An
 * address whose first workspace still exists without it starts another one.
 */
async function emailWorkspace(db: SharedDatabase, config: Config, email: string) {
  const known = await db.resolve("email", email);
  if (known) return known;
  for (let i = 0; i < 20; i++) {
    const id = keyedHash(config.encryptionKey, "workspace", `${i}:${email}`)
      .subarray(0, 16)
      .toString("hex");
    if (!(await db.resolve("workspace", id))) return id;
  }
  return null;
}

/** Only validated public resource identifiers select guest context. A visitor's
 * own session must never determine the owner of the page they are booking. */
async function resolve(req: FastifyRequest, db: SharedDatabase, config: Config) {
  const route = req.routeOptions.url ?? "";
  const params = req.params as { username?: string; uid?: string; id?: string };
  const query = (req.query ?? {}) as { organisation?: unknown; path?: unknown };
  const organisation = typeof query.organisation === "string" ? query.organisation : "";

  // Stripe names the organisation in a signed body, which its own handler verifies first.
  if (route === "/api/cloud/stripe/webhook") return null;
  if (route === "/api/auth/email/start" || route === "/api/auth/email/verify") {
    const body = req.body as { email: string; invitation?: string };
    // Opening the invitation is the choice to join. Being invited alone never
    // sends anyone into another organisation's workspace.
    if (body.invitation) return db.resolve("invitation", body.invitation);
    return emailWorkspace(db, config, body.email.trim().toLowerCase());
  }
  if (route.startsWith("/api/auth/mfa/")) {
    const token = req.cookies.marscal_mfa;
    return token ? db.resolve("mfa", hash(token)) : null;
  }
  if (route === "/api/auth/config") {
    if (organisation) return db.resolve("organisation", organisation);
    return typeof query.path === "string" ? resolvePath(db, query.path) : null;
  }
  if (route === "/api/auth/login")
    return organisation ? db.resolve("organisation", organisation) : null;
  if (route === "/api/auth/callback") {
    // Signed when the sign in started. Account linking and tests carry none and
    // continue in the workspace of the signed-in session below.
    const raw = req.cookies[LOGIN_COOKIE];
    const cookie = raw ? req.unsignCookie(raw) : undefined;
    if (cookie?.valid && cookie.value) {
      const { workspace } = JSON.parse(cookie.value) as PendingLogin;
      if (workspace) return workspace;
    }
  }
  if (route.startsWith("/api/public/")) {
    if (params.username) return db.resolve("username", params.username);
    if (params.uid) return db.resolve("booking", params.uid);
    if (route === "/api/public/images/:id" && params.id) return db.resolve("image", params.id);
    if (route === "/api/public/slots" || route === "/api/public/bookings") {
      const data = (route.endsWith("slots") ? req.query : req.body) as { eventTypeId: string };
      return UUID.test(data.eventTypeId) ? db.resolve("event", data.eventTypeId) : null;
    }
    // Team and form names repeat between organisations, so the address is required.
    return organisation ? db.resolve("organisation", organisation) : null;
  }
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (route.startsWith("/scim/")) return bearer ? db.resolve("scim", hash(bearer)) : null;
  if (route === MCP_PATH) return bearer ? db.resolve("app", hash(bearer)) : null;
  if (route === "/oauth/token" || route === "/oauth/revoke") {
    const secret = oauthSecret(req.body);
    return secret ? db.resolve("app", hash(secret)) : null;
  }
  if (!route.startsWith("/api/")) return null;
  if (bearer?.startsWith(API_KEY_PREFIX)) return db.resolve("api_key", hash(bearer));
  const session = req.cookies[SESSION_COOKIE];
  return session ? db.resolve("session", hash(session)) : null;
}

export function scopeRequests(app: TypedApp, db: SharedDatabase, config: Config) {
  // preHandler runs after schema validation and before authentication queries.
  app.addHook("preHandler", (req, _reply, done) => {
    void resolve(req, db, config).then((id) => {
      if (!id && req.routeOptions.url?.startsWith("/api/public/")) return done(notFound("Page"));
      // Empty scope allows anonymous configuration reads and sees no tenant rows.
      db.run(id ?? "", done);
    }, done);
  });
}
