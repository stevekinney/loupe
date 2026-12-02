import type { Browser, BrowserContext, Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

const asResult = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

/**
 * Runs the page's own timers `milliseconds` forward at once. `guarded` installs the fake clock before every probe (and
 * `withContext` before it loads the localized copy), so a late render or a debounced validation is seen without waiting
 * it out. A no-op without a clock.
 */
const advance = (page: Page, milliseconds: number): Promise<void> =>
  page.clock.runFor(milliseconds).catch(() => undefined);

/**
 * The window a fixed pause stood in for: let real-time work finish, then run the page's timers through the whole
 * `milliseconds`, then let whatever they started (a render) finish. A page that reacts promptly costs a fraction of
 * the pause, and a timer inside the window is still seen.
 */
async function settle(
  page: Page,
  milliseconds: number,
  quietFor = 80,
): Promise<void> {
  await quiet(page, milliseconds, quietFor);
  await advance(page, milliseconds);
  await quiet(page, 150, 50);
}

/**
 * Waits for the page to go quiet: no DOM mutation and no running finite animation for `quietFor` ms, giving up after
 * `milliseconds`. It covers what happens in real time (animations, responses); the page's own timers are advanced by
 * `settle`.
 */
async function quiet(
  page: Page,
  milliseconds: number,
  quietFor = 80,
): Promise<void> {
  await page
    .evaluate(
      ({ cap, quiet }) =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(limit);
            resolve();
          };
          const arm = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              const running = document
                .getAnimations()
                .filter(
                  (animation) =>
                    animation.playState === "running" &&
                    Number.isFinite(
                      animation.effect?.getComputedTiming().endTime ?? 0,
                    ),
                );
              if (running.length === 0) finish();
              else
                Promise.allSettled(running.map((one) => one.finished)).then(
                  arm,
                );
            }, quiet);
          };
          const observer = new MutationObserver(arm);
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
          const limit = setTimeout(finish, cap);
          arm();
        }),
      { cap: milliseconds, quiet: quietFor },
    )
    .catch(() => page.waitForTimeout(Math.min(milliseconds, 150)));
}

/** Opens the page's current URL in a fresh context with the given locale or time zone, and closes it afterwards. */
async function withContext<T>(
  page: Page,
  options: { locale?: string; timezoneId?: string },
  work: (localized: Page) => Promise<T>,
): Promise<T | null> {
  const browser: Browser | null = page.context().browser();
  if (!browser) return null;
  // Carry the session over, so a signed-in page is not replaced by its login screen.
  const storageState = await page
    .context()
    .storageState()
    .catch(() => undefined);
  const context: BrowserContext = await browser.newContext({
    ...options,
    storageState,
    viewport: page.viewportSize() ?? { width: 1280, height: 900 },
  });
  try {
    const localized = await context.newPage();
    // Installed before the load, so a render the page schedules on a timer can be advanced too.
    await localized.clock.install().catch(() => undefined);
    await localized.goto(page.url(), { waitUntil: "load" });
    await settle(localized, 400);
    return await work(localized);
  } finally {
    await context.close();
  }
}

/** The page's own language if the runtime knows it, otherwise English. */
const pageLocale = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const declared = document.documentElement.lang;
    try {
      return declared
        ? Intl.getCanonicalLocales(declared)[0] || "en-US"
        : "en-US";
    } catch {
      return "en-US";
    }
  });

