// src/hold/cli.ts
import { dirname as dirname3 } from "node:path";
import { fileURLToPath } from "node:url";
// plugins/loupe/.claude-plugin/plugin.json
var plugin_default = {
  name: "loupe",
  displayName: "Loupe",
  icon: "./assets/icon.png",
  version: "0.28.2",
  description: "Plan interfaces before building them, check rendered screens against a catalog of known defects, and review screenshots of each state. Every rule includes a fix and a way to verify it.",
  author: {
    name: "Lost Gradient",
    url: "https://github.com/stevekinney"
  },
  homepage: "https://github.com/stevekinney/loupe",
  repository: "https://github.com/stevekinney/loupe",
  license: "MIT",
  keywords: ["ui", "ux", "design", "frontend", "accessibility", "review"]
};

// src/hold/git.ts
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
var absent = "-";
var deadline = Number.POSITIVE_INFINITY;
var setDeadline = (at) => {
  deadline = at;
};
function git(directory, args, input, stopped = "throws") {
  const remaining = deadline - Date.now();
  if (remaining <= 0)
    throw new Error(`Ran out of time before git ${args[0]}.`);
  const result = spawnSync("git", ["-C", directory, ...args], {
    encoding: "utf8",
    input,
    timeout: Math.min(4000, remaining),
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" }
  });
  if (result.error)
    throw new Error(`git ${args[0]} did not run: ${result.error.message}`);
  if (result.signal && stopped === "throws")
    throw new Error(`git ${args[0]} was stopped by ${result.signal}.`);
  return result.status === 0 ? result.stdout : null;
}
function must(directory, args, input) {
  const output = git(directory, args, input);
  if (output === null)
    throw new Error(`git ${args[0]} failed in ${directory}.`);
  return output;
}
var list = (output) => output.split("\x00").filter(Boolean);
var real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
var commonDirectory = (directory, reported) => real(resolve(directory, reported));
function checkoutAt(directory) {
  if (!directory || !statSync(directory, { throwIfNoEntry: false })?.isDirectory())
    return null;
  const whole = git(directory, ["rev-parse", "--show-toplevel", "--git-common-dir", "HEAD", "--symbolic-full-name", "HEAD"]);
  const [top, common, head, ref] = whole?.split(`
`) ?? [];
  if (top && common && head && ref)
    return {
      root: real(top),
      commonDir: commonDirectory(directory, common),
      head,
      branch: ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null
    };
  const located = git(directory, ["rev-parse", "--show-toplevel", "--git-common-dir"]);
  const [root, commonDir] = located?.split(`
`) ?? [];
  if (!root || !commonDir)
    return null;
  return {
    root: real(root),
    commonDir: commonDirectory(directory, commonDir),
    head: git(root, ["rev-parse", "-q", "--verify", "HEAD^{commit}"])?.trim() || null,
    branch: git(root, ["symbolic-ref", "-q", "--short", "HEAD"])?.trim() || null
  };
}
var projectFolder = (checkout) => checkout.commonDir.endsWith("/.git") ? checkout.commonDir.slice(0, -"/.git".length) : checkout.commonDir.replace(/\.git$/, "");
function inProject(checkout, project) {
  const main = real(project);
  const marker = lstatSync(join(main, ".git"), { throwIfNoEntry: false });
  if (!marker)
    return false;
  if (marker.isDirectory())
    return checkout.commonDir === real(join(main, ".git"));
  const named = git(main, ["rev-parse", "--git-common-dir"])?.trim();
  return Boolean(named) && commonDirectory(main, named) === checkout.commonDir;
}
function entryAt(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    const code = error.code;
    if (code === "ENOTDIR" || code === "ELOOP")
      return;
    throw error;
  }
}
function workingBlobs(root, paths, asStored = true) {
  const state = {};
  const present = [];
  for (const path of paths) {
    const entry = entryAt(join(root, path));
    if (!entry)
      state[path] = absent;
    else if (entry.isFile() && !path.includes(`
`))
      present.push(path);
  }
  if (present.length === 0)
    return state;
  const hash = asStored ? ["hash-object"] : ["hash-object", "--no-filters"];
  const hashed = git(root, [...hash, "--stdin-paths"], `${present.join(`
`)}
`);
  const ids = hashed?.split(`
`).filter(Boolean) ?? [];
  if (ids.length === present.length) {
    present.forEach((path, index) => {
      state[path] = ids[index];
    });
    return state;
  }
  for (const path of present)
    state[path] = git(root, [...hash, "--", path])?.trim() || absent;
  return state;
}
var listWholeTreeAbove = 400;
function treeBlobs(root, tree, paths) {
  const state = {};
  const take = (listed) => {
    for (const entry of list(listed)) {
      const tab = entry.indexOf("\t");
      const [, type, id] = entry.slice(0, tab).split(" ");
      if (type === "blob" && id)
        state[entry.slice(tab + 1)] = id;
    }
  };
  if (paths.length > listWholeTreeAbove) {
    let whole = null;
    try {
      whole = git(root, ["ls-tree", "-r", "-z", "--full-tree", tree]);
    } catch (error) {
      if (Date.now() >= deadline)
        throw error;
    }
    if (whole !== null) {
      take(whole);
      return state;
    }
  }
  for (let start = 0;start < paths.length; start += 200) {
    take(must(root, ["ls-tree", "-r", "-z", "--full-tree", tree, "--", ...paths.slice(start, start + 200)]));
  }
  return state;
}
function candidates(root, commit, matches) {
  const tracked = commit ? must(root, ["diff", "--no-renames", "--name-only", "-z", commit, "--"]) : must(root, ["ls-files", "-z"]);
  const untracked = must(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return [...new Set([...list(tracked), ...list(untracked)])].filter(matches);
}
function dirtyFiles(checkout, matches) {
  return workingBlobs(checkout.root, candidates(checkout.root, checkout.head, matches));
}
var commitExists = (root, commit) => git(root, ["cat-file", "-e", `${commit}^{commit}`]) !== null;
var madeHere = /^(?:commit|cherry-pick|revert|am)\b|^rebase \(continue\)/;
var movedOnly = /^cherry-pick: fast-forward$/;
var amended = /^commit \(amend\)/;
function commitsMadeHere(root, since) {
  const from = Math.ceil(Date.parse(since) / 1000);
  const log = git(root, ["reflog", "show", "--date=unix", "--format=%H%x09%P%x09%gd%x09%gs", "-n", "2000", "HEAD"]);
  const entries = (log?.split(`
`) ?? []).map((line) => line.split("\t"));
  const made = [];
  entries.forEach(([commit, parents, selector, ...rest], index) => {
    const subject = rest.join("\t");
    const time = Number(selector?.match(/@\{(\d+)\}$/)?.[1]);
    if (!commit || !(time >= from) || !madeHere.test(subject) || movedOnly.test(subject))
      return;
    made.push({
      commit,
      parents: parents ? parents.split(" ") : [],
      previous: entries[index + 1]?.[0] || null,
      amend: amended.test(subject)
    });
  });
  return made;
}
var names = ["-r", "--no-renames", "--name-only", "--no-commit-id", "-z"];
function redoesMerges(version) {
  const found = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(version);
  if (!found)
    return false;
  const [major, minor, patch] = [Number(found[1]), Number(found[2]), Number(found[3] ?? 0)];
  return major > 2 || major === 2 && (minor > 46 || minor === 46 && patch >= 1);
}
function touchedBy(root, made) {
  const touched = new Set;
  const plain = [];
  const replacing = [];
  const merges = [];
  for (const entry of made) {
    if (entry.amend && entry.previous)
      replacing.push(`${entry.commit} ${entry.previous}`);
    else if (entry.parents.length > 1)
      merges.push(entry);
    else
      plain.push(entry.commit);
  }
  const compared = [...plain, ...replacing];
  if (compared.length > 0) {
    const listed = must(root, ["diff-tree", "--root", ...names, "--stdin"], `${compared.join(`
`)}
`);
    for (const path of list(listed))
      touched.add(path);
  }
  let redoes;
  for (const { commit, parents } of merges) {
    const unlikeEitherSide = list(must(root, ["diff-tree", "--cc", ...names, commit]));
    const redone = parents.length === 2 && (redoes ??= redoesMerges(git(root, ["--version"]) ?? ""));
    const redo = ["diff-tree", "--remerge-diff", ...names, commit];
    const unlikeGitsMerge = redone ? git(root, redo, undefined, "fails") : null;
    const byHand = unlikeGitsMerge === null ? null : new Set(list(unlikeGitsMerge));
    for (const path of unlikeEitherSide)
      if (!byHand || byHand.has(path))
        touched.add(path);
  }
  return touched;
}
var unfinished = [
  { incoming: "MERGE_HEAD", changes: ["--merge-base", "HEAD", "MERGE_HEAD"] },
  { incoming: "CHERRY_PICK_HEAD", changes: ["--root", "CHERRY_PICK_HEAD"] },
  { incoming: "REVERT_HEAD^", changes: ["--root", "REVERT_HEAD"] },
  { incoming: "REBASE_HEAD", changes: ["--root", "REBASE_HEAD"] }
];
function rebasing(root) {
  const folders = git(root, ["rev-parse", "--git-path", "rebase-merge", "--git-path", "rebase-apply"]);
  return (folders?.split(`
`).filter(Boolean) ?? []).some((folder) => entryAt(resolve(root, folder)) !== undefined);
}
function comingIn(root) {
  const asked = unfinished.map((operation) => operation.incoming);
  const kinds = git(root, ["cat-file", "--batch-check=%(objecttype)"], `${asked.join(`
`)}
`)?.split(`
`) ?? [];
  const coming = [];
  unfinished.forEach(({ incoming, changes }, index) => {
    if (kinds[index] !== "commit")
      return;
    if (incoming === "REBASE_HEAD" && !rebasing(root))
      return;
    const changed = git(root, ["diff-tree", ...names, ...changes, "--"]);
    if (changed !== null)
      coming.push({ commit: incoming, changes: new Set(list(changed)) });
  });
  return coming;
}
function changedSince(checkout, baseline, matches) {
  const { root } = checkout;
  const made = commitsMadeHere(root, baseline.at);
  const uncommitted = candidates(root, checkout.head, matches);
  let touched = null;
  const touchedHere = () => touched ??= touchedBy(root, made);
  const committed = checkout.head !== baseline.head ? touchedHere() : new Set;
  const paths = [...new Set([...uncommitted, ...[...committed].filter(matches)])];
  if (paths.length === 0)
    return { files: {}, lastChangeMs: null, made };
  const current = workingBlobs(root, paths);
  const tracked = paths.filter((path) => !(path in baseline.dirty));
  const before = baseline.head && tracked.length ? treeBlobs(root, baseline.head, tracked) : {};
  const was = (path) => baseline.dirty[path] ?? before[path] ?? absent;
  const files = {};
  for (const path of paths) {
    const is = current[path];
    if (is !== undefined && is !== was(path))
      files[path] = is;
  }
  const open = uncommitted.filter((path) => path in files);
  for (const { commit, changes } of open.length > 0 ? comingIn(root) : []) {
    const compared = open.filter((path) => path in files && changes.has(path) && !touchedHere().has(path));
    const theirs = treeBlobs(root, commit, compared);
    for (const path of compared)
      if ((theirs[path] ?? absent) === files[path])
        delete files[path];
  }
  const differing = Object.keys(files).filter((path) => files[path] !== absent);
  if (differing.length > 0) {
    const bytes = workingBlobs(root, differing, false);
    for (const path of differing)
      if (bytes[path] === was(path))
        delete files[path];
  }
  return { files, lastChangeMs: newestChange(root, Object.keys(files)), made };
}
function leftElsewhere(checkout, made, matches) {
  if (made.length === 0 || !checkout.head)
    return null;
  const { root } = checkout;
  const newest = made.slice(0, 200);
  const outside = git(root, ["rev-list", "-n", "5000", "--stdin"], `${newest.map((entry) => entry.commit).join(`
`)}
^${checkout.head}
`);
  const unreached = new Set(outside?.split(`
`).filter(Boolean) ?? []);
  const left = newest.filter((entry) => unreached.has(entry.commit));
  if (left.length === 0)
    return null;
  const branches = git(root, ["name-rev", "--refs=refs/heads/*", "--name-only", ...left.map((entry) => entry.commit)]);
  const named = branches?.split(`
`) ?? [];
  const kept = left.filter((_, index) => named[index] && named[index] !== "undefined");
  if (kept.length === 0)
    return null;
  const files = [...touchedBy(root, kept)].filter(matches).sort();
  return files.length > 0 ? { commits: [...new Set(kept.map((entry) => entry.commit))], files } : null;
}
function newestChange(root, paths) {
  let newest = null;
  for (const path of paths) {
    const time = entryAt(join(root, path))?.mtimeMs;
    if (time !== undefined && (newest === null || time > newest))
      newest = time;
  }
  return newest;
}
function stateKey(files) {
  const lines = Object.entries(files).map(([path, id]) => `${path}=${id}`).sort();
  return createHash("sha256").update(lines.join(`
`)).digest("hex").slice(0, 16);
}

// src/hold/hold.ts
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync4, readFileSync as readFileSync3, statSync as statSync3 } from "node:fs";
import { basename as basename2, join as join6, resolve as resolve3 } from "node:path";

