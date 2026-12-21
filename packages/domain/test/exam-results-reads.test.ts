/**
 * The admin results reads: the roster of one exam (every enrolled student, with or without a result) and one student's result in full, both limited to
 * the branches the caller may see; and the branch scope of a hand override of a released online result.
 */
import { afterAll, describe, test } from "bun:test";
import { createExamAdminService, createExamService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

await q(`UPDATE organization SET timezone = 'UTC', enabled_modules = '{"parent_portal": true, "online_exams": true}'::jsonb`);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
let clock = new Date("2027-03-10T09:00:00Z");
const ex = createExamService(db, { now: () => clock });
const reads = createExamAdminService(db);

const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
let n = 0;
const newCourse = (branch: string, name: string) =>
  id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, branch, name]);
async function enrol(course: string, name: string, no: string) {
  const userId = await id(`INSERT INTO "user" (email) VALUES ($1)`, [`r${++n}@example.com`]);
  const studentId = await id(`INSERT INTO student (user_id, student_no, full_name, date_of_birth) VALUES ($1,$2,$3,'2014-05-01')`, [userId, no, name]);
  await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [course, studentId]);
  return studentId;
}

const c1 = await newCourse(b1, "Maths A");
const c2 = await newCourse(b2, "Maths K");
const ann = await enrol(c1, "Ann Perera", "S-001");
const bob = await enrol(c1, "Bob Silva", "S-002");
const cat = await enrol(c2, "Cat Fernando", "S-003");
const dan = await enrol(c1, "Dan 100% Jay", "S-004");

const question = await ex.createQuestion({
  actor: null,
  lecturerId: lec,
  body: "Capital of France?",
  defaultMarks: 2,
  explanation: "because",
  options: ["Paris", "Rome", "Oslo"].map((b, i) => ({ body: b, isCorrect: i === 0 })),
});
const online = await ex.createExam({
  lecturerId: lec,
  title: "Online one",
  mode: "online_mcq",
  courseIds: [c1, c2],
  opensAt: new Date("2027-03-10T08:00:00Z"),
  closesAt: new Date("2027-03-10T12:00:00Z"),
  maxAttempts: 2,
});
await ex.setQuestions({ examId: online.id, questions: [{ questionId: question.id }] });
await ex.publishExam({ examId: online.id });
const draft = await ex.createExam({ lecturerId: lec, title: "Still a draft", mode: "paper", courseIds: [c1], examDate: "2027-03-20", maxMarks: 50 });
const paper = await ex.createExam({ lecturerId: lec, title: "Paper one", mode: "paper", courseIds: [c1, c2], examDate: "2027-03-20", maxMarks: 50 });
await ex.publishExam({ examId: paper.id });

const examQuestionId = String((await q(`SELECT id FROM exam_question WHERE exam_id = $1`, [online.id]))[0]!.id);
async function attempt(studentId: string, key: string) {
  const s = await ex.startAttempt({ examId: online.id, studentId });
  const attemptId = s.paper.attemptId;
  await ex.saveAnswers({ attemptId, studentId, answers: [{ examQuestionId, selectedOptionKey: key }] });
  await ex.submitAttempt({ attemptId, studentId });
  return attemptId;
}
// Ann answers right, then wrong (the best attempt counts); Cat answers wrong; Bob and Dan never try.
await attempt(ann, "A");
await attempt(ann, "B");
await attempt(cat, "B");
await ex.enterMarks({ examId: paper.id, entries: [{ studentId: ann, marks: 40, grade: "A", remarks: "good" }, { studentId: cat, marks: 30 }], actor: null });

const registrar = await id(`INSERT INTO "user" (email, name) VALUES ('registrar@example.com', 'Registrar Rose')`);
const names = (r: { rows: { name: string }[] }) => r.rows.map((x) => x.name);

