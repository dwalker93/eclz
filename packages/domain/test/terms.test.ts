/**
 * Terms: the all-branches permission, the one current term and its swap, the date lock once a per-term fee has been billed, the audit rows,
 * and what the list shows (phase from the organization's date, course counts in the caller's branches).
 */
import { afterAll, describe, test } from "bun:test"
import {
  createAccessControlService,
  createBranchService,
  createSubjectService,
  createTermService,
} from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const acl = createAccessControlService(db)
const terms = createTermService(db, {
  now: () => new Date("2027-04-10T08:00:00Z"),
})
const branches = createBranchService(db)
const subjects = createSubjectService(db)
const newUser = () =>
  id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [
    `t${Math.random().toString(36).slice(2)}@example.com`,
  ])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
await q(
  `INSERT INTO role (name, description) VALUES ('term_manager', 'custom')`
)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'term_manager' AND p.code = 'courses.manage'`
)
const bA = (await branches.create({ actor: root, name: "Term A" })).id
const bB = (await branches.create({ actor: root, name: "Term B" })).id
const branchManager = await newUser()
await acl.assignRole({
  userId: branchManager,
  roleName: "term_manager",
  branchId: bA,
  actor: root,
})
const counselorA = await newUser()
await acl.assignRole({
  userId: counselorA,
  roleName: "student_counselor",
  branchId: bA,
  actor: root,
})
const subj = await subjects.create({
  actor: root,
  name: "Term subject",
  code: "ts",
})
const audits = async (action: string, entityId?: string) =>
  Number(
    (
      await q(
        `SELECT count(*)::int AS c FROM audit_log WHERE action = $1 AND ($2::text IS NULL OR entity_id::text = $2)`,
        [action, entityId ?? null]
      )
    )[0]!.c
  )

const t1 = await terms.create({
  actor: root,
  name: "  Term   1 ",
  startsOn: "2027-01-01",
  endsOn: "2027-03-31",
})
const t2 = await terms.create({
  actor: root,
  name: "Term 2",
  startsOn: "2027-04-01",
  endsOn: "2027-06-30",
  isCurrent: true,
})
const t3 = await terms.create({
  actor: root,
  name: "Term 3",
  startsOn: "2027-07-01",
  endsOn: "2027-09-30",
})

const mkCourse = (branchId: string, termId: string, status = "active") =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, status, term_id) VALUES ($1, $2, $3, 'class', $4, $5)`,
    [
      subj.id,
      branchId,
      `C${Math.random().toString(36).slice(2)}`,
      status,
      termId,
    ]
  )

describe("creating", () => {
  test("a name is tidied, dates must be real and ordered, and the phase follows the organization's date", async () => {
    eq(t1.name, "Term 1")
    eq([t1.phase, t2.phase, t3.phase], ["ended", "running", "upcoming"])
    // The organization's date is 2027-04-10: a term is still running on its last day and upcoming until its first.
    eq(
      (
        await terms.create({
          actor: root,
          name: "Last day today",
          startsOn: "2027-04-01",
          endsOn: "2027-04-10",
        })
      ).phase,
      "running"
    )
    eq(
      (
        await terms.create({
          actor: root,
          name: "First day tomorrow",
          startsOn: "2027-04-11",
          endsOn: "2027-04-20",
        })
      ).phase,
      "upcoming"
    )
    await fails("invalid_input", () =>
      terms.create({
        actor: root,
        name: "",
        startsOn: "2027-01-01",
        endsOn: "2027-02-01",
      })
    )
    await fails("invalid_input", () =>
      terms.create({
        actor: root,
        name: "x".repeat(121),
        startsOn: "2027-01-01",
        endsOn: "2027-02-01",
      })
    )
    await fails("invalid_input", () =>
      terms.create({
        actor: root,
        name: "Bad",
        startsOn: "2027-02-30",
        endsOn: "2027-03-01",
      })
    )
    await fails("invalid_input", () =>
      terms.create({
        actor: root,
        name: "Bad",
        startsOn: "2027-03-02",
        endsOn: "2027-03-01",
      })
    )
    eq(
      (
        await terms.create({
          actor: root,
          name: "One day",
          startsOn: "2028-01-01",
          endsOn: "2028-01-01",
        })
      ).phase,
      "upcoming"
    )
    eq(await audits("term.create", t1.id), 1)
  })

  test("only an all-branches courses.manage may add or change; a branch manager and a counselor may not, both may read", async () => {
    await fails("forbidden", () =>
      terms.create({
        actor: branchManager,
        name: "No",
        startsOn: "2029-01-01",
        endsOn: "2029-02-01",
      })
    )
    await fails("forbidden", () =>
      terms.update({ actor: branchManager, termId: t1.id, name: "No" })
    )
    await fails("forbidden", () =>
      terms.create({
        actor: counselorA,
        name: "No",
        startsOn: "2029-01-01",
        endsOn: "2029-02-01",
      })
    )
    eq(
      (await terms.list({ actor: counselorA })).some((t) => t.id === t1.id),
      true
    )
    await fails("forbidden", async () => terms.list({ actor: await newUser() }))
  })

  test("names may repeat and terms may overlap", async () => {
    const a = await terms.create({
      actor: root,
      name: "Twin",
      startsOn: "2030-01-01",
      endsOn: "2030-06-30",
    })
    const b = await terms.create({
      actor: root,
      name: "Twin",
      startsOn: "2030-03-01",
      endsOn: "2030-09-30",
    })
    eq(a.id === b.id, false)
  })
})

