/**
 * The upload locks (7030 per ticket, 7031 per person's slips), on a real PostgreSQL server: PGlite runs one transaction at a time, so it cannot
 * show that two instances of the app completing uploads wait for each other. Runs only when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDb } from "@workspace/db/client";
import { seedDefaults } from "@workspace/db/seed";
import { createAccessControlService, type Db } from "@workspace/domain";
import { createUploads } from "../src/files";
import type { FileStore } from "../src/storage";

const url = process.env.TEST_DATABASE_URL;
const dir = resolve(import.meta.dir, "../../db/drizzle");
const tags = (JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);

describe.skipIf(!url)("upload completions that overlap (real PostgreSQL)", () => {
  const dbName = `eclz_uploadlock_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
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

  const pdf = new TextEncoder().encode("%PDF-1.7 x");
  /** Storage that always has the file, and takes a moment over each copy so that completions overlap. */
  let copies = 0;
  const store: FileStore = {
    putUrl: async () => "put",
    getUrl: async () => "get",
    copy: async () => {
      copies++;
      await Bun.sleep(100);
      return true;
    },
    size: async () => pdf.length,
    read: async () => pdf,
    remove: async () => {},
  };

  test("one ticket completed at once is copied once and gives one file", async () => {
    const uploads = createUploads({ db, store, key: "secret" });
    const { token } = await uploads.start({ user: root, purpose: "content", type: "application/pdf", size: pdf.length });
    copies = 0;
    const done = await Promise.all([1, 2, 3, 4].map(() => uploads.finish({ user: root, token })));
    expect(new Set(done.map((d) => d.fileId)).size).toBe(1);
    expect(copies).toBe(1);
  });

  test("slips completed at once stop at the limit", async () => {
    const uploads = createUploads({ db, store, key: "secret" });
    const [u] = await sql`INSERT INTO "user" (email, status) VALUES ('slips@example.com', 'active') RETURNING id`;
    const user = u!.id as string;
    await sql`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('UL-1', 'Pupil', '2010-01-01', ${user})`;
    const tickets: { token: string }[] = [];
    for (let i = 0; i < 14; i++) tickets.push(await uploads.start({ user, purpose: "payment_slip", type: "application/pdf", size: pdf.length }));
    // Eight first, so that the rest overlap right at the limit.
    for (const t of tickets.slice(0, 8)) await uploads.finish({ user, token: t.token });
    const done = await Promise.allSettled(tickets.slice(8).map((t) => uploads.finish({ user, token: t.token })));
    expect(done.filter((d) => d.status === "fulfilled").length).toBe(2);
    const [n] = await sql`SELECT count(*)::int AS n FROM file WHERE uploaded_by = ${user}`;
    expect(n!.n).toBe(10);
  });
});
