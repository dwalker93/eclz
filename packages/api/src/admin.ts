import type { AuthService } from "@workspace/auth";
import { payment } from "@workspace/db/schema";
import { addPaymentReadRoutes } from "./admin-payment-reads";
import { addExamReadRoutes } from "./admin-exams";
import { addInvoiceRoutes } from "./admin-invoices";
import {

  branchScope,
  requirePermission,
  ServiceError,
  type AccessControlService,
  type Db,
  type NoticeAdminService,
  type NotificationAdminService,
  type MessageService,
  type AttendanceService,
  type ContentService,
  type EnrollmentService,
  type ExamService,
  type BranchService,
  type OrganizationService,
  type GradeLevelService,
  type SubjectService,
  type LecturerService,
  type CourseService,
  type TermService,
  type IntakeService,
  type FeeStructureService,
  type ScheduleSlotService,
  type CommissionRuleService,
  type FeeExceptionService,
  type GuardianService,
  type NoticeService,
  type ReportService,
  type ExamAdminService,
  type GuardianAdminService,
  type AccessAdminService,
  type InvoiceAdminService,
  type PayoutService,
  type PromotionService,
  type PaymentService,
  type StudentService,
} from "@workspace/domain";
import type { IntegrationService } from "@workspace/domain";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { createContentRoutes } from "./content-routes";
import { addAttendanceRoutes } from "./admin-attendance";
import { addBranchRoutes } from "./admin-branches";
import { addOrganizationRoutes } from "./admin-organization";
import { addGradeLevelRoutes } from "./admin-grade-levels";
import { addSubjectRoutes } from "./admin-subjects";
import { addLecturerRoutes } from "./admin-lecturers";
import { addAccessAdminRoutes } from "./admin-access";
import { addCourseRoutes } from "./admin-courses";
import { addTermRoutes } from "./admin-terms";
import { addIntakeRoutes } from "./admin-intakes";
import { addFeeStructureRoutes } from "./admin-fee-structures";
import { addScheduleSlotRoutes } from "./admin-schedule-slots";
import { addCommissionRuleRoutes } from "./admin-commission-rules";
import { addGuardianRoutes } from "./admin-guardians";
import { addAuditRoutes } from "./admin-audit";
import { addDashboardRoutes } from "./admin-dashboard";
import { addReceiptRoutes } from "./admin-receipts";
import { addPaymentSettingsRoutes } from "./admin-payment-settings";
import { addFileRoutes, type Storage } from "./admin-files";
import { requireOwnUpload } from "./files";
import { addMoneyRoutes } from "./admin-money";
import { addNoticeRoutes } from "./admin-notices";
import { addNotificationRoutes } from "./admin-notifications";
import { addIntegrationRoutes } from "./admin-integrations";
import { addMessageRoutes } from "./admin-messages";
import { addReportRoutes } from "./admin-reports";
import { addStudentRoutes } from "./admin-students";
import { createExamRoutes } from "./exam-routes";
import { HttpError, jsonBody } from "./http";
import { requirePortalOf, requireReady, withPrincipal, type Env, type SessionConfig } from "./session";

export interface AdminDeps {
  db: Db;
  auth: AuthService;
  acl: AccessControlService;
  payments: PaymentService;
  content: ContentService;
  notices: NoticeService;
  noticeReads: NoticeAdminService;
  notificationAdmin: NotificationAdminService;
  messages: MessageService;
  reports: ReportService;
  guardians: GuardianService;
  commissionRules: CommissionRuleService;
  branches: BranchService;
  organization: OrganizationService;
  gradeLevels: GradeLevelService;
  subjects: SubjectService;
  lecturers: LecturerService;
  courses: CourseService;
  terms: TermService;
  intakes: IntakeService;
  feeStructures: FeeStructureService;
  scheduleSlots: ScheduleSlotService;
  students: StudentService;
  enrollment: EnrollmentService;
  attendance: AttendanceService;
  exams: ExamService;
  feeExceptions: FeeExceptionService;
  promotion: PromotionService;
  payouts: PayoutService;
  invoices: InvoiceAdminService;
  examReads: ExamAdminService;
  guardianAdmin: GuardianAdminService;
  accessAdmin: AccessAdminService;
  integrations: IntegrationService;
  /** Where uploaded files are kept; without it the upload routes say that storage is not set up. */
  storage?: Storage;
  session: SessionConfig;
}

