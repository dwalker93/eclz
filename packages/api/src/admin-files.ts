import { contentItem, file, payment, question, teacherPayout } from "@workspace/db/schema";
import { createContentAdminService, examViewer, requireModule, requirePermission, ServiceError, type Db } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { createUploads, PURPOSES, type Purpose } from "./files";
import { jsonBody } from "./http";
import type { Env } from "./session";
import type { FileStore } from "./storage";

const uuid = z.string().uuid();

export type Storage = { store: FileStore; key: string };

/**
 * Uploads, and reading a stored file through the record it is attached to. There is no route that reads a file by its own id: each link follows
 * the permission of the screen that shows the record.
 */
export function addFileRoutes(app: Hono<Env>, { db, storage }: { db: Db; storage?: Storage }) {
  const contents = createContentAdminService(db);
  const actor = (c: Context<Env>) => c.get("principal").userId;

  function need(): Storage {
    if (!storage) throw new ServiceError("module_disabled", "File storage is not set up yet.");
    return storage;
  }
  const uploads = () => createUploads({ db, ...need() });

  app.post("/uploads", async (c) => {
    const b = await jsonBody(c, z.object({ purpose: z.enum(Object.keys(PURPOSES).filter((p) => p !== "payment_slip") as [Purpose, ...Purpose[]]), type: z.string().max(100), size: z.number().int() }).strict());
    c.header("cache-control", "no-store");
    return c.json(await uploads().start({ user: actor(c), ...b }));
  });
  app.post("/uploads/complete", async (c) => {
    const b = await jsonBody(c, z.object({ token: z.string().max(2000) }).strict());
    return c.json(await uploads().finish({ user: actor(c), ...b }), 201);
  });

  async function link(c: Context<Env>, fileId: string | null | undefined) {
    const [row] = fileId ? await db.select({ key: file.storageKey, type: file.mimeType }).from(file).where(eq(file.id, fileId)) : [];
    if (!row) throw new ServiceError("not_found", "There is no file here.");
    c.header("cache-control", "no-store");
    return c.json({ url: await need().store.getUrl(row.key), type: row.type });
  }

  app.get("/content/items/:id/file", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    // The same rule as opening the item: it refuses what this person may not see.
    await contents.detail(actor(c), id);
    const [item] = await db.select({ fileId: contentItem.fileId }).from(contentItem).where(eq(contentItem.id, id));
    return link(c, item?.fileId);
  });
  app.get("/payouts/:id/proof", async (c) => {
    await requirePermission(db, actor(c), "payouts.manage");
    await requireModule(db, "commissions");
    const [payout] = await db.select({ fileId: teacherPayout.proofFileId }).from(teacherPayout).where(eq(teacherPayout.id, uuid.parse(c.req.param("id"))));
    return link(c, payout?.fileId);
  });
  // As the Payments register: whoever may verify payments in the payment's branch sees its slip.
  app.get("/payments/:id/slip", async (c) => {
    const [row] = await db.select({ fileId: payment.slipFileId, branchId: payment.branchId }).from(payment).where(eq(payment.id, uuid.parse(c.req.param("id"))));
    await requirePermission(db, actor(c), "payments.verify", row ? { branchId: row.branchId } : undefined);
    return link(c, row?.fileId);
  });
  app.get("/questions/:id/image", async (c) => {
    await requireModule(db, "online_exams");
    // As the question bank: staff of every branch see all questions, a lecturer their own.
    const viewer = await examViewer(db, actor(c));
    const [row] = await db.select({ fileId: question.imageFileId, lecturerId: question.lecturerId }).from(question).where(eq(question.id, uuid.parse(c.req.param("id"))));
    if (!viewer.all && (!row || viewer.lecturerId !== row.lecturerId)) throw new ServiceError("forbidden", "You may not see this question.");
    return link(c, row?.fileId);
  });
}
