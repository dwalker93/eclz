import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { auditLog, organization, user } from "@workspace/db/schema";
import { isCalendarDay } from "./dates";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AUDIT_MASK = "••••";

/** Words that make a field's value secret. Matched against the words of the field name, so `passMark` or `technician` stay readable. */
const SECRET_WORDS = new Set(["password", "passwords", "passwd", "passphrase", "secret", "secrets", "token", "tokens", "key", "keys", "signature", "hash", "credential", "credentials", "recovery", "otp", "pin", "cvv", "card", "nic"]);

export function isSecretField(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  // Run-together lower-case names (`passwordhash`, `apikey`) have no word breaks to find.
  return words.some((w) => SECRET_WORDS.has(w) || /password|passwd|secret|token|apikey/.test(w));
}

/** A copy with the values of secret fields replaced, at any depth. Null and booleans (`mustChangePassword`) say nothing secret and are kept. */
export function maskSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskSecrets);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, isSecretField(k) && v !== null && typeof v !== "boolean" ? AUDIT_MASK : maskSecrets(v)]),
  );
}

export type AuditFilters = {
  /** A user id, or `system` for entries no person made. */
  actor?: string;
  action?: string;
  entityType?: string;
  /** Calendar days in the organization's timezone, both included. */
  from?: string;
  to?: string;
  search?: string;
};

const actorName = sql<string>`COALESCE(NULLIF(${user.name}, ''), ${user.email}, ${user.username}, '')`;

const entry = {
  id: auditLog.id,
  at: auditLog.createdAt,
  actorUserId: auditLog.actorUserId,
  actorName,
  action: auditLog.action,
  entityType: auditLog.entityType,
  entityId: auditLog.entityId,
  reason: auditLog.reason,
};

/**
 * Reads of the append-only audit log. Entries carry no branch, so the route needs `audit.read` as an all-branches assignment. The list leaves the
 * before and after data out; only one entry's detail returns it, with secret fields masked here so they never leave the server.
 */
export function createAuditAdminService(db: Db) {
  async function timezone(q: Pick<Db, "select">): Promise<string> {
    const [o] = await q.select({ tz: organization.timezone }).from(organization).limit(1);
    return o?.tz ?? "UTC";
  }

  function conditions(f: AuditFilters, tz: string): SQL | undefined {
    for (const d of [f.from, f.to]) if (d !== undefined && !isCalendarDay(d)) throw new ServiceError("invalid_input", "Dates are written YYYY-MM-DD.");
    const search = f.search?.trim();
    const like = search ? `%${likeEscape(search)}%` : null;
    return and(
      f.actor === undefined ? undefined : f.actor === "system" ? isNull(auditLog.actorUserId) : eq(auditLog.actorUserId, f.actor),
      f.action === undefined ? undefined : eq(auditLog.action, f.action),
      f.entityType === undefined ? undefined : eq(auditLog.entityType, f.entityType),
      // Midnight of the day in the organization's timezone, as an instant; the column is left bare so its index serves the range.
      f.from === undefined ? undefined : sql`${auditLog.createdAt} >= (${f.from}::date::timestamp AT TIME ZONE ${tz})`,
      f.to === undefined ? undefined : sql`${auditLog.createdAt} < ((${f.to}::date + 1)::timestamp AT TIME ZONE ${tz})`,
      like
        ? or(
            ilike(auditLog.action, like),
            ilike(auditLog.entityType, like),
            ilike(auditLog.reason, like),
            sql`${actorName} ILIKE ${like}`,
            ...(UUID.test(search!) ? [eq(auditLog.entityId, search!.toLowerCase()), eq(auditLog.id, search!.toLowerCase())] : []),
          )
        : undefined,
    );
  }

  return {
    /** One page of entries, newest first. */
    async list(input: AuditFilters & { limit?: number; offset?: number }) {
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);
      return db.transaction(async (tx) => {
        const cond = conditions(input, await timezone(tx));
        const [{ n } = { n: 0 }] = await tx.select({ n: sqlCount }).from(auditLog).leftJoin(user, eq(user.id, auditLog.actorUserId)).where(cond);
        const rows = await tx
          .select(entry)
          .from(auditLog)
          .leftJoin(user, eq(user.id, auditLog.actorUserId))
          .where(cond)
          // Entries of one transaction share a time, so the id settles their order and no page repeats or skips one.
          .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
          .limit(limit)
          .offset(offset);
        return { entries: rows, total: n };
      }, SNAPSHOT);
    },

    /** What the filters offer (only values that exist), the totals, and the organization's timezone and today in it. */
    async facets(input: { now?: Date } = {}) {
      return db.transaction(async (tx) => {
        const tz = await timezone(tx);
        const actors = await tx
          .selectDistinct({ id: user.id, name: actorName })
          .from(auditLog)
          .innerJoin(user, eq(user.id, auditLog.actorUserId))
          .orderBy(asc(actorName), asc(user.id));
        const actions = await tx.selectDistinct({ v: auditLog.action }).from(auditLog).orderBy(asc(auditLog.action));
        const entityTypes = await tx.selectDistinct({ v: auditLog.entityType }).from(auditLog).orderBy(asc(auditLog.entityType));
        const [totals = { total: 0, byPeople: 0 }] = await tx
          .select({ total: sqlCount, byPeople: sql<number>`count(*) FILTER (WHERE ${isNotNull(auditLog.actorUserId)})::int` })
          .from(auditLog);
        return {
          actors,
          actions: actions.map((r) => r.v),
          entityTypes: entityTypes.map((r) => r.v),
          total: totals.total,
          system: totals.total - totals.byPeople,
          timezone: tz,
          today: new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(input.now ?? new Date()),
        };
      }, SNAPSHOT);
    },

    async entry(input: { id: string }) {
      const [row] = await db
        .select({ ...entry, before: auditLog.beforeData, after: auditLog.afterData })
        .from(auditLog)
        .leftJoin(user, eq(user.id, auditLog.actorUserId))
        .where(eq(auditLog.id, input.id));
      if (!row) throw new ServiceError("not_found", "Audit entry not found.");
      return { ...row, before: maskSecrets(row.before), after: maskSecrets(row.after) };
    },
  };
}
