import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm"
import {
  academicTerm,
  course,
  enrollment,
  feeStructure,
  invoiceItem,
} from "@workspace/db/schema"
import { writeAudit } from "./audit"
import {
  canonicalUuid,
  requirePermission,
  resolveIdentity,
} from "./authorization"
import { isCalendarDay } from "./dates"
import { ServiceError } from "./errors"
import { gradeOn, rateFor, todayFor } from "./lookups"
import type { Db, Tx } from "./types"

const NAME_MAX = 120

export type TermPhase = "upcoming" | "running" | "ended"

export type TermRecord = {
  id: string
  name: string
  /** First day. */
  startsOn: string
  /** Last day (a display date: the one exception to the end-exclusive convention). */
  endsOn: string
  isCurrent: boolean
  /** From the organization's local date: before the first day, within the term, after the last day. */
  phase: TermPhase
  /** Courses in this term that are not archived, in the branches the caller may see (all of them for an all-branches role). */
  courseCount: number
  /**
   * A per-term fee has been billed for a course in this term. Billing keys its period on the term's first day and skips a period it already billed,
   * so the dates can no longer change: a new first day would bill the term again. Not limited to the caller's branches: the form needs the fact.
   */
  datesLocked: boolean
}

function termName(raw: string): string {
  const v = (raw ?? "").trim().replace(/\s+/g, " ")
  if (!v) throw new ServiceError("invalid_input", "A term needs a name.")
  if (v.length > NAME_MAX)
    throw new ServiceError(
      "invalid_input",
      `A term name is at most ${NAME_MAX} characters.`
    )
  return v
}

function dayOf(raw: unknown, what: string): string {
  if (typeof raw !== "string" || !isCalendarDay(raw))
    throw new ServiceError(
      "invalid_input",
      `The term ${what} must be a real date (YYYY-MM-DD).`
    )
  return raw
}

/**
 * Academic terms: the organization-wide periods that classes run in. Reading is open to every staff member (a pick-list); changing needs
 * `courses.manage` as an all-branches role, as grade levels and subjects do, since a term is shared by every branch.
 *
 * - At most one term is current (a partial unique index). Making one current clears the previous one in the same transaction, under an advisory lock
 *   (7005): when no term is current yet there is no row to lock, and two concurrent swaps would otherwise end in a raw unique violation. Clearing the
 *   flag leaves no current term, which is allowed. A swap writes an audit row for each term it changes.
 * - Dates: the last day is on or after the first. Once a per-term fee has been billed for a course in the term the dates are locked (`datesLocked`):
 *   billing keys its period on the first day, so moving it would bill the term a second time. Name and current flag stay editable.
 * - Names are not unique and terms may overlap: the schema enforces neither, and a branch may run its own cycle.
 * - A term is never deleted (courses refer to it).
 */
