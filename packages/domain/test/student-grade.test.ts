/** Changing a student's grade (B3, B4) and the richer student read (branch names, grade history). */
import { afterAll, describe, test } from "bun:test";
import { createStudentService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC'`);
let clock = new Date("2027-03-10T10:00:00Z");
const students = createStudentService(db, { now: () => clock });
const actor = await id(`INSERT INTO "user" (email, status) VALUES ('grade-actor@example.com', 'active')`);
const [g1, g2, g3] = ((await q(`SELECT id, name FROM grade_level ORDER BY ordinal LIMIT 3`)) as { id: string; name: string }[]);
const register = (gradeLevelId?: string) => students.register({ actor, fullName: "Grade Kid", dateOfBirth: "2000-01-01", gradeLevelId });
const levels = (studentId: string) => q(`SELECT grade_level_id, from_date, to_date, reason FROM student_level WHERE student_id = $1 ORDER BY from_date, id`, [studentId]) as Promise<{ grade_level_id: string; from_date: string; to_date: string | null; reason: string }[]>;
const audits = async (studentId: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = 'student.grade_change' AND entity_id = $1`, [studentId]))[0]!.c);
const day = (iso: string) => new Date(`${iso}T10:00:00Z`);

describe("setGrade", () => {
  test("a student with no grade gets their first, as an admission from today", async () => {
    const s = (await register()).student.id;
    const r = await students.setGrade({ studentId: s, actor, gradeLevelId: g1!.id });
    eq([r.gradeLevelId, r.fromDate], [g1!.id, "2027-03-10"]);
    eq(await levels(s), [{ grade_level_id: g1!.id, from_date: "2027-03-10", to_date: null, reason: "admission" }]);
    eq(await audits(s), 1);
  });

  test("a change ends the current grade today and starts the new one today", async () => {
    clock = day("2027-03-10");
    const s = (await register(g1!.id)).student.id;
    clock = day("2027-03-20");
    await students.setGrade({ studentId: s, actor, gradeLevelId: g2!.id });
    eq(await levels(s), [
      { grade_level_id: g1!.id, from_date: "2027-03-10", to_date: "2027-03-20", reason: "admission" },
      { grade_level_id: g2!.id, from_date: "2027-03-20", to_date: null, reason: "correction" },
    ]);
    eq(await audits(s), 1);
    const detail = await students.get({ studentId: s, scope: "all" });
    eq(detail.levels.map((l) => [l.gradeName, l.fromDate, l.toDate]), [[g1!.name, "2027-03-10", "2027-03-20"], [g2!.name, "2027-03-20", null]]);
    clock = day("2027-03-25");
    await students.setGrade({ studentId: s, actor, gradeLevelId: g3!.id });
    eq((await levels(s)).map((l) => l.grade_level_id), [g1!.id, g2!.id, g3!.id]);
    eq((await levels(s)).filter((l) => l.to_date === null).length, 1);
  });

  test("the grade the student is already in is refused", async () => {
    clock = day("2027-04-01");
    const s = (await register(g1!.id)).student.id;
    clock = day("2027-04-05");
    await fails("invalid_input", () => students.setGrade({ studentId: s, actor, gradeLevelId: g1!.id }));
    eq(await audits(s), 0);
  });

  test("a grade that started today is corrected in place, with no history row of a single day", async () => {
    clock = day("2027-05-01");
    const s = (await register(g1!.id)).student.id;
    await students.setGrade({ studentId: s, actor, gradeLevelId: g2!.id });
    eq(await levels(s), [{ grade_level_id: g2!.id, from_date: "2027-05-01", to_date: null, reason: "admission" }]);
    eq(await audits(s), 1);
  });

  test("a grade a promotion made today is not corrected here", async () => {
    clock = day("2027-06-01");
    const s = (await register(g1!.id)).student.id;
    clock = day("2027-06-10");
    const run = await id(`INSERT INTO promotion_run (performed_by, status, effective_date) VALUES ($1, 'draft', '2027-06-10')`, [actor]);
    await q(`UPDATE student_level SET to_date = '2027-06-10' WHERE student_id = $1`, [s]);
    await q(`INSERT INTO student_level (student_id, grade_level_id, from_date, reason, promotion_run_id) VALUES ($1, $2, '2027-06-10', 'promotion', $3)`, [s, g2!.id, run]);
    await fails("invalid_input", () => students.setGrade({ studentId: s, actor, gradeLevelId: g3!.id }));
  });

  test("a grade change scheduled for a later day blocks another", async () => {
    clock = day("2027-07-01");
    const s = (await register(g1!.id)).student.id;
    clock = day("2027-07-05");
    await q(`UPDATE student_level SET to_date = '2027-07-20' WHERE student_id = $1 AND to_date IS NULL`, [s]);
    await q(`INSERT INTO student_level (student_id, grade_level_id, from_date, reason) VALUES ($1, $2, '2027-07-20', 'correction')`, [s, g2!.id]);
    await fails("invalid_input", () => students.setGrade({ studentId: s, actor, gradeLevelId: g3!.id }));
  });

  test("unknown student or grade", async () => {
    const s = (await register()).student.id;
    await fails("not_found", () => students.setGrade({ studentId: "00000000-0000-4000-8000-000000000000", actor, gradeLevelId: g1!.id }));
    await fails("not_found", () => students.setGrade({ studentId: s, actor, gradeLevelId: "00000000-0000-4000-8000-000000000000" }));
  });

  test("existing enrolments are left alone", async () => {
    clock = day("2027-08-01");
    const s = (await register(g1!.id)).student.id;
    const subj = await id(`INSERT INTO subject (name) VALUES ('Grade subject')`);
    const b = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
    const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, status, attendance_enabled) VALUES ($1, $2, 'Grade course', 'class', 'scheduled', 'active', true)`, [subj, b]);
    const e = await id(`INSERT INTO enrollment (course_id, student_id) VALUES ($1, $2)`, [c, s]);
    clock = day("2027-08-10");
    await students.setGrade({ studentId: s, actor, gradeLevelId: g2!.id });
    eq((await q(`SELECT status FROM enrollment WHERE id = $1`, [e]))[0]!.status, "active");
  });
});

describe("get: branches and levels", () => {
  test("branch names with the primary flag, and an empty history for a student with no grade", async () => {
    const b = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
    const name = String((await q(`SELECT name FROM branch WHERE id = $1`, [b]))[0]!.name);
    const s = (await students.register({ actor, fullName: "Branch Kid", dateOfBirth: "2000-01-01", branchId: b })).student.id;
    const d = await students.get({ studentId: s, scope: "all" });
    eq(d.branches.map((x) => [x.branchId, x.name, x.isPrimary]), [[b, name, true]]);
    eq(d.levels, []);
  });
});
