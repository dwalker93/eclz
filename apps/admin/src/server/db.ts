import { createDb } from "@workspace/db/client"
import type { Db } from "@workspace/domain"

const g = globalThis as { __smsDb?: { url: string; db: Db } }

/**
 * One database client per server instance, shared by the API and the job routes. Kept on `globalThis` so that dev-mode reloads do not open a new pool each time.
 * `DATABASE_URL` is the pooled connection string.
 */
export function getDb(url: string | undefined = process.env.DATABASE_URL): Db {
  if (!url) throw new Error("DATABASE_URL must be set")
  if (g.__smsDb?.url !== url) g.__smsDb = { url, db: createDb(url).db as unknown as Db }
  return g.__smsDb.db
}
