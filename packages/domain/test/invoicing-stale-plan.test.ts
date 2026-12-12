/**
 * The billing run plans in one transaction and inserts in another. Whatever a period was planned from (the term's first and last day, the billing
 * cycle of the fee option, the rate on the period's first day) is checked again at the insert, and a period whose basis changed is left for the next run,
 * with its discount. The `afterPlan` seam lands the rival write exactly between the two.
 */
import { afterAll, describe, test } from "bun:test"
import {
  createEnrollmentService,
  createInvoicingService,
  createFeeStructureService,
  createFeeExceptionService,
  createTermService,
} from "../src"
import { createAccessControlService } from "../src"
import { eq, fails } from "./helpers"
import { insertInvoice } from "../src/invoicing"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})
const clock = () => new Date("2027-03-10T10:00:00Z")
await q(`UPDATE organization SET timezone = 'UTC'`)
const root = await id(
  `INSERT INTO "user" (email, status) VALUES ('root@example.com', 'active')`
)
await createAccessControlService(db).assignRole({
  userId: root,
  roleName: "root_admin",
  actor: root,
})
const terms = createTermService(db, { now: clock })
const fees = createFeeStructureService(db, { now: clock })
const enrol = createEnrollmentService(db, { now: clock })
const exc = createFeeExceptionService(db, { now: clock })
await q(
  `UPDATE organization SET enabled_modules = jsonb_set(COALESCE(enabled_modules, '{}'::jsonb), '{fee_exceptions}', 'true')`
)
const grade = String(
  (await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 5 LIMIT 1`))[0]!
    .id
)
const branch = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
const subject = await id(`INSERT INTO subject (name) VALUES ('Science')`)
let n = 0

const setup = async (
  frequency: "per_term" | "monthly",
  withDiscount = false
) => {
  const term = await id(
    `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ($1, '2027-03-01', '2027-06-30')`,
    [`Term ${++n}`]
  )
  const c = await id(
    `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, term_id, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled','active',$4,true)`,
    [subject, branch, `Course ${++n}`, term]
  )
  const fee = await id(
    `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,$3,true,'recurring',$4)`,
    [branch, c, `Fee ${++n}`, frequency]
  )
  await q(
    `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 5000, '2020-01-01')`,
    [fee]
  )
  const st = await id(
    `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`,
    [`I${++n}`, `Student ${n}`]
  )
  await q(
    `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2020-01-01')`,
    [st, grade]
  )
  const e = await enrol.enrollStudent({ studentId: st, courseId: c })
  if (withDiscount)
    await exc.createFeeException({
      enrollmentId: e.enrollment.id,
      kind: "discount",
      discountType: "percent",
      discountValue: "10",
      effectiveFrom: "2027-03-01",
      reason: "Sibling",
      createdBy: root,
    })
  return { term, fee, enr: e.enrollment.id, st, c }
}
const billedItems = async (enr: string) =>
  (await q(
    `SELECT amount, period_start::text AS p, period_end::text AS e FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee' AND cancelled_at IS NULL`,
    [enr]
  )) as { amount: string; p: string; e: string }[]
const runWith = (rival: () => Promise<unknown>, enr: string) =>
  createInvoicingService(db, {
    now: clock,
    afterPlan: async () => void (await rival()),
  }).generateRecurringInvoices({
    enrollmentIds: [enr],
  })
const plain = (enr: string) =>
  createInvoicingService(db, { now: clock }).generateRecurringInvoices({
    enrollmentIds: [enr],
  })

