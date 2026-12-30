import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { saveReview } from "../review/record";
import { redoesMerges, setDeadline } from "./git";
import {
  type Host,
  type Repository,
  type Scratch,
  claudeReviewerTranscript,
  codexReviewerRollout,
  configure,
  gitKeepsReferenceTables,
  publish,
  rows,
  runHold,
  sessionStart,
  spawnHold,
  stop,
  subagentStop,
  tinyPng,
  useScratch,
} from "./test-support";

const hosts: Host[] = ["claude", "codex"];
const session = "session-a";
const page = "src/routes/patch/+page.svelte";
const stylesheet = "src/app.css";

/** A moment on the one timeline every file time and every run of the hold is placed on. */
const at = (minute: number) => new Date(Date.UTC(2026, 2, 2, 10, minute));

const scratch = useScratch();

const withScratch = (body: (s: Scratch) => void) => () => {
  const s = scratch();
  try {
    body(s);
  } finally {
    s.cleanup();
  }
};

/** Runs the hold at a minute and checks what holds for every successful run: exit 0, silence, one JSON object. */
const run = (s: Scratch, host: Host, input: unknown, minute: number): Record<string, unknown> => {
  const result = runHold(s.home, host, input, { LOUPE_NOW: at(minute).toISOString() });
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(result.output).toBeObject();
  expect(Array.isArray(result.output)).toBe(false);
  return result.output as Record<string, unknown>;
};

const holdRows = (s: Scratch) => rows(s.home, "holds.jsonl");
const reviewRows = (s: Scratch) => rows(s.home, "reviews.jsonl").filter((row) => row.kind === "review");
const sessionRows = (s: Scratch, host: Host, id = session) => rows(s.home, `sessions/${host}-${id}.jsonl`);

const lastHold = (s: Scratch) => {
  const row = holdRows(s).at(-1);
  if (!row) throw new Error("holds.jsonl has no row");
  return row;
};

const changedFiles = (s: Scratch) => [...(lastHold(s).files as string[])].sort();

/** The message of a refused stop. */
const blocked = (output: Record<string, unknown>) => {
  expect(output.decision).toBe("block");
  return String(output.reason);
};

const start = (s: Scratch, host: Host, repository: Repository, minute = 0, id = session) =>
  run(s, host, sessionStart(id, repository.root), minute);

const finish = (s: Scratch, host: Host, repository: Repository, minute: number, id = session) =>
  run(s, host, stop(host, id, repository.root), minute);

let images = 0;

/**
 * Has a Loupe reviewer of session `id` finish at `minute`, having opened one image made at `imageMinute`, or one
 * for each minute of a list. A minute of null is an image that is gone by the time the review is saved.
 */
const review = (
  s: Scratch,
  host: Host,
  repository: Repository,
  times: { imageMinute: number | (number | null)[]; minute: number; id?: string },
) => {
  const opened = [times.imageMinute].flat().map((minute) => {
    const image = join(s.folder, `capture-${++images}.png`);
    if (minute === null) return image;
    writeFileSync(image, tinyPng);
    utimesSync(image, at(minute), at(minute));
    return image;
  });
  const words = "The Patch editor looks right.\n\nFindings: 0";
  const transcript =
    host === "claude"
      ? claudeReviewerTranscript(s.folder, opened, words)
      : codexReviewerRollout(s.folder, { role: "first-look", images: opened, report: words });
  const before = reviewRows(s).length;
  run(s, host, subagentStop(host, times.id ?? session, repository.root, { transcript, words }), times.minute);
  expect(reviewRows(s)).toHaveLength(before + 1);
};

const liveRepository = (s: Scratch) => {
  const repository = s.repository("demo-app");
  configure(s.home, [repository.root]);
  return repository;
};

describe.each(hosts)("the changed set on %s", (host) => {
  test(
    "an interface file edited by a shell-style write, with no commit, is in the changed set at the next stop",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      repository.write(stylesheet, "body { margin: 0; }\n", at(-10));
      repository.commit("Add styles");
      start(s, host, repository);
      const shell = spawnSync(
        "sh",
        [
          "-c",
          `printf 'main { padding: 1rem; }\\n' >> ${stylesheet} && mkdir -p src/routes/patch && printf '<h1>Patch editor</h1>\\n' > '${page}'`,
        ],
        { cwd: repository.root, encoding: "utf8" },
      );
      expect(shell.status).toBe(0);
      repository.touch(stylesheet, at(1));
      repository.touch(page, at(1));
      finish(s, host, repository, 2);
      expect(lastHold(s)).toMatchObject({ event: "stop", host, state: "never-reviewed", fileCount: 2 });
      expect(changedFiles(s)).toEqual([stylesheet, page]);
    }),
  );

  test(
    "a story file and a test file are ignored",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write("src/lib/patch-editor.stories.svelte", "<p>story</p>\n", at(1));
      repository.write("src/lib/patch-editor.test.tsx", "export const value = 1;\n", at(1));
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);

      repository.write(page, "<h1>Patch editor</h1>\n", at(3));
      blocked(finish(s, host, repository, 4));
      expect(changedFiles(s)).toEqual([page]);
      expect(lastHold(s).fileCount).toBe(1);
    }),
  );
});

describe.each(hosts)("reviews on %s", (host) => {
  test(
    "a review that covers the changed set lets the stop through as reviewed",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      review(s, host, repository, { imageMinute: 2, minute: 3 });
      expect(finish(s, host, repository, 4)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", outcome: "allow" });
    }),
  );

  test(
    "a review followed by an edit is changed-after-review",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      review(s, host, repository, { imageMinute: 2, minute: 3 });
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(4));
      finish(s, host, repository, 5);
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", would: "hold-last" });
    }),
  );

  test(
    "a review whose images are older than the last change does not count",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      review(s, host, repository, { imageMinute: 1, minute: 3 });
      expect(reviewRows(s).at(-1)?.imagesFresh).toBe(false);
      const message = blocked(finish(s, host, repository, 4));
      expect(message).toContain("images made before your last change, so it does not count");
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  test(
    "a review whose newest image is of the very moment of the last change does not count either",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      review(s, host, repository, { imageMinute: 2, minute: 3 });
      expect(reviewRows(s).at(-1)?.imagesFresh).toBe(false);
    }),
  );

  test(
    "an image dated after its reviewer finished shows no more than the reviewer saw",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      // A capture written again after the review carries a later time than the review itself.
      review(s, host, repository, { imageMinute: 9, minute: 3 });
      repository.write(stylesheet, "body { margin: 0; }\n", at(5));
      const message = blocked(finish(s, host, repository, 6));
      expect(message).toStartWith(`You changed interface files after Loupe's last review: ${stylesheet}.`);
    }),
  );

  // A review by another session of the same checkout lists none of this session's files, so each of them counts
  // as seen or not by its time alone.
  const reviewedByAnother = (
    s: Scratch,
    written: number,
    times: { imageMinute: number | (number | null)[]; minute: number },
  ) => {
    const repository = liveRepository(s);
    start(s, host, repository);
    repository.write(page, "<h1>Patch editor</h1>\n", at(written));
    repository.commit("Add the patch editor");
    start(s, host, repository, written + 1, "session-b");
    review(s, host, repository, { ...times, id: "session-b" });
    expect(reviewRows(s).at(-1)).toMatchObject({ session: "session-b", files: {}, imagesFresh: null });
    return repository;
  };

  test(
    "with no image whose time is known, a review stands for the moment its reviewer finished",
    withScratch((s) => {
      const repository = reviewedByAnother(s, 2, { imageMinute: [null], minute: 5 });
      expect(reviewRows(s).at(-1)?.images).toMatchObject([{ mtimeMs: null }]);
      expect(finish(s, host, repository, 6)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", outcome: "allow" });
    }),
  );

  test(
    "a review goes by the newest image its reviewer opened, not the oldest",
    withScratch((s) => {
      const repository = reviewedByAnother(s, 3, { imageMinute: [1, 5], minute: 6 });
      expect(finish(s, host, repository, 7)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", outcome: "allow" });
    }),
  );

  test(
    "a file written at the very moment of the newest image is not known to be in it",
    withScratch((s) => {
      const repository = reviewedByAnother(s, 3, { imageMinute: 3, minute: 5 });
      blocked(finish(s, host, repository, 6));
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  test(
    "a file written a moment before the newest image counts as seen",
    withScratch((s) => {
      const repository = reviewedByAnother(s, 3, { imageMinute: 4, minute: 5 });
      expect(finish(s, host, repository, 6)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", outcome: "allow" });
    }),
  );

  test(
    "another session's review that lists one of two changed files is a review the work has outgrown",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      start(s, host, repository, 0, "session-b");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      review(s, host, repository, { imageMinute: 2, minute: 3, id: "session-b" });
      expect(Object.keys(reviewRows(s).at(-1)?.files as object)).toEqual([page]);
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(4));
      repository.write(stylesheet, "body { margin: 0; }\n", at(4));
      expect(blocked(finish(s, host, repository, 5))).toStartWith("You changed interface files after Loupe's last review");
      expect(lastHold(s)).toMatchObject({
        state: "changed-after-review",
        outcome: "hold-last",
        review: reviewRows(s).at(-1)?.id,
      });
    }),
  );

  test(
    "of two reviews the work has outgrown, the newer is the one it is measured from",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      review(s, host, repository, { imageMinute: 2, minute: 3 });
      repository.write(stylesheet, "body { margin: 0; }\n", at(4));
      review(s, host, repository, { imageMinute: 5, minute: 6 });
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(7));
      const message = blocked(finish(s, host, repository, 8));
      // The stylesheet was new to the first review, and the second one saw it.
      expect(message).toStartWith(`You changed interface files after Loupe's last review: ${page}.`);
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", review: reviewRows(s).at(-1)?.id });
    }),
  );

  test(
    "a reviewer's stop that was logged but not saved lets the stop through as reviewed-unsaved",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const marker = {
        kind: "finished",
        id: "r-0a1b",
        at: at(2).toISOString(),
        host,
        session,
        agent: "agent-1",
        reviewer: "first-look",
        cwd: repository.root,
        root: repository.root,
      };
      mkdirSync(s.home, { recursive: true });
      appendFileSync(join(s.home, "reviews.jsonl"), `${JSON.stringify(marker)}\n`);
      expect(finish(s, host, repository, 3)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed-unsaved", outcome: "allow" });
    }),
  );
});

describe.each(hosts)("baselines on %s", (host) => {
  test(
    "files dirty when the session started are not in the changed set until they change again",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      repository.write(stylesheet, "body { margin: 0; }\n", at(-10));
      repository.commit("Add styles");
      repository.write(stylesheet, "body { margin: 1px; }\n", at(-5));
      start(s, host, repository);
      expect(finish(s, host, repository, 1)).toEqual({});
      expect(holdRows(s)).toEqual([]);

      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      finish(s, host, repository, 3);
      expect(changedFiles(s)).toEqual([page]);

      repository.write(stylesheet, "body { margin: 2rem; }\n", at(4));
      finish(s, host, repository, 5);
      expect(changedFiles(s)).toEqual([stylesheet, page]);
    }),
  );

  test(
    "a session with no starting record is not held, gets its baseline at that stop, and is held at a later stop",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n", at(0));
      expect(finish(s, host, repository, 1)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "no-baseline", outcome: "allow" });
      expect(sessionRows(s, host).filter((row) => row.kind === "baseline")).toMatchObject([
        { source: "stop", root: repository.root },
      ]);

      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(2));
      blocked(finish(s, host, repository, 3));
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  test(
    "a session start after compaction does not reset the baseline",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      expect(run(s, host, sessionStart(session, repository.root, "compact"), 2)).toEqual({});
      expect(sessionRows(s, host).filter((row) => row.kind === "baseline")).toMatchObject([
        { source: "startup" },
      ]);
      blocked(finish(s, host, repository, 3));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "another session's edits in a shared checkout are marked shared",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      start(s, host, repository, 0, "session-a");
      start(s, host, repository, 0, "session-b");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      finish(s, host, repository, 2, "session-a");
      expect(lastHold(s)).toMatchObject({ session: "session-a", shared: false });
      finish(s, host, repository, 3, "session-b");
      expect(lastHold(s)).toMatchObject({ session: "session-b", shared: true });
    }),
  );

  test(
    "a committed edit counts, and a file that arrived by merging the upstream default branch does not",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      const arrived = "src/routes/library/+page.svelte";
      upstream.write(arrived, "<h1>Library</h1>\n");
      const upstreamCommit = upstream.commit("Add the library page");
      repository.git("update-ref", "refs/remotes/origin/main", upstreamCommit);

      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.git("merge", "-q", "--no-ff", "--no-edit", upstreamCommit);
      expect(existsSync(join(repository.root, arrived))).toBe(true);
      expect(repository.git("status", "--porcelain")).toBe("");

      finish(s, host, repository, 2);
      expect(lastHold(s).state).toBe("never-reviewed");
      expect(changedFiles(s)).toEqual([page]);
    }),
  );
});

