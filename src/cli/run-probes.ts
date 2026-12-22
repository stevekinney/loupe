/**
 * The probe-running loop shared by ui-probe and ui-verify: load the project's Playwright, pick probes by rule or
 * category, and run them against one URL in an open browser.
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { categories, defects } from "../catalog/load";
import { allProbes } from "../probes/all";
import { rememberScroll } from "../probes/page-state";
import type { Probe, ProbeResult } from "../probes/types";
import { waitForExpectedState, waitForQuietDom, watchRequests } from "../verify/page-ready";
import { expandPanels, openablePanels, type Panel } from "../verify/panels";
import { type Step, runSteps } from "../verify/steps";

export type ProbeRow = {
  id: string;
  title: string;
  status: ProbeResult["status"];
  detail: string;
};

export type ProbeOptions = {
  scope: string;
  strictScope?: boolean;
  peers?: import("../probes/observations").Observations[];
  panels?: Panel[];
  width: number;
  height: number;
  colorScheme?: "light" | "dark";
  readySelector?: string;
  /** A canvas board has one width. Probes that resize the viewport to test other widths measure it at this one. */
  fixedWidth?: boolean;
  /** Run after each load, so probes measure the state the capture shows. */
  steps?: { action: string; step: Step }[];
  /** Hears about each closed panel that discovery left closed, and why. */
  leftClosed?: (note: string) => void;
};

/** Read the one executable taste override from the project's root, if it is unambiguous. */
function typeHierarchyLimit(): number | undefined {
  const cwd = process.cwd();
  let root = cwd;
  while (!existsSync(join(root, ".git")) && dirname(root) !== root) root = dirname(root);
  if (!existsSync(join(root, ".git"))) root = cwd;
  const path = join(root, "ui.rules.md");
  if (!existsSync(path)) return undefined;
  const lines: string[] = [];
  let fence: { marker: string; length: number } | undefined;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (mark) {
      const token = mark[1]!;
      if (!fence) fence = { marker: token[0]!, length: token.length };
      else if (token[0] === fence.marker && token.length >= fence.length) fence = undefined;
      continue;
    }
    if (!fence) lines.push(line);
  }
  const sections = lines.join("\n").split(/^## /m);
  const values = sections.filter(section => /^Values\s*(?:\n|$)/.test(section));
  if (values.length !== 1 || (values[0]!.match(/\bUI-024\b/g) ?? []).length !== 1) return undefined;
  const match = values[0]!.match(/^- UI-024, type hierarchy: at most ([1-9]\d*) distinct font-size and font-weight pairs on a page, not 6(?:\.[ \t]+[^\r\n]+|\.?)[ \t]*$/m);
  const limit = Number(match?.[1]);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
}

/** Rotations a fixed-width board refused, counted per page, so a probe that needed one is not passed. */
const refusedResizes = new WeakMap<Page, number>();

/**
 * A probe can open a context of its own (a first visit, another locale). On a board that context takes the board's
 * width, whatever width the probe asked for, until the returned function puts the browser back.
 */
function holdContextWidth(browser: Browser, page: Page): () => void {
  const target = browser as { newContext: Browser["newContext"]; newPage: Browser["newPage"] };
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  const held = () => page.viewportSize() ?? undefined;
  target.newContext = (contextOptions = {}) => newContext({ ...contextOptions, viewport: held() ?? contextOptions.viewport });
  target.newPage = (pageOptions = {}) => newPage({ ...pageOptions, viewport: held() ?? pageOptions.viewport });
  return () => {
    delete (target as Partial<typeof target>).newContext;
    delete (target as Partial<typeof target>).newPage;
  };
}

