import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  branch,
  classSession,
  course,
  courseGradeLevel,
  courseLecturer,
  gradeLevel,
  intake,
  lecturer,
  scheduleSlot,
  subject,
} from "@workspace/db/schema";
import { writeAudit } from "./audit";
import { canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { todayFor } from "./lookups";
import type { Db, Tx } from "./types";

const ROOM_MAX = 60;
const SESSIONS_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export type ScheduleSlotRecord = {
  id: string;
  weekday: number;
  /** "HH:MM" */
  startsAt: string;
  endsAt: string;
  room: string | null;
  intake: { id: string; name: string } | null;
  branch: { id: string; name: string };
  course: {
    id: string;
    name: string;
    kind: string;
    status: string;
    deliveryMode: string;
    subjectName: string;
    grades: { id: string; name: string }[];
    lecturers: { id: string; fullName: string }[];
  };
};

export type ScheduleSessionRecord = {
  id: string;
  courseId: string;
  courseName: string;
  branchName: string;
  sessionDate: string;
  startsAt: string;
  endsAt: string;
  topic: string | null;
  deliveryMode: string;
  status: string;
  meetingProvider: string | null;
};

function idOf(raw: unknown, what: string): string {
  const v = canonicalUuid(String(raw ?? ""));
  if (!UUID.test(v)) throw new ServiceError("invalid_input", `Choose ${what}.`);
  return v;
}

function minutesOf(raw: unknown): number | undefined {
  const m = typeof raw === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

/** A stored time ("09:00:00") as "09:00". */
const hhmm = (t: string) => t.slice(0, 5);

function weekdayOf(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 7) throw new ServiceError("invalid_input", "Choose a weekday.");
  return raw;
}

function timesOf(startsAt: unknown, endsAt: unknown) {
  const from = minutesOf(startsAt);
  const to = minutesOf(endsAt);
  if (from === undefined || to === undefined) throw new ServiceError("invalid_input", "Times are written HH:MM.");
  if (to <= from) throw new ServiceError("invalid_input", "A slot must end after it starts.");
  return { startsAt: startsAt as string, endsAt: endsAt as string, from, to };
}

function roomOf(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ServiceError("invalid_input", "The room is text.");
  const room = raw.trim().replace(/\s+/g, " ");
  if (room.length > ROOM_MAX) throw new ServiceError("invalid_input", `A room name is at most ${ROOM_MAX} characters.`);
  return room || null;
}

const overlaps = (aFrom: number, aTo: number, bFrom: number, bTo: number) => aFrom < bTo && bFrom < aTo;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const span = (a: string, b: string) => `${hhmm(a)}-${hhmm(b)}`;

/**
 * The weekly timetable: the recurring `schedule_slot` rows of scheduled classes and programs. Dated sessions belong to attendance; this service only
 * reads them (upcoming and past) and never creates, cancels or marks one. Deleting a slot leaves every dated session as it is.
 *
 * Reading: any staff member, limited to the courses of the branches of their own assignments unless one covers all branches (the lecturer role grants
 * nothing, A5). Changing needs `courses.manage` in the course's branch. Every change takes the course row lock first (the one enrolment and
 * `createSession` take), then the slot row.
 *
 * - Only a draft or active, scheduled course can get or change a slot (self-paced and archived ones are refused). A class has no intake (C2); a program's
 *   slot may name an intake of that program or none. A course may have several slots; two slots of one course never overlap.
 * - Clashes are refused with `slot_clash` (overlap means one starts before the other ends; touching times are fine, weekdays must match):
 *   the same room (compared ignoring case and spacing) in the same branch for another course, and a teacher of the course who teaches another course
 *   (any branch). Archived courses are ignored. A blank room never clashes. The checks run under the course lock only, so two requests for different
 *   courses can still race (a database constraint would close that; not added).
 * - Audit rows (J3), same transaction: `schedule_slot.create`, `schedule_slot.update`, `schedule_slot.delete`.
 */
export function createScheduleSlotService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  async function visibleIds(q: Db | Tx, actor: string): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see the timetable.");
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer");
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  async function records(q: Db | Tx, scope: "all" | string[], only?: string): Promise<ScheduleSlotRecord[]> {
    if (scope !== "all" && scope.length === 0) return [];
    const rows = await q
      .select({
        id: scheduleSlot.id,
        weekday: scheduleSlot.weekday,
        startsAt: scheduleSlot.startsAt,
        endsAt: scheduleSlot.endsAt,
        room: scheduleSlot.room,
        intakeId: intake.id,
        intakeName: intake.name,
        branchId: branch.id,
        branchName: branch.name,
        courseId: course.id,
        courseName: course.name,
        kind: course.kind,
        status: course.status,
        deliveryMode: course.deliveryMode,
        subjectName: subject.name,
      })
      .from(scheduleSlot)
      .innerJoin(course, eq(course.id, scheduleSlot.courseId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .innerJoin(subject, eq(subject.id, course.subjectId))
      .leftJoin(intake, eq(intake.id, scheduleSlot.intakeId))
      .where(and(only ? eq(scheduleSlot.id, only) : undefined, scope === "all" ? undefined : inArray(course.branchId, scope)))
      .orderBy(asc(scheduleSlot.weekday), asc(scheduleSlot.startsAt), asc(course.name), asc(scheduleSlot.id));
    if (rows.length === 0) return [];
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    const grades = await q
      .select({ courseId: courseGradeLevel.courseId, id: gradeLevel.id, name: gradeLevel.name })
      .from(courseGradeLevel)
      .innerJoin(gradeLevel, eq(gradeLevel.id, courseGradeLevel.gradeLevelId))
      .where(inArray(courseGradeLevel.courseId, courseIds))
      .orderBy(asc(gradeLevel.ordinal), asc(gradeLevel.id));
    const teachers = await q
      .select({ courseId: courseLecturer.courseId, id: lecturer.id, fullName: lecturer.fullName })
      .from(courseLecturer)
      .innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId))
      .where(inArray(courseLecturer.courseId, courseIds))
      .orderBy(sql`${courseLecturer.isPrimary} DESC`, asc(lecturer.fullName), asc(lecturer.id));
    return rows.map((r) => ({
      id: r.id,
      weekday: r.weekday,
      startsAt: hhmm(r.startsAt),
      endsAt: hhmm(r.endsAt),
      room: r.room,
      intake: r.intakeId ? { id: r.intakeId, name: r.intakeName! } : null,
      branch: { id: r.branchId, name: r.branchName },
      course: {
        id: r.courseId,
        name: r.courseName,
        kind: r.kind,
        status: r.status,
        deliveryMode: r.deliveryMode,
        subjectName: r.subjectName,
        grades: grades.filter((g) => g.courseId === r.courseId).map(({ id, name }) => ({ id, name })),
        lecturers: teachers.filter((t) => t.courseId === r.courseId).map(({ id, fullName }) => ({ id, fullName })),
      },
    }));
  }

  /** Refuses a slot that overlaps another slot of the course, takes a room another course holds, or double-books a teacher. */
  async function checkClashes(
    tx: Tx,
    c: typeof course.$inferSelect,
    cand: { weekday: number; from: number; to: number; room: string | null },
    selfId: string | null,
  ) {
    const notSelf = selfId ? ne(scheduleSlot.id, selfId) : undefined;
    const mine = await tx
      .select({ startsAt: scheduleSlot.startsAt, endsAt: scheduleSlot.endsAt })
      .from(scheduleSlot)
      .where(and(eq(scheduleSlot.courseId, c.id), eq(scheduleSlot.weekday, cand.weekday), notSelf));
    const own = mine.find((o) => overlaps(cand.from, cand.to, mins(o.startsAt), mins(o.endsAt)));
    if (own) throw new ServiceError("slot_clash", `This class already meets on ${WEEKDAYS[cand.weekday - 1]} ${span(own.startsAt, own.endsAt)}.`);

    if (cand.room) {
      const held = await tx
        .select({ startsAt: scheduleSlot.startsAt, endsAt: scheduleSlot.endsAt, courseName: course.name })
        .from(scheduleSlot)
        .innerJoin(course, eq(course.id, scheduleSlot.courseId))
        .where(
          and(
            eq(course.branchId, c.branchId),
            ne(course.id, c.id),
            ne(course.status, "archived"),
            eq(scheduleSlot.weekday, cand.weekday),
            sql`lower(trim(${scheduleSlot.room})) = ${cand.room.toLowerCase()}`,
            notSelf,
          ),
        );
      const hit = held.find((o) => overlaps(cand.from, cand.to, mins(o.startsAt), mins(o.endsAt)));
      if (hit) throw new ServiceError("slot_clash", `The room "${cand.room}" is taken by "${hit.courseName}" on ${WEEKDAYS[cand.weekday - 1]} ${span(hit.startsAt, hit.endsAt)}.`);
    }

    const teachers = await tx.select({ id: courseLecturer.lecturerId, fullName: lecturer.fullName }).from(courseLecturer).innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId)).where(eq(courseLecturer.courseId, c.id));
    if (teachers.length > 0) {
      const busy = await tx
        .select({ lecturerId: courseLecturer.lecturerId, startsAt: scheduleSlot.startsAt, endsAt: scheduleSlot.endsAt, courseName: course.name })
        .from(scheduleSlot)
        .innerJoin(course, eq(course.id, scheduleSlot.courseId))
        .innerJoin(courseLecturer, eq(courseLecturer.courseId, course.id))
        .where(
          and(
            inArray(courseLecturer.lecturerId, teachers.map((t) => t.id)),
            ne(course.id, c.id),
            ne(course.status, "archived"),
            eq(scheduleSlot.weekday, cand.weekday),
            notSelf,
          ),
        );
      const hit = busy.find((o) => overlaps(cand.from, cand.to, mins(o.startsAt), mins(o.endsAt)));
      if (hit) {
        const who = teachers.find((t) => t.id === hit.lecturerId)!.fullName;
        throw new ServiceError("slot_clash", `${who} already teaches "${hit.courseName}" on ${WEEKDAYS[cand.weekday - 1]} ${span(hit.startsAt, hit.endsAt)}.`);
      }
    }
  }

  async function checkIntake(tx: Tx, c: typeof course.$inferSelect, intakeId: string | null) {
    if (!intakeId) return;
    if (c.kind !== "program") throw new ServiceError("invalid_input", "A class has no intakes.");
    const [it] = await tx.select({ id: intake.id }).from(intake).where(and(eq(intake.id, intakeId), eq(intake.courseId, c.id)));
    if (!it) throw new ServiceError("invalid_input", "That intake does not belong to this course.");
  }

  function checkCourseOpen(c: typeof course.$inferSelect) {
    if (c.learningMode !== "scheduled") throw new ServiceError("invalid_input", "A self-paced course has no weekly schedule.");
    if (c.status !== "draft" && c.status !== "active") throw new ServiceError("invalid_input", "Only a draft or active course can have its schedule changed.");
  }

  async function lockSlot(tx: Tx, actor: string, slotId: string) {
    const [peek] = await tx.select({ courseId: scheduleSlot.courseId }).from(scheduleSlot).where(eq(scheduleSlot.id, slotId));
    if (!peek) throw new ServiceError("not_found", "Slot not found.");
    const [c] = await tx.select().from(course).where(eq(course.id, peek.courseId)).for("update");
    const [s] = await tx.select().from(scheduleSlot).where(eq(scheduleSlot.id, slotId)).for("update");
    if (!c || !s) throw new ServiceError("not_found", "Slot not found.");
    await requirePermission(tx, actor, "courses.manage", { branchId: c.branchId });
    return { c, s };
  }

  const snapshot = (s: { weekday: number; startsAt: string; endsAt: string; room: string | null; intakeId: string | null }) => ({
    weekday: s.weekday,
    startsAt: hhmm(s.startsAt),
    endsAt: hhmm(s.endsAt),
    room: s.room,
    intakeId: s.intakeId,
  });

  return {
    async list(input: { actor: string }): Promise<ScheduleSlotRecord[]> {
      return records(db, await visibleIds(db, input.actor));
    },

    /** Dated sessions of the visible courses, read only. Upcoming runs from today (soonest first), past is everything before today (latest first). */
    async sessions(input: { actor: string; scope: "upcoming" | "past" }): Promise<ScheduleSessionRecord[]> {
      if (input.scope !== "upcoming" && input.scope !== "past") throw new ServiceError("invalid_input", "Choose upcoming or past.");
      const scope = await visibleIds(db, input.actor);
      if (scope !== "all" && scope.length === 0) return [];
      const today = await todayFor(db, now());
      const upcoming = input.scope === "upcoming";
      const rows = await db
        .select({
          id: classSession.id,
          courseId: course.id,
          courseName: course.name,
          branchName: branch.name,
          sessionDate: classSession.sessionDate,
          startsAt: classSession.startsAt,
          endsAt: classSession.endsAt,
          topic: classSession.topic,
          deliveryMode: classSession.deliveryMode,
          status: classSession.status,
          meetingProvider: classSession.meetingProvider,
        })
        .from(classSession)
        .innerJoin(course, eq(course.id, classSession.courseId))
        .innerJoin(branch, eq(branch.id, course.branchId))
        .where(and(upcoming ? sql`${classSession.sessionDate} >= ${today}` : sql`${classSession.sessionDate} < ${today}`, scope === "all" ? undefined : inArray(course.branchId, scope)))
        .orderBy(
          ...(upcoming
            ? [asc(classSession.sessionDate), asc(classSession.startsAt), asc(classSession.id)]
            : [desc(classSession.sessionDate), desc(classSession.startsAt), asc(classSession.id)]),
        )
        .limit(SESSIONS_MAX);
      return rows.map((r) => ({ ...r, startsAt: hhmm(r.startsAt), endsAt: hhmm(r.endsAt) }));
    },

    async create(input: { actor: string; courseId: string; intakeId?: string | null; weekday: number; startsAt: string; endsAt: string; room?: string | null }): Promise<ScheduleSlotRecord> {
      const courseId = idOf(input.courseId, "a class");
      const intakeId = input.intakeId ? idOf(input.intakeId, "an intake") : null;
      const weekday = weekdayOf(input.weekday);
      const t = timesOf(input.startsAt, input.endsAt);
      const room = roomOf(input.room);
      return db.transaction(async (tx) => {
        const [c] = await tx.select().from(course).where(eq(course.id, courseId)).for("update");
        if (!c) throw new ServiceError("invalid_input", "Choose a class.");
        await requirePermission(tx, input.actor, "courses.manage", { branchId: c.branchId });
        checkCourseOpen(c);
        await checkIntake(tx, c, intakeId);
        await checkClashes(tx, c, { weekday, from: t.from, to: t.to, room }, null);
        const [row] = await tx.insert(scheduleSlot).values({ courseId, intakeId, weekday, startsAt: t.startsAt, endsAt: t.endsAt, room }).returning();
        await writeAudit(tx, { actor: input.actor, action: "schedule_slot.create", entityType: "schedule_slot", entityId: row!.id, after: { courseId, ...snapshot(row!) } });
        return (await records(tx, "all", row!.id))[0]!;
      });
    },

    /** Changes the weekday, times, room or intake of a slot. The course of a slot never changes. */
    async update(input: { actor: string; slotId: string; intakeId?: string | null; weekday?: number; startsAt?: string; endsAt?: string; room?: string | null }): Promise<ScheduleSlotRecord> {
      const slotId = idOf(input.slotId, "a slot");
      const intakeIn = input.intakeId === undefined ? undefined : input.intakeId === null ? null : idOf(input.intakeId, "an intake");
      const weekdayIn = input.weekday === undefined ? undefined : weekdayOf(input.weekday);
      const roomIn = input.room === undefined ? undefined : roomOf(input.room);
      return db.transaction(async (tx) => {
        const { c, s } = await lockSlot(tx, input.actor, slotId);
        checkCourseOpen(c);
        const t = timesOf(input.startsAt ?? hhmm(s.startsAt), input.endsAt ?? hhmm(s.endsAt));
        const next = {
          weekday: weekdayIn ?? s.weekday,
          startsAt: t.startsAt,
          endsAt: t.endsAt,
          room: roomIn === undefined ? s.room : roomIn,
          intakeId: intakeIn === undefined ? s.intakeId : intakeIn,
        };
        if (next.intakeId !== s.intakeId) await checkIntake(tx, c, next.intakeId);
        const before = snapshot(s);
        const after = snapshot(next);
        if (JSON.stringify(before) === JSON.stringify(after)) return (await records(tx, "all", s.id))[0]!;
        await checkClashes(tx, c, { weekday: next.weekday, from: t.from, to: t.to, room: next.room }, s.id);
        await tx.update(scheduleSlot).set(next).where(eq(scheduleSlot.id, s.id));
        await writeAudit(tx, { actor: input.actor, action: "schedule_slot.update", entityType: "schedule_slot", entityId: s.id, before, after });
        return (await records(tx, "all", s.id))[0]!;
      });
    },

    /** Removes a slot. Dated sessions already made from it are untouched. Allowed for an archived course too. */
    async remove(input: { actor: string; slotId: string }): Promise<{ id: string }> {
      const slotId = idOf(input.slotId, "a slot");
      return db.transaction(async (tx) => {
        const { c, s } = await lockSlot(tx, input.actor, slotId);
        await tx.delete(scheduleSlot).where(eq(scheduleSlot.id, s.id));
        await writeAudit(tx, { actor: input.actor, action: "schedule_slot.delete", entityType: "schedule_slot", entityId: s.id, before: { courseId: c.id, ...snapshot(s) } });
        return { id: s.id };
      });
    },
  };
}

export type ScheduleSlotService = ReturnType<typeof createScheduleSlotService>;
