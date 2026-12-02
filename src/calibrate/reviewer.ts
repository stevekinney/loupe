/**
 * Calibrates the ui-reviewer agent on the catalog's judgment-tier specimens: each planted defect must be found,
 * and each fixed control must draw no finding that describes the planted defect.
 *
 * Run with `bun run calibrate:reviewer`. It spends real model usage (about $0.25 per capture plus a Haiku judge),
 * so it is not part of `check`. Results go to calibration/ui-reviewer.json.
 *
 * Captures are cropped to the specimen stage, so no rule ID or "defect"/"fixed" label is visible, and named by
 * hash. The reviewer is told nothing about which rule a capture plants. A Haiku judge reads each report against
 * the planted defect's title and explanation and answers whether any finding describes it.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { defects } from "../catalog/load";
import { repositoryRoot } from "../generate/generate";

const budgetUsd = Number(process.env.LOUPE_CALIBRATION_BUDGET_USD ?? "20");
const concurrency = 4;
const developmentOnly = process.env.LOUPE_CALIBRATION_SPLIT === "development";
const heldOutOnly = process.env.LOUPE_CALIBRATION_SPLIT === "held-out";
const pluginPath = join(repositoryRoot, "plugins", "loupe");

type Capture = {
  file: string;
  ruleId: string;
  variant: "defect" | "fixed";
  split: "development" | "held-out";
};

type Outcome = Capture & {
  /** The judge found a finding that describes the planted defect. */
  describesDefect: boolean | null;
  /** The report has a HIGH or MEDIUM finding of any kind. */
  seriousFinding: boolean;
  costUsd: number;
  /** The reviewer's findings table, kept so a judge's call can be checked by hand. */
  findings?: string;
  error?: string;
};

let spentUsd = 0;

