/**
 * The review record: what one of Loupe's reviewers looked at and said, saved when it finishes. The marker goes
 * first and the full record second, so a review still counts when the slower steps fail; the image copies come
 * last because nothing reads them at a stop.
 */
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { type Checkout, absent, changedSince, checkoutAt, dirtyFiles, newestChange } from "../hold/git";
import {
  type Baseline,
  type FileState,
  type Finished,
  type Host,
  type Review,
  type ReviewImage,
  type Reviewer,
  appendRow,
  appendSession,
  baselineFor,
  readReviews,
  reviewsFile,
} from "../hold/store";
import { type Opened, countFindings } from "./transcript";

const day = 24 * 60 * 60 * 1000;
/** How long the image copies are kept. A folder holding a file named `.keep` is kept for good. */
const keepDays = 30;
/** A capture is a few megabytes at most; anything far larger is not copied. */
const copyLimitBytes = 40 * 1024 * 1024;

/** A new baseline for a session in a checkout: the commit it is on, and the interface files already changed. */
export function writeBaseline(
  home: string,
  host: Host,
  session: string,
  checkout: Checkout,
  source: string,
  matches: (path: string) => boolean,
  at: Date,
): Baseline {
  const baseline: Baseline = {
    kind: "baseline",
    at: at.toISOString(),
    host,
    session,
    root: checkout.root,
    commonDir: checkout.commonDir,
    head: checkout.head,
    branch: checkout.branch,
    dirty: dirtyFiles(checkout, matches),
    source,
  };
  appendSession(home, baseline);
  return baseline;
}

type CaptureCell = { page?: unknown; width?: unknown; capture?: unknown; slices?: unknown };

/** The page and width of an image that sits in a Loupe capture folder, read from that folder's record. */
function captureDetails(): (image: string) => { page?: string; width?: number } {
  const records = new Map<string, Map<string, { page?: string; width?: number }>>();
  return (image) => {
    const captures = dirname(image);
    if (basename(captures) !== "captures") return {};
    const folder = dirname(captures);
    let cells = records.get(folder);
    if (!cells) {
      cells = new Map();
      records.set(folder, cells);
      try {
        const record = JSON.parse(readFileSync(join(folder, "record.json"), "utf8")) as { cells?: CaptureCell[] };
        for (const cell of Array.isArray(record.cells) ? record.cells : []) {
          const details = {
            ...(typeof cell.page === "string" ? { page: cell.page } : {}),
            ...(typeof cell.width === "number" ? { width: cell.width } : {}),
          };
          const slices = Array.isArray(cell.slices) ? (cell.slices as { capture?: unknown }[]) : [];
          for (const capture of [cell.capture, ...slices.map((slice) => slice?.capture)])
            if (typeof capture === "string") cells.set(basename(capture), details);
        }
      } catch {
        // A folder named `captures` with no readable record beside it is just a folder of images.
      }
    }
    return cells.get(basename(image)) ?? {};
  };
}

/** An id no saved review has: `r-` and four hex digits, or eight when those four are taken. */
function newId(home: string): string {
  const taken = new Set(readReviews(home).map((row) => row.id));
  for (const bytes of [2, 2, 2, 4, 4, 8]) {
    const id = `r-${randomBytes(bytes).toString("hex")}`;
    if (!taken.has(id) && !existsSync(join(home, "reviews", id))) return id;
  }
  return `r-${randomBytes(12).toString("hex")}`;
}

/** Deletes image copies older than the limit, at most once a day. */
function prune(home: string, at: Date) {
  const folder = join(home, "reviews");
  const stamp = join(folder, ".pruned");
  try {
    const last = Date.parse(readFileSync(stamp, "utf8"));
    if (Math.abs(at.getTime() - last) < day) return;
  } catch {
    // Never pruned.
  }
  writeFileSync(stamp, at.toISOString());
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("r-")) continue;
    const copies = join(folder, entry.name);
    if (existsSync(join(copies, ".keep"))) continue;
    if (at.getTime() - statSync(copies).mtimeMs > keepDays * day) rmSync(copies, { recursive: true, force: true });
  }
}

export type ReviewInput = {
  home: string;
  at: Date;
  host: Host;
  session: string;
  agent: string | null;
  reviewer: Reviewer;
  relayed: boolean;
  cwd: string;
  words: string;
  transcript: string | null;
  message: string | null;
  /** Finds what the reviewer opened and what it ran on. It is called after the marker is written, because it can be slow. */
  opened: () => Opened;
  matches: (path: string) => boolean;
};

