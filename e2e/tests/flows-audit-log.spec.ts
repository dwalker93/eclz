import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const ENTITY = "abcdef01-2345-4678-9abc-def012345678";

test.describe.serial("audit log", () => {
  test.use({ storageState: stateFile("root") });

  test("lists real entries, filters and searches them on the server, and shows one entry with its secrets masked", async ({ page }) => {
    await first(
      "INSERT INTO audit_log (action, entity_type, entity_id, reason, before_data, after_data) VALUES ('e2e.probe', 'e2e_record', $1, 'Probe for the audit screen', '{\"status\":\"old\"}', '{\"status\":\"new\",\"password\":\"do-not-show\"}') RETURNING id",
      [ENTITY],
    );
    await page.goto("/audit-log");
    await expect(page.getByText(/^\d+ records$/)).toBeVisible();
    await page.getByLabel("Search audit records").fill(ENTITY);
    await expect(page.getByText("1 record matches")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "e2e.probe" })).toContainText("System");
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.getByRole("combobox", { name: "Filter by record type" }).click();
    await page.getByRole("option", { name: "E2e record" }).click();
    await expect(page.getByText("1 record matches")).toBeVisible();

    const answer = page.waitForResponse((r) => /\/admin\/audit-log\/[0-9a-f-]{36}$/.test(r.url()));
    await page.getByRole("button", { name: "View details for e2e.probe" }).click();
    expect(await (await answer).text()).not.toContain("do-not-show");
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Probe for the audit screen")).toBeVisible();
    await expect(sheet.getByText(ENTITY).first()).toBeVisible();
    await expect(sheet.getByText('"••••"')).toBeVisible();
    await expect(sheet.getByText('"old"')).toBeVisible();
    await page.screenshot({ path: process.env.AUDIT_SHOT ?? "report/audit-log.png" });
  });
});

test.describe("audit log when the filter data cannot be read", () => {
  test.use({ storageState: stateFile("root") });

  test("says so, shows no time it cannot place, and loads on retry", async ({ page }) => {
    let fail = true;
    await page.route("**/admin/audit-log/facets", (route) => (fail ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"internal","message":"boom"}}' }) : route.continue()));
    await page.goto("/audit-log");
    const alert = page.getByRole("alert").filter({ hasText: "could not be loaded" });
    await expect(alert).toBeVisible();
    await expect(page.getByRole("row").nth(1)).toContainText("…");
    await expect(page.getByRole("combobox", { name: "Filter by date range" })).toBeDisabled();
    fail = false;
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Filter by date range" })).toBeEnabled();
  });
});

test.describe("audit log without audit.read", () => {
  test.use({ storageState: stateFile("cashier") });

  test("a user without the permission is told so and sees no entry", async ({ page }) => {
    await page.goto("/audit-log");
    await expect(page.getByRole("alert").filter({ hasText: "You do not have the audit.read permission." })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });
});
