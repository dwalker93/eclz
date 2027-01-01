/** Cancelling a class tells the students on its register and their parents, when the class is today or still to come. */
import { afterAll, describe, test } from "bun:test";
import { createAttendanceService } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const modules = (on: Record<string, boolean>) => q(`UPDATE organization SET timezone = 'UTC', enabled_modules = $1::jsonb`, [JSON.stringify(on)]);
await modules({ parent_portal: true });
const branchId = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const attendance = createAttendanceService(db, { now: () => new Date("2027-03-10T09:00:00Z") });
const subject = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const course = await id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,'Algebra','class','scheduled',true)`, [subject, branchId]);
const account = (email: string) => id(`INSERT INTO "user" (email) VALUES ($1)`, [email]);
const pupilUser = await account("amal@example.test");
const parentUser = await account("parent@example.test");
const parent = await id(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('Mrs Perera','+94770000009',$1,true)`, [parentUser]);
let n = 0;
async function pupil(name: string, userId: string | null, starts = "2027-01-01") {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ($1,$2,'2014-05-01',$3)`, [`K${++n}`, name, userId]);
  await q(`INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,$3)`, [course, s, starts]);
  return s;
}
// Two children of one parent in the same class, one with their own sign-in, and one who joins later.
for (const s of [await pupil("Amal", pupilUser), await pupil("Nimal", null)]) await q(`INSERT INTO student_guardian (student_id, guardian_id, relationship) VALUES ($1,$2,'mother')`, [s, parent]);
await pupil("Later", await account("later@example.test"), "2027-05-01");

const session = (day: string, at = "14:00") => id(`INSERT INTO class_session (course_id, session_date, starts_at, ends_at) VALUES ($1,$2,$3,'18:00')`, [course, day, at]);
const told = async (sessionId: string) =>
  (await q(`SELECT user_id, payload->>'studentName' AS name, payload->>'startsAt' AS at FROM notification WHERE event = 'class_cancelled' AND payload->>'sessionId' = $1 AND channel = 'in_app' ORDER BY name, user_id`, [sessionId]))
    .map((r) => [r.user_id === parentUser ? "parent" : "pupil", r.name, r.at])
    .sort();
const everyone = [["parent", "Amal", "14:00"], ["parent", "Nimal", "14:00"], ["pupil", "Amal", "14:00"]];

describe("cancelling a class", () => {
  test("tells the register and their parents, once", async () => {
    const s = await session("2027-03-12");
    await attendance.cancelSession({ sessionId: s });
    await attendance.cancelSession({ sessionId: s });
    eq(await told(s), everyone);
  });

  test("today's class counts, a past one tells nobody", async () => {
    const today = await session("2027-03-10");
    await attendance.cancelSession({ sessionId: today });
    eq(await told(today), everyone);
    const old = await session("2027-03-09");
    await attendance.cancelSession({ sessionId: old });
    eq(await told(old), []);
  });

  test("parents hear only while the parent portal is on", async () => {
    await modules({});
    try {
      const s = await session("2027-03-15");
      await attendance.cancelSession({ sessionId: s });
      eq(await told(s), [["pupil", "Amal", "14:00"]]);
    } finally {
      await modules({ parent_portal: true });
    }
  });
});