describe("the current term", () => {
  test("making one current clears the previous, with an audit row for each; clearing leaves none", async () => {
    const before = await audits("term.update")
    const r = await terms.update({
      actor: root,
      termId: t3.id,
      isCurrent: true,
    })
    eq(r.isCurrent, true)
    const all = await terms.list({ actor: root })
    eq(
      all.filter((t) => t.isCurrent).map((t) => t.id),
      [t3.id]
    )
    eq((await audits("term.update")) - before, 2)
    eq((await audits("term.update", t2.id)) >= 1, true)
    const cleared = await terms.update({
      actor: root,
      termId: t3.id,
      isCurrent: false,
    })
    eq(cleared.isCurrent, false)
    eq((await terms.list({ actor: root })).filter((t) => t.isCurrent).length, 0)
    const created = await terms.create({
      actor: root,
      name: "Fresh",
      startsOn: "2031-01-01",
      endsOn: "2031-03-01",
      isCurrent: true,
    })
    eq(
      (await terms.list({ actor: root }))
        .filter((t) => t.isCurrent)
        .map((t) => t.id),
      [created.id]
    )
  })

  test("creating a term as current replaces the existing current one", async () => {
    const before = await terms.create({
      actor: root,
      name: "Holder",
      startsOn: "2039-01-01",
      endsOn: "2039-02-01",
      isCurrent: true,
    })
    const next = await terms.create({
      actor: root,
      name: "Taker",
      startsOn: "2039-03-01",
      endsOn: "2039-04-01",
      isCurrent: true,
    })
    eq(
      (await terms.list({ actor: root }))
        .filter((t) => t.isCurrent)
        .map((t) => t.id),
      [next.id]
    )
    eq(await audits("term.update", before.id), 1)
  })

  test("two concurrent swaps end with exactly one current term", async () => {
    const a = await terms.create({
      actor: root,
      name: "Race A",
      startsOn: "2032-01-01",
      endsOn: "2032-02-01",
    })
    const b = await terms.create({
      actor: root,
      name: "Race B",
      startsOn: "2032-03-01",
      endsOn: "2032-04-01",
    })
    // Both calls must succeed. The row-lock behavior across connections is checked on a real server (term-current.pg.test.ts), not here.
    await Promise.all([
      terms.update({ actor: root, termId: a.id, isCurrent: true }),
      terms.update({ actor: root, termId: b.id, isCurrent: true }),
    ])
    const current = (await terms.list({ actor: root })).filter(
      (t) => t.isCurrent
    )
    eq(current.length, 1)
    eq([a.id, b.id].includes(current[0]!.id), true)
  })
})

