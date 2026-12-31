/**
 * The score: how many past complaints a reviewer setup names when it is shown the page as it was before the person
 * complained, beside how much it raises on screens they accepted.
 *
 *   with-anthropic-credentials bun src/review/replay.ts --corpus <path> --setup shipped --runs 3
 *   … --corpus <path> --setup shipped --brief-from v0.22.1   the same setup with an earlier release's brief
 *   … --corpus <path> --regrade <result>                     a saved result's reviews, graded again by the stored judge
 *   … --corpus <path> --check-judge                          the stored judge against the answer key
 *   bun src/review/replay.ts … --through openrouter          the same models and judge, paid with OpenRouter credit
 *   bun src/review/replay.ts --corpus <path> --compare <result> <result>
 *
 * It calls the Anthropic API, so it spends API credit and none of a Claude subscription's limit. `--through openrouter`
 * sends the same calls, with the private screens and words in them, through OpenRouter. `shipped-codex` reviews
 * through Codex and is still judged through the API. Everything it writes goes under the corpus, because it
 * describes private screens; what it prints holds counts and case ids only.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { repositoryRoot } from "../generate/generate";
import {
  efforts,
  look,
  providerFor,
  routes,
  sendThrough,
  setups,
  type Route,
  type Setup,
  type Transport,
} from "./client";
import {
  caseSets,
  openCorpus,
  scoredCases,
  type Corpus,
  type Page,
} from "./corpus";
import { judge, judgeNamed, judgeSound, type Judgement } from "./judge";
import {
  countNamed,
  type CaseGrade,
  type Finished,
  type Grade,
  type PageReview,
  type Result,
  type Run,
  type Unfinished,
  type Usage,
} from "./result";

const concurrency = 4;
export const defaultCeiling = 6_000_000;

/** Dollars for a million input and output tokens, at list price in December 2026. */
const prices: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.10, 0.50],
  "claude-sonnet-5-6": [2, 10],
  "claude-opus-5-6": [4, 20],
};

export function costOf(model: string | null, usage: Usage): number | null {
  if (usage.billedCost !== undefined) return usage.billedCost;
  // Haiku prices each request by its input length.
  const longHaikuRequest = model === "claude-haiku-5-5" && usage.inputTokens > 100_000;
  const price = longHaikuRequest
    ? ([0.50, 2.50] as const)
    : model ? prices[model] : undefined;
  if (!price) return null;
  const [input, output] = price;
  return (usage.inputTokens * input + usage.outputTokens * output) / 1e6;
}

/** Runs `work` over `items`, a few at a time, keeping their order. */
async function each<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]!);
      }
    }),
  );
  return results;
}

type Options = {
  corpus: Corpus;
  transport?: Transport;
  reviewerTransport?: Transport;
  reviewerRoute?: Route;
  allowReviewerRetention?: boolean;
  /** What `transport` goes through, for the record. Anthropic when it is left out. */
  route?: Route;
  /** Starts no call once this many tokens are spent. Calls already under way still finish. */
  ceiling?: number;
  /** Tokens spent so far. Replays given the same one share the ceiling. */
  meter?: { spent: number };
  log?: (line: string) => void;
};

/**
 * Spends tokens on behalf of one replay. It keeps every finished answer in the corpus's `.cache` folder, so a replay
 * that was stopped picks up where it was and no review is ever graded twice.
 */
class Spender {
  reviewerCost: number | null = 0;
  reviewer: Usage = { inputTokens: 0, outputTokens: 0 };
  judge: Usage = { inputTokens: 0, outputTokens: 0 };
  /** Answers taken from a stopped replay instead of asked for. */
  kept = 0;
  /** Tokens really spent. A kept answer is counted in the result's cost and never against the ceiling. */
  private readonly meter: { spent: number };
  private readonly folder: string;

  constructor(private readonly options: Options) {
    this.meter = options.meter ?? { spent: 0 };
    this.folder = join(options.corpus.root, ".cache");
    mkdirSync(this.folder, { recursive: true });
  }

  private path(key: unknown, route = this.options.route ?? "anthropic"): string {
    // An answer from one route never stands in for one from another, so no replay mixes the two.
    const hash = new Bun.CryptoHasher("sha256").update(
      JSON.stringify(route === "anthropic" ? key : [route, key]),
    );
    return join(this.folder, `${hash.digest("hex").slice(0, 32)}.json`);
  }

