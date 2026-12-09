import { and, asc, eq, inArray, sql } from "drizzle-orm"
import {
  branch,
  course,
  COURSE_STATUSES,
  enrollment,
  intake,
  INTAKE_STATUSES,
} from "@workspace/db/schema"
import { writeAudit } from "./audit"
import {
  canonicalUuid,
  requirePermission,
  resolveIdentity,
} from "./authorization"
import { isCalendarDay } from "./dates"
import { ServiceError } from "./errors"
import type { Db, Tx } from "./types"

const NAME_MAX = 120
const CAPACITY_MAX = 100_000

export type IntakeStatus = (typeof INTAKE_STATUSES)[number]
export type IntakeCourseStatus = (typeof COURSE_STATUSES)[number]

export type IntakeRecord = {
  id: string
  name: string
  startsOn: string
  /** Last day (a display date), or null for an open-ended intake. */
  endsOn: string | null
  /** Null means no limit of its own. */
  capacity: number | null
  status: IntakeStatus
  program: {
    id: string
    name: string
    status: IntakeCourseStatus
    branch: { id: string; name: string }
  }
  /** Active enrolments in this intake. */
  enrolledCount: number
}

function intakeName(raw: string): string {
  const v = (raw ?? "").trim().replace(/\s+/g, " ")
  if (!v) throw new ServiceError("invalid_input", "An intake needs a name.")
  if (v.length > NAME_MAX)
    throw new ServiceError(
      "invalid_input",
      `An intake name is at most ${NAME_MAX} characters.`
    )
  return v
}

function dayOf(raw: unknown, what: string): string {
  if (typeof raw !== "string" || !isCalendarDay(raw))
    throw new ServiceError(
      "invalid_input",
      `The intake ${what} must be a real date (YYYY-MM-DD).`
    )
  return raw
}

/** A blank or null last day means open-ended. */
function lastDay(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw === "") return null
  return dayOf(raw, "last day")
}

function capacityOf(raw: number | null | undefined): number | null | undefined {
  if (raw === undefined || raw === null) return raw
  if (!Number.isInteger(raw) || raw < 1 || raw > CAPACITY_MAX)
    throw new ServiceError(
      "invalid_input",
      `Capacity is a whole number from 1 to ${CAPACITY_MAX}, or none.`
    )
  return raw
}

function statusOf(raw: string): IntakeStatus {
  if (!(INTAKE_STATUSES as readonly string[]).includes(raw))
    throw new ServiceError(
      "invalid_input",
      `An intake status is one of: ${INTAKE_STATUSES.join(", ")}.`
    )
  return raw as IntakeStatus
}

/**
 * Intakes of scheduled programs. Reading: any staff member, limited to the programs of the branches of their own assignments unless one covers all
 * branches (the built-in lecturer role grants nothing, A5). Changing needs `courses.manage` in the program's branch.
 *
 * - A new intake needs a scheduled program that is draft or active: a self-paced program has none and a class has none (C2), and a closed or archived
 *   program takes no new intake (reopen it first; archived is final).
 * - Status moves freely between open, running and closed: it is only the gate enrolment checks (an intake that is not open refuses enrolment), nothing
 *   else follows from it, and nothing moves it by itself.
 * - Capacity cannot drop below the intake's active enrolments (C5). Capacity and status are changed under the program's row lock, the one enrolment
 *   takes before it reads the intake and counts, so a new enrolment cannot slip in between the check and the change.
 * - The dates are free to change: nothing reads them. The program of an intake never changes. There is no delete (enrolments refer to the row).
 */
