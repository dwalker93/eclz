import { course, enrollment, feeException } from "@workspace/db/schema";
import { branchScope, createPromotionAdminService, FEE_EXCEPTION_STATUSES, isCalendarDay, PROMOTION_ITEM_DECISIONS, PROMOTION_RUN_STATUSES, requirePermission, ServiceError, type Db, type FeeExceptionService, type PayoutService, type PromotionService } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { requireOwnUpload } from "./files";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31.");
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const reason = z.string().trim().min(3).max(500);

export interface MoneyRouteDeps {
  db: Db;
  feeExceptions: FeeExceptionService;
  promotion: PromotionService;
  payouts: PayoutService;
}

/**
 * Fee exceptions, yearly promotion and teacher payouts of the admin portal. Fee exceptions use the branch of their course. Promotion and
 * payouts span the whole institute (every student and every branch's commission), so they need an all-branches assignment (I2).
 */
export function addMoneyRoutes(app: Hono<Env>, { db, feeExceptions, promotion, payouts }: MoneyRouteDeps) {
  const promotionReads = createPromotionAdminService(db);
  async function enrollmentBranch(enrollmentId: string): Promise<string> {
    const [r] = await db.select({ branchId: course.branchId }).from(enrollment).innerJoin(course, eq(course.id, enrollment.courseId)).where(eq(enrollment.id, enrollmentId));
    if (!r) throw new ServiceError("not_found", "Enrolment not found.");
    return r.branchId;
  }
  const orgWide = (c: { get: (k: "principal") => { userId: string } }, code: "promotion.run" | "payouts.manage") => requirePermission(db, c.get("principal").userId, code);

  // ---- fee exceptions

  /** The caller's `fees.override` branches; with none, reading is refused like any other screen the caller has no permission for. */
  async function exceptionScope(userId: string): Promise<"all" | string[]> {
    const scope = await branchScope(db, userId, "fees.override");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the fees.override permission.");
    return scope;
  }

  // Registered before anything with a path parameter, so "summary" is never read as an id.
  app.get("/fee-exceptions/summary", async (c) => c.json(await feeExceptions.summary({ scope: await exceptionScope(c.get("principal").userId) })));

  // The add form's picker. Scoped to the caller's `fees.override` branches and active enrolments, so adding an exception needs nothing but that permission.
  app.get("/fee-exceptions/students", async (c) => {
    const scope = await exceptionScope(c.get("principal").userId);
    const q = z.object({ q: z.string().max(100).default(""), limit: z.coerce.number().int().min(1).max(20).optional() }).strict().parse(c.req.query());
    return c.json(await feeExceptions.pickStudents({ scope, search: q.q, limit: q.limit }));
  });

  app.get("/fee-exceptions/enrollments", async (c) => {
    const scope = await exceptionScope(c.get("principal").userId);
    const q = z.object({ studentId: uuid }).strict().parse(c.req.query());
    return c.json(await feeExceptions.pickEnrollments({ scope, studentId: q.studentId }));
  });

  app.get("/fee-exceptions", async (c) => {
    const scope = await exceptionScope(c.get("principal").userId);
    const q = z
      .object({
        q: z.string().max(100).optional(),
        courseId: uuid.optional(),
        kind: z.enum(["alternate_option", "discount"]).optional(),
        status: z.enum(FEE_EXCEPTION_STATUSES).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...filters } = q;
    return c.json(await feeExceptions.list({ scope, search, ...filters }));
  });

  app.post("/fee-exceptions", async (c) => {
    const user = c.get("principal").userId;
    const b = await jsonBody(
      c,
      z.object({
        enrollmentId: uuid,
        kind: z.enum(["alternate_option", "discount"]),
        alternateFeeStructureId: uuid.optional(),
        discountType: z.enum(["percent", "fixed"]).optional(),
        discountValue: money.optional(),
        effectiveFrom: day,
        effectiveTo: day.nullish(),
        reason,
      }),
    );
    await requirePermission(db, user, "fees.override", { branchId: await enrollmentBranch(b.enrollmentId) });
    return c.json({ exception: await feeExceptions.createFeeException({ ...b, createdBy: user }) }, 201);
  });

  app.post("/fee-exceptions/:id/end", async (c) => {
    const user = c.get("principal").userId;
    const id = uuid.parse(c.req.param("id"));
    const [ex] = await db.select({ enrollmentId: feeException.enrollmentId }).from(feeException).where(eq(feeException.id, id));
    if (!ex) throw new ServiceError("not_found", "Exception not found.");
    await requirePermission(db, user, "fees.override", { branchId: await enrollmentBranch(ex.enrollmentId) });
    const b = await jsonBody(c, z.object({ effectiveTo: day.optional() }));
    return c.json({ exception: await feeExceptions.endFeeException({ exceptionId: id, endedBy: user, effectiveTo: b.effectiveTo }) });
  });

  // ---- promotion

  app.post("/promotion/runs", async (c) => {
    await orgWide(c, "promotion.run");
    const b = await jsonBody(c, z.object({ effectiveDate: day.optional(), note: z.string().max(300).optional() }));
    return c.json(await promotion.createDraft({ ...b, performedBy: c.get("principal").userId }), 201);
  });

  // The screen's reads: the runs, one run for review (paged), and the classes one item may move to. All no-store; all-branches `promotion.run` like the writes.
  app.get("/promotion/runs", async (c) => {
    await orgWide(c, "promotion.run");
    const q = z
      .object({ status: z.enum(PROMOTION_RUN_STATUSES).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), offset: z.coerce.number().int().min(0).optional() })
      .strict()
      .parse(c.req.query());
    c.header("cache-control", "no-store");
    return c.json(await promotionReads.runs(q));
  });

  app.get("/promotion/runs/:id/review", async (c) => {
    await orgWide(c, "promotion.run");
    const q = z
      .object({
        q: z.string().max(100).optional(),
        decision: z.enum(PROMOTION_ITEM_DECISIONS).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    c.header("cache-control", "no-store");
    return c.json(await promotionReads.review({ runId: uuid.parse(c.req.param("id")), search: q.q, decision: q.decision, limit: q.limit, offset: q.offset }));
  });

  app.get("/promotion/runs/:id/items/:itemId/targets", async (c) => {
    await orgWide(c, "promotion.run");
    c.header("cache-control", "no-store");
    return c.json(await promotionReads.targets({ runId: uuid.parse(c.req.param("id")), itemId: uuid.parse(c.req.param("itemId")) }));
  });

  app.get("/promotion/runs/:id", async (c) => {
    await orgWide(c, "promotion.run");
    return c.json(await promotion.getRun({ runId: uuid.parse(c.req.param("id")) }));
  });

  app.put("/promotion/runs/:id/items/:itemId", async (c) => {
    await orgWide(c, "promotion.run");
    const b = await jsonBody(c, z.object({ decision: z.enum(["move", "stay", "skip", "needs_review"]), toCourseId: uuid.nullish(), note: z.string().max(300).nullish() }));
    return c.json({ item: await promotion.updateItem({ runId: uuid.parse(c.req.param("id")), itemId: uuid.parse(c.req.param("itemId")), ...b }) });
  });

  app.put("/promotion/runs/:id/effective-date", async (c) => {
    await orgWide(c, "promotion.run");
    const b = await jsonBody(c, z.object({ effectiveDate: day }));
    return c.json({ run: await promotion.setEffectiveDate({ runId: uuid.parse(c.req.param("id")), ...b }) });
  });

  app.post("/promotion/runs/:id/discard", async (c) => {
    await orgWide(c, "promotion.run");
    return c.json({ run: await promotion.discardDraft({ runId: uuid.parse(c.req.param("id")), discardedBy: c.get("principal").userId }) });
  });

  app.post("/promotion/runs/:id/confirm", async (c) => {
    await orgWide(c, "promotion.run");
    const b = await jsonBody(c, z.object({ expectedRevision: z.number().int().min(0) }));
    const r = await promotion.confirm({ runId: uuid.parse(c.req.param("id")), confirmedBy: c.get("principal").userId, ...b });
    return c.json(r, r.status === "blocked" ? 409 : 200);
  });

  app.post("/enrollments/:id/clear-billing-grade", async (c) => {
    const user = c.get("principal").userId;
    const id = uuid.parse(c.req.param("id"));
    await requirePermission(db, user, "fees.override", { branchId: await enrollmentBranch(id) });
    const b = await jsonBody(c, z.object({ reason, fromDate: day.optional() }));
    return c.json(await promotion.clearBillingGrade({ enrollmentId: id, clearedBy: user, ...b }));
  });

  // ---- payouts

  app.get("/payouts/preview", async (c) => {
    await orgWide(c, "payouts.manage");
    const q = z.object({ lecturerId: uuid, periodEnd: day.optional() }).parse(c.req.query());
    return c.json(await payouts.previewPayout(q));
  });

  /** Every lecturer with accrued, unpaid entries and what a payout would hold now. Registered before `/payouts/:id`. */
  app.get("/payouts/balances", async (c) => {
    await orgWide(c, "payouts.manage");
    z.object({}).strict().parse(c.req.query());
    return c.json({ balances: await payouts.balances() });
  });

  app.get("/payouts", async (c) => {
    await orgWide(c, "payouts.manage");
    const q = z
      .object({
        lecturerId: uuid.optional(),
        status: z.enum(["draft", "approved", "paid"]).optional(),
        q: z.string().max(100).optional(),
        from: day.optional(),
        to: day.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    return c.json(await payouts.registerPayouts({ lecturerId: q.lecturerId, status: q.status, search: q.q, from: q.from, to: q.to, limit: q.limit, offset: q.offset }));
  });

  app.get("/payouts/:id", async (c) => {
    await orgWide(c, "payouts.manage");
    return c.json(await payouts.payoutDetail({ payoutId: uuid.parse(c.req.param("id")) }));
  });

  app.post("/payouts", async (c) => {
    await orgWide(c, "payouts.manage");
    const b = await jsonBody(c, z.object({ lecturerId: uuid, periodEnd: day, periodStart: day.optional() }));
    const r = await payouts.createPayout({ ...b, createdBy: c.get("principal").userId });
    return c.json(r, r.status === "created" ? 201 : 200);
  });

  app.post("/payouts/:id/refresh", async (c) => {
    await orgWide(c, "payouts.manage");
    return c.json(await payouts.refreshDraft({ payoutId: uuid.parse(c.req.param("id")) }));
  });

  app.post("/payouts/:id/approve", async (c) => {
    await orgWide(c, "payouts.manage");
    const b = await jsonBody(c, z.object({ expectedNet: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/) }));
    const { status, ...r } = await payouts.approvePayout({ payoutId: uuid.parse(c.req.param("id")), approvedBy: c.get("principal").userId, ...b });
    if (status === "changed") {
      const message = `The amount changed to ${r.payout.netPayable} because a payment was voided. Nothing was approved. Check the new totals and approve again.`;
      return c.json({ error: { code: "payout_changed", message } }, 409);
    }
    // Same top-level shape as refresh: { payout, pulledReversals }.
    return c.json(r);
  });

  app.post("/payouts/:id/paid", async (c) => {
    await orgWide(c, "payouts.manage");
    const b = await jsonBody(c, z.object({ paymentReference: z.string().trim().min(1).max(100), paidOn: day.nullish(), proofFileId: uuid.nullish() }));
    if (b.proofFileId) await requireOwnUpload(db, c.get("principal").userId, b.proofFileId, "payout_proof");
    return c.json({ payout: await payouts.markPaid({ payoutId: uuid.parse(c.req.param("id")), paidBy: c.get("principal").userId, ...b }) });
  });

  app.post("/payouts/:id/discard", async (c) => {
    await orgWide(c, "payouts.manage");
    const b = await jsonBody(c, z.object({ reason: z.string().max(300).optional() }));
    return c.json(await payouts.discardDraft({ payoutId: uuid.parse(c.req.param("id")), discardedBy: c.get("principal").userId, ...b }));
  });
}