  /** `keep` says whether an answer is worth keeping. One that is not is asked for again next time. */
  async ask<T extends { usage: Usage }>(
    who: "reviewer" | "judge",
    key: unknown,
    keep: (answer: T) => boolean,
    call: () => Promise<T>,
    reviewerModel?: string | null,
  ): Promise<T | { failed: string }> {
    const path = this.path(key, who === "reviewer" ? this.options.reviewerRoute : undefined);
    let answer: T;
    if (existsSync(path)) {
      answer = JSON.parse(readFileSync(path, "utf8")) as T;
      if (who === "reviewer") this.kept += 1;
    } else {
      if (this.meter.spent >= (this.options.ceiling ?? defaultCeiling))
        return { failed: "the token ceiling was reached" };
      try {
        answer = await call();
      } catch (error) {
        return { failed: (error as Error).message };
      }
      this.meter.spent += answer.usage.inputTokens + answer.usage.outputTokens;
      if (keep(answer)) {
        // Renamed into place, so a process stopped here leaves no half-written answer to trip over.
        writeFileSync(`${path}.part`, JSON.stringify(answer));
        renameSync(`${path}.part`, path);
      }
    }
    if (who === "reviewer") {
      const cost = costOf(reviewerModel ?? null, answer.usage);
      this.reviewerCost =
        cost === null || this.reviewerCost === null
          ? null
          : this.reviewerCost + cost;
    }
    this[who].inputTokens += answer.usage.inputTokens;
    this[who].outputTokens += answer.usage.outputTokens;
    return answer;
  }

  forget(key: unknown): void {
    rmSync(this.path(key, this.options.reviewerRoute), { force: true });
  }

  async judged<T>(
    key: unknown,
    call: () => Promise<Judgement<T>>,
  ): Promise<{ value: T | null; reason: string }> {
    const answer = await this.ask<Judgement<T>>(
      "judge",
      ["judge", judge, key],
      (one) => one.value !== null,
      call,
    );
    return "failed" in answer ? { value: null, reason: answer.failed } : answer;
  }
}

type Answers = Map<string, Finished | Unfinished>;

/** Grades one run's reviews. `answers` and `accepted` hold a review by the key of its page. */
async function grade(
  spender: Spender,
  options: Options,
  set: Result["set"],
  answers: Answers,
  accepted: Answers,
): Promise<Run> {
  const { corpus, transport } = options;
  const sound = async (
    folder: "pages" | "accepted",
    page: Page,
    answer: Finished | Unfinished,
  ): Promise<PageReview> => ({
    page: page.key,
    answer,
    sound: answer.finished
      ? (
          await spender.judged(["sound", folder, page.key, answer.text], () =>
            judgeSound(
              join(corpus.root, folder, page.key),
              page,
              answer.text,
              transport,
            ),
          )
        ).value
      : null,
  });
  const grades = await each(
    scoredCases(corpus, set).filter((one) => answers.has(one.located.page)),
    async (one): Promise<CaseGrade> => {
      const answer = answers.get(one.located.page)!;
      if (!answer.finished)
        return { case: one.id, named: null, note: answer.reason };
      const { value, reason } = await spender.judged(
        ["named", one, answer.text],
        () =>
          judgeNamed(
            corpus.root,
            one,
            corpus.pages.get(one.located.page)!,
            answer.text,
            transport,
          ),
      );
      return {
        case: one.id,
        named: value?.named ?? null,
        note: value?.note ?? reason,
      };
    },
  );
  return {
    grades,
    pages: await each([...answers], ([key, answer]) =>
      sound("pages", corpus.pages.get(key)!, answer),
    ),
    accepted: await each([...accepted], ([key, answer]) =>
      sound("accepted", corpus.accepted.get(key)!, answer),
    ),
  };
}

const finish = (
  spender: Spender,
  setup: Result["setup"],
  set: Result["set"],
  startedAt: string,
  runs: Run[],
  reviewed: boolean,
  route: Route = "anthropic",
  judgeRoute: Route = route,
): Result => {
  const reviewer = reviewed ? spender.reviewerCost : 0;
  const judging = costOf(judge.model, spender.judge);
  return {
    version: 1,
    setup,
    judge: { ...judge },
    ...(route === "openrouter" ? { route } : {}),
    ...(judgeRoute !== route ? { judgeRoute } : {}),
    set,
    startedAt,
    runs,
    usage: { reviewer: spender.reviewer, judge: spender.judge },
    costs: { reviewer, judge: judging },
    cost: reviewer === null || judging === null ? null : reviewer + judging,
  };
};

