import { createBetterAuth, createAuthService, type BetterAuthOptions } from "@workspace/auth";
import {
  combineHooks, createAccessService, createCommissionService,
  createAccessControlService, createAttendanceService, createBranchService, createOrganizationService, createCommissionRuleService, createContentService, createEnrollmentService, createExamService, createGradeLevelService,
  createFeeExceptionService, createGuardianService, createNoticeService, createNotificationService, createNoticeAdminService, createNotificationAdminService, createMessageService, createFamilyMessageService, createTeacherMessageService, createPaymentService, createInvoiceAdminService, createExamAdminService, createGuardianAdminService, createAccessAdminService, createIntegrationService, createPayoutService, createPromotionService,
  createReportService, createStudentService, createSubjectService, createLecturerService, createCourseService, createTermService, createIntakeService, createFeeStructureService, createScheduleSlotService, hmacSigner, type Db,
} from "@workspace/domain";
import { createApi, type ApiConfig } from "./app";
import type { JobServices } from "./jobs";
import { createR2Store, type R2Settings } from "./storage";

export const MIN_SECRET_LENGTH = 32;

export interface DefaultApiOptions {
  db: Db;
  /** Signs session cookies and encrypts authenticator secrets at rest. 32 characters or more. Changing it signs everyone out and makes enrolled authenticators unusable, so keep it. */
  authSecret: string;
  /** Signs receipts. 32 characters or more. Changing it makes earlier receipts fail verification. */
  receiptSecret: string;
  /** Origins of the web apps that call the API (at least one). */
  trustedOrigins: string[];
  /** Default true; false only for local http. */
  secureCookie?: boolean;
  /** Read the client address from `X-Forwarded-For`: only behind a proxy you control (Vercel is one). */
  trustProxy?: boolean;
  cookieName?: string;
  /** The scheduled jobs, mounted at `/internal/jobs` when given with their bearer secret. */
  jobs?: { services: JobServices; secret: string };
  /** Whether the jobs have an SMS provider; the Notifications screen offers the SMS switch only then. */
  smsConfigured?: boolean;
  /** Whether this deployment accepts scheduled jobs (it has a job secret), for the Integrations screen. */
  jobsConfigured?: boolean;
  /** Sends parents' first sign-in codes (see `firstCodeSms`); without it first sign-in is switched off. */
  sendSms?: BetterAuthOptions["sendSms"];
  defer?: BetterAuthOptions["defer"];
  /** The bucket for uploaded files; without it nothing can be uploaded or downloaded. */
  storage?: R2Settings;
  now?: () => Date;
}

/** Every service on one database, then the HTTP app over them. The one place that decides how the pieces are put together. */
export function createDefaultApi(o: DefaultApiOptions) {
  for (const [name, value] of [["authSecret", o.authSecret], ["receiptSecret", o.receiptSecret]] as const) {
    if (typeof value !== "string" || value.length < MIN_SECRET_LENGTH) throw new Error(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const { db } = o;
  const opts = o.now ? { now: o.now } : {};
  // Better Auth's own HTTP router is never mounted: the API calls it directly and keeps its own cookies (see `auth-routes.ts`). Its address and origins
  // matter only for the checks it makes on the requests it is given, which carry our own trusted-origin guard already.
  const betterAuth = createBetterAuth(db, {
    secret: o.authSecret,
    baseURL: o.trustedOrigins[0] ?? "http://localhost",
    trustedOrigins: o.trustedOrigins,
    ...(o.secureCookie === undefined ? {} : { secureCookie: o.secureCookie }),
    ...(o.sendSms ? { sendSms: o.sendSms } : {}),
    ...(o.defer ? { defer: o.defer } : {}),
    ...opts,
  });
  const auth = createAuthService(db, betterAuth, opts);
  const content = createContentService(db, opts);
  // What follows a verified or voided payment, inside the payment's own transaction: teacher commission is earned or taken back (H1, H7), a content
  // purchase is settled (F4), and the student's overdue restriction is checked again (C9).
  const paymentHooks = combineHooks(createCommissionService(opts).hooks, content.hooks, createAccessService(db, opts).hooks);
  const config: ApiConfig = {
    trustedOrigins: o.trustedOrigins,
    ...(o.secureCookie === undefined ? {} : { secureCookie: o.secureCookie }),
    ...(o.trustProxy === undefined ? {} : { trustProxy: o.trustProxy }),
    ...(o.cookieName === undefined ? {} : { cookieName: o.cookieName }),
    ...(o.jobs ? { jobSecret: o.jobs.secret } : {}),
  };
  return createApi({
    db,
    auth,
    acl: createAccessControlService(db),
    payments: createPaymentService(db, { signer: hmacSigner(o.receiptSecret), hooks: paymentHooks, ...opts }),
    content,
    notices: createNoticeService(db, opts),
    notifications: createNotificationService(db, opts),
    noticeReads: createNoticeAdminService(db, opts),
    notificationAdmin: createNotificationAdminService(db, { ...opts, smsConfigured: o.smsConfigured === true }),
    messages: createMessageService(db, opts),
    familyMessages: createFamilyMessageService(db, opts),
    teacherMessages: createTeacherMessageService(db, opts),
    reports: createReportService(db, opts),
    guardians: createGuardianService(db, opts),
    commissionRules: createCommissionRuleService(db, opts),
    branches: createBranchService(db),
    organization: createOrganizationService(db),
    gradeLevels: createGradeLevelService(db),
    subjects: createSubjectService(db),
    lecturers: createLecturerService(db),
    courses: createCourseService(db, opts),
    terms: createTermService(db, opts),
    intakes: createIntakeService(db),
    feeStructures: createFeeStructureService(db),
    scheduleSlots: createScheduleSlotService(db),
    students: createStudentService(db, opts),
    enrollment: createEnrollmentService(db, opts),
    attendance: createAttendanceService(db, opts),
    exams: createExamService(db, opts),
    feeExceptions: createFeeExceptionService(db, opts),
    promotion: createPromotionService(db, opts),
    payouts: createPayoutService(db, opts),
    invoices: createInvoiceAdminService(db, opts),
    examReads: createExamAdminService(db),
    guardianAdmin: createGuardianAdminService(db),
    accessAdmin: createAccessAdminService(db),
    integrations: createIntegrationService(db, { ...opts, smsConfigured: o.smsConfigured === true, jobsConfigured: o.jobsConfigured === true || o.jobs !== undefined }),
    // The bucket's secret also signs the upload tickets, so there is no further setting.
    ...(o.storage ? { storage: { store: createR2Store(o.storage), key: o.storage.secretAccessKey } } : {}),
    ...(o.jobs ? { jobs: o.jobs.services } : {}),
    config,
  });
}
