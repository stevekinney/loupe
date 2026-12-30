/**
 * The two commands an agent runs about a review: `handoff` prints the report line, and `review --import` saves a
 * reviewer's words when no hook saw the reviewer stop.
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkoutAt } from "../hold/git";
import { type Io, processIo } from "../hold/io";
import { interfaceMatcher } from "../hold/patterns";
import { type Host, baselineFor, loupeHome, now, readSettings } from "../hold/store";
import { handoff, sessionsFrom } from "./handoff";
import { saveReview } from "./record";

export const handoffUsage = `ui-verify handoff [--session <id>]

Prints one line for the checkout you are in, from its newest saved review: what was reviewed, when, and whether
files have changed since. End a hand-off of interface work with that line. With no review on record, end it with
"Not reviewed by Loupe:" and the reason instead.`;

export const reviewUsage = `ui-verify review --import <file|-> [--reviewer first-look|ui-reviewer] [--image <path>]... [--model <model>] [--effort <effort>] [--session <id>] [--host claude|codex]

Saves a reviewer's words as a review of the checkout you are in, when no hook saved them: pass the reviewer's whole
answer as a file, or - for standard input, and --image once for each image it opened. An image is never taken
from the answer's text. --model and --effort are what the reviewer ran on, as far as you know. Prints the report line.`;

// The command is named by its arguments alone: it is run as a script, and no `ui-verify` is on anyone's path.
const noReviewHint = `No review of this checkout is saved. End your message with "Not reviewed by Loupe:" and the reason, or save the reviewer's answer by running this same script with: review --import <file> --image <path>`;

/** `ui-verify handoff`. Prints the report line and exits 0. */
export function handoffMain(args: string[], io: Io = processIo()): number {
  const { values } = parseArgs({ args, options: { session: { type: "string" }, help: { type: "boolean", default: false } } });
  if (values.help) {
    io.out(handoffUsage);
    return 0;
  }
  const { line, review } = handoff(io.cwd, sessionsFrom(values.session, io.env), io.env);
  io.out(line);
  if (!review) io.err(noReviewHint);
  return 0;
}

const noImageHint = `No --image was given, so this review is saved as one that opened no image. Pass --image <path> once for each image the reviewer opened.`;

/** `ui-verify review --import`. Saves the review, prints the report line, exits 0. Throws for input it cannot use. */
export function reviewMain(args: string[], io: Io = processIo()): number {
  const { values } = parseArgs({
    args,
    options: {
      import: { type: "string" },
      reviewer: { type: "string" },
      image: { type: "string", multiple: true },
      model: { type: "string" },
      effort: { type: "string" },
      session: { type: "string" },
      host: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help || values.import === undefined) {
    (values.help ? io.out : io.err)(reviewUsage);
    return values.help ? 0 : 2;
  }
  const reviewer = values.reviewer ?? "first-look";
  if (reviewer !== "first-look" && reviewer !== "ui-reviewer") throw new Error("--reviewer is first-look or ui-reviewer.");
  if (values.host !== undefined && values.host !== "claude" && values.host !== "codex")
    throw new Error("--host is claude or codex.");
  let words: string;
  try {
    words = values.import === "-" ? io.input() : readFileSync(resolve(io.cwd, values.import), "utf8");
  } catch (error) {
    throw new Error(`Could not read ${values.import === "-" ? "standard input" : values.import}: ${(error as Error).message}`);
  }
  // A reviewer's answer also names the files it could not open, so only the images named here count as opened.
  const images = (values.image ?? []).map((image) => resolve(io.cwd, image));
  for (const image of images)
    if (!statSync(image, { throwIfNoEntry: false })?.isFile()) throw new Error(`--image ${image} is not a file.`);
  const home = loupeHome(io.env);
  const root = checkoutAt(io.cwd)?.root;
  const sessions = sessionsFrom(values.session, io.env);
  // The session that has worked in this checkout, when the shell names more than one. A person has none.
  const session = sessions.find((id) => root && baselineFor(home, id, root)) ?? sessions[0] ?? "by-hand";
  const host: Host =
    values.host ??
    ((root && baselineFor(home, session, root, "codex")) || (!values.session && session === io.env.CODEX_THREAD_ID)
      ? "codex"
      : "claude");
  saveReview({
    home,
    at: now(io.env),
    host,
    session,
    agent: null,
    reviewer,
    relayed: true,
    cwd: io.cwd,
    words,
    transcript: null,
    message: null,
    opened: () => ({ images, unlisted: false, model: values.model || null, effort: values.effort || null }),
    matches: interfaceMatcher(readSettings(home).settings.interfaceFiles),
  });
  io.out(handoff(io.cwd, sessions, io.env).line);
  if (images.length === 0) io.err(noImageHint);
  return 0;
}
