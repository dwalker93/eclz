/** Promotion reads for the admin Promotions screen: the run list, the review page and the target classes. */
import { afterAll, describe, test } from "bun:test";
import { createEnrollmentService, createPromotionAdminService, createPromotionService, ServiceError } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const codeOf = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return "none";
  } catch (e) {
    return e instanceof ServiceError ? e.code : `error:${(e as Error).message}`;
  }
};

await q(`UPDATE organization SET timezone = 'UTC'`);
const now = () => new Date("2027-03-10T10:00:00Z");
const enrol = createEnrollmentService(db, { now });
const promo = createPromotionService(db, { now });

/** Confirms at the revision the run has now, as a reviewer who has just looked at the draft would. */
const confirmNow = async (svc: Pick<ReturnType<typeof createPromotionService>, "confirm">, runId: string) =>
  svc.confirm({ runId, confirmedBy: staff, expectedRevision: Number((await q(`SELECT revision FROM promotion_run WHERE id = $1`, [runId]))[0]!.revision) });
const reads = createPromotionAdminService(db);

const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const staff = await id(`INSERT INTO "user" (email, name) VALUES ('staff@example.com', 'Sam Staff')`);
const grade = async (ord: number) => String((await q(`SELECT id FROM grade_level WHERE ordinal = $1`, [ord]))[0]!.id);
const [g6, g7, g8, g13] = [await grade(6), await grade(7), await grade(8), await grade(13)];
const g6name = String((await q(`SELECT name FROM grade_level WHERE id = $1`, [g6]))[0]!.name);
const g7name = String((await q(`SELECT name FROM grade_level WHERE id = $1`, [g7]))[0]!.name);
const science = await id(`INSERT INTO subject (name) VALUES ('Science')`);
const maths = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
let n = 0;

async function mkClass(subject: string, branch: string, grades: string[], o: { name: string; capacity?: number; group?: string }) {
  const c = await id(`INSERT INTO course (subject_id, branch_id, name, kind, course_group_id, capacity, batch_label) VALUES ($1,$2,$3,'class',$4,$5,'B1')`, [subject, branch, o.name, o.group ?? null, o.capacity ?? null]);
  for (const g of grades) await q(`INSERT INTO course_grade_level (course_id, grade_level_id) VALUES ($1,$2)`, [c, g]);
  const fee = await id(`INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type, frequency) VALUES ($1,$2,'Monthly',true,'recurring','monthly')`, [branch, c]);
  for (const g of grades) await q(`INSERT INTO fee_rate (fee_structure_id, grade_level_id, amount, effective_from) VALUES ($1,$2,1000,'2020-01-01')`, [fee, g]);
  return c;
}
const group = await id(`INSERT INTO course_group (branch_id, subject_id, name) VALUES ($1,$2,'Sci')`, [b1, science]);
const sci6 = await mkClass(science, b1, [g6], { name: "Science 6", group });
const sci7 = await mkClass(science, b1, [g7], { name: "Science 7", group });
const sci7Kandy = await mkClass(science, b2, [g7], { name: "Science 7 Kandy" });
const sci7Full = await mkClass(science, b1, [g7], { name: "Science 7 Full", capacity: 1 });
const sci8Only = await mkClass(science, b1, [g8], { name: "Science 8 only" });
const sciAny = await mkClass(science, b1, [], { name: "Science any grade" });
const mathsSeven = await mkClass(maths, b1, [g7], { name: "Maths 7" });
const maths6 = await mkClass(maths, b1, [g6], { name: "Maths 6" });
const sci67 = await mkClass(science, b1, [g6, g7], { name: "Science 6 and 7" });
const sci7Over = await mkClass(science, b1, [g7], { name: "Science 7 Over", capacity: 2 });
const sci7Roomy = await mkClass(science, b1, [g7], { name: "Science 7 Roomy", capacity: 3 });
const sci7Archived = await mkClass(science, b1, [g7], { name: "Science 7 Archived" });
await q(`UPDATE course SET status = 'archived' WHERE id = $1`, [sci7Archived]);
const sci7Program = await mkClass(science, b1, [g7], { name: "Science 7 Program" });
await q(`UPDATE course SET kind = 'program' WHERE id = $1`, [sci7Program]);

