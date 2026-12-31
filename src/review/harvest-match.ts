import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Review } from "../hold/store";
import type { VerificationRecord } from "../verify/record";
import type { Case, OwnerCapture } from "./corpus";
import { captureBytes } from "./capture-bytes";
import type { Attachment, Turn } from "./harvest-history";

export const normal = (value: string) =>
  value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function caseId(turn: Turn) {
  return `harvest-${createHash("sha256").update(JSON.stringify([turn.host, turn.session, turn.messageId])).digest("hex").slice(0, 32)}`;
}

export function duplicateOf(turn: Turn, project: string, cases: Case[]) {
  const message = normal(turn.text);
  const projectName = normal(project);
  const id = caseId(turn);
  return cases.find((entry) => {
    if (entry.id === id) return true;
    const words = normal(entry.words);
    const existing = normal(entry.message);
    // Exact substantial wording also catches imported cases whose historical project alias differs.
    if (message.length >= 32 && (message === existing || message === words)) return true;
    if (normal(entry.project) !== projectName) return false;
    if (message === existing || message === words) return true;
    return false;
  })?.id ?? null;
}

/** Desktop browser feedback can carry several independently authored comments in one turn. */
export function feedbackUnits(turn: Turn, attachments: Attachment[]) {
  if (turn.text.startsWith("# Browser comments:")) {
    const browser = turn.text.split(/^## My request:/m, 1)[0] ?? "";
    const units = browser.split(/^## User Comment (\d+)\s*$/m).slice(1);
    const sections = Array.from({ length: Math.floor(units.length / 2) }, (_, index) => {
      const number = units[index * 2]!;
      const evidence = units[index * 2 + 1]!;
      const text = evidence.split(/^Comment:\s*$/m, 2)[1]?.trim();
      return { number, evidence, text };
    });
    if (sections.length) return sections.flatMap(({ number, evidence, text }, index) => {
      if (!text) return [];
      const target = /^Target: "(.*)"\s*$/m.exec(evidence)?.[1];
      const image = attachments[index];
      const images = attachments.length === sections.length && target && image?.browserTarget === target
        ? [image] : [];
      return [{ turn: { ...turn, messageId: `${turn.messageId}#comment-${number}`, text,
        imageDigests: images.map((image) => image.digest) }, attachments: images, message: evidence.trim(), browser: true }];
    });
  }
  const request = turn.text.startsWith("# Files mentioned by the user:") ? turn.text.split(/^## My request:\s*$/m, 2)[1] : undefined;
  return [{ turn: request?.trim() ? { ...turn, text: request.trim() } : turn, attachments, message: turn.text, browser: false }];
}

export function looksLikeFeedback(turn: Turn): boolean {
  if (turn.text.length > 6000 || /^(?:# AGENTS\.md|Implement the following plan:|\/?status\s*$|<)/i.test(turn.text)) return false;
  const visual = /\b(?:ui|ux|visual(?:ly)?|design|mockup|screenshot|screen|layout|spacing|alignment|align(?:ed|ment)?|padding|margin|gap|indent(?:ed|ation)?|typography|font|color|contrast|icon|button|toolbar|banner|divider|separator|card|popover|drawer|dialog|modal|dropdown|sidebar|header|heading|label|badge|row|column|scroll|viewport|mobile|responsive|overflow|clipp?\w*|overlap\w*|wrap\w*|tab|interface|empty state|white space|whitespace|container|border|radius|first.look|loupe|pixel|handset|desktop)\b/i;
  const correction = /\b(?:why|weird|wrong|broken|ugly|gross|mess|terrible|awful|horrible|off|bad|odd|inconsistent|clutter\w*|too|still|missing|unnecessary|redundant|distract\w*|cut off|can.t|cannot|don.t|doesn.t|isn.t|aren.t|should|shouldn.t|hate|dislike|fix|remove|stop|instead|prefer|swap|change|move|make|put|use|add|bigger|smaller|lighter|darker|wider|narrower|less|more|reduce|increase|looks like|what is going on|what.s going on|what the|not work\w*)\b/i;
  return correction.test(turn.text) && (turn.imageDigests.length > 0 || visual.test(turn.text));
}

function sameThread(turn: Turn, review: Review) {
  return turn.host === review.host && turn.session === review.session && review.at < turn.at;
}

export function sameSession(turn: Turn, review: Review) {
  return sameThread(turn, review) &&
    Boolean(review.root && (turn.cwd === review.root || turn.cwd.startsWith(`${review.root}/`)));
}

export function ownerCapture(
  image: string, sha256: string, message: string, messageId: string,
): OwnerCapture {
  const evidence: OwnerCapture = { image, sha256, source: "attachment" };
  if (!/#comment-\d+$/.test(messageId)) return evidence;
  const point = /^Node position: \((-?\d+), (-?\d+)\) in (\d+)x(\d+) viewport\s*$/m.exec(message);
  const url = /^Page URL: (https?:\/\/[^\s]+)\s*$/m.exec(message)?.[1];
  const target = /^Target: (.+)$/m.exec(message)?.[1]?.trim();
  if (!point || !url || !target) return evidence;
  const [, x, y, width, height] = point.map(Number) as [number, number, number, number, number];
  if (width <= 0 || height <= 0 || x < 0 || y < 0 || x >= width || y >= height) return evidence;
  return { ...evidence, source: "browser-comment", browser: { url, viewport: { width, height }, point: { x, y }, target } };
}

export function projectFor(turn: Turn, reviews: Review[]): string {
  const repository = reviews.find((review) => review.commonDir && basename(review.commonDir) === ".git");
  return basename(repository?.commonDir ? dirname(repository.commonDir) : turn.cwd);
}

export type Match =
  | { kind: "matched"; reviewIds: string[]; reason: string; record: string; cell: string; best: number }
  | { kind: "flagged"; reviewIds: string[]; reason: string };

const digestCache = new Map<string, string>();

/** A file name or the attachment's bytes can identify the screen. A nearby review alone cannot. */
export function findCapture(turn: Turn, home: string, reviews: Review[]): Match {
  const prior = reviews.filter((review) => sameThread(turn, review)).sort((a, b) => b.at.localeCompare(a.at));
  const nearby = prior.filter((review) => Date.parse(turn.at) - Date.parse(review.at) <= 24 * 60 * 60 * 1000);
  const reviewIds = nearby.slice(0, 5).map((review) => review.id);
  const picks = new Map<string, { record: string; cell: string; best: number; exactImage: boolean; reviewIds: string[] }>();
  let namedEvidence = false;
  for (const review of prior) {
    for (const image of review.images) {
      const filename = basename(image.path);
      const explicit = turn.text.includes(image.path) ||
        (sameSession(turn, review) && filename.includes("@") && turn.text.includes(filename));
      let exactImage = false;
      if (turn.imageDigests.length && image.copy) {
        const copy = resolve(home, image.copy);
        if (copy.startsWith(`${home}/reviews/`) && existsSync(copy)) {
          let digest = digestCache.get(copy);
          if (!digest) {
            digest = createHash("sha256").update(readFileSync(copy)).digest("hex");
            digestCache.set(copy, digest);
          }
          exactImage = turn.imageDigests.includes(digest);
        }
      }
      if (!explicit && !exactImage) continue;
      namedEvidence = true;
      const folder = dirname(dirname(image.path));
      if (basename(dirname(image.path)) !== "captures" || !existsSync(join(folder, "record.json"))) continue;
      const canonical = realpathSync(folder);
      let record: VerificationRecord;
      try {
        record = JSON.parse(readFileSync(join(canonical, "record.json"), "utf8"));
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
      if (record.checkout !== review.root || record.createdAt >= turn.at || !Array.isArray(record.cells)) continue;
      const cell = record.cells.find((candidate) => [candidate.capture, ...(candidate.slices ?? []).map((slice) => slice.capture)]
        .some((file) => resolve(canonical, file) === resolve(image.path)));
      if (!cell || cell.blank || !Number.isFinite(cell.width) || cell.width <= 0) continue;
      const files = [{ capture: cell.capture, sha256: cell.sha256 }, ...(cell.slices ?? [])];
      if (!files.every((file) => existsSync(resolve(canonical, file.capture)))) continue;
      const best = files.findIndex((file) => resolve(canonical, file.capture) === resolve(image.path));
      const key = JSON.stringify([canonical, cell.id]);
      const pick = picks.get(key);
      if (pick) {
        if (!pick.reviewIds.includes(review.id)) pick.reviewIds.push(review.id);
        if (exactImage && !pick.exactImage) Object.assign(pick, { best, exactImage });
      } else picks.set(key, { record: canonical, cell: cell.id, best, exactImage, reviewIds: [review.id] });
    }
  }
  const first = picks.values().next().value;
  if (picks.size === 1 && first) {
    const { exactImage, ...pick } = first;
    return { ...pick, kind: "matched", reason: exactImage
      ? "The owner attachment matches the bytes of this saved review image."
      : "The owner explicitly named this capture from an earlier review in the same session." };
  }
  return { kind: "flagged", reviewIds, reason: picks.size > 1
    ? "The evidence points to more than one capture."
    : namedEvidence
      ? "A named or matching review image was found, but its complete Loupe capture is unavailable."
      : nearby.length
        ? "Earlier same-thread reviews exist, but the feedback does not uniquely identify their capture."
        : "No earlier same-thread review was found near the feedback." };
}

export function captureFor(turn: Turn, match: Extract<Match, { kind: "matched" }>) {
  const record: VerificationRecord = JSON.parse(readFileSync(join(match.record, "record.json"), "utf8"));
  const cell = record.cells.find((entry) => entry.id === match.cell);
  if (!cell || record.createdAt >= turn.at || !Number.isFinite(cell.width) || cell.width <= 0)
    throw new Error("The reviewed capture is no longer available for this turn.");
  const whole = captureBytes(match.record, cell.capture, cell.sha256).bytes;
  const parts = (cell.slices ?? []).map((slice) => captureBytes(match.record, slice.capture, slice.sha256).bytes);
  return { cell, whole, parts, createdAt: record.createdAt };
}
