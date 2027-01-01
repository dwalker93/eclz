import { course, enrollment, exam, examAttempt, examCourse, examQuestion, examResult, student } from "@workspace/db/schema";
import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import { accessState, type AccessDenial } from "./access";
import { isModuleOn, requireModule } from "./authorization";
import { localDate } from "./dates";
import { ServiceError } from "./errors";
import { attemptDeadline, createExamService, type QuestionSnapshot } from "./exams";
import { loadOrganization } from "./lookups";
import type { Db } from "./types";

/** Where an exam stands for one student: still to come, open to start, being taken, or over. */
export type PortalExamState = "upcoming" | "open" | "in_progress" | "past";

/**
 * What a student, or their guardian, sees of the student's exams and results. The caller has already decided that this person may see this student.
 * Sitting an exam goes through the exam service; here are only the list and the pictures of a running paper.
 */
export function createPortalExamService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const exams = createExamService(db, opts);

  return {
    /**
     * The exams of the courses the student was in on the exam's day, and any the student has an attempt or a result in. Drafts are never listed.
     * A score is given on the terms of `getResultForStudent` (G9). With online exams switched off, an online exam is listed only for a score.
     */
    async list(studentId: string) {
      const online = await isModuleOn(db, "online_exams");
      if (online) {
        // An attempt that has run out of time is ended (and graded) before it is described.
        const running = await db.select({ id: examAttempt.id }).from(examAttempt).where(and(eq(examAttempt.studentId, studentId), eq(examAttempt.status, "in_progress")));
        for (const a of running) await exams.getAttempt({ attemptId: a.id, studentId });
      }
      return db.transaction(
        async (tx) => {
          const [who] = await tx.select({ id: student.id, fullName: student.fullName, status: student.status }).from(student).where(eq(student.id, studentId));
          if (!who) throw new ServiceError("not_found", "Student not found.");
          const { timezone } = await loadOrganization(tx);
          const at = now();
          const today = localDate(at, timezone);
          const enrols = await tx.select().from(enrollment).where(eq(enrollment.studentId, studentId));
          const attempts = await tx.select().from(examAttempt).where(eq(examAttempt.studentId, studentId));
          const results = await tx.select().from(examResult).where(eq(examResult.studentId, studentId));
          const own = [...new Set([...attempts.map((a) => a.examId), ...results.map((r) => r.examId)])];
          const courseIds = [...new Set(enrols.map((e) => e.courseId))];
          const attached = courseIds.length
            ? await tx.select({ examId: examCourse.examId }).from(examCourse).where(inArray(examCourse.courseId, courseIds))
            : [];
          const ids = [...new Set([...attached.map((a) => a.examId), ...own])];
          if (ids.length === 0) return { now: at.toISOString(), timeZone: timezone, exams: [] };
          const rows = await tx.select().from(exam).where(and(inArray(exam.id, ids), ne(exam.status, "draft")));
          const courses = await tx
            .select({ examId: examCourse.examId, courseId: course.id, name: course.name })
            .from(examCourse)
            .innerJoin(course, eq(course.id, examCourse.courseId))
            .where(inArray(examCourse.examId, ids))
            .orderBy(asc(course.name), asc(course.id));
          const sizes = new Map(
            (await tx.select({ examId: examQuestion.examId, n: count() }).from(examQuestion).where(inArray(examQuestion.examId, ids)).groupBy(examQuestion.examId)).map((r) => [r.examId, r.n]),
          );

          const list = rows.flatMap((ex) => {
            const isOnline = ex.mode === "online_mcq";
            const firstDay = isOnline ? localDate(ex.opensAt!, timezone) : ex.examDate!;
            const lastDay = isOnline ? localDate(ex.closesAt!, timezone) : ex.examDate!;
            const mine = courses.filter((c) => c.examId === ex.id);
            // Enrolments whose access window reaches the exam's day or window.
            const covering = enrols.filter(
              (e) => mine.some((c) => c.courseId === e.courseId) && e.accessStartsOn <= lastDay && (e.accessEndsOn === null ? e.status !== "dropped" : e.accessEndsOn > firstDay),
            );
            const tries = attempts.filter((a) => a.examId === ex.id);
            const r = results.find((x) => x.examId === ex.id);
            if (covering.length === 0 && tries.length === 0 && !r) return [];
            const result =
              r && (r.releasedAt || ex.resultsVisibility === "immediate")
                ? { marks: r.marks, grade: r.grade, remarks: r.remarks, provisional: !r.releasedAt }
                : null;
            if (isOnline && !online && !result) return [];

            const running = online ? tries.find((a) => a.status === "in_progress") : undefined;
            const open = isOnline && online && ex.status === "published" && at >= ex.opensAt! && at < ex.closesAt!;
            const left = isOnline ? Math.max(0, ex.maxAttempts! - tries.length) : 0;
            const state: PortalExamState = isOnline
              ? open && running
                ? "in_progress"
                : open && left > 0
                  ? "open"
                  : online && ex.status === "published" && at < ex.opensAt!
                    ? "upcoming"
                    : "past"
              : // Marks not yet released change nothing: saying "past" for them would give away that they exist.
                ex.status === "published" && ex.examDate! >= today && !result
                ? "upcoming"
                : "past";

            // G1, as `startAttempt`: access today in one of the exam's courses.
            let blocked: AccessDenial | "inactive" | null = null;
            if (state === "open" || state === "in_progress") {
              const checks = enrols.filter((e) => mine.some((c) => c.courseId === e.courseId)).map((e) => accessState(e, today));
              if (who.status !== "active") blocked = "inactive";
              else if (!checks.some((c) => c.allowed)) blocked = checks.flatMap((c) => (c.allowed ? [] : [c.reason])).sort((a, b) => Number(b === "restricted") - Number(a === "restricted"))[0] ?? "not_active";
            }
            const named = covering.length ? mine.filter((c) => covering.some((e) => e.courseId === c.courseId)) : mine;
            return [
              {
                id: ex.id,
                title: ex.title,
                mode: ex.mode as "online_mcq" | "paper",
                courses: named.map((c) => c.name),
                state,
                examDate: ex.examDate,
                opensAt: ex.opensAt?.toISOString() ?? null,
                closesAt: ex.closesAt?.toISOString() ?? null,
                timeLimitMinutes: ex.timeLimitMinutes,
                lockAnswers: ex.lockAnswers,
                questionCount: isOnline ? (sizes.get(ex.id) ?? 0) : null,
                maxMarks: ex.maxMarks,
                maxAttempts: ex.maxAttempts,
                attemptsUsed: tries.length,
                blocked,
                result,
              },
            ];
          });
          const when = (e: (typeof list)[number]) => e.opensAt ?? `${e.examDate}T00:00:00.000Z`;
          list.sort((a, b) => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
          return { now: at.toISOString(), timeZone: timezone, exams: list };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    /** The file behind a question's picture, only while the student's own attempt is running and they still have access to the exam. */
    async questionImage(input: { studentId: string; attemptId: string; examQuestionId: string }): Promise<string> {
      await requireModule(db, "online_exams");
      const gone = () => new ServiceError("not_found", "There is no picture here.");
      const [row] = await db
        .select({ a: examAttempt, ex: exam, snapshot: examQuestion.snapshot })
        .from(examAttempt)
        .innerJoin(exam, eq(exam.id, examAttempt.examId))
        .innerJoin(examQuestion, eq(examQuestion.examId, exam.id))
        .where(and(eq(examAttempt.id, input.attemptId), eq(examAttempt.studentId, input.studentId), eq(examQuestion.id, input.examQuestionId)));
      const at = now();
      if (!row || row.a.status !== "in_progress" || row.ex.status !== "published" || at >= attemptDeadline(row.a.startedAt, row.ex.timeLimitMinutes, row.ex.closesAt!)) throw gone();
      const { timezone } = await loadOrganization(db);
      const held = await db
        .select({ e: enrollment })
        .from(enrollment)
        .innerJoin(examCourse, and(eq(examCourse.courseId, enrollment.courseId), eq(examCourse.examId, row.ex.id)))
        .where(eq(enrollment.studentId, input.studentId));
      if (!held.some((h) => accessState(h.e, localDate(at, timezone)).allowed)) throw gone();
      const fileId = (row.snapshot as QuestionSnapshot).imageFileId;
      if (!fileId) throw gone();
      return fileId;
    },
  };
}
