import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const id = async (q: string, args: unknown[]) => (await first<{ id: string }>(q, args))!.id;
const waiting = async () => (await first<{ n: number }>("SELECT count(*)::int AS n FROM payment WHERE status = 'pending_verification'"))!.n;

test.describe.serial("dashboard", () => {
  test("shows real figures, and a new payment reaches the cards, the list and the menu", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("root") });
    const page = await context.newPage();
    const branch = await id("SELECT id FROM branch ORDER BY created_at LIMIT 1", []);
    const student = await id("INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('DB-001','Dashboard Probe','2010-01-01') RETURNING id", []);
    const method = await id("SELECT id FROM payment_method WHERE type = 'cash' LIMIT 1", []);
    const before = await waiting();
    await first("INSERT INTO payment (student_id, branch_id, payment_method_id, amount, paid_on) VALUES ($1,$2,$3,1234.50, current_date) RETURNING id", [student, branch, method]);

    await page.goto("/");
    await expect(page.getByTestId("kpi-payments")).toContainText(String(before + 1));
    const students = (await first<{ n: number }>("SELECT count(*)::int AS n FROM student WHERE status = 'active'"))!.n;
    await expect(page.getByTestId("kpi-students")).toContainText(String(students));
    await expect(page.getByRole("row").filter({ hasText: "Dashboard Probe" })).toContainText("LKR 1,234.50");
    await expect(page.getByText("Collections trend")).toBeVisible();
    await expect(page.getByText(/sample|mock/i)).toHaveCount(0);
    await page.waitForTimeout(2000);
    const menu = page.locator("[data-sidebar=menu-item]").filter({ has: page.getByRole("link", { name: "Payments", exact: true }) });
    await expect(menu).toContainText(String(before + 1));
    await expect(page.locator("[data-sidebar=menu-item]").filter({ has: page.getByRole("link", { name: "Dashboard", exact: true }) })).toHaveText("Dashboard");
    await page.screenshot({ path: process.env.DASH_SHOT ?? "report/dashboard.png", fullPage: true });

    await page.getByRole("combobox", { name: "Payment period" }).click();
    await page.getByRole("option", { name: "Last 7 days" }).click();
    await expect(page.getByText(/^Last 7 days: \d+ submitted/)).toBeVisible();

    await page.getByRole("link", { name: "Open payments" }).click();
    await expect(page).toHaveURL(/\/payments$/);
    await context.close();
  });

  test("shows no old figures under a period that is still loading", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("root") });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("kpi-students")).toBeVisible();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(/dashboard\?.*period=7d/, async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("combobox", { name: "Payment period" }).click();
    await page.getByRole("option", { name: "Last 7 days" }).click();
    await expect(page.getByRole("status", { name: "Loading the dashboard" })).toBeVisible();
    await expect(page.getByTestId("kpi-students")).toHaveCount(0);
    await expect(page.getByText(/submitted, .*collected/)).toHaveCount(0);
    release();
    await expect(page.getByText(/^Last 7 days: \d+ submitted/)).toBeVisible();
    await context.close();
  });

  test("a counselor sees no money received", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("counselor") });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("kpi-students")).toBeVisible();
    await expect(page.getByTestId("kpi-invoices")).toBeVisible();
    await expect(page.getByTestId("kpi-payments")).toHaveCount(0);
    await expect(page.getByText("Recent payments")).toHaveCount(0);
    await expect(page.getByText("Collections trend")).toHaveCount(0);
    await expect(page.locator("[data-sidebar=menu-item]").filter({ has: page.getByRole("link", { name: "Payments", exact: true }) })).toHaveText("Payments");
    await context.close();
  });

  test("fits a phone", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("root"), viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("kpi-students")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await context.close();
  });
});
