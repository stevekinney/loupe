import type { Page } from "playwright";
import { inspectComposedControls } from "../composed-controls";
import { type OpenCheckWindow, withOpenCheck } from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

const done = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const styleSnapshot = (element: Element) => {
  const style = getComputedStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    boxShadow: style.boxShadow,
    borderColor: style.borderColor,
    transform: style.transform,
    filter: style.filter,
    textDecoration: style.textDecorationLine,
  };
};

// A state change shows up in computed style the moment a transition starts, so a short wait is enough to see it.
const settle = (page: Page) => page.waitForTimeout(120);

const changed = (
  first: Record<string, string>,
  second: Record<string, string>,
  keys: string[],
) => keys.filter((key) => first[key] !== second[key]);

// What a button paints, with see-through colors laid over whatever is behind it. The ink counts only where
// there is text or an icon, and a side with no border shows the fill.
const paintSnapshot = (element: Element) => {
  const context = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const chain: Element[] = [];
  for (let node: Element | null = element; node; node = node.parentElement)
    chain.unshift(node);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 1, 1);
  const lay = (color: string) => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  let ground = [255, 255, 255];
  for (const node of chain) {
    const style = getComputedStyle(node);
    // A picture or gradient has no single color to compare.
    if (style.backgroundImage !== "none") return null;
    ground = lay(style.backgroundColor);
  }
  const style = getComputedStyle(element);
  const over = (color: string) => {
    lay(`rgb(${ground.join(" ")})`);
    return lay(color);
  };
  return {
    fill: ground,
    ink:
      element.textContent?.trim() ||
      (element instanceof HTMLInputElement && element.value.trim()) ||
      element.querySelector("svg")
        ? over(style.color)
        : null,
    borders: (["top", "right", "bottom", "left"] as const).map((side) =>
      parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0
        ? over(style.getPropertyValue(`border-${side}-color`))
        : ground,
    ),
  };
};

