import type { Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

const asResult = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const placeholderPattern = /^(?:—|–|-|n\/a|nan|undefined|null|none)$/i;

/** UI-199: a real zero renders as a number, never as the missing-value placeholder. */
const zeroAsMissingProbe: Probe = {
  id: "UI-199",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen is a static table that already shows a dash; nothing in it says the underlying value was 0, and the check needs a data source it can rewrite to 0 and null.",
  },
  async run({ page }) {
    // Reads every leaf text in document order, so before and after can be compared cell by cell.
    const leafTexts = (target: Page) =>
      target.evaluate(() => {
        const texts: string[] = [];
        for (const element of document.body.querySelectorAll("*")) {
          if (element.children.length > 0) continue;
          if (/^(script|style|noscript|template)$/i.test(element.tagName))
            continue;
          texts.push((element.textContent ?? "").trim());
        }
        return texts;
      });
    // Data drawn by a fetch after load must be on screen before either read, or "before" catches an empty table.
    const settle = async () => {
      await page
        .waitForLoadState("networkidle", { timeout: 5000 })
        .catch(() => undefined);
      await page
        .waitForFunction(
          () =>
            new Promise<boolean>((done) => {
              let timer = setTimeout(() => done(true), 300);
              new MutationObserver(() => {
                clearTimeout(timer);
                timer = setTimeout(() => done(true), 300);
              }).observe(document.body, {
                subtree: true,
                childList: true,
                characterData: true,
              });
            }),
          undefined,
          { timeout: 5000 },
        )
        .catch(() => undefined);
    };
    await settle();
    const before = await leafTexts(page);
    let mutated = 0;
    const zeroOut = (value: unknown, key = ""): unknown => {
      if (typeof value === "number") {
        if (
          /(^|_)id$|Id$|^(page|limit|offset|status|code|per_?page|total_?pages?)$/.test(
            key,
          )
        )
          return value;
        mutated += 1;
        return 0;
      }
      if (Array.isArray(value))
        return value.map((entry) => zeroOut(entry, key));
      if (value && typeof value === "object") {
        return Object.fromEntries(
          Object.entries(value).map(([name, entry]) => [
            name,
            zeroOut(entry, name),
          ]),
        );
      }
      return value;
    };
    const handler = async (route: import("playwright").Route) => {
      const type = route.request().resourceType();
      if (type !== "fetch" && type !== "xhr") {
        await route.continue();
        return;
      }
      let response: Awaited<ReturnType<typeof route.fetch>>;
      try {
        response = await route.fetch();
      } catch {
        await route.fallback().catch(() => undefined);
        return;
      }
      // A body that is not JSON is passed through untouched.
      const body = await response.text().catch(() => "");
      let rewritten = body;
      try {
        rewritten = JSON.stringify(zeroOut(JSON.parse(body)));
      } catch {
        rewritten = body;
      }
      await route.fulfill({ response, body: rewritten }).catch(() => undefined);
    };
    await page.route("**/*", handler);
    try {
      await page.reload({ waitUntil: "load" });
      await settle();
      if (mutated === 0) {
        return {
          status: "not-applicable",
          reason: "The page loaded no numeric JSON data to rewrite to 0.",
        };
      }
      const after = await leafTexts(page);
      const plainAmount = /^[$€£¥]?\s?-?\d[\d,.]*$/;
      const findings: Finding[] = [];
      if (after.length === before.length) {
        // A cell that showed a plain number before and shows a placeholder once every number is 0 lost its zero.
        // Percentages and ratios are skipped because a 0/0 rate can legitimately have no value.
        after.forEach((text, index) => {
          const previous = before[index] ?? "";
          if (placeholderPattern.test(text) && plainAmount.test(previous)) {
            findings.push({
              message: `a cell that read "${previous}" reads "${text}" after the data source returned 0 (limit: the text 0, formatted)`,
            });
          }
        });
      } else {
        const count = (texts: string[]) =>
          texts.filter((text) => placeholderPattern.test(text)).length;
        if (count(after) > count(before)) {
          findings.push({
            message: `${count(after)} placeholder cells (limit ${count(before)}, the count before every number was set to 0): a zero rendered as missing.`,
          });
        }
      }
      return asResult(findings);
    } finally {
      await page.unroute("**/*", handler).catch(() => undefined);
    }
  },
};

