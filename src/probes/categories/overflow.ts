import type { Page } from "playwright";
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
      await page.setViewportSize({
        width: size.width,
        height: size.height ?? original.height,
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      findings.push(...(await measure(`${size.width}px viewport`)));
    }
  } finally {
    await page.setViewportSize(original);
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
  if (metrics.scrollWidth <= metrics.innerWidth) return [];
  // Name what reaches past the window, so the finding can be traced: the visible elements whose right edge is farthest
  // out and that no clipping ancestor holds in.
  const reaching = await page.evaluate(() => {
    const out: { name: string; right: number }[] = [];
    for (const element of document.body.querySelectorAll<Element>("*")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.right <= window.innerWidth + 1) continue;
      let held = false;
      for (
        let ancestor = element.parentElement;
        ancestor && ancestor !== document.documentElement;
        ancestor = ancestor.parentElement
      ) {
        const style = getComputedStyle(ancestor);
        if (style.overflowX !== "visible") {
          held =
            ancestor.getBoundingClientRect().right <= window.innerWidth + 1;
          if (held || style.overflowX !== "clip") break;
        }
      }
      const style = getComputedStyle(element);
      if (held || style.visibility === "hidden" || style.display === "none")
        continue;
      out.push({
        name: `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`,
        right: Math.round(box.right),
      });
    }
    return out.sort((a, b) => b.right - a.right).slice(0, 3);
  });
  const culprits = reaching.length
    ? `; reached by ${reaching.map((entry) => `${entry.name} to x=${entry.right}`).join(", ")}`
    : "";
  return [
    {
      message: `document scrollWidth ${metrics.scrollWidth} > innerWidth ${metrics.innerWidth} at ${label}${culprits}`,
      element: "html",
    },
  ];
}

const fixtureViewportReason =
  "This rule is measured at a phone-sized viewport, and a specimen stage cannot resize the viewport it sits in. Run it in page mode.";

