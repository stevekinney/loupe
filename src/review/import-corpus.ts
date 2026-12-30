/**
 * Fills the private corpus from the evidence of December 2026: `bun src/review/import-corpus.ts --from <data> --to
 * <corpus>`. It ran once, for that evidence, and can be deleted when the corpus no longer needs rebuilding from it.
 *
 * Paths inside the evidence point at folders that are gone, so only their last parts are used, and an image with no
 * copy beside the evidence stops the import. It never replaces anything: a case, page or result that is already in the
 * corpus stops it too, so rebuilding starts from a folder without them.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  openCorpus,
  refusePublicFolder,
  type AcceptedPage,
  type Case,
  type ComplaintState,
  type Page,
} from "./corpus";
import {
  countNamed,
  type Grade,
  type PageReview,
  type Result,
  type Run,
  type Sound,
} from "./result";

type SourceCase = {
  id: string;
  page: string;
  he_said: string;
  defect: string;
  where_on_page: string;
  project: string;
};
type SourcePage = { key: string; width: number };
type Named = { results: { review: number; named: Grade; note: string }[] };
type Sounds = { results: ({ review: number } & Sound)[] };
type Later = { complaints: { id: string; state: ComplaintState }[] };

const json = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

/** A workflow's journal as the result of each labelled call. */
function journal(path: string): Map<string, unknown> {
  const labels = new Map<string, string>();
  const results = new Map<string, unknown>();
  for (const line of readFileSync(path, "utf8").split("\n").filter(Boolean)) {
    const entry = JSON.parse(line) as {
      type: string;
      key: string;
      label?: string;
      result?: unknown;
    };
    if (entry.type === "started") labels.set(entry.key, entry.label ?? "");
    if (entry.type === "result")
      results.set(labels.get(entry.key) ?? "", entry.result);
  }
  return results;
}

/** The number a judge saw for one setup: each page's reviews were rotated by three places a page. */
export const shownAs = (
  order: readonly string[],
  pageIndex: number,
  setup: string,
) => {
  const shift = (pageIndex * 3) % order.length;
  return ((order.indexOf(setup) - shift + order.length) % order.length) + 1;
};

const roundsOrder = [
  "shipped",
  "piece_plain",
  "piece_rules",
  "plain_r2",
  "plain_r3",
  "rules_r2",
  "rules_r3",
];
const replayOrder = ["plain", "rules", "zoom", "rules_zoom"].flatMap((arm) => [
  `${arm} 1`,
  `${arm} 2`,
]);

