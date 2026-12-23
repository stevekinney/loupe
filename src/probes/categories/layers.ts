import type { Locator, Page } from "playwright";
import {
  installPagerCheck,
  type PagerCheck,
  removePagerCheck,
  type ScrollbarCheck,
} from "../pager";
import {
  installOpenCheck,
  type OpenCheckWindow,
  removeOpenCheck,
  withOpenCheck,
} from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

type Raw = { message: string; element?: string };

/** How much page time a freshly loaded copy gets for timer-driven rendering before it is measured. */
const LATE_RENDER_MILLISECONDS = 400;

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

/**
 * Waits until the page has stopped changing on its own: finite animations and transitions have finished and two
 * frames have painted. An event-based stand-in for a fixed sleep. Infinite animations are not waited on.
 */
const settle = (target: Page) =>
  target.evaluate(async () => {
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.timeline instanceof DocumentTimeline &&
            animation.playState === "running" && animation.playbackRate !== 0 &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime),
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    );
    await frame();
    await frame();
  });

/**
 * Opens the page's current URL in a second Chromium whose scrollbars take layout space: the rule's own
 * launch (ignoreDefaultArgs --hide-scrollbars, no overlay scrollbars). A headless browser hides its
 * scrollbars by default, so the shared one can never show the shift. Returns null when this page has no
 * browser to launch another from, or the second browser cannot start.
 */
async function withVisibleScrollbars<T>(
  page: Page,
  work: (launched: Page) => Promise<T>,
  replay?: (target: Page) => Promise<string | undefined>,
): Promise<T | null> {
  const type = page.context().browser()?.browserType();
  if (!type) return null;
  const storageState = await page
    .context()
    .storageState()
    .catch(() => undefined);
  const browser = await type
    .launch({
      headless: true,
      ignoreDefaultArgs: ["--hide-scrollbars"],
      args: ["--disable-features=OverlayScrollbar,FluentOverlayScrollbar"],
    })
    .catch(() => null);
  if (!browser) return null;
  try {
    const context = await browser.newContext({
      storageState,
      viewport: page.viewportSize() ?? { width: 1280, height: 900 },
    });
    if (replay) {
      const launched = await context.newPage();
      if (await replay(launched)) return null;
      await settle(launched);
      return await work(launched);
    }
    // The copy's timers run on a controlled clock, so what the page schedules after load (late-rendered content,
    // a delayed scroll lock) fires on demand instead of needing a real wait.
    await context.clock.install();
    const launched = await context.newPage();
    // Requests still in flight (a list fetched after load) are waited on by event, for at most two seconds.
    let inFlight = 0;
    let drained: (() => void) | null = null;
    const finished = () => {
      inFlight -= 1;
      if (inFlight <= 0) drained?.();
    };
    launched.on("request", () => (inFlight += 1));
    launched.on("requestfinished", finished);
    launched.on("requestfailed", finished);
    await launched.goto(page.url(), { waitUntil: "load" });
    await launched.clock.runFor(LATE_RENDER_MILLISECONDS);
    if (inFlight > 0) {
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        drained = resolve;
        giveUp = setTimeout(resolve, 2000);
      });
      clearTimeout(giveUp);
    }
    await settle(launched);
    return await work(launched);
  } catch {
    return null;
  } finally {
    // Shutting a browser down can take seconds on a busy machine and nothing reads it afterwards, so the probe
    // does not wait for it: the process finishes closing on its own.
    void browser.close().catch(() => undefined);
  }
}

/**
 * Runs in the page. Finds a large region that hides its overflow, was scrolled all the same by a script or by focus,
 * and now cuts text or a control off at its starting edge. `overflow: hidden` draws no scrollbar and ignores the
 * wheel, so nobody can bring that content back; `overflow: clip` has no scroll offset and can't get here.
 */
