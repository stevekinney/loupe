/**
 * The one place that presses a toggle. It holds the element it was given, never a selector or a position, because the
 * control at a position can be a different one after the last press. What makes a press safe is asked in the page at
 * three moments: before the press, once the pointer or the focus is there, and as each event arrives.
 */
import type { ElementHandle, JSHandle, Page } from "playwright";
import {
  installOpenCheck,
  type OpenCheckWindow,
  removeOpenCheck,
} from "./open-layers";

/** Names of controls that can do something the page's owner never asked for. A control with one is never pressed. */
export const DESTRUCTIVE =
  /\b(delete|remove|discard|pay|buy|purchase|order|checkout|check out|subscribe|sign in|log in|sign out|log out|logout|submit|send|publish|archive|confirm|save|add to cart|add to bag)\b/i;
/** A toggle has no reason to be named like these either. */
const COMMAND = new RegExp(
  `${DESTRUCTIVE.source}|\\b(cancel|unsubscribe)\\b`,
  "i",
);
/** "How do I delete my account?" opens an answer. "Delete account?" and "Are you sure you want to delete it?" may not. */
const QUESTION =
  /^(?!are you sure|do you (really )?want)(how|what|when|where|why|who|which|can|could|do|does|did|is|are|will|would|should|may|must|has|have|if)\b.*[?？]$/i;

/** Regions whose toggles open menus and trees, not a panel of the page's own content. */
export const outsideContent =
  'nav, [role="navigation"], [role="menu"], [role="listbox"], [role="tree"], [role="tablist"], [role="toolbar"], [popover]';
/** Buttons that can carry aria-expanded and still open something else, or nothing. */
export const notDisclosures =
  ':disabled, [aria-disabled="true"], [aria-haspopup]:not([aria-haspopup="false"]), [popovertarget], [commandfor], [role]:not([role="button"])';

/** Why a toggle is left alone. `not-shown` and `not-a-disclosure` mean there is nothing to measure there. */
export type Refusal =
  | "not-shown"
  | "not-a-disclosure"
  | "inside a closed one"
  | "a link"
  | "named like a command"
  | "a submit button"
  | "in navigation, a menu or a toolbar"
  | "covered, or with no clear spot to press"
  | "unable to take the keyboard focus"
  | "passing the focus on to another control"
  | "gone or replaced by the time it was pressed";

export type PressOptions = {
  /** Leave toggles in navigation, menus and toolbars alone, and buttons that open a popover instead of a panel. */
  contentOnly: boolean;
  /** Runs once the pointer or the focus is there, just before the press, because arriving can already open a toggle. */
  beforePress?: () => Promise<void>;
};

type Guard = {
  refusal(): Refusal | undefined;
  /** A point that hits the toggle or plain content in it, never a control inside it. */
  pick(): { x: number; y: number } | null;
  isClear(x: number, y: number): boolean;
  center(): void;
  /** Undefined when the toggle has the focus afterwards. */
  focus(): Refusal | undefined;
  hasFocus(): boolean;
  listen(): void;
  /** Stops listening. Returns why the press did not reach the toggle, or undefined when it did. */
  finish(activation: "click" | "keydown"): Refusal | undefined;
};

