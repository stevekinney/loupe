import { readFile } from "node:fs/promises";
import type { Locator, Page, Route } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

/**
 * Calls `fn(root, ...helpers)` inside the page with `locator`'s element as `root`, so probes can share small
 * helpers (functions passed to `evaluate` are serialized and must be self-contained).
 */
async function inScope<T>(
  page: Page,
  locator: Locator,
  fn: Function,
  ...helpers: Function[]
): Promise<T> {
  await locator.evaluate((element) =>
    element.setAttribute("data-loupe-root", ""),
  );
  try {
    return (await page.evaluate(
      `(${fn.toString()})(document.querySelector("[data-loupe-root]"), ${helpers.map((helper) => helper.toString()).join(", ")})`,
    )) as T;
  } finally {
    await locator
      .evaluate((element) => element.removeAttribute("data-loupe-root"))
      .catch(() => {});
  }
}

const verdict = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

type Column = {
  table: number;
  index: number;
  header: string;
  cells: { element: HTMLElement; text: string }[];
};

/**
 * Columns of table body cells that hold quantities: two or more numeric cells and nothing else but blanks and
 * missing-value placeholders. Identifier columns (IDs, ZIP and postal codes, phone numbers, years, codes, anything
 * with leading zeros) hold digits that are labels, not amounts, so they are left out.
 */
const numericColumns = (root: HTMLElement): Column[] => {
  const numeric = /^[−\-+(]?\s?[$€£¥]?\s?\.?\d[\d,.\s ]*\s?(%|[kKMB])?\)?$/;
  const placeholder = /^(—|–|-|n\/a|na|null|none|tbd|\?)$/i;
  const identifierHeader =
    /(^|[^a-z])(id|zip|postal|postcode|post code|phone|tel|fax|year|code|sku|ref|isbn|ssn)([^a-z]|$)|#/i;
  const grouped = /^[^\d]*\d{1,3}([\s ]\d{3})+([.,]\d+)?[^\d]*$/;
  const identifierCell = (text: string) =>
    /^[^\d]*0\d/.test(text) || (/\d[\s ]\d/.test(text) && !grouped.test(text));
  const columns: Column[] = [];
  [...root.querySelectorAll("table")].forEach((table, tableIndex) => {
    const rows = [...table.querySelectorAll("tr")].filter(
      (row) => row.querySelectorAll("td").length > 0,
    );
    const width = Math.max(0, ...rows.map((row) => row.children.length));
    for (let index = 0; index < width; index += 1) {
      const cells = rows
        .map((row) => row.children[index])
        .filter((cell): cell is HTMLElement => cell?.tagName === "TD")
        .map((element) => ({
          element,
          text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
        }));
      const values = cells.filter(
        (cell) => cell.text !== "" && !placeholder.test(cell.text),
      );
      const numbers = values.filter((cell) => numeric.test(cell.text));
      if (numbers.length < 2 || numbers.length !== values.length) continue;
      // A responsive table can stack the fields of each record on separate lines.
      // Only compare values that still share a row with another field.
      if (numbers.every(({ element }) => {
        const box = element.getBoundingClientRect();
        const peers = [...element.parentElement!.children].filter((peer) => peer !== element);
        return peers.length > 0 && peers.every((peer) => {
          const other = peer.getBoundingClientRect();
          return box.bottom <= other.top || other.bottom <= box.top;
        });
      })) continue;
      const headerRow = table.querySelector("tr");
      const header = (headerRow?.children[index]?.textContent ?? "").trim();
      if (identifierHeader.test(header)) continue;
      if (numbers.some((cell) => identifierCell(cell.text))) continue;
      columns.push({ table: tableIndex, index, header, cells: numbers });
    }
  });
  return columns;
};

const NUMERIC_COLUMN_SCOPE_MESSAGE = "No table column of numbers in scope.";

/** Applies the rendered-width test: the cell's digits as 1s against the same string as 0s in the cell's own font. */
const digitWidthDifference = (cell: HTMLElement, text: string): number => {
  const measure = (digit: string) => {
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;visibility:hidden;white-space:pre;display:inline-block";
    probe.textContent = text.replace(/\d/g, digit);
    cell.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };
  return Math.abs(measure("1") - measure("0"));
};

/** Waits two animation frames so layout driven by a resize has settled. */
const nextFrame = (page: Page): Promise<void> =>
  page
    .evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    .catch(() => {});

/**
 * Runs `work` at `size` and restores the viewport afterwards. A fixture stage has a fixed width of its own, so in
 * fixture mode the shared page is left alone and `work` runs at the current size.
 */
async function viewportAt<T>(
  page: Page,
  mode: "fixture" | "page",
  size: { width: number; height: number },
  work: () => Promise<T>,
): Promise<T> {
  if (mode === "fixture") return work();
  const original =
    page.viewportSize() ??
    (await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })));
  await page.setViewportSize(size);
  await nextFrame(page);
  try {
    return await work();
  } finally {
    await page.setViewportSize(original);
  }
}

/**
 * Rewrites every number in JSON responses to fetch and XHR requests while a probe runs, then removes the route.
 * `rewrite` returns the replacement body; `substitutions()` counts the responses it actually changed, so a page
 * that only fetched configuration or text is told apart from one whose numbers were replaced.
 */