export async function replay(
  setup: Setup,
  set: Result["set"],
  runs: number,
  options: Options & {
    rules?: string;
    pages?: string[];
    /** Called with the result before its reviews are forgotten, so a failed save loses nothing. */
    save?: (result: Result) => void;
  },
): Promise<Result> {
  const { corpus, rules, transport } = options;
  for (const key of options.pages ?? [])
    if (!corpus.pages.has(key) && !corpus.accepted.has(key))
      throw new Error(`there is no page ${key} in the corpus`);
  const startedAt = new Date().toISOString();
  const spender = new Spender(options);
  const brief = setup.brief();
  const wanted = new Set(
    scoredCases(corpus, set).map((one) => one.located.page),
  );
  const only = (page: Page) =>
    !options.pages || options.pages.includes(page.key);
  const pages = [...corpus.pages.values()].filter(
    (page) => wanted.has(page.key) && only(page),
  );
  const accepted = [...corpus.accepted.values()].filter(only);
  const finished: Run[] = [];
  const lookKeys: unknown[] = [];
  for (let run = 1; run <= runs; run += 1) {
    const review = async (folder: "pages" | "accepted", page: Page) => {
      const { host, model, effort } = setup;
      const effectiveRules = [rules, page.rules].filter(Boolean).join("\n\n") || undefined;
      const retention = options.allowReviewerRetention ? { allowReviewerRetention: true } : {};
      const key = [
        "look",
        set,
        { host, model, effort, brief, rules: effectiveRules, ...retention },
        setup.task(page),
        folder,
        page.key,
        run,
      ];
      lookKeys.push(key);
      const got = await spender.ask(
        "reviewer",
        key,
        ({ answer }) => answer.finished,
        () =>
          look(
            { ...setup, brief: () => brief },
            page,
            join(corpus.root, folder, page.key),
            { rules: effectiveRules, transport: options.reviewerTransport ?? transport },
          ),
        setup.host === "codex" ? null : model,
      );
      return [
        page.key,
        "failed" in got
          ? { finished: false as const, reason: got.failed }
          : got.answer,
      ] as const;
    };
    const answers = new Map(await each(pages, (page) => review("pages", page)));
    const onAccepted = new Map(
      await each(accepted, (page) => review("accepted", page)),
    );
    const graded = await grade(spender, options, set, answers, onAccepted);
    finished.push(graded);
    options.log?.(`run ${run}: ${describeRun(graded)}`);
  }
  const result = finish(
    spender,
    {
      name: [
        setup.name,
        rules || [...pages, ...accepted].some((page) => page.rules) ? "with-rules" : "",
        options.pages ? "some-pages" : "",
      ]
        .filter(Boolean)
        .join("-"),
      model: setup.model ?? setup.host,
      effort: setup.effort ?? "the host's own",
      provider: providerFor(setup.host, setup.model, options.reviewerRoute ?? options.route ?? "anthropic"),
      ...(options.allowReviewerRetention ? { allowReviewerRetention: true } : {}),
      brief,
      task: pages[0] ? setup.task(pages[0]) : "",
      ...(rules ? { rules } : {}),
      pageRules: Object.fromEntries([...pages, ...accepted].flatMap((page) =>
        page.rules ? [[page.key, page.rules]] : [],
      )),
      ...(options.pages ? { only: options.pages } : {}),
    },
    set,
    startedAt,
    finished,
    true,
    options.reviewerRoute ?? options.route,
    options.route,
  );
  if (spender.kept)
    options.log?.(
      `${spender.kept} reviews are from the replay that stopped, and the rest are new`,
    );
  options.save?.(result);
  // Only a stopped replay may reuse a review. The next whole one asks again, or its runs would be copies of these.
  if (!unfinishedIn(result)) for (const key of lookKeys) spender.forget(key);
  return result;
}

export async function regrade(
  saved: Result,
  options: Options,
): Promise<Result> {
  const spender = new Spender(options);
  const byPage = (reviews: PageReview[]): Answers =>
    new Map(reviews.map((one) => [one.page, one.answer]));
  const runs: Run[] = [];
  for (const run of saved.runs)
    runs.push(
      await grade(
        spender,
        options,
        saved.set,
        byPage(run.pages),
        byPage(run.accepted),
      ),
    );
  return finish(
    spender,
    { ...saved.setup, name: `${saved.setup.name}-regraded` },
    saved.set,
    new Date().toISOString(),
    runs,
    false,
    // The reviews keep the route they came by.
    saved.route ?? options.route,
    options.route,
  );
}

