import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  claudeReviewerTranscript,
  type Repository,
  rows,
  runHold,
  runVerify,
  type Scratch,
  sessionStart,
  spawnVerify,
  subagentStop,
  tinyPng,
  useScratch,
} from "../hold/test-support";
import { reportLine } from "./handoff";

type Review = NonNullable<Parameters<typeof reportLine>[0]["review"]>;
type ReviewImage = Review["images"][number];

const page = "src/routes/patch/+page.svelte";

// Built from local time parts, because the report line shows the local time.
const reviewedAt = new Date(2026, 11, 23, 14, 2);
const sameDay = new Date(2026, 11, 23, 16, 30);

const image = (index: number, cell?: { page: string; width: number }): ReviewImage => ({
  path: `/tmp/demo-app/captures/${index}.png`,
  mtimeMs: reviewedAt.getTime() - 60_000,
  bytes: tinyPng.length,
  copy: null,
  ...cell,
});

const images = (count: number) => Array.from({ length: count }, (_, index) => image(index));

const review = (more: Partial<Review> = {}): Review => ({
  kind: "review",
  id: "r-41c7",
  at: reviewedAt.toISOString(),
  host: "claude",
  session: "session-one",
  agent: "agent-1",
  reviewer: "first-look",
  relayed: false,
  cwd: "/tmp/demo-app",
  root: "/tmp/demo-app",
  commonDir: "/tmp/demo-app/.git",
  head: null,
  files: {},
  lastChangeMs: reviewedAt.getTime() - 120_000,
  images: images(4),
  unlisted: false,
  imagesFresh: true,
  findings: null,
  words: "Looks fine.",
  transcript: null,
  message: null,
  ...more,
});

const line = (more: Partial<Review> = {}, changedSince: string[] = [], now = sameDay) =>
  reportLine({ review: review(more), changedSince, now });

describe("reportLine", () => {
  test("names the page and the widths when every image has a page", () => {
    const captured = [
      image(0, { page: "Patch editor", width: 1280 }),
      image(1, { page: "Patch editor", width: 375 }),
      image(2, { page: "Patch editor", width: 375 }),
    ];
    expect(line({ images: captured, findings: 6 })).toBe(
      "Loupe r-41c7: Patch editor at 375 and 1280 px, reviewed 14:02, after the last change. 6 findings.",
    );
  });

  test("joins pages in the order first seen and widths in ascending order", () => {
    const captured = [
      image(0, { page: "Patch editor", width: 1280 }),
      image(1, { page: "Patch list", width: 768 }),
      image(2, { page: "Settings", width: 375 }),
      image(3, { page: "Patch editor", width: 375 }),
    ];
    expect(line({ images: captured })).toContain("Patch editor, Patch list and Settings at 375, 768 and 1280 px, reviewed 14:02");
  });

  test("counts the images when one of them has no page", () => {
    const captured = [image(0, { page: "Patch editor", width: 375 }), image(1)];
    const text = line({ images: captured });
    expect(text).toStartWith("Loupe r-41c7: 2 images reviewed 14:02");
    expect(text).not.toContain("Patch editor");
  });

  test("says findings were not counted", () => {
    expect(line()).toBe("Loupe r-41c7: 4 images reviewed 14:02, after the last change. Findings not counted.");
  });

  test("marks a relayed review and writes one image and one finding in the singular", () => {
    expect(line({ relayed: true, images: images(1), findings: 1 })).toBe(
      "Loupe r-41c7 (relayed): 1 image reviewed 14:02, after the last change. 1 finding.",
    );
  });

  test("lists the files changed since the review", () => {
    expect(line({ findings: 6 }, [page, "src/app.css"])).toBe(
      `Loupe r-41c7: 4 images reviewed 14:02. Changed since: ${page}, src/app.css.`,
    );
  });

  test("lists all of six changed files", () => {
    const changed = ["a.css", "b.css", "c.css", "d.css", "e.css", "f.css"];
    const text = line({}, changed);
    for (const file of changed) expect(text).toContain(file);
    expect(text).not.toContain("more");
  });

  test("lists six changed files and counts the rest", () => {
    const changed = ["a.css", "b.css", "c.css", "d.css", "e.css", "f.css", "g.css", "h.css"];
    const text = line({}, changed);
    expect(text).toMatch(/Changed since: a\.css, b\.css, c\.css, d\.css, e\.css,? (and )?f\.css,? and 2 more\.$/);
    expect(text).not.toContain("g.css");
  });

  test("says when every image was made before the last change", () => {
    const stale = "Loupe r-41c7: 4 images reviewed 14:02, all made before the last change.";
    expect(line({ imagesFresh: false })).toBe(stale);
    expect(line({ imagesFresh: false }, [page])).toBe(stale);
  });

  test("makes no claim about the last change when it cannot tell", () => {
    // Nothing had changed when the reviewer finished, or none of its images could be read.
    expect(line({ imagesFresh: null, findings: 6 })).toBe("Loupe r-41c7: 4 images reviewed 14:02. 6 findings.");
  });

  test("does not count images it cannot name", () => {
    // A Codex reviewer whose script found its files as it ran: images were opened, but which is not on record.
    expect(line({ images: [], unlisted: true, imagesFresh: null, findings: 2 })).toBe(
      "Loupe r-41c7: images reviewed 14:02. 2 findings.",
    );
  });

  test("says when the reviewer opened no image", () => {
    const none = "Loupe r-41c7: reviewed 14:02, but the reviewer opened no image.";
    expect(line({ images: [], imagesFresh: false, findings: 0 })).toBe(none);
    expect(line({ images: [], imagesFresh: null, findings: 0 }, [page])).toBe(none);
  });

  test("gives the date of a review from another day", () => {
    const nextDay = new Date(2026, 11, 23, 9, 0);
    const at = new Date(2026, 11, 22, 14, 2).toISOString();
    expect(line({ at }, [], nextDay)).toContain("reviewed 22 Dec 14:02, after the last change.");
  });

  test("says when there is no review", () => {
    expect(reportLine({ review: null, changedSince: [] })).toBe("No review on record.");
  });
});

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

