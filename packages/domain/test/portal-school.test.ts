/**
 * What the student and parent portals read about classes: home, courses, a week of the timetable and the attendance log.
 */
import { afterAll, describe, test } from "bun:test";
import { createPortalSchoolService, weekStart } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
// Wednesday 10 March 2027, 15:30 in Colombo.
let at = new Date("2027-03-10T10:00:00Z");
const school = createPortalSchoolService(db, { now: () => at });
const maths = await id(`INSERT INTO subject (name) VALUES ('Maths')`);

let n = 0;
const newCourse = (name: string, o: { delivery?: string; status?: string } = {}) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode, status) VALUES ($1,$2,$3,'class','scheduled',true,$4,$5)`, [maths, b1, name, o.delivery ?? "physical", o.status ?? "active"]);
const newStudent = async () => id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`P${++n}`, `Pupil ${n}`]);
const enrol = (course: string, student: string, o: { status?: string; starts?: string; ends?: string | null; access?: string; intake?: string | null; reason?: string | null } = {}) =>
  id(`INSERT INTO enrollment (course_id, student_id, status, access_starts_on, access_ends_on, access_status, intake_id, end_reason, enrolled_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'2027-01-01')`, [
    course, student, o.status ?? "active", o.starts ?? "2027-01-01", o.ends ?? null, o.access ?? "active", o.intake ?? null, o.reason ?? (o.status === "dropped" ? "dropped" : null),
  ]);
const session = (course: string, date: string, o: { from?: string; to?: string; status?: string; mode?: string; url?: string | null; intake?: string | null; topic?: string } = {}) =>
  id(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at, status, delivery_mode, meeting_provider, meeting_url, intake_id, topic) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [
    course, date, o.from ?? "16:00", o.to ?? "18:00", o.status ?? "scheduled", o.mode ?? "physical", o.url ? "zoom" : null, o.url ?? null, o.intake ?? null, o.topic ?? null,
  ]);
const slot = (course: string, weekday: number, from: string, to: string, room: string | null, intake: string | null = null) =>
  id(`INSERT INTO schedule_slot (course_id, weekday, starts_at, ends_at, room, intake_id) VALUES ($1,$2,$3,$4,$5,$6)`, [course, weekday, from, to, room, intake]);
const mark = (sessionId: string, student: string, status: string) => q(`INSERT INTO attendance (session_id, student_id, status, marked_via, note) VALUES ($1,$2,$3,'manual','staff only note')`, [sessionId, student, status]);
const names = (rows: { date: string; courseName: string }[]) => rows.map((r) => `${r.date} ${r.courseName}`);

describe("weeks", () => {
  test("a week starts on Monday", () => {
    eq(["2027-03-08", "2027-03-10", "2027-03-14", "2027-03-15", "2027-01-01"].map(weekStart), ["2027-03-08", "2027-03-08", "2027-03-08", "2027-03-15", "2026-12-28"]);
  });
});

describe("timetable", () => {
  test("only the student's own classes: enrolment, window and intake", async () => {
    const s = await newStudent();
    const mine = await newCourse("Mine");
    const other = await newCourse("Not mine");
    const late = await newCourse("Starts later");
    const gone = await newCourse("Window closed");
    const batches = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Batches','program','scheduled',true)`, [maths, b1]);
    const i1 = await id(`INSERT INTO intake (course_id, name, starts_on) VALUES ($1,'I1','2027-01-01')`, [batches]);
    const i2 = await id(`INSERT INTO intake (course_id, name, starts_on) VALUES ($1,'I2','2027-01-01')`, [batches]);
    await enrol(mine, s);
    await enrol(late, s, { starts: "2027-03-11" });
    await enrol(gone, s, { ends: "2027-03-10" });
    await enrol(batches, s, { intake: i1 });
    await session(mine, "2027-03-08");
    await session(mine, "2027-03-14", { topic: "Fractions" });
    await session(mine, "2027-03-15");
    await session(other, "2027-03-10");
    await session(late, "2027-03-10");
    await session(late, "2027-03-11");
    await session(gone, "2027-03-09");
    await session(gone, "2027-03-10");
    await session(batches, "2027-03-09", { intake: i2 });
    await session(batches, "2027-03-12", { intake: i1 });
    await session(batches, "2027-03-13");
    const w = await school.timetable(s, { links: true });
    eq([w.from, w.to, w.previous, w.next], ["2027-03-08", "2027-03-14", "2027-03-01", "2027-03-15"]);
    eq(names(w.classes), ["2027-03-08 Mine", "2027-03-09 Window closed", "2027-03-11 Starts later", "2027-03-12 Batches", "2027-03-13 Batches", "2027-03-14 Mine"]);
    eq([w.classes.at(-1)!.topic, w.classes.at(-1)!.startsAt, w.classes.at(-1)!.endsAt], ["Fractions", "16:00", "18:00"]);
    eq(names((await school.timetable(s, { day: "2027-03-17", links: true })).classes), ["2027-03-15 Mine"]);
    await fails("invalid_input", () => school.timetable(s, { day: "2027-02-30", links: true }));
    await fails("not_found", () => school.timetable("00000000-0000-0000-0000-000000000000", { links: true }));
  });

  test("an ended enrolment keeps only the classes it covered in the past", async () => {
    const s = await newStudent();
    const dropped = await newCourse("Dropped");
    const noDate = await newCourse("Dropped, no end date");
    await enrol(dropped, s, { status: "dropped", ends: "2027-03-12" });
    await enrol(noDate, s, { status: "dropped" });
    for (const c of [dropped, noDate]) {
      await session(c, "2027-03-09");
      await session(c, "2027-03-11");
    }
    eq(names((await school.timetable(s, { links: true })).classes), ["2027-03-09 Dropped"]);
  });

  test("the online link: student only, upcoming, open access, a web address", async () => {
    const s = await newStudent();
    const open = await newCourse("Open", { delivery: "online" });
    const owing = await newCourse("Owing", { delivery: "online" });
    await enrol(open, s);
    await enrol(owing, s, { access: "restricted" });
    await session(open, "2027-03-09", { mode: "online", url: "https://zoom.example/past" });
    await session(open, "2027-03-10", { mode: "online", url: "https://zoom.example/today", status: "held" });
    await session(open, "2027-03-11", { mode: "online", url: "https://zoom.example/next" });
    await session(open, "2027-03-12", { mode: "online", url: "javascript:alert(1)" });
    await session(open, "2027-03-13", { mode: "online", url: "https://zoom.example/off", status: "cancelled" });
    await session(open, "2027-03-14", { mode: "physical", url: "https://zoom.example/room" });
    await session(owing, "2027-03-11", { mode: "online", url: "https://zoom.example/owing", from: "08:00", to: "09:00" });
    const links = (await school.timetable(s, { links: true })).classes.map((c) => [c.courseName, c.date.slice(8), c.meetingUrl, c.cancelled]);
    eq(links, [
      ["Open", "09", null, false],
      ["Open", "10", "https://zoom.example/today", false],
      ["Owing", "11", null, false],
      ["Open", "11", "https://zoom.example/next", false],
      ["Open", "12", null, false],
      ["Open", "13", null, true],
      ["Open", "14", null, false],
    ]);
    eq((await school.timetable(s, { links: false })).classes.filter((c) => c.meetingUrl).length, 0);
    eq(JSON.stringify(await school.timetable(s, { links: false })).includes("zoom.example"), false);
  });

  test("a class takes its room from the matching weekly slot; a week without dated classes shows the usual times", async () => {
    const s = await newStudent();
    const c = await newCourse("Roomed");
    const closed = await newCourse("Closed course", { status: "closed" });
    const restricted = await newCourse("Still on the timetable");
    await enrol(c, s);
    await enrol(closed, s);
    await enrol(restricted, s, { access: "restricted" });
    await slot(c, 3, "16:00", "18:00", "Hall 2");
    await slot(c, 5, "09:00", "10:00", "Lab");
    await slot(closed, 1, "09:00", "10:00", "Old room");
    await slot(restricted, 1, "07:00", "08:00", null);
    await session(c, "2027-03-10");
    await session(c, "2027-03-11");
    const now = await school.timetable(s, { links: true });
    eq(now.classes.map((x) => x.room), ["Hall 2", null]);
    eq(now.usual, []);
    const later = await school.timetable(s, { day: "2027-03-24", links: true });
    eq(later.classes, []);
    eq(later.usual.map((u) => [u.date, u.courseName, u.startsAt, u.room]), [
      ["2027-03-22", "Still on the timetable", "07:00", null],
      ["2027-03-24", "Roomed", "16:00", "Hall 2"],
      ["2027-03-26", "Roomed", "09:00", "Lab"],
    ]);
    // Nothing is guessed for a week that is over.
    eq((await school.timetable(s, { day: "2027-02-24", links: true })).usual, []);
  });
});

