import { expect, test, type Page } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";
import { choose } from "../lib/ui";

const pdf = { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };
const png = {
  name: "diagram.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
};

/** The address a stored file was opened at, after pressing its button. */
async function opened(page: Page, button: string) {
  const request = page.context().waitForEvent("request", (r) => r.url().startsWith("http://localhost:3902/") && r.method() === "GET");
  await page.getByRole("button", { name: button }).click();
  return (await request).url();
}

test.describe.serial("uploaded files", () => {
  test.use({ storageState: stateFile("root") });

  test("adds a file to the content library and opens it", async ({ page }) => {
    await page.goto("/content-library");
    await page.getByRole("button", { name: "Add content" }).click();
    const form = page.getByRole("dialog", { name: "Add content" });
    await form.getByLabel("Lecturer").click();
    await page.getByRole("option", { name: "Nimal Perera" }).click();
    await form.getByLabel("Kind").click();
    await page.getByRole("option", { name: "File" }).click();
    await form.getByLabel("Title").fill("Upload probe notes");
    await form.getByRole("checkbox", { name: "Colombo" }).click();
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form.getByText("Choose the file.")).toBeVisible();

    // A file that only claims to be a PDF is refused by the server, and nothing is added.
    await form.locator("#content-file").setInputFiles({ ...pdf, buffer: Buffer.from("<html></html>") });
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form.getByRole("alert")).toContainText("not what it was said to be");
    expect((await first<{ n: string }>("SELECT count(*) AS n FROM content_item WHERE title = 'Upload probe notes'"))!.n).toBe("0");

    // Changing the kind empties the file box, so the form must not go on holding the file.
    await form.locator("#content-file").setInputFiles(pdf);
    await form.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Recording" }).click();
    await form.getByLabel("Kind").click();
    await page.getByRole("option", { name: "File" }).click();
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form.getByText("Choose the file.")).toBeVisible();

    await form.locator("#content-file").setInputFiles(pdf);
    await form.getByRole("button", { name: "Add draft" }).click();
    await expect(form).toBeHidden();
    const sheet = page.getByRole("dialog", { name: "Upload probe notes" });
    await expect(sheet.getByText("File: PDF")).toBeVisible();
    expect(await opened(page, "Open file")).toContain("/files/content/");
  });

  test("attaches proof to a payout and views it", async ({ page }) => {
    const lecturer = (await first<{ id: string }>("INSERT INTO lecturer (full_name) VALUES ('Proof Probe') RETURNING id"))!.id;
    const payout = (await first<{ id: string }>(
      "INSERT INTO teacher_payout (lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable, status) VALUES ($1,'2026-11-01','2026-12-01',100,20,80,'draft') RETURNING id",
      [lecturer],
    ))!.id;
    await first("UPDATE teacher_payout SET status = 'approved', approved_by = (SELECT id FROM \"user\" LIMIT 1) WHERE id = $1 RETURNING id", [payout]);

    await page.goto("/teacher-payouts");
    await page.getByRole("row").filter({ hasText: "Proof Probe" }).getByRole("button").first().click();
    const sheet = page.getByRole("dialog", { name: "Proof Probe" });
    await sheet.getByRole("button", { name: "Mark as paid" }).click();
    const paid = page.getByRole("dialog", { name: "Mark as paid" });
    await paid.getByLabel("Payment reference").fill("E2E-PROOF-1");
    await paid.locator("#payout-proof").setInputFiles(png);
    await paid.getByRole("button", { name: "Mark as paid" }).click();
    await expect(paid).toBeHidden();
    expect(await opened(page, "View proof of payment")).toContain("/files/payout_proof/");
  });

  test("adds a picture to a question and shows it", async ({ page }) => {
    await page.goto("/question-bank");
    await page.getByRole("button", { name: "Add question" }).click();
    const dialog = page.getByRole("dialog", { name: "Add question" });
    await choose(page, "question-lecturer", /Nimal Perera/);
    await dialog.locator("#question-body").fill("What does this diagram show?");
    await dialog.getByLabel("Option A", { exact: true }).fill("A cell");
    await dialog.getByLabel("Option B", { exact: true }).fill("A star");
    await dialog.locator("#question-image").setInputFiles(png);
    await dialog.getByRole("button", { name: "Add question" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: /What does this diagram show/ }).filter({ visible: true }).first().click();
    const image = page.getByRole("img", { name: "Image of this question" });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBe(1);
    await page.screenshot({ path: process.env.UPLOAD_SHOT ?? "report/uploads-question.png" });
  });

  test("adds a picture to a question that has none", async ({ page }) => {
    await page.goto("/question-bank");
    await page.getByRole("button", { name: "Add question" }).click();
    const dialog = page.getByRole("dialog", { name: "Add question" });
    await choose(page, "question-lecturer", /Nimal Perera/);
    await dialog.locator("#question-body").fill("Name the shape in the picture.");
    await dialog.getByLabel("Option A", { exact: true }).fill("Square");
    await dialog.getByLabel("Option B", { exact: true }).fill("Circle");
    await dialog.getByRole("button", { name: "Add question" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: /Name the shape/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Edit question" }).click();
    const edit = page.getByRole("dialog", { name: "Edit question" });
    await expect(edit.getByRole("button", { name: "Save question" })).toBeDisabled();
    await edit.locator("#question-image").setInputFiles(png);
    await edit.getByRole("button", { name: "Save question" }).click();
    await expect(edit).toBeHidden();
    expect(
      (await first<{ key: string }>("SELECT f.storage_key AS key FROM question q JOIN file f ON f.id = q.image_file_id WHERE q.body = 'Name the shape in the picture.'"))!.key,
    ).toContain("files/question_image/");
  });

  test("the file fields fit a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/question-bank");
    await page.getByRole("button", { name: "Add question" }).click();
    await expect(page.locator("#question-image")).toBeVisible();
    await page.screenshot({ path: process.env.UPLOAD_PHONE_SHOT ?? "report/uploads-phone.png" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
