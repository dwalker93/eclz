/**
 * The admin exam reads: the register with its counts and scope, one exam (live questions in a draft, the frozen snapshot after publish) and the
 * question picker. Who sees what follows the caller's `ExamViewer` (I2).
 */
import { afterAll, describe, test } from "bun:test";
import { createExamAdminService, createExamService, type ExamViewer } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = '{"parent_portal": true, "online_exams": true}'::jsonb`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
let clock = new Date("2027-03-10T07:00:00Z");
const ex = createExamService(db, { now: () => clock });
const reads = createExamAdminService(db);

const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const lec2 = await id(`INSERT INTO lecturer (full_name) VALUES ('Mrs Other')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
let n = 0;
const newCourse = (branch: string, name?: string) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, branch, name ?? `Class ${++n}`]);
async function enrol(course: string) {
  const userId = await id(`INSERT INTO "user" (email) VALUES ($1)`, [`x${++n}@example.com`]);
  const studentId = await id(`INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2014-05-01')`, [userId, `X${++n}`, `Student ${n}`]);
  await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [course, studentId]);
  return studentId;
}
const mcq = (body: string, lecturerId = lec) =>
  ex.createQuestion({ actor: null, lecturerId, body, defaultMarks: 2, explanation: "because", options: ["Alpha", "Beta", "Gamma"].map((b, i) => ({ body: b, isCorrect: i === 0 })) });
const online = (title: string, courseIds: string[], lecturerId = lec) =>
  ex.createExam({ lecturerId, title, mode: "online_mcq", courseIds, opensAt: new Date("2027-03-10T08:00:00Z"), closesAt: new Date("2027-03-10T12:00:00Z"), maxAttempts: 2 });
const paper = (title: string, courseIds: string[], lecturerId = lec) => ex.createExam({ lecturerId, title, mode: "paper", courseIds, examDate: "2027-03-20", maxMarks: 50 });

const all: ExamViewer = { all: true, branchIds: [], lecturerId: null };
const staffOf = (...branchIds: string[]): ExamViewer => ({ all: false, branchIds, lecturerId: null });
const owner = (lecturerId: string): ExamViewer => ({ all: false, branchIds: [], lecturerId });
const nobody: ExamViewer = { all: false, branchIds: [], lecturerId: null };
const titles = async (input: Parameters<typeof reads.list>[0]) => (await reads.list(input)).exams.map((e) => e.title).sort();

const c1 = await newCourse(b1, "Maths A");
const c2 = await newCourse(b2, "Maths K");
const draftOnline = await online("Alpha draft", [c1]);
const q1 = await mcq("Capital of France?");
const q2 = await mcq("2 + 2?");
await ex.setQuestions({ examId: draftOnline.id, questions: [{ questionId: q1.id }, { questionId: q2.id, marks: 3 }] });
const published = await online("Beta published", [c1, c2]);
await ex.setQuestions({ examId: published.id, questions: [{ questionId: q1.id }] });
await ex.publishExam({ examId: published.id });
const paperK = await paper("Gamma paper 100%", [c2], lec2);
await ex.publishExam({ examId: paperK.id });
const closed = await paper("Delta closed", [c1]);
await ex.publishExam({ examId: closed.id });
await ex.closeExam({ examId: closed.id });