describe.each(hosts)("holding on %s", (host) => {
  const hostNote = host === "claude" ? "the loupe:first-look agent" : "agents/first-look.md";

  test(
    "a stop that carries agent_id is ignored",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      expect(run(s, host, stop(host, session, repository.root, { agentId: "agent-7" }), 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      expect(sessionRows(s, host).filter((row) => row.kind === "decision")).toEqual([]);
      blocked(finish(s, host, repository, 3));
    }),
  );

  test(
    "a live project is held once as hold-first, then let through at the same file state as same-state",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const message = blocked(finish(s, host, repository, 2));
      expect(message).toContain("Loupe has not reviewed the interface files you changed");
      expect(message).toContain(page);
      expect(message).toContain(hostNote);
      expect(message).toContain("Loupe's report line");
      expect(lastHold(s)).toMatchObject({ outcome: "hold-first", live: true });
      expect(sessionRows(s, host).at(-1)).toMatchObject({ kind: "decision", roundEnd: false });

      expect(finish(s, host, repository, 3)).toEqual({});
      expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "same-state" });
    }),
  );

  test(
    "in a live project a review then an edit gives hold-last with the last-hold wording",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      review(s, host, repository, { imageMinute: 2, minute: 3 });
      expect(finish(s, host, repository, 4)).toEqual({});

      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(5));
      const message = blocked(finish(s, host, repository, 6));
      expect(message).toContain("You changed interface files after Loupe's last review");
      expect(message).toContain("This is the last time Loupe holds this hand-off");
      expect(message).toContain(page);
      expect(message).not.toContain(stylesheet);
      expect(message).toContain(hostNote);
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", outcome: "hold-last" });

      // The round already holds the hold this state asks for.
      repository.write(page, "<h1>Patch editor, revised again</h1>\n", at(7));
      expect(finish(s, host, repository, 8)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", reason: "holds-used" });
    }),
  );

  test(
    "after hold-first and hold-last the round's holds are used up",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      review(s, host, repository, { imageMinute: 3, minute: 4 });
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(5));
      blocked(finish(s, host, repository, 6));
      expect(lastHold(s).outcome).toBe("hold-last");

      repository.write(page, "<h1>Patch editor, revised again</h1>\n", at(7));
      expect(finish(s, host, repository, 8)).toEqual({});
      expect(lastHold(s)).toMatchObject({
        state: "changed-after-review",
        outcome: "allow",
        reason: "holds-used",
      });
    }),
  );

  test(
    "a linked worktree of a live project is held like the project",
    withScratch((s) => {
      const repository = liveRepository(s);
      const worktree = s.worktree(repository, "demo-app-patch");
      start(s, host, worktree);
      worktree.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, worktree, 2));
      expect(lastHold(s)).toMatchObject({
        root: worktree.root,
        project: basename(repository.root),
        live: true,
        outcome: "hold-first",
      });
    }),
  );

  test(
    "a project that is not live is never refused and its row says what would have happened",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(lastHold(s)).toMatchObject({
        live: false,
        outcome: "allow",
        reason: "not-live",
        would: "hold-first",
      });

      review(s, host, repository, { imageMinute: 3, minute: 4 });
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(5));
      expect(finish(s, host, repository, 6)).toEqual({});
      expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "not-live", would: "hold-last" });
    }),
  );
});

describe.each(hosts)("what a hold says on %s", (host) => {
  const parts = Array.from({ length: 9 }, (_, index) => `src/lib/parts/part-${index}.svelte`);

  test(
    "it names eight of nine changed files and counts the ninth, the first time and the last",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      for (const part of parts) repository.write(part, "<p>Part</p>\n", at(1));
      const first = blocked(finish(s, host, repository, 2));
      expect(first).toContain(`${parts.slice(0, 8).join(", ")} and 1 more.`);
      expect(first).not.toContain(parts[8]!);

      review(s, host, repository, { imageMinute: 3, minute: 4 });
      for (const part of parts) repository.write(part, "<p>Part, reworded</p>\n", at(5));
      const last = blocked(finish(s, host, repository, 6));
      expect(last).toContain("You changed interface files after Loupe's last review");
      expect(last).toContain(`${parts.slice(0, 8).join(", ")} and 1 more.`);
      expect(last).not.toContain(parts[8]!);
    }),
  );

  test(
    "a session id that a shell would not read as one word is left out of the command it gives",
    withScratch((s) => {
      const repository = liveRepository(s);
      const odd = "session-a; touch owned";
      start(s, host, repository, 0, odd);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const message = blocked(finish(s, host, repository, 2, odd));
      expect(message).not.toContain("touch owned");
      expect(message).not.toContain("--session");
      expect(message).toContain("Loupe's report line: run the hand-off command the ui-verify skill gives.");
    }),
  );

  test(
    "a hold in one checkout does not use up the hold of another checkout of the same session",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const other = s.repository("demo-site");
      configure(s.home, [repository.root, other.root]);
      start(s, host, repository);
      start(s, host, other);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      other.write(stylesheet, "body { margin: 0; }\n", at(3));
      blocked(finish(s, host, other, 4));
      expect(lastHold(s)).toMatchObject({ root: other.root, outcome: "hold-first", files: [stylesheet] });
    }),
  );
});

test(
  "a stop while a Loupe reviewer is still running in the background is let through and does not use up the hold",
  withScratch((s) => {
    const repository = liveRepository(s);
    start(s, "claude", repository);
    repository.write(page, "<h1>Patch editor</h1>\n", at(1));
    const backgroundTasks = [
      { id: "task-1", type: "subagent", status: "running", agent_type: "loupe:first-look" },
    ];
    expect(run(s, "claude", stop("claude", session, repository.root, { backgroundTasks }), 2)).toEqual({});
    expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "review-running" });
    expect(sessionRows(s, "claude").at(-1)).toMatchObject({ kind: "decision", roundEnd: false });

    blocked(finish(s, "claude", repository, 3));
    expect(lastHold(s).outcome).toBe("hold-first");
  }),
);

describe.each(hosts)("reviews that do not count on %s", (host) => {
  test(
    "a reviewer's stop logged before the session began does not cover a change that only deletes a file",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-30), "Add styles");
      const marker = {
        kind: "finished",
        id: "r-0a1b",
        at: at(-20).toISOString(),
        host,
        session: "an-earlier-session",
        agent: "agent-1",
        reviewer: "first-look",
        cwd: repository.root,
        root: repository.root,
      };
      mkdirSync(s.home, { recursive: true });
      appendFileSync(join(s.home, "reviews.jsonl"), `${JSON.stringify(marker)}\n`);
      start(s, host, repository);
      repository.remove(stylesheet);
      blocked(finish(s, host, repository, 2));
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  /** Saves a review while git cannot be asked which checkout the reviewer was in. */
  const savedWithoutGit = (s: Scratch, repository: Repository, opened: string[]) => {
    // The reviewer ran in a folder reached through a link, and git answered too late to say which checkout that is.
    const link = join(s.folder, "link-to-demo-app");
    symlinkSync(repository.root, link);
    setDeadline(Date.now() - 1);
    try {
      saveReview({
        home: s.home,
        at: at(2),
        host,
        session,
        agent: "agent-1",
        reviewer: "first-look",
        relayed: false,
        cwd: link,
        words: "Findings: 0",
        transcript: null,
        message: null,
        opened: () => ({ images: opened, unlisted: false, model: null, effort: null }),
        matches: () => true,
      });
    } finally {
      setDeadline(Number.POSITIVE_INFINITY);
    }
    expect(reviewRows(s).at(-1)).toMatchObject({ root: null });
  };

  test(
    "a review saved while git could not be asked where it was still counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const capture = join(s.folder, "capture.png");
      writeFileSync(capture, tinyPng);
      savedWithoutGit(s, repository, [capture]);
      expect(finish(s, host, repository, 3)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed-unsaved", outcome: "allow" });
    }),
  );

  test(
    "a review saved while git could not be asked, by a reviewer that opened no image, does not count",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      savedWithoutGit(s, repository, []);
      blocked(finish(s, host, repository, 3));
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  test(
    "another session's review of captures made before the change does not cover it",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      repository.commit("Add the patch editor");
      // A second session begins with that commit in place, so by its own measure nothing has changed, and its
      // reviewer is shown a capture made before the change.
      start(s, host, repository, 3, "session-b");
      review(s, host, repository, { imageMinute: 1, minute: 4, id: "session-b" });
      expect(reviewRows(s).at(-1)).toMatchObject({ session: "session-b", files: {}, imagesFresh: null });
      // It saw nothing of this work, so this is a first hold, with the first hold's message.
      expect(blocked(finish(s, host, repository, 5))).toStartWith("Loupe has not reviewed the interface files you changed");
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );

  test(
    "another session's review of captures made after the change covers it, and a later change is named alone",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      repository.commit("Add the patch editor");
      start(s, host, repository, 3, "session-b");
      review(s, host, repository, { imageMinute: 4, minute: 5, id: "session-b" });
      expect(finish(s, host, repository, 6)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", outcome: "allow" });

      repository.write(stylesheet, "body { margin: 0; }\n", at(7));
      const message = blocked(finish(s, host, repository, 8));
      expect(message).toStartWith(`You changed interface files after Loupe's last review: ${stylesheet}.`);
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", outcome: "hold-last" });
    }),
  );

  test(
    "work moved to another file after the session's own review is held as changed after that review",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      blocked(finish(s, host, repository, 2));
      review(s, host, repository, { imageMinute: 3, minute: 4 });
      // The reviewer said the rule belongs with the page, so the stylesheet goes and the page is written.
      repository.remove(stylesheet);
      repository.write(page, "<h1>Patch editor</h1>\n", at(5));
      expect(blocked(finish(s, host, repository, 6))).toStartWith("You changed interface files after Loupe's last review");
      expect(lastHold(s)).toMatchObject({ state: "changed-after-review", outcome: "hold-last" });
      expect(changedFiles(s)).toEqual([page]);
    }),
  );
});

