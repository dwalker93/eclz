import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  auditLog,
  bankAccount,
  branch,
  file,
  invoice,
  invoiceItem,
  payment,
  paymentAllocation,
  paymentMethod,
  PAYMENT_STATUSES,
  receipt,
  student,
  user,
} from "@workspace/db/schema";
import { linkedTotals, planAllocation, type PlannedAllocation } from "./allocation";
import { refreshInvoiceCaches } from "./invoices";
import { isCalendarDay } from "./dates";
import { loadOrganization, lockStudent, sqlCount, todayFor } from "./lookups";
import { fromCents, toCents } from "@workspace/db/money";
import { checkReceiptPublicly, issueReceipt, verifyReceipt, type IssueReceiptOptions, type ReceiptSigner } from "./receipts";
import { ServiceError } from "./errors";
import { type Db, type Tx } from "./types";

type PaymentRow = typeof payment.$inferSelect;
type ReceiptRow = typeof receipt.$inferSelect;
type AllocationRow = typeof paymentAllocation.$inferSelect;

const PAYABLE_KINDS = ["recurring_fee", "package_fee", "content", "adjustment"] as const;
const OPEN_INVOICE_STATUSES = ["pending", "partial", "overdue"] as const;

export interface VerifiedEvent {
  payment: PaymentRow;
  allocations: AllocationRow[];
  receipt: ReceiptRow;
}
export interface VoidedEvent {
  payment: PaymentRow;
  reversedAllocations: AllocationRow[];
}

export interface PaymentServiceOptions {
  signer: ReceiptSigner;
  /** Later services (commission accrual, access re-evaluation) join the same transaction here. */
  hooks?: {
    afterVerify?: (tx: Tx, event: VerifiedEvent) => Promise<void>;
    afterVoid?: (tx: Tx, event: VoidedEvent) => Promise<void>;
  };
  now?: () => Date;
  formatReceiptNo?: IssueReceiptOptions["formatReceiptNo"];
  /** Bank transfers must carry a slip image as proof. Default true. */
  requireSlip?: boolean;
}

export interface SubmitPaymentInput {
  studentId: string;
  branchId: string;
  paymentMethodId: string;
  bankAccountId?: string | null;
  slipFileId?: string | null;
  /** Money as a string with up to two decimals, for example "1500.00". */
  amount: string;
  paidOn?: string | null;
  referenceNo?: string | null;
  submittedBy: string;
  /**
   * Set for a payment sent in from a portal: at most this many of the student's payments may wait at once, a slip is used once, and the
   * amount is no more than the student owes in the branch (advance payments are not allowed, so more could never be verified).
   */
  limits?: { maxPending: number };
  /** The bank and number the payer was shown. The payment is refused when the account no longer has them. */
  shownAccount?: { bankName: string; accountNumber: string };
}

/** Either explicit item lines, or the invoices to fill (default split), or neither (every open invoice of the student and branch). */
export interface AllocationChoice {
  invoiceIds?: string[];
  allocations?: { invoiceItemId: string; amount: string }[];
}

export interface VerifyPaymentInput extends AllocationChoice {
  paymentId: string;
  verifiedBy: string;
}
export interface RecordCashInput extends AllocationChoice {
  studentId: string;
  branchId: string;
  amount: string;
  recordedBy: string;
  paidOn?: string | null;
  referenceNo?: string | null;
  /** Chosen by the browser for one collection and sent again on every retry of it: the same id from the same staff member returns the first payment and receipt instead of making a second. */
  operationId?: string;
}
export interface RejectPaymentInput {
  paymentId: string;
  rejectedBy: string;
  reason: string;
}
export interface VoidPaymentInput {
  paymentId: string;
  voidedBy: string;
  reason: string;
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; constraint?: string; message?: string; cause?: unknown };
  const inner = (e.cause ?? {}) as { code?: string; constraint?: string; constraint_name?: string; message?: string };
  const code = e.code ?? inner.code;
  const name = e.constraint_name ?? e.constraint ?? inner.constraint_name ?? inner.constraint;
  return code === "23505" && (name === constraint || `${e.message ?? ""} ${inner.message ?? ""}`.includes(constraint));
}

async function audit(
  tx: Tx,
  actor: string,
  action: string,
  paymentId: string,
  before: unknown,
  after: unknown,
  reason?: string,
) {
  await tx.insert(auditLog).values({
    actorUserId: actor,
    action,
    entityType: "payment",
    entityId: paymentId,
    beforeData: before ?? null,
    afterData: after ?? null,
    reason: reason ?? null,
  });
}

async function lockPayment(tx: Tx, paymentId: string): Promise<PaymentRow> {
  const [p] = await tx.select().from(payment).where(eq(payment.id, paymentId)).for("update");
  if (!p) throw new ServiceError("not_found", "Payment not found.");
  await lockStudent(tx, p.studentId); // payment, then student, then invoices: the order every entry point follows
  return p;
}

