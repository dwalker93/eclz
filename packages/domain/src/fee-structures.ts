import { randomUUID } from "node:crypto"
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm"
import { fromCents, toCents } from "@workspace/db/money"
import {
  academicTerm,
  auditLog,
  branch,
  course,
  courseGradeLevel,
  COURSE_STATUSES,
  enrollment,
  feeException,
  FEE_BILLING_TYPES,
  FEE_FREQUENCIES,
  feeRate,
  feeStructure,
  gradeLevel,
  installmentOption,
  intake,
  invoiceItem,
  OVERDUE_ACTIONS,
  subject,
} from "@workspace/db/schema"
import { isConstraintError, writeAudit } from "./audit"
import {
  canonicalUuid,
  requirePermission,
  resolveIdentity,
} from "./authorization"
import { isCalendarDay } from "./dates"
import { ServiceError } from "./errors"
import { todayFor } from "./lookups"
import type { Db, Tx } from "./types"

const NAME_MAX = 120
const ACCESS_MONTHS_MAX = 600
const GRACE_DAYS_MAX = 365
const AMOUNT_MAX_CENTS = 999_999_999_999
const INSTALLMENTS_MAX = 60
const INTERVAL_DAYS_MAX = 366
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type FeeBillingType = (typeof FEE_BILLING_TYPES)[number]
export type FeeStructureFrequency = (typeof FEE_FREQUENCIES)[number]
export type OverdueAction = (typeof OVERDUE_ACTIONS)[number]
export type FeeCourseStatus = (typeof COURSE_STATUSES)[number]

export type FeeRateRecord = {
  id: string
  gradeLevelId: string | null
  gradeName: string | null
  amount: string
  effectiveFrom: string
  /** Exclusive: the first day the rate no longer applies. Null means open-ended. */
  effectiveTo: string | null
}

export type InstallmentOptionRecord = {
  id: string
  name: string
  installmentCount: number
  downPaymentPercent: string
  intervalDays: number
  surchargePercent: string
  isActive: boolean
}

export type FeeStructureRecord = {
  id: string
  name: string
  branch: { id: string; name: string }
  course: {
    id: string
    name: string
    status: FeeCourseStatus
    subjectName: string
    grades: { id: string; name: string }[]
  }
  intake: { id: string; name: string } | null
  isDefault: boolean
  billingType: FeeBillingType
  frequency: FeeStructureFrequency | null
  accessDurationMonths: number | null
  overdueGraceDays: number | null
  overdueAction: OverdueAction | null
  isActive: boolean
  createdAt: Date
  rates: FeeRateRecord[]
  installmentOptions: InstallmentOptionRecord[]
  /** Active enrolments that use this structure. */
  activeEnrollments: number
}

export type InstallmentInput = {
  name: string
  installmentCount: number
  /** A decimal string, 0 to under 100. */
  downPaymentPercent?: string
  intervalDays: number
  /** A decimal string, 0 or more. */
  surchargePercent?: string
}

export type CreateFeeStructureInput = {
  actor: string
  courseId: string
  /** Limits the structure to one intake of the course. */
  intakeId?: string | null
  name: string
  billingType: string
  /** Required for recurring, refused for a package (D4). */
  frequency?: string | null
  /** Packages only; blank means lifetime access. */
  accessDurationMonths?: number | null
  isDefault?: boolean
  overdueGraceDays?: number | null
  overdueAction?: string | null
  /** The first rate. `gradeLevelId` blank means all grades; `effectiveFrom` blank means today. */
  rate: {
    amount: string
    gradeLevelId?: string | null
    effectiveFrom?: string | null
  }
  /** Packages only. */
  installmentOptions?: InstallmentInput[]
}

function nameOf(raw: unknown, what: string): string {
  const v = (typeof raw === "string" ? raw : "").trim().replace(/\s+/g, " ")
  if (!v) throw new ServiceError("invalid_input", `${what} needs a name.`)
  if (v.length > NAME_MAX)
    throw new ServiceError(
      "invalid_input",
      `${what} name is at most ${NAME_MAX} characters.`
    )
  return v
}

function idOf(raw: unknown, what: string): string {
  const v = canonicalUuid(String(raw ?? ""))
  if (!UUID.test(v)) throw new ServiceError("invalid_input", `Choose ${what}.`)
  return v
}

function amountOf(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{1,12}(\.\d{1,2})?$/.test(raw.trim()))
    throw new ServiceError(
      "invalid_input",
      "The amount is a number with at most two decimals."
    )
  const cents = toCents(raw.trim())
  if (cents <= 0)
    throw new ServiceError(
      "invalid_input",
      "The amount must be greater than zero."
    )
  if (cents > AMOUNT_MAX_CENTS)
    throw new ServiceError("invalid_input", "The amount is too large.")
  return fromCents(cents)
}

function dayOf(raw: unknown, what: string): string {
  if (typeof raw !== "string" || !isCalendarDay(raw))
    throw new ServiceError(
      "invalid_input",
      `${what} must be a real date (YYYY-MM-DD).`
    )
  return raw
}

function billingOf(raw: unknown): FeeBillingType {
  if (!(FEE_BILLING_TYPES as readonly string[]).includes(String(raw)))
    throw new ServiceError(
      "invalid_input",
      `The billing type is one of: ${FEE_BILLING_TYPES.join(", ")}.`
    )
  return raw as FeeBillingType
}

function frequencyOf(raw: unknown): FeeStructureFrequency {
  if (!(FEE_FREQUENCIES as readonly string[]).includes(String(raw)))
    throw new ServiceError(
      "invalid_input",
      `The frequency is one of: ${FEE_FREQUENCIES.join(", ")}.`
    )
  return raw as FeeStructureFrequency
}

