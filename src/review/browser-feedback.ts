import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrowserViewport } from "./corpus";
import { codexTurn } from "./harvest-history";
import { feedbackUnits, ownerCapture } from "./harvest-match";

type BrowserFrame = BrowserViewport & { width: number };
type Image = { bytes: Buffer; name: string };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function browserFrame(value: unknown, capturedAt: unknown): BrowserFrame {
  const data = object(value);
  const { url, width, height, scrollX, scrollY } = data;
  if (typeof url !== "string" || !/^https?:\/\//.test(url) ||
      typeof width !== "number" || !Number.isSafeInteger(width) || width <= 0 ||
      typeof height !== "number" || !Number.isSafeInteger(height) || height <= 0 ||
      typeof scrollX !== "number" || !Number.isFinite(scrollX) ||
      typeof scrollY !== "number" || !Number.isFinite(scrollY) ||
      typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt)))
    throw new Error("A browser frame needs its URL, CSS viewport, scroll position and capture time.");
  return { url: new URL(url).href, width, height, scrollX, scrollY, capturedAt };
}

function dimensions(bytes: Buffer): { width: number; height: number; extension: string } {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR")
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), extension: "png" };
  if (bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2; offset + 4 < bytes.length;) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++]!;
      if (marker === 218 || marker === 217 || offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8)
        return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5), extension: "jpg" };
      offset += length;
    }
  }
  throw new Error("Browser feedback images must be PNG or JPEG screenshots.");
}

export function browserPair(clean: Buffer, annotated: Buffer, frame: BrowserFrame) {
  if (clean.equals(annotated)) throw new Error("The clean and annotated viewport images are identical.");
  function image(bytes: Buffer, label: string): Image {
    const size = dimensions(bytes);
    const roundingError = Math.abs(size.width * frame.height - size.height * frame.width);
    if (size.width <= 0 || size.height <= 0 || roundingError > Math.max(frame.width, frame.height))
      throw new Error(`The ${label} screenshot does not fit the reported browser viewport.`);
    return { bytes, name: `${label}.${size.extension}` };
  }
  return { frame, clean: image(clean, "viewport"), annotated: image(annotated, "annotated") };
}

function findTranscript(folder: string, thread: string, levels: number): string[] {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && levels > 0) return findTranscript(path, thread, levels - 1);
    return entry.isFile() && entry.name.endsWith(`-${thread}.jsonl`) ? [path] : [];
  });
}

function transcriptTail(path: string): string[] {
  const descriptor = openSync(path, "r");
  try {
    const size = fstatSync(descriptor).size;
    const bytes = Buffer.alloc(Math.min(size, 32 * 1024 * 1024));
    const start = size - bytes.length;
    const read = readSync(descriptor, bytes, 0, bytes.length, start);
    return bytes.toString("utf8", 0, read).split("\n").slice(start > 0 ? 1 : 0);
  } finally {
    closeSync(descriptor);
  }
}

/** Recover the actual user annotation and a viewport screenshot from this thread's browser tool result. */
export function codexBrowserPair(token: string, comment: string, env: NodeJS.ProcessEnv) {
  const thread = env.CODEX_THREAD_ID;
  if (!thread || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(thread))
    throw new Error("A browser screenshot must come from the current Codex thread.");
  if (!/^[a-zA-Z\d-]{8,80}$/.test(token) || !/^[1-9]\d*$/.test(comment))
    throw new Error("Provide a Loupe browser screenshot token and a positive browser comment number.");
  const codexHome = env.CODEX_HOME ?? join(homedir(), ".codex");
  const paths = findTranscript(join(codexHome, "sessions"), thread, 3);
  if (paths.length !== 1) throw new Error("The current Codex transcript is unavailable or ambiguous.");

  const context = { session: thread, cwd: ".", child: false, inheritedThrough: -1 };
  let user: ReturnType<typeof codexTurn> = null;
  let found: (ReturnType<typeof browserPair> & { commentWords: string }) | null = null;
  const browserCalls = new Set<string>();
  for (const line of transcriptTail(paths[0]!)) {
    if (!line.includes('"response_item"')) continue;
    let row;
    try { row = object(JSON.parse(line)); } catch { continue; }
    if (row.type !== "response_item") continue;
    const payload = object(row.payload);
    if (payload.type === "function_call" &&
        payload.namespace === "mcp__cua_repl" && payload.name === "js" && typeof payload.call_id === "string")
      browserCalls.add(payload.call_id);
    if (payload.type === "message" && payload.role === "user") {
      const typed = codexTurn(row, context);
      if (typed) user = typed;
    }
    if (payload.type !== "function_call_output" || typeof payload.call_id !== "string" ||
        !browserCalls.has(payload.call_id) || !line.includes(token) || !Array.isArray(payload.output)) continue;
    const content = payload.output.map(object);
    const marker = content.filter((part) => part.type === "input_text" && typeof part.text === "string")
      .flatMap((part) => String(part.text).split("\n"))
      .find((text) => text.trimStart().startsWith("loupe-viewport ") && text.includes(token));
    if (!marker) continue;
    const data = object(JSON.parse(marker.trimStart().slice("loupe-viewport ".length)));
    if (data.id !== token) continue;
    if (found) throw new Error("That browser screenshot token occurs more than once.");
    if (!user?.text.startsWith("# Browser comments:"))
      throw new Error("The screenshot does not follow a browser comment from the owner.");
    const unit = feedbackUnits(user, user.attachments).find((entry) =>
      entry.turn.messageId === `${user!.messageId}#comment-${comment}`);
    const annotated = unit?.attachments[0]?.bytes;
    const expected = unit && ownerCapture("", "", unit.message, unit.turn.messageId).browser;
    const frame = browserFrame(data, row.timestamp);
    if (!unit || !annotated || !expected) throw new Error("The original annotated screenshot could not be tied to that comment.");
    if (frame.url !== new URL(expected.url).href ||
        frame.width !== expected.viewport.width || frame.height !== expected.viewport.height)
      throw new Error("The live tab URL or viewport differs from the original browser comment.");
    const images = content.filter((part) => part.type === "input_image");
    const encoded = typeof images[0]?.image_url === "string" &&
      /^data:image\/(?:png|jpeg);base64,([a-zA-Z0-9+/=]+)$/.exec(images[0].image_url);
    if (images.length !== 1 || !encoded) throw new Error("The browser result must contain exactly one clean viewport image.");
    found = { ...browserPair(Buffer.from(encoded[1]!, "base64"), annotated, frame), commentWords: unit.turn.text };
  }
  if (!found) throw new Error("No browser screenshot with that token was found in this thread.");
  return found;
}