describe("publishing", () => {
  const publishPages = (s: Scratch, repository: Repository, paths: string[], minute: number) =>
    run(
      s,
      "claude",
      publish(session, repository.root, "publish_files", {
        files: paths.map((path) => ({ as: "index.html", path })),
      }),
      minute,
    );

  const writePage = (s: Scratch, name: string, content: string, minute: number) => {
    const path = join(s.folder, name);
    writeFileSync(path, content);
    utimesSync(path, at(minute), at(minute));
    return path;
  };

  const denial = (output: Record<string, unknown>) => {
    expect(output.hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
    });
    return String((output.hookSpecificOutput as Record<string, unknown>).permissionDecisionReason);
  };

  test(
    "a publish between two stops does not give the stop its hold back",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, "claude", repository, 2));
      const board = writePage(s, "board.html", "<h1>Board</h1>\n", 3);
      denial(publishPages(s, repository, [board], 4));
      // The same page again goes through, and that ends the round of the publish, not of the stop.
      expect(publishPages(s, repository, [board], 5)).toEqual({});
      expect(sessionRows(s, "claude").at(-1)).toMatchObject({ event: "publish", reason: "same-state", roundEnd: true });
      repository.write(page, "<h1>Patch editor, revised</h1>\n", at(6));
      expect(finish(s, "claude", repository, 7)).toEqual({});
      expect(lastHold(s)).toMatchObject({ event: "stop", outcome: "allow", reason: "holds-used" });
    }),
  );

  test(
    "a publish of a page older than the last review is allowed",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      const path = writePage(s, "patch-editor.html", "<h1>Patch editor</h1>\n", 1);
      review(s, "claude", repository, { imageMinute: 2, minute: 3 });
      expect(publishPages(s, repository, [path], 4)).toEqual({});
      expect(lastHold(s)).toMatchObject({ event: "publish", state: "reviewed", outcome: "allow" });
    }),
  );

  test(
    "a publish of a page newer than the last review is refused once and then allowed at the same content",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      review(s, "claude", repository, { imageMinute: 1, minute: 2 });
      // A relative path, which the hold resolves against the working directory.
      const relative = "mockups/patch-editor.html";
      repository.write(relative, "<h1>Patch editor</h1>\n", at(3));
      const message = denial(publishPages(s, repository, [relative], 4));
      expect(message).toContain("Loupe has not reviewed these pages since they last changed");
      expect(message).toContain("patch-editor.html");
      expect(lastHold(s)).toMatchObject({ event: "publish", state: "unreviewed", outcome: "refuse" });

      expect(publishPages(s, repository, [relative], 5)).toEqual({});
      expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "same-state" });
    }),
  );

  test(
    "a review finished after the page was written, of captures made before it, does not cover the publish",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      const path = writePage(s, "patch-editor.html", "<h1>Patch editor</h1>\n", 3);
      // The reviewer ran after the page changed, but what it opened is a capture of the page as it was before.
      review(s, "claude", repository, { imageMinute: 2, minute: 4 });
      expect(denial(publishPages(s, repository, [path], 5))).toContain("patch-editor.html");
      expect(lastHold(s)).toMatchObject({ event: "publish", state: "unreviewed", outcome: "refuse" });
    }),
  );

  test(
    "an inline publish is only counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      for (const tool of ["publish_version", "edit_version"] as const) {
        const input = publish(session, repository.root, tool, { content: "<!DOCTYPE html><h1>Patch editor</h1>" });
        expect(run(s, "claude", input, 1)).toEqual({});
        expect(lastHold(s)).toMatchObject({ event: "publish", state: "inline", outcome: "allow" });
      }
      expect(holdRows(s)).toHaveLength(2);
    }),
  );

  test(
    "a publish outside a live project is not refused",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const path = writePage(s, "patch-editor.html", "<h1>Patch editor</h1>\n", 1);
      expect(publishPages(s, repository, [path], 2)).toEqual({});
      expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "not-live", would: "refuse" });

      const outside = publish(session, s.folder, "publish_files", { files: [{ as: "index.html", path }] });
      // Changed content, so that the earlier decision is not simply repeated.
      writePage(s, "patch-editor.html", "<h1>Patch editor, revised</h1>\n", 3);
      expect(run(s, "claude", outside, 4)).toEqual({});
      expect(lastHold(s)).toMatchObject({ outcome: "allow", reason: "not-live", would: "refuse" });
    }),
  );
});

// These start the real command for each step, because they are about the process: what it prints and how it exits.
describe.each(hosts)("the hook contract on %s", (host) => {
  const expectEmptyAnswer = (s: Scratch, input: unknown) => {
    const result = spawnHold(s.home, host, input, { LOUPE_NOW: at(0).toISOString() });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe("{}");
    expect(holdRows(s).at(-1)).toMatchObject({ event: "error" });
  };

  /** As `run`, in a new process. */
  const spawned = (s: Scratch, input: unknown, minute: number) => {
    const result = spawnHold(s.home, host, input, { LOUPE_NOW: at(minute).toISOString() });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    // The whole of standard output is parsed, so a second object or any other text fails this.
    expect(result.output).toBeObject();
    return result.output as Record<string, unknown>;
  };

  test.each([
    ["unreadable input", "{ this is not JSON"],
    ["an empty input", ""],
  ])("%s prints {} and exits 0", (_name, input) => {
    withScratch((s) => expectEmptyAnswer(s, input))();
  });

  test(
    "an input with no session id prints {} and exits 0",
    withScratch((s) => {
      const repository = liveRepository(s);
      expectEmptyAnswer(s, { hook_event_name: "Stop", cwd: repository.root });
    }),
  );

  // One step in a new process per test: on a busy machine a process is the slow part of a test.
  test(
    "a session's start prints {}",
    withScratch((s) => {
      const repository = liveRepository(s);
      expect(spawned(s, sessionStart(session, repository.root), 0)).toEqual({});
      expect(sessionRows(s, host)).toHaveLength(1);
    }),
  );

  test(
    "a held stop prints the one object that refuses it",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(2));
      expect(blocked(spawned(s, stop(host, session, repository.root), 3))).toContain(page);
    }),
  );

  test(
    "a reviewer's stop prints {} and saves the review",
    withScratch((s) => {
      const repository = liveRepository(s);
      const image = join(s.folder, "capture.png");
      writeFileSync(image, tinyPng);
      const words = "The Patch editor looks right.\n\nFindings: 0";
      const transcript =
        host === "claude"
          ? claudeReviewerTranscript(s.folder, [image], words)
          : codexReviewerRollout(s.folder, { role: "first-look", images: [image], report: words });
      expect(spawned(s, subagentStop(host, session, repository.root, { transcript, words }), 5)).toEqual({});
      expect(reviewRows(s)).toHaveLength(1);
    }),
  );

  test(
    "a stop outside any checkout and an event the hold does not answer print {}",
    withScratch((s) => {
      const repository = liveRepository(s);
      expect(spawned(s, stop(host, session, s.folder), 6)).toEqual({});
      expect(spawned(s, { hook_event_name: "Notification", session_id: session, cwd: repository.root }, 8)).toEqual({});
      expect(holdRows(s)).toHaveLength(0);
    }),
  );
});

describe("the hook contract for a publish", () => {
  test(
    "a refused publish prints the one object that denies the tool call",
    withScratch((s) => {
      const repository = liveRepository(s);
      const path = join(s.folder, "patch-editor.html");
      writeFileSync(path, "<h1>Patch editor</h1>\n");
      const input = publish(session, repository.root, "publish_files", { files: [{ as: "index.html", path }] });
      const result = spawnHold(s.home, "claude", input, { LOUPE_NOW: at(3).toISOString() });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.output).toMatchObject({
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
      });
    }),
  );
});

describe.each(hosts)("upstream and the session's own commits on %s", (host) => {
  const arrived = "src/routes/library/+page.svelte";

  /** A commit on a branch that stands for upstream, with the remote-tracking ref moved to it as a fetch does. */
  const upstreamCommit = (upstream: Repository, repository: Repository, content: string, path = arrived) => {
    upstream.write(path, content);
    const commit = upstream.commit("Upstream work");
    repository.git("update-ref", "refs/remotes/origin/main", commit);
    return commit;
  };

  test(
    "a file that arrived by a fast-forward is not the session's",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      const tip = upstreamCommit(upstream, repository, "<h1>Library</h1>\n");
      start(s, host, repository);
      repository.git("merge", "-q", "--ff-only", tip);
      expect(existsSync(join(repository.root, arrived))).toBe(true);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file that arrived by a merge is still not the session's after the upstream branch moves on",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      const first = upstreamCommit(upstream, repository, "<h1>Library</h1>\n");
      start(s, host, repository);
      repository.git("merge", "-q", "--no-ff", "--no-edit", first);
      // Another worktree fetches: upstream has changed the same file again, and none of that is merged here.
      upstreamCommit(upstream, repository, "<h1>Library</h1>\n<p>Sorted by name</p>\n");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file the session committed still counts after it is pushed to the default branch",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      // A push leaves the remote-tracking ref at the pushed commit, so upstream now has the file just as it is here.
      repository.git("update-ref", "refs/remotes/origin/main", repository.commit("Add the patch editor"));
      finish(s, host, repository, 2);
      expect(lastHold(s).state).toBe("never-reviewed");
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "after a real pull that rebases and a push, the session's commit counts and what it was replayed onto does not",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const remote = join(s.folder, "remote.git");
      repository.git("clone", "-q", "--bare", repository.root, remote);
      repository.git("remote", "add", "origin", remote);
      repository.git("fetch", "-q", "origin");
      repository.git("branch", "-q", "--set-upstream-to=origin/main", "main");
      // Someone else pushes while the session works.
      const other = join(s.folder, "other-clone");
      repository.git("clone", "-q", remote, other);
      mkdirSync(join(other, "src/routes/library"), { recursive: true });
      writeFileSync(join(other, arrived), "<h1>Library</h1>\n");
      repository.git("-C", other, "add", "-A");
      repository.git("-C", other, "commit", "-q", "-m", "Upstream work");
      repository.git("-C", other, "push", "-q", "origin", "HEAD:main");

      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      // The commit the session is on afterwards is a replay, logged as `pull (pick)`. Its paths are known from
      // the commit the session first made.
      repository.git("-c", "pull.rebase=true", "pull", "-q");
      repository.git("push", "-q", "origin", "HEAD:main");
      expect(existsSync(join(repository.root, arrived))).toBe(true);
      expect(repository.git("rev-parse", "HEAD")).toBe(repository.git("rev-parse", "refs/remotes/origin/main"));
      finish(s, host, repository, 2);
      expect(lastHold(s).state).toBe("never-reviewed");
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a file the session committed on a branch still counts after its squash is pulled back into the default branch",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      // The pull request is squashed upstream. The session goes back to the default branch and pulls: the commit
      // it is on now was made somewhere else, and holds the session's page.
      const squash = upstreamCommit(upstream, repository, "<h1>Patch editor</h1>\n", page);
      repository.git("checkout", "-q", "main");
      repository.git("merge", "-q", "--ff-only", squash);
      finish(s, host, repository, 2);
      expect(lastHold(s).state).toBe("never-reviewed");
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a commit made in this checkout before the session began is not the session's",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      // Work an earlier session left on a branch.
      repository.git("checkout", "-q", "-b", "earlier-work");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const earlier = repository.commit("Add the patch editor");
      repository.git("checkout", "-q", "main");
      // This session starts after it. git stamps a commit with the real time, so the session's clock is set ahead
      // of every commit in the checkout.
      const later = (minute: number) => ({ LOUPE_NOW: new Date(Date.now() + 86_400_000 + minute * 60_000).toISOString() });
      expect(runHold(s.home, host, sessionStart(session, repository.root), later(0)).output).toEqual({});
      // It lands that work and pushes it.
      repository.git("merge", "-q", "--ff-only", earlier);
      repository.git("update-ref", "refs/remotes/origin/main", earlier);
      expect(runHold(s.home, host, stop(host, session, repository.root), later(1)).output).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a cherry-pick that only fast-forwards to someone else's commit does not make its files the session's",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      const tip = upstreamCommit(upstream, repository, "<h1>Library</h1>\n");
      start(s, host, repository);
      repository.git("cherry-pick", "--ff", tip);
      expect(repository.git("rev-parse", "HEAD")).toBe(tip);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file the session committed still counts after upstream takes the same change as a squash",
    withScratch((s) => {
      const repository = s.repository("demo-app");
      const upstream = s.worktree(repository, "upstream-work");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      // The pull request is squashed upstream and a fetch brings the new tip in. Nothing is merged here.
      upstreamCommit(upstream, repository, "<h1>Patch editor</h1>\n", page);
      finish(s, host, repository, 2);
      expect(lastHold(s).state).toBe("never-reviewed");
      expect(changedFiles(s)).toEqual([page]);
    }),
  );
});

