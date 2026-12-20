import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";
import { choose } from "../lib/ui";

test.use({ storageState: stateFile("root") });

const invoiceOf = (student: string) =>
  first<{ id: string; status: string; total: string; discount_total: string }>(
    "SELECT i.id, i.status, i.total::text, i.discount_total::text FROM invoice i JOIN student s ON s.id = i.student_id WHERE s.full_name = $1 ORDER BY i.created_at DESC",
    [student],
  );

test.describe.serial("invoices", () => {
  test("adjust: add a discount to an open invoice", async ({ page }) => {
    const before = await invoiceOf("Amaya Silva");
    await page.goto("/invoices");
    await page.getByRole("button", { name: /View invoice of Amaya Silva/ }).click();
    await page.getByRole("button", { name: "Adjust" }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "adj-kind", /^Discount/);
    await dialog.locator("#adj-amount").fill("500.00");
    await choose(page, "adj-target", /Maths package/);
    await dialog.locator("#adj-description").fill("E2E scholarship");
    await dialog.locator("#adj-reason").fill("Agreed with the guardian");
    await dialog.getByRole("button", { name: "Add line" }).click();
    await expect(dialog).toBeHidden();
    const after = await invoiceOf("Amaya Silva");
    expect(Number(after!.discount_total)).toBe(Number(before!.discount_total) + 500);
    expect(Number(after!.total)).toBe(Number(before!.total) - 500);
    expect((await rows("SELECT id FROM invoice_item WHERE invoice_id = $1 AND kind = 'discount'", [after!.id])).length).toBe(1);
  });

  test("cancel an invoice that has no payments, with a reason", async ({ page }) => {
    await page.goto("/invoices");
    await page.getByRole("button", { name: /View invoice of Binuri Fernando/ }).click();
    await page.getByRole("button", { name: "Cancel invoice" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("Enrolled by mistake");
    await dialog.getByRole("button", { name: "Cancel invoice" }).click();
    await expect(dialog).toBeHidden();
    expect((await invoiceOf("Binuri Fernando"))?.status).toBe("cancelled");
  });

  test("an invoice with a verified payment cannot be cancelled", async ({ page }) => {
    await page.goto("/invoices");
    await page.getByRole("button", { name: /View invoice of Chamod Jayasuriya/ }).click();
    await expect(page.getByText("cannot be cancelled while payments count toward it")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel invoice" })).toHaveCount(0);
  });
});

test.describe.serial("attendance", () => {
  test("create a session", async ({ page }) => {
    const tomorrow = new Date(Date.now() + 5.5 * 3600_000 + 2 * 86_400_000).toISOString().slice(0, 10);
    await page.goto("/attendance");
    await page.getByRole("button", { name: "Create session" }).first().click();
    const dialog = page.getByRole("dialog");
    await choose(page, "ses-course", /Grade 10 Maths/);
    await dialog.locator("#ses-date").fill(tomorrow);
    await dialog.locator("#ses-start").fill("09:00");
    await dialog.locator("#ses-end").fill("11:00");
    await dialog.locator("#ses-topic").fill("E2E geometry");
    await dialog.getByRole("button", { name: "Create session" }).click();
    await expect(dialog).toBeHidden();
    const s = await first<{ topic: string; session_date: string }>("SELECT topic, session_date::text FROM class_session WHERE topic = 'E2E geometry'");
    expect(s).toEqual({ topic: "E2E geometry", session_date: tomorrow });
  });

  test("mark today's register and save it", async ({ page }) => {
    await page.goto("/attendance");
    await page.getByRole("row").filter({ hasText: "Algebra revision" }).getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Open register" }).click();
    const sheet = page.getByRole("dialog");
    const roster = sheet.getByRole("list", { name: "Roster" });
    await expect(roster.getByText("Amaya Silva")).toBeVisible();
    await sheet.getByRole("group", { name: "Status for Amaya Silva" }).getByRole("button", { name: "Present" }).click();
    await sheet.getByRole("group", { name: "Status for Binuri Fernando" }).getByRole("button", { name: "Absent" }).click();
    await sheet.getByRole("button", { name: /^Save 2 changes$/ }).click();
    await expect(page.getByText(/Saved 2 marks/).first()).toBeVisible();
    const marks = await rows<{ full_name: string; status: string }>(
      "SELECT s.full_name, a.status FROM attendance a JOIN student s ON s.id = a.student_id JOIN class_session x ON x.id = a.session_id WHERE x.topic = 'Algebra revision' ORDER BY s.full_name",
    );
    expect(marks).toEqual([
      { full_name: "Amaya Silva", status: "present" },
      { full_name: "Binuri Fernando", status: "absent" },
    ]);
  });
});
