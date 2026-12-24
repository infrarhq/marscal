import { randomBytes } from "node:crypto";
import { APP_SCOPES, type AuthorizationQuery } from "@marscal/contracts";
import type { TypedApp } from "../app.js";
import { sha256 } from "../lib/crypto.js";
import type { FetchClient } from "../mcp/clients.js";

/** Metadata documents like the ones Claude, Codex and ChatGPT publish. */
export const APPS = {
  claude: {
    client_id: "https://claude.test/oauth/client.json",
    client_name: "Claude",
    redirect_uris: ["https://claude.test/callback"],
    token_endpoint_auth_method: "none",
  },
  codex: {
    client_id: "https://chatgpt.test/oauth/codex/client.json",
    client_name: "Codex",
    redirect_uris: ["http://127.0.0.1/callback", "http://localhost/callback"],
    token_endpoint_auth_method: "none",
  },
  chatgpt: {
    client_id: "https://chatgpt.test/oauth/client.json",
    client_name: "ChatGPT",
    redirect_uris: ["https://chatgpt.test/connector_platform_oauth_redirect"],
    token_endpoint_auth_method: "private_key_jwt",
  },
};

/** A name that breaks in the middle of an emoji when it is cut by code units. */
export const EMOJI_APP = {
  client_id: "https://emoji.test/client.json",
  client_name: `${"a".repeat(79)}\u{1F680}!`,
  redirect_uris: ["https://emoji.test/callback"],
};

export const appClientFetch: FetchClient = async (url) => {
  const found = [...Object.values(APPS), EMOJI_APP].find((a) => a.client_id === url);
  return found ? Response.json(found) : new Response("missing", { status: 404 });
};

export interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  expires_in: number;
}

export function authorization(publicUrl: string, extra: AuthorizationQuery = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const request: AuthorizationQuery = {
    response_type: "code",
    client_id: APPS.claude.client_id,
    redirect_uri: APPS.claude.redirect_uris[0],
    scope: "marscal:read marscal:write",
    state: "opaque-state",
    code_challenge: sha256(verifier).toString("base64url"),
    code_challenge_method: "S256",
    resource: `${publicUrl}/mcp`,
    ...extra,
  };
  return { verifier, request };
}

/** The form request an app sends to an OAuth endpoint, without cookies. */
export async function form(app: TypedApp, path: string, body: Record<string, string | undefined>) {
  const fields = Object.entries(body).filter((e): e is [string, string] => e[1] !== undefined);
  const res = await app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams(fields).toString(),
  });
  return { status: res.statusCode, body: res.body ? res.json() : undefined, headers: res.headers };
}

/** Consent and code exchange, as the web app and then the app itself do them. */
export async function connect(
  app: TypedApp,
  publicUrl: string,
  session: string,
  opts: { write?: boolean; manage?: boolean; request?: AuthorizationQuery } = {},
) {
  const { verifier, request } = authorization(publicUrl, {
    ...(opts.manage === undefined ? {} : { scope: APP_SCOPES.join(" ") }),
    ...opts.request,
  });
  const decision = await app.inject({
    method: "POST",
    url: "/api/oauth/authorization",
    cookies: { marscal_session: session },
    payload: { request, approve: true, write: opts.write ?? true, manage: opts.manage },
  });
  if (decision.statusCode !== 200) throw new Error(decision.body);
  const answer = new URL(decision.json().url);
  const exchange = {
    grant_type: "authorization_code",
    client_id: request.client_id,
    code: answer.searchParams.get("code") ?? undefined,
    redirect_uri: request.redirect_uri,
    code_verifier: verifier,
    resource: request.resource,
  };
  return { answer, exchange, token: () => form(app, "/oauth/token", exchange) };
}

/** One tool call without the SDK, for the tests that look at the HTTP answer. */
export async function rpc(
  app: TypedApp,
  token: string | undefined,
  method: string,
  params: object = {},
  headers: Record<string, string> = {},
) {
  const res = await app.inject({
    method: "POST",
    url: "/mcp",
    headers: {
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    payload: { jsonrpc: "2.0", id: 1, method, params },
  });
  const data = res.body.startsWith("{") ? res.body : /^data: (\{.*)$/m.exec(res.body)?.[1];
  return { status: res.statusCode, headers: res.headers, body: data ? JSON.parse(data) : res.body };
}

export async function callTool(app: TypedApp, token: string, name: string, args: object = {}) {
  const { status, body } = await rpc(app, token, "tools/call", { name, arguments: args });
  if (status !== 200 || !body.result) throw new Error(`${status} ${JSON.stringify(body)}`);
  const text: string = body.result.content[0].text;
  const error = body.result.isError === true;
  return { error, text, data: error ? undefined : JSON.parse(text), meta: body.result._meta };
}
