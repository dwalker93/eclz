import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  attemptAnswer,
  auditLog,
  branch,
  course,
  enrollment,
  EXAM_MODES,
  EXAM_STATUSES,
  exam,
  examAttempt,
  examCourse,
  examQuestion,
  examResult,
  lecturer,
  question,
  questionOption,
  student,
  user,
} from "@workspace/db/schema";
import { fromCents, toCents } from "@workspace/db/money";
import type { ExamViewer } from "./authorization";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import type { QuestionSnapshot } from "./exams";
import { type Db } from "./types";

export type ExamStatusName = (typeof EXAM_STATUSES)[number];
export type ResultState = "released" | "unreleased" | "not_entered";
export interface RosterRow {
  studentId: string;
  studentNo: string;
  name: string;
  courseId: string;
  courseName: string;
  branchId: string;
  branchName: string;
  marks: string | null;
  grade: string | null;
  remarks: string | null;
  source: string | null;
  state: ResultState;
  releasedAt: Date | null;
  attempts: number;
}

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
/** One read-only snapshot for a response made of several queries, so its counts, rows and parts describe the same moment. */
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const zeroCounts = () => Object.fromEntries(EXAM_STATUSES.map((s) => [s, 0])) as Record<ExamStatusName, number>;
const nothingVisible = (v: ExamViewer) => !v.all && v.branchIds.length === 0 && v.lecturerId === null;

/** The exams a viewer may see: all of them, or those attached to a course in one of their branches, or those they own (I2). */
function visibleTo(v: ExamViewer): SQL | undefined {
  if (v.all) return undefined;
  const parts: SQL[] = [];
  if (v.branchIds.length)
    parts.push(
      sql`EXISTS (SELECT 1 FROM ${examCourse} ec INNER JOIN ${course} c ON c.id = ec.course_id WHERE ec.exam_id = ${exam.id} AND c.branch_id IN (${sql.join(v.branchIds.map((b) => sql`${b}::uuid`), sql`, `)}))`
    );
  if (v.lecturerId) parts.push(sql`${exam.lecturerId} = ${v.lecturerId}`);
  return parts.length ? sql`(${sql.join(parts, sql` OR `)})` : sql`false`;
}

