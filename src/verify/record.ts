/**
 * The verification record ui-verify writes and checks. The capture command writes `record.json` from what it
 * measured; the agent's cold verdicts go into `ledger.json` only through the `verdict` command, which stamps them.
 * Nothing here touches the file system, so every rule about readiness is testable on plain objects.
 */
import type { ProbeRow } from "../cli/run-probes";
import { touchOnlyRules } from "../probes/touch-only";
import type { Finding } from "../probes/types";
import { type Decision, findDecision, reviewIsDue } from "./decisions";
import type { StepOutcome } from "./steps";

export type Theme = "light" | "dark";

/** One viewport-height piece of a page taller than the viewport, read at the size it was rendered. */
export type Slice = {
  /** Path of the slice PNG, relative to the record folder. */
  capture: string;
  /** Distance of the slice's top edge from the top of the page, in CSS pixels. */
  top: number;
  sha256: string;
};

export type Cell = {
  /** `<page>@<width>-<theme>`, e.g. `settings@375-light`. */
  id: string;
  page: string;
  url: string;
  width: number;
  theme: Theme;
  /** Path of the PNG, relative to the record folder: the full page, or the viewport when a modal was open. */
  capture: string;
  sha256: string;
  /** HTTP status of the main document, or null for file URLs. */
  status: number | null;
  /** No visible text and no visible image, SVG, canvas or video. */
  blank: boolean;
  /** Uncaught exceptions and console errors seen while loading. */
  pageErrors: string[];
  /** The DOM was still changing when the capture was taken. */
  unsettled: boolean;
  /** The named page state had to appear before this capture. */
  readiness?: { selector: string; visible: boolean };
  /** The scripted steps that put the page into this state, each with whether it ran. */
  steps?: StepOutcome[];
  /** A modal was open, so the capture is the viewport and not the full page. */
  viewportOnly?: boolean;
  /** Viewport-height pieces of the capture, present when the page is taller than the viewport. */
  slices?: Slice[];
  /** The page ran past the last slice written. */
  slicesTruncated?: boolean;
  /** The page's main column: the widest block that starts where its main heading starts. Absent without a heading. */
  column?: Column;
  /** The browser matched `(pointer: coarse)` here, so this cell shows what a phone shows. Absent when not asked for. */
  touch?: boolean;
  /** Touch emulation was asked for. With `touch` false, the browser did not match a coarse pointer. */
  touchRequested?: boolean;
};

/** Left and right edges of a page's main column in CSS pixels, and the heading it was found from. */
export type Column = { left: number; right: number; heading: string };

export type Listener =
  | {
      checked: true;
      pid: number;
      directory: string;
      inCheckout: boolean;
      /** The git checkout the serving folder is in, and its commit; null when it is not in one. Absent in older records. */
      checkout?: string | null;
      commit?: string | null;
    }
  | { checked: false; reason: string };

export type ProbeRun = {
  cell?: string;
  theme?: Theme;
  scope?: string;
  page: string;
  url: string;
  width: number;
  exitCode: 0 | 1 | 2;
  rows: ProbeRow[];
};

export type WeakenedCheck = { file: string; line: string };

export type VerificationRecord = {
  tool: string;
  createdAt: string;
  commit: { sha: string; dirty: boolean } | null;
  checkout: string;
  base: string | null;
  environment: {
    platform: string;
    architecture: string;
    runtime: string;
    browser: string;
    origins: string[];
    listeners: Record<string, Listener>;
  };
  tier: "quick" | "full";
  cells: Cell[];
  probes: ProbeRun[];
  /** These probes must pass in every capture cell for their named page. */
  requiredProbes?: Record<string, string[]>;
  /** Each named page's declared CSS selector for the region to probe. */
  probeScopes?: Record<string, string>;
  /** Cells this wide or narrower were captured as a touch device. 0 means none were. */
  touchBelow?: number;
  /** Absolute path of the decisions file capture was given, so `check` can default to it. */
  decisions?: string;
  /** Groups of pages that must place their main column at the same edges at each width and theme. */
  sameFrame?: string[][];
  /** Added lines that skip, focus, or silence a check, from `git diff <base>`. Null when no base was given. */
  weakenedChecks: WeakenedCheck[] | null;
  notVerified: string[];
};

