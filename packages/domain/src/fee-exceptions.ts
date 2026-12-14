import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import {
  branch,
  course,
  enrollment,
  feeException,
  feeStructure,
  student,
  user,
} from "@workspace/db/schema"
import { writeAudit, isConstraintError } from "./audit"
import { isCalendarDay } from "./dates"
import { requireModule } from "./authorization"
import { loadOrganization, todayFor } from "./lookups"
import { ServiceError } from "./errors"
import { type Db } from "./types"

export const FEE_EXCEPTION_STATUSES = ["active", "scheduled", "ended"] as const
export type FeeExceptionStatus = (typeof FEE_EXCEPTION_STATUSES)[number]

/**
 * Where an exception stands on a day (the organization's): `scheduled` before it starts, `ended` once its exclusive end day has come, else `active`.
 * The directory's filter and its counts use the same rule in SQL (`statusSql`), so a row, a filter and a card never disagree.
 */
export function feeExceptionStatus(
  e: { effectiveFrom: string; effectiveTo: string | null },
  today: string
): FeeExceptionStatus {
  if (e.effectiveFrom > today) return "scheduled"
  if (e.effectiveTo !== null && e.effectiveTo <= today) return "ended"
  return "active"
}

const statusSql = (today: string): SQL<FeeExceptionStatus> =>
  sql<FeeExceptionStatus>`CASE WHEN ${feeException.effectiveFrom} > ${today}::date THEN 'scheduled' WHEN ${feeException.effectiveTo} IS NOT NULL AND ${feeException.effectiveTo} <= ${today}::date THEN 'ended' ELSE 'active' END`

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`)

export interface CreateFeeException {
  enrollmentId: string
  kind: "alternate_option" | "discount"
  alternateFeeStructureId?: string
  discountType?: "percent" | "fixed"
  discountValue?: string
  effectiveFrom: string
  /** Exclusive end. */
  effectiveTo?: string | null
  reason: string
  createdBy: string
}

export function createFeeExceptionService(
  db: Db,
  opts: { now?: () => Date } = {}
) {
  const now = () => (opts.now ?? (() => new Date()))()
  return {
    /** D15 to D22: needs the fee_exceptions module to be on. Ones already created keep applying if it is later switched off (D21). */
    async createFeeException(input: CreateFeeException) {
      if (!input.reason.trim())
        throw new ServiceError("reason_required", "A reason is required.")
      if (
        !isCalendarDay(input.effectiveFrom) ||
        (input.effectiveTo != null && !isCalendarDay(input.effectiveTo))
      )
        throw new ServiceError(
          "invalid_input",
          "Dates must be real calendar days like 2027-03-31."
        )
      return db.transaction(async (tx) => {
        const org = await loadOrganization(tx)
        if (
          (org.enabledModules as Record<string, boolean>)?.fee_exceptions !==
          true
        ) {
          throw new ServiceError(
            "module_disabled",
            "Fee exceptions are not switched on."
          )
        }
        // The enrolment first, then its course, then the fee options: the order `promotion.confirm` takes enrolment and course locks in (it locks its
        // source enrolments, then the target courses), so a confirm that moves one student into this course while another enrolment of the class is
        // being given an exception cannot wait on each other. The enrolment lock also holds off an invoice insert for it (which locks the row FOR
        // SHARE), so a billing run either sees this exception or finishes before it is saved. The course cannot change under the enrolment lock.
        const [enr] = await tx
          .select()
          .from(enrollment)
          .where(eq(enrollment.id, input.enrollmentId))
          .for("update")
        if (!enr) throw new ServiceError("not_found", "Enrolment not found.")
        await tx
          .select({ id: course.id })
          .from(course)
          .where(eq(course.id, enr.courseId))
          .for("update")
        if (enr.status !== "active")
          throw new ServiceError(
            "exception_invalid",
            "The enrolment is not active."
          )
        if (input.effectiveTo && input.effectiveTo <= input.effectiveFrom) {
          throw new ServiceError(
            "exception_invalid",
            "The end date must be after the start date."
          )
        }
        if (input.kind === "alternate_option") {
          if (
            !input.alternateFeeStructureId ||
            input.discountType ||
            input.discountValue
          ) {
            throw new ServiceError(
              "exception_invalid",
              "An alternate option needs only the other fee option."
            )
          }
          // Share-locked until commit: a change of the option's billing type or frequency takes the row lock first, so it either waits for this
          // exception to be saved (and then sees it) or finishes before it is checked here.
          const [alt] = await tx
            .select()
            .from(feeStructure)
            .where(eq(feeStructure.id, input.alternateFeeStructureId))
            .for("share")
          if (!alt || alt.courseId !== enr.courseId || !alt.isActive) {
            throw new ServiceError(
              "exception_invalid",
              "The alternate option must be an active option of the same class."
            )
          }
          if (alt.billingType !== "recurring")
            throw new ServiceError(
              "exception_invalid",
              "The alternate option must be a recurring fee."
            )
          // Periods are built from the enrolled option, so the alternate must bill on the same cycle (monthly or per term).
          const [base] = enr.feeStructureId
            ? await tx
                .select()
                .from(feeStructure)
                .where(eq(feeStructure.id, enr.feeStructureId))
                .for("share")
            : []
          if (!base)
            throw new ServiceError(
              "exception_invalid",
              "The enrolment has no fee option for an alternate to replace."
            )
          if (alt.frequency !== base.frequency) {
            throw new ServiceError(
              "exception_invalid",
              "The alternate option must bill on the same cycle (monthly or per term) as the enrolled fee option."
            )
          }
        } else {
          if (
            !input.discountType ||
            input.discountValue === undefined ||
            input.alternateFeeStructureId
          ) {
            throw new ServiceError(
              "exception_invalid",
              "A discount needs a type and a value."
            )
          }
          const v = Number(input.discountValue)
          if (!(v > 0) || (input.discountType === "percent" && v > 100)) {
            throw new ServiceError(
              "exception_invalid",
              "The discount value is out of range."
            )
          }
        }
        try {
          const [row] = await tx
            .insert(feeException)
            .values({
              enrollmentId: enr.id,
              courseId: enr.courseId,
              kind: input.kind,
              alternateFeeStructureId: input.alternateFeeStructureId ?? null,
              discountType: input.discountType ?? null,
              discountValue: input.discountValue ?? null,
              effectiveFrom: input.effectiveFrom,
              effectiveTo: input.effectiveTo ?? null,
              reason: input.reason.trim(),
              createdBy: input.createdBy,
            })
            .returning()
          await writeAudit(tx, {
            actor: input.createdBy,
            action: "fee_exception.create",
            entityType: "fee_exception",
            entityId: row!.id,
            after: row,
            reason: input.reason.trim(),
          })
          return row!
        } catch (err) {
          if (isConstraintError(err, "fee_exception_no_overlap")) {
            throw new ServiceError(
              "exception_invalid",
              "Another exception of this kind already covers those dates."
            )
          }
          throw err
        }
      })
    },

    /**
     * The fee exceptions the caller may see (`scope`: `"all"` or the branch ids where they hold `fees.override`), one page and how many match in all. Reads do not
     * need the module to be on: exceptions that exist keep applying when it is switched off (D22), so they stay visible. Filters: `search` (student name or
     * number), `courseId`, `kind` and `status` (on the organization's day). A course outside `scope` matches nothing. Newest start first.
     */
    async list(input: {
      scope: "all" | string[]
      search?: string
      courseId?: string
      kind?: "alternate_option" | "discount"
      status?: FeeExceptionStatus
      limit?: number
      offset?: number
    }) {
      const empty = { exceptions: [], total: 0 }
      if (input.scope !== "all" && input.scope.length === 0) return empty
      const today = await todayFor(db, now())
      const status = statusSql(today)
      const creator = alias(user, "creator")
      const ender = alias(user, "ender")
      const conds: SQL[] = []
      if (input.scope !== "all") conds.push(inArray(course.branchId, input.scope))
      if (input.courseId) conds.push(eq(feeException.courseId, input.courseId))
      if (input.kind) conds.push(eq(feeException.kind, input.kind))
      if (input.status) conds.push(sql`${status} = ${input.status}`)
      const term = input.search?.trim()
      if (term) {
        const like = `%${likeEscape(term)}%`
        conds.push(sql`(${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like})`)
      }
      const where = conds.length > 0 ? and(...conds) : undefined
      const [counted] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(feeException)
        .innerJoin(enrollment, eq(enrollment.id, feeException.enrollmentId))
        .innerJoin(student, eq(student.id, enrollment.studentId))
        .innerJoin(course, eq(course.id, feeException.courseId))
        .where(where)
      const exceptions = await db
        .select({
          id: feeException.id,
          enrollmentId: feeException.enrollmentId,
          studentId: student.id,
          studentName: student.fullName,
          studentNo: student.studentNo,
          courseId: course.id,
          courseName: course.name,
          branchId: branch.id,
          branchName: branch.name,
          kind: feeException.kind,
          alternateFeeStructureId: feeException.alternateFeeStructureId,
          alternateFeeName: feeStructure.name,
          discountType: feeException.discountType,
          discountValue: feeException.discountValue,
          effectiveFrom: feeException.effectiveFrom,
          effectiveTo: feeException.effectiveTo,
          reason: feeException.reason,
          createdByName: sql<string | null>`COALESCE(NULLIF(${creator.name}, ''), ${creator.email}, ${creator.username})`,
          endedByName: sql<string | null>`COALESCE(NULLIF(${ender.name}, ''), ${ender.email}, ${ender.username})`,
          createdAt: feeException.createdAt,
          status,
        })
        .from(feeException)
        .innerJoin(enrollment, eq(enrollment.id, feeException.enrollmentId))
        .innerJoin(student, eq(student.id, enrollment.studentId))
        .innerJoin(course, eq(course.id, feeException.courseId))
        .innerJoin(branch, eq(branch.id, course.branchId))
        .leftJoin(feeStructure, eq(feeStructure.id, feeException.alternateFeeStructureId))
        .leftJoin(creator, eq(creator.id, feeException.createdBy))
        .leftJoin(ender, eq(ender.id, feeException.endedBy))
        .where(where)
        .orderBy(desc(feeException.effectiveFrom), desc(feeException.createdAt), asc(feeException.id))
        .limit(Math.min(Math.max(input.limit ?? 50, 1), 200))
        .offset(Math.max(input.offset ?? 0, 0))
      return { exceptions, total: counted!.n }
    },

    /**
     * The picker's first step: students who have at least one ACTIVE enrolment in a course of `scope` (the caller's `fees.override` branches), found by name
     * or student number, by name. This is the only student lookup the add form needs, so it does not depend on `students.read`, and it reveals nothing about a
     * student with no active enrolment in those branches. At most `limit` (default 8, at most 20); `search` of fewer than two characters finds nothing.
     */
    async pickStudents(input: { scope: "all" | string[]; search: string; limit?: number }) {
      const term = input.search.trim()
      if (term.length < 2 || (input.scope !== "all" && input.scope.length === 0)) return { students: [] }
      const like = `%${likeEscape(term)}%`
      const conds: SQL[] = [
        eq(enrollment.status, "active"),
        sql`(${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like})`,
      ]
      if (input.scope !== "all") conds.push(inArray(course.branchId, input.scope))
      const students = await db
        .selectDistinct({ id: student.id, fullName: student.fullName, studentNo: student.studentNo })
        .from(enrollment)
        .innerJoin(student, eq(student.id, enrollment.studentId))
        .innerJoin(course, eq(course.id, enrollment.courseId))
        .where(and(...conds))
        .orderBy(asc(student.fullName), asc(student.studentNo), asc(student.id))
        .limit(Math.min(Math.max(input.limit ?? 8, 1), 20))
      return { students }
    },

    /**
     * The picker's second step: the ACTIVE enrolments of one student in a course of `scope`, with the fee option each is on. An enrolment in a branch outside
     * `scope`, or one that is not active, is not listed: an exception cannot attach to it.
     */
    async pickEnrollments(input: { scope: "all" | string[]; studentId: string }) {
      if (input.scope !== "all" && input.scope.length === 0) return { enrollments: [] }
      const conds: SQL[] = [eq(enrollment.studentId, input.studentId), eq(enrollment.status, "active")]
      if (input.scope !== "all") conds.push(inArray(course.branchId, input.scope))
      const rows = await db
        .select({
          id: enrollment.id,
          studentId: student.id,
          studentNo: student.studentNo,
          fullName: student.fullName,
          courseId: course.id,
          courseName: course.name,
          branchId: branch.id,
          branchName: branch.name,
          feeStructureId: feeStructure.id,
          feeStructureName: feeStructure.name,
        })
        .from(enrollment)
        .innerJoin(student, eq(student.id, enrollment.studentId))
        .innerJoin(course, eq(course.id, enrollment.courseId))
        .innerJoin(branch, eq(branch.id, course.branchId))
        .leftJoin(feeStructure, eq(feeStructure.id, enrollment.feeStructureId))
        .where(and(...conds))
        .orderBy(asc(course.name), asc(enrollment.id))
      return {
        enrollments: rows.map((r) => ({
          id: r.id,
          status: "active" as const,
          student: { id: r.studentId, studentNo: r.studentNo, fullName: r.fullName },
          course: { id: r.courseId, name: r.courseName, branch: { id: r.branchId, name: r.branchName } },
          feeStructure: r.feeStructureId ? { id: r.feeStructureId, name: r.feeStructureName ?? "" } : null,
        })),
      }
    },

    /**
     * The directory's cards for the same `scope`, not narrowed by any filter: how many exceptions in all, by status on the organization's day, and by kind (every
     * status). `enabled` says whether the module is on, so the screen can hide "Add" while old exceptions stay visible (D22).
     */
    async summary(input: { scope: "all" | string[] }) {
      const org = await loadOrganization(db)
      const enabled = (org.enabledModules as Record<string, boolean> | null)?.fee_exceptions === true
      const zero = { total: 0, active: 0, scheduled: 0, ended: 0, alternateOptions: 0, discounts: 0, enabled }
      if (input.scope !== "all" && input.scope.length === 0) return zero
      const today = await todayFor(db, now())
      const status = statusSql(today)
      const [r] = await db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`(count(*) FILTER (WHERE ${status} = 'active'))::int`,
          scheduled: sql<number>`(count(*) FILTER (WHERE ${status} = 'scheduled'))::int`,
          ended: sql<number>`(count(*) FILTER (WHERE ${status} = 'ended'))::int`,
          alternateOptions: sql<number>`(count(*) FILTER (WHERE ${feeException.kind} = 'alternate_option'))::int`,
          discounts: sql<number>`(count(*) FILTER (WHERE ${feeException.kind} = 'discount'))::int`,
        })
        .from(feeException)
        .innerJoin(course, eq(course.id, feeException.courseId))
        .where(input.scope === "all" ? undefined : inArray(course.branchId, input.scope))
      return { ...r!, enabled }
    },

    /** Ends an exception (D18). Never deleted. Periods already invoiced are not changed. */
    async endFeeException(input: {
      exceptionId: string
      endedBy: string
      effectiveTo?: string
    }) {
      if (input.effectiveTo !== undefined && !isCalendarDay(input.effectiveTo))
        throw new ServiceError(
          "invalid_input",
          "Dates must be real calendar days like 2027-03-31."
        )
      return db.transaction(async (tx) => {
        // K: ending is gated too; exceptions that exist keep applying unchanged while the module is off.
        await requireModule(tx, "fee_exceptions")
        const today = input.effectiveTo ?? (await todayFor(tx, now()))
        const [ex] = await tx
          .select()
          .from(feeException)
          .where(eq(feeException.id, input.exceptionId))
          .for("update")
        if (!ex) throw new ServiceError("not_found", "Exception not found.")
        if (ex.effectiveTo && ex.effectiveTo <= today)
          throw new ServiceError("exception_invalid", "It has already ended.")
        if (today <= ex.effectiveFrom)
          throw new ServiceError(
            "exception_invalid",
            "The end date must be after the start date."
          )
        const [row] = await tx
          .update(feeException)
          .set({ effectiveTo: today, endedBy: input.endedBy })
          .where(and(eq(feeException.id, ex.id)))
          .returning()
        await writeAudit(tx, {
          actor: input.endedBy,
          action: "fee_exception.end",
          entityType: "fee_exception",
          entityId: ex.id,
          before: { effectiveTo: ex.effectiveTo },
          after: { effectiveTo: today },
        })
        return row!
      })
    },
  }
}
export type FeeExceptionService = ReturnType<typeof createFeeExceptionService>
