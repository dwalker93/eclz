import { and, asc, desc, eq, exists, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { branch, contentBranch, contentItem, contentPurchase, invoice, organization, paymentAllocation, student, studentBranch, user } from "@workspace/db/schema";
import { branchScope, isModuleOn } from "./authorization";
import { ServiceError } from "./errors";
import { sqlCount } from "./lookups";
import { type Db, type Tx } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
const STUDENT_MATCHES = 20;

export type PurchaseListQuery = {
  search?: string;
  status?: "pending" | "paid" | "cancelled";
  channel?: "online" | "physical";
  handover?: "waiting" | "done" | "reversed";
  branchId?: string;
  /** Purchase days in the organization's time zone, both included. */
  from?: string;
  to?: string;
  limit: number;
  offset: number;
};

export type PurchaseRow = {
  id: string;
  status: "pending" | "paid" | "cancelled";
  channel: "online" | "physical";
  price: string;
  purchasedAt: Date;
  handedOverAt: Date | null;
  contentTitle: string;
  kind: "recording" | "file" | "physical_book";
  studentName: string;
  studentNo: string;
  branchName: string;
  paymentReversed: boolean;
};

type PurchaseDetailRow = PurchaseRow & { invoiceStatus: string | null; invoiceDueDate: string | null; handedOverByName: string | null; invoiceId: string | null };

/** Reads of the admin Purchases screen and the choices for a sale, for the branches where the person holds `content.handover`. */
export function createPurchaseAdminService(db: Db) {
  async function scopeOf(actor: string) {
    const scope = await branchScope(db, actor, "content.handover");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the content.handover permission.");
    return scope;
  }

  const waiting = and(eq(contentPurchase.status, "paid"), eq(contentPurchase.channel, "physical"), isNull(contentPurchase.handedOverAt))!;

  /** The book is out, and a payment behind it was voided since: the purchase stays paid (F6), so someone has to follow it up. */
  const reversed = (q: Db | Tx) =>
    and(
      isNotNull(contentPurchase.handedOverAt),
      ne(invoice.status, "paid"),
      exists(q.select({ one: sql`1` }).from(paymentAllocation).where(and(eq(paymentAllocation.invoiceId, contentPurchase.invoiceId), isNotNull(paymentAllocation.reversedAt)))),
    )!;

  const columns = (q: Db | Tx) => ({
    id: contentPurchase.id,
    status: contentPurchase.status,
    channel: contentPurchase.channel,
    price: contentPurchase.price,
    purchasedAt: contentPurchase.purchasedAt,
    handedOverAt: contentPurchase.handedOverAt,
    contentTitle: contentItem.title,
    kind: contentItem.kind,
    studentName: student.fullName,
    studentNo: student.studentNo,
    branchName: branch.name,
    paymentReversed: sql<boolean>`coalesce(${reversed(q)}, false)`,
  });

  // Drizzle cannot carry a generic choice of fields through joins, so the callers name the row they read.
  const joined = (q: Db | Tx, fields: Record<string, unknown>) =>
    (q.select(fields as never) as any)
      .from(contentPurchase)
      .innerJoin(contentItem, eq(contentItem.id, contentPurchase.contentId))
      .innerJoin(student, eq(student.id, contentPurchase.studentId))
      .innerJoin(branch, eq(branch.id, contentPurchase.branchId))
      .leftJoin(invoice, eq(invoice.id, contentPurchase.invoiceId));

  const inScope = (scope: "all" | string[]): SQL | undefined => (scope === "all" ? undefined : inArray(contentPurchase.branchId, scope));

  return {
    async list(actor: string, q: PurchaseListQuery) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const [org] = await tx.select({ timezone: organization.timezone }).from(organization);
        const bought = sql`(${contentPurchase.purchasedAt} AT TIME ZONE ${org!.timezone})::date`;
        const like = q.search?.trim() ? `%${likeEscape(q.search.trim())}%` : null;
        const where = and(
          inScope(scope),
          like ? or(ilike(student.fullName, like), ilike(student.studentNo, like), ilike(contentItem.title, like)) : undefined,
          q.status ? eq(contentPurchase.status, q.status) : undefined,
          q.channel ? eq(contentPurchase.channel, q.channel) : undefined,
          q.handover === "waiting" ? waiting : undefined,
          q.handover === "done" ? isNotNull(contentPurchase.handedOverAt) : undefined,
          q.handover === "reversed" ? reversed(tx) : undefined,
          q.branchId ? eq(contentPurchase.branchId, q.branchId) : undefined,
          q.from ? sql`${bought} >= ${q.from}::date` : undefined,
          q.to ? sql`${bought} <= ${q.to}::date` : undefined,
        );
        const [count]: { n: number }[] = await joined(tx, { n: sqlCount }).where(where);
        const purchases: PurchaseRow[] = await joined(tx, columns(tx)).where(where).orderBy(desc(contentPurchase.purchasedAt), desc(contentPurchase.id)).limit(q.limit).offset(q.offset);
        // The cards count everything the person can see, not what the filters leave.
        const [summary] = await tx
          .select({
            total: sql<number>`count(*)::int`,
            paid: sql<number>`(count(*) filter (where ${contentPurchase.status} = 'paid'))::int`,
            pending: sql<number>`(count(*) filter (where ${contentPurchase.status} = 'pending'))::int`,
            waiting: sql<number>`(count(*) filter (where ${waiting}))::int`,
          })
          .from(contentPurchase)
          .where(inScope(scope));
        return { purchases, total: count!.n, summary: summary!, timeZone: org!.timezone };
      }, SNAPSHOT);
    },

    async detail(actor: string, purchaseId: string) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const [row]: PurchaseDetailRow[] = await joined(tx, { ...columns(tx), invoiceStatus: invoice.status, invoiceDueDate: invoice.dueDate, handedOverByName: user.name, invoiceId: contentPurchase.invoiceId })
          .leftJoin(user, eq(user.id, contentPurchase.handedOverBy))
          .where(and(eq(contentPurchase.id, purchaseId), inScope(scope)));
        if (!row) throw new ServiceError("not_found", "Purchase not found.");
        const allocated = row.invoiceId
          ? await tx.select({ id: paymentAllocation.id }).from(paymentAllocation).where(and(eq(paymentAllocation.invoiceId, row.invoiceId), isNull(paymentAllocation.reversedAt))).limit(1)
          : [];
        const [org] = await tx.select({ timezone: organization.timezone }).from(organization);
        const { invoiceId: _id, ...purchase } = row;
        return {
          ...purchase,
          timeZone: org!.timezone,
          // The same conditions the writes check, so the screen offers only what can be done.
          canCancel: storeOn && row.status === "pending" && allocated.length === 0,
          canHandOver: storeOn && row.status === "paid" && row.channel === "physical" && row.handedOverAt === null,
        };
      }, SNAPSHOT);
    },

    /** What can be sold: published paid items with the branches each is sold in, among the person's own. */
    async options(actor: string) {
      const scope = await scopeOf(actor);
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const branches = await tx
          .select({ id: branch.id, name: branch.name })
          .from(branch)
          .where(scope === "all" ? undefined : inArray(branch.id, scope))
          .orderBy(asc(branch.name), asc(branch.id));
        const rows = storeOn
          ? await tx
              .select({ id: contentItem.id, title: contentItem.title, kind: contentItem.kind, price: contentItem.price, branchId: contentBranch.branchId })
              .from(contentItem)
              .innerJoin(contentBranch, eq(contentBranch.contentId, contentItem.id))
              .where(and(eq(contentItem.accessType, "paid"), eq(contentItem.status, "published"), scope === "all" ? undefined : inArray(contentBranch.branchId, scope)))
              .orderBy(asc(contentItem.title), asc(contentItem.id))
          : [];
        const items = new Map<string, { id: string; title: string; kind: string; price: string; branchIds: string[] }>();
        for (const r of rows) {
          const item = items.get(r.id) ?? { id: r.id, title: r.title, kind: r.kind, price: r.price!, branchIds: [] };
          item.branchIds.push(r.branchId);
          items.set(r.id, item);
        }
        return { storeOn, branches, items: [...items.values()] };
      }, SNAPSHOT);
    },

    /** Active students to sell to, by name or number: those of the person's branches. */
    async students(actor: string, search: string) {
      const scope = await scopeOf(actor);
      const term = search.trim();
      if (term.length < 2) return [];
      const like = `%${likeEscape(term)}%`;
      return db
        .select({ id: student.id, name: student.fullName, studentNo: student.studentNo })
        .from(student)
        .where(
          and(
            eq(student.status, "active"),
            or(ilike(student.fullName, like), ilike(student.studentNo, like)),
            scope === "all" ? undefined : exists(db.select({ one: sql`1` }).from(studentBranch).where(and(eq(studentBranch.studentId, student.id), inArray(studentBranch.branchId, scope)))),
          ),
        )
        .orderBy(asc(student.fullName), asc(student.id))
        .limit(STUDENT_MATCHES);
    },
  };
}