describe("updating", () => {
  test("a field left out stays, a no-change update writes no audit row, an unknown term is not found", async () => {
    const t = await terms.create({
      actor: root,
      name: "Edit me",
      startsOn: "2033-01-01",
      endsOn: "2033-03-31",
    })
    const r = await terms.update({ actor: root, termId: t.id, name: "Edited" })
    eq([r.name, r.startsOn, r.endsOn], ["Edited", "2033-01-01", "2033-03-31"])
    const n = await audits("term.update", t.id)
    await terms.update({
      actor: root,
      termId: t.id,
      name: "Edited",
      startsOn: "2033-01-01",
      isCurrent: false,
    })
    eq(await audits("term.update", t.id), n)
    await fails("not_found", () =>
      terms.update({
        actor: root,
        termId: "00000000-0000-4000-8000-000000000000",
        name: "x",
      })
    )
  })

  test("the merged dates must stay ordered", async () => {
    const t = await terms.create({
      actor: root,
      name: "Order",
      startsOn: "2034-02-01",
      endsOn: "2034-03-01",
    })
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, startsOn: "2034-03-02" })
    )
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, endsOn: "2034-01-31" })
    )
    eq(
      (
        await terms.update({
          actor: root,
          termId: t.id,
          startsOn: "2034-01-01",
          endsOn: "2034-04-01",
        })
      ).startsOn,
      "2034-01-01"
    )
  })
})

describe("the date lock", () => {
  const billTerm = async (
    termId: string,
    o: { freq?: string; cancelled?: boolean; kind?: string } = {}
  ) => {
    const c = await mkCourse(bA, termId)
    const fee = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,'Fee',true,'recurring',$3)`,
      [bA, c, o.freq ?? "per_term"]
    )
    const s = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
      [`TM-${Math.random().toString(36).slice(2)}`]
    )
    const enr = await id(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1,$2,$3,'active')`,
      [c, s, fee]
    )
    const inv = await id(
      `INSERT INTO invoice (student_id, branch_id, due_date, subtotal, total) VALUES ($1,$2,'2099-01-01',100,100)`,
      [s, bA]
    )
    await q(
      `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, period_start, period_end, cancelled_at) VALUES ($1,'recurring_fee',100,$2,$3,'2027-01-01','2027-04-01',${o.cancelled ? "now()" : "NULL"})`,
      [inv, enr, fee]
    )
  }

  test("a billed per-term fee locks the dates, not the name or the current flag", async () => {
    const t = await terms.create({
      actor: root,
      name: "Billed",
      startsOn: "2035-01-01",
      endsOn: "2035-03-31",
    })
    eq(t.datesLocked, false)
    await billTerm(t.id)
    eq(
      (await terms.list({ actor: root })).find((x) => x.id === t.id)!
        .datesLocked,
      true
    )
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, startsOn: "2035-01-02" })
    )
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, endsOn: "2035-04-30" })
    )
    eq(
      (
        await terms.update({
          actor: root,
          termId: t.id,
          name: "Billed renamed",
          isCurrent: true,
        })
      ).name,
      "Billed renamed"
    )
    // Sending the dates it already has is not a change.
    eq(
      (
        await terms.update({
          actor: root,
          termId: t.id,
          startsOn: "2035-01-01",
          endsOn: "2035-03-31",
        })
      ).datesLocked,
      true
    )
  })

  test("monthly billing and a cancelled invoice item do not lock", async () => {
    const m = await terms.create({
      actor: root,
      name: "Monthly only",
      startsOn: "2036-01-01",
      endsOn: "2036-03-31",
    })
    await billTerm(m.id, { freq: "monthly" })
    eq(
      (await terms.list({ actor: root })).find((x) => x.id === m.id)!
        .datesLocked,
      false
    )
    eq(
      (
        await terms.update({
          actor: root,
          termId: m.id,
          startsOn: "2036-01-05",
        })
      ).startsOn,
      "2036-01-05"
    )
    const c = await terms.create({
      actor: root,
      name: "Cancelled",
      startsOn: "2037-01-01",
      endsOn: "2037-03-31",
    })
    await billTerm(c.id, { cancelled: true })
    eq(
      (await terms.list({ actor: root })).find((x) => x.id === c.id)!
        .datesLocked,
      false
    )
    eq(
      (await terms.update({ actor: root, termId: c.id, endsOn: "2037-04-30" }))
        .endsOn,
      "2037-04-30"
    )
  })
})

