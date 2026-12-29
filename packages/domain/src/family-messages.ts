import { branch, course, guardian, lecturer, message, messageThread, student, studentBranch, studentGuardian, threadParticipant, user } from "@workspace/db/schema";
import { and, asc, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import { canonicalUuid, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization, todayFor } from "./lookups";
import { MESSAGE_LIMITS } from "./messages-admin";
import { teachersOf } from "./teacher-messages";
import type { Db, Tx } from "./types";

/**
 * A parent's or student's conversations with a branch office or with a teacher, as the portals use them. Only families start one. Each person
 * sees the ones they started themselves, about a child (or themselves) they can still reach. The one exception, so that no adult has a private
 * channel to a child: a parent can also read, but not write in, the conversations their child started with a teacher. The office side is in
 * messages-admin.ts and the teacher's in teacher-messages.ts. A family is shown the office by its branch name and never which member of staff wrote.
 */
export const FAMILY_MESSAGES_PER_HOUR = 20;

export type FamilyPortal = "student" | "parent";

type Who = { actor: string; portal: FamilyPortal };

export function createFamilyMessageService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  /** The students this person may write about, through this portal. */
  async function childrenOf({ actor, portal }: Who): Promise<{ id: string; name: string; userId: string | null }[]> {
    const identity = await resolveIdentity(db, actor);
    if (!identity?.active || !identity.portals[portal]) throw new ServiceError("forbidden", "You cannot use messages here.");
    if (portal === "student") return db.select({ id: student.id, name: student.fullName, userId: student.userId }).from(student).where(eq(student.id, identity.studentId!));
    return db
      .select({ id: student.id, name: student.fullName, userId: student.userId })
      .from(studentGuardian)
      .innerJoin(student, eq(student.id, studentGuardian.studentId))
      .innerJoin(guardian, eq(guardian.id, studentGuardian.guardianId))
      .where(eq(guardian.id, identity.guardianId!))
      .orderBy(asc(student.fullName), asc(student.id));
  }

  /** A conversation with an office or a teacher; staff conversations are neither. */
  const familySide = sql`(${messageThread.officeBranchId} IS NOT NULL OR ${messageThread.lecturerId} IS NOT NULL)`;

  /** The conversations this person started about one of these students. */
  const own = (actor: string, studentIds: string[]) => and(eq(messageThread.createdBy, actor), inArray(messageThread.studentId, studentIds), familySide);

  /** What this person may read: their own, and for a parent the conversations each child started with a teacher. */
  const readable = (who: Who, kids: { id: string; userId: string | null }[]) => {
    const mine = own(who.actor, kids.map((k) => k.id));
    if (who.portal !== "parent") return mine;
    const childs = kids.flatMap((k) => (k.userId ? [and(eq(messageThread.studentId, k.id), eq(messageThread.createdBy, k.userId), sql`${messageThread.lecturerId} IS NOT NULL`)] : []));
    return or(mine, ...childs);
  };

  const unreadCount = (actor: string) =>
    sql<number>`(SELECT count(*)::int FROM ${message} m WHERE m.thread_id = ${messageThread}."id" AND m.sender_id <> ${actor}::uuid AND (${threadParticipant}."last_read_at" IS NULL OR m.sent_at > ${threadParticipant}."last_read_at"))`;

  async function readableThread(who: Who, id: string) {
    const kids = await childrenOf(who);
    const [row] = kids.length
      ? await db
          .select({
            id: messageThread.id,
            subject: messageThread.subject,
            studentId: messageThread.studentId,
            createdBy: messageThread.createdBy,
            branch: branch.name,
            lecturerId: messageThread.lecturerId,
            teacher: lecturer.fullName,
            courseId: messageThread.courseId,
            course: course.name,
          })
          .from(messageThread)
          .leftJoin(branch, eq(branch.id, messageThread.officeBranchId))
          .leftJoin(lecturer, eq(lecturer.id, messageThread.lecturerId))
          .leftJoin(course, eq(course.id, messageThread.courseId))
          .where(and(eq(messageThread.id, id), readable(who, kids)))
      : [];
    if (!row) throw new ServiceError("not_found", "Conversation not found.");
    return { ...row, studentName: kids.find((k) => k.id === row.studentId)!.name, readOnly: row.createdBy !== who.actor };
  }
  type Head = Awaited<ReturnType<typeof readableThread>>;

  /** A teacher conversation takes new messages only while that teacher still teaches that course and the student is still attending it. */
  async function isOpen(head: Head): Promise<boolean> {
    if (!head.lecturerId) return true;
    const teachers = await teachersOf(db, [head.studentId!], now());
    return teachers.some((t) => t.lecturerId === head.lecturerId && t.courseId === head.courseId);
  }

  /** Writing is for the person who started the conversation. */
  async function writable(who: Who, id: string) {
    const head = await readableThread(who, id);
    if (head.readOnly) throw new ServiceError("forbidden", "You can read this conversation but not write in it.");
    return head;
  }

  function textOf(value: string, max: number, what: string): string {
    const text = value.trim();
    if (!text) throw new ServiceError("invalid_input", `${what} is required.`);
    if (text.length > max) throw new ServiceError("invalid_input", `${what} can be at most ${max} characters.`);
    return text;
  }

  /** Holds the sender's row until the message is written, so two at once cannot both slip under the limit. */
  async function checkRate(tx: Tx, actor: string, at: Date) {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, actor)).for("update");
    const [sent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(message)
      .innerJoin(messageThread, eq(messageThread.id, message.threadId))
      .where(and(eq(message.senderId, actor), familySide, sql`${message.sentAt} > ${new Date(at.getTime() - 3_600_000).toISOString()}::timestamptz`));
    if (sent!.n >= FAMILY_MESSAGES_PER_HOUR) throw new ServiceError("rate_limited", "You have sent a lot of messages. Please try again in a while.");
  }

  return {
    /** Who the person can write about, and the branch offices for each. */
    async options(who: Who) {
      const kids = await childrenOf(who);
      if (kids.length === 0) return { children: [] };
      const today = await todayFor(db, now());
      const rows = await db
        .select({ studentId: studentBranch.studentId, id: branch.id, name: branch.name })
        .from(studentBranch)
        .innerJoin(branch, eq(branch.id, studentBranch.branchId))
        .where(and(inArray(studentBranch.studentId, kids.map((k) => k.id)), lte(studentBranch.joinedOn, today)))
        .orderBy(desc(studentBranch.isPrimary), asc(branch.name));
      const teachers = await teachersOf(db, kids.map((k) => k.id), now());
      return {
        children: kids.map((k) => ({
          id: k.id,
          name: k.name,
          branches: rows.filter((r) => r.studentId === k.id).map((r) => ({ id: r.id, name: r.name })),
          teachers: teachers.filter((t) => t.studentId === k.id).map((t) => ({ lecturerId: t.lecturerId, courseId: t.courseId, name: t.name, course: t.course })),
        })),
      };
    },

    /** The newest 50 conversations. */
    async list(who: Who) {
      const kids = await childrenOf(who);
      const { timezone } = await loadOrganization(db);
      if (kids.length === 0) return { timeZone: timezone, threads: [] };
      const rows = await db
        .select({
          id: messageThread.id,
          subject: messageThread.subject,
          studentId: messageThread.studentId,
          createdBy: messageThread.createdBy,
          branch: branch.name,
          teacher: lecturer.fullName,
          course: course.name,
          unread: unreadCount(who.actor),
          lastActivityAt: sql<string>`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id")`,
          lastBody: sql<string>`(SELECT left(m.body, 200) FROM ${message} m WHERE m.thread_id = ${messageThread}."id" ORDER BY m.sent_at DESC LIMIT 1)`,
        })
        .from(messageThread)
        .leftJoin(branch, eq(branch.id, messageThread.officeBranchId))
        .leftJoin(lecturer, eq(lecturer.id, messageThread.lecturerId))
        .leftJoin(course, eq(course.id, messageThread.courseId))
        .leftJoin(threadParticipant, and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, who.actor)))
        .where(readable(who, kids))
        .orderBy(sql`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id") DESC`, desc(messageThread.id))
        .limit(50);
      return {
        timeZone: timezone,
        threads: rows.map(({ studentId, createdBy, lastActivityAt, branch: office, teacher, course: courseName, unread, ...r }) => {
          const readOnly = createdBy !== who.actor;
          return {
            ...r,
            with: teacher ? { kind: "teacher" as const, name: teacher, course: courseName } : { kind: "office" as const, name: `${office} office`, course: null },
            student: kids.find((k) => k.id === studentId)!.name,
            readOnly,
            // A child's conversation is there to be looked over; it does not ask for the parent's attention.
            unread: readOnly ? 0 : unread,
            lastActivityAt: new Date(lastActivityAt).toISOString(),
          };
        }),
      };
    },

    /** How many conversations have something new from the office. */
    async unreadThreads(who: Who): Promise<number> {
      const kids = await childrenOf(who);
      if (kids.length === 0) return 0;
      const [r] = await db
        .select({ n: sql<number>`count(*) FILTER (WHERE ${unreadCount(who.actor)} > 0)::int` })
        .from(messageThread)
        .leftJoin(threadParticipant, and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, who.actor)))
        .where(own(who.actor, kids.map((k) => k.id)));
      return r!.n;
    },

    /** One conversation with its newest 200 messages, oldest first. */
    async thread(input: Who & { id: string }) {
      const head = await readableThread(input, input.id);
      const rows = await db
        .select({ id: message.id, senderId: message.senderId, body: message.body, sentAt: message.sentAt })
        .from(message)
        .where(eq(message.threadId, input.id))
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(201);
      const other = head.teacher ?? `${head.branch} office`;
      return {
        id: head.id,
        subject: head.subject,
        with: head.teacher ? { kind: "teacher" as const, name: head.teacher, course: head.course } : { kind: "office" as const, name: other, course: null },
        student: head.studentName,
        readOnly: head.readOnly,
        closed: !head.readOnly && !(await isOpen(head)),
        /** A student is told this before and while they write to a teacher. */
        parentsCanRead: input.portal === "student" && head.lecturerId !== null,
        hasOlder: rows.length > 200,
        messages: rows
          .slice(0, 200)
          .reverse()
          .map((m) => ({
            id: m.id,
            mine: m.senderId === input.actor,
            from: m.senderId === input.actor ? "You" : head.readOnly && m.senderId === head.createdBy ? head.studentName : other,
            body: m.body,
            sentAt: m.sentAt.toISOString(),
          })),
        timeZone: (await loadOrganization(db)).timezone,
      };
    },

    async create(input: Who & { studentId: string; subject: string; body: string } & ({ branchId: string } | { lecturerId: string; courseId: string })) {
      const studentId = canonicalUuid(input.studentId);
      const kids = await childrenOf(input);
      if (!kids.some((k) => k.id === studentId)) throw new ServiceError("forbidden", "You cannot write about that student.");
      const subject = textOf(input.subject, MESSAGE_LIMITS.subject, "A subject");
      const body = textOf(input.body, MESSAGE_LIMITS.body, "A message");
      const at = now();
      return db.transaction(async (tx) => {
        const today = await todayFor(tx, at);
        let side: { officeBranchId: string } | { lecturerId: string; courseId: string };
        let teacherUser: string | null = null;
        if ("lecturerId" in input) {
          const lecturerId = canonicalUuid(input.lecturerId);
          const courseId = canonicalUuid(input.courseId);
          const teacher = (await teachersOf(tx, [studentId], at)).find((t) => t.lecturerId === lecturerId && t.courseId === courseId);
          if (!teacher) throw new ServiceError("invalid_input", "Choose a teacher of one of the student's current courses.");
          side = { lecturerId, courseId };
          teacherUser = teacher.userId;
        } else {
          const branchId = canonicalUuid(input.branchId);
          const [there] = await tx
            .select({ b: studentBranch.branchId })
            .from(studentBranch)
            .where(and(eq(studentBranch.studentId, studentId), eq(studentBranch.branchId, branchId), lte(studentBranch.joinedOn, today)));
          if (!there) throw new ServiceError("invalid_input", "Choose one of the student's branches.");
          side = { officeBranchId: branchId };
        }
        await checkRate(tx, input.actor, at);
        const [made] = await tx
          .insert(messageThread)
          .values({ subject, createdBy: input.actor, createdAt: at, studentId, ...side })
          .returning({ id: messageThread.id });
        await tx.insert(threadParticipant).values([{ threadId: made!.id, userId: input.actor }, ...(teacherUser && teacherUser !== input.actor ? [{ threadId: made!.id, userId: teacherUser }] : [])]);
        await tx.insert(message).values({ threadId: made!.id, senderId: input.actor, body, sentAt: at });
        return { id: made!.id };
      });
    },

    async send(input: Who & { id: string; body: string }) {
      const head = await writable(input, input.id);
      if (!(await isOpen(head))) throw new ServiceError("operation_conflict", "This conversation is closed because the course or its teacher has changed.");
      const body = textOf(input.body, MESSAGE_LIMITS.body, "A message");
      const at = now();
      return db.transaction(async (tx) => {
        await checkRate(tx, input.actor, at);
        // No two messages in a conversation share a time, as on the office's side.
        await tx.select({ id: messageThread.id }).from(messageThread).where(eq(messageThread.id, input.id)).for("update");
        const sentAt = sql`GREATEST(${at.toISOString()}::timestamptz, (SELECT max(sent_at) + interval '1 microsecond' FROM ${message} WHERE thread_id = ${input.id}::uuid))`;
        const [made] = await tx.insert(message).values({ threadId: input.id, senderId: input.actor, body, sentAt }).returning({ id: message.id });
        return { id: made!.id };
      });
    },

    /** Marks read up to one message the person has been shown, never backwards. */
    async markRead(input: Who & { id: string; upTo: string }): Promise<void> {
      await writable(input, input.id);
      const [seen] = await db.select({ id: message.id }).from(message).where(and(eq(message.id, input.upTo), eq(message.threadId, input.id)));
      if (!seen) throw new ServiceError("not_found", "Message not found.");
      await db
        .update(threadParticipant)
        .set({ lastReadAt: sql`GREATEST(${threadParticipant}."last_read_at", (SELECT sent_at FROM ${message} WHERE id = ${input.upTo}::uuid))` })
        .where(and(eq(threadParticipant.threadId, input.id), eq(threadParticipant.userId, input.actor)));
    },
  };
}

export type FamilyMessageService = ReturnType<typeof createFamilyMessageService>;
