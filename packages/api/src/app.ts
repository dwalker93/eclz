import type { AuthService } from "@workspace/auth";
import type { IntegrationService, AccessAdminService, ExamAdminService, GuardianAdminService, InvoiceAdminService, AccessControlService, AttendanceService, BranchService, OrganizationService, CommissionRuleService, ContentService, Db, EnrollmentService, ExamService, FeeExceptionService, GradeLevelService, GuardianService, NoticeService, NoticeAdminService, NotificationAdminService, NotificationService, MessageService, FamilyMessageService, TeacherMessageService, PaymentService, ReportService, PayoutService, PromotionService, StudentService, SubjectService, LecturerService, CourseService, TermService, IntakeService, FeeStructureService, ScheduleSlotService } from "@workspace/domain";
import { Hono } from "hono";
import { createAdminRoutes } from "./admin";
import type { Storage } from "./admin-files";
import { createAuthRoutes } from "./auth-routes";
import { createContentRoutes } from "./content-routes";
import { createExamRoutes } from "./exam-routes";
import { onError } from "./http";
import { createJobRoutes, type JobServices } from "./jobs";
import { requireTrustedOrigin, trustedCors } from "./origin";
import { createPortalRoutes } from "./portal";
import { createPublicRoutes } from "./public-routes";
import type { SessionConfig } from "./session";

export interface ApiConfig extends Partial<SessionConfig> {
  /** Origins of our own web apps: the CSRF guard allows their writes and CORS answers their credentialed requests. At least one. */
  trustedOrigins: string[];
  /** Bearer secret (32 characters or more) for `/internal/jobs`. Needed with `deps.jobs`; without both, those routes do not exist. */
  jobSecret?: string;
}

export interface ApiDeps {
  db: Db;
  /** Where uploaded files are kept, when set up. */
  storage?: Storage;
  auth: AuthService;
  acl: AccessControlService;
  payments: PaymentService;
  content: ContentService;
  notices: NoticeService;
  noticeReads: NoticeAdminService;
  notificationAdmin: NotificationAdminService;
  /** A person's own alerts, for the portals. */
  notifications: NotificationService;
  messages: MessageService;
  familyMessages: FamilyMessageService;
  teacherMessages: TeacherMessageService;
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
  /** The scheduled jobs for `/internal/jobs` (see `createJobRoutes`). */
  jobs?: JobServices;
  config: ApiConfig;
}

/** The whole API: /auth, /admin, /student and /parent. Cookie sessions, a CSRF origin guard on every write, JSON errors. */
export function createApi(deps: ApiDeps) {
  const session: SessionConfig = { cookieName: deps.config.cookieName ?? "sms_session", secureCookie: deps.config.secureCookie ?? true, trustProxy: deps.config.trustProxy ?? false };
  const app = new Hono();
  app.onError(onError);
  // No route matched: the same JSON envelope as every other error, never Hono's plain-text 404.
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Route not found" } }, 404));
  // CORS first (it answers preflights, which the CSRF guard lets through), then the CSRF guard on every write.
  app.use("*", trustedCors(deps.config.trustedOrigins));
  app.use("*", requireTrustedOrigin(deps.config.trustedOrigins, { cookieName: session.cookieName }));
  app.get("/health", (c) => c.json({ ok: true }));
  if (deps.jobs || deps.config.jobSecret) {
    if (!deps.jobs || !deps.config.jobSecret) throw new Error("scheduled jobs need both `jobs` and `config.jobSecret`");
    app.route("/internal/jobs", createJobRoutes({ jobs: deps.jobs, secret: deps.config.jobSecret }));
  }
  app.route("/auth", createAuthRoutes(deps.auth, session));
  app.route("/public", createPublicRoutes({ db: deps.db, payments: deps.payments, session }));
  app.route("/admin", createAdminRoutes({ ...deps, session }));
  app.route("/lecturer/content", createContentRoutes({ db: deps.db, auth: deps.auth, content: deps.content, session, storage: deps.storage }, "lecturer"));
  app.route("/lecturer", createExamRoutes({ db: deps.db, auth: deps.auth, exams: deps.exams, session, reads: deps.examReads, storage: deps.storage }, "lecturer"));
  const portals = createPortalRoutes({ ...deps, session });
  app.route("/student", portals.student);
  app.route("/parent", portals.parent);
  app.route("/lecturer/payouts", portals.lecturerPayouts);
  app.route("/lecturer/messages", portals.lecturerMessages);
  app.route("/lecturer/teaching", portals.lecturerTeaching);
  return app;
}
