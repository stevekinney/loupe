/**
 * The private corpus the score reads: complaints about screens, the pages they were about, and screens nobody
 * complained about. This module owns the format, so the importer, the replay and anything later agree on it.
 *
 * The corpus lives in its own private repository and never in this one, which is public. `openCorpus` refuses a
 * folder inside a Loupe checkout.
 *
 *   cases/<id>/case.json      one complaint, with its screenshots beside it
 *   pages/<key>/page.json     one whole-page capture, with whole.png and its screen-height parts beside it
 *   accepted/<key>/page.json  the same, for a screen that was shown and drew no complaint
 *   results/<name>.json       one replay, see replay.ts
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export const complaintStates = ["gone", "still_there", "cannot_tell"] as const;
export type ComplaintState = (typeof complaintStates)[number];

export const caseSets = ["december", "held-out"] as const;

export const reviewOutcomes = ["unknown", "not-captured", "missed", "already-raised"] as const;

export type OwnerCapture = {
  image: string;
  sha256: string;
  source: "attachment" | "browser-comment";
  browser?: {
    url: string;
    viewport: { width: number; height: number };
    point: { x: number; y: number };
    target: string;
  };
};

export type Case = {
  id: string;
  /** The person's own words about the fault, which is what a judge is shown. */
  words: string;
  /** The whole message those words came from. */
  message: string;
  /** What was wrong, in one line. Empty where nobody wrote one, which only a case with no page may be. */
  defect: string;
  /** When they said it, as an ISO time. */
  at: string;
  project: string;
  /** Screenshots the person attached, as file names beside case.json. */
  screenshots: string[];
  /** Present on feedback saved in a working session. Historical imported cases have no intake metadata. */
  intake?: {
    page: string;
    state: string;
    reviewOutcome: (typeof reviewOutcomes)[number];
    capture: { cell: string; width: number; theme: string; revision: { sha: string; dirty: boolean } | null } | null;
    reviews: {
      id: string;
      at: string;
      host: string;
      reviewer: string;
      revision: string | null;
      openedCapture: boolean;
      words: string;
    }[];
    evidenceGaps: string[];
  };
  /** Backfill provenance and the evidence for, or gap preventing, a capture match. */
  harvest?: {
    host: "claude" | "codex";
    session: string;
    messageId: string;
    match: "matched" | "flagged";
    reason: string;
    reviewIds: string[];
    ownerCaptures?: OwnerCapture[];
    /** A clean capture of the same observed state. It can be linked even if the complaint is too vague to score. */
    loupeCapture?: { page: string; cell: string; at: string; sha256: string };
  };
  /** Where the fault is, for a case whose whole page was found. Only a located case can be scored. */
  located: null | {
    set: (typeof caseSets)[number];
    page: string;
    whereOnPage: string;
    /** The image of the page the fault shows best in, as a file name beside page.json. */
    bestImage: string;
  };
};

/** The visible browser state at intake, rather than a full-document capture. */
export type BrowserViewport = {
  url: string;
  height: number;
  scrollX: number;
  scrollY: number;
  capturedAt: string;
};

export type Page = {
  key: string;
  project: string;
  /** The width of the browser window the page was captured at. */
  width: number;
  /** The clean capture, as a file name beside page.json. */
  whole: string;
  viewport?: BrowserViewport;
  /** Screen-height pieces of the page at full size, from the top. Empty for a page one screen high. */
  parts: string[];
};

/** A screen counted as accepted. A fault in `complaints` that is still there is a real fault, not a false alarm. */
export type AcceptedPage = Page & {
  complaints: { id: string; state: ComplaintState }[];
};

export type Corpus = {
  root: string;
  cases: Case[];
  pages: Map<string, Page>;
  accepted: Map<string, AcceptedPage>;
};

const identifier = /^[a-z0-9][a-z0-9-]*$/;
const fileName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

type Fields = Record<string, unknown>;