/** UI-200: after each click on a sortable column header, that column's numbers are ordered by value, not as text. */
const numericSortProbe: Probe = {
  id: "UI-200",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen has no table or column: a Sort button and one comma-joined string of numbers, so there is no header to click and no cells to read in order.",
  },
  async run({ page, scope }) {
    // Runs in the page: the numbers in the column under this header, or null when the column is not all numeric.
    const readColumn = (control: Element) => {
      const parse = (raw: string): number | null => {
        const text = raw.replace(/[\s  ]/g, "").replace(/^[−–]/, "-");
        const bare = text.replace(/[$€£¥%]/g, "");
        if (
          /^-?\d{1,3}(\.\d{3})+,\d+$/.test(bare) ||
          /^-?\d{1,3}(\.\d{3}){2,}$/.test(bare)
        )
          return Number(bare.replace(/\./g, "").replace(",", "."));
        if (/^-?\d+,\d{1,2}$/.test(bare)) return Number(bare.replace(",", "."));
        const plain = bare.replace(/,/g, "");
        return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
      };
      const header = control.closest("th, [role=columnheader]");
      if (!header) return null;
      let cells: (Element | undefined)[] = [];
      const table = header.closest("table");
      if (table) {
        if (table.querySelector("[colspan], [rowspan]")) return null;
        const column = (header as HTMLTableCellElement).cellIndex;
        cells = Array.from(table.rows)
          .filter((row) => row.querySelector("td") && !row.closest("tfoot"))
          .map((row) => row.cells[column]);
      } else {
        const grid = header.closest(
          '[role="grid"], [role="table"], [role="treegrid"]',
        );
        const headerRow = header.closest('[role="row"]');
        if (!grid || !headerRow) return null;
        const column = Array.from(headerRow.children).indexOf(header);
        cells = Array.from(grid.querySelectorAll('[role="row"]'))
          .filter((row) => !row.querySelector('[role="columnheader"]'))
          .map((row) => row.children[column]);
      }
      const values = cells.map((cell) => parse(cell?.textContent ?? ""));
      if (values.length < 3 || values.some((value) => value === null))
        return null;
      return {
        label: (header.textContent ?? "").trim(),
        values: values as number[],
      };
    };
    const controls = scope.locator(
      'th button, th:not(:has(button)), [role="columnheader"] button, [role="columnheader"]:not(:has(button))',
    );
    const candidates = Math.min(await controls.count(), 12);
    const numeric: number[] = [];
    for (let index = 0; index < candidates && numeric.length < 3; index += 1) {
      if ((await controls.nth(index).evaluate(readColumn)) !== null)
        numeric.push(index);
    }
    if (numeric.length === 0) {
      return {
        status: "not-applicable",
        reason: "No column header sits above an all-numeric column.",
      };
    }
    const findings: Finding[] = [];
    let reordered = false;
    for (const index of numeric) {
      const control = controls.nth(index);
      let previous = await control.evaluate(readColumn);
      for (const click of ["first", "second"]) {
        await control.click({ timeout: 2000 }).catch(() => undefined);
        await page.waitForTimeout(200);
        const current = await control.evaluate(readColumn).catch(() => null);
        if (!current || !previous) {
          previous = current;
          continue;
        }
        if (current.values.join() !== previous.values.join()) {
          reordered = true;
          const ascending = current.values.every(
            (value, position) =>
              position === 0 ||
              value >= (current.values[position - 1] ?? value),
          );
          const descending = current.values.every(
            (value, position) =>
              position === 0 ||
              value <= (current.values[position - 1] ?? value),
          );
          if (!ascending && !descending) {
            findings.push({
              message: `after the ${click} click on "${current.label}" the column reads ${current.values.join(", ")}, which is neither ascending nor descending (limit: strictly ordered by value, so it was sorted as text)`,
            });
          }
        }
        previous = current;
      }
    }
    if (!reordered && findings.length === 0) {
      return {
        status: "not-verified",
        reason:
          "Clicking the numeric column headers did not reorder their columns.",
      };
    }
    return asResult(findings);
  },
};

