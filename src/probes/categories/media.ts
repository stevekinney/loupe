import type { LaunchOptions, Page } from "playwright";
import { waitForQuietDom, watchRequests } from "../../verify/page-ready";
import type { Finding, Probe, ProbeResult } from "../types";

/**
 * Opens the page's current URL in a second Chromium started with `options`, for a check that names a launch
 * flag (an autoplay policy) the shared browser was not given. Returns null when this page has no browser to
 * launch another from, or the second browser cannot start.
 */
async function withLaunchedBrowser<T>(
  page: Page,
  options: LaunchOptions,
  work: (launched: Page) => Promise<T>,
  beforeLoad?: (launched: Page) => Promise<void>,
): Promise<T | null> {
  const type = page.context().browser()?.browserType();
  if (!type) return null;
  const storageState = await page
    .context()
    .storageState()
    .catch(() => undefined);
  const browser = await type
    .launch({ headless: true, ...options })
    .catch(() => null);
  if (!browser) return null;
  let launched: Page | null = null;
  try {
    const context = await browser.newContext({
      storageState,
      viewport: page.viewportSize() ?? { width: 1280, height: 900 },
    });
    launched = await context.newPage();
    await beforeLoad?.(launched);
    await launched.goto(page.url(), { waitUntil: "load" });
    return await work(launched);
  } catch {
    return null;
  } finally {
    // Chromium can wait seconds on a page's open keep-alive connections when it closes; leaving the page first
    // makes the close immediate.
    await launched?.goto("about:blank").catch(() => undefined);
    await browser.close();
  }
}

/** A selector that finds the same element again on a fresh load of the page. Runs in the page. */
const cssPathOf = (root: Element): string => {
  const parts: string[] = [];
  for (
    let node: Element | null = root;
    node && node !== document.documentElement;
    node = node.parentElement
  )
    parts.unshift(
      `${node.tagName.toLowerCase()}:nth-child(${[...(node.parentElement?.children ?? [])].indexOf(node) + 1})`,
    );
  return parts.length > 0 ? `html > ${parts.join(" > ")}` : "html";
};

const settleLayout = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

/**
 * Runs `work` at each viewport size and restores the original size afterwards, even when the page was
 * opened with no emulated viewport.
 */
async function withViewport(
  page: Page,
  sizes: { width: number; height?: number }[],
  work: (size: { width: number; height: number }) => Promise<void>,
): Promise<void> {
  const original =
    page.viewportSize() ??
    (await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })));
  try {
    for (const size of sizes) {
      const resolved = {
        width: size.width,
        height: size.height ?? original.height,
      };
      await page.setViewportSize(resolved);
      await settleLayout(page);
      await work(resolved);
    }
  } finally {
    await page.setViewportSize(original);
  }
}

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

