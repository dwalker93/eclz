/**
 * A teacher's classes and registers: only their own courses, the office's marking rules, and a list whose counts match the register.
 */
import { afterAll, describe, test } from "bun:test";
import { createAttendanceService, createPortalRegisterService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = '{"lecturer_portal":true}'::jsonb`);
const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const service = createPortalRegisterService(db, { now: () => new Date("2027-03-10T09:00:00Z") });
const subject = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const userId = await id(`INSERT INTO "user" (name, email, phone) VALUES ('Mr Silva','silva@example.test','+94770000001')`);
const lecturerId = await id(`INSERT INTO lecturer (full_name, user_id, portal_enabled) VALUES ('Mr Silva',$1,true)`, [userId]);
const other = await id(`INSERT INTO lecturer (full_name) VALUES ('Ms Perera')`);
await q(`INSERT INTO staff_role_assignment (user_id, role_id) SELECT $1, id FROM role WHERE name = 'lecturer'`, [userId]);
const me = { lecturerId, userId };

async function newCourse(name: string, teacher: string, o: { status?: string; attendance?: boolean; mode?: string } = {}) {
  const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, status, delivery_mode) VALUES ($1,$2,$3,'class','scheduled',$4,$5,$6)`, [subject, branchId, name, o.attendance ?? true, o.status ?? "active", o.mode ?? "physical"]);
  await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [c, teacher]);
  return c;
}
let n = 0;
async function pupil(course: string, name: string, o: { status?: string; starts?: string; ends?: string | null; access?: string; preferred?: string } = {}) {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`R${++n}`, name]);
  await q(`INSERT INTO enrollment (course_id, student_id, status, access_starts_on, access_ends_on, access_status, preferred_mode) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
    course, s, o.status ?? "active", o.starts ?? "2027-01-01", o.ends ?? null, o.access ?? "active", o.preferred ?? null,
  ]);
  return s;
}

const algebra = await newCourse("Algebra", lecturerId, { mode: "hybrid" });
const closed = await newCourse("Closed", lecturerId, { status: "closed" });
const self = await newCourse("No register", lecturerId, { attendance: false });
const theirs = await newCourse("Theirs", other);
const amal = await pupil(algebra, "Amal", { access: "restricted", preferred: "online" });
const bimal = await pupil(algebra, "Bimal");
await pupil(algebra, "Later", { starts: "2027-04-01" });
await pupil(algebra, "Gone", { status: "dropped", ends: "2027-02-01" });
// No longer active, though the access window has not closed: not on the register.
await pupil(algebra, "Finished", { status: "completed", ends: "2027-04-01" });
const stranger = await pupil(theirs, "Stranger");
const theirClass = await id(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at) VALUES ($1,'2027-03-10','10:00','11:00')`, [theirs]);

const add = (o: Partial<Parameters<typeof service.addClass>[1]> = {}) => service.addClass(me, { courseId: algebra, sessionDate: "2027-03-10", startsAt: "14:00", endsAt: "15:00", ...o });

