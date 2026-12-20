import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./global-setup.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1, // one database, and the flows build on each other
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "report/results.json" }]],
  outputDir: "report/artifacts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3001",
    timezoneId: "Asia/Colombo",
    locale: "en-GB",
    ...devices["Desktop Chrome"],
    viewport: { width: 1366, height: 800 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
