import { expect, test, type Page } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const id = async (q: string, args: unknown[]) => (await first<{ id: string }>(q, args))!.id;

test.describe.serial("teacher payouts", () => {
  test.use({ storageState: stateFile("root") });
  let lecturer = "";
  let second: { paymentId: string };

  /** A lecturer teaching a course of their own at 10% commission, with one student to collect from. */
  async function teacher(name: string) {
    const lec = await id("INSERT INTO lecturer (full_name) VALUES ($1) RETURNING id", [name]);
    const branch = await id("SELECT branch_id AS id FROM course WHERE name = 'Grade 10 Maths'", []);
    const course = await id(
      "INSERT INTO course (subject_id, branch_id, name, kind, learning_mode, attendance_enabled) SELECT subject_id, branch_id, $1, 'program', 'self_paced', false FROM course WHERE name = 'Grade 10 Maths' RETURNING id",
      [`${name} course`],
    );
    await first("INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1,$2,true,100) RETURNING course_id", [course, lec]);
    await first("INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1,'percent',10,'2026-01-01') RETURNING id", [lec]);
    const fee = await id("INSERT INTO fee_structure (branch_id, course_id, name, is_default, billing_type) VALUES ($1,$2,'Package',true,'one_time_package') RETURNING id", [branch, course]);
    return { lecturer: lec, branch, course, fee };
  }

  /** Records a cash payment through the running API, which is what earns the commission. */
  async function collect(page: Page, t: Awaited<ReturnType<typeof teacher>>, studentNo: string, amount: number, reference: string) {
    const student = await id("INSERT INTO student (student_no, full_name, date_of_birth) VALUES ($1,$2,'2010-01-01') RETURNING id", [studentNo, `Student ${studentNo}`]);
    const enrolment = await id("INSERT INTO enrollment (course_id, student_id) VALUES ($1,$2) RETURNING id", [t.course, student]);
    const invoice = await id(
      "INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1,$2,'2026-12-01','2027-01-31',$3,0,$3,'pending') RETURNING id",
      [student, t.branch, amount],
    );
    await first("INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES ($1,'package_fee',$2,$3,$4,'Fee') RETURNING id", [invoice, amount, enrolment, t.fee]);
    const res = await page.request.post("/api/v1/admin/payments/cash", {
      headers: { origin: new URL(page.url()).origin },
      data: { studentId: student, branchId: t.branch, amount: amount.toFixed(2), invoiceIds: [invoice], referenceNo: reference },
    });
    expect(res.status(), await res.text()).toBe(200);
    return { paymentId: ((await res.json()) as { payment: { id: string } }).payment.id };
  }

  test("payments earn commission; creates, approves after a void, and pays", async ({ page }) => {
    await page.goto("/teacher-payouts");
    const t = await teacher("Payout Probe");
    lecturer = t.lecturer;
    await collect(page, t, "PO-001", 2000, "PAYOUT-A");
    second = await collect(page, t, "PO-002", 1000, "PAYOUT-B");
    await page.reload();
    const unpaid = page.getByRole("list", { name: "Unpaid earnings" });
    await expect(unpaid.getByRole("listitem").filter({ hasText: "Payout Probe" })).toContainText("LKR 2,700.00");
    await page.getByRole("button", { name: "Create payout for Payout Probe" }).click();
    const dialog = page.getByRole("dialog", { name: "Create payout" });
    await expect(dialog.getByText("LKR 2,700.00")).toBeVisible();
    await dialog.getByLabel("Include earnings up to").fill("2099-01-01");
    await expect(dialog.getByText("The last day cannot be after today.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Create draft" })).toBeDisabled();
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    await dialog.getByLabel("Include earnings up to").fill(today);
    await dialog.getByRole("button", { name: "Create draft" }).click();

    const sheet = page.getByRole("dialog", { name: "Payout Probe" });
    await expect(sheet.getByText("Entries (2)")).toBeVisible();
    await expect(sheet.getByText("10% commission").first()).toBeVisible();
    await expect(sheet.getByText("PAYOUT-A").first()).toBeVisible();

    // A payment behind the second entry is voided while the approval is being confirmed.
    await sheet.getByRole("button", { name: "Approve" }).click();
    const confirm = page.getByRole("dialog", { name: "Approve payout" });
    await expect(confirm.getByText("You are approving LKR 2,700.00")).toBeVisible();
    const voided = await page.request.post(`/api/v1/admin/payments/${second.paymentId}/void`, { headers: { origin: new URL(page.url()).origin }, data: { reason: "bounced" } });
    expect(voided.status(), await voided.text()).toBe(200);
    await confirm.getByRole("button", { name: "Approve" }).click();
    await expect(confirm.getByRole("alert")).toContainText("The amount changed");
    await expect(confirm.getByText("You are approving LKR 1,800.00")).toBeVisible();
    expect((await first<{ status: string }>("SELECT status FROM teacher_payout WHERE lecturer_id = $1", [lecturer]))!.status).toBe("draft");
    await confirm.getByRole("button", { name: "Approve" }).click();
    await expect(confirm).toBeHidden();
    await expect(sheet.getByText("Entries (3)")).toBeVisible();
    await expect(sheet.getByText("Reversal", { exact: true })).toBeVisible();
    await page.screenshot({ path: process.env.PAYOUT_SHOT ?? "report/payouts.png" });

    await sheet.getByRole("button", { name: "Mark as paid" }).click();
    const paid = page.getByRole("dialog", { name: "Mark as paid" });
    await paid.getByRole("button", { name: "Mark as paid" }).click();
    await expect(paid.getByText("Enter the payment reference.")).toBeVisible();
    await paid.getByLabel("Payment reference").fill("E2E-PAYOUT-1");
    await paid.getByRole("button", { name: "Mark as paid" }).click();
    await expect(paid).toBeHidden();
    await expect(sheet.getByText("E2E-PAYOUT-1")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Mark as paid" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await page.getByRole("tab", { name: /Paid/ }).click();
    await page.getByLabel("Lecturer").fill("Payout Probe");
    await expect(page.getByText("Showing 1–1 of 1")).toBeVisible();

  });

  test("discards a draft, and its earnings return to the balance", async ({ page }) => {
    await page.goto("/teacher-payouts");
    await collect(page, await teacher("Discard Probe"), "PO-003", 500, "PAYOUT-C");
    await page.reload();
    await page.getByRole("button", { name: "Create payout for Discard Probe" }).click();
    await page.getByRole("dialog", { name: "Create payout" }).getByRole("button", { name: "Create draft" }).click();
    const sheet = page.getByRole("dialog", { name: "Discard Probe" });
    await sheet.getByRole("button", { name: "Discard" }).click();
    const dialog = page.getByRole("dialog", { name: "Discard draft" });
    await dialog.getByLabel("Reason (optional)").fill("e2e");
    await dialog.getByRole("button", { name: "Discard draft" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Draft discarded." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create payout for Discard Probe" })).toBeVisible();
  });

  test("a slow refresh says nothing on a payout opened meanwhile", async ({ page }) => {
    await page.goto("/teacher-payouts");
    await collect(page, await teacher("Slow Probe"), "PO-004", 500, "PAYOUT-D");
    await collect(page, await teacher("Other Probe"), "PO-005", 500, "PAYOUT-E");
    await page.reload();
    for (const name of ["Slow Probe", "Other Probe"]) {
      await page.getByRole("button", { name: `Create payout for ${name}` }).click();
      await page.getByRole("dialog", { name: "Create payout" }).getByRole("button", { name: "Create draft" }).click();
      await expect(page.getByRole("dialog", { name })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name })).toBeHidden();
    }
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let calls = 0;
    await page.route(/payouts\/[^/]+\/refresh$/, async (route) => {
      // Only the first payout's call is held; the second one answers straight away.
      if (++calls === 1) await held;
      await route.continue();
    });
    const open = (name: string) => page.getByRole("row").filter({ hasText: name }).getByRole("button").first().click();
    await open("Slow Probe");
    await page.getByRole("dialog", { name: "Slow Probe" }).getByRole("button", { name: /Refresh/ }).click();
    await page.keyboard.press("Escape");
    await open("Other Probe");
    const other = page.getByRole("dialog", { name: "Other Probe" });
    await expect(other.getByRole("button", { name: /Refresh/ })).toBeEnabled();
    // Refreshing this one too must not free the first one's button while its own call is still out.
    const second = page.waitForResponse(/\/refresh$/);
    await other.getByRole("button", { name: /Refresh/ }).click();
    await second;
    await page.keyboard.press("Escape");
    await open("Slow Probe");
    await expect(page.getByRole("dialog", { name: "Slow Probe" }).getByRole("button", { name: /Refresh/ })).toBeDisabled();
    await page.keyboard.press("Escape");
    await open("Other Probe");
    const answered = page.waitForResponse(/\/refresh$/);
    release();
    await answered;
    await page.waitForTimeout(1000);
    await expect(other.getByText("Totals are up to date.")).toHaveCount(0);
  });

  test("a cashier is refused", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("cashier") });
    const page = await context.newPage();
    await page.goto("/teacher-payouts");
    await expect(page.getByText("You do not have permission")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create payout" })).toHaveCount(0);
    await context.close();
  });

  test("fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/teacher-payouts");
    await expect(page.getByRole("list", { name: "Unpaid earnings" }).or(page.getByText("Nothing is waiting to be paid."))).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
