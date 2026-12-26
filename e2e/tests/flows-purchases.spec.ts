import { expect, test } from "@playwright/test";
import { BASE, stateFile } from "../lib/auth";
import { first } from "../lib/db";

const headers = { origin: BASE };

test.describe.serial("purchases", () => {
  test.use({ storageState: stateFile("counselor") });

  test("sells a book, takes the money, hands it over, and flags a voided payment", async ({ page, browser }) => {
    const rootContext = await browser.newContext({ storageState: stateFile("root"), baseURL: BASE });
    const root = await rootContext.newPage();
    const branch = (await first<{ id: string }>("SELECT id FROM branch WHERE name = 'Colombo'"))!.id;
    const lecturer = (await first<{ id: string }>("SELECT id FROM lecturer WHERE full_name = 'Nimal Perera'"))!.id;
    const student = (await first<{ id: string }>("INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('PU-001','Purchase Probe','2010-01-01') RETURNING id"))!.id;
    await first("INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1,$2,true) RETURNING student_id", [student, branch]);
    const made = await root.request.post("/api/v1/admin/content/items", {
      headers,
      data: { lecturerId: lecturer, kind: "physical_book", title: "Probe workbook", accessType: "paid", price: "750.00", branchIds: [branch] },
    });
    expect(made.status(), await made.text()).toBe(201);
    const item = ((await made.json()) as { item: { id: string } }).item.id;
    const published = await root.request.post(`/api/v1/admin/content/items/${item}/status`, { headers, data: { status: "published" } });
    expect(published.status(), await published.text()).toBe(200);

    await page.goto("/purchases");
    await page.getByRole("button", { name: "Sell an item" }).click();
    const dialog = page.getByRole("dialog", { name: "Sell an item" });
    await expect(dialog.getByRole("button", { name: "Create purchase" })).toBeDisabled();
    await dialog.getByLabel("Student").fill("Purchase Pro");
    await dialog.getByRole("list", { name: "Matching students" }).getByRole("button", { name: /Purchase Probe/ }).click();
    await dialog.getByLabel("Item").click();
    await page.getByRole("option", { name: /Probe workbook/ }).click();
    await expect(dialog.getByLabel("Branch")).toContainText("Colombo");
    await dialog.getByRole("button", { name: "Create purchase" }).click();
    await expect(dialog).toBeHidden();

    const sheet = page.getByRole("dialog", { name: "Probe workbook" });
    await expect(sheet.getByText("Waiting for payment")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Cancel purchase" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Hand over" })).toHaveCount(0);

    // Opened again, the sheet offers nothing from the copy it kept: it waits for the purchase to be read once more.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const oneDetail = /content\/purchases\/[0-9a-f-]{36}$/;
    await page.route(oneDetail, async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("button", { name: "Open Probe workbook for Purchase Probe" }).click();
    const reading = page.getByRole("dialog");
    await expect(reading).toBeVisible();
    await page.waitForTimeout(500);
    await expect(reading.getByRole("button", { name: "Cancel purchase" })).toHaveCount(0);
    release();
    await expect(sheet.getByRole("button", { name: "Cancel purchase" })).toBeVisible();
    await page.unroute(oneDetail);

    // The money is taken on the Payments screen, against the invoice the sale made.
    await root.goto("/payments");
    await root.getByRole("button", { name: "Record cash" }).click();
    const cash = root.getByRole("dialog");
    await cash.getByPlaceholder("Type at least two letters").fill("Purchase Probe");
    await cash.getByRole("list", { name: "Matching students" }).getByRole("button").first().click();
    await cash.getByLabel("Amount (LKR)").fill("750.00");
    await cash.getByLabel("Reference").fill("E2E-BOOK");
    await cash.getByRole("button", { name: "Record and verify" }).click();
    await expect(cash).toBeHidden();

    await page.reload();
    const row = page.getByRole("row").filter({ hasText: "Purchase Probe" });
    await expect(row).toContainText("Paid");
    await expect(row).toContainText("Waiting for handover");
    await page.getByRole("button", { name: "Open Probe workbook for Purchase Probe" }).click();
    await sheet.getByRole("button", { name: "Hand over" }).click();
    await sheet.getByRole("button", { name: "Yes, hand over" }).click();
    await expect(sheet.getByText("Handed over", { exact: true }).first()).toBeVisible();
    await expect(sheet.getByText(/by counselor/)).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Hand over" })).toHaveCount(0);

    const payment = (await first<{ id: string }>("SELECT id FROM payment WHERE reference_no = 'E2E-BOOK'"))!.id;
    const voided = await root.request.post(`/api/v1/admin/payments/${payment}/void`, { headers, data: { reason: "counterfeit note" } });
    expect(voided.status(), await voided.text()).toBe(200);
    await page.reload();
    await expect(row).toContainText("Payment reversed");
    await page.getByRole("button", { name: "Open Probe workbook for Purchase Probe" }).click();
    await expect(sheet.getByText("A payment for this was voided")).toBeVisible();
    await page.screenshot({ path: process.env.PURCHASE_SHEET_SHOT ?? "report/purchase-sheet.png" });
    await page.keyboard.press("Escape");

    await page.getByRole("combobox", { name: "Handover" }).click();
    await page.getByRole("option", { name: "Waiting for handover" }).click();
    await expect(page.getByText("No purchases match the search and filters.")).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(row).toBeVisible();
    await page.screenshot({ path: process.env.PURCHASE_SHOT ?? "report/purchases.png" });
    await rootContext.close();
  });
});

test.describe("purchases without the permission", () => {
  test.use({ storageState: stateFile("cashier") });

  test("says so and offers no sale", async ({ page }) => {
    await page.goto("/purchases");
    await expect(page.getByText("You do not have permission")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sell an item" })).toHaveCount(0);
  });
});
