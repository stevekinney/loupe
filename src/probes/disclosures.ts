/**
 * Pressing a disclosure without pressing anything else. A row that opens can hold a command of its own, be a link, or
 * be a command itself, so a press is made only at a point that belongs to the toggle and nothing inside it.
 */
import type { ElementHandle, Page } from "playwright";
import { notDisclosures, outsideContent } from "../verify/panels";

/** Names of controls that can do something the page's owner never asked for. A control with one is never pressed. */
export const DESTRUCTIVE =
  /\b(delete|remove|discard|pay|buy|purchase|order|checkout|check out|subscribe|sign in|log in|sign out|log out|logout|submit|send|publish|archive|confirm|save|add to cart|add to bag)\b/i;

/** Why a toggle is left alone. `not-shown` and `not-a-disclosure` mean there is nothing to measure there. */
export type Refusal =
  | "not-shown"
  | "not-a-disclosure"
  | "inside a closed one"
  | "a link"
  | "named like a command"
  | "a submit button"
  | "in navigation, a menu or a toolbar"
  | "covered, or with no clear spot to press";

/** Decides from the markup alone whether a toggle may be pressed. Undefined means it may. */
export function refusalOf(
  toggle: ElementHandle<Element>,
  options: { skipNavigation: boolean },
): Promise<Refusal | undefined> {
  return toggle.evaluate(
    (
      element,
      { destructive, notDisclosures, outsideContent },
    ): Refusal | undefined => {
      const folded = () => {
        // A summary shows while its own details is closed, so look from outside that one.
        const outer = element.matches("summary")
          ? element.parentElement?.parentElement
          : element.parentElement;
        if (outer?.closest("details:not([open])")) return true;
        return [
          ...document.querySelectorAll(
            '[aria-expanded="false"][aria-controls]',
          ),
        ].some((other) =>
          other
            .getAttribute("aria-controls")!
            .split(/\s+/)
            .some(
              (id) =>
                other !== element &&
                document.getElementById(id)?.contains(element),
            ),
        );
      };
      if (!element.checkVisibility({ visibilityProperty: true }))
        return folded() ? "inside a closed one" : "not-shown";
      if (element.closest("[inert], [aria-hidden=true]")) return "not-shown";
      const modal =
        document.querySelector("dialog:modal") ??
        [...document.querySelectorAll('[aria-modal="true"]')].find(
          (candidate) => candidate.getClientRects().length > 0,
        );
      if (modal && !modal.contains(element)) return "not-shown";
      if (element.closest("a[href]")) return "a link";
      if (!element.matches("summary") && element.matches(notDisclosures))
        return "not-a-disclosure";
      if (
        element instanceof HTMLButtonElement &&
        element.form &&
        element.type !== "button"
      )
        return "a submit button";
      // The toggle's own words: a command nested in the row has its own name and is never pressed anyway.
      const own = element.cloneNode(true) as Element;
      for (const nested of own.querySelectorAll(
        "a, button, input, select, textarea, [role=button], [role=link], script, style",
      ))
        nested.remove();
      const name = (
        element.getAttribute("aria-label") ||
        own.textContent ||
        ""
      ).trim();
      // "How do I delete my account?" opens an answer. "Delete account" may not.
      if (!/[?？]$/.test(name) && new RegExp(destructive, "i").test(name))
        return "named like a command";
      if (outsideContent && element.closest(outsideContent))
        return "in navigation, a menu or a toolbar";
      return undefined;
    },
    {
      destructive: DESTRUCTIVE.source,
      notDisclosures,
      outsideContent: options.skipNavigation ? outsideContent : "",
    },
  );
}

/**
 * Presses the toggle with the mouse and returns true, or presses nothing and returns false. The point has to hit the
 * toggle or plain content in it, never a control inside it, both before and after the pointer comes to rest there.
 * If the page still moves under the pointer, the press is stopped on its way in.
 */
export async function pressDisclosure(
  page: Page,
  toggle: ElementHandle<Element>,
): Promise<boolean> {
  await toggle.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
  const guard = await toggle.evaluateHandle((element) => {
    const interactive =
      "a, button, input, select, textarea, label, summary, video, audio, iframe, object, embed, [role=button], [role=link], [role=checkbox], [role=switch], [role=radio], [role=tab], [role=menuitem], [role=option], [role=combobox], [role=textbox], [role=slider], [contenteditable], [tabindex], [onclick]";
    /** The nearest control that holds a node, looking out through shadow roots. */
    const controlOf = (start: Element | null) => {
      let node = start;
      while (node) {
        const control: Element | null = node.closest(interactive);
        if (control) return control;
        const top = node.getRootNode();
        node = top instanceof ShadowRoot ? top.host : null;
      }
      return null;
    };
    const hitAt = (x: number, y: number) => {
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    };
    const isClear = (x: number, y: number) =>
      element.isConnected &&
      !element.closest("a[href]") &&
      controlOf(hitAt(x, y)) === element;
    const events = [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ];
    let stopped = false;
    const check = (event: Event) => {
      const [target] = event.composedPath();
      if (target instanceof Element && controlOf(target) === element) return;
      stopped = true;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const name of events) addEventListener(name, check, true);
    return {
      isClear,
      pick() {
        const box = element.getBoundingClientRect();
        for (const down of [0.5, 0.25, 0.75])
          for (const across of [0.5, 0.25, 0.75, 0.1, 0.9, 0.03, 0.97]) {
            const x = box.left + box.width * across;
            const y = box.top + box.height * down;
            if (isClear(x, y)) return { x, y };
          }
        return null;
      },
      finish() {
        for (const name of events) removeEventListener(name, check, true);
        return !stopped;
      },
    };
  });
  try {
    let pressed = false;
    for (let attempt = 0; attempt < 3 && !pressed; attempt++) {
      const point = await guard.evaluate((held) => held.pick());
      if (!point) break;
      // A row can show its commands only under the pointer, so rest there first and look again.
      await page.mouse.move(point.x, point.y);
      const clear = await guard.evaluate(async (held, { x, y }) => {
        for (let frame = 0; frame < 2; frame++)
          await new Promise((resolve) => requestAnimationFrame(resolve));
        return held.isClear(x, y);
      }, point);
      if (!clear) continue;
      await page.mouse.click(point.x, point.y);
      pressed = true;
    }
    return (await guard.evaluate((held) => held.finish())) && pressed;
  } finally {
    await guard.dispose().catch(() => undefined);
  }
}

/** "3 disclosures were not measured: 2 past the first 12, 1 named like a command." Undefined when none was skipped. */
export function describeSkipped(
  skipped: Map<string, number>,
): string | undefined {
  const total = [...skipped.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return undefined;
  return `${total} ${total === 1 ? "disclosure was" : "disclosures were"} not measured: ${[...skipped].map(([reason, count]) => `${count} ${reason}`).join(", ")}.`;
}
