import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { first, rows } from "../lib/db";

const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000";
const PASSWORD = "E2e-School-Passw0rd!2026";
const PHONE = "94772000001";

/** A day near today, as Colombo counts days. */
const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date(Date.now() + offset * 86_400_000));
const codeSentTo = (recipient: string) =>
  readFileSync(process.env.E2E_SMS_FILE!, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { recipient: string; message: string })
    .filter((m) => m.recipient === recipient)
    .at(-1)
    ?.message.match(/\d{6}/)?.[0];

/** Opens the week holding tomorrow, which is the next one when today is a Sunday. */
async function showTomorrow(page: Page) {
  await expect(page.getByRole("button", { name: "Next week" })).toBeVisible();
  if (new Date(`${day(0)}T00:00:00Z`).getUTCDay() === 0) await page.getByRole("button", { name: "Next week" }).click();
}

test.describe.serial("portal: classes", () => {
  test.beforeAll(async () => {
    const amaya = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-001'`))!.id;
    const binuri = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-002'`))!.id;
    const user = (await first<{ id: string }>(`INSERT INTO "user" (username, phone, status) VALUES ($1, $2, 'active') RETURNING id`, [`parent-${PHONE}`, PHONE]))!.id;
    const guardian = (await first<{ id: string }>(`INSERT INTO guardian (full_name, phone, user_id, portal_enabled) VALUES ('School Parent', $1, $2, true) RETURNING id`, [PHONE, user]))!.id;
    await rows(`INSERT INTO student_guardian (student_id, guardian_id, is_primary) VALUES ($1, $3, false), ($2, $3, false)`, [amaya, binuri, guardian]);
    const course = (await first<{ id: string; intake_id: string }>(`SELECT course_id AS id, intake_id FROM enrollment WHERE student_id = $1 AND intake_id IS NOT NULL ORDER BY course_id LIMIT 1`, [amaya]))!;
    const add = async (date: string, from: string, topic: string, mode: string) =>
      (await first<{ id: string }>(
        `INSERT INTO class_session (course_id, intake_id, session_date, starts_at, ends_at, topic, delivery_mode, meeting_provider, meeting_url)
         VALUES ($1, $2, $3, $4, $4::time + interval '30 minutes', $5, $6, $7, $8) RETURNING id`,
        [course.id, course.intake_id, date, from, topic, mode, mode === "online" ? "zoom" : null, mode === "online" ? "https://zoom.example/e2e" : null],
      ))!.id;
    await add(day(1), "23:00", "E2E online lesson", "online");
    const past = await add(day(-3), "22:00", "E2E marked lesson", "physical");
    await rows(`INSERT INTO attendance (session_id, student_id, status, marked_via) VALUES ($1, $2, 'present', 'manual'), ($1, $3, 'absent', 'manual')`, [past, amaya, binuri]);
    // The student signs in with the same password the parent is about to choose.
    const studentUser = (await first<{ id: string }>(`INSERT INTO "user" (username, status) VALUES ('e2e-pupil', 'active') RETURNING id`))!.id;
    await rows(`UPDATE student SET user_id = $1 WHERE id = $2`, [studentUser, amaya]);
  });

  test("a parent sees each linked child's classes and attendance, without the online link", async ({ browser }) => {
    const portal = await browser.newContext({ baseURL: WEB });
    const page = await portal.newPage();
    await page.goto("/sign-in");
    await page.getByRole("button", { name: /First time here/ }).click();
    await page.getByLabel("Phone number").fill(`0${PHONE.slice(2)}`);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect.poll(() => codeSentTo(PHONE)).toMatch(/^\d{6}$/);
    await page.getByLabel("Code from the SMS").fill(codeSentTo(PHONE)!);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("New password").fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/portal\/parent/);

    await page.goto("/portal/parent/children");
    await expect(page.getByText("Amaya Silva")).toBeVisible();
    await expect(page.getByText("Binuri Fernando")).toBeVisible();
    await expect(page.getByText("100%")).toBeVisible();
    await expect(page.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await page.screenshot({ path: "report/school-children.png", fullPage: true });

    // The second child is chosen here and stays chosen on the next page.
    await page.getByRole("navigation", { name: "Pages about Binuri Fernando" }).getByRole("link", { name: "Attendance" }).click();
    await expect(page.getByText("E2E marked lesson", { exact: false })).toBeVisible();
    await expect(page.getByLabel("Child").locator("option:checked")).toContainText("Binuri");
    await expect(page.getByText("0%", { exact: true })).toBeVisible();
    await page.getByLabel("Child").selectOption({ index: 0 });
    await expect(page.getByText("100%", { exact: true })).toBeVisible();

    await page.goto("/portal/parent/timetable");
    await expect(page.getByLabel("Child").locator("option:checked")).toContainText("Amaya");
    await showTomorrow(page);
    await expect(page.getByText("E2E online lesson", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "Join online" })).toHaveCount(0);

    await page.goto("/portal/parent/courses");
    await expect(page.getByRole("heading", { name: "Current courses" })).toBeVisible();
    await page.goto("/portal/parent");
    await expect(page.getByRole("heading", { name: "Next class" })).toBeVisible();
    await expect(page.getByText("Balance due")).toBeVisible();
    await portal.close();

    await rows(`INSERT INTO account (account_id, provider_id, user_id, password)
                SELECT s.id::text, 'credential', s.id, a.password FROM "user" s, account a JOIN "user" p ON p.id = a.user_id
                WHERE s.username = 'e2e-pupil' AND p.username = $1 AND a.provider_id = 'credential'`, [`parent-${PHONE}`]);
  });

  test("a student sees their own pages and can join an online class", async ({ browser }) => {
    const portal = await browser.newContext({ baseURL: WEB, viewport: { width: 390, height: 844 } });
    const page = await portal.newPage();
    await page.goto("/sign-in");
    await page.getByLabel("Email, username or phone").fill("e2e-pupil");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/portal\/student/);

    await expect(page.getByRole("heading", { name: "Next class" })).toBeVisible();
    await expect(page.getByText("Amaya Silva", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await page.screenshot({ path: "report/school-home-phone.png", fullPage: true });

    await page.goto("/portal/student/timetable");
    await expect(page.getByRole("button", { name: "This week" })).toBeDisabled();
    await showTomorrow(page);
    await expect(page.getByRole("link", { name: "Join online" })).toHaveAttribute("href", "https://zoom.example/e2e");
    await page.screenshot({ path: "report/school-timetable-phone.png", fullPage: true });

    await page.goto("/portal/student/courses");
    await expect(page.getByRole("heading", { name: "Current courses" })).toBeVisible();
    await page.screenshot({ path: "report/school-courses-phone.png", fullPage: true });
    await page.goto("/portal/student/attendance");
    await expect(page.getByText("100%", { exact: true })).toBeVisible();
    await page.getByLabel("Month").selectOption({ index: 1 });
    await expect(page.getByText("E2E marked lesson", { exact: false })).toBeVisible();
    // No page is wider than the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await portal.close();
  });

  test("notices and alerts reach the family they are meant for", async ({ browser }) => {
    const parentUser = (await first<{ id: string }>(`SELECT id FROM "user" WHERE username = $1`, [`parent-${PHONE}`]))!.id;
    const pupil = (await first<{ id: string }>(`SELECT id FROM "user" WHERE username = 'e2e-pupil'`))!.id;
    const binuri = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-002'`))!.id;
    const notice = async (title: string, type: string, target: string | null) => {
      const n = (await first<{ id: string }>(`INSERT INTO notice (author_id, title, body) VALUES ($1, $2, 'Please read this.') RETURNING id`, [parentUser, title]))!.id;
      await rows(`INSERT INTO notice_target (notice_id, target_type, target_id) VALUES ($1, $2, $3)`, [n, type, target]);
    };
    await notice("E2E for everyone", "all", null);
    await notice("E2E for Binuri", "student", binuri);
    const alert = (userId: string, key: string, name: string) =>
      rows(`INSERT INTO notification (user_id, channel, event, event_key, payload, status, sent_at)
            VALUES ($1, 'in_app', 'attendance_marked', $2, $3, 'sent', now())`, [userId, key, JSON.stringify({ studentName: name, courseName: "E2E course", sessionDate: day(-3) })]);
    await alert(parentUser, "e2e-parent-1", "Binuri Fernando");
    await alert(parentUser, "e2e-parent-2", "Binuri Fernando");
    await alert(pupil, "e2e-pupil-1", "Amaya Silva");

    const signIn = async (name: string, width: number) => {
      const portal = await browser.newContext({ baseURL: WEB, viewport: { width, height: 844 } });
      const page = await portal.newPage();
      await page.goto("/sign-in");
      await page.getByLabel("Email, username or phone").fill(name);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL(/\/portal\//);
      return { portal, page };
    };

    const family = await signIn(`0${PHONE.slice(2)}`, 1280);
    const p = family.page;
    await expect(p.getByRole("heading", { name: "Latest notices" })).toBeVisible();
    await expect(p.getByRole("heading", { name: "E2E for Binuri" })).toBeVisible();
    await p.screenshot({ path: "report/notices-parent-home.png", fullPage: true });
    await p.getByRole("link", { name: "All notices" }).click();
    const binuriOnly = p.getByRole("listitem").filter({ hasText: "E2E for Binuri" });
    await expect(binuriOnly.getByText("Binuri Fernando")).toBeVisible();
    await expect(binuriOnly.getByText("Amaya Silva")).toHaveCount(0);
    await expect(p.getByRole("listitem").filter({ hasText: "E2E for everyone" }).getByText("Amaya Silva")).toBeVisible();

    await p.getByRole("link", { name: "Notifications, 2 unread" }).click();
    await expect(p.getByRole("heading", { level: 2 })).toHaveCount(2);
    await expect(p.getByText("Amaya Silva")).toHaveCount(0);
    await p.screenshot({ path: "report/notifications-parent.png", fullPage: true });
    await p.getByRole("button", { name: /^Mark as read:/ }).first().click();
    await expect(p.getByRole("link", { name: "Notifications, 1 unread" })).toBeVisible();
    await p.getByRole("button", { name: "Mark all as read" }).click();
    await expect(p.getByRole("link", { name: "Notifications", exact: true }).last()).toBeVisible();
    await expect(p.getByRole("button", { name: /Mark/ })).toHaveCount(0);
    await family.portal.close();

    const own = await signIn("e2e-pupil", 390);
    const s = own.page;
    await expect(s.getByRole("heading", { name: "E2E for everyone" })).toBeVisible();
    await expect(s.getByRole("heading", { name: "E2E for Binuri" })).toHaveCount(0);
    await s.getByRole("link", { name: "Notifications, 1 unread" }).click();
    await expect(s.getByText("Amaya Silva", { exact: false }).first()).toBeVisible();
    await expect(s.getByText("Binuri", { exact: false })).toHaveCount(0);
    await expect(s.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    expect(await s.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await s.screenshot({ path: "report/notifications-student-phone.png", fullPage: true });
    await own.portal.close();
  });
});
