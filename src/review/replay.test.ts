import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tinyPng } from "../hold/test-support";
import { setups, type Transport } from "./client";
import { openCorpus, type Corpus } from "./corpus";
import {
  briefFrom,
  checkJudge,
  compare,
  costOf,
  main,
  regrade,
  replay,
  summarize,
} from "./replay";
import type { Grade, Result } from "./result";

const base = mkdtempSync(join(tmpdir(), "loupe-replay-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

let corpus: Corpus;
beforeEach(() => {
  const root = mkdtempSync(join(base, "corpus-"));
  const put = (folder: string, name: string, value: object) => {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, name), JSON.stringify(value));
    if (name === "page.json")
      writeFileSync(join(root, folder, "whole.png"), tinyPng);
  };
  const page = (key: string) => ({
    key,
    project: "demo-app",
    width: 1280,
    whole: "whole.png",
    parts: [],
  });
  for (const [index, key] of ["aaaa", "bbbb"].entries()) {
    put(`pages/${key}`, "page.json", page(key));
    put(`cases/m${index + 1}`, "case.json", {
      id: `m${index + 1}`,
      words: `Complaint ${index + 1}`,
      message: `Complaint ${index + 1}`,
      defect: "The row starts away from the page's edge.",
      at: "2026-12-01T00:00:00.000Z",
      project: "demo-app",
      screenshots: [],
      located: {
        set: "december",
        page: key,
        whereOnPage: "The second row",
        bestImage: "whole.png",
      },
    });
  }
  put("accepted/cccc", "page.json", { ...page("cccc"), complaints: [] });
  corpus = openCorpus(root);
});

type Body = {
  system?: string;
  output_config: { format?: { schema: { properties: object } } };
  messages: { content: { text?: string }[] }[];
};

/**
 * Stands in for the API. `review` is what the reviewer answers on its nth call; the judge names a complaint when the
 * review holds the word "row", and counts four findings, three of them real.
 */
function model(review: (call: number) => string | null) {
  const calls = { reviews: 0, named: 0, sound: 0 };
  const seen: string[] = [];
  const transport: Transport = async (raw) => {
    const body = raw as Body;
    const text = body.messages[0]!.content.map((one) => one.text ?? "").join(
      "\n",
    );
    const reply = (answer: string | null) => ({
      model: "claude-sonnet-5-6",
      stop_reason: answer === null ? "max_tokens" : "end_turn",
      content: [{ type: "text" as const, text: answer ?? "half" }],
      usage: { input_tokens: 1000, output_tokens: 100 },
    });
    const shape = body.output_config.format?.schema.properties;
    if (!shape) return reply(review(++calls.reviews));
    seen.push(text);
    if ("named" in shape) {
      calls.named += 1;
      const said = text.slice(text.indexOf("=== REVIEW ==="));
      return reply(
        JSON.stringify({
          named: said.includes("row") ? "yes" : "no",
          note: "",
        }),
      );
    }
    calls.sound += 1;
    return reply(JSON.stringify({ verdict: "fix", findings: 4, sound: 3 }));
  };
  return { calls, seen, transport };
}

const shipped = setups.shipped!;

test("a replay grades every case, run and accepted screen, and adds up its cost", async () => {
  const { calls, transport } = model((call) => `The row is off, ${call}`);
  const result = await replay(shipped, "december", 2, { corpus, transport });
  expect(calls).toEqual({ reviews: 6, named: 4, sound: 6 });
  expect(result.runs.map((run) => run.grades.map((one) => one.named))).toEqual([
    ["yes", "yes"],
    ["yes", "yes"],
  ]);
  expect(result.runs[0]!.accepted[0]!.sound).toEqual({
    verdict: "fix",
    findings: 4,
    sound: 3,
  });
  // Six reviews at 1,000 and 100 tokens on Sonnet, ten judgements on Opus.
  expect(result.cost).toBeCloseTo(6 * 0.003 + 10 * 0.006, 6);
  expect(summarize(result)).toContain("run 1: 2 named, 0 partly, 0 missed");
});

