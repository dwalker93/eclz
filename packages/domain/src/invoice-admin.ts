import { and, asc, desc, eq, getTableColumns, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import {
  branch,
  course,
  enrollment,
  INVOICE_STATUSES,
  invoice,
  invoiceInstallment,
  invoiceItem,
  payment,
  paymentAllocation,
  paymentMethod,
  receipt,
  student,
} from "@workspace/db/schema";
import { fromCents, toCents } from "@workspace/db/money";
import { isCalendarDay } from "./dates";
import { ServiceError } from "./errors";
import { createInvoicingService } from "./invoicing";
import { sqlCount } from "./lookups";
import { type Db } from "./types";

export type InvoiceStatusName = (typeof INVOICE_STATUSES)[number];
type Scope = "all" | string[];

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
/** One read-only snapshot for a response made of several queries, so its counts, rows and detail parts describe the same moment. */
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const hasNoBranch = (scope: Scope) => scope !== "all" && scope.length === 0;
const zeroCounts = () => Object.fromEntries(INVOICE_STATUSES.map((s) => [s, 0])) as Record<InvoiceStatusName, number>;

export interface InvoiceListInput {
  /** The caller's `invoices.read` branches (I2). */
  scope: Scope;
  status?: InvoiceStatusName;
  search?: string;
  branchId?: string;
  /** Inclusive days on the issue date and on the due date. */
  issuedFrom?: string;
  issuedTo?: string;
  dueFrom?: string;
  dueTo?: string;
  limit?: number;
  offset?: number;
}

/**
 * What the admin invoices screen reads and does. The reads are the register and one invoice with everything around it (student, items, installments,
 * the payments that settled it and their receipts). The two writes are the existing invoicing rules (D8, D23, D25, D26), each of which audits in its own transaction.
 */
export function createInvoiceAdminService(db: Db, opts: { now?: () => Date } = {}) {
  const invoicing = createInvoicingService(db, opts);

  const view = () => ({
    id: invoice.id,
    studentId: invoice.studentId,
    studentNo: student.studentNo,
    studentName: student.fullName,
    branchId: invoice.branchId,
    branchName: branch.name,
    issuedOn: invoice.issuedOn,
    dueDate: invoice.dueDate,
    subtotal: invoice.subtotal,
    discountTotal: invoice.discountTotal,
    total: invoice.total,
    amountPaid: invoice.amountPaid,
    status: invoice.status,
    installmentOptionId: invoice.installmentOptionId,
    createdAt: invoice.createdAt,
  });

  /** What is still owed: nothing for a cancelled invoice, otherwise the total less what was paid. */
  const balanceOf = (status: string, total: string, paid: string) => (status === "cancelled" ? "0.00" : fromCents(Math.max(toCents(total) - toCents(paid), 0)));

  return {
    /** The register: filtered, paged, newest issue first, with counts per status that ignore the status filter. */
    async list(input: InvoiceListInput) {
      if (hasNoBranch(input.scope)) return { invoices: [], total: 0, counts: zeroCounts() };
      for (const d of [input.issuedFrom, input.issuedTo, input.dueFrom, input.dueTo]) if (d !== undefined && !isCalendarDay(d)) throw new ServiceError("invalid_input", "Dates are written YYYY-MM-DD.");
      const base: SQL[] = [];
      if (input.scope !== "all") base.push(inArray(invoice.branchId, input.scope));
      if (input.branchId) base.push(eq(invoice.branchId, input.branchId));
      const term = (input.search ?? "").trim().slice(0, 100);
      if (term) {
        const like = `%${likeEscape(term)}%`;
        base.push(sql`(${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like})`);
      }
      if (input.issuedFrom) base.push(gte(invoice.issuedOn, input.issuedFrom));
      if (input.issuedTo) base.push(lte(invoice.issuedOn, input.issuedTo));
      if (input.dueFrom) base.push(gte(invoice.dueDate, input.dueFrom));
      if (input.dueTo) base.push(lte(invoice.dueDate, input.dueTo));
      const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
      const offset = Math.max(input.offset ?? 0, 0);

      return db.transaction(async (tx) => {
        const countRows = await tx
          .select({ status: invoice.status, n: sqlCount })
          .from(invoice)
          .innerJoin(student, eq(student.id, invoice.studentId))
          .where(and(...base))
          .groupBy(invoice.status);
        const counts = zeroCounts();
        for (const r of countRows) counts[r.status as InvoiceStatusName] = r.n;
        const total = input.status ? counts[input.status] : Object.values(counts).reduce((a, b) => a + b, 0);

        const rows = await tx
          .select(view())
          .from(invoice)
          .innerJoin(student, eq(student.id, invoice.studentId))
          .innerJoin(branch, eq(branch.id, invoice.branchId))
          .where(and(...base, input.status ? eq(invoice.status, input.status) : undefined))
          .orderBy(desc(invoice.issuedOn), desc(invoice.createdAt), desc(invoice.id))
          .limit(limit)
          .offset(offset);
        return { invoices: rows.map((r) => ({ ...r, balance: balanceOf(r.status, r.total, r.amountPaid) })), total, counts };
      }, SNAPSHOT);
    },

    /** One invoice with its student, items, installments and the payments that settled it. The caller has already checked `invoices.read` in its branch. */
    async detail(invoiceId: string) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select(view())
          .from(invoice)
          .innerJoin(student, eq(student.id, invoice.studentId))
          .innerJoin(branch, eq(branch.id, invoice.branchId))
          .where(eq(invoice.id, invoiceId));
        if (!row) throw new ServiceError("not_found", "Invoice not found.");

        const items = await tx
          .select({ ...getTableColumns(invoiceItem), courseName: course.name })
          .from(invoiceItem)
          .leftJoin(enrollment, eq(enrollment.id, invoiceItem.enrollmentId))
          .leftJoin(course, eq(course.id, enrollment.courseId))
          .where(eq(invoiceItem.invoiceId, invoiceId))
          .orderBy(asc(invoiceItem.createdAt), asc(invoiceItem.id));

        const installments = await tx
          .select({ seq: invoiceInstallment.seq, dueDate: invoiceInstallment.dueDate, amount: invoiceInstallment.amount, amountPaid: invoiceInstallment.amountPaid, status: invoiceInstallment.status })
          .from(invoiceInstallment)
          .where(eq(invoiceInstallment.invoiceId, invoiceId))
          .orderBy(asc(invoiceInstallment.seq));

        // Every payment that was ever allocated to this invoice: what still counts, and what was reversed when the payment was voided.
        const allocs = await tx
          .select({
            paymentId: paymentAllocation.paymentId,
            amount: paymentAllocation.amount,
            reversed: sql<boolean>`${paymentAllocation.reversedAt} IS NOT NULL`,
          })
          .from(paymentAllocation)
          .where(eq(paymentAllocation.invoiceId, invoiceId));
        const paymentIds = [...new Set(allocs.map((a) => a.paymentId))];
        const payRows = paymentIds.length === 0 ? [] : await tx
          .select({
            id: payment.id,
            referenceNo: payment.referenceNo,
            amount: payment.amount,
            status: payment.status,
            methodName: paymentMethod.label,
            methodType: paymentMethod.type,
            submittedAt: payment.submittedAt,
            verifiedAt: payment.verifiedAt,
          })
          .from(payment)
          .innerJoin(paymentMethod, eq(paymentMethod.id, payment.paymentMethodId))
          .where(inArray(payment.id, paymentIds))
          .orderBy(asc(payment.submittedAt), asc(payment.id));
        const receipts = paymentIds.length === 0 ? [] : await tx
          .select({ id: receipt.id, paymentId: receipt.paymentId, receiptNo: receipt.receiptNo, status: receipt.status, issuedAt: receipt.issuedAt })
          .from(receipt)
          .where(inArray(receipt.paymentId, paymentIds))
          .orderBy(asc(receipt.issuedAt), asc(receipt.id));
        const sum = (paymentId: string, reversed: boolean) => fromCents(allocs.filter((a) => a.paymentId === paymentId && a.reversed === reversed).reduce((t, a) => t + toCents(a.amount), 0));
        const payments = payRows.map((p) => ({
          ...p,
          allocated: sum(p.id, false),
          reversed: sum(p.id, true),
          receipts: receipts.filter((r) => r.paymentId === p.id).map(({ paymentId: _p, ...r }) => r),
        }));

        return { invoice: { ...row, balance: balanceOf(row.status, row.total, row.amountPaid) }, items, installments, payments };
      }, SNAPSHOT);
    },

    /** D8, D23, D25, D26: an adjustment or discount line on an issued invoice. Audited by the invoicing service. */
    addLine: (input: Parameters<typeof invoicing.addInvoiceLine>[0]) => invoicing.addInvoiceLine(input),

    /** D26: cancels an invoice with no active payments. Audited by the invoicing service. */
    cancel: (input: Parameters<typeof invoicing.cancelInvoice>[0]) => invoicing.cancelInvoice(input),
  };
}

export type InvoiceAdminService = ReturnType<typeof createInvoiceAdminService>;
