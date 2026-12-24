import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LEGAL_VERSION } from "@marscal/contracts";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberLimit, requireEmailAllowance } from "./cloud.js";
import type { Config } from "./config.js";
import { defaultMigrationsDir, migrate } from "./db/migrate.js";
import { createPool, withTx } from "./db/pool.js";
import {
  checkDeployment,
  convertShared,
  initialiseWorkspace,
  SharedDatabase,
} from "./db/shared.js";
import { loadSettings } from "./modules/admin.js";
import { adminUrl, databaseAvailable } from "./test/harness.js";

it("asks people to accept the documents that are published", async () => {
  const file = new URL("../../landing/src/legal.json", import.meta.url);
  expect(JSON.parse(await readFile(file, "utf8")).version).toBe(LEGAL_VERSION);
});

describe.skipIf(!(await databaseAvailable()))("moving to the shared service", () => {
  const name = `upgrade_${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  const admin = createPool(adminUrl);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const owner = createPool(target.href);
  target.username = name;
  target.password = password;
  const runtime = new pg.Pool({ connectionString: target.href, max: 2 });
  const db = new SharedDatabase(runtime);
  const [user, connection] = [randomUUID(), randomUUID()];
  let first = "";

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
    // One dedicated organisation with data, as the cloud ran before.
    await migrate(owner);
    await owner.query(
      "INSERT INTO users (id, email, name, username, auth_kind, is_admin) VALUES ($1,'ada@acme.test','Ada','ada','email',true)",
      [user],
    );
    await owner.query(
      "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,now()+interval '1 day')",
      [Buffer.alloc(32, 7), user],
    );
    await owner.query(
      "INSERT INTO schedules (id, user_id, name, timezone) VALUES ($1,$2,'Work','UTC')",
      [connection, user],
    );
    await owner.query("UPDATE organisation_profile SET slug='acme'");
    first = await convertShared(owner, name);
  });
  afterAll(async () => {
    await Promise.all([owner.end(), runtime.end()]);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`DROP ROLE IF EXISTS ${name}`);
    await admin.end();
  });

  it("keeps the organisation's identifiers, sessions and public names in one workspace", async () => {
    await checkDeployment(runtime, true);
    expect(await db.resolve("email", "ada@acme.test")).toBe(first);
    expect(await db.resolve("username", "ada")).toBe(first);
    expect(await db.resolve("organisation", "acme")).toBe(first);
    expect(await db.resolve("session", Buffer.alloc(32, 7).toString("hex"))).toBe(first);
    const { rows } = await db.run(first, () => db.query("SELECT id FROM schedules"));
    expect(rows).toEqual([{ id: connection }]);
    await expect(convertShared(owner, name)).rejects.toThrow("already shared");
  });

  it("isolates later organisations from the converted one", async () => {
    const second = randomUUID();
    await db.run(second, () => withTx(db, initialiseWorkspace));
    // Only an organisation from before connected apps starts with them off.
    expect((await db.run(first, () => loadSettings(db))).allowConnectedApps).toBe(false);
    expect((await db.run(second, () => loadSettings(db))).allowConnectedApps).toBe(true);
    const count = await db.run(second, () => db.query("SELECT 1 FROM users"));
    expect(count.rowCount).toBe(0);
    await expect(
      db.run(second, () =>
        db.query(
          "INSERT INTO users (email, name, username, auth_kind) VALUES ('x@y.test','x','ada','email')",
        ),
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("upgrades later and protects the tables an upgrade adds", async () => {
    const dir = await mkdtemp(join(tmpdir(), "marscal-migrations-"));
    try {
      await cp(defaultMigrationsDir, dir, { recursive: true });
      expect(await migrate(owner, dir)).toEqual([]);
      await writeFile(
        join(dir, "9998_notes.sql"),
        "CREATE TABLE notes (id bigserial PRIMARY KEY, user_id uuid REFERENCES users(id) ON DELETE CASCADE, body text);",
      );
      await writeFile(
        join(dir, "shared/9998_notes.sql"),
        "CREATE INDEX notes_body ON notes(body);",
      );
      expect(await migrate(owner, dir)).toEqual(["9998_notes.sql", "shared/9998_notes.sql"]);
      await checkDeployment(runtime, true);
      const add = (workspace: string) =>
        db.run(workspace, () =>
          db.query("INSERT INTO notes (user_id, body) VALUES ($1,'x')", [user]),
        );
      await add(first);
      // Somebody else's record cannot be referenced from another workspace.
      await expect(add(randomUUID())).rejects.toMatchObject({ code: "23503" });
      const other = await db.run(randomUUID(), () => db.query("SELECT 1 FROM notes"));
      expect(other.rowCount).toBe(0);

      // A new table with rows has no owner: refuse it and leave nothing behind.
      await writeFile(join(dir, "9999_bad.sql"), "CREATE TABLE bad AS SELECT 1 AS n;");
      await expect(migrate(owner, dir)).rejects.toThrow("shared upgrade failed");
      expect((await owner.query("SELECT to_regclass('bad') AS t")).rows[0].t).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("bounds what a free workspace can send and lets an operator grant Team", async () => {
    const config = {
      cloud: { shared: true, hostLimit: 1000, allowedEmails: [], allowedDomains: [] },
    } satisfies Pick<Config, "cloud">;
    const state = async () =>
      (await owner.query("SELECT * FROM cloud_settings WHERE workspace_id=$1", [first])).rows[0];
    const allowance = () => db.run(first, () => requireEmailAllowance(db, config));
    expect(memberLimit(config, await state())).toBe(1);
    await db.run(first, () =>
      db.query(
        "INSERT INTO jobs (kind, payload, done_at) SELECT 'email.send','{}',now() FROM generate_series(1,100)",
      ),
    );
    await expect(allowance()).rejects.toThrow("allowance");
    await owner.query(
      "UPDATE cloud_settings SET trial_started_at=now(), trial_ends_at=now()+interval '14 days' WHERE workspace_id=$1",
      [first],
    );
    expect(memberLimit(config, await state())).toBe(25);
    await allowance();
    await owner.query(
      "UPDATE cloud_settings SET team_access_until=now()+interval '1 year' WHERE workspace_id=$1",
      [first],
    );
    expect(memberLimit(config, await state())).toBe(1000);
  });
});
