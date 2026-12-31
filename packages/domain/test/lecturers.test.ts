/**
 * Lecturers: who may see and change them, what each viewer sees of the branches and counts, the branch-removal rule.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService, createLecturerService, createSubjectService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const lecturers = createLecturerService(db);
const branches = createBranchService(db);
const subjects = createSubjectService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const bA = (await branches.create({ actor: root, name: "Lect A" })).id;
const bB = (await branches.create({ actor: root, name: "Lect B" })).id;
const bC = (await branches.create({ actor: root, name: "Lect C" })).id;
const staffA = await newUser();
await acl.assignRole({ userId: staffA, roleName: "student_counselor", branchId: bA, actor: root });
const staffB = await newUser();
await acl.assignRole({ userId: staffB, roleName: "student_counselor", branchId: bB, actor: root });
const subject = (await subjects.create({ actor: root, name: "Lecture subject" })).id;
const audit = async (action: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [action]))[0]!.c);
const namesOf = (l: { fullName: string }[]) => l.map((x) => x.fullName);

const both = await lecturers.create({ actor: root, fullName: "Both Branches", branchIds: [bA, bB] });
const onlyA = await lecturers.create({ actor: root, fullName: "Only A", qualification: "B.Sc.", branchIds: [bA] });
const onlyC = await lecturers.create({ actor: root, fullName: "Only C", branchIds: [bC] });

describe("reading", () => {
  test("branch staff see the lecturers of their branches, with only their own branches and course counts; all-branches staff see everything", async () => {
    const course = async (branchId: string, status: string, who: string) => {
      const cid = await id(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, 'class', $4)`, [subject, branchId, `c-${Math.random()}`, status]);
      await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1, $2)`, [cid, who]);
    };
    await course(bA, "active", both.id);
    await course(bB, "active", both.id);
    await course(bB, "archived", both.id);

    const a = await lecturers.list({ actor: staffA });
    eq(namesOf(a), ["Both Branches", "Only A"]);
    const seenBoth = a.find((l) => l.id === both.id)!;
    eq([seenBoth.branches.map((b) => b.name), seenBoth.courseCount], [["Lect A"], 1]);
    const b = await lecturers.list({ actor: staffB });
    eq(namesOf(b), ["Both Branches"]);
    eq([b[0]!.branches.map((x) => x.name), b[0]!.courseCount], [["Lect B"], 1]); // archived course not counted

    const all = await lecturers.list({ actor: root });
    eq(["Both Branches", "Only A", "Only C"].every((n) => namesOf(all).includes(n)), true);
    const full = all.find((l) => l.id === both.id)!;
    eq([full.branches.map((x) => x.name), full.courseCount], [["Lect A", "Lect B"], 2]);
  });

  test("a user with no staff role is refused; the built-in lecturer role sees nothing; account fields are read only", async () => {
    await fails("forbidden", async () => lecturers.list({ actor: await newUser() }));
    await q(`UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`);
    const lec = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Linked Lecturer', true)`, [lec]);
    await acl.assignRole({ userId: lec, roleName: "lecturer", branchId: bA, actor: root });
    eq(await lecturers.list({ actor: lec }).catch((e) => (e as { code?: string }).code), "forbidden");
    eq((await lecturers.list({ actor: root })).find((l) => l.fullName === "Linked Lecturer")!.hasAccount, true);
    const one = (await lecturers.list({ actor: root })).find((l) => l.id === onlyA.id)!;
    eq([one.portalEnabled, one.hasAccount, one.qualification, one.bio], [false, false, "B.Sc.", null]);
  });
});

describe("reading with mixed roles", () => {
  test("a lecturer role grants no branch: counselor at B who is also a lecturer at A sees B only", async () => {
    await q(`UPDATE organization SET enabled_modules = COALESCE(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'::jsonb`);
    const mixed = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Mixed Person', true)`, [mixed]);
    await acl.assignRole({ userId: mixed, roleName: "student_counselor", branchId: bB, actor: root });
    await acl.assignRole({ userId: mixed, roleName: "lecturer", branchId: bA, actor: root });
    eq(namesOf(await lecturers.list({ actor: mixed })), ["Both Branches"]);
  });
});

describe("canManage", () => {
  test("true only for lecturers.manage as an all-branches role; false for branch staff, for a branch-scoped holder, and for a user with no role", async () => {
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: bA, actor: root });
    const scoped = await newUser();
    await q(`INSERT INTO role (name, description) VALUES ('lect_scoped_mgr', 'custom')`);
    await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'lect_scoped_mgr' AND p.code = 'lecturers.manage'`);
    await acl.assignRole({ userId: scoped, roleName: "lect_scoped_mgr", branchId: bA, actor: root });
    eq(await lecturers.canManage({ actor: root }), true);
    eq(await lecturers.canManage({ actor: counselor }), false);
    eq(await lecturers.canManage({ actor: scoped }), false);
    eq(await lecturers.canManage({ actor: await newUser() }), false);
  });
});

describe("creating", () => {
  test("needs lecturers.manage as an all-branches role", async () => {
    await fails("forbidden", () => lecturers.create({ actor: staffA, fullName: "Sneaky", branchIds: [bA] }));
  });

  test("name tidied; qualification and bio optional; at least one existing branch; limits", async () => {
    const l = await lecturers.create({ actor: root, fullName: "  New   Person ", qualification: "  ", bio: " Teaches. ", branchIds: [bA, bA] });
    eq([l.fullName, l.qualification, l.bio, l.branches.length], ["New Person", null, "Teaches.", 1]);
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "  ", branchIds: [bA] }));
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "x".repeat(101), branchIds: [bA] }));
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "No branch", branchIds: [] }));
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "Ghost branch", branchIds: ["00000000-0000-4000-8000-000000000000"] }));
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "Long bio", bio: "b".repeat(2001), branchIds: [bA] }));
    await fails("invalid_input", () => lecturers.create({ actor: root, fullName: "Long q", qualification: "q".repeat(201), branchIds: [bA] }));
    eq((await audit("lecturer.create")) >= 4, true);
    // two lecturers may share a name (people do)
    await lecturers.create({ actor: root, fullName: "New Person", branchIds: [bA] });
  });
});

describe("updating", () => {
  test("fields change on their own; blank clears; a no-op writes no audit; unknown ids fail; others cannot", async () => {
    const l = await lecturers.create({ actor: root, fullName: "Editable", qualification: "Q", bio: "B", branchIds: [bA] });
    const before = await audit("lecturer.update");
    await lecturers.update({ actor: root, lecturerId: l.id, fullName: "Editable", qualification: "Q", branchIds: [bA] });
    eq(await audit("lecturer.update"), before);
    const r = await lecturers.update({ actor: root, lecturerId: l.id, fullName: "Edited", qualification: "" });
    eq([r.fullName, r.qualification, r.bio], ["Edited", null, "B"]);
    eq(await audit("lecturer.update"), before + 1);
    await fails("invalid_input", () => lecturers.update({ actor: root, lecturerId: l.id, branchIds: [] }));
    await fails("invalid_input", () => lecturers.update({ actor: root, lecturerId: l.id, fullName: " " }));
    await fails("not_found", () => lecturers.update({ actor: root, lecturerId: "00000000-0000-4000-8000-000000000000", fullName: "Ghost" }));
    await fails("forbidden", () => lecturers.update({ actor: staffA, lecturerId: l.id, fullName: "No" }));
  });

  test("branches are replaced; a branch with a course that is not archived cannot be removed; adding is free", async () => {
    const l = await lecturers.create({ actor: root, fullName: "Mover", branchIds: [bA, bB] });
    const live = await id(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, 'live', 'class', 'active')`, [subject, bB]);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1, $2)`, [live, l.id]);
    await fails("invalid_input", () => lecturers.update({ actor: root, lecturerId: l.id, branchIds: [bA] }));
    eq((await lecturers.list({ actor: root })).find((x) => x.id === l.id)!.branches.length, 2); // nothing changed
    const grown = await lecturers.update({ actor: root, lecturerId: l.id, branchIds: [bA, bB, bC] });
    eq(grown.branches.length, 3);
    // removing a branch where the only course is archived is fine
    await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [live]);
    const shrunk = await lecturers.update({ actor: root, lecturerId: l.id, branchIds: [bA, bC] });
    eq(shrunk.branches.map((b) => b.name), ["Lect A", "Lect C"]);
    // a course of another lecturer in the removed branch does not block
    const other = await id(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, 'other', 'class', 'active')`, [subject, bC]);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1, $2)`, [other, both.id]);
    await lecturers.update({ actor: root, lecturerId: l.id, branchIds: [bA] });
    eq(await audit("lecturer.update") >= 3, true);
  });
});

describe("giving a lecturer a login", () => {
  const userOf = async (lecturerId: string) => (await q(`SELECT u.email, u.username, u.name FROM lecturer l JOIN "user" u ON u.id = l.user_id WHERE l.id = $1`, [lecturerId]))[0];
  const fresh = async (name: string) => (await lecturers.create({ actor: root, fullName: name, branchIds: [bA] })).id;

  test("an email or a username makes a new account without a password, once, and it is audited", async () => {
    const lecturerId = await fresh("Needs Login");
    eq(await lecturers.loginOf({ actor: root, lecturerId }), null);
    await lecturers.grantLogin({ actor: root, lecturerId, email: " New.Teacher@Example.com ", username: "newteacher" });
    eq(await lecturers.loginOf({ actor: root, lecturerId }), { email: "new.teacher@example.com", username: "newteacher", hasPassword: false });
    eq((await userOf(lecturerId))!.name, "Needs Login");
    eq(await audit("lecturer.grant_login"), 1);
    await fails("invalid_input", () => lecturers.grantLogin({ actor: root, lecturerId, username: "second" }));
  });

  test("an existing account is never attached, and bad input is refused", async () => {
    const lecturerId = await fresh("Wants Another");
    const taken = await newUser();
    const [u] = await q(`SELECT email FROM "user" WHERE id = $1`, [taken]);
    for (const input of [{ email: String(u!.email) }, {}, { email: "not-an-email" }, { username: "ab" }, { username: "a@b" }, { username: "parent-0771234567" }]) {
      await fails("invalid_input", () => lecturers.grantLogin({ actor: root, lecturerId, ...input }));
    }
    eq(await userOf(lecturerId), undefined);
  });

  test("needs lecturers.manage for all branches, to do or to look", async () => {
    const lecturerId = await fresh("Not Yours");
    await fails("forbidden", () => lecturers.grantLogin({ actor: staffA, lecturerId, username: "sneaky" }));
    await fails("forbidden", () => lecturers.loginOf({ actor: staffA, lecturerId }));
  });
});
