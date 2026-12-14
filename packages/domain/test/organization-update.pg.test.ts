/**
 * Two saves of the settings from the same old copy, on a real PostgreSQL server. `update` takes the organization row's lock before it compares the values the
 * caller loaded with the stored ones, so a save that waited on another one is compared with the value that save left, not with the one it read first.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/organization-update.pg.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { createOrganizationService } from "../src"
import { todayForBilling } from "../src/lookups"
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

  test("a transaction about to write an invoice waits for a zone save in progress and then reads the zone that save left", async () => {
    await s.q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    const saving = s.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM organization FOR UPDATE`)
      await tx.execute(sql`UPDATE organization SET timezone = 'UTC'`)
      locked()
      await gate
    })
    let settled = false
    let day: Promise<string> | undefined
    try {
      await Promise.race([held, saving])
      // 20:00 UTC on 10 March: the 10th in UTC, the 11th in Colombo
      day = s.db
        .transaction((tx) => todayForBilling(tx, new Date("2027-03-10T20:00:00Z")))
        .finally(() => (settled = true))
      await new Promise((r) => setTimeout(r, 400))
      expect(settled).toBe(false)
      release()
      await saving
      expect(await day).toBe("2027-03-10")
    } finally {
      release()
      await Promise.allSettled([saving, day])
    }
  })

  test("a zone save waits for a transaction that has read the zone to write an invoice, and is then decided by what that left", async () => {
    await s.q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
    const svc = createOrganizationService(s.db)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    const billing = s.db.transaction(async (tx) => {
      expect(await todayForBilling(tx, new Date("2027-03-10T20:00:00Z"))).toBe("2027-03-11")
      locked()
      await gate
    })
    let settled = false
    let mine: Promise<string> | undefined
    try {
      await Promise.race([held, billing])
      mine = svc
        .update({ actor: s.root, changes: { timezone: "UTC" }, expected: { timezone: "Asia/Colombo" } })
        .then(
          () => "saved",
          (e) => (e as { code?: string }).code ?? "error"
        )
        .finally(() => (settled = true))
      await new Promise((r) => setTimeout(r, 400))
      expect(settled).toBe(false)
      release()
      await billing
      // nothing was billed in that transaction, so the save goes through once it is done
      expect(await mine).toBe("saved")
    } finally {
      release()
      await Promise.allSettled([billing, mine])
    }
  })

  test("two transactions writing invoices at once do not wait for each other: the zone lock is shared", async () => {
    await s.q(`UPDATE organization SET timezone = 'Asia/Colombo'`)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const held = new Promise<void>((r) => (locked = r))
    const first = s.db.transaction(async (tx) => {
      await todayForBilling(tx, new Date("2027-03-10T20:00:00Z"))
      locked()
      await gate
    })
    try {
      await Promise.race([held, first])
      const second = await Promise.race([
        s.db.transaction((tx) => todayForBilling(tx, new Date("2027-03-10T20:00:00Z"))),
        new Promise<string>((r) => setTimeout(() => r("waited"), 1500)),
      ])
      expect(second).toBe("2027-03-11")
    } finally {
      release()
      await Promise.allSettled([first])
    }
  })
})
