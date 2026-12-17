/**
 * ui-verify: capture the changed pages, record the evidence, take the agent's cold verdicts, and say whether the
 * work is ready to report as done. Compiled to plugins/loupe/scripts/ui-verify.mjs (Node.js 20+ or Bun).
 *
 *   capture    screenshots every page at each width and theme, runs the selected probes, writes record.json
 *   verdict    stamps one cold verdict for one capture into ledger.json
 *   reference  records that a reference (design, prototype, base capture) is about to be opened
 *   compare    lists every box that moved between a base record and a candidate record
 *   check      prints the report and exits 0 when ready, 1 when not
 *   decisions  validates ui.decisions.json and prints the entries a judge needs
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { arch, platform, release } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { captureCell, captureHeight } from "../verify/capture-cell";
import { parseBoards, serveBoards } from "../verify/canvas-boards";
import pluginManifest from "../../plugins/loupe/.claude-plugin/plugin.json";
import { type BoxMap, describeChange, diffBoxes } from "../verify/boxes";
import {
  type Cell,
  type Ledger,
  type Listener,
  type ProbeRun,
  type Theme,
  type VerificationRecord,
  assessReadiness,
  coverageGaps,
  emptyLedger,
  findWeakenedChecks,
  defaultTouchBelow,
  fullWidths,
  quickWidths,
  renderReport,
} from "../verify/record";
import {
  type Decision,
  formatDecisions,
  validateDecisions,
} from "../verify/decisions";
import { parseSteps } from "../verify/steps";
import {
  categoryKeys,
  defaultProbes,
  loadPlaywright,
  probeExitCode,
  runProbes,
  selectProbes,
  unknownCategories,
} from "./run-probes";

const usage = `Usage: ui-verify <command> [options]

Commands:
  capture    --page <name>=<url> (repeat for each page and state) [--tier quick|full]
             [--widths 375,1280] [--themes light,dark] [--touch-below 600] (cells this wide or narrower emulate a
             touch device, so pointer: coarse and hover: none match; 0 turns it off) [--category <keys>] [--rules <ids>]
             (with neither, every rendered-measurement probe runs) [--scrollbars] (keep the browser's scrollbars, which
             headless Chromium hides, so a persistent scrollbar cue can be seen)
             [--step <page>=<action>] (repeat; a page's steps run in order before its capture)
             [--ready <page>=<selector>] [--probe-scope <page>=<selector>]
             [--require-probe <page>=<ids>] (repeat per page)
             [--same-frame <page>,<page>,...] (repeat per group of pages that must share a main column)
             [--base <git ref>] [--out <folder>] [--decisions <ui.decisions.json>] (check defaults to it)
             [--board <file>.dc.html@<width>] (repeat per Claude Design canvas board; its own width is its only width)
             [--board-root <folder>] (the design's folder, default .) [--runtime <support.js>]
  verdict    --record <folder> --cell <id> --result ok|problem --note "<one line>"
  reference  --record <folder> --path <what you are about to open>
  compare    --base <record folder> --candidate <record folder>
  check      --record <folder> [--revision <full commit SHA>] [--require-probe <page>=<ids>]
             [--probe-scope <page>=<selector>] [--decisions <ui.decisions.json>]
  decisions  --file <ui.decisions.json> [--record <folder>] (validate, then print the recorded decisions;
             with --record, only those that apply to its pages)

Steps put a page into a state its URL can't reach. Each is one action:
  click:<selector>  hover:<selector>  focus:<selector>  wait:<selector>
  fill:<selector>=<value>  press:<key>  scroll:top|<selector>
Give the same URL a second --page name for each state, and its own steps.

A page taller than the viewport is also written as viewport-height slices. Read the slices, not only the
full-page image: a tall image is scaled down when a model reads it.

A canvas board has no URL of its own. --board serves --board-root on a loopback port and captures each board at
its own width, with its own runtime and styles. The canvas host's support.js is not in the design's files, so
pass --runtime <a copy of it> unless the folder holds one. Boards take --step, --ready, --rules and --category
under the board's name, such as --step NarrowBrainDump=click:button.

The record folder defaults to .loupe/verify/<time> and is printed by capture.`;

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
};

const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, "utf8")) as T;
const writeJson = (path: string, value: unknown) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** The git checkout a folder is in and its commit, or null when it is not in one. */
function checkoutAt(directory: string): { root: string; sha: string } | null {
  const root = run("git", ["-C", directory, "rev-parse", "--show-toplevel"]);
  const sha = root ? run("git", ["-C", directory, "rev-parse", "HEAD"]) : null;
  return root && sha ? { root, sha } : null;
}