describe("list", () => {
  test("a viewer of all branches sees every exam, with counts by standing", async () => {
    const r = await reads.list({ viewer: all });
    eq(r.total, 4, "total");
    eq(r.counts, { draft: 1, published: 2, closed: 1 }, "counts");
    eq(r.exams.map((e) => e.title).sort(), ["Alpha draft", "Beta published", "Delta closed", "Gamma paper 100%"], "titles");
  });

  test("the status filter narrows the rows and the total, never the counts", async () => {
    const r = await reads.list({ viewer: all, status: "published" });
    eq([r.total, r.exams.map((e) => e.title).sort()], [2, ["Beta published", "Gamma paper 100%"]], "rows");
    eq(r.counts, { draft: 1, published: 2, closed: 1 }, "counts");
  });

  test("each row carries its lecturer, courses with branches, and question count", async () => {
    const r = await reads.list({ viewer: all, search: "Beta" });
    const e = r.exams[0]!;
    eq([e.lecturerName, e.questionCount], ["Mr Silva", 1], "lecturer, questions");
    eq(e.courses.map((c) => [c.name, c.branchName]).sort(), [["Maths A", "Main"], ["Maths K", "Kandy"]].sort(), "courses");
  });

  test("search is on the title, and % and _ are plain characters", async () => {
    eq(await titles({ viewer: all, search: "DRAFT" }), ["Alpha draft"], "case");
    eq(await titles({ viewer: all, search: "100%" }), ["Gamma paper 100%"], "percent");
    eq(await titles({ viewer: all, search: "%" }), ["Gamma paper 100%"], "bare percent");
    eq(await titles({ viewer: all, search: "_" }), [], "underscore");
    eq(await titles({ viewer: all, search: "  " }), ["Alpha draft", "Beta published", "Delta closed", "Gamma paper 100%"], "blank");
  });

  test("mode, course and branch filters", async () => {
    eq(await titles({ viewer: all, mode: "paper" }), ["Delta closed", "Gamma paper 100%"], "mode");
    eq(await titles({ viewer: all, courseId: c2 }), ["Beta published", "Gamma paper 100%"], "course");
    eq(await titles({ viewer: all, branchId: b2 }), ["Beta published", "Gamma paper 100%"], "branch");
    eq(await titles({ viewer: all, branchId: b1, mode: "paper" }), ["Delta closed"], "branch and mode");
  });

  test("started leaves out the drafts, and the counts follow", async () => {
    const r = await reads.list({ viewer: all, started: true });
    eq([r.total, r.exams.map((e) => e.status).sort(), r.counts], [3, ["closed", "published", "published"], { draft: 0, published: 2, closed: 1 }], "started");
    eq(await titles({ viewer: all, started: false }), ["Alpha draft", "Beta published", "Delta closed", "Gamma paper 100%"], "off");
  });

  test("the counts follow the other filters", async () => {
    eq((await reads.list({ viewer: all, mode: "paper" })).counts, { draft: 0, published: 1, closed: 1 }, "paper only");
  });

  test("pages are stable and the total is the whole list", async () => {
    const first = await reads.list({ viewer: all, limit: 3, offset: 0 });
    const second = await reads.list({ viewer: all, limit: 3, offset: 3 });
    eq([first.exams.length, second.exams.length, first.total, second.total], [3, 1, 4, 4], "sizes");
    eq(new Set([...first.exams, ...second.exams].map((e) => e.id)).size, 4, "no repeats");
  });

  test("branch staff see the exams attached to a course in their branch, and no others", async () => {
    eq(await titles({ viewer: staffOf(b2) }), ["Beta published", "Gamma paper 100%"], "kandy");
    eq(await titles({ viewer: staffOf(b1) }), ["Alpha draft", "Beta published", "Delta closed"], "main");
    eq((await reads.list({ viewer: staffOf(b2) })).counts, { draft: 0, published: 2, closed: 0 }, "counts in scope");
    // an exam attached to courses in two branches shows once
    eq((await reads.list({ viewer: staffOf(b1, b2) })).total, 4, "both branches");
  });

  test("an owning lecturer sees their own exams in any branch", async () => {
    eq(await titles({ viewer: owner(lec) }), ["Alpha draft", "Beta published", "Delta closed"], "silva");
    eq(await titles({ viewer: owner(lec2) }), ["Gamma paper 100%"], "other");
    eq(await titles({ viewer: { all: false, branchIds: [b2], lecturerId: lec } }), ["Alpha draft", "Beta published", "Delta closed", "Gamma paper 100%"], "owner and branch staff");
  });

  test("a branch filter cannot reach past the viewer's scope", async () => {
    eq(await titles({ viewer: staffOf(b2), branchId: b1 }), ["Beta published"], "only the exam also attached in kandy");
  });

  test("a viewer with no standing sees nothing", async () => {
    eq(await reads.list({ viewer: nobody }), { exams: [], total: 0, counts: { draft: 0, published: 0, closed: 0 } }, "empty");
  });
});

