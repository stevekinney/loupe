/**
 * ui-verify: capture the changed pages, record the evidence, take the agent's cold verdicts, and say whether the
 * work is ready to report as done. Compiled to plugins/loupe/scripts/ui-verify.mjs (Node.js 20+ or Bun).
 *
 *   capture    screenshots every page at each width and theme, runs the selected probes, writes record.json
 *   verdict    stamps one cold verdict for one capture into ledger.json
 *   reference  records that a reference (design, prototype, base capture) is about to be opened
 *   compare    lists every box that moved between a base record and a candidate record
 *   check      prints the report and exits 0 when ready, 1 when not
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Browser } from "playwright";
import pluginManifest from "../../plugins/loupe/.claude-plugin/plugin.json";
import {
  type BoxMap,
  collectBoxes,
  describeChange,
  diffBoxes,
} from "../verify/boxes";
import {
  type Cell,
  type Ledger,
  type Listener,
  type ProbeRun,
  type Theme,
  type VerificationRecord,
  assessReadiness,
  cellId,
  coverageGaps,
  emptyLedger,
  findWeakenedChecks,
  fullWidths,
  quickWidths,
  renderReport,
} from "../verify/record";
import {
  loadPlaywright,
  probeExitCode,
  runProbes,
  selectProbes,
} from "./run-probes";

const usage = `Usage: ui-verify <command> [options]

Commands:
  capture    --page <name>=<url> (repeat for each page and state) [--tier quick|full]
             [--widths 375,1280] [--themes light,dark] [--category <keys>] [--rules <ids>]
             [--base <git ref>] [--out <folder>]
  verdict    --record <folder> --cell <id> --result ok|problem --note "<one line>"
  reference  --record <folder> --path <what you are about to open>
  compare    --base <record folder> --candidate <record folder>
  check      --record <folder>

The record folder defaults to .loupe/verify/<time> and is printed by capture.`;

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
};

const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, "utf8")) as T;
const writeJson = (path: string, value: unknown) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** Which process listens on a local port, and which folder it runs from. */
function findListener(origin: string, checkout: string): Listener {
  const url = new URL(origin);
  if (!["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname))
    return {
      checked: false,
      reason: "the page is not served from this machine",
    };
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  const pid = run("lsof", [
    "-nP",
    `-iTCP:${port}`,
    "-sTCP:LISTEN",
    "-t",
  ])?.split("\n")[0];
  if (!pid)
    return {
      checked: false,
      reason: `no listener found on port ${port} with lsof`,
    };
  const directory =
    run("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"])
      ?.split("\n")
      .find((line) => line.startsWith("n"))
      ?.slice(1) ?? null;
  if (!directory)
    return {
      checked: false,
      reason: `could not read the working folder of process ${pid}`,
    };
  const inside = relative(checkout, directory);
  return {
    checked: true,
    pid: Number(pid),
    directory,
    inCheckout:
      inside === "" || (!inside.startsWith("..") && !inside.startsWith("/")),
  };
}

function parsePages(entries: string[]): { name: string; url: string }[] {
  return entries.map((entry) => {
    const split = entry.indexOf("=");
    if (split < 1) throw new Error(`--page needs <name>=<url>, got "${entry}"`);
    const name = entry.slice(0, split);
    if (!/^[\w.-]+$/.test(name))
      throw new Error(
        `page names use letters, digits, dots and dashes: "${name}"`,
      );
    return { name, url: entry.slice(split + 1) };
  });
}

async function captureCell(
  browser: Browser,
  folder: string,
  page: { name: string; url: string },
  width: number,
  theme: Theme,
): Promise<Cell> {
  const id = cellId(page.name, width, theme);
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
  });
  const tab = await context.newPage();
  const pageErrors: string[] = [];
  tab.on("pageerror", (error) =>
    pageErrors.push(error.message.split("\n")[0] ?? ""),
  );
  tab.on("console", (message) => {
    if (message.type() === "error")
      pageErrors.push(`console: ${message.text().split("\n")[0]}`);
  });
  try {
    const response = await tab.goto(page.url, { waitUntil: "load" });
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    // Wait until the DOM has been quiet for half a second; give up after five and say so.
    const settled = await tab
      .waitForFunction(
        () =>
          new Promise<boolean>((done) => {
            let timer = setTimeout(() => done(true), 500);
            new MutationObserver(() => {
              clearTimeout(timer);
              timer = setTimeout(() => done(true), 500);
            }).observe(document.documentElement, {
              subtree: true,
              childList: true,
              attributes: true,
              characterData: true,
            });
          }),
        undefined,
        { timeout: 5_000 },
      )
      .then(() => true)
      .catch(() => false);
    const image = await tab.screenshot({
      fullPage: true,
      animations: "disabled",
      caret: "hide",
    });
    const capture = join("captures", `${id}.png`);
    writeFileSync(join(folder, capture), image);
    const blank = await tab.evaluate(() => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(element).visibility !== "hidden"
        );
      };
      const hasText = (document.body.innerText ?? "").trim().length > 0;
      const hasMedia = [
        ...document.querySelectorAll("img, svg, canvas, video, picture"),
      ].some(visible);
      return !hasText && !hasMedia;
    });
    const { boxes, truncated } = await tab.evaluate(collectBoxes, 5_000);
    writeJson(join(folder, "boxes", `${id}.json`), { truncated, boxes });
    return {
      id,
      page: page.name,
      url: page.url,
      width,
      theme,
      capture,
      sha256: createHash("sha256").update(image).digest("hex"),
      status:
        response && page.url.startsWith("http") ? response.status() : null,
      blank,
      pageErrors,
      unsettled: !settled,
    };
  } finally {
    await context.close();
  }
}

