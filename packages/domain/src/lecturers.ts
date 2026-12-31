import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { baAccount, branch, course, courseLecturer, lecturer, lecturerBranch, user } from "@workspace/db/schema";
import { writeAudit } from "./audit";
import { authorize, canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { assertStudentUsername, isUserIdentityConflict } from "./students";
import type { Db, Tx } from "./types";

const NAME_MAX = 100;
const QUALIFICATION_MAX = 200;
const BIO_MAX = 2000;

export type LecturerRecord = {
  id: string;
  fullName: string;
  qualification: string | null;
  bio: string | null;
  /** Switched on the lecturer's own screen, once they have a login. */
  portalEnabled: boolean;
  hasAccount: boolean;
  createdAt: Date;
  /** The branches the lecturer teaches at, limited to those the caller may see. */
  branches: { id: string; name: string }[];
  /** Courses the lecturer is assigned to that are not archived, in the branches the caller may see. */
  courseCount: number;
};

function fullName(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", "A lecturer needs a name.");
  if (v.length > NAME_MAX) throw new ServiceError("invalid_input", `A lecturer name is at most ${NAME_MAX} characters.`);
  return v;
}

/** Blank is "none". */
function optional(raw: string | null | undefined, max: number, what: string): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > max) throw new ServiceError("invalid_input", `${what} is at most ${max} characters.`);
  return v;
}

function branchList(raw: string[]): string[] {
  const ids = [...new Set(raw.map(canonicalUuid))];
  if (ids.length === 0) throw new ServiceError("invalid_input", "A lecturer teaches at one branch at least.");
  return ids;
}

/**
 * Lecturer profiles and the branches they teach at. Reading is open to every staff member, limited to lecturers who teach at a branch of their own
 * assignments unless one covers all branches (the built-in lecturer role grants nothing here, as everywhere else, A5); the branches and course counts
 * shown are limited the same way. Changing needs `lecturers.manage` as an all-branches role. A lecturer is never deleted (commissions and payouts refer
 * to the row). `grantLogin` gives a lecturer their login; the portal switch itself is `setLecturerPortal` (access control), which needs that login.
 * A branch cannot be taken away while the lecturer has a course there that is not archived. (Nothing else reads `lecturer_branch` yet; assigning a
 * lecturer to a course should check it, and take the lecturer row lock first, when courses are connected.)
 */