/** Grades read by hand against the images: which review, which case, and what it should get. */
export type AnswerKey = {
  readBy: string;
  answers: { result: string; run: number; case: string; named: Grade }[];
};

/** How many different grades a key needs before agreeing with it means anything. */
export const judgeSample = 20;
/** The share of the key the judge has to agree with, 18 of its 20 grades. */
export const judgeBar = 0.9;

export async function checkJudge(
  key: AnswerKey,
  results: (name: string) => Result,
  options: Options,
) {
  const distinct = new Set(
    key.answers.map((one) => JSON.stringify([one.result, one.run, one.case])),
  ).size;
  if (distinct < judgeSample || distinct < key.answers.length)
    throw new Error(
      `the answer key needs ${judgeSample} different grades and no repeats: it has ${distinct} in ${key.answers.length}`,
    );
  const spender = new Spender(options);
  const cases = new Map(options.corpus.cases.map((one) => [one.id, one]));
  const rows = await each(key.answers, async (entry) => {
    const one = cases.get(entry.case);
    const page = one?.located && options.corpus.pages.get(one.located.page);
    const answer = results(entry.result).runs[entry.run - 1]?.pages.find(
      (review) => review.page === page?.key,
    )?.answer;
    if (!one?.located || !page || !answer?.finished)
      throw new Error(
        `the answer key names a review that isn't there: ${entry.case}`,
      );
    const located = { ...one, located: one.located };
    const { value, reason } = await spender.judged(
      ["named", located, answer.text],
      () =>
        judgeNamed(
          options.corpus.root,
          located,
          page,
          answer.text,
          options.transport,
        ),
    );
    return {
      case: entry.case,
      key: entry.named,
      judge: value?.named ?? null,
      ...(value ? {} : { reason }),
    };
  });
  const agreed = rows.filter((row) => row.key === row.judge).length;
  const unanswered = rows.filter((row) => row.judge === null).length;
  return {
    agreed,
    of: rows.length,
    /** Grades the judge never gave. Any at all means the check has to be run again, not that the judge is wrong. */
    unanswered,
    passed: !unanswered && rows.length > 0 && agreed / rows.length >= judgeBar,
    disagreements: rows.filter((row) => row.key !== row.judge),
    cost: costOf(judge.model, spender.judge),
  };
}

const total = (values: number[]) => values.reduce((sum, one) => sum + one, 0);
const mean = (values: number[]) =>
  values.length ? total(values) / values.length : 0;
const spread = (values: number[]) =>
  values.length ? Math.max(...values) - Math.min(...values) : 0;
const round = (value: number) => Math.round(value * 10) / 10;

const ungraded = (result: Result) =>
  total(result.runs.map((run) => countNamed(run).unfinished));
const unfinishedIn = (result: Result) =>
  total(
    result.runs.map(
      (run) =>
        countNamed(run).unfinished +
        [...run.pages, ...run.accepted].filter((one) => !one.sound).length,
    ),
  );

function findings(reviews: PageReview[]) {
  const judged = reviews.flatMap((one) => (one.sound ? [one.sound] : []));
  return {
    perPage: round(mean(judged.map((one) => one.findings))),
    soundPercent: Math.round(
      (100 * total(judged.map((one) => one.sound))) /
        Math.max(1, total(judged.map((one) => one.findings))),
    ),
  };
}

function describeRun(run: Run): string {
  const { yes, partly, no, unfinished } = countNamed(run);
  const pages = findings(run.pages);
  const accepted = findings(run.accepted);
  return `${yes} named, ${partly} partly, ${no} missed, ${unfinished} unfinished of ${run.grades.length}; ${pages.perPage} findings a page, ${pages.soundPercent}% real; ${run.accepted.length ? `${accepted.perPage} on accepted screens, ${accepted.soundPercent}% real` : "no accepted screens"}`;
}

