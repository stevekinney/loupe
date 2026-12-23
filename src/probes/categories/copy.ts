import { inspectContextualHelp, inspectCopy } from "../observations";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Selects what announces a result to the person: ARIA status, alert and live regions. */
const messageSelector =
  "[role=status],[role=alert],[aria-live]:not([aria-live=off]):not([aria-live=''])";

export const probes: Probe[] = [
  {
    id: "UI-304",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const readout = /(?:^|[\n.;,\uFFFC]\s*)([\p{L}][\p{L}\p{N} ’'()/-]{0,40}):[ \t\n]*(?:[—–−]|-{1,3})(?=\s*(?:$|[\n.;,\uFFFC]))/u;
        const controls = ["button", "checkbox", "combobox", "link", "listbox", "menu", "menubar", "option", "radio", "searchbox",
          "slider", "spinbutton", "switch", "tab", "textbox", "tree"];
        const skip = ["table,dl,button,a,label,input,select,textarea,summary,pre,code,[contenteditable]:not([contenteditable=false])",
          ...["table", "grid", "treegrid", ...controls].map((role) => `[role=${role}]`), "[role^=menuitem]"].join(",");
        const blocks = [root, ...root.querySelectorAll("*")].filter((element): element is HTMLElement =>
          element instanceof HTMLElement && !element.closest(skip) &&
          element.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
        // innerText keeps the words of a transparent element, so join only the text a person can see.
        const seen = (node: Node): string => {
          if (node instanceof Text) {
            const collapse = node.parentElement ? getComputedStyle(node.parentElement).whiteSpaceCollapse : "collapse";
            return node.data.replace(/^collapse$|^$/.test(collapse) ? /\s+/g : /[^\S\n]+/g, " ");
          }
          if (!(node instanceof HTMLElement)) return "";
          if (node.localName === "br") return "\n";
          // Mark a skipped part instead of dropping it, so a label never joins a dash on the far side of a field.
          if (node.matches(skip)) return "\uFFFC";
          const display = getComputedStyle(node).display;
          if (display !== "contents" && !node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return "";
          const text = [...node.childNodes].map(seen).join("");
          return /^(inline|contents)/.test(display) ? text : `\n${text}\n`;
        };
        const labelled = blocks
          .map((element) => ({ element, text: seen(element).trim() })).filter(({ text }) => /[\p{L}\p{N})]:/u.test(text));
        const broken = labelled.filter(({ text }) => readout.test(text));
        // Report the smallest element that holds both the label and its dash.
        const findings = broken.filter(({ element }) => !broken.some((other) => other.element !== element && element.contains(other.element)))
          .map(({ element, text }) => ({
            element: element.localName,
            message: `“${text.replace(/[\s\uFFFC]+/g, " ").trim().slice(0, 80)}” shows a dash in place of a value`,
          }));
        return { measured: labelled.length, findings };
      });
      return outcome.measured ? verdict(outcome.findings) : { status: "not-applicable", reason: "No labelled readout in scope." };
    },
  },
  {
    id: "UI-154",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const contentName = (element: Element) => {
          const parts: string[] = [];
          const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              parts.push(node.textContent ?? "");
              return;
            }
            if (!(node instanceof Element)) return;
            if (
              node.getAttribute("aria-hidden") === "true" ||
              node.hasAttribute("hidden") ||
              getComputedStyle(node).display === "none"
            )
              return;
            if (node instanceof HTMLImageElement) {
              parts.push(node.alt);
              return;
            }
            for (const child of node.childNodes) walk(child);
          };
          for (const child of element.childNodes) walk(child);
          return parts.join(" ").replace(/\s+/g, " ").trim();
        };
        const accessibleName = (element: HTMLElement) => {
          const labelledBy = element.getAttribute("aria-labelledby");
          if (labelledBy) {
            const text = labelledBy
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent ?? "")
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
            if (text) return text;
          }
          const label = element.getAttribute("aria-label")?.trim();
          if (label) return label;
          if (element instanceof HTMLInputElement) {
            // A submit or reset input without a value still shows the browser's default label.
            const value = element.value.trim();
            if (value) return value;
            if (element.type === "submit") return "Submit";
            if (element.type === "reset") return "Reset";
            return "";
          }
          return (
            contentName(element) || element.getAttribute("title")?.trim() || ""
          );
        };
        const buttons = [
          ...root.querySelectorAll<HTMLElement>(
            "button,input[type=submit],input[type=button],input[type=reset],[role=button]",
          ),
        ].filter((button) => {
          // A pressed-or-not filter chip names a value ("Done"), not what a click does.
          if (button.hasAttribute("aria-pressed") && button.parentElement?.querySelectorAll(":scope > [aria-pressed]").length !== 1) return false;
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const generic =
          /^(submit|ok|okay|yes|no|continue|next|confirm|done|go|proceed)$/i;
        // Verbs that complete a payment on their own. "Order history" or "Proceed to checkout" do not take money.
        const completesPayment =
          /\b(pay|purchase|buy|place (?:your |the )?order|(?:complete|confirm) (?:your |the )?(?:order|payment|purchase))\b/i;
        // These only complete a payment when the surrounding form shows a price or card fields.
        const maybePayment = /\b(subscribe|donate|upgrade)\b/i;
        const amount =
          /[$€£¥₹]\s?\d|\d[\d.,]*\s?[$€£¥₹]|\b[A-Z]{3}\s?\d|\d\s?(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|INR)\b/;
        const inPaymentContext = (button: HTMLElement) => {
          const container =
            button.closest("form,dialog,[role=dialog],[role=alertdialog]") ??
            button.parentElement?.parentElement ??
            button;
          return (
            !!container.querySelector("input[autocomplete^=cc-]") ||
            amount.test(container.textContent ?? "")
          );
        };
        const findings: { message: string; element: string }[] = [];
        const named = buttons
          .map((button) => ({ button, label: accessibleName(button) }))
          .filter((entry) => entry.label);
        for (const { button, label } of named) {
          if (generic.test(label)) {
            findings.push({
              message: `button name "${label}" is a generic label that does not say what happens`,
              element: name(button),
            });
          } else if (
            (completesPayment.test(label) ||
              (maybePayment.test(label) && inPaymentContext(button))) &&
            !amount.test(label)
          ) {
            findings.push({
              message: `payment button "${label}" has no amount (expected a currency amount such as $48.00)`,
              element: name(button),
            });
          }
        }
        return { count: named.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No named buttons in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-155",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The rule performs an action with a unique object name and reads the toast it produces. The specimen stage is a static div with no live region or role and no action to trigger, so the probe cannot find it by semantics, and the unique-name half of the check has nothing to run against.",
    },
    async run({ page, scope }) {
      const outcome = await scope.evaluate((root, selector) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const regions = [
          ...root.querySelectorAll<HTMLElement>(selector),
        ].filter((region) => {
          const rect = region.getBoundingClientRect();
          return (
            rect.width > 0 && rect.height > 0 && !!region.textContent?.trim()
          );
        });
        // The catalog's own pattern for a message that says nothing.
        const generic =
          /^\W*(success|successful|done|saved|ok|operation completed successfully)\W*$/i;
        const findings: { message: string; element: string }[] = [];
        for (const region of regions) {
          const text = (region.textContent ?? "").replace(/\s+/g, " ").trim();
          if (generic.test(text)) {
            findings.push({
              message: `success message "${text}" matches the generic pattern and names no object`,
              element: name(region),
            });
          }
        }
        return { count: regions.length, findings };
      }, messageSelector);
      if (outcome.findings.length > 0) return verdict(outcome.findings);
      // Perform the action: name a new object with a unique, recognisable name in each form that has a text
      // field, submit it, and read the live region text that appears. Search forms are not actions that create
      // or change anything, so they are left alone.
      const forms = scope.locator("form:not([role=search])").filter({
        has: page.locator("input[type=text], input:not([type]), textarea"),
      });
      const formCount = Math.min(await forms.count(), 3);
      const driven: Finding[] = [];
      let observed = 0;
      const startUrl = page.url();
      // A form with no script handler navigates away: return to the page under test, and stop, so no later form is
      // driven on a different page.
      const leftPage = async () => {
        if (page.url() === startUrl) return false;
        await page
          .goBack({ waitUntil: "domcontentloaded", timeout: 3000 })
          .catch(() => {});
        return true;
      };
      for (let index = 0; index < formCount; index += 1) {
        if (await leftPage()) break;
        const form = forms.nth(index);
        const submit = form
          .locator(
            "button[type=submit], input[type=submit], button:not([type])",
          )
          .first();
        if ((await submit.count()) === 0 || !(await submit.isVisible()))
          continue;
        const unique = `Quarterly report ${Math.random().toString(16).slice(2, 6)}`;
        try {
          for (const field of await form
            .locator("input[type=text], input:not([type]), textarea")
            .all())
            if ((await field.isVisible()) && (await field.isEditable()))
              await field.fill(unique, { timeout: 1000 });
          const before = await scope.evaluate(
            (root, selector) =>
              [...root.querySelectorAll(selector)]
                .map((region) => (region.textContent ?? "").trim())
                .join("\n"),
            messageSelector,
          );
          await submit.click({ timeout: 1500 });
          let after = before;
          for (
            let attempt = 0;
            attempt < 10 && after === before;
            attempt += 1
          ) {
            await page.waitForTimeout(150);
            after = await scope.evaluate(
              (root, selector) =>
                [...root.querySelectorAll(selector)]
                  .map((region) => (region.textContent ?? "").trim())
                  .join("\n"),
              messageSelector,
            );
          }
          if (after === before) continue;
          observed += 1;
          const text = after.replace(/\s+/g, " ").trim();
          const generic =
            /^\W*(success|successful|done|saved|ok|operation completed successfully)\W*$/i;
          if (generic.test(text))
            driven.push({
              message: `after creating "${unique}" the message was "${text}", which matches the generic pattern`,
            });
          else if (!text.includes(unique))
            driven.push({
              message: `after creating "${unique}" the message "${text}" does not contain the object's name`,
            });
        } catch {
          // A form that cannot be filled or submitted here leaves nothing to read.
        }
      }
      await leftPage();
      if (driven.length > 0) return verdict(driven);
      if (observed > 0) return { status: "pass" };
      return {
        status: "not-verified",
        reason:
          outcome.count === 0
            ? "No status or alert region with text is present; perform an action with a recognisable object name and read its toast."
            : "No status message is generic, but whether each one contains the object's unique name can only be checked by performing the action with a known name.",
      };
    },
  },
  {
    id: "UI-158",
    tier: "behavior",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        // Leaf text blocks: elements whose own text is the whole message.
        const blocks = [...root.querySelectorAll<HTMLElement>("*")].filter(
          (element) => {
            if (element.closest("script,style,template,code,pre")) return false;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;
            return [...element.childNodes].some(
              (node) =>
                node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
            );
          },
        );
        // The catalog's pattern for a message that hides which items failed.
        const vague = /\bsome (items|files|records|rows)\b/i;
        // A message about part of a batch: a failure verb, a plural noun, and a quantifier that is not a number.
        const failure =
          /\b(could not|couldn't|can't|cannot|failed|weren't|wasn't|were not|was not|not (?:imported|uploaded|saved|processed|sent))\b/i;
        const noun =
          /\b(items|files|records|rows|entries|contacts|lines|attachments|photos|messages|users|documents)\b/i;
        const partial =
          /\b(some|several|a few|certain|not all|others|the rest|the remaining|one or more)\b/i;
        const findings: { message: string; element: string }[] = [];
        let messages = 0;
        for (const block of blocks) {
          const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
          const failed = failure.test(text.replaceAll("’", "'"));
          const isVague = vague.test(text);
          const isPartial =
            failed && noun.test(text) && partial.test(text);
          const isCounted =
            failed && noun.test(text) && /\d/.test(text);
          if (!isVague && !isPartial && !isCounted) continue;
          messages++;
          if (isVague) {
            findings.push({
              message: `"${text}" matches the pattern "some items/files/records/rows" instead of naming the failures`,
              element: name(block),
            });
          } else if (isPartial && !/\d/.test(text)) {
            findings.push({
              message: `partial-failure message "${text}" contains no failure count`,
              element: name(block),
            });
          }
        }
        return { messages, findings };
      });
      if (outcome.messages === 0)
        return {
          status: "not-verified",
          reason:
            "No partial-failure message is present; trigger a partial failure with a known number of named items and read the message.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-159",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const leak =
          /\{\{|\}\}|\$\{|<%|\[object Object\]|\bundefined\b|\bnull\b|\bNaN\b/g;
        // Code samples legitimately show null and undefined; they are not template output.
        const literal =
          "code,pre,kbd,samp,var,textarea,script,style,noscript,template";
        const findings: { message: string; element: string }[] = [];
        const matches = new Set<string>();
        let characters = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest(literal)) continue;
          if (!parent.checkVisibility({ visibilityProperty: true })) continue;
          const text = node.textContent ?? "";
          characters += text.trim().length;
          for (const match of text.match(leak) ?? []) matches.add(match);
        }
        if (matches.size > 0) {
          findings.push({
            message: `rendered text contains leaked placeholder(s): ${[...matches].map((match) => JSON.stringify(match)).join(", ")}`,
            element: name(root),
          });
        }
        const attributes = ["title", "alt", "placeholder", "aria-label"];
        const withAttributes = [
          root,
          ...root.querySelectorAll(attributes.map((a) => `[${a}]`).join(",")),
        ].filter((element) => attributes.some((a) => element.hasAttribute(a)));
        for (const element of withAttributes) {
          if (element.closest("code,pre,kbd,samp,script,style,template"))
            continue;
          for (const attribute of attributes) {
            const hits = new Set(
              (element.getAttribute(attribute) ?? "").match(leak) ?? [],
            );
            if (hits.size > 0) {
              findings.push({
                message: `${attribute} attribute contains leaked placeholder(s): ${[...hits].map((match) => JSON.stringify(match)).join(", ")}`,
                element: name(element),
              });
            }
          }
        }
        return {
          empty: characters === 0 && withAttributes.length === 0,
          findings,
        };
      });
      if (outcome.empty)
        return {
          status: "not-applicable",
          reason: "No rendered text or text attributes in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-287",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const fields = 'input:not([type]),input:is([type=text],[type=number]),textarea';
        const empty = Array.from(root.querySelectorAll<HTMLInputElement>(fields)).filter(
          (field) => !field.value && field.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        );
        const groups = new Map<Element, Map<string, Set<Element>>>();
        for (const field of empty) {
          // Climb past layout wrappers to the sibling that owns just this field.
          let block: Element = field;
          const region = field.closest("section, article, form, fieldset, aside, dialog, [role=region], [role=group], [role=tabpanel], [role=dialog], [role=form]");
          while (block.parentElement && block.parentElement !== root &&
            block.parentElement !== region && block.parentElement.querySelectorAll(fields).length === 1) {
            block = block.parentElement;
          }
          const group = block.parentElement;
          if (block === field || !group) continue;
          const caption = Array.from(block.querySelectorAll<HTMLElement>("span,small,p,div,output")).find((el) => {
            if (el.childElementCount || el.closest('button,a,label,[role=button],[role=alert],[role=radio]')) return false;
            if (!/^(?:unchanged|leave unchanged|not set|unset|no value|as is)[.!]?$/i.test(el.textContent.trim())) return false;
            return el.offsetWidth > 1 && el.offsetHeight > 1 &&
              el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
          });
          if (!caption) continue;
          const text = caption.innerText.trim().toLowerCase();
          const captions = groups.get(group) ?? new Map<string, Set<Element>>();
          const peers = captions.get(text) ?? new Set<Element>();
          peers.add(block);
          captions.set(text, peers);
          groups.set(group, captions);
        }
        const findings: Finding[] = [];
        for (const [group, captions] of groups) {
          for (const [text, peers] of captions) {
            if (peers.size >= 3) findings.push({
              element: group.localName + (group.id ? "#" + group.id : ""),
              message: peers.size + ' sibling fields repeat “' + text + '”. Explain the empty state once and keep zero distinct.',
            });
          }
        }
        return { count: empty.length, findings };
      });
      if (!result.count) return { status: "not-applicable", reason: "No visible empty text or number fields in scope." };
      return verdict(result.findings);
    },
  },
  {
    id: "UI-288",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const visible = (el: HTMLElement) => el.offsetWidth > 1 && el.offsetHeight > 1 &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!:…]+$/, "");
        const buttons = Array.from(root.querySelectorAll<HTMLElement>(
          'button:not([role]),[role=button]',
        )).filter((el) => visible(el) && !el.hasAttribute("aria-pressed"));
        const findings: Finding[] = [];
        for (const button of buttons) {
          const action = normalize(button.innerText);
          if (!action) continue;
          for (const hint of [button.previousElementSibling, button.nextElementSibling]) {
            if (!(hint instanceof HTMLElement) || !visible(hint) ||
                hint.matches("a,button,input,label,select,textarea,[role=button],[role=alert]") ||
                hint.querySelector("button,input,select,textarea,a,[role=button]")) continue;
            const text = normalize(hint.innerText);
            const subject = text.replace(/\s+(?:unchanged|not set|unset|not selected)$/, "");
            if (text !== subject && subject === action) {
              findings.push({
                element: button.localName + (button.id ? "#" + button.id : ""),
                message: '“' + text + '” repeats “' + action + '”. Show the value or preview and name the action.',
              });
            }
          }
        }
        return { count: buttons.length, findings };
      });
      if (!result.count) return { status: "not-applicable", reason: "No visible action buttons in scope." };
      return verdict(result.findings);
    },
  },
  {
    id: "UI-292",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const findings = await scope.evaluate(inspectCopy);

      return verdict(findings);
    },
  },
  {
    id: "UI-294",
    tier: "dom",
    calibration: { representable: true },
    run: ({ scope }) => inspectContextualHelp(scope),
  },
];
