import type { Locator, Page } from "playwright";
import { isLayerOpen } from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Moves the sequential focus starting point to the start of `root` so the next Tab lands on its first stop. */
async function startTabbingAt(root: Locator) {
  await root.evaluate((element) => {
    if (!(element instanceof HTMLElement)) return;
    const temporary = !element.hasAttribute("tabindex");
    if (temporary) element.setAttribute("tabindex", "-1");
    try {
      element.focus({ preventScroll: true });
    } finally {
      if (temporary) element.removeAttribute("tabindex");
    }
  });
}

const tabbableSelector =
  'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex^="-"])';

/**
 * Walks the Tab order of `container`, starting on its first focusable element, and reports every stop that moves up the
 * page, or left within a row, relative to the previous stop. Fixed and sticky stops are skipped because their position
 * says nothing about reading order. The first stop is focused directly: moving the selection to the container does not
 * make the next Tab start there, so a container with focusable elements before it would never be entered.
 */
async function walkTabOrder(
  page: Page,
  container: Locator,
  tabbable: number,
): Promise<Finding[]> {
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
    if (press === 0) {
      await container.evaluate((root, selector) => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        [...root.querySelectorAll<HTMLElement>(selector)]
          .find(
            (element) =>
              element.tabIndex >= 0 &&
              element.checkVisibility({ visibilityProperty: true }),
          )
          ?.focus();
      }, tabbableSelector);
    } else await page.keyboard.press("Tab");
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
          "slider",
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
          // A presentation caption may be the visible activation surface for one
          // sibling switch. Accept that relationship only when the caption is
          // explicitly named by exactly one enabled, reachable button[role=switch]
          // with aria-checked. Nearby text or a shared click handler is not enough.
          const owners = parent && element.id && ["presentation", "none"].includes(role)
            ? [...parent.children].filter((sibling) =>
                sibling.getAttribute("aria-labelledby")?.split(/\s+/).includes(element.id),
              )
            : [];
          if (owners.length === 1 && !element.hasAttribute("tabindex") && element.innerText.trim() &&
              !element.querySelector('button,input,select,textarea,a[href],[role],[tabindex]')) {
            const owner = owners[0];
            if (owner instanceof HTMLButtonElement &&
                owner.matches('button:enabled[role="switch"]:is([aria-checked="true"],[aria-checked="false"])') &&
                owner.tabIndex >= 0 && owner.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
                !owner.closest('[inert],[hidden],[aria-disabled="true"],[aria-hidden="true"]') &&
                document.querySelectorAll(`#${CSS.escape(element.id)}`).length === 1) continue;
          }
          // A styled indicator can wrap the only control and inherit its pointer target.
          if (!role && !element.hasAttribute("tabindex") && !element.innerText.trim()) {
            const controls = element.querySelectorAll("button,input,select,textarea,a[href],[role],[tabindex]");
            const input = controls[0];
            if (controls.length === 1 && input instanceof HTMLInputElement &&
                input.matches('input[type="checkbox"]:enabled,input[type="radio"]:enabled') &&
                input.tabIndex >= 0 && input.checkVisibility({ visibilityProperty: true }) &&
                !input.closest('[inert],[aria-disabled="true"],[aria-hidden="true"]') &&
                (input.getAttribute("aria-label")?.trim() || [...(input.labels ?? [])].some(label => label.innerText.trim())))
              continue;
          }
          // A pointer wrapper may delegate its activation to one visible,
          // keyboard-operable descendant. Require exactly one enabled target
          // with native or interactive semantics before treating the wrapper
          // as a proxy rather than a div pretending to be a button.
          if (
            (!role && !element.hasAttribute("tabindex")) ||
            ["group", "presentation", "none"].includes(role)
          ) {
            const hasDirectText = [...element.childNodes].some(
              (node) => node.nodeType === Node.TEXT_NODE && !!node.textContent?.trim(),
            );
            const allTargets = element.querySelectorAll(
              'a[href],button,input,select,textarea,[role],[tabindex]',
            );
            const targets = [...element.querySelectorAll<HTMLElement>(
              'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[role][tabindex]:not([tabindex^="-"])',
            )].filter(
              (target) =>
                target.checkVisibility({ visibilityProperty: true }) &&
                target.tabIndex >= 0 &&
                !target.closest('[inert],[aria-disabled="true"],[aria-hidden="true"]'),
            );
            const hasDisabledNative = [...allTargets].some(
              (target) =>
                target.matches(':disabled,[tabindex^="-"]') ||
                target.closest('[inert],[aria-disabled="true"],[aria-hidden="true"]') !== null,
            );
            // A wrapper that names a sibling cannot also delegate to an unrelated child.
            if (!owners.length && targets.length === 1 && allTargets.length === 1 && !hasDisabledNative && !hasDirectText) continue;
          }
          // A drop target can delegate browsing to its own keyboard-accessible file picker.
          if (role === "group" && element.querySelector('input[type="file"]:enabled')) {
            const picker = [...element.querySelectorAll<HTMLElement>('button, input[type="file"], [role="button"]')].some((control) =>
              control.tabIndex >= 0 && control.checkVisibility({ visibilityProperty: true }) &&
              !control.closest(':disabled, [inert], [aria-disabled="true"], [aria-hidden="true"]') &&
              (control.matches('input[type="file"]') || /\b(browse|choose|select|open|pick|add|import|upload)\b/i.test(
                control.getAttribute("aria-label") || control.innerText,
              )));
            if (picker) continue;
          }
          // A combobox can keep DOM focus and move the active descendant through
          // the listbox. Verify the entire relationship, including the active row.
          if (role === "option" && element.id) {
            const list = element.closest('[role="listbox"]');
            if (list?.id && [...document.querySelectorAll<HTMLElement>(
              "[aria-controls][aria-activedescendant]",
            )].some((owner) => {
              const active = document.getElementById(owner.getAttribute("aria-activedescendant")!);
              return owner.tabIndex >= 0 && owner.checkVisibility() &&
                owner.getAttribute("aria-controls")!.split(/\s+/).includes(list.id) &&
                active?.matches('[role="option"]') && list.contains(active);
            })) continue;
          }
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
      const candidates = scope.getByRole("button", { name: /^\s*(save|update|apply)\b/i }).filter({ visible: true });
      if (!(await candidates.count()))
        return { status: "not-applicable", reason: "No visible save action found in scope." };
      const trigger = candidates.and(scope.getByRole("button", { disabled: false })).first();
      if (!(await trigger.count()))
        return { status: "not-verified", reason: "All visible save actions are disabled. Supply a valid edit before checking announcements." };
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
      const dialogs = page.locator('dialog[open], [role="dialog"], [role="alertdialog"]').filter({ visible: true });
      const openBefore = await dialogs.count();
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
        // Apply can be the entry point to a confirmation. In that case the
        // save has not happened and moving focus to Cancel is correct.
        if (!state.kept && (await dialogs.count()) > openBefore) {
          const pending = dialogs.filter({ has: page.locator(":focus") });
          if ((await pending.count()) === 1 &&
              (await pending.getByRole("button").count()) >= 2 &&
              (await pending.getByRole("button", { name: /^(cancel|go back|no)$/i }).and(page.locator(":focus")).count()))
            return { status: "not-verified", reason: "The action opened a confirmation with focus on Cancel. No save was confirmed, so its announcement is still unverified." };
        }
        focusKept = state.kept;
      } catch (error) {
        return {
          status: "not-verified",
          reason: `Could not observe the save action and its live region (${(error as Error).message.split("\n")[0]}).`,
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
        // WCAG 2.4.4 reads a link with its list item or table row. Rows that also say something of their
        // own ("Refunds", "2 minutes ago") tell same-named links apart; repeated or wordless rows do not.
        const rowsByName = new Map<string, { href: string; words: string }[]>();
        const rowWords = (link: HTMLElement) => {
          const row = link.closest("li, tr, [role=row], [role=listitem]");
          if (!row) return "";
          const own = (link.innerText || link.textContent || "").trim();
          return normalise((row as HTMLElement).innerText.replace(own, " "));
        };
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
            rowsByName.set(name, [...(rowsByName.get(name) ?? []), { href, words: rowWords(link) }]);
          }
        }
        for (const [name, hrefs] of hrefsByName) {
          const hrefByWords = new Map<string, string>();
          const toldApart = !generic.has(name) && rowsByName.get(name)!.every(({ href, words }) => {
            if (!words) return false;
            const other = hrefByWords.get(words);
            hrefByWords.set(words, href);
            return other === undefined || other === href;
          });
          if (hrefs.size > 1 && !toldApart)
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
      // A whole page legitimately mixes columns (a sidebar, then the main column), so the upward-move test only applies
      // inside one container: each form on a page, or the scope itself when it is a single stage.
      const containers: Locator[] = [];
      // Elements this probe tagged so it can walk them, removed again before it returns.
      const marker = "data-loupe-tab-order";
      if (mode === "fixture") containers.push(scope);
      else {
        // Forms are always walked, because their fields are meant to be read in order. Any other container (a group, a
        // toolbar, a page section) is walked only when the layout really puts its children in a different order from the
        // source: some child sits above, or to the left in the same row of, the child before it. A footer of link
        // columns or a sidebar beside the main column is read column by column on purpose and is left alone.
        const total = await scope.evaluate((root, attribute) => {
          const tabbable =
            'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex^="-"])';
          const usable = (element: HTMLElement) =>
            element.checkVisibility({ visibilityProperty: true }) &&
            [...element.querySelectorAll<HTMLElement>(tabbable)].filter(
              (stop) => stop.checkVisibility({ visibilityProperty: true }),
            ).length >= 2;
          const forms = [
            ...root.querySelectorAll<HTMLElement>("form, [role=form]"),
          ].filter(usable);
          const reordered = new Set<HTMLElement>();
          for (const parent of [
            root as HTMLElement,
            ...root.querySelectorAll<HTMLElement>("*"),
          ]) {
            const style = getComputedStyle(parent);
            if (!/flex|grid/.test(style.display) || style.direction === "rtl")
              continue;
            const rects = [...parent.children]
              .filter(
                (child): child is HTMLElement =>
                  child instanceof HTMLElement &&
                  child.checkVisibility({ visibilityProperty: true }) &&
                  !/absolute|fixed/.test(getComputedStyle(child).position),
              )
              .map((child) => child.getBoundingClientRect())
              .filter((rect) => rect.width > 0 && rect.height > 0);
            for (let index = 1; index < rects.length; index += 1) {
              const previous = rects[index - 1]!;
              const current = rects[index]!;
              const above = current.bottom <= previous.top + 2;
              const sameRow =
                current.top < previous.bottom - 2 &&
                previous.top < current.bottom - 2;
              if (above || (sameRow && current.right <= previous.left + 2)) {
                reordered.add(parent);
                break;
              }
            }
          }
          const groups = [
            ...root.querySelectorAll<HTMLElement>(
              "fieldset, [role=group], [role=radiogroup], [role=toolbar]",
            ),
            ...reordered,
          ].filter(usable);
          // A group already inside a form, or inside another group, is walked as part of that container.
          const outerGroups = [...new Set(groups)].filter(
            (element) =>
              !forms.some((form) => form.contains(element)) &&
              !groups.some(
                (other) => other !== element && other.contains(element),
              ),
          );
          const chosen = [...forms.slice(0, 6), ...outerGroups.slice(0, 6)];
          for (const [index, element] of chosen.entries())
            element.setAttribute(attribute, String(index));
          return chosen.length;
        }, marker);
        for (let index = 0; index < total; index += 1)
          containers.push(scope.locator(`[${marker}="${index}"]`));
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
      if (mode !== "fixture")
        await scope.evaluate((root, attribute) => {
          for (const element of root.querySelectorAll(`[${attribute}]`))
            element.removeAttribute(attribute);
        }, marker);
      if (examined === 0 && findings.length === 0) {
        return {
          status: "not-applicable",
          reason:
            mode === "fixture"
              ? "Fewer than two keyboard-focusable elements in scope."
              : "No form, group or CSS-reordered container with two or more keyboard-focusable controls, and no positive tabindex, in scope.",
        };
      }
      // A form inside a reordered container is walked twice; report each stop once.
      const reported = new Set<string>();
      return verdict(
        findings.filter((finding) => {
          const key = `${finding.message}|${finding.element ?? ""}`;
          if (reported.has(key)) return false;
          reported.add(key);
          return true;
        }),
      );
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
      // Every text field gets its own draft (up to four), because a page may keep the message and not the subject line.
      const fields = scope.locator(
        "textarea, input:not([type]), input[type=text], input[type=email]",
      );
      const typed = new Map<number, string>();
      for (
        let index = 0;
        index < Math.min(await fields.count(), 4);
        index += 1
      ) {
        const field = fields.nth(index);
        if (!(await field.isVisible()) || !(await field.isEditable())) continue;
        await field.fill(`loupe draft ${index + 1}`);
        typed.set(index, await field.inputValue());
      }
      // Read all drafts at the same simulated instant. Re-resolving the
      // locator handles a rebuilt form and preserves missing fields as null.
      const readDrafts = () =>
        fields.evaluateAll(
          (nodes, drafts) =>
            drafts.map(([index, value]) => ({
              value,
              current: (nodes[index] as HTMLInputElement | HTMLTextAreaElement | undefined)?.value ?? null,
            })),
          [...typed],
        );
      const dialogSelector = "[role=dialog],[role=alertdialog],dialog[open]";
      const extend =
        /extend|stay|keep|renew|refresh|prolong|resume|continue|more time|add time|still (here|working)/i;
      // A dialog listing sessions, idle jobs or timeouts is not itself
      // a warning. Require language about expiry or extending a session.
      const sessionText =
        /\b(?:session\b.{0,65}\b(?:expir\w*|end(?:s|ing|ed)?|time[sd]? ?out|remaining|inactive|idle|extend|renew)|(?:extend|renew|ending|expiring)\b.{0,35}\bsession|stay (?:signed|logged) in|(?:sign(?:ed|ing)?|log(?:ged|ging)?) ?out (?:in|soon|due)|(?:inactivity|idle) (?:warning|timeout)|(?:been )?(?:inactive|idle) for \d+|are you still (?:here|working|there)\b.{0,45}\b(?:session|signed in|logged in))\b/is;
      // A page that ends the session in silence shows no dialog at all: it moves to another address, clears the form,
      // or announces the end in its text. Only what is new since the first look counts as the session ending.
      const startUrl = page.url();
      const endedText =
        /session (has |had )?(expired|ended|timed out)|(been|were|are now) (signed|logged) out|logged you out|signed you out/i;
      const readText = () =>
        scope.evaluate((root) => (root as HTMLElement).innerText ?? "");
      const alreadyEnded = endedText.test(await readText());
      const sessionEnd = async (): Promise<string | null> => {
        try {
          if (page.url() !== startUrl) return `the page moved to ${page.url()}`;
          const [drafts, text] = await Promise.all([
            typed.size ? readDrafts() : [],
            alreadyEnded ? "" : readText(),
          ]);
          if (drafts.some((entry) => entry.current !== entry.value))
            return "the draft field was cleared or removed";
          if (!alreadyEnded && endedText.test(text))
            return "the page now says the session has ended";
        } catch {
          return page.url() !== startUrl ? "the page navigated away" : null;
        }
        return null;
      };
      // Keep looking for definite expiry failures. A broken clock cannot prove a successful extension.
      let clockFailed = false;
      const tick = () => page.clock.runFor(10_000).catch(() => { clockFailed = true; });
      const clockError = { status: "not-verified", reason: "The simulated clock failed to advance reliably. The session timing could not be verified." } as const;
      // Ten-second steps, so a warning shown for the last 20 seconds (WCAG 2.2.1) is never stepped over.
      for (let step = 1; step <= 180; step += 1) {
        await tick();
        const minute = Math.round((step * 10) / 6) / 10;
        const dialog = page
          .locator(dialogSelector)
          .filter({ hasText: sessionText })
          .first();
        if (!(await isLayerOpen(page, dialog))) {
          const ended = await sessionEnd();
          if (ended)
            return {
              status: "fail",
              findings: [
                {
                  message: `The session ended after ${minute} minute(s) of simulated time (${ended}) with no dialog warning of it first`,
                },
              ],
            };
          continue;
        }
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
        // The warning must come at least 20 seconds before the session ends (WCAG 2.2.1). It appeared within the last ten
        // seconds, so a session that is already over, or over after ten more, was warned of for under 20 seconds.
        const lateEnd =
          (await sessionEnd()) ?? (await tick().then(() => sessionEnd()));
        if (lateEnd)
          return {
            status: "fail",
            findings: [
              {
                message: `A warning dialog appeared after ${minute} minute(s) of simulated time, but the session ended within 20 seconds of it (${lateEnd}); WCAG 2.2.1 needs at least 20 seconds`,
              },
            ],
          };
        await button.click();
        const findings: Finding[] = [];
        if (
          typed.size > 0 &&
          (await readDrafts()).some((entry) => entry.current !== entry.value)
        )
          findings.push({
            message:
              "The draft field's value changed after the session was extended",
          });
        // Extending has to work: the session must not end for a while after it, unless the page warns again first. The
        // dialog's own wording is the only hint of how long a session lasts, so look as far ahead as one warning period.
        let warnedAgain = false;
        let dialogClosed = !(await dialog.isVisible().catch(() => false));
        for (let later = 1; later <= 150; later += 1) {
          await tick();
          const open = await dialog.isVisible().catch(() => false);
          if (!open) dialogClosed = true;
          else if (dialogClosed) warnedAgain = true;
          const ended = await sessionEnd();
          if (!ended) continue;
          if (!warnedAgain && later <= 36)
            findings.push({
              message: `The session ended ${later * 10} seconds after the extend action was activated (${ended}), with no new warning, so the action did not extend it`,
            });
          // The session is over: the draft must still be recoverable, for example restored when the page is reloaded.
          if (typed.size > 0) {
            try {
              await page.goto(startUrl, { waitUntil: "load" });
              // Only the page the draft was typed on can show it again; a sign-in page's own field says nothing. One
              // field coming back is a recoverable draft; none of them is not.
              if (
                page.url() === startUrl &&
                !(await readDrafts()).some(
                  (entry) => entry.current === entry.value,
                )
              )
                findings.push({
                  message:
                    "After the session ended no draft was recoverable: every field typed into is empty when the page is loaded again",
                });
            } catch {
              /* the page could not be loaded again, so there is no field to read */
            }
          }
          break;
        }
        if (clockFailed && !findings.length) return clockError;
        return verdict(findings);
      }
      if (clockFailed) return clockError;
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
      await startTabbingAt(scope);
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