const luminance = (color: number[]) => {
  const [red = 0, green = 0, blue = 0] = color.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

// The largest contrast among the painted colors that changed, or null when a change in hue makes it plain anyway.
const faintest = (
  first: NonNullable<ReturnType<typeof paintSnapshot>>,
  second: NonNullable<ReturnType<typeof paintSnapshot>>,
) => {
  let contrast = 1;
  const pairs = [
    [first.fill, second.fill],
    [first.ink, second.ink],
    ...first.borders.map((border, index) => [border, second.borders[index]]),
  ];
  for (const [before, after] of pairs) {
    if (!before || !after) continue;
    if (before.some((value, index) => Math.abs(value - after[index]!) >= 12))
      return null;
    const [light, dark] = [luminance(before), luminance(after)].sort(
      (a, b) => b - a,
    ) as [number, number];
    contrast = Math.max(contrast, (light + 0.05) / (dark + 0.05));
  }
  return contrast < 1.05 ? contrast : null;
};

export const probes: Probe[] = [
  {
    id: "UI-307",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await inspectComposedControls(scope, "reorder");
      return outcome.measured ? done(outcome.findings) : { status: "not-applicable", reason: "No repeated rows in scope can be moved." };
    },
  },
  {
    id: "UI-051",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen dialogs are plain divs with no dialog element, open attribute or dialog/alertdialog role, so role-based selection finds no dialog in either stage.",
    },
    async run({ page, scope }) {
      const result = await withOpenCheck(page, () => scope.evaluate((root) => {
        const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
        const generic = /^(ok|okay|yes|no|confirm|continue|submit)$/i;
        const dialogs = Array.from(
          root.querySelectorAll(
            'dialog[open], [role="dialog"], [role="alertdialog"]',
          ),
        ).filter((dialog) => isOpen?.(dialog));
        const findings: { message: string; element: string }[] = [];
        for (const dialog of dialogs) {
          for (const button of Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button, [role="button"], input[type=submit], input[type=button]',
            ),
          )) {
            const labelledby = (button.getAttribute("aria-labelledby") ?? "")
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" ");
            const name = (
              button.getAttribute("aria-label") ||
              labelledby.trim() ||
              (button instanceof HTMLInputElement ? button.value : "") ||
              button.textContent ||
              button.title ||
              ""
            ).trim();
            if (generic.test(name))
              findings.push({
                message: `dialog button named "${name}" matches the generic-label pattern`,
                element: "button",
              });
          }
        }
        return { findings, count: dialogs.length };
      }));
      if (result.count === 0)
        return { status: "not-applicable", reason: "No dialog in scope" };
      return done(result.findings);
    },
  },
  {
    id: "UI-053",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen rows are plain divs with no role, onclick or tabindex (their click behavior is not exposed), so neither stage contains a custom control the selector can find.",
    },
    async run({ page, scope }) {
      const controls = scope.locator(
        '[role="button"], [role="link"], [role="tab"], [onclick], [tabindex]:not(a, button, input, select, textarea, summary, [tabindex^="-"])',
      );
      const count = await controls.count();
      const findings: Finding[] = [];
      let tested = 0;
      for (let index = 0; index < Math.min(count, 30); index += 1) {
        const control = controls.nth(index);
        await page.mouse.move(0, 0);
        const rest = await control.evaluate((element) => {
          const target = element as HTMLElement;
          if (
            !target.checkVisibility() ||
            target.matches("a[href], button, input, select, textarea")
          )
            return null;
          // Frameworks sometimes keep the click handler on a wrapper while
          // exposing one real keyboard target inside it. The native target is
          // the control being judged; do not report the delegation shell as a
          // second custom control when it has no direct label of its own.
          if (!target.getAttribute("role") && !target.hasAttribute("tabindex")) {
            const directText = [...target.childNodes].some(
              (node) => node.nodeType === Node.TEXT_NODE && !!node.textContent?.trim(),
            );
            const keyboardTargets = [...target.querySelectorAll<HTMLElement>(
              'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[role][tabindex]:not([tabindex^="-"])',
            )].filter(
              (candidate) =>
                candidate.checkVisibility({ visibilityProperty: true }) &&
                candidate.tabIndex >= 0 &&
                !candidate.closest('[inert],[aria-disabled="true"],[aria-hidden="true"]'),
            );
            const allTargets = target.querySelectorAll(
              'a[href],button,input,select,textarea,[role],[tabindex]',
            );
            if (keyboardTargets.length === 1 && allTargets.length === 1 && !directText)
              return null;
          }
          if (target.getAttribute("aria-disabled") === "true") return null;
          // A bare tabindex also marks focusable scroll regions and landmarks, which are not controls.
          const declaredControl = target.matches(
            '[role="button"], [role="link"], [role="tab"], [onclick]',
          );
          if (!declaredControl) {
            const role = target.getAttribute("role");
            const widgetRoles = [
              "menuitem",
              "menuitemcheckbox",
              "menuitemradio",
              "option",
              "switch",
              "checkbox",
              "radio",
              "treeitem",
              "gridcell",
              "combobox",
              "slider",
            ];
            const style = getComputedStyle(target);
            // Focusable words that only open a tooltip do nothing when clicked.
            const described = (target.getAttribute("aria-describedby") ?? "").split(/\s+/);
            if (!role && style.cursor !== "pointer" && described.some((id) => document.getElementById(id)?.getAttribute("role") === "tooltip"))
              return null;
            if (
              (role && !widgetRoles.includes(role)) ||
              /auto|scroll|overlay/.test(
                `${style.overflowX} ${style.overflowY}`,
              ) ||
              target.matches(
                'main, section, article, dialog, pre, table, form, summary, [contenteditable]:not([contenteditable="false"])',
              )
            )
              return null;
          }
          // A hover effect may sit on the control or on its icon and text, so read both.
          const snapshot = () =>
            [target, ...Array.from(target.querySelectorAll("*")).slice(0, 20)]
              .map((node) => {
                const s = getComputedStyle(node);
                return `${s.backgroundColor}|${s.color}|${s.boxShadow}|${s.textDecorationLine}|${s.borderColor}`;
              })
              .join(";");
          return {
            slider: target.getAttribute("role") === "slider",
            cursor: getComputedStyle(target).cursor,
            snapshot: snapshot(),
          };
        });
        if (!rest) continue;
        tested += 1;
        const label = await control.evaluate(
          (element) =>
            `${element.tagName.toLowerCase()}${element.getAttribute("role") ? `[role=${element.getAttribute("role")}]` : ""} "${(element.textContent ?? "").trim().slice(0, 30)}"`,
        );
        const keyboardSlider = rest.slider && (await control.evaluate(element => element.tabIndex >= 0));
        const dragCursor = keyboardSlider && /^(?:ns-resize|ew-resize|grab|grabbing)$/.test(rest.cursor);
        if (rest.cursor !== "pointer" && !dragCursor)
          findings.push({
            message: `computed cursor "${rest.cursor}" is not "pointer"${keyboardSlider ? " or a slider drag cursor" : ""}`,
            element: label,
          });
        try {
          await control.hover({ timeout: 1500 });
        } catch {
          continue;
        }
        await settle(page);
        const hovered = await control.evaluate((element) =>
          [element, ...Array.from(element.querySelectorAll("*")).slice(0, 20)]
            .map((node) => {
              const s = getComputedStyle(node);
              return `${s.backgroundColor}|${s.color}|${s.boxShadow}|${s.textDecorationLine}|${s.borderColor}`;
            })
            .join(";"),
        );
        if (hovered === rest.snapshot) {
          findings.push({
            message:
              "color, background-color, text-decoration and box-shadow are identical on hover",
            element: label,
          });
        }
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No custom clickable elements in scope",
        };
      return done(findings);
    },
  },
  {
    id: "UI-055",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "Neither specimen has a switch role or switch-styled checkbox (the defect is plain spans, the fixed switch is role=img), so there is nothing clickable to flip.",
    },
    async run({ page, scope }) {
      const switches = scope.locator(
        '[role="switch"], input[type=checkbox][switch]',
      );
      const count = await switches.count();
      if (count === 0)
        return { status: "not-applicable", reason: "No switch in scope" };
      const findings: Finding[] = [];
      let exercised = 0;
      for (let index = 0; index < Math.min(count, 10); index += 1) {
        const control = switches.nth(index);
        const read = () =>
          control.evaluate((element) => {
            const input = element as HTMLInputElement;
            const labelledby = (element.getAttribute("aria-labelledby") ?? "")
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" ")
              .trim();
            const labelText = Array.from(input.labels ?? [])
              .map((label) => label.textContent ?? "")
              .join(" ")
              .trim();
            const name = (
              labelledby ||
              element.getAttribute("aria-label") ||
              labelText ||
              element.textContent ||
              element.getAttribute("title") ||
              ""
            ).trim();
            const state =
              element.getAttribute("aria-checked") ?? String(input.checked);
            return {
              name,
              state,
              visible: (element as HTMLElement).checkVisibility(),
            };
          });
        const before = await read();
        if (!before.visible) continue;
        const press = async () => {
          try {
            await control.click({ timeout: 1500 });
          } catch {
            // A visually hidden input is often covered by its own styled label, so click through it.
            await control.click({ timeout: 1500, force: true });
          }
        };
        try {
          await press();
        } catch {
          continue;
        }
        exercised += 1;
        await settle(page);
        const after = await read();
        if (before.state === after.state)
          findings.push({
            message: `state did not flip on click (stayed ${before.state})`,
            element: before.name,
          });
        if (before.name !== after.name)
          findings.push({
            message: `name changed from "${before.name}" to "${after.name}"`,
            element: before.name,
          });
        if (/^(disable|no|don't|do not|never|hide)\b/i.test(before.name))
          findings.push({
            message: `name "${before.name}" starts with a negation`,
            element: before.name,
          });
        await press().catch(() => undefined);
      }
      if (exercised === 0)
        return {
          status: "not-verified",
          reason: "No visible switch in scope could be clicked",
        };
      return done(findings);
    },
  },
  {
    id: "UI-056",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const parse = (value: string) => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          if (!match) return null;
          const parts = (match[1] ?? "")
            .split(/[,\s/]+/)
            .filter(Boolean)
            .map(Number);
          return {
            r: parts[0] ?? 0,
            g: parts[1] ?? 0,
            b: parts[2] ?? 0,
            a: parts[3] ?? 1,
          };
        };
        const luminance = (c: { r: number; g: number; b: number }) => {
          const channel = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return (
            0.2126 * channel(c.r) +
            0.7152 * channel(c.g) +
            0.0722 * channel(c.b)
          );
        };
        const contrast = (
          a: { r: number; g: number; b: number },
          b: { r: number; g: number; b: number },
        ) => {
          const [hi, lo] = [luminance(a), luminance(b)].sort(
            (x, y) => y - x,
          ) as [number, number];
          return (hi + 0.05) / (lo + 0.05);
        };
        const surface = (element: Element) => {
          let node = element.parentElement;
          while (node) {
            const color = parse(getComputedStyle(node).backgroundColor);
            if (color && color.a === 1) return color;
            node = node.parentElement;
          }
          return { r: 255, g: 255, b: 255, a: 1 };
        };
        const buttons = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button, input[type=submit], input[type=button], [role="button"]',
          ),
        ).filter(
          (button) =>
            button.checkVisibility() &&
            button.getBoundingClientRect().width > 0,
        );
        const groups = new Map<Element, { name: string; ratio: number }[]>();
        for (const button of buttons) {
          const fill = parse(getComputedStyle(button).backgroundColor);
          if (!fill || fill.a !== 1) continue;
          const ratio = contrast(fill, surface(button));
          const backdrop = surface(button);
          if (
            fill.r === backdrop.r &&
            fill.g === backdrop.g &&
            fill.b === backdrop.b
          )
            continue;
          // The catalog's neutral-fill exception: a grayscale fill that stays under the 3:1 non-text contrast line
          // against its surface (white, light gray) is a secondary action, not a competing primary one.
          const spread =
            Math.max(fill.r, fill.g, fill.b) - Math.min(fill.r, fill.g, fill.b);
          if (spread <= 16 && ratio < 3) continue;
          const dialog =
            button.closest('dialog, [role="dialog"], [role="alertdialog"]') ??
            root;
          const entries = groups.get(dialog) ?? [];
          entries.push({
            name:
              (button.textContent ?? "").trim() ||
              button.getAttribute("aria-label") ||
              "button",
            ratio,
          });
          groups.set(dialog, entries);
        }
        const findings: { message: string; element: string }[] = [];
        for (const [group, entries] of groups) {
          if (entries.length > 1) {
            findings.push({
              message: `${entries.length} filled buttons (limit 1): ${entries.map((entry) => `"${entry.name}" ${entry.ratio.toFixed(1)}:1`).join(", ")}`,
              element: group === root ? "view" : "dialog",
            });
          }
        }
        return { findings, buttons: buttons.length };
      });
      if (result.buttons === 0)
        return { status: "not-applicable", reason: "No buttons in scope" };
      return done(result.findings);
    },
  },
  {
    id: "UI-057",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen dialogs are plain divs without dialog semantics, so no open dialog can be selected and the confirm/dismiss order cannot be compared.",
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const dismiss =
          /^(cancel|close|no|no thanks|dismiss|not now|never mind|keep editing|go back)$/i;
        // The catalog opens every dialog. A native dialog that is closed is opened here for the measurement (setting
        // `open` fires no event and runs no page code) and closed again below, so dialogs that wait for a button
        // press are compared too, not only the ones already on screen.
        const closedDialogs = Array.from(
          root.querySelectorAll("dialog:not([open])"),
        );
        for (const dialog of closedDialogs) dialog.setAttribute("open", "");
        const dialogs = Array.from(
          root.querySelectorAll(
            'dialog[open], [role="dialog"], [role="alertdialog"]',
          ),
        ).filter((dialog) => (dialog as HTMLElement).checkVisibility());
        const sides: { title: string; confirmFirst: boolean }[] = [];
        for (const dialog of dialogs) {
          const buttons = Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button, [role="button"], input[type=submit]',
            ),
          ).filter((button) => button.checkVisibility());
          const name = (button: HTMLElement) =>
            (
              button.getAttribute("aria-label") ||
              (button instanceof HTMLInputElement ? button.value : "") ||
              button.textContent ||
              ""
            ).trim();
          const allDismiss = buttons.filter((button) =>
            dismiss.test(name(button)),
          );
          // A worded dismiss button (Cancel) outranks an icon-only close box in the header.
          const wordedDismiss = allDismiss.filter(
            (button) => (button.textContent ?? "").trim().length > 1,
          );
          const dismissButtons =
            wordedDismiss.length > 0 ? wordedDismiss : allDismiss;
          // An icon-only close box in the header is not the confirm/dismiss pair, so confirm needs a worded name.
          const confirmButtons = buttons.filter(
            (button) =>
              !dismiss.test(name(button)) && /\p{L}/u.test(name(button)),
          );
          // Compare the pair that shares a row; stacked buttons have no left-to-right order.
          const rowGap = (a: HTMLElement, b: HTMLElement) => {
            const first = a.getBoundingClientRect();
            const second = b.getBoundingClientRect();
            return Math.abs(
              first.top + first.height / 2 - (second.top + second.height / 2),
            );
          };
          let best: {
            dismissButton: HTMLElement;
            confirmButton: HTMLElement;
          } | null = null;
          for (const dismissCandidate of dismissButtons) {
            for (const confirmCandidate of confirmButtons) {
              const gap = rowGap(dismissCandidate, confirmCandidate);
              const limit =
                Math.min(
                  dismissCandidate.getBoundingClientRect().height,
                  confirmCandidate.getBoundingClientRect().height,
                ) / 2;
              if (gap > limit) continue;
              if (!best || gap < rowGap(best.dismissButton, best.confirmButton))
                best = {
                  dismissButton: dismissCandidate,
                  confirmButton: confirmCandidate,
                };
            }
          }
          if (!best) continue;
          const { dismissButton, confirmButton } = best;
          sides.push({
            title: (
              dialog.getAttribute("aria-label") ||
              dialog.querySelector("h1, h2, h3, h4")?.textContent ||
              "dialog"
            ).trim(),
            confirmFirst:
              confirmButton.getBoundingClientRect().left <
              dismissButton.getBoundingClientRect().left,
          });
        }
        for (const dialog of closedDialogs) dialog.removeAttribute("open");
        return { sides, dialogs: dialogs.length };
      });
      if (result.sides.length < 2)
        return {
          status: "not-applicable",
          reason: `${result.dialogs} dialog(s) with both a confirm and a dismiss button; at least 2 are needed to compare order`,
        };
      const first = result.sides[0]!;
      const findings = result.sides
        .filter((side) => side.confirmFirst !== first.confirmFirst)
        .map((side) => ({
          message: `confirm is ${side.confirmFirst ? "left" : "right"} of dismiss in "${side.title}" but ${first.confirmFirst ? "left" : "right"} in "${first.title}"`,
          element: "dialog",
        }));
      return done(findings);
    },
  },
  {
    id: "UI-058",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const hoverNone = await page.evaluate(
        () => matchMedia("(hover: none)").matches,
      );
      if (hoverNone)
        return {
          status: "not-applicable",
          reason: "Context matches (hover: none)",
        };
      const buttons = scope.locator(
        'button, input[type=button], input[type=submit], [role="button"]',
      );
      // One button of each kind, told apart by its own styling hooks and its parent's, so a page's later buttons
      // aren't missed behind a toolbar of identical ones.
      const kinds = await buttons.evaluateAll((elements) => {
        const seen = new Set<string>();
        return elements.flatMap((element, index) => {
          if (
            !(element as HTMLElement).checkVisibility({ visibilityProperty: true }) ||
            (element as HTMLButtonElement).disabled ||
            element.getAttribute("aria-disabled") === "true" ||
            // Choosing the current option of a single-choice group again does nothing, so it needn't react.
            element.matches(
              '[role="radio"][aria-checked="true"],[role="tab"][aria-selected="true"]',
            )
          )
            return [];
          const kind = JSON.stringify([
            element.tagName,
            element.getAttribute("type"),
            element.getAttribute("role"),
            element.getAttribute("aria-pressed"),
            element.getAttribute("class"),
            element.getAttribute("style"),
            element.getAttribute("data-variant"),
            element.parentElement?.getAttribute("class"),
          ]);
          if (seen.has(kind)) return [];
          seen.add(kind);
          return [index];
        });
      });
      const findings: Finding[] = [];
      let tested = 0;
      const keys = [
        "backgroundColor",
        "color",
        "boxShadow",
        "borderColor",
        "transform",
        "filter",
      ];
      for (const index of kinds.slice(0, 12)) {
        const button = buttons.nth(index);
        const usable = await button.evaluate((element) => {
          element.scrollIntoView({ block: "center", behavior: "instant" });
          return (
            (element as HTMLElement).checkVisibility() &&
            !(element as HTMLButtonElement).disabled &&
            element.getAttribute("aria-disabled") !== "true"
          );
        });
        if (!usable) continue;
        tested += 1;
        const label = await button.evaluate(
          (element) =>
            `button "${(element.textContent ?? element.getAttribute("aria-label") ?? "").trim().slice(0, 30)}"`,
        );
        const snapshot = () => button.evaluate(styleSnapshot);
        await page.mouse.move(0, 0);
        await settle(page);
        const rest = await snapshot();
        const restPaint = await button.evaluate(paintSnapshot);
        try {
          await button.hover({ timeout: 1500 });
        } catch {
          continue;
        }
        await settle(page);
        const hovered = await snapshot();
        const hoverDiff = changed(rest, hovered, keys);
        if (hoverDiff.length === 0)
          findings.push({
            message:
              "no hover change in background-color, color, box-shadow, border-color, transform or filter",
            element: label,
          });
        else if (
          restPaint &&
          hoverDiff.every((key) =>
            ["backgroundColor", "color", "borderColor"].includes(key),
          )
        ) {
          // Let a fade finish, so a slow one is measured where it ends. One still running says nothing yet.
          const settled = await button.evaluate((element) =>
            Promise.race([
              Promise.allSettled(
                element.getAnimations().map((animation) => animation.finished),
              ),
              new Promise((resolve) => setTimeout(resolve, 1500)),
            ]).then(() =>
              element
                .getAnimations()
                .every((animation) => animation.playState !== "running"),
            ),
          );
          const hoverPaint = settled && (await button.evaluate(paintSnapshot));
          const contrast = hoverPaint && faintest(restPaint, hoverPaint);
          if (contrast)
            findings.push({
              message: `hover change is too faint to see: its strongest color change is ${contrast.toFixed(3)}:1 < 1.05:1`,
              element: label,
            });
        }
        await page.mouse.down();
        await settle(page);
        const pressed = await snapshot();
        await page.mouse.move(0, 0);
        await page.mouse.up();
        // The catalog compares both states with the rest state; the pointer is still over the button while it is pressed.
        if (changed(rest, pressed, keys).length === 0)
          findings.push({
            message:
              "pressed state is identical to the rest state in background-color, color, box-shadow, border-color, transform and filter",
            element: label,
          });
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No enabled buttons in scope",
        };
      return done(findings);
    },
  },
  {
    id: "UI-059",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen counts clicks in local script and sends no network request, so the delayed-endpoint request count that this rule measures does not exist there.",
    },
    async run({ page, scope }) {
      const submit = scope
        .locator(
          "form button[type=submit]:visible:enabled, form input[type=submit]:visible:enabled, form button:not([type]):visible:enabled",
        )
        .first();
      if ((await submit.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No form submit button in scope",
        };
      // Hold the element itself: once the page disables the button, the :enabled locator no longer matches it.
      const button = await submit.elementHandle({ timeout: 2000 });
      if (!button)
        return {
          status: "not-verified",
          reason: "The submit button disappeared before it could be used",
        };
      let requests = 0;
      let armed = false;
      const handler = async (route: import("playwright").Route) => {
        const request = route.request();
        const isDocument = request.resourceType() === "document";
        if (
          request.method() === "GET" &&
          !["fetch", "xhr"].includes(request.resourceType())
        )
          return route.continue();
        // Only requests the double click causes count, not polling or analytics that were already in flight.
        if (armed) requests += 1;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        // Answer a form post by aborting it, so the page under test is never navigated away after the probe ends.
        if (isDocument) return route.abort().catch(() => undefined);
        await route
          .fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: "{}",
          })
          .catch(() => undefined);
      };
      await page.route("**/*", handler);
      let timing: { click: number | null; change: number | null } | null = null;
      try {
        await button.evaluate((element) => {
          // Records when the first click lands and when the button first shows a pending state, then is removed again.
          const record = {
            click: null as number | null,
            change: null as number | null,
          };
          const pending = () =>
            (element as HTMLButtonElement).disabled ||
            element.getAttribute("aria-disabled") === "true" ||
            element.getAttribute("aria-busy") === "true";
          const onClick = () => {
            if (record.click === null) record.click = performance.now();
          };
          element.addEventListener("click", onClick, true);
          const observer = new MutationObserver(() => {
            if (record.change === null && pending())
              record.change = performance.now();
          });
          observer.observe(element, {
            attributes: true,
            attributeFilter: ["disabled", "aria-disabled", "aria-busy"],
          });
          (
            window as unknown as { __loupeSubmitTiming?: unknown }
          ).__loupeSubmitTiming = {
            record,
            stop: () => {
              element.removeEventListener("click", onClick, true);
              observer.disconnect();
            },
          };
        });
        armed = true;
        try {
          await button.dblclick({ timeout: 2000 });
        } catch {
          return {
            status: "not-verified",
            reason: "The submit button could not be double-clicked",
          };
        }
        // The limit is 100ms from the first click; the mutation timestamps below say exactly when the state changed.
        await page.waitForTimeout(100);
        const state = await button
          .evaluate((element) => ({
            disabled: (element as HTMLButtonElement).disabled,
            ariaDisabled: element.getAttribute("aria-disabled") === "true",
            busy: element.getAttribute("aria-busy") === "true",
          }))
          .catch(() => null);
        timing = await page
          .evaluate(() => {
            const holder = (
              window as unknown as {
                __loupeSubmitTiming?: {
                  record: { click: number | null; change: number | null };
                  stop: () => void;
                };
              }
            ).__loupeSubmitTiming;
            holder?.stop();
            delete (window as unknown as { __loupeSubmitTiming?: unknown })
              .__loupeSubmitTiming;
            return holder?.record ?? null;
          })
          .catch(() => null);
        await page.waitForTimeout(300);
        if (!state)
          return {
            status: "not-verified",
            reason:
              "The submit button left the page before its state could be read",
          };
        if (requests === 0)
          return {
            status: "not-verified",
            reason:
              "Double-clicking submit sent no request (form validation or script handling blocked it)",
          };
        const findings: Finding[] = [];
        if (requests !== 1)
          findings.push({
            message: `${requests} requests sent from a double click, expected exactly 1`,
            element: "submit",
          });
        if (!state.disabled && !state.ariaDisabled && !state.busy)
          findings.push({
            message:
              "button not disabled, aria-disabled or aria-busy 100ms after the first click (limit 100ms)",
            element: "submit",
          });
        else if (timing && timing.click !== null && timing.change !== null) {
          const elapsed = timing.change - timing.click;
          if (elapsed > 100)
            findings.push({
              message: `button took ${Math.round(elapsed)}ms after the first click to show disabled, aria-disabled or aria-busy (limit 100ms)`,
              element: "submit",
            });
        }
        return done(findings);
      } finally {
        await page
          .evaluate(() =>
            (
              window as unknown as {
                __loupeSubmitTiming?: { stop: () => void };
              }
            ).__loupeSubmitTiming?.stop(),
          )
          .catch(() => undefined);
        await page.unroute("**/*", handler);
      }
    },
  },
  {
    id: "UI-060",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "In the defect specimen the delete control is an icon-only button with no accessible name, so the name-based selector cannot identify it; only the fixed stage would be measurable.",
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const interactive =
          'button, a[href], [role="button"], input[type=button], input[type=submit]';
        const nameOf = (element: HTMLElement) => {
          const labelledby = (element.getAttribute("aria-labelledby") ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
            .trim();
          return (
            labelledby ||
            element.getAttribute("aria-label") ||
            (element instanceof HTMLInputElement ? element.value : "") ||
            element.textContent ||
            element.title ||
            ""
          ).trim();
        };
        const all = Array.from(
          root.querySelectorAll<HTMLElement>(interactive),
        ).filter((element) => element.checkVisibility());
        const deletes = all.filter((element) => {
          if (element.matches('[role="radio"], [role="checkbox"], [role="switch"], [role="option"]')) return false;
          const name = nameOf(element);
          return /delete|remove/i.test(name);
        });
        const findings: { message: string; element: string }[] = [];
        for (const target of deletes) {
          const rect = target.getBoundingClientRect();
          const neighbors = all.filter(
            (other) =>
              other !== target &&
              !deletes.includes(other) &&
              !other.contains(target) &&
              !target.contains(other),
          );
          const gap = (other: HTMLElement) => {
            const box = other.getBoundingClientRect();
            const dx = Math.max(
              box.left - rect.right,
              rect.left - box.right,
              0,
            );
            const dy = Math.max(
              box.top - rect.bottom,
              rect.top - box.bottom,
              0,
            );
            return Math.hypot(dx, dy);
          };
          const nearest = neighbors.sort((a, b) => gap(a) - gap(b))[0];
          const name = nameOf(target);
          if (!name)
            findings.push({
              message: "delete control has an empty accessible name",
              element: "button",
            });
          if (!nearest || gap(nearest) > 80) continue;
          const distance = gap(nearest);
          const mine = getComputedStyle(target);
          const theirs = getComputedStyle(nearest);
          if (distance < 8)
            findings.push({
              message: `gap ${distance.toFixed(1)}px < 8px to neighbor "${nameOf(nearest)}"`,
              element: name,
            });
          if (
            mine.color === theirs.color &&
            mine.backgroundColor === theirs.backgroundColor
          ) {
            findings.push({
              message: `color and background-color match neighbor "${nameOf(nearest)}" (${mine.color} on ${mine.backgroundColor})`,
              element: name,
            });
          }
        }
        return { findings, count: deletes.length };
      });
      if (result.count === 0)
        return {
          status: "not-applicable",
          reason: "No delete or remove control in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-280",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const outcome = await withOpenCheck(page, () => scope.evaluate((root) => {
        const floatingLayer = (window as OpenCheckWindow).__loupeFloatingLayer;
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const sides = ["Top", "Right", "Bottom", "Left"] as const;
        const actions =
          "button, input[type='submit'], input[type='button'], [role='button']";
        const containers =
          "form, fieldset, section, article, dialog, [role='dialog'], [role='alertdialog'], [role='group'], [role='region'], aside, details";
        // Navigation, tables and toolbars lay their controls out by their own rules.
        const skipped =
          "nav, table, [role='toolbar'], [role='menu'], [role='menubar'], [role='tablist'], [role='listbox']";
        const alpha = (color: string) => {
          if (color === "transparent") return 0;
          const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
          if (slash)
            return parseFloat(slash[1]!) / (slash[2] === "%" ? 100 : 1);
          const parts = color.match(/\(([^)]*)\)/)?.[1]?.split(",") ?? [];
          return parts.length > 3 ? parseFloat(parts[3]!) : 1;
        };
        const framed = (element: Element) => {
          const style = getComputedStyle(element);
          const record = style as unknown as Record<string, string>;
          const bordered = sides.filter(
            (side) =>
              parseFloat(record[`border${side}Width`]!) > 0 &&
              !["none", "hidden"].includes(record[`border${side}Style`]!) &&
              alpha(record[`border${side}Color`]!) > 0,
          ).length;
          if (bordered >= 3 || style.boxShadow !== "none") return true;
          // A filled panel that insets its content on every side draws the same edge a border would.
          const parent = element.parentElement;
          return !!parent && alpha(style.backgroundColor) > 0 &&
            style.backgroundColor !== getComputedStyle(parent).backgroundColor &&
            sides.every((side) => parseFloat(record[`padding${side}`]!) >= 8);
        };
        // The words the person can read on the control: text under a hidden element, an SVG, or a box a pixel
        // wide or tall (a visually hidden label) is not rendered, so it does not make an icon-only control a labelled one.
        const label = (element: Element) => {
          if (element instanceof HTMLInputElement) return element.value.trim();
          let text = "";
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const owner = node.parentElement;
            if (!owner) continue;
            // A display:contents wrapper has no box of its own, so what renders is judged at the nearest element that has one.
            let boxed: Element = owner;
            while (boxed !== element && getComputedStyle(boxed).display === "contents" && boxed.parentElement)
              boxed = boxed.parentElement;
            if (getComputedStyle(owner).visibility !== "visible" || !boxed.checkVisibility({ visibilityProperty: true })) continue;
            let readable = true;
            for (let up: Element | null = owner; up && readable; up = up === element ? null : up.parentElement) {
              if (up.closest("svg")) readable = false;
              if (getComputedStyle(up).display === "contents") continue;
              const box = up.getBoundingClientRect();
              if (box.width <= 1 || box.height <= 1) readable = false;
            }
            if (readable) text += node.textContent ?? "";
          }
          return text.trim();
        };
        const containerOf = (element: Element) => {
          for (
            let node: Element | null = element.parentElement;
            node;
            node = node.parentElement
          ) {
            if (node.matches(containers) || framed(node)) return node;
            if (node === root) return null;
          }
          return null;
        };
        const layoutRegionOf = (element: Element, container: Element) => {
          for (
            let node: Element | null = element.parentElement;
            node && node !== container;
            node = node.parentElement
          ) {
            const parent = node.parentElement;
            if (!parent) continue;
            const parentStyle = getComputedStyle(parent);
            if (!parentStyle.display.includes("grid") &&
                !(parentStyle.display.includes("flex") && parentStyle.flexDirection.startsWith("row"))) continue;
            const box = node.getBoundingClientRect();
            const beside = [...parent.children].some((peer) => {
              if (peer === node || !peer.querySelector(actions)) return false;
              const other = peer.getBoundingClientRect();
              return other.width > 0 && other.height > 0 &&
                (other.right <= box.left || other.left >= box.right) &&
                other.top < box.bottom && other.bottom > box.top;
            });
            if (beside) return node;
          }
          return container;
        };
        const isLocalDisclosure = (element: Element, container: Element) => {
          if (!element.hasAttribute("aria-expanded")) return false;
          const target = document.getElementById(element.getAttribute("aria-controls") ?? "");
          if (!target || !container.contains(target)) return false;
          return element.nextElementSibling === target || element.parentElement?.nextElementSibling === target ||
            !!element.closest("h1,h2,h3,h4,h5,h6,[role=heading]");
        };
        type Action = { element: Element; rect: DOMRect };
        const groups = new Map<Element, Action[]>();
        // An icon-only control isn't measured by itself, but it can be the visible end of a row of actions.
        const icons = new Map<Element, DOMRect[]>();
        const visible: Action[] = [];
        for (const element of root.querySelectorAll(actions)) {
          if (
            !element.checkVisibility({ visibilityProperty: true }) ||
            element.closest(skipped)
          )
            continue;
          const iconOnly = label(element) === "";
          if (iconOnly && !element.querySelector("svg,img")) continue;
          // An icon-only control, a fixed or absolute box and a disabled-looking placeholder are not part of the row of actions.
          const position = getComputedStyle(element).position;
          if (position === "fixed" || position === "absolute") continue;
          const rect = element.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1) continue;
          const container = containerOf(element);
          if (!container) continue;
          if (isLocalDisclosure(element, container)) continue;
          // A control inside a floating wrapper is out of flow too, even when its own position is static.
          let floating = false;
          for (let node = element.parentElement; node && node !== container; node = node.parentElement) {
            const wrapper = getComputedStyle(node).position;
            if (wrapper === "fixed" || wrapper === "absolute") floating = true;
          }
          if (floating) continue;
          if (iconOnly) {
            const region = layoutRegionOf(element, container);
            icons.set(region, [...(icons.get(region) ?? []), rect]);
            continue;
          }
          if (rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth)
            visible.push({ element, rect });
          const region = layoutRegionOf(element, container);
          groups.set(region, [...(groups.get(region) ?? []), { element, rect }]);
        }
        const findings: { message: string; element: string }[] = [];
        let measured = 0;
        // A nested control can paint outside its layout box and cover the next
        // action even when their groups (or nominal columns) are distinct.
        // The hit-test stack includes controls behind an opaque sticky bar.
        // Prove that the covered action can scroll completely clear of it.
        const scrollsClear = (front: Action, back: Action) => {
          let bar: Element | null = front.element;
          while (bar && getComputedStyle(bar).position !== "sticky") bar = bar.parentElement;
          if (!bar || bar.contains(back.element)) return false;
          const style = getComputedStyle(bar);
          if (alpha(style.backgroundColor) !== 1 || style.opacity !== "1") return false;
          let port = bar.parentElement;
          while (port && ["visible", "clip"].includes(getComputedStyle(port).overflowY)) port = port.parentElement;
          if (!port || !port.contains(back.element) || !["auto", "scroll"].includes(getComputedStyle(port).overflowY)) return false;
          const frame = port.getBoundingClientRect(), pinned = bar.getBoundingClientRect();
          const top = frame.top + port.clientTop, bottom = top + port.clientHeight;
          const footer = style.bottom !== "auto" && Math.abs(pinned.bottom - bottom) <= 1;
          const header = style.top !== "auto" && Math.abs(pinned.top - top) <= 1;
          if (!footer && !header) return false;
          const initial = port.scrollTop;
          try {
            const delta = footer ? Math.ceil(back.rect.bottom - pinned.top) : Math.floor(back.rect.top - pinned.bottom);
            port.scrollTo({ top: initial + delta, behavior: "instant" });
            const target = back.element.getBoundingClientRect(), edge = bar.getBoundingClientRect();
            if (target.top < top || target.bottom > bottom || (footer ? target.bottom > edge.top : target.top < edge.bottom)) return false;
            return back.element.contains(document.elementFromPoint(target.x + target.width / 2, target.y + target.height / 2));
          } finally {
            port.scrollTo({ top: initial, behavior: "instant" });
          }
        };
        // An open dialog or popover covers what is beneath it until it closes. It has to hide the covered action, so
        // something solid in the layer must be painted between the two.
        const coveredByLayer = (front: Action, back: Action, stack: Element[]) => {
          const layer = floatingLayer?.(front.element, back.element);
          // When the covered action is in a floating layer of its own, two open layers are colliding.
          if (!layer || floatingLayer?.(back.element, front.element)) return false;
          return stack.slice(0, stack.indexOf(back.element)).some((node) => {
            if (!layer.contains(node) || front.element.contains(node) ||
                alpha(getComputedStyle(node).backgroundColor) < 0.9) return false;
            for (let up: Element | null = node; up && !up.contains(back.element); up = up.parentElement)
              if (parseFloat(getComputedStyle(up).opacity) < 0.9) return false;
            return true;
          });
        };
        visible.sort((a, b) => a.rect.top - b.rect.top);
        for (const [index, first] of visible.entries()) {
          for (let j = index + 1; j < visible.length; j++) {
            const second = visible[j]!;
            if (second.rect.top >= first.rect.bottom) break;
            const left = Math.max(0, first.rect.left, second.rect.left);
            const right = Math.min(innerWidth, first.rect.right, second.rect.right);
            const top = Math.max(0, second.rect.top);
            const bottom = Math.min(innerHeight, first.rect.bottom, second.rect.bottom);
            // Joined buttons can share a border. Require both hit targets inside it.
            if (bottom - top <= 2 || first.element.contains(second.element) || second.element.contains(first.element)) continue;
            measured++;
            if (right - left <= 2) continue;
            const stack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
            if (!stack.includes(first.element) || !stack.includes(second.element)) continue;
            const [front, back] = stack.indexOf(first.element) < stack.indexOf(second.element) ? [first, second] : [second, first];
            if (coveredByLayer(front, back, stack) || scrollsClear(front, back)) continue;
            findings.push({
              element: name(first.element),
              message: `Actions "${label(first.element)}" and "${label(second.element)}" overlap by ${(right - left).toFixed(1)} × ${(bottom - top).toFixed(1)}px`,
            });
          }
        }
        for (const [container, members] of groups) {
          if (members.length < 2) continue;
          measured++;
          const rows: { top: number; bottom: number; left: number; right: number }[] = [];
          for (const { rect } of [...members].sort(
            (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
          )) {
            const row = rows.find(
              (candidate) =>
                Math.min(candidate.bottom, rect.bottom) -
                  Math.max(candidate.top, rect.top) >
                0.5 * Math.min(rect.height, candidate.bottom - candidate.top),
            );
            if (row) {
              row.top = Math.min(row.top, rect.top);
              row.bottom = Math.max(row.bottom, rect.bottom);
              row.left = Math.min(row.left, rect.left);
              row.right = Math.max(row.right, rect.right);
            } else
              rows.push({
                top: rect.top,
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
              });
          }
          if (rows.length < 2) continue;
          const lefts = rows.map((row) => row.left);
          const rights = rows.map((row) => row.right);
          const ends = rows.map((row) => {
            const beside = (icons.get(container) ?? []).filter((icon) =>
              Math.min(row.bottom, icon.bottom) - Math.max(row.top, icon.top) > 0.5 * Math.min(icon.height, row.bottom - row.top));
            return {
              left: Math.min(row.left, ...beside.map((icon) => icon.left)),
              right: Math.max(row.right, ...beside.map((icon) => icon.right)),
            };
          });
          const spread = (edges: number[]) => Math.max(...edges) - Math.min(...edges);
          if (spread(ends.map((end) => end.left)) <= 2 || spread(ends.map((end) => end.right)) <= 2) continue;
          const leftSpread = Math.max(...lefts) - Math.min(...lefts);
          const rightSpread = Math.max(...rights) - Math.min(...rights);
          if (leftSpread > 2 && rightSpread > 2) {
            findings.push({
              message: `${members.length} actions in ${rows.length} rows start ${leftSpread.toFixed(0)}px apart and end ${rightSpread.toFixed(0)}px apart; limit: one shared left or right edge within 2px`,
              element: name(container),
            });
          }
        }
        return { measured, findings };
      }));
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason: "No container holds two or more labelled actions.",
        };
      return done(outcome.findings);
    },
  },
];