const pupil = async (name: string, level: string | null, cls?: string) => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`Q${++n}`, name]);
  if (level) await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2027-01-01')`, [s, level]);
  if (cls) await enrol.enrollStudent({ studentId: s, courseId: cls });
  return s;
};
const amaya = await pupil("Amaya Reads", g6, sci6);
const binuri = await pupil("Binuri Reads", g6, sci6);
const top = await pupil("Top Reads", g13);
const bare = await pupil("Bare Reads", g6);
const seat = await pupil("Seat Taker", g7, sci7Full);
const roomy1 = await pupil("Roomy One", g7, sci7Roomy);
const roomy2 = await pupil("Roomy Two", g7, sci7Roomy);
// A finished enrolment does not hold a seat.
await q(`UPDATE enrollment SET status = 'completed', end_reason = 'course_ended' WHERE student_id = $1 AND course_id = $2`, [roomy2, sci7Roomy]);
const over1 = await pupil("Over One", g7, sci7Over);
const over2 = await pupil("Over Two", g7, sci7Over);
await q(`UPDATE course SET capacity = 1 WHERE id = $1`, [sci7Over]);
// A student in two classes has two items but is one student.
const twin = await pupil("Twin Reads", g6, sci6);
await enrol.enrollStudent({ studentId: twin, courseId: maths6 });
// A student in a class that serves both grades must not be offered that same class.
const both = await pupil("Both Reads", g6, sci67);
// A student with an older, closed grade in the history: only the open one counts for a draft.
const g5 = await grade(5);
const g5name = String((await q(`SELECT name FROM grade_level WHERE id = $1`, [g5]))[0]!.name);
const twice = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('QT1','Twice Reads','2014-05-01')`);
const g4 = await grade(4);
await q(`INSERT INTO student_level (student_id, grade_level_id, from_date, to_date) VALUES ($1,$2,'2025-01-01','2026-01-01')`, [twice, g4]);
await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) VALUES ($1,$2,'2027-01-01')`, [twice, g6]);
await q(`INSERT INTO student_level (student_id, grade_level_id, from_date, to_date) VALUES ($1,$2,'2026-01-01','2027-01-01')`, [twice, g5]);
await enrol.enrollStudent({ studentId: twice, courseId: sci6 });
// Many students, so the page size and its cap show: each is the highest grade, so one skip item each.
await q(`INSERT INTO student (student_no, full_name, date_of_birth) SELECT 'M' || i, 'Many ' || lpad(i::text, 3, '0'), '2014-05-01' FROM generate_series(1, 210) i`);
await q(`INSERT INTO student_level (student_id, grade_level_id, from_date) SELECT id, $1, '2027-01-01' FROM student WHERE student_no LIKE 'M%'`, [g13]);
// More runs than a page, written directly, so the run list's page size and cap show.

const nameOf = async (sid: string) => String((await q(`SELECT full_name FROM student WHERE id = $1`, [sid]))[0]!.full_name);
const itemOf = async (runId: string, sid: string) => (await reads.review({ runId, search: await nameOf(sid) })).items.find((i) => i.studentId === sid)!;

const d1 = await promo.createDraft({ performedBy: staff, note: "First" });

