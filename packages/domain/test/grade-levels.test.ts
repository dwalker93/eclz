/**
 * Grade levels: who may see and change them, the ordinal rules, the counts the directory shows.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createGradeLevelService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const grades = createGradeLevelService(db);
const branches = createBranchService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const audit = async (action: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [action]))[0]!.c);

describe("reading", () => {
  test("staff see every grade in ordinal order; a user with no staff role is refused", async () => {
    const list = await grades.list({ actor: root });
    eq(list.length, 13);
    eq(list.map((g) => g.ordinal), Array.from({ length: 13 }, (_, i) => i + 1));
    eq(list[0]!.name, "Grade 1");
    const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id);
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
    eq((await grades.list({ actor: counselor })).length, 13);
    await fails("forbidden", async () => grades.list({ actor: await newUser() }));
  });

  test("counts: active students in their current grade, courses that are not archived", async () => {
    const all = await grades.list({ actor: root });
    const [g1, g2] = [all[0]!, all[1]!];
    const b = (await branches.create({ actor: root, name: "Grade branch" })).id;
    const mk = async (no: string, status: string, grade: string, closed: boolean) => {
      const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, $1, '2010-01-01', $2)`, [no, status]);
      if (closed) await q(`INSERT INTO student_level (student_id, grade_level_id, from_date, to_date) VALUES ($1, $2, '2020-01-01', '2021-01-01')`, [sid, g1.id]);
      await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1, $2, $3)`, [sid, grade, closed ? "2021-01-01" : "2020-01-01"]);
    };
    await mk("GL-A", "active", g1.id, false);
    await mk("GL-B", "suspended", g1.id, false);
    await mk("GL-C", "active", g2.id, true); // was in grade 1, now grade 2: counts for grade 2 only
    const subject = await id(`INSERT INTO subject (name) VALUES ('Grading')`);
    for (const [n, status] of [["c1", "active"], ["c2", "archived"]] as const) {
      const cid = await id(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, 'class', $4)`, [subject, b, n, status]);
      await q(`INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1, $2)`, [cid, g1.id]);
    }
    const list = await grades.list({ actor: root });
    const one = list.find((g) => g.id === g1.id)!;
    const two = list.find((g) => g.id === g2.id)!;
    eq([one.studentCount, one.courseCount], [1, 1]);
    eq([two.studentCount, two.courseCount], [1, 0]);
  });
});

describe("creating", () => {
  test("needs courses.manage as an all-branches role", async () => {
    const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id);
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
    await fails("forbidden", () => grades.create({ actor: counselor, name: "Grade 14", stage: "advanced_level" }));
  });

  test("a new grade goes after the last; name is tidied and unique ignoring case; stage is checked", async () => {
    const g = await grades.create({ actor: root, name: "  Grade   14 ", stage: "advanced_level" });
    eq([g.name, g.ordinal, g.stage], ["Grade 14", 14, "advanced_level"]);
    await fails("invalid_input", () => grades.create({ actor: root, name: "grade 14", stage: "primary" }));
    await fails("invalid_input", () => grades.create({ actor: root, name: "   ", stage: "primary" }));
    await fails("invalid_input", () => grades.create({ actor: root, name: "x".repeat(51), stage: "primary" }));
    await fails("invalid_input", () => grades.create({ actor: root, name: "Odd", stage: "college" }));
    eq(await audit("grade_level.create"), 1);
    eq((await grades.list({ actor: root })).length, 14);
  });

  test("two grades added together get different ordinals", async () => {
    const [a, b] = await Promise.all([grades.create({ actor: root, name: "Pre A", stage: "primary" }), grades.create({ actor: root, name: "Pre B", stage: "primary" })]);
    eq(new Set([a.ordinal, b.ordinal]).size, 2);
  });
});

describe("updating", () => {
  test("rename and stage change keep the ordinal; a no-op writes no audit; unknown or taken names fail", async () => {
    const g = await grades.create({ actor: root, name: "Edit me", stage: "junior" });
    const before = await audit("grade_level.update");
    const same = await grades.update({ actor: root, gradeLevelId: g.id, name: "Edit me", stage: "junior" });
    eq(await audit("grade_level.update"), before);
    const changed = await grades.update({ actor: root, gradeLevelId: g.id, name: "Edited", stage: "ordinary_level" });
    eq([changed.name, changed.stage, changed.ordinal], ["Edited", "ordinary_level", same.ordinal]);
    eq(await audit("grade_level.update"), before + 1);
    // Only the stage: the name stays.
    eq((await grades.update({ actor: root, gradeLevelId: g.id, stage: "junior" })).name, "Edited");
    await fails("invalid_input", () => grades.update({ actor: root, gradeLevelId: g.id, name: "GRADE 1" }));
    await fails("invalid_input", () => grades.update({ actor: root, gradeLevelId: g.id, stage: "nope" }));
    await fails("not_found", () => grades.update({ actor: root, gradeLevelId: "00000000-0000-4000-8000-000000000000", name: "Ghost" }));
    await fails("forbidden", async () => grades.update({ actor: await newUser(), gradeLevelId: g.id, name: "No" }));
  });
});