type SortState = { findings: string[]; sortable: number; examined: number };

/** Runs in the page: compares each header's aria-sort and arrow with the first and last body row of its column. */
function readSortState(root: Element): SortState {
  const state: SortState = { findings: [], sortable: 0, examined: 0 };
  const parseNumber = (raw: string): number | null => {
    const text = raw.replace(/[\s  ]/g, "").replace(/^[−–]/, "-");
    const bare = text.replace(/[$€£¥%]/g, "");
    if (
      /^-?\d{1,3}(\.\d{3})+,\d+$/.test(bare) ||
      /^-?\d{1,3}(\.\d{3}){2,}$/.test(bare)
    )
      return Number(bare.replace(/\./g, "").replace(",", "."));
    if (/^-?\d+,\d{1,2}$/.test(bare)) return Number(bare.replace(",", "."));
    const plain = bare.replace(/,/g, "");
    return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
  };
  const parseDate = (raw: string): number | null => {
    const text = raw.trim();
    if (!/\d/.test(text) || !/[-/,]|\b[A-Za-z]{3,9}\b/.test(text)) return null;
    const time = Date.parse(text);
    return Number.isNaN(time) ? null : time;
  };
  const collator = new Intl.Collator(
    document.documentElement.lang || undefined,
    { numeric: true },
  );
  const arrowOf = (text: string) =>
    /[↑▲△⇧⬆]$|^[↑▲△⇧⬆]/.test(text)
      ? "ascending"
      : /[↓▼▽⇩⬇]$|^[↓▼▽⇩⬇]/.test(text)
        ? "descending"
        : null;
  for (const table of root.querySelectorAll("table")) {
    if (table.querySelector("[colspan], [rowspan]")) continue;
    const headerRow = Array.from(table.rows).find((row) =>
      row.querySelector("th"),
    );
    if (!headerRow) continue;
    const bodyRows = Array.from(table.rows).filter(
      (row) => row.querySelector("td") && !row.closest("tfoot"),
    );
    const declaredSorted = Array.from(headerRow.cells).filter((header) =>
      ["ascending", "descending"].includes(
        header.getAttribute("aria-sort") ?? "",
      ),
    );
    if (declaredSorted.length > 1) {
      state.findings.push(
        `${declaredSorted.length} column headers report aria-sort ascending or descending at once (limit 1, every other sortable header is "none")`,
      );
    }
    Array.from(headerRow.cells).forEach((header, column) => {
      const text = (header.textContent ?? "").trim();
      const declared = header.getAttribute("aria-sort");
      const arrow = arrowOf(text);
      if (
        declared === "ascending" ||
        declared === "descending" ||
        declared === "none" ||
        header.querySelector("button")
      ) {
        state.sortable += 1;
      }
      if (!arrow && (!declared || declared === "none")) return;
      if (bodyRows.length < 2) return;
      const first = bodyRows[0]?.cells[column]?.textContent ?? "";
      const last =
        bodyRows[bodyRows.length - 1]?.cells[column]?.textContent ?? "";
      const firstNumber = parseNumber(first);
      const lastNumber = parseNumber(last);
      const firstDate = parseDate(first);
      const lastDate = parseDate(last);
      const order =
        firstNumber !== null && lastNumber !== null
          ? firstNumber - lastNumber
          : firstDate !== null && lastDate !== null
            ? firstDate - lastDate
            : collator.compare(first.trim(), last.trim());
      state.examined += 1;
      const label = `column "${text.replace(/[↑↓▲▼△▽⇧⇩⬆⬇]/g, "").trim()}"`;
      const actual = order < 0 ? "ascending" : order > 0 ? "descending" : null;
      if (declared === "ascending" || declared === "descending") {
        if (actual && actual !== declared) {
          state.findings.push(
            `${label}: aria-sort="${declared}" but the first row (${first.trim()}) and last row (${last.trim()}) are in ${actual} order`,
          );
        }
        if (arrow && arrow !== declared) {
          state.findings.push(
            `${label}: arrow points ${arrow} but aria-sort="${declared}"`,
          );
        }
      } else if (arrow && actual && actual !== arrow) {
        state.findings.push(
          `${label}: arrow points ${arrow} but the first row (${first.trim()}) and last row (${last.trim()}) are in ${actual} order`,
        );
      }
    });
  }
  return state;
}