/** Runs in the page. Every question below is asked of `element` itself, so it can't be answered for another control. */
function installGuard(
  element: Element,
  config: {
    command: string;
    question: string;
    notDisclosures: string;
    outsideContent: string;
  },
): Guard {
  const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
  const command = new RegExp(config.command, "i");
  const question = new RegExp(config.question, "i");
  const interactive =
    "a, button, input, select, textarea, label, summary, video, audio, iframe, object, embed, [role=button], [role=link], [role=checkbox], [role=switch], [role=radio], [role=tab], [role=menuitem], [role=option], [role=combobox], [role=textbox], [role=slider], [contenteditable], [tabindex], [onclick]";
  const folded = () => {
    // A summary shows while its own details is closed, so look from outside that one.
    const outer = element.matches("summary")
      ? element.parentElement?.parentElement
      : element.parentElement;
    if (outer?.closest("details:not([open])")) return true;
    return [
      ...document.querySelectorAll('[aria-expanded="false"][aria-controls]'),
    ].some((other) =>
      other
        .getAttribute("aria-controls")!
        .split(/\s+/)
        .some(
          (id) =>
            other !== element && document.getElementById(id)?.contains(element),
        ),
    );
  };
  /** Every name a person or a screen reader could know the toggle by. A command nested in the row has its own. */
  const names = () => {
    const own = element.cloneNode(true) as Element;
    for (const nested of own.querySelectorAll(
      "a, button, input, select, textarea, [role=button], [role=link], script, style",
    ))
      nested.remove();
    return [
      element.getAttribute("aria-label"),
      (element.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .filter((id) => id !== "" && id !== element.id)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" "),
      own.textContent,
      element.getAttribute("title"),
      element instanceof HTMLInputElement ? element.value : "",
      ...[...own.querySelectorAll("img[alt]")].map((image) =>
        image.getAttribute("alt"),
      ),
    ]
      .map((name) => (name ?? "").replace(/\s+/g, " ").trim())
      .filter((name) => name !== "");
  };
  const refusal = (): Refusal | undefined => {
    if (!element.isConnected)
      return "gone or replaced by the time it was pressed";
    if (!element.checkVisibility({ visibilityProperty: true }))
      return folded() ? "inside a closed one" : "not-shown";
    if (element.closest("[inert], [aria-hidden=true]")) return "not-shown";
    const modal =
      document.querySelector("dialog:modal") ??
      [...document.querySelectorAll('[aria-modal="true"]')].find((candidate) =>
        isOpen?.(candidate),
      );
    if (modal && !modal.contains(element)) return "not-shown";
    if (element.closest("a[href]")) return "a link";
    if (!element.matches("summary") && element.matches(config.notDisclosures))
      return "not-a-disclosure";
    if (
      (element instanceof HTMLButtonElement &&
        element.form &&
        element.type !== "button") ||
      element.matches("input[type=submit], input[type=image]")
    )
      return "a submit button";
    if (names().some((name) => command.test(name) && !question.test(name)))
      return "named like a command";
    if (config.outsideContent && element.closest(config.outsideContent))
      return "in navigation, a menu or a toolbar";
    return undefined;
  };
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
    element.isConnected && controlOf(hitAt(x, y)) === element;
  const hasFocus = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement)
      active = active.shadowRoot.activeElement;
    return active === element;
  };
  const events = [
    "pointerdown",
    "mousedown",
    "pointerup",
    "mouseup",
    "click",
    "keydown",
    "keypress",
    "keyup",
  ];
  const landed = new Set<string>();
  let stopped: Refusal | undefined;
  const check = (event: Event) => {
    // The page's own script made this one, as a toggle does that hands its click on. It is not the press.
    if (!event.isTrusted) return;
    const [target] = event.composedPath();
    const reason =
      target instanceof Element && controlOf(target) === element
        ? refusal()
        : "gone or replaced by the time it was pressed";
    if (reason === undefined) {
      landed.add(event.type);
      return;
    }
    stopped ??= reason;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  return {
    refusal,
    isClear,
    hasFocus,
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
    center: () =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    focus() {
      let taken = false;
      const take = () => {
        taken = true;
      };
      element.addEventListener("focus", take, true);
      (element as HTMLElement).focus();
      element.removeEventListener("focus", take, true);
      if (hasFocus()) return undefined;
      return taken
        ? "passing the focus on to another control"
        : "unable to take the keyboard focus";
    },
    listen() {
      for (const name of events) addEventListener(name, check, true);
    },
    finish(activation) {
      for (const name of events) removeEventListener(name, check, true);
      if (landed.has(activation)) return undefined;
      return stopped ?? "gone or replaced by the time it was pressed";
    },
  };
}

