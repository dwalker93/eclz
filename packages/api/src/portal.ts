import type { AuthService } from "@workspace/auth";
import { guardian, student, studentGuardian } from "@workspace/db/schema";
import { contentPurchase } from "@workspace/db/schema";
import { isCalendarDay, ServiceError, type AttendanceService, type ContentService, type Db, type ExamService, type NoticeService, type NotificationService, type PaymentService, type PayoutService } from "@workspace/domain";
import { and, asc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Storage } from "./admin-files";
import { addBillingRoutes } from "./portal-billing";
import { addNotificationRoutes } from "./portal-notifications";
import { addSchoolRoutes } from "./portal-school";
import { jsonBody } from "./http";
import { requirePortalOf, requireReady, withPrincipal, type Env, type SessionConfig } from "./session";

export interface PortalDeps {
  db: Db;
  auth: AuthService;
  content: ContentService;
  notices: NoticeService;
  notifications: NotificationService;
  attendance: AttendanceService;
  exams: ExamService;
  payouts: PayoutService;
  payments: PaymentService;
  storage?: Storage;
  session: SessionConfig;
}

/** Student portal at /student and parent portal at /parent. Who may see which student is decided by `canAccessStudent` (A1, I2). */
export function createPortalRoutes({ db, auth, content, notices, notifications, attendance, exams, payouts, payments, storage, session }: PortalDeps) {
  const student_ = new Hono<Env>();
  student_.use("*", withPrincipal(auth, session), requireReady(auth), requirePortalOf(auth, "student"));
  student_.get("/notices", async (c) => {
    const feed = await notices.portalFeed([c.get("principal").identity.studentId!]);
    return c.json({ timeZone: feed.timeZone, notices: feed.notices.map(({ studentIds: _, ...n }) => n) });
  });
  addNotificationRoutes(student_, notifications);
  student_.get("/content", async (c) => c.json(await content.listForStudent({ studentId: c.get("principal").identity.studentId! })));
  student_.get("/content/:id", async (c) =>
    c.json(await content.openContent({ studentId: c.get("principal").identity.studentId!, contentId: z.string().uuid().parse(c.req.param("id")) })),
  );

  student_.post("/content/:id/purchase", async (c) => {
    const b = await jsonBody(c, z.object({ branchId: z.string().uuid().optional() }));
    const r = await content.purchase({ contentId: z.string().uuid().parse(c.req.param("id")), studentId: c.get("principal").identity.studentId!, actor: c.get("principal").userId, ...b });
    return c.json(r, 201);
  });
  student_.post("/purchases/:id/cancel", async (c) => {
    const purchaseId = z.string().uuid().parse(c.req.param("id"));
    const [p] = await db.select({ studentId: contentPurchase.studentId }).from(contentPurchase).where(eq(contentPurchase.id, purchaseId));
    if (!p || p.studentId !== c.get("principal").identity.studentId) throw new ServiceError("not_found", "Purchase not found.");
    return c.json({ purchase: await content.cancelPurchase({ purchaseId, actor: c.get("principal").userId }) });
  });

  const me = (c: { get: (k: "principal") => { identity: { studentId: string | null } } }) => c.get("principal").identity.studentId!;
  const day = z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31.");
  const range = z.object({ courseId: z.string().uuid().optional(), from: day.optional(), to: day.optional() });

  student_.get("/attendance", async (c) => c.json(await attendance.studentSummary({ studentId: me(c), ...range.parse(c.req.query()) })));

  // exams: the student is always the signed-in student, so no one can sit or read another student's attempt
  student_.post("/exams/:id/attempts", async (c) => c.json(await exams.startAttempt({ examId: z.string().uuid().parse(c.req.param("id")), studentId: me(c) }), 201));
  student_.get("/attempts/:id", async (c) => c.json(await exams.getAttempt({ attemptId: z.string().uuid().parse(c.req.param("id")), studentId: me(c) })));
  student_.put("/attempts/:id/answers", async (c) => {
    const b = await jsonBody(c, z.object({ answers: z.array(z.object({ examQuestionId: z.string().uuid(), selectedOptionKey: z.string().min(1).max(2).nullable() })).min(1).max(500) }));
    return c.json(await exams.saveAnswers({ attemptId: z.string().uuid().parse(c.req.param("id")), studentId: me(c), answers: b.answers }));
  });
  student_.post("/attempts/:id/submit", async (c) => c.json(await exams.submitAttempt({ attemptId: z.string().uuid().parse(c.req.param("id")), studentId: me(c) })));
  student_.get("/exams/:id/result", async (c) => c.json(await exams.getResultForStudent({ examId: z.string().uuid().parse(c.req.param("id")), studentId: me(c) })));

  const parent = new Hono<Env>();
  parent.use("*", withPrincipal(auth, session), requireReady(auth), requirePortalOf(auth, "parent"));
  parent.get("/notices", async (c) => {
    const kids = await childrenOf(c.get("principal").identity.guardianId!);
    const feed = await notices.portalFeed(kids.map((k) => k.id));
    const names = new Map(kids.map((k) => [k.id, k.fullName]));
    return c.json({ timeZone: feed.timeZone, notices: feed.notices.map(({ studentIds, ...n }) => ({ ...n, children: studentIds.map((id) => names.get(id)!) })) });
  });
  addNotificationRoutes(parent, notifications);
  const childrenOf = (guardianId: string) =>
    db
      .select({ id: student.id, studentNo: student.studentNo, fullName: student.fullName, status: student.status })
      .from(studentGuardian)
      .innerJoin(student, eq(student.id, studentGuardian.studentId))
      .innerJoin(guardian, eq(guardian.id, studentGuardian.guardianId))
      .where(eq(guardian.id, guardianId))
      // One order everywhere, so "the first child" is the same child on every page.
      .orderBy(asc(student.fullName), asc(student.id));
  parent.get("/children", async (c) => c.json({ children: await childrenOf(c.get("principal").identity.guardianId!) }));
  /**
   * The child must be linked to the signed-in guardian, exactly as /children lists them. Staff scope does not count here: a guardian who is
   * also staff reads an unrelated student through the staff routes, not through the parent portal.
   */
  async function ownChild(c: Context<Env>): Promise<string> {
    const studentId = z.string().uuid().parse(c.req.param("id"));
    const guardianId = c.get("principal").identity.guardianId!;
    const [link] = await db.select({ s: studentGuardian.studentId }).from(studentGuardian).where(and(eq(studentGuardian.guardianId, guardianId), eq(studentGuardian.studentId, studentId)));
    if (!link) throw new ServiceError("forbidden", "That is not your child.");
    return studentId;
  }
  parent.get("/children/:id/content", async (c) => c.json(await content.listForStudent({ studentId: await ownChild(c) })));
  parent.get("/children/:id/attendance", async (c) => {
    const studentId = await ownChild(c);
    return c.json(await attendance.studentSummary({ studentId, ...range.parse(c.req.query()) }));
  });
  addBillingRoutes(student_, { db, payments, storage, prefix: "", studentOf: async (c) => c.get("principal").identity.studentId! });
  addBillingRoutes(parent, { db, payments, storage, prefix: "/children/:id", studentOf: ownChild });
  addSchoolRoutes(student_, { db, prefix: "", studentOf: async (c) => c.get("principal").identity.studentId!, links: true });
  addSchoolRoutes(parent, { db, prefix: "/children/:id", studentOf: ownChild, links: false });
  // lecturer statements: only their own, and only once approved (a draft is still the institute's working copy)
  const lecturerPayouts = new Hono<Env>();
  lecturerPayouts.use("*", withPrincipal(auth, session), requireReady(auth), requirePortalOf(auth, "lecturer"));
  lecturerPayouts.get("/", async (c) => {
    const lecturerId = c.get("principal").identity.lecturerId!;
    const rows = await payouts.listPayouts({ lecturerId });
    return c.json({ payouts: rows.filter((p) => p.status !== "draft") });
  });
  lecturerPayouts.get("/:id", async (c) => {
    const lecturerId = c.get("principal").identity.lecturerId!;
    const r = await payouts.getPayout({ payoutId: z.string().uuid().parse(c.req.param("id")) });
    if (r.payout.lecturerId !== lecturerId || r.payout.status === "draft") throw new ServiceError("not_found", "Payout not found.");
    return c.json(r);
  });
  return { student: student_, parent, lecturerPayouts };
}
