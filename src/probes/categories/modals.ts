import type { Locator, Page } from "playwright";
import {
  countOpen,
  isLayerOpen,
  type OpenCheckWindow,
  withOpenCheck,
} from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

/*
 * Shared page-side helpers. Playwright serializes each function by its source, so every function passed to
 * `evaluate` must be self-contained: it cannot call another function in this file.
 */

/**
 * Tags the open dialogs inside `root` with `data-loupe-modal`. A dialog is `dialog[open]`, `[role=dialog]`,
 * `[role=alertdialog]` or `[aria-modal=true]`; when none is present it falls back to a dimmed overlay that
 * covers its container (a modal built from plain elements) and tags the overlay's largest child. With
 * `modalOnly`, a semantic dialog counts only when it is modal (aria-modal, `:modal`, or inside a covering
 * overlay). With `keepOpen`, a dialog that was tagged before stays tagged when a smaller window leaves it above or
 * below the screen, unless the page hid it or slid it off to the side. Returns how many were tagged.
 */
function tagModals(
  root: Element,
  options: { modalOnly: boolean; keepOpen?: boolean },
): number {
  const attribute = "data-loupe-modal";
  const wasOpen = new Set(
    options.keepOpen ? document.querySelectorAll(`[${attribute}]`) : [],
  );
  const isStillOpen = (element: Element) => {
    const box = element.getBoundingClientRect();
    return (
      wasOpen.has(element) &&
      element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) &&
      !element.closest("[inert], [aria-hidden=true]") &&
      box.height > 0 &&
      box.right > 0 &&
      box.left < innerWidth
    );
  };
  for (const old of document.querySelectorAll(`[${attribute}]`))
    old.removeAttribute(attribute);
  const isVisible = (element: Element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      box.width > 0 &&
      box.height > 0
    );
  };
  const area = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.width * box.height;
  };
  const coversContainer = (element: Element) => {
    const style = getComputedStyle(element);
    if (style.position !== "fixed" && style.position !== "absolute")
      return false;
    if (element === document.body || element === document.documentElement)
      return false;
    const box = element.getBoundingClientRect();
    let containerWidth = innerWidth;
    let containerHeight = innerHeight;
    if (style.position === "absolute") {
      const parent = (element as HTMLElement).offsetParent;
      if (!parent || parent === document.body) return false;
      const parentBox = parent.getBoundingClientRect();
      containerWidth = parentBox.width;
      containerHeight = parentBox.height;
    }
    return (
      box.width >= containerWidth * 0.9 && box.height >= containerHeight * 0.9
    );
  };
  const isDimmed = (element: Element) => {
    const style = getComputedStyle(element);
    const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
    const alpha = match ? (match[1]?.split(",")[3] ?? "1") : "0";
    return Number.parseFloat(alpha) > 0 || style.backdropFilter !== "none";
  };
  const hasCoveringAncestor = (element: Element) => {
    for (
      let ancestor = element.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      if (coversContainer(ancestor)) return true;
    }
    return false;
  };
  const isModal = (element: Element) => {
    if (element.getAttribute("aria-modal") === "true") return true;
    try {
      if (element.tagName === "DIALOG" && element.matches(":modal"))
        return true;
    } catch {
      // `:modal` is unsupported; fall through to the overlay check.
    }
    return hasCoveringAncestor(element);
  };

  const selector =
    'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
  const candidates = [
    ...(root.matches(selector) ? [root] : []),
    ...root.querySelectorAll(selector),
  ].filter((element) => isOpen?.(element) || isStillOpen(element));
  const tagged = candidates.filter(
    (element) => !options.modalOnly || isModal(element),
  );
  if (tagged.length === 0) {
    for (const element of root.querySelectorAll("*")) {
      if (!isVisible(element) || !coversContainer(element)) continue;
      if (!isDimmed(element) || !isOpen?.(element)) continue;
      // The dialog is the overlay's child that looks like a surface: an opaque background, a shadow or a border.
      // It may be taller than the overlay, which is the very defect UI-105 looks for, so size cannot be the test.
      const hasSurface = (child: Element) => {
        const style = getComputedStyle(child);
        const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
        const alpha = match
          ? Number.parseFloat(match[1]?.split(",")[3] ?? "1")
          : 0;
        return (
          alpha >= 0.9 ||
          style.boxShadow !== "none" ||
          Number.parseFloat(style.borderTopWidth) > 0
        );
      };
      let level = [...element.children].filter(isVisible);
      let dialog: Element | undefined;
      for (let depth = 0; depth < 3 && !dialog && level.length > 0; depth++) {
        dialog = level.filter(hasSurface).sort((a, b) => area(b) - area(a))[0];
        if (!dialog)
          level = level.flatMap((child) =>
            [...child.children].filter(isVisible),
          );
      }
      if (dialog) tagged.push(dialog);
    }
  }
  for (const element of tagged) element.setAttribute(attribute, "");
  return tagged.length;
}

/** Removes every temporary attribute a probe in this file set. */
function untag(root: Element): void {
  for (const attribute of [
    "data-loupe-modal",
    "data-loupe-scroller",
    "data-loupe-toast",
    "data-loupe-fresh",
    "data-loupe-before",
    "data-loupe-tip",
  ]) {
    for (const element of document.querySelectorAll(`[${attribute}]`))
      element.removeAttribute(attribute);
  }
  void root;
}

/**
 * Tags visible toasts inside `root` with `data-loupe-toast`: live regions, toast-library elements and
 * elements whose class names a toast or snackbar. A wrapper that holds several toasts is replaced by them.
 * Returns how many were tagged.
 */
