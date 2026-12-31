import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loupeHome, readReviews, readSettings, type Review } from "../hold/store";
import { openCorpus, type Case, type Page } from "./corpus";
import { storeFeedback } from "./feedback";
import { scanHistory, type Turn } from "./harvest-history";
import {
  captureFor, caseId, duplicateOf, feedbackUnits, findCapture, looksLikeFeedback, normal, ownerCapture, projectFor, sameSession, type Match,
} from "./harvest-match";

type Candidate = {
  id: string;
  turn: Turn;
  project: string;
  message: string;
  images: { digest: string; extension: string }[];
  decision: "pending" | "include" | "exclude";
  words?: string;
  defect?: string;
  relatedCases?: string[];
  match: Match;
};

type Plan = {
  since: string;
  through: string;
  corpus: string;
  scan: Awaited<ReturnType<typeof scanHistory>>;
  duplicates: { host: Turn["host"]; candidate: string; existing: string }[];
  candidates: Candidate[];
};

const help = `Usage:
  bun src/review/harvest.ts --since <date> --plan <name> [--corpus <path>]
  bun src/review/harvest.ts --apply --plan <name> [--corpus <path>]

Preview user feedback from local Claude Code and Codex logs. The named JSON plan is
saved under results/ in the private corpus. Review each pending candidate and set
its decision to include or exclude. Optionally give the exact words to file and
a short defect description. Apply imports only included candidates, rechecks
deduplication, and records an explicit gap when the capture is uncertain.

The preview uses local wording heuristics and never sends transcripts to a model.
--claude-home and --codex-home may point to alternate local history directories.
The existing Loupe "corpus" setting and LOUPE_HOME are honored.`;

function savedReviews(home: string) {
  return readReviews(home, true).filter((row): row is Review => row.kind === "review");
}

export async function preview(
  corpusPath: string, home: string, claudeHome: string, codexHome: string, since: string, through: string,
): Promise<Plan> {
  const corpus = openCorpus(corpusPath);
  const reviews = savedReviews(home);
  const bySession = new Map<string, Review[]>();
  for (const review of reviews) {
    const key = `${review.host}/${review.session}`;
    const rows = bySession.get(key) ?? [];
    rows.push(review);
    bySession.set(key, rows);
  }
  const candidates: Candidate[] = [];
  const duplicates: Plan["duplicates"] = [];
  const seen = new Set<string>();
  const cache = join(corpus.root, ".cache", "harvest-images");
  const scan = await scanHistory(claudeHome, codexHome, since, (source, attachments) => {
    if (source.at > through || /^\/(?:private\/)?(?:tmp|var\/folders)(?:\/|$)/.test(source.cwd)) return;
    for (const unit of feedbackUnits(source, attachments)) {
      const { turn } = unit;
      if (!unit.browser && !looksLikeFeedback(turn)) continue;
      const id = caseId(turn);
      if (seen.has(id)) continue;
      seen.add(id);
      const relevant = bySession.get(`${turn.host}/${turn.session}`) ?? [];
      const project = projectFor(turn, relevant.filter((review) => sameSession(turn, review)));
      const duplicate = duplicateOf(turn, project, corpus.cases);
      if (duplicate) {
        duplicates.push({ host: turn.host, candidate: id, existing: duplicate });
        continue;
      }
      const message = normal(turn.text);
      const relatedCases = corpus.cases.filter((entry) =>
        normal(entry.project) === normal(project) && normal(entry.words).length >= 45 &&
        ` ${message} `.includes(` ${normal(entry.words)} `)).map((entry) => entry.id);
      const images = unit.attachments.map(({ digest, extension, bytes }) => {
        mkdirSync(cache, { recursive: true, mode: 0o700 });
        if (realpathSync(cache) !== cache) throw new Error("The private attachment cache must be inside the corpus.");
        const path = join(cache, `${digest}.${extension}`);
        if (!existsSync(path)) writeFileSync(path, bytes, { mode: 0o600, flag: "wx" });
        return { digest, extension };
      });
      candidates.push({ id, turn, project, message: unit.message, images, decision: "pending",
        ...(relatedCases.length ? { relatedCases } : {}), match: findCapture(turn, home, relevant) });
    }
  });
  return { since, through, corpus: corpus.root, scan, duplicates,
    candidates: candidates.sort((a, b) => a.turn.at.localeCompare(b.turn.at) || a.id.localeCompare(b.id)) };
}