/** UI-201: aria-sort, the sort arrow and the first-to-last row order must agree. */
const sortArrowProbe: Probe = {
  id: "UI-201",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const initial = await scope.evaluate(readSortState);
    if (initial.examined === 0 && initial.sortable === 0) {
      return {
        status: "not-applicable",
        reason: "No table header declares or shows a sort direction.",
      };
    }
    const found = new Set(initial.findings);
    const headers = scope.locator("th button, th[aria-sort]");
    const total = Math.min(await headers.count(), 3);
    for (let index = 0; index < total; index += 1) {
      for (let click = 0; click < 3; click += 1) {
        await headers
          .nth(index)
          .click({ timeout: 2000 })
          .catch(() => undefined);
        await page.waitForTimeout(150);
        for (const message of (await scope.evaluate(readSortState)).findings)
          found.add(message);
      }
    }
    return asResult([...found].map((message) => ({ message })));
  },
};

/** Runs in the page: digit runs of 12 to 19 digits, allowing single spaces or dashes between digits. */
const digitRuns = /(?<![\d.])\d(?:[ -]?\d){11,18}(?![\d])/g;

const luhn = (digits: string): boolean => {
  let sum = 0;
  Array.from(digits)
    .reverse()
    .forEach((character, index) => {
      let digit = Number(character);
      if (index % 2 === 1) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
    });
  return sum % 10 === 0;
};

// A card number starts with a network prefix (Visa 4, Mastercard 51-55 and 2221-2720, Amex 34 and 37, Discover 6).
const cardPrefix = /^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5|4[4-9]))/;

const maskedTail =
  /(?:[•●∙·*]{2,}|x{2,}|ending in|ending with)[\s-]*(\d{2,4})\b/gi;

/** The trailing digits of every masked number mentioned in the text. */
const maskTails = (text: string): string[] =>
  [...text.matchAll(maskedTail)].map((match) => match[1] ?? "");

/** Full numbers in `text`: runs that end in a visible mask tail, or that look like a card number by prefix and checksum. */
const findFullNumbers = (text: string, tails: string[]): string[] =>
  (text.match(digitRuns) ?? []).filter((candidate) => {
    const digits = candidate.replace(/\D/g, "");
    if (tails.some((tail) => digits.endsWith(tail))) return true;
    return cardPrefix.test(digits) && luhn(digits);
  });

/** UI-202: a masked number is never present in full in text, attributes or (in page mode) responses. */
const maskedNumberProbe: Probe = {
  id: "UI-202",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    const rendered = await scope.evaluate((root) => {
      const skip = new Set([
        "d",
        "points",
        "viewBox",
        "style",
        "class",
        "transform",
        "fill",
        "stroke",
        "srcset",
        "placeholder",
      ]);
      const parts: string[] = [(root as HTMLElement).innerText];
      for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
        for (const attribute of Array.from(element.attributes)) {
          if (skip.has(attribute.name)) continue;
          // What a person typed into a field is theirs to see.
          if (attribute.name === "value" && element.tagName === "INPUT")
            continue;
          parts.push(attribute.value);
        }
      }
      return parts;
    });
    const tails = rendered.flatMap(maskTails);
    const findings: Finding[] = [];
    const seen = new Set<string>();
    for (const part of rendered) {
      for (const match of findFullNumbers(part, tails)) {
        if (seen.has(match)) continue;
        seen.add(match);
        findings.push({
          message: `the full ${match.replace(/\D/g, "").length}-digit number appears in rendered text or an attribute (limit 0 occurrences)`,
        });
      }
    }
    if (mode === "page") {
      const bodies: string[] = [];
      const pending: Promise<void>[] = [];
      const onResponse = (response: import("playwright").Response) => {
        const type = response.headers()["content-type"] ?? "";
        if (!/json|html|xml|text\/plain/i.test(type)) return;
        pending.push(
          response
            .text()
            .then((body) => void bodies.push(body))
            .catch(() => undefined),
        );
      };
      page.on("response", onResponse);
      try {
        await page.reload({ waitUntil: "load" });
        await page.waitForTimeout(500);
        await Promise.all(pending);
      } finally {
        page.off("response", onResponse);
      }
      for (const body of bodies) {
        for (const match of findFullNumbers(body, tails)) {
          if (seen.has(match)) continue;
          seen.add(match);
          findings.push({
            message: `the full ${match.replace(/\D/g, "").length}-digit number appears in a response body (limit 0)`,
          });
        }
      }
    }
    if (findings.length === 0 && tails.length === 0) {
      return {
        status: "not-applicable",
        reason: "No masked or full account number in scope.",
      };
    }
    return asResult(findings);
  },
};

