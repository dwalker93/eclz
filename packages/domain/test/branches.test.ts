/**
 * Branches: who may see and change them, the rules for names and the default, the counts the directory shows.
 */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createBranchService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const acl = createAccessControlService(db);
const branches = createBranchService(db);
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`]);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id);
const audit = async (action: string) => Number((await q(`SELECT count(*)::int AS c FROM audit_log WHERE action = $1`, [action]))[0]!.c);

describe("reading", () => {
  test("an all-branches member sees every branch by name; a branch member only their own; a user with no staff role nothing", async () => {
    const second = (await branches.create({ actor: root, name: "Kandy" })).id;
    const third = (await branches.create({ actor: root, name: "Galle" })).id;
    eq((await branches.list({ actor: root })).map((b) => b.name), ["Galle", "Kandy", (await branches.list({ actor: root })).find((b) => b.id === home)!.name].sort((a, b) => a.localeCompare(b)));

    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: second, actor: root });
    eq((await branches.list({ actor: counselor })).map((b) => b.id), [second]);
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: third, actor: root });
    eq((await branches.list({ actor: counselor })).map((b) => b.id).sort(), [second, third].sort());

    await fails("forbidden", async () => branches.list({ actor: await newUser() }));
  });

  test("a lecturer-only account is not staff here", async () => {
    await q(`UPDATE organization SET enabled_modules = '{"lecturer_portal": true}'::jsonb`);
    const lec = await newUser();
    await q(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Only Lecturer', true)`, [lec]);
    await acl.assignRole({ userId: lec, roleName: "lecturer", actor: root });
    await fails("forbidden", () => branches.list({ actor: lec }));
    // The lecturer role carries no branch, which elsewhere would read as "all branches": for a lecturer who is also branch staff it must not widen what they see.
    const only = (await branches.create({ actor: root, name: "Lecturer's branch" })).id;
    await acl.assignRole({ userId: lec, roleName: "student_counselor", branchId: only, actor: root });
    eq((await branches.list({ actor: lec })).map((b) => b.id), [only]);
  });

  test("counts: active students, courses that are not archived, active bank accounts", async () => {
    const b = (await branches.create({ actor: root, name: "Counted" })).id;
    const mkStudent = async (no: string, status: string) => {
      const sid = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1, $1, '2005-01-01', $2)`, [no, status]);
      await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1, $2, true)`, [sid, b]);
    };
    await mkStudent("BR-A", "active");
    await mkStudent("BR-B", "active");
    await mkStudent("BR-C", "suspended");
    const subject = await id(`INSERT INTO subject (name) VALUES ('Counting')`);
    for (const [n, status] of [["c1", "active"], ["c2", "draft"], ["c3", "archived"]] as const) {
      await q(`INSERT INTO course (subject_id, branch_id, name, kind, status) VALUES ($1, $2, $3, 'class', $4)`, [subject, b, n, status]);
    }
    await q(`INSERT INTO bank_account (branch_id, bank_name, account_name, account_number, is_active) VALUES ($1,'B','N','1',true), ($1,'B','N','2',false)`, [b]);
    const row = (await branches.list({ actor: root })).find((x) => x.id === b)!;
    eq([row.studentCount, row.courseCount, row.bankAccountCount], [2, 2, 1]);
  });
});

describe("creating", () => {
  test("needs branches.manage in all branches", async () => {
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root });
    await fails("forbidden", () => branches.create({ actor: counselor, name: "Nope" }));
    await fails("forbidden", async () => branches.create({ actor: await newUser(), name: "Nope" }));
    eq((await q(`SELECT count(*)::int AS c FROM branch WHERE name = 'Nope'`))[0]!.c, 0);
  });

  test("name is trimmed and tidied, required, bounded, and unique ignoring case", async () => {
    const made = await branches.create({ actor: root, name: "  Negombo   North ", address: " 78 Main St ", phone: "+94 31 223 1900" });
    eq([made.name, made.address, made.phone, made.isDefault, made.isActive], ["Negombo North", "78 Main St", "+94 31 223 1900", false, true]);
    await fails("invalid_input", () => branches.create({ actor: root, name: "   " }));
    await fails("invalid_input", () => branches.create({ actor: root, name: "x".repeat(101) }));
    await fails("invalid_input", () => branches.create({ actor: root, name: "negombo north" }));
    await fails("invalid_input", () => branches.create({ actor: root, name: "Odd phone", phone: "call me" }));
    await fails("invalid_input", () => branches.create({ actor: root, name: "Long address", address: "a".repeat(301) }));
    eq((await q(`SELECT count(*)::int AS c FROM branch WHERE name IN ('Odd phone', 'Long address')`))[0]!.c, 0);
    const blank = await branches.create({ actor: root, name: "No contact", address: "  ", phone: "" });
    eq([blank.address, blank.phone], [null, null]);
  });

  test("a new default replaces the old one; the audit trail says which", async () => {
    const before = (await branches.list({ actor: root })).find((b) => b.isDefault)!;
    const made = await branches.create({ actor: root, name: "New head office", isDefault: true });
    eq(made.isDefault, true);
    const now = await branches.list({ actor: root });
    eq(now.filter((b) => b.isDefault).map((b) => b.id), [made.id]);
    const log = (await q(`SELECT after_data FROM audit_log WHERE action = 'branch.create' AND entity_id = $1`, [made.id]))[0]!.after_data as { previousDefault: string };
    eq(log.previousDefault, before.id);
    await branches.setDefault({ actor: root, branchId: before.id });
  });
});

