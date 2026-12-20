import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";

test.use({ storageState: stateFile("root") });

const paymentOf = (ref: string) => first<{ status: string; amount: string }>("SELECT status, amount::text FROM payment WHERE reference_no = $1", [ref]);

test.describe.serial("payments", () => {
  test("record cash through the form", async ({ page }) => {
    await page.goto("/payments");
    await page.getByRole("button", { name: "Record cash" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByPlaceholder("Type at least two letters").fill("Dilshan");
    await dialog.getByRole("list", { name: "Matching students" }).getByRole("button").first().click();
    await dialog.getByLabel("Amount (LKR)").fill("2500.00");
    await dialog.getByLabel("Reference").fill("E2E-CASH-UI");
    await dialog.getByRole("button", { name: "Record and verify" }).click();
    await expect(dialog).toBeHidden();
    expect(await paymentOf("E2E-CASH-UI")).toEqual({ status: "verified", amount: "2500.00" });
    const inv = await first<{ status: string }>("SELECT i.status FROM invoice i JOIN student s ON s.id = i.student_id WHERE s.full_name = 'Dilshan Wickrama'");
    expect(inv?.status).toBe("paid");
  });

  test("a retried cash collection makes one payment", async ({ page }) => {
    const s = await first<{ id: string; branch_id: string }>("SELECT s.id, sb.branch_id FROM student s JOIN student_branch sb ON sb.student_id = s.id WHERE s.full_name = 'Eshani Gunawardena'");
    const operationId = "5b0f4b9e-6a53-4a55-9b53-1c1c7d1f0e11";
    const body = { studentId: s!.id, branchId: s!.branch_id, amount: "1000.00", referenceNo: "E2E-CASH-RETRY", operationId };
    const headers = { origin: "http://localhost:3001" };
    const one = await page.request.post("/api/v1/admin/payments/cash", { data: body, headers });
    const two = await page.request.post("/api/v1/admin/payments/cash", { data: body, headers });
    expect(one.status(), await one.text()).toBeLessThan(300);
    expect(two.status(), await two.text()).toBeLessThan(300);
    expect((await one.json()).payment.id).toBe((await two.json()).payment.id);
    expect((await rows("SELECT id FROM payment WHERE reference_no = 'E2E-CASH-RETRY'")).length).toBe(1);
  });

  test("verify a pending bank transfer", async ({ page }) => {
    await page.goto("/payments");
    const row = page.getByRole("row").filter({ hasText: "E2E-VERIFY" });
    await row.getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Verify" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Verify and issue receipt" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    expect((await paymentOf("E2E-VERIFY"))?.status).toBe("verified");
    expect((await rows("SELECT r.id FROM receipt r JOIN payment p ON p.id = r.payment_id WHERE p.reference_no = 'E2E-VERIFY'")).length).toBe(1);
  });

  test("reject a pending bank transfer with a reason", async ({ page }) => {
    await page.goto("/payments");
    const row = page.getByRole("row").filter({ hasText: "E2E-REJECT" });
    await row.getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Reject" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("Slip does not match the amount");
    await dialog.getByRole("button", { name: "Reject payment" }).click();
    await expect(dialog).toBeHidden();
    const p = await first<{ status: string; rejection_reason: string }>("SELECT status, rejection_reason FROM payment WHERE reference_no = 'E2E-REJECT'");
    expect(p).toEqual({ status: "rejected", rejection_reason: "Slip does not match the amount" });
  });

  test("void a verified payment and reopen its invoice", async ({ page }) => {
    await page.goto("/payments");
    await page.getByRole("tab", { name: /Verified/ }).click();
    const row = page.getByRole("row").filter({ hasText: "E2E-REVERSE" });
    await row.getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("Entered against the wrong student");
    await dialog.getByRole("button", { name: "Void payment" }).click();
    await expect(dialog).toBeHidden();
    expect((await paymentOf("E2E-REVERSE"))?.status).toBe("voided");
    const inv = await first<{ status: string }>("SELECT i.status FROM invoice i JOIN student s ON s.id = i.student_id WHERE s.full_name = 'Chamod Jayasuriya'");
    expect(inv?.status).not.toBe("paid");
  });
});