export function createIntakeService(db: Db) {
  async function visibleIds(
    q: Db | Tx,
    actor: string
  ): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor)
    if (!identity?.active || !identity.portals.admin)
      throw new ServiceError("forbidden", "Only staff can see intakes.")
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer")
    if (rows.some((a) => a.branchId === null)) return "all"
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))]
  }

  async function record(
    q: Db | Tx,
    scope: "all" | string[],
    only?: string
  ): Promise<IntakeRecord[]> {
    if (scope !== "all" && scope.length === 0) return []
    const rows = await q
      .select({
        id: intake.id,
        name: intake.name,
        startsOn: intake.startsOn,
        endsOn: intake.endsOn,
        capacity: intake.capacity,
        status: intake.status,
        courseId: course.id,
        courseName: course.name,
        courseStatus: course.status,
        branchId: branch.id,
        branchName: branch.name,
        // Counted in the same statement that reads the intake, so the capacity and the count come from one snapshot. An intake with none counts 0.
        enrolled: sql<number>`(SELECT count(*)::int FROM ${enrollment} WHERE ${enrollment.intakeId} = ${intake.id} AND ${enrollment.status} = 'active')`,
      })
      .from(intake)
      .innerJoin(course, eq(course.id, intake.courseId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .where(
        and(
          only ? eq(intake.id, only) : undefined,
          scope === "all" ? undefined : inArray(course.branchId, scope)
        )
      )
      .orderBy(sql`${intake.startsOn} desc`, asc(intake.name), asc(intake.id))
    if (rows.length === 0) return []
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      capacity: r.capacity,
      status: r.status as IntakeStatus,
      program: {
        id: r.courseId,
        name: r.courseName,
        status: r.courseStatus as IntakeCourseStatus,
        branch: { id: r.branchId, name: r.branchName },
      },
      enrolledCount: r.enrolled,
    }))
  }

  return {
    /** The intakes of the programs the caller may see, newest first. */
    async list(input: { actor: string }): Promise<IntakeRecord[]> {
      return record(db, await visibleIds(db, input.actor))
    },

    /** Adds an intake to a scheduled program. The status defaults to open. */
    async create(input: {
      actor: string
      courseId: string
      name: string
      startsOn: string
      endsOn?: string | null
      capacity?: number | null
      status?: string
    }): Promise<IntakeRecord> {
      const courseId = canonicalUuid(String(input.courseId))
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          courseId
        )
      )
        throw new ServiceError("invalid_input", "Choose a program.")
      const name = intakeName(input.name)
      const startsOn = dayOf(input.startsOn, "start date")
      const endsOn = lastDay(input.endsOn) ?? null
      if (endsOn !== null && endsOn < startsOn)
        throw new ServiceError(
          "invalid_input",
          "The last day cannot be before the start date."
        )
      const capacity = capacityOf(input.capacity) ?? null
      const status = statusOf(input.status ?? "open")
      return db.transaction(async (tx) => {
        // The program row lock enrolment takes, so the program cannot change status under us.
        const [c] = await tx
          .select()
          .from(course)
          .where(eq(course.id, courseId))
          .for("update")
        if (!c) throw new ServiceError("invalid_input", "Choose a program.")
        await requirePermission(tx, input.actor, "courses.manage", {
          branchId: c.branchId,
        })
        if (c.kind !== "program" || c.learningMode !== "scheduled")
          throw new ServiceError(
            "invalid_input",
            "Only a scheduled program has intakes."
          )
        if (c.status === "archived")
          throw new ServiceError(
            "invalid_input",
            "An archived program cannot get a new intake."
          )
        if (c.status === "closed")
          throw new ServiceError(
            "invalid_input",
            "A closed program cannot get a new intake. Make the program active again first."
          )
        const [row] = await tx
          .insert(intake)
          .values({ courseId, name, startsOn, endsOn, capacity, status })
          .returning({ id: intake.id })
        await writeAudit(tx, {
          actor: input.actor,
          action: "intake.create",
          entityType: "intake",
          entityId: row!.id,
          after: { courseId, name, startsOn, endsOn, capacity, status },
        })
        return (await record(tx, "all", row!.id))[0]!
      })
    },

    /**
     * Changes the name, dates (`endsOn: null` or blank makes it open-ended), capacity (`null` for none) or status. A field left out stays; nothing
     * changed writes no audit row. Needs `courses.manage` in the program's branch.
     */
    async update(input: {
      actor: string
      intakeId: string
      name?: string
      startsOn?: string
      endsOn?: string | null
      capacity?: number | null
      status?: string
    }): Promise<IntakeRecord> {
      const id = canonicalUuid(String(input.intakeId))
      const name = input.name === undefined ? undefined : intakeName(input.name)
      const startsOn =
        input.startsOn === undefined
          ? undefined
          : dayOf(input.startsOn, "start date")
      const endsOn = lastDay(input.endsOn)
      const capacity = capacityOf(input.capacity)
      const status =
        input.status === undefined ? undefined : statusOf(input.status)
      return db.transaction(async (tx) => {
        // Lock order: the program row first (what enrolment does), then the intake row.
        const [peek] = await tx
          .select({ courseId: intake.courseId })
          .from(intake)
          .where(eq(intake.id, id))
        if (!peek) throw new ServiceError("not_found", "Intake not found.")
        const [c] = await tx
          .select()
          .from(course)
          .where(eq(course.id, peek.courseId))
          .for("update")
        const [before] = await tx
          .select()
          .from(intake)
          .where(eq(intake.id, id))
          .for("update")
        if (!c || !before)
          throw new ServiceError("not_found", "Intake not found.")
        await requirePermission(tx, input.actor, "courses.manage", {
          branchId: c.branchId,
        })
        const nextStart = startsOn ?? before.startsOn
        const nextEnd = endsOn === undefined ? before.endsOn : endsOn
        if (nextEnd !== null && nextEnd < nextStart)
          throw new ServiceError(
            "invalid_input",
            "The last day cannot be before the start date."
          )
        if (
          capacity !== undefined &&
          capacity !== null &&
          capacity !== before.capacity
        ) {
          const [r] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(enrollment)
            .where(
              and(eq(enrollment.intakeId, id), eq(enrollment.status, "active"))
            )
          if (r!.n > capacity)
            throw new ServiceError(
              "invalid_input",
              `The intake has ${r!.n} active enrolments; capacity cannot be below that.`
            )
        }
        const change = {
          ...(name !== undefined && name !== before.name ? { name } : {}),
          ...(startsOn !== undefined && startsOn !== before.startsOn
            ? { startsOn }
            : {}),
          ...(endsOn !== undefined && endsOn !== before.endsOn
            ? { endsOn }
            : {}),
          ...(capacity !== undefined && capacity !== before.capacity
            ? { capacity }
            : {}),
          ...(status !== undefined && status !== before.status
            ? { status }
            : {}),
        }
        if (Object.keys(change).length > 0) {
          await tx.update(intake).set(change).where(eq(intake.id, id))
          await writeAudit(tx, {
            actor: input.actor,
            action: "intake.update",
            entityType: "intake",
            entityId: id,
            before: {
              name: before.name,
              startsOn: before.startsOn,
              endsOn: before.endsOn,
              capacity: before.capacity,
              status: before.status,
            },
            after: {
              name: name ?? before.name,
              startsOn: nextStart,
              endsOn: nextEnd,
              capacity: capacity === undefined ? before.capacity : capacity,
              status: status ?? before.status,
            },
          })
        }
        return (await record(tx, "all", id))[0]!
      })
    },
  }
}

export type IntakeService = ReturnType<typeof createIntakeService>
