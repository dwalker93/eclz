import { branch, course, guardian, message, messageThread, role, staffRoleAssignment, student, threadParticipant, user } from "@workspace/db/schema";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { branchScope, resolveIdentity } from "./authorization";
import type { Db } from "./types";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";

/**
 * The Messages screen. Two kinds of conversation:
 *  - between staff: no permission; any signed-in staff member may start one, and only the people in it can see or write to it, root admin included;
 *  - a family's conversation with a branch office (started in the portal, see family-messages.ts): whoever holds `messages.family` in that branch
 *    can see and answer it, and nobody else, whether or not they took part before;
 *  - a family's conversation with a teacher is never shown here, not even to the teacher when they also hold a staff role: it belongs to the
 *    lecturer portal (teacher-messages.ts), which is where the closing rules are applied.
 * A thread someone may not see is reported as not found. Nothing here is audited, sent by SMS or email, or deleted.
 */
export const MESSAGE_LIMITS = { subject: 200, body: 4000, participants: 50 } as const;

const LECTURER_ROLE = "lecturer";

export const FAMILY_PERMISSION = "messages.family";

/** What marks a conversation as a family's with an office: who wrote, about which child, to which branch. */
export interface OfficeInfo {
  branch: string;
  student: string;
  from: string;
  relation: "parent" | "student";
}

export interface ThreadPerson {
  id: string;
  name: string;
}

export interface ThreadSummary {
  id: string;
  subject: string;
  course: { id: string; name: string } | null;
  office: OfficeInfo | null;
  /** Everyone in the thread except the caller. */
  others: ThreadPerson[];
  lastMessage: { senderId: string; body: string; sentAt: string } | null;
  lastActivityAt: string;
  unread: number;
}

export interface ThreadMessage {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  sentAt: string;
}

const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
// A parent's or student's login often has no name of its own, so their record's name stands in.
const displayName = sql<string>`COALESCE(NULLIF(btrim(${user.name}), ''), (SELECT g.full_name FROM ${guardian} g WHERE g.user_id = ${user}."id"), (SELECT s.full_name FROM ${student} s WHERE s.user_id = ${user}."id"), ${user.email}, 'Unnamed')`;
/** A staff member who can sign in to the admin app: active, with a role other than lecturer. */
const isStaff = sql`${user.status} = 'active' AND EXISTS (SELECT 1 FROM ${staffRoleAssignment} sra JOIN ${role} r ON r.id = sra.role_id WHERE sra.user_id = ${user}."id" AND r.name <> ${LECTURER_ROLE})`;
/**
 * Messages from other people newer than the caller's last read. Refers to the caller's `thread_participant` row, left joined: someone who has not
 * opened an office conversation yet has none, and everything in it is new to them.
 */
const unreadCount = (actor: string) =>
  sql<number>`(SELECT count(*)::int FROM ${message} m WHERE m.thread_id = ${messageThread}."id" AND m.sender_id <> ${actor}::uuid AND (${threadParticipant}."last_read_at" IS NULL OR m.sent_at > ${threadParticipant}."last_read_at"))`;
