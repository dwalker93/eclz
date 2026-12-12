/**
 * Fee structures: scope and permission, creating (billing type rules, default switching, first rate, installment plans), the billing type lock
 * (D14), dated rates that never overlap (D5), ending and removing rates, installment plans, and the audit rows (J3).
 */
import { afterAll, describe, test } from "bun:test"
import {
  createAccessControlService,
  createBranchService,
  createFeeStructureService,
  createSubjectService,
} from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const clock = new Date("2027-03-01T06:00:00Z")
await q(`UPDATE organization SET timezone = 'UTC'`)
const acl = createAccessControlService(db)
const fees = createFeeStructureService(db, { now: () => clock })
const branches = createBranchService(db)
const subjects = createSubjectService(db)
const newUser = () =>
  id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [
    `f${Math.random().toString(36).slice(2)}@example.com`,
  ])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
await q(`INSERT INTO role (name, description) VALUES ('fee_manager', 'custom')`)
await q(
  `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'fee_manager' AND p.code = 'fees.manage'`
)
const bA = (await branches.create({ actor: root, name: "Fee A" })).id
const bB = (await branches.create({ actor: root, name: "Fee B" })).id
const managerA = await newUser()
await acl.assignRole({
  userId: managerA,
  roleName: "fee_manager",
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
  name: "Fee subject",
  code: "fs",
})
const grades = (await q(
  `SELECT id, name FROM grade_level ORDER BY ordinal LIMIT 3`
)) as { id: string; name: string }[]
const audits = async (action: string, entityId?: string) =>
  Number(
    (
      await q(
        `SELECT count(*)::int AS c FROM audit_log WHERE action = $1 AND ($2::text IS NULL OR entity_id::text = $2)`,
        [action, entityId ?? null]
      )
    )[0]!.c
  )

