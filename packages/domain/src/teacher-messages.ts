import { course, courseLecturer, enrollment, guardian, lecturer, message, messageThread, student, threadParticipant, user } from "@workspace/db/schema";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { isModuleOn, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization, todayFor } from "./lookups";
import { MESSAGE_LIMITS } from "./messages-admin";
import type { Db, Tx } from "./types";

/**
 * The teachers these students may write to today, one entry per course: a teacher of an active course the student is still attending, who has
 * a portal login that works. It decides both who is offered and whether an existing conversation still takes messages.
 */
export async function teachersOf(q: Db | Tx, studentIds: string[], at: Date) {
  if (studentIds.length === 0 || !(await isModuleOn(q, "lecturer_portal"))) return [];
  const today = await todayFor(q, at);
  return q
    .selectDistinct({ studentId: enrollment.studentId, courseId: course.id, course: course.name, lecturerId: lecturer.id, name: lecturer.fullName, userId: user.id })
    .from(enrollment)
    .innerJoin(course, eq(course.id, enrollment.courseId))
    .innerJoin(courseLecturer, eq(courseLecturer.courseId, course.id))
    .innerJoin(lecturer, eq(lecturer.id, courseLecturer.lecturerId))
    .innerJoin(user, eq(user.id, lecturer.userId))
    .where(
      and(
        inArray(enrollment.studentId, studentIds),
        // The same rule as `stillAttending`.
        sql`((${enrollment.status} = 'active' AND (${enrollment.accessEndsOn} IS NULL OR ${enrollment.accessEndsOn} > ${today}::date)) OR (${enrollment.status} = 'completed' AND ${enrollment.endReason} = 'promoted' AND ${enrollment.accessEndsOn} > ${today}::date))`,
        eq(course.status, "active"),
        eq(lecturer.portalEnabled, true),
        eq(user.status, "active"),
      ),
    )
    .orderBy(asc(course.name), asc(lecturer.fullName));
}

/**
 * A teacher's side of the conversations families started with them, for the lecturer portal. A teacher sees only their own, cannot start one,
 * and can answer only while the conversation is open (see `teachersOf`).
 */
