/**
 * What git says about a checkout, for the hold: where it is, what a session has changed in it, and a blob id for
 * each changed file. Contents are compared, never times, so a rebase or a checkout that rewrites a file without
 * changing it does not look like an edit.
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
 * The blob id of each path as it is in the working tree, or `-` for one that does not exist. A symbolic link or a
 * folder is left out: git stores a link as its target's name, so its content can never be compared.
 */
function workingBlobs(root: string, paths: string[]): FileState {
  const state: FileState = {};
  const present: string[] = [];
  for (const path of paths) {
    const entry = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!entry) state[path] = absent;
    else if (entry.isFile() && !path.includes("\n")) present.push(path);
  }
  if (present.length === 0) return state;
  // `--no-filters` would skip line-ending conversion, and then a file git calls unchanged would hash differently.
  const hashed = git(root, ["hash-object", "--stdin-paths"], `${present.join("\n")}\n`);
  const ids = hashed?.split("\n").filter(Boolean) ?? [];
  if (ids.length === present.length) {
    present.forEach((path, index) => {
      state[path] = ids[index]!;
    });
    return state;
  }
  // One of the files went away between the listing and the hashing, which stops the whole batch: take them singly.
  for (const path of present) state[path] = git(root, ["hash-object", "--", path])?.trim() || absent;
  return state;
}

/** The blob id of each path in a commit's tree. A path the tree does not hold is left out. */
function treeBlobs(root: string, commit: string, paths: string[]): FileState {
  const state: FileState = {};
  for (let start = 0; start < paths.length; start += 200) {
    const listed = must(root, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", ...paths.slice(start, start + 200)]);
    for (const entry of list(listed)) {
      const tab = entry.indexOf("\t");
      const [, type, id] = entry.slice(0, tab).split(" ");
      if (type === "blob" && id) state[entry.slice(tab + 1)] = id;
    }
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

/** The upstream default branch as a ref, or null when the checkout has no remote. */
function upstreamRef(root: string): string | null {
  const named = git(root, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])?.trim();
  if (named) return named;
  for (const ref of ["refs/remotes/origin/main", "refs/remotes/origin/master"])
    if (git(root, ["rev-parse", "-q", "--verify", `${ref}^{commit}`]) !== null) return ref;
  return null;
}

/** True when a commit is still in the repository. */
export const commitExists = (root: string, commit: string) => git(root, ["cat-file", "-e", `${commit}^{commit}`]) !== null;

/** True when `ancestor` is `commit` or one of its ancestors. */
export const isAncestor = (root: string, ancestor: string, commit: string) =>
  git(root, ["merge-base", "--is-ancestor", ancestor, commit]) !== null;

/**
 * A reflog subject for a commit made in this checkout: a commit, an amend, a hand-resolved merge, a cherry-pick, a
 * revert, an applied patch, or a commit replayed by a rebase, whichever command ran the rebase (a pull that
 * rebases logs `pull (pick)`). A fast-forward, a reset, a checkout and the start and finish of a rebase only move
 * to commits that were made somewhere else.
 */
const madeHere =
  /^(?:commit|cherry-pick|revert|am)\b|^(?:pull|rebase)\b.*?\((?:pick|continue|squash|fixup|reword|edit)\): /;

/** A cherry-pick that could fast-forward made no commit: it moved to one that was already there. */
const movedOnly = /: fast-forward$/i;

/**
 * The paths touched by the commits made in this checkout since a moment. Only the reflog tells such a commit from
 * one that was pulled in: once it is pushed, or squashed upstream and pulled back, the history shows the two
 * alike. With no reflog nothing is listed.
 */
function committedHere(root: string, since: string): Set<string> {
  // A reflog entry's time is in whole seconds.
  const from = Math.floor(Date.parse(since) / 1000);
  const commits = new Set<string>();
  const log = git(root, ["reflog", "show", "--date=unix", "--format=%H%x09%gd%x09%gs", "-n", "2000", "HEAD"]);
  for (const line of log?.split("\n") ?? []) {
    const [commit, selector, ...rest] = line.split("\t");
    const subject = rest.join("\t");
    const time = Number(selector?.match(/@\{(\d+)\}$/)?.[1]);
    if (commit && time >= from && madeHere.test(subject) && !movedOnly.test(subject)) commits.add(commit);
  }
  if (commits.size === 0) return new Set();
  // For a merge this lists only what was changed by hand, not everything the merge brought in.
  const touched = must(
    root,
    ["diff-tree", "--cc", "-r", "--root", "--no-renames", "--name-only", "--no-commit-id", "-z", "--stdin"],
    `${[...commits].join("\n")}\n`,
  );
  return new Set(list(touched));
}

export type Changed = {
  /** Each changed interface file and its blob id now. */
  files: FileState;
  /** The newest modification time among the changed files that exist. */
  lastChangeMs: number | null;
};

/**
 * The interface files a session has changed in a checkout: those whose content differs from what its baseline
 * says they were. Throws when git fails, so that a failure is never read as "nothing changed".
 */
export function changedSince(
  checkout: Checkout,
  baseline: Pick<Baseline, "head" | "dirty" | "at">,
  matches: (path: string) => boolean,
): Changed {
  const { root } = checkout;
  const paths = [...new Set([...candidates(root, baseline.head, matches), ...Object.keys(baseline.dirty).filter(matches)])];
  if (paths.length === 0) return { files: {}, lastChangeMs: null };
  const current = workingBlobs(root, paths);
  const committed = paths.filter((path) => !(path in baseline.dirty));
  const before = baseline.head && committed.length ? treeBlobs(root, baseline.head, committed) : {};
  let files: FileState = {};
  for (const path of paths) {
    const is = current[path];
    const was = baseline.dirty[path] ?? before[path] ?? absent;
    if (is !== undefined && is !== was) files[path] = is;
  }
  if (baseline.head && checkout.head && checkout.head !== baseline.head && Object.keys(files).length) {
    // The newest upstream commit this checkout holds. The tip of the upstream branch is no use here: another
    // worktree's fetch moves it, and the session's own work reaches it when its pull request is merged.
    const ref = upstreamRef(root);
    const arrived = ref ? git(root, ["merge-base", "HEAD", ref])?.trim() : null;
    // When that commit was already there at the baseline, nothing has come in from upstream since.
    if (arrived && !isAncestor(root, arrived, baseline.head)) {
      const upstream = treeBlobs(root, arrived, Object.keys(files));
      const asUpstream = Object.keys(files).filter((path) => (upstream[path] ?? absent) === files[path]);
      if (asUpstream.length) {
        // A file that reads as upstream has it came in by a merge, a pull or a rebase, and is not this session's,
        // unless a commit made here since the baseline changed it: pushed work reads as upstream has it too.
        const own = committedHere(root, baseline.at);
        files = Object.fromEntries(Object.entries(files).filter(([path]) => !asUpstream.includes(path) || own.has(path)));
      }
    }
  }
  return { files, lastChangeMs: newestChange(root, Object.keys(files)) };
}

/** The newest modification time among paths that exist, or null when none does. */
export function newestChange(root: string, paths: string[]): number | null {
  let newest: number | null = null;
  for (const path of paths) {
    const time = lstatSync(join(root, path), { throwIfNoEntry: false })?.mtimeMs;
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