function monthsOf(raw: number | null | undefined): number | null | undefined {
  if (raw === undefined || raw === null) return raw
  if (!Number.isInteger(raw) || raw < 1 || raw > ACCESS_MONTHS_MAX)
    throw new ServiceError(
      "invalid_input",
      `Access duration is a whole number of months from 1 to ${ACCESS_MONTHS_MAX}, or none for lifetime access.`
    )
  return raw
}

function graceOf(raw: number | null | undefined): number | null | undefined {
  if (raw === undefined || raw === null) return raw
  if (!Number.isInteger(raw) || raw < 0 || raw > GRACE_DAYS_MAX)
    throw new ServiceError(
      "invalid_input",
      `Grace days are a whole number from 0 to ${GRACE_DAYS_MAX}, or blank to follow the organization.`
    )
  return raw
}

function actionOf(
  raw: string | null | undefined
): OverdueAction | null | undefined {
  if (raw === undefined || raw === null) return raw
  if (!(OVERDUE_ACTIONS as readonly string[]).includes(raw))
    throw new ServiceError(
      "invalid_input",
      `The overdue action is one of: ${OVERDUE_ACTIONS.join(", ")}.`
    )
  return raw as OverdueAction
}

/** A percent with at most two decimals, as stored text ("2.50"). */
/** The most an invoice amount can hold: numeric(12,2), in cents. */
const INVOICE_MAX_CENTS = 999_999_999_999

/**
 * A package price with an installment plan's surcharge added must still fit an invoice, or the enrolment that picks that plan would fail at billing.
 * A price that fits when paid in full is fine; only the plans that push it over are refused.
 */
function assertFitsInvoice(
  amount: string,
  plans: { name?: string; surchargePercent: string }[]
) {
  const cents = toCents(amount)
  for (const p of plans) {
    const total = cents + Math.round((cents * Number(p.surchargePercent)) / 100)
    if (total > INVOICE_MAX_CENTS)
      throw new ServiceError(
        "invalid_input",
        `With the ${p.surchargePercent}% surcharge${p.name ? ` of "${p.name}"` : ""}, ${amount} is more than an invoice can hold. Lower the amount or the surcharge.`
      )
  }
}

function percentOf(
  raw: unknown,
  what: string,
  max: number,
  maxInclusive: boolean
): string {
  const v = raw === undefined || raw === null || raw === "" ? "0" : raw
  if (typeof v !== "string" || !/^\d{1,3}(\.\d{1,2})?$/.test(v.trim()))
    throw new ServiceError(
      "invalid_input",
      `${what} is a percent with at most two decimals.`
    )
  const n = Number(v)
  if (n < 0 || (maxInclusive ? n > max : n >= max))
    throw new ServiceError(
      "invalid_input",
      `${what} must be ${maxInclusive ? `at most ${max}` : `under ${max}`}.`
    )
  return n.toFixed(2)
}

function installmentOf(raw: InstallmentInput) {
  if (
    !Number.isInteger(raw.installmentCount) ||
    raw.installmentCount < 2 ||
    raw.installmentCount > INSTALLMENTS_MAX
  ) {
    throw new ServiceError(
      "invalid_input",
      `An installment plan has 2 to ${INSTALLMENTS_MAX} installments.`
    )
  }
  if (
    !Number.isInteger(raw.intervalDays) ||
    raw.intervalDays < 1 ||
    raw.intervalDays > INTERVAL_DAYS_MAX
  ) {
    throw new ServiceError(
      "invalid_input",
      `The interval is a whole number of days from 1 to ${INTERVAL_DAYS_MAX}.`
    )
  }
  return {
    name: nameOf(raw.name, "An installment option"),
    installmentCount: raw.installmentCount,
    downPaymentPercent: percentOf(
      raw.downPaymentPercent,
      "The down payment",
      100,
      false
    ),
    intervalDays: raw.intervalDays,
    surchargePercent: percentOf(
      raw.surchargePercent,
      "The surcharge",
      999.99,
      true
    ),
  }
}

/**
 * Fee structures of courses and classes: the fee options, their dated rates and the installment plans of one-time packages.
 *
 * Reading: any staff member, limited to the branches of their own assignments unless one covers all branches (the lecturer role grants nothing, A5).
 * Changing needs `fees.manage` in the course's branch. Every change takes the course row lock first (the one enrolment takes) and then the structure
 * row, so a change cannot interleave with an enrolment that is choosing or reading the structure.
 *
 * - Only fee structures of a course are handled here. General fees (D3) are not.
 * - A new structure needs a draft or active course (and an intake of that course, if given). A recurring one has a frequency, a package has none (D4).
 * - The billing type and frequency cannot change while active enrolments use the structure (D14). Add a new option instead.
 * - There is at most one default structure per course (D1, a partial unique index). Making one the default clears the previous one in the same
 *   transaction. Deactivating the default leaves the course with no default. An inactive structure cannot be the default. A structure limited to one
 *   intake cannot replace a course-wide default, since enrolments into other intakes could then no longer use it.
 * - Amounts change by adding a rate with an effective date of today or later; the open rate for that grade ends on that date, so rates never overlap (D5).
 *   Rates are never edited. A rate that already applies can be ended (a date of today or later); a rate that has not started yet can be removed, since
 *   nothing was ever billed with it. Issued invoices are never touched (D14).
 * - Installment plans are for packages only. A plan is switched off, not deleted, because enrolments refer to it.
 * - Audit rows (J3), same transaction: `fee_structure.create`, `fee_structure.update`, `fee_structure.default_change`, `fee_rate.create`, `fee_rate.end`,
 *   `fee_rate.delete`, `installment_option.create` and `installment_option.update`.
 */
