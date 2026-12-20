import { EXAM_MODES, EXAM_STATUSES } from "@workspace/db/schema";
import { authorizeResource, examResultScope, examViewer, requireModule, requireResource, ServiceError, type Db, type ExamAdminService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

const uuid = z.string().uuid();

/**
 * The admin Exams screen's reads: the register, one exam, and the questions a lecturer may put in an exam. The routes sit beside the authoring routes
 * (`/admin/exams/exams`, `/admin/exams/questions`) but under plain paths, and are registered before them. Who sees what comes from the caller's
 * `exams.manage` standing (I2): all-branches staff see every exam, branch staff the exams attached to a course in their branches, and the owning
 * lecturer their own. The module gate is the authoring routes' own (K).
 */
export function addExamReadRoutes(app: Hono<Env>, { db, examReads }: { db: Db; examReads: ExamAdminService }) {
  const gate = async (c: { header: (n: string, v: string) => void }) => {
    await requireModule(db, "online_exams");
    c.header("cache-control", "no-store");
  };

  app.get("/exams", async (c) => {
    await gate(c);
    const viewer = await examViewer(db, c.get("principal").userId);
    if (!viewer.all && viewer.branchIds.length === 0 && viewer.lecturerId === null) throw new ServiceError("forbidden", "You do not have the exams.manage permission.");
    const q = z
      .object({
        status: z.enum(EXAM_STATUSES).optional(),
        mode: z.enum(EXAM_MODES).optional(),
        q: z.string().max(100).optional(),
        courseId: uuid.optional(),
        branchId: uuid.optional(),
        started: z.enum(["true"]).transform(() => true).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    return c.json(await examReads.list({ viewer, search, ...rest }));
  });

  app.get("/exams/:id", async (c) => {
    await gate(c);
    const id = uuid.parse(c.req.param("id"));
    const user = c.get("principal").userId;
    const viewer = await examViewer(db, user);
    const found = await examReads.detail({ id, viewer });
    // Hints for the buttons: the write routes check the permission again.
    const canRelease = await authorizeResource(db, user, "exams.release", { type: "exam", id });
    return c.json({ ...found, canRelease });
  });

  // One exam's results: the roster (every enrolled student, with or without a result) and one student's result in full. Both need `exams.manage` on
  // the exam, and show only the results recorded in the caller's branches unless the caller sees all (the owner and all-branches staff do).
  app.get("/exam-results/:id", async (c) => {
    await gate(c);
    const id = uuid.parse(c.req.param("id"));
    const user = c.get("principal").userId;
    await requireResource(db, user, "exams.manage", { type: "exam", id });
    const q = z
      .object({
        q: z.string().max(100).optional(),
        courseId: uuid.optional(),
        branchId: uuid.optional(),
        state: z.enum(["released", "unreleased", "not_entered"]).optional(),
        source: z.enum(["attempt", "manual", "manual_override"]).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    const scope = await examResultScope(db, user, "exams.manage", id);
    const found = await examReads.roster({ examId: id, scope, search, ...rest });
    // Hint for the button: the release route checks the permission again.
    const canRelease = await authorizeResource(db, user, "exams.release", { type: "exam", id });
    return c.json({ ...found, canRelease });
  });

  app.get("/exam-results/:id/students/:studentId", async (c) => {
    await gate(c);
    const id = uuid.parse(c.req.param("id"));
    const studentId = uuid.parse(c.req.param("studentId"));
    const user = c.get("principal").userId;
    await requireResource(db, user, "exams.manage", { type: "exam", id });
    const scope = await examResultScope(db, user, "exams.manage", id);
    return c.json(await examReads.resultDetail({ examId: id, studentId, scope }));
  });

  // The question bank register: all-branches viewers see every lecturer's questions, an owning lecturer their own (A5); branch-only staff none.
  app.get("/question-bank", async (c) => {
    await gate(c);
    const viewer = await examViewer(db, c.get("principal").userId);
    if (!viewer.all && viewer.lecturerId === null) throw new ServiceError("forbidden", "You may not use the question bank.");
    const q = z
      .object({
        q: z.string().max(100).optional(),
        lecturerId: uuid.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    return c.json(await examReads.bank({ viewer, search, ...rest }));
  });

  app.get("/question-bank/:id", async (c) => {
    await gate(c);
    const id = uuid.parse(c.req.param("id"));
    const viewer = await examViewer(db, c.get("principal").userId);
    return c.json(await examReads.bankQuestion({ id, viewer }));
  });

  app.get("/questions", async (c) => {
    await gate(c);
    const viewer = await examViewer(db, c.get("principal").userId);
    const q = z
      .object({
        lecturerId: uuid,
        q: z.string().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    // A question belongs to its lecturer (A5): staff need an all-branches assignment to use it, and a lecturer sees only their own.
    if (!viewer.all && viewer.lecturerId !== q.lecturerId) throw new ServiceError("forbidden", "You may not use this lecturer's questions.");
    const { q: search, ...rest } = q;
    return c.json(await examReads.questions({ search, ...rest }));
  });
}