export function importCorpus(from: string, to: string) {
  refusePublicFolder(to);
  const replay = join(from, "full-page-replay");
  const { cases: located, pages } = json<{
    cases: SourceCase[];
    pages: SourcePage[];
  }>(join(replay, "replay.json"));
  const complaints = new Map(
    json<
      {
        id: string;
        ts: string;
        quote: string;
        defect?: string | null;
        where: string;
      }[]
    >(join(from, "..", "complaints.json")).map((one) => [one.id, one]),
  );
  const messages = json<Record<string, { text: string }>>(
    join(from, "builder-inputs", "shards", "index.json"),
  );
  const absent = (path: string) => {
    if (existsSync(path))
      throw new Error(
        `${path} is already there, and an import replaces nothing`,
      );
    return path;
  };
  /** A new folder for one case or page. */
  const fresh = (...path: string[]) => {
    const folder = absent(join(to, ...path));
    mkdirSync(folder, { recursive: true });
    return folder;
  };
  mkdirSync(join(to, "results"), { recursive: true });
  const write = (path: string, value: unknown) =>
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

  const projects = new Map(located.map((one) => [one.page, one.project]));
  const copyPage = (source: string, target: string, page: SourcePage): Page => {
    const parts = readdirSync(source)
      .filter((file) => /^part-\d+\.png$/.test(file))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    for (const file of ["whole.png", ...parts])
      copyFileSync(join(source, file), join(target, file));
    return {
      key: page.key,
      project: projects.get(page.key) ?? "unknown",
      width: page.width,
      whole: "whole.png",
      parts,
    };
  };
  for (const page of pages) {
    const target = fresh("pages", page.key);
    write(
      join(target, "page.json"),
      copyPage(join(replay, "pages", page.key), target, page),
    );
  }

  const images = new Map<string, string[]>();
  for (const file of readdirSync(join(from, "screenshots-all")).sort()) {
    const id = /^(m\d+)-\d+\.\w+$/.exec(file)?.[1];
    if (id) images.set(id, [...(images.get(id) ?? []), file]);
  }
  const locatedById = new Map(located.map((one) => [one.id, one]));
  for (const id of new Set([...images.keys(), ...locatedById.keys()])) {
    const complaint = complaints.get(id);
    if (!complaint) throw new Error(`${id} is not in complaints.json`);
    const page = locatedById.get(id);
    const words = page?.he_said ?? complaint.quote;
    const target = fresh("cases", id);
    const screenshots = (images.get(id) ?? []).map((file, index) => {
      const name = `screenshot-${index + 1}${extname(file)}`;
      copyFileSync(join(from, "screenshots-all", file), join(target, name));
      return name;
    });
    let best = "whole.png";
    if (page) {
      const named = json<{ part_where_it_shows_best?: string | null }>(
        join(replay, "judge", `${id}.json`),
      ).part_where_it_shows_best;
      if (named) best = basename(named);
    }
    write(join(target, "case.json"), {
      id,
      words,
      message: messages[id]?.text || words,
      defect: page?.defect ?? complaint.defect ?? "",
      at: complaint.ts,
      project: page?.project ?? complaint.where.split(/[/\s]/)[0] ?? "unknown",
      screenshots,
      located: page
        ? {
            set: "december",
            page: page.page,
            whereOnPage: page.where_on_page,
            bestImage: best,
          }
        : null,
    } satisfies Case);
  }

  const rounds = journal(join(replay, "rounds-journal.jsonl"));
  const first = journal(join(replay, "first-replay-journal.jsonl"));
  for (const page of pages) {
    const source = join(replay, "later", page.key);
    if (!existsSync(source)) continue;
    const judged = rounds.get(`later ${page.key}`) as Later | undefined;
    if (!judged) throw new Error(`no judgement of the later ${page.key}`);
    const target = fresh("accepted", page.key);
    write(join(target, "page.json"), {
      ...copyPage(source, target, page),
      complaints: judged.complaints.map(({ id, state }) => ({ id, state })),
    } satisfies AcceptedPage);
  }

  const recorded = (
    results: Map<string, unknown>,
    order: readonly string[],
    setup: string,
  ): Run => ({
    accepted: [],
    pages: pages.map((page, index): PageReview => {
      const text = results.get(`look ${setup} ${page.key}`);
      const shown = shownAs(order, index, setup);
      const sound = (
        results.get(`sound ${page.key}`) as Sounds | undefined
      )?.results.find((one) => one.review === shown);
      return {
        page: page.key,
        answer:
          typeof text === "string"
            ? {
                finished: true,
                // The reviewers named files by folders that are gone.
                text: text.replace(/\/[^\s`]*\/(?=[\w-]+\.png)/g, ""),
                model: "claude-sonnet-5-6",
              }
            : { finished: false, reason: "no review was saved" },
        sound: sound
          ? {
              verdict: sound.verdict,
              findings: sound.findings,
              sound: sound.sound,
            }
          : null,
      };
    }),
    grades: located.map((one) => {
      const index = pages.findIndex((page) => page.key === one.page);
      const grade = (
        results.get(`named ${one.id}`) as Named | undefined
      )?.results.find((row) => row.review === shownAs(order, index, setup));
      return {
        case: one.id,
        named: grade?.named ?? null,
        note: grade?.note ?? "no grade was saved",
      };
    }),
  });
  const save = (name: string, runs: Run[]) =>
    write(absent(join(to, "results", `${name}.json`)), {
      version: 1,
      setup: {
        name,
        model: "claude-sonnet-5-6",
        effort: "medium",
        brief: "Loupe's first-look agent, run as a Claude Code subagent",
        task: "See the plan, under What a reviewer does with a whole page",
      },
      judge: {
        model: "opus",
        effort: "unrecorded",
        promptVersion: "december-subagent, all of a page's reviews at once",
      },
      set: "december",
      startedAt: "2026-12-23T00:00:00.000Z",
      runs,
      usage: {
        reviewer: { inputTokens: 0, outputTokens: 0 },
        judge: { inputTokens: 0, outputTokens: 0 },
      },
      cost: null,
    } satisfies Result);
  const shipped = [recorded(rounds, roundsOrder, "shipped")];
  const slices = ["plain 1", "plain 2"].map((setup) =>
    recorded(first, replayOrder, setup),
  );
  save("december-shipped", shipped);
  save("december-slices", slices);

  const corpus = openCorpus(to);
  return {
    cases: corpus.cases.length,
    withScreenshot: corpus.cases.filter((one) => one.screenshots.length).length,
    screenshots: corpus.cases.flatMap((one) => one.screenshots).length,
    withoutWholeMessage: corpus.cases.filter((one) => !messages[one.id]?.text)
      .length,
    located: corpus.cases.filter((one) => one.located).length,
    pages: corpus.pages.size,
    accepted: corpus.accepted.size,
    noDefect: corpus.cases.filter((one) => !one.defect).length,
    stillFaulty: [...corpus.accepted.values()].filter((page) =>
      page.complaints.some((one) => one.state === "still_there"),
    ).length,
    december: [...shipped, ...slices].map(countNamed),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { from: { type: "string" }, to: { type: "string" } },
  });
  if (!values.from || !values.to) {
    console.error(
      "usage: bun src/review/import-corpus.ts --from <data> --to <corpus>",
    );
    process.exit(2);
  }
  console.log(
    JSON.stringify(
      importCorpus(resolve(values.from), resolve(values.to)),
      null,
      2,
    ),
  );
}
