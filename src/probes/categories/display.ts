import type { Finding, Probe, ProbeResult } from "../types";

const done = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const nextFrames = (page: import("playwright").Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

export const probes: Probe[] = [
  {
    id: "UI-214",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen header is a plain div with no header, nav or toolbar semantics inside a fixed-width mock, and its 200% zoom is simulated by font size, so the 640x800 relayout of a real page cannot be exercised.",
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 640x800 relayout",
        };
      await page.setViewportSize({ width: 640, height: 800 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const bars = Array.from(
            root.querySelectorAll<HTMLElement>(
              'header, nav, [role="banner"], [role="navigation"], [role="toolbar"], [role="menubar"]',
            ),
          ).filter(
            (bar) =>
              bar.checkVisibility() &&
              (bar.textContent ?? "").trim().length > 0,
          );
          // The height CSS declares for an element, read from inline style and same-origin rules (the last match wins).
          const declaredHeight = (element: HTMLElement) => {
            let declared = element.style.height;
            const visit = (rules: CSSRuleList) => {
              for (const rule of Array.from(rules)) {
                if (rule instanceof CSSStyleRule) {
                  try {
                    if (element.matches(rule.selectorText) && rule.style.height)
                      declared = rule.style.height;
                  } catch {
                    // An unparseable selector cannot match.
                  }
                } else if (
                  rule instanceof CSSMediaRule
                    ? matchMedia(rule.conditionText).matches
                    : "cssRules" in rule
                ) {
                  visit((rule as CSSGroupingRule).cssRules);
                }
              }
            };
            for (const sheet of Array.from(document.styleSheets)) {
              try {
                visit(sheet.cssRules);
              } catch {
                // A cross-origin stylesheet cannot be read.
              }
            }
            return element.style.height || declared;
          };
          const findings: { message: string; element: string }[] = [];
          for (const bar of bars) {
            const name = `${bar.tagName.toLowerCase()}${bar.id ? `#${bar.id}` : ""}`;
            const rect = bar.getBoundingClientRect();
            const style = getComputedStyle(bar);
            // A bar that scrolls on purpose (a tall sidebar nav) keeps every item reachable, so it is not clipping.
            const scrolls =
              /auto|scroll/.test(style.overflowY) ||
              /auto|scroll/.test(style.overflowX);
            // scrollHeight also counts absolutely positioned menus that overflow the bar by design, so for a bar
            // that does not clip, the in-flow descendants below decide instead.
            const clipsY = /hidden|clip/.test(style.overflowY);
            if (clipsY && bar.scrollHeight > bar.clientHeight + 1) {
              findings.push({
                message: `scrollHeight ${bar.scrollHeight} > clientHeight ${bar.clientHeight} + 1 at 640px wide`,
                element: name,
              });
            }
            for (const child of Array.from(
              bar.querySelectorAll<HTMLElement>("*"),
            )) {
              if (scrolls) break;
              if (!child.checkVisibility({ visibilityProperty: true }))
                continue;
              // Menus, tooltips and visually hidden text are taken out of flow on purpose.
              let floating = false;
              for (
                let node: HTMLElement | null = child;
                node && node !== bar;
                node = node.parentElement
              ) {
                if (/absolute|fixed/.test(getComputedStyle(node).position))
                  floating = true;
              }
              if (floating) continue;
              const box = child.getBoundingClientRect();
              if (box.width === 0 || box.height === 0) continue;
              // Padding and border that paint nothing are room kept for a focus ring (pulled back by an equal negative
              // margin), so such a box counts by its content edge.
              const childStyle = getComputedStyle(child);
              const paints =
                child instanceof SVGElement ||
                /^(?:IMG|VIDEO|CANVAS|IFRAME|INPUT|SELECT|TEXTAREA|PICTURE)$/.test(
                  child.tagName,
                ) ||
                !/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(
                  childStyle.backgroundColor,
                ) ||
                childStyle.backgroundImage !== "none" ||
                childStyle.boxShadow !== "none" ||
                (parseFloat(childStyle.borderBottomWidth) > 0 &&
                  childStyle.borderBottomStyle !== "none");
              const bottom = paints
                ? box.bottom
                : box.bottom -
                  (parseFloat(childStyle.paddingBottom) || 0) -
                  (parseFloat(childStyle.borderBottomWidth) || 0);
              if (bottom > rect.bottom + 1) {
                findings.push({
                  message: `descendant bottom ${Math.round(bottom)} > bar bottom ${Math.round(rect.bottom)} + 1`,
                  element: `${name} > ${child.tagName.toLowerCase()}`,
                });
                break;
              }
            }
            const height = declaredHeight(bar);
            const clips =
              /hidden|clip/.test(style.overflowY) ||
              /hidden|clip/.test(style.overflowX);
            if (clips && /^[\d.]+px$/.test(height)) {
              findings.push({
                message: `bar with text has a fixed CSS height of ${height} and overflow ${style.overflowY}`,
                element: name,
              });
            }
            // A fixed pixel height that makes the bar scroll vertically hides its overflowing items behind a scrollbar:
            // the same defect as clipping them. A bar with no fixed CSS height (a tall sidebar) is left alone.
            if (
              /auto|scroll/.test(style.overflowY) &&
              /^[\d.]+px$/.test(height) &&
              bar.scrollHeight > bar.clientHeight + 1
            ) {
              findings.push({
                message: `scrollHeight ${bar.scrollHeight} > clientHeight ${bar.clientHeight} + 1 in a bar with a fixed CSS height of ${height} and overflow ${style.overflowY}`,
                element: name,
              });
            }
            if (clips && !scrolls && bar.scrollWidth > bar.clientWidth + 1) {
              findings.push({
                message: `scrollWidth ${bar.scrollWidth} > clientWidth ${bar.clientWidth} + 1 with overflow ${style.overflowX}`,
                element: name,
              });
            }
          }
          return { findings, count: bars.length };
        });
        if (result.count === 0)
          return {
            status: "not-applicable",
            reason: "No header, nav bar or toolbar with text in scope",
          };
        return done(result.findings);
      } finally {
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-217",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen checkboxes are decorative boxes with no input or checkbox/radio role and no toggle behavior, and forced-colors rendering of real controls cannot be shown by a static stage.",
    },
    async run({ page, scope }) {
      const controls = scope.locator(
        'input[type=checkbox], input[type=radio], [role="checkbox"], [role="radio"]',
      );
      const count = await controls.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox or radio in scope",
        };
      await page.emulateMedia({ forcedColors: "active" });
      try {
        const findings: Finding[] = [];
        let tested = 0;
        const shotMark = "data-loupe-forced-colors-shot";
        for (let index = 0; index < Math.min(count, 6); index += 1) {
          const control = controls.nth(index);
          // Photograph the control itself, or its label when the real input is visually hidden behind a custom box.
          const info = await control.evaluate((element, mark) => {
            element.scrollIntoView({
              block: "center",
              behavior: "instant",
            });
            const input = element as HTMLInputElement;
            const own = element.getBoundingClientRect();
            const hidden =
              own.width < 8 ||
              own.height < 8 ||
              getComputedStyle(element).opacity === "0";
            const target: Element = hidden
              ? (input.labels?.[0] ?? element.closest("label") ?? element)
              : element;
            const rect = target.getBoundingClientRect();
            target.setAttribute(mark, "");
            return {
              usable:
                rect.width > 0 &&
                rect.height > 0 &&
                !(input as HTMLInputElement).disabled &&
                element.getAttribute("aria-disabled") !== "true",
              checked:
                input.checked ??
                element.getAttribute("aria-checked") === "true",
              radio:
                input.type === "radio" ||
                element.getAttribute("role") === "radio",
              label:
                input.name ||
                input.id ||
                element.getAttribute("aria-label") ||
                "control",
            };
          }, shotMark);
          const marked = page.locator(`[${shotMark}]`);
          const unmark = () =>
            marked.evaluateAll(
              (nodes, mark) =>
                nodes.forEach((node) => node.removeAttribute(mark)),
              shotMark,
            );
          try {
            if (!info.usable || (info.radio && info.checked)) continue;
            const shot = async () => {
              // The pointer and focus ring would change the picture without the checked state changing.
              await page.mouse.move(0, 0);
              await page.evaluate(() =>
                (document.activeElement as HTMLElement | null)?.blur(),
              );
              await page.evaluate(async () => {
                const frame = () =>
                  new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve()),
                  );
                await frame();
                await Promise.all(
                  document
                    .getAnimations()
                    .filter(
                      (animation) =>
                        animation.effect?.getComputedTiming().endTime !==
                        Infinity,
                    )
                    .map((animation) =>
                      animation.finished.catch(() => undefined),
                    ),
                );
                await frame();
                await frame();
              });
              return marked.first().screenshot({ timeout: 3000 });
            };
            const first = await shot();
            try {
              await marked.first().click({ timeout: 2000 });
            } catch {
              continue;
            }
            let second = await shot();
            // A mark drawn from state that settles a beat after the click (a debounced handler) may not be on
            // screen yet. Photograph again until the pictures differ or the 200ms a fixed wait used to give runs out.
            const deadline = Date.now() + 200;
            while (first.equals(second) && Date.now() < deadline)
              second = await marked.first().screenshot({ timeout: 3000 });
            const toggled = await control.evaluate((element) => {
              const input = element as HTMLInputElement;
              return (
                input.checked ?? element.getAttribute("aria-checked") === "true"
              );
            });
            if (toggled === info.checked) continue;
            tested += 1;
            if (first.equals(second))
              findings.push({
                message:
                  "checked and unchecked screenshots are byte-identical under forced-colors: active",
                element: info.label,
              });
            if (!info.radio) await marked.first().click({ timeout: 2000 });
          } finally {
            await unmark().catch(() => undefined);
          }
        }
        if (tested === 0)
          return {
            status: "not-verified",
            reason: "No toggleable unchecked control could be exercised",
          };
        return done(findings);
      } finally {
        await page.emulateMedia({ forcedColors: null });
      }
    },
  },
  {
    id: "UI-218",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen buttons are plain spans that are not keyboard focusable, so Tab never lands on them and forced-colors focus outlines cannot be measured.",
    },
    async run({ page, scope }) {
      await page.emulateMedia({ forcedColors: "active" });
      try {
        await scope.evaluate((root) => {
          (document.activeElement as HTMLElement | null)?.blur();
          const selection = getSelection();
          selection?.setBaseAndExtent(root, 0, root, 0);
        });
        const findings: Finding[] = [];
        let focused = 0;
        for (let press = 0; press < 80; press += 1) {
          await page.keyboard.press("Tab");
          const info = await scope.evaluate(async (root) => {
            const active = document.activeElement as HTMLElement | null;
            if (!active || !root.contains(active) || active === root)
              return null;
            // Focus can start a transition on the outline; read the width it settles on, not a step along the way.
            for (const animation of active.getAnimations())
              if (animation instanceof CSSTransition) animation.finish();
            const style = getComputedStyle(active);
            const path = `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}:${Array.from(active.parentElement?.children ?? []).indexOf(active)}:${(active.textContent ?? "").trim().slice(0, 20)}`;
            // Elements are tracked by identity, so two look-alike fields never read as one stop.
            const visited = ((
              window as unknown as { __loupeFocusSeen?: WeakSet<Element> }
            ).__loupeFocusSeen ??= new WeakSet<Element>());
            const repeat = visited.has(active);
            visited.add(active);
            return {
              repeat,
              path,
              outlineStyle: style.outlineStyle,
              outlineWidth: parseFloat(style.outlineWidth),
              boxShadow: style.boxShadow,
            };
          });
          if (!info) {
            const outside = await scope.evaluate(
              (root) =>
                !root.contains(document.activeElement) ||
                document.activeElement === document.body,
            );
            if (outside && focused > 0) break;
            if (outside && press > 3) break;
            continue;
          }
          if (info.repeat) break;
          focused += 1;
          // outline-style: auto is the browser's own focus ring, drawn with system colors and its own thickness.
          if (
            info.outlineStyle !== "auto" &&
            (info.outlineStyle === "none" || info.outlineWidth < 2)
          ) {
            findings.push({
              message: `focused outline ${info.outlineStyle} ${info.outlineWidth}px (need a style other than none and width >= 2px); box-shadow "${info.boxShadow.slice(0, 40)}" does not count`,
              element: info.path,
            });
          }
        }
        if (focused === 0)
          return {
            status: "not-applicable",
            reason: "Nothing in scope is keyboard focusable",
          };
        return done(findings);
      } finally {
        await page
          .evaluate(() => {
            delete (window as unknown as { __loupeFocusSeen?: unknown })
              .__loupeFocusSeen;
          })
          .catch(() => undefined);
        await page.emulateMedia({ forcedColors: null });
      }
    },
  },
  {
    id: "UI-219",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const mark = "data-loupe-text-spacing";
        // Consecutive text runs in reading order, for the "adjacent text boxes must not overlap" half of the rule.
        const runs: Text[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (
          let node = walker.nextNode();
          node && runs.length < 3000;
          node = walker.nextNode()
        ) {
          const parent = node.parentElement;
          if (
            (node.textContent ?? "").trim() &&
            parent &&
            !parent.closest("script, style, noscript") &&
            parent.checkVisibility()
          )
            runs.push(node as Text);
        }
        // Text scrolled or clipped out of its box is not on screen, so it cannot overlap anything.
        // The part of a line box that is painted: each clipping box around the text cuts it back to its own bounds, so
        // the tail of an ellipsised line that runs past its box overlaps nothing, because it is not drawn.
        type Visible = {
          left: number;
          right: number;
          top: number;
          bottom: number;
        };
        const visiblePart = (box: DOMRect, node: Text): Visible | null => {
          const part: Visible = {
            left: box.left,
            right: box.right,
            top: box.top,
            bottom: box.bottom,
          };
          for (
            let ancestor = node.parentElement;
            ancestor && ancestor !== root.parentElement;
            ancestor = ancestor.parentElement
          ) {
            const style = getComputedStyle(ancestor);
            if (style.overflowX === "visible" && style.overflowY === "visible")
              continue;
            const bounds = ancestor.getBoundingClientRect();
            part.left = Math.max(part.left, bounds.left);
            part.right = Math.min(part.right, bounds.right);
            part.top = Math.max(part.top, bounds.top);
            part.bottom = Math.min(part.bottom, bounds.bottom);
            if (part.right <= part.left || part.bottom <= part.top) return null;
          }
          return part;
        };
        const lineBoxes = (node: Text): Visible[] => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return Array.from(range.getClientRects())
            .filter((box) => box.width > 0 && box.height > 0)
            .map((box) => visiblePart(box, node))
            .filter((part): part is Visible => part !== null);
        };
        const overlapping = () => {
          const result = new Map<number, string>();
          let previous = runs[0] ? lineBoxes(runs[0]) : [];
          for (let index = 1; index < runs.length; index += 1) {
            const current = lineBoxes(runs[index]!);
            for (const first of previous) {
              const hit = current.find(
                (second) =>
                  Math.min(first.right, second.right) -
                    Math.max(first.left, second.left) >
                    2 &&
                  Math.min(first.bottom, second.bottom) -
                    Math.max(first.top, second.top) >
                    2,
              );
              if (hit) {
                result.set(
                  index,
                  `${Math.round(hit.right - hit.left)}x${Math.round(hit.bottom - hit.top)}`,
                );
                break;
              }
            }
            previous = current;
          }
          return result;
        };
        const overlapBefore = overlapping();
        // Overflow before the overrides. A clipping box that holds no text of its own (a carousel, a card grid) may
        // clip by design, so only growth caused by the spacing counts there; a box that clips its own words is held to the limit.
        const overflowBefore = new Map<Element, { x: number; y: number }>();
        for (const element of Array.from(
          root.querySelectorAll<HTMLElement>("*"),
        ))
          overflowBefore.set(element, {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight,
          });
        root.setAttribute(mark, "");
        const style = document.createElement("style");
        style.textContent = `[${mark}], [${mark}] * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } [${mark}] p { margin-bottom: 2em !important; }`;
        document.head.appendChild(style);
        try {
          const findings: { message: string; element: string }[] = [];
          let checked = 0;
          const controlSelector =
            'button, a[href], input, select, textarea, label, [role="button"], [role="link"]';
          for (const element of Array.from(
            root.querySelectorAll<HTMLElement>("*"),
          )) {
            if (!element.checkVisibility()) continue;
            const computed = getComputedStyle(element);
            const clipping =
              computed.overflowX !== "visible" ||
              computed.overflowY !== "visible";
            const hasOwnText = Array.from(element.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                (node.textContent ?? "").trim(),
            );
            if (!hasOwnText && !element.matches("input, select, textarea")) {
              if (!clipping || !(element.textContent ?? "").trim()) continue;
            }
            if (element.clientWidth <= 1 || element.clientHeight <= 1) continue;
            if (computed.textOverflow === "ellipsis") continue;
            // A line clamp truncates on purpose, at any text spacing.
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none") continue;
            checked += 1;
            if (!clipping && !element.matches(controlSelector)) continue;
            const horizontal = element.scrollWidth - element.clientWidth;
            const vertical = element.scrollHeight - element.clientHeight;
            const isField = element.matches("input, select, textarea");
            const before = overflowBefore.get(element) ?? { x: 0, y: 0 };
            // A field's value scrolls inside its box, so a long value is not clipping; a box that holds only child
            // elements is judged by what the spacing added.
            const grewX = horizontal > before.x + 1;
            const grewY = vertical > before.y + 1;
            const literal = hasOwnText && !isField;
            const scrolls = (axis: string) =>
              axis === "auto" || axis === "scroll";
            if (
              horizontal > 1 &&
              !scrolls(computed.overflowX) &&
              !isField &&
              (literal || grewX)
            ) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`,
              });
            } else if (
              vertical > 1 &&
              !scrolls(computed.overflowY) &&
              clipping &&
              (literal || grewY)
            ) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`,
              });
            }
          }
          if (runs.length > 1) checked += 1;
          for (const [index, size] of overlapping()) {
            if (overlapBefore.has(index)) continue;
            const clip = (node: Text) =>
              (node.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
            findings.push({
              message: `text "${clip(runs[index - 1]!)}" and "${clip(runs[index]!)}" overlap by ${size}px after the spacing overrides (limit: no overlap)`,
              element:
                runs[index]!.parentElement?.tagName.toLowerCase() ?? "text",
            });
          }
          return { findings, checked };
        } finally {
          style.remove();
          root.removeAttribute(mark);
        }
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or controls with content in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-220",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after rotating",
        };
      const measure = async () => {
        await nextFrames(page);
        return scope.evaluate((root) => {
          const main = document.querySelector<HTMLElement>(
            'main, [role="main"]',
          );
          const rect = main?.getBoundingClientRect();
          const text = (root as HTMLElement).innerText ?? "";
          return {
            hasMain: !!main,
            mainWidth: rect?.width ?? 0,
            mainHeight: rect?.height ?? 0,
            text,
            length: text.replace(/\s+/g, " ").trim().length,
          };
        });
      };
      try {
        await page.setViewportSize({ width: 375, height: 812 });
        const portrait = await measure();
        await page.setViewportSize({ width: 812, height: 375 });
        const landscape = await measure();
        const findings: Finding[] = [];
        if (
          landscape.hasMain &&
          (landscape.mainWidth <= 0 || landscape.mainHeight <= 0)
        ) {
          findings.push({
            message: `main landmark is ${Math.round(landscape.mainWidth)}x${Math.round(landscape.mainHeight)} at 812x375`,
            element: "main",
          });
        }
        const match = landscape.text.match(
          /rotate (your )?(device|phone|screen)/i,
        );
        if (match)
          findings.push({
            message: `landscape text contains "${match[0]}"`,
            element: "body",
          });
        if (portrait.length > 0) {
          const drop =
            Math.abs(landscape.length - portrait.length) / portrait.length;
          if (drop > 0.1)
            findings.push({
              message: `landscape text length ${landscape.length} differs from portrait ${portrait.length} by ${(drop * 100).toFixed(0)}% (limit 10%)`,
              element: "body",
            });
        }
        if (
          portrait.length === 0 &&
          landscape.length === 0 &&
          !landscape.hasMain
        )
          return {
            status: "not-applicable",
            reason: "No text or main landmark to compare across orientations",
          };
        return done(findings);
      } finally {
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-221",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The rule reads the document's own scrollWidth at a 320px viewport; the specimen is a phone mock inside the 1280px specimens page, so the document-level measurement does not reflect the stage.",
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 320px reflow",
        };
      await page.setViewportSize({ width: 320, height: 640 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const doc = document.documentElement;
          const wide = doc.scrollWidth > doc.clientWidth;
          const offenders = wide
            ? Array.from(root.querySelectorAll<HTMLElement>("*"))
                .filter(
                  (element) =>
                    element.checkVisibility() &&
                    element.getBoundingClientRect().right > doc.clientWidth + 1,
                )
                .filter((element) => {
                  let node = element.parentElement;
                  while (node && node !== doc) {
                    const overflow = getComputedStyle(node).overflowX;
                    if (overflow !== "visible") return false;
                    node = node.parentElement;
                  }
                  return true;
                })
                .slice(0, 5)
                .map(
                  (element) =>
                    `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""} right ${Math.round(element.getBoundingClientRect().right)}`,
                )
            : [];
          return {
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            offenders,
          };
        });
        if (result.scrollWidth <= result.clientWidth) return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `documentElement scrollWidth ${result.scrollWidth} > clientWidth ${result.clientWidth} at 320px${result.offenders.length ? `; overflowing: ${result.offenders.join(", ")}` : ""}`,
              element: "html",
            },
          ],
        };
      } finally {
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-222",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "color-scheme is declared on the document root or a meta tag, which the specimens page cannot vary per stage, and the specimen's fake dark select is a styled span rather than a native control.",
    },
    async run({ page }) {
      await page.emulateMedia({ colorScheme: "dark" });
      try {
        await nextFrames(page);
        const result = await page.evaluate(() => {
          const parse = (value: string) => {
            const match = value.match(/rgba?\(([^)]+)\)/);
            if (!match) return null;
            const parts = (match[1] ?? "")
              .split(/[,\s/]+/)
              .filter(Boolean)
              .map(Number);
            return {
              r: parts[0] ?? 0,
              g: parts[1] ?? 0,
              b: parts[2] ?? 0,
              a: parts[3] ?? 1,
            };
          };
          const channel = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          let color = null as ReturnType<typeof parse>;
          // Outermost opaque background wins: the root, then the body, then wrappers down to what sits mid-screen.
          const chain: Element[] = [document.documentElement, document.body];
          for (
            let node: Element | null = document.elementFromPoint(
              innerWidth / 2,
              innerHeight / 2,
            );
            node && node !== document.body && node !== document.documentElement;
            node = node.parentElement
          )
            chain.splice(2, 0, node);
          for (const element of chain) {
            const candidate = parse(getComputedStyle(element).backgroundColor);
            if (candidate && candidate.a > 0.9) {
              color = candidate;
              break;
            }
          }
          const luminance = color
            ? 0.2126 * channel(color.r) +
              0.7152 * channel(color.g) +
              0.0722 * channel(color.b)
            : 1;
          // The root element only: the viewport scrollbar and the page canvas follow it, not the body.
          const declared = getComputedStyle(
            document.documentElement,
          ).colorScheme;
          const meta = Array.from(
            document.querySelectorAll<HTMLMetaElement>(
              'meta[name="color-scheme"]',
            ),
          )
            .map((element) => element.content)
            .join(" ");
          return {
            dark: !!color && luminance < 0.2,
            luminance,
            declared,
            meta,
          };
        });
        if (!result.dark)
          return {
            status: "not-applicable",
            reason: `Page has no dark appearance under prefers-color-scheme: dark (background luminance ${result.luminance.toFixed(2)})`,
          };
        if (/dark/i.test(result.declared) || /dark/i.test(result.meta))
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `dark page declares color-scheme "${result.declared}" and meta "${result.meta}", neither contains "dark"`,
              element: "html",
            },
          ],
        };
      } finally {
        await page.emulateMedia({ colorScheme: null });
      }
    },
  },
  {
    id: "UI-223",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const elements = Array.from(root.querySelectorAll<HTMLElement>("*"));
        // The height CSS declares for an element, read from inline style and same-origin rules (the last match wins).
        // Walk the rules once, so a large page costs one pass over its stylesheets rather than one per element.
        const fixedByRule = new Set<Element>();
        const visit = (rules: CSSRuleList) => {
          for (const rule of Array.from(rules)) {
            if (rule instanceof CSSStyleRule) {
              if (!rule.style.height) continue;
              let matches: Element[];
              try {
                matches = Array.from(root.querySelectorAll(rule.selectorText));
              } catch {
                continue; // An unparseable selector cannot match.
              }
              const fixed = /^[\d.]+px$/.test(rule.style.height);
              for (const match of matches)
                if (fixed) fixedByRule.add(match);
                else fixedByRule.delete(match);
            } else if (
              rule instanceof CSSMediaRule
                ? matchMedia(rule.conditionText).matches
                : "cssRules" in rule
            ) {
              visit((rule as CSSGroupingRule).cssRules);
            }
          }
        };
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            visit(sheet.cssRules);
          } catch {
            // A cross-origin stylesheet cannot be read.
          }
        }
        const declaredFixed = (element: HTMLElement) =>
          element.style.height
            ? /^[\d.]+px$/.test(element.style.height)
            : fixedByRule.has(element);
        const reads = elements.map((element) => ({
          element,
          size: parseFloat(getComputedStyle(element).fontSize),
          inline: element.style.getPropertyValue("font-size"),
          priority: element.style.getPropertyPriority("font-size"),
          height: element.getBoundingClientRect().height,
          declaredFixed: declaredFixed(element),
          before: {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight,
          },
        }));
        for (const read of reads)
          read.element.style.setProperty(
            "font-size",
            `${read.size * 2}px`,
            "important",
          );
        try {
          const findings: { message: string; element: string }[] = [];
          let checked = 0;
          for (const read of reads) {
            const element = read.element;
            if (!element.checkVisibility()) continue;
            const computed = getComputedStyle(element);
            const hasOwnText = Array.from(element.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                (node.textContent ?? "").trim(),
            );
            const clips =
              ["hidden", "clip"].includes(computed.overflowX) ||
              ["hidden", "clip"].includes(computed.overflowY);
            // A fixed height is one CSS declares; a box whose height merely failed to grow may be stretched by a
            // flex or grid parent, so that fallback is only trusted outside flex and grid layouts.
            const parentDisplay = element.parentElement
              ? getComputedStyle(element.parentElement).display
              : "block";
            const fixedHeight =
              hasOwnText &&
              computed.overflowY === "visible" &&
              (read.declaredFixed ||
                (!/flex|grid/.test(parentDisplay) &&
                  element.getBoundingClientRect().height <= read.height + 1));
            if (!clips && !fixedHeight) continue;
            // A line clamp truncates on purpose, at any text size.
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none") continue;
            if (
              !(element.textContent ?? "").trim() ||
              element.clientHeight <= 1
            )
              continue;
            checked += 1;
            const name = `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`;
            // A box holding only child elements (a carousel, a card grid) may clip by design, so it is judged by
            // growth caused by the larger text; a box that clips its own words is held to the limit.
            const grewY =
              element.scrollHeight - element.clientHeight > read.before.y + 1;
            const grewX =
              element.scrollWidth - element.clientWidth > read.before.x + 1;
            if (
              element.scrollHeight > element.clientHeight + 1 &&
              (clips || fixedHeight) &&
              (hasOwnText || grewY)
            ) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 at 2x text size`,
                element: name,
              });
            } else if (
              clips &&
              element.scrollWidth > element.clientWidth + 1 &&
              computed.textOverflow !== "ellipsis" &&
              (hasOwnText || grewX)
            ) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 at 2x text size`,
                element: name,
              });
            }
          }
          return { findings, checked };
        } finally {
          for (const read of reads) {
            if (read.inline)
              read.element.style.setProperty(
                "font-size",
                read.inline,
                read.priority,
              );
            else read.element.style.removeProperty("font-size");
          }
        }
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or fixed-height text rows in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-265",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The catalog picture is taken with motion allowed and every animation finished, so a live entry animation would look the same on both stages; the specimen draws the result instead, and the page pair holds the real animation.",
    },
    async run({ page, scope }) {
      /** Jumps finite animations to their end, then reads the opacity each element ends up with through its ancestors. */
      const read = (phase: "before" | "after") =>
        scope.evaluate(async (root, which) => {
          for (const animation of root.getAnimations({ subtree: true })) {
            try {
              animation.finish();
            } catch {
              // An infinite animation has no end to jump to.
            }
          }
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          const effective = (element: Element) => {
            let opacity = 1;
            for (
              let node: Element | null = element;
              node;
              node = node.parentElement
            )
              opacity *= parseFloat(getComputedStyle(node).opacity);
            return opacity;
          };
          const label = (element: Element) =>
            `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${
              typeof element.className === "string" && element.className
                ? `.${element.className.trim().split(/\s+/).join(".")}`
                : ""
            }`;
          if (which === "before") {
            let marked = 0;
            for (const element of root.querySelectorAll<HTMLElement>("*")) {
              if (marked >= 2000) break;
              if (element.closest("script, style, template")) continue;
              const holdsContent =
                element.matches("img, svg, canvas, video, picture") ||
                [...element.childNodes].some(
                  (child) =>
                    child.nodeType === Node.TEXT_NODE &&
                    (child.textContent ?? "").trim() !== "",
                );
              if (
                !holdsContent ||
                !element.checkVisibility({ visibilityProperty: true })
              )
                continue;
              if (effective(element) <= 0.01) continue;
              element.setAttribute("data-loupe-shown", "");
              marked++;
            }
            return { seen: marked, gone: [] as string[] };
          }
          // Report the element that is itself at opacity 0, once, rather than every piece of text inside it.
          const culprits = new Set<Element>();
          const shown = [...root.querySelectorAll("[data-loupe-shown]")];
          for (const element of shown) {
            element.removeAttribute("data-loupe-shown");
            if (!element.isConnected || effective(element) > 0.01) continue;
            for (
              let node: Element | null = element;
              node;
              node = node.parentElement
            )
              if (parseFloat(getComputedStyle(node).opacity) <= 0.01) {
                culprits.add(node);
                break;
              }
          }
          return { seen: shown.length, gone: [...culprits].map(label) };
        }, phase);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      try {
        const before = await read("before");
        await page.emulateMedia({ reducedMotion: "reduce" });
        const after = await read("after");
        if (before.seen === 0)
          return {
            status: "not-applicable",
            reason: "No visible text or images in scope.",
          };
        return done(
          after.gone.map((element) => ({
            message:
              "opacity is above 0 with no motion preference and 0 under prefers-reduced-motion: reduce, so its content never appears",
            element,
          })),
        );
      } finally {
        await page.emulateMedia({ reducedMotion: null });
        await scope
          .evaluate((root) => {
            for (const element of root.querySelectorAll("[data-loupe-shown]"))
              element.removeAttribute("data-loupe-shown");
          })
          .catch(() => undefined);
      }
    },
  },
];