describe.each(hosts)("whose work a change is on %s", (host) => {
  const baselines = (s: Scratch) => sessionRows(s, host).filter((row) => row.kind === "baseline");
  const library = "src/routes/library/+page.svelte";

  /** A checkout left on a branch whose work is already on the default branch as one squashed commit. */
  const onStaleBranch = (s: Scratch) => {
    const repository = liveRepository(s);
    repository.git("checkout", "-q", "-b", "old-work");
    repository.write(library, "<h1>Library</h1>\n");
    repository.commitAt(at(-40), "Add the library page");
    repository.git("checkout", "-q", "main");
    repository.git("merge", "-q", "--squash", "old-work");
    repository.commitAt(at(-30), "Add the library page (squashed)");
    repository.git("checkout", "-q", "old-work");
    return repository;
  };

  test(
    "work on a new branch made from the default branch is held, though the session began on a stale branch",
    withScratch((s) => {
      const repository = onStaleBranch(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "patch-editor", "main");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "the same work is held when it was committed before the stop",
    withScratch((s) => {
      const repository = onStaleBranch(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "patch-editor", "main");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "checking out someone else's branch does not make its files the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write(library, "<h1>Library</h1>\n");
      const tip = theirs.commit("Their work");
      start(s, host, repository);
      // As a pull request is checked out to be read: a new local branch at a commit made somewhere else.
      repository.git("checkout", "-q", "-b", "read-their-work", tip);
      expect(existsSync(join(repository.root, library))).toBe(true);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a look at the default branch and back does not make a branch's earlier commits the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.git("checkout", "-q", "-b", "patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commitAt(at(-30), "Work from an earlier session");
      start(s, host, repository);
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 1)).toEqual({});
      repository.git("checkout", "-q", "patch-editor");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "work committed in another checkout and merged into this one is not counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      const other = s.worktree(repository, "side-work");
      start(s, host, repository);
      other.write(page, "<h1>Patch editor</h1>\n");
      const tip = other.commit("Work done in another checkout");
      repository.git("merge", "-q", "--ff-only", tip);
      // The hold reads this checkout's own commits. A commit that arrives by a merge looks the same whoever made
      // it, so it is left out: a session that works in one checkout and lands the work from another is missed.
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file dirty at the start that is put back as the commit has it is not counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-30), "Add styles");
      repository.write(stylesheet, "body { margin: 1px; }\n", at(-5));
      start(s, host, repository);
      repository.git("checkout", "-q", "--", stylesheet);
      expect(finish(s, host, repository, 1)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a changed path whose folder became a file does not stop the hold",
    withScratch((s) => {
      const repository = liveRepository(s);
      const panel = "src/lib/panel/index.svelte";
      repository.write(panel, "<p>Panel</p>\n");
      repository.commitAt(at(-30), "Add the panel");
      start(s, host, repository);
      rmSync(join(repository.root, "src/lib/panel"), { recursive: true });
      repository.write("src/lib/panel", "A file where the folder was.\n");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([panel, page].sort());
    }),
  );
});

const nav = "src/routes/nav/+page.svelte";
const library = "src/routes/library/+page.svelte";
const bank = "src/routes/bank/+page.svelte";
const lines = (first: string, last: string) => `${[first, "b", "c", "d", "e", "f", last].join("\n")}\n`;

/**
 * Leaves a checkout on a branch from an earlier session. The branch and the default branch have each changed the
 * navigation, in places git can merge by itself, and the stylesheet, in one place it cannot. The default branch
 * has also gained a page.
 */
const diverge = (repository: Repository) => {
  repository.write(nav, lines("a", "g"));
  repository.write(stylesheet, "body { margin: 0; }\n");
  repository.commitAt(at(-50), "Add the navigation");
  repository.git("checkout", "-q", "-b", "feature");
  repository.write(nav, lines("a", "G"));
  repository.write(stylesheet, "body { margin: 1px; }\n");
  repository.commitAt(at(-40), "Work from an earlier session");
  repository.git("checkout", "-q", "main");
  repository.write(nav, lines("A", "g"));
  repository.write(stylesheet, "body { margin: 2px; }\n");
  repository.write(library, "<h1>Library</h1>\n");
  repository.commitAt(at(-30), "Upstream work");
  repository.git("checkout", "-q", "feature");
  return repository;
};

/**
 * Leaves a checkout on its default branch, with a branch from an earlier session beside it. Replaying that branch
 * onto the default one merges the navigation, stops on the stylesheet, and brings in the bank page whole.
 */
const withBranchToReplay = (repository: Repository) => {
  repository.write(nav, lines("a", "g"));
  repository.write(stylesheet, "body { margin: 0; }\n");
  repository.commitAt(at(-50), "Add the navigation");
  repository.git("checkout", "-q", "-b", "feature");
  repository.write(nav, lines("a", "G"));
  repository.write(stylesheet, "body { margin: 1px; }\n");
  repository.write(bank, "<h1>Bank</h1>\n");
  repository.commitAt(at(-40), "Work from an earlier session");
  repository.git("checkout", "-q", "main");
  repository.write(nav, lines("A", "g"));
  repository.write(stylesheet, "body { margin: 2px; }\n");
  repository.commitAt(at(-30), "Upstream work");
  return repository;
};

describe("which gits are asked to redo a merge", () => {
  test.each([
    ["git version 2.35.9", false],
    ["git version 2.36.0", false],
    ["git version 2.43.0", false],
    ["git version 2.45.9", false],
    ["git version 2.46.0", false],
    ["git version 2.46", false],
    ["git version 2.46.1", true],
    ["git version 2.46.10", true],
    ["git version 2.47.0", true],
    ["git version 2.47", true],
    ["git version 2.54.0 (Apple Git-157)", true],
    ["git version 2.47.0.windows.1", true],
    ["git version 3.0.0", true],
    ["git version 1.99.99", false],
    ["git version unknown", false],
    ["", false],
  ])("%p: %p", (version, asked) => {
    expect(redoesMerges(version)).toBe(asked);
  });
});

describe.each(hosts)("what git did by itself on %s", (host) => {
  const diverged = (s: Scratch) => diverge(liveRepository(s));

  /**
   * What a merge concluded by hand counts with this machine's git: what the session settled, and, with a git the
   * hold does not ask to redo a merge, what git merged by itself as well.
   */
  const concludedByHand = (settled: string[], mergedByGit: string[]) =>
    (redoesMerges(spawnSync("git", ["--version"], { encoding: "utf8" }).stdout) ? settled : [...settled, ...mergedByGit]).sort();

  /** The same, with the earlier session's branch in a linked worktree, where an agent's work usually is. */
  const divergedInWorktree = (s: Scratch) => {
    const repository = liveRepository(s);
    repository.write(nav, lines("a", "g"));
    repository.write(stylesheet, "body { margin: 0; }\n");
    repository.commitAt(at(-50), "Add the navigation");
    const worktree = s.worktree(repository, "feature");
    worktree.write(nav, lines("a", "G"));
    worktree.write(stylesheet, "body { margin: 1px; }\n");
    worktree.commitAt(at(-40), "Work from an earlier session");
    repository.write(nav, lines("A", "g"));
    repository.write(stylesheet, "body { margin: 2px; }\n");
    repository.write(library, "<h1>Library</h1>\n");
    repository.commitAt(at(-30), "Upstream work");
    return worktree;
  };

  test(
    "in a linked worktree, a page that a merge stopped on a conflict brought in whole is not the session's",
    withScratch((s) => {
      const worktree = divergedInWorktree(s);
      start(s, host, worktree);
      expect(worktree.attempt("merge", "main")).toBe(1);
      // A linked worktree keeps the mark of its unfinished merge in a folder of its own, not in the shared one.
      expect(existsSync(join(worktree.git("rev-parse", "--absolute-git-dir"), "MERGE_HEAD"))).toBe(true);
      const shared = worktree.git("rev-parse", "--path-format=absolute", "--git-common-dir");
      expect(existsSync(join(shared, "MERGE_HEAD"))).toBe(false);
      expect(existsSync(join(worktree.root, library))).toBe(true);
      blocked(finish(s, host, worktree, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "in a linked worktree, a merge concluded by hand counts only the file the session resolved",
    withScratch((s) => {
      const worktree = divergedInWorktree(s);
      start(s, host, worktree);
      expect(worktree.attempt("merge", "main")).toBe(1);
      worktree.write(stylesheet, "body { margin: 3px; }\n", at(1));
      worktree.commit("Merge the default branch");
      blocked(finish(s, host, worktree, 2));
      expect(changedFiles(s)).toEqual(concludedByHand([stylesheet], [nav]));
    }),
  );

  test(
    "a merge concluded by taking the other side's file leaves nothing of the session's",
    withScratch((s) => {
      const repository = diverged(s);
      start(s, host, repository);
      expect(repository.attempt("merge", "main")).toBe(1);
      repository.git("checkout", "--theirs", "--", stylesheet);
      repository.commit("Merge the default branch");
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("commit (merge)");
      // git merged the navigation by itself, the page came from upstream, and the stylesheet is upstream's.
      const counted = concludedByHand([], [nav]);
      if (counted.length === 0) {
        expect(finish(s, host, repository, 2)).toEqual({});
        expect(holdRows(s)).toEqual([]);
      } else {
        blocked(finish(s, host, repository, 2));
        expect(changedFiles(s)).toEqual(counted);
      }
    }),
  );

  test(
    "a merge of two branches at once, concluded by hand, counts what the session wrote in it",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.write(nav, lines("a", "g"));
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commitAt(at(-50), "Add three files");
      const first = s.worktree(repository, "first-work");
      first.write(stylesheet, "body { margin: 1px; }\n");
      first.commitAt(at(-40), "The first branch's work");
      const second = s.worktree(repository, "second-work");
      second.write(nav, lines("A", "g"));
      second.commitAt(at(-30), "The second branch's work");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-20), "Notes");
      start(s, host, repository);
      repository.git("merge", "-q", "--no-commit", "first-work", "second-work");
      repository.write(page, "<h1>Patch editor, reworked</h1>\n", at(1));
      repository.commit("Merge two branches");
      // A commit with three parents: git does not redo such a merge, so there is nothing to compare its files with.
      expect(repository.git("rev-list", "--parents", "-n", "1", "HEAD").split(" ")).toHaveLength(4);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  // Two kinds of git cannot redo a merge with the command the hold asks: one from before 2.36 does not know the
  // option, and one from 2.36 to 2.46.0 knows it, reports a bug in itself and aborts. The third here says it is
  // one of those, and leaves a mark if it is asked all the same.
  const aborts = 'echo "BUG: log-tree.c:1058: did a remerge diff without remerge_objdir?!?" >&2; kill -s ABRT $$';
  test.each([
    ["too old to redo a merge", 'echo "fatal: unrecognized argument: --remerge-diff" >&2; exit 128', ""],
    ["that aborts when asked to redo a merge", aborts, ""],
    ["that says it is 2.43.0", `: > "$(dirname "$0")/asked"; ${aborts}`, "git version 2.43.0"],
  ])(
    "with a git %s, a merge concluded by hand counts every file that differs from both sides",
    (_, refusal, version) =>
      withScratch((s) => {
        const repository = diverged(s);
        start(s, host, repository);
        expect(repository.attempt("merge", "main")).toBe(1);
        repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
        repository.commit("Merge the default branch");
        const other = join(s.folder, "other-git");
        mkdirSync(other);
        const says = version ? `  if [ "$word" = "--version" ]; then echo "${version}"; exit 0; fi\n` : "";
        writeFileSync(
          join(other, "git"),
          `#!/bin/sh\nfor word in "$@"; do\n${says}  if [ "$word" = "--remerge-diff" ]; then ${refusal}; fi\ndone\nexec '${Bun.which("git")}' "$@"\n`,
          { mode: 0o755 },
        );
        const result = spawnHold(s.home, host, stop(host, session, repository.root), {
          LOUPE_NOW: at(2).toISOString(),
          PATH: `${other}:${process.env.PATH}`,
        });
        expect(result.stderr).toBe("");
        expect(result.output).toMatchObject({ decision: "block" });
        // It cannot tell the navigation, which git merged by itself, from the stylesheet, which the session settled.
        expect(holdRows(s).map((row) => row.event)).toEqual(["stop"]);
        expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
        // A git that would abort is not asked at all.
        expect(existsSync(join(other, "asked"))).toBe(false);
      })(),
  );

  test(
    "a merge concluded by hand counts the file the session resolved and not one git merged by itself",
    withScratch((s) => {
      const repository = diverged(s);
      start(s, host, repository);
      expect(repository.attempt("merge", "main")).toBe(1);
      repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
      repository.commit("Merge the default branch");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual(concludedByHand([stylesheet], [nav]));
    }),
  );

  test(
    "a conflict settled by taking the other side's file whole leaves that file out, before the merge is committed too",
    withScratch((s) => {
      const repository = diverged(s);
      start(s, host, repository);
      expect(repository.attempt("merge", "main")).toBe(1);
      repository.git("checkout", "--theirs", "--", stylesheet);
      blocked(finish(s, host, repository, 2));
      // The navigation, which both sides changed and git merged, counts until the merge is committed.
      expect(changedFiles(s)).toEqual([nav]);
    }),
  );

  test(
    "a file the other side deleted is not the session's while the merge is unfinished",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(library, "<h1>Library</h1>\n");
      repository.write("notes.txt", "one\n");
      repository.commitAt(at(-50), "Add the library page");
      repository.git("checkout", "-q", "-b", "upstream");
      repository.git("rm", "-q", library);
      repository.write("notes.txt", "theirs\n");
      repository.commitAt(at(-40), "Remove the library page");
      repository.git("checkout", "-q", "main");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-30), "Notes");
      start(s, host, repository);
      expect(repository.attempt("merge", "upstream")).toBe(1);
      expect(existsSync(join(repository.root, library))).toBe(false);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a merge held back from committing counts nothing that came in, and counts a page of it the session then edits",
    withScratch((s) => {
      const repository = liveRepository(s);
      const upstream = s.worktree(repository, "upstream-work");
      upstream.write(library, "<h1>Library</h1>\n");
      upstream.commitAt(at(-30), "Upstream work");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-20), "Notes");
      start(s, host, repository);
      repository.git("merge", "-q", "--no-commit", "--no-ff", "upstream-work");
      expect(existsSync(join(repository.root, library))).toBe(true);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      repository.write(library, "<h1>Library, reworked</h1>\n", at(3));
      blocked(finish(s, host, repository, 4));
      expect(changedFiles(s)).toEqual([library]);
    }),
  );

  test.each(["--no-commit", "--squash"])(
    "the session's own branch merged with %s and not yet committed is still its work",
    (how) =>
      withScratch((s) => {
        const repository = liveRepository(s);
        start(s, host, repository);
        repository.git("checkout", "-q", "-b", "patch-editor");
        repository.write(page, "<h1>Patch editor</h1>\n", at(1));
        repository.commit("Add the patch editor");
        repository.git("checkout", "-q", "main");
        // Something else lands on the default branch, so the merge is a real one.
        repository.write("notes.txt", "ours\n");
        repository.commit("Notes");
        repository.git("merge", "-q", how, ...(how === "--no-commit" ? ["--no-ff"] : []), "patch-editor");
        blocked(finish(s, host, repository, 2));
        expect(changedFiles(s)).toEqual([page]);
      })(),
  );

  describe("a revert stopped on a conflict", () => {
    /** A change that set the stylesheet and added the library page, with later work on the stylesheet. */
    const stopped = (s: Scratch) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      repository.write(library, "<h1>Library</h1>\n");
      const change = repository.commitAt(at(-40), "A change to undo");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Later work");
      start(s, host, repository);
      expect(repository.attempt("revert", "--no-edit", change)).toBe(1);
      // git took away the page the change had added, and left its marks in the stylesheet.
      expect(existsSync(join(repository.root, library))).toBe(false);
      expect(readFileSync(join(repository.root, stylesheet), "utf8")).toContain("<<<<<<<");
      return repository;
    };

    test(
      "settled by taking the earlier commit's file whole, it leaves nothing of the session's",
      withScratch((s) => {
        const repository = stopped(s);
        // A revert brings in the commit before the one it undoes.
        repository.git("checkout", "--theirs", "--", stylesheet);
        expect(readFileSync(join(repository.root, stylesheet), "utf8")).toBe("body { margin: 0; }\n");
        expect(finish(s, host, repository, 2)).toEqual({});
        expect(holdRows(s)).toEqual([]);
      }),
    );

    test(
      "settled by writing the file as the undone commit had it, it counts that file",
      withScratch((s) => {
        const repository = stopped(s);
        // The commit being undone holds exactly this, and it is not what git brings in.
        repository.write(stylesheet, "body { margin: 1px; }\n", at(1));
        expect(repository.git("rev-parse", `REVERT_HEAD:${stylesheet}`)).toBe(repository.git("hash-object", stylesheet));
        blocked(finish(s, host, repository, 2));
        expect(changedFiles(s)).toEqual([stylesheet]);
      }),
    );
  });

  test(
    "a revert held back from committing counts once it is committed, and not before",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n");
      const change = repository.commitAt(at(-40), "A change to undo");
      repository.write("notes.txt", "later\n");
      repository.commitAt(at(-30), "Later work");
      start(s, host, repository);
      repository.git("revert", "--no-commit", change);
      expect(existsSync(join(repository.root, page))).toBe(false);
      // git marks the revert as unfinished until it is committed, so what it wrote is still git's own.
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      repository.commit("Undo the change");
      blocked(finish(s, host, repository, 4));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a rebase that replays commits from before the session makes none of their files the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(nav, lines("a", "g"));
      repository.commitAt(at(-50), "Add the navigation");
      repository.git("checkout", "-q", "-b", "feature");
      repository.write(nav, lines("a", "G"));
      repository.commitAt(at(-40), "Work from an earlier session");
      repository.git("checkout", "-q", "main");
      repository.write(nav, lines("A", "g"));
      repository.commitAt(at(-30), "Upstream work");
      repository.git("checkout", "-q", "feature");
      start(s, host, repository);
      repository.git("rebase", "-q", "main");
      expect(readFileSync(join(repository.root, nav), "utf8")).toBe(lines("A", "G"));
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a conflict the session settles by hand in a rebase is its own once the rebase is continued",
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      start(s, host, repository);
      expect(repository.attempt("rebase", "main")).toBe(1);
      repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
      repository.git("add", "--", stylesheet);
      repository.git("rebase", "--continue");
      // git's log of `HEAD` says which commit of a rebase was made from what was staged where it had stopped.
      expect(repository.git("reflog", "--format=%gs")).toContain("rebase (continue): Work from an earlier session");
      blocked(finish(s, host, repository, 2));
      // That commit counts whole: the navigation, which git merged by itself in it, is not as the session found it.
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "so is one it settles in a pull that rebases",
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      start(s, host, repository);
      expect(repository.attempt("pull", "--rebase", ".", "main")).toBe(1);
      repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
      repository.git("add", "--", stylesheet);
      repository.git("rebase", "--continue");
      expect(repository.git("reflog", "--format=%gs")).toContain("rebase (continue): Work from an earlier session");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "what the session stages where a rebase stopped for an edit is its own once the rebase is continued",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      repository.write(nav, lines("a", "g"));
      repository.commitAt(at(-40), "Add the navigation");
      start(s, host, repository);
      repository.git("-c", "sequence.editor=sed -i.bak 1s/^pick/edit/", "rebase", "-q", "-i", "HEAD~1");
      repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
      repository.write(bank, "<h1>Bank</h1>\n", at(1));
      repository.git("add", "-A");
      repository.git("rebase", "--continue");
      expect(repository.git("reflog", "--format=%gs")).toContain("rebase (continue): Add the navigation");
      blocked(finish(s, host, repository, 2));
      // The navigation is in that commit as well, as it was before the session, and does not count.
      expect(changedFiles(s)).toEqual([bank, stylesheet].sort());
    }),
  );

  test(
    "a reset to someone else's commit makes none of its files the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write(library, "<h1>Library</h1>\n");
      const tip = theirs.commit("Their work");
      start(s, host, repository);
      repository.git("reset", "-q", "--hard", tip);
      expect(existsSync(join(repository.root, library))).toBe(true);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "rewording someone else's commit makes none of its files the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write(library, "<h1>Library</h1>\n");
      const tip = theirs.commitAt(at(-30), "Their work");
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "their-pull-request", tip);
      repository.git("commit", "-q", "--amend", "-m", "Their work, reworded");
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("commit (amend)");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "adding a file to someone else's commit counts that file alone",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write(library, "<h1>Library</h1>\n");
      const tip = theirs.commitAt(at(-30), "Their work");
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "their-pull-request", tip);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.git("add", "-A");
      repository.git("commit", "-q", "--amend", "--no-edit");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a file stored with Windows line endings that is back as it was is not counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "a {}\r\nb {}\r\n");
      repository.commitAt(at(-30), "Add styles");
      repository.git("config", "core.autocrlf", "true");
      start(s, host, repository);
      repository.write(stylesheet, "a { margin: 0 }\r\nb {}\r\n", at(1));
      repository.commit("Change the styles");
      repository.git("revert", "--no-edit", "HEAD");
      expect(repository.git("status", "--porcelain")).toBe("");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a commit that only makes such a file executable is not counted, and a real edit to it is",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "a {}\r\nb {}\r\n");
      repository.commitAt(at(-30), "Add styles");
      repository.git("config", "core.autocrlf", "true");
      start(s, host, repository);
      chmodSync(join(repository.root, stylesheet), 0o755);
      repository.commit("Make it executable");
      expect(finish(s, host, repository, 1)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      repository.write(stylesheet, "a { margin: 0 }\r\nb {}\r\n", at(2));
      blocked(finish(s, host, repository, 3));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "a file git checks out with Windows line endings is compared as git stores it",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "a {}\nb {}\n");
      repository.commitAt(at(-30), "Add styles");
      repository.git("config", "core.autocrlf", "true");
      // As a checkout with that setting writes it.
      repository.write(stylesheet, "a {}\r\nb {}\r\n");
      repository.git("add", "-A");
      expect(repository.git("status", "--porcelain")).toBe("");
      start(s, host, repository);
      repository.write(stylesheet, "a { margin: 0 }\r\nb {}\r\n", at(1));
      repository.commit("Change the styles");
      repository.git("revert", "--no-edit", "HEAD");
      expect(readFileSync(join(repository.root, stylesheet), "utf8")).toBe("a {}\r\nb {}\r\n");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a link that points at itself where a changed file was does not stop the hold",
    withScratch((s) => {
      const repository = liveRepository(s);
      const part = "src/lib/parts/part.svelte";
      repository.write(part, "<p>Part</p>\n");
      repository.commitAt(at(-30), "Add a part");
      start(s, host, repository);
      rmSync(join(repository.root, "src/lib/parts"), { recursive: true });
      symlinkSync("parts", join(repository.root, "src/lib/parts"));
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([part, page].sort());
      expect(holdRows(s).filter((row) => row.event === "error")).toEqual([]);
    }),
  );
});