/** UI-204: an amount on a refund or reversal row carries a sign, parentheses or a word. */
const negativeSignProbe: Probe = {
  id: "UI-204",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const labelPattern =
        /\b(refunds?|refunded|chargebacks?|reversals?|reversed)\b/i;
      // A money amount: a currency symbol or code, or exactly two decimals. A bare count such as "3" is not one.
      const amountPattern =
        /^\s*[−–+\-(]?\s*(?:[$€£¥]\s*)?\d[\d.,]*\s*(?:[$€£¥]|USD|EUR|GBP|JPY)?\s*\)?\s*$/;
      const moneyShape = /[$€£¥]|USD|EUR|GBP|JPY|\d[.,]\d{2}\s*\)?\s*$/;
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      for (const row of root.querySelectorAll(
        'tr, [role="row"], li, [role="listitem"]',
      )) {
        if (row.querySelector("tr, [role='row'], li, [role='listitem']"))
          continue;
        const text = ((row as HTMLElement).innerText ?? "")
          .replace(/\s+/g, " ")
          .trim();
        if (!labelPattern.test(text)) continue;
        const matches = Array.from(row.querySelectorAll("*")).filter(
          (element) => {
            const content = element.textContent ?? "";
            return amountPattern.test(content) && moneyShape.test(content);
          },
        );
        const amount = matches[matches.length - 1];
        if (!amount) continue;
        examined += 1;
        const amountText = (amount.textContent ?? "").trim();
        const cell = amount.closest("td, th, [role='cell'], [role='gridcell']");
        const cellText = (cell?.textContent ?? amountText).trim();
        const signed = /^[−–\-(]/.test(amountText) || /\)$/.test(amountText);
        const spelled = /\b(refund(ed)?|credit|cr)\b/i.test(cellText);
        if (!signed && !spelled) {
          findings.push({
            message: `refund amount "${amountText}" has no minus sign, parentheses or word marking it negative`,
            element: `${amount.tagName.toLowerCase()} in row "${text.slice(0, 30)}"`,
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No refund or reversal amount in scope.",
      };
    }
    return asResult(outcome.findings);
  },
};