export type Verdict = {
  result: "ok" | "problem";
  note: string;
  at: string;
};

export type Ledger = {
  verdicts: Record<string, Verdict>;
  references: { path: string; at: string }[];
};

export const emptyLedger = (): Ledger => ({ verdicts: {}, references: [] });

/** Cells this wide or narrower emulate a touch device unless capture is told otherwise. */
export const defaultTouchBelow = 600;

/**
 * What touch emulation left unverified: touch-only rules in a record with no touch cell, a cell where the browser
 * did not match a coarse pointer after all, and each step a touch cell could not apply.
 */
export function touchGaps(record: VerificationRecord): string[] {
  const gaps: string[] = [];
  const ran = record.probes.some((run) =>
    run.rows.some((row) => touchOnlyRules.includes(row.id)),
  );
  if (ran && !record.cells.some((cell) => cell.touch))
    gaps.push(
      `Touch-only rules (${touchOnlyRules.join(", ")}) were not exercised: no cell emulated a touch device. Capture a phone width, or raise --touch-below.`,
    );
  for (const cell of record.cells) {
    if (cell.touchRequested && !cell.touch)
      gaps.push(
        `${cell.id}: touch emulation was requested but the browser did not match (pointer: coarse), so this cell is not a touch cell.`,
      );
    for (const step of cell.steps ?? [])
      if (step.skipped)
        gaps.push(
          `${cell.id}: step "${step.action}" was not applied: ${step.skipped}.`,
        );
    if (
      cell.readiness &&
      !cell.readiness.visible &&
      (cell.steps ?? []).some((step) => step.skipped)
    )
      gaps.push(
        `${cell.id}: the expected state (${cell.readiness.selector}) was not reached, because a step this cell cannot apply is what shows it. Capture it at a width above the touch limit.`,
      );
  }
  return gaps;
}

export const quickWidths = [375, 1280];
export const fullWidths = [320, 375, 768, 1280, 1920];

export const cellId = (page: string, width: number, theme: Theme) =>
  `${page}@${width}-${theme}`;

/** Lines a diff adds that skip, focus, or silence a test, type check, or lint rule. */
const weakenedPattern =
  /\b(?:it|test|describe)\.(?:skip|only|todo|fixme)\b|\bx(?:it|describe)\(|\bfit\(|@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|oxlint-disable|biome-ignore/;

/** Reads `git diff --unified=0` output and returns each added line that weakens a check. */
export function findWeakenedChecks(diff: string): WeakenedCheck[] {
  const hits: WeakenedCheck[] = [];
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.replace(/^\+\+\+ (?:b\/)?/, "");
      continue;
    }
    if (line.startsWith("+") && weakenedPattern.test(line))
      hits.push({ file, line: line.slice(1).trim() });
  }
  return hits;
}

