import { and, asc, eq, inArray, sql } from "drizzle-orm";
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
  gradeLevel,
  lecturer,
  subject,
} from "@workspace/db/schema";
import { writeAudit } from "./audit";
import { canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import type { Db, Tx } from "./types";

const NAME_MAX = 120;
const BATCH_MAX = 50;
const CAPACITY_MAX = 100_000;

export type CourseStatus = (typeof COURSE_STATUSES)[number];
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export type CourseRecord = {
  id: string;
  name: string;
  kind: string;
  learningMode: string;
  deliveryMode: DeliveryMode;
  attendanceEnabled: boolean;
  batchLabel: string | null;
  capacity: number | null;
  status: CourseStatus;
  createdAt: Date;
  subject: { id: string; name: string; code: string | null };
  branch: { id: string; name: string };
  term: { id: string; name: string } | null;
  group: { id: string; name: string } | null;
  grades: { id: string; name: string; ordinal: number }[];
  lecturers: { id: string; fullName: string; isPrimary: boolean; sharePercent: string }[];
  /** Enrolments with status active, whatever the intake. */
  activeEnrollments: number;
};

/**
 * What a course may move to. Enrolment only takes `active` courses, so `closed` stops new enrolments and can be undone; `draft` is only a start;
 * `archived` is the end (the course leaves counts and pick-lists) and cannot be undone.
 */
const NEXT: Record<CourseStatus, CourseStatus[]> = {
  draft: ["active", "archived"],
  active: ["closed", "archived"],
  closed: ["active", "archived"],
  archived: [],
};

function courseName(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", "A course needs a name.");
  if (v.length > NAME_MAX) throw new ServiceError("invalid_input", `A course name is at most ${NAME_MAX} characters.`);
  return v;
}

function batch(raw: string | null): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > BATCH_MAX) throw new ServiceError("invalid_input", `A batch label is at most ${BATCH_MAX} characters.`);
  return v;
}

function capacityOf(raw: number | null): number | null {
  if (raw === null) return null;
  if (!Number.isInteger(raw) || raw < 1 || raw > CAPACITY_MAX) throw new ServiceError("invalid_input", `Capacity is a whole number from 1 to ${CAPACITY_MAX}, or none.`);
  return raw;
}

/**
 * Courses: reading and managing existing ones (creating comes with class setup and programs). Reading is open to every staff member, limited to the
 * courses of the branches of their own assignments unless one covers all branches (the built-in lecturer role grants nothing, A5). Changing a course
 * needs `courses.manage` in that course's branch. The kind and learning mode are not editable (C1, C2 hold them against existing enrolments), and
 * neither is the branch or subject (a class group and its fee structures are tied to them). Capacity cannot drop below the active enrolments, and a
 * course with active enrolments cannot be archived. Both are checked under the course row lock that enrolment also takes (C5).
 */