/** Saves a review: the marker, then the record, then the image copies. Returns the record. */
export function saveReview(input: ReviewInput): Review {
  const { home, host, session } = input;
  // With links resolved, as git names a checkout's root, so the marker below can be matched to its checkout.
  let cwd = input.cwd;
  try {
    cwd = realpathSync(input.cwd);
  } catch {
    // A folder that is gone is named as it was given.
  }
  const at = input.at.toISOString();
  // A reviewer that finished is worth a marker even when git cannot be asked where it was.
  let checkout: Checkout | null = null;
  try {
    checkout = checkoutAt(cwd);
  } catch {
    checkout = null;
  }
  const id = newId(home);
  const marker: Finished = {
    kind: "finished",
    id,
    at,
    host,
    session,
    agent: input.agent,
    reviewer: input.reviewer,
    cwd,
    root: checkout?.root ?? null,
  };
  appendRow(reviewsFile(home), marker);

  let files: FileState = {};
  let lastChangeMs: number | null = null;
  // Whether every change has left a time on disk, so that a capture can be shown to be newer than the last one.
  let everyChangeDated = true;
  if (checkout) {
    const baseline = baselineFor(home, session, checkout.root, host);
    if (baseline) {
      const changed = changedSince(checkout, baseline, input.matches);
      files = changed.files;
      lastChangeMs = changed.lastChangeMs;
    } else {
      // Nothing says where this session began. What differs from the commit right now is the best account of
      // what the reviewer was shown, and the baseline written here sets the same files aside for later stops.
      // A change committed since the session began is not among them, and it may be the newest.
      files = writeBaseline(home, host, session, checkout, "review", input.matches, input.at).dirty;
      lastChangeMs = newestChange(checkout.root, Object.keys(files));
      everyChangeDated = false;
    }
  }
  // A file that was deleted, or renamed away, has no time left to read.
  if (Object.values(files).includes(absent)) everyChangeDated = false;

  const opened = input.opened();
  const details = captureDetails();
  const images: ReviewImage[] = [...new Set(opened.images.map((image) => resolve(cwd, image)))].map((path, index) => {
    const found = statSync(path, { throwIfNoEntry: false });
    const readable = found?.isFile() ?? false;
    // The number keeps two images of one name apart, and keeps the copies in the order opened.
    const name = `${String(index + 1).padStart(2, "0")}-${basename(path)}`;
    return {
      path,
      mtimeMs: readable ? found!.mtimeMs : null,
      bytes: readable ? found!.size : null,
      copy: readable && found!.size <= copyLimitBytes ? join("reviews", id, name) : null,
      ...details(path),
    };
  });
  const times = images.map((image) => image.mtimeMs).filter((time): time is number => time !== null);
  const newest = lastChangeMs;
  // A review that opened no image saw nothing, whatever changed. One whose images cannot be named or read may
  // have seen the change, and with no changed file on disk there is nothing for a capture to be older than.
  // Images older than a change that has a time are stale whatever else changed. Images newer than every such
  // time are known to follow the last change only when every change has left one.
  const imagesFresh =
    images.length === 0
      ? opened.unlisted
        ? null
        : false
      : newest === null || times.length === 0
        ? null
        : times.some((time) => time > newest)
          ? everyChangeDated
            ? true
            : null
          : false;

  const review: Review = {
    kind: "review",
    id,
    at,
    host,
    session,
    agent: input.agent,
    reviewer: input.reviewer,
    model: opened.model,
    effort: opened.effort,
    relayed: input.relayed,
    cwd,
    root: checkout?.root ?? null,
    commonDir: checkout?.commonDir ?? null,
    head: checkout?.head ?? null,
    files,
    lastChangeMs,
    images,
    unlisted: opened.unlisted && images.length === 0,
    imagesFresh,
    findings: countFindings(input.words),
    words: input.words,
    transcript: input.transcript,
    message: input.message,
  };
  appendRow(reviewsFile(home), review);

  try {
    for (const image of images) {
      if (!image.copy) continue;
      const copy = join(home, image.copy);
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(image.path, copy);
    }
    if (existsSync(join(home, "reviews"))) prune(home, input.at);
  } catch {
    // The record is saved. A copy that fails costs the picture, not the review.
  }
  return review;
}