function checkHiddenOffsets(root: Element): { findings: Raw[]; seen: number } {
  const findings: Raw[] = [];
  let seen = 0;
  const shown = (element: Element) =>
    (element as HTMLElement).checkVisibility({
      visibilityProperty: true,
      opacityProperty: true,
    });
  const viewport = document.scrollingElement ?? document.documentElement;
  const htmlStyle = getComputedStyle(document.documentElement);
  const viewportStyle =
    htmlStyle.overflowX === "visible" && htmlStyle.overflowY === "visible"
      ? getComputedStyle(document.body)
      : htmlStyle;
  const propagated = viewportStyle !== htmlStyle;
  // An open modal stops what is behind it from scrolling, and gives the scroll back when it closes. A page also locks
  // its own scroll under an open menu or drawer, which a script can mark in fewer ways.
  const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
  const modals = [
    ...document.querySelectorAll("dialog:modal, [aria-modal=true]"),
  ].filter((layer) => isOpen?.(layer));
  const lockMarked = document.querySelector("[data-scroll-locked]") !== null;
  const layerOpen =
    [
      ...document.querySelectorAll(
        "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [popover]:popover-open",
      ),
    ].some((layer) => isOpen?.(layer)) ||
    [...document.querySelectorAll("[aria-expanded=true]")].some(shown);
  const isLocked = (region: Element) =>
    lockMarked ||
    modals.some((modal) => !modal.contains(region)) ||
    (region === viewport && layerOpen);
  const { __loupePager: isPager, __loupeScrollbar: hasOwnScrollbar } =
    window as Window & {
      __loupePager?: PagerCheck;
      __loupeScrollbar?: ScrollbarCheck;
    };
  /** A region that something on the page moves on purpose: a carousel, a pager, a drag surface, a custom scrollbar. */
  const movedOnPurpose = (region: HTMLElement) => {
    const style = getComputedStyle(region);
    if (style.scrollSnapType !== "none") return true;
    if (/grab|move|all-scroll/.test(style.cursor)) return true;
    if (region.closest("[aria-roledescription], [contenteditable]"))
      return true;
    if (hasOwnScrollbar?.(region)) return true;
    return isPager?.(region, false) ?? false;
  };
  /** Columns of one width side by side are slides or a board, which a script pages through. */
  const isStrip = (region: Element) => {
    const drawn = (element: Element) =>
      [...element.children].filter(
        (child) => child.getClientRects().length > 0,
      );
    let items = drawn(region);
    while (items.length === 1) items = drawn(items[0]!);
    const boxes = items.map((item) => item.getBoundingClientRect());
    return (
      boxes.length > 1 &&
      boxes.every(
        (box) =>
          Math.abs(box.width - boxes[0]!.width) <= 1 &&
          Math.abs(box.top - boxes[0]!.top) <= 1,
      )
    );
  };
  // The scope can be the page's body or a region found again below, and each region is judged once.
  for (const region of new Set([
    viewport as HTMLElement,
    ...(root === document.body ? [] : [root as HTMLElement]),
    ...document.body.querySelectorAll<HTMLElement>("*"),
    ...(propagated || viewport === document.body ? [] : [document.body]),
  ])) {
    const whole = region === viewport;
    if (!whole && region !== document.body && !root.contains(region)) continue;
    if (region.matches("textarea, input, select")) continue;
    const style = whole ? viewportStyle : getComputedStyle(region);
    for (const axis of ["y", "x"] as const) {
      const overflow = axis === "y" ? style.overflowY : style.overflowX;
      if (overflow !== "hidden" && overflow !== "clip") continue;
      // A log's tail, a ticker or a tab strip is small. This is about the region that holds the page.
      const tall = region.clientHeight >= innerHeight / 2;
      const wide = region.clientWidth >= innerWidth / 2;
      if (!tall || (axis === "x" && !wide) || !shown(region)) continue;
      seen++;
      const offset = axis === "y" ? region.scrollTop : region.scrollLeft;
      if (Math.abs(offset) < 1) continue;
      const size = axis === "y" ? region.clientHeight : region.clientWidth;
      const range =
        (axis === "y" ? region.scrollHeight : region.scrollWidth) - size;
      // A list or a pager that a script moves has at least half a view more to show.
      if (range >= size / 2) continue;
      if (isLocked(region) || movedOnPurpose(region)) continue;
      if (axis === "x" && isStrip(region)) continue;
      const box = region.getBoundingClientRect();
      // A transform changes the size the region is drawn at, but not its client sizes or its scroll offset.
      const drawn = whole
        ? 1
        : axis === "y"
          ? box.height / (region.offsetHeight || box.height || 1)
          : box.width / (region.offsetWidth || box.width || 1);
      const scale = Math.abs(drawn - 1) < 0.01 ? 1 : drawn;
      const fromEnd = axis === "x" && style.direction === "rtl";
      const edge = whole
        ? fromEnd
          ? innerWidth
          : 0
        : axis === "y"
          ? box.top + region.clientTop * scale
          : fromEnd
            ? box.left + (region.clientLeft + region.clientWidth) * scale
            : box.left + region.clientLeft * scale;
      /** How far `rect` sticks out past the starting edge, once every box between it and the region has clipped it. */
      const hiddenPart = (rect: DOMRect, owner: Element) => {
        let { top, bottom, left, right } = rect;
        // A Range may exceed its first line box in a tall font. That overhang
        // already existed before scrolling. Count the newly clipped line, but
        // keep ignoring text whose whole block started outside the region.
        if (axis === "y" && owner !== region && getComputedStyle(owner).display === "block") {
          top = Math.max(top, owner.getBoundingClientRect().top);
        }
        for (
          let element: Element | null = owner;
          element && element !== region;
          element = element.parentElement
        ) {
          const own = getComputedStyle(element);
          // Pinned content stays put while the region moves.
          if (/fixed|sticky/.test(own.position)) return 0;
          if (own.overflowX === "visible" && own.overflowY === "visible")
            continue;
          const clip = element.getBoundingClientRect();
          top = Math.max(top, clip.top);
          bottom = Math.min(bottom, clip.bottom);
          left = Math.max(left, clip.left);
          right = Math.min(right, clip.right);
        }
        if (bottom - top <= 2 || right - left <= 2) return 0;
        const past =
          axis === "y" ? edge - top : fromEnd ? right - edge : edge - left;
        // Content placed outside the region on purpose, such as a skip link, was not visible before the scroll either.
        return past - Math.abs(offset) * scale > 1 ? 0 : past;
      };
      let cut: { text: string; past: number } | null = null;
      const walker = document.createTreeWalker(
        region,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      );
      for (
        let node = walker.nextNode();
        node && !cut;
        node = walker.nextNode()
      ) {
        const control = node instanceof Element ? node : null;
        const owner = control ?? node.parentElement;
        if (
          !owner ||
          // The page itself is looked at for any scope, but only what the scope lost to it counts.
          !root.contains(owner) ||
          (control && !control.matches("button, input, select, textarea"))
        )
          continue;
        if (!control && !node.textContent?.trim()) continue;
        if (!shown(owner) || owner.closest("[aria-hidden=true], script, style"))
          continue;
        let rects: DOMRect[];
        if (control) rects = [control.getBoundingClientRect()];
        else {
          const range = document.createRange();
          range.selectNodeContents(node);
          rects = [...range.getClientRects()];
        }
        for (const rect of rects) {
          const past = hiddenPart(rect, owner);
          if (past <= 1) continue;
          const text = (
            owner.textContent ||
            owner.getAttribute("aria-label") ||
            owner.tagName.toLowerCase()
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 40);
          cut = { text, past };
          break;
        }
      }
      if (!cut) continue;
      findings.push({
        message: `overflow is hidden but the region is scrolled ${Math.round(Math.abs(offset))}px ${axis === "y" ? "down" : "sideways"}, which cuts ${Math.round(cut.past)}px off "${cut.text}" at its edge; it has no scrollbar to bring that back`,
        element: whole
          ? "html"
          : `${region.tagName.toLowerCase()}${region.id ? `#${region.id}` : ""}${region.getAttribute("class") ? `.${region.getAttribute("class")!.trim().split(/\s+/).join(".")}` : ""}`,
      });
    }
  }
  return { findings, seen };
}

function verdict(findings: Raw[], seen: number, noun: string): ProbeResult {
  if (findings.length > 0) {
    return { status: "fail", findings: findings as Finding[] };
  }
  return seen === 0
    ? { status: "not-applicable", reason: `No ${noun} in scope.` }
    : { status: "pass" };
}

