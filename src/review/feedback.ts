import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync,
  rmSync, statSync, writeFileSync,
} from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkoutAt } from "../hold/git";
import { type Io, processIo } from "../hold/io";
import { loupeHome, now, readReviews, readSettings } from "../hold/store";
import { captureBytes } from "./capture-bytes";
import { browserFrame, browserPair, codexBrowserPair } from "./browser-feedback";
import type { VerificationRecord } from "../verify/record";
import { type Case, type Page, refusePublicFolder, reviewOutcomes } from "./corpus";

const usage = `ui-verify feedback [--corpus <private corpus>] [--record <folder> --cell <id>]
                   [--image <file>]... [--review <id>]...
                   [--browser-shot <token> --browser-comment <number> --same-visible-state]
                   [--clean-viewport <file> --annotated-viewport <file> --same-visible-state]

Saves one design concern locally and prints its case ID. Pass a JSON object on standard input:
  words, message, defect, project, page, state (non-empty strings)
  whereOnPage (optional, defaults to defect)
  reviewOutcome (optional: unknown, not-captured, missed, already-raised)
  evidenceNote (optional explanation of missing evidence)

Use the rejected version. --record and --cell preserve the selected capture and its slices.
--image preserves a screenshot or mockup outside a Loupe capture. --review links a specific
saved review from this checkout. If evidence is missing, omit its option and explain the gap.
For Codex browser comments, pass a screenshot token from your live-tab capture and the
owner's comment number. Both images are read from the current thread. Verify that the
viewport still shows the commented state before passing --same-visible-state.
For an explicit pair of image files, also pass browserViewport on standard input with
url, width, height, scrollX, scrollY and capturedAt. Use PNG or JPEG viewport images.
Configure an absolute private corpus path as "corpus" in Loupe's config.json to omit --corpus.`;

