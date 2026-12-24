/**
 * The report line: one line an agent puts at the end of a hand-off, made from the newest review of the checkout.
 * It says what was reviewed, when, and whether anything has changed since, so a reader need not ask.
 */
import { changedSince, checkoutAt, currentBlobs, dirtyFiles } from "../hold/git";
import { interfaceMatcher } from "../hold/patterns";
import { differing, reviewsOf } from "../hold/state";
import { type FileState, type Review, baselineFor, loupeHome, now, readSettings } from "../hold/store";

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (value: number) => String(value).padStart(2, "0");

/** `a`, `a and b`, `a, b and c`. */
const series = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? "" : "s"}`;

/** The local time of a review, with its date when that is not today. */
function when(at: string, today: Date): string {
  const time = new Date(at);
  const clock = `${two(time.getHours())}:${two(time.getMinutes())}`;
  const sameDay =
    time.getFullYear() === today.getFullYear() && time.getMonth() === today.getMonth() && time.getDate() === today.getDate();
  return sameDay ? clock : `${time.getDate()} ${months[time.getMonth()]} ${clock}`;
}

/** The line for a review and the files changed since it, or the line that says there is no review. */
export function reportLine(input: { review: Review | null; changedSince: string[]; now?: Date }): string {
  const { review } = input;
  if (!review) return "No review on record.";
  const pages = [...new Set(review.images.map((image) => image.page))];
  const named = review.images.length > 0 && pages.every((page): page is string => typeof page === "string");
  const widths = [...new Set(review.images.map((image) => image.width).filter((width) => typeof width === "number"))];
  const subject =
    named && widths.length > 0
      ? `${series(pages as string[])} at ${series(widths.sort((a, b) => a - b).map(String))} px, reviewed`
      : review.images.length === 0
        ? "images reviewed"
        : `${count(review.images.length, "image")} reviewed`;
  const time = when(review.at, input.now ?? new Date());
  const name = `Loupe ${review.id}${review.relayed ? " (relayed)" : ""}`;
  // A reviewer that looked at nothing has reviewed nothing, whatever it wrote.
  if (review.images.length === 0 && !review.unlisted) return `${name}: reviewed ${time}, but the reviewer opened no image.`;
  const start = `${name}: ${subject} ${time}`;
  if (review.imagesFresh === false) return `${start}, all made before the last change.`;
  if (input.changedSince.length > 0) {
    const shown = input.changedSince.slice(0, 6);
    const more = input.changedSince.length - shown.length;
    return `${start}. Changed since: ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`;
  }
  const findings = review.findings === null ? "Findings not counted." : `${count(review.findings, "finding")}.`;
  // With no file changed when the reviewer finished, there was no last change for its captures to follow.
  return `${start}${review.imagesFresh === true ? ", after the last change" : ""}. ${findings}`;
}

/**
 * The report line for the checkout a folder is in. Changes are measured from the baseline of the session whose
 * reviewer it was, so the line reads the same whoever asks for it. When that baseline is gone they are measured
 * from the first of `sessions` that has one here, or from `HEAD`, and the line then says only what it can show.
 */
export function handoff(
  cwd: string,
  sessions: string[],
  env: NodeJS.ProcessEnv = process.env,
): { line: string; review: Review | null } {
  const none = { line: reportLine({ review: null, changedSince: [] }), review: null };
  const checkout = checkoutAt(cwd);
  if (!checkout) return none;
  const home = loupeHome(env);
  const review = reviewsOf(home, checkout.root).reviews.at(-1);
  if (!review) return none;
  const matches = interfaceMatcher(readSettings(home).settings.interfaceFiles);
  let files: FileState | null = null;
  let fromItsBaseline = false;
  for (const session of [review.session, ...sessions]) {
    const baseline = baselineFor(home, session, checkout.root);
    if (!baseline) continue;
    try {
      files = changedSince(checkout, baseline, matches).files;
      fromItsBaseline = session === review.session;
    } catch {
      // A baseline whose commit is gone says nothing; fall back to what differs from `HEAD`.
    }
    break;
  }
  files ??= dirtyFiles(checkout, matches);
  // A file the reviewer saw is compared as it is now even when it no longer counts as changed: put back as the
  // baseline has it, it is not as it was reviewed.
  const unlisted = Object.keys(review.files).filter((path) => !(path in files!));
  files = { ...currentBlobs(checkout.root, unlisted), ...files };
  // Measured any other way, a later edit can go unseen, so the line does not say there was none.
  const shown = fromItsBaseline || review.imagesFresh !== true ? review : { ...review, imagesFresh: null };
  return {
    line: reportLine({ review: shown, changedSince: differing(review, files, checkout.root), now: now(env) }),
    review,
  };
}

/** The session ids a command run by an agent can name, most specific first. */
export const sessionsFrom = (named: string | undefined, env: NodeJS.ProcessEnv = process.env) =>
  named ? [named] : [env.CODEX_THREAD_ID, env.CLAUDE_CODE_SESSION_ID].filter((id): id is string => Boolean(id));
