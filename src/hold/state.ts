/**
 * Whether a review covers what a session has changed. A review covers a file when the file is as it was when the
 * reviewer finished, so an edit after the review shows, and a review of old captures does not count at all.
 */
import { isAbsolute, join, relative } from "node:path";
import { type Changed, entryAt } from "./git";
import { type FileState, type Finished, type Review, readReviews } from "./store";

export type Found = {
  /** The saved reviews of one checkout, oldest first. */
  reviews: Review[];
  /** Reviewers that finished in the checkout whose record did not save, oldest first. */
  unsaved: Finished[];
};

const inside = (path: string, folder: string) => {
  const from = relative(folder, path);
  return from === "" || (!from.startsWith("..") && !isAbsolute(from));
};

/** The reviews of a checkout, and the reviewers that finished there without a saved record. */
export function reviewsOf(home: string, root: string): Found {
  const saved = new Set<string>();
  const reviews: Review[] = [];
  const markers: Finished[] = [];
  for (const row of readReviews(home)) {
    if (row.kind === "review") {
      // A record saved while git could not say where the reviewer was names no checkout, so its marker stands,
      // unless the record shows the reviewer opened no image: that is known whatever git said.
      if (row.root !== null || (row.images.length === 0 && !row.unlisted)) saved.add(row.id);
      if (row.root === root) reviews.push(row);
    } else if (row.kind === "finished") markers.push(row);
  }
  const unsaved = markers.filter(
    (marker) => !saved.has(marker.id) && (marker.root === root || (marker.root === null && inside(marker.cwd, root))),
  );
  return { reviews, unsaved };
}

/**
 * The changed files that are not as a review saw them. A file the review lists is compared by content. One it
 * does not list, because another session changed it, counts as seen when it was last written before the newest
 * image the reviewer opened was made: a review shows no more than its captures do, and a capture made at the
 * very moment of a write is not known to show it. With no image whose time is known, the moment the reviewer
 * finished stands in.
 */
export function differing(review: Pick<Review, "at" | "files" | "images">, files: FileState, root: string): string[] {
  const finished = Date.parse(review.at);
  const made = review.images.map((image) => image.mtimeMs).filter((time): time is number => typeof time === "number");
  const shown = made.length > 0 ? Math.min(finished, Math.max(...made)) : finished;
  return Object.keys(files)
    .filter((path) => {
      const seen = review.files[path];
      if (seen !== undefined) return seen !== files[path];
      const written = entryAt(join(root, path))?.mtimeMs;
      return written === undefined || written >= shown;
    })
    .sort();
}

/** True when a review saw nothing made after the last change: it opened no image, or only older ones. */
const sawNothingNew = (review: Review) =>
  (review.images.length === 0 && !review.unlisted) || review.imagesFresh === false;

/** True when a review looked at captures of the files as they are now. */
export const covers = (review: Review, files: FileState, root: string) =>
  !sawNothingNew(review) && differing(review, files, root).length === 0;

export type Assessment = {
  state: "reviewed" | "reviewed-unsaved" | "never-reviewed" | "changed-after-review";
  /** The review that covers the changed set, the unsaved one that counts, or the newest one the work has outgrown. */
  review: string | null;
  /** For `changed-after-review`: the files changed since that review. */
  changedSince: string[];
  /** The newest review since the baseline, when it saw nothing made after the last change and so does not count. */
  stale: Review | null;
};

/** Where a session's changed files stand against the reviews of their checkout. */
export function assess(found: Found, changed: Changed, root: string, baselineAt: string, session: string): Assessment {
  const since = found.reviews.filter((review) => review.at >= baselineAt);
  const newest = since.at(-1);
  const stale = newest && sawNothingNew(newest) ? newest : null;
  for (let index = found.reviews.length - 1; index >= 0; index -= 1) {
    const review = found.reviews[index]!;
    if (covers(review, changed.files, root)) return { state: "reviewed", review: review.id, changedSince: [], stale: null };
  }
  // A marker from before the baseline is another session's reviewer, long gone.
  const unsaved = found.unsaved.findLast(
    (marker) =>
      marker.at >= baselineAt && (changed.lastChangeMs === null || Date.parse(marker.at) > changed.lastChangeMs),
  );
  if (unsaved) return { state: "reviewed-unsaved", review: unsaved.id, changedSince: [], stale: null };
  // A review the work has outgrown is one that saw some of it: the session's own, one that lists a changed file,
  // or one whose captures are newer than some changed file. Another session's review of none of it is no review
  // of this work at all.
  const paths = Object.keys(changed.files);
  const sawSome = (review: Review) =>
    review.session === session ||
    paths.some((path) => path in review.files) ||
    differing(review, changed.files, root).length < paths.length;
  const outgrown = since.findLast((review) => !sawNothingNew(review) && sawSome(review));
  if (outgrown)
    return {
      state: "changed-after-review",
      review: outgrown.id,
      changedSince: differing(outgrown, changed.files, root),
      stale,
    };
  return { state: "never-reviewed", review: null, changedSince: [], stale };
}
