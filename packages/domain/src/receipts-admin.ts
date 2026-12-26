import { bankAccount, branch, invoice, invoiceItem, organization, payment, paymentAllocation, paymentMethod, receipt, student, user } from "@workspace/db/schema";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { ServiceError } from "./errors";
import { loadOrganization, sqlCount } from "./lookups";
import type { Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const PAGE = 20;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: string) => DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

type Scope = "all" | string[];
export type ReceiptStatusName = "issued" | "void";

/**
 * Reading receipts for the admin screens. Receipts are issued when a payment is verified or cash is recorded, and voided only with their payment,
 * so there is nothing to write here. `scope` is the caller's payments.verify branches (I2), the rule of the Payments register.
 */
export function createReceiptAdminService(db: Db) {
  return {
    /** Newest first. The summary follows the branch and date filters, not the search or the status. */
    async list(input: { scope: Scope; search?: string; branchId?: string; status?: ReceiptStatusName; from?: string; to?: string; limit?: number; offset?: number }) {
      for (const d of [input.from, input.to]) if (d !== undefined && !isDay(d)) throw new ServiceError("invalid_input", "Dates are written YYYY-MM-DD.");
      return db.transaction(async (tx) => {
        const timeZone = (await loadOrganization(tx)).timezone;
        const inScope = input.scope === "all" ? undefined : inArray(receipt.branchId, input.scope);
        const base: (SQL | undefined)[] = [inScope];
        if (input.branchId) base.push(eq(receipt.branchId, input.branchId));
        const day = sql`(${receipt.issuedAt} AT TIME ZONE ${timeZone})::date`;
        if (input.from) base.push(sql`${day} >= ${input.from}::date`);
        if (input.to) base.push(sql`${day} <= ${input.to}::date`);

        const [summary] = await tx
          .select({
            total: sqlCount,
            issued: sql<number>`(count(*) filter (where ${receipt.status} = 'issued'))::int`,
            voided: sql<number>`(count(*) filter (where ${receipt.status} = 'void'))::int`,
            issuedValue: sql<string>`round(coalesce(sum(${payment.amount}) filter (where ${receipt.status} = 'issued'), 0), 2)::text`,
          })
          .from(receipt)
          .innerJoin(payment, eq(payment.id, receipt.paymentId))
          .where(and(...base));

        const term = (input.search ?? "").trim().slice(0, 100);
        const like = `%${likeEscape(term)}%`;
        const where = and(
          ...base,
          input.status ? eq(receipt.status, input.status) : undefined,
          term ? sql`(${receipt.receiptNo} ILIKE ${like} OR ${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like} OR ${payment.referenceNo} ILIKE ${like})` : undefined,
        );
        const [matching] = await tx
          .select({ n: sqlCount })
          .from(receipt)
          .innerJoin(payment, eq(payment.id, receipt.paymentId))
          .innerJoin(student, eq(student.id, payment.studentId))
          .where(where);
        const rows = await tx
          .select({
            id: receipt.id,
            receiptNo: receipt.receiptNo,
            status: sql<ReceiptStatusName>`${receipt.status}`,
            issuedAt: receipt.issuedAt,
            branchName: branch.name,
            studentName: student.fullName,
            studentNo: student.studentNo,
            amount: payment.amount,
            methodType: paymentMethod.type,
            referenceNo: payment.referenceNo,
          })
          .from(receipt)
          .innerJoin(payment, eq(payment.id, receipt.paymentId))
          .innerJoin(student, eq(student.id, payment.studentId))
          .innerJoin(paymentMethod, eq(paymentMethod.id, payment.paymentMethodId))
          .innerJoin(branch, eq(branch.id, receipt.branchId))
          .where(where)
          // Numbers count up within a branch, so they order receipts issued at the same instant.
          .orderBy(desc(receipt.issuedAt), desc(receipt.receiptNo), desc(receipt.id))
          .limit(Math.min(Math.max(input.limit ?? PAGE, 1), 100))
          .offset(Math.max(input.offset ?? 0, 0));
        const branches = await tx
          .select({ id: branch.id, name: branch.name })
          .from(branch)
          .where(input.scope === "all" ? undefined : inArray(branch.id, input.scope))
          .orderBy(asc(branch.name), asc(branch.id));
        return { receipts: rows, total: matching!.n, summary: summary!, branches, timeZone };
      }, SNAPSHOT);
    },

    /** Which branch a receipt belongs to, for the permission check that comes before reading it. Looked up by receipt or by its payment. */
    async locate(by: { id: string } | { paymentId: string }): Promise<{ id: string; branchId: string }> {
      const [row] = await db
        .select({ id: receipt.id, branchId: receipt.branchId })
        .from(receipt)
        .where("id" in by ? eq(receipt.id, by.id) : eq(receipt.paymentId, by.paymentId))
        // The one in force, and failing that the latest.
        .orderBy(sql`(${receipt.status} = 'issued') desc`, desc(receipt.issuedAt), desc(receipt.id))
        .limit(1);
      if (!row) throw new ServiceError("not_found", "Receipt not found.");
      return row;
    },

    /** Everything a printed receipt says. The caller has already checked the permission in the receipt's branch. */
    async detail(id: string) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select({
            id: receipt.id,
            receiptNo: receipt.receiptNo,
            status: sql<ReceiptStatusName>`${receipt.status}`,
            issuedAt: receipt.issuedAt,
            verificationCode: receipt.verificationCode,
            paymentId: payment.id,
            amount: payment.amount,
            methodType: paymentMethod.type,
            methodLabel: paymentMethod.label,
            bankName: bankAccount.bankName,
            referenceNo: payment.referenceNo,
            paidOn: payment.paidOn,
            verifiedBy: payment.verifiedBy,
            voidedAt: payment.voidedAt,
            voidReason: payment.voidReason,
            studentName: student.fullName,
            studentNo: student.studentNo,
            branchName: branch.name,
            branchAddress: branch.address,
            branchPhone: branch.phone,
          })
          .from(receipt)
          .innerJoin(payment, eq(payment.id, receipt.paymentId))
          .innerJoin(student, eq(student.id, payment.studentId))
          .innerJoin(paymentMethod, eq(paymentMethod.id, payment.paymentMethodId))
          .leftJoin(bankAccount, eq(bankAccount.id, payment.bankAccountId))
          .innerJoin(branch, eq(branch.id, receipt.branchId))
          .where(eq(receipt.id, id));
        if (!row) throw new ServiceError("not_found", "Receipt not found.");
        const lines = await tx
          .select({ amount: paymentAllocation.amount, kind: invoiceItem.kind, description: invoiceItem.description, dueDate: invoice.dueDate })
          .from(paymentAllocation)
          .innerJoin(invoice, eq(invoice.id, paymentAllocation.invoiceId))
          .innerJoin(invoiceItem, eq(invoiceItem.id, paymentAllocation.invoiceItemId))
          .where(eq(paymentAllocation.paymentId, row.paymentId))
          .orderBy(asc(invoice.dueDate), asc(invoice.id), asc(paymentAllocation.id));
        const [org] = await tx.select({ name: organization.name, timeZone: organization.timezone }).from(organization).limit(1);
        const [verifier] = row.verifiedBy ? await tx.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, row.verifiedBy)) : [];
        const { verifiedBy: _v, ...rest } = row;
        return { ...rest, organizationName: org!.name, timeZone: org!.timeZone, verifiedByName: verifier ? verifier.name || verifier.email || null : null, lines };
      }, SNAPSHOT);
    },

    /** The name and contact the signed-in person sees for themselves. */
    async account(userId: string) {
      const [row] = await db.select({ name: user.name, email: user.email, phone: user.phone }).from(user).where(eq(user.id, userId));
      if (!row) throw new ServiceError("not_found", "Account not found.");
      return row;
    },

    /** The stored code, for the signature check. */
    async codeOf(id: string): Promise<string> {
      const [row] = await db.select({ code: receipt.verificationCode }).from(receipt).where(eq(receipt.id, id));
      if (!row) throw new ServiceError("not_found", "Receipt not found.");
      return row.code;
    },
  };
}

export type ReceiptAdminService = ReturnType<typeof createReceiptAdminService>;
