import { expect, test, type Page } from "@playwright/test";
import { BASE, stateFile } from "../lib/auth";
import { first } from "../lib/db";

const headers = { origin: BASE };
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000";

/** Records cash on the Payments screen and leaves the success notice on the page. */
async function takeCash(page: Page, student: string, amount: string, reference: string) {
  await page.goto("/payments");
  await page.getByRole("button", { name: "Record cash" }).click();
  const cash = page.getByRole("dialog");
  await cash.getByPlaceholder("Type at least two letters").fill(student);
  await cash.getByRole("list", { name: "Matching students" }).getByRole("button").first().click();
  await cash.getByLabel("Amount (LKR)").fill(amount);
  await cash.getByLabel("Reference").fill(reference);
  await cash.getByRole("button", { name: "Record and verify" }).click();
  await expect(cash).toBeHidden();
}

test.describe.serial("receipts", () => {
  test.use({ storageState: stateFile("root") });

  test("prints a receipt after taking cash, lists it, checks it, and marks it VOID once the payment is voided", async ({ page, browser }) => {
    const branch = (await first<{ id: string }>("SELECT id FROM branch WHERE name = 'Colombo'"))!.id;
    const student = (await first<{ id: string }>("INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('RC-001','Receipt Probe','2010-01-01') RETURNING id"))!.id;
    await first("INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true) RETURNING student_id", [student, branch]);
    await first("UPDATE branch SET address = '12 Galle Road, Colombo 03', phone = '011 234 5678' WHERE id = $1 RETURNING id", [branch]);

    // Cash is only taken against what the student owes, and all of it is allocated.
    const invoice = (await first<{ id: string }>(
      "INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status) VALUES ($1,$2,'2026-12-01','2026-12-20',1250,0,1250,'pending') RETURNING id", [student, branch]))!.id;
    await first("INSERT INTO invoice_item (invoice_id, kind, amount, description) VALUES ($1,'adjustment',1250,'Probe fee') RETURNING id", [invoice]);

    await takeCash(page, "Receipt Probe", "1250.00", "E2E-RECEIPT");
    const link = page.getByRole("link", { name: "Print receipt" });
    const [printed] = await Promise.all([page.waitForEvent("popup"), link.click()]);
    const receipt = (await first<{ id: string; receipt_no: string }>(
      "SELECT r.id, r.receipt_no FROM receipt r JOIN payment p ON p.id = r.payment_id WHERE p.reference_no = 'E2E-RECEIPT'"))!;
    const sheet = printed.locator("article");
    await expect(sheet).toContainText(receipt.receipt_no);
    await expect(sheet).toContainText("Receipt Probe (RC-001)");
    await expect(sheet).toContainText("12 Galle Road, Colombo 03");
    await expect(sheet).toContainText("LKR 1,250.00");
    await expect(sheet).toContainText("Probe fee");
    await expect(sheet).not.toContainText("VOID");

    // The paper carries a link and a QR code to the portal's check, which needs no sign-in and names nobody.
    await expect(sheet.getByRole("img", { name: "Scan to check this receipt" })).toBeVisible();
    const code = (await first<{ verification_code: string }>("SELECT verification_code FROM receipt WHERE id = $1", [receipt.id]))!.verification_code;
    await expect(sheet).toContainText(`${WEB}/verify/${code}`);
    const stranger = await browser.newContext({ viewport: { width: 390, height: 780 } });
    const check = await stranger.newPage();
    await check.goto(`${WEB}/verify/${code}`);
    const result = check.getByRole("status", { name: "Result" });
    await expect(result).toContainText("Genuine receipt");
    for (const fact of [receipt.receipt_no, "E2E Tuition, Colombo", "LKR 1,250.00", "R. P."]) await expect(result).toContainText(fact);
    await expect(check.locator("body")).not.toContainText("Receipt Probe");
    await expect(check.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
    await check.screenshot({ path: "report/verify-genuine.png" });
    // Typing works too, with a whole pasted link; an unknown code says so.
    await check.goto(`${WEB}/verify`);
    await check.getByRole("button", { name: "Check" }).click();
    await expect(check.getByRole("alert").filter({ hasText: "as it is printed" })).toBeVisible();
    await check.getByLabel("Verification code").fill("nobody-has-this-code-0000");
    await check.getByRole("button", { name: "Check" }).click();
    await expect(result).toContainText("Not recognised");
    await check.getByLabel("Verification code").fill(`${WEB}/verify/${code}`);
    await check.getByRole("button", { name: "Check" }).click();
    await expect(result).toContainText("Genuine receipt");
    // Nothing of the app's frame is on the printout.
    await expect(printed.locator("[data-sidebar=sidebar]")).toHaveCount(0);
    await expect(printed.getByRole("button", { name: "Your account" })).toHaveCount(0);
    await printed.screenshot({ path: process.env.RECEIPT_PRINT_SHOT ?? "report/receipt-print.png" });
    // Printing reads the receipt again first. Stand in for the print dialog and note what was on the page when it opened.
    await printed.evaluate(() => {
      const w = window as unknown as { prints: boolean[] };
      w.prints = [];
      window.print = () => void w.prints.push(document.body.innerText.includes("VOID"));
    });
    const prints = () => printed.evaluate(() => (window as unknown as { prints: boolean[] }).prints);
    // Before the button is used, the browser's own print leaves the receipt off.
    await printed.emulateMedia({ media: "print" });
    await expect(printed.locator("article")).toBeHidden();
    await expect(printed.getByText("To print this receipt, use the")).toBeVisible();
    await printed.emulateMedia({ media: "screen" });
    const again = printed.waitForResponse((r) => r.url().includes("/api/v1/admin/receipts/"));
    await printed.getByRole("button", { name: "Print or save as PDF" }).click();
    await again;
    await expect.poll(prints).toEqual([false]);
    await printed.emulateMedia({ media: "print" });
    await expect(printed.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
    await expect(printed.locator("article")).toBeVisible();
    await printed.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(printed.locator("article")).toBeHidden();
    await printed.close();

    await page.goto("/receipts");
    await page.getByLabel("Search").fill("E2E-RECEIPT");
    await expect(page.getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("row").nth(1)).toContainText("Receipt Probe");
    await page.screenshot({ path: process.env.RECEIPTS_SHOT ?? "report/receipts.png" });
    await page.getByRole("button", { name: `Open ${receipt.receipt_no}` }).click();
    const detail = page.getByRole("dialog", { name: receipt.receipt_no });
    await expect(detail).toContainText("Probe fee");
    await detail.getByRole("button", { name: "Check signature" }).click();
    await expect(detail.getByText("The signature matches.", { exact: false })).toBeVisible();
    await expect(detail.getByRole("link", { name: "Print" })).toHaveAttribute("href", `/receipts/print?id=${receipt.id}`);
    await page.keyboard.press("Escape");

    const payment = (await first<{ id: string }>("SELECT id FROM payment WHERE reference_no = 'E2E-RECEIPT'"))!.id;
    const voided = await page.request.post(`/api/v1/admin/payments/${payment}/void`, { headers, data: { reason: "Entered twice" } });
    expect(voided.status(), await voided.text()).toBe(200);
    // A sheet that cannot read the receipt again shows no kept copy of it.
    await page.route(`**/api/v1/admin/receipts/${receipt.id}`, (route) => route.abort());
    await page.getByRole("button", { name: `Open ${receipt.receipt_no}` }).click();
    const unread = page.getByRole("dialog", { name: "Receipt", exact: true });
    await expect(unread.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(unread).not.toContainText("Probe fee");
    await page.unroute(`**/api/v1/admin/receipts/${receipt.id}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByRole("row").nth(1)).toContainText("Void");
    await page.getByRole("button", { name: `Open ${receipt.receipt_no}` }).click();
    await expect(detail).toContainText("Entered twice");
    await detail.getByRole("button", { name: "Check signature" }).click();
    await expect(detail.getByText("has been voided, so it is no longer valid", { exact: false })).toBeVisible();

    await page.goto(`/receipts/print?payment=${payment}`);
    await expect(page.getByText("VOID. This receipt is not proof of payment.", { exact: false })).toBeVisible();
    await page.screenshot({ path: process.env.RECEIPT_VOID_SHOT ?? "report/receipt-void.png" });
    await page.evaluate(() => {
      const w = window as unknown as { prints: number };
      w.prints = 0;
      window.print = () => void w.prints++;
    });
    await page.route("**/api/v1/admin/receipts/**", (route) => route.abort());
    await page.getByRole("button", { name: "Print or save as PDF" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(0);
    await page.unroute("**/api/v1/admin/receipts/**");

    // Checking the same code again asks again, with no reload of the page.
    await check.getByRole("button", { name: "Check" }).click();
    await expect(result).toContainText("Cancelled");
    await expect(result).not.toContainText("1,250.00");
    await check.screenshot({ path: "report/verify-cancelled.png" });
    await stranger.close();

    await page.goto("/receipts/print");
    await expect(page.getByText("No receipt was asked for.")).toBeVisible();
  });

  test("shows who is signed in, with only Logout, and no language menu", async ({ page }) => {
    const me = { email: "root@e2e.test" };
    await page.goto("/receipts");
    await page.getByRole("button", { name: "Your account" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText(me.email);
    await expect(menu).not.toContainText("John Doe");
    await expect(menu.getByRole("menuitem")).toHaveCount(1);
    await expect(menu.getByRole("menuitem")).toContainText("Logout");
    await page.screenshot({ path: process.env.PROFILE_SHOT ?? "report/profile-menu.png" });
    await expect(page.locator("header button")).toHaveCount(2);
  });
});

test.describe("receipts without the permission", () => {
  test.use({ storageState: stateFile("counselor") });

  test("says so", async ({ page }) => {
    await page.goto("/receipts");
    await expect(page.getByText("You do not have permission")).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(0);
  });
});