// git can keep a repository's references in one table in place of a file for each. The marks of an unfinished
// operation are then not files, so only git itself can say that one is there. One host is enough: the rule is git's.
describe.skipIf(!gitKeepsReferenceTables())("what git did by itself where it keeps its references in a table", () => {
  const host: Host = "claude";

  const tabled = (s: Scratch) => {
    const repository = s.emptyRepository("demo-app", "reftable");
    configure(s.home, [repository.root]);
    repository.write("README.md", "# Demo\n");
    repository.commitAt(at(-60), "Start");
    return repository;
  };

  test(
    "a page that a merge stopped on a conflict brought in whole is not the session's",
    withScratch((s) => {
      const repository = diverge(tabled(s));
      start(s, host, repository);
      expect(repository.attempt("merge", "main")).toBe(1);
      expect(existsSync(join(repository.root, library))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "nor is one a cherry-pick stopped on a conflict brought in, though its mark is not a file",
    withScratch((s) => {
      const repository = diverge(tabled(s));
      start(s, host, repository);
      expect(repository.attempt("cherry-pick", "main")).toBe(1);
      expect(repository.git("rev-parse", "CHERRY_PICK_HEAD")).toBe(repository.git("rev-parse", "main"));
      expect(existsSync(join(repository.root, ".git", "CHERRY_PICK_HEAD"))).toBe(false);
      expect(existsSync(join(repository.root, library))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "nor is one a rebase stopped on a conflict brought in, though its mark is not a file",
    withScratch((s) => {
      const repository = withBranchToReplay(tabled(s));
      start(s, host, repository);
      repository.git("checkout", "-q", "feature");
      expect(repository.attempt("rebase", "main")).toBe(1);
      expect(repository.git("rev-parse", "REBASE_HEAD")).toBe(repository.git("rev-parse", "feature"));
      expect(existsSync(join(repository.root, ".git", "REBASE_HEAD"))).toBe(false);
      expect(existsSync(join(repository.root, bank))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );
});

// While git is bringing a commit in and has not finished, a file is that commit's only when it is exactly the
// commit's own file, at a path the commit changes. Everything else counts as the session's: a file wrongly counted
// costs one hold that the log shows, and a file wrongly left out is never seen again. One host is enough: the rule
// is git's.
describe("what an unfinished operation brings in", () => {
  const host: Host = "claude";

  /**
   * A checkout with a stylesheet and a page, whose default branch has gained a commit of its own. Another
   * checkout's branch changes the stylesheet and adds the library page.
   */
  const withUpstreamWork = (s: Scratch) => {
    const repository = liveRepository(s);
    repository.write(stylesheet, "body { margin: 0; }\n");
    repository.write(page, "<h1>Patch editor</h1>\n");
    repository.commitAt(at(-50), "Add styles and a page");
    const upstream = s.worktree(repository, "upstream-work");
    upstream.write(stylesheet, "body { margin: 1px; }\n");
    upstream.write(library, "<h1>Library</h1>\n");
    upstream.commitAt(at(-40), "Upstream work");
    repository.write("notes.txt", "ours\n");
    repository.commitAt(at(-30), "Notes");
    return repository;
  };

  const heldBack = (s: Scratch) => {
    const repository = withUpstreamWork(s);
    start(s, host, repository);
    repository.git("merge", "-q", "--no-commit", "--no-ff", "upstream-work");
    expect(finish(s, host, repository, 1)).toEqual({});
    return repository;
  };

  test(
    "work the session stashes and takes back while a merge is held back is still its own",
    withScratch((s) => {
      const repository = heldBack(s);
      repository.write(page, "<h1>Patch editor, reworked</h1>\n");
      // Taking a stash back is a merge as well, and git's record of its last merge then holds the session's edit.
      repository.git("stash", "push", "-q", "--", page);
      repository.git("stash", "pop", "-q");
      expect(repository.git("rev-parse", `AUTO_MERGE:${page}`)).toBe(repository.git("hash-object", page));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "so is such work in a file the incoming commit changes too",
    withScratch((s) => {
      const repository = heldBack(s);
      repository.write(stylesheet, "body { margin: 3px; }\n");
      repository.git("stash", "push", "-q", "--", stylesheet);
      repository.git("stash", "pop", "-q");
      expect(repository.git("ls-files", "-u")).toBe("");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "a conflict between two of the session's own edits, left by taking a stash back, is not the merge's",
    withScratch((s) => {
      const repository = heldBack(s);
      repository.write(stylesheet, "body { margin: 3px; }\n");
      repository.git("stash", "push", "-q", "--", stylesheet);
      repository.write(stylesheet, "body { margin: 4px; }\n");
      repository.git("add", "--", stylesheet);
      expect(repository.attempt("stash", "pop")).toBe(1);
      // The index has entries git could not merge, as it has after a merge that stopped. These are the stash's.
      expect(repository.git("ls-files", "-u")).toContain(stylesheet);
      expect(readFileSync(join(repository.root, stylesheet), "utf8")).toContain("<<<<<<<");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "a file the incoming commit does not change is the session's, though the session writes what that commit holds",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      const upstream = s.worktree(repository, "upstream-work");
      upstream.write(library, "<h1>Library</h1>\n");
      upstream.commitAt(at(-40), "Upstream work");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Our styles");
      start(s, host, repository);
      repository.git("merge", "-q", "--no-commit", "--no-ff", "upstream-work");
      // The incoming commit still has the stylesheet as it was before this checkout changed it.
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "the same goes for a cherry-pick: only the files the picked commit changes can be its own",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.write("notes.txt", "one\n");
      repository.commitAt(at(-50), "Add styles");
      repository.git("checkout", "-q", "-b", "theirs");
      repository.write(library, "<h1>Library</h1>\n");
      repository.write("notes.txt", "theirs\n");
      const tip = repository.commitAt(at(-40), "Their work");
      repository.git("checkout", "-q", "main");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-30), "Our work");
      start(s, host, repository);
      expect(repository.attempt("cherry-pick", tip)).toBe(1);
      expect(existsSync(join(repository.root, library))).toBe(true);
      expect(finish(s, host, repository, 1)).toEqual({});
      repository.write(stylesheet, "body { margin: 0; }\n", at(2));
      blocked(finish(s, host, repository, 3));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "in a rebase, a file the replayed commit does not change is not left out for being as that commit has it",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(nav, lines("a", "g"));
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add the navigation");
      repository.git("checkout", "-q", "-b", "feature");
      repository.write(nav, lines("a", "G"));
      repository.commitAt(at(-40), "Change the navigation");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      repository.commitAt(at(-35), "Change the styles");
      repository.git("checkout", "-q", "main");
      repository.write(nav, lines("a", "X"));
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Upstream work");
      repository.git("checkout", "-q", "feature");
      start(s, host, repository);
      expect(repository.attempt("rebase", "main")).toBe(1);
      // Stopped on the first of the branch's commits, which changes the navigation alone. The session writes the
      // stylesheet as it was before either side changed it, which is how that commit has it too.
      expect(repository.git("diff-tree", "--no-commit-id", "--name-only", "-r", "REBASE_HEAD")).toBe(nav);
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      expect(repository.git("hash-object", stylesheet)).toBe(repository.git("rev-parse", `REBASE_HEAD:${stylesheet}`));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "a file in the folder that is named like git's mark does not make what a merge brought in the session's",
    withScratch((s) => {
      const repository = heldBack(s);
      repository.write("MERGE_HEAD", "A note of the session's own.\n");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "work taken back from a stash while a rebase waits to be edited is still the session's",
    withScratch((s) => {
      const repository = withUpstreamWork(s);
      start(s, host, repository);
      repository.git("-c", "sequence.editor=sed -i.bak 1s/^pick/edit/", "rebase", "-q", "-i", "HEAD~1");
      expect(existsSync(join(repository.root, ".git", "rebase-merge"))).toBe(true);
      repository.write(page, "<h1>Patch editor, reworked</h1>\n");
      repository.git("stash", "push", "-q", "--", page);
      repository.git("stash", "pop", "-q");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "after a cherry-pick's conflict is put aside, what a second pick brings in without committing is the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commitAt(at(-50), "Add styles and a page");
      repository.git("checkout", "-q", "-b", "theirs");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      const first = repository.commitAt(at(-45), "Their styles");
      repository.write(library, "<h1>Library</h1>\n");
      const second = repository.commitAt(at(-40), "Their library");
      repository.git("checkout", "-q", "main");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Our styles");
      start(s, host, repository);
      expect(repository.attempt("cherry-pick", first)).toBe(1);
      // The conflict is put aside by taking this checkout's own file back. git still counts the pick as unfinished.
      repository.git("checkout", "HEAD", "--", stylesheet);
      repository.git("rev-parse", "-q", "--verify", "CHERRY_PICK_HEAD");
      repository.write(page, "<h1>Patch editor, reworked</h1>\n", at(1));
      repository.git("add", "--", page);
      repository.git("cherry-pick", "-n", second);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([library, page]);
    }),
  );

  test(
    "a rebase that was quit leaves its mark behind, and work done after it is the session's",
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      start(s, host, repository);
      expect(repository.attempt("rebase", "main")).toBe(1);
      repository.git("rebase", "--quit");
      repository.git("reset", "-q", "--hard");
      repository.git("rev-parse", "-q", "--verify", "REBASE_HEAD");
      repository.write(stylesheet, "body { margin: 3px; }\n");
      repository.git("stash", "push", "-q");
      repository.git("stash", "pop", "-q");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "nor does that mark make a file the session writes as the old commit had it git's own",
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      repository.git("checkout", "-q", "main");
      start(s, host, repository);
      repository.git("checkout", "-q", "feature");
      expect(repository.attempt("rebase", "main")).toBe(1);
      repository.git("rebase", "--quit");
      repository.git("reset", "-q", "--hard");
      // Where the rebase left off: on the default branch's commit, with the mark still naming the branch's.
      expect(repository.git("rev-parse", "HEAD")).toBe(repository.git("rev-parse", "main"));
      repository.write(stylesheet, "body { margin: 1px; }\n", at(1));
      expect(repository.git("rev-parse", "REBASE_HEAD:src/app.css")).toBe(repository.git("hash-object", stylesheet));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "of two branches merged at once git names only the first, so the second one's page counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commitAt(at(-50), "Add a page");
      const other = s.worktree(repository, "other-work");
      other.write(library, "<h1>Library</h1>\n");
      other.commitAt(at(-40), "The library");
      const third = s.worktree(repository, "third-work");
      third.write(bank, "<h1>Bank</h1>\n");
      third.commitAt(at(-40), "The bank");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-30), "Notes");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor, reworked</h1>\n");
      repository.git("merge", "-q", "--no-commit", "other-work", "third-work");
      expect(repository.git("rev-parse", "MERGE_HEAD")).toBe(repository.git("rev-parse", "other-work"));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([bank, page]);
    }),
  );

  test(
    "where two branches have each merged the other, git cannot say what the incoming one changed, so all of it counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-60), "Add styles");
      repository.git("checkout", "-q", "-b", "side");
      repository.write("side.txt", "side\n");
      repository.commitAt(at(-55), "Side work");
      repository.git("checkout", "-q", "main");
      repository.write("main.txt", "main\n");
      repository.commitAt(at(-55), "Main work");
      // Each takes the other in, which leaves them with two commits they both start from.
      const mainBefore = repository.git("rev-parse", "main");
      repository.git("merge", "-q", "--no-edit", "side");
      repository.git("checkout", "-q", "side");
      repository.git("merge", "-q", "--no-edit", mainBefore);
      repository.write(stylesheet, "body { margin: 1px; }\n");
      repository.write(library, "<h1>Library</h1>\n");
      repository.commitAt(at(-40), "Side styles");
      repository.git("checkout", "-q", "main");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Main styles");
      expect(repository.git("merge-base", "--all", "main", "side").split("\n")).toHaveLength(2);
      start(s, host, repository);
      expect(repository.attempt("merge", "side")).toBe(1);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, library]);
    }),
  );

  test(
    "an edit the session had staged before a revert that then stops on a conflict is still its own, though git's record of its merge holds it",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(nav, lines("a", "g"));
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add the navigation");
      repository.write(nav, lines("a", "G"));
      repository.write(stylesheet, "body { margin: 1px; }\n");
      const change = repository.commitAt(at(-40), "A change to undo");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Later work");
      start(s, host, repository);
      repository.write(nav, lines("A", "G"));
      repository.git("add", "--", nav);
      // The revert starts from what is staged, so git's record of its merge holds the session's edit as well.
      expect(repository.attempt("revert", "--no-commit", change)).toBe(1);
      expect(readFileSync(join(repository.root, nav), "utf8")).toBe(lines("A", "g"));
      expect(repository.git("rev-parse", `AUTO_MERGE:${nav}`)).toBe(repository.git("hash-object", nav));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    }),
  );

  test(
    "the session's own branch, merged while the checkout is still on the commit it started from, is its work",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.git("checkout", "-q", "main");
      repository.git("merge", "-q", "--no-commit", "--no-ff", "patch-editor");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );
});

describe.each(hosts)("the commits a checkout made on %s", (host) => {
  const library = "src/routes/library/+page.svelte";
  const later = (minute: number) => ({ LOUPE_NOW: new Date(Date.now() + 86_400_000 + minute * 60_000).toISOString() });

  /** Someone else's commit that adds the library page, made in another checkout before the session. */
  const theirWork = (s: Scratch, repository: Repository) => {
    const theirs = s.worktree(repository, "their-work");
    theirs.write(library, "<h1>Library</h1>\n");
    return theirs.commitAt(at(-30), "Their work");
  };

  test(
    "a commit whose message ends as the log's note of a fast-forward does still counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Explain cherry-pick: fast-forward");
      expect(repository.git("reflog", "-1", "--format=%gs")).toBe("commit: Explain cherry-pick: fast-forward");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a cherry-pick of a commit whose message begins with fast-forward is a commit made here",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write(library, "<h1>Library</h1>\n");
      const tip = theirs.commitAt(at(-30), "fast-forward the player");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-20), "Notes");
      start(s, host, repository);
      repository.git("cherry-pick", tip);
      expect(repository.git("reflog", "-1", "--format=%gs")).toBe("cherry-pick: fast-forward the player");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([library]);
    }),
  );

  test(
    "a commit amended within the second, with nothing changed, still counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const made = repository.commitAt(at(1), "Add the patch editor");
      // The same files, message and times make the same commit, so the checkout's log names it twice: once as
      // a commit, and once as an amend that differs in nothing from the commit it replaced.
      expect(repository.amendAt(at(1))).toBe(made);
      expect(repository.git("reflog", "-2", "--format=%H %gs").split("\n")).toEqual([
        `${made} commit (amend): Add the patch editor`,
        `${made} commit: Add the patch editor`,
      ]);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "a file that was unsaved when the session began, committed on another branch and so gone from this one, is not held",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n", at(-5));
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/patch-editor");
      repository.commit("Add the patch editor");
      repository.git("checkout", "-q", "main");
      expect(existsSync(join(repository.root, page))).toBe(false);
      // The checkout is on the commit it started from, and no file in it differs from that commit.
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s).map((row) => row.event)).toEqual(["elsewhere"]);
      expect(lastHold(s)).toMatchObject({ state: "committed-elsewhere", files: [page] });
    }),
  );

  test(
    "a commit this checkout made in the second the session began, before it began, is not the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.git("checkout", "-q", "-b", "earlier-work");
      repository.write(page, "<h1>Patch editor</h1>\n");
      const earlier = repository.commitAt(at(-10), "Work from an earlier session");
      repository.git("checkout", "-q", "main");
      // Four tenths of a second after that commit, in the same second of the checkout's log.
      const began = { LOUPE_NOW: new Date(at(-10).getTime() + 400).toISOString() };
      expect(runHold(s.home, host, sessionStart(session, repository.root), began).output).toEqual({});
      repository.git("merge", "-q", "--ff-only", earlier);
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a commit made in the second after the session began is the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      const began = { LOUPE_NOW: new Date(at(-10).getTime() + 400).toISOString() };
      expect(runHold(s.home, host, sessionStart(session, repository.root), began).output).toEqual({});
      repository.write(page, "<h1>Patch editor</h1>\n", at(-9));
      repository.commitAt(new Date(at(-10).getTime() + 1000), "Add the patch editor");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "someone else's commit that the session cherry-picks counts as the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      const tip = theirWork(s, repository);
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-20), "Notes");
      start(s, host, repository);
      repository.git("cherry-pick", tip);
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("cherry-pick:");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([library]);
    }),
  );

  test(
    "a revert the session makes counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-40), "Add styles");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      const change = repository.commitAt(at(-30), "Change the styles");
      start(s, host, repository);
      repository.git("revert", "--no-edit", change);
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("revert:");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "a patch the session applies as a commit counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      const tip = theirWork(s, repository);
      const patch = join(s.folder, "their-work.patch");
      writeFileSync(patch, `${repository.git("format-patch", "-1", "--stdout", tip)}\n`);
      start(s, host, repository);
      repository.git("am", "-q", patch);
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("am:");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([library]);
    }),
  );

  test(
    "a squash of someone else's branch that the session commits counts as the session's commit",
    withScratch((s) => {
      const repository = liveRepository(s);
      const tip = theirWork(s, repository);
      start(s, host, repository);
      repository.git("merge", "-q", "--squash", tip);
      repository.commit("Land their work");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([library]);
    }),
  );

  test(
    "a commit still counts after the checkout has moved many times",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      for (let look = 0; look < 6; look += 1) {
        repository.git("checkout", "-q", "--detach");
        repository.git("checkout", "-q", "main");
      }
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "two commits in one session both count",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      repository.commit("Add styles");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, page]);
    }),
  );

  test(
    "the first commit of a repository that had none counts",
    withScratch((s) => {
      const repository = s.emptyRepository("demo-app");
      configure(s.home, [repository.root]);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      expect(repository.git("reflog", "-1", "--format=%gs")).toStartWith("commit (initial)");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test.each(["before it is committed", "once it is committed"])(
    "a moved file counts under its old name and its new one, %s",
    (when) =>
      withScratch((s) => {
        const repository = liveRepository(s);
        const moved = "src/routes/editor/+page.svelte";
        repository.write(page, "<h1>Patch editor</h1>\n");
        repository.commitAt(at(-30), "Add the patch editor");
        start(s, host, repository);
        mkdirSync(join(repository.root, "src/routes/editor"), { recursive: true });
        repository.git("mv", page, moved);
        if (when === "once it is committed") repository.commit("Move the patch editor");
        blocked(finish(s, host, repository, 2));
        expect(changedFiles(s)).toEqual([moved, page]);
      })(),
  );

  test(
    "a file git ignores is never counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(".gitignore", "drafts/\n");
      repository.commitAt(at(-30), "Ignore drafts");
      start(s, host, repository);
      repository.write("drafts/preview.html", "<p>Draft</p>\n", at(1));
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  // More files than are named to git in one call, and more than are named to it at all.
  test.each([230, 450])(
    "%i files that differ from the commit and are as the session found them are not counted, and two that were edited are",
    (count) =>
      withScratch((s) => {
        const repository = liveRepository(s);
        const parts = Array.from({ length: count }, (_, index) => `src/lib/parts/part-${index}.svelte`);
        for (const part of parts) repository.write(part, "<p>Part</p>\n");
        repository.commitAt(at(-50), "Add the parts");
        repository.git("checkout", "-q", "-b", "restyle");
        for (const part of parts) repository.write(part, "<p class=\"part\">Part</p>\n");
        repository.commitAt(at(-40), "Restyle the parts");
        repository.git("checkout", "-q", "main");
        start(s, host, repository);
        // On the other branch, with every part put back as the session's own starting commit has it.
        repository.git("checkout", "-q", "restyle");
        repository.git("checkout", "-q", "main", "--", "src/lib/parts");
        expect(repository.git("diff", "--name-only", "HEAD").split("\n")).toHaveLength(count);
        expect(finish(s, host, repository, 2)).toEqual({});
        expect(holdRows(s)).toEqual([]);
        repository.write(parts[3]!, "<p>Part, reworded</p>\n", at(3));
        repository.write(parts[count - 1]!, "<p>Part, reworded</p>\n", at(3));
        blocked(finish(s, host, repository, 4));
        expect(changedFiles(s)).toEqual([parts[3]!, parts[count - 1]!].sort());
      })(),
  );

  // Root reads a file whatever its permissions say, so there is no way to make one that cannot be read.
  test.skipIf(process.getuid?.() === 0)(
    "a changed file that cannot be read does not hide the others",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const locked = repository.write("src/lib/locked.svelte", "<p>Locked</p>\n", at(1));
      chmodSync(locked, 0o000);
      try {
        blocked(finish(s, host, repository, 2));
        expect(changedFiles(s)).toEqual([page]);
      } finally {
        chmodSync(locked, 0o644);
      }
    }),
  );

  test(
    "a symbolic link where an interface file could be is left out",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commitAt(at(-30), "Add the patch editor");
      start(s, host, repository);
      symlinkSync("patch/+page.svelte", join(repository.root, "src/routes/alias.svelte"));
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file whose name holds a line break is left out, and the others are still counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write("src/lib/odd\nname.svelte", "<p>Odd</p>\n", at(1));
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
    }),
  );

  test(
    "interface work committed on a branch the session then left is not held, and the log counts it once",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.write(stylesheet, "body { margin: 0; }\n", at(1));
      repository.commit("Style the patch editor");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toHaveLength(1);
      // Its own kind of row, so that the count of stops stays a count of stops. Both commits are in it.
      expect(lastHold(s)).toMatchObject({
        event: "elsewhere",
        state: "committed-elsewhere",
        outcome: "allow",
        files: [stylesheet, page],
        fileCount: 2,
        live: true,
      });
      // The same work, still on that branch, is not counted again. Nor is the row a stop: it opens no round.
      expect(finish(s, host, repository, 3)).toEqual({});
      expect(holdRows(s)).toHaveLength(1);
      expect(sessionRows(s, host).filter((row) => row.kind === "decision")).toHaveLength(1);
      // Back on the branch it is the session's work like any other.
      repository.git("checkout", "-q", "work/patch-editor");
      blocked(finish(s, host, repository, 4));
      expect(changedFiles(s)).toEqual([stylesheet, page]);
    }),
  );

  test(
    "one commit left on a branch is counted, with its interface files only",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.write("notes.txt", "A note\n", at(1));
      repository.commit("Add the patch editor");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toHaveLength(1);
      expect(lastHold(s)).toMatchObject({ event: "elsewhere", files: [page], fileCount: 1 });
    }),
  );

  test(
    "a commit left on a branch that touches no interface file is not counted",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/notes");
      repository.write("notes.txt", "A note\n", at(1));
      repository.commit("Add a note");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      expect(sessionRows(s, host).filter((row) => row.kind === "decision")).toEqual([]);
    }),
  );

  test(
    "more work left on the branch is counted once more, and then not again",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 2)).toEqual({});
      repository.git("checkout", "-q", "work/patch-editor");
      repository.write(stylesheet, "body { margin: 0; }\n", at(3));
      repository.commit("Style the patch editor");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 4)).toEqual({});
      expect(holdRows(s).map((row) => row.fileCount)).toEqual([1, 2]);
      expect(finish(s, host, repository, 5)).toEqual({});
      expect(holdRows(s)).toHaveLength(2);
    }),
  );

  test(
    "of twenty-one files left on a branch the log names twenty and counts them all",
    withScratch((s) => {
      const repository = liveRepository(s);
      const parts = Array.from({ length: 21 }, (_, index) => `src/lib/parts/part-${String(index).padStart(2, "0")}.svelte`);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "work/parts");
      for (const part of parts) repository.write(part, "<p>Part</p>\n", at(1));
      repository.commit("Add the parts");
      repository.git("checkout", "-q", "main");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(lastHold(s)).toMatchObject({ event: "elsewhere", files: parts.slice(0, 20), fileCount: 21 });
    }),
  );

  test(
    "work that was committed and then thrown away is not counted as left on a branch",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      repository.git("reset", "-q", "--hard", "HEAD~1");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "work that was pushed and then thrown away is not counted as left on a branch, though a copy of the remote's branch holds it",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const pushed = repository.commit("Add the patch editor");
      // What a push leaves behind: the checkout's own note of where the remote's branch is.
      repository.git("update-ref", "refs/remotes/origin/main", pushed);
      repository.git("reset", "-q", "--hard", "HEAD~1");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a commit made before the session on a branch the checkout is not on is not counted as left there",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.git("checkout", "-q", "-b", "earlier-work");
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.commit("Work from an earlier session");
      repository.git("checkout", "-q", "main");
      expect(runHold(s.home, host, sessionStart(session, repository.root), later(0)).output).toEqual({});
      expect(runHold(s.home, host, stop(host, session, repository.root), later(1)).output).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );
});

