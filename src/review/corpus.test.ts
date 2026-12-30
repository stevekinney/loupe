import { afterAll, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { tinyPng } from "../hold/test-support";
import { openCorpus, refusePublicFolder, scoredCases } from "./corpus";
import { importCorpus, shownAs } from "./import-corpus";

const base = mkdtempSync(join(tmpdir(), "loupe-corpus-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(base, "case-"));
});

const put = (path: string, value: unknown) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(
    full,
    Buffer.isBuffer(value) || typeof value === "string"
      ? value
      : JSON.stringify(value),
  );
};

const page = {
  key: "aaaa",
  project: "demo-app",
  width: 1280,
  whole: "whole.png",
  parts: ["part-1.png"],
};
const oneCase = {
  id: "m1",
  words: "Why is this so far over?",
  message: "Look. Why is this so far over?",
  defect: "The row starts away from the page's edge.",
  at: "2026-12-01T00:00:00.000Z",
  project: "demo-app",
  screenshots: [],
  located: {
    set: "december",
    page: "aaaa",
    whereOnPage: "The second row",
    bestImage: "part-1.png",
  },
};

const fill = () => {
  put("pages/aaaa/page.json", page);
  put("pages/aaaa/whole.png", tinyPng);
  put("pages/aaaa/part-1.png", tinyPng);
  put("cases/m1/case.json", oneCase);
  put("cases/m2/case.json", { ...oneCase, id: "m2", located: null });
};

test("a corpus is read whole, and only located cases of the asked set are scored", () => {
  fill();
  const corpus = openCorpus(root);
  expect(corpus.cases.map((one) => one.id)).toEqual(["m1", "m2"]);
  expect(scoredCases(corpus, "december").map((one) => one.id)).toEqual(["m1"]);
  expect(scoredCases(corpus, "held-out")).toEqual([]);
});

test.each([
  ["a page that isn't there", { page: "bbbb" }, "is not in pages"],
  [
    "an image its page doesn't have",
    { bestImage: "part-9.png" },
    "not an image",
  ],
  ["an unknown set", { set: "january" }, "its set is unknown"],
])("a case that names %s is refused", (_, change, message) => {
  fill();
  put("cases/m1/case.json", {
    ...oneCase,
    located: { ...oneCase.located, ...change },
  });
  expect(() => openCorpus(root)).toThrow(message);
});

test("a missing image, a file outside its folder and an unknown state are refused", () => {
  fill();
  put("cases/m1/case.json", { ...oneCase, screenshots: ["gone.png"] });
  expect(() => openCorpus(root)).toThrow("gone.png is missing");
  put("cases/m1/case.json", { ...oneCase, screenshots: ["../m2/case.json"] });
  expect(() => openCorpus(root)).toThrow("not a list of files");
  put("cases/m1/case.json", oneCase);
  put("accepted/aaaa/page.json", {
    ...page,
    parts: [],
    complaints: [{ id: "m1", state: "fine" }],
  });
  put("accepted/aaaa/whole.png", tinyPng);
  expect(() => openCorpus(root)).toThrow("ids and states");
});

test("a corpus inside a Loupe checkout is refused, even before its folder exists", () => {
  expect(() =>
    refusePublicFolder(join(repositoryRoot, "tmp", "no-such-corpus")),
  ).toThrow("public");
  expect(() => openCorpus(join(repositoryRoot, "src"))).toThrow("public");
});

test("the import copies images by name, keeps the judges' grades with their reviews, and leaves the rest of the corpus alone", () => {
  const gone = "/gone/scratch/pages/aaaa";
  put("complaints.json", [
    { id: "m1", ts: oneCase.at, quote: "x", defect: "y", where: "demo-app/a" },
    {
      id: "m2",
      ts: oneCase.at,
      quote: "Ugly.",
      defect: null,
      where: "other (worktree)",
    },
  ]);
  put("data/builder-inputs/shards/index.json", {
    m2: { text: "Ugly. Fix it." },
  });
  put("data/screenshots-all/m2-1.webp", "image");
  const replay = "data/full-page-replay";
  put(`${replay}/replay.json`, {
    cases: [
      {
        id: "m1",
        page: "aaaa",
        he_said: oneCase.words,
        defect: oneCase.defect,
        where_on_page: "The second row",
        project: "demo-app",
      },
    ],
    pages: [{ key: "aaaa", width: 1280 }],
  });
  put(`${replay}/judge/m1.json`, {
    part_where_it_shows_best: `${gone}/part-1.png`,
  });
  for (const folder of ["pages", "later"])
    for (const file of ["whole.png", "part-1.png"])
      put(`${replay}/${folder}/aaaa/${file}`, tinyPng);
  const lines = (entries: Record<string, unknown>) =>
    Object.entries(entries)
      .flatMap(([label, result], key) => [
        JSON.stringify({ type: "started", key, label }),
        JSON.stringify({ type: "result", key, result }),
      ])
      .join("\n");
  put(
    `${replay}/rounds-journal.jsonl`,
    lines({
      "look shipped aaaa": `In \`${gone}/whole.png\` the row is far over.`,
      "named m1": {
        results: [
          { review: 2, named: "no", note: "another setup" },
          { review: 1, named: "yes", note: "says so" },
        ],
      },
      "sound aaaa": {
        results: [{ review: 1, verdict: "fix", findings: 4, sound: 3 }],
      },
      "later aaaa": { complaints: [{ id: "m1", state: "gone" }] },
    }),
  );
  put(`${replay}/first-replay-journal.jsonl`, "");
  put("corpus/results/mine.json", "{}");
  put("corpus/pages/bbbb/page.json", { ...page, key: "bbbb", parts: [] });
  put("corpus/pages/bbbb/whole.png", tinyPng);

  const counts = importCorpus(join(root, "data"), join(root, "corpus"));
  expect(counts).toMatchObject({
    cases: 2,
    withScreenshot: 1,
    located: 1,
    pages: 2,
    accepted: 1,
    december: [
      { yes: 1, partly: 0, no: 0, unfinished: 0 },
      { unfinished: 1 },
      { unfinished: 1 },
    ],
  });
  const corpus = openCorpus(join(root, "corpus"));
  expect(corpus.cases[0]?.located?.bestImage).toBe("part-1.png");
  expect(corpus.cases[1]).toMatchObject({
    words: "Ugly.",
    message: "Ugly. Fix it.",
    project: "other",
    screenshots: ["screenshot-1.webp"],
  });
  const saved = readFileSync(
    join(root, "corpus/results/december-shipped.json"),
    "utf8",
  );
  expect(saved).toContain("In `whole.png` the row");
  expect(existsSync(join(root, "corpus/results/mine.json"))).toBe(true);

  // A second import from evidence that has lost an image would otherwise drop the corpus's copy.
  rmSync(join(root, "data/screenshots-all/m2-1.webp"));
  expect(() => importCorpus(join(root, "data"), join(root, "corpus"))).toThrow(
    "replaces nothing",
  );
  expect(openCorpus(join(root, "corpus")).cases[1]?.screenshots).toEqual([
    "screenshot-1.webp",
  ]);
});

test("a judge's number for a setup follows the rotation the reviews were shown in", () => {
  const order = ["a", "b", "c", "d"];
  // The second page starts three places on: d, a, b, c.
  expect(order.map((setup) => shownAs(order, 1, setup))).toEqual([2, 3, 4, 1]);
});