/** What the capture did not cover, from the options it ran with. */
export function coverageGaps(options: {
  widths: number[];
  /** Every page is a canvas board, captured at its own width only. */
  boardsOnly?: boolean;
  themes: Theme[];
  probesSelected: boolean;
  /** True when no category or rule was named, so the rendered-measurement probes ran and the scripted ones did not. */
  defaultProbes?: boolean;
  base: string | null;
  /** Pages captured after scripted steps. */
  steppedPages?: string[];
}): string[] {
  const gaps: string[] = [];
  const missingWidths = fullWidths.filter(
    (width) => !options.widths.includes(width),
  );
  if (options.boardsOnly)
    gaps.push(
      "Each canvas board was captured at its own width only; its layout at other widths is not part of the board.",
    );
  else if (missingWidths.length)
    gaps.push(
      `Widths ${missingWidths.join(", ")} px were not captured (quick tier).`,
    );
  if (!options.themes.includes("dark"))
    gaps.push("The dark theme was not captured.");
  if (!options.themes.includes("light"))
    gaps.push("The light theme was not captured.");
  const stepped = options.steppedPages ?? [];
  gaps.push(
    stepped.length
      ? `Interactive states (hover, pressed, focus-visible, open menus and dialogs, drag) were captured only for the pages with steps: ${stepped.join(", ")}.`
      : "Hover, pressed, focus-visible, open-menu, open-dialog and drag states were not captured: no page was given a --step. Only probes that script them cover them.",
  );
  if (stepped.length && options.probesSelected)
    gaps.push(
      `On ${stepped.join(", ")}, probes ran after the page's steps. A probe that reloads or navigates the page itself measured it before them.`,
    );
  gaps.push(
    "States other than the pages listed (empty, loading, error, very long content) were not captured unless listed as their own page.",
  );
  if (!options.probesSelected)
    gaps.push(
      "Rendered-measurement and interaction rules: no probes were selected (pass --category or --rules).",
    );
  if (options.probesSelected && options.defaultProbes)
    gaps.push(
      "Scripted-interaction rules were not run: no --category or --rules was given, so only the rendered-measurement probes ran.",
    );
  if (!options.base)
    gaps.push(
      "Weakened checks: no --base was given, so the diff was not searched for added skip, only, todo, @ts-ignore or eslint-disable.",
    );
  return gaps;
}

export type Readiness = {
  ready: boolean;
  blockers: string[];
  /** Verdicts written after the first reference was opened, so they were not cold. */
  warmVerdicts: string[];
  notVerified: string[];
  /** Present only when a decisions file was given. */
  decisions?: DecisionOutcome;
};

/** What the project's recorded decisions did to this record. Never hides a finding: the report lists all of it. */
export type DecisionOutcome = {
  /** One entry per decision that covered at least one failing finding. */
  decided: {
    id: string;
    decision: string;
    source: string;
    count: number;
    cells: { cell: string; count: number }[];
    due: boolean;
  }[];
  /** Entries naming rules whose rule ran in this record and covered no finding. */
  unmatched: { id: string; decision: string; rules: string[] }[];
  /** Entries whose reviewAt has passed. They still apply. */
  due: { id: string; reviewAt: string }[];
};

export type ReadinessOptions = {
  decisions?: Decision[];
  /** Today as YYYY-MM-DD, for review dates. Defaults to the current UTC date. */
  today?: string;
};

/**
 * Whether a page served from outside the checkout capture ran in is a problem. It is only when both folders are git
 * checkouts at different commits, since then the page shows code the record's commit does not name. A different
 * checkout at the same commit, or a folder that is not a checkout, cannot be compared and is listed instead. A record
 * written before listeners carried a commit keeps the old rule.
 */
function servedFromElsewhere(
  record: VerificationRecord,
  listener: Extract<Listener, { checked: true }>,
): "same" | "blocker" | "unverified" {
  if (listener.inCheckout) return "same";
  if (listener.commit === undefined) return "blocker";
  if (listener.commit && record.commit && listener.commit !== record.commit.sha)
    return "blocker";
  return "unverified";
}

