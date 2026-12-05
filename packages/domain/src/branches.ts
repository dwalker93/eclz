import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { bankAccount, branch, course, student, studentBranch } from "@workspace/db/schema";
import { isConstraintError, writeAudit } from "./audit";
import { canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";
import type { Db, Tx } from "./types";

const NAME_MAX = 100;
const ADDRESS_MAX = 300;
const PHONE_MAX = 30;

export type BranchRecord = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  /** Active students with a membership in this branch. */
  studentCount: number;
  /** Courses of this branch that are not archived. */
  courseCount: number;
  /** Active bank accounts of this branch. */
  bankAccountCount: number;
};

function name(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", "A branch needs a name.");
  if (v.length > NAME_MAX) throw new ServiceError("invalid_input", `A branch name is at most ${NAME_MAX} characters.`);
  return v;
}

/** Blank is "none". */
function optional(raw: string | null | undefined, max: number, what: string): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > max) throw new ServiceError("invalid_input", `${what} is at most ${max} characters.`);
  return v;
}

function phone(raw: string | null | undefined): string | null {
  const v = optional(raw, PHONE_MAX, "A phone number");
  if (v !== null && !/^[+\d][\d\s()\-]*$/.test(v)) throw new ServiceError("invalid_input", "A phone number has digits, spaces and + ( ) - only.");
  return v;
}

/**
 * Branches (the places the institute teaches at). Changing them is an organization-wide action, so it needs `branches.manage` as an all-branches
 * role. Reading is open to every staff member, limited to the branches of their own assignments unless one of them covers all branches, so a
 * pick-list never shows a branch the person has nothing to do with. Exactly one branch is the default (a partial unique index backs this); a branch
 * is never deleted (students, courses and bank accounts refer to it), and there is no deactivation yet: no service reads `is_active`, so the flag
 * would promise something nothing enforces.
 */
