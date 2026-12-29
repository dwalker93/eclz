import { attendance, branch, classSession, course, courseLecturer, enrollment, gradeLevel, intake, lecturer, organization, scheduleSlot, student, studentBranch, subject } from "@workspace/db/schema";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { accessState, stillAttending } from "./access";
import { attendanceRate } from "./attendance";
import { addDays, addMonths, isCalendarDay, localDate, parseDay } from "./dates";
import { ServiceError } from "./errors";
import { gradeOn } from "./lookups";
import { createPortalBillingService } from "./portal-billing";
import type { Db, Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/** Monday of the week a day is in. */
export function weekStart(day: string): string {
  const { y, m, d } = parseDay(day);
  return addDays(day, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7));
}

/** The time of day in a time zone, as HH:MM:SS. */
export const localTime = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at);

/** A link is offered only when it is an ordinary web address. */
export const webLink = (url: string | null) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);

/**
 * What a student, or their guardian, sees of the student's classes. The caller has already decided that this person may see this student.
 */
export function createPortalSchoolService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const billing = createPortalBillingService(db, opts);

  async function load(tx: Tx, studentId: string) {
    const [who] = await tx.select({ id: student.id, fullName: student.fullName, studentNo: student.studentNo }).from(student).where(eq(student.id, studentId));
    if (!who) throw new ServiceError("not_found", "Student not found.");
    const [org] = await tx.select({ timeZone: organization.timezone }).from(organization).limit(1);
    const at = now();
    const mine = await tx
      .select({ e: enrollment, courseName: course.name, courseStatus: course.status, kind: course.kind, learningMode: course.learningMode, deliveryMode: course.deliveryMode, subjectName: subject.name, branchName: branch.name, intakeName: intake.name })
      .from(enrollment)
      .innerJoin(course, eq(course.id, enrollment.courseId))
      .innerJoin(subject, eq(subject.id, course.subjectId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .leftJoin(intake, eq(intake.id, enrollment.intakeId))
      .where(eq(enrollment.studentId, studentId))
      .orderBy(asc(course.name), desc(enrollment.enrolledOn), asc(enrollment.id));
    return { who, timeZone: org!.timeZone, today: localDate(at, org!.timeZone), time: localTime(at, org!.timeZone), mine };
  }
  type Loaded = Awaited<ReturnType<typeof load>>;
  type Mine = Loaded["mine"][number];

  /** Still being attended (see `stillAttending`). */
  const isCurrent = (m: Mine, today: string) => stillAttending(m.e, today);

  /**
   * Whether an enrolment puts the student in a class on a day. The day must be inside the access window and the class in the student's intake.
   * An enrolment that has ended (dropped or completed) keeps only the past classes before the day its access ended.
   * A fee restriction does not take a class off the timetable; it only withholds the online link.
   */
  const inClass = (m: Mine, c: { courseId: string; intakeId: string | null; date: string }, today: string) =>
    m.e.courseId === c.courseId &&
    (!c.intakeId || c.intakeId === m.e.intakeId) &&
    m.e.accessStartsOn <= c.date &&
    (!m.e.accessEndsOn || c.date < m.e.accessEndsOn) &&
    (isCurrent(m, today) || (c.date < today && m.e.accessEndsOn !== null));

  /** The dated classes from `from` up to (not including) `to`, or without an end. */
  async function classes(tx: Tx, l: Loaded, from: string, to: string | null, links: boolean) {
    const courseIds = [...new Set(l.mine.map((m) => m.e.courseId))];
    if (courseIds.length === 0) return [];
    const rows = await tx
      .select({ s: classSession, room: sql<string | null>`(SELECT room FROM schedule_slot sl WHERE sl.course_id = ${classSession.courseId} AND sl.weekday = EXTRACT(ISODOW FROM ${classSession.sessionDate}) AND sl.starts_at = ${classSession.startsAt} AND (sl.intake_id IS NULL OR sl.intake_id = ${classSession.intakeId}) ORDER BY sl.intake_id NULLS LAST LIMIT 1)` })
      .from(classSession)
      .where(and(inArray(classSession.courseId, courseIds), gte(classSession.sessionDate, from), to ? lt(classSession.sessionDate, to) : undefined))
      .orderBy(asc(classSession.sessionDate), asc(classSession.startsAt), asc(classSession.id));
    return rows.flatMap(({ s, room }) => {
      const through = l.mine.filter((m) => inClass(m, { courseId: s.courseId, intakeId: s.intakeId, date: s.sessionDate }, l.today));
      const first = through[0];
      if (!first) return [];
      const online = s.deliveryMode !== "physical";
      const open = through.some((m) => accessState(m.e, l.today).allowed);
      return [
        {
          id: s.id,
          courseName: first.courseName,
          date: s.sessionDate,
          startsAt: s.startsAt.slice(0, 5),
          endsAt: s.endsAt.slice(0, 5),
          room: online && s.deliveryMode === "online" ? null : room,
          topic: s.topic,
          deliveryMode: s.deliveryMode,
          cancelled: s.status === "cancelled",
          meetingUrl: links && online && open && s.status !== "cancelled" && s.sessionDate >= l.today ? webLink(s.meetingUrl) : null,
        },
      ];
    });
  }

  /** The weekly times of the courses still being attended, for a week that has no dated classes yet. */
  async function weekly(tx: Tx, l: Loaded, from: string, to: string) {
    const live = l.mine.filter((m) => isCurrent(m, l.today) && m.courseStatus === "active" && m.e.accessStartsOn < to && (!m.e.accessEndsOn || m.e.accessEndsOn > from));
    if (live.length === 0) return [];
    const slots = await tx
      .select()
      .from(scheduleSlot)
      .where(inArray(scheduleSlot.courseId, live.map((m) => m.e.courseId)))
      .orderBy(asc(scheduleSlot.weekday), asc(scheduleSlot.startsAt), asc(scheduleSlot.id));
    return slots.flatMap((s) => {
      // The week can reach past either end of the access window: each time is checked on its own day, as a dated class is.
      const date = addDays(from, s.weekday - 1);
      const m = live.find((x) => x.e.courseId === s.courseId && (!s.intakeId || s.intakeId === x.e.intakeId) && x.e.accessStartsOn <= date && (!x.e.accessEndsOn || date < x.e.accessEndsOn));
      return m ? [{ id: s.id, courseId: s.courseId, courseName: m.courseName, weekday: s.weekday, startsAt: s.startsAt.slice(0, 5), endsAt: s.endsAt.slice(0, 5), room: s.room, intakeId: s.intakeId }] : [];
    });
  }

  /** Every mark the student has, in classes that went ahead, newest first. */
  async function marks(tx: Tx, studentId: string) {
    return tx
      .select({ sessionId: classSession.id, courseId: course.id, courseName: course.name, date: classSession.sessionDate, startsAt: classSession.startsAt, topic: classSession.topic, status: attendance.status })
      .from(attendance)
      .innerJoin(classSession, eq(classSession.id, attendance.sessionId))
      .innerJoin(course, eq(course.id, classSession.courseId))
      .where(and(eq(attendance.studentId, studentId), sql`${classSession.status} <> 'cancelled'`))
      .orderBy(desc(classSession.sessionDate), desc(classSession.startsAt), desc(classSession.id));
  }
  const tally = (rows: { status: string }[]) => {
    const counts = { present: 0, late: 0, absent: 0, excused: 0 };
    for (const r of rows) counts[r.status as keyof typeof counts]++;
    return { ...counts, sessions: rows.length, rate: attendanceRate(counts) };
  };

  return {
    async home(studentId: string, o: { links: boolean }) {
      const { outstanding } = await billing.billing(studentId);
      return db.transaction(async (tx) => {
        const l = await load(tx, studentId);
        const coming = await classes(tx, l, l.today, addDays(l.today, 60), o.links);
        const gradeId = await gradeOn(tx, studentId, l.today);
        const [grade] = gradeId ? await tx.select({ name: gradeLevel.name }).from(gradeLevel).where(eq(gradeLevel.id, gradeId)) : [];
        const branches = await tx.select({ name: branch.name }).from(studentBranch).innerJoin(branch, eq(branch.id, studentBranch.branchId)).where(eq(studentBranch.studentId, studentId)).orderBy(asc(branch.name));
        return {
          student: { ...l.who, grade: grade?.name ?? null, branches: branches.map((b) => b.name) },
          today: l.today,
          nextClass: coming.find((c) => !c.cancelled && (c.date > l.today || `${c.endsAt}:00` > l.time)) ?? null,
          attendance: tally(await marks(tx, studentId)),
          activeCourses: new Set(l.mine.filter((m) => isCurrent(m, l.today)).map((m) => m.e.courseId)).size,
          outstanding,
        };
      }, SNAPSHOT);
    },

    async courses(studentId: string) {
      return db.transaction(async (tx) => {
        const l = await load(tx, studentId);
        const ids = [...new Set(l.mine.map((m) => m.e.courseId))];
        const teachers = ids.length
          ? await tx.select({ courseId: courseLecturer.courseId, name: lecturer.fullName }).from(courseLecturer).innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId)).where(inArray(courseLecturer.courseId, ids)).orderBy(desc(courseLecturer.isPrimary), asc(lecturer.fullName))
          : [];
        const slots = ids.length ? await tx.select().from(scheduleSlot).where(inArray(scheduleSlot.courseId, ids)).orderBy(asc(scheduleSlot.weekday), asc(scheduleSlot.startsAt), asc(scheduleSlot.id)) : [];
        return {
          student: l.who,
          courses: l.mine.map((m) => {
            const current = isCurrent(m, l.today);
            const access = accessState(m.e, l.today);
            return {
              enrollmentId: m.e.id,
              courseName: m.courseName,
              subjectName: m.subjectName,
              branchName: m.branchName,
              intakeName: m.intakeName,
              deliveryMode: m.deliveryMode,
              status: m.e.status,
              current,
              // Only worth saying for a course still being attended.
              blocked: current && !access.allowed ? access.reason : null,
              enrolledOn: m.e.enrolledOn,
              startsOn: m.e.accessStartsOn,
              teachers: teachers.filter((t) => t.courseId === m.e.courseId).map((t) => t.name),
              times: current
                ? slots.filter((s) => s.courseId === m.e.courseId && (!s.intakeId || s.intakeId === m.e.intakeId)).map((s) => ({ weekday: s.weekday, startsAt: s.startsAt.slice(0, 5), endsAt: s.endsAt.slice(0, 5), room: s.room }))
                : [],
            };
          }),
        };
      }, SNAPSHOT);
    },

    /** One week, Monday to Sunday, holding the given day (today's week when none is given). */
    async timetable(studentId: string, o: { day?: string; links: boolean }) {
      if (o.day !== undefined && !isCalendarDay(o.day)) throw new ServiceError("invalid_input", "Dates must be real calendar days like 2027-03-31.");
      return db.transaction(async (tx) => {
        const l = await load(tx, studentId);
        const from = weekStart(o.day ?? l.today);
        const to = addDays(from, 7);
        const dated = await classes(tx, l, from, to, o.links);
        // A past week with nothing recorded had no classes; the weekly times are only a guide to what is still to come.
        const usual = dated.length === 0 && to > l.today ? (await weekly(tx, l, from, to)).map(({ courseId: _c, intakeId: _i, ...s }) => ({ ...s, date: addDays(from, s.weekday - 1) })) : [];
        return { student: l.who, today: l.today, from, to: addDays(from, 6), previous: addDays(from, -7), next: to, classes: dated, usual };
      }, SNAPSHOT);
    },

    /** The student's own attendance, by course and month (YYYY-MM). The totals are of exactly the classes listed. */
    async attendanceLog(studentId: string, o: { courseId?: string; month?: string }) {
      if (o.month !== undefined && !isCalendarDay(`${o.month}-01`)) throw new ServiceError("invalid_input", "A month is written like 2027-03.");
      return db.transaction(async (tx) => {
        const l = await load(tx, studentId);
        const all = await marks(tx, studentId);
        const until = o.month ? addMonths(`${o.month}-01`, 1) : null;
        const shown = all.filter((r) => (!o.courseId || r.courseId === o.courseId) && (!o.month || (r.date >= `${o.month}-01` && r.date < until!)));
        return {
          student: l.who,
          summary: tally(shown),
          classes: shown.map(({ courseId: _, ...r }) => ({ ...r, startsAt: r.startsAt.slice(0, 5) })),
          courses: [...new Map(all.map((r) => [r.courseId, r.courseName]))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
          months: [...new Set(all.map((r) => r.date.slice(0, 7)))],
        };
      }, SNAPSHOT);
    },
  };
}