export interface OpenItem {
  invoiceId: string;
  itemId: string;
  outstanding: number;
}

/**
 * Locks the chosen invoices (in id order, so two verifications cannot deadlock) and computes each payable item's net
 * outstanding amount (D23): amount plus the items that apply to it, minus its active allocations (E5).
 */
export async function loadOpenItems(tx: Tx, p: Pick<PaymentRow, "studentId" | "branchId">, invoiceIds: string[] | undefined, lock = true) {
  const filter = invoiceIds
    ? and(eq(invoice.studentId, p.studentId), eq(invoice.branchId, p.branchId), inArray(invoice.id, invoiceIds))
    : and(
        eq(invoice.studentId, p.studentId),
        eq(invoice.branchId, p.branchId),
        inArray(invoice.status, [...OPEN_INVOICE_STATUSES]),
      );
  const invoiceQuery = tx.select().from(invoice).where(filter).orderBy(asc(invoice.id));
  // A read for the screen (lock = false) takes no row locks; the verify itself always locks (E3).
  const invoices = invoiceIds && invoiceIds.length === 0 ? [] : lock ? await invoiceQuery.for("update") : await invoiceQuery;
  if (invoiceIds) {
    const found = new Set(invoices.map((i) => i.id));
    const missing = invoiceIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new ServiceError("invoice_not_payable", "An invoice does not exist or belongs to another student or branch.");
    }
  }
  for (const inv of invoices) {
    if (!(OPEN_INVOICE_STATUSES as readonly string[]).includes(inv.status)) {
      throw new ServiceError("invoice_not_payable", `Invoice ${inv.id} is ${inv.status} and cannot take payments.`);
    }
  }
  if (invoices.length === 0) return { invoices, items: [] as OpenItem[] };

  const ids = invoices.map((i) => i.id);
  const items = await tx
    .select()
    .from(invoiceItem)
    .where(and(inArray(invoiceItem.invoiceId, ids), isNull(invoiceItem.cancelledAt)));
  const allocated = await tx
    .select({ itemId: paymentAllocation.invoiceItemId, total: sql<string>`sum(${paymentAllocation.amount})::text` })
    .from(paymentAllocation)
    .where(and(inArray(paymentAllocation.invoiceId, ids), isNull(paymentAllocation.reversedAt)))
    .groupBy(paymentAllocation.invoiceItemId);
  const paidBy = new Map(allocated.map((a) => [a.itemId, toCents(a.total)]));

  // Lines linked to an item (discounts, reductions, positive adjustments) change that item's net and are not payable items of their own.
  const applied = linkedTotals(items.map((i) => ({ id: i.id, cents: toCents(i.amount), appliesToItemId: i.appliesToItemId })));
  // Allocations recorded against a linked line (a positive adjustment that was paid under its own id) count as paid on the root item it belongs to.
  const paidOnLines = linkedTotals(items.map((i) => ({ id: i.id, cents: paidBy.get(i.id) ?? 0, appliesToItemId: i.appliesToItemId })));
  const open: OpenItem[] = [];
  for (const it of items) {
    const payable = (PAYABLE_KINDS as readonly string[]).includes(it.kind) && toCents(it.amount) > 0 && !it.appliesToItemId;
    if (!payable) continue;
    const net = toCents(it.amount) + (applied.get(it.id) ?? 0);
    const outstanding = net - (paidBy.get(it.id) ?? 0) - (paidOnLines.get(it.id) ?? 0);
    if (outstanding > 0) open.push({ invoiceId: it.invoiceId, itemId: it.id, outstanding });
  }
  return { invoices, items: open };
}