const probeList: Probe[] = [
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
            /** The right edge of the content that flows inside `element`, ignoring out-of-flow children such as badges and menus. */
            const contentRight = (element: HTMLElement) => {
              let max = -Infinity;
              // What reaches farthest, so a finding names the culprit and not only the boxes that contain it.
              let by = "";
              const reach = (right: number, source: Element | null) => {
                if (right > max) {
                  max = right;
                  by = source ? name(source) : "text";
                }
              };
              const visit = (node: Node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                  if (!node.textContent?.trim()) return;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  for (const line of range.getClientRects())
                    if (line.width > 0) reach(line.right, node.parentElement);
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
                // Padding and border that paint nothing are room kept for a focus ring or a hit area (often pulled
                // back by a negative margin), not content: count such a box by its content edge. What it holds is
                // visited below, so text and drawn children still count.
                const edgeWidth =
                  (parseFloat(style.paddingRight) || 0) +
                  (parseFloat(style.borderRightWidth) || 0);
                const paintsItsBox =
                  node instanceof SVGElement ||
                  /^(?:IMG|VIDEO|CANVAS|IFRAME|INPUT|SELECT|TEXTAREA|PICTURE)$/.test(
                    node.tagName,
                  ) ||
                  !/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(
                    style.backgroundColor,
                  ) ||
                  style.backgroundImage !== "none" ||
                  style.boxShadow !== "none" ||
                  (parseFloat(style.borderRightWidth) > 0 &&
                    style.borderRightStyle !== "none");
                const right = paintsItsBox
                  ? rect.right
                  : rect.right - edgeWidth;
                if (rect.width > 0) reach(right, node);
                // A child that clips or scrolls its own overflow contains it.
                if (style.overflowX !== "visible") return;
                for (const child of node.childNodes) visit(child);
              };
              for (const child of element.childNodes) visit(child);
              return { right: max, by };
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
              const limit =
                rect.left + element.clientLeft + element.clientWidth;
              const { right, by } = contentRight(element);
              if (right > limit + 1 && !visuallyHidden(element)) {
                findings.push({
                  message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1: content reaches x=${Math.round(right)} (${by}), past the box edge at x=${Math.round(limit)}`,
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
      const outcome = await scope.evaluate((root) => {
        const selector =
          "button,[role=button],input[type=button],input[type=submit],input[type=reset]";
        const buttons = [
          ...root.querySelectorAll<HTMLElement>(selector),
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (buttons.length === 0) return { applicable: false, findings: [] };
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
            if (!node.textContent?.trim() || visuallyHidden(node.parentElement))
              continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            rects.push(...range.getClientRects());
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
        const check = (button: HTMLElement, condition: string) => {
          const box = button.getBoundingClientRect();
          if (button.scrollWidth > button.clientWidth + 1) {
            findings.push({
              message: `scrollWidth ${button.scrollWidth} > clientWidth ${button.clientWidth} + 1 ${condition}`,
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
        // WCAG 1.4.4 Resize Text: text at 200%.
        documentElement.style.fontSize = "200%";
        try {
          for (const button of buttons) {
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
      });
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
        if (truncated.length === 0) return { applicable: false, findings: [] };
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
        const findings: { message: string; element: string }[] = [];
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
      const outcome = await scope.evaluate((root) => {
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
        // A viewport that a looping animation carries its content through (a vertical marquee, a ticker) is longer
        // than its box on purpose: every line passes the window in turn, and the loop's copy adds to the height.
        const carriedPastByAnimation = (element: HTMLElement) =>
          element.getAnimations({ subtree: true }).some((animation) => {
            const effect = animation.effect as KeyframeEffect | null;
            const target = effect?.target;
            if (!effect || !target || target === element) return false;
            if (!element.contains(target)) return false;
            if (effect.getComputedTiming().iterations !== Infinity)
              return false;
            return effect
              .getKeyframes()
              .some(
                (keyframe) =>
                  "transform" in keyframe || "translate" in keyframe,
              );
          });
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
                findings.push({
                  message: `clamped to ${clamp} lines but the visible height ${content.toFixed(1)}px is not ${clamp} x lineHeight ${lineHeight.toFixed(1)} = ${expected.toFixed(1)}px (limit 1px): a line is sliced`,
                  element: name(element),
                });
              }
            } else if (cut && !carriedPastByAnimation(element)) {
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
      });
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
                const style = getComputedStyle(block);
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
        // The right edge of what a box paints. Padding and border that paint nothing are room kept for a focus ring or
        // a hit area, often pulled back by a negative margin, so an unpainted box counts by its content edge.
        const paintedRight = (node: HTMLElement | SVGElement) => {
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          const paints =
            node instanceof SVGElement ||
            /^(?:IMG|VIDEO|CANVAS|IFRAME|INPUT|SELECT|TEXTAREA|PICTURE)$/.test(
              node.tagName,
            ) ||
            !/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(
              style.backgroundColor,
            ) ||
            style.backgroundImage !== "none" ||
            style.boxShadow !== "none" ||
            (parseFloat(style.borderRightWidth) > 0 &&
              style.borderRightStyle !== "none");
          return paints
            ? rect.right
            : rect.right -
                (parseFloat(style.paddingRight) || 0) -
                (parseFloat(style.borderRightWidth) || 0);
        };
        const paintedExtent = (element: HTMLElement) => {
          let max = -Infinity;
          const visit = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              if (!node.textContent?.trim()) return;
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const line of range.getClientRects())
                if (line.width > 0) max = Math.max(max, line.right);
              return;
            }
            if (!(node instanceof HTMLElement || node instanceof SVGElement))
              return;
            const style = getComputedStyle(node);
            if (
              style.display === "none" ||
              style.position === "absolute" ||
              style.position === "fixed"
            )
              return;
            if (node.getBoundingClientRect().width > 0)
              max = Math.max(max, paintedRight(node));
            if (style.overflowX !== "visible") return;
            for (const child of node.childNodes) visit(child);
          };
          for (const child of element.childNodes) visit(child);
          return max;
        };
        const measure = (row: HTMLElement, condition: string) => {
          const rowRect = row.getBoundingClientRect();
          const limit = rowRect.left + row.clientLeft + row.clientWidth;
          if (
            row.scrollWidth > row.clientWidth + 1 &&
            paintedExtent(row) > limit + 1
          ) {
            findings.push({
              message: `row scrollWidth ${row.scrollWidth} > clientWidth ${row.clientWidth} + 1 ${condition}`,
              element: name(row),
            });
          }
          for (const child of row.children) {
            if (!inFlow(child)) continue;
            const rect = child.getBoundingClientRect();
            const childRight = paintedRight(child as HTMLElement);
            if (childRight > rowRect.right + 1) {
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

export const probes: Probe[] = probeList.map(withClock);