describe("adding and cancelling", () => {
  test("only to the teacher's own open courses that keep attendance", async () => {
    await fails("not_found", () => add({ courseId: theirs }));
    await fails("session_invalid", () => add({ courseId: closed }));
    await fails("attendance_disabled", () => add({ courseId: self }));
    await fails("invalid_input", () => add({ deliveryMode: "online", meetingUrl: "javascript:alert(1)" }));
  });

  test("a teacher can date a class up to seven days back; the office further", async () => {
    await fails("session_invalid", () => add({ sessionDate: "2027-03-02", startsAt: "06:00", endsAt: "07:00" }));
    const edge = await add({ sessionDate: "2027-03-03", startsAt: "06:00", endsAt: "07:00" });
    await service.cancelClass(me, edge.id);
    await createAttendanceService(db).createSession({ courseId: algebra, sessionDate: "2027-01-05", startsAt: "06:00", endsAt: "07:00" });
    // Taken out again so the month lists below are unchanged.
    await q(`DELETE FROM class_session WHERE course_id = $1 AND starts_at = '06:00'`, [algebra]);
  });

  test("an added class is listed, and can be cancelled while nothing is marked", async () => {
    const made = await add({ startsAt: "08:00", endsAt: "09:00", topic: "  Sets ", deliveryMode: "online", meetingUrl: "https://meet.example.test/x" });
    const [row] = await q(`SELECT topic, meeting_provider, meeting_url, delivery_mode FROM class_session WHERE id = $1`, [made.id]);
    eq([row!.topic, row!.meeting_provider, row!.meeting_url, row!.delivery_mode], ["Sets", "other", "https://meet.example.test/x", "online"]);
    await fails("session_invalid", () => add({ startsAt: "08:00", endsAt: "09:30" }));
    await service.cancelClass(me, made.id);
    const listed = (await service.classes(me, {})).classes.find((c) => c.id === made.id)!;
    eq(listed.cancelled, true);
  });

  test("another teacher's class is not found by any action", async () => {
    await fails("not_found", () => service.cancelClass(me, theirClass));
    await fails("not_found", () => service.register(me, theirClass));
    await fails("not_found", () => service.mark(me, theirClass, [{ studentId: stranger, status: "present" }]));
    await fails("not_found", () => service.markRemainingAbsent(me, theirClass));
    eq((await q(`SELECT count(*)::int AS n FROM attendance`))[0]!.n, 0);
  });
});

describe("the register", () => {
  test("holds the class's students, without fee standing, and the list counts them the same way", async () => {
    const made = await add();
    const r = await service.register(me, made.id);
    eq(r.students.map((s) => [s.name, s.status, s.usualMode]), [["Amal", null, "online"], ["Bimal", null, null]]);
    eq(Object.keys(r.students[0]!).sort(), ["attendedVia", "name", "note", "status", "studentId", "studentNo", "usualMode"]);
    const before = (await service.classes(me, {})).classes.find((c) => c.id === made.id)!;
    eq([before.students, before.unmarked, before.attended, before.hasMarks], [2, 2, 0, false]);

    await fails("invalid_input", () => service.mark(me, made.id, [{ studentId: bimal, status: "present" }]));
    await service.mark(me, made.id, [{ studentId: amal, status: "present" }]);
    await service.markRemainingAbsent(me, made.id);
    const after = (await service.classes(me, {})).classes.find((c) => c.id === made.id)!;
    eq([after.students, after.unmarked, after.attended, after.hasMarks], [2, 0, 1, true]);
    eq((await q(`SELECT marked_by FROM attendance WHERE student_id = $1`, [amal]))[0]!.marked_by, userId);
    await fails("session_has_attendance", () => service.cancelClass(me, made.id));
  });

  test("a class still to come cannot be marked", async () => {
    const made = await add({ sessionDate: "2027-03-11" });
    eq((await service.register(me, made.id)).future, true);
    await fails("session_in_future", () => service.mark(me, made.id, [{ studentId: amal, status: "present" }]));
  });
});

