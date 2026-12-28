import { branch, guardian, message, messageThread, student, studentBranch, studentGuardian, threadParticipant, user } from "@workspace/db/schema";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { canonicalUuid, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization, todayFor } from "./lookups";
import { MESSAGE_LIMITS } from "./messages-admin";
import type { Db, Tx } from "./types";

/**
 * A parent's or student's conversations with a branch office, as the portals use them. Only families start one. Each person sees only the ones
 * they started themselves, about a child (or themselves) they can still reach: a parent and their child never see each other's. The office side
 * is in messages-admin.ts. A family is shown the office by its branch name and never which member of staff wrote.
 */
export const FAMILY_MESSAGES_PER_HOUR = 20;

export type FamilyPortal = "student" | "parent";

type Who = { actor: string; portal: FamilyPortal };

export function createFamilyMessageService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  /** The students this person may write about, through this portal. */
  async function childrenOf({ actor, portal }: Who): Promise<{ id: string; name: string }[]> {
    const identity = await resolveIdentity(db, actor);
    if (!identity?.active || !identity.portals[portal]) throw new ServiceError("forbidden", "You cannot use messages here.");
    if (portal === "student") return db.select({ id: student.id, name: student.fullName }).from(student).where(eq(student.id, identity.studentId!));
    return db
      .select({ id: student.id, name: student.fullName })
      .from(studentGuardian)
      .innerJoin(student, eq(student.id, studentGuardian.studentId))
      .innerJoin(guardian, eq(guardian.id, studentGuardian.guardianId))
      .where(eq(guardian.id, identity.guardianId!))
      .orderBy(asc(student.fullName), asc(student.id));
  }

  /** The conversations this person started about one of these students. */
  const own = (actor: string, studentIds: string[]) =>
    and(eq(messageThread.createdBy, actor), inArray(messageThread.studentId, studentIds), sql`${messageThread.officeBranchId} IS NOT NULL`);

  const unreadCount = (actor: string) =>
    sql<number>`(SELECT count(*)::int FROM ${message} m WHERE m.thread_id = ${messageThread}."id" AND m.sender_id <> ${actor}::uuid AND (${threadParticipant}."last_read_at" IS NULL OR m.sent_at > ${threadParticipant}."last_read_at"))`;

  async function ownThread(who: Who, id: string) {
    const kids = await childrenOf(who);
    const [row] = kids.length
      ? await db
          .select({ id: messageThread.id, subject: messageThread.subject, studentId: messageThread.studentId, branch: branch.name })
          .from(messageThread)
          .innerJoin(branch, eq(branch.id, messageThread.officeBranchId))
          .where(and(eq(messageThread.id, id), own(who.actor, kids.map((k) => k.id))))
      : [];
    if (!row) throw new ServiceError("not_found", "Conversation not found.");
    return { ...row, studentName: kids.find((k) => k.id === row.studentId)!.name };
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
      .where(and(eq(message.senderId, actor), sql`${messageThread.officeBranchId} IS NOT NULL`, sql`${message.sentAt} > ${new Date(at.getTime() - 3_600_000).toISOString()}::timestamptz`));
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
      return { children: kids.map((k) => ({ ...k, branches: rows.filter((r) => r.studentId === k.id).map((r) => ({ id: r.id, name: r.name })) })) };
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
          branch: branch.name,
          unread: unreadCount(who.actor),
          lastActivityAt: sql<string>`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id")`,
          lastBody: sql<string>`(SELECT left(m.body, 200) FROM ${message} m WHERE m.thread_id = ${messageThread}."id" ORDER BY m.sent_at DESC LIMIT 1)`,
        })
        .from(messageThread)
        .innerJoin(branch, eq(branch.id, messageThread.officeBranchId))
        .leftJoin(threadParticipant, and(eq(threadParticipant.threadId, messageThread.id), eq(threadParticipant.userId, who.actor)))
        .where(own(who.actor, kids.map((k) => k.id)))
        .orderBy(sql`(SELECT max(m.sent_at) FROM ${message} m WHERE m.thread_id = ${messageThread}."id") DESC`, desc(messageThread.id))
        .limit(50);
      return {
        timeZone: timezone,
        threads: rows.map(({ studentId, lastActivityAt, ...r }) => ({ ...r, student: kids.find((k) => k.id === studentId)!.name, lastActivityAt: new Date(lastActivityAt).toISOString() })),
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
      const head = await ownThread(input, input.id);
      const rows = await db
        .select({ id: message.id, senderId: message.senderId, body: message.body, sentAt: message.sentAt })
        .from(message)
        .where(eq(message.threadId, input.id))
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(201);
      return {
        id: head.id,
        subject: head.subject,
        branch: head.branch,
        student: head.studentName,
        hasOlder: rows.length > 200,
        messages: rows
          .slice(0, 200)
          .reverse()
          .map((m) => ({ id: m.id, mine: m.senderId === input.actor, body: m.body, sentAt: m.sentAt.toISOString() })),
        timeZone: (await loadOrganization(db)).timezone,
      };
    },

    async create(input: Who & { studentId: string; branchId: string; subject: string; body: string }) {
      const studentId = canonicalUuid(input.studentId);
      const branchId = canonicalUuid(input.branchId);
      const kids = await childrenOf(input);
      if (!kids.some((k) => k.id === studentId)) throw new ServiceError("forbidden", "You cannot write about that student.");
      const subject = textOf(input.subject, MESSAGE_LIMITS.subject, "A subject");
      const body = textOf(input.body, MESSAGE_LIMITS.body, "A message");
      const at = now();
      return db.transaction(async (tx) => {
        const today = await todayFor(tx, at);
        const [there] = await tx
          .select({ b: studentBranch.branchId })
          .from(studentBranch)
          .where(and(eq(studentBranch.studentId, studentId), eq(studentBranch.branchId, branchId), lte(studentBranch.joinedOn, today)));
        if (!there) throw new ServiceError("invalid_input", "Choose one of the student's branches.");
        await checkRate(tx, input.actor, at);
        const [made] = await tx
          .insert(messageThread)
          .values({ subject, createdBy: input.actor, createdAt: at, officeBranchId: branchId, studentId })
          .returning({ id: messageThread.id });
        await tx.insert(threadParticipant).values({ threadId: made!.id, userId: input.actor });
        await tx.insert(message).values({ threadId: made!.id, senderId: input.actor, body, sentAt: at });
        return { id: made!.id };
      });
    },

    async send(input: Who & { id: string; body: string }) {
      await ownThread(input, input.id);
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
      await ownThread(input, input.id);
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
