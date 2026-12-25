/** Staff conversations: who can be added, who can see a thread, unread state, search and paging. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createMessageService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

let clock = new Date("2026-11-16T04:00:00Z").getTime();
const service = createMessageService(db, { now: () => new Date((clock += 60_000)) });
const acl = createAccessControlService(db);
let n = 0;
const newUser = (name = "", status = "active") => id(`INSERT INTO "user" (email, name, status) VALUES ($1, $2, $3)`, [`m${++n}@example.com`, name, status]);
await q(`UPDATE organization SET enabled_modules = coalesce(enabled_modules, '{}'::jsonb) || '{"lecturer_portal": true}'`);
const root = await newUser("Root Admin");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const branches = await q(`SELECT id, organization_id FROM branch LIMIT 1`);
const b1 = String(branches[0]!.id);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ($1, 'Second')`, [branches[0]!.organization_id]);
const staff = async (name: string, role = "student_counselor", branchId: string | null = b1, status = "active") => {
  const who = await newUser(name, status);
  await acl.assignRole({ userId: who, roleName: role, ...(branchId ? { branchId } : {}), actor: root });
  return who;
};
const amal = await staff("Amal Perera");
const bimal = await staff("Bimal Silva");
const chathu = await staff("Chathu Fernando");
const unnamed = await staff("  ");
const lecturer = await newUser("Lecturer Only");
await q(`INSERT INTO lecturer (user_id, full_name) VALUES ($1, 'Lecturer Only')`, [lecturer]);
await acl.assignRole({ userId: lecturer, roleName: "lecturer", branchId: b1, actor: root });
const gone = await staff("Gone Away", "student_counselor", b1, "disabled");
const plain = await newUser("No Role");

const subject = await id(`INSERT INTO subject (name) VALUES ('Physics')`);
const newCourse = (name: string, branchId: string) =>
  id(`INSERT INTO course (branch_id, subject_id, name, kind, learning_mode, delivery_mode, attendance_enabled) VALUES ($1, $2, $3, 'program', 'self_paced', 'online', false)`, [branchId, subject, name]);
const c1 = await newCourse("Physics Theory", b1);
const c2 = await newCourse("Other Branch Class", b2);

const read = (actor: string, extra: Partial<Parameters<typeof service.list>[0]> = {}) => service.list({ actor, ...extra });

describe("who may use messages", () => {
  test("lecturers without a staff role, disabled staff and users without a role are refused", async () => {
    for (const actor of [lecturer, gone, plain]) {
      await fails("forbidden", () => service.people({ actor }));
      await fails("forbidden", () => read(actor));
      await fails("forbidden", () => service.create({ actor, subject: "x", participantIds: [amal] }));
    }
  });

  test("people are active staff other than the caller, searched by name or email, with their roles and branches", async () => {
    const all = await service.people({ actor: amal });
    eq(all.map((p) => p.id).sort(), [root, bimal, chathu, unnamed].sort());
    eq(all.find((p) => p.id === bimal), { id: bimal, name: "Bimal Silva", roles: ["student_counselor"], branches: [(await q(`SELECT name FROM branch WHERE id = $1`, [b1]))[0]!.name] });
    eq(all.find((p) => p.id === unnamed)!.name.endsWith("@example.com"), true);
    eq((await service.people({ actor: amal, search: "bimal" })).map((p) => p.id), [bimal]);
    const email = String((await q(`SELECT email FROM "user" WHERE id = $1`, [chathu]))[0]!.email);
    eq((await service.people({ actor: amal, search: email })).map((p) => p.id), [chathu]);
    eq(await service.people({ actor: amal, search: "%" }), []);
  });

  test("only active staff can be added, and the request is checked", async () => {
    for (const other of [lecturer, gone, plain, crypto.randomUUID()]) await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: [bimal, other] }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "  ", participantIds: [bimal] }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "s".repeat(201), participantIds: [bimal] }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: [amal] }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: Array.from({ length: 51 }, () => crypto.randomUUID()) }));
    const tooMany = await service.create({ actor: amal, subject: "x", participantIds: Array.from({ length: 51 }, () => crypto.randomUUID()) }).then(() => "", (e: Error) => e.message);
    eq(tooMany, "A conversation can have at most 50 other people.");
    await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: [bimal], body: "b".repeat(4001) }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: [bimal], courseId: c2 }));
    await fails("invalid_input", () => service.create({ actor: amal, subject: "x", participantIds: [bimal], courseId: crypto.randomUUID() }));
    eq((await q(`SELECT count(*)::int AS n FROM message_thread`))[0]!.n, 0);
  });
});

describe("a conversation", () => {
  test("only its participants can see or write to it, root admin included", async () => {
    const { id: t } = await service.create({ actor: amal, subject: "Timetable", participantIds: [bimal, bimal, amal], courseId: c1, body: "  First  " });
    const seen = await service.thread({ actor: bimal, id: t });
    eq([seen.subject, seen.course?.name, seen.participants.map((p) => p.id), seen.messages.map((m) => [m.senderId, m.senderName, m.body]), seen.hasOlder], ["Timetable", "Physics Theory", [amal, bimal], [[amal, "Amal Perera", "First"]], false]);
    for (const actor of [chathu, root]) {
      await fails("not_found", () => service.thread({ actor, id: t }));
      await fails("not_found", () => service.send({ actor, id: t, body: "hi" }));
      await fails("not_found", () => service.markRead({ actor, id: t, upTo: seen.messages[0]!.id }));
      await fails("not_found", () => service.markUnread({ actor, id: t }));
      eq((await read(actor, { search: "Timetable" })).threads, []);
      eq((await read(actor)).total, 0);
    }
    await fails("invalid_input", () => service.send({ actor: bimal, id: t, body: "   " }));
    await fails("invalid_input", () => service.send({ actor: bimal, id: t, body: "b".repeat(4001) }));
    eq((await q(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1`, [t]))[0]!.n, 0);
  });

  test("unread counts other people's messages after the last read, and marking moves it only forward", async () => {
    const { id: t } = await service.create({ actor: amal, subject: "Unread", participantIds: [chathu] });
    const of = async (actor: string) => (await read(actor, { search: "Unread" })).threads[0]!.unread;
    eq([await of(amal), await of(chathu)], [0, 0]);
    await fails("operation_conflict", () => service.markUnread({ actor: chathu, id: t }));
    const one = await service.send({ actor: amal, id: t, body: "one" });
    const two = await service.send({ actor: amal, id: t, body: "two" });
    eq([await of(amal), await of(chathu)], [0, 2]);
    await service.markRead({ actor: chathu, id: t, upTo: one.id });
    eq(await of(chathu), 1);
    await service.markRead({ actor: chathu, id: t, upTo: two.id });
    await service.markRead({ actor: chathu, id: t, upTo: one.id });
    eq(await of(chathu), 0);
    eq(await of(amal), 0);
    await service.send({ actor: chathu, id: t, body: "reply" });
    await service.markUnread({ actor: chathu, id: t });
    eq([await of(chathu), await of(amal)], [1, 1]);

    const other = await service.create({ actor: amal, subject: "Elsewhere", participantIds: [chathu], body: "x" });
    const foreign = (await service.thread({ actor: chathu, id: other.id })).messages[0]!.id;
    await fails("not_found", () => service.markRead({ actor: chathu, id: t, upTo: foreign }));
  });

  test("messages sent at the same instant, or by a clock that stepped back, are stamped one after another", async () => {
    let at = new Date("2026-11-18T00:00:00Z");
    const still = createMessageService(db, { now: () => at });
    const { id: t } = await still.create({ actor: amal, subject: "Same time", participantIds: [chathu], body: "first" });
    const two = await still.send({ actor: amal, id: t, body: "two" });
    at = new Date("2026-11-17T00:00:00Z");
    await still.send({ actor: amal, id: t, body: "three" });
    await Promise.all(["a", "b", "c", "d"].map((body) => still.send({ actor: amal, id: t, body })));
    eq((await q(`SELECT count(*)::int AS n, count(DISTINCT sent_at)::int AS d FROM message WHERE thread_id = $1`, [t]))[0], { n: 7, d: 7 });
    eq((await still.thread({ actor: chathu, id: t })).messages.slice(0, 3).map((m) => m.body), ["first", "two", "three"]);
    await still.markRead({ actor: chathu, id: t, upTo: two.id });
    eq((await read(chathu, { search: "Same time" })).threads[0]!.unread, 5, "only what was shown is read");
    await q(`DELETE FROM message_thread WHERE id = $1`, [t]);
  });

  test("whether someone else has written is told for the whole conversation, not only the page", async () => {
    const { id: t } = await service.create({ actor: amal, subject: "Incoming", participantIds: [chathu], body: "mine" });
    const has = async (limit?: number) => (await service.thread({ actor: amal, id: t, limit })).hasIncoming;
    eq(await has(), false);
    await service.send({ actor: chathu, id: t, body: "theirs" });
    await service.send({ actor: amal, id: t, body: "mine again" });
    eq(await has(1), true);
    await q(`DELETE FROM message_thread WHERE id = $1`, [t]);
  });

  test("a message stored with microseconds is fully read after being marked", async () => {
    const { id: t } = await service.create({ actor: bimal, subject: "Precise", participantIds: [chathu] });
    const m = await id(`INSERT INTO message (thread_id, sender_id, body, sent_at) VALUES ($1, $2, 'micro', '2026-11-20T00:00:00.123456Z')`, [t, bimal]);
    await service.markRead({ actor: chathu, id: t, upTo: m });
    eq((await read(chathu, { search: "Precise" })).threads[0]!.unread, 0);
    await service.markUnread({ actor: chathu, id: t });
    eq((await read(chathu, { search: "Precise" })).threads[0]!.unread, 1);
    await q(`DELETE FROM message_thread WHERE id = $1`, [t]);
  });

  test("the list is newest activity first, searchable, filterable and paged; messages page from the newest", async () => {
    await q(`DELETE FROM message_thread`);
    const a = await service.create({ actor: amal, subject: "Alpha 100% plan", participantIds: [bimal], courseId: c1, body: "apples" });
    const b = await service.create({ actor: bimal, subject: "Bravo", participantIds: [amal], body: "bananas" });
    const c = await service.create({ actor: amal, subject: "Charlie", participantIds: [chathu] });
    await service.send({ actor: bimal, id: a.id, body: "x".repeat(300) });
    const first = await read(amal);
    eq([first.threads.map((t) => t.id), first.total, first.matching, first.unreadThreads], [[a.id, c.id, b.id], 3, 3, 2]);
    eq(first.threads[0]!.others, [{ id: bimal, name: "Bimal Silva" }]);
    eq([first.threads[0]!.lastMessage!.senderId, first.threads[0]!.lastMessage!.body.length, first.threads[0]!.lastActivityAt === first.threads[0]!.lastMessage!.sentAt], [bimal, 200, true]);
    eq(first.threads[1]!.lastMessage, null);
    for (const [search, ids] of [["100%", [a.id]], ["bananas", [b.id]], ["physics", [a.id]], ["chathu", [c.id]], ["amal", []], ["nothing", []]] as const)
      eq((await read(amal, { search })).threads.map((t) => t.id), [...ids], search);
    const unread = await read(amal, { unreadOnly: true });
    eq([unread.threads.map((t) => t.id), unread.matching, unread.total], [[a.id, b.id], 2, 3]);
    const page = await read(amal, { limit: 1 });
    eq([page.threads.map((t) => t.id), page.matching], [[a.id], 3]);

    for (const body of ["m1", "m2", "m3"]) await service.send({ actor: amal, id: c.id, body });
    const newest = await service.thread({ actor: chathu, id: c.id, limit: 2 });
    eq([newest.messages.map((m) => m.body), newest.hasOlder], [["m2", "m3"], true]);
    const whole = await service.thread({ actor: chathu, id: c.id, limit: 3 });
    eq([whole.messages.map((m) => m.body), whole.hasOlder], [["m1", "m2", "m3"], false]);
  });

  test("someone who is no longer staff keeps their place in the history but cannot get in", async () => {
    const leaver = await staff("Leaving Soon");
    const { id: t } = await service.create({ actor: leaver, subject: "Handover", participantIds: [amal], body: "notes" });
    await q(`UPDATE "user" SET status = 'disabled' WHERE id = $1`, [leaver]);
    eq((await service.thread({ actor: amal, id: t })).messages[0]!.senderName, "Leaving Soon");
    await fails("forbidden", () => service.thread({ actor: leaver, id: t }));
  });
});
