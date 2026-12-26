import { expect, test } from "@playwright/test";
import { BASE, stateFile } from "../lib/auth";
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

  test("a failed \"mark as unread\" goes back to reading, including what arrived meanwhile", async ({ browser }) => {
    const root = await browser.newContext({ storageState: stateFile("root") });
    const counselor = await browser.newContext({ storageState: stateFile("counselor") });
    const page = await root.newPage();
    await page.goto("/messages");
    const thread = (await first<{ id: string }>("SELECT id FROM message_thread WHERE subject = 'E2E timetable'"))!.id;
    let fail!: () => void;
    const held = new Promise<void>((r) => (fail = r));
    await page.route(/message-threads\/[^/]+\/unread$/, async (route) => {
      await held;
      await route.fulfill({ status: 500, json: { error: { code: "internal", message: "Could not mark it unread." } } });
    });
    const reads: string[] = [];
    page.on("request", (request) => {
      if (/message-threads\/[^/]+\/read$/.test(request.url())) reads.push(request.postData() ?? "");
    });
    await page.getByRole("button", { name: /E2E timetable/ }).click();
    await expect(page.getByTestId("message").first()).toBeVisible();
    await page.getByRole("button", { name: "Mark as unread" }).click();
    const sent = await counselor.request.post(`${BASE}/api/v1/admin/message-threads/${thread}/messages`, { headers: { origin: BASE }, data: { body: "Arrived while trying" } });
    expect(sent.ok(), await sent.text()).toBe(true);
    // The open conversation is read again every ten seconds.
    await expect(page.getByTestId("message").filter({ hasText: "Arrived while trying" })).toBeVisible({ timeout: 20_000 });
    const before = reads.length;
    fail();
    await expect(page.getByText("Could not mark it unread.")).toBeVisible();
    await expect.poll(() => reads.length).toBe(before + 1);
    await root.close();
    await counselor.close();
  });

  test("slow replies: one send per message, unread stays unread, and an old refusal does not hide a new one", async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile("root") });
    const page = await context.newPage();
    const hold = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // Until the screen knows whose messages these are, it shows none of them, so it must not mark any read.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let reads = 0;
    page.on("request", (request) => {
      if (/message-threads\/[^/]+\/read$/.test(request.url())) reads++;
    });
    await page.route(/\/auth\/me$/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/messages");
    const loaded = page.waitForResponse(/message-threads\/[^/?]+\?/);
    await page.getByRole("button", { name: /E2E timetable/ }).click();
    await loaded;
    await hold(500);
    expect(reads).toBe(0);
    release();
    await expect.poll(() => reads).toBe(1);
    await page.unrouteAll({ behavior: "wait" });
    await page.reload();
    await page.route(/message-threads\/[^/]+\/read$/, async (route) => {
      await hold(2000);
      await route.continue();
    });
    const row = page.getByRole("button", { name: /E2E timetable/ });
    await row.click();
    // The "read" for opening it is still on its way.
    await page.getByRole("button", { name: "Mark as unread" }).click();
    await expect(page.getByText("Choose a conversation to read it and reply.")).toBeVisible();
    await hold(1000);
    await expect(row).toContainText("1 unread");
    await page.unrouteAll({ behavior: "wait" });

    // The send is held until the test lets it go, however long the steps in between take.
    let sends = 0;
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    await page.route(/message-threads\/[^/]+\/messages$/, async (route) => {
      sends++;
      await gate;
      await route.continue();
    });
    await row.click();
    await page.getByLabel("Message body").fill("Sent once only");
    await page.getByLabel("Message body").press("Enter");
    await expect.poll(() => sends).toBe(1);
    await page.getByRole("button", { name: "New conversation" }).click();
    await page.keyboard.press("Escape");
    // Leave for another filter and come back, which mounts the conversation afresh.
    await page.getByLabel("Search conversations").fill("no-such-words");
    await expect(page.getByText("No conversations match.")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Back to inbox" }).click();
    await page.getByLabel("Search conversations").fill("");
    await row.click();
    await expect(page.getByRole("button", { name: "Sending…" })).toBeDisabled();
    await page.getByLabel("Message body").press("Enter");
    letGo();
    await expect(page.getByTestId("message").filter({ hasText: "Sent once only" })).toHaveCount(1);
    await expect(page.getByLabel("Message body")).toHaveValue("");
    expect(sends).toBe(1);
    await page.unrouteAll({ behavior: "wait" });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(/admin\/message-threads$/, (route) =>
      route.request().method() === "POST" ? route.fulfill({ status: 400, json: { error: { code: "invalid_input", message: "Refused by the server." } } }) : route.continue(),
    );
    await page.getByRole("button", { name: "New conversation" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Subject").fill("Refused");
    await dialog.getByLabel("Staff").fill("e");
    await dialog.getByRole("checkbox").first().click();
    await dialog.getByRole("button", { name: "Start conversation" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Refused by the server.");
    await dialog.getByLabel("Subject").fill("");
    await dialog.getByRole("button", { name: "Start conversation" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Subject is required.");
    await context.close();
  });
});
