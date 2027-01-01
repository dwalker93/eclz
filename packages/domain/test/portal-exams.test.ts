/**
 * What the student and parent portals read about exams: which are listed, where each stands, who may start, when a score shows, and the pictures of a running paper.
 */
import { afterAll, describe, test } from "bun:test";
import { createExamService, createPortalExamService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const modules = (online: boolean) => q(`UPDATE organization SET timezone = 'UTC', enabled_modules = $1::jsonb`, [JSON.stringify({ parent_portal: true, online_exams: online })]);
await modules(true);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
let clock = new Date("2027-03-10T09:00:00Z");
const ex = createExamService(db, { now: () => clock });
const portal = createPortalExamService(db, { now: () => clock });
const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
let n = 0;
const newCourse = (name: string) => id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, b1, name]);
const newStudent = () => id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,'Pupil','2014-05-01')`, [`E${++n}`]);
const enrol = (course: string, student: string, o: { status?: string; starts?: string; ends?: string | null; access?: string; reason?: string | null } = {}) =>
  q(`INSERT INTO enrollment (course_id, student_id, status, access_starts_on, access_ends_on, access_status, end_reason) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
    course, student, o.status ?? "active", o.starts ?? "2027-01-01", o.ends ?? null, o.access ?? "active", o.reason ?? null,
  ]);

async function online(title: string, courses: string[], o: { opens?: string; closes?: string; visibility?: "immediate" | "after_release"; attempts?: number; limit?: number; image?: string; publish?: boolean } = {}) {
  const e = await ex.createExam({
    lecturerId: lec,
    title,
    mode: "online_mcq",
    courseIds: courses,
    opensAt: new Date(o.opens ?? "2027-03-10T08:00:00Z"),
    closesAt: new Date(o.closes ?? "2027-03-10T12:00:00Z"),
    maxAttempts: o.attempts ?? 1,
    resultsVisibility: o.visibility ?? "after_release",
    ...(o.limit ? { timeLimitMinutes: o.limit } : {}),
  });
  const made = await ex.createQuestion({ actor: null, lecturerId: lec, body: "Q", defaultMarks: 2, ...(o.image ? { imageFileId: o.image } : {}), options: [{ body: "right", isCorrect: true }, { body: "wrong", isCorrect: false }] });
  await ex.setQuestions({ examId: e.id, questions: [{ questionId: made.id }] });
  if (o.publish !== false) await ex.publishExam({ examId: e.id });
  return e.id;
}
async function paper(title: string, courses: string[], date: string) {
  const e = await ex.createExam({ lecturerId: lec, title, mode: "paper", courseIds: courses, examDate: date, maxMarks: 50 });
  await ex.publishExam({ examId: e.id });
  return e.id;
}
const listed = async (s: string) => (await portal.list(s)).exams;
const brief = async (s: string) => (await listed(s)).map((e) => [e.title, e.state]);

describe("which exams are listed", () => {
  test("those of the courses the student was in on the day, without drafts", async () => {
    const s = await newStudent();
    const mine = await newCourse("Mine");
    const other = await newCourse("Other");
    const left = await newCourse("Left");
    const late = await newCourse("Joined later");
    await enrol(mine, s);
    await enrol(left, s, { status: "dropped", ends: "2027-03-01", reason: "dropped" });
    await enrol(late, s, { starts: "2027-03-05" });
    await online("Open", [mine, other]);
    await online("Soon", [mine], { opens: "2027-03-12T08:00:00Z", closes: "2027-03-12T12:00:00Z" });
    await online("Draft", [mine], { publish: false });
    await online("Not mine", [other]);
    await paper("Before leaving", [left], "2027-02-20");
    await paper("After leaving", [left], "2027-03-01");
    await paper("Before joining", [late], "2027-03-04");
    await paper("After joining", [late], "2027-03-05");
    await paper("Today", [mine], "2027-03-10");
    await paper("Yesterday", [mine], "2027-03-09");
    eq(await brief(s), [["Soon", "upcoming"], ["Open", "open"], ["Today", "upcoming"], ["Yesterday", "past"], ["After joining", "past"], ["Before leaving", "past"]]);
    const open = (await listed(s)).find((e) => e.title === "Open")!;
    // Only the course the student is in is named, and nothing of the questions is given.
    eq([open.courses, open.questionCount, open.maxMarks, open.attemptsUsed, open.blocked, open.result], [["Mine"], 1, "2.00", 0, null, null]);
    eq(JSON.stringify(await portal.list(s)).includes("right"), false);
    await fails("not_found", () => portal.list("00000000-0000-0000-0000-000000000000"));
  });

  test("one already sat or marked stays listed after the student leaves", async () => {
    const s = await newStudent();
    const c = await newCourse("Sat then left");
    await enrol(c, s);
    const sat = await online("Sat", [c], { visibility: "immediate" });
    const { paper: p } = await ex.startAttempt({ examId: sat, studentId: s });
    await ex.submitAttempt({ attemptId: p.attemptId, studentId: s });
    await q(`UPDATE enrollment SET status = 'dropped', access_ends_on = '2027-03-10', end_reason = 'dropped' WHERE student_id = $1`, [s]);
    eq(await brief(s), [["Sat", "past"]]);
  });
});

