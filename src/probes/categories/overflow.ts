import { choiceGeometry } from "../choice-geometry";
import { inspectEmptySpace } from "../empty-space";
import type { ElementHandle, Page } from "playwright";
import { describeSkipped, pressToggle, refusalOf } from "../disclosures";
import { resizeAndFinish } from "../page-state";
import type { Finding, Probe, ProbeResult } from "../types";

/**
 * Waits for a visible `[role=tooltip]` (or open menu popup, per `selector`) for up to `milliseconds`, then runs the
 * page's timers through the same `milliseconds` on the fake clock (a show delay or a positioning pass that follows
 * the reveal must land before the box is read) and lets a running transition finish.
 */
async function untilShown(
  page: Page,
  selector: string,
  milliseconds = 100,
): Promise<void> {
  await revealed(page, selector, milliseconds);
  await page.clock.runFor(milliseconds).catch(() => undefined);
  await page
    .evaluate(() =>
      Promise.race([
        Promise.allSettled(
          document
            .getAnimations()
            .filter(
              (animation) =>
                animation.playState === "running" &&
                Number.isFinite(
                  animation.effect?.getComputedTiming().endTime ?? 0,
                ),
            )
            .map((animation) => animation.finished),
        ),
        new Promise((resolve) => setTimeout(resolve, 150)),
      ]),
    )
    .catch(() => undefined);
}

/** Installs the page's fake clock before the probe acts, so every timer the page sets afterwards can be advanced. */
const withClock = (probe: Probe): Probe => ({
  ...probe,
  async run(context) {
    await context.page.clock.install().catch(() => undefined);
    return probe.run(context);
  },
});

async function revealed(
  page: Page,
  selector: string,
  milliseconds: number,
): Promise<void> {
  await page
    .waitForFunction(
      (query) =>
        [...document.querySelectorAll<HTMLElement>(query)].some((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return (
            box.width > 0 &&
            box.height > 0 &&
            style.visibility !== "hidden" &&
            style.display !== "none"
          );
        }),
      selector,
      { timeout: milliseconds, polling: "raf" },
    )
    .catch(() => undefined);
}

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/**
 * Runs `measure` at each viewport width in page mode and restores the original viewport afterwards.
 * In fixture mode the shared page is left alone and `measure` runs once at the current size.
 */
async function acrossViewports(
  page: Page,
  mode: "fixture" | "page",
  sizes: { width: number; height?: number }[],
  measure: (label: string) => Promise<Finding[]>,
  resizeHandlerMilliseconds = 0,
): Promise<Finding[]> {
  if (mode !== "page") return measure("current viewport");
  const original =
    page.viewportSize() ??
    (await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })));
  const findings: Finding[] = [];
  try {
    for (const size of sizes) {
      const target = {
        width: size.width,
        height: size.height ?? original.height,
      };
      const current = page.viewportSize();
      const same =
        current?.width === target.width && current.height === target.height;
      // A slide that this change of width started is Loupe's doing, so it is over before anything is measured.
      await resizeAndFinish(page, target, same ? 0 : resizeHandlerMilliseconds);
      findings.push(...(await measure(`${size.width}px viewport`)));
    }
  } finally {
    await resizeAndFinish(page, original);
  }
  return findings;
}

async function documentScrollFindings(
  page: Page,
  label: string,
): Promise<Finding[]> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  return metrics.scrollWidth > metrics.innerWidth
    ? [
        {
          message: `document scrollWidth ${metrics.scrollWidth} > innerWidth ${metrics.innerWidth} at ${label}`,
          element: "html",
        },
      ]
    : [];
}

const fixtureViewportReason =
  "This rule is measured at a phone-sized viewport, and a specimen stage cannot resize the viewport it sits in. Run it in page mode.";