export interface ExamListInput {
  viewer: ExamViewer;
  status?: ExamStatusName;
  mode?: (typeof EXAM_MODES)[number];
  search?: string;
  courseId?: string;
  branchId?: string;
  /** Only exams that have been published (published or closed): the ones that can have results. */
  started?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Reads for the admin Exams screen: the register with its counts, one exam with everything around it, and the questions a lecturer may put in an
 * exam. Each response comes from one snapshot. Who may see what is decided by the caller's `ExamViewer`, never by the request (I2).
 */
export function createExamAdminService(db: Db) {
  return {
    async list(input: ExamListInput) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      if (nothingVisible(input.viewer)) return { exams: [], total: 0, counts: zeroCounts() };
      return db.transaction(async (tx) => {
        const base: (SQL | undefined)[] = [visibleTo(input.viewer)];
        if (input.mode) base.push(eq(exam.mode, input.mode));
        if (input.started) base.push(sql`${exam.status} <> 'draft'`);
        const search = input.search?.trim();
        if (search) base.push(sql`${exam.title} ILIKE ${`%${likeEscape(search)}%`} ESCAPE '\\'`);
        if (input.courseId) base.push(sql`EXISTS (SELECT 1 FROM ${examCourse} ec WHERE ec.exam_id = ${exam.id} AND ec.course_id = ${input.courseId}::uuid)`);
        if (input.branchId)
          base.push(
            sql`EXISTS (SELECT 1 FROM ${examCourse} ec INNER JOIN ${course} c ON c.id = ec.course_id WHERE ec.exam_id = ${exam.id} AND c.branch_id = ${input.branchId}::uuid)`
          );
        const counted = await tx.select({ status: exam.status, n: sqlCount }).from(exam).where(and(...base)).groupBy(exam.status);
        const counts = zeroCounts();
        for (const c of counted) counts[c.status as ExamStatusName] = c.n;
        const where = and(...base, input.status ? eq(exam.status, input.status) : undefined);
        const total = input.status ? counts[input.status] : Object.values(counts).reduce((a, b) => a + b, 0);
        const rows = await tx
          .select({ e: exam, lecturerName: lecturer.fullName })
          .from(exam)
          .innerJoin(lecturer, eq(lecturer.id, exam.lecturerId))
          .where(where)
          .orderBy(desc(exam.createdAt), asc(exam.id))
          .limit(limit)
          .offset(offset);
        const ids = rows.map((r) => r.e.id);
        const courses = ids.length
          ? await tx
              .select({ examId: examCourse.examId, id: course.id, name: course.name, branchId: course.branchId, branchName: branch.name })
              .from(examCourse)
              .innerJoin(course, eq(course.id, examCourse.courseId))
              .innerJoin(branch, eq(branch.id, course.branchId))
              .where(inArray(examCourse.examId, ids))
              .orderBy(asc(course.name), asc(course.id))
          : [];
        const questionCounts = ids.length
          ? await tx.select({ examId: examQuestion.examId, n: sqlCount }).from(examQuestion).where(inArray(examQuestion.examId, ids)).groupBy(examQuestion.examId)
          : [];
        return {
          exams: rows.map(({ e, lecturerName }) => ({
            ...summary(e),
            lecturerName,
            courses: courses.filter((c) => c.examId === e.id).map(({ examId: _x, ...c }) => c),
            questionCount: questionCounts.find((q) => q.examId === e.id)?.n ?? 0,
          })),
          total,
          counts,
        };
      }, SNAPSHOT);
    },

    /**
     * One exam: settings, attached courses, its questions (the frozen snapshot once published, the live bank questions while a draft), and the attempt
     * and result summaries. The summaries count only what the viewer may see: the owner and all-branches staff see everything, other staff the
     * attempts and results recorded in courses of their branches (as `getResults` does).
     */
    async detail(input: { id: string; viewer: ExamViewer }) {
      return db.transaction(async (tx) => {
        const [found] = await tx
          .select({ e: exam, lecturerName: lecturer.fullName })
          .from(exam)
          .innerJoin(lecturer, eq(lecturer.id, exam.lecturerId))
          .where(and(eq(exam.id, input.id), visibleTo(input.viewer)));
        if (!found) throw new ServiceError("not_found", "Exam not found.");
        const e = found.e;
        const courses = await tx
          .select({ id: course.id, name: course.name, branchId: course.branchId, branchName: branch.name })
          .from(examCourse)
          .innerJoin(course, eq(course.id, examCourse.courseId))
          .innerJoin(branch, eq(branch.id, course.branchId))
          .where(eq(examCourse.examId, e.id))
          .orderBy(asc(course.name), asc(course.id));

        const placed = await tx.select().from(examQuestion).where(eq(examQuestion.examId, e.id)).orderBy(asc(examQuestion.position));
        let questions: {
          id: string;
          questionId: string;
          position: number;
          marks: string;
          body: string;
          explanation: string | null;
          frozen: boolean;
          options: { key: string; body: string; isCorrect: boolean }[];
        }[];
        if (e.status === "draft") {
          const ids = placed.map((p) => p.questionId);
          const bank = ids.length ? await tx.select().from(question).where(inArray(question.id, ids)) : [];
          const options = ids.length ? await tx.select().from(questionOption).where(inArray(questionOption.questionId, ids)).orderBy(asc(questionOption.position)) : [];
          questions = placed.map((p) => {
            const q = bank.find((b) => b.id === p.questionId);
            return {
              id: p.id,
              questionId: p.questionId,
              position: p.position,
              marks: p.marks,
              body: q?.body ?? "",
              explanation: q?.explanation ?? null,
              frozen: false,
              options: options.filter((o) => o.questionId === p.questionId).map((o, i) => ({ key: String.fromCharCode(65 + i), body: o.body, isCorrect: o.isCorrect })),
            };
          });
        } else {
          questions = placed.map((p) => {
            const s = (p.snapshot ?? null) as QuestionSnapshot | null;
            return {
              id: p.id,
              questionId: p.questionId,
              position: p.position,
              marks: p.marks,
              body: s?.body ?? "",
              explanation: s?.explanation ?? null,
              frozen: true,
              options: s?.options ?? [],
            };
          });
        }

        const owner = input.viewer.all || (input.viewer.lecturerId !== null && input.viewer.lecturerId === e.lecturerId);
        const inScope = (col: SQL | unknown) => (owner ? undefined : inArray(col as never, input.viewer.branchIds));
        const attemptRows = await tx
          .select({ status: examAttempt.status, n: sqlCount, students: sql<number>`count(DISTINCT ${examAttempt.studentId})::int` })
          .from(examAttempt)
          .innerJoin(course, eq(course.id, examAttempt.courseId))
          .where(and(eq(examAttempt.examId, e.id), inScope(course.branchId)))
          .groupBy(examAttempt.status);
        const attemptStudents = await tx
          .select({ n: sql<number>`count(DISTINCT ${examAttempt.studentId})::int` })
          .from(examAttempt)
          .innerJoin(course, eq(course.id, examAttempt.courseId))
          .where(and(eq(examAttempt.examId, e.id), inScope(course.branchId)));
        const resultRows = await tx
          .select({ marks: examResult.marks, releasedAt: examResult.releasedAt })
          .from(examResult)
          .leftJoin(course, eq(course.id, examResult.courseId))
          .where(and(eq(examResult.examId, e.id), inScope(course.branchId)));
        const cents = resultRows.map((r) => toCents(r.marks));
        const byStatus = (s: string) => attemptRows.find((a) => a.status === s)?.n ?? 0;
        return {
          exam: { ...summary(e), lecturerName: found.lecturerName, courses, questionCount: placed.length },
          settings: {
            weight: e.weight,
            timeLimitMinutes: e.timeLimitMinutes,
            maxAttempts: e.maxAttempts,
            attemptScoring: e.attemptScoring,
            shuffleQuestions: e.shuffleQuestions,
            lockAnswers: e.lockAnswers,
            resultsVisibility: e.resultsVisibility,
          },
          questions,
          attempts: {
            total: attemptRows.reduce((a, r) => a + r.n, 0),
            students: attemptStudents[0]?.n ?? 0,
            inProgress: byStatus("in_progress"),
            submitted: byStatus("submitted") + byStatus("graded"),
            expired: byStatus("expired"),
          },
          results: {
            count: resultRows.length,
            released: resultRows.filter((r) => r.releasedAt !== null).length,
            average: cents.length ? fromCents(Math.round(cents.reduce((a, b) => a + b, 0) / cents.length)) : null,
            highest: cents.length ? fromCents(Math.max(...cents)) : null,
          },
        };
      }, SNAPSHOT);
    },

    /**
     * The roster of one exam's results: a row for every student with an active enrolment in an attached course, whether or not a result exists, plus
     * any student who has a result. `scope` is "all" or the branches whose results the caller may see (see `examResultScope`); a result or enrolment
     * outside it is not shown and not counted. The summary covers the whole scoped roster, whatever the filters, so the cards stay stable.
     */
    async roster(input: {
      examId: string;
      scope: "all" | string[];
      search?: string;
      courseId?: string;
      branchId?: string;
      state?: ResultState;
      source?: string;
      limit?: number;
      offset?: number;
    }) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      return db.transaction(async (tx) => {
        const [e] = await tx.select().from(exam).where(eq(exam.id, input.examId));
        if (!e) throw new ServiceError("not_found", "Exam not found.");
        if (e.status === "draft") throw new ServiceError("exam_not_published", "A draft exam has no results.");
        const head = { id: e.id, title: e.title, mode: e.mode, status: e.status as ExamStatusName, maxMarks: e.maxMarks, resultsVisibility: e.resultsVisibility, examDate: e.examDate };
        const empty = { exam: head, rows: [] as RosterRow[], total: 0, summary: { students: 0, entered: 0, notEntered: 0, released: 0, average: null as string | null, highest: null as string | null } };
        if (input.scope !== "all" && input.scope.length === 0) return empty;
        const scoped = (col: unknown) => (input.scope === "all" ? undefined : inArray(col as never, input.scope));

        const results = await tx
          .select({
            studentId: examResult.studentId,
            studentNo: student.studentNo,
            name: student.fullName,
            courseId: examResult.courseId,
            courseName: course.name,
            branchId: course.branchId,
            branchName: branch.name,
            marks: examResult.marks,
            grade: examResult.grade,
            remarks: examResult.remarks,
            source: examResult.source,
            releasedAt: examResult.releasedAt,
          })
          .from(examResult)
          .innerJoin(student, eq(student.id, examResult.studentId))
          .leftJoin(course, eq(course.id, examResult.courseId))
          .leftJoin(branch, eq(branch.id, course.branchId))
          .where(and(eq(examResult.examId, e.id), scoped(course.branchId)));
        const enrolled = await tx
          .select({
            studentId: enrollment.studentId,
            studentNo: student.studentNo,
            name: student.fullName,
            courseId: course.id,
            courseName: course.name,
            branchId: course.branchId,
            branchName: branch.name,
          })
          .from(enrollment)
          .innerJoin(examCourse, and(eq(examCourse.courseId, enrollment.courseId), eq(examCourse.examId, e.id)))
          .innerJoin(course, eq(course.id, enrollment.courseId))
          .innerJoin(branch, eq(branch.id, course.branchId))
          .innerJoin(student, eq(student.id, enrollment.studentId))
          .where(and(eq(enrollment.status, "active"), scoped(course.branchId)))
          .orderBy(asc(enrollment.id));
        const attemptRows =
          e.mode === "online_mcq"
            ? await tx
                .select({ studentId: examAttempt.studentId, n: sqlCount })
                .from(examAttempt)
                .innerJoin(course, eq(course.id, examAttempt.courseId))
                .where(and(eq(examAttempt.examId, e.id), scoped(course.branchId)))
                .groupBy(examAttempt.studentId)
            : [];

        // A student whose result sits in a branch the viewer cannot see is not "not entered": entering marks here would overwrite that result. Every student
        // with a result is skipped when the enrolments are listed; those the viewer can see come back from `results` below, the others stay out, and nothing
        // about their result is shown.
        const hidden = new Set<string>();
        if (input.scope !== "all") {
          for (const r of await tx.select({ studentId: examResult.studentId }).from(examResult).where(eq(examResult.examId, e.id))) hidden.add(r.studentId);
        }

        const byStudent = new Map<string, RosterRow>();
        for (const r of enrolled) {
          if (byStudent.has(r.studentId) || hidden.has(r.studentId)) continue;
          byStudent.set(r.studentId, { ...r, marks: null, grade: null, remarks: null, source: null, state: "not_entered", releasedAt: null, attempts: 0 });
        }
        for (const r of results) {
          byStudent.set(r.studentId, {
            ...r,
            courseId: r.courseId ?? "",
            courseName: r.courseName ?? "",
            branchId: r.branchId ?? "",
            branchName: r.branchName ?? "",
            state: r.releasedAt ? "released" : "unreleased",
            attempts: 0,
          });
        }
        for (const a of attemptRows) {
          const row = byStudent.get(a.studentId);
          if (row) row.attempts = a.n;
        }

        const all = [...byStudent.values()].sort((a, b) => a.name.localeCompare(b.name) || a.studentId.localeCompare(b.studentId));
        const entered = all.filter((r) => r.state !== "not_entered");
        const cents = entered.map((r) => toCents(r.marks!));
        const summary = {
          students: all.length,
          entered: entered.length,
          notEntered: all.length - entered.length,
          released: all.filter((r) => r.state === "released").length,
          average: entered.length ? fromCents(Math.round(cents.reduce((a, b) => a + b, 0) / entered.length)) : null,
          highest: entered.length ? fromCents(Math.max(...cents)) : null,
        };

        const needle = input.search?.trim().toLowerCase();
        const shown = all.filter(
          (r) =>
            (!needle || r.name.toLowerCase().includes(needle) || r.studentNo.toLowerCase().includes(needle)) &&
            (!input.courseId || r.courseId === input.courseId) &&
            (!input.branchId || r.branchId === input.branchId) &&
            (!input.state || r.state === input.state) &&
            (!input.source || r.source === input.source)
        );
        return { exam: head, rows: shown.slice(offset, offset + limit), total: shown.length, summary };
      }, SNAPSHOT);
    },

