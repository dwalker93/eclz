import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000";
const PASSWORD = "E2e-Parent-Passw0rd!2026";
const PHONE = "0771234567";
const slip = { name: "slip.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };

test.describe.serial("portal payments", () => {
  test.beforeAll(async () => {
    // The seeded guardian gets the login the admin app would make for them.
    const phone = `94${PHONE.slice(1)}`;
    const user = (await first<{ id: string }>(`INSERT INTO "user" (username, phone, status) VALUES ($1, $2, 'active') RETURNING id`, [`parent-${phone}`, phone]))!.id;
    await first("UPDATE guardian SET user_id = $1, portal_enabled = true, phone = $2 WHERE full_name = 'Kamal Silva' RETURNING id", [user, phone]);
  });

  test("a parent signs in, sends a slip, and staff open it and verify the payment", async ({ browser }) => {
    const portal = await browser.newContext({ baseURL: WEB });
    const page = await portal.newPage();

    // Signed out, the billing page sends the visitor to sign in.
    await page.goto("/portal/parent/billing");
    await page.waitForURL(/\/sign-in/);

    await page.getByRole("button", { name: /First time here/ }).click();
    await page.getByLabel("Phone number").fill(PHONE);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("New password").fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/portal\/parent/);

    await page.goto("/portal/parent/billing");
    await expect(page.getByText("Due for Amaya Silva")).toBeVisible();
    await expect(page.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Send a bank transfer" }).click();
    const form = page.getByRole("dialog", { name: "Send a bank transfer" });
    await form.getByRole("button", { name: "Send payment" }).click();
    await expect(form.getByText("Attach the payment slip.")).toBeVisible();
    const account = form.getByLabel("Paid into");
    if ((await account.inputValue()) === "") await account.selectOption({ index: 1 });
    await form.getByLabel("Amount (LKR)").fill("500");
    await form.getByLabel("Bank reference").fill("E2E-PORTAL-1");
    await form.getByLabel("Payment slip").setInputFiles(slip);
    await form.getByRole("button", { name: "Send payment" }).click();
    await expect(form).toBeHidden();
    await expect(page.getByText("Payment sent.")).toBeVisible();
    await expect(page.getByText("reference E2E-PORTAL-1")).toBeVisible();
    await expect(page.getByText("Waiting to be checked").first()).toBeVisible();

    // Staff find it, open the slip and verify it.
    const staff = await browser.newContext({ storageState: stateFile("root") });
    const admin = await staff.newPage();
    await admin.goto("/payments");
    await admin.getByPlaceholder("Search by student, number, reference or receipt").fill("E2E-PORTAL-1");
    const payment = (await first<{ id: string }>("SELECT id FROM payment WHERE reference_no = 'E2E-PORTAL-1'"))!.id;
    await admin.getByRole("row").filter({ hasText: "Amaya Silva" }).first().getByRole("button").first().click();
    const opened = staff.waitForEvent("request", (r) => r.url().startsWith("http://localhost:3902/") && r.method() === "GET");
    await admin.getByRole("button", { name: "View slip" }).click();
    expect((await opened).url()).toContain("/files/payment_slip/");

    const verified = await admin.request.post(`/api/v1/admin/payments/${payment}/verify`, {
      headers: { origin: process.env.E2E_BASE_URL ?? "http://localhost:3001", "content-type": "application/json", "x-account-id": (await first<{ id: string }>(`SELECT id FROM "user" WHERE email = 'root@e2e.test'`))!.id },
      data: {},
    });
    expect(verified.ok()).toBe(true);

    // The parent sees it verified and opens the receipt.
    await page.reload();
    await expect(page.getByText("Verified", { exact: true }).first()).toBeVisible();
    await page.goto("/portal/parent/receipts");
    const [receipt] = await Promise.all([portal.waitForEvent("page"), page.getByRole("link", { name: /^Open/ }).first().click()]);
    await expect(receipt.getByRole("heading", { name: "Payment receipt" })).toBeVisible();
    await expect(receipt.getByText("LKR 500.00").first()).toBeVisible();
    await receipt.screenshot({ path: "report/portal-receipt.png" });
    await receipt.evaluate(() => {
      const w = window as unknown as { prints: number };
      w.prints = 0;
      window.print = () => void w.prints++;
    });
    const prints = () => receipt.evaluate(() => (window as unknown as { prints: number }).prints);
    await receipt.getByRole("button", { name: "Print or save as PDF" }).click();
    await expect.poll(prints).toBe(1);
    await receipt.route("**/receipts/**", (route) => route.abort());
    await receipt.getByRole("button", { name: "Print or save as PDF" }).click();
    await expect(receipt.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
    expect(await prints()).toBe(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/portal/parent/billing");
    await expect(page.getByText("Due for Amaya Silva")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: "report/portal-billing-phone.png", fullPage: true });
    await portal.close();
    await staff.close();
  });
});