export function summarize(result: Result): string {
  const named = result.runs.map((run) => countNamed(run).yes);
  const { reviewer, judge: judging } = result.usage;
  const unfinished = ungraded(result);
  const listPrice = (cost: number | null) =>
    cost === null ? "unavailable" : `$${cost.toFixed(2)}`;
  return [
    `${result.setup.name}, ${result.setup.model}, ${result.setup.effort} effort, ${result.set} set${result.route ? `, through ${result.route}` : ""}`,
    ...result.runs.map(
      (run, index) => `  run ${index + 1}: ${describeRun(run)}`,
    ),
    unfinished
      ? `  named in full: no average, because ${unfinished} grades are unfinished. Run it again to finish them`
      : `  named in full: ${round(mean(named))} on average, ${spread(named)} between the best and worst run`,
    ...(result.costs
      ? [
          `  list price: reviewer ${listPrice(result.costs.reviewer)}, judge ${listPrice(result.costs.judge)}`,
        ]
      : []),
    `  tokens: ${total(Object.values(reviewer))} reviewing, ${total(Object.values(judging))} judging; cost: ${result.cost === null ? "the reviewer's host doesn't say" : `$${result.cost.toFixed(2)}`}`,
  ].join("\n");
}

/** Two results on the same set, case by case. A gap no larger than either one's own spread says nothing. */
export function compare(before: Result, after: Result) {
  if (before.set !== after.set)
    throw new Error("the two results are on different sets");
  if (JSON.stringify(before.judge) !== JSON.stringify(after.judge))
    throw new Error(
      "the two results were graded by different judges. Grade the older one again with --regrade",
    );
  for (const one of [before, after])
    if (unfinishedIn(one))
      throw new Error(`${one.setup.name} has unfinished grades`);
  const ids = (result: Result) =>
    [
      ...new Set(
        result.runs.flatMap((run) => run.grades.map((one) => one.case)),
      ),
    ].sort();
  if (ids(before).join() !== ids(after).join())
    throw new Error("the two results are on different cases");
  const named = (result: Result) =>
    result.runs.map((run) => countNamed(run).yes);
  const share = (result: Result, id: string) => {
    const got = result.runs
      .flatMap((run) => run.grades)
      .filter((one) => one.case === id && one.named !== null);
    return `${got.filter((one) => one.named === "yes").length}/${got.length}`;
  };
  const difference = mean(named(after)) - mean(named(before));
  const noise = Math.max(spread(named(before)), spread(named(after)));
  return {
    before: { setup: before.setup.name, named: named(before) },
    after: { setup: after.setup.name, named: named(after) },
    difference: round(difference),
    spreadBetweenIdenticalRuns: noise,
    // One run has no spread to measure against, on either side.
    largerThanSpread:
      Math.min(before.runs.length, after.runs.length) > 1 &&
      Math.abs(difference) > noise,
    cases: ids(before)
      .map((id) => ({
        case: id,
        before: share(before, id),
        after: share(after, id),
      }))
      .filter((one) => one.before !== one.after),
  };
}

/** The first look's brief as a release or commit had it. */
export function briefFrom(reference: string): string {
  const shown = spawnSync(
    "git",
    ["show", `${reference}:plugins/loupe/agents/first-look.md`],
    { cwd: repositoryRoot, encoding: "utf8" },
  );
  if (shown.status !== 0)
    throw new Error(
      `no first-look brief at ${reference}: ${shown.stderr.trim()}`,
    );
  return shown.stdout.replace(/^---\n[\s\S]*?\n---\n/, "");
}

const usage =
  "usage: bun src/review/replay.ts --corpus <path> (--setup <name> [--reviewer-host <anthropic|codex> --reviewer-model <id> --reviewer-effort <level>] [--runs 3] [--brief-from <ref>] [--rules <file>] [--pages <key,key>] [--set <december|held-out>] | --regrade <result> | --check-judge | --compare <result> <result>) [--through <anthropic|openrouter>] [--reviewer-through <anthropic|openrouter>] [--allow-reviewer-retention] [--ceiling <tokens>]";