export function createTermService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))()

  async function visibleIds(
    q: Db | Tx,
    actor: string
  ): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor)
    if (!identity?.active || !identity.portals.admin)
      throw new ServiceError("forbidden", "Only staff can see terms.")
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer")
    if (rows.some((a) => a.branchId === null)) return "all"
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))]
  }

  async function record(
    q: Db | Tx,
    scope: "all" | string[],
    only?: string
  ): Promise<TermRecord[]> {
    const rows = await q
      .select()
      .from(academicTerm)
      .where(only ? eq(academicTerm.id, only) : undefined)
      .orderBy(
        sql`${academicTerm.startsOn} desc`,
        asc(academicTerm.name),
        asc(academicTerm.id)
      )
    if (rows.length === 0) return []
    const today = await todayFor(q, now())
    const counts =
      scope !== "all" && scope.length === 0
        ? []
        : await q
            .select({ termId: course.termId, n: sql<number>`count(*)::int` })
            .from(course)
            .where(
              and(
                inArray(
                  course.termId,
                  rows.map((r) => r.id)
                ),
                ne(course.status, "archived"),
                scope === "all" ? undefined : inArray(course.branchId, scope)
              )
            )
            .groupBy(course.termId)
    const billed = await q
      .selectDistinct({ termId: course.termId })
      .from(invoiceItem)
      .innerJoin(enrollment, eq(enrollment.id, invoiceItem.enrollmentId))
      .innerJoin(course, eq(course.id, enrollment.courseId))
      .innerJoin(feeStructure, eq(feeStructure.id, enrollment.feeStructureId))
      .where(
        and(
          eq(invoiceItem.kind, "recurring_fee"),
          isNull(invoiceItem.cancelledAt),
          sql`coalesce(${invoiceItem.billingCycle}, ${feeStructure.frequency}) = 'per_term'`,
          inArray(
            course.termId,
            rows.map((r) => r.id)
          )
        )
      )
    const n = new Map(counts.map((r) => [r.termId, r.n]))
    const locked = new Set(billed.map((r) => r.termId))
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      isCurrent: r.isCurrent,
      phase:
        today < r.startsOn
          ? "upcoming"
          : today > r.endsOn
            ? "ended"
            : "running",
      courseCount: n.get(r.id) ?? 0,
      datesLocked: locked.has(r.id),
    }))
  }

  /** Clears the current flag of every other term, with an audit row each. */
  async function clearOthers(tx: Tx, actor: string, exceptId: string | null) {
    // Locked in id order, the order billing takes term locks in, so a swap and a billing run cannot wait on each other.
    const others = await tx
      .select()
      .from(academicTerm)
      .where(
        and(
          eq(academicTerm.isCurrent, true),
          exceptId ? ne(academicTerm.id, exceptId) : undefined
        )
      )
      .orderBy(asc(academicTerm.id))
      .for("update")
    for (const o of others) {
      await tx
        .update(academicTerm)
        .set({ isCurrent: false })
        .where(eq(academicTerm.id, o.id))
      await writeAudit(tx, {
        actor,
        action: "term.update",
        entityType: "academic_term",
        entityId: o.id,
        before: {
          name: o.name,
          startsOn: o.startsOn,
          endsOn: o.endsOn,
          isCurrent: true,
        },
        after: {
          name: o.name,
          startsOn: o.startsOn,
          endsOn: o.endsOn,
          isCurrent: false,
        },
      })
    }
  }

  return {
    /** Every term, newest first, with the counts and phase the directory shows. */
    async list(input: { actor: string }): Promise<TermRecord[]> {
      return record(db, await visibleIds(db, input.actor))
    },

    /** Adds a term. `isCurrent` makes it the current one and clears the previous. */
    async create(input: {
      actor: string
      name: string
      startsOn: string
      endsOn: string
      isCurrent?: boolean
    }): Promise<TermRecord> {
      await requirePermission(db, input.actor, "courses.manage", {
        branchId: null,
      })
      const name = termName(input.name)
      const startsOn = dayOf(input.startsOn, "first day")
      const endsOn = dayOf(input.endsOn, "last day")
      if (endsOn < startsOn)
        throw new ServiceError(
          "invalid_input",
          "The last day cannot be before the first day."
        )
      const isCurrent = input.isCurrent === true
      return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(7005)`)
        if (isCurrent) await clearOthers(tx, input.actor, null)
        const [row] = await tx
          .insert(academicTerm)
          .values({ name, startsOn, endsOn, isCurrent })
          .returning({ id: academicTerm.id })
        await writeAudit(tx, {
          actor: input.actor,
          action: "term.create",
          entityType: "academic_term",
          entityId: row!.id,
          after: { name, startsOn, endsOn, isCurrent },
        })
        return (await record(tx, "all", row!.id))[0]!
      })
    },

    /**
     * Changes the name, dates or current flag. A field left out stays; nothing changed writes no audit row. The dates are refused once a per-term fee
     * has been billed in the term. The check runs under the term row lock, and billing takes that row `FOR SHARE`, so a billing run cannot slip in
     * between the check and the change.
     */
    async update(input: {
      actor: string
      termId: string
      name?: string
      startsOn?: string
      endsOn?: string
      isCurrent?: boolean
    }): Promise<TermRecord> {
      await requirePermission(db, input.actor, "courses.manage", {
        branchId: null,
      })
      const id = canonicalUuid(input.termId)
      const name = input.name === undefined ? undefined : termName(input.name)
      const startsOn =
        input.startsOn === undefined
          ? undefined
          : dayOf(input.startsOn, "first day")
      const endsOn =
        input.endsOn === undefined ? undefined : dayOf(input.endsOn, "last day")
      if (input.isCurrent !== undefined && typeof input.isCurrent !== "boolean")
        throw new ServiceError(
          "invalid_input",
          "The current flag is true or false."
        )
      return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(7005)`)
        // A swap changes this term and the current one. Both are locked now, in id order (as billing locks terms), before anything else is read.
        if (input.isCurrent === true)
          await tx
            .select({ id: academicTerm.id })
            .from(academicTerm)
            .where(
              or(eq(academicTerm.id, id), eq(academicTerm.isCurrent, true))
            )
            .orderBy(asc(academicTerm.id))
            .for("update")
        const [before] = await tx
          .select()
          .from(academicTerm)
          .where(eq(academicTerm.id, id))
          .for("update")
        if (!before) throw new ServiceError("not_found", "Term not found.")
        const nextStart = startsOn ?? before.startsOn
        const nextEnd = endsOn ?? before.endsOn
        if (nextEnd < nextStart)
          throw new ServiceError(
            "invalid_input",
            "The last day cannot be before the first day."
          )
        const datesChange =
          nextStart !== before.startsOn || nextEnd !== before.endsOn
        if (datesChange) {
          const [billed] = await tx
            .select({ id: invoiceItem.id })
            .from(invoiceItem)
            .innerJoin(enrollment, eq(enrollment.id, invoiceItem.enrollmentId))
            .innerJoin(course, eq(course.id, enrollment.courseId))
            .innerJoin(
              feeStructure,
              eq(feeStructure.id, enrollment.feeStructureId)
            )
            .where(
              and(
                eq(invoiceItem.kind, "recurring_fee"),
                isNull(invoiceItem.cancelledAt),
                // By the cycle recorded when the item was issued; an older item without one falls back to its fee option's frequency.
                sql`coalesce(${invoiceItem.billingCycle}, ${feeStructure.frequency}) = 'per_term'`,
                eq(course.termId, id)
              )
            )
            .limit(1)
          if (billed)
            throw new ServiceError(
              "invalid_input",
              "The dates cannot change: a per-term fee has already been billed for a course in this term."
            )
          // A per-term fee is billed with the rate in force on the term's first day. If that day has begun, every fee in use in this term must have a
          // rate for it, or the next billing run would find none.
          const today = await todayFor(tx, now())
          if (nextStart !== before.startsOn && nextStart <= today) {
            const fees = await tx
              .select({
                id: feeStructure.id,
                name: feeStructure.name,
              })
              .from(feeStructure)
              .innerJoin(course, eq(course.id, feeStructure.courseId))
              .where(
                and(
                  eq(course.termId, id),
                  eq(feeStructure.frequency, "per_term"),
                  eq(feeStructure.isActive, true),
                  // Billable on the new first day: billing skips a period that starts on or after the enrolment's access end.
                  sql`EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.feeStructureId} = ${feeStructure.id} AND (${enrollment.status} = 'active' OR (${enrollment.status} = 'completed' AND ${enrollment.endReason} = 'promoted')) AND (${enrollment.accessEndsOn} IS NULL OR ${enrollment.accessEndsOn} > ${nextStart}::date))`
                )
              )
              // Share-locked in id order until this edit commits: removing a rate takes the fee option's row lock first, so it either finishes before the
              // check below or waits for this edit and is then refused for the new first day.
              .orderBy(asc(feeStructure.id))
              .for("share", { of: feeStructure })
            for (const f of fees) {
              // Each enrolment on the fee is looked up the way billing will: the rate for its student's grade on the new first day.
              const enrolled = await tx
                .select({
                  studentId: enrollment.studentId,
                  billingGradeLevelId: enrollment.billingGradeLevelId,
                })
                .from(enrollment)
                .where(
                  and(
                    eq(enrollment.feeStructureId, f.id),
                    or(
                      eq(enrollment.status, "active"),
                      and(
                        eq(enrollment.status, "completed"),
                        eq(enrollment.endReason, "promoted")
                      )
                    ),
                    // The same test billing applies to a period: it is billed only while it starts before the access end.
                    or(
                      isNull(enrollment.accessEndsOn),
                      gt(enrollment.accessEndsOn, nextStart)
                    )
                  )
                )
              for (const e of enrolled) {
                const gradeId =
                  e.billingGradeLevelId ??
                  (await gradeOn(tx, e.studentId, nextStart))
                if ((await rateFor(tx, f.id, gradeId, nextStart)) === null)
                  throw new ServiceError(
                    "invalid_input",
                    `That first day leaves the fee "${f.name}" without a rate on ${nextStart}. Add a rate that starts on or before that day first.`
                  )
              }
            }
          }
        }
        const change = {
          ...(name !== undefined && name !== before.name ? { name } : {}),
          ...(startsOn !== undefined && startsOn !== before.startsOn
            ? { startsOn }
            : {}),
          ...(endsOn !== undefined && endsOn !== before.endsOn
            ? { endsOn }
            : {}),
          ...(input.isCurrent !== undefined &&
          input.isCurrent !== before.isCurrent
            ? { isCurrent: input.isCurrent }
            : {}),
        }
        if (Object.keys(change).length > 0) {
          if (change.isCurrent === true) await clearOthers(tx, input.actor, id)
          await tx
            .update(academicTerm)
            .set(change)
            .where(eq(academicTerm.id, id))
          await writeAudit(tx, {
            actor: input.actor,
            action: "term.update",
            entityType: "academic_term",
            entityId: id,
            before: {
              name: before.name,
              startsOn: before.startsOn,
              endsOn: before.endsOn,
              isCurrent: before.isCurrent,
            },
            after: {
              name: name ?? before.name,
              startsOn: nextStart,
              endsOn: nextEnd,
              isCurrent: input.isCurrent ?? before.isCurrent,
            },
          })
        }
        return (await record(tx, "all", id))[0]!
      })
    },
  }
}

export type TermService = ReturnType<typeof createTermService>
