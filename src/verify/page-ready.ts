import type { Page } from "playwright";

/**
 * Waits for network idle, then until the DOM has been quiet for half a second; gives up after five and returns false. A page that renders
 * from a fetch is empty at the load event, so a capture and a probe that read it sooner see different pages.
 */
export async function settleDom(page: Page): Promise<boolean> {
  // A page that fetches its content has no DOM changes yet while the request is out, so let the requests finish
  // first. A page that never goes idle (a stream, polling) is read after three seconds.
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
  return page
    .waitForFunction(
      () =>
        new Promise<boolean>((done) => {
          let timer = setTimeout(() => done(true), 500);
          new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(() => done(true), 500);
          }).observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
        }),
      undefined,
      { timeout: 5_000 },
    )
    .then(() => true)
    .catch(() => false);
}

/** A caller-selected state, rather than document load, is the witness that the page is usable. */
export async function waitForExpectedState(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true, () => false);
}