/** UI-205: a duration is written as hours and minutes, not H:MM. */
const decimalHoursProbe: Probe = {
  id: "UI-205",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      // Words that make an H:MM value a duration on their own.
      const strongDuration =
        /\b(duration|durations|elapsed|spent|logged|runtime|run time|billable|effort|hours?|length|total time|time tracked|tracked)\b/i;
      // "Time" alone is also a clock column, so it counts only when a value in the column cannot be a clock time.
      const weakDuration = /^\s*time\s*$/i;
      const clockContext =
        /\b(start|starts|end|ends|at|due|opens?|closes?|scheduled|deadline|date|clock|when)\b/i;
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      for (const element of root.querySelectorAll("*")) {
        if (element.children.length > 0) continue;
        const text = (element.textContent ?? "").trim();
        if (!/^\d{1,2}:[0-5]\d$/.test(text)) continue;
        if (element.closest("time")) continue;
        let context = "";
        let columnValues: string[] = [];
        const cell = element.closest("td");
        if (cell) {
          const table = cell.closest("table");
          const header = table?.rows[0]?.cells[cell.cellIndex];
          const headerText = (header?.textContent ?? "").trim();
          const rowLabel =
            cell.cellIndex === 0
              ? ""
              : ((cell.parentElement as HTMLTableRowElement | null)?.cells[0]
                  ?.textContent ?? "");
          context = `${headerText} ${rowLabel}`;
          columnValues = Array.from(table?.rows ?? []).map((row) =>
            (row.cells[cell.cellIndex]?.textContent ?? "").trim(),
          );
          if (clockContext.test(context)) continue;
          const strong = strongDuration.test(context);
          const weak =
            weakDuration.test(headerText) &&
            columnValues.some((value) => /^0:[0-5]\d$/.test(value));
          if (!strong && !weak) continue;
        } else {
          context =
            `${element.getAttribute("aria-label") ?? ""} ${element.parentElement?.textContent ?? ""}`.replace(
              text,
              " ",
            );
          if (clockContext.test(context) || !strongDuration.test(context))
            continue;
        }
        examined += 1;
        findings.push({
          message: `"${text}" is shown in H:MM form where a duration is expected (limit: hours and minutes written out, e.g. "1 h 30 min")`,
          element: element.tagName.toLowerCase(),
        });
      }
      const durationTexts = Array.from(root.querySelectorAll("*")).filter(
        (element) =>
          element.children.length === 0 &&
          /^\d+\s*h(?:ours?)?(?:\s*\d+\s*min(?:utes?)?)?$|^\d+\s*min(?:utes?)?$/i.test(
            (element.textContent ?? "").trim(),
          ),
      );
      return { findings, examined: examined + durationTexts.length };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No duration value in scope.",
      };
    }
    return asResult(outcome.findings);
  },
};

