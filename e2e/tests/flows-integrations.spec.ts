import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";

test.describe("integrations", () => {
  test.use({ storageState: stateFile("root") });

  test("shows what is really set up, tests storage, and no key", async ({ page }) => {
    await page.goto("/integrations");
    const sms = page.getByRole("region", { name: "SMS" });
    await expect(sms).toContainText("Set up");
    await expect(sms).toContainText("Failed in the last 7 days");
    await expect(page.getByRole("region", { name: "Scheduled jobs" })).toContainText("Not set up");
    for (const name of ["Online payment gateway", "Email", "Push notifications"]) await expect(page.getByRole("region", { name })).toContainText("Not available");
    const storage = page.getByRole("region", { name: "File storage" });
    await storage.getByRole("button", { name: "Test connection" }).click();
    await expect(storage.getByRole("status")).toContainText("The bucket answered.");
    for (const secret of ["e2e-token", "e2e-storage-secret", "PayHere", "merchant"]) await expect(page.locator("body")).not.toContainText(secret);
    await page.screenshot({ path: "report/integrations.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "report/integrations-phone.png", fullPage: true });
  });
});

test.describe("integrations without the permission", () => {
  test.use({ storageState: stateFile("counselor") });

  test("is refused", async ({ page }) => {
    await page.goto("/integrations");
    await expect(page.getByText(/permission/i).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "File storage" })).toHaveCount(0);
  });
});
