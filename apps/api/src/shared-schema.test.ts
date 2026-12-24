import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, type Tx, withTx } from "./db/pool.js";
import { initialiseWorkspace, installShared, SharedDatabase } from "./db/shared.js";
import { adminUrl, databaseAvailable } from "./test/harness.js";

/** Database guarantees that hold whatever the application does. */
describe.skipIf(!(await databaseAvailable()))("shared workspaces schema", () => {
  const name = `workspaces_${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  const admin = createPool(adminUrl);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const owner = createPool(target.href);
  target.username = name;
  target.password = password;
  const runtime = new pg.Pool({ connectionString: target.href, max: 2 });
  const db = new SharedDatabase(runtime);
  const [a, b] = [randomUUID(), randomUUID()];

  const as = <T>(id: string, fn: (tx: Tx) => Promise<T>) => db.run(id, () => withTx(db, fn));
  const addUser = (id: string, username: string, email: string, kind = "email") =>
    as(id, (tx) =>
      tx.query(
        "INSERT INTO users (email, name, username, auth_kind) VALUES ($1, $2::text, $2::citext, $3)",
        [email, username, kind],
      ),
    );
  const setSlug = (id: string, slug: string) =>
    as(id, (tx) => tx.query("UPDATE organisation_profile SET slug = $1", [slug]));
  const taken = { code: "23505" };

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
    await installShared(owner, name);
    for (const id of [a, b]) await as(id, initialiseWorkspace);
  });
  afterAll(async () => {
    await Promise.all([owner.end(), runtime.end()]);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`DROP ROLE IF EXISTS ${name}`);
    await admin.end();
  });

  it("protects every application table, including ones added later", async () => {
    const { rows } = await owner.query(
      `SELECT c.relname FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
        AND c.relname<>'schema_migrations' AND NOT (c.relrowsecurity AND EXISTS (
          SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='workspace_only'))`,
    );
    expect(rows).toEqual([]);
  });

  it("holds several members in one workspace and hides them from the others", async () => {
    await addUser(a, "ada", "ada@one.test");
    await addUser(a, "alan", "alan@one.test");
    await addUser(b, "bob", "bob@two.test");
    const names = (id: string) =>
      as(id, async (tx) =>
        (await tx.query("SELECT username FROM users ORDER BY username")).rows.map(
          (r) => r.username,
        ),
      );
    expect(await names(a)).toEqual(["ada", "alan"]);
    expect(await names(b)).toEqual(["bob"]);
    expect((await runtime.query("SELECT 1 FROM users")).rowCount).toBe(0);
  });

  it("lets each organisation choose its own team, form and group names", async () => {
    for (const id of [a, b])
      await as(id, async (tx) => {
        await tx.query("INSERT INTO teams (slug, name) VALUES ('sales', 'Sales')");
        await tx.query("INSERT INTO scim_groups (display_name) VALUES ('Everyone')");
      });
    await expect(
      as(a, (tx) => tx.query("INSERT INTO teams (slug, name) VALUES ('sales', 'Again')")),
    ).rejects.toMatchObject(taken);
  });

  it("does not let a customer's identity provider reserve or capture an outside address", async () => {
    await addUser(a, "claimed", "victim@example.test", "sso");
    expect(await db.resolve("email", "victim@example.test")).toBeNull();
    await addUser(b, "victim", "victim@example.test");
    expect(await db.resolve("email", "victim@example.test")).toBe(b);
    await expect(
      as(a, (tx) =>
        tx.query("UPDATE users SET auth_kind='email' WHERE email='victim@example.test'"),
      ),
    ).rejects.toMatchObject(taken);
  });

  it("gives a public name to one person or organisation, also under concurrency", async () => {
    await setSlug(a, "acme");
    expect(await db.resolve("organisation", "ACME")).toBe(a);
    expect(await db.resolve("username", "acme")).toBeNull();
    await expect(addUser(b, "acme", "acme@two.test")).rejects.toMatchObject(taken);
    await expect(setSlug(b, "ada")).rejects.toMatchObject(taken);
    const race = await Promise.allSettled([
      setSlug(b, "contested"),
      addUser(a, "contested", "contested@one.test"),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await setSlug(a, "acme-two");
    expect(await db.resolve("organisation", "acme")).toBeNull();
    await addUser(b, "acme", "acme@two.test");
    expect(await db.resolve("username", "acme")).toBe(b);
  });

  it("keeps the name registry out of reach of the application role", async () => {
    await expect(runtime.query("SELECT * FROM marscal_shared.public_names")).rejects.toMatchObject({
      code: "42501",
    });
  });
});
