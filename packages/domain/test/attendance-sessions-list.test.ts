/**
 * The sessions list and the pickers of the admin attendance screen: tabs and their counts, how each roster stands, scope, filters, paging, the
 * organization's day, and what a caller may create.
 */
import { afterAll, describe, test } from "bun:test";
import { createAttendanceService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC'`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const NOW = new Date("2027-03-10T10:00:00Z");
const att = createAttendanceService(db, { now: () => NOW });
const staff = await id(`INSERT INTO "user" (email) VALUES ('marker@example.com')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);

let n = 0;
const newCourse = (opts: { name?: string; branch?: string; attendance?: boolean; status?: string } = {}) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode, status) VALUES ($1,$2,$3,'class','scheduled',$4,'physical',$5)`, [
    subj, opts.branch ?? b1, opts.name ?? `Class ${++n}`, opts.attendance ?? true, opts.status ?? "active",
  ]);
async function newStudent(courseId: string, opts: { starts?: string; ends?: string | null; status?: string; intake?: string | null } = {}) {
  const userId = await id(`INSERT INTO "user" (email) VALUES ($1)`, [`s${++n}@example.com`]);
  const studentId = await id(`INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2014-05-01')`, [userId, `A${++n}`, `Student ${String(n).padStart(3, "0")}`]);
  await q(`INSERT INTO enrollment (course_id, student_id, status, access_starts_on, access_ends_on, intake_id) VALUES ($1,$2,$3,$4,$5,$6)`, [
    courseId, studentId, opts.status ?? "active", opts.starts ?? "2027-01-01", opts.ends ?? null, opts.intake ?? null,
  ]);
  return studentId;
}
const session = (courseId: string, date: string, startsAt = "16:00", extra: { intakeId?: string; topic?: string } = {}) =>
  att.createSession({ courseId, sessionDate: date, startsAt, endsAt: "23:30", ...extra });
const list = (over: Partial<Parameters<typeof att.listSessions>[0]> = {}) =>
  att.listSessions({ scope: "all", markScope: "all", tab: "upcoming", ...over });
const ids = (r: { sessions: { id: string }[] }) => r.sessions.map((s) => s.id);

describe("tabs and counts", () => {
  test("today, upcoming, past and cancelled hold their own sessions; counts ignore the tab", async () => {
    const c = await newCourse({ name: "Tabs course" });
    const today = await session(c, "2027-03-10");
    const up1 = await session(c, "2027-03-11");
    const up2 = await session(c, "2027-03-20");
    const past1 = await session(c, "2027-03-09");
    const past2 = await session(c, "2027-03-01");
    const past3 = await session(c, "2027-02-20");
    const gone = await session(c, "2027-03-15");
    await att.cancelSession({ sessionId: gone.id });
    const goneToday = await session(c, "2027-03-10", "07:00");
    await att.cancelSession({ sessionId: goneToday.id });
    const f = { courseId: c };
    const r = await list({ ...f, tab: "upcoming" });
    eq(r.counts, { today: 1, upcoming: 2, past: 3, cancelled: 2 }, "counts");
    eq(ids(r), [up1.id, up2.id], "upcoming runs soonest first and leaves cancelled out");
    eq(r.total, 2, "total is the tab's count");
    eq(ids(await list({ ...f, tab: "today" })), [today.id], "today");
    eq(ids(await list({ ...f, tab: "past" })), [past1.id, past2.id, past3.id], "past runs latest first");
    const cancelled = await list({ ...f, tab: "cancelled" });
    eq(ids(cancelled), [gone.id, goneToday.id], "cancelled has its own tab, latest first");
    eq(cancelled.total, 2, "cancelled total");
  });

  test("two sessions on one day run in time order, with the id as the last tiebreak", async () => {
    const c = await newCourse();
    const late = await session(c, "2027-04-01", "18:00");
    const early = await session(c, "2027-04-01", "08:00");
    eq(ids(await list({ courseId: c })), [early.id, late.id], "upcoming soonest first");
    const p = await newCourse();
    const a = await session(p, "2027-01-01", "08:00");
    const b = await session(p, "2027-01-01", "18:00");
    eq(ids(await list({ courseId: p, tab: "past" })), [b.id, a.id], "past latest first");
  });

  test("an unknown tab is refused", async () => {
    await fails("invalid_input", () => list({ tab: "all" as never }));
  });
});

describe("how a roster stands", () => {
  test("expected, present, late, absent, excused and unmarked", async () => {
    const c = await newCourse();
    const s = await session(c, "2027-03-10");
    const [a, b, d, e, f] = [await newStudent(c), await newStudent(c), await newStudent(c), await newStudent(c), await newStudent(c)];
    await newStudent(c, { starts: "2027-03-11" }); // not yet in their window
    await newStudent(c, { ends: "2027-03-10" }); // window ended on the session day
    await newStudent(c, { status: "dropped" });
    await att.mark({ sessionId: s.id, actor: staff, entries: [
      { studentId: a, status: "present" },
      { studentId: b, status: "late" },
      { studentId: d, status: "absent" },
      { studentId: e, status: "excused" },
    ] });
    const row = (await list({ courseId: c, tab: "today" })).sessions[0]!;
    eq([row.expected, row.present, row.late, row.absent, row.excused, row.unmarked], [5, 1, 1, 1, 1, 1], "counts");
    eq(row.status, "held", "marking holds the session");
    void f;
  });

  test("a mark of a student who has since left the roster is not counted", async () => {
    const c = await newCourse();
    const s = await session(c, "2027-03-10");
    const stay = await newStudent(c);
    const leave = await newStudent(c);
    await att.mark({ sessionId: s.id, actor: staff, entries: [{ studentId: stay, status: "present" }, { studentId: leave, status: "present" }] });
    await q(`UPDATE enrollment SET status = 'dropped' WHERE student_id = $1`, [leave]);
    const row = (await list({ courseId: c, tab: "today" })).sessions[0]!;
    eq([row.expected, row.present, row.unmarked], [1, 1, 0], "the roster rule is the roster's, as getRoster shows it");
    const roster = await att.getRoster({ sessionId: s.id });
    eq(roster.students.length, row.expected, "the list agrees with the roster");
  });

  test("a session of one intake counts only that intake's students", async () => {
    const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled, delivery_mode) VALUES ($1,$2,$3,'program','scheduled',true,'physical')`, [subj, b1, `Program ${++n}`]);
    const i1 = await id(`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1,'I1','2027-01-01',10)`, [c]);
    const i2 = await id(`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1,'I2','2027-01-01',10)`, [c]);
    await newStudent(c, { intake: i1 });
    await newStudent(c, { intake: i1 });
    await newStudent(c, { intake: i2 });
    const mine = await session(c, "2027-05-03", "16:00", { intakeId: i1 });
    const all = await session(c, "2027-05-03", "19:00");
    const r = await list({ courseId: c });
    eq(r.sessions.find((x) => x.id === mine.id)!.expected, 2, "the intake's session");
    eq(r.sessions.find((x) => x.id === all.id)!.expected, 3, "a session with no intake takes every active enrolment");
  });

  test("a session nobody is enrolled in has an empty roster, not a missing one", async () => {
    const c = await newCourse();
    await session(c, "2027-06-01");
    const row = (await list({ courseId: c })).sessions[0]!;
    eq([row.expected, row.present, row.unmarked], [0, 0, 0], "zeros");
  });
});

describe("scope, filters and paging", () => {
  test("the caller sees only the branches of their attendance.read scope, and canMark follows attendance.mark", async () => {
    const c1 = await newCourse({ name: "Main course" });
    const c2 = await newCourse({ name: "Kandy course", branch: b2 });
    const s1 = await session(c1, "2027-07-01");
    const s2 = await session(c2, "2027-07-01");
    const both = await list({ courseId: undefined, from: "2027-07-01", to: "2027-07-01" });
    eq(ids(both).sort(), [s1.id, s2.id].sort(), "all branches");
    const main = await list({ scope: [b1], markScope: [b2], from: "2027-07-01", to: "2027-07-01" });
    eq(ids(main), [s1.id], "only the Main branch");
    eq(main.sessions[0]!.canMark, false, "reads Main, marks only Kandy");
    const kandy = await list({ scope: [b2], markScope: [b2], from: "2027-07-01", to: "2027-07-01" });
    eq(kandy.sessions[0]!.canMark, true, "marks in Kandy");
    eq((await list({ scope: "all", markScope: [], from: "2027-07-01", to: "2027-07-01" })).sessions.every((s) => !s.canMark), true, "no mark scope");
    const empty = await list({ scope: [] });
    eq([empty.sessions.length, empty.total, empty.counts], [0, 0, { today: 0, upcoming: 0, past: 0, cancelled: 0 }], "no branch, nothing");
    eq((await list({ scope: [b1], branchId: b2, from: "2027-07-01", to: "2027-07-01" })).sessions.length, 0, "a branch filter cannot widen the scope");
    eq(ids(await list({ branchId: b2, from: "2027-07-01", to: "2027-07-01" })), [s2.id], "the branch filter");
    eq(ids(await list({ courseId: c2, from: "2027-07-01", to: "2027-07-01" })), [s2.id], "the course filter");
    // Counts follow the scope too.
    const counts = (await list({ scope: [b1], courseId: c1 })).counts;
    eq(counts.upcoming >= 1, true, "scoped counts");
    eq((await list({ scope: [b1], courseId: c2 })).counts, { today: 0, upcoming: 0, past: 0, cancelled: 0 }, "a course outside the scope counts nothing");
  });

  test("search reads the course name and the topic; % and _ are plain characters", async () => {
    const c = await newCourse({ name: "Searchable 100% Algebra_X" });
    const other = await newCourse({ name: "Searchable 1000 AlgebraYX" });
    const s = await session(c, "2027-08-02", "16:00", { topic: "Fractions" });
    await session(other, "2027-08-02", "16:00", { topic: "Geometry" });
    const f = { from: "2027-08-02", to: "2027-08-02" };
    eq(ids(await list({ ...f, search: "100%" })), [s.id], "% matches itself only");
    eq(ids(await list({ ...f, search: "Algebra_X" })), [s.id], "_ matches itself only");
    eq(ids(await list({ ...f, search: "fractions" })), [s.id], "the topic, any case");
    eq((await list({ ...f, search: "  searchable  " })).sessions.length, 2, "trimmed");
    eq((await list({ ...f, search: "zzz" })).sessions.length, 0, "no match");
    eq((await list({ ...f, search: `${"x".repeat(150)}` })).sessions.length, 0, "a long term is cut, not refused");
    const long = await newCourse({ name: "y".repeat(100) });
    const ls = await session(long, "2027-08-02");
    eq(ids(await list({ ...f, search: `${"y".repeat(100)}zzz` })), [ls.id], "only the first 100 characters of a term count");
  });

  test("a date range keeps both ends, and an impossible day is refused", async () => {
    const c = await newCourse();
    const a = await session(c, "2027-09-01");
    const b = await session(c, "2027-09-02");
    const d = await session(c, "2027-09-03");
    eq(ids(await list({ courseId: c, from: "2027-09-02", to: "2027-09-02" })), [b.id], "one day");
    eq(ids(await list({ courseId: c, from: "2027-09-02" })), [b.id, d.id], "from only");
    eq(ids(await list({ courseId: c, to: "2027-09-02" })), [a.id, b.id], "to only");
    eq((await list({ courseId: c, from: "2027-09-03", to: "2027-09-01" })).sessions.length, 0, "a reversed range is empty");
    await fails("invalid_input", () => list({ from: "2027-02-30" }));
    await fails("invalid_input", () => list({ to: "next week" }));
  });

  test("paging: limit, offset, the total, and the caps", async () => {
    const c = await newCourse();
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await session(c, `2028-01-0${i + 1}`));
    const p1 = await list({ courseId: c, limit: 2 });
    const p2 = await list({ courseId: c, limit: 2, offset: 2 });
    const p3 = await list({ courseId: c, limit: 2, offset: 4 });
    eq([ids(p1), ids(p2), ids(p3)], [[made[0]!.id, made[1]!.id], [made[2]!.id, made[3]!.id], [made[4]!.id]], "pages");
    eq([p1.total, p2.total, p3.total], [5, 5, 5], "the total does not depend on the page");
    eq((await list({ courseId: c, limit: 0 })).sessions.length, 1, "a limit under 1 is 1");
    eq((await list({ courseId: c, limit: 9999 })).sessions.length, 5, "a limit over 100 is 100");
    eq((await list({ courseId: c, offset: -5, limit: 1 })).sessions[0]!.id, made[0]!.id, "a negative offset is 0");
    eq((await list({ courseId: c })).sessions.length, 5, "the default page holds them all here");
  });

  test("a page is capped at 100 rows", async () => {
    const c = await newCourse();
    await q(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at) SELECT $1, DATE '2029-01-01' + g, '10:00', '11:00' FROM generate_series(0, 109) g`, [c]);
    const r = await list({ courseId: c, limit: 500 });
    eq([r.sessions.length, r.total], [100, 110], "capped");
  });
});