function tagToasts(root: Element): number {
  const attribute = "data-loupe-toast";
  for (const old of document.querySelectorAll(`[${attribute}]`))
    old.removeAttribute(attribute);
  const isVisible = (element: Element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number.parseFloat(style.opacity) > 0 &&
      box.width > 0 &&
      box.height > 0
    );
  };
  const selector =
    '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), [data-sonner-toast], [class*="toast" i], [class*="snackbar" i]';
  const matched = [
    ...(root.matches(selector) ? [root] : []),
    ...root.querySelectorAll(selector),
  ];
  // role=status and aria-live are also used for badges and inline messages. A live region counts as a toast only
  // when it floats over the page (positioned, fixed or sticky) or the markup names it a toast.
  const floats = (element: Element) => {
    for (
      let current: Element | null = element;
      current && current !== document.body;
      current = current.parentElement
    ) {
      if (
        ["fixed", "sticky", "absolute"].includes(
          getComputedStyle(current).position,
        )
      )
        return true;
    }
    return false;
  };
  const namedToast = (element: Element) =>
    element.hasAttribute("data-sonner-toast") ||
    /toast|snackbar/i.test(String(element.getAttribute("class") ?? ""));
  const candidates = matched.filter(
    (element) => namedToast(element) || floats(element),
  );
  const candidateSet = new Set(candidates);
  // With `includeWithin` false the walk stops before `within`, so a wrapper that is itself a candidate does not
  // hide the toasts inside it.
  const hasCandidateAncestor = (
    element: Element,
    within: Element,
    includeWithin = true,
  ) => {
    for (
      let ancestor = element.parentElement;
      ancestor && ancestor !== (includeWithin ? within.parentElement : within);
      ancestor = ancestor.parentElement
    ) {
      if (candidateSet.has(ancestor)) return true;
    }
    return false;
  };
  const isWrapper = (element: Element) =>
    element.matches('[role="log"], [aria-live]') ||
    /container|region|viewport|stack|wrapper|list|toaster/i.test(
      String(element.getAttribute("class") ?? ""),
    );
  const expand = (element: Element): Element[] => {
    const inner = candidates.filter(
      (candidate) =>
        candidate !== element &&
        element.contains(candidate) &&
        !hasCandidateAncestor(candidate, element, false),
    );
    if (isWrapper(element) && inner.length >= 1) return inner.flatMap(expand);
    // A floating live region whose children are plain, identically shaped elements is a stack of toasts even when
    // no class or role names them. Lists of options and rows are results, not toasts.
    if (
      inner.length === 0 &&
      element.matches('[role="log"], [aria-live]:not([aria-live="off"])') &&
      !element.matches(
        '[role="listbox"], [role="menu"], [role="grid"], [role="table"], [role="tree"], ul, ol, table',
      )
    ) {
      const children = [...element.children].filter(
        (child) =>
          isVisible(child) && (child.textContent ?? "").trim().length > 0,
      );
      const shape = (child: Element) =>
        `${child.tagName}|${child.getAttribute("class") ?? ""}`;
      // Each toast in a stack is its own card; the parts of one toast (title, message, action) are not.
      const isCard = (child: Element) => {
        const style = getComputedStyle(child);
        const background = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
        const alpha = background
          ? Number.parseFloat(background[1]?.split(",")[3] ?? "1")
          : 0;
        return (
          alpha > 0 ||
          style.boxShadow !== "none" ||
          Number.parseFloat(style.borderTopWidth) > 0
        );
      };
      if (
        children.length >= 2 &&
        children.every((child) => shape(child) === shape(children[0]!)) &&
        children.every(isCard) &&
        !children.some((child) =>
          child.matches(
            '[role="option"], [role="menuitem"], [role="listitem"], [role="row"], [role="gridcell"], li, option, tr',
          ),
        )
      )
        return children;
    }
    return [element];
  };
  const topLevel = candidates.filter(
    (element) => !hasCandidateAncestor(element, root),
  );
  const toasts = new Set(
    topLevel
      .flatMap(expand)
      .filter(
        (element) =>
          isVisible(element) && (element.textContent ?? "").trim().length > 0,
      ),
  );
  for (const element of toasts) element.setAttribute(attribute, "");
  return toasts.size;
}

async function withModals(
  scope: Locator,
  modalOnly: boolean,
  body: (modals: Locator) => Promise<ProbeResult>,
): Promise<ProbeResult> {
  const count = await withOpenCheck(scope.page(), () =>
    scope.evaluate(tagModals, { modalOnly }),
  );
  if (count === 0) {
    return {
      status: "not-applicable",
      reason: modalOnly
        ? "No open modal dialog in scope."
        : "No open dialog in scope.",
    };
  }
  try {
    return await body(scope.locator("[data-loupe-modal]"));
  } finally {
    await scope.evaluate(untag).catch(() => {});
  }
}

const result = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

/**
 * Runs the page's own timers `milliseconds` forward at once. `withClock` installs the fake clock before every probe, so
 * a delayed toast, a timed close or a debounce is seen without waiting it out. A no-op without a clock.
 */
const advance = (page: Page, milliseconds: number): Promise<void> =>
  page.clock.runFor(milliseconds).catch(() => undefined);

/**
 * The window a fixed pause stood in for: let real-time work finish, then run the page's timers through the whole
 * `milliseconds`, then let whatever they started (an animation, a render) finish. A page that reacts promptly costs a
 * fraction of the pause, and a timer inside the window is still seen.
 */