function writeJson(path: string, value: unknown) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export function feedbackMain(args: string[], io: Io = processIo()): number {
  const { values } = parseArgs({
    args,
    options: {
      corpus: { type: "string" },
      record: { type: "string" },
      cell: { type: "string" },
      image: { type: "string", multiple: true },
      review: { type: "string", multiple: true },
      "browser-shot": { type: "string" },
      "browser-comment": { type: "string" },
      "same-visible-state": { type: "boolean" },
      "clean-viewport": { type: "string" },
      "annotated-viewport": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    io.out(usage);
    return 0;
  }

  const home = loupeHome(io.env);
  const configured = values.corpus ?? readSettings(home).settings.corpus;
  if (!configured) throw new Error('Set "corpus" in Loupe’s config.json or pass --corpus with the private corpus folder.');
  const corpus = realpathSync(resolve(io.cwd, configured));
  refusePublicFolder(corpus);
  // A configured corpus must already exist. Never create one incidentally in the working checkout.
  const input: unknown = JSON.parse(io.input());
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Feedback must be a JSON object on standard input.");
  const fields = input as Record<string, unknown>;
  function field(name: string): string {
    const value = fields[name];
    if (typeof value !== "string" || !value.trim()) throw new Error(`Feedback needs a non-empty ${name}.`);
    return value;
  }
  const words = field("words");
  const message = field("message");
  const defect = field("defect");
  const project = field("project");
  const page = field("page");
  const state = field("state");
  const whereOnPage = fields.whereOnPage === undefined ? defect : field("whereOnPage");
  const evidenceNote = fields.evidenceNote === undefined ? null : field("evidenceNote");
  const reviewOutcome = fields.reviewOutcome === undefined ? "unknown" : field("reviewOutcome");
  const outcome = reviewOutcomes.find((candidate) => candidate === reviewOutcome);
  if (!outcome)
    throw new Error(`reviewOutcome must be one of ${reviewOutcomes.join(", ")}.`);

  if (Boolean(values.record) !== Boolean(values.cell)) throw new Error("Pass --record and --cell together.");
  const shot = values["browser-shot"];
  const comment = values["browser-comment"];
  const cleanViewport = values["clean-viewport"];
  const annotatedViewport = values["annotated-viewport"];
  if (Boolean(shot) !== Boolean(comment) || Boolean(cleanViewport) !== Boolean(annotatedViewport))
    throw new Error("Pass --browser-shot with --browser-comment, or both viewport image files.");
  if ((shot && cleanViewport) || ((shot || cleanViewport) && values.record))
    throw new Error("Choose one source for the replay capture.");
  if ((shot || cleanViewport) && !values["same-visible-state"])
    throw new Error("Confirm the clean viewport shows the commented state with --same-visible-state.");
  const browser = shot && comment ? codexBrowserPair(shot, comment, io.env) : null;
  if (browser && !browser.commentWords.includes(words.trim()))
    throw new Error("The recorded words must be an exact excerpt of the selected browser comment.");
  const pair = browser ?? (cleanViewport && annotatedViewport ? browserPair(
      readFileSync(resolve(io.cwd, cleanViewport)), readFileSync(resolve(io.cwd, annotatedViewport)),
      browserFrame(fields.browserViewport, (fields.browserViewport as { capturedAt?: unknown } | undefined)?.capturedAt),
    ) : null);
  const recordFolder = values.record ? realpathSync(resolve(io.cwd, values.record)) : null;
  const record: VerificationRecord | null = recordFolder
    ? JSON.parse(readFileSync(join(recordFolder, "record.json"), "utf8"))
    : null;
  const cell = record?.cells.find((entry) => entry.id === values.cell);
  if (recordFolder && (!cell || !Number.isFinite(cell.width) || cell.width <= 0))
    throw new Error("The named capture cell with a valid width was not found.");
  const whole = cell && recordFolder ? captureBytes(recordFolder, cell.capture, cell.sha256) : null;
  const parts = cell && recordFolder
    ? (cell.slices ?? []).map((slice) => captureBytes(recordFolder, slice.capture, slice.sha256))
    : [];

  const images = (values.image ?? []).map((argument, index) => {
    const path = resolve(io.cwd, argument);
    const extension = extname(path).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(extension) || !statSync(path, { throwIfNoEntry: false })?.isFile())
      throw new Error(`--image must name a PNG, JPEG or WebP file: ${argument}`);
    return { path, name: `screenshot-${index + 1}${extension}` };
  });

  const reviewIds = [...new Set(values.review ?? [])];
  const checkout = reviewIds.length ? checkoutAt(io.cwd) : null;
  const saved = reviewIds.length ? readReviews(home, true) : [];
  const captures = whole ? [whole, ...parts] : [];
  const evidencePaths = new Map(captures.map(({ source, bytes }) => [source, bytes]));
  if (reviewIds.length) {
    for (const { path } of images) evidencePaths.set(realpathSync(path), readFileSync(path));
  }
  const reviews = reviewIds.map((id) => {
    const review = saved.find((entry) => entry.kind === "review" && entry.id === id);
    if (review?.kind !== "review" || !checkout || review.root !== checkout.root)
      throw new Error(`Review ${id} was not found in this checkout.`);
    const openedCapture = review.images.some((image) => {
      if (!image.copy) return false;
      const copy = join(home, image.copy);
      const source = existsSync(image.path) ? realpathSync(image.path) : image.path;
      const original = evidencePaths.get(source);
      return original !== undefined && existsSync(copy) && readFileSync(copy).equals(original);
    });
    return {
      id, at: review.at, host: review.host, reviewer: review.reviewer, revision: review.head,
      openedCapture, words: review.words,
    };
  });
  if ((reviewOutcome === "missed" || reviewOutcome === "already-raised") && !reviews.length)
    throw new Error("Link a saved review before marking what it missed or already raised.");

  const id = `feedback-${randomUUID()}`;
  const partNames = parts.map((_, index) => `part-${index + 1}.png`);
  const savedPage: Page | null = pair ? {
    key: id, project, width: pair.frame.width, whole: pair.clean.name, parts: [],
    viewport: { url: pair.frame.url, height: pair.frame.height, scrollX: pair.frame.scrollX,
      scrollY: pair.frame.scrollY, capturedAt: pair.frame.capturedAt },
  } : cell ? { key: id, project, width: cell.width, whole: "whole.png", parts: partNames } : null;
  const attachments: FeedbackImage[] = pair ? [pair.annotated, ...images] : images;
  const entry: Case = {
    id, words, message, defect, project, at: now(io.env).toISOString(),
    screenshots: attachments.map(({ name }) => name),
    located: savedPage ? { set: "held-out", page: savedPage.key, whereOnPage, bestImage: savedPage.whole } : null,
    intake: {
      page, state, reviewOutcome: outcome,
      capture: cell ? { cell: cell.id, width: cell.width, theme: cell.theme, revision: record?.commit ?? null } : null,
      reviews,
      evidenceGaps: [
        ...(!savedPage ? ["No clean capture was supplied."] : []),
        ...(!savedPage && !attachments.length ? ["No screenshot was supplied."] : []),
        ...(!reviews.length ? ["No review was linked."] : []),
        ...(cell && reviews.length && !reviews.some((review) => review.openedCapture)
          ? ["The saved review images could not be matched to the selected capture."] : []),
        ...(evidenceNote ? [evidenceNote] : []),
      ],
    },
  };

  storeFeedback(corpus, entry, attachments, savedPage && (pair || whole)
    ? { page: savedPage, whole: pair?.clean.bytes ?? whole!.bytes, parts: parts.map(({ bytes }) => bytes) }
    : null);
  io.out(`Saved Loupe feedback ${id}.`);
  return 0;
}

type FeedbackImage = { path: string; name: string } | { bytes: Buffer; name: string };

/** Publish a corpus case and its copies. Both intake paths use the same ordering and cleanup. */
export function storeFeedback(
  corpus: string,
  entry: Case,
  images: FeedbackImage[],
  capture: { page: Page; whole: Buffer; parts: Buffer[] } | null,
) {
  const id = entry.id;
  refusePublicFolder(corpus);
  const cases = join(corpus, "cases");
  const pages = join(corpus, "pages");
  for (const directory of [cases, pages]) {
    if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory() || realpathSync(directory) !== directory)
      throw new Error("The private corpus must contain real cases/ and pages/ directories.");
  }
  // Publish the case last so the corpus reader never sees a case pointing to a page still being written.
  const temporary = mkdtempSync(join(corpus, ".feedback-"));
  const stagedCase = join(temporary, "case");
  const stagedPage = join(temporary, "page");
  const destinationPage = join(pages, id);
  let pagePublished = false;
  try {
    mkdirSync(stagedCase, { mode: 0o700 });
    for (const image of images) {
      const destination = join(stagedCase, image.name);
      if ("bytes" in image) writeFileSync(destination, image.bytes, { mode: 0o600 });
      else copyFileSync(image.path, destination);
    }
    writeJson(join(stagedCase, "case.json"), entry);
    if (capture) {
      mkdirSync(stagedPage, { mode: 0o700 });
      writeFileSync(join(stagedPage, capture.page.whole), capture.whole);
      capture.parts.forEach((bytes, index) => writeFileSync(join(stagedPage, capture.page.parts[index]!), bytes));
      writeJson(join(stagedPage, "page.json"), capture.page);
      renameSync(stagedPage, destinationPage);
      pagePublished = true;
    }
    renameSync(stagedCase, join(cases, id));
  } catch (error) {
    if (pagePublished) rmSync(destinationPage, { recursive: true, force: true });
    throw error;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
