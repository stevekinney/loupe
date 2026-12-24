/**
 * What git says about a checkout, for the hold: where it is, what a session has changed in it, and a blob id for
 * each changed file. Whose work a file is, is decided by its content and by the checkout's own log of the commits
 * it made, never by the file's time, so a rebase or a checkout that rewrites a file without changing it does not
 * look like an edit. A file's time is read for one thing only: to say when the newest change was made.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Baseline, FileState } from "./store";

/** The mark for a file that does not exist. */
export const absent = "-";

let deadline = Number.POSITIVE_INFINITY;

/** Every git call after this must finish by `at` (milliseconds since the epoch); a call past it throws. */
export const setDeadline = (at: number) => {
  deadline = at;
};

/**
 * Runs git in a folder. Returns its output, or null when git exits with an error. Throws when git cannot be run
 * or runs out of time, so a slow disk is never mistaken for an answer. Never takes a lock the agent may hold.
 */
function git(directory: string, args: string[], input?: string): string | null {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error(`Ran out of time before git ${args[0]}.`);
  const result = spawnSync("git", ["-C", directory, ...args], {
    encoding: "utf8",
    input,
    timeout: Math.min(4000, remaining),
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" },
  });
  if (result.error) throw new Error(`git ${args[0]} did not run: ${result.error.message}`);
  if (result.signal) throw new Error(`git ${args[0]} was stopped by ${result.signal}.`);
  return result.status === 0 ? result.stdout : null;
}

/** Runs a git command that must succeed. */
function must(directory: string, args: string[], input?: string): string {
  const output = git(directory, args, input);
  if (output === null) throw new Error(`git ${args[0]} failed in ${directory}.`);
  return output;
}

const list = (output: string) => output.split("\0").filter(Boolean);

export type Checkout = {
  /** The top folder of the checkout, with symbolic links resolved. */
  root: string;
  /** The git folder the checkout shares with its linked worktrees. */
  commonDir: string;
  /** The checkout's own git folder, where git keeps the marks of a merge that is not finished. */
  gitDir: string;
  head: string | null;
  branch: string | null;
};

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** The git folder a folder's checkout shares with its linked worktrees. Older gits give it relative to the folder. */
const commonDirectory = (directory: string, reported: string) => real(resolve(directory, reported));

/** The checkout a folder is in, or null when it is in none. */
export function checkoutAt(directory: string): Checkout | null {
  if (!directory || !statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return null;
  // One question answers all five in a checkout with a commit, which is nearly every one.
  const whole = git(directory, [
    "rev-parse",
    "--show-toplevel",
    "--git-common-dir",
    "--absolute-git-dir",
    "HEAD",
    "--symbolic-full-name",
    "HEAD",
  ]);
  const [top, common, own, head, ref] = whole?.split("\n") ?? [];
  if (top && common && own && head && ref)
    return {
      root: real(top),
      commonDir: commonDirectory(directory, common),
      gitDir: real(own),
      head,
      // A detached checkout names no branch.
      branch: ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null,
    };
  // No commit yet, or no checkout at all.
  const located = git(directory, ["rev-parse", "--show-toplevel", "--git-common-dir", "--absolute-git-dir"]);
  const [root, commonDir, gitDir] = located?.split("\n") ?? [];
  if (!root || !commonDir || !gitDir) return null;
  return {
    root: real(root),
    commonDir: commonDirectory(directory, commonDir),
    gitDir: real(gitDir),
    head: git(root, ["rev-parse", "-q", "--verify", "HEAD^{commit}"])?.trim() || null,
    branch: git(root, ["symbolic-ref", "-q", "--short", "HEAD"])?.trim() || null,
  };
}

/** The folder of the project's main checkout, for naming it. */
export const projectFolder = (checkout: Checkout) =>
  checkout.commonDir.endsWith("/.git") ? checkout.commonDir.slice(0, -"/.git".length) : checkout.commonDir.replace(/\.git$/, "");

/** True when a checkout is a live project's main checkout or one of its linked worktrees. */
export function inProject(checkout: Checkout, project: string): boolean {
  const main = real(project);
  const marker = lstatSync(join(main, ".git"), { throwIfNoEntry: false });
  if (!marker) return false;
  if (marker.isDirectory()) return checkout.commonDir === real(join(main, ".git"));
  // The project is named by one of its linked worktrees, whose `.git` is a file that points at the shared folder.
  const named = git(main, ["rev-parse", "--git-common-dir"])?.trim();
  return Boolean(named) && commonDirectory(main, named!) === checkout.commonDir;
}

/**
 * What is at a path, without following a link, or undefined when nothing is. A path under something that is not
 * a folder, such as `a/b` once `a` has become a file or a link that leads back to itself, names nothing either.
 */
export function entryAt(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTDIR" || code === "ELOOP") return undefined;
    throw error;
  }
}