test("a review that was cut off is unfinished, never a miss, and is asked for again next time", async () => {
  const first = model((call) =>
    call === 1 ? null : `The row is off, ${call}`,
  );
  const options = { corpus, transport: first.transport };
  const stopped = await replay(shipped, "december", 1, options);
  expect(stopped.runs[0]!.grades.map((one) => one.named)).toEqual([
    null,
    "yes",
  ]);
  expect(summarize(stopped)).toContain("0 missed, 1 unfinished");

  const second = model(() => "The row is off again");
  const resumed = await replay(shipped, "december", 1, {
    corpus,
    transport: second.transport,
  });
  // Only the missing review is asked for, and its two judgements.
  expect(second.calls).toEqual({ reviews: 1, named: 1, sound: 1 });
  expect(resumed.runs[0]!.grades.map((one) => one.named)).toEqual([
    "yes",
    "yes",
  ]);
});

test("a finished replay is not reused: the next one asks for new reviews", async () => {
  const options = { corpus, transport: model(() => "The row").transport };
  await replay(shipped, "december", 1, options);
  const again = model(() => "The row");
  await replay(shipped, "december", 1, { corpus, transport: again.transport });
  expect(again.calls.reviews).toBe(3);
  // The same words about the same page keep their grade.
  expect(again.calls.named).toBe(0);
});

test("the token ceiling stops a replay, and running it again gets further", async () => {
  const options = {
    corpus,
    ceiling: 1,
    transport: model(() => "The row").transport,
  };
  const stopped = await replay(shipped, "december", 1, options);
  expect(stopped.runs[0]!.grades.every((one) => one.named === null)).toBe(true);
  const again = model(() => "The row");
  for (let turn = 0; turn < 12; turn += 1)
    await replay(shipped, "december", 1, {
      corpus,
      ceiling: 1,
      transport: again.transport,
    });
  expect(again.calls.named).toBe(2);
});

test("the judge sees the expected finding and review without the raw complaint or reviewer setup", async () => {
  const { seen, transport } = model(() => "The row is off");
  await replay({ ...shipped, name: "secret-setup" }, "december", 1, {
    corpus,
    transport,
  });
  expect(seen.some((text) => text.includes("Expected finding: The row starts away"))).toBe(true);
  expect(seen.join("\n")).not.toContain("Complaint 1");
  expect(seen.join("\n")).not.toContain("secret-setup");
  expect(seen.join("\n")).not.toContain("demo-app");
});

test("a saved result is graded again without asking for a review, and only its corpus is written to", async () => {
  const saved = await replay(shipped, "december", 1, {
    corpus,
    transport: model(() => "Nothing much").transport,
  });
  rmSync(join(corpus.root, ".cache"), { recursive: true });
  const { calls, transport } = model(() => "unused");
  const again = await regrade(saved, { corpus, transport });
  expect(calls.reviews).toBe(0);
  expect(calls.named).toBe(2);
  expect(again.setup.name).toBe("shipped-regraded");
  expect(readdirSync(corpus.root).sort()).toEqual([
    ".cache",
    "accepted",
    "cases",
    "pages",
  ]);
});

/** Twenty different grades: two cases in each of ten runs. */
const twenty = (named: (index: number) => Grade) => ({
  readBy: "a person",
  answers: Array.from({ length: 20 }, (_, index) => ({
    result: "saved",
    run: Math.floor(index / 2) + 1,
    case: `m${(index % 2) + 1}`,
    named: named(index),
  })),
});

test("the judge check passes at eighteen of twenty, fails below it, and refuses a short or repeated key", async () => {
  const saved = await replay(shipped, "december", 10, {
    corpus,
    transport: model(() => "The row is off").transport,
  });
  const options = { corpus, transport: model(() => "").transport };
  const check = (key: ReturnType<typeof twenty>) =>
    checkJudge(key, () => saved, options);
  const wrong = (count: number) =>
    twenty((index) => (index < count ? "no" : "yes"));
  expect(await check(wrong(2))).toMatchObject({ agreed: 18, passed: true });
  expect(await check(wrong(3))).toMatchObject({ agreed: 17, passed: false });
  const key = wrong(0);
  const short = { ...key, answers: key.answers.slice(1) };
  await expect(check(short)).rejects.toThrow("needs 20 different grades");
  const repeated = { ...key, answers: [...short.answers, short.answers[0]!] };
  await expect(check(repeated)).rejects.toThrow("it has 19 in 20");
});