    /**
     * One student's result in full: the result, every attempt (online), the answers of the counted attempt, and the edits made after release with who,
     * when and why. A student with no standing in the caller's branches is not found.
     */
    async resultDetail(input: { examId: string; studentId: string; scope: "all" | string[] }) {
      return db.transaction(async (tx) => {
        const [e] = await tx.select().from(exam).where(eq(exam.id, input.examId));
        if (!e) throw new ServiceError("not_found", "Exam not found.");
        if (input.scope !== "all" && input.scope.length === 0) throw new ServiceError("not_found", "Result not found.");
        const scoped = (col: unknown) => (input.scope === "all" ? undefined : inArray(col as never, input.scope as string[]));

        const [s] = await tx.select({ id: student.id, studentNo: student.studentNo, name: student.fullName }).from(student).where(eq(student.id, input.studentId));
        const [r] = await tx
          .select({ r: examResult, courseName: course.name, branchId: course.branchId, branchName: branch.name })
          .from(examResult)
          .leftJoin(course, eq(course.id, examResult.courseId))
          .leftJoin(branch, eq(branch.id, course.branchId))
          .where(and(eq(examResult.examId, e.id), eq(examResult.studentId, input.studentId), scoped(course.branchId)));
        const [enrolledIn] = await tx
          .select({ courseName: course.name, branchId: course.branchId, branchName: branch.name })
          .from(enrollment)
          .innerJoin(examCourse, and(eq(examCourse.courseId, enrollment.courseId), eq(examCourse.examId, e.id)))
          .innerJoin(course, eq(course.id, enrollment.courseId))
          .innerJoin(branch, eq(branch.id, course.branchId))
          .where(and(eq(enrollment.studentId, input.studentId), eq(enrollment.status, "active"), scoped(course.branchId)))
          .orderBy(asc(enrollment.id))
          .limit(1);
        const attempts = await tx
          .select({ id: examAttempt.id, attemptNo: examAttempt.attemptNo, status: examAttempt.status, score: examAttempt.score, startedAt: examAttempt.startedAt, submittedAt: examAttempt.submittedAt })
          .from(examAttempt)
          .innerJoin(course, eq(course.id, examAttempt.courseId))
          .where(and(eq(examAttempt.examId, e.id), eq(examAttempt.studentId, input.studentId), scoped(course.branchId)))
          .orderBy(asc(examAttempt.attemptNo));
        if (!s || (!r && !enrolledIn && attempts.length === 0)) throw new ServiceError("not_found", "Result not found.");

        const counted = r?.r.attemptId ?? null;
        const answers = counted
          ? await tx
              .select({
                position: examQuestion.position,
                marks: examQuestion.marks,
                snapshot: examQuestion.snapshot,
                selected: attemptAnswer.selectedOptionKey,
                isCorrect: attemptAnswer.isCorrect,
                awarded: attemptAnswer.marksAwarded,
              })
              .from(attemptAnswer)
              .innerJoin(examQuestion, eq(examQuestion.id, attemptAnswer.examQuestionId))
              .where(eq(attemptAnswer.attemptId, counted))
              .orderBy(asc(examQuestion.position))
          : [];
        const history = r
          ? await tx
              .select({ at: auditLog.createdAt, actor: user.name, reason: auditLog.reason, before: auditLog.beforeData, after: auditLog.afterData })
              .from(auditLog)
              .leftJoin(user, eq(user.id, auditLog.actorUserId))
              .where(and(eq(auditLog.entityType, "exam_result"), eq(auditLog.entityId, r.r.id), eq(auditLog.action, "exam_result.edit_after_release")))
              .orderBy(desc(auditLog.createdAt), asc(auditLog.id))
          : [];

        const place = r ? { courseName: r.courseName, branchName: r.branchName } : (enrolledIn ?? null);
        return {
          exam: { id: e.id, title: e.title, mode: e.mode, status: e.status as ExamStatusName, maxMarks: e.maxMarks, resultsVisibility: e.resultsVisibility },
          student: { ...s, courseName: place?.courseName ?? "", branchName: place?.branchName ?? "" },
          result: r
            ? { marks: r.r.marks, grade: r.r.grade, remarks: r.r.remarks, source: r.r.source, releasedAt: r.r.releasedAt, updatedAt: r.r.updatedAt, attemptId: r.r.attemptId }
            : null,
          attempts: attempts.map((a) => ({ ...a, counted: a.id === counted })),
          answers: answers.map((a) => {
            const snap = a.snapshot as QuestionSnapshot | null;
            return {
              position: a.position,
              marks: a.marks,
              body: snap?.body ?? "",
              options: snap?.options ?? [],
              selected: a.selected,
              isCorrect: a.isCorrect,
              awarded: a.awarded,
            };
          }),
          history: history.map((h) => ({ at: h.at, actor: h.actor ?? null, reason: h.reason, before: h.before, after: h.after })),
        };
      }, SNAPSHOT);
    },

