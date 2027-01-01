import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000";
const PASSWORD = "E2e-Parent-Passw0rd!2026";
const PHONE = "0771234567";
const slip = { name: "slip.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };

/** The code in the latest SMS the stand-in received for this number. */
const codeSentTo = (recipient: string) =>
  readFileSync(process.env.E2E_SMS_FILE!, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { recipient: string; message: string })
    .filter((m) => m.recipient === recipient)
    .at(-1)
    ?.message.match(/\d{6}/)?.[0];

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
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByRole("status")).toContainText("If this number is registered");
    // The message is sent after the answer, so it can arrive a moment later.
    const to = `94${PHONE.slice(1)}`;
    await expect.poll(() => codeSentTo(to)).toMatch(/^\d{6}$/);
    const code = codeSentTo(to)!;
    await page.getByLabel("Code from the SMS").fill(code === "111111" ? "222222" : "111111");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "wrong or has expired" })).toBeVisible();
    await page.screenshot({ path: "report/sms-code.png" });
    await page.getByLabel("Code from the SMS").fill(code);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("New password").fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/portal\/parent/);

    await page.goto("/portal/parent/billing");
    await expect(page.getByText("Due for Amaya Silva")).toBeVisible();
    await expect(page.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    // The bank details are corrected while the form is open: it is refused, and cannot be sent again with the slip already chosen.
    await page.getByRole("button", { name: "Send a bank transfer" }).click();
    const old = page.getByRole("dialog", { name: "Send a bank transfer" });
    if ((await old.getByLabel("Paid into").inputValue()) === "") await old.getByLabel("Paid into").selectOption({ index: 1 });
    await old.getByLabel("Amount (LKR)").fill("500");
    await old.getByLabel("Bank reference").fill("E2E-PORTAL-OLD");
    await old.getByLabel("Payment slip").setInputFiles(slip);
    const chosen = await old.getByLabel("Paid into").inputValue();
    await first("UPDATE bank_account SET account_number = account_number || '9' WHERE id = $1 RETURNING id", [chosen]);
    await old.getByRole("button", { name: "Send payment" }).click();
    await expect(old.getByRole("alert")).toContainText("has changed");
    await expect(old.getByRole("button", { name: "Send payment" })).toBeDisabled();
    await old.getByRole("button", { name: "Cancel" }).click();
    expect(await first("SELECT id FROM payment WHERE reference_no = 'E2E-PORTAL-OLD'")).toBeFalsy();
    await first("UPDATE bank_account SET account_number = left(account_number, -1) WHERE id = $1 RETURNING id", [chosen]);
    await page.reload();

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
    await expect(receipt.getByRole("img", { name: "Scan to check this receipt" })).toBeVisible();
    await expect(receipt.locator("article")).toContainText("/verify/");
    await receipt.screenshot({ path: "report/portal-receipt.png" });
    await receipt.evaluate(() => {
      const w = window as unknown as { prints: number };
      w.prints = 0;
      window.print = () => void w.prints++;
    });
    const prints = () => receipt.evaluate(() => (window as unknown as { prints: number }).prints);
    // The browser's own print, without the button, gives a note in place of a copy that may be out of date.
    const sheet = receipt.locator("article");
    const note = receipt.getByText("To print this receipt, use the");
    await receipt.emulateMedia({ media: "print" });
    await expect(sheet).toBeHidden();
    await expect(note).toBeVisible();
    await receipt.emulateMedia({ media: "screen" });
    await receipt.getByRole("button", { name: "Print or save as PDF" }).click();
    await expect.poll(prints).toBe(1);
    await receipt.emulateMedia({ media: "print" });
    await expect(sheet).toBeVisible();
    await receipt.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(sheet).toBeHidden();
    await receipt.emulateMedia({ media: "screen" });
    await receipt.route("**/receipts/**", (route) => route.abort());
    await receipt.getByRole("button", { name: "Print or save as PDF" }).click();
    await expect(receipt.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
    expect(await prints()).toBe(1);
    await receipt.emulateMedia({ media: "print" });
    await expect(sheet).toBeHidden();

    // A session that has ended: signing in again comes back to this same receipt.
    const address = receipt.url();
    const later = await browser.newContext({ baseURL: WEB });
    const again = await later.newPage();
    await again.goto(address);
    await again.waitForURL(/\/sign-in\?next=/);
    await again.getByLabel("Email, username or phone").fill(PHONE);
    await again.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await again.getByRole("button", { name: "Sign in", exact: true }).click();
    await again.waitForURL(address);
    await expect(again.getByRole("heading", { name: "Payment receipt" })).toBeVisible();
    await later.close();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/portal/parent/billing");
    await expect(page.getByText("Due for Amaya Silva")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: "report/portal-billing-phone.png", fullPage: true });
    await portal.close();
    await staff.close();
  });
});