const mk = (branchId: string, o: { status?: string; grades?: string[] } = {}) =>
  id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, 'class', 'scheduled', $4, true)`,
    [
      subj.id,
      branchId,
      `C${Math.random().toString(36).slice(2)}`,
      o.status ?? "active",
    ]
  ).then(async (cid) => {
    for (const g of o.grades ?? [])
      await q(
        `INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2)`,
        [cid, g]
      )
    return cid
  })
const mkIntake = (courseId: string) =>
  id(
    `INSERT INTO intake (course_id, name, starts_on) VALUES ($1, $2, '2027-04-01')`,
    [courseId, `I${Math.random().toString(36).slice(2)}`]
  )
const enrol = async (
  courseId: string,
  feeStructureId: string,
  status = "active"
) => {
  const sid = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
    [`FS-${Math.random().toString(36).slice(2)}`]
  )
  await q(
    `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, $4)`,
    [courseId, sid, feeStructureId, status]
  )
}
const monthly = (courseId: string, extra: Record<string, unknown> = {}) => ({
  actor: root,
  courseId,
  name: "Monthly fee",
  billingType: "recurring",
  frequency: "monthly",
  rate: { amount: "1500.00" },
  ...extra,
})
const pkg = (courseId: string, extra: Record<string, unknown> = {}) => ({
  actor: root,
  courseId,
  name: "Package",
  billingType: "one_time_package",
  rate: { amount: "45000" },
  ...extra,
})

const courseA = await mk(bA, { grades: [grades[0]!.id, grades[1]!.id] })
const courseB = await mk(bB)

describe("creating", () => {
  test("a recurring fee gets its first rate (all grades, today) and an audit trail", async () => {
    const r = await fees.create(monthly(courseA, { name: "  Monthly   fee " }))
    eq(
      [
        r.name,
        r.billingType,
        r.frequency,
        r.isDefault,
        r.isActive,
        r.accessDurationMonths,
        r.overdueGraceDays,
        r.overdueAction,
      ],
      ["Monthly fee", "recurring", "monthly", false, true, null, null, null]
    )
    eq(
      r.rates.map((x) => [
        x.gradeLevelId,
        x.amount,
        x.effectiveFrom,
        x.effectiveTo,
      ]),
      [[null, "1500.00", "2027-03-01", null]]
    )
    eq(
      [r.branch.id, r.course.id, r.intake, r.activeEnrollments],
      [bA, courseA, null, 0]
    )
    eq(
      r.course.grades.map((g) => g.id),
      [grades[0]!.id, grades[1]!.id]
    )
    eq(await audits("fee_structure.create", r.id), 1)
    eq(await audits("fee_rate.create", r.rates[0]!.id), 1)
  })

  test("a package may have access months, plans, a grade rate and a later start", async () => {
    const r = await fees.create(
      pkg(courseA, {
        accessDurationMonths: 6,
        overdueGraceDays: 10,
        overdueAction: "notify_and_restrict",
        rate: {
          amount: "45000.5",
          gradeLevelId: grades[0]!.id,
          effectiveFrom: "2027-04-01",
        },
        installmentOptions: [
          {
            name: "2 installments",
            installmentCount: 2,
            downPaymentPercent: "50",
            intervalDays: 30,
            surchargePercent: "2.5",
          },
        ],
      })
    )
    eq(
      [
        r.frequency,
        r.accessDurationMonths,
        r.overdueGraceDays,
        r.overdueAction,
      ],
      [null, 6, 10, "notify_and_restrict"]
    )
    eq(
      r.rates.map((x) => [x.gradeLevelId, x.amount, x.effectiveFrom]),
      [[grades[0]!.id, "45000.50", "2027-04-01"]]
    )
    eq(
      r.installmentOptions.map((p) => [
        p.name,
        p.installmentCount,
        p.downPaymentPercent,
        p.intervalDays,
        p.surchargePercent,
        p.isActive,
      ]),
      [["2 installments", 2, "50.00", 30, "2.50", true]]
    )
    eq(
      await audits("installment_option.create", r.installmentOptions[0]!.id),
      1
    )
  })

  test("billing type rules (D4): frequency, access months and plans", async () => {
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { frequency: null }))
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { frequency: "weekly" }))
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { accessDurationMonths: 3 }))
    )
    await fails("invalid_input", () =>
      fees.create(
        monthly(courseA, {
          installmentOptions: [
            { name: "x", installmentCount: 2, intervalDays: 30 },
          ],
        })
      )
    )
    await fails("invalid_input", () =>
      fees.create(pkg(courseA, { frequency: "monthly" }))
    )
    await fails("invalid_input", () =>
      fees.create(pkg(courseA, { billingType: "weekly" }))
    )
    await fails("invalid_input", () =>
      fees.create(pkg(courseA, { accessDurationMonths: 0 }))
    )
    await fails("invalid_input", () =>
      fees.create(pkg(courseA, { accessDurationMonths: 601 }))
    )
  })

  test("input is checked: name, amount, dates, overdue settings, plans", async () => {
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { name: " " }))
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { name: "x".repeat(121) }))
    )
    for (const amount of [
      "0",
      "0.00",
      "-5",
      "12.345",
      "abc",
      "",
      "10000000000",
    ])
      await fails("invalid_input", () =>
        fees.create(monthly(courseA, { rate: { amount } }))
      )
    await fails("invalid_input", () =>
      fees.create(
        monthly(courseA, { rate: { amount: "1", effectiveFrom: "2027-02-28" } })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        monthly(courseA, { rate: { amount: "1", effectiveFrom: "2027-02-30" } })
      )
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { overdueGraceDays: -1 }))
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { overdueGraceDays: 1.5 }))
    )
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { overdueAction: "ignore" }))
    )
    const plan = {
      name: "P",
      installmentCount: 2,
      downPaymentPercent: "50",
      intervalDays: 30,
      surchargePercent: "0",
    }
    await fails("invalid_input", () =>
      fees.create(
        pkg(courseA, { installmentOptions: [{ ...plan, installmentCount: 1 }] })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        pkg(courseA, {
          installmentOptions: [{ ...plan, downPaymentPercent: "100" }],
        })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        pkg(courseA, { installmentOptions: [{ ...plan, intervalDays: 0 }] })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        pkg(courseA, {
          installmentOptions: [{ ...plan, surchargePercent: "-1" }],
        })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        pkg(courseA, { installmentOptions: [plan, { ...plan, name: " P " }] })
      )
    )
  })

  test("the course, intake and grade must fit", async () => {
    await fails("invalid_input", () => fees.create(monthly("not-a-uuid")))
    await fails("invalid_input", () =>
      fees.create(monthly("00000000-0000-4000-8000-000000000000"))
    )
    const foreignIntake = await mkIntake(courseB)
    await fails("invalid_input", () =>
      fees.create(monthly(courseA, { intakeId: foreignIntake }))
    )
    await fails("invalid_input", () =>
      fees.create(
        monthly(courseA, {
          rate: { amount: "10", gradeLevelId: grades[2]!.id },
        })
      )
    )
    await fails("invalid_input", () =>
      fees.create(
        monthly(courseB, {
          rate: { amount: "10", gradeLevelId: grades[0]!.id },
        })
      )
    )
    const closed = await mk(bA, { status: "closed" })
    const archived = await mk(bA, { status: "archived" })
    await fails("invalid_input", () => fees.create(monthly(closed)))
    await fails("invalid_input", () => fees.create(monthly(archived)))
    const draft = await mk(bA, { status: "draft" })
    eq((await fees.create(monthly(draft))).course.status, "draft")
  })

  test("a structure limited to an intake records it", async () => {
    const c = await mk(bA)
    const it = await mkIntake(c)
    const r = await fees.create(monthly(c, { intakeId: it }))
    eq(r.intake?.id, it)
  })
})

describe("the default (D1)", () => {
  test("a new default replaces the old one, with an audit row for each", async () => {
    const c = await mk(bA)
    const first = await fees.create(monthly(c, { isDefault: true }))
    eq(first.isDefault, true)
    const second = await fees.create(pkg(c, { isDefault: true }))
    eq(second.isDefault, true)
    const now = (await fees.list({ actor: root })).filter(
      (r) => r.course.id === c
    )
    eq(now.map((r) => [r.id === first.id, r.isDefault]).sort(), [
      [false, true],
      [true, false],
    ])
    eq(await audits("fee_structure.default_change", first.id), 1)
  })

  test("update can switch the default and clear it, and deactivating the default clears it", async () => {
    const c = await mk(bA)
    const a = await fees.create(monthly(c, { isDefault: true }))
    const b = await fees.create(pkg(c))
    eq(
      (
        await fees.update({
          actor: root,
          feeStructureId: b.id,
          isDefault: true,
        })
      ).isDefault,
      true
    )
    eq(
      (await fees.list({ actor: root })).find((r) => r.id === a.id)!.isDefault,
      false
    )
    const off = await fees.update({
      actor: root,
      feeStructureId: b.id,
      isActive: false,
    })
    eq([off.isActive, off.isDefault], [false, false])
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: b.id, isDefault: true })
    )
    const back = await fees.update({
      actor: root,
      feeStructureId: b.id,
      isActive: true,
      isDefault: true,
    })
    eq([back.isActive, back.isDefault], [true, true])
    const cleared = await fees.update({
      actor: root,
      feeStructureId: b.id,
      isDefault: false,
    })
    eq(cleared.isDefault, false)
    eq(
      (await fees.list({ actor: root })).filter(
        (r) => r.course.id === c && r.isDefault
      ).length,
      0
    )
  })

  test("an intake-only structure cannot replace a course-wide default, but can be the default when there is none", async () => {
    const c = await mk(bA)
    const it = await mkIntake(c)
    const wide = await fees.create(monthly(c, { isDefault: true }))
    await fails("invalid_input", () =>
      fees.create(pkg(c, { intakeId: it, isDefault: true }))
    )
    const narrow = await fees.create(pkg(c, { intakeId: it }))
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: narrow.id, isDefault: true })
    )
    await fees.update({
      actor: root,
      feeStructureId: wide.id,
      isDefault: false,
    })
    eq(
      (
        await fees.update({
          actor: root,
          feeStructureId: narrow.id,
          isDefault: true,
        })
      ).isDefault,
      true
    )
  })

  test("a failed create leaves the old default in place", async () => {
    const c = await mk(bA)
    const a = await fees.create(monthly(c, { isDefault: true }))
    await fails("invalid_input", () =>
      fees.create(monthly(c, { isDefault: true, rate: { amount: "0" } }))
    )
    eq(
      (await fees.list({ actor: root })).find((r) => r.id === a.id)!.isDefault,
      true
    )
  })
})

describe("updating", () => {
  test("name and overdue settings change, null clears them, and nothing changed writes no audit row", async () => {
    const c = await mk(bA)
    const s = await fees.create(
      monthly(c, { overdueGraceDays: 7, overdueAction: "notify" })
    )
    const r = await fees.update({
      actor: root,
      feeStructureId: s.id,
      name: " New   name ",
      overdueGraceDays: null,
      overdueAction: "restrict",
    })
    eq(
      [r.name, r.overdueGraceDays, r.overdueAction],
      ["New name", null, "restrict"]
    )
    eq(await audits("fee_structure.update", s.id), 1)
    await fees.update({
      actor: root,
      feeStructureId: s.id,
      name: "New name",
      overdueAction: "restrict",
    })
    await fees.update({ actor: root, feeStructureId: s.id })
    eq(await audits("fee_structure.update", s.id), 1)
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: s.id, name: " " })
    )
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: s.id, overdueAction: "x" })
    )
    await fails("not_found", () =>
      fees.update({
        actor: root,
        feeStructureId: "00000000-0000-4000-8000-000000000000",
        name: "x",
      })
    )
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: "nope", name: "x" })
    )
  })

  test("D14: the billing type and frequency are locked while active enrolments use the structure", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    await enrol(c, s.id)
    await fails("invalid_input", () =>
      fees.update({
        actor: root,
        feeStructureId: s.id,
        billingType: "one_time_package",
      })
    )
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: s.id, frequency: "per_term" })
    )
    // The same values are not a change.
    await fees.update({
      actor: root,
      feeStructureId: s.id,
      billingType: "recurring",
      frequency: "monthly",
      name: "Renamed",
    })
    // Active flag and rest stay editable.
    eq(
      (
        await fees.update({
          actor: root,
          feeStructureId: s.id,
          isActive: false,
        })
      ).isActive,
      false
    )
    eq(
      (await fees.list({ actor: root })).find((r) => r.id === s.id)!
        .activeEnrollments,
      1
    )
  })

  test("an enrolment completed by a promotion is still billed, so it locks the billing type and frequency; one that ended another way does not", async () => {
    const c = await mk(bA)
    // The course has a term, so a per-term fee is allowed on it and the only thing that can refuse the change is the billing lock.
    const termId = await id(
      `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2027-03-01', '2027-06-30')`,
      [`Promoted ${Math.random().toString(36).slice(2)}`]
    )
    await q(`UPDATE course SET term_id = $2 WHERE id = $1`, [c, termId])
    const s = await fees.create(monthly(c))
    await enrol(c, s.id, "dropped")
    await enrol(c, s.id)
    await q(
      `UPDATE enrollment SET status = 'completed', end_reason = 'promoted' WHERE fee_structure_id = $1 AND status = 'active'`,
      [s.id]
    )
    // The refusal is the billing lock, not some other rule (a course without a term, say).
    const why = async (change: Record<string, unknown>) => {
      try {
        await fees.update({ actor: root, feeStructureId: s.id, ...change })
      } catch (e) {
        return (e as Error).message
      }
      return ""
    }
    eq(
      (await why({ billingType: "one_time_package" })).includes(
        "cannot change"
      ),
      true
    )
    const toPerTerm = await why({ frequency: "per_term" })
    eq(toPerTerm.includes("cannot change"), true)
    eq(toPerTerm.includes("belongs to a term"), false)
    await q(
      `UPDATE enrollment SET end_reason = 'dropped' WHERE fee_structure_id = $1 AND status = 'completed'`,
      [s.id]
    )
    eq(
      (await why({ billingType: "one_time_package" })).includes(
        "cannot change"
      ),
      false
    )
  })

  test("an enrolment that is not active does not lock it", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    await enrol(c, s.id, "dropped")
    eq(
      (await fees.list({ actor: root })).find((r) => r.id === s.id)!
        .activeEnrollments,
      0
    )
    const r = await fees.update({
      actor: root,
      feeStructureId: s.id,
      billingType: "one_time_package",
      accessDurationMonths: 3,
    })
    eq(
      [r.billingType, r.frequency, r.accessDurationMonths],
      ["one_time_package", null, 3]
    )
    const back = await fees.update({
      actor: root,
      feeStructureId: s.id,
      billingType: "recurring",
      frequency: "monthly",
    })
    eq(
      [back.billingType, back.frequency, back.accessDurationMonths],
      ["recurring", "monthly", null]
    )
  })

  test("type changes keep D4 and the plan rule", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: s.id, frequency: null })
    )
    await fails("invalid_input", () =>
      fees.update({
        actor: root,
        feeStructureId: s.id,
        accessDurationMonths: 3,
      })
    )
    const p = await fees.create(
      pkg(c, {
        installmentOptions: [
          { name: "Two", installmentCount: 2, intervalDays: 30 },
        ],
      })
    )
    await fails("invalid_input", () =>
      fees.update({
        actor: root,
        feeStructureId: p.id,
        billingType: "recurring",
        frequency: "monthly",
      })
    )
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: p.id, frequency: "monthly" })
    )
    const turned = await fees.update({
      actor: root,
      feeStructureId: s.id,
      billingType: "one_time_package",
    })
    eq([turned.billingType, turned.frequency], ["one_time_package", null])
  })
})