const made = (name: string, runs: Grade[][]): Result => ({
  version: 1,
  setup: { name, model: "m", effort: "medium", brief: "", task: "" },
  judge: { model: "j", effort: "medium", promptVersion: "1" },
  set: "december",
  startedAt: "",
  runs: runs.map((grades) => ({
    pages: [],
    accepted: [],
    grades: grades.map((named, index) => ({
      case: `m${index + 1}`,
      named,
      note: "",
    })),
  })),
  usage: {
    reviewer: { inputTokens: 0, outputTokens: 0 },
    judge: { inputTokens: 0, outputTokens: 0 },
  },
  cost: 0,
});

test("a gap counts only when it is larger than the spread between identical runs", () => {
  const low = made("low", [
    ["no", "no", "yes"],
    ["no", "no", "yes"],
  ]);
  const high = made("high", [
    ["yes", "yes", "yes"],
    ["yes", "yes", "yes"],
  ]);
  const loose = made("loose", [
    ["yes", "yes", "yes"],
    ["no", "no", "yes"],
  ]);
  expect(compare(low, high)).toMatchObject({
    difference: 2,
    largerThanSpread: true,
    cases: [
      { case: "m1", before: "0/2", after: "2/2" },
      { case: "m2", before: "0/2", after: "2/2" },
    ],
  });
  expect(compare(low, loose).largerThanSpread).toBe(false);
  // One run a side has no spread to compare with.
  const once = (one: Result) => ({ ...one, runs: one.runs.slice(0, 1) });
  expect(compare(once(low), once(high)).largerThanSpread).toBe(false);
  expect(() => compare(low, made("other", [["yes"]]))).toThrow(
    "different cases",
  );
});

test("an earlier release's brief is read from history, and an unknown one stops the replay", () => {
  expect(briefFrom("HEAD")).toBe(shipped.brief());
  expect(() => briefFrom("no-such-release")).toThrow("no first-look brief");
});

test("a model with no known price has no cost rather than a free one", () => {
  expect(costOf("codex", { inputTokens: 1, outputTokens: 1 })).toBeNull();
});

test("a comparison refuses unfinished grades and different judges, and needs a spread on both sides", () => {
  const whole = made("whole", [
    ["yes", "yes"],
    ["yes", "yes"],
  ]);
  const cut = made("cut", [
    ["yes", "yes"],
    ["yes", "yes"],
  ]);
  cut.runs[1]!.grades[0]!.named = null;
  expect(() => compare(whole, cut)).toThrow("cut has unfinished grades");
  // A page whose findings were never judged is unfinished too, even with every complaint graded.
  const unsound = structuredClone(whole);
  unsound.runs[0]!.pages = [
    {
      page: "aaaa",
      answer: { finished: true, text: "", model: "m" },
      sound: null,
    },
  ];
  expect(() => compare(whole, unsound)).toThrow("unfinished grades");
  expect(summarize(cut)).toContain("no average, because 1 grades");
  const older = { ...whole, judge: { ...whole.judge, promptVersion: "0" } };
  expect(() => compare(older, whole)).toThrow("different judges");
  const once = made("once", [["no", "no"]]);
  expect(compare(once, whole).largerThanSpread).toBe(false);
});

test("a save that fails keeps the reviews, and one that works lets them go", async () => {
  const { calls, transport } = model(() => "The row");
  const options = { corpus, transport };
  const failing = replay(shipped, "december", 1, {
    ...options,
    save: () => {
      throw new Error("the disk is full");
    },
  });
  await expect(failing).rejects.toThrow("the disk is full");
  let saved = 0;
  await replay(shipped, "december", 1, {
    ...options,
    save: () => void saved++,
  });
  expect([calls.reviews, saved]).toEqual([3, 1]);
  await replay(shipped, "december", 1, options);
  expect(calls.reviews).toBe(6);
});