/** Ready means every cell was captured cleanly and judged ok, nothing failed, and the page came from this checkout. */
export function assessReadiness(
  record: VerificationRecord,
  ledger: Ledger,
  options: ReadinessOptions = {},
): Readiness {
  const blockers: string[] = [];
  const decisions = options.decisions;
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const covered = new Map<string, Map<string, number>>();
  if (!record.cells.length) blockers.push("No captures in this record.");
  for (const cell of record.cells) {
    if (cell.blank) blockers.push(`${cell.id}: the capture is blank.`);
    // A touch cell that skipped a step (a hover a phone has no pointer for) cannot reach the state that step shows.
    // That is a gap the record names under what was not verified, not a capture that went wrong.
    const skippedStep = (cell.steps ?? []).some((step) => step.skipped);
    if (cell.readiness && !cell.readiness.visible && !skippedStep)
      blockers.push(
        `${cell.id}: expected state never became visible (${cell.readiness.selector}).`,
      );
    for (const step of cell.steps ?? [])
      if (!step.ok)
        blockers.push(
          `${cell.id}: step "${step.action}" failed, so the capture is not the named state: ${step.error ?? "no detail"}`,
        );
    if (cell.status !== null && (cell.status < 200 || cell.status >= 400))
      blockers.push(`${cell.id}: the page answered HTTP ${cell.status}.`);
    for (const error of cell.pageErrors)
      blockers.push(`${cell.id}: page error: ${error}`);
    const verdict = ledger.verdicts[cell.id];
    if (!verdict) blockers.push(`${cell.id}: no verdict yet.`);
    else if (verdict.result === "problem")
      blockers.push(`${cell.id}: judged a problem: ${verdict.note}`);
    const expectedScope = record.probeScopes?.[cell.page];
    if (expectedScope !== undefined) {
      const runs = record.probes.filter((run) => run.cell === cell.id);
      if (!runs.length || !runs.every((run) => run.scope === expectedScope))
        blockers.push(
          `${cell.id}: no consistent probe evidence for scope ${expectedScope}.`,
        );
    }
  }
  for (const [page, ids] of Object.entries(record.requiredProbes ?? {})) {
    const cells = record.cells.filter((cell) => cell.page === page);
    if (!cells.length)
      blockers.push(`${page}: required probes have no captures.`);
    for (const cell of cells) {
      const rows = record.probes
        .filter((run) => run.cell === cell.id)
        .flatMap((run) => run.rows);
      for (const id of ids) {
        const outcomes = rows.filter((row) => row.id === id);
        if (outcomes.length === 1 && outcomes[0]?.status === "pass") continue;
        const result =
          outcomes.length === 1
            ? outcomes[0]?.status
            : outcomes.length
              ? "ambiguous"
              : "missing";
        blockers.push(
          `${cell.id}: required probe ${id} did not pass (${result}).`,
        );
      }
    }
  }
  blockers.push(...frameMismatches(record));
  for (const run of record.probes)
    for (const row of run.rows)
      if (row.status === "fail") {
        const cell = run.cell ?? run.page;
        const split =
          decisions && row.findings?.length
            ? splitDecided(decisions, row, run.page)
            : undefined;
        for (const [decision, count] of split?.decided ?? []) {
          const cells = covered.get(decision.id) ?? new Map<string, number>();
          cells.set(cell, (cells.get(cell) ?? 0) + count);
          covered.set(decision.id, cells);
        }
        if (!split?.decided.size)
          blockers.push(`${row.id} failed on ${cell}: ${row.detail}`);
        else if (split.remaining.length)
          blockers.push(
            `${row.id} failed on ${cell}: ${describeFindings(split.remaining)} (${(row.findings?.length ?? 0) - split.remaining.length} more covered by ${[...split.decided.keys()].map((decision) => decision.id).join(", ")})`,
          );
      }
  for (const [origin, listener] of Object.entries(record.environment.listeners))
    if (listener.checked && servedFromElsewhere(record, listener) === "blocker")
      blockers.push(
        `${origin} is served from ${listener.directory}${listener.commit ? ` (a checkout at ${listener.commit.slice(0, 12)})` : ""}, not from this checkout (${record.checkout}${record.commit ? ` at ${record.commit.sha.slice(0, 12)}` : ""}).`,
      );
  for (const hit of record.weakenedChecks ?? [])
    blockers.push(
      `${hit.file} adds a weakened check: ${hit.line} (remove it, or state why it is needed).`,
    );
  const firstReference = ledger.references
    .map((reference) => reference.at)
    .sort()[0];
  const warmVerdicts = firstReference
    ? Object.entries(ledger.verdicts)
        .filter(([, verdict]) => verdict.at > firstReference)
        .map(([id]) => id)
    : [];
  const notVerified = [...record.notVerified];
  for (const run of record.probes)
    for (const row of run.rows)
      if (row.status === "not-verified")
        notVerified.push(`${row.id} on ${run.cell ?? run.page}: ${row.detail}`);
  for (const [origin, listener] of Object.entries(
    record.environment.listeners,
  )) {
    if (!listener.checked)
      notVerified.push(`Which checkout serves ${origin}: ${listener.reason}`);
    else if (servedFromElsewhere(record, listener) === "unverified")
      notVerified.push(
        listener.commit && record.commit?.sha === listener.commit
          ? `${origin} is served from ${listener.directory}, a different checkout at the same commit as this one (${record.checkout}); uncommitted changes in either were not compared.`
          : `${origin} is served from ${listener.directory}, not the folder capture ran in (${record.checkout}), and one of them is not a git checkout, so whether the page shows this code was not compared.`,
      );
  }
  for (const cell of record.cells) {
    if (cell.unsettled)
      notVerified.push(
        `${cell.id}: the DOM was still changing when it was captured.`,
      );
    if (cell.viewportOnly)
      notVerified.push(
        `${cell.id}: a modal was open, so only the viewport was captured; the page behind it and any part of the modal below the fold were not.`,
      );
    if (cell.slicesTruncated)
      notVerified.push(
        `${cell.id}: the page runs past the last slice; the rest is only in the scaled-down full-page capture.`,
      );
  }
  notVerified.push(...frameDifferences(record));
  notVerified.push(...touchGaps(record));
  return {
    ready: blockers.length === 0,
    blockers,
    warmVerdicts,
    notVerified,
    ...(decisions
      ? { decisions: summarizeDecisions(record, decisions, covered, today) }
      : {}),
  };
}