describe.each(hosts)("limits that are known and kept on %s", (host) => {
  // Until a merge, a cherry-pick, a revert or a rebase is committed, a file both sides changed counts as the
  // session's, whether git merged it or left its conflict marks in it. A stop in the middle of a conflict can so
  // be held once. What came in whole does not count.
  test.each([
    ["git's usual way", []],
    ["another way", ["-s", "resolve"]],
  ])("a merge stopped on a conflict, made %s, counts the files both sides changed", (_, how) =>
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      start(s, host, repository);
      expect(repository.attempt("merge", ...how, "main")).toBe(1);
      expect(readFileSync(join(repository.root, nav), "utf8")).toBe(lines("A", "G"));
      expect(readFileSync(join(repository.root, stylesheet), "utf8")).toContain("<<<<<<<");
      expect(existsSync(join(repository.root, library))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    })(),
  );

  test(
    "a cherry-pick stopped on a conflict counts the file both sides changed",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      repository.git("checkout", "-q", "-b", "theirs");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      repository.write(library, "<h1>Library</h1>\n");
      const tip = repository.commitAt(at(-40), "Their work");
      repository.git("checkout", "-q", "main");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Our work");
      start(s, host, repository);
      expect(repository.attempt("cherry-pick", tip)).toBe(1);
      expect(existsSync(join(repository.root, library))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test(
    "a revert stopped on a conflict counts the file both sides changed",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      repository.write(stylesheet, "body { margin: 1px; }\n");
      repository.write(library, "<h1>Library</h1>\n");
      const change = repository.commitAt(at(-40), "A change to undo");
      repository.write(stylesheet, "body { margin: 2px; }\n");
      repository.commitAt(at(-30), "Later work");
      start(s, host, repository);
      expect(repository.attempt("revert", "--no-edit", change)).toBe(1);
      expect(existsSync(join(repository.root, library))).toBe(false);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet]);
    }),
  );

  test.each([
    ["its usual way", []],
    ["by applying patches", ["--apply"]],
  ])("a rebase stopped on a conflict, run %s, counts the files both sides changed", (_, how) =>
    withScratch((s) => {
      const repository = withBranchToReplay(liveRepository(s));
      start(s, host, repository);
      repository.git("checkout", "-q", "feature");
      expect(repository.attempt("rebase", ...how, "main")).toBe(1);
      expect(readFileSync(join(repository.root, nav), "utf8")).toBe(lines("A", "G"));
      // The page the replayed commit adds came in whole, and is not the session's.
      expect(existsSync(join(repository.root, bank))).toBe(true);
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([stylesheet, nav].sort());
    })(),
  );

  test(
    "a conflict settled by hand in a rebase run by applying patches is not counted once it is continued",
    withScratch((s) => {
      const repository = diverge(liveRepository(s));
      start(s, host, repository);
      expect(repository.attempt("rebase", "--apply", "main")).toBe(1);
      repository.write(stylesheet, "body { margin: 3px; }\n", at(1));
      repository.git("add", "--", stylesheet);
      repository.git("rebase", "--continue");
      // Run this way, git words the commit it made from the session's hand like one it replayed by itself.
      const subjects = repository.git("reflog", "--format=%gs");
      expect(subjects).toContain("rebase (pick): Work from an earlier session");
      expect(subjects).not.toContain("rebase (continue)");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );

  test(
    "a file deleted after the reviewer's images were made does not set the review aside",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(page, "<h1>Patch editor</h1>\n");
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add a page and styles");
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor, reworked</h1>\n", at(1));
      // A deletion leaves no time, so nothing says that it came after the image of minute 2.
      repository.remove(stylesheet);
      review(s, host, repository, { imageMinute: 2, minute: 4 });
      expect(finish(s, host, repository, 5)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed", files: [stylesheet, page] });
    }),
  );

  test(
    "a squash of someone else's branch counts as the session's before it is committed too",
    withScratch((s) => {
      const repository = liveRepository(s);
      const theirs = s.worktree(repository, "their-work");
      theirs.write("src/routes/library/+page.svelte", "<h1>Library</h1>\n");
      theirs.commitAt(at(-30), "Their work");
      repository.write("notes.txt", "ours\n");
      repository.commitAt(at(-20), "Notes");
      start(s, host, repository);
      // Unlike a merge, a squash keeps no record of where the files came from: the next commit is this checkout's.
      repository.git("merge", "-q", "--squash", "their-work");
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual(["src/routes/library/+page.svelte"]);
    }),
  );

  test(
    "a file git stops ignoring during the session counts as new",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write(stylesheet, "body { margin: 0; }\n");
      repository.commitAt(at(-50), "Add styles");
      repository.git("branch", "older");
      repository.write(".gitignore", "public/\n");
      repository.commitAt(at(-40), "Ignore the public folder");
      repository.write("public/report.html", "<p>Report</p>\n", at(-35));
      start(s, host, repository);
      repository.git("checkout", "-q", "older");
      // The starting record lists only files git was not ignoring, so this one has no earlier state to compare
      // with. A hold for it is wrong, and it is bounded to one.
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual(["public/report.html"]);
    }),
  );

  test(
    "an edit inside a submodule is not seen",
    withScratch((s) => {
      const library = s.repository("shared-library");
      library.write("src/widget.svelte", "<p>Widget</p>\n");
      library.commitAt(at(-50), "Add the widget");
      const repository = liveRepository(s);
      repository.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", library.root, "ext/library");
      repository.commitAt(at(-40), "Add the shared library");
      start(s, host, repository);
      writeFileSync(join(repository.root, "ext/library/src/widget.svelte"), "<p>Widget, changed</p>\n");
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
    }),
  );
});

