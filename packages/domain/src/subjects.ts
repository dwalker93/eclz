import { and, asc, eq, ne, sql } from "drizzle-orm";
import { course, subject } from "@workspace/db/schema";
import { isConstraintError, writeAudit } from "./audit";
import { canonicalUuid, requirePermission, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import type { Db, Tx } from "./types";

const NAME_MAX = 100;
const CODE_MAX = 20;

export type SubjectRecord = {
  id: string;
  /** Short unique code such as `MATH`, stored upper-case; `null` when none. */
  code: string | null;
  name: string;
  /** Courses of this subject that are not archived, across every branch. */
  courseCount: number;
  classCount: number;
  programCount: number;
};

function name(raw: string): string {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new ServiceError("invalid_input", "A subject needs a name.");
  if (v.length > NAME_MAX) throw new ServiceError("invalid_input", `A subject name is at most ${NAME_MAX} characters.`);
  return v;
}

/** Blank is "no code". Letters, digits, `-` and `_`, kept upper-case so `math` and `MATH` are one code. */
function code(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > CODE_MAX) throw new ServiceError("invalid_input", `A subject code is at most ${CODE_MAX} characters.`);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(v)) throw new ServiceError("invalid_input", "A subject code has letters, digits, - and _ only.");
  return v.toUpperCase();
}

/**
 * The subject catalog used by courses, class setup and commission rules. Reading is open to every staff member (a pick-list); changing needs
 * `courses.manage` as an all-branches role, since a subject is shared by every branch. Names are unique ignoring case and spacing, codes ignoring case.
 * A subject is never deleted (courses, class groups and commission rules refer to it). Course counts are organization-wide: they say whether a subject
 * is in use, and carry no branch or lecturer detail.
 */
export function createSubjectService(db: Db) {
  async function record(q: Db | Tx, only?: string): Promise<SubjectRecord[]> {
    const rows = await q.select({ id: subject.id, code: subject.code, name: subject.name }).from(subject).where(only ? eq(subject.id, only) : undefined).orderBy(asc(subject.name), asc(subject.id));
    if (rows.length === 0) return [];
    const counts = await q
      .select({
        subjectId: course.subjectId,
        total: sql<number>`count(*)::int`,
        classes: sql<number>`(count(*) FILTER (WHERE ${course.kind} = 'class'))::int`,
        programs: sql<number>`(count(*) FILTER (WHERE ${course.kind} = 'program'))::int`,
      })
      .from(course)
      .where(ne(course.status, "archived"))
      .groupBy(course.subjectId);
    const by = new Map(counts.map((c) => [c.subjectId, c]));
    return rows.map((r) => ({ ...r, courseCount: by.get(r.id)?.total ?? 0, classCount: by.get(r.id)?.classes ?? 0, programCount: by.get(r.id)?.programs ?? 0 }));
  }

  const NAME_TAKEN = "Another subject already has that name.";
  const CODE_TAKEN = "Another subject already has that code.";
  const translate = (e: unknown): never => {
    if (isConstraintError(e, "subject_code_unique", "23505")) throw new ServiceError("invalid_input", CODE_TAKEN);
    throw e;
  };
  async function clash(tx: Tx, n: string | undefined, c: string | null | undefined, exceptId?: string): Promise<void> {
    const other = exceptId ? ne(subject.id, exceptId) : undefined;
    if (n !== undefined) {
      const [hit] = await tx.select({ id: subject.id }).from(subject).where(and(sql`lower(${subject.name}) = lower(${n})`, other)).limit(1);
      if (hit) throw new ServiceError("invalid_input", NAME_TAKEN);
    }
    if (c) {
      const [hit] = await tx.select({ id: subject.id }).from(subject).where(and(sql`upper(${subject.code}) = ${c}`, other)).limit(1);
      if (hit) throw new ServiceError("invalid_input", CODE_TAKEN);
    }
  }

  return {
    /** Every subject by name, with the counts the directory shows. */
    async list(input: { actor: string }): Promise<SubjectRecord[]> {
      const identity = await resolveIdentity(db, input.actor);
      if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see subjects.");
      return record(db);
    },

    async create(input: { actor: string; name: string; code?: string | null }): Promise<SubjectRecord> {
      await requirePermission(db, input.actor, "courses.manage", { branchId: null });
      const n = name(input.name);
      const c = code(input.code);
      try {
        return await db.transaction(async (tx) => {
          // One catalog change at a time, so the name check below cannot be raced (the name has no unique index).
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7003)`);
          await clash(tx, n, c);
          const [row] = await tx.insert(subject).values({ name: n, code: c }).returning({ id: subject.id });
          await writeAudit(tx, { actor: input.actor, action: "subject.create", entityType: "subject", entityId: row!.id, after: { name: n, code: c } });
          return (await record(tx, row!.id))[0]!;
        });
      } catch (e) {
        return translate(e);
      }
    },

    /** Changes the name or code. A field left out stays; `null` or blank clears the code. Nothing changed writes no audit row. */
    async update(input: { actor: string; subjectId: string; name?: string; code?: string | null }): Promise<SubjectRecord> {
      await requirePermission(db, input.actor, "courses.manage", { branchId: null });
      const id = canonicalUuid(input.subjectId);
      const n = input.name === undefined ? undefined : name(input.name);
      const c = input.code === undefined ? undefined : code(input.code);
      try {
        return await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7003)`);
          const [before] = await tx.select().from(subject).where(eq(subject.id, id)).for("update");
          if (!before) throw new ServiceError("not_found", "Subject not found.");
          await clash(tx, n, c, id);
          const change = {
            ...(n !== undefined && n !== before.name ? { name: n } : {}),
            ...(c !== undefined && c !== before.code ? { code: c } : {}),
          };
          if (Object.keys(change).length > 0) {
            await tx.update(subject).set(change).where(eq(subject.id, id));
            await writeAudit(tx, {
              actor: input.actor,
              action: "subject.update",
              entityType: "subject",
              entityId: id,
              before: { name: before.name, code: before.code },
              after: { name: n ?? before.name, code: c === undefined ? before.code : c },
            });
          }
          return (await record(tx, id))[0]!;
        });
      } catch (e) {
        return translate(e);
      }
    },
  };
}

export type SubjectService = ReturnType<typeof createSubjectService>;
