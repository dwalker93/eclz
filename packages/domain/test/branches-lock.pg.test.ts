/**
 * The branch directory lock (7004), on a real PostgreSQL server (PGlite has one connection and cannot race). Runs only when TEST_DATABASE_URL is set:
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5544/postgres bun test --timeout 60000 test/branches-lock.pg.test.ts
 *
 * Two changes of the default read the current default and then write; without the lock the second one does not see the first one's change (a row the
 * first just un-defaulted no longer matches the second's `is_default` read) and ends in the one-default unique index as a raw database error.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDb } from "@workspace/db/client";
import { seedDefaults } from "@workspace/db/seed";
import { createAccessControlService, createBranchService, type Db } from "../src";

const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dir, "../../db/drizzle");
const tags = (JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);

describe.skipIf(!url)("branch directory lock (real PostgreSQL)", () => {
  const dbName = `eclz_branchlock_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  type Sql = ReturnType<typeof createDb>["client"];
  let admin: Sql;
  let sql: Sql;
  let db: Db;
  let root = "";

  beforeAll(async () => {
    admin = createDb(url!).client;
    await admin.unsafe(`CREATE DATABASE ${dbName}`);
    const target = new URL(url!);
    target.pathname = `/${dbName}`;
    const created = createDb(target.toString());
    sql = created.client;
    db = created.db as unknown as Db;
    for (const t of tags) await sql.unsafe(readFileSync(join(dir, `${t}.sql`), "utf8"));
    await seedDefaults(db, { organizationName: "Test Institute", type: "institution" });
    const [u] = await sql`INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active') RETURNING id`;
    root = u!.id as string;
    await createAccessControlService(db).assignRole({ userId: root, roleName: "root_admin", actor: root });
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    await admin?.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end({ timeout: 5 });
  });

  const defaults = async () => (await sql`SELECT id FROM branch WHERE is_default`).length;

  test("several branches created as the default at the same moment all succeed and exactly one is the default", async () => {
    const branches = createBranchService(db);
    for (let round = 0; round < 3; round++) {
      const made = await Promise.allSettled([0, 1, 2, 3].map((i) => branches.create({ actor: root, name: `Round ${round} branch ${i}`, isDefault: true })));
      expect(made.map((m) => m.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
      expect(await defaults()).toBe(1);
    }
  });

  test("setDefault racing a create-as-default leaves exactly one default and no raw database error", async () => {
    const branches = createBranchService(db);
    const [a, b] = await Promise.all([branches.create({ actor: root, name: "Race A" }), branches.create({ actor: root, name: "Race B" })]);
    for (let round = 0; round < 3; round++) {
      const made = await Promise.allSettled([
        branches.setDefault({ actor: root, branchId: a.id }),
        branches.setDefault({ actor: root, branchId: b.id }),
        branches.create({ actor: root, name: `Raced ${round}`, isDefault: true }),
      ]);
      expect(made.map((m) => m.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      expect(await defaults()).toBe(1);
    }
  });

  test("two creates of the same name in different case: one wins, the other is the ordinary refusal", async () => {
    const branches = createBranchService(db);
    const made = await Promise.allSettled([branches.create({ actor: root, name: "Matara" }), branches.create({ actor: root, name: "MATARA" })]);
    expect(made.filter((m) => m.status === "fulfilled").length).toBe(1);
    const lost = made.find((m) => m.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as { code?: string }).code).toBe("invalid_input");
  });
});