const scratch = useScratch();

const withScratch = (body: (context: Scratch) => void) => () => {
  const context = scratch();
  try {
    body(context);
  } finally {
    context.cleanup();
  }
};

const startSession = (context: Scratch, repository: Repository, session: string) =>
  runHold(context.home, "claude", sessionStart(session, repository.root));

/** Has a first-look reviewer open one fresh capture and report three findings. */
const recordReview = (context: Scratch, repository: Repository, session: string) => {
  const capture = join(context.folder, "patch-editor.png");
  writeFileSync(capture, tinyPng);
  const captured = minutesFromNow(-1);
  utimesSync(capture, captured, captured);
  const words = "The toolbar is crowded.\n\nFindings: 3";
  const transcript = claudeReviewerTranscript(context.folder, [capture], words);
  runHold(context.home, "claude", subagentStop("claude", session, repository.root, { transcript, words }));
  const saved = rows(context.home, "reviews.jsonl").filter((row) => row.kind === "review");
  expect(saved.length).toBeGreaterThan(0);
};

/** A repository in which `session` edited the patch page and had it reviewed. */
const reviewedRepository = (context: Scratch, session = "session-one") => {
  const repository = context.repository("demo-app");
  startSession(context, repository, session);
  repository.write(page, "<h1>Patch editor</h1>\n", minutesFromNow(-2));
  recordReview(context, repository, session);
  return repository;
};

/** Has a later reviewer of `session` finish, having opened `captures`. */
const laterReview = (context: Scratch, repository: Repository, session: string, captures: string[]) => {
  const words = "Nothing to add.\n\nFindings: 0";
  const transcript = claudeReviewerTranscript(context.folder, captures, words);
  const before = rows(context.home, "reviews.jsonl").length;
  runHold(context.home, "claude", subagentStop("claude", session, repository.root, { transcript, words }));
  expect(rows(context.home, "reviews.jsonl").length).toBeGreaterThan(before);
};

