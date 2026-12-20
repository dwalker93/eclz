import type { Page } from "@playwright/test";

/** The app's select is a custom listbox, not a native <select>: open it by its id, then pick the option by its text. */
export async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole("option", { name: option }).first().click();
}