describe("Promotion reads", () => {
  test("runs: newest first, with who made it and the split of the items", async () => {
    const r = await reads.runs({});
    eq(r.total, 1);
    const run = r.runs[0]!;
    eq([run.id, run.status, run.effectiveDate, run.performedBy, run.note], [d1.runId, "draft", "2027-04-01", "Sam Staff", "First"]);
    eq([run.items, run.students, run.counts], [d1.items, d1.students, d1.byDecision]);
    eq(run.items > run.students, true, "a student in two classes has two items and is one student");
    eq((await reads.runs({ status: "confirmed" })).total, 0);
    eq((await reads.runs({ status: "draft" })).total, 1);
  });

  test("runs: a page holds 20 by default, at most 100 even when more are asked for", async () => {
    await q(`INSERT INTO promotion_run (performed_by, status, effective_date, performed_at, confirmed_at) SELECT $1, 'discarded', '2027-04-01', now() - (i || ' minutes')::interval, NULL FROM generate_series(1, 105) i`, [staff]);
    const def = await reads.runs({});
    eq([def.runs.length, def.total], [20, 106]);
    eq((await reads.runs({ limit: 1000 })).runs.length, 100);
    eq((await reads.runs({ limit: 1000, offset: 100 })).runs.length, 6);
    await q(`DELETE FROM promotion_run WHERE status = 'discarded' AND note IS NULL`);
  });

  test("runs: paging, and a person with no name is shown by email", async () => {
    const other = await id(`INSERT INTO "user" (email) VALUES ('nameless@example.com')`);
    const d2 = await promo.createDraft({ performedBy: other });
    const r = await reads.runs({});
    eq(r.runs.map((x) => x.id), [d2.runId, d1.runId]);
    eq(r.runs[0]!.performedBy, "nameless@example.com");
    eq((await reads.review({ runId: d2.runId })).run.performedBy, "nameless@example.com", "the review header names the person the same way");
    const p = await reads.runs({ limit: 1, offset: 1 });
    eq([p.runs.map((x) => x.id), p.total], [[d1.runId], 2]);
    await promo.discardDraft({ runId: d2.runId, discardedBy: other });
    eq((await reads.runs({ status: "discarded" })).runs.map((x) => x.id), [d2.runId]);
  });

  test("review: a draft shows each student's grade now and next, the classes by name, and the counts of the whole run", async () => {
    const v = await reads.review({ runId: d1.runId });
    eq(v.run.counts, d1.byDecision);
    eq(v.total, d1.items);
    const a = await itemOf(d1.runId, amaya);
    eq([a.studentNo.startsWith("Q"), a.studentName, a.decision, a.gradeFrom, a.gradeTo], [true, "Amaya Reads", "move", g6name, g7name]);
    eq([a.from, a.to], [{ courseId: sci6, name: "Science 6", batchLabel: "B1", branch: "Colombo" }, { courseId: sci7, name: "Science 7", batchLabel: "B1", branch: "Colombo" }]);
    const t = await itemOf(d1.runId, top);
    eq([t.decision, t.gradeTo, t.from, t.to], ["skip", null, null, null]);
    const bareItem = await itemOf(d1.runId, bare);
    eq([bareItem.decision, bareItem.from, bareItem.gradeFrom], ["stay", null, g6name]);
    eq(v.items.map((i) => i.studentName), [...v.items.map((i) => i.studentName)].sort((x, y) => x.localeCompare(y)));
  });

  test("review: search by name or number, decision filter, paging, and a limit and offset that keep the total", async () => {
    eq((await reads.review({ runId: d1.runId, search: "binuri" })).items.map((i) => i.studentId), [binuri]);
    const no = String((await q(`SELECT student_no FROM student WHERE id = $1`, [amaya]))[0]!.student_no);
    const byNo = (await reads.review({ runId: d1.runId, search: no })).items;
    eq([byNo.some((i) => i.studentId === amaya), byNo.every((i) => i.studentNo.toLowerCase().includes(no.toLowerCase()))], [true, true], "a number matches the students whose number contains it");
    eq((await reads.review({ runId: d1.runId, search: "%" })).total, 0);
    eq((await reads.review({ runId: d1.runId, search: "_maya" })).total, 0);
    const moves = await reads.review({ runId: d1.runId, decision: "move" });
    eq([moves.total, moves.items.every((i) => i.decision === "move")], [d1.byDecision.move, true]);
    const page = await reads.review({ runId: d1.runId, limit: 2, offset: 1 });
    const all = await reads.review({ runId: d1.runId });
    eq([page.items.map((i) => i.id), page.total], [all.items.slice(1, 3).map((i) => i.id), all.total]);
    eq([all.items.length, all.total], [50, d1.items], "a page holds 50 by default");
    eq((await reads.review({ runId: d1.runId, limit: 1000 })).items.length, 200, "the limit is capped at 200, not refused");
    eq((await reads.review({ runId: d1.runId, limit: 1000, offset: 200 })).items.length, d1.items - 200);
    eq((await reads.review({ runId: d1.runId, search: "  binuri " })).items.map((i) => i.studentId), [binuri], "the search is trimmed");
    eq(await codeOf(() => reads.review({ runId: "00000000-0000-4000-8000-000000000000" })), "not_found");
  });

  test("targets: same subject, not the student's own class, serving the next grade, with the seats left", async () => {
    const item = await itemOf(d1.runId, amaya);
    const t = (await reads.targets({ runId: d1.runId, itemId: item.id })).targets;
    eq(t.map((x) => x.name), ["Science 6 and 7", "Science 7", "Science 7 Full", "Science 7 Over", "Science 7 Roomy", "Science any grade", "Science 7 Kandy"], "sorted by branch, then name; the archived class and the program are not offered");
    eq(t.find((x) => x.name === "Science 7 Full")!.seatsLeft, 0);
    eq(t.find((x) => x.name === "Science 7 Over")!.seatsLeft, 0, "a class over its limit has no seats, never a negative number");
    eq(t.find((x) => x.name === "Science 7 Roomy")!.seatsLeft, 2, "only an active enrolment holds a seat");
    eq(t.some((x) => x.courseId === sci7Archived || x.courseId === sci7Program), false);
    eq(t.find((x) => x.name === "Science 7")!.seatsLeft, null);
    eq(t.find((x) => x.name === "Science 7 Kandy")!.branch, "Kandy");
    eq(t.some((x) => x.courseId === sci6 || x.courseId === sci8Only || x.courseId === mathsSeven), false);
  });

  test("targets: an item with no enrolment has none; an unknown item or a run that is not its own is not found", async () => {
    const bareItem = await itemOf(d1.runId, bare);
    eq((await reads.targets({ runId: d1.runId, itemId: bareItem.id })).targets, []);
    eq(await codeOf(() => reads.targets({ runId: d1.runId, itemId: "00000000-0000-4000-8000-000000000000" })), "not_found");
    const d3 = await promo.createDraft({ performedBy: staff });
    const a = await itemOf(d1.runId, amaya);
    eq(await codeOf(() => reads.targets({ runId: d3.runId, itemId: a.id })), "not_found");
    await promo.discardDraft({ runId: d3.runId, discardedBy: staff });
  });

  test("review: a draft uses the open grade, not an older closed one; a class that serves both grades is not offered to its own student", async () => {
    const t = await itemOf(d1.runId, twice);
    eq([t.gradeFrom, t.gradeTo], [g6name, g7name]);
    eq(g5name === g6name, false);
    const b = await itemOf(d1.runId, both);
    const targets = (await reads.targets({ runId: d1.runId, itemId: b.id })).targets;
    eq(targets.some((x) => x.courseId === sci67), false, "never the class the student is in");
    eq(targets.some((x) => x.courseId === sci7), true);
  });

  test("an item with a student in two classes is counted once as a student", async () => {
    const twinItems = (await reads.review({ runId: d1.runId, search: "Twin Reads" })).items;
    eq(twinItems.length, 2);
    eq(twinItems.map((i) => i.from!.name).sort(), ["Maths 6", "Science 6"]);
  });

  test("a confirmed run shows the grades the students' own history recorded", async () => {
    await q(`UPDATE promotion_item SET decision = 'skip', to_course_id = NULL WHERE promotion_run_id = $1 AND student_id <> ALL($2::uuid[])`, [d1.runId, [amaya, twice]]);
    const r = await confirmNow(promo, d1.runId);
    eq(r.status, "confirmed");
    const v = await reads.review({ runId: d1.runId });
    eq([v.run.status, v.run.confirmedAt !== null], ["confirmed", true]);
    const a = await itemOf(d1.runId, amaya);
    eq([a.gradeFrom, a.gradeTo, a.decision], [g6name, g7name, "move"]);
    const tw = await itemOf(d1.runId, twice);
    eq([tw.gradeFrom, tw.gradeTo], [g6name, g7name], "the grade before is the one that ended on the effective date, not an older one");
    const skipped = await itemOf(d1.runId, binuri);
    eq([skipped.gradeFrom, skipped.gradeTo], [null, null], "a skipped student has no grade change to show");
    eq((await reads.runs({ status: "confirmed" })).runs.map((x) => x.id), [d1.runId]);
  });
});
