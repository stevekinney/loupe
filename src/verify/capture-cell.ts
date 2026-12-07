import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright";
import { collectBoxes } from "./boxes";
import { waitForExpectedState } from "./page-ready";
import { cellId, type Cell, type Theme } from "./record";

export const captureHeight = 900;

export async function captureCell(
  browser: Browser,
  folder: string,
  page: { name: string; url: string; readySelector?: string },
  width: number,
  theme: Theme,
): Promise<Cell> {
  const id = cellId(page.name, width, theme);
  const context = await browser.newContext({
    viewport: { width, height: captureHeight },
    colorScheme: theme,
  });
  const tab = await context.newPage();
  const pageErrors: string[] = [];
  tab.on("pageerror", (error) =>
    pageErrors.push(error.message.split("\n")[0] ?? ""),
  );
  tab.on("console", (message) => {
    if (message.type() === "error")
      pageErrors.push(`console: ${message.text().split("\n")[0]}`);
  });
  try {
    const response = await tab.goto(page.url, { waitUntil: "load" });
    const readiness = page.readySelector === undefined ? undefined : {
      selector: page.readySelector,
      visible: await waitForExpectedState(tab, page.readySelector),
    };
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    // Wait until the DOM has been quiet for half a second; give up after five and say so.
    const settled = await tab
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
    const image = await tab.screenshot({
      fullPage: true,
      animations: "disabled",
      caret: "hide",
    });
    const capture = join("captures", `${id}.png`);
    writeFileSync(join(folder, capture), image);
    const blank = await tab.evaluate(() => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(element).visibility !== "hidden"
        );
      };
      const hasText = (document.body.innerText ?? "").trim().length > 0;
      const hasMedia = [
        ...document.querySelectorAll("img, svg, canvas, video, picture"),
      ].some(visible);
      return !hasText && !hasMedia;
    });
    const { boxes, truncated } = await tab.evaluate(collectBoxes, 5_000);
    writeFileSync(join(folder, "boxes", `${id}.json`), `${JSON.stringify({ truncated, boxes }, null, 2)}\n`);
    return {
      id,
      page: page.name,
      url: page.url,
      width,
      theme,
      capture,
      sha256: createHash("sha256").update(image).digest("hex"),
      status:
        response && page.url.startsWith("http") ? response.status() : null,
      blank,
      pageErrors,
      unsettled: !settled,
      ...(readiness === undefined ? {} : { readiness }),
    };
  } finally {
    await context.close();
  }
}
