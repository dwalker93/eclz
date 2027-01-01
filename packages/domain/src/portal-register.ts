import { attendance, classSession, course, courseLecturer, enrollment, intake, scheduleSlot } from "@workspace/db/schema";
import { and, asc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { createAttendanceService, type MarkEntry } from "./attendance";
import { requireLecturerPermission, type PermissionCode } from "./authorization";
import { addDays, addMonths, isCalendarDay } from "./dates";
import { ServiceError } from "./errors";
import { todayFor } from "./lookups";
import type { Db, Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/** The person signed in: their lecturer record, and the account that record belongs to. */
export type Teacher = { lecturerId: string; userId: string };

/** How far back a teacher may date a new class. */
export const TEACHER_BACKDATE_DAYS = 7;

/**
 * A teacher's own classes: adding and cancelling dated classes and taking their attendance. The rules of a register are the office's
 * (`createAttendanceService`); this adds only that the course must be assigned to the teacher.
 */
export function createPortalRegisterService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const register = createAttendanceService(db, opts);

  /** Refuses a course that is not this teacher's as if it did not exist, then checks the lecturer role still holds the permission. */
  async function ownCourse(q: Db | Tx, t: Teacher, courseId: string, permission: PermissionCode) {
    await requireLecturerPermission(q, t.userId, permission);
    const [mine] = await q.select({ id: courseLecturer.courseId }).from(courseLecturer).where(and(eq(courseLecturer.lecturerId, t.lecturerId), eq(courseLecturer.courseId, courseId)));
    if (!mine) throw new ServiceError("not_found", "Course not found.");
  }

  async function ownSession(t: Teacher, sessionId: string, permission: PermissionCode) {
    await requireLecturerPermission(db, t.userId, permission);
    const [s] = await db
      .select({ courseId: classSession.courseId, courseName: course.name, intakeName: intake.name })
      .from(classSession)
      .innerJoin(course, eq(course.id, classSession.courseId))
      .innerJoin(courseLecturer, and(eq(courseLecturer.courseId, course.id), eq(courseLecturer.lecturerId, t.lecturerId)))
      .leftJoin(intake, eq(intake.id, classSession.intakeId))
      .where(eq(classSession.id, sessionId));
    if (!s) throw new ServiceError("not_found", "Class not found.");
    return s;
  }

  return {
    /** The teacher's dated classes of one month (YYYY-MM, this month when none is given), and what a new class can be added to. */
    async classes(t: Teacher, o: { month?: string; courseId?: string }) {
      if (o.month !== undefined && !isCalendarDay(`${o.month}-01`)) throw new ServiceError("invalid_input", "A month is written like 2027-03.");
      return db.transaction(async (tx) => {
        await requireLecturerPermission(tx, t.userId, "attendance.read");
        const today = await todayFor(tx, now());
        const month = o.month ?? today.slice(0, 7);
        const from = `${month}-01`;
        const to = addMonths(from, 1);
        const mine = await tx
          .select({ id: course.id, name: course.name, status: course.status, deliveryMode: course.deliveryMode, attendanceEnabled: course.attendanceEnabled })
          .from(courseLecturer)
          .innerJoin(course, eq(course.id, courseLecturer.courseId))
          .where(eq(courseLecturer.lecturerId, t.lecturerId))
          .orderBy(asc(course.name), asc(course.id));
        const ids = mine.map((c) => c.id);
        const none = ids.length === 0;
        const intakes = none ? [] : await tx.select({ id: intake.id, courseId: intake.courseId, name: intake.name }).from(intake).where(and(inArray(intake.courseId, ids), ne(intake.status, "closed"))).orderBy(asc(intake.startsOn), asc(intake.id));
        const slots = none ? [] : await tx.select().from(scheduleSlot).where(inArray(scheduleSlot.courseId, ids)).orderBy(asc(scheduleSlot.weekday), asc(scheduleSlot.startsAt), asc(scheduleSlot.id));

        const wanted = o.courseId ? ids.filter((i) => i === o.courseId) : ids;
        const sessions = wanted.length
          ? await tx
              .select({ s: classSession, intakeName: intake.name })
              .from(classSession)
              .leftJoin(intake, eq(intake.id, classSession.intakeId))
              .where(and(inArray(classSession.courseId, wanted), gte(classSession.sessionDate, from), lt(classSession.sessionDate, to)))
              .orderBy(sql`${classSession.sessionDate} DESC`, asc(classSession.startsAt), asc(classSession.id))
          : [];
        const enrolled = sessions.length ? await tx.select().from(enrollment).where(and(inArray(enrollment.courseId, wanted), eq(enrollment.status, "active"))) : [];
        const marks = sessions.length ? await tx.select({ sessionId: attendance.sessionId, studentId: attendance.studentId, status: attendance.status }).from(attendance).where(inArray(attendance.sessionId, sessions.map((r) => r.s.id))) : [];

        return {
          today,
          month,
          previous: addMonths(from, -1).slice(0, 7),
          next: to.slice(0, 7),
          courses: mine.map((c) => ({
            id: c.id,
            name: c.name,
            deliveryMode: c.deliveryMode,
            canAdd: c.attendanceEnabled && (c.status === "draft" || c.status === "active"),
            intakes: intakes.filter((i) => i.courseId === c.id).map((i) => ({ id: i.id, name: i.name })),
            times: slots.filter((s) => s.courseId === c.id).map((s) => ({ intakeId: s.intakeId, weekday: s.weekday, startsAt: s.startsAt.slice(0, 5), endsAt: s.endsAt.slice(0, 5) })),
          })),
          classes: sessions.map(({ s, intakeName }) => {
            // The same students as the register (`getRoster`): active, inside their access window that day, in the class's intake.
            const roster = new Set(
              enrolled
                .filter((e) => e.courseId === s.courseId && e.accessStartsOn <= s.sessionDate && (!e.accessEndsOn || e.accessEndsOn > s.sessionDate) && (!s.intakeId || e.intakeId === s.intakeId))
                .map((e) => e.studentId),
            );
            const mineMarks = marks.filter((m) => m.sessionId === s.id);
            return {
              id: s.id,
              courseName: mine.find((c) => c.id === s.courseId)!.name,
              intakeName,
              date: s.sessionDate,
              startsAt: s.startsAt.slice(0, 5),
              endsAt: s.endsAt.slice(0, 5),
              topic: s.topic,
              deliveryMode: s.deliveryMode,
              cancelled: s.status === "cancelled",
              students: roster.size,
              unmarked: [...roster].filter((id) => !mineMarks.some((m) => m.studentId === id)).length,
              attended: mineMarks.filter((m) => roster.has(m.studentId) && (m.status === "present" || m.status === "late")).length,
              // A class with any mark cannot be cancelled.
              hasMarks: mineMarks.length > 0,
            };
          }),
        };
      }, SNAPSHOT);
    },

    async addClass(
      t: Teacher,
      input: { courseId: string; sessionDate: string; startsAt: string; endsAt: string; intakeId?: string | null; topic?: string; deliveryMode?: "physical" | "online" | "hybrid"; meetingUrl?: string },
    ) {
      await ownCourse(db, t, input.courseId, "attendance.mark");
      const [c] = await db.select({ status: course.status }).from(course).where(eq(course.id, input.courseId));
      if (c!.status !== "draft" && c!.status !== "active") throw new ServiceError("session_invalid", "This course is closed.");
      // A teacher may enter a class they forgot, but not fill in history. The office has no such limit.
      const earliest = addDays(await todayFor(db, now()), -TEACHER_BACKDATE_DAYS);
      if (isCalendarDay(input.sessionDate) && input.sessionDate < earliest) {
        throw new ServiceError("session_invalid", `You can add a class up to ${TEACHER_BACKDATE_DAYS} days back. Ask the office to add an older one.`);
      }
      const url = input.meetingUrl?.trim();
      if (url && !/^https?:\/\/\S+$/i.test(url)) throw new ServiceError("invalid_input", "The online link must start with http:// or https://.");
      const { meetingUrl: _, ...rest } = input;
      const s = await register.createSession({ ...rest, topic: input.topic?.trim() || undefined, ...(url ? { meeting: { provider: "other" as const, url } } : {}) });
      return { id: s.id };
    },

    async cancelClass(t: Teacher, sessionId: string) {
      await ownSession(t, sessionId, "attendance.mark");
      await register.cancelSession({ sessionId });
      return { id: sessionId };
    },

    /** The register of one class: names, numbers and marks. Nothing about fees or families. */
    async register(t: Teacher, sessionId: string) {
      const own = await ownSession(t, sessionId, "attendance.read");
      const { session, students } = await register.getRoster({ sessionId });
      return {
        id: session.id,
        courseName: own.courseName,
        intakeName: own.intakeName,
        date: session.sessionDate,
        startsAt: session.startsAt.slice(0, 5),
        endsAt: session.endsAt.slice(0, 5),
        deliveryMode: session.deliveryMode,
        cancelled: session.status === "cancelled",
        future: session.sessionDate > (await todayFor(db, now())),
        students: students.map((s) => ({
          studentId: s.studentId,
          studentNo: s.studentNo,
          name: s.name,
          status: s.status,
          attendedVia: s.attendedVia,
          usualMode: s.usualMode,
          note: s.note,
        })),
      };
    },

    async mark(t: Teacher, sessionId: string, entries: MarkEntry[]) {
      await ownSession(t, sessionId, "attendance.mark");
      return register.mark({ sessionId, entries, actor: t.userId });
    },

    async markRemainingAbsent(t: Teacher, sessionId: string) {
      await ownSession(t, sessionId, "attendance.mark");
      return register.markRemainingAbsent({ sessionId, actor: t.userId });
    },
  };
}