/** E3, E4, E5, E7: lock, allocate, verify, refresh caches, issue the receipt, audit. One transaction. */
async function verifyInTx(
  tx: Tx,
  p: PaymentRow,
  choice: AllocationChoice,
  actor: string,
  opts: PaymentServiceOptions,
  auditAction: string,
): Promise<VerifiedEvent> {
  if (p.status !== "pending_verification") {
    throw new ServiceError("payment_not_pending", `Payment is ${p.status}, so it cannot be verified.`);
  }
  await lockStudent(tx, p.studentId); // also for a cash payment, which reaches here without lockPayment
  const now = (opts.now ?? (() => new Date()))();
  const amount = toCents(p.amount);

  let invoiceIds = choice.invoiceIds;
  if (choice.allocations && choice.allocations.length > 0) {
    const itemIds = choice.allocations.map((a) => a.invoiceItemId);
    if (new Set(itemIds).size !== itemIds.length) {
      throw new ServiceError("invalid_input", "An invoice item appears twice in the allocation.");
    }
    const rows = await tx.select().from(invoiceItem).where(inArray(invoiceItem.id, itemIds));
    if (rows.length !== itemIds.length) throw new ServiceError("item_not_payable", "An invoice item does not exist.");
    invoiceIds = [...new Set(rows.map((r) => r.invoiceId))];
  }

  const { invoices: lockedInvoices, items } = await loadOpenItems(tx, p, invoiceIds);
  const outstandingOf = new Map(items.map((i) => [i.itemId, i]));
  let plan: PlannedAllocation[];

  if (choice.allocations && choice.allocations.length > 0) {
    plan = choice.allocations.map((a) => {
      const cents = toCents(a.amount);
      const item = outstandingOf.get(a.invoiceItemId);
      if (cents <= 0) throw new ServiceError("invalid_input", "Allocation amounts must be positive.");
      if (!item) throw new ServiceError("item_not_payable", "An invoice item has nothing left to pay.");
      if (cents > item.outstanding) {
        throw new ServiceError(
          "allocation_exceeds_outstanding",
          `Item ${a.invoiceItemId} has only ${fromCents(item.outstanding)} outstanding.`,
        );
      }
      return { invoiceId: item.invoiceId, invoiceItemId: item.itemId, cents };
    });
    const total = plan.reduce((s, a) => s + a.cents, 0);
    if (total !== amount) {
      throw new ServiceError(
        "allocation_mismatch",
        `Allocations total ${fromCents(total)} but the payment is ${fromCents(amount)}.`,
      );
    }
  } else {
    const byInvoice = new Map<string, OpenItem[]>();
    for (const it of items) byInvoice.set(it.invoiceId, [...(byInvoice.get(it.invoiceId) ?? []), it]);
    const result = planAllocation(
      amount,
      lockedInvoices.map((inv) => ({
        invoiceId: inv.id,
        issuedOn: inv.issuedOn,
        dueDate: inv.dueDate,
        items: (byInvoice.get(inv.id) ?? []).map((i) => ({ id: i.itemId, weight: i.outstanding })),
      })),
    );
    if (result.unallocated > 0) {
      throw new ServiceError(
        "allocation_mismatch",
        `${fromCents(result.unallocated)} of this payment has no invoice to pay. Advance payments are not allowed, so fix the amount, add invoices, or reject it.`,
      );
    }
    plan = result.allocations;
  }

  // E3: the payment turns verified first, then its allocation lines are written. The deferred trigger checks at commit.
  const [verified] = await tx
    .update(payment)
    .set({ status: "verified", verifiedBy: actor, verifiedAt: now })
    .where(eq(payment.id, p.id))
    .returning();
  const allocations = await tx
    .insert(paymentAllocation)
    .values(
      plan.map((a) => ({
        paymentId: p.id,
        studentId: p.studentId,
        invoiceId: a.invoiceId,
        invoiceItemId: a.invoiceItemId,
        amount: fromCents(a.cents),
      })),
    )
    .returning();

  for (const id of [...new Set(plan.map((a) => a.invoiceId))].sort()) await refreshInvoiceCaches(tx, id);

  const rcpt = await issueReceipt(tx, p.id, p.branchId, { signer: opts.signer, now, formatReceiptNo: opts.formatReceiptNo });
  await audit(
    tx,
    actor,
    auditAction,
    p.id,
    { status: p.status },
    { status: "verified", amount: p.amount, receiptNo: rcpt.receiptNo, allocations: allocations.map((a) => ({ item: a.invoiceItemId, amount: a.amount })) },
  );
  const event = { payment: verified!, allocations, receipt: rcpt };
  await opts.hooks?.afterVerify?.(tx, event);
  return event;
}

/** Holds the student's row, so two submissions at once cannot both pass these checks. */
async function checkPortalLimits(tx: Tx, input: SubmitPaymentInput, cents: number, maxPending: number): Promise<void> {
  await lockStudent(tx, input.studentId);
  const [waiting] = await tx
    .select({ n: sqlCount })
    .from(payment)
    .where(and(eq(payment.studentId, input.studentId), eq(payment.status, "pending_verification")));
  if (waiting!.n >= maxPending) {
    throw new ServiceError("invalid_input", `${maxPending} payments are already waiting to be checked. Wait for one to be verified before sending another.`);
  }
  if (input.slipFileId) {
    // The student lock does not stop two students sending one slip at once; this does.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7032, hashtext(${input.slipFileId.toLowerCase()}))`);
    const [used] = await tx.select({ id: payment.id }).from(payment).where(and(eq(payment.slipFileId, input.slipFileId), ne(payment.status, "rejected"))).limit(1);
    if (used) throw new ServiceError("invalid_input", "This slip was already sent with a payment.");
  }
  const owed = await tx
    .select({ total: invoice.total, paid: invoice.amountPaid })
    .from(invoice)
    .where(and(eq(invoice.studentId, input.studentId), eq(invoice.branchId, input.branchId), inArray(invoice.status, [...OPEN_INVOICE_STATUSES])));
  const due = owed.reduce((sum, i) => sum + toCents(i.total) - toCents(i.paid), 0);
  if (cents > due) {
    throw new ServiceError("invalid_input", due > 0 ? `The amount is more than the ${fromCents(due)} still to pay in this branch.` : "There is nothing to pay in this branch.");
  }
}

