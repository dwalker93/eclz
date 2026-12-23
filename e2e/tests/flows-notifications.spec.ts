import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

test.describe.serial("notifications", () => {
  test.use({ storageState: stateFile("root") });
  let failed = "";
  let unknown = "";

  test.beforeAll(async () => {
    await first("UPDATE organization SET enabled_modules = coalesce(enabled_modules, '{}'::jsonb) || '{\"sms\": true}' RETURNING id");
    const user = (await first<{ id: string }>("INSERT INTO \"user\" (email, name, phone, status) VALUES ('e2e-notify@e2e.test', 'Notify Probe', '+94771234567', 'active') RETURNING id"))!.id;
    const add = async (key: string, status: string) =>
      (await first<{ id: string }>(
        "INSERT INTO notification (user_id, channel, event, event_key, payload, status, error) VALUES ($1, 'sms', 'installment_due', $2, '{\"studentName\":\"Probe\",\"amountDue\":\"750.00\",\"dueDate\":\"2026-12-30\"}', $3, 'gateway refused') RETURNING id",
        [user, key, status],
      ))!.id;
    failed = await add("e2e-failed", "failed");
    unknown = await add("e2e-unknown", "unconfirmed");
    await first("UPDATE notification SET attempts = 1, attempted_at = now(), attempted_to = '94770001111', attempted_body = 'As handed over' WHERE id = $1 RETURNING id", [unknown]);
  });

  test("switches SMS, rewords a message, sends a failed one again and settles an unknown one", async ({ page }) => {
    await page.goto("/notifications");
    // A production build carries no developer tools: their button used to cover the sheet's footer buttons.
    await expect(page.getByRole("tab", { name: "Configuration" })).toBeVisible();
    await expect(page.getByTestId("tanstack_devtools")).toHaveCount(0);
    await page.getByRole("tab", { name: "Configuration" }).click();
    const sms = page.getByRole("switch", { name: "Send by SMS" });
    await expect(page.getByRole("switch", { name: "Send by Email" })).toBeDisabled();
    await sms.click();
    await expect(page.getByRole("status").filter({ hasText: "SMS switched on." })).toBeVisible();
    await expect(sms).toBeChecked();

    await page.getByRole("tab", { name: "Templates" }).click();
    await page.getByRole("button", { name: "Edit Payment due soon SMS wording" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Message").fill("Hello {{nobody}}");
    await dialog.getByRole("button", { name: "Save wording" }).click();
    await expect(dialog.getByRole("alert")).toContainText("is not a placeholder");
    await dialog.getByLabel("Message").fill("E2E: pay {{amountDue}} by {{dueDate}}.");
    await expect(dialog.getByText("E2E: pay 4,500.00 by 2026-11-30.")).toBeVisible();
    await dialog.getByRole("button", { name: "Save wording" }).click();
    await expect(page.getByRole("status").filter({ hasText: "wording saved." })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "E2E: pay" })).toContainText("Changed");

    await page.getByRole("tab", { name: "Delivery log" }).click();
    await page.getByLabel("Search notifications").fill("e2e-failed");
    await expect(page.getByText("1 notification matches.")).toBeVisible();
    await page.getByRole("button", { name: "Open Payment due soon for Notify Probe" }).click();
    await expect(dialog.getByText("Not recorded for this message.")).toBeVisible();
    await dialog.getByRole("button", { name: "Send again" }).click();
    await page.screenshot({ path: process.env.NOTIFY_SHOT ?? "report/notifications.png" });
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByRole("status").filter({ hasText: "queued to be sent again" })).toBeVisible();
    expect((await first<{ status: string }>("SELECT status FROM notification WHERE id = $1", [failed]))!.status).toBe("queued");

    await page.getByLabel("Search notifications").fill("e2e-unknown");
    await expect(page.getByRole("row").filter({ hasText: "Outcome unknown" })).toBeVisible();
    await page.getByRole("button", { name: "Open Payment due soon for Notify Probe" }).click();
    await expect(dialog.getByText("94770001111")).toBeVisible();
    await expect(dialog.getByText("As handed over")).toBeVisible();
    await expect(dialog.getByText(unknown)).toBeVisible();

    // Sent again and unanswered again while the sheet is open: the decision was about the earlier attempt.
    await first("UPDATE notification SET attempts = 2 WHERE id = $1 RETURNING id", [unknown]);
    await dialog.getByRole("button", { name: "Delivered", exact: true }).click();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog.getByRole("alert")).toContainText("sent again since you opened it");
    expect((await first<{ status: string }>("SELECT status FROM notification WHERE id = $1", [unknown]))!.status).toBe("unconfirmed");
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Open Payment due soon for Notify Probe" }).click();
    await dialog.getByRole("button", { name: "Delivered", exact: true }).click();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByRole("status").filter({ hasText: "marked as delivered" })).toBeVisible();
    expect((await first<{ status: string }>("SELECT status FROM notification WHERE id = $1", [unknown]))!.status).toBe("sent");

    await page.getByRole("tab", { name: "Configuration" }).click();
    await sms.click();
    await expect(page.getByRole("status").filter({ hasText: "SMS switched off." })).toBeVisible();
  });
});

test.describe("notifications without notifications.manage", () => {
  test.use({ storageState: stateFile("cashier") });

  test("the user is told so", async ({ page }) => {
    await page.goto("/notifications");
    await expect(page.getByRole("alert").filter({ hasText: "You do not have the notifications.manage permission." })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });
});
