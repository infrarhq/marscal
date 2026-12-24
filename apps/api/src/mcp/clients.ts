import { badRequest } from "../lib/errors.js";
import { FetchRefused, publicFetch } from "../lib/public-fetch.js";

/** An app that describes itself in a document at its own address (Client ID Metadata Document). */
export interface AppClient {
  id: string;
  name: string;
  host: string;
  redirectUris: string[];
}

export type FetchClient = (url: string, init: RequestInit) => Promise<Response>;

const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 200;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

const unknownApp = (message: string) => badRequest("unknown_app", message);

/** The host of a client ID, which is all that is known for certain about an app. */
export const clientHost = (id: string) => new URL(id).host;

function checkClientId(id: string): URL {
  const url = URL.canParse(id) ? new URL(id) : undefined;
  // `href` equals the text only when it has no dot segments or other spellings.
  const valid =
    url?.protocol === "https:" &&
    url.href === id &&
    url.pathname !== "/" &&
    !url.hash &&
    !url.username &&
    !url.password;
  if (!url || !valid) throw unknownApp("This app does not identify itself with a valid address");
  return url;
}

/** A name for people to read: one line, no invisible or direction changing characters. */
function displayName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const name = value
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // By character, not by code unit: half an emoji is not valid text.
  return [...name].slice(0, 80).join("").trim() || fallback;
}

/** True for `http://localhost` and the like: the app runs on the person's own computer. */
export function isLoopback(uri: string): boolean {
  const url = new URL(uri);
  return url.protocol === "http:" && LOOPBACK.has(url.hostname);
}

/** Exact match, except the port of a loopback address, which the app picks when it starts. */
export function redirectAllowed(registered: string[], requested: string): boolean {
  // The URL parser drops control characters, but the text itself is stored and compared.
  if (/[\p{C}\s]/u.test(requested) || !URL.canParse(requested)) return false;
  const url = new URL(requested);
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return registered.includes(requested);
  if (!isLoopback(requested)) return false;
  return registered.some((uri) => {
    if (!URL.canParse(uri)) return false;
    const known = new URL(uri);
    return (
      known.protocol === "http:" &&
      known.hostname === url.hostname &&
      known.pathname === url.pathname &&
      known.search === url.search
    );
  });
}

export class AppClients {
  private readonly cache = new Map<string, { until: number; client: AppClient }>();
  private readonly fetch: FetchClient;

  constructor(fetch?: FetchClient) {
    this.fetch = fetch ?? publicFetch({ timeoutMs: 5000, maxBytes: 64 * 1024 });
  }

  async load(id: string): Promise<AppClient> {
    const { host } = checkClientId(id);
    const known = this.cache.get(id);
    if (known && known.until > Date.now()) return known.client;
    const client = await this.read(id, host);
    this.cache.delete(id);
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(id, { until: Date.now() + CACHE_MS, client });
    return client;
  }

  private async read(id: string, host: string): Promise<AppClient> {
    let document: Record<string, unknown>;
    try {
      const res = await this.fetch(id, {
        headers: { accept: "application/json", "user-agent": "marscal/1" },
        // The document must be at the address that names the app, not where it points.
        redirect: "manual",
      });
      if (res.status !== 200) throw new FetchRefused(`HTTP ${res.status}`);
      document = (await res.json()) as Record<string, unknown>;
    } catch {
      throw unknownApp(`Marscal could not read who this app is from ${host}`);
    }
    const uris = document?.redirect_uris;
    if (
      document?.client_id !== id ||
      !Array.isArray(uris) ||
      !uris.length ||
      uris.length > 50 ||
      !uris.every((uri) => typeof uri === "string")
    )
      throw unknownApp(`The description of this app at ${host} is not valid`);
    return { id, host, name: displayName(document.client_name, host), redirectUris: uris };
  }
}
