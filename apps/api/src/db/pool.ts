import pg from "pg";

import type { SharedDatabase } from "./shared.js";

export type Db = pg.Pool | SharedDatabase;
export type Tx = pg.PoolClient;
/** Anything that can run a query: the pool or a transaction client. */
export type Queryable = Pick<pg.Pool, "query">;

export function createPool(connectionString: string): pg.Pool {
  // Without a limit, a request waits for a free connection for ever and the service looks frozen.
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 15_000 });
}

export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if ("transaction" in db) return db.transaction(fn);
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    const result = await fn(tx);
    await tx.query("COMMIT");
    return result;
  } catch (err) {
    await tx.query("ROLLBACK");
    throw err;
  } finally {
    tx.release();
  }
}
