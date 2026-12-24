import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";

/** Source layout default; bundled builds set MARSCAL_MIGRATIONS_DIR. */
export const defaultMigrationsDir =
  process.env.MARSCAL_MIGRATIONS_DIR ?? fileURLToPath(new URL("../../migrations", import.meta.url));

export const migrationFiles = async (dir: string) =>
  (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

const ledger =
  "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())";

const pending = async (client: pg.PoolClient, dir: string, prefix = "") => {
  const { rows } = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
  const done = new Set(rows.map((r) => r.name));
  return (await migrationFiles(join(dir, prefix)))
    .map((f) => prefix + f)
    .filter((f) => !done.has(f));
};

/**
 * Upgrades a shared database: new base migrations, their protection, then the shared ones,
 * all or nothing. Runs as the schema owner, never as the web process.
 */
async function migrateShared(client: pg.PoolClient, dir: string) {
  const base = await pending(client, dir);
  const shared = await pending(client, dir, "shared/");
  if (!base.length && !shared.length) return [];
  await client.query("BEGIN");
  try {
    for (const file of base) await apply(client, dir, file);
    await client.query("CALL marscal_shared.secure()");
    for (const file of shared) await apply(client, dir, file);
    await client.query("REVOKE ALL ON ALL ROUTINES IN SCHEMA marscal_shared FROM PUBLIC");
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw new Error(`shared upgrade failed: ${(err as Error).message}`);
  }
  return [...base, ...shared];
}

async function apply(client: pg.PoolClient, dir: string, file: string) {
  await client.query(await readFile(join(dir, file), "utf8"));
  await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
}

/** A fresh shared installation runs all base migrations and its workspace
 * policies in one transaction. A failure leaves an empty database. */
export async function initialiseEmpty(client: pg.PoolClient) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('marscal_migrations'))");
  const { rows } = await client.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public'");
  if (rows.length) throw new Error("The shared service requires an empty database");
  await client.query(ledger);
  for (const file of await migrationFiles(defaultMigrationsDir)) {
    await apply(client, defaultMigrationsDir, file);
  }
}

/**
 * Applies pending `NNNN_name.sql` files in order, each in its own transaction.
 * An advisory lock keeps concurrent replicas from migrating at the same time.
 */
export async function migrate(db: pg.Pool, dir = defaultMigrationsDir): Promise<string[]> {
  const client = await db.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('marscal_migrations'))");
    const mode = await client.query(
      "SELECT to_regnamespace('marscal_shared') IS NOT NULL AS installed",
    );
    if (mode.rows[0].installed) return await migrateShared(client, dir);
    await client.query(ledger);
    const applied: string[] = [];
    for (const file of await pending(client, dir)) {
      await client.query("BEGIN");
      try {
        await apply(client, dir, file);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`migration ${file} failed: ${(err as Error).message}`);
      }
      applied.push(file);
    }
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('marscal_migrations'))");
    client.release();
  }
}