async function capture(
  values: Record<string, string | string[] | boolean | undefined>,
): Promise<number> {
  const pages = parsePages((values.page as string[] | undefined) ?? []);
  if (pages.length === 0) {
    console.error("capture needs at least one --page <name>=<url>.");
    return 2;
  }
  const tier = values.tier === "full" ? "full" : "quick";
  const widths = values.widths
    ? String(values.widths).split(",").map(Number)
    : tier === "full"
      ? fullWidths
      : quickWidths;
  const themes = (
    values.themes
      ? String(values.themes)
      : tier === "full"
        ? "light,dark"
        : "light"
  )
    .split(",")
    .map((theme) => theme.trim()) as Theme[];
  if (
    widths.some((width) => !Number.isInteger(width) || width < 200) ||
    themes.some((theme) => theme !== "light" && theme !== "dark")
  ) {
    console.error(
      "--widths takes whole pixel widths of at least 200; --themes takes light and dark.",
    );
    return 2;
  }
  const rules = values.rules as string | undefined;
  const category = values.category as string | undefined;
  const probes = rules || category ? selectProbes(rules, category) : [];
  if ((rules || category) && probes.length === 0) {
    console.error(
      "No probes match those rules or categories. Run ui-probe --list to see them.",
    );
    return 2;
  }
  const checkout =
    run("git", ["rev-parse", "--show-toplevel"]) ?? process.cwd();
  const sha = run("git", ["rev-parse", "HEAD"]);
  const base = (values.base as string | undefined) ?? null;
  let weakenedChecks = null;
  if (base) {
    const diff = run("git", ["diff", "--unified=0", base]);
    if (diff === null) {
      console.error(
        `git diff ${base} failed; is ${base} a commit in this repository?`,
      );
      return 2;
    }
    weakenedChecks = findWeakenedChecks(diff);
  }
  const createdAt = new Date().toISOString();
  const folder = resolve(
    (values.out as string | undefined) ??
      join(
        ".loupe",
        "verify",
        createdAt.replaceAll(":", "-").replace(/\.\d+Z$/, "Z"),
      ),
  );
  mkdirSync(join(folder, "captures"), { recursive: true });
  mkdirSync(join(folder, "boxes"), { recursive: true });

  const origins = [
    ...new Set(
      pages
        .filter((page) => page.url.startsWith("http"))
        .map((page) => new URL(page.url).origin),
    ),
  ];
  const listeners = Object.fromEntries(
    origins.map((origin) => [origin, findListener(origin, checkout)]),
  );

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const cells: Cell[] = [];
  const probeRuns: ProbeRun[] = [];
  try {
    for (const page of pages)
      for (const theme of themes)
        for (const width of widths) {
          const cell = await captureCell(browser, folder, page, width, theme);
          cells.push(cell);
          console.error(`captured ${cell.id}`);
        }
    if (probes.length)
      for (const page of pages) {
        const rows = await runProbes(browser, page.url, probes, {
          scope: "body",
          width: 1280,
          height: 900,
        });
        probeRuns.push({
          page: page.name,
          url: page.url,
          width: 1280,
          exitCode: probeExitCode(rows),
          rows,
        });
        console.error(`probed ${page.name}: exit ${probeExitCode(rows)}`);
      }
    const record: VerificationRecord = {
      tool: `loupe ${pluginManifest.version}`,
      createdAt,
      commit: sha
        ? { sha, dirty: (run("git", ["status", "--porcelain"]) ?? "") !== "" }
        : null,
      checkout,
      base,
      environment: {
        platform: `${platform()} ${release()}`,
        architecture: arch(),
        runtime: process.versions.bun
          ? `Bun ${process.versions.bun}`
          : `Node.js ${process.versions.node}`,
        browser: `Chromium ${browser.version()} headless`,
        origins,
        listeners,
      },
      tier,
      cells,
      probes: probeRuns,
      weakenedChecks,
      notVerified: coverageGaps({
        widths,
        themes,
        probesSelected: probes.length > 0,
        base,
      }),
    };
    writeJson(join(folder, "record.json"), record);
    if (!existsSync(join(folder, "ledger.json")))
      writeJson(join(folder, "ledger.json"), emptyLedger());
  } finally {
    await browser.close();
  }
  console.log(folder);
  console.log(
    `\nCells to judge cold, one verdict each, before opening any reference:`,
  );
  for (const cell of cells)
    console.log(`  ${cell.id}  ${join(folder, cell.capture)}`);
  return 0;
}