const uuid = z.string().uuid();
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const allocation = z.object({ invoiceIds: z.array(uuid).optional(), allocations: z.array(z.object({ invoiceItemId: uuid, amount: money })).optional() });

/**
 * Admin portal routes, mounted at /admin. Every route needs a fully signed-in staff session, then checks the permission in the branch of the
 * thing it touches (I2): the branch is read from the record, never from the request.
 */
export function createAdminRoutes({ db, auth, acl, accessAdmin, payments, content, notices, noticeReads, notificationAdmin, messages, reports, guardians, commissionRules, branches, organization, gradeLevels, subjects, lecturers, courses, terms, intakes, feeStructures, scheduleSlots, students, enrollment, attendance, exams, feeExceptions, promotion, payouts, invoices, examReads, guardianAdmin, integrations, storage, session }: AdminDeps) {
  const app = new Hono<Env>();
  app.use("*", withPrincipal(auth, session), requireReady(auth), requirePortalOf(auth, "admin"));
  // A write drafted in a tab under one account must not be committed as another. The tab sends the account it showed the draft to; when the session
  // cookie now belongs to someone else (another tab signed in as them), the write is refused before anything happens. Tabs that send nothing are unaffected.
  app.use("*", async (c, next) => {
    const drafted = c.req.header("x-account-id");
    if (drafted && c.req.method !== "GET" && c.req.method !== "HEAD" && drafted !== c.get("principal").userId) {
      throw new HttpError(409, "account_changed", "You are signed in as a different account in another tab. Reload this page before saving.");
    }
    await next();
  });

  async function paymentBranch(id: string): Promise<string> {
    const [p] = await db.select({ branchId: payment.branchId }).from(payment).where(eq(payment.id, id));
    if (!p) throw new ServiceError("not_found", "Payment not found.");
    return p.branchId;
  }

  // ---- payments

  addPaymentReadRoutes(app, { db, payments });
  addInvoiceRoutes(app, { db, invoices });
  addExamReadRoutes(app, { db, examReads });

  app.post("/payments/:id/verify", async (c) => {
    const user = c.get("principal").userId;
    const id = uuid.parse(c.req.param("id"));
    await requirePermission(db, user, "payments.verify", { branchId: await paymentBranch(id) });
    const b = await jsonBody(c, allocation);
    const ev = await payments.verifyPayment({ paymentId: id, verifiedBy: user, ...b });
    return c.json({ payment: ev.payment, receiptNo: ev.receipt.receiptNo });
  });

  app.post("/payments/:id/reject", async (c) => {
    const user = c.get("principal").userId;
    const id = uuid.parse(c.req.param("id"));
    await requirePermission(db, user, "payments.verify", { branchId: await paymentBranch(id) });
    const b = await jsonBody(c, z.object({ reason: z.string().min(3).max(500) }));
    return c.json({ payment: await payments.rejectPayment({ paymentId: id, rejectedBy: user, ...b }) });
  });

  app.post("/payments/:id/void", async (c) => {
    const user = c.get("principal").userId;
    const id = uuid.parse(c.req.param("id"));
    await requirePermission(db, user, "payments.void", { branchId: await paymentBranch(id) });
    const b = await jsonBody(c, z.object({ reason: z.string().min(3).max(500) }));
    await payments.voidPayment({ paymentId: id, voidedBy: user, ...b });
    return c.json({ ok: true });
  });

  app.post("/payments/cash", async (c) => {
    const user = c.get("principal").userId;
    const b = await jsonBody(c, z.object({ studentId: uuid, branchId: uuid, amount: money, paidOn: z.string().optional(), referenceNo: z.string().max(100).optional(), operationId: uuid.optional() }).and(allocation));
    await requirePermission(db, user, "payments.record_cash", { branchId: b.branchId });
    const ev = await payments.recordCashPayment({ ...b, recordedBy: user });
    // The status lets a client tell a fresh collection from a replayed one whose payment was voided since.
    return c.json({ payment: ev.payment, receiptNo: ev.receipt.receiptNo, status: ev.payment.status });
  });

  // ---- roles and users (organization-wide: an all-branches roles.manage assignment is needed)

  addAccessAdminRoutes(app, { db, accessAdmin });

  const roleBody = z.object({ userId: uuid, roleName: z.string().min(1).max(100), roleId: uuid.optional(), branchId: uuid.nullish() });

  app.post("/roles/assign", async (c) => {
    const user = c.get("principal").userId;
    await requirePermission(db, user, "roles.manage");
    const b = await jsonBody(c, roleBody);
    return c.json(await acl.assignRole({ ...b, actor: user }));
  });

  app.post("/roles/revoke", async (c) => {
    const user = c.get("principal").userId;
    await requirePermission(db, user, "roles.manage");
    const b = await jsonBody(c, roleBody);
    return c.json({ revoked: await acl.revokeRole({ ...b, actor: user }) });
  });

  app.post("/users/:id/status", async (c) => {
    const user = c.get("principal").userId;
    await requirePermission(db, user, "roles.manage");
    const b = await jsonBody(c, z.object({ status: z.enum(["active", "disabled"]), reason: z.string().max(500).optional() }));
    const row = await acl.setUserStatus({ userId: uuid.parse(c.req.param("id")), actor: user, ...b });
    // Disabling deletes the sessions in the same transaction (setUserStatus), so there is nothing to revoke afterwards.
    return c.json({ id: row.id, status: row.status });
  });

  app.post("/users/:id/reset-mfa", async (c) => {
    await auth.resetMfa({ userId: uuid.parse(c.req.param("id")), actor: c.get("principal").userId });
    return c.json({ ok: true });
  });

  app.post("/guardians/:id/reset-password", async (c) => {
    await auth.resetParentPassword({ guardianId: uuid.parse(c.req.param("id")), actor: c.get("principal").userId });
    return c.json({ ok: true });
  });

  addStudentRoutes(app, { db, students, enrollment, auth });
  addAttendanceRoutes(app, { db, attendance, students });
  addMoneyRoutes(app, { db, feeExceptions, promotion, payouts });
  addAuditRoutes(app, { db });
  addDashboardRoutes(app, { db, payments });
  addReceiptRoutes(app, { db, payments });
  addPaymentSettingsRoutes(app, { db });
  addIntegrationRoutes(app, { integrations, ...(storage ? { storage } : {}) });
  addFileRoutes(app, { db, ...(storage ? { storage } : {}) });
  addNoticeRoutes(app, { notices, noticeReads });
  addNotificationRoutes(app, { notificationAdmin });
  addMessageRoutes(app, { messages });
  addReportRoutes(app, { reports });
  addGuardianRoutes(app, { guardians, guardianAdmin });
  addCommissionRuleRoutes(app, { commissionRules });
  addBranchRoutes(app, { branches });
  addOrganizationRoutes(app, { organization });
  addGradeLevelRoutes(app, { gradeLevels });
  addSubjectRoutes(app, { subjects });
  addLecturerRoutes(app, { lecturers, auth, acl });
  addCourseRoutes(app, { courses });
  addTermRoutes(app, { terms });
  addIntakeRoutes(app, { intakes });
  addFeeStructureRoutes(app, { feeStructures });
  addScheduleSlotRoutes(app, { scheduleSlots });
  app.route("/exams", createExamRoutes({ db, auth, exams, session }, "admin"));
  app.route("/content", createContentRoutes({ db, auth, content, session }, "admin"));
  return app;
}
