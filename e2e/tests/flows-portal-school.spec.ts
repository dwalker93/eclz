import { createR2Store, r2FromEnv } from "../../packages/api/src/storage";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { stateFile } from "../lib/auth";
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
    // The number is changed while a request for another one is still on its way: its answer must not open the code step.
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/auth/first-login/code", async (route) => {
      await held;
      await route.fulfill({ json: { ok: true } });
    });
    await page.getByLabel("Phone number").fill("0700000009");
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByLabel("Phone number").fill(`0${PHONE.slice(2)}`);
    release();
    await expect(page.getByRole("button", { name: "Send code" })).toBeEnabled();
    await expect(page.getByLabel("Code from the SMS")).toHaveCount(0);
    await page.unroute("**/auth/first-login/code");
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

    // A child's link opened in a new tab, which has nothing stored, shows that child, and so does the next page. An unknown id is ignored.
    await page.goto("/portal/parent/children");
    const link = page.getByRole("navigation", { name: "Pages about Binuri Fernando" }).getByRole("link", { name: "Attendance" });
    const href = (await link.getAttribute("href"))!;
    const tab = await portal.newPage();
    await tab.goto(href);
    await expect(tab.getByLabel("Child").locator("option:checked")).toContainText("Binuri");
    await tab.goto("/portal/parent/timetable");
    await expect(tab.getByLabel("Child").locator("option:checked")).toContainText("Binuri");
    await tab.goto(href);
    await tab.getByLabel("Child").selectOption({ index: 0 });
    await tab.reload();
    await expect(tab.getByLabel("Child").locator("option:checked")).toContainText("Amaya");
    await tab.goto("/portal/parent/attendance?child=00000000-0000-0000-0000-000000000000");
    await expect(tab.getByLabel("Child").locator("option:checked")).toContainText("Amaya");
    await tab.close();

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
    await page.getByLabel("Month").selectOption(day(-3).slice(0, 7));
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

  test("a parent writes to the branch office and reads the reply", async ({ browser }) => {
    const portal = await browser.newContext({ baseURL: WEB, viewport: { width: 390, height: 844 } });
    const p = await portal.newPage();
    await p.goto("/sign-in");
    await p.getByLabel("Email, username or phone").fill(`0${PHONE.slice(2)}`);
    await p.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.waitForURL(/\/portal\//);
    await p.goto("/portal/parent/messages");
    await expect(p.getByText("You have no messages yet.")).toBeVisible();
    await p.getByRole("button", { name: "New message" }).click();
    await p.getByLabel("About").selectOption({ label: "Binuri Fernando" });
    await p.getByLabel("Subject").fill("E2E bus route");
    await p.getByLabel("Message", { exact: true }).fill("Which bus stops near the branch?");
    await p.screenshot({ path: "report/family-new-message.png", fullPage: true });
    await p.getByRole("button", { name: "Send message" }).click();
    await expect(p.getByRole("heading", { name: "E2E bus route" })).toBeVisible();
    await expect(p.getByText("Which bus stops near the branch?")).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    const staff = await browser.newContext({ storageState: stateFile("counselor") });
    const s = await staff.newPage();
    await s.goto("/messages");
    const row = s.getByRole("button", { name: /E2E bus route/ });
    await expect(row).toContainText("parent of Binuri Fernando");
    await expect(row).toContainText("1 unread");
    await row.click();
    await expect(s.getByText("the family sees replies as from the office", { exact: false })).toBeVisible();
    await s.getByLabel("Message body").fill("The 138 stops outside.");
    await s.getByRole("button", { name: "Send" }).click();
    await expect(s.getByTestId("message").filter({ hasText: "The 138 stops outside." })).toBeVisible();
    await s.screenshot({ path: "report/family-staff-side.png" });
    await staff.close();

    await p.setViewportSize({ width: 1280, height: 844 });
    await p.goto("/portal/parent");
    await expect(p.getByLabel("1 with new messages")).toBeVisible();
    await p.getByRole("link", { name: /Messages/ }).first().click();
    await p.getByRole("button", { name: /E2E bus route/ }).click();
    await expect(p.getByText("The 138 stops outside.")).toBeVisible();
    await expect(p.getByText("office", { exact: false }).first()).toBeVisible();
    await expect(p.getByLabel("1 with new messages")).toHaveCount(0);
    await p.getByLabel("Your reply").fill("Thank you");
    await p.getByRole("button", { name: "Send reply" }).click();
    await expect(p.getByLabel("Your reply")).toHaveValue("");
    await expect(p.getByText("Thank you")).toBeVisible();
    await p.screenshot({ path: "report/family-conversation.png", fullPage: true });
    await portal.close();
  });

  test("a student writes to a teacher, the teacher replies, and the parent can only read", async ({ browser }) => {
    const amaya = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-001'`))!.id;
    const course = (await first<{ id: string; name: string }>(
      `SELECT c.id, c.name FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND e.status = 'active' AND c.status = 'active' ORDER BY c.name LIMIT 1`, [amaya]))!;
    const teacher = (await first<{ id: string }>(`INSERT INTO "user" (username, status) VALUES ('e2e-teacher', 'active') RETURNING id`))!;
    await rows(`INSERT INTO account (account_id, provider_id, user_id, password)
                SELECT s.id::text, 'credential', s.id, a.password FROM "user" s, account a JOIN "user" p ON p.id = a.user_id
                WHERE s.username = 'e2e-teacher' AND p.username = $1 AND a.provider_id = 'credential'`, [`parent-${PHONE}`]);
    const lecturer = (await first<{ id: string }>(`INSERT INTO lecturer (user_id, full_name, portal_enabled) VALUES ($1, 'Ms Teacher', true) RETURNING id`, [teacher.id]))!.id;
    await rows(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, false, 0)`, [course.id, lecturer]);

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

    const pupil = await signIn("e2e-pupil", 390);
    const s = pupil.page;
    await s.goto("/portal/student/messages");
    await s.getByRole("button", { name: "New message" }).click();
    await s.getByLabel("To", { exact: true }).selectOption({ label: `Ms Teacher · ${course.name}` });
    await expect(s.getByText("Your parents can read your messages with teachers.")).toBeVisible();
    await s.getByLabel("Subject").fill("E2E homework");
    await s.getByLabel("Message", { exact: true }).fill("Which page is it?");
    await s.screenshot({ path: "report/teacher-new-message.png", fullPage: true });
    await s.getByRole("button", { name: "Send message" }).click();
    await expect(s.getByText("Your parents can read this conversation.")).toBeVisible();

    const teach = await signIn("e2e-teacher", 1280);
    const t = teach.page;
    await t.goto("/portal/lecturer/messages");
    await expect(t.getByLabel("1 with new messages")).toBeVisible();
    await t.getByRole("button", { name: /E2E homework/ }).click();
    await expect(t.getByText("The student’s parents can read this conversation.")).toBeVisible();
    await t.getByLabel("Your reply").fill("Page 12.");
    await t.getByRole("button", { name: "Send reply" }).click();
    await expect(t.getByText("Page 12.")).toBeVisible();
    await expect(t.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await t.screenshot({ path: "report/teacher-side.png", fullPage: true });

    await s.getByRole("button", { name: "Check for replies" }).click();
    await expect(s.getByText("Page 12.")).toBeVisible();
    await pupil.portal.close();

    const family = await signIn(`0${PHONE.slice(2)}`, 1280);
    const p = family.page;
    await p.goto("/portal/parent/messages");
    const row = p.getByRole("button", { name: /E2E homework/ });
    await expect(row).toContainText("read only");
    await row.click();
    await expect(p.getByText("You can read it but not write in it.", { exact: false })).toBeVisible();
    await expect(p.getByText("Page 12.")).toBeVisible();
    await expect(p.getByLabel("Your reply")).toHaveCount(0);
    await p.screenshot({ path: "report/teacher-parent-view.png", fullPage: true });
    await family.portal.close();

    // the course ends for the student: the conversation stays and closes
    await rows(`DELETE FROM course_lecturer WHERE course_id = $1 AND lecturer_id = $2`, [course.id, lecturer]);
    await t.reload();
    await t.getByRole("button", { name: /E2E homework/ }).click();
    await expect(t.getByText("This conversation is closed", { exact: false })).toBeVisible();
    await expect(t.getByLabel("Your reply")).toHaveCount(0);
    await teach.portal.close();
  });

  test("a student sits an online exam, and the parent sees results but cannot take anything", async ({ browser }) => {
    const amaya = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-001'`))!.id;
    const course = (await first<{ id: string }>(`SELECT course_id AS id FROM enrollment WHERE student_id = $1 AND status = 'active' ORDER BY course_id LIMIT 1`, [amaya]))!.id;
    const lecturer = (await first<{ id: string }>(`SELECT id FROM lecturer LIMIT 1`))!.id;
    const staff = (await first<{ id: string }>(`SELECT id FROM "user" WHERE username = 'e2e-pupil'`))!.id;
    // A picture in storage for the first question.
    const store = createR2Store(r2FromEnv(process.env)!);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const key = "files/question_image/e2e-exam";
    expect((await fetch(await store.putUrl(key, "image/png"), { method: "PUT", headers: { "content-type": "image/png" }, body: png })).ok).toBe(true);
    const image = (await first<{ id: string }>(`INSERT INTO file (uploaded_by, storage_key, mime_type, size_bytes) VALUES ($1, $2, 'image/png', $3) RETURNING id`, [staff, key, png.length]))!.id;

    const exam = (await first<{ id: string }>(
      `INSERT INTO exam (lecturer_id, title, mode, opens_at, closes_at, max_attempts, time_limit_minutes, max_marks, results_visibility)
       VALUES ($1, 'E2E quiz', 'online_mcq', now() - interval '1 hour', now() + interval '2 hours', 1, 20, 4, 'immediate') RETURNING id`, [lecturer]))!.id;
    await rows(`INSERT INTO exam_course (exam_id, course_id) VALUES ($1, $2)`, [exam, course]);
    for (const [position, body, picture] of [[1, "Two plus two?", image], [2, "Three plus three?", null]] as const) {
      const question = (await first<{ id: string }>(`INSERT INTO question (lecturer_id, body) VALUES ($1, $2) RETURNING id`, [lecturer, body]))!.id;
      const snapshot = { body, imageFileId: picture, explanation: "Secret working", options: [{ key: "A", body: `Right ${position}`, isCorrect: true }, { key: "B", body: `Wrong ${position}`, isCorrect: false }] };
      await rows(`INSERT INTO exam_question (exam_id, question_id, marks, position, snapshot) VALUES ($1, $2, 2, $3, $4)`, [exam, question, position, JSON.stringify(snapshot)]);
    }
    await rows(`UPDATE exam SET status = 'published' WHERE id = $1`, [exam]);
    const paper = (await first<{ id: string }>(`INSERT INTO exam (lecturer_id, title, mode, exam_date, max_marks) VALUES ($1, 'E2E paper', 'paper', $2, 50) RETURNING id`, [lecturer, day(5)]))!.id;
    await rows(`INSERT INTO exam_course (exam_id, course_id) VALUES ($1, $2)`, [paper, course]);
    await rows(`UPDATE exam SET status = 'published' WHERE id = $1`, [paper]);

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

    const own = await signIn("e2e-pupil", 390);
    const s = own.page;
    await s.goto("/portal/student/exams");
    await expect(s.getByText("E2E quiz")).toBeVisible();
    await expect(s.getByText("E2E paper")).toBeVisible();
    await expect(s.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await s.screenshot({ path: "report/exams-student-phone.png", fullPage: true });
    await s.getByRole("button", { name: "Start", exact: true }).click();
    await s.getByRole("button", { name: "Start now" }).click();
    await expect(s.getByLabel("Time left")).toHaveText(/^(20:00|19:\d\d)$/);
    await expect(s.getByRole("img", { name: "Picture for question 1" })).toBeVisible();
    await expect.poll(() => s.getByRole("img", { name: "Picture for question 1" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
    await expect(s.getByText("Secret working")).toHaveCount(0);
    await s.getByLabel("Right 1").check();
    await expect(s.getByText("1 of 2 answered and saved")).toBeVisible();
    await s.screenshot({ path: "report/exams-taking-phone.png", fullPage: true });

    // A choice that does not reach the server is not shown as chosen.
    await s.route("**/answers", (route) => route.abort());
    await s.getByLabel("Wrong 2").click();
    await expect(s.getByRole("alert").filter({ hasText: "That answer was not saved." })).toBeVisible();
    await expect(s.getByLabel("Wrong 2")).not.toBeChecked();
    await s.unroute("**/answers");

    // Leaving and coming back finds the saved answer.
    await s.reload();
    await s.getByRole("button", { name: "In progress (1)" }).click();
    await s.getByRole("button", { name: "Resume" }).click();
    await expect(s.getByLabel("Right 1")).toBeChecked();
    await s.getByLabel("Wrong 2").check();
    await expect(s.getByText("2 of 2 answered and saved")).toBeVisible();
    await s.getByRole("button", { name: "Submit exam" }).click();
    await s.getByRole("button", { name: "Submit now" }).click();
    await expect(s.getByText("Score: 2")).toBeVisible();
    await s.getByRole("button", { name: "Back to exams" }).click();
    await s.getByRole("button", { name: "Results (1)" }).click();
    await expect(s.getByText("2 / 4")).toBeVisible();
    await expect(s.getByText("Provisional")).toBeVisible();
    expect(await s.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await own.portal.close();

    const family = await signIn(`0${PHONE.slice(2)}`, 1280);
    const p = family.page;
    await p.goto(`/portal/parent/exams?child=${amaya}`);
    await expect(p.getByText("E2E paper")).toBeVisible();
    await p.getByRole("button", { name: "Results (1)" }).click();
    await expect(p.getByText("2 / 4")).toBeVisible();
    await expect(p.getByRole("button", { name: /^(Start|Resume)/ })).toHaveCount(0);
    await p.screenshot({ path: "report/exams-parent.png", fullPage: true });
    // The parent's sign-in opens none of the routes for sitting an exam, and another family's child is refused.
    const stranger = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no NOT IN ('E2E-001', 'E2E-002') LIMIT 1`))!.id;
    expect((await p.request.post(`/api/v1/student/exams/${exam}/attempts`, { headers: { origin: WEB } })).status()).toBe(403);
    expect((await p.request.get(`/api/v1/parent/children/${stranger}/exams`)).status()).toBe(403);
    await family.portal.close();
  });

  test("a student opens materials, and orders and cancels a paid one", async ({ browser }) => {
    const amaya = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-001'`))!.id;
    const course = (await first<{ id: string; branch_id: string }>(`SELECT c.id, c.branch_id FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND e.status = 'active' AND e.access_status = 'active' ORDER BY c.id LIMIT 1`, [amaya]))!;
    const lecturer = (await first<{ id: string }>(`SELECT id FROM lecturer LIMIT 1`))!.id;
    const uploader = (await first<{ id: string }>(`SELECT id FROM "user" WHERE username = 'e2e-pupil'`))!.id;
    const store = createR2Store(r2FromEnv(process.env)!);
    const key = "files/content/e2e-notes";
    const bytes = Buffer.from("%PDF-1.4 e2e notes");
    expect((await fetch(await store.putUrl(key, "application/pdf"), { method: "PUT", headers: { "content-type": "application/pdf" }, body: bytes })).ok).toBe(true);
    const fileId = (await first<{ id: string }>(`INSERT INTO file (uploaded_by, storage_key, mime_type, size_bytes) VALUES ($1, $2, 'application/pdf', $3) RETURNING id`, [uploader, key, bytes.length]))!.id;
    const item = async (title: string, kind: string, url: string | null, file: string | null, access: string, price: number | null) =>
      (await first<{ id: string }>(`INSERT INTO content_item (lecturer_id, kind, title, external_url, file_id, access_type, price, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'published') RETURNING id`, [lecturer, kind, title, url, file, access, price]))!.id;
    for (const id of [await item("E2E recording", "recording", `${WEB}/sign-in?e2e-recording`, null, "course", null), await item("E2E notes", "file", null, fileId, "course", null)]) {
      await rows(`INSERT INTO course_content (course_id, content_id) VALUES ($1, $2)`, [course.id, id]);
    }
    const paid = await item("E2E revision book", "physical_book", null, null, "paid", 750);
    await rows(`INSERT INTO content_branch (content_id, branch_id) SELECT $1, branch_id FROM student_branch WHERE student_id = $2 LIMIT 1`, [paid, amaya]);
    await rows(`UPDATE organization SET enabled_modules = enabled_modules || '{"content_store": true}'::jsonb`);

    const portal = await browser.newContext({ baseURL: WEB, viewport: { width: 390, height: 844 } });
    const s = await portal.newPage();
    await s.goto("/sign-in");
    await s.getByLabel("Email, username or phone").fill("e2e-pupil");
    await s.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await s.getByRole("button", { name: "Sign in", exact: true }).click();
    await s.waitForURL(/\/portal\//);
    await s.goto("/portal/student/materials");
    await expect(s.getByText("E2E recording")).toBeVisible();
    await expect(s.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);

    const watching = s.waitForEvent("popup");
    await s.getByRole("button", { name: "Watch E2E recording" }).click();
    const video = await watching;
    await video.waitForURL(/e2e-recording/);
    expect(await video.evaluate(() => window.opener)).toBeNull();
    await video.close();
    // The file is fetched with the signed address the page was given.
    const answer = s.waitForResponse(/\/student\/content\/[^/]+\/file$/);
    const opening = s.waitForEvent("popup");
    await s.getByRole("button", { name: "Open E2E notes" }).click();
    const { url } = (await (await answer).json()) as { url: string };
    expect(await (await fetch(url)).text()).toBe("%PDF-1.4 e2e notes");
    await (await opening).close();

    await s.getByRole("button", { name: "Buy E2E revision book" }).click();
    await s.getByRole("button", { name: "Place order" }).click();
    await expect(s.getByText("Waiting for payment")).toBeVisible();
    await expect(s.getByRole("button", { name: "Buy E2E revision book" })).toHaveCount(0);
    await s.screenshot({ path: "report/materials-student-phone.png", fullPage: true });
    expect(await s.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // The order is an ordinary invoice on the billing page.
    await s.getByRole("link", { name: "Pay", exact: true }).click();
    await expect(s.getByText("E2E revision book").first()).toBeVisible();
    await s.goto("/portal/student/materials");
    await s.getByRole("button", { name: "Cancel the order for E2E revision book" }).click();
    await s.getByRole("button", { name: "Yes, cancel it" }).click();
    await expect(s.getByRole("button", { name: "Buy E2E revision book" })).toBeVisible();
    await expect(s.getByText("Waiting for payment")).toHaveCount(0);
    await portal.close();
  });

  test("a teacher sees their own courses, students, week and record, and changes their password", async ({ browser }) => {
    const amaya = (await first<{ id: string }>(`SELECT id FROM student WHERE student_no = 'E2E-001'`))!.id;
    const course = (await first<{ id: string; name: string }>(
      `SELECT c.id, c.name FROM enrollment e JOIN course c ON c.id = e.course_id WHERE e.student_id = $1 AND e.intake_id IS NOT NULL ORDER BY e.course_id LIMIT 1`, [amaya]))!;
    const lecturer = (await first<{ id: string }>(`SELECT l.id FROM lecturer l JOIN "user" u ON u.id = l.user_id WHERE u.username = 'e2e-teacher'`))!.id;
    await rows(`INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) VALUES ($1, $2, false, 0)`, [course.id, lecturer]);
    // Switching a teacher's portal on in the office gives this role; the fixture was made directly.
    await rows(`INSERT INTO staff_role_assignment (user_id, role_id) SELECT u.id, r.id FROM "user" u, role r WHERE u.username = 'e2e-teacher' AND r.name = 'lecturer'`);

    const portal = await browser.newContext({ baseURL: WEB, viewport: { width: 390, height: 844 } });
    const page = await portal.newPage();
    const signIn = async (password: string) => {
      await page.goto("/sign-in");
      await page.getByLabel("Email, username or phone").fill("e2e-teacher");
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL(/\/portal\/lecturer/);
    };
    await signIn(PASSWORD);
    const noSample = () => expect(page.getByText("Demo preview").filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText("Ms Teacher")).toBeVisible();
    await expect(page.getByText("Active courses")).toBeVisible();
    await noSample();
    await page.screenshot({ path: "report/teacher-dashboard.png", fullPage: true });

    await page.goto("/portal/lecturer/courses");
    await expect(page.getByRole("heading", { name: course.name })).toBeVisible();
    await page.getByRole("button", { name: /^Students \(/ }).click();
    await expect(page.getByText("Amaya Silva")).toBeVisible();
    await expect(page.getByText(PHONE.slice(2))).toHaveCount(0);
    await noSample();
    await page.screenshot({ path: "report/teacher-courses.png", fullPage: true });

    await page.goto("/portal/lecturer/timetable");
    await showTomorrow(page);
    await expect(page.getByText("E2E online lesson")).toBeVisible();
    await noSample();
    await page.screenshot({ path: "report/teacher-timetable.png", fullPage: true });

    await page.goto("/portal/lecturer/profile");
    await expect(page.getByRole("definition").filter({ hasText: "Ms Teacher" })).toBeVisible();
    const next = `${PASSWORD}-teacher`;
    await page.getByLabel("Current password").fill("not the password");
    await page.getByLabel("New password", { exact: true }).fill(next);
    await page.getByLabel("New password again").fill(next);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toBeVisible();
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed.", { exact: false })).toBeVisible();
    await noSample();
    await page.screenshot({ path: "report/teacher-profile.png", fullPage: true });
    await page.context().clearCookies();
    await signIn(next);
    await portal.close();
  });
});
