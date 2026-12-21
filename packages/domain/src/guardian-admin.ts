import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { branch, guardian, lecturer, staffRoleAssignment, student, studentBranch, studentGuardian, user } from "@workspace/db/schema";
import { branchScope, canonicalUuid, guardianInScope } from "./authorization";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { normalizeSriLankaPhone } from "./notifications";
import { type Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export const GUARDIAN_LINK_FILTERS = ["linked", "unlinked"] as const;
export const GUARDIAN_LOGIN_FILTERS = ["with", "without"] as const;

export interface GuardianListRow {
  id: string;
  fullName: string;
  phone: string | null;
  portalEnabled: boolean;
  hasLogin: boolean;
  lastLoginAt: Date | null;
  /** Children the viewer may see, and how many more exist in branches the viewer has no access to. */
  studentCount: number;
  hiddenStudents: number;
  students: { id: string; studentNo: string; fullName: string }[];
}

/**
 * Reads for the admin Guardians screen. Everything needs `guardians.manage`; the viewer sees a guardian only when one of the guardian's children is in a
 * branch the viewer manages (an all-branches role sees everyone, including a guardian with no child), and only the children in those branches are listed.
 * NIC and email are returned by the detail read only, which already needs the permission that edits them; the list never carries them.
 */
export function createGuardianAdminService(db: Db) {
  async function scopeOf(actor: string, q: Parameters<typeof branchScope>[0] = db): Promise<"all" | string[]> {
    const scope = await branchScope(q, actor, "guardians.manage");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You may not do this (guardians.manage).");
    return scope;
  }

  const hasChildIn = (guardianId: SQL | string, branchIds: string[]) =>
    sql`EXISTS (SELECT 1 FROM ${studentGuardian} sg JOIN ${studentBranch} sb ON sb.student_id = sg.student_id WHERE sg.guardian_id = ${guardianId} AND sb.branch_id IN (${sql.join(branchIds.map((b) => sql`${b}::uuid`), sql`, `)}))`;

  /** The children of the given guardians that the viewer may see, with the branches (of the viewer's scope) each is in. */
  async function visibleLinks(q: Db | Parameters<Parameters<Db["transaction"]>[0]>[0], guardianIds: string[], scope: "all" | string[]) {
    if (guardianIds.length === 0) return [];
    const rows = await q
      .select({
        guardianId: studentGuardian.guardianId,
        studentId: student.id,
        studentNo: student.studentNo,
        fullName: student.fullName,
        status: student.status,
        relationship: studentGuardian.relationship,
        isPrimary: studentGuardian.isPrimary,
      })
      .from(studentGuardian)
      .innerJoin(student, eq(student.id, studentGuardian.studentId))
      .where(
        and(
          inArray(studentGuardian.guardianId, guardianIds),
          scope === "all" ? undefined : sql`EXISTS (SELECT 1 FROM ${studentBranch} sb WHERE sb.student_id = ${student.id} AND sb.branch_id IN (${sql.join(scope.map((b) => sql`${b}::uuid`), sql`, `)}))`,
        ),
      )
      .orderBy(asc(student.fullName), asc(student.id));
    return rows;
  }

  return {
    async list(input: { actor: string; search?: string; branchId?: string; link?: (typeof GUARDIAN_LINK_FILTERS)[number]; login?: (typeof GUARDIAN_LOGIN_FILTERS)[number]; limit?: number; offset?: number }) {
      const scope = await scopeOf(input.actor);
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      const empty = { guardians: [] as GuardianListRow[], total: 0 };
      // A branch filter outside the viewer's branches would tell them where a guardian's other children are.
      const branchId = input.branchId ? canonicalUuid(input.branchId) : undefined;
      if (branchId && scope !== "all" && !scope.includes(branchId)) return empty;
      const where: (SQL | undefined)[] = [];
      if (scope !== "all") where.push(hasChildIn(sql.raw('"guardian"."id"'), scope));
      if (branchId) where.push(hasChildIn(sql.raw('"guardian"."id"'), [branchId]));
      if (input.link === "linked") where.push(sql`EXISTS (SELECT 1 FROM ${studentGuardian} sg WHERE sg.guardian_id = "guardian"."id")`);
      if (input.link === "unlinked") where.push(sql`NOT EXISTS (SELECT 1 FROM ${studentGuardian} sg WHERE sg.guardian_id = "guardian"."id")`);
      if (input.login === "with") where.push(sql`${guardian.userId} IS NOT NULL`);
      if (input.login === "without") where.push(sql`${guardian.userId} IS NULL`);
      const search = input.search?.trim();
      if (search) {
        const like = `%${likeEscape(search)}%`;
        // A phone pasted as it is shown ("077 123 4567", "+94 77 123 4567") matches the stored number: digits against digits, and a full number by its last nine.
        // Only a search written like a number is read as one; "100%" or "Anula 5" stay plain text searches.
        const phoneLike = /^[\d\s+\-().]+$/.test(search);
        const digits = phoneLike ? search.replace(/\D/g, "") : "";
        const full = phoneLike ? normalizeSriLankaPhone(search) : null;
        const stored = sql`regexp_replace(coalesce(${guardian.phone}, ''), '[^0-9]', '', 'g')`;
        const phoneAlso: SQL[] = [];
        if (digits.length >= 3) phoneAlso.push(sql`${stored} LIKE ${`%${digits}%`}`);
        if (full) phoneAlso.push(sql`right(${stored}, 9) = ${full.slice(-9)}`);
        where.push(sql`(${guardian.fullName} ILIKE ${like} ESCAPE '\\' OR ${guardian.phone} ILIKE ${like} ESCAPE '\\'${phoneAlso.length ? sql` OR ${sql.join(phoneAlso, sql` OR `)}` : sql``})`);
      }
      const cond = and(...where);
      return db.transaction(async (tx) => {
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(guardian).where(cond);
        const rows = await tx
          .select({ id: guardian.id, fullName: guardian.fullName, phone: guardian.phone, portalEnabled: guardian.portalEnabled, userId: guardian.userId, lastLoginAt: user.lastLoginAt, total: sql<number>`(SELECT count(*)::int FROM ${studentGuardian} sg WHERE sg.guardian_id = "guardian"."id")` })
          .from(guardian)
          .leftJoin(user, eq(user.id, guardian.userId))
          .where(cond)
          .orderBy(asc(guardian.fullName), asc(guardian.id))
          .limit(limit)
          .offset(offset);
        const links = await visibleLinks(tx, rows.map((r) => r.id), scope);
        const guardians: GuardianListRow[] = rows.map((r) => {
          const mine = links.filter((l) => l.guardianId === r.id);
          return {
            id: r.id,
            fullName: r.fullName,
            phone: r.phone,
            portalEnabled: r.portalEnabled,
            hasLogin: r.userId !== null,
            lastLoginAt: r.lastLoginAt,
            studentCount: mine.length,
            hiddenStudents: r.total - mine.length,
            students: mine.slice(0, 3).map((l) => ({ id: l.studentId, studentNo: l.studentNo, fullName: l.fullName })),
          };
        });
        return { guardians, total: n };
      }, SNAPSHOT);
    },

    /** One guardian in full, with the children the viewer may see. */
    async detail(input: { actor: string; id: string }) {
      // The access check and the detail are read in one snapshot, so a link removed in between cannot leave a record the viewer no longer qualifies for.
      return db.transaction(async (tx) => {
        const scope = await scopeOf(input.actor, tx);
        const [g] = await tx.select({ id: guardian.id }).from(guardian).where(eq(guardian.id, input.id));
        if (!g) throw new ServiceError("not_found", "Guardian not found.");
        if (!(await guardianInScope(tx, input.actor, input.id))) throw new ServiceError("forbidden", "You may not do this (guardians.manage).");
        const [r] = await tx
          .select({
            id: guardian.id,
            fullName: guardian.fullName,
            phone: guardian.phone,
            address: guardian.address,
            nic: guardian.nic,
            email: guardian.email,
            portalEnabled: guardian.portalEnabled,
            createdAt: guardian.createdAt,
            userId: guardian.userId,
            username: user.username,
            userStatus: user.status,
            lastLoginAt: user.lastLoginAt,
            total: sql<number>`(SELECT count(*)::int FROM ${studentGuardian} sg WHERE sg.guardian_id = "guardian"."id")`,
          })
          .from(guardian)
          .leftJoin(user, eq(user.id, guardian.userId))
          .where(eq(guardian.id, input.id));
        if (!r) throw new ServiceError("not_found", "Guardian not found.");
        const links = await visibleLinks(tx, [r.id], scope);
        const branchRows =
          links.length === 0
            ? []
            : await tx
                .select({ studentId: studentBranch.studentId, name: branch.name })
                .from(studentBranch)
                .innerJoin(branch, eq(branch.id, studentBranch.branchId))
                .where(and(inArray(studentBranch.studentId, links.map((l) => l.studentId)), scope === "all" ? undefined : inArray(studentBranch.branchId, scope)))
                .orderBy(asc(branch.name));
        // The same login can also be staff, a lecturer or a student; a password reset is refused for it, so the screen says so up front.
        let sharedLogin = false;
        if (r.userId) {
          const [staff] = await tx.select({ id: staffRoleAssignment.id }).from(staffRoleAssignment).where(eq(staffRoleAssignment.userId, r.userId)).limit(1);
          const [lec] = await tx.select({ id: lecturer.id }).from(lecturer).where(eq(lecturer.userId, r.userId)).limit(1);
          sharedLogin = !!staff || !!lec;
        }
        return {
          guardian: {
            id: r.id,
            fullName: r.fullName,
            phone: r.phone,
            address: r.address,
            nic: r.nic,
            email: r.email,
            portalEnabled: r.portalEnabled,
            createdAt: r.createdAt,
          },
          login: { hasLogin: r.userId !== null, username: r.username, status: r.userStatus, lastLoginAt: r.lastLoginAt, sharedWithStaff: sharedLogin },
          students: links.map((l) => ({
            id: l.studentId,
            studentNo: l.studentNo,
            fullName: l.fullName,
            status: l.status,
            relationship: l.relationship,
            isPrimary: l.isPrimary,
            branches: branchRows.filter((b) => b.studentId === l.studentId).map((b) => b.name),
          })),
          hiddenStudents: r.total - links.length,
        };
      }, SNAPSHOT);
    },
  };
}

export type GuardianAdminService = ReturnType<typeof createGuardianAdminService>;
