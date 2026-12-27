import { and, asc, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { branch, contentBranch, contentItem, course, courseContent, courseSection, file, lecturer } from "@workspace/db/schema";
import { authorizedCourses, authorizeResource, branchScope, isModuleOn, requireContentWide } from "./authorization";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db, type Tx } from "./types";
import type { ContentAccessType, ContentKind } from "./content";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export type ContentStatus = "draft" | "published" | "archived";

export type ContentListQuery = {
  search?: string;
  kind?: ContentKind;
  accessType?: ContentAccessType;
  status?: ContentStatus;
  lecturerId?: string;
  branchId?: string;
  limit: number;
  offset: number;
};

/**
 * Reads of the admin Content Library. Staff with `content.manage` in every branch see every item; a branch manager sees the items listed in their
 * branches. While the content store is off, paid items are kept but not shown (K).
 */
export function createContentAdminService(db: Db) {
  async function scopeOf(actor: string) {
    const scope = await branchScope(db, actor, "content.manage");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the content.manage permission.");
    return scope;
  }

  const listedIn = (branchIds: string[]) =>
    sql`EXISTS (SELECT 1 FROM ${contentBranch} WHERE ${contentBranch.contentId} = ${contentItem.id} AND ${inArray(contentBranch.branchId, branchIds)})`;

  const visible = (scope: "all" | string[], storeOn: boolean): SQL | undefined =>
    and(scope === "all" ? undefined : listedIn(scope), storeOn ? undefined : ne(contentItem.accessType, "paid"));

  async function branchesOf(tx: Tx, ids: string[]) {
    const map = new Map<string, { id: string; name: string }[]>();
    if (ids.length === 0) return map;
    const rows = await tx
      .select({ contentId: contentBranch.contentId, id: branch.id, name: branch.name })
      .from(contentBranch)
      .innerJoin(branch, eq(branch.id, contentBranch.branchId))
      .where(inArray(contentBranch.contentId, ids))
      .orderBy(asc(branch.name), asc(branch.id));
    for (const r of rows) map.set(r.contentId, [...(map.get(r.contentId) ?? []), { id: r.id, name: r.name }]);
    return map;
  }

  const columns = {
    id: contentItem.id,
    title: contentItem.title,
    kind: contentItem.kind,
    accessType: contentItem.accessType,
    status: contentItem.status,
    price: contentItem.price,
    lecturerId: contentItem.lecturerId,
    lecturerName: lecturer.fullName,
  };

  return {
    async list(actor: string, q: ContentListQuery) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const like = q.search?.trim() ? `%${likeEscape(q.search.trim())}%` : null;
        const where = and(
          visible(scope, storeOn),
          like ? or(ilike(contentItem.title, like), ilike(lecturer.fullName, like)) : undefined,
          q.kind ? eq(contentItem.kind, q.kind) : undefined,
          q.accessType ? eq(contentItem.accessType, q.accessType) : undefined,
          q.status ? eq(contentItem.status, q.status) : undefined,
          q.lecturerId ? eq(contentItem.lecturerId, q.lecturerId) : undefined,
          q.branchId ? listedIn([q.branchId]) : undefined,
        );
        const [count] = await tx.select({ n: sqlCount }).from(contentItem).innerJoin(lecturer, eq(lecturer.id, contentItem.lecturerId)).where(where);
        const rows = await tx
          .select({ ...columns, courseCount: sql<number>`(SELECT count(*)::int FROM ${courseContent} WHERE ${courseContent.contentId} = ${contentItem.id})` })
          .from(contentItem)
          .innerJoin(lecturer, eq(lecturer.id, contentItem.lecturerId))
          .where(where)
          .orderBy(desc(contentItem.createdAt), desc(contentItem.id))
          .limit(q.limit)
          .offset(q.offset);
        const branches = await branchesOf(tx, rows.map((r) => r.id));
        return { items: rows.map((r) => ({ ...r, branches: branches.get(r.id) ?? [] })), total: count!.n };
      }, SNAPSHOT);
    },

    async detail(actor: string, contentId: string) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const [row] = await tx
          .select({ ...columns, description: contentItem.description, externalUrl: contentItem.externalUrl, fileType: file.mimeType, fileSize: file.sizeBytes })
          .from(contentItem)
          .innerJoin(lecturer, eq(lecturer.id, contentItem.lecturerId))
          .leftJoin(file, eq(file.id, contentItem.fileId))
          .where(and(eq(contentItem.id, contentId), visible(scope, storeOn)));
        if (!row) throw new ServiceError("not_found", "Content not found.");
        const branches = (await branchesOf(tx, [row.id])).get(row.id) ?? [];
        const placed = await tx
          .select({ courseId: course.id, courseName: course.name, branchId: course.branchId, sectionId: courseSection.id, sectionTitle: courseSection.title })
          .from(courseContent)
          .innerJoin(course, eq(course.id, courseContent.courseId))
          .leftJoin(courseSection, eq(courseSection.id, courseContent.sectionId))
          .where(eq(courseContent.contentId, row.id))
          .orderBy(asc(course.name), asc(course.id));
        // Each flag asks the rule of its own write, so a lecturer who also works as branch staff is offered what they may do.
        const canManage = await requireContentWide(tx, actor, "content.manage", row.id).then(
          () => true,
          (e: unknown) => {
            if (e instanceof ServiceError && e.code === "forbidden") return false;
            throw e;
          },
        );
        const onItem = await authorizeResource(tx, actor, "content.manage", { type: "content", id: row.id });
        const onCourses = onItem ? await authorizedCourses(tx, actor, "content.manage", placed.map((p) => p.courseId)) : new Set<string>();
        const placements = placed.map((p) => ({ ...p, canRemove: onCourses.has(p.courseId) }));
        return { ...row, branches, canManage, placements };
      }, SNAPSHOT);
    },

    /** What the screen's forms and filters choose from, limited to the actor's branches. */
    async options(actor: string) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const branches = await tx
          .select({ id: branch.id, name: branch.name })
          .from(branch)
          .where(scope === "all" ? undefined : inArray(branch.id, scope))
          .orderBy(asc(branch.name), asc(branch.id));
        const lecturers = await tx.select({ id: lecturer.id, name: lecturer.fullName }).from(lecturer).orderBy(asc(lecturer.fullName), asc(lecturer.id));
        const courses = await tx
          .select({ id: course.id, name: course.name, branchId: course.branchId })
          .from(course)
          .where(scope === "all" ? undefined : inArray(course.branchId, scope))
          .orderBy(asc(course.name), asc(course.id));
        const sections = courses.length
          ? await tx
              .select({ id: courseSection.id, courseId: courseSection.courseId, title: courseSection.title })
              .from(courseSection)
              .where(inArray(courseSection.courseId, courses.map((c) => c.id)))
              .orderBy(asc(courseSection.position), asc(courseSection.title), asc(courseSection.id))
          : [];
        return {
          storeOn,
          allBranches: scope === "all",
          branches,
          lecturers,
          courses: courses.map((c) => ({ ...c, sections: sections.filter((s) => s.courseId === c.id).map((s) => ({ id: s.id, title: s.title })) })),
        };
      }, SNAPSHOT);
    },
  };
}
