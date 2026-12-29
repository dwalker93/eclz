import { contentPurchase, file } from "@workspace/db/schema";
import { createPortalMaterialService, ServiceError, type ContentService, type Db } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import type { Storage } from "./admin-files";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();

/** The student portal's library: the student is always the signed-in one. */
export function addMaterialRoutes(app: Hono<Env>, { db, content, storage }: { db: Db; content: ContentService; storage?: Storage }) {
  const portal = createPortalMaterialService(db);
  const me = (c: { get: (k: "principal") => Env["Variables"]["principal"] }) => c.get("principal").identity.studentId!;

  app.get("/materials", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await portal.list(me(c)));
  });
  app.get("/content", async (c) => c.json(await content.listForStudent({ studentId: me(c) })));
  app.get("/content/:id", async (c) => c.json(await content.openContent({ studentId: me(c), contentId: uuid.parse(c.req.param("id")) })));
  // The link lasts a few minutes, and is given only after the same check as opening the item.
  app.get("/content/:id/file", async (c) => {
    const item = await content.openContent({ studentId: me(c), contentId: uuid.parse(c.req.param("id")) });
    if (!storage) throw new ServiceError("module_disabled", "File storage is not set up yet.");
    const [row] = item.fileId ? await db.select({ key: file.storageKey, type: file.mimeType }).from(file).where(eq(file.id, item.fileId)) : [];
    if (!row) throw new ServiceError("not_found", "There is no file here.");
    c.header("cache-control", "no-store");
    return c.json({ url: await storage.store.getUrl(row.key), type: row.type });
  });
  app.post("/content/:id/purchase", async (c) => {
    const b = await jsonBody(c, z.object({ branchId: uuid.optional() }));
    return c.json(await portal.buy({ contentId: uuid.parse(c.req.param("id")), studentId: me(c), actor: c.get("principal").userId, ...b }), 201);
  });
  app.post("/purchases/:id/cancel", async (c) => {
    const purchaseId = uuid.parse(c.req.param("id"));
    const [p] = await db.select({ studentId: contentPurchase.studentId }).from(contentPurchase).where(eq(contentPurchase.id, purchaseId));
    if (!p || p.studentId !== me(c)) throw new ServiceError("not_found", "Purchase not found.");
    return c.json({ purchase: await content.cancelPurchase({ purchaseId, actor: c.get("principal").userId }) });
  });
}
