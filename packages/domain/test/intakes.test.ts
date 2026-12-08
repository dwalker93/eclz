/**
 * Intakes: scope, creating (only on a scheduled program that is draft or active), the capacity floor against active enrolments,
 * status moving freely, open-ended dates, audit rows and the branch permission.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createIntakeService, createSubjectService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const intakes = createIntakeService(db);
const branches = createBranchService(db);
const subjects = createSubjectService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`i${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
await q(`INSERT INTO role (name, description) VALUES ('intake_manager', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'intake_manager' AND p.code = 'courses.manage'`);
const bA = (await branches.create({ actor: root, name: "Intake A" })).id;
const bB = (await branches.create({ actor: root, name: "Intake B" })).id;
const managerA = await newUser();
await acl.assignRole({ userId: managerA, roleName: "intake_manager", branchId: bA, actor: root });
const counselorA = await newUser();
await acl.assignRole({ userId: counselorA, roleName: "student_counselor", branchId: bA, actor: root });
const subj = await subjects.create({ actor: root, name: "Intake subject", code: "is" });
const audits = async (action: string, entityId?: string) =>
  Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1 AND ($2::text IS NULL OR entity_id::text = $2)`, [action, entityId ?? null]))[0]!.c);

const mk = (branchId: string, o: { kind?: string; mode?: string; status?: string } = {}) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
    subj.id, branchId, `P${Math.random().toString(36).slice(2)}`, o.kind ?? "program", o.mode ?? "scheduled", o.status ?? "active", (o.mode ?? "scheduled") === "scheduled",
  ]);
const progA = await mk(bA);
const progB = await mk(bB);
const enrol = async (courseId: string, intakeId: string, status = "active") => {
  const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, 'S', '2010-01-01', 'active')`, [`IN-${Math.random().toString(36).slice(2)}`]);
  await q(`INSERT INTO enrollment (course_id, student_id, intake_id, status) VALUES ($1, $2, $3, $4)`, [courseId, sid, intakeId, status]);
};

describe("creating", () => {
  test("a new intake defaults to open, is tidied, may be open-ended and unlimited, and is audited", async () => {
    const r = await intakes.create({ actor: root, courseId: progA, name: "  Jan   2028 ", startsOn: "2028-01-10" });
    eq([r.name, r.status, r.endsOn, r.capacity, r.enrolledCount], ["Jan 2028", "open", null, null, 0]);
    eq(r.program.id, progA);
    eq(await audits("intake.create", r.id), 1);
    const full = await intakes.create({ actor: root, courseId: progA, name: "Full", startsOn: "2028-02-01", endsOn: "2028-02-01", capacity: 20, status: "running" });
    eq([full.endsOn, full.capacity, full.status], ["2028-02-01", 20, "running"]);
  });

  test("input is checked: name, real dates, order, capacity, status, program", async () => {
    const base = { actor: root, courseId: progA, name: "Ok", startsOn: "2028-03-01" };
    await fails("invalid_input", () => intakes.create({ ...base, name: " " }));
    await fails("invalid_input", () => intakes.create({ ...base, name: "x".repeat(121) }));
    await fails("invalid_input", () => intakes.create({ ...base, startsOn: "2028-02-30" }));
    await fails("invalid_input", () => intakes.create({ ...base, endsOn: "2028-02-28" }));
    await fails("invalid_input", () => intakes.create({ ...base, capacity: 0 }));
    await fails("invalid_input", () => intakes.create({ ...base, capacity: 1.5 }));
    await fails("invalid_input", () => intakes.create({ ...base, capacity: 100_001 }));
    await fails("invalid_input", () => intakes.create({ ...base, status: "paused" }));
    await fails("invalid_input", () => intakes.create({ ...base, courseId: "nope" }));
    await fails("invalid_input", () => intakes.create({ ...base, courseId: "00000000-0000-4000-8000-000000000000" }));
  });

  test("only a scheduled program that is draft or active takes an intake", async () => {
    const base = { actor: root, name: "Ok", startsOn: "2028-03-01" };
    await fails("invalid_input", async () => intakes.create({ ...base, courseId: await mk(bA, { kind: "class" }) }));
    await fails("invalid_input", async () => intakes.create({ ...base, courseId: await mk(bA, { mode: "self_paced" }) }));
    await fails("invalid_input", async () => intakes.create({ ...base, courseId: await mk(bA, { status: "closed" }) }));
    await fails("invalid_input", async () => intakes.create({ ...base, courseId: await mk(bA, { status: "archived" }) }));
    eq((await intakes.create({ ...base, courseId: await mk(bA, { status: "draft" }) })).program.status, "draft");
  });

  test("needs courses.manage in the program's branch", async () => {
    const base = { name: "Perm", startsOn: "2028-03-01" };
    await fails("forbidden", () => intakes.create({ ...base, actor: managerA, courseId: progB }));
    await fails("forbidden", () => intakes.create({ ...base, actor: counselorA, courseId: progA }));
    eq((await intakes.create({ ...base, actor: managerA, courseId: progA })).program.branch.id, bA);
  });
});

describe("reading", () => {
  test("staff see the intakes of their branches, newest start first, with active enrolments counted", async () => {
    const p = await mk(bA);
    const older = await intakes.create({ actor: root, courseId: p, name: "Older", startsOn: "2040-01-01" });
    const newer = await intakes.create({ actor: root, courseId: p, name: "Newer", startsOn: "2040-06-01" });
    await enrol(p, older.id);
    await enrol(p, older.id);
    await enrol(p, older.id, "dropped");
    const mine = (await intakes.list({ actor: counselorA })).filter((i) => i.program.id === p);
    eq(mine.map((i) => i.name), ["Newer", "Older"]);
    eq(mine.map((i) => i.enrolledCount), [0, 2]);
    eq(newer.id === mine[0]!.id, true);
    const otherBranch = await intakes.create({ actor: root, courseId: progB, name: "B only", startsOn: "2040-02-02" });
    eq((await intakes.list({ actor: counselorA })).some((i) => i.id === otherBranch.id), false);
    eq((await intakes.list({ actor: root })).some((i) => i.id === otherBranch.id), true);
    await fails("forbidden", async () => intakes.list({ actor: await newUser() }));
  });
});

describe("updating", () => {
  test("a field left out stays, null clears the last day and the capacity, a no-change update writes no audit row", async () => {
    const i = await intakes.create({ actor: root, courseId: progA, name: "Edit", startsOn: "2041-01-01", endsOn: "2041-03-01", capacity: 10 });
    const r = await intakes.update({ actor: root, intakeId: i.id, name: "Edited" });
    eq([r.name, r.startsOn, r.endsOn, r.capacity], ["Edited", "2041-01-01", "2041-03-01", 10]);
    const cleared = await intakes.update({ actor: root, intakeId: i.id, endsOn: null, capacity: null });
    eq([cleared.endsOn, cleared.capacity], [null, null]);
    const n = await audits("intake.update", i.id);
    await intakes.update({ actor: root, intakeId: i.id, name: "Edited", endsOn: null, capacity: null, status: "open" });
    eq(await audits("intake.update", i.id), n);
    await fails("not_found", () => intakes.update({ actor: root, intakeId: "00000000-0000-4000-8000-000000000000", name: "x" }));
  });

  test("clearing the last day while moving the start past it is allowed", async () => {
    const i = await intakes.create({ actor: root, courseId: progA, name: "Open up", startsOn: "2046-01-01", endsOn: "2046-02-01" });
    const r = await intakes.update({ actor: root, intakeId: i.id, startsOn: "2046-05-01", endsOn: null });
    eq([r.startsOn, r.endsOn], ["2046-05-01", null]);
    await fails("invalid_input", () => intakes.update({ actor: root, intakeId: i.id, endsOn: "2046-04-30" }));
  });

  test("the merged dates must stay ordered", async () => {
    const i = await intakes.create({ actor: root, courseId: progA, name: "Dates", startsOn: "2042-02-01", endsOn: "2042-03-01" });
    await fails("invalid_input", () => intakes.update({ actor: root, intakeId: i.id, startsOn: "2042-03-02" }));
    await fails("invalid_input", () => intakes.update({ actor: root, intakeId: i.id, endsOn: "2042-01-31" }));
    eq((await intakes.update({ actor: root, intakeId: i.id, startsOn: "2042-03-01" })).startsOn, "2042-03-01");
  });

  test("capacity cannot drop below the active enrolments, and may equal them", async () => {
    const p = await mk(bA);
    const i = await intakes.create({ actor: root, courseId: p, name: "Cap", startsOn: "2043-01-01", capacity: 5 });
    await enrol(p, i.id);
    await enrol(p, i.id);
    await enrol(p, i.id, "dropped");
    await fails("invalid_input", () => intakes.update({ actor: root, intakeId: i.id, capacity: 1 }));
    eq((await intakes.update({ actor: root, intakeId: i.id, capacity: 2 })).capacity, 2);
    eq((await intakes.update({ actor: root, intakeId: i.id, capacity: null })).capacity, null);
  });

  test("status moves any to any, even on a closed or archived program", async () => {
    const i = await intakes.create({ actor: root, courseId: progA, name: "Status", startsOn: "2044-01-01" });
    for (const s of ["running", "closed", "open", "closed", "running"]) eq((await intakes.update({ actor: root, intakeId: i.id, status: s })).status, s);
    await fails("invalid_input", () => intakes.update({ actor: root, intakeId: i.id, status: "paused" }));
    await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [progA]);
    eq((await intakes.update({ actor: root, intakeId: i.id, status: "open" })).status, "open");
    await q(`UPDATE course SET status = 'active' WHERE id = $1`, [progA]);
  });

  test("needs courses.manage in the program's branch", async () => {
    const i = await intakes.create({ actor: root, courseId: progB, name: "Perm B", startsOn: "2045-01-01" });
    await fails("forbidden", () => intakes.update({ actor: managerA, intakeId: i.id, name: "No" }));
    await fails("forbidden", () => intakes.update({ actor: counselorA, intakeId: i.id, name: "No" }));
  });
});
