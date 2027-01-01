/**
 * HTTP API: cookies, CSRF guard, error mapping, sign-in steps, branch-scoped admin routes, portals.
 */
import { afterAll, describe, test } from "bun:test"
import { createApi, withPeerAddress } from "../src"
import { createUploads } from "../src/files"
import { createR2Store } from "../src/storage"
import { startFakeR2 } from "./support/fake-r2"
import { createBetterAuth, createAuthService, totp } from "@workspace/auth"
import {
  createAccessService,
  createNotificationService,
  createFamilyMessageService,
  createTeacherMessageService,
  createAccessControlService,
  createContentService,
  createAttendanceService,
  createEnrollmentService,
  createExamService,
  createFeeExceptionService,
  createCommissionRuleService,
  createBranchService,
  createOrganizationService,
  createGradeLevelService,
  createSubjectService,
  createLecturerService,
  createCourseService,
  createTermService,
  createIntakeService,
  createFeeStructureService,
  createScheduleSlotService,
  createGuardianService,
  createNoticeService,
  createNoticeAdminService,
  createNotificationAdminService,
  createMessageService,
  createInvoiceAdminService,
  createExamAdminService,
  createGuardianAdminService,
  createAccessAdminService,
  createIntegrationService,
  createPayoutService,
  createReportService,
  createPromotionService,
  createPaymentService,
  createCommissionService,
  createStudentService,
  hmacSigner,
} from "@workspace/domain"
import { eq } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const now = () => new Date("2027-03-10T10:00:00Z")
await q(
  `UPDATE organization SET timezone = 'UTC', enabled_modules = '{"parent_portal": true, "content_store": true, "online_exams": true, "commissions": true, "lecturer_portal": true}'::jsonb`
)
// Better Auth checks authenticator codes against the real clock, so codes here are made for `new Date()`.
// Auth runs on the real clock (the other services keep the fixed date above): Better Auth judges session expiry by real time, so a fixed date would expire every session once it passes.
const smsSent: { to: string; body: string }[] = []
const betterAuth = createBetterAuth(db, {
  secret: "s".repeat(40),
  baseURL: "https://admin.example.test",
  secureCookie: false,
  sendSms: async (m) => void smsSent.push(m),
})
const auth = createAuthService(db, betterAuth)
const authCtx = await betterAuth.$context
const acl = createAccessControlService(db)
const content = createContentService(db, { now })
const notices = createNoticeService(db, { now })
const notifications = createNotificationService(db, { now })
const familyMessages = createFamilyMessageService(db, { now })
const teacherMessages = createTeacherMessageService(db, { now })
const noticeReads = createNoticeAdminService(db, { now })
const messages = createMessageService(db, { now })
const notificationAdmin = createNotificationAdminService(db, { now, smsConfigured: true })
const reports = createReportService(db, { now })
const guardians = createGuardianService(db, { now })
const commissionRules = createCommissionRuleService(db, { now })
const branches = createBranchService(db)
const organization = createOrganizationService(db)
const gradeLevels = createGradeLevelService(db)
const subjects = createSubjectService(db)
const lecturers = createLecturerService(db)
const courses = createCourseService(db)
const terms = createTermService(db)
const intakes = createIntakeService(db)
const feeStructures = createFeeStructureService(db)
const scheduleSlots = createScheduleSlotService(db)
const payments = createPaymentService(db, {
  signer: hmacSigner("s"),
  now,
  hooks: content.hooks,
})
const students = createStudentService(db, { now })
const enrollment = createEnrollmentService(db, { now })
const attendance = createAttendanceService(db, { now })
const exams = createExamService(db, { now })
const feeExceptions = createFeeExceptionService(db, { now })
const promotion = createPromotionService(db, { now })
const payouts = createPayoutService(db, { now })
const invoices = createInvoiceAdminService(db, { now })
const examReads = createExamAdminService(db)
const guardianAdmin = createGuardianAdminService(db)
const accessAdmin = createAccessAdminService(db)
const integrations = createIntegrationService(db, { now, smsConfigured: true })
const ORIGIN = "https://admin.example.test"
const fakeR2 = startFakeR2()
afterAll(() => fakeR2.stop())
const storage = { store: createR2Store({ accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s", endpoint: fakeR2.url }), key: "s" }
const app = createApi({
  storage,
  db,
  auth,
  acl,
  payments,
  content,
  notices,
  noticeReads,
  notificationAdmin,
  notifications,
  messages,
  familyMessages,
  teacherMessages,
  reports,
  guardians,
  commissionRules,
  branches,
  organization,
  gradeLevels,
  subjects,
  lecturers,
  courses,
  terms,
  intakes,
  feeStructures,
  scheduleSlots,
  students,
  enrollment,
  attendance,
  exams,
  feeExceptions,
  promotion,
  payouts,
  invoices,
  examReads,
  guardianAdmin,
  accessAdmin,
  integrations,
  config: { trustedOrigins: [ORIGIN], secureCookie: true },
})

type Res = { status: number; json: any; cookie: string | null; cache: string | null }
async function call(
  method: string,
  path: string,
  opts: {
    body?: unknown
    cookie?: string | null
    origin?: string | null
    raw?: string
    headers?: Record<string, string>
  } = {}
): Promise<Res> {
  const headers: Record<string, string> = {}
  if (opts.origin !== null && method !== "GET")
    headers.origin = opts.origin ?? ORIGIN
  if (opts.cookie) headers.cookie = opts.cookie
  Object.assign(headers, opts.headers)
  if (opts.body !== undefined || opts.raw !== undefined)
    headers["content-type"] = "application/json"
  const res = await app.request(path, {
    method,
    headers,
    body:
      opts.raw ??
      (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  })
  // The cookies this answer leaves in the browser (a cleared one is gone), as one Cookie header value.
  const live = res.headers
    .getSetCookie()
    .filter(
      (c) =>
        !/;\s*max-age=0/i.test(c) &&
        !/expires=thu, 01 jan 1970/i.test(c) &&
        !/^[^=]+=;/.test(c)
    )
    .map((c) => c.split(";")[0]!)
  return {
    status: res.status,
    json: await res.json().catch(() => null),
    cookie: live.length ? live.join("; ") : null,
    cache: res.headers.get("cache-control"),
  }
}
const get = (path: string, cookie?: string | null) =>
  call("GET", path, { cookie })
const post = (path: string, body?: unknown, cookie?: string | null) =>
  call("POST", path, { body, cookie })

const GOOD = "correct horse battery"
const goodHash = await authCtx.password.hash(GOOD)
let n = 0
const newUser = async (
  extra: { phone?: string; username?: string; password?: boolean } = {}
) => {
  const userId = await id(
    `INSERT INTO "user" (email, username, phone) VALUES ($1,$2,$3)`,
    [
      extra.username ? null : `api${++n}@example.com`,
      extra.username ?? null,
      extra.phone ?? null,
    ]
  )
  if (extra.password !== false)
    await q(
      `INSERT INTO account (account_id, provider_id, user_id, password) VALUES ($1::text,'credential',$1::uuid,$2)`,
      [userId, goodHash]
    )
  return userId
}
const emailOf = async (userId: string) =>
  String(
    (await q(`SELECT email FROM "user" WHERE id = $1`, [userId]))[0]!.email
  )

const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
const b2 = await id(
  `INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`
)
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })

/** Signs in over HTTP and, for staff, enrols and confirms an authenticator, so the cookie opens the admin portal. */
const secrets = new Map<string, string>()
async function staffCookie(userId: string): Promise<string> {
  const s = await post("/auth/sign-in", {
    identifier: await emailOf(userId),
    password: GOOD,
  })
  const known = secrets.get(userId)
  if (known) {
    // An account with an authenticator gets a challenge cookie, not a session: the code turns it into one.
    eq(s.json, { mfaRequired: true })
    const done = await post(
      "/auth/mfa/verify",
      { code: totp(known, new Date()) },
      s.cookie
    )
    eq(done.status, 200)
    return done.cookie!
  }
  const { secret } = (
    await post("/auth/mfa/begin", { password: GOOD }, s.cookie)
  ).json
  secrets.set(userId, secret)
  // Confirming replaces the session: the new cookie is the one that opens the portal.
  const done = await post(
    "/auth/mfa/confirm",
    { code: totp(secret, new Date()) },
    s.cookie
  )
  eq(done.status, 200)
  return done.cookie!
}
const plainCookie = async (userId: string) =>
  (
    await post("/auth/sign-in", {
      identifier: await emailOf(userId),
      password: GOOD,
    })
  ).cookie!

describe("guards and errors", () => {
  test("health works; a write from a foreign origin is refused; a missing origin from curl is fine", async () => {
    eq((await get("/health")).json, { ok: true })
    const evil = await call("POST", "/auth/sign-in", {
      body: { identifier: "a@b.c", password: "x" },
      origin: "https://evil.test",
    })
    eq([evil.status, evil.json.error.code], [403, "bad_origin"])
    const none = await call("POST", "/auth/sign-in", {
      body: { identifier: "a@b.c", password: "x" },
      origin: null,
    })
    eq(none.status, 401)
  })

  test("an empty trusted-origin list is refused at start-up", () => {
    let err: unknown
    try {
      createApi({
        db,
        auth,
        acl,
        payments,
        content,
        notices,
        noticeReads,
        notificationAdmin,
        notifications,
        messages,
        familyMessages,
        teacherMessages,
        reports,
        guardians,
        commissionRules,
        branches,
        organization,
        gradeLevels,
        subjects,
        lecturers,
        courses,
        terms,
        intakes,
        feeStructures,
        scheduleSlots,
        students,
        enrollment,
        attendance,
        exams,
        feeExceptions,
        promotion,
        payouts,
        invoices,
        examReads,
        guardianAdmin,
        accessAdmin,
        integrations,
        config: { trustedOrigins: [] },
      })
    } catch (e) {
      err = e
    }
    eq(err instanceof Error, true)
  })

  test("bad bodies are 400; unknown routes are 404; nothing leaks from unexpected errors", async () => {
    const a = await call("POST", "/auth/sign-in", { raw: "{not json" })
    eq([a.status, a.json.error.code], [400, "invalid_json"])
    const b = await post("/auth/sign-in", { identifier: 5 })
    eq([b.status, b.json.error.code], [400, "invalid_request"])
    eq((await get("/nope")).status, 404)
  })

  test("an oversized JSON body is 413 before it is parsed, on a public route", async () => {
    const huge = JSON.stringify({
      identifier: "a".repeat(70 * 1024),
      password: "x",
    })
    const a = await call("POST", "/auth/sign-in", { raw: huge })
    eq([a.status, a.json.error.code], [413, "payload_too_large"])
    // Under the default limit the same route reads the body and answers the sign-in outcome for unknown details.
    const b = await call("POST", "/auth/sign-in", {
      raw:
        JSON.stringify({
          identifier: "nobody@example.com",
          password: "wrong password!!",
        }) + " ".repeat(30 * 1024),
    })
    eq([b.status, b.json.error.code], [401, "invalid_credentials"])
  })

  test("a route with the larger limit reads a body between the two limits, and refuses one above it", async () => {
    const subj = await id(`INSERT INTO subject (name) VALUES ('Body limits')`)
    const br = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id)
    const course = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Body limit class','class','scheduled',true)`,
      [subj, br]
    )
    const sid = await id(
      `INSERT INTO class_session (course_id, session_date, starts_at, ends_at) VALUES ($1, '2999-02-01', '09:00', '10:00')`,
      [course]
    )
    const k = await staffCookie(root)
    const path = `/admin/attendance/sessions/${sid}/mark`
    const entries = [
      { studentId: "00000000-0000-4000-8000-000000000001", status: "bogus" },
    ]
    // About 100 KB: over the default 64 KB limit, under the 512 KB one. It reaches validation, which refuses the status.
    const between = await call("POST", path, {
      raw: JSON.stringify({ entries }) + " ".repeat(100 * 1024),
      cookie: k,
    })
    eq([between.status, between.json.error.code], [400, "invalid_request"])
    // About 600 KB: over the larger limit.
    const above = await call("POST", path, {
      raw: JSON.stringify({ entries }) + " ".repeat(600 * 1024),
      cookie: k,
    })
    eq([above.status, above.json.error.code], [413, "payload_too_large"])
  })

  test("a signed-out caller is refused before the body is read", async () => {
    // The body is a stream that records whether anything pulled from it.
    let pulled = false
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled = true
          controller.enqueue(new TextEncoder().encode("{}"))
          controller.close()
        },
      },
      { highWaterMark: 0 }
    )
    const res = await app.request(
      "/admin/attendance/sessions/00000000-0000-4000-8000-000000000000/mark",
      {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body,
        // @ts-expect-error a streamed request body needs half duplex in Node and Bun
        duplex: "half",
      }
    )
    eq(res.status, 401)
    eq(pulled, false, "the body was not read")
  })
})

describe("sign-in over HTTP", () => {
  test("sets an httpOnly, secure cookie; /me needs it; sign-out ends it", async () => {
    const u = await newUser()
    const res = await app.request("/auth/sign-in", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ identifier: await emailOf(u), password: GOOD }),
    })
    const set = res.headers.get("set-cookie")!
    eq(res.status, 200)
    eq(
      [
        /sms_session=/.test(set),
        /HttpOnly/i.test(set),
        /Secure/i.test(set),
        /SameSite=Lax/i.test(set),
      ],
      [true, true, true, true]
    )
    const cookie = set.split(";")[0]!
    const me = await get("/auth/me", cookie)
    eq([me.status, me.json.userId], [200, u])
    eq((await get("/auth/me")).status, 401)
    const out = await post("/auth/sign-out", undefined, cookie)
    eq(out.status, 200)
    eq((await get("/auth/me", cookie)).status, 401)
  })

  test("wrong details are 401 and the ninth further failure is 429", async () => {
    const u = await newUser()
    const email = await emailOf(u)
    const bad = await post("/auth/sign-in", {
      identifier: email,
      password: "wrong password!!",
    })
    eq(
      [bad.status, bad.json.error.code, bad.cookie],
      [401, "invalid_credentials", null]
    )
    for (let i = 0; i < 9; i++)
      await post("/auth/sign-in", {
        identifier: email,
        password: "wrong password!!",
      })
    eq(
      (await post("/auth/sign-in", { identifier: email, password: GOOD }))
        .status,
      429
    )
  })

  test("change-password works over HTTP and needs the current password", async () => {
    const u = await newUser()
    const cookie = await plainCookie(u)
    eq(
      (
        await post(
          "/auth/change-password",
          {
            currentPassword: "wrong password!!",
            newPassword: "a brand new password",
          },
          cookie
        )
      ).status,
      401
    )
    eq(
      (
        await post(
          "/auth/change-password",
          { currentPassword: GOOD, newPassword: "a brand new password" },
          cookie
        )
      ).status,
      200
    )
  })
})

describe("second step over HTTP", () => {
  test("an account with an authenticator gets a challenge cookie, never a session, until the right code", async () => {
    const u = await newUser()
    await acl.assignRole({
      userId: u,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })
    await staffCookie(u) // enrols
    const s = await post("/auth/sign-in", {
      identifier: await emailOf(u),
      password: GOOD,
    })
    eq([s.status, s.json], [200, { mfaRequired: true }])
    eq(
      /^sms_session_mfa=/.test(s.cookie ?? ""),
      true,
      "only the challenge cookie"
    )
    eq(/(^|; )sms_session=/.test(s.cookie ?? ""), false, "no session cookie")
    eq(
      (await get("/admin/payments", s.cookie)).status,
      401,
      "the challenge opens nothing"
    )
    eq((await get("/auth/me", s.cookie)).status, 401)
    // No challenge: nothing to verify. Wrong code: 400 and the challenge stays usable.
    eq((await post("/auth/mfa/verify", { code: "123456" })).status, 401)
    const wrong = await post("/auth/mfa/verify", { code: "000000" }, s.cookie)
    eq([wrong.status, wrong.json.error.code], [400, "invalid_code"])
    const ok = await post(
      "/auth/mfa/verify",
      { code: totp(secrets.get(u)!, new Date()) },
      s.cookie
    )
    eq(ok.status, 200)
    eq(/(^|; )sms_session=/.test(ok.cookie ?? ""), true, "the session cookie")
    // The challenge cookie is told to go (the helper above hides cleared cookies, so look at the raw answer once).
    const again = await post("/auth/sign-in", {
      identifier: await emailOf(u),
      password: GOOD,
    })
    const raw = await app.request("/auth/mfa/verify", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        cookie: again.cookie!,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code: totp(secrets.get(u)!, new Date()) }),
    })
    const cleared = raw.headers
      .getSetCookie()
      .find((c) => c.startsWith("sms_session_mfa="))
    eq(
      /max-age=0|expires=thu, 01 jan 1970/i.test(cleared ?? ""),
      true,
      "challenge cookie cleared"
    )
    eq((await get("/admin/payments", ok.cookie)).status, 200)
    // The challenge is spent.
    eq(
      (
        await post(
          "/auth/mfa/verify",
          { code: totp(secrets.get(u)!, new Date()) },
          s.cookie
        )
      ).status,
      401
    )
  })

  test("the challenge cookie is covered by the CSRF guard like the session cookie", async () => {
    const res = await app.request("/auth/mfa/verify", {
      method: "POST",
      headers: {
        cookie: "sms_session_mfa=x",
        "content-type": "application/json",
      },
      body: JSON.stringify({ code: "123456" }),
    })
    eq(res.status, 403)
    eq(
      ((await res.json()) as { error: { code: string } }).error.code,
      "bad_origin"
    )
  })

  test("starting the setup needs the password; confirming ends the other sessions of the account", async () => {
    const u = await newUser()
    await acl.assignRole({
      userId: u,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })
    const a = await post("/auth/sign-in", {
      identifier: await emailOf(u),
      password: GOOD,
    })
    const other = await post("/auth/sign-in", {
      identifier: await emailOf(u),
      password: GOOD,
    })
    eq((await post("/auth/mfa/begin", {}, a.cookie)).status, 400, "no password")
    const wrongPw = await post(
      "/auth/mfa/begin",
      { password: "not the password" },
      a.cookie
    )
    eq([wrongPw.status, wrongPw.json.error.code], [401, "invalid_credentials"])
    const begun = await post("/auth/mfa/begin", { password: GOOD }, a.cookie)
    const done = await post(
      "/auth/mfa/confirm",
      { code: totp(begun.json.secret, new Date()) },
      a.cookie
    )
    eq(done.status, 200)
    eq(
      (await get("/auth/me", other.cookie)).status,
      401,
      "the other session ended"
    )
    eq(
      (await get("/auth/me", a.cookie)).status,
      401,
      "so did the one that asked"
    )
    eq((await get("/auth/me", done.cookie)).json.restriction, null)
  })
})

describe("admin portal", () => {
  test("staff need the second step before anything opens; people who are not staff never get in", async () => {
    const u = await newUser()
    await acl.assignRole({
      userId: u,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })
    const s = await post("/auth/sign-in", {
      identifier: await emailOf(u),
      password: GOOD,
    })
    eq(s.json.restriction, "mfa_setup")
    const early = await get("/admin/payments", s.cookie)
    eq([early.status, early.json.error.code], [403, "mfa_setup_required"])
    // Half signed in: the password cannot be changed yet, but the enrolment route stays open.
    const early2 = await post(
      "/auth/change-password",
      { currentPassword: GOOD, newPassword: "a brand new password" },
      s.cookie
    )
    eq([early2.status, early2.json.error.code], [403, "mfa_setup_required"])
    eq(
      (await post("/auth/mfa/begin", { password: GOOD }, s.cookie)).status,
      200
    )
    const cookie = await staffCookie(u)
    eq((await get("/admin/payments", cookie)).status, 200)
    eq((await get("/admin/payments")).status, 401)

    const nobody = await newUser()
    const plain = await plainCookie(nobody)
    const r = await get("/admin/payments", plain)
    eq([r.status, r.json.error.code], [403, "forbidden"])
  })

  test("payments are scoped to the caller's branches and verified once", async () => {
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`)
    const stu = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('API1','Kid','2014-05-01')`
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [stu, b1]
    )
    const item = await content.createItem({
      lecturerId: lec,
      kind: "recording",
      title: "Paid",
      externalUrl: "https://youtu.be/abc",
      accessType: "paid",
      price: "500.00",
      branchIds: [b1],
    })
    await content.setStatus({
      actor: root,
      contentId: item.id,
      status: "published",
    })
    const purchase = await content.purchase({
      contentId: item.id,
      studentId: stu,
    })
    const method = String(
      (
        await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`)
      )[0]!.id
    )
    const bank = await id(
      `INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1,'BOC','T','1')`,
      [b1]
    )
    const slip = await id(
      `INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/api.jpg','image/jpeg',10)`
    )
    const pending = await payments.submitPayment({
      studentId: stu,
      branchId: b1,
      paymentMethodId: method,
      bankAccountId: bank,
      slipFileId: slip,
      amount: "500.00",
      paidOn: "2027-03-10",
      referenceNo: "API-1",
      submittedBy: root,
      invoiceIds: [purchase.invoiceId!],
    } as never)

    const here = await newUser()
    const there = await newUser()
    await acl.assignRole({
      userId: here,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: there,
      roleName: "payment_handler",
      branchId: b2,
      actor: root,
    })
    const hereCookie = await staffCookie(here)
    const thereCookie = await staffCookie(there)

    eq(
      (await get("/admin/payments", hereCookie)).json.payments.map(
        (p: { id: string }) => p.id
      ),
      [pending.id]
    )
    eq((await get("/admin/payments", thereCookie)).json.payments, [])
    const denied = await post(
      `/admin/payments/${pending.id}/verify`,
      {},
      thereCookie
    )
    eq([denied.status, denied.json.error.code], [403, "forbidden"])
    eq(
      (
        await post(
          `/admin/payments/${pending.id}/reject`,
          { reason: "no" },
          hereCookie
        )
      ).status,
      400
    )

    const ok = await post(
      `/admin/payments/${pending.id}/verify`,
      {},
      hereCookie
    )
    eq(ok.status, 200)
    eq(typeof ok.json.receiptNo, "string")
    const again = await post(
      `/admin/payments/${pending.id}/verify`,
      {},
      hereCookie
    )
    eq([again.status, again.json.error.code], [409, "payment_not_pending"])
    eq(
      (await get("/admin/payments?status=verified", hereCookie)).json.payments
        .length,
      1
    )

    const noVoid = await post(
      `/admin/payments/${pending.id}/void`,
      { reason: "mistake" },
      hereCookie
    )
    eq([noVoid.status, noVoid.json.error.code], [403, "forbidden"])
    const rootCookie = await staffCookie(root)
    eq(
      (
        await post(
          `/admin/payments/${pending.id}/void`,
          { reason: "mistake" },
          rootCookie
        )
      ).status,
      200
    )
    eq(
      (
        await post(
          `/admin/payments/${await id(`SELECT gen_random_uuid() AS id`).catch(() => "00000000-0000-0000-0000-000000000000")}/verify`,
          {},
          rootCookie
        )
      ).status,
      404
    )
  })

  test("payment reads: scoped to the caller's branches, and a verifier needs no invoices.read", async () => {
    const mkRole = async (name: string, codes: string[]) => {
      await q(`INSERT INTO role (name, description) VALUES ($1, 'custom')`, [name])
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = ANY($2)`,
        [name, codes]
      )
    }
    await mkRole("pay_verify_only_api", ["payments.verify"])
    await mkRole("pay_cash_only_api", ["payments.record_cash"])
    const cookieFor = async (roleName: string, branch: string) => {
      const u = await newUser()
      await acl.assignRole({ userId: u, roleName, branchId: branch, actor: root })
      return staffCookie(u)
    }
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Reads')`)
    const stu = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('API-PR1','Reads Kid','2014-05-01')`)
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [stu, b1])
    const item = await content.createItem({
      lecturerId: lec,
      kind: "recording",
      title: "Reads paid",
      externalUrl: "https://youtu.be/reads",
      accessType: "paid",
      price: "700.00",
      branchIds: [b1],
    })
    await content.setStatus({ actor: root, contentId: item.id, status: "published" })
    const purchase = await content.purchase({ contentId: item.id, studentId: stu })
    const method = String((await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id)
    const bank = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1,'HNB','T','98765')`, [b1])
    const slip = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/reads.jpg','image/jpeg',10)`)
    const pending = await payments.submitPayment({
      studentId: stu,
      branchId: b1,
      paymentMethodId: method,
      bankAccountId: bank,
      slipFileId: slip,
      amount: "700.00",
      referenceNo: "READS-1",
      submittedBy: root,
    })

    const verifier = await cookieFor("pay_verify_only_api", b1)
    const verifierElsewhere = await cookieFor("pay_verify_only_api", b2)
    const cashier = await cookieFor("pay_cash_only_api", b1)

    const list = await get("/admin/payments?q=reads", verifier)
    eq(list.status, 200)
    eq(list.json.payments.map((p: { id: string }) => p.id), [pending.id])
    eq([list.json.payments[0].studentName, list.json.payments[0].bankName, list.json.total], ["Reads Kid", "HNB", 1])
    eq((await get("/admin/payments?q=reads", verifierElsewhere)).json.payments, [])

    // The detail and the allocator need payments.verify in the payment's own branch, and nothing else.
    eq((await get(`/admin/payments/${pending.id}`, verifier)).json.payment.referenceNo, "READS-1")
    eq((await get(`/admin/payments/${pending.id}`, verifierElsewhere)).json.error.code, "forbidden")
    eq((await get(`/admin/payments/${pending.id}`, cashier)).json.error.code, "forbidden")
    const open = await get(`/admin/payments/${pending.id}/open-items`, verifier)
    eq([open.status, open.json.items.length, open.json.defaultSplit.unallocated], [200, 1, "0.00"])
    eq((await get(`/admin/payments/${pending.id}/open-items`, verifierElsewhere)).status, 403)
    eq((await get(`/admin/invoices/${purchase.invoiceId}`, verifier)).status, 403)
    eq((await get("/admin/payments/00000000-0000-4000-8000-000000000000", await staffCookie(root))).json.error.code, "not_found")

    // "options" and "cash-students" are routes, not ids.
    const opts = await get("/admin/payments/options", verifier)
    eq([opts.status, opts.json.bankAccounts.every((a: { branchId: string }) => a.branchId === b1), opts.json.branches.map((b: { id: string }) => b.id)], [200, true, [b1]])
    eq((await get("/admin/payments/options", cashier)).status, 403)
    eq((await get("/admin/payments/options?purpose=cash", cashier)).status, 200)
    eq((await get("/admin/payments/options?purpose=cash", verifier)).status, 403)

    // Cash entry reads need payments.record_cash, in the branch asked about.
    const found = await get("/admin/payments/cash-students?q=reads", cashier)
    eq([found.status, found.json.students.map((s: { studentNo: string; branchId: string }) => [s.studentNo, s.branchId])], [200, [["API-PR1", b1]]])
    eq((await get("/admin/payments/cash-students?q=reads", verifier)).status, 403)
    eq((await get("/admin/payments/cash-students?q=reads", await cookieFor("pay_cash_only_api", b2))).json.students, [])
    const cashOpen = await get(`/admin/payments/cash/open-items?studentId=${stu}&branchId=${b1}&amount=700.00`, cashier)
    eq([cashOpen.status, cashOpen.json.items.length], [200, 1])
    eq((await get(`/admin/payments/cash/open-items?studentId=${stu}&branchId=${b2}`, cashier)).status, 403)
    eq((await get(`/admin/payments/cash/open-items?studentId=${stu}&branchId=${b1}`, verifier)).status, 403)

    // Money pages are never kept by a browser or a shared cache.
    for (const [path, as] of [
      ["/admin/payments?q=reads", verifier],
      [`/admin/payments/${pending.id}`, verifier],
      [`/admin/payments/${pending.id}/open-items`, verifier],
      ["/admin/payments/options", verifier],
      ["/admin/payments/cash-students?q=reads", cashier],
      [`/admin/payments/cash/open-items?studentId=${stu}&branchId=${b1}`, cashier],
    ] as const) eq([path, (await get(path, as)).cache], [path, "no-store"])
    // A day that is not on the calendar is a 400 from the service, not a database error.
    eq((await get("/admin/payments?submittedFrom=2026-02-31", verifier)).status, 400)

    // A cash entry sent twice with the same operation id makes one payment and answers with the first receipt.
    const cashBody = { studentId: stu, branchId: b1, amount: "100.00", invoiceIds: [purchase.invoiceId], operationId: "77777777-7777-4777-8777-777777777777" }
    const cash1 = await post("/admin/payments/cash", cashBody, cashier)
    const cash2 = await post("/admin/payments/cash", cashBody, cashier)
    eq([cash1.status, cash2.status, cash2.json.payment.id === cash1.json.payment.id, cash2.json.receiptNo === cash1.json.receiptNo], [200, 200, true, true])
    // The answer says where the payment stands, so a replay of one voided since is not taken for a fresh receipt.
    eq([cash1.json.status, cash2.json.status], ["verified", "verified"])
    eq(Number((await q(`SELECT count(*)::int AS n FROM payment WHERE operation_id = $1`, [cashBody.operationId]))[0]!.n), 1)
    eq((await post("/admin/payments/cash", { ...cashBody, amount: "150.00" }, cashier)).json.error.code, "operation_conflict")
    eq((await post("/admin/payments/cash", { ...cashBody, operationId: "not-a-uuid" }, cashier)).status, 400)

    // A write drafted under another account is refused before it commits; a read, the right account and no header are untouched.
    const wrong = await call("POST", "/admin/payments/cash", { body: { ...cashBody, operationId: "88888888-8888-4888-8888-888888888888" }, cookie: cashier, headers: { "x-account-id": root } })
    eq([wrong.status, wrong.json.error.code], [409, "account_changed"])
    eq(Number((await q(`SELECT count(*)::int AS n FROM payment WHERE operation_id = '88888888-8888-4888-8888-888888888888'`))[0]!.n), 0)
    eq((await call("GET", "/admin/payments/options", { cookie: verifier, headers: { "x-account-id": root } })).status, 200)

    // Strict queries: an unknown key, a bad status or a bad day is refused, not ignored.
    for (const bad of ["?status=bogus", "?foo=1", "?submittedFrom=11-12-2026", "?limit=500", "?branchId=x"]) {
      const r = await get(`/admin/payments${bad}`, verifier)
      eq([bad, r.status >= 400 && r.status < 500], [bad, true])
    }
  })

  test("roles: only roles.manage can assign; disabling a user ends their session", async () => {
    const target = await newUser()
    const counselor = await newUser()
    await acl.assignRole({
      userId: counselor,
      roleName: "student_counselor",
      actor: root,
    })
    const counselorCookie = await staffCookie(counselor)
    const refused = await post(
      "/admin/roles/assign",
      { userId: target, roleName: "attendance_marker", branchId: b1 },
      counselorCookie
    )
    eq([refused.status, refused.json.error.code], [403, "forbidden"])

    const rootCookie = await staffCookie(root)
    eq(
      (
        await post(
          "/admin/roles/assign",
          { userId: target, roleName: "attendance_marker", branchId: b1 },
          rootCookie
        )
      ).json.created,
      true
    )
    eq(
      (
        await post(
          "/admin/roles/revoke",
          { userId: target, roleName: "attendance_marker", branchId: b1 },
          rootCookie
        )
      ).json.revoked,
      true
    )
    const last = await post(
      "/admin/roles/revoke",
      { userId: root, roleName: "root_admin" },
      rootCookie
    )
    eq([last.status, last.json.error.code], [409, "last_root_admin"])

    eq((await get("/admin/payments", counselorCookie)).status, 403)
    eq(
      (
        await post(
          `/admin/users/${counselor}/status`,
          { status: "disabled" },
          rootCookie
        )
      ).json.status,
      "disabled"
    )
    eq((await get("/auth/me", counselorCookie)).status, 401)
    // enabling again must not bring the old session back
    eq(
      (
        await post(
          `/admin/users/${counselor}/status`,
          { status: "active" },
          rootCookie
        )
      ).json.status,
      "active"
    )
    eq((await get("/auth/me", counselorCookie)).status, 401)
    // a root administrator cannot reset their own second step by writing their id in upper case
    const self = await post(
      `/admin/users/${root.toUpperCase()}/reset-mfa`,
      {},
      rootCookie
    )
    eq([self.status, self.json.error.code], [403, "forbidden"])
  })
})

describe("portals", () => {
  test("a student sees their own library; a parent signs in with the phone, sets a password, then sees only their child", async () => {
    const lec = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Ms Perera')`
    )
    const free = await content.createItem({
      lecturerId: lec,
      kind: "recording",
      title: "Free lesson",
      externalUrl: "https://youtu.be/free",
      accessType: "free_registered",
      branchIds: [b1],
    })
    await content.setStatus({
      actor: root,
      contentId: free.id,
      status: "published",
    })

    const su = await newUser()
    const stu = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('API2','Mine','2012-01-01',$1)`,
      [su]
    )
    const otherStu = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('API3','Other','2012-01-01')`
    )
    for (const s of [stu, otherStu])
      await q(
        `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
        [s, b1]
      )
    const sc = await plainCookie(su)
    const lib = await get("/student/content", sc)
    eq(lib.status, 200)
    eq(JSON.stringify(lib.json).includes(free.id), true)
    eq((await get(`/student/content/${free.id}`, sc)).json.title, "Free lesson")
    eq((await get("/parent/children", sc)).status, 403)

    const pu = await newUser({
      username: "parent-94771239000",
      phone: "94771239000",
      password: false,
    })
    const g = await id(
      `INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Parent','94771239000',$1,true)`,
      [pu]
    )
    await q(
      `INSERT INTO student_guardian (student_id, guardian_id, relationship, is_primary) VALUES ($1,$2,'mother',true)`,
      [stu, g]
    )

    // The first half says nothing about who is registered; the code arrives by SMS.
    const asked = await post("/auth/first-login/code", { phone: "077 123 9000" })
    eq([asked.status, asked.json, smsSent.at(-1)!.to], [200, { ok: true }, "94771239000"])
    const unknown = await post("/auth/first-login/code", { phone: "0770000999" })
    eq([unknown.status, unknown.json, smsSent.at(-1)!.to], [200, { ok: true }, "94771239000"])
    const smsCode = smsSent.at(-1)!.body.match(/\d{6}/)![0]
    eq((await post("/auth/first-login", { phone: "077 123 9000" })).status, 400, "the phone number alone is not enough")
    const guess = await post("/auth/first-login", { phone: "077 123 9000", code: smsCode === "111111" ? "222222" : "111111" })
    eq([guess.status, guess.json.error.code], [400, "invalid_code"])
    const first = await post("/auth/first-login", { phone: "077 123 9000", code: smsCode })
    eq([first.status, first.json.restriction], [200, "set_password"])
    const blocked = await get("/parent/children", first.cookie)
    eq(
      [blocked.status, blocked.json.error.code],
      [403, "password_setup_required"]
    )
    eq(
      (await post("/auth/set-password", { newPassword: "short" }, first.cookie))
        .status,
      400
    )
    const done = await post(
      "/auth/set-password",
      { newPassword: "my new password 1" },
      first.cookie
    )
    eq([done.status, done.json.restriction], [200, null])

    const kids = await get("/parent/children", first.cookie)
    eq(
      kids.json.children.map((c: { id: string }) => c.id),
      [stu]
    )
    eq((await get(`/parent/children/${stu}/content`, first.cookie)).status, 200)
    const other = await get(
      `/parent/children/${otherStu}/content`,
      first.cookie
    )
    eq([other.status, other.json.error.code], [403, "forbidden"])
    eq((await get("/admin/payments", first.cookie)).status, 403)
    eq((await post("/auth/first-login", { phone: "0771239000", code: smsCode })).status, 400)
  })
})

describe("students, enrolments and invoices", () => {
  const body = (over: Record<string, unknown> = {}) => ({
    branchId: b1,
    fullName: "Nimal Fernando",
    dateOfBirth: "1995-02-02",
    ...over,
  })

  test("registering needs students.create in the branch; lists and records follow the branch", async () => {
    const c1 = await newUser()
    const c2 = await newUser()
    const outsider = await newUser()
    await acl.assignRole({
      userId: c1,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: c2,
      roleName: "student_counselor",
      branchId: b2,
      actor: root,
    })
    const k1 = await staffCookie(c1)
    const k2 = await staffCookie(c2)

    const made = await post(
      "/admin/students",
      body({ fullName: "Route Student One" }),
      k1
    )
    eq(made.status, 201)
    eq(/^STU-\d{6}$/.test(made.json.student.studentNo), true)
    const sid = made.json.student.id as string
    const wrongBranch = await post(
      "/admin/students",
      body({ branchId: b2 }),
      k1
    )
    eq([wrongBranch.status, wrongBranch.json.error.code], [403, "forbidden"])
    eq((await post("/admin/students", { fullName: "x" }, k1)).status, 400)
    const young = await post(
      "/admin/students",
      body({ dateOfBirth: "2018-01-01" }),
      k1
    )
    eq([young.status, young.json.error.code], [422, "guardian_required"])
    const withParent = await post(
      "/admin/students",
      body({
        fullName: "Route Kid",
        dateOfBirth: "2018-01-01",
        guardians: [{ fullName: "Mum", phone: "0771110077", address: "Kandy" }],
      }),
      k1
    )
    eq([withParent.status, withParent.json.guardians.length], [201, 1])

    eq(
      (await get("/admin/students?q=Route Student", k1)).json.students.map(
        (s: { id: string }) => s.id
      ),
      [sid]
    )
    eq((await get("/admin/students?q=Route Student", k2)).json.students, [])
    // The directory: a total, the new row fields, filters, and the summary (registered before `/students/:id`).
    const listed = await get("/admin/students?q=Route Student", k1)
    eq(listed.json.total, 1)
    eq(
      [
        listed.json.students[0].primaryBranch !== null,
        listed.json.students[0].activeEnrolments,
        listed.json.students[0].portalLinked,
        "qrToken" in listed.json.students[0],
      ],
      [true, 0, false, false]
    )
    eq(
      (await get("/admin/students?q=Route Student&status=suspended", k1)).json,
      { students: [], total: 0 }
    )
    eq((await get("/admin/students?status=gone", k1)).status, 400)
    eq((await get("/admin/students?branchId=nope", k1)).status, 400)
    eq((await get("/admin/students?gradeLevelId=none&limit=1", k1)).status, 200)
    eq((await get(`/admin/students?branchId=${b2}&q=Route Student`, k1)).json.total, 0)
    const summary = await get("/admin/students/summary", k1)
    eq(summary.status, 200)
    eq(
      Object.keys(summary.json).sort(),
      ["active", "belowGuardianAge", "guardianRequiredBelowAge", "newThisMonth", "portalLinked", "total"]
    )
    eq(summary.json.total >= 2 && summary.json.active >= 2, true)
    eq((await get("/admin/students/summary", k2)).json.total, 0)
    eq((await get("/admin/students/summary", await plainCookie(outsider))).status, 403)
    // The QR token is a credential: neither the register response nor the detail carries it.
    const token = String((await q(`SELECT qr_token FROM student WHERE id = $1`, [sid]))[0]!.qr_token)
    eq(JSON.stringify(made.json).includes(token), false)
    eq(JSON.stringify((await get(`/admin/students/${sid}`, k1)).json).includes(token), false)
    eq(
      (await get(`/admin/students/${sid}`, k1)).json.student.fullName,
      "Route Student One"
    )
    const hidden = await get(`/admin/students/${sid}`, k2)
    eq([hidden.status, hidden.json.error.code], [403, "forbidden"])
    eq(
      (await get("/admin/students/00000000-0000-0000-0000-000000000000", k1))
        .status,
      404
    )
    eq((await get("/admin/students", await plainCookie(outsider))).status, 403)
    const marker = await newUser()
    await q(
      `INSERT INTO role (name, description) VALUES ('fee_only', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'fee_only' AND p.code = 'fees.manage'`
    )
    await acl.assignRole({
      userId: marker,
      roleName: "fee_only",
      branchId: b1,
      actor: root,
    })
    const noRead = await get("/admin/students", await staffCookie(marker))
    eq([noRead.status, noRead.json.error.code], [403, "forbidden"])

    const edited = await call("PATCH", `/admin/students/${sid}`, {
      body: { schoolName: "Royal College", status: "suspended" },
      cookie: k1,
    })
    eq(
      [
        edited.status,
        edited.json.student.schoolName,
        edited.json.student.status,
      ],
      [200, "Royal College", "suspended"]
    )
    eq(
      (
        await call("PATCH", `/admin/students/${sid}`, {
          body: { status: "gone" },
          cookie: k1,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", `/admin/students/${sid}`, {
          body: { fullName: "No" },
          cookie: k2,
        })
      ).status,
      403
    )
    // A login for a student registered without one: only for a student the caller may update, once, with a valid and free name.
    eq(
      (
        await post(
          `/admin/students/${sid}/login`,
          { username: "route.student" },
          k2
        )
      ).status,
      403
    )
    eq((await post(`/admin/students/${sid}/login`, {}, k1)).status, 400)
    const granted = await post(
      `/admin/students/${sid}/login`,
      { username: "route.student", email: "route.student@example.com" },
      k1
    )
    eq([granted.status, typeof granted.json.userId], [201, "string"])
    eq((await get(`/admin/students/${sid}`, k1)).json.login, {
      email: "route.student@example.com",
      username: "route.student",
      status: "active",
    })
    const again = await post(
      `/admin/students/${sid}/login`,
      { username: "route.other" },
      k1
    )
    eq([again.status, again.json.error.code], [409, "student_has_login"])
    eq(
      (
        await post(
          `/admin/students/${sid}/login`,
          { username: "route.student" },
          await staffCookie(root)
        )
      ).status,
      409
    )
    // A temporary password for that login: only for staff who manage the student, shown once, and the student can sign in with it.
    eq(
      (await post(`/admin/students/${sid}/temporary-password`, {}, k2)).status,
      403
    )
    const temp = await post(`/admin/students/${sid}/temporary-password`, {}, k1)
    eq(
      [temp.status, /^[a-z2-9]{4}(-[a-z2-9]{4}){2}$/.test(temp.json.password)],
      [201, true]
    )
    const studentIn = await post("/auth/sign-in", {
      identifier: "route.student",
      password: temp.json.password,
    })
    eq(studentIn.status, 200)
  })

  test("a record shows only the enrolments of the caller's branches; impossible birth dates are client errors", async () => {
    const subj = await id(`INSERT INTO subject (name) VALUES ('Scope Maths')`)
    const mk = async (branch: string, name: string) => {
      const c = await id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced',false)`,
        [subj, branch, name]
      )
      return {
        c,
        fs: await id(
          `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`,
          [branch, c]
        ),
      }
    }
    const c1 = await newUser()
    const c2 = await newUser()
    await acl.assignRole({
      userId: c1,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: c2,
      roleName: "student_counselor",
      branchId: b2,
      actor: root,
    })
    const [k1, k2, kr] = [
      await staffCookie(c1),
      await staffCookie(c2),
      await staffCookie(root),
    ]
    const sid = (
      await post("/admin/students", body({ fullName: "Two Branch Route" }), k1)
    ).json.student.id as string
    await q(
      `INSERT INTO student_branch (student_id, branch_id) VALUES ($1,$2)`,
      [sid, b2]
    )
    const [a, b] = [await mk(b1, "Scope A"), await mk(b2, "Scope B")]
    for (const x of [a, b])
      await q(
        `INSERT INTO enrollment (course_id, student_id, fee_structure_id) VALUES ($1,$2,$3)`,
        [x.c, sid, x.fs]
      )
    const seen = async (k: string) =>
      (
        (await get(`/admin/students/${sid}`, k)).json.enrolments as {
          courseId: string
        }[]
      )
        .map((e) => e.courseId)
        .sort()
    eq(await seen(k1), [a.c], "branch 1 staff")
    eq(await seen(k2), [b.c], "branch 2 staff")
    eq(await seen(kr), [a.c, b.c].sort(), "all-branches staff")

    // registration and update share the schema: an impossible day is a 400 before anything is written
    const before = (await q(`SELECT count(*)::int AS c FROM student`))[0]!.c
    for (const dob of ["2027-02-31", "1995-13-01", "1995-00-10"]) {
      const reg = await post("/admin/students", body({ dateOfBirth: dob }), k1)
      eq([reg.status, reg.json.error.code], [400, "invalid_request"]) // the schema answers, before the service
    }
    eq(
      (await q(`SELECT count(*)::int AS c FROM student`))[0]!.c,
      before,
      "nothing registered"
    )
    const bad = await call("PATCH", `/admin/students/${sid}`, {
      body: { dateOfBirth: "2025-02-30" },
      cookie: k1,
    })
    eq([bad.status, bad.json.error.code], [400, "invalid_request"]) // the shared schema; the service's own check is covered in the domain tests
    const future = await call("PATCH", `/admin/students/${sid}`, {
      body: { dateOfBirth: "2999-01-01" },
      cookie: k1,
    })
    eq([future.status, future.json.error.code], [400, "invalid_input"])
    const noGuardian = await call("PATCH", `/admin/students/${sid}`, {
      body: { dateOfBirth: "2018-01-01" },
      cookie: k1,
    })
    eq(
      [noGuardian.status, noGuardian.json.error.code],
      [422, "guardian_required"]
    )
  })

  test("enrolling uses the course's branch, makes an invoice, and the invoice is readable only in its branch", async () => {
    const subj = await id(`INSERT INTO subject (name) VALUES ('Route Maths')`)
    const course = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Route Course','program','self_paced',false)`,
      [subj, b1]
    )
    const fee = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`,
      [b1, course]
    )
    await q(
      `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1,'7500','2020-01-01')`,
      [fee]
    )

    const c1 = await newUser()
    const c2 = await newUser()
    const h1 = await newUser()
    const h2 = await newUser()
    await acl.assignRole({
      userId: c1,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: c2,
      roleName: "student_counselor",
      branchId: b2,
      actor: root,
    })
    await acl.assignRole({
      userId: h1,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: h2,
      roleName: "payment_handler",
      branchId: b2,
      actor: root,
    })
    const [k1, k2, p1, p2] = [
      await staffCookie(c1),
      await staffCookie(c2),
      await staffCookie(h1),
      await staffCookie(h2),
    ]

    const sid = (
      await post("/admin/students", body({ fullName: "Enrol Me" }), k1)
    ).json.student.id as string
    const denied = await post(
      "/admin/enrollments",
      { studentId: sid, courseId: course },
      k2
    )
    eq([denied.status, denied.json.error.code], [403, "forbidden"])
    eq(
      (
        await post(
          "/admin/enrollments",
          { studentId: sid, courseId: "00000000-0000-0000-0000-000000000000" },
          k1
        )
      ).status,
      404
    )
    eq(
      (
        await post(
          "/admin/enrollments",
          { studentId: "nope", courseId: course },
          k1
        )
      ).status,
      400
    )
    const ok = await post(
      "/admin/enrollments",
      { studentId: sid, courseId: course },
      k1
    )
    eq(ok.status, 201)
    const invoiceId = ok.json.invoiceId as string
    const dup = await post(
      "/admin/enrollments",
      { studentId: sid, courseId: course },
      k1
    )
    eq(dup.status >= 400, true)

    const mine = await get(`/admin/students/${sid}/invoices`, p1)
    eq(
      [mine.status, mine.json.invoices.map((i: { id: string }) => i.id)],
      [200, [invoiceId]]
    )
    eq((await get(`/admin/students/${sid}/invoices`, p2)).json.invoices, [])
    const one = await get(`/admin/invoices/${invoiceId}`, p1)
    eq(
      [one.status, one.json.invoice.total, one.json.items.length],
      [200, "7500.00", 1]
    )
    eq(one.cache, "no-store")
    eq((await get("/admin/invoices", p1)).cache, "no-store")
    eq((await get(`/admin/invoices/${invoiceId}`, p2)).status, 403)
    eq((await get(`/admin/invoices/${invoiceId}`, k1)).status, 200)
    eq((await get(`/admin/invoices/${invoiceId}`, k2)).status, 403)
    eq(
      (await get("/admin/invoices/00000000-0000-0000-0000-000000000000", p1))
        .status,
      404
    )

    const enrolId = String(
      (await q(`SELECT id FROM enrollment WHERE student_id = $1`, [sid]))[0]!.id
    )
    eq((await post(`/admin/enrollments/${enrolId}/drop`, {}, k2)).status, 403)
    const dropped = await post(
      `/admin/enrollments/${enrolId}/drop`,
      { reason: "moved away" },
      k1
    )
    eq([dropped.status, dropped.json.enrollment.status], [200, "dropped"])
    eq(
      (
        await post(
          `/admin/enrollments/${enrolId}/drop`,
          { reason: "again" },
          k1
        )
      ).status,
      400
    )
  })

  test("student grade route: needs students.update in the student's branch, strict body, the history is read back", async () => {
    const g = (await q(
      `SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`
    )) as { id: string }[]
    const a = await newUser()
    await acl.assignRole({
      userId: a,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const other = await newUser()
    await acl.assignRole({
      userId: other,
      roleName: "student_counselor",
      branchId: b2,
      actor: root,
    })
    const [ka, ko] = [await staffCookie(a), await staffCookie(other)]
    const sid = (
      await post("/admin/students", body({ fullName: "Grade Route" }), ka)
    ).json.student.id as string
    eq(
      (
        await post(
          `/admin/students/${sid}/grade`,
          { gradeLevelId: g[0]!.id },
          ko
        )
      ).status,
      403
    )
    eq(
      (await post(`/admin/students/${sid}/grade`, { gradeLevelId: "nope" }, ka))
        .status,
      400
    )
    eq(
      (
        await post(
          `/admin/students/${sid}/grade`,
          { gradeLevelId: g[0]!.id, extra: 1 },
          ka
        )
      ).status,
      400
    )
    const ok = await post(
      `/admin/students/${sid}/grade`,
      { gradeLevelId: g[0]!.id },
      ka
    )
    eq([ok.status, ok.json.level.gradeLevelId], [200, g[0]!.id])
    const same = await post(
      `/admin/students/${sid}/grade`,
      { gradeLevelId: g[0]!.id },
      ka
    )
    eq([same.status, same.json.error.code], [400, "invalid_input"])
    const detail = await get(`/admin/students/${sid}`, ka)
    eq(
      [
        detail.json.levels.length,
        detail.json.levels[0].gradeLevelId,
        detail.json.branches[0].name.length > 0,
      ],
      [1, g[0]!.id, true]
    )
  })

  test("enrolment routes: list by branch scope, the student must be visible, grade override with a reason, drop needs a reason, strict bodies", async () => {
    const subj = await id(
      `INSERT INTO subject (name) VALUES ('Enrol Route Subject')`
    )
    const g = (await q(
      `SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`
    )) as { id: string }[]
    const cls = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, 'Enrol route class', 'class', 'active')`,
      [subj, b1]
    )
    await q(
      `INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2)`,
      [cls, g[0]!.id]
    )
    const a = await newUser()
    await acl.assignRole({
      userId: a,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const other = await newUser()
    await acl.assignRole({
      userId: other,
      roleName: "student_counselor",
      branchId: b2,
      actor: root,
    })
    const [ka, ko] = [await staffCookie(a), await staffCookie(other)]
    const stu = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('ENR-R1', 'Enrol Route', '2014-01-01')`
    )
    await q(
      `INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2020-01-01')`,
      [stu, g[1]!.id]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) VALUES ($1, $2, true, '2020-01-01')`,
      [stu, b1]
    )

    eq((await get("/admin/enrollments", "sms_session=bogus")).status, 401)
    eq(
      (await get(`/admin/enrollments?studentId=${stu}`, ka)).json.enrollments,
      []
    )
    eq((await get("/admin/enrollments", ka)).status, 400)
    eq((await get("/admin/enrollments?studentId=nope", ka)).status, 400)

    // the student is in branch 1 only: a counsellor of branch 2 may not enrol them anywhere, even where they may enrol
    const cls2 = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, 'Enrol route class 2', 'class', 'active')`,
      [subj, b2]
    )
    const unseen = await post(
      "/admin/enrollments",
      { studentId: stu, courseId: cls2 },
      ko
    )
    eq([unseen.status, unseen.json.error.code], [403, "forbidden"])

    const wrong = await post(
      "/admin/enrollments",
      { studentId: stu, courseId: cls },
      ka
    )
    eq([wrong.status, wrong.json.error.code], [422, "grade_not_allowed"])
    eq(
      (
        await post(
          "/admin/enrollments",
          { studentId: stu, courseId: cls, gradeOverride: { reason: "  " } },
          ka
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/enrollments",
          {
            studentId: stu,
            courseId: cls,
            gradeOverride: { reason: "ok", by: "x" },
          },
          ka
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/enrollments",
          { studentId: stu, courseId: cls, extra: 1 },
          ka
        )
      ).status,
      400
    )
    const ok = await post(
      "/admin/enrollments",
      {
        studentId: stu,
        courseId: cls,
        gradeOverride: { reason: "Gifted student" },
      },
      ka
    )
    eq(ok.status, 201)
    const audit = (await q(
      `SELECT actor_user_id, reason FROM audit_log WHERE action = 'enrollment.grade_override' AND entity_id = $1`,
      [stu]
    )) as { actor_user_id: string; reason: string }[]
    eq(
      [audit.length, audit[0]!.actor_user_id, audit[0]!.reason],
      [1, a, "Gifted student"]
    )

    const mine = await get(`/admin/enrollments?studentId=${stu}`, ka)
    eq(
      [
        mine.status,
        mine.json.enrollments.length,
        mine.json.enrollments[0].course.id,
        mine.json.enrollments[0].status,
      ],
      [200, 1, cls, "active"]
    )
    eq(
      (await get(`/admin/enrollments?studentId=${stu}`, ko)).json.enrollments,
      []
    )
    eq(
      (await get(`/admin/enrollments?courseId=${cls}`, ka)).json.enrollments
        .length,
      1
    )
    eq(
      (await get(`/admin/enrollments?courseId=${cls}`, ko)).json.enrollments,
      []
    )

    const enrolId = mine.json.enrollments[0].id as string
    eq((await post(`/admin/enrollments/${enrolId}/drop`, {}, ka)).status, 400)
    eq(
      (await post(`/admin/enrollments/${enrolId}/drop`, { reason: "   " }, ka))
        .status,
      400
    )
    eq(
      (
        await post(
          `/admin/enrollments/${enrolId}/drop`,
          { reason: "x", extra: 1 },
          ka
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          `/admin/enrollments/${enrolId}/drop`,
          { reason: "moved" },
          ko
        )
      ).status,
      403
    )
    const dropped = await post(
      `/admin/enrollments/${enrolId}/drop`,
      { reason: "moved" },
      ka
    )
    eq([dropped.status, dropped.json.enrollment.status], [200, "dropped"])
    eq(
      (await get(`/admin/enrollments?studentId=${stu}`, ka)).json.enrollments[0]
        .endReason,
      "dropped"
    )
  })
})

describe("attendance, lecturer portal and exams", () => {
  const subj = id(`INSERT INTO subject (name) VALUES ('Route Science')`)
  let k = 0
  async function enrolledStudent(courseId: string) {
    const userId = await newUser()
    const studentId = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2012-01-01')`,
      [userId, `AT${++k}`, `Pupil ${k}`]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [studentId, b1]
    )
    await q(
      `INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2027-01-01')`,
      [courseId, studentId]
    )
    return { userId, studentId }
  }

  test("the sessions list and its pickers: scoped by attendance.read, canMark by attendance.mark, strict queries", async () => {
    const mkRole = async (name: string, codes: string[]) => {
      await q(`INSERT INTO role (name, description) VALUES ($1, 'custom')`, [name])
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = ANY($2)`,
        [name, codes]
      )
    }
    await mkRole("att_read_only_api", ["attendance.read"])
    await mkRole("att_mark_only_api", ["attendance.mark"])
    const cookieFor = async (roleName: string, branch: string) => {
      const u = await newUser()
      await acl.assignRole({ userId: u, roleName, branchId: branch, actor: root })
      return staffCookie(u)
    }
    const mkCourse = async (branch: string, name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode) VALUES ($1,$2,$3,'class','scheduled',true,'physical')`,
        [await subj, branch, name]
      )
    const c1 = await mkCourse(b1, "List class main")
    const c2 = await mkCourse(b2, "List class other")
    const s1 = await attendance.createSession({ courseId: c1, sessionDate: "2041-05-04", startsAt: "09:00", endsAt: "10:00" })
    const s2 = await attendance.createSession({ courseId: c2, sessionDate: "2041-05-04", startsAt: "09:00", endsAt: "10:00" })
    await enrolledStudent(c1)
    const reader = await cookieFor("att_read_only_api", b1)
    const readerOther = await cookieFor("att_read_only_api", b2)
    const readMarker = await cookieFor("attendance_marker", b1)
    const markOnly = await cookieFor("att_mark_only_api", b1)

    const path = "/admin/attendance/sessions?tab=upcoming&from=2041-05-04&to=2041-05-04"
    const r = await get(path, reader)
    eq(r.status, 200)
    eq(r.json.sessions.map((s: { id: string }) => s.id), [s1.id])
    eq([r.json.sessions[0].courseName, r.json.sessions[0].expected, r.json.sessions[0].unmarked, r.json.sessions[0].canMark], ["List class main", 1, 1, false])
    eq(r.json.counts.upcoming, 1)
    eq((await get(path, readerOther)).json.sessions.map((s: { id: string }) => s.id), [s2.id])
    eq((await get(path, readMarker)).json.sessions[0].canMark, true)
    // A marker without attendance.read cannot list at all, and attendance.read alone cannot mark.
    eq((await get(path, markOnly)).status, 403)
    eq((await get("/admin/attendance/options", markOnly)).status, 403)
    eq((await get("/admin/attendance/options", reader)).json.canCreate, false)
    const opt = await get("/admin/attendance/options", readMarker)
    eq([opt.status, opt.json.canCreate, opt.json.courses.some((c: { id: string }) => c.id === c2)], [200, true, false])
    // A branch filter cannot widen the scope; the queries are strict.
    eq((await get(`${path}&branchId=${b2}`, reader)).json.sessions, [])
    for (const bad of ["tab=all", "foo=1", `q=${"x".repeat(101)}`, "limit=101", "limit=0", "offset=-1", "from=2041-02-30", "courseId=nope"])
      eq([bad, (await get(`/admin/attendance/sessions?${bad}`, reader)).status], [bad, 400])
    eq((await get("/admin/attendance/options?x=1", reader)).status, 400)
    // Not signed in.
    eq((await get(path)).status, 401)
  })

  test("markers work in their branch only; students and parents see the result; a marked session cannot be cancelled", async () => {
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode) VALUES ($1,$2,'Route Class','class','scheduled',true,'physical')`,
      [await subj, b1]
    )
    const pupil = await enrolledStudent(courseId)
    const m1 = await newUser()
    const m2 = await newUser()
    await acl.assignRole({
      userId: m1,
      roleName: "attendance_marker",
      branchId: b1,
      actor: root,
    })
    await acl.assignRole({
      userId: m2,
      roleName: "attendance_marker",
      branchId: b2,
      actor: root,
    })
    const [k1, k2] = [await staffCookie(m1), await staffCookie(m2)]

    const sess = {
      courseId,
      sessionDate: "2027-03-10",
      startsAt: "16:00",
      endsAt: "18:00",
    }
    const denied = await post("/admin/attendance/sessions", sess, k2)
    eq([denied.status, denied.json.error.code], [403, "forbidden"])
    const made = await post("/admin/attendance/sessions", sess, k1)
    eq(made.status, 201)
    const sid = made.json.session.id as string
    eq((await post("/admin/attendance/sessions", sess, k1)).status, 422)
    eq((await get(`/admin/attendance/sessions/${sid}/roster`, k2)).status, 403)
    eq(
      (
        await get(`/admin/attendance/sessions/${sid}/roster`, k1)
      ).json.students.map((s: { studentId: string }) => s.studentId),
      [pupil.studentId]
    )

    eq(
      (
        await post(
          `/admin/attendance/sessions/${sid}/mark`,
          { entries: [{ studentId: pupil.studentId, status: "bogus" }] },
          k1
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          `/admin/attendance/sessions/${sid}/mark`,
          { entries: [{ studentId: pupil.studentId, status: "present" }] },
          k2
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          `/admin/attendance/sessions/${sid}/mark`,
          { entries: [{ studentId: pupil.studentId, status: "present" }] },
          k1
        )
      ).status,
      200
    )
    eq(
      (
        await post(
          `/admin/attendance/sessions/${sid}/mark-remaining-absent`,
          {},
          k1
        )
      ).json.marked,
      0
    )
    const cancel = await post(
      `/admin/attendance/sessions/${sid}/cancel`,
      {},
      k1
    )
    eq([cancel.status, cancel.json.error.code], [422, "session_has_attendance"])

    const mine = await get(
      "/student/attendance",
      await plainCookie(pupil.userId)
    )
    eq(mine.status, 200)
    eq(JSON.stringify(mine.json).includes('"present":1'), true)
    eq(
      (await get(`/admin/students/${pupil.studentId}/attendance`, k1)).status,
      200
    )
    eq(
      (await get(`/admin/students/${pupil.studentId}/attendance`, k2)).status,
      403
    )

    const pu = await newUser({
      username: "parent-94771237777",
      phone: "94771237777",
    })
    const g = await id(
      `INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Mum','94771237777',$1,true)`,
      [pu]
    )
    await q(
      `INSERT INTO student_guardian (student_id, guardian_id, relationship, is_primary) VALUES ($1,$2,'mother',true)`,
      [pupil.studentId, g]
    )
    const stranger = await enrolledStudent(courseId)
    const pc = (
      await post("/auth/sign-in", { identifier: "0771237777", password: GOOD })
    ).cookie!
    eq(
      (await get(`/parent/children/${pupil.studentId}/attendance`, pc)).status,
      200
    )
    eq(
      (await get(`/parent/children/${stranger.studentId}/attendance`, pc))
        .status,
      403
    )

    // dates: an impossible day is a 400 on both portals; from is inclusive and to is exclusive
    for (const path of [
      "/student/attendance",
      `/parent/children/${pupil.studentId}/attendance`,
    ]) {
      const ck = path.startsWith("/student")
        ? await plainCookie(pupil.userId)
        : pc
      for (const bad of [
        "from=2027-02-30",
        "to=2027-13-01",
        "from=2027-00-10",
      ]) {
        const r = await get(`${path}?${bad}`, ck)
        eq(
          [r.status, r.json.error.code],
          [400, "invalid_request"],
          `${path}?${bad}`
        )
      }
      eq(
        (await get(`${path}?from=2027-03-10&to=2027-03-11`, ck)).json.sessions,
        1,
        "inclusive from"
      )
      eq(
        (await get(`${path}?from=2027-03-01&to=2027-03-10`, ck)).json.sessions,
        0,
        "exclusive to"
      )
    }

    // a guardian who is also staff with students.read in this branch still sees only their own children through the parent portal
    await acl.assignRole({
      userId: pu,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    await q(`UPDATE "user" SET email = 'dual-role@example.com' WHERE id = $1`, [
      pu,
    ]) // so the helper can sign them in
    const both = await staffCookie(pu) // staff need two-step sign-in; the same account is still the parent
    eq(
      (await get(`/admin/students/${stranger.studentId}/attendance`, both))
        .status,
      200,
      "as staff they may read this student"
    )
    eq(
      (await get(`/parent/children/${stranger.studentId}/attendance`, both))
        .status,
      403
    )
    eq(
      (await get(`/parent/children/${stranger.studentId}/content`, both))
        .status,
      403
    )
    eq(
      (await get(`/parent/children/${pupil.studentId}/content`, both)).status,
      200
    )
    eq(
      (await get(`/parent/children/${pupil.studentId}/attendance`, both))
        .status,
      200
    )
  })

  test("staff set a lecturer up from nothing to a signed-in portal", async () => {
    const rc = await staffCookie(root)
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Set Up')`)
    const at = `/admin/lecturers/${lec}`
    eq((await get(`${at}/login`, rc)).json.login, null)
    eq((await post(`${at}/portal`, { enabled: true }, rc)).status, 400)
    eq((await post(`${at}/login`, { username: "setupteacher" }, rc)).status, 201)
    const issued = await post(`${at}/temporary-password`, {}, rc)
    eq(issued.status, 201)
    eq((await post(`${at}/portal`, { enabled: true }, rc)).status, 200)
    const signed = await post("/auth/sign-in", { identifier: "setupteacher", password: issued.json.password })
    eq(signed.status, 200)
    eq(signed.json.portals.lecturer, true)
    eq(signed.json.portals.admin, false)

    const outsider = await plainCookie(await newUser())
    for (const path of ["login", "temporary-password", "portal"])
      eq((await post(`${at}/${path}`, path === "portal" ? { enabled: false } : {}, outsider)).status, 403)
  })

  test("a teacher uploads and lists their own material, and cannot sell anything", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"content_store": true, "lecturer_portal": true}'::jsonb`)
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Material Course','class','scheduled',true)`,
      [await subj, b1]
    )
    const [lu, ou] = [await newUser(), await newUser()]
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Makes Things', $1)`, [lu])
    const other = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Makes Others', $1)`, [ou])
    for (const l of [lec, other]) await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2), ($1,$3)`, [courseId, lec, other])
    const [c, oc] = [await plainCookie(lu), await plainCookie(ou)]
    const base = "/lecturer/content"

    // A file goes up through the teacher's own route and comes back to them only.
    const pdf = new TextEncoder().encode("%PDF-1.7 notes")
    const started = await post(`${base}/uploads`, { type: "application/pdf", size: pdf.length }, c)
    eq(started.status, 200)
    eq((await fetch(started.json.url, { method: "PUT", headers: started.json.headers, body: pdf })).status, 200)
    eq((await post(`${base}/uploads/complete`, { token: started.json.token }, oc)).status, 403)
    const done = await post(`${base}/uploads/complete`, { token: started.json.token }, c)
    eq(done.status, 201)
    const file = { kind: "file", title: "Notes", fileId: done.json.fileId }
    eq((await post(`${base}/items`, file, oc)).status, 400)
    const made = await post(`${base}/items`, file, c)
    eq(made.status, 201)
    const item = made.json.item.id as string
    eq((await post(`${base}/courses/${courseId}/content`, { contentId: item }, c)).status, 201)
    eq((await post(`${base}/items/${item}/status`, { status: "published" }, c)).status, 200)

    const list = await get(`${base}/items`, c)
    eq(list.status, 200)
    eq(list.json.uploadsOn, true)
    eq(list.json.courses.map((x: { name: string }) => x.name), ["Material Course"])
    eq([list.json.items[0].title, list.json.items[0].hasFile, list.json.items[0].status, list.json.items[0].courses], ["Notes", true, "published", [{ id: courseId, name: "Material Course", mine: true }]])
    eq((await get(`${base}/items`, oc)).json.items, [])
    const opened = await get(`${base}/items/${item}/file`, c)
    eq(opened.status, 200)
    eq(await (await fetch(opened.json.url)).text(), "%PDF-1.7 notes")
    eq((await get(`${base}/items/${item}/file`, oc)).status, 403)

    // Nothing with a price can be made here.
    for (const body of [
      { kind: "recording", title: "S", externalUrl: "https://youtu.be/x", accessType: "paid", price: "100", branchIds: [b1] },
      { kind: "recording", title: "S", externalUrl: "https://youtu.be/x", price: "100" },
      { kind: "physical_book", title: "S", accessType: "paid", price: "100", branchIds: [b1] },
    ])
      eq((await post(`${base}/items`, body, c)).status, 403)

    // An item the office put on sale under this teacher is theirs to see, not to change.
    const sold = await id(`INSERT INTO content_item (lecturer_id, kind, title, external_url, access_type, price, status) VALUES ($1,'recording','Sold','https://youtu.be/s','paid',500,'published')`, [lec])
    await q(`INSERT INTO content_branch (content_id, branch_id) VALUES ($1,$2)`, [sold, b1])
    const held = await id(`INSERT INTO content_item (lecturer_id, kind, title, external_url, access_type, price) VALUES ($1,'recording','Held','https://youtu.be/h','paid',500)`, [lec])
    await q(`INSERT INTO course_content (course_id, content_id) VALUES ($1,$2)`, [courseId, held])
    eq((await call("PATCH", `${base}/items/${sold}`, { body: { price: "1" }, cookie: c })).status, 403)
    eq((await call("PATCH", `${base}/items/${sold}`, { body: { title: "Mine now" }, cookie: c })).status, 403)
    eq((await post(`${base}/items/${sold}/status`, { status: "archived" }, c)).status, 403)
    eq((await post(`${base}/items/${sold}/branches`, { branchIds: [b1] }, c)).status, 403)
    eq((await post(`${base}/courses/${courseId}/content`, { contentId: sold }, c)).status, 403)
    eq((await call("DELETE", `${base}/courses/${courseId}/content/${held}`, { cookie: c })).status, 403)
    eq((await q(`SELECT title, price::text AS price, status FROM content_item WHERE id = $1`, [sold]))[0], { title: "Sold", price: "500.00", status: "published" })
    eq((await get(`${base}/items`, c)).json.items.length, 3)
    await q(`UPDATE organization SET enabled_modules = enabled_modules - 'content_store'`)
    eq((await get(`${base}/items`, c)).json.items.map((i: { title: string }) => i.title), ["Notes"])
    // Nor is a priced file of theirs handed out while the store is off; their course file still is.
    const priced = await id(`INSERT INTO content_item (lecturer_id, kind, title, file_id, access_type, price, status) VALUES ($1,'file','Priced',$2,'paid',500,'published')`, [lec, done.json.fileId])
    await q(`INSERT INTO content_branch (content_id, branch_id) VALUES ($1,$2)`, [priced, b1])
    eq((await get(`${base}/items/${priced}/file`, c)).status, 403)
    eq((await get(`${base}/items/${item}/file`, c)).status, 200)
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"content_store": true}'::jsonb`)
    eq((await get(`${base}/items/${priced}/file`, c)).status, 200)
    await q(`DELETE FROM content_branch WHERE content_id = $1`, [priced])
    await q(`DELETE FROM content_item WHERE id = $1`, [priced])
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"content_store": true, "lecturer_portal": true}'::jsonb`)

    // Without the portal, none of it answers.
    await acl.setLecturerPortal({ lecturerId: lec, enabled: false, actor: root })
    eq((await get(`${base}/items`, c)).status === 200, false)
    eq((await post(`${base}/uploads`, { type: "application/pdf", size: 5 }, c)).status === 200, false)
  })

  test("a teacher posts notices to their own classes and reads the ones meant for them", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"lecturer_portal": true, "parent_portal": true}'::jsonb`)
    const makeCourse = async (name: string, branchId: string) =>
      id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',true)`, [await subj, branchId, name])
    const [mine, theirs] = [await makeCourse("Notice Mine", b1), await makeCourse("Notice Theirs", b2)]
    const [lu, ou] = [await newUser(), await newUser()]
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Posts Notices', $1)`, [lu])
    const other = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Posts Others', $1)`, [ou])
    for (const l of [lec, other]) await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2), ($3,$4)`, [mine, lec, theirs, other])
    const [c, oc] = [await plainCookie(lu), await plainCookie(ou)]
    const pupil = await enrolledStudent(mine)
    await q(`UPDATE enrollment SET access_starts_on = '2026-01-01' WHERE student_id = $1`, [pupil.studentId])
    const pc = await plainCookie(pupil.userId)
    const base = "/lecturer/teaching/notices"
    const titles = (list: { title: string }[]) => list.map((n) => n.title).filter((t) => t.startsWith("N:")).sort()

    const empty = await get(base, c)
    eq([empty.status, empty.json.courses.map((x: { name: string }) => x.name), empty.json.posted], [200, ["Notice Mine"], []])
    eq((await get(base)).status, 401)
    eq((await get(base, pc)).status, 403)

    eq((await post(base, { courseId: theirs, title: "N: not mine", body: "x" }, c)).status, 404)
    eq((await post(base, { courseId: mine, title: "  ", body: "x" }, c)).status, 400)
    eq((await post(base, { courseId: mine, title: "N: old", body: "x", expiresAt: "2020-01-01T00:00:00Z" }, c)).status, 400)
    eq((await post(base, { courseId: mine, title: "N: extra", body: "x", branchId: b2 }, c)).status, 400)
    const made = await post(base, { courseId: mine, title: "N: bring books", body: "Bring them." }, c)
    eq(made.status, 201)
    const stored = (await q(`SELECT n.branch_id, n.author_id, t.target_type, t.target_id FROM notice n JOIN notice_target t ON t.notice_id = n.id WHERE n.id = $1`, [made.json.id]))
    eq(stored.map((r) => [r.branch_id, r.author_id, r.target_type, r.target_id]), [[b1, lu, "course", mine]])
    eq((await get("/student/notices", pc)).json.notices.filter((n: { title: string }) => n.title === "N: bring books").length, 1)

    // Office notices: to the lecturer role and to the course reach them, to another role, another course or once over do not.
    const office = async (title: string, type: string, targetId: string | null, expires: string | null = null) => {
      const n = await id(`INSERT INTO notice (author_id, title, body, published_at, expires_at) VALUES ($1,$2,'b', now() - interval '2 days', $3)`, [root, title, expires])
      await q(`INSERT INTO notice_target (notice_id, target_type, target_id) VALUES ($1,$2,$3)`, [n, type, targetId])
      return n
    }
    const roleId = async (name: string) => (await q(`SELECT id FROM role WHERE name = $1`, [name]))[0]!.id as string
    const forCourse = await office("N: for the course", "course", mine)
    await office("N: for teachers", "role", await roleId("lecturer"))
    await office("N: for another role", "role", (await q(`SELECT id FROM role WHERE name <> 'lecturer' LIMIT 1`))[0]!.id as string)
    await office("N: for another course", "course", theirs)
    await office("N: over", "course", mine, new Date(Date.now() - 60_000).toISOString())
    const view = (await get(base, c)).json
    eq([titles(view.posted), titles(view.received)], [["N: bring books"], ["N: for teachers", "N: for the course"]])
    eq(view.received.find((n: { title: string }) => n.title === "N: for the course").courses, ["Notice Mine"])
    eq(titles((await get(base, oc)).json.received), ["N: for another course", "N: for teachers"])

    // Only their own can be changed or removed.
    const at = `${base}/${made.json.id}`
    const words = { title: "N: bring two books", body: "Both." }
    eq((await call("PATCH", at, { body: words, cookie: oc })).status, 404)
    eq((await call("DELETE", at, { cookie: oc })).status, 404)
    eq((await call("PATCH", `${base}/${forCourse}`, { body: words, cookie: c })).status, 404)
    eq((await call("DELETE", `${base}/${forCourse}`, { cookie: c })).status, 404)
    eq((await call("PATCH", at, { body: words, cookie: c })).status, 200)
    eq(titles((await get(base, c)).json.posted), ["N: bring two books"])

    // Moved off the course, they can no longer see or touch what they posted there.
    await q(`DELETE FROM course_lecturer WHERE course_id = $1 AND lecturer_id = $2`, [mine, lec])
    eq((await get(base, c)).json.posted, [])
    eq((await call("DELETE", at, { cookie: c })).status, 404)
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [mine, lec])

    // Without the permission, reading stays and writing stops.
    const permission = `(SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'lecturer' AND p.code = 'notices.manage')`
    await q(`DELETE FROM role_permission WHERE (role_id, permission_id) IN ${permission}`)
    eq((await post(base, { courseId: mine, title: "N: no", body: "x" }, c)).status, 403)
    eq((await call("PATCH", at, { body: words, cookie: c })).status, 403)
    eq((await call("DELETE", at, { cookie: c })).status, 403)
    eq((await get(base, c)).status, 200)
    await q(`INSERT INTO role_permission (role_id, permission_id) ${permission.slice(1, -1)} ON CONFLICT DO NOTHING`)

    eq((await call("DELETE", at, { cookie: c })).status, 200)
    eq((await get(base, c)).json.posted, [])
    eq((await q(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [made.json.id])).map((r) => r.action), ["notice.create", "notice.update", "notice.remove"])
  })

  test("a teacher's statement shows where each amount came from", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true, "lecturer_portal": true}'::jsonb`)
    const courseId = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Earned Course','program','self_paced',false)`, [await subj, b1])
    const lu = await newUser()
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Earns Money', $1)`, [lu])
    await acl.setLecturerPortal({ lecturerId: lec, enabled: true, actor: root })
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,true,100)`, [courseId, lec])
    await q(`INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1,'percent',10,'2020-01-01')`, [lec])
    const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`, [b1, courseId])
    await q(`INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1,'5000','2020-01-01')`, [fee])
    const studentId = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('EARN-1','Paying Pupil','2014-05-01')`)
    await enrollment.enrollStudent({ studentId, courseId })
    const method = (await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id as string
    const bank = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1,'BOC','T','555')`, [b1])
    const slipFileId = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/earn.jpg','image/jpeg',10)`)
    const paying = createPaymentService(db, { signer: hmacSigner("s"), now, hooks: createCommissionService({ now }).hooks })
    const sent = await paying.submitPayment({ studentId, branchId: b1, paymentMethodId: method, bankAccountId: bank, slipFileId, amount: "5000", paidOn: "2026-12-01", referenceNo: "EARN-REF", submittedBy: root })
    await paying.verifyPayment({ paymentId: sent.id, verifiedBy: root })
    await q(`UPDATE commission_entry SET created_at = '2027-02-01T10:00:00Z' WHERE lecturer_id = $1`, [lec])
    const made = await payouts.createPayout({ lecturerId: lec, periodEnd: "2027-03-01", createdBy: root })
    if (made.status !== "created") throw new Error("expected a payout")
    const c = await plainCookie(lu)
    eq((await get(`/lecturer/payouts/${made.payout.id}/statement`, c)).status, 404, "a draft")
    await payouts.approvePayout({ payoutId: made.payout.id, approvedBy: root })
    const { entries } = (await get(`/lecturer/payouts/${made.payout.id}/statement`, c)).json
    eq(entries.length, 1)
    const { id: _id, itemDescription: _d, ...line } = entries[0]
    eq(line, { type: "accrual", courseName: "Earned Course", studentNo: "EARN-1", studentName: "Paying Pupil", paidOn: "2026-12-01", collected: "5000.00", commission: "500.00", yours: "4500.00" })
  })

  test("students and parents read their own record, and only theirs", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"parent_portal": true}'::jsonb`)
    const [su, pu] = [await newUser(), await newUser()]
    const pupil = await id(`INSERT INTO student (user_id, student_no, full_name, date_of_birth, gender, contact_phone) VALUES ($1,'PROF-1','Profile Pupil','2014-05-01','female','0770000001')`, [su])
    const sibling = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('PROF-2','Another Pupil','2012-05-01')`)
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [pupil, b1])
    const grade = await id(`INSERT INTO grade_level (name, stage, ordinal) VALUES ('Profile Grade','primary',901)`)
    await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2026-01-01')`, [pupil, grade])
    const g = await id(`INSERT INTO guardian (user_id, full_name, phone, address, portal_enabled) VALUES ($1,'Profile Parent','0770000002','1 Lake Road',true)`, [pu])
    const other = await id(`INSERT INTO guardian (full_name, phone, address, nic) VALUES ('Second Parent','0770000003','Elsewhere','999999999V')`)
    await q(`INSERT INTO student_guardian (student_id, guardian_id, relationship, is_primary) VALUES ($1,$2,'mother',true), ($1,$3,'father',false), ($4,$2,'mother',true)`, [pupil, g, other, sibling])
    const [sc, pc] = [await plainCookie(su), await plainCookie(pu)]

    const mine = await get("/student/profile", sc)
    eq([mine.status, mine.json.fullName, mine.json.studentNo, mine.json.phone, mine.json.gender], [200, "Profile Pupil", "PROF-1", "0770000001", "female"])
    eq(mine.json.branches.map((b: { isPrimary: boolean }) => b.isPrimary), [true])
    eq(mine.json.grades, [{ grade: "Profile Grade", from: "2026-01-01", to: null }])
    eq(mine.json.guardians, [
      { fullName: "Profile Parent", relationship: "mother", phone: "0770000002", isPrimary: true },
      { fullName: "Second Parent", relationship: "father", phone: "0770000003", isPrimary: false },
    ])
    eq(JSON.stringify(mine.json).includes("qr"), false, "no QR token")

    const parent = await get("/parent/profile", pc)
    eq([parent.status, parent.json.fullName, parent.json.address], [200, "Profile Parent", "1 Lake Road"])
    eq(parent.json.children.map((c: { studentNo: string }) => c.studentNo), ["PROF-2", "PROF-1"])
    eq(JSON.stringify(parent.json).includes("Second Parent"), false, "nothing about the other parent")

    eq((await get("/student/profile")).status, 401)
    eq((await get("/parent/profile")).status, 401)
    eq((await get("/student/profile", pc)).status, 403)
    eq((await get("/parent/profile", sc)).status, 403)
    // Later tests list every grade level.
    await q(`DELETE FROM student_level WHERE grade_level_id = $1`, [grade])
    await q(`DELETE FROM grade_level WHERE id = $1`, [grade])
  })

  test("the lecturer portal is told which switched pages it has", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"lecturer_portal": true, "online_exams": true, "commissions": false}'::jsonb`)
    const lu = await newUser()
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Sees Menu', $1)`, [lu])
    await acl.setLecturerPortal({ lecturerId: lec, enabled: true, actor: root })
    const c = await plainCookie(lu)
    eq((await get("/lecturer/teaching/features", c)).json, { onlineExams: true, commissions: false })
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"online_exams": false, "commissions": true}'::jsonb`)
    eq((await get("/lecturer/teaching/features", c)).json, { onlineExams: false, commissions: true })
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"online_exams": true}'::jsonb`)
    eq((await get("/lecturer/teaching/features")).status, 401)
    eq((await get("/lecturer/teaching/features", await plainCookie(await newUser()))).status, 403)
  })

  test("a teacher runs their own exams, and releasing stays with the office", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"online_exams": true, "lecturer_portal": true}'::jsonb`)
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Exam Course','class','scheduled',true)`,
      [await subj, b1]
    )
    const [lu, ou] = [await newUser(), await newUser()]
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Sets Exams', $1)`, [lu])
    const other = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Sets Others', $1)`, [ou])
    for (const l of [lec, other]) await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [courseId, lec])
    const [c, oc] = [await plainCookie(lu), await plainCookie(ou)]
    const pupil = await enrolledStudent(courseId)
    const base = "/lecturer"

    // A question with a picture, uploaded and read back only by its owner.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
    const started = await post(`${base}/questions/uploads`, { type: "image/png", size: png.length }, c)
    eq(started.status, 200)
    eq((await fetch(started.json.url, { method: "PUT", headers: started.json.headers, body: png })).status, 200)
    const done = await post(`${base}/questions/uploads/complete`, { token: started.json.token }, c)
    eq(done.status, 201)
    const made = await post(`${base}/questions`, { body: "Two and two?", options: [{ body: "4", isCorrect: true }, { body: "5", isCorrect: false }], imageFileId: done.json.fileId }, c)
    eq(made.status, 201)
    const qid = made.json.question.id as string
    eq((await get(`${base}/questions`, c)).json.total, 1)
    eq((await get(`${base}/questions`, oc)).json.total, 0)
    eq((await get(`${base}/questions/${qid}`, c)).json.question.options.length, 2)
    eq((await get(`${base}/questions/${qid}`, oc)).status, 404)
    eq((await get(`${base}/questions/${qid}/image`, c)).status, 200)
    eq((await get(`${base}/questions/${qid}/image`, oc)).status, 404)

    const paper = { title: "Term paper", mode: "paper", courseIds: [courseId], examDate: "2027-03-01", maxMarks: "50" }
    for (const resultsVisibility of ["after_release", "immediate"]) eq((await post(`${base}/exams`, { ...paper, resultsVisibility }, c)).status, 403)
    const exam = await post(`${base}/exams`, paper, c)
    eq(exam.status, 201)
    eq(exam.json.exam.resultsVisibility, "manual")
    const at = `${base}/exams/${exam.json.exam.id}`
    eq((await post(`${at}/publish`, {}, c)).status, 200)
    eq((await get(`${base}/exams`, c)).json.exams.map((e: { title: string }) => e.title), ["Term paper"])
    eq((await get(`${base}/exams`, c)).json.timeZone, (await q(`SELECT timezone FROM organization`))[0]!.timezone)
    eq((await get(`${base}/exams`, oc)).json.exams, [])
    for (const path of [at, `${at}/roster`, `${at}/students/${pupil.studentId}`]) eq((await get(path, oc)).status, 404)

    const entry = (marks: string) => ({ entries: [{ studentId: pupil.studentId, marks }] })
    eq((await post(`${at}/marks`, entry("30"), c)).status, 200)
    eq((await post(`${at}/marks`, entry("31"), c)).status, 200)
    const roster = await get(`${at}/roster`, c)
    eq([roster.json.rows[0].marks, roster.json.rows[0].state], ["31.00", "unreleased"])
    eq((await get(`${at}/students/${pupil.studentId}`, c)).status, 200)

    eq((await post(`${at}/close`, {}, c)).status, 200)
    // Even a lecturer role that was given the release permission cannot release from the portal.
    await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'lecturer' AND p.code = 'exams.release'`)
    eq((await post(`${at}/release`, {}, c)).status, 403)
    await q(`DELETE FROM role_permission USING role r, permission p WHERE role_permission.role_id = r.id AND role_permission.permission_id = p.id AND r.name = 'lecturer' AND p.code = 'exams.release'`)
    await q(`UPDATE exam_result SET released_at = now() WHERE exam_id = $1`, [exam.json.exam.id])
    const changed = await post(`${at}/marks`, { ...entry("40"), reason: "mistake" }, c)
    eq([changed.status, changed.json.error.code], [403, "forbidden"])
    eq((await post(`${at}/override`, { studentId: pupil.studentId, marks: "40", reason: "mistake" }, c)).status, 403)
    eq((await q(`SELECT marks::text AS marks FROM exam_result WHERE exam_id = $1`, [exam.json.exam.id]))[0], { marks: "31.00" })

    await acl.setLecturerPortal({ lecturerId: lec, enabled: false, actor: root })
    for (const path of [`${base}/exams`, `${base}/questions`, at]) eq((await get(path, c)).status === 200, false)
  })

  test("a lecturer reads their own courses and students, and nobody else's", async () => {
    const make = async (name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',true)`,
        [await subj, b1, name]
      )
    const [mine, theirs] = [await make("Taught by me"), await make("Taught by another")]
    const lu = await newUser()
    const lec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Reads Own', $1)`, [lu])
    await acl.setLecturerPortal({ lecturerId: lec, enabled: true, actor: root })
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [mine, lec])
    const cookie = await plainCookie(lu)
    const pupil = await enrolledStudent(mine)
    await enrolledStudent(theirs)

    const list = await get("/lecturer/teaching/courses", cookie)
    eq(list.status, 200)
    eq(list.json.courses.map((c: { name: string }) => c.name), ["Taught by me"])
    const roster = await get(`/lecturer/teaching/courses/${mine}/students`, cookie)
    eq(roster.status, 200)
    eq(roster.json.students.length, 1)
    eq(Object.keys(roster.json.students[0]).sort(), ["enrollmentId", "fullName", "intakeName", "startsOn", "studentNo"])
    eq((await get(`/lecturer/teaching/courses/${theirs}/students`, cookie)).status, 404)
    for (const path of ["dashboard", "timetable", "profile"]) eq((await get(`/lecturer/teaching/${path}`, cookie)).status, 200)

    const today = new Date().toISOString().slice(0, 10)
    // The shared fixture enrols from a later year; this register is taken today.
    await q(`UPDATE enrollment SET access_starts_on = '2026-01-01' WHERE course_id = $1`, [mine])
    const body = { courseId: mine, sessionDate: today, startsAt: "09:00", endsAt: "10:00" }
    eq((await post("/lecturer/teaching/classes", { ...body, courseId: theirs }, cookie)).status, 404)
    const made = await post("/lecturer/teaching/classes", body, cookie)
    eq(made.status, 201)
    const at = `/lecturer/teaching/classes/${made.json.id}`
    const register = await get(`${at}/register`, cookie)
    eq(register.status, 200)
    eq((await post(`${at}/mark`, { entries: [{ studentId: register.json.students[0].studentId, status: "present" }] }, cookie)).status, 200)
    eq((await post(`${at}/cancel`, {}, cookie)).status === 200, false)
    eq((await get(`/lecturer/teaching/classes?month=${today.slice(0, 7)}`, cookie)).json.classes.length, 1)

    const sc = await plainCookie(pupil.userId)
    for (const path of ["dashboard", "courses", `courses/${mine}/students`, "timetable", "profile"]) {
      eq((await get(`/lecturer/teaching/${path}`, sc)).status, 403)
      eq((await get(`/lecturer/teaching/${path}`)).status, 401)
    }

    await acl.setLecturerPortal({ lecturerId: lec, enabled: false, actor: root })
    eq((await get("/lecturer/teaching/courses", cookie)).status === 200, false)
  })

  test("a lecturer builds and runs an exam on their own course; other lecturers are kept out; root can fix a question", async () => {
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Exam Class','class','scheduled',false)`,
      [await subj, b1]
    )
    const otherCourse = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Not Mine','class','scheduled',false)`,
      [await subj, b1]
    )
    const lu1 = await newUser()
    const lu2 = await newUser()
    const lec1 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Lec One', $1)`,
      [lu1]
    )
    const lec2 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Lec Two', $1)`,
      [lu2]
    )
    for (const l of [lec1, lec2])
      await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    await q(
      `INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`,
      [courseId, lec1]
    )
    const [c1, c2] = [await plainCookie(lu1), await plainCookie(lu2)]
    const pupil = await enrolledStudent(courseId)
    const pupil2 = await enrolledStudent(courseId)

    eq((await get("/admin/payments", c1)).status, 403)
    const opt = [
      { body: "Right", isCorrect: true },
      { body: "Wrong", isCorrect: false },
    ]
    const q1 = (
      await post(
        "/lecturer/questions",
        { body: "Two plus two?", options: opt, defaultMarks: 2 },
        c1
      )
    ).json.question.id as string
    const q2 = (
      await post(
        "/lecturer/questions",
        { body: "Capital of Sri Lanka?", options: opt, defaultMarks: 2 },
        c1
      )
    ).json.question.id as string
    eq(
      (
        await post(
          "/lecturer/questions",
          { body: "x", options: [{ body: "a", isCorrect: true }] },
          c1
        )
      ).status,
      400
    )
    // Revoking the lecturer role closes question creation even while the portal flag stays on (as it does for updates); restoring it reopens it.
    await acl.revokeRole({ userId: lu2, roleName: "lecturer", actor: root })
    eq(
      (
        await post(
          "/lecturer/questions",
          { body: "Revoked", options: opt, defaultMarks: 1 },
          c2
        )
      ).status,
      403,
      "no role, no new questions"
    )
    await acl.assignRole({ userId: lu2, roleName: "lecturer", actor: root })
    eq(
      (
        await post(
          "/lecturer/questions",
          { body: "Restored", options: opt, defaultMarks: 1 },
          c2
        )
      ).status,
      201,
      "role back"
    )

    const window = {
      opensAt: "2027-03-10T08:00:00Z",
      closesAt: "2027-03-10T12:00:00Z",
      maxAttempts: 1,
    }
    const notMine = await post(
      "/lecturer/exams",
      { title: "Bad", mode: "online_mcq", courseIds: [otherCourse], ...window },
      c1
    )
    eq([notMine.status, notMine.json.error.code], [403, "forbidden"])
    const made = await post(
      "/lecturer/exams",
      {
        title: "Route Quiz",
        mode: "online_mcq",
        courseIds: [courseId],
        ...window,
      },
      c1
    )
    eq(made.status, 201)
    const examId = made.json.exam.id as string

    eq(
      (
        await call("PUT", `/lecturer/questions/${q1}`, {
          body: { body: "Hacked", options: opt },
          cookie: c2,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PUT", `/lecturer/exams/${examId}/questions`, {
          body: { questions: [{ questionId: q1 }] },
          cookie: c2,
        })
      ).status,
      403
    )
    eq((await post(`/lecturer/exams/${examId}/publish`, {}, c2)).status, 403)
    eq(
      (
        await call("PUT", `/lecturer/exams/${examId}/questions`, {
          body: { questions: [{ questionId: q1 }, { questionId: q2 }] },
          cookie: c1,
        })
      ).status,
      200
    )
    eq((await post(`/lecturer/exams/${examId}/publish`, {}, c1)).status, 200)

    const sc = await plainCookie(pupil.userId)
    eq(
      (await post("/lecturer/questions", { body: "x", options: opt }, sc))
        .status,
      403
    )
    eq(
      (
        await post(
          "/admin/exams/exams",
          { title: "x", mode: "paper", courseIds: [courseId] },
          sc
        )
      ).status,
      403
    )
    const started = await post(`/student/exams/${examId}/attempts`, {}, sc)
    eq(started.status, 201)
    const paper = started.json.paper
    eq(JSON.stringify(paper).includes("isCorrect"), false)
    const attemptId = paper.attemptId as string
    const answers = paper.questions.map((x: { examQuestionId: string }) => ({
      examQuestionId: x.examQuestionId,
      selectedOptionKey: "A",
    }))
    eq(
      (
        await call("PUT", `/student/attempts/${attemptId}/answers`, {
          body: { answers },
          cookie: sc,
        })
      ).status,
      200
    )
    eq(
      (
        await get(
          `/student/attempts/${attemptId}`,
          await plainCookie(pupil2.userId)
        )
      ).status >= 400,
      true
    )
    eq(
      (
        await post(
          `/student/attempts/${attemptId}/submit`,
          {},
          await plainCookie(pupil2.userId)
        )
      ).status >= 400,
      true
    )
    const submitted = await post(
      `/student/attempts/${attemptId}/submit`,
      {},
      sc
    )
    // the default exam shows results only after release: the attempt answers carry the status but no score
    eq(
      [submitted.status, submitted.json.status, submitted.json.score],
      [200, "graded", null]
    )
    const readBack = await get(`/student/attempts/${attemptId}`, sc)
    eq(
      [readBack.status, readBack.json.score, readBack.json.scoreHidden],
      [200, null, true]
    )
    eq((await get(`/student/exams/${examId}/result`, sc)).json.visible, false)
    eq(
      (await post(`/student/exams/${examId}/attempts`, {}, sc)).status >= 400,
      true
    )

    eq((await get(`/lecturer/exams/${examId}/results`, c2)).status, 403)
    const res = await get(`/lecturer/exams/${examId}/results`, c1)
    eq(res.status, 200)
    eq(JSON.stringify(res.json).includes(pupil.studentId), true)
    const rel = await post(`/lecturer/exams/${examId}/release`, {}, c1)
    eq([rel.status, rel.json.error.code], [403, "forbidden"])

    const rootCookie = await staffCookie(root)
    const fixed = await call("PUT", `/admin/exams/questions/${q1}`, {
      body: { body: "Two plus two equals?", options: opt },
      cookie: rootCookie,
    })
    eq(fixed.status, 200)
    const counselor = await newUser()
    await acl.assignRole({
      userId: counselor,
      roleName: "student_counselor",
      actor: root,
    })
    const refused = await call("PUT", `/admin/exams/questions/${q1}`, {
      body: { body: "Nope", options: opt },
      cookie: await staffCookie(counselor),
    })
    eq(refused.status, 403)
  })

  test("with the online_exams module off every exam route is refused, for every portal that mounts it", async () => {
    const ON = `'{"parent_portal": true, "content_store": true, "online_exams": true, "lecturer_portal": true, "commissions": true}'::jsonb`
    const OFF = `'{"parent_portal": true, "content_store": true, "lecturer_portal": true}'::jsonb`
    await q(`UPDATE organization SET enabled_modules = ${ON}`)
    // real session users and real resources, built while the module is on, so a refusal can only come from the module
    const subj = await id(`INSERT INTO subject (name) VALUES ('Off Subject')`)
    const course = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Off Class','class','scheduled',false)`,
      [subj, b1]
    )
    const lu = await newUser()
    const lec = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Off Lec', $1)`,
      [lu]
    )
    await acl.setLecturerPortal({ lecturerId: lec, enabled: true, actor: root })
    await q(
      `INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`,
      [course, lec]
    )
    const lecCookie = await plainCookie(lu)
    const rootCookie = await staffCookie(root)
    const su = await newUser()
    const stu = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2012-01-01')`,
      [su, `OFF${++n}`, `Off Pupil ${n}`]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [stu, b1]
    )
    await q(
      `INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2020-01-01')`,
      [course, stu]
    )
    const stuCookie = await plainCookie(su)
    const opts = [
      { body: "a", isCorrect: true },
      { body: "b", isCorrect: false },
    ]
    const qn = await post(
      "/lecturer/questions",
      { body: "Off question", options: opts },
      lecCookie
    )
    eq(qn.status, 201, "question")
    const questionId = qn.json.question?.id ?? qn.json.id
    const mk = await post(
      "/lecturer/exams",
      {
        title: "Off exam",
        mode: "online_mcq",
        courseIds: [course],
        opensAt: "2020-01-01T00:00:00Z",
        closesAt: "2099-01-01T00:00:00Z",
        maxAttempts: 2,
      },
      lecCookie
    )
    eq(mk.status, 201, "exam")
    const examId = mk.json.exam.id as string
    eq(
      (
        await call("PUT", `/lecturer/exams/${examId}/questions`, {
          body: { questions: [{ questionId }] },
          cookie: lecCookie,
        })
      ).status,
      200
    )
    eq(
      (await post(`/lecturer/exams/${examId}/publish`, {}, lecCookie)).status,
      200
    )
    const started = await post(
      `/student/exams/${examId}/attempts`,
      {},
      stuCookie
    )
    eq(started.status, 201, "attempt")
    const attemptId = started.json.paper.attemptId as string
    const examQuestionId = started.json.paper.questions[0]
      .examQuestionId as string
    const paperEx = await post(
      "/lecturer/exams",
      {
        title: "Off paper",
        mode: "paper",
        courseIds: [course],
        examDate: "2027-03-20",
        maxMarks: 100,
      },
      lecCookie
    )
    eq(paperEx.status, 201, "paper exam")

    const routes: [string, string, string, unknown, string][] = []
    for (const [prefix, cookie] of [
      ["/lecturer", lecCookie],
      ["/admin/exams", rootCookie],
    ] as const) {
      routes.push(
        [
          "POST",
          `${prefix}/questions`,
          prefix,
          { body: "x", options: opts },
          cookie,
        ],
        [
          "PUT",
          `${prefix}/questions/${questionId}`,
          prefix,
          { body: "x", options: opts },
          cookie,
        ],
        [
          "POST",
          `${prefix}/exams`,
          prefix,
          {
            title: "t",
            mode: "paper",
            courseIds: [course],
            examDate: "2027-03-20",
            maxMarks: 100,
          },
          cookie,
        ],
        [
          "PUT",
          `${prefix}/exams/${examId}/questions`,
          prefix,
          { questions: [{ questionId }] },
          cookie,
        ],
        ["POST", `${prefix}/exams/${examId}/publish`, prefix, {}, cookie],
        ["POST", `${prefix}/exams/${examId}/close`, prefix, {}, cookie],
        [
          "POST",
          `${prefix}/exams/${paperEx.json.exam.id}/marks`,
          prefix,
          { entries: [{ studentId: stu, marks: 1 }] },
          cookie,
        ],
        ["POST", `${prefix}/exams/${examId}/release`, prefix, {}, cookie],
        ["GET", `${prefix}/exams/${examId}/results`, prefix, undefined, cookie]
      )
    }
    routes.push(
      ["POST", `/student/exams/${examId}/attempts`, "/student", {}, stuCookie],
      [
        "GET",
        `/student/attempts/${attemptId}`,
        "/student",
        undefined,
        stuCookie,
      ],
      [
        "PUT",
        `/student/attempts/${attemptId}/answers`,
        "/student",
        { answers: [{ examQuestionId, selectedOptionKey: "A" }] },
        stuCookie,
      ],
      [
        "POST",
        `/student/attempts/${attemptId}/submit`,
        "/student",
        {},
        stuCookie,
      ],
      [
        "GET",
        `/student/exams/${examId}/result`,
        "/student",
        undefined,
        stuCookie,
      ]
    )
    eq(
      routes.length,
      23,
      "every exam route is in the list: 9 on each of two mounts and 5 for students"
    )

    await q(`UPDATE organization SET enabled_modules = ${OFF}`)
    try {
      for (const [method, path, , body, cookie] of routes) {
        const r = await call(method, path, { body, cookie })
        eq(
          [method, path, r.status, r.json?.error?.code],
          [method, path, 403, "module_disabled"]
        )
      }
    } finally {
      await q(`UPDATE organization SET enabled_modules = ${ON}`)
    }
    // the same sessions and resources work again once the module is back, so the refusals above were the module's alone
    eq((await get(`/student/attempts/${attemptId}`, stuCookie)).status, 200)
    eq((await get(`/lecturer/exams/${examId}/results`, lecCookie)).status, 200)
  })
})

describe("fee exceptions, promotion and payouts", () => {
  const MODULES = `'{"parent_portal": true, "content_store": true, "online_exams": true, "lecturer_portal": true, "fee_exceptions": true, "commissions": true}'::jsonb`
  async function withRole(
    name: string,
    codes: string[],
    branchId: string | null
  ) {
    await q(
      `INSERT INTO role (name, description) VALUES ($1, 'custom') ON CONFLICT DO NOTHING`,
      [name]
    )
    for (const code of codes)
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = $2 ON CONFLICT DO NOTHING`,
        [name, code]
      )
    const u = await newUser()
    await acl.assignRole({ userId: u, roleName: name, branchId, actor: root })
    return staffCookie(u)
  }

  test("fee exceptions follow the course's branch; promotion and payouts need an all-branches role", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const subj = await id(`INSERT INTO subject (name) VALUES ('Money Subject')`)
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Money Course','program','self_paced',false)`,
      [subj, b1]
    )
    const fee = await id(
      `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`,
      [b1, courseId]
    )
    await q(
      `INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1,'9000','2020-01-01')`,
      [fee]
    )
    const rootCookie = await staffCookie(root)
    const sid = (
      await post(
        "/admin/students",
        { branchId: b1, fullName: "Money Student", dateOfBirth: "1999-01-01" },
        rootCookie
      )
    ).json.student.id as string
    await post("/admin/enrollments", { studentId: sid, courseId }, rootCookie)
    const enrolId = String(
      (await q(`SELECT id FROM enrollment WHERE student_id = $1`, [sid]))[0]!.id
    )

    const here = await withRole("fee_here", ["fees.override"], b1)
    const there = await withRole("fee_there", ["fees.override"], b2)
    const body = {
      enrollmentId: enrolId,
      kind: "discount",
      discountType: "percent",
      discountValue: "10",
      effectiveFrom: "2027-03-01",
      reason: "Sibling discount",
    }
    const denied = await post("/admin/fee-exceptions", body, there)
    eq([denied.status, denied.json.error.code], [403, "forbidden"])
    eq(
      (await post("/admin/fee-exceptions", { ...body, reason: "x" }, here))
        .status,
      400
    )
    const made = await post("/admin/fee-exceptions", body, here)
    eq(made.status, 201)
    const exId = made.json.exception.id as string
    eq((await post(`/admin/fee-exceptions/${exId}/end`, {}, there)).status, 403)
    eq(
      (
        await post(
          `/admin/fee-exceptions/${exId}/end`,
          { effectiveTo: "2027-04-31" },
          here
        )
      ).status,
      400
    )
    // K: with the module off an authorized operator cannot end it either
    await q(
      `UPDATE organization SET enabled_modules = enabled_modules || '{"fee_exceptions": false}'::jsonb`
    )
    try {
      const off = await post(
        `/admin/fee-exceptions/${exId}/end`,
        { effectiveTo: "2027-04-01" },
        here
      )
      eq([off.status, off.json.error.code], [403, "module_disabled"])
    } finally {
      await q(
        `UPDATE organization SET enabled_modules = enabled_modules || '{"fee_exceptions": true}'::jsonb`
      )
    }
    eq(
      (
        await post(
          `/admin/fee-exceptions/${exId}/end`,
          { effectiveTo: "2027-04-01" },
          here
        )
      ).status,
      200
    )
    eq(
      (
        await post(
          "/admin/fee-exceptions/00000000-0000-0000-0000-000000000000/end",
          {},
          here
        )
      ).status,
      404
    )

    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true}'::jsonb`
    )
    const off = await post("/admin/fee-exceptions", body, here)
    eq([off.status, off.json.error.code], [403, "module_disabled"])
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)

    const promoBranch = await withRole(
      "promo_branch",
      ["promotion.run", "payouts.manage"],
      b1
    )
    eq((await post("/admin/promotion/runs", {}, promoBranch)).status, 403)
    eq((await get("/admin/payouts", promoBranch)).status, 403)
    const promoAll = await withRole(
      "promo_all",
      ["promotion.run", "payouts.manage"],
      null
    )
    eq(
      (
        await post(
          "/admin/promotion/runs",
          { effectiveDate: "2027-04-31" },
          promoAll
        )
      ).status,
      400
    )
    const draft = await post("/admin/promotion/runs", {}, promoAll)
    eq(draft.status, 201)
    const runId = draft.json.runId as string
    const view = await get(`/admin/promotion/runs/${runId}`, promoAll)
    eq([view.status, view.json.run.status], [200, "draft"])
    eq((await get(`/admin/promotion/runs/${runId}`, promoBranch)).status, 403)
    eq(
      (
        await call("PUT", `/admin/promotion/runs/${runId}/effective-date`, {
          body: { effectiveDate: "2027-05-01" },
          cookie: promoAll,
        })
      ).status,
      200
    )
    eq(
      (
        await call("PUT", `/admin/promotion/runs/${runId}/effective-date`, {
          body: { effectiveDate: "soon" },
          cookie: promoAll,
        })
      ).status,
      400
    )
    // Confirm names the revision that was reviewed: without one it is refused, and one that is not the draft's is a conflict that applies nothing.
    const unnamed = await post(`/admin/promotion/runs/${runId}/confirm`, {}, promoAll)
    eq(unnamed.status, 400)
    const old = await post(`/admin/promotion/runs/${runId}/confirm`, { expectedRevision: 0 }, promoAll)
    eq([old.status, old.json.error.code], [409, "promotion_changed"])
    // The revision sent is the one judged: naming the draft's current one gets past the check, to the next rule.
    const item = (await call("GET", `/admin/promotion/runs/${runId}/review`, { cookie: promoAll })).json.items[0]
    eq((await call("PUT", `/admin/promotion/runs/${runId}/items/${item.id}`, { body: { decision: "needs_review" }, cookie: promoAll })).status, 200)
    const at = Number((await q(`SELECT revision FROM promotion_run WHERE id = $1`, [runId]))[0]!.revision)
    const current = await post(`/admin/promotion/runs/${runId}/confirm`, { expectedRevision: at }, promoAll)
    eq(current.json.error.code, "promotion_unresolved")
    const listed = await call("GET", `/admin/promotion/runs`, { cookie: promoAll })
    eq(listed.json.runs.find((r: { id: string }) => r.id === runId).revision, at)
    eq((await call("GET", `/admin/promotion/runs/${runId}/review`, { cookie: promoAll })).json.run.revision, at)
    eq(
      (await post(`/admin/promotion/runs/${runId}/discard`, {}, promoAll))
        .status,
      200
    )
    const again = await post(
      `/admin/promotion/runs/${runId}/confirm`,
      { expectedRevision: 0 },
      promoAll
    )
    eq([again.status, again.json.error.code], [422, "promotion_not_draft"])
    const clear = await post(
      `/admin/enrollments/${enrolId}/clear-billing-grade`,
      { reason: "wrong grade" },
      there
    )
    eq(clear.status, 403)
  })

  test("fee exception reads: scoped to the caller's branches, filterable, and open with the module off", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const subj = await id(`INSERT INTO subject (name) VALUES ('Read Subject')`)
    const mk = async (branchId: string, name: string) => {
      const courseId = await id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced',false)`,
        [subj, branchId, name]
      )
      const fee = await id(
        `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`,
        [branchId, courseId]
      )
      const sid = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1,$2,'2012-01-01','active')`,
        [`RD-${name}`, `Reader ${name}`]
      )
      const enrol = await id(
        `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1,$2,$3,'active')`,
        [courseId, sid, fee]
      )
      return id(
        `INSERT INTO fee_exception (enrollment_id, course_id, kind, discount_type, discount_value, effective_from, reason, created_by) VALUES ($1,$2,'discount','percent','10','2027-03-01','Read test',$3)`,
        [enrol, courseId, root]
      )
    }
    // Other tests in this block leave exceptions behind, so compare with what the database holds.
    const count = async (branchId?: string) =>
      Number(
        (
          await q(
            `SELECT count(*)::int AS n FROM fee_exception x JOIN course c ON c.id = x.course_id WHERE $1::uuid IS NULL OR c.branch_id = $1::uuid`,
            [branchId ?? null]
          )
        )[0]!.n
      )
    const x1 = await mk(b1, "One")
    const x2 = await mk(b2, "Two")
    const inB1 = await count(b1)
    const inAll = await count()
    const here = await withRole("fee_read_here", ["fees.override"], b1)
    const all = await withRole("fee_read_all", ["fees.override"], null)
    const none = await withRole("fee_read_none", ["students.read"], b1)

    // Without the permission: refused, for the list and the cards alike.
    eq((await get("/admin/fee-exceptions", none)).status, 403)
    eq((await get("/admin/fee-exceptions/summary", none)).status, 403)
    eq((await get("/admin/fee-exceptions")).status, 401)

    // A branch role sees only its own branch's exceptions, in the list and the cards.
    const mine = await get("/admin/fee-exceptions", here)
    eq(mine.status, 200)
    eq(mine.json.total, inB1)
    const mineIds = mine.json.exceptions.map((e: { id: string }) => e.id)
    eq(mineIds.includes(x1), true)
    eq(mineIds.includes(x2), false)
    eq((await get("/admin/fee-exceptions/summary", here)).json.total, inB1)
    // Asking for a class outside the scope matches nothing instead of leaking it.
    const otherCourse = String(
      (await q(`SELECT course_id FROM fee_exception WHERE id = $1`, [x2]))[0]!
        .course_id
    )
    eq(
      (await get(`/admin/fee-exceptions?courseId=${otherCourse}`, here)).json
        .total,
      0
    )

    // An all-branches role sees both; "summary" is the cards, not an id.
    const everyone = await get("/admin/fee-exceptions", all)
    eq(everyone.json.total, inAll)
    eq(inAll > inB1, true)
    const cards = await get("/admin/fee-exceptions/summary", all)
    eq(
      [cards.status, cards.json.total, cards.json.active, cards.json.enabled],
      [200, inAll, inAll, true]
    )

    // Filters reach the service, and a malformed one is a 400, not a 500.
    eq((await get("/admin/fee-exceptions?kind=alternate_option", all)).json.total, 0)
    eq((await get("/admin/fee-exceptions?status=scheduled", all)).json.total, 0)
    eq((await get("/admin/fee-exceptions?kind=discount", all)).json.total, inAll)
    eq((await get("/admin/fee-exceptions?q=Reader%20One", all)).json.total, 1)
    eq((await get("/admin/fee-exceptions?limit=1", all)).json.exceptions.length, 1)
    eq((await get("/admin/fee-exceptions?status=nope", all)).status, 400)
    eq((await get("/admin/fee-exceptions?courseId=not-a-uuid", all)).status, 400)

    // Reads stay open with the module off (D22); the cards say it is off.
    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true}'::jsonb`
    )
    eq((await get("/admin/fee-exceptions", all)).json.total, inAll)
    eq((await get("/admin/fee-exceptions/summary", all)).json.enabled, false)
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
  })

  test("the add form's picker needs only fees.override: students and enrolments of the caller's branches, active ones, nothing else", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const subj = await id(`INSERT INTO subject (name) VALUES ('Picker Subject')`)
    const mk = async (branchId: string, no: string, name: string, status = "active") => {
      const courseId = await id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'program','self_paced',false)`,
        [subj, branchId, `Picker ${no}`]
      )
      const fee = await id(
        `INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Pkg',true,'one_time_package')`,
        [branchId, courseId]
      )
      const sid = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1,$2,'2012-01-01','active')`,
        [no, name]
      )
      const enrol = await id(
        `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1,$2,$3,$4)`,
        [courseId, sid, fee, status]
      )
      return { sid, enrol }
    }
    const here = await mk(b1, "PK-HERE", "Pickerson Here")
    const there = await mk(b2, "PK-THERE", "Pickerson There")
    const gone = await mk(b1, "PK-GONE", "Pickerson Gone", "dropped")
    const feeOnly = await withRole("picker_fee_only", ["fees.override"], b1)
    const feeAll = await withRole("picker_fee_all", ["fees.override"], null)
    const readOnly = await withRole("picker_read_only", ["students.read"], b1)

    // Without fees.override (even with students.read): refused. Not signed in: 401.
    eq((await get("/admin/fee-exceptions/students?q=Pickerson", readOnly)).status, 403)
    eq((await get(`/admin/fee-exceptions/enrollments?studentId=${here.sid}`, readOnly)).status, 403)
    eq((await get("/admin/fee-exceptions/students?q=Pickerson")).status, 401)
    eq((await get(`/admin/fee-exceptions/enrollments?studentId=${here.sid}`)).status, 401)

    // fees.override alone is enough, and only this branch's active enrolments are found.
    const mine = await get("/admin/fee-exceptions/students?q=Pickerson", feeOnly)
    eq(mine.status, 200)
    eq(mine.json.students.map((s: { id: string }) => s.id), [here.sid])
    const theirs = await get(`/admin/fee-exceptions/enrollments?studentId=${here.sid}`, feeOnly)
    eq([theirs.status, theirs.json.enrollments.map((e: { id: string }) => e.id)], [200, [here.enrol]])
    eq((await get(`/admin/fee-exceptions/enrollments?studentId=${there.sid}`, feeOnly)).json.enrollments, [])
    eq((await get(`/admin/fee-exceptions/enrollments?studentId=${gone.sid}`, feeOnly)).json.enrollments, [])

    // An all-branches role finds both.
    const both = await get("/admin/fee-exceptions/students?q=Pickerson", feeAll)
    eq(both.json.students.map((s: { id: string }) => s.id).sort(), [here.sid, there.sid].sort())
    eq((await get("/admin/fee-exceptions/students?q=Pickerson&limit=1", feeAll)).json.students.length, 1)

    // A short search finds nothing; malformed requests are 400, not 500.
    eq((await get("/admin/fee-exceptions/students?q=P", feeAll)).json.students, [])
    eq((await get("/admin/fee-exceptions/students?q=Pickerson&limit=0", feeAll)).status, 400)
    eq((await get("/admin/fee-exceptions/students?q=Pickerson&limit=21", feeAll)).status, 400)
    eq((await get(`/admin/fee-exceptions/students?q=${"x".repeat(101)}`, feeAll)).status, 400)
    eq((await get("/admin/fee-exceptions/students?q=Pickerson&x=1", feeAll)).status, 400)
    eq((await get("/admin/fee-exceptions/enrollments?studentId=nope", feeAll)).status, 400)
    eq((await get("/admin/fee-exceptions/enrollments", feeAll)).status, 400)

    // Reading works with the module off, as the directory does.
    await q(`UPDATE organization SET enabled_modules = '{"parent_portal": true}'::jsonb`)
    eq((await get("/admin/fee-exceptions/students?q=Pickerson", feeAll)).status, 200)
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
  })

  test("payout reads over HTTP: the register's page, total and counts, strict queries, all-branches only, and the module gate", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Reads Http')`)
    const mine = await id(
      `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable) VALUES ($1,'2026-01-01','2026-02-01','0','0','0')`,
      [lec]
    )
    const all = await withRole("pay_reads_all", ["payouts.manage"], null)
    const reg = await get(`/admin/payouts?lecturerId=${lec}&q=reads&limit=5&offset=0`, all)
    eq(reg.status, 200)
    eq(reg.json.payouts.map((p: { id: string; lecturerName: string }) => [p.id, p.lecturerName]), [[mine, "Reads Http"]])
    eq([reg.json.total, reg.json.counts], [1, { draft: 1, approved: 0, paid: 0 }])
    eq((await get(`/admin/payouts?lecturerId=${lec}&status=paid`, all)).json.total, 0)
    eq((await get(`/admin/payouts?lecturerId=${lec}&q=nomatchhere`, all)).json.total, 0)
    for (const bad of ["limit=0", "limit=101", "offset=-1", "q=" + "x".repeat(101), "from=2026-02-30", "status=void", "lecturerId=nope", "extra=1"]) {
      eq([bad, (await get(`/admin/payouts?${bad}`, all)).status], [bad, 400])
    }
    const detail = await get(`/admin/payouts/${mine}`, all)
    eq([detail.status, detail.json.payout.lecturerName, detail.json.entries, detail.json.approvedByName], [200, "Reads Http", [], null])
    eq((await get("/admin/payouts/00000000-0000-4000-8000-000000000000", all)).status, 404)
    const bal = await get("/admin/payouts/balances", all)
    eq([bal.status, Array.isArray(bal.json.balances)], [200, true])
    eq((await get("/admin/payouts/balances?x=1", all)).status, 400)
    const branchOnly = await withRole("pay_reads_branch", ["payouts.manage"], b1)
    for (const path of ["/admin/payouts", "/admin/payouts/balances", `/admin/payouts/${mine}`]) {
      eq([path, (await get(path, branchOnly)).status], [path, 403])
    }
    eq((await get("/admin/payouts")).status, 401)
    eq((await get("/admin/payouts/balances")).status, 401)
    await q(`UPDATE organization SET enabled_modules = '{"commissions": false}'::jsonb`)
    for (const path of ["/admin/payouts", "/admin/payouts/balances", `/admin/payouts/${mine}`]) {
      const off = await get(path, all)
      eq([path, off.status, off.json.error.code], [path, 403, "module_disabled"])
    }
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    // The next test counts drafts; leave nothing behind.
    await q(`DELETE FROM teacher_payout WHERE id = $1`, [mine])
    await q(`DELETE FROM lecturer WHERE id = $1`, [lec])
  })

  test("invoice reads and corrections over HTTP: register, detail, branch scope, strict bodies, adjust and cancel", async () => {
    const other = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Inv Http Kandy')`)
    const sa = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('IH1', 'InvHttp Alpha', '2014-05-01')`)
    const sb = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('IH2', 'InvHttp Beta', '2014-05-02')`)
    const mk = async (student: string, branch: string, total: number) => {
      const inv = await id(
        `INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, total) VALUES ($1, $2, '2026-12-01', '2027-01-01', $3, $3)`,
        [student, branch, total]
      )
      const item = await id(
        `INSERT INTO invoice_item (invoice_id, kind, amount, description) VALUES ($1, 'adjustment', $2, 'Fee')`,
        [inv, total]
      )
      return { inv, item }
    }
    const a = await mk(sa, b1, 500)
    const b = await mk(sb, other, 300)
    const all = await withRole("inv_http_all", ["invoices.read", "invoices.adjust"], null)
    const readB1 = await withRole("inv_http_read_b1", ["invoices.read"], b1)
    const adjB1 = await withRole("inv_http_adj_b1", ["invoices.read", "invoices.adjust"], b1)
    const nobody = await withRole("inv_http_none", ["students.read"], null)

    const reg = await get("/admin/invoices?q=invhttp", all)
    eq(reg.status, 200)
    eq(reg.json.invoices.map((i: { id: string; studentName: string; balance: string }) => [i.id, i.studentName, i.balance]).sort(), [[a.inv, "InvHttp Alpha", "500.00"], [b.inv, "InvHttp Beta", "300.00"]].sort())
    eq([reg.json.total, reg.json.counts.pending], [2, 2])
    eq((await get("/admin/invoices?q=invhttp&status=paid", all)).json.total, 0)
    eq((await get(`/admin/invoices?q=invhttp&branchId=${other}&issuedFrom=2026-12-01&issuedTo=2026-12-01&dueFrom=2027-01-01&dueTo=2027-01-01&limit=5&offset=0`, all)).json.invoices.map((i: { id: string }) => i.id), [b.inv])
    for (const bad of ["limit=0", "limit=101", "offset=-1", "q=" + "x".repeat(101), "issuedFrom=2026-02-30", "dueTo=nope", "status=void", "branchId=nope", "extra=1"]) {
      eq([bad, (await get(`/admin/invoices?${bad}`, all)).status], [bad, 400])
    }
    eq((await get("/admin/invoices?q=invhttp", readB1)).json.invoices.map((i: { id: string }) => i.id), [a.inv])
    eq((await get(`/admin/invoices?q=invhttp&branchId=${other}`, readB1)).json.total, 0)
    eq((await get("/admin/invoices", nobody)).status, 403)
    eq((await get("/admin/invoices")).status, 401)

    const d = await get(`/admin/invoices/${a.inv}`, readB1)
    eq([d.status, d.json.invoice.studentName, d.json.invoice.total, d.json.items.length, d.json.installments, d.json.payments], [200, "InvHttp Alpha", "500.00", 1, [], []])
    eq(d.json.canAdjust, false);
    eq((await get(`/admin/invoices/${a.inv}`, adjB1)).json.canAdjust, true);
    eq((await get(`/admin/invoices/${b.inv}`, all)).json.canAdjust, true);
    eq((await get(`/admin/invoices/${b.inv}`, readB1)).status, 403)
    eq((await get(`/admin/invoices/${b.inv}`, all)).status, 200)
    eq((await get("/admin/invoices/00000000-0000-4000-8000-000000000000", all)).status, 404)
    eq((await get(`/admin/invoices/${a.inv}`)).status, 401)

    const line = { kind: "adjustment", amount: "100.00", description: "Late fee", reason: "Paid late" }
    eq((await post(`/admin/invoices/${a.inv}/lines`, line, readB1)).status, 403)
    eq((await post(`/admin/invoices/${b.inv}/lines`, line, adjB1)).status, 403)
    eq((await post(`/admin/invoices/${a.inv}/lines`, line)).status, 401)
    for (const bad of [{ ...line, extra: 1 }, { ...line, reason: "ab" }, { ...line, amount: "1e3" }, { ...line, kind: "fee" }, { ...line, description: "" }, { ...line, appliesToItemId: "nope" }]) {
      eq([JSON.stringify(bad), (await post(`/admin/invoices/${a.inv}/lines`, bad, adjB1)).status], [JSON.stringify(bad), 400])
    }
    eq((await post(`/admin/invoices/${a.inv}/lines`, { kind: "discount", amount: "-50", description: "Disc", reason: "Promo" }, adjB1)).status, 400)
    const ok = await post(`/admin/invoices/${a.inv}/lines`, line, adjB1)
    eq([ok.status, ok.json.invoice.total, ok.json.line.kind], [201, "600.00", "adjustment"])
    const disc = await post(`/admin/invoices/${a.inv}/lines`, { kind: "discount", amount: "-50", appliesToItemId: a.item, description: "Disc", reason: "Promo" }, adjB1)
    eq([disc.status, disc.json.invoice.total], [201, "550.00"])
    eq((await get(`/admin/invoices/${a.inv}`, readB1)).json.items.length, 3)

    eq((await post(`/admin/invoices/${a.inv}/cancel`, { reason: "Duplicate" }, readB1)).status, 403)
    eq((await post(`/admin/invoices/${b.inv}/cancel`, { reason: "Duplicate" }, adjB1)).status, 403)
    eq((await post(`/admin/invoices/${a.inv}/cancel`, { reason: "ab" }, adjB1)).status, 400)
    eq((await post(`/admin/invoices/${a.inv}/cancel`, { reason: "Duplicate", extra: 1 }, adjB1)).status, 400)
    const gone = await post(`/admin/invoices/${a.inv}/cancel`, { reason: "  Duplicate  " }, adjB1)
    eq([gone.status, gone.json.invoice.status], [200, "cancelled"])
    eq((await q(`SELECT reason FROM audit_log WHERE entity_id = $1 AND action = 'invoice.cancel'`, [a.inv]))[0]!.reason, "Duplicate")
    eq((await get(`/admin/invoices/${a.inv}`, readB1)).json.invoice.balance, "0.00")
    eq((await get("/admin/invoices?q=invhttp&status=cancelled", all)).json.total, 1)
    // The student's own list keeps working, with the same branch rule.
    eq((await get(`/admin/students/${sa}/invoices`, readB1)).json.invoices.length, 1)
  })

  test("promotion reads over HTTP: all-branches promotion.run, strict queries, no-store, paged review and targets", async () => {
    const all = await withRole("prom_read_all", ["promotion.run"], null)
    const branchOnly = await withRole("prom_read_b1", ["promotion.run"], b1)
    const none = await withRole("prom_read_none", ["students.read"], null)
    // A student with a grade and a class enrolment, so the draft has an item whose targets can be read.
    const subj = await id(`INSERT INTO subject (name) VALUES ('Promo reads subject')`)
    const cls = await id(`INSERT INTO course (subject_id, branch_id, name, kind) VALUES ($1,$2,'Promo reads class','class')`, [subj, b1])
    const gradeId = String((await q(`SELECT id FROM grade_level WHERE ordinal = 6`))[0]!.id)
    await q(`INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1,$2)`, [cls, gradeId])
    const pupilId = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('PRH1','Promo Reads Pupil','2014-05-01')`)
    await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2027-01-01')`, [pupilId, gradeId])
    await q(`INSERT INTO enrollment (course_id, student_id) VALUES ($1,$2)`, [cls, pupilId])
    const made = await post("/admin/promotion/runs", { note: "reads over http" }, all)
    eq(made.status, 201)
    const runId = made.json.runId as string
    const list = await get("/admin/promotion/runs?status=draft&limit=1", all)
    eq([list.status, list.cache, list.json.runs.length, list.json.runs[0].status], [200, "no-store", 1, "draft"])
    eq((await get("/admin/promotion/runs", branchOnly)).status, 403)
    eq((await get("/admin/promotion/runs", none)).status, 403)
    eq((await get("/admin/promotion/runs?status=gone", all)).status, 400)
    eq((await get("/admin/promotion/runs?limit=101", all)).status, 400)
    eq((await get("/admin/promotion/runs?offset=-1", all)).status, 400)
    eq((await get("/admin/promotion/runs?extra=1", all)).status, 400)
    const review = await get(`/admin/promotion/runs/${runId}/review?q=Promo%20Reads&limit=1`, all)
    eq([review.status, review.cache, review.json.run.id, review.json.items.length, review.json.items[0]?.studentName], [200, "no-store", runId, 1, "Promo Reads Pupil"])
    eq((await get(`/admin/promotion/runs/${runId}/review`, branchOnly)).status, 403)
    eq((await get(`/admin/promotion/runs/${runId}/review?decision=bogus`, all)).status, 400)
    eq((await get(`/admin/promotion/runs/${runId}/review?limit=201`, all)).status, 400)
    eq((await get(`/admin/promotion/runs/${runId}/review?q=${"x".repeat(101)}`, all)).status, 400)
    eq((await get("/admin/promotion/runs/not-a-uuid/review", all)).status, 400)
    eq((await get("/admin/promotion/runs/00000000-0000-4000-8000-000000000000/review", all)).status, 404)
    const missing = await get(`/admin/promotion/runs/${runId}/items/00000000-0000-4000-8000-000000000000/targets`, all)
    eq(missing.status, 404)
    eq((await get(`/admin/promotion/runs/${runId}/items/00000000-0000-4000-8000-000000000000/targets`, branchOnly)).status, 403)
    const first = review.json.items[0]
    eq(Boolean(first), true, "the draft has at least one item in this database")
    const t = await get(`/admin/promotion/runs/${runId}/items/${first.id}/targets`, all)
    eq([t.status, t.cache, Array.isArray(t.json.targets)], [200, "no-store", true])
    await post(`/admin/promotion/runs/${runId}/discard`, {}, all)
  })

  test("audit log over HTTP: all-branches audit.read only, read-only, strict queries, no-store, data only in the detail and masked", async () => {
    const all = await withRole("audit_all", ["audit.read"], null)
    const branchOnly = await withRole("audit_b1", ["audit.read"], b1)
    const none = await withRole("audit_none", ["roles.manage"], null)
    const marker = await id(
      `INSERT INTO audit_log (action, entity_type, reason, after_data) VALUES ('audit.http_probe', 'user', 'probe', '{"password":"s3cret","status":"ok"}'::jsonb)`
    )
    const paths = ["/admin/audit-log", "/admin/audit-log/facets", `/admin/audit-log/${marker}`]
    for (const path of paths) {
      eq((await get(path, branchOnly)).status, 403, `${path} for a branch grant`)
      eq((await get(path, none)).status, 403, `${path} without the permission`)
      eq((await get(path)).status, 401, `${path} signed out`)
      const ok = await get(path, all)
      eq([ok.status, ok.cache], [200, "no-store"], path)
    }
    const list = await get("/admin/audit-log?action=audit.http_probe&actor=system&entityType=user&q=prob&limit=1&offset=0", all)
    eq([list.json.total, list.json.entries[0].id, "after" in list.json.entries[0]], [1, marker, false])
    eq((await get("/admin/audit-log?action=audit.http_probe&q=nothing-like-it", all)).json.total, 0, "the search reaches the service")
    const one = await get(`/admin/audit-log/${marker}`, all)
    eq([one.json.entry.after.status, one.json.entry.after.password], ["ok", "••••"])
    eq((await get("/admin/audit-log/facets", all)).json.actions.includes("audit.http_probe"), true)
    for (const bad of ["from=2027-02-30", "to=x", "actor=nobody", "limit=101", "offset=-1", "extra=1", "action="])
      eq((await get(`/admin/audit-log?${bad}`, all)).status, 400, bad)
    eq((await get("/admin/audit-log/not-an-id", all)).status, 400)
    eq((await get("/admin/audit-log/00000000-0000-4000-8000-000000000000", all)).status, 404)
    eq((await post("/admin/audit-log", {}, all)).status, 404, "there is no way to write it")
  })

  test("dashboard over HTTP: signed-in staff only, strict queries, no-store, and each panel by its own permission", async () => {
    const all = await withRole("dash_all", ["payments.verify", "invoices.read", "students.read"], null)
    const plain = await withRole("dash_plain", ["students.read"], b1)
    for (const path of ["/admin/dashboard", "/admin/dashboard/menu"]) {
      eq((await get(path)).status, 401, `${path} signed out`)
      const ok = await get(path, all)
      eq([ok.status, ok.cache], [200, "no-store"], path)
    }
    const full = (await get("/admin/dashboard?period=7d", all)).json
    eq([full.pending !== null, full.recent !== null, full.overdue !== null, full.students !== null], [true, true, true, true])
    const few = (await get("/admin/dashboard", plain)).json
    eq([few.pending, few.recent, few.trend, few.overdue, few.students !== null], [null, null, null, null, true])
    eq((await get("/admin/dashboard/menu", plain)).json, { pendingPayments: null })
    eq(typeof (await get("/admin/dashboard/menu", all)).json.pendingPayments, "number")
    const narrowed = (await get(`/admin/dashboard?branchId=${b1}&period=month`, all)).json
    eq(narrowed.from, `${narrowed.today.slice(0, 7)}-01`, "the period reaches the service")
    for (const bad of ["period=1y", "branchId=x", "extra=1"]) eq((await get(`/admin/dashboard?${bad}`, all)).status, 400, bad)
    eq((await post("/admin/dashboard", {}, all)).status, 404, "there is no way to write it")
  })

  test("receipts and the account over HTTP: payments.verify on the receipt's branch, strict queries, no-store", async () => {
    const verifier = await withRole("rc_all", ["payments.verify"], null)
    const far = await withRole("rc_b2", ["payments.verify"], b2)
    const none = await withRole("rc_none", ["students.read"], null)
    const [row] = (await q(
      `SELECT r.id, r.payment_id, r.receipt_no FROM receipt r JOIN payment p ON p.id = r.payment_id WHERE p.branch_id = $1 AND r.status = 'issued' LIMIT 1`, [b1])) as { id: string; payment_id: string; receipt_no: string }[]
    const paths = ["/admin/receipts", `/admin/receipts/${row!.id}`, `/admin/receipts/by-payment/${row!.payment_id}`, `/admin/receipts/${row!.id}/check`]
    for (const path of paths) {
      eq((await get(path)).status, 401, `${path} signed out`)
      eq((await get(path, none)).status, 403, `${path} without the permission`)
      const ok = await get(path, verifier)
      eq([ok.status, ok.cache], [200, "no-store"], path)
    }
    // Another branch's receipt cannot be opened or checked; the list is simply empty.
    for (const path of paths.slice(1)) eq((await get(path, far)).status, 403, `${path} from another branch`)
    eq((await get(`/admin/receipts?branchId=${b1}`, far)).json.receipts, [])
    eq((await get(`/admin/receipts?q=${row!.receipt_no}`, verifier)).json.receipts.map((r: { id: string }) => r.id), [row!.id])
    eq((await get(`/admin/receipts/by-payment/${row!.payment_id}`, verifier)).json.id, row!.id)
    eq((await get(`/admin/receipts/${row!.id}/check`, verifier)).json, { valid: true, reason: null })
    for (const bad of ["status=paid", "branchId=x", "limit=101", "from=2027", "extra=1"]) eq((await get(`/admin/receipts?${bad}`, verifier)).status, 400, bad)
    eq((await get("/admin/receipts/not-a-uuid", verifier)).status, 400)
    eq((await post(`/admin/receipts/${row!.id}`, {}, verifier)).status, 404, "there is no way to write one")
    // Voiding the payment voids the receipt, and the check says why it no longer holds.
    const voider = await withRole("rc_void", ["payments.void"], null)
    eq((await post(`/admin/payments/${row!.payment_id}/void`, { reason: "Entered twice" }, voider)).status, 200)
    eq((await get(`/admin/receipts/${row!.id}/check`, verifier)).json, { valid: false, reason: "void" })

    eq((await get("/admin/account")).status, 401)
    const me = await get("/admin/account", none)
    eq([me.status, me.cache, Object.keys(me.json).sort()], [200, "no-store", ["email", "name", "phone"]])
  })

  test("payment settings over HTTP: who may read and write, strict bodies, the whole number only on request", async () => {
    const owner = await withRole("ps_all", ["organization.update", "branches.manage"], null)
    const near = await withRole("ps_b1", ["branches.manage"], b1)
    const none = await withRole("ps_none", ["payments.verify"], null)
    eq((await get("/admin/payment-settings")).status, 401)
    eq((await get("/admin/payment-settings", none)).status, 403)
    const patch = (path: string, body: unknown, cookie: string) => call("PATCH", path, { body, cookie })
    const made = await post("/admin/bank-accounts", { branchId: b1, bankName: "Probe Bank", accountName: "Institute", accountNumber: "123-456-789" }, near)
    eq(made.status, 201)
    const account = made.json.id as string
    const seen = await get("/admin/payment-settings", near)
    eq([seen.status, seen.cache, JSON.stringify(seen.json).includes("123456789")], [200, "no-store", false])
    const number = await get(`/admin/bank-accounts/${account}/number`, near)
    eq([number.status, number.cache, number.json.accountNumber], [200, "no-store", "123456789"])
    eq((await get(`/admin/bank-accounts/${account}/number`, none)).status, 403)
    eq((await post("/admin/bank-accounts", { branchId: b2, bankName: "Probe Bank", accountName: "I", accountNumber: "55555" }, near)).status, 403)
    eq((await post("/admin/bank-accounts", { branchId: b1, bankName: "P", accountName: "I", accountNumber: "55555", isActive: false }, near)).status, 400)
    eq((await patch(`/admin/bank-accounts/${account}`, { branchId: b2 }, owner)).status, 400)
    eq((await patch(`/admin/bank-accounts/${account}`, { isActive: false }, near)).status, 200)
    const method = (await get("/admin/payment-settings", owner)).json.methods[0].id as string
    eq((await patch(`/admin/payment-methods/${method}`, { isActive: true }, near)).status, 403)
    eq((await patch(`/admin/payment-methods/${method}`, { isActive: true }, owner)).status, 200)
    eq((await patch(`/admin/payment-methods/${method}`, { type: "cash" }, owner)).status, 400)
    eq((await patch("/admin/payment-methods/nope", { isActive: true }, owner)).status, 400)
  })

  test("guardian reads over HTTP: they need guardians.manage, show only the viewer's branches, strict queries, no-store, NIC and email only in the detail", async () => {
    const manager = await withRole("gr_http_all", ["guardians.manage"], null)
    const near = await withRole("gr_http_b1", ["guardians.manage"], b1)
    const none = await withRole("gr_http_none", ["students.read"], null)
    const kidNear = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('GR-N','Near Kid','2014-05-01')`)
    const kidFar = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('GR-F','Far Kid','2014-05-01')`)
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true), ($3,$4,true)`, [kidNear, b1, kidFar, b2])
    const nearG = await guardians.link({ studentId: kidNear, actor: root, fullName: "Near Parent", phone: "0779000101", nic: "905550001V", email: "near@example.com" })
    const farG = await guardians.link({ studentId: kidFar, actor: root, fullName: "Far Parent", phone: "0779000102" })

    const all = await get("/admin/guardians?q=r%20Parent", manager)
    eq([all.status, all.cache, all.json.guardians.map((g: { fullName: string }) => g.fullName), all.json.total], [200, "no-store", ["Far Parent", "Near Parent"], 2])
    eq(Object.keys(all.json.guardians[0]).includes("nic") || Object.keys(all.json.guardians[0]).includes("email"), false)
    const scoped = await get("/admin/guardians?q=r%20Parent", near)
    eq(scoped.json.guardians.map((g: { fullName: string }) => g.fullName), ["Near Parent"])
    eq((await get(`/admin/guardians?q=r%20Parent&branchId=${b2}`, near)).json, { guardians: [], total: 0 })
    eq((await get("/admin/guardians?link=unlinked&login=without&limit=1&offset=0", manager)).status, 200)
    for (const bad of ["link=maybe", "login=sometimes", "branchId=nope", "limit=0", "limit=101", "offset=-1", "colour=red"]) eq((await get(`/admin/guardians?${bad}`, manager)).status, 400)
    eq((await get("/admin/guardians", none)).status, 403)
    eq((await get("/admin/guardians")).status, 401)

    const d = await get(`/admin/guardians/${nearG.guardianId}`, near)
    eq([d.status, d.cache, d.json.guardian.nic, d.json.guardian.email, d.json.students.map((s: { fullName: string }) => s.fullName), d.json.hiddenStudents], [200, "no-store", "905550001V", "near@example.com", ["Near Kid"], 0])
    eq((await get(`/admin/guardians/${farG.guardianId}`, near)).status, 403)
    eq((await get(`/admin/guardians/${farG.guardianId}`, none)).status, 403)
    eq((await get("/admin/guardians/not-a-uuid", manager)).status, 400)
    eq((await get("/admin/guardians/00000000-0000-4000-8000-000000000000", manager)).status, 404)
    eq((await get(`/admin/guardians/${nearG.guardianId}`)).status, 401)
  })

  test("users and roles over HTTP: the reads need an all-branches roles.manage, strict queries, no-store, custom roles and the self-disable guard", async () => {
    const manager = await withRole("ur_http_manager", ["roles.manage"], null)
    const branchManager = await withRole("ur_http_branch", ["roles.manage"], b1)
    const nobody = await withRole("ur_http_none", ["students.read"], null)

    const list = await get("/admin/users?kind=staff&limit=100", manager)
    eq([list.status, list.cache], [200, "no-store"])
    eq(list.json.users.every((u: { kinds: string[] }) => u.kinds.includes("staff")), true)
    eq(typeof list.json.total, "number")
    eq((await get("/admin/users?q=%25", manager)).json.users.length, 0)
    eq((await get("/admin/users?status=active&limit=1&offset=1", manager)).json.users.length, 1)
    for (const bad of ["status=gone", "kind=alien", "limit=0", "limit=101", "offset=-1", "colour=red"]) eq((await get(`/admin/users?${bad}`, manager)).status, 400)
    eq((await get("/admin/users", nobody)).status, 403)
    eq((await get("/admin/users", branchManager)).status, 403)
    eq((await get("/admin/users")).status, 401)

    const one = await get(`/admin/users/${root}`, manager)
    eq([one.status, one.cache, one.json.user.id, one.json.assignments.some((a: { role: string }) => a.role === "root_admin")], [200, "no-store", root, true])
    eq((await get("/admin/users/not-a-uuid", manager)).status, 400)
    eq((await get("/admin/users/00000000-0000-4000-8000-000000000000", manager)).status, 404)
    eq((await get(`/admin/users/${root}`, nobody)).status, 403)

    const roles = await get("/admin/roles", manager)
    eq([roles.status, roles.cache, roles.json.roles.find((r: { name: string }) => r.name === "root_admin").isSystem], [200, "no-store", true])
    eq((await get("/admin/roles", nobody)).status, 403)
    const perms = await get("/admin/permissions", manager)
    eq([perms.status, perms.cache, perms.json.permissions.some((p: { code: string }) => p.code === "roles.manage")], [200, "no-store", true])
    eq((await get("/admin/permissions", branchManager)).status, 403)

    const make = (extra: object = {}) => ({ name: "ur_http_custom", description: "Made over HTTP", permissionCodes: ["students.read"], ...extra })
    eq((await call("POST", "/admin/roles", { body: make(), cookie: nobody })).status, 403)
    eq((await call("POST", "/admin/roles", { body: make() })).status, 401)
    for (const bad of [make({ name: "" }), make({ name: "Bad Name" }), make({ permissionCodes: [] }), make({ permissionCodes: ["no.such_code"] }), make({ colour: "red" }), make({ description: "x".repeat(301) }), { name: "ur_http_x" }]) eq((await call("POST", "/admin/roles", { body: bad, cookie: manager })).status, 400)
    const made = await call("POST", "/admin/roles", { body: make(), cookie: manager })
    eq(made.status, 201)
    const dup = await call("POST", "/admin/roles", { body: make(), cookie: manager })
    eq([dup.status, dup.json.error.code], [409, "role_exists"])

    const roleId = made.json.id as string
    const url = `/admin/roles/${roleId}`
    eq((await call("PUT", url, { body: { permissionCodes: ["students.read", "attendance.read"] }, cookie: nobody })).status, 403)
    eq((await call("PUT", url, { body: { permissionCodes: [] }, cookie: manager })).status, 400)
    eq((await call("PUT", url, { body: { permissionCodes: ["students.read"], name: "renamed" }, cookie: manager })).status, 400)
    eq((await call("PUT", url, { body: { description: null, permissionCodes: ["students.read", "attendance.read"] }, cookie: manager })).status, 200)
    eq((await get("/admin/roles", manager)).json.roles.find((r: { name: string }) => r.name === "ur_http_custom").permissionCodes, ["attendance.read", "students.read"])
    const builtIn = String((await q(`SELECT id FROM role WHERE name = 'root_admin'`))[0]!.id)
    eq((await call("PUT", `/admin/roles/${builtIn}`, { body: { permissionCodes: ["students.read"] }, cookie: manager })).status, 403)
    eq((await call("DELETE", `/admin/roles/${builtIn}`, { cookie: manager })).status, 403)
    eq((await call("PUT", "/admin/roles/00000000-0000-4000-8000-000000000000", { body: { permissionCodes: ["students.read"] }, cookie: manager })).status, 404)

    // An edit drawn from older permissions is refused with 409; one that says what it started from, or says nothing, goes through.
    const stale = await call("PUT", url, { body: { permissionCodes: ["students.read"], basePermissionCodes: ["students.read"] }, cookie: manager })
    eq([stale.status, stale.json.error.code], [409, "role_changed"])
    eq((await call("PUT", url, { body: { permissionCodes: ["students.read"], basePermissionCodes: ["attendance.read", "students.read"] }, cookie: manager })).status, 200)
    eq((await call("PUT", url, { body: { permissionCodes: ["students.read", "attendance.read"] }, cookie: manager })).status, 200)

    const holder = await newUser()
    // A role id that is not the named role's is refused, for giving and for taking away.
    const wrongId = "00000000-0000-4000-8000-0000000000aa"
    const badAssign = await post("/admin/roles/assign", { userId: holder, roleName: "ur_http_custom", roleId: wrongId }, manager)
    eq([badAssign.status, badAssign.json.error.code], [409, "role_changed"])
    eq((await post("/admin/roles/assign", { userId: holder, roleName: "ur_http_custom", roleId }, manager)).status, 200)
    const badRevoke = await post("/admin/roles/revoke", { userId: holder, roleName: "ur_http_custom", roleId: wrongId }, manager)
    eq([badRevoke.status, badRevoke.json.error.code], [409, "role_changed"])
    eq((await post("/admin/roles/revoke", { userId: holder, roleName: "ur_http_custom", roleId }, manager)).status, 200)
    await post("/admin/roles/assign", { userId: holder, roleName: "ur_http_custom" }, manager)
    const used = await call("DELETE", url, { cookie: manager })
    eq([used.status, used.json.error.code], [409, "role_in_use"])
    eq((await call("DELETE", url, { cookie: nobody })).status, 403)
    await post("/admin/roles/revoke", { userId: holder, roleName: "ur_http_custom" }, manager)
    eq((await call("DELETE", url, { cookie: manager })).status, 200)
    eq((await call("DELETE", url, { cookie: manager })).status, 404)

    // nobody may disable their own account, however they are signed in
    const self = await newUser()
    await acl.assignRole({ userId: self, roleName: "ur_http_manager", actor: root })
    const selfCookie = await staffCookie(self)
    const refused = await post(`/admin/users/${self}/status`, { status: "disabled" }, selfCookie)
    eq([refused.status, refused.json.error.code], [403, "forbidden"])
    eq(String((await q(`SELECT status FROM "user" WHERE id = $1`, [self]))[0]!.status), "active")
    eq((await post(`/admin/users/${holder}/status`, { status: "disabled" }, selfCookie)).status, 200)
  })

  test("exam results over HTTP: the roster and one result follow the caller's branches, the override is scoped, strict queries and no-store", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const kandy = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Res Http Kandy')`)
    const galle = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Res Http Galle')`)
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Res Http Lecturer')`)
    const subj = await id(`INSERT INTO subject (name) VALUES ('Res Http Subject')`)
    const mkCourse = (branch: string, name: string) =>
      id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, branch, name])
    const cK = await mkCourse(kandy, "Res Http K")
    const cG = await mkCourse(galle, "Res Http G")
    const enrol = async (course: string, name: string, no: string) => {
      const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [no, name])
      await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [course, sid])
      return sid
    }
    const sK = await enrol(cK, "Res Http Kamal", "RH-1")
    const sG = await enrol(cG, "Res Http Gayan", "RH-2")
    const sN = await enrol(cK, "Res Http Nimal", "RH-3")

    const paper = await exams.createExam({ lecturerId: lec, title: "ResHttp paper", mode: "paper", courseIds: [cK, cG], examDate: "2027-03-20", maxMarks: 50 })
    const draft = await exams.createExam({ lecturerId: lec, title: "ResHttp draft", mode: "paper", courseIds: [cK], examDate: "2027-03-20", maxMarks: 50 })
    await exams.publishExam({ examId: paper.id })
    await exams.enterMarks({ examId: paper.id, entries: [{ studentId: sK, marks: 40 }, { studentId: sG, marks: 30 }], actor: null })

    const all = await withRole("res_http_all", ["exams.manage", "exams.release"], null)
    const kandyStaff = await withRole("res_http_kandy", ["exams.manage"], kandy)
    const nobody = await withRole("res_http_none", ["students.read"], null)

    const full = await get(`/admin/exam-results/${paper.id}`, all)
    eq([full.status, full.cache, full.json.canRelease], [200, "no-store", true])
    eq(full.json.rows.map((r: { name: string; state: string }) => [r.name, r.state]), [["Res Http Gayan", "unreleased"], ["Res Http Kamal", "unreleased"], ["Res Http Nimal", "not_entered"]])
    eq(full.json.summary, { students: 3, entered: 2, notEntered: 1, released: 0, average: "35.00", highest: "40.00" })
    const mine = await get(`/admin/exam-results/${paper.id}`, kandyStaff)
    eq(mine.json.rows.map((r: { studentId: string }) => r.studentId).sort(), [sK, sN].sort())
    eq([mine.json.summary.students, mine.json.summary.average, mine.json.canRelease], [2, "40.00", false])
    eq((await get(`/admin/exam-results/${paper.id}?state=not_entered&q=nimal`, all)).json.rows.map((r: { studentId: string }) => r.studentId), [sN])
    eq((await get(`/admin/exam-results/${paper.id}?limit=1&offset=1`, all)).json.total, 3)
    eq((await get(`/admin/exam-results/${paper.id}`, nobody)).status, 403)
    eq((await get(`/admin/exam-results/${paper.id}`)).status, 401)
    eq((await get(`/admin/exam-results/${draft.id}`, all)).status, 422)
    eq((await get("/admin/exam-results/not-a-uuid", all)).status, 400)
    for (const bad of ["state=open", "source=magic", "limit=0", "limit=101", "offset=-1", "q=" + "x".repeat(101), "courseId=nope", "extra=1"])
      eq([bad, (await get(`/admin/exam-results/${paper.id}?${bad}`, all)).status], [bad, 400])

    const one = await get(`/admin/exam-results/${paper.id}/students/${sK}`, kandyStaff)
    eq([one.status, one.cache, one.json.result.marks, one.json.student.branchName], [200, "no-store", "40.00", "Res Http Kandy"])
    eq((await get(`/admin/exam-results/${paper.id}/students/${sG}`, kandyStaff)).status, 404)
    eq((await get(`/admin/exam-results/${paper.id}/students/${sG}`, all)).status, 200)
    eq((await get(`/admin/exam-results/${paper.id}/students/${sG}`, nobody)).status, 403)
    eq((await get(`/admin/exam-results/${paper.id}/students/not-a-uuid`, all)).status, 400)

    // the hand override of a released online result: a manager of one branch changes only that branch's results
    const online = await exams.createExam({
      lecturerId: lec,
      title: "ResHttp online",
      mode: "online_mcq",
      courseIds: [cK, cG],
      opensAt: new Date("2027-03-10T09:00:00Z"),
      closesAt: new Date("2027-03-10T11:00:00Z"),
      maxAttempts: 1,
    })
    const oq = await exams.createQuestion({ actor: null, lecturerId: lec, body: "ResHttp q", defaultMarks: 2, options: [{ body: "A", isCorrect: true }, { body: "B", isCorrect: false }] })
    await exams.setQuestions({ examId: online.id, questions: [{ questionId: oq.id }] })
    await exams.publishExam({ examId: online.id })
    const eqId = String((await q(`SELECT id FROM exam_question WHERE exam_id = $1`, [online.id]))[0]!.id)
    for (const sid of [sK, sG]) {
      const a = await exams.startAttempt({ examId: online.id, studentId: sid })
      await exams.saveAnswers({ attemptId: a.paper.attemptId, studentId: sid, answers: [{ examQuestionId: eqId, selectedOptionKey: "A" }] })
      await exams.submitAttempt({ attemptId: a.paper.attemptId, studentId: sid })
    }
    const url = `/admin/exams/exams/${online.id}/override`
    const body = (studentId: string, extra: object = {}) => ({ studentId, marks: 1, reason: "Recheck", ...extra })
    eq((await post(url, body(sK), all)).json.error.code, "exam_not_closed")
    await exams.closeExam({ examId: online.id })
    await exams.releaseResults({ examId: online.id })
    eq((await post(url, body(sG), kandyStaff)).status, 403)
    eq((await post(url, body(sK, { reason: "" }), kandyStaff)).status, 400)
    eq((await post(url, body(sK, { marks: "x" }), kandyStaff)).status, 400)
    eq((await post(url, { studentId: sK, marks: 1 }, kandyStaff)).status, 400)
    eq((await post(url, body(sK), nobody)).status, 403)
    eq((await post(url, body(sK))).status, 401)
    const done = await post(url, body(sK, { remarks: "Rechecked" }), kandyStaff)
    eq([done.status, done.json.marks], [200, "1.00"])
    eq((await get(`/admin/exam-results/${online.id}/students/${sK}`, all)).json.history.map((h: { reason: string }) => h.reason), ["Recheck"])
    eq((await post(url, body(sG, { marks: 0.5 }), all)).json.marks, "0.50")
    eq((await post(`/admin/exams/exams/${paper.id}/override`, body(sK), all)).status, 422)

    await q(`UPDATE organization SET enabled_modules = '{}'::jsonb`)
    eq((await get(`/admin/exam-results/${paper.id}`, all)).json.error.code, "module_disabled")
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
  })

  test("exam reads over HTTP: register, detail and question picker follow the caller's branches, strict queries, no-store and the module gate", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const kandy = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Exam Http Kandy')`)
    const galle = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Exam Http Galle')`)
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Exam Http Lecturer')`)
    const subj = await id(`INSERT INTO subject (name) VALUES ('Exam Http Subject')`)
    const mkCourse = (branch: string, name: string) =>
      id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, branch, name])
    const cK = await mkCourse(kandy, "Exam Http K")
    const cG = await mkCourse(galle, "Exam Http G")
    const mk = (title: string, courseIds: string[]) =>
      exams.createExam({ lecturerId: lec, title, mode: "paper", courseIds, examDate: "2027-03-20", maxMarks: 50 })
    const eK = await mk("ExamHttp Kandy 100%", [cK])
    const eG = await mk("ExamHttp Galle", [cG])
    const question = await exams.createQuestion({
      actor: null,
      lecturerId: lec,
      body: "ExamHttp question",
      defaultMarks: 1,
      options: [{ body: "A", isCorrect: true }, { body: "B", isCorrect: false }],
    })
    const all = await withRole("exam_http_all", ["exams.manage", "exams.release"], null)
    const kandyStaff = await withRole("exam_http_kandy", ["exams.manage"], kandy)
    const nobody = await withRole("exam_http_none", ["students.read"], null)

    const reg = await get("/admin/exams?q=examhttp", all)
    eq(reg.status, 200)
    eq(reg.cache, "no-store")
    eq(reg.json.exams.map((e: { title: string }) => e.title).sort(), ["ExamHttp Galle", "ExamHttp Kandy 100%"])
    eq(reg.json.counts, { draft: 2, published: 0, closed: 0 })
    const mine = await get("/admin/exams?q=examhttp", kandyStaff)
    eq(mine.json.exams.map((e: { id: string }) => e.id), [eK.id])
    eq(mine.json.total, 1)
    eq((await get("/admin/exams?started=true&q=examhttp", all)).json.total, 0)
    eq((await get("/admin/exams?started=false", all)).status, 400)
    eq((await get("/admin/exams?q=%25", all)).json.exams.map((e: { id: string }) => e.id), [eK.id])
    eq((await get(`/admin/exams?branchId=${galle}`, all)).json.exams.map((e: { id: string }) => e.id), [eG.id])
    eq((await get("/admin/exams", nobody)).status, 403)
    eq((await get("/admin/exams")).status, 401)
    for (const bad of ["status=open", "mode=oral", "limit=0", "limit=101", "offset=-1", "q=" + "x".repeat(101), "branchId=nope", "extra=1"])
      eq([bad, (await get(`/admin/exams?${bad}`, all)).status], [bad, 400])

    const one = await get(`/admin/exams/${eK.id}`, kandyStaff)
    eq(one.status, 200)
    eq(one.cache, "no-store")
    eq(one.json.exam.title, "ExamHttp Kandy 100%")
    eq(one.json.canRelease, false)
    eq((await get(`/admin/exams/${eK.id}`, all)).json.canRelease, true)
    eq((await get(`/admin/exams/${eG.id}`, kandyStaff)).status, 404)
    eq((await get(`/admin/exams/${eG.id}`, nobody)).status, 404)
    eq((await get("/admin/exams/not-a-uuid", all)).status, 400)

    const bank = await get(`/admin/questions?lecturerId=${lec}`, all)
    eq([bank.status, bank.cache, bank.json.questions.map((x: { id: string }) => x.id)], [200, "no-store", [question.id]])
    eq((await get(`/admin/questions?lecturerId=${lec}`, kandyStaff)).status, 403)
    eq((await get(`/admin/questions?lecturerId=${lec}`, nobody)).status, 403)
    eq((await get("/admin/questions", all)).status, 400)
    eq((await get(`/admin/questions?lecturerId=${lec}&q=%25`, all)).json.total, 0)

    // a lecturer who is also branch staff reads their own question list and nobody else's
    const lecUser = await newUser()
    const ownLec = await id(`INSERT INTO lecturer (full_name, user_id) VALUES ('Exam Http Own', $1)`, [lecUser])
    await acl.setLecturerPortal({ lecturerId: ownLec, enabled: true, actor: root })
    await acl.assignRole({ userId: lecUser, roleName: "exam_http_kandy", branchId: kandy, actor: root })
    const lecCookie = await staffCookie(lecUser)
    eq((await get(`/admin/questions?lecturerId=${ownLec}`, lecCookie)).status, 200)
    eq((await get(`/admin/questions?lecturerId=${lec}`, lecCookie)).status, 403)

    // the question bank register: all-branches staff and the owning lecturer; branch-only staff are refused
    const bankAll = await get(`/admin/question-bank?lecturerId=${lec}`, all)
    eq([bankAll.status, bankAll.cache, bankAll.json.questions.map((x: { id: string }) => x.id)], [200, "no-store", [question.id]])
    eq(bankAll.json.questions[0].usedInExams, 0)
    eq((await get(`/admin/question-bank?lecturerId=${lec}`, kandyStaff)).status, 403)
    eq((await get(`/admin/question-bank`, nobody)).status, 403)
    eq((await get(`/admin/question-bank`)).status, 401)
    eq((await get(`/admin/question-bank?lecturerId=${ownLec}`, lecCookie)).json.total, 0)
    eq((await get(`/admin/question-bank?lecturerId=${lec}`, lecCookie)).json.total, 0)
    for (const bad of ["limit=0", "limit=101", "offset=-1", "q=" + "x".repeat(101), "lecturerId=nope", "extra=1"])
      eq([bad, (await get(`/admin/question-bank?${bad}`, all)).status], [bad, 400])
    const bankOne = await get(`/admin/question-bank/${question.id}`, all)
    eq([bankOne.status, bankOne.cache, bankOne.json.question.options.map((o: { key: string }) => o.key), bankOne.json.exams], [200, "no-store", ["A", "B"], []])
    eq((await get(`/admin/question-bank/${question.id}`, kandyStaff)).status, 404)
    eq((await get(`/admin/question-bank/${question.id}`, lecCookie)).status, 404)
    eq((await get("/admin/question-bank/not-a-uuid", all)).status, 400)

    // the authoring routes under the same prefix still answer, and the module gate covers the reads
    await q(`UPDATE organization SET enabled_modules = '{"online_exams": false}'::jsonb`)
    for (const path of ["/admin/exams", `/admin/exams/${eK.id}`, `/admin/questions?lecturerId=${lec}`, "/admin/question-bank", `/admin/question-bank/${question.id}`]) {
      const off = await get(path, all)
      eq([path, off.status, off.json.error.code], [path, 403, "module_disabled"])
    }
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    await q(`DELETE FROM exam_course WHERE exam_id IN ($1, $2)`, [eK.id, eG.id])
    await q(`DELETE FROM exam WHERE id IN ($1, $2)`, [eK.id, eG.id])
    await q(`DELETE FROM question_option WHERE question_id = $1`, [question.id])
    await q(`DELETE FROM question WHERE id = $1`, [question.id])
  })

  test("payouts: preview and carry-forward over HTTP; a lecturer sees only their own approved statements", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const lu1 = await newUser()
    const lu2 = await newUser()
    const lec1 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Pay One', $1)`,
      [lu1]
    )
    const lec2 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Pay Two', $1)`,
      [lu2]
    )
    for (const l of [lec1, lec2])
      await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    const all = await withRole("pay_all", ["payouts.manage"], null)

    const prev = await get(`/admin/payouts/preview?lecturerId=${lec1}`, all)
    eq([prev.status, prev.json.blocker], [200, "no_entries"])
    const future = await post(
      "/admin/payouts",
      { lecturerId: lec1, periodEnd: "2027-03-31" },
      all
    )
    eq([future.status, future.json.error.code], [422, "payout_period_invalid"])
    const cf = await post(
      "/admin/payouts",
      { lecturerId: lec1, periodEnd: "2027-03-10" },
      all
    )
    eq(
      [cf.status, cf.json.status, cf.json.reason],
      [200, "carried_forward", "no_entries"]
    )
    eq(
      (
        await post(
          "/admin/payouts",
          { lecturerId: lec1, periodEnd: "march" },
          all
        )
      ).status,
      400
    )
    // an impossible day is a 400 from the shared schema (it used to reach the database cast and answer 500)
    eq(
      (
        await post(
          "/admin/payouts",
          { lecturerId: lec1, periodEnd: "2027-02-31" },
          all
        )
      ).status,
      400
    )
    eq(
      (
        await get(
          `/admin/payouts/preview?lecturerId=${lec1}&periodEnd=2027-02-31`,
          all
        )
      ).status,
      400
    )

    const draft = await id(
      `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable, status) VALUES ($1,'2027-01-01','2027-02-01','1000','200','800','draft')`,
      [lec1]
    )
    const approved = await id(
      `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable) VALUES ($1,'2027-02-01','2027-03-01','1000','100','900')`,
      [lec1]
    )
    await q(
      `UPDATE teacher_payout SET status = 'approved', approved_by = $2 WHERE id = $1`,
      [approved, root]
    )
    const theirs = await id(
      `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable) VALUES ($1,'2027-02-01','2027-03-01','500','50','450')`,
      [lec2]
    )
    await q(
      `UPDATE teacher_payout SET status = 'approved', approved_by = $2 WHERE id = $1`,
      [theirs, root]
    )

    eq(
      (await get("/admin/payouts?status=draft", all)).json.payouts.map(
        (p: { id: string }) => p.id
      ),
      [draft]
    )
    eq((await get(`/admin/payouts/${draft}`, all)).status, 200)
    const c1 = await plainCookie(lu1)
    eq(
      (await get("/lecturer/payouts", c1)).json.payouts.map(
        (p: { id: string }) => p.id
      ),
      [approved]
    )
    eq((await get(`/lecturer/payouts/${approved}`, c1)).status, 200)
    eq((await get(`/lecturer/payouts/${draft}`, c1)).status, 404)
    eq((await get(`/lecturer/payouts/${theirs}`, c1)).status, 404)
    eq((await get(`/admin/payouts/${approved}`, c1)).status, 403)
    eq((await get("/lecturer/payouts")).status, 401)

    // Where each amount came from: their own approved payout only, and nothing about who approved it or how it was paid.
    const statement = await get(`/lecturer/payouts/${approved}/statement`, c1)
    eq([statement.status, statement.json], [200, { entries: [] }])
    for (const no of [draft, theirs]) eq((await get(`/lecturer/payouts/${no}/statement`, c1)).status, 404)
    eq((await get(`/lecturer/payouts/${approved}/statement`)).status, 401)
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": false}'::jsonb`)
    for (const path of ["", `/${approved}`, `/${approved}/statement`]) eq((await get(`/lecturer/payouts${path}`, c1)).json.error.code, "module_disabled", path)
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true}'::jsonb`)

    // a teacher's messages: their own list, strict writes, and nobody else's way in
    eq((await get("/lecturer/messages", c1)).json.threads, [])
    eq((await get("/lecturer/messages/unread", c1)).json.unread, 0)
    eq((await get("/lecturer/messages")).status, 401)
    eq((await get(`/lecturer/messages/${approved}`, c1)).status, 404)
    eq((await get("/lecturer/messages/not-an-id", c1)).status, 400)

    const paid = await post(
      `/admin/payouts/${approved}/paid`,
      { paymentReference: "BANK-123", paidOn: "2027-03-10" },
      all
    )
    eq(paid.status, 200)
    eq(paid.json.payout.status, "paid")
    eq(
      (
        await post(
          `/admin/payouts/${approved}/paid`,
          { paymentReference: "" },
          all
        )
      ).status,
      400
    )
    // approve and refresh share one shape: { payout, pulledReversals }.
    const second = await id(
      `INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable, status) VALUES ($1,'2027-03-01','2027-04-01','100','20','80','draft')`,
      [lec2]
    )
    // One accrual entry in the draft, without building the payment chain behind it (foreign keys are skipped for this insert only).
    try {
      await q(`SET session_replication_role = replica`)
      await q(
        `INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount, status, payout_id) VALUES (gen_random_uuid(), gen_random_uuid(), $1,'accrual','percent',20,100,'paid',100,20,80,'settled',$2)`,
        [lec2, second]
      )
    } finally {
      await q(`SET session_replication_role = origin`)
    }
    const refreshed = await post(`/admin/payouts/${second}/refresh`, {}, all)
    eq(
      [
        refreshed.status,
        refreshed.json.payout.id,
        typeof refreshed.json.pulledReversals,
      ],
      [200, second, "number"]
    )
    // Approval names the amount that was agreed to: none or a malformed one is refused, and a different one approves nothing.
    for (const bad of [{}, { expectedNet: "-80" }, { expectedNet: "80.001" }, { expectedNet: 80 }])
      eq((await post(`/admin/payouts/${second}/approve`, bad, all)).status, 400)
    const stale = await post(`/admin/payouts/${second}/approve`, { expectedNet: "90.00" }, all)
    eq([stale.status, stale.json.error.code], [409, "payout_changed"])
    eq((await get(`/admin/payouts/${second}`, all)).json.payout.status, "draft")
    const ok = await post(`/admin/payouts/${second}/approve`, { expectedNet: "80.00" }, all)
    eq(
      [
        ok.status,
        ok.json.payout.id,
        ok.json.payout.status,
        typeof ok.json.pulledReversals,
      ],
      [200, second, "approved", "number"]
    )
    eq(
      (await post(`/admin/payouts/${draft}/discard`, { reason: "test" }, all))
        .status,
      200
    )
    eq((await post(`/admin/payouts/${draft}/approve`, { expectedNet: "1.00" }, c1)).status, 403)
  })
})

describe("content management", () => {
  const MODULES = `'{"parent_portal": true, "content_store": true, "online_exams": true, "lecturer_portal": true, "commissions": true}'::jsonb`
  const link = "https://youtu.be/route"

  test("a lecturer manages their own content in branches where they teach; others are refused", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const subj = await id(
      `INSERT INTO subject (name) VALUES ('Content Subject')`
    )
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Content Course','class','scheduled',false)`,
      [subj, b1]
    )
    const lu1 = await newUser()
    const lu2 = await newUser()
    const lec1 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Content One', $1)`,
      [lu1]
    )
    const lec2 = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Content Two', $1)`,
      [lu2]
    )
    for (const l of [lec1, lec2])
      await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    await q(
      `INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`,
      [courseId, lec1]
    )
    const [c1, c2] = [await plainCookie(lu1), await plainCookie(lu2)]

    const bad = await post(
      "/lecturer/content/items",
      { kind: "recording", title: "No link", branchIds: [b1] },
      c1
    )
    eq([bad.status, bad.json.error.code], [422, "content_invalid"])
    const elsewhere = await post(
      "/lecturer/content/items",
      {
        kind: "recording",
        title: "X",
        externalUrl: link,
        accessType: "free_registered",
        branchIds: [b2],
      },
      c1
    )
    eq([elsewhere.status, elsewhere.json.error.code], [403, "forbidden"])
    eq(
      (
        await post(
          "/lecturer/content/items",
          {
            kind: "recording",
            title: "Lonely",
            externalUrl: link,
            branchIds: [b1],
          },
          c2
        )
      ).status,
      403
    )

    const made = await post(
      "/lecturer/content/items",
      {
        kind: "recording",
        title: "Lesson 1",
        externalUrl: link,
        accessType: "free_registered",
        branchIds: [b1],
      },
      c1
    )
    eq(made.status, 201)
    const itemId = made.json.item.id as string
    eq(
      (
        await call("PATCH", `/lecturer/content/items/${itemId}`, {
          body: { title: "Hacked" },
          cookie: c2,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/lecturer/content/items/${itemId}`, {
          body: { title: "Lesson One" },
          cookie: c1,
        })
      ).json.item.title,
      "Lesson One"
    )
    eq(
      (
        await post(
          `/lecturer/content/items/${itemId}/status`,
          { status: "published" },
          c2
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          `/lecturer/content/items/${itemId}/status`,
          { status: "published" },
          c1
        )
      ).json.item.status,
      "published"
    )
    eq(
      (
        await post(
          `/lecturer/content/items/${itemId}/branches`,
          { branchIds: [b2] },
          c1
        )
      ).status,
      403
    )

    const sec = await post(
      `/lecturer/content/courses/${courseId}/sections`,
      { title: "Week 1" },
      c1
    )
    eq(sec.status, 201)
    eq(
      (
        await post(
          `/lecturer/content/courses/${courseId}/sections`,
          { title: "Week 1" },
          c2
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          `/lecturer/content/courses/${courseId}/content`,
          { contentId: itemId, sectionId: sec.json.section.id },
          c1
        )
      ).status,
      201
    )
    // A position-only repeat attach keeps the section; an explicit null clears it.
    const moved = await post(
      `/lecturer/content/courses/${courseId}/content`,
      { contentId: itemId, position: 5 },
      c1
    )
    eq(
      [moved.json.link.sectionId, moved.json.link.position],
      [sec.json.section.id, 5],
      "section kept"
    )
    eq(
      (
        await post(
          `/lecturer/content/courses/${courseId}/content`,
          { contentId: itemId, sectionId: null },
          c1
        )
      ).json.link.sectionId,
      null,
      "explicit null clears"
    )
    await post(
      `/lecturer/content/courses/${courseId}/content`,
      { contentId: itemId, sectionId: sec.json.section.id },
      c1
    )
    eq(
      (
        await post(
          `/lecturer/content/courses/${courseId}/content`,
          { contentId: itemId },
          c2
        )
      ).status,
      403
    )
    eq(
      (
        await call(
          "DELETE",
          `/lecturer/content/courses/${courseId}/content/${itemId}`,
          { cookie: c2 }
        )
      ).status,
      403
    )
    eq(
      (
        await call(
          "DELETE",
          `/lecturer/content/courses/${courseId}/content/${itemId}`,
          { cookie: c1 }
        )
      ).status,
      200
    )
    eq((await get("/lecturer/content/handovers", c1)).status, 404)
    eq((await get("/lecturer/content/items", c1)).status, 200)
  })

  test("staff list content only in branches where they hold content.manage; students buy and cancel only their own purchases", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const lecturerId = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Staff Owned')`
    )
    await q(
      `INSERT INTO role (name, description) VALUES ('content_b1', 'custom'), ('handover_b1', 'custom'), ('handover_b2', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE (r.name = 'content_b1' AND p.code = 'content.manage') OR (r.name LIKE 'handover_%' AND p.code = 'content.handover')`
    )
    const mk = async (role: string, branchId: string) => {
      const u = await newUser()
      await acl.assignRole({ userId: u, roleName: role, branchId, actor: root })
      return staffCookie(u)
    }
    const [mgr, h1, h2] = [
      await mk("content_b1", b1),
      await mk("handover_b1", b1),
      await mk("handover_b2", b2),
    ]

    const body = {
      lecturerId,
      kind: "physical_book",
      title: "Workbook",
      accessType: "paid",
      price: "1200.00",
    }
    eq(
      (await post("/admin/content/items", { ...body, branchIds: [b2] }, mgr))
        .status,
      403
    )
    eq(
      (await post("/admin/content/items", { ...body, branchIds: [] }, mgr))
        .status,
      403
    )
    eq(
      (await post("/admin/content/items", { ...body }, "sms_session=bogus"))
        .status,
      401
    )
    const made = await post(
      "/admin/content/items",
      { ...body, branchIds: [b1] },
      mgr
    )
    eq(made.status, 201)
    const itemId = made.json.item.id as string
    eq(
      (
        await post(
          `/admin/content/items/${itemId}/status`,
          { status: "published" },
          mgr
        )
      ).status,
      200
    )
    eq(
      (
        await call("PATCH", `/admin/content/items/${itemId}`, {
          body: { price: "1500.00" },
          cookie: h1,
        })
      ).status,
      403
    )

    const su = await newUser()
    const stu = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,'CT1','Buyer','2000-01-01')`,
      [su]
    )
    const other = await newUser()
    await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,'CT2','Other Buyer','2000-01-01')`,
      [other]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [stu, b1]
    )
    const sc = await plainCookie(su)
    const bought = await post(`/student/content/${itemId}/purchase`, {}, sc)
    eq(bought.status, 201)
    const purchaseId = String(
      (
        await q(`SELECT id FROM content_purchase WHERE student_id = $1`, [stu])
      )[0]!.id
    )
    eq(
      (
        await post(
          `/student/purchases/${purchaseId}/cancel`,
          {},
          await plainCookie(other)
        )
      ).status,
      404
    )

    const early = await post(
      `/admin/content/purchases/${purchaseId}/hand-over`,
      {},
      h1
    )
    eq([early.status, early.json.error.code], [422, "purchase_not_paid"])
    eq(
      (await post(`/admin/content/purchases/${purchaseId}/hand-over`, {}, h2))
        .status,
      403
    )
    // Force the purchase into the waiting-for-handover state to check branch scoping of the list.
    await q(
      `UPDATE content_purchase SET status = 'paid', channel = 'physical' WHERE id = $1`,
      [purchaseId]
    )
    eq(
      (await get("/admin/content/handovers", h1)).json.handovers.map(
        (x: { purchase: { id: string } }) => x.purchase.id
      ),
      [purchaseId],
      "own branch sees it"
    )
    eq(
      (await get("/admin/content/handovers", h2)).json.handovers,
      [],
      "other branch sees nothing"
    )
    await q(`UPDATE content_purchase SET status = 'pending' WHERE id = $1`, [
      purchaseId,
    ])
    eq((await get("/admin/content/handovers", mgr)).status, 403)

    // The Purchases screen's reads and the desk sale, all under content.handover in the purchase's branch.
    const shown = await get("/admin/content/purchases?q=workb&status=pending&channel=physical&limit=1", h1)
    eq([shown.status, shown.json.total, shown.json.purchases[0].id, shown.json.summary.pending >= 1], [200, 1, purchaseId, true])
    eq((await get("/admin/content/purchases?q=no-such-thing", h1)).json.total, 0)
    eq((await get("/admin/content/purchases", h2)).json.total, 0)
    eq((await get("/admin/content/purchases", mgr)).status, 403)
    eq((await get("/admin/content/purchases?from=2026-02-30", h1)).status, 400)
    eq((await get(`/admin/content/purchases/${purchaseId}`, h1)).json.canCancel, true)
    eq((await get(`/admin/content/purchases/${purchaseId}`, h2)).status, 404)
    eq((await get("/admin/content/sale-options", h1)).json.items.some((i: { id: string }) => i.id === itemId), true)
    eq((await get("/admin/content/sale-options", mgr)).status, 403)
    eq((await get("/admin/content/sale-students?q=zz", h1)).json.students, [])
    eq((await get("/admin/content/sale-students?q=zz", mgr)).status, 403)

    const buyer = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('DESK-1', 'Desk Buyer', '2012-01-01')`)
    const sale = { studentId: buyer, contentId: itemId, branchId: b1 }
    // A student in no branch is reached only by all-branch staff, and one of another branch not at all.
    eq((await post("/admin/content/purchases", sale, h1)).status, 403)
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [buyer, b2])
    eq((await post("/admin/content/purchases", sale, h1)).status, 403)
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,false)`, [buyer, b1])
    eq((await post("/admin/content/purchases", sale, h2)).status, 403)
    eq((await post("/admin/content/purchases", sale, mgr)).status, 403)
    const sold = await post("/admin/content/purchases", sale, h1)
    eq([sold.status, sold.json.existing], [201, false])
    const again = await post("/admin/content/purchases", sale, h1)
    eq([again.status, again.json.existing, again.json.purchaseId], [200, true, sold.json.purchaseId])
    // Asked for in another branch while one waits in b1: someone who only works there is not handed it.
    eq((await post("/admin/content/purchases", { ...sale, branchId: b2 }, h2)).status, 403)
    eq((await post(`/admin/content/purchases/${sold.json.purchaseId}/cancel`, {}, h1)).status, 200)
    const saleTrail = await q(`SELECT action, actor_user_id FROM audit_log WHERE entity_id = $1 ORDER BY created_at, id`, [sold.json.purchaseId])
    eq(saleTrail.map((r) => r.action), ["content_purchase.create", "content_purchase.cancel"])
    eq(saleTrail.every((r) => r.actor_user_id !== null), true)

    // The admin library's reads: scoped to the manager's branch, refused to anyone without the permission, and not offered to lecturers.
    const listed = await get("/admin/content/items?q=workb&kind=physical_book&accessType=paid&status=published&limit=1", mgr)
    eq([listed.status, listed.json.total, listed.json.items[0].id], [200, 1, itemId])
    eq((await get(`/admin/content/items?branchId=${b2}`, mgr)).json.total, 0)
    eq((await get(`/admin/content/items?lecturerId=${lecturerId}`, mgr)).json.total, 1)
    eq((await get("/admin/content/items?q=no-such-title", mgr)).json.total, 0)
    eq((await get("/admin/content/items?limit=101", mgr)).status, 400)
    eq((await get("/admin/content/items", h1)).status, 403)
    eq((await get(`/admin/content/items/${itemId}`, mgr)).json.canManage, true)
    eq((await get(`/admin/content/items/${itemId}`, h1)).status, 403)
    eq((await get("/admin/content/options", mgr)).json.allBranches, false)
    eq((await get("/admin/content/options", h1)).status, 403)

    // Every change through the API names who made it.
    const link = await post("/admin/content/items", { lecturerId, kind: "recording", title: "Link", externalUrl: "https://a.example/1", accessType: "free_registered", branchIds: [b1] }, mgr)
    const linkId = link.json.item.id as string
    eq((await call("PATCH", `/admin/content/items/${linkId}`, { body: { externalUrl: "https://a.example/2" }, cookie: mgr })).json.item.externalUrl, "https://a.example/2")
    eq((await call("PATCH", `/admin/content/items/${linkId}`, { body: { externalUrl: "nope" }, cookie: mgr })).status, 400)
    const course1 = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) SELECT subject_id, $1, 'Audit course', 'program', 'self_paced', false FROM course LIMIT 1`, [b1])
    const sec = await post(`/admin/content/courses/${course1}/sections`, { title: "One" }, mgr)
    eq((await post(`/admin/content/courses/${course1}/content`, { contentId: linkId, sectionId: sec.json.section.id }, mgr)).status, 201)
    eq((await call("DELETE", `/admin/content/courses/${course1}/content/${linkId}`, { cookie: mgr })).status, 200)
    // The manager cannot add a branch they do not hold; the administrator can.
    eq((await post(`/admin/content/items/${linkId}/branches`, { branchIds: [b2] }, mgr)).status, 403)
    eq((await post(`/admin/content/items/${linkId}/branches`, { branchIds: [b2] }, await staffCookie(root))).status, 200)
    const trail = await q(`SELECT action, actor_user_id FROM audit_log WHERE entity_id IN ($1, $2) ORDER BY created_at, id`, [linkId, sec.json.section.id])
    eq(trail.map((r) => r.action), ["content.create", "content.update", "content.section_create", "content.attach", "content.detach", "content.branches"])
    eq(new Set(trail.slice(0, 5).map((r) => r.actor_user_id)).size, 1)
    eq(trail[5]!.actor_user_id, root)
    eq(trail.every((r) => r.actor_user_id !== null), true)
    eq(
      (await post(`/admin/content/purchases/${purchaseId}/cancel`, {}, h2))
        .status,
      403
    )
    eq(
      (await post(`/student/purchases/${purchaseId}/cancel`, {}, sc)).json
        .purchase.status,
      "cancelled"
    )
  })
})

describe("content authorization hardening", () => {
  const MODULES = `'{"parent_portal": true, "content_store": true, "online_exams": true, "lecturer_portal": true, "commissions": true}'::jsonb`
  const link = "https://youtu.be/hardening"

  test("a price or archive change needs content.manage in every branch the item is listed in", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const lecturerId = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Shared Owner')`
    )
    await q(
      `INSERT INTO role (name, description) VALUES ('content_wide', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'content_wide' AND p.code = 'content.manage' ON CONFLICT DO NOTHING`
    )
    const mk = async (...branches: string[]) => {
      const u = await newUser()
      for (const branchId of branches)
        await acl.assignRole({
          userId: u,
          roleName: "content_wide",
          branchId,
          actor: root,
        })
      return staffCookie(u)
    }
    const [onlyA, both, rootC] = [
      await mk(b1),
      await mk(b1, b2),
      await staffCookie(root),
    ]
    const shared = await post(
      "/admin/content/items",
      {
        lecturerId,
        kind: "physical_book",
        title: "Shared Book",
        accessType: "paid",
        price: "1200.00",
        branchIds: [b1, b2],
      },
      rootC
    )
    eq(shared.status, 201)
    const sid = shared.json.item.id as string
    const single = await post(
      "/admin/content/items",
      {
        lecturerId,
        kind: "physical_book",
        title: "Single Book",
        accessType: "paid",
        price: "900.00",
        branchIds: [b1],
      },
      onlyA
    )
    eq(single.status, 201)
    const oid = single.json.item.id as string

    // the manager of one of two listing branches cannot reprice or archive the shared item
    eq(
      (
        await call("PATCH", `/admin/content/items/${sid}`, {
          body: { price: "1.00" },
          cookie: onlyA,
        })
      ).status,
      403
    )
    eq(
      (
        await post(
          `/admin/content/items/${sid}/status`,
          { status: "archived" },
          onlyA
        )
      ).status,
      403
    )
    eq(
      String(
        (
          await q(
            `SELECT price::text AS p, status FROM content_item WHERE id = $1`,
            [sid]
          )
        )[0]!.p
      ),
      "1200.00"
    )
    eq(
      String(
        (await q(`SELECT status FROM content_item WHERE id = $1`, [sid]))[0]!
          .status
      ) !== "archived",
      true
    )
    // staff of every listing branch, and an all-branches role, still can
    eq(
      (
        await call("PATCH", `/admin/content/items/${sid}`, {
          body: { price: "1300.00" },
          cookie: both,
        })
      ).json.item.price,
      "1300.00"
    )
    eq(
      (
        await post(
          `/admin/content/items/${sid}/status`,
          { status: "published" },
          rootC
        )
      ).status,
      200
    )
    // a single-branch item stays manageable by that branch's manager
    eq(
      (
        await call("PATCH", `/admin/content/items/${oid}`, {
          body: { price: "950.00" },
          cookie: onlyA,
        })
      ).status,
      200
    )
    eq(
      (
        await post(
          `/admin/content/items/${oid}/status`,
          { status: "published" },
          onlyA
        )
      ).status,
      200
    )
    eq(
      (
        await post(
          `/admin/content/items/${oid}/status`,
          { status: "archived" },
          onlyA
        )
      ).status,
      200
    )
    // an item listed nowhere is for all-branches staff only
    const unlisted = await post(
      "/admin/content/items",
      {
        lecturerId,
        kind: "recording",
        title: "Unlisted",
        externalUrl: link,
        accessType: "course",
        branchIds: [],
      },
      rootC
    )
    eq(unlisted.status, 201)
    eq(
      (
        await call("PATCH", `/admin/content/items/${unlisted.json.item.id}`, {
          body: { title: "Renamed" },
          cookie: onlyA,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/content/items/${unlisted.json.item.id}`, {
          body: { title: "Renamed" },
          cookie: rootC,
        })
      ).status,
      200
    )
  })

  test("a lecturer without the role's content.manage cannot create; a co-teacher cannot unlink another lecturer's item", async () => {
    await q(`UPDATE organization SET enabled_modules = ${MODULES}`)
    const subj = await id(
      `INSERT INTO subject (name) VALUES ('Hardening Content')`
    )
    const courseId = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Shared Course','class','scheduled',false)`,
      [subj, b1]
    )
    const [u1, u2, u3] = [await newUser(), await newUser(), await newUser()]
    const [l1, l2, l3] = [
      await id(
        `INSERT INTO lecturer (full_name, user_id) VALUES ('Owner', $1)`,
        [u1]
      ),
      await id(
        `INSERT INTO lecturer (full_name, user_id) VALUES ('Co Teacher', $1)`,
        [u2]
      ),
      await id(
        `INSERT INTO lecturer (full_name, user_id) VALUES ('Revoked', $1)`,
        [u3]
      ),
    ]
    for (const l of [l1, l2, l3])
      await acl.setLecturerPortal({ lecturerId: l, enabled: true, actor: root })
    for (const l of [l1, l2, l3])
      await q(
        `INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`,
        [courseId, l]
      )
    const [c1, c2, c3] = [
      await plainCookie(u1),
      await plainCookie(u2),
      await plainCookie(u3),
    ]

    // unlink: both teach the course, only the owner may remove the owner's item from it
    const made = await post(
      "/lecturer/content/items",
      {
        kind: "recording",
        title: "Owner Lesson",
        externalUrl: link,
        accessType: "free_registered",
        branchIds: [b1],
      },
      c1
    )
    eq(made.status, 201)
    const itemId = made.json.item.id as string
    eq(
      (
        await post(
          `/lecturer/content/courses/${courseId}/content`,
          { contentId: itemId },
          c1
        )
      ).status,
      201
    )
    eq(
      (
        await call(
          "DELETE",
          `/lecturer/content/courses/${courseId}/content/${itemId}`,
          { cookie: c2 }
        )
      ).status,
      403
    )
    eq(
      (
        await q(
          `SELECT count(*)::int AS c FROM course_content WHERE course_id = $1 AND content_id = $2`,
          [courseId, itemId]
        )
      )[0]!.c,
      1,
      "link kept"
    )
    eq(
      (
        await call(
          "DELETE",
          `/lecturer/content/courses/${courseId}/content/${itemId}`,
          { cookie: c1 }
        )
      ).status,
      200
    )

    // create: the lecturer role without content.manage, portal still open
    await q(
      `DELETE FROM role_permission WHERE role_id = (SELECT id FROM role WHERE name = 'lecturer') AND permission_id = (SELECT id FROM permission WHERE code = 'content.manage')`
    )
    try {
      const noPerm = await post(
        "/lecturer/content/items",
        {
          kind: "recording",
          title: "Orphan",
          externalUrl: link,
          accessType: "course",
        },
        c3
      )
      eq([noPerm.status, noPerm.json.error.code], [403, "forbidden"])
      eq(
        (
          await post(
            "/lecturer/content/items",
            {
              kind: "recording",
              title: "Orphan 2",
              externalUrl: link,
              accessType: "free_registered",
              branchIds: [b1],
            },
            c3
          )
        ).status,
        403
      )
      eq(
        (
          await q(
            `SELECT count(*)::int AS c FROM content_item WHERE title LIKE 'Orphan%'`
          )
        )[0]!.c,
        0,
        "nothing created"
      )
    } finally {
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'lecturer' AND p.code = 'content.manage' ON CONFLICT DO NOTHING`
      )
    }
    eq(
      (
        await post(
          "/lecturer/content/items",
          {
            kind: "recording",
            title: "Fine again",
            externalUrl: link,
            accessType: "course",
          },
          c3
        )
      ).status,
      201
    )
  })
})

describe("notices", () => {
  test("staff write notices in their own branch; students and parents read what is aimed at them", async () => {
    await q(`DELETE FROM notice`)
    await q(
      `INSERT INTO role (name, description) VALUES ('notice_b1', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'notice_b1' AND p.code = 'notices.manage' ON CONFLICT DO NOTHING`
    )
    const wu = await newUser()
    await acl.assignRole({
      userId: wu,
      roleName: "notice_b1",
      branchId: b1,
      actor: root,
    })
    const w = await staffCookie(wu)

    eq(
      (
        await post(
          "/admin/notices",
          { branchId: b2, title: "Kandy", body: "x" },
          w
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/notices",
          { branchId: b2.toUpperCase(), title: "Kandy", body: "x" },
          w
        )
      ).status,
      403
    )
    const own = await post(
      "/admin/notices",
      { branchId: b1.toUpperCase(), title: "Own branch", body: "x" },
      w
    )
    eq([own.status, own.json.notice.branchId], [201, b1])
    eq(
      (
        await call("DELETE", `/admin/notices/${own.json.notice.id}`, {
          cookie: w,
        })
      ).status,
      200
    )
    eq(
      (
        await post(
          "/admin/notices",
          { branchId: null, title: "Org", body: "x" },
          w
        )
      ).status,
      403
    )
    eq(
      (await post("/admin/notices", { branchId: b1, title: " ", body: "x" }, w))
        .json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/notices",
          { branchId: b1, title: "t", body: "x", extra: 1 },
          w
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/notices",
          { branchId: b1, title: "t", body: "x" },
          "sms_session=bogus"
        )
      ).status,
      401
    )

    const su = await newUser()
    const stu = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,'NT1','Reader','2000-01-01')`,
      [su]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [stu, b1]
    )
    const other = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('NT2','Other','2000-01-01')`
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [other, b1]
    )

    const all = await post(
      "/admin/notices",
      { branchId: b1, title: "Hello all", body: "x" },
      w
    )
    eq(all.status, 201)
    await post(
      "/admin/notices",
      {
        branchId: b1,
        title: "Only Reader",
        body: "x",
        targets: [{ type: "student", id: stu }],
      },
      w
    )
    await post(
      "/admin/notices",
      {
        branchId: b1,
        title: "Only Other",
        body: "x",
        targets: [{ type: "student", id: other }],
      },
      w
    )
    await post(
      "/admin/notices",
      { branchId: null, title: "Org wide", body: "x" },
      await staffCookie(root)
    )
    const kandy = await post(
      "/admin/notices",
      { branchId: b2, title: "Kandy only", body: "x" },
      await staffCookie(root)
    )

    const sc = await plainCookie(su)
    eq(
      (await get("/student/notices", sc)).json.notices
        .map((n: { title: string }) => n.title)
        .sort(),
      ["Hello all", "Only Reader", "Org wide"]
    )

    const pu = await newUser({
      username: "parent-94771230001",
      phone: "94771230001",
      password: false,
    })
    const g = await id(
      `INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('NParent','94771230001',$1,true)`,
      [pu]
    )
    await q(
      `INSERT INTO student_guardian (student_id, guardian_id, relationship, is_primary) VALUES ($1,$2,'mother',true)`,
      [stu, g]
    )
    await post("/auth/first-login/code", { phone: "94771230001" })
    const first = await post("/auth/first-login", { phone: "94771230001", code: smsSent.at(-1)!.body.match(/\d{6}/)![0] })
    const pc =
      (
        await post(
          "/auth/set-password",
          { newPassword: "my new password 2" },
          first.cookie
        )
      ).cookie ?? first.cookie
    eq(
      (await get("/parent/notices", pc)).json.notices
        .map((n: { title: string }) => n.title)
        .sort(),
      ["Hello all", "Only Reader", "Org wide"]
    )
    eq((await get("/admin/notices", sc)).status, 403)
    eq((await get("/student/notices", pc)).status, 403)

    // neither portal is told who else a notice was for; a parent is told which of their own children it concerns
    const mineOnly = (await get("/student/notices", sc)).json.notices[0]
    eq(Object.keys(mineOnly).sort(), ["body", "expiresAt", "id", "publishedAt", "title"])
    const forKids = (await get("/parent/notices", pc)).json.notices
    eq(
      forKids.map((n: { children: string[] }) => n.children.length),
      [1, 1, 1]
    )

    // alerts belong to the signed-in user, whichever portal they are read through
    const alert = (userId: string) =>
      id(
        `INSERT INTO notification (user_id, channel, event, event_key, status, sent_at) VALUES ($1,'in_app','notice',gen_random_uuid()::text,'sent',now())`,
        [userId]
      )
    const mine = await alert(su)
    const hers = await alert(pu)
    eq((await get("/student/notifications", sc)).json.notifications.map((n: { id: string }) => n.id), [mine])
    eq((await get("/parent/notifications", pc)).json.notifications.map((n: { id: string }) => n.id), [hers])
    eq((await get("/student/notifications", pc)).status, 403)
    eq((await get("/parent/notifications/unread", sc)).status, 403)
    eq((await post("/student/notifications/read", { ids: [hers] }, sc)).json.read, 0)
    eq((await post("/student/notifications/read-all", { upTo: hers }, sc)).json.read, 0)
    eq((await get("/parent/notifications/unread", pc)).json.unread, 1)
    eq((await post("/student/notifications/read", { ids: [] }, sc)).status, 400)
    eq((await post("/student/notifications/read", { ids: [mine] }, sc)).json.read, 1)
    eq((await get("/student/notifications/unread", sc)).json.unread, 0)
    eq((await post("/parent/notifications/read-all", { upTo: hers }, pc)).json.read, 1)

    // messages to the office: each portal reaches only its own conversations
    const choices = (await get("/parent/messages/options", pc)).json.children
    const child = choices[0]
    const opened = await post("/parent/messages", { studentId: child.id, branchId: child.branches[0].id, subject: "Question", body: "Hello" }, pc)
    eq(opened.status, 201)
    const thread = opened.json.id
    eq((await get("/parent/messages", pc)).json.threads.map((t: { id: string }) => t.id), [thread])
    eq((await get("/student/messages", sc)).json.threads, [])
    eq((await get(`/student/messages/${thread}`, sc)).status, 404)
    eq((await post(`/student/messages/${thread}`, { body: "x" }, sc)).status, 404)
    eq((await get("/parent/messages", sc)).status, 403)
    eq((await get("/student/messages/options", pc)).status, 403)
    eq((await get("/parent/messages/unread", pc)).json.unread, 0)
    eq((await get("/parent/messages/not-an-id", pc)).status, 400)
    eq((await post("/parent/messages", { studentId: child.id, branchId: child.branches[0].id, subject: "x", body: "y", officeBranchId: null }, pc)).status, 400)
    // to an office or to a teacher, never both
    eq((await post("/parent/messages", { studentId: child.id, branchId: child.branches[0].id, lecturerId: child.id, courseId: child.id, subject: "x", body: "y" }, pc)).status, 400)
    eq((await post("/parent/messages", { studentId: child.id, lecturerId: child.id, subject: "x", body: "y" }, pc)).status, 400)
    eq((await get("/lecturer/messages", pc)).status, 403)
    const sent = await post(`/parent/messages/${thread}`, { body: "Again" }, pc)
    eq(sent.status, 201)
    eq((await post(`/parent/messages/${thread}/read`, { upTo: sent.json.id }, pc)).status, 200)
    eq((await get(`/parent/messages/${thread}`, pc)).json.messages.length, 2)

    // management lists and edits are branch-scoped
    eq(
      (await get("/admin/notices", w)).json.notices.every(
        (n: { branchId: string }) => n.branchId === b1
      ),
      true
    )
    eq((await get(`/admin/notices/${kandy.json.notice.id}`, w)).status, 403)
    eq(
      (
        await call("PATCH", `/admin/notices/${kandy.json.notice.id}`, {
          body: { title: "Hacked" },
          cookie: w,
        })
      ).status,
      403
    )
    eq(
      (
        await call("DELETE", `/admin/notices/${kandy.json.notice.id}`, {
          cookie: w,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/notices/${all.json.notice.id}`, {
          body: { title: "Hello everyone" },
          cookie: w,
        })
      ).json.notice.title,
      "Hello everyone"
    )
    eq(
      (
        await call("DELETE", `/admin/notices/${all.json.notice.id}`, {
          cookie: w,
        })
      ).status,
      200
    )
    eq((await get(`/admin/notices/${all.json.notice.id}`, w)).status, 404)
    eq((await get("/admin/notices/mine", w)).json.notices, [])
  })
})

describe("reports", () => {
  test("owner reports are branch-scoped and need reports.read", async () => {
    await q(
      `INSERT INTO role (name, description) VALUES ('report_b1', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'report_b1' AND p.code = 'reports.read' ON CONFLICT DO NOTHING`
    )
    const vu = await newUser()
    await acl.assignRole({
      userId: vu,
      roleName: "report_b1",
      branchId: b1,
      actor: root,
    })
    const viewer = await staffCookie(vu)
    const rootC = await staffCookie(root)
    const hu = await newUser()
    await acl.assignRole({
      userId: hu,
      roleName: "payment_handler",
      branchId: b1,
      actor: root,
    })

    const mk = async (no: string, b: string, due: string, total: string) => {
      const s = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2010-01-01')`,
        [no, `Debtor ${no}`]
      )
      await q(
        `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
        [s, b]
      )
      await q(
        `INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, total) VALUES ($1,$2,'2026-01-01',$3,$4,$4)`,
        [s, b, due, total]
      )
    }
    await mk("RP1", b1, "2027-03-01", "111.00")
    await mk("RP2", b2, "2027-03-01", "222.00")

    const names = (r: {
      json: { report: { rows: { studentNo: string }[] } }
    }) =>
      r.json.report.rows
        .map((x) => x.studentNo)
        .filter((x) => x.startsWith("RP"))
        .sort()
    eq(names(await get("/admin/reports/overdue", rootC)), ["RP1", "RP2"])
    eq(names(await get("/admin/reports/overdue", viewer)), ["RP1"])
    eq((await get(`/admin/reports/overdue?branchId=${b2}`, viewer)).status, 403)
    eq(
      (await get(`/admin/reports/overdue?branchId=${b2.toUpperCase()}`, viewer))
        .status,
      403
    )
    eq(
      names(
        await get(`/admin/reports/overdue?branchId=${b1.toUpperCase()}`, viewer)
      ),
      ["RP1"]
    )
    eq(
      (
        await get(
          `/admin/reports/collections?from=2027-03-01&to=2027-03-31&branchId=${b1.toUpperCase()}`,
          viewer
        )
      ).status,
      200
    )
    eq(names(await get(`/admin/reports/overdue?branchId=${b2}`, rootC)), [
      "RP2",
    ])
    eq((await get("/admin/reports/overdue", await staffCookie(hu))).status, 403)
    eq((await get("/admin/reports/overdue", "sms_session=bogus")).status, 401)
    eq((await get("/admin/reports/overdue?limit=0", rootC)).status, 400)
    eq((await get("/admin/reports/overdue?surprise=1", rootC)).status, 400)

    const ok = await get(
      "/admin/reports/collections?from=2027-03-01&to=2027-03-31",
      viewer
    )
    eq(
      [ok.status, ok.json.report.from, typeof ok.json.report.collected],
      [200, "2027-03-01", "string"]
    )
    eq(
      (
        await get(
          "/admin/reports/collections?from=2027-03-31&to=2027-03-01",
          viewer
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (await get("/admin/reports/collections?from=2027-03-01", viewer)).status,
      400
    )
    eq(
      (
        await get(
          `/admin/reports/collections?from=2027-03-01&to=2027-03-31&branchId=${b2}`,
          viewer
        )
      ).status,
      403
    )
    eq(
      (
        await get(
          "/admin/reports/collections?from=2027-03-01&to=2027-03-31",
          await staffCookie(hu)
        )
      ).status,
      403
    )
  })
})

describe("guardians and commission rules", () => {
  test("guardian routes are checked through the student's branches", async () => {
    await q(
      `INSERT INTO role (name, description) VALUES ('guardian_b1', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'guardian_b1' AND p.code = 'guardians.manage' ON CONFLICT DO NOTHING`
    )
    const eu = await newUser()
    await acl.assignRole({
      userId: eu,
      roleName: "guardian_b1",
      branchId: b1,
      actor: root,
    })
    const editor = await staffCookie(eu)
    const mkKid = async (no: string, b: string) => {
      const s = await id(
        `INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2018-01-01')`,
        [no, `Kid ${no}`]
      )
      await q(
        `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
        [s, b]
      )
      return s
    }
    const near = await mkKid("GA1", b1)
    const far = await mkKid("GA2", b2)

    const made = await post(
      `/admin/students/${near}/guardians`,
      { fullName: "Route Mum", phone: "0779990001", relationship: "mother" },
      editor
    )
    eq(
      [made.status, made.json.link.isPrimary, made.json.link.created],
      [201, true, true]
    )
    const gid = made.json.link.guardianId as string
    eq(
      (
        await post(
          `/admin/students/${far}/guardians`,
          { fullName: "X", phone: "0779990002" },
          editor
        )
      ).status,
      403
    )
    const dupLink = await post(
      `/admin/students/${near}/guardians`,
      { fullName: "Route Mum", phone: "0779990001" },
      editor
    )
    eq([dupLink.status, dupLink.json.error.code], [409, "guardian_linked"])
    eq(
      (
        await post(
          `/admin/students/${near}/guardians`,
          { fullName: "X", phone: "0779990003", extra: 1 },
          editor
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          `/admin/students/${near}/guardians`,
          { fullName: "X", phone: "bad" },
          editor
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          `/admin/students/${near}/guardians`,
          { fullName: "X", phone: "0779990004" },
          "sms_session=bogus"
        )
      ).status,
      401
    )

    eq(
      (
        await call("PATCH", `/admin/guardians/${gid}`, {
          body: { address: "Kandy road" },
          cookie: editor,
        })
      ).json.guardian.address,
      "Kandy road"
    )
    const dad = await post(
      `/admin/students/${near}/guardians`,
      { fullName: "Route Dad", phone: "0779990005" },
      editor
    )
    eq(
      (
        await call(
          "PATCH",
          `/admin/students/${near}/guardians/${dad.json.link.guardianId}`,
          { body: { isPrimary: true, relationship: "father" }, cookie: editor }
        )
      ).json.link.isPrimary,
      true
    )
    eq(
      (
        await call(
          "PATCH",
          `/admin/students/${near}/guardians/${dad.json.link.guardianId}`,
          { body: { isPrimary: false }, cookie: editor }
        )
      ).status,
      400
    )
    const taken = await post(
      `/admin/guardians/${gid}/phone`,
      { phone: "0779990005" },
      editor
    )
    eq([taken.status, taken.json.error.code], [409, "phone_taken"])
    eq(
      (
        await post(
          `/admin/guardians/${gid}/phone`,
          { phone: "0779990006" },
          editor
        )
      ).json.guardian.phone,
      "94779990006"
    )

    const farG = await post(
      `/admin/students/${far}/guardians`,
      { fullName: "Far Mum", phone: "0779990007" },
      await staffCookie(root)
    )
    eq(
      (
        await call("PATCH", `/admin/guardians/${farG.json.link.guardianId}`, {
          body: { address: "x" },
          cookie: editor,
        })
      ).status,
      403
    )
    eq(
      (
        await post(
          `/admin/guardians/${farG.json.link.guardianId}/phone`,
          { phone: "0779990008" },
          editor
        )
      ).status,
      403
    )
    eq(
      (
        await call(
          "DELETE",
          `/admin/students/${far}/guardians/${farG.json.link.guardianId}`,
          { cookie: editor }
        )
      ).status,
      403
    )
    eq(
      (
        await call(
          "DELETE",
          `/admin/students/${near}/guardians/${dad.json.link.guardianId}`,
          { cookie: editor }
        )
      ).status,
      200
    )
    eq(
      (
        await call("DELETE", `/admin/students/${near}/guardians/${gid}`, {
          cookie: editor,
        })
      ).json.error.code,
      "guardian_required"
    )
  })

  test("organization route: any staff member reads the settings without the signing key; others are refused; branch staff cannot write", async () => {
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)
    await q(
      `UPDATE organization SET timezone = 'Asia/Dubai', signing_key_ref = 'secret-ref-xyz'`
    )

    eq((await get("/admin/organization", "sms_session=bogus")).status, 401)
    eq((await get("/admin/organization", await plainCookie(await newUser()))).status, 403)
    const seen = await get("/admin/organization", staffC)
    eq(
      [
        seen.status,
        seen.json.organization.timezone,
        seen.json.organization.signingKeyConfigured,
        JSON.stringify(seen.json).includes("secret-ref-xyz"),
      ],
      [200, "Asia/Dubai", true, false]
    )
    eq(seen.json.organization.canUpdate, false)
    eq((await get("/admin/organization", await staffCookie(root))).json.organization.canUpdate, true)
    eq((await post("/admin/organization", { timezone: "UTC" }, staffC)).status, 404)
    eq(
      (
        await call("PATCH", "/admin/organization", {
          body: { changes: { overdueGraceDays: 3 }, expected: { overdueGraceDays: 7 } },
          cookie: staffC,
        })
      ).status,
      403
    )
    await q(`UPDATE organization SET timezone = 'UTC', signing_key_ref = NULL`)
  })

  test("organization route: a root administrator saves with the values it loaded; a stale, locked, invalid or malformed save is refused with the right status", async () => {
    const rootC = await staffCookie(root)
    await q(`UPDATE organization SET overdue_grace_days = 7, guardian_required_below_age = 16, signing_key_ref = 'secret-ref-abc'`)
    const patch = (body: unknown, cookie = rootC) => call("PATCH", "/admin/organization", { body, cookie })

    eq((await patch({ changes: { overdueGraceDays: 3 }, expected: { overdueGraceDays: 7 } }, "sms_session=bogus")).status, 401)

    const ok = await patch({ changes: { overdueGraceDays: 3, guardianRequiredBelowAge: 14 }, expected: { overdueGraceDays: 7, guardianRequiredBelowAge: 16 } })
    eq([ok.status, ok.json.organization.overdueGraceDays, ok.json.organization.guardianRequiredBelowAge], [200, 3, 14])
    eq(JSON.stringify(ok.json).includes("secret-ref-abc"), false)
    eq((await get("/admin/organization", rootC)).json.organization.overdueGraceDays, 3)

    // the same old copy again: 409
    const stale = await patch({ changes: { overdueGraceDays: 5 }, expected: { overdueGraceDays: 7 } })
    eq([stale.status, stale.json.error.code], [409, "settings_changed"])
    // locked field: 400
    const locked = await patch({ changes: { currency: "USD" }, expected: {} })
    eq([locked.status, locked.json.error.code], [400, "invalid_input"])
    // invalid value: 400; nothing to change: 400
    eq((await patch({ changes: { guardianRequiredBelowAge: 99 }, expected: { guardianRequiredBelowAge: 14 } })).status, 400)
    eq((await patch({ changes: { overdueGraceDays: 3 }, expected: { overdueGraceDays: 3 } })).status, 400)
    // malformed bodies: 400
    eq((await patch({ changes: { overdueGraceDays: 4 } })).status, 400)
    eq((await patch({ changes: [], expected: {} })).status, 400)
    eq((await patch("nonsense")).status, 400)
    eq((await q(`SELECT overdue_grace_days FROM organization`))[0]!.overdue_grace_days, 3)
    await q(`UPDATE organization SET signing_key_ref = NULL, overdue_grace_days = 7, guardian_required_below_age = 16`)
  })

  test("branch routes: staff list their own branches, only an all-branches branches.manage changes them", async () => {
    const rootC = await staffCookie(root)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    // reading: signed out is 401; branch staff see their branch only; the all-branches administrator sees every one
    eq((await get("/admin/branches", "sms_session=bogus")).status, 401)
    eq(
      (await get("/admin/branches", staffC)).json.branches.map(
        (b: { id: string }) => b.id
      ),
      [b1]
    )
    const all = await get("/admin/branches", rootC)
    eq(
      [
        all.status,
        all.json.branches.length >= 1,
        all.json.branches.some((b: { isDefault: boolean }) => b.isDefault),
      ],
      [200, true, true]
    )

    // changing: branch staff are refused whatever they ask for
    eq((await post("/admin/branches", { name: "Sneaky" }, staffC)).status, 403)
    eq(
      (
        await call("PATCH", `/admin/branches/${b1}`, {
          body: { name: "Renamed" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (await post(`/admin/branches/${b1}/default`, undefined, staffC)).status,
      403
    )
    eq(
      (await post("/admin/branches", { name: "Sneaky" }, "sms_session=bogus"))
        .status,
      401
    )

    const made = await post(
      "/admin/branches",
      { name: " API Branch ", address: "1 Road", phone: "011 222 3333" },
      rootC
    )
    eq(
      [made.status, made.json.branch.name, made.json.branch.isDefault],
      [201, "API Branch", false]
    )
    const bid = made.json.branch.id as string
    eq(
      (await post("/admin/branches", { name: "api branch" }, rootC)).json.error
        .code,
      "invalid_input"
    )
    eq(
      (await post("/admin/branches", { name: "x", surprise: 1 }, rootC)).status,
      400
    )
    eq((await post("/admin/branches", { name: 5 }, rootC)).status, 400)
    eq(
      (
        await post(
          "/admin/branches",
          { name: "Default says no", isDefault: "yes" },
          rootC
        )
      ).status,
      400
    )

    const edited = await call("PATCH", `/admin/branches/${bid}`, {
      body: { address: null, phone: "011 999 0000" },
      cookie: rootC,
    })
    eq(
      [
        edited.status,
        edited.json.branch.address,
        edited.json.branch.phone,
        edited.json.branch.name,
      ],
      [200, null, "011 999 0000", "API Branch"]
    )
    eq(
      (
        await call("PATCH", `/admin/branches/${bid}`, {
          body: { isDefault: true },
          cookie: rootC,
        })
      ).status,
      400
    ) // the default has its own route
    eq(
      (
        await call("PATCH", "/admin/branches/not-a-uuid", {
          body: { name: "x" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/branches/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: rootC }
        )
      ).status,
      404
    )

    const dflt = await post(`/admin/branches/${bid}/default`, undefined, rootC)
    eq([dflt.status, dflt.json.branch.isDefault], [200, true])
    eq(
      (await get("/admin/branches", rootC)).json.branches
        .filter((b: { isDefault: boolean }) => b.isDefault)
        .map((b: { id: string }) => b.id),
      [bid]
    )
    eq(
      (
        await post(
          "/admin/branches/00000000-0000-4000-8000-000000000000/default",
          undefined,
          rootC
        )
      ).status,
      404
    )
  })

  test("grade level routes: staff list them, only an all-branches courses.manage adds or edits, the ordinal is never sent", async () => {
    const rootC = await staffCookie(root)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    eq((await get("/admin/grade-levels", "sms_session=bogus")).status, 401)
    const seen = await get("/admin/grade-levels", staffC)
    eq(
      [
        seen.status,
        seen.json.gradeLevels.length,
        seen.json.gradeLevels[0].name,
        seen.json.gradeLevels[0].ordinal,
      ],
      [200, 13, "Grade 1", 1]
    )

    eq(
      (
        await post(
          "/admin/grade-levels",
          { name: "Grade 14", stage: "advanced_level" },
          staffC
        )
      ).status,
      403
    )
    eq(
      (
        await call(
          "PATCH",
          `/admin/grade-levels/${seen.json.gradeLevels[0].id}`,
          { body: { name: "Renamed" }, cookie: staffC }
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/grade-levels",
          { name: "Grade 14", stage: "advanced_level" },
          "sms_session=bogus"
        )
      ).status,
      401
    )

    const made = await post(
      "/admin/grade-levels",
      { name: " API Grade ", stage: "primary" },
      rootC
    )
    eq(
      [made.status, made.json.gradeLevel.name, made.json.gradeLevel.ordinal],
      [201, "API Grade", 14]
    )
    const gid = made.json.gradeLevel.id as string
    eq(
      (
        await post(
          "/admin/grade-levels",
          { name: "api grade", stage: "primary" },
          rootC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/grade-levels",
          { name: "Bad stage", stage: "college" },
          rootC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/grade-levels",
          { name: "Sets ordinal", stage: "primary", ordinal: 1 },
          rootC
        )
      ).status,
      400
    )
    eq(
      (await post("/admin/grade-levels", { name: "No stage" }, rootC)).status,
      400
    )

    const edited = await call("PATCH", `/admin/grade-levels/${gid}`, {
      body: { stage: "junior" },
      cookie: rootC,
    })
    eq(
      [
        edited.status,
        edited.json.gradeLevel.stage,
        edited.json.gradeLevel.name,
        edited.json.gradeLevel.ordinal,
      ],
      [200, "junior", "API Grade", 14]
    )
    eq(
      (
        await call("PATCH", `/admin/grade-levels/${gid}`, {
          body: { ordinal: 3 },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", "/admin/grade-levels/not-a-uuid", {
          body: { name: "x" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/grade-levels/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: rootC }
        )
      ).status,
      404
    )
  })

  test("subject routes: staff list them, only an all-branches courses.manage adds or edits", async () => {
    const rootC = await staffCookie(root)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    eq((await get("/admin/subjects", "sms_session=bogus")).status, 401)
    eq((await get("/admin/subjects", staffC)).status, 200)
    eq((await post("/admin/subjects", { name: "Sneaky" }, staffC)).status, 403)
    eq(
      (await post("/admin/subjects", { name: "Sneaky" }, "sms_session=bogus"))
        .status,
      401
    )

    const made = await post(
      "/admin/subjects",
      { name: " API Subject ", code: "api-1" },
      rootC
    )
    eq(
      [
        made.status,
        made.json.subject.name,
        made.json.subject.code,
        made.json.subject.courseCount,
      ],
      [201, "API Subject", "API-1", 0]
    )
    const sid = made.json.subject.id as string
    eq(
      (
        await call("PATCH", `/admin/subjects/${sid}`, {
          body: { name: "Renamed" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (await post("/admin/subjects", { name: "api subject" }, rootC)).json.error
        .code,
      "invalid_input"
    )
    eq(
      (await post("/admin/subjects", { name: "Other", code: "API-1" }, rootC))
        .json.error.code,
      "invalid_input"
    )
    eq(
      (await post("/admin/subjects", { name: "x", surprise: 1 }, rootC)).status,
      400
    )
    eq((await post("/admin/subjects", { code: "NONAME" }, rootC)).status, 400)

    const edited = await call("PATCH", `/admin/subjects/${sid}`, {
      body: { code: null },
      cookie: rootC,
    })
    eq(
      [edited.status, edited.json.subject.code, edited.json.subject.name],
      [200, null, "API Subject"]
    )
    eq(
      (
        await call("PATCH", `/admin/subjects/${sid}`, {
          body: { id: sid },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", "/admin/subjects/not-a-uuid", {
          body: { name: "x" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/subjects/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: rootC }
        )
      ).status,
      404
    )
    eq(
      (await get("/admin/subjects", staffC)).json.subjects.some(
        (s: { id: string }) => s.id === sid
      ),
      true
    )
  })

  test("lecturer routes: staff list the lecturers of their branches, only an all-branches lecturers.manage adds or edits", async () => {
    const rootC = await staffCookie(root)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    eq((await get("/admin/lecturers", "sms_session=bogus")).status, 401)
    eq(
      (
        await post(
          "/admin/lecturers",
          { fullName: "Sneaky", branchIds: [b1] },
          staffC
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/lecturers",
          { fullName: "Sneaky", branchIds: [b1] },
          "sms_session=bogus"
        )
      ).status,
      401
    )

    const made = await post(
      "/admin/lecturers",
      {
        fullName: " API Lecturer ",
        qualification: "B.Sc.",
        branchIds: [b1, b2],
      },
      rootC
    )
    eq(
      [
        made.status,
        made.json.lecturer.fullName,
        made.json.lecturer.branches.length,
        made.json.lecturer.portalEnabled,
      ],
      [201, "API Lecturer", 2, false]
    )
    const lid = made.json.lecturer.id as string

    // the list says whether the caller may add and edit, so the screen can hide its controls (the writes still check)
    eq((await get("/admin/lecturers", rootC)).json.canManage, true)
    eq((await get("/admin/lecturers", staffC)).json.canManage, false)

    // branch staff see the lecturer with their own branch only
    const seen = (await get("/admin/lecturers", staffC)).json.lecturers.find(
      (l: { id: string }) => l.id === lid
    )
    eq(
      seen.branches.map((b: { id: string }) => b.id),
      [b1]
    )
    const only2 = await post(
      "/admin/lecturers",
      { fullName: "Only Two", branchIds: [b2] },
      rootC
    )
    eq(
      (await get("/admin/lecturers", staffC)).json.lecturers.some(
        (l: { id: string }) => l.id === only2.json.lecturer.id
      ),
      false
    )

    eq(
      (
        await call("PATCH", `/admin/lecturers/${lid}`, {
          body: { fullName: "Renamed" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/lecturers",
          { fullName: "No branches", branchIds: [] },
          rootC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/lecturers",
          { fullName: "x", branchIds: ["nope"] },
          rootC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/lecturers",
          { fullName: "x", branchIds: [b1], portalEnabled: true },
          rootC
        )
      ).status,
      400
    ) // the portal is not set here
    eq((await post("/admin/lecturers", { branchIds: [b1] }, rootC)).status, 400)

    const edited = await call("PATCH", `/admin/lecturers/${lid}`, {
      body: { qualification: null, branchIds: [b1] },
      cookie: rootC,
    })
    eq(
      [
        edited.status,
        edited.json.lecturer.qualification,
        edited.json.lecturer.branches.length,
        edited.json.lecturer.fullName,
      ],
      [200, null, 1, "API Lecturer"]
    )
    eq(
      (
        await call("PATCH", `/admin/lecturers/${lid}`, {
          body: { portalEnabled: true },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", "/admin/lecturers/not-a-uuid", {
          body: { fullName: "x" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/lecturers/00000000-0000-4000-8000-000000000000",
          { body: { fullName: "x" }, cookie: rootC }
        )
      ).status,
      404
    )
  })

  test("class setup route: both permissions in the branch, one class per grade with its own price, strict bodies, nothing saved on a refusal", async () => {
    const rootC = await staffCookie(root)
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Class Route Subject')`
    )
    const termId = await id(
      `INSERT INTO academic_term (name, starts_on, ends_on) VALUES ('Class Route Term', '2060-01-01', '2060-12-31')`
    )
    const grades = await q(
      `SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`
    )
    const [ga, gb] = [String(grades[0]!.id), String(grades[1]!.id)]
    await q(
      `INSERT INTO role (name, description) VALUES ('class_route_both', 'custom'), ('class_route_courses', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'class_route_both' AND p.code IN ('courses.manage', 'fees.manage')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'class_route_courses' AND p.code = 'courses.manage'`
    )
    const cookieFor = async (roleName: string, branch: string) => {
      const u = await newUser()
      await acl.assignRole({
        userId: u,
        roleName,
        branchId: branch,
        actor: root,
      })
      return staffCookie(u)
    }
    const both = await cookieFor("class_route_both", b1)
    const coursesOnly = await cookieFor("class_route_courses", b1)
    const counselor = await cookieFor("student_counselor", b1)
    const teacher = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Class Route Teacher')`
    )
    await q(
      `INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1, $2)`,
      [teacher, b1]
    )
    const body = (extra: Record<string, unknown> = {}) => ({
      branchId: b1,
      subjectId: subjId,
      termId,
      groupName: "Class route group",
      deliveryMode: "physical",
      frequency: "monthly",
      grades: [
        {
          gradeLevelId: ga,
          amount: "1000.00",
          slot: {
            weekday: 6,
            startsAt: "08:00",
            endsAt: "10:00",
            room: "Hall A",
          },
        },
        {
          gradeLevelId: gb,
          amount: "1200.00",
          capacity: 20,
          slot: { weekday: 3, startsAt: "16:30", endsAt: "18:00" },
        },
      ],
      lecturerId: teacher,
      ...extra,
    })
    const groups = async () =>
      Number(
        (
          await q(
            `SELECT count(*)::int AS c FROM course_group WHERE name = 'Class route group'`
          )
        )[0]!.c
      )

    eq(
      (await post("/admin/courses/classes", body(), "sms_session=bogus"))
        .status,
      401
    )
    eq((await post("/admin/courses/classes", body(), counselor)).status, 403)
    eq((await post("/admin/courses/classes", body(), coursesOnly)).status, 403)
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({ branchId: b2, lecturerId: null }),
          both
        )
      ).status,
      403
    )
    eq(
      (await post("/admin/courses/classes", body({ extra: 1 }), both)).status,
      400
    )
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({ slot: { weekday: 6, startsAt: "08:00", endsAt: "10:00" } }),
          both
        )
      ).status,
      400
    ) // the shared slot is gone
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({
            grades: [
              {
                gradeLevelId: ga,
                amount: "1",
                slot: {
                  weekday: 6,
                  startsAt: "08:00",
                  endsAt: "10:00",
                  floor: 2,
                },
              },
            ],
          }),
          both
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({ grades: [{ gradeLevelId: ga, amount: "1" }] }),
          both
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({
            grades: [
              {
                gradeLevelId: ga,
                amount: "1",
                price: 1,
                slot: { weekday: 6, startsAt: "08:00", endsAt: "10:00" },
              },
            ],
          }),
          both
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({ termId: "not-a-uuid" }),
          both
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/courses/classes",
          body({
            grades: [
              {
                gradeLevelId: ga,
                amount: "1",
                slot: { weekday: 6, startsAt: "10:00", endsAt: "08:00" },
              },
            ],
          }),
          both
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (await post("/admin/courses/classes", body({ grades: [] }), both)).json
        .error.code,
      "invalid_input"
    )
    eq(await groups(), 0)

    const made = await post(
      "/admin/courses/classes",
      body({ batchLabel: "Evening" }),
      both
    )
    eq(made.status, 201)
    const s = made.json.setup
    eq(
      [s.group.name, s.group.batchLabel, s.classes.length],
      ["Class route group", "Evening", 2]
    )
    eq(
      s.classes.map((c: { fee: { amount: string } }) => c.fee.amount),
      ["1000.00", "1200.00"]
    )
    eq(
      s.classes.map(
        (c: {
          course: { kind: string; status: string; capacity: number | null }
        }) => [c.course.kind, c.course.status, c.course.capacity]
      ),
      [
        ["class", "draft", null],
        ["class", "draft", 20],
      ]
    )
    eq(
      s.classes.map(
        (c: { course: { name: string } }) => c.course.name.split(" — ")[1]
      ),
      ["Saturday", "Wednesday"]
    )
    eq(
      s.classes[0].course.lecturers.map(
        (l: { fullName: string }) => l.fullName
      ),
      ["Class Route Teacher"]
    )
    eq(
      (await get(`/admin/courses/${s.classes[1].course.id}`, rootC)).json.course
        .group.name,
      "Class route group"
    )
    eq(await groups(), 1)
  })

  test("term and intake routes: staff read, courses.manage changes, strict bodies, the program of an intake and a locked date", async () => {
    const rootC = await staffCookie(root)
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Term Route Subject')`
    )
    const prog = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, 'Term route program', 'program', 'scheduled', 'active', true)`,
      [subjId, b1]
    )
    await q(
      `INSERT INTO role (name, description) VALUES ('term_route_manager', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'term_route_manager' AND p.code = 'courses.manage'`
    )
    const manager = await newUser()
    await acl.assignRole({
      userId: manager,
      roleName: "term_route_manager",
      branchId: b1,
      actor: root,
    })
    const managerC = await staffCookie(manager)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    eq((await get("/admin/terms", "sms_session=bogus")).status, 401)
    eq((await get("/admin/intakes", "sms_session=bogus")).status, 401)
    eq(
      (
        await post(
          "/admin/terms",
          { name: "No", startsOn: "2050-01-01", endsOn: "2050-02-01" },
          staffC
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/terms",
          { name: "No", startsOn: "2050-01-01", endsOn: "2050-02-01" },
          managerC
        )
      ).status,
      403
    ) // a branch manager is not all-branches
    const made = await post(
      "/admin/terms",
      {
        name: " Route term ",
        startsOn: "2050-01-01",
        endsOn: "2050-03-31",
        isCurrent: true,
      },
      rootC
    )
    eq(
      [
        made.status,
        made.json.term.name,
        made.json.term.isCurrent,
        made.json.term.datesLocked,
      ],
      [201, "Route term", true, false]
    )
    const tid = made.json.term.id as string
    eq(
      (
        await post(
          "/admin/terms",
          {
            name: "Extra",
            startsOn: "2050-01-01",
            endsOn: "2050-03-31",
            phase: "ended",
          },
          rootC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/terms",
          { name: "Backwards", startsOn: "2050-03-01", endsOn: "2050-01-01" },
          rootC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (await get("/admin/terms", staffC)).json.terms.some(
        (t: { id: string }) => t.id === tid
      ),
      true
    )
    const swapped = await call("PATCH", `/admin/terms/${tid}`, {
      body: { name: "Renamed term", isCurrent: false },
      cookie: rootC,
    })
    eq(
      [swapped.status, swapped.json.term.name, swapped.json.term.isCurrent],
      [200, "Renamed term", false]
    )
    eq(
      (
        await call("PATCH", `/admin/terms/${tid}`, {
          body: { name: "No" },
          cookie: managerC,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/terms/${tid}`, {
          body: { courseCount: 3 },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", "/admin/terms/not-a-uuid", {
          body: { name: "x" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/terms/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: rootC }
        )
      ).status,
      404
    )

    eq(
      (
        await post(
          "/admin/intakes",
          { courseId: prog, name: "No", startsOn: "2050-02-01" },
          staffC
        )
      ).status,
      403
    )
    const intake = await post(
      "/admin/intakes",
      {
        courseId: prog,
        name: " Route intake ",
        startsOn: "2050-02-01",
        capacity: 12,
      },
      managerC
    )
    eq(
      [
        intake.status,
        intake.json.intake.name,
        intake.json.intake.status,
        intake.json.intake.capacity,
        intake.json.intake.enrolledCount,
      ],
      [201, "Route intake", "open", 12, 0]
    )
    const iid = intake.json.intake.id as string
    eq(
      (
        await post(
          "/admin/intakes",
          {
            courseId: prog,
            name: "Extra",
            startsOn: "2050-02-01",
            enrolledCount: 5,
          },
          managerC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/intakes",
          { courseId: "not-a-uuid", name: "x", startsOn: "2050-02-01" },
          managerC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/intakes",
          { courseId: prog, name: "Bad", startsOn: "2050-02-30" },
          managerC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (await get("/admin/intakes", staffC)).json.intakes.some(
        (i: { id: string }) => i.id === iid
      ),
      true
    )
    const edited = await call("PATCH", `/admin/intakes/${iid}`, {
      body: { status: "closed", endsOn: "2050-04-01", capacity: null },
      cookie: managerC,
    })
    eq(
      [
        edited.status,
        edited.json.intake.status,
        edited.json.intake.endsOn,
        edited.json.intake.capacity,
      ],
      [200, "closed", "2050-04-01", null]
    )
    eq(
      (
        await call("PATCH", `/admin/intakes/${iid}`, {
          body: { courseId: prog },
          cookie: managerC,
        })
      ).status,
      400
    ) // the program never changes
    eq(
      (
        await call("PATCH", `/admin/intakes/${iid}`, {
          body: { name: "No" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/intakes/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: managerC }
        )
      ).status,
      404
    )
  })

  test("fee structure routes: staff read, fees.manage changes, strict bodies, dated rates, the billing type lock and installment plans", async () => {
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Fee Route Subject')`
    )
    const cls = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, 'Fee route class', 'class', 'active')`,
      [subjId, b1]
    )
    await q(
      `INSERT INTO role (name, description) VALUES ('fee_route_manager', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'fee_route_manager' AND p.code = 'fees.manage'`
    )
    const manager = await newUser()
    await acl.assignRole({
      userId: manager,
      roleName: "fee_route_manager",
      branchId: b1,
      actor: root,
    })
    const managerC = await staffCookie(manager)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)
    const body = {
      courseId: cls,
      name: " Route fee ",
      billingType: "recurring",
      frequency: "monthly",
      isDefault: true,
      rate: { amount: "1500", effectiveFrom: "2050-01-01" },
    }

    eq((await get("/admin/fee-structures", "sms_session=bogus")).status, 401)
    eq((await post("/admin/fee-structures", body, staffC)).status, 403)
    const made = await post("/admin/fee-structures", body, managerC)
    eq(
      [
        made.status,
        made.json.feeStructure.name,
        made.json.feeStructure.isDefault,
        made.json.feeStructure.rates[0].amount,
      ],
      [201, "Route fee", true, "1500.00"]
    )
    const fid = made.json.feeStructure.id as string
    eq(
      (
        await post(
          "/admin/fee-structures",
          { ...body, activeEnrollments: 3 },
          managerC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/fee-structures",
          { ...body, rate: { amount: "1", extra: 1 } },
          managerC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/fee-structures",
          { ...body, courseId: "not-a-uuid" },
          managerC
        )
      ).status,
      400
    )
    eq(
      (
        await post(
          "/admin/fee-structures",
          { ...body, isDefault: false, rate: { amount: "0" } },
          managerC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (await get("/admin/fee-structures", staffC)).json.feeStructures.some(
        (f: { id: string }) => f.id === fid
      ),
      true
    )

    const edited = await call("PATCH", `/admin/fee-structures/${fid}`, {
      body: {
        name: "Renamed fee",
        overdueGraceDays: 5,
        overdueAction: "notify",
      },
      cookie: managerC,
    })
    eq(
      [
        edited.status,
        edited.json.feeStructure.name,
        edited.json.feeStructure.overdueGraceDays,
      ],
      [200, "Renamed fee", 5]
    )
    eq(
      (
        await call("PATCH", `/admin/fee-structures/${fid}`, {
          body: { name: "No" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/fee-structures/${fid}`, {
          body: { courseId: cls },
          cookie: managerC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/fee-structures/00000000-0000-4000-8000-000000000000",
          { body: { name: "x" }, cookie: managerC }
        )
      ).status,
      404
    )

    const rated = await post(
      `/admin/fee-structures/${fid}/rates`,
      { amount: "1800.50", effectiveFrom: "2050-06-01" },
      managerC
    )
    eq(
      [
        rated.status,
        rated.json.feeStructure.rates.map(
          (r: { amount: string; effectiveTo: string | null }) => [
            r.amount,
            r.effectiveTo,
          ]
        ),
      ],
      [
        201,
        [
          ["1500.00", "2050-06-01"],
          ["1800.50", null],
        ],
      ]
    )
    eq(
      (
        await post(
          `/admin/fee-structures/${fid}/rates`,
          { amount: "1", effectiveFrom: "2050-05-01" },
          managerC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          `/admin/fee-structures/${fid}/rates`,
          { amount: "1", effectiveFrom: "2050-07-01", amountOff: 1 },
          managerC
        )
      ).status,
      400
    )
    const scheduled = rated.json.feeStructure.rates[1].id as string
    const removed = await call("PATCH", `/admin/fee-rates/${scheduled}`, {
      body: {},
      cookie: managerC,
    })
    eq(
      [
        removed.status,
        removed.json.feeStructure.rates.map(
          (r: { effectiveTo: string | null }) => r.effectiveTo
        ),
      ],
      [200, [null]]
    )
    eq(
      (
        await call("PATCH", `/admin/fee-rates/${fid}`, {
          body: { effectiveTo: "2050-09-01" },
          cookie: managerC,
        })
      ).status,
      404
    ) // a structure id is not a rate id
    eq(
      (
        await call("PATCH", "/admin/fee-rates/not-a-uuid", {
          body: {},
          cookie: managerC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", `/admin/fee-rates/${scheduled}`, {
          body: { effectiveTo: "" },
          cookie: managerC,
        })
      ).status,
      400
    ) // empty text is not a date, and not a removal either

    const studentId = await id(
      `INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ('FSR-1', 'S', '2010-01-01', 'active')`
    )
    await q(
      `INSERT INTO enrollment (course_id, student_id, fee_structure_id, status) VALUES ($1, $2, $3, 'active')`,
      [cls, studentId, fid]
    )
    eq(
      (
        await call("PATCH", `/admin/fee-structures/${fid}`, {
          body: { billingType: "one_time_package" },
          cookie: managerC,
        })
      ).json.error.code,
      "invalid_input"
    )

    const pkg = await post(
      "/admin/fee-structures",
      {
        courseId: cls,
        name: "Route package",
        billingType: "one_time_package",
        accessDurationMonths: 6,
        rate: { amount: "45000" },
      },
      managerC
    )
    const pid = pkg.json.feeStructure.id as string
    const plan = await post(
      `/admin/fee-structures/${pid}/installment-options`,
      {
        name: "Two",
        installmentCount: 2,
        downPaymentPercent: "50",
        intervalDays: 30,
        surchargePercent: "2.5",
      },
      managerC
    )
    eq(
      [
        plan.status,
        plan.json.feeStructure.installmentOptions[0].downPaymentPercent,
      ],
      [201, "50.00"]
    )
    eq(
      (
        await post(
          `/admin/fee-structures/${pid}/installment-options`,
          { name: "Two", installmentCount: 2, intervalDays: 30 },
          managerC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          `/admin/fee-structures/${fid}/installment-options`,
          { name: "Rec", installmentCount: 2, intervalDays: 30 },
          managerC
        )
      ).json.error.code,
      "invalid_input"
    )
    const oid = plan.json.feeStructure.installmentOptions[0].id as string
    const off = await call("PATCH", `/admin/installment-options/${oid}`, {
      body: { isActive: false },
      cookie: managerC,
    })
    eq(
      [off.status, off.json.feeStructure.installmentOptions[0].isActive],
      [200, false]
    )
    eq(
      (
        await call("PATCH", `/admin/installment-options/${oid}`, {
          body: { isActive: true },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/installment-options/${oid}`, {
          body: { feeStructureId: fid },
          cookie: managerC,
        })
      ).status,
      400
    )
  })

  test("timetable routes: staff read, courses.manage changes, strict bodies, clashes are 409, deleting keeps sessions", async () => {
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Slot Route Subject')`
    )
    const mkClass = (name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, 'class', 'active')`,
        [subjId, b1, name]
      )
    const c1 = await mkClass("Slot route one")
    const c2 = await mkClass("Slot route two")
    await q(
      `INSERT INTO role (name, description) VALUES ('slot_route_manager', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'slot_route_manager' AND p.code = 'courses.manage'`
    )
    const manager = await newUser()
    await acl.assignRole({
      userId: manager,
      roleName: "slot_route_manager",
      branchId: b1,
      actor: root,
    })
    const managerC = await staffCookie(manager)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)
    const body = {
      courseId: c1,
      weekday: 2,
      startsAt: "09:00",
      endsAt: "10:30",
      room: " Route  room ",
    }

    eq((await get("/admin/schedule-slots", "sms_session=bogus")).status, 401)
    eq((await post("/admin/schedule-slots", body, staffC)).status, 403)
    const made = await post("/admin/schedule-slots", body, managerC)
    eq(
      [
        made.status,
        made.json.slot.room,
        made.json.slot.startsAt,
        made.json.slot.course.id,
      ],
      [201, "Route room", "09:00", c1]
    )
    const sid = made.json.slot.id as string
    eq(
      (await post("/admin/schedule-slots", { ...body, extra: 1 }, managerC))
        .status,
      400
    )
    eq(
      (
        await post(
          "/admin/schedule-slots",
          { ...body, courseId: "nope" },
          managerC
        )
      ).status,
      400
    )
    eq(
      (await post("/admin/schedule-slots", { ...body, weekday: 9 }, managerC))
        .json.error.code,
      "invalid_input"
    )
    eq(
      (await get("/admin/schedule-slots", staffC)).json.slots.some(
        (s: { id: string }) => s.id === sid
      ),
      true
    )

    const clash = await post(
      "/admin/schedule-slots",
      {
        courseId: c2,
        weekday: 2,
        startsAt: "10:00",
        endsAt: "11:00",
        room: "route ROOM",
      },
      managerC
    )
    eq([clash.status, clash.json.error.code], [409, "slot_clash"])
    const moved = await call("PATCH", `/admin/schedule-slots/${sid}`, {
      body: { weekday: 3, room: null },
      cookie: managerC,
    })
    eq(
      [moved.status, moved.json.slot.weekday, moved.json.slot.room],
      [200, 3, null]
    )
    eq(
      (
        await call("PATCH", `/admin/schedule-slots/${sid}`, {
          body: { weekday: 4 },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/schedule-slots/${sid}`, {
          body: { courseId: c2 },
          cookie: managerC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          "/admin/schedule-slots/00000000-0000-4000-8000-000000000000",
          { body: { weekday: 4 }, cookie: managerC }
        )
      ).status,
      404
    )

    await id(
      `INSERT INTO class_session (course_id, session_date, starts_at, ends_at) VALUES ($1, '2999-01-01', '09:00', '10:00')`,
      [c1]
    )
    const up = await get(
      "/admin/schedule-slots/sessions?scope=upcoming",
      staffC
    )
    eq(
      [
        up.status,
        up.json.sessions.some((s: { courseId: string }) => s.courseId === c1),
      ],
      [200, true]
    )
    eq(
      (
        await get("/admin/schedule-slots/sessions?scope=past", staffC)
      ).json.sessions.some((s: { courseId: string }) => s.courseId === c1),
      false
    )
    eq(
      (await get("/admin/schedule-slots/sessions?scope=bogus", staffC)).status,
      400
    )
    // The page marker is all or nothing: a part alone, or an empty part, is an error and never a silent first page.
    const uid = "11111111-1111-4111-8111-111111111111"
    eq(
      (
        await get(
          "/admin/schedule-slots/sessions?scope=upcoming&afterDate=2027-01-01",
          staffC
        )
      ).status,
      400
    )
    eq(
      (
        await get(
          `/admin/schedule-slots/sessions?scope=upcoming&afterDate=&afterTime=&afterId=`,
          staffC
        )
      ).status,
      400
    )
    eq(
      (
        await get(
          `/admin/schedule-slots/sessions?scope=upcoming&afterDate=2027-01-01&afterTime=09:00:00&afterId=`,
          staffC
        )
      ).status,
      400
    )
    eq(
      (
        await get(
          `/admin/schedule-slots/sessions?scope=upcoming&afterDate=2027-01-01&afterTime=09:00:00.5&afterId=${uid}&afterDay=2027-01-01`,
          staffC
        )
      ).status,
      200
    )
    eq(
      (
        await get(
          `/admin/schedule-slots/sessions?scope=upcoming&afterDate=2027-01-01&afterTime=09:00:00&afterId=${uid}&afterDay=soon`,
          staffC
        )
      ).status,
      400
    )

    eq(
      (await call("DELETE", `/admin/schedule-slots/${sid}`, { cookie: staffC }))
        .status,
      403
    )
    const gone = await call("DELETE", `/admin/schedule-slots/${sid}`, {
      cookie: managerC,
    })
    eq([gone.status, gone.json.id], [200, sid])
    eq(
      (
        await call("DELETE", `/admin/schedule-slots/${sid}`, {
          cookie: managerC,
        })
      ).status,
      404
    )
    eq(
      (
        await call("DELETE", "/admin/schedule-slots/not-a-uuid", {
          cookie: managerC,
        })
      ).status,
      400
    )
    eq(
      Number(
        (
          await q(
            `SELECT count(*)::int AS c FROM class_session WHERE course_id = $1`,
            [c1]
          )
        )[0]!.c
      ),
      1
    )
  })

  test("course routes: staff see their branches' courses, courses.manage in the course's branch changes them, fixed fields are not accepted", async () => {
    const rootC = await staffCookie(root)
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Course Route Subject')`
    )
    const mk = (branch: string, name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, 'class', 'active')`,
        [subjId, branch, name]
      )
    const own = await mk(b1, "Mine class")
    const other = await mk(b2, "Theirs class")
    await q(
      `INSERT INTO role (name, description) VALUES ('course_manager_api', 'custom')`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'course_manager_api' AND p.code = 'courses.manage'`
    )
    const manager = await newUser()
    await acl.assignRole({
      userId: manager,
      roleName: "course_manager_api",
      branchId: b1,
      actor: root,
    })
    const managerC = await staffCookie(manager)
    const staff = await newUser()
    await acl.assignRole({
      userId: staff,
      roleName: "student_counselor",
      branchId: b1,
      actor: root,
    })
    const staffC = await staffCookie(staff)

    eq((await get("/admin/courses", "sms_session=bogus")).status, 401)
    const mine = (await get("/admin/courses", staffC)).json.courses.map(
      (c: { name: string }) => c.name
    )
    eq(
      [mine.includes("Mine class"), mine.includes("Theirs class")],
      [true, false]
    )
    eq(
      (await get(`/admin/courses/${own}`, staffC)).json.course.subject.name,
      "Course Route Subject"
    )
    eq((await get(`/admin/courses/${other}`, staffC)).status, 404)
    eq((await get("/admin/courses/not-a-uuid", staffC)).status, 400)

    eq(
      (
        await call("PATCH", `/admin/courses/${own}`, {
          body: { name: "Nope" },
          cookie: staffC,
        })
      ).status,
      403
    )
    eq(
      (
        await call("PATCH", `/admin/courses/${other}`, {
          body: { name: "Nope" },
          cookie: managerC,
        })
      ).status,
      403
    )
    const edited = await call("PATCH", `/admin/courses/${own}`, {
      body: {
        name: "Renamed class",
        capacity: 25,
        deliveryMode: "online",
        status: "closed",
      },
      cookie: managerC,
    })
    eq(
      [
        edited.status,
        edited.json.course.name,
        edited.json.course.capacity,
        edited.json.course.deliveryMode,
        edited.json.course.status,
      ],
      [200, "Renamed class", 25, "online", "closed"]
    )
    eq(
      (
        await call("PATCH", `/admin/courses/${own}`, {
          body: { status: "draft" },
          cookie: managerC,
        })
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await call("PATCH", `/admin/courses/${own}`, {
          body: { kind: "program" },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", `/admin/courses/${own}`, {
          body: { branchId: b2 },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call("PATCH", `/admin/courses/${own}`, {
          body: { capacity: 1.5 },
          cookie: rootC,
        })
      ).status,
      400
    )
    eq(
      (
        await call(
          "PATCH",
          `/admin/courses/00000000-0000-4000-8000-000000000000`,
          { body: { name: "x" }, cookie: rootC }
        )
      ).status,
      404
    )
  })

  test("program routes: courses.manage and fees.manage in the branch create a program with intake, fee and teacher; unknown or fixed fields are refused", async () => {
    const rootC = await staffCookie(root)
    const subjId = await id(
      `INSERT INTO subject (name) VALUES ('Program Route Subject')`
    )
    const mkRole = async (name: string, codes: string[]) => {
      await q(`INSERT INTO role (name, description) VALUES ($1, 'custom')`, [
        name,
      ])
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = ANY($2)`,
        [name, codes]
      )
    }
    await mkRole("program_both_api", ["courses.manage", "fees.manage"])
    await mkRole("program_courses_only_api", ["courses.manage"])
    await mkRole("program_fees_only_api", ["fees.manage"])
    const cookieFor = async (roleName: string, branch: string) => {
      const u = await newUser()
      await acl.assignRole({
        userId: u,
        roleName,
        branchId: branch,
        actor: root,
      })
      return staffCookie(u)
    }
    const both = await cookieFor("program_both_api", b1)
    const coursesOnly = await cookieFor("program_courses_only_api", b1)
    const feesOnly = await cookieFor("program_fees_only_api", b1)
    const counselor = await cookieFor("student_counselor", b1)
    const teacher = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Program Route Teacher')`
    )
    await q(
      `INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1, $2)`,
      [teacher, b1]
    )
    const body = (name: string, extra: Record<string, unknown> = {}) => ({
      name,
      branchId: b1,
      subjectId: subjId,
      learningMode: "scheduled",
      deliveryMode: "hybrid",
      capacity: 30,
      intake: {
        name: "June intake",
        startsOn: "2027-06-01",
        endsOn: "2027-11-30",
        capacity: 15,
      },
      fee: {
        name: "Route package",
        amount: "52000.00",
        accessDurationMonths: 12,
      },
      lecturerId: teacher,
      ...extra,
    })
    const none = async (name: string) =>
      eq(
        Number(
          (
            await q(`SELECT count(*)::int AS c FROM course WHERE name = $1`, [
              name,
            ])
          )[0]!.c
        ),
        0,
        `no course ${name}`
      )

    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Unauth program"),
          "sms_session=bogus"
        )
      ).status,
      401
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Counselor program"),
          counselor
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Courses only program"),
          coursesOnly
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Fees only program"),
          feesOnly
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Other branch program", { branchId: b2, lecturerId: null }),
          both
        )
      ).status,
      403
    )
    for (const n of [
      "Unauth program",
      "Counselor program",
      "Courses only program",
      "Fees only program",
      "Other branch program",
    ])
      await none(n)

    const made = await post(
      "/admin/courses/programs",
      body("Route Program"),
      both
    )
    eq(made.status, 201)
    const p = made.json.program
    eq(
      [
        p.course.name,
        p.course.kind,
        p.course.status,
        p.course.learningMode,
        p.course.attendanceEnabled,
        p.course.capacity,
      ],
      ["Route Program", "program", "draft", "scheduled", true, 30]
    )
    eq(
      p.course.lecturers.map(
        (l: { fullName: string; sharePercent: string }) => [
          l.fullName,
          l.sharePercent,
        ]
      ),
      [["Program Route Teacher", "100.00"]]
    )
    eq(
      [p.intake.name, p.intake.startsOn, p.intake.endsOn, p.intake.capacity],
      ["June intake", "2027-06-01", "2027-11-30", 15]
    )
    eq(
      [p.fee.name, p.fee.amount, p.fee.accessDurationMonths],
      ["Route package", "52000.00", 12]
    )
    eq(
      (await get(`/admin/courses/${p.course.id}`, rootC)).json.course.kind,
      "program"
    )

    // a self-paced program, with nulls where the client has nothing to say
    const sp = await post(
      "/admin/courses/programs",
      body("Route Self Paced", {
        learningMode: "self_paced",
        intake: null,
        lecturerId: null,
        capacity: null,
        status: "active",
        fee: { amount: "9000" },
      }),
      both
    )
    eq(
      [
        sp.status,
        sp.json.program.course.attendanceEnabled,
        sp.json.program.course.status,
        sp.json.program.intake,
        sp.json.program.fee.accessDurationMonths,
      ],
      [201, false, "active", null, null]
    )

    // the domain's refusals come back as 400 invalid_input; nothing is written
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Route Wrong Teacher", {
            branchId: b1,
            lecturerId: await id(
              `INSERT INTO lecturer (full_name) VALUES ('Route Elsewhere')`
            ),
          }),
          both
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Route Zero Fee", { fee: { amount: "0" } }),
          both
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/courses/programs",
          body("Route No Intake", { intake: undefined }),
          both
        )
      ).json.error.code,
      "invalid_input"
    )
    for (const n of [
      "Route Wrong Teacher",
      "Route Zero Fee",
      "Route No Intake",
    ])
      await none(n)

    // shape: unknown or fixed fields, wrong types and bad ids are 400 before the service runs
    for (const [label, extra] of [
      ["kind", { kind: "class" }],
      ["term", { termId: b1 }],
      ["batch", { batchLabel: "x" }],
      ["fee extra key", { fee: { amount: "10", isDefault: false } }],
      [
        "intake extra key",
        { intake: { name: "I", startsOn: "2027-06-01", status: "closed" } },
      ],
      ["amount as number", { fee: { amount: 5000 } }],
      ["fee missing", { fee: undefined }],
      ["bad branch id", { branchId: "not-a-uuid" }],
      ["bad subject id", { subjectId: "not-a-uuid" }],
      ["bad lecturer id", { lecturerId: "not-a-uuid" }],
      ["fractional capacity", { capacity: 1.5 }],
      [
        "fractional months",
        { fee: { amount: "10", accessDurationMonths: 1.5 } },
      ],
    ] as const) {
      eq(
        (
          await post(
            "/admin/courses/programs",
            body(`Route Bad ${label}`, extra),
            both
          )
        ).status,
        400,
        label
      )
      await none(`Route Bad ${label}`)
    }
    eq((await post("/admin/courses/programs", "not json", both)).status, 400)
  })

  test("commission rule routes need an all-branches commissions.manage", async () => {
    await q(
      `INSERT INTO role (name, description) VALUES ('rules_b1', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'rules_b1' AND p.code = 'commissions.manage' ON CONFLICT DO NOTHING`
    )
    const bu = await newUser()
    await acl.assignRole({
      userId: bu,
      roleName: "rules_b1",
      branchId: b1,
      actor: root,
    })
    const branchOnly = await staffCookie(bu)
    const rootC = await staffCookie(root)
    const lec = await id(
      `INSERT INTO lecturer (full_name) VALUES ('API Rule Teacher')`
    )
    const body = {
      lecturerId: lec,
      calcType: "percent",
      rate: "15",
      effectiveFrom: "2027-01-01",
    }

    eq((await post("/admin/commission-rules", body, branchOnly)).status, 403)
    eq((await get("/admin/commission-rules", branchOnly)).status, 403)
    eq(
      (await post("/admin/commission-rules", body, "sms_session=bogus")).status,
      401
    )
    const made = await post("/admin/commission-rules", body, rootC)
    eq(
      [made.status, made.json.rule.commissionRate, made.json.warnings],
      [201, "15.00", []]
    )
    const rid = made.json.rule.id as string
    const overlap = await post("/admin/commission-rules", body, rootC)
    eq([overlap.status, overlap.json.error.code], [409, "rule_overlap"])
    eq(
      (
        await post(
          "/admin/commission-rules",
          {
            ...body,
            rate: "150",
            effectiveFrom: "2031-01-01",
            effectiveTo: "2032-01-01",
          },
          rootC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await post(
          "/admin/commission-rules",
          { ...body, calcType: "flat" },
          rootC
        )
      ).status,
      400
    )
    eq(
      (await post("/admin/commission-rules", { ...body, surprise: 1 }, rootC))
        .status,
      400
    )
    eq(
      (
        await get(
          `/admin/commission-rules?lecturerId=${lec}&activeOn=2027-06-01`,
          rootC
        )
      ).json.rules.length,
      1
    )
    eq(
      (
        await get(
          `/admin/commission-rules?lecturerId=${lec}&activeOn=2026-06-01`,
          rootC
        )
      ).json.rules.length,
      0
    )
    eq(
      (
        await post(
          `/admin/commission-rules/${rid}/end`,
          { effectiveTo: "2027-12-01" },
          branchOnly
        )
      ).status,
      403
    )
    eq(
      (
        await post(
          `/admin/commission-rules/${rid}/end`,
          { effectiveTo: "2027-12-01" },
          rootC
        )
      ).json.rule.effectiveTo,
      "2027-12-01"
    )
    eq(
      (
        await post(
          `/admin/commission-rules/${rid}/end`,
          { effectiveTo: "2028-12-01" },
          rootC
        )
      ).json.error.code,
      "invalid_input"
    )
    eq(
      (
        await call("DELETE", `/admin/commission-rules/${rid}`, {
          cookie: branchOnly,
        })
      ).status,
      403
    )
    eq(
      (
        await call("DELETE", `/admin/commission-rules/${rid}`, {
          cookie: rootC,
        })
      ).status,
      200
    )

    // K: with the commissions switch off the writing routes answer module_disabled and nothing is written; reading stays open
    const count0 = (
      await q(`SELECT count(*)::int AS c FROM commission_rule`)
    )[0]!.c
    await q(
      `UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": false}'::jsonb`
    )
    try {
      const off = [
        await post(
          "/admin/commission-rules",
          { ...body, effectiveFrom: "2040-01-01" },
          rootC
        ),
        await post(
          `/admin/commission-rules/${rid}/end`,
          { effectiveTo: "2027-12-01" },
          rootC
        ),
        await call("DELETE", `/admin/commission-rules/${rid}`, {
          cookie: rootC,
        }),
      ]
      for (const r of off)
        eq([r.status, r.json.error.code], [403, "module_disabled"])
      eq(
        (await q(`SELECT count(*)::int AS c FROM commission_rule`))[0]!.c,
        count0
      )
      const read = await get("/admin/commission-rules", rootC)
      eq([read.status, Array.isArray(read.json.rules)], [200, true])
      const cards = await get("/admin/commission-rules/summary", rootC)
      eq([cards.status, cards.json.enabled], [200, false])
    } finally {
      await q(
        `UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true}'::jsonb`
      )
    }
    eq(
      (
        await call("DELETE", `/admin/commission-rules/${rid}`, {
          cookie: rootC,
        })
      ).status,
      404
    )
  })

  test("commission rule directory: names, standing, filters, paging, cards and who may read", async () => {
    await q(
      `INSERT INTO role (name, description) VALUES ('rules_b2', 'custom') ON CONFLICT DO NOTHING`
    )
    await q(
      `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'rules_b2' AND p.code = 'commissions.manage' ON CONFLICT DO NOTHING`
    )
    const bu = await newUser()
    await acl.assignRole({ userId: bu, roleName: "rules_b2", branchId: b1, actor: root })
    const branchOnly = await staffCookie(bu)
    const rootC = await staffCookie(root)
    const nobody = await staffCookie(await newUser())
    const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Directory Teacher')`)
    const sub = await id(`INSERT INTO subject (name) VALUES ('Directory Subject')`)
    const mk = (extra: Record<string, unknown>) =>
      post("/admin/commission-rules", { lecturerId: lec, calcType: "percent", rate: "10", ...extra }, rootC)
    const open = await mk({ effectiveFrom: "2020-01-01" })
    const bySubject = await mk({ scope: { subjectId: sub }, calcType: "fixed_per_student_month", rate: "300", effectiveFrom: "2020-01-01", effectiveTo: "2020-06-01" })
    const later = await mk({ scope: { subjectId: sub }, effectiveFrom: "2060-01-01" })
    eq([open.status, bySubject.status, later.status], [201, 201, 201])

    // who may read
    eq((await get("/admin/commission-rules", nobody)).status, 403)
    eq((await get("/admin/commission-rules", branchOnly)).status, 403)
    eq((await get("/admin/commission-rules/summary", nobody)).status, 403)
    eq((await get("/admin/commission-rules/summary", branchOnly)).status, 403)
    eq((await get("/admin/commission-rules", "sms_session=bogus")).status, 401)
    eq((await get("/admin/commission-rules/summary", "sms_session=bogus")).status, 401)

    // contents, standing and the total
    const all = await get(`/admin/commission-rules?lecturerId=${lec}`, rootC)
    eq([all.status, all.json.total, all.json.rules.length], [200, 3, 3])
    const byId = new Map((all.json.rules as { id: string }[]).map((r) => [r.id, r as Record<string, unknown>]))
    const s = byId.get(bySubject.json.rule.id)!
    eq([s.lecturerName, s.subjectName, s.courseName, s.status, s.commissionRate], ["Directory Teacher", "Directory Subject", null, "ended", "300.00"])
    eq(byId.get(open.json.rule.id)!.status, "active")
    eq(byId.get(later.json.rule.id)!.status, "scheduled")

    // filters and paging
    const ids = async (qs: string) => ((await get(`/admin/commission-rules?lecturerId=${lec}&${qs}`, rootC)).json.rules as { id: string }[]).map((r) => r.id)
    eq(await ids("status=ended"), [bySubject.json.rule.id])
    eq(await ids("scope=default"), [open.json.rule.id])
    eq((await ids("scope=subject")).length, 2)
    eq(await ids("calcType=fixed_per_student_month"), [bySubject.json.rule.id])
    eq((await get("/admin/commission-rules?q=directory%20teach", rootC)).json.total, 3)
    eq((await get("/admin/commission-rules?q=%25", rootC)).json.total, 0)
    const paged = await get(`/admin/commission-rules?lecturerId=${lec}&limit=1&offset=1`, rootC)
    eq([paged.json.rules.length, paged.json.total], [1, 3])

    // malformed filters
    for (const bad of ["status=gone", "scope=everything", "calcType=flat", "limit=0", "limit=201", "offset=-1", "lecturerId=nope", "activeOn=2027-1-1", "surprise=1"])
      eq((await get(`/admin/commission-rules?${bad}`, rootC)).status, 400, bad)
    eq((await get("/admin/commission-rules?activeOn=2027-02-31", rootC)).json.error.code, "invalid_input")

    // the cards
    const cards = await get("/admin/commission-rules/summary", rootC)
    eq(cards.status, 200)
    eq(typeof cards.json.total, "number")
    eq(cards.json.enabled, true)
    eq(cards.json.total >= 3 && cards.json.fixed >= 1 && cards.json.scheduled >= 1, true)
    for (const r of [open, bySubject, later])
      await call("DELETE", `/admin/commission-rules/${r.json.rule.id}`, { cookie: rootC })
  })
})

// ---- review hardening

const deps = {
  db,
  auth,
  acl,
  payments,
  content,
  notices,
  noticeReads,
  notificationAdmin,
  notifications,
  messages,
  reports,
  guardians,
  commissionRules,
  branches,
  organization,
  gradeLevels,
  subjects,
  lecturers,
  courses,
  terms,
  intakes,
  feeStructures,
  scheduleSlots,
  students,
  enrollment,
  attendance,
  exams,
  feeExceptions,
  promotion,
  payouts,
}
const appWith = (
  config: Record<string, unknown>,
  over: Record<string, unknown> = {}
) =>
  createApi({
    ...deps,
    ...over,
    config: { trustedOrigins: [ORIGIN], secureCookie: true, ...config },
  } as Parameters<typeof createApi>[0])
const signInWrong = (
  a: ReturnType<typeof appWith>,
  headers: Record<string, string> = {},
  env?: unknown
) =>
  a.request(
    "/auth/sign-in",
    {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify({
        identifier: "nobody@example.com",
        password: "wrong password!!",
      }),
    },
    env
  )
describe("scheduled job routes", () => {
  const jobSecret = "j".repeat(40)
  const jobs = {
    ...createAccessService(db, { now }),
    ...createNotificationService(db, { now }),
  }
  const jobApp = () => appWith({ jobSecret }, { jobs })
  const hit = (
    a: ReturnType<typeof appWith>,
    path: string,
    headers: Record<string, string> = {}
  ) => a.request(`/internal/jobs${path}`, { method: "POST", headers })

  test("the routes do not exist unless jobs and a secret are both configured", async () => {
    eq(
      (await hit(app, "/dispatch", { authorization: `Bearer ${jobSecret}` }))
        .status,
      404
    )
    let err: unknown
    try {
      appWith({}, { jobs })
    } catch (e) {
      err = e
    }
    eq(String(err).includes("both"), true, "jobs without a secret")
    err = undefined
    try {
      appWith({ jobSecret })
    } catch (e) {
      err = e
    }
    eq(String(err).includes("both"), true, "a secret without jobs")
  })

  test("with the secret the real services run: dispatch reports counts and the daily run answers with today's date", async () => {
    const a = jobApp()
    const none = await hit(a, "/dispatch")
    eq(none.status, 401)
    eq(((await none.json()) as any).error.code, "unauthenticated")
    const d = await hit(a, "/dispatch", {
      authorization: `Bearer ${jobSecret}`,
    })
    eq(d.status, 200)
    const dj = (await d.json()) as any
    eq(dj.ok, true)
    eq(
      Object.keys(dj.dispatch).sort(),
      ["attempted", "expired", "failed", "lost", "sent", "unconfirmed"],
      "dispatch counts"
    )
    const day = await hit(a, "/daily", { authorization: `Bearer ${jobSecret}` })
    const dayJson = (await day.json()) as any
    eq(
      [
        day.status,
        dayJson.ok,
        dayJson.overdue.ok,
        dayJson.dueSoon.ok,
        dayJson.overdue.date,
      ],
      [200, true, true, true, "2027-03-10"]
    )
  })

  test("a session cookie does not open the routes, and a browser origin that is not ours is still refused", async () => {
    const a = jobApp()
    // A real session, issued by sign-in: it works on the API, and still does not open a job route.
    const session = await plainCookie(await newUser())
    eq((await get("/auth/me", session)).status, 200, "the session is real")
    eq(
      (await hit(a, "/daily", { cookie: session, origin: ORIGIN })).status,
      401,
      "a session cookie is not the secret"
    )
    const wrong = await hit(a, "/daily", {
      authorization: `Bearer ${jobSecret}`,
      origin: "https://evil.example",
    })
    eq(wrong.status, 403, "the CSRF guard still runs first")
  })
})

const ipKeys = async () =>
  (
    await q(
      `SELECT key FROM auth_rate_limit WHERE key LIKE 'signin:ip:%' ORDER BY key`
    )
  ).map((r) => String(r.key))

describe("unmatched routes", () => {
  test("answer the JSON envelope, whatever the method, mount or sign-in state", async () => {
    for (const r of [
      await get("/nope"),
      await call("POST", "/nope", { body: {} }),
      await get("/auth/nope"),
      await get("/lecturer/nope"),
    ]) {
      eq([r.status, r.json?.error?.code], [404, "not_found"])
    }
    const k = await staffCookie(root)
    const inside = await get("/admin/nope", k)
    eq([inside.status, inside.json?.error?.code], [404, "not_found"])
    const res = await app.request("/nope")
    eq(res.headers.get("content-type")?.includes("application/json"), true)
  })
})

describe("one lecturer guard per request", () => {
  test("payouts, exam and content routes authenticate the session once", async () => {
    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true, "content_store": true, "online_exams": true, "lecturer_portal": true, "commissions": true}'::jsonb`
    )
    const lu = await newUser()
    const lec = await id(
      `INSERT INTO lecturer (full_name, user_id) VALUES ('Guard Once', $1)`,
      [lu]
    )
    await acl.setLecturerPortal({ lecturerId: lec, enabled: true, actor: root })
    const cookie = await plainCookie(lu)
    let calls = 0
    const counting = new Proxy(auth, {
      get(t, prop) {
        const v = Reflect.get(t, prop, t)
        if (prop === "authenticate")
          return (...a: unknown[]) => (
            calls++,
            (v as (...x: unknown[]) => unknown).apply(t, a)
          )
        return typeof v === "function" ? v.bind(t) : v
      },
    })
    const counted = appWith({}, { auth: counting })
    const hit = async (method: string, path: string, body?: unknown) => {
      calls = 0
      const res = await counted.request(path, {
        method,
        headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const code = res.ok
        ? undefined
        : ((await res.json()) as { error?: { code?: string } }).error?.code
      return { status: res.status, code, calls }
    }
    const none = "00000000-0000-4000-8000-000000000000"
    const again = async (
      what: string,
      r: { status: number; code?: string; calls: number },
      want: [number, string | undefined]
    ) => {
      eq([r.status, r.code, r.calls], [...want, 1], what)
    }
    await again("payout list", await hit("GET", "/lecturer/payouts"), [
      200,
      undefined,
    ])
    await again(
      "payout statement",
      await hit("GET", `/lecturer/payouts/${none}`),
      [404, "not_found"]
    )
    await again("content", await hit("POST", "/lecturer/content/items", {}), [
      400,
      "invalid_request",
    ])
    await again(
      "exam results",
      await hit("GET", `/lecturer/exams/${none}/results`),
      [404, "not_found"]
    )
    await again("questions", await hit("POST", "/lecturer/questions", {}), [
      400,
      "invalid_request",
    ])
    // the guard is still there on every one of them
    const anon = await counted.request(
      "/lecturer/exams/00000000-0000-4000-8000-000000000000/results"
    )
    eq(anon.status, 401)
    eq(
      (
        await counted.request("/lecturer/questions", {
          method: "POST",
          headers: { origin: ORIGIN },
        })
      ).status,
      401
    )
    eq((await counted.request("/lecturer/payouts")).status, 401)
  })
})

describe("address limit behind and without a proxy", () => {
  test("the peer address from the adapter is counted; forwarded headers are ignored unless the proxy is trusted", async () => {
    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'signin:ip:%'`)
    const direct = appWith({})
    await signInWrong(
      direct,
      { "x-forwarded-for": "6.6.6.6" },
      { peerAddress: "10.9.8.7" }
    )
    eq(
      await ipKeys(),
      ["signin:ip:10.9.8.7"],
      "peer counted, forged header ignored"
    )
    await signInWrong(direct, {})
    eq(
      await ipKeys(),
      ["signin:ip:10.9.8.7"],
      "no address at all: no address counter, no crash"
    )

    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'signin:ip:%'`)
    const proxied = appWith({ trustProxy: true })
    await signInWrong(
      proxied,
      { "x-forwarded-for": "1.2.3.4, 10.0.0.1" },
      { peerAddress: "10.0.0.1" }
    )
    await signInWrong(proxied, {}, { peerAddress: "10.0.0.2" })
    eq(
      await ipKeys(),
      ["signin:ip:1.2.3.4", "signin:ip:10.0.0.2"],
      "trusted proxy header first, else the peer"
    )
  })

  test("withPeerAddress hands the socket's address to the app, not a header", async () => {
    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'signin:ip:%'`)
    const handler = withPeerAddress(appWith({}))
    const req = new Request("http://api.test/auth/sign-in", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-forwarded-for": "6.6.6.6",
      },
      body: JSON.stringify({
        identifier: "nobody@example.com",
        password: "wrong password!!",
      }),
    })
    await handler(req, { requestIP: () => ({ address: "192.0.2.44" }) })
    eq(await ipKeys(), ["signin:ip:192.0.2.44"])
  })
})

describe("CORS for trusted origins", () => {
  const preflight = (origin: string, extra: Record<string, string> = {}) =>
    app.request("/auth/sign-in", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
        ...extra,
      },
    })

  test("a trusted origin's preflight is answered with credentials; others get no CORS headers", async () => {
    const ok = await preflight(ORIGIN)
    eq(ok.status, 204)
    eq(
      [
        ok.headers.get("access-control-allow-origin"),
        ok.headers.get("access-control-allow-credentials"),
      ],
      [ORIGIN, "true"]
    )
    eq(ok.headers.get("access-control-allow-methods")?.includes("DELETE"), true)
    eq(ok.headers.get("access-control-allow-headers"), "content-type")
    eq(ok.headers.get("vary")?.includes("Origin"), true)
    // the same normalization as the CSRF guard: case and a trailing slash do not matter
    eq(
      (await preflight("HTTPS://Admin.Example.Test/")).headers.get(
        "access-control-allow-origin"
      ),
      "HTTPS://Admin.Example.Test/"
    )
    const evil = await preflight("https://evil.test")
    eq(
      [
        evil.status,
        evil.headers.get("access-control-allow-origin"),
        evil.headers.get("access-control-allow-credentials"),
      ],
      [204, null, null]
    )
  })

  test("real responses carry the headers for a trusted origin, errors included, and never for a foreign one", async () => {
    const ok = await app.request("/auth/sign-in", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        identifier: "nobody@example.com",
        password: "wrong password!!",
      }),
    })
    eq(ok.status, 401)
    eq(
      [
        ok.headers.get("access-control-allow-origin"),
        ok.headers.get("access-control-allow-credentials"),
      ],
      [ORIGIN, "true"]
    )
    const read = await app.request("/admin/payments", {
      headers: { origin: ORIGIN },
    })
    eq(
      [read.status, read.headers.get("access-control-allow-origin")],
      [401, ORIGIN]
    )
    const missing = await app.request("/nope", { headers: { origin: ORIGIN } })
    eq(
      [missing.status, missing.headers.get("access-control-allow-origin")],
      [404, ORIGIN]
    )
    const evil = await app.request("/auth/sign-in", {
      method: "POST",
      headers: {
        origin: "https://evil.test",
        "content-type": "application/json",
      },
      body: "{}",
    })
    eq(
      [evil.status, evil.headers.get("access-control-allow-origin")],
      [403, null]
    )
  })
})

describe("attendance request hardening", () => {
  test("times, upper-case ids, branch-scoped summaries and the QR module gate over HTTP", async () => {
    const subjA = await id(
      `INSERT INTO subject (name) VALUES ('Hardening Maths')`
    )
    const mk = (branch: string, name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode) VALUES ($1,$2,$3,'class','scheduled',true,'physical')`,
        [subjA, branch, name]
      )
    const [ca, cb] = [await mk(b1, "Hard A"), await mk(b2, "Hard B")]
    const pu = await newUser()
    const stu = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,'HARD1','Hard Pupil','2012-01-01')`,
      [pu]
    )
    for (const b of [b1, b2])
      await q(
        `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,$3)`,
        [stu, b, b === b1]
      )
    for (const c of [ca, cb])
      await q(
        `INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2027-01-01')`,
        [c, stu]
      )
    const rootC = await staffCookie(root)

    // times
    const sess = (courseId: string, over: Record<string, unknown>) =>
      post(
        "/admin/attendance/sessions",
        {
          courseId,
          sessionDate: "2027-03-10",
          startsAt: "09:00",
          endsAt: "10:00",
          ...over,
        },
        rootC
      )
    eq((await sess(ca, { startsAt: "09:60" })).status, 400)
    eq((await sess(ca, { endsAt: "25:00" })).status, 400)
    const same = await sess(ca, { startsAt: "09:00", endsAt: "09:00:00" })
    eq([same.status, same.json.error.code], [422, "session_invalid"])
    const a1 = await sess(ca, {})
    eq([a1.status, a1.json.session.startsAt], [201, "09:00:00"])
    const b1s = await sess(cb, { startsAt: "09:00:00", endsAt: "10:00" })
    eq(b1s.status, 201)

    // upper-case student id
    const marked = await post(
      `/admin/attendance/sessions/${a1.json.session.id}/mark`,
      { entries: [{ studentId: stu.toUpperCase(), status: "present" }] },
      rootC
    )
    eq([marked.status, marked.json.marked], [200, 1])
    eq(
      (
        await post(
          `/admin/attendance/sessions/${b1s.json.session.id}/mark`,
          { entries: [{ studentId: stu, status: "absent" }] },
          rootC
        )
      ).status,
      200
    )

    // summary only for the caller's branches
    const reader = await newUser()
    await acl.assignRole({
      userId: reader,
      roleName: "attendance_marker",
      branchId: b1,
      actor: root,
    })
    const rc = await staffCookie(reader)
    eq((await get(`/admin/students/${stu}/attendance`, rootC)).json.sessions, 2)
    const mine = await get(`/admin/students/${stu}/attendance`, rc)
    eq(
      [mine.status, mine.json.sessions, mine.json.present, mine.json.absent],
      [200, 1, 1, 0]
    )
    eq(
      (await get(`/admin/students/${stu}/attendance?courseId=${cb}`, rc))
        .status,
      403
    )
    eq(
      (await get(`/admin/students/${stu}/attendance?courseId=${ca}`, rc)).json
        .sessions,
      1
    )

    // QR rotation is gated by the module
    const tok = async () =>
      String(
        (await q(`SELECT qr_token FROM student WHERE id = $1`, [stu]))[0]!
          .qr_token
      )
    const before = await tok()
    await q(
      `UPDATE organization SET enabled_modules = enabled_modules || '{"qr_attendance": false}'::jsonb`
    )
    try {
      const off = await post(`/admin/students/${stu}/rotate-qr`, {}, rootC)
      eq([off.status, off.json.error.code], [403, "module_disabled"])
      eq(await tok(), before, "token untouched")
    } finally {
      await q(
        `UPDATE organization SET enabled_modules = enabled_modules || '{"qr_attendance": true}'::jsonb`
      )
    }
    eq((await post(`/admin/students/${stu}/rotate-qr`, {}, rootC)).status, 200)
    eq((await tok()) !== before, true)
  })
})

describe("origin guard configuration and headerless writes", () => {
  const mk = (trustedOrigins: string[]) => appWith({ trustedOrigins })
  let writes = 0
  const write = (
    a: ReturnType<typeof appWith>,
    headers: Record<string, string>
  ) =>
    a.request("/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        // A fresh identifier each time: sign-in failures are counted per identifier, and a shared one would start answering 429 after a few of them.
        identifier: `nobody-${++writes}@example.com`,
        password: "wrong password!!",
      }),
    })

  test("entries are canonical origins: default ports are dropped, other ports stay distinct", async () => {
    const a = mk([
      "https://admin.example.test:443",
      "http://plain.example.test:80",
      "https://Other.Example.Test:8443/",
    ])
    eq((await write(a, { origin: "https://admin.example.test" })).status, 401)
    eq(
      (await write(a, { origin: "https://admin.example.test:443" })).status,
      401
    )
    eq((await write(a, { origin: "http://plain.example.test" })).status, 401)
    eq(
      (await write(a, { origin: "https://other.example.test:8443" })).status,
      401
    )
    eq((await write(a, { origin: "https://other.example.test" })).status, 403)
    eq((await write(a, { origin: "http://admin.example.test" })).status, 403)
    eq(
      (await write(a, { origin: "https://admin.example.test:8443" })).status,
      403
    )
    eq((await write(a, { origin: "null" })).status, 403)
    const pre = await a.request("/auth/sign-in", {
      method: "OPTIONS",
      headers: {
        origin: "https://admin.example.test",
        "access-control-request-method": "POST",
      },
    })
    eq(
      pre.headers.get("access-control-allow-origin"),
      "https://admin.example.test"
    )
  })

  test("an allowlist with an invalid entry is refused at start-up and names the entry", () => {
    const err = (list: string[]) => {
      try {
        mk(list)
      } catch (e) {
        return (e as Error).message
      }
      return null
    }
    for (const bad of [
      [" "],
      [""],
      ["admin.example.com"],
      ["ftp://admin.example.com"],
      ["https://admin.example.com/app"],
      ["https://admin.example.com?x=1"],
      ["https://user:pw@admin.example.com"],
    ]) {
      eq(typeof err(bad), "string", JSON.stringify(bad))
    }
    eq(err([ORIGIN, "nope"])!.includes("trustedOrigins[1]"), true)
    eq(err([ORIGIN, " https://ok.example.test/ "]), null)
  })

  test("a write without Origin passes only when the browser says it is the same origin or there is no session cookie", async () => {
    const cookie = await staffCookie(root)
    const out = (headers: Record<string, string>) =>
      app.request("/auth/sign-out", { method: "POST", headers })
    for (const site of ["same-site", "cross-site", "weird"]) {
      const r = await out({ cookie, "sec-fetch-site": site })
      eq([r.status, (await r.json()).error.code], [403, "bad_origin"], site)
    }
    const bare = await out({ cookie })
    eq(
      [bare.status, (await bare.json()).error.code],
      [403, "bad_origin"],
      "cookie, no headers"
    )
    eq((await get("/auth/me", cookie)).status, 200) // none of the refused sign-outs touched the session
    eq((await out({ "sec-fetch-site": "same-site" })).status, 403)
    eq(
      (await out({})).status !== 403,
      true,
      "no cookie, no headers: server to server"
    )
    eq(
      (await out({ cookie: "other=1" })).status !== 403,
      true,
      "an unrelated cookie is not a session"
    )
    eq(
      (await out({ cookie, "sec-fetch-site": "same-origin" })).status !== 403,
      true
    )
    eq(
      (await get("/auth/me", cookie)).status,
      401,
      "a same-origin sign-out works"
    )
  })
})

describe("unexpected errors are logged without personal data", () => {
  test("a failed student insert reaches the log as name, SQLSTATE, constraint and path only", async () => {
    const { sql } = await import("drizzle-orm")
    const { Hono } = await import("hono")
    const { onError } = await import("../src")
    // a real driver failure carrying personal values, as a failed student registration would
    const failing = () =>
      db.execute(
        sql`INSERT INTO student (student_no, full_name, date_of_birth, nic, phone, email) VALUES ('LOGSECRET1', 'Secret Pupil Name', ${"not-a-date"}, 'NIC-SECRET-123', '+94770001111', 'secret.parent@example.com')`
      )
    const thrown = await failing().then(
      () => null,
      (e: unknown) => e as Error
    )
    if (!thrown) throw new Error("the insert should have failed")
    eq(
      /Secret Pupil Name|NIC-SECRET-123|secret\.parent/.test(
        `${thrown.message} ${JSON.stringify((thrown as { cause?: unknown }).cause ?? "")}`
      ),
      true,
      "the raw error does carry the data"
    )

    const probe = new Hono()
    probe.onError(onError)
    probe.post("/students/:id", async () => {
      await failing()
      return new Response("unreachable")
    })
    probe.post("/plain", () => {
      throw new Error("programmer error")
    })
    const logged: unknown[][] = []
    const original = console.error
    console.error = (...args: unknown[]) => void logged.push(args)
    try {
      const res = await probe.request("/students/abc", { method: "POST" })
      eq([res.status, (await res.json()).error.code], [500, "internal_error"])
      const plain = await probe.request("/plain", { method: "POST" })
      eq(plain.status, 500)
    } finally {
      console.error = original
    }
    eq(logged.length, 2)
    const first = logged[0]!
    // Every logged argument is scanned whole: strings, keys, nested values, errors (name, message, stack, cause) and own properties.
    const seen = new Set<unknown>()
    const parts: string[] = []
    const scan = (v: unknown): void => {
      if (typeof v === "string") return void parts.push(v)
      if (v === null || typeof v !== "object") return void parts.push(String(v))
      if (seen.has(v)) return
      seen.add(v)
      for (const k of Object.getOwnPropertyNames(v)) {
        parts.push(k)
        scan((v as Record<string, unknown>)[k])
      }
      if (v instanceof Error) parts.push(v.name, v.message, v.stack ?? "")
      if (Array.isArray(v)) for (const x of v) scan(x)
    }
    for (const a of first) scan(a)
    const text = parts.join(" ")
    // The entry is a flat record of scalars, so nothing nested can carry a value past the scan above.
    eq(first.length, 2, "the log call has a message and one entry")
    eq(typeof first[0], "string")
    for (const [k, v] of Object.entries(first[1] as Record<string, unknown>))
      eq(
        ["string", "number", "boolean"].includes(typeof v) ||
          (k === "constraint" && v === undefined),
        true,
        `${k} is a scalar`
      )
    for (const secret of [
      "Secret Pupil Name",
      "NIC-SECRET-123",
      "secret.parent@example.com",
      "+94770001111",
      "LOGSECRET1",
      "not-a-date",
      "INSERT INTO student",
    ]) {
      eq(text.includes(secret), false, `the log must not contain ${secret}`)
    }
    const entry = first[1] as Record<string, unknown>
    eq(
      [entry.kind, entry.path, entry.method, typeof entry.code],
      ["database_error", "/students/abc", "POST", "string"]
    )
    eq(typeof entry.name === "string" && entry.name.length > 0, true, "name")
    eq(
      Object.keys(entry)
        .filter((k) => k !== "constraint")
        .sort(),
      ["code", "kind", "method", "name", "path"]
    )
    if (entry.constraint !== undefined) eq(typeof entry.constraint, "string")
    // an unexpected error that is not a query failure is still logged whole
    eq((logged[1]![1] as Error).message, "programmer error")
  })
})

describe("exam routes: shared exams and timestamps", () => {
  async function roleCookie(
    name: string,
    codes: string[],
    branchId: string | null
  ) {
    await q(
      `INSERT INTO role (name, description) VALUES ($1, 'custom') ON CONFLICT DO NOTHING`,
      [name]
    )
    for (const code of codes)
      await q(
        `INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = $2 ON CONFLICT DO NOTHING`,
        [name, code]
      )
    const u = await newUser()
    await acl.assignRole({ userId: u, roleName: name, branchId, actor: root })
    return staffCookie(u)
  }
  async function pupil(courseId: string, branch: string) {
    const userId = await newUser()
    const studentId = await id(
      `INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2012-01-01')`,
      [userId, `SX${++n}`, `Shared ${n}`]
    )
    await q(
      `INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`,
      [studentId, branch]
    )
    await q(
      `INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2027-01-01')`,
      [courseId, studentId]
    )
    return studentId
  }

  test("a manager of one branch sees and marks only that branch's results of a shared exam; root and the all-branches manager see all", async () => {
    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true, "online_exams": true, "lecturer_portal": true}'::jsonb`
    )
    const subj = await id(
      `INSERT INTO subject (name) VALUES ('Shared Subject')`
    )
    const mkCourse = (branch: string, name: string) =>
      id(
        `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`,
        [subj, branch, name]
      )
    const [cA, cB] = [
      await mkCourse(b1, "Shared A"),
      await mkCourse(b2, "Shared B"),
    ]
    const lecId = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Shared Lecturer')`
    )
    const rootCookie = await staffCookie(root)
    const made = await post(
      "/admin/exams/exams",
      {
        lecturerId: lecId,
        title: "Shared paper",
        mode: "paper",
        courseIds: [cA, cB],
        examDate: "2027-03-20",
        maxMarks: 100,
      },
      rootCookie
    )
    eq(made.status, 201)
    const examId = made.json.exam.id as string
    eq(
      (await post(`/admin/exams/exams/${examId}/publish`, {}, rootCookie))
        .status,
      200
    )
    const [sA, sB] = [await pupil(cA, b1), await pupil(cB, b2)]
    const managerA = await roleCookie("exam_mgr_a", ["exams.manage"], b1)
    const managerAll = await roleCookie("exam_mgr_all", ["exams.manage"], null)

    // B's student is out of A's reach; the batch is refused as a whole, even with an A entry in it
    const mixed = await post(
      `/admin/exams/exams/${examId}/marks`,
      {
        entries: [
          { studentId: sA, marks: 70 },
          { studentId: sB, marks: 60 },
        ],
      },
      managerA
    )
    eq([mixed.status, mixed.json.error.code], [403, "forbidden"])
    eq(
      Number(
        (
          await q(
            `SELECT count(*)::int AS c FROM exam_result WHERE exam_id = $1`,
            [examId]
          )
        )[0]!.c
      ),
      0,
      "nothing written"
    )
    eq(
      (
        await post(
          `/admin/exams/exams/${examId}/marks`,
          { entries: [{ studentId: sA, marks: 70 }] },
          managerA
        )
      ).status,
      200
    )
    eq(
      (
        await post(
          `/admin/exams/exams/${examId}/marks`,
          { entries: [{ studentId: sB, marks: 30 }] },
          managerAll
        )
      ).status,
      200
    )

    const seen = async (cookie: string) =>
      (await get(`/admin/exams/exams/${examId}/results`, cookie)).json
    const a = await seen(managerA)
    eq(
      [
        a.results.map((r: { studentId: string }) => r.studentId),
        a.count,
        a.average,
        a.highest,
      ],
      [[sA], 1, "70.00", "70.00"],
      "A only, aggregates too"
    )
    for (const cookie of [managerAll, rootCookie]) {
      const all = await seen(cookie)
      eq(
        [
          all.results.map((r: { studentId: string }) => r.studentId).sort(),
          all.count,
          all.average,
          all.highest,
        ],
        [[sA, sB].sort(), 2, "50.00", "70.00"],
        "everything"
      )
    }
  })

  test("paper exam date and weight are validated as input errors, not database errors", async () => {
    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true, "online_exams": true, "lecturer_portal": true}'::jsonb`
    )
    const lecId = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Input Lecturer')`
    )
    const subj = await id(`INSERT INTO subject (name) VALUES ('Input Subject')`)
    const c = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Input Class','class','scheduled',false)`,
      [subj, b1]
    )
    const rootCookie = await staffCookie(root)
    const paper = {
      lecturerId: lecId,
      title: "Paper",
      mode: "paper",
      courseIds: [c],
      examDate: "2027-03-20",
      maxMarks: 100,
    }
    eq(
      (
        await post(
          "/admin/exams/exams",
          { ...paper, examDate: "2027-02-30" },
          rootCookie
        )
      ).status,
      400,
      "impossible date"
    )
    eq(
      (await post("/admin/exams/exams", { ...paper, weight: "0" }, rootCookie))
        .status,
      400,
      "zero weight"
    )
    eq(
      (await post("/admin/exams/exams", { ...paper, weight: 0 }, rootCookie))
        .status,
      400,
      "numeric zero weight"
    )
    eq(
      (
        await post(
          "/admin/exams/exams",
          { ...paper, maxMarks: "0.00" },
          rootCookie
        )
      ).status,
      400,
      "zero total marks"
    )
    const ok = await post(
      "/admin/exams/exams",
      { ...paper, weight: "0.5" },
      rootCookie
    )
    eq(
      [ok.status, ok.json.exam.examDate, ok.json.exam.weight],
      [201, "2027-03-20", "0.50"],
      "valid values unchanged"
    )
    // zero stays valid for marks earned
    eq(
      (
        await post(
          `/admin/exams/exams/${ok.json.exam.id}/publish`,
          {},
          rootCookie
        )
      ).status,
      200
    )
    const stu = await pupil(c, b1)
    eq(
      (
        await post(
          `/admin/exams/exams/${ok.json.exam.id}/marks`,
          { entries: [{ studentId: stu, marks: 0 }] },
          rootCookie
        )
      ).status,
      200,
      "zero marks earned"
    )
  })

  test("with online_exams off every exam route answers module_disabled before it looks anything up", async () => {
    const rootCookie = await staffCookie(root)
    const none = "00000000-0000-4000-8000-000000000000"
    await q(
      `UPDATE organization SET enabled_modules = '{"parent_portal": true, "lecturer_portal": true}'::jsonb`
    )
    try {
      for (const [m, path] of [
        ["GET", `/admin/exams/exams/${none}/results`],
        ["POST", `/admin/exams/exams/${none}/publish`],
        ["POST", `/admin/exams/exams/${none}/marks`],
        ["PUT", `/admin/exams/questions/${none}`],
      ] as const) {
        const r = await call(m, path, {
          body: m === "GET" ? undefined : {},
          cookie: rootCookie,
        })
        eq([path, r.status, r.json.error.code], [path, 403, "module_disabled"])
      }
      eq(
        (await get(`/admin/exams/exams/${none}/results`)).status,
        401,
        "sign-in is still checked first"
      )
    } finally {
      await q(
        `UPDATE organization SET enabled_modules = '{"parent_portal": true, "online_exams": true, "lecturer_portal": true}'::jsonb`
      )
    }
    eq(
      (await get(`/admin/exams/exams/${none}/results`, rootCookie)).status,
      404,
      "module on: a missing exam is a 404"
    )
  })

  test("exam times must be timestamps with an explicit zone; null, numbers and zone-less strings are refused, and omitted fields stay unset", async () => {
    const lecId = await id(
      `INSERT INTO lecturer (full_name) VALUES ('Time Lecturer')`
    )
    const subj = await id(`INSERT INTO subject (name) VALUES ('Time Subject')`)
    const c = await id(
      `INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Time Class','class','scheduled',false)`,
      [subj, b1]
    )
    const rootCookie = await staffCookie(root)
    const base = {
      lecturerId: lecId,
      title: "Timed",
      mode: "online_mcq",
      courseIds: [c],
      maxAttempts: 1,
    }
    const closes = "2099-01-01T12:00:00Z"
    for (const bad of [null, 0, "2099-01-01T08:00:00", "2099-01-01", "soon"]) {
      eq(
        (
          await post(
            "/admin/exams/exams",
            { ...base, opensAt: bad, closesAt: closes },
            rootCookie
          )
        ).status,
        400,
        `opensAt ${JSON.stringify(bad)}`
      )
    }
    eq(
      (
        await post(
          "/admin/exams/exams",
          { ...base, opensAt: "2099-01-01T08:00:00Z", closesAt: null },
          rootCookie
        )
      ).status,
      400,
      "closesAt null"
    )
    const ok = await post(
      "/admin/exams/exams",
      { ...base, opensAt: "2099-01-01T13:30:00+05:30", closesAt: closes },
      rootCookie
    )
    eq(
      [ok.status, new Date(ok.json.exam.opensAt).toISOString()],
      [201, "2099-01-01T08:00:00.000Z"],
      "an offset is honoured"
    )
    const missing = await post(
      "/admin/exams/exams",
      { ...base, closesAt: closes },
      rootCookie
    )
    eq([missing.status, missing.json.error.code], [422, "exam_invalid"])
  })
})

describe("notices screen reads", () => {
  test("board, choices and student search need notices.manage, stay in the caller's branches and are not cached", async () => {
    const b1 = String((await q(`SELECT id FROM branch ORDER BY created_at LIMIT 1`))[0]!.id)
    const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Board far')`)
    await q(`INSERT INTO role (name, description) VALUES ('board_writer', 'custom')`)
    await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'board_writer' AND p.code = 'notices.manage'`)
    const writer = await newUser()
    await acl.assignRole({ userId: writer, roleName: "board_writer", branchId: b1, actor: root })
    const w = await staffCookie(writer)
    const made = await post("/admin/notices", { branchId: b1, title: "Board probe", body: "x" }, w)
    eq(made.status, 201)

    const board = await call("GET", "/admin/notices/board?search=Board%20probe&state=published&audience=all&branch=" + b1 + "&limit=1&offset=0", { cookie: w })
    eq([board.status, board.json.total, board.json.notices[0].id, board.json.notices[0].targets[0].label], [200, 1, made.json.notice.id, "Everyone"])
    eq((await call("GET", "/admin/notices/board?search=no-such-words", { cookie: w })).json.total, 0)
    eq((await call("GET", "/admin/notices/board?branch=" + b2, { cookie: w })).json.total, 0)
    eq((await call("GET", "/admin/notices/board?state=draft", { cookie: w })).status, 400)
    eq((await call("GET", "/admin/notices/board?audeince=all", { cookie: w })).status, 400)
    const choices = await call("GET", "/admin/notices/choices", { cookie: w })
    eq([choices.status, choices.json.branches.map((b: { id: string }) => b.id)], [200, [b1]])
    eq((await call("GET", `/admin/notices/students?branchId=${b1}&search=zz`, { cookie: w })).status, 200)
    eq((await call("GET", `/admin/notices/students?branchId=${b2}&search=zz`, { cookie: w })).status, 403)
    for (const path of ["/admin/notices/board", "/admin/notices/choices", `/admin/notices/students?branchId=${b1}&search=zz`]) {
      eq((await call("GET", path, { cookie: w })).cache, "no-store", path)
    }
    const nobody = await staffCookie(await newUser())
    for (const path of ["/admin/notices/board", "/admin/notices/choices", `/admin/notices/students?branchId=${b1}&search=zz`]) {
      eq((await call("GET", path, { cookie: nobody })).status, 403, path)
      eq((await call("GET", path, {})).status, 401, path)
    }
    await call("DELETE", `/admin/notices/${made.json.notice.id}`, { cookie: w })
  })
})

describe("notifications screen", () => {
  test("every route needs notifications.manage; reads are not cached and writes are strict and audited", async () => {
    await q(`UPDATE organization SET enabled_modules = coalesce(enabled_modules, '{}'::jsonb) || '{"sms": true}'`)
    const who = await newUser()
    const rowId = await id(
      `INSERT INTO notification (user_id, channel, event, event_key, payload, status, error) VALUES ($1,'sms','installment_due','api-probe','{"amountDue":"1.00"}','failed','refused')`,
      [who]
    )
    const rootCookie = await staffCookie(root)
    const nobody = await staffCookie(await newUser())
    const reads = ["/admin/notifications", "/admin/notification-channels", "/admin/notification-templates"]
    for (const path of reads) {
      const ok = await call("GET", path, { cookie: rootCookie })
      eq([ok.status, ok.cache], [200, "no-store"], path)
      eq((await call("GET", path, { cookie: nobody })).status, 403, path)
      eq((await call("GET", path, {})).status, 401, path)
    }
    const log = await call("GET", "/admin/notifications?search=api-probe&status=failed&channel=sms&event=installment_due&limit=1&offset=0", { cookie: rootCookie })
    eq([log.json.total, log.json.notifications[0].id], [1, rowId])
    eq((await call("GET", "/admin/notifications?search=no-such-words", { cookie: rootCookie })).json.total, 0)
    eq((await call("GET", "/admin/notifications?stat=failed", { cookie: rootCookie })).status, 400)

    const writes: [string, string, unknown][] = [
      ["PUT", "/admin/notification-channels/sms", { enabled: true }],
      ["POST", `/admin/notifications/${rowId}/retry`, undefined],
      ["PUT", "/admin/notification-templates/installment_due/sms", { body: "Pay {{amountDue}}" }],
    ]
    for (const [method, path, body] of writes) eq((await call(method, path, { cookie: nobody, body })).status, 403, path)
    for (const [method, path, body] of writes) eq((await call(method, path, { cookie: rootCookie, body })).status, 200, path)
    await q(`UPDATE notification SET status = 'unconfirmed', error = 'timed out' WHERE id = $1`, [rowId])
    eq((await call("POST", `/admin/notifications/${rowId}/resolve`, { cookie: rootCookie, body: { outcome: "sent", attempt: 0, extra: 1 } })).status, 400)
    eq((await call("POST", `/admin/notifications/${rowId}/resolve`, { cookie: rootCookie, body: { outcome: "sent" } })).status, 400, "an answer names its attempt")
    eq((await call("POST", `/admin/notifications/${rowId}/resolve`, { cookie: rootCookie, body: { outcome: "sent", attempt: 1 } })).status, 409, "an answer about another attempt")
    eq((await call("POST", `/admin/notifications/${rowId}/resolve`, { cookie: nobody, body: { outcome: "sent", attempt: 0 } })).status, 403)
    eq((await call("POST", `/admin/notifications/${rowId}/resolve`, { cookie: rootCookie, body: { outcome: "sent", attempt: 0 } })).status, 200)
    eq((await call("PUT", "/admin/notification-templates/notice/sms", { cookie: rootCookie, body: { body: "x" } })).status, 400)
    eq((await call("PUT", "/admin/notification-channels/in_app", { cookie: rootCookie, body: { enabled: false } })).status, 400)
    const actions = await q(`SELECT DISTINCT action FROM audit_log WHERE action LIKE 'notification%' ORDER BY action`)
    eq(actions.map((a) => a.action), ["notification.resolve", "notification.retry", "notification_channel.update", "notification_template.update"])
    await call("PUT", "/admin/notification-channels/sms", { cookie: rootCookie, body: { enabled: false } })
    await q(`DELETE FROM notification WHERE id = $1`, [rowId])
    await q(`DELETE FROM notification_template`)
  })
})

describe("messages screen", () => {
  test("staff only; a thread belongs to its participants; reads are not cached and writes are strict", async () => {
    const a = await newUser()
    const b = await newUser()
    for (const who of [a, b]) await acl.assignRole({ userId: who, roleName: "root_admin", actor: root })
    const aCookie = await staffCookie(a)
    const bCookie = await staffCookie(b)
    const rootCookie = await staffCookie(root)
    const nobody = await staffCookie(await newUser())
    for (const path of ["/admin/message-people", "/admin/message-threads"]) {
      eq((await call("GET", path, {})).status, 401, path)
      eq((await call("GET", path, { cookie: nobody })).status, 403, path)
      const ok = await call("GET", path, { cookie: aCookie })
      eq([ok.status, ok.cache], [200, "no-store"], path)
    }
    eq((await call("GET", "/admin/message-threads?q=x", { cookie: aCookie })).status, 400)
    eq((await call("GET", "/admin/message-people?limit=1", { cookie: aCookie })).status, 400)
    eq((await call("POST", "/admin/message-threads", { cookie: aCookie, body: { subject: "x", participantIds: [b], extra: 1 } })).status, 400)
    const made = await call("POST", "/admin/message-threads", { cookie: aCookie, body: { subject: "api-probe", participantIds: [b], body: "hello" } })
    eq(made.status, 201)
    const base = `/admin/message-threads/${made.json.id}`

    const seen = await call("GET", `${base}?limit=1`, { cookie: bCookie })
    eq([seen.status, seen.cache, seen.json.messages[0].body, seen.json.hasOlder], [200, "no-store", "hello", false])
    eq((await call("GET", base, { cookie: rootCookie })).status, 404)
    eq((await call("POST", `${base}/messages`, { cookie: rootCookie, body: { body: "no" } })).status, 404)

    const list = async (query: string) => (await call("GET", `/admin/message-threads?${query}`, { cookie: bCookie })).json
    eq((await list("unread=true&search=api-probe&limit=1")).matching, 1)
    eq((await call("POST", `${base}/read`, { cookie: bCookie, body: { upTo: seen.json.messages[0].id, extra: 1 } })).status, 400)
    eq((await call("POST", `${base}/read`, { cookie: bCookie, body: { upTo: seen.json.messages[0].id } })).status, 200)
    eq((await list("unread=true&search=api-probe")).matching, 0)
    eq((await call("POST", `${base}/unread`, { cookie: bCookie })).status, 200)
    eq((await list("unread=true&search=api-probe")).matching, 1)
    eq((await list("search=no-such-words")).matching, 0)
    eq((await call("POST", `${base}/messages`, { cookie: bCookie, body: { body: "back", extra: 1 } })).status, 400)
    eq((await call("POST", `${base}/messages`, { cookie: bCookie, body: { body: "back" } })).status, 201)
    eq((await call("GET", `${base}?limit=1`, { cookie: aCookie })).json.hasOlder, true)
    await q(`DELETE FROM message_thread WHERE id = $1`, [made.json.id])
    for (const who of [a, b]) await acl.revokeRole({ userId: who, roleName: "root_admin", actor: root })
  })
})

describe("fixtures leave constraint enforcement on", () => {
  // Runs last: a fixture that skipped foreign keys and failed before restoring them would show here instead of silently weakening every later check.
  test("the connection is back in normal replication mode and foreign keys reject a dangling reference", async () => {
    eq(
      (await q(`SHOW session_replication_role`))[0]!.session_replication_role,
      "origin",
      "role"
    )
    let failure: unknown = null
    try {
      await q(
        `INSERT INTO enrollment (course_id, student_id) VALUES (gen_random_uuid(), gen_random_uuid())`
      )
    } catch (e) {
      failure = e
    }
    // The driver error may sit under a wrapper's `cause`.
    let db: { code?: string; constraint?: string } | null = null
    for (let e = failure as any; e && !db; e = e.cause)
      if (typeof e.code === "string") db = e
    eq(db?.code, "23503", "a dangling reference is a foreign key violation")
    if (db?.constraint)
      eq(
        /^enrollment_(course|student)_/.test(db.constraint),
        true,
        `the constraint is an enrolment foreign key (${db.constraint})`
      )
  })
})

// Last in the file: it pays a payout, which the payout tests above would otherwise count.
describe("uploaded files", () => {
  async function withRole(name: string, codes: string[], branchId: string | null) {
    await q(`INSERT INTO role (name, description) VALUES ($1, 'custom') ON CONFLICT DO NOTHING`, [name])
    for (const code of codes) await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = $1 AND p.code = $2 ON CONFLICT DO NOTHING`, [name, code])
    const u = await newUser()
    await acl.assignRole({ userId: u, roleName: name, branchId, actor: root })
    return staffCookie(u)
  }

  test("uploads over HTTP: a file is attached only by the person who uploaded it for that use, and read only through its record", async () => {
    // Only a root administrator may write a lecturer's questions for them.
    const owner = await staffCookie(root)
    const other = await withRole("up_other", ["content.manage", "exams.manage", "payouts.manage"], null)
    const none = await withRole("up_none", ["students.read"], null)
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"online_exams": true}'::jsonb`)
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": true}'::jsonb`)
    const lecturer = await id(`INSERT INTO lecturer (full_name) VALUES ('Upload Teacher')`)
    const body = new TextEncoder().encode("%PDF-1.7 notes")
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
    const upload = async (cookie: string, purpose: string, type: string, bytes: Uint8Array) => {
      const started = await post("/admin/uploads", { purpose, type, size: bytes.length }, cookie)
      eq([started.status, started.cache], [200, "no-store"])
      eq((await fetch(started.json.url, { method: "PUT", headers: { "content-type": type }, body: bytes as BodyInit })).status, 200)
      const done = await post("/admin/uploads/complete", { token: started.json.token }, cookie)
      eq(done.status, 201)
      return done.json.fileId as string
    }
    const ask = { purpose: "content", type: "application/pdf", size: 5 }
    eq((await post("/admin/uploads", ask)).status, 401)
    eq((await post("/admin/uploads", ask, none)).status, 403)
    eq((await post("/admin/uploads", { ...ask, purpose: "slip" }, owner)).status, 400)
    eq((await post("/admin/uploads", { ...ask, key: "files/x" }, owner)).status, 400)

    const notes = await upload(owner, "content", "application/pdf", body)
    const item = { lecturerId: lecturer, kind: "file", title: "Upload notes", accessType: "free_registered", branchIds: [b1] }
    eq((await post("/admin/content/items", { ...item, fileId: notes }, other)).status, 400)
    const image = await upload(owner, "question_image", "image/png", png)
    eq((await post("/admin/content/items", { ...item, fileId: image }, owner)).status, 400)
    const made = await post("/admin/content/items", { ...item, fileId: notes }, owner)
    eq(made.status, 201)
    const link = await get(`/admin/content/items/${made.json.item.id}/file`, owner)
    eq([link.status, link.cache, await (await fetch(link.json.url)).text()], [200, "no-store", "%PDF-1.7 notes"])
    eq((await get(`/admin/content/items/${made.json.item.id}/file`, none)).status, 403)
    eq((await get(`/admin/files/${notes}`, owner)).status, 404, "no file is read by its id")

    // A question's image: its own upload to add or change one; the one it has may stay whoever edits.
    const question = { body: "Which?", options: [{ body: "A", isCorrect: true }, { body: "B", isCorrect: false }] }
    eq((await post("/admin/exams/questions", { ...question, lecturerId: lecturer, imageFileId: notes }, owner)).status, 400)
    const asked = await post("/admin/exams/questions", { ...question, lecturerId: lecturer, imageFileId: image }, owner)
    eq(asked.status, 201)
    const qid = asked.json.question.id as string
    const put = (cookie: string, imageFileId: string) => call("PUT", `/admin/exams/questions/${qid}`, { cookie, body: { ...question, imageFileId } })
    const mine = await upload(owner, "question_image", "image/png", png)
    eq((await put(owner, mine.toUpperCase())).status, 200)
    eq((await put(owner, mine)).status, 200)
    const theirs = await upload(other, "question_image", "image/png", png)
    eq((await put(owner, theirs)).status, 400)
    eq((await get(`/admin/questions/${qid}/image`, owner)).json.type, "image/png")
    eq((await get(`/admin/questions/${qid}/image`, none)).status, 403)

    // With exams switched off, their pictures are not served.
    const modules = (await q(`SELECT enabled_modules AS m FROM organization`))[0]!.m
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"online_exams": false}'::jsonb`)
    eq((await get(`/admin/questions/${qid}/image`, owner)).status, 403)
    await q(`UPDATE organization SET enabled_modules = $1::jsonb`, [JSON.stringify(modules)])

    // Proof of a payout.
    const payout = await id(`INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable, status) VALUES ($1,'2027-02-01','2027-03-01','100','20','80','draft')`, [lecturer])
    await q(`UPDATE teacher_payout SET status = 'approved', approved_by = $2 WHERE id = $1`, [payout, root])
    const pay = { paymentReference: "UP-1", paidOn: "2027-03-10" }
    eq((await post(`/admin/payouts/${payout}/paid`, { ...pay, proofFileId: notes }, owner)).status, 400)
    eq((await get(`/admin/payouts/${payout}/proof`, owner)).status, 404)
    const proof = await upload(owner, "payout_proof", "application/pdf", body)
    eq((await post(`/admin/payouts/${payout}/paid`, { ...pay, proofFileId: proof }, owner)).status, 200)
    eq((await get(`/admin/payouts/${payout}/proof`, owner)).status, 200)
    // As the other payout reads: nothing while commissions are switched off.
    const modulesOn = (await q(`SELECT enabled_modules::text AS m FROM organization`))[0]!.m
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"commissions": false}'::jsonb`)
    eq((await get(`/admin/payouts/${payout}/proof`, owner)).status, 403)
    await q(`UPDATE organization SET enabled_modules = $1::jsonb`, [modulesOn])
    eq((await get(`/admin/payouts/${payout}/proof`, none)).status, 403)

    // Without a bucket, uploading and opening say so.
    const bare = createApi({ ...deps, config: { trustedOrigins: [ORIGIN], secureCookie: true } } as Parameters<typeof createApi>[0])
    const refused = await bare.request("/admin/uploads", { method: "POST", headers: { origin: ORIGIN, cookie: owner, "content-type": "application/json" }, body: JSON.stringify(ask) })
    eq([refused.status, ((await refused.json()) as { error: { message: string } }).error.message], [403, "File storage is not set up yet."])
  })
})

describe("portal billing", () => {
  test("a student sees and pays their own, a parent their child's, and nobody anyone else's", async () => {
    const pupil = async (no: string, name: string) => {
      const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2010-01-01')`, [no, name])
      await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [sid, b1])
      return sid
    }
    const mine = await pupil("PB-1", "Billing Child")
    const stranger = await pupil("PB-2", "Someone Else")
    const owe = async (student: string, branch: string, total: string) => {
      const invoiceId = await id(`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1,$2,'2027-03-01','2027-04-01',$3,0,$3,'pending')`, [student, branch, total])
      await q(`INSERT INTO invoice_item (invoice_id, kind, amount, description) VALUES ($1,'adjustment',$2,'Lab fee')`, [invoiceId, total])
      return invoiceId
    }
    await owe(mine, b1, "1000.00")
    await owe(stranger, b1, "700.00")

    const studentUser = await newUser()
    await q(`UPDATE student SET user_id = $1 WHERE id = $2`, [studentUser, mine])
    const parentUser = await newUser()
    const guardian = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Billing Parent','94771230555',$1,true)`, [parentUser])
    await q(`INSERT INTO student_guardian (student_id, guardian_id, is_primary) VALUES ($1,$2,true)`, [mine, guardian])
    const me = await plainCookie(studentUser)
    const parent = await plainCookie(parentUser)

    const method = String((await q(`SELECT id FROM payment_method WHERE type = 'bank_transfer'`))[0]!.id)
    await q(`UPDATE payment_method SET is_active = true WHERE id = $1`, [method])
    const account = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1,'Portal Bank','Institute','555000111')`, [b1])
    const elsewhere = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES ($1,'Kandy Bank','Institute','999000111')`, [b2])

    // Reading: the student and the parent see the same child; no one else's, and no one signed out.
    const read = await get("/student/billing", me)
    eq([read.status, read.cache, read.json.outstanding, read.json.canSubmit, read.json.uploadsOn], [200, "no-store", "1000.00", true, true])
    const numbers = read.json.accounts.map((a: any) => a.accountNumber)
    eq([numbers.includes("555000111"), numbers.includes("999000111")], [true, false], "only the branches that are owed")
    eq(read.json.invoices.map((i: any) => i.items[0].description), ["Lab fee"])
    eq((await get(`/parent/children/${mine}/billing`, parent)).json.outstanding, "1000.00")
    eq((await get(`/parent/children/${stranger}/billing`, parent)).status, 403)
    eq((await get("/student/billing")).status, 401)
    eq((await get("/student/billing", parent)).status, 403)
    eq((await get(`/parent/children/${mine}/billing`, me)).status, 403)

    // Classes: the same rule for who sees whom, and the online link only in the student's own portal.
    const subjectId = await id(`INSERT INTO subject (name) VALUES ('Portal Science')`)
    const klass = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, delivery_mode) VALUES ($1,$2,'Portal Class','class','scheduled','online')`, [subjectId, b1])
    await q(`INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2020-01-01')`, [klass, mine])
    await q(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at, delivery_mode, meeting_provider, meeting_url) VALUES ($1,'2099-03-02','10:00','11:00','online','zoom','https://zoom.example/private')`, [klass])
    for (const page of ["home", "courses", "timetable?day=2099-03-02", "attendance/log"]) {
      const asStudent = await get(`/student/${page}`, me)
      eq([page, asStudent.status, asStudent.cache], [page, 200, "no-store"])
      eq([page, (await get(`/parent/children/${mine}/${page}`, parent)).status], [page, 200])
      eq([page, (await get(`/parent/children/${stranger}/${page}`, parent)).status], [page, 403])
      eq([page, (await get(`/student/${page}`)).status, (await get(`/student/${page}`, parent)).status, (await get(`/parent/children/${mine}/${page}`, me)).status], [page, 401, 403, 403])
    }
    eq((await get("/student/timetable?day=2099-03-02", me)).json.classes[0].meetingUrl, "https://zoom.example/private")
    const childWeek = (await get(`/parent/children/${mine}/timetable?day=2099-03-02`, parent)).json
    eq([childWeek.classes[0].courseName, childWeek.classes[0].meetingUrl], ["Portal Class", null])
    eq((await get("/student/timetable?day=tomorrow", me)).status, 400)
    eq((await get("/student/attendance/log?courseId=nonsense", me)).status, 400)

    const pdf = new TextEncoder().encode("%PDF-1.7 slip")
    const slip = async (cookie: string, base: string) => {
      const started = await post(`${base}/uploads`, { purpose: "payment_slip", type: "application/pdf", size: pdf.length }, cookie)
      eq(started.status, 200)
      eq((await fetch(started.json.url, { method: "PUT", headers: { "content-type": "application/pdf" }, body: pdf as BodyInit })).status, 200)
      const done = await post(`${base}/uploads/complete`, { token: started.json.token }, cookie)
      eq(done.status, 201)
      return done.json.fileId as string
    }
    eq((await post("/student/uploads", { purpose: "content", type: "application/pdf", size: 5 }, me)).status, 400)
    eq((await post("/admin/uploads", { purpose: "payment_slip", type: "application/pdf", size: 5 }, await staffCookie(root))).status, 400)

    const first = await slip(me, "/student")
    const pay = { studentId: mine, bankAccountId: account, bankName: "Portal Bank", accountNumber: "555000111", amount: "400.00", paidOn: "2026-12-01", referenceNo: "PB-REF-1", slipFileId: first }
    const why = async (path: string, body: unknown, cookie: string) => {
      const r = await post(path, body, cookie)
      return [r.status, r.json?.error?.message ?? ""] as const
    }
    eq((await why("/student/payments", { ...pay, paidOn: "2999-01-01" }, me))[1], "The date paid cannot be in the future.")
    eq((await why("/student/payments", { ...pay, referenceNo: "  " }, me))[0], 400)
    eq((await why("/student/payments", { ...pay, slipFileId: undefined }, me))[0], 400)
    eq((await why("/student/payments", { ...pay, amount: "1000.01" }, me))[1], "The amount is more than the 1000.00 still to pay in this branch.")
    eq((await why("/student/payments", { ...pay, bankAccountId: elsewhere, bankName: "Kandy Bank", accountNumber: "999000111" }, me))[1], "There is nothing to pay in this branch.")
    // The details were corrected after the page was read: nothing is recorded against an account the payer was not shown.
    const changed = "These bank details have changed. Check them before sending again. If you already paid into the old account, contact the office."
    eq(await why("/student/payments", { ...pay, accountNumber: "555000999" }, me), [422, changed])
    // The page showed another student than the one signed in now.
    eq(await why("/student/payments", { ...pay, studentId: stranger }, me), [400, "This page was showing a different student. Reload the page before sending."])
    eq((await why("/student/payments", { ...pay, bankName: "Old Bank" }, me))[1], changed)
    eq((await why("/student/payments", { ...pay, studentId: stranger }, me))[0], 400)
    eq((await why(`/parent/children/${mine}/payments`, pay, parent))[1], "Upload the file again.", "another person's slip")
    eq((await why(`/parent/children/${stranger}/payments`, { ...pay, slipFileId: await slip(parent, "/parent") }, parent))[0], 403)

    const sent = await post("/student/payments", pay, me)
    eq(sent.status, 201)
    eq((await why("/student/payments", { ...pay, referenceNo: "PB-REF-2" }, me))[1], "This slip was already sent with a payment.")
    eq((await why("/student/payments", { ...pay, slipFileId: await slip(me, "/student") }, me))[0], 422, "the same bank reference")
    for (const [ref, cookie, path] of [["PB-REF-2", parent, `/parent/children/${mine}/payments`], ["PB-REF-3", me, "/student/payments"]] as const) {
      eq((await post(path, { ...pay, amount: "100.00", referenceNo: ref, slipFileId: await slip(cookie, path.startsWith("/parent") ? "/parent" : "/student") }, cookie)).status, 201)
    }
    eq((await why("/student/payments", { ...pay, referenceNo: "PB-REF-4", slipFileId: await slip(me, "/student") }, me))[1], "3 payments are already waiting to be checked. Wait for one to be verified before sending another.")
    const waiting = (await get("/student/billing", me)).json
    eq([waiting.outstanding, waiting.waiting, waiting.canSubmit, waiting.payments.length], ["1000.00", 3, false, 3])

    // Staff see the slip, in the payment's branch only.
    const paymentId = sent.json.paymentId as string
    const staff = await staffCookie(root)
    const view = await get(`/admin/payments/${paymentId}/slip`, staff)
    eq([view.status, await (await fetch(view.json.url)).text()], [200, "%PDF-1.7 slip"])
    const kandyUser = await newUser()
    await q(`INSERT INTO role (name, description) VALUES ('pb_verify', 'custom')`)
    await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'pb_verify' AND p.code = 'payments.verify'`)
    await acl.assignRole({ userId: kandyUser, roleName: "pb_verify", branchId: b2, actor: root })
    eq((await get(`/admin/payments/${paymentId}/slip`, await staffCookie(kandyUser))).status, 403)
    eq((await get(`/admin/payments/${paymentId}/slip`, me)).status, 403)

    // A verified payment has a receipt, which only its own student and parent can open.
    await payments.verifyPayment({ paymentId, verifiedBy: root })
    const after = (await get("/student/billing", me)).json
    eq([after.outstanding, after.receipts.length, after.waiting], ["600.00", 1, 2])
    const receipt = after.receipts[0].id as string
    eq((await get(`/student/receipts/${receipt}`, me)).json.amount, "400.00")
    eq((await get(`/parent/children/${mine}/receipts/${receipt}`, parent)).status, 200)
    const otherUser = await newUser()
    await q(`UPDATE student SET user_id = $1 WHERE id = $2`, [otherUser, stranger])
    eq((await get(`/student/receipts/${receipt}`, await plainCookie(otherUser))).status, 404)
    eq((await get(`/parent/children/${stranger}/receipts/${receipt}`, parent)).status, 403)

    // Without file storage the page still loads, says so, and refuses uploads.
    const bare = createApi({ ...deps, config: { trustedOrigins: [ORIGIN], secureCookie: true } } as Parameters<typeof createApi>[0])
    const noStore = await bare.request("/student/billing", { headers: { cookie: me } })
    eq([noStore.status, ((await noStore.json()) as any).uploadsOn], [200, false])
    const refused = await bare.request("/student/uploads", { method: "POST", headers: { cookie: me, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ purpose: "payment_slip", type: "application/pdf", size: 5 }) })
    eq(((await refused.json()) as any).error.message, "Payment slips cannot be uploaded yet. Please contact the office.")

    // Only students and guardians may upload a slip, whichever way the upload is asked for.
    let forbidden = ""
    await createUploads({ db, ...storage }).start({ user: root, purpose: "payment_slip", type: "application/pdf", size: 5 }).catch((e) => (forbidden = e.code))
    eq(forbidden, "forbidden")

    // What is listed: not cancelled invoices, not switched-off accounts, not another student's payments or receipts.
    const cancelled = await owe(mine, b1, "50.00")
    await q(`UPDATE invoice SET status = 'cancelled' WHERE id = $1`, [cancelled])
    const waived = await owe(mine, b1, "60.00")
    await q(`UPDATE invoice SET status = 'waived' WHERE id = $1`, [waived])
    const closed = await id(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number, is_active) VALUES ($1,'Closed Bank','Institute','111000111',false)`, [b1])
    const otherPayment = await payments.submitPayment({ studentId: stranger, branchId: b1, paymentMethodId: method, bankAccountId: account, amount: "700.00", paidOn: "2026-12-01", referenceNo: "PB-OTHER", submittedBy: otherUser, slipFileId: await slip(await plainCookie(otherUser), "/student") })
    await payments.verifyPayment({ paymentId: otherPayment.id, verifiedBy: root })
    const listed = (await get("/student/billing", me)).json
    eq([listed.invoices.length, listed.outstanding, listed.payments.length, listed.receipts.length], [2, "600.00", 3, 1])
    eq(listed.accounts.some((a: any) => a.id === closed), false)

    // A slip from a rejected payment can be sent again.
    const rejected = (await q(`SELECT id, slip_file_id FROM payment WHERE reference_no = 'PB-REF-2'`))[0]!
    await payments.rejectPayment({ paymentId: String(rejected.id), rejectedBy: root, reason: "Unclear" })
    const byParent = `/parent/children/${mine}/payments`
    eq((await post(byParent, { ...pay, amount: "50.00", referenceNo: "PB-REF-5", slipFileId: String(rejected.slip_file_id) }, parent)).status, 201)

    // An unknown account, and transfers switched off.
    const spare = await slip(me, "/student")
    const nowhere = "00000000-0000-4000-8000-000000000000"
    eq((await why("/student/payments", { ...pay, bankAccountId: nowhere, referenceNo: "PB-REF-6", slipFileId: spare }, me))[1], "This bank account is not available.")
    await q(`UPDATE payment_method SET is_active = false WHERE id = $1`, [method])
    const off = (await get("/student/billing", me)).json
    eq([off.transfersOn, off.accounts.length, off.canSubmit], [false, 0, false])
    eq((await why("/student/payments", { ...pay, referenceNo: "PB-REF-6", slipFileId: spare }, me))[1], "Bank transfers are not being accepted.")
    await q(`UPDATE payment_method SET is_active = true WHERE id = $1`, [method])

    // A verifier of the payment's own branch sees its slip.
    const colomboUser = await newUser()
    await acl.assignRole({ userId: colomboUser, roleName: "pb_verify", branchId: b1, actor: root })
    eq((await get(`/admin/payments/${paymentId}/slip`, await staffCookie(colomboUser))).status, 200)

    // Slips that are uploaded and never sent are capped.
    for (;;) {
      const started = await post("/student/uploads", { purpose: "payment_slip", type: "application/pdf", size: pdf.length }, me)
      if (started.status !== 200) {
        eq(started.json.error.message, "Too many slips were uploaded without being sent. Try again tomorrow.")
        break
      }
      await fetch(started.json.url, { method: "PUT", headers: { "content-type": "application/pdf" }, body: pdf as BodyInit })
      await post("/student/uploads/complete", { token: started.json.token }, me)
    }
    eq(Number((await q(`SELECT count(*)::int AS n FROM file f LEFT JOIN payment p ON p.slip_file_id = f.id WHERE f.uploaded_by = $1 AND p.id IS NULL`, [studentUser]))[0]!.n), 10)
    await q(`UPDATE file SET created_at = now() - interval '25 hours' WHERE uploaded_by = $1`, [studentUser])
    eq((await post("/student/uploads", { purpose: "payment_slip", type: "application/pdf", size: pdf.length }, me)).status, 200)
  })
})

describe("Checking a receipt without signing in", () => {
  const code = "public-check-unknown-code"
  const count = async () => (await q(`SELECT key FROM auth_rate_limit WHERE key LIKE 'receipt-check:%' ORDER BY key`)).map((r) => r.key)

  test("needs no session, is never cached, and answers a code that cannot exist like an unknown one", async () => {
    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'receipt-check:%'`)
    for (const path of [code, "short", "bad%20code%20bad%20code", "a".repeat(65)]) {
      const res = await get(`/public/receipts/${path}`)
      eq(res.status, 200)
      eq(res.json, { status: "not_found" })
    }
    const res = await appWith({}).request(`http://api.test/public/receipts/${code}`)
    eq(res.headers.get("cache-control"), "no-store")
  })

  test("is limited per address", async () => {
    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'receipt-check:%'`)
    const proxied = appWith({ trustProxy: true })
    const ask = (ip: string) => proxied.request(`http://api.test/public/receipts/${code}`, { headers: { "x-forwarded-for": ip } })
    for (let i = 0; i < 60; i++) eq((await ask("10.1.1.1")).status, 200)
    eq((await ask("10.1.1.1")).status, 429)
    eq((await ask("10.1.1.2")).status, 200, "another address is not affected")
    eq(await count(), ["receipt-check:10.1.1.1", "receipt-check:10.1.1.2"])
    await q(`DELETE FROM auth_rate_limit WHERE key LIKE 'receipt-check:%'`)
  })
})

describe("Integrations", () => {
  test("says what is set up and tests storage, only for someone who may update the organization", async () => {
    const admin = await newUser()
    await acl.assignRole({ userId: admin, roleName: "root_admin", actor: root })
    const cookie = await staffCookie(admin)
    const got = await get("/admin/integrations", cookie)
    eq(got.status, 200)
    eq(Object.keys(got.json).sort(), ["jobs", "sms", "storage"])
    eq([got.json.sms.configured, got.json.storage], [true, { configured: true }])
    eq(/accountId|bucket|secret|accessKey|token/i.test(JSON.stringify(got.json)), false, "no setting's value or name")
    const tested = await post("/admin/integrations/storage/test", {}, cookie)
    eq([tested.status, tested.json], [200, { ok: true, problem: null }])

    // Staff with another job, so the refusal is this route's own and not the door to /admin.
    const teller = await newUser()
    await acl.assignRole({ userId: teller, roleName: "student_counselor", branchId: b1, actor: root })
    const other = await staffCookie(teller)
    eq((await get("/admin/integrations", other)).status, 403)
    eq((await post("/admin/integrations/storage/test", {}, other)).status, 403)
    eq((await get("/admin/integrations")).status, 401)
  })
})