// src/review/record.ts
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync as existsSync3,
  mkdirSync as mkdirSync2,
  readFileSync as readFileSync2,
  readdirSync,
  realpathSync as realpathSync2,
  rmSync,
  statSync as statSync2,
  writeFileSync
} from "node:fs";
import { basename, dirname as dirname2, join as join4, resolve as resolve2 } from "node:path";

// src/hold/store.ts
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join as join2 } from "node:path";

// src/hold/patterns.ts
var defaultPatterns = {
  include: ["**/*.{svelte,vue,astro,tsx,jsx,html,htm,css,scss,sass,less,styl,pcss,postcss}"],
  exclude: [
    "**/*.{test,spec,stories,story,e2e}.*",
    "**/{__tests__,__mocks__,__snapshots__,__fixtures__,fixtures,test,tests,e2e,stories,storybook-static,playwright-report,coverage}/**",
    "**/{node_modules,dist,build,out,target,vendor,generated,__generated__,.svelte-kit,.next,.nuxt,.astro,.output,.turbo,.vercel,.cache}/**",
    "**/*.min.{css,js}",
    "**/*.generated.*"
  ]
};
var escape = (text) => text.replace(/[.+^$()|[\]\\]/g, "\\$&");
function globToRegExp(glob) {
  let source = "";
  let index = 0;
  let depth = 0;
  while (index < glob.length) {
    const character = glob[index];
    if (character === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 3;
      } else {
        source += ".*";
        index += 2;
      }
      continue;
    }
    if (character === "*")
      source += "[^/]*";
    else if (character === "?")
      source += "[^/]";
    else if (character === "{") {
      source += "(?:";
      depth += 1;
    } else if (character === "}" && depth > 0) {
      source += ")";
      depth -= 1;
    } else if (character === "," && depth > 0)
      source += "|";
    else
      source += escape(character);
    index += 1;
  }
  return new RegExp(`^${source}${")".repeat(depth)}$`);
}
function interfaceMatcher(patterns = defaultPatterns) {
  const include = patterns.include.map(globToRegExp);
  const exclude = patterns.exclude.map(globToRegExp);
  return (path) => {
    const normal = path.replaceAll("\\", "/").replace(/^\.\//, "");
    return include.some((pattern) => pattern.test(normal)) && !exclude.some((pattern) => pattern.test(normal));
  };
}

// src/hold/store.ts
var loupeHome = (env = process.env) => env.LOUPE_HOME?.trim() ? env.LOUPE_HOME.trim() : join2(homedir(), ".loupe");
var now = (env = process.env) => {
  const fixed = env.LOUPE_NOW ? new Date(env.LOUPE_NOW) : null;
  return fixed && !Number.isNaN(fixed.getTime()) ? fixed : new Date;
};
var isStringList = (value) => Array.isArray(value) && value.every((entry) => typeof entry === "string");
function readSettings(home) {
  const settings = { interfaceFiles: defaultPatterns, live: [] };
  const path = join2(home, "config.json");
  if (!existsSync(path))
    return { settings, problems: [], exists: false };
  const problems = [];
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { settings, problems: [`config.json does not parse: ${error.message}`], exists: true };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return { settings, problems: ["config.json must hold one object."], exists: true };
  const entries = raw;
  if (entries.live !== undefined) {
    if (isStringList(entries.live))
      settings.live = entries.live;
    else
      problems.push("live must be a list of checkout paths.");
  }
  if (entries.corpus !== undefined) {
    if (typeof entries.corpus === "string" && isAbsolute(entries.corpus))
      settings.corpus = entries.corpus;
    else
      problems.push("corpus must be an absolute path to the private corpus.");
  }
  const patterns = entries.interfaceFiles;
  if (patterns !== undefined) {
    const given = patterns;
    if (given === null || typeof given !== "object" || Array.isArray(given)) {
      problems.push("interfaceFiles must hold include and exclude lists.");
    } else {
      const include = given.include === undefined ? defaultPatterns.include : given.include;
      const exclude = given.exclude === undefined ? defaultPatterns.exclude : given.exclude;
      if (isStringList(include) && isStringList(exclude))
        settings.interfaceFiles = { include, exclude };
      else
        problems.push("interfaceFiles.include and interfaceFiles.exclude must be lists of patterns.");
    }
  }
  return { settings, problems, exists: true };
}
function appendRow(path, row) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(row)}
`);
}
var parseRows = (text) => {
  const rows = [];
  for (const line of text.split(`
