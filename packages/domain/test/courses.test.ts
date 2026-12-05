/**
 * Courses (reading and managing): scope, what a row shows, which edits are allowed, the capacity and archive rules.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createCourseService, createLecturerService, createSubjectService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const courses = createCourseService(db);
const branches = createBranchService(db);
const subjects = createSubjectService(db);
const lecturers = createLecturerService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const bA = (await branches.create({ actor: root, name: "Crs A" })).id;
const bB = (await branches.create({ actor: root, name: "Crs B" })).id;
const subj = await subjects.create({ actor: root, name: "Course subject", code: "cs" });
// No built-in role except root_admin holds courses.manage, so a branch manager is a custom role.
await q(`INSERT INTO role (name, description) VALUES ('course_manager', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'course_manager' AND p.code = 'courses.manage'`);
const managerA = await newUser();
await acl.assignRole({ userId: managerA, roleName: "course_manager", branchId: bA, actor: root });
const counselorA = await newUser();
await acl.assignRole({ userId: counselorA, roleName: "student_counselor", branchId: bA, actor: root });
const audit = async (action: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [action]))[0]!.c);

const mk = (branchId: string, name: string, extra = "", status = "active") =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, status${extra ? ", capacity" : ""}) VALUES ($1, $2, $3, 'class', $4${extra ? ", " + extra : ""})`, [subj.id, branchId, name, status]);
const enrol = async (courseId: string, status = "active") => {
  const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`, [`CR-${Math.random().toString(36).slice(2)}`]);
  await q(`INSERT INTO enrollment (course_id, student_id, status) VALUES ($1, $2, $3)`, [courseId, sid, status]);
};

const cA = await mk(bA, "Alpha class");
const cB = await mk(bB, "Beta class");

describe("reading", () => {
  test("branch staff see only their branches' courses; all-branches staff see all; a user with no staff role is refused", async () => {
    eq((await courses.list({ actor: counselorA })).map((c) => c.name), ["Alpha class"]);
    const all = (await courses.list({ actor: root })).map((c) => c.name);
    eq(all.includes("Alpha class") && all.includes("Beta class"), true);
    await fails("forbidden", async () => courses.list({ actor: await newUser() }));
    eq((await courses.get({ actor: counselorA, courseId: cA })).id, cA);
    await fails("not_found", () => courses.get({ actor: counselorA, courseId: cB })); // another branch looks like no course
    await fails("not_found", () => courses.get({ actor: root, courseId: "00000000-0000-4000-8000-000000000000" }));
  });

  test("a lecturer role grants no branch: counselor at A who is also a lecturer at B sees A only", async () => {
    await q(`UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`);
    const mixed = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Mixed Teacher', true)`, [mixed]);
    await acl.assignRole({ userId: mixed, roleName: "student_counselor", branchId: bA, actor: root });
    await acl.assignRole({ userId: mixed, roleName: "lecturer", branchId: bB, actor: root });
    const seen = (await courses.list({ actor: mixed })).map((c) => c.name);
    eq(seen.includes("Alpha class") && !seen.includes("Beta class"), true);
  });

  test("a row carries subject, branch, grades in order, lecturers primary first, and active enrolments only", async () => {
    const grades = await q(`SELECT id FROM grade_level ORDER BY ordinal LIMIT 2`);
    const c = await mk(bA, "Detailed class");
    await q(`INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2), ($1, $3)`, [c, grades[1]!.id, grades[0]!.id]);
    const l1 = await lecturers.create({ actor: root, fullName: "Amy Second", branchIds: [bA] });
    const l2 = await lecturers.create({ actor: root, fullName: "Zed Primary", branchIds: [bA] });
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, false, 40), ($1, $3, true, 60)`, [c, l1.id, l2.id]);
    await enrol(c);
    await enrol(c, "dropped");
    const row = await courses.get({ actor: root, courseId: c });
    eq([row.subject.name, row.subject.code, row.branch.name], ["Course subject", "CS", "Crs A"]);
    eq(row.grades.map((g) => g.ordinal), [1, 2]);
    eq(row.lecturers.map((l) => [l.fullName, l.isPrimary]), [["Zed Primary", true], ["Amy Second", false]]);
    eq(row.activeEnrollments, 1);
  });
});

describe("updating", () => {
  test("needs courses.manage in the course's branch", async () => {
    await fails("forbidden", () => courses.update({ actor: counselorA, courseId: cA, name: "No" }));
    await fails("forbidden", () => courses.update({ actor: managerA, courseId: cB, name: "Other branch" }));
    eq((await courses.update({ actor: managerA, courseId: cA, name: "Alpha class" })).id, cA);
  });

  test("name, capacity, delivery mode and batch label change on their own; nothing changed writes no audit", async () => {
    const c = await mk(bA, "Editable class");
    const before = await audit("course.update");
    await courses.update({ actor: root, courseId: c, name: "Editable class", capacity: null, deliveryMode: "physical" });
    eq(await audit("course.update"), before);
    const r = await courses.update({ actor: root, courseId: c, name: "  Edited   class ", capacity: 30, deliveryMode: "hybrid", batchLabel: " 2027 A/L " });
    eq([r.name, r.capacity, r.deliveryMode, r.batchLabel], ["Edited class", 30, "hybrid", "2027 A/L"]);
    eq(await audit("course.update"), before + 1);
    const cleared = await courses.update({ actor: root, courseId: c, capacity: null, batchLabel: "  " });
    eq([cleared.capacity, cleared.batchLabel, cleared.name], [null, null, "Edited class"]);
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, name: "  " }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, name: "x".repeat(121) }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, capacity: 0 }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, capacity: 2.5 }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, deliveryMode: "teleport" }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, batchLabel: "b".repeat(51) }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "paused" }));
    await fails("not_found", () => courses.update({ actor: root, courseId: "00000000-0000-4000-8000-000000000000", name: "Ghost" }));
  });

  test("a partial change (the name only) leaves every omitted field as it was", async () => {
    const c = await mk(bA, "Partial class", "9");
    await courses.update({ actor: root, courseId: c, deliveryMode: "hybrid", batchLabel: "Batch 7", status: "active" });
    const r = await courses.update({ actor: root, courseId: c, name: "Partial renamed" });
    eq([r.name, r.capacity, r.deliveryMode, r.batchLabel, r.status], ["Partial renamed", 9, "hybrid", "Batch 7", "active"]);
  });

  test("capacity cannot drop below the active enrolments (ended ones do not count)", async () => {
    const c = await mk(bA, "Capped class", "5");
    await enrol(c);
    await enrol(c);
    await enrol(c, "dropped");
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, capacity: 1 }));
    // a refused change leaves the capacity as it was, and records nothing
    eq((await q(`SELECT capacity FROM course WHERE id = $1`, [c]))[0]!.capacity, 5);
    eq((await courses.update({ actor: root, courseId: c, capacity: 2 })).capacity, 2);
    eq((await courses.update({ actor: root, courseId: c, capacity: null })).capacity, null);
  });

  test("status moves along draft, active, closed and archived; archived is final and needs no active enrolments", async () => {
    const c = await mk(bA, "Lifecycle class", "", "draft");
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "closed" })); // draft cannot skip to closed
    eq((await courses.update({ actor: root, courseId: c, status: "active" })).status, "active");
    eq((await courses.update({ actor: root, courseId: c, status: "active" })).status, "active"); // same status is fine
    eq((await courses.update({ actor: root, courseId: c, status: "closed" })).status, "closed");
    eq((await courses.update({ actor: root, courseId: c, status: "active" })).status, "active"); // reopen
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "draft" }));
    await enrol(c);
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "archived" }));
    await q(`UPDATE enrollment SET status = 'completed' WHERE course_id = $1`, [c]);
    eq((await courses.update({ actor: root, courseId: c, status: "archived" })).status, "archived");
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "active" }));
    await fails("invalid_input", () => courses.update({ actor: root, courseId: c, status: "closed" }));
    // an archived course can still be renamed
    eq((await courses.update({ actor: root, courseId: c, name: "Lifecycle (old)" })).name, "Lifecycle (old)");
  });
});