/** The payment an earlier attempt of the same cash collection made, as the event it returned. Refuses an id that was used for something else. */
async function earlierCash(tx: Tx, input: RecordCashInput, amountCents: number): Promise<VerifiedEvent | null> {
  if (!input.operationId) return null;
  const [p] = await tx.select().from(payment).where(and(eq(payment.submittedBy, input.recordedBy), eq(payment.operationId, input.operationId)));
  if (!p) return null;
  if (p.studentId !== input.studentId || p.branchId !== input.branchId || toCents(p.amount) !== amountCents) {
    throw new ServiceError("operation_conflict", "This cash entry id was already used for a different payment. Start a new entry.");
  }
  const allocations = await tx.select().from(paymentAllocation).where(eq(paymentAllocation.paymentId, p.id)).orderBy(asc(paymentAllocation.createdAt), asc(paymentAllocation.id));
  const [rcpt] = await tx.select().from(receipt).where(eq(receipt.paymentId, p.id)).orderBy(asc(receipt.issuedAt), asc(receipt.id));
  if (!rcpt) throw new ServiceError("operation_conflict", "This cash entry has no receipt to return.");
  return { payment: p, allocations, receipt: rcpt };
}

export function createPaymentService(db: Db, opts: PaymentServiceOptions) {
  const now = () => (opts.now ?? (() => new Date()))();

  return {
    ...createPaymentReads(db),

    /** Whether a receipt still matches what was signed when it was issued. */
    checkReceipt: (verificationCode: string) => verifyReceipt(db, verificationCode, opts.signer),
    /** The same check for the public page, saying no more than that page may. */
    checkReceiptPublicly: (verificationCode: string) => checkReceiptPublicly(db, verificationCode, opts.signer),

    /** A student or staff member submits a bank transfer (or starts a gateway payment). It waits for verification. */
    async submitPayment(input: SubmitPaymentInput): Promise<PaymentRow> {
      const cents = (() => {
        try {
          return toCents(input.amount);
        } catch {
          throw new ServiceError("invalid_input", "The amount is not a valid money value.");
        }
      })();
      if (cents <= 0) throw new ServiceError("invalid_input", "The amount must be positive.");
      return db.transaction(async (tx) => {
        const [method] = await tx.select().from(paymentMethod).where(eq(paymentMethod.id, input.paymentMethodId));
        if (!method || !method.isActive) throw new ServiceError("payment_method_invalid", "This payment method is not available.");
        if (method.type === "cash") {
          throw new ServiceError("payment_method_invalid", "Cash is recorded by staff, not submitted.");
        }
        if (method.type === "bank_transfer") {
          if (!input.bankAccountId) throw new ServiceError("bank_account_invalid", "Choose the bank account you paid into.");
          // Shared lock: an edit of the account waits for this payment, and this payment reads what an edit already under way leaves.
          const [acct] = await tx.select().from(bankAccount).where(eq(bankAccount.id, input.bankAccountId)).for("share");
          if (!acct || !acct.isActive || acct.branchId !== input.branchId) {
            throw new ServiceError("bank_account_invalid", "This bank account is not available for this branch.");
          }
          const shown = input.shownAccount;
          // The details can be corrected until a first payment uses the account, so the payer may have paid what the page showed before that.
          if (shown && (acct.bankName !== shown.bankName || acct.accountNumber !== shown.accountNumber)) {
            throw new ServiceError("bank_account_invalid", "These bank details have changed. Check them before sending again. If you already paid into the old account, contact the office.");
          }
          if ((opts.requireSlip ?? true) && !input.slipFileId) {
            throw new ServiceError("slip_required", "Upload the payment slip as proof.");
          }
        }
        if (input.limits) await checkPortalLimits(tx, input, cents, input.limits.maxPending);
        try {
          const [row] = await tx
            .insert(payment)
            .values({
              studentId: input.studentId,
              branchId: input.branchId,
              paymentMethodId: input.paymentMethodId,
              bankAccountId: input.bankAccountId ?? null,
              slipFileId: input.slipFileId ?? null,
              amount: fromCents(cents),
              paidOn: input.paidOn ?? null,
              referenceNo: input.referenceNo?.trim() || null,
              submittedBy: input.submittedBy,
            })
            .returning();
          return row!;
        } catch (err) {
          if (isUniqueViolation(err, "payment_bank_reference_uq")) {
            throw new ServiceError("duplicate_reference", "This bank reference was already used on this account.");
          }
          throw err;
        }
      });
    },

    /** E3 to E7, E12, E13: verify and allocate in one transaction, then issue the receipt. */
    verifyPayment(input: VerifyPaymentInput): Promise<VerifiedEvent> {
      return db.transaction(async (tx) => {
        const p = await lockPayment(tx, input.paymentId);
        return verifyInTx(tx, p, input, input.verifiedBy, opts, "payment.verify");
      });
    },

    /** E11: staff record cash. The payment is created already verified and gets its receipt immediately. */
    recordCashPayment(input: RecordCashInput): Promise<VerifiedEvent> {
      const cents = toCents(input.amount);
      if (cents <= 0) throw new ServiceError("invalid_input", "The amount must be positive.");
      return db.transaction(async (tx) => {
        const earlier = await earlierCash(tx, input, cents);
        if (earlier) return earlier;
        const [method] = await tx
          .select()
          .from(paymentMethod)
          .where(and(eq(paymentMethod.type, "cash"), eq(paymentMethod.isActive, true)));
        if (!method) throw new ServiceError("payment_method_invalid", "Cash payments are not enabled.");
        const [row] = await tx
          .insert(payment)
          .values({
            studentId: input.studentId,
            branchId: input.branchId,
            paymentMethodId: method.id,
            amount: fromCents(cents),
            paidOn: input.paidOn ?? (await todayFor(tx, now())),
            referenceNo: input.referenceNo?.trim() || null,
            submittedBy: input.recordedBy,
            operationId: input.operationId ?? null,
          })
          .onConflictDoNothing({ target: [payment.submittedBy, payment.operationId], where: sql`${payment.operationId} IS NOT NULL` })
          .returning();
        // Another request with the same id committed between the look-up above and this insert: answer with what it made.
        if (!row) return (await earlierCash(tx, input, cents))!;
        return verifyInTx(tx, row, input, input.recordedBy, opts, "payment.record_cash");
      });
    },

    /** E8: a pending payment is rejected with a reason. Nothing is allocated. */
    rejectPayment(input: RejectPaymentInput): Promise<PaymentRow> {
      if (!input.reason.trim()) throw new ServiceError("reason_required", "A rejection reason is required.");
      return db.transaction(async (tx) => {
        const p = await lockPayment(tx, input.paymentId);
        if (p.status !== "pending_verification") {
          throw new ServiceError("payment_not_pending", `Payment is ${p.status}, so it cannot be rejected.`);
        }
        const [row] = await tx
          .update(payment)
          .set({ status: "rejected", rejectionReason: input.reason.trim() })
          .where(eq(payment.id, p.id))
          .returning();
        await audit(tx, input.rejectedBy, "payment.reject", p.id, { status: p.status }, { status: "rejected" }, input.reason.trim());
        return row!;
      });
    },

    /** E9: void a verified payment. Allocations are reversed (kept), caches recomputed, the receipt voided, and the audit log written. */
    voidPayment(input: VoidPaymentInput): Promise<VoidedEvent> {
      if (!input.reason.trim()) throw new ServiceError("reason_required", "A void reason is required.");
      return db.transaction(async (tx) => {
        const p = await lockPayment(tx, input.paymentId);
        if (p.status !== "verified") {
          throw new ServiceError("payment_not_verified", `Payment is ${p.status}, so it cannot be voided.`);
        }
        const at = now();
        const active = await tx
          .select()
          .from(paymentAllocation)
          .where(and(eq(paymentAllocation.paymentId, p.id), isNull(paymentAllocation.reversedAt)));
        const invoiceIds = [...new Set(active.map((a) => a.invoiceId))].sort();
        if (invoiceIds.length > 0) {
          await tx.select().from(invoice).where(inArray(invoice.id, invoiceIds)).orderBy(asc(invoice.id)).for("update");
        }
        const reversedAllocations =
          active.length === 0
            ? []
            : await tx
                .update(paymentAllocation)
                .set({ reversedAt: at })
                .where(and(eq(paymentAllocation.paymentId, p.id), isNull(paymentAllocation.reversedAt)))
                .returning();
        const [row] = await tx
          .update(payment)
          .set({ status: "voided", voidReason: input.reason.trim(), voidedBy: input.voidedBy, voidedAt: at })
          .where(eq(payment.id, p.id))
          .returning();
        await tx.update(receipt).set({ status: "void" }).where(and(eq(receipt.paymentId, p.id), eq(receipt.status, "issued")));
        for (const id of invoiceIds) await refreshInvoiceCaches(tx, id);
        await audit(tx, input.voidedBy, "payment.void", p.id, { status: "verified" }, { status: "voided" }, input.reason.trim());
        const event = { payment: row!, reversedAllocations };
        await opts.hooks?.afterVoid?.(tx, event);
        return event;
      });
    },
  };
}


