import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

test.describe.serial("content library", () => {
  test.use({ storageState: stateFile("root") });

  test("adds a recording, publishes it, fixes its link and puts it in a course", async ({ page }) => {
    await page.goto("/content-library");
    await page.getByRole("button", { name: "Add content" }).click();
    const form = page.getByRole("dialog", { name: "Add content" });
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form.getByText("Choose a lecturer.")).toBeVisible();
    await expect(form.getByText("Enter the link.")).toBeVisible();

    await form.getByLabel("Lecturer").click();
    await page.getByRole("option", { name: "Nimal Perera" }).click();
    await form.getByLabel("Access").click();
    await page.getByRole("option", { name: "Free (registered)" }).click();
    await form.getByLabel("Title").fill("Probe recording");
    await form.getByLabel("Recording link").fill("https://example.com/old");
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form.getByText("Choose at least one branch.")).toBeVisible();
    await form.getByRole("checkbox", { name: "Colombo" }).click();
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form).toBeHidden();

    const sheet = page.getByRole("dialog", { name: "Probe recording" });
    await expect(sheet.getByText("Draft", { exact: true })).toBeVisible();
    await sheet.getByRole("button", { name: "Publish" }).click();
    await expect(sheet.getByText("Published", { exact: true })).toBeVisible();

    await sheet.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit content" });
    await edit.getByLabel("Recording link").fill("https://example.com/new");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
    await expect(sheet.getByRole("link", { name: "https://example.com/new" })).toBeVisible();

    await sheet.getByRole("combobox", { name: "Branch to add" }).click();
    await page.getByRole("option", { name: "Kandy" }).click();
    await sheet.getByRole("button", { name: "Add branch" }).click();
    await expect(sheet.getByText("Colombo, Kandy")).toBeVisible();

    await sheet.getByLabel("Add to a course").click();
    await page.getByRole("option", { name: "Grade 10 Maths · Colombo" }).click();
    await sheet.getByLabel("New section").fill("Term one");
    await sheet.getByRole("button", { name: "Add section" }).click();
    await expect(sheet.getByLabel("Section", { exact: true })).toContainText("Term one");
    await sheet.getByRole("button", { name: "Add to course" }).click();
    await expect(sheet.getByRole("listitem").filter({ hasText: "Grade 10 Maths" })).toContainText("Term one");
    await page.screenshot({ path: process.env.CONTENT_SHEET_SHOT ?? "report/content-sheet.png" });
    await sheet.getByRole("button", { name: "Remove from Grade 10 Maths" }).click();
    await expect(sheet.getByText("Not in any course.")).toBeVisible();
    await sheet.getByRole("button", { name: "Archive" }).click();
    await expect(sheet.getByText("Archived", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    const row = page.getByRole("row").filter({ hasText: "Probe recording" });
    await expect(row).toContainText("Archived");
    await page.getByLabel("Search").fill("nothing like this");
    await expect(page.getByText("No content matches the search and filters.")).toBeVisible();
    await page.getByLabel("Search").fill("nimal");
    await expect(row).toBeVisible();
    await page.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Draft" }).click();
    await expect(page.getByText("No content matches the search and filters.")).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(row).toBeVisible();
    await page.screenshot({ path: process.env.CONTENT_SHOT ?? "report/content-library.png" });

    const actions = await first<{ a: string }>(
      "SELECT string_agg(action, ',' ORDER BY created_at, id) AS a FROM audit_log WHERE entity_id = (SELECT id FROM content_item WHERE title = 'Probe recording')",
    );
    expect(actions!.a).toBe("content.create,content.publish,content.update,content.branches,content.attach,content.detach,content.archive");
  });
});

test.describe("content library without the permission", () => {
  test.use({ storageState: stateFile("counselor") });

  test("says so and offers nothing", async ({ page }) => {
    await page.goto("/content-library");
    await expect(page.getByText("You do not have permission")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add content" })).toHaveCount(0);
  });
});