export async function main(given: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: given,
    allowPositionals: true,
    options: {
      corpus: { type: "string" },
      setup: { type: "string" },
      "reviewer-host": { type: "string" },
      "reviewer-model": { type: "string" },
      "reviewer-effort": { type: "string" },
      runs: { type: "string", default: "3" },
      "brief-from": { type: "string" },
      rules: { type: "string" },
      pages: { type: "string" },
      set: { type: "string" },
      regrade: { type: "string" },
      "check-judge": { type: "boolean" },
      compare: { type: "boolean" },
      through: { type: "string", default: "anthropic" },
      "reviewer-through": { type: "string" },
      "allow-reviewer-retention": { type: "boolean" },
      ceiling: { type: "string", default: String(defaultCeiling) },
    },
  });
  if (!values.corpus) {
    console.error(usage);
    return 2;
  }
  const corpus = openCorpus(values.corpus);
  const results = join(corpus.root, "results");
  const load = (name: string) =>
    JSON.parse(readFileSync(join(results, `${name}.json`), "utf8")) as Result;
  const route = routes.find((one) => one === values.through);
  const reviewerRoute = routes.find((one) => one === (values["reviewer-through"] ?? route));
  if (!route || !reviewerRoute) {
    console.error(usage);
    return 2;
  }
  const allowReviewerRetention = values["allow-reviewer-retention"];
  if (allowReviewerRetention && reviewerRoute !== "openrouter") {
    console.error("--allow-reviewer-retention requires an OpenRouter reviewer");
    return 2;
  }
  const meter = { spent: 0 };
  const options: Options = {
    corpus,
    transport: sendThrough(route),
    reviewerTransport: sendThrough(reviewerRoute, allowReviewerRetention),
    allowReviewerRetention,
    reviewerRoute,
    route,
    ceiling: Number(values.ceiling),
    meter,
    log: (line) => console.error(line),
  };
  const runs = Number(values.runs);
  if (!(Number(values.ceiling) > 0) || !Number.isInteger(runs) || runs < 1) {
    console.error(usage);
    return 2;
  }
  let counted = 0;
  const save = (result: Result) => {
    const fresh = meter.spent - counted;
    counted = meter.spent;
    const name = `${result.setup.name.replaceAll(/[^A-Za-z0-9.-]/g, "-")}-${result.set}-${result.startedAt.slice(0, 19).replaceAll(":", "")}`;
    mkdirSync(results, { recursive: true });
    writeFileSync(
      join(results, `${name}.json`),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    console.log(
      `${summarize(result)}\n  asked for just now: ${fresh} tokens, the rest was already in the cache\n  saved as ${name}`,
    );
    return unfinishedIn(result) ? 1 : 0;
  };

  if (values.compare) {
    const [before, after] = positionals;
    if (!before || !after) {
      console.error(usage);
      return 2;
    }
    console.log(JSON.stringify(compare(load(before), load(after)), null, 2));
    return 0;
  }
  if (values["check-judge"]) {
    const key = JSON.parse(
      readFileSync(join(results, "judge-key.json"), "utf8"),
    ) as AnswerKey;
    const checked = await checkJudge(key, load, options);
    console.log(JSON.stringify(checked, null, 2));
    return checked.passed ? 0 : 1;
  }
  if (values.regrade) return save(await regrade(load(values.regrade), options));

  const named = values.setup ? setups[values.setup] : undefined;
  if (!named) {
    console.error(`${usage}\nsetups: ${Object.keys(setups).join(", ")}`);
    return 2;
  }
  const host = values["reviewer-host"] ?? named.host;
  const model = values["reviewer-model"];
  const effort = efforts.find((level) => level === values["reviewer-effort"]);
  const overriding = ["reviewer-host", "reviewer-model", "reviewer-effort"].some(
    (flag) => Object.hasOwn(values, flag),
  );
  if (
    overriding &&
    ((host !== "anthropic" && host !== "codex") ||
      !model || !/^[a-z0-9][a-z0-9._-]*$/.test(model) || !effort)
  ) {
    console.error("Pin a reviewer with --reviewer-model and --reviewer-effort. The host must be anthropic or codex.");
    return 2;
  }
  const reference = values["brief-from"];
  const older = reference ? briefFrom(reference) : null;
  const setup: Setup = {
    ...named,
    ...(model && effort && (host === "anthropic" || host === "codex")
      ? { host, model, effort, name: `${named.name}-${host}-${model}-${effort}` }
      : {}),
  };
  if (older) {
    setup.name = `${setup.name}-${reference}`;
    setup.brief = () => older;
  }
  const sets = [...caseSets]
    .reverse()
    .filter((set) => !values.set || values.set === set)
    .filter((set) => scoredCases(corpus, set).length);
  if (!sets.length) {
    console.error("the corpus has no located cases in that set");
    return 2;
  }
  let code = 0;
  for (const set of sets)
    await replay(setup, set, runs, {
      ...options,
      rules: values.rules ? readFileSync(values.rules, "utf8") : undefined,
      pages: values.pages
        ?.split(",")
        .map((key) => key.trim())
        .filter(Boolean),
      save: (result) => {
        code = Math.max(code, save(result));
      },
    });
  return code;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