/** The same text `describe` makes for a probe row's findings. */
const describeFindings = (findings: Finding[]) =>
  findings
    .map(
      (finding) =>
        `${finding.element ? `${finding.element}: ` : ""}${finding.message}`,
    )
    .join("; ");

/** A failing row's findings split into those a decision covers (counted per decision) and those it does not. */
function splitDecided(decisions: Decision[], row: ProbeRow, page: string) {
  const decided = new Map<Decision, number>();
  const remaining: Finding[] = [];
  for (const finding of row.findings ?? []) {
    const decision = findDecision(decisions, row.id, page, finding);
    if (decision) decided.set(decision, (decided.get(decision) ?? 0) + 1);
    else remaining.push(finding);
  }
  return { decided, remaining };
}

function summarizeDecisions(
  record: VerificationRecord,
  decisions: Decision[],
  covered: Map<string, Map<string, number>>,
  today: string,
): DecisionOutcome {
  const ran = new Set(
    record.probes.flatMap((run) =>
      run.rows
        .filter((row) => row.status === "pass" || row.status === "fail")
        .map((row) => row.id.toUpperCase()),
    ),
  );
  return {
    decided: decisions.flatMap((decision) => {
      const cells = covered.get(decision.id);
      if (!cells) return [];
      const count = [...cells.values()].reduce(
        (total, each) => total + each,
        0,
      );
      return [
        {
          id: decision.id,
          decision: decision.decision,
          source: decision.source,
          count,
          cells: [...cells].map(([cell, each]) => ({ cell, count: each })),
          due: reviewIsDue(decision, today),
        },
      ];
    }),
    unmatched: decisions.flatMap((decision) =>
      decision.rules &&
      !covered.has(decision.id) &&
      decision.rules.some((id) => ran.has(id.trim().toUpperCase()))
        ? [
            {
              id: decision.id,
              decision: decision.decision,
              rules: decision.rules,
            },
          ]
        : [],
    ),
    due: decisions.flatMap((decision) =>
      reviewIsDue(decision, today)
        ? [{ id: decision.id, reviewAt: decision.reviewAt as string }]
        : [],
    ),
  };
}