/** UI-131: tab labels 40% longer must neither clip nor overlap at 320px. */
const tabsGrowProbe: Probe = {
  id: "UI-131",
  tier: "dom",
  calibration: {
    representable: false,
    reason:
      "The specimen tabs are plain spans with no role=tab, so there is nothing for a [role=tab] check to select.",
  },
  async run({ page, scope, mode }) {
    if ((await scope.locator('[role="tab"]').count()) === 0) {
      return {
        status: "not-applicable",
        reason: "No [role=tab] elements in scope.",
      };
    }
    const previous = mode === "page" ? page.viewportSize() : null;
    if (mode === "page") {
      await page.setViewportSize({
        width: 320,
        height: previous?.height ?? 800,
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
    }
    try {
      const findings = await scope.evaluate((root) => {
        const tabs = Array.from(
          root.querySelectorAll<HTMLElement>('[role="tab"]'),
        ).filter((tab) => {
          const box = tab.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        const restore: (() => void)[] = [];
        for (const tab of tabs) {
          const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node as Text;
            const original = text.data;
            const trimmed = original.trim();
            if (!trimmed) continue;
            const extra = Math.ceil(trimmed.length * 0.4);
            text.data = original.replace(
              trimmed,
              trimmed + trimmed.repeat(2).slice(0, extra),
            );
            restore.push(() => {
              text.data = original;
            });
          }
        }
        const problems: { message: string; element: string }[] = [];
        const name = (tab: HTMLElement) =>
          (tab.textContent ?? "").trim().slice(0, 20);
        try {
          for (const tab of tabs) {
            if (tab.scrollWidth > tab.clientWidth + 1) {
              problems.push({
                message: `tab scrollWidth ${tab.scrollWidth} > clientWidth ${tab.clientWidth} + 1 with a label 40% longer`,
                element: `[role=tab] "${name(tab)}"`,
              });
            }
          }
          for (let a = 0; a < tabs.length; a += 1) {
            for (let b = a + 1; b < tabs.length; b += 1) {
              const left = tabs[a];
              const right = tabs[b];
              if (!left || !right) continue;
              // Only tabs in the same tab list can crowd each other.
              if (
                left.closest('[role="tablist"]') !==
                right.closest('[role="tablist"]')
              )
                continue;
              const first = left.getBoundingClientRect();
              const second = right.getBoundingClientRect();
              const width =
                Math.min(first.right, second.right) -
                Math.max(first.left, second.left);
              const height =
                Math.min(first.bottom, second.bottom) -
                Math.max(first.top, second.top);
              if (width > 0.5 && height > 0.5) {
                problems.push({
                  message: `tab rects overlap by ${Math.round(width)}x${Math.round(height)}px (limit 0) with labels 40% longer`,
                  element: `[role=tab] "${name(left)}" and "${name(right)}"`,
                });
              }
            }
          }
        } finally {
          for (const undo of restore) undo();
        }
        return problems;
      });
      return asResult(findings);
    } finally {
      if (previous) await page.setViewportSize(previous);
    }
  },
};

/** UI-134: a family-name field must not be required. */
const lastNameProbe: Probe = {
  id: "UI-134",
  tier: "dom",
  calibration: {
    representable: false,
    reason:
      "The specimen draws its fields as styled divs, not input elements, so there is no required or aria-required state to read.",
  },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const pattern = /last[\s_-]?name|surname|family[\s_-]?name/i;
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      // A form that asks for a person's name with one full-name field has no family-name field to judge, and passes.
      let personNameFields = 0;
      for (const field of root.querySelectorAll<HTMLInputElement>(
        "input, select, textarea",
      )) {
        if (
          ["hidden", "submit", "button", "checkbox", "radio"].includes(
            field.type,
          )
        )
          continue;
        const autocomplete = field.getAttribute("autocomplete") ?? "";
        // A shipping or billing contact form is not the sign-up or profile form this rule is about.
        if (/\b(shipping|billing)\b/i.test(autocomplete)) continue;
        const labelled = (field.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "");
        const labels = Array.from(field.labels ?? []).map(
          (label) => label.textContent ?? "",
        );
        const described = [
          field.name,
          field.id,
          autocomplete,
          field.getAttribute("aria-label") ?? "",
          field.placeholder ?? "",
          ...labels,
          ...labelled,
        ].join(" ");
        const matches =
          pattern.test(described) || /\bfamily-name\b/.test(autocomplete);
        // A person's name field: declared by autocomplete, or by its label, name or placeholder ("Full name", "Your name").
        if (
          !matches &&
          (/^(name|given-name|nickname)$/.test(autocomplete.trim()) ||
            (/(?:^|[\s_-])(?:full[\s_-]?name|first[\s_-]?name|given[\s_-]?name|nick[\s_-]?name|name)(?:$|[\s_-])/i.test(
              described,
            ) &&
              !/user|company|business|organi[sz]ation|team|project|file|workspace|domain|host|card/i.test(
                described,
              )))
        )
          personNameFields += 1;
        if (!matches) continue;
        examined += 1;
        if (field.required || field.getAttribute("aria-required") === "true") {
          findings.push({
            message:
              "family-name field is required (limit 0 required family-name fields)",
            element: `${field.tagName.toLowerCase()}${field.name ? `[name=${field.name}]` : ""}`,
          });
        }
      }
      return { findings, examined, personNameFields };
    });
    if (outcome.examined === 0 && outcome.personNameFields > 0)
      return { status: "pass" };
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No last-name, surname or family-name field in scope.",
      };
    }
    return asResult(outcome.findings);
  },
};

