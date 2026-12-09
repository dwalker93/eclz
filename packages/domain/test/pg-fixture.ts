import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { createDb } from "@workspace/db/client"
import { seedDefaults } from "@workspace/db/seed"
import { createAccessControlService, type Db } from "../src"

/**
 * A throwaway database on a real PostgreSQL server for the `*.pg.test.ts` files (PGlite has one connection and cannot race).
 * `url` is TEST_DATABASE_URL; each call creates its own database, applies every migration, runs the provisioning seed and adds a root admin.
 * Call `close()` in `afterAll`; it drops the database.
 */
export const pgUrl = process.env.TEST_DATABASE_URL

const dir = resolve(import.meta.dir, "../../db/drizzle")
const tags = (
  JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string }[]
  }
).entries.map((e) => e.tag)

type Sql = ReturnType<typeof createDb>["client"]
export type Row = Record<string, unknown>

export async function createPgScenario(label: string) {
  const name = `eclz_${label}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`
  const admin: Sql = createDb(pgUrl!).client
  await admin.unsafe(`CREATE DATABASE ${name}`)
  const target = new URL(pgUrl!)
  target.pathname = `/${name}`
  const created = createDb(target.toString())
  const sql = created.client
  const db = created.db as unknown as Db
  const close = async () => {
    await sql.end({ timeout: 5 }).catch(() => {})
    await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    await admin.end({ timeout: 5 })
  }
  try {
    for (const t of tags)
      await sql.unsafe(readFileSync(join(dir, `${t}.sql`), "utf8"))
    await seedDefaults(db, {
      organizationName: "Test Institute",
      type: "institution",
    })
    const [u] =
      await sql`INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active') RETURNING id`
    const root = u!.id as string
    await createAccessControlService(db).assignRole({
      userId: root,
      roleName: "root_admin",
      actor: root,
    })
    const q = async (text: string, params: unknown[] = []) =>
      (await sql.unsafe(text, params as never[])) as unknown as Row[]
    const id = async (text: string, params: unknown[] = []) =>
      String((await q(text + " RETURNING id", params))[0]!.id)
    return { db, sql, q, id, root, close }
  } catch (e) {
    await close().catch(() => {})
    throw e
  }
}
