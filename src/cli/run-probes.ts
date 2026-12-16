/**
 * The probe-running loop shared by ui-probe and ui-verify: load the project's Playwright, pick probes by rule or
 * category, and run them against one URL in an open browser.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { categories, defects } from "../catalog/load";
import { allProbes } from "../probes/all";
import type { Probe, ProbeResult } from "../probes/types";
import { waitForExpectedState, watchRequests } from "../verify/page-ready";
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
  /** Run after each load, so probes measure the state the capture shows. */
  steps?: { action: string; step: Step }[];
};

/** Loads the page and brings it to the named state; returns why it couldn't, or undefined when it did. */
async function reachState(page: Page, url: string, options: ProbeOptions): Promise<string | undefined> {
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
    return await probe.run({ page, scope, mode: "page", stepped: Boolean(options.steps?.length) });
  } catch (error) {
    return {
      status: "not-verified",
      reason: `probe error: ${(error as Error).message.split("\n")[0]}`,
    };
  } finally {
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