async function guardOf(
  toggle: ElementHandle<Element>,
  options: PressOptions,
): Promise<JSHandle<Guard>> {
  await toggle.evaluate(installOpenCheck);
  const guard = await toggle.evaluateHandle(installGuard, {
    command: COMMAND.source,
    question: QUESTION.source,
    notDisclosures: options.contentOnly
      ? notDisclosures
      : ":disabled, [aria-disabled=true], [commandfor]",
    outsideContent: options.contentOnly ? outsideContent : "",
  });
  await toggle.evaluate(removeOpenCheck);
  return guard;
}

/** Whether a toggle may be pressed as it is now. Undefined means it may. */
export async function refusalOf(
  toggle: ElementHandle<Element>,
  options: PressOptions,
): Promise<Refusal | undefined> {
  const guard = await guardOf(toggle, options);
  try {
    return await guard.evaluate((held) => held.refusal());
  } finally {
    await guard.dispose().catch(() => undefined);
  }
}

/** Two frames, for whatever the pointer or the focus changed to be on screen. */
const nextFrames = async () => {
  for (let frame = 0; frame < 2; frame++)
    await new Promise((resolve) => requestAnimationFrame(resolve));
};

/**
 * Presses the toggle with the mouse or with Enter and returns undefined, or presses nothing and returns why. An event
 * that reaches any other control, or this one once it may no longer be pressed, is stopped before the page hears it.
 */
export async function pressToggle(
  page: Page,
  toggle: ElementHandle<Element>,
  method: "click" | "Enter",
  options: PressOptions,
): Promise<Refusal | undefined> {
  const covered = "covered, or with no clear spot to press";
  const guard = await guardOf(toggle, options);
  try {
    const refusal = () => guard.evaluate((held) => held.refusal());
    const unsafe = await refusal();
    if (unsafe) return unsafe;
    if (method === "Enter") {
      const unfocused = await guard.evaluate((held) => held.focus());
      if (unfocused) return unfocused;
      await page.evaluate(nextFrames);
      const changed = await refusal();
      if (changed) return changed;
      if (!(await guard.evaluate((held) => held.hasFocus())))
        return "passing the focus on to another control";
      await options.beforePress?.();
      await guard.evaluate((held) => held.listen());
      await page.keyboard.press("Enter");
      return await guard.evaluate((held) => held.finish("keydown"));
    }
    await toggle
      .scrollIntoViewIfNeeded({ timeout: 1500 })
      .catch(() => undefined);
    for (let attempt = 0; attempt < 3; attempt++) {
      let point = await guard.evaluate((held) => held.pick());
      if (!point) {
        // Something pinned to an edge can sit over it, so try again from the middle of the window.
        await guard.evaluate((held) => held.center());
        await page.evaluate(nextFrames);
        point = await guard.evaluate((held) => held.pick());
      }
      if (!point) break;
      // A row can show its commands only under the pointer, so rest there first and look again.
      await page.mouse.move(point.x, point.y);
      await page.evaluate(nextFrames);
      const changed = await refusal();
      if (changed) return changed;
      if (
        !(await guard.evaluate((held, { x, y }) => held.isClear(x, y), point))
      )
        continue;
      await options.beforePress?.();
      await guard.evaluate((held) => held.listen());
      await page.mouse.click(point.x, point.y);
      return await guard.evaluate((held) => held.finish("click"));
    }
    return covered;
  } finally {
    await guard.evaluate((held) => held.finish("click")).catch(() => undefined);
    await guard.dispose().catch(() => undefined);
  }
}

/** "3 disclosures were not measured: 2 past the first 12, 1 named like a command." Undefined when none was skipped. */
export function describeSkipped(
  skipped: Map<string, number>,
): string | undefined {
  const total = [...skipped.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return undefined;
  return `${total} ${total === 1 ? "disclosure was" : "disclosures were"} not measured: ${[...skipped].map(([reason, count]) => `${count} ${reason.replaceAll("-", " ")}`).join(", ")}.`;
}