describe("rates (D5)", () => {
  const rateRows = async (structureId: string) =>
    (
      await q(
        `SELECT grade_level_id, amount, effective_from, effective_to FROM fee_rate WHERE fee_structure_id = $1 ORDER BY grade_level_id NULLS FIRST, effective_from`,
        [structureId]
      )
    ).map((r) => [r.grade_level_id, r.amount, r.effective_from, r.effective_to])

  test("a new rate ends the open one on its start day, and is audited", async () => {
    const c = await mk(bA, { grades: [grades[0]!.id] })
    const s = await fees.create(monthly(c))
    const r = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1800",
      effectiveFrom: "2027-05-01",
    })
    eq(await rateRows(s.id), [
      [null, "1500.00", "2027-03-01", "2027-05-01"],
      [null, "1800.00", "2027-05-01", null],
    ])
    eq(r.rates.length, 2)
    eq(await audits("fee_rate.create"), await audits("fee_rate.create"))
    const newRate = r.rates.find((x) => x.amount === "1800.00")!
    eq(await audits("fee_rate.create", newRate.id), 1)
    eq(
      await audits(
        "fee_rate.end",
        r.rates.find((x) => x.amount === "1500.00")!.id
      ),
      1
    )
  })

  test("another grade has its own series and the null grade is its own key", async () => {
    const c = await mk(bA, { grades: [grades[0]!.id, grades[1]!.id] })
    const s = await fees.create(monthly(c))
    await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      gradeLevelId: grades[0]!.id,
      amount: "2000",
      effectiveFrom: "2027-03-01",
    })
    await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      gradeLevelId: grades[1]!.id,
      amount: "2500",
      effectiveFrom: "2027-03-02",
    })
    eq(
      await rateRows(s.id),
      [
        [null, "1500.00", "2027-03-01", null],
        [grades[0]!.id, "2000.00", "2027-03-01", null],
        [grades[1]!.id, "2500.00", "2027-03-02", null],
      ].sort((a, b) =>
        String(a[0] ?? "").localeCompare(String(b[0] ?? ""))
      ) as never
    )
  })

  test("refused: the past, today when a rate already starts then, a date before a scheduled rate, a foreign grade, bad amounts", async () => {
    const c = await mk(bA, { grades: [grades[0]!.id] })
    const s = await fees.create(monthly(c))
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1",
        effectiveFrom: "2027-02-28",
      })
    )
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1",
        effectiveFrom: "2027-03-01",
      })
    )
    await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1700",
      effectiveFrom: "2027-06-01",
    })
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1600",
        effectiveFrom: "2027-05-01",
      })
    )
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1600",
        effectiveFrom: "2027-06-01",
      })
    )
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        gradeLevelId: grades[2]!.id,
        amount: "1",
        effectiveFrom: "2027-07-01",
      })
    )
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "0",
        effectiveFrom: "2027-07-01",
      })
    )
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1",
        effectiveFrom: "2027-02-30",
      })
    )
    await fails("not_found", () =>
      fees.addRate({
        actor: root,
        feeStructureId: "00000000-0000-4000-8000-000000000000",
        amount: "1",
        effectiveFrom: "2027-07-01",
      })
    )
    eq((await rateRows(s.id)).length, 2)
    // A date in the past is refused for its own sake, not because an existing rate starts later: this grade has no rate yet.
    await fails("invalid_input", () =>
      fees.addRate({
        actor: root,
        feeStructureId: s.id,
        gradeLevelId: grades[0]!.id,
        amount: "1",
        effectiveFrom: "2027-02-28",
      })
    )
    eq((await rateRows(s.id)).length, 2)
  })

  test("a rate after a closed one leaves earlier history alone", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    const ended = await fees.endRate({
      actor: root,
      rateId: (await fees.list({ actor: root })).find((r) => r.id === s.id)!
        .rates[0]!.id,
      effectiveTo: "2027-04-01",
    })
    eq(ended.rates[0]!.effectiveTo, "2027-04-01")
    await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1900",
      effectiveFrom: "2027-05-01",
    })
    eq(await rateRows(s.id), [
      [null, "1500.00", "2027-03-01", "2027-04-01"],
      [null, "1900.00", "2027-05-01", null],
    ])
  })
})