/** A capture made a minute ago, after the work it shows. */
const freshCapture = (context: Scratch, name: string) => {
  const capture = join(context.folder, name);
  writeFileSync(capture, tinyPng);
  utimesSync(capture, minutesFromNow(-1), minutesFromNow(-1));
  return capture;
};

/** A capture made an hour ago, before the work it is said to show. */
const oldCapture = (context: Scratch) => {
  const capture = join(context.folder, "old-capture.png");
  writeFileSync(capture, tinyPng);
  utimesSync(capture, minutesFromNow(-60), minutesFromNow(-60));
  return capture;
};

const handoff = (context: Scratch, cwd: string, env: Record<string, string> = {}, args: string[] = []) => {
  const run = runVerify(context.home, cwd, ["handoff", ...args], env);
  expect(run.status).toBe(0);
  return run.stdout.trim();
};

const afterTheLastChange =
  /^Loupe r-[0-9a-f]{4,}: 1 image reviewed \d\d:\d\d, after the last change\. 3 findings\.$/;

describe("ui-verify handoff", () => {
  test(
    "says there is no review and hints at what to write instead",
    withScratch((context) => {
      const repository = context.repository("demo-app");
      const run = runVerify(context.home, repository.root, ["handoff"]);
      expect(run.status).toBe(0);
      expect(run.stdout.trim()).toBe("No review on record.");
      expect(run.stderr).toContain("Not reviewed by Loupe:");
    }),
  );

  test(
    "reports a review with nothing changed since",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(afterTheLastChange);
    }),
  );

  test(
    "names the file changed since the review",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      repository.write(page, "<h1>Patch editor, renamed</h1>\n");
      const text = handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" });
      expect(text).toStartWith("Loupe r-");
      expect(text).toContain(`Changed since: ${page}.`);
    }),
  );

  test(
    "measures changes from the reviewing session's baseline, whoever asks",
    withScratch((context) => {
      const repository = context.repository("demo-app");
      repository.write("src/app.css", "body { margin: 0; }\n", minutesFromNow(-10));
      startSession(context, repository, "session-one");
      repository.write(page, "<h1>Patch editor</h1>\n", minutesFromNow(-2));
      recordReview(context, repository, "session-one");
      // Newer than the review but unchanged since the baseline, so it is not a change.
      repository.touch("src/app.css", minutesFromNow(60));

      const root = repository.root;
      expect(handoff(context, root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(afterTheLastChange);
      expect(handoff(context, root, { CODEX_THREAD_ID: "session-one" })).toMatch(afterTheLastChange);
      expect(handoff(context, root, {}, ["--session", "session-one"])).toMatch(afterTheLastChange);
      expect(handoff(context, root)).toMatch(afterTheLastChange);
      expect(handoff(context, root, { CLAUDE_CODE_SESSION_ID: "session-unknown" })).toMatch(afterTheLastChange);
    }),
  );

  test(
    "another session that began after a later edit still reads that edit as a change",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      repository.write(page, "<h1>Patch editor, renamed</h1>\n");
      repository.commit("Rename the patch editor");
      // This session's own baseline is taken after the edit, so by its own measure nothing has changed.
      startSession(context, repository, "session-two");
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-two" })).toContain(
        `Changed since: ${page}.`,
      );
    }),
  );

  test(
    "a reviewed file put back as it was before the session reads as changed",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      // The page did not exist when the session began. Gone again, it is as the baseline has it, and not as reviewed.
      repository.remove(page);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toContain(
        `Changed since: ${page}.`,
      );
    }),
  );

  test(
    "with the reviewing session's baseline gone, it looks at what differs from HEAD and claims nothing more",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      rmSync(join(context.home, "sessions"), { recursive: true });
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(
        /^Loupe r-[0-9a-f]{4,}: 1 image reviewed \d\d:\d\d\. 3 findings\.$/,
      );
      repository.write("src/app.css", "body { margin: 0; }\n", minutesFromNow(60));
      expect(handoff(context, repository.root)).toContain("Changed since: src/app.css.");
    }),
  );

  test(
    "reports the review that covers the files when a later reviewer opened no image",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      laterReview(context, repository, "session-one", []);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(afterTheLastChange);
      // The session whose reviewer was here last is looked back through for an asker that names no session.
      expect(handoff(context, repository.root)).toMatch(afterTheLastChange);
    }),
  );

  test(
    "reports the newest of two reviews that cover the files",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      laterReview(context, repository, "session-one", [freshCapture(context, "second-look.png")]);
      laterReview(context, repository, "session-one", []);
      // The first review counted three findings and the second none.
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(
        /^Loupe r-[0-9a-f]{4,}: 1 image reviewed \d\d:\d\d, after the last change\. 0 findings\.$/,
      );
    }),
  );

  test(
    "reports the review that covers the files when a later reviewer was shown an older capture",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      laterReview(context, repository, "session-one", [oldCapture(context)]);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(afterTheLastChange);
    }),
  );

  test(
    "reports the newest review when no review covers the files",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      repository.write(page, "<h1>Patch editor, renamed</h1>\n");
      laterReview(context, repository, "session-one", []);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(
        /^Loupe r-[0-9a-f]{4,}: reviewed \d\d:\d\d, but the reviewer opened no image\.$/,
      );
    }),
  );

  test(
    "reports another session's earlier review that covers the files, whoever asks",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      // A second session begins with the work in place, and its reviewer opens no image.
      startSession(context, repository, "session-two");
      laterReview(context, repository, "session-two", []);
      // The earlier review is measured from its own session's starting record, so it keeps what it can show.
      const askers: Record<string, string>[] = [
        { CLAUDE_CODE_SESSION_ID: "session-one" },
        { CLAUDE_CODE_SESSION_ID: "session-two" },
        {},
      ];
      for (const env of askers) expect(handoff(context, repository.root, env)).toMatch(afterTheLastChange);
    }),
  );

  test(
    "looks back through the last three sessions that had a reviewer here, and further only for a session it is given",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      for (const later of ["session-two", "session-three"]) {
        startSession(context, repository, later);
        laterReview(context, repository, later, []);
      }
      // The review that covers the files is the third session back.
      expect(handoff(context, repository.root)).toMatch(afterTheLastChange);
      startSession(context, repository, "session-four");
      laterReview(context, repository, "session-four", []);
      // Now it is the fourth, which is looked at only for an asker that names it.
      expect(handoff(context, repository.root)).toMatch(/, but the reviewer opened no image\.$/);
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-one" })).toMatch(afterTheLastChange);
    }),
  );

  test(
    "an earlier review that covers the files claims nothing about the last change once its own starting record is gone",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      startSession(context, repository, "session-two");
      laterReview(context, repository, "session-two", []);
      rmSync(join(context.home, "sessions", "claude-session-one.jsonl"));
      // Measured from the asking session's record, a change the reviewing session made and committed could go unseen.
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-two" })).toMatch(
        /^Loupe r-[0-9a-f]{4,}: 1 image reviewed \d\d:\d\d\. 3 findings\.$/,
      );
    }),
  );

  test(
    "with the reviewing session's starting record gone, a change the asking session committed is still named",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      startSession(context, repository, "session-two");
      rmSync(join(context.home, "sessions", "claude-session-one.jsonl"));
      repository.write("src/app.css", "body { margin: 0; }\n", minutesFromNow(60));
      // Committed, it no longer differs from HEAD, and only the asking session's record shows it as a change.
      repository.commitAt(minutesFromNow(1), "Add the patch editor and its styles");
      expect(handoff(context, repository.root, { CLAUDE_CODE_SESSION_ID: "session-two" })).toContain(
        "Changed since: src/app.css.",
      );
    }),
  );

  test(
    "says how to save a reviewer's answer without naming a command that is not on the path",
    withScratch((context) => {
      const repository = context.repository("demo-app");
      const run = runVerify(context.home, repository.root, ["handoff"]);
      expect(run.stderr).toContain("review --import <file> --image <path>");
      expect(run.stderr).not.toMatch(/(?:^|[\s:])ui-verify review/);
    }),
  );

  test(
    "does not use a review from a different checkout",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      const worktree = context.worktree(repository, "demo-app-patch-list");
      const other = context.repository("demo-app-other");
      expect(handoff(context, worktree.root)).toBe("No review on record.");
      expect(handoff(context, other.root)).toBe("No review on record.");
    }),
  );

  test(
    "gives the same line from a subfolder of the checkout",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      const env = { CLAUDE_CODE_SESSION_ID: "session-one" };
      const fromRoot = handoff(context, repository.root, env);
      expect(fromRoot).toMatch(afterTheLastChange);
      expect(handoff(context, join(repository.root, "src", "routes"), env)).toBe(fromRoot);
    }),
  );
});