const currencySymbols: Record<string, string> = {
  "€": "EUR",
  $: "USD",
  "£": "GBP",
  "¥": "JPY",
  "￥": "JPY",
};

/** UI-135: prices read like Intl.NumberFormat output under de-DE and ja-JP. */
const currencyProbe: Probe = {
  id: "UI-135",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen is static text, not a page that reacts to the browser locale, and the check must reload under locale de-DE and ja-JP contexts.",
  },
  async run({ page }) {
    const findings: Finding[] = [];
    let examined = 0;
    let failure = "";
    for (const locale of ["de-DE", "ja-JP"]) {
      const result = await withContext(page, { locale }, (localized) =>
        localized.evaluate(
          ([activeLocale, symbols]) => {
            const record = symbols as Record<string, string>;
            const symbolClass = Object.keys(record)
              .map((symbol) => (symbol === "$" ? "\\$" : symbol))
              .join("");
            const number = "\\d[\\d.,\\u00a0\\u202f ]*\\d|\\d";
            // A trailing letter or digit means a compact amount such as "$1.2K", which Intl does not format this way.
            const pattern = new RegExp(
              `(?:[${symbolClass}][ \\u00a0\\u202f]?(?:${number})(?![\\p{L}\\d]|[.,]\\d))|(?:(?:${number})[ \\u00a0\\u202f]?(?:[${symbolClass}]|EUR|USD|GBP|JPY))`,
              "gu",
            );
            const normalize = (text: string) =>
              text
                .replace(/[  ]/g, " ")
                .replace(/￥/g, "¥")
                .replace(/\s+/g, " ")
                .trim();
            const out: { shown: string; expected: string[] }[] = [];
            const text = document.body.innerText;
            for (const match of text.match(pattern)?.slice(0, 20) ?? []) {
              const symbol = Object.keys(record).find((candidate) =>
                match.includes(candidate),
              );
              const code = symbol
                ? record[symbol]
                : /EUR|USD|GBP|JPY/.exec(match)?.[0];
              const digits = /\d[\d.,   ]*\d|\d/
                .exec(match)?.[0]
                .replace(/[   ]/g, "");
              if (!code || !digits) continue;
              const lastSeparator = Math.max(
                digits.lastIndexOf("."),
                digits.lastIndexOf(","),
              );
              const decimals =
                lastSeparator >= 0 ? digits.length - lastSeparator - 1 : 0;
              const hasDecimal = decimals >= 1 && decimals <= 2;
              const value = hasDecimal
                ? Number(
                    `${digits.slice(0, lastSeparator).replace(/[.,]/g, "")}.${digits.slice(lastSeparator + 1)}`,
                  )
                : Number(digits.replace(/[.,]/g, ""));
              if (Number.isNaN(value)) continue;
              const expected = [
                new Intl.NumberFormat(activeLocale, {
                  style: "currency",
                  currency: code,
                }).format(value),
              ];
              // A whole amount may drop its zero decimals.
              if (Number.isInteger(value)) {
                expected.push(
                  new Intl.NumberFormat(activeLocale, {
                    style: "currency",
                    currency: code,
                    maximumFractionDigits: 0,
                  }).format(value),
                );
              }
              out.push({
                shown: normalize(match),
                expected: expected.map(normalize),
              });
            }
            return out;
          },
          [locale, currencySymbols] as const,
        ),
      ).catch((error: unknown) => {
        failure = String(error).split("\n")[0] ?? "";
        return undefined;
      });
      if (result === null || result === undefined) {
        return {
          status: "not-verified",
          reason: `The ${locale} check could not run on ${page.url()}: ${failure || "no browser handle to open a second context"}.`,
        };
      }
      examined += result.length;
      for (const entry of result) {
        if (!entry.expected.includes(entry.shown)) {
          findings.push({
            message: `under ${locale} the price reads "${entry.shown}", Intl.NumberFormat gives "${entry.expected[0]}"`,
          });
        }
      }
    }
    if (examined === 0) {
      return {
        status: "not-applicable",
        reason: "No currency amount found on the page.",
      };
    }
    return asResult(findings);
  },
};

