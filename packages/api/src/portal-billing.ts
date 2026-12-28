import { createPortalBillingService, createReceiptAdminService, isCalendarDay, MAX_PENDING_PORTAL_PAYMENTS, ServiceError, type Db, type PaymentService } from "@workspace/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Storage } from "./admin-files";
import { createUploads, requireOwnUpload } from "./files";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31.");

/**
 * A student's billing, for the student portal and, under `/children/:id`, for the parent portal. `studentOf` decides whose it is and refuses
 * anyone else's; the session checks of the router it is added to have already run.
 */
export function addBillingRoutes(
  app: Hono<Env>,
  { db, payments, storage, prefix, studentOf }: { db: Db; payments: PaymentService; storage?: Storage; prefix: string; studentOf: (c: Context<Env>) => Promise<string> },
) {
  const billing = createPortalBillingService(db);
  const receipts = createReceiptAdminService(db);
  const user = (c: Context<Env>) => c.get("principal").userId;
  const uploads = () => {
    if (!storage) throw new ServiceError("module_disabled", "Payment slips cannot be uploaded yet. Please contact the office.");
    return createUploads({ db, ...storage });
  };

  app.get(`${prefix}/billing`, async (c) => {
    const found = await billing.billing(await studentOf(c));
    c.header("cache-control", "no-store");
    return c.json({ ...found, uploadsOn: !!storage });
  });

  // Uploading a slip does not name a student: it belongs to the person, and is tied to a student when the payment is sent.
  app.post("/uploads", async (c) => {
    const b = await jsonBody(c, z.object({ purpose: z.literal("payment_slip"), type: z.string().max(100), size: z.number().int() }).strict());
    c.header("cache-control", "no-store");
    return c.json(await uploads().start({ user: user(c), ...b }));
  });
  app.post("/uploads/complete", async (c) => {
    const b = await jsonBody(c, z.object({ token: z.string().max(2000) }).strict());
    return c.json(await uploads().finish({ user: user(c), ...b }), 201);
  });

  app.post(`${prefix}/payments`, async (c) => {
    const studentId = await studentOf(c);
    const b = await jsonBody(
      c,
      z.object({ studentId: uuid, bankAccountId: uuid, bankName: z.string().max(200), accountNumber: z.string().max(100), amount: z.string().max(20), paidOn: day, referenceNo: z.string().trim().min(1).max(100), slipFileId: uuid }).strict(),
    );
    // The session may have changed since the page was read (another tab): never pay for a student the payer was not shown.
    if (b.studentId.toLowerCase() !== studentId.toLowerCase()) throw new ServiceError("invalid_input", "This page was showing a different student. Reload the page before sending.");
    await requireOwnUpload(db, user(c), b.slipFileId, "payment_slip");
    await billing.requireNotFuture(b.paidOn);
    const { studentId: _shown, bankName, accountNumber, ...payment } = b;
    const to = await billing.destination(b.bankAccountId);
    const sent = await payments.submitPayment({ ...payment, ...to, shownAccount: { bankName, accountNumber }, studentId, submittedBy: user(c), limits: { maxPending: MAX_PENDING_PORTAL_PAYMENTS } });
    return c.json({ paymentId: sent.id }, 201);
  });

  app.get(`${prefix}/receipts/:receiptId`, async (c) => {
    const receiptId = uuid.parse(c.req.param("receiptId"));
    await billing.requireReceiptOf(await studentOf(c), receiptId);
    c.header("cache-control", "no-store");
    return c.json(await receipts.detail(receiptId));
  });
}
