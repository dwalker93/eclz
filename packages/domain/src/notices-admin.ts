import { and, asc, desc, eq, gt, ilike, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { branch, course, gradeLevel, notice, noticeTarget, organization, role, student, studentBranch, user } from "@workspace/db/schema";
import { branchScope, canonicalUuid } from "./authorization";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db, type Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export const NOTICE_STATES = ["published", "scheduled", "expired"] as const;
export type NoticeState = (typeof NOTICE_STATES)[number];
export type NoticeAudienceType = "all" | "role" | "course" | "grade" | "student";

export type NoticeFilters = {
  search?: string;
  state?: NoticeState;
  /** A branch id, or `global` for notices that belong to no branch. */
  branch?: string;
  /** Notices with at least one target of this kind. */
  audience?: NoticeAudienceType;
};

const authorName = sql<string>`COALESCE(NULLIF(${user.name}, ''), ${user.email}, ${user.username}, '')`;

/** Expiry is exclusive and publishing inclusive, as the student and staff feeds decide it. */
const inState = (state: NoticeState, at: Date): SQL | undefined =>
  state === "scheduled"
    ? gt(notice.publishedAt, at)
    : state === "expired"
      ? and(lte(notice.publishedAt, at), lte(notice.expiresAt, at))
      : and(lte(notice.publishedAt, at), or(isNull(notice.expiresAt), gt(notice.expiresAt, at)));

/** Reads of the admin Notices screen. Everything is limited to the branches where the actor holds `notices.manage`, as writing is. */
export function createNoticeAdminService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  async function scopeOf(actor: string) {
    const scope = await branchScope(db, actor, "notices.manage");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the notices.manage permission.");
    return scope;
  }
  const inScope = (scope: "all" | string[]) => (scope === "all" ? undefined : inArray(notice.branchId, scope));

  async function targetsWithLabels(tx: Tx, noticeIds: string[]) {
    const byNotice = new Map<string, { type: NoticeAudienceType; id: string | null; label: string }[]>();
    if (noticeIds.length === 0) return byNotice;
    const rows = await tx
      .select({
        noticeId: noticeTarget.noticeId,
        type: noticeTarget.targetType,
        id: noticeTarget.targetId,
        label: sql<string | null>`COALESCE(${role.name}, ${course.name}, ${gradeLevel.name}, ${student.fullName} || ' · ' || ${student.studentNo})`,
      })
      .from(noticeTarget)
      .leftJoin(role, eq(role.id, noticeTarget.targetId))
      .leftJoin(course, eq(course.id, noticeTarget.targetId))
      .leftJoin(gradeLevel, eq(gradeLevel.id, noticeTarget.targetId))
      .leftJoin(student, eq(student.id, noticeTarget.targetId))
      .where(inArray(noticeTarget.noticeId, noticeIds))
      .orderBy(asc(noticeTarget.targetType), sql`4`, asc(noticeTarget.id));
    for (const r of rows) {
      const list = byNotice.get(r.noticeId) ?? [];
      const type = r.type as NoticeAudienceType;
      // A removed role, course or student leaves its target behind; it is named as gone rather than dropped.
      list.push({ type, id: r.id, label: type === "all" ? "Everyone" : (r.label ?? "Removed record") });
      byNotice.set(r.noticeId, list);
    }
    return byNotice;
  }

  function searchCondition(text: string): SQL | undefined {
    const like = `%${likeEscape(text)}%`;
    return or(
      ilike(notice.title, like),
      ilike(notice.body, like),
      sql`${authorName} ILIKE ${like}`,
      ilike(branch.name, like),
      sql`EXISTS (
        SELECT 1 FROM ${noticeTarget}
        LEFT JOIN ${role} ON ${role.id} = ${noticeTarget.targetId}
        LEFT JOIN ${course} ON ${course.id} = ${noticeTarget.targetId}
        LEFT JOIN ${gradeLevel} ON ${gradeLevel.id} = ${noticeTarget.targetId}
        LEFT JOIN ${student} ON ${student.id} = ${noticeTarget.targetId}
        WHERE ${noticeTarget.noticeId} = ${notice.id}
          AND concat_ws(' ', ${role.name}, ${course.name}, ${gradeLevel.name}, ${student.fullName}, ${student.studentNo}) ILIKE ${like}
      )`,
    );
  }

  return {
    /** One page of notices, newest publish time first, with the totals of everything the actor can see (filters aside). */
    async list(input: NoticeFilters & { actor: string; limit?: number; offset?: number }) {
      const scope = await scopeOf(input.actor);
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      const at = now();
      const search = input.search?.trim();
      const cond = and(
        inScope(scope),
        input.state ? inState(input.state, at) : undefined,
        input.branch === undefined ? undefined : input.branch === "global" ? isNull(notice.branchId) : eq(notice.branchId, canonicalUuid(input.branch)),
        input.audience ? sql`EXISTS (SELECT 1 FROM ${noticeTarget} WHERE ${noticeTarget.noticeId} = ${notice.id} AND ${noticeTarget.targetType} = ${input.audience})` : undefined,
        search ? searchCondition(search) : undefined,
      );
      return db.transaction(async (tx) => {
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(notice).innerJoin(user, eq(user.id, notice.authorId)).leftJoin(branch, eq(branch.id, notice.branchId)).where(cond);
        const rows = await tx
          .select({
            id: notice.id,
            title: notice.title,
            body: notice.body,
            branchId: notice.branchId,
            branchName: branch.name,
            authorName,
            publishedAt: notice.publishedAt,
            expiresAt: notice.expiresAt,
          })
          .from(notice)
          .innerJoin(user, eq(user.id, notice.authorId))
          .leftJoin(branch, eq(branch.id, notice.branchId))
          .where(cond)
          .orderBy(desc(notice.publishedAt), desc(notice.id))
          .limit(limit)
          .offset(offset);
        const targets = await targetsWithLabels(tx, rows.map((r) => r.id));
        const count = (state: NoticeState) => sql<number>`count(*) FILTER (WHERE ${inState(state, at)})::int`;
        const [counts = { published: 0, scheduled: 0, expired: 0 }] = await tx
          .select({ published: count("published"), scheduled: count("scheduled"), expired: count("expired") })
          .from(notice)
          .where(inScope(scope));
        return {
          notices: rows.map((r) => ({
            ...r,
            state: (r.publishedAt > at ? "scheduled" : r.expiresAt && r.expiresAt <= at ? "expired" : "published") as NoticeState,
            targets: targets.get(r.id) ?? [],
          })),
          total: n,
          counts,
        };
      }, SNAPSHOT);
    },

    /** What the form and the filters offer: the actor's branches and their classes, grades, roles and the organization's timezone. */
    async choices(input: { actor: string }) {
      const scope = await scopeOf(input.actor);
      return db.transaction(async (tx) => {
        const [org] = await tx.select({ timezone: organization.timezone }).from(organization).limit(1);
        const branches = await tx
          .select({ id: branch.id, name: branch.name, isActive: branch.isActive })
          .from(branch)
          .where(scope === "all" ? undefined : inArray(branch.id, scope))
          .orderBy(asc(branch.name), asc(branch.id));
        const courses = await tx
          .select({ id: course.id, name: course.name, branchId: course.branchId })
          .from(course)
          .where(and(ne(course.status, "archived"), scope === "all" ? undefined : inArray(course.branchId, scope)))
          .orderBy(asc(course.name), asc(course.id));
        const grades = await tx.select({ id: gradeLevel.id, name: gradeLevel.name }).from(gradeLevel).orderBy(asc(gradeLevel.ordinal));
        const roles = await tx.select({ id: role.id, name: role.name }).from(role).orderBy(asc(role.name));
        return { timezone: org?.timezone ?? "UTC", allBranches: scope === "all", branches, courses, grades, roles };
      }, SNAPSHOT);
    },

    /** Students a notice of this branch (null: all branches) can name, by name or number. */
    async students(input: { actor: string; branchId: string | null; search: string }) {
      const scope = await scopeOf(input.actor);
      const branchId = input.branchId ? canonicalUuid(input.branchId) : null;
      if (scope !== "all" && (!branchId || !scope.includes(branchId))) throw new ServiceError("forbidden", "You cannot write notices for that branch.");
      const search = input.search.trim();
      if (search.length < 2) return [];
      const like = `%${likeEscape(search)}%`;
      return db
        .select({ id: student.id, name: student.fullName, studentNo: student.studentNo })
        .from(student)
        .where(
          and(
            or(ilike(student.fullName, like), ilike(student.studentNo, like)),
            branchId ? sql`EXISTS (SELECT 1 FROM ${studentBranch} WHERE ${studentBranch.studentId} = ${student.id} AND ${studentBranch.branchId} = ${branchId})` : undefined,
          ),
        )
        .orderBy(asc(student.fullName), asc(student.id))
        .limit(20);
    },
  };
}

export type NoticeAdminService = ReturnType<typeof createNoticeAdminService>;