async function withRewrittenData(
  page: Page,
  rewrite: (value: unknown) => unknown,
  work: (substitutions: () => number) => Promise<ProbeResult>,
): Promise<ProbeResult> {
  let count = 0;
  const handler = async (route: Route) => {
    const type = route.request().resourceType();
    if (type !== "fetch" && type !== "xhr") return route.continue();
    let response;
    try {
      response = await route.fetch();
    } catch {
      return route.continue();
    }
    const body = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return route.fulfill({ response, body });
    }
    const replaced = JSON.stringify(rewrite(parsed));
    if (replaced !== JSON.stringify(parsed)) count += 1;
    return route.fulfill({ response, body: replaced });
  };
  await page.route("**/*", handler);
  try {
    return await work(() => count);
  } finally {
    await page.unroute("**/*", handler);
  }
}

const textOf = (scope: Locator): Promise<string> =>
  scope.evaluate((root) => (root as HTMLElement).innerText);

export const probes: Probe[] = [
  {
    id: "UI-081",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const outcome = await inScope<{ message: string }[] | null>(
        page,
        scope,
        (
          root: HTMLElement,
          columnsOf: (root: HTMLElement) => Column[],
          widthGap: (cell: HTMLElement, text: string) => number,
        ) => {
          const columns = columnsOf(root);
          if (columns.length === 0) return null;
          const out: { message: string }[] = [];
          for (const column of columns)
            for (const cell of column.cells) {
              const align = getComputedStyle(cell.element).textAlign;
              if (align !== "right" && align !== "end")
                out.push({
                  message: `"${cell.text}" in column "${column.header}" has text-align ${align}, expected right`,
                });
              const gap = widthGap(cell.element, cell.text);
              if (gap > 0.5)
                out.push({
                  message: `"${cell.text}" in column "${column.header}": digits of 1 and 0 differ by ${gap.toFixed(2)}px, limit 0.5px (not tabular figures)`,
                });
            }
          return out;
        },
        numericColumns,
        digitWidthDifference,
      );
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: NUMERIC_COLUMN_SCOPE_MESSAGE,
        };
      return verdict(outcome);
    },
  },
  {
    id: "UI-082",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const outcome = await inScope<{ message: string }[] | null>(
        page,
        scope,
        (root: HTMLElement, columnsOf: (root: HTMLElement) => Column[]) => {
          const columns = columnsOf(root);
          if (columns.length === 0) return null;
          const fractionDigits = (text: string) => {
            const match = text.match(/\.(\d+)/);
            return match ? (match[1] ?? "").length : 0;
          };
          const unit =
            /[$€£¥%]|\(.+\)|\b(kg|g|lb|oz|km|m|cm|mm|mi|ms|s|min|h|hr|hrs|px|gb|mb|kb|tb|usd|eur|gbp|cad|aud|jpy|percent|pct|days|hours|minutes|seconds|bytes|points|pts)\b/i;
          const out: { message: string }[] = [];
          for (const column of columns) {
            const counts = new Set(
              column.cells.map((cell) => fractionDigits(cell.text)),
            );
            if (counts.size > 1)
              out.push({
                message: `column "${column.header}" mixes ${[...counts].sort().join(", ")} fraction digits`,
              });
            const fractional = [...counts].some((count) => count > 0);
            const everyCellHasUnit = column.cells.every((cell) =>
              /[$€£¥%]|[A-Za-z]/.test(cell.text),
            );
            if (fractional && !unit.test(column.header) && !everyCellHasUnit)
              out.push({
                message: `column "${column.header}" has decimal values but no unit or currency in the header or in every cell`,
              });
          }
          return out;
        },
        numericColumns,
      );
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: NUMERIC_COLUMN_SCOPE_MESSAGE,
        };
      return verdict(outcome);
    },
  },
  {
    id: "UI-083",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const text = await textOf(scope);
      // Both numeric parts at most 12, one separator used twice, not part of a longer chain of digits and
      // separators (an IP address, a version) and not introduced as a version.
      const ambiguous =
        /(?<![\d./-])(0?[1-9]|1[0-2])([/.-])(0?[1-9]|1[0-2])\2(\d{4}|\d{2})(?![\d]|[./-]\d)/g;
      const versionContext = /(\bv|\bver\.?|\bversion|\brelease|\brev)\s*$/i;
      const anyNumeric = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/;
      const spelled =
        /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{2,4}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4}\b/i;
      const matches = [...text.matchAll(ambiguous)].filter(
        (match) => !versionContext.test(text.slice(0, match.index)),
      );
      if (matches.length === 0 && !anyNumeric.test(text) && !spelled.test(text))
        return {
          status: "not-applicable",
          reason: "No dates in the visible text.",
        };
      return verdict(
        matches.map((match) => ({
          message: `"${match[0]}" is a numeric date whose first two parts are both 12 or less, so day and month can be swapped`,
        })),
      );
    },
  },
  {
    id: "UI-084",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const bodyCells = [...root.querySelectorAll<HTMLElement>("td")];
        if (bodyCells.length === 0) return null;
        const sides = ["Top", "Right", "Bottom", "Left"] as const;
        const transparent = (color: string) =>
          color === "transparent" ||
          /^rgba\([^)]*,\s*0\)$/.test(color) ||
          /\/\s*0(%|\.0+)?\s*\)$/.test(color);
        const visible = (style: CSSStyleDeclaration, side: string) => {
          const name = side.toLowerCase();
          return (
            parseFloat(style.getPropertyValue(`border-${name}-width`)) > 0 &&
            !["none", "hidden"].includes(
              style.getPropertyValue(`border-${name}-style`),
            ) &&
            !transparent(style.getPropertyValue(`border-${name}-color`))
          );
        };
        const out: { message: string }[] = [];
        const boxed = bodyCells.filter((cell) => {
          const style = getComputedStyle(cell);
          return sides.every((side) => visible(style, side));
        });
        if (boxed.length === bodyCells.length)
          out.push({
            message: `every one of ${bodyCells.length} body cells has a visible border on all four sides`,
          });
        let widest = 0;
        for (const element of root.querySelectorAll<HTMLElement>(
          "table, tr, th, td",
        )) {
          const style = getComputedStyle(element);
          for (const side of ["Top", "Bottom"]) {
            if (visible(style, side))
              widest = Math.max(
                widest,
                parseFloat(
                  style.getPropertyValue(`border-${side.toLowerCase()}-width`),
                ),
              );
          }
        }
        if (widest > 1)
          out.push({
            message: `a horizontal rule is ${widest}px wide, limit 1px`,
          });
        return out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No table body cells in scope.",
        };
      return verdict(outcome);
    },
  },
  {
    id: "UI-085",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const findings: Finding[] = [];
      let headers = 0;
      for (const width of [768, 320]) {
        const result = await viewportAt(
          page,
          mode,
          { width, height: 900 },
          async () =>
            await scope.evaluate((root) => {
              const found = [
                ...root.querySelectorAll<HTMLElement>(
                  "th, [role=columnheader]",
                ),
              ].filter((header) => header.getClientRects().length > 0);
              const out: { message: string }[] = [];
              for (const header of found) {
                const style = getComputedStyle(header);
                const name = (header.textContent ?? "").trim();
                if (header.scrollWidth > header.clientWidth + 1)
                  out.push({
                    message: `header "${name}": scrollWidth ${header.scrollWidth} > clientWidth ${header.clientWidth}`,
                  });
                if (
                  style.textOverflow === "ellipsis" &&
                  style.overflowX === "hidden"
                )
                  out.push({
                    message: `header "${name}" uses text-overflow ellipsis with overflow hidden`,
                  });
              }
              return { count: found.length, out };
            }),
        );
        headers = Math.max(headers, result.count);
        for (const finding of result.out)
          findings.push({
            message:
              mode === "page"
                ? `at ${width}px: ${finding.message}`
                : finding.message,
          });
      }
      if (headers === 0)
        return {
          status: "not-applicable",
          reason: "No visible table headers in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-086",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is static markup with no data request to route: the check replaces the numbers a page fetches with 1234567.891, 0.4567 and 1e21 and reloads, which a stage with hard-coded text cannot exercise.",
    },
    async run({ page, scope, mode }) {
      const values = [1234567.891, 0.4567, 1e21];
      let next = 0;
      const rewrite = (value: unknown): unknown => {
        if (typeof value === "number") return values[next++ % values.length];
        if (Array.isArray(value)) return value.map(rewrite);
        if (value && typeof value === "object")
          return Object.fromEntries(
            Object.entries(value).map(([key, inner]) => [key, rewrite(inner)]),
          );
        return value;
      };
      // Digit runs and exponents the page already shows with no data substituted (order numbers, phone numbers)
      // are not formatting defects of the substituted values.
      const baseline = mode === "page" ? await textOf(scope) : "";
      const known = new Set(baseline.match(/\d{7,}/g) ?? []);
      return withRewrittenData(page, rewrite, async (substitutions) => {
        if (mode === "page") {
          await page
            .reload({ waitUntil: "networkidle", timeout: 5000 })
            .catch(() => {});
          if (substitutions() === 0)
            return {
              status: "not-verified",
              reason:
                "The page made no JSON data request containing numbers to substitute into.",
            };
        }
        const text = await textOf(scope);
        const findings: Finding[] = [];
        const longRun = (text.match(/\d{7,}/g) ?? []).find(
          (run) => !known.has(run),
        );
        if (longRun)
          findings.push({
            message: `rendered text contains the run of ${longRun.length} digits "${longRun}", limit 6`,
          });
        const exponent = text.match(/\d[eE]\+\d+/);
        if (exponent)
          findings.push({
            message: `rendered text contains exponent notation "${exponent[0]}"`,
          });
        for (const raw of ["1234567.891", "0.4567"])
          if (text.includes(raw))
            findings.push({
              message: `rendered text contains the raw value ${raw}`,
            });
        return verdict(findings);
      });
    },
  },
  {
    id: "UI-087",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const numeric =
          /^[-+]?\s?[$€£¥]?\s?(\d[\d,]*\.?\d*|\.\d+)\s?(%|[kKMB])?$/;
        type Bar = { value: number; width: number; height: number };
        const groups = new Map<Element, Bar[]>();
        const add = (key: Element, bar: Bar) => {
          const list = groups.get(key) ?? [];
          list.push(bar);
          groups.set(key, list);
        };
        const numberIn = (raw: string | null | undefined) => {
          const match = (raw ?? "")
            .trim()
            .match(/^[^\d-]*(-?\d[\d,]*\.?\d*)\s*%?\s*$/);
          return match ? parseFloat((match[1] ?? "").replace(/,/g, "")) : NaN;
        };
        const labelAmong = (parent: Element, except: Element) =>
          [...parent.children]
            .filter((sibling) => sibling !== except)
            .map((sibling) => (sibling.textContent ?? "").trim())
            .find((text) => numeric.test(text));
        for (const element of root.querySelectorAll<HTMLElement | SVGElement>(
          "*",
        )) {
          const rect = element.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1) continue;
          const style = getComputedStyle(element);
          if (element instanceof SVGRectElement) {
            // An SVG bar is a rect with a fill, valued by an attribute, an aria-label or its <title>.
            const fill = style.fill;
            if (fill === "none" || /\/\s*0\)|^rgba\([^)]*,\s*0\)$/.test(fill))
              continue;
            const value = numberIn(
              element.getAttribute("data-value") ??
                element.getAttribute("aria-valuenow") ??
                element.getAttribute("aria-label") ??
                element.querySelector("title")?.textContent,
            );
            const svg = element.closest("svg");
            if (Number.isNaN(value) || !svg) continue;
            add(svg, {
              value: Math.abs(value),
              width: rect.width,
              height: rect.height,
            });
            continue;
          }
          if (element.children.length > 0 || (element.textContent ?? "").trim())
            continue;
          const filled =
            style.backgroundImage !== "none" ||
            !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)|transparent/.test(
              style.backgroundColor,
            );
          const parent = element.parentElement;
          if (!filled || !parent) continue;
          let raw: string | null | undefined =
            element.getAttribute("aria-valuenow") ??
            element.getAttribute("data-value") ??
            labelAmong(parent, element);
          let key: Element | null = parent.parentElement ?? parent;
          // A bar inside a track: the number sits beside the track, one level up.
          if ((raw === undefined || raw === null) && parent.parentElement) {
            raw = labelAmong(parent.parentElement, parent);
            key = parent.parentElement.parentElement ?? parent.parentElement;
          }
          if (raw === undefined || raw === null) continue;
          const value = parseFloat(String(raw).replace(/[^\d.+-]/g, ""));
          if (Number.isNaN(value)) continue;
          add(key, {
            value: Math.abs(value),
            width: rect.width,
            height: rect.height,
          });
        }
        let checked = 0;
        const out: { message: string }[] = [];
        for (const bars of groups.values()) {
          if (bars.length < 2) continue;
          const sameWidth = bars.every(
            (bar) => Math.abs(bar.width - (bars[0]?.width ?? 0)) <= 1,
          );
          const sameHeight = bars.every(
            (bar) => Math.abs(bar.height - (bars[0]?.height ?? 0)) <= 1,
          );
          if (sameWidth === sameHeight) continue;
          const lengthOf = (bar: Bar) => (sameWidth ? bar.height : bar.width);
          const tallest = bars.reduce((a, b) => (b.value > a.value ? b : a));
          if (tallest.value <= 0) continue;
          checked += 1;
          const ratio = lengthOf(tallest) / tallest.value;
          for (const bar of bars) {
            const expected = bar.value * ratio;
            if (Math.abs(lengthOf(bar) - expected) > 1)
              out.push({
                message: `bar for ${bar.value} is ${lengthOf(bar).toFixed(1)}px long, proportional to the tallest bar it would be ${expected.toFixed(1)}px (baseline is not zero)`,
              });
          }
        }
        return checked === 0 ? null : out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason:
            "No DOM or SVG bar chart with two or more valued bars in scope.",
        };
      return verdict(outcome);
    },
  },
  {
    id: "UI-088",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed control replaces the pie with a bar chart, so on that stage there is no pie or donut for the check to count and the probe correctly returns not-applicable instead of pass.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const charts: { name: string; slices: number }[] = [];
        for (const svg of root.querySelectorAll("svg")) {
          const box = svg.getBoundingClientRect();
          // An icon is not a chart: it is small, and its arcs are a few of many shapes.
          if (box.width < 48 || box.height < 48) continue;
          const paths = [...svg.querySelectorAll("path")];
          const arcs = paths.filter((path) =>
            /[Aa]\s*[\d.\-+]/.test(path.getAttribute("d") ?? ""),
          );
          const rings = [...svg.querySelectorAll("circle")].filter(
            (circle) =>
              (circle.getAttribute("stroke-dasharray") ??
                getComputedStyle(circle).strokeDasharray) !== "none" &&
              circle.hasAttribute("stroke-dasharray"),
          );
          const mostlyArcs = arcs.length >= paths.length * 0.5;
          const slices = Math.max(mostlyArcs ? arcs.length : 0, rings.length);
          if (slices >= 2) charts.push({ name: "svg chart", slices });
        }
        const split = (inner: string) => {
          let depth = 0;
          let current = "";
          const stops: string[] = [];
          for (const char of inner) {
            if (char === "(") depth += 1;
            if (char === ")") depth -= 1;
            if (char === "," && depth === 0) {
              stops.push(current.trim());
              current = "";
            } else current += char;
          }
          stops.push(current.trim());
          return stops.filter((stop) => !/^(from|at|in)\b/.test(stop));
        };
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          const image = getComputedStyle(element).backgroundImage;
          const start = image.indexOf("conic-gradient(");
          if (start < 0) continue;
          const open = image.indexOf("(", start);
          const stops = split(image.slice(open + 1, image.lastIndexOf(")")));
          const positions = (stop: string) =>
            stop.match(/-?[\d.]+(%|deg|turn|rad)/g) ?? [];
          // Pie slices are hard-edged: a stop that holds one color across a span, or begins where the last ended.
          // A smooth gradient (a color wheel, a spinner) has no slices.
          let hard = 0;
          let previousEnd: string | null = null;
          for (const stop of stops) {
            const marks = positions(stop);
            if (marks.length >= 2 || (marks[0] && marks[0] === previousEnd))
              hard += 1;
            previousEnd = marks[marks.length - 1] ?? null;
          }
          if (hard < 2) continue;
          const colors = new Set(
            stops.map(
              (stop) => stop.match(/^(rgba?\([^)]*\)|#[0-9a-f]+|[a-z]+)/i)?.[0],
            ),
          );
          charts.push({
            name: `conic-gradient ${element.tagName.toLowerCase()}`,
            slices: colors.size,
          });
        }
        return charts;
      });
      if (outcome.length === 0)
        return {
          status: "not-applicable",
          reason: "No pie or donut chart in scope.",
        };
      return verdict(
        outcome
          .filter((chart) => chart.slices > 5)
          .map((chart) => ({
            message: `${chart.name} has ${chart.slices} slices, limit 5`,
          })),
      );
    },
  },
  {
    id: "UI-089",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a hard-coded table: the check routes the page's data request to return a null, an empty string and a 0 in one column and compares the rendered cells, which static markup cannot do.",
    },
    async run({ page, scope, mode }) {
      // The three substituted rows are identified by a string field of their own, so the cells they render can be
      // found again after the reload.
      const markers: { kind: "null" | "empty" | "zero"; label: string }[] = [];
      const identify = (item: Record<string, unknown>, key: string) => {
        const entry = Object.entries(item).find(
          ([name, inner]) =>
            name !== key &&
            typeof inner === "string" &&
            inner.trim().length >= 2 &&
            !/^[\d\s.,$%-]+$/.test(inner),
        );
        return entry ? String(entry[1]).trim() : null;
      };
      let done = false;
      const rewrite = (value: unknown): unknown => {
        if (Array.isArray(value)) {
          const objects = value.filter(
            (item) => item && typeof item === "object" && !Array.isArray(item),
          ) as Record<string, unknown>[];
          const first = objects[0];
          // An identifier (id, rank, year, ...) is a label, not a quantity: substituting null into it would test the
          // wrong column, and a page that prints a missing id as blank is not what this rule is about.
          const identifierKey =
            /^(id|uid|uuid|key|index|rank|position|row|year|zip|postal|code|sku|ref)$|[_-]id$|[a-z]Id$/i;
          const numericKeys = first
            ? Object.keys(first).filter(
                (name) => typeof first[name] === "number",
              )
            : [];
          const key =
            numericKeys.find((name) => !identifierKey.test(name)) ??
            numericKeys[0];
          if (!done && objects.length >= 3 && key) {
            done = true;
            const copies = value.map((item) =>
              item && typeof item === "object" ? { ...item } : item,
            ) as Record<string, unknown>[];
            const kinds = ["null", "empty", "zero"] as const;
            const substitutes = [null, "", 0];
            kinds.forEach((kind, index) => {
              const copy = copies[index] as Record<string, unknown>;
              const label = identify(copy, key);
              copy[key] = substitutes[index];
              if (label) markers.push({ kind, label });
            });
            return copies;
          }
          return value.map(rewrite);
        }
        if (value && typeof value === "object")
          return Object.fromEntries(
            Object.entries(value).map(([name, inner]) => [
              name,
              rewrite(inner),
            ]),
          );
        return value;
      };
      const readRows = (): Promise<string[][]> =>
        scope.evaluate((root) =>
          [...root.querySelectorAll("tr")]
            .filter((row) => row.querySelector("td"))
            .map((row) =>
              [...row.querySelectorAll("td")].map((cell) =>
                (cell.textContent ?? "").trim(),
              ),
            ),
        );
      // Rows fetched after the load event (the usual case) are not on the page yet, so wait for the network to go
      // quiet before reading the unmodified table the substituted rows are compared with.
      if (mode === "page")
        await page
          .waitForLoadState("networkidle", { timeout: 3000 })
          .catch(() => {});
      const before = mode === "page" ? await readRows() : [];
      return withRewrittenData(page, rewrite, async (substitutions) => {
        if (mode === "page") {
          await page
            .reload({ waitUntil: "networkidle", timeout: 5000 })
            .catch(() => {});
        }
        const cells = await scope.evaluate((root) =>
          [...root.querySelectorAll<HTMLElement>("td")].map((cell) => ({
            text: (cell.textContent ?? "").trim(),
            hasContent: !!cell.querySelector("img, svg, input, button, select"),
          })),
        );
        if (cells.length === 0)
          return {
            status: "not-applicable",
            reason: "No table cells in scope.",
          };
        const findings: Finding[] = [];
        const blank = cells.filter(
          (cell) => cell.text === "" && !cell.hasContent,
        );
        if (blank.length > 0)
          findings.push({
            message: `${blank.length} of ${cells.length} cells have empty text, so a missing value is indistinguishable from zero`,
          });
        if (findings.length > 0) return verdict(findings);
        if (substitutions() === 0)
          return {
            status: "not-verified",
            reason:
              mode === "page"
                ? "The page made no JSON data request with a list of records to substitute null, empty and zero values into."
                : "A static stage makes no data request to route, so only the blank-cell check ran.",
          };
        const after = await readRows();
        // A zero may carry a currency sign, a percent sign or a unit word ("0", "$0.00", "0%", "0 units").
        const zeroPattern =
          /^[$€£¥]?\s?0([.,]0+)?\s?(%|[A-Za-z][A-Za-z./ ]{0,20})?$/;
        const located = new Map<string, string[]>();
        const baseline = new Map<string, string[]>();
        for (const { kind, label } of markers) {
          const row = after.find((cellsInRow) =>
            cellsInRow.some((text) => text === label),
          );
          const original = before.find((cellsInRow) =>
            cellsInRow.some((text) => text === label),
          );
          if (row && original) {
            located.set(kind, row);
            baseline.set(kind, original);
          }
        }
        // The substituted column is the one that changed in the located rows.
        const changed = new Map<number, number>();
        for (const [kind, row] of located)
          row.forEach((text, index) => {
            if (text !== baseline.get(kind)?.[index])
              changed.set(index, (changed.get(index) ?? 0) + 1);
          });
        const column = [...changed.entries()].sort(
          (a, b) => b[1] - a[1],
        )[0]?.[0];
        const rendered = (kind: string) =>
          column === undefined ? undefined : located.get(kind)?.[column];
        const zero = rendered("zero");
        const missing = (["null", "empty"] as const).filter(
          (kind) => rendered(kind) === undefined,
        );
        if (zero === undefined || missing.length === 2)
          return {
            status: "not-verified",
            reason:
              "The rows carrying the substituted null, empty and zero values could not be found again in the rendered table.",
          };
        if (!zeroPattern.test(zero))
          findings.push({
            message: `the numeric 0 rendered as "${zero}", expected a zero`,
          });
        for (const kind of ["null", "empty"] as const) {
          const text = rendered(kind);
          if (text === undefined) continue;
          if (text === "" || text === zero || zeroPattern.test(text))
            findings.push({
              message: `the ${kind === "null" ? "null" : "empty-string"} value rendered as "${text}", which is ${text === "" ? "blank" : "indistinguishable from the zero cell"}`,
            });
        }
        return verdict(findings);
      });
    },
  },
  {
    id: "UI-090",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's header is a static aria-sort attribute with nothing to click and no rows that re-sort, so the click, flip and row-order checks have nothing to drive.",
    },
    async run({ page, scope }) {
      const tables = scope.locator("table, [role=table], [role=grid]");
      const tableCount = await tables.count();
      const findings: Finding[] = [];
      let tested = 0;
      // A header is a sort control when it holds a button or a link that goes nowhere, carries an inline handler, or
      // shows a pointer cursor. Tag those so a header built from a plain th with a click handler is found too.
      await scope.evaluate((root) => {
        for (const header of root.querySelectorAll<HTMLElement>(
          "table th, [role=table] [role=columnheader], [role=grid] [role=columnheader]",
        )) {
          const inert = header.querySelector(
            "a:not([href]), a[href^='#'], a[href^='javascript:'], a[href='']",
          );
          if (
            inert ||
            header.hasAttribute("onclick") ||
            getComputedStyle(header).cursor === "pointer"
          )
            header.setAttribute("data-loupe-sortable", "");
        }
      });
      const read = (table: Locator, column: number) =>
        table.evaluate((element, index) => {
          const headers = [
            ...element.querySelectorAll<HTMLElement>("th, [role=columnheader]"),
          ];
          const rows = [...element.querySelectorAll("tbody tr, [role=row]")]
            .map((row) => row.children[index])
            .filter(Boolean)
            .map((cell) => (cell?.textContent ?? "").trim());
          const whole = [...element.querySelectorAll("tbody tr, [role=row]")]
            .map((row) => (row.textContent ?? "").trim())
            .join("|");
          return {
            sorts: headers.map((header) => header.getAttribute("aria-sort")),
            rows,
            whole,
          };
        }, column);
      const collator = new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: "base",
      });
      const keyOf = (text: string): number | string => {
        const date =
          /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text) ||
          /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(text)
            ? Date.parse(text)
            : Number.NaN;
        if (!Number.isNaN(date)) return date;
        if (
          /^[\s$€£¥+\-−(]*\d[\d,.\s]*\s?(%|[kKmMbB]|[a-zA-Z]{1,3})?\)?$/.test(
            text,
          )
        )
          return parseFloat(text.replace(/[^\d.\-−]/g, "").replace("−", "-"));
        return text;
      };
      const ordered = (rows: string[], direction: string): boolean => {
        const keys = rows.filter((row) => row !== "").map(keyOf);
        const numbers = keys.every((key) => typeof key === "number");
        for (let i = 1; i < keys.length; i += 1) {
          const a = keys[i - 1] as number | string;
          const b = keys[i] as number | string;
          const order =
            numbers && typeof a === "number" && typeof b === "number"
              ? a - b
              : collator.compare(String(a), String(b));
          if (direction === "ascending" ? order > 0 : order < 0) return false;
        }
        return true;
      };
      for (let t = 0; t < tableCount; t += 1) {
        const table = tables.nth(t);
        const sortable = table.locator(
          "th:has(button), th:has([role=button]), th[aria-sort], th[tabindex], th[data-loupe-sortable], [role=columnheader]:has(button), [role=columnheader][aria-sort], [role=columnheader][tabindex], [role=columnheader][data-loupe-sortable]",
        );
        const count = await sortable.count();
        for (let h = 0; h < Math.min(count, 4); h += 1) {
          const header = sortable.nth(h);
          const column = await header.evaluate((el) =>
            [...(el.parentElement?.children ?? [])].indexOf(el),
          );
          const target = header
            .locator(
              "button, [role=button], a:not([href]), a[href^='#'], a[href^='javascript:'], a[href='']",
            )
            .first();
          const clickable = (await target.count()) > 0 ? target : header;
          const states: string[] = [];
          let reordered = false;
          let previous = await read(table, column);
          for (let click = 0; click < 2; click += 1) {
            try {
              await clickable.click({ timeout: 1500 });
            } catch {
              break;
            }
            await page.waitForTimeout(150);
            const { sorts, rows, whole } = await read(table, column);
            const unchanged =
              whole === previous.whole &&
              JSON.stringify(sorts) === JSON.stringify(previous.sorts);
            if (whole !== previous.whole) reordered = true;
            previous = { sorts, rows, whole };
            const directed = sorts
              .map((sort, i) => ({ sort, i }))
              .filter(
                ({ sort }) => sort === "ascending" || sort === "descending",
              );
            // A header whose first click changes neither the rows nor any aria-sort is not a sort control (a help
            // button, a select-all box), so it is left alone.
            if (click === 0 && unchanged) break;
            const label = `table ${t + 1}, column ${column + 1}, click ${click + 1}`;
            if (directed.length !== 1) {
              findings.push({
                message: `${label}: ${directed.length} headers report an aria-sort direction, expected 1`,
              });
              break;
            }
            const direction = directed[0]?.sort ?? "";
            states.push(direction);
            if (!ordered(rows, direction))
              findings.push({
                message: `${label}: rows are not in ${direction} order`,
              });
          }
          if (states.length > 0 || reordered) tested += 1;
          if (states.length === 2 && states[0] === states[1])
            findings.push({
              message: `table ${t + 1}, column ${column + 1}: a second click kept aria-sort ${states[0]} instead of flipping`,
            });
        }
      }
      await scope
        .evaluate((root) => {
          for (const header of root.querySelectorAll("[data-loupe-sortable]"))
            header.removeAttribute("data-loupe-sortable");
        })
        .catch(() => {});
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No sortable column headers in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-211",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The heat strip's cells carry no data values (no attribute, label or text), so there is nothing to sort by value; the check needs each mark's fill paired with its number.",
    },
    async run({ page, scope }) {
      const outcome = await inScope<
        { out: { message: string }[] } | { diverging: true } | null
      >(
        page,
        scope,
        (
          root: HTMLElement,
          toRgba: (css: string) => { rgb: number[]; alpha: number } | null,
        ) => {
          const luminance = (css: string) => {
            const color = toRgba(css);
            if (!color || color.alpha === 0) return null;
            const lin = (v: number) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            };
            const [r, g, b] = color.rgb;
            return (
              0.2126 * lin(r ?? 0) + 0.7152 * lin(g ?? 0) + 0.0722 * lin(b ?? 0)
            );
          };
          const marks: {
            value: number;
            lum: number;
            width: number;
            height: number;
            fill: string;
          }[] = [];
          for (const element of root.querySelectorAll<HTMLElement | SVGElement>(
            "rect, path, td, i, div, span",
          )) {
            const raw =
              element.getAttribute("data-value") ??
              element.getAttribute("aria-valuenow") ??
              element.getAttribute("aria-label") ??
              element.querySelector("title")?.textContent ??
              element.getAttribute("title") ??
              (element.children.length === 0 ? element.textContent : null);
            // A value is a bare number, optionally with a percent sign or a unit word ("12", "43%", "12 tickets").
            const number = raw?.match(
              /^\s*[^\d-]*(-?\d[\d,]*\.?\d*)\s*%?\s*(?:[A-Za-z][A-Za-z ./]{0,24})?$/,
            );
            if (!number) continue;
            const style = getComputedStyle(element);
            const fill =
              element instanceof SVGElement && style.fill.startsWith("rgb")
                ? style.fill
                : style.backgroundColor;
            const lum = luminance(fill);
            const rect = element.getBoundingClientRect();
            if (lum === null || rect.width < 1 || rect.height < 1) continue;
            marks.push({
              value: parseFloat((number[1] ?? "0").replace(/,/g, "")),
              lum,
              width: rect.width,
              height: rect.height,
              fill,
            });
          }
          // A heatmap or scale is a set of same-sized marks in three or more distinct colors. Striped rows
          // (two colors) and badges of different sizes are not one. Cells of an auto-sized table differ a little in
          // width from column to column (one more digit), so widths may differ by up to 30%; heights may not.
          const first = marks[0];
          if (
            marks.length < 3 ||
            !first ||
            new Set(marks.map((mark) => mark.fill)).size < 3 ||
            new Set(marks.map((mark) => mark.value)).size < 3 ||
            !marks.every(
              (mark) =>
                Math.min(mark.width, first.width) /
                  Math.max(mark.width, first.width) >=
                  0.7 && Math.abs(mark.height - first.height) <= 1,
            )
          )
            return null;
          if (
            marks.some((mark) => mark.value < 0) &&
            marks.some((mark) => mark.value > 0)
          )
            return { diverging: true };
          marks.sort((a, b) => a.value - b.value);
          const out: { message: string }[] = [];
          let direction = 0;
          for (let i = 1; i < marks.length; i += 1) {
            const a = marks[i - 1];
            const b = marks[i];
            if (!a || !b) continue;
            const delta = b.lum - a.lum;
            if (Math.abs(delta) <= 0.01) continue;
            const sign = delta > 0 ? 1 : -1;
            if (direction === 0) direction = sign;
            else if (sign !== direction)
              out.push({
                message: `luminance reverses between values ${a.value} and ${b.value} (${a.lum.toFixed(3)} to ${b.lum.toFixed(3)}), limit 0.01`,
              });
          }
          return { out };
        },
        (css: string): { rgb: number[]; alpha: number } | null => {
          const context = document
            .createElement("canvas")
            .getContext("2d", { willReadFrequently: true });
          if (!context) return null;
          context.canvas.width = context.canvas.height = 1;
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = css;
          context.fillRect(0, 0, 1, 1);
          const data = context.getImageData(0, 0, 1, 1).data;
          return {
            rgb: [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0],
            alpha: (data[3] ?? 0) / 255,
          };
        },
      );
      if (outcome === null)
        return {
          status: "not-applicable",
          reason:
            "No heatmap or scale of three or more same-sized marks in distinct colors that each carry a data value.",
        };
      if ("diverging" in outcome)
        return {
          status: "not-verified",
          reason:
            "The values run both below and above zero, which a diverging scale handles with luminance rising away from the middle; that needs a human eye.",
        };
      return verdict(outcome.out);
    },
  },
  {
    id: "UI-212",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen shows the exported spreadsheet as a pictured table: there is no export control to trigger, no download to save and no file bytes to parse.",
    },
    async run({ page, scope }) {
      const control = scope
        .locator("button, a, [role=button]")
        .filter({ hasText: /export|download|csv/i })
        .first();
      if ((await control.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No export or download control in scope.",
        };
      let download;
      try {
        [download] = await Promise.all([
          page.waitForEvent("download", { timeout: 4000 }),
          control.click({ timeout: 1500 }),
        ]);
      } catch {
        return {
          status: "not-verified",
          reason: "Activating the control produced no download within 4000ms.",
        };
      }
      const name = download.suggestedFilename();
      if (!/\.(csv|tsv|txt)$/i.test(name))
        return {
          status: "not-verified",
          reason: `The download ${name} is not a delimited text file this probe can parse (XLSX needs a zip reader).`,
        };
      const path = await download.path();
      const text = path ? await readFile(path, "utf8") : "";
      // A CSV exported for a locale that writes decimals with a comma separates its fields with semicolons.
      const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
      const count = (character: string) => firstLine.split(character).length;
      const delimiter = name.toLowerCase().endsWith(".tsv")
        ? "\t"
        : ([";", "\t"].find((candidate) => count(candidate) > count(",")) ??
          ",");
      // Quoting a field does not stop a spreadsheet reading it as a number, so quotes are removed before the
      // field is judged. Only an Excel text-forcing value such as ="02139" survives as text.
      const rows: string[][] = [];
      let row: string[] = [];
      let field = "";
      let quoted = false;
      for (let index = 0; index < text.length; index += 1) {
        const char = text[index] as string;
        if (quoted) {
          if (char === '"' && text[index + 1] === '"') {
            field += '"';
            index += 1;
          } else if (char === '"') quoted = false;
          else field += char;
        } else if (char === '"' && field === "") quoted = true;
        else if (char === delimiter) {
          row.push(field);
          field = "";
        } else if (char === "\n" || char === "\r") {
          if (char === "\r" && text[index + 1] === "\n") index += 1;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else field += char;
      }
      if (field !== "" || row.length > 0) {
        row.push(field);
        rows.push(row);
      }
      const findings: Finding[] = [];
      for (const [number, fields] of rows.entries())
        for (const raw of fields) {
          const value = raw.trim();
          if (/^0\d+$/.test(value))
            findings.push({
              message: `row ${number + 1}: ${value} is a bare number with leading zeros, which a spreadsheet will strip`,
            });
          else if (/^\d{12,}$/.test(value) || /^\d(\.\d+)?E\+\d+$/i.test(value))
            findings.push({
              message: `row ${number + 1}: ${value} is a bare long number, which a spreadsheet shows in scientific notation`,
            });
        }
      return verdict(findings);
    },
  },
  {
    id: "UI-213",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws printed pages as pictured boxes inside the screen layout: print-media emulation and PDF generation apply to a whole document, not to one stage.",
    },
    async run({ page, scope, mode }) {
      if (mode === "fixture")
        return {
          status: "not-applicable",
          reason: "Print emulation applies to whole pages, not to a stage.",
        };
      // The rule is about pages made to be printed. A page with a print control, print styles, or a receipt-like
      // heading is one; a marketing page nobody prints is not.
      const printable = await scope.evaluate((root) => {
        const headings = [
          document.title,
          ...[...root.querySelectorAll("h1, h2")].map(
            (heading) => heading.textContent ?? "",
          ),
        ].join(" ");
        if (
          /\b(invoice|receipt|statement|order confirmation|itinerary|boarding pass|e-?ticket|payslip|voucher)\b/i.test(
            headings,
          )
        )
          return true;
        const control = [
          ...root.querySelectorAll("button, a, [role=button]"),
        ].some(
          (el) =>
            /\bprint\b/i.test(el.textContent ?? "") ||
            /print\(/.test(el.getAttribute("onclick") ?? ""),
        );
        if (control) return true;
        for (const sheet of document.styleSheets) {
          try {
            for (const rule of sheet.cssRules)
              if (
                rule instanceof CSSMediaRule &&
                /print/.test(rule.media.mediaText)
              )
                return true;
          } catch {
            // A cross-origin stylesheet cannot be read.
          }
        }
        return false;
      });
      if (!printable)
        return {
          status: "not-applicable",
          reason:
            "Not a page made to be printed: no print control, no print styles and no receipt or invoice heading.",
        };
      await page.emulateMedia({ media: "print" });
      try {
        const outcome = await scope.evaluate((root) => {
          // Not displayed means not rendered, which also covers a nav inside a hidden wrapper.
          const hidden = (element: Element) =>
            element.getClientRects().length === 0;
          const chrome = [
            ...root.querySelectorAll(
              'nav, [role=navigation], [role=banner], header:not(article header, aside header, main header, nav header, section header), [role=dialog], [role=alertdialog], [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="chat-widget" i], [class*="chat-widget" i], [class*="chatbot" i], [class*="intercom" i], [id*="intercom" i], [class*="launcher" i]',
            ),
          ].filter((element) => !element.closest("[hidden]"));
          const out: { message: string }[] = [];
          for (const element of chrome)
            if (!hidden(element))
              out.push({
                message: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""} is still displayed under print media`,
              });
          const main = root.querySelector<HTMLElement>(
            "main, [role=main], article",
          );
          if (main) {
            const top = main.getBoundingClientRect().top + scrollY;
            if (top >= 1056)
              out.push({
                message: `main content starts ${Math.round(top)}px down, beyond the first Letter page (1056px)`,
              });
          }
          return { out, checked: chrome.length + (main ? 1 : 0) };
        });
        if (outcome.checked === 0)
          return {
            status: "not-applicable",
            reason: "No navigation, overlay or main content to check.",
          };
        return verdict(outcome.out);
      } finally {
        await page.emulateMedia({ media: null });
      }
    },
  },
];
