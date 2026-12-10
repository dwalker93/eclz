import { and, eq } from "drizzle-orm"
import {
  course,
  enrollment,
  feeException,
  feeStructure,
} from "@workspace/db/schema"
import { writeAudit, isConstraintError } from "./audit"
import { isCalendarDay } from "./dates"
import { requireModule } from "./authorization"
import { loadOrganization, todayFor } from "./lookups"
import { ServiceError } from "./errors"
import { type Db } from "./types"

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
        const [peek] = await tx
          .select({ courseId: enrollment.courseId })
          .from(enrollment)
          .where(eq(enrollment.id, input.enrollmentId))
        if (!peek) throw new ServiceError("not_found", "Enrolment not found.")
        // Course first, then the enrolment, then the fee options: the order a fee option change takes its locks in. The enrolment lock holds off an
        // invoice insert for it (which locks the row FOR SHARE), so a billing run either sees this exception or finishes before it is saved.
        await tx
          .select({ id: course.id })
          .from(course)
          .where(eq(course.id, peek.courseId))
          .for("update")
        const [enr] = await tx
          .select()
          .from(enrollment)
          .where(eq(enrollment.id, input.enrollmentId))
          .for("update")
        if (!enr) throw new ServiceError("not_found", "Enrolment not found.")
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
