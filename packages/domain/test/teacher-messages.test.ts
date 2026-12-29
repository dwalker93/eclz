/** Families' conversations with teachers: who can be written to, who can see and answer, the parents' read-only view, and closing. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createFamilyMessageService, createMessageService, createTeacherMessageService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

let clock = new Date("2026-11-16T04:00:00Z").getTime();
const now = () => new Date((clock += 1_000));
const family = createFamilyMessageService(db, { now });
const teachers = createTeacherMessageService(db, { now });
const staffSide = createMessageService(db, { now });
const acl = createAccessControlService(db);
let n = 0;
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`t${++n}@example.com`]);
await q(`UPDATE organization SET enabled_modules = coalesce(enabled_modules, '{}'::jsonb) || '{"parent_portal": true, "lecturer_portal": true}'`);
const root = await newUser();
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);

const mkStudent = async (name: string, userId: string | null = null) => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ($1,$2,'2014-05-01',$3)`, [`T${++n}`, name, userId]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) VALUES ($1,$2,true,'2026-01-01')`, [s, b1]);
  return s;
};
const mkParent = async (name: string, children: string[]) => {
  const userId = await newUser();
  const g = await id(`INSERT INTO guardian (user_id, full_name, phone, portal_enabled) VALUES ($1,$2,$3,true)`, [userId, name, `07${String(++n).padStart(8, "0")}`]);
  for (const c of children) await q(`INSERT INTO student_guardian (student_id, guardian_id, relationship) VALUES ($1,$2,'guardian')`, [c, g]);
  return userId;
};
const mkTeacher = async (name: string, on = true) => {
  const userId = await newUser();
  const l = await id(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1,$2,$3)`, [userId, name, on]);
  await acl.assignRole({ userId, roleName: "lecturer", branchId: b1, actor: root });
  return { userId, l };
};
const subject = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const mkCourse = async (name: string, teacher: string, status = "active") => {
  const c = await id(`INSERT INTO course (branch_id, subject_id, name, kind, learning_mode, delivery_mode, attendance_enabled, status) VALUES ($1,$2,$3,'program','self_paced','online',false,$4)`, [b1, subject, name, status]);
  await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary) VALUES ($1,$2,true)`, [c, teacher]);
  return c;
};
const enrol = (studentId: string, courseId: string) => q(`INSERT INTO enrollment (student_id, course_id, status, enrolled_on, access_starts_on) VALUES ($1,$2,'active','2026-01-10','2026-01-10')`, [studentId, courseId]);

const pupilUser = await newUser();
const amaya = await mkStudent("Amaya Silva", pupilUser);
const nimal = await mkParent("Nimal Silva", [amaya]);
const other = await mkStudent("Other Child");
const stranger = await mkParent("Stranger", [other]);
const rao = await mkTeacher("Ms Rao");
const das = await mkTeacher("Mr Das");
const offline = await mkTeacher("No Login", false);
const maths = await mkCourse("Maths", rao.l);
const art = await mkCourse("Art", das.l);
const ghost = await mkCourse("Ghost", offline.l);
const old = await mkCourse("Old", das.l, "closed");
await enrol(amaya, maths);
await enrol(amaya, ghost);
await enrol(amaya, old);
await enrol(other, art);

const asParent = { actor: nimal, portal: "parent" as const };
const asPupil = { actor: pupilUser, portal: "student" as const };
const write = (who: typeof asParent | typeof asPupil, lecturerId: string, courseId: string, subjectText: string) => family.create({ ...who, studentId: amaya, lecturerId, courseId, subject: subjectText, body: "Hello teacher" });

let pupils = "";
let parents = "";

describe("who can be written to", () => {
  test("offers teachers of current courses who have a login, and refuses anyone else", async () => {
    const [mine] = (await family.options(asPupil)).children;
    eq(mine!.teachers.map((t) => [t.name, t.course]), [["Ms Rao", "Maths"]]);
    for (const [lecturerId, courseId] of [[das.l, art], [das.l, maths], [offline.l, ghost], [das.l, old]]) await fails("invalid_input", () => write(asPupil, lecturerId!, courseId!, "x"));
    pupils = (await write(asPupil, rao.l, maths, "Homework")).id;
    parents = (await write(asParent, rao.l, maths, "Progress")).id;
  });
});

describe("who sees what", () => {
  test("the teacher sees both, with who wrote; other teachers and staff do not", async () => {
    const list = await teachers.list({ actor: rao.userId });
    eq(list.threads.map((t) => [t.id, t.from, t.relation, t.student, t.unread]), [[parents, "Nimal Silva", "parent", "Amaya Silva", 1], [pupils, "Amaya Silva", "student", "Amaya Silva", 1]]);
    eq((await teachers.thread({ actor: rao.userId, id: pupils })).parentsCanRead, true);
    eq((await teachers.thread({ actor: rao.userId, id: parents })).parentsCanRead, false);
    eq((await teachers.list({ actor: das.userId })).threads, []);
    await fails("not_found", () => teachers.thread({ actor: das.userId, id: pupils }));
    await fails("not_found", () => teachers.send({ actor: das.userId, id: pupils, body: "x" }));
    await fails("forbidden", () => teachers.list({ actor: nimal }));
    eq((await staffSide.list({ actor: root })).threads, []);
    await fails("not_found", () => staffSide.thread({ actor: root, id: pupils }));
  });

  test("a teacher who is also staff does not get family conversations in the admin screen", async () => {
    await acl.assignRole({ userId: rao.userId, roleName: "student_counselor", branchId: b1, actor: root });
    eq((await staffSide.list({ actor: rao.userId })).threads, []);
    await fails("not_found", () => staffSide.thread({ actor: rao.userId, id: pupils }));
    await fails("not_found", () => staffSide.send({ actor: rao.userId, id: pupils, body: "x" }));
    await fails("not_found", () => staffSide.markUnread({ actor: rao.userId, id: pupils }));
  });

  test("a parent can read the child's conversation but not write in it or mark it", async () => {
    await teachers.send({ actor: rao.userId, id: pupils, body: "Page 12." });
    const list = await family.list(asParent);
    eq(list.threads.map((t) => [t.id, t.readOnly, t.unread]), [[pupils, true, 0], [parents, false, 0]]);
    eq(await family.unreadThreads(asParent), 0);
    const seen = await family.thread({ ...asParent, id: pupils });
    eq([seen.readOnly, seen.parentsCanRead, seen.messages.map((m) => [m.from, m.mine])], [true, false, [["Amaya Silva", false], ["Ms Rao", false]]]);
    await fails("forbidden", () => family.send({ ...asParent, id: pupils, body: "x" }));
    await fails("forbidden", () => family.markRead({ ...asParent, id: pupils, upTo: seen.messages[0]!.id }));
  });

  test("the child is told, and sees none of the parent's", async () => {
    const mine = await family.thread({ ...asPupil, id: pupils });
    eq([mine.parentsCanRead, mine.readOnly, mine.messages.map((m) => m.from)], [true, false, ["You", "Ms Rao"]]);
    eq((await family.list(asPupil)).threads.map((t) => t.id), [pupils]);
    await fails("not_found", () => family.thread({ ...asPupil, id: parents }));
    eq(await family.unreadThreads(asPupil), 1);
  });

  test("a parent does not get the child's office conversations, nor a stranger anything", async () => {
    const office = (await family.create({ ...asPupil, studentId: amaya, branchId: b1, subject: "Private-ish", body: "hi" })).id;
    await fails("not_found", () => family.thread({ ...asParent, id: office }));
    eq((await family.list(asParent)).threads.some((t) => t.id === office), false);
    const them = { actor: stranger, portal: "parent" as const };
    eq((await family.list(them)).threads, []);
    await fails("not_found", () => family.thread({ ...them, id: pupils }));
  });
});

describe("closing", () => {
  const closed = async () => {
    eq((await family.thread({ ...asPupil, id: pupils })).closed, true);
    eq((await teachers.thread({ actor: rao.userId, id: pupils })).closed, true);
    await fails("operation_conflict", () => family.send({ ...asPupil, id: pupils, body: "x" }));
    await fails("operation_conflict", () => teachers.send({ actor: rao.userId, id: pupils, body: "x" }));
  };
  const open = async () => {
    await family.send({ ...asPupil, id: pupils, body: "still here" });
    await teachers.send({ actor: rao.userId, id: pupils, body: "yes" });
  };

  test("when the student leaves the course, and not before", async () => {
    await open();
    await q(`UPDATE enrollment SET status = 'dropped', access_ends_on = '2026-11-16' WHERE student_id = $1 AND course_id = $2`, [amaya, maths]);
    await closed();
    // Promoted with a later effective date: still in the class until then.
    await q(`UPDATE enrollment SET status = 'completed', end_reason = 'promoted', access_ends_on = '2027-12-31' WHERE student_id = $1 AND course_id = $2`, [amaya, maths]);
    await open();
    await q(`UPDATE enrollment SET access_ends_on = '2026-02-01' WHERE student_id = $1 AND course_id = $2`, [amaya, maths]);
    await closed();
    await q(`UPDATE enrollment SET status = 'active', end_reason = NULL, access_ends_on = NULL WHERE student_id = $1 AND course_id = $2`, [amaya, maths]);
    await open();
  });

  test("when the teacher is taken off the course", async () => {
    await q(`DELETE FROM course_lecturer WHERE course_id = $1 AND lecturer_id = $2`, [maths, rao.l]);
    await closed();
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary) VALUES ($1,$2,true)`, [maths, rao.l]);
    await open();
  });

  test("when the teacher's portal is off, they cannot sign in to it and the family cannot write", async () => {
    await q(`UPDATE lecturer SET portal_enabled = false WHERE id = $1`, [rao.l]);
    await fails("forbidden", () => teachers.list({ actor: rao.userId }));
    await fails("operation_conflict", () => family.send({ ...asPupil, id: pupils, body: "x" }));
    eq((await family.thread({ ...asPupil, id: pupils })).messages.length > 0, true);
  });
});