const sampleAddresses = [
  {
    country: "GB",
    names: ["GB", "UK", "United Kingdom"],
    postcode: "SW1A 1AA",
    city: "London",
    region: "",
  },
  {
    country: "JP",
    names: ["JP", "Japan"],
    postcode: "100-0001",
    city: "Chiyoda",
    region: "Tokyo",
  },
  {
    country: "DE",
    names: ["DE", "Germany", "Deutschland"],
    postcode: "10115",
    city: "Berlin",
    region: "",
  },
];

/** UI-137: GB, JP and DE addresses validate with only the fields the form shows for them. */
const addressProbe: Probe = {
  id: "UI-137",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen shows a static before and after of the fields without a country selector or a form to submit, so the per-country sequence cannot run.",
  },
  async run({ page, scope }) {
    const select = scope
      .locator(
        'select[name*="country" i], select[id*="country" i], select[autocomplete*="country" i]',
      )
      .first();
    if ((await select.count()) === 0) {
      return {
        status: "not-applicable",
        reason: "No country select in scope.",
      };
    }
    const findings: Finding[] = [];
    for (const sample of sampleAddresses) {
      let selected = false;
      for (const candidate of sample.names) {
        selected = await select
          .selectOption(candidate, { timeout: 500 })
          .then((chosen) => chosen.length > 0)
          .catch(() => false);
        if (!selected) {
          selected = await select
            .selectOption({ label: candidate }, { timeout: 500 })
            .then((chosen) => chosen.length > 0)
            .catch(() => false);
        }
        if (selected) break;
      }
      if (!selected) {
        findings.push({
          message: `country ${sample.country} is not offered in the country select`,
        });
        continue;
      }
      await settle(page, 250);
      const outcome = await select.evaluate(async (node, data) => {
        const form = node.closest("form");
        if (!form) return { noForm: true, problems: [] as string[] };
        const problems: string[] = [];
        // Sets a value the way a person would, so frameworks that listen for events see it.
        const enter = (
          field: HTMLInputElement | HTMLSelectElement,
          value: string,
        ) => {
          field.focus();
          const prototype =
            field instanceof HTMLSelectElement
              ? HTMLSelectElement.prototype
              : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
            field,
            value,
          );
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
          field.blur();
        };
        type Role = "postcode" | "region" | "city" | "street";
        const touched: {
          role: Role;
          field: HTMLInputElement | HTMLSelectElement;
        }[] = [];
        for (const field of Array.from(
          form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
            "input, select",
          ),
        )) {
          if (field === node || field.disabled || field.type === "hidden")
            continue;
          if (["checkbox", "radio", "submit", "button"].includes(field.type))
            continue;
          const box = field.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          const label = `${field.name} ${field.id} ${field.getAttribute("autocomplete") ?? ""} ${field.getAttribute("aria-label") ?? ""} ${(field as HTMLInputElement).placeholder ?? ""} ${Array.from(
            field.labels ?? [],
          )
            .map((l) => l.textContent)
            .join(" ")}`;
          const requiredNow =
            field.required || field.getAttribute("aria-required") === "true";
          if (
            /e-?mail|phone|tel|mobile|password|company|organi[sz]ation|country/i.test(
              label,
            )
          )
            continue;
          if (/post(al)?[\s_-]?code|zip/i.test(label)) {
            // A field labelled ZIP only is the US assumption this rule is about.
            if (
              /\bzip\b/i.test(label) &&
              !/post(al)?[\s_-]?code/i.test(label) &&
              data.country !== "JP" &&
              requiredNow
            )
              problems.push(
                `a required field labelled ZIP is shown for ${data.country}`,
              );
            if (field.tagName === "INPUT") {
              enter(field, data.postcode);
              touched.push({ role: "postcode", field });
            }
          } else if (
            /\b(state|province|prefecture|region|county)\b/i.test(label)
          ) {
            if (data.region) {
              if (field instanceof HTMLSelectElement) {
                const option = Array.from(field.options).find(
                  (candidate, index) => index > 0 && candidate.value !== "",
                );
                if (option) enter(field, option.value);
              } else enter(field, data.region);
              touched.push({ role: "region", field });
            } else if (requiredNow) {
              problems.push(
                `a state or region field is required for ${data.country}`,
              );
            }
          } else if (/city|town|locality/i.test(label)) {
            if (field.tagName === "INPUT") {
              enter(field, data.city);
              touched.push({ role: "city", field });
            }
          } else if (/street|address|line[\s_-]*[12]/i.test(label)) {
            if (field.tagName === "INPUT") {
              enter(field, "1 Example Street");
              touched.push({ role: "street", field });
            }
          } else if (/name/i.test(label) && field.tagName === "INPUT") {
            enter(field, "Test Person");
          }
        }
        // Judge the address fields themselves: an empty phone or email field is not a country assumption.
        for (const { role, field } of touched) {
          if (!field.checkValidity()) {
            problems.push(
              `the ${role} field rejects its ${data.country} sample (${field.validationMessage || "invalid"})`,
            );
          }
          if (field.getAttribute("aria-invalid") === "true") {
            problems.push(
              `the ${role} field is marked aria-invalid for its ${data.country} sample`,
            );
          }
        }
        // The whole 200 ms is kept: a validation message is something that must not appear, so a quiet form is not
        // proof that a debounced check has not fired yet.
        await new Promise((resolve) => setTimeout(resolve, 200));
        // A visible validation message that is about the address.
        const aboutAddress =
          /zip|postal|post ?code|state|province|prefecture|region|county|city|address/i;
        for (const element of Array.from(
          form.querySelectorAll(
            '[role="alert"], [class*="error" i], [aria-live]',
          ),
        )) {
          const box = element.getBoundingClientRect();
          const text = (element.textContent ?? "").trim();
          if (
            box.width > 0 &&
            box.height > 0 &&
            text &&
            aboutAddress.test(text)
          )
            problems.push(
              `a validation message is visible: "${text.slice(0, 60)}"`,
            );
        }
        return { noForm: false, problems };
      }, sample);
      if (outcome.noForm) {
        return {
          status: "not-verified",
          reason:
            "The country select is not inside a form element, so its fields cannot be found and validated.",
        };
      }
      for (const problem of outcome.problems)
        findings.push({
          message: `${sample.country}: ${problem} (limit: valid with no US-only fields or messages)`,
        });
    }
    return asResult(findings);
  },
};

