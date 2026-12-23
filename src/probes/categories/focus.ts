import type { Locator, Page } from "playwright";
import {
  describeSkipped,
  DESTRUCTIVE,
  pressToggle,
  refusalOf,
} from "../disclosures";
import type { Finding, Probe } from "../types";

const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"]';

/**
 * Runs the page's own timers `milliseconds` forward at once. `withClock` installs the fake clock before every probe, so
 * a delayed close, a debounce or a timed reveal is seen without waiting it out. A no-op without a clock.
 */
const advance = (page: Page, milliseconds: number): Promise<void> =>
  page.clock.runFor(milliseconds).catch(() => undefined);

/**
 * The window a fixed pause stood in for: let real-time work finish, then run the page's timers through the whole
 * `milliseconds`, then let whatever they started (an animation, a render) finish. A page that reacts promptly costs a
 * fraction of the pause, and a timer inside the window is still seen.
 */
async function settle(
  page: Page,
  milliseconds: number,
  quietFor = 60,
): Promise<void> {
  await quiet(page, milliseconds, quietFor);
  if (milliseconds <= quietFor) return;
  await advance(page, milliseconds);
  await quiet(page, 150, 50);
}

/**
 * Waits for the page to go quiet: no DOM mutation and no running finite animation for `quietFor` ms, giving up after
 * `milliseconds`. It covers what happens in real time (animations, responses); the page's own timers are advanced by
 * `settle`.
 */
async function quiet(
  page: Page,
  milliseconds: number,
  quietFor = 60,
): Promise<void> {
  if (milliseconds <= quietFor) return page.waitForTimeout(milliseconds);
  await page
    .evaluate(
      ({ cap, quiet }) =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(limit);
            resolve();
          };
          const arm = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              const running = document
                .getAnimations()
                .filter(
                  (animation) =>
                    animation.playState === "running" &&
                    Number.isFinite(
                      animation.effect?.getComputedTiming().endTime ?? 0,
                    ),
                );
              if (running.length === 0) finish();
              else
                Promise.allSettled(running.map((one) => one.finished)).then(
                  arm,
                );
            }, quiet);
          };
          const observer = new MutationObserver(arm);
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
          const limit = setTimeout(finish, cap);
          arm();
        }),
      { cap: milliseconds, quiet: quietFor },
    )
    .catch(() => page.waitForTimeout(Math.min(milliseconds, 150)));
}

/** Controls that are likely to open something. Destructive-looking names are never pressed. */
const OPENER_SELECTOR =
  'button:not([type="submit"]), [role="button"], [aria-haspopup="dialog"], [aria-haspopup="true"], [popovertarget], [commandfor]';

/*
 * "Showing" below means an element that has a box, is not hidden by visibility, display, opacity, the
 * hidden attribute or inert, and sits at least partly inside the viewport. The in-page function that
 * decides it is written out in each evaluate call that needs it, because an evaluate callback cannot
 * share code with the module and eval is not available on pages with a strict content security policy.
 */

/**
 * Focuses the first focusable element in scope, then presses Tab until focus leaves the scope or wraps,
 * calling `onStop` at every stop. Returns the number of stops visited and whether the cycle completed
 * (focus left the scope or came back to the first stop) before the limit.
 */
async function walkTabStops(
  page: Page,
  scope: Locator,
  onStop: () => Promise<void>,
  limit = 80,
): Promise<{ stops: number; completed: boolean }> {
  const started = await scope.evaluate((root, selector) => {
    for (const element of root.querySelectorAll<HTMLElement>(selector)) {
      element.focus();
      if (document.activeElement === element) return true;
    }
    return false;
  }, FOCUSABLE);
  if (!started) return { stops: 0, completed: true };
  const first = await page.evaluateHandle(() => document.activeElement);
  let stops = 0;
  let completed = false;
  try {
    for (;;) {
      await onStop();
      stops++;
      if (stops >= limit) break;
      await page.keyboard.press("Tab");
      const state = await scope.evaluate((root, firstElement) => {
        const active = document.activeElement;
        return {
          inside:
            !!active &&
            active !== document.body &&
            active !== root &&
            root.contains(active),
          wrapped: active === firstElement,
        };
      }, first);
      if (!state.inside || state.wrapped) {
        completed = true;
        break;
      }
    }
  } finally {
    await first.dispose();
  }
  return { stops, completed };
}

type SeenWindow = { __loupeSeen?: Set<Element> };

/** Remembers every element that is showing now so that a later call can find what an action revealed. */
async function snapshotVisible(page: Page): Promise<void> {
  await page.evaluate(() => {
    const shown = (element: Element) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return false;
      if (element.closest("[hidden], [inert]")) return false;
      let pinned = false;
      for (
        let node: Element | null = element;
        node && node !== document.documentElement;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (
          style.visibility === "hidden" ||
          style.display === "none" ||
          Number(style.opacity) === 0
        )
          return false;
        if (style.position === "fixed") pinned = true;
      }
      // Scrolling moves ordinary content in and out of the viewport, so only a pinned element, which
      // slides in from off screen, is judged by where it sits.
      return !(
        pinned &&
        (box.right <= 0 ||
          box.bottom <= 0 ||
          box.left >= window.innerWidth ||
          box.top >= window.innerHeight)
      );
    };
    const seen = new Set<Element>();
    for (const element of document.querySelectorAll("body *"))
      if (shown(element)) seen.add(element);
    (window as unknown as SeenWindow).__loupeSeen = seen;
  });
}

/** Tags the top-most newly visible elements that contain a focusable control. Returns how many were tagged. */
async function tagRevealed(page: Page, focusable: string): Promise<number> {
  return page.evaluate((selector) => {
    const shown = (element: Element) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return false;
      if (element.closest("[hidden], [inert]")) return false;
      let pinned = false;
      for (
        let node: Element | null = element;
        node && node !== document.documentElement;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (
          style.visibility === "hidden" ||
          style.display === "none" ||
          Number(style.opacity) === 0
        )
          return false;
        if (style.position === "fixed") pinned = true;
      }
      return !(
        pinned &&
        (box.right <= 0 ||
          box.bottom <= 0 ||
          box.left >= window.innerWidth ||
          box.top >= window.innerHeight)
      );
    };
    const seen =
      (window as unknown as SeenWindow).__loupeSeen ?? new Set<Element>();
    const fresh = [...document.querySelectorAll("body *")].filter(
      (element) => !seen.has(element) && shown(element),
    );
    const regions = fresh.filter(
      (element) =>
        !fresh.some((other) => other !== element && other.contains(element)) &&
        (element.matches(selector) || element.querySelector(selector)),
    );
    for (const region of regions) region.setAttribute("data-loupe-region", "");
    return regions.length;
  }, focusable);
}