test("a result says which rules and pages it was held to, and an unknown page stops it", async () => {
  const options = { corpus, transport: model(() => "The row").transport };
  const { setup, runs } = await replay(shipped, "december", 1, {
    ...options,
    rules: "No dashes.",
    pages: ["aaaa"],
  });
  expect(setup).toMatchObject({
    name: "shipped-with-rules-some-pages",
    rules: "No dashes.",
    only: ["aaaa"],
  });
  expect(runs[0]!.grades.map((one) => one.case)).toEqual(["m1"]);
  await expect(
    replay(shipped, "december", 1, { ...options, pages: ["zzzz"] }),
  ).rejects.toThrow("no page zzzz");
});

test("replays that share a meter share the ceiling", async () => {
  const meter = { spent: 0 };
  const { calls, transport } = model(() => "The row");
  const options = { corpus, transport, meter, ceiling: 1 };
  await replay(shipped, "december", 1, options);
  const spent = calls.reviews;
  await replay(
    { ...shipped, name: "other", effort: "low" },
    "december",
    1,
    options,
  );
  expect(calls.reviews).toBe(spent);
});

test("a judge that never answered is told apart from one that disagrees", async () => {
  const saved = await replay(shipped, "december", 10, {
    corpus,
    transport: model(() => "The row is off").transport,
  });
  rmSync(join(corpus.root, ".cache"), { recursive: true });
  const checked = await checkJudge(
    twenty(() => "yes"),
    () => saved,
    {
      corpus,
      transport: async () => {
        throw new Error("no network");
      },
    },
  );
  expect(checked).toMatchObject({
    agreed: 0,
    unanswered: 20,
    passed: false,
  });
});

test("a regrade through another route asks again, records the route and still compares", async () => {
  const saved = await replay(shipped, "december", 1, {
    corpus,
    transport: model(() => "The row").transport,
  });
  expect(saved).not.toHaveProperty("route");
  const { calls, transport } = model(() => "unused");
  const routed = await regrade(saved, {
    corpus,
    transport,
    route: "openrouter",
  });
  expect(calls).toEqual({ reviews: 0, named: 2, sound: 3 });
  expect(routed.route).toBe("openrouter");
  expect(summarize(routed)).toContain("through openrouter");
  expect(compare(saved, routed).difference).toBe(0);
  const back = await regrade(routed, {
    corpus,
    transport: model(() => "unused").transport,
  });
  expect(back.route).toBe("openrouter");
});

test("a replay stopped on one route is not finished with reviews from the other", async () => {
  const stopped = model((call) => (call === 1 ? null : "The row"));
  await replay(shipped, "december", 1, {
    corpus,
    transport: stopped.transport,
  });
  const other = model(() => "The row");
  await replay(shipped, "december", 1, {
    corpus,
    transport: other.transport,
    route: "openrouter",
  });
  expect(other.calls.reviews).toBe(3);
});

