import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { fromCents, toCents } from "@workspace/db/money"
import {
  academicTerm,
  branch,
  course,
  courseGradeLevel,
  courseGroup,
  courseLecturer,
  COURSE_STATUSES,
  DELIVERY_MODES,
  enrollment,
  FEE_FREQUENCIES,
  feeRate,
  feeStructure,
  gradeLevel,
  intake,
  LEARNING_MODES,
  lecturer,
  lecturerBranch,
  scheduleSlot,
  subject,
} from "@workspace/db/schema"
import { writeAudit } from "./audit"
import {
  canonicalUuid,
  requirePermission,
  resolveIdentity,
} from "./authorization"
import { isCalendarDay } from "./dates"
import { ServiceError } from "./errors"
import { todayFor } from "./lookups"
import { assertSlotFree, lockSlotResources } from "./schedule-slots"
import type { Db, Tx } from "./types"

const NAME_MAX = 120
const BATCH_MAX = 50
const CAPACITY_MAX = 100_000
/** The largest amount numeric(12,2) holds (9999999999.99), in cents. */
const AMOUNT_MAX_CENTS = 999_999_999_999
const ACCESS_MONTHS_MAX = 600
const GRADES_MAX = 20
const ROOM_MAX = 60
const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const

export type CourseStatus = (typeof COURSE_STATUSES)[number]
export type DeliveryMode = (typeof DELIVERY_MODES)[number]
export type LearningMode = (typeof LEARNING_MODES)[number]

export type CreateProgramInput = {
  actor: string
  name: string
  branchId: string
  subjectId: string
  learningMode: string
  deliveryMode: string
  capacity?: number | null
  /** `draft` (the default) cannot be enrolled in yet; `active` can. */
  status?: string
  /** Required for a scheduled program, refused for a self-paced one (C2). `endsOn` is the last day (display date). */
  intake?: {
    name: string
    startsOn: string
    endsOn?: string | null
    capacity?: number | null
  } | null
  /** The default fee option: a one-time package, all grades. `amount` is a decimal string such as "45000.00". Blank months means lifetime access. */
  fee: {
    name?: string | null
    amount: string
    accessDurationMonths?: number | null
  }
  /** One primary teacher at 100% share, who must teach at the program's branch (C10). */
  lecturerId?: string | null
}

export type CreatedProgram = {
  course: CourseRecord
  intake: {
    id: string
    name: string
    startsOn: string
    endsOn: string | null
    capacity: number | null
  } | null
  fee: {
    structureId: string
    rateId: string
    name: string
    amount: string
    accessDurationMonths: number | null
    effectiveFrom: string
  }
}

export type FeeFrequency = (typeof FEE_FREQUENCIES)[number]

export type CreateClassesInput = {
  actor: string
  branchId: string
  subjectId: string
  /** Required: per-term billing keys on it and the group name defaults from it. */
  termId: string
  /** The course group's name; blank gives "<branch> <subject> — <term>". */
  groupName?: string | null
  batchLabel?: string | null
  deliveryMode: string
  /** `draft` (the default) cannot be enrolled in yet; `active` can. */
  status?: string
  /** Every class made here bills monthly or per term. */
  frequency: string
  /** The fee option's name; blank gives "<subject> monthly fee" or "<subject> term fee". */
  feeName?: string | null
  /**
   * One class per grade, each with its own price (a decimal string such as "1500.00"), optional capacity and its own weekly slot (times "HH:MM", ISO
   * weekday 1 (Monday) to 7). Grades may share a slot, or differ; nothing checks clashes (the timetable owns those).
   */
  grades: {
    gradeLevelId: string
    amount: string
    capacity?: number | null
    slot: {
      weekday: number
      startsAt: string
      endsAt: string
      room?: string | null
    }
  }[]
  /** One primary teacher at 100% share for every class, who must teach at the branch (C10). */
  lecturerId?: string | null
}

export type CreatedClasses = {
  group: { id: string; name: string; batchLabel: string | null }
  classes: {
    course: CourseRecord
    slotId: string
    fee: {
      structureId: string
      rateId: string
      name: string
      frequency: FeeFrequency
      amount: string
      effectiveFrom: string
    }
  }[]
}

export type CourseRecord = {
  id: string
  name: string
  kind: string
  learningMode: string
  deliveryMode: DeliveryMode
  attendanceEnabled: boolean
  batchLabel: string | null
  capacity: number | null
  status: CourseStatus
  createdAt: Date
  subject: { id: string; name: string; code: string | null }
  branch: { id: string; name: string }
  term: { id: string; name: string } | null
  group: { id: string; name: string } | null
  grades: { id: string; name: string; ordinal: number }[]
  lecturers: {
    id: string
    fullName: string
    isPrimary: boolean
    sharePercent: string
  }[]
  /** Enrolments with status active, whatever the intake. */
  activeEnrollments: number
}