describe("roster", () => {
  test("every enrolled student has a row, with or without a result, and the summary counts them", async () => {
    const r = await reads.roster({ examId: online.id, scope: "all" });
    eq(names(r), ["Ann Perera", "Bob Silva", "Cat Fernando", "Dan 100% Jay"], "rows");
    eq(r.rows.map((x) => [x.state, x.marks, x.source, x.attempts]), [
      ["unreleased", "2.00", "attempt", 2],
      ["not_entered", null, null, 0],
      ["unreleased", "0.00", "attempt", 1],
      ["not_entered", null, null, 0],
    ], "states");
    eq(r.summary, { students: 4, entered: 2, notEntered: 2, released: 0, average: "1.00", highest: "2.00" }, "summary");
    eq([r.rows[0]!.courseName, r.rows[0]!.branchName, r.rows[2]!.branchName], ["Maths A", "Main", "Kandy"], "course and branch");
    eq([r.exam.title, r.exam.status, r.exam.mode], ["Online one", "published", "online_mcq"], "exam");
  });

  test("a paper exam's rows carry the manual marks and grade, and no attempts", async () => {
    const r = await reads.roster({ examId: paper.id, scope: "all" });
    eq(r.rows.map((x) => [x.name, x.state, x.marks, x.grade, x.remarks, x.source, x.attempts]), [
      ["Ann Perera", "unreleased", "40.00", "A", "good", "manual", 0],
      ["Bob Silva", "not_entered", null, null, null, null, 0],
      ["Cat Fernando", "unreleased", "30.00", null, null, "manual", 0],
      ["Dan 100% Jay", "not_entered", null, null, null, null, 0],
    ], "rows");
    eq([r.summary.average, r.summary.highest], ["35.00", "40.00"], "average and highest");
  });

  test("the scope keeps other branches' students out of the rows and the summary alike", async () => {
    const main = await reads.roster({ examId: paper.id, scope: [b1] });
    eq(names(main), ["Ann Perera", "Bob Silva", "Dan 100% Jay"], "main rows");
    eq(main.summary, { students: 3, entered: 1, notEntered: 2, released: 0, average: "40.00", highest: "40.00" }, "main summary");
    const kandy = await reads.roster({ examId: paper.id, scope: [b2] });
    eq([names(kandy), kandy.summary.entered], [["Cat Fernando"], 1], "kandy");
    const none = await reads.roster({ examId: paper.id, scope: [] });
    eq([none.rows.length, none.total, none.summary.students], [0, 0, 0], "no branches");
    eq(names(await reads.roster({ examId: paper.id, scope: [b1, b2] })).length, 4, "both");
  });

  test("a student whose result is recorded in a branch the viewer cannot see is left out, not shown as not entered", async () => {
    // Eve is in a Kandy class (enrolled first) and a Main class of the same exam; her marks were entered under the Kandy one.
    const k = await newCourse(b2, "Science K");
    const m = await newCourse(b1, "Science M");
    const eve = await enrol(k, "Eve Dual", "S-050");
    await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [m, eve]);
    const fay = await enrol(m, "Fay Main", "S-051");
    const sci = await ex.createExam({ lecturerId: lec, title: "Science paper", mode: "paper", courseIds: [k, m], examDate: "2027-03-22", maxMarks: 50 });
    await ex.publishExam({ examId: sci.id });
    await ex.enterMarks({ examId: sci.id, entries: [{ studentId: eve, marks: 44 }], actor: null });
    // Whichever class the marks went under, the viewer of the other branch must not see her as unentered.
    const at = String((await q(`SELECT c.branch_id FROM exam_result r JOIN course c ON c.id = r.course_id WHERE r.exam_id = $1 AND r.student_id = $2`, [sci.id, eve]))[0]!.branch_id);
    const other = at === b1 ? b2 : b1;
    const blind = await reads.roster({ examId: sci.id, scope: [other] });
    eq(names(blind), at === b1 ? [] : ["Fay Main"], "the other branch lists only students with nothing hidden");
    eq(blind.summary.students, blind.rows.length, "and counts only them");
    eq(blind.rows.some((r) => r.marks !== null), false, "no marks are shown");
    eq([blind.summary.average, blind.summary.highest], [null, null], "and none are averaged in");
    eq(blind.summary.notEntered, blind.rows.length, "nobody is wrongly entered");
    const owner = await reads.roster({ examId: sci.id, scope: [at] });
    eq(names(owner).includes("Eve Dual"), true, "the branch that holds the result sees it");
    eq(owner.summary.entered, 1);
    eq(names(await reads.roster({ examId: sci.id, scope: "all" })), ["Eve Dual", "Fay Main"], "everyone sees both");
    void fay;
  });

  test("a student enrolled in two attached courses is one row, in the course of the first enrolment", async () => {
    const both = await enrol(c1, "Eve Both", "S-005");
    await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [c2, both]);
    try {
      const r = await reads.roster({ examId: paper.id, scope: "all" });
      eq(r.rows.filter((x) => x.studentId === both).length, 1, "once");
      const first = String((await q(`SELECT c.name FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 ORDER BY e.id LIMIT 1`, [both]))[0]!.name);
      eq(r.rows.find((x) => x.studentId === both)!.courseName, first, "the first enrolment, as enterMarks picks it");
    } finally {
      await q(`DELETE FROM enrollment WHERE student_id = $1`, [both]);
      await q(`DELETE FROM student WHERE id = $1`, [both]);
    }
  });

  test("a result stays on the roster after the enrolment ended", async () => {
    await q(`UPDATE enrollment SET status = 'completed' WHERE student_id = $1`, [cat]);
    eq(names(await reads.roster({ examId: paper.id, scope: "all" })).includes("Cat Fernando"), true, "kept");
    eq(names(await reads.roster({ examId: online.id, scope: "all" })).includes("Cat Fernando"), true, "kept online");
    await q(`UPDATE enrollment SET status = 'active' WHERE student_id = $1`, [cat]);
  });

  test("search reaches the name and the student number, and % is a plain character", async () => {
    eq(names(await reads.roster({ examId: paper.id, scope: "all", search: "PERERA" })), ["Ann Perera"], "name");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", search: "s-003" })), ["Cat Fernando"], "number");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", search: "100%" })), ["Dan 100% Jay"], "percent");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", search: "  " })).length, 4, "blank");
  });

  test("course, branch, state and source filters, and the summary ignores them", async () => {
    const byCourse = await reads.roster({ examId: paper.id, scope: "all", courseId: c2 });
    eq([names(byCourse), byCourse.summary.students], [["Cat Fernando"], 4], "course");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", branchId: b1 })), ["Ann Perera", "Bob Silva", "Dan 100% Jay"], "branch");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", state: "not_entered" })), ["Bob Silva", "Dan 100% Jay"], "not entered");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", state: "unreleased" })), ["Ann Perera", "Cat Fernando"], "unreleased");
    eq(names(await reads.roster({ examId: paper.id, scope: "all", state: "released" })), [], "released");
    eq(names(await reads.roster({ examId: online.id, scope: "all", source: "attempt" })), ["Ann Perera", "Cat Fernando"], "source");
    eq(names(await reads.roster({ examId: paper.id, scope: [b2], branchId: b1 })), [], "a filter cannot reach past the scope");
  });

  test("pages are stable, the total is the whole filtered roster, and a page is at most 100", async () => {
    const first = await reads.roster({ examId: paper.id, scope: "all", limit: 3, offset: 0 });
    const second = await reads.roster({ examId: paper.id, scope: "all", limit: 3, offset: 3 });
    eq([first.rows.length, second.rows.length, first.total, second.total], [3, 1, 4, 4], "sizes");
    eq(new Set([...first.rows, ...second.rows].map((x) => x.studentId)).size, 4, "no repeats");
    eq((await reads.roster({ examId: paper.id, scope: "all", offset: 100 })).rows.length, 0, "past the end");
    eq((await reads.roster({ examId: paper.id, scope: "all", limit: 1000 })).rows.length, 4, "capped, not an error");
  });

  test("a draft has no results, and an unknown exam is not found", async () => {
    await fails("exam_not_published", () => reads.roster({ examId: draft.id, scope: "all" }));
    await fails("not_found", () => reads.roster({ examId: "00000000-0000-4000-8000-000000000000", scope: "all" }));
  });
});

