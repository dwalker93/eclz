/**
 * Message order on a real PostgreSQL server: two senders in one conversation take turns, so no two messages share a time.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres bun test --timeout 60000 test/message-order.pg.test.ts
 * Without the conversation lock, both senders read the same latest time and are stamped alike.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createAccessControlService, createMessageService } from "../src"
import { createPgScenario, pgUrl } from "./pg-fixture"

type Scenario = Awaited<ReturnType<typeof createPgScenario>>

describe.skipIf(!pgUrl)("message order (real PostgreSQL)", () => {
  let s: Scenario
  beforeAll(async () => {
    s = await createPgScenario("msg_order")
  })
  afterAll(async () => {
    await s?.close()
  })

  test("messages sent at the same moment are stamped one after another", async () => {
    const person = (email: string) => s.id(`INSERT INTO "user" (email, name, status) VALUES ($1, $1, 'active')`, [email])
    const root = await person(`order-${crypto.randomUUID()}@example.com`)
    const other = await person(`order-${crypto.randomUUID()}@example.com`)
    const acl = createAccessControlService(s.db)
    await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
    await acl.assignRole({ userId: other, roleName: "root_admin", actor: root })
    const at = new Date("2026-11-18T00:00:00Z")
    const service = createMessageService(s.db, { now: () => at })
    const { id } = await service.create({ actor: root, subject: "Same moment", participantIds: [other], body: "first" })
    // Each insert is held open, so senders that did not take turns would overlap.
    await s.q(`CREATE FUNCTION hold_message() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.2); RETURN NEW; END $$`)
    await s.q(`CREATE TRIGGER hold_message BEFORE INSERT ON message FOR EACH ROW EXECUTE FUNCTION hold_message()`)
    await Promise.all([root, other, root, other].map((actor) => service.send({ actor, id, body: "again" })))
    const [row] = await s.q(`SELECT count(*)::int AS n, count(DISTINCT sent_at)::int AS d FROM message WHERE thread_id = $1`, [id])
    expect(row).toEqual({ n: 5, d: 5 })
  })
})