/**
 * The blob id of each path as it is in the working tree, or `-` for one that does not exist. A symbolic link or a
 * folder is left out: git stores a link as its target's name, so its content can never be compared.
 *
 * A file is hashed as git would store it, so one checked out with other line endings than it is stored with reads
 * as unchanged. With `asStored` false it is hashed byte for byte, which is what a file already stored with those
 * line endings needs.
 */
function workingBlobs(root: string, paths: string[], asStored = true): FileState {
  const state: FileState = {};
  const present: string[] = [];
  for (const path of paths) {
    const entry = entryAt(join(root, path));
    if (!entry) state[path] = absent;
    else if (entry.isFile() && !path.includes("\n")) present.push(path);
  }
  if (present.length === 0) return state;
  const hash = asStored ? ["hash-object"] : ["hash-object", "--no-filters"];
  const hashed = git(root, [...hash, "--stdin-paths"], `${present.join("\n")}\n`);
  const ids = hashed?.split("\n").filter(Boolean) ?? [];
  if (ids.length === present.length) {
    present.forEach((path, index) => {
      state[path] = ids[index]!;
    });
    return state;
  }
  // One of the files went away between the listing and the hashing, which stops the whole batch: take them singly.
  for (const path of present) state[path] = git(root, [...hash, "--", path])?.trim() || absent;
  return state;
}

/** Past this many paths, naming each to git costs more than listing the whole tree and picking them out. */
const listWholeTreeAbove = 400;

/**
 * The blob id of each path in a tree, named by a commit or by one of git's own marks. A path the tree does not
 * hold is left out. Throws when git cannot read the tree, or with `orNothing` gives null.
 */
function treeBlobs(root: string, tree: string, paths: string[]): FileState;
function treeBlobs(root: string, tree: string, paths: string[], orNothing: true): FileState | null;
function treeBlobs(root: string, tree: string, paths: string[], orNothing = false): FileState | null {
  const state: FileState = {};
  const take = (listed: string, wanted?: Set<string>) => {
    for (const entry of list(listed)) {
      const tab = entry.indexOf("\t");
      const [, type, id] = entry.slice(0, tab).split(" ");
      const path = entry.slice(tab + 1);
      if (type === "blob" && id && (!wanted || wanted.has(path))) state[path] = id;
    }
  };
  if (paths.length > listWholeTreeAbove) {
    // git checks every entry of a folder against every path it is given, so many paths cost their number squared.
    let whole: string | null = null;
    try {
      whole = git(root, ["ls-tree", "-r", "-z", "--full-tree", tree]);
    } catch (error) {
      // A tree too large to list whole is read path by path, below. Time that has run out stays run out.
      if (Date.now() >= deadline) throw error;
    }
    if (whole !== null) {
      take(whole, new Set(paths));
      return state;
    }
  }
  for (let start = 0; start < paths.length; start += 200) {
    const args = ["ls-tree", "-r", "-z", "--full-tree", tree, "--", ...paths.slice(start, start + 200)];
    const listed = orNothing ? git(root, args) : must(root, args);
    if (listed === null) return null;
    take(listed);
  }
  return state;
}

