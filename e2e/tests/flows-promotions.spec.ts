import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";
import { choose } from "../lib/ui";

test.use({ storageState: stateFile("root") });

const studentRow = (page: import("@playwright/test").Page, name: string) => page.getByRole("row").filter({ hasText: name });
const nameId = (n: string) => first<{ id: string }>("SELECT id FROM student WHERE full_name = $1", [n]).then((r) => r!.id);

test.describe.serial("promotions", () => {
  test("draft, review each item, a blocked confirm changes nothing, then a confirm", async ({ page }) => {
    await page.goto("/promotions");
    await expect(page.getByText("No runs")).toBeVisible();

    // A new run: the default date, no note. The sheet opens on the new draft.
    await page.getByRole("button", { name: "New run" }).click();
    await page.getByRole("dialog", { name: "New promotion run" }).getByRole("button", { name: "Create draft" }).click();
    const sheet = page.getByRole("dialog", { name: /Promotion effective/ });
    await expect(sheet.getByText(/Draft created/)).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Confirm promotion" })).toBeDisabled();
    await expect(sheet.getByText(/still needs? a decision|still need a decision/)).toBeVisible();
    const run = await first<{ id: string; status: string; effective_date: string }>("SELECT id, status, effective_date::text FROM promotion_run");
    expect(run?.status).toBe("draft");
    expect(Number((await first<{ n: string }>("SELECT count(*)::text AS n FROM promotion_item WHERE promotion_run_id = $1", [run!.id]))!.n)).toBe(5);

    // The grade 6 students in the class have two candidate classes, so each needs a choice; the student with no class stays.
    await expect(studentRow(sheet, "Amaya Silva")).toContainText("Needs review");
    await expect(studentRow(sheet, "Dilshan Wickrama")).toContainText("Stay in class");

    // Amaya moves to the class with room.
    await sheet.getByRole("button", { name: "Edit Amaya Silva" }).click();
    let item = page.getByRole("dialog", { name: "Edit item" });
    await choose(page, "pi-decision", "Move to next class");
    await choose(page, "pi-target", /Maths Grade 7 · /);
    await item.getByRole("button", { name: "Save item" }).click();
    await expect(item).toBeHidden();
    await expect(studentRow(sheet, "Amaya Silva")).toContainText("Move to next class");

    // Binuri is sent to the full evening class: the picker says it is full, and confirming will be blocked.
    await sheet.getByRole("button", { name: "Edit Binuri Fernando" }).click();
    item = page.getByRole("dialog", { name: "Edit item" });
    await choose(page, "pi-decision", "Move to next class");
    await page.locator("#pi-target").click();
    await expect(page.getByRole("option", { name: /Evening.*full/ })).toBeVisible();
    await page.getByRole("option", { name: /Evening.*full/ }).click();
    await item.getByRole("button", { name: "Save item" }).click();
    await expect(item).toBeHidden();

    // Chamod stays in his class; Eshani, with no class for the next grade, is skipped.
    await sheet.getByRole("button", { name: "Edit Chamod Jayasuriya" }).click();
    item = page.getByRole("dialog", { name: "Edit item" });
    await choose(page, "pi-decision", "Stay in class");
    await item.getByRole("button", { name: "Save item" }).click();
    await expect(item).toBeHidden();
    await sheet.getByRole("button", { name: "Edit Eshani Gunawardena" }).click();
    item = page.getByRole("dialog", { name: "Edit item" });
    await choose(page, "pi-decision", "Skip");
    await item.getByRole("button", { name: "Save item" }).click();
    await expect(item).toBeHidden();
    await expect(sheet.getByRole("button", { name: "Confirm promotion" })).toBeEnabled();

    // Confirm: the evening class is full, so the whole run is blocked, nothing changes and the item goes back to needs review.
    await sheet.getByRole("button", { name: "Confirm promotion" }).click();
    const confirm = page.getByRole("dialog", { name: "Confirm promotion" });
    await confirm.getByRole("button", { name: "Confirm promotion" }).click();
    await expect(confirm.getByText(/Nothing was changed/)).toBeVisible();
    await confirm.getByRole("button", { name: "Close" }).first().click();
    expect(Number((await first<{ n: string }>("SELECT count(*)::text AS n FROM student_level WHERE promotion_run_id IS NOT NULL"))!.n)).toBe(0);
    expect((await first<{ status: string }>("SELECT status FROM promotion_run WHERE id = $1", [run!.id]))?.status).toBe("draft");
    expect((await first<{ decision: string }>("SELECT decision FROM promotion_item WHERE promotion_run_id = $1 AND student_id = $2", [run!.id, await nameId("Binuri Fernando")]))?.decision).toBe("needs_review");
    await expect(studentRow(sheet, "Binuri Fernando")).toContainText("Needs review");

    // Binuri goes to the class with room instead, and the run confirms.
    await sheet.getByRole("button", { name: "Edit Binuri Fernando" }).click();
    item = page.getByRole("dialog", { name: "Edit item" });
    await choose(page, "pi-decision", "Move to next class");
    await choose(page, "pi-target", /Maths Grade 7 · /);
    await item.getByRole("button", { name: "Save item" }).click();
    await expect(item).toBeHidden();
    await sheet.getByRole("button", { name: "Confirm promotion" }).click();
    await page.getByRole("dialog", { name: "Confirm promotion" }).getByRole("button", { name: "Confirm promotion" }).click();
    await expect(sheet.getByText(/Promotion confirmed: 4 students advanced, 2 moved, 2 stayed, 1 skipped/)).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Confirm promotion" })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: /^Edit / })).toHaveCount(0);

    // The database agrees: moved students changed class and grade, the others advanced or were left alone.
    const run2 = await first<{ status: string; confirmed_at: string | null }>("SELECT status, confirmed_at::text FROM promotion_run WHERE id = $1", [run!.id]);
    expect([run2?.status, run2?.confirmed_at !== null]).toEqual(["confirmed", true]);
    for (const n of ["Amaya Silva", "Binuri Fernando"]) {
      const sid = await nameId(n);
      const old = await first<{ status: string; end_reason: string; access_ends_on: string }>("SELECT e.status, e.end_reason, e.access_ends_on::text FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND c.name = 'Maths Grade 6'", [sid]);
      expect([old?.status, old?.end_reason, old?.access_ends_on]).toEqual(["completed", "promoted", run!.effective_date]);
      const now = await first<{ status: string }>("SELECT e.status FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND c.name = 'Maths Grade 7'", [sid]);
      expect(now?.status).toBe("active");
    }
    const levels = await rows<{ name: string; ordinal: number }>("SELECT s.full_name AS name, g.ordinal FROM student_level l JOIN student s ON s.id = l.student_id JOIN grade_level g ON g.id = l.grade_level_id WHERE l.to_date IS NULL AND s.full_name IN ('Amaya Silva','Binuri Fernando','Chamod Jayasuriya','Dilshan Wickrama','Eshani Gunawardena') ORDER BY s.full_name");
    expect(levels.map((l) => [l.name, l.ordinal])).toEqual([["Amaya Silva", 7], ["Binuri Fernando", 7], ["Chamod Jayasuriya", 7], ["Dilshan Wickrama", 7], ["Eshani Gunawardena", 7]]);
    const chamod = await first<{ status: string }>("SELECT e.status FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND c.name = 'Maths Grade 6'", [await nameId("Chamod Jayasuriya")]);
    expect(chamod?.status).toBe("active");
  });

  test("the run list shows the confirmed run; a second draft can be discarded", async ({ page }) => {
    await page.goto("/promotions");
    await expect(page.getByRole("row").filter({ hasText: "Confirmed" })).toBeVisible();
    await page.getByLabel("Filter by status").click();
    await page.getByRole("option", { name: "Draft" }).click();
    await expect(page.getByText("No run has this status.")).toBeVisible();
    await page.getByLabel("Filter by status").click();
    await page.getByRole("option", { name: "Any status" }).click();

    await page.getByRole("button", { name: "New run" }).click();
    await page.getByRole("dialog", { name: "New promotion run" }).locator("#pr-date").fill("2027-09-01");
    await page.getByRole("dialog", { name: "New promotion run" }).getByRole("button", { name: "Create draft" }).click();
    const sheet = page.getByRole("dialog", { name: /Promotion effective/ });
    await expect(sheet.getByText(/Draft created/)).toBeVisible();

    await sheet.getByRole("button", { name: "Change date" }).click();
    await page.getByRole("dialog", { name: "Change effective date" }).locator("#pr-new-date").fill("2027-10-01");
    await page.getByRole("dialog", { name: "Change effective date" }).getByRole("button", { name: "Change date" }).click();
    await expect(sheet.getByText("The effective date is now 1 Oct 2027.")).toBeVisible();
    expect((await first<{ d: string }>("SELECT effective_date::text AS d FROM promotion_run WHERE status = 'draft'"))?.d).toBe("2027-10-01");

    await sheet.getByRole("button", { name: "Discard run" }).click();
    await page.getByRole("dialog", { name: "Discard run" }).getByRole("button", { name: "Discard run" }).click();
    await expect(sheet.getByText("The draft was discarded.")).toBeVisible();
    expect((await first<{ n: string }>("SELECT count(*)::text AS n FROM promotion_run WHERE status = 'discarded'"))?.n).toBe("1");
    await expect(sheet.getByRole("button", { name: "Discard run" })).toHaveCount(0);
  });
});