/** The report sections for recorded decisions; nothing when no decisions file was given. */
function decisionLines(outcome: DecisionOutcome | undefined): string[] {
  if (!outcome) return [];
  const lines: string[] = [];
  if (outcome.decided.length) {
    lines.push(
      "## Decided",
      "",
      "Findings a recorded decision covers. They do not block; they are listed so they stay visible.",
      "",
    );
    for (const entry of outcome.decided)
      lines.push(
        `- ${entry.id}: ${entry.decision} (source: ${entry.source}) covered ${entry.count} finding${entry.count === 1 ? "" : "s"} in ${entry.cells.map((cell) => `${cell.cell} (${cell.count})`).join(", ")}${entry.due ? "; review is due" : ""}`,
      );
    lines.push("");
  }
  if (outcome.unmatched.length) {
    lines.push(
      "## Decisions that matched nothing",
      "",
      "Their rule ran in this record and no finding matched. Remove an entry that is no longer needed.",
      "",
    );
    for (const entry of outcome.unmatched)
      lines.push(
        `- ${entry.id} (${entry.rules.join(", ")}): ${entry.decision}`,
      );
    lines.push("");
  }
  if (outcome.due.length) {
    lines.push("## Decisions due for review", "", "They still apply.", "");
    for (const entry of outcome.due)
      lines.push(`- ${entry.id}: review was due ${entry.reviewAt}`);
    lines.push("");
  }
  return lines;
}

/** Edges closer than this are the same edge: rounding and subpixel layout differ by less. */
const frameTolerance = 1;

const viewOf = (cell: Cell) => `${cell.width}-${cell.theme}`;
const edgesOf = (column: Column) => `${column.left}–${column.right}`;
const sameEdges = (a: Column, b: Column) =>
  Math.abs(a.left - b.left) <= frameTolerance &&
  Math.abs(a.right - b.right) <= frameTolerance;

/** Cells grouped by width and theme, in capture order. */
function cellsByView(cells: Cell[]): Map<string, Cell[]> {
  const views = new Map<string, Cell[]>();
  for (const cell of cells)
    views.set(viewOf(cell), [...(views.get(viewOf(cell)) ?? []), cell]);
  return views;
}

/** Pages declared with --same-frame whose main columns disagree at some width and theme, one line each. */
export function frameMismatches(record: VerificationRecord): string[] {
  const blockers: string[] = [];
  for (const group of record.sameFrame ?? []) {
    for (const [view, cells] of cellsByView(
      record.cells.filter((cell) => group.includes(cell.page)),
    )) {
      const missing = cells
        .filter((cell) => !cell.column)
        .map((cell) => cell.page);
      if (missing.length)
        blockers.push(
          `At ${view}, ${missing.join(", ")} has no main heading, so its column could not be compared with ${group.join(", ")}.`,
        );
      const measured = cells.filter((cell) => cell.column);
      const first = measured[0]?.column;
      if (
        first &&
        measured.some((cell) => cell.column && !sameEdges(cell.column, first))
      )
        blockers.push(
          `At ${view}, pages declared as one frame place their main column at different edges: ${measured.map((cell) => `${cell.page} ${edgesOf(cell.column as Column)}`).join(", ")}.`,
        );
    }
  }
  return blockers;
}

/** Pages outside any --same-frame group whose main columns differ at one width and theme: worth a look, not a blocker. */
export function frameDifferences(record: VerificationRecord): string[] {
  const grouped = new Set((record.sameFrame ?? []).flat());
  const lines: string[] = [];
  for (const [view, cells] of cellsByView(
    record.cells.filter((cell) => cell.column && !grouped.has(cell.page)),
  )) {
    const edges = new Map<string, string[]>();
    for (const cell of cells) {
      const column = cell.column as Column;
      const key =
        [...edges.keys()].find((other) => {
          const [left, right] = other.split("–").map(Number);
          return sameEdges(column, {
            left: left ?? 0,
            right: right ?? 0,
            heading: "",
          });
        }) ?? edgesOf(column);
      edges.set(key, [...(edges.get(key) ?? []), cell.page]);
    }
    if (edges.size > 1)
      lines.push(
        `At ${view}, the pages place their main column at ${edges.size} different edges (${[...edges].map(([edge, pages]) => `${edge}: ${pages.join(", ")}`).join("; ")}). If they should share one frame, capture them with --same-frame.`,
      );
  }
  return lines;
}