describe("a student in two intakes of one course", () => {
  test("is listed once on a class for the whole course, with a usual way of attending only when both agree", async () => {
    // Only a course run in intakes can hold one student twice.
    const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, status, delivery_mode) VALUES ($1,$2,'Two intakes','program','scheduled',true,'active','hybrid')`, [subject, branchId]);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id) VALUES ($1,$2)`, [course, lecturerId]);
    const intake = (name: string) => id(`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1,$2,'2027-01-01',10)`, [course, name]);
    const [a, b] = [await intake("A"), await intake("B")];
    const join = async (name: string, first: string, second: string) => {
      const student = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`R${++n}`, name]);
      for (const [i, preferred] of [[a, first], [b, second]])
        await q(`INSERT INTO enrollment (course_id, student_id, intake_id, status, access_starts_on, preferred_mode) VALUES ($1,$2,$3,'active','2027-01-01',$4)`, [course, student, i, preferred]);
      return student;
    };
    const same = await join("Same", "online", "online");
    await join("Differs", "online", "physical");
    const made = await add({ courseId: course });
    eq((await service.register(me, made.id)).students.map((s) => [s.name, s.usualMode]), [["Differs", null], ["Same", "online"]]);

    // The office's register is the same list, and fee restriction on either enrolment shows there.
    await q(`UPDATE enrollment SET access_status = 'restricted' WHERE student_id = $1 AND intake_id = $2`, [same, b]);
    const office = createAttendanceService(db, { now: () => new Date("2027-03-10T09:00:00Z") });
    eq((await office.getRoster({ sessionId: made.id })).students.map((s) => [s.name, s.usualMode, s.restricted]), [["Differs", null, false], ["Same", "online", true]]);
    // Where the enrolments disagree, the way of attending has to be said.
    const differs = (await office.getRoster({ sessionId: made.id })).students[0]!.studentId;
    await fails("invalid_input", () => office.mark({ sessionId: made.id, entries: [{ studentId: differs, status: "present" }], actor: userId }));

    await service.mark(me, made.id, [{ studentId: same, status: "present" }]);
    eq((await q(`SELECT attended_via FROM attendance WHERE session_id = $1 AND student_id = $2`, [made.id, same]))[0]!.attended_via, "online");
    const count = async () => (await service.classes(me, {})).classes.find((c) => c.id === made.id)!;
    eq([(await count()).students, (await count()).attended, (await count()).unmarked], [2, 1, 1]);
    // Someone marked and then taken off the course no longer counts as having come, but the class still has a register.
    await q(`UPDATE enrollment SET status = 'dropped', access_ends_on = '2027-03-01' WHERE student_id = $1`, [same]);
    const after = await count();
    eq([after.students, after.attended, after.hasMarks], [1, 0, true]);
    // The rest absent: each person once.
    const rest = await office.markRemainingAbsent({ sessionId: made.id, actor: userId });
    eq(rest.marked, 1);
  });
});

describe("the month list", () => {
  test("holds the teacher's own classes of the month asked for", async () => {
    const march = await service.classes(me, {});
    eq([march.month, march.previous, march.next], ["2027-03", "2027-02", "2027-04"]);
    eq(march.classes.some((c) => c.id === theirClass), false);
    eq(march.courses.map((c) => [c.name, c.canAdd]), [["Algebra", true], ["Closed", false], ["No register", false], ["Two intakes", true]]);
    eq((await service.classes(me, { month: "2027-04" })).classes, []);
    eq((await service.classes(me, { courseId: theirs })).classes, []);
    await fails("invalid_input", () => service.classes(me, { month: "2027-13" }));
  });

  test("the lecturer role's permissions still decide", async () => {
    const strip = async (code: string, run: () => Promise<void>) => {
      const where = `role_id = (SELECT id FROM role WHERE name = 'lecturer') AND permission_id = (SELECT id FROM permission WHERE code = $1)`;
      const [gone] = await q(`DELETE FROM role_permission WHERE ${where} RETURNING role_id, permission_id`, [code]);
      await run();
      await q(`INSERT INTO role_permission (role_id, permission_id) VALUES ($1,$2)`, [gone!.role_id, gone!.permission_id]);
    };
    const made = await add({ sessionDate: "2027-03-09" });
    await strip("attendance.mark", async () => {
      await fails("forbidden", () => add({ sessionDate: "2027-03-08" }));
      await fails("forbidden", () => service.cancelClass(me, made.id));
      await fails("forbidden", () => service.mark(me, made.id, [{ studentId: amal, status: "present" }]));
      await fails("forbidden", () => service.markRemainingAbsent(me, made.id));
    });
    await strip("attendance.read", async () => {
      await fails("forbidden", () => service.classes(me, {}));
      await fails("forbidden", () => service.register(me, made.id));
    });
  });
});
