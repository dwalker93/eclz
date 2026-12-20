import { expect, test } from "@playwright/test";
import { first } from "../lib/db";
import { stateFile } from "../lib/auth";

test.use({ storageState: stateFile("root") });

const headers = { origin: "http://localhost:3001" };
const audits = (action: string) => first<{ n: string }>("SELECT count(*)::text AS n FROM audit_log WHERE action = $1", [action]).then((r) => Number(r!.n));

test.describe.serial("guardians", () => {
  test("edit, change phone, reset password and remove from a student", async ({ page }) => {
    // A guardian made by linking to a student has a parent login; the seeded Kamal Silva has none.
    const s = await first<{ id: string }>("SELECT id FROM student WHERE full_name = 'Binuri Fernando'");
    const linked = await page.request.post(`/api/v1/admin/students/${s!.id}/guardians`, { data: { fullName: "Lakmal Perera", phone: "0779876543", relationship: "father" }, headers });
    expect(linked.status()).toBe(201);

    await page.goto("/guardians");
    await page.getByLabel("Search guardians").fill("Lakmal");
    await page.getByRole("button", { name: "Manage Lakmal Perera" }).click();
    const sheet = page.getByRole("dialog", { name: "Lakmal Perera" });
    await expect(sheet.getByText("Binuri Fernando")).toBeVisible();

    // Edit: only the changed field is saved.
    await sheet.getByRole("button", { name: "Edit guardian" }).click();
    const edit = page.getByRole("dialog", { name: "Edit guardian" });
    await expect(edit.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await edit.locator("#gd-email").fill("Lakmal@Example.com");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Lakmal Perera was updated" })).toBeVisible();
    expect((await first<{ email: string }>("SELECT email FROM guardian WHERE full_name = 'Lakmal Perera'"))?.email).toBe("lakmal@example.com");

    // The sheet comes back after each step, with the result shown inside it. Change phone: the number and the login name move together.
    await page.getByRole("dialog", { name: "Lakmal Perera" }).getByRole("button", { name: "Change phone" }).click();
    const phone = page.getByRole("dialog", { name: "Change phone" });
    await phone.locator("#gd-phone").fill("077 555 0101");
    await phone.getByRole("button", { name: "Change phone" }).click();
    await expect(phone).toBeHidden();
    const moved = await first<{ phone: string; username: string }>("SELECT g.phone, u.username FROM guardian g JOIN \"user\" u ON u.id = g.user_id WHERE g.full_name = 'Lakmal Perera'");
    expect(moved).toEqual({ phone: "94775550101", username: "parent-94775550101" });

    // Reset password.
    const before = await audits("user.password_reset");
    await page.getByRole("dialog", { name: "Lakmal Perera" }).getByRole("button", { name: "Reset password" }).click();
    await page.getByRole("dialog", { name: "Reset password" }).getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByRole("status").filter({ hasText: "password was reset" })).toBeVisible();
    expect(await audits("user.password_reset")).toBe(before + 1);

    // Remove from the student: the guardian record stays.
    await page.getByRole("button", { name: "Remove Lakmal Perera from Binuri Fernando" }).click();
    await page.getByRole("dialog", { name: "Remove from student" }).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "was removed from Binuri Fernando" })).toBeVisible();
    const left = await first<{ n: string }>("SELECT count(*)::text AS n FROM student_guardian sg JOIN guardian g ON g.id = sg.guardian_id WHERE g.full_name = 'Lakmal Perera'");
    expect(Number(left!.n)).toBe(0);
    expect((await first<{ n: string }>("SELECT count(*)::text AS n FROM guardian WHERE full_name = 'Lakmal Perera'"))?.n).toBe("1");
  });
});