async function clearRevealMarks(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll("[data-loupe-region]"))
      element.removeAttribute("data-loupe-region");
    delete (window as unknown as { __loupeSeen?: Set<Element> }).__loupeSeen;
  });
}

/** Indexes of visible, enabled opener candidates in scope. */
async function openerIndexes(scope: Locator): Promise<number[]> {
  return scope.evaluate(
    (root, args) => {
      const pattern = new RegExp(args.destructive, "i");
      const indexes: number[] = [];
      [...root.querySelectorAll<HTMLElement>(args.selector)].forEach(
        (element, index) => {
          const box = element.getBoundingClientRect();
          const name = (
            element.getAttribute("aria-label") ||
            element.textContent ||
            ""
          ).trim();
          // A "Delete" button that declares it opens a dialog (aria-haspopup="dialog", aria-controls naming a
          // dialog, popovertarget, commandfor) only opens the confirmation, so it is safe to press: it is the
          // very control the dialog-focus rule is about.
          const controlled = element.getAttribute("aria-controls")
            ? document.getElementById(
                element.getAttribute("aria-controls") ?? "",
              )
            : null;
          const declaresDialog =
            element.getAttribute("aria-haspopup") === "dialog" ||
            element.hasAttribute("popovertarget") ||
            element.hasAttribute("commandfor") ||
            Boolean(
              controlled?.matches(
                'dialog, [role="dialog"], [role="alertdialog"]',
              ),
            );
          if (
            box.width > 0 &&
            box.height > 0 &&
            !(element as HTMLButtonElement).disabled &&
            !element.closest('[inert],[aria-disabled="true"]') &&
            (declaresDialog || !pattern.test(name))
          )
            indexes.push(index);
        },
      );
      return indexes.slice(0, 10);
    },
    { selector: OPENER_SELECTOR, destructive: DESTRUCTIVE.source },
  );
}

async function openWithEnter(
  page: Page,
  opener: Locator,
): Promise<{ revealed: boolean; region: Locator; uncertain?: boolean }> {
  await snapshotVisible(page);
  // Earlier actions can remove a later opener. Never send Enter to the previous control.
  const focused = await opener.evaluateAll(([element]) => {
    if (!(element instanceof HTMLElement) || element.closest("[inert], :disabled, [aria-disabled=true]")) return false;
    element.focus();
    return element.contains(document.activeElement);
  });
  if (!focused) return { revealed: false, region: page.locator("[data-loupe-region]") };
  await page.keyboard.press("Enter");
  await settle(page, 250);
  await tagRevealed(page, FOCUSABLE);
  const region = page.locator("[data-loupe-region]");
  const trigger = await opener.evaluateAll(([button]) => ({
    dialog: button?.getAttribute("aria-haspopup") === "dialog",
    disclosure: button?.hasAttribute("aria-expanded") && !button.hasAttribute("aria-haspopup"),
  }));
  const evidence = await region.evaluateAll((regions, trigger) => {
    const selector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
    let found = false;
    let promisedOnly = false;
    for (const item of regions) {
      let overlay = false;
      for (let node: Element | null = item; node && node !== document.body; node = node.parentElement)
        if (getComputedStyle(node).position === "fixed") overlay = true;
      const dismissible = [...item.querySelectorAll('button, [role="button"]')].some((control) =>
        /^(?:close|cancel|dismiss|done|×|✕)\b|^[×✕]$/i.test(
          (control.getAttribute("aria-label") || control.textContent || "").trim(),
        ) && control.checkVisibility({ visibilityProperty: true }),
      );
      if (item.closest(selector) || item.querySelector(selector) ||
          ((overlay || (dismissible && !trigger.disclosure)) && item.querySelector("h1,h2,h3,h4,h5,h6,[role=heading]"))) found = true;
      else if (trigger.dialog) promisedOnly = true;
      else item.removeAttribute("data-loupe-region");
    }
    return { revealed: found || promisedOnly, uncertain: promisedOnly && !found };
  }, trigger);
  return { ...evidence, region };
}

/** Installs the page's fake clock before the probe acts, so every timer the page sets afterwards can be advanced. */
const withClock = (probe: Probe): Probe => ({
  ...probe,
  async run(context) {
    await context.page.clock.install().catch(() => undefined);
    return probe.run(context);
  },
});

