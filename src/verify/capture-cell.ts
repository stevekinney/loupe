import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { collectBoxes } from "./boxes";
import { waitForExpectedState } from "./page-ready";
import {
  cellId,
  type Cell,
  type Column,
  type Slice,
  type Theme,
} from "./record";
import { type Step, runSteps } from "./steps";

export const captureHeight = 900;
/** Neighbouring slices share this many pixels, so nothing is judged only at a cut. */
export const sliceOverlap = 100;
/** Slices past this many are not written; the cell records that the page ran longer. */
export const maximumSlices = 12;

/**
 * True when a modal covers the viewport: a native dialog opened with showModal(), or a visible aria-modal element.
 * A dialog opened with show() or the open attribute is not modal, and the page around it is still in use, unless it is
 * fixed to the viewport, which it is then captured against.
 */
export async function isModalOpen(tab: Page): Promise<boolean> {
  return tab.evaluate(() =>
    [
      ...document.querySelectorAll(
        'dialog:modal, [aria-modal="true"], [role="dialog"], [role="alertdialog"]',
      ),
    ].some((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (rect.width <= 0 || rect.height <= 0 || style.visibility === "hidden")
        return false;
      // A dialog that is not modal still belongs to the viewport when it is fixed to it (a phone's docked sheet): in
      // a full-page image it lands at the foot of the page, far from the control that opened it.
      return (
        element.matches('dialog:modal, [aria-modal="true"]') ||
        style.position === "fixed"
      );
    }),
  );
}

/**
 * Where to cut a page into viewport-height slices. A model reading a tall full-page image sees it scaled down
 * until small text and thin borders vanish; each slice is read at the size it was rendered.
 */
export function sliceTops(pageHeight: number): number[] {
  if (pageHeight <= captureHeight) return [];
  const tops: number[] = [];
  for (let top = 0; top < pageHeight; top += captureHeight - sliceOverlap) {
    // The last slice ends at the bottom of the page instead of running past it.
    tops.push(Math.max(0, Math.min(top, pageHeight - captureHeight)));
    if (top + captureHeight >= pageHeight) break;
  }
  return tops;
}

/**
 * Runs in the page. Finds the first visible h1 (inside <main> when there is one) and walks up from it while each
 * ancestor's content box (inside its border and padding) still starts at the heading's left edge, so the result is
 * the content box of the widest block the heading heads: the page's main column. A heading in a padded header is
 * measured by the header, never by its own width, which follows its text. The walk stops below <main>: a page that
 * caps its own column inside the main landmark is what this measures. Elements that draw no box of their own
 * (display: contents) are passed through.
 */
export function measureColumn(): Column | null {
  const root = document.querySelector("main") ?? document.body;
  const heading = [...root.querySelectorAll("h1")].find((element) => {
    const rect = element.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      getComputedStyle(element).visibility !== "hidden"
    );
  });
  if (!heading) return null;
  const contentBox = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const inset = (side: "Left" | "Right") =>
      parseFloat(style[`border${side}Width`]) +
      parseFloat(style[`padding${side}`]);
    return {
      left: rect.left + inset("Left"),
      right: rect.right - inset("Right"),
      empty: rect.width === 0 && rect.height === 0,
    };
  };
  const start = heading.getBoundingClientRect().left;
  let column = contentBox(heading);
  for (
    let parent = heading.parentElement;
    parent && parent !== root && parent !== document.body;
    parent = parent.parentElement
  ) {
    const box = contentBox(parent);
    if (box.empty) continue;
    if (Math.abs(box.left - start) > 1) break;
    column = box;
  }
  return {
    left: Math.round(column.left + scrollX),
    right: Math.round(column.right + scrollX),
    heading: (heading.textContent ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 60),
  };
}

/**
 * Waits two animation frames. Headless Chromium produces no frame for an idle page, and a screenshot waits for
 * one: a full-page capture taken as repeated clipped screenshots can stall forever (seen on a virtual list).
 */
const nextFrames = (tab: Page) =>
  tab.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );

export async function captureCell(
  browser: Browser,
  folder: string,
  page: {
    name: string;
    url: string;
    readySelector?: string;
    steps?: { action: string; step: Step }[];
  },
  width: number,
  theme: Theme,
  /** Emulate a touch device, so `(pointer: coarse)` and `(hover: none)` match as they do on a phone. */
  touch = false,
): Promise<Cell> {
  const id = cellId(page.name, width, theme);
  const context = await browser.newContext({
    viewport: { width, height: captureHeight },
    colorScheme: theme,
    hasTouch: touch,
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
    const steps = page.steps?.length
      ? await runSteps(tab, page.steps, { touch })
      : undefined;
    // Ask the page, not the option: the cell is a touch cell only when the browser really matched a coarse pointer.
    const coarse = touch
      ? await tab.evaluate(() => matchMedia("(pointer: coarse)").matches)
      : false;
    const readiness =
      page.readySelector === undefined
        ? undefined
        : {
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
    // An open modal belongs to the viewport: a full-page image shows its backdrop ending partway down a page it
    // really covers, and a reviewer reports that as a defect. Capture what a person sees instead.
    const modalOpen = await isModalOpen(tab);
    await nextFrames(tab);
    const image = await tab.screenshot({
      fullPage: !modalOpen,
      animations: "disabled",
      caret: "hide",
    });
    const capture = join("captures", `${id}.png`);
    writeFileSync(join(folder, capture), image);
    const pageHeight = await tab.evaluate(
      () => document.documentElement.scrollHeight,
    );
    const tops = modalOpen ? [] : sliceTops(pageHeight);
    const slices: Slice[] = [];
    for (const [index, top] of tops.slice(0, maximumSlices).entries()) {
      await nextFrames(tab);
      const slice = await tab.screenshot({
        fullPage: true,
        clip: { x: 0, y: top, width, height: captureHeight },
        animations: "disabled",
        caret: "hide",
      });
      const path = join(
        "captures",
        `${id}.slice-${String(index + 1).padStart(2, "0")}.png`,
      );
      writeFileSync(join(folder, path), slice);
      slices.push({
        capture: path,
        top,
        sha256: createHash("sha256").update(slice).digest("hex"),
      });
    }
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
    const column = await tab.evaluate(measureColumn);
    const { boxes, truncated } = await tab.evaluate(collectBoxes, 5_000);
    writeFileSync(
      join(folder, "boxes", `${id}.json`),
      `${JSON.stringify({ truncated, boxes }, null, 2)}\n`,
    );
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
      ...(steps === undefined ? {} : { steps }),
      ...(touch ? { touch: coarse, touchRequested: true } : {}),
      ...(modalOpen ? { viewportOnly: true } : {}),
      ...(slices.length ? { slices } : {}),
      ...(tops.length > maximumSlices ? { slicesTruncated: true } : {}),
      ...(column ? { column } : {}),
    };
  } finally {
    await context.close();
  }
}
