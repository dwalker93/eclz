import { file } from "@workspace/db/schema";
import { createPortalExamService, ServiceError, type Db } from "@workspace/domain";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Storage } from "./admin-files";
import type { Env } from "./session";

/**
 * A student's exams and results, for the student portal and, under `/children/:id`, for the parent portal. `studentOf` decides whose they are and
 * refuses anyone else's. Only where `sits` is set, the student's own portal, is there anything about taking an exam.
 */
export function addExamListRoutes(app: Hono<Env>, { db, storage, prefix, studentOf, sits }: { db: Db; storage?: Storage; prefix: string; studentOf: (c: Context<Env>) => Promise<string>; sits: boolean }) {
  const portal = createPortalExamService(db);
  app.get(`${prefix}/exams`, async (c) => {
    const data = await portal.list(await studentOf(c));
    c.header("cache-control", "no-store");
    // A parent is not told why a child cannot start: nothing on their side starts an exam.
    return c.json(sits ? data : { ...data, exams: data.exams.map((e) => ({ ...e, blocked: null })) });
  });
  if (!sits) return;
  app.get(`${prefix}/attempts/:id/questions/:question/image`, async (c) => {
    const uuid = z.string().uuid();
    const fileId = await portal.questionImage({ studentId: await studentOf(c), attemptId: uuid.parse(c.req.param("id")), examQuestionId: uuid.parse(c.req.param("question")) });
    if (!storage) throw new ServiceError("module_disabled", "File storage is not set up yet.");
    const [row] = await db.select({ key: file.storageKey, type: file.mimeType }).from(file).where(eq(file.id, fileId));
    if (!row) throw new ServiceError("not_found", "There is no picture here.");
    c.header("cache-control", "no-store");
    return c.json({ url: await storage.store.getUrl(row.key), type: row.type });
  });
}
