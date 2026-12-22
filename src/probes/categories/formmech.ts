import type { Finding, Probe, ProbeResult } from "../types";

type Raw = { message: string; element?: string };

function verdict(findings: Raw[], seen: number, noun: string): ProbeResult {
  if (findings.length > 0) {
    return { status: "fail", findings: findings as Finding[] };
  }
  return seen === 0
    ? { status: "not-applicable", reason: `No ${noun} in scope.` }
    : { status: "pass" };
}

type FormTask =
  "invalid-marking" | "description" | "preserve" | "required" | "focus";

/**
 * Fills each form with plausible valid values, makes exactly one field invalid (a malformed email, or a value that
 * breaks a pattern), submits it with a guard that stops navigation, then reports what the form did. All four
 * form behaviors share this experiment so they exercise the page the same way. The focus task submits from the form's
 * own submit button, by focusing and clicking it, and reads where focus is once it has had time to move.
 */
async function formExperiment(
  scope: import("playwright").Locator,
  task: FormTask,
): Promise<{ findings: Raw[]; seen: number }> {
  return scope.evaluate(async (root, which) => {
    const findings: { message: string; element?: string }[] = [];
    let seen = 0;
    const settle = () =>
      new Promise<void>((resolve) => setTimeout(resolve, 120));
    const setValue = (
      control: HTMLInputElement | HTMLTextAreaElement,
      value: string,
    ) => {
      const proto =
        control instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(
        control,
        value,
      );
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const describe = (control: Element) =>
      `${control.tagName.toLowerCase()}${control.id ? `#${control.id}` : ""}${control.getAttribute("name") ? `[name=${control.getAttribute("name")}]` : ""}`;
    const text = (ids: string | null) =>
      (ids ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .filter(Boolean)
        .join(" ");
    const controlsOf = (form: HTMLFormElement) =>
      [...form.elements].filter(
        (
          element,
        ): element is
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
          element instanceof HTMLInputElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement,
      );
    const visible = (element: Element) =>
      (element as HTMLElement).checkVisibility?.({
        checkVisibilityCSS: true,
      }) ?? true;
    const fill = (form: HTMLFormElement) => {
      for (const control of controlsOf(form)) {
        if (control instanceof HTMLSelectElement) {
          const option = [...control.options].reverse().find((o) => o.value);
          if (option) {
            control.value = option.value;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          }
        } else if (control instanceof HTMLTextAreaElement) {
          setValue(control, "Sample text");
        } else if (control.type === "checkbox" || control.type === "radio") {
          if (!control.checked) control.click();
        } else if (
          ["hidden", "submit", "button", "reset", "image", "file"].includes(
            control.type,
          )
        ) {
          continue;
        } else {
          const byType: Record<string, string> = {
            email: "person@example.com",
            tel: "5551234567",
            url: "https://example.com",
            number: "5",
            date: "2030-01-01",
            password: "Passw0rd!long",
          };
          setValue(control, byType[control.type] ?? "Sample");
        }
      }
    };
    // The field to make invalid. A typed email or a pattern is invalid by a malformed value; failing that, a text
    // field that is an email by its name, autocomplete or label (validated by script); failing that, a required
    // field, which is invalid when it is left empty.
    const pickInvalid = (
      form: HTMLFormElement,
    ): { control: HTMLInputElement; blank: boolean } | undefined => {
      const inputs = controlsOf(form).filter(
        (control): control is HTMLInputElement =>
          control instanceof HTMLInputElement &&
          ![
            "checkbox",
            "radio",
            "hidden",
            "submit",
            "button",
            "reset",
            "image",
            "file",
            "password",
          ].includes(control.type),
      );
      const strict = inputs.find(
        (control) =>
          control.type === "email" || control.hasAttribute("pattern"),
      );
      if (strict) return { control: strict, blank: false };
      const emailish = inputs.find((control) =>
        /e-?mail/i.test(
          `${control.name} ${control.id} ${control.autocomplete} ${control.inputMode} ${labelText(control)}`,
        ),
      );
      if (emailish) return { control: emailish, blank: false };
      const required = inputs.find(
        (control) =>
          control.required || control.getAttribute("aria-required") === "true",
      );
      return required ? { control: required, blank: true } : undefined;
    };
    const submit = async (form: HTMLFormElement, fromButton = false) => {
      let reached: { prevented: boolean } | null = null;
      const guard = (event: Event) => {
        reached = { prevented: event.defaultPrevented };
        event.preventDefault();
      };
      window.addEventListener("submit", guard);
      try {
        const button = fromButton
          ? [
              ...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
                "button:not([type]), button[type=submit], input[type=submit]",
              ),
            ].find((candidate) => visible(candidate) && !candidate.disabled)
          : undefined;
        if (button) {
          // Activate the button as a person does, so validation attached to its click handler runs too.
          button.focus();
          button.click();
          await settle();
          // Validation may be asynchronous: while focus is still on the button, give it up to 1.5 s to move.
          for (
            let wait = 0;
            wait < 12 && document.activeElement === button;
            wait++
          )
            await settle();
        } else {
          form.requestSubmit();
          await settle();
        }
      } finally {
        window.removeEventListener("submit", guard);
      }
      return reached as { prevented: boolean } | null;
    };
    const labelText = (control: HTMLElement) => {
      const parts: string[] = [];
      const labels = (control as HTMLInputElement).labels;
      if (labels)
        for (const label of labels) {
          parts.push(label.textContent ?? "");
          // A marker drawn by CSS (label::after { content: " *" }) is label text a person sees.
          for (const pseudo of ["::before", "::after"] as const) {
            const content = getComputedStyle(label, pseudo).content;
            if (content && content !== "none" && content !== "normal")
              parts.push(content.replace(/^["']|["']$/g, ""));
          }
        }
      parts.push(control.getAttribute("aria-label") ?? "");
      parts.push(text(control.getAttribute("aria-labelledby")));
      return parts.join(" ");
    };

    for (const form of root.querySelectorAll("form")) {
      if (!visible(form)) continue;

      if (which === "required") {
        const marked = controlsOf(form).filter((control) => {
          if (
            ["hidden", "submit", "button", "reset"].includes(
              (control as HTMLInputElement).type,
            )
          )
            return false;
          const label = labelText(control);
          return (
            /\brequired\b|\*/i.test(label) &&
            !/optional|not required/i.test(label)
          );
        });
        for (const control of marked) {
          seen++;
          const native = control.required;
          const aria = control.getAttribute("aria-required") === "true";
          if (!native && !aria) {
            findings.push({
              message: `labelled required but required=false and aria-required="${control.getAttribute("aria-required")}"`,
              element: describe(control),
            });
            continue;
          }
          fill(form);
          // Empty the one field under test the way its own type is emptied.
          if (control instanceof HTMLSelectElement) {
            const blank = [...control.options].findIndex(
              (option) => option.value === "",
            );
            control.selectedIndex = blank;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (
            control instanceof HTMLInputElement &&
            (control.type === "checkbox" || control.type === "radio")
          ) {
            const group =
              control.type === "radio" && control.name
                ? [
                    ...form.querySelectorAll<HTMLInputElement>(
                      "input[type=radio]",
                    ),
                  ].filter((radio) => radio.name === control.name)
                : [control];
            for (const member of group) member.checked = false;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (
            control instanceof HTMLInputElement ||
            control instanceof HTMLTextAreaElement
          ) {
            setValue(control, "");
          }
          const reached = await submit(form);
          if (reached && !reached.prevented) {
            findings.push({
              message:
                "an empty submit with this field blank reached submission without being blocked",
              element: describe(control),
            });
          } else if (!native) {
            const shown =
              control.getAttribute("aria-invalid") === "true" ||
              text(control.getAttribute("aria-describedby")) !== "";
            if (!shown) {
              findings.push({
                message:
                  "empty submit was blocked but the field shows no error (no aria-invalid, no described message)",
                element: describe(control),
              });
            }
          }
        }
        continue;
      }

      const picked = pickInvalid(form);
      if (!picked) continue;
      const target = picked.control;
      seen++;
      fill(form);
      if (picked.blank) setValue(target, "");
      else
        setValue(
          target,
          which === "preserve" && target.type !== "email" ? "!!" : "jordan@",
        );
      // A pattern the first value happens to satisfy needs a value that breaks it.
      if (!picked.blank && target.validity.valid) setValue(target, "!!");
      const ownText = (element: Element) =>
        [...element.childNodes]
          .filter((child) => child.nodeType === Node.TEXT_NODE)
          .map((child) => (child as Text).data)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      const textBefore = new Set(
        [...form.querySelectorAll<HTMLElement>("*")]
          .filter(visible)
          .map(ownText)
          .filter(Boolean),
      );
      // An error summary often sits above the form, outside it; only live regions whose text is new count.
      const liveRegions = () =>
        [
          ...root.querySelectorAll<HTMLElement>(
            "[role=alert], [aria-live=assertive], [aria-live=polite]",
          ),
        ].filter((element) => visible(element) && !form.contains(element));
      const liveTextOf = (element: HTMLElement) =>
        (element.textContent ?? "").replace(/\s+/g, " ").trim();
      const liveBefore = new Set(liveRegions().map(liveTextOf));
      const before = controlsOf(form).map((control) => ({
        control,
        name: control.name,
        id: control.id,
        value: control.value,
        checked: (control as HTMLInputElement).checked,
      }));
      const reached = await submit(form, which === "focus");
      const name = describe(target);
      if (which === "invalid-marking") {
        const marked = controlsOf(form).filter(
          (control) => control.getAttribute("aria-invalid") === "true",
        );
        // Browser-native validation alone (nothing set aria-invalid, the browser blocked the submit and reports the
        // field as invalid itself) is not a wrong-field defect: nothing is marked wrongly.
        const nativeOnly =
          marked.length === 0 && reached === null && !target.validity.valid;
        if (!marked.includes(target) && !nativeOnly) {
          findings.push({
            message: `invalid field has aria-invalid="${target.getAttribute("aria-invalid")}", expected "true"${reached ? "" : " (native validation blocked the submit and nothing marked the field)"}`,
            element: name,
          });
        }
        // A field this probe could not fill validly (a pattern it cannot satisfy) may genuinely be invalid.
        for (const other of marked.filter(
          (control) => control !== target && control.validity.valid,
        )) {
          findings.push({
            message: 'a valid field is marked aria-invalid="true"',
            element: describe(other),
          });
        }
        if (
          marked.includes(target) &&
          text(target.getAttribute("aria-describedby")) === "" &&
          text(target.getAttribute("aria-errormessage")) === ""
        ) {
          findings.push({
            message:
              "invalid field's aria-describedby points at no non-empty message element",
            element: name,
          });
        }
      } else if (which === "focus") {
        const invalid = controlsOf(form).filter(
          (control) =>
            visible(control) &&
            (control.getAttribute("aria-invalid") === "true" ||
              !control.validity.valid),
        );
        // The submit went through to the server (a novalidate form validated there), or nothing is marked or
        // invalid: either way no failed submit happened on this page, so there is nothing to judge.
        if ((reached && !reached.prevented) || invalid.length === 0) {
          seen--;
          continue;
        }
        const first = invalid[0] as HTMLElement;
        const active = document.activeElement;
        const onPage = active && active !== document.body ? active : null;
        const isControl =
          onPage instanceof HTMLInputElement ||
          onPage instanceof HTMLSelectElement ||
          onPage instanceof HTMLTextAreaElement ||
          onPage instanceof HTMLButtonElement;
        // An error summary takes focus itself (a heading or box with tabindex="-1") or through one of its links. A
        // link or button counts only inside an alert or when it points at an invalid field; Cancel is not a summary.
        const interactive =
          isControl || !!onPage?.matches("a[href], [role=link], [role=button], summary");
        const target = onPage?.getAttribute("href")?.startsWith("#")
          ? document.getElementById((onPage.getAttribute("href") ?? "").slice(1))
          : null;
        const onSummary =
          !!onPage &&
          (!interactive ||
            !!onPage.closest("[role=alert], [role=alertdialog]") ||
            (!!target && invalid.some((control) => control === target)));
        if (onPage !== first && !onSummary) {
          findings.push({
            message: `after the failed submit focus is on ${onPage ? describe(onPage) : "body"}, expected the first invalid field (${describe(first)}) or an error summary`,
            element: onPage ? describe(onPage) : "body",
          });
        }
      } else if (which === "description") {
        const description = [
          text(target.getAttribute("aria-describedby")),
          text(target.getAttribute("aria-errormessage")),
        ]
          .filter(Boolean)
          .join(" ");
        // The visible error is whatever the page announced as an error or whatever text appeared after the submit.
        const announced = [
          ...form.querySelectorAll<HTMLElement>(
            "[role=alert], [aria-live=assertive], [aria-live=polite], [id*=error i], [class*=error i], [class*=invalid i]",
          ),
        ]
          .filter(
            (element) =>
              visible(element) &&
              !element.contains(target) &&
              !element.matches("input, select, textarea"),
          )
          .map((element) =>
            (element.textContent ?? "").replace(/\s+/g, " ").trim(),
          );
        const appeared = [...form.querySelectorAll<HTMLElement>("*")]
          .filter(
            (element) =>
              visible(element) &&
              !element.contains(target) &&
              !element.matches(
                "input, select, textarea, option, script, style",
              ) &&
              ownText(element) !== "" &&
              !textBefore.has(ownText(element)),
          )
          .map(ownText);
        const outside = liveRegions()
          .map(liveTextOf)
          .filter((message) => !liveBefore.has(message));
        const messages = [
          ...new Set([...announced, ...appeared, ...outside]),
        ].filter(Boolean);
        const flatDescription = description.replace(/\s+/g, " ");
        if (description === "") {
          // No page error text at all (native validation showed the browser's own bubble) leaves nothing to describe.
          if (messages.length > 0) {
            findings.push({
              message: `accessible description is empty (length 0, expected the visible error text "${(messages[0] ?? "").slice(0, 50)}")`,
              element: name,
            });
          }
        } else if (
          messages.length > 0 &&
          !messages.some((message) => flatDescription.includes(message))
        ) {
          findings.push({
            message: `description "${description.slice(0, 50)}" contains none of the visible error messages ("${(messages[0] ?? "").slice(0, 50)}")`,
            element: name,
          });
        }
      } else {
        if (!form.isConnected) {
          findings.push({
            message:
              "the form was replaced in the DOM after a failed submit, so every filled value is gone",
            element: "form",
          });
          continue;
        }
        for (const entry of before) {
          // A framework may re-render the field: find the control that replaced it, or report it gone.
          let now = entry.control;
          if (!now.isConnected) {
            const replacement =
              (entry.id ? document.getElementById(entry.id) : null) ??
              (entry.name ? form.elements.namedItem(entry.name) : null);
            if (
              replacement instanceof HTMLInputElement ||
              replacement instanceof HTMLSelectElement ||
              replacement instanceof HTMLTextAreaElement
            )
              now = replacement;
          }
          // Passwords are cleared on a failed submit on purpose, and hidden or button inputs are not filled by a person.
          if (
            now instanceof HTMLInputElement &&
            [
              "password",
              "hidden",
              "submit",
              "button",
              "reset",
              "image",
            ].includes(now.type)
          )
            continue;
          if (!now.isConnected) {
            findings.push({
              message: `field "${entry.name || entry.id}" was removed from the form after a failed submit, so its value "${entry.value}" is gone`,
              element: describe(entry.control),
            });
            continue;
          }
          const sameValue = now.value === entry.value;
          const sameChecked =
            (now as HTMLInputElement).checked === entry.checked;
          if (!sameValue || !sameChecked) {
            findings.push({
              message: `value changed after failed submit: "${entry.value}" became "${now.value}"${sameChecked ? "" : ` (checked ${entry.checked} became ${(now as HTMLInputElement).checked})`}`,
              element: describe(now),
            });
          }
        }
        const marked = controlsOf(form).filter(
          (control) =>
            control.getAttribute("aria-invalid") === "true" &&
            control !== target,
        );
        for (const other of marked) {
          findings.push({
            message: "a field other than the invalid one is marked as an error",
            element: describe(other),
          });
        }
      }
    }
    return { findings, seen };
  }, task);
}

export const probes: Probe[] = [
  {
    id: "UI-179",
    tier: "behavior",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        for (const form of root.querySelectorAll("form")) {
          // Buttons whose default is to submit this form: no type, type="submit", or an input[type=submit].
          const submitCapable = [
            ...form.querySelectorAll<HTMLElement>(
              "button, input[type=submit], input[type=image]",
            ),
          ].filter(
            (element) =>
              (element as HTMLButtonElement).form === form &&
              (element as HTMLButtonElement).type === "submit" &&
              !(element as HTMLButtonElement).disabled,
          );
          const buttons = [...form.querySelectorAll("button")].filter(
            (button) => button.form === form,
          );
          if (buttons.length === 0) continue;
          seen++;
          if (submitCapable.length < 2) continue;
          // A button that declares itself a submitter (type="submit", its own formaction or formmethod, or a
          // name/value pair the server reads) is intentional. Every other submit-capable button is a helper that
          // submits by accident, except the one control left standing as the form's designated submit: the last
          // one when nothing declares itself.
          const intentional = (button: HTMLElement) =>
            button.getAttribute("type")?.toLowerCase() === "submit" ||
            button.hasAttribute("formaction") ||
            button.hasAttribute("formmethod") ||
            button.hasAttribute("formnovalidate") ||
            button.hasAttribute("formtarget") ||
            (button.hasAttribute("name") && button.hasAttribute("value"));
          const designated = submitCapable.some(intentional)
            ? null
            : submitCapable[submitCapable.length - 1];
          for (const button of submitCapable) {
            if (button === designated || intentional(button)) continue;
            findings.push({
              message: `<button> "${(button.textContent ?? "").trim().slice(0, 30)}" has no type, so button.type is "submit" and it submits the form; expected "button" or "reset"`,
              element: "button",
            });
          }
        }
        return { findings, seen };
      });
      return verdict(out.findings, out.seen, "form with buttons");
    },
  },
  {
    id: "UI-180",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        const groups = new Map<string, HTMLInputElement[]>();
        let formCounter = 0;
        const formIds = new Map<HTMLFormElement | null, number>();
        for (const radio of root.querySelectorAll<HTMLInputElement>(
          "input[type=radio][name]",
        )) {
          if (!formIds.has(radio.form)) formIds.set(radio.form, formCounter++);
          const key = `${formIds.get(radio.form)}:${radio.name}`;
          groups.set(key, [...(groups.get(key) ?? []), radio]);
        }
        let seen = 0;
        const textOf = (ids: string | null) =>
          (ids ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
            .join("")
            .trim();
        for (const [key, radios] of groups) {
          if (radios.length < 2) continue;
          seen++;
          const first = radios[0] as HTMLInputElement;
          const fieldset = first.closest("fieldset");
          const legend =
            fieldset?.querySelector(":scope > legend")?.textContent?.trim() ??
            "";
          const group = first.closest("[role=radiogroup]");
          const groupName = group
            ? (group.getAttribute("aria-label")?.trim() ?? "") ||
              textOf(group.getAttribute("aria-labelledby"))
            : "";
          // A fieldset named through aria-label or aria-labelledby has an accessible name just as a legend gives one.
          const fieldsetName = fieldset
            ? legend ||
              (fieldset.getAttribute("aria-label")?.trim() ?? "") ||
              textOf(fieldset.getAttribute("aria-labelledby"))
            : "";
          if (!(fieldset && fieldsetName) && !(group && groupName)) {
            findings.push({
              message: `radio group "${key.split(":").slice(1).join(":")}" (${radios.length} radios) has no fieldset with a non-empty legend and no named role=radiogroup`,
              element: `input[name=${first.name}]`,
            });
          }
        }
        return { findings, seen };
      });
      return verdict(out.findings, out.seen, "radio group");
    },
  },
  {
    id: "UI-181",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen draws its fields as styled divs with no real form, inputs or aria-invalid attributes, so there is nothing to fill, submit or read aria-invalid from.",
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "invalid-marking");
      return verdict(
        out.findings,
        out.seen,
        "form with an email or pattern field to invalidate",
      );
    },
  },
  {
    id: "UI-182",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen shows the error text and a screen-reader transcript as plain divs, with no real input, aria-describedby or accessible description to compute.",
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "description");
      return verdict(
        out.findings,
        out.seen,
        "form with an email or pattern field to invalidate",
      );
    },
  },
  {
    id: "UI-184",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen shows a date as styled text in a div, not an input[type=date], so there is no min attribute or validity state to read and no submission to refuse.",
    },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const isoDate = (date: Date) =>
          `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        const today = isoDate(new Date());
        const yesterday = isoDate(new Date(Date.now() - 86400000));
        // A date that must not be in the past is one the person books, schedules or arrives on; a birth date or a purchase date may be.
        const futureWords =
          /book|reserv|appoint|deliver|check.?in|check.?out|arriv|depart|pick.?up|schedul|travel|visit|expir/i;
        for (const input of root.querySelectorAll<HTMLInputElement>(
          "input[type=date], input[type=datetime-local]",
        )) {
          const labels = [...(input.labels ?? [])]
            .map((label) => label.textContent ?? "")
            .join(" ");
          const hint = `${labels} ${input.name} ${input.id} ${input.getAttribute("aria-label") ?? ""}`;
          // A field labelled just "Date" takes its meaning from its form: the submit button ("Reserve"), the form's
          // own headings and the heading above it ("Book a table").
          const form = input.form;
          const headings = [...root.querySelectorAll("h1, h2, h3")].filter(
            (heading) =>
              !form ||
              form.contains(heading) ||
              heading.compareDocumentPosition(form) &
                Node.DOCUMENT_POSITION_FOLLOWING,
          );
          const context = [
            form?.getAttribute("aria-label") ?? "",
            form?.id ?? "",
            ...[
              ...(form?.querySelectorAll(
                "button, input[type=submit], legend",
              ) ?? []),
            ].map(
              (element) =>
                `${element.textContent} ${(element as HTMLInputElement).value ?? ""}`,
            ),
            headings[headings.length - 1]?.textContent ?? "",
          ].join(" ");
          if (
            (!futureWords.test(hint) && !futureWords.test(context)) ||
            /birth|dob|born/i.test(hint)
          )
            continue;
          seen++;
          const minimum = input.min.slice(0, 10);
          if (!minimum || minimum < today) {
            findings.push({
              message: `min="${input.min}" is ${minimum ? "earlier" : "missing, so earlier"} than today (${today})`,
              element: `input[name=${input.name}]`,
            });
            continue;
          }
          const original = input.value;
          input.value =
            input.type === "date" ? yesterday : `${yesterday}T09:00`;
          const underflow = input.validity.rangeUnderflow;
          if (!underflow) {
            input.value = original;
            findings.push({
              message: "validity.rangeUnderflow is false for a past date",
              element: `input[name=${input.name}]`,
            });
            continue;
          }
          // A min the form ignores still books yesterday: submit the past date and watch for a request (fetch, XHR,
          // a beacon, or a native form submission that nothing stopped).
          const owner = input.form;
          if (owner) {
            let requests = 0;
            const originalFetch = window.fetch;
            const originalSend = XMLHttpRequest.prototype.send;
            const originalBeacon = navigator.sendBeacon;
            window.fetch = ((...args: Parameters<typeof fetch>) => {
              requests += 1;
              return originalFetch.apply(window, args);
            }) as typeof fetch;
            XMLHttpRequest.prototype.send = function (...args) {
              requests += 1;
              return originalSend.apply(this, args);
            };
            navigator.sendBeacon = (...args) => {
              requests += 1;
              return originalBeacon.apply(navigator, args);
            };
            const guard = (event: Event) => {
              if (!event.defaultPrevented) requests += 1;
              event.preventDefault();
            };
            window.addEventListener("submit", guard);
            try {
              owner.requestSubmit();
              await new Promise<void>((resolve) => setTimeout(resolve, 120));
            } finally {
              window.removeEventListener("submit", guard);
              window.fetch = originalFetch;
              XMLHttpRequest.prototype.send = originalSend;
              navigator.sendBeacon = originalBeacon;
            }
            if (requests > 0)
              findings.push({
                message: `submitting the past date ${yesterday} sent ${requests} request(s) instead of refusing it`,
                element: `input[name=${input.name}]`,
              });
          }
          input.value = original;
        }
        return { findings, seen };
      });
      return verdict(
        out.findings,
        out.seen,
        "date field that must not be in the past",
      );
    },
  },
  {
    id: "UI-185",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a static mock of the result: the defect shows empty placeholder divs and the fixed stage shows filled ones, with no real form to fill, fail and re-read.",
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "preserve");
      return verdict(
        out.findings,
        out.seen,
        "form with an email or pattern field to invalidate",
      );
    },
  },
  {
    id: "UI-186",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed control drops the placeholder and shows the hint as visible text, so it has no format-bearing placeholder at all and the probe correctly returns not-applicable there rather than pass.",
    },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const visibleText = (element: Element | null) => {
          if (!element) return false;
          const rect = element.getBoundingClientRect();
          return (
            (element.textContent ?? "").trim() !== "" &&
            rect.width > 0 &&
            rect.height > 0 &&
            getComputedStyle(element).visibility !== "hidden" &&
            getComputedStyle(element).display !== "none"
          );
        };
        const hintsOf = (input: HTMLInputElement | HTMLTextAreaElement) =>
          (input.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => document.getElementById(id))
            .filter(
              (element): element is HTMLElement =>
                element !== null && !input.contains(element),
            );
        for (const input of root.querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement
        >("input, textarea")) {
          const placeholder = input.getAttribute("placeholder") ?? "";
          if (!/[0-9@(]|MM|DD|YYYY/.test(placeholder)) continue;
          seen++;
          const name = `${input.tagName.toLowerCase()}${input.id ? `#${input.id}` : ""}`;
          const hints = hintsOf(input);
          if (!hints.some(visibleText)) {
            findings.push({
              message: `placeholder "${placeholder.slice(0, 40)}" is the only hint: aria-describedby resolves to ${hints.length} visible non-empty element(s), expected at least 1`,
              element: name,
            });
            continue;
          }
          // Type a character and confirm the hint is still there once the placeholder has gone.
          const original = input.value;
          input.value = `${original}x`;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          const stillVisible = hintsOf(input).some(visibleText);
          input.value = original;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          if (!stillVisible) {
            findings.push({
              message:
                "the hint element is no longer visible after typing a character",
              element: name,
            });
          }
        }
        return { findings, seen };
      });
      return verdict(
        out.findings,
        out.seen,
        "input with a format-bearing placeholder",
      );
    },
  },
  {
    id: "UI-187",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen draws two segments as plain spans with no radio, aria-checked or aria-pressed state, so there is nothing to click and nothing that reports selected.",
    },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const settle = () =>
          new Promise<void>((resolve) => setTimeout(resolve, 60));
        const isChecked = (element: Element) =>
          (element as HTMLInputElement).checked === true ||
          element.getAttribute("aria-checked") === "true" ||
          element.getAttribute("aria-pressed") === "true";
        const groups: HTMLElement[][] = [];
        const nativeGroups = new Map<string, HTMLInputElement[]>();
        for (const radio of root.querySelectorAll<HTMLInputElement>(
          "input[type=radio][name]",
        )) {
          if (radio.disabled) continue;
          const key = `${radio.form ? [...document.forms].indexOf(radio.form) : "x"}:${radio.name}`;
          nativeGroups.set(key, [...(nativeGroups.get(key) ?? []), radio]);
        }
        for (const radios of nativeGroups.values())
          if (radios.length >= 2) groups.push(radios);
        // A radiogroup is a single choice by its role. A group of toggle buttons is one only when it calls itself a
        // segmented control (a toolbar of bold and italic buttons is legitimately multiple choice).
        const counted = new Set<HTMLElement>();
        for (const group of root.querySelectorAll<HTMLElement>(
          "[role=radiogroup], [class*=segment i], [data-segmented]",
        )) {
          const options = [
            ...group.querySelectorAll<HTMLElement>(
              "[role=radio], [aria-pressed]",
            ),
          ];
          if (
            options.length >= 2 &&
            !options.every((option) => option instanceof HTMLInputElement) &&
            !options.some((option) => counted.has(option))
          ) {
            for (const option of options) counted.add(option);
            groups.push(options);
          }
        }
        for (const options of groups) {
          const enabled = (option: HTMLElement) => option.checkVisibility({ visibilityProperty: true }) &&
            !option.matches(":disabled") && !option.closest('[inert],[aria-disabled="true"]');
          if (!options.some(enabled)) continue;
          seen++;
          const orders = [
            options.map((_, index) => index),
            options.map((_, index) => options.length - 1 - index),
            options.map((_, index) => (index * 2 + 1) % options.length),
          ];
          const failuresBefore = findings.length;
          for (const order of orders) {
            for (const index of order) {
              const option = options[index] as HTMLElement;
              if (!enabled(option)) continue;
              option.click();
              await settle();
              const checked = options.filter(isChecked);
              if (checked.length !== 1 || checked[0] !== option) {
                findings.push({
                  message: `after clicking option ${index + 1} of ${options.length}, ${checked.length} options report selected, expected exactly 1 (the clicked one)`,
                  element: option.tagName.toLowerCase(),
                });
                break;
              }
            }
            if (findings.length > failuresBefore) break;
          }
        }
        return { findings, seen };
      });
      return verdict(
        out.findings,
        out.seen,
        "single-choice control (radio group or radiogroup)",
      );
    },
  },
  {
    id: "UI-188",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws the labelled field as a styled div, not a form control with a required property, and the check also submits the form, which the static stage cannot do.",
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "required");
      return verdict(out.findings, out.seen, "control labelled as required");
    },
  },
  {
    id: "UI-272",
    // Scripted-interaction tier although it only reads: the runner gives that tier a page of its own. On the page the
    // measurement probes share, an earlier probe that tabs through the form would trip validate-on-blur first.
    tier: "behavior",
    calibration: { representable: true },
    async run({ scope, stepped }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const controls = [
          ...root.querySelectorAll<
            HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
          >(
            "input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image], [type=checkbox], [type=radio]), select, textarea",
          ),
        ].filter(
          (control) => control.checkVisibility() && !control.matches(":disabled"),
        );
        for (const control of controls) {
          seen++;
          if (
            control.value === "" &&
            control.getAttribute("aria-invalid") === "true"
          )
            findings.push({
              message:
                'an empty field nobody has touched has aria-invalid="true" on a fresh load, expected "false" or no attribute',
              element: `${control.tagName.toLowerCase()}${control.id ? `#${control.id}` : ""}${control.getAttribute("name") ? `[name=${control.getAttribute("name")}]` : ""}`,
            });
        }
        return { findings, seen };
      });
      // After --step actions a marked empty field may be one the steps submitted or left, which is correct marking.
      if (stepped && out.findings.length > 0)
        return {
          status: "not-verified",
          reason:
            "An empty field is marked invalid, but the page was put into this state by --step actions, so the field may no longer be untouched. Run this rule on a fresh load.",
        };
      return verdict(out.findings, out.seen, "form control");
    },
  },
  {
    id: "UI-273",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a static mock of the moment after the failed submit, with the focus ring drawn on a span; there is no real form to submit or focus to read.",
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "focus");
      return verdict(
        out.findings,
        out.seen,
        "form that rejects an invalid field on submit",
      );
    },
  },
];