describe("a period planned from rows that change before the insert", () => {
  test("the term's last day moves: the per-term period is not billed with the old end, and the next run bills the new one", async () => {
    const s = await setup("per_term")
    const r = await runWith(
      () => terms.update({ actor: root, termId: s.term, endsOn: "2027-07-15" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
    const again = await plain(s.enr)
    eq(again.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => [i.p, i.e]),
      [["2027-03-01", "2027-07-16"]]
    )
  })

  test("the term's first day moves: not billed with the old start", async () => {
    const s = await setup("per_term")
    const r = await runWith(
      () =>
        terms.update({ actor: root, termId: s.term, startsOn: "2027-03-02" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
  })

  test("the fee option's cycle changes from per-term to monthly: the per-term draft is dropped", async () => {
    const s = await setup("per_term")
    await q(`UPDATE enrollment SET status = status WHERE id = $1`, [s.enr])
    const r = await runWith(async () => {
      await q(`UPDATE fee_structure SET frequency = 'monthly' WHERE id = $1`, [
        s.fee,
      ])
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
  })

  test("a monthly draft is not held back by anything about the term", async () => {
    const s = await setup("monthly")
    const r = await runWith(
      () => terms.update({ actor: root, termId: s.term, endsOn: "2027-07-15" }),
      s.enr
    )
    eq(r.invoicesCreated.length, 1)
    eq((await billedItems(s.enr)).length >= 1, true)
  })

  test("the rate for the period's first day changes: the stale price is not billed", async () => {
    const s = await setup("per_term")
    const r = await runWith(async () => {
      await q(`UPDATE fee_rate SET amount = 6000 WHERE fee_structure_id = $1`, [
        s.fee,
      ])
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    const again = await plain(s.enr)
    eq(again.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => i.amount),
      ["6000.00"]
    )
  })

  test("the rate changes while a discount is planned: neither the fee nor its discount is stored, and the next run links the discount to the new fee", async () => {
    const s = await setup("per_term", true)
    const r = await runWith(async () => {
      await q(`UPDATE fee_rate SET amount = 6000 WHERE fee_structure_id = $1`, [
        s.fee,
      ])
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq(
      (await q(`SELECT 1 FROM invoice_item WHERE enrollment_id = $1`, [s.enr]))
        .length,
      0
    )
    await plain(s.enr)
    const lines = (await q(
      `SELECT d.amount AS disc, f.amount AS fee, d.applies_to_item_id = f.id AS linked FROM invoice_item d JOIN invoice_item f ON f.enrollment_id = d.enrollment_id AND f.kind = 'recurring_fee' WHERE d.enrollment_id = $1 AND d.kind = 'discount'`,
      [s.enr]
    )) as { disc: string; fee: string; linked: boolean }[]
    eq(
      lines.map((l) => [l.fee, l.disc, l.linked]),
      [["6000.00", "-600.00", true]]
    )
  })

  test("a discount added after the plan, effective on the period start, is not lost: the period waits for the next run, which applies it", async () => {
    const s = await setup("per_term")
    const r = await runWith(async () => {
      await exc.createFeeException({
        enrollmentId: s.enr,
        kind: "discount",
        discountType: "percent",
        discountValue: "10",
        effectiveFrom: "2027-03-01",
        reason: "Late",
        createdBy: root,
      })
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
    await plain(s.enr)
    eq(
      (
        await q(
          `SELECT amount FROM invoice_item WHERE enrollment_id = $1 AND kind = 'discount'`,
          [s.enr]
        )
      ).map((x) => x.amount),
      ["-500.00"]
    )
    eq((await plain(s.enr)).invoicesCreated.length, 0)
  })

  test("an alternate option added after the plan, effective on the period start, is billed by the next run, not the enrolled option's price", async () => {
    const s = await setup("per_term")
    const alt = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, billing_type, frequency) VALUES ($1,$2,$3,'recurring','per_term')`,
      [branch, s.c, `Alt ${++n}`]
    )
    await q(
      `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 7000, '2020-01-01')`,
      [alt]
    )
    const r = await runWith(async () => {
      await exc.createFeeException({
        enrollmentId: s.enr,
        kind: "alternate_option",
        alternateFeeStructureId: alt,
        effectiveFrom: "2027-03-01",
        reason: "Late",
        createdBy: root,
      })
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    await plain(s.enr)
    eq(
      (
        await q(
          `SELECT amount, fee_structure_id FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee'`,
          [s.enr]
        )
      ).map((x) => [x.amount, x.fee_structure_id]),
      [["7000.00", alt]]
    )
  })

  describe("an alternate option that priced a past period", () => {
    // The exception ended before today, so it no longer holds the option's billing type and frequency; March is still priced by the alternate.
    const withEndedAlternate = async () => {
      const s = await setup("monthly")
      const alt = await id(
        `INSERT INTO fee_structure (branch_id, course_id, name, billing_type, frequency) VALUES ($1,$2,$3,'recurring','monthly')`,
        [branch, s.c, `Alt ${++n}`]
      )
      await q(
        `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, 7000, '2020-01-01')`,
        [alt]
      )
      await exc.createFeeException({
        enrollmentId: s.enr,
        kind: "alternate_option",
        alternateFeeStructureId: alt,
        effectiveFrom: "2027-03-01",
        effectiveTo: "2027-03-05",
        reason: "Early weeks",
        createdBy: root,
      })
      return { ...s, alt }
    }

    test("it is changed to another cycle after the plan: the March line is not billed, and the next run reports it", async () => {
      const s = await withEndedAlternate()
      const r = await runWith(async () => {
        await q(`UPDATE fee_structure SET frequency = 'per_term' WHERE id = $1`, [s.alt])
      }, s.enr)
      eq(r.invoicesCreated.length, 0)
      eq((await billedItems(s.enr)).filter((i) => i.p === "2027-03-01").length, 0)
      const again = await plain(s.enr)
      eq(
        again.failures.some((f) => f.code === "fee_structure_invalid" && f.periodStart === "2027-03-01"),
        true
      )
      eq((await billedItems(s.enr)).filter((i) => i.p === "2027-03-01").length, 0)
    })

    test("it becomes a package after the plan: the March line is not billed", async () => {
      const s = await withEndedAlternate()
      const r = await runWith(async () => {
        await q(`UPDATE fee_structure SET billing_type = 'one_time_package', frequency = NULL WHERE id = $1`, [s.alt])
      }, s.enr)
      eq(r.invoicesCreated.length, 0)
      eq((await billedItems(s.enr)).filter((i) => i.p === "2027-03-01").length, 0)
    })

    test("it is unchanged, or only renamed, after the plan: the line is inserted at the alternate's price", async () => {
      const s = await withEndedAlternate()
      const r = await runWith(async () => {
        await q(`UPDATE fee_structure SET name = 'Renamed alternate' WHERE id = $1`, [s.alt])
      }, s.enr)
      eq(r.invoicesCreated.length > 0, true)
      eq(
        (await billedItems(s.enr)).filter((i) => i.p === "2027-03-01").map((i) => i.amount),
        ["7000.00"]
      )
    })
  })

  test("the student's grade is corrected after the plan (no fixed billing grade): the old grade's price is not billed", async () => {
    const s = await setup("per_term")
    const g7 = String(
      (
        await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 6 LIMIT 1`)
      )[0]!.id
    )
    await q(
      `UPDATE fee_rate SET grade_level_id = $2 WHERE fee_structure_id = $1`,
      [s.fee, grade]
    )
    await q(
      `INSERT INTO fee_rate (fee_structure_id, grade_level_id, amount, effective_from) VALUES ($1,$2,6000,'2020-01-01')`,
      [s.fee, g7]
    )
    const r = await runWith(async () => {
      await q(
        `UPDATE student_level SET grade_level_id = $2 WHERE student_id = $1`,
        [s.st, g7]
      )
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
    await plain(s.enr)
    eq(
      (await billedItems(s.enr)).map((i) => i.amount),
      ["6000.00"]
    )
  })

  test("the grade is corrected after the plan and both grades cost the same: the line still records the corrected grade", async () => {
    const s = await setup("per_term")
    const g7 = String(
      (
        await q(`SELECT id FROM grade_level ORDER BY ordinal OFFSET 6 LIMIT 1`)
      )[0]!.id
    )
    await runWith(async () => {
      await q(
        `UPDATE student_level SET grade_level_id = $2 WHERE student_id = $1`,
        [s.st, g7]
      )
    }, s.enr)
    eq((await billedItems(s.enr)).length, 0)
    await plain(s.enr)
    eq(
      (
        await q(
          `SELECT grade_level_id FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee'`,
          [s.enr]
        )
      ).map((x) => x.grade_level_id),
      [g7]
    )
  })

  test("a recurring line without its billing cycle cannot be inserted", async () => {
    const s = await setup("monthly")
    const [stu] = await q(`SELECT student_id FROM enrollment WHERE id = $1`, [
      s.enr,
    ])
    let message = ""
    try {
      await db.transaction((tx) =>
        insertInvoice(tx, {
          studentId: String(stu!.student_id),
          branchId: branch,
          issuedOn: "2027-03-10",
          dueDate: "2027-03-17",
          items: [
            {
              kind: "recurring_fee",
              cents: 100,
              enrollmentId: s.enr,
              feeStructureId: s.fee,
              periodStart: "2027-03-01",
              periodEnd: "2027-04-01",
            },
          ],
        })
      )
    } catch (e) {
      message = (e as Error).message
    }
    eq(message.includes("billing cycle"), true)
  })

  test("a package is not read as monthly: a recurring option turned into a package after the plan is not billed", async () => {
    const s = await setup("monthly")
    const r = await runWith(async () => {
      await q(
        `UPDATE fee_structure SET billing_type = 'one_time_package', frequency = NULL, access_duration_months = 6 WHERE id = $1`,
        [s.fee]
      )
    }, s.enr)
    eq(r.invoicesCreated.length, 0)
    eq((await billedItems(s.enr)).length, 0)
  })

  test("nothing changes: it is billed as planned", async () => {
    const s = await setup("per_term")
    const r = await runWith(async () => {}, s.enr)
    eq(r.invoicesCreated.length, 1)
    eq(
      (await billedItems(s.enr)).map((i) => [i.amount, i.p, i.e]),
      [["5000.00", "2027-03-01", "2027-07-01"]]
    )
  })

  test("the billing cycle is recorded when issued, and a later change of the fee option does not unlock the term", async () => {
    const s = await setup("per_term")
    const r = await plain(s.enr)
    eq(r.invoicesCreated.length, 1)
    eq(
      (
        await q(
          `SELECT billing_cycle FROM invoice_item WHERE enrollment_id = $1 AND kind = 'recurring_fee'`,
          [s.enr]
        )
      ).map((x) => x.billing_cycle),
      ["per_term"]
    )
    // The enrolment ends and the option is later changed to monthly; the charge already issued is still a per-term charge.
    await q(`UPDATE enrollment SET status = 'dropped' WHERE id = $1`, [s.enr])
    await q(`UPDATE fee_structure SET frequency = 'monthly' WHERE id = $1`, [
      s.fee,
    ])
    await fails("invalid_input", () =>
      terms.update({ actor: root, termId: s.term, startsOn: "2027-03-02" })
    )
    eq(
      (await terms.list({ actor: root })).find((t) => t.id === s.term)!
        .datesLocked,
      true
    )
  })
})