export function createBranchService(db: Db) {
  async function visibleIds(q: Db | Tx, actor: string): Promise<"all" | string[]> {
    const identity = await resolveIdentity(q, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see branches.");
    // The built-in lecturer role grants nothing here, as everywhere else (A5).
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer");
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  async function record(q: Db | Tx, ids?: string[]): Promise<BranchRecord[]> {
    if (ids && ids.length === 0) return [];
    const rows = await q
      .select({ id: branch.id, name: branch.name, address: branch.address, phone: branch.phone, isDefault: branch.isDefault, isActive: branch.isActive, createdAt: branch.createdAt })
      .from(branch)
      .where(ids ? inArray(branch.id, ids) : undefined)
      .orderBy(asc(branch.name), asc(branch.id));
    if (rows.length === 0) return [];
    const of = rows.map((r) => r.id);
    const students = await q
      .select({ branchId: studentBranch.branchId, n: sql<number>`count(*)::int` })
      .from(studentBranch)
      .innerJoin(student, eq(student.id, studentBranch.studentId))
      .where(and(inArray(studentBranch.branchId, of), eq(student.status, "active")))
      .groupBy(studentBranch.branchId);
    const courses = await q
      .select({ branchId: course.branchId, n: sql<number>`count(*)::int` })
      .from(course)
      .where(and(inArray(course.branchId, of), ne(course.status, "archived")))
      .groupBy(course.branchId);
    const accounts = await q
      .select({ branchId: bankAccount.branchId, n: sql<number>`count(*)::int` })
      .from(bankAccount)
      .where(and(inArray(bankAccount.branchId, of), eq(bankAccount.isActive, true)))
      .groupBy(bankAccount.branchId);
    const by = (list: { branchId: string; n: number }[]) => new Map(list.map((r) => [r.branchId, r.n]));
    const [s1, c1, b1] = [by(students), by(courses), by(accounts)];
    return rows.map((r) => ({ ...r, studentCount: s1.get(r.id) ?? 0, courseCount: c1.get(r.id) ?? 0, bankAccountCount: b1.get(r.id) ?? 0 }));
  }

  async function nameTaken(tx: Tx, wanted: string, exceptId?: string): Promise<boolean> {
    const [clash] = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(and(sql`lower(${branch.name}) = lower(${wanted})`, exceptId ? ne(branch.id, exceptId) : undefined))
      .limit(1);
    return !!clash;
  }

  const TAKEN = "Another branch already has that name.";

  /**
   * One change to the branch directory at a time (names and the default). The name check and the choice of the default read rows that the other change
   * is about to write, and with no row to lock (no default yet, or a name nobody has) row locks cannot serialize them. Held to commit.
   */
  const serialize = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(7004)`);

  return {
    /** The branches the caller may see, by name, with the counts the directory shows. */
    async list(input: { actor: string }): Promise<BranchRecord[]> {
      const scope = await visibleIds(db, input.actor);
      return record(db, scope === "all" ? undefined : scope);
    },

    async create(input: { actor: string; name: string; address?: string | null; phone?: string | null; isDefault?: boolean }): Promise<BranchRecord> {
      await requirePermission(db, input.actor, "branches.manage", { branchId: null });
      const n = name(input.name);
      const address = optional(input.address, ADDRESS_MAX, "An address");
      const tel = phone(input.phone);
      try {
        return await db.transaction(async (tx) => {
          await serialize(tx);
          const org = await loadOrganization(tx);
          if (await nameTaken(tx, n)) throw new ServiceError("invalid_input", TAKEN);
          // A new default replaces the old one in the same transaction; the old one is cleared first because only one row may be the default at any moment.
          const [old] = input.isDefault ? await tx.select({ id: branch.id }).from(branch).where(eq(branch.isDefault, true)).for("update") : [];
          if (old) await tx.update(branch).set({ isDefault: false }).where(eq(branch.id, old.id));
          const [row] = await tx.insert(branch).values({ organizationId: org.id, name: n, address, phone: tel, isDefault: !!input.isDefault }).returning({ id: branch.id });
          await writeAudit(tx, { actor: input.actor, action: "branch.create", entityType: "branch", entityId: row!.id, after: { name: n, address, phone: tel, isDefault: !!input.isDefault, previousDefault: old?.id ?? null } });
          return (await record(tx, [row!.id]))[0]!;
        });
      } catch (e) {
        if (isConstraintError(e, "branch_org_name_uq", "23505")) throw new ServiceError("invalid_input", TAKEN);
        throw e;
      }
    },

    /** Changes the name, address or phone. A field left out stays; `null` or blank clears an address or phone. */
    async update(input: { actor: string; branchId: string; name?: string; address?: string | null; phone?: string | null }): Promise<BranchRecord> {
      await requirePermission(db, input.actor, "branches.manage", { branchId: null });
      const id = canonicalUuid(input.branchId);
      const n = input.name === undefined ? undefined : name(input.name);
      const address = input.address === undefined ? undefined : optional(input.address, ADDRESS_MAX, "An address");
      const tel = input.phone === undefined ? undefined : phone(input.phone);
      try {
        return await db.transaction(async (tx) => {
          await serialize(tx);
          const [before] = await tx.select().from(branch).where(eq(branch.id, id)).for("update");
          if (!before) throw new ServiceError("not_found", "Branch not found.");
          if (n !== undefined && (await nameTaken(tx, n, id))) throw new ServiceError("invalid_input", TAKEN);
          const change = {
            ...(n !== undefined && n !== before.name ? { name: n } : {}),
            ...(address !== undefined && address !== before.address ? { address } : {}),
            ...(tel !== undefined && tel !== before.phone ? { phone: tel } : {}),
          };
          if (Object.keys(change).length > 0) {
            await tx.update(branch).set(change).where(eq(branch.id, id));
            await writeAudit(tx, {
              actor: input.actor,
              action: "branch.update",
              entityType: "branch",
              entityId: id,
              before: { name: before.name, address: before.address, phone: before.phone },
              after: { name: n ?? before.name, address: address === undefined ? before.address : address, phone: tel === undefined ? before.phone : tel },
            });
          }
          return (await record(tx, [id]))[0]!;
        });
      } catch (e) {
        if (isConstraintError(e, "branch_org_name_uq", "23505")) throw new ServiceError("invalid_input", TAKEN);
        throw e;
      }
    },

    /** Makes this branch the default (where new students go when nothing else is chosen) and clears the previous one. Already the default: nothing changes. */
    async setDefault(input: { actor: string; branchId: string }): Promise<BranchRecord> {
      await requirePermission(db, input.actor, "branches.manage", { branchId: null });
      const id = canonicalUuid(input.branchId);
      return db.transaction(async (tx) => {
        await serialize(tx);
        // Every branch row in id order, so two changes of the default cannot wait on each other.
        const all = await tx.select({ id: branch.id, isDefault: branch.isDefault, isActive: branch.isActive }).from(branch).orderBy(asc(branch.id)).for("update");
        const target = all.find((b) => b.id === id);
        if (!target) throw new ServiceError("not_found", "Branch not found.");
        if (!target.isActive) throw new ServiceError("invalid_input", "A deactivated branch cannot be the default.");
        const old = all.find((b) => b.isDefault);
        if (old?.id !== id) {
          if (old) await tx.update(branch).set({ isDefault: false }).where(eq(branch.id, old.id));
          await tx.update(branch).set({ isDefault: true }).where(eq(branch.id, id));
          await writeAudit(tx, { actor: input.actor, action: "branch.set_default", entityType: "branch", entityId: id, before: { defaultBranchId: old?.id ?? null }, after: { defaultBranchId: id } });
        }
        return (await record(tx, [id]))[0]!;
      });
    },
  };
}

export type BranchService = ReturnType<typeof createBranchService>;
