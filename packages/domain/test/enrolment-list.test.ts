/** Reading enrolments (one student or one course): the filters, the branch scope, ordering and the fields. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createEnrollmentService, createSubjectService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

let clock = new Date("2027-03-10T06:00:00Z");
await q(`UPDATE organization SET timezone = 'UTC'`);
const acl = createAccessControlService(db);
const enrol = createEnrollmentService(db, { now: () => clock });
const branches = createBranchService(db);
const subjects = createSubjectService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`l${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const bA = (await branches.create({ actor: root, name: "List A" })).id;
const bB = (await branches.create({ actor: root, name: "List B" })).id;
const counselorA = await newUser();
await acl.assignRole({ userId: counselorA, roleName: "student_counselor", branchId: bA, actor: root });
const subj = await subjects.create({ actor: root, name: "List subject", code: "ls" });
const grade = String((await q(`SELECT id FROM grade_level ORDER BY ordinal LIMIT 1`))[0]!.id);
let n = 0;
const mkStudent = async () => {
  const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1, $2, '2014-05-01')`, [`L${++n}`, `Student ${String.fromCharCode(64 + n)}`]);
  await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, '2027-01-01')`, [sid, grade]);
  return sid;
};
const mkCourse = (branchId: string, kind = "class") =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, $4, 'scheduled', 'active', true)`, [subj.id, branchId, `Course ${++n}`, kind]);
const mkFee = async (courseId: string, branchId: string) => {
  const f = await id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1, $2, 'Monthly', true, 'recurring', 'monthly')`, [branchId, courseId]);
  await q(`INSERT INTO fee_rate (fee_structure_id, amount, effective_from) VALUES ($1, '1500', '2020-01-01')`, [f]);
  return f;
};

const cA = await mkCourse(bA);
const feeA = await mkFee(cA, bA);
const cB = await mkCourse(bB);
const sx = await mkStudent();
const sy = await mkStudent();
const first = (await enrol.enrollStudent({ studentId: sx, courseId: cA })).enrollment;
clock = new Date("2027-03-12T06:00:00Z");
const second = (await enrol.enrollStudent({ studentId: sx, courseId: cB })).enrollment;
clock = new Date("2027-03-14T06:00:00Z");
const other = (await enrol.enrollStudent({ studentId: sy, courseId: cA })).enrollment;

describe("filters", () => {
  test("a student or a course is required, and ids must be real", async () => {
    await fails("invalid_input", () => enrol.list({ actor: root }));
    await fails("invalid_input", () => enrol.list({ actor: root, studentId: "nope" }));
    await fails("invalid_input", () => enrol.list({ actor: root, courseId: "nope" }));
  });
  test("by student and by course", async () => {
    eq((await enrol.list({ actor: root, studentId: sx })).map((e) => e.id).sort(), [first.id, second.id].sort());
    eq((await enrol.list({ actor: root, courseId: cA })).map((e) => e.id).sort(), [first.id, other.id].sort());
    eq((await enrol.list({ actor: root, studentId: sx, courseId: cA })).map((e) => e.id), [first.id]);
    eq(await enrol.list({ actor: root, studentId: await mkStudent() }), []);
  });
});

describe("scope", () => {
  test("a counsellor sees only the courses of their branches", async () => {
    eq((await enrol.list({ actor: counselorA, studentId: sx })).map((e) => e.id), [first.id]);
    eq(await enrol.list({ actor: counselorA, courseId: cB }), []);
    eq((await enrol.list({ actor: root, courseId: cB })).map((e) => e.id), [second.id]);
  });
  test("a lecturer role grants nothing, and a non-staff user is refused", async () => {
    await q(`UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`);
    const mixed = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Mixed', true)`, [mixed]);
    await acl.assignRole({ userId: mixed, roleName: "student_counselor", branchId: bA, actor: root });
    await acl.assignRole({ userId: mixed, roleName: "lecturer", branchId: bB, actor: root });
    eq((await enrol.list({ actor: mixed, studentId: sx })).map((e) => e.id), [first.id]);
    await fails("forbidden", async () => enrol.list({ actor: await newUser(), studentId: sx }));
  });
});

describe("rows", () => {
  test("fields, and active enrolments first then the latest", async () => {
    const rows = await enrol.list({ actor: root, studentId: sx });
    eq(rows.map((e) => e.id), [second.id, first.id]);
    const r = rows.find((e) => e.id === first.id)!;
    const name = String((await q(`SELECT full_name FROM student WHERE id = $1`, [sx]))[0]!.full_name);
    eq([r.student.fullName, r.course.id, r.course.branch.id, r.course.kind, r.intake, r.feeStructure?.id, r.feeStructure?.billingType, r.status, r.accessStatus], [name, cA, bA, "class", null, feeA, "recurring", "active", "active"]);
    eq([r.enrolledOn, r.accessStartsOn, r.accessEndsOn, r.billingGrade, r.endReason], ["2027-03-10", "2027-03-10", null, null, null]);
    eq(rows.find((e) => e.id === second.id)!.feeStructure, null);
  });
  test("a dropped enrolment keeps its row, after the active ones", async () => {
    await enrol.dropEnrollment({ enrollmentId: second.id, reason: "left" });
    const rows = await enrol.list({ actor: root, studentId: sx });
    eq(rows.map((e) => e.id), [first.id, second.id]);
    const d = rows[1]!;
    eq([d.status, d.endReason], ["dropped", "dropped"]);
  });
  test("a program's intake and a pinned billing grade are shown", async () => {
    const prog = await mkCourse(bA, "program");
    const it = await id(`INSERT INTO intake (course_id, name, starts_on, status) VALUES ($1, 'March batch', '2027-04-01', 'open')`, [prog]);
    const s = await mkStudent();
    const e = (await enrol.enrollStudent({ studentId: s, courseId: prog, intakeId: it })).enrollment;
    await q(`UPDATE enrollment SET billing_grade_level_id = $1 WHERE id = $2`, [grade, e.id]);
    const r = (await enrol.list({ actor: root, studentId: s }))[0]!;
    eq([r.intake?.name, r.billingGrade?.id, r.course.kind], ["March batch", grade, "program"]);
  });
});
