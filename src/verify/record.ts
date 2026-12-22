/**
 * The verification record ui-verify writes and checks. The capture command writes `record.json` from what it
 * measured; the agent's cold verdicts go into `ledger.json` only through the `verdict` command, which stamps them.
 * Nothing here touches the file system, so every rule about readiness is testable on plain objects.
 */
import type { ProbeRow } from "../cli/run-probes";
import type { Panel } from "./panels";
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
  /** The page, optional disclosure path and viewport, e.g. `settings@panel-1@375-light`. */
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
  /** The disclosures opened after the scripted steps for this cell. */
  panels?: Panel[];
  /** The panels that were found and not opened, each with why. */
  leftClosed?: string[];
  /** A modal was open, so the capture is the viewport and not the full page. */
  viewportOnly?: boolean;
  /** Viewport-height pieces of the capture, present when the page is taller than the viewport. */
  slices?: Slice[];
  /** The page ran past the last slice written. */
  slicesTruncated?: boolean;
  /** The page's main column: the widest block that starts where its main heading starts. Absent without a heading. */
  column?: Column;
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
): Readiness {
  const blockers: string[] = [];
  if (!record.cells.length) blockers.push("No captures in this record.");
  for (const cell of record.cells) {
    if (cell.blank) blockers.push(`${cell.id}: the capture is blank.`);
    if (cell.readiness && !cell.readiness.visible)
      blockers.push(`${cell.id}: expected state never became visible (${cell.readiness.selector}).`);
    for (const step of cell.steps ?? [])
      if (!step.ok)
        blockers.push(`${cell.id}: step "${step.action}" failed, so the capture is not the named state: ${step.error ?? "no detail"}`);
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
        blockers.push(`${cell.id}: no consistent probe evidence for scope ${expectedScope}.`);
    }
  }
  for (const [page, ids] of Object.entries(record.requiredProbes ?? {})) {
    const cells = record.cells.filter((cell) => cell.page === page);
    if (!cells.length) blockers.push(`${page}: required probes have no captures.`);
    for (const cell of cells) {
      const rows = record.probes
        .filter((run) => run.cell === cell.id)
        .flatMap((run) => run.rows);
      for (const id of ids) {
        const outcomes = rows.filter((row) => row.id === id);
        if (outcomes.length === 1 && outcomes[0]?.status === "pass") continue;
        const result = outcomes.length === 1 ? outcomes[0]?.status : outcomes.length ? "ambiguous" : "missing";
        blockers.push(`${cell.id}: required probe ${id} did not pass (${result}).`);
      }
    }
  }
  blockers.push(...frameMismatches(record));
  for (const run of record.probes)
    for (const row of run.rows)
      if (row.status === "fail")
        blockers.push(`${row.id} failed on ${run.cell ?? run.page}: ${row.detail}`);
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
      else if (row.status === "pass" && row.detail)
        notVerified.push(`${row.id} on ${run.cell ?? run.page} passed in part: ${row.detail}`);
  for (const [origin, listener] of Object.entries(record.environment.listeners)) {
    if (!listener.checked)
      notVerified.push(`Which checkout serves ${origin}: ${listener.reason}`);
    else if (servedFromElsewhere(record, listener) === "unverified")
      notVerified.push(
        listener.commit && record.commit?.sha === listener.commit
          ? `${origin} is served from ${listener.directory}, a different checkout at the same commit as this one (${record.checkout}); uncommitted changes in either were not compared.`
          : `${origin} is served from ${listener.directory}, not the folder capture ran in (${record.checkout}), and one of them is not a git checkout, so whether the page shows this code was not compared.`,
      );
  }
  // Every width finds the same panels, so each one is worth a line per page.
  notVerified.push(
    ...new Set(
      record.cells.flatMap((cell) =>
        (cell.leftClosed ?? []).map((note) => `${cell.page}: ${note}`),
      ),
    ),
  );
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
  return {
    ready: blockers.length === 0,
    blockers,
    warmVerdicts,
    notVerified,
  };
}

/** Edges closer than this are the same edge: rounding and subpixel layout differ by less. */
const frameTolerance = 1;

const viewOf = (cell: Cell) => `${cell.width}-${cell.theme}`;
const edgesOf = (column: Column) => `${column.left}–${column.right}`;
const sameEdges = (a: Column, b: Column) =>
  Math.abs(a.left - b.left) <= frameTolerance && Math.abs(a.right - b.right) <= frameTolerance;

/** Cells grouped by width and theme, in capture order. */
function cellsByView(cells: Cell[]): Map<string, Cell[]> {
  const views = new Map<string, Cell[]>();
  for (const cell of cells) views.set(viewOf(cell), [...(views.get(viewOf(cell)) ?? []), cell]);
  return views;
}