describe("one result in full", () => {
  test("an online result shows every attempt, which one counts, and the counted attempt's answers", async () => {
    const d = await reads.resultDetail({ examId: online.id, studentId: ann, scope: "all" });
    eq([d.student.name, d.student.studentNo, d.student.courseName, d.student.branchName], ["Ann Perera", "S-001", "Maths A", "Main"], "student");
    eq(d.attempts.map((a) => [a.attemptNo, a.status, a.score, a.counted]), [[1, "graded", "2.00", true], [2, "graded", "0.00", false]], "attempts");
    eq([d.result!.marks, d.result!.source, d.result!.releasedAt], ["2.00", "attempt", null], "result");
    eq(d.answers.map((a) => [a.position, a.body, a.selected, a.isCorrect, a.awarded, a.marks]), [[1, "Capital of France?", "A", true, "2.00", "2.00"]], "answers");
    eq(d.answers[0]!.options.map((o) => [o.key, o.body, o.isCorrect]), [["A", "Paris", true], ["B", "Rome", false], ["C", "Oslo", false]], "options");
    eq(d.history, [], "no edits yet");
  });

  test("a paper result shows its grade and remarks and has no attempts or answers", async () => {
    const d = await reads.resultDetail({ examId: paper.id, studentId: ann, scope: "all" });
    eq([d.result!.marks, d.result!.grade, d.result!.remarks, d.result!.source, d.attempts.length, d.answers.length], ["40.00", "A", "good", "manual", 0, 0], "paper");
  });

  test("a student with no result yet is shown without one", async () => {
    const d = await reads.resultDetail({ examId: paper.id, studentId: bob, scope: "all" });
    eq([d.result, d.student.name, d.student.courseName, d.attempts.length], [null, "Bob Silva", "Maths A", 0], "no result");
  });

  test("a student outside the scope, or not on the exam, is not found", async () => {
    await fails("not_found", () => reads.resultDetail({ examId: paper.id, studentId: cat, scope: [b1] }));
    await fails("not_found", () => reads.resultDetail({ examId: paper.id, studentId: ann, scope: [] }));
    const stranger = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('S-099','Not Enrolled','2014-05-01')`);
    await fails("not_found", () => reads.resultDetail({ examId: paper.id, studentId: stranger, scope: "all" }));
    await fails("not_found", () => reads.resultDetail({ examId: paper.id, studentId: "00000000-0000-4000-8000-000000000000", scope: "all" }));
    await fails("not_found", () => reads.resultDetail({ examId: "00000000-0000-4000-8000-000000000000", studentId: ann, scope: "all" }));
    eq((await reads.resultDetail({ examId: paper.id, studentId: cat, scope: [b2] })).student.name, "Cat Fernando", "the right branch");
  });
});

describe("a released online result changed by hand", () => {
  test("it needs a closed, released exam, then shows in the roster and in the history with who, why and what changed", async () => {
    clock = new Date("2027-03-10T13:00:00Z");
    await ex.closeExam({ examId: online.id });
    await ex.releaseResults({ examId: online.id });
    const before = await reads.roster({ examId: online.id, scope: "all" });
    eq([before.rows[0]!.state, before.summary.released], ["released", 2], "released");

    // a manager of the other branch may not touch Ann's result; one of her own branch may
    await fails("forbidden", () => ex.overrideResult({ examId: online.id, studentId: ann, marks: 1, reason: "Recheck", actor: registrar, branchIds: [b2] }));
    await fails("forbidden", () => ex.overrideResult({ examId: online.id, studentId: ann, marks: 1, reason: "Recheck", actor: registrar, branchIds: [] }));
    eq((await reads.resultDetail({ examId: online.id, studentId: ann, scope: "all" })).result!.marks, "2.00", "unchanged after the refusals");
    await ex.overrideResult({ examId: online.id, studentId: ann, marks: 1, remarks: "Rechecked", reason: "Recheck", actor: registrar, branchIds: [b1] });

    const d = await reads.resultDetail({ examId: online.id, studentId: ann, scope: "all" });
    eq([d.result!.marks, d.result!.source, d.result!.remarks], ["1.00", "manual_override", "Rechecked"], "result");
    eq(d.history.map((h) => [h.actor, h.reason]), [["Registrar Rose", "Recheck"]], "history");
    eq([(d.history[0]!.before as { marks: string }).marks, (d.history[0]!.after as { marks: string }).marks], ["2.00", "1.00"], "before and after");
    eq((await reads.roster({ examId: online.id, scope: "all", source: "manual_override" })).rows.map((x) => x.name), ["Ann Perera"], "source filter");
  });

  test("an unscoped override still works for the owner and all-branches staff", async () => {
    await ex.overrideResult({ examId: online.id, studentId: cat, marks: 1, reason: "Partial credit", actor: registrar });
    // Remarks left out keep what is saved; an empty one clears it (stored as nothing, not as an empty string).
    const remarksOf = async () => (await q(`SELECT remarks FROM exam_result WHERE exam_id = $1 AND student_id = $2`, [online.id, ann]))[0]!.remarks;
    eq(await remarksOf(), "Rechecked", "set by the earlier override");
    await ex.overrideResult({ examId: online.id, studentId: ann, marks: 1, reason: "Same remarks", actor: registrar });
    eq(await remarksOf(), "Rechecked", "left out keeps them");
    await ex.overrideResult({ examId: online.id, studentId: ann, marks: 1, remarks: "  ", reason: "Clear remarks", actor: registrar });
    eq(await remarksOf(), null, "empty clears them");
    eq((await reads.resultDetail({ examId: online.id, studentId: cat, scope: "all" })).result!.source, "manual_override", "override");
  });
});

describe("roster and detail edge cases", () => {
  test("only active enrolments put a student on the roster, and the total follows the filters", async () => {
    await q(`UPDATE enrollment SET status = 'dropped' WHERE student_id = $1`, [bob]);
    try {
      eq(names(await reads.roster({ examId: paper.id, scope: "all" })).includes("Bob Silva"), false, "a dropped enrolment is not listed");
    } finally {
      await q(`UPDATE enrollment SET status = 'active' WHERE student_id = $1`, [bob]);
    }
    const f = await reads.roster({ examId: paper.id, scope: "all", state: "not_entered", limit: 1 });
    eq([f.rows.length, f.total, f.summary.students], [1, 2, 4], "the total is the filtered count, the summary is not");
  });

  test("the default page is 20 rows and a page is at most 100", async () => {
    await q(
      `WITH u AS (INSERT INTO "user" (email) SELECT 'bulk' || g || '@example.com' FROM generate_series(1, 105) g RETURNING id, email),
            s AS (INSERT INTO student (user_id, student_no, full_name, date_of_birth) SELECT id, 'B-' || substr(email, 5, 3), 'Bulk ' || substr(email, 5, 3), '2014-05-01' FROM u RETURNING id)
       INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) SELECT $1, id, 'active', '2027-01-01' FROM s`,
      [c1]
    );
    try {
      const d = await reads.roster({ examId: paper.id, scope: "all" });
      eq([d.rows.length, d.total], [20, 109], "default 20");
      eq((await reads.roster({ examId: paper.id, scope: "all", limit: 1000 })).rows.length, 100, "capped at 100");
    } finally {
      await q(`DELETE FROM enrollment WHERE student_id IN (SELECT id FROM student WHERE student_no LIKE 'B-%')`);
      await q(`DELETE FROM student WHERE student_no LIKE 'B-%'`);
      await q(`DELETE FROM "user" WHERE email LIKE 'bulk%@example.com'`);
    }
  });

  test("attempts in a branch the caller may not see are not counted or listed", async () => {
    const second = await id(`INSERT INTO enrollment (course_id, student_id, access_status, access_starts_on) VALUES ($1,$2,'active','2027-01-01')`, [c2, ann]);
    await q(`UPDATE exam_attempt SET course_id = $1, enrollment_id = $2 WHERE exam_id = $3 AND student_id = $4 AND attempt_no = 2`, [c2, second, online.id, ann]);
    try {
      eq((await reads.roster({ examId: online.id, scope: [b1] })).rows.find((x) => x.studentId === ann)!.attempts, 1, "roster counts the main branch's attempt only");
      eq((await reads.roster({ examId: online.id, scope: "all" })).rows.find((x) => x.studentId === ann)!.attempts, 2, "all");
      eq((await reads.resultDetail({ examId: online.id, studentId: ann, scope: [b1] })).attempts.length, 1, "detail lists it too");
    } finally {
      const first = String((await q(`SELECT id FROM enrollment WHERE student_id = $1 AND course_id = $2`, [ann, c1]))[0]!.id);
      await q(`UPDATE exam_attempt SET course_id = $1, enrollment_id = $2 WHERE exam_id = $3 AND student_id = $4 AND attempt_no = 2`, [c1, first, online.id, ann]);
      await q(`DELETE FROM enrollment WHERE id = $1`, [second]);
    }
  });
});

describe("a longer online exam's answers and history", () => {
  test("answers follow the question order, and the history lists only this result's edits after release, newest first", async () => {
    clock = new Date("2027-03-11T09:00:00Z");
    const q2 = await ex.createQuestion({ actor: null, lecturerId: lec, body: "Capital of Italy?", defaultMarks: 2, options: ["Rome", "Paris"].map((b, i) => ({ body: b, isCorrect: i === 0 })) });
    const two = await ex.createExam({
      lecturerId: lec,
      title: "Online two",
      mode: "online_mcq",
      courseIds: [c1],
      opensAt: new Date("2027-03-11T08:00:00Z"),
      closesAt: new Date("2027-03-11T12:00:00Z"),
      maxAttempts: 1,
    });
    await ex.setQuestions({ examId: two.id, questions: [{ questionId: question.id }, { questionId: q2.id }] });
    await ex.publishExam({ examId: two.id });
    const eqs = await q(`SELECT id, position FROM exam_question WHERE exam_id = $1 ORDER BY position`, [two.id]);
    const s = await ex.startAttempt({ examId: two.id, studentId: bob });
    await ex.saveAnswers({ attemptId: s.paper.attemptId, studentId: bob, answers: eqs.map((r) => ({ examQuestionId: String(r.id), selectedOptionKey: "A" })) });
    await ex.submitAttempt({ attemptId: s.paper.attemptId, studentId: bob });
    clock = new Date("2027-03-11T13:00:00Z");
    await ex.closeExam({ examId: two.id });
    await ex.releaseResults({ examId: two.id });

    eq((await reads.resultDetail({ examId: two.id, studentId: bob, scope: "all" })).answers.map((a) => [a.position, a.body]), [[1, "Capital of France?"], [2, "Capital of Italy?"]], "in order");

    await ex.overrideResult({ examId: two.id, studentId: bob, marks: 3, reason: "First look", actor: registrar });
    await ex.overrideResult({ examId: two.id, studentId: bob, marks: 2.5, reason: "Second look", actor: registrar });
    const resultId = String((await q(`SELECT id FROM exam_result WHERE exam_id = $1 AND student_id = $2`, [two.id, bob]))[0]!.id);
    // other audit rows on the same result, and a like edit on another result, are not this result's edits after release
    await q(`INSERT INTO audit_log (action, entity_type, entity_id, reason) VALUES ('exam_result.other', 'exam_result', $1, 'Not an edit')`, [resultId]);
    await q(`INSERT INTO audit_log (action, entity_type, entity_id, reason) VALUES ('exam_result.edit_after_release', 'exam_result', $1, 'Someone else')`, [ann]);
    const d = await reads.resultDetail({ examId: two.id, studentId: bob, scope: "all" });
    eq(d.history.map((h) => h.reason), ["Second look", "First look"], "newest first, only this result's edits");
  });
});
