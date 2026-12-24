import { inspectComposedControls } from "../composed-controls";
import { observeControls } from "../observations";
import type { Finding, Probe, ProbeResult } from "../types";

const done = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

/** Lets event handlers and framework renders flush: two animation frames. */
const settleFrames = (page: import("playwright").Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

export const probes: Probe[] = [
  {
    id: "UI-306",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await inspectComposedControls(scope, "unit");
      return outcome.measured ? done(outcome.findings) : { status: "not-applicable", reason: "No number sits beside a menu of units." };
    },
  },
  {
    id: "UI-041",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const skippedTypes = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
        ]);
        const visible = (element: Element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width > 1 &&
            rect.height > 1 &&
            getComputedStyle(element).visibility !== "hidden" &&
            (element as HTMLElement).checkVisibility()
          );
        };
        const describe = (element: Element) => {
          const field = element as HTMLInputElement;
          const hint =
            field.getAttribute("aria-label") ||
            field.placeholder ||
            field.name ||
            field.id;
          return `${element.tagName.toLowerCase()}${field.type ? `[type=${field.type}]` : ""}${hint ? ` "${hint}"` : ""}`;
        };
        // A named checkbox or radio in a table is labelled on screen by the words of its row.
        const namedByRow = (element: HTMLInputElement) => {
          if (element.type !== "checkbox" && element.type !== "radio") return false;
          const name = element.getAttribute("aria-label") ?? Array.from(element.labels ?? [], (label) => label.textContent ?? "").join("");
          const cell = element.closest("td, th, [role=cell], [role=gridcell], [role=rowheader], [role=columnheader]");
          const row = cell?.closest("tr, [role=row]");
          if (!name.trim() || !cell || !row) return false;
          return Array.from(row.querySelectorAll("td, th, [role=cell], [role=gridcell], [role=rowheader], [role=columnheader]")).some(
            (other) => other !== cell && visible(other) && (other as HTMLElement).innerText.trim().length > 0 && !other.querySelector("input, select, textarea"),
          );
        };
        // One named field alone with what shows its purpose keeps that purpose once it is filled: a search
        // box beside its icon or button, or a composer beside a button that shows the word Send (WCAG technique G167).
        const namedBesideControl = (element: HTMLElement) => {
          const name = element.getAttribute("aria-label")?.trim();
          if (!name || element instanceof HTMLSelectElement) return false;
          const search = element.matches("[type=search], [role=searchbox]");
          if (!search && !(element instanceof HTMLTextAreaElement)) return false;
          const fields = "input:not([type=hidden], [type=file]), textarea, select";
          let group: Element = element;
          while (group.parentElement && root.contains(group.parentElement) &&
            Array.from(group.parentElement.querySelectorAll(fields)).filter(visible).length <= 1 && !group.matches("form")) group = group.parentElement;
          if (search && Array.from(element.parentElement?.querySelectorAll("svg") ?? []).some(visible)) return true;
          const action = search ? /\bsearch\b/i : /\b(send|reply|post)\b/i;
          return Array.from(group.querySelectorAll<HTMLElement>("button")).some((button) =>
            visible(button) && action.test(button.innerText));
        };
        // One field beside a button that says what it's for, such as Search, is labelled by that button (WCAG technique
        // G167). It still needs a name for assistive technology, and a word that fits any form names nothing.
        const namedByButton = (field: HTMLInputElement) => {
          if (!field.matches("input:is([type=text], [type=search], [type=email], [type=url], [type=tel], [type=number], :not([type]))") || !field.form)
            return false;
          const named = [...(field.labels ?? [])].some((label) => label.textContent?.trim()) || field.getAttribute("aria-label")?.trim() ||
            (field.getAttribute("aria-labelledby") ?? "").split(/\s+/).some((id) => id && document.getElementById(id)?.textContent?.trim());
          const fields = [...field.form.elements].filter((item) => item.matches("input, textarea, select") &&
            !skippedTypes.has((item as HTMLInputElement).type) && visible(item));
          if (!named || fields.length !== 1) return false;
          const own = field.getBoundingClientRect();
          return [...field.form.elements].some((item) => {
            const button = item as HTMLButtonElement | HTMLInputElement;
            if (button.type !== "submit" || !visible(button) || !button.checkVisibility({ opacityProperty: true })) return false;
            // The words themselves have to be painted.
            const ink = getComputedStyle(button);
            if (parseFloat(ink.fontSize) < 1 || /^(transparent|rgba\(.*, 0\))$/.test(ink.color)) return false;
            const words = (button instanceof HTMLInputElement ? button.value : button.innerText).trim();
            if (!words || /^(submit|continue|next|go|ok|okay|save|send|done|apply|confirm|add)$/i.test(words)) return false;
            const box = button.getBoundingClientRect();
            const gap = Math.max(box.left - own.right, own.left - box.right);
            return gap >= -1 && gap <= own.height && Math.min(box.bottom, own.bottom) - Math.max(box.top, own.top) > own.height / 2;
          });
        };
        const findings: { message: string; element: string }[] = [];
        let checked = 0;
        for (const element of root.querySelectorAll<HTMLInputElement>(
          "input, textarea, select",
        )) {
          if (
            element instanceof HTMLInputElement &&
            skippedTypes.has(element.type)
          )
            continue;
          if (!visible(element) && getComputedStyle(element).opacity !== "0")
            continue;
          checked += 1;
          const labels = Array.from(element.labels ?? []);
          const good = labels.some(
            (label) =>
              (label.textContent ?? "").trim().length > 0 && visible(label),
          );
          if (!good && !namedByRow(element) && !namedByButton(element) && !namedBesideControl(element)) {
            findings.push({
              message: `${labels.length} associated label(s), none with visible non-empty text; placeholder or aria-label alone does not count`,
              element: describe(element),
            });
          }
        }
        return { findings, checked };
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No visible form fields in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-042",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimens contain no form to submit, and the fixed stage's rejected field lacks aria-invalid, so a submit-and-inspect run cannot be exercised on a static stage.",
    },
    async run({ page, scope }) {
      const formCount = await scope.locator("form").count();
      if (formCount === 0)
        return { status: "not-applicable", reason: "No form in scope" };
      const findings: Finding[] = [];
      let exercised = 0;
      for (let index = 0; index < Math.min(formCount, 5); index += 1) {
        const form = scope.locator("form").nth(index);
        await form.evaluate((element) => {
          const target = element as HTMLFormElement;
          const guard = (event: Event) => event.preventDefault();
          target.addEventListener("submit", guard, true);
          (target as unknown as { __loupeGuard?: EventListener }).__loupeGuard =
            guard;
          target.requestSubmit();
        });
        await page.waitForTimeout(250);
        const outcome = await form.evaluate((element) => {
          const target = element as HTMLFormElement;
          const guard = (target as unknown as { __loupeGuard?: EventListener })
            .__loupeGuard;
          if (guard) target.removeEventListener("submit", guard, true);
          const visibleText = (node: Element | null) =>
            !!node &&
            (node as HTMLElement).checkVisibility() &&
            (node.textContent ?? "").trim().length > 0;
          const allFields = Array.from(
            target.querySelectorAll<HTMLInputElement>(
              "input, textarea, select",
            ),
          ).filter(
            (field) =>
              !(field instanceof HTMLInputElement && field.type === "hidden") &&
              field.checkVisibility(),
          );
          const gapBetween = (a: Element, b: Element) => {
            const first = a.getBoundingClientRect();
            const second = b.getBoundingClientRect();
            return Math.hypot(
              Math.max(first.left - second.right, second.left - first.right, 0),
              Math.max(first.top - second.bottom, second.top - first.bottom, 0),
            );
          };
          const rejected = allFields.filter(
            (field) =>
              field.matches(":invalid") ||
              field.getAttribute("aria-invalid") === "true",
          );
          const problems: { message: string; element: string }[] = [];
          for (const field of rejected) {
            const name =
              field.getAttribute("aria-label") ||
              field.name ||
              field.id ||
              field.tagName.toLowerCase();
            if (field.getAttribute("aria-invalid") !== "true") {
              problems.push({
                message: `rejected field lacks aria-invalid="true" (found ${field.getAttribute("aria-invalid")})`,
                element: name,
              });
              continue;
            }
            const ids = (field.getAttribute("aria-describedby") ?? "")
              .split(/\s+/)
              .filter(Boolean);
            const targets = ids
              .map((id) => document.getElementById(id))
              .filter(visibleText);
            // "Next to the field": the message must sit closer to this field than to any other field in the form.
            const adjacent = targets.some(
              (node) =>
                !!node &&
                target.contains(node) &&
                allFields.every(
                  (other) =>
                    other === field ||
                    (other instanceof HTMLInputElement &&
                      field.type === "radio" &&
                      other.type === "radio" &&
                      other.name === field.name) ||
                    gapBetween(node, field) <= gapBetween(node, other),
                ),
            );
            if (!adjacent) {
              problems.push({
                message:
                  "aria-describedby does not resolve to a visible, non-empty error element next to this field inside the form",
                element: name,
              });
            }
          }
          const banner = Array.from(
            target.querySelectorAll('[role="alert"]'),
          ).some(visibleText);
          return { rejected: rejected.length, banner, problems };
        });
        if (outcome.rejected === 0 && !outcome.banner) continue;
        exercised += 1;
        if (outcome.rejected === 0 && outcome.banner) {
          findings.push({
            message:
              "only a form-level message appeared; no field was marked invalid",
            element: `form[${index}]`,
          });
        }
        findings.push(...outcome.problems);
      }
      if (exercised === 0)
        return {
          status: "not-verified",
          reason:
            "Submitting the form rejected nothing, so error association could not be checked",
        };
      return done(findings);
    },
  },
  {
    id: "UI-043",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "Neither specimen stage uses required or aria-required, so there is no required-field set to compare against labels; both would be not-applicable.",
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const skipped = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
          "radio",
        ]);
        const groups: Element[] = root.matches("form")
          ? [root]
          : Array.from(root.querySelectorAll("form"));
        if (groups.length === 0) groups.push(root);
        const findings: { message: string; element: string }[] = [];
        let analysed = 0;
        for (const group of groups) {
          const fields = Array.from(
            group.querySelectorAll<HTMLInputElement>("input, textarea, select"),
          ).filter(
            (field) =>
              !(field instanceof HTMLInputElement && skipped.has(field.type)) &&
              (field as HTMLElement).checkVisibility(),
          );
          const isRequired = (field: Element) =>
            field.hasAttribute("required") ||
            field.getAttribute("aria-required") === "true";
          const required = fields.filter(isRequired);
          if (required.length === 0 || fields.length === 0) continue;
          analysed += 1;
          // A marker can be drawn by CSS (label::after { content: "*" }), so read the generated content too.
          const generated = (element: Element) =>
            ["::before", "::after"]
              .map((pseudo) => {
                const content = getComputedStyle(element, pseudo).content;
                return content && content !== "none" && content !== "normal"
                  ? content.replace(/^["']|["']$/g, "")
                  : "";
              })
              .join(" ");
          const labelText = (field: HTMLInputElement) =>
            (
              Array.from(field.labels ?? [])
                .map(
                  (label) =>
                    `${label.textContent ?? ""} ${generated(label)} ${Array.from(
                      label.querySelectorAll("*"),
                    )
                      .map(generated)
                      .join(" ")}`,
                )
                .join(" ") ||
              field.getAttribute("aria-label") ||
              ""
            ).trim();
          const mostlyRequired = required.length * 2 > fields.length;
          // A lone checkbox (remember me, subscribe) is optional by nature, so it never needs an "optional" tag.
          const minority = mostlyRequired
            ? fields.filter(
                (field) =>
                  !isRequired(field) &&
                  !(
                    field instanceof HTMLInputElement &&
                    field.type === "checkbox"
                  ),
              )
            : required;
          const marker = mostlyRequired ? /optional/i : /\*|required/i;
          for (const field of minority) {
            if (!marker.test(labelText(field))) {
              findings.push({
                message: `${mostlyRequired ? "optional" : "required"} field label "${labelText(field)}" carries no ${mostlyRequired ? "'optional'" : "asterisk or 'required'"} marker (${required.length} of ${fields.length} fields required)`,
                element: field.name || field.id || field.tagName.toLowerCase(),
              });
            }
          }
          const usesAsterisk = minority.some((field) =>
            /\*/.test(labelText(field)),
          );
          if (
            !mostlyRequired &&
            usesAsterisk &&
            !/\*[^\n]{0,40}required|required[^\n]{0,40}\*|fields? (marked|with)|indicates required/i.test(
              root.textContent ?? "",
            )
          ) {
            findings.push({
              message: "asterisk used but no legend or note explains it",
              element: group.tagName.toLowerCase(),
            });
          }
        }
        return { findings, analysed };
      });
      if (result.analysed === 0)
        return {
          status: "not-applicable",
          reason: "No fields marked required in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-045",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const phoneWords = /phone|\btel\b|telephone|area.?code|line.?number/i;
        const candidates = Array.from(
          root.querySelectorAll<HTMLInputElement>("input"),
        ).filter((input) => {
          if (
            ["hidden", "checkbox", "radio", "submit", "button"].includes(
              input.type,
            )
          )
            return false;
          if (!input.checkVisibility()) return false;
          const hints = [
            input.getAttribute("aria-label"),
            input.name,
            input.id,
            input.placeholder,
            ...Array.from(input.labels ?? []).map((label) => label.textContent),
          ].join(" ");
          // An extension or country-code box is a separate, legitimately short field next to the number.
          if (/\bext(ension)?\b|country.?code|dial.?code/i.test(hints))
            return false;
          return (
            input.type === "tel" ||
            (input.autocomplete ?? "").startsWith("tel") ||
            phoneWords.test(hints)
          );
        });
        const findings: { message: string; element: string }[] = [];
        const textLike = (input: HTMLInputElement) =>
          ["", "text", "tel", "number"].includes(
            input.getAttribute("type") ?? "",
          ) && input.checkVisibility();
        const hasOwnLabel = (input: HTMLInputElement) =>
          Array.from(input.labels ?? []).some(
            (label) =>
              (label.textContent ?? "").trim().length > 0 &&
              label.checkVisibility(),
          );
        const flaggedParents = new Set<Element>();
        for (const input of candidates) {
          const parent = input.parentElement ?? root;
          const maxLength = input.maxLength;
          if (maxLength >= 0 && maxLength < 15) {
            findings.push({
              message: `maxlength ${maxLength} < 15 on a phone input`,
              element: input.name || input.id || "input",
            });
          }
          // Segments: sibling text boxes that carry no visible label of their own, or are capped to a few characters.
          const segments = Array.from(
            parent.querySelectorAll<HTMLInputElement>(":scope > input"),
          ).filter(
            (sibling) =>
              textLike(sibling) &&
              (!hasOwnLabel(sibling) ||
                (sibling.maxLength > 0 && sibling.maxLength <= 6)),
          );
          if (
            segments.length >= 2 &&
            segments.includes(input) &&
            !flaggedParents.has(parent)
          ) {
            flaggedParents.add(parent);
            findings.push({
              message: `phone entry split across ${segments.length} adjacent inputs (limit is 1)`,
              element: parent.tagName.toLowerCase(),
            });
          }
        }
        return { findings, count: candidates.length };
      });
      if (result.count === 0)
        return { status: "not-applicable", reason: "No phone inputs in scope" };
      return done(result.findings);
    },
  },
  {
    id: "UI-046",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed specimen replaces the select with a radio group, so it contains no select element; the rule has nothing to measure there and the probe correctly reports not-applicable instead of pass.",
    },
    async run({ scope, peers = [] }) {
      const { selects } = await scope.evaluate(observeControls);
      if (!selects.length) return { status: "not-applicable", reason: "No single-select elements in scope" };
      const findings: Finding[] = [];
      for (const select of selects) {
        const { key, count, width, name, textWidth, longest, em } = select;
        if (count < 2 || count > 4) continue;
        // A tight box alone cannot excuse a yes/no menu. Require a long label and measured crowding,
        // or a larger list observed on the very same field. Never guess from numeric option values.
        if (longest >= 6 * em && textWidth + count * em > width) continue;
        if (key && selects.filter((item) => item.key === key).length === 1 && peers.some(({ selects }) => {
          const same = selects.filter((item) => item.key === key);
          return same.length === 1 && same[0]!.count > 4;
        })) continue;
        findings.push({
          message: `${count} choices in a ${width}px select. Show short choices together and check the arrow inset if a select stays.`,
          element: name ? `select “${name}”` : "select",
        });
      }
      return done(findings);
    },
  },
  {
    id: "UI-047",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The fixed specimen's rule list is static markup that never updates when a character is typed, so the type-and-compare half of the check cannot pass on it.",
    },
    async run({ page, scope }) {
      const passwords = scope.locator("input[type=password]");
      const count = await passwords.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No password field in scope",
        };
      const findings: Finding[] = [];
      let checked = 0;
      for (let index = 0; index < Math.min(count, 4); index += 1) {
        const field = passwords.nth(index);
        if (!(await field.isVisible())) continue;
        const snapshotScript = (element: Element) => {
          const input = element as HTMLInputElement;
          const labelText = Array.from(input.labels ?? [])
            .map((label) => label.textContent ?? "")
            .join(" ");
          // A confirm box repeats the first password and needs no rules of its own.
          const confirmLike =
            /confirm|repeat|re-?enter|retype|verify|again/i.test(
              `${labelText} ${input.getAttribute("aria-label") ?? ""} ${input.name}`,
            );
          const formText = Array.from(
            input.form?.querySelectorAll<HTMLElement>(
              "button, input[type=submit], h1, h2, legend",
            ) ?? [],
          )
            .map((node) => (node as HTMLInputElement).value || node.textContent)
            .join(" ");
          const signUp =
            !confirmLike &&
            (input.autocomplete === "new-password" ||
              (input.autocomplete !== "current-password" &&
                (/\b(new|create|choose|set)\b/i.test(labelText) ||
                  /sign.?up|register|create (your |an? )?account|join\b/i.test(
                    formText,
                  ))));
          const ids = (input.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .filter(Boolean);
          let hints = ids
            .map((id) => document.getElementById(id))
            .filter((node): node is HTMLElement => !!node);
          // With no aria-describedby, look for rules beside the field, then beside its wrapper.
          let anchor: Element | null = input;
          for (
            let depth = 0;
            hints.length === 0 && depth < 3 && anchor;
            depth += 1
          ) {
            let next = anchor.nextElementSibling;
            while (next) {
              if (
                !next.matches("button, label, input, select, textarea") &&
                !next.querySelector("input, select, textarea, button") &&
                (next as HTMLElement).checkVisibility() &&
                (next.textContent ?? "").trim().length > 0
              )
                hints.push(next as HTMLElement);
              next = next.nextElementSibling;
            }
            anchor = anchor.parentElement;
            if (anchor?.matches("form, body")) break;
          }
          hints = hints.filter(
            (node) =>
              node.checkVisibility() &&
              (node.textContent ?? "").trim().length > 0,
          );
          const state = hints
            .map(
              (node) =>
                [node, ...Array.from(node.querySelectorAll("*"))]
                  .map(
                    (child) =>
                      `${child.className}|${getComputedStyle(child).color}|${child.getAttribute("aria-invalid")}|${child.getAttribute("data-state")}`,
                  )
                  .join(";") +
                "#" +
                (node.textContent ?? "").replace(/\s+/g, " ").trim(),
            )
            .join("||");
          return {
            signUp,
            text: hints
              .map((node) => (node.textContent ?? "").trim())
              .join(" "),
            state,
          };
        };
        const before = await field.evaluate(snapshotScript);
        if (!before.signUp) continue;
        checked += 1;
        if (before.text.length === 0) {
          findings.push({
            message:
              "no visible password rules at 0 keystrokes (aria-describedby target or adjacent hint empty or hidden)",
            element: `input[type=password]#${index}`,
          });
          continue;
        }
        if (
          !/\d+|\b(four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)\b/i.test(
            before.text,
          )
        ) {
          findings.push({
            message: `rule text "${before.text.slice(0, 80)}" states no minimum length number`,
            element: `input[type=password]#${index}`,
          });
        }
        await field.focus();
        await page.keyboard.press("End");
        // One lowercase letter satisfies few rules, so a live checklist may legitimately stay put after it.
        // Type a short mixed entry as well: a page that only reveals rules after a failed submit changes for neither.
        await page.keyboard.type("a");
        const afterOne = await field.evaluate(snapshotScript);
        let changedAfter = afterOne.state !== before.state;
        const extra = "A1!Aa1!Aa1!Aa";
        if (!changedAfter) {
          await page.keyboard.type(extra);
          const afterMore = await field.evaluate(snapshotScript);
          changedAfter = afterMore.state !== before.state;
          for (let i = 0; i < extra.length; i += 1)
            await page.keyboard.press("Backspace");
        }
        await page.keyboard.press("Backspace");
        if (!changedAfter) {
          findings.push({
            message:
              "rule content and state unchanged after the first typed character and after a 14-character mixed entry",
            element: `input[type=password]#${index}`,
          });
        }
      }
      if (checked === 0)
        return {
          status: "not-applicable",
          reason: "No sign-up (new password) field in scope",
        };
      return done(findings);
    },
  },
  {
    id: "UI-049",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const controls = scope.locator("input[type=checkbox], input[type=radio]");
      const count = await controls.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox or radio in scope",
        };
      const findings: Finding[] = [];
      let tested = 0;
      let clicks = 0;
      for (let index = 0; index < Math.min(count, 12); index += 1) {
        const control = controls.nth(index);
        const info = await control.evaluate((element) => {
          const input = element as HTMLInputElement;
          const label = input.labels?.[0] ?? null;
          input.scrollIntoView({
            block: "center",
            inline: "center",
            behavior: "instant",
          });
          const rect = label?.getBoundingClientRect();
          const own = input.getBoundingClientRect();
          const hit = (x: number, y: number) => {
            const top = document.elementFromPoint(x, y);
            return (
              !!top &&
              !!label &&
              (label.contains(top) || top === input) &&
              !top.closest("a[href], button, select, textarea")
            );
          };
          // Aim the "text" click at the label's own text, not at a link or button nested inside it.
          let textPoint: { x: number; y: number } | null = null;
          if (label) {
            const walker = document.createTreeWalker(
              label,
              NodeFilter.SHOW_TEXT,
            );
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (!(node.textContent ?? "").trim()) continue;
              if (node.parentElement?.closest("a[href], button")) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              const box = range.getBoundingClientRect();
              if (box.width > 0 && box.height > 0) {
                textPoint = {
                  x: box.x + box.width / 2,
                  y: box.y + box.height / 2,
                };
                break;
              }
            }
          }
          // The clickable target is the label plus the control itself, which also toggles.
          const union =
            rect && own.width > 0 && own.height > 0
              ? {
                  x: Math.min(rect.x, own.x),
                  y: Math.min(rect.y, own.y),
                  width:
                    Math.max(rect.right, own.right) - Math.min(rect.x, own.x),
                  height:
                    Math.max(rect.bottom, own.bottom) - Math.min(rect.y, own.y),
                }
              : rect
                ? {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                  }
                : null;
          const edge = rect
            ? { x: rect.x + 2, y: rect.y + rect.height / 2 }
            : null;
          const center = rect
            ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
            : null;
          const points = [
            { where: "label text", point: textPoint ?? center },
            { where: "2px inside the label edge", point: edge },
          ].flatMap(({ where, point }) =>
            point && hit(point.x, point.y) ? [{ where, ...point }] : [],
          );
          return {
            hasLabel: !!label,
            visible:
              !input.disabled &&
              ((own.width > 0 && own.height > 0) ||
                (!!rect && rect.width > 0 && rect.height > 0)),
            rect: union,
            points,
            type: input.type,
            checked: input.checked,
            name: input.name || input.id || input.type,
          };
        });
        if (!info.visible) continue;
        tested += 1;
        if (!info.hasLabel || !info.rect) {
          findings.push({
            message:
              "no associated label, so clicking the text cannot toggle the control",
            element: info.name,
          });
          continue;
        }
        if (info.rect.width < 24 || info.rect.height < 24) {
          findings.push({
            message: `label box ${Math.round(info.rect.width)}x${Math.round(info.rect.height)} < 24x24 CSS px`,
            element: info.name,
          });
        }
        const readChecked = () =>
          control.evaluate((element) => (element as HTMLInputElement).checked);
        for (const point of info.points) {
          const before = await readChecked();
          clicks += 1;
          await page.mouse.click(point.x, point.y);
          const after = await readChecked();
          const expected = info.type === "radio" ? true : !before;
          if (after !== expected) {
            findings.push({
              message: `clicking ${point.where} left checked=${after}, expected ${expected}`,
              element: info.name,
            });
          }
        }
        if (info.type === "checkbox" && (await readChecked()) !== info.checked)
          await control.evaluate(
            (element, original) =>
              ((element as HTMLInputElement).checked = original),
            info.checked,
          );
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No visible checkbox or radio in scope",
        };
      if (clicks === 0 && findings.length === 0)
        return {
          status: "not-verified",
          reason:
            "Every label click point was covered by another element or a link, so no click could be made",
        };
      return done(findings);
    },
  },
  {
    id: "UI-050",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, stepped }) {
      const inputs = scope.locator("input");
      const emailIndices = await inputs.evaluateAll((elements) =>
        elements.flatMap((element, position) => {
          const input = element as HTMLInputElement;
          const hints = [
            input.name,
            input.id,
            input.placeholder,
            input.getAttribute("aria-label"),
            ...Array.from(input.labels ?? []).map((label) => label.textContent),
          ].join(" ");
          const typesText = ["email", "text", "search", ""].includes(
            input.getAttribute("type") ?? "",
          );
          const isEmail =
            typesText &&
            !input.readOnly &&
            !input.disabled &&
            (input.type === "email" ||
              input.autocomplete === "email" ||
              /e-?mail/i.test(hints));
          return isEmail && input.checkVisibility() ? [position] : [];
        }),
      );
      const count = emailIndices.length;
      const fields = {
        nth: (index: number) => inputs.nth(emailIndices[index] ?? 0),
      };
      if (count === 0)
        return { status: "not-applicable", reason: "No email field in scope" };
      const findings: Finding[] = [];
      for (let index = 0; index < Math.min(count, 3); index += 1) {
        const field = fields.nth(index);
        const readError = () =>
          field.evaluate((element) => {
            const input = element as HTMLInputElement;
            const errorWords =
              /invalid|\bvalid\b|must|error|required|incorrect|not a|isn't|doesn't|can't|cannot|missing/i;
            const errorNames = /err|invalid|danger/i;
            const ids = (input.getAttribute("aria-describedby") ?? "")
              .split(/\s+/)
              .filter(Boolean);
            const near = new Set<Element>(
              ids
                .map((id) => document.getElementById(id))
                .filter((node): node is HTMLElement => !!node),
            );
            for (const sibling of Array.from(
              input.parentElement?.children ?? [],
            )) {
              if (sibling !== input && !sibling.matches("label, input, button"))
                near.add(sibling);
            }
            for (const alert of Array.from(
              (
                input.closest("form") ??
                input.parentElement ??
                document.body
              ).querySelectorAll('[role="alert"]'),
            ))
              near.add(alert);
            const shown = Array.from(near).filter(
              (node) =>
                (node as HTMLElement).checkVisibility() &&
                (node.textContent ?? "").trim().length > 0 &&
                // A hint tied in with aria-describedby is not an error; only error-like text, markup or role counts.
                (errorWords.test(node.textContent ?? "") ||
                  node.matches('[role="alert"]') ||
                  errorNames.test(`${node.className} ${node.id}`)),
            );
            return {
              invalid: input.getAttribute("aria-invalid") === "true",
              text: shown
                .map((node) => (node.textContent ?? "").trim())
                .join(" | "),
            };
          });
        const name = `email#${index}`;
        // On a page reached with --step, a field the steps already left marked wrong (a submitted form) may keep
        // its error while it is corrected: "before first blur" can no longer be observed there.
        const before = stepped ? await readError() : null;
        const alreadyFlagged =
          Boolean(before?.text) || Boolean(before?.invalid);
        await field.focus();
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Delete");
        await page.keyboard.type("a@");
        await settleFrames(page);
        const typing = await readError();
        if (!alreadyFlagged && (typing.text || typing.invalid)) {
          findings.push({
            message: `error shown while still typing (value "a@", no blur): text "${typing.text.slice(0, 60)}", aria-invalid=${typing.invalid}`,
            element: name,
          });
        }
        await field.blur();
        await settleFrames(page);
        const blurred = await readError();
        if (!blurred.text && !blurred.invalid) {
          findings.push({
            message: "no error visible after blurring an invalid value",
            element: name,
          });
        }
        await field.focus();
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.type("jordan@example.com");
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            ),
        );
        const valid = await readError();
        if (valid.text || valid.invalid) {
          findings.push({
            message: `error still visible after the value became valid: "${valid.text.slice(0, 60)}"`,
            element: name,
          });
        }
        await field.blur();
      }
      return done(findings);
    },
  },
  {
    id: "UI-281",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const multiline =
          "textarea, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], [role='textbox']";
        const anyField = `${multiline}, input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file']):not([type='range']):not([type='color']), select`;
        const submitName = /^(send|post|reply|comment|submit|add|ask|save)\b/i;
        const shown = (element: Element) =>
          element.checkVisibility({ visibilityProperty: true }) &&
          element.getBoundingClientRect().width > 0;
        const isSubmit = (button: Element) => {
          if (!shown(button)) return false;
          const type = button.getAttribute("type")?.toLowerCase();
          const text = (
            button instanceof HTMLInputElement
              ? button.value
              : button.getAttribute("aria-label")?.trim() ||
                (button.getAttribute("aria-labelledby") ?? "")
                  .split(/\s+/)
                  .map((id) => document.getElementById(id)?.textContent ?? "")
                  .join(" ")
                  .trim() ||
                (button.textContent ?? "") ||
                button.getAttribute("title") ||
                ""
          ).trim();
          return (
            button.matches("input[type='submit']") ||
            type === "submit" ||
            (button instanceof HTMLButtonElement && !type && button.form !== null) ||
            submitName.test(text)
          );
        };
        // A control outside the form that names it with the form attribute belongs to it too.
        const buttonsIn = (container: Element) => [
          // A button that names a different form with the form attribute belongs to that form, not this one.
          ...[...container.querySelectorAll("button, input[type='submit'], input[type='button'], [role='button']")].filter(
            (control) =>
              !(container instanceof HTMLFormElement) ||
              !("form" in control) ||
              control.form === null ||
              control.form === container,
          ),
          ...(container instanceof HTMLFormElement
            ? [...container.elements].filter(
                (control) =>
                  !container.contains(control) &&
                  (control instanceof HTMLButtonElement ||
                    (control instanceof HTMLInputElement && ["submit", "button"].includes(control.type))),
              )
            : []),
        ];
        const fieldsIn = (container: Element) =>
          [
            // A field that names a different form with the form attribute belongs to that form, not this one.
            ...[...container.querySelectorAll(anyField)].filter(
              (control) =>
                !(container instanceof HTMLFormElement) ||
                !("form" in control) ||
                control.form === null ||
                control.form === container,
            ),
            // A field outside the form that names it with the form attribute belongs to it too.
            ...(container instanceof HTMLFormElement
              ? [...container.elements].filter(
                  (control) => !container.contains(control) && control.matches(anyField),
                )
              : []),
          ].filter(
            (field) =>
              shown(field) &&
              !field.parentElement?.closest(multiline) &&
              // A plain input nested in a rich editor belongs to that editor.
              !(field.matches("input") && field.closest(multiline)),
          );
        const findings: { message: string; element: string }[] = [];
        const seen = new Set<Element>();
        let measured = 0;
        for (const field of root.querySelectorAll(multiline)) {
          if (!shown(field) || field.parentElement?.closest(multiline)) continue;
          // A field outside its form that names it with the form attribute belongs to that form, not to the page around it.
          let container: Element | null =
            (field instanceof HTMLTextAreaElement ? field.form : null) ?? field.closest("form");
          for (
            let node: Element | null = field.parentElement;
            !container && node;
            node = node.parentElement
          ) {
            if (
              buttonsIn(node).some(isSubmit)
            )
              container = node;
            if (node === root) break;
          }
          if (!container || seen.has(container)) continue;
          seen.add(container);
          const fields = fieldsIn(container);
          const buttons = buttonsIn(container).filter(isSubmit);
          if (fields.length !== 1 || fields[0] !== field || buttons.length !== 1)
            continue;
          measured++;
          const a = field.getBoundingClientRect();
          const b = buttons[0]!.getBoundingClientRect();
          const dx = Math.max(0, b.left - a.right, a.left - b.right);
          const dy = Math.max(0, b.top - a.bottom, a.top - b.bottom);
          const distance = Math.hypot(dx, dy);
          if (distance > 16) {
            findings.push({
              message: `the submit button is ${distance.toFixed(0)}px from the field it submits; limit 16px`,
              element: name(buttons[0]!),
            });
          }
        }
        return { measured, findings };
      });
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason:
            "No container holds one multi-line field and one submit button.",
        };
      return done(outcome.findings);
    },
  },
];
