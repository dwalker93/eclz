/** The admin Content Library: branch scope, filters, paging, what each person may change, the store switch and the audit trail. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createContentAdminService, createContentService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const store = (on: boolean) => q(`UPDATE organization SET enabled_modules = $1::jsonb`, [JSON.stringify({ content_store: on })]);
await store(true);
const now = () => new Date("2027-03-10T10:00:00Z");
const content = createContentService(db, { now });
const reads = createContentAdminService(db);
const acl = createAccessControlService(db);

let n = 0;
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`c${++n}@example.com`]);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
await q(`INSERT INTO role (name, description) VALUES ('librarian', 'custom')`);
await q(`INSERT INTO role_permission (role_id, permission_id) SELECT r.id, p.id FROM role r, permission p WHERE r.name = 'librarian' AND p.code = 'content.manage'`);
const colombo = await newUser();
await acl.assignRole({ userId: colombo, roleName: "librarian", branchId: b1, actor: root });
const nobody = await newUser();

const silva = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const perera = await id(`INSERT INTO lecturer (full_name) VALUES ('Ms Perera')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Science')`);
const course = (b: string, name: string) => id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, b, name]);
const c1 = await course(b1, "Grade 10 Physics");
const c2 = await course(b2, "Grade 11 Physics");
const notes = await id(`INSERT INTO file (storage_key, mime_type, size_bytes) VALUES ('secret/key.pdf', 'application/pdf', 5000)`);

const make = (over: Partial<Parameters<typeof content.createItem>[0]> & { title: string }) =>
  content.createItem({ actor: root, lecturerId: silva, kind: "recording", externalUrl: "https://youtu.be/abc", ...over });

const courseOnly = await make({ title: "Waves", description: "About waves" });
const free = await make({ title: "Light 100%", accessType: "free_registered", branchIds: [b1] });
const both = await make({ title: "Optics", accessType: "free_registered", branchIds: [b1, b2] });
const paid = await make({ title: "Exam pack", accessType: "paid", price: 500, branchIds: [b1], lecturerId: perera });
const kandy = await make({ title: "Kandy sheet", kind: "file", externalUrl: undefined, fileId: notes, accessType: "free_registered", branchIds: [b2] });
for (const [i, item] of [courseOnly, free, both, paid, kandy].entries()) await q(`UPDATE content_item SET created_at = $2 WHERE id = $1`, [item.id, `2027-01-0${i + 1}T00:00:00Z`]);

const section = await content.createSection({ actor: root, courseId: c1, title: "Term one" });
await content.attachToCourse({ actor: root, courseId: c1, contentId: both.id, sectionId: section.id });
await content.attachToCourse({ actor: root, courseId: c2, contentId: both.id });

const titles = async (over: Partial<Parameters<typeof reads.list>[1]> = {}, actor = root) => (await reads.list(actor, { limit: 20, offset: 0, ...over })).items.map((i) => i.title);
const audits = async (entityId: string) =>
  (await q(`SELECT action, actor_user_id, before_data AS before, after_data AS after FROM audit_log WHERE entity_id = $1 ORDER BY created_at, id`, [entityId])) as { action: string; actor_user_id: string; before: unknown; after: unknown }[];

describe("list", () => {
  test("newest first, with names, branches and course counts", async () => {
    eq(await titles(), ["Kandy sheet", "Exam pack", "Optics", "Light 100%", "Waves"]);
    const { items, total } = await reads.list(root, { limit: 20, offset: 0 });
    const row = items.find((i) => i.id === both.id)!;
    eq([total, row.lecturerName, row.courseCount, row.status, row.price], [5, "Mr Silva", 2, "draft", null]);
    eq(row.branches, [{ id: b1, name: "Colombo" }, { id: b2, name: "Kandy" }]);
  });

  test("search and every filter", async () => {
    eq(await titles({ search: "  opti " }), ["Optics"]);
    eq(await titles({ search: "perera" }), ["Exam pack"]);
    eq(await titles({ search: "100%" }), ["Light 100%"]);
    eq(await titles({ search: "%" }), ["Light 100%"]);
    eq(await titles({ kind: "file" }), ["Kandy sheet"]);
    eq(await titles({ accessType: "course" }), ["Waves"]);
    eq(await titles({ lecturerId: perera }), ["Exam pack"]);
    eq(await titles({ branchId: b2 }), ["Kandy sheet", "Optics"]);
    eq(await titles({ status: "published" }), []);
    eq((await reads.list(root, { limit: 2, offset: 2 })).items.map((i) => i.title), ["Optics", "Light 100%"]);
    eq((await reads.list(root, { limit: 2, offset: 2 })).total, 5);
  });

  test("a branch manager sees what is listed in their branch; others are refused", async () => {
    eq(await titles({}, colombo), ["Exam pack", "Optics", "Light 100%"]);
    eq(await titles({ branchId: b2 }, colombo), ["Optics"]);
    await fails("forbidden", () => reads.list(nobody, { limit: 20, offset: 0 }));
    await fails("forbidden", () => reads.detail(nobody, free.id));
    await fails("forbidden", () => reads.options(nobody));
  });
});

describe("detail and options", () => {
  test("what can be changed depends on holding every listed branch", async () => {
    const d = await reads.detail(colombo, both.id);
    eq([d.canManage, d.placements.map((p) => [p.courseName, p.sectionTitle, p.canRemove])], [false, [["Grade 10 Physics", "Term one", true], ["Grade 11 Physics", null, false]]]);
    eq((await reads.detail(colombo, free.id)).canManage, true);
    eq((await reads.detail(root, courseOnly.id)).canManage, true);
    eq((await reads.detail(root, both.id)).canManage, true);
    await fails("not_found", () => reads.detail(colombo, kandy.id));
    await fails("not_found", () => reads.detail(colombo, courseOnly.id));
  });

  test("a lecturer who also works as branch staff is offered what the writes allow", async () => {
    await q(`UPDATE organization SET enabled_modules = enabled_modules || '{"lecturer_portal": true}'::jsonb`);
    const dual = await newUser();
    await acl.assignRole({ userId: dual, roleName: "librarian", branchId: b1, actor: root });
    const flags = async () => {
      const d = await reads.detail(dual, both.id);
      return [d.canManage, d.placements.map((p) => p.canRemove)];
    };
    eq(await flags(), [false, [true, false]]);
    // Owns the item, but without the lecturer role that means nothing.
    await q(`UPDATE lecturer SET user_id = $1, portal_enabled = true WHERE id = $2`, [dual, silva]);
    eq(await flags(), [false, [true, false]]);
    await acl.assignRole({ userId: dual, roleName: "lecturer", branchId: b1, actor: root });
    // Owner: the whole item; but removing it from a course also needs that course.
    eq(await flags(), [true, [true, false]]);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,true,100)`, [c2, silva]);
    eq(await flags(), [true, [true, true]]);
    await q(`UPDATE lecturer SET portal_enabled = false WHERE id = $1`, [silva]);
    eq(await flags(), [false, [true, false]]);
    // A course someone else teaches is not theirs, even as an owner of the item.
    await q(`UPDATE lecturer SET portal_enabled = true WHERE id = $1`, [silva]);
    await q(`UPDATE course_lecturer SET lecturer_id = $2 WHERE course_id = $1`, [c2, perera]);
    eq(await flags(), [true, [true, false]]);
    await q(`UPDATE lecturer SET portal_enabled = false WHERE id = $1`, [silva]);
    await q(`DELETE FROM course_lecturer WHERE course_id = $1`, [c2]);
    await q(`UPDATE lecturer SET user_id = NULL WHERE id = $1`, [silva]);
    await store(true);
  });

  test("a file is described without its storage key", async () => {
    const d = await reads.detail(root, kandy.id);
    eq([d.fileType, d.fileSize, d.externalUrl], ["application/pdf", 5000, null]);
    eq(JSON.stringify(d).includes("secret/key"), false);
  });

  test("choices are limited to the person's branches", async () => {
    const all = await reads.options(root);
    eq([all.storeOn, all.allBranches, all.branches.map((b) => b.name), all.lecturers.map((l) => l.name)], [true, true, ["Colombo", "Kandy"], ["Mr Silva", "Ms Perera"]]);
    eq(all.courses.map((c) => [c.name, c.sections.map((s) => s.title)]), [["Grade 10 Physics", ["Term one"]], ["Grade 11 Physics", []]]);
    const own = await reads.options(colombo);
    eq([own.allBranches, own.branches.map((b) => b.name), own.courses.map((c) => c.name)], [false, ["Colombo"], ["Grade 10 Physics"]]);
  });
});

describe("changes and the audit trail", () => {
  test("create, edit, link, publish, archive and branches are recorded", async () => {
    const item = await make({ title: "Audit me", accessType: "free_registered", branchIds: [b1] });
    await content.updateItem({ actor: root, contentId: item.id, title: "Audit me", externalUrl: "https://youtu.be/new" });
    await content.updateItem({ actor: root, contentId: item.id, externalUrl: "https://youtu.be/new" });
    await content.setStatus({ actor: root, contentId: item.id, status: "published" });
    await content.setStatus({ actor: root, contentId: item.id, status: "archived" });
    await content.addBranches({ actor: root, contentId: item.id, branchIds: [b1] });
    await content.addBranches({ actor: root, contentId: item.id, branchIds: [b2] });
    const rows = await audits(item.id);
    eq(rows.map((r) => r.action), ["content.create", "content.update", "content.publish", "content.archive", "content.branches"]);
    eq(rows.every((r) => r.actor_user_id === root), true);
    eq([rows[1]!.before, rows[1]!.after], [{ externalUrl: "https://youtu.be/abc" }, { externalUrl: "https://youtu.be/new" }]);
    eq((await reads.detail(root, item.id)).externalUrl, "https://youtu.be/new");
  });

  test("only a recording has a link, and it must be a web address", async () => {
    await fails("content_invalid", () => content.updateItem({ actor: root, contentId: kandy.id, externalUrl: "https://a.b" }));
    await fails("content_invalid", () => content.updateItem({ actor: root, contentId: courseOnly.id, externalUrl: "javascript:alert(1)" }));
    await fails("forbidden", () => content.updateItem({ actor: colombo, contentId: both.id, externalUrl: "https://a.b" }));
  });

  test("courses: sections, attaching and detaching are recorded", async () => {
    eq((await audits(section.id)).map((r) => r.action), ["content.section_create"]);
    eq(await content.detachFromCourse({ actor: root, courseId: c2, contentId: courseOnly.id }), 0);
    await content.attachToCourse({ actor: root, courseId: c2, contentId: courseOnly.id });
    eq(await content.detachFromCourse({ actor: root, courseId: c2, contentId: courseOnly.id }), 1);
    eq((await audits(courseOnly.id)).map((r) => r.action), ["content.create", "content.attach", "content.detach"]);
  });
});

describe("content store off (K)", () => {
  test("paid items are kept but hidden and frozen; the rest still works", async () => {
    await content.setStatus({ actor: root, contentId: paid.id, status: "published" });
    const c = await course(b1, "Grade 12 Physics");
    await content.attachToCourse({ actor: root, courseId: c, contentId: paid.id });
    await content.setStatus({ actor: root, contentId: free.id, status: "published" });
    const student = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('K1', 'Kid', '2014-05-01')`);
    await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [student, b1]);
    await q(`INSERT INTO enrollment (course_id, student_id, status, access_status, access_starts_on) VALUES ($1,$2,'active','active','2027-01-01')`, [c, student]);
    await content.purchase({ studentId: student, contentId: paid.id, branchId: b1, userId: root } as never);
    const seen = async () => {
      const s = await content.listForStudent({ studentId: student });
      return { available: s.available.map((x) => x.title), store: s.store.map((x) => x.title), purchases: s.purchases.length, course: (await content.listCourseContent({ courseId: c, studentId: student })).map((x) => x.title) };
    };
    eq(await seen(), { available: ["Exam pack", "Light 100%"], store: [], purchases: 1, course: ["Exam pack"] });

    await store(false);
    eq(await seen(), { available: ["Light 100%"], store: [], purchases: 0, course: [] });
    eq((await titles()).includes("Exam pack"), false);
    await fails("not_found", () => reads.detail(root, paid.id));
    eq((await reads.options(root)).storeOn, false);
    const off = "module_disabled";
    await fails(off, () => make({ title: "No", accessType: "paid", price: 1, branchIds: [b1] }));
    await fails(off, () => content.updateItem({ actor: root, contentId: paid.id, title: "No" }));
    await fails(off, () => content.setStatus({ actor: root, contentId: paid.id, status: "archived" }));
    await fails(off, () => content.addBranches({ actor: root, contentId: paid.id, branchIds: [b2] }));
    await fails(off, () => content.attachToCourse({ actor: root, courseId: c2, contentId: paid.id }));
    await fails(off, () => content.detachFromCourse({ actor: root, courseId: c, contentId: paid.id }));
    await fails(off, () => content.canViewContent({ studentId: student, contentId: paid.id }));
    await fails(off, () => content.openContent({ studentId: student, contentId: paid.id }));
    eq((await content.openContent({ studentId: student, contentId: free.id })).via, "free_registered");
    await make({ title: "Still fine" });
    await store(true);
    eq((await seen()).course, ["Exam pack"]);
  });
});
