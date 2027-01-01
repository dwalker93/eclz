import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000";

test.use({ storageState: stateFile("root") });

test("staff give a teacher a login and portal access, and the teacher gets in", async ({ page, browser }) => {
  await first("INSERT INTO lecturer (full_name) VALUES ('Access Teacher') RETURNING id");
  await page.goto("/lecturers");
  await page.getByText("Access Teacher").filter({ visible: true }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Username").fill("accessteacher");
  await sheet.getByRole("button", { name: "Give a login" }).click();
  await expect(sheet.getByText("Not issued yet")).toBeVisible();
  await sheet.getByRole("button", { name: "Issue temporary password" }).click();
  const password = (await sheet.locator("code").textContent())!;
  await sheet.getByRole("button", { name: "Turn portal access on" }).click();
  await expect(sheet.getByRole("button", { name: "Turn portal access off" })).toBeVisible();
  await expect(sheet.getByText("Portal enabled")).toBeVisible();
  await page.screenshot({ path: "report/lecturer-access.png" });

  const portal = await browser.newContext({ baseURL: WEB, storageState: { cookies: [], origins: [] } });
  const teacher = await portal.newPage();
  await teacher.goto("/sign-in");
  await teacher.getByLabel("Email, username or phone").fill("accessteacher");
  await teacher.getByLabel("Password", { exact: true }).fill(password);
  await teacher.getByRole("button", { name: "Sign in", exact: true }).click();
  await teacher.waitForURL(/\/portal\/lecturer/);
  await expect(teacher.getByText("Access Teacher")).toBeVisible();

  await sheet.getByRole("button", { name: "Turn portal access off" }).click();
  await expect(sheet.getByRole("button", { name: "Turn portal access on" })).toBeVisible();
  // Wait for the server's refusal first: a page still loading also shows no name.
  const refused = teacher.waitForResponse((r) => r.url().endsWith("/lecturer/teaching/dashboard"));
  await teacher.reload();
  expect([401, 403]).toContain((await refused).status());
  await expect(teacher.getByText("Access Teacher")).toHaveCount(0);
  await portal.close();
});
