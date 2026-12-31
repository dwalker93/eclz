import { branch, course, courseLecturer, notice, noticeTarget } from "@workspace/db/schema";
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { writeAudit } from "./audit";
import { requireLecturerPermission } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";
import { createNoticeService } from "./notices";
import type { Db, Tx } from "./types";

type Teacher = { lecturerId: string; userId: string };

/**
 * A teacher's notices: what they posted to their own classes, and what reaches them (notices aimed at a role they hold, and other people's
 * notices to the courses they teach). A teacher's own notice goes to one course, in that course's branch; its students and their parents see it.
 * The caller has already decided that the person signed in is this lecturer.
 */
export function createTeachingNoticeService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const notices = createNoticeService(db, opts);

  const taught = (q: Db | Tx, lecturerId: string) =>
    q
      .select({ id: course.id, name: course.name, branchId: course.branchId, branchName: branch.name })
      .from(courseLecturer)
      .innerJoin(course, eq(course.id, courseLecturer.courseId))
      .innerJoin(branch, eq(branch.id, course.branchId))
      .where(eq(courseLecturer.lecturerId, lecturerId))
      .orderBy(asc(course.name), asc(course.id));

  function wording(input: { title: string; body: string }) {
    const title = input.title.trim();
    const body = input.body.trim();
    if (!title || title.length > 200) throw new ServiceError("invalid_input", "A title of 1 to 200 characters is required.");
    if (!body || body.length > 10000) throw new ServiceError("invalid_input", "A body of 1 to 10000 characters is required.");
    return { title, body };
  }

  /** The teacher's own notice, locked: written by them, and only to courses they still teach. Anything else does not exist here. */
  async function own(tx: Tx, who: Teacher, noticeId: string) {
    const [n] = await tx.select().from(notice).where(and(eq(notice.id, noticeId), eq(notice.authorId, who.userId))).for("update");
    const targets = n ? await tx.select().from(noticeTarget).where(eq(noticeTarget.noticeId, n.id)) : [];
    const mine = new Set((await taught(tx, who.lecturerId)).map((c) => c.id));
    if (!n || targets.length === 0 || !targets.every((t) => t.targetType === "course" && mine.has(t.targetId!))) throw new ServiceError("not_found", "Notice not found.");
    return n;
  }

  return {
    async list(who: Teacher) {
      const at = now();
      const courses = await taught(db, who.lecturerId);
      const names = new Map(courses.map((c) => [c.id, c.name]));
      const ids = [...names.keys()];
      const shown = (n: { id: string; title: string; body: string; publishedAt: Date; expiresAt: Date | null }) => ({ id: n.id, title: n.title, body: n.body, publishedAt: n.publishedAt, expiresAt: n.expiresAt });

      // What they wrote, live or not.
      const written = await db.select().from(notice).where(eq(notice.authorId, who.userId)).orderBy(desc(notice.publishedAt), desc(notice.id));
      const targets = written.length ? await db.select().from(noticeTarget).where(inArray(noticeTarget.noticeId, written.map((n) => n.id))) : [];
      const posted = written.flatMap((n) => {
        const t = targets.filter((x) => x.noticeId === n.id);
        if (t.length === 0 || !t.every((x) => x.targetType === "course" && names.has(x.targetId!))) return [];
        return [{ ...shown(n), courses: t.map((x) => names.get(x.targetId!)!), over: n.expiresAt !== null && n.expiresAt <= at }];
      });

      const forCourses = ids.length
        ? await db
            .select({ n: notice, courseId: noticeTarget.targetId })
            .from(noticeTarget)
            .innerJoin(notice, eq(notice.id, noticeTarget.noticeId))
            .where(and(eq(noticeTarget.targetType, "course"), inArray(noticeTarget.targetId, ids), ne(notice.authorId, who.userId), lte(notice.publishedAt, at), or(isNull(notice.expiresAt), gt(notice.expiresAt, at))))
        : [];
      const received = new Map<string, ReturnType<typeof shown> & { courses: string[] }>();
      for (const n of await notices.listForStaff(who.userId)) if (n.authorId !== who.userId) received.set(n.id, { ...shown(n), courses: [] });
      for (const { n, courseId } of forCourses) {
        const row = received.get(n.id) ?? { ...shown(n), courses: [] };
        row.courses.push(names.get(courseId!)!);
        received.set(n.id, row);
      }
      return {
        timeZone: (await loadOrganization(db)).timezone,
        courses: courses.map((c) => ({ id: c.id, name: c.name, branchName: c.branchName })),
        posted,
        received: [...received.values()].sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || b.id.localeCompare(a.id)),
      };
    },

    async post(who: Teacher, input: { courseId: string; title: string; body: string; expiresAt?: Date | null }) {
      await requireLecturerPermission(db, who.userId, "notices.manage");
      const { title, body } = wording(input);
      const publishedAt = now();
      if (input.expiresAt && input.expiresAt <= publishedAt) throw new ServiceError("invalid_input", "The last day cannot be in the past.");
      return db.transaction(async (tx) => {
        const c = (await taught(tx, who.lecturerId)).find((x) => x.id === input.courseId);
        if (!c) throw new ServiceError("not_found", "Course not found.");
        const [n] = await tx.insert(notice).values({ authorId: who.userId, branchId: c.branchId, title, body, publishedAt, expiresAt: input.expiresAt ?? null }).returning();
        await tx.insert(noticeTarget).values({ noticeId: n!.id, targetType: "course", targetId: c.id });
        await writeAudit(tx, { actor: who.userId, action: "notice.create", entityType: "notice", entityId: n!.id, after: { title, branchId: c.branchId, targets: [{ type: "course", id: c.id }] } });
        return { id: n!.id };
      });
    },

    /** Changes the wording only. The course and the last day stay as posted. */
    async edit(who: Teacher, noticeId: string, input: { title: string; body: string }) {
      await requireLecturerPermission(db, who.userId, "notices.manage");
      const next = wording(input);
      return db.transaction(async (tx) => {
        const cur = await own(tx, who, noticeId);
        await tx.update(notice).set(next).where(eq(notice.id, cur.id));
        await writeAudit(tx, { actor: who.userId, action: "notice.update", entityType: "notice", entityId: cur.id, before: { title: cur.title, body: cur.body }, after: next });
        return { id: cur.id };
      });
    },

    async remove(who: Teacher, noticeId: string) {
      await requireLecturerPermission(db, who.userId, "notices.manage");
      await db.transaction(async (tx) => {
        const cur = await own(tx, who, noticeId);
        await tx.delete(notice).where(eq(notice.id, cur.id));
        await writeAudit(tx, { actor: who.userId, action: "notice.remove", entityType: "notice", entityId: cur.id, before: { title: cur.title, body: cur.body, branchId: cur.branchId } });
      });
    },
  };
}
