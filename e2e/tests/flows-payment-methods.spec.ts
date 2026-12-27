import { expect, test } from "@playwright/test";
import { BASE, stateFile } from "../lib/auth";
import { first } from "../lib/db";

const headers = { origin: BASE };

test.describe.serial("payment methods", () => {
  test.use({ storageState: stateFile("root") });

  test("adds, shows, edits and deactivates a bank account", async ({ page }) => {
    await page.goto("/payment-methods");
    // The seeded account has payments against it, so its bank and number are locked.
    await page.getByRole("row").filter({ hasText: "Test Bank" }).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit bank account" });
    await expect(edit.getByLabel("Bank", { exact: true })).toBeDisabled();
    await expect(edit.getByLabel("New account number")).toBeDisabled();
    await expect(edit.getByLabel("Account name")).toBeEnabled();
    await edit.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Add bank account" }).click();
    const add = page.getByRole("dialog", { name: "Add bank account" });
    await add.getByRole("button", { name: "Add account" }).click();
    await expect(add.getByText("A bank name is needed.")).toBeVisible();
    await add.getByLabel("Branch", { exact: true }).click();
    await page.getByRole("option", { name: "Colombo" }).click();
    await add.getByLabel("Bank", { exact: true }).fill("Probe Bank");
    await add.getByLabel("Account name").fill("E2E Fees");
    await add.getByLabel("Account number").fill("4455-6677 8899");
    await add.getByRole("button", { name: "Add account" }).click();
    await expect(add).toBeHidden();

    const row = page.getByRole("row").filter({ hasText: "Probe Bank" });
    await expect(row).toContainText("•••• 8899");
    await row.getByRole("button", { name: /^Show the number/ }).click();
    await expect(row).toContainText("445566778899");
    await row.getByRole("button", { name: /^Hide the number/ }).click();
    await expect(row).not.toContainText("445566778899");

    // Two presses on a slow answer ask once, and an answer still on its way when the account is saved shows nothing.
    let asked = 0;
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route("**/bank-accounts/*/number", async (route) => {
      asked++;
      await held;
      await route.continue();
    });
    await row.getByRole("button", { name: /^Show the number/ }).click();
    await row.getByRole("button", { name: /^Show the number/ }).click();
    await row.getByRole("button", { name: /^Deactivate/ }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByRole("status").filter({ hasText: "deactivated" })).toBeVisible();
    const answered = page.waitForResponse((r) => r.url().endsWith("/number"));
    release();
    await answered;
    await page.waitForTimeout(500);
    await expect(row).not.toContainText("445566778899");
    expect(asked).toBe(1);
    await page.unroute("**/bank-accounts/*/number");
    await row.getByRole("button", { name: /^Activate/ }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Activate" }).click();
    await expect(page.getByRole("status").filter({ hasText: "activated" })).toBeVisible();

    // The same number again is refused, and the dialog stays with what was typed.
    await page.getByRole("button", { name: "Add bank account" }).click();
    await add.getByLabel("Branch", { exact: true }).click();
    await page.getByRole("option", { name: "Colombo" }).click();
    await add.getByLabel("Bank", { exact: true }).fill("probe bank");
    await add.getByLabel("Account name").fill("Again");
    await add.getByLabel("Account number").fill("445566778899");
    await add.getByRole("button", { name: "Add account" }).click();
    await expect(add.getByRole("alert")).toContainText("already has that account number");
    await add.getByRole("button", { name: "Cancel" }).click();

    await row.getByRole("button", { name: "Edit" }).click();
    await edit.getByLabel("Account name").fill("E2E Fees renamed");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
    await expect(row).toContainText("E2E Fees renamed");
    await expect(row).toContainText("•••• 8899");

    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(row).toContainText("Inactive");
    await page.screenshot({ path: process.env.METHODS_SHOT ?? "report/payment-methods.png", fullPage: true });
  });

  test("switching cash off stops cash, and on again allows it", async ({ page }) => {
    await page.goto("/payment-methods");
    const row = page.getByRole("row").filter({ hasText: "Taken at the front desk" });
    await row.getByRole("switch").click();
    const ask = page.getByRole("dialog", { name: "Switch off Cash?" });
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByRole("switch")).toBeChecked();
    await row.getByRole("switch").click();
    await ask.getByRole("button", { name: "Switch off" }).click();
    await expect(row.getByRole("switch")).not.toBeChecked();

    const student = (await first<{ id: string }>("SELECT id FROM student WHERE full_name IS NOT NULL LIMIT 1"))!.id;
    const branch = (await first<{ id: string }>("SELECT id FROM branch WHERE name = 'Colombo'"))!.id;
    const refused = await page.request.post("/api/v1/admin/payments/cash", { headers, data: { studentId: student, branchId: branch, amount: "10", reference: "OFF-1" } });
    expect(await refused.text()).toContain("Cash payments are not enabled");

    await row.getByRole("switch").click();
    await page.getByRole("dialog", { name: "Switch on Cash?" }).getByRole("button", { name: "Switch on" }).click();
    await expect(row.getByRole("switch")).toBeChecked();

    await page.getByRole("button", { name: "Rename Cash" }).click();
    const rename = page.getByRole("dialog", { name: "Rename payment method" });
    await rename.getByLabel("Name").fill("Bank transfer");
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(rename.getByRole("alert")).toContainText("already has that name");
    await rename.getByRole("button", { name: "Cancel" }).click();
  });

  test("fits a phone without sideways page scrolling", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("root"), viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto("/payment-methods");
    await expect(page.getByRole("row").filter({ hasText: "Test Bank" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await context.close();
  });
});

test.describe("payment methods without the permission", () => {
  test.use({ storageState: stateFile("cashier") });

  test("says so and offers nothing", async ({ page }) => {
    await page.goto("/payment-methods");
    await expect(page.getByRole("alert").filter({ hasText: "You may not manage payment methods." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add bank account" })).toHaveCount(0);
  });
});