const settle = async (
  page: Page,
  milliseconds = 250,
  quietFor = 80,
): Promise<void> => {
  await quiet(page, milliseconds, quietFor);
  if (milliseconds <= quietFor) return;
  await advance(page, milliseconds);
  await quiet(page, 150, 50);
};

/**
 * Waits for the page to go quiet: no DOM mutation, scroll or running finite animation for `quietFor` ms, giving up
 * after `milliseconds`. It covers what happens in real time (animations, responses, scrolling); the page's own timers
 * are advanced by `settle`.
 */
const quiet = async (
  page: Page,
  milliseconds = 250,
  quietFor = 80,
): Promise<void> => {
  if (milliseconds <= quietFor) return page.waitForTimeout(milliseconds);
  await page
    .evaluate(
      ({ cap, quiet }) =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            observer.disconnect();
            removeEventListener("scroll", arm, true);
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
          addEventListener("scroll", arm, { capture: true, passive: true });
          const limit = setTimeout(finish, cap);
          arm();
        }),
      { cap: milliseconds, quiet: quietFor },
    )
    .catch(() => page.waitForTimeout(Math.min(milliseconds, 150)));
};

const describeLocator = (modals: Locator, index: number) =>
  modals.nth(index).evaluate((element) => {
    const label =
      element.getAttribute("aria-label") ??
      element.querySelector("h1,h2,h3,h4,h5,h6")?.textContent?.trim();
    return `${element.tagName.toLowerCase()}${label ? ` "${label.slice(0, 40)}"` : ""}`;
  });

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
    id: "UI-101",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        await modals.evaluateAll((dialogs) => {
          for (const dialog of dialogs) {
            // A modal is often scrolled by its fixed overlay rather than by the dialog itself.
            const overlays: HTMLElement[] = [];
            for (
              let ancestor = dialog.parentElement;
              ancestor && ancestor !== document.body;
              ancestor = ancestor.parentElement
            ) {
              if (getComputedStyle(ancestor).position === "fixed")
                overlays.push(ancestor);
            }
            for (const element of [
              ...overlays,
              dialog,
              ...dialog.querySelectorAll<HTMLElement>("*"),
            ]) {
              const style = getComputedStyle(element);
              if (
                (style.overflowY === "auto" || style.overflowY === "scroll") &&
                element.scrollHeight > element.clientHeight + 1
              )
                element.setAttribute("data-loupe-scroller", "");
            }
          }
        });
        const scrollers = scope.locator("[data-loupe-scroller]");
        const total = await scrollers.count();
        if (total === 0) {
          return {
            status: "not-applicable",
            reason: "No scrollable region inside an open modal.",
          };
        }
        const findings: Finding[] = [];
        for (let index = 0; index < total; index++) {
          const scroller = scrollers.nth(index);
          await scroller.scrollIntoViewIfNeeded();
          const overscroll = await scroller.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return getComputedStyle(element).overscrollBehaviorY;
          });
          const box = await scroller.boundingBox();
          if (!box) continue;
          const before = await page.evaluate(() => window.scrollY);
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          for (let tick = 0; tick < 6; tick++) await page.mouse.wheel(0, 600);
          await settle(page, 300);
          const after = await page.evaluate(() => window.scrollY);
          const element = await scroller.evaluate(
            (node) =>
              `${node.tagName.toLowerCase()}${node.getAttribute("aria-label") ? `[aria-label="${node.getAttribute("aria-label")}"]` : ""}`,
          );
          if (after !== before) {
            findings.push({
              message: `window.scrollY moved ${after - before}px (limit 0) after 3600px of wheel input over the modal's scrolled-to-end container`,
              element,
            });
          }
          if (overscroll !== "contain" && overscroll !== "none") {
            findings.push({
              message: `overscroll-behavior-y is "${overscroll}" (limit: contain or none)`,
              element,
            });
          }
        }
        return result(findings);
      });
    },
  },
  {
    id: "UI-102",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen dialogs are static pictures: Escape does nothing in either stage, so the fixed control cannot show the dialog closing.",
    },
    async run({ page, scope }) {
      return withModals(scope, false, async (modals) => {
        const findings: Finding[] = [];
        const count = await modals.count();
        for (let index = 0; index < count; index++) {
          const dialog = modals.nth(index);
          const name = await describeLocator(modals, index);
          const closeButtons = dialog.getByRole("button", {
            name: /close|cancel|dismiss/i,
          });
          // One close control of at least 24x24 is enough; a small × beside a full-size Cancel is fine.
          let largest: { width: number; height: number } | null = null;
          let found = false;
          for (const button of await closeButtons.all()) {
            if (!(await button.isVisible())) continue;
            const box = await button.boundingBox();
            if (!box) continue;
            if (box.width >= 24 && box.height >= 24) {
              found = true;
              break;
            }
            if (
              !largest ||
              box.width * box.height > largest.width * largest.height
            )
              largest = box;
          }
          if (!found && largest) {
            findings.push({
              message: `the largest close control is ${Math.round(largest.width)}x${Math.round(largest.height)} CSS px (limit: at least one of 24x24)`,
              element: name,
            });
          } else if (!found) {
            findings.push({
              message:
                "no visible button named close, cancel or dismiss (limit: at least 1, 24x24 CSS px)",
              element: name,
            });
          }
        }
        // Escape handlers usually listen on the dialog or the document, so start from focus inside the dialog, as
        // it would be right after opening, when something else on the page holds focus.
        await modals.first().evaluate((dialog) => {
          if (dialog.contains(document.activeElement)) return;
          const target = dialog.querySelector<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])',
          );
          (target ?? (dialog as HTMLElement)).focus({ preventScroll: true });
        });
        await page.keyboard.press("Escape");
        await settle(page, 400);
        for (let index = 0; index < count; index++) {
          const dialog = modals.nth(index);
          if (await isLayerOpen(page, dialog)) {
            findings.push({
              message: "dialog is still visible after pressing Escape",
              element: await describeLocator(modals, index).catch(
                () => "dialog",
              ),
            });
          }
        }
        return result(findings);
      });
    },
  },
  {
    id: "UI-103",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The fixed specimen only shows a hint on an empty-form backdrop click and never closes, so the second half of the check (an empty form closes on backdrop click) cannot pass on the control.",
    },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        const dialog = modals.first();
        const field = dialog
          .locator(
            'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]',
          )
          .first();
        if ((await field.count()) === 0) {
          return {
            status: "not-applicable",
            reason: "The open modal has no editable field.",
          };
        }
        const read = () =>
          field.evaluate((element) =>
            element instanceof HTMLInputElement ||
            element instanceof HTMLTextAreaElement
              ? element.value
              : (element.textContent ?? ""),
          );
        if ((await read()).trim() === "") {
          await field.click();
          await page.keyboard.type("draft text");
        }
        const typed = await read();
        const box = await dialog.boundingBox();
        if (!box) return { status: "not-verified", reason: "No dialog box." };
        const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
        const clickOutside = async () => {
          const current = (await dialog.boundingBox()) ?? box;
          const points = [
            { x: current.x - 6, y: current.y + current.height / 2 },
            {
              x: current.x + current.width + 6,
              y: current.y + current.height / 2,
            },
            { x: current.x + current.width / 2, y: current.y - 6 },
            {
              x: current.x + current.width / 2,
              y: current.y + current.height + 6,
            },
          ];
          const point = points.find(
            (candidate) =>
              candidate.x >= 1 &&
              candidate.y >= 1 &&
              candidate.x < viewport.width - 1 &&
              candidate.y < viewport.height - 1,
          );
          if (!point) return false;
          await page.mouse.click(point.x, point.y);
          await settle(page, 300);
          return true;
        };
        const visibleDialogCount = () =>
          countOpen(
            page,
            'dialog[open], [role="dialog"], [role="alertdialog"]',
          );
        const dialogsBefore = await visibleDialogCount();
        if (!(await clickOutside())) {
          return {
            status: "not-verified",
            reason: "No point outside the dialog is inside the viewport.",
          };
        }
        const findings: Finding[] = [];
        const stillOpen = await isLayerOpen(page, dialog);
        if (stillOpen && (await visibleDialogCount()) > dialogsBefore) {
          // The page asked for confirmation instead of discarding the draft, which the rule allows. The
          // empty-form half cannot be checked cleanly with that prompt in the way.
          const kept = await read();
          if (kept !== typed) {
            findings.push({
              message: `field value changed from "${typed}" to "${kept}" after the backdrop click (limit: unchanged)`,
            });
          }
          return result(findings);
        }
        if (!stillOpen) {
          findings.push({
            message: `backdrop click closed the dialog with ${typed.length} typed characters (limit: stays open or confirms, value kept)`,
          });
          return result(findings);
        }
        const kept = await read();
        if (kept !== typed) {
          findings.push({
            message: `field value changed from "${typed}" to "${kept}" after the backdrop click (limit: unchanged)`,
          });
        }
        await field.evaluate((element) => {
          if (
            element instanceof HTMLInputElement ||
            element instanceof HTMLTextAreaElement
          ) {
            element.value = "";
            element.dispatchEvent(new Event("input", { bubbles: true }));
          } else element.textContent = "";
        });
        await clickOutside();
        if (await isLayerOpen(page, dialog)) {
          findings.push({
            message:
              "dialog stayed open after a backdrop click on an empty form (limit: closes)",
          });
        }
        return result(findings);
      });
    },
  },
  {
    id: "UI-104",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen stages are static pictures with tabindex=-1 buttons and a caption describing where focus ends up; real Tab presses never move focus out of them.",
    },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        const dialog = modals.first();
        const focusable = await dialog.evaluate(
          (element) =>
            element.querySelectorAll(
              'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ).length,
        );
        const presses = Math.max(2, focusable * 2);
        const findings: Finding[] = [];
        const outside = () =>
          dialog.evaluate((element) => {
            const active = document.activeElement;
            if (
              !active ||
              active === document.body ||
              active === document.documentElement
            )
              return null;
            if (element.contains(active)) return null;
            return `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`;
          });
        for (const direction of ["Tab", "Shift+Tab"]) {
          for (let press = 1; press <= presses; press++) {
            await page.keyboard.press(direction);
            const escaped = await outside();
            if (escaped) {
              findings.push({
                message: `${direction} press ${press} of ${presses} moved focus to ${escaped}, outside the dialog (limit: never)`,
                element: escaped,
              });
              return result(findings);
            }
          }
        }
        return result(findings);
      });
    },
  },
  {
    id: "UI-105",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The check resizes the window to 320x568 and 320x256 and compares the dialog to window.innerHeight; the specimen dialog sits inside a fixed-height mock, so resizing the page never changes what the stage measures.",
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original) {
        return {
          status: "not-verified",
          reason: "The page has no emulated viewport size to restore.",
        };
      }
      const tag = (keepOpen: boolean) =>
        withOpenCheck(page, () =>
          scope.evaluate(tagModals, { modalOnly: false, keepOpen }),
        );
      const count = await tag(false);
      if (count === 0) {
        return { status: "not-applicable", reason: "No open dialog in scope." };
      }
      const findings: Finding[] = [];
      try {
        for (const size of [
          { width: 320, height: 568 },
          { width: 320, height: 256 },
        ]) {
          await page.setViewportSize(size);
          await settle(page, 200);
          await tag(true);
          const issues = await scope.evaluate((root, viewport) => {
            const out: string[] = [];
            // Reachable by scrolling: the element sits in a scrollable box inside the dialog, or the dialog itself
            // sits in a scrollable fixed overlay (the pattern where the overlay, not the dialog, scrolls).
            const reachable = (element: Element, checkBottomOnly = false) => {
              // Chromium exposes a positioned box's containing block as its offset
              // parent (null for the viewport). Intervening wrappers can
              // neither scroll nor clip it. Use the same chain for both reads.
              const ancestors: Element[] = [];
              let box: Element | null = element;
              while (box) {
                box = box instanceof HTMLElement && ["absolute", "fixed"].includes(getComputedStyle(box).position)
                  ? box.offsetParent
                  : box.parentElement;
                if (!box || box === document.body) break;
                ancestors.push(box);
              }
              // A transform scales the visible client area, while scrollBy still
              // takes layout pixels. Measure again after each inner scroll.
              const verticalBounds = (current: Element) => {
                const rect = current.getBoundingClientRect();
                const scale = current instanceof HTMLElement && current.offsetHeight && rect.height
                  ? rect.height / current.offsetHeight : 1;
                const top = rect.top + current.clientTop * scale;
                return { top, bottom: top + current.clientHeight * scale, scale };
              };
              const initial = element.getBoundingClientRect();
              const start = checkBottomOnly ? initial.bottom : initial.top;
              // Track how far the target can move upward while remaining
              // inside every inner clip. A scroller adds travel, then its
              // client area and all outer clips constrain that travel.
              const saved: { element: Element; top: number; scale: number; low: number; high: number }[] = [];
              let low = 0, high = 0;
              for (const current of ancestors) {
                const style = getComputedStyle(current);
                if (style.display === "inline" || style.display === "contents") continue;
                if (!["auto", "scroll", "hidden", "clip"].includes(style.overflowY)) continue;
                const { top, bottom, scale } = verticalBounds(current);
                if (["auto", "scroll"].includes(style.overflowY)) {
                  saved.push({ element: current, top: current.scrollTop, scale, low, high });
                  low -= current.scrollTop * scale;
                  high += (current.scrollHeight - current.clientHeight - current.scrollTop) * scale;
                }
                low = Math.max(low, initial.bottom - bottom);
                high = Math.min(high, start - top);
                if (low > high + 0.5) return false;
              }
              low = Math.max(low, initial.bottom - innerHeight);
              high = Math.min(high, start);
              if (low > high + 0.5) return false;
              try {
                // Work back from the viewport to distribute movement across
                // nested scrollports. Verify actual geometry after scrolling.
                let shift = low <= 0 && high >= 0 ? 0 : (low + high) / 2;
                for (const entry of saved.toReversed()) {
                  const inner = Math.max(entry.low, Math.min(shift, entry.high));
                  const amount = (shift - inner) / entry.scale;
                  if (amount) entry.element.scrollBy({ top: amount, behavior: "instant" });
                  shift = inner;
                }
                const target = element.getBoundingClientRect();
                let top = 0, bottom = innerHeight;
                for (const current of ancestors) {
                  const style = getComputedStyle(current);
                  if (style.display === "inline" || style.display === "contents") continue;
                  if (!["auto", "scroll", "hidden", "clip"].includes(style.overflowY)) continue;
                  const clip = verticalBounds(current);
                  top = Math.max(top, clip.top);
                  bottom = Math.min(bottom, clip.bottom);
                }
                if (checkBottomOnly) return target.bottom >= top && target.bottom <= bottom + 0.5;
                return target.top >= top - 0.5 && target.bottom <= bottom + 0.5 && target.left >= -0.5 && target.right <= innerWidth + 0.5;
              } finally {
                for (const entry of saved)
                  entry.element.scrollTo({ top: entry.top, behavior: "instant" });
              }
            };
            for (const dialog of root.querySelectorAll("[data-loupe-modal]")) {
              const box = dialog.getBoundingClientRect();
              if (box.top < -0.5)
                out.push(`dialog top ${Math.round(box.top)} < 0`);
              if (
                box.bottom > innerHeight + 0.5 &&
                !reachable(dialog, true)
              )
                out.push(
                  `dialog bottom ${Math.round(box.bottom)} > innerHeight ${innerHeight} and it does not scroll`,
                );
              for (const button of dialog.querySelectorAll(
                'button, [role="button"], input[type="submit"], a[href]',
              )) {
                const buttonBox = button.getBoundingClientRect();
                if (buttonBox.width === 0 || buttonBox.height === 0) continue;
                if (!reachable(button)) {
                  const name = (
                    button.getAttribute("aria-label") ??
                    button.textContent ??
                    ""
                  )
                    .trim()
                    .slice(0, 30);
                  out.push(
                    `${button.matches("a[href]") ? "link" : "button"} "${name}" spans ${Math.round(buttonBox.top)} to ${Math.round(buttonBox.bottom)} and cannot be scrolled fully into view within 0 to ${innerHeight}`,
                  );
                }
              }
            }
            void viewport;
            return out;
          }, size);
          for (const issue of issues)
            findings.push({
              message: `${size.width}x${size.height}: ${issue}`,
            });
        }
      } finally {
        await page.setViewportSize(original);
        await scope.evaluate(untag).catch(() => {});
      }
      return result(findings);
    },
  },
  {
    id: "UI-106",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen toast is a static element whose only close mark is an aria-hidden icon, not a button, and Save has no handler, so the fixed stage can never satisfy the rule's dismiss-button half and no toast ever appears from a click.",
    },
    async run({ page, scope }) {
      const actionName =
        /^(save|save changes|submit|send|apply|update|create|confirm|done)\b/i;
      const buttons = scope
        .getByRole("button", { name: actionName })
        .filter({ visible: true });
      // Only a save control is clicked: Send, Submit or Confirm could have effects the page's owner never asked for.
      const saveButton = scope
        .getByRole("button", { name: /^save\b/i })
        .filter({ visible: true })
        .first();
      if ((await saveButton.count()) === 0) {
        return {
          status: "not-applicable",
          reason: "No visible Save button in scope.",
        };
      }
      // Live regions that already show text before the click are not toasts the click produced.
      await scope.evaluate(tagToasts);
      await scope.evaluate(() => {
        for (const element of document.querySelectorAll("[data-loupe-toast]")) {
          element.setAttribute(
            "data-loupe-before",
            (element.textContent ?? "").trim(),
          );
          element.removeAttribute("data-loupe-toast");
        }
      });
      await saveButton.scrollIntoViewIfNeeded();
      try {
        await saveButton.click({ noWaitAfter: true, timeout: 1500 });
      } catch {
        // Something already sits on top of Save, which is the defect itself. Click through anyway so a toast the
        // click produces is still seen; the overlap check below reports what is covering the button.
        await saveButton
          .click({ noWaitAfter: true, force: true, timeout: 1500 })
          .catch(() => {});
      }
      // The toast may follow a request that has to answer first, so wait for a new one to show (up to the old 500 ms)
      // rather than judge a page that has not reacted yet. A page that shows none costs the whole window, as before.
      for (let waited = 0; waited < 500; waited += 25) {
        await scope.evaluate(tagToasts);
        const fresh = await scope.evaluate(() =>
          [...document.querySelectorAll("[data-loupe-toast]")].some(
            (element) => {
              const before = element.getAttribute("data-loupe-before");
              return (
                before === null || before !== (element.textContent ?? "").trim()
              );
            },
          ),
        );
        if (fresh) break;
        // 25 ms of the page's time per step on the clock (500 ms in all, as the fixed wait was), with a few real
        // milliseconds each for a response to arrive.
        await page.waitForTimeout(15);
        await advance(page, 25);
      }
      await quiet(page, 500);
      // Every toast on screen counts for overlap; only toasts the click produced count for the dismiss check.
      const toastCount = await scope.evaluate(tagToasts);
      const freshCount = await scope.evaluate(() => {
        for (const element of document.querySelectorAll("[data-loupe-toast]")) {
          const before = element.getAttribute("data-loupe-before");
          if (before === null || before !== (element.textContent ?? "").trim())
            element.setAttribute("data-loupe-fresh", "");
        }
        for (const element of document.querySelectorAll("[data-loupe-before]"))
          element.removeAttribute("data-loupe-before");
        return document.querySelectorAll("[data-loupe-fresh]").length;
      });
      if (toastCount === 0) {
        return {
          status: "not-applicable",
          reason: "No visible toast on the page after clicking Save.",
        };
      }
      try {
        const findings: Finding[] = [];
        const toasts = scope.locator("[data-loupe-toast]");
        const toastBoxes: {
          x: number;
          y: number;
          width: number;
          height: number;
        }[] = [];
        for (let index = 0; index < toastCount; index++) {
          const box = await toasts.nth(index).boundingBox();
          if (box) toastBoxes.push(box);
        }
        const actions = await buttons.all();
        for (const action of actions) {
          const box = await action.boundingBox();
          if (!box) continue;
          for (const toastBox of toastBoxes) {
            const width =
              Math.min(box.x + box.width, toastBox.x + toastBox.width) -
              Math.max(box.x, toastBox.x);
            const height =
              Math.min(box.y + box.height, toastBox.y + toastBox.height) -
              Math.max(box.y, toastBox.y);
            if (width > 0 && height > 0) {
              findings.push({
                message: `toast overlaps the action button by ${Math.round(width * height)}px (limit 0px)`,
              });
            }
          }
          const topmost = await action.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return hit !== null && (hit === element || element.contains(hit));
          });
          if (!topmost) {
            findings.push({
              message:
                "elementFromPoint at the action button's center is not the button (limit: the button or a descendant)",
            });
          }
        }
        if (freshCount === 0) {
          // Save produced no toast of its own, so there is nothing to dismiss. An overlap by a toast that was
          // already on screen is still a failure.
          return findings.length > 0
            ? result(findings)
            : {
                status: "not-applicable",
                reason: "Clicking Save produced no new visible toast.",
              };
        }
        const fresh = scope.locator("[data-loupe-fresh]").first();
        const dismiss = fresh
          .getByRole("button", { name: /close|dismiss|clear|×|✕|✖/i })
          .first();
        if ((await dismiss.count()) === 0) {
          findings.push({
            message: "toast has no dismiss button (limit: at least 1)",
          });
        } else {
          try {
            await dismiss.click({ noWaitAfter: true, timeout: 2000 });
            await settle(page, 500);
            if (await fresh.isVisible().catch(() => false)) {
              findings.push({
                message:
                  "clicking the toast's dismiss button left the toast visible",
              });
            }
          } catch {
            findings.push({
              message: "the toast's dismiss button could not be clicked",
            });
          }
        }
        return result(findings);
      } finally {
        await scope.evaluate(untag).catch(() => {});
      }
    },
  },
  {
    id: "UI-107",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen menus are static spans with no aria-haspopup or aria-expanded triggers, so opening one never changes any state the check reads.",
    },
    async run({ page, scope }) {
      // Menu triggers announce their state with aria-expanded; a dialog opener (aria-haspopup="dialog") is not a menu.
      const triggerHandles = await scope
        .locator(
          '[aria-expanded]:is([aria-haspopup="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"])',
        )
        .filter({ visible: true })
        .elementHandles();
      if (triggerHandles.length < 2) {
        return {
          status: "not-applicable",
          reason:
            "Fewer than two menu triggers (aria-haspopup with aria-expanded) in scope.",
        };
      }
      const clickTrigger = async (index: number) => {
        await triggerHandles[index]?.click({ timeout: 2000 });
      };
      const expanded = () =>
        scope
          .locator(
            '[aria-expanded="true"]:is([aria-haspopup="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"])',
          )
          .count();
      const findings: Finding[] = [];
      const clickOutside = async () => {
        const point = await page.evaluate(() => {
          for (let y = 4; y < innerHeight; y += 40) {
            for (let x = 4; x < innerWidth; x += 40) {
              const hit = document.elementFromPoint(x, y);
              if (hit === document.body || hit === document.documentElement)
                return { x, y };
            }
          }
          return { x: 2, y: 2 };
        });
        await page.mouse.click(point.x, point.y);
        await settle(page, 300);
      };
      try {
        await clickTrigger(0);
        await settle(page, 250);
        await clickTrigger(1);
      } catch {
        // The first menu's popup or overlay covers the second trigger: the pointer cannot open a second menu.
        return {
          status: "not-verified",
          reason:
            "The second menu trigger could not be clicked while the first menu was open (it is covered or detached).",
        };
      }
      await settle(page, 250);
      const open = await expanded();
      if (open !== 1) {
        findings.push({
          message: `${open} triggers have aria-expanded="true" after opening a second menu (limit exactly 1)`,
        });
      }
      await page.keyboard.press("Escape");
      await settle(page, 250);
      const afterEscape = await expanded();
      if (afterEscape !== 0) {
        findings.push({
          message: `${afterEscape} triggers still expanded after Escape (limit 0)`,
        });
      }
      await clickTrigger(0).catch(() => {});
      await settle(page, 250);
      await clickOutside();
      const afterOutside = await expanded();
      if (afterOutside !== 0) {
        findings.push({
          message: `${afterOutside} triggers still expanded after an outside click (limit 0)`,
        });
      }
      return result(findings);
    },
  },
  {
    id: "UI-109",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const candidates = scope
        .locator(
          'button, [role="button"], a[href], [aria-describedby], [tabindex]',
        )
        .filter({ visible: true });
      // Hovering costs about half a second each, so try the ten most tooltip-like controls: those that point at a
      // description, carry a title or tooltip attribute, or open something.
      const order = await candidates.evaluateAll((elements) =>
        elements
          .map((element, index) => ({
            index,
            score:
              (element.hasAttribute("aria-describedby") ? 3 : 0) +
              (element.hasAttribute("title") ||
              [...element.attributes].some((attribute) =>
                /tooltip|tip|popover/i.test(attribute.name),
              )
                ? 3
                : 0) +
              (element.hasAttribute("aria-haspopup") ||
              element.hasAttribute("aria-expanded")
                ? 1
                : 0),
          }))
          .sort((a, b) => b.score - a.score || a.index - b.index)
          .slice(0, 10)
          .map((entry) => entry.index),
      );
      const total = order.length;
      if (total === 0) {
        return {
          status: "not-applicable",
          reason: "No hoverable controls in scope.",
        };
      }
      const visibleSnapshot = () =>
        scope.evaluate((root) => {
          for (const old of document.querySelectorAll("[data-loupe-before]"))
            old.removeAttribute("data-loupe-before");
          for (const element of root.querySelectorAll("*")) {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            if (
              style.visibility !== "hidden" &&
              style.display !== "none" &&
              Number.parseFloat(style.opacity) > 0.05 &&
              box.width > 0 &&
              box.height > 0
            )
              element.setAttribute("data-loupe-before", "");
          }
        });
      const findTooltip = () =>
        scope.evaluate((root) => {
          const fresh = [...root.querySelectorAll("*")].filter((element) => {
            if (element.hasAttribute("data-loupe-before")) return false;
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            return (
              style.visibility !== "hidden" &&
              style.display !== "none" &&
              Number.parseFloat(style.opacity) > 0.05 &&
              box.width > 0 &&
              box.height > 0 &&
              element.querySelector('a[href], button, [role="link"]') !== null
            );
          });
          const outer = fresh.find(
            (element) =>
              !fresh.some(
                (other) => other !== element && other.contains(element),
              ),
          );
          for (const old of document.querySelectorAll("[data-loupe-tip]"))
            old.removeAttribute("data-loupe-tip");
          if (!outer) return false;
          outer.setAttribute("data-loupe-tip", "");
          return true;
        });
      try {
        for (const index of order) {
          const trigger = candidates.nth(index);
          await page.mouse.move(0, 0);
          await settle(page, 80);
          await visibleSnapshot();
          const box = await trigger.boundingBox();
          if (!box) continue;
          const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await page.mouse.move(start.x, start.y);
          await settle(page, 450);
          if (!(await findTooltip())) continue;
          const tooltip = scope.locator("[data-loupe-tip]");
          const link = tooltip
            .locator('a[href], button, [role="link"]')
            .first();
          const linkBox = await link.boundingBox();
          if (!linkBox) continue;
          const end = {
            x: linkBox.x + linkBox.width / 2,
            y: linkBox.y + linkBox.height / 2,
          };
          const findings: Finding[] = [];
          const steps = 12;
          for (let step = 1; step <= steps; step++) {
            const x = start.x + ((end.x - start.x) * step) / steps;
            const y = start.y + ((end.y - start.y) * step) / steps;
            await page.mouse.move(x, y);
            await page.evaluate(
              () => new Promise((done) => requestAnimationFrame(() => done(0))),
            );
            const visible = await tooltip
              .evaluate((element) => {
                const style = getComputedStyle(element);
                return (
                  style.visibility !== "hidden" &&
                  style.display !== "none" &&
                  Number.parseFloat(style.opacity) > 0.05
                );
              })
              .catch(() => false);
            if (!visible) {
              findings.push({
                message: `tooltip hidden at pointer step ${step} of ${steps} on the way to its link (limit: visible at every step)`,
              });
              return result(findings);
            }
          }
          const clicked = await page.evaluate(() => {
            const state = { hit: false };
            const handler = (event: Event) => {
              state.hit = true;
              event.preventDefault();
            };
            document.addEventListener("click", handler, {
              capture: true,
              once: true,
            });
            (
              window as unknown as { __loupeClick?: () => boolean }
            ).__loupeClick = () => {
              document.removeEventListener("click", handler, true);
              delete (window as unknown as { __loupeClick?: unknown })
                .__loupeClick;
              return state.hit;
            };
          });
          void clicked;
          await page.mouse.click(end.x, end.y);
          const hit = await page.evaluate(
            () =>
              (
                window as unknown as { __loupeClick?: () => boolean }
              ).__loupeClick?.() ?? false,
          );
          if (!hit) {
            findings.push({
              message: "clicking the tooltip's link did not register a click",
            });
          }
          return result(findings);
        }
        return {
          status: "not-applicable",
          reason: "No hover content containing a link or button in scope.",
        };
      } finally {
        await scope.evaluate(untag).catch(() => {});
        await page.mouse.move(0, 0);
      }
    },
  },
  {
    id: "UI-110",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check fires ten events and counts the toasts that result; the stage is static markup of a finished pile, found only through a catalog class name that contains 'toast', and a stage cannot hold the burst of events the rule describes.",
    },
    async run({ page, scope }) {
      const present = await scope.evaluate(tagToasts);
      await scope.evaluate(untag).catch(() => {});
      if (present > 3) {
        return {
          status: "fail",
          findings: [
            {
              message: `${present} toasts visible at once (limit 3, or related events collapsed into one toast)`,
            },
          ],
        };
      }
      // Fire the burst through the page's own UI with a harmless, repeatable control such as "Add to cart" or
      // "Save". A control that spends money, deletes or leaves the page is never clicked.
      const candidates = scope
        .getByRole("button", {
          name: /^(add|save|copy|like|favorite|bookmark|sync|refresh|retry|notify|ping|test|trigger|simulate)\b/i,
        })
        .filter({ visible: true })
        .filter({
          hasNotText:
            /delete|remove|pay|buy|purchase|order|checkout|sign|log ?out|cancel/i,
        });
      const trigger = candidates.and(scope.getByRole("button", { disabled: false })).first();
      if (!(await trigger.count()) && await candidates.count())
        return { status: "not-verified", reason: "The repeatable actions are disabled. No burst was sent." };
      if ((await trigger.count()) === 0) {
        return present === 0
          ? {
              status: "not-applicable",
              reason:
                "No visible toasts and no repeatable control to fire events with.",
            }
          : {
              status: "not-verified",
              reason: `${present} toast(s) visible, within the limit of 3, but the page has no repeatable control (add, save, copy, sync, retry) to fire ten events with.`,
            };
      }
      // Re-resolving the first enabled button on each click can silently
      // switch from Save to Save a copy. Exercise only the original action.
      const action = await trigger.elementHandle();
      const name = (button: Element) =>
        (button.getAttribute("aria-label") || button.textContent || "").trim();
      const original = await action.evaluate(name);
      let fired = 0;
      try {
        for (let event = 0; event < 10; event++) {
          if (!(await action.isEnabled()) || (await action.evaluate(name)) !== original) break;
          await action.click({ timeout: 1000, noWaitAfter: true });
          fired += 1;
          await page.waitForTimeout(40);
        }
      } catch {
        // The action can disappear after an event. Inspect any resulting
        // pile-up before reporting an incomplete burst.
      } finally {
        await action.dispose();
      }
      await settle(page, 150);
      const count = await scope.evaluate(tagToasts);
      await scope.evaluate(untag).catch(() => {});
      if (count > 3) {
        return {
          status: "fail",
          findings: [
            {
              message: `${count} toasts visible at once after ${fired} quick events (limit 3, or related events collapsed into one toast)`,
            },
          ],
        };
      }
      if (fired < 10) {
        return {
          status: "not-verified",
          reason: `The control could be clicked only ${fired} time(s), so a burst of ten events was not produced.`,
        };
      }
      if (count === 0 && present === 0) {
        return {
          status: "not-applicable",
          reason: `${fired} clicks on the control produced no visible toast.`,
        };
      }
      return { status: "pass" };
    },
  },
];

export const probes: Probe[] = probeList.map(withClock);
