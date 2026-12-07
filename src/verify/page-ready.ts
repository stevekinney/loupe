import type { Page } from "playwright";

/** A caller-selected state, rather than document load, is the witness that the page is usable. */
export async function waitForExpectedState(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true, () => false);
}