export const probes: Probe[] = [
  {
    id: "UI-141",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen is a painted mock of a video tile, not a real video or audio element, so there is no element to read autoplay, muted or paused from. Chromium's autoplay-policy launch flag also cannot be set from a probe.",
    },
    async run({ page, scope, mode }) {
      const count = await scope.locator("video, audio").count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No video or audio elements in scope.",
        };
      const measure = (root: Element) => {
        const found: { message: string; element: string }[] = [];
        for (const media of root.querySelectorAll<HTMLMediaElement>(
          "video, audio",
        )) {
          const autoplays = media.hasAttribute("autoplay") || !media.paused;
          if (autoplays && !media.muted && media.volume > 0) {
            found.push({
              message: `autoplay=${media.hasAttribute("autoplay")} paused=${media.paused} muted=${media.muted} volume=${media.volume}; expected muted or volume 0`,
              element: media.tagName.toLowerCase(),
            });
          }
        }
        return found;
      };
      // The rule launches Chromium with --autoplay-policy=no-user-gesture-required, loads the page, waits 5 seconds
      // and reads every media element. The shared browser keeps its default policy, which silently blocks a
      // script-started player that has no autoplay attribute, so in page mode the page is opened in a second
      // browser with the flag and a fake clock, and those 5 seconds pass at once.
      const scopePath =
        mode === "page" ? await scope.evaluate(cssPathOf) : null;
      const launched = scopePath
        ? await withLaunchedBrowser(
            page,
            { args: ["--autoplay-policy=no-user-gesture-required"] },
            async (browserPage) => {
              await browserPage.clock.runFor(5000);
              return browserPage.locator(scopePath).first().evaluate(measure);
            },
            (browserPage) => browserPage.clock.install(),
          )
        : null;
      // The second browser is the one the rule describes, so its reading is the verdict: the shared page read at its
      // first paint would judge a state a script changes within the 5 seconds. A fragment has no second browser, and
      // neither does a page whose second browser could not start; those wait the real 5 seconds on the shared page.
      if (launched) return verdict(launched);
      await page.waitForTimeout(5000);
      return verdict(await scope.evaluate(measure));
    },
  },
  {
    id: "UI-144",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws its landscape as inline SVG scaled with a CSS blur, so there is no img element with a naturalWidth to compare against its rendered width, and the stage cannot hold a low-resolution raster file.",
    },
    async run({ page, scope, mode }) {
      const measureImages = async (root: Element) => {
        // The rule is measured at deviceScaleFactor 2. A live page keeps its own ratio, so an image that
        // offers a srcset candidate list was already given the candidate for that ratio and cannot be
        // judged against 2x here.
        const ratio = Math.max(window.devicePixelRatio, 2);
        const candidates = [
          ...root.querySelectorAll<HTMLImageElement>("img"),
        ].filter(
          (image) =>
            image.complete &&
            image.naturalWidth > 0 &&
            // A tracking pixel or spacer drawn at a couple of pixels is not a picture of anything.
            !(image.clientWidth <= 2 && image.clientHeight <= 2) &&
            !/\.svg(\?|#|$)|^data:image\/svg/i.test(image.currentSrc),
        );
        const hasCandidateList = (image: HTMLImageElement) =>
          !!image.getAttribute("srcset") ||
          !!image.closest("picture")?.querySelector("source[srcset]");
        const skipped =
          window.devicePixelRatio < 2
            ? candidates.filter(hasCandidateList).length
            : 0;
        const images =
          window.devicePixelRatio < 2
            ? candidates.filter((image) => !hasCandidateList(image))
            : candidates;
        const findings: { message: string; element: string }[] = [];
        for (const image of images) {
          const needed = image.clientWidth * ratio;
          // naturalWidth is divided by the density a srcset candidate declares; the file's own pixels are what the screen gets.
          let pixels = image.naturalWidth;
          if (hasCandidateList(image) && image.currentSrc) {
            const file = new Image();
            file.src = image.currentSrc;
            await file.decode().catch(() => undefined);
            pixels = Math.max(pixels, file.naturalWidth);
          }
          if (image.clientWidth > 0 && pixels < needed) {
            findings.push({
              message: `naturalWidth ${pixels} < clientWidth ${image.clientWidth} * devicePixelRatio ${ratio} = ${needed} (${image.currentSrc.slice(0, 80)})`,
              element: "img",
            });
          }
        }
        return {
          checked: images.filter((image) => image.clientWidth > 0).length,
          skipped,
          findings,
        };
      };
      let result = await scope.evaluate(measureImages);
      // An image that offers a candidate list was given the candidate for this page's own ratio. The rule's
      // context has deviceScaleFactor 2, so open the page there and measure again, as the rule says.
      const browser = page.context().browser();
      if (result.skipped > 0 && mode === "page" && browser) {
        const scopePath = await scope.evaluate(cssPathOf);
        const storageState = await page
          .context()
          .storageState()
          .catch(() => undefined);
        const context = await browser.newContext({
          deviceScaleFactor: 2,
          storageState,
          viewport: page.viewportSize() ?? { width: 1280, height: 900 },
        });
        try {
          const retina = await context.newPage();
          await retina.goto(page.url(), { waitUntil: "load" });
          // A page that never finishes an image is judged on the images it did finish.
          await retina
            .waitForFunction(
              () =>
                [...document.images].every(
                  (image) => image.complete || image.loading === "lazy",
                ),
              undefined,
              { timeout: 3000 },
            )
            .catch(() => undefined);
          const measured = await retina
            .locator(scopePath)
            .first()
            .evaluate(measureImages);
          // The second page opens at its starting state; keep what the live page already found as well.
          const known = new Set(
            measured.findings.map((finding) => finding.message),
          );
          result = {
            ...measured,
            findings: [
              ...measured.findings,
              ...result.findings.filter(
                (finding) => !known.has(finding.message),
              ),
            ],
          };
        } catch {
          // Keep the original result: it reports the images it could not judge as not-verified.
        } finally {
          await context.close();
        }
      }
      if (result.findings.length > 0)
        return { status: "fail", findings: result.findings };
      if (result.checked === 0 && result.skipped > 0)
        return {
          status: "not-verified",
          reason: `${result.skipped} img element(s) choose a srcset candidate for the page's own pixel ratio, which is below 2; they need a context with deviceScaleFactor 2.`,
        };
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No loaded, visible raster img elements in scope.",
        };
      return { status: "pass" };
    },
  },
  {
    id: "UI-145",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The rule reloads the page with every image request failing and compares card boxes against a baseline; the specimen has no img elements, so a reload cannot change anything the probe could measure.",
    },
    async run({ page, scope }) {
      type Card = {
        key: string;
        width: number;
        height: number;
        broken: number;
        bare: number;
        video: boolean;
        tag: string;
        /** False while a video in it still waits for its own size; until then the browser draws it 300 by 150. */
        sized: boolean;
      };
      // A card is the nearest list item, article, figure, card-like or link ancestor of an image. It is
      // keyed by its child-index path from the scope, so it can be found again after a reload even when
      // a failed image is swapped out for a placeholder.
      const measure = (keys: string[] | null) =>
        scope.evaluate((root, wanted) => {
          const pathOf = (element: Element) => {
            const parts: number[] = [];
            for (
              let node: Element | null = element;
              node && node !== root;
              node = node.parentElement
            )
              parts.unshift(
                node.parentElement
                  ? [...node.parentElement.children].indexOf(node)
                  : 0,
              );
            return parts.join(".");
          };
          const cardOf = (image: HTMLImageElement) =>
            image.closest<HTMLElement>(
              "li, article, figure, [class*=card i], a",
            ) ?? image.parentElement;
          const byKey = new Map<string, HTMLElement>();
          if (wanted) {
            for (const key of wanted) {
              let node: Element | null = root;
              for (const part of key.split(".").filter(Boolean))
                node = node?.children[Number(part)] ?? null;
              if (node instanceof HTMLElement && node !== root)
                byKey.set(key, node);
            }
          } else {
            for (const image of root.querySelectorAll<HTMLImageElement>(
              "img",
            )) {
              const card = cardOf(image);
              if (card && card !== root) byKey.set(pathOf(card), card);
            }
            // A video with no size of its own takes its poster's shape, so the video's own box is what to compare.
            // One that plays by itself moves on to the clip's shape at a moment no check can predict, so it is left out.
            for (const video of root.querySelectorAll<HTMLVideoElement>(
              "video[poster]:not([autoplay])",
            ))
              byKey.set(pathOf(video), video);
          }
          const painted = (value: string) =>
            value !== "rgba(0, 0, 0, 0)" && value !== "transparent";
          const cards: {
            key: string;
            width: number;
            height: number;
            broken: number;
            bare: number;
            video: boolean;
            tag: string;
            sized: boolean;
          }[] = [];
          for (const [key, card] of byKey) {
            const box = card.getBoundingClientRect();
            let broken = 0;
            let bare = 0;
            for (const image of card.querySelectorAll<HTMLImageElement>(
              "img",
            )) {
              if (!(image.complete && image.naturalWidth === 0)) continue;
              broken++;
              const style = getComputedStyle(image);
              const frame = image.parentElement;
              const frameStyle = frame ? getComputedStyle(frame) : null;
              const imageBox = image.getBoundingClientRect();
              const hidden =
                style.display === "none" || style.visibility === "hidden";
              const sibling = [...(frame?.children ?? [])].some(
                (other) =>
                  other !== image &&
                  !other.matches("img") &&
                  other.getBoundingClientRect().height > 8 &&
                  (other.textContent?.trim() === "" ||
                    getComputedStyle(other).backgroundColor !==
                      "rgba(0, 0, 0, 0)" ||
                    other.querySelector("svg, img") !== null),
              );
              // A wrapper only counts as a placeholder frame when it is not the card itself and is
              // painted behind an image-sized area.
              const framed =
                !!frame &&
                frame !== card &&
                !!frameStyle &&
                painted(frameStyle.backgroundColor) &&
                frame.getBoundingClientRect().width >= imageBox.width - 1 &&
                frame.getBoundingClientRect().height >= imageBox.height - 1;
              const fallback =
                style.backgroundImage !== "none" ||
                painted(style.backgroundColor) ||
                framed ||
                (hidden && sibling);
              if (!fallback) bare++;
            }
            cards.push({
              key,
              width: box.width,
              height: box.height,
              broken,
              bare,
              video: card.matches("video"),
              tag: card.tagName,
              // A video told to load nothing never says its size, so there is nothing to wait for.
              sized: ![
                ...(card.matches("video")
                  ? [card as HTMLVideoElement]
                  : card.querySelectorAll<HTMLVideoElement>("video")),
              ].some(
                (video) =>
                  video.readyState === HTMLMediaElement.HAVE_NOTHING &&
                  video.networkState === HTMLMediaElement.NETWORK_LOADING,
              ),
            });
          }
          return cards;
        }, keys);
      const settleImages = () => scope
        .evaluate((root) =>
          Promise.race([
            Promise.all(
              [
                // A video takes its own size once its metadata is in, which can be after everything else.
                ...[...root.querySelectorAll<HTMLVideoElement>("video")].map(
                  (video) =>
                    video.readyState > HTMLMediaElement.HAVE_NOTHING ||
                    video.error !== null ||
                    video.preload === "none" ||
                    video.networkState === HTMLMediaElement.NETWORK_EMPTY
                      ? Promise.resolve()
                      : new Promise<void>((resolve) => {
                          for (const name of ["loadedmetadata", "error"])
                            video.addEventListener(name, () => resolve(), { once: true });
                          video.querySelector("source:last-of-type")?.addEventListener("error", () => resolve(), { once: true });
                        }),
                ),
                ...[...root.querySelectorAll<HTMLImageElement>("img")].map(
                (image) =>
                  image.complete
                    ? Promise.resolve()
                    : new Promise<void>((resolve) => {
                        image.addEventListener("load", () => resolve(), {
                          once: true,
                        });
                        image.addEventListener("error", () => resolve(), {
                          once: true,
                        });
                      }),
                ),
              ],
            ),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ]).then(
            // The box takes its new size a frame after the event.
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                ),
              ),
          ),
        )
        .catch(() => undefined);
      // Let the images on the page settle before measuring.
      await settleImages();
      // A video says nothing when its poster fails, and a server that answers a missing file with its home page
      // leaves no failed request either. Loading the same address as an image settles it.
      const posters = await scope.evaluate((root) =>
        Promise.all(
          [...root.querySelectorAll<HTMLVideoElement>("video[poster]")]
            .filter((video) => video.poster !== "")
            .map(
              (video) =>
                new Promise<{
                  address: string;
                  state: "loaded" | "broken" | "waiting";
                }>((resolve) => {
                  const address = video.poster.slice(0, 200);
                  const image = new Image();
                  image.onload = () => resolve({ address, state: "loaded" });
                  image.onerror = () => resolve({ address, state: "broken" });
                  setTimeout(
                    () => resolve({ address, state: "waiting" }),
                    1500,
                  );
                  image.src = video.poster;
                }),
            ),
        ),
      );
      const live: Card[] = await measure(null);
      if (live.length === 0 && posters.length === 0)
        return {
          status: "not-applicable",
          reason: "No img elements or video posters in scope.",
        };
      const addresses = (state: "broken" | "waiting") => [
        ...new Set(
          posters
            .filter((poster) => poster.state === state)
            .map((poster) => poster.address),
        ),
      ];
      const findings: Finding[] = addresses("broken").map((address) => ({
        message: `the video poster ${address} did not load as an image`,
        element: "video",
      }));
      const unanswered = addresses("waiting");
      const keys = live.map((card) => card.key);
      /** Reloads, waits for what the page draws from its own requests, and measures the same boxes again. */
      const reloadAndMeasure = async (): Promise<Card[]> => {
        const watch = watchRequests(page);
        try {
          await page.reload({ waitUntil: "domcontentloaded" });
          await watch.settled();
        } finally {
          watch.stop();
        }
        await settleImages();
        const cards = await measure(keys);
        if (cards.length === keys.length) return cards;
        await waitForQuietDom(page);
        return measure(keys);
      };
      // A plain reload first. A page that doesn't come back the same way can't show what a failed image does to it.
      const before = await reloadAndMeasure();
      const lost = live.filter(
        (card) =>
          !before.some(
            (again) => again.key === card.key && again.tag === card.tag,
          ),
      );
      if (lost.length > 0)
        return findings.length > 0
          ? { status: "fail", findings }
          : {
              status: "not-verified",
              reason: `${lost.length} of ${live.length} image cards and videos did not come back after a plain reload, so the page could not be measured with its images failing.`,
            };
      const failImages = (route: {
        request(): { resourceType(): string };
        fulfill(options: { status: number; body: string }): Promise<void>;
        fallback(): Promise<void>;
      }) =>
        route.request().resourceType() === "image"
          ? route.fulfill({ status: 404, body: "" })
          : route.fallback();
      await page.route("**/*", failImages);
      let after: Card[];
      try {
        after = await reloadAndMeasure();
      } finally {
        await page.unroute("**/*", failImages);
      }
      const unsized = new Set<string>();
      for (const card of before) {
        const failed = after.find((candidate) => candidate.key === card.key);
        if (!failed) {
          findings.push({
            message: `card ${card.key} is missing after its images failed to load; it was ${Math.round(card.width)}x${Math.round(card.height)}`,
          });
          continue;
        }
        if (!card.sized || !failed.sized) unsized.add(card.key);
        else if (
          Math.abs(failed.width - card.width) > 1 ||
          Math.abs(failed.height - card.height) > 1
        ) {
          findings.push({
            message: `${card.video ? "video" : "card"} ${card.key} is ${Math.round(failed.width)}x${Math.round(failed.height)} with failed images, ${Math.round(card.width)}x${Math.round(card.height)} on a normal load; limit 1px`,
          });
        }
        if (failed.bare > 0) {
          findings.push({
            message: `card ${card.key} has ${failed.bare} failed image(s) showing only the browser's broken-image rendering; each needs a placeholder or styled background`,
          });
        }
      }
      if (findings.length === 0 && unsized.size > 0)
        return {
          status: "not-verified",
          reason: `${unsized.size} of ${live.length} image cards and videos hold a video whose size did not arrive within 1.5 seconds, so their size could not be compared.`,
        };
      if (findings.length === 0 && unanswered.length > 0)
        return {
          status: "not-verified",
          reason: `No answer within 1.5 seconds for the video poster ${unanswered.join(", ")}.`,
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-147",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const measure = (label: string) =>
        scope.evaluate((root, where) => {
          const media = [
            ...root.querySelectorAll<Element>("img, video, canvas, svg"),
          ].filter((el) => {
            if (el.parentElement?.closest("svg")) return false;
            const box = el.getBoundingClientRect();
            return box.width >= 40 && box.height >= 24;
          });
          const hasMedia = (el: Element) => media.some((m) => el.contains(m));
          const area = (el: Element) => {
            const box = el.getBoundingClientRect();
            return box.width * box.height;
          };
          // A tile is the child of the first ancestor that holds two or more media-bearing children.
          const tiles = new Map<Element, Element>();
          for (const item of media) {
            let current: Element = item;
            while (current.parentElement && current.parentElement !== root) {
              const siblings = [...current.parentElement.children].filter(
                hasMedia,
              );
              if (siblings.length >= 2) {
                const known = tiles.get(current);
                if (!known || area(item) > area(known))
                  tiles.set(current, item);
                break;
              }
              current = current.parentElement;
            }
          }
          const ownText = (el: Element) =>
            [...el.childNodes].some(
              (node) => node.nodeType === 3 && node.textContent?.trim(),
            );
          const rows: {
            tileTop: number;
            mediaHeight: number;
            textTop: number | null;
          }[] = [];
          for (const [tile, item] of tiles) {
            // The media container is the outermost text-free, block-level wrapper between the image and
            // the tile; an image with no such wrapper is measured directly.
            let frame: Element = item;
            while (
              frame.parentElement &&
              frame.parentElement !== tile &&
              !(frame.parentElement.textContent ?? "").trim() &&
              getComputedStyle(frame.parentElement).display !== "inline"
            )
              frame = frame.parentElement;
            const text = [...tile.querySelectorAll("*")].find((el) => {
              if (el.contains(item) || frame.contains(el) || !ownText(el))
                return false;
              const box = el.getBoundingClientRect();
              return box.width > 0 && box.height > 0;
            });
            rows.push({
              tileTop: tile.getBoundingClientRect().top,
              mediaHeight: frame.getBoundingClientRect().height,
              textTop: text ? text.getBoundingClientRect().top : null,
            });
          }
          const grouped: (typeof rows)[] = [];
          for (const row of rows.sort((a, b) => a.tileTop - b.tileTop)) {
            const last = grouped[grouped.length - 1];
            if (last?.[0] && Math.abs(last[0].tileTop - row.tileTop) < 2)
              last.push(row);
            else grouped.push([row]);
          }
          const findings: { message: string }[] = [];
          let compared = 0;
          for (const group of grouped) {
            if (group.length < 2) continue;
            compared++;
            const heights = group.map((r) => r.mediaHeight);
            const spread = Math.max(...heights) - Math.min(...heights);
            if (spread > 1)
              findings.push({
                message: `media heights in one row differ by ${spread.toFixed(1)}px (${heights.map((h) => Math.round(h)).join(", ")}) at ${where}; limit 1px`,
              });
            const tops = group
              .map((r) => r.textTop)
              .filter((t): t is number => t !== null);
            if (tops.length > 1) {
              const textSpread = Math.max(...tops) - Math.min(...tops);
              if (textSpread > 1)
                findings.push({
                  message: `name text tops in one row differ by ${textSpread.toFixed(1)}px at ${where}; limit 1px`,
                });
            }
          }
          return { compared, findings };
        }, label);
      // The rule is judged at 320px and 1280px. In fixture mode the shared page is left at its own size.
      const sizes = mode === "page" ? [{ width: 320 }, { width: 1280 }] : null;
      let compared = 0;
      const findings: Finding[] = [];
      const collect = async (label: string) => {
        const result = await measure(label);
        compared += result.compared;
        findings.push(...result.findings);
      };
      if (sizes) {
        await withViewport(page, sizes, async (size) => {
          await collect(`${size.width}px viewport`);
        });
      } else {
        await collect("the current viewport");
      }
      if (compared === 0)
        return {
          status: "not-applicable",
          reason: "No row of two or more media tiles in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-149",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The check compares the hero and the first content block with window.innerHeight at 1366x768 and 375x667; the specimen is a 170px mock box inside a fixed-width stage, so its fold is not the viewport's.",
    },
    async run({ page, scope }) {
      const sizes = [
        { width: 1366, height: 768 },
        { width: 375, height: 667 },
      ];
      const findings: Finding[] = [];
      let checkedAny = false;
      await withViewport(page, sizes, async (size) => {
        await page.evaluate(() => window.scrollTo(0, 0));
        const outcome = await scope.evaluate((root) => {
          const viewportWidth = window.innerWidth;
          // The hero is the first wide, tall media element or url() background near the top of the page.
          const candidates = [
            ...root.querySelectorAll<HTMLElement>("*"),
          ].filter((el) => {
            const box = el.getBoundingClientRect();
            if (box.width < viewportWidth * 0.6 || box.height < 100)
              return false;
            if (box.top > window.innerHeight * 0.5) return false;
            const isMedia = el.matches("img, picture, video, canvas, svg");
            const background = /url\(/.test(
              getComputedStyle(el).backgroundImage,
            );
            return isMedia || background;
          });
          const hero = candidates[0];
          if (!hero) return { hero: false } as const;
          let container: HTMLElement = hero;
          while (
            container.parentElement &&
            container.parentElement !== root &&
            container.parentElement.getBoundingClientRect().height <=
              hero.getBoundingClientRect().height + 8
          )
            container = container.parentElement;
          const heroBottom = container.getBoundingClientRect().bottom;
          // The first content block is the highest text-bearing element that starts below the hero, in
          // normal flow.
          let next: HTMLElement | null = null;
          let nextTop = Infinity;
          for (const el of root.querySelectorAll<HTMLElement>("*")) {
            if (container.contains(el) || el.contains(container)) continue;
            const box = el.getBoundingClientRect();
            if (box.height === 0 || box.top < heroBottom - 1) continue;
            const position = getComputedStyle(el).position;
            if (position === "fixed" || position === "sticky") continue;
            const hasText = [...el.childNodes].some(
              (node) => node.nodeType === 3 && node.textContent?.trim(),
            );
            if (hasText && box.top < nextTop) {
              next = el;
              nextTop = box.top;
            }
          }
          if (!next) return { hero: true, next: false } as const;
          const style = getComputedStyle(next);
          const lineHeight =
            style.lineHeight === "normal"
              ? parseFloat(style.fontSize) * 1.2
              : parseFloat(style.lineHeight);
          return {
            hero: true,
            next: true,
            top: nextTop,
            lineHeight,
            innerHeight: window.innerHeight,
          } as const;
        });
        if (!outcome.hero || !outcome.next) return;
        checkedAny = true;
        if (outcome.top > outcome.innerHeight - outcome.lineHeight) {
          findings.push({
            message: `at ${size.width}x${size.height} the first content block starts at ${Math.round(outcome.top)}px; it must start at most ${Math.round(outcome.innerHeight - outcome.lineHeight)}px (viewport ${outcome.innerHeight} minus one ${outcome.lineHeight.toFixed(1)}px line)`,
          });
        }
      });
      if (!checkedAny)
        return {
          status: "not-applicable",
          reason: "No hero followed by a content block in scope.",
        };
      return verdict(findings);
    },
  },
];
