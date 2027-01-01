/**
 * The student portal's library: what is listed where, what can be bought and from which branch, and when an order can be cancelled.
 */
import { afterAll, describe, test } from "bun:test";
import { createContentService, createPortalMaterialService } from "../src";
import { eq, fails } from "./helpers";
import { createScenarioDb } from "./setup";

const { db, q, id, close } = await createScenarioDb({ dateOnly: true });
afterAll(async () => {
  await close();
});

const ungrouped = (courses: { items: { contentId: string }[] }[], available: { contentId: string; title: string }[]) =>
  available.filter((a) => !courses.some((c) => c.items.some((i) => i.contentId === a.contentId))).map((a) => a.title);
const store = (on: boolean) => q(`UPDATE organization SET timezone = 'UTC', enabled_modules = $1::jsonb`, [JSON.stringify({ content_store: on })]);
await store(true);
const org = `(SELECT id FROM organization)`;
const b1 = String((await q(`SELECT id FROM branch LIMIT 1`))[0]!.id);
await q(`UPDATE branch SET name = 'Main' WHERE id = $1`, [b1]);
const b2 = await id(`INSERT INTO branch (organization_id, name) VALUES (${org}, 'Kandy')`);
const b3 = await id(`INSERT INTO branch (organization_id, name) VALUES (${org}, 'Elsewhere')`);
const clock = () => new Date("2027-03-10T09:00:00Z");
const portal = createPortalMaterialService(db, { now: clock });
const content = createContentService(db, { now: clock });
const lec = await id(`INSERT INTO lecturer (full_name) VALUES ('Mr Silva')`);
const subj = await id(`INSERT INTO subject (name) VALUES ('Maths')`);
const actor = await id(`INSERT INTO "user" (email) VALUES ('pupil@example.com')`);
const course = (name: string) => id(`INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) VALUES ($1,$2,$3,'class','scheduled',false)`, [subj, b1, name]);
const maths = await course("Maths");
const owing = await course("Owing");

let n = 0;
async function item(title: string, o: { kind?: string; access?: string; price?: number; status?: string; branches?: string[] } = {}) {
  const kind = o.kind ?? "recording";
  const made = await id(`INSERT INTO content_item (lecturer_id, kind, title, description, external_url, access_type, price, status) VALUES ($1,$2,$3,'About it',$4,$5,$6,$7)`, [
    lec, kind, title, kind === "recording" ? "https://video.example/x" : null, o.access ?? "course", o.price ?? null, o.status ?? "published",
  ]);
  for (const b of o.branches ?? []) await q(`INSERT INTO content_branch (content_id, branch_id) VALUES ($1,$2)`, [made, b]);
  return made;
}
const attach = (c: string, i: string, section: string | null = null, position = 0) => q(`INSERT INTO course_content (course_id, content_id, section_id, position) VALUES ($1,$2,$3,$4)`, [c, i, section, position]);
async function student(branches: string[] = [b1]) {
  const s = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,'Pupil','2014-05-01')`, [`M${++n}`]);
  for (const [i, b] of branches.entries()) await q(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,$3)`, [s, b, i === 0]);
  await q(`INSERT INTO enrollment (course_id, student_id, access_starts_on) VALUES ($1,$2,'2027-01-01')`, [maths, s]);
  await q(`INSERT INTO enrollment (course_id, student_id, access_starts_on, access_status) VALUES ($1,$2,'2027-01-01','restricted')`, [owing, s]);
  return s;
}

const unit = await id(`INSERT INTO course_section (course_id, title, position) VALUES ($1,'Unit 1',1)`, [maths]);
const second = await item("Second lesson");
const first = await item("First lesson");
const intro = await item("Welcome");
const draft = await item("Draft lesson", { status: "draft" });
const locked = await item("Locked lesson");
const free = await item("Free notes", { access: "free_registered", branches: [b1] });
const paid = await item("Paid pack", { access: "paid", price: 500, branches: [b1, b3] });
const book = await item("Workbook", { kind: "physical_book", access: "paid", price: 900, branches: [b1, b2] });
const away = await item("Away only", { access: "paid", price: 100, branches: [b3] });
await attach(maths, second, unit, 2);
await attach(maths, first, unit, 1);
await attach(maths, intro, null, 5);
await attach(maths, draft);
await attach(owing, locked);
// Open to the student as a free item, but the course it sits in is one they cannot study now.
await attach(owing, free);

describe("the list", () => {
  test("groups what can be opened by the courses being studied, and offers only the student's branches", async () => {
    const s = await student();
    const l = await portal.list(s);
    eq(l.available.map((a) => a.title), ["First lesson", "Free notes", "Second lesson", "Welcome"]);
    eq(ungrouped(l.courses, l.available), ["Free notes"]);
    eq(l.courses.map((c) => [c.name, c.items.map((i) => [i.contentId, i.section])]), [["Maths", [[intro, null], [first, "Unit 1"], [second, "Unit 1"]]]]);
    eq(l.store.map((o) => [o.title, o.price, o.branches.map((b) => b.name)]), [["Paid pack", "500.00", ["Main"]], ["Workbook", "900.00", ["Main"]]]);
    eq(l.orders, []);
    // Nothing that opens an item is in the list.
    eq(JSON.stringify(l).includes("video.example"), false);
  });

  test("with the store off nothing is for sale", async () => {
    const s = await student();
    await store(false);
    try {
      eq((await portal.list(s)).store, []);
      await fails("module_disabled", () => portal.buy({ studentId: s, contentId: paid, actor }));
    } finally {
      await store(true);
    }
  });
});