/** UI-206: a number and its unit stay together at the captured width and at 320 CSS px. */
const splitUnitProbe: Probe = {
  id: "UI-206",
  tier: "dom",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    const measure = (zoom: boolean) =>
      scope.evaluate((root, zoomed) => {
        const unit =
          "(?:ms|sec(?:onds?)?|s|min(?:utes?)?|h|hrs?|hours?|d|days?|weeks?|months?|years?|kb|mb|gb|tb|kg|g|lbs?|oz|km|miles?|cm|mm|ft|users?|files?|items?|%|USD|EUR|GBP|[ap]\\.?m\\.?)";
        const pattern = new RegExp(
          `(?<![\\p{L}\\d])(\\d+(?:[.,]\\d+)*(?::\\d{2}){0,2})([ \\t\\n\\r\\u00a0\\u202f]+)(${unit})(?![\\p{L}])`,
          "giu",
        );
        const previousSize = document.documentElement.style.fontSize;
        if (zoomed) document.documentElement.style.fontSize = "200%";
        try {
          // The block a text node lays out in: the nearest ancestor that is not inline.
          const blockOf = (node: Node) => {
            for (
              let element = node.parentElement;
              element;
              element = element.parentElement
            ) {
              if (!/^(inline|contents)/.test(getComputedStyle(element).display))
                return element;
            }
            return document.documentElement;
          };
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const nodes: { node: Text; start: number }[] = [];
          let flat = "";
          let previousBlock: Element | null = null;
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node as Text;
            if (!text.data) continue;
            if (
              text.parentElement?.closest("script, style, noscript, template")
            )
              continue;
            const block = blockOf(text);
            // A boundary character keeps "…120" ending one block from pairing with "minutes…" starting the next.
            if (previousBlock && block !== previousBlock) flat += "\u0001";
            previousBlock = block;
            nodes.push({ node: text, start: flat.length });
            flat += text.data;
          }
          const locate = (offset: number) => {
            for (let index = nodes.length - 1; index >= 0; index -= 1) {
              const entry = nodes[index];
              if (entry && offset >= entry.start)
                return { node: entry.node, offset: offset - entry.start };
            }
            return null;
          };
          const problems: { message: string; element: string }[] = [];
          let pairs = 0;
          for (const match of flat.matchAll(pattern)) {
            const number = match[1] ?? "";
            // An acronym followed by a version and a singular \u201Cfile\u201D names a format.
            // Keep counting plural files, a single file and every other unit in the sentence.
            if (
              match[3]?.toLowerCase() === "file" &&
              number !== "1" &&
              /\b[Aa]n?\s+\p{L}*\p{Lu}{2,}\s+$/u.test(flat.slice(0, match.index))
            )
              continue;
            const gap = match[2] ?? "";
            const numberEnd = match.index + number.length - 1;
            const gapStart = match.index + number.length;
            const unitStart = gapStart + gap.length;
            const from = locate(numberEnd);
            const joiner = locate(gapStart);
            const to = locate(unitStart);
            if (!from || !to || !joiner) continue;
            const first = document.createRange();
            first.setStart(from.node, from.offset);
            first.setEnd(from.node, from.offset + 1);
            const second = document.createRange();
            second.setStart(to.node, to.offset);
            second.setEnd(
              to.node,
              Math.min(to.offset + 1, to.node.data.length),
            );
            const a = first.getClientRects()[0];
            const b = second.getClientRects()[0];
            if (!a || !b) continue;
            pairs += 1;
            // A pair joined by a no-break space, or whose whitespace sits in a no-wrap container, cannot split.
            if (/[  ]/.test(gap)) continue;
            const container = joiner.node.parentElement;
            if (
              container &&
              ["nowrap", "pre"].includes(getComputedStyle(container).whiteSpace)
            )
              continue;
            const parent = from.node.parentElement;
            const lineHeight =
              parseFloat(getComputedStyle(parent ?? root).lineHeight) ||
              a.height ||
              16;
            if (Math.abs(a.top - b.top) >= lineHeight / 2) {
              problems.push({
                message: `"${number}" and "${match[3]}" tops differ by ${Math.round(Math.abs(a.top - b.top))}px (limit ${Math.round(lineHeight / 2)}px): they sit on different lines${zoomed ? " at 200% text size" : ""}`,
                element: parent?.tagName.toLowerCase() ?? "text",
              });
            }
          }
          return { pairs, problems };
        } finally {
          document.documentElement.style.fontSize = previousSize;
        }
      }, zoom);
    if (mode !== "page") {
      const result = await measure(false);
      if (result.pairs === 0) {
        return {
          status: "not-applicable",
          reason: "No number followed by a unit word in scope.",
        };
      }
      return asResult(result.problems);
    }
    const previous = page.viewportSize();
    // A media query can keep the pair together at 320px while it splits at the captured width.
    const captured = previous?.width === 320 ? undefined : await measure(false);
    await page.setViewportSize({ width: 320, height: previous?.height ?? 800 });
    try {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      let pairs = captured?.pairs ?? 0;
      const findings: Finding[] = captured?.problems ?? [];
      for (const zoom of [false, true]) {
        const result = await measure(zoom);
        pairs = Math.max(pairs, result.pairs);
        findings.push(...result.problems);
      }
      if (pairs === 0) {
        return {
          status: "not-applicable",
          reason: "No number followed by a unit word in scope.",
        };
      }
      return asResult(findings);
    } finally {
      if (previous) await page.setViewportSize(previous);
    }
  },
};

