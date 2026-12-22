import type { Page, Response } from "playwright";

export type RequestWatch = {
  /**
   * Resolves true once every request the page made has finished and the page has painted twice with its fonts
   * loaded, so content a fetch delivered is on screen. It waits on those events, not on a delay, and gives up
   * (false) after the same five seconds the capture allows its own settle.
   */
  settled(): Promise<boolean>;
  stop(): void;
};

/** Requests that stay open on purpose; waiting for them to finish would wait for the page to close. */
const openEnded = new Set(["eventsource", "websocket", "media", "ping"]);

/**
 * Counts the page's requests from the moment it is called, so call it before `goto`. A page that renders from a
 * fetch is empty at the load event; probes that read it then report "not applicable" for text the capture shows.
 */
export function watchRequests(page: Page): RequestWatch {
  const inflight = new Set<unknown>();
  let waiters: (() => void)[] = [];
  const done = (request: unknown) => {
    inflight.delete(request);
    if (inflight.size === 0) {
      const ready = waiters;
      waiters = [];
      for (const resolve of ready) resolve();
    }
  };
  const started = (request: { resourceType(): string }) => {
    if (!openEnded.has(request.resourceType())) inflight.add(request);
  };
  // A fetch-based event stream has resource type "fetch", but its response never finishes.
  const response = (value: Response) => {
    if (/^text\/event-stream(?:\s*;|\s*$)/i.test(value.headers()["content-type"] ?? ""))
      done(value.request());
  };
  page.on("request", started);
  page.on("response", response);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  const idle = () =>
    inflight.size === 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => waiters.push(resolve));
  const paint = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
  const settle = async () => {
    // A response can start the next request while the page paints, so look again until a paint ends with none out.
    do {
      await idle();
      await paint();
    } while (inflight.size > 0);
    return true;
  };
  return {
    settled: () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 5_000);
      });
      return Promise.race([settle().catch(() => false), bound]).finally(() =>
        clearTimeout(timer),
      );
    },
    stop: () => {
      page.off("request", started);
      page.off("response", response);
      page.off("requestfinished", done);
      page.off("requestfailed", done);
    },
  };
}

/** A caller-selected state, rather than document load, is the witness that the page is usable. */
export async function waitForExpectedState(
  page: Page,
  selector: string,
): Promise<boolean> {
  return page.waitForFunction((query) => {
    const visibleAndUsable = (element: Element) => {
      const box = element.getBoundingClientRect();
      if (!(box.width > 0 && box.height > 0) || !element.checkVisibility({ visibilityProperty: true })) return false;
      for (let current: Element | null = element; current; current = current.parentElement)
        if (current.hasAttribute("inert") || current.getAttribute("aria-busy") === "true") return false;
      return true;
    };
    return [...document.querySelectorAll(query)].some(visibleAndUsable);
  }, selector, { timeout: 5_000 }).then(() => true, () => false);
}

/** Use the same half-second of DOM quiet for screenshots and standalone panel discovery. */
export async function waitForQuietDom(page: Page): Promise<boolean> {
  return page.evaluate(() => new Promise<boolean>((resolve) => {
    const finish = (settled: boolean) => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(deadline);
      resolve(settled);
    };
    const deadline = setTimeout(() => finish(false), 5_000);
    let quiet = setTimeout(() => finish(true), 500);
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(() => finish(true), 500);
    });
    observer.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, characterData: true,
    });
  })).catch(() => false);
}
