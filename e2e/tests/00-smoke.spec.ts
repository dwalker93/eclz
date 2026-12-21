import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateFile } from "../lib/auth";

/** Every screen of the admin app: it loads, the console and the API are quiet, and seeded rows show. A null `text` means the screen is still a mock. */
const SCREENS: { path: string; name: string; text: string | null }[] = [
  { path: "/", name: "home", text: null },
  { path: "/students", name: "students", text: "Amaya Silva" },
  { path: "/guardians", name: "guardians", text: "Kamal Silva" },
  { path: "/courses", name: "courses", text: "Grade 10 Maths" },
  { path: "/attendance", name: "attendance", text: "Algebra revision" },
  { path: "/payments", name: "payments", text: "E2E-VERIFY" },
  { path: "/invoices", name: "invoices", text: "Amaya Silva" },
  { path: "/exams", name: "exams", text: "Maths Quiz 1" },
  { path: "/question-bank", name: "question-bank", text: "What is 2 + 2?" },
  { path: "/results", name: "results", text: null },
  { path: "/users-roles", name: "users-roles", text: "counselor@e2e.test" },
  { path: "/organization", name: "organization", text: "Signing key" },
  { path: "/branches", name: "branches", text: "Kandy" },
  { path: "/subjects", name: "subjects", text: "Mathematics" },
  { path: "/grade-levels", name: "grade-levels", text: null },
  { path: "/fee-structures", name: "fee-structures", text: "Maths package" },
  { path: "/terms-intakes", name: "terms-intakes", text: "Program intakes" },
  { path: "/payment-methods", name: "payment-methods", text: "Bank transfer" },
  { path: "/lecturers", name: "lecturers", text: "Nimal Perera" },
  { path: "/timetable", name: "timetable", text: null },
  { path: "/receipts", name: "receipts", text: null },
  { path: "/fee-exceptions", name: "fee-exceptions", text: null },
  { path: "/promotions", name: "promotions", text: "No runs" },
  { path: "/purchases", name: "purchases", text: null },
  { path: "/commission-rules", name: "commission-rules", text: null },
  { path: "/teacher-payouts", name: "teacher-payouts", text: null },
  { path: "/content-library", name: "content-library", text: null },
  { path: "/messages", name: "messages", text: null },
  { path: "/notices", name: "notices", text: null },
  { path: "/notifications", name: "notifications", text: null },
  { path: "/audit-log", name: "audit-log", text: null },
  { path: "/integrations", name: "integrations", text: null },
];

const OUT = join(__dirname, "..", "report", "shots");
mkdirSync(OUT, { recursive: true });
test.use({ storageState: stateFile("root") });

const NOTES = join(__dirname, "..", "report", "smoke");
mkdirSync(NOTES, { recursive: true });
/** Requests to other hosts (the sandbox blocks them) are not the app's fault. */
const external = /ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_CERT/;

for (const s of SCREENS) {
  test(`smoke ${s.name}`, async ({ page }) => {
    const n = { console: [] as string[], failed: [] as string[], missing: false };
    page.on("console", (m) => m.type() === "error" && !external.test(m.text()) && n.console.push(m.text().slice(0, 300)));
    page.on("pageerror", (e) => n.console.push(`pageerror: ${e.message.slice(0, 300)}`));
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("favicon")) n.failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`);
    });
    await page.setViewportSize({ width: 1366, height: 800 });
    const res = await page.goto(s.path, { waitUntil: "networkidle" });
    expect(res?.status(), "page status").toBeLessThan(400);
    if (s.text) {
      try {
        await expect(page.getByText(s.text).first()).toBeVisible({ timeout: 8000 });
      } catch {
        n.missing = true;
      }
    }
    await page.screenshot({ path: join(OUT, `${s.name}-desktop.png`), fullPage: false });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `${s.name}-phone.png`), fullPage: false });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 0) n.console.push(`phone: page scrolls sideways by ${overflow}px`);
    writeFileSync(join(NOTES, `${s.name}.json`), JSON.stringify(n, null, 2));
    expect(n.missing, `seeded text "${s.text}" not shown`).toBe(false);
    expect(n.failed, "failed requests").toEqual([]);
    expect(n.console, "console errors").toEqual([]);
  });
}
