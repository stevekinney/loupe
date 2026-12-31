/**
 * Everything the review record and the hold keep on disk, under `LOUPE_HOME` (default `~/.loupe`). The `.jsonl`
 * files are only ever appended to, one object per line, so two sessions writing at once cannot lose each
 * other's rows; a reader skips a line it cannot parse.
 */
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { type Patterns, defaultPatterns } from "./patterns";

export type Host = "claude" | "codex";
export type Reviewer = "first-look" | "ui-reviewer";

/** A path relative to the checkout root, with forward slashes, and its git blob id, or `-` when it does not exist. */
export type FileState = Record<string, string>;

/** What a checkout looked like when a session was first seen in it. Changes are measured from here. */
export type Baseline = {
  kind: "baseline";
  at: string;
  host: Host;
  session: string;
  root: string;
  commonDir: string;
  head: string | null;
  branch: string | null;
  /** Interface files that already differed from `head` when this row was written. */
  dirty: FileState;
  source: string;
};

export type Outcome = "allow" | "hold-first" | "hold-last" | "refuse";

/**
 * One answer the hold gave a session, kept so it can count its holds and never hold twice for one file state. An
 * `elsewhere` row is not an answer: it marks work the session left on another branch as logged, so that it is
 * logged once.
 */
export type Decision = {
  kind: "decision";
  at: string;
  host: Host;
  session: string;
  event: "stop" | "publish" | "elsewhere";
  root: string | null;
  state: string;
  stateKey: string | null;
  outcome: Outcome;
  reason: string | null;
  roundEnd: boolean;
};

export type ReviewImage = {
  path: string;
  mtimeMs: number | null;
  bytes: number | null;
  /** Where the copy is kept, relative to the state folder, or null when the image could not be read. */
  copy: string | null;
  page?: string;
  width?: number;
};

/** Written before anything slower, so a review still counts when its record fails to save. */
export type Finished = {
  kind: "finished";
  id: string;
  at: string;
  host: Host;
  session: string;
  agent: string | null;
  reviewer: Reviewer;
  cwd: string;
  root: string | null;
};

export type Review = {
  kind: "review";
  id: string;
  at: string;
  host: Host;
  session: string;
  agent: string | null;
  reviewer: Reviewer;
  /**
   * The model and effort that wrote the review, by its transcript. In a relayed review they are what the agent says
   * it ran on. Null when nothing says, and missing from a review saved before Loupe 0.28.0.
   */
  model?: string | null;
  effort?: string | null;
  /** The agent passed the reviewer's output along; the hook did not see the reviewer stop. */
  relayed: boolean;
  cwd: string;
  root: string | null;
  commonDir: string | null;
  head: string | null;
  /** The session's changed interface files as they stood when the reviewer finished. */
  files: FileState;
  lastChangeMs: number | null;
  images: ReviewImage[];
  /** The reviewer opened images, but its transcript does not say which files they were. */
  unlisted: boolean;
  /** Whether any image the reviewer opened was made after the last change. Null when that cannot be told. */
  imagesFresh: boolean | null;
  findings: number | null;
  words: string;
  transcript: string | null;
  message: string | null;
};

export type HoldRow = {
  at: string;
  host: Host;
  session: string | null;
  /** `elsewhere` is a stop that found interface work the session committed on a branch it has since left. */
  event: "stop" | "publish" | "elsewhere" | "error";
  root: string | null;
  project: string | null;
  live: boolean;
  state: string;
  stateKey: string | null;
  outcome: Outcome;
  would: Exclude<Outcome, "allow"> | null;
  reason: string | null;
  files: string[];
  fileCount: number;
  review: string | null;
  shared: boolean;
  reportLine: boolean;
  message: string | null;
  tool?: string;
  error?: string;
  ms: number;
  version: string;
};

export type Settings = {
  /** Local path to the existing private feedback corpus. */
  corpus?: string;
  interfaceFiles: Patterns;
  /** Main checkouts where the hold sends an agent back. Everywhere else it only logs. */
  live: string[];
};

/** The state folder. */
export const loupeHome = (env: NodeJS.ProcessEnv = process.env) =>
  env.LOUPE_HOME?.trim() ? env.LOUPE_HOME.trim() : join(homedir(), ".loupe");

