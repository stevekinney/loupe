/**
 * The report line: one line an agent puts at the end of a hand-off, made from a review of the checkout: the
 * newest that covers the files as they are, or failing that the newest. It says what was reviewed, when, and
 * whether anything has changed since, so a reader need not ask.
 */
import { changedSince, checkoutAt, currentBlobs, dirtyFiles } from "../hold/git";
import { interfaceMatcher } from "../hold/patterns";
import { covers, differing, reviewsOf } from "../hold/state";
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

/** How many of the sessions that last had a reviewer in a checkout are looked back through for a review that covers. */
const sessionsBack = 3;

/**
 * The report line for the checkout a folder is in.
 *
 * The hold lets a stop through on any review that covers the files as they are, so the line reports the newest
 * review that does, and the newest of all when none does. A later reviewer that opened no image, or was shown an
 * old capture, does not take the line from an earlier one that saw the work. The reviews looked back through are
 * those of the named sessions and of the last few sessions that had a reviewer here.
 *
 * For each review, changes are measured from the baseline of the session whose reviewer it was, so the line
 * reads the same whoever asks for it. When that baseline is gone they are measured from the first of `sessions`
 * that has one here, or from `HEAD`, and the line then says only what it can show.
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
  const reviews = reviewsOf(home, checkout.root).reviews;
  const newest = reviews.at(-1);
  if (!newest) return none;
  const matches = interfaceMatcher(readSettings(home).settings.interfaceFiles);

  type Measure = { files: FileState; fromItsBaseline: boolean };
  const bySession = new Map<string, Measure>();
  const current: FileState = {};
  /** The changed files a review is held against, and whether its own session's baseline was the measure. */
  const measure = (review: Review): Measure => {
    let found = bySession.get(review.session);
    if (!found) {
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
      found = { files: files ?? dirtyFiles(checkout, matches), fromItsBaseline };
      bySession.set(review.session, found);
    }
    // A file the reviewer saw is compared as it is now even when it no longer counts as changed: put back as the
    // baseline has it, it is not as it was reviewed.
    const unlisted = Object.keys(review.files).filter((path) => !(path in found.files));
    const unread = unlisted.filter((path) => !(path in current));
    if (unread.length > 0) Object.assign(current, currentBlobs(checkout.root, unread));
    const seen = Object.fromEntries(unlisted.flatMap((path) => (path in current ? [[path, current[path]!]] : [])));
    return { files: { ...seen, ...found.files }, fromItsBaseline: found.fromItsBaseline };
  };

  let review = newest;
  let measured = measure(newest);
  if (!covers(newest, measured.files, checkout.root)) {
    const recent = [...new Set(reviews.map((earlier) => earlier.session).reverse())].slice(0, sessionsBack);
    const lookedAt = new Set([...recent, ...sessions]);
    for (let index = reviews.length - 2; index >= 0; index -= 1) {
      const earlier = reviews[index]!;
      if (!lookedAt.has(earlier.session)) continue;
      const against = measure(earlier);
      if (!covers(earlier, against.files, checkout.root)) continue;
      review = earlier;
      measured = against;
      break;
    }
  }
  // Measured any other way than from its own session's baseline, a later edit can go unseen, so the line does
  // not say there was none.
  const shown = measured.fromItsBaseline || review.imagesFresh !== true ? review : { ...review, imagesFresh: null };
  return {
    line: reportLine({ review: shown, changedSince: differing(review, measured.files, checkout.root), now: now(env) }),
    review,
  };
}

/** The session ids a command run by an agent can name, most specific first. */
export const sessionsFrom = (named: string | undefined, env: NodeJS.ProcessEnv = process.env) =>
  named ? [named] : [env.CODEX_THREAD_ID, env.CLAUDE_CODE_SESSION_ID].filter((id): id is string => Boolean(id));
