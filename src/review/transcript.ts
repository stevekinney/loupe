/**
 * What a reviewer's own transcript says it did: which images it opened, which model and effort it ran on, and on
 * Codex whether it was one of Loupe's reviewers at all. The two hosts write different files, and neither format is documented, so every
 * reader here skips what it does not recognise instead of failing.
 */
import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Host, Reviewer } from "../hold/store";

export type { Reviewer } from "../hold/store";

/** The model a reviewer ran on and at what effort, each null when nothing says. */
export type RanOn = { model: string | null; effort: string | null };

/** What a reviewer opened and what it ran on, as far as its transcript says. */
export type Opened = RanOn & {
  /** The image files, in the order opened and without repeats. */
  images: string[];
  /** It opened images, but the transcript does not say which files they were. */
  unlisted: boolean;
};

/** What a reviewer with no transcript is known to have done. */
export const nothingOpened: Opened = { images: [], unlisted: false, model: null, effort: null };

const imageFile = /\.(?:png|jpe?g|webp|gif)$/i;

/** A Loupe role file named by path, as a Codex reviewer's message or its first command names it. */
const roleFile = /loupe[^\s"'`<>]*[\\/]agents[\\/](first-look|ui-reviewer)\.md/i;

/**
 * A Codex task named for a Loupe reviewer, such as `/root/loupe_first_look`, with at most a number after it. A
 * task that only begins like one, such as `loupe_first_look_fix`, is some other piece of work.
 */
const roleTask = /(?:^|\/)loupe[_-]?(first[_-]?look|ui[_-]?reviewer)(?:[_-]?\d+)?$/i;

/** The reviewer a Claude Code subagent type names, or null for any other subagent. */
export function reviewerFromAgentType(agentType: unknown): Reviewer | null {
  if (agentType === "loupe:first-look") return "first-look";
  if (agentType === "loupe:ui-reviewer") return "ui-reviewer";
  return null;
}

const reviewerNamedIn = (text: string): Reviewer | null =>
  (text.match(roleFile)?.[1]?.toLowerCase() as Reviewer | undefined) ?? null;

/** Only this much of a transcript is read, and it is read a piece at a time. */
const readLimit = 1024 * 1024 * 1024;
const pieceBytes = 8 * 1024 * 1024;
/** A line longer than this holds image data and is skipped: a tool call or a spawn message is never this long. */
const lineLimit = 4 * 1024 * 1024;
/** A subagent is told who it is, or reads its role file, before it does anything else. */
const headBytes = 8 * 1024 * 1024;

/**
 * Gives each line of a transcript to `visit`, as bytes. A transcript can run to hundreds of megabytes of image
 * data, so it is read in pieces, and a line longer than the limit is passed over without being kept.
 */
function eachLine(path: string, limit: number, visit: (line: Buffer) => void): void {
  const keep = (line: Buffer) => {
    if (line.length <= lineLimit) visit(line);
  };
  const file = openSync(path, "r");
  try {
    const size = Math.min(fstatSync(file).size, limit);
    const piece = Buffer.allocUnsafe(Math.min(pieceBytes, Math.max(size, 1)));
    let carried: Buffer[] = [];
    let carriedBytes = 0;
    let oversized = false;
    for (let position = 0; position < size; ) {
      const count = readSync(file, piece, 0, Math.min(piece.length, size - position), position);
      if (count === 0) break;
      position += count;
      const read = piece.subarray(0, count);
      let start = 0;
      for (let newline = read.indexOf(10, start); newline !== -1; newline = read.indexOf(10, start)) {
        const tail = read.subarray(start, newline);
        if (!oversized) keep(carried.length ? Buffer.concat([...carried, tail]) : tail);
        carried = [];
        carriedBytes = 0;
        oversized = false;
        start = newline + 1;
      }
      if (start < count && !oversized) {
        // The rest of this piece begins a line that ends in a later one.
        carriedBytes += count - start;
        if (carriedBytes > lineLimit) {
          oversized = true;
          carried = [];
        } else carried.push(Buffer.from(read.subarray(start)));
      }
    }
    if (carried.length && !oversized) keep(Buffer.concat(carried));
  } finally {
    closeSync(file);
  }
}

/** A line as the row it holds, or null for one that is not a whole row: the host may still be writing the last. */
function rowIn(line: Buffer): Record<string, unknown> | null {
  try {
    const row: unknown = JSON.parse(line.toString("utf8"));
    return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The rows of a transcript that hold one of `marks`. Each line is searched as bytes, and only a line that could
 * matter is decoded and parsed.
 */
function rowsOf(path: string, marks: string[], limit = readLimit): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  eachLine(path, limit, (line) => {
    if (!marks.some((mark) => line.includes(mark))) return;
    const row = rowIn(line);
    if (row) rows.push(row);
  });
  return rows;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const named = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/**
 * Claude Code: each `Read` of an image file is a tool call in an assistant row, and a read that failed, as one
 * of a file that is not there does, is answered in a user row by a result marked as an error. An image was
 * opened when some read of it did not fail.
 *
 * Every assistant row also names the model that wrote it, and in later versions the effort. The last such row is
 * the one kept, because its model wrote the review. A row the host wrote itself, as it does for a failed request,
 * names the model `<synthetic>`.
 */
function claudeReview(path: string): Opened {
  const reads: { id: unknown; file: string }[] = [];
  const failed = new Set<string>();
  let ran: RanOn = { model: null, effort: null };
  const marks = ['"Read"', '"is_error":true', '"is_error": true', '"type":"assistant"', '"type": "assistant"'];
  for (const row of rowsOf(path, marks)) {
    const { content, model } = record(row.message);
    if (row.type === "assistant" && named(model) && model !== "<synthetic>")
      ran = { model: named(model), effort: named(row.effort) };
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const part = record(block);
      const file = record(part.input).file_path;
      if (part.type === "tool_use" && part.name === "Read" && typeof file === "string" && imageFile.test(file))
        reads.push({ id: part.id, file });
      else if (part.type === "tool_result" && part.is_error === true && typeof part.tool_use_id === "string")
        failed.add(part.tool_use_id);
    }
  }
  const images = reads.filter((read) => typeof read.id !== "string" || !failed.has(read.id)).map((read) => read.file);
  return { ...ran, images, unlisted: false };
}

const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

/** The text of a JavaScript string literal. */
const unquote = (literal: string) =>
  literal.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[^])/g, (_, escaped: string) => {
    if (escaped.length > 1) {
      const point = Number.parseInt(escaped.replace(/^[ux]\{?|\}$/g, ""), 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : escaped;
    }
    return escapes[escaped] ?? escaped;
  });

const stringLiteral = /(["'`])((?:\\[^]|(?!\1)[^\\])*)\1/g;

/**
 * The image files a Codex script opens. A reviewer seldom writes one `view_image` call per path: it lists file
 * names and joins them to a folder, so every image named in a script that calls `view_image` is taken. A bare
 * file name is joined to each folder the script names, and to the working directory, and kept where that file
 * exists.
 */
function imagesInScript(source: string, workingDirectory: string | null): string[] {
  if (!source.includes("view_image")) return [];
  const literals: string[] = [];
  for (const match of source.matchAll(stringLiteral)) {
    const quoted = match[2] ?? "";
    // The fixed start of a template such as `${folder}/home.png` or `/captures/${name}` is all that can be read.
    const text = match[1] === "`" && quoted.includes("${") ? quoted.slice(0, quoted.indexOf("${")) : quoted;
    if (text) literals.push(unquote(text));
  }
  const folders = literals.filter((text) => isAbsolute(text) && !imageFile.test(text));
  if (workingDirectory) folders.push(workingDirectory);
  const images: string[] = [];
  for (const text of literals) {
    if (!imageFile.test(text)) continue;
    if (isAbsolute(text)) {
      images.push(text);
      continue;
    }
    for (const folder of folders) {
      const joined = [join(folder, text), `${folder}${text}`].find((candidate) => existsSync(candidate));
      if (joined) {
        images.push(joined);
        break;
      }
    }
  }
  return images;
}

/**
 * How the host's answer to a script is known, in the line as it is written. A quote inside a text is written
 * with a backslash before it, so these match a row's own keys and never words a script printed. The answer is
 * read this way, without being parsed, because it holds the image itself.
 */
const answerRow = /"type"\s*:\s*"response_item"/;
const answerKind = /"type"\s*:\s*"custom_tool_call_output"/;
const answerTo = /"call_id"\s*:\s*"([^"\\]+)"/;
const imagePart = /"type"\s*:\s*"input_image"/;

/** One call that may have opened images, and whether the host showed it one. Null when its answer cannot be read. */
type Viewing = { images: string[]; shown: boolean | null };

/**
 * Codex: an image is opened by a `view_image` call, written as JavaScript or as a plain function call.
 *
 * A script that names `view_image` opened an image only when the host's answer to it holds one. A script whose
 * answer is text alone was shown nothing: every image failed to open, or the script only mentions the name, as a
 * search for it does. An answer that is missing, or too long to read, is taken to hold an image, because the
 * long ones do. A script that was shown any image counts for every image it names. The answer to a plain call
 * has no form that is known, so such a call always counts.
 *
 * Each turn begins with a row that holds the model and the effort it runs on, which are not always the ones the
 * agent asked for: an agent type can fix its own. The last turn wrote the review.
 */
function codexReview(path: string): Opened {
  const viewings: Viewing[] = [];
  const scripts = new Map<string, Viewing>();
  let workingDirectory: string | null = null;
  let ran: RanOn = { model: null, effort: null };
  eachLine(path, readLimit, (line) => {
    if (line.includes("custom_tool_call_output")) {
      const written = line.toString("latin1");
      if (answerRow.test(written) && answerKind.test(written)) {
        const script = scripts.get(written.match(answerTo)?.[1] ?? "");
        // The first answer to a call is the host's. A later row that repeats it may have dropped the image.
        if (script && script.shown === null) script.shown = imagePart.test(written);
        return;
      }
    }
    if (!["view_image", '"session_meta"', '"turn_context"'].some((mark) => line.includes(mark))) return;
    const row = rowIn(line);
    if (!row) return;
    const payload = record(row.payload);
    if (row.type === "session_meta") {
      if (typeof payload.cwd === "string") workingDirectory = payload.cwd;
    } else if (row.type === "turn_context") {
      ran = { model: named(payload.model), effort: named(payload.effort) };
    } else if (payload.type === "custom_tool_call" && typeof payload.input === "string") {
      if (!payload.input.includes("view_image")) return;
      const viewing: Viewing = { images: imagesInScript(payload.input, workingDirectory), shown: null };
      viewings.push(viewing);
      if (typeof payload.call_id === "string") scripts.set(payload.call_id, viewing);
    } else if (payload.type === "function_call" && payload.name === "view_image") {
      const viewing: Viewing = { images: [], shown: null };
      try {
        const file = record(JSON.parse(String(payload.arguments))).path;
        if (typeof file === "string" && imageFile.test(file)) viewing.images.push(file);
      } catch {
        // Arguments that do not parse name no image.
      }
      viewings.push(viewing);
    }
  });
  const opened = viewings.filter((viewing) => viewing.shown !== false);
  const images = opened.flatMap((viewing) => viewing.images);
  // A script that lists a folder as it runs opens images whose names are nowhere in it.
  return { ...ran, images, unlisted: opened.length > 0 && images.length === 0 };
}

export type RolloutReviewer = {
  reviewer: Reviewer;
  /**
   * True when the task is named for the reviewer. A message that names the role file and a command that reads it
   * are weaker signs: an agent asked to edit that file has both.
   */
  sure: boolean;
};

/**
 * Which of Loupe's reviewers a Codex subagent was, or null. Codex gives every subagent the same type, so the
 * reviewer is known by its task's name, by the role file its message names, or by its reading that file. Only the
 * start of the rollout is read, because every subagent's stop asks this.
 */
export function rolloutReviewer(path: string): RolloutReviewer | null {
  let asked: Reviewer | null = null;
  let named: Reviewer | null = null;
  let read: Reviewer | null = null;
  try {
    const marks = ['"role":"user"', '"role": "user"', "first-look.md", "ui-reviewer.md", '"session_meta"'];
    for (const row of rowsOf(path, marks, headBytes)) {
      const payload = record(row.payload);
      if (row.type === "session_meta") {
        const task = typeof payload.agent_path === "string" ? payload.agent_path.match(roleTask)?.[1] : undefined;
        if (task) named ??= task.toLowerCase().includes("first") ? "first-look" : "ui-reviewer";
      } else if (payload.type === "message" && payload.role === "user" && Array.isArray(payload.content)) {
        for (const part of payload.content) {
          const text = record(part).text;
          // Instructions and the environment block are user rows too, and are the same for every subagent.
          if (typeof text !== "string" || /^\s*(?:#\s*AGENTS\.md|<)/.test(text)) continue;
          asked ??= reviewerNamedIn(text);
        }
      } else if (payload.type === "custom_tool_call" && typeof payload.input === "string") {
        read ??= reviewerNamedIn(payload.input);
      } else if (payload.type === "function_call" && typeof payload.arguments === "string") {
        read ??= reviewerNamedIn(payload.arguments);
      }
    }
  } catch {
    return null;
  }
  const reviewer = asked ?? named ?? read;
  return reviewer ? { reviewer, sure: named !== null } : null;
}

/**
 * The images a subagent opened, the model and effort it ran on, and on Codex the Loupe reviewer its transcript
 * shows it to be. A transcript that is missing or unreadable gives none of them.
 */
export function readTranscript(path: string, host: Host): Opened & { reviewer: Reviewer | null } {
  let opened: Opened = nothingOpened;
  if (!path) return { ...opened, reviewer: null };
  try {
    opened = host === "codex" ? codexReview(path) : claudeReview(path);
  } catch {
    // An unreadable transcript names no image.
  }
  return {
    ...opened,
    images: [...new Set(opened.images)],
    reviewer: host === "codex" ? (rolloutReviewer(path)?.reviewer ?? null) : null,
  };
}

/** The number on a reviewer's closing `Findings: 6` line, or null when it wrote none. */
export function countFindings(words: string): number | null {
  const lines = words.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = lines[index]!.match(
      /^\s*(?:[-*>]\s+)?[*_`]*Findings[*_`]*\s*:[*_`]*\s*[*_`]*(\d+)\s*\.?\s*[*_`]*\.?\s*$/i,
    );
    if (match) return Number(match[1]);
  }
  return null;
}