test("--through openrouter sends every call there, saves the route, and counts each set's own tokens", async () => {
  const path = join(corpus.root, "cases", "m2", "case.json");
  const held = JSON.parse(readFileSync(path, "utf8"));
  held.located.set = "held-out";
  writeFileSync(path, JSON.stringify(held));

  const { transport } = model((call) => `The row, ${call}`);
  const hosts = new Set<string>();
  const reviewerSelections = new Set<string>();
  const network = spyOn(globalThis, "fetch").mockImplementation((async (
    url: string,
    request: { body: string },
  ) => {
    hosts.add(new URL(url).host);
    const body = JSON.parse(request.body);
    if (body.system) reviewerSelections.add(`${body.model}:${body.output_config.effort}`);
    const answer = await transport(body);
    return Response.json({ ...answer, provider: "Anthropic" });
  }) as unknown as typeof fetch);
  const printed: string[] = [];
  const log = spyOn(console, "log").mockImplementation((line: string) => {
    printed.push(line);
  });
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "key";
  try {
    const command = ["--corpus", corpus.root, "--setup", "shipped"];
    expect(
      await main([
        ...command, "--runs", "1", "--through", "openrouter",
        "--reviewer-model", "claude-opus-5-6", "--reviewer-effort", "high",
      ]),
    ).toBe(0);
    expect(await main([...command, "--through", "elsewhere"])).toBe(2);
  } finally {
    for (const one of [network, log, quiet]) one.mockRestore();
    if (before === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = before;
  }
  expect([...hosts]).toEqual(["openrouter.ai"]);
  expect([...reviewerSelections]).toEqual(["anthropic/claude-opus-5.6:high"]);
  const results = join(corpus.root, "results");
  const saved = readdirSync(results).map(
    (name) => JSON.parse(readFileSync(join(results, name), "utf8")) as Result,
  );
  expect(saved.map((one) => one.route)).toEqual(["openrouter", "openrouter"]);
  expect(saved[0]?.setup).toMatchObject({ model: "claude-opus-5-6", effort: "high" });
  // Two reviews and three grades for each set, at 1,100 tokens a call.
  expect(
    printed.map((text) => /asked for just now: (\d+)/.exec(text)?.[1]),
  ).toEqual(["5500", "5500"]);
});

test("changing pinned model or effort cannot reuse an interrupted review", async () => {
  const stopped = model((call) => (call === 1 ? null : "The row"));
  await replay(shipped, "december", 1, { corpus, transport: stopped.transport });

  const newModel = model(() => "A row");
  const newEffort = model(() => "Another row");
  const haiku = await replay(
    { ...shipped, model: "claude-haiku-5-5" },
    "december",
    1,
    { corpus, transport: newModel.transport },
  );
  const high = await replay(
    { ...shipped, effort: "high" },
    "december",
    1,
    { corpus, transport: newEffort.transport },
  );
  expect(newModel.calls.reviews).toBe(3);
  expect(newEffort.calls.reviews).toBe(3);
  expect(haiku.setup).toMatchObject({ model: "claude-haiku-5-5", effort: "medium" });
  expect(high.setup.effort).toBe("high");
  expect(haiku.costs?.reviewer).toBeCloseTo(0.00045, 6);
});

test("routing only the reviewer through OpenRouter keeps the judge on Anthropic", async () => {
  const { transport } = model(() => "The row");
  const requests: { host: string; judge: boolean }[] = [];
  const network = spyOn(globalThis, "fetch").mockImplementation((async (
    url: string,
    request: { body: string },
  ) => {
    const body = JSON.parse(request.body);
    const host = new URL(url).host;
    requests.push({ host, judge: !body.system });
    return Response.json({ ...await transport(body), provider: "Anthropic" });
  }) as unknown as typeof fetch);
  const printed = spyOn(console, "log").mockImplementation(() => {});
  const before = { anthropic: process.env.ANTHROPIC_API_KEY, router: process.env.OPENROUTER_API_KEY };
  process.env.ANTHROPIC_API_KEY = process.env.OPENROUTER_API_KEY = "test-key";
  try {
    expect(await main([
      "--corpus", corpus.root, "--setup", "slices", "--runs", "1",
      "--reviewer-through", "openrouter",
    ])).toBe(0);
    expect(requests.filter((one) => !one.judge).map((one) => one.host))
      .toEqual(["openrouter.ai", "openrouter.ai", "openrouter.ai"]);
    expect(requests.filter((one) => one.judge).map((one) => one.host))
      .toEqual(Array(5).fill("api.anthropic.com"));
    const results = join(corpus.root, "results");
    const saved = JSON.parse(readFileSync(join(results, readdirSync(results)[0]!), "utf8"));
    expect(saved).toMatchObject({
      route: "openrouter", judgeRoute: "anthropic",
      setup: { provider: "anthropic via OpenRouter" },
    });
  } finally {
    network.mockRestore();
    printed.mockRestore();
    if (before.anthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = before.anthropic;
    if (before.router === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = before.router;
  }
});

test("page rules reach only the reviewer of the corresponding page and are recorded", async () => {
  corpus.pages.get("aaaa")!.rules = "The primary controls stay visible.";
  const { transport } = model(() => "The row");
  const prompts: string[] = [];
  const result = await replay(shipped, "december", 1, {
    corpus,
    rules: "Use sentence case.",
    transport: async (raw) => {
      const body = raw as Body;
      if (body.system) {
        prompts.push(body.messages[0]!.content.map((item) => item.text ?? "").join("\n"));
      }
      return transport(raw);
    },
  });
  expect(prompts.filter((prompt) => prompt.includes("Use sentence case."))).toHaveLength(3);
  expect(prompts.filter((prompt) => prompt.includes("The primary controls stay visible."))).toHaveLength(1);
  expect(result.setup.pageRules).toEqual({ aaaa: "The primary controls stay visible." });
});