/** A trimmed, single-spaced name of at most `NAME_MAX` characters; `what` names it in the message ("An intake"). */
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** Shortens `s` to at most `n` characters, ending in an ellipsis when it was cut. */
function clip(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…`
}

/**
 * A generated name `${before}${middle}${after}` that fits NAME_MAX. The middle (a subject name) gives way first, down to 12 characters; when the ends (a
 * branch name before, a term name after) are so long that even that does not fit, they are shortened too, so the whole name always fits.
 */
function fitName(before: string, middle: string, after: string): string {
  if (before.length + middle.length + after.length <= NAME_MAX)
    return `${before}${middle}${after}`
  const floor = Math.min(middle.length, 12)
  const room = NAME_MAX - before.length - after.length
  if (room >= floor) return `${before}${clip(middle, room)}${after}`
  const budget = NAME_MAX - floor
  const half = Math.floor(budget / 2)
  const bLen = Math.min(before.length, Math.max(half, budget - after.length))
  const aLen = Math.min(after.length, budget - bLen)
  const bt = before.trimEnd()
  const sep = before.slice(bt.length)
  const b =
    before.length <= bLen ? before : `${clip(bt, bLen - sep.length)}${sep}`
  const a = clip(after, aLen)
  return `${b}${clip(middle, NAME_MAX - b.length - a.length)}${a}`
}

function nameOf(raw: string | null | undefined, what: string): string {
  const v = (raw ?? "").trim().replace(/\s+/g, " ")
  if (!v) throw new ServiceError("invalid_input", `${what} needs a name.`)
  if (v.length > NAME_MAX)
    throw new ServiceError(
      "invalid_input",
      `${what} name is at most ${NAME_MAX} characters.`
    )
  return v
}

/** A positive amount with at most two decimals that fits numeric(12,2), as the stored "1234.50" text. Never zero: a free program has no fee (D6). */
function amountOf(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{1,12}(\.\d{1,2})?$/.test(raw.trim()))
    throw new ServiceError(
      "invalid_input",
      "The fee amount is a number with at most two decimals."
    )
  const cents = toCents(raw)
  if (cents <= 0)
    throw new ServiceError(
      "invalid_input",
      "The fee amount must be greater than zero."
    )
  if (cents > AMOUNT_MAX_CENTS)
    throw new ServiceError("invalid_input", "The fee amount is too large.")
  return fromCents(cents)
}

/** An id in canonical spelling; text that is no uuid is `invalid_input` here instead of a database error later. */
function idOf(raw: string, what: string): string {
  const v = canonicalUuid(String(raw))
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v))
    throw new ServiceError("invalid_input", `Choose ${what}.`)
  return v
}

function accessMonthsOf(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  if (!Number.isInteger(raw) || raw < 1 || raw > ACCESS_MONTHS_MAX)
    throw new ServiceError(
      "invalid_input",
      `Access duration is a whole number of months from 1 to ${ACCESS_MONTHS_MAX}, or none for lifetime access.`
    )
  return raw
}

/**
 * What a course may move to. Enrolment only takes `active` courses, so `closed` stops new enrolments and can be undone; `draft` is only a start;
 * `archived` is the end (the course leaves counts and pick-lists) and cannot be undone.
 */
const NEXT: Record<CourseStatus, CourseStatus[]> = {
  draft: ["active", "archived"],
  active: ["closed", "archived"],
  closed: ["active", "archived"],
  archived: [],
}

function courseName(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ")
  if (!v) throw new ServiceError("invalid_input", "A course needs a name.")
  if (v.length > NAME_MAX)
    throw new ServiceError(
      "invalid_input",
      `A course name is at most ${NAME_MAX} characters.`
    )
  return v
}

function batch(raw: string | null): string | null {
  const v = (raw ?? "").trim()
  if (!v) return null
  if (v.length > BATCH_MAX)
    throw new ServiceError(
      "invalid_input",
      `A batch label is at most ${BATCH_MAX} characters.`
    )
  return v
}

/** "HH:MM" on a 24-hour clock, in minutes since midnight; undefined for anything else. */
function minutesOf(raw: unknown): number | undefined {
  const m =
    typeof raw === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined
}

/** One weekly slot: a weekday 1 to 7, "HH:MM" times with the end after the start, and an optional room (tidied). */
function slotOf(
  sl:
    | {
        weekday: number
        startsAt: string
        endsAt: string
        room?: string | null
      }
    | undefined
) {
  if (!sl || !Number.isInteger(sl.weekday) || sl.weekday < 1 || sl.weekday > 7)
    throw new ServiceError(
      "invalid_input",
      "Choose the weekday of every class."
    )
  const from = minutesOf(sl.startsAt)
  const to = minutesOf(sl.endsAt)
  if (from === undefined || to === undefined)
    throw new ServiceError(
      "invalid_input",
      "The class times are written HH:MM."
    )
  if (to <= from)
    throw new ServiceError("invalid_input", "A class must end after it starts.")
  const room = (sl.room ?? "").trim().replace(/\s+/g, " ") || null
  if (room !== null && room.length > ROOM_MAX)
    throw new ServiceError(
      "invalid_input",
      `A room name is at most ${ROOM_MAX} characters.`
    )
  return { weekday: sl.weekday, startsAt: sl.startsAt, endsAt: sl.endsAt, room }
}

function capacityOf(raw: number | null): number | null {
  if (raw === null) return null
  if (!Number.isInteger(raw) || raw < 1 || raw > CAPACITY_MAX)
    throw new ServiceError(
      "invalid_input",
      `Capacity is a whole number from 1 to ${CAPACITY_MAX}, or none.`
    )
  return raw
}

/**
 * Courses: reading, managing existing ones, and creating programs (classes come with class setup). Reading is open to every staff member, limited to the
 * courses of the branches of their own assignments unless one covers all branches (the built-in lecturer role grants nothing, A5). Changing a course
 * needs `courses.manage` in that course's branch. The kind and learning mode are not editable (C1, C2 hold them against existing enrolments), and
 * neither is the branch or subject (a class group and its fee structures are tied to them). Capacity cannot drop below the active enrolments, and a
 * course with active enrolments cannot be archived. Both are checked under the course row lock that enrolment also takes (C5).
 *
 * `createProgram` makes a program (kind `program`) in one transaction: the course, its intake (scheduled programs only, C2), its default fee option
 * with the rate for all grades, and an optional primary teacher. It needs `courses.manage` and `fees.manage` in the chosen branch.
 *
 * `createClasses` is class setup (C11): one class per selected grade under one course group, each with its own recurring default fee and price, the
 * weekly slot and the teacher, all in one transaction, with the same two permissions.
 */
export function createCourseService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))()

  async function visibleIds(
    q: Db | Tx,
    actor: string
  ): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor)
    if (!identity?.active || !identity.portals.admin)
      throw new ServiceError("forbidden", "Only staff can see courses.")
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer")
    if (rows.some((a) => a.branchId === null)) return "all"
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))]
  }

  async function record(
    q: Db | Tx,
    scope: "all" | string[],
    only?: string
  ): Promise<CourseRecord[]> {
    if (scope !== "all" && scope.length === 0) return []
    const rows = await q
      .select({
        id: course.id,
        name: course.name,
        kind: course.kind,
        learningMode: course.learningMode,
        deliveryMode: course.deliveryMode,
        attendanceEnabled: course.attendanceEnabled,
        batchLabel: course.batchLabel,
        capacity: course.capacity,
        status: course.status,
        createdAt: course.createdAt,
        subjectId: subject.id,
        subjectName: subject.name,
        subjectCode: subject.code,
        branchId: branch.id,
        branchName: branch.name,
        termId: academicTerm.id,
        termName: academicTerm.name,
        groupId: courseGroup.id,
        groupName: courseGroup.name,
      })
      .from(course)
      .innerJoin(subject, eq(subject.id, course.subjectId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .leftJoin(academicTerm, eq(academicTerm.id, course.termId))
      .leftJoin(courseGroup, eq(courseGroup.id, course.courseGroupId))
      .where(
        and(
          only ? eq(course.id, only) : undefined,
          scope === "all" ? undefined : inArray(course.branchId, scope)
        )
      )
      .orderBy(asc(course.name), asc(course.id))
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)
    const grades = await q
      .select({
        courseId: courseGradeLevel.courseId,
        id: gradeLevel.id,
        name: gradeLevel.name,
        ordinal: gradeLevel.ordinal,
      })
      .from(courseGradeLevel)
      .innerJoin(gradeLevel, eq(gradeLevel.id, courseGradeLevel.gradeLevelId))
      .where(inArray(courseGradeLevel.courseId, ids))
      .orderBy(asc(gradeLevel.ordinal))
    const lecturers = await q
      .select({
        courseId: courseLecturer.courseId,
        id: lecturer.id,
        fullName: lecturer.fullName,
        isPrimary: courseLecturer.isPrimary,
        sharePercent: courseLecturer.sharePercent,
      })
      .from(courseLecturer)
      .innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId))
      .where(inArray(courseLecturer.courseId, ids))
      .orderBy(
        sql`${courseLecturer.isPrimary} DESC`,
        asc(lecturer.fullName),
        asc(lecturer.id)
      )
    const counts = await q
      .select({ courseId: enrollment.courseId, n: sql<number>`count(*)::int` })
      .from(enrollment)
      .where(
        and(inArray(enrollment.courseId, ids), eq(enrollment.status, "active"))
      )
      .groupBy(enrollment.courseId)
    const nOf = new Map(counts.map((c) => [c.courseId, c.n]))
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      learningMode: r.learningMode,
      deliveryMode: r.deliveryMode as DeliveryMode,
      attendanceEnabled: r.attendanceEnabled,
      batchLabel: r.batchLabel,
      capacity: r.capacity,
      status: r.status as CourseStatus,
      createdAt: r.createdAt,
      subject: { id: r.subjectId, name: r.subjectName, code: r.subjectCode },
      branch: { id: r.branchId, name: r.branchName },
      term: r.termId ? { id: r.termId, name: r.termName! } : null,
      group: r.groupId ? { id: r.groupId, name: r.groupName! } : null,
      grades: grades
        .filter((g) => g.courseId === r.id)
        .map(({ id, name, ordinal }) => ({ id, name, ordinal })),
      lecturers: lecturers
        .filter((l) => l.courseId === r.id)
        .map(({ id, fullName, isPrimary, sharePercent }) => ({
          id,
          fullName,
          isPrimary,
          sharePercent,
        })),
      activeEnrollments: nOf.get(r.id) ?? 0,
    }))
  }

  return {
    /** The courses of the branches the caller may see, by name, archived ones included (the status says so). */
    async list(input: { actor: string }): Promise<CourseRecord[]> {
      return record(db, await visibleIds(db, input.actor))
    },

    /**
     * Creates a program with its intake, default fee and teacher in one transaction; any failure leaves nothing behind.
     *
     * - Self-paced: no intake, attendance off. Scheduled: an intake is required, attendance on (C1, C2; the database triggers hold the same rules).
     * - The fee is a one-time package, default and active, for the course as a whole (no intake), so it keeps applying to intakes added later (D1).
     *   Its rate is for all grades and takes effect today in the organization's time zone: enrolment looks the rate up on the enrolment day and
     *   fails with `rate_missing` when none is effective (D6), so a later start date would block the first enrolment. Grace days and overdue
     *   action stay unset, so the organization's settings apply.
     * - One teacher, 100% (H3). They must teach at the branch (C10); their row is locked first, as `lecturers.update` does, so a branch removal
     *   cannot slip in between the check and the assignment.
     * - Audit rows in the same transaction: `course.create`, and for the fee `fee_structure.create` and `fee_rate.create` (J3).
     */
    async createProgram(input: CreateProgramInput): Promise<CreatedProgram> {
      const name = nameOf(input.name, "A program")
      const branchId = idOf(input.branchId, "a branch")
      const subjectId = idOf(input.subjectId, "a subject")
      const lecturerId = input.lecturerId
        ? idOf(input.lecturerId, "a teacher")
        : null
      if (!(LEARNING_MODES as readonly string[]).includes(input.learningMode))
        throw new ServiceError(
          "invalid_input",
          `A learning mode is one of: ${LEARNING_MODES.join(", ")}.`
        )
      if (!(DELIVERY_MODES as readonly string[]).includes(input.deliveryMode))
        throw new ServiceError(
          "invalid_input",
          `A delivery mode is one of: ${DELIVERY_MODES.join(", ")}.`
        )
      const status = input.status ?? "draft"
      if (status !== "draft" && status !== "active")
        throw new ServiceError(
          "invalid_input",
          "A new program starts as a draft or active."
        )
      const learningMode = input.learningMode as LearningMode
      const scheduled = learningMode === "scheduled"
      const capacity =
        input.capacity === undefined ? null : capacityOf(input.capacity)
      const amount = amountOf(input.fee?.amount)
      const months = accessMonthsOf(input.fee.accessDurationMonths)

      let intakeInput: {
        name: string
        startsOn: string
        endsOn: string | null
        capacity: number | null
      } | null = null
      if (!scheduled && input.intake)
        throw new ServiceError(
          "invalid_input",
          "A self-paced program has no intake."
        )
      if (scheduled) {
        const i = input.intake
        if (!i)
          throw new ServiceError(
            "invalid_input",
            "A scheduled program needs an intake."
          )
        if (!isCalendarDay(i.startsOn))
          throw new ServiceError(
            "invalid_input",
            "The intake start date must be a real date (YYYY-MM-DD)."
          )
        const endsOn =
          i.endsOn === undefined || i.endsOn === null || i.endsOn === ""
            ? null
            : i.endsOn
        if (endsOn !== null && !isCalendarDay(endsOn))
          throw new ServiceError(
            "invalid_input",
            "The intake end date must be a real date (YYYY-MM-DD)."
          )
        if (endsOn !== null && endsOn < i.startsOn)
          throw new ServiceError(
            "invalid_input",
            "The intake end date must be on or after the start date."
          )
        intakeInput = {
          name: nameOf(i.name, "An intake"),
          startsOn: i.startsOn,
          endsOn,
          capacity: i.capacity === undefined ? null : capacityOf(i.capacity),
        }
      }

      return db.transaction(async (tx) => {
        // The branch comes from the request (there is no record yet), so both permissions are checked in that branch before anything is read or written.
        await requirePermission(tx, input.actor, "courses.manage", { branchId })
        await requirePermission(tx, input.actor, "fees.manage", { branchId })
        const [b] = await tx
          .select({ id: branch.id })
          .from(branch)
          .where(eq(branch.id, branchId))
        if (!b) throw new ServiceError("invalid_input", "Choose a branch.")
        const [subj] = await tx
          .select({ id: subject.id, name: subject.name })
          .from(subject)
          .where(eq(subject.id, subjectId))
        if (!subj) throw new ServiceError("invalid_input", "Choose a subject.")
        if (lecturerId) {
          const [l] = await tx
            .select({ id: lecturer.id })
            .from(lecturer)
            .where(eq(lecturer.id, lecturerId))
            .for("update")
          if (!l) throw new ServiceError("invalid_input", "Choose a teacher.")
          const [teaches] = await tx
            .select({ id: lecturerBranch.lecturerId })
            .from(lecturerBranch)
            .where(
              and(
                eq(lecturerBranch.lecturerId, lecturerId),
                eq(lecturerBranch.branchId, branchId)
              )
            )
          if (!teaches)
            throw new ServiceError(
              "invalid_input",
              "That teacher does not teach at this branch. Add the branch to the teacher first."
            )
        }
        const feeName = nameOf(
          input.fee.name?.trim()
            ? input.fee.name
            : fitName("", subj.name, " programme package"),
          "The fee"
        )
        const today = await todayFor(tx, now())

        const [c] = await tx
          .insert(course)
          .values({
            subjectId,
            branchId,
            name,
            kind: "program",
            learningMode,
            deliveryMode: input.deliveryMode,
            attendanceEnabled: scheduled,
            capacity,
            status,
          })
          .returning()
        const [it] = intakeInput
          ? await tx
              .insert(intake)
              .values({
                courseId: c!.id,
                name: intakeInput.name,
                startsOn: intakeInput.startsOn,
                endsOn: intakeInput.endsOn,
                capacity: intakeInput.capacity,
              })
              .returning()
          : []
        const [fs] = await tx
          .insert(feeStructure)
          .values({
            branchId,
            courseId: c!.id,
            intakeId: null,
            name: feeName,
            isDefault: true,
            billingType: "one_time_package",
            frequency: null,
            accessDurationMonths: months,
            isActive: true,
          })
          .returning()
        const [fr] = await tx
          .insert(feeRate)
          .values({
            feeStructureId: fs!.id,
            gradeLevelId: null,
            amount,
            effectiveFrom: today,
            effectiveTo: null,
          })
          .returning()
        if (lecturerId)
          await tx.insert(courseLecturer).values({
            courseId: c!.id,
            lecturerId,
            isPrimary: true,
            sharePercent: "100",
          })

        await writeAudit(tx, {
          actor: input.actor,
          action: "course.create",
          entityType: "course",
          entityId: c!.id,
          after: {
            name,
            kind: "program",
            branchId,
            subjectId,
            learningMode,
            deliveryMode: input.deliveryMode,
            capacity,
            status,
            intakeId: it?.id ?? null,
            feeStructureId: fs!.id,
            lecturerId,
          },
        })
        await writeAudit(tx, {
          actor: input.actor,
          action: "fee_structure.create",
          entityType: "fee_structure",
          entityId: fs!.id,
          after: {
            courseId: c!.id,
            branchId,
            name: feeName,
            isDefault: true,
            billingType: "one_time_package",
            accessDurationMonths: months,
          },
        })
        await writeAudit(tx, {
          actor: input.actor,
          action: "fee_rate.create",
          entityType: "fee_rate",
          entityId: fr!.id,
          after: {
            feeStructureId: fs!.id,
            gradeLevelId: null,
            amount,
            effectiveFrom: today,
            effectiveTo: null,
          },
        })

        return {
          course: (await record(tx, "all", c!.id))[0]!,
          intake: it
            ? {
                id: it.id,
                name: it.name,
                startsOn: it.startsOn,
                endsOn: it.endsOn,
                capacity: it.capacity,
              }
            : null,
          fee: {
            structureId: fs!.id,
            rateId: fr!.id,
            name: fs!.name,
            amount: fr!.amount,
            accessDurationMonths: fs!.accessDurationMonths,
            effectiveFrom: fr!.effectiveFrom,
          },
        }
      })
    },

    /**
     * Class setup (C11): one group and one class per selected grade, in one transaction.
     *
     * - Needs `courses.manage` and `fees.manage` in the branch named in the request (no record exists yet to take it from).
     * - One setup is one subject and one term. The price is per class: each grade row has its own amount (the price depends on subject and grade),
     *   and its own optional capacity. A grade may appear once, 1 to 20 of them.
     * - Each class: kind `class`, scheduled, attendance on, the shared delivery mode and batch label, status draft unless `active`, named
     *   "<grade> <subject> — <weekday>", and serving its own grade (`course_grade_level`; C6 lets an admin override for other grades).
     * - Each class's default fee is recurring (monthly or per term), course-wide, with ONE rate for all grades effective today in the organization's
     *   time zone (or the term's first day when the term began earlier, so a per-term invoice for it finds a rate), no end. All grades, so a student enrolled by override from another grade pays this class's price instead of failing `rate_missing`
     *   (D6); effective today, so the first enrolment is not blocked by a later start date.
     * - One weekly slot per class, each grade row with its own weekday, times and room (grades may share a slot or differ; a room or teacher clash with the existing
     *   timetable is refused as in the timetable, `slot_clash`; the grades made in this setup may share all three). One primary teacher at 100% for every class, who must teach at the branch (C10); their row is locked first, as
     *   `lecturers.update` does. A different teacher for some grades is a second setup.
     * - Audit rows, same transaction: `course_group.create`, then per class `course.create`, `fee_structure.create` and `fee_rate.create` (J3).
     */
    async createClasses(input: CreateClassesInput): Promise<CreatedClasses> {
      const branchId = idOf(input.branchId, "a branch")
      const subjectId = idOf(input.subjectId, "a subject")
      const termId = idOf(input.termId, "a term")
      const lecturerId = input.lecturerId
        ? idOf(input.lecturerId, "a teacher")
        : null
      const batchLabel = batch(input.batchLabel ?? null)
      if (!(DELIVERY_MODES as readonly string[]).includes(input.deliveryMode))
        throw new ServiceError(
          "invalid_input",
          `A delivery mode is one of: ${DELIVERY_MODES.join(", ")}.`
        )
      const status = input.status ?? "draft"
      if (status !== "draft" && status !== "active")
        throw new ServiceError(
          "invalid_input",
          "A new class starts as a draft or active."
        )
      if (!(FEE_FREQUENCIES as readonly string[]).includes(input.frequency))
        throw new ServiceError(
          "invalid_input",
          `A fee frequency is one of: ${FEE_FREQUENCIES.join(", ")}.`
        )
      const frequency = input.frequency as FeeFrequency
      if (!Array.isArray(input.grades) || input.grades.length === 0)
        throw new ServiceError("invalid_input", "Choose at least one grade.")
      if (input.grades.length > GRADES_MAX)
        throw new ServiceError(
          "invalid_input",
          `A setup makes at most ${GRADES_MAX} classes.`
        )
      const rows = input.grades.map((g) => ({
        gradeLevelId: idOf(g.gradeLevelId, "a grade"),
        amount: amountOf(g.amount),
        capacity: g.capacity === undefined ? null : capacityOf(g.capacity),
        slot: slotOf(g.slot),
      }))
      if (new Set(rows.map((r) => r.gradeLevelId)).size !== rows.length)
        throw new ServiceError(
          "invalid_input",
          "A grade can only be chosen once."
        )
      const groupInput = (input.groupName ?? "").trim().replace(/\s+/g, " ")
      if (groupInput.length > NAME_MAX)
        throw new ServiceError(
          "invalid_input",
          `A group name is at most ${NAME_MAX} characters.`
        )

      return db.transaction(async (tx) => {
        // The branch comes from the request (there is no record yet), so both permissions are checked in that branch before anything is read or written.
        await requirePermission(tx, input.actor, "courses.manage", { branchId })
        await requirePermission(tx, input.actor, "fees.manage", { branchId })
        const [b] = await tx
          .select({ id: branch.id, name: branch.name })
          .from(branch)
          .where(eq(branch.id, branchId))
        if (!b) throw new ServiceError("invalid_input", "Choose a branch.")
        const [subj] = await tx
          .select({ id: subject.id, name: subject.name })
          .from(subject)
          .where(eq(subject.id, subjectId))
        if (!subj) throw new ServiceError("invalid_input", "Choose a subject.")
        const [term] = await tx
          .select({
            id: academicTerm.id,
            name: academicTerm.name,
            startsOn: academicTerm.startsOn,
          })
          .from(academicTerm)
          .where(eq(academicTerm.id, termId))
        if (!term) throw new ServiceError("invalid_input", "Choose a term.")
        const grades = await tx
          .select({ id: gradeLevel.id, name: gradeLevel.name })
          .from(gradeLevel)
          .where(
            inArray(
              gradeLevel.id,
              rows.map((r) => r.gradeLevelId)
            )
          )
          .orderBy(asc(gradeLevel.ordinal))
        if (grades.length !== rows.length)
          throw new ServiceError(
            "invalid_input",
            "Choose grades from the list."
          )
        if (lecturerId) {
          const [l] = await tx
            .select({ id: lecturer.id })
            .from(lecturer)
            .where(eq(lecturer.id, lecturerId))
            .for("update")
          if (!l) throw new ServiceError("invalid_input", "Choose a teacher.")
          const [teaches] = await tx
            .select({ id: lecturerBranch.lecturerId })
            .from(lecturerBranch)
            .where(
              and(
                eq(lecturerBranch.lecturerId, lecturerId),
                eq(lecturerBranch.branchId, branchId)
              )
            )
          if (!teaches)
            throw new ServiceError(
              "invalid_input",
              "That teacher does not teach at this branch. Add the branch to the teacher first."
            )
        }
        const groupName = nameOf(
          groupInput || fitName(`${b.name} `, subj.name, ` — ${term.name}`),
          "The group"
        )
        const feeName = nameOf(
          input.feeName?.trim()
            ? input.feeName
            : fitName(
                "",
                subj.name,
                ` ${frequency === "monthly" ? "monthly" : "term"} fee`
              ),
          "The fee"
        )
        const today = await todayFor(tx, now())
        // The rate must cover the billing period that is running. A monthly fee is billed from the first of the month, so its rate starts on the first of
        // this month (set up mid-month, the month still bills in full). A per-term fee is billed at the rate in force on the term's first day, so a class set up
        // after the term began has its rate from then on.
        const rateFrom =
          frequency === "monthly"
            ? `${today.slice(0, 7)}-01`
            : term.startsOn < today
              ? term.startsOn
              : today

        // Every room and the teacher of the whole setup are locked now, in one sorted order, before any slot is checked: two setups that name the same
        // rooms in different orders cannot wait on each other.
        await lockSlotResources(
          tx,
          branchId,
          grades.map(
            (g) => rows.find((x) => x.gradeLevelId === g.id)!.slot.room
          ),
          lecturerId ? [lecturerId] : []
        )

        const [grp] = await tx
          .insert(courseGroup)
          .values({ branchId, subjectId, name: groupName, batchLabel })
          .returning()
        await writeAudit(tx, {
          actor: input.actor,
          action: "course_group.create",
          entityType: "course_group",
          entityId: grp!.id,
          after: { name: groupName, branchId, subjectId, batchLabel, termId },
        })

        const made: {
          courseId: string
          slotId: string
          structureId: string
          rateId: string
          name: string
          amount: string
        }[] = []
        for (const g of grades) {
          const r = rows.find((x) => x.gradeLevelId === g.id)!
          const name = nameOf(
            fitName(
              `${g.name} `,
              subj.name,
              ` — ${WEEKDAYS[r.slot.weekday - 1]!}`
            ),
            "A class"
          )
          const [c] = await tx
            .insert(course)
            .values({
              subjectId,
              courseGroupId: grp!.id,
              termId,
              branchId,
              name,
              kind: "class",
              learningMode: "scheduled",
              deliveryMode: input.deliveryMode,
              attendanceEnabled: true,
              batchLabel,
              capacity: r.capacity,
              status,
            })
            .returning()
          await tx
            .insert(courseGradeLevel)
            .values({ courseId: c!.id, gradeLevelId: g.id })
          const [fs] = await tx
            .insert(feeStructure)
            .values({
              branchId,
              courseId: c!.id,
              intakeId: null,
              name: feeName,
              isDefault: true,
              billingType: "recurring",
              frequency,
              accessDurationMonths: null,
              isActive: true,
            })
            .returning()
          const [fr] = await tx
            .insert(feeRate)
            .values({
              feeStructureId: fs!.id,
              gradeLevelId: null,
              amount: r.amount,
              effectiveFrom: rateFrom,
              effectiveTo: null,
            })
            .returning()
          if (lecturerId)
            await tx.insert(courseLecturer).values({
              courseId: c!.id,
              lecturerId,
              isPrimary: true,
              sharePercent: "100",
            })
          // Against the timetable as it stood before this setup: the grades made here may share a day, a room and the teacher.
          await assertSlotFree(
            tx,
            input.actor,
            { id: c!.id, branchId },
            {
              weekday: r.slot.weekday,
              from: mins(r.slot.startsAt),
              to: mins(r.slot.endsAt),
              room: r.slot.room,
            },
            null,
            made.map((m) => m.courseId)
          )
          const [slot] = await tx
            .insert(scheduleSlot)
            .values({
              courseId: c!.id,
              intakeId: null,
              weekday: r.slot.weekday,
              startsAt: r.slot.startsAt,
              endsAt: r.slot.endsAt,
              room: r.slot.room,
            })
            .returning()

          await writeAudit(tx, {
            actor: input.actor,
            action: "course.create",
            entityType: "course",
            entityId: c!.id,
            after: {
              name,
              kind: "class",
              branchId,
              subjectId,
              termId,
              courseGroupId: grp!.id,
              gradeLevelId: g.id,
              deliveryMode: input.deliveryMode,
              capacity: r.capacity,
              status,
              feeStructureId: fs!.id,
              scheduleSlotId: slot!.id,
              lecturerId,
            },
          })
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_structure.create",
            entityType: "fee_structure",
            entityId: fs!.id,
            after: {
              courseId: c!.id,
              branchId,
              name: feeName,
              isDefault: true,
              billingType: "recurring",
              frequency,
            },
          })
          await writeAudit(tx, {
            actor: input.actor,
            action: "fee_rate.create",
            entityType: "fee_rate",
            entityId: fr!.id,
            after: {
              feeStructureId: fs!.id,
              gradeLevelId: null,
              amount: r.amount,
              effectiveFrom: rateFrom,
              effectiveTo: null,
            },
          })
          made.push({
            courseId: c!.id,
            slotId: slot!.id,
            structureId: fs!.id,
            rateId: fr!.id,
            name: fs!.name,
            amount: fr!.amount,
          })
        }

        const classes: CreatedClasses["classes"] = []
        for (const m of made) {
          classes.push({
            course: (await record(tx, "all", m.courseId))[0]!,
            slotId: m.slotId,
            fee: {
              structureId: m.structureId,
              rateId: m.rateId,
              name: m.name,
              frequency,
              amount: m.amount,
              effectiveFrom: rateFrom,
            },
          })
        }
        return {
          group: { id: grp!.id, name: grp!.name, batchLabel: grp!.batchLabel },
          classes,
        }
      })
    },

    /** One course, if the caller may see its branch. */
    async get(input: {
      actor: string
      courseId: string
    }): Promise<CourseRecord> {
      const id = canonicalUuid(input.courseId)
      const found = (await record(db, await visibleIds(db, input.actor), id))[0]
      if (!found) throw new ServiceError("not_found", "Course not found.")
      return found
    },

    /**
     * Changes the name, capacity (`null` for none), delivery mode, batch label (`null` or blank clears) or status. A field left out stays; nothing
     * changed writes no audit row. Needs `courses.manage` in the course's branch.
     */
    async update(input: {
      actor: string
      courseId: string
      name?: string
      capacity?: number | null
      deliveryMode?: string
      batchLabel?: string | null
      status?: string
    }): Promise<CourseRecord> {
      const id = canonicalUuid(input.courseId)
      const n = input.name === undefined ? undefined : courseName(input.name)
      const cap =
        input.capacity === undefined ? undefined : capacityOf(input.capacity)
      const label =
        input.batchLabel === undefined ? undefined : batch(input.batchLabel)
      if (
        input.deliveryMode !== undefined &&
        !(DELIVERY_MODES as readonly string[]).includes(input.deliveryMode)
      )
        throw new ServiceError(
          "invalid_input",
          `A delivery mode is one of: ${DELIVERY_MODES.join(", ")}.`
        )
      if (
        input.status !== undefined &&
        !(COURSE_STATUSES as readonly string[]).includes(input.status)
      )
        throw new ServiceError(
          "invalid_input",
          `A status is one of: ${COURSE_STATUSES.join(", ")}.`
        )
      const mode = input.deliveryMode as DeliveryMode | undefined
      const status = input.status as CourseStatus | undefined
      return db.transaction(async (tx) => {
        // The course row lock is the one enrolment takes, so the counts below cannot change while we decide.
        const [before] = await tx
          .select()
          .from(course)
          .where(eq(course.id, id))
          .for("update")
        if (!before) throw new ServiceError("not_found", "Course not found.")
        await requirePermission(tx, input.actor, "courses.manage", {
          branchId: before.branchId,
        })
        if (
          status !== undefined &&
          status !== before.status &&
          !NEXT[before.status as CourseStatus].includes(status)
        ) {
          throw new ServiceError(
            "invalid_input",
            before.status === "archived"
              ? "An archived course cannot be changed back."
              : `A ${before.status} course cannot become ${status}.`
          )
        }
        const needsCount =
          (cap !== undefined && cap !== null && cap !== before.capacity) ||
          status === "archived"
        if (needsCount) {
          const [r] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(enrollment)
            .where(
              and(eq(enrollment.courseId, id), eq(enrollment.status, "active"))
            )
          if (cap !== undefined && cap !== null && r!.n > cap)
            throw new ServiceError(
              "invalid_input",
              `The course has ${r!.n} active enrolments; capacity cannot be below that.`
            )
          if (status === "archived" && before.status !== "archived" && r!.n > 0)
            throw new ServiceError(
              "invalid_input",
              `The course still has ${r!.n} active enrolments. End them before archiving the course.`
            )
        }
        const change = {
          ...(n !== undefined && n !== before.name ? { name: n } : {}),
          ...(cap !== undefined && cap !== before.capacity
            ? { capacity: cap }
            : {}),
          ...(mode !== undefined && mode !== before.deliveryMode
            ? { deliveryMode: mode }
            : {}),
          ...(label !== undefined && label !== before.batchLabel
            ? { batchLabel: label }
            : {}),
          ...(status !== undefined && status !== before.status
            ? { status }
            : {}),
        }
        if (Object.keys(change).length > 0) {
          await tx.update(course).set(change).where(eq(course.id, id))
          await writeAudit(tx, {
            actor: input.actor,
            action: "course.update",
            entityType: "course",
            entityId: id,
            before: {
              name: before.name,
              capacity: before.capacity,
              deliveryMode: before.deliveryMode,
              batchLabel: before.batchLabel,
              status: before.status,
            },
            after: {
              name: n ?? before.name,
              capacity: cap === undefined ? before.capacity : cap,
              deliveryMode: mode ?? before.deliveryMode,
              batchLabel: label === undefined ? before.batchLabel : label,
              status: status ?? before.status,
            },
          })
        }
        return (await record(tx, "all", id))[0]!
      })
    },
  }
}

export type CourseService = ReturnType<typeof createCourseService>