function check(condition: unknown, where: string, message: string): void {
  if (!condition) throw new Error(`${where}: ${message}`);
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isFiles = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every((file) => typeof file === "string" && fileName.test(file));

function read(path: string): Fields {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Fields;
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
  throw new Error(`${path}: not an object`);
}

function readCase(folder: string, id: string): Case {
  const path = join(folder, "case.json");
  const value = read(path);
  check(value.id === id, path, `its id is not its folder's name, ${id}`);
  for (const field of ["words", "message", "project"])
    check(isText(value[field]), path, `${field} is missing`);
  check(typeof value.defect === "string", path, "defect is missing");
  check(
    isText(value.at) && !Number.isNaN(Date.parse(value.at)),
    path,
    "at is not a time",
  );
  check(isFiles(value.screenshots), path, "screenshots is not a list of files");
  for (const file of value.screenshots as string[])
    check(existsSync(join(folder, file)), path, `${file} is missing`);
  const located = value.located as Fields | null | undefined;
  check(located !== undefined, path, "located is missing");
  if (located) {
    check(isText(value.defect), path, "a located case needs its defect");
    check(
      caseSets.includes(located.set as "december"),
      path,
      "its set is unknown",
    );
    for (const field of ["page", "whereOnPage", "bestImage"])
      check(isText(located[field]), path, `located.${field} is missing`);
  }
  return value as Case;
}

function readPage(folder: string, key: string): Page {
  const path = join(folder, "page.json");
  const value = read(path);
  check(value.key === key, path, `its key is not its folder's name, ${key}`);
  check(isText(value.project), path, "project is missing");
  check(
    typeof value.width === "number" && value.width > 0,
    path,
    "width is not a number",
  );
  check(isFiles([value.whole]), path, "whole is not a file");
  check(isFiles(value.parts), path, "parts is not a list of files");
  if (value.viewport !== undefined) {
    const viewport = value.viewport as Fields | null;
    check(viewport && isText(viewport.url) && /^https?:\/\//.test(viewport.url) &&
      typeof viewport.height === "number" && Number.isSafeInteger(viewport.height) && viewport.height > 0 &&
      typeof viewport.scrollX === "number" && Number.isFinite(viewport.scrollX) &&
      typeof viewport.scrollY === "number" && Number.isFinite(viewport.scrollY) &&
      isText(viewport.capturedAt) && Number.isFinite(Date.parse(viewport.capturedAt)) &&
      (value.parts as string[]).length === 0, path, "invalid browser viewport capture");
  }
  for (const file of [value.whole as string, ...(value.parts as string[])])
    check(existsSync(join(folder, file)), path, `${file} is missing`);
  return value as Page;
}

const folders = (path: string) =>
  existsSync(path)
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

/** Throws when `path` is inside a Loupe checkout, whose repository is public. */
export function refusePublicFolder(path: string): void {
  let folder = path;
  while (!existsSync(folder)) folder = dirname(folder);
  folder = realpathSync(folder);
  for (;;) {
    if (existsSync(join(folder, "plugins", "loupe", "agents")))
      throw new Error(
        `${path} is inside a Loupe checkout, which is public. Keep the corpus in its own private repository.`,
      );
    if (dirname(folder) === folder) return;
    folder = dirname(folder);
  }
}

/** Reads and checks the whole corpus. Throws on the first thing that is wrong, naming the file. */
export function openCorpus(root: string): Corpus {
  refusePublicFolder(root);
  check(existsSync(join(root, "cases")), root, "there is no cases folder here");
  const load = <T>(name: string, one: (folder: string, id: string) => T) =>
    folders(join(root, name)).map((id) => {
      check(identifier.test(id), join(root, name, id), "not a plain name");
      return [id, one(join(root, name, id), id)] as const;
    });
  const pages = new Map(load("pages", readPage));
  const cases = load("cases", readCase).map(([, value]) => value);
  for (const { id, located, harvest, screenshots } of cases) {
    for (const capture of harvest?.ownerCaptures ?? []) {
      check(screenshots.includes(capture.image), `cases/${id}`, "owner capture is not an attached screenshot");
    }
    if (harvest?.loupeCapture)
      check(pages.has(harvest.loupeCapture.page), `cases/${id}`, "linked Loupe capture is missing");
    if (!located) continue;
    const page = pages.get(located.page);
    check(page, `cases/${id}`, `its page ${located.page} is not in pages`);
    check(
      page && [page.whole, ...page.parts].includes(located.bestImage),
      `cases/${id}`,
      `${located.bestImage} is not an image of its page`,
    );
  }
  const accepted = new Map(
    load("accepted", (folder, key) => {
      const page = readPage(folder, key) as AcceptedPage;
      check(
        Array.isArray(page.complaints) &&
          page.complaints.every(
            (one) => isText(one.id) && complaintStates.includes(one.state),
          ),
        join(folder, "page.json"),
        "complaints is not a list of ids and states",
      );
      return page;
    }),
  );
  return { root, cases, pages, accepted };
}

export type LocatedCase = Case & { located: NonNullable<Case["located"]> };

/** The cases a replay can score, in one of the two sets. */
export const scoredCases = (
  corpus: Corpus,
  set: (typeof caseSets)[number],
): LocatedCase[] =>
  corpus.cases.filter((one): one is LocatedCase => one.located?.set === set);