describe("detail", () => {
  test("a draft shows its live questions, with the right answers and the marks given to each", async () => {
    const d = await reads.detail({ id: draftOnline.id, viewer: all });
    eq(d.exam.title, "Alpha draft", "title");
    eq(d.questions.map((x) => [x.position, x.body, x.marks, x.frozen]), [[1, "Capital of France?", "2.00", false], [2, "2 + 2?", "3.00", false]], "questions");
    eq(d.questions[0]!.options.map((o) => [o.key, o.body, o.isCorrect]), [["A", "Alpha", true], ["B", "Beta", false], ["C", "Gamma", false]], "options");
    eq(d.settings.maxAttempts, 2, "settings");
  });

  test("a published exam shows the frozen snapshot, not what the bank says now", async () => {
    await q(`UPDATE question SET body = 'Edited later' WHERE id = $1`, [q1.id]);
    const d = await reads.detail({ id: published.id, viewer: all });
    eq(d.questions.map((x) => [x.body, x.frozen]), [["Capital of France?", true]], "snapshot");
    eq(d.exam.maxMarks, "2.00", "total fixed at publish");
    await q(`UPDATE question SET body = 'Capital of France?' WHERE id = $1`, [q1.id]);
  });

  test("a paper exam has no questions", async () => {
    eq((await reads.detail({ id: paperK.id, viewer: all })).questions, [], "none");
  });

  test("an exam the viewer may not see is not found, not forbidden", async () => {
    await fails("not_found", () => reads.detail({ id: paperK.id, viewer: staffOf(b1) }));
    await fails("not_found", () => reads.detail({ id: published.id, viewer: nobody }));
    await fails("not_found", () => reads.detail({ id: "00000000-0000-0000-0000-000000000000", viewer: all }));
  });

  test("attempts and results are counted only where the viewer may see them", async () => {
    clock = new Date("2027-03-10T09:00:00Z");
    const sMain = await enrol(c1);
    const sKandy = await enrol(c2);
    for (const s of [sMain, sKandy]) {
      const a = await ex.startAttempt({ examId: published.id, studentId: s });
      await ex.submitAttempt({ attemptId: a.paper.attemptId, studentId: s });
    }
    const everything = await reads.detail({ id: published.id, viewer: all });
    eq([everything.attempts.total, everything.attempts.students, everything.attempts.submitted, everything.results.count], [2, 2, 2, 2], "all");
    const kandy = await reads.detail({ id: published.id, viewer: staffOf(b2) });
    eq([kandy.attempts.total, kandy.attempts.students, kandy.results.count], [1, 1, 1], "kandy staff");
    const main = await reads.detail({ id: published.id, viewer: staffOf(b1) });
    eq([main.attempts.total, main.results.count], [1, 1], "main staff");
    const own = await reads.detail({ id: published.id, viewer: owner(lec) });
    eq([own.attempts.total, own.results.count], [2, 2], "the owner sees both");
    const stranger = await reads.detail({ id: published.id, viewer: { all: false, branchIds: [b1], lecturerId: lec2 } });
    eq([stranger.attempts.total, stranger.results.count], [1, 1], "a lecturer who does not own the exam is scoped like staff");
    eq([everything.results.released, everything.results.average === null, everything.results.highest === null], [0, false, false], "unreleased, with figures");
  });

  test("an exam with nothing taken shows zeroes and no average", async () => {
    const d = await reads.detail({ id: closed.id, viewer: all });
    eq(d.attempts, { total: 0, students: 0, inProgress: 0, submitted: 0, expired: 0 }, "attempts");
    eq(d.results, { count: 0, released: 0, average: null, highest: null }, "results");
  });
});

describe("questions", () => {
  test("lists one lecturer's questions with their option counts, newest first", async () => {
    const r = await reads.questions({ lecturerId: lec });
    eq(r.total, 2, "total");
    eq(r.questions.map((x) => [x.body, x.optionCount, x.defaultMarks]).sort(), [["2 + 2?", 3, "2.00"], ["Capital of France?", 3, "2.00"]].sort(), "rows");
  });

  test("never another lecturer's, and search treats % as a plain character", async () => {
    await mcq("Other lecturer 50% off", lec2);
    eq((await reads.questions({ lecturerId: lec2 })).total, 1, "other");
    eq((await reads.questions({ lecturerId: lec, search: "%" })).total, 0, "percent finds nothing of lec");
    eq((await reads.questions({ lecturerId: lec2, search: "%" })).total, 1, "percent finds the literal one");
    eq((await reads.questions({ lecturerId: lec, search: "france" })).questions.length, 1, "case");
  });

  test("one page is at most 100 questions, whatever is asked", async () => {
    const bulk = await id(`INSERT INTO lecturer (full_name) VALUES ('Bulk Lecturer')`);
    await q(`INSERT INTO question (lecturer_id, body, default_marks) SELECT $1, 'Bulk ' || g, 1 FROM generate_series(1, 101) g`, [bulk]);
    const r = await reads.questions({ lecturerId: bulk, limit: 1000 });
    eq([r.questions.length, r.total], [100, 101], "cap");
    eq((await reads.questions({ lecturerId: bulk })).questions.length, 50, "default");
  });

  test("pages", async () => {
    const one = await reads.questions({ lecturerId: lec, limit: 1, offset: 1 });
    eq([one.questions.length, one.total], [1, 2], "second page");
  });
});

