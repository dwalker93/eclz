/** Guardian reads for the admin Guardians screen: scope, filters, paging, the detail read and what it keeps out of the list. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createGuardianAdminService, createGuardianService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const reads = createGuardianAdminService(db);
const writes = createGuardianService(db, { now: () => new Date("2027-03-10T10:00:00Z") });
const acl = createAccessControlService(db);
let n = 0;
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`r${++n}@example.com`]);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
await q(`INSERT INTO role (name, description) VALUES ('guardian_editor', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'guardian_editor' AND p.code = 'guardians.manage'`);
const editor1 = await newUser();
await acl.assignRole({ userId: editor1, roleName: "guardian_editor", branchId: b1, actor: root });
const nobody = await newUser();
const mkStudent = async (b: string, name: string, extra?: string) => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2018-05-01')`, [`R${++n}`, name]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [s, b]);
  if (extra) await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,false)`, [s, extra]);
  return s;
};

const kidA = await mkStudent(b1, "Kid A");
const kidB = await mkStudent(b1, "Kid B");
const kidK = await mkStudent(b2, "Kid K");
const kidBoth = await mkStudent(b1, "Kid Both", b2);
const anula = await writes.link({ studentId: kidA, actor: root, fullName: "Anula Perera", phone: "0771110001", address: "Colombo 5", nic: "905551234V", email: "anula@example.com", relationship: "mother" });
await writes.link({ studentId: kidB, actor: root, fullName: "Anula Perera", phone: "0771110001", relationship: "mother" });
await writes.link({ studentId: kidK, actor: root, fullName: "Anula Perera", phone: "0771110001" }); // one guardian, a child in each branch
const bandara = await writes.link({ studentId: kidA, actor: root, fullName: "Bandara", phone: "0771110002", relationship: "father" });
const kandy = await writes.link({ studentId: kidK, actor: root, fullName: "Kandy Parent", phone: "0771110003" });
await writes.link({ studentId: kidBoth, actor: root, fullName: "Both Parent", phone: "0771110004" });
// A guardian whose child was removed, and one without a login.
const orphan = await id(`INSERT INTO guardian (full_name, phone) VALUES ('Orphan Guardian', '94771110099')`);
await q(`UPDATE "user" SET last_login_at = '2027-03-01T05:00:00Z' WHERE id = (SELECT user_id FROM guardian WHERE id = $1)`, [anula.guardianId]);

const names = (r: { guardians: { fullName: string }[] }) => r.guardians.map((g) => g.fullName);

describe("guardian list", () => {
  test("an all-branches viewer sees everyone, sorted by name, with children and login facts", async () => {
    const r = await reads.list({ actor: root });
    eq(r.total, 5);
    eq(names(r), ["Anula Perera", "Bandara", "Both Parent", "Kandy Parent", "Orphan Guardian"]);
    const a = r.guardians[0]!;
    eq([a.studentCount, a.hiddenStudents, a.hasLogin, a.portalEnabled], [3, 0, true, true]);
    eq(a.students.map((s) => s.fullName), ["Kid A", "Kid B", "Kid K"]);
    eq(a.lastLoginAt?.toISOString(), "2027-03-01T05:00:00.000Z");
    const o = r.guardians.find((g) => g.fullName === "Orphan Guardian")!;
    eq([o.studentCount, o.hasLogin, o.portalEnabled, o.lastLoginAt, o.students], [0, false, false, null, []]);
  });

  test("a branch-scoped viewer sees only guardians with a child in their branch, and only those children", async () => {
    const r = await reads.list({ actor: editor1 });
    eq(names(r), ["Anula Perera", "Bandara", "Both Parent"]);
    eq(r.total, 3);
    const a = r.guardians[0]!;
    eq([a.studentCount, a.hiddenStudents, a.students.map((s) => s.fullName)], [2, 1, ["Kid A", "Kid B"]]);
    // A child in two branches is visible through the one the viewer manages.
    eq(r.guardians.find((g) => g.fullName === "Both Parent")!.studentCount, 1);
    eq(names(await reads.list({ actor: editor1, search: "Kandy" })), []);
  });

  test("staff without guardians.manage anywhere are refused", async () => {
    await fails("forbidden", () => reads.list({ actor: nobody }));
    await fails("forbidden", () => reads.detail({ actor: nobody, id: anula.guardianId }));
  });

  test("search by name or phone, with % and _ taken literally", async () => {
    eq(names(await reads.list({ actor: root, search: "bandara" })), ["Bandara"]);
    eq(names(await reads.list({ actor: root, search: "0002" })), ["Bandara"]);
    eq(names(await reads.list({ actor: root, search: "  Perera " })), ["Anula Perera"]);
    eq(names(await reads.list({ actor: root, search: "%" })), []);
    eq(names(await reads.list({ actor: root, search: "A_ula" })), []);
    await q(`INSERT INTO guardian (full_name, phone) VALUES ('100% Sure', '94771110088')`);
    eq(names(await reads.list({ actor: root, search: "100%" })), ["100% Sure"]);
    await q(`DELETE FROM guardian WHERE full_name = '100% Sure'`);
  });

  test("a phone typed the way it is shown, or with the country code, finds the stored number", async () => {
    eq(names(await reads.list({ actor: root, search: "077 111 0001" })), ["Anula Perera"]);
    eq(names(await reads.list({ actor: root, search: "077-111-0002" })), ["Bandara"]);
    eq(names(await reads.list({ actor: root, search: "+94 77 111 0003" })), ["Kandy Parent"]);
    // The orphan was stored with the country code, and is found by the local spelling of the whole number.
    eq(names(await reads.list({ actor: root, search: "0771110099" })), ["Orphan Guardian"]);
    // A name with a stray digit or two is not a phone search, and a partial number still works as before.
    eq(names(await reads.list({ actor: root, search: "Anula 5" })), []);
    eq(names(await reads.list({ actor: root, search: "1110004" })), ["Both Parent"]);
    // A partial number typed with a space or a dash, and a stored number that was written with separators, are found by their digits.
    eq(names(await reads.list({ actor: root, search: "111 0004" })), ["Both Parent"]);
    await q(`INSERT INTO guardian (full_name, phone) VALUES ('Spaced Parent', '077 111-00 77')`);
    eq(names(await reads.list({ actor: root, search: "1110077" })), ["Spaced Parent"]);
    eq(names(await reads.list({ actor: root, search: "077 111 0077" })), ["Spaced Parent"]);
    await q(`DELETE FROM guardian WHERE full_name = 'Spaced Parent'`);
    // Two digits are too few to read as a number: "0 0" is not "00", which would match every phone.
    eq(names(await reads.list({ actor: root, search: "0 0" })), []);
    // A different number with the same ending of a shorter search does not match.
    eq(names(await reads.list({ actor: root, search: "077 111 0005" })), []);
  });

  test("a branch id in capitals or braces is the same branch, for the scope check and for the filter", async () => {
    eq(names(await reads.list({ actor: editor1, branchId: b1.toUpperCase() })), ["Anula Perera", "Bandara", "Both Parent"]);
    eq(names(await reads.list({ actor: root, branchId: `{${b2.toUpperCase()}}` })), ["Anula Perera", "Both Parent", "Kandy Parent"]);
    eq(await reads.list({ actor: editor1, branchId: b2.toUpperCase() }), { guardians: [], total: 0 });
  });

  test("filters: branch, linked, login; a branch outside the viewer's scope returns nothing", async () => {
    eq(names(await reads.list({ actor: root, branchId: b2 })), ["Anula Perera", "Both Parent", "Kandy Parent"]);
    eq(names(await reads.list({ actor: root, link: "unlinked" })), ["Orphan Guardian"]);
    eq((await reads.list({ actor: root, link: "linked" })).total, 4);
    eq(names(await reads.list({ actor: root, login: "without" })), ["Orphan Guardian"]);
    eq((await reads.list({ actor: root, login: "with" })).total, 4);
    eq(names(await reads.list({ actor: editor1, branchId: b1 })), ["Anula Perera", "Bandara", "Both Parent"]);
    eq(await reads.list({ actor: editor1, branchId: b2 }), { guardians: [], total: 0 });
    // The unlinked filter never reaches a branch-scoped viewer: a guardian with no child is outside every branch.
    eq(names(await reads.list({ actor: editor1, link: "unlinked" })), []);
  });

  test("paging, the default page of 20 and the cap of 100", async () => {
    for (let i = 0; i < 110; i++) await q(`INSERT INTO guardian (full_name, phone) VALUES ($1, $2)`, [`Bulk ${String(i).padStart(3, "0")}`, `9477000${String(i).padStart(4, "0")}`]);
    const first = await reads.list({ actor: root });
    eq([first.guardians.length, first.total], [20, 115]);
    eq((await reads.list({ actor: root, limit: 500 })).guardians.length, 100);
    eq((await reads.list({ actor: root, limit: 0 })).guardians.length, 1);
    const p2 = await reads.list({ actor: root, limit: 5, offset: 5 });
    const p1 = await reads.list({ actor: root, limit: 5, offset: 0 });
    eq(p2.guardians.some((g) => p1.guardians.some((h) => h.id === g.id)), false);
    eq((await reads.list({ actor: root, offset: -3, limit: 2 })).guardians.map((g) => g.id), p1.guardians.slice(0, 2).map((g) => g.id));
    await q(`DELETE FROM guardian WHERE full_name LIKE 'Bulk %'`);
  });

  test("the list never carries NIC or email", async () => {
    const r = await reads.list({ actor: root, search: "Anula" });
    eq(Object.keys(r.guardians[0]!).sort(), ["fullName", "hasLogin", "hiddenStudents", "id", "lastLoginAt", "phone", "portalEnabled", "studentCount", "students"]);
  });
});

describe("guardian detail", () => {
  test("one guardian in full, with only the children the viewer may see", async () => {
    const d = await reads.detail({ actor: editor1, id: anula.guardianId });
    eq([d.guardian.fullName, d.guardian.phone, d.guardian.address, d.guardian.nic, d.guardian.email], ["Anula Perera", "94771110001", "Colombo 5", "905551234V", "anula@example.com"]);
    eq([d.login.hasLogin, d.login.status, d.login.sharedWithStaff, d.login.lastLoginAt?.toISOString()], [true, "active", false, "2027-03-01T05:00:00.000Z"]);
    eq(d.login.username, "parent-94771110001");
    eq(d.students.map((s) => [s.fullName, s.relationship, s.isPrimary, s.branches]), [["Kid A", "mother", true, ["Colombo"]], ["Kid B", "mother", true, ["Colombo"]]]);
    eq(d.hiddenStudents, 1);
    const all = await reads.detail({ actor: root, id: anula.guardianId });
    eq([all.students.length, all.hiddenStudents], [3, 0]);
    // A child in both branches shows both to an all-branches viewer and only the viewer's own to a branch manager.
    const both = (await reads.list({ actor: root, search: "Both" })).guardians[0]!;
    eq((await reads.detail({ actor: root, id: both.id })).students[0]!.branches, ["Colombo", "Kandy"]);
    eq((await reads.detail({ actor: editor1, id: both.id })).students[0]!.branches, ["Colombo"]);
  });

  test("a guardian with no login, and a login shared with staff", async () => {
    const o = await reads.detail({ actor: root, id: orphan });
    eq([o.login.hasLogin, o.login.username, o.login.status, o.students, o.hiddenStudents], [false, null, null, [], 0]);
    const g = await q(`SELECT user_id FROM guardian WHERE id = $1`, [bandara.guardianId]);
    await acl.assignRole({ userId: String(g[0]!.user_id), roleName: "root_admin", actor: root });
    eq((await reads.detail({ actor: root, id: bandara.guardianId })).login.sharedWithStaff, true);
  });

  test("a login that is also a lecturer counts as shared", async () => {
    eq((await reads.detail({ actor: root, id: kandy.guardianId })).login.sharedWithStaff, false);
    const g = await q(`SELECT user_id FROM guardian WHERE id = $1`, [kandy.guardianId]);
    await q(`INSERT INTO lecturer (user_id, full_name) VALUES ($1, 'Kandy Lecturer')`, [String(g[0]!.user_id)]);
    eq((await reads.detail({ actor: root, id: kandy.guardianId })).login.sharedWithStaff, true);
  });

  test("refusals: unknown guardian, and a guardian outside the viewer's branches", async () => {
    await fails("not_found", () => reads.detail({ actor: root, id: "00000000-0000-4000-8000-000000000000" }));
    await fails("not_found", () => reads.detail({ actor: editor1, id: "00000000-0000-4000-8000-000000000000" }));
    await fails("forbidden", () => reads.detail({ actor: editor1, id: kandy.guardianId }));
    await fails("forbidden", () => reads.detail({ actor: editor1, id: orphan }));
  });
});
