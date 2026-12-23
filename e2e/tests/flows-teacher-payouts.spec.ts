import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const id = async (q: string, args: unknown[]) => (await first<{ id: string }>(q, args))!.id;

test.describe.serial("teacher payouts", () => {
  test.use({ storageState: stateFile("root") });
  let lecturer = "";
  let entryB = "";

  // The entries hang off the seed's verified payment, so the sheet can show the student, course and reference behind them.
  test.beforeAll(async () => {
    lecturer = await id("INSERT INTO lecturer (full_name) VALUES ('Payout Probe') RETURNING id", []);
    await first("INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) SELECT id, $1, false, 50 FROM course WHERE name = 'Grade 10 Maths' RETURNING course_id", [lecturer]);
    const rule = await id("INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1, 'percent', 10, '2026-01-01') RETURNING id", [lecturer]);
    const allocation = await id("SELECT a.id FROM payment_allocation a JOIN payment p ON p.id = a.payment_id WHERE p.reference_no = 'E2E-REVERSE' LIMIT 1", []);
    const add = (base: number) =>
      id(
        "INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount, created_at) VALUES ($1,$2,$3,'accrual','percent',10,100,'paid',$4::numeric,$4::numeric*0.1,$4::numeric*0.9, now() - interval '2 days') RETURNING id",
        [allocation, rule, lecturer, base],
      );
    await add(2000);
    // One entry per allocation and lecturer: the second hangs off another verified payment.
    const other = await id("SELECT a.id FROM payment_allocation a WHERE a.id <> $1 LIMIT 1", [allocation]);
    entryB = await id(
      "INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount, created_at) VALUES ($1,$2,$3,'accrual','percent',10,100,'paid',1000,100,900, now() - interval '2 days') RETURNING id",
      [other, rule, lecturer],
    );
  });

  test("creates, approves after a changed amount, pays, and discards", async ({ page }) => {
    await page.goto("/teacher-payouts");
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
    await expect(sheet.getByText("E2E-REVERSE").first()).toBeVisible();

    // A payment behind the second entry is voided while the approval is being confirmed.
    await sheet.getByRole("button", { name: "Approve" }).click();
    const confirm = page.getByRole("dialog", { name: "Approve payout" });
    await expect(confirm.getByText("You are approving LKR 2,700.00")).toBeVisible();
    await first(
      "INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, reverses_entry_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount) SELECT payment_allocation_id, rule_id, lecturer_id, id, 'reversal', calc_type_applied, rate_applied, share_percent_applied, basis_applied, -base_amount, -commission_amount, -teacher_amount FROM commission_entry WHERE id = $1 RETURNING id",
      [entryB],
    );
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
    const rule = await id("SELECT id FROM commission_rule WHERE lecturer_id = $1", [lecturer]);
    const other = await id("INSERT INTO lecturer (full_name) VALUES ('Discard Probe') RETURNING id", []);
    await first("INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) SELECT id, $1, false, 50 FROM course WHERE name = 'Grade 10 Maths' RETURNING course_id", [other]);
    const rule2 = await id("INSERT INTO commission_rule (lecturer_id, calc_type, commission_rate, effective_from) VALUES ($1, 'percent', 10, '2026-01-01') RETURNING id", [other]);
    await first(
      "INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount, created_at) SELECT payment_allocation_id, $2, $3, 'accrual','percent',10,100,'paid',500,50,450, now() - interval '2 days' FROM commission_entry WHERE rule_id = $1 AND entry_type = 'accrual' LIMIT 1 RETURNING id",
      [rule, rule2, other],
    );
    await page.goto("/teacher-payouts");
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
