/**
 * What the lecturer portal reads about a teacher's own teaching: only their courses, their students without contacts, and their week.
 */
import { afterAll, describe, test } from "bun:test";
import { createPortalTeachingService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = '{"lecturer_portal":true}'::jsonb`);
const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
// Wednesday, 10 March 2027, 09:00.
const portal = createPortalTeachingService(db, { now: () => new Date("2027-03-10T09:00:00Z") });
const subject = await id(`INSERT INTO subject (name) VALUES ('Maths')`);

const userId = await id(`INSERT INTO "user" (name, email, phone) VALUES ('Mr Silva','silva@example.test','+94770000001')`);
const mine = await id(`INSERT INTO lecturer (full_name, user_id, portal_enabled, qualification) VALUES ('Mr Silva',$1,true,'BSc')`, [userId]);
const other = await id(`INSERT INTO lecturer (full_name) VALUES ('Ms Perera')`);
await q(`INSERT INTO staff_role_assignment (user_id, role_id) SELECT $1, id FROM role WHERE name = 'lecturer'`, [userId]);
await q(`INSERT INTO lecturer_branch (lecturer_id, branch_id) VALUES ($1,$2)`, [mine, branchId]);

async function newCourse(name: string, teacher: string, status = "active") {
  const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, status) VALUES ($1,$2,$3,'class','scheduled',true,$4)`, [subject, branchId, name, status]);
  await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [c, teacher]);
  return c;
}
let n = 0;
async function pupil(course: string, name: string, o: { status?: string; starts?: string; ends?: string | null; access?: string; reason?: string | null } = {}) {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`T${++n}`, name]);
  await q(`INSERT INTO enrollment (course_id, student_id, status, access_starts_on, access_ends_on, access_status, end_reason) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
    course, s, o.status ?? "active", o.starts ?? "2027-01-01", o.ends ?? null, o.access ?? "active", o.reason ?? null,
  ]);
  return s;
}
const session = (course: string, date: string, o: { starts?: string; ends?: string; mode?: string; url?: string | null; status?: string } = {}) =>
  q(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at, delivery_mode, meeting_url, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
    course, date, o.starts ?? "14:00", o.ends ?? "15:00", o.mode ?? "physical", o.url ?? null, o.status ?? "scheduled",
  ]);
const slot = (course: string, weekday: number, starts: string, room: string | null = null) =>
  q(`INSERT INTO schedule_slot (course_id, weekday, starts_at, ends_at, room) VALUES ($1,$2,$3,$4,$5)`, [course, weekday, starts, "23:00", room]);

const algebra = await newCourse("Algebra", mine);
const old = await newCourse("Old class", mine, "closed");
const theirs = await newCourse("Theirs", other);
await slot(algebra, 3, "14:00", "Room 1");
await slot(old, 1, "08:00");
await slot(theirs, 2, "10:00");

await pupil(algebra, "Amal", { access: "restricted" });
await pupil(algebra, "Bimal", { starts: "2027-04-01" });
await pupil(algebra, "Dropped", { status: "dropped", ends: "2027-02-01" });
await pupil(algebra, "Ended", { ends: "2027-03-10" });
await pupil(algebra, "Promoted", { status: "completed", reason: "promoted", ends: "2027-04-01" });
await pupil(theirs, "Stranger");

describe("courses", () => {
  test("only the teacher's own, with weekly times for those still running", async () => {
    const { courses } = await portal.courses(mine);
    eq(courses.map((c) => [c.name, c.status, c.students, c.times.map((t) => `${t.weekday} ${t.startsAt} ${t.room}`)]), [
      ["Algebra", "active", 3, ["3 14:00 Room 1"]],
      ["Old class", "closed", 0, []],
    ]);
  });

  test("the list of students holds names and numbers and nothing else", async () => {
    const r = await portal.roster({ lecturerId: mine, userId, courseId: algebra });
    eq(r.students.map((s) => [s.fullName, s.startsOn]), [["Amal", null], ["Bimal", "2027-04-01"], ["Promoted", null]]);
    eq(Object.keys(r.students[0]!).sort(), ["enrollmentId", "fullName", "intakeName", "startsOn", "studentNo"]);
  });

  test("another teacher's course is not found, like one that does not exist", async () => {
    await fails("not_found", () => portal.roster({ lecturerId: mine, userId, courseId: theirs }));
    await fails("not_found", () => portal.roster({ lecturerId: mine, userId, courseId: crypto.randomUUID() }));
  });

  test("taking the permission off the lecturer role closes the student list", async () => {
    const where = `role_id = (SELECT id FROM role WHERE name = 'lecturer') AND permission_id = (SELECT id FROM permission WHERE code = 'students.read')`;
    const [gone] = await q(`DELETE FROM role_permission WHERE ${where} RETURNING role_id, permission_id`);
    await fails("forbidden", () => portal.roster({ lecturerId: mine, userId, courseId: algebra }));
    await q(`INSERT INTO role_permission (role_id, permission_id) VALUES ($1,$2)`, [gone!.role_id, gone!.permission_id]);
  });
});

describe("timetable and dashboard", () => {
  test("a week without dated classes shows the usual times of running courses only", async () => {
    const t = await portal.timetable(mine, {});
    eq([t.from, t.to, t.classes.length], ["2027-03-08", "2027-03-14", 0]);
    eq(t.usual.map((u) => [u.courseName, u.date, u.startsAt]), [["Algebra", "2027-03-10", "14:00"]]);
    eq((await portal.timetable(mine, { day: "2027-03-01" })).usual, []);
    await fails("invalid_input", () => portal.timetable(mine, { day: "2027-02-30" }));
  });

  test("dated classes are the teacher's own, and the link shows only for a class still to come", async () => {
    const url = "https://meet.example.test/a";
    await session(algebra, "2027-03-09", { mode: "online", url });
    await session(algebra, "2027-03-10", { mode: "hybrid", url });
    await session(algebra, "2027-03-11", { mode: "online", url, status: "cancelled" });
    await session(algebra, "2027-03-12", { mode: "online", url: "javascript:alert(1)" });
    await session(theirs, "2027-03-10");
    const t = await portal.timetable(mine, {});
    eq(t.classes.map((c) => [c.date, c.room, c.cancelled, c.meetingUrl]), [
      ["2027-03-09", null, false, null],
      ["2027-03-10", "Room 1", false, url],
      ["2027-03-11", null, true, null],
      ["2027-03-12", null, false, null],
    ]);
    eq(t.usual, []);
  });

  test("the dashboard counts the teacher's own", async () => {
    const d = await portal.dashboard(mine);
    eq([d.fullName, d.today, d.activeCourses, d.students], ["Mr Silva", "2027-03-10", 1, 3]);
    eq(d.classesToday.map((c) => c.courseName), ["Algebra"]);
    eq(d.nextClass?.date, "2027-03-10");
  });

  test("a teacher with no courses sees an empty week, not everyone's", async () => {
    const idle = await id(`INSERT INTO lecturer (full_name) VALUES ('New')`);
    eq((await portal.courses(idle)).courses, []);
    const t = await portal.timetable(idle, {});
    eq([t.classes, t.usual], [[], []]);
  });
});

test("the profile is the teacher's own record", async () => {
  const p = await portal.profile(mine);
  eq([p.fullName, p.qualification, p.email, p.phone, p.branches.length, p.courses], ["Mr Silva", "BSc", "silva@example.test", "+94770000001", 1, ["Algebra"]]);
});
