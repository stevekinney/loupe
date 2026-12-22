/**
 * Scripted steps that put a page into a state a URL alone can't reach: an open dialog, a hovered row, a filled
 * field, a submitted form with its errors showing. `--step <page>=<action>` names one step; a page's steps run in
 * the order given, after the page loads and before it is captured.
 */
import type { Page } from "playwright";

export type Step =
  | { kind: "click" | "hover" | "focus" | "wait"; selector: string }
  | { kind: "fill"; selector: string; value: string }
  | { kind: "press"; key: string };

export type StepOutcome = {
  /** The step exactly as it was written on the command line. */
  action: string;
  ok: boolean;
  /** First line of the browser's error when the step failed. */
  error?: string;
};

export const stepKinds = ["click", "hover", "focus", "fill", "press", "wait"];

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

/** Parses `click:<selector>`, `hover:<selector>`, `focus:<selector>`, `fill:<selector>=<value>`, `press:<key>`, `wait:<selector>`. */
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
  return { kind: kind as "click" | "hover" | "focus" | "wait", selector: rest };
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
  // A visible descendant can mount before its owning editor is usable. Wait for
  // every ancestor that gates interaction to leave inert/busy state before acting;
  // otherwise a scripted step can press the body and produce a false state.
  const waitForActionable = async () => {
    await target.waitFor({ state: "visible", timeout: stepTimeout });
    await target.evaluate((element) => {
      const blocked = (node: Element | null) => {
        for (let current = node; current; current = current.parentElement)
          if (current.hasAttribute("inert") || current.getAttribute("aria-busy") === "true") return true;
        return false;
      };
      return new Promise<void>((resolve, reject) => {
        if (!blocked(element)) return resolve();
        const deadline = performance.now() + 5_000;
        const check = () => {
          if (!blocked(element)) return resolve();
          if (performance.now() >= deadline) return reject(new Error("target remained inside an inert or busy region"));
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    });
  };
  await waitForActionable();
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
      return;
  }
}

/** Runs a page's steps in order and stops at the first failure: later steps would act on the wrong state. */
export async function runSteps(
  page: Page,
  steps: { action: string; step: Step }[],
): Promise<StepOutcome[]> {
  // Controlled fields can mirror every edit into defaultValue. Remember the
  // targets of input events during replay, without copying their contents.
  if (steps.some(({ step }) => step.kind === "fill" || step.kind === "press")) {
    const observeEdits = () => {
      const state = window as Window & {
        __loupeEditedFields?: WeakSet<Element>;
        __loupeTrackInput?: (event: Event) => void;
      };
      const edited = state.__loupeEditedFields ??= new WeakSet<Element>();
      state.__loupeTrackInput ??= event => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
          edited.add(event.target);
      };
      // document.open() clears listeners but can keep the window. Registering
      // the same callback again is harmless when the listener is still present.
      document.addEventListener("input", state.__loupeTrackInput, true);
    };
    // The current document is already loaded. A link or form submission can
    // replace it before the next edit, so observe subsequent documents too.
    await page.addInitScript(observeEdits);
    await page.evaluate(observeEdits);
  }
  const outcomes: StepOutcome[] = [];
  for (const { action, step } of steps) {
    const error = await runStep(page, step).then(
      () => null,
      (failure: Error) => failure.message.split("\n")[0] ?? "failed",
    );
    outcomes.push(error === null ? { action, ok: true } : { action, ok: false, error });
    if (error !== null) break;
  }
  return outcomes;
}
