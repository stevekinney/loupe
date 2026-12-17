/**
 * Scripted steps that put a page into a state a URL alone can't reach: an open dialog, a hovered row, a filled
 * field, a submitted form with its errors showing. `--step <page>=<action>` names one step; a page's steps run in
 * the order given, after the page loads and before it is captured.
 */
import type { Page } from "playwright";

export type Step =
  | { kind: "click" | "hover" | "focus" | "wait" | "scroll"; selector: string }
  | { kind: "fill"; selector: string; value: string }
  | { kind: "press"; key: string };

export type StepOutcome = {
  /** The step exactly as it was written on the command line. */
  action: string;
  ok: boolean;
  /** First line of the browser's error when the step failed. */
  error?: string;
  /** Why the step was not applied, when it could not apply in this cell. The step is not a failure. */
  skipped?: string;
};

export const touchHoverReason =
  "a touch device has no hover, so this step was not applied in a touch cell";

export const touchWaitReason =
  "this waits for what a hover shows, and a touch cell skipped that hover";

export const stepKinds = [
  "click",
  "hover",
  "focus",
  "fill",
  "press",
  "wait",
  "scroll",
];

const stepTimeout = 5_000;

/**
 * Where a fill's CSS selector ends: the first equals sign outside square brackets and quotes. An attribute selector
 * such as [name="email"] stays whole, and so does a value with its own equals signs, such as a URL with a query.
 */
function selectorEnd(rest: string): number {
  let depth = 0;
  let quote = "";
  for (let index = 0; index < rest.length; index += 1) {
    const character = rest[index];
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = "";
    } else if (character === '"' || character === "'") quote = character;
    else if (character === "[") depth += 1;
    else if (character === "]") depth = Math.max(0, depth - 1);
    else if (character === "=" && depth === 0) return index;
  }
  return -1;
}

/** Parses `click:<selector>`, `hover:<selector>`, `focus:<selector>`, `fill:<selector>=<value>`, `press:<key>`, `wait:<selector>`, `scroll:top` or `scroll:<selector>`. */
export function parseStep(action: string): Step {
  const split = action.indexOf(":");
  const kind = action.slice(0, split);
  const rest = action.slice(split + 1).trim();
  if (split < 1 || !stepKinds.includes(kind) || !rest)
    throw new Error(
      `A step is one of ${stepKinds.join(", ")} followed by a colon and its target, got "${action}"`,
    );
  if (kind === "press") return { kind, key: rest };
  if (kind === "fill") {
    const equals = selectorEnd(rest);
    if (equals < 1)
      throw new Error(`fill needs <selector>=<value>, got "${action}"`);
    return {
      kind,
      selector: rest.slice(0, equals).trim(),
      value: rest.slice(equals + 1),
    };
  }
  return {
    kind: kind as "click" | "hover" | "focus" | "wait" | "scroll",
    selector: rest,
  };
}

/** Groups repeated `<page>=<action>` entries by page, keeping each page's steps in the order given. */
export function parseSteps(
  entries: string[],
  pageNames: string[],
): Map<string, { action: string; step: Step }[]> {
  const steps = new Map<string, { action: string; step: Step }[]>();
  for (const entry of entries) {
    const split = entry.indexOf("=");
    const name = entry.slice(0, split);
    const action = entry.slice(split + 1).trim();
    if (split < 1 || !pageNames.includes(name))
      throw new Error(
        `--step needs <page>=<action> for a named page, got "${entry}"`,
      );
    steps.set(name, [
      ...(steps.get(name) ?? []),
      { action, step: parseStep(action) },
    ]);
  }
  return steps;
}

async function runStep(page: Page, step: Step): Promise<void> {
  if (step.kind === "press") return page.keyboard.press(step.key);
  const target = page.locator(step.selector).first();
  switch (step.kind) {
    case "click":
      return target.click({ timeout: stepTimeout });
    case "hover":
      return target.hover({ timeout: stepTimeout });
    case "focus":
      // After a click the browser is in pointer mode, where a scripted focus draws no :focus-visible ring. A bare
      // Shift press puts it back in keyboard mode without typing or moving anything.
      await page.keyboard.press("Shift");
      return target.focus({ timeout: stepTimeout });
    case "fill":
      return target.fill(step.value, { timeout: stepTimeout });
    case "wait":
      return target.waitFor({ state: "visible", timeout: stepTimeout });
    case "scroll":
      // `scroll:top` puts the page back at its top, where a sticky or fixed element sits as it does on load; any
      // other target is brought to the middle of the window.
      if (step.selector === "top")
        return page.evaluate(() => window.scrollTo(0, 0));
      return target.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
  }
}

/** Runs a page's steps in order and stops at the first failure: later steps would act on the wrong state. */
export async function runSteps(
  page: Page,
  steps: { action: string; step: Step }[],
  options: { touch?: boolean } = {},
): Promise<StepOutcome[]> {
  const outcomes: StepOutcome[] = [];
  let hoverSkipped = false;
  for (const { action, step } of steps) {
    // A phone has no pointer to hover with. Hovering would show a state it cannot reach, so the step is left out
    // and the outcome says so; later steps still run.
    if (step.kind === "hover" && options.touch) {
      hoverSkipped = true;
      outcomes.push({ action, ok: true, skipped: touchHoverReason });
      continue;
    }
    const error = await runStep(page, step).then(
      () => null,
      (failure: Error) => failure.message.split("\n")[0] ?? "failed",
    );
    // A wait that follows a skipped hover is waiting for what the hover would have shown. It cannot come true here,
    // so it is skipped too, with the reason, instead of failing the cell for a state a phone does not have.
    if (error !== null && step.kind === "wait" && hoverSkipped) {
      outcomes.push({ action, ok: true, skipped: touchWaitReason });
      continue;
    }
    outcomes.push(
      error === null ? { action, ok: true } : { action, ok: false, error },
    );
    if (error !== null) break;
  }
  return outcomes;
}
