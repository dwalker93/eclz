import { bankAccount, branch, invoice, invoiceInstallment, invoiceItem, organization, payment, paymentMethod, receipt, student } from "@workspace/db/schema";
import { fromCents, toCents } from "@workspace/db/money";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { ServiceError } from "./errors";
import { todayFor } from "./lookups";
import type { Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const OWING = ["pending", "partial", "overdue"];
/** How many of a student's portal payments may wait to be checked at once. */
export const MAX_PENDING_PORTAL_PAYMENTS = 3;

/**
 * What a student, or their guardian, sees of the student's money. The caller has already decided that this person may see this student.
 */
export function createPortalBillingService(db: Db, opts: { now?: () => Date } = {}) {
  return {
    async billing(studentId: string) {
      return db.transaction(async (tx) => {
        const [who] = await tx.select({ id: student.id, fullName: student.fullName, studentNo: student.studentNo }).from(student).where(eq(student.id, studentId));
        if (!who) throw new ServiceError("not_found", "Student not found.");
        const [org] = await tx.select({ name: organization.name, timeZone: organization.timezone }).from(organization).limit(1);

        // Cancelled invoices are not owed and were never paid into, so they are left out.
        const invoices = await tx
          .select({
            id: invoice.id,
            branchId: invoice.branchId,
            branchName: branch.name,
            issuedOn: invoice.issuedOn,
            dueDate: invoice.dueDate,
            total: invoice.total,
            amountPaid: invoice.amountPaid,
            status: invoice.status,
          })
          .from(invoice)
          .innerJoin(branch, eq(branch.id, invoice.branchId))
          .where(and(eq(invoice.studentId, studentId), ne(invoice.status, "cancelled")))
          .orderBy(desc(invoice.issuedOn), desc(invoice.dueDate), asc(invoice.id));
        const ids = invoices.map((i) => i.id);
        const items = ids.length
          ? await tx.select({ invoiceId: invoiceItem.invoiceId, description: invoiceItem.description, kind: invoiceItem.kind, amount: invoiceItem.amount }).from(invoiceItem).where(inArray(invoiceItem.invoiceId, ids)).orderBy(asc(invoiceItem.createdAt), asc(invoiceItem.id))
          : [];
        const installments = ids.length
          ? await tx
              .select({ invoiceId: invoiceInstallment.invoiceId, seq: invoiceInstallment.seq, dueDate: invoiceInstallment.dueDate, amount: invoiceInstallment.amount, amountPaid: invoiceInstallment.amountPaid, status: invoiceInstallment.status })
              .from(invoiceInstallment)
              .where(inArray(invoiceInstallment.invoiceId, ids))
              .orderBy(asc(invoiceInstallment.seq))
          : [];

        const payments = await tx
          .select({
            id: payment.id,
            amount: payment.amount,
            status: payment.status,
            paidOn: payment.paidOn,
            submittedAt: payment.submittedAt,
            referenceNo: payment.referenceNo,
            rejectionReason: payment.rejectionReason,
            methodType: paymentMethod.type,
            bankName: bankAccount.bankName,
            branchName: branch.name,
          })
          .from(payment)
          .innerJoin(paymentMethod, eq(paymentMethod.id, payment.paymentMethodId))
          .innerJoin(branch, eq(branch.id, payment.branchId))
          .leftJoin(bankAccount, eq(bankAccount.id, payment.bankAccountId))
          .where(eq(payment.studentId, studentId))
          .orderBy(desc(payment.submittedAt), desc(payment.id));
        const receipts = await tx
          .select({ id: receipt.id, receiptNo: receipt.receiptNo, status: receipt.status, issuedAt: receipt.issuedAt, paymentId: receipt.paymentId, amount: payment.amount })
          .from(receipt)
          .innerJoin(payment, eq(payment.id, receipt.paymentId))
          .where(eq(payment.studentId, studentId))
          .orderBy(desc(receipt.issuedAt), desc(receipt.receiptNo));

        const owed = new Map<string, number>();
        for (const i of invoices) if (OWING.includes(i.status)) owed.set(i.branchId, (owed.get(i.branchId) ?? 0) + toCents(i.total) - toCents(i.amountPaid));
        const branches = [...owed].filter(([, cents]) => cents > 0).map(([id]) => id);
        // Where to pay: only the accounts of branches where something is owed, and none while bank transfers are switched off.
        const [transfer] = await tx.select({ id: paymentMethod.id }).from(paymentMethod).where(and(eq(paymentMethod.type, "bank_transfer"), eq(paymentMethod.isActive, true))).limit(1);
        const accounts =
          transfer && branches.length
            ? await tx
                .select({ id: bankAccount.id, branchId: bankAccount.branchId, branchName: branch.name, bankName: bankAccount.bankName, bankBranch: bankAccount.branchName, accountName: bankAccount.accountName, accountNumber: bankAccount.accountNumber })
                .from(bankAccount)
                .innerJoin(branch, eq(branch.id, bankAccount.branchId))
                .where(and(inArray(bankAccount.branchId, branches), eq(bankAccount.isActive, true)))
                .orderBy(asc(branch.name), asc(bankAccount.bankName), asc(bankAccount.id))
            : [];

        const waiting = payments.filter((p) => p.status === "pending_verification").length;
        return {
          student: who,
          organizationName: org!.name,
          timeZone: org!.timeZone,
          outstanding: fromCents([...owed.values()].reduce((s, c) => s + c, 0)),
          owedByBranch: [...owed].filter(([, c]) => c > 0).map(([branchId, c]) => ({ branchId, amount: fromCents(c) })),
          invoices: invoices.map((i) => ({
            ...i,
            items: items.filter((x) => x.invoiceId === i.id).map(({ invoiceId: _, ...x }) => x),
            installments: installments.filter((x) => x.invoiceId === i.id).map(({ invoiceId: _, ...x }) => x),
          })),
          payments,
          receipts,
          accounts,
          transfersOn: !!transfer,
          canSubmit: accounts.length > 0 && waiting < MAX_PENDING_PORTAL_PAYMENTS,
          waiting,
          maxWaiting: MAX_PENDING_PORTAL_PAYMENTS,
        };
      }, SNAPSHOT);
    },

    /** A slip cannot be dated after today, as the organization counts days. */
    async requireNotFuture(paidOn: string): Promise<void> {
      if (paidOn > (await todayFor(db, (opts.now ?? (() => new Date()))()))) throw new ServiceError("invalid_input", "The date paid cannot be in the future.");
    },

    /** The account a portal payment goes into, with the method that makes it a bank transfer. */
    async destination(bankAccountId: string, shown: { bankName: string; accountNumber: string }): Promise<{ branchId: string; paymentMethodId: string }> {
      const [account] = await db.select({ branchId: bankAccount.branchId, bankName: bankAccount.bankName, accountNumber: bankAccount.accountNumber }).from(bankAccount).where(eq(bankAccount.id, bankAccountId));
      const [transfer] = await db.select({ id: paymentMethod.id }).from(paymentMethod).where(and(eq(paymentMethod.type, "bank_transfer"), eq(paymentMethod.isActive, true))).limit(1);
      if (!transfer) throw new ServiceError("payment_method_invalid", "Bank transfers are not being accepted.");
      if (!account) throw new ServiceError("bank_account_invalid", "This bank account is not available.");
      // The details can be corrected until a first payment uses the account, so the payer may have paid what the page showed before that.
      if (account.bankName !== shown.bankName || account.accountNumber !== shown.accountNumber) {
        throw new ServiceError("bank_account_invalid", "These bank details have changed. Reload the page and check them. If you already paid into the old account, contact the office.");
      }
      return { branchId: account.branchId, paymentMethodId: transfer.id };
    },

    /** Whether the receipt is for this student's payment; "not found" otherwise, so another student's receipt cannot be probed. */
    async requireReceiptOf(studentId: string, receiptId: string): Promise<void> {
      const [row] = await db.select({ id: receipt.id }).from(receipt).innerJoin(payment, eq(payment.id, receipt.paymentId)).where(and(eq(receipt.id, receiptId), eq(payment.studentId, studentId)));
      if (!row) throw new ServiceError("not_found", "Receipt not found.");
    },
  };
}
