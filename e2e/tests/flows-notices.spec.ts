import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";
import { choose } from "../lib/ui";

test.describe.serial("notices", () => {
  test.use({ storageState: stateFile("counselor") });

  test("a branch manager publishes to one student, edits, schedules, filters and deletes", async ({ page }) => {
    await page.goto("/notices");
    await expect(page.getByText(/^\d+ notices? match(es)?\.$/).or(page.getByText(/notice matches|notices match/)).first()).toBeVisible();

    await page.getByRole("button", { name: "New notice" }).click();
    const dialog = page.getByRole("dialog");
    // A branch manager is offered their branch only.
    await page.locator("#notice-branch").click();
    // Wait for the list before looking in it and closing it: Escape on a list that is not open yet would close the dialog.
    await expect(page.getByRole("option").first()).toBeVisible();
    await expect(page.getByRole("option", { name: "All branches" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Publish notice" }).click();
    await expect(dialog.getByText("Enter a title.")).toBeVisible();
    await expect(dialog.getByText("Add who should see the notice.")).toBeVisible();

    await dialog.getByLabel("Title").fill("E2E fee reminder");
    await dialog.getByLabel("Notice", { exact: true }).fill("Please pay by Friday.");
    await dialog.getByRole("combobox", { name: "Audience type" }).click();
    await page.getByRole("option", { name: "Student", exact: true }).click();
    await dialog.getByLabel("Find a student").fill("E2E-001");
    await dialog.getByRole("button", { name: /· E2E-001$/ }).click();
    await dialog.getByRole("button", { name: "Publish notice" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Notice published." })).toBeVisible();

    const row = page.getByRole("row").filter({ hasText: "E2E fee reminder" });
    await expect(row).toContainText("E2E-001");
    await expect(row).toContainText("Published");

    await row.getByRole("button", { name: "Actions for E2E fee reminder" }).click();
    await page.getByRole("menuitem", { name: "Edit notice" }).click();
    await dialog.getByLabel("Title").fill("E2E fee reminder (updated)");
    const patch = page.waitForRequest((r) => r.method() === "PATCH" && r.url().includes("/admin/notices/"));
    await dialog.getByRole("button", { name: "Save changes" }).click();
    expect((await patch).postDataJSON()).toEqual({ title: "E2E fee reminder (updated)" });
    await expect(page.getByRole("row").filter({ hasText: "(updated)" })).toBeVisible();

    await page.getByRole("button", { name: "New notice" }).click();
    await dialog.getByLabel("Title").fill("E2E later");
    await dialog.getByLabel("Notice", { exact: true }).fill("Next year.");
    await choose(page, "notice-publish", "At a later time");
    await dialog.getByLabel("Publish at").fill("2035-01-15T09:30");
    await dialog.getByRole("button", { name: "Add everyone" }).click();
    await dialog.getByRole("button", { name: "Schedule notice" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Notice scheduled." })).toBeVisible();
    // Typed in the organization's time and shown in it.
    await expect(page.getByRole("row").filter({ hasText: "E2E later" })).toContainText("15 Jan 2035, 09:30");
    const stored = await first<{ at: string }>("SELECT to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS at FROM notice WHERE title = 'E2E later'");
    expect(stored.at).toBe("2035-01-15 04:00");

    await page.getByRole("combobox", { name: "Filter by state" }).click();
    await page.getByRole("option", { name: "Scheduled" }).click();
    await expect(page.getByRole("row").filter({ hasText: "E2E later" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "(updated)" })).toHaveCount(0);
    await page.getByRole("button", { name: "Reset" }).click();
    await page.getByLabel("Search notices").fill("E2E-001");
    await expect(page.getByText("1 notice matches.", { exact: false })).toBeVisible();

    await page.getByRole("button", { name: "E2E fee reminder (updated)", exact: true }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Please pay by Friday.")).toBeVisible();
    await page.screenshot({ path: process.env.NOTICE_SHOT ?? "report/notices.png" });
    await sheet.getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete notice" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Notice deleted." })).toBeVisible();
    await expect(page.getByText("No notices match these filters")).toBeVisible();
  });
});

test.describe("notices without notices.manage", () => {
  test.use({ storageState: stateFile("cashier") });

  test("the user is told so and cannot write", async ({ page }) => {
    await page.goto("/notices");
    await expect(page.getByRole("alert").filter({ hasText: "You do not have the notices.manage permission." })).toBeVisible();
    await expect(page.getByRole("button", { name: "New notice" })).toBeDisabled();
  });
});
