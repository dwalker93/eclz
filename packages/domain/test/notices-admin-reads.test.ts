/** Reads of the admin Notices screen: branch scope, filters, search, states, paging, names and the form's choices. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createNoticeAdminService, createNoticeService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
const at = new Date("2026-11-16T10:00:00Z");
const notices = createNoticeService(db, { now: () => at });
const reads = createNoticeAdminService(db, { now: () => at });
const acl = createAccessControlService(db);
let n = 0;
const newUser = (name = "") => id(`INSERT INTO "user" (email, name, status) VALUES ($1, $2, 'active')`, [`n${++n}@example.com`, name]);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const root = await newUser("Root Person");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
await q(`INSERT INTO role (name, description) VALUES ('notice_writer', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'notice_writer' AND p.code = 'notices.manage'`);
const writer1 = await newUser("Wimal Writer");
await acl.assignRole({ userId: writer1, roleName: "notice_writer", branchId: b1, actor: root });
const nobody = await newUser();
const writerRole = String((await q(`SELECT id FROM role WHERE name = 'notice_writer'`))[0]!.id);

const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const mkCourse = (b: string, name: string, status = "active") =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, status) VALUES ($1,$2,$3,'class','scheduled',false,$4)`, [subj, b, name, status]);
const c1 = await mkCourse(b1, "Algebra Six");
const c2 = await mkCourse(b2, "Geometry Seven");
await mkCourse(b1, "Old Class", "archived");
const grade = (await q(`SELECT id, name FROM grade_level ORDER BY ordinal LIMIT 1`))[0]!;
const mkStudent = async (b: string, name: string, no: string) => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [no, name]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) VALUES ($1,$2,true,'2026-01-01')`, [s, b]);
  return s;
};
const amal = await mkStudent(b1, "Amal Perera", "ST-100");
await mkStudent(b2, "Amali Silva", "ST-200");

const create = (o: Partial<Parameters<typeof notices.create>[0]> & { title: string }) => notices.create({ actor: root, branchId: null, body: "Body", ...o });
const d = (iso: string) => new Date(iso);
const global = await create({ title: "Everyone live", body: "Fees are due 100% on Friday", publishAt: d("2026-11-10T00:00:00Z") });
const colombo = await create({ actor: writer1, title: "Colombo class", branchId: b1, publishAt: d("2026-11-11T00:00:00Z"), targets: [{ type: "course", id: c1 }, { type: "student", id: amal }] });
const kandy = await create({ title: "Kandy grade", branchId: b2, publishAt: d("2026-11-12T00:00:00Z"), targets: [{ type: "grade", id: String(grade.id) }] });
// Expiry is exclusive: a notice expiring this very instant is expired.
const gone = await create({ title: "Staff old", publishAt: d("2026-11-01T00:00:00Z"), expiresAt: at, targets: [{ type: "role", id: writerRole }] });
const later = await create({ title: "Later", publishAt: d("2026-12-01T00:00:00Z") });
// Publishing is inclusive.
const nowOne = await create({ title: "Just now", branchId: b1, publishAt: at });

const ids = async (f: Partial<Parameters<typeof reads.list>[0]> = {}) => (await reads.list({ actor: root, ...f })).notices.map((x) => x.id);

describe("list", () => {
  test("newest publish time first, with states, names and counts", async () => {
    const r = await reads.list({ actor: root });
    eq(r.notices.map((x) => [x.id, x.state]), [[later.id, "scheduled"], [nowOne.id, "published"], [kandy.id, "published"], [colombo.id, "published"], [global.id, "published"], [gone.id, "expired"]]);
    eq(r.total, 6);
    eq(r.counts, { published: 4, scheduled: 1, expired: 1 });
    const row = r.notices.find((x) => x.id === colombo.id)!;
    eq([row.authorName, row.branchName], ["Wimal Writer", "Colombo"]);
    eq(row.targets, [{ type: "course", id: c1, label: "Algebra Six" }, { type: "student", id: amal, label: "Amal Perera · ST-100" }]);
    eq(r.notices.find((x) => x.id === global.id)!.targets, [{ type: "all", id: null, label: "Everyone" }]);
    eq(r.notices.find((x) => x.id === gone.id)!.targets[0]!.label, "notice_writer");
    eq(r.notices.find((x) => x.id === kandy.id)!.targets[0]!.label, grade.name);
  });

  test("a branch manager sees their branches only, in rows and counts; others are refused", async () => {
    const r = await reads.list({ actor: writer1 });
    eq(r.notices.map((x) => x.id), [nowOne.id, colombo.id]);
    eq([r.total, r.counts], [2, { published: 2, scheduled: 0, expired: 0 }]);
    eq((await reads.list({ actor: writer1, branch: b2 })).total, 0);
    eq((await reads.list({ actor: writer1, branch: "global" })).total, 0);
    await fails("forbidden", () => reads.list({ actor: nobody }));
  });

  test("filters by state, branch and audience; counts ignore the filters", async () => {
    eq(await ids({ state: "scheduled" }), [later.id]);
    eq(await ids({ state: "expired" }), [gone.id]);
    eq(await ids({ state: "published" }), [nowOne.id, kandy.id, colombo.id, global.id]);
    eq(await ids({ branch: b1.toUpperCase() }), [nowOne.id, colombo.id]);
    eq(await ids({ branch: "global" }), [later.id, global.id, gone.id]);
    eq(await ids({ audience: "student" }), [colombo.id]);
    eq(await ids({ audience: "all" }), [later.id, nowOne.id, global.id]);
    eq((await reads.list({ actor: root, state: "scheduled" })).counts, { published: 4, scheduled: 1, expired: 1 });
  });

  test("search reads title, body, author, branch and audience names, and takes % literally", async () => {
    eq(await ids({ search: "kandy gr" }), [kandy.id]);
    eq(await ids({ search: "due 100%" }), [global.id]);
    eq(await ids({ search: "%" }), [global.id]);
    eq(await ids({ search: "wimal" }), [colombo.id]);
    eq(await ids({ search: "colombo" }), [nowOne.id, colombo.id]);
    eq(await ids({ search: "algebra" }), [colombo.id]);
    eq(await ids({ search: "st-100" }), [colombo.id]);
    eq(await ids({ search: "notice_writer" }), [gone.id]);
    eq(await ids({ search: String(grade.name) }), [kandy.id]);
    eq(await ids({ search: "nothing like this" }), []);
  });

  test("pages do not repeat or skip, also between notices of one instant", async () => {
    const same = d("2026-10-01T00:00:00Z");
    for (let i = 0; i < 8; i++) await create({ title: `Tie ${i}`, publishAt: same });
    const all = await ids({ search: "Tie ", limit: 100 });
    eq(all, [...all].sort().reverse());
    eq([...(await ids({ search: "Tie ", limit: 3 })), ...(await ids({ search: "Tie ", limit: 3, offset: 3 })), ...(await ids({ search: "Tie ", limit: 3, offset: 6 }))], all);
    eq((await reads.list({ actor: root, search: "Tie ", limit: 3 })).total, 8);
  });
});

describe("targets", () => {
  test("a target whose class is gone is named as removed", async () => {
    const doomed = await mkCourse(b1, "Doomed");
    const made = await create({ title: "Orphaned", branchId: b1, publishAt: d("2026-09-01T00:00:00Z"), targets: [{ type: "course", id: doomed }] });
    await q(`DELETE FROM course WHERE id = $1`, [doomed]);
    const [row] = (await reads.list({ actor: root, search: "Orphaned" })).notices;
    eq([row!.id, row!.targets], [made.id, [{ type: "course", id: doomed, label: "Removed record" }]]);
  });
});

describe("choices", () => {
  test("limited to the manager's branches; archived classes are left out", async () => {
    const r = await reads.choices({ actor: writer1 });
    eq([r.timezone, r.allBranches], ["Asia/Colombo", false]);
    eq(r.branches.map((b) => b.id), [b1]);
    eq(r.courses.map((c) => c.id), [c1]);
    const all = await reads.choices({ actor: root });
    eq(all.allBranches, true);
    eq(all.branches.map((b) => b.name), ["Colombo", "Kandy"]);
    eq(all.courses.map((c) => c.id), [c1, c2]);
    eq(all.roles.some((x) => x.id === writerRole), true);
    eq(all.grades[0], { id: String(grade.id), name: String(grade.name) });
    await fails("forbidden", () => reads.choices({ actor: nobody }));
  });

  test("students are searched within the notice's branch", async () => {
    const names = async (actor: string, branchId: string | null, search: string) => (await reads.students({ actor, branchId, search })).map((s) => s.studentNo);
    eq(await names(root, null, "amal"), ["ST-100", "ST-200"]);
    eq(await names(root, b2, "amal"), ["ST-200"]);
    eq(await names(writer1, b1, "st-"), ["ST-100"]);
    eq(await names(root, null, "a"), []);
    eq(await names(root, null, "__"), []);
    await fails("forbidden", () => reads.students({ actor: writer1, branchId: b2, search: "amal" }));
    await fails("forbidden", () => reads.students({ actor: writer1, branchId: null, search: "amal" }));
    await fails("forbidden", () => reads.students({ actor: nobody, branchId: b1, search: "amal" }));
  });
});
