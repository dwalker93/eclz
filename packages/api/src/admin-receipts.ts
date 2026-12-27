import { branchScope, createReceiptAdminService, requirePermission, ServiceError, type Db, type PaymentService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), "Dates are written YYYY-MM-DD.");

/** Receipts, read only, and the signed-in person's own name for the profile menu. The permission is `payments.verify`, as for the Payments register. */
export function addReceiptRoutes(app: Hono<Env>, { db, payments }: { db: Db; payments: PaymentService }) {
  const receipts = createReceiptAdminService(db);

  async function allowed(userId: string, by: { id: string } | { paymentId: string }) {
    const found = await receipts.locate(by);
    await requirePermission(db, userId, "payments.verify", { branchId: found.branchId });
    return found.id;
  }

  app.get("/account", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await receipts.account(c.get("principal").userId));
  });

  app.get("/receipts", async (c) => {
    const scope = await branchScope(db, c.get("principal").userId, "payments.verify");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the payments.verify permission.");
    const q = z
      .object({
        q: z.string().max(100).optional(),
        branchId: uuid.optional(),
        status: z.enum(["issued", "void"]).optional(),
        from: day.optional(),
        to: day.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    c.header("cache-control", "no-store");
    return c.json(await receipts.list({ scope, search, ...rest }));
  });

  app.get("/receipts/by-payment/:paymentId", async (c) => {
    const id = await allowed(c.get("principal").userId, { paymentId: uuid.parse(c.req.param("paymentId")) });
    c.header("cache-control", "no-store");
    return c.json(await receipts.detail(id));
  });

  app.get("/receipts/:id", async (c) => {
    const id = await allowed(c.get("principal").userId, { id: uuid.parse(c.req.param("id")) });
    c.header("cache-control", "no-store");
    return c.json(await receipts.detail(id));
  });

  app.get("/receipts/:id/check", async (c) => {
    const id = await allowed(c.get("principal").userId, { id: uuid.parse(c.req.param("id")) });
    const result = await payments.checkReceipt(await receipts.codeOf(id));
    c.header("cache-control", "no-store");
    return c.json({ valid: result.valid, reason: result.valid ? null : result.reason });
  });
}
