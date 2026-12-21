/**
 * The admin Users & Roles screen: the users register, one user in full, the roles with their permissions, the permission catalogue, and the
 * writes of custom roles. Assigning and revoking a role, disabling a user and resetting two-step sign-in are in `authorization.ts` and `auth`.
 * Every call here is organization-wide: the routes need `roles.manage` as an all-branches assignment. Reads share one repeatable-read snapshot.
 */
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { branch, guardian, lecturer, permission, role, rolePermission, staffRoleAssignment, student, user } from "@workspace/db/schema";
import { isConstraintError, writeAudit } from "./audit";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db } from "./types";

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

export const USER_KINDS = ["staff", "lecturer", "student", "guardian"] as const;
export type UserKind = (typeof USER_KINDS)[number];

/** A role name is what `assignRole` looks a role up by, so it is a plain lower-case word with underscores. */
export const ROLE_NAME = /^[a-z][a-z0-9_]{1,49}$/;
const ROLE_DESCRIPTION_MAX = 300;

export interface UserRow {
  id: string;
  name: string;
  email: string | null;
  username: string | null;
  phone: string | null;
  status: string;
  lastLoginAt: Date | null;
  twoFactorEnabled: boolean;
  kinds: UserKind[];
  roleCount: number;
}

export function createAccessAdminService(db: Db) {
  /** The permission codes of a role, each checked to exist; an unknown code is a bad request, never silently dropped. */
  async function permissionIds(tx: Pick<Db, "select">, codes: string[]) {
    const unique = [...new Set(codes)];
    if (unique.length === 0) throw new ServiceError("invalid_input", "Choose at least one permission.");
    const rows = await tx.select({ id: permission.id, code: permission.code }).from(permission).where(inArray(permission.code, unique));
    const unknown = unique.filter((c) => !rows.some((r) => r.code === c));
    if (unknown.length > 0) throw new ServiceError("invalid_input", `Unknown permission: ${unknown[0]}.`);
    return rows;
  }

  return {
    /**
     * The users register. `kind` is what a user is linked to: staff (holds a role other than `lecturer`), lecturer, student or guardian; one user can be
     * several. The name comes from the user, else the linked lecturer, student or guardian.
     */
    async users(input: { search?: string; status?: "active" | "disabled"; kind?: UserKind; limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      // Drizzle writes a bare column name for a one-table select, which the correlated subqueries below would read as their own `id`.
      const uid = sql.raw('"user"."id"');
      const isStaff = sql<boolean>`EXISTS (SELECT 1 FROM ${staffRoleAssignment} sra JOIN ${role} r ON r.id = sra.role_id WHERE sra.user_id = ${uid} AND r.name <> 'lecturer')`;
      const isLecturer = sql<boolean>`EXISTS (SELECT 1 FROM ${lecturer} l WHERE l.user_id = ${uid})`;
      const isStudent = sql<boolean>`EXISTS (SELECT 1 FROM ${student} s WHERE s.user_id = ${uid})`;
      const isGuardian = sql<boolean>`EXISTS (SELECT 1 FROM ${guardian} g WHERE g.user_id = ${uid})`;
      const displayName = sql<string>`COALESCE(NULLIF(${user.name}, ''), (SELECT full_name FROM ${lecturer} l WHERE l.user_id = ${uid}), (SELECT full_name FROM ${student} s WHERE s.user_id = ${uid}), (SELECT full_name FROM ${guardian} g WHERE g.user_id = ${uid}), ${user.email}, ${user.username}, '')`;
      const where: (SQL | undefined)[] = [];
      if (input.status) where.push(eq(user.status, input.status));
      if (input.kind === "staff") where.push(isStaff);
      if (input.kind === "lecturer") where.push(isLecturer);
      if (input.kind === "student") where.push(isStudent);
      if (input.kind === "guardian") where.push(isGuardian);
      const search = input.search?.trim();
      if (search) {
        const like = `%${likeEscape(search)}%`;
        where.push(sql`(${displayName} ILIKE ${like} ESCAPE '\\' OR ${user.email} ILIKE ${like} ESCAPE '\\' OR ${user.username} ILIKE ${like} ESCAPE '\\' OR ${user.phone} ILIKE ${like} ESCAPE '\\')`);
      }
      const cond = and(...where);
      return db.transaction(async (tx) => {
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(user).where(cond);
        const rows = await tx
          .select({
            id: user.id,
            name: displayName,
            email: user.email,
            username: user.username,
            phone: user.phone,
            status: user.status,
            lastLoginAt: user.lastLoginAt,
            twoFactorEnabled: user.twoFactorEnabled,
            staff: isStaff,
            lecturer: isLecturer,
            student: isStudent,
            guardian: isGuardian,
            roleCount: sql<number>`(SELECT count(*)::int FROM ${staffRoleAssignment} sra WHERE sra.user_id = ${uid})`,
          })
          .from(user)
          .where(cond)
          .orderBy(asc(displayName), asc(user.id))
          .limit(limit)
          .offset(offset);
        const users: UserRow[] = rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          username: r.username,
          phone: r.phone,
          status: r.status,
          lastLoginAt: r.lastLoginAt,
          twoFactorEnabled: r.twoFactorEnabled === true,
          kinds: USER_KINDS.filter((k) => r[k]),
          roleCount: r.roleCount,
        }));
        return { users, total: n };
      }, SNAPSHOT);
    },

    /** One user in full: sign-in facts, the lecturer, student and guardian records linked to the login, and every role assignment with its branch. */
    async user(input: { id: string }) {
      return db.transaction(async (tx) => {
        const [u] = await tx.select().from(user).where(eq(user.id, input.id));
        if (!u) throw new ServiceError("not_found", "User not found.");
        const [lecs, studs, guards, assignments] = await Promise.all([
          tx.select({ id: lecturer.id, label: lecturer.fullName }).from(lecturer).where(eq(lecturer.userId, u.id)),
          tx.select({ id: student.id, label: student.fullName, hint: student.studentNo }).from(student).where(eq(student.userId, u.id)),
          tx.select({ id: guardian.id, label: guardian.fullName }).from(guardian).where(eq(guardian.userId, u.id)),
          tx
            .select({ id: staffRoleAssignment.id, role: role.name, roleId: role.id, branchId: staffRoleAssignment.branchId, branchName: branch.name })
            .from(staffRoleAssignment)
            .innerJoin(role, eq(role.id, staffRoleAssignment.roleId))
            .leftJoin(branch, eq(branch.id, staffRoleAssignment.branchId))
            .where(eq(staffRoleAssignment.userId, u.id))
            .orderBy(asc(role.name), asc(branch.name), asc(staffRoleAssignment.id)),
        ]);
        const profiles = [
          ...lecs.map((p) => ({ kind: "lecturer" as const, id: p.id, label: p.label, hint: null as string | null })),
          ...studs.map((p) => ({ kind: "student" as const, id: p.id, label: p.label, hint: p.hint as string | null })),
          ...guards.map((p) => ({ kind: "guardian" as const, id: p.id, label: p.label, hint: null as string | null })),
        ];
        return {
          user: {
            id: u.id,
            name: u.name || profiles[0]?.label || u.email || u.username || "",
            email: u.email,
            username: u.username,
            phone: u.phone,
            status: u.status,
            lastLoginAt: u.lastLoginAt,
            createdAt: u.createdAt,
            twoFactorEnabled: u.twoFactorEnabled === true,
          },
          profiles,
          assignments: assignments.map((a) => ({ id: a.id, role: a.role, roleId: a.roleId, branchId: a.branchId, branchName: a.branchId ? (a.branchName ?? "") : null })),
        };
      }, SNAPSHOT);
    },

    /** Every role with its permission codes and how many users hold it (a user with the role in two branches counts once). */
    async roles() {
      return db.transaction(async (tx) => {
        const roles = await tx.select().from(role).orderBy(asc(role.name));
        const perms = await tx.select({ roleId: rolePermission.roleId, code: permission.code }).from(rolePermission).innerJoin(permission, eq(permission.id, rolePermission.permissionId)).orderBy(asc(permission.code));
        const holders = await tx
          .select({ roleId: staffRoleAssignment.roleId, n: sql<number>`count(DISTINCT ${staffRoleAssignment.userId})::int` })
          .from(staffRoleAssignment)
          .groupBy(staffRoleAssignment.roleId);
        return {
          roles: roles.map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            isSystem: r.isSystem,
            permissionCodes: perms.filter((p) => p.roleId === r.id).map((p) => p.code),
            holders: holders.find((h) => h.roleId === r.id)?.n ?? 0,
          })),
        };
      }, SNAPSHOT);
    },

    /** The permission catalogue, each code with the names of the roles that hold it. */
    async permissions() {
      return db.transaction(async (tx) => {
        const perms = await tx.select().from(permission).orderBy(asc(permission.code));
        const links = await tx.select({ code: permission.code, role: role.name }).from(rolePermission).innerJoin(permission, eq(permission.id, rolePermission.permissionId)).innerJoin(role, eq(role.id, rolePermission.roleId)).orderBy(asc(role.name));
        return { permissions: perms.map((p) => ({ code: p.code, description: p.description, roles: links.filter((l) => l.code === p.code).map((l) => l.role) })) };
      }, SNAPSHOT);
    },

    /** Adds a custom role. The name is unique and fixed (it cannot be renamed); every permission code must exist. Audited (J3). */
    async createRole(input: { name: string; description?: string | null; permissionCodes: string[]; actor: string }) {
      const name = input.name.trim();
      if (!ROLE_NAME.test(name)) throw new ServiceError("invalid_input", "A role name is 2 to 50 lower-case letters, digits or underscores, starting with a letter.");
      const description = input.description?.trim() || null;
      if (description && description.length > ROLE_DESCRIPTION_MAX) throw new ServiceError("invalid_input", `Keep the description within ${ROLE_DESCRIPTION_MAX} characters.`);
      return db.transaction(async (tx) => {
        const perms = await permissionIds(tx, input.permissionCodes);
        const [dup] = await tx.select({ id: role.id }).from(role).where(eq(role.name, name));
        if (dup) throw new ServiceError("role_exists", "A role with that name exists.");
        // Two requests can both pass the check above; the unique index decides, and the loser gets the same answer.
        let row: { id: string } | undefined;
        try {
          [row] = await tx.insert(role).values({ name, description, isSystem: false }).returning({ id: role.id });
        } catch (e) {
          if (isConstraintError(e, "role_name_unique", "23505")) throw new ServiceError("role_exists", "A role with that name exists.");
          throw e;
        }
        await tx.insert(rolePermission).values(perms.map((p) => ({ roleId: row!.id, permissionId: p.id })));
        await writeAudit(tx, { actor: input.actor, action: "role.create", entityType: "role", entityId: row!.id, after: { name, description, permissions: perms.map((p) => p.code).sort() } });
        return { id: row!.id };
      });
    },

    /** Replaces a custom role's description and permissions. A built-in role cannot be changed. Audited (J3) with what was added and removed. */
    async updateRole(input: { roleId: string; description?: string | null; permissionCodes: string[]; basePermissionCodes?: string[]; actor: string }) {
      const description = input.description?.trim() || null;
      if (description && description.length > ROLE_DESCRIPTION_MAX) throw new ServiceError("invalid_input", `Keep the description within ${ROLE_DESCRIPTION_MAX} characters.`);
      return db.transaction(async (tx) => {
        const [r] = await tx.select().from(role).where(eq(role.id, input.roleId)).for("update");
        if (!r) throw new ServiceError("not_found", "Role not found.");
        if (r.isSystem) throw new ServiceError("forbidden", "A built-in role cannot be changed.");
        const next = await permissionIds(tx, input.permissionCodes);
        const before = (await tx.select({ code: permission.code }).from(rolePermission).innerJoin(permission, eq(permission.id, rolePermission.permissionId)).where(eq(rolePermission.roleId, r.id))).map((x) => x.code);
        // The editor says which permissions it loaded; if someone changed them since, its draft could undo that change.
        if (input.basePermissionCodes && !sameCodes(input.basePermissionCodes, before)) {
          throw new ServiceError("role_changed", "This role was changed by someone else. Reload it and make your change again.");
        }
        await tx.delete(rolePermission).where(eq(rolePermission.roleId, r.id));
        await tx.insert(rolePermission).values(next.map((p) => ({ roleId: r.id, permissionId: p.id })));
        await tx.update(role).set({ description }).where(eq(role.id, r.id));
        const after = next.map((p) => p.code);
        await writeAudit(tx, {
          actor: input.actor,
          action: "role.update",
          entityType: "role",
          entityId: r.id,
          before: { name: r.name, description: r.description, permissions: [...before].sort() },
          after: { name: r.name, description, permissions: [...after].sort(), added: after.filter((c) => !before.includes(c)).sort(), removed: before.filter((c) => !after.includes(c)).sort() },
        });
        return { id: r.id };
      });
    },

    /** Deletes a custom role nobody holds. A built-in role, or one that is still assigned, stays. Audited (J3). */
    async deleteRole(input: { roleId: string; actor: string }) {
      return db.transaction(async (tx) => {
        const [r] = await tx.select().from(role).where(eq(role.id, input.roleId)).for("update");
        if (!r) throw new ServiceError("not_found", "Role not found.");
        if (r.isSystem) throw new ServiceError("forbidden", "A built-in role cannot be deleted.");
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(staffRoleAssignment).where(eq(staffRoleAssignment.roleId, r.id));
        if (n > 0) throw new ServiceError("role_in_use", "Take the role away from everyone who holds it first.");
        const before = (await tx.select({ code: permission.code }).from(rolePermission).innerJoin(permission, eq(permission.id, rolePermission.permissionId)).where(eq(rolePermission.roleId, r.id))).map((x) => x.code);
        await tx.delete(rolePermission).where(eq(rolePermission.roleId, r.id));
        await tx.delete(role).where(eq(role.id, r.id));
        await writeAudit(tx, { actor: input.actor, action: "role.delete", entityType: "role", entityId: r.id, before: { name: r.name, description: r.description, permissions: [...before].sort() } });
        return { id: r.id };
      });
    },
  };
}
function sameCodes(a: string[], b: string[]): boolean {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((c, i) => c === y[i]);
}
export type AccessAdminService = ReturnType<typeof createAccessAdminService>;