const lastActivity = sql`COALESCE((SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id"), ${messageThread}."created_at")`;
const like = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createMessageService(db: Db, opts: { now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());

  async function staffBranches(actor: string): Promise<"all" | string[]> {
    const identity = await resolveIdentity(db, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can use messages.");
    const rows = identity.staffAssignments.filter((a) => a.role !== LECTURER_ROLE);
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  /** The branches whose family conversations the caller answers. */
  const officeScope = (actor: string) => branchScope(db, actor, FAMILY_PERMISSION);

  /** Whether the caller may see this conversation, and whether it is a family's. Not allowed and not there look the same. */
  async function access(actor: string, threadId: string) {
    await staffBranches(actor);
    const [row] = await db
      .select({ office: messageThread.officeBranchId, lecturer: messageThread.lecturerId, participant: threadParticipant.userId })
      .from(messageThread)
      .leftJoin(threadParticipant, and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, actor)))
      .where(eq(messageThread.id, threadId));
    let allowed = false;
    if (row?.office) {
      const scope = await officeScope(actor);
      allowed = scope === "all" || scope.includes(row.office);
    } else if (row) allowed = row.lecturer === null && row.participant !== null;
    if (!allowed) throw new ServiceError("not_found", "Conversation not found.");
    return { office: row!.office };
  }

  /** Who the family is, for the office conversations among these. */
  async function officeInfo(ids: string[]): Promise<Map<string, OfficeInfo & { familyUserId: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: messageThread.id,
        familyUserId: messageThread.createdBy,
        branch: branch.name,
        student: student.fullName,
        guardian: sql<string | null>`(SELECT g.full_name FROM ${guardian} g WHERE g.user_id = ${messageThread}."created_by")`,
      })
      .from(messageThread)
      .innerJoin(branch, eq(branch.id, messageThread.officeBranchId))
      .innerJoin(student, eq(student.id, messageThread.studentId))
      .where(inArray(messageThread.id, ids));
    return new Map(
      rows.map((r) => [
        r.id,
        // A login is a parent's or a student's; one with no guardian record is the student themselves.
        { familyUserId: r.familyUserId, branch: r.branch, student: r.student, from: r.guardian ?? r.student, relation: r.guardian ? ("parent" as const) : ("student" as const) },
      ]),
    );
  }

  function textOf(value: string, max: number, what: string): string {
    const text = value.trim();
    if (!text) throw new ServiceError("invalid_input", `${what} is required.`);
    if (text.length > max) throw new ServiceError("invalid_input", `${what} can be at most ${max} characters.`);
    return text;
  }

  return {
    /** Staff who can be added to a new conversation, the caller left out. */
    async people(input: { actor: string; search?: string }): Promise<(ThreadPerson & { roles: string[]; branches: string[] })[]> {
      await staffBranches(input.actor);
      const q = input.search?.trim();
      const found = await db
        .select({ id: user.id, name: displayName })
        .from(user)
        .where(and(ne(user.id, input.actor), isStaff, q ? sql`(${user.name} ILIKE ${like(q)} OR ${user.email} ILIKE ${like(q)})` : undefined))
        .orderBy(asc(displayName), asc(user.id))
        .limit(30);
      if (found.length === 0) return [];
      const held = await db
        .select({ userId: staffRoleAssignment.userId, role: role.name, branch: branch.name })
        .from(staffRoleAssignment)
        .innerJoin(role, eq(role.id, staffRoleAssignment.roleId))
        .leftJoin(branch, eq(branch.id, staffRoleAssignment.branchId))
        .where(inArray(staffRoleAssignment.userId, found.map((p) => p.id)));
      return found.map((p) => {
        const mine = held.filter((h) => h.userId === p.id);
        return {
          ...p,
          roles: [...new Set(mine.map((h) => h.role))].sort(),
          branches: [...new Set(mine.flatMap((h) => (h.branch ? [h.branch] : [])))].sort(),
        };
      });
    },

    async list(input: { actor: string; search?: string; unreadOnly?: boolean; limit?: number }) {
      await staffBranches(input.actor);
      const scope = await officeScope(input.actor);
      const unread = unreadCount(input.actor);
      // Staff threads the caller is in, and the family conversations of the branches the caller answers.
      const mine = or(
        and(isNull(messageThread.officeBranchId), isNull(messageThread.lecturerId), isNotNull(threadParticipant.userId)),
        scope === "all" ? isNotNull(messageThread.officeBranchId) : scope.length ? inArray(messageThread.officeBranchId, scope) : sql`false`,
      )!;
      const myRow = and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, input.actor));
      const where: (SQL | undefined)[] = [mine];
      const q = input.search?.trim();
      if (q) {
        const pattern = like(q);
        where.push(
          sql`(${messageThread.subject} ILIKE ${pattern}
            OR ${course.name} ILIKE ${pattern}
            OR EXISTS (SELECT 1 FROM ${message} m WHERE m.thread_id = ${messageThread}."id" AND m.body ILIKE ${pattern})
            OR EXISTS (SELECT 1 FROM ${threadParticipant} p JOIN ${user} u ON u.id = p.user_id WHERE p.thread_id = ${messageThread}."id" AND p.user_id <> ${input.actor} AND (u.name ILIKE ${pattern} OR u.email ILIKE ${pattern}))
            OR EXISTS (SELECT 1 FROM ${student} st WHERE st.id = ${messageThread}."student_id" AND st.full_name ILIKE ${pattern})
            OR (${messageThread}."office_branch_id" IS NOT NULL AND EXISTS (SELECT 1 FROM ${guardian} g WHERE g.user_id = ${messageThread}."created_by" AND g.full_name ILIKE ${pattern})))`,
        );
      }
      if (input.unreadOnly) where.push(sql`${unread} > 0`);
      const base = () =>
        db
          .select({ id: messageThread.id, subject: messageThread.subject, courseId: course.id, courseName: course.name, unread, lastActivityAt: sql<string>`${lastActivity}` })
          .from(messageThread)
          .leftJoin(threadParticipant, myRow)
          .leftJoin(course, eq(course.id, messageThread.courseId))
          .where(and(...where));
      const rows = await base()
        .orderBy(sql`${lastActivity} DESC`, desc(messageThread.id))
        .limit(input.limit ?? 30);
      const [matching] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(messageThread)
        .leftJoin(threadParticipant, myRow)
        .leftJoin(course, eq(course.id, messageThread.courseId))
        .where(and(...where));
      const [all] = await db
        .select({ n: sql<number>`count(*)::int`, unread: sql<number>`count(*) FILTER (WHERE ${unread} > 0)::int` })
        .from(messageThread)
        .leftJoin(threadParticipant, myRow)
        .where(mine);

      const ids = rows.map((r) => r.id);
      const people = ids.length
        ? await db
            .select({ threadId: threadParticipant.threadId, id: user.id, name: displayName })
            .from(threadParticipant)
            .innerJoin(user, eq(user.id, threadParticipant.userId))
            .where(and(inArray(threadParticipant.threadId, ids), ne(threadParticipant.userId, input.actor)))
            .orderBy(asc(displayName), asc(user.id))
        : [];
      const lastRows = ids.length
        ? await db
            .selectDistinctOn([message.threadId], { threadId: message.threadId, senderId: message.senderId, body: sql<string>`left(${message.body}, 200)`, sentAt: message.sentAt })
            .from(message)
            .where(sql`${message.threadId} IN (${uuidList(ids)})`)
            .orderBy(message.threadId, desc(message.sentAt), desc(message.id))
        : [];
      const families = await officeInfo(ids);
      const threads: ThreadSummary[] = rows.map((r) => {
        const family = families.get(r.id);
        const last = lastRows.find((m) => m.threadId === r.id);
        return {
          id: r.id,
          subject: r.subject,
          course: r.courseId && r.courseName ? { id: r.courseId, name: r.courseName } : null,
          office: family ? { branch: family.branch, student: family.student, from: family.from, relation: family.relation } : null,
          // In a family conversation the other side is the family; colleagues who answered are not "who it is with".
          others: family ? [{ id: family.familyUserId, name: family.from }] : people.filter((p) => p.threadId === r.id).map((p) => ({ id: p.id, name: p.name })),
          lastMessage: last ? { senderId: last.senderId, body: last.body, sentAt: last.sentAt.toISOString() } : null,
          lastActivityAt: new Date(r.lastActivityAt).toISOString(),
          unread: r.unread,
        };
      });
      const { timezone } = await loadOrganization(db);
      return { threads, matching: matching!.n, total: all!.n, unreadThreads: all!.unread, timezone };
    },

    /** One conversation with its newest `limit` messages, oldest first. */
    async thread(input: { actor: string; id: string; limit?: number }) {
      await access(input.actor, input.id);
      const family = (await officeInfo([input.id])).get(input.id);
      const named = <T extends { id: string; name: string }>(p: T) => (family && p.id === family.familyUserId ? { ...p, name: family.from } : p);
      const [head] = await db
        .select({ id: messageThread.id, subject: messageThread.subject, courseId: course.id, courseName: course.name })
        .from(messageThread)
        .leftJoin(course, eq(course.id, messageThread.courseId))
        .where(eq(messageThread.id, input.id));
      const people = await db
        .select({ id: user.id, name: displayName })
        .from(threadParticipant)
        .innerJoin(user, eq(user.id, threadParticipant.userId))
        .where(eq(threadParticipant.threadId, input.id))
        .orderBy(asc(displayName), asc(user.id));
      const limit = input.limit ?? 50;
      const rows = await db
        .select({ id: message.id, senderId: message.senderId, senderName: displayName, body: message.body, sentAt: message.sentAt })
        .from(message)
        .innerJoin(user, eq(user.id, message.senderId))
        .where(eq(message.threadId, input.id))
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(limit + 1);
      const messages: ThreadMessage[] = rows
        .slice(0, limit)
        .reverse()
        .map((m) => ({ ...m, senderName: family && m.senderId === family.familyUserId ? family.from : m.senderName, sentAt: m.sentAt.toISOString() }));
      // Asked of the whole conversation: the newest page may hold only the caller's own messages.
      const [incoming] = await db
        .select({ id: message.id })
        .from(message)
        .where(and(eq(message.threadId, input.id), ne(message.senderId, input.actor)))
        .limit(1);
      return {
        id: head!.id,
        subject: head!.subject,
        course: head!.courseId && head!.courseName ? { id: head!.courseId, name: head!.courseName } : null,
        office: family ? { branch: family.branch, student: family.student, from: family.from, relation: family.relation } : null,
        participants: people.map(named),
        messages,
        hasOlder: rows.length > limit,
        hasIncoming: incoming !== undefined,
        timezone: (await loadOrganization(db)).timezone,
      };
    },

    async create(input: { actor: string; subject: string; participantIds: string[]; courseId?: string | null; body?: string }) {
      const branches = await staffBranches(input.actor);
      const subject = textOf(input.subject, MESSAGE_LIMITS.subject, "A subject");
      const others = [...new Set(input.participantIds.map((i) => i.toLowerCase()))].filter((i) => i !== input.actor);
      if (others.length === 0) throw new ServiceError("invalid_input", "Choose at least one other person.");
      if (others.length > MESSAGE_LIMITS.participants) throw new ServiceError("invalid_input", `A conversation can have at most ${MESSAGE_LIMITS.participants} other people.`);
      const body = input.body?.trim() ? textOf(input.body, MESSAGE_LIMITS.body, "A message") : null;
      const at = now();
      return db.transaction(async (tx) => {
        const staff = await tx.select({ id: user.id }).from(user).where(and(inArray(user.id, others), isStaff));
        if (staff.length !== others.length) throw new ServiceError("invalid_input", "Only active staff members can be added. Refresh the list and try again.");
        if (input.courseId) {
          const [found] = await tx.select({ branchId: course.branchId }).from(course).where(eq(course.id, input.courseId));
          if (!found || (branches !== "all" && !branches.includes(found.branchId))) throw new ServiceError("invalid_input", "That course is not one you can see.");
        }
        const [made] = await tx
          .insert(messageThread)
          .values({ subject, courseId: input.courseId ?? null, createdBy: input.actor, createdAt: at })
          .returning({ id: messageThread.id });
        await tx.insert(threadParticipant).values([{ threadId: made!.id, userId: input.actor }, ...others.map((userId) => ({ threadId: made!.id, userId }))]);
        if (body) await tx.insert(message).values({ threadId: made!.id, senderId: input.actor, body, sentAt: at });
        return { id: made!.id };
      });
    },

    async send(input: { actor: string; id: string; body: string }) {
      await access(input.actor, input.id);
      const body = textOf(input.body, MESSAGE_LIMITS.body, "A message");
      return db.transaction(async (tx) => {
        // "Read up to here" is a time, so no two messages in a conversation may share one. Senders take turns, and each is stamped after the last.
        await tx.select({ id: messageThread.id }).from(messageThread).where(eq(messageThread.id, input.id)).for("update");
        // Someone answering a family for the first time joins the conversation here: only participants can post.
        await tx.insert(threadParticipant).values({ threadId: input.id, userId: input.actor }).onConflictDoNothing();
        const sentAt = sql`GREATEST(${now().toISOString()}::timestamptz, (SELECT max(sent_at) + interval '1 microsecond' FROM ${message} WHERE thread_id = ${input.id}::uuid))`;
        const [made] = await tx.insert(message).values({ threadId: input.id, senderId: input.actor, body, sentAt }).returning({ id: message.id });
        return { id: made!.id };
      });
    },

    /**
     * Marks the conversation read up to one message the caller has been shown, never backwards. The time is copied inside the database, so it keeps
     * the precision the message was stored with.
     */
    async markRead(input: { actor: string; id: string; upTo: string }): Promise<void> {
      await access(input.actor, input.id);
      const [seen] = await db.select({ id: message.id }).from(message).where(and(eq(message.id, input.upTo), eq(message.threadId, input.id)));
      if (!seen) throw new ServiceError("not_found", "Message not found.");
      await db.insert(threadParticipant).values({ threadId: input.id, userId: input.actor }).onConflictDoNothing();
      await db
        .update(threadParticipant)
        .set({ lastReadAt: sql`GREATEST(${threadParticipant}."last_read_at", (SELECT sent_at FROM ${message} WHERE id = ${input.upTo}::uuid))` })
        .where(and(eq(threadParticipant.threadId, input.id), eq(threadParticipant.userId, input.actor)));
    },

    /** Makes the newest message from someone else unread again. A conversation with none has nothing to mark. */
    async markUnread(input: { actor: string; id: string }): Promise<void> {
      await access(input.actor, input.id);
      const [last] = await db
        .select({ id: message.id })
        .from(message)
        .where(and(eq(message.threadId, input.id), ne(message.senderId, input.actor)))
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(1);
      if (!last) throw new ServiceError("operation_conflict", "There is no message from someone else to mark unread.");
      await db.insert(threadParticipant).values({ threadId: input.id, userId: input.actor }).onConflictDoNothing();
      await db
        .update(threadParticipant)
        .set({ lastReadAt: sql`(SELECT sent_at - interval '1 microsecond' FROM ${message} WHERE id = ${last.id}::uuid)` })
        .where(and(eq(threadParticipant.threadId, input.id), eq(threadParticipant.userId, input.actor)));
    },
  };
}

export type MessageService = ReturnType<typeof createMessageService>;