describe("a long register", () => {
  test("one page is at most 100 exams, whatever is asked, and the total is all of them", async () => {
    const bulk = await id(`INSERT INTO lecturer (full_name) VALUES ('Register Lecturer')`);
    await q(
      `INSERT INTO exam (lecturer_id, title, mode, status, exam_date, max_marks) SELECT $1, 'Register ' || g, 'paper', 'draft', '2027-03-20', 50 FROM generate_series(1, 101) g`,
      [bulk]
    );
    const r = await reads.list({ viewer: owner(bulk), limit: 1000 });
    eq([r.exams.length, r.total], [100, 101], "cap");
    eq((await reads.list({ viewer: owner(bulk) })).exams.length, 20, "default");
  });
});

describe("the question bank register", () => {
  const bankLec = owner(lec);
  test("viewers of all branches see every lecturer's questions, with option and exam counts", async () => {
    const r = await reads.bank({ viewer: all, lecturerId: lec, limit: 100 });
    const mine = r.questions;
    eq(mine.find((x) => x.id === q1.id)?.usedInExams, 2, "q1 is in the draft and the published exam");
    eq(mine.find((x) => x.id === q2.id)?.usedInExams, 1, "q2 is in the draft only");
    eq(mine.find((x) => x.id === q1.id)?.optionCount, 3, "options");
    eq(mine.find((x) => x.id === q1.id)?.lecturerName, "Mr Silva", "lecturer name");
  });

  test("an owning lecturer sees only their own, even when asking for another lecturer", async () => {
    const own = await reads.bank({ viewer: bankLec });
    eq(own.questions.every((x) => x.lecturerId === lec), true, "own only");
    const other = await reads.bank({ viewer: bankLec, lecturerId: lec2 });
    eq([other.total, other.questions.length], [0, 0], "no one else's");
  });

  test("branch-only staff and viewers with no standing see none", async () => {
    eq((await reads.bank({ viewer: staffOf(b1) })).total, 0, "branch staff");
    eq((await reads.bank({ viewer: nobody })).total, 0, "nobody");
  });

  test("search reaches the question text and the option text, and % is a plain character", async () => {
    eq((await reads.bank({ viewer: all, search: "france" })).questions.map((x) => x.id), [q1.id], "question text");
    const withOption = await mcq("Unrelated stem");
    eq((await reads.bank({ viewer: all, search: "gamma", lecturerId: lec })).questions.some((x) => x.id === withOption.id), true, "option text");
    const pct = await reads.bank({ viewer: all, search: "%" });
    eq(pct.questions.every((x) => x.body.includes("%")), true, "percent is literal");
  });

  test("the lecturer filter and paging", async () => {
    const other = await mcq("Another lecturer's question", lec2);
    const f = await reads.bank({ viewer: all, lecturerId: lec2 });
    eq([f.questions.every((x) => x.lecturerId === lec2), f.questions.some((x) => x.id === other.id)], [true, true], "filter");
    const first = await reads.bank({ viewer: all, limit: 1, offset: 0 });
    const second = await reads.bank({ viewer: all, limit: 1, offset: 1 });
    eq([first.questions.length, second.questions.length, first.total > 1], [1, 1, true], "page sizes");
    eq(first.questions[0]!.id === second.questions[0]!.id, false, "the second page is the next row");
    eq((await reads.bank({ viewer: all, offset: 1000 })).questions.length, 0, "past the end");
  });

  test("one page is at most 100 questions, whatever is asked, and 20 by default", async () => {
    eq((await reads.bank({ viewer: all, limit: 1000 })).questions.length, 100, "cap");
    eq((await reads.bank({ viewer: all })).questions.length, 20, "default");
  });

  test("one question shows its options with the right one marked and the exams that hold it, frozen or not", async () => {
    const d = await reads.bankQuestion({ id: q1.id, viewer: all });
    eq(d.question.options.map((o) => [o.key, o.body, o.isCorrect]), [["A", "Alpha", true], ["B", "Beta", false], ["C", "Gamma", false]], "options");
    eq(d.question.explanation, "because", "explanation");
    eq(d.exams.map((e) => [e.title, e.status, e.frozen]).sort(), [["Alpha draft", "draft", false], ["Beta published", "published", true]], "exams");
  });

  test("a question the viewer may not see is not found", async () => {
    await fails("not_found", () => reads.bankQuestion({ id: q1.id, viewer: staffOf(b1) }));
    await fails("not_found", () => reads.bankQuestion({ id: q1.id, viewer: owner(lec2) }));
    await fails("not_found", () => reads.bankQuestion({ id: q1.id, viewer: nobody }));
    eq((await reads.bankQuestion({ id: q1.id, viewer: bankLec })).question.id, q1.id, "the owner");
  });
});
