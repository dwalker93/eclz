/** The admin Purchases screen: branch scope, filters, the reversed-payment flag, what can be done with a purchase, sale choices and the audit trail. */
import { afterAll, describe, test } from "bun:test";
import { createAccessControlService, createContentService, createPaymentService, createPurchaseAdminService, hmacSigner } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const store = (on: boolean) => q(`UPDATE organization SET enabled_modules = $1::jsonb`, [JSON.stringify({ content_store: on })]);
await store(true);
await q(`UPDATE organization SET timezone = 'Asia/Colombo'`);
let clock = new Date("2027-03-10T10:00:00Z");
const content = createContentService(db, { now: () => clock });
const reads = createPurchaseAdminService(db);
const pay = createPaymentService(db, { signer: hmacSigner("s"), now: () => clock, hooks: content.hooks });
const acl = createAccessControlService(db);

let n = 0;
const newUser = (name = "") => id(`INSERT INTO "user" (email, name, status) VALUES ($1, $2, 'active')`, [`p${++n}@example.com`, name]);
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Colombo' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES ((SELECT id FROM organization), 'Kandy')`);
const root = await newUser("Root Person");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const desk = await newUser("Dee Desk");
await acl.assignRole({ userId: desk, roleName: "student_counselor", branchId: b1, actor: root });
const cashier = await newUser();
await acl.assignRole({ userId: cashier, roleName: "payment_handler", branchId: b1, actor: root });

const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const mkStudent = async (name: string, no: string, branch: string, status = "active") => {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth, status) VALUES ($1,$2,'2014-05-01',$3)`, [no, name, status]);
  await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true)`, [s, branch]);
  return s;
};
const amal = await mkStudent("Amal Perera", "ST-100", b1);
const bimal = await mkStudent("Bimal Silva", "ST-200", b2);
await mkStudent("Amali Gone", "ST-300", b1, "suspended");

const item = async (title: string, kind: "physical_book" | "recording", branchIds: string[], publish = true, accessType: "paid" | "free_registered" = "paid") => {
  const made = await content.createItem({ lecturerId: lec, kind, title, accessType, ...(accessType === "paid" ? { price: 500 } : {}), branchIds, ...(kind === "recording" ? { externalUrl: "https://a.b" } : {}) });
  if (publish) await content.setStatus({ actor: root, contentId: made.id, status: "published" });
  return made.id;
};
const book = await item("Physics 100% book", "physical_book", [b1, b2]);
const video = await item("Revision video", "recording", [b1]);
const kandyBook = await item("Kandy book", "physical_book", [b2]);
await item("Draft book", "physical_book", [b1], false);
await item("Free video", "recording", [b1], true, "free_registered");

const buy = async (studentId: string, contentId: string, branchId: string, at: string) => {
  clock = new Date(at);
  return content.purchase({ actor: desk, studentId, contentId, branchId });
};
const cash = async (studentId: string, invoiceId: string, branchId: string, amount = "500.00") =>
  (await pay.recordCashPayment({ studentId, branchId, amount, invoiceIds: [invoiceId], recordedBy: root } as never)).payment.id as string;

// 23:00 on the 9th in UTC is already the 10th in Colombo.
const first = await buy(amal, book, b1, "2027-03-09T23:00:00Z");
const second = await buy(amal, video, b1, "2027-03-11T05:00:00Z");
const third = await buy(bimal, kandyBook, b2, "2027-03-12T05:00:00Z");
clock = new Date("2027-03-13T05:00:00Z");

const list = async (over: Partial<Parameters<typeof reads.list>[1]> = {}, actor = root) => reads.list(actor, { limit: 20, offset: 0, ...over });
const ids = async (over: Partial<Parameters<typeof reads.list>[1]> = {}, actor = root) => (await list(over, actor)).purchases.map((p) => p.id);
const [p1, p2, p3] = [first.purchase.id, second.purchase.id, third.purchase.id];

