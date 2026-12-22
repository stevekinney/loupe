/**
 * What a probe owes the page it borrows: a resize whose own transitions are over before anything is measured, and every
 * scroll offset put back afterwards. The rendered-measurement probes share one page, so a frame that one of them
 * leaves scrolled is a defect the next one reports.
 */
import type { Page } from "playwright";

/**
 * Resizes the window and finishes the animations the new size started, so nobody measures a page on its way there.
 * What was moving already keeps moving. `handlerMilliseconds` waits first for a page that lays itself out from a
 * debounced resize handler.
 */
export async function resizeAndFinish(
  page: Page,
  size: { width: number; height: number },
  handlerMilliseconds = 0,
): Promise<void> {
  const running = await page.evaluateHandle(
    () => new Set(document.getAnimations()),
  );
  try {
    await page.setViewportSize(size);
    if (handlerMilliseconds > 0) await page.waitForTimeout(handlerMilliseconds);
    await page.evaluate(async (before) => {
      const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      // The end of one transition can start the next.
      for (let round = 0; round < 10; round++) {
        await frame();
        await frame();
        const started = document
          .getAnimations()
          .filter(
            (animation) =>
              !before.has(animation) &&
              animation.playState === "running" &&
              animation.timeline instanceof DocumentTimeline &&
              Number.isFinite(
                Number(animation.effect?.getComputedTiming().endTime),
              ),
          );
        if (started.length === 0) return;
        for (const animation of started) {
          try {
            animation.finish();
          } catch {
            animation.cancel();
          }
        }
      }
    }, running);
  } finally {
    await running.dispose();
  }
}

/** Notes how far every element is scrolled, and returns a function that puts all of them back. */
export async function rememberScroll(page: Page): Promise<() => Promise<void>> {
  const offsets = await page.evaluateHandle(
    () =>
      new Map(
        [...document.querySelectorAll("*")].map((element) => [
          element,
          [element.scrollLeft, element.scrollTop] as const,
        ]),
      ),
  );
  return async () => {
    try {
      await offsets.evaluate((recorded) => {
        for (const [element, [left, top]] of recorded)
          if (
            element.isConnected &&
            (element.scrollLeft !== left || element.scrollTop !== top)
          )
            element.scrollTo({ left, top, behavior: "instant" });
      });
    } finally {
      await offsets.dispose();
    }
  };
}
