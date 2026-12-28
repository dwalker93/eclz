/** What the portals read: a notice feed that names which children each notice is for, and a person's own in-app alerts. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createNoticeService, createNotificationService } from "../src";
import { eq } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const clock = new Date("2026-11-16T10:00:00Z");
const notices = createNoticeService(db, { now: () => clock });
const notifications = createNotificationService(db, { now: () => clock });
let n = 0;
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`i${++n}@example.com`]);
const branch = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
const root = await newUser();
await createAccessControlService(db).assignRole({ userId: root, roleName: "root_admin", actor: root });
const mkStudent = async () => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2014-05-01')`, [`I${++n}`, `Kid ${n}`]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) VALUES ($1,$2,true,'2026-01-01')`, [s, branch]);
  return s;
};

describe("notice feed", () => {
  test("says which of the students each notice is for, and nothing about its audience or author", async () => {
    const [a, b, stranger] = [await mkStudent(), await mkStudent(), await mkStudent()];
    const post = (title: string, students?: string[]) =>
      notices.create({ actor: root, branchId: null, title, body: "b", targets: students?.map((s) => ({ type: "student" as const, id: s })) });
    await post("everyone");
    await post("only a", [a]);
    await post("b and a stranger", [b, stranger]);
    await post("only the stranger", [stranger]);
    const feed = await notices.portalFeed([a, b]);
    const by = new Map(feed.notices.map((x) => [x.title, x.studentIds]));
    eq([...by.keys()].sort(), ["b and a stranger", "everyone", "only a"]);
    eq(by.get("everyone"), [a, b]);
    eq(by.get("only a"), [a]);
    eq(by.get("b and a stranger"), [b]);
    eq(Object.keys(feed.notices[0]!).sort(), ["body", "expiresAt", "id", "publishedAt", "studentIds", "title"]);
    eq(feed.timeZone, "Asia/Colombo");
    eq((await notices.portalFeed([])).notices, []);
  });
});

describe("a person's alerts", () => {
  const add = (userId: string, at: string, channel = "in_app") =>
    id(
      `INSERT INTO notification (user_id, channel, event, event_key, payload, status, sent_at, created_at) VALUES ($1,$2,'attendance_marked',$3,'{"studentName":"Kid","courseName":"Maths","sessionDate":"2026-11-16"}','sent',$4,$4)`,
      [userId, channel, `k${++n}`, at],
    );

  test("are only their own in-app ones, newest first, with wording and nothing about delivery", async () => {
    const [me, other] = [await newUser(), await newUser()];
    const older = await add(me, "2026-11-15T08:00:00Z");
    const newer = await add(me, "2026-11-16T08:00:00Z");
    await add(me, "2026-11-16T09:00:00Z", "sms");
    await add(other, "2026-11-16T09:00:00Z");
    const inbox = await notifications.inbox({ userId: me });
    eq(inbox.notifications.map((x) => x.id), [newer, older]);
    eq(inbox.unread, 2);
    eq(await notifications.unreadCount(me), 2);
    eq(Object.keys(inbox.notifications[0]!).sort(), ["body", "createdAt", "event", "id", "readAt", "subject"]);
    eq(inbox.notifications[0]!.body.includes("Maths"), true);
    // the count is of everything unread, not of what the page lists
    const one = await notifications.inbox({ userId: me, limit: 1 });
    eq([one.notifications.length, one.unread], [1, 2]);
  });

  test("marking all stops at the one named, to the microsecond, and never touches another person's", async () => {
    const [me, other] = [await newUser(), await newUser()];
    await add(me, "2026-11-15T08:00:00.000001Z");
    const named = await add(me, "2026-11-15T08:00:00.123456Z");
    const later = await add(me, "2026-11-15T08:00:00.123457Z");
    const theirs = await add(other, "2026-11-10T08:00:00Z");
    eq(await notifications.markReadUpTo({ userId: me, upTo: theirs }), 0);
    eq(await notifications.markReadUpTo({ userId: other, upTo: named }), 0);
    eq(await notifications.markReadUpTo({ userId: me, upTo: named }), 2);
    const inbox = await notifications.inbox({ userId: me });
    eq(inbox.notifications.filter((x) => !x.readAt).map((x) => x.id), [later]);
    eq(await notifications.unreadCount(other), 1);
    // an SMS row named by its owner marks nothing
    const sms = await add(me, "2026-11-20T00:00:00Z", "sms");
    eq(await notifications.markReadUpTo({ userId: me, upTo: sms }), 0);
    eq(await notifications.unreadCount(me), 1);
  });
});