const within = (checkout: string, directory: string) => {
  const inside = relative(checkout, directory);
  return inside === "" || (!inside.startsWith("..") && !inside.startsWith("/"));
};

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
  const served = checkoutAt(directory);
  return {
    checked: true,
    pid: Number(pid),
    directory,
    inCheckout: within(checkout, directory),
    checkout: served?.root ?? null,
    commit: served?.sha ?? null,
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

function pageOptions(
  entries: string[],
  option: string,
  pageNames: string[],
): Map<string, string> {
  const parsed = new Map<string, string>();
  for (const entry of entries) {
    const split = entry.indexOf("=");
    const name = entry.slice(0, split);
    const value = entry.slice(split + 1).trim();
    if (split < 1 || !pageNames.includes(name) || !value || parsed.has(name))
      throw new Error(
        `--${option} needs <page>=<value> once per named page, got "${entry}"`,
      );
    parsed.set(name, value);
  }
  return parsed;
}

function parseRequiredProbes(
  entries: string[],
  names: string[],
): Map<string, string[]> {
  const required = new Map<string, string[]>();
  for (const [page, value] of pageOptions(entries, "require-probe", names)) {
    const ids = [
      ...new Set(value.split(",").map((id) => id.trim().toUpperCase())),
    ];
    if (selectProbes(ids.join(",")).length !== ids.length)
      throw new Error(
        `--require-probe ${page} names an unknown or non-runnable probe. Run ui-probe --list.`,
      );
    required.set(page, ids);
  }
  return required;
}

async function capture(
  values: Record<string, string | string[] | boolean | undefined>,
): Promise<number> {
  const pages = parsePages((values.page as string[] | undefined) ?? []);
  const boards = parseBoards((values.board as string[] | undefined) ?? []);
  if (pages.length === 0 && boards.length === 0) {
    console.error(
      "capture needs at least one --page <name>=<url> or --board <file>.dc.html@<width>.",
    );
    return 2;
  }
  const decisionsPath =
    values.decisions === undefined
      ? undefined
      : resolve(String(values.decisions));
  if (decisionsPath) readDecisions(decisionsPath);
  const boardWidths = new Map(
    boards.map((board) => [board.name, board.widths]),
  );
  for (const board of boards)
    pages.push({ name: board.name, url: `board:${board.file}` });
  const names = pages.map((page) => page.name);
  if (new Set(names).size !== names.length)
    throw new Error("Each --page needs a distinct name.");
  const ready = pageOptions(
    (values.ready as string[] | undefined) ?? [],
    "ready",
    names,
  );
  const steps = parseSteps((values.step as string[] | undefined) ?? [], names);
  const probeScopes = pageOptions(
    (values["probe-scope"] as string[] | undefined) ?? [],
    "probe-scope",
    names,
  );
  const requiredProbes = parseRequiredProbes(
    (values["require-probe"] as string[] | undefined) ?? [],
    names,
  );
  const sameFrame = ((values["same-frame"] as string[] | undefined) ?? []).map(
    (entry) =>
      entry
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
  );
  for (const group of sameFrame) {
    const unknown = group.filter((name) => !names.includes(name));
    if (group.length < 2 || unknown.length) {
      console.error(
        unknown.length
          ? `--same-frame names pages that were not captured: ${unknown.join(", ")}.`
          : "--same-frame needs at least two page names, separated by commas.",
      );
      return 2;
    }
  }
  const boardsOnly =
    boards.length > 0 && pages.every((page) => boardWidths.has(page.name));
  const boardRoot = (values["board-root"] as string | undefined) ?? ".";
  const tier = values.tier === "full" ? "full" : "quick";
  const widths = values.widths
    ? String(values.widths).split(",").map(Number)
    : tier === "full"
      ? fullWidths
      : quickWidths;
  const touchBelow =
    values["touch-below"] === undefined
      ? defaultTouchBelow
      : Number(values["touch-below"]);
  if (!Number.isInteger(touchBelow) || touchBelow < 0) {
    console.error(
      "--touch-below needs a whole number of pixels, or 0 to turn it off.",
    );
    return 2;
  }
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
  const unknown = unknownCategories(category);
  if (unknown.length) {
    console.error(
      `Unknown category ${unknown.map((key) => `"${key}"`).join(", ")}. Valid categories: ${categoryKeys().join(", ")}.`,
    );
    return 2;
  }
  // With no selection, run every rendered-measurement probe: a capture that measures nothing reads as clean.
  const defaultSelection = !rules && !category;
  const probes = defaultSelection
    ? defaultProbes()
    : selectProbes(rules, category);
  if (probes.length === 0) {
    console.error(
      "No probes match those rules or categories. Run ui-probe --list to see them.",
    );
    return 2;
  }
  const workingCheckout = run("git", ["rev-parse", "--show-toplevel"]);
  let checkout = workingCheckout ?? process.cwd();
  let sha = run("git", ["rev-parse", "HEAD"]);
  let initialStatus = run("git", ["status", "--porcelain"]);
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
      join(".loupe", "verify", createdAt.replaceAll(":", "-")),
  );
  mkdirSync(folder, { recursive: true });
  if (readdirSync(folder).length !== 0) {
    console.error(
      "Choose a new or empty output folder. Each capture needs its own record and verdicts.",
    );
    return 2;
  }
  mkdirSync(join(folder, "captures"));
  mkdirSync(join(folder, "boxes"));

  const origins = [
    ...new Set(
      pages
        .filter(
          (page) => page.url.startsWith("http") && !boardWidths.has(page.name),
        )
        .map((page) => new URL(page.url).origin),
    ),
  ];
  const listeners: Record<string, Listener> = Object.fromEntries(
    origins.map((origin) => [origin, findListener(origin, checkout)]),
  );

  let boardServer: Awaited<ReturnType<typeof serveBoards>> | undefined;
  if (boards.length) {
    boardServer = await serveBoards(
      boardRoot,
      values.runtime as string | undefined,
    );
    for (const page of pages)
      if (page.url.startsWith("board:")) {
        const file = page.url.slice("board:".length);
        if (!existsSync(resolve(boardRoot, file))) {
          await boardServer.close();
          throw new Error(`Board ${file} is not in ${boardRoot}.`);
        }
        page.url = `${boardServer.origin}/${file.split("/").map(encodeURIComponent).join("/")}`;
      }
    origins.push(boardServer.origin);
    listeners[boardServer.origin] = {
      checked: false,
      reason:
        "the board files are served by this capture itself, from --board-root",
    };
  }
  // A page served from a local checkout may be served by the checkout that has Playwright installed.
  const servedDirectories = Object.values(listeners).flatMap((listener) =>
    listener.checked ? [listener.directory] : [],
  );
  // Run from a folder that is not a git checkout, the record is about the checkout that serves the page.
  const servedCheckout = Object.values(listeners).find(
    (listener) => listener.checked && listener.checkout && listener.commit,
  );
  if (
    !workingCheckout &&
    servedCheckout?.checked &&
    servedCheckout.checkout &&
    servedCheckout.commit
  ) {
    checkout = servedCheckout.checkout;
    sha = servedCheckout.commit;
    initialStatus = run("git", ["-C", checkout, "status", "--porcelain"]);
    for (const listener of Object.values(listeners))
      if (listener.checked)
        listener.inCheckout = within(checkout, listener.directory);
  }
  const cells: Cell[] = [];
  const probeRuns: ProbeRun[] = [];
  let closeBrowser: (() => Promise<void>) | undefined;
  try {
    // Loading Playwright and launching the browser are inside the try, so a failure still closes the board server.
    const { chromium } = loadPlaywright(servedDirectories);
    // Headless Chromium hides scrollbars by default. A page that draws a persistent bar as the cue that its content
    // scrolls (a code block's long lines) shows nothing to judge, so --scrollbars keeps the real ones.
    const browser = await chromium.launch({
      headless: true,
      ...(values.scrollbars
        ? { ignoreDefaultArgs: ["--hide-scrollbars"] }
        : {}),
    });
    closeBrowser = () => browser.close();
    for (const page of pages)
      for (const theme of themes)
        for (const width of boardWidths.get(page.name) ?? widths) {
          const cell = await captureCell(
            browser,
            folder,
            {
              ...page,
              readySelector: ready.get(page.name),
              steps: steps.get(page.name),
            },
            width,
            theme,
            width <= touchBelow,
          );
          cells.push(cell);
          console.error(`captured ${cell.id}`);
        }
    for (const cell of cells) {
      const required = requiredProbes.get(cell.page);
      const selected =
        required === undefined
          ? probes
          : [
              ...new Map(
                [...probes, ...selectProbes(required.join(","))].map(
                  (probe) => [probe.id, probe],
                ),
              ).values(),
            ];
      if (!selected.length) continue;
      const declaredScope = probeScopes.get(cell.page);
      const scope = declaredScope ?? "body";
      const rows = await runProbes(browser, cell.url, selected, {
        scope,
        strictScope: declaredScope !== undefined,
        width: cell.width,
        height: captureHeight,
        colorScheme: cell.theme,
        readySelector: ready.get(cell.page),
        steps: steps.get(cell.page),
        fixedWidth: boardWidths.has(cell.page),
        touch: cell.touchRequested === true,
      });
      const exitCode = probeExitCode(rows);
      probeRuns.push({
        cell: cell.id,
        page: cell.page,
        url: cell.url,
        width: cell.width,
        theme: cell.theme,
        scope,
        exitCode,
        rows,
      });
      console.error(`probed ${cell.id}: exit ${exitCode}`);
    }
    const record: VerificationRecord = {
      tool: `loupe ${pluginManifest.version}`,
      createdAt,
      commit: sha
        ? {
            sha,
            dirty:
              initialStatus !== "" ||
              run("git", ["-C", checkout, "rev-parse", "HEAD"]) !== sha ||
              run("git", ["-C", checkout, "status", "--porcelain"]) !== "",
          }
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
      requiredProbes: Object.fromEntries(requiredProbes),
      probeScopes: Object.fromEntries(probeScopes),
      ...(sameFrame.length ? { sameFrame } : {}),
      ...(decisionsPath ? { decisions: decisionsPath } : {}),
      touchBelow,
      weakenedChecks,
      notVerified: coverageGaps({
        widths: boardsOnly ? [] : widths,
        boardsOnly,
        themes,
        probesSelected: probeRuns.length > 0,
        defaultProbes: defaultSelection,
        base,
        steppedPages: [...steps.keys()],
      }),
    };
    writeJson(join(folder, "record.json"), record);
    writeJson(join(folder, "ledger.json"), emptyLedger());
  } finally {
    await closeBrowser?.();
    await boardServer?.close();
  }
  console.log(folder);
  console.log(
    `\nCells to judge cold, one verdict each, before opening any reference:`,
  );
  for (const cell of cells) {
    console.log(`  ${cell.id}  ${join(folder, cell.capture)}`);
    for (const slice of cell.slices ?? [])
      console.log(
        `    slice at ${slice.top} px  ${join(folder, slice.capture)}`,
      );
    for (const step of cell.steps ?? [])
      if (!step.ok)
        console.log(`    step failed: ${step.action}: ${step.error}`);
  }
  if (cells.some((cell) => cell.slices?.length))
    console.log(
      `\nRead every slice of a cell before its verdict. The full-page image shows the layout; the slices show the detail.`,
    );
  return 0;
}

