import type { AuthService } from "@workspace/auth";
import { exam, file, organization, question } from "@workspace/db/schema";
import { examResultScope, isCalendarDay, requireLecturerPermission, requireModule, requireResource, ServiceError, type Db, type ExamAdminService, type ExamService, type ExamViewer, type Resource } from "@workspace/domain";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Storage } from "./admin-files";
import { createUploads, requireOwnUpload } from "./files";
import { jsonBody, LARGE_JSON_BODY_LIMIT } from "./http";
import { requirePortalOf, requireReady, withPrincipal, type Env, type SessionConfig } from "./session";

const uuid = z.string().uuid();
const marks = z.union([z.string().regex(/^\d{1,6}(\.\d{1,2})?$/), z.number().min(0).max(100000)]);
// Marks that must be above zero (a question's marks, total marks, a weight): the database refuses zero, so it is a 400 here rather than a 500.
const positiveMarks = marks.refine((v) => Number(v) > 0, "Must be above zero.");
const day = z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31.");

// A timestamp string with an explicit zone (Z or an offset). z.coerce.date() would turn null into 1970-01-01 and a bare number or a zone-less
// string into a date in the server's zone.
const instant = z.string().datetime({ offset: true }).transform((v) => new Date(v));

const questionBody = z.object({
  body: z.string().min(1).max(2000),
  options: z.array(z.object({ body: z.string().min(1).max(500), isCorrect: z.boolean() })).min(2).max(26),
  defaultMarks: positiveMarks.optional(),
  explanation: z.string().max(2000).optional(),
  imageFileId: uuid.optional(),
});

const examBody = z.object({
  lecturerId: uuid.optional(),
  title: z.string().min(1).max(200),
  mode: z.enum(["online_mcq", "paper"]),
  courseIds: z.array(uuid).min(1).max(20),
  examDate: day.optional(),
  maxMarks: positiveMarks.optional(),
  weight: positiveMarks.optional(),
  opensAt: instant.optional(),
  closesAt: instant.optional(),
  timeLimitMinutes: z.number().int().min(1).max(1440).optional(),
  maxAttempts: z.number().int().min(1).max(20).optional(),
  attemptScoring: z.enum(["best", "latest"]).optional(),
  shuffleQuestions: z.boolean().optional(),
  lockAnswers: z.boolean().optional(),
  resultsVisibility: z.enum(["immediate", "after_release", "manual"]).optional(),
});

export interface ExamRouteDeps {
  db: Db;
  auth: AuthService;
  exams: ExamService;
  session: SessionConfig;
  /** The lecturer portal's own lists. Staff read theirs in admin-exams. */
  reads?: ExamAdminService;
  storage?: Storage;
}

/**
 * Exam authoring and marking. Mounted twice: at /lecturer for the lecturer portal and at /admin/exams for staff. The routes are the same
 * because the rule is the same (A5, I2): the caller must own the question or exam, or be staff with the permission in the exam's branch.
 * Questions belong to their lecturer; a root administrator can change them too.
 * Releasing is the office's: through the lecturer portal nothing is released, no released result is changed, and marks wait for the release.
 */