function loadRecord(folder: string): {
  record: VerificationRecord;
  ledger: Ledger;
} {
  const recordPath = join(folder, "record.json");
  if (!existsSync(recordPath))
    throw new Error(`No record.json in ${folder}. Run capture first.`);
  const ledgerPath = join(folder, "ledger.json");
  return {
    record: readJson<VerificationRecord>(recordPath),
    ledger: existsSync(ledgerPath)
      ? readJson<Ledger>(ledgerPath)
      : emptyLedger(),
  };
}

function verdict(
  values: Record<string, string | string[] | boolean | undefined>,
): number {
  const folder = String(values.record ?? "");
  const { record, ledger } = loadRecord(folder);
  const cell = String(values.cell ?? "");
  const result = values.result;
  const note = String(values.note ?? "").trim();
  if (!record.cells.some((candidate) => candidate.id === cell)) {
    console.error(
      `No cell ${cell}. Cells: ${record.cells.map((candidate) => candidate.id).join(", ")}`,
    );
    return 2;
  }
  if (
    (result !== "ok" && result !== "problem") ||
    note === "" ||
    note.includes("\n")
  ) {
    console.error(
      "verdict needs --result ok|problem and a one-line --note saying what you saw.",
    );
    return 2;
  }
  ledger.verdicts[cell] = { result, note, at: new Date().toISOString() };
  writeJson(join(folder, "ledger.json"), ledger);
  const left = record.cells.filter(
    (candidate) => !ledger.verdicts[candidate.id],
  ).length;
  console.log(
    `${cell}: ${result}. ${left} cell${left === 1 ? "" : "s"} left to judge.`,
  );
  return 0;
}

