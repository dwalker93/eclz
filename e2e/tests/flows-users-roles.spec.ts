import { expect, test } from "@playwright/test";
import { post, signInOn, stateFile } from "../lib/auth";
import { first, rows } from "../lib/db";
import { choose } from "../lib/ui";

test.use({ storageState: stateFile("root") });

const roleCount = (email: string, role: string) =>
  first<{ n: string }>(
    "SELECT count(*)::text AS n FROM staff_role_assignment ur JOIN \"user\" u ON u.id = ur.user_id JOIN role r ON r.id = ur.role_id WHERE u.email = $1 AND r.name = $2",
    [email, role],
  ).then((r) => Number(r!.n));

test.describe.serial("users and roles", () => {
  test("give a role, then take it away", async ({ page }) => {
    await page.goto("/users-roles");
    await page.getByRole("button", { name: "Manage counselor@e2e.test" }).click();
    await page.getByRole("button", { name: "Give a role" }).click();
    const dialog = page.getByRole("dialog").last();
    await choose(page, "assign-role", /attendance/i);
    await choose(page, "assign-branch", /Kandy/);
    await dialog.getByRole("button", { name: "Give role" }).click();
    await expect(dialog).toBeHidden();
    expect(await roleCount("counselor@e2e.test", "attendance_marker")).toBe(1);

    // The sheet closes after a role is given, so it is opened again.
    await page.getByRole("button", { name: "Manage counselor@e2e.test" }).click();
    await page.getByRole("button", { name: /^Take away attendance/i }).first().click();
    await page.getByRole("dialog").last().getByRole("button", { name: "Take away" }).click();
    await expect.poll(() => roleCount("counselor@e2e.test", "attendance_marker")).toBe(0);
  });

  test("add a custom role with permissions", async ({ page }) => {
    await page.goto("/users-roles");
    await page.getByRole("tab", { name: /Roles/ }).click();
    await page.getByRole("button", { name: "Add role" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#role-name").fill("fee_clerk");
    await dialog.locator("#role-description").fill("Looks after fee exceptions");
    await dialog.getByRole("checkbox").first().click();
    await dialog.getByRole("button", { name: "Add role" }).click();
    await expect(dialog).toBeHidden();
    const r = await first<{ id: string; is_system: boolean }>("SELECT id, is_system FROM role WHERE name = 'fee_clerk'");
    expect(r?.is_system).toBe(false);
    expect((await rows("SELECT 1 FROM role_permission WHERE role_id = $1", [r!.id])).length).toBeGreaterThan(0);
  });

  test("disable a user", async ({ page }) => {
    await page.goto("/users-roles");
    await page.getByRole("button", { name: "Manage counselor@e2e.test" }).click();
    await page.getByRole("button", { name: "Disable" }).first().click();
    const dialog = page.getByRole("dialog").last();
    await dialog.locator("#disable-reason").fill("Left the institute");
    await dialog.getByRole("button", { name: "Disable" }).click();
    await expect.poll(async () => (await first<{ status: string }>("SELECT status FROM \"user\" WHERE email = 'counselor@e2e.test'"))?.status).toBe("disabled");
    const signIn = await page.request.post("/api/v1/auth/sign-in", { data: { identifier: "counselor@e2e.test", password: "E2e-Passw0rd!2026" }, headers: { origin: "http://localhost:3001" } });
    expect(signIn.ok(), "a disabled account must not sign in").toBe(false);
  });

  test("you cannot disable your own account", async ({ page }) => {
    await page.goto("/users-roles");
    await page.getByRole("button", { name: "Manage root@e2e.test" }).click();
    await expect(page.getByRole("button", { name: "Disable" })).toBeDisabled();
  });
});

test.describe("account guard", () => {
  test("a tab shows the new account after another tab signs in as someone else", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFile("root"), timezoneId: "Asia/Colombo" });
    const tabA = await ctx.newPage();
    await tabA.goto("/payments");
    await expect(tabA.getByRole("button", { name: "Record cash" })).toBeVisible();
    await tabA.evaluate(() => ((window as any).__marker = 1));
    const before = await (await ctx.request.get("/api/v1/auth/me")).json();

    // Tab B: the same browser signs in as a different person; the cookie is shared.
    const tabB = await ctx.newPage();
    await tabB.goto("/login");
    await signInOn(ctx.request, "other");
    const after = await (await ctx.request.get("/api/v1/auth/me")).json();
    expect(after.userId).not.toBe(before.userId);

    await tabA.bringToFront();
    await tabA.evaluate(() => window.dispatchEvent(new Event("focus")));
    // The page reloads while this runs, which destroys the context under a read: that read counts as "marker gone".
    await expect.poll(() => tabA.evaluate(() => (window as any).__marker ?? null).catch(() => null), { timeout: 15_000 }).toBeNull();
    await ctx.close();
  });

  test("a tab goes to the sign-in page after the session ends elsewhere", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFile("lecturer"), timezoneId: "Asia/Colombo" });
    const tab = await ctx.newPage();
    await tab.goto("/");
    await post(ctx.request, "/auth/sign-out", {}).catch(() => undefined);
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(tab).toHaveURL(/\/login/, { timeout: 15_000 });
    await ctx.close();
  });
});