`)) {
    if (!line.trim())
      continue;
    try {
      rows.push(JSON.parse(line));
    } catch {}
  }
  return rows;
};
function readRows(path, tailBytes) {
  if (!existsSync(path))
    return [];
  if (tailBytes === undefined)
    return parseRows(readFileSync(path, "utf8"));
  const file = openSync(path, "r");
  try {
    const size = fstatSync(file).size;
    const start = Math.max(0, size - tailBytes);
    const buffer = Buffer.alloc(size - start);
    readSync(file, buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    return parseRows(start === 0 ? text : text.slice(text.indexOf(`
`) + 1));
  } finally {
    closeSync(file);
  }
}
var sessionFile = (home, host, session) => join2(home, "sessions", `${host}-${session.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120)}.jsonl`);
var reviewsFile = (home) => join2(home, "reviews.jsonl");
var holdsFile = (home) => join2(home, "holds.jsonl");
var readSession = (home, host, session) => readRows(sessionFile(home, host, session));
var appendSession = (home, row) => appendRow(sessionFile(home, row.host, row.session), row);
function baselineFor(home, session, root, host) {
  const hosts = host ? [host] : ["claude", "codex"];
  for (const candidate of hosts) {
    const rows = readSession(home, candidate, session);
    for (let index = rows.length - 1;index >= 0; index -= 1) {
      const row = rows[index];
      if (row.kind === "baseline" && row.root === root)
        return row;
    }
  }
  return null;
}
var reviewTailBytes = 4 * 1024 * 1024;
var readReviews = (home, everything = false) => readRows(reviewsFile(home), everything ? undefined : reviewTailBytes);

// src/review/transcript.ts
import { closeSync as closeSync2, existsSync as existsSync2, fstatSync as fstatSync2, openSync as openSync2, readSync as readSync2 } from "node:fs";
import { isAbsolute as isAbsolute2, join as join3 } from "node:path";
var nothingOpened = { images: [], unlisted: false, model: null, effort: null };
var imageFile = /\.(?:png|jpe?g|webp|gif)$/i;
var roleFile = /loupe[^\s"'`<>]*[\\/]agents[\\/](first-look|ui-reviewer)\.md/i;
var roleTask = /(?:^|\/)loupe[_-]?(first[_-]?look|ui[_-]?reviewer)(?:[_-]?\d+)?$/i;
function reviewerFromAgentType(agentType) {
  if (agentType === "loupe:first-look")
    return "first-look";
  if (agentType === "loupe:ui-reviewer")
    return "ui-reviewer";
  return null;
}
var reviewerNamedIn = (text) => text.match(roleFile)?.[1]?.toLowerCase() ?? null;
var readLimit = 1024 * 1024 * 1024;
var pieceBytes = 8 * 1024 * 1024;
var lineLimit = 4 * 1024 * 1024;
var headBytes = 8 * 1024 * 1024;
function eachLine(path, limit, visit) {
  const keep = (line) => {
    if (line.length <= lineLimit)
      visit(line);
  };
  const file = openSync2(path, "r");
  try {
    const size = Math.min(fstatSync2(file).size, limit);
    const piece = Buffer.allocUnsafe(Math.min(pieceBytes, Math.max(size, 1)));
    let carried = [];
    let carriedBytes = 0;
    let oversized = false;
    for (let position = 0;position < size; ) {
      const count = readSync2(file, piece, 0, Math.min(piece.length, size - position), position);
      if (count === 0)
        break;
      position += count;
      const read = piece.subarray(0, count);
      let start = 0;
      for (let newline = read.indexOf(10, start);newline !== -1; newline = read.indexOf(10, start)) {
        const tail = read.subarray(start, newline);
        if (!oversized)
          keep(carried.length ? Buffer.concat([...carried, tail]) : tail);
        carried = [];
        carriedBytes = 0;
        oversized = false;
        start = newline + 1;
      }
      if (start < count && !oversized) {
        carriedBytes += count - start;
        if (carriedBytes > lineLimit) {
          oversized = true;
          carried = [];
        } else
          carried.push(Buffer.from(read.subarray(start)));
      }
    }
    if (carried.length && !oversized)
      keep(Buffer.concat(carried));
  } finally {
    closeSync2(file);
  }
}
function rowIn(line) {
  try {
    const row = JSON.parse(line.toString("utf8"));
    return row && typeof row === "object" ? row : null;
  } catch {
    return null;
  }
}
function rowsOf(path, marks, limit = readLimit) {
  const rows = [];
  eachLine(path, limit, (line) => {
    if (!marks.some((mark) => line.includes(mark)))
      return;
    const row = rowIn(line);
    if (row)
      rows.push(row);
  });
  return rows;
}
var record = (value) => value && typeof value === "object" ? value : {};
var named = (value) => typeof value === "string" && value ? value : null;
function claudeReview(path) {
  const reads = [];
  const failed = new Set;
  let ran = { model: null, effort: null };
  const marks = ['"Read"', '"is_error":true', '"is_error": true', '"type":"assistant"', '"type": "assistant"'];
  for (const row of rowsOf(path, marks)) {
    const { content, model } = record(row.message);
    if (row.type === "assistant" && named(model) && model !== "<synthetic>")
      ran = { model: named(model), effort: named(row.effort) };
    if (!Array.isArray(content))
      continue;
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
var escapes = { n: `
`, t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\x00" };
var unquote = (literal) => literal.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[^])/g, (_, escaped) => {
  if (escaped.length > 1) {
    const point = Number.parseInt(escaped.replace(/^[ux]\{?|\}$/g, ""), 16);
    return point <= 1114111 ? String.fromCodePoint(point) : escaped;
  }
  return escapes[escaped] ?? escaped;
});
var stringLiteral = /(["'`])((?:\\[^]|(?!\1)[^\\])*)\1/g;
function imagesInScript(source, workingDirectory) {
  if (!source.includes("view_image"))
    return [];
  const literals = [];
  for (const match of source.matchAll(stringLiteral)) {
    const quoted = match[2] ?? "";
    const text = match[1] === "`" && quoted.includes("${") ? quoted.slice(0, quoted.indexOf("${")) : quoted;
    if (text)
      literals.push(unquote(text));
  }
  const folders = literals.filter((text) => isAbsolute2(text) && !imageFile.test(text));
  if (workingDirectory)
    folders.push(workingDirectory);
  const images = [];
  for (const text of literals) {
    if (!imageFile.test(text))
      continue;
    if (isAbsolute2(text)) {
      images.push(text);
      continue;
    }
    for (const folder of folders) {
      const joined = [join3(folder, text), `${folder}${text}`].find((candidate) => existsSync2(candidate));
      if (joined) {
        images.push(joined);
        break;
      }
    }
  }
  return images;
}
var answerRow = /"type"\s*:\s*"response_item"/;
var answerKind = /"type"\s*:\s*"custom_tool_call_output"/;
var answerTo = /"call_id"\s*:\s*"([^"\\]+)"/;
var imagePart = /"type"\s*:\s*"input_image"/;
function codexReview(path) {
  const viewings = [];
  const scripts = new Map;
  let workingDirectory = null;
  let ran = { model: null, effort: null };
  eachLine(path, readLimit, (line) => {
    if (line.includes("custom_tool_call_output")) {
      const written = line.toString("latin1");
      if (answerRow.test(written) && answerKind.test(written)) {
        const script = scripts.get(written.match(answerTo)?.[1] ?? "");
        if (script && script.shown === null)
          script.shown = imagePart.test(written);
        return;
      }
    }
    if (!["view_image", '"session_meta"', '"turn_context"'].some((mark) => line.includes(mark)))
      return;
    const row = rowIn(line);
    if (!row)
      return;
    const payload = record(row.payload);
    if (row.type === "session_meta") {
      if (typeof payload.cwd === "string")
        workingDirectory = payload.cwd;
    } else if (row.type === "turn_context") {
      ran = { model: named(payload.model), effort: named(payload.effort) };
    } else if (payload.type === "custom_tool_call" && typeof payload.input === "string") {
      if (!payload.input.includes("view_image"))
        return;
      const viewing = { images: imagesInScript(payload.input, workingDirectory), shown: null };
      viewings.push(viewing);
      if (typeof payload.call_id === "string")
        scripts.set(payload.call_id, viewing);
    } else if (payload.type === "function_call" && payload.name === "view_image") {
      const viewing = { images: [], shown: null };
      try {
        const file = record(JSON.parse(String(payload.arguments))).path;
        if (typeof file === "string" && imageFile.test(file))
          viewing.images.push(file);
      } catch {}
      viewings.push(viewing);
    }
  });
  const opened = viewings.filter((viewing) => viewing.shown !== false);
  const images = opened.flatMap((viewing) => viewing.images);
  return { ...ran, images, unlisted: opened.length > 0 && images.length === 0 };
}
function rolloutReviewer(path) {
  let asked = null;
  let named = null;
  let read = null;
  try {
    const marks = ['"role":"user"', '"role": "user"', "first-look.md", "ui-reviewer.md", '"session_meta"'];
    for (const row of rowsOf(path, marks, headBytes)) {
      const payload = record(row.payload);
      if (row.type === "session_meta") {
        const task = typeof payload.agent_path === "string" ? payload.agent_path.match(roleTask)?.[1] : undefined;
        if (task)
          named ??= task.toLowerCase().includes("first") ? "first-look" : "ui-reviewer";
      } else if (payload.type === "message" && payload.role === "user" && Array.isArray(payload.content)) {
        for (const part of payload.content) {
          const text = record(part).text;
          if (typeof text !== "string" || /^\s*(?:#\s*AGENTS\.md|<)/.test(text))
            continue;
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
function readTranscript(path, host) {
  let opened = nothingOpened;
  if (!path)
    return { ...opened, reviewer: null };
  try {
    opened = host === "codex" ? codexReview(path) : claudeReview(path);
  } catch {}
  return {
    ...opened,
    images: [...new Set(opened.images)],
    reviewer: host === "codex" ? rolloutReviewer(path)?.reviewer ?? null : null
  };
}
function countFindings(words) {
  const lines = words.split(`
`);
  for (let index = lines.length - 1;index >= 0; index -= 1) {
    const match = lines[index].match(/^\s*(?:[-*>]\s+)?[*_`]*Findings[*_`]*\s*:[*_`]*\s*[*_`]*(\d+)\s*\.?\s*[*_`]*\.?\s*$/i);
    if (match)
      return Number(match[1]);
  }
  return null;
}

// src/review/record.ts
var day = 24 * 60 * 60 * 1000;
var keepDays = 30;
var copyLimitBytes = 40 * 1024 * 1024;
function writeBaseline(home, host, session, checkout, source, matches, at) {
  const baseline = {
    kind: "baseline",
    at: at.toISOString(),
    host,
    session,
    root: checkout.root,
    commonDir: checkout.commonDir,
    head: checkout.head,
    branch: checkout.branch,
    dirty: dirtyFiles(checkout, matches),
    source
  };
  appendSession(home, baseline);
  return baseline;
}
function captureDetails() {
  const records = new Map;
  return (image) => {
    const captures = dirname2(image);
    if (basename(captures) !== "captures")
      return {};
    const folder = dirname2(captures);
    let cells = records.get(folder);
    if (!cells) {
      cells = new Map;
      records.set(folder, cells);
      try {
        const record = JSON.parse(readFileSync2(join4(folder, "record.json"), "utf8"));
        for (const cell of Array.isArray(record.cells) ? record.cells : []) {
          const details = {
            ...typeof cell.page === "string" ? { page: cell.page } : {},
            ...typeof cell.width === "number" ? { width: cell.width } : {}
          };
          const slices = Array.isArray(cell.slices) ? cell.slices : [];
          for (const capture of [cell.capture, ...slices.map((slice) => slice?.capture)])
            if (typeof capture === "string")
              cells.set(basename(capture), details);
        }
      } catch {}
    }
    return cells.get(basename(image)) ?? {};
  };
}
function newId(home) {
  const taken = new Set(readReviews(home).map((row) => row.id));
  for (const bytes of [2, 2, 2, 4, 4, 8]) {
    const id = `r-${randomBytes(bytes).toString("hex")}`;
    if (!taken.has(id) && !existsSync3(join4(home, "reviews", id)))
      return id;
  }
  return `r-${randomBytes(12).toString("hex")}`;
}
function prune(home, at) {
  const folder = join4(home, "reviews");
  const stamp = join4(folder, ".pruned");
  try {
    const last = Date.parse(readFileSync2(stamp, "utf8"));
    if (Math.abs(at.getTime() - last) < day)
      return;
  } catch {}
  writeFileSync(stamp, at.toISOString());
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("r-"))
      continue;
    const copies = join4(folder, entry.name);
    if (existsSync3(join4(copies, ".keep")))
      continue;
    if (at.getTime() - statSync2(copies).mtimeMs > keepDays * day)
      rmSync(copies, { recursive: true, force: true });
  }
}
function saveReview(input) {
  const { home, host, session } = input;
  let cwd = input.cwd;
  try {
    cwd = realpathSync2(input.cwd);
  } catch {}
  const at = input.at.toISOString();
  let checkout = null;
  try {
    checkout = checkoutAt(cwd);
  } catch {
    checkout = null;
  }
  const id = newId(home);
  const marker = {
    kind: "finished",
    id,
    at,
    host,
    session,
    agent: input.agent,
    reviewer: input.reviewer,
    cwd,
    root: checkout?.root ?? null
  };
  appendRow(reviewsFile(home), marker);
  let files = {};
  let lastChangeMs = null;
  let everyChangeDated = true;
  if (checkout) {
    const baseline = baselineFor(home, session, checkout.root, host);
    if (baseline) {
      const changed = changedSince(checkout, baseline, input.matches);
      files = changed.files;
      lastChangeMs = changed.lastChangeMs;
    } else {
      files = writeBaseline(home, host, session, checkout, "review", input.matches, input.at).dirty;
      lastChangeMs = newestChange(checkout.root, Object.keys(files));
      everyChangeDated = false;
    }
  }
  if (Object.values(files).includes(absent))
    everyChangeDated = false;
  const opened = input.opened();
  const details = captureDetails();
  const images = [...new Set(opened.images.map((image) => resolve2(cwd, image)))].map((path, index) => {
    const found = statSync2(path, { throwIfNoEntry: false });
    const readable = found?.isFile() ?? false;
    const name = `${String(index + 1).padStart(2, "0")}-${basename(path)}`;
    return {
      path,
      mtimeMs: readable ? found.mtimeMs : null,
      bytes: readable ? found.size : null,
      copy: readable && found.size <= copyLimitBytes ? join4("reviews", id, name) : null,
      ...details(path)
    };
  });
  const times = images.map((image) => image.mtimeMs).filter((time) => time !== null);
  const newest = lastChangeMs;
  const imagesFresh = images.length === 0 ? opened.unlisted ? null : false : newest === null || times.length === 0 ? null : times.some((time) => time > newest) ? everyChangeDated ? true : null : false;
  const review = {
    kind: "review",
    id,
    at,
    host,
    session,
    agent: input.agent,
    reviewer: input.reviewer,
    model: opened.model,
    effort: opened.effort,
    relayed: input.relayed,
    cwd,
    root: checkout?.root ?? null,
    commonDir: checkout?.commonDir ?? null,
    head: checkout?.head ?? null,
    files,
    lastChangeMs,
    images,
    unlisted: opened.unlisted && images.length === 0,
    imagesFresh,
    findings: countFindings(input.words),
    words: input.words,
    transcript: input.transcript,
    message: input.message
  };
  appendRow(reviewsFile(home), review);
  try {
    for (const image of images) {
      if (!image.copy)
        continue;
      const copy = join4(home, image.copy);
      mkdirSync2(dirname2(copy), { recursive: true });
      copyFileSync(image.path, copy);
    }
    if (existsSync3(join4(home, "reviews")))
      prune(home, input.at);
  } catch {}
  return review;
}

// src/hold/state.ts
import { isAbsolute as isAbsolute3, join as join5, relative } from "node:path";
var inside = (path, folder) => {
  const from = relative(folder, path);
  return from === "" || !from.startsWith("..") && !isAbsolute3(from);
};
function reviewsOf(home, root) {
  const saved = new Set;
  const reviews = [];
  const markers = [];
  for (const row of readReviews(home)) {
    if (row.kind === "review") {
      if (row.root !== null || row.images.length === 0 && !row.unlisted)
        saved.add(row.id);
      if (row.root === root)
        reviews.push(row);
    } else if (row.kind === "finished")
      markers.push(row);
  }
  const unsaved = markers.filter((marker) => !saved.has(marker.id) && (marker.root === root || marker.root === null && inside(marker.cwd, root)));
  return { reviews, unsaved };
}
function differing(review, files, root) {
  const finished = Date.parse(review.at);
  const made = review.images.map((image) => image.mtimeMs).filter((time) => typeof time === "number");
  const shown = made.length > 0 ? Math.min(finished, Math.max(...made)) : finished;
  return Object.keys(files).filter((path) => {
    const seen = review.files[path];
    if (seen !== undefined)
      return seen !== files[path];
    const written = entryAt(join5(root, path))?.mtimeMs;
    return written === undefined || written >= shown;
  }).sort();
}
var sawNothingNew = (review) => review.images.length === 0 && !review.unlisted || review.imagesFresh === false;
var covers = (review, files, root) => !sawNothingNew(review) && differing(review, files, root).length === 0;
function assess(found, changed, root, baselineAt, session) {
  const since = found.reviews.filter((review) => review.at >= baselineAt);
  const newest = since.at(-1);
  const stale = newest && sawNothingNew(newest) ? newest : null;
  for (let index = found.reviews.length - 1;index >= 0; index -= 1) {
    const review = found.reviews[index];
    if (covers(review, changed.files, root))
      return { state: "reviewed", review: review.id, changedSince: [], stale: null };
  }
  const unsaved = found.unsaved.findLast((marker) => marker.at >= baselineAt && (changed.lastChangeMs === null || Date.parse(marker.at) > changed.lastChangeMs));
  if (unsaved)
    return { state: "reviewed-unsaved", review: unsaved.id, changedSince: [], stale: null };
  const paths = Object.keys(changed.files);
  const sawSome = (review) => review.session === session || paths.some((path) => path in review.files) || differing(review, changed.files, root).length < paths.length;
  const outgrown = since.findLast((review) => !sawNothingNew(review) && sawSome(review));
  if (outgrown)
    return {
      state: "changed-after-review",
      review: outgrown.id,
      changedSince: differing(outgrown, changed.files, root),
      stale
    };
  return { state: "never-reviewed", review: null, changedSince: [], stale };
}

// src/hold/hold.ts
var text = (value) => typeof value === "string" && value !== "" ? value : null;
var sixHours = 6 * 60 * 60 * 1000;
var named2 = (files, limit) => files.length > limit ? `${files.slice(0, limit).join(", ")} and ${files.length - limit} more` : files.join(", ");
var quoted = (word) => `'${word.replaceAll("'", `'\\''`)}'`;
function reportLineStep(context, session) {
  const named = /^[\w.:-]+$/.test(session) ? ` --session ${session}` : "";
  const script = context.scriptFolder ? join6(context.scriptFolder, "ui-verify.mjs") : null;
  if (script && existsSync4(script))
    return `Then end your message with the line this prints: ${quoted(process.execPath)} ${quoted(script)} handoff${named}.`;
  return `Then end your message with Loupe's report line: run the hand-off command the ui-verify skill gives${named ? `, with${named} added` : ""}.`;
}
var hostNote = (host) => host === "claude" ? " (the loupe:first-look agent)" : " (a fresh read-only subagent named loupe_first_look, whose message starts with the full path of Loupe's agents/first-look.md)";
var cannotReview = `If a review can't run, end with "Not reviewed by Loupe:" and the reason.`;
function firstMessage(context, session, files) {
  return `Loupe has not reviewed the interface files you changed: ${named2(files, 8)}. Before you hand this over, capture only the pages you changed, at one phone width and one desktop width, and have Loupe's first look review them${hostNote(context.host)}. Fix findings in what you changed and list the rest for the owner. ${reportLineStep(context, session)} ${cannotReview}`;
}
function lastMessage(context, session, files) {
  return `You changed interface files after Loupe's last review: ${named2(files, 8)}. Capture the pages they render once more, at one phone width and one desktop width, and have Loupe's first look review the new captures once${hostNote(context.host)}. Fix findings in what you changed and list the rest for the owner. ${reportLineStep(context, session)} This is the last time Loupe holds this hand-off: if you change files again after that review, say which and stop. ${cannotReview}`;
}
var staleNote = (review) => review.images.length === 0 ? "Loupe's last reviewer opened no image, so its review does not count. " : "Loupe's last review looked at images made before your last change, so it does not count. ";
var retryNote = `If a review can't run, publish again and end your message with "Not reviewed by Loupe:" and the reason. A second attempt with the same files goes through.`;
var refusalMessage = (files) => `Loupe has not reviewed these pages since they last changed: ${named2(files, 8)}. Before you publish, capture each one (a canvas board at its own width, any other page at one phone width and one desktop width) and have Loupe's first look review the captures (the loupe:first-look agent). Fix what it finds in these pages, then publish again. ${retryNote}`;
var lastRefusalMessage = (files) => `Loupe has still not reviewed these pages as they are now: ${named2(files, 8)}. Capture each one as it is now and have Loupe's first look review those captures (the loupe:first-look agent), then publish again. This is the last time Loupe refuses this publish: if you change the pages again after that review, say which and publish. ${retryNote}`;
function projectOf(context, checkout) {
  if (!checkout)
    return { project: null, live: false };
  return {
    project: basename2(projectFolder(checkout)) || basename2(checkout.root),
    live: context.settings.live.some((project) => inProject(checkout, project))
  };
}
function log(context, session, row) {
  const full = {
    at: context.now.toISOString(),
    host: context.host,
    session,
    root: null,
    project: null,
    live: false,
    stateKey: null,
    would: null,
    reason: null,
    files: [],
    fileCount: 0,
    review: null,
    shared: false,
    reportLine: false,
    message: null,
    ...row,
    ms: Math.round(context.elapsed()),
    version: context.version
  };
  appendRow(holdsFile(context.home), full);
}
function sharedCheckout(context, session, root) {
  const since = context.now.getTime() - sixHours;
  return readRows(holdsFile(context.home), 256 * 1024).some((row) => row.root === root && row.session !== null && row.session !== session && Date.parse(row.at) >= since);
}
function sessionStart(context, session, input) {
  const checkout = checkoutAt(text(input.cwd) ?? "");
  if (!checkout || baselineFor(context.home, session, checkout.root, context.host))
    return {};
  const matches = interfaceMatcher(context.settings.interfaceFiles);
  writeBaseline(context.home, context.host, session, checkout, text(input.source) ?? "startup", matches, context.now);
  return {};
}
function subagentStop(context, session, input) {
  const transcript = text(input.agent_transcript_path);
  let seen = null;
  const opened = () => seen ??= transcript ? readTranscript(transcript, context.host) : nothingOpened;
  let reviewer = context.host === "claude" ? reviewerFromAgentType(input.agent_type) : null;
  if (context.host === "codex") {
    const found = transcript ? rolloutReviewer(transcript) : null;
    if (!found)
      return {};
    if (!found.sure && opened().images.length === 0 && !opened().unlisted)
      return {};
    reviewer = found.reviewer;
  }
  if (!reviewer)
    return {};
  saveReview({
    home: context.home,
    at: context.now,
    host: context.host,
    session,
    agent: text(input.agent_id),
    reviewer,
    relayed: false,
    cwd: text(input.cwd) ?? process.cwd(),
    words: text(input.last_assistant_message) ?? "",
    transcript,
    message: text(input.prompt_id) ?? text(input.turn_id),
    opened,
    matches: interfaceMatcher(context.settings.interfaceFiles)
  });
  return {};
}
function stop(context, session, input) {
  if (input.agent_id)
    return {};
  const checkout = checkoutAt(text(input.cwd) ?? "");
  if (!checkout)
    return {};
  const { home, host } = context;
  const { root } = checkout;
  const matches = interfaceMatcher(context.settings.interfaceFiles);
  const { project, live } = projectOf(context, checkout);
  const lastWords = text(input.last_assistant_message) ?? "";
  const decisions = readSession(home, host, session).filter((row) => row.kind === "decision" && row.root === root);
  const stops = decisions.filter((row) => row.event === "stop");
  const round = stops.slice(stops.findLastIndex((row) => row.roundEnd) + 1);
  const decide = (decision, more = {}, answer = {}) => {
    appendSession(home, { kind: "decision", at: context.now.toISOString(), host, session, event: "stop", root, ...decision });
    try {
      log(context, session, {
        event: "stop",
        root,
        project,
        live,
        state: decision.state,
        stateKey: decision.stateKey,
        outcome: decision.outcome,
        reason: decision.reason,
        shared: sharedCheckout(context, session, root),
        reportLine: /^\s*(?:Loupe r-|Not reviewed by Loupe:)/m.test(lastWords),
        message: text(input.prompt_id) ?? text(input.turn_id),
        ...more
      });
    } catch {}
    return answer;
  };
  const baseline = baselineFor(home, session, root, host);
  let changed = null;
  if (baseline) {
    try {
      changed = changedSince(checkout, baseline, matches);
    } catch (error) {
      if (baseline.head === null || commitExists(root, baseline.head))
        throw error;
    }
  }
  if (!baseline || !changed) {
    writeBaseline(home, host, session, checkout, "stop", matches, context.now);
    return decide({ state: "no-baseline", stateKey: null, outcome: "allow", reason: null, roundEnd: true });
  }
  try {
    const left = leftElsewhere(checkout, changed.made, matches);
    const leftKey = left ? stateKey(Object.fromEntries(left.commits.map((commit) => [commit, "left"]))) : null;
    if (left && leftKey !== decisions.findLast((row) => row.event === "elsewhere")?.stateKey) {
      const found = { state: "committed-elsewhere", stateKey: leftKey, outcome: "allow" };
      appendSession(home, {
        kind: "decision",
        at: context.now.toISOString(),
        host,
        session,
        event: "elsewhere",
        root,
        ...found,
        reason: null,
        roundEnd: false
      });
      log(context, session, {
        event: "elsewhere",
        root,
        project,
        live,
        ...found,
        files: left.files.slice(0, 20),
        fileCount: left.files.length,
        message: text(input.prompt_id) ?? text(input.turn_id)
      });
    }
  } catch {}
  const files = Object.keys(changed.files).sort();
  const key = stateKey(changed.files);
  if (files.length === 0) {
    if (round.length > 0)
      appendSession(home, {
        kind: "decision",
        at: context.now.toISOString(),
        host,
        session,
        event: "stop",
        root,
        state: "unchanged",
        stateKey: key,
        outcome: "allow",
        reason: null,
        roundEnd: true
      });
    return {};
  }
  const assessment = assess(reviewsOf(home, root), changed, root, baseline.at, session);
  const { state } = assessment;
  const more = { files: files.slice(0, 20), fileCount: files.length, review: assessment.review };
  if (state === "reviewed" || state === "reviewed-unsaved")
    return decide({ state, stateKey: key, outcome: "allow", reason: null, roundEnd: true }, more);
  const wanted = state === "never-reviewed" ? "hold-first" : "hold-last";
  const tasks = Array.isArray(input.background_tasks) ? input.background_tasks : [];
  const reviewing = tasks.some((task) => task?.type === "subagent" && task.status === "running" && reviewerFromAgentType(task.agent_type) !== null);
  if (reviewing)
    return decide({ state, stateKey: key, outcome: "allow", reason: "review-running", roundEnd: false }, more);
  if (stops.findLast((row) => row.reason !== "review-running")?.stateKey === key)
    return decide({ state, stateKey: key, outcome: "allow", reason: "same-state", roundEnd: true }, more);
  if (!live)
    return decide({ state, stateKey: key, outcome: "allow", reason: "not-live", roundEnd: true }, { ...more, would: wanted });
  const held = round.filter((row) => row.outcome === "hold-first" || row.outcome === "hold-last");
  if (held.length >= 2 || held.some((row) => row.outcome === wanted))
    return decide({ state, stateKey: key, outcome: "allow", reason: "holds-used", roundEnd: true }, more);
  const message = (assessment.stale ? staleNote(assessment.stale) : "") + (wanted === "hold-first" ? firstMessage(context, session, files) : lastMessage(context, session, assessment.changedSince));
  return decide({ state, stateKey: key, outcome: wanted, reason: null, roundEnd: false }, more, {
    decision: "block",
    reason: message
  });
}
var sha256 = (path) => createHash2("sha256").update(readFileSync3(path)).digest("hex");
function publish(context, session, input) {
  const tool = text(input.tool_name) ?? "";
  const kind = tool.match(/__(publish_files|publish_version|edit_version)$/)?.[1];
  if (!kind)
    return {};
  const { home, host } = context;
  const cwd = text(input.cwd) ?? "";
  const checkout = checkoutAt(cwd);
  const root = checkout?.root ?? null;
  const { project, live } = projectOf(context, checkout);
  const shared = { event: "publish", root, project, live, tool, message: text(input.prompt_id) };
  if (kind !== "publish_files") {
    log(context, session, { ...shared, state: "inline", outcome: "allow" });
    return {};
  }
  const entries = Array.isArray(input.tool_input?.files) ? input.tool_input.files : [];
  const pages = [
    ...new Set(entries.map((entry) => text(entry?.path)).filter((path) => path !== null && /\.html?$/i.test(path)).map((path) => resolve3(cwd || "/", path)))
  ].filter((path) => statSync3(path, { throwIfNoEntry: false })?.isFile());
  if (pages.length === 0) {
    log(context, session, { ...shared, state: "no-pages", outcome: "allow" });
    return {};
  }
  const rows = readReviews(home);
  const saved = new Set(rows.filter((row) => row.kind === "review").map((row) => row.id));
  const ours = rows.filter((row) => row.session === session || root !== null && row.root === root);
  const reviewOf = (page) => {
    const written = statSync3(page).mtimeMs;
    return ours.findLast((row) => {
      if (Date.parse(row.at) <= written)
        return false;
      if (row.kind === "finished")
        return !saved.has(row.id);
      return row.images.some((image) => image.mtimeMs !== null && image.mtimeMs > written);
    });
  };
  const reviews = pages.map(reviewOf);
  const unreviewed = pages.filter((_, index) => !reviews[index]);
  const more = { files: (unreviewed.length ? unreviewed : pages).slice(0, 20), fileCount: unreviewed.length || pages.length };
  const publishes = readSession(home, host, session).filter((row) => row.kind === "decision" && row.event === "publish");
  const decide = (decision, extra = {}, answer = {}) => {
    appendSession(home, { kind: "decision", at: context.now.toISOString(), host, session, event: "publish", root, ...decision });
    const { roundEnd: _, ...logged } = decision;
    try {
      log(context, session, { ...shared, ...more, ...extra, ...logged });
    } catch {}
    return answer;
  };
  if (unreviewed.length === 0)
    return decide({ state: "reviewed", stateKey: null, outcome: "allow", reason: null, roundEnd: true }, { review: reviews.at(-1)?.id ?? null });
  const key = stateKey(Object.fromEntries(unreviewed.map((page) => [page, sha256(page)])));
  const state = "unreviewed";
  if (publishes.at(-1)?.stateKey === key)
    return decide({ state, stateKey: key, outcome: "allow", reason: "same-state", roundEnd: true });
  if (!live)
    return decide({ state, stateKey: key, outcome: "allow", reason: "not-live", roundEnd: true }, { would: "refuse" });
  const refused = publishes.slice(publishes.findLastIndex((row) => row.roundEnd) + 1).filter((row) => row.outcome === "refuse").length;
  if (refused >= 2)
    return decide({ state, stateKey: key, outcome: "allow", reason: "holds-used", roundEnd: true });
  return decide({ state, stateKey: key, outcome: "refuse", reason: null, roundEnd: false }, {}, {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: (refused === 0 ? refusalMessage : lastRefusalMessage)(unreviewed)
    }
  });
}
function answer(context, input) {
  const event = text(input.hook_event_name);
  const handlers = new Map([
    ["SessionStart", sessionStart],
    ["SubagentStop", subagentStop],
    ["Stop", stop],
    ["PreToolUse", publish]
  ]);
  const handler = handlers.get(event ?? "");
  if (!handler)
    return {};
  const session = text(input.session_id);
  if (!session)
    throw new Error(`The ${event} input names no session.`);
  return handler(context, session, input);
}

// src/hold/io.ts
import { readSync as readSync3, writeSync } from "node:fs";
import { isatty } from "node:tty";
var inputLimit = 64 * 1024 * 1024;
var inputWaitMs = 8000;
function readStandardInput() {
  if (isatty(0))
    return "";
  const pieces = [];
  const piece = Buffer.alloc(64 * 1024);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const giveUp = Date.now() + inputWaitMs;
  let size = 0;
  for (;; ) {
    let count;
    try {
      count = readSync3(0, piece, 0, piece.length, null);
    } catch (error) {
      const code = error.code;
      if (code === "EOF")
        break;
      if (code !== "EAGAIN" || Date.now() > giveUp)
        throw error;
      Atomics.wait(pause, 0, 0, 5);
      continue;
    }
    if (count === 0)
      break;
    size += count;
    if (size > inputLimit)
      throw new Error("Standard input is too large to read.");
    pieces.push(Buffer.from(piece.subarray(0, count)));
  }
  return Buffer.concat(pieces).toString("utf8");
}
var processIo = () => ({
  cwd: process.cwd(),
  env: process.env,
  out: (text) => {
    try {
      writeSync(1, `${text}
`);
    } catch {
      process.stdout.write(`${text}
`);
    }
  },
  err: (text) => console.error(text),
  input: readStandardInput
});

// src/hold/settings.ts
import { join as join7 } from "node:path";
function checkSettings(home) {
  const path = join7(home, "config.json");
  const { settings, problems, exists } = readSettings(home);
  const lines = [exists ? `settings: ${path}` : `settings: ${path} does not exist, so the defaults apply and no project is live`];
  let valid = problems.length === 0;
  for (const problem of problems)
    lines.push(`problem: ${problem}`);
  for (const pattern of settings.interfaceFiles.include)
    lines.push(`include: ${pattern}`);
  for (const pattern of settings.interfaceFiles.exclude)
    lines.push(`exclude: ${pattern}`);
  if (settings.live.length === 0)
    lines.push("live: no project, so the hold only logs");
  for (const project of settings.live) {
    let checkout = null;
    try {
      checkout = checkoutAt(project);
    } catch {
      checkout = null;
    }
    if (!checkout)
      valid = false;
    lines.push(`live: ${project} (${checkout ? "a git checkout" : "not a git checkout"})`);
  }
  return { lines, valid };
}

// src/hold/summary.ts
var tally = (rows, key) => {
  const counts = new Map;
  for (const row of rows) {
    const name = key(row);
    if (name !== null)
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
var section = (title, counts) => counts.length ? [title, ...counts.map(([name, count]) => `  ${name} ${count}`)] : [];
var percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * share) - 1))] ?? 0;
var spread = (values, share, name) => {
  const sorted = [...values].sort((a, b) => a - b);
  return `median ${Math.round(percentile(sorted, 0.5))}, ${name} ${Math.round(percentile(sorted, share))}`;
};
var unreviewed = new Set(["never-reviewed", "changed-after-review"]);
var isHold = (row) => row.outcome === "hold-first" || row.outcome === "hold-last";
function summary(home) {
  const rows = readRows(holdsFile(home)).filter((row) => row && typeof row.event === "string");
  if (rows.length === 0)
    return ["Nothing is logged yet."];
  const stops = rows.filter((row) => row.event === "stop");
  const publishes = rows.filter((row) => row.event === "publish");
  const errors = rows.filter((row) => row.event === "error");
  const lines = [
    `Loupe hold log: ${rows.length} rows, ${rows[0].at.slice(0, 10)} to ${rows.at(-1).at.slice(0, 10)}`,
    ...section("By event", tally(rows, (row) => row.event)),
    ...section("Stops by state", tally(stops, (row) => row.state)),
    ...section("Stops by host", tally(stops, (row) => row.host)),
    ...section("Stops by project", tally(stops, (row) => row.project ?? "(no project)")),
    ...section("Publishes by state", tally(publishes, (row) => row.state))
  ];
  const held = stops.filter(isHold);
  const wouldHold = stops.filter((row) => row.would === "hold-first" || row.would === "hold-last");
  lines.push(`Stops held: ${held.length} (first ${held.filter((row) => row.outcome === "hold-first").length}, last ${held.filter((row) => row.outcome === "hold-last").length})`, `Stops that would have been held outside a live project: ${wouldHold.length} (first ${wouldHold.filter((row) => row.would === "hold-first").length}, last ${wouldHold.filter((row) => row.would === "hold-last").length})`, `Publishes refused: ${publishes.filter((row) => row.outcome === "refuse").length}; would have been refused outside a live project: ${publishes.filter((row) => row.would === "refuse").length}`, `Stops that left committed interface work on another branch: ${rows.filter((row) => row.event === "elsewhere").length}`);
  const open = stops.filter((row) => unreviewed.has(row.state));
  const carried = open.filter((row) => row.reportLine).length;
  lines.push(open.length ? `Report line on stops with unreviewed changes: ${carried} of ${open.length} (${Math.round(carried / open.length * 100)}%)` : "Report line on stops with unreviewed changes: no such stop yet");
  const gaps = [];
  for (const [index, row] of stops.entries()) {
    if (!isHold(row))
      continue;
    const next = stops.slice(index + 1).find((later) => later.session === row.session && later.host === row.host);
    if (next)
      gaps.push((Date.parse(next.at) - Date.parse(row.at)) / 1000);
  }
  lines.push(gaps.length ? `Seconds from a hold to the next stop: ${spread(gaps, 0.9, "90th percentile")} (${gaps.length} measured)` : "Seconds from a hold to the next stop: none measured");
  const times = rows.filter((row) => row.event !== "elsewhere").map((row) => row.ms).filter((ms) => typeof ms === "number");
  if (times.length)
    lines.push(`Milliseconds per run: ${spread(times, 0.95, "95th percentile")}`);
  lines.push(`Errors: ${errors.length}`);
  for (const [message, count] of tally(errors, (row) => row.error ?? "unknown").slice(0, 5))
    lines.push(`  ${count} × ${message}`);
  return lines;
}

// src/hold/cli.ts
var holdUsage = `ui-hold: Loupe's hold, run by a host's hooks.

  ui-hold --host claude|codex   reads one hook input as JSON on standard input, prints one JSON object, exits 0
  ui-hold --summary             prints what the log holds: stops, holds, how long they cost, errors
  ui-hold --check-settings      prints each entry of the settings file; exits 1 when one is unusable
  ui-hold --help                prints this

It answers four events: SessionStart, SubagentStop, Stop and PreToolUse (for the artifact publishing tools). It
prints {} unless it holds a stop or refuses a publish, and it does that only in a project listed under "live" in
the settings file. State lives in the folder LOUPE_HOME names, ~/.loupe by default.`;
var limit = 8000;
function answerHook(host, raw, env = process.env, started = performance.now()) {
  let result = {};
  let session = null;
  const context = () => {
    const home = loupeHome(env);
    return {
      home,
      host,
      settings: readSettings(home).settings,
      now: now(env),
      elapsed: () => performance.now() - started,
      scriptFolder: dirname3(fileURLToPath(import.meta.url)),
      version: plugin_default.version
    };
  };
  try {
    setDeadline(Date.now() + limit);
    const input = JSON.parse(raw);
    if (input === null || typeof input !== "object" || Array.isArray(input))
      throw new Error("The hook input is not an object.");
    const fields = input;
    session = typeof fields.session_id === "string" ? fields.session_id : null;
    result = answer(context(), fields);
  } catch (error) {
    result = {};
    try {
      log(context(), session, {
        event: "error",
        state: "error",
        outcome: "allow",
        error: String(error?.message ?? error).slice(0, 500)
      });
    } catch {}
  } finally {
    setDeadline(Number.POSITIVE_INFINITY);
  }
  try {
    return JSON.stringify(result);
  } catch {
    return "{}";
  }
}
function holdMain(args, io = processIo(), started = performance.now()) {
  const at = args.indexOf("--host");
  if (at !== -1) {
    let raw = "";
    try {
      raw = io.input();
    } catch {
      raw = "";
    }
    io.out(answerHook(args[at + 1] === "codex" ? "codex" : "claude", raw, io.env, started));
    return 0;
  }
  if (args.includes("--help") || args.includes("-h")) {
    io.out(holdUsage);
    return 0;
  }
  if (args.includes("--summary")) {
    io.out(summary(loupeHome(io.env)).join(`
`));
    return 0;
  }
  if (args.includes("--check-settings")) {
    const { lines, valid } = checkSettings(loupeHome(io.env));
    io.out(lines.join(`
`));
    return valid ? 0 : 1;
  }
  io.err(holdUsage);
  return 2;
}

// src/cli/ui-hold.ts
var started = performance.now();
var args = process.argv.slice(2);
try {
  process.exitCode = holdMain(args, undefined, started);
} catch (error) {
  if (args.includes("--host"))
    console.log("{}");
  else
    console.error(error.message);
  process.exitCode = args.includes("--host") ? 0 : 2;
}