describe.each(hosts)("rounds on %s", (host) => {
  test(
    "a stop with nothing changed ends the round a hold opened, so later work is held afresh",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      // The agent takes the change back instead of having it reviewed.
      repository.remove(page);
      const logged = holdRows(s).length;
      expect(finish(s, host, repository, 3)).toEqual({});
      expect(holdRows(s)).toHaveLength(logged);
      expect(sessionRows(s, host).at(-1)).toMatchObject({ kind: "decision", state: "unchanged", roundEnd: true });
      // New work, in a later turn. Without the round's end this would pass as the hold already used.
      repository.write(page, "<h1>Patch editor, again</h1>\n", at(4));
      blocked(finish(s, host, repository, 5));
      expect(lastHold(s)).toMatchObject({ outcome: "hold-first" });
    }),
  );

  test(
    "a stop with nothing changed and no round open writes nothing",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      expect(finish(s, host, repository, 1)).toEqual({});
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(holdRows(s)).toEqual([]);
      expect(sessionRows(s, host).map((row) => row.kind)).toEqual(["baseline"]);
    }),
  );

  // Root ignores a file's permissions, so there is no way to make the record refuse a row for it.
  test.skipIf(process.getuid?.() === 0)(
    "a hold that cannot be recorded is not made",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const record = join(s.home, "sessions", `${host}-${session}.jsonl`);
      // The record can be read but not added to. A hold that left no trace there could be repeated without end.
      chmodSync(record, 0o444);
      try {
        expect(finish(s, host, repository, 2)).toEqual({});
      } finally {
        chmodSync(record, 0o644);
      }
      expect(lastHold(s)).toMatchObject({ event: "error", outcome: "allow" });
      blocked(finish(s, host, repository, 3));
    }),
  );

  test(
    "a git stopped by a signal has given no answer: the stop is let through, and the error says what it was asked",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      // Taken for a git that failed, this one would say the folder is no checkout, and nothing would be logged.
      const killed = join(s.folder, "killed-git");
      mkdirSync(killed);
      writeFileSync(
        join(killed, "git"),
        `#!/bin/sh\nfor word in "$@"; do\n  if [ "$word" = "rev-parse" ]; then kill -s KILL $$; fi\ndone\nexec '${Bun.which("git")}' "$@"\n`,
        { mode: 0o755 },
      );
      const result = spawnHold(s.home, host, stop(host, session, repository.root), {
        LOUPE_NOW: at(2).toISOString(),
        PATH: `${killed}:${process.env.PATH}`,
      });
      expect(result.output).toEqual({});
      expect(lastHold(s)).toMatchObject({
        event: "error",
        outcome: "allow",
        error: expect.stringContaining("git rev-parse was stopped by SIGKILL"),
      });
      // Nothing was decided, so the same stop is held once git answers again.
      blocked(finish(s, host, repository, 3));
    }),
  );

  test(
    "run from a folder that does not hold ui-verify, the message names the session and no command that is not there",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      // These tests run the hold from its source folder, which holds no compiled ui-verify.
      const message = blocked(finish(s, host, repository, 2));
      expect(message).toContain(
        `Then end your message with Loupe's report line: run the hand-off command the ui-verify skill gives, with --session ${session} added.`,
      );
      expect(message).not.toContain("ui-verify handoff");
      expect(message).toContain('end with "Not reviewed by Loupe:" and the reason');
    }),
  );

  test(
    "a review by a reviewer that opened no image does not count, and the message says so",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      const words = "I could not open the captures.\n\nFindings: 0";
      const transcript =
        host === "claude"
          ? claudeReviewerTranscript(s.folder, [], words)
          : codexReviewerRollout(s.folder, { role: "first-look", task: "loupe_first_look", images: [], report: words });
      run(s, host, subagentStop(host, session, repository.root, { transcript, words }), 2);
      expect(reviewRows(s).at(-1)).toMatchObject({ images: [], imagesFresh: false });
      expect(blocked(finish(s, host, repository, 3))).toContain("opened no image, so its review does not count");
      expect(lastHold(s)).toMatchObject({ state: "never-reviewed", outcome: "hold-first" });
    }),
  );
});