/** Runs `claude -p` with the prompt on standard input, because a variadic flag such as `--tools` swallows a trailing prompt argument. */
async function claude(
  args: string[],
  prompt: string,
  cwd: string,
): Promise<{ result: string; costUsd: number }> {
  const child = Bun.spawn(
    [
      "claude",
      "-p",
      "--no-session-persistence",
      "--output-format",
      "json",
      ...args,
    ],
    {
      cwd,
      stdin: new Blob([prompt]),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0)
    throw new Error(
      `claude exited ${code}: ${stderr.trim().split("\n").at(-1)}`,
    );
  const parsed = JSON.parse(stdout) as {
    result?: string;
    total_cost_usd?: number;
  };
  const costUsd = parsed.total_cost_usd ?? 0;
  spentUsd += costUsd;
  return { result: parsed.result ?? "", costUsd };
}

/**
 * LOUPE_CALIBRATION_MODEL=codex scores the prompt with Codex as both reviewer and judge, which spends Codex usage
 * and no Claude usage. That measures whether the prompt works on a different model, not the shipped Claude agent,
 * so its result goes to calibration/ui-reviewer.codex.json and is never recorded as the ui-reviewer calibration.
 */
const useCodex = process.env.LOUPE_CALIBRATION_MODEL === "codex";

/** The agent file's body with the plugin root filled in, since Codex does not substitute `${CLAUDE_PLUGIN_ROOT}`. */
async function reviewerInstructions(): Promise<string> {
  const source = await Bun.file(
    join(pluginPath, "agents", "ui-reviewer.md"),
  ).text();
  return source
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", pluginPath);
}

/** Runs `codex exec` read-only with the prompt on standard input; `-i` is variadic and would swallow a prompt argument. */
async function codex(
  prompt: string,
  cwd: string,
  image?: string,
): Promise<{ result: string; costUsd: number }> {
  const output = join(
    mkdtempSync(join(tmpdir(), "loupe-codex-out-")),
    "message.md",
  );
  const child = Bun.spawn(
    [
      "codex",
      "exec",
      "-s",
      "read-only",
      "-C",
      cwd,
      "--skip-git-repo-check",
      "--ephemeral",
      "-o",
      output,
      ...(image ? ["-i", image] : []),
    ],
    {
      stdin: new Blob([prompt]),
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const [stderr, code] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0)
    throw new Error(
      `codex exited ${code}: ${stderr.trim().split("\n").at(-1)}`,
    );
  return { result: await Bun.file(output).text(), costUsd: 0 };
}

function findingsSection(report: string): string {
  const start = report.search(/\*\*Findings\*\*|#+\s*Findings/);
  if (start < 0) return "";
  const rest = report.slice(start + 10);
  const end = rest.search(/\*\*Show the person\*\*|#+\s*Show the person/);
  return end < 0 ? rest : rest.slice(0, end);
}

async function review(capture: Capture, folder: string): Promise<Outcome> {
  const defect = defects.find((candidate) => candidate.id === capture.ruleId);
  if (!defect) throw new Error(`unknown rule ${capture.ruleId}`);
  if (spentUsd >= budgetUsd)
    return {
      ...capture,
      describesDefect: null,
      seriousFinding: false,
      costUsd: 0,
      error: "budget reached",
    };
  try {
    const task = `Review the capture at ${join(folder, capture.file)}. It shows one component rendered on its own, light theme. You have no record folder, references or source.`;
    const report = useCodex
      ? await codex(
          `${await reviewerInstructions()}\n\n${task}`,
          folder,
          join(folder, capture.file),
        )
      : await claude(
          [
            "--plugin-dir",
            pluginPath,
            "--agent",
            "loupe:ui-reviewer",
            "--add-dir",
            pluginPath,
            "--max-budget-usd",
            "0.75",
          ],
          task,
          folder,
        );
    const findings = findingsSection(report.result);
    const judgePrompt = `A reviewer wrote these findings about a screenshot:\n\n${findings || "(no findings section)"}\n\nDoes any finding describe this specific defect, in substance if not in words?\n\nDefect: ${defect.title}. ${defect.why}\n\nAnswer with one word: yes or no.`;
    const judge = useCodex
      ? await codex(judgePrompt, folder)
      : await claude(["--model", "haiku", "--tools", ""], judgePrompt, folder);
    return {
      ...capture,
      describesDefect: /^\s*yes/i.test(judge.result),
      seriousFinding: /\|\s*(HIGH|MEDIUM)\s*\|/.test(findings),
      costUsd: report.costUsd + judge.costUsd,
      findings: findings.trim(),
    };
  } catch (error) {
    return {
      ...capture,
      describesDefect: null,
      seriousFinding: false,
      costUsd: 0,
      error: (error as Error).message,
    };
  }
}

async function main() {
  const folder = mkdtempSync(join(tmpdir(), "loupe-reviewer-calibration-"));
  const judgmentRules = defects
    .filter((defect) => defect.detection.tier === "judgment")
    .map((defect) => defect.id);
  const captures: Capture[] = [];
  const excluded: { ruleId: string; reason: string }[] = [];
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    await page.goto(
      `file://${join(repositoryRoot, "fixtures", "specimens.html")}`,
    );
    for (const [index, ruleId] of judgmentRules.entries()) {
      const images = new Map<"defect" | "fixed", Uint8Array>();
      for (const variant of ["defect", "fixed"] as const)
        images.set(
          variant,
          await page
            .locator(
              `.ux-st[data-defect-id="${ruleId}"][data-variant="${variant}"]`,
            )
            .screenshot({ animations: "disabled", caret: "hide" }),
        );
      const defectImage = images.get("defect");
      const fixedImage = images.get("fixed");
      if (!defectImage || !fixedImage) continue;
      if (Buffer.from(defectImage).equals(Buffer.from(fixedImage))) {
        excluded.push({
          ruleId,
          reason:
            "the defect and fixed stages look identical in a still capture",
        });
        continue;
      }
      // Every third rule is kept for tuning the prompt; the rest are held out and are the only ones scored.
      const split = index % 3 === 0 ? "development" : "held-out";
      // LOUPE_CALIBRATION_SPLIT=development tunes the prompt without ever reviewing, scoring or recording held-out captures.
      if (developmentOnly && split === "held-out") continue;
      if (heldOutOnly && split === "development") continue;
      for (const [variant, image] of images) {
        const file = `c-${new Bun.CryptoHasher("sha256").update(image).digest("hex").slice(0, 12)}.png`;
        writeFileSync(join(folder, file), image);
        captures.push({ file, ruleId, variant, split });
      }
    }
  } finally {
    await browser.close();
  }

  const outcomes: Outcome[] = [];
  const queue = [...captures];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let capture = queue.shift(); capture; capture = queue.shift()) {
        const outcome = await review(capture, folder);
        outcomes.push(outcome);
        console.error(
          `${outcome.ruleId} ${outcome.variant}: ${outcome.error ?? (outcome.describesDefect ? "describes the defect" : "does not describe it")} ($${spentUsd.toFixed(2)} spent)`,
        );
      }
    }),
  );

  const score = (split: Capture["split"]) => {
    const scored = outcomes.filter(
      (outcome) => outcome.split === split && outcome.describesDefect !== null,
    );
    const planted = scored.filter((outcome) => outcome.variant === "defect");
    const controls = scored.filter((outcome) => outcome.variant === "fixed");
    return {
      planted: planted.length,
      found: planted.filter((outcome) => outcome.describesDefect).length,
      recall: planted.length
        ? planted.filter((outcome) => outcome.describesDefect).length /
          planted.length
        : null,
      controls: controls.length,
      falseAlarms: controls.filter((outcome) => outcome.describesDefect).length,
      controlsWithAnySeriousFinding: controls.filter(
        (outcome) => outcome.seriousFinding,
      ).length,
      missed: planted
        .filter((outcome) => !outcome.describesDefect)
        .map((outcome) => outcome.ruleId),
      falseAlarmRules: controls
        .filter((outcome) => outcome.describesDefect)
        .map((outcome) => outcome.ruleId),
    };
  };
  if (developmentOnly) {
    const development = score("development");
    const path = join(repositoryRoot, "calibration", "development-run.json");
    mkdirSync(join(repositoryRoot, "calibration"), { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify({ development, costUsd: Number(spentUsd.toFixed(2)), outcomes }, null, 2)}\n`,
    );
    console.log(
      JSON.stringify(
        { development, costUsd: Number(spentUsd.toFixed(2)) },
        null,
        2,
      ),
    );
    console.error(`wrote ${path}`);
    return;
  }
  const heldOut = score("held-out");
  const result = {
    note: "recall: planted defects a finding describes. falseAlarms: fixed controls drawing a finding that describes the planted defect. controlsWithAnySeriousFinding: fixed controls with any HIGH or MEDIUM finding, reported separately because a component shown alone can have real problems unrelated to the rule.",
    bars: { recall: 0.9, falseAlarms: 0 },
    meetsBars:
      heldOut.recall !== null &&
      heldOut.recall >= 0.9 &&
      heldOut.falseAlarms === 0,
    model: useCodex
      ? "codex as reviewer and judge, with the ui-reviewer prompt body (not the Claude agent)"
      : "sonnet (ui-reviewer frontmatter); judge haiku",
    heldOut,
    development: heldOutOnly ? null : score("development"),
    excluded,
    errors: outcomes
      .filter((outcome) => outcome.error)
      .map(({ ruleId, variant, error }) => ({ ruleId, variant, error })),
    costUsd: Number(spentUsd.toFixed(2)),
    outcomes: outcomes.sort(
      (a, b) =>
        a.ruleId.localeCompare(b.ruleId) || a.variant.localeCompare(b.variant),
    ),
  };
  mkdirSync(join(repositoryRoot, "calibration"), { recursive: true });
  writeFileSync(
    join(
      repositoryRoot,
      "calibration",
      useCodex ? "ui-reviewer.codex.json" : "ui-reviewer.json",
    ),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  console.log(
    JSON.stringify(
      {
        meetsBars: result.meetsBars,
        heldOut,
        development: result.development,
        costUsd: result.costUsd,
      },
      null,
      2,
    ),
  );
  console.error(`captures kept in ${folder}`);
}

await main();