describe("ending and removing rates", () => {
  const rateRows = async (structureId: string) =>
    (
      await q(
        `SELECT grade_level_id, amount, effective_from, effective_to FROM fee_rate WHERE fee_structure_id = $1 ORDER BY grade_level_id NULLS FIRST, effective_from`,
        [structureId]
      )
    ).map((r) => [r.grade_level_id, r.amount, r.effective_from, r.effective_to])

  test("a rate that has not started cannot be given an end date; it is removed without one", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    const next = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1900",
      effectiveFrom: "2027-05-01",
    })
    const nid = next.rates.find((r) => r.effectiveFrom === "2027-05-01")!.id
    // A screen that still thinks the rate is running must not delete it by sending a date.
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: nid, effectiveTo: "2027-06-01" })
    )
    eq((await rateRows(s.id)).length, 2)
    eq((await fees.endRate({ actor: root, rateId: nid })).rates.length, 1)
  })

  test("removing a scheduled rate gives the rate it cut short its own end back, not always an open end", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    // The first rate already ends on 2027-08-01; a rate added from 2027-05-01 cuts it to 2027-05-01.
    await fees.endRate({
      actor: root,
      rateId: s.rates[0]!.id,
      effectiveTo: "2027-08-01",
    })
    const added = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1900",
      effectiveFrom: "2027-05-01",
    })
    eq(await rateRows(s.id), [
      [null, "1500.00", "2027-03-01", "2027-05-01"],
      [null, "1900.00", "2027-05-01", null],
    ])
    await fees.endRate({
      actor: root,
      rateId: added.rates.find((r) => r.effectiveFrom === "2027-05-01")!.id,
    })
    eq(await rateRows(s.id), [[null, "1500.00", "2027-03-01", "2027-08-01"]])
  })

  test("a rate that was ended by hand stays ended when the rate after it is removed", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    await fees.endRate({
      actor: root,
      rateId: s.rates[0]!.id,
      effectiveTo: "2027-05-01",
    })
    const added = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1900",
      effectiveFrom: "2027-05-01",
    })
    await fees.endRate({
      actor: root,
      rateId: added.rates.find((r) => r.effectiveFrom === "2027-05-01")!.id,
    })
    eq(await rateRows(s.id), [[null, "1500.00", "2027-03-01", "2027-05-01"]])
  })

  describe("a scheduled rate that an invoice already covers", () => {
    // A billing run bills periods ahead of today, so a rate that starts later can already have priced an invoice. That rate stays.
    let n = 0
    const billedItem = async (
      structureId: string,
      courseId: string,
      period: [string, string],
      cancelled = false
    ) => {
      const sid = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1, 'Billed Student', '2014-05-01')`,
        [`RB-${Math.random().toString(36).slice(2)}-${++n}`]
      )
      const enr = await id(
        `INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1, $2, $3)`,
        [courseId, sid, structureId]
      )
      const inv = await id(
        `INSERT INTO invoice (student_id, branch_id, due_date, subtotal, total) VALUES ($1, $2, CURRENT_DATE + 7, 1900, 1900)`,
        [sid, bA]
      )
      await q(
        `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, period_start, period_end, cancelled_at) VALUES ($1, 'recurring_fee', 1900, $2, $3, $4, $5, ${cancelled ? "now()" : "NULL"})`,
        [inv, enr, structureId, period[0], period[1]]
      )
    }
    const withScheduledRate = async (to?: string) => {
      const c = await mk(bA)
      const s = await fees.create(monthly(c))
      if (to)
        await fees.endRate({
          actor: root,
          rateId: s.rates[0]!.id,
          effectiveTo: to,
        })
      const added = await fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "1900",
        effectiveFrom: "2027-05-01",
      })
      const rid = added.rates.find((r) => r.effectiveFrom === "2027-05-01")!.id
      return { c, s, rid }
    }
    const deletes = (rid: string) => audits("fee_rate.delete", rid)

    test("it is refused, whole and untouched, and nothing is audited", async () => {
      const { c, s, rid } = await withScheduledRate()
      await billedItem(s.id, c, ["2027-05-01", "2027-06-01"])
      const before = await rateRows(s.id)
      await fails("invalid_input", () => fees.endRate({ actor: root, rateId: rid }))
      eq(await rateRows(s.id), before)
      eq(await deletes(rid), 0)
    })

    test("a period that starts inside the rate's range blocks it, however late; one that starts on the rate's own end or before its start does not", async () => {
      // The rate runs 2027-05-01 to 2027-08-01 (a later rate takes over there).
      const { c, s, rid } = await withScheduledRate()
      await fees.addRate({
        actor: root,
        feeStructureId: s.id,
        amount: "2100",
        effectiveFrom: "2027-08-01",
      })
      await billedItem(s.id, c, ["2027-07-01", "2027-08-01"])
      await fails("invalid_input", () => fees.endRate({ actor: root, rateId: rid }))
      eq(await deletes(rid), 0)

      // The same shape without that item: periods before the rate starts or at its end belong to the neighbours, so the rate can go.
      const other = await withScheduledRate()
      await fees.addRate({
        actor: root,
        feeStructureId: other.s.id,
        amount: "2100",
        effectiveFrom: "2027-08-01",
      })
      await billedItem(other.s.id, other.c, ["2027-04-01", "2027-05-01"])
      await billedItem(other.s.id, other.c, ["2027-08-01", "2027-09-01"])
      await fees.endRate({ actor: root, rateId: other.rid })
      eq(await deletes(other.rid), 1)
    })

    test("a cancelled invoice line no longer holds the rate", async () => {
      const { c, s, rid } = await withScheduledRate()
      await billedItem(s.id, c, ["2027-05-01", "2027-06-01"], true)
      await fees.endRate({ actor: root, rateId: rid })
      eq(await deletes(rid), 1)
      eq((await rateRows(s.id)).length, 1)
    })

    test("only lines of this fee option count", async () => {
      const { s, rid } = await withScheduledRate()
      const c2 = await mk(bA)
      const s2 = await fees.create(monthly(c2))
      await billedItem(s2.id, c2, ["2027-05-01", "2027-06-01"])
      await fees.endRate({ actor: root, rateId: rid })
      eq(await deletes(rid), 1)
      eq((await rateRows(s.id)).length, 1)
    })
  })

  test("a rate that applies can be ended: today or later, after its start, before its end", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    const rid = s.rates[0]!.id
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid })
    )
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid, effectiveTo: "2027-02-28" })
    )
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid, effectiveTo: "2027-03-01" })
    )
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid, effectiveTo: "2027-13-01" })
    )
    const r = await fees.endRate({
      actor: root,
      rateId: rid,
      effectiveTo: "2027-04-01",
    })
    eq(r.rates[0]!.effectiveTo, "2027-04-01")
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid, effectiveTo: "2027-04-01" })
    )
    await fails("invalid_input", () =>
      fees.endRate({ actor: root, rateId: rid, effectiveTo: "2027-05-01" })
    )
    eq(
      (
        await fees.endRate({
          actor: root,
          rateId: rid,
          effectiveTo: "2027-03-15",
        })
      ).rates[0]!.effectiveTo,
      "2027-03-15"
    )
    eq(await audits("fee_rate.end", rid), 2)
    await fails("not_found", () =>
      fees.endRate({
        actor: root,
        rateId: "00000000-0000-4000-8000-000000000000",
        effectiveTo: "2027-04-01",
      })
    )
  })

  test("a rate cannot be ended in the past, even when that is after its start", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    await q(
      `UPDATE fee_rate SET effective_from = '2027-01-01' WHERE fee_structure_id = $1`,
      [s.id]
    )
    await fails("invalid_input", () =>
      fees.endRate({
        actor: root,
        rateId: s.rates[0]!.id,
        effectiveTo: "2027-02-15",
      })
    )
    eq(
      (
        await fees.endRate({
          actor: root,
          rateId: s.rates[0]!.id,
          effectiveTo: "2027-03-01",
        })
      ).rates[0]!.effectiveTo,
      "2027-03-01"
    )
  })

  test("a scheduled rate is removed and the one it cut short is reopened", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    const added = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "1800",
      effectiveFrom: "2027-05-01",
    })
    const scheduled = added.rates.find((x) => x.amount === "1800.00")!
    const r = await fees.endRate({ actor: root, rateId: scheduled.id })
    eq(
      r.rates.map((x) => [x.amount, x.effectiveTo]),
      [["1500.00", null]]
    )
    eq(await audits("fee_rate.delete", scheduled.id), 1)
  })
})

describe("installment plans", () => {
  const plan = {
    name: "Three",
    installmentCount: 3,
    downPaymentPercent: "34",
    intervalDays: 30,
    surchargePercent: "5",
  }

  test("add, change and switch off a plan; the name is unique; recurring refuses", async () => {
    const c = await mk(bA)
    const p = await fees.create(pkg(c))
    const added = await fees.addInstallmentOption({
      actor: root,
      feeStructureId: p.id,
      ...plan,
    })
    const opt = added.installmentOptions[0]!
    eq(
      [
        opt.name,
        opt.installmentCount,
        opt.downPaymentPercent,
        opt.surchargePercent,
      ],
      ["Three", 3, "34.00", "5.00"]
    )
    await fails("invalid_input", () =>
      fees.addInstallmentOption({ actor: root, feeStructureId: p.id, ...plan })
    )
    const changed = await fees.updateInstallmentOption({
      actor: root,
      optionId: opt.id,
      installmentCount: 4,
      surchargePercent: "7.5",
    })
    eq(
      [
        changed.installmentOptions[0]!.installmentCount,
        changed.installmentOptions[0]!.surchargePercent,
      ],
      [4, "7.50"]
    )
    eq(await audits("installment_option.update", opt.id), 1)
    await fees.updateInstallmentOption({
      actor: root,
      optionId: opt.id,
      installmentCount: 4,
    })
    eq(await audits("installment_option.update", opt.id), 1)
    const off = await fees.updateInstallmentOption({
      actor: root,
      optionId: opt.id,
      isActive: false,
    })
    eq(off.installmentOptions[0]!.isActive, false)
    await fees.addInstallmentOption({
      actor: root,
      feeStructureId: p.id,
      ...plan,
      name: "Other",
    })
    await fails("invalid_input", () =>
      fees.updateInstallmentOption({
        actor: root,
        optionId: opt.id,
        name: "Other",
      })
    )
    await fails("invalid_input", () =>
      fees.updateInstallmentOption({
        actor: root,
        optionId: opt.id,
        installmentCount: 1,
      })
    )
    await fails("invalid_input", () =>
      fees.updateInstallmentOption({
        actor: root,
        optionId: opt.id,
        downPaymentPercent: "100",
      })
    )
    await fails("not_found", () =>
      fees.updateInstallmentOption({
        actor: root,
        optionId: "00000000-0000-4000-8000-000000000000",
        isActive: true,
      })
    )
    const m = await fees.create(monthly(c))
    await fails("invalid_input", () =>
      fees.addInstallmentOption({ actor: root, feeStructureId: m.id, ...plan })
    )
  })
})

describe("scope and permission", () => {
  test("a fees manager sees and changes only their branch; a counselor reads but cannot change", async () => {
    const a = await fees.create(monthly(courseA))
    const b = await fees.create(monthly(courseB))
    const seenA = (await fees.list({ actor: managerA })).map((r) => r.id)
    eq([seenA.includes(a.id), seenA.includes(b.id)], [true, false])
    eq(
      (
        await fees.update({
          actor: managerA,
          feeStructureId: a.id,
          name: "By manager",
        })
      ).name,
      "By manager"
    )
    await fails("forbidden", () =>
      fees.update({ actor: managerA, feeStructureId: b.id, name: "x" })
    )
    await fails("forbidden", () =>
      fees.create(monthly(courseB, { actor: managerA }))
    )
    await fails("forbidden", () =>
      fees.addRate({
        actor: managerA,
        feeStructureId: b.id,
        amount: "1",
        effectiveFrom: "2027-08-01",
      })
    )
    await fails("forbidden", () =>
      fees.endRate({
        actor: managerA,
        rateId: b.rates[0]!.id,
        effectiveTo: "2027-08-01",
      })
    )
    await fails("forbidden", () =>
      fees.addInstallmentOption({
        actor: managerA,
        feeStructureId: b.id,
        name: "x",
        installmentCount: 2,
        intervalDays: 30,
      })
    )
    const seenC = (await fees.list({ actor: counselorA })).map((r) => r.id)
    eq(seenC.includes(a.id), true)
    await fails("forbidden", () =>
      fees.update({ actor: counselorA, feeStructureId: a.id, name: "x" })
    )
    await fails("forbidden", () =>
      fees.create(monthly(courseA, { actor: counselorA }))
    )
    const nobody = await newUser()
    await fails("forbidden", () => fees.list({ actor: nobody }))
    eq((await fees.list({ actor: root })).length >= 2, true)
  })

  test("a lecturer role grants no branch: counselor at A who is also a lecturer at B sees A only", async () => {
    await q(
      `UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`
    )
    const mixed = await newUser()
    await q(
      `INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Mixed Teacher', true)`,
      [mixed]
    )
    await acl.assignRole({
      userId: mixed,
      roleName: "student_counselor",
      branchId: bA,
      actor: root,
    })
    await acl.assignRole({
      userId: mixed,
      roleName: "lecturer",
      branchId: bB,
      actor: root,
    })
    const a = await fees.create(monthly(courseA))
    const b = await fees.create(monthly(courseB))
    const seen = (await fees.list({ actor: mixed })).map((r) => r.id)
    eq([seen.includes(a.id), seen.includes(b.id)], [true, false])
  })

  test("general fees (no course) are not listed", async () => {
    await q(
      `INSERT INTO fee_structure (branch_id, name, billing_type, frequency) VALUES ($1, 'Admission fee', 'one_time_package', NULL)`,
      [bA]
    )
    eq(
      (await fees.list({ actor: root })).some(
        (r) => r.name === "Admission fee"
      ),
      false
    )
  })
})

