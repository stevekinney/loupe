import type { Locator, Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Moves the sequential focus starting point to the start of `root` so the next Tab lands on its first stop. */
async function startTabbingAt(page: Page, root: ReturnType<Page["locator"]>) {
  await root.evaluate((element) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const selection = getSelection();
    selection?.removeAllRanges();
    const range = document.createRange();
    range.setStart(element, 0);
    range.collapse(true);
    selection?.addRange(range);
  });
  void page;
}

/**
 * Presses Tab through `container` and reports every stop that moves up the page, or left within a row, relative to the
 * previous stop. Fixed and sticky stops are skipped because their position says nothing about reading order.
 */
async function walkTabOrder(
  page: Page,
  container: Locator,
  tabbable: number,
): Promise<Finding[]> {
  await startTabbingAt(page, container);
  type Stop = {
    name: string;
    top: number;
    left: number;
    fixed: boolean;
    rtl: boolean;
  };
  const stops: Stop[] = [];
  const seen = new Set<string>();
  for (let press = 0; press < Math.min(tabbable + 5, 80); press += 1) {
    await page.keyboard.press("Tab");
    const stop: Stop | null = await container.evaluate((root) => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !root.contains(active))
        return null;
      const rect = active.getBoundingClientRect();
      let fixed = false;
      for (
        let node: HTMLElement | null = active;
        node;
        node = node.parentElement
      ) {
        const position = getComputedStyle(node).position;
        if (position === "fixed" || position === "sticky") fixed = true;
      }
      return {
        name: `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`,
        top: rect.top + window.scrollY,
        left: rect.left + window.scrollX,
        fixed,
        rtl: getComputedStyle(active).direction === "rtl",
      };
    });
    if (!stop) break;
    const identity = `${stop.name}:${Math.round(stop.top)}:${Math.round(stop.left)}`;
    if (seen.has(identity)) break;
    seen.add(identity);
    stops.push(stop);
  }
  const findings: Finding[] = [];
  for (let index = 1; index < stops.length; index += 1) {
    const previous = stops[index - 1]!;
    const current = stops[index]!;
    if (previous.fixed || current.fixed) continue;
    if (current.top < previous.top - 2) {
      findings.push({
        message: `focus moved up from top ${Math.round(previous.top)} to top ${Math.round(current.top)} (${previous.name} to ${current.name}); limit: rect.top never decreases by more than 2px`,
        element: current.name,
      });
    } else if (
      Math.abs(current.top - previous.top) <= 2 &&
      current.left < previous.left - 2 &&
      !current.rtl
    ) {
      findings.push({
        message: `focus moved left within a row, from ${Math.round(previous.left)} to ${Math.round(current.left)} (${previous.name} to ${current.name}); limit: left-to-right within a row`,
        element: current.name,
      });
    }
  }
  return findings;
}

