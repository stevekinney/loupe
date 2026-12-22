import { missingPageProblems } from "../probes/not-found";
import { observeControls, type Observations } from "../probes/observations";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { collectBoxes } from "./boxes";
import { waitForExpectedState, waitForQuietDom } from "./page-ready";
import { countOpen } from "../probes/open-layers";
import { expandPanels, openablePanels, type Panel } from "./panels";
import { cellId, expected404Problems, type Cell, type Column, type Slice, type Theme } from "./record";
import { type Step, runSteps } from "./steps";

export const captureHeight = 900;
/** Neighbouring slices share this many pixels, so nothing is judged only at a cut. */
export const sliceOverlap = 100;
/** Slices past this many are not written; the cell records that the page ran longer. */
export const maximumSlices = 12;

/**
 * True when a modal is open: a native dialog opened with showModal(), or an aria-modal element that can be seen.
 * A dialog opened with show() or the open attribute is not modal, and the page around it is still in use.
 */
export const isModalOpen = async (tab: Page): Promise<boolean> =>
  (await countOpen(tab, 'dialog:modal, [aria-modal="true"]')) > 0;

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
    return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden";
  });
  if (!heading) return null;
  const contentBox = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const inset = (side: "Left" | "Right") =>
      parseFloat(style[`border${side}Width`]) + parseFloat(style[`padding${side}`]);
    return { left: rect.left + inset("Left"), right: rect.right - inset("Right"), empty: rect.width === 0 && rect.height === 0 };
  };
  const start = heading.getBoundingClientRect().left;
  let column = contentBox(heading);
  for (let parent = heading.parentElement; parent && parent !== root && parent !== document.body; parent = parent.parentElement) {
    const box = contentBox(parent);
    if (box.empty) continue;
    if (Math.abs(box.left - start) > 1) break;
    column = box;
  }
  return {
    left: Math.round(column.left + scrollX),
    right: Math.round(column.right + scrollX),
    heading: (heading.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
  };
}

type CapturePage = {
  observe?: (id: string, controls: Observations) => void;
  name: string;
  url: string;
  readySelector?: string;
  expect404?: boolean;
  steps?: { action: string; step: Step }[];
  scope?: string;
};

export async function captureStates(
  browser: Browser, folder: string, page: CapturePage, width: number, theme: Theme,
): Promise<Cell[]> {
  const paths: Panel[][] = [[]];
  const cells: Cell[] = [];
  for (const panels of paths) {
    cells.push(await captureCell(browser, folder, page, width, theme, panels, (child) =>
      paths.push([...panels, child])));
  }
  return cells;
}