function reference(
  values: Record<string, string | string[] | boolean | undefined>,
): number {
  const folder = String(values.record ?? "");
  const { record, ledger } = loadRecord(folder);
  const path = String(values.path ?? "").trim();
  if (!path) {
    console.error(
      "reference needs --path naming the design, prototype or base capture you are about to open.",
    );
    return 2;
  }
  const unjudged = record.cells
    .filter((cell) => !ledger.verdicts[cell.id])
    .map((cell) => cell.id);
  if (unjudged.length) {
    console.error(
      `Judge these cells cold before opening any reference: ${unjudged.join(", ")}`,
    );
    return 1;
  }
  ledger.references.push({ path, at: new Date().toISOString() });
  writeJson(join(folder, "ledger.json"), ledger);
  console.log(`Recorded. Open ${path} now.`);
  return 0;
}

function compare(
  values: Record<string, string | string[] | boolean | undefined>,
): number {
  const baseFolder = String(values.base ?? "");
  const candidateFolder = String(values.candidate ?? "");
  const base = loadRecord(baseFolder).record;
  const candidate = loadRecord(candidateFolder).record;
  const lines: string[] = [];
  for (const cell of candidate.cells) {
    const baseCell = base.cells.find((other) => other.id === cell.id);
    if (!baseCell) {
      lines.push(`- ${cell.id}: no base capture to compare with.`);
      continue;
    }
    if (baseCell.sha256 === cell.sha256) {
      lines.push(`- ${cell.id}: identical to the base.`);
      continue;
    }
    const read = (folder: string) =>
      readJson<{ boxes: BoxMap }>(join(folder, "boxes", `${cell.id}.json`))
        .boxes;
    const changes = diffBoxes(read(baseFolder), read(candidateFolder));
    lines.push(
      `- ${cell.id}: pixels differ; ${changes.length} box${changes.length === 1 ? "" : "es"} changed.`,
    );
    for (const change of changes.slice(0, 40))
      lines.push(`  - ${describeChange(change)}`);
    if (changes.length > 40)
      lines.push(`  - and ${changes.length - 40} more (see the box maps).`);
  }
  writeFileSync(
    join(candidateFolder, "comparison.md"),
    `${lines.join("\n")}\n`,
  );
  console.log(lines.join("\n"));
  return 0;
}

function check(
  values: Record<string, string | string[] | boolean | undefined>,
): number {
  const folder = String(values.record ?? "");
  const { record, ledger } = loadRecord(folder);
  const comparisonPath = join(folder, "comparison.md");
  const comparisons = existsSync(comparisonPath)
    ? readFileSync(comparisonPath, "utf8").trimEnd().split("\n")
    : [];
  const report = renderReport(record, ledger, comparisons);
  writeFileSync(join(folder, "report.md"), report);
  console.log(report);
  return assessReadiness(record, ledger).ready ? 0 : 1;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      page: { type: "string", multiple: true },
      tier: { type: "string" },
      widths: { type: "string" },
      themes: { type: "string" },
      category: { type: "string" },
      rules: { type: "string" },
      base: { type: "string" },
      out: { type: "string" },
      record: { type: "string" },
      cell: { type: "string" },
      result: { type: "string" },
      note: { type: "string" },
      path: { type: "string" },
      candidate: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (command === "--help" || values.help || !command) {
    console.log(usage);
    return command || values.help ? 0 : 2;
  }
  switch (command) {
    case "capture":
      return capture(values);
    case "verdict":
      return verdict(values);
    case "reference":
      return reference(values);
    case "compare":
      return compare(values);
    case "check":
      return check(values);
    default:
      console.error(usage);
      return 2;
  }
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
