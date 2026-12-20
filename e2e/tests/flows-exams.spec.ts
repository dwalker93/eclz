import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";
import { choose } from "../lib/ui";

test.use({ storageState: stateFile("root") });
const day = (n: number) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

test.describe.serial("question bank", () => {
  test("add a question", async ({ page }) => {
    await page.goto("/question-bank");
    await page.getByRole("button", { name: "Add question" }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "question-lecturer", /Nimal Perera/);
    await dialog.locator("#question-body").fill("Which planet is the red planet?");
    await dialog.getByLabel("Option A", { exact: true }).fill("Venus");
    await dialog.getByLabel("Option B", { exact: true }).fill("Mars");
    await dialog.getByLabel("Option B is the right answer").click();
    await dialog.locator("#question-marks").fill("3");
    await dialog.getByRole("button", { name: "Add question" }).click();
    await expect(dialog).toBeHidden();
    const q = await first<{ id: string; default_marks: string }>("SELECT id, default_marks::text FROM question WHERE body = 'Which planet is the red planet?'");
    expect(q?.default_marks).toBe("3.00");
    const opts = await rows<{ body: string; is_correct: boolean }>("SELECT body, is_correct FROM question_option WHERE question_id = $1 ORDER BY position", [q!.id]);
    expect(opts.map((o) => [o.body, o.is_correct])).toEqual([["Venus", false], ["Mars", true]]);
  });

  test("edit the question: new text and marks", async ({ page }) => {
    await page.goto("/question-bank");
    await page.getByRole("button", { name: /Which planet is the red planet/ }).first().click();
    await page.getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#question-body").fill("Which planet is known as the red planet?");
    await dialog.locator("#question-marks").fill("4");
    await dialog.getByRole("button", { name: "Save question" }).click();
    await expect(dialog).toBeHidden();
    const q = await first<{ default_marks: string }>("SELECT default_marks::text FROM question WHERE body = 'Which planet is known as the red planet?'");
    expect(q?.default_marks).toBe("4.00");
  });
});

test.describe.serial("exams", () => {
  test("create an online draft, pick questions, publish, then close", async ({ page }) => {
    await page.goto("/exams");
    await page.getByRole("button", { name: "Create exam" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#exam-title").fill("E2E Online Test");
    await choose(page, "exam-lecturer", /Nimal Perera/);
    await dialog.getByLabel("Filter courses").fill("Science");
    await dialog.getByRole("group", { name: "Courses" }).getByRole("checkbox").first().click();
    await dialog.locator("#exam-opens-day").fill(day(1));
    await dialog.locator("#exam-opens-day").locator("xpath=following-sibling::input[@type='time']").fill("09:00");
    await dialog.locator("#exam-closes-day").fill(day(2));
    await dialog.locator("#exam-closes-day").locator("xpath=following-sibling::input[@type='time']").fill("17:00");
    await dialog.getByRole("button", { name: "Create draft" }).click();
    await expect(dialog).toBeHidden();
    const exam = await first<{ id: string; status: string }>("SELECT id, status FROM exam WHERE title = 'E2E Online Test'");
    expect(exam?.status).toBe("draft");

    await page.getByRole("row").filter({ hasText: "E2E Online Test" }).getByRole("button", { name: "View" }).click();
    await page.getByRole("button", { name: /^(Add|Edit) questions$/ }).click();
    const q = page.getByRole("dialog").last();
    await q.getByRole("button", { name: /^Add question: What is 2 \+ 2/ }).click();
    await q.getByRole("button", { name: /^Add question: Square root/ }).click();
    await q.getByRole("button", { name: "Save questions" }).click();
    await expect(q).toBeHidden();
    expect((await rows("SELECT 1 FROM exam_question WHERE exam_id = $1", [exam!.id])).length).toBe(2);

    // Saving the questions closes the sheet, so the exam is opened again to publish it.
    await page.getByRole("row").filter({ hasText: "E2E Online Test" }).getByRole("button", { name: "View" }).click();
    await page.getByRole("button", { name: "Publish" }).first().click();
    await page.getByRole("dialog").last().getByRole("button", { name: "Publish" }).click();
    await expect.poll(async () => (await first<{ status: string }>("SELECT status FROM exam WHERE id = $1", [exam!.id]))?.status).toBe("published");
    const frozen = await rows("SELECT 1 FROM exam_question WHERE exam_id = $1 AND snapshot IS NOT NULL", [exam!.id]);
    expect(frozen.length, "published exam keeps a frozen copy of each question").toBe(2);

    await page.getByRole("row").filter({ hasText: "E2E Online Test" }).getByRole("button", { name: "View" }).click();
    await page.getByRole("button", { name: "Close exam" }).first().click();
    await page.getByRole("dialog").last().getByRole("button", { name: "Close exam" }).click();
    await expect.poll(async () => (await first<{ status: string }>("SELECT status FROM exam WHERE id = $1", [exam!.id]))?.status).toBe("closed");
  });
});