/** Reads and validates a decisions file; throws a message naming the file and every problem. */
function readDecisions(path: string): Decision[] {
  if (!existsSync(path)) throw new Error(`No decisions file at ${path}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  const result = validateDecisions(parsed);
  if (!result.ok)
    throw new Error(
      `${path} is not a valid decisions file:\n${result.problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
  return result.file.decisions;
}

function decisionsCommand(
  values: Record<string, string | string[] | boolean | undefined>,
): number {
  const folder =
    values.record === undefined ? undefined : String(values.record);
  const record = folder ? loadRecord(folder).record : undefined;
  const file = values.file ?? record?.decisions;
  if (file === undefined) {
    console.error(
      "decisions needs --file <path> (or a --record that was captured with --decisions).",
    );
    return 2;
  }
  const decisions = readDecisions(resolve(String(file)));
  console.log(
    formatDecisions(
      decisions,
      record ? [...new Set(record.cells.map((cell) => cell.page))] : undefined,
    ),
  );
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
  const revision = values.revision;
  if (
    revision !== undefined &&
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(revision))
  ) {
    console.error("--revision needs a full commit SHA.");
    return 2;
  }
  const { record, ledger } = loadRecord(folder);
  const required = new Map(Object.entries(record.requiredProbes ?? {}));
  const additional = parseRequiredProbes(
    (values["require-probe"] as string[] | undefined) ?? [],
    record.cells.map((cell) => cell.page),
  );
  for (const [page, ids] of additional)
    required.set(page, [...new Set([...(required.get(page) ?? []), ...ids])]);
  record.requiredProbes = Object.fromEntries(required);
  const decisionsPath = values.decisions ?? record.decisions;
  const decisions =
    decisionsPath === undefined
      ? undefined
      : readDecisions(resolve(String(decisionsPath)));
  const readiness = assessReadiness(record, ledger, { decisions });
  const expectedScopes = pageOptions(
    (values["probe-scope"] as string[] | undefined) ?? [],
    "probe-scope",
    record.cells.map((cell) => cell.page),
  );
  for (const [page, scope] of expectedScopes) {
    const declared = record.probeScopes?.[page];
    if (declared !== scope)
      readiness.blockers.push(
        `${page}: expected probe scope ${scope}; capture declared ${declared ?? "none"}.`,
      );
  }
  if (revision !== undefined && record.commit?.sha !== revision) {
    readiness.blockers.push(
      `Captured revision ${record.commit?.sha ?? "unknown"} differs from expected revision ${revision}.`,
    );
  } else if (revision !== undefined && record.commit?.dirty) {
    readiness.blockers.push(
      "Capture again from a clean checkout at a stable revision for an exact-revision report.",
    );
  }
  for (const cell of record.cells) {
    const expected = join("captures", `${cell.id}.png`);
    if (!/^[\w.@-]+$/.test(cell.id) || cell.capture !== expected) {
      readiness.blockers.push(`${cell.id}: invalid capture path.`);
      continue;
    }
    const path = join(folder, expected);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      readiness.blockers.push(`${cell.id}: capture is missing.`);
    } else if (
      createHash("sha256").update(readFileSync(path)).digest("hex") !==
      cell.sha256
    ) {
      readiness.blockers.push(
        `${cell.id}: capture changed after it was recorded.`,
      );
    }
    for (const [index, slice] of (cell.slices ?? []).entries()) {
      const slicePath = join(
        "captures",
        `${cell.id}.slice-${String(index + 1).padStart(2, "0")}.png`,
      );
      const file = join(folder, slicePath);
      if (
        slice.capture !== slicePath ||
        !statSync(file, { throwIfNoEntry: false })?.isFile()
      )
        readiness.blockers.push(`${cell.id}: slice ${index + 1} is missing.`);
      else if (
        createHash("sha256").update(readFileSync(file)).digest("hex") !==
        slice.sha256
      )
        readiness.blockers.push(
          `${cell.id}: slice ${index + 1} changed after it was recorded.`,
        );
    }
  }
  readiness.ready = readiness.blockers.length === 0;
  const comparisonPath = join(folder, "comparison.md");
  const comparisons = existsSync(comparisonPath)
    ? readFileSync(comparisonPath, "utf8").trimEnd().split("\n")
    : [];
  const report = renderReport(record, readiness, ledger, comparisons);
  writeFileSync(join(folder, "report.md"), report);
  console.log(report);
  return readiness.ready ? 0 : 1;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      page: { type: "string", multiple: true },
      board: { type: "string", multiple: true },
      "board-root": { type: "string" },
      runtime: { type: "string" },
      tier: { type: "string" },
      widths: { type: "string" },
      themes: { type: "string" },
      category: { type: "string" },
      rules: { type: "string" },
      ready: { type: "string", multiple: true },
      step: { type: "string", multiple: true },
      "probe-scope": { type: "string", multiple: true },
      "require-probe": { type: "string", multiple: true },
      "same-frame": { type: "string", multiple: true },
      base: { type: "string" },
      out: { type: "string" },
      record: { type: "string" },
      cell: { type: "string" },
      result: { type: "string" },
      note: { type: "string" },
      path: { type: "string" },
      candidate: { type: "string" },
      revision: { type: "string" },
      decisions: { type: "string" },
      "touch-below": { type: "string" },
      scrollbars: { type: "boolean", default: false },
      file: { type: "string" },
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
    case "decisions":
      return decisionsCommand(values);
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