describe("list", () => {
  test("newest first, with names, cards and paging", async () => {
    const r = await list();
    eq(r.purchases.map((p) => p.id), [p3, p2, p1]);
    const row = r.purchases[2]!;
    eq([row.studentName, row.studentNo, row.contentTitle, row.branchName, row.price, row.channel, row.paymentReversed], ["Amal Perera", "ST-100", "Physics 100% book", "Colombo", "500.00", "physical", false]);
    eq([r.total, r.summary], [3, { total: 3, paid: 0, pending: 3, waiting: 0 }]);
    const page = await list({ limit: 1, offset: 1 });
    eq([page.purchases.map((p) => p.id), page.total], [[p2], 3]);
  });

  test("search and filters, with days read in the organization's zone", async () => {
    eq(await ids({ search: " bimal " }), [p3]);
    eq(await ids({ search: "ST-100" }), [p2, p1]);
    eq(await ids({ search: "revision" }), [p2]);
    eq(await ids({ search: "%" }), [p1]);
    eq(await ids({ channel: "online" }), [p2]);
    eq(await ids({ status: "paid" }), []);
    eq(await ids({ branchId: b2 }), [p3]);
    eq(await ids({ from: "2027-03-10", to: "2027-03-10" }), [p1]);
    eq(await ids({ from: "2027-03-11" }), [p3, p2]);
    eq(await ids({ to: "2027-03-09" }), []);
    // The cards do not shrink with the filters.
    eq((await list({ search: "bimal" })).summary.total, 3);
  });

  test("only the person's branches; without the permission, nothing", async () => {
    const r = await list({}, desk);
    eq([r.purchases.map((p) => p.id), r.total, r.summary.total], [[p2, p1], 2, 2]);
    eq(await ids({ branchId: b2 }, desk), []);
    await fails("forbidden", () => list({}, cashier));
    await fails("forbidden", () => reads.detail(cashier, p1));
    await fails("forbidden", () => reads.options(cashier));
    await fails("forbidden", () => reads.students(cashier, "am"));
    await fails("not_found", () => reads.detail(desk, p3));
  });
});

describe("sale choices", () => {
  test("published paid items, in the person's branches", async () => {
    const all = await reads.options(root);
    eq(all.items.map((i) => [i.title, i.branchIds.length]), [["Kandy book", 1], ["Physics 100% book", 2], ["Revision video", 1]]);
    const own = await reads.options(desk);
    eq([own.branches.map((b) => b.name), own.items.map((i) => [i.title, i.branchIds.length])], [["Colombo"], [["Physics 100% book", 1], ["Revision video", 1]]]);
  });
  test("active students of the person's branches, by name or number", async () => {
    eq((await reads.students(root, "am")).map((s) => s.name), ["Amal Perera"]);
    eq((await reads.students(root, "ST-2")).map((s) => s.studentNo), ["ST-200"]);
    eq(await reads.students(desk, "bim"), []);
    eq(await reads.students(root, "a"), []);
    eq(await reads.students(root, "%%"), []);
  });
});