describe("editing", () => {
  test("changes only what is given; null clears; audits before and after; no change writes no audit", async () => {
    const b = await branches.create({ actor: root, name: "Edit me", address: "1 Road", phone: "011 111 1111" });
    const a0 = await audit("branch.update");
    const same = await branches.update({ actor: root, branchId: b.id, name: "Edit me", address: "1 Road" });
    eq(same.name, "Edit me");
    eq(await audit("branch.update"), a0, "nothing changed, nothing audited");
    const edited = await branches.update({ actor: root, branchId: b.id, name: "Edited", phone: null });
    eq([edited.name, edited.address, edited.phone], ["Edited", "1 Road", null]);
    eq(await audit("branch.update"), a0 + 1);
    const log = (await q(`SELECT before_data, after_data FROM audit_log WHERE action = 'branch.update' AND entity_id = $1`, [b.id]))[0]!;
    eq([(log.before_data as { name: string }).name, (log.after_data as { name: string }).name], ["Edit me", "Edited"]);
  });

  test("a name another branch has is refused (any case), the branch's own name is fine, unknown branch and non-managers are refused", async () => {
    const a = await branches.create({ actor: root, name: "Alpha" });
    await branches.create({ actor: root, name: "Beta" });
    await fails("invalid_input", () => branches.update({ actor: root, branchId: a.id, name: "BETA" }));
    eq((await branches.update({ actor: root, branchId: a.id, name: "ALPHA" })).name, "ALPHA");
    await fails("not_found", () => branches.update({ actor: root, branchId: "00000000-0000-4000-8000-000000000000", name: "x" }));
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: a.id, actor: root });
    await fails("forbidden", () => branches.update({ actor: counselor, branchId: a.id, name: "Mine" }));
    eq((await q(`SELECT name FROM branch WHERE id = $1`, [a.id]))[0]!.name, "ALPHA");
  });
});

describe("the default", () => {
  test("setDefault moves it, is a no-op when already default, refuses an unknown or inactive branch, needs the permission", async () => {
    const b = await branches.create({ actor: root, name: "Next default" });
    const old = (await branches.list({ actor: root })).find((x) => x.isDefault)!;
    const a0 = await audit("branch.set_default");
    const moved = await branches.setDefault({ actor: root, branchId: b.id });
    eq(moved.isDefault, true);
    eq((await branches.list({ actor: root })).filter((x) => x.isDefault).map((x) => x.id), [b.id]);
    eq(await audit("branch.set_default"), a0 + 1);
    await branches.setDefault({ actor: root, branchId: b.id });
    eq(await audit("branch.set_default"), a0 + 1, "again: nothing to do");

    const dormant = await branches.create({ actor: root, name: "Dormant" });
    await q(`UPDATE branch SET is_active = false WHERE id = $1`, [dormant.id]);
    await fails("invalid_input", () => branches.setDefault({ actor: root, branchId: dormant.id }));
    await fails("not_found", () => branches.setDefault({ actor: root, branchId: "00000000-0000-4000-8000-000000000000" }));
    const counselor = await newUser();
    await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: b.id, actor: root });
    await fails("forbidden", () => branches.setDefault({ actor: counselor, branchId: old.id }));
    eq((await branches.list({ actor: root })).filter((x) => x.isDefault).map((x) => x.id), [b.id]);
  });
});