export function applyPlan(plan: Plan, corpusPath: string, home: string) {
  const corpus = openCorpus(corpusPath);
  if (plan.corpus !== corpus.root || !Array.isArray(plan.candidates))
    throw new Error("This plan belongs to a different private corpus or has an invalid candidate list.");
  const included = plan.candidates.filter((candidate) => candidate.decision === "include");
  const reviews = savedReviews(home);
  const result = {
    saved: [] as { id: string; host: Turn["host"]; match: Match["kind"]; reason: string }[],
    duplicates: [] as { id: string; existing: string }[],
    pending: plan.candidates.filter((candidate) => candidate.decision === "pending").length,
    excluded: plan.candidates.filter((candidate) => candidate.decision === "exclude").length,
  };
  if (included.length + result.pending + result.excluded !== plan.candidates.length)
    throw new Error("A plan decision must be pending, include, or exclude.");
  for (const candidate of included) {
    const { id, turn, project } = candidate;
    const words = candidate.words?.trim() || turn.text;
    const defect = candidate.defect?.trim() || words;
    if (id !== caseId(turn) || !project.trim() || !turn.text.includes(words) || !Number.isFinite(Date.parse(turn.at)))
      throw new Error("An included candidate has an invalid source or its words are not an exact excerpt.");
  }
  for (const candidate of included) {
    const { id, turn, project } = candidate;
    const words = candidate.words?.trim() || turn.text;
    const defect = candidate.defect?.trim() || words;
    const duplicate = duplicateOf({ ...turn, text: words }, project, corpus.cases) ??
      duplicateOf(turn, project, corpus.cases);
    if (duplicate) {
      result.duplicates.push({ id, existing: duplicate });
      continue;
    }
    let match = findCapture(turn, home, reviews);
    let capture: ReturnType<typeof captureFor> | null = null;
    if (match.kind === "matched") {
      try {
        capture = captureFor(turn, match);
      } catch (error) {
        if (!(error instanceof Error) ||
            !(/changed since capture|no longer available/.test(error.message) ||
              (error as NodeJS.ErrnoException).code === "ENOENT")) throw error;
        match = { kind: "flagged", reviewIds: match.reviewIds, reason: "The selected capture is missing or changed since it was recorded." };
      }
    }
    const page: Page | null = capture ? {
      key: id, project, width: capture.cell.width, whole: "whole.png",
      parts: capture.parts.map((_, index) => `part-${index + 1}.png`),
    } : null;
    const images = candidate.images.flatMap(({ digest, extension }, index) => {
      if (!/^[0-9a-f]{64}$/.test(digest) || !["png", "jpeg", "webp"].includes(extension) || !turn.imageDigests.includes(digest))
        throw new Error("A plan attachment is not tied to the source feedback.");
      const path = join(corpus.root, ".cache", "harvest-images", `${digest}.${extension}`);
      if (!existsSync(path) || realpathSync(path) !== path ||
          createHash("sha256").update(readFileSync(path)).digest("hex") !== digest) return [];
      return [{ path, name: `screenshot-${index + 1}.${extension}`, digest }];
    });
    if (images.length < candidate.images.length)
      match.reason += " One or more owner attachments could not be verified in the local cache.";
    const entry: Case = {
      id, at: turn.at, project, words, message: candidate.message, defect, screenshots: images.map(({ name }) => name),
      located: page && match.kind === "matched" ? {
        set: "held-out", page: id, whereOnPage: defect,
        bestImage: match.best > 0 ? page.parts[match.best - 1] ?? page.whole : page.whole,
      } : null,
      harvest: { host: turn.host, session: turn.session, messageId: turn.messageId,
        match: match.kind, reason: match.reason, reviewIds: match.reviewIds,
        ...(images.length ? { ownerCaptures: images.map(({ name, digest }) =>
          ownerCapture(name, digest, candidate.message, turn.messageId)) } : {}),
        ...(page && capture ? { loupeCapture: { page: page.key, cell: capture.cell.id, at: capture.createdAt, sha256: capture.cell.sha256 } } : {}),
      },
    };
    storeFeedback(corpus.root, entry, images, page && capture ? { page, whole: capture.whole, parts: capture.parts } : null);
    corpus.cases.push(entry);
    result.saved.push({ id, host: turn.host, match: match.kind, reason: match.reason });
  }
  return result;
}

async function main() {
  const { values } = parseArgs({ options: {
    corpus: { type: "string" }, plan: { type: "string" }, since: { type: "string" },
    "claude-home": { type: "string" }, "codex-home": { type: "string" }, apply: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log(help);
    return;
  }
  const home = loupeHome(process.env);
  const configured = values.corpus ?? readSettings(home).settings.corpus;
  if (!configured || !values.plan || !/^[a-z0-9][a-z0-9-]*$/.test(values.plan) ||
      (values.apply ? values.since !== undefined : !values.since || !Number.isFinite(Date.parse(values.since))))
    throw new Error(help);
  const corpus = openCorpus(realpathSync(configured)).root;
  const results = join(corpus, "results");
  if (!existsSync(results) || realpathSync(results) !== results) throw new Error("The corpus needs a real results/ directory.");
  const path = join(results, `${values.plan}.json`);
  if (values.apply) {
    if (realpathSync(path) !== path) throw new Error("The private plan must be a regular file in results/.");
    const result = applyPlan(JSON.parse(readFileSync(path, "utf8")), corpus, home);
    console.log(JSON.stringify(result, null, 2));
  } else {
    if (existsSync(path)) throw new Error("That private plan already exists. Choose a new name.");
    const plan = await preview(corpus, home, values["claude-home"] ?? join(homedir(), ".claude"),
      values["codex-home"] ?? process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      new Date(values.since!).toISOString(), new Date().toISOString());
    writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    console.log(JSON.stringify({ path, scan: plan.scan, candidates: plan.candidates.length,
      duplicates: plan.duplicates.length, matched: plan.candidates.filter((candidate) => candidate.match.kind === "matched").length }, null, 2));
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
