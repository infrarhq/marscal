import { existsSync } from "node:fs";
import { join } from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { parsePublicPath, type WorkflowInput } from "@marscal/contracts";
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyServerOptions,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from "fastify";
import type pg from "pg";
import type Stripe from "stripe";
import {
  AuthenticationService,
  type OidcFactory,
  type OidcMethods,
  requireAddress,
} from "./auth/authentication.js";
import { emailLoginRoutes } from "./auth/email-login.js";
import { identityAdmitted } from "./auth/invitations.js";
import { authRoutes, SESSION_COOKIE } from "./auth/routes.js";
import { API_KEY_PREFIX, findApiKeyUser, findAppUser, findSessionUser } from "./auth/sessions.js";
import { CalendarService, type ClientFactory } from "./calendars/service.js";
import { requireCloudTeam } from "./cloud.js";
import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";
import { checkDeployment, SharedDatabase } from "./db/shared.js";
import {
  createFeedbackLogs,
  FEEDBACK_PATH,
  feedbackRoutes,
  registerFeedbackLogs,
  withFeedbackLogger,
} from "./feedback/routes.js";
import { registerHandlers } from "./jobs/handlers.js";
import { JobWorker } from "./jobs/queue.js";
import { HttpError, PG, pgCode } from "./lib/errors.js";
import { Metrics } from "./lib/metrics.js";
import { SecretBox } from "./lib/secretbox.js";
import { AppClients, type FetchClient } from "./mcp/clients.js";
import { AUTHORIZE_PATH, oauthRoutes } from "./mcp/oauth.js";
import { MCP_PATH, mcpRoutes } from "./mcp/server.js";
import { adminRoutes } from "./modules/admin.js";
import { authenticationRoutes } from "./modules/authentication.js";
import { automationRoutes, isPersonalReminder } from "./modules/automation.js";
import { type Notifier, OutboxNotifier } from "./modules/bookings/notifier.js";
import { bookingRoutes } from "./modules/bookings/routes.js";
import { BookingService } from "./modules/bookings/service.js";
import { calendarRoutes } from "./modules/calendars.js";
import { cloudRoutes } from "./modules/cloud.js";
import { companyRoutes } from "./modules/company.js";
import { eventTypeRoutes } from "./modules/event-types.js";
import { insightsRoutes } from "./modules/insights.js";
import { invitationRoutes } from "./modules/invitations.js";
import { organisationRoutes } from "./modules/organisation.js";
import { outOfOfficeRoutes } from "./modules/out-of-office.js";
import { publicRoutes } from "./modules/public.js";
import { routingFormRoutes } from "./modules/routing-forms.js";
import { scheduleRoutes } from "./modules/schedules.js";
import { scimRoutes } from "./modules/scim.js";
import { securityRoutes } from "./modules/security.js";
import { teamRoutes } from "./modules/teams.js";
import { userRoutes } from "./modules/users.js";
import { LogMailer, type Mailer, SmtpMailer } from "./notifications/mailer.js";
import { resolvePath, scopeRequests } from "./shared-routing.js";

export type TypedApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;

export interface AppDeps {
  config: Config;
  db: Db;
  box: SecretBox;
  mailer: Mailer;
  bookings: BookingService;
  calendars: CalendarService;
  authentication: AuthenticationService;
}

/** Long-lived services, exposed for main.ts (worker) and tests. */
export interface Services {
  shared?: SharedDatabase;
  worker: JobWorker;
  mailer: Mailer;
  bookings: BookingService;
  calendars: CalendarService;
  metrics: Metrics;
}

declare module "fastify" {
  interface FastifyInstance {
    marscal: Services;
  }
}

export interface BuildOptions {
  config: Config;
  db: pg.Pool;
  logger?: FastifyServerOptions["logger"];
  /** Test seams; production wires the real implementations. */
  stripeClient?: Stripe;
  oidc?: OidcMethods;
  oidcFactory?: OidcFactory;
  notifier?: Notifier;
  mailer?: Mailer;
  calendarClientFactory?: ClientFactory;
  /** Reads the document in which an app that wants to connect describes itself. */
  appClientFetch?: FetchClient;
  /** Per-IP limits on public endpoints; off only in tests. */
  rateLimit?: boolean;
  /** Process-level Prometheus metrics (CPU, memory); off in tests. */
  defaultMetrics?: boolean;
}

