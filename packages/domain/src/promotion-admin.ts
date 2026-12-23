import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { branch, course, courseGradeLevel, enrollment, gradeLevel, promotionItem, promotionRun, student, studentLevel, user } from "@workspace/db/schema";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export const PROMOTION_RUN_STATUSES = ["draft", "confirmed", "discarded"] as const;
export const PROMOTION_ITEM_DECISIONS = ["move", "stay", "skip", "needs_review"] as const;
type Decision = (typeof PROMOTION_ITEM_DECISIONS)[number];

const emptyCounts = (): Record<Decision, number> => ({ move: 0, stay: 0, skip: 0, needs_review: 0 });

/**
 * Reads for the admin Promotions screen. The writes are in `promotion.ts`; these only read, in one snapshot each. Promotion spans every student
 * and every branch, so the route needs `promotion.run` as an all-branches assignment, like the writes (I2).
 */
export function createPromotionAdminService(db: Db) {
  const fromCourse = alias(course, "from_course");
  const toCourse = alias(course, "to_course");
  const fromBranch = alias(branch, "from_branch");
  const toBranch = alias(branch, "to_branch");

  async function countsOf(q: Pick<Db, "select">, runIds: string[]) {
    const out = new Map<string, { counts: Record<Decision, number>; items: number; students: number }>();
    if (runIds.length === 0) return out;
    const rows = await q
      .select({ runId: promotionItem.promotionRunId, decision: promotionItem.decision, n: sqlCount })
      .from(promotionItem)
      .where(inArray(promotionItem.promotionRunId, runIds))
      .groupBy(promotionItem.promotionRunId, promotionItem.decision);
    const students = await q
      .select({ runId: promotionItem.promotionRunId, n: sql<number>`count(DISTINCT ${promotionItem.studentId})::int` })
      .from(promotionItem)
      .where(inArray(promotionItem.promotionRunId, runIds))
      .groupBy(promotionItem.promotionRunId);
    for (const id of runIds) out.set(id, { counts: emptyCounts(), items: 0, students: 0 });
    for (const r of rows) {
      const e = out.get(r.runId)!;
      e.counts[r.decision as Decision] = r.n;
      e.items += r.n;
    }
    for (const r of students) out.get(r.runId)!.students = r.n;
    return out;
  }

  return {
    /** The runs, newest first, with who made each and how its items split. */
    async runs(input: { status?: (typeof PROMOTION_RUN_STATUSES)[number]; limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      const cond = input.status ? eq(promotionRun.status, input.status) : undefined;
      return db.transaction(async (tx) => {
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(promotionRun).where(cond);
        const rows = await tx
          .select({
            id: promotionRun.id,
            status: promotionRun.status,
            effectiveDate: promotionRun.effectiveDate,
            performedAt: promotionRun.performedAt,
            confirmedAt: promotionRun.confirmedAt,
            note: promotionRun.note,
            revision: promotionRun.revision,
            performedBy: sql<string>`COALESCE(NULLIF(${user.name}, ''), ${user.email}, ${user.username}, '')`,
          })
          .from(promotionRun)
          .innerJoin(user, eq(user.id, promotionRun.performedBy))
          .where(cond)
          .orderBy(desc(promotionRun.performedAt), desc(promotionRun.id))
          .limit(limit)
          .offset(offset);
        const counts = await countsOf(tx, rows.map((r) => r.id));
        return { runs: rows.map((r) => ({ ...r, ...counts.get(r.id)! })), total: n };
      }, SNAPSHOT);
    },

    /**
     * One run for review: the header, the decision counts of the whole run, and one page of items (searched by student name or number, filtered by
     * decision). An item carries the classes by name and the grade before and after: a draft shows the student's current grade and the next one; a
     * finished run shows the grades the student's own history recorded at its effective date.
     */
    async review(input: { runId: string; search?: string; decision?: Decision; limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
      const offset = Math.max(input.offset ?? 0, 0);
      return db.transaction(async (tx) => {
        const [run] = await tx
          .select({
            id: promotionRun.id,
            status: promotionRun.status,
            effectiveDate: promotionRun.effectiveDate,
            performedAt: promotionRun.performedAt,
            confirmedAt: promotionRun.confirmedAt,
            note: promotionRun.note,
            revision: promotionRun.revision,
            performedBy: sql<string>`COALESCE(NULLIF(${user.name}, ''), ${user.email}, ${user.username}, '')`,
          })
          .from(promotionRun)
          .innerJoin(user, eq(user.id, promotionRun.performedBy))
          .where(eq(promotionRun.id, input.runId));
        if (!run) throw new ServiceError("not_found", "Promotion run not found.");
        const where: (SQL | undefined)[] = [eq(promotionItem.promotionRunId, run.id)];
        if (input.decision) where.push(eq(promotionItem.decision, input.decision));
        const search = input.search?.trim();
        if (search) {
          const like = `%${likeEscape(search)}%`;
          where.push(or(ilike(student.fullName, like), ilike(student.studentNo, like)));
        }
        const cond = and(...where);
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(promotionItem).innerJoin(student, eq(student.id, promotionItem.studentId)).where(cond);
        const items = await tx
          .select({
            id: promotionItem.id,
            studentId: promotionItem.studentId,
            studentNo: student.studentNo,
            studentName: student.fullName,
            decision: promotionItem.decision,
            note: promotionItem.note,
            fromEnrollmentId: promotionItem.fromEnrollmentId,
            fromCourseId: fromCourse.id,
            fromCourseName: fromCourse.name,
            fromBatch: fromCourse.batchLabel,
            fromBranch: fromBranch.name,
            toCourseId: promotionItem.toCourseId,
            toCourseName: toCourse.name,
            toBatch: toCourse.batchLabel,
            toBranch: toBranch.name,
          })
          .from(promotionItem)
          .innerJoin(student, eq(student.id, promotionItem.studentId))
          .leftJoin(enrollment, eq(enrollment.id, promotionItem.fromEnrollmentId))
          .leftJoin(fromCourse, eq(fromCourse.id, enrollment.courseId))
          .leftJoin(fromBranch, eq(fromBranch.id, fromCourse.branchId))
          .leftJoin(toCourse, eq(toCourse.id, promotionItem.toCourseId))
          .leftJoin(toBranch, eq(toBranch.id, toCourse.branchId))
          .where(cond)
          .orderBy(asc(student.fullName), asc(promotionItem.id))
          .limit(limit)
          .offset(offset);

        // Grades of this page's students.
        const ids = [...new Set(items.map((i) => i.studentId))];
        const grades = new Map<string, { from: string | null; to: string | null }>();
        if (ids.length > 0) {
          const levels = await tx
            .select({ studentId: studentLevel.studentId, name: gradeLevel.name, ordinal: gradeLevel.ordinal, fromDate: studentLevel.fromDate, toDate: studentLevel.toDate })
            .from(studentLevel)
            .innerJoin(gradeLevel, eq(gradeLevel.id, studentLevel.gradeLevelId))
            .where(inArray(studentLevel.studentId, ids));
          if (run.status === "draft") {
            const all = await tx.select({ name: gradeLevel.name, ordinal: gradeLevel.ordinal }).from(gradeLevel);
            const byOrdinal = new Map(all.map((g) => [g.ordinal, g.name]));
            for (const l of levels.filter((x) => x.toDate === null)) grades.set(l.studentId, { from: l.name, to: byOrdinal.get(l.ordinal + 1) ?? null });
          } else {
            for (const id of ids) {
              const mine = levels.filter((l) => l.studentId === id);
              const before = mine.find((l) => l.toDate === run.effectiveDate);
              const after = mine.find((l) => l.fromDate === run.effectiveDate);
              if (before || after) grades.set(id, { from: before?.name ?? null, to: after?.name ?? null });
            }
          }
        }
        const header = await countsOf(tx, [run.id]);
        const h = header.get(run.id)!;
        return {
          run: { ...run, counts: h.counts, items: h.items, students: h.students },
          items: items.map((i) => ({
            id: i.id,
            studentId: i.studentId,
            studentNo: i.studentNo,
            studentName: i.studentName,
            decision: i.decision as Decision,
            note: i.note,
            gradeFrom: grades.get(i.studentId)?.from ?? null,
            gradeTo: grades.get(i.studentId)?.to ?? null,
            from: i.fromCourseId ? { courseId: i.fromCourseId, name: i.fromCourseName!, batchLabel: i.fromBatch, branch: i.fromBranch! } : null,
            to: i.toCourseId ? { courseId: i.toCourseId, name: i.toCourseName!, batchLabel: i.toBatch, branch: i.toBranch! } : null,
          })),
          total: n,
        };
      }, SNAPSHOT);
    },

    /**
     * The classes one item may move to: active classes of the same subject (not the one the student is in) that serve the grade the student is being
     * promoted to (a class with no grade list serves any), with the seats left. `updateItem` and `confirm` apply the same rules.
     */
    async targets(input: { runId: string; itemId: string }) {
      return db.transaction(async (tx) => {
        const [item] = await tx.select().from(promotionItem).where(and(eq(promotionItem.id, input.itemId), eq(promotionItem.promotionRunId, input.runId)));
        if (!item) throw new ServiceError("not_found", "Promotion item not found.");
        if (!item.fromEnrollmentId) return { targets: [] };
        const [src] = await tx
          .select({ id: course.id, subjectId: course.subjectId })
          .from(enrollment)
          .innerJoin(course, eq(course.id, enrollment.courseId))
          .where(eq(enrollment.id, item.fromEnrollmentId));
        if (!src) return { targets: [] };
        const [level] = await tx.select().from(studentLevel).where(and(eq(studentLevel.studentId, item.studentId), isNull(studentLevel.toDate)));
        let nextId: string | null = null;
        if (level) {
          const [cur] = await tx.select().from(gradeLevel).where(eq(gradeLevel.id, level.gradeLevelId));
          const [next] = cur ? await tx.select().from(gradeLevel).where(eq(gradeLevel.ordinal, cur.ordinal + 1)) : [];
          nextId = next?.id ?? null;
        }
        const classes = await tx
          .select({ id: course.id, name: course.name, batchLabel: course.batchLabel, capacity: course.capacity, branch: branch.name })
          .from(course)
          .innerJoin(branch, eq(branch.id, course.branchId))
          .where(and(eq(course.kind, "class"), eq(course.status, "active"), eq(course.subjectId, src.subjectId), sql`${course.id} <> ${src.id}`))
          .orderBy(asc(branch.name), asc(course.name), asc(course.id));
        if (classes.length === 0) return { targets: [] };
        const served = await tx.select({ courseId: courseGradeLevel.courseId, gradeLevelId: courseGradeLevel.gradeLevelId }).from(courseGradeLevel).where(inArray(courseGradeLevel.courseId, classes.map((c) => c.id)));
        const taken = await tx
          .select({ courseId: enrollment.courseId, n: sqlCount })
          .from(enrollment)
          .where(and(inArray(enrollment.courseId, classes.map((c) => c.id)), eq(enrollment.status, "active")))
          .groupBy(enrollment.courseId);
        const takenOf = new Map(taken.map((t) => [t.courseId, t.n]));
        return {
          targets: classes
            .filter((c) => {
              const list = served.filter((s) => s.courseId === c.id);
              return !nextId || list.length === 0 || list.some((s) => s.gradeLevelId === nextId);
            })
            .map((c) => ({ courseId: c.id, name: c.name, batchLabel: c.batchLabel, branch: c.branch, seatsLeft: c.capacity === null ? null : Math.max(c.capacity - (takenOf.get(c.id) ?? 0), 0) })),
        };
      }, SNAPSHOT);
    },
  };
}

export type PromotionAdminService = ReturnType<typeof createPromotionAdminService>;
