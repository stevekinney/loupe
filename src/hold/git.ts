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
 * or runs out of time, so a slow disk is never mistaken for an answer. Throws too when git is stopped by a signal,
 * unless the caller says a git that stops itself has only failed. Never takes a lock the agent may hold.
 */
function git(directory: string, args: string[], input?: string, stopped: "throws" | "fails" = "throws"): string | null {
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
  if (result.signal && stopped === "throws") throw new Error(`git ${args[0]} was stopped by ${result.signal}.`);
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
  // One question answers all four in a checkout with a commit, which is nearly every one.
  const whole = git(directory, ["rev-parse", "--show-toplevel", "--git-common-dir", "HEAD", "--symbolic-full-name", "HEAD"]);
  const [top, common, head, ref] = whole?.split("\n") ?? [];
  if (top && common && head && ref)
    return {
      root: real(top),
      commonDir: commonDirectory(directory, common),
      head,
      // A detached checkout names no branch.
      branch: ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null,
    };
  // No commit yet, or no checkout at all.
  const located = git(directory, ["rev-parse", "--show-toplevel", "--git-common-dir"]);
  const [root, commonDir] = located?.split("\n") ?? [];
  if (!root || !commonDir) return null;
  return {
    root: real(root),
    commonDir: commonDirectory(directory, commonDir),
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
 * The blob id of each path in a tree, named by a commit or by one of git's own marks, and perhaps of other files
 * of the tree as well. A path the tree does not hold is left out. Throws when git cannot read the tree.
 */
function treeBlobs(root: string, tree: string, paths: string[]): FileState {
  const state: FileState = {};
  const take = (listed: string) => {
    for (const entry of list(listed)) {
      const tab = entry.indexOf("\t");
      const [, type, id] = entry.slice(0, tab).split(" ");
      if (type === "blob" && id) state[entry.slice(tab + 1)] = id;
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
      // Every file of the tree, which is more than was asked for and costs nothing to hold.
      take(whole);
      return state;
    }
  }
  for (let start = 0; start < paths.length; start += 200) {
    take(must(root, ["ls-tree", "-r", "-z", "--full-tree", tree, "--", ...paths.slice(start, start + 200)]));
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
 * cherry-pick, a revert, an applied patch, or the commit a rebase makes from what was staged where it had
 * stopped, on a conflict or for an edit. A rebase's other entries are left out, because each commit it replays by
 * itself was first made by one of these and touches the same paths. A rebase run by applying patches words the
 * commit it makes from what was staged like one it replayed, so that commit is not told apart. A pull, a merge
 * that needed no hand, a fast-forward, a reset and a checkout only move to commits that were made somewhere else.
 */
const madeHere = /^(?:commit|cherry-pick|revert|am)\b|^rebase \(continue\)/;

/**
 * A cherry-pick that could fast-forward made no commit: it moved to one that was already there. Only this exact
 * subject says so; a commit whose own message ends the same way is a commit.
 */
const movedOnly = /^cherry-pick: fast-forward$/;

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
  // Each entry is taken on its own. An amend that changes nothing within the second gives the same commit again,
  // and what that entry says of it, that it differs in nothing from the commit it replaced, is not all there is
  // to say of the commit.
  entries.forEach(([commit, parents, selector, ...rest], index) => {
    const subject = rest.join("\t");
    const time = Number(selector?.match(/@\{(\d+)\}$/)?.[1]);
    if (!commit || !(time >= from) || !madeHere.test(subject) || movedOnly.test(subject)) return;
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
 * Whether the git that printed this version redoes a merge when `diff-tree` asks it to. One before 2.36 does not
 * know how. One from 2.36 to 2.46.0 knows the option and aborts when asked this way, which on some systems also
 * files a crash report, so it is never asked. A version that cannot be read is taken for one that cannot.
 */
export function redoesMerges(version: string): boolean {
  const found = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(version);
  if (!found) return false;
  const [major, minor, patch] = [Number(found[1]), Number(found[2]), Number(found[3] ?? 0)];
  return major > 2 || (major === 2 && (minor > 46 || (minor === 46 && patch >= 1)));
}

/**
 * The paths that commits made in this checkout changed by this checkout's own hand.
 *
 * A commit changed what differs from its parent. An amend changed what differs from the commit it replaced, which
 * may have been someone else's. A merge concluded by hand changed only what git could not merge by itself and
 * what was then written differently from both sides: the files that differ from every parent, less those that
 * are exactly what git's own merge of the parents gives. git redoes a merge of two commits only, and a git before
 * 2.46.1 is not asked to, so where it cannot every file that differs from every parent counts.
 */
function touchedBy(root: string, made: Made[]): Set<string> {
  const touched = new Set<string>();
  const plain: string[] = [];
  const replacing: string[] = [];
  const merges: Made[] = [];
  for (const entry of made) {
    if (entry.amend && entry.previous) replacing.push(`${entry.commit} ${entry.previous}`);
    else if (entry.parents.length > 1) merges.push(entry);
    else plain.push(entry.commit);
  }
  // A commit named with another after it is compared with that one, and for as long as git runs it goes on
  // comparing the commit with that one. So the commits that stand alone are named first: an amend that changed
  // nothing within the second is the same commit as the one it replaced.
  const compared = [...plain, ...replacing];
  if (compared.length > 0) {
    const listed = must(root, ["diff-tree", "--root", ...names, "--stdin"], `${compared.join("\n")}\n`);
    for (const path of list(listed)) touched.add(path);
  }
  let redoes: boolean | undefined;
  for (const { commit, parents } of merges) {
    const unlikeEitherSide = list(must(root, ["diff-tree", "--cc", ...names, commit]));
    // Asked to redo a merge of more than two commits, git answers without failing and names no file.
    const redone = parents.length === 2 && (redoes ??= redoesMerges(git(root, ["--version"]) ?? ""));
    // A git that aborts all the same has only failed to redo the merge. It is no reason to give up on the stop.
    const redo = ["diff-tree", "--remerge-diff", ...names, commit];
    const unlikeGitsMerge = redone ? git(root, redo, undefined, "fails") : null;
    const byHand = unlikeGitsMerge === null ? null : new Set(list(unlikeGitsMerge));
    for (const path of unlikeEitherSide) if (!byHand || byHand.has(path)) touched.add(path);
  }
  return touched;
}

/**
 * The commits git names while it is bringing one in and has not finished: for each, the commit whose files come
 * in, and the arguments that list the files it changes. A revert brings in the commit before the one it undoes. A
 * merge changes what its branch has changed since the commit both sides start from.
 */
const unfinished = [
  { incoming: "MERGE_HEAD", changes: ["--merge-base", "HEAD", "MERGE_HEAD"] },
  { incoming: "CHERRY_PICK_HEAD", changes: ["--root", "CHERRY_PICK_HEAD"] },
  { incoming: "REVERT_HEAD^", changes: ["--root", "REVERT_HEAD"] },
  { incoming: "REBASE_HEAD", changes: ["--root", "REBASE_HEAD"] },
];

/**
 * True while a rebase is under way. Its own folder says so: the mark alone outlives a rebase that was quit, and
 * one that stopped and was then continued to its end.
 */
function rebasing(root: string): boolean {
  const folders = git(root, ["rev-parse", "--git-path", "rebase-merge", "--git-path", "rebase-apply"]);
  return (folders?.split("\n").filter(Boolean) ?? []).some((folder) => entryAt(resolve(root, folder)) !== undefined);
}

/**
 * The commits a merge, a cherry-pick, a revert or a rebase that is not finished is bringing in, each with the
 * files it changes. Empty when no such operation is under way.
 *
 * A file is git's own work only when it is exactly the incoming commit's file, at a path that commit changes. A
 * file both sides changed is not, whether git merged it or left its conflict marks in it: git's record of its own
 * merge would say which those are, but the record can hold the session's work too, because a revert held back
 * from committing starts from what is staged and taking a stash back writes the record afresh. Such a file counts
 * until the operation is committed. A file wrongly counted costs one hold that the log shows; a file wrongly left
 * out is never seen again.
 *
 * git is asked for each mark, because a mark is a file only where git keeps a file for every reference, and each
 * linked worktree has marks of its own.
 */
function comingIn(root: string): { commit: string; changes: Set<string> }[] {
  const asked = unfinished.map((operation) => operation.incoming);
  // One line for each name: the kind of thing it names, or the name and "missing".
  const kinds = git(root, ["cat-file", "--batch-check=%(objecttype)"], `${asked.join("\n")}\n`)?.split("\n") ?? [];
  const coming: { commit: string; changes: Set<string> }[] = [];
  unfinished.forEach(({ incoming, changes }, index) => {
    if (kinds[index] !== "commit") return;
    if (incoming === "REBASE_HEAD" && !rebasing(root)) return;
    // Where the two sides of a merge start from two commits, or from none, git cannot say what one side changed.
    // The two dashes keep a file in the folder that is named like a mark from being taken for the mark.
    const changed = git(root, ["diff-tree", ...names, ...changes, "--"]);
    if (changed !== null) coming.push({ commit: incoming, changes: new Set(list(changed)) });
  });
  return coming;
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
 * change of branch, and is someone else's work. So is a file that is exactly the file of a commit git is still
 * bringing in, and a file whose bytes are still what the baseline's commit stores. Throws when git fails, so that
 * a failure is never read as "nothing changed".
 */
export function changedSince(
  checkout: Checkout,
  baseline: Pick<Baseline, "head" | "dirty" | "at">,
  matches: (path: string) => boolean,
): Changed {
  const { root } = checkout;
  const made = commitsMadeHere(root, baseline.at);
  const uncommitted = candidates(root, checkout.head, matches);
  let touched: Set<string> | null = null;
  const touchedHere = () => (touched ??= touchedBy(root, made));
  // While `HEAD` is where the baseline found it, only a file that differs from it now can be the session's: what
  // this checkout has committed on other branches since is not in this folder.
  const committed = checkout.head !== baseline.head ? touchedHere() : new Set<string>();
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

  // An uncommitted file that is exactly the file of a commit git is bringing in, and has not finished with, is
  // that commit's, unless a commit of this checkout's own touched it, as when the session merges a branch it has
  // worked on.
  const open = uncommitted.filter((path) => path in files);
  for (const { commit, changes } of open.length > 0 ? comingIn(root) : []) {
    const compared = open.filter((path) => path in files && changes.has(path) && !touchedHere().has(path));
    const theirs = treeBlobs(root, commit, compared);
    for (const path of compared) if ((theirs[path] ?? absent) === files[path]) delete files[path];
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
  return files.length > 0 ? { commits: [...new Set(kept.map((entry) => entry.commit))], files } : null;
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
