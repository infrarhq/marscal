import { randomBytes } from "node:crypto";
import pg from "pg";
import { type BuildOptions, buildApp, type TypedApp } from "../app.js";
import type { OidcFactory } from "../auth/authentication.js";
import type { IdentityClaims, PendingLogin } from "../auth/oidc.js";
import type { ClientFactory } from "../calendars/service.js";
import type { Config } from "../config.js";
import { migrate } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import { type BookingEvent, OutboxNotifier } from "../modules/bookings/notifier.js";
import { MemoryMailer } from "../notifications/mailer.js";

/**
 * Integration tests run against a real Postgres (exclusion constraints and
 * transactions are the point). Each suite gets its own throwaway database.
 * Point MARSCAL_TEST_DATABASE_URL at a server where the user may CREATE DATABASE.
 */
export const adminUrl =
  process.env.MARSCAL_TEST_DATABASE_URL ?? "postgres://marscal:marscal@localhost:55432/postgres";

export async function databaseAvailable(): Promise<boolean> {
  const client = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 1500 });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

export interface Harness {
  app: TypedApp;
  db: pg.Pool;
  config: Config;
  events: BookingEvent[];
  mailer: MemoryMailer;
  /** Runs background jobs (emails, calendar sync, webhooks) until none are due. */
  drain(): Promise<void>;
  /** Signs in through the full callback flow with these claims; returns the session cookie. */
  login(claims: Partial<IdentityClaims> & { subject: string; email: string }): Promise<string>;
  close(): Promise<void>;
}

export interface HarnessOptions {
  /** Off unless a test is about the limits. */
  rateLimit?: boolean;
  stripeClient?: BuildOptions["stripeClient"];
  calendarClientFactory?: ClientFactory;
  oidcFactory?: OidcFactory;
  appClientFetch?: BuildOptions["appClientFetch"];
  config?: Partial<Config>;
}

export async function createHarness(opts: HarnessOptions = {}): Promise<Harness> {
  const name = `marscal_test_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const db = createPool(url.toString());
  await migrate(db);

  let nextClaims: IdentityClaims | undefined;
  const events: BookingEvent[] = [];
  const mailer = new MemoryMailer();
  const outbox = new OutboxNotifier();
  const config: Config = {
    host: "127.0.0.1",
    port: 0,
    trustedProxies: 1,
    allowPrivateCalendars: true,
    allowPrivateWebhooks: false,
    publicUrl: "http://marscal.test",
    databaseUrl: url.toString(),
    cookieSecret: "test-cookie-secret-0123456789abcdef0123",
    encryptionKey: randomBytes(32),
    sessionTtlHours: 1,
    defaultTimezone: "UTC",
    instanceName: "marscal test",
    videoUrlTemplate: "https://kmeet.example/{uuid}",
    webDist: undefined,
    worker: false,
    embedOrigins: ["*"],
    corsOrigins: ["https://marscal.example"],
    scimToken: "scim-test-token",
    metricsToken: undefined,
    sourceUrl: undefined,
    smtp: undefined,
    google: undefined,
    microsoft: undefined,
    emailLogin: { enabled: true, domains: [], adminEmails: ["owner@example.com"] },
    oidc: {
      issuer: "http://idp.test",
      clientId: "marscal",
      clientSecret: "secret",
      scopes: "openid email profile",
      providerName: "Test",
      groupsClaim: "groups",
      adminGroups: ["marscal-admins"],
      allowInsecure: true,
    },
    ...opts.config,
  };

  const app = await buildApp({
    config,
    db,
    logger: false,
    stripeClient: opts.stripeClient,
    rateLimit: opts.rateLimit ?? false,
    mailer,
    calendarClientFactory: opts.calendarClientFactory,
    oidcFactory: opts.oidcFactory,
    appClientFetch: opts.appClientFetch,
    notifier: {
      notify: async (q, e) => {
        events.push(e);
        await outbox.notify(q, e);
      },
    },
    oidc: {
      start: async (returnTo: string) => ({
        url: new URL("http://idp.test/authorize"),
        pending: { state: "s", nonce: "n", verifier: "v", returnTo } satisfies PendingLogin,
      }),
      finish: async () => {
        if (!nextClaims) throw new Error("no claims queued");
        return nextClaims;
      },
      endSessionUrl: async () => "http://idp.test/logout",
    },
  });

  return {
    app,
    db,
    config,
    events,
    mailer,
    drain: () => app.marscal.worker.drain(),
    async login(claims) {
      nextClaims = {
        issuer: "http://idp.test",
        emailVerified: true,
        name: claims.email.split("@")[0] ?? "user",
        preferredUsername: undefined,
        groups: [],
        idToken: "id-token",
        ...claims,
      };
      const start = await app.inject({ method: "GET", url: "/api/auth/login" });
      const loginCookie = start.cookies.find((c) => c.name === "marscal_oidc");
      if (!loginCookie) throw new Error("login cookie missing");
      const cb = await app.inject({
        method: "GET",
        url: "/api/auth/callback?code=x&state=s",
        cookies: { marscal_oidc: loginCookie.value },
      });
      const session = cb.cookies.find((c) => c.name === "marscal_session");
      if (!session) throw new Error(`login failed: ${cb.headers.location}`);
      return session.value;
    },
    async close() {
      await app.close();
      await db.end();
      const a = new pg.Client({ connectionString: adminUrl });
      await a.connect();
      try {
        // pg can finish Pool.end just before the server observes the final
        // socket close. Do not forcibly terminate a client that is ending.
        for (let attempt = 0; ; attempt++) {
          try {
            await a.query(`DROP DATABASE IF EXISTS ${name}`);
            break;
          } catch (err) {
            if ((err as { code?: string }).code !== "55006" || attempt >= 20) throw err;
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
        }
      } finally {
        await a.end();
      }
    },
  };
}

/** Next Monday at least a week out, as YYYY-MM-DD (UTC). */
export function upcomingMonday(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7 + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Small client over app.inject, authenticated by a session cookie or an API key. */
export function client(h: Pick<Harness, "app">, auth?: string) {
  return async (method: Method, url: string, payload?: object) => {
    const headers: Record<string, string> = {};
    const cookies: Record<string, string> = {};
    if (auth?.startsWith("mcal_")) headers.authorization = `Bearer ${auth}`;
    else if (auth) cookies.marscal_session = auth;
    const res = await h.app.inject({ method, url, payload, headers, cookies });
    // biome-ignore lint/suspicious/noExplicitAny: tests read response bodies ad hoc and assert their shape.
    let body: any;
    try {
      body = res.body ? res.json() : undefined;
    } catch {
      body = res.body;
    }
    return { status: res.statusCode, body, headers: res.headers };
  };
}