export function createCourseService(db: Db) {
  async function visibleIds(q: Db | Tx, actor: string): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see courses.");
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer");
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  async function record(q: Db | Tx, scope: "all" | string[], only?: string): Promise<CourseRecord[]> {
    if (scope !== "all" && scope.length === 0) return [];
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
      .where(and(only ? eq(course.id, only) : undefined, scope === "all" ? undefined : inArray(course.branchId, scope)))
      .orderBy(asc(course.name), asc(course.id));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const grades = await q
      .select({ courseId: courseGradeLevel.courseId, id: gradeLevel.id, name: gradeLevel.name, ordinal: gradeLevel.ordinal })
      .from(courseGradeLevel)
      .innerJoin(gradeLevel, eq(gradeLevel.id, courseGradeLevel.gradeLevelId))
      .where(inArray(courseGradeLevel.courseId, ids))
      .orderBy(asc(gradeLevel.ordinal));
    const lecturers = await q
      .select({ courseId: courseLecturer.courseId, id: lecturer.id, fullName: lecturer.fullName, isPrimary: courseLecturer.isPrimary, sharePercent: courseLecturer.sharePercent })
      .from(courseLecturer)
      .innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId))
      .where(inArray(courseLecturer.courseId, ids))
      .orderBy(sql`${courseLecturer.isPrimary} DESC`, asc(lecturer.fullName), asc(lecturer.id));
    const counts = await q
      .select({ courseId: enrollment.courseId, n: sql<number>`count(*)::int` })
      .from(enrollment)
      .where(and(inArray(enrollment.courseId, ids), eq(enrollment.status, "active")))
      .groupBy(enrollment.courseId);
    const nOf = new Map(counts.map((c) => [c.courseId, c.n]));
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
      grades: grades.filter((g) => g.courseId === r.id).map(({ id, name, ordinal }) => ({ id, name, ordinal })),
      lecturers: lecturers.filter((l) => l.courseId === r.id).map(({ id, fullName, isPrimary, sharePercent }) => ({ id, fullName, isPrimary, sharePercent })),
      activeEnrollments: nOf.get(r.id) ?? 0,
    }));
  }

  return {
    /** The courses of the branches the caller may see, by name, archived ones included (the status says so). */
    async list(input: { actor: string }): Promise<CourseRecord[]> {
      return record(db, await visibleIds(db, input.actor));
    },

    /** One course, if the caller may see its branch. */
    async get(input: { actor: string; courseId: string }): Promise<CourseRecord> {
      const id = canonicalUuid(input.courseId);
      const found = (await record(db, await visibleIds(db, input.actor), id))[0];
      if (!found) throw new ServiceError("not_found", "Course not found.");
      return found;
    },

    /**
     * Changes the name, capacity (`null` for none), delivery mode, batch label (`null` or blank clears) or status. A field left out stays; nothing
     * changed writes no audit row. Needs `courses.manage` in the course's branch.
     */
    async update(input: { actor: string; courseId: string; name?: string; capacity?: number | null; deliveryMode?: string; batchLabel?: string | null; status?: string }): Promise<CourseRecord> {
      const id = canonicalUuid(input.courseId);
      const n = input.name === undefined ? undefined : courseName(input.name);
      const cap = input.capacity === undefined ? undefined : capacityOf(input.capacity);
      const label = input.batchLabel === undefined ? undefined : batch(input.batchLabel);
      if (input.deliveryMode !== undefined && !(DELIVERY_MODES as readonly string[]).includes(input.deliveryMode)) throw new ServiceError("invalid_input", `A delivery mode is one of: ${DELIVERY_MODES.join(", ")}.`);
      if (input.status !== undefined && !(COURSE_STATUSES as readonly string[]).includes(input.status)) throw new ServiceError("invalid_input", `A status is one of: ${COURSE_STATUSES.join(", ")}.`);
      const mode = input.deliveryMode as DeliveryMode | undefined;
      const status = input.status as CourseStatus | undefined;
      return db.transaction(async (tx) => {
        // The course row lock is the one enrolment takes, so the counts below cannot change while we decide.
        const [before] = await tx.select().from(course).where(eq(course.id, id)).for("update");
        if (!before) throw new ServiceError("not_found", "Course not found.");
        await requirePermission(tx, input.actor, "courses.manage", { branchId: before.branchId });
        if (status !== undefined && status !== before.status && !NEXT[before.status as CourseStatus].includes(status)) {
          throw new ServiceError("invalid_input", before.status === "archived" ? "An archived course cannot be changed back." : `A ${before.status} course cannot become ${status}.`);
        }
        const needsCount = (cap !== undefined && cap !== null && cap !== before.capacity) || status === "archived";
        if (needsCount) {
          const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(enrollment).where(and(eq(enrollment.courseId, id), eq(enrollment.status, "active")));
          if (cap !== undefined && cap !== null && r!.n > cap) throw new ServiceError("invalid_input", `The course has ${r!.n} active enrolments; capacity cannot be below that.`);
          if (status === "archived" && before.status !== "archived" && r!.n > 0) throw new ServiceError("invalid_input", `The course still has ${r!.n} active enrolments. End them before archiving the course.`);
        }
        const change = {
          ...(n !== undefined && n !== before.name ? { name: n } : {}),
          ...(cap !== undefined && cap !== before.capacity ? { capacity: cap } : {}),
          ...(mode !== undefined && mode !== before.deliveryMode ? { deliveryMode: mode } : {}),
          ...(label !== undefined && label !== before.batchLabel ? { batchLabel: label } : {}),
          ...(status !== undefined && status !== before.status ? { status } : {}),
        };
        if (Object.keys(change).length > 0) {
          await tx.update(course).set(change).where(eq(course.id, id));
          await writeAudit(tx, {
            actor: input.actor,
            action: "course.update",
            entityType: "course",
            entityId: id,
            before: { name: before.name, capacity: before.capacity, deliveryMode: before.deliveryMode, batchLabel: before.batchLabel, status: before.status },
            after: {
              name: n ?? before.name,
              capacity: cap === undefined ? before.capacity : cap,
              deliveryMode: mode ?? before.deliveryMode,
              batchLabel: label === undefined ? before.batchLabel : label,
              status: status ?? before.status,
            },
          });
        }
        return (await record(tx, "all", id))[0]!;
      });
    },
  };
}

export type CourseService = ReturnType<typeof createCourseService>;
