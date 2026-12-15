/**
 * The probe-running loop shared by ui-probe and ui-verify: load the project's Playwright, pick probes by rule or
 * category, and run them against one URL in an open browser.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { defects } from "../catalog/load";
import { allProbes } from "../probes/all";
import type { Probe, ProbeResult } from "../probes/types";
import { waitForExpectedState } from "../verify/page-ready";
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
  width: number;
  height: number;
  colorScheme?: "light" | "dark";
  readySelector?: string;
  /** A canvas board has one width. Probes that resize the viewport to test other widths measure it at this one. */
  fixedWidth?: boolean;
  /** Run after each load, so probes measure the state the capture shows. */
  steps?: { action: string; step: Step }[];
};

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
async function reachState(page: Page, url: string, options: ProbeOptions): Promise<string | undefined> {
  if (options.fixedWidth)
    page.setViewportSize = async (size) => {
      // A width sweep keeps the height and is measured at the board's own width, which the report says. A rotation
      // changes the height and flips portrait to landscape, a layout the board cannot show, so a probe that asked
      // for one has not tested it.
      const current = page.viewportSize();
      if (!current || (size.height !== current.height && size.width > size.height !== current.width > current.height))
        refusedResizes.set(page, (refusedResizes.get(page) ?? 0) + 1);
    };
  await page.goto(url, { waitUntil: "load" });
  if (options.steps?.length) {
    const failed = (await runSteps(page, options.steps)).find((outcome) => !outcome.ok);
    if (failed) return `step "${failed.action}" failed: ${failed.error ?? "no detail"}`;
  }
  if (options.readySelector && !(await waitForExpectedState(page, options.readySelector)))
    return `expected state never became visible (${options.readySelector})`;
  return undefined;
}

const titleOf = (id: string) =>
  defects.find((defect) => defect.id === id)?.title ?? "";

/** Playwright from the project being checked, never a copy bundled with the plugin. */
export function loadPlaywright(): typeof import("playwright") {
  const requireFromProject = createRequire(join(process.cwd(), "package.json"));
  try {
    return requireFromProject("playwright");
  } catch {
    throw new Error(
      "loupe needs Playwright in this project. Install it with your package manager (for example `bun add -d playwright` or `npm install -D playwright`), then `npx playwright install chromium`.",
    );
  }
}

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
  if (result.status === "pass") return "";
  return result.reason;
}

async function runProbe(
  browser: Browser,
  shared: Page,
  probe: Probe,
  url: string,
  options: ProbeOptions,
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
    const result = await probe.run({ page, scope, mode: "page", stepped: Boolean(options.steps?.length) });
    // A pass that depended on a rotation the board cannot take measured one layout twice, so it proves nothing.
    if (result.status === "pass" && (refusedResizes.get(page) ?? 0) > before)
      return {
        status: "not-verified",
        reason: `A canvas board has one width (${options.width} px). This check rotates the viewport, so it could not run.`,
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

/** Runs each probe against `url` and returns one row per probe, in order. */
export async function runProbes(
  browser: Browser,
  url: string,
  probes: Probe[],
  options: ProbeOptions,
): Promise<ProbeRow[]> {
  const shared = await browser.newPage({
    viewport: { width: options.width, height: options.height },
    colorScheme: options.colorScheme,
  });
  const rows: ProbeRow[] = [];
  try {
    const missingState = await reachState(shared, url, options);
    for (const probe of probes) {
      if (options.colorScheme && probe.tier !== "behavior") {
        await shared.emulateMedia({ colorScheme: options.colorScheme });
      }
      const result = missingState === undefined
        ? await runProbe(browser, shared, probe, url, options)
        : ({ status: "not-verified", reason: missingState } satisfies ProbeResult);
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

/** 0 when nothing failed and everything ran, 1 when a rule failed, 2 when some rules were not verified. */
export function probeExitCode(rows: ProbeRow[]): 0 | 1 | 2 {
  if (rows.some((row) => row.status === "fail")) return 1;
  if (rows.some((row) => row.status === "not-verified")) return 2;
  return 0;
}

export { titleOf };