describe("what was paid for, with the store switched off", () => {
  test("stays listed and openable for the buyer only, and an unpaid order is put away", async () => {
    const buyer = await student();
    const other = await student();
    await portal.buy({ studentId: buyer, contentId: paid, actor });
    await portal.buy({ studentId: buyer, contentId: book, actor });
    await q(`UPDATE content_purchase SET status = 'paid' WHERE student_id = $1`, [buyer]);
    await portal.buy({ studentId: other, contentId: paid, actor });
    await store(false);
    try {
      const l = await portal.list(buyer);
      eq(l.available.filter((a) => a.contentId === paid).map((a) => a.via), ["purchase"]);
      eq(l.orders.map((o) => [o.title, o.status, o.cancellable]), [["Workbook", "paid", false]]);
      eq(l.store, []);
      eq((await content.openContent({ studentId: buyer, contentId: paid })).via, "purchase");
      eq((await content.canViewContent({ studentId: buyer, contentId: paid })).allowed, true);
      const o = await portal.list(other);
      eq([o.available.some((a) => a.contentId === paid), o.orders], [false, []]);
      await fails("module_disabled", () => content.openContent({ studentId: other, contentId: paid }));
      await fails("module_disabled", () => portal.buy({ studentId: buyer, contentId: away, actor }));
    } finally {
      await store(true);
    }
  });

  test("in a course's own list the buyer keeps it too", async () => {
    const buyer = await student();
    const other = await student();
    const kept = await item("Kept pack", { access: "paid", price: 50, branches: [b1] });
    await attach(maths, kept, null, 9);
    // In a course they study it is already open to them, so the sale is made at the desk.
    await content.purchase({ studentId: buyer, contentId: kept, actor });
    await q(`UPDATE content_purchase SET status = 'paid' WHERE student_id = $1`, [buyer]);
    await store(false);
    try {
      const has = async (studentId: string) => (await content.listCourseContent({ courseId: maths, studentId })).some((i) => i.contentId === kept);
      eq([await has(buyer), await has(other)], [true, false]);
      // Being in the course does not get a paid item past the switch.
      await fails("module_disabled", () => content.openContent({ studentId: other, contentId: kept }));
    } finally {
      await store(true);
      await q(`UPDATE content_item SET status = 'draft' WHERE id = $1`, [kept]);
    }
  });
});

describe("buying", () => {
  test("only what the student is offered, from their own branch", async () => {
    const s = await student();
    await fails("content_invalid", () => portal.buy({ studentId: s, contentId: away, actor }));
    await fails("content_invalid", () => portal.buy({ studentId: s, contentId: paid, branchId: b3, actor }));
    await fails("content_invalid", () => portal.buy({ studentId: s, contentId: first, actor }));
    eq((await portal.buy({ studentId: s, contentId: paid, actor })).purchase.branchId, b1);
    // Asked again, the same order.
    eq((await portal.buy({ studentId: s, contentId: paid, actor })).existing, true);
    const l = await portal.list(s);
    eq(l.orders.map((o) => [o.title, o.status, o.cancellable]), [["Paid pack", "pending", true]]);
    eq(l.store.map((o) => o.title), ["Workbook"]);
    eq(l.available.some((a) => a.contentId === paid), false);
  });

  test("two of the student's branches: the primary one unless another is named", async () => {
    const s = await student([b2, b1]);
    eq((await portal.buy({ studentId: s, contentId: book, actor })).purchase.branchId, b2);
    const t = await student([b2, b1]);
    eq((await portal.buy({ studentId: t, contentId: book, branchId: b1, actor })).purchase.branchId, b1);
  });

  test("once money is on the invoice it cannot be cancelled; a paid book waits for collection", async () => {
    const s = await student();
    const { invoiceId, purchase } = await portal.buy({ studentId: s, contentId: book, actor });
    const method = await id(`INSERT INTO payment_method (organization_id, type, label) VALUES ((SELECT id FROM organization), 'cash', 'Desk ' || $1)`, [n]);
    // One statement: a verified payment must match its allocations when it is committed (E3).
    await q(
      `WITH p AS (INSERT INTO payment (student_id, branch_id, payment_method_id, amount, status, paid_on, verified_by, verified_at) VALUES ($1,$2,$3,100,'verified','2027-03-10',$4,now()) RETURNING id)
       INSERT INTO payment_allocation (payment_id, student_id, invoice_id, invoice_item_id, amount) SELECT p.id, $1, i.invoice_id, i.id, 100 FROM p, invoice_item i WHERE i.invoice_id = $5`,
      [s, b1, method, actor, invoiceId],
    );
    eq((await portal.list(s)).orders.map((o) => o.cancellable), [false]);
    await fails("content_invalid", () => content.cancelPurchase({ purchaseId: purchase.id, actor }));
    await q(`UPDATE content_purchase SET status = 'paid' WHERE id = $1`, [purchase.id]);
    eq((await portal.list(s)).orders.map((o) => [o.status, o.handedOverAt, o.cancellable]), [["paid", null, false]]);
  });

  test("a paid recording is opened from the list, not from the orders", async () => {
    const s = await student();
    const { purchase } = await portal.buy({ studentId: s, contentId: paid, actor });
    await q(`UPDATE content_purchase SET status = 'paid' WHERE id = $1`, [purchase.id]);
    const l = await portal.list(s);
    eq([l.orders, l.available.find((a) => a.contentId === paid)?.via], [[], "purchase"]);
  });
});