const probeList: Probe[] = [
  {
    id: "UI-169",
    tier: "dom",
    isolatedPage: {},
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root, selector) => {
        const parseShadowExtent = (shadow: string) => {
          const extent = { left: 0, right: 0, top: 0, bottom: 0 };
          if (!shadow || shadow === "none") return extent;
          for (const part of shadow.split(/,(?![^(]*\))/)) {
            if (/inset/.test(part)) continue;
            const lengths = part
              .replace(/(rgba?|hsla?|color)\([^)]*\)/g, "")
              .match(/-?\d*\.?\d+px/g);
            if (!lengths || lengths.length < 2) continue;
            const [x = 0, y = 0, blur = 0, spread = 0] =
              lengths.map(parseFloat);
            const reach = spread + blur / 2;
            extent.left = Math.max(extent.left, reach - x);
            extent.right = Math.max(extent.right, reach + x);
            extent.top = Math.max(extent.top, reach - y);
            extent.bottom = Math.max(extent.bottom, reach + y);
          }
          return extent;
        };
        const findings: { message: string; element: string }[] = [];
        let rings = 0;
        for (const element of root.querySelectorAll<HTMLElement>(selector)) {
          if (!element.getClientRects().length) continue;
          // Read the resting shadow first: only a shadow that focus adds is a focus ring, so an
          // ordinary drop shadow on a card or button is not measured. An outline is a ring either way.
          const restingShadow = getComputedStyle(element).boxShadow;
          element.focus({ preventScroll: true });
          if (document.activeElement !== element) continue;
          // Focusing can move a roving item, open a toolbar or scroll a nested list.
          // Compare both rectangles in the same layout after that change.
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const outlineStyle = style.outlineStyle;
          const outlineColor = style.outlineColor;
          const transparentOutline =
            outlineColor === "transparent" ||
            /rgba\([^)]*,\s*0\s*\)$/i.test(outlineColor);
          let outline = 0;
          if (
            outlineStyle !== "none" &&
            outlineStyle !== "hidden" &&
            !transparentOutline
          ) {
            const width =
              outlineStyle === "auto"
                ? Math.max(parseFloat(style.outlineWidth), 2)
                : parseFloat(style.outlineWidth);
            outline = width + parseFloat(style.outlineOffset || "0");
          }
          const shadow =
            style.boxShadow === restingShadow
              ? { left: 0, right: 0, top: 0, bottom: 0 }
              : parseShadowExtent(style.boxShadow);
          const ring = {
            left: Math.max(outline, shadow.left, 0),
            right: Math.max(outline, shadow.right, 0),
            top: Math.max(outline, shadow.top, 0),
            bottom: Math.max(outline, shadow.bottom, 0),
          };
          if (!ring.left && !ring.right && !ring.top && !ring.bottom) continue;
          rings++;
          for (
            let ancestor = element.parentElement;
            ancestor &&
            ancestor !== document.body &&
            ancestor !== document.documentElement;
            ancestor = ancestor.parentElement
          ) {
            const ancestorStyle = getComputedStyle(ancestor);
            const clipsX = ancestorStyle.overflowX !== "visible";
            const clipsY = ancestorStyle.overflowY !== "visible";
            if (!clipsX && !clipsY) continue;
            const outer = ancestor.getBoundingClientRect();
            // overflow:clip paints this far past its padding box. The margin does nothing for hidden or auto.
            const margin = ancestorStyle.getPropertyValue("overflow-clip-margin").trim();
            const room = /^[\d.]+px$/.test(margin) ? parseFloat(margin) : 0;
            const roomX = ancestorStyle.overflowX === "clip" ? room : 0;
            const roomY = ancestorStyle.overflowY === "clip" ? room : 0;
            const clip = {
              left: outer.left + parseFloat(ancestorStyle.borderLeftWidth) - roomX,
              right: outer.right - parseFloat(ancestorStyle.borderRightWidth) + roomX,
              top: outer.top + parseFloat(ancestorStyle.borderTopWidth) - roomY,
              bottom:
                outer.bottom - parseFloat(ancestorStyle.borderBottomWidth) + roomY,
            };
            // A side counts only when the element's own box is inside the clip there: an element
            // scrolled partly out of a list is hidden for another reason, not because of its ring.
            const inside = {
              left: box.left >= clip.left - 0.5,
              right: box.right <= clip.right + 0.5,
              top: box.top >= clip.top - 0.5,
              bottom: box.bottom <= clip.bottom + 0.5,
            };
            const overshoot = {
              left:
                clipsX && inside.left ? clip.left - (box.left - ring.left) : 0,
              right:
                clipsX && inside.right
                  ? box.right + ring.right - clip.right
                  : 0,
              top: clipsY && inside.top ? clip.top - (box.top - ring.top) : 0,
              bottom:
                clipsY && inside.bottom
                  ? box.bottom + ring.bottom - clip.bottom
                  : 0,
            };
            for (const [side, amount] of Object.entries(overshoot)) {
              if (amount > 0.5) {
                findings.push({
                  message: `focus ring extends ${amount.toFixed(1)}px past the ${side} edge of an overflow:${clipsX ? ancestorStyle.overflowX : ancestorStyle.overflowY} ancestor; limit 0px`,
                  element: `${element.tagName.toLowerCase()}${element.id ? `#${CSS.escape(element.id)}` : ""}${Array.from(element.classList, (name) => `.${CSS.escape(name)}`).join("")} in ${ancestor.tagName.toLowerCase()}${ancestor.id ? `#${CSS.escape(ancestor.id)}` : ""}${Array.from(ancestor.classList, (name) => `.${CSS.escape(name)}`).join("")}`,
                });
              }
            }
          }
          element.blur();
        }
        return { rings, findings };
      }, FOCUSABLE);
      if (outcome.rings === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope shows a focus ring.",
        };
      return outcome.findings.length > 0
        ? { status: "fail", findings: outcome.findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-170",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const findings: Finding[] = [];
      const { stops, completed } = await walkTabStops(page, scope, async () => {
        const hidden = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          if (!element || element === document.body) return null;
          const box = element.getBoundingClientRect();
          let left = box.left;
          let right = box.right;
          let top = box.top;
          let bottom = box.bottom;
          let reason = "";
          let pinned = false;
          // A checkbox or radio that is drawn by its label, with the input itself made invisible or
          // zero-sized, is an ordinary pattern: its label is what shows the focus.
          const labels = (element as HTMLInputElement).labels;
          const drawnByLabel =
            element instanceof HTMLInputElement &&
            /^(checkbox|radio)$/.test(element.type) &&
            !!labels &&
            [...labels].some((label) => {
              const labelBox = label.getBoundingClientRect();
              return labelBox.width > 0 && labelBox.height > 0;
            });
          if (!drawnByLabel && (box.width === 0 || box.height === 0))
            reason = "has no size";
          for (
            let ancestor: HTMLElement | null = element;
            !reason && ancestor && ancestor !== document.documentElement;
            ancestor = ancestor.parentElement
          ) {
            const style = getComputedStyle(ancestor);
            if (style.position === "fixed") pinned = true;
            if (ancestor.getAttribute("aria-hidden") === "true") {
              reason = "sits inside an aria-hidden region";
              break;
            }
            if (!drawnByLabel && Number(style.opacity) === 0) {
              reason = "is fully transparent";
              break;
            }
            if (ancestor === element || ancestor === document.body) continue;
            if (style.overflowX === "visible" && style.overflowY === "visible")
              continue;
            const clip = ancestor.getBoundingClientRect();
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
            if (right - left <= 0 || bottom - top <= 0)
              reason = `is clipped to nothing by an overflow:${style.overflowX !== "visible" ? style.overflowX : style.overflowY} ancestor`;
          }
          // Bounding boxes are viewport-relative, including while a smooth scroll is still moving.
          if (!reason && (right + (pinned ? 0 : window.scrollX) <= 0 || bottom + (pinned ? 0 : window.scrollY) <= 0))
            reason = "sits entirely off the left or top of the page";
          if (
            !reason &&
            pinned &&
            (box.left >= window.innerWidth || box.top >= window.innerHeight)
          )
            reason = "is pinned off the right or bottom edge of the viewport";
          return reason
            ? `${element.tagName.toLowerCase()}${element.id ? "#" + element.id : ""} "${(element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 30)}" ${reason}`
            : null;
        });
        if (hidden)
          findings.push({
            message: `focus stop that cannot be seen: ${hidden}; limit 0 stops inside a closed drawer`,
          });
      });
      if (stops === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope.",
        };
      if (findings.length > 0) return { status: "fail", findings };
      if (!completed)
        return {
          status: "not-verified",
          reason: `The Tab cycle did not complete within ${stops} stops, so stops after that point were not checked.`,
        };
      return { status: "pass" };
    },
  },
  {
    id: "UI-171",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const indexes = await openerIndexes(scope);
      const openers = scope.locator(OPENER_SELECTOR);
      const findings: Finding[] = [];
      let opened = false;
      let closedOnce = false;
      let uncertain = false;
      // A region counts as open while something inside it is still showing.
      const stillOpen = (region: Locator) =>
        region
          .first()
          .evaluateAll(([element]) => {
            if (!element) return false;
            const box = element.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) return false;
            if (element.closest("[hidden], [inert]")) return false;
            for (
              let node: Element | null = element;
              node && node !== document.documentElement;
              node = node.parentElement
            ) {
              const style = getComputedStyle(node);
              if (
                style.visibility === "hidden" ||
                style.display === "none" ||
                Number(style.opacity) === 0
              )
                return false;
            }
            return true;
          })
          .catch(() => false);
      try {
        for (const index of indexes) {
          const opener = openers.nth(index);
          const opening = await openWithEnter(page, opener);
          let { revealed, region } = opening;
          if (opening.uncertain) uncertain = true;
          if (!revealed) {
            await clearRevealMarks(page);
            continue;
          }
          opened = true;
          const label = (await opener.textContent())?.trim().slice(0, 30) ?? "";
          const isOpenerFocused = () =>
            opener.evaluate((element) => document.activeElement === element);
          const describeFocus = () =>
            page.evaluate(() => {
              const active = document.activeElement;
              return active
                ? `${active.tagName.toLowerCase()}${active === document.body ? "" : ` "${(active.getAttribute("aria-label") || active.textContent || "").trim().slice(0, 20)}"`}`
                : "nothing";
            });
          // Close with Escape.
          await page.keyboard.press("Escape");
          await settle(page, 300);
          if (!(await stillOpen(region))) {
            closedOnce = true;
            if (!(await isOpenerFocused()))
              findings.push({
                message: `after closing with Escape, focus is not on the opener "${label}" (activeElement is ${await describeFocus()}); it must be the opener`,
              });
            // Reopen for the second close method. The region is found again in case it was rebuilt.
            await clearRevealMarks(page);
            const reopening = await openWithEnter(page, opener);
            ({ revealed, region } = reopening);
            if (reopening.uncertain) uncertain = true;
            if (!revealed) {
              await clearRevealMarks(page);
              continue;
            }
          }
          // Close with the close button.
          const close = region
            .first()
            .getByRole("button", { name: /close|cancel|dismiss|done|×|✕/i });
          if ((await close.count()) > 0 && (await stillOpen(region))) {
            await close.first().click({ timeout: 1500 });
            await settle(page, 300);
            closedOnce = true;
            if (!(await isOpenerFocused()))
              findings.push({
                message: `after closing with the close button, focus is not on the opener "${label}" (activeElement is ${await describeFocus()}); it must be the opener`,
              });
          }
          await clearRevealMarks(page);
        }
      } finally {
        await clearRevealMarks(page);
      }
      if (!opened)
        return {
          status: "not-applicable",
          reason: "No control in scope opens a dialog or panel.",
        };
      if (uncertain && findings.length === 0)
        return { status: "not-verified", reason: "The opener announced a dialog, but only an unmarked region appeared. Focus return alone cannot verify a dialog close." };
      if (!closedOnce && findings.length === 0)
        return {
          status: "not-verified",
          reason:
            "A control opened a region, but neither Escape nor a close button closed it, so focus return was not observed.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-172",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const selector =
        '[aria-pressed], input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitemcheckbox"]';
      const controls = scope.locator(selector);
      const total = Math.min(await controls.count(), 8);
      const findings: Finding[] = [];
      let exercised = 0;
      for (let index = 0; index < total; index++) {
        const control = controls.nth(index);
        if (!(await control.isVisible()) || !(await control.isEnabled()))
          continue;
        const kind = await control.evaluate((element) =>
          element.matches(
            'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], [role="radio"]',
          )
            ? "space"
            : "enter",
        );
        await control.focus();
        const handle = await control.elementHandle();
        if (!handle) continue;
        // Watch the rest of the page while the control is used: a filter changes the content around
        // it, and a checkbox or toggle that changes nothing else is not a filter.
        await handle.evaluate((element) => {
          const holder = window as unknown as {
            __loupeObserver?: MutationObserver;
            __loupeChanges?: number;
          };
          holder.__loupeObserver?.disconnect();
          holder.__loupeChanges = 0;
          holder.__loupeObserver = new MutationObserver((records) => {
            for (const record of records)
              if (record.target !== element && !element.contains(record.target))
                holder.__loupeChanges = (holder.__loupeChanges ?? 0) + 1;
          });
          holder.__loupeObserver.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
            attributeFilter: ["hidden", "style", "class", "aria-hidden"],
          });
        });
        await page.keyboard.press(kind === "space" ? "Space" : "Enter");
        await settle(page, 250);
        const changes = await page.evaluate(() => {
          const holder = window as unknown as {
            __loupeObserver?: MutationObserver;
            __loupeChanges?: number;
          };
          holder.__loupeObserver?.disconnect();
          const count = holder.__loupeChanges ?? 0;
          delete holder.__loupeObserver;
          delete holder.__loupeChanges;
          return count;
        });
        if (changes === 0) {
          await handle.dispose();
          continue;
        }
        exercised++;
        const verdict = await page.evaluate((before) => {
          const roleOf = (element: Element) =>
            element.getAttribute("role") ||
            (element.tagName === "BUTTON"
              ? "button"
              : element instanceof HTMLInputElement
                ? element.type
                : element.tagName.toLowerCase());
          const nameOf = (element: Element) =>
            (
              element.getAttribute("aria-label") ||
              (element as HTMLInputElement).labels?.[0]?.textContent ||
              element.textContent ||
              ""
            ).trim();
          const active = document.activeElement;
          if (!active || active === document.body)
            return "focus fell to the body";
          if (active === before) return null;
          return roleOf(active) === roleOf(before) &&
            nameOf(active) === nameOf(before)
            ? null
            : `focus moved to ${roleOf(active)} "${nameOf(active).slice(0, 30)}" instead of ${roleOf(before)} "${nameOf(before).slice(0, 30)}"`;
        }, handle);
        if (verdict)
          findings.push({
            message: `after activating the filter control, ${verdict}; expected the same node or one with the same role and name`,
          });
        await handle.dispose();
      }
      if (exercised === 0)
        return {
          status: "not-applicable",
          reason:
            "No filter or toggle control in scope changed the content around it when activated.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-173",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen draws an already-open dialog with a painted focus ring; it has no opener to activate and no focus to observe, so activeElement is the body in both stages. The check needs a real open-the-dialog sequence.",
    },
    async run({ page, scope }) {
      const indexes = await openerIndexes(scope);
      const openers = scope.locator(OPENER_SELECTOR);
      const findings: Finding[] = [];
      let exercised = false;
      let uncertain = false;
      try {
        for (const index of indexes) {
          const opener = openers.nth(index);
          const { revealed, uncertain: promisedOnly } = await openWithEnter(page, opener);
          if (promisedOnly) uncertain = true;
          if (!revealed) {
            await clearRevealMarks(page);
            continue;
          }
          const verdict = await opener.evaluate(async (openerElement) => {
            const region = document.querySelector("[data-loupe-region]");
            if (!region) return null;
            const dialogSelector =
              'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
            const dialog =
              region.closest(dialogSelector) ??
              region.querySelector(dialogSelector) ??
              region;
            const declared = dialog.matches(dialogSelector);
            // A region that is not declared a dialog counts as one only when it floats over the page
            // (position: fixed) and has a heading, or when the opener announces a dialog. An accordion
            // panel or a menu is not a dialog and gets no focus-move requirement.
            let overlay = false;
            for (
              let node: Element | null = dialog;
              node && node !== document.body;
              node = node.parentElement
            )
              if (getComputedStyle(node).position === "fixed") overlay = true;
            const announced =
              openerElement.getAttribute("aria-haspopup") === "dialog";
            if (
              !declared &&
              !announced &&
              !(overlay && dialog.querySelector("h1,h2,h3,h4,[role=heading]"))
            )
              return null;
            // The rule waits for the dialog to finish opening; allow up to a second for focus to move.
            for (let waited = 0; waited < 1000; waited += 25) {
              const current = document.activeElement;
              if (
                current &&
                dialog.contains(current) &&
                current !== openerElement
              )
                break;
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            const active = document.activeElement;
            if (!active || !dialog.contains(active) || active === openerElement)
              return {
                message: `after opening, focus is on ${active ? active.tagName.toLowerCase() : "nothing"} outside the dialog; dialog.contains(activeElement) must be true`,
              };
            const name = (
              active.getAttribute("aria-label") ||
              active.textContent ||
              ""
            ).trim();
            const verb = /\b(delete|remove|discard)\b/i;
            const negated = /\b(don['’]?t|do not|never|keep|cancel|no)\b/i.test(
              name,
            );
            // A dialog confirms a destructive action when its own text or its opener names the verb.
            const destructive = verb.test(
              `${openerElement.textContent ?? ""} ${dialog.textContent ?? ""}`,
            );
            if (destructive && verb.test(name) && !negated)
              return {
                message: `focus lands on the destructive control "${name.slice(0, 30)}"; it should land on a safe control`,
              };
            return { message: "" };
          });
          if (verdict === null) {
            await page.keyboard.press("Escape");
            await clearRevealMarks(page);
            continue;
          }
          exercised = true;
          if (verdict.message) findings.push({ message: verdict.message });
          await page.keyboard.press("Escape");
          await clearRevealMarks(page);
        }
      } finally {
        await clearRevealMarks(page);
      }
      if (uncertain && findings.length === 0)
        return { status: "not-verified", reason: "The opener announced a dialog, but focus in an unmarked region cannot verify the dialog opened." };
      if (!exercised)
        return {
          status: "not-applicable",
          reason: "No control in scope opens a dialog.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-174",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check runs at a 375px viewport while tabbing through a form with a position: fixed or sticky bar; the specimen's total bar is position: absolute inside a mock box and its focus ring is painted, so no real focus stop or viewport exists to measure.",
    },
    async run({ page, scope }) {
      const original =
        page.viewportSize() ??
        (await page.evaluate(() => ({
          width: window.innerWidth,
          height: window.innerHeight,
        })));
      const findings: Finding[] = [];
      let stops = 0;
      try {
        await page.setViewportSize({ width: 375, height: original.height });
        await page.waitForTimeout(100);
        const anchored = await page.evaluate(
          () =>
            [...document.querySelectorAll<HTMLElement>("body *")].filter(
              (element) => {
                const position = getComputedStyle(element).position;
                const box = element.getBoundingClientRect();
                return (
                  (position === "fixed" || position === "sticky") &&
                  box.width > 0 &&
                  box.height > 0
                );
              },
            ).length,
        );
        if (anchored === 0)
          return {
            status: "not-applicable",
            reason: "No fixed or sticky element on the page.",
          };
        ({ stops } = await walkTabStops(page, scope, async () => {
          const overlap = await page.evaluate(() => {
            const focused = document.activeElement as HTMLElement | null;
            if (!focused || focused === document.body) return null;
            const box = focused.getBoundingClientRect();
            for (const element of document.querySelectorAll<HTMLElement>(
              "body *",
            )) {
              const style = getComputedStyle(element);
              const position = style.position;
              if (position !== "fixed" && position !== "sticky") continue;
              if (element.contains(focused)) continue;
              // A layer that is invisible or lets clicks through does not cover what is under it.
              if (
                style.visibility === "hidden" ||
                Number(style.opacity) === 0 ||
                style.pointerEvents === "none"
              )
                continue;
              const other = element.getBoundingClientRect();
              const width =
                Math.min(box.right, other.right) -
                Math.max(box.left, other.left);
              const height =
                Math.min(box.bottom, other.bottom) -
                Math.max(box.top, other.top);
              if (width > 0 && height > 0)
                return `${Math.round(width * height)}px² overlap between focused ${focused.tagName.toLowerCase()} and a ${position} ${element.tagName.toLowerCase()}`;
            }
            return null;
          });
          if (overlap) findings.push({ message: `${overlap}; limit 0px²` });
        }));
      } finally {
        await page.setViewportSize(original);
      }
      if (stops === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-175",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The defect specimen is a non-focusable div that only looks like a dropdown, with no role or aria attributes, so no semantic selector can find it; the fixed stage is a native select, which the listbox probe correctly leaves to the browser.",
    },
    async run({ page, scope }) {
      const triggers = scope.locator(
        '[aria-haspopup="listbox"], [role="combobox"]:not(input):not(select)',
      );
      const total = Math.min(await triggers.count(), 4);
      const findings: Finding[] = [];
      let exercised = 0;
      const readState = (trigger: Locator) =>
        trigger.evaluate((element) => ({
          expanded: element.getAttribute("aria-expanded"),
          value:
            (element as HTMLInputElement).value ||
            (element.textContent ?? "").trim(),
          active:
            element.getAttribute("aria-activedescendant") ||
            document.activeElement?.getAttribute("aria-activedescendant") ||
            (document.activeElement && document.activeElement !== element
              ? (document.activeElement.textContent ?? "").trim()
              : ""),
          activeText: (() => {
            const id = element.getAttribute("aria-activedescendant") || document.activeElement?.getAttribute("aria-activedescendant");
            const described = id ? document.getElementById(id) : null;
            const source =
              described ??
              (document.activeElement && document.activeElement !== element
                ? document.activeElement
                : null);
            return (source?.textContent ?? "").trim();
          })(),
          focused: document.activeElement === element,
        }));
      for (let index = 0; index < total; index++) {
        const trigger = triggers.nth(index);
        if (!(await trigger.isVisible())) continue;
        exercised++;
        const label = (
          (await trigger.getAttribute("aria-label")) ??
          (await trigger.textContent()) ??
          "dropdown"
        )
          .trim()
          .slice(0, 30);
        const before = await readState(trigger);
        await trigger.focus();
        await page.keyboard.press("ArrowDown");
        await settle(page, 150);
        let opened = await readState(trigger);
        if (opened.expanded !== "true") {
          await trigger.focus();
          await page.keyboard.press("Enter");
          await settle(page, 150);
          opened = await readState(trigger);
        }
        if (opened.expanded !== "true") {
          findings.push({
            message: `"${label}": ArrowDown and Enter leave aria-expanded=${opened.expanded}; the popup must open with aria-expanded="true"`,
          });
          continue;
        }
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(100);
        const moved = await readState(trigger);
        if (moved.active === opened.active)
          findings.push({
            message: `"${label}": ArrowDown does not change the active option`,
          });
        await page.keyboard.press("Enter");
        await settle(page, 150);
        const selected = await readState(trigger);
        if (selected.expanded === "true" || selected.value === before.value)
          findings.push({
            message: `"${label}": Enter leaves expanded=${selected.expanded} and value "${selected.value.slice(0, 30)}" (was "${before.value.slice(0, 30)}"); it must select and close`,
          });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(100);
        const escaped = await readState(trigger);
        if (escaped.expanded === "true" || !escaped.focused)
          findings.push({
            message: `"${label}": Escape leaves expanded=${escaped.expanded} focus-on-trigger=${escaped.focused}; it must close and return focus to the trigger`,
          });
        // Type-ahead: with the popup open, a typed letter moves to the option that starts with it.
        await trigger.focus();
        await page.keyboard.press("Enter");
        await settle(page, 150);
        // A picker can reopen with the selected label or a previous query.
        // Clear it before enumerating options so we test against the full list.
        const search = page.locator('input:is([role="combobox"],[role="searchbox"],[type="search"]):focus:enabled:not([readonly])');
        if (await search.count() && await search.inputValue()) {
          await search.clear();
          await settle(page, 150);
        }
        const plan = await trigger.evaluate((element) => {
          const input = document.activeElement;
          const searchable = input instanceof HTMLInputElement &&
            input.matches(':is([role="combobox"],[role="searchbox"],[type="search"]):enabled:not([readonly])');
          const controls = (searchable && input.getAttribute("aria-controls")) || element.getAttribute("aria-controls");
          const list = controls ? document.getElementById(controls) : null;
          const options = [
            ...(list ?? document).querySelectorAll<HTMLElement>(
              '[role="option"]',
            ),
          ].filter((option) => {
            const box = option.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          });
          const nameOf = (option: Element) =>
            (option.textContent ?? "").trim().toLowerCase();
          const activeId = element.getAttribute("aria-activedescendant");
          const activeOption = activeId
            ? document.getElementById(activeId)
            : (document.activeElement as HTMLElement | null);
          const activeName = activeOption ? nameOf(activeOption) : "";
          if (searchable) {
            // A query that matches every option cannot distinguish a working
            // filter from an input that simply echoes the keystrokes.
            const names = options.map(nameOf);
            for (const expected of names) {
              for (let length = 1; length <= expected.length; length++) {
                const query = expected.slice(0, length);
                if (names.some(name => !name.includes(query)))
                  return { query, expected, searchable: true, listId: controls };
              }
            }
            return null;
          }
          const initials = options.map((option) => nameOf(option).charAt(0));
          // A letter that starts exactly one option other than the current one has one right answer.
          const target = options.find((option) => {
            const letter = nameOf(option).charAt(0);
            return (
              /[a-z0-9]/.test(letter) &&
              nameOf(option) !== activeName &&
              initials.filter((initial) => initial === letter).length === 1 &&
              activeName.charAt(0) !== letter
            );
          });
          return target
            ? { query: nameOf(target).charAt(0), expected: nameOf(target), searchable: false }
            : null;
        });
        if (plan) {
          await page.keyboard.type(plan.query);
          await settle(page, 150);
          const typed = await readState(trigger);
          if (plan.searchable) {
            const filtered = await page.evaluate(({ query, expected, listId }) => {
              const input = document.activeElement;
              if (!(input instanceof HTMLInputElement) || input.value.toLowerCase() !== query) return false;
              const list = listId ? document.getElementById(listId) : null;
              const names = [...(list ?? document).querySelectorAll('[role="option"]')]
                .filter(option => option.checkVisibility({ visibilityProperty: true }))
                .map(option => (option.textContent ?? "").trim().toLowerCase());
              return names.includes(expected) && names.every(name => name.includes(query));
            }, plan);
            if (!filtered) findings.push({
              message: `"${label}": typing "${plan.query}" must keep "${plan.expected}" and filter out unrelated options`,
            });
          } else if (!typed.activeText.toLowerCase().startsWith(plan.query)) {
            findings.push({
              message: `"${label}": typing "${plan.query}" leaves the active option as "${typed.activeText.slice(0, 30)}"; it must move to "${plan.expected.slice(0, 30)}"`,
            });
          }
        }
        await page.keyboard.press("Escape");
      }
      if (exercised === 0)
        return {
          status: "not-applicable",
          reason: "No custom listbox trigger in scope.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-176",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The defect specimen builds its link and button from spans styled with ux-a and ux-btn, so the rendered DOM contains no a[href] or button element for the nesting query to find; the defect is only visible in the stage's description of the screen reader output.",
    },
    async run({ scope }) {
      const findings = await scope.evaluate((root) => {
        const interactive =
          'button, input:not([type="hidden"]), select, textarea, a[href], [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
        const found: { message: string; element: string }[] = [];
        for (const inner of root.querySelectorAll<HTMLElement>(interactive)) {
          const link = inner.parentElement?.closest("a[href]");
          if (link)
            found.push({
              message: `${inner.tagName.toLowerCase()} is nested inside a[href]; limit 0 interactive descendants`,
              element: inner.tagName.toLowerCase(),
            });
          const button = inner.parentElement?.closest("button");
          if (button && inner.matches("a[href], button"))
            found.push({
              message: `${inner.tagName.toLowerCase()} is nested inside a button; limit 0`,
              element: inner.tagName.toLowerCase(),
            });
        }
        return found;
      });
      const anything = await scope.locator("a[href], button").count();
      if (anything === 0 && findings.length === 0)
        return {
          status: "not-applicable",
          reason: "No links or buttons in scope.",
        };
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-177",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The defect specimen is a plain button with no aria-expanded or aria-controls and no script, so it is not recognisable as a disclosure and there is nothing to toggle; the fixed stage is likewise static markup.",
    },
    async run({ page, scope }) {
      const toggles = scope.locator(
        'button[aria-expanded], [role="button"][aria-expanded], button[aria-controls], [role="button"][aria-controls]',
      );
      const present = await toggles.count();
      const total = Math.min(present, 8);
      const findings: Finding[] = [];
      const skipped = new Map<string, number>();
      const skipFor = (reason: string, count = 1) =>
        skipped.set(reason, (skipped.get(reason) ?? 0) + count);
      if (present > total) skipFor("past the first 8", present - total);
      let exercised = 0;
      for (let index = 0; index < total; index++) {
        const toggle = toggles.nth(index);
        if (!(await toggle.isVisible()) || !(await toggle.isEnabled()))
          continue;
        const skip = await toggle.evaluate((element) =>
          element.matches(
            '[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"], [role="tab"], [role="menuitem"]',
          ),
        );
        if (skip) continue;
        const handle = await toggle.elementHandle();
        const refusal =
          handle && (await refusalOf(handle, { contentOnly: false }));
        // What this rule counts as a disclosure is decided by the selectors above.
        if (refusal && !/^not-/.test(refusal)) {
          skipFor(refusal);
          continue;
        }
        if (!handle) continue;
        exercised++;
        let notDisclosure = false;
        // From here on only this element counts. The toggle at this position can be another one after a press.
        const read = () =>
          handle.evaluate((element) => {
            // aria-controls is a list of ids.
            const id = element.getAttribute("aria-controls")?.trim() || null;
            const targets = (id ?? "")
              .split(/\s+/)
              .filter(Boolean)
              .map((one) => document.getElementById(one));
            const shown = (target: HTMLElement) => {
              const box = target.getBoundingClientRect();
              const style = getComputedStyle(target);
              return (
                box.width > 0 &&
                box.height > 0 &&
                style.visibility !== "hidden" &&
                Number(style.opacity) > 0 &&
                !target.closest("[hidden], [inert]")
              );
            };
            return {
              expanded: element.getAttribute("aria-expanded"),
              controls: id,
              targetFound: id ? targets.every(Boolean) : null,
              visible: targets.some(Boolean)
                ? targets.some((target) => !!target && shown(target))
                : null,
              connected: element.isConnected,
            };
          });
        const label = (
          (await toggle.getAttribute("aria-label")) ??
          (await toggle.textContent()) ??
          ""
        )
          .trim()
          .slice(0, 30);
        for (const method of ["click", "Enter"] as const) {
          let before = await read();
          const resting = before.expanded;
          const refused = await pressToggle(page, handle, method, {
            contentOnly: false,
            beforePress: async () => {
              before = await read();
            },
          });
          if (refused === "unable to take the keyboard focus") {
            findings.push({
              message: `"${label}" can't take the keyboard focus, so Enter never reaches it`,
            });
            break;
          }
          if (refused) {
            skipFor(refused);
            // After a click that was measured, the finding or the pass from it still stands.
            notDisclosure = method === "click";
            break;
          }
          // Give a transition time to finish: judge the state once it stops changing, up to a second.
          let after = await read();
          const problemsOf = (state: typeof after) => {
            const problems: string[] = [];
            if (state.expanded !== "true" && state.expanded !== "false")
              problems.push(`aria-expanded is ${state.expanded}`);
            // Arriving there may have opened it, as a menu that follows the pointer does. A click may then close it or
            // keep it open, so only a press that found it as it was has to change it.
            else if (
              state.expanded === before.expanded &&
              before.expanded === resting
            )
              problems.push(
                `aria-expanded stayed "${state.expanded}" after ${method}`,
              );
            if (state.controls && !state.targetFound)
              problems.push(
                `aria-controls="${state.controls}" matches no element`,
              );
            if (
              state.visible !== null &&
              state.visible !== (state.expanded === "true")
            )
              problems.push(
                `panel is ${state.visible ? "visible" : "hidden"} while aria-expanded="${state.expanded}"`,
              );
            return problems;
          };
          // Five 200 ms windows of the page's own time, as before, but the clock runs them at once; a CSS transition
          // that is still running is waited out in real time before each read.
          for (let wait = 0; wait < 5 && problemsOf(after).length > 0; wait++) {
            await advance(page, 200);
            await quiet(page, 200, 60);
            after = await read();
          }
          // A "Show more" that takes itself away has nothing left to say whether it is open.
          if (!after.connected) {
            skipFor("gone after one press");
            notDisclosure = true;
            break;
          }
          const problems = problemsOf(after);
          // A control with aria-controls but no aria-expanded is a disclosure only if it shows and
          // hides its target; a carousel arrow or a tab that merely names its panel is not one.
          if (
            before.expanded === null &&
            after.expanded === null &&
            before.visible === after.visible
          ) {
            notDisclosure = true;
            break;
          }
          if (problems.length > 0)
            findings.push({
              message: `"${label}" after ${method}: ${problems.join("; ")}`,
            });
        }
        if (notDisclosure) exercised--;
      }
      if (findings.length > 0) return { status: "fail", findings };
      const note = describeSkipped(skipped);
      if (exercised === 0)
        return note
          ? { status: "not-verified", reason: note }
          : {
              status: "not-applicable",
              reason: "No disclosure toggle in scope.",
            };
      return note ? { status: "pass", note } : { status: "pass" };
    },
  },
  {
    id: "UI-178",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        const clickable: number[] = [];
        let checked = 0;
        [...root.querySelectorAll<HTMLLabelElement>("label")].forEach(
          (label, index) => {
            const box = label.getBoundingClientRect();
            if (box.width === 0 || box.height === 0) return;
            const modal = document.querySelector("dialog:modal");
            if (label.closest("[inert]") || (modal && !label.closest("dialog:modal"))) return;
            if (label.htmlFor || label.control) {
              checked++;
              if (!label.control) {
                findings.push({
                  message: `label for="${label.htmlFor}" has label.control === null; it must point at a real control`,
                  element: `label[for=${label.htmlFor}]`,
                });
              } else {
                const control = label.control as HTMLInputElement;
                const type = control.type;
                // Clicking a label changes what some controls hold or opens a picker, so only
                // clicks that leave the page as it was are made: text-like fields, selects,
                // checkboxes (clicked twice to restore them) and a radio that is already chosen.
                const safe =
                  control instanceof HTMLSelectElement ||
                  control instanceof HTMLTextAreaElement ||
                  type === "checkbox" ||
                  (type === "radio" && control.checked) ||
                  /^(text|search|email|url|tel|password|number)$/.test(type);
                if (
                  // A visually hidden label still needs the association above.
                  box.width > 1 && box.height > 1 &&
                  label.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
                  !control.matches(":disabled") &&
                  safe &&
                  !label.querySelector("a, button")
                )
                  clickable.push(index);
              }
            } else {
              // A label with no for and nothing inside it is a group caption unless a field sits
              // right beside it with no label of its own, which is what a forgotten for looks like.
              const neighbours = [
                label.nextElementSibling,
                label.previousElementSibling,
              ];
              const orphaned = neighbours
                .map((neighbour) =>
                  neighbour?.matches("input, select, textarea")
                    ? (neighbour as HTMLInputElement)
                    : (neighbour?.querySelector<HTMLInputElement>(
                        "input, select, textarea",
                      ) ?? null),
                )
                .find(
                  (field) =>
                    field &&
                    !["hidden", "submit", "button", "reset", "image"].includes(
                      field.type,
                    ) &&
                    (field.labels?.length ?? 0) === 0 &&
                    !field.getAttribute("aria-label")?.trim(),
                );
              checked++;
              if (orphaned)
                findings.push({
                  message: `label "${(label.textContent ?? "").trim().slice(0, 30)}" has no for and wraps no control (label.control === null) while the unlabelled ${orphaned.tagName.toLowerCase()} beside it is left without a label`,
                  element: "label",
                });
            }
          },
        );
        for (const control of root.querySelectorAll<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >("input, select, textarea")) {
          const type = (control as HTMLInputElement).type;
          if (["hidden", "submit", "button", "reset", "image"].includes(type))
            continue;
          const box = control.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          checked++;
          const labelledby = control.getAttribute("aria-labelledby");
          const named =
            (control.labels?.length ?? 0) >= 1 ||
            !!control.getAttribute("aria-label")?.trim() ||
            (!!labelledby &&
              labelledby
                .split(/\s+/)
                .some((id) =>
                  document.getElementById(id)?.textContent?.trim(),
                ));
          if (!named)
            findings.push({
              message: `${control.tagName.toLowerCase()}${control.id ? "#" + control.id : ""} has labels.length 0 and no aria-label or aria-labelledby`,
              element: `${control.tagName.toLowerCase()}${control.id ? "#" + control.id : ""}`,
            });
        }
        return { findings, clickable, checked };
      });
      const labels = scope.locator("label");
      const missed: number[] = [];
      for (const index of outcome.clickable) {
        const label = labels.nth(index);
        try {
          await label.click({ timeout: 1500 });
          const focused = await label.evaluate(
            (element) =>
              (element as HTMLLabelElement).control === document.activeElement,
          );
          // Put a toggled checkbox back as it was.
          const toggled = await label.evaluate(
            (element) =>
              (element as HTMLLabelElement).control?.matches(
                'input[type="checkbox"]',
              ) ?? false,
          );
          if (toggled) await label.click({ timeout: 1500 });
          if (!focused)
            outcome.findings.push({
              message: `clicking the label "${((await label.textContent()) ?? "").trim().slice(0, 30)}" does not focus its control`,
              element: "label",
            });
        } catch {
          missed.push(index + 1);
        }
      }
      if (missed.length && !outcome.findings.length) return {
        status: "not-verified",
        reason: `Could not activate visible label(s) ${missed.join(", ")}.`,
      };
      if (outcome.checked === 0)
        return {
          status: "not-applicable",
          reason: "No labels or form controls in scope.",
        };
      return outcome.findings.length > 0
        ? { status: "fail", findings: outcome.findings }
        : { status: "pass" };
    },
  },
];

export const probes: Probe[] = probeList.map(withClock);