describe("review findings (second round)", () => {
  const mid = createFeeStructureService(db, {
    now: () => new Date("2027-03-15T06:00:00Z"),
  })
  const rates = async (sid: string) =>
    (await q(
      `SELECT grade_level_id, effective_from::text AS f, effective_to::text AS t, id FROM fee_rate WHERE fee_structure_id = $1 ORDER BY effective_from`,
      [sid]
    )) as { f: string; t: string | null; id: string }[]
  const termOf = (courseId: string, startsOn: string) =>
    id(
      `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, $2, '2027-06-30')`,
      [`T${Math.random().toString(36).slice(2)}`, startsOn]
    ).then(async (t) => {
      await q(`UPDATE course SET term_id = $1 WHERE id = $2`, [t, courseId])
      return t
    })

  test("a per-term fee needs a course with a term, when created and when switched to", async () => {
    const c = await mk(bA)
    await fails("invalid_input", () =>
      fees.create(monthly(c, { frequency: "per_term" }))
    )
    const m = await fees.create(monthly(c))
    await fails("invalid_input", () =>
      fees.update({ actor: root, feeStructureId: m.id, frequency: "per_term" })
    )
    await termOf(c, "2027-02-01")
    const t = await fees.create(
      monthly(c, { frequency: "per_term", name: "T" })
    )
    eq(t.frequency, "per_term")
  })

  test("a rate that takes effect now reaches back to the start of the running period", async () => {
    const c = await mk(bA)
    const m = await mid.create(monthly(c))
    eq((await rates(m.id))[0]!.f, "2027-03-01")
    const later = await mid.create(
      monthly(c, {
        name: "Later",
        rate: { amount: "1", effectiveFrom: "2027-04-01" },
      })
    )
    eq((await rates(later.id))[0]!.f, "2027-04-01")
    await termOf(c, "2027-02-01")
    const t = await mid.create(
      monthly(c, { name: "Term", frequency: "per_term" })
    )
    eq((await rates(t.id))[0]!.f, "2027-02-01")
  })

  test("removing a rate from the middle reopens the earlier one only up to the next scheduled rate", async () => {
    const c = await mk(bA)
    const s = await fees.create(monthly(c))
    const b = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "2000",
      effectiveFrom: "2027-04-01",
    })
    const bId = b.rates.find((r) => r.effectiveFrom === "2027-04-01")!.id
    const d = await fees.addRate({
      actor: root,
      feeStructureId: s.id,
      amount: "2500",
      effectiveFrom: "2027-05-01",
    })
    const dId = d.rates.find((r) => r.effectiveFrom === "2027-05-01")!.id
    await fees.endRate({ actor: root, rateId: bId })
    let r = await rates(s.id)
    eq(
      r.map((x) => [x.f, x.t]),
      [
        ["2027-03-01", "2027-05-01"],
        ["2027-05-01", null],
      ]
    )
    await fees.endRate({ actor: root, rateId: dId })
    r = await rates(s.id)
    eq(
      r.map((x) => [x.f, x.t]),
      [["2027-03-01", null]]
    )
  })

  test("installment names are compared exactly, and a price with a surcharge must fit an invoice", async () => {
    const c = await mk(bA)
    const base = {
      name: "Plan",
      installmentCount: 2,
      downPaymentPercent: "50",
      intervalDays: 30,
    }
    // Same name apart from case: the database allows both, so the batch check does too.
    const ok = await fees.create(
      pkg(c, {
        installmentOptions: [
          { ...base, surchargePercent: "0" },
          { ...base, name: "plan", surchargePercent: "0" },
        ],
      })
    )
    eq(ok.installmentOptions.length, 2)
    const c2 = await mk(bA)
    await fails("invalid_input", () =>
      fees.create(
        pkg(c2, {
          rate: { amount: "9000000000" },
          installmentOptions: [{ ...base, surchargePercent: "20" }],
        })
      )
    )
    const free = await fees.create(pkg(c2, { rate: { amount: "9000000000" } }))
    await fails("invalid_input", () =>
      fees.addInstallmentOption({
        actor: root,
        feeStructureId: free.id,
        ...base,
        surchargePercent: "20",
      })
    )
    await fees.addInstallmentOption({
      actor: root,
      feeStructureId: free.id,
      ...base,
      surchargePercent: "5",
    })
  })

  test("an enrolment billed through an alternate option blocks a billing change of that option", async () => {
    const c = await mk(bA)
    const main = await fees.create(monthly(c))
    const alt = await fees.create(monthly(c, { name: "Alt", isDefault: false }))
    const sid = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`,
      [`FS-${Math.random().toString(36).slice(2)}`]
    )
    const enr = await id(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`,
      [c, sid, main.id]
    )
    await fees.update({
      actor: root,
      feeStructureId: alt.id,
      billingType: "one_time_package",
      accessDurationMonths: 3,
    })
    await fees.update({
      actor: root,
      feeStructureId: alt.id,
      billingType: "recurring",
      frequency: "monthly",
    })
    await q(
      `INSERT INTO fee_exception (enrollment_id, course_id, kind, alternate_fee_structure_id, effective_from, reason, created_by) VALUES ($1, $2, 'alternate_option', $3, '2027-01-01', 'r', $4)`,
      [enr, c, alt.id, root]
    )
    await fails("invalid_input", () =>
      fees.update({
        actor: root,
        feeStructureId: alt.id,
        billingType: "one_time_package",
        accessDurationMonths: 3,
      })
    )
    const renamed = await fees.update({
      actor: root,
      feeStructureId: alt.id,
      name: "Alt renamed",
    })
    eq(renamed.name, "Alt renamed")
  })
})