export function environmentLine(record: VerificationRecord): string {
  const { environment, commit } = record;
  const revision = commit
    ? `${commit.sha.slice(0, 12)}${commit.dirty ? " with uncommitted changes" : ""}`
    : "no git commit";
  const served = Object.entries(environment.listeners)
    .map(([origin, listener]) =>
      listener.checked
        ? `${origin} served from ${listener.directory}`
        : `${origin} (serving checkout not verified)`,
    )
    .join("; ");
  const touchCells = record.cells.filter((cell) => cell.touch);
  const touch = touchCells.length
    ? `; touch device emulated (pointer: coarse, hover: none) in ${touchCells.map((cell) => cell.id).join(", ")}`
    : "";
  return `${revision}; ${environment.platform} ${environment.architecture}; ${environment.runtime}; ${environment.browser}; ${served}; ${record.tier} tier${touch}`;
}

/** The Markdown report `check` prints and saves. */
export function renderReport(
  record: VerificationRecord,
  readiness: Readiness,
  ledger: Ledger,
  comparisons: string[] = [],
): string {
  const lines = [
    `# UI verification: ${readiness.ready ? "ready" : "not ready"}`,
    "",
    `Environment: ${environmentLine(record)}`,
    "",
    "## Captures",
    "",
    "| Cell | Verdict | Note | Capture |",
    "| --- | --- | --- | --- |",
    ...record.cells.map((cell) => {
      const verdict = ledger.verdicts[cell.id];
      const slices = cell.slices?.length
        ? `, ${cell.slices.length} slices`
        : "";
      return `| ${cell.id} | ${verdict?.result ?? "unjudged"} | ${(verdict?.note ?? "").replaceAll("|", "\\|")} | ${cell.capture} (sha256 ${cell.sha256.slice(0, 12)}${slices}) |`;
    }),
    "",
  ];
  const stepped = record.cells.filter((cell) => cell.steps?.length);
  if (stepped.length) {
    lines.push("## Steps", "");
    for (const cell of stepped)
      lines.push(
        `- ${cell.id}: ${(cell.steps ?? []).map((step) => `\`${step.action}\`${step.ok ? (step.skipped ? " (not applied)" : "") : " (failed)"}`).join(", then ")}`,
      );
    lines.push("");
  }
  if (Object.keys(record.requiredProbes ?? {}).length) {
    lines.push("## Required probes", "");
    for (const [page, ids] of Object.entries(record.requiredProbes ?? {}))
      lines.push(
        `- ${page}: ${ids.join(", ")} must pass at every captured width and theme.`,
      );
    lines.push("");
  }
  if (record.probes.length) {
    lines.push("## Probes", "");
    for (const run of record.probes) {
      const counts = new Map<string, number>();
      for (const row of run.rows)
        counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      lines.push(
        `- ${run.page} at ${run.width} px${run.theme ? ` (${run.theme})` : ""}: exit ${run.exitCode}, ${[...counts].map(([status, count]) => `${count} ${status}`).join(", ")}${run.scope ? `; scope: \`${run.scope}\`` : ""}`,
      );
    }
    lines.push("");
  }
  if (comparisons.length)
    lines.push("## Against the base", "", ...comparisons, "");
  lines.push("## Blockers", "");
  lines.push(
    ...(readiness.blockers.length
      ? readiness.blockers.map((blocker) => `- ${blocker}`)
      : ["None."]),
    "",
  );
  lines.push(...decisionLines(readiness.decisions));
  if (readiness.warmVerdicts.length)
    lines.push(
      "## Verdicts written after a reference was opened",
      "",
      ...readiness.warmVerdicts.map((id) => `- ${id}`),
      "",
    );
  lines.push("## Not verified", "");
  lines.push(
    ...(readiness.notVerified.length
      ? readiness.notVerified.map((item) => `- ${item}`)
      : ["None."]),
    "",
  );
  return lines.join("\n");
}
