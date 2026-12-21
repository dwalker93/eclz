/**
 * Seed for the browser run. Fixed dates, Asia/Colombo. Refuses any database whose name does not end in `_e2e`.
 * Run from the repo root: DATABASE_URL=postgres://.../eclz_e2e bun run e2e/seed/seed.ts
 */
import { sql } from "drizzle-orm";
import { createFirstAdmin } from "../../packages/auth/src/bootstrap";
import { MODULES, baAccount, user } from "../../packages/db/src/schema";
import { createDb } from "../../packages/db/src/client";
import {
  createAccessControlService,
  createAttendanceService,
  createExamService,
  createPaymentService,
  hmacSigner,
} from "../../packages/domain/src";
import { ACCOUNTS, PASSWORD } from "../lib/accounts";
import { e2eDatabase } from "../lib/dburl";

const url = process.env.DATABASE_URL ?? "";
if (!e2eDatabase(url)) {
  console.error("Refusing to seed: DATABASE_URL must point at a database whose name ends in _e2e.");
  process.exit(1);
}
const { db, client } = createDb(url);
const q = async <T = Record<string, any>>(s: ReturnType<typeof sql>): Promise<T[]> => (await db.execute(s)) as unknown as T[];
const one = async (s: ReturnType<typeof sql>): Promise<string> => String((await q(s))[0]!.id);

