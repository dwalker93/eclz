/**
 * Two saves of the settings from the same old copy, on a real PostgreSQL server. `update` takes the organization row's lock before it compares the values the
 * caller loaded with the stored ones, so a save that waited on another one is compared with the value that save left, not with the one it read first.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/organization-update.pg.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { createOrganizationService } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("organization settings, concurrent saves (real PostgreSQL)", () => {
  let s: Scenario
  beforeAll(async () => {
    s = await createPgScenario("orgupdate")
    await s.q(`UPDATE organization SET overdue_grace_days = 7`)
  })
  afterAll(async () => {
    await s?.close()
  })

  test("a save that waits for another change of the same field is refused as stale once the other commits, and the other value stays", async () => {
    const svc = createOrganizationService(s.db)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    // Another save, part-way: it has the row locked and has already written 9.
    const other = s.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM organization FOR UPDATE`)
      await tx.execute(sql`UPDATE organization SET overdue_grace_days = 9`)
      locked()
      await gate
    })
    let settled = false
    let mine: Promise<string> | undefined
    try {
      await Promise.race([held, other])
      mine = svc
        .update({ actor: s.root, changes: { overdueGraceDays: 12 }, expected: { overdueGraceDays: 7 } })
        .then(
          () => "saved",
          (e) => (e as { code?: string }).code ?? "error"
        )
        .finally(() => (settled = true))
      await new Promise((r) => setTimeout(r, 400))
      expect(settled).toBe(false)
      release()
      await other
      expect(await mine).toBe("settings_changed")
      expect(Number((await s.q(`SELECT overdue_grace_days FROM organization`))[0]!.overdue_grace_days)).toBe(9)
    } finally {
      // A failed assertion must not leave the held transaction open or the save waiting on it.
      release()
      await Promise.allSettled([other, mine])
    }
  })
})