describe("from sale to handover", () => {
  test("what can be done follows payment; a void after handover is flagged; every step is recorded", async () => {
    let d = await reads.detail(root, p1);
    eq([d.canCancel, d.canHandOver, d.invoiceStatus, d.invoiceDueDate], [true, false, "pending", "2027-03-17"]);
    await cash(amal, first.invoiceId, b1, "100.00");
    d = await reads.detail(root, p1);
    eq([d.status, d.canCancel], ["pending", false]);
    const rest = await cash(amal, first.invoiceId, b1, "400.00");
    d = await reads.detail(root, p1);
    eq([d.status, d.canHandOver, d.canCancel], ["paid", true, false]);
    eq(await ids({ handover: "waiting" }), [p1]);
    eq((await list()).summary, { total: 3, paid: 1, pending: 2, waiting: 1 });
    await content.handOver({ purchaseId: p1, handedOverBy: desk });
    d = await reads.detail(root, p1);
    eq([d.canHandOver, d.handedOverByName, d.paymentReversed], [false, "Dee Desk", false]);
    eq(await ids({ handover: "done" }), [p1]);
    eq(await ids({ handover: "waiting" }), []);
    eq(await ids({ handover: "reversed" }), []);
    await pay.voidPayment({ paymentId: rest, voidedBy: root, reason: "bounced" });
    d = await reads.detail(root, p1);
    eq([d.status, d.paymentReversed], ["paid", true]);
    eq(await ids({ handover: "reversed" }), [p1]);
    // Paid again: there is nothing left to follow up, though the earlier void is still on record.
    await cash(amal, first.invoiceId, b1, "400.00");
    eq([(await reads.detail(root, p1)).paymentReversed, await ids({ handover: "reversed" })], [false, []]);
    // A void on something never handed over only sends it back to pending.
    const clip = await buy(bimal, video, b1, "2027-03-13T06:00:00Z");
    await pay.voidPayment({ paymentId: await cash(bimal, clip.invoiceId, b1), voidedBy: root, reason: "bounced" });
    d = await reads.detail(root, clip.purchase.id);
    eq([d.status, d.paymentReversed], ["pending", false]);
    eq(await ids({ handover: "reversed" }), []);
    await content.cancelPurchase({ actor: desk, purchaseId: clip.purchase.id }).catch(() => undefined);

    await content.cancelPurchase({ actor: desk, purchaseId: p2 });
    await content.cancelPurchase({ actor: desk, purchaseId: p2 });
    const trail = async (purchaseId: string) =>
      (await q(`SELECT action, actor_user_id FROM audit_log WHERE entity_type = 'content_purchase' AND entity_id = $1 ORDER BY created_at, id`, [purchaseId])).map((r) => [r.action, r.actor_user_id]);
    eq(await trail(p1), [["content_purchase.create", desk], ["content_purchase.hand_over", desk]]);
    eq(await trail(p2), [["content_purchase.create", desk], ["content_purchase.cancel", desk]]);
    // Asking again for a waiting purchase changes nothing and records nothing.
    await buy(bimal, kandyBook, b2, "2027-03-14T05:00:00Z");
    eq((await trail(p3)).length, 1);
  });

  test("with the store off, records stay but nothing can be done", async () => {
    const extra = await buy(bimal, book, b1, "2027-03-15T05:00:00Z");
    const count = (await list()).total;
    const unhanded = await buy(amal, kandyBook, b2, "2027-03-16T05:00:00Z");
    await cash(amal, unhanded.invoiceId, b2);
    eq((await reads.detail(root, unhanded.purchase.id)).canHandOver, true);
    await store(false);
    eq((await list()).total, count + 1);
    const d = await reads.detail(root, extra.purchase.id);
    eq([d.canCancel, d.canHandOver], [false, false]);
    eq((await reads.detail(root, unhanded.purchase.id)).canHandOver, false);
    const o = await reads.options(root);
    eq([o.storeOn, o.items], [false, []]);
    await fails("module_disabled", () => content.cancelPurchase({ purchaseId: extra.purchase.id }));
    await store(true);
  });
});

describe("who may be sold to at the desk", () => {
  test("only students the seller can reach, checked before anything is written or told back", async () => {
    const loose = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('ST-900','No Branch','2014-05-01')`);
    // A student of the desk's branch with one purchase waiting, made here.
    const dina = await mkStudent("Dina Desk", "ST-800", b1);
    await content.purchase({ actor: desk, studentId: dina, contentId: book, branchId: b1 });
    const count = async () => Number((await q(`SELECT count(*)::int AS n FROM content_purchase`))[0]!.n);
    const before = await count();
    const sell = (actor: string, studentId: string) => content.purchase({ actor, studentId, contentId: book, branchId: b1, atDesk: true });
    await fails("forbidden", () => sell(desk, bimal));
    await fails("forbidden", () => sell(desk, loose));
    // Bimal's earlier purchase is not revealed either.
    await fails("forbidden", () => content.purchase({ actor: desk, studentId: bimal, contentId: kandyBook, branchId: b1, atDesk: true }));
    await fails("forbidden", () => sell(cashier, dina));
    eq(await count(), before);
    eq((await sell(desk, dina)).existing, true);
    const sold = await sell(root, loose);
    eq(sold.existing, false);
    await content.cancelPurchase({ actor: root, purchaseId: sold.purchase.id });
  });
});