try {
  const NOW = new Date("2026-12-14T04:30:00Z"); // Mon 14 Dec 2026, 10:00 in Colombo
  const org = await one(sql`SELECT id FROM organization LIMIT 1`);
  // Everything that needs no outside service; gateway, email, SMS and web push stay off so the run sends nothing.
  const on = Object.fromEntries(MODULES.filter((m) => !["gateway", "email", "sms", "web_push"].includes(m)).map((m) => [m, true]));
  await db.execute(sql`UPDATE organization SET enabled_modules = ${JSON.stringify(on)}::jsonb`);
  const colombo = await one(sql`SELECT id FROM branch ORDER BY created_at LIMIT 1`);
  await db.execute(sql`UPDATE branch SET name = 'Colombo' WHERE id = ${colombo}`);
  const kandy = await one(sql`INSERT INTO branch (organization_id, name) VALUES (${org}, 'Kandy') RETURNING id`);

  // Staff accounts. The first is the root administrator, the rest are created like the admin app would.
  const accounts: Record<string, string> = {};
  const root = await createFirstAdmin(db as never, { email: ACCOUNTS.root.email, password: PASSWORD });
  accounts.root = root.userId;
  const ac = createAccessControlService(db as never);
  // Every account shares one password, so the root account's hash is reused (this folder has no copy of the auth library).
  const hash = String((await q(sql`SELECT password FROM account WHERE user_id = ${root.userId}`))[0]!.password);
  let lecturerId = "";
  const mk = async (key: string, roleName: string, branchId: string | null) => {
    const a = ACCOUNTS[key as keyof typeof ACCOUNTS];
    const [u] = await db.insert(user).values({ email: a.email, name: a.email, status: "active" }).returning({ id: user.id });
    await db.insert(baAccount).values({ accountId: u!.id, providerId: "credential", userId: u!.id, password: hash });
    if (roleName === "lecturer") lecturerId = await one(sql`INSERT INTO lecturer (user_id, full_name) VALUES (${u!.id}, 'Nimal Perera') RETURNING id`);
    await ac.assignRole({ userId: u!.id, roleName, branchId, actor: root.userId });
    accounts[key] = u!.id;
    return u!.id;
  };
  await mk("counselor", "student_counselor", colombo);
  await mk("cashier", "payment_handler", colombo);
  await mk("other", "payment_handler", kandy); // second tab of the account guard test
  await mk("lecturer", "lecturer", null);

  const lecturer1 = lecturerId;
  const subjMaths = await one(sql`INSERT INTO subject (name) VALUES ('Mathematics') RETURNING id`);
  const subjSci = await one(sql`INSERT INTO subject (name) VALUES ('Science') RETURNING id`);
  const course = async (subject: string, branch: string, name: string) =>
    one(sql`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES (${subject}, ${branch}, ${name}, 'program', 'scheduled', true) RETURNING id`);
  const cMaths = await course(subjMaths, colombo, "Grade 10 Maths");
  const cSci = await course(subjSci, colombo, "Grade 10 Science");
  const cMathsK = await course(subjMaths, kandy, "Grade 11 Maths Kandy");
  const intake = (c: string) => one(sql`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES (${c}, '2026 intake', '2026-01-05', 40) RETURNING id`);
  const iMaths = await intake(cMaths);
  const iSci = await intake(cSci);
  const iMathsK = await intake(cMathsK);
  const fee = await one(sql`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES (${colombo}, ${cMaths}, 'Maths package', true, 'one_time_package') RETURNING id`);

  const names = ["Amaya Silva", "Binuri Fernando", "Chamod Jayasuriya", "Dilshan Wickrama", "Eshani Gunawardena", "Farhan Hameed"];
  const students: string[] = [];
  for (const [i, n] of names.entries()) {
    const branch = i < 5 ? colombo : kandy;
    const s = await one(sql`INSERT INTO student (student_no, full_name, date_of_birth) VALUES (${"E2E-" + String(i + 1).padStart(3, "0")}, ${n}, '2010-05-01') RETURNING id`);
    await db.execute(sql`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES (${s}, ${branch}, true)`);
    await db.execute(sql`INSERT INTO enrollment (course_id, student_id, intake_id, access_starts_on, access_ends_on) VALUES (${i < 5 ? cMaths : cMathsK}, ${s}, ${i < 5 ? iMaths : iMathsK}, '2026-01-05', '2027-12-31')`);
    if (i < 3) await db.execute(sql`INSERT INTO enrollment (course_id, student_id, intake_id, access_starts_on, access_ends_on) VALUES (${cSci}, ${s}, ${iSci}, '2026-01-05', '2027-12-31')`);
    students.push(s);
  }
  const g1 = await one(sql`INSERT INTO guardian (full_name, phone) VALUES ('Kamal Silva', '0771234567') RETURNING id`);
  await db.execute(sql`INSERT INTO student_guardian (student_id, guardian_id, is_primary) VALUES (${students[0]}, ${g1}, true)`);

  // Payments: methods, a bank account, then one of each state through the service.
  const mCash = await one(sql`SELECT id FROM payment_method WHERE type = 'cash'`);
  const mBank = await one(sql`SELECT id FROM payment_method WHERE type = 'bank_transfer'`);
  const bank = await one(sql`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number) VALUES (${colombo}, 'Test Bank', 'E2E Tuition', '000111222') RETURNING id`);
  const pay = createPaymentService(db as never, { signer: hmacSigner(process.env.RECEIPT_SECRET ?? "x".repeat(32)), now: () => NOW });
  const inv = async (student: string, total: string, due: string) => {
    const id = await one(sql`INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES (${student}, ${colombo}, '2026-12-01', ${due}, ${total}, 0, ${total}, 'pending') RETURNING id`);
    const enr = await one(sql`SELECT id FROM enrollment WHERE student_id = ${student} AND course_id = ${cMaths}`);
    await db.execute(sql`INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES (${id}, 'package_fee', ${total}, ${enr}, ${fee}, 'Maths package')`);
    return id;
  };
  const iOpen = await inv(students[0]!, "5000.00", "2026-12-31");
  const iOverdue = await inv(students[1]!, "4000.00", "2026-12-05");
  const iPaid = await inv(students[2]!, "3000.00", "2026-12-20");
  const iForCash = await inv(students[3]!, "2500.00", "2026-12-31");
  const iRetry = await inv(students[4]!, "1000.00", "2026-12-31");
  const slip = await one(sql`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('slips/e2e.jpg', 'image/jpeg', 1000) RETURNING id`);
  const submit = (student: string, amount: string, ref: string) =>
    pay.submitPayment({ studentId: student, branchId: colombo, paymentMethodId: mBank, bankAccountId: bank, slipFileId: slip, amount, paidOn: "2026-12-12", referenceNo: ref, submittedBy: accounts.cashier! } as never);
  const pVerify = await submit(students[0]!, "1500.00", "E2E-VERIFY");
  const pReject = await submit(students[1]!, "1000.00", "E2E-REJECT");
  const pReverse = await submit(students[2]!, "3000.00", "E2E-REVERSE");
  await pay.verifyPayment({ paymentId: String((pReverse as any).id ?? (pReverse as any).payment?.id), verifiedBy: root.userId, invoiceIds: [iPaid] } as never);

  // Attendance: today's session for Maths, not yet marked.
  // The app runs on the real clock, so these dates are today and tomorrow in Colombo, not fixed ones: marking opens on the day of the session.
  const day = (offset: number) => new Date(Date.now() + 5.5 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const att = createAttendanceService(db as never);
  await att.createSession({ courseId: cMaths, sessionDate: day(0), startsAt: "10:00", endsAt: "12:00", topic: "Algebra revision" });
  await att.createSession({ courseId: cSci, sessionDate: day(1), startsAt: "14:00", endsAt: "16:00", topic: "Forces" });

  // Exams. Clock pinned inside the exam window so a seeded attempt is allowed.
  const clock = new Date("2026-12-10T05:00:00Z");
  const ex = createExamService(db as never, { now: () => clock });
  const opts = (right: number) => ["A", "B", "C"].map((b, i) => ({ body: b, isCorrect: i === right }));
  const mq = (body: string, right: number) => ex.createQuestion({ actor: null, lecturerId: lecturer1, body, defaultMarks: 2, explanation: "Because.", options: opts(right) } as never);
  const q1 = await mq("What is 2 + 2?", 1);
  const q2 = await mq("Square root of 81?", 2);
  await mq("Unused bank question", 0);
  const win = { opensAt: new Date("2026-12-10T04:00:00Z"), closesAt: new Date("2026-12-10T09:00:00Z"), maxAttempts: 1 };
  const online = await ex.createExam({ lecturerId: lecturer1, title: "Maths Quiz 1", mode: "online_mcq", courseIds: [cMaths], ...win } as never);
  await ex.setQuestions({ examId: online.id, questions: [{ questionId: q1.id }, { questionId: q2.id }] } as never);
  await ex.publishExam({ examId: online.id } as never);
  const att1 = await ex.startAttempt({ examId: online.id, studentId: students[0]! } as never);
  // A real failure here stops the seed: the attempt must be submitted, not left to expire.
  await ex.submitAttempt({ attemptId: att1.paper.attemptId, studentId: students[0]! });
  await ex.closeExam({ examId: online.id } as never).catch((e: unknown) => console.warn("close online:", (e as Error).message));
  const paper = await ex.createExam({ lecturerId: lecturer1, title: "Science Paper 1", mode: "paper", courseIds: [cSci], examDate: "2026-12-12", maxMarks: 50 } as never);
  await ex.publishExam({ examId: paper.id } as never);
  await ex.createExam({ lecturerId: lecturer1, title: "Draft Paper", mode: "paper", courseIds: [cMaths], examDate: "2026-12-30", maxMarks: 100 } as never);

  // Promotion: three grade 6 students in a class, a grade 7 class with room and a full one (the second candidate makes the move a choice),
  // one grade 6 student with no class, and one grade 7 student in the full class (no grade 8 class exists).
  const grade = (ord: number) => one(sql`SELECT id FROM grade_level WHERE ordinal = ${ord}`);
  const [g6, g7] = [await grade(6), await grade(7)];
  const klass = async (name: string, g: string, capacity: number | null) => {
    const c = await one(sql`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, capacity) VALUES (${subjMaths}, ${colombo}, ${name}, 'class', 'scheduled', false, ${capacity}) RETURNING id`);
    await db.execute(sql`INSERT INTO course_grade_level (course_id, grade_level_id) VALUES (${c}, ${g})`);
    const f = await one(sql`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES (${colombo}, ${c}, 'Monthly', true, 'recurring', 'monthly') RETURNING id`);
    await db.execute(sql`INSERT INTO fee_rate (fee_structure_id, grade_level_id, amount, effective_from) VALUES (${f}, ${g}, 3000, '2020-01-01')`);
    return c;
  };
  const cM6 = await klass("Maths Grade 6", g6, null);
  const cM7 = await klass("Maths Grade 7", g7, 2);
  const cM7E = await klass("Maths Grade 7 Evening", g7, 1);
  for (const [i, st] of students.entries()) {
    if (i === 5) continue; // Farhan has no grade
    await db.execute(sql`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES (${st}, ${i === 4 ? g7 : g6}, '2026-01-01')`);
  }
  for (const i of [0, 1, 2]) await db.execute(sql`INSERT INTO enrollment (course_id, student_id) VALUES (${cM6}, ${students[i]})`);
  await db.execute(sql`INSERT INTO enrollment (course_id, student_id) VALUES (${cM7E}, ${students[4]})`);
  void cM7;

  console.log(JSON.stringify({ ok: true, accounts: Object.keys(accounts), ids: { colombo, kandy, cMaths, cSci, cMathsK, iOpen, iOverdue, iForCash, iRetry, pVerify: (pVerify as any).id, pReject: (pReject as any).id } }));
} finally {
  await client.end();
}