/** Loads the page and brings it to the named state; returns why it couldn't, or undefined when it did. */
async function reachState(page: Page, url: string, options: ProbeOptions, discover?: (panel: Panel) => void): Promise<string | undefined> {
  if (options.fixedWidth)
    page.setViewportSize = async (size) => {
      // A width sweep keeps the height and is measured at the board's own width, which the report says. A rotation
      // changes the height and flips portrait to landscape, a layout the board cannot show, so a probe that asked
      // for one has not tested it.
      const current = page.viewportSize();
      if (!current || (size.height !== current.height && size.width > size.height !== current.width > current.height))
        refusedResizes.set(page, (refusedResizes.get(page) ?? 0) + 1);
    };
  const watch = watchRequests(page);
  try {
    await page.goto(url, { waitUntil: "load" });
    if (options.steps?.length) {
      const failed = (await runSteps(page, options.steps)).find((outcome) => !outcome.ok);
      if (failed) return `step "${failed.action}" failed: ${failed.error ?? "no detail"}`;
    }
    if (options.readySelector && !(await waitForExpectedState(page, options.readySelector)))
      return `expected state never became visible (${options.readySelector})`;
    // A page that renders from a fetch is empty at load; read it once its requests are done and it has painted.
    await watch.settled();
    if (options.panels?.length || discover) {
      const scope = page.locator(options.scope);
      if (options.strictScope && await scope.count() !== 1)
        return `expected one scope ${options.scope} for the disclosure`;
      const { steps, root } = await expandPanels(page, scope.first(), options.panels ?? []);
      const failed = steps.find((step) => !step.ok);
      if (failed) return `step "${failed.action}" failed: ${failed.error}`;
      if (steps.length && !(await watch.settled())) return "The expanded panel did not settle.";
      // A panel can paint its heading before the fields shown in the screenshot have mounted.
      if (!(await waitForQuietDom(page))) return "The page kept changing while checking disclosures.";
      if (discover) {
        const { panels, leftClosed } = await openablePanels(root);
        for (const child of panels) discover(child);
        for (const note of leftClosed) options.leftClosed?.(note);
      }
    }
    return undefined;
  } finally {
    watch.stop();
  }
}

const titleOf = (id: string) =>
  defects.find((defect) => defect.id === id)?.title ?? "";

type Playwright = typeof import("playwright");

/**
 * Playwright as one folder can reach it: its own `playwright`, then the `playwright` that sits beside its
 * `@playwright/test` (a Bun or pnpm monorepo that depends only on `@playwright/test` keeps `playwright` in that
 * package's own store folder, out of the root's reach), then `playwright-core`.
 */
function resolveFrom(directory: string): Playwright | undefined {
  const requireFrom = createRequire(join(directory, "package.json"));
  const beside = (entry: string) => () =>
    createRequire(requireFrom.resolve(entry))("playwright");
  const attempts = [
    () => requireFrom("playwright"),
    beside("@playwright/test/package.json"),
    beside("@playwright/test"),
    () => requireFrom("playwright-core"),
  ];
  for (const attempt of attempts) {
    try {
      return attempt() as Playwright;
    } catch {
      // Not reachable from here; try the next place.
    }
  }
  return undefined;
}

/**
 * Playwright from the project being checked, never a copy bundled with the plugin. It looks in the working folder
 * first, then in each folder a local page is served from, since the checkout serving the page may be the one that
 * has Playwright installed.
 */
export function loadPlaywright(
  servedDirectories: string[] = [],
  projectDirectory = process.cwd(),
): Playwright {
  const searched = [...new Set([projectDirectory, ...servedDirectories])];
  for (const directory of searched) {
    const found = resolveFrom(directory);
    if (found) return found;
  }
  throw new Error(
    `loupe needs Playwright in this project. It looked for playwright, then playwright beside @playwright/test, then playwright-core, from: ${searched.join(", ")}. Install it with your package manager (for example \`bun add -d playwright\` or \`npm install -D playwright\`), then \`npx playwright install chromium\`.`,
  );
}

/** The category keys the catalog defines, in catalog order. */
export const categoryKeys = () => categories.map((category) => category.key);

/** Keys in a comma-separated `--category` value that no catalog category uses. */
export function unknownCategories(category?: string): string[] {
  const valid = categoryKeys();
  return (category?.split(",").map((key) => key.trim()) ?? []).filter((key) => !valid.includes(key));
}

