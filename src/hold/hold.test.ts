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
import { setDeadline } from "./git";
import {
  type Host,
  type Repository,
  type Scratch,
  claudeReviewerTranscript,
  codexReviewerRollout,
  configure,
  publish,
  rows,
  runHold,
  scratch,
  sessionStart,
  spawnHold,
  stop,
  subagentStop,
  tinyPng,
} from "./test-support";

const hosts: Host[] = ["claude", "codex"];
const session = "session-a";
const page = "src/routes/patch/+page.svelte";
const stylesheet = "src/app.css";

/** A moment on the one timeline every file time and every run of the hold is placed on. */
const at = (minute: number) => new Date(Date.UTC(2026, 2, 2, 10, minute));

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

/** Has a Loupe reviewer finish at `minute`, having opened one image made at `imageMinute`. */
const review = (
  s: Scratch,
  host: Host,
  repository: Repository,
  times: { imageMinute: number; minute: number },
) => {
  const image = join(s.folder, `capture-${++images}.png`);
  writeFileSync(image, tinyPng);
  utimesSync(image, at(times.imageMinute), at(times.imageMinute));
  const words = "The Patch editor looks right.\n\nFindings: 0";
  const transcript =
    host === "claude"
      ? claudeReviewerTranscript(s.folder, [image], words)
      : codexReviewerRollout(s.folder, { role: "first-look", images: [image], report: words });
  const before = reviewRows(s).length;
  run(s, host, subagentStop(host, session, repository.root, { transcript, words }), times.minute);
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
      expect(message).toContain("handoff");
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

  test(
    "a review saved while git could not be asked where it was still counts",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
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
          opened: () => ({ images: [], unlisted: false }),
          matches: () => true,
        });
      } finally {
        setDeadline(Number.POSITIVE_INFINITY);
      }
      expect(reviewRows(s).at(-1)).toMatchObject({ root: null });
      expect(finish(s, host, repository, 3)).toEqual({});
      expect(lastHold(s)).toMatchObject({ state: "reviewed-unsaved", outcome: "allow" });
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
    "the message names the session in the command that prints the report line",
    withScratch((s) => {
      const repository = liveRepository(s);
      start(s, host, repository);
      repository.write(page, "<h1>Patch editor</h1>\n", at(1));
      expect(blocked(finish(s, host, repository, 2))).toContain(`handoff --session ${session}.`);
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