/** UI-139: with the browser in Asia/Tokyo, an event instant shows the converted time and a zone name. */
const timeZoneProbe: Probe = {
  id: "UI-139",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen is a fixed string with no machine-readable instant and no browser time zone to change; the check needs a context with timezoneId Asia/Tokyo.",
  },
  async run({ page }) {
    let failure = "";
    const locale = await pageLocale(page);
    const result = await withContext(
      page,
      { locale, timezoneId: "Asia/Tokyo" },
      (localized) =>
        localized.evaluate((activeLocale) => {
          const out: { shown: string; wanted: string }[] = [];
          let examined = 0;
          for (const element of Array.from(
            document.querySelectorAll("time[datetime]"),
          ).slice(0, 20)) {
            const raw = element.getAttribute("datetime") ?? "";
            // An instant carries its offset; a floating local time has no conversion to check.
            if (!/T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) continue;
            const instant = new Date(raw);
            if (Number.isNaN(instant.getTime())) continue;
            const shown = (element.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim();
            // Only text that shows a time of day: not a date alone, nor "3 hours ago".
            if (!/\d{1,2}\s?[:.h時]\s?\d{2}|\b[ap]\.?m\b/i.test(shown))
              continue;
            examined += 1;
            const parts = (hourCycle: "h12" | "h23", style: "short" | "long") =>
              new Intl.DateTimeFormat(activeLocale, {
                timeZone: "Asia/Tokyo",
                hour: "numeric",
                minute: "2-digit",
                hourCycle,
                timeZoneName: style,
              }).formatToParts(instant);
            const pick = (
              list: Intl.DateTimeFormatPart[],
              type: Intl.DateTimeFormatPartTypes,
            ) => list.find((entry) => entry.type === type)?.value ?? "";
            const short12 = parts("h12", "short");
            const short23 = parts("h23", "short");
            const minute = pick(short23, "minute");
            const hours = [
              ...new Set(
                [pick(short12, "hour"), pick(short23, "hour")].map((hour) =>
                  hour.replace(/^0+(?=\d)/, ""),
                ),
              ),
            ];
            const shortName = pick(short23, "timeZoneName");
            const longName = pick(parts("h23", "long"), "timeZoneName");
            const hasTime = hours.some((hour) =>
              new RegExp(
                `(?<!\\d)0?${hour}\\s?[:.h時]\\s?${minute}(?!\\d)`,
                "i",
              ).test(shown),
            );
            const hasZone =
              shown.includes(shortName) ||
              shown.includes(longName) ||
              /\b(UTC|GMT|JST)\b|Tokyo|Japan|日本/.test(shown);
            if (!hasTime || !hasZone) {
              out.push({
                shown,
                wanted: `the Tokyo time (${hours.join(" or ")}:${minute}) and a zone name such as "${shortName}" or "${longName}"`,
              });
            }
          }
          return { problems: out, examined };
        }, locale),
    ).catch((error: unknown) => {
      failure = String(error).split("\n")[0] ?? "";
      return undefined;
    });
    if (result === null || result === undefined) {
      return {
        status: "not-verified",
        reason: `The Asia/Tokyo check could not run on ${page.url()}: ${failure || "no browser handle to open a second context"}.`,
      };
    }
    if (result.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No <time datetime> element that shows a time of day.",
      };
    }
    return asResult(
      result.problems.map((problem) => ({
        message: `with timezoneId Asia/Tokyo the text "${problem.shown}" lacks ${problem.wanted}`,
      })),
    );
  },
};