const probeList: Probe[] = [
  {
    id: "UI-303",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await inspectEmptySpace(scope, "stretched");
      return outcome.measured ? verdict(outcome.findings) : { status: "not-applicable", reason: "No level row of similar cards in scope." };
    },
  },
  {
    id: "UI-301",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        let unknownMask = false;
        const panels = new Set<Element>();
        for (const control of document.querySelectorAll('[aria-expanded="true"][aria-controls]')) {
          for (const id of (control.getAttribute("aria-controls") ?? "").split(/\s+/)) {
            const panel = id && document.getElementById(id);
            if (panel) panels.add(panel);
          }
        }
        for (const pre of root.matches("pre") ? [root] : root.querySelectorAll("pre")) {
          if (!pre.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          let disclosure: Element | null = pre;
          while (disclosure && !disclosure.matches("details[open]") && !panels.has(disclosure)) disclosure = disclosure.parentElement;
          if (!disclosure) continue;
          const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
          let line: DOMRect | undefined;
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            line = [...range.getClientRects()].find((rect) => rect.width > 0 && rect.height > 0);
            if (line) break;
          }
          if (!line) continue;
          let measured = false;
          let offscreen = false;
          const pending: { message: string; element: string }[] = [];
          // Scope selects the output. The visible part still depends on the boxes around it.
          for (let ancestor: Element | null = pre; ancestor; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            if (!["auto", "scroll", "hidden", "clip"].includes(style.overflowY) && style.maskImage === "none") continue;
            const rect = ancestor.getBoundingClientRect();
            const drawn = ancestor instanceof HTMLElement && ancestor.offsetHeight ? rect.height / ancestor.offsetHeight : 1;
            const scale = Math.abs(drawn - 1) < 0.01 ? 1 : drawn;
            const top = rect.top + ancestor.clientTop * scale, bottom = top + ancestor.clientHeight * scale;
            // Content outside a scrollable history can be read by scrolling. An initial
            // line wholly outside a fixed clip, however, can never be reached that way.
            if (disclosure.contains(ancestor) && ancestor.scrollTop > 0) { offscreen = true; break; }
            if (line.bottom <= top || line.top >= bottom) {
              const fixedClip = style.overflowY === "hidden" || style.overflowY === "clip";
              if (!fixedClip || ancestor.scrollTop !== 0) { offscreen = true; break; }
            }
            const mask = style.maskImage;
            // Project both CSS directions onto the same vertical viewport. A stop
            // measured from the bottom is equivalent to its reverse from the top.
            const direction = /^linear-gradient\((to [\w ]+|[-+\d.]+(?:deg|rad|grad|turn))\s*,/i.exec(mask)?.[1];
            const angle = !direction || direction === "to bottom" ? 180 : direction === "to top" ? 0
              : parseFloat(direction) * (direction.endsWith("turn") ? 360 : direction.endsWith("grad") ? 0.9 : direction.endsWith("rad") ? 180 / Math.PI : 1);
            const degrees = ((angle % 360) + 360) % 360;
            const vertical = mask.startsWith("linear-gradient(") && (degrees === 0 || degrees === 180) &&
              !/\)\s*,\s*(?:[\w-]*gradient|url|image-set)\(/i.test(mask);
            // Chromium resolves lengths to pixels but keeps percentages relative to
            // the mask box. A transparent interval may return to opaque before the line.
            let fade = 0;
            const fullBox = (style.maskSize === "auto" || style.maskSize === "100% 100%") &&
              style.maskPosition === "0% 0%" && style.maskOrigin === "border-box" &&
              style.maskClip === "border-box" && style.maskMode !== "luminance";
            if (vertical && !fullBox) unknownMask = true;
            if (vertical && fullBox) {
              // The gradient fills the border box. Overflow clips at the client box.
              const height = rect.height / scale;
              const stops = mask.slice(mask.indexOf("(") + 1, -1).split(/,\s*(?![^(]*\))/);
              if (direction) stops.shift();
              // The first and last stop colors extend to the edges of the box.
              const covered = (from: number, to: number) => {
                const start = degrees === 0 ? rect.bottom - to : rect.top + from;
                const end = degrees === 0 ? rect.bottom - from : rect.top + to;
                if (Math.min(line.bottom, end) <= Math.max(line.top, start) + 1) return false;
                fade = bottom - start;
                return true;
              };
              let previous: { y: number; translucent: boolean } | undefined;
              for (const [index, stop] of stops.entries()) {
                const match = /^rgba?\([^)]+\)(?: (.+))?$/.exec(stop);
                const position = match?.[1] ?? (index === 0 ? "0%" : index === stops.length - 1 ? "100%" : "");
                const calc = /^calc\(([-\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(position);
                const offset = calc ? Number(calc[1]) * height / 100 + (calc[2] === "-" ? -1 : 1) * Number(calc[3])
                  : /^[-\d.]+%$/.test(position) ? parseFloat(position) * height / 100
                  : /^[-\d.]+px$/.test(position) ? parseFloat(position) : NaN;
                if (!match || !Number.isFinite(offset)) { unknownMask = true; break; }
                const y = Math.max(previous?.y ?? -Infinity, offset * scale);
                const translucent = stop.startsWith("rgba(");
                if ((previous?.translucent || translucent) && covered(previous?.y ?? 0, y)) break;
                previous = { y, translucent };
                if (index === stops.length - 1 && translucent) covered(y, height * scale);
              }
            }
            measured = true;
            if (line.top < top - 1 || line.bottom > bottom + 1 || (fade > 0 && line.bottom > bottom - fade + 1)) {
              pending.push({ element: "pre", message: `first output line spans ${line.top.toFixed(1)}–${line.bottom.toFixed(1)}px; visible region ${top.toFixed(1)}–${bottom.toFixed(1)}px and bottom fade begins at ${(bottom - fade).toFixed(1)}px` });
            }
          }
          if (!offscreen && measured) { seen++; findings.push(...pending); }
        }
        return { findings, seen, unknownMask };
      });
      if (out.findings.length) return verdict(out.findings);
      if (out.unknownMask) return { status: "not-verified", reason: "Could not resolve the output mask geometry or stops." };
      return out.seen ? { status: "pass" } : { status: "not-applicable", reason: "No visible first output line in a clipped or scrollable region." };
    },
  },
  {
    id: "UI-001",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports(
        page,
        mode,
        [{ width: 320 }, { width: 375 }],
        async (label) => {
          const outcome = await scope.evaluate((root) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
            const ink = (color: string) => {
              if (!canvas) return true;
              canvas.clearRect(0, 0, 1, 1);
              canvas.fillStyle = color;
              canvas.fillRect(0, 0, 1, 1);
              return canvas.getImageData(0, 0, 1, 1).data[3]! > 0;
            };
            const shadowReach = (value: string, left = false) => {
              if (value === "none") return 0;
              let reach = 0;
              for (const shadow of value.split(/,(?![^()]*\))/)) {
                const color = shadow.match(/(?:rgba?|hsla?|color|oklch|lab|lch)\([^)]*\)|transparent/)?.[0];
                if (color && !ink(color)) continue;
                if (/\binset\b/.test(shadow)) continue;
                const lengths = (shadow.match(/-?[\d.]+px/g) ?? []).map(parseFloat);
                if (lengths.length < 2) return Infinity;
                // A centred, diffuse drop shadow adds ink overflow, not layout
                // overflow. Offsets and solid spreads can still draw a hard edge.
                if (lengths[0] === 0 && (lengths[2] ?? 0) > 0 && (lengths[3] ?? 0) <= 0) continue;
                reach = Math.max(reach, (left ? -lengths[0]! : lengths[0]!) + Math.max(0, lengths[2] ?? 0) * 2 + Math.max(0, lengths[3] ?? 0));
              }
              return reach;
            };
            const visibleShadow = (value: string) => value !== "none" && value.split(/,(?![^()]*\))/).some((shadow) => {
              const color = shadow.match(/(?:rgba?|hsla?|color|oklch|lab|lch)\([^)]*\)|transparent/)?.[0];
              return !color || ink(color);
            });
            const paintedScale = (element: Element, box: DOMRect) =>
              element instanceof HTMLElement && element.offsetWidth ? box.width / element.offsetWidth : 1;
            const clientRight = (element: Element, box = element.getBoundingClientRect()) =>
              box.left + (element.clientLeft + element.clientWidth) * paintedScale(element, box);
            /** The right edge of the content that flows inside `element`, ignoring out-of-flow children such as badges and menus. */
            const contentRight = (element: HTMLElement) => {
              let max = -Infinity;
              const parentRight = clientRight(element);
              let scrollportRight = window.innerWidth;
              let clipTrimsPadding = false;
              for (let ancestor: Element | null = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
                const style = getComputedStyle(ancestor);
                if (style.display === "inline" || style.display === "contents") continue;
                if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) {
                  const box = ancestor.getBoundingClientRect();
                  const right = clientRight(ancestor, box);
                  if (right < scrollportRight) {
                    scrollportRight = right;
                    clipTrimsPadding = style.overflowX === "clip" || style.overflowX === "hidden";
                  }
                }
              }
              const visit = (node: Node, clipRight = Infinity, bleed = 0) => {
                if (node.nodeType === Node.TEXT_NODE) {
                  if (!node.textContent?.trim()) return;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  for (const line of range.getClientRects())
                    if (line.width > 0) max = Math.max(max, Math.min(line.right, clipRight));
                  return;
                }
                if (!(
                  node instanceof HTMLElement || node instanceof SVGElement
                ))
                  return;
                const style = getComputedStyle(node);
                if (
                  style.display === "none" ||
                  style.position === "absolute" ||
                  style.position === "fixed"
                )
                  return;
                const rect = node.getBoundingClientRect();
                const paddingLeft = parseFloat(style.paddingLeft), paddingRight = parseFloat(style.paddingRight);
                const marginLeft = parseFloat(style.marginLeft), marginRight = parseFloat(style.marginRight);
                const transparent = style.backgroundColor === "rgba(0, 0, 0, 0)" && style.backgroundImage === "none" && style.borderLeftStyle === "none" && style.borderRightStyle === "none" && style.boxShadow === "none";
                const clips = style.display !== "inline" && style.display !== "contents" && style.overflowX !== "visible";
                // A transparent scroller can reserve padding for focus rings and
                // hand that room back with a negative margin. Only discount it
                // when no visible content or decoration reaches that strip.
                const scale = paintedScale(node, rect);
                const margin = marginRight;
                if (node instanceof HTMLElement && margin < 0 && !ink(style.backgroundColor) &&
                    style.backgroundImage === "none" && !visibleShadow(style.boxShadow) &&
                    (style.outlineStyle === "none" || parseFloat(style.outlineWidth) === 0 || !ink(style.outlineColor)) &&
                    (["Top", "Right", "Bottom", "Left"] as const).every((side) => {
                      const values = style as unknown as Record<string, string>;
                      return parseFloat(values[`border${side}Width`]!) === 0 || !ink(values[`border${side}Color`]!);
                    })) {
                  const edge = rect.right + margin * scale;
                  let painted = false;
                  let farRight = -Infinity, farLeft = Infinity;
                  const clippedRight = (part: Element, right: number, bounds: DOMRect = part.getBoundingClientRect()) => {
                    let left = bounds.left, top = bounds.top, bottom = bounds.bottom;
                    for (let ancestor: Element | null = part; ancestor && node.contains(ancestor); ancestor = ancestor.parentElement) {
                      const clip = getComputedStyle(ancestor);
                      const box = ancestor.getBoundingClientRect();
                      if (/inset\(\s*(50|100)%/.test(clip.clipPath)) return -Infinity;
                      if (clip.position === "absolute" && clip.clip.startsWith("rect(")) {
                        const [clipTop = NaN, clipRight = NaN, clipBottom = NaN, clipLeft = NaN] = clip.clip.slice(5, -1).split(/[\s,]+/).map(parseFloat);
                        if (clipRight - clipLeft <= 2 || clipBottom - clipTop <= 2) return -Infinity;
                      }
                      if (clip.overflowX !== "visible") {
                        left = Math.max(left, box.left);
                        right = Math.min(right, box.right);
                        if (right <= left) return -Infinity;
                      }
                      if (clip.overflowY !== "visible") {
                        top = Math.max(top, box.top);
                        bottom = Math.min(bottom, box.bottom);
                        if (bottom <= top) return -Infinity;
                      }
                    }
                    return right;
                  };
                  const decoration = (appearance: CSSStyleDeclaration) =>
                    ink(appearance.backgroundColor) || appearance.backgroundImage !== "none" || visibleShadow(appearance.boxShadow) ||
                    (appearance.outlineStyle !== "none" && parseFloat(appearance.outlineWidth) > 0 && ink(appearance.outlineColor)) ||
                    (["Top", "Right", "Bottom", "Left"] as const).some((side) => {
                      const values = appearance as unknown as Record<string, string>;
                      return parseFloat(values[`border${side}Width`]!) > 0 &&
                        !["none", "hidden"].includes(values[`border${side}Style`]!) && ink(values[`border${side}Color`]!);
                    });
                  const elements = [node, ...node.querySelectorAll("*")];
                  for (const part of elements) {
                    if (!part.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                    const appearance = getComputedStyle(part);
                    const box = part.getBoundingClientRect();
                    const graphic = part.matches("svg,img,canvas,video");
                    const outline = appearance.outlineStyle !== "none" && ink(appearance.outlineColor) ? Math.max(0, parseFloat(appearance.outlineWidth) + parseFloat(appearance.outlineOffset)) : 0;
                    const reach = box.right + Math.max(shadowReach(appearance.boxShadow), outline);
                    if (part !== node && (graphic || decoration(appearance))) {
                      const visibleRight = clippedRight(part.parentElement ?? part, reach, box);
                      if (visibleRight !== -Infinity) {
                        farRight = Math.max(farRight, visibleRight);
                        farLeft = Math.min(farLeft, box.left - Math.max(shadowReach(appearance.boxShadow, true), outline));
                      }
                      if (visibleRight > edge) painted = true;
                    }
                    for (const pseudo of ["::before", "::after"]) {
                      const appearance = getComputedStyle(part, pseudo);
                      const content = appearance.content;
                      if (content === "none" || content === "normal" || appearance.display === "none" || appearance.visibility !== "visible" || Number(appearance.opacity) === 0) continue;
                      const textPaint = content !== '""' && (content.startsWith("url(") || ink(appearance.color));
                      if (!textPaint && !decoration(appearance)) continue;
                      let reach = box.right, start = box.left;
                      if (appearance.position === "absolute" || appearance.position === "fixed") {
                        let containing: Element | null = part;
                        if (appearance.position === "fixed") containing = document.documentElement;
                        else while (containing && getComputedStyle(containing).position === "static" && getComputedStyle(containing).transform === "none") containing = containing.parentElement;
                        const inset = parseFloat(appearance.right);
                        reach = containing && Number.isFinite(inset) ? containing.getBoundingClientRect().right - inset : Infinity;
                        const left = parseFloat(appearance.left);
                        const width = parseFloat(appearance.width);
                        start = containing && Number.isFinite(left) ? containing.getBoundingClientRect().left + left :
                          Number.isFinite(reach) && Number.isFinite(width) ? reach - width : -Infinity;
                      } else if (parseFloat(appearance.width) > box.width) reach = box.left + parseFloat(appearance.width);
                      const outline = appearance.outlineStyle !== "none" && ink(appearance.outlineColor) ? Math.max(0, parseFloat(appearance.outlineWidth) + parseFloat(appearance.outlineOffset)) : 0;
                      reach += Math.max(shadowReach(appearance.boxShadow), shadowReach(appearance.textShadow), outline);
                      start -= Math.max(shadowReach(appearance.boxShadow, true), shadowReach(appearance.textShadow, true), outline);
                      const visibleRight = clippedRight(part, reach);
                      if (visibleRight !== -Infinity) {
                        farRight = Math.max(farRight, visibleRight);
                        farLeft = Math.min(farLeft, start);
                      }
                      if (visibleRight > edge) painted = true;
                    }
                  }
                  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
                    if (!text.textContent?.trim() || !text.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                    const textStyle = getComputedStyle(text.parentElement);
                    if (!ink(textStyle.color) && !visibleShadow(textStyle.textShadow)) continue;
                    const range = document.createRange();
                    range.selectNodeContents(text);
                    for (const line of range.getClientRects()) {
                      if (line.width <= 0) continue;
                      const visibleRight = clippedRight(text.parentElement!, line.right + shadowReach(textStyle.textShadow), line);
                      if (visibleRight !== -Infinity) {
                        farRight = Math.max(farRight, visibleRight);
                        farLeft = Math.min(farLeft, line.left - shadowReach(textStyle.textShadow, true));
                      }
                      if (visibleRight > edge) painted = true;
                    }
                  }
                  // A symmetric panel may borrow the surrounding card's padding while
                  // putting the code text back on the original text column.
                  let opticalPanel = false;
                  const leftMargin = parseFloat(style.marginLeft);
                  if (painted && leftMargin < 0 && Math.abs(leftMargin - margin) <= 0.5 &&
                      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1) {
                    for (const pre of node.querySelectorAll("pre")) {
                      const preStyle = getComputedStyle(pre);
                      if (parseFloat(preStyle.paddingLeft) < -leftMargin || parseFloat(preStyle.paddingRight) < -margin) continue;
                      let card = node.parentElement;
                      while (card) {
                        const cardStyle = getComputedStyle(card);
                        const cardBox = card.getBoundingClientRect();
                        if (parseFloat(cardStyle.paddingLeft) >= -leftMargin && parseFloat(cardStyle.paddingRight) >= -margin &&
                            rect.left >= cardBox.left + parseFloat(cardStyle.borderLeftWidth) * paintedScale(card, cardBox) - 1 &&
                            rect.right <= cardBox.right - parseFloat(cardStyle.borderRightWidth) * paintedScale(card, cardBox) + 1 &&
                            card.scrollWidth <= card.clientWidth + 1) break;
                        card = card.parentElement;
                      }
                      if (!card) continue;
                      const cardStyle = getComputedStyle(card);
                      const cardBox = card.getBoundingClientRect();
                      if (farLeft < cardBox.left + parseFloat(cardStyle.borderLeftWidth) * paintedScale(card, cardBox) - 1 ||
                          farRight > cardBox.right - parseFloat(cardStyle.borderRightWidth) * paintedScale(card, cardBox) + 1) continue;
                      let aligned = false;
                      const text = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
                      let outside = false;
                      for (let current = text.nextNode(); current; current = text.nextNode()) {
                        if (!current.textContent?.trim() || !current.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                        const range = document.createRange();
                        range.selectNodeContents(current);
                        for (const line of range.getClientRects()) {
                          if (line.width <= 0) continue;
                          aligned = true;
                          if (line.left < rect.left - leftMargin * scale - 1 || line.right > edge + 1) outside = true;
                        }
                      }
                      if (aligned && !outside) { opticalPanel = true; break; }
                    }
                  }
                  // Insets can differ when each negative margin returns its
                  // own padding. The paint and scrollport checks still apply.
                  const compensated = Math.abs(paddingLeft + marginLeft) < 0.01 &&
                    Math.abs(paddingRight + marginRight) < 0.01;
                  const balanced = compensated || marginLeft >= 0 || Math.abs(marginLeft - margin) < 0.01;
                  // A clipping ancestor can trim the empty, compensated strip. Keep
                  // measuring the full box for paint and for actual scrollable overflow.
                  const right = clipTrimsPadding && compensated && !painted && node.scrollWidth <= node.clientWidth + 1
                    ? edge
                    : rect.right;
                  const fits = right <= Math.min(clipRight, scrollportRight) + 1 &&
                    (!clips || node.scrollWidth <= node.clientWidth + 1);
                  if (fits && balanced && (!painted || opticalPanel)) {
                    max = Math.max(max, Math.min(edge, clipRight));
                    return;
                  }
                }
                const branch = node.childNodes.length > 0 && !node.matches('img,svg,video,canvas,picture,input,select,textarea');
                // Balanced list gutters can overlap the padding of a scrollport. Still
                // inspect the rows, and count any content lost at the list's own edge.
                const edgeBleed = branch && transparent && marginLeft < 0 &&
                  Math.abs(marginLeft - marginRight) < 0.01 &&
                  rect.right <= Math.min(scrollportRight, parentRight - marginRight * scale) + 1 &&
                  rect.left >= element.getBoundingClientRect().left + marginLeft * scale - 1 &&
                  (!clips || node.scrollWidth <= node.clientWidth + 1);
                if (edgeBleed) {
                  const limit = clips ? Math.min(clipRight, clientRight(node, rect)) : clipRight;
                  for (const child of node.childNodes) visit(child, limit, -marginRight * scale);
                  return;
                }
                const insetBleed = bleed > 0 && transparent && branch && !clips && rect.right <= Math.min(scrollportRight, parentRight + bleed) + 1 &&
                  (!node.matches('a,button,[role="button"]') || (paddingLeft * scale >= bleed && paddingRight * scale >= bleed));
                if (insetBleed) {
                  for (const child of node.childNodes) visit(child, clipRight, bleed);
                  return;
                }
                if (rect.width > 0) max = Math.max(max, Math.min(rect.right, clipRight));
                // A child that clips or scrolls its own overflow contains it.
                if (clips) return;
                for (const child of node.childNodes) visit(child, clipRight, bleed);
              };
              for (const child of element.childNodes) visit(child);
              return max;
            };
            // Visually hidden text (a box of 2px or less that clips, or one clipped away by clip or clip-path) lays out
            // at full width past its box on purpose, such as a table's header row kept for screen readers.
            const visuallyHidden = (start: Element | null) => {
              for (
                let element = start;
                element && element !== document.body;
                element = element.parentElement
              ) {
                const style = getComputedStyle(element);
                if (style.display === "contents") continue;
                const rect = element.getBoundingClientRect();
                const clips =
                  style.overflowX !== "visible" ||
                  style.overflowY !== "visible";
                if (clips && (rect.width <= 2 || rect.height <= 2)) return true;
                const positioned =
                  style.position === "absolute" || style.position === "fixed";
                if (positioned && style.clip.startsWith("rect(")) {
                  // An auto edge leaves the box whole; only a rectangle of 2px or less hides it.
                  const [top = NaN, right = NaN, bottom = NaN, left = NaN] =
                    style.clip
                      .slice(5, -1)
                      .split(/[\s,]+/)
                      .map((edge) =>
                        edge === "auto" ? NaN : parseFloat(edge),
                      );
                  if (right - left <= 2 || bottom - top <= 2) return true;
                }
                if (/inset\(\s*(50|100)%/.test(style.clipPath)) return true;
              }
              return false;
            };
            const findings: { message: string; element: string }[] = [];
            let containers = 0;
            for (const element of root.querySelectorAll<HTMLElement>("*")) {
              // SVG text uses its painted bounds, not HTML client-box metrics.
              if (element instanceof SVGElement) {
                if (element.tagName.toLowerCase() !== "text") continue;
                const svg = element.ownerSVGElement;
                if (!svg || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
                    visuallyHidden(element)) continue;
                const ink = element.getBoundingClientRect();
                if (!ink.width || !ink.height) continue;
                const frame = svg.getBoundingClientRect();
                containers++;
                if (ink.left < frame.left - 1 || ink.right > frame.right + 1)
                  findings.push({ element: name(element), message: `SVG text extends beyond its SVG frame` });
                continue;
              }
              const style = getComputedStyle(element);
              if (
                style.display === "inline" ||
                style.display === "contents" ||
                style.display === "none" ||
                style.overflowX !== "visible"
              )
                continue;
              if (!element.textContent?.trim()) continue;
              const rect = element.getBoundingClientRect();
              // Visually hidden helper text is clipped to a pixel on purpose.
              if (rect.width <= 2 || rect.height <= 2) continue;
              containers++;
              if (element.scrollWidth <= element.clientWidth + 1) continue;
              const limit = clientRight(element, rect);
              const right = contentRight(element);
              if (right > limit + 1 && !visuallyHidden(element)) {
                findings.push({
                  message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1: content reaches x=${Math.round(right)}, past the box edge at x=${Math.round(limit)}`,
                  element: name(element),
                });
              }
            }
            return { containers, findings };
          });
          if (outcome.containers > 0) applicable = true;
          return [
            ...outcome.findings.map((finding) => ({
              ...finding,
              message: `${finding.message} at ${label}`,
            })),
            ...(mode === "page"
              ? await documentScrollFindings(page, label)
              : []),
          ];
        },
      );
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No text-bearing boxes in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-002",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      await using geometry = await scope.evaluateHandle(choiceGeometry);
      const outcome = await scope.evaluate(async (root, foldedPrefix) => {
        const selector =
          "button,[role=button],input[type=button],input[type=submit],input[type=reset]";
        const findings: { message: string; element: string }[] = [];
        const documentElement = document.documentElement;
        const previous = documentElement.style.fontSize;
        const stress = "Save all your changes and exit"; // 30 characters
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        // Visually hidden words (a box of 2px or less that clips, or one clipped away by clip or clip-path) lay out at
        // full width past their box on purpose, such as a changed row's hidden "shipped value"; they are not the label.
        const visuallyHidden = (start: Element | null) => {
          for (
            let element = start;
            element && element !== document.body;
            element = element.parentElement
          ) {
            const style = getComputedStyle(element);
            if (style.display === "contents") continue;
            const rect = element.getBoundingClientRect();
            const clips =
              style.overflowX !== "visible" || style.overflowY !== "visible";
            if (clips && (rect.width <= 2 || rect.height <= 2)) return true;
            const positioned =
              style.position === "absolute" || style.position === "fixed";
            if (positioned && style.clip.startsWith("rect(")) {
              // An auto edge leaves the box whole; only a rectangle of 2px or less hides it.
              const [top = NaN, right = NaN, bottom = NaN, left = NaN] =
                style.clip
                  .slice(5, -1)
                  .split(/[\s,]+/)
                  .map((edge) => (edge === "auto" ? NaN : parseFloat(edge)));
              if (right - left <= 2 || bottom - top <= 2) return true;
            }
            if (/inset\(\s*(50|100)%/.test(style.clipPath)) return true;
          }
          return false;
        };
        const buttons = [
          ...root.querySelectorAll<HTMLElement>(selector),
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && !visuallyHidden(button);
        });
        if (buttons.length === 0) return { applicable: false, findings: [] };
        // The boxes a Range over the button's contents would give, less anything visually hidden.
        const labelRect = (button: HTMLElement) => {
          const rects: DOMRect[] = [];
          for (const child of button.children)
            if (!visuallyHidden(child)) rects.push(...child.getClientRects());
          const walker = document.createTreeWalker(
            button,
            NodeFilter.SHOW_TEXT,
          );
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim() || visuallyHidden(node.parentElement) ||
                (node.parentElement && foldedPrefix(node.parentElement)))
              continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
              let left = rect.left, right = rect.right;
              for (let ancestor = node.parentElement; ancestor && ancestor !== button; ancestor = ancestor.parentElement) {
                const style = getComputedStyle(ancestor);
                if (style.textOverflow !== "ellipsis" || !["hidden", "clip"].includes(style.overflowX)) continue;
                const clip = ancestor.getBoundingClientRect();
                left = Math.max(left, clip.left);
                right = Math.min(right, clip.right);
              }
              if (right > left) rects.push(new DOMRect(left, rect.top, right - left, rect.height));
            }
          }
          const drawn = rects.filter((rect) => rect.width > 0);
          if (drawn.length === 0) return null;
          return {
            left: Math.min(...drawn.map((rect) => rect.left)),
            top: Math.min(...drawn.map((rect) => rect.top)),
            right: Math.max(...drawn.map((rect) => rect.right)),
            bottom: Math.max(...drawn.map((rect) => rect.bottom)),
          };
        };
        let measurement = 0;
        const contentWidth = (button: HTMLElement) => {
          const pseudos = ["::before", "::after"];
          if (pseudos.every((pseudo) => ["none", "normal"].includes(getComputedStyle(button, pseudo).content))) return button.scrollWidth;
          const invisible = (pseudo: string) => {
            const style = getComputedStyle(button, pseudo);
            if (style.content === "none" || style.content === "normal" || Number(style.opacity) === 0) return true;
            return style.content === '""' && style.backgroundColor === "rgba(0, 0, 0, 0)" &&
              style.backgroundImage === "none" && style.boxShadow === "none" &&
              (style.outlineStyle === "none" || parseFloat(style.outlineWidth) === 0) &&
              [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].every((width) => parseFloat(width) === 0);
          };
          if (!pseudos.every(invisible)) return button.scrollWidth;
          const attribute = "data-loupe-overflow-measure";
          let value: string;
          do { value = `measure-${measurement++}`; }
          while (document.querySelector(`[${attribute}="${value}"]`));
          const previous = button.getAttribute(attribute);
          const sheet = document.createElement("style");
          sheet.textContent = `[${attribute}="${value}"]::before,[${attribute}="${value}"]::after{content:none!important}`;
          button.setAttribute(attribute, value);
          document.head.append(sheet);
          try { return button.scrollWidth; }
          finally {
            sheet.remove();
            if (previous === null) button.removeAttribute(attribute);
            else button.setAttribute(attribute, previous);
          }
        };
        const check = (button: HTMLElement, condition: string) => {
          const box = button.getBoundingClientRect();
          const width = contentWidth(button);
          if (width > button.clientWidth + 1) {
            findings.push({
              message: `scrollWidth ${width} > clientWidth ${button.clientWidth} + 1 ${condition}`,
              element: name(button),
            });
            return;
          }
          if (button instanceof HTMLInputElement) return;
          const label = labelRect(button);
          if (
            label &&
            (label.left < box.left - 1 ||
              label.right > box.right + 1 ||
              label.top < box.top - 1 ||
              label.bottom > box.bottom + 1)
          ) {
            findings.push({
              message: `label rect ${Math.round(label.left)},${Math.round(label.top)}..${Math.round(label.right)},${Math.round(label.bottom)} lies outside button rect ${Math.round(box.left)},${Math.round(box.top)}..${Math.round(box.right)},${Math.round(box.bottom)} ${condition}`,
              element: name(button),
            });
          }
        };
        // Measure the actual navigation label at each size, before the stress
        // copy replaces it. A compact label can hide words when space runs out.
        const checkNavigationLabel = (button: HTMLElement, condition: string) => {
          if (
            !button.closest("nav,header,[role=navigation],[role=toolbar]") ||
            !button.querySelector("svg,img") ||
            button.querySelector("br")
          )
            return;
          // innerText preserves a word split by inline styling and separates
          // independently laid-out flex items even without a literal space.
          const words = button.innerText.trim().split(/\s+/);
          if (words.length < 2 || words.length > 3) return;
          const walker = document.createTreeWalker(
            button,
            NodeFilter.SHOW_TEXT,
          );
          const lines: DOMRect[] = [];
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (
              !node.textContent?.trim() ||
              visuallyHidden(node.parentElement) ||
              node.parentElement?.closest("svg")
            )
              continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const boxes = [...range.getClientRects()].filter(
              (rect) => rect.width > 0,
            );
            if (!boxes.length) continue;
            lines.push(...boxes);
          }
          if (lines.some((line) => line.top >= lines[0]!.bottom - 1)) {
            findings.push({
              element: name(button),
              message: `Short navigation label “${words.join(" ")}” wraps beside its icon ${condition}. Give the action its intrinsic width or a shorter visible label.`,
            });
            return true;
          }
        };
        // An ellipsis can be deliberate. Report a capped prefix only when
        // relaxing its cap fits both parts in the unchanged choice control.
        for (const button of buttons) {
          if (!button.matches('[aria-haspopup="listbox"],[role="combobox"]')) continue;
          for (const prefix of button.querySelectorAll<HTMLElement>(":scope *:first-child")) {
            if (prefix.childElementCount || !prefix.textContent?.trim() || prefix.scrollWidth <= prefix.clientWidth + 1) continue;
            const value = prefix.nextElementSibling;
            const row = prefix.parentElement!;
            if (!(value instanceof HTMLElement) || value.nextElementSibling || value.childElementCount ||
                !value.textContent?.trim() || visuallyHidden(prefix) || visuallyHidden(value)) continue;
            const style = getComputedStyle(prefix);
            if (style.textOverflow !== "ellipsis" || !["hidden", "clip"].includes(style.overflowX) ||
                !getComputedStyle(row).display.includes("flex") || style.maxInlineSize === "none") continue;
            const box = button.getBoundingClientRect();
            const line = row.getBoundingClientRect();
            const fitsLine = (element: HTMLElement) => {
              const part = element.getBoundingClientRect();
              return part.width > 0 && part.height > 0 && part.top >= line.top - 1 && part.bottom <= line.bottom + 1 &&
                part.left >= line.left - 1 && part.right <= line.right + 1;
            };
            if (!fitsLine(prefix) || !fitsLine(value)) continue;
            const original = prefix.getAttribute("style");
            try {
              prefix.setAttribute("style", (original ?? "") + ";max-inline-size:none!important");
              const after = button.getBoundingClientRect();
              if (after.width <= box.width + 1 && after.height <= box.height + 1 &&
                  fitsLine(prefix) && fitsLine(value) && prefix.scrollWidth <= prefix.clientWidth + 1 &&
                  value.scrollWidth <= value.clientWidth + 1 && row.scrollWidth <= row.clientWidth + 1) {
                findings.push({ element: name(button), message: "The label is truncated even though it and the selected value fit together." });
              }
            } finally {
              if (original === null) prefix.removeAttribute("style");
              else prefix.setAttribute("style", original);
            }
          }
        }
        const wrapped = new Set(
          buttons.filter((button) =>
            checkNavigationLabel(button, "at the original text size"),
          ),
        );
        // A list that restacks from a resize observer does so a frame after the text grows, so
        // wait for it here and again after the size goes back, before the next probe reads the page.
        const settle = async () => {
          for (let frame = 0; frame < 3; frame++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        };
        // WCAG 1.4.4 Resize Text: text at 200%.
        documentElement.style.fontSize = "200%";
        try {
          await settle();
          for (const button of buttons) {
            if (!wrapped.has(button))
              checkNavigationLabel(button, "at 200% text size");
            check(button, "at 200% text size");
            // Then give the button a 30-character label, as a translation or a longer product name would.
            if (button instanceof HTMLInputElement) {
              if (!button.value) continue;
              const original = button.value;
              try {
                button.value = stress;
                check(button, "with a 30-character label at 200% text size");
              } finally {
                button.value = original;
              }
              continue;
            }
            const walker = document.createTreeWalker(
              button,
              NodeFilter.SHOW_TEXT,
            );
            let target: Text | null = null;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (
                node.textContent?.trim() &&
                !target &&
                !visuallyHidden(node.parentElement)
              )
                target = node as Text;
            }
            if (!target) continue;
            const original = target.data;
            try {
              target.data = stress;
              check(button, "with a 30-character label at 200% text size");
            } finally {
              target.data = original;
            }
          }
        } finally {
          documentElement.style.fontSize = previous;
          await settle();
        }
        // The same defect can be reported for the real and the stress label; keep one finding per button.
        const seen = new Set<string>();
        return {
          applicable: true,
          findings: findings.filter((finding) => {
            const key = `${finding.element}|${finding.message.split(" ").slice(0, 2).join(" ")}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
        };
      }, geometry);
      if (!outcome.applicable)
        return { status: "not-applicable", reason: "No buttons in scope." };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-003",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const inlineLevel = (element: Element) =>
          [...element.children].every((child) => {
            const display = getComputedStyle(child).display;
            return (
              display === "none" ||
              display === "contents" ||
              display.startsWith("inline") ||
              child instanceof SVGElement
            );
          });
        // A text label cut off at its box: it clips its overflow and keeps the text on one line.
        const truncated = [...root.querySelectorAll<HTMLElement>("*")].filter(
          (element) => {
            const style = getComputedStyle(element);
            if (style.overflowX !== "hidden" && style.overflowX !== "clip")
              return false;
            if (style.display === "inline" || !element.textContent?.trim())
              return false;
            const rect = element.getBoundingClientRect();
            if (rect.width <= 2 || rect.height <= 2) return false;
            if (element.scrollWidth <= element.clientWidth + 1) return false;
            const oneLine =
              style.whiteSpace === "nowrap" ||
              style.whiteSpace === "pre" ||
              style.textOverflow === "ellipsis";
            return oneLine && inlineLevel(element);
          },
        );
        // A closed select paints its value in browser chrome. Its scrollWidth
        // does not reveal clipping. Measure just the chosen label at its
        // intrinsic width with the same font, insets and native indicator.
        const findings: { message: string; element: string }[] = [];
        let measured = 0;
        for (const field of root.querySelectorAll<HTMLSelectElement>("select:not([multiple])")) {
          const chosen = field.selectedOptions[0]?.label;
          if (!chosen || field.size > 1 || field.offsetWidth <= 2 ||
              !field.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          const style = getComputedStyle(field);
          const sample = document.createElement("select");
          sample.style.cssText = "all:initial;position:fixed;visibility:hidden;width:max-content";
          for (const property of ["appearance", "font-family", "font-size", "font-weight", "font-style",
            "font-stretch", "letter-spacing", "word-spacing", "text-transform", "direction",
            "padding-left", "padding-right", "border-left", "border-right"]) {
            sample.style.setProperty(property, style.getPropertyValue(property));
          }
          sample.add(new Option(chosen));
          document.body.append(sample);
          const needed = sample.offsetWidth;
          sample.remove();
          measured++;
          if (needed > field.offsetWidth + 1) findings.push({
            element: name(field),
            message: `the selected option needs ${needed}px including its insets, but the closed select is ${field.offsetWidth}px wide`,
          });
        }
        if (!measured && truncated.length === 0) return { applicable: false, findings: [] };

        // One piece of a horizontal flex row belongs to a larger label; the row is the unit that must keep its tail.
        const labels: HTMLElement[] = [];
        for (const element of truncated) {
          const parent = element.parentElement;
          let label: HTMLElement = element;
          if (parent && parent !== root) {
            const parentStyle = getComputedStyle(parent);
            if (
              (parentStyle.display === "flex" ||
                parentStyle.display === "inline-flex") &&
              parentStyle.flexDirection.startsWith("row")
            ) {
              label = parent;
            }
          }
          if (!labels.includes(label)) labels.push(label);
        }
        const commonPrefix = (a: string, b: string) => {
          let index = 0;
          while (index < a.length && index < b.length && a[index] === b[index])
            index++;
          return index;
        };
        for (const label of labels) {
          const text = (label.textContent ?? "").trimEnd();
          // The part that tells siblings apart starts where the longest shared prefix ends.
          let shared = 0;
          for (const other of labels) {
            if (other === label || other.parentElement !== label.parentElement)
              continue;
            const otherText = (other.textContent ?? "").trimEnd();
            if (otherText === text) continue;
            shared = Math.max(shared, commonPrefix(text, otherText));
          }
          if (shared >= 6 && shared < text.length) {
            const walker = document.createTreeWalker(
              label,
              NodeFilter.SHOW_TEXT,
            );
            let offset = 0;
            let first: { node: Text; at: number } | null = null;
            let last: { node: Text; at: number } | null = null;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const data = (node as Text).data;
              const end = offset + data.length;
              if (!first && shared < end)
                first = {
                  node: node as Text,
                  at: Math.max(0, shared - offset),
                };
              if (offset < text.length)
                last = {
                  node: node as Text,
                  at: Math.min(data.length, text.length - offset),
                };
              offset = end;
            }
            if (first && last) {
              const range = document.createRange();
              range.setStart(first.node, first.at);
              range.setEnd(last.node, last.at);
              const suffix = range.getBoundingClientRect();
              const box = label.getBoundingClientRect();
              if (suffix.right > box.right + 1 || suffix.left < box.left - 1) {
                findings.push({
                  message: `the part that differs from its siblings, "${text.slice(shared).trim()}", ends at x=${Math.round(suffix.right)} but the element's right edge is x=${Math.round(box.right)}: the tail is clipped`,
                  element: name(label),
                });
              }
            }
          }
          let exposed = false;
          for (
            let current: Element | null = label;
            current;
            current = current.parentElement
          ) {
            if (
              current.getAttribute("title") ||
              current.getAttribute("aria-label")
            ) {
              exposed = true;
              break;
            }
            if (current === root) break;
          }
          if (!exposed) {
            findings.push({
              message:
                "the text is truncated and no title or aria-label exposes the full text",
              element: name(label),
            });
          }
        }
        return { applicable: true, findings };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No single-line text clipped at its box in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-004",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      await using geometry = await scope.evaluateHandle(choiceGeometry);
      const outcome = await scope.evaluate((root, foldedPrefix) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const containers = [...root.querySelectorAll<HTMLElement>("*")].filter(
          (element) => {
            const style = getComputedStyle(element);
            const clips =
              style.overflowY === "hidden" || style.overflowY === "clip";
            if (!clips || !element.textContent?.trim()) return false;
            const rect = element.getBoundingClientRect();
            // Collapsed panels and visually hidden helper text are clipped on purpose.
            return rect.height > 2 && rect.width > 2;
          },
        );
        if (containers.length === 0) return { applicable: false, findings: [] };
        const findings: { message: string; element: string }[] = [];
        const documentElement = document.documentElement;
        const previous = documentElement.style.fontSize;
        /** The height of one line, measured with a probe element when the computed line-height is `normal`. */
        const lineHeightOf = (element: HTMLElement) => {
          const computed = parseFloat(getComputedStyle(element).lineHeight);
          if (Number.isFinite(computed)) return computed;
          const probe = document.createElement("span");
          probe.style.cssText =
            "display:inline-block;visibility:hidden;width:0;overflow:hidden";
          probe.textContent = "M";
          element.append(probe);
          const height = probe.getBoundingClientRect().height;
          probe.remove();
          return height;
        };
        documentElement.style.fontSize = "200%";
        try {
          for (const element of containers) {
            const style = getComputedStyle(element);
            const clampValue =
              style.getPropertyValue("-webkit-line-clamp") ||
              style.getPropertyValue("line-clamp") ||
              "none";
            const clamp = parseInt(clampValue, 10);
            const cut = element.scrollHeight > element.clientHeight + 1;
            if (Number.isFinite(clamp) && clamp > 0) {
              if (!cut) continue;
              const lineHeight = lineHeightOf(element);
              const content =
                element.clientHeight -
                parseFloat(style.paddingTop) -
                parseFloat(style.paddingBottom);
              const expected = clamp * lineHeight;
              if (Math.abs(content - expected) > 1) {
                // A clamp is a ceiling. Font metrics and generated decoration can
                // overhang one complete line even when no second line exists.
                if (Math.abs(content - lineHeight) <= 1) {
                  const range = document.createRange();
                  range.selectNodeContents(element);
                  const rects = [...range.getClientRects()].filter((rect) => rect.width && rect.height);
                  // A link around the words adds a second box on the same line.
                  if (rects.length && rects.every((rect) => Math.abs((rect.top + rect.bottom - rects[0]!.top - rects[0]!.bottom) / 2) < lineHeight / 2)) continue;
                }
                findings.push({
                  message: `clamped to ${clamp} lines but the visible height ${content.toFixed(1)}px is not ${clamp} x lineHeight ${lineHeight.toFixed(1)} = ${expected.toFixed(1)}px (limit 1px): a line is sliced`,
                  element: name(element),
                });
              }
            } else if (cut) {
              const box = element.getBoundingClientRect();
              // Ranges use viewport coordinates. Client metrics are unscaled
              // even when a transform on an ancestor scales the entire region.
              const scale = element.offsetHeight ? box.height / element.offsetHeight : 1;
              const top = box.top + element.clientTop * scale;
              const bottom = top + element.clientHeight * scale;
              const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
              // A Range still has line boxes for text that an inner accessibility
              // label clips completely. That text cannot be cut by this outer box.
              const hiddenLabel = (parent: Element) => {
                for (let part: Element | null = parent; part && part !== element; part = part.parentElement) {
                  const inner = getComputedStyle(part);
                  if (/inset\(\s*(50|100)%/.test(inner.clipPath)) return true;
                  if ((inner.position === "absolute" || inner.position === "fixed") && inner.clip.startsWith("rect(")) {
                    const [y = NaN, right = NaN, bottom = NaN, x = NaN] =
                      inner.clip.slice(5, -1).split(/[\s,]+/).map(parseFloat);
                    if (right <= x || bottom <= y) return true;
                  }
                }
                return false;
              };
              let clippedLine = false;
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.textContent?.trim() || !node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
                    hiddenLabel(node.parentElement) || foldedPrefix(node.parentElement)) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                // Lines outside a nested scrollport are reachable by scrolling
                // there. Only its painted portion can be lost at this outer clip.
                let scrollTop = -Infinity, scrollBottom = Infinity;
                for (let part: HTMLElement | null = node.parentElement; part && part !== element; part = part.parentElement) {
                  if (!/^(auto|scroll)$/.test(getComputedStyle(part).overflowY)) continue;
                  const rect = part.getBoundingClientRect();
                  const factor = part.offsetHeight ? rect.height / part.offsetHeight : 1;
                  const start = rect.top + part.clientTop * factor;
                  scrollTop = Math.max(scrollTop, start);
                  scrollBottom = Math.min(scrollBottom, start + part.clientHeight * factor);
                }
                if ([...range.getClientRects()].some((line) => {
                  const start = Math.max(scrollTop, line.top);
                  const end = Math.min(scrollBottom, line.bottom);
                  return line.width > 0 && end > start && (start < top - scale || end > bottom + scale);
                })) {
                  clippedLine = true;
                  break;
                }
              }
              if (!clippedLine) continue;
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 at 200% text size`,
                element: name(element),
              });
            }
          }
        } finally {
          documentElement.style.fontSize = previous;
        }
        return { applicable: true, findings };
      }, geometry);
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No height-clipped text containers in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-005",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The rule is a document-level measurement at 375px and 320px viewports; the specimen stage is a fixed-width mock inside a 1280px page, so a 100vw element cannot make the real document scroll sideways.",
    },
    async run({ page, mode }) {
      if (mode !== "page")
        return { status: "not-verified", reason: fixtureViewportReason };
      const findings = await acrossViewports(
        page,
        mode,
        [{ width: 375 }, { width: 320 }],
        (label) => documentScrollFindings(page, label),
      );
      return verdict(findings);
    },
  },
  {
    id: "UI-006",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const checkOverlays = () =>
        scope.evaluate((root) => {
          const name = (element: Element) =>
            `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const visible = (element: Element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return (
              rect.width > 8 &&
              rect.height > 8 &&
              style.visibility !== "hidden" &&
              style.display !== "none" &&
              style.opacity !== "0" &&
              !element.closest("[aria-hidden=true],[inert]")
            );
          };
          const candidates = new Set<HTMLElement>();
          for (const element of root.querySelectorAll<HTMLElement>(
            "[role=menu],[role=listbox],[popover]",
          )) {
            if (
              element.hasAttribute("popover") &&
              !element.matches(":popover-open")
            )
              continue;
            if (visible(element)) candidates.add(element);
          }
          // A floating list of short items is a menu even without a role. Landmarks, dialogs and tooltips are not.
          const notMenu =
            "header,nav,footer,aside,dialog,[role=dialog],[role=alertdialog],[role=tooltip],[role=banner],[role=navigation],[role=contentinfo],[role=toolbar],[role=tablist]";
          for (const element of root.querySelectorAll<HTMLElement>("*")) {
            const style = getComputedStyle(element);
            if (style.position !== "absolute" && style.position !== "fixed")
              continue;
            if (
              style.pointerEvents === "none" ||
              !visible(element) ||
              element.matches(notMenu) ||
              element.closest(notMenu)
            )
              continue;
            const items = [...element.children].filter((child) => {
              const text = child.textContent?.trim() ?? "";
              return text.length > 0 && text.length <= 80;
            });
            if (items.length >= 2) candidates.add(element);
          }
          const startX = window.scrollX;
          const startY = window.scrollY;
          const findings: { message: string; element: string }[] = [];
          for (const menu of candidates) {
            const first = menu.getBoundingClientRect();
            window.scrollBy(
              0,
              first.top + first.height / 2 - window.innerHeight / 2,
            );
            const rect = menu.getBoundingClientRect();
            if (
              rect.left < 0 ||
              rect.top < 0 ||
              rect.right > window.innerWidth ||
              rect.bottom > window.innerHeight
            ) {
              findings.push({
                message: `menu rect ${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)} is outside the viewport 0,0..${window.innerWidth},${window.innerHeight}`,
                element: name(menu),
              });
            }
            // Hit testing follows rounded corners, so the corners sit 1px in plus the curve's own clearance (30% of the radius).
            const radius = Math.max(
              0,
              parseFloat(getComputedStyle(menu).borderTopLeftRadius) || 0,
            );
            const inset = 1 + radius * 0.3;
            const points: [number, number][] = [
              [rect.left + inset, rect.top + inset],
              [rect.right - inset, rect.top + inset],
              [rect.left + inset, rect.bottom - inset],
              [rect.right - inset, rect.bottom - inset],
              [rect.left + rect.width / 2, rect.top + rect.height / 2],
            ];
            const covered = points.filter(([x, y]) => {
              const hit = document.elementFromPoint(x, y);
              return !hit || !menu.contains(hit);
            });
            if (covered.length > 0) {
              findings.push({
                message: `${covered.length} of 5 sampled points (four corners inset ${inset.toFixed(1)}px, and the center) do not resolve to the menu: it is clipped or covered`,
                element: name(menu),
              });
            }
          }
          window.scrollTo(startX, startY);
          return { count: candidates.size, findings };
        });

      const results = [await checkOverlays()];
      const triggers = scope.locator(
        "[aria-haspopup]:not([aria-haspopup=false]),[aria-expanded=false][aria-controls]",
      );
      const triggerCount = Math.min(await triggers.count(), 3);
      for (let index = 0; index < triggerCount; index++) {
        const trigger = triggers.nth(index);
        // Never click something that would navigate away or submit a form.
        const safe = await trigger
          .evaluate((element) => {
            if (element instanceof HTMLAnchorElement)
              return (element.getAttribute("href") ?? "#").startsWith("#");
            if (element instanceof HTMLButtonElement)
              return !(element.form && element.type === "submit");
            return true;
          })
          .catch(() => false);
        if (!safe) continue;
        try {
          await trigger.click({ timeout: 500 });
          await untilShown(
            page,
            '[role="menu"], [role="listbox"], [role="dialog"], [popover]',
          );
          results.push(await checkOverlays());
          await page.keyboard.press("Escape");
        } catch {
          // A trigger that cannot be clicked has no menu to measure.
        }
      }
      if (results.every((result) => result.count === 0)) {
        return {
          status: "not-applicable",
          reason: "No open menu or popup list was found in scope.",
        };
      }
      const seen = new Set<string>();
      const findings = results
        .flatMap((result) => result.findings)
        .filter((finding) => {
          const key = `${finding.element}|${finding.message}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      return verdict(findings);
    },
  },
  {
    id: "UI-007",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        // A count badge is a passive label. Pagination, steppers and tabs are interactive and size to their content differently.
        const interactive =
          "button,a,input,select,textarea,summary,label,[role=button],[role=tab],[role=option],[role=menuitem],[role=link],[tabindex]";
        const badges = [...root.querySelectorAll<HTMLElement>("*")]
          .filter((element) => {
            if (element.children.length > 0) return false;
            // A count nested inside a button (an unread count on a bell) is still a badge; the button itself is not.
            if (element.matches(interactive)) return false;
            const text = element.textContent?.trim() ?? "";
            if (!/^\+?\d[\d,.]*\+?$/.test(text) || text.length > 7)
              return false;
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            const rounded = parseFloat(style.borderTopLeftRadius) > 0;
            const filled =
              style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
              parseFloat(style.borderTopWidth) > 0;
            return rounded && filled && rect.height > 0 && rect.height <= 48;
          })
          .slice(0, 20);
        if (badges.length === 0) return { applicable: false, findings: [] };
        const findings: { message: string; element: string }[] = [];
        for (const badge of badges) {
          const original = badge.textContent ?? "";
          try {
            for (const value of [original, "1", "99", "100", "12345"]) {
              badge.textContent = value;
              const box = badge.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(badge);
              const text = range.getBoundingClientRect();
              const problems: string[] = [];
              if (text.left < box.left - 1 || text.right > box.right + 1) {
                problems.push(
                  `text rect ${Math.round(text.left)}..${Math.round(text.right)} lies outside badge rect ${Math.round(box.left)}..${Math.round(box.right)}`,
                );
              }
              if (badge.scrollWidth > badge.clientWidth + 1) {
                problems.push(
                  `scrollWidth ${badge.scrollWidth} > clientWidth ${badge.clientWidth} + 1`,
                );
              }
              if (box.width < box.height - 0.5) {
                problems.push(`width ${box.width} < height ${box.height}`);
              }
              if (problems.length > 0) {
                findings.push({
                  message: `with the value ${value}: ${problems.join("; ")}`,
                  element: name(badge),
                });
                break;
              }
            }
          } finally {
            badge.textContent = original;
          }
        }
        return { applicable: true, findings };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No count badges in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-008",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The rule is measured against the viewport edges of a 320x568 screen; the specimen stage sits in the middle of a 1280px page, so its tooltip can never leave the viewport, and the specimen tooltip has no role or aria-describedby link to its trigger.",
    },
    async run({ page, scope, mode }) {
      if (mode !== "page")
        return { status: "not-verified", reason: fixtureViewportReason };
      const size = { width: 320, height: 568 };
      const original =
        page.viewportSize() ??
        (await page.evaluate(() => ({
          width: window.innerWidth,
          height: window.innerHeight,
        })));
      const scroll = await page.evaluate(() => ({
        x: window.scrollX,
        y: window.scrollY,
      }));
      try {
        await page.setViewportSize(size);
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            ),
        );
        // Libraries that build the tooltip on hover (Tippy, Radix, Bootstrap) set aria-describedby only while it is
        // open, so a trigger is also anything that declares a tooltip in a data attribute.
        const triggers = scope.locator(
          "[aria-describedby], [data-tooltip], [data-tip], [data-tippy-content], [data-bs-toggle=tooltip], [data-state=closed]:not([aria-expanded])",
        );
        const count = await triggers.count();
        const findings: Finding[] = [];
        let tooltips = 0;
        let tried = 0;
        const measure = () =>
          page.evaluate(() => {
            const out: { message: string; element: string }[] = [];
            let seen = 0;
            for (const tip of document.querySelectorAll<HTMLElement>(
              "[role=tooltip]",
            )) {
              const rect = tip.getBoundingClientRect();
              const style = getComputedStyle(tip);
              if (
                rect.width === 0 ||
                rect.height === 0 ||
                style.visibility === "hidden" ||
                style.display === "none"
              )
                continue;
              seen++;
              if (
                rect.left < 0 ||
                rect.top < 0 ||
                rect.right > window.innerWidth ||
                rect.bottom > window.innerHeight
              ) {
                out.push({
                  message: `tooltip rect ${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)} is outside the viewport 0,0..${window.innerWidth},${window.innerHeight}`,
                  element: `${tip.tagName.toLowerCase()}${tip.id ? `#${tip.id}` : ""}`,
                });
              }
            }
            return { seen, out };
          });
        for (let index = 0; index < count && tried < 6; index++) {
          const trigger = triggers.nth(index);
          const described = await trigger.getAttribute("aria-describedby");
          const declaresTooltip = await trigger.evaluate((element) =>
            element.matches(
              "[data-tooltip], [data-tip], [data-tippy-content], [data-bs-toggle=tooltip], [data-state=closed]:not([aria-expanded])",
            ),
          );
          const hasTooltip = declaresTooltip
            ? true
            : described
              ? await page.evaluate(
                  (ids) =>
                    ids
                      .split(/\s+/)
                      .some(
                        (id) =>
                          document.getElementById(id)?.getAttribute("role") ===
                          "tooltip",
                      ),
                  described,
                )
              : false;
          if (!hasTooltip) continue;
          tried++;
          try {
            await trigger.scrollIntoViewIfNeeded({ timeout: 400 });
            await trigger.hover({ timeout: 400 });
            await untilShown(page, "[role=tooltip]");
            let result = await measure();
            tooltips += result.seen;
            findings.push(...result.out);
            await page.mouse.move(0, 0);
            await trigger.focus({ timeout: 400 });
            await untilShown(page, "[role=tooltip]");
            result = await measure();
            tooltips += result.seen;
            findings.push(...result.out);
            await page.keyboard.press("Escape");
            await trigger.evaluate((element) =>
              (element as HTMLElement).blur(),
            );
          } catch {
            // A trigger that cannot be hovered or focused has no tooltip to measure.
          }
        }
        if (tooltips === 0)
          return {
            status: "not-applicable",
            reason:
              "No tooltip triggers (aria-describedby pointing at role=tooltip) in scope.",
          };
        const seen = new Set<string>();
        return verdict(
          findings.filter((finding) => {
            const key = `${finding.element}|${finding.message}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
        );
      } finally {
        await page.setViewportSize(original);
        await page.evaluate(({ x, y }) => window.scrollTo(x, y), scroll);
      }
    },
  },
  {
    id: "UI-009",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const present = await scope.evaluate(
        (root) =>
          [...root.querySelectorAll("pre")].filter(
            (block) => block.getBoundingClientRect().width > 0,
          ).length,
      );
      if (present === 0)
        return {
          status: "not-applicable",
          reason: "No pre elements (code blocks) in scope.",
        };
      const findings = await acrossViewports(
        page,
        mode,
        [{ width: 375 }],
        async (label) => {
          const found = await scope.evaluate((root, checkDocument) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const out: { message: string; element: string }[] = [];
            const blocks = [...root.querySelectorAll<HTMLElement>("pre")]
              .filter((block) => block.getBoundingClientRect().width > 0)
              .slice(0, 10);
            for (const block of blocks) {
              const ancestors: HTMLElement[] = [];
              for (
                let ancestor = block.parentElement;
                ancestor;
                ancestor = ancestor.parentElement
              ) {
                ancestors.push(ancestor);
                // A scroll container or the scope's own root contains whatever grows inside it.
                const overflow = getComputedStyle(ancestor).overflowX;
                if (
                  ancestor === root ||
                  overflow === "auto" ||
                  overflow === "scroll"
                )
                  break;
              }
              const before = ancestors.map((ancestor) => ancestor.scrollWidth);
              const boundary = ancestors.at(-1);
              const widthBefore = boundary?.clientWidth;
              const documentBefore = document.documentElement.scrollWidth;
              // Put a 200-character unbroken line in the block.
              const line = document.createTextNode(`\n${"x".repeat(200)}`);
              block.append(line);
              try {
                const documentAfter = document.documentElement.scrollWidth;
                // Blame the block only for sideways scroll that the line itself adds.
                if (
                  checkDocument &&
                  documentAfter > window.innerWidth &&
                  documentAfter > documentBefore + 1
                ) {
                  out.push({
                    message: `with a 200-character line document scrollWidth grows ${documentBefore} to ${documentAfter} > innerWidth ${window.innerWidth}`,
                    element: "html",
                  });
                }
                // Highlighting can put a visible wrapper between the code and its
                // scrollport. The wrapper may grow freely if that scrollport stays
                // bounded and actually takes up the added width.
                const contained = boundary && widthBefore !== undefined &&
                  ["auto", "scroll"].includes(getComputedStyle(boundary).overflowX) &&
                  boundary.clientWidth <= widthBefore + 1 &&
                  boundary.scrollWidth > boundary.clientWidth + 1 &&
                  ancestors.every((node) => node === boundary ||
                    getComputedStyle(node).overflowX === "visible");
                const style = getComputedStyle(block);
                if (contained && style.overflowX === "visible") continue;
                const scrolls =
                  style.overflowX === "auto" || style.overflowX === "scroll";
                if (!scrolls && block.scrollWidth > block.clientWidth + 1) {
                  out.push({
                    message: `with a 200-character line the block's scrollWidth ${block.scrollWidth} > clientWidth ${block.clientWidth} + 1 but its computed overflow-x is ${style.overflowX}, not auto or scroll`,
                    element: name(block),
                  });
                }
                ancestors.forEach((ancestor, index) => {
                  const after = ancestor.scrollWidth;
                  if (
                    after > ancestor.clientWidth + 1 &&
                    after > before[index]! + 1 &&
                    getComputedStyle(ancestor).overflowX === "visible"
                  ) {
                    out.push({
                      message: `with a 200-character line the ancestor's scrollWidth grows ${before[index]} to ${after} > clientWidth ${ancestor.clientWidth} + 1: the code block widens it`,
                      element: name(ancestor),
                    });
                  }
                });
              } finally {
                line.remove();
              }
            }
            return out;
          }, mode === "page");
          return found.map((finding) => ({
            ...finding,
            message: `${finding.message} at ${label}`,
          }));
        },
      );
      return verdict(findings);
    },
  },
  {
    id: "UI-010",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const control = "button,a[href],input,select,textarea,[role=button]";
        const inFlow = (child: Element) =>
          getComputedStyle(child).position !== "absolute" &&
          child.getBoundingClientRect().width > 0;
        const rows = [
          root as HTMLElement,
          ...root.querySelectorAll<HTMLElement>("*"),
        ].filter((element) => {
          const style = getComputedStyle(element);
          if (style.display !== "flex" && style.display !== "inline-flex")
            return false;
          if (!style.flexDirection.startsWith("row")) return false;
          if (style.flexWrap !== "nowrap") return false;
          if (style.overflowX === "auto" || style.overflowX === "scroll")
            return false;
          return [...element.children].filter(inFlow).length >= 2;
        });
        if (rows.length === 0) return { applicable: false, findings: [] };
        const findings: { message: string; element: string }[] = [];
        const paintedRight = (root: Element) => {
          let right = -Infinity;
          const clippedRight = (element: Element, edge: number) => {
            for (let ancestor = element.parentElement; ancestor && ancestor !== root.parentElement; ancestor = ancestor.parentElement) {
              if (getComputedStyle(ancestor).overflowX !== "visible") edge = Math.min(edge, ancestor.getBoundingClientRect().right);
            }
            return edge;
          };
          for (const element of [root, ...root.querySelectorAll("*")]) {
            const style = getComputedStyle(element);
            if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
            const box = element.getBoundingClientRect();
            if (style.textShadow !== "none" || (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0)) return Infinity;
            const paints = element.matches("svg,img,canvas,video") || style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
              style.backgroundImage !== "none" || style.boxShadow !== "none" ||
              [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].some((width) => parseFloat(width) > 0);
            if (paints) right = Math.max(right, clippedRight(element, box.right));
            for (const pseudo of ["::before", "::after"]) {
              const appearance = getComputedStyle(element, pseudo);
              if (appearance.content !== "none" && appearance.content !== "normal" &&
                  (appearance.content !== '""' || appearance.backgroundColor !== "rgba(0, 0, 0, 0)" || appearance.backgroundImage !== "none" || appearance.boxShadow !== "none" ||
                    (appearance.outlineStyle !== "none" && parseFloat(appearance.outlineWidth) > 0) ||
                    [appearance.borderTopWidth, appearance.borderRightWidth, appearance.borderBottomWidth, appearance.borderLeftWidth].some((width) => parseFloat(width) > 0))) return Infinity;
            }
          }
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim() || !node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const line of range.getClientRects()) if (line.width > 0) right = Math.max(right, clippedRight(node.parentElement, line.right));
          }
          return right;
        };
        const measure = (row: HTMLElement, condition: string) => {
          const rowRect = row.getBoundingClientRect();
          const handedBack = (child: Element) => {
            const style = getComputedStyle(child);
            const margin = parseFloat(style.marginRight);
            return margin < 0 && parseFloat(style.paddingRight) >= -margin && style.overflowX !== "visible";
          };
          const hasHandedBackRoom = [...row.children].some((child) => handedBack(child) &&
            row.scrollWidth - row.clientWidth <= -parseFloat(getComputedStyle(child).marginRight) + 1);
          if (row.scrollWidth > row.clientWidth + 1 && (!hasHandedBackRoom || paintedRight(row) > rowRect.right + 1)) {
            findings.push({
              message: `row scrollWidth ${row.scrollWidth} > clientWidth ${row.clientWidth} + 1 ${condition}`,
              element: name(row),
            });
          }
          for (const child of row.children) {
            if (!inFlow(child)) continue;
            const rect = child.getBoundingClientRect();
            if (rect.right > rowRect.right + 1 && (!handedBack(child) || paintedRight(child) > rowRect.right + 1)) {
              findings.push({
                message: `child right edge ${Math.round(rect.right)} > row right edge ${Math.round(rowRect.right)} + 1 ${condition}`,
                element: name(child),
              });
            }
          }
        };
        for (const row of rows) {
          measure(row, "as rendered");
          // Feed a 120-character unbroken title into a row that pairs a title with controls.
          const children = [...row.children].filter(inFlow);
          const hasControl = children.some(
            (child) => child.matches(control) || child.querySelector(control),
          );
          const title = children.find((child) => {
            if (child.matches(control) || child.querySelector(control))
              return false;
            return [...child.childNodes].some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                (node.textContent?.trim().length ?? 0) >= 3,
            );
          });
          if (!hasControl || !title) continue;
          const node = [...title.childNodes].find(
            (candidate): candidate is Text =>
              candidate.nodeType === Node.TEXT_NODE &&
              (candidate.textContent?.trim().length ?? 0) >= 3,
          );
          if (!node) continue;
          const original = node.data;
          try {
            node.data = "customer".padEnd(120, "-export");
            measure(row, "with a 120-character unbroken title");
          } finally {
            node.data = original;
          }
        }
        const seen = new Set<string>();
        return {
          applicable: true,
          findings: findings.filter((finding) => {
            const key = `${finding.element}|${finding.message}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
        };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No single-line flex rows with two or more items in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-161",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports(
        page,
        mode,
        [{ width: 320 }],
        async (label) => {
          const outcome = await scope.evaluate((root) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const popup =
              "[role=tooltip],[role=menu],[role=listbox],[role=dialog],[popover]";
            const badges = [...root.querySelectorAll<HTMLElement>("*")].filter(
              (element) => {
                const style = getComputedStyle(element);
                const positioned =
                  style.position === "absolute" || style.position === "fixed";
                const pill =
                  parseFloat(style.borderTopLeftRadius) > 0 &&
                  (style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
                    parseFloat(style.borderTopWidth) > 0);
                if (!positioned && !pill) return false;
                if (element.matches(popup) || element.closest(popup))
                  return false;
                const text = element.textContent?.trim() ?? "";
                const rect = element.getBoundingClientRect();
                // Visually hidden helper text is 1px; a badge is large enough to read.
                return (
                  text.length > 0 &&
                  text.length <= 24 &&
                  rect.height >= 8 &&
                  rect.width >= 8 &&
                  rect.height <= 40 &&
                  style.visibility !== "hidden"
                );
              },
            );
            // A visually hidden title (a box of 1px or less, or clipped away) keeps the full width of its words in its
            // text range, so those invisible words would overlap whatever sits beside it.
            const visuallyHidden = (title: HTMLElement) => {
              for (
                let element: Element | null = title;
                element && element !== document.body;
                element = element.parentElement
              ) {
                const style = getComputedStyle(element);
                // A display: contents wrapper has no box, and a tiny box that does not clip still paints its children.
                if (style.display === "contents") continue;
                const rect = element.getBoundingClientRect();
                const clips =
                  style.overflowX !== "visible" ||
                  style.overflowY !== "visible";
                if (clips && (rect.width <= 1 || rect.height <= 1)) return true;
                const positioned =
                  style.position === "absolute" || style.position === "fixed";
                if (positioned && style.clip.startsWith("rect(")) {
                  // An auto edge leaves the box whole; only a rectangle of 2px or less hides it.
                  const [top = NaN, right = NaN, bottom = NaN, left = NaN] =
                    style.clip
                      .slice(5, -1)
                      .split(/[\s,]+/)
                      .map((edge) =>
                        edge === "auto" ? NaN : parseFloat(edge),
                      );
                  if (right - left <= 2 || bottom - top <= 2) return true;
                }
                if (/inset\(\s*(50|100)%/.test(style.clipPath)) return true;
              }
              return false;
            };
            // A title is a heading or a strong, bold first line of a card.
            const titles = [
              ...root.querySelectorAll<HTMLElement>(
                "h1,h2,h3,h4,h5,h6,[role=heading],b,strong,[class*=title i]",
              ),
            ].filter((title) => {
              const rect = title.getBoundingClientRect();
              return (
                rect.width > 0 &&
                rect.height > 0 &&
                getComputedStyle(title).visibility !== "hidden" &&
                !!title.textContent?.trim() &&
                !visuallyHidden(title)
              );
            });
            const overlapOf = (badge: HTMLElement, node: Node) => {
              const badgeRect = badge.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const line of range.getClientRects()) {
                const left = Math.max(line.left, badgeRect.left);
                const top = Math.max(line.top, badgeRect.top);
                const width = Math.min(line.right, badgeRect.right) - left;
                const height = Math.min(line.bottom, badgeRect.bottom) - top;
                if (width > 0 && height > 0 && width * height > 0.5)
                  return {
                    width,
                    height,
                    x: left + width / 2,
                    y: top + height / 2,
                  };
              }
              return null;
            };
            const paints = (element: Element) => {
              const style = getComputedStyle(element);
              return (
                !/^(transparent|rgba\(.*,\s*0\))$/.test(
                  style.backgroundColor,
                ) || style.backgroundImage !== "none"
              );
            };
            // Both are painted at the point when both are in its hit stack with no other surface between them: a
            // modal sheet, a side sheet or a sticky bar between the two means a person never sees them together.
            const seenTogether = (
              badge: HTMLElement,
              title: HTMLElement,
              x: number,
              y: number,
            ) => {
              const stack = document.elementsFromPoint(x, y);
              const atBadge = stack.findIndex((element) =>
                badge.contains(element),
              );
              const atTitle = stack.findIndex((element) =>
                title.contains(element),
              );
              if (atBadge < 0 || atTitle < 0) return false;
              const upper = atBadge < atTitle ? badge : title;
              return !stack
                .slice(
                  Math.min(atBadge, atTitle) + 1,
                  Math.max(atBadge, atTitle),
                )
                .some((element) => !upper.contains(element) && paints(element));
            };
            const scrolled = new Map<Element, [number, number]>();
            const startX = scrollX;
            const startY = scrollY;
            const bringIntoView = (title: HTMLElement) => {
              for (
                let element = title.parentElement;
                element;
                element = element.parentElement
              )
                if (!scrolled.has(element))
                  scrolled.set(element, [
                    element.scrollLeft,
                    element.scrollTop,
                  ]);
              title.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "instant",
              });
            };
            // Hit-test through pointer-events: none, which a decorative badge often sets.
            const throughPointer = document.createElement("style");
            throughPointer.textContent =
              "*,*::before,*::after{pointer-events:auto!important}";
            document.head.append(throughPointer);
            const out: { message: string; element: string }[] = [];
            try {
              for (const badge of badges) {
                for (const title of titles) {
                  if (badge.contains(title) || title.contains(badge)) continue;
                  const walker = document.createTreeWalker(
                    title,
                    NodeFilter.SHOW_TEXT,
                  );
                  let reported = false;
                  for (
                    let node = walker.nextNode();
                    node && !reported;
                    node = walker.nextNode()
                  ) {
                    if (!node.textContent?.trim() || badge.contains(node))
                      continue;
                    let overlap = overlapOf(badge, node);
                    if (!overlap) continue;
                    if (!seenTogether(badge, title, overlap.x, overlap.y)) {
                      // Off screen, or scrolled out of a scroller: look again with the title in view.
                      bringIntoView(title);
                      overlap = overlapOf(badge, node);
                      if (
                        !overlap ||
                        !seenTogether(badge, title, overlap.x, overlap.y)
                      )
                        continue;
                    }
                    out.push({
                      message: `badge overlaps a title line of "${node.textContent.trim().slice(0, 30)}" by ${Math.round(overlap.width)} x ${Math.round(overlap.height)} px (limit 0)`,
                      element: name(badge),
                    });
                    reported = true;
                  }
                }
              }
            } finally {
              throughPointer.remove();
              for (const [element, [left, top]] of scrolled)
                element.scrollTo({ left, top, behavior: "instant" });
              scrollTo({ left: startX, top: startY, behavior: "instant" });
            }
            return { count: badges.length, findings: out };
          });
          if (outcome.count > 0) applicable = true;
          return outcome.findings.map((finding) => ({
            ...finding,
            message: `${finding.message} at ${label}`,
          }));
        },
      );
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No badges or pills in scope.",
        };
      return verdict(findings);
    },
  },
];

/** What the recorder keeps between the click that starts a movement and the measurement of its frames. */
type MotionRecorder = {
  rest(): void;
  sample(options: { looping: boolean }): Promise<Finding[]>;
  stop(): void;
};

/**
 * Runs in the page. Freezes every animation in the moment it starts, then steps it through its frames, so a movement
 * that lasts 150 ms is measured frame by frame and never raced. For each frame it compares `scrollWidth` with
 * `clientWidth` on the page and on every panel that scrolls, and reports the ones that overflow only on the way.
 *
 * What already moves outside `scope` is another region's business and keeps running. What a click in the scope moves
 * counts wherever it is.
 */
function installMotionRecorder(scope: Element): void {
  const frames = 24;
  const frozen = new Set<Animation>();
  /** Animations that keep running and are not measured again. */
  const looping = new WeakSet<Animation>();
  let elsewhere = false;
  if (!scope.contains(document.body))
    for (const animation of document.getAnimations()) {
      const target = (animation.effect as KeyframeEffect | null)?.target;
      if (target && scope.contains(target)) continue;
      looping.add(animation);
      elsewhere = true;
    }
  const page = document.documentElement;
  const name = (element: Element) =>
    `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
  const endOf = (animation: Animation) => {
    const timing = animation.effect?.getComputedTiming();
    if (!timing) return 0;
    const end = Number(timing.endTime);
    // An endless animation repeats itself, so one turn of it shows every frame.
    return Number.isFinite(end)
      ? end
      : Number(timing.delay ?? 0) + Number(timing.duration ?? 0);
  };
  /** Evenly over the whole movement, and again inside any animation too short for those steps to land in. */
  const timesOf = (batch: Animation[], end: number) => {
    const step = end / frames;
    const times = new Set<number>();
    for (let index = 0; index <= frames; index++) times.add(index * step);
    for (const animation of batch) {
      const finish = endOf(animation);
      const start = Math.max(
        0,
        Number(animation.effect?.getComputedTiming().delay ?? 0),
      );
      const length = finish - start;
      if (length <= 0 || length >= 8 * step) continue;
      for (let part = 1; part < 8; part++)
        times.add(start + (length * part) / 8);
    }
    return [...times].sort((one, other) => one - other);
  };
  const isEndless = (animation: Animation) =>
    !Number.isFinite(Number(animation.effect?.getComputedTiming().endTime));
  const freeze = () => {
    for (const animation of document.getAnimations()) {
      if (
        animation.playState !== "running" ||
        looping.has(animation) ||
        frozen.has(animation) ||
        // A scroll-driven animation follows the scroll position, not the clock.
        !(animation.timeline instanceof DocumentTimeline)
      )
        continue;
      animation.pause();
      frozen.add(animation);
    }
  };
  /** The page and every panel a person can scroll sideways. A box that hides or clips its overflow never scrolls. */
  const scrollers = () => {
    const own = getComputedStyle(page).overflowX;
    const viewport =
      own === "visible" ? getComputedStyle(document.body).overflowX : own;
    const panels = [...document.querySelectorAll<HTMLElement>("body *")].filter(
      (element) => /auto|scroll/.test(getComputedStyle(element).overflowX),
    );
    return /hidden|clip/.test(viewport) ? panels : [page, ...panels];
  };
  const excess = (element: Element) =>
    element.scrollWidth - element.clientWidth;
  let before = new Map<Element, number>();
  const frame = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  // A change made by the click's handler is seen here before the browser paints the first frame of its transition.
  const observer = new MutationObserver(freeze);
  observer.observe(document, {
    attributes: true,
    childList: true,
    subtree: true,
  });
  const recorder: MotionRecorder = {
    rest() {
      before = new Map(
        scrollers().map((element) => [element, excess(element)]),
      );
    },
    async sample({ looping: endless }) {
      const peaks = new Map<
        Element,
        { width: number; client: number; at: number; mover?: Element }
      >();
      const lowest = new Map<Element, number>();
      let quiet = 0;
      const started = performance.now();
      for (let round = 0; round < 12 && quiet < 8;) {
        freeze();
        const batch = [...frozen];
        frozen.clear();
        if (batch.length === 0) {
          // A handler can start the movement a little after the click.
          if (endless) break;
          quiet = performance.now() - started > 150 ? quiet + 1 : 0;
          await frame();
          continue;
        }
        quiet = 0;
        round++;
        const measured = scrollers();
        const positions = batch.map((animation) => animation.currentTime);
        const end = Math.max(...batch.map(endOf));
        for (const time of timesOf(batch, end)) {
          for (const animation of batch)
            animation.currentTime = Math.min(time, endOf(animation));
          for (const element of measured) {
            const over = excess(element);
            lowest.set(element, Math.min(lowest.get(element) ?? over, over));
            const peak = peaks.get(element);
            if (over <= 1 || (peak && over <= peak.width - peak.client))
              continue;
            const box = element.getBoundingClientRect();
            const edge = element === page ? 0 : box.left + element.clientLeft;
            const rightToLeft = getComputedStyle(element).direction === "rtl";
            let mover: Element | undefined;
            let furthest = 1;
            for (const animation of batch) {
              const target = (animation.effect as KeyframeEffect | null)
                ?.target;
              if (!target || !element.contains(target)) continue;
              const rect = target.getBoundingClientRect();
              const past = rightToLeft
                ? edge - rect.left
                : rect.right - edge - element.clientWidth;
              if (past > furthest) {
                furthest = past;
                mover = target;
              }
            }
            peaks.set(element, {
              width: element.scrollWidth,
              client: element.clientWidth,
              at: Math.round((100 * time) / (end || 1)),
              mover,
            });
          }
        }
        for (const [index, animation] of batch.entries()) {
          if (isEndless(animation)) {
            looping.add(animation);
            animation.currentTime = positions[index] ?? 0;
            animation.play();
            continue;
          }
          try {
            animation.finish();
          } catch {
            animation.cancel();
          }
        }
        // The page hears that the movement ended and may start the next one.
        await frame();
      }
      const findings: Finding[] = [];
      for (const [element, peak] of peaks) {
        // Overflow that is there at rest belongs to UI-005 and UI-221, and a panel that scrolls by design is no defect.
        // Something moving elsewhere stands still while the frames are stepped, so what it adds is in every one of them.
        const throughout = lowest.get(element) ?? 0;
        const rest = endless
          ? throughout
          : Math.max(
              before.get(element) ?? 0,
              excess(element),
              elsewhere ? throughout : 0,
            );
        if (rest > 1) continue;
        findings.push({
          message: `${element === page ? "the page" : `<${name(element)}>`} scrolls sideways only while ${peak.mover ? `<${name(peak.mover)}>` : "an animation"} moves: scrollWidth ${peak.width} > clientWidth ${peak.client} + 1 at ${peak.at}% of the movement, no overflow at rest`,
          element: name(peak.mover ?? element),
        });
      }
      return findings;
    },
    stop() {
      observer.disconnect();
    },
  };
  (window as Window & { __loupeMotion?: MotionRecorder }).__loupeMotion =
    recorder;
}

/** Calls the recorder that `installMotionRecorder` left on the page. */
const recordMotion = (page: Page, call: "rest" | "click" | "load" | "stop") =>
  page.evaluate(async (which): Promise<Finding[]> => {
    const recorder = (window as Window & { __loupeMotion?: MotionRecorder })
      .__loupeMotion;
    if (which === "rest") recorder?.rest();
    else if (which === "stop") recorder?.stop();
    else return (await recorder?.sample({ looping: which === "load" })) ?? [];
    return [];
  }, call);

/** Each one takes about a second, open and closed at two widths. */
const mostDisclosures = 12;
/** Long enough for a page that lays itself out from a debounced resize handler. */
const RESIZE_HANDLER_MILLISECONDS = 250;

const movingOverflow: Probe = {
  id: "UI-296",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The overflow lasts only while an icon turns and is measured on the document; the specimen draws one frame of it inside a mock.",
  },
  async run({ page, scope, mode }) {
    // Rows that repeat one control at the same edge move the same way, so one of them stands for the rest.
    const toggles = scope.locator(
      "summary, button[aria-expanded]:not([aria-haspopup=dialog]), [role=button][aria-expanded]:not([aria-haspopup=dialog])",
    );
    const width = page.viewportSize()?.width ?? 375;
    const sizes = width === 375 ? [{ width }] : [{ width }, { width: 375 }];
    let measured = 0;
    let animated = false;
    let skipped = new Map<string, number>();
    const findings = await acrossViewports(
      page,
      mode,
      sizes,
      async (label) => {
        const found: Finding[] = [];
        const skippedHere = new Map<string, number>();
        const skipFor = (reason: string) =>
          skippedHere.set(reason, (skippedHere.get(reason) ?? 0) + 1);
        await scope.evaluate(installMotionRecorder);
        try {
          animated ||= await scope.evaluate((region) =>
            document.getAnimations().some((animation) => {
              const target = (animation.effect as KeyframeEffect | null)
                ?.target;
              return (
                animation.playState === "running" &&
                (region.contains(document.body) ||
                  (!!target && region.contains(target)))
              );
            }),
          );
          found.push(...(await recordMotion(page, "load")));
          const seen = new Set<string>();
          for (const toggle of (await toggles.elementHandles()) as ElementHandle<Element>[]) {
            const refusal = await refusalOf(toggle, { contentOnly: true });
            if (refusal) {
              if (!/^not-/.test(refusal)) skipFor(refusal);
              continue;
            }
            const signature = await toggle.evaluate((element) => {
              const box = element.getBoundingClientRect();
              return `${element.tagName} ${element.getAttribute("class")} ${Math.round(box.left)} ${Math.round(box.right)}`;
            });
            if (seen.has(signature)) continue;
            seen.add(signature);
            if (seen.size > mostDisclosures) {
              skipFor(`past the first ${mostDisclosures}`);
              continue;
            }
            // Once to open and once to close: the way back can be a different movement.
            for (const press of ["open", "close"]) {
              await recordMotion(page, "rest");
              const refused = await pressToggle(page, toggle, "click", {
                contentOnly: true,
              });
              if (refused) {
                if (press === "close") await page.keyboard.press("Escape");
                await recordMotion(page, "click");
                skipFor(
                  press === "open" ? refused : `not closed again (${refused})`,
                );
                break;
              }
              measured++;
              found.push(...(await recordMotion(page, "click")));
            }
          }
        } finally {
          await recordMotion(page, "stop");
        }
        // The same disclosures are skipped at both widths, so the longer list stands for both.
        const count = (reasons: Map<string, number>) =>
          [...reasons.values()].reduce((sum, value) => sum + value, 0);
        if (count(skippedHere) > count(skipped)) skipped = skippedHere;
        const reported = new Set<string>();
        return found
          .filter(({ element = "" }) => {
            if (reported.has(element)) return false;
            reported.add(element);
            return true;
          })
          .map((finding) => ({
            ...finding,
            message: `${finding.message}, at ${label}`,
          }));
      },
      RESIZE_HANDLER_MILLISECONDS,
    );
    if (findings.length > 0) return verdict(findings);
    const note = describeSkipped(skipped);
    if (measured === 0) {
      if (note) return { status: "not-verified", reason: note };
      if (!animated)
        return {
          status: "not-applicable",
          reason: "Nothing in scope opens or closes, and nothing is moving.",
        };
    }
    return note ? { status: "pass", note } : { status: "pass" };
  },
};

// The motion probe reads real animation frames, so it runs without the fake clock.
export const probes: Probe[] = [...probeList.map(withClock), movingOverflow];
