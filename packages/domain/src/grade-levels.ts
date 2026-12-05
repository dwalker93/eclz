import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { course, courseGradeLevel, GRADE_STAGES, gradeLevel, student, studentLevel } from "@workspace/db/schema";
import { isConstraintError, writeAudit } from "./audit";
import { canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import type { Db, Tx } from "./types";

const NAME_MAX = 50;

export type GradeStage = (typeof GRADE_STAGES)[number];

export type GradeLevelRecord = {
  id: string;
  name: string;
  stage: GradeStage;
  /** Orders the grades; promotion proposes the grade with the next ordinal. */
  ordinal: number;
  /** Active students whose current grade (the open `student_level` row) is this one. */
  studentCount: number;
  /** Courses that serve this grade and are not archived. */
  courseCount: number;
};

function name(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", "A grade level needs a name.");
  if (v.length > NAME_MAX) throw new ServiceError("invalid_input", `A grade level name is at most ${NAME_MAX} characters.`);
  return v;
}

function stageOf(raw: string): GradeStage {
  if (!(GRADE_STAGES as readonly string[]).includes(raw)) throw new ServiceError("invalid_input", `A stage is one of: ${GRADE_STAGES.join(", ")}.`);
  return raw as GradeStage;
}

/**
 * The ordered list of grades. Everything that places a student or a course refers to a grade, and promotion moves a student to the grade with the next
 * ordinal, so the ordinal is never typed in: a new grade goes at the end, and an existing grade keeps its ordinal. Renaming and changing the stage are
 * the only edits. A grade is never deleted (students' history, courses and fee rates refer to it). Reading is open to every staff member (a pick-list);
 * changing needs `courses.manage` as an all-branches role, since grades are shared by every branch.
 */
export function createGradeLevelService(db: Db) {
  async function record(q: Db | Tx, only?: string): Promise<GradeLevelRecord[]> {
    const rows = await q
      .select({ id: gradeLevel.id, name: gradeLevel.name, stage: gradeLevel.stage, ordinal: gradeLevel.ordinal })
      .from(gradeLevel)
      .where(only ? eq(gradeLevel.id, only) : undefined)
      .orderBy(asc(gradeLevel.ordinal));
    if (rows.length === 0) return [];
    const students = await q
      .select({ gradeLevelId: studentLevel.gradeLevelId, n: sql<number>`count(*)::int` })
      .from(studentLevel)
      .innerJoin(student, eq(student.id, studentLevel.studentId))
      .where(and(isNull(studentLevel.toDate), eq(student.status, "active")))
      .groupBy(studentLevel.gradeLevelId);
    const courses = await q
      .select({ gradeLevelId: courseGradeLevel.gradeLevelId, n: sql<number>`count(*)::int` })
      .from(courseGradeLevel)
      .innerJoin(course, eq(course.id, courseGradeLevel.courseId))
      .where(ne(course.status, "archived"))
      .groupBy(courseGradeLevel.gradeLevelId);
    const by = (list: { gradeLevelId: string; n: number }[]) => new Map(list.map((r) => [r.gradeLevelId, r.n]));
    const [s1, c1] = [by(students), by(courses)];
    return rows.map((r) => ({ ...r, stage: r.stage as GradeStage, studentCount: s1.get(r.id) ?? 0, courseCount: c1.get(r.id) ?? 0 }));
  }

  const TAKEN = "Another grade level already has that name.";
  const translate = (e: unknown): never => {
    if (isConstraintError(e, "grade_level_name_unique", "23505")) throw new ServiceError("invalid_input", TAKEN);
    // Two grades added at the same moment would both take the next ordinal; the loser is told to try again.
    if (isConstraintError(e, "grade_level_ordinal_unique", "23505")) throw new ServiceError("invalid_input", "Another grade level was added at the same moment. Try again.");
    throw e;
  };
  async function nameTaken(tx: Tx, wanted: string, exceptId?: string): Promise<boolean> {
    const [clash] = await tx
      .select({ id: gradeLevel.id })
      .from(gradeLevel)
      .where(and(sql`lower(${gradeLevel.name}) = lower(${wanted})`, exceptId ? ne(gradeLevel.id, exceptId) : undefined))
      .limit(1);
    return !!clash;
  }

  return {
    /** Every grade in ordinal order, with the counts the directory shows. */
    async list(input: { actor: string }): Promise<GradeLevelRecord[]> {
      const identity = await resolveIdentity(db, input.actor);
      if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see grade levels.");
      return record(db);
    },

    /** Adds a grade after the last one. */
    async create(input: { actor: string; name: string; stage: string }): Promise<GradeLevelRecord> {
      await requirePermission(db, input.actor, "courses.manage", { branchId: null });
      const n = name(input.name);
      const stage = stageOf(input.stage);
      try {
        return await db.transaction(async (tx) => {
          // One new grade at a time, so each takes its own ordinal.
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7002)`);
          if (await nameTaken(tx, n)) throw new ServiceError("invalid_input", TAKEN);
          const [{ top }] = (await tx.select({ top: sql<number>`coalesce(max(${gradeLevel.ordinal}), 0)::int` }).from(gradeLevel)) as [{ top: number }];
          const [row] = await tx.insert(gradeLevel).values({ name: n, stage, ordinal: top + 1 }).returning({ id: gradeLevel.id });
          await writeAudit(tx, { actor: input.actor, action: "grade_level.create", entityType: "grade_level", entityId: row!.id, after: { name: n, stage, ordinal: top + 1 } });
          return (await record(tx, row!.id))[0]!;
        });
      } catch (e) {
        return translate(e);
      }
    },

    /** Renames a grade or changes its stage. The ordinal stays. A field left out stays; nothing changed writes no audit row. */
    async update(input: { actor: string; gradeLevelId: string; name?: string; stage?: string }): Promise<GradeLevelRecord> {
      await requirePermission(db, input.actor, "courses.manage", { branchId: null });
      const id = canonicalUuid(input.gradeLevelId);
      const n = input.name === undefined ? undefined : name(input.name);
      const stage = input.stage === undefined ? undefined : stageOf(input.stage);
      try {
        return await db.transaction(async (tx) => {
          // The lock create takes, so a rename is checked against creates and other renames one at a time.
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7002)`);
          const [before] = await tx.select().from(gradeLevel).where(eq(gradeLevel.id, id)).for("update");
          if (!before) throw new ServiceError("not_found", "Grade level not found.");
          if (n !== undefined && (await nameTaken(tx, n, id))) throw new ServiceError("invalid_input", TAKEN);
          const change = {
            ...(n !== undefined && n !== before.name ? { name: n } : {}),
            ...(stage !== undefined && stage !== before.stage ? { stage } : {}),
          };
          if (Object.keys(change).length > 0) {
            await tx.update(gradeLevel).set(change).where(eq(gradeLevel.id, id));
            await writeAudit(tx, {
              actor: input.actor,
              action: "grade_level.update",
              entityType: "grade_level",
              entityId: id,
              before: { name: before.name, stage: before.stage },
              after: { name: n ?? before.name, stage: stage ?? before.stage },
            });
          }
          return (await record(tx, id))[0]!;
        });
      } catch (e) {
        return translate(e);
      }
    },
  };
}

export type GradeLevelService = ReturnType<typeof createGradeLevelService>;