export async function captureCell(
  browser: Browser,
  folder: string,
  page: CapturePage,
  width: number,
  theme: Theme,
  panels: Panel[] = [],
  discover?: (panel: Panel) => void,
): Promise<Cell> {
  const suffix = panels.length ? "@panel-" + panels.map((panel) => panel.index + 1).join("-") : "";
  const id = cellId(page.name + suffix, width, theme);
  const context = await browser.newContext({
    viewport: { width, height: captureHeight },
    colorScheme: theme,
  });
  const tab = await context.newPage();
  const pageErrors: string[] = [];
  tab.on("pageerror", (error) =>
    pageErrors.push(error.message.split("\n")[0] ?? ""),
  );
  let documentError: number | undefined;
  let documents = 0;
  if (page.expect404) tab.on("response", response => {
    if (response.request().isNavigationRequest() && response.frame() === tab.mainFrame()) documents++;
  });
  tab.on("console", (message) => {
    if (message.type() !== "error") return;
    // Chromium logs a failed document as a network diagnostic. A script logging
    // identical text has arguments. Asset errors have their own URL.
    if (page.expect404 && documentError === undefined && message.args().length === 0 &&
        message.location().url === new URL(page.url).href.split("#")[0] &&
        /^Failed to load resource: the server responded with a status of 404(?: \((?:Not Found)?\))?$/.test(message.text()))
      documentError = pageErrors.length;
    pageErrors.push(`console: ${message.text().split("\n")[0]}`);
  });
  try {
    const response = await tab.goto(page.url, { waitUntil: "load" });
    const steps = page.steps?.length ? await runSteps(tab, page.steps) : [];
    const readiness = page.readySelector === undefined ? undefined : {
      selector: page.readySelector,
      visible: await waitForExpectedState(tab, page.readySelector),
    };
    let root = tab.locator(page.scope ?? "body");
    if (panels.length && readiness?.visible !== false && steps.every((step) => step.ok)) {
      const expanded = await expandPanels(tab, root, panels);
      steps.push(...expanded.steps);
      root = expanded.root;
    }
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    const settled = await waitForQuietDom(tab);
    let leftClosed: string[] = [];
    if (discover && readiness?.visible !== false && steps.every((step) => step.ok) && await root.count() === 1) {
      const found = await openablePanels(root);
      leftClosed = found.leftClosed;
      for (const child of found.panels) discover(child);
    }
    // An open modal belongs to the viewport: a full-page image shows its backdrop ending partway down a page it
    // really covers, and a reviewer reports that as a defect. Capture what a person sees instead.
    const modalOpen = await isModalOpen(tab);
    // Chromium can capture empty intrinsic-size placeholders far below the viewport.
    // Keep the containment that auto normally imposes and leave explicit hiding intact.
    if (!modalOpen) {
      await tab.evaluate(async () => {
        const deferred = [...document.querySelectorAll("*")].filter(
          (node): node is HTMLElement | SVGElement =>
            (node instanceof HTMLElement || node instanceof SVGElement) &&
            getComputedStyle(node).contentVisibility === "auto",
        );
        for (const node of deferred) {
          const contain = getComputedStyle(node).contain;
          node.style.setProperty("content-visibility", "visible", "important");
          if (contain !== "strict" && contain !== "content") {
            const size = contain.split(" ").find((part) => part === "size" || part === "inline-size");
            node.style.setProperty("contain", [size, "layout style paint"].filter(Boolean).join(" "), "important");
          }
        }
        if (deferred.length) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          await document.fonts.ready;
        }
      });
    }
    const image = await tab.screenshot({
      fullPage: !modalOpen,
      animations: "disabled",
      caret: "hide",
    });
    // Keep diagnostic images, but never give a failed replay the expected state's filename.
    const evidence = steps.every((step) => step.ok) && readiness?.visible !== false ? id : `${id}.unverified`;
    const capture = join("captures", `${evidence}.png`);
    writeFileSync(join(folder, capture), image);
    const pageHeight = await tab.evaluate(() => document.documentElement.scrollHeight);
    const tops = modalOpen ? [] : sliceTops(pageHeight);
    const slices: Slice[] = [];
    for (const [index, top] of tops.slice(0, maximumSlices).entries()) {
      const slice = await tab.screenshot({
        fullPage: true,
        clip: { x: 0, y: top, width, height: captureHeight },
        animations: "disabled",
        caret: "hide",
      });
      const path = join("captures", `${evidence}.slice-${String(index + 1).padStart(2, "0")}.png`);
      writeFileSync(join(folder, path), slice);
      slices.push({ capture: path, top, sha256: createHash("sha256").update(slice).digest("hex") });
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
    const expected404 = page.expect404 ? {
      responseUrl: response?.url() ?? null,
      capturedUrl: tab.url(),
      redirected: documents !== 1 || !!response?.request().redirectedFrom(),
      problems: await missingPageProblems(tab),
      ...(response?.status() === 404 && documentError !== undefined
        ? { diagnostic: pageErrors.splice(documentError, 1)[0] } : {}),
    } : undefined;
    const documentReady = expected404
      ? expected404Problems(page.url, response?.status() ?? null, expected404).length === 0
      : !response || response.ok();
    if (page.observe && !blank && settled && !modalOpen && !pageErrors.length &&
        documentReady && readiness?.visible !== false && steps.every((step) => step.ok) &&
        await root.count() === 1)
      page.observe(id, await root.evaluate(observeControls));
    const column = await tab.evaluate(measureColumn);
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
      ...(expected404 ? { expected404 } : {}),
      pageErrors,
      unsettled: !settled,
      ...(readiness === undefined ? {} : { readiness }),
      ...(steps.length ? { steps } : {}),
      ...(panels.length ? { panels } : {}),
      ...(leftClosed.length ? { leftClosed } : {}),
      ...(modalOpen ? { viewportOnly: true } : {}),
      ...(slices.length ? { slices } : {}),
      ...(tops.length > maximumSlices ? { slicesTruncated: true } : {}),
      ...(column ? { column } : {}),
    };
  } finally {
    await context.close();
  }
}