describe.each(hosts)("the baseline on %s", (host) => {
  const baselines = (s: Scratch) => sessionRows(s, host).filter((row) => row.kind === "baseline");

  test(
    "a branch made from the baseline keeps it",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "-b", "patch-editor");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "a detached checkout keeps it",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.git("checkout", "-q", "--detach");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "a move to a branch that does not build on the baseline keeps it, and work done there is the session's",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.git("branch", "older");
      repository.write("notes.md", "Notes\n");
      repository.commitAt(at(-30), "Move main on");
      start(s, host, repository);
      repository.git("checkout", "-q", "older");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      blocked(finish(s, host, repository, 2));
      expect(changedFiles(s)).toEqual([page]);
      expect(baselines(s)).toHaveLength(1);
    }),
  );

  test(
    "a baseline whose commit is gone is replaced",
    withScratch((s) => {
      const repository = liveRepository(s);
      repository.write("notes.md", "Notes\n");
      const lost = repository.commit("A commit that is thrown away");
      start(s, host, repository);
      repository.git("reset", "-q", "--hard", "HEAD~1");
      rmSync(join(repository.root, ".git", "ORIG_HEAD"), { force: true });
      repository.git("reflog", "expire", "--expire=now", "--all");
      repository.git("prune", "--expire=now");
      expect(() => repository.git("cat-file", "-e", `${lost}^{commit}`)).toThrow();
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      expect(finish(s, host, repository, 2)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "no-baseline", outcome: "allow" });
      expect(baselines(s).map((row) => row.source)).toEqual(["startup", "stop"]);
    }),
  );

  test(
    "a git failure lets the stop through, logs it and leaves the baseline alone",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      const tree = repository.git("rev-parse", "HEAD^{tree}");
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      repository.commit("Add the patch editor");
      // The baseline's commit is still there but cannot be read through, and the checkout itself is sound: a new
      // baseline could be taken, and would hide the page.
      const object = join(repository.root, ".git", "objects", tree.slice(0, 2), tree.slice(2));
      const good = readFileSync(object);
      rmSync(object, { force: true });
      try {
        expect(finish(s, host, repository, 2)).toEqual({});
      } finally {
        writeFileSync(object, good);
      }
      expect(lastHold(s)).toMatchObject({ event: "error", outcome: "allow" });
      expect(baselines(s)).toHaveLength(1);
      // Nothing was decided, so the same stop is held once git works again.
      blocked(finish(s, host, repository, 3));
    }),
  );
});

describe("a second refused publish", () => {
  test(
    "a page changed after the first refusal is refused once more, as the last time, and then goes through",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, "claude", repository);
      const path = join(s.folder, "patch-editor.html");
      const attempt = (content: string, minute: number) => {
        writeFileSync(path, content);
        utimesSync(path, at(minute), at(minute));
        const input = publish(session, repository.root, "publish_files", { files: [{ as: "index.html", path }] });
        return run(s, "claude", input, minute + 1);
      };
      const reason = (output: Record<string, unknown>) =>
        String((output.hookSpecificOutput as Record<string, unknown> | undefined)?.permissionDecisionReason);

      expect(reason(attempt("<h1>Patch editor</h1>\n", 1))).toContain("Loupe has not reviewed these pages");
      const second = reason(attempt("<h1>Patch editor, revised</h1>\n", 3));
      expect(second).toContain("This is the last time Loupe refuses this publish");
      expect(second).toContain("patch-editor.html");
      // No reviewer ran between the two attempts, so the message must not speak of an earlier look.
      expect(second).toContain("Loupe has still not reviewed these pages as they are now");
      expect(second).not.toMatch(/last look|once more|new captures/);
      expect(attempt("<h1>Patch editor, revised again</h1>\n", 5)).toEqual({});
      expect(lastHold(s)).toMatchObject({ event: "publish", outcome: "allow", reason: "holds-used" });
    }),
  );
});