describe("access windows", () => {
  test("a class left by a later promotion stays current until the day before it takes effect", async () => {
    const s = await newStudent();
    const promoted = await newCourse("Promoted from");
    const finished = await newCourse("Finished");
    await enrol(promoted, s, { status: "completed", reason: "promoted", ends: "2027-03-12" });
    await enrol(finished, s, { status: "completed", reason: "course_ended", ends: "2027-03-12" });
    await slot(promoted, 3, "16:00", "18:00", null);
    await slot(promoted, 5, "16:00", "18:00", null);
    await session(promoted, "2027-03-11");
    await session(promoted, "2027-03-12");
    await session(finished, "2027-03-11");
    eq(names((await school.timetable(s, { links: false })).classes), ["2027-03-11 Promoted from"]);
    eq((await school.courses(s)).courses.map((c) => [c.courseName, c.current, c.times.length]), [["Finished", false, 0], ["Promoted from", true, 2]]);
    eq((await school.home(s, { links: false })).activeCourses, 1);
    const before = at;
    at = new Date("2027-03-12T10:00:00Z");
    try {
      eq((await school.courses(s)).courses.map((c) => c.current), [false, false]);
    } finally {
      at = before;
    }
  });

  test("the usual times are only those inside the access window", async () => {
    const s = await newStudent();
    const ending = await newCourse("Ending");
    const starting = await newCourse("Starting");
    // The week of 22 March: access ends on the Wednesday (that day excluded), and starts on the Wednesday.
    await enrol(ending, s, { ends: "2027-03-24" });
    await enrol(starting, s, { starts: "2027-03-24" });
    for (const c of [ending, starting]) for (const day of [2, 3, 4]) await slot(c, day, c === ending ? "09:00" : "16:00", "19:00", null);
    eq(names((await school.timetable(s, { day: "2027-03-22", links: false })).usual), ["2027-03-23 Ending", "2027-03-24 Starting", "2027-03-25 Starting"]);
  });
});