export const probes: Probe[] = [
  {
    id: "UI-224",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const out = await withOpenCheck(page, () =>
        scope.evaluate(async (root) => {
          const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
          const findings: { message: string; element: string }[] = [];
          const settle = () =>
            new Promise<void>((resolve) => setTimeout(resolve, 150));
          // Open the menus the page offers behind a trigger.
          const selector = "[aria-haspopup]:not([aria-haspopup=false]):not([aria-haspopup=dialog])";
          const visible = (element: Element) =>
            (element as HTMLElement).checkVisibility?.({
              checkVisibilityCSS: true,
            }) ?? true;
          let seen = 0;
          const openMenus = () => [...root.querySelectorAll<HTMLElement>(
            "[role=menu], [role=listbox], [popover]",
          )].filter((menu) => isOpen?.(menu));
          const inspect = () => {
            const menus = new Set(openMenus());
            // A menu with no ARIA: a floating, positioned list of two or more sibling items.
            for (const element of root.querySelectorAll<HTMLElement>("*")) {
              const position = getComputedStyle(element).position;
              if (position !== "absolute" && position !== "fixed") continue;
              if (!visible(element)) continue;
              const children = [...element.children].filter(
                (child) => (child.textContent ?? "").trim() !== "",
              );
              if (
                children.length >= 2 &&
                children.every(
                  (child) => child.tagName === children[0]?.tagName,
                ) &&
                children.every(
                  (child) => (child.textContent ?? "").trim().length < 40,
                )
              ) {
                menus.add(element);
              }
            }
            for (const menu of menus) {
              const items = [
                ...menu.querySelectorAll<HTMLElement>(
                  "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]",
                ),
              ];
              const targets =
                items.length > 0 ? items : ([...menu.children] as HTMLElement[]);
              for (const item of targets) {
                const rect = item.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0) continue;
                const x = rect.left + rect.width / 2;
                const y = rect.top + rect.height / 2;
                if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
                  continue;
                // An item cut off by a clipping ancestor is clipped, not layered under something.
                let clipped = false;
                for (
                  let ancestor = item.parentElement;
                  ancestor && ancestor !== document.body;
                  ancestor = ancestor.parentElement
                ) {
                  const ancestorStyle = getComputedStyle(ancestor);
                  if (
                    ancestorStyle.overflowX === "visible" &&
                    ancestorStyle.overflowY === "visible"
                  )
                    continue;
                  const box = ancestor.getBoundingClientRect();
                  if (
                    (ancestorStyle.overflowX !== "visible" && (x < box.left + ancestor.clientLeft || x >= box.left + ancestor.clientLeft + ancestor.clientWidth)) ||
                    (ancestorStyle.overflowY !== "visible" && (y < box.top + ancestor.clientTop || y >= box.top + ancestor.clientTop + ancestor.clientHeight))
                  ) {
                    clipped = true;
                    break;
                  }
                }
                if (clipped) continue;
                seen++;
                const hit = document.elementFromPoint(x, y);
                if (!hit || !menu.contains(hit)) {
                  const name = hit
                    ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}`
                    : "nothing";
                  findings.push({
                    message: `menu item "${(item.textContent ?? "").trim().slice(0, 30)}" center (${Math.round(x)}, ${Math.round(y)}) hit-tests to ${name}, not the menu`,
                    element: item.tagName.toLowerCase(),
                  });
                }
              }
            }
          };
          inspect();
          const visited = new Set<HTMLElement>();
          const walk = async (container: Element) => {
            for (const trigger of container.querySelectorAll<HTMLElement>(selector)) {
              if (visited.has(trigger) || !visible(trigger)) continue;
              visited.add(trigger);
              const alreadyOpen = trigger.getAttribute("aria-expanded") === "true";
              const before = new Set(openMenus());
              if (!alreadyOpen) {
                trigger.click();
                await settle();
                inspect();
              }
              const id = trigger.getAttribute("aria-controls");
              const owned = id ? document.getElementById(id) : null;
              const menus = owned ? [owned] : openMenus().filter((menu) => !before.has(menu));
              for (const menu of menus) if (menu !== container) await walk(menu);
              if (!alreadyOpen && trigger.getAttribute("aria-expanded") === "true") trigger.click();
            }
          };
          await walk(root);
          return { findings, seen };
        }),
      );
      return verdict(out.findings, out.seen, "open menu or dropdown");
    },
  },
  {
    id: "UI-225",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed control replaces the position:fixed widget with a position:absolute one, so it contains no fixed element and the probe correctly returns not-applicable there instead of pass.",
    },
    async run({ page, scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        const fixed: { element: HTMLElement; top: number; left: number }[] = [];
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          if (getComputedStyle(element).position !== "fixed") continue;
          // A closed tooltip draws nothing here, and many move to the page body when they open.
          if (element.matches("[role=tooltip]") && !element.checkVisibility()) continue;
          const rect = element.getBoundingClientRect();
          fixed.push({ element, top: rect.top, left: rect.left });
          const bad: string[] = [];
          for (
            let ancestor = element.parentElement;
            ancestor;
            ancestor = ancestor.parentElement
          ) {
            const style = getComputedStyle(ancestor);
            const reasons: string[] = [];
            if (style.transform !== "none")
              reasons.push(`transform ${style.transform.slice(0, 24)}`);
            if (style.filter !== "none") reasons.push(`filter ${style.filter}`);
            if (style.backdropFilter && style.backdropFilter !== "none")
              reasons.push(`backdrop-filter ${style.backdropFilter}`);
            if (style.perspective !== "none")
              reasons.push(`perspective ${style.perspective}`);
            if (/paint|layout|strict|content/.test(style.contain))
              reasons.push(`contain ${style.contain}`);
            if (/transform|filter|perspective/.test(style.willChange))
              reasons.push(`will-change ${style.willChange}`);
            if (reasons.length > 0) {
              bad.push(
                `<${ancestor.tagName.toLowerCase()}> ${reasons.join(", ")}`,
              );
            }
          }
          if (bad.length > 0) {
            findings.push({
              message: `position:fixed element sits under an ancestor that becomes its containing block: ${bad.join("; ")}`,
              element: element.tagName.toLowerCase(),
            });
          }
        }
        return {
          findings,
          seen: fixed.length,
          positions: fixed.map(({ top, left }) => ({ top, left })),
        };
      });
      if (out.seen > 0) {
        const range = await page.evaluate(
          () => document.documentElement.scrollHeight - innerHeight,
        );
        if (range > 100) {
          const original = await page.evaluate(() => scrollY);
          try {
            await page.evaluate(() =>
              scrollTo({ top: 600, behavior: "instant" }),
            );
            const after = await scope.evaluate((root) =>
              [...root.querySelectorAll<HTMLElement>("*")]
                .filter(
                  (element) => getComputedStyle(element).position === "fixed" &&
                    !(element.matches("[role=tooltip]") && !element.checkVisibility()),
                )
                .map((element) => {
                  const rect = element.getBoundingClientRect();
                  return { top: rect.top, left: rect.left };
                }),
            );
            const scrolled = await page.evaluate(() => scrollY);
            after.forEach((position, index) => {
              const before = out.positions[index];
              if (!before) return;
              const dy = Math.abs(position.top - before.top);
              const dx = Math.abs(position.left - before.left);
              if (dy > 1 || dx > 1) {
                out.findings.push({
                  message: `fixed element moved ${dy.toFixed(1)}px vertically and ${dx.toFixed(1)}px horizontally after scrolling to ${scrolled}px, limit 1px`,
                  element: "position:fixed",
                });
              }
            });
          } finally {
            await page.evaluate(
              (y) => scrollTo({ top: y, behavior: "instant" }),
              original,
            );
          }
        }
      }
      return verdict(out.findings, out.seen, "position:fixed element");
    },
  },
  {
    id: "UI-226",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The check needs classic scrollbars that take layout space (Chromium launched without --hide-scrollbars) and a whole page that changes between non-scrolling and scrolling; the specimen fakes the bar with a padding difference on two boxes, and the harness runs headless with hidden scrollbars.",
    },
    async run({ page, replay }) {
      // Overriding a modal's scroll lock with overflow:scroll creates a state
      // that cannot occur: both the lock compensation and scrollbar are present.
      // Compare the real locked and unlocked layouts in a disposable copy.
      const locked = () => !!document.querySelector("dialog:modal") &&
        [document.documentElement, document.body].some(node => ["hidden", "clip"].includes(getComputedStyle(node).overflowY));
      if (await page.evaluate(locked)) {
        const frame = () => {
          const main = document.querySelector('main, [role="main"]');
          if (!main) return null;
          const { left, width } = main.getBoundingClientRect();
          return { left, width };
        };
        const shift = await withVisibleScrollbars(page, async (copy) => {
          if (!await copy.evaluate(locked)) return null;
          const before = await copy.evaluate(frame);
          await copy.keyboard.press("Escape");
          await settle(copy);
          if (await copy.evaluate(locked) || await copy.locator("dialog:modal").count()) return null;
          const after = await copy.evaluate(frame);
          if (!before || !after) return null;
          return Math.max(Math.abs(before.left - after.left), Math.abs(before.width - after.width));
        }, replay);
        if (shift === null) return { status: "not-verified", reason: "Could not reproduce and release the modal scroll lock with classic scrollbars." };
        return shift > 0.5
          ? { status: "fail", findings: [{ element: "main", message: `Closing the modal shifts the main content by ${shift.toFixed(1)}px (limit 0.5px).` }] }
          : { status: "pass" };
      }
      const measureShift = async () => {
        const root = document.documentElement;
        const gutter = getComputedStyle(root).scrollbarGutter;
        const main =
          document.querySelector<HTMLElement>("main, [role=main]") ??
          [...document.body.children]
            .filter(
              (child): child is HTMLElement => child instanceof HTMLElement,
            )
            .sort(
              (a, b) =>
                b.getBoundingClientRect().width -
                a.getBoundingClientRect().width,
            )[0] ??
          null;
        if (!main) return { kind: "none" as const };
        const frame = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        // overflow-y: scroll on the viewport (the root, or the body when the root is visible) keeps the bar on
        // permanently, which is the other standard fix for the jump.
        const viewportOverflow =
          getComputedStyle(root).overflowY !== "visible"
            ? getComputedStyle(root).overflowY
            : getComputedStyle(document.body).overflowY;
        const ancestors: HTMLElement[] = [];
        for (let ancestor = main.parentElement; ancestor && ancestor !== root; ancestor = ancestor.parentElement) ancestors.push(ancestor);
        const lockedShell = root.scrollHeight <= root.clientHeight + 1 && ancestors.some((ancestor) => ["hidden", "clip"].includes(getComputedStyle(ancestor).overflowY) && ancestor.getBoundingClientRect().height > 0);
        if (viewportOverflow === "hidden" || viewportOverflow === "clip" || lockedShell) {
          const containers = [main, ...main.querySelectorAll<HTMLElement>("*"), ...ancestors].filter((element) => {
            const overflow = getComputedStyle(element).overflowY;
            return element.checkVisibility() && (overflow === "scroll" || overflow === "auto");
          });
          if (!containers.length) return { kind: "no-scroll" as const };
          let result: { kind: "measured"; gutter: string; quiet: { clientWidth: number; left: number; width: number }; scrolling: { clientWidth: number; left: number; width: number }; barWidth: number } | undefined;
          let reserved = false;
          let unreadable = false;
          for (const container of containers) {
            const style = getComputedStyle(container);
            if (style.overflowY === "scroll" || style.scrollbarGutter.startsWith("stable")) { reserved = true; continue; }
            // A short auto container may grow with its contents, or remain
            // constrained and acquire a bar. Test that distinction in one
            // synchronous layout, then remove the temporary content.
            if (container.scrollHeight <= container.clientHeight) {
              const height = container.clientHeight;
              const growth = document.createElement("div");
              const horizontal = style.display === "flex" && style.flexDirection.startsWith("row") && style.flexWrap === "nowrap";
              const sample = container.firstElementChild;
              if (horizontal && !sample) { unreadable = true; continue; }
              const sampleBox = sample?.getBoundingClientRect();
              growth.style.cssText = horizontal && sampleBox
                ? `display:block;visibility:hidden;pointer-events:none;width:${sampleBox.width}px;height:${sampleBox.height}px;flex:${getComputedStyle(sample!).flex}`
                : `display:block;visibility:hidden;pointer-events:none;width:1px;height:${height + 1}px;min-height:${height + 1}px;flex:0 0 auto`;
              container.append(growth);
              let constrained: boolean;
              try { constrained = Math.abs(container.clientHeight - height) <= 1 && container.scrollHeight > container.clientHeight; }
              finally { growth.remove(); }
              if (!constrained) continue;
            }
            const content: (Element | Range)[] = [];
            const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (node instanceof Element) {
                if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                const rect = node.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) content.push(node);
              } else if (node.textContent?.trim() && node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
                const range = document.createRange();
                range.selectNodeContents(node);
                if (range.getBoundingClientRect().width > 0) content.push(range);
              }
            }
            if (!content.length) { unreadable = true; continue; }
            const previous = container.style.getPropertyValue("overflow-y");
            const priority = container.style.getPropertyPriority("overflow-y");
            const scrollTop = container.scrollTop;
            const measure = () => content.map((item) => {
              const rect = item.getBoundingClientRect();
              return { clientWidth: container.clientWidth, left: rect.left, width: rect.width };
            });
            try {
              container.style.setProperty("overflow-y", "hidden", "important");
              await frame();
              const quiet = measure();
              container.style.setProperty("overflow-y", "scroll", "important");
              await frame();
              const scrolling = measure();
              const index = quiet.findIndex((rect, index) => Math.abs(rect.left - scrolling[index]!.left) > 0.5 || Math.abs(rect.width - scrolling[index]!.width) > 0.5);
              const chosen = index < 0 ? 0 : index;
              const current = { kind: "measured" as const, gutter: style.scrollbarGutter, quiet: quiet[chosen]!, scrolling: scrolling[chosen]!, barWidth: quiet[chosen]!.clientWidth - scrolling[chosen]!.clientWidth };
              if (index >= 0) return current;
              if (!result || current.barWidth === 0) result = current;
            } finally {
              if (previous) container.style.setProperty("overflow-y", previous, priority);
              else container.style.removeProperty("overflow-y");
              container.scrollTop = scrollTop;
            }
          }
          if (unreadable) return { kind: "unreadable" as const };
          return result ?? (reserved ? { kind: "reserved" as const, gutter } : { kind: "no-scroll" as const });
        }
        if (viewportOverflow === "scroll") {
          return { kind: "reserved" as const, gutter };
        }
        const previous = root.style.getPropertyValue("overflow-y");
        const previousPriority = root.style.getPropertyPriority("overflow-y");
        const measure = () => {
          const rect = main.getBoundingClientRect();
          return {
            clientWidth: root.clientWidth,
            left: rect.left,
            width: rect.width,
          };
        };
        try {
          root.style.setProperty("overflow-y", "hidden", "important");
          await frame();
          const quiet = measure();
          root.style.setProperty("overflow-y", "scroll", "important");
          await frame();
          const scrolling = measure();
          const barWidth = innerWidth - root.clientWidth;
          return {
            kind: "measured" as const,
            gutter,
            quiet,
            scrolling,
            barWidth,
          };
        } finally {
          if (previous)
            root.style.setProperty("overflow-y", previous, previousPriority);
          else root.style.removeProperty("overflow-y");
        }
      };
      let out = await page.evaluate(measureShift);
      // A headless browser hides its scrollbars, so nothing can shift. The rule launches Chromium with
      // classic scrollbars; do the same for a second copy of the page rather than give up.
      if (
        out.kind === "measured" &&
        out.barWidth === 0 &&
        !out.gutter.startsWith("stable")
      ) {
        const visible = await withVisibleScrollbars(page, (launched) =>
          launched.evaluate(measureShift), replay,
        );
        if (visible) out = visible;
      }
      if (out.kind === "none") {
        return {
          status: "not-applicable",
          reason: "No main content element found.",
        };
      }
      if (out.kind === "no-scroll") return { status: "not-applicable", reason: "The viewport is locked and main has no active scroll container." };
      if (out.kind === "unreadable") return { status: "not-verified", reason: "Cannot establish a scrollbar shift for every scroll container." };
      if (out.kind === "reserved" || out.gutter.startsWith("stable"))
        return { status: "pass" };
      if (out.barWidth === 0) {
        return {
          status: "not-verified",
          reason:
            "Scrollbars take no layout space in this browser (overlay or hidden scrollbars); launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] and args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] to measure the shift.",
        };
      }
      const findings: Raw[] = [];
      const deltas = {
        clientWidth: Math.abs(
          out.scrolling.clientWidth - out.quiet.clientWidth,
        ),
        left: Math.abs(out.scrolling.left - out.quiet.left),
        width: Math.abs(out.scrolling.width - out.quiet.width),
      };
      if (deltas.left > 0.5 || deltas.width > 0.5) {
        findings.push({
          message: `main content shifts when the scrollbar appears: left moves ${deltas.left.toFixed(1)}px and width ${deltas.width.toFixed(1)}px (limit 0.5px), clientWidth ${out.quiet.clientWidth} to ${out.scrolling.clientWidth}, scrollbar-gutter is "${out.gutter}"`,
          element: "main",
        });
      }
      return findings.length > 0
        ? { status: "fail", findings: findings as Finding[] }
        : { status: "pass" };
    },
  },
  {
    id: "UI-227",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const frame = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        // A pane of bounded height is the scroller even while its content fits. A wrapper that only
        // scrolls sideways grows with its content instead, so it still stops the element from sticking.
        const scrollsWhenFull = (pane: HTMLElement) => {
          const filler = document.createElement("div");
          filler.style.cssText = `all:initial;display:block;flex:none;grid-column:1/-1;width:1px;height:${pane.clientHeight + 200}px`;
          pane.append(filler);
          try { return pane.scrollHeight > pane.clientHeight + 1; }
          finally { filler.remove(); }
        };
        for (const sticky of root.querySelectorAll<HTMLElement>("*")) {
          const style = getComputedStyle(sticky);
          if (style.position !== "sticky") continue;
          if (!sticky.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          seen++;
          const label = `${sticky.tagName.toLowerCase()}${sticky.id ? `#${sticky.id}` : ""}`;
          // The intended scroller is the nearest ancestor that really scrolls, else the viewport.
          const between: HTMLElement[] = [];
          let scroller: HTMLElement | null = null;
          for (
            let ancestor = sticky.parentElement;
            ancestor &&
            ancestor !== document.body &&
            ancestor !== document.documentElement;
            ancestor = ancestor.parentElement
          ) {
            const ancestorStyle = getComputedStyle(ancestor);
            const scrolls =
              /auto|scroll|overlay/.test(ancestorStyle.overflowY) &&
              (ancestor.scrollHeight > ancestor.clientHeight + 1 || scrollsWhenFull(ancestor));
            if (scrolls) {
              scroller = ancestor;
              break;
            }
            if (
              !["visible", "clip"].includes(ancestorStyle.overflowX) ||
              !["visible", "clip"].includes(ancestorStyle.overflowY)
            ) {
              between.push(ancestor);
            }
          }
          for (const blocker of between) {
            const blockerStyle = getComputedStyle(blocker);
            findings.push({
              message: `ancestor <${blocker.tagName.toLowerCase()}> has overflow ${blockerStyle.overflowX}/${blockerStyle.overflowY} between the sticky element and its scroller, so it can never stick`,
              element: label,
            });
          }
          const topOffset = parseFloat(style.top);
          if (Number.isNaN(topOffset)) continue;
          // Scroll the scroller and confirm the element holds its offset once it is scrolled past.
          // A sticky offset is measured from inside the scroller's own padding.
          const scrollerTop = scroller
            ? scroller.getBoundingClientRect().top + scroller.clientTop +
              parseFloat(getComputedStyle(scroller).paddingTop)
            : 0;
          const startScroll = scroller ? scroller.scrollTop : scrollY;
          const maximum = scroller
            ? scroller.scrollHeight - scroller.clientHeight
            : document.documentElement.scrollHeight - innerHeight;
          const delta = Math.min(400, maximum - startScroll);
          if (delta < 20) continue;
          const beforeTop = sticky.getBoundingClientRect().top;
          // Instant, so a page with scroll-behavior: smooth is measured after the scroll, not during it.
          if (scroller)
            scroller.scrollTo({
              top: startScroll + delta,
              behavior: "instant",
            });
          else scrollTo({ top: startScroll + delta, behavior: "instant" });
          await frame();
          const rect = sticky.getBoundingClientRect();
          const moved = scroller
            ? scroller.scrollTop - startScroll
            : scrollY - startScroll;
          const expected = scrollerTop + topOffset;
          const parentBottom =
            sticky.parentElement?.getBoundingClientRect().bottom ?? Infinity;
          const canStick =
            beforeTop - moved < expected &&
            parentBottom - rect.height >= expected - 1;
          if (canStick && Math.abs(rect.top - expected) > 1) {
            findings.push({
              message: `after scrolling ${moved}px the sticky element is at top ${rect.top.toFixed(1)}, expected ${expected.toFixed(1)} (limit 1px)`,
              element: label,
            });
          }
          if (scroller)
            scroller.scrollTo({ top: startScroll, behavior: "instant" });
          else scrollTo({ top: startScroll, behavior: "instant" });
        }
        return { findings, seen };
      });
      return verdict(out.findings, out.seen, "position:sticky element");
    },
  },
  {
    id: "UI-228",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen fakes the page jump with two static boxes, one given extra left padding, and has no real modal trigger, body scroll lock or classic scrollbar (the harness hides scrollbars).",
    },
    async run({ page: sharedPage, scope: sharedScope, mode }) {
      const exercise = async (
        page: Page,
        scope: Locator,
        relaunched: boolean,
      ): Promise<ProbeResult> => {
        const marked = await scope.evaluate((root) => {
          const triggers: HTMLElement[] = [];
          for (const candidate of root.querySelectorAll<HTMLElement>(
            "[aria-haspopup=dialog], [aria-controls], [data-modal], [data-open-modal], [commandfor]",
          )) {
            const targetId =
              candidate.getAttribute("aria-controls") ??
              candidate.getAttribute("commandfor");
            const target = targetId ? document.getElementById(targetId) : null;
            const isDialog =
              candidate.getAttribute("aria-haspopup") === "dialog" ||
              candidate.hasAttribute("data-modal") ||
              candidate.hasAttribute("data-open-modal") ||
              (target !== null &&
                target.matches(
                  "dialog, [role=dialog], [role=alertdialog], [aria-modal=true]",
                ));
            if (isDialog && candidate.checkVisibility())
              triggers.push(candidate);
          }
          triggers.forEach((trigger, index) =>
            trigger.setAttribute("data-loupe-modal", String(index)),
          );
          const root2 = document.documentElement;
          return {
            count: triggers.length,
            scrollable: root2.scrollHeight > innerHeight,
            barWidth: innerWidth - root2.clientWidth,
          };
        });
        if (marked.count === 0) {
          return {
            status: "not-applicable",
            reason: "No modal trigger in scope.",
          };
        }
        const clear = () =>
          scope.evaluate((root) =>
            root
              .querySelectorAll("[data-loupe-modal]")
              .forEach((element) =>
                element.removeAttribute("data-loupe-modal"),
              ),
          );
        if (!marked.scrollable) {
          await clear();
          return {
            status: "not-applicable",
            reason:
              "The page does not scroll, so opening a modal cannot remove a scrollbar.",
          };
        }
        if (marked.barWidth === 0) {
          const scopePath = await scope.evaluate(cssPathOf);
          await clear();
          // A headless browser hides its scrollbars, so nothing can shift. The rule launches Chromium with
          // classic scrollbars; do the same for a second copy of the page rather than give up.
          if (!relaunched && mode === "page") {
            const visible = await withVisibleScrollbars(page, (launched) =>
              exercise(launched, launched.locator(scopePath).first(), true),
            );
            if (visible) return visible;
          }
          return {
            status: "not-verified",
            reason:
              "Scrollbars take no layout space in this browser (overlay or hidden scrollbars); launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] and args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] to measure the shift.",
          };
        }
        const findings: Raw[] = [];
        const advance = (milliseconds: number) =>
          relaunched
            ? page.clock.runFor(milliseconds)
            : page.waitForTimeout(milliseconds);
        const read = () =>
          page.evaluate(() => {
            const main =
              document.querySelector<HTMLElement>("main, [role=main]") ??
              ([...document.body.children].find(
                (child) =>
                  child instanceof HTMLElement &&
                  !child.matches("dialog, [role=dialog], script, style"),
              ) as HTMLElement | undefined);
            if (!main) return null;
            const rect = main.getBoundingClientRect();
            return { left: rect.left, right: rect.right };
          });
        try {
          for (let index = 0; index < Math.min(marked.count, 5); index++) {
            const trigger = page.locator(`[data-loupe-modal="${index}"]`);
            const closed = await read();
            // A trigger that cannot be clicked (covered, or gone after the previous modal) is skipped, not a crash.
            try {
              await trigger.click({ timeout: 1500 });
            } catch {
              continue;
            }
            // Timers the click scheduled (a scroll lock applied after a beat) run on the copy's clock; the shared
            // page has no controlled clock, so it waits the same span in real time.
            await advance(350);
            await settle(page);
            const open = await read();
            await page.keyboard.press("Escape");
            await advance(150);
            await settle(page);
            if (closed !== null && open !== null) {
              const left = Math.abs(open.left - closed.left);
              // A fluid layout loses its scrollbar on the right edge instead of the left, so both edges count.
              const right = Math.abs(open.right - closed.right);
              if (left > 0.5 || right > 0.5) {
                findings.push({
                  message: `background content moved when the modal opened: left edge ${closed.left.toFixed(1)} to ${open.left.toFixed(1)}, right edge ${closed.right.toFixed(1)} to ${open.right.toFixed(1)} (limit 0.5px)`,
                  element: "main",
                });
              }
            }
          }
        } finally {
          await clear();
        }
        return findings.length > 0
          ? { status: "fail", findings: findings as Finding[] }
          : { status: "pass" };
      };
      return exercise(sharedPage, sharedScope, false);
    },
  },
  {
    id: "UI-231",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a text transcript ('Scrolled to item 48, Open, Back, Now at item 1'); it holds no scrollable list, link or navigation to go back through.",
    },
    async run({ page, mode }) {
      if (mode === "fixture") {
        return {
          status: "not-applicable",
          reason:
            "Back navigation is a page-level check; there is no list page in a stage.",
        };
      }
      const prepared = await page.evaluate(() => {
        const links = [
          ...document.querySelectorAll<HTMLAnchorElement>(
            "li a[href], article a[href], [role=listitem] a[href]",
          ),
        ].filter(
          (anchor) =>
            anchor.origin === location.origin &&
            anchor.target !== "_blank" &&
            anchor.href.split("#")[0] !== location.href.split("#")[0] &&
            !anchor.closest("nav, header, footer, aside") &&
            anchor.checkVisibility(),
        );
        // The list is the one container holding the most distinct links, not a sidebar or a footer.
        const lists = new Map<Element, Map<string, HTMLAnchorElement>>();
        for (const anchor of links) {
          const container =
            anchor.closest("ul, ol, [role=list]") ??
            anchor.closest("article")?.parentElement ??
            anchor.parentElement;
          if (!container) continue;
          const members =
            lists.get(container) ?? new Map<string, HTMLAnchorElement>();
          if (!members.has(anchor.href)) members.set(anchor.href, anchor);
          lists.set(container, members);
        }
        const distinct = [
          ...([...lists.values()]
            .sort((a, b) => b.size - a.size)[0]
            ?.values() ?? []),
        ];
        if (
          distinct.length < 20 ||
          document.documentElement.scrollHeight < innerHeight * 2
        ) {
          return null;
        }
        const anchor = distinct[
          Math.min(47, distinct.length - 1)
        ] as HTMLAnchorElement;
        anchor.scrollIntoView({ block: "center", behavior: "instant" });
        anchor.setAttribute("data-loupe-back", "1");
        return { href: anchor.href, scrollY };
      });
      if (!prepared) {
        return {
          status: "not-applicable",
          reason: "No long scrolling list of links on this page.",
        };
      }
      const startUrl = page.url();
      try {
        await page
          .locator("[data-loupe-back]")
          .first()
          .click({ timeout: 2000 });
        await page
          .waitForURL((url) => url.href !== startUrl, { timeout: 3000 })
          .catch(() => undefined);
        if (page.url() === startUrl) {
          return {
            status: "not-verified",
            reason: "Clicking the list item did not navigate.",
          };
        }
        await page.goBack({ waitUntil: "load", timeout: 4000 });
        // The list may draw, and the position may be restored, some time after load. Watch every frame until the
        // item has been in place for a run of frames, or until the item has been on the page for 600ms (the span
        // a fixed wait used to give) with the last reading standing; an item that never appears gives up at 3s.
        const after = await page.evaluate(
          async ({ href, before }) => {
            const frame = () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => resolve()),
              );
            const read = () => {
              const anchor = [
                ...document.querySelectorAll<HTMLAnchorElement>("a[href]"),
              ].find((candidate) => candidate.href === href);
              if (!anchor) return null;
              const rect = anchor.getBoundingClientRect();
              return {
                intersects:
                  rect.bottom > 0 &&
                  rect.top < innerHeight &&
                  rect.right > 0 &&
                  rect.left < innerWidth,
                scrollY,
              };
            };
            const started = performance.now();
            let appeared: number | null = null;
            let inPlace = 0;
            let latest = read();
            for (;;) {
              const now = performance.now();
              latest = read();
              if (latest && appeared === null) appeared = now;
              inPlace =
                latest &&
                latest.intersects &&
                Math.abs(latest.scrollY - before) <= 50
                  ? inPlace + 1
                  : 0;
              if (inPlace >= 20) break;
              if (
                appeared === null
                  ? now - started >= 3000
                  : now - appeared >= 600
              )
                break;
              await frame();
            }
            return latest;
          },
          { href: prepared.href, before: prepared.scrollY },
        );
        if (!after) {
          return {
            status: "not-verified",
            reason: "The clicked item is missing after going back.",
          };
        }
        const drift = Math.abs(after.scrollY - prepared.scrollY);
        const findings: Raw[] = [];
        if (!after.intersects || drift > 50) {
          findings.push({
            message: `after going back, scrollY is ${Math.round(after.scrollY)} versus ${Math.round(prepared.scrollY)} before (drift ${Math.round(drift)}px, limit 50px) and the clicked item ${after.intersects ? "is" : "is not"} in the viewport`,
            element: "a[href]",
          });
        }
        return findings.length > 0
          ? { status: "fail", findings: findings as Finding[] }
          : { status: "pass" };
      } finally {
        await page
          .evaluate(() =>
            document
              .querySelector("[data-loupe-back]")
              ?.removeAttribute("data-loupe-back"),
          )
          .catch(() => undefined);
      }
    },
  },
  {
    id: "UI-232",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's tooltip is a permanently visible span with no role=tooltip and no trigger to hover, so there is no hover state to open; the probe finds tooltips through role=tooltip and aria-describedby.",
    },
    async run({ page, scope }) {
      const count = await scope.evaluate((root) => {
        let index = 0;
        for (const tooltip of root.querySelectorAll<HTMLElement>(
          "[role=tooltip]",
        )) {
          const triggers = tooltip.id
            ? [
                ...document.querySelectorAll<HTMLElement>(
                  `[aria-describedby~="${CSS.escape(tooltip.id)}"]`,
                ),
              ]
            : [];
          // Some tooltips repeat an icon button's accessible name and only
          // attach an ARIA relationship when opened. Check the actual tooltip
          // after hovering the unique matching sibling, never an arbitrary icon.
          const siblings = [...(tooltip.parentElement?.children ?? [])].filter(
            (item) => item.matches('button, a[href], [role="button"], [tabindex]') &&
              item.getAttribute("aria-label")?.trim() === tooltip.textContent?.trim(),
          );
          const trigger = triggers[0] ?? (siblings.length === 1 ? siblings[0] : null);
          if (trigger) trigger.setAttribute("data-loupe-tip", String(index));
          tooltip.setAttribute("data-loupe-tipbox", String(index));
          index++;
        }
        return index;
      });
      if (count === 0) {
        return {
          status: "not-applicable",
          reason: "No role=tooltip element in scope.",
        };
      }
      const findings: Raw[] = [];
      let measured = 0;
      let waitBudget = 3000;
      try {
        for (let index = 0; index < Math.min(count, 10); index++) {
          const trigger = page.locator(`[data-loupe-tip="${index}"]`);
          if ((await trigger.count()) > 0) {
            await trigger
              .first()
              .scrollIntoViewIfNeeded({ timeout: 1000 })
              .catch(() => undefined);
            await trigger
              .first()
              .hover({ timeout: 1500 })
              .catch(() => undefined);
            // A tooltip library may open it after a delay of its own, so wait for it to show and then a beat for any
            // transition. The wait is bounded across the whole page so a tooltip that never opens cannot stall the rest.
            const waitedFrom = Date.now();
            if (waitBudget > 0) {
              await page
                .waitForFunction(
                  (i) => {
                    const box = document.querySelector<HTMLElement>(
                      `[data-loupe-tipbox="${i}"]`,
                    );
                    return (
                      !!box &&
                      box.checkVisibility() &&
                      box.getBoundingClientRect().width > 0
                    );
                  },
                  index,
                  { timeout: Math.min(1200, waitBudget), polling: "raf" },
                )
                .catch(() => undefined);
              waitBudget -= Date.now() - waitedFrom;
            }
            await page.waitForTimeout(150);
          }
          const result = await page.evaluate((i) => {
            const tooltip = document.querySelector<HTMLElement>(
              `[data-loupe-tipbox="${i}"]`,
            );
            if (!tooltip || !tooltip.checkVisibility()) return null;
            const rect = tooltip.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return null;
            // A tooltip with pointer-events: none is invisible to elementFromPoint without being covered by anything,
            // so let it be hit for the length of this synchronous read.
            const hittable = document.createElement("style");
            hittable.textContent =
              "[data-loupe-tipbox], [data-loupe-tipbox] * { pointer-events: auto !important; }";
            document.head.append(hittable);
            // The painted diagonal starts at r * (1 - 1/√2). Keep square
            // corners at 2px, and check the straight edges as well as the arcs.
            const style = getComputedStyle(tooltip);
            const corner = (radius: string, right: boolean, bottom: boolean): [number, number, string] => {
              const [horizontal, vertical = horizontal] = radius.split(" ");
              const inset = (raw: string | undefined, size: number) => {
                const value = parseFloat(raw ?? "0") * (raw?.endsWith("%") ? size / 100 : 1);
                return Math.min(size / 2, Math.max(2, Math.ceil(value * (1 - Math.SQRT1_2))));
              };
              const x = inset(horizontal, rect.width);
              const y = inset(vertical, rect.height);
              return [
                right ? rect.right - x : rect.left + x,
                bottom ? rect.bottom - y : rect.top + y,
                (bottom ? "bottom" : "top") + (right ? "-right" : "-left") + " corner",
              ];
            };
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const points: [number, number, string][] = [
              [cx, cy, "center"],
              [cx, rect.top + 2, "top edge"],
              [cx, rect.bottom - 2, "bottom edge"],
              [rect.left + 2, cy, "left edge"],
              [rect.right - 2, cy, "right edge"],
              corner(style.borderTopLeftRadius, false, false),
              corner(style.borderTopRightRadius, true, false),
              corner(style.borderBottomLeftRadius, false, true),
              corner(style.borderBottomRightRadius, true, true),
            ];
            const bad: string[] = [];
            let checked = 0;
            for (const [x, y, name] of points) {
              if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
                continue;
              checked++;
              const hit = document.elementFromPoint(x, y);
              if (!hit || !tooltip.contains(hit)) {
                bad.push(
                  `${name} hits ${hit ? hit.tagName.toLowerCase() : "nothing"}`,
                );
              }
            }
            hittable.remove();
            return { bad, checked };
          }, index);
          if (!result || !result.checked) continue;
          measured++;
          if (result.bad.length > 0) {
            findings.push({
              message: `tooltip ${index + 1} is covered: ${result.bad.join(", ")}`,
              element: "[role=tooltip]",
            });
          }
        }
      } finally {
        await page.mouse.move(0, 0);
        await scope.evaluate((root) => {
          root
            .querySelectorAll("[data-loupe-tip]")
            .forEach((element) => element.removeAttribute("data-loupe-tip"));
          root
            .querySelectorAll("[data-loupe-tipbox]")
            .forEach((element) => element.removeAttribute("data-loupe-tipbox"));
        });
      }
      if (findings.length > 0)
        return { status: "fail", findings: findings as Finding[] };
      return measured === 0
        ? {
            status: "not-verified",
            reason: "No tooltip became visible on hover.",
          }
        : { status: "pass" };
    },
  },
  {
    id: "UI-233",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope, mode }) {
      const out = await scope.evaluate((root, pageMode) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const scrollsY = (element: HTMLElement) => {
          const style = getComputedStyle(element);
          return (
            /auto|scroll|overlay/.test(style.overflowY) &&
            element.scrollHeight > element.clientHeight + 1
          );
        };
        const scrollsX = (element: HTMLElement) => {
          const style = getComputedStyle(element);
          return (
            /auto|scroll|overlay/.test(style.overflowX) &&
            element.scrollWidth > element.clientWidth + 1
          );
        };
        const fixedBoundary = (element: HTMLElement) => {
          let fixed: HTMLElement | null = null;
          for (let node: HTMLElement | null = element; node; node = node.parentElement) {
            if (getComputedStyle(node).position === "fixed") {
              fixed = node;
              break;
            }
          }
          if (!fixed) return null;
          // A transform/filter/perspective/contain ancestor turns fixed into a
          // descendant of that containing block, so it is not independent of
          // the page and must remain measurable.
          for (let node = fixed.parentElement; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (
              style.transform !== "none" ||
              style.filter !== "none" ||
              style.perspective !== "none" ||
              /paint|layout|strict|content/.test(style.contain) ||
              /transform|filter|perspective/.test(style.willChange)
            )
              return null;
          }
          return fixed;
        };
        const viewport = (document.scrollingElement ??
          document.documentElement) as HTMLElement;
        // The body's overflow stands in for the viewport's when the root leaves its own at visible.
        const rootStyle = getComputedStyle(document.documentElement);
        const viewportStyle =
          rootStyle.overflowY === "visible" && rootStyle.overflowX === "visible"
            ? getComputedStyle(document.body)
            : rootStyle;
        const viewportY =
          pageMode &&
          viewport.scrollHeight > viewport.clientHeight + 1 &&
          !/hidden|clip/.test(viewportStyle.overflowY);
        const viewportX =
          pageMode &&
          viewport.scrollWidth > viewport.clientWidth + 1 &&
          !/hidden|clip/.test(viewportStyle.overflowX);
        const nodes = [
          root as HTMLElement,
          ...root.querySelectorAll<HTMLElement>("*"),
        ];
        for (const element of nodes) {
          if (element === document.body || element === document.documentElement)
            continue;
          if (element.matches("textarea, input, select")) continue;
          for (const axis of ["y", "x"] as const) {
            const scrolls = axis === "y" ? scrollsY : scrollsX;
            if (!scrolls(element)) continue;
            const boundary = fixedBoundary(element);
            // A wide table or code block scrolling sideways is the allowed horizontal case.
            if (
              axis === "x" &&
              element.matches("table, pre, code, [role=table], [role=grid]")
            )
              continue;
            if (
              axis === "x" &&
              element.querySelector(
                ":scope > table, :scope > pre, :scope > code",
              ) &&
              element.children.length === 1
            )
              continue;
            seen++;
            let outer: HTMLElement | null = null;
            for (
              let ancestor = boundary === element ? null : element.parentElement;
              ancestor;
              ancestor = ancestor === boundary ? null : ancestor.parentElement
            ) {
              if (
                ancestor === document.body ||
                ancestor === document.documentElement
              )
                break;
              if (!pageMode && !root.contains(ancestor) && ancestor !== root)
                break;
              if (scrolls(ancestor)) {
                outer = ancestor;
                break;
              }
            }
            const viewportScrolls = axis === "y" ? viewportY : viewportX;
            if (outer || (!boundary && viewportScrolls)) {
              findings.push({
                message: `scrolls ${axis === "y" ? "vertically" : "horizontally"} inside ${outer ? `<${outer.tagName.toLowerCase()}>` : "the page"}, which also scrolls on the same axis`,
                element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`,
              });
            }
          }
        }
        return { findings, seen };
      }, mode === "page");
      return verdict(out.findings, out.seen, "scrollable element");
    },
  },
  {
    id: "UI-297",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The rule measures a region that fills at least half of the viewport after a script has scrolled it; the specimen draws the result in miniature.",
    },
    async run({ page, scope }) {
      await page.evaluate(installPagerCheck);
      await page.evaluate(installOpenCheck);
      const out = await scope.evaluate(checkHiddenOffsets).finally(async () => {
        await page.evaluate(removePagerCheck);
        await page.evaluate(removeOpenCheck);
      });
      return verdict(
        out.findings,
        out.seen,
        "large region that hides its overflow",
      );
    },
  },
];
