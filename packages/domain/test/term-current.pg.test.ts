/**
 * Concurrent current-term changes on a real PostgreSQL server (lock 7005): several terms made current at the same moment leave exactly one current term
 * and every call succeeds. Without the lock, two calls each clear the others and set their own, and the one-current-term index rejects one as a raw error.
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/term-current.pg.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createTermService } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("current term (real PostgreSQL)", () => {
  let s: Scenario
  let terms: ReturnType<typeof createTermService>

  beforeAll(async () => {
    s = await createPgScenario("terms")
    terms = createTermService(s.db)
  })
  afterAll(async () => {
    await s?.close()
  })

  test("terms made current at once: all succeed and exactly one is current", async () => {
    for (let round = 0; round < 4; round++) {
      const ids = await Promise.all(
        [1, 2, 3, 4].map((i) =>
          s.id(
            `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2027-01-01', '2027-12-31')`,
            [`R${round} T${i}`]
          )
        )
      )
      const r = await Promise.allSettled(
        ids.map((termId) =>
          terms.update({ actor: s.root, termId, isCurrent: true })
        )
      )
      expect(r.map((x) => x.status)).toEqual(Array(4).fill("fulfilled"))
      const cur = await s.q(`SELECT id FROM academic_term WHERE is_current`)
      expect(cur.length).toBe(1)
      expect(ids).toContain(String(cur[0]!.id))
    }
  })
})
