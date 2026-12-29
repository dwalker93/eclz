import { branch, classSession, course, courseLecturer, enrollment, intake, lecturer, lecturerBranch, organization, scheduleSlot, student, subject, user } from "@workspace/db/schema";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { stillAttending } from "./access";
import { requireLecturerPermission } from "./authorization";
import { addDays, isCalendarDay, localDate } from "./dates";
import { ServiceError } from "./errors";
import { localTime, webLink, weekStart } from "./portal-school";
import type { Db, Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/**
 * What a teacher sees of their own teaching. Everything starts from `course_lecturer`: a course not assigned to this teacher does not exist here.
 * The caller has already decided that the person signed in is this lecturer.
 */
export function createPortalTeachingService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  async function load(tx: Tx, lecturerId: string) {
    const [org] = await tx.select({ timeZone: organization.timezone }).from(organization).limit(1);
    const at = now();
    const mine = await tx
      .select({ id: course.id, name: course.name, status: course.status, deliveryMode: course.deliveryMode, subjectName: subject.name, branchName: branch.name })
      .from(courseLecturer)
      .innerJoin(course, eq(course.id, courseLecturer.courseId))
      .innerJoin(subject, eq(subject.id, course.subjectId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .where(eq(courseLecturer.lecturerId, lecturerId))
      .orderBy(asc(course.name), asc(course.id));
    return { today: localDate(at, org!.timeZone), time: localTime(at, org!.timeZone), mine, ids: mine.map((c) => c.id) };
  }
  type Loaded = Awaited<ReturnType<typeof load>>;

  /** The enrolments of students still attending these courses, including those who start later. */
  async function attending(tx: Tx, courseIds: string[], today: string) {
    if (courseIds.length === 0) return [];
    const rows = await tx
      .select({ e: enrollment, studentNo: student.studentNo, fullName: student.fullName, intakeName: intake.name })
      .from(enrollment)
      .innerJoin(student, eq(student.id, enrollment.studentId))
      .leftJoin(intake, eq(intake.id, enrollment.intakeId))
      .where(inArray(enrollment.courseId, courseIds))
      .orderBy(asc(student.fullName), asc(student.id), asc(enrollment.id));
    return rows.filter((r) => stillAttending(r.e, today));
  }

  /** The dated classes of the teacher's courses from `from` up to (not including) `to`. */
  async function classes(tx: Tx, l: Loaded, from: string, to: string) {
    if (l.ids.length === 0) return [];
    const rows = await tx
      .select({ s: classSession, intakeName: intake.name, room: sql<string | null>`(SELECT room FROM schedule_slot sl WHERE sl.course_id = ${classSession.courseId} AND sl.weekday = EXTRACT(ISODOW FROM ${classSession.sessionDate}) AND sl.starts_at = ${classSession.startsAt} AND (sl.intake_id IS NULL OR sl.intake_id = ${classSession.intakeId}) ORDER BY sl.intake_id NULLS LAST LIMIT 1)` })
      .from(classSession)
      .leftJoin(intake, eq(intake.id, classSession.intakeId))
      .where(and(inArray(classSession.courseId, l.ids), gte(classSession.sessionDate, from), lt(classSession.sessionDate, to)))
      .orderBy(asc(classSession.sessionDate), asc(classSession.startsAt), asc(classSession.id));
    const names = new Map(l.mine.map((c) => [c.id, c.name]));
    return rows.map(({ s, room, intakeName }) => {
      const online = s.deliveryMode !== "physical";
      return {
        id: s.id,
        courseName: intakeName ? `${names.get(s.courseId)!} (${intakeName})` : names.get(s.courseId)!,
        date: s.sessionDate,
        startsAt: s.startsAt.slice(0, 5),
        endsAt: s.endsAt.slice(0, 5),
        room: s.deliveryMode === "online" ? null : room,
        topic: s.topic,
        deliveryMode: s.deliveryMode,
        cancelled: s.status === "cancelled",
        meetingUrl: online && s.status !== "cancelled" && s.sessionDate >= l.today ? webLink(s.meetingUrl) : null,
      };
    });
  }

  /** The weekly times of the courses still running. */
  async function slotsOf(tx: Tx, courseIds: string[]) {
    if (courseIds.length === 0) return [];
    const rows = await tx
      .select({ s: scheduleSlot, intakeName: intake.name })
      .from(scheduleSlot)
      .leftJoin(intake, eq(intake.id, scheduleSlot.intakeId))
      .where(and(inArray(scheduleSlot.courseId, courseIds), sql`${intake.status} IS DISTINCT FROM 'closed'`))
      .orderBy(asc(scheduleSlot.weekday), asc(scheduleSlot.startsAt), asc(scheduleSlot.id));
    return rows.map(({ s, intakeName }) => ({ id: s.id, courseId: s.courseId, intakeName, weekday: s.weekday, startsAt: s.startsAt.slice(0, 5), endsAt: s.endsAt.slice(0, 5), room: s.room }));
  }

  const summaries = async (tx: Tx, l: Loaded) => {
    const students = await attending(tx, l.ids, l.today);
    const slots = await slotsOf(tx, l.mine.filter((c) => c.status === "active").map((c) => c.id));
    return {
      students,
      courses: l.mine.map((c) => ({
        ...c,
        students: new Set(students.filter((r) => r.e.courseId === c.id).map((r) => r.e.studentId)).size,
        times: slots.filter((s) => s.courseId === c.id).map(({ courseId: _c, id: _i, ...s }) => s),
      })),
    };
  };

  return {
    async dashboard(lecturerId: string) {
      return db.transaction(async (tx) => {
        const l = await load(tx, lecturerId);
        const [who] = await tx.select({ fullName: lecturer.fullName }).from(lecturer).where(eq(lecturer.id, lecturerId));
        if (!who) throw new ServiceError("not_found", "Lecturer not found.");
        const coming = await classes(tx, l, l.today, addDays(l.today, 60));
        const students = await attending(tx, l.ids, l.today);
        return {
          fullName: who.fullName,
          today: l.today,
          classesToday: coming.filter((c) => c.date === l.today),
          nextClass: coming.find((c) => !c.cancelled && (c.date > l.today || `${c.endsAt}:00` > l.time)) ?? null,
          activeCourses: l.mine.filter((c) => c.status === "active").length,
          students: new Set(students.map((r) => r.e.studentId)).size,
        };
      }, SNAPSHOT);
    },

    async courses(lecturerId: string) {
      return db.transaction(async (tx) => {
        const l = await load(tx, lecturerId);
        return { courses: (await summaries(tx, l)).courses };
      }, SNAPSHOT);
    },

    /** Who is attending one of the teacher's courses: names and student numbers, nothing about contacts, families or fees. */
    async roster(input: { lecturerId: string; userId: string; courseId: string }) {
      return db.transaction(async (tx) => {
        await requireLecturerPermission(tx, input.userId, "students.read");
        const l = await load(tx, input.lecturerId);
        const mine = l.mine.find((c) => c.id === input.courseId);
        // The same answer for another teacher's course as for one that does not exist.
        if (!mine) throw new ServiceError("not_found", "Course not found.");
        const rows = await attending(tx, [mine.id], l.today);
        return {
          courseName: mine.name,
          students: rows.map((r) => ({
            enrollmentId: r.e.id,
            studentNo: r.studentNo,
            fullName: r.fullName,
            intakeName: r.intakeName,
            startsOn: r.e.accessStartsOn > l.today ? r.e.accessStartsOn : null,
          })),
        };
      }, SNAPSHOT);
    },

    /** One week, Monday to Sunday, holding the given day (today's week when none is given). */
    async timetable(lecturerId: string, o: { day?: string }) {
      if (o.day !== undefined && !isCalendarDay(o.day)) throw new ServiceError("invalid_input", "Dates must be real calendar days like 2027-03-31.");
      return db.transaction(async (tx) => {
        const l = await load(tx, lecturerId);
        const from = weekStart(o.day ?? l.today);
        const to = addDays(from, 7);
        const dated = await classes(tx, l, from, to);
        // A past week with nothing recorded had no classes; the weekly times are only a guide to what is still to come.
        const slots = dated.length === 0 && to > l.today ? await slotsOf(tx, l.mine.filter((c) => c.status === "active").map((c) => c.id)) : [];
        const names = new Map(l.mine.map((c) => [c.id, c.name]));
        const usual = slots.map((s) => ({
          id: s.id,
          courseName: s.intakeName ? `${names.get(s.courseId)!} (${s.intakeName})` : names.get(s.courseId)!,
          date: addDays(from, s.weekday - 1),
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          room: s.room,
        }));
        return { today: l.today, from, to: addDays(from, 6), previous: addDays(from, -7), next: to, classes: dated, usual };
      }, SNAPSHOT);
    },

    /** The teacher's own record. Read only: the office keeps it. */
    async profile(lecturerId: string) {
      return db.transaction(async (tx) => {
        const [who] = await tx
          .select({ fullName: lecturer.fullName, qualification: lecturer.qualification, bio: lecturer.bio, email: user.email, phone: user.phone })
          .from(lecturer)
          .leftJoin(user, eq(user.id, lecturer.userId))
          .where(eq(lecturer.id, lecturerId));
        if (!who) throw new ServiceError("not_found", "Lecturer not found.");
        const branches = await tx.select({ name: branch.name }).from(lecturerBranch).innerJoin(branch, eq(branch.id, lecturerBranch.branchId)).where(eq(lecturerBranch.lecturerId, lecturerId)).orderBy(asc(branch.name));
        const l = await load(tx, lecturerId);
        return { ...who, branches: branches.map((b) => b.name), courses: l.mine.filter((c) => c.status === "active").map((c) => c.name) };
      }, SNAPSHOT);
    },
  };
}
