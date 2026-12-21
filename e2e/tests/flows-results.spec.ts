import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";

test.use({ storageState: stateFile("root") });

const pick = async (page: import("@playwright/test").Page, title: string) => {
  await page.goto("/results");
  await page.getByRole("combobox", { name: "Select exam" }).click();
  await page.getByRole("option", { name: new RegExp(title) }).first().click();
};
const resultOf = (exam: string, student: string) =>
  first<{ marks: string; source: string; released_at: string | null }>(
    "SELECT r.marks::text, r.source, r.released_at::text FROM exam_result r JOIN exam e ON e.id = r.exam_id JOIN student s ON s.id = r.student_id WHERE e.title = $1 AND s.full_name = $2",
    [exam, student],
  );

test.describe.serial("results", () => {
  test("enter paper marks, close the exam and release the results", async ({ page }) => {
    await pick(page, "Science Paper 1");
    await page.getByRole("button", { name: "Enter marks" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Marks for Amaya Silva", { exact: true }).fill("40");
    await dialog.getByLabel("Marks for Binuri Fernando", { exact: true }).fill("30.5");
    await dialog.getByLabel("Marks for Chamod Jayasuriya", { exact: true }).fill("25");
    await dialog.getByRole("button", { name: "Save marks" }).click();
    await expect(dialog).toBeHidden();
    expect(await resultOf("Science Paper 1", "Binuri Fernando")).toMatchObject({ marks: "30.50", source: "manual", released_at: null });

    await page.getByRole("button", { name: "Close exam" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close exam" }).click();
    await expect.poll(async () => (await first<{ status: string }>("SELECT status FROM exam WHERE title = 'Science Paper 1'"))?.status).toBe("closed");

    await page.getByRole("button", { name: "Release results", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("3 of them are in the branches you can see");
    await page.getByRole("dialog").getByRole("button", { name: "Release results" }).click();
    await expect.poll(async () => (await resultOf("Science Paper 1", "Amaya Silva"))?.released_at).not.toBeNull();
    expect((await rows("SELECT 1 FROM exam_result r JOIN exam e ON e.id = r.exam_id WHERE e.title = 'Science Paper 1' AND r.released_at IS NOT NULL")).length).toBe(3);
  });

  test("released marks cannot change without a reason", async ({ page }) => {
    await pick(page, "Science Paper 1");
    await page.getByRole("button", { name: "Enter marks" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Marks for Amaya Silva", { exact: true }).fill("41");
    await dialog.getByRole("button", { name: "Save marks" }).click();
    await expect(dialog.getByText("Say why a released result is being changed.")).toBeVisible();
    expect((await resultOf("Science Paper 1", "Amaya Silva"))?.marks).toBe("40.00");
    await dialog.getByLabel("Reason for the change").fill("Re-marked question 4");
    await dialog.getByRole("button", { name: "Save marks" }).click();
    await expect(dialog).toBeHidden();
    expect((await resultOf("Science Paper 1", "Amaya Silva"))?.marks).toBe("41.00");
  });

  test("override a released online result", async ({ page }) => {
    await pick(page, "Maths Quiz 1");
    await page.getByRole("button", { name: "Release results", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Release results" }).click();
    await expect.poll(async () => (await resultOf("Maths Quiz 1", "Amaya Silva"))?.released_at).not.toBeNull();
    await page.getByRole("button", { name: "View the result of Amaya Silva" }).click();
    await page.getByRole("button", { name: "Change result" }).click();
    const dialog = page.getByRole("dialog").last();
    await dialog.locator("#override-marks").fill("3");
    await dialog.locator("#override-reason").fill("Answer key corrected");
    await dialog.getByRole("button", { name: "Change result" }).click();
    await expect.poll(async () => (await resultOf("Maths Quiz 1", "Amaya Silva"))?.marks).toBe("3.00");
    expect((await resultOf("Maths Quiz 1", "Amaya Silva"))?.source).toBe("manual_override");
  });
});