/** UI-207: a data table has real header cells, and bold body cells do not stand in for them. */
const fakeHeaderProbe: Probe = {
  id: "UI-207",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      const bold = (cell: Element) => {
        const weight = Number.parseInt(getComputedStyle(cell).fontWeight, 10);
        if (weight >= 600) return true;
        const text = (cell.textContent ?? "").trim();
        return (
          text.length > 0 &&
          Array.from(cell.children).some(
            (child) =>
              (child.textContent ?? "").trim() === text &&
              Number.parseInt(getComputedStyle(child).fontWeight, 10) >= 600,
          )
        );
      };
      for (const table of root.querySelectorAll("table")) {
        const role = table.getAttribute("role");
        if (role === "presentation" || role === "none") continue;
        if (table.querySelector("table")) continue;
        const rows = Array.from(table.rows);
        if (
          rows.length < 2 ||
          Math.max(...rows.map((row) => row.cells.length)) < 2
        )
          continue;
        examined += 1;
        if (
          !table.querySelector('th, [role="columnheader"], [role="rowheader"]')
        ) {
          findings.push({
            message:
              "table has no th elements (limit: at least one header cell per data table)",
            element: "table",
          });
        }
        // Any bold td in the first row or the first column stands in for a header cell (th cells are never counted).
        const firstRow = rows[0]?.cells ? Array.from(rows[0].cells) : [];
        const boldInRow = firstRow.filter(
          (cell) => cell.tagName === "TD" && bold(cell),
        );
        if (boldInRow.length > 0) {
          findings.push({
            message: `${boldInRow.length} bold td cell(s) (font-weight >= 600) in the first row act as column headers, e.g. "${(boldInRow[0]?.textContent ?? "").trim()}" (limit 0, use th)`,
            element: "tr",
          });
        }
        const boldInColumn = rows
          .slice(1)
          .map((row) => row.cells[0])
          .filter(
            (cell): cell is HTMLTableCellElement =>
              Boolean(cell) && cell?.tagName === "TD" && bold(cell as Element),
          );
        if (boldInColumn.length > 0) {
          findings.push({
            message: `${boldInColumn.length} bold td cell(s) (font-weight >= 600) in the first column act as row headers, e.g. "${(boldInColumn[0]?.textContent ?? "").trim()}" (limit 0, use th scope=row)`,
            element: "td",
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return { status: "not-applicable", reason: "No data table in scope." };
    }
    return asResult(outcome.findings);
  },
};

/** UI-208: each column header aligns the same way as its body cells. */
const headerAlignmentProbe: Probe = {
  id: "UI-208",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings: { message: string; element: string }[] = [];
      let examined = 0;
      const resolve = (cell: Element) => {
        const style = getComputedStyle(cell);
        const rtl = style.direction === "rtl";
        const value = style.textAlign.replace(/^-(webkit|moz|internal)-/, "");
        if (
          value === "start" ||
          value === "match-parent" ||
          value === "justify"
        )
          return rtl ? "right" : "left";
        if (value === "end") return rtl ? "left" : "right";
        return value;
      };
      // A header whose content is a flex or grid container is aligned by justify-content, not text-align.
      const laidOutByFlex = (cell: Element) =>
        Array.from(cell.children).some((child) =>
          /flex|grid/.test(getComputedStyle(child).display),
        ) || /flex|grid/.test(getComputedStyle(cell).display);
      for (const table of root.querySelectorAll("table")) {
        const role = table.getAttribute("role");
        if (role === "presentation" || role === "none") continue;
        if (table.querySelector("[colspan], [rowspan]")) continue;
        const headerRow = Array.from(table.rows).find((row) =>
          row.querySelector("th"),
        );
        if (!headerRow) continue;
        const bodyRows = Array.from(table.rows).filter(
          (row) => row !== headerRow && row.querySelector("td"),
        );
        Array.from(headerRow.cells).forEach((header, column) => {
          if (!(header.textContent ?? "").trim() || laidOutByFlex(header))
            return;
          const cells = bodyRows
            .map((row) => row.cells[column])
            .filter((cell): cell is HTMLTableCellElement =>
              Boolean(cell && (cell.textContent ?? "").trim()),
            );
          if (cells.length === 0) return;
          const alignments = new Set(cells.map((cell) => resolve(cell)));
          if (alignments.size !== 1) return;
          examined += 1;
          const bodyAlignment = [...alignments][0];
          const headerAlignment = resolve(header);
          if (headerAlignment !== bodyAlignment) {
            findings.push({
              message: `header "${(header.textContent ?? "").trim()}" is ${headerAlignment}-aligned but its body cells are ${bodyAlignment}-aligned`,
              element: "th",
            });
          }
        });
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason:
          "No table column with a header and uniformly aligned body cells.",
      };
    }
    return asResult(outcome.findings);
  },
};

/** A probe that cannot finish (a reload that failed, a page that went away) reports not-verified, never a pass or a throw. */
const guarded = (probe: Probe): Probe => ({
  ...probe,
  async run(context) {
    try {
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
  zeroAsMissingProbe,
  numericSortProbe,
  sortArrowProbe,
  maskedNumberProbe,
  negativeSignProbe,
  decimalHoursProbe,
  splitUnitProbe,
  fakeHeaderProbe,
  headerAlignmentProbe,
].map(guarded);