// ---- reads for the admin screen (no writes, no row locks)

export type PaymentStatusName = (typeof PAYMENT_STATUSES)[number];
type Scope = "all" | string[];

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** One read-only snapshot for a response made of several queries, so its counts, rows and detail parts describe the same moment. */
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const hasNoBranch = (scope: Scope) => scope !== "all" && scope.length === 0;
const zeroCounts = (): Record<PaymentStatusName, number> => Object.fromEntries(PAYMENT_STATUSES.map((s) => [s, 0])) as Record<PaymentStatusName, number>;

/** The columns every payment row of the screen carries, joined to the names the screen shows. */
const paymentView = () => ({
  id: payment.id,
  status: payment.status,
  amount: payment.amount,
  paidOn: payment.paidOn,
  referenceNo: payment.referenceNo,
  submittedAt: payment.submittedAt,
  verifiedAt: payment.verifiedAt,
  voidedAt: payment.voidedAt,
  rejectionReason: payment.rejectionReason,
  voidReason: payment.voidReason,
  studentId: student.id,
  studentNo: student.studentNo,
  studentName: student.fullName,
  branchId: branch.id,
  branchName: branch.name,
  methodId: paymentMethod.id,
  methodType: paymentMethod.type,
  methodLabel: paymentMethod.label,
  bankName: bankAccount.bankName,
  bankAccountEnd: sql<string | null>`right(${bankAccount.accountNumber}, 4)`,
  hasSlip: sql<boolean>`${payment.slipFileId} IS NOT NULL`,
  receiptNo: receipt.receiptNo,
});

