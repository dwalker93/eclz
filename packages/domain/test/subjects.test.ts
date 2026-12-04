/**
 * Subjects: who may see and change them, name and code rules, the counts the directory shows.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createSubjectService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const subjects = createSubjectService(db);
const branches = createBranchService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id);
const counselor = await newUser();
await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
const audit = async (action: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [action]))[0]!.c);

describe("reading", () => {
  test("any staff member lists subjects by name; a user with no staff role is refused", async () => {
    await subjects.create({ actor: root, name: "Zoology" });
    await subjects.create({ actor: root, name: "Algebra" });
    const names = (await subjects.list({ actor: counselor })).map((s) => s.name);
    eq(names, [...names].sort((a, b) => a.localeCompare(b)));
    eq(names.includes("Algebra") && names.includes("Zoology"), true);
    await fails("forbidden", async () => subjects.list({ actor: await newUser() }));
  });

  test("counts: courses that are not archived, split by kind", async () => {
    const b = (await branches.create({ actor: root, name: "Subject branch" })).id;
    const s = (await subjects.create({ actor: root, name: "Counted" })).id;
    for (const [n, kind, status] of [["a", "class", "active"], ["b", "class", "draft"], ["c", "program", "active"], ["d", "class", "archived"]] as const) {
      await id(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, $4, $5)`, [s, b, n, kind, status]);
    }
    const row = (await subjects.list({ actor: root })).find((x) => x.id === s)!;
    eq([row.courseCount, row.classCount, row.programCount], [3, 2, 1]);
    const other = (await subjects.list({ actor: root })).find((x) => x.name === "Algebra")!;
    eq([other.courseCount, other.classCount, other.programCount], [0, 0, 0]);
  });
});

describe("creating", () => {
  test("needs courses.manage as an all-branches role", async () => {
    await fails("forbidden", () => subjects.create({ actor: counselor, name: "Sneaky" }));
  });

  test("name is tidied and unique ignoring case; code is upper-cased, optional and unique ignoring case", async () => {
    const s = await subjects.create({ actor: root, name: "  Applied   Maths ", code: " am-1 " });
    eq([s.name, s.code], ["Applied Maths", "AM-1"]);
    eq((await subjects.create({ actor: root, name: "No code", code: "  " })).code, null);
    eq((await subjects.create({ actor: root, name: "Also no code" })).code, null); // two subjects without a code are fine
    await fails("invalid_input", () => subjects.create({ actor: root, name: "applied maths" }));
    await fails("invalid_input", () => subjects.create({ actor: root, name: "Other", code: "am-1" }));
    await fails("invalid_input", () => subjects.create({ actor: root, name: "   " }));
    await fails("invalid_input", () => subjects.create({ actor: root, name: "x".repeat(101) }));
    await fails("invalid_input", () => subjects.create({ actor: root, name: "Bad code", code: "has space" }));
    await fails("invalid_input", () => subjects.create({ actor: root, name: "Long code", code: "C".repeat(21) }));
    eq(await audit("subject.create") >= 3, true);
  });

  test("a legacy lower-case code still clashes with the same code in any case", async () => {
    // Rows written before codes were normalised may be lower-case; the database's own unique index would not see them as equal.
    await q(`INSERT INTO subject (name, code) VALUES ('Legacy', 'leg-1')`);
    await fails("invalid_input", () => subjects.create({ actor: root, name: "Newer", code: "LEG-1" }));
    const s = await subjects.create({ actor: root, name: "Another legacy check" });
    await fails("invalid_input", () => subjects.update({ actor: root, subjectId: s.id, code: "Leg-1" }));
  });
});

describe("updating", () => {
  test("name and code change on their own; null clears the code; a no-op writes no audit; clashes and unknown ids fail", async () => {
    const s = await subjects.create({ actor: root, name: "Editable", code: "ED" });
    const before = await audit("subject.update");
    await subjects.update({ actor: root, subjectId: s.id, name: "editable", code: "ed" }); // same up to case of the code; name differs only in case, so it changes
    const afterRename = await audit("subject.update");
    eq(afterRename, before + 1);
    await subjects.update({ actor: root, subjectId: s.id, name: "editable", code: "ED" });
    eq(await audit("subject.update"), afterRename); // nothing changed
    const renamed = await subjects.update({ actor: root, subjectId: s.id, name: "Edited" });
    eq([renamed.name, renamed.code], ["Edited", "ED"]);
    eq((await subjects.update({ actor: root, subjectId: s.id, code: null })).code, null);
    const t = await subjects.create({ actor: root, name: "Taken", code: "TK" });
    await fails("invalid_input", () => subjects.update({ actor: root, subjectId: s.id, name: "TAKEN" }));
    await fails("invalid_input", () => subjects.update({ actor: root, subjectId: s.id, code: "tk" }));
    // a subject may keep its own name and code
    eq((await subjects.update({ actor: root, subjectId: t.id, name: "Taken", code: "tk" })).code, "TK");
    await fails("not_found", () => subjects.update({ actor: root, subjectId: "00000000-0000-4000-8000-000000000000", name: "Ghost" }));
    await fails("forbidden", () => subjects.update({ actor: counselor, subjectId: s.id, name: "No" }));
  });
});