/** The smallest record folder `check` accepts: one capture, ready once it has a verdict. */
const recordFolder = (context: Scratch, checkout: string, judged: boolean) => {
  const folder = join(context.folder, "record");
  const id = "patch-editor@375-light";
  const capture = join("captures", `${id}.png`);
  mkdirSync(join(folder, "captures"), { recursive: true });
  writeFileSync(join(folder, capture), tinyPng);
  const record = {
    tool: "ui-verify",
    createdAt: new Date().toISOString(),
    commit: null,
    checkout,
    base: null,
    environment: {
      platform: "test",
      architecture: "test",
      runtime: "test",
      browser: "none",
      origins: [],
      listeners: {},
    },
    tier: "quick",
    cells: [
      {
        id,
        page: "patch-editor",
        url: "file:///demo-app/patch.html",
        width: 375,
        theme: "light",
        capture,
        sha256: createHash("sha256").update(tinyPng).digest("hex"),
        status: null,
        blank: false,
        pageErrors: [],
        unsettled: false,
      },
    ],
    probes: [],
    weakenedChecks: null,
    notVerified: [],
  };
  writeFileSync(join(folder, "record.json"), JSON.stringify(record));
  const verdicts = judged ? { [id]: { result: "ok", note: "Toolbar fits.", at: new Date().toISOString() } } : {};
  writeFileSync(join(folder, "ledger.json"), JSON.stringify({ verdicts, references: [] }));
  return folder;
};