describe("the organization's day", () => {
  test("which tab a session is on follows the organization's time zone", async () => {
    const c = await newCourse();
    const s = await session(c, "2030-03-11");
    // 20:00 UTC on the 10th is 01:30 on the 11th in Colombo.
    const late = createAttendanceService(db, { now: () => new Date("2030-03-10T20:00:00Z") });
    await q(`UPDATE organization SET timezone = 'UTC'`);
    eq(ids(await late.listSessions({ scope: "all", markScope: "all", tab: "upcoming", courseId: c })), [s.id], "in UTC the 11th is still ahead");
    await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
    eq(ids(await late.listSessions({ scope: "all", markScope: "all", tab: "today", courseId: c })), [s.id], "in Colombo the 11th is today");
    eq((await late.listSessions({ scope: "all", markScope: "all", tab: "upcoming", courseId: c })).sessions.length, 0, "and no longer upcoming");
    await q(`UPDATE organization SET timezone = 'UTC'`);
  });
});

describe("what the pickers offer", () => {
  test("branches and courses follow the read scope; history of a course switched off stays reachable", async () => {
    const on = await newCourse({ name: "Opt on" });
    const offWith = await newCourse({ name: "Opt off with history" });
    await session(offWith, "2027-10-01");
    await q(`UPDATE course SET attendance_enabled = false WHERE id = $1`, [offWith]);
    const offNone = await newCourse({ name: "Opt off none", attendance: false });
    const kandy = await newCourse({ name: "Opt kandy", branch: b2 });
    const all = await att.sessionOptions({ scope: "all", markScope: "all" });
    const byId = new Map(all.courses.map((x) => [x.id, x]));
    eq([byId.has(on), byId.has(offWith), byId.has(offNone), byId.has(kandy)], [true, true, false, true], "which courses");
    eq(byId.get(offWith)!.creatable, false, "no new session for a course with attendance off");
    eq(byId.get(on)!.creatable, true, "creatable");
    eq(all.branches.map((b) => b.name).sort(), ["Kandy", (await q(`SELECT name FROM branch WHERE id = $1`, [b1]))[0]!.name as string].sort(), "branches");
    const main = await att.sessionOptions({ scope: [b1], markScope: [b1] });
    eq(main.courses.some((x) => x.id === kandy), false, "a course outside the scope is not offered");
    eq(main.branches.map((b) => b.id), [b1], "branches follow the scope");
    eq((await att.sessionOptions({ scope: [], markScope: "all" })), { branches: [], courses: [], canCreate: false }, "no scope, nothing");
  });

  test("creatable needs the mark scope, attendance on, and a draft or active course", async () => {
    const draft = await newCourse({ name: "C draft", status: "draft" });
    const closed = await newCourse({ name: "C closed", status: "closed" });
    const archived = await newCourse({ name: "C archived", status: "archived" });
    const kandy = await newCourse({ name: "C kandy", branch: b2 });
    const o = await att.sessionOptions({ scope: "all", markScope: [b1] });
    const c = new Map(o.courses.map((x) => [x.id, x.creatable]));
    eq([c.get(draft), c.get(closed), c.get(archived), c.get(kandy)], [true, false, false, false], "creatable");
    eq(o.canCreate, true, "someone with a creatable course can create");
    const readOnly = await att.sessionOptions({ scope: "all", markScope: [] });
    eq([readOnly.canCreate, readOnly.courses.some((x) => x.creatable)], [false, false], "a reader with no mark scope creates nothing");
  });

  test("intakes come with their course", async () => {
    const c = await newCourse({ name: "With intakes" });
    const a = await id(`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1,'First','2027-01-01',10)`, [c]);
    const b = await id(`INSERT INTO intake (course_id, name, starts_on, capacity) VALUES ($1,'Second','2027-06-01',10)`, [c]);
    const course = (await att.sessionOptions({ scope: "all", markScope: "all" })).courses.find((x) => x.id === c)!;
    eq(course.intakes.map((i) => i.id), [a, b], "in start order");
    eq(course.intakes.map((i) => i.name), ["First", "Second"], "names");
  });
});