describe("course counts", () => {
  test("archived courses do not count, and a branch user sees only their branch's courses", async () => {
    const t = await terms.create({
      actor: root,
      name: "Counted",
      startsOn: "2038-01-01",
      endsOn: "2038-03-31",
    })
    await mkCourse(bA, t.id)
    await mkCourse(bA, t.id, "draft")
    await mkCourse(bB, t.id)
    await mkCourse(bA, t.id, "archived")
    eq(
      (await terms.list({ actor: root })).find((x) => x.id === t.id)!
        .courseCount,
      3
    )
    eq(
      (await terms.list({ actor: counselorA })).find((x) => x.id === t.id)!
        .courseCount,
      2
    )
  })
})

describe("moving the first day of a term that has per-term fees in use", () => {
  test("the new first day must still have a rate, or the move is refused", async () => {
    const t = await terms.create({
      actor: root,
      name: "Rate cover",
      startsOn: "2027-03-01",
      endsOn: "2027-06-30",
    })
    const c = await mkCourse(bA, t.id)
    const fee = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,'Fee',true,'recurring','per_term')`,
      [bA, c]
    )
    await q(
      `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 100, '2027-03-01')`,
      [fee]
    )
    const stu = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
      [`TM-${Math.random().toString(36).slice(2)}`]
    )
    await q(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1,$2,$3,'active')`,
      [c, stu, fee]
    )
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, startsOn: "2027-02-15" })
    )
    eq(
      (
        await terms.update({
          actor: root,
          termId: t.id,
          startsOn: "2027-03-05",
        })
      ).startsOn,
      "2027-03-05"
    )
    // A fee nobody is enrolled in does not hold the term.
    await q(`UPDATE enrollment SET status = 'dropped' WHERE course_id = $1`, [
      c,
    ])
    eq(
      (
        await terms.update({
          actor: root,
          termId: t.id,
          startsOn: "2027-02-15",
        })
      ).startsOn,
      "2027-02-15"
    )
  })
  test("an enrolment whose access has ended by the new first day does not need a rate there", async () => {
    const t = await terms.create({
      actor: root,
      name: "Access end",
      startsOn: "2027-03-01",
      endsOn: "2027-06-30",
    })
    const c = await mkCourse(bA, t.id)
    const [g0, g1] = (await q(
      `SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`
    )) as { id: string }[]
    const fee = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,'Fee',true,'recurring','per_term')`,
      [bA, c]
    )
    // Only grade g0 has a rate. An enrolment pinned to g1 has none on any day.
    await q(
      `INSERT INTO fee_rate (fee_structure_id, grade_level_id, amount, effective_from) VALUES ($1, $2, 100, '2027-03-01')`,
      [fee, g0!.id]
    )
    const pupil = () =>
      id(
        `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
        [`TA-${Math.random().toString(36).slice(2)}`]
      )
    await q(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status, billing_grade_level_id) VALUES ($1,$2,$3,'active',$4)`,
      [c, await pupil(), fee, g0!.id]
    )
    // Completed by a promotion, access ending on 2027-03-03, pinned to the grade with no rate.
    await q(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status, end_reason, access_starts_on, access_ends_on, billing_grade_level_id) VALUES ($1,$2,$3,'completed','promoted','2027-01-01','2027-03-03',$4)`,
      [c, await pupil(), fee, g1!.id]
    )
    // Its access runs past 2027-03-02, so billing would bill it for a term starting then, and it has no rate: refused.
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: t.id, startsOn: "2027-03-02" })
    )
    // A first day on its access end is a period billing skips for it, so only the enrolment that is billed needs a rate: allowed.
    await q(`UPDATE enrollment SET access_ends_on = '2027-03-02' WHERE end_reason = 'promoted' AND fee_structure_id = $1`, [fee])
    eq(
      (await terms.update({ actor: root, termId: t.id, startsOn: "2027-03-02" }))
        .startsOn,
      "2027-03-02"
    )
  })
})
