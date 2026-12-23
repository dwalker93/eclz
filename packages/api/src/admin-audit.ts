import { createAuditAdminService, isCalendarDay, requirePermission, type Db } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().refine(isCalendarDay, "Use a real date, YYYY-MM-DD.");

/**
 * The admin Audit Log screen: reads only. Entries carry no branch, so each route needs `audit.read` as an all-branches assignment (I2); a grant in
 * one branch is refused. Everything is `no-store`.
 */
export function addAuditRoutes(app: Hono<Env>, { db }: { db: Db }) {
  const reads = createAuditAdminService(db);
  const gate = async (c: { header: (n: string, v: string) => void; get: (k: "principal") => { userId: string } }) => {
    await requirePermission(db, c.get("principal").userId, "audit.read");
    c.header("cache-control", "no-store");
  };

  app.get("/audit-log", async (c) => {
    await gate(c);
    const q = z
      .object({
        actor: z.union([z.literal("system"), uuid]).optional(),
        action: z.string().min(1).max(100).optional(),
        entityType: z.string().min(1).max(100).optional(),
        from: day.optional(),
        to: day.optional(),
        q: z.string().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...filters } = q;
    return c.json(await reads.list({ ...filters, search }));
  });

  // Registered before the entry route, so "facets" is never read as an id.
  app.get("/audit-log/facets", async (c) => {
    await gate(c);
    return c.json(await reads.facets());
  });

  app.get("/audit-log/:id", async (c) => {
    await gate(c);
    return c.json({ entry: await reads.entry({ id: uuid.parse(c.req.param("id")) }) });
  });
}