/** The probes ui-verify runs when no category or rule is named: every rendered-measurement (dom tier) probe. */
export const defaultProbes = (): Probe[] => allProbes.filter((probe) => probe.tier === "dom");

export function selectProbes(rules?: string, category?: string): Probe[] {
  const ids = rules?.split(",").map((id) => id.trim().toUpperCase());
  const categories = category?.split(",").map((key) => key.trim());
  return allProbes.filter((probe) => {
    if (ids && !ids.includes(probe.id)) return false;
    if (
      categories &&
      !categories.includes(
        defects.find((defect) => defect.id === probe.id)?.category ?? "",
      )
    )
      return false;
    return true;
  });
}

function describe(result: ProbeResult): string {
  if (result.status === "fail")
    return result.findings
      .map(
        (finding) =>
          `${finding.element ? `${finding.element}: ` : ""}${finding.message}`,
      )
      .join("; ");
  if (result.status === "pass") return result.note ?? "";
  return result.reason;
}

async function runProbe(
  browser: Browser,
  shared: Page,
  probe: Probe,
  url: string,
  options: ProbeOptions,
  hierarchyLimit?: number,
): Promise<ProbeResult> {
  const page =
    probe.tier === "behavior"
      ? await browser.newPage({
          viewport: { width: options.width, height: options.height },
          colorScheme: options.colorScheme,
        })
      : shared;
  const release = options.fixedWidth ? holdContextWidth(browser, page) : undefined;
  try {
    if (page !== shared) {
      const unreached = await reachState(page, url, options);
      if (unreached) return { status: "not-verified", reason: unreached };
    }
    const matches = page.locator(options.scope);
    const count = await matches.count();
    if (count === 0)
      return {
        status: "not-verified",
        reason: `no element matches ${options.scope}`,
      };
    if (options.strictScope && count !== 1)
      return {
        status: "not-verified",
        reason: `scope ${options.scope} matched ${count} elements; expected one`,
      };
    const scope = matches.first();
    const before = refusedResizes.get(page) ?? 0;
    // The next rule reads the same page, so what this one brought into view goes back where it was.
    const restoreScroll = page === shared ? await rememberScroll(page) : undefined;
    let result: ProbeResult;
    try {
      result = await probe.run({ page, scope, mode: "page", peers: options.peers, stepped: Boolean(options.steps?.length || options.panels?.length), typeHierarchyLimit: hierarchyLimit });
    } finally {
      await restoreScroll?.().catch(() => undefined);
    }
    // A pass that depended on a rotation the board cannot take measured one layout twice, so it proves nothing.
    if (result.status === "pass" && (refusedResizes.get(page) ?? 0) > before)
      return {
        status: "not-verified",
        reason: `A canvas board has one width (${options.width} px). This check rotates the viewport or makes it short, so it could not run.`,
      };
    return result;
  } catch (error) {
    return {
      status: "not-verified",
      reason: `probe error: ${(error as Error).message.split("\n")[0]}`,
    };
  } finally {
    release?.();
    if (page !== shared) await page.close();
  }
}

