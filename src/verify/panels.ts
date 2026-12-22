import type { ElementHandle, Locator, Page } from "playwright";
import { installOpenCheck, type OpenCheckWindow, removeOpenCheck } from "../probes/open-layers";
import { notDisclosures, outsideContent, pressToggle, refusalOf } from "../probes/disclosures";
import { waitForQuietDom } from "./page-ready";
import type { StepOutcome } from "./steps";

/** Index within the current panel, plus witnesses to avoid clicking a different control on replay. */
export type Panel = { index: number; label: string; kind: "details" | "button" };
const triggers = "details > summary:first-of-type, button[aria-expanded]";
const timeout = 5_000;
const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"]';

/** Only inline disclosures. Some components mount the region and set aria-controls on the first expansion. */
export async function closedPanels(root: Locator): Promise<Panel[]> {
  const page = root.page();
  await page.evaluate(installOpenCheck);
  return root.locator(triggers).evaluateAll((elements, { excluded, notDisclosures }) => {
    const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
    const modal = document.querySelector("dialog:modal") ??
      [...document.querySelectorAll('[aria-modal="true"]')].find((layer) => isOpen?.(layer));
    return elements.flatMap<Panel>((element, index) => {
      if ((modal && !modal.contains(element)) || element.closest(excluded) || element.closest('[inert], [aria-hidden="true"]') ||
          !element.checkVisibility({ visibilityProperty: true })) return [];
      const label = (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ");
      if (element.tagName === "SUMMARY")
        return element.parentElement?.hasAttribute("open") ? [] : [{ index, label, kind: "details" }];
      if (!(element instanceof HTMLButtonElement) || element.getAttribute("aria-expanded") !== "false" ||
          element.matches(notDisclosures) ||
          (element.form && element.type !== "button")) return [];
      const id = element.getAttribute("aria-controls");
      const target = id && document.getElementById(id);
      if (target) {
        if (target.contains(element) || target.closest(excluded) ||
            target.matches('dialog, [role="dialog"], [role="alertdialog"], [role="tooltip"], a, input, select, button')) return [];
      } else if (!element.closest('h1,h2,h3,h4,h5,h6,[role="heading"],[class*="collapsible" i],[class*="accordion" i],[class*="disclosure" i],[data-accordion-item]')) {
        return [];
      }
      return [{ index, label, kind: "button" }];
    });
  }, { excluded: outsideContent, notDisclosures }).finally(() => page.evaluate(removeOpenCheck));
}

/** The closed panels that may be opened, and a line for each one that stays closed, saying why. */
export async function openablePanels(root: Locator): Promise<{ panels: Panel[]; leftClosed: string[] }> {
  const panels: Panel[] = [];
  const leftClosed: string[] = [];
  for (const panel of await closedPanels(root)) {
    const handle = await root.locator(triggers).nth(panel.index).elementHandle({ timeout }).catch(() => null);
    const refusal = handle && (await refusalOf(handle as ElementHandle<Element>, { contentOnly: true }));
    if (refusal) leftClosed.push(`"${panel.label || `panel ${panel.index + 1}`}" stayed closed: ${refusal}`);
    else panels.push(panel);
  }
  return { panels, leftClosed };
}

/** Replay one route in a fresh page so opening an accordion sibling cannot erase a state we meant to check. */
export async function expandPanels(page: Page, root: Locator, path: Panel[]) {
  const steps: StepOutcome[] = [];
  for (const panel of path) {
    const action = `expand ${panel.label || `panel ${panel.index + 1}`}`;
    try {
      const trigger = root.locator(triggers).nth(panel.index);
      await trigger.waitFor({ state: "visible", timeout });
      const matches = async () => (await closedPanels(root)).some((item) =>
        item.index === panel.index && item.label === panel.label && item.kind === panel.kind);
      // A lazy panel can temporarily occupy the same index. Only wait for
      // quiet on a mismatch, then verify the same identity before pressing.
      if (!(await matches())) {
        if (!(await waitForQuietDom(page))) throw new Error("The disclosure list did not settle.");
        if (!(await matches())) throw new Error("The closed disclosure changed or disappeared before replay.");
      }
      const handle = await trigger.elementHandle({ timeout });
      // aria-controls is optional. Only accept a neighboring panel if this click actually revealed it.
      const sibling = await handle.evaluate((button, heading) => button.parentElement?.matches(heading), heading)
        ? trigger.locator("xpath=../following-sibling::*[1]")
        : trigger.locator("xpath=following-sibling::*[1]");
      const previous = panel.kind === "button" && await sibling.isVisible()
        ? await sibling.elementHandle({ timeout })
        : null;
      const refusal = await pressToggle(page, handle as ElementHandle<Element>, "click", { contentOnly: true });
      if (refusal) throw new Error(`The disclosure was not pressed: ${refusal}.`);
      if (panel.kind === "details") {
        root = trigger.locator("xpath=parent::details[@open]");
      } else {
        const opened = await page.waitForFunction(({ button, heading, previous }) => {
          if (button.getAttribute("aria-expanded") !== "true") return;
          const id = button.getAttribute("aria-controls");
          if (id) return document.getElementById(id) ? "#" + CSS.escape(id) : undefined;
          const header = button.parentElement?.matches(heading) ? button.parentElement : button;
          const next = header.nextElementSibling;
          if (next !== previous && next?.checkVisibility({ visibilityProperty: true }))
            return "sibling";
        }, { button: handle, heading, previous }, { timeout });
        const selector = await opened.jsonValue();
        root = selector === "sibling" ? sibling : root.locator("css=" + selector);
      }
      await root.waitFor({ state: "visible", timeout });
      // Expanding a disclosure is not a request to capture its trigger's hover state.
      // Move off the document before recording the open panel, including nested panels.
      await page.mouse.move(-1, -1);
      // A panel can be visible while its contents are still moving. Ignore decorative infinite animations.
      await root.evaluate(async (element) => {
        const transitions = element.getAnimations().filter((animation) =>
          animation.timeline instanceof DocumentTimeline && animation.playState === "running" && animation.playbackRate !== 0 && Number.isFinite(animation.effect?.getComputedTiming().endTime));
        await Promise.allSettled(transitions.map((animation) => animation.finished));
      }, undefined, { timeout });
      steps.push({ action, ok: true });
    } catch (error) {
      steps.push({ action, ok: false, error: (error as Error).message.split("\n")[0] });
      break;
    }
  }
  return { root, steps };
}