/** The time now. `LOUPE_NOW` replaces the clock, so a test can place a review before or after a change. */
export const now = (env: NodeJS.ProcessEnv = process.env): Date => {
  const fixed = env.LOUPE_NOW ? new Date(env.LOUPE_NOW) : null;
  return fixed && !Number.isNaN(fixed.getTime()) ? fixed : new Date();
};

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** Reads `config.json`. `problems` names every entry that is not what it should be; the defaults stand in for those. */
export function readSettings(home: string): { settings: Settings; problems: string[]; exists: boolean } {
  const settings: Settings = { interfaceFiles: defaultPatterns, live: [] };
  const path = join(home, "config.json");
  if (!existsSync(path)) return { settings, problems: [], exists: false };
  const problems: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { settings, problems: [`config.json does not parse: ${(error as Error).message}`], exists: true };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return { settings, problems: ["config.json must hold one object."], exists: true };
  const entries = raw as Record<string, unknown>;
  if (entries.live !== undefined) {
    if (isStringList(entries.live)) settings.live = entries.live;
    else problems.push("live must be a list of checkout paths.");
  }
  if (entries.corpus !== undefined) {
    if (typeof entries.corpus === "string" && isAbsolute(entries.corpus)) settings.corpus = entries.corpus;
    else problems.push("corpus must be an absolute path to the private corpus.");
  }
  const patterns = entries.interfaceFiles;
  if (patterns !== undefined) {
    const given = patterns as Record<string, unknown> | null;
    if (given === null || typeof given !== "object" || Array.isArray(given)) {
      problems.push("interfaceFiles must hold include and exclude lists.");
    } else {
      const include = given.include === undefined ? defaultPatterns.include : given.include;
      const exclude = given.exclude === undefined ? defaultPatterns.exclude : given.exclude;
      if (isStringList(include) && isStringList(exclude)) settings.interfaceFiles = { include, exclude };
      else problems.push("interfaceFiles.include and interfaceFiles.exclude must be lists of patterns.");
    }
  }
  return { settings, problems, exists: true };
}

/** Appends one row. The write is a single call, so rows from two processes do not interleave. */
export function appendRow(path: string, row: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(row)}\n`);
}

const parseRows = <Row>(text: string): Row[] => {
  const rows: Row[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as Row);
    } catch {
      // A row cut short by a crash is not worth failing a stop over.
    }
  }
  return rows;
};

/** Every row of a `.jsonl` file, oldest first. With `tailBytes`, only the rows that start within the last bytes. */
export function readRows<Row>(path: string, tailBytes?: number): Row[] {
  if (!existsSync(path)) return [];
  if (tailBytes === undefined) return parseRows<Row>(readFileSync(path, "utf8"));
  const file = openSync(path, "r");
  try {
    const size = fstatSync(file).size;
    const start = Math.max(0, size - tailBytes);
    const buffer = Buffer.alloc(size - start);
    readSync(file, buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    // The first line of a tail is usually cut, so it is dropped unless the read began at the start of the file.
    return parseRows<Row>(start === 0 ? text : text.slice(text.indexOf("\n") + 1));
  } finally {
    closeSync(file);
  }
}

const sessionFile = (home: string, host: Host, session: string) =>
  join(home, "sessions", `${host}-${session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120)}.jsonl`);

export const reviewsFile = (home: string) => join(home, "reviews.jsonl");
export const holdsFile = (home: string) => join(home, "holds.jsonl");

/** One session's rows, oldest first. */
export const readSession = (home: string, host: Host, session: string) =>
  readRows<Baseline | Decision>(sessionFile(home, host, session));

export const appendSession = (home: string, row: Baseline | Decision) =>
  appendRow(sessionFile(home, row.host, row.session), row);

/** The newest baseline a session has for a checkout, or null. A session is looked up under either host. */
export function baselineFor(home: string, session: string, root: string, host?: Host): Baseline | null {
  const hosts: Host[] = host ? [host] : ["claude", "codex"];
  for (const candidate of hosts) {
    const rows = readSession(home, candidate, session);
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      if (row.kind === "baseline" && row.root === root) return row;
    }
  }
  return null;
}

/** The size of the tail of `reviews.jsonl` a stop reads. Reviews that matter to a stop are recent. */
const reviewTailBytes = 4 * 1024 * 1024;

/** The review rows and the markers, oldest first. */
export const readReviews = (home: string, everything = false) =>
  readRows<Review | Finished>(reviewsFile(home), everything ? undefined : reviewTailBytes);
