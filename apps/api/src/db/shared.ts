import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { defaultMigrationsDir, initialiseEmpty, migrate, migrationFiles } from "./migrate.js";
import { type Tx, withTx } from "./pool.js";

async function protect(tx: Tx, runtimeRole: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(runtimeRole)) throw new Error("Invalid runtime role");
  const role = await tx.query(
    `SELECT 1 FROM pg_roles WHERE rolname=$1 AND rolcanlogin AND NOT rolsuper
      AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
      AND NOT pg_has_role(rolname, current_user, 'MEMBER')`,
    [runtimeRole],
  );
  if (!role.rowCount) throw new Error("Use a separate, unprivileged runtime login");
  for (const name of await migrationFiles(join(defaultMigrationsDir, "shared"))) {
    const file = `shared/${name}`;
    await tx.query(await readFile(join(defaultMigrationsDir, file), "utf8"));
    await tx.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
  }
  await tx.query("REVOKE ALL ON ALL ROUTINES IN SCHEMA marscal_shared FROM PUBLIC");
  const name = `"${runtimeRole}"`;
  // The defaults cover tables that later upgrades create.
  await tx.query(`GRANT USAGE ON SCHEMA public, marscal_shared TO ${name};
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA marscal_shared TO ${name};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${name};
    REVOKE ALL ON schema_migrations FROM ${name};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${name};
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${name};
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO ${name};
    ALTER DEFAULT PRIVILEGES IN SCHEMA marscal_shared GRANT EXECUTE ON FUNCTIONS TO ${name}`);
}

/** Creates the shared service on an empty database. Only this offline step and later
 * upgrades hold the owner connection. */
export async function installShared(owner: pg.Pool, runtimeRole: string) {
  await withTx(owner, async (tx) => {
    await initialiseEmpty(tx);
    await protect(tx, runtimeRole);
  });
}

/**
 * Turns the database of one dedicated organisation into a shared one that holds that
 * organisation as its first workspace. Identifiers, secrets and public links stay the
 * same. The accounts stay members of that one organisation. Run it on a restored copy.
 */
export async function convertShared(owner: pg.Pool, runtimeRole: string) {
  await migrate(owner);
  const id = randomUUID();
  await withTx(owner, async (tx) => {
    const installed = await tx.query(
      "SELECT 1 WHERE to_regnamespace('marscal_shared') IS NOT NULL",
    );
    if (installed.rowCount) throw new Error("This database is already shared");
    // The new column takes its value for existing rows from the selected workspace.
    await tx.query("SELECT set_config('marscal.workspace',$1,true)", [id]);
    await protect(tx, runtimeRole);
  });
  return id;
}

/** Reject mixed deployment modes and roles for which RLS would be ineffective. */
export async function checkDeployment(pool: pg.Pool, shared: boolean) {
  const { rows } = await pool.query(
    "SELECT to_regnamespace('marscal_shared') IS NOT NULL AS installed",
  );
  if (rows[0].installed !== shared) throw new Error("Database and deployment mode do not match");
  if (!shared) return;
  const check = await pool.query(`SELECT 1 FROM pg_roles WHERE rolname=current_user AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
    AND NOT has_schema_privilege('public','CREATE')
    AND NOT has_database_privilege(current_database(),'CREATE')
    AND NOT EXISTS (SELECT 1 FROM pg_roles r WHERE (r.rolsuper OR r.rolbypassrls) AND pg_has_role(r.oid,'MEMBER'))
    AND has_schema_privilege('marscal_shared','USAGE')
    AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE relnamespace='public'::regnamespace
      AND relkind IN ('r','p') AND relname <> 'schema_migrations'
      AND (NOT row_security_active(c.oid) OR pg_has_role(c.relowner,'MEMBER')))`);
  if (!check.rowCount)
    throw new Error("The shared service requires row security on every application table");
}

type Route =
  | "email"
  | "username"
  | "organisation"
  | "name"
  | "session"
  | "mfa"
  | "api_key"
  | "app"
  | "scim"
  | "invitation"
  | "workspace"
  | "stripe_checkout"
  | "stripe_subscription"
  | "stripe_customer"
  | "event"
  | "booking"
  | "image";

/** Per-request and per-job identity. No connection is held between operations.
 * Local settings end at commit or rollback, including on pooled connections. */
export class SharedDatabase {
  private readonly current = new AsyncLocalStorage<{ id: string; client?: Tx }>();
  constructor(private readonly pool: pg.Pool) {}

  run<T>(id: string, fn: () => T) {
    return this.current.run({ id }, fn);
  }

  /** The workspace of the current request or job, if one was selected. */
  get workspace() {
    return this.current.getStore()?.id || undefined;
  }

  async resolve(kind: Route, value: string) {
    const { rows } = await this.pool.query<{ id: string | null }>(
      "SELECT marscal_shared.resolve($1,$2) AS id",
      [kind, value],
    );
    return rows[0]?.id ?? null;
  }

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const scope = this.current.getStore();
    if (scope === undefined) throw new Error("Missing workspace");
    if (scope.client) throw new Error("Nested transaction in a workspace");
    return withTx(this.pool, async (tx) => {
      await tx.query("SELECT set_config('marscal.workspace',$1,true)", [scope.id]);
      // Busy lookups and provider callbacks can make queries inside a booking
      // transaction. Reuse its client even when the pool is saturated.
      const nested: { id: string; client?: Tx } = { id: scope.id, client: tx };
      try {
        return await this.current.run(nested, () => fn(tx));
      } finally {
        // A provider callback can outlive a timeout. Never let it use a released connection.
        delete nested.client;
      }
    });
  }

  readonly query: pg.Pool["query"] = ((text: string, values?: unknown[]) =>
    this.current.getStore()?.client?.query(text, values) ??
    this.transaction((tx) => tx.query(text, values))) as pg.Pool["query"];

  async due(batch: number) {
    const { rows } = await this.pool.query<{ id: string }>("SELECT marscal_shared.due($1) AS id", [
      batch,
    ]);
    return rows;
  }

  /** Runs `fn` in each workspace that a `marscal_shared` function lists. */
  async each(list: "destinations" | "calendar_checks", fn: () => Promise<number>) {
    const { rows } = await this.pool.query<{ id: string }>(`SELECT marscal_shared.${list}() AS id`);
    for (const { id } of rows) await this.run(id, fn);
  }

  async prune() {
    await this.pool.query("SELECT marscal_shared.prune()");
  }
}

/** The rows every workspace starts with. */
export async function initialiseWorkspace(tx: Tx) {
  for (const table of [
    "cloud_settings",
    "authentication_settings",
    "company_profile",
    "organisation_profile",
  ]) {
    await tx.query(`INSERT INTO ${table} (id) VALUES (true) ON CONFLICT DO NOTHING`);
  }
}