// An open panel can be rebuilt at a breakpoint. Compare the visible state,
// not element identity. Never copy text entered in a form into the report.
async function openDisclosures(page: Page, options: ProbeOptions) {
  return page.locator(options.scope).first().locator(
    'details[open] > summary:first-of-type, button[aria-expanded="true"]',
  ).evaluateAll(elements => elements
    .filter(element => element.checkVisibility({ visibilityProperty: true }))
    .map(element => (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ")));
}

/** Runs each probe against `url` and returns one row per probe, in order. */
export async function runProbes(
  browser: Browser,
  url: string,
  probes: Probe[],
  options: ProbeOptions,
  discover?: (panel: Panel) => void,
): Promise<ProbeRow[]> {
  const shared = await browser.newPage({
    viewport: { width: options.width, height: options.height },
    colorScheme: options.colorScheme,
  });
  const rows: ProbeRow[] = [];
  const hierarchyLimit = probes.some(probe => probe.id === "UI-024") ? typeHierarchyLimit() : undefined;
  try {
    let missingState = await reachState(shared, url, options, discover);
    const watchState = options.panels?.length || options.steps?.length || options.readySelector;
    const expected = watchState && !missingState ? await openDisclosures(shared, options) : [];
    let restore = false;
    for (const probe of probes) {
      if (restore && probe.tier === "dom") {
        missingState = await reachState(shared, url, options);
        restore = false;
      }
      if (options.colorScheme && probe.tier !== "behavior") {
        await shared.emulateMedia({ colorScheme: options.colorScheme });
      }
      let result = missingState === undefined
        ? await runProbe(browser, shared, probe, url, options, hierarchyLimit)
        : ({ status: "not-verified", reason: missingState } satisfies ProbeResult);
      if (!missingState && watchState && probe.tier === "dom") {
        const visible = expected.length ? await openDisclosures(shared, options) : [];
        const lost = expected.find(label => {
          const match = visible.indexOf(label);
          if (match === -1) return true;
          visible.splice(match, 1);
          return false;
        });
        const absent = options.readySelector && !(await shared.locator(options.readySelector).first().isVisible());
        if (lost !== undefined || absent) {
          restore = true;
          const reason = `The requested state disappeared during measurement (${lost ?? options.readySelector}).`;
          if (result.status === "fail") result.findings.push({ message: reason });
          else result = { status: "not-verified", reason };
        }
      }
      rows.push({
        id: probe.id,
        title: titleOf(probe.id),
        status: result.status,
        detail: describe(result),
      });
    }
  } finally {
    await shared.close();
  }
  return rows;
}

/** Standalone output keeps one row per rule. An unmeasured panel can never mask a failure or become a pass. */
export async function runPageProbes(
  browser: Browser, url: string, probes: Probe[], options: ProbeOptions,
  /** Hears once about each panel that was not opened, and why. */
  onLeftClosed: (note: string) => void = () => undefined,
): Promise<ProbeRow[]> {
  const paths: Panel[][] = [[]];
  const results: ProbeRow[] = [];
  const closed = new Set<string>();
  const leftClosed = (note: string) => {
    if (closed.has(note)) return;
    closed.add(note);
    onLeftClosed(note);
  };
  /** The same toggles are left out in every state, so each note is worth saying once. */
  const notes: Set<string>[] = probes.map(() => new Set());
  const severity = { "not-applicable": 0, pass: 1, "not-verified": 2, fail: 3 };
  for (const panels of paths) {
    const rows = await runProbes(browser, url, probes, { ...options, panels, leftClosed },
      (child) => paths.push([...panels, child]));
    const state = panels.map((panel) => panel.label || `panel ${panel.index + 1}`).join(" / ");
    for (const [index, row] of rows.entries()) {
      const prior = results[index];
      if (row.status === "pass" && row.detail) {
        if (notes[index]!.has(row.detail)) row.detail = "";
        else notes[index]!.add(row.detail);
      }
      if (state && row.detail && severity[row.status] >= 1) row.detail = `${state}: ${row.detail}`;
      if (prior && severity[prior.status] >= 2 && severity[row.status] >= 2) {
        prior.detail += `; ${row.status}: ${row.detail}`;
        if (row.status === "fail") prior.status = "fail";
      } else if (!prior || severity[row.status] > severity[prior.status]) {
        // What an earlier pass had to leave out is still unmeasured.
        if (prior?.status === "pass" && prior.detail) row.detail = [row.detail, `pass: ${prior.detail}`].filter(Boolean).join("; ");
        results[index] = row;
      } else if (row.status === "pass" && row.detail) {
        prior.detail += `${prior.detail ? "; " : ""}${severity[prior.status] >= 2 ? "pass: " : ""}${row.detail}`;
      }
    }
  }
  return results;
}

/** 0 when nothing failed and everything ran, 1 when a rule failed, 2 when some rules were not verified. */
export function probeExitCode(rows: ProbeRow[]): 0 | 1 | 2 {
  if (rows.some((row) => row.status === "fail")) return 1;
  if (rows.some((row) => row.status === "not-verified")) return 2;
  return 0;
}

export { titleOf };
