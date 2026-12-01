import type { Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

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
    async run({ page, scope }) {
      const count = await scope.locator("video, audio").count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No video or audio elements in scope.",
        };
      // The rule waits 5 seconds so a script-started player has time to show itself.
      await page.waitForTimeout(5000);
      const findings = await scope.evaluate((root) => {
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
      });
      return verdict(findings);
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
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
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
          if (image.clientWidth > 0 && image.naturalWidth < needed) {
            findings.push({
              message: `naturalWidth ${image.naturalWidth} < clientWidth ${image.clientWidth} * devicePixelRatio ${ratio} = ${needed} (${image.currentSrc.slice(0, 80)})`,
              element: "img",
            });
          }
        }
        return {
          checked: images.filter((image) => image.clientWidth > 0).length,
          skipped,
          findings,
        };
      });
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
          }
          const painted = (value: string) =>
            value !== "rgba(0, 0, 0, 0)" && value !== "transparent";
          const cards: {
            key: string;
            width: number;
            height: number;
            broken: number;
            bare: number;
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
            });
          }
          return cards;
        }, keys);
      // Let the baseline images settle before measuring.
      await scope
        .evaluate((root) =>
          Promise.race([
            Promise.all(
              [...root.querySelectorAll<HTMLImageElement>("img")].map(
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
            ),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ]),
        )
        .catch(() => undefined);
      const before: Card[] = await measure(null);
      if (before.length === 0)
        return {
          status: "not-applicable",
          reason: "No img elements in scope.",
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
        await page.reload({ waitUntil: "load" });
        after = await measure(before.map((card) => card.key));
      } finally {
        await page.unroute("**/*", failImages);
      }
      const findings: Finding[] = [];
      for (const card of before) {
        const failed = after.find((candidate) => candidate.key === card.key);
        if (!failed) {
          findings.push({
            message: `card ${card.key} is missing after its images failed to load; it was ${Math.round(card.width)}x${Math.round(card.height)}`,
          });
          continue;
        }
        if (
          Math.abs(failed.width - card.width) > 1 ||
          Math.abs(failed.height - card.height) > 1
        ) {
          findings.push({
            message: `card ${card.key} is ${Math.round(failed.width)}x${Math.round(failed.height)} with failed images, ${Math.round(card.width)}x${Math.round(card.height)} on a normal load; limit 1px`,
          });
        }
        if (failed.bare > 0) {
          findings.push({
            message: `card ${card.key} has ${failed.bare} failed image(s) showing only the browser's broken-image rendering; each needs a placeholder or styled background`,
          });
        }
      }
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
