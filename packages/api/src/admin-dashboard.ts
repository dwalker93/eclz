import { createDashboardService, DASHBOARD_PERIODS, type Db, type PaymentService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

/** The Dashboard and the menu's counts. Who sees which figure is decided by the service, panel by panel. */
export function addDashboardRoutes(app: Hono<Env>, { db, payments }: { db: Db; payments: PaymentService }) {
  const dashboard = createDashboardService(db, { payments });

  app.get("/dashboard", async (c) => {
    const q = z.object({ period: z.enum(DASHBOARD_PERIODS).default("30d"), branchId: z.string().uuid().optional() }).strict().parse(c.req.query());
    c.header("cache-control", "no-store");
    return c.json(await dashboard.overview({ actor: c.get("principal").userId, ...q }));
  });

  app.get("/dashboard/menu", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await dashboard.menu(c.get("principal").userId));
  });
}
