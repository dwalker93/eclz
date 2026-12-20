import { payment } from "@workspace/db/schema";
import { branchScope, requirePermission, ServiceError, type Db, type PaymentService } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PAYMENT_STATUSES = ["pending_verification", "verified", "rejected", "voided"] as const;

/**
 * Reading payments for the admin screen. Each read is scoped to the caller's branches for the permission that does the work: `payments.verify`
 * for the register, one payment and the allocator, `payments.record_cash` for cash entry. The branch of a payment is read from the record (I2).
 * Registered before anything with a path parameter, so "options" and "cash-students" are never read as ids.
 */
export function addPaymentReadRoutes(app: Hono<Env>, { db, payments }: { db: Db; payments: PaymentService }) {
  async function scopeOf(userId: string, permission: "payments.verify" | "payments.record_cash"): Promise<"all" | string[]> {
    const scope = await branchScope(db, userId, permission);
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", `You do not have the ${permission} permission.`);
    return scope;
  }
  async function verifyOn(userId: string, paymentId: string) {
    const [p] = await db.select({ branchId: payment.branchId }).from(payment).where(eq(payment.id, paymentId));
    if (!p) throw new ServiceError("not_found", "Payment not found.");
    await requirePermission(db, userId, "payments.verify", { branchId: p.branchId });
  }

  app.get("/payments/options", async (c) => {
    const q = z.object({ purpose: z.enum(["verify", "cash"]).default("verify") }).strict().parse(c.req.query());
    const scope = await scopeOf(c.get("principal").userId, q.purpose === "cash" ? "payments.record_cash" : "payments.verify");
    c.header("cache-control", "no-store");
    return c.json(await payments.options({ scope }));
  });

  app.get("/payments/cash-students", async (c) => {
    const scope = await scopeOf(c.get("principal").userId, "payments.record_cash");
    const q = z.object({ q: z.string().max(100).default(""), limit: z.coerce.number().int().min(1).max(20).optional() }).strict().parse(c.req.query());
    c.header("cache-control", "no-store");
    return c.json(await payments.cashStudents({ scope, search: q.q, limit: q.limit }));
  });

  app.get("/payments/cash/open-items", async (c) => {
    const q = z.object({ studentId: uuid, branchId: uuid, amount: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).optional() }).strict().parse(c.req.query());
    await requirePermission(db, c.get("principal").userId, "payments.record_cash", { branchId: q.branchId });
    c.header("cache-control", "no-store");
    return c.json(await payments.openItemsFor(q));
  });

  /** The register. `status` defaults to pending_verification. */
  app.get("/payments", async (c) => {
    const scope = await scopeOf(c.get("principal").userId, "payments.verify");
    const q = z
      .object({
        status: z.enum(PAYMENT_STATUSES).default("pending_verification"),
        q: z.string().max(100).optional(),
        branchId: uuid.optional(),
        methodId: uuid.optional(),
        submittedFrom: day.optional(),
        submittedTo: day.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    c.header("cache-control", "no-store");
    return c.json(await payments.list({ scope, status: q.status, search: q.q, branchId: q.branchId, methodId: q.methodId, from: q.submittedFrom, to: q.submittedTo, limit: q.limit, offset: q.offset }));
  });

  app.get("/payments/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    await verifyOn(c.get("principal").userId, id);
    c.header("cache-control", "no-store");
    return c.json(await payments.detail(id));
  });

  app.get("/payments/:id/open-items", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    await verifyOn(c.get("principal").userId, id);
    c.header("cache-control", "no-store");
    return c.json(await payments.openItemsOf(id));
  });
}
