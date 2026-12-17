/**
 * ui-probe: run loupe's rendered-measurement and scripted-interaction checks against a page in a headless browser.
 * Compiled to plugins/loupe/scripts/ui-probe.mjs, which runs on Node.js 20+ or Bun and uses the project's own Playwright.
 *
 * Exit codes: 0 every check passed or did not apply, 1 at least one check failed, 2 nothing could run or some checks were not verified.
 */
import { parseArgs } from "node:util";
import {
  loadPlaywright,
  probeExitCode,
  runProbes,
  selectProbes,
  titleOf,
} from "./run-probes";

const usage = `Usage: ui-probe --url <url> [options]

Options:
  --url <url>          Page to check (http, https or file URL). Required unless --list.
  --rules <ids>        Comma-separated rule IDs, e.g. UI-001,UI-142
  --category <keys>    Comma-separated categories, e.g. forms,focus
  --scope <selector>   CSS selector to limit checks to one region (default: body)
  --ready <selector>   Wait for this page state before running checks
  --width <px>         Viewport width (default 1280)
  --height <px>        Viewport height (default 900)
  --touch              Emulate a touch device (pointer: coarse); touch-only rules such as UI-125 run only with it
  --json               Print results as JSON
  --list               List the available rule IDs and exit
  --help               Show this help`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      rules: { type: "string" },
      category: { type: "string" },
      scope: { type: "string", default: "body" },
      ready: { type: "string" },
      width: { type: "string", default: "1280" },
      height: { type: "string", default: "900" },
      json: { type: "boolean", default: false },
      touch: { type: "boolean", default: false },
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
      console.log(`${probe.id}\t${probe.tier}\t${titleOf(probe.id)}`);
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
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  let rows;
  try {
    rows = await runProbes(browser, values.url, probes, {
      scope: values.scope,
      ...(values.ready === undefined ? {} : { readySelector: values.ready }),
      width: Number(values.width),
      height: Number(values.height),
      touch: values.touch,
    });
  } finally {
    await browser.close();
  }
  if (values.json) console.log(JSON.stringify(rows, null, 2));
  else {
    for (const row of rows)
      console.log(
        `${row.status.padEnd(14)} ${row.id}  ${row.title}${row.detail ? `\n               ${row.detail}` : ""}`,
      );
    const counts = new Map<string, number>();
    for (const row of rows)
      counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    console.log(
      `\n${rows.length} checks: ${[...counts]
        .map(([status, count]) => `${count} ${status}`)
        .join(", ")}`,
    );
  }
  return probeExitCode(rows);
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