export function createTeacherMessageService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  async function lecturerOf(actor: string): Promise<string> {
    const identity = await resolveIdentity(db, actor);
    if (!identity?.active || !identity.portals.lecturer || !identity.lecturerId) throw new ServiceError("forbidden", "Only teachers can use these messages.");
    return identity.lecturerId;
  }

  const unreadCount = (actor: string) =>
    sql<number>`(SELECT count(*)::int FROM ${message} m WHERE m.thread_id = ${messageThread}."id" AND m.sender_id <> ${actor}::uuid AND (${threadParticipant}."last_read_at" IS NULL OR m.sent_at > ${threadParticipant}."last_read_at"))`;
  const myRow = (actor: string) => and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, actor));

  /** The columns that say who a conversation is from and about. A login with no guardian record is the student's own. */
  const who = {
    id: messageThread.id,
    subject: messageThread.subject,
    courseId: messageThread.courseId,
    course: course.name,
    studentId: messageThread.studentId,
    student: student.fullName,
    familyUserId: messageThread.createdBy,
    parent: sql<string | null>`(SELECT g.full_name FROM ${guardian} g WHERE g.user_id = ${messageThread}."created_by")`,
  };
  const family = <T extends { parent: string | null; student: string }>(r: T) => ({ from: r.parent ?? r.student, relation: r.parent ? ("parent" as const) : ("student" as const) });

  async function mine(actor: string, id: string) {
    const lecturerId = await lecturerOf(actor);
    const [row] = await db
      .select(who)
      .from(messageThread)
      .innerJoin(course, eq(course.id, messageThread.courseId))
      .innerJoin(student, eq(student.id, messageThread.studentId))
      .where(and(eq(messageThread.id, id), eq(messageThread.lecturerId, lecturerId)));
    if (!row) throw new ServiceError("not_found", "Conversation not found.");
    return { ...row, lecturerId };
  }

  async function isOpen(head: { studentId: string | null; courseId: string | null; lecturerId: string }) {
    const teachers = await teachersOf(db, [head.studentId!], now());
    return teachers.some((t) => t.lecturerId === head.lecturerId && t.courseId === head.courseId);
  }

  return {
    /** The newest 100 conversations. */
    async list(input: { actor: string }) {
      const lecturerId = await lecturerOf(input.actor);
      const rows = await db
        .select({
          ...who,
          unread: unreadCount(input.actor),
          lastActivityAt: sql<string>`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id")`,
          lastBody: sql<string>`(SELECT left(m.body, 200) FROM ${message} m WHERE m.thread_id = ${messageThread}."id" ORDER BY m.sent_at DESC LIMIT 1)`,
        })
        .from(messageThread)
        .innerJoin(course, eq(course.id, messageThread.courseId))
        .innerJoin(student, eq(student.id, messageThread.studentId))
        .leftJoin(threadParticipant, myRow(input.actor))
        .where(eq(messageThread.lecturerId, lecturerId))
        .orderBy(sql`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id") DESC`, desc(messageThread.id))
        .limit(100);
      return {
        timeZone: (await loadOrganization(db)).timezone,
        threads: rows.map((r) => ({ id: r.id, subject: r.subject, course: r.course, student: r.student, ...family(r), unread: r.unread, lastBody: r.lastBody, lastActivityAt: new Date(r.lastActivityAt).toISOString() })),
      };
    },

    async unreadThreads(input: { actor: string }): Promise<number> {
      const lecturerId = await lecturerOf(input.actor);
      const [r] = await db
        .select({ n: sql<number>`count(*) FILTER (WHERE ${unreadCount(input.actor)} > 0)::int` })
        .from(messageThread)
        .leftJoin(threadParticipant, myRow(input.actor))
        .where(eq(messageThread.lecturerId, lecturerId));
      return r!.n;
    },

    /** One conversation with its newest 200 messages, oldest first. */
    async thread(input: { actor: string; id: string }) {
      const head = await mine(input.actor, input.id);
      const rows = await db
        .select({ id: message.id, senderId: message.senderId, body: message.body, sentAt: message.sentAt })
        .from(message)
        .where(eq(message.threadId, input.id))
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(201);
      const { from, relation } = family(head);
      return {
        id: head.id,
        subject: head.subject,
        course: head.course,
        student: head.student,
        from,
        relation,
        /** A teacher writing to a student is told the parents can read it. */
        parentsCanRead: relation === "student",
        closed: !(await isOpen(head)),
        hasOlder: rows.length > 200,
        messages: rows
          .slice(0, 200)
          .reverse()
          .map((m) => ({ id: m.id, mine: m.senderId === input.actor, from: m.senderId === input.actor ? "You" : from, body: m.body, sentAt: m.sentAt.toISOString() })),
        timeZone: (await loadOrganization(db)).timezone,
      };
    },

    async send(input: { actor: string; id: string; body: string }) {
      const head = await mine(input.actor, input.id);
      if (!(await isOpen(head))) throw new ServiceError("operation_conflict", "This conversation is closed because the course or its teacher has changed.");
      const body = input.body.trim();
      if (!body) throw new ServiceError("invalid_input", "A message is required.");
      if (body.length > MESSAGE_LIMITS.body) throw new ServiceError("invalid_input", `A message can be at most ${MESSAGE_LIMITS.body} characters.`);
      return db.transaction(async (tx) => {
        await tx.select({ id: messageThread.id }).from(messageThread).where(eq(messageThread.id, input.id)).for("update");
        // Only participants can post; a teacher whose login changed joins here.
        await tx.insert(threadParticipant).values({ threadId: input.id, userId: input.actor }).onConflictDoNothing();
        const sentAt = sql`GREATEST(${now().toISOString()}::timestamptz, (SELECT max(sent_at) + interval '1 microsecond' FROM ${message} WHERE thread_id = ${input.id}::uuid))`;
        const [made] = await tx.insert(message).values({ threadId: input.id, senderId: input.actor, body, sentAt }).returning({ id: message.id });
        return { id: made!.id };
      });
    },

    async markRead(input: { actor: string; id: string; upTo: string }): Promise<void> {
      await mine(input.actor, input.id);
      const [seen] = await db.select({ id: message.id }).from(message).where(and(eq(message.id, input.upTo), eq(message.threadId, input.id)));
      if (!seen) throw new ServiceError("not_found", "Message not found.");
      await db.insert(threadParticipant).values({ threadId: input.id, userId: input.actor }).onConflictDoNothing();
      await db
        .update(threadParticipant)
        .set({ lastReadAt: sql`GREATEST(${threadParticipant}."last_read_at", (SELECT sent_at FROM ${message} WHERE id = ${input.upTo}::uuid))` })
        .where(and(eq(threadParticipant.threadId, input.id), eq(threadParticipant.userId, input.actor)));
    },
  };
}

export type TeacherMessageService = ReturnType<typeof createTeacherMessageService>;
