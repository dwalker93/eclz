/** Families' conversations with a branch office: who can start, see, answer and mark them, from both sides. */
import { afterAll, describe, test } from "bun:test";
import { FAMILY_MESSAGES_PER_HOUR, createAccessControlService, createFamilyMessageService, createMessageService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

let clock = new Date("2026-11-16T04:00:00Z").getTime();
const now = () => new Date((clock += 1_000));
const family = createFamilyMessageService(db, { now });
const staffSide = createMessageService(db, { now });
const acl = createAccessControlService(db);
let n = 0;
const newUser = (name = "") => id(`INSERT INTO "user" (email, name, status) VALUES ($1, $2, 'active')`, [`f${++n}@example.com`, name]);
await q(`UPDATE organization SET enabled_modules = coalesce(enabled_modules, '{}'::jsonb) || '{"parent_portal": true}'`);
const root = await newUser("Root Admin");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const [first] = await q(`SELECT id, organization_id, name FROM branch LIMIT 1`);
const b1 = String(first!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ($1, 'Second')`, [first!.organization_id]);
const staff = async (name: string, role: string, branchId: string) => {
  const who = await newUser(name);
  await acl.assignRole({ userId: who, roleName: role, branchId, actor: root });
  return who;
};
const counselor = await staff("Counselor One", "student_counselor", b1);
const colleague = await staff("Counselor Two", "student_counselor", b1);
const elsewhere = await staff("Counselor Second", "student_counselor", b2);
const cashier = await staff("Cashier", "payment_handler", b1);

const mkStudent = async (name: string, branchId: string, userId: string | null = null) => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ($1,$2,'2014-05-01',$3)`, [`F${++n}`, name, userId]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) VALUES ($1,$2,true,'2026-01-01')`, [s, branchId]);
  return s;
};
const mkParent = async (name: string, children: string[], on = true) => {
  const userId = await newUser();
  const g = await id(`INSERT INTO guardian (user_id, full_name, phone, portal_enabled) VALUES ($1,$2,$3,$4)`, [userId, name, `07${String(++n).padStart(8, "0")}`, on]);
  for (const c of children) await q(`INSERT INTO student_guardian (student_id, guardian_id, relationship) VALUES ($1,$2,'guardian')`, [c, g]);
  return { userId, g };
};
const pupilUser = await newUser();
const amaya = await mkStudent("Amaya Silva", b1, pupilUser);
const binuri = await mkStudent("Binuri Silva", b2);
const other = await mkStudent("Other Child", b1);
const nimal = await mkParent("Nimal Silva", [amaya, binuri]);
const stranger = await mkParent("Stranger", [other]);
const asParent = { actor: nimal.userId, portal: "parent" as const };
const asPupil = { actor: pupilUser, portal: "student" as const };
const write = (who: typeof asParent | typeof asPupil, studentId: string, branchId: string, subject: string) => family.create({ ...who, studentId, branchId, subject, body: "Hello office" });

describe("starting a conversation", () => {
  test("offers only the person's own children, each with their branches", async () => {
    const mine = await family.options(asParent);
    eq(mine.children.map((c) => [c.name, c.branches.map((b) => b.id)]), [["Amaya Silva", [b1]], ["Binuri Silva", [b2]]]);
    eq((await family.options(asPupil)).children.map((c) => c.id), [amaya]);
  });

  test("is refused for someone else's child, a branch the child is not in, and the wrong portal", async () => {
    await fails("forbidden", () => write(asParent, other, b1, "x"));
    await fails("forbidden", () => write(asPupil, binuri, b2, "x"));
    await fails("invalid_input", () => write(asParent, amaya, b2, "x"));
    await fails("forbidden", () => family.options({ actor: pupilUser, portal: "parent" }));
    await fails("forbidden", () => family.options({ actor: counselor, portal: "student" }));
    await fails("invalid_input", () => write(asParent, amaya, b1, "  "));
    await fails("invalid_input", () => family.create({ ...asParent, studentId: amaya, branchId: b1, subject: "x", body: "b".repeat(4001) }));
    eq((await q(`SELECT count(*)::int n FROM message_thread`))[0]!.n, 0);
  });
});

describe("who sees what", () => {
  let parentThread = "";
  let pupilThread = "";

  test("the office of the child's branch sees it, with who wrote and about whom; other branches and roles do not", async () => {
    parentThread = (await write(asParent, amaya, b1, "Fees question")).id;
    pupilThread = (await write(asPupil, amaya, b1, "Timetable question")).id;
    for (const actor of [counselor, colleague, root]) {
      const list = await staffSide.list({ actor });
      eq(list.threads.map((t) => t.id), [pupilThread, parentThread]);
      eq(list.threads[1]!.office, { branch: first!.name, student: "Amaya Silva", from: "Nimal Silva", relation: "parent" });
      eq(list.threads[0]!.office!.relation, "student");
      eq(list.unreadThreads, 2);
    }
    for (const actor of [elsewhere, cashier]) {
      eq((await staffSide.list({ actor })).threads, []);
      await fails("not_found", () => staffSide.thread({ actor, id: parentThread }));
      await fails("not_found", () => staffSide.send({ actor, id: parentThread, body: "x" }));
      await fails("not_found", () => staffSide.markUnread({ actor, id: parentThread }));
    }
    eq((await staffSide.list({ actor: counselor, search: "nimal" })).threads.map((t) => t.id), [parentThread]);
    eq((await staffSide.list({ actor: counselor, search: "amaya" })).matching, 2);
  });

  test("a parent and their child see only their own, and a stranger sees neither", async () => {
    eq((await family.list(asParent)).threads.map((t) => t.id), [parentThread]);
    eq((await family.list(asPupil)).threads.map((t) => t.id), [pupilThread]);
    await fails("not_found", () => family.thread({ ...asParent, id: pupilThread }));
    await fails("not_found", () => family.thread({ ...asPupil, id: parentThread }));
    const them = { actor: stranger.userId, portal: "parent" as const };
    eq((await family.list(them)).threads, []);
    await fails("not_found", () => family.send({ ...them, id: parentThread, body: "x" }));
    await fails("not_found", () => family.markRead({ ...them, id: parentThread, upTo: parentThread }));
  });

  test("a staff reply reaches the family as from the office, with no staff name or id", async () => {
    await staffSide.send({ actor: counselor, id: parentThread, body: "We will check." });
    eq(await family.unreadThreads(asParent), 1);
    const seen = await family.thread({ ...asParent, id: parentThread });
    eq(seen.messages.map((m) => [m.mine, m.body]), [[true, "Hello office"], [false, "We will check."]]);
    eq(Object.keys(seen.messages[1]!).sort(), ["body", "from", "id", "mine", "sentAt"]);
    eq(seen.messages.map((m) => m.from), ["You", `${first!.name} office`]);
    eq(JSON.stringify(seen).includes(counselor) || JSON.stringify(seen).includes("Counselor"), false);
    await family.markRead({ ...asParent, id: parentThread, upTo: seen.messages[1]!.id });
    eq(await family.unreadThreads(asParent), 0);
    await family.send({ ...asParent, id: parentThread, body: "Thank you" });
    // a login name of their own does not replace the name on the guardian record
    await q(`UPDATE "user" SET name = 'nimal99' WHERE id = $1`, [nimal.userId]);
    const forStaff = await staffSide.thread({ actor: colleague, id: parentThread });
    eq(forStaff.messages.map((m) => m.senderName), ["Nimal Silva", "Counselor One", "Nimal Silva"]);
  });

  test("each staff member has their own unread count, including one who has never opened it", async () => {
    const count = async (actor: string) => (await staffSide.list({ actor })).threads.find((t) => t.id === parentThread)!.unread;
    // one's own reply is never new to them
    eq([await count(counselor), await count(colleague)], [2, 3]);
    const seen = await staffSide.thread({ actor: colleague, id: parentThread });
    await staffSide.markRead({ actor: colleague, id: parentThread, upTo: seen.messages.at(-1)!.id });
    eq([await count(counselor), await count(colleague)], [2, 0]);
    await staffSide.markUnread({ actor: colleague, id: parentThread });
    eq(await count(colleague), 1);
  });

  test("losing the permission or the child closes the conversation, even after taking part", async () => {
    await q(`DELETE FROM staff_role_assignment WHERE user_id = $1`, [counselor]);
    await acl.assignRole({ userId: counselor, roleName: "payment_handler", branchId: b1, actor: root });
    await fails("not_found", () => staffSide.thread({ actor: counselor, id: parentThread }));
    eq((await staffSide.list({ actor: counselor })).threads, []);
    await q(`DELETE FROM student_guardian WHERE guardian_id = $1 AND student_id = $2`, [nimal.g, amaya]);
    await fails("not_found", () => family.thread({ ...asParent, id: parentThread }));
    await fails("not_found", () => family.send({ ...asParent, id: parentThread, body: "x" }));
    eq((await family.list(asParent)).threads, []);
  });

  test("a parent whose portal is off cannot use messages", async () => {
    const off = await mkParent("Off", [other], false);
    await fails("forbidden", () => family.list({ actor: off.userId, portal: "parent" }));
  });
});

describe("staff threads stay private", () => {
  test("a staff conversation is still seen only by the people in it", async () => {
    const made = await staffSide.create({ actor: colleague, subject: "Private", participantIds: [elsewhere], body: "hi" });
    await fails("not_found", () => staffSide.thread({ actor: root, id: made.id }));
    eq((await staffSide.list({ actor: root })).threads.some((t) => t.id === made.id), false);
    eq((await staffSide.list({ actor: elsewhere })).threads.map((t) => [t.id, t.office]), [[made.id, null]]);
  });
});

describe("the hourly limit", () => {
  test("counts a family member's messages across conversations and frees up after an hour", async () => {
    const them = { actor: stranger.userId, portal: "parent" as const };
    const made = await family.create({ ...them, studentId: other, branchId: b1, subject: "s", body: "1" });
    for (let i = 2; i <= FAMILY_MESSAGES_PER_HOUR; i++) await family.send({ ...them, id: made.id, body: String(i) });
    await fails("rate_limited", () => family.send({ ...them, id: made.id, body: "over" }));
    await fails("rate_limited", () => family.create({ ...them, studentId: other, branchId: b1, subject: "s", body: "over" }));
    // the office is not limited
    await staffSide.send({ actor: colleague, id: made.id, body: "reply" });
    clock += 3_600_000;
    await family.send({ ...them, id: made.id, body: "later" });
  });
});