/** UI-140: a list that looks code-unit sorted must follow locale collation. */
const collationProbe: Probe = {
  id: "UI-140",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const locale = document.documentElement.lang || "en";
      let collator: Intl.Collator;
      try {
        collator = new Intl.Collator(locale);
      } catch {
        collator = new Intl.Collator("en");
      }
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      const clean = (text: string | null) =>
        (text ?? "").replace(/\s+/g, " ").trim();
      // Every run of names the page shows: lists, select options and table columns.
      const groups: { items: string[]; element: string }[] = [];
      for (const list of root.querySelectorAll(
        'ol, ul, [role="list"], [role="listbox"]',
      )) {
        groups.push({
          items: Array.from(list.children).map((item) =>
            clean(item.textContent),
          ),
          element: list.tagName.toLowerCase(),
        });
      }
      for (const select of root.querySelectorAll("select")) {
        groups.push({
          items: Array.from(select.options)
            .filter(
              (option) =>
                option.value !== "" && !option.disabled && !option.hidden,
            )
            .map((option) => clean(option.textContent)),
          element: "select",
        });
      }
      for (const table of root.querySelectorAll("table")) {
        if (table.querySelector("[colspan], [rowspan]")) continue;
        const rows = Array.from(table.rows).filter(
          (row) => row.querySelector("td") && !row.closest("tfoot"),
        );
        const columns = Math.max(0, ...rows.map((row) => row.cells.length));
        for (let column = 0; column < columns; column += 1) {
          groups.push({
            items: rows.map((row) =>
              clean(row.cells[column]?.textContent ?? ""),
            ),
            element: "table column",
          });
        }
      }
      for (const group of groups) {
        const items = group.items.filter(Boolean);
        if (items.length < 3 || items.some((item) => item.length > 40))
          continue;
        if (
          !items.some(
            (item) => /[^\u0000-\u007f]/.test(item) && /\p{L}/u.test(item),
          )
        )
          continue;
        const codeUnit = items.slice().sort();
        const collated = items.slice().sort(collator.compare);
        const current = items.join("|");
        // Only a run that is alphabetical one way or the other is under test.
        if (current !== codeUnit.join("|") && current !== collated.join("|"))
          continue;
        examined += 1;
        if (current !== collated.join("|")) {
          findings.push({
            message: `rendered order ${items.join(", ")} differs from Intl.Collator(${locale}) order ${collated.join(", ")}`,
            element: group.element,
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason:
          "No alphabetically ordered list with accented entries in scope.",
      };
    }
    return asResult(outcome.findings);
  },
};

/** A probe that cannot finish (a form that rejects scripted input, a page that went away) reports not-verified, never a throw. */
const guarded = (probe: Probe): Probe => ({
  ...probe,
  async run(context) {
    try {
      await context.page.clock.install().catch(() => undefined);
      return await probe.run(context);
    } catch (error) {
      const reason = String(error).split("\n")[0] ?? "unknown error";
      return {
        status: "not-verified",
        reason: `${probe.id} could not finish: ${reason}`,
      };
    }
  },
});

export const probes: Probe[] = [
  tabsGrowProbe,
  lastNameProbe,
  currencyProbe,
  addressProbe,
  timeZoneProbe,
  collationProbe,
].map(guarded);
