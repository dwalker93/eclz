import { invoice, INVOICE_STATUSES } from "@workspace/db/schema";
import { authorize, branchScope, isCalendarDay, requirePermission, ServiceError, type Db, type InvoiceAdminService } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31.");
const text = (max: number) => z.string().trim().max(max);

/**
 * The admin invoices screen: the register, one invoice with everything around it, and the two corrections an issued invoice allows (D26). Reads need
 * `invoices.read` and writes `invoices.adjust`, each in the branch of the invoice, which is read from the record and never from the request (I2).
 * Registered before the student routes, so nothing with an id swallows the register.
 */
export function addInvoiceRoutes(app: Hono<Env>, { db, invoices }: { db: Db; invoices: InvoiceAdminService }) {
  async function inBranchOf(userId: string, invoiceId: string, permission: "invoices.read" | "invoices.adjust") {
    const [inv] = await db.select({ branchId: invoice.branchId }).from(invoice).where(eq(invoice.id, invoiceId));
    if (!inv) throw new ServiceError("not_found", "Invoice not found.");
    await requirePermission(db, userId, permission, { branchId: inv.branchId });
  }

  app.get("/invoices", async (c) => {
    const scope = await branchScope(db, c.get("principal").userId, "invoices.read");
    if (scope !== "all" && scope.length === 0) throw new ServiceError("forbidden", "You do not have the invoices.read permission.");
    const q = z
      .object({
        status: z.enum(INVOICE_STATUSES).optional(),
        q: z.string().max(100).optional(),
        branchId: uuid.optional(),
        issuedFrom: day.optional(),
        issuedTo: day.optional(),
        dueFrom: day.optional(),
        dueTo: day.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    c.header("cache-control", "no-store");
    return c.json(await invoices.list({ scope, search, ...rest }));
  });

  app.get("/invoices/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const user = c.get("principal").userId;
    await inBranchOf(user, id, "invoices.read");
    c.header("cache-control", "no-store");
    const found = await invoices.detail(id);
    // Whether the screen offers the two corrections. Only a hint for the buttons: the write routes check the permission again.
    const canAdjust = await authorize(db, user, "invoices.adjust", { branchId: found.invoice.branchId });
    return c.json({ ...found, canAdjust });
  });

  app.post("/invoices/:id/lines", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const user = c.get("principal").userId;
    await inBranchOf(user, id, "invoices.adjust");
    const b = await jsonBody(
      c,
      z
        .object({
          kind: z.enum(["adjustment", "discount"]),
          amount: z.string().regex(/^-?\d{1,10}(\.\d{1,2})?$/, "Write the amount like 500 or -250.00."),
          appliesToItemId: uuid.nullish(),
          description: text(200).min(1, "Describe the line."),
          reason: text(500).min(3, "Give the reason (at least 3 characters)."),
        })
        .strict()
    );
    return c.json(await invoices.addLine({ invoiceId: id, createdBy: user, ...b }), 201);
  });

  app.post("/invoices/:id/cancel", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const user = c.get("principal").userId;
    await inBranchOf(user, id, "invoices.adjust");
    const b = await jsonBody(c, z.object({ reason: text(500).min(3, "Give the reason (at least 3 characters).") }).strict());
    return c.json({ invoice: await invoices.cancel({ invoiceId: id, cancelledBy: user, reason: b.reason }) });
  });
}