    /**
     * The question bank register. A question has no branch (A5), so who sees it is not a branch question: viewers of all branches see every
     * lecturer's questions, an owning lecturer sees their own, and branch-only staff see none. `usedInExams` counts the exams that hold the question.
     */
    async bank(input: { viewer: ExamViewer; search?: string; lecturerId?: string; limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      if (!input.viewer.all && input.viewer.lecturerId === null) return { questions: [], total: 0 };
      return db.transaction(async (tx) => {
        const where: (SQL | undefined)[] = [input.viewer.all ? undefined : eq(question.lecturerId, input.viewer.lecturerId!)];
        if (input.lecturerId) where.push(eq(question.lecturerId, input.lecturerId));
        const search = input.search?.trim();
        if (search) {
          const like = `%${likeEscape(search)}%`;
          where.push(
            sql`(${question.body} ILIKE ${like} ESCAPE '\\' OR EXISTS (SELECT 1 FROM ${questionOption} qo WHERE qo.question_id = ${question.id} AND qo.body ILIKE ${like} ESCAPE '\\'))`
          );
        }
        const cond = and(...where);
        const [{ n: total } = { n: 0 }] = await tx.select({ n: sqlCount }).from(question).where(cond);
        const rows = await tx
          .select({
            id: question.id,
            lecturerId: question.lecturerId,
            lecturerName: lecturer.fullName,
            body: question.body,
            imageFileId: question.imageFileId,
            defaultMarks: question.defaultMarks,
            createdAt: question.createdAt,
          })
          .from(question)
          .innerJoin(lecturer, eq(lecturer.id, question.lecturerId))
          .where(cond)
          .orderBy(desc(question.createdAt), asc(question.id))
          .limit(limit)
          .offset(offset);
        const ids = rows.map((r) => r.id);
        const optionCounts = ids.length
          ? await tx.select({ questionId: questionOption.questionId, n: sqlCount }).from(questionOption).where(inArray(questionOption.questionId, ids)).groupBy(questionOption.questionId)
          : [];
        const used = ids.length
          ? await tx.select({ questionId: examQuestion.questionId, n: sqlCount }).from(examQuestion).where(inArray(examQuestion.questionId, ids)).groupBy(examQuestion.questionId)
          : [];
        return {
          questions: rows.map((r) => ({
            ...r,
            optionCount: optionCounts.find((o) => o.questionId === r.id)?.n ?? 0,
            usedInExams: used.find((u) => u.questionId === r.id)?.n ?? 0,
          })),
          total,
        };
      }, SNAPSHOT);
    },

    /** One question with its options (the right one marked) and the exams that hold it. A question the viewer may not see is not found. */
    async bankQuestion(input: { id: string; viewer: ExamViewer }) {
      return db.transaction(async (tx) => {
        const [q] = await tx
          .select({
            id: question.id,
            lecturerId: question.lecturerId,
            lecturerName: lecturer.fullName,
            body: question.body,
            imageFileId: question.imageFileId,
            explanation: question.explanation,
            defaultMarks: question.defaultMarks,
            createdAt: question.createdAt,
          })
          .from(question)
          .innerJoin(lecturer, eq(lecturer.id, question.lecturerId))
          .where(eq(question.id, input.id));
        const mayRead = q && (input.viewer.all || (input.viewer.lecturerId !== null && input.viewer.lecturerId === q.lecturerId));
        if (!q || !mayRead) throw new ServiceError("not_found", "Question not found.");
        const options = await tx.select().from(questionOption).where(eq(questionOption.questionId, q.id)).orderBy(asc(questionOption.position));
        const holders = await tx
          .select({ examId: exam.id, title: exam.title, status: exam.status, mode: exam.mode, marks: examQuestion.marks, frozen: sql<boolean>`${examQuestion.snapshot} IS NOT NULL` })
          .from(examQuestion)
          .innerJoin(exam, eq(exam.id, examQuestion.examId))
          .where(eq(examQuestion.questionId, q.id))
          .orderBy(desc(exam.createdAt), asc(exam.id));
        return {
          question: { ...q, options: options.map((o, i) => ({ key: String.fromCharCode(65 + i), body: o.body, isCorrect: o.isCorrect })) },
          exams: holders.map((h) => ({ id: h.examId, title: h.title, status: h.status as ExamStatusName, mode: h.mode, marks: h.marks, frozen: h.frozen })),
        };
      }, SNAPSHOT);
    },

    /** The questions of one lecturer, for choosing what goes in a draft exam (an exam may only use its own lecturer's questions). */
    async questions(input: { lecturerId: string; search?: string; limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      return db.transaction(async (tx) => {
        const search = input.search?.trim();
        const where = and(eq(question.lecturerId, input.lecturerId), search ? sql`${question.body} ILIKE ${`%${likeEscape(search)}%`} ESCAPE '\\'` : undefined);
        const [{ n: total } = { n: 0 }] = await tx.select({ n: sqlCount }).from(question).where(where);
        const rows = await tx
          .select({ id: question.id, body: question.body, imageFileId: question.imageFileId, defaultMarks: question.defaultMarks, createdAt: question.createdAt })
          .from(question)
          .where(where)
          .orderBy(desc(question.createdAt), asc(question.id))
          .limit(limit)
          .offset(offset);
        const ids = rows.map((r) => r.id);
        const optionCounts = ids.length
          ? await tx.select({ questionId: questionOption.questionId, n: sqlCount }).from(questionOption).where(inArray(questionOption.questionId, ids)).groupBy(questionOption.questionId)
          : [];
        return { questions: rows.map((r) => ({ ...r, optionCount: optionCounts.find((o) => o.questionId === r.id)?.n ?? 0 })), total };
      }, SNAPSHOT);
    },
  };
}

export type ExamAdminService = ReturnType<typeof createExamAdminService>;

function summary(e: typeof exam.$inferSelect) {
  return {
    id: e.id,
    lecturerId: e.lecturerId,
    title: e.title,
    mode: e.mode,
    status: e.status as ExamStatusName,
    examDate: e.examDate,
    maxMarks: e.maxMarks,
    opensAt: e.opensAt,
    closesAt: e.closesAt,
    createdAt: e.createdAt,
  };
}