describe("who may start", () => {
  test("says why not: fees, not started, a student who is not active", async () => {
    const owing = await newStudent();
    const c = await newCourse("Fees");
    await enrol(c, owing, { access: "restricted" });
    const exam = await online("Gate", [c]);
    eq((await listed(owing)).map((e) => [e.state, e.blocked]), [["open", "restricted"]]);
    await fails("student_not_eligible", () => ex.startAttempt({ examId: exam, studentId: owing }));

    const inactive = await newStudent();
    await enrol(c, inactive);
    await q(`UPDATE student SET status = 'alumni' WHERE id = $1`, [inactive]);
    eq((await listed(inactive)).map((e) => e.blocked), ["inactive"]);

    const future = await newStudent();
    const c2 = await newCourse("Starts tomorrow");
    await enrol(c2, future, { starts: "2027-03-11" });
    await online("Across two days", [c2], { closes: "2027-03-11T12:00:00Z" });
    eq((await listed(future)).map((e) => e.blocked), ["not_started"]);
  });

  test("a running attempt is in progress until time runs out, when it is ended and graded", async () => {
    const s = await newStudent();
    const c = await newCourse("Timed");
    await enrol(c, s);
    const exam = await online("Timed", [c], { limit: 30, attempts: 2, visibility: "immediate" });
    await ex.startAttempt({ examId: exam, studentId: s });
    eq((await listed(s)).map((e) => [e.state, e.attemptsUsed]), [["in_progress", 1]]);
    clock = new Date("2027-03-10T09:30:00Z");
    try {
      // Another attempt is left.
      eq((await listed(s)).map((e) => [e.state, e.attemptsUsed, e.result?.marks, e.result?.provisional]), [["open", 1, "0.00", true]]);
      eq((await q(`SELECT status FROM exam_attempt WHERE student_id = $1`, [s])).map((r) => r.status), ["expired"]);
    } finally {
      clock = new Date("2027-03-10T09:00:00Z");
    }
  });

  test("with no attempt left the exam is past", async () => {
    const s = await newStudent();
    const c = await newCourse("Once");
    await enrol(c, s);
    const exam = await online("Once", [c]);
    const { paper: p } = await ex.startAttempt({ examId: exam, studentId: s });
    await ex.submitAttempt({ attemptId: p.attemptId, studentId: s });
    eq((await listed(s)).map((e) => [e.state, e.result]), [["past", null]]);
  });
});

describe("results", () => {
  test("after-release scores show only once released, with the grade and remarks", async () => {
    const s = await newStudent();
    const c = await newCourse("Release");
    await enrol(c, s);
    const exam = await paper("Term paper", [c], "2027-03-09");
    await ex.enterMarks({ examId: exam, actor: null, entries: [{ studentId: s, marks: 41, grade: "A", remarks: "Well done" }] });
    eq((await listed(s)).map((e) => [e.state, e.result]), [["past", null]]);
    await ex.closeExam({ examId: exam });
    await ex.releaseResults({ examId: exam });
    eq((await listed(s))[0]!.result, { marks: "41.00", grade: "A", remarks: "Well done", provisional: false });
  });

  test("a paper exam still to come stays upcoming while its marks are unreleased", async () => {
    const s = await newStudent();
    const c = await newCourse("Early marks");
    await enrol(c, s);
    const exam = await paper("Next term paper", [c], "2027-03-12");
    await ex.enterMarks({ examId: exam, actor: null, entries: [{ studentId: s, marks: 20 }] });
    eq((await listed(s)).map((e) => [e.state, e.result]), [["upcoming", null]]);
  });

  test("with online exams off, a paper and a shown score stay and nothing can be started", async () => {
    const s = await newStudent();
    const c = await newCourse("Switched off");
    await enrol(c, s);
    const shown = await online("Shown", [c], { visibility: "immediate", attempts: 2 });
    const { paper: p } = await ex.startAttempt({ examId: shown, studentId: s });
    await ex.submitAttempt({ attemptId: p.attemptId, studentId: s });
    await online("Hidden", [c]);
    await paper("Still here", [c], "2027-03-20");
    await modules(false);
    try {
      eq(await brief(s), [["Still here", "upcoming"], ["Shown", "past"]]);
    } finally {
      await modules(true);
    }
  });
});

describe("question pictures", () => {
  test("only the student's own running attempt, inside its time and with access", async () => {
    const s = await newStudent();
    const stranger = await newStudent();
    const c = await newCourse("Pictures");
    await enrol(c, s);
    await enrol(c, stranger);
    const uploader = await id(`INSERT INTO "user" (email) VALUES ('pics@example.com')`);
    const image = await id(`INSERT INTO file (uploaded_by, storage_key, mime_type, size_bytes) VALUES ($1,'files/question_image/a','image/png',10)`, [uploader]);
    const exam = await online("Pictured", [c], { image, limit: 30 });
    const { paper: p } = await ex.startAttempt({ examId: exam, studentId: s });
    const ask = (studentId: string, examQuestionId = p.questions[0]!.examQuestionId) => portal.questionImage({ studentId, attemptId: p.attemptId, examQuestionId });
    eq(await ask(s), image);
    await fails("not_found", () => ask(stranger));
    await fails("not_found", () => ask(s, "00000000-0000-0000-0000-000000000000"));
    await q(`UPDATE enrollment SET access_status = 'restricted' WHERE student_id = $1`, [s]);
    await fails("not_found", () => ask(s));
    await q(`UPDATE enrollment SET access_status = 'active' WHERE student_id = $1`, [s]);
    await modules(false);
    await fails("module_disabled", () => ask(s));
    await modules(true);
    clock = new Date("2027-03-10T09:30:00Z");
    try {
      await fails("not_found", () => ask(s));
    } finally {
      clock = new Date("2027-03-10T09:00:00Z");
    }
    await ex.submitAttempt({ attemptId: p.attemptId, studentId: s });
    await fails("not_found", () => ask(s));
  });
});