export function createFeeStructureService(
  db: Db,
  opts: { now?: () => Date } = {}
) {
  const now = () => (opts.now ?? (() => new Date()))()

  async function visibleIds(
    q: Db | Tx,
    actor: string
  ): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor)
    if (!identity?.active || !identity.portals.admin)
      throw new ServiceError("forbidden", "Only staff can see fee structures.")
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer")
    if (rows.some((a) => a.branchId === null)) return "all"
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))]
  }

  async function record(
    q: Db | Tx,
    scope: "all" | string[],
    only?: string
  ): Promise<FeeStructureRecord[]> {
    if (scope !== "all" && scope.length === 0) return []
    const rows = await q
      .select({
        id: feeStructure.id,
        name: feeStructure.name,
        isDefault: feeStructure.isDefault,
        billingType: feeStructure.billingType,
        frequency: feeStructure.frequency,
        accessDurationMonths: feeStructure.accessDurationMonths,
        overdueGraceDays: feeStructure.overdueGraceDays,
        overdueAction: feeStructure.overdueAction,
        isActive: feeStructure.isActive,
        createdAt: feeStructure.createdAt,
        branchId: branch.id,
        branchName: branch.name,
        courseId: course.id,
        courseName: course.name,
        courseStatus: course.status,
        subjectName: subject.name,
        intakeId: intake.id,
        intakeName: intake.name,
      })
      .from(feeStructure)
      .innerJoin(course, eq(course.id, feeStructure.courseId))
      .innerJoin(branch, eq(branch.id, feeStructure.branchId))
      .innerJoin(subject, eq(subject.id, course.subjectId))
      .leftJoin(intake, eq(intake.id, feeStructure.intakeId))
      .where(
        and(
          isNotNull(feeStructure.courseId),
          only ? eq(feeStructure.id, only) : undefined,
          scope === "all" ? undefined : inArray(feeStructure.branchId, scope)
        )
      )
      .orderBy(
        asc(branch.name),
        asc(course.name),
        asc(feeStructure.name),
        asc(feeStructure.id)
      )
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)
    const courseIds = [...new Set(rows.map((r) => r.courseId))]
    const [rates, plans, counts, grades] = await Promise.all([
      q
        .select({
          id: feeRate.id,
          feeStructureId: feeRate.feeStructureId,
          gradeLevelId: feeRate.gradeLevelId,
          gradeName: gradeLevel.name,
          amount: feeRate.amount,
          effectiveFrom: feeRate.effectiveFrom,
          effectiveTo: feeRate.effectiveTo,
        })
        .from(feeRate)
        .leftJoin(gradeLevel, eq(gradeLevel.id, feeRate.gradeLevelId))
        .where(inArray(feeRate.feeStructureId, ids))
        .orderBy(asc(feeRate.effectiveFrom), asc(feeRate.id)),
      q
        .select()
        .from(installmentOption)
        .where(inArray(installmentOption.feeStructureId, ids))
        .orderBy(
          asc(installmentOption.installmentCount),
          asc(installmentOption.name)
        ),
      q
        .select({
          id: enrollment.feeStructureId,
          n: sql<number>`count(*)::int`,
        })
        .from(enrollment)
        .where(
          and(
            eq(enrollment.status, "active"),
            inArray(enrollment.feeStructureId, ids)
          )
        )
        .groupBy(enrollment.feeStructureId),
      q
        .select({
          courseId: courseGradeLevel.courseId,
          id: gradeLevel.id,
          name: gradeLevel.name,
          ordinal: gradeLevel.ordinal,
        })
        .from(courseGradeLevel)
        .innerJoin(gradeLevel, eq(gradeLevel.id, courseGradeLevel.gradeLevelId))
        .where(inArray(courseGradeLevel.courseId, courseIds))
        .orderBy(asc(gradeLevel.ordinal)),
    ])
    const n = new Map(counts.map((r) => [r.id, r.n]))
    // Grouped once, in the order the queries returned them, instead of scanning every row for each structure.
    const groupBy = <T>(list: T[], key: (x: T) => string) => {
      const m = new Map<string, T[]>()
      for (const x of list) {
        const k = key(x)
        const g = m.get(k)
        if (g) g.push(x)
        else m.set(k, [x])
      }
      return m
    }
    const gradesOf = groupBy(grades, (g) => g.courseId)
    const ratesOf = groupBy(rates, (x) => x.feeStructureId)
    const plansOf = groupBy(plans, (x) => x.feeStructureId)
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      branch: { id: r.branchId, name: r.branchName },
      course: {
        id: r.courseId,
        name: r.courseName,
        status: r.courseStatus as FeeCourseStatus,
        subjectName: r.subjectName,
        grades: (gradesOf.get(r.courseId) ?? []).map((g) => ({
          id: g.id,
          name: g.name,
        })),
      },
      intake: r.intakeId ? { id: r.intakeId, name: r.intakeName! } : null,
      isDefault: r.isDefault,
      billingType: r.billingType as FeeBillingType,
      frequency: r.frequency as FeeStructureFrequency | null,
      accessDurationMonths: r.accessDurationMonths,
      overdueGraceDays: r.overdueGraceDays,
      overdueAction: r.overdueAction as OverdueAction | null,
      isActive: r.isActive,
      createdAt: r.createdAt,
      rates: (ratesOf.get(r.id) ?? []).map((x) => ({
        id: x.id,
        gradeLevelId: x.gradeLevelId,
        gradeName: x.gradeName,
        amount: x.amount,
        effectiveFrom: x.effectiveFrom,
        effectiveTo: x.effectiveTo,
      })),
      installmentOptions: (plansOf.get(r.id) ?? []).map((x) => ({
        id: x.id,
        name: x.name,
        installmentCount: x.installmentCount,
        downPaymentPercent: x.downPaymentPercent,
        intervalDays: x.intervalDays,
        surchargePercent: x.surchargePercent,
        isActive: x.isActive,
      })),
      activeEnrollments: n.get(r.id) ?? 0,
    }))
  }

  /** Locks the course row, then the structure row (the order enrolment uses), and checks `fees.manage` in the course's branch. */
  async function lockStructure(tx: Tx, actor: string, feeStructureId: string) {
    const [peek] = await tx
      .select({ courseId: feeStructure.courseId })
      .from(feeStructure)
      .where(eq(feeStructure.id, feeStructureId))
    if (!peek?.courseId)
      throw new ServiceError("not_found", "Fee structure not found.")
    const [c] = await tx
      .select()
      .from(course)
      .where(eq(course.id, peek.courseId))
      .for("update")
    const [s] = await tx
      .select()
      .from(feeStructure)
      .where(eq(feeStructure.id, feeStructureId))
      .for("update")
    if (!c || !s)
      throw new ServiceError("not_found", "Fee structure not found.")
    await requirePermission(tx, actor, "fees.manage", { branchId: c.branchId })
    return { c, s }
  }

  /** A plan must fit every rate of the option that is still running or scheduled (see assertFitsInvoice). */
  async function assertPlanFitsRates(
    tx: Tx,
    feeStructureId: string,
    plan: { name: string; surchargePercent: string }
  ) {
    const today = await todayFor(tx, now())
    const live = await tx
      .select({ amount: feeRate.amount })
      .from(feeRate)
      .where(
        and(
          eq(feeRate.feeStructureId, feeStructureId),
          sql`(${feeRate.effectiveTo} IS NULL OR ${feeRate.effectiveTo} > ${today})`
        )
      )
    for (const r of live) assertFitsInvoice(r.amount, [plan])
  }

  /** Makes `keep` the only default of its course and writes an audit row for every structure whose default flag changed. */
  async function takeDefault(
    tx: Tx,
    actor: string,
    courseId: string,
    keep: string
  ) {
    const others = await tx
      .select()
      .from(feeStructure)
      .where(
        and(
          eq(feeStructure.courseId, courseId),
          eq(feeStructure.isDefault, true),
          eq(feeStructure.isActive, true),
          ne(feeStructure.id, keep)
        )
      )
    for (const o of others) {
      await tx
        .update(feeStructure)
        .set({ isDefault: false })
        .where(eq(feeStructure.id, o.id))
      await writeAudit(tx, {
        actor,
        action: "fee_structure.default_change",
        entityType: "fee_structure",
        entityId: o.id,
        before: { isDefault: true },
        after: { isDefault: false, replacedBy: keep },
      })
    }
  }

  async function eligibleGrade(
    tx: Tx,
    courseId: string,
    gradeLevelId: string | null | undefined
  ): Promise<string | null> {
    if (
      gradeLevelId === undefined ||
      gradeLevelId === null ||
      gradeLevelId === ""
    )
      return null
    const g = idOf(gradeLevelId, "a grade")
    const [row] = await tx
      .select({ g: courseGradeLevel.gradeLevelId })
      .from(courseGradeLevel)
      .where(
        and(
          eq(courseGradeLevel.courseId, courseId),
          eq(courseGradeLevel.gradeLevelId, g)
        )
      )
    if (!row)
      throw new ServiceError(
        "invalid_input",
        "That grade is not one of the grades of this course."
      )
    return g
  }

  return {
    /** The course fee structures the caller may see, by branch, course and name. */
    async list(input: { actor: string }): Promise<FeeStructureRecord[]> {
      return record(db, await visibleIds(db, input.actor))
    },

    /** Adds a fee structure with its first rate (and installment plans for a package) to a draft or active course. */
    async create(input: CreateFeeStructureInput): Promise<FeeStructureRecord> {
      const courseId = idOf(input.courseId, "a course")
      const intakeId = input.intakeId ? idOf(input.intakeId, "an intake") : null
      const name = nameOf(input.name, "A fee structure")
      const billingType = billingOf(input.billingType)
      const recurring = billingType === "recurring"
      let frequency: FeeStructureFrequency | null = null
      if (recurring) {
        if (!input.frequency)
          throw new ServiceError(
            "invalid_input",
            "A recurring fee needs a frequency."
          )
        frequency = frequencyOf(input.frequency)
      } else if (input.frequency) {
        throw new ServiceError(
          "invalid_input",
          "A one-time package has no frequency."
        )
      }
      const months = monthsOf(input.accessDurationMonths) ?? null
      if (recurring && months !== null)
        throw new ServiceError(
          "invalid_input",
          "Access duration is only for a one-time package."
        )
      const plans = (input.installmentOptions ?? []).map(installmentOf)
      if (recurring && plans.length > 0)
        throw new ServiceError(
          "invalid_input",
          "Installment plans are only for a one-time package."
        )
      // Names are compared exactly, the way the database's unique key on (fee option, name) does for every create, add and edit.
      if (new Set(plans.map((p) => p.name)).size !== plans.length)
        throw new ServiceError(
          "invalid_input",
          "Installment option names must differ."
        )
      const grace = graceOf(input.overdueGraceDays) ?? null
      const action = actionOf(input.overdueAction) ?? null
      const amount = amountOf(input.rate?.amount)
      assertFitsInvoice(amount, plans)
      const isDefault = input.isDefault ?? false
      const rateFromInput = input.rate.effectiveFrom
        ? dayOf(input.rate.effectiveFrom, "The rate's start date")
        : null

      return db.transaction(async (tx) => {
        const [c] = await tx
          .select()
          .from(course)
          .where(eq(course.id, courseId))
          .for("update")
        if (!c) throw new ServiceError("invalid_input", "Choose a course.")
        await requirePermission(tx, input.actor, "fees.manage", {
          branchId: c.branchId,
        })
        if (c.status !== "draft" && c.status !== "active")
          throw new ServiceError(
            "invalid_input",
            "Only a draft or active course can get a new fee option."
          )
        // Checked under the course lock: a per-term fee is billed by the course's term, so a course with no term cannot have one.
        if (frequency === "per_term" && !c.termId)
          throw new ServiceError(
            "invalid_input",
            "A per-term fee needs a course that belongs to a term. Choose monthly, or put the course in a term first."
          )
        if (intakeId) {
          const [it] = await tx
            .select({ id: intake.id })
            .from(intake)
            .where(and(eq(intake.id, intakeId), eq(intake.courseId, courseId)))
          if (!it)
            throw new ServiceError(
              "invalid_input",
              "That intake does not belong to this course."
            )
        }
        const gradeLevelId = await eligibleGrade(
          tx,
          courseId,
          input.rate.gradeLevelId
        )
        const today = await todayFor(tx, now())
        let effectiveFrom = rateFromInput ?? today
        if (effectiveFrom < today)
          throw new ServiceError(
            "invalid_input",
            "A rate cannot start in the past."
          )
        // A rate that takes effect now must already cover the billing period that is running, or that period could never be billed: a monthly one starts on
        // the first of this month, a per-term one on the term's first day (once the term has begun). A rate dated in the future is left as the staff chose it.
        if (recurring && effectiveFrom === today) {
          if (frequency === "monthly") effectiveFrom = `${today.slice(0, 7)}-01`
          else if (c.termId) {
            const [t] = await tx
              .select({ startsOn: academicTerm.startsOn })
              .from(academicTerm)
              .where(eq(academicTerm.id, c.termId))
            if (t && t.startsOn < today) effectiveFrom = t.startsOn
          }
        }

        if (isDefault) await guardDefault(tx, courseId, intakeId)
        const [fs] = await tx
          .insert(feeStructure)
          .values({
            branchId: c.branchId,
            courseId,
            intakeId,
            name,
            isDefault: false,
            billingType,
            frequency,
            accessDurationMonths: months,
            overdueGraceDays: grace,
            overdueAction: action,
            isActive: true,
          })
          .returning()
        if (isDefault) {
          await takeDefault(tx, input.actor, courseId, fs!.id)
          await tx
            .update(feeStructure)
            .set({ isDefault: true })
            .where(eq(feeStructure.id, fs!.id))
        }
        const [fr] = await tx
          .insert(feeRate)
          .values({
            feeStructureId: fs!.id,
            gradeLevelId,
            amount,
            effectiveFrom,
            effectiveTo: null,
          })
          .returning()
        const planRows = plans.length
          ? await tx
              .insert(installmentOption)
              .values(plans.map((p) => ({ ...p, feeStructureId: fs!.id })))
              .returning()
          : []

        await writeAudit(tx, {
          actor: input.actor,
          action: "fee_structure.create",
          entityType: "fee_structure",
          entityId: fs!.id,
          after: {
            courseId,
            branchId: c.branchId,
            intakeId,
            name,
            isDefault,
            billingType,
            frequency,
            accessDurationMonths: months,
            overdueGraceDays: grace,
            overdueAction: action,
          },
        })
        await writeAudit(tx, {
          actor: input.actor,
          action: "fee_rate.create",
          entityType: "fee_rate",
          entityId: fr!.id,
          after: {
            feeStructureId: fs!.id,
            gradeLevelId,
            amount,
            effectiveFrom,
            effectiveTo: null,
          },
        })
        for (const p of planRows) {
          await writeAudit(tx, {
            actor: input.actor,
            action: "installment_option.create",
            entityType: "installment_option",
            entityId: p.id,
            after: {
              feeStructureId: fs!.id,
              name: p.name,
              installmentCount: p.installmentCount,
              downPaymentPercent: p.downPaymentPercent,
              intervalDays: p.intervalDays,
              surchargePercent: p.surchargePercent,
            },
          })
        }
        return (await record(tx, "all", fs!.id))[0]!
      })
    },

    /**
     * Changes the name, billing type or frequency (refused while active enrolments use the structure, D14), access months, overdue settings (`null`
     * clears them, so the organization's apply), the default flag or the active flag. A field left out stays; nothing changed writes no audit row.
     */
    async update(input: {
      actor: string
      feeStructureId: string
      name?: string
      billingType?: string
      frequency?: string | null
      accessDurationMonths?: number | null
      overdueGraceDays?: number | null
      overdueAction?: string | null
      isDefault?: boolean
      isActive?: boolean
    }): Promise<FeeStructureRecord> {
      const id = idOf(input.feeStructureId, "a fee structure")
      const name =
        input.name === undefined
          ? undefined
          : nameOf(input.name, "A fee structure")
      const billingType =
        input.billingType === undefined
          ? undefined
          : billingOf(input.billingType)
      const months = monthsOf(input.accessDurationMonths)
      const grace = graceOf(input.overdueGraceDays)
      const action = actionOf(input.overdueAction)
      return db.transaction(async (tx) => {
        const { c, s } = await lockStructure(tx, input.actor, id)
        const nextType = billingType ?? (s.billingType as FeeBillingType)
        const recurring = nextType === "recurring"
        let nextFrequency: FeeStructureFrequency | null
        if (recurring) {
          const wanted =
            input.frequency !== undefined ? input.frequency : s.frequency
          if (!wanted)
            throw new ServiceError(
              "invalid_input",
              "A recurring fee needs a frequency."
            )
          nextFrequency = frequencyOf(wanted)
        } else {
          if (input.frequency)
            throw new ServiceError(
              "invalid_input",
              "A one-time package has no frequency."
            )
          nextFrequency = null
        }
        let nextMonths = months === undefined ? s.accessDurationMonths : months
        if (recurring) {
          if (months !== undefined && months !== null)
            throw new ServiceError(
              "invalid_input",
              "Access duration is only for a one-time package."
            )
          nextMonths = null
        }
        const typeChanged =
          nextType !== s.billingType || nextFrequency !== s.frequency
        if (typeChanged) {
          if (nextFrequency === "per_term" && !c.termId)
            throw new ServiceError(
              "invalid_input",
              "A per-term fee needs a course that belongs to a term. Choose monthly, or put the course in a term first."
            )
          const today = await todayFor(tx, now())
          // Enrolments billed through this option, and those billed through it as an alternate (a fee exception that has not ended).
          const [r] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(enrollment)
            .where(
              and(
                // Billable, not only active: an enrolment completed by a promotion is still billed.
                or(
                  eq(enrollment.status, "active"),
                  and(
                    eq(enrollment.status, "completed"),
                    eq(enrollment.endReason, "promoted")
                  )
                ),
                sql`(${enrollment.feeStructureId} = ${id} OR EXISTS (SELECT 1 FROM ${feeException} WHERE ${feeException.enrollmentId} = ${enrollment.id} AND ${feeException.kind} = 'alternate_option' AND ${feeException.alternateFeeStructureId} = ${id} AND (${feeException.effectiveTo} IS NULL OR ${feeException.effectiveTo} > ${today})))`
              )
            )
          if (r!.n > 0)
            throw new ServiceError(
              "invalid_input",
              `${r!.n} active enrolment${r!.n === 1 ? " uses" : "s use"} this fee option, so its billing type and frequency cannot change. Add a new option instead.`
            )
          if (recurring) {
            const [p] = await tx
              .select({ id: installmentOption.id })
              .from(installmentOption)
              .where(eq(installmentOption.feeStructureId, id))
              .limit(1)
            if (p)
              throw new ServiceError(
                "invalid_input",
                "This option has installment plans, which a recurring fee cannot have. Add a new option instead."
              )
          }
        }
        const nextActive = input.isActive ?? s.isActive
        let nextDefault = input.isDefault ?? s.isDefault
        if (!nextActive && input.isDefault === true)
          throw new ServiceError(
            "invalid_input",
            "An inactive fee option cannot be the default."
          )
        if (!nextActive) nextDefault = false
        const becomesDefault = nextDefault && !(s.isDefault && s.isActive)
        if (becomesDefault) await guardDefault(tx, s.courseId!, s.intakeId)

        const change = {
          ...(name !== undefined && name !== s.name ? { name } : {}),
          ...(nextType !== s.billingType ? { billingType: nextType } : {}),
          ...(nextFrequency !== s.frequency
            ? { frequency: nextFrequency }
            : {}),
          ...(nextMonths !== s.accessDurationMonths
            ? { accessDurationMonths: nextMonths }
            : {}),
          ...(grace !== undefined && grace !== s.overdueGraceDays
            ? { overdueGraceDays: grace }
            : {}),
          ...(action !== undefined && action !== s.overdueAction
            ? { overdueAction: action }
            : {}),
          ...(nextActive !== s.isActive ? { isActive: nextActive } : {}),
        }
        const defaultChanged = nextDefault !== s.isDefault
        if (defaultChanged && nextDefault)
          await takeDefault(tx, input.actor, s.courseId!, id)
        if (Object.keys(change).length > 0 || defaultChanged) {
          await tx
            .update(feeStructure)
            .set({
              ...change,
              ...(defaultChanged ? { isDefault: nextDefault } : {}),
            })
            .where(eq(feeStructure.id, id))
        }
        if (Object.keys(change).length > 0) {
          const pick = (o: Record<string, unknown>) =>
            Object.fromEntries(Object.keys(change).map((k) => [k, o[k]]))
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_structure.update",
            entityType: "fee_structure",
            entityId: id,
            before: pick(s),
            after: pick({ ...s, ...change }),
          })
        }
        if (defaultChanged) {
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_structure.default_change",
            entityType: "fee_structure",
            entityId: id,
            before: { isDefault: s.isDefault },
            after: { isDefault: nextDefault },
          })
        }
        return (await record(tx, "all", id))[0]!
      })
    },

    /**
     * Adds a rate for a grade (or all grades) that takes effect on `effectiveFrom` (today or later). The rate for that grade that applies on that day ends
     * there, so nothing overlaps (D5). Refused when a rate for the same grade already starts on or after that day: end or remove it first.
     */
    async addRate(input: {
      actor: string
      feeStructureId: string
      gradeLevelId?: string | null
      amount: string
      effectiveFrom: string
    }): Promise<FeeStructureRecord> {
      const id = idOf(input.feeStructureId, "a fee structure")
      const amount = amountOf(input.amount)
      const from = dayOf(input.effectiveFrom, "The rate's start date")
      return db.transaction(async (tx) => {
        const { c, s } = await lockStructure(tx, input.actor, id)
        const grade = await eligibleGrade(tx, s.courseId!, input.gradeLevelId)
        const today = await todayFor(tx, now())
        if (from < today)
          throw new ServiceError(
            "invalid_input",
            "A rate cannot start in the past."
          )
        if (s.billingType === "one_time_package") {
          const live = await tx
            .select({
              name: installmentOption.name,
              surchargePercent: installmentOption.surchargePercent,
            })
            .from(installmentOption)
            .where(
              and(
                eq(installmentOption.feeStructureId, id),
                eq(installmentOption.isActive, true)
              )
            )
          assertFitsInvoice(amount, live)
        }
        const same = await tx
          .select()
          .from(feeRate)
          .where(
            and(
              eq(feeRate.feeStructureId, id),
              grade
                ? eq(feeRate.gradeLevelId, grade)
                : sql`${feeRate.gradeLevelId} IS NULL`
            )
          )
        if (same.some((r) => r.effectiveFrom >= from))
          throw new ServiceError(
            "invalid_input",
            "A rate for this grade already starts on or after that date. End or remove it first, or choose a later date."
          )
        // The first rate for a grade that takes effect now must reach back to the start of the running billing period, as a new option's first rate does.
        let start = from
        if (
          same.length === 0 &&
          s.billingType === "recurring" &&
          from === today
        ) {
          if (s.frequency === "monthly") start = `${today.slice(0, 7)}-01`
          else if (c.termId) {
            const [t] = await tx
              .select({ startsOn: academicTerm.startsOn })
              .from(academicTerm)
              .where(eq(academicTerm.id, c.termId))
            if (t && t.startsOn < today) start = t.startsOn
          }
        }
        const newRateId = randomUUID()
        const covering = same.find(
          (r) =>
            r.effectiveFrom < from &&
            (r.effectiveTo === null || r.effectiveTo > from)
        )
        if (covering) {
          await tx
            .update(feeRate)
            .set({ effectiveTo: from })
            .where(eq(feeRate.id, covering.id))
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_rate.end",
            entityType: "fee_rate",
            entityId: covering.id,
            before: { effectiveTo: covering.effectiveTo },
            after: { effectiveTo: from, cutBy: newRateId },
          })
        }
        const [fr] = await tx
          .insert(feeRate)
          .values({
            id: newRateId,
            feeStructureId: id,
            gradeLevelId: grade,
            amount,
            effectiveFrom: start,
            effectiveTo: null,
          })
          .returning()
        await writeAudit(tx, {
          actor: input.actor,
          action: "fee_rate.create",
          entityType: "fee_rate",
          entityId: fr!.id,
          after: {
            feeStructureId: id,
            gradeLevelId: grade,
            amount,
            effectiveFrom: start,
            effectiveTo: null,
          },
        })
        return (await record(tx, "all", id))[0]!
      })
    },

    /**
     * Ends a rate that already applies: `effectiveTo` (exclusive, today or later, after the start, before its current end) is the first day it no
     * longer applies. A rate that has not started yet is removed instead, and the rate it cut short is reopened.
     */
    async endRate(input: {
      actor: string
      rateId: string
      effectiveTo?: string | null
    }): Promise<FeeStructureRecord> {
      const rateId = idOf(input.rateId, "a rate")
      const to = input.effectiveTo
        ? dayOf(input.effectiveTo, "The end date")
        : null
      const [peek] = await db
        .select({ feeStructureId: feeRate.feeStructureId })
        .from(feeRate)
        .where(eq(feeRate.id, rateId))
      if (!peek) throw new ServiceError("not_found", "Rate not found.")
      return db.transaction(async (tx) => {
        const { s } = await lockStructure(tx, input.actor, peek.feeStructureId)
        const [r] = await tx
          .select()
          .from(feeRate)
          .where(eq(feeRate.id, rateId))
          .for("update")
        if (!r) throw new ServiceError("not_found", "Rate not found.")
        const today = await todayFor(tx, now())
        if (r.effectiveFrom > today) {
          // The screen asked to end a rate that was running when it loaded; now it has not started. Deleting it would be a different change, so refuse.
          if (to)
            throw new ServiceError(
              "invalid_input",
              "This rate has not started yet, so it cannot be given an end date. Remove it instead."
            )
          // A billing run may bill periods ahead of today (its lead days), so a rate that starts later can already have priced an invoice. Such a
          // rate stays: the issued invoice would otherwise point at a price that no longer exists.
          const [used] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(invoiceItem)
            .where(
              and(
                eq(invoiceItem.feeStructureId, s.id),
                eq(invoiceItem.kind, "recurring_fee"),
                sql`${invoiceItem.cancelledAt} IS NULL`,
                sql`${invoiceItem.periodStart} >= ${r.effectiveFrom}`,
                r.effectiveTo
                  ? sql`${invoiceItem.periodStart} < ${r.effectiveTo}`
                  : undefined
              )
            )
          if (used!.n > 0)
            throw new ServiceError(
              "invalid_input",
              "An invoice has already been issued for a period this rate covers, so it cannot be removed."
            )
          await tx.delete(feeRate).where(eq(feeRate.id, rateId))
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_rate.delete",
            entityType: "fee_rate",
            entityId: rateId,
            before: {
              feeStructureId: s.id,
              gradeLevelId: r.gradeLevelId,
              amount: r.amount,
              effectiveFrom: r.effectiveFrom,
              effectiveTo: r.effectiveTo,
            },
          })
          // Reopen the rate this one cut short, to the end date it had before (open-ended or not), but only when this rate's own `addRate` cut it
          // (the audit row names this rate) and nothing has changed it since. A rate that was ended explicitly stays ended.
          const [prev] = await tx
            .select()
            .from(feeRate)
            .where(
              and(
                eq(feeRate.feeStructureId, s.id),
                r.gradeLevelId
                  ? eq(feeRate.gradeLevelId, r.gradeLevelId)
                  : sql`${feeRate.gradeLevelId} IS NULL`,
                eq(feeRate.effectiveTo, r.effectiveFrom)
              )
            )
          if (prev) {
            const [cut] = await tx
              .select({ before: auditLog.beforeData })
              .from(auditLog)
              .where(
                and(
                  eq(auditLog.action, "fee_rate.end"),
                  eq(auditLog.entityId, prev.id),
                  sql`${auditLog.afterData}->>'cutBy' = ${rateId}`
                )
              )
              .orderBy(desc(auditLog.createdAt))
              .limit(1)
            if (cut) {
              const was = ((
                cut.before as { effectiveTo?: string | null } | null
              )?.effectiveTo ?? null) as string | null
              // Reopened no later than the start of the next rate scheduled for the same grade, so removing a rate from the middle cannot make two
              // rates overlap. The audit row then names that next rate and keeps the original end, so removing it in turn restores the original.
              const [next] = await tx
                .select({ id: feeRate.id, from: feeRate.effectiveFrom })
                .from(feeRate)
                .where(
                  and(
                    eq(feeRate.feeStructureId, s.id),
                    r.gradeLevelId
                      ? eq(feeRate.gradeLevelId, r.gradeLevelId)
                      : sql`${feeRate.gradeLevelId} IS NULL`,
                    sql`${feeRate.effectiveFrom} > ${r.effectiveFrom}`
                  )
                )
                .orderBy(asc(feeRate.effectiveFrom))
                .limit(1)
              const reopenTo =
                next && (was === null || was > next.from) ? next.from : was
              await tx
                .update(feeRate)
                .set({ effectiveTo: reopenTo })
                .where(eq(feeRate.id, prev.id))
              await writeAudit(tx, {
                actor: input.actor,
                action: "fee_rate.end",
                entityType: "fee_rate",
                entityId: prev.id,
                before: {
                  effectiveTo: reopenTo !== was ? was : prev.effectiveTo,
                },
                after: {
                  effectiveTo: reopenTo,
                  ...(reopenTo !== was ? { cutBy: next!.id } : {}),
                },
              })
            }
          }
        } else {
          if (!to)
            throw new ServiceError(
              "invalid_input",
              "Choose the date the rate ends."
            )
          if (to < today)
            throw new ServiceError(
              "invalid_input",
              "A rate cannot end in the past."
            )
          if (to <= r.effectiveFrom)
            throw new ServiceError(
              "invalid_input",
              "The end date must be after the start date."
            )
          if (r.effectiveTo !== null && to >= r.effectiveTo)
            throw new ServiceError(
              "invalid_input",
              "The rate already ends before that date."
            )
          await tx
            .update(feeRate)
            .set({ effectiveTo: to })
            .where(eq(feeRate.id, rateId))
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_rate.end",
            entityType: "fee_rate",
            entityId: rateId,
            before: { effectiveTo: r.effectiveTo },
            after: { effectiveTo: to },
          })
        }
        return (await record(tx, "all", s.id))[0]!
      })
    },

    /** Adds an installment plan to a one-time package. */
    async addInstallmentOption(
      input: { actor: string; feeStructureId: string } & InstallmentInput
    ): Promise<FeeStructureRecord> {
      const id = idOf(input.feeStructureId, "a fee structure")
      const plan = installmentOf(input)
      return db.transaction(async (tx) => {
        const { s } = await lockStructure(tx, input.actor, id)
        if (s.billingType !== "one_time_package")
          throw new ServiceError(
            "invalid_input",
            "Installment plans are only for a one-time package."
          )
        await assertPlanFitsRates(tx, id, plan)
        const [p] = await tx
          .insert(installmentOption)
          .values({ ...plan, feeStructureId: id })
          .returning()
          .catch((err) => {
            if (isConstraintError(err, "installment_option_structure_name_uq"))
              throw new ServiceError(
                "invalid_input",
                "This fee option already has an installment plan with that name."
              )
            throw err
          })
        await writeAudit(tx, {
          actor: input.actor,
          action: "installment_option.create",
          entityType: "installment_option",
          entityId: p!.id,
          after: { feeStructureId: id, ...plan },
        })
        return (await record(tx, "all", id))[0]!
      })
    },

    /** Changes an installment plan or switches it off. Issued invoices keep the schedule they were made with. */
    async updateInstallmentOption(input: {
      actor: string
      optionId: string
      name?: string
      installmentCount?: number
      downPaymentPercent?: string
      intervalDays?: number
      surchargePercent?: string
      isActive?: boolean
    }): Promise<FeeStructureRecord> {
      const optionId = idOf(input.optionId, "an installment plan")
      const [peek] = await db
        .select({ feeStructureId: installmentOption.feeStructureId })
        .from(installmentOption)
        .where(eq(installmentOption.id, optionId))
      if (!peek)
        throw new ServiceError("not_found", "Installment plan not found.")
      return db.transaction(async (tx) => {
        const { s } = await lockStructure(tx, input.actor, peek.feeStructureId)
        const [before] = await tx
          .select()
          .from(installmentOption)
          .where(eq(installmentOption.id, optionId))
          .for("update")
        if (!before)
          throw new ServiceError("not_found", "Installment plan not found.")
        const next = installmentOf({
          name: input.name ?? before.name,
          installmentCount: input.installmentCount ?? before.installmentCount,
          downPaymentPercent:
            input.downPaymentPercent ?? before.downPaymentPercent,
          intervalDays: input.intervalDays ?? before.intervalDays,
          surchargePercent: input.surchargePercent ?? before.surchargePercent,
        })
        const isActive = input.isActive ?? before.isActive
        if (isActive) await assertPlanFitsRates(tx, s.id, next)
        const same =
          next.name === before.name &&
          next.installmentCount === before.installmentCount &&
          Number(next.downPaymentPercent) ===
            Number(before.downPaymentPercent) &&
          next.intervalDays === before.intervalDays &&
          Number(next.surchargePercent) === Number(before.surchargePercent) &&
          isActive === before.isActive
        if (!same) {
          await tx
            .update(installmentOption)
            .set({ ...next, isActive })
            .where(eq(installmentOption.id, optionId))
            .catch((err) => {
              if (
                isConstraintError(err, "installment_option_structure_name_uq")
              )
                throw new ServiceError(
                  "invalid_input",
                  "This fee option already has an installment plan with that name."
                )
              throw err
            })
          await writeAudit(tx, {
            actor: input.actor,
            action: "installment_option.update",
            entityType: "installment_option",
            entityId: optionId,
            before: {
              name: before.name,
              installmentCount: before.installmentCount,
              downPaymentPercent: before.downPaymentPercent,
              intervalDays: before.intervalDays,
              surchargePercent: before.surchargePercent,
              isActive: before.isActive,
            },
            after: { ...next, isActive },
          })
        }
        return (await record(tx, "all", s.id))[0]!
      })
    },
  }

  /** A structure limited to one intake cannot replace a course-wide default (D1: one default per course). */
  async function guardDefault(
    tx: Tx,
    courseId: string,
    intakeId: string | null
  ) {
    if (!intakeId) return
    const [wide] = await tx
      .select({ id: feeStructure.id })
      .from(feeStructure)
      .where(
        and(
          eq(feeStructure.courseId, courseId),
          eq(feeStructure.isDefault, true),
          eq(feeStructure.isActive, true),
          sql`${feeStructure.intakeId} IS NULL`
        )
      )
    if (wide)
      throw new ServiceError(
        "invalid_input",
        "This course already has a default fee option for all intakes. A course has one default, so make the option for this intake a normal option, or switch the course default first."
      )
  }
}

export type FeeStructureService = ReturnType<typeof createFeeStructureService>
