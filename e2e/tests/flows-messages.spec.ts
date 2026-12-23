import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first } from "../lib/db";

test.describe.serial("messages", () => {
  test("one staff member starts a conversation, another reads and replies, a third cannot see it", async ({ browser }) => {
    const as = async (who: "counselor" | "root" | "cashier") => {
      const context = await browser.newContext({ storageState: stateFile(who) });
      const page = await context.newPage();
      await page.goto("/messages");
      return page;
    };
    const rootName = (await first<{ name: string }>("SELECT u.name FROM \"user\" u JOIN staff_role_assignment a ON a.user_id = u.id JOIN role r ON r.id = a.role_id WHERE r.name = 'root_admin' LIMIT 1"))!.name;

    const counselor = await as("counselor");
    await counselor.getByRole("button", { name: "New conversation" }).click();
    const dialog = counselor.getByRole("dialog");
    await dialog.getByRole("button", { name: "Start conversation" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Subject is required.");
    await dialog.getByLabel("Subject").fill("E2E timetable");
    await dialog.getByLabel("Staff").fill(rootName);
    await dialog.locator("label").filter({ hasText: rootName }).first().getByRole("checkbox").click();
    await expect(dialog.getByText("1 selected")).toBeVisible();
    await dialog.getByLabel("First message (optional)").fill("Can we move Friday?");
    await dialog.getByRole("button", { name: "Start conversation" }).click();
    await expect(counselor.getByRole("heading", { name: "E2E timetable" })).toBeVisible();
    await expect(counselor.getByTestId("message").filter({ hasText: "Can we move Friday?" })).toContainText("You");

    const root = await as("root");
    const row = root.getByRole("button", { name: /E2E timetable/ });
    await expect(row).toContainText("1 unread");
    await row.click();
    await expect(root.getByTestId("message").filter({ hasText: "Can we move Friday?" })).toBeVisible();
    await expect(row).not.toContainText("unread");
    const box = root.getByLabel("Message body");
    await box.fill("Yes,");
    await box.press("Shift+Enter");
    await box.pressSequentially("Saturday works.");
    await box.press("Enter");
    await expect(root.getByTestId("message").filter({ hasText: "Saturday works." })).toBeVisible();
    await expect(box).toHaveValue("");

    await root.getByRole("button", { name: "Mark as unread" }).click();
    await expect(row).toContainText("1 unread");
    await expect(root.getByText("Choose a conversation to read it and reply.")).toBeVisible();
    await root.getByRole("button", { name: /^Unread/ }).click();
    await expect(row).toBeVisible();
    await root.getByLabel("Search conversations").fill("no-such-words");
    await expect(root.getByText("No conversations match.")).toBeVisible();
    await root.getByLabel("Search conversations").fill("Saturday");
    await expect(row).toBeVisible();

    await counselor.reload();
    await counselor.getByRole("button", { name: /E2E timetable/ }).click();
    await expect(counselor.getByTestId("message").filter({ hasText: "Saturday works." })).toBeVisible();
    await counselor.screenshot({ path: "report/messages.png" });

    const cashier = await as("cashier");
    await expect(cashier.getByText("No conversations yet.")).toBeVisible();

    for (const page of [counselor, root, cashier]) await page.context().close();
  });
});