/** Pages declared with --same-frame whose main columns disagree at some width and theme, one line each. */
export function frameMismatches(record: VerificationRecord): string[] {
  const blockers: string[] = [];
  for (const group of record.sameFrame ?? []) {
    for (const [view, cells] of cellsByView(record.cells.filter((cell) => group.includes(cell.page)))) {
      const missing = cells.filter((cell) => !cell.column).map((cell) => cell.page);
      if (missing.length)
        blockers.push(`At ${view}, ${missing.join(", ")} has no main heading, so its column could not be compared with ${group.join(", ")}.`);
      const measured = cells.filter((cell) => cell.column);
      const first = measured[0]?.column;
      if (first && measured.some((cell) => cell.column && !sameEdges(cell.column, first)))
        blockers.push(`At ${view}, pages declared as one frame place their main column at different edges: ${measured.map((cell) => `${cell.page} ${edgesOf(cell.column as Column)}`).join(", ")}.`);
    }
  }
  return blockers;
}

/** Pages outside any --same-frame group whose main columns differ at one width and theme: worth a look, not a blocker. */
export function frameDifferences(record: VerificationRecord): string[] {
  const grouped = new Set((record.sameFrame ?? []).flat());
  const lines: string[] = [];
  for (const [view, cells] of cellsByView(record.cells.filter((cell) => cell.column && !grouped.has(cell.page)))) {
    const edges = new Map<string, string[]>();
    for (const cell of cells) {
      const column = cell.column as Column;
      const key = [...edges.keys()].find((other) => {
        const [left, right] = other.split("–").map(Number);
        return sameEdges(column, { left: left ?? 0, right: right ?? 0, heading: "" });
      }) ?? edgesOf(column);
      edges.set(key, [...(edges.get(key) ?? []), cell.page]);
    }
    if (edges.size > 1)
      lines.push(`At ${view}, the pages place their main column at ${edges.size} different edges (${[...edges].map(([edge, pages]) => `${edge}: ${pages.join(", ")}`).join("; ")}). If they should share one frame, capture them with --same-frame.`);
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
  return `${revision}; ${environment.platform} ${environment.architecture}; ${environment.runtime}; ${environment.browser}; ${served}; ${record.tier} tier`;
}

/** The Markdown report `check` prints and saves. */
export function renderReport(
  record: VerificationRecord,
  readiness: Readiness,
  ledger: Ledger,
  comparisons: string[] = [],
): string {
  const results = record.probes.flatMap((run) => run.rows);
  const rules = [...new Set(results.map((row) => row.id))].sort();
  const passed = new Set(results.filter((row) => row.status === "pass").map((row) => row.id));
  const inactive = rules.filter((id) =>
    results.every((row) => row.id !== id || row.status === "not-applicable"),
  );
  const lines = [
    `# UI verification: ${readiness.ready ? "ready for the recorded scope" : "not ready"}`,
    "",
    rules.length
      ? `${passed.size} of ${rules.length} ${rules.length === 1 ? "rule" : "rules"} passed on at least one capture. Rules run: ${rules.join(", ")}.`
      : "No automated probe results were recorded.",
    ...(inactive.length ? [`Inapplicable on every capture: ${inactive.join(", ")}.`] : []),
    "",
    `Environment: ${environmentLine(record)}`,
    "",
    "## Captures",
    "",
    "| Cell | Verdict | Note | Capture |",
    "| --- | --- | --- | --- |",
    ...record.cells.map((cell) => {
      const verdict = ledger.verdicts[cell.id];
      const slices = cell.slices?.length ? `, ${cell.slices.length} slices` : "";
      return `| ${cell.id} | ${verdict?.result ?? "unjudged"} | ${(verdict?.note ?? "").replaceAll("|", "\\|")} | ${cell.capture} (sha256 ${cell.sha256.slice(0, 12)}${slices}) |`;
    }),
    "",
  ];
  const stepped = record.cells.filter((cell) => cell.steps?.length);
  if (stepped.length) {
    lines.push("## Steps", "");
    for (const cell of stepped)
      lines.push(
        `- ${cell.id}: ${(cell.steps ?? []).map((step) => `\`${step.action}\`${step.ok ? "" : " (failed)"}`).join(", then ")}`,
      );
    lines.push("");
  }
  if (Object.keys(record.requiredProbes ?? {}).length) {
    lines.push("## Required probes", "");
    for (const [page, ids] of Object.entries(record.requiredProbes ?? {}))
      lines.push(`- ${page}: ${ids.join(", ")} must pass at every captured width and theme.`);
    lines.push("");
  }
  if (record.probes.length) {
    lines.push("## Probes", "");
    for (const run of record.probes) {
      const panels = record.cells.find((cell) => cell.id === run.cell)?.panels;
      const state = panels?.map((panel) => panel.label || `panel ${panel.index + 1}`).join(" / ");
      const counts = new Map<string, number>();
      for (const row of run.rows)
        counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      lines.push(
        `- ${run.page}${state ? ` / ${state}` : ""} at ${run.width} px${run.theme ? ` (${run.theme})` : ""}: exit ${run.exitCode}, ${[...counts].map(([status, count]) => `${count} ${status}`).join(", ")}${run.scope ? `; scope: \`${run.scope}\`` : ""}`,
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