export async function buildApp(opts: BuildOptions): Promise<TypedApp> {
  if (opts.config.cloud?.shared) await checkDeployment(opts.db, true);
  // Infrar's Feedback module keeps what this service logs for a report session (see feedback/).
  const feedbackLogs = createFeedbackLogs(opts.config);
  const hops = opts.config.trustedProxies;
  const app = Fastify({
    logger: withFeedbackLogger(opts.logger ?? true, feedbackLogs),
    trustProxy: typeof hops === "number" ? (_address, hop) => hop < hops : hops,
    bodyLimit: 1024 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();
  const { config } = opts;
  const shared = config.cloud?.shared ? new SharedDatabase(opts.db) : undefined;
  const db = shared ?? opts.db;
  // First, so every request of a report session is kept, whatever answers it.
  registerFeedbackLogs(app, feedbackLogs);
  const box = new SecretBox(config.encryptionKey);
  const metrics = new Metrics(opts.defaultMetrics ?? false);
  const mailer =
    opts.mailer ?? (config.smtp ? new SmtpMailer(config.smtp) : new LogMailer(app.log));
  const calendars = new CalendarService(db, box, config, app.log, opts.calendarClientFactory);
  const bookings = new BookingService({
    db,
    config,
    notifier: opts.notifier ?? new OutboxNotifier(),
    busyProviders: [calendars],
  });
  const worker = new JobWorker(db, app.log);
  worker.onResult = (kind, ok) => metrics.jobs.inc({ kind, outcome: ok ? "ok" : "failed" });
  registerHandlers(worker, {
    config,
    db,
    box,
    mailer,
    calendars,
    email: {
      instanceName: config.instanceName,
      publicUrl: config.publicUrl,
      secret: config.encryptionKey,
    },
    onBookingEvent: (e) => metrics.bookingEvents.inc({ type: e.type }),
  });
  app.decorate("marscal", {
    worker,
    mailer,
    bookings,
    calendars,
    metrics,
    ...(shared ? { shared } : {}),
  });

  const deps: AppDeps = {
    config,
    db,
    box,
    mailer,
    bookings,
    calendars,
    authentication: new AuthenticationService(db, config, box, opts.oidc, opts.oidcFactory),
  };

  // Cookies are SameSite=Lax and only JSON bodies are accepted, plus pictures on the two routes
  // that take one, so cross-site forms cannot drive authenticated writes (no text/plain CSRF vector).
  app.removeContentTypeParser("text/plain");
  await app.register(cookie, { secret: config.cookieSecret });
  // Only the unauthenticated public API and the feedback relay (reports from the marketing site,
  // always anonymous there) are callable cross-origin, without cookies.
  await app.register(cors, {
    delegator: (req, cb) => {
      const origin = req.headers.origin;
      const path = req.url?.split("?")[0] ?? "";
      const allowed =
        !!origin &&
        (path.startsWith("/api/public/") || path === FEEDBACK_PATH) &&
        config.corsOrigins.includes(origin);
      cb(
        null,
        allowed
          ? { origin, methods: ["GET", "POST"], credentials: false, maxAge: 600 }
          : { origin: false },
      );
    },
  });
  if (opts.rateLimit !== false) await app.register(rateLimit, { global: false });

  const frameAncestors = config.embedOrigins.includes("*")
    ? ["*"]
    : ["'self'", ...config.embedOrigins];
  await app.register(helmet, {
    // Framing is governed by CSP frame-ancestors (embeds need it), not X-Frame-Options.
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "same-site" },
    contentSecurityPolicy: {
      directives: {
        // Safari upgrades even loopback assets to HTTPS. The local sandbox
        // uses plain HTTP, while hosted deployments keep Helmet's defaults.
        ...(config.cloud?.stripe &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.publicUrl)
          ? { upgradeInsecureRequests: null }
          : {}),
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:"],
        frameAncestors: ["'self'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
      },
    },
  });
  app.addHook("onSend", async (req, reply) => {
    if (req.url.startsWith("/embed/") || req.url.startsWith("/embed.js")) {
      const csp = String(reply.getHeader("content-security-policy") ?? "");
      reply.header(
        "content-security-policy",
        csp.replace(/frame-ancestors [^;]*/, `frame-ancestors ${frameAncestors.join(" ")}`),
      );
      reply.header("cross-origin-resource-policy", "cross-origin");
    }
    // Mail programs on the web show it in an email.
    if (req.url.startsWith("/brand/logo-email.png"))
      reply.header("cross-origin-resource-policy", "cross-origin");
    // The consent page, also when it comes after signing in, closes the tab in which an app on
    // the person's computer took its answer. That tab starts on a page without any data: Safari
    // lets go of a tab that inherits the policy of its opener.
    const path = req.url.split("?")[0] ?? "";
    if (path === AUTHORIZE_PATH || path === "/login")
      reply.header("cross-origin-opener-policy", "same-origin-allow-popups");
    if (path === "/connecting.html") reply.header("cross-origin-opener-policy", "unsafe-none");
    // The reference is static, with inline styles of its own.
    if (req.url.startsWith("/api/docs"))
      reply.header(
        "content-security-policy",
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'self'",
      );
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Marscal API",
        version: "1.0.0",
        description:
          "Authenticate with a session cookie or `Authorization: Bearer mcal_...` (Settings → API keys).",
      },
      components: { securitySchemes: { apiKey: { type: "http", scheme: "bearer" } } },
      security: [{ apiKey: [] }],
    },
    hideUntagged: false,
  });
  await app.register(swaggerUi, { routePrefix: "/api/docs" });

  app.decorateRequest("user", undefined);
  if (shared) scopeRequests(app, shared, config);
  app.addHook(shared ? "preHandler" : "onRequest", async (req) => {
    // Tokens of connected apps work here and nowhere else, and nothing else works here.
    if (req.routeOptions.url === MCP_PATH) {
      const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
      if (token) req.user = await findAppUser(db, token);
      return;
    }
    if (!req.url.startsWith("/api/") || req.url.startsWith("/api/public/")) return;
    const auth = req.headers.authorization;
    if (auth?.startsWith(`Bearer ${API_KEY_PREFIX}`)) {
      req.user = await findApiKeyUser(db, auth.slice(7));
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    if (token) req.user = await findSessionUser(db, token);
  });

  // Email accounts on an instance that requires two-factor can only reach
  // their security settings until they add a passkey or an authenticator app.
  const enrollmentPaths = [
    "/api/auth/",
    "/api/me/passkeys",
    "/api/me/totp",
    "/api/me/recovery-codes",
    "/api/me/security/",
    FEEDBACK_PATH,
  ];
  app.addHook("preHandler", async (req) => {
    if (config.cloud && req.user && !(await identityAdmitted(db, config, req.user.email)))
      throw new HttpError(
        403,
        "organisation_access_denied",
        "This identity cannot access this organisation",
      );
    // Without a workspace nobody is signed in: the route itself answers 401.
    if (config.cloud && (!shared || shared.workspace)) {
      // The matched route, not the raw address: `/api/%74eams` reaches the same handler.
      const path = req.routeOptions.url ?? "";
      const write = ["POST", "PUT", "PATCH"].includes(req.method);
      const personalReminder = isPersonalReminder(req.body as Partial<WorkflowInput> | undefined);
      if (
        (req.user?.viaApiKey && !path.startsWith("/api/auth/")) ||
        (write && /^\/api\/(teams|routing-forms|webhooks|api-keys)(\/|$)/.test(path)) ||
        (write && path.startsWith("/api/workflows") && !personalReminder) ||
        path.startsWith("/api/public/forms/")
      )
        await requireCloudTeam(db, config);
      // Team and form links start with the company address when organisations share an origin.
      if (config.cloud.shared && req.user && req.method === "POST") {
        const creates = ["/api/teams", "/api/routing-forms"].includes(path);
        if (creates) await requireAddress(db);
      }
    }
    if (!req.user?.enrollmentRequired) return;
    const path = req.url.split("?")[0] ?? "";
    if (path === "/api/me" || enrollmentPaths.some((p) => path.startsWith(p))) return;
    throw new HttpError(
      403,
      "two_factor_required",
      "Add a passkey or an authenticator app to continue",
    );
  });

  app.addHook("onResponse", async (req, reply) => {
    metrics.httpDuration.observe(
      {
        method: req.method,
        route: req.routeOptions.url ?? "unmatched",
        status: String(reply.statusCode),
      },
      reply.elapsedTime / 1000,
    );
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError)
      return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    const e = err as { validation?: unknown; statusCode?: number; message: string; code?: string };
    if (e.validation) return reply.code(400).send({ error: "invalid_request", message: e.message });
    if (e.statusCode === 429)
      return reply.code(429).send({ error: "rate_limited", message: "Too many requests" });
    if (pgCode(err) === PG.checkViolation)
      return reply.code(400).send({ error: "invalid_value", message: "A value is out of range" });
    if (e.statusCode && e.statusCode < 500)
      return reply.code(e.statusCode).send({ error: e.code ?? "bad_request", message: e.message });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal", message: "Something went wrong" });
  });

  app.get("/healthz", { schema: { hide: true } }, async () => {
    await opts.db.query("SELECT 1");
    return { ok: true };
  });

  app.get("/metrics", { schema: { hide: true } }, async (req, reply) => {
    if (config.metricsToken && req.headers.authorization !== `Bearer ${config.metricsToken}`)
      return reply.code(401).send();
    return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });

  for (const register of [
    authRoutes,
    emailLoginRoutes,
    securityRoutes,
    userRoutes,
    teamRoutes,
    adminRoutes,
    authenticationRoutes,
    scheduleRoutes,
    outOfOfficeRoutes,
    eventTypeRoutes,
    bookingRoutes,
    calendarRoutes,
    cloudRoutes,
    companyRoutes,
    organisationRoutes,
    invitationRoutes,
    automationRoutes,
    routingFormRoutes,
    insightsRoutes,
    publicRoutes,
    scimRoutes,
  ]) {
    await register(app, deps);
  }
  await oauthRoutes(app, { config, db, clients: new AppClients(opts.appClientFetch) });
  await mcpRoutes(app, deps);
  if (config.cloud?.stripe) {
    const { stripeRoutes } = await import("./billing/routes.js");
    await stripeRoutes(app, deps, opts.stripeClient);
  }
  await feedbackRoutes(app, config, feedbackLogs);

  // Single-container mode: serve the built web app and fall back to index.html.
  if (config.webDist && existsSync(join(config.webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler(async (req, reply) => {
      // HEAD answers like GET, for uptime monitors and link checkers.
      const page = req.method === "GET" || req.method === "HEAD";
      if (page && !req.url.startsWith("/api/") && !req.url.startsWith("/scim/")) {
        const path = req.url.split("?")[0] ?? "/";
        if (["/", "/login", "/app", AUTHORIZE_PATH].includes(path) || path.startsWith("/app/"))
          return reply.sendFile("index.html");
        const loadSlug = async () =>
          (
            await db.query<{ slug: string }>(
              "SELECT slug FROM organisation_profile WHERE id = true",
            )
          ).rows[0]?.slug ?? "";
        const owner = shared ? await resolvePath(shared, path) : undefined;
        // On a shared origin a page nobody owns does not exist.
        const found =
          !shared || owner
            ? parsePublicPath(
                path,
                shared ? await shared.run(owner ?? "", loadSlug) : await loadSlug(),
              )
            : null;
        return reply.code(found ? 200 : 404).sendFile("index.html");
      }
      return reply.code(404).send({ error: "not_found", message: "Not found" });
    });
  }

  return app;
}