describe("courses", () => {
  test("current and past, why access is withheld, teachers with the primary first, weekly times", async () => {
    const s = await newStudent();
    const a = await newCourse("A current");
    const b = await newCourse("B owing");
    const c = await newCourse("C done");
    const d = await newCourse("D window over");
    await enrol(a, s);
    await enrol(b, s, { access: "restricted" });
    await enrol(c, s, { status: "completed" });
    await enrol(d, s, { ends: "2027-03-10" });
    const t1 = await id(`INSERT INTO lecturer (full_name) VALUES ('Zed Primary')`);
    const t2 = await id(`INSERT INTO lecturer (full_name) VALUES ('Amy Helper')`);
    await q(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,false,50), ($1,$3,true,50)`, [a, t2, t1]);
    await slot(a, 2, "08:00", "09:00", "R1");
    await slot(c, 2, "10:00", "11:00", "R2");
    const list = (await school.courses(s)).courses;
    eq(list.map((x) => [x.courseName, x.current, x.blocked, x.times.length]), [
      ["A current", true, null, 1],
      ["B owing", true, "restricted", 0],
      ["C done", false, null, 0],
      ["D window over", false, null, 0],
    ]);
    eq(list[0]!.teachers, ["Zed Primary", "Amy Helper"]);
  });
});

describe("attendance and home", () => {
  test("the totals are of the classes listed, filtered by course and month; no staff note", async () => {
    const s = await newStudent();
    const other = await newStudent();
    const a = await newCourse("Algebra");
    const g = await newCourse("Geometry");
    await enrol(a, s);
    await enrol(g, s);
    await enrol(a, other);
    const x = await session(a, "2027-02-28");
    await mark(x, s, "absent");
    await mark(x, other, "present");
    await mark(await session(a, "2027-03-01"), s, "present");
    await mark(await session(g, "2027-03-02"), s, "late");
    await mark(await session(g, "2027-03-03"), s, "excused");
    await mark(await session(a, "2027-03-04", { status: "cancelled" }), s, "present");
    const all = await school.attendanceLog(s, {});
    eq(all.summary, { present: 1, late: 1, absent: 1, excused: 1, sessions: 4, rate: 66.7 });
    eq(all.classes.map((c) => c.date), ["2027-03-03", "2027-03-02", "2027-03-01", "2027-02-28"]);
    eq([all.months, all.courses.map((c) => c.name)], [["2027-03", "2027-02"], ["Algebra", "Geometry"]]);
    eq(JSON.stringify(all).includes("staff only note"), false);
    const march = await school.attendanceLog(s, { month: "2027-03", courseId: a });
    eq([march.summary.sessions, march.summary.present, march.classes.length, march.courses.length], [1, 1, 1, 2]);
    eq((await school.attendanceLog(s, { month: "2027-02" })).classes.map((c) => c.date), ["2027-02-28"]);
    await fails("invalid_input", () => school.attendanceLog(s, { month: "2027-13" }));
  });

  test("home: the next class not yet over, attendance, current courses and what is owed", async () => {
    const s = await newStudent();
    const c = await newCourse("Home course", { delivery: "online" });
    const old = await newCourse("Old course");
    await enrol(c, s);
    await enrol(old, s, { status: "completed" });
    await session(c, "2027-03-10", { from: "08:00", to: "09:00" });
    await session(c, "2027-03-10", { from: "15:00", to: "17:00", status: "cancelled" });
    await session(c, "2027-03-10", { from: "15:15", to: "16:00", mode: "online", url: "https://zoom.example/now" });
    const home = await school.home(s, { links: true });
    eq([home.nextClass?.startsAt, home.nextClass?.meetingUrl, home.activeCourses, home.outstanding, home.attendance.rate, home.today], ["15:15", "https://zoom.example/now", 1, "0.00", null, "2027-03-10"]);
    eq((await school.home(s, { links: false })).nextClass?.meetingUrl, null);
    at = new Date("2027-03-10T10:40:00Z"); // 16:10 in Colombo
    eq((await school.home(s, { links: true })).nextClass, null);
    at = new Date("2027-03-10T10:00:00Z");
  });
});
