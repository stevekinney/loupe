/**
 * ui-probe: run loupe's rendered-measurement and scripted-interaction checks against a page in a headless browser.
 * Compiled to plugins/loupe/scripts/ui-probe.mjs, which runs on Node.js 20+ or Bun and uses the project's own Playwright.
 *
 * Exit codes: 0 every check passed or did not apply, 1 at least one check failed, 2 nothing could run or some checks were not verified.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Browser, Page } from "playwright";
import { defects } from "../catalog/load";
import { allProbes } from "../probes/all";
import type { Probe, ProbeResult } from "../probes/types";

const usage = `Usage: ui-probe --url <url> [options]

Options:
  --url <url>          Page to check (http, https or file URL). Required unless --list.
  --rules <ids>        Comma-separated rule IDs, e.g. UI-001,UI-142
  --category <keys>    Comma-separated categories, e.g. forms,focus
  --scope <selector>   CSS selector to limit checks to one region (default: body)
  --width <px>         Viewport width (default 1280)
  --height <px>        Viewport height (default 900)
  --json               Print results as JSON
  --list               List the available rule IDs and exit
  --help               Show this help`;

type Row = {
  id: string;
  title: string;
  status: ProbeResult["status"];
  detail: string;
};

function loadPlaywright(): typeof import("playwright") {
  const requireFromProject = createRequire(join(process.cwd(), "package.json"));
  try {
    return requireFromProject("playwright");
  } catch {
    throw new Error(
      "ui-probe needs Playwright in this project. Install it with your package manager (for example `bun add -d playwright` or `npm install -D playwright`), then `npx playwright install chromium`.",
    );
  }
}

function selectProbes(rules?: string, category?: string): Probe[] {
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
  options: { scope: string; width: number; height: number },
): Promise<ProbeResult> {
  const page =
    probe.tier === "behavior"
      ? await browser.newPage({
          viewport: { width: options.width, height: options.height },
        })
      : shared;
  try {
    if (page !== shared) await page.goto(url, { waitUntil: "load" });
    const scope = page.locator(options.scope).first();
    if ((await scope.count()) === 0)
      return {
        status: "not-verified",
        reason: `no element matches ${options.scope}`,
      };
    return await probe.run({ page, scope, mode: "page" });
  } catch (error) {
    return {
      status: "not-verified",
      reason: `probe error: ${(error as Error).message.split("\n")[0]}`,
    };
  } finally {
    if (page !== shared) await page.close();
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      rules: { type: "string" },
      category: { type: "string" },
      scope: { type: "string", default: "body" },
      width: { type: "string", default: "1280" },
      height: { type: "string", default: "900" },
      json: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const probes = selectProbes(values.rules, values.category);
  if (values.list) {
    for (const probe of probes)
      console.log(
        `${probe.id}\t${probe.tier}\t${defects.find((defect) => defect.id === probe.id)?.title ?? ""}`,
      );
    return 0;
  }
  if (!values.url) {
    console.error(usage);
    return 2;
  }
  if (probes.length === 0) {
    console.error(
      "No probes match those rules or categories. Run with --list to see them.",
    );
    return 2;
  }
  const options = {
    scope: values.scope,
    width: Number(values.width),
    height: Number(values.height),
  };
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const rows: Row[] = [];
  try {
    const shared = await browser.newPage({
      viewport: { width: options.width, height: options.height },
    });
    await shared.goto(values.url, { waitUntil: "load" });
    for (const probe of probes) {
      const result = await runProbe(
        browser,
        shared,
        probe,
        values.url,
        options,
      );
      rows.push({
        id: probe.id,
        title: defects.find((defect) => defect.id === probe.id)?.title ?? "",
        status: result.status,
        detail: describe(result),
      });
    }
  } finally {
    await browser.close();
  }
  if (values.json) console.log(JSON.stringify(rows, null, 2));
  else
    for (const row of rows)
      console.log(
        `${row.status.padEnd(14)} ${row.id}  ${row.title}${row.detail ? `\n               ${row.detail}` : ""}`,
      );
  const counts = new Map<string, number>();
  for (const row of rows)
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  if (!values.json)
    console.log(
      `\n${rows.length} checks: ${[...counts]
        .map(([status, count]) => `${count} ${status}`)
        .join(", ")}`,
    );
  if (counts.get("fail")) return 1;
  if (counts.get("not-verified")) return 2;
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: Error) => {
    console.error(error.message);
    process.exitCode = 2;
  },
);