export function createLecturerService(db: Db) {
  async function visibleIds(q: Db | Tx, actor: string): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see lecturers.");
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer");
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  /** The lecturers (all, or only those teaching in `scope`, or one `only`), with branches and counts limited to `scope`. */
  async function record(q: Db | Tx, scope: "all" | string[], only?: string): Promise<LecturerRecord[]> {
    if (scope !== "all" && scope.length === 0) return [];
    const inScope = scope === "all" ? undefined : inArray(lecturerBranch.branchId, scope);
    const rows = await q
      .select({ id: lecturer.id, fullName: lecturer.fullName, qualification: lecturer.qualification, bio: lecturer.bio, portalEnabled: lecturer.portalEnabled, userId: lecturer.userId, createdAt: lecturer.createdAt })
      .from(lecturer)
      .where(
        and(
          only ? eq(lecturer.id, only) : undefined,
          scope === "all" ? undefined : sql`EXISTS (SELECT 1 FROM ${lecturerBranch} WHERE ${lecturerBranch.lecturerId} = ${lecturer.id} AND ${inScope})`,
        ),
      )
      .orderBy(asc(lecturer.fullName), asc(lecturer.id));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const links = await q
      .select({ lecturerId: lecturerBranch.lecturerId, id: branch.id, name: branch.name })
      .from(lecturerBranch)
      .innerJoin(branch, eq(branch.id, lecturerBranch.branchId))
      .where(and(inArray(lecturerBranch.lecturerId, ids), inScope))
      .orderBy(asc(branch.name), asc(branch.id));
    const counts = await q
      .select({ lecturerId: courseLecturer.lecturerId, n: sql<number>`count(*)::int` })
      .from(courseLecturer)
      .innerJoin(course, eq(course.id, courseLecturer.courseId))
      .where(and(inArray(courseLecturer.lecturerId, ids), ne(course.status, "archived"), scope === "all" ? undefined : inArray(course.branchId, scope)))
      .groupBy(courseLecturer.lecturerId);
    const nOf = new Map(counts.map((c) => [c.lecturerId, c.n]));
    return rows.map(({ userId, ...r }) => ({
      ...r,
      hasAccount: userId !== null,
      branches: links.filter((l) => l.lecturerId === r.id).map((l) => ({ id: l.id, name: l.name })),
      courseCount: nOf.get(r.id) ?? 0,
    }));
  }

  async function requireBranches(tx: Tx, ids: string[]): Promise<void> {
    const found = await tx.select({ id: branch.id }).from(branch).where(inArray(branch.id, ids));
    if (found.length !== ids.length) throw new ServiceError("invalid_input", "One of those branches does not exist.");
  }

  return {
    /** The lecturers the caller may see, by name. */
    async list(input: { actor: string }): Promise<LecturerRecord[]> {
      const scope = await visibleIds(db, input.actor);
      return record(db, scope);
    },

    /** Whether the caller may add and edit lecturers (`lecturers.manage` as an all-branches role): the same test `create` and `update` make, for a screen to show or hide its controls. */
    async canManage(input: { actor: string }): Promise<boolean> {
      return authorize(db, input.actor, "lecturers.manage", { branchId: null });
    },

    async create(input: { actor: string; fullName: string; qualification?: string | null; bio?: string | null; branchIds: string[] }): Promise<LecturerRecord> {
      await requirePermission(db, input.actor, "lecturers.manage", { branchId: null });
      const n = fullName(input.fullName);
      const qualification = optional(input.qualification, QUALIFICATION_MAX, "A qualification");
      const bio = optional(input.bio, BIO_MAX, "A bio");
      const branchIds = branchList(input.branchIds);
      return db.transaction(async (tx) => {
        await requireBranches(tx, branchIds);
        const [row] = await tx.insert(lecturer).values({ fullName: n, qualification, bio }).returning({ id: lecturer.id });
        await tx.insert(lecturerBranch).values(branchIds.map((branchId) => ({ lecturerId: row!.id, branchId })));
        await writeAudit(tx, { actor: input.actor, action: "lecturer.create", entityType: "lecturer", entityId: row!.id, after: { fullName: n, qualification, bio, branchIds: [...branchIds].sort() } });
        return (await record(tx, "all", row!.id))[0]!;
      });
    },

    /** How the lecturer signs in, for whoever may manage lecturers. */
    async loginOf(input: { actor: string; lecturerId: string }): Promise<{ email: string | null; username: string | null; hasPassword: boolean } | null> {
      await requirePermission(db, input.actor, "lecturers.manage", { branchId: null });
      const [l] = await db.select({ userId: lecturer.userId }).from(lecturer).where(eq(lecturer.id, canonicalUuid(input.lecturerId)));
      if (!l) throw new ServiceError("not_found", "Lecturer not found.");
      if (!l.userId) return null;
      const [u] = await db.select({ email: user.email, username: user.username }).from(user).where(eq(user.id, l.userId));
      const [cred] = await db.select({ id: baAccount.id }).from(baAccount).where(and(eq(baAccount.userId, l.userId), eq(baAccount.providerId, "credential")));
      return { email: u!.email, username: u!.username, hasPassword: !!cred };
    },

    /**
     * Gives a lecturer their own login (an email, a username, or both), with no password yet. The same rules as a student's login. Refused when the
     * lecturer already has one or the email or username belongs to any other account: an existing account is never attached here.
     */
    async grantLogin(input: { actor: string; lecturerId: string; email?: string; username?: string }): Promise<void> {
      await requirePermission(db, input.actor, "lecturers.manage", { branchId: null });
      const email = input.email?.trim().toLowerCase() || null;
      const username = input.username?.trim() || null;
      if (!email && !username) throw new ServiceError("invalid_input", "Give an email or a username for the login.");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ServiceError("invalid_input", "Enter a valid email address.");
      if (username && username.length < 3) throw new ServiceError("invalid_input", "A username is at least 3 characters.");
      assertStudentUsername(username);
      const taken = () => new ServiceError("invalid_input", "That email or username is already used.");
      try {
        await db.transaction(async (tx) => {
          const [l] = await tx.select().from(lecturer).where(eq(lecturer.id, canonicalUuid(input.lecturerId))).for("update");
          if (!l) throw new ServiceError("not_found", "Lecturer not found.");
          if (l.userId) throw new ServiceError("invalid_input", "This lecturer already has a login.");
          const [clash] = await tx.select({ id: user.id }).from(user).where(or(email ? eq(user.email, email) : undefined, username ? eq(user.username, username) : undefined)).limit(1);
          if (clash) throw taken();
          const [u] = await tx.insert(user).values({ name: l.fullName, email, username }).returning({ id: user.id });
          await tx.update(lecturer).set({ userId: u!.id }).where(eq(lecturer.id, l.id));
          await writeAudit(tx, { actor: input.actor, action: "lecturer.grant_login", entityType: "lecturer", entityId: l.id, after: { userId: u!.id, email, username } });
        });
      } catch (e) {
        if (isUserIdentityConflict(e)) throw taken();
        throw e;
      }
    },

    /** Changes the profile or the branches. A field left out stays; blank clears a qualification or bio; `branchIds` replaces the set. */
    async update(input: { actor: string; lecturerId: string; fullName?: string; qualification?: string | null; bio?: string | null; branchIds?: string[] }): Promise<LecturerRecord> {
      await requirePermission(db, input.actor, "lecturers.manage", { branchId: null });
      const id = canonicalUuid(input.lecturerId);
      const n = input.fullName === undefined ? undefined : fullName(input.fullName);
      const qualification = input.qualification === undefined ? undefined : optional(input.qualification, QUALIFICATION_MAX, "A qualification");
      const bio = input.bio === undefined ? undefined : optional(input.bio, BIO_MAX, "A bio");
      const wanted = input.branchIds === undefined ? undefined : branchList(input.branchIds);
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(lecturer).where(eq(lecturer.id, id)).for("update");
        if (!before) throw new ServiceError("not_found", "Lecturer not found.");
        const current = (await tx.select({ id: lecturerBranch.branchId }).from(lecturerBranch).where(eq(lecturerBranch.lecturerId, id))).map((r) => r.id);
        let added: string[] = [];
        let removed: string[] = [];
        if (wanted) {
          await requireBranches(tx, wanted);
          added = wanted.filter((b) => !current.includes(b));
          removed = current.filter((b) => !wanted.includes(b));
          if (removed.length > 0) {
            const [busy] = await tx
              .select({ branchName: branch.name })
              .from(courseLecturer)
              .innerJoin(course, eq(course.id, courseLecturer.courseId))
              .innerJoin(branch, eq(branch.id, course.branchId))
              .where(and(eq(courseLecturer.lecturerId, id), inArray(course.branchId, removed), ne(course.status, "archived")))
              .limit(1);
            if (busy) throw new ServiceError("invalid_input", `This lecturer still has a course at ${busy.branchName}. Reassign or archive it before removing that branch.`);
          }
        }
        const change = {
          ...(n !== undefined && n !== before.fullName ? { fullName: n } : {}),
          ...(qualification !== undefined && qualification !== before.qualification ? { qualification } : {}),
          ...(bio !== undefined && bio !== before.bio ? { bio } : {}),
        };
        if (Object.keys(change).length > 0) await tx.update(lecturer).set(change).where(eq(lecturer.id, id));
        if (removed.length > 0) await tx.delete(lecturerBranch).where(and(eq(lecturerBranch.lecturerId, id), inArray(lecturerBranch.branchId, removed)));
        if (added.length > 0) await tx.insert(lecturerBranch).values(added.map((branchId) => ({ lecturerId: id, branchId })));
        if (Object.keys(change).length > 0 || added.length > 0 || removed.length > 0) {
          await writeAudit(tx, {
            actor: input.actor,
            action: "lecturer.update",
            entityType: "lecturer",
            entityId: id,
            before: { fullName: before.fullName, qualification: before.qualification, bio: before.bio, branchIds: [...current].sort() },
            after: {
              fullName: n ?? before.fullName,
              qualification: qualification === undefined ? before.qualification : qualification,
              bio: bio === undefined ? before.bio : bio,
              branchIds: [...(wanted ?? current)].sort(),
            },
          });
        }
        return (await record(tx, "all", id))[0]!;
      });
    },
  };
}

export type LecturerService = ReturnType<typeof createLecturerService>;