const lastLine = (output: string) => output.trimEnd().split("\n").at(-1);

describe("ui-verify handoff as a command", () => {
  // The tests above call the command's function. This one starts the real command, to cover the way in.
  test(
    "prints the same line as a new process, with the session read from the environment",
    withScratch((context) => {
      const repository = reviewedRepository(context);
      const env = { CLAUDE_CODE_SESSION_ID: "session-one" };
      const run = spawnVerify(context.home, repository.root, ["handoff"], env);
      expect(run.status).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout.trim()).toBe(handoff(context, repository.root, env));
      expect(run.stdout.trim()).toMatch(afterTheLastChange);
    }),
  );
});

describe("ui-verify check", () => {
  const check = (context: Scratch, repository: Repository, judged: boolean) =>
    runVerify(context.home, repository.root, ["check", "--record", recordFolder(context, repository.root, judged)]);

  for (const [state, judged, status] of [
    ["a ready", true, 0],
    ["an unready", false, 1],
  ] as const) {
    test(
      `ends the report of ${state} record with the report line and exits ${status}`,
      withScratch((context) => {
        const repository = reviewedRepository(context);
        const run = check(context, repository, judged);
        const expected = handoff(context, repository.root);
        expect(expected).toMatch(afterTheLastChange);
        expect(run.stdout).toContain("# UI verification:");
        expect(lastLine(run.stdout)).toBe(expected);
        expect(run.status).toBe(status);
      }),
    );

    test(
      `exits ${status} for ${state} record with no review on record`,
      withScratch((context) => {
        const repository = context.repository("demo-app");
        const run = check(context, repository, judged);
        expect(lastLine(run.stdout)).toBe("No review on record.");
        expect(run.status).toBe(status);
      }),
    );
  }
});