/** Interface files that differ from a commit in the working tree, plus the untracked ones git does not ignore. */
function candidates(root: string, commit: string | null, matches: (path: string) => boolean): string[] {
  const tracked = commit
    ? must(root, ["diff", "--no-renames", "--name-only", "-z", commit, "--"])
    : must(root, ["ls-files", "-z"]);
  const untracked = must(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return [...new Set([...list(tracked), ...list(untracked)])].filter(matches);
}

/** The interface files that differ from `HEAD` right now, with their blob ids: what a new baseline sets aside. */
export function dirtyFiles(checkout: Checkout, matches: (path: string) => boolean): FileState {
  return workingBlobs(checkout.root, candidates(checkout.root, checkout.head, matches));
}

/** True when a commit is still in the repository. */
export const commitExists = (root: string, commit: string) => git(root, ["cat-file", "-e", `${commit}^{commit}`]) !== null;

/**
 * A reflog subject for a commit made in this checkout: a commit, an amend, a merge concluded by hand, a
 * cherry-pick, a revert or an applied patch. A rebase's entries are left out, because each commit it replays was
 * first made by one of these and touches the same paths. A pull, a merge that needed no hand, a fast-forward, a
 * reset and a checkout only move to commits that were made somewhere else.
 */
const madeHere = /^(?:commit|cherry-pick|revert|am)\b/;

/**
 * A cherry-pick that could fast-forward made no commit: it moved to one that was already there. Only this exact
 * subject says so; a commit whose own message ends the same way is a commit.
 */
const movedOnly = /^(?:cherry-pick|revert): fast-forward$/;

const amended = /^commit \(amend\)/;

/** A commit this checkout made, as its own log of where `HEAD` has been records it. */
export type Made = {
  commit: string;
  parents: string[];
  /** Where `HEAD` was just before, when the log still says. */
  previous: string | null;
  amend: boolean;
};

/**
 * The commits made in this checkout since a moment, newest first. Only the checkout's own log of where `HEAD` has
 * been tells such a commit from one that came in by a pull, a merge or a change of branch: the history shows them
 * alike, and once a commit is pushed, or squashed upstream and pulled back, so does the upstream branch. With no
 * such log nothing is listed.
 */
function commitsMadeHere(root: string, since: string): Made[] {
  // The log keeps whole seconds. A commit it places in the second the session began may have been made before
  // the session, and no agent commits within a second of starting, so that second is left out.
  const from = Math.ceil(Date.parse(since) / 1000);
  const log = git(root, ["reflog", "show", "--date=unix", "--format=%H%x09%P%x09%gd%x09%gs", "-n", "2000", "HEAD"]);
  const entries = (log?.split("\n") ?? []).map((line) => line.split("\t"));
  const made: Made[] = [];
  const seen = new Set<string>();
  entries.forEach(([commit, parents, selector, ...rest], index) => {
    const subject = rest.join("\t");
    const time = Number(selector?.match(/@\{(\d+)\}$/)?.[1]);
    if (!commit || !(time >= from) || !madeHere.test(subject) || movedOnly.test(subject) || seen.has(commit)) return;
    seen.add(commit);
    made.push({
      commit,
      parents: parents ? parents.split(" ") : [],
      // The entry before this one in time is the next one down.
      previous: entries[index + 1]?.[0] || null,
      amend: amended.test(subject),
    });
  });
  return made;
}

const names = ["-r", "--no-renames", "--name-only", "--no-commit-id", "-z"];

/**
 * The paths that commits made in this checkout changed by this checkout's own hand.
 *
 * A commit changed what differs from its parent. An amend changed what differs from the commit it replaced, which
 * may have been someone else's. A merge concluded by hand changed only what git could not merge by itself and
 * what was then written differently from both sides: the files that differ from every parent, less those that
 * are exactly what git's own merge of the parents gives. A git too old to redo the merge says nothing of it.
 */
function touchedBy(root: string, made: Made[]): Set<string> {
  const touched = new Set<string>();
  const plain: string[] = [];
  const merges: string[] = [];
  for (const entry of made) {
    if (entry.amend && entry.previous) plain.push(`${entry.commit} ${entry.previous}`);
    else if (entry.parents.length > 1) merges.push(entry.commit);
    else plain.push(entry.commit);
  }
  if (plain.length > 0) {
    const listed = must(root, ["diff-tree", "--root", ...names, "--stdin"], `${plain.join("\n")}\n`);
    for (const path of list(listed)) touched.add(path);
  }
  for (const merge of merges) {
    const unlikeEitherSide = git(root, ["diff-tree", "--cc", ...names, merge]);
    const unlikeGitsMerge = git(root, ["diff-tree", "--remerge-diff", ...names, merge]);
    if (unlikeEitherSide === null || unlikeGitsMerge === null) continue;
    const byHand = new Set(list(unlikeGitsMerge));
    for (const path of list(unlikeEitherSide)) if (byHand.has(path)) touched.add(path);
  }
  return touched;
}

/** The marks git keeps in a checkout's git folder while it is bringing in another commit and has not finished. */
const unfinishedMarks = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD"];

const tenMinutes = 10 * 60 * 1000;

/**
 * The trees git itself has written into the working folder for a merge, a cherry-pick, a revert or a rebase that
 * is not finished: the result of its own merge, conflict marks and all, and the commit being brought in. Empty
 * when no such operation is under way.
 */
function gitsOwnTrees(checkout: Checkout): string[] {
  const marks = unfinishedMarks
    .map((name) => ({ name, entry: statSync(join(checkout.gitDir, name), { throwIfNoEntry: false }) }))
    .filter((mark) => mark.entry);
  if (marks.length === 0) return [];
  // A revert brings in the undoing of a commit, which no tree holds.
  const trees = marks.map((mark) => mark.name).filter((name) => name !== "REVERT_HEAD");
  // git leaves the result of its last merge behind after an operation that has no other mark, such as a stash
  // that did not apply cleanly. One written long before this operation began is not this operation's.
  const result = statSync(join(checkout.gitDir, "AUTO_MERGE"), { throwIfNoEntry: false });
  if (result && marks.some((mark) => Math.abs(result.mtimeMs - mark.entry!.mtimeMs) <= tenMinutes)) trees.unshift("AUTO_MERGE");
  return trees;
}

export type Changed = {
  /** Each changed interface file and its blob id now. */
  files: FileState;
  /** The newest modification time among the changed files that exist. */
  lastChangeMs: number | null;
  /** The commits this checkout has made since the baseline, newest first. */
  made: Made[];
};

/**
 * The interface files a session has changed in a checkout. A file is the session's when it differs from `HEAD`
 * right now, or a commit made in this checkout since the baseline touched it, and its content is not what the
 * baseline says it was. Everything else that differs from the baseline's commit came in by a pull, a merge or a
 * change of branch, and is someone else's work. So is what git itself wrote for a merge that is not finished,
 * and a file whose bytes are still what the baseline's commit stores. Throws when git fails, so that a failure is
 * never read as "nothing changed".
 */
export function changedSince(
  checkout: Checkout,
  baseline: Pick<Baseline, "head" | "dirty" | "at">,
  matches: (path: string) => boolean,
): Changed {
  const { root } = checkout;
  const made = commitsMadeHere(root, baseline.at);
  const uncommitted = candidates(root, checkout.head, matches);
  const gitsOwn = uncommitted.length > 0 ? gitsOwnTrees(checkout) : [];
  // While `HEAD` is where the baseline found it, a file that does not differ from it is as the baseline saw it.
  // The commits then matter only to tell the session's own work from what an unfinished merge brought in.
  const committed =
    made.length > 0 && (checkout.head !== baseline.head || gitsOwn.length > 0) ? touchedBy(root, made) : new Set<string>();
  const paths = [...new Set([...uncommitted, ...[...committed].filter(matches)])];
  if (paths.length === 0) return { files: {}, lastChangeMs: null, made };
  const current = workingBlobs(root, paths);
  const tracked = paths.filter((path) => !(path in baseline.dirty));
  const before = baseline.head && tracked.length ? treeBlobs(root, baseline.head, tracked) : {};
  const was = (path: string) => baseline.dirty[path] ?? before[path] ?? absent;
  const files: FileState = {};
  for (const path of paths) {
    const is = current[path];
    if (is !== undefined && is !== was(path)) files[path] = is;
  }

  // An uncommitted file that is exactly what git wrote for an unfinished merge is the merge's, unless a commit
  // of this checkout's own touched it, as when the session merges a branch it has worked on.
  const open = uncommitted.filter((path) => path in files && !committed.has(path));
  for (const tree of open.length > 0 ? gitsOwn : []) {
    const wrote = treeBlobs(root, tree, open, true);
    if (!wrote) continue;
    for (const path of open) if (path in files && (wrote[path] ?? absent) === files[path]) delete files[path];
  }

  // A file stored with the line endings git would now convert hashes differently though not a byte has changed.
  const differing = Object.keys(files).filter((path) => files[path] !== absent);
  if (differing.length > 0) {
    const bytes = workingBlobs(root, differing, false);
    for (const path of differing) if (bytes[path] === was(path)) delete files[path];
  }
  return { files, lastChangeMs: newestChange(root, Object.keys(files)), made };
}

/**
 * Interface files in commits this checkout made that `HEAD` no longer holds and a local branch still does: work
 * a session committed and then left by changing branch. It does not count as changed, because the files in this
 * folder do not hold it, and so a stop here is not held for it. The hold logs it, so that the gap can be counted.
 */
export function leftElsewhere(
  checkout: Checkout,
  made: Made[],
  matches: (path: string) => boolean,
): { commits: string[]; files: string[] } | null {
  if (made.length === 0 || !checkout.head) return null;
  const { root } = checkout;
  const newest = made.slice(0, 200);
  const outside = git(root, ["rev-list", "-n", "5000", "--stdin"], `${newest.map((entry) => entry.commit).join("\n")}\n^${checkout.head}\n`);
  const unreached = new Set(outside?.split("\n").filter(Boolean) ?? []);
  const left = newest.filter((entry) => unreached.has(entry.commit));
  if (left.length === 0) return null;
  // A commit no branch holds was thrown away, by a reset, an amend or a rebase.
  const branches = git(root, ["name-rev", "--refs=refs/heads/*", "--name-only", ...left.map((entry) => entry.commit)]);
  const named = branches?.split("\n") ?? [];
  const kept = left.filter((_, index) => named[index] && named[index] !== "undefined");
  if (kept.length === 0) return null;
  const files = [...touchedBy(root, kept)].filter(matches).sort();
  return files.length > 0 ? { commits: kept.map((entry) => entry.commit), files } : null;
}

/** The newest modification time among paths that exist, or null when none does. */
export function newestChange(root: string, paths: string[]): number | null {
  let newest: number | null = null;
  for (const path of paths) {
    const time = entryAt(join(root, path))?.mtimeMs;
    if (time !== undefined && (newest === null || time > newest)) newest = time;
  }
  return newest;
}

/** The blob ids of some paths as they are now. */
export const currentBlobs = (root: string, paths: string[]) => workingBlobs(root, paths);

/** A short, stable name for one state of a set of files. */
export function stateKey(files: Record<string, string>): string {
  const lines = Object.entries(files)
    .map(([path, id]) => `${path}=${id}`)
    .sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16);
}