export const probes: Probe[] = [
  {
    id: "UI-112",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const native =
          "a[href],area[href],button,input,select,textarea,summary,label,option";
        const interactiveRoles = new Set([
          "button",
          "link",
          "tab",
          "menuitem",
          "menuitemcheckbox",
          "menuitemradio",
          "checkbox",
          "radio",
          "switch",
          "option",
          "treeitem",
        ]);
        // Roles whose items use a roving tabindex: the active item is tabindex 0 and the rest are -1 but still focusable.
        const rovingRoles = new Set([
          "tab",
          "menuitem",
          "menuitemcheckbox",
          "menuitemradio",
          "radio",
          "option",
          "treeitem",
        ]);
        const findings: { message: string; element: string }[] = [];
        let pointerCount = 0;
        for (const element of root.querySelectorAll<Element>("*")) {
          if (!(element instanceof HTMLElement)) continue;
          if (!element.checkVisibility({ visibilityProperty: true })) continue;
          const style = getComputedStyle(element);
          if (style.cursor !== "pointer") continue;
          const parent = element.parentElement;
          if (parent && getComputedStyle(parent).cursor === "pointer") continue;
          pointerCount += 1;
          if (element.closest(native)) continue;
          const role = element.getAttribute("role")?.split(/\s+/)[0] ?? "";
          const focusable =
            element.tabIndex >= 0 ||
            (element.tabIndex === -1 &&
              element.hasAttribute("tabindex") &&
              rovingRoles.has(role));
          if (interactiveRoles.has(role) && focusable) continue;
          findings.push({
            message: `cursor: pointer on a non-interactive element (role "${role || "none"}", tabIndex ${element.tabIndex}); needs tabIndex >= 0 and a role of button, link, tab, menuitem, checkbox or switch`,
            element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`,
          });
        }
        return { pointerCount, findings };
      });
      if (outcome.pointerCount === 0) {
        return {
          status: "not-applicable",
          reason: "No element in scope has cursor: pointer.",
        };
      }
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-113",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws bars and a mock screen-reader transcript with no img element, so there is no alt attribute to read.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const filenameAlt = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
        const cameraAlt = /^(IMG|DSC|PXL|image|screenshot)[-_ ]?\d+/i;
        const findings: { message: string; element: string }[] = [];
        const images = [...root.querySelectorAll("img")];
        for (const image of images) {
          const label = `img[src="${(image.getAttribute("src") ?? "").slice(0, 60)}"]`;
          const alt = image.getAttribute("alt");
          if (alt === null) {
            const named =
              image.hasAttribute("aria-label") ||
              image.hasAttribute("aria-labelledby") ||
              ["presentation", "none"].includes(
                image.getAttribute("role") ?? "",
              );
            if (!named)
              findings.push({
                message: "img has no alt attribute (axe image-alt)",
                element: label,
              });
            continue;
          }
          const trimmed = alt.trim();
          if (filenameAlt.test(trimmed) || cameraAlt.test(trimmed)) {
            findings.push({
              message: `alt "${trimmed}" looks like a filename or camera default`,
              element: label,
            });
          }
        }
        return { count: images.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No img elements in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-114",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "Neither specimen contains a live region (the screen-reader transcript is a mock), and the Save button does nothing, so the real check cannot tell the defect from the fix.",
    },
    async run({ page, scope }) {
      const regionSelector =
        "[role=status],[role=alert],[aria-live]:not([aria-live=off]),output";
      const trigger = scope
        .locator("button, input[type=submit], [role=button]")
        .filter({ hasText: /^\s*(save|save changes|update|apply)\b/i })
        .first();
      if ((await trigger.count()) === 0) {
        return {
          status: "not-applicable",
          reason: "No save action found in scope.",
        };
      }
      const regions = scope.locator(regionSelector);
      if ((await regions.count()) === 0) {
        return {
          status: "fail",
          findings: [
            {
              message:
                "No live region ([role=status], [role=alert] or [aria-live]) exists before the save action",
            },
          ],
        };
      }
      const readRegions = () =>
        regions.evaluateAll((elements) =>
          elements.map((element) => element.textContent?.trim() ?? ""),
        );
      const before = await readRegions();
      await trigger.focus();
      await page.evaluate(() => {
        (
          window as unknown as { __loupeFocused: Element | null }
        ).__loupeFocused = document.activeElement;
      });
      let after = before;
      let changed = false;
      let focusKept = true;
      try {
        await trigger.click();
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await page.waitForTimeout(100);
          after = await readRegions();
          if (after.some((text, index) => text && text !== before[index]))
            break;
        }
        changed = after.some((text, index) => text && text !== before[index]);
        const state = await page.evaluate(() => {
          const holder = window as unknown as {
            __loupeFocused?: Element | null;
          };
          const alive = "__loupeFocused" in holder;
          const kept = document.activeElement === holder.__loupeFocused;
          delete holder.__loupeFocused;
          return { alive, kept };
        });
        // A property set before the click is gone only if the click loaded a new document.
        if (!state.alive)
          return {
            status: "not-verified",
            reason:
              "Activating the save control loaded a new page, so the live region before and after could not be compared.",
          };
        focusKept = state.kept;
      } catch {
        return {
          status: "not-verified",
          reason:
            "The page navigated or closed while the save control was activated, so the live region could not be read.",
        };
      }
      const findings: Finding[] = [];
      if (!changed)
        findings.push({
          message: `No live region text changed within 2000 ms of the save action (regions: ${JSON.stringify(after)})`,
        });
      if (!focusKept)
        findings.push({
          message:
            "Focus moved during the save, which the live region should make unnecessary",
        });
      return verdict(findings);
    },
  },
  {
    id: "UI-115",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      try {
        const findings = await scope.evaluate((root) => {
          const found: { message: string; element: string }[] = [];
          for (const animation of root.getAnimations({ subtree: true })) {
            if (animation.playState !== "running") continue;
            const timing = animation.effect?.getComputedTiming();
            if (!timing) continue;
            const infinite = timing.iterations === Infinity;
            const total = Number(timing.endTime);
            if (!infinite && !(total > 5000)) continue;
            const target = (animation.effect as KeyframeEffect | null)?.target;
            found.push({
              message: infinite
                ? "running animation with infinite iterations under prefers-reduced-motion: reduce"
                : `running animation lasting ${total} ms (> 5000 ms) under prefers-reduced-motion: reduce`,
              element: target
                ? `${target.tagName.toLowerCase()}${
                    (target as HTMLElement).className
                      ? `.${String((target as HTMLElement).className)
                          .split(" ")
                          .join(".")}`
                      : ""
                  }`
                : "unknown",
            });
          }
          return found;
        });
        return verdict(findings);
      } finally {
        await page.emulateMedia({ reducedMotion: null });
      }
    },
  },
  {
    id: "UI-117",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's links are span elements with no href or role, so there is no link for the probe to read; it can only be exercised on a page with real anchors.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const generic = new Set([
          "click here",
          "here",
          "read more",
          "more",
          "learn more",
          "link",
          "this",
          "details",
          "continue",
        ]);
        const links = [
          ...root.querySelectorAll<HTMLElement>("a[href], [role=link]"),
        ].filter((link) => link.checkVisibility());
        // Trailing punctuation and arrows ("Read more...", "Learn more »") do not make a generic name specific.
        const normalise = (text: string) =>
          text
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase()
            .replace(/[\s.…:;!>»›→→-]+$/u, "")
            .trim();
        const findings: { message: string; element: string }[] = [];
        const hrefsByName = new Map<string, Set<string>>();
        for (const link of links) {
          const name = normalise(
            link.getAttribute("aria-label") ?? link.textContent ?? "",
          );
          const href =
            link instanceof HTMLAnchorElement
              ? link.href
              : (link.getAttribute("href") ?? "");
          const hasContext =
            link.hasAttribute("aria-describedby") ||
            link.hasAttribute("aria-labelledby");
          if (generic.has(name) && !hasContext) {
            findings.push({
              message: `generic link text "${name}" with no aria-describedby or aria-labelledby context`,
              element: href,
            });
          }
          // A link given extra context through aria-describedby or aria-labelledby is distinguishable already.
          if (name && !hasContext && href) {
            const set = hrefsByName.get(name) ?? new Set();
            set.add(href);
            hrefsByName.set(name, set);
          }
        }
        for (const [name, hrefs] of hrefsByName) {
          if (hrefs.size > 1)
            findings.push({
              message: `${hrefs.size} links named "${name}" point to different URLs`,
              element: [...hrefs].join(", "),
            });
        }
        return { count: links.length, findings };
      });
      if (outcome.count === 0)
        return { status: "not-applicable", reason: "No links in scope." };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-118",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's fields are non-focusable divs with drawn numbers, so Tab never visits them; the focus order only exists on a page with real controls.",
    },
    async run({ page, scope, mode }) {
      const positive = await scope.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>("[tabindex]")]
          .filter((element) => element.tabIndex > 0)
          .map(
            (element) =>
              `${element.tagName.toLowerCase()}[tabindex=${element.getAttribute("tabindex")}]`,
          ),
      );
      const findings: Finding[] = positive.map((element) => ({
        message: "tabindex greater than 0 overrides the natural focus order",
        element,
      }));
      const tabbableSelector =
        'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex^="-"])';
      // A whole page legitimately mixes columns (a sidebar, then the main column), so the upward-move test only applies
      // inside one container: each form on a page, or the scope itself when it is a single stage.
      const containers: Locator[] = [];
      if (mode === "fixture") containers.push(scope);
      else {
        const forms = scope.locator("form, [role=form]");
        const total = Math.min(await forms.count(), 6);
        for (let index = 0; index < total; index += 1)
          containers.push(forms.nth(index));
      }
      let examined = 0;
      for (const container of containers) {
        const tabbable = await container.evaluate(
          (root, selector) =>
            [...root.querySelectorAll<HTMLElement>(selector)].filter(
              (element) =>
                element.checkVisibility({ visibilityProperty: true }),
            ).length,
          tabbableSelector,
        );
        if (tabbable < 2) continue;
        examined += 1;
        findings.push(...(await walkTabOrder(page, container, tabbable)));
      }
      if (examined === 0 && findings.length === 0) {
        return {
          status: "not-applicable",
          reason:
            mode === "fixture"
              ? "Fewer than two keyboard-focusable elements in scope."
              : "No form with two or more keyboard-focusable controls and no positive tabindex in scope.",
        };
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-119",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a static dialog; the check needs a page whose timers and session expiry run on the installed clock.",
    },
    async run({ page, scope }) {
      try {
        await page.clock.install();
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed.",
        };
      }
      const draftField = scope
        .locator(
          "input:not([type]), input[type=text], input[type=email], textarea",
        )
        .first();
      let draft: string | null = null;
      if ((await draftField.count()) > 0 && (await draftField.isVisible())) {
        await draftField.fill("loupe draft");
        draft = "loupe draft";
      }
      const dialogSelector = "[role=dialog],[role=alertdialog],dialog[open]";
      const extend = /extend|stay|keep|renew|continue|still (here|working)/i;
      // Only a dialog about the session counts; a cookie or newsletter dialog is some other rule's concern.
      const sessionText =
        /session|expir|time[sd]? ?out|inactiv|idle|sign(ed)? ?out|log(ged)? ?out|still (here|working|there)/i;
      for (let minute = 1; minute <= 30; minute += 1) {
        await page.clock.runFor(60_000);
        const dialog = page
          .locator(dialogSelector)
          .filter({ hasText: sessionText })
          .first();
        if (!(await dialog.isVisible().catch(() => false))) continue;
        const button = dialog
          .locator("button, [role=button], a[href]")
          .filter({ hasText: extend })
          .first();
        if ((await button.count()) === 0) {
          return {
            status: "fail",
            findings: [
              {
                message: `A dialog appeared after ${minute} minute(s) of simulated time but offers no extend action`,
              },
            ],
          };
        }
        await button.click();
        const findings: Finding[] = [];
        if (draft !== null && (await draftField.inputValue()) !== draft)
          findings.push({
            message:
              "The draft field's value changed after the session was extended",
          });
        return verdict(findings);
      }
      return {
        status: "not-verified",
        reason:
          "No timeout warning appeared within 30 simulated minutes; the page's configured session expiry cannot be read from the page.",
      };
    },
  },
  {
    id: "UI-120",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's skip control is a span, not a link, and the check measures the first Tab stop of a whole document, which a single stage cannot stand in for.",
    },
    async run({ page, scope }) {
      const focusable = await scope.evaluate(
        (root) =>
          root.querySelectorAll(
            'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select,textarea,[tabindex]:not([tabindex^="-"])',
          ).length,
      );
      if (focusable === 0)
        return {
          status: "not-applicable",
          reason: "No keyboard-focusable elements in scope.",
        };
      await startTabbingAt(page, scope);
      await page.keyboard.press("Tab");
      const measureFirst = () =>
        scope.evaluate((root) => {
          const active = document.activeElement as HTMLElement | null;
          if (!active || !root.contains(active)) return null;
          const rect = active.getBoundingClientRect();
          return {
            name: `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`,
            href: active.getAttribute("href"),
            visible:
              rect.width > 0 &&
              rect.height > 0 &&
              rect.top >= 0 &&
              rect.left >= 0 &&
              rect.bottom <= window.innerHeight &&
              rect.right <= window.innerWidth,
          };
        });
      let first = await measureFirst();
      // A skip link usually slides or fades in on focus; give a transition up to a second to bring it on screen.
      for (let wait = 0; first && !first.visible && wait < 10; wait += 1) {
        await page.waitForTimeout(100);
        first = await measureFirst();
      }
      if (
        !first?.href ||
        !first.href.startsWith("#") ||
        first.href.length < 2
      ) {
        return {
          status: "fail",
          findings: [
            {
              message: `First Tab stop is ${first?.name ?? "outside scope"}, not an in-page a[href^="#"] skip link`,
            },
          ],
        };
      }
      if (!first.visible) {
        return {
          status: "fail",
          findings: [
            {
              message: `The skip link ${first.name} has no on-screen bounding box when focused`,
            },
          ],
        };
      }
      await page.keyboard.press("Enter");
      const landed = await page.evaluate((href) => {
        const id = decodeURIComponent(href.slice(1));
        const target = document.getElementById(id);
        const active = document.activeElement;
        if (!target) return "the href target does not exist";
        if (
          !target.matches("main, [role=main]") &&
          !target.closest("main, [role=main]")
        )
          return `the target #${id} is not the main landmark`;
        if (!active || !(active === target || target.contains(active)))
          return "focus did not move to the target after Enter";
        return null;
      }, first.href);
      return landed
        ? {
            status: "fail",
            findings: [{ message: `Skip link failed: ${landed}` }],
          }
        : { status: "pass" };
    },
  },
];