export function createExamRoutes({ db, auth, exams, session, reads, storage }: ExamRouteDeps, portal: "lecturer" | "admin") {
  const app = new Hono<Env>();
  // Only the exam and question paths: this app is mounted at /lecturer, whose other children (content, payouts) bring their own guard, so a
  // wildcard here would load the session and identity a second time on every one of their requests.
  const guard = [withPrincipal(auth, session), requireReady(auth), requirePortalOf(auth, portal)] as const;
  // The module check comes after sign-in and the portal, but before any guard that looks a resource up: with the module off every exam route is
  // 403 module_disabled, never a 404 for a missing exam. The service keeps its own gate for callers that do not come through HTTP.
  const moduleOn = async (_c: unknown, next: () => Promise<void>) => {
    await requireModule(db, "online_exams");
    await next();
  };
  for (const path of ["/questions/*", "/exams/*"]) app.use(path, ...guard, moduleOn);

  async function need(userId: string, code: "exams.manage" | "exams.release", r: Resource) {
    await requireResource(db, userId, code, r);
  }
  const examId = (c: { req: { param: (n: string) => string } }) => uuid.parse(c.req.param("id"));
  const forOffice = () => new ServiceError("forbidden", "Releasing and changing released results is done by the office.");

  // ---- a teacher's own lists. Only what is theirs, even for someone who is also staff: the staff screens are in the admin app.
  if (portal === "lecturer") {
    const mine = async (p: { userId: string; identity: { lecturerId: string | null } }): Promise<ExamViewer> => {
      await requireLecturerPermission(db, p.userId, "exams.manage");
      return { all: false, branchIds: [], lecturerId: p.identity.lecturerId! };
    };
    const own = async (p: Parameters<typeof mine>[0], id: string) => {
      const viewer = await mine(p);
      const [e] = await db.select({ lecturerId: exam.lecturerId }).from(exam).where(eq(exam.id, id));
      if (!e || e.lecturerId !== viewer.lecturerId) throw new ServiceError("not_found", "Exam not found.");
      return viewer;
    };
    const page = z.object({ q: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).max(100_000).default(0) });
    const send = (c: { header: (n: string, v: string) => void; json: (b: object) => Response }, body: object) => {
      c.header("cache-control", "no-store");
      return c.json(body);
    };
    const uploads = () => {
      if (!storage) throw new ServiceError("module_disabled", "Pictures cannot be uploaded yet. Please contact the office.");
      return createUploads({ db, ...storage });
    };

    app.get("/exams", async (c) => {
      const viewer = await mine(c.get("principal"));
      const { q, ...rest } = page.parse(c.req.query());
      const [org] = await db.select({ timeZone: organization.timezone }).from(organization).limit(1);
      return send(c, { ...(await reads!.list({ viewer, search: q, ...rest })), timeZone: org!.timeZone });
    });
    app.get("/exams/:id", async (c) => {
      const id = examId(c);
      return send(c, await reads!.detail({ id, viewer: await own(c.get("principal"), id) }));
    });
    app.get("/exams/:id/roster", async (c) => {
      const id = examId(c);
      await own(c.get("principal"), id);
      const { q, ...rest } = page.parse(c.req.query());
      return send(c, await reads!.roster({ examId: id, scope: "all", search: q, ...rest }));
    });
    app.get("/exams/:id/students/:studentId", async (c) => {
      const id = examId(c);
      await own(c.get("principal"), id);
      return send(c, await reads!.resultDetail({ examId: id, studentId: uuid.parse(c.req.param("studentId")), scope: "all" }));
    });

    app.get("/questions", async (c) => {
      const viewer = await mine(c.get("principal"));
      const { q, ...rest } = page.parse(c.req.query());
      return send(c, { ...(await reads!.bank({ viewer, search: q, ...rest })), uploadsOn: !!storage });
    });
    app.get("/questions/:id", async (c) => send(c, await reads!.bankQuestion({ id: uuid.parse(c.req.param("id")), viewer: await mine(c.get("principal")) })));
    app.get("/questions/:id/image", async (c) => {
      const viewer = await mine(c.get("principal"));
      const [row] = await db
        .select({ key: file.storageKey, lecturerId: question.lecturerId })
        .from(question)
        .innerJoin(file, eq(file.id, question.imageFileId))
        .where(eq(question.id, uuid.parse(c.req.param("id"))));
      if (!row || row.lecturerId !== viewer.lecturerId) throw new ServiceError("not_found", "There is no picture here.");
      if (!storage) throw new ServiceError("module_disabled", "File storage is not set up yet.");
      return send(c, { url: await storage.store.getUrl(row.key) });
    });
    app.post("/questions/uploads", async (c) => {
      const b = await jsonBody(c, z.object({ type: z.string().max(100), size: z.number().int() }).strict());
      return send(c, await uploads().start({ user: c.get("principal").userId, purpose: "question_image", ...b }));
    });
    app.post("/questions/uploads/complete", async (c) => {
      const b = await jsonBody(c, z.object({ token: z.string().max(2000) }).strict());
      return c.json(await uploads().finish({ user: c.get("principal").userId, ...b }), 201);
    });
  }

  app.post("/questions", async (c) => {
    const p = c.get("principal");
    const b = await jsonBody(c, questionBody.extend({ lecturerId: uuid.optional() }));
    const lecturerId = portal === "lecturer" ? p.identity.lecturerId : b.lecturerId;
    if (!lecturerId) throw new ServiceError("invalid_input", "Say which lecturer the question belongs to.");
    if (b.imageFileId) await requireOwnUpload(db, p.userId, b.imageFileId, "question_image");
    const { lecturerId: _drop, ...rest } = b;
    return c.json({ question: await exams.createQuestion({ ...rest, lecturerId, actor: p.userId }) }, 201);
  });

  app.put("/questions/:id", async (c) => {
    const p = c.get("principal");
    const b = await jsonBody(c, questionBody);
    const questionId = uuid.parse(c.req.param("id"));
    if (b.imageFileId) {
      // The image it already has may stay, whoever uploaded it; a different one must be the editor's own upload.
      const [had] = await db.select({ image: question.imageFileId }).from(question).where(eq(question.id, questionId));
      if (had?.image !== b.imageFileId.toLowerCase()) await requireOwnUpload(db, p.userId, b.imageFileId, "question_image");
    }
    return c.json({ question: await exams.updateQuestion({ ...b, questionId, actor: p.userId }) });
  });

  app.post("/exams", async (c) => {
    const p = c.get("principal");
    const b = await jsonBody(c, examBody);
    const lecturerId = portal === "lecturer" ? p.identity.lecturerId : b.lecturerId;
    if (!lecturerId) throw new ServiceError("invalid_input", "Say which lecturer the exam belongs to.");
    for (const courseId of b.courseIds) await need(p.userId, "exams.manage", { type: "course", id: courseId });
    const { lecturerId: _drop, ...rest } = b;
    if (portal === "lecturer") {
      // "after_release" lets the daily job release by itself, and marks on a paper shown "immediately" would be a release by the teacher.
      rest.resultsVisibility ??= "manual";
      if (rest.resultsVisibility === "after_release" || (rest.resultsVisibility === "immediate" && rest.mode !== "online_mcq")) throw forOffice();
    }
    return c.json({ exam: await exams.createExam({ ...rest, lecturerId }) }, 201);
  });

  app.put("/exams/:id/questions", async (c) => {
    const id = examId(c);
    await need(c.get("principal").userId, "exams.manage", { type: "exam", id });
    const b = await jsonBody(c, z.object({ questions: z.array(z.object({ questionId: uuid, marks: positiveMarks.optional() })).max(500) }));
    return c.json(await exams.setQuestions({ examId: id, ...b }));
  });

  app.post("/exams/:id/publish", async (c) => {
    const id = examId(c);
    await need(c.get("principal").userId, "exams.manage", { type: "exam", id });
    return c.json({ exam: await exams.publishExam({ examId: id }) });
  });

  app.post("/exams/:id/close", async (c) => {
    const id = examId(c);
    await need(c.get("principal").userId, "exams.manage", { type: "exam", id });
    return c.json({ exam: await exams.closeExam({ examId: id }) });
  });

  app.post("/exams/:id/marks", async (c) => {
    const p = c.get("principal");
    const id = examId(c);
    await need(p.userId, "exams.manage", { type: "exam", id });
    const b = await jsonBody(
      c,
      z.object({ entries: z.array(z.object({ studentId: uuid, marks, grade: z.string().max(10).optional(), remarks: z.string().max(300).optional() })).min(1).max(500), reason: z.string().max(300).optional() }),
      LARGE_JSON_BODY_LIMIT,
    );
    // A manager of one branch of a shared exam may only enter marks for results recorded in that branch; the owner and all-branches staff are unrestricted.
    const scope = await examResultScope(db, p.userId, "exams.manage", id);
    return c.json(await exams.enterMarks({ examId: id, entries: b.entries, actor: p.userId, reason: b.reason, unreleasedOnly: portal === "lecturer", ...(scope === "all" ? {} : { branchIds: scope }) }));
  });

  // A released online result changed by hand (G8). The reason is required and the change is audited; a manager of one branch of a shared exam may only
  // change results recorded in that branch.
  app.post("/exams/:id/override", async (c) => {
    if (portal === "lecturer") throw forOffice();
    const p = c.get("principal");
    const id = examId(c);
    await need(p.userId, "exams.manage", { type: "exam", id });
    const b = await jsonBody(c, z.object({ studentId: uuid, marks, remarks: z.string().max(300).optional(), reason: z.string().min(1).max(300) }));
    const scope = await examResultScope(db, p.userId, "exams.manage", id);
    const result = await exams.overrideResult({ examId: id, ...b, actor: p.userId, ...(scope === "all" ? {} : { branchIds: scope }) });
    return c.json({ marks: result });
  });

  app.post("/exams/:id/release", async (c) => {
    if (portal === "lecturer") throw forOffice();
    const id = examId(c);
    await need(c.get("principal").userId, "exams.release", { type: "exam", id });
    return c.json(await exams.releaseResults({ examId: id }));
  });

  app.get("/exams/:id/results", async (c) => {
    const id = examId(c);
    await need(c.get("principal").userId, "exams.manage", { type: "exam", id });
    const [e] = await db.select({ id: exam.id }).from(exam).where(eq(exam.id, id));
    if (!e) throw new ServiceError("not_found", "Exam not found.");
    // Rows and aggregates both come from the results in the caller's branches; the owner and all-branches staff see every result.
    const scope = await examResultScope(db, c.get("principal").userId, "exams.manage", id);
    return c.json(await exams.getResults({ examId: id, ...(scope === "all" ? {} : { branchIds: scope }) }));
  });

  return app;
}
