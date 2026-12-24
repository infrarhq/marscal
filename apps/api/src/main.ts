import { buildApp } from "./app.js";
import { pruneExpiredSessions } from "./auth/sessions.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { checkDeployment } from "./db/shared.js";
import { pruneConnectedApps } from "./mcp/oauth.js";

const config = loadConfig();
const db = createPool(config.databaseUrl);

if (!config.cloud?.shared && process.env.MARSCAL_AUTO_MIGRATE === "false")
  await checkDeployment(db, false);
else if (!config.cloud?.shared) {
  const applied = await migrate(db);
  if (applied.length) console.log(`migrations applied: ${applied.join(", ")}`);
}

const app = await buildApp({ config, db, defaultMetrics: true });
// Jobs are claimed with SKIP LOCKED, so any number of replicas may run workers;
// set MARSCAL_WORKER=false to keep a replica web-only.
if (config.worker) app.marscal.worker.start();
// Destination calendars stay complete: writes that used up their retries, or that waited for
// an account to sync again, are queued again (CalendarService.reconcileDestinations).
// Accounts are checked first, so one that works again gets its bookings in the same turn.
const { calendars, shared } = app.marscal;
const calendarTurn = config.worker
  ? setInterval(async () => {
      try {
        const check = () => calendars.checkConnections();
        const reconcile = () => calendars.reconcileDestinations();
        await (shared ? shared.each("calendar_checks", check) : check());
        await (shared ? shared.each("destinations", reconcile) : reconcile());
      } catch (err) {
        app.log.warn({ err }, "calendar check or reconcile failed");
      }
    }, 300_000)
  : undefined;
const housekeeping = setInterval(async () => {
  try {
    if (app.marscal.shared) return await app.marscal.shared.prune();
    await pruneExpiredSessions(db);
    await pruneConnectedApps(db);
    await db.query(
      "DELETE FROM jobs WHERE (done_at < now() - interval '14 days') OR (failed_at < now() - interval '60 days')",
    );
    await db.query("DELETE FROM webhook_deliveries WHERE created_at < now() - interval '30 days'");
  } catch (err) {
    app.log.warn({ err }, "housekeeping failed");
  }
}, 3_600_000);

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  clearInterval(housekeeping);
  clearInterval(calendarTurn);
  app.marscal.worker.stop();
  await app.close();
  await db.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: config.host, port: config.port });