function paymentFrom<T extends { from: (t: typeof payment) => any }>(q: T) {
  return (q.from(payment) as any)
    .innerJoin(student, eq(student.id, payment.studentId))
    .innerJoin(branch, eq(branch.id, payment.branchId))
    .innerJoin(paymentMethod, eq(paymentMethod.id, payment.paymentMethodId))
    .leftJoin(bankAccount, eq(bankAccount.id, payment.bankAccountId))
    .leftJoin(receipt, and(eq(receipt.paymentId, payment.id), eq(receipt.status, "issued")));
}

function createPaymentReads(db: Db) {
  const money = (cents: number) => fromCents(cents);

  /** The student's open invoices and payable items in one branch, plus the default split of `amount` (what verify does when no lines are chosen). */
  async function openFor(studentId: string, branchId: string, amount: string | null) {
    return db.transaction(async (tx) => {
      const { invoices, items } = await loadOpenItems(tx, { studentId, branchId }, undefined, false);
      const ids = items.map((i) => i.itemId);
      const labels = ids.length === 0 ? [] : await tx.select({ id: invoiceItem.id, kind: invoiceItem.kind, description: invoiceItem.description }).from(invoiceItem).where(inArray(invoiceItem.id, ids));
      const label = new Map(labels.map((l) => [l.id, l]));
      const byInvoice = new Map<string, OpenItem[]>();
      for (const it of items) byInvoice.set(it.invoiceId, [...(byInvoice.get(it.invoiceId) ?? []), it]);
      const withItems = invoices.filter((inv) => byInvoice.has(inv.id));
      let split: { allocations: { invoiceId: string; invoiceItemId: string; amount: string }[]; unallocated: string } | null = null;
      if (amount !== null) {
        const plan = planAllocation(
          toCents(amount),
          withItems.map((inv) => ({
            invoiceId: inv.id,
            issuedOn: inv.issuedOn,
            dueDate: inv.dueDate,
            items: (byInvoice.get(inv.id) ?? []).map((i) => ({ id: i.itemId, weight: i.outstanding })),
          })),
        );
        split = {
          allocations: plan.allocations.map((a) => ({ invoiceId: a.invoiceId, invoiceItemId: a.invoiceItemId, amount: money(a.cents) })),
          unallocated: money(plan.unallocated),
        };
      }
      return {
        invoices: withItems.map((inv) => ({ id: inv.id, issuedOn: inv.issuedOn, dueDate: inv.dueDate, status: inv.status, total: inv.total, amountPaid: inv.amountPaid })),
        items: items.map((i) => ({
          invoiceId: i.invoiceId,
          itemId: i.itemId,
          kind: label.get(i.itemId)?.kind ?? "",
          description: label.get(i.itemId)?.description ?? null,
          outstanding: money(i.outstanding),
        })),
        defaultSplit: split,
      };
    });
  }

  return {
    /** The register: filtered, paged, newest submission first, with per-status counts that ignore the status filter. `scope` is the caller's payments.verify branches (I2). */
    async list(input: { scope: Scope; status?: PaymentStatusName; search?: string; branchId?: string; methodId?: string; from?: string; to?: string; limit?: number; offset?: number }, within?: Tx) {
      if (hasNoBranch(input.scope)) return { payments: [], total: 0, counts: zeroCounts() };
      for (const d of [input.from, input.to]) if (d !== undefined && !(DAY.test(d) && isCalendarDay(d))) throw new ServiceError("invalid_input", "Dates are written YYYY-MM-DD.");
      const read = async (tx: Tx) => {
        const tz = (await loadOrganization(tx)).timezone;
        const base: SQL[] = [];
        if (input.scope !== "all") base.push(inArray(payment.branchId, input.scope));
        if (input.branchId) base.push(eq(payment.branchId, input.branchId));
        if (input.methodId) base.push(eq(payment.paymentMethodId, input.methodId));
        const term = (input.search ?? "").trim().slice(0, 100);
        if (term) {
          const like = `%${likeEscape(term)}%`;
          // A receipt number finds its payment whatever the receipt's standing: a voided payment is found by the number printed on it.
          const rs = alias(receipt, "receipt_search");
          base.push(
            sql`(${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like} OR ${payment.referenceNo} ILIKE ${like} OR EXISTS (SELECT 1 FROM ${receipt} AS ${rs} WHERE ${rs.paymentId} = ${payment.id} AND ${rs.receiptNo} ILIKE ${like}))`
          );
        }
        const day = sql`(${payment.submittedAt} AT TIME ZONE ${tz})::date`;
        if (input.from) base.push(sql`${day} >= ${input.from}::date`);
        if (input.to) base.push(sql`${day} <= ${input.to}::date`);
        const where = and(...base, input.status ? eq(payment.status, input.status) : undefined);
        const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
        const offset = Math.max(input.offset ?? 0, 0);

        const countRows = await tx
          .select({ status: payment.status, n: sqlCount })
          .from(payment)
          .innerJoin(student, eq(student.id, payment.studentId))
          .where(and(...base))
          .groupBy(payment.status);
        const counts = zeroCounts();
        for (const r of countRows) counts[r.status as PaymentStatusName] = r.n;
        const total = input.status ? counts[input.status] : Object.values(counts).reduce((a, b) => a + b, 0);

        const rows = await paymentFrom(tx.select(paymentView()))
          .where(where)
          .orderBy(desc(payment.submittedAt), desc(payment.id))
          .limit(limit)
          .offset(offset);
        return { payments: rows as PaymentListRow[], total, counts };
      };
      // A caller that already holds a snapshot passes it, and the register is read inside it.
      return within ? read(within) : db.transaction(read, SNAPSHOT);
    },

    /** One payment with its allocations, receipts and slip details. The caller has already checked the permission in `branchId`. */
    async detail(paymentId: string) {
      return db.transaction(async (tx) => {
        const [row] = (await paymentFrom(tx.select(paymentView())).where(eq(payment.id, paymentId))) as PaymentListRow[];
        if (!row) throw new ServiceError("not_found", "Payment not found.");
        const [raw] = await tx.select({ slipFileId: payment.slipFileId, submittedBy: payment.submittedBy, verifiedBy: payment.verifiedBy, voidedBy: payment.voidedBy }).from(payment).where(eq(payment.id, paymentId));
        const slip = raw?.slipFileId ? (await tx.select({ id: file.id, mimeType: file.mimeType, sizeBytes: file.sizeBytes }).from(file).where(eq(file.id, raw.slipFileId)))[0] ?? null : null;
        const allocations = await tx
          .select({
            id: paymentAllocation.id,
            invoiceId: paymentAllocation.invoiceId,
            invoiceItemId: paymentAllocation.invoiceItemId,
            amount: paymentAllocation.amount,
            reversedAt: paymentAllocation.reversedAt,
            issuedOn: invoice.issuedOn,
            dueDate: invoice.dueDate,
            itemKind: invoiceItem.kind,
            itemDescription: invoiceItem.description,
          })
          .from(paymentAllocation)
          .innerJoin(invoice, eq(invoice.id, paymentAllocation.invoiceId))
          .innerJoin(invoiceItem, eq(invoiceItem.id, paymentAllocation.invoiceItemId))
          .where(eq(paymentAllocation.paymentId, paymentId))
          .orderBy(asc(invoice.dueDate), asc(invoice.id), asc(paymentAllocation.id));
        const receipts = await tx
          .select({ id: receipt.id, receiptNo: receipt.receiptNo, status: receipt.status, issuedAt: receipt.issuedAt })
          .from(receipt)
          .where(eq(receipt.paymentId, paymentId))
          .orderBy(asc(receipt.issuedAt), asc(receipt.id));
        const userIds = [raw?.submittedBy, raw?.verifiedBy, raw?.voidedBy].filter((v): v is string => !!v);
        const people = userIds.length === 0 ? [] : await tx.select({ id: user.id, name: user.name, email: user.email }).from(user).where(inArray(user.id, userIds));
        const nameOf = (id: string | null | undefined) => {
          const u = people.find((p) => p.id === id);
          return u ? u.name || u.email || null : null;
        };
        return {
          payment: row,
          slip,
          submittedByName: nameOf(raw?.submittedBy),
          verifiedByName: nameOf(raw?.verifiedBy),
          voidedByName: nameOf(raw?.voidedBy),
          allocations,
          receipts,
        };
      }, SNAPSHOT);
    },

    /** What a pending payment can be allocated to, and the default split verify would use. */
    async openItemsOf(paymentId: string) {
      const [p] = await db.select().from(payment).where(eq(payment.id, paymentId));
      if (!p) throw new ServiceError("not_found", "Payment not found.");
      if (p.status !== "pending_verification") throw new ServiceError("payment_not_pending", `Payment is ${p.status}, so it has nothing to allocate.`);
      return { payment: { id: p.id, amount: p.amount, studentId: p.studentId, branchId: p.branchId }, ...(await openFor(p.studentId, p.branchId, p.amount)) };
    },

    /** The same for cash that is about to be recorded: the student's open items in one branch and the default split of `amount`, when given. */
    async openItemsFor(input: { studentId: string; branchId: string; amount?: string }) {
      if (input.amount !== undefined) {
        let cents: number;
        try {
          cents = toCents(input.amount);
        } catch {
          throw new ServiceError("invalid_input", "The amount is not a valid money value.");
        }
        if (cents <= 0) throw new ServiceError("invalid_input", "The amount must be positive.");
      }
      return openFor(input.studentId, input.branchId, input.amount ?? null);
    },

    /** Cash entry's picker: students with at least one open invoice in a branch of `scope` (payments.record_cash). Cash with nothing to pay cannot be verified (E4). */
    async cashStudents(input: { scope: Scope; search: string; limit?: number }) {
      const term = input.search.trim().slice(0, 100);
      if (term.length < 2 || hasNoBranch(input.scope)) return { students: [] };
      const like = `%${likeEscape(term)}%`;
      const conds: SQL[] = [inArray(invoice.status, [...OPEN_INVOICE_STATUSES]), sql`(${student.fullName} ILIKE ${like} OR ${student.studentNo} ILIKE ${like})`];
      if (input.scope !== "all") conds.push(inArray(invoice.branchId, input.scope));
      const students = await db
        .select({ studentId: student.id, studentNo: student.studentNo, fullName: student.fullName, branchId: branch.id, branchName: branch.name, openInvoices: sqlCount })
        .from(invoice)
        .innerJoin(student, eq(student.id, invoice.studentId))
        .innerJoin(branch, eq(branch.id, invoice.branchId))
        .where(and(...conds))
        .groupBy(student.id, student.studentNo, student.fullName, branch.id, branch.name)
        .orderBy(asc(student.fullName), asc(student.studentNo), asc(student.id), asc(branch.name), asc(branch.id))
        .limit(Math.min(Math.max(input.limit ?? 8, 1), 20));
      return { students };
    },

    /** Filter and form options: active methods, active bank accounts and the branches of `scope`. */
    async options(input: { scope: Scope }) {
      if (hasNoBranch(input.scope)) return { methods: [], bankAccounts: [], branches: [] };
      const inScope = (col: any) => (input.scope === "all" ? undefined : inArray(col, input.scope));
      const methods = await db.select({ id: paymentMethod.id, type: paymentMethod.type, label: paymentMethod.label }).from(paymentMethod).where(eq(paymentMethod.isActive, true)).orderBy(asc(paymentMethod.label), asc(paymentMethod.id));
      const bankAccounts = await db
        .select({ id: bankAccount.id, branchId: bankAccount.branchId, bankName: bankAccount.bankName, accountName: bankAccount.accountName, accountEnd: sql<string>`right(${bankAccount.accountNumber}, 4)` })
        .from(bankAccount)
        .where(and(eq(bankAccount.isActive, true), inScope(bankAccount.branchId)))
        .orderBy(asc(bankAccount.bankName), asc(bankAccount.id));
      const branches = await db.select({ id: branch.id, name: branch.name }).from(branch).where(inScope(branch.id)).orderBy(asc(branch.name), asc(branch.id));
      return { methods, bankAccounts, branches };
    },
  };
}

export type PaymentListRow = {
  id: string;
  status: string;
  amount: string;
  paidOn: string | null;
  referenceNo: string | null;
  submittedAt: Date;
  verifiedAt: Date | null;
  voidedAt: Date | null;
  rejectionReason: string | null;
  voidReason: string | null;
  studentId: string;
  studentNo: string;
  studentName: string;
  branchId: string;
  branchName: string;
  methodId: string;
  methodType: string;
  methodLabel: string;
  bankName: string | null;
  bankAccountEnd: string | null;
  hasSlip: boolean;
  receiptNo: string | null;
};

export type PaymentService = ReturnType<typeof createPaymentService>;
