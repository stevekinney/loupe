import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  claudeReviewerTranscript,
  codexReviewerRollout,
  rows,
  runHold,
  runVerify,
  sessionStart,
  spawnVerify,
  subagentStop,
  tinyPng,
  useScratch,
  type Host,
  type Repository,
  type Scratch,
} from "../hold/test-support";

type Image = { path: string; mtimeMs: number | null; bytes: number | null; copy: string | null; page?: string; width?: number };
type Row = {
  kind: "finished" | "review";
  id: string;
  at: string;
  host: Host;
  session: string;
  agent: string | null;
  reviewer: string;
  model: string | null;
  effort: string | null;
  relayed: boolean;
  cwd: string;
  root: string | null;
  commonDir: string | null;
  head: string | null;
  files: Record<string, string>;
  lastChangeMs: number | null;
  images: Image[];
  unlisted: boolean;
  imagesFresh: boolean | null;
  findings: number | null;
  words: string;
};

const page = "src/routes/patch/+page.svelte";
const day = 24 * 60 * 60 * 1000;
// Whole seconds, so a modification time reads back exactly.
const base = Math.floor(Date.now() / 1000) * 1000;
const minutes = (count: number) => new Date(base + count * 60_000);
const now = minutes(0);
const beforeChange = minutes(-30);
const changedAt = minutes(-20);
const afterChange = minutes(-10);

const scratch = useScratch();
let work: Scratch;
let repository: Repository;

beforeEach(() => {
  work = scratch();
  repository = work.repository("demo-app");
  repository.write(page, "<h1>Patch editor</h1>\n", minutes(-60));
  repository.commit("Add the Patch editor");
});
afterEach(() => {
  work.cleanup();
});

const file = (path: string, content: string | Buffer, at?: Date) => {
  const full = join(work.folder, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  if (at) utimesSync(full, at, at);
  return full;
};

const image = (name: string, at = afterChange) => file(name, tinyPng, at);

const startSession = (session: string, host: Host = "claude") => {
  const result = runHold(work.home, host, sessionStart(session, repository.root));
  expect(result.output).toEqual({});
};

/** Changes the Patch editor after the session started, at a known time. */
const change = () => repository.write(page, "<h1>Patch editor</h1>\n<p>Ready</p>\n", changedAt);

type Finish = {
  host?: Host;
  session?: string;
  images?: string[];
  words?: string;
  agentType?: string;
  role?: "first-look" | "ui-reviewer" | null;
  task?: string;
  reads?: "first-look" | "ui-reviewer";
  scripts?: string[];
  views?: "shown" | "failed" | "text" | "huge" | "none";
  at?: Date;
  ran?: { model?: string; effort?: string };
};

/** Runs the SubagentStop hook for a subagent that opened `images` and answered `words`. */
const finish = ({
  host = "claude",
  session = "session-1",
  images = [],
  words = "Findings: 0",
  agentType,
  role = "first-look",
  task,
  reads,
  scripts,
  views,
  at = now,
  ran,
}: Finish = {}) => {
  const transcript =
    host === "claude"
      ? claudeReviewerTranscript(work.folder, images, words, ran)
      : codexReviewerRollout(work.folder, { role, images, report: words, task, reads, scripts, views, ran });
  const result = runHold(
    work.home,
    host,
    subagentStop(host, session, repository.root, { agentType, transcript, words }),
    { LOUPE_NOW: at.toISOString() },
  );
  expect(result.status).toBe(0);
  expect(result.output).toEqual({});
  return result;
};

const saved = () => rows<Row>(work.home, "reviews.jsonl");

const reviews = () => saved().filter((row) => row.kind === "review");

const newestReview = () => {
  const review = reviews().at(-1);
  if (!review) throw new Error("no review row was saved");
  return review;
};

const copies = (id: string) => {
  const folder = join(work.home, "reviews", id);
  return existsSync(folder) ? readdirSync(folder).sort() : [];
};

const expectNothingSaved = () => {
  expect(saved()).toEqual([]);
  expect(existsSync(join(work.home, "reviews"))).toBe(false);
};

describe("what a reviewer's stop saves", () => {
  test("writes the finished marker before the review row, and both share an id", () => {
    startSession("session-1");
    change();
    finish({ images: [image("home.png")] });
    const [finished, review, ...more] = saved();
    expect(more).toEqual([]);
    expect(finished?.kind).toBe("finished");
    expect(review?.kind).toBe("review");
    expect(review?.id).toMatch(/^r-[0-9a-f]{4,}$/);
    expect(finished?.id).toBe(review?.id ?? "");
    for (const row of [finished, review]) {
      expect(row).toMatchObject({
        host: "claude",
        session: "session-1",
        reviewer: "first-look",
        cwd: repository.root,
        root: repository.root,
      });
      expect(Date.parse(row?.at ?? "")).toBe(now.getTime());
    }
  });

  test("holds the reviewer's words and the checkout it looked at", () => {
    startSession("session-1");
    change();
    const words = "The Save button overlaps the list.\n\nFindings: 1";
    finish({ images: [image("home.png")], words, agentType: "loupe:ui-reviewer" });
    const review = newestReview();
    expect(review.words).toBe(words);
    expect(review.reviewer).toBe("ui-reviewer");
    expect(review.relayed).toBe(false);
    expect(review.head).toBe(repository.git("rev-parse", "HEAD"));
    expect(realpathSync(review.commonDir ?? "")).toBe(realpathSync(join(repository.root, ".git")));
  });

  test("holds the model and effort the reviewer ran on, on each host", () => {
    for (const host of ["claude", "codex"] as const) {
      startSession(`session-${host}`, host);
      const ran = { model: `${host}-model`, effort: "high" };
      finish({ host, session: `session-${host}`, images: [image("home.png")], ran });
      expect(newestReview()).toMatchObject({ host, ...ran });
    }
  });

  test("lists the images in the order opened, without repeats, with modification time and size", () => {
    startSession("session-1");
    change();
    const second = image("second.png", minutes(-8));
    const first = image("first.png", minutes(-9));
    finish({ images: [second, first, second] });
    const { images } = newestReview();
    expect(images.map((entry) => entry.path)).toEqual([second, first]);
    for (const entry of images) {
      expect(entry.mtimeMs).toBeCloseTo(statSync(entry.path).mtimeMs, -1);
      expect(entry.bytes).toBe(tinyPng.length);
    }
  });

  test("records the blob id of each changed interface file and no other file", () => {
    startSession("session-1");
    change();
    repository.write("src/app.css", "body { margin: 0; }\n", minutes(-15));
    repository.write("notes.md", "Not an interface file.\n", minutes(-5));
    finish({ images: [image("home.png")] });
    const review = newestReview();
    expect(review.files).toEqual({
      [page]: repository.git("hash-object", page),
      "src/app.css": repository.git("hash-object", "src/app.css"),
    });
    expect(review.lastChangeMs).toBeCloseTo(minutes(-15).getTime(), -1);
  });

  test("records a changed file that was deleted as a dash", () => {
    startSession("session-1");
    repository.remove(page);
    finish({ images: [image("home.png")] });
    expect(newestReview().files).toEqual({ [page]: "-" });
  });
});

describe("whether the images are newer than the last change", () => {
  test("is true when any opened image was made after it", () => {
    startSession("session-1");
    change();
    finish({ images: [image("old.png", beforeChange), image("new.png", afterChange)] });
    expect(newestReview().imagesFresh).toBe(true);
  });

  test("is false when every opened image was made before it", () => {
    startSession("session-1");
    change();
    finish({ images: [image("old.png", beforeChange)] });
    expect(newestReview().imagesFresh).toBe(false);
  });

  test("is false when the newest image was made at the very moment of it", () => {
    startSession("session-1");
    change();
    finish({ images: [image("at-once.png", changedAt)] });
    expect(newestReview().imagesFresh).toBe(false);
  });

  test("is false when a changed file was written again, unchanged, after the capture, as git stash and pop do", () => {
    startSession("session-1");
    change();
    const captured = image("new.png", afterChange);
    repository.write(page, "<h1>Patch editor</h1>\n<p>Ready</p>\n", minutes(-5));
    finish({ images: [captured] });
    expect(newestReview()).toMatchObject({ lastChangeMs: minutes(-5).getTime(), imagesFresh: false });
  });

  test("is null when a changed file was renamed, which leaves no time at its old name", () => {
    startSession("session-1");
    const moved = "src/routes/patch-editor/+page.svelte";
    mkdirSync(dirname(join(repository.root, moved)), { recursive: true });
    renameSync(join(repository.root, page), join(repository.root, moved));
    finish({ images: [image("new.png", afterChange)] });
    const review = newestReview();
    expect(Object.keys(review.files).sort()).toEqual([moved, page].sort());
    // The file kept the time it had before the session, so the rename itself is not dated.
    expect(review).toMatchObject({ lastChangeMs: minutes(-60).getTime(), imagesFresh: null });
  });

  test("is true for a file copied into place after the capture with its older time kept, which is a known limit", () => {
    startSession("session-1");
    const captured = image("new.png", afterChange);
    const kept = file("kept/+page.svelte", "<h1>Patch editor</h1>\n<p>Copied</p>\n", beforeChange);
    // As `cp -p` does: the copy is made after the capture and carries a time from before it.
    copyFileSync(kept, join(repository.root, page));
    utimesSync(join(repository.root, page), beforeChange, beforeChange);
    finish({ images: [captured] });
    expect(newestReview()).toMatchObject({ lastChangeMs: beforeChange.getTime(), imagesFresh: true });
  });

  test("is false when no image was opened", () => {
    startSession("session-1");
    change();
    finish({ images: [] });
    expect(newestReview().imagesFresh).toBe(false);
  });

  test("is false when no image was opened and the only change is a deleted file", () => {
    startSession("session-1");
    repository.remove(page);
    finish({ images: [] });
    // A deleted file has no time to compare with, and a reviewer that looked at nothing still saw nothing.
    expect(newestReview()).toMatchObject({ lastChangeMs: null, imagesFresh: false });
  });

  test("is null when no interface file changed", () => {
    startSession("session-1");
    finish({ images: [image("home.png")] });
    const review = newestReview();
    expect(review.lastChangeMs).toBeNull();
    expect(review.imagesFresh).toBeNull();
  });

  test("is null when no opened image can be read", () => {
    startSession("session-1");
    change();
    finish({ images: [join(work.folder, "gone.png")] });
    expect(newestReview().imagesFresh).toBeNull();
  });

  test("is null when a changed file was deleted, though the images are newer than the other changes", () => {
    startSession("session-1");
    repository.write("src/app.css", "body { margin: 0; }\n", changedAt);
    repository.remove(page);
    finish({ images: [image("new.png", afterChange)] });
    // A deletion leaves no time on disk, so it may be the last change, made after the capture.
    expect(newestReview()).toMatchObject({ lastChangeMs: changedAt.getTime(), imagesFresh: null });
  });

  test("is still false when every image is older than a change that has a time, though another file was deleted", () => {
    startSession("session-1");
    repository.write("src/app.css", "body { margin: 0; }\n", changedAt);
    repository.remove(page);
    finish({ images: [image("old.png", beforeChange)] });
    expect(newestReview().imagesFresh).toBe(false);
  });
});

describe("the image copies", () => {
  test("are kept under the review's id and survive the originals being deleted", () => {
    startSession("session-1");
    change();
    const originals = [image("wide/home.png"), image("narrow/home.png"), image("list.png")];
    finish({ images: originals });
    const review = newestReview();
    for (const original of originals) rmSync(original);
    const names = copies(review.id);
    expect(names).toHaveLength(3);
    for (const name of names) expect(name).toMatch(/^\d{2}-/);
    expect(names.map((name) => name.slice(3))).toEqual(["home.png", "home.png", "list.png"]);
    for (const name of names) {
      expect(readFileSync(join(work.home, "reviews", review.id, name)).equals(tinyPng)).toBe(true);
    }
    expect(review.images.map((entry) => basename(entry.copy ?? ""))).toEqual(names);
  });

  test("older than 30 days are deleted, except in a folder that holds .keep", () => {
    startSession("session-1");
    change();
    const old = new Date(base - 40 * day);
    const reviewAt = (name: string, at: Date) => {
      finish({ images: [image(name, at)], at });
      const { id } = newestReview();
      const folder = join(work.home, "reviews", id);
      expect(copies(id)).toHaveLength(1);
      return { id, folder };
    };
    const expired = reviewAt("expired.png", old);
    const kept = reviewAt("kept.png", old);
    writeFileSync(join(kept.folder, ".keep"), "");
    for (const { folder } of [expired, kept]) {
      for (const name of readdirSync(folder)) utimesSync(join(folder, name), old, old);
      utimesSync(folder, old, old);
    }
    const recent = reviewAt("recent.png", new Date(base - day));
    // Two days ahead, so a once-a-day limit set by the runs above has passed.
    finish({ images: [image("today.png")], at: new Date(base + 2 * day) });
    const images = (id: string) => copies(id).filter((name) => name.endsWith(".png"));
    expect(images(expired.id)).toEqual([]);
    expect(images(kept.id)).toHaveLength(1);
    expect(images(recent.id)).toHaveLength(1);
    expect(images(newestReview().id)).toHaveLength(1);
  });
});

describe("captures and findings", () => {
  test("an image from a Loupe capture folder gets its page and width, a slice included", () => {
    startSession("session-1");
    change();
    const whole = image("run/captures/patch@375-light.png");
    const slice = image("run/captures/patch@1280-light.slice-02.png");
    const elsewhere = image("elsewhere.png");
    file(
      "run/record.json",
      JSON.stringify({
        cells: [
          { id: "patch@375-light", page: "Patch editor", width: 375, capture: "captures/patch@375-light.png" },
          {
            id: "patch@1280-light",
            page: "Patch editor",
            width: 1280,
            capture: "captures/patch@1280-light.png",
            slices: [
              { capture: "captures/patch@1280-light.slice-01.png" },
              { capture: "captures/patch@1280-light.slice-02.png" },
            ],
          },
        ],
      }),
    );
    finish({ images: [whole, slice, elsewhere] });
    const [first, second, third] = newestReview().images;
    expect(first).toMatchObject({ path: whole, page: "Patch editor", width: 375 });
    expect(second).toMatchObject({ path: slice, page: "Patch editor", width: 1280 });
    expect(third?.path).toBe(elsewhere);
    expect(third?.page).toBeUndefined();
    expect(third?.width).toBeUndefined();
  });

  test("reads the number of findings from the last line, and null without one", () => {
    startSession("session-1");
    change();
    finish({ words: "Two things overlap.\n\n**Findings: 6**." });
    expect(newestReview().findings).toBe(6);
    finish({ words: "Two things overlap." });
    expect(newestReview().findings).toBeNull();
  });
});

describe("which subagents are reviewers", () => {
  test("a Claude Code subagent of any other type writes nothing", () => {
    startSession("session-1");
    change();
    finish({ images: [image("home.png")], agentType: "general-purpose" });
    expectNothingSaved();
  });

  test("a Codex subagent whose rollout names no Loupe role file writes nothing", () => {
    startSession("session-1", "codex");
    change();
    finish({ host: "codex", images: [image("home.png")], role: null });
    expectNothingSaved();
  });

  test("a Codex subagent whose rollout names the ui-reviewer role file is saved as that reviewer", () => {
    startSession("session-1", "codex");
    change();
    const capture = image("home.png");
    finish({ host: "codex", images: [capture], role: "ui-reviewer", words: "Findings: 2" });
    expect(saved().map((row) => [row.kind, row.reviewer, row.host])).toEqual([
      ["finished", "ui-reviewer", "codex"],
      ["review", "ui-reviewer", "codex"],
    ]);
    const review = newestReview();
    expect(review.images.map((entry) => entry.path)).toEqual([capture]);
    expect(review.findings).toBe(2);
    expect(review.files).toEqual({ [page]: repository.git("hash-object", page) });
    expect(copies(review.id)).toHaveLength(1);
  });

  // The desktop app encrypts the message a parent sends its subagent, so the role file in it cannot be read.
  test("a Codex subagent named for the reviewer is saved, though its message names no role file", () => {
    startSession("session-1", "codex");
    change();
    finish({ host: "codex", images: [image("home.png")], role: null, task: "loupe_first_look", words: "Findings: 1" });
    expect(newestReview()).toMatchObject({ reviewer: "first-look", host: "codex", findings: 1, imagesFresh: true });
  });

  test("a Codex subagent that read the role file itself and opened images is saved", () => {
    startSession("session-1", "codex");
    change();
    finish({ host: "codex", images: [image("home.png")], role: null, task: "visual_review", reads: "ui-reviewer" });
    expect(newestReview()).toMatchObject({ reviewer: "ui-reviewer", host: "codex", imagesFresh: true });
  });

  test("a Codex subagent whose message names the role file and opened no image writes nothing", () => {
    startSession("session-1", "codex");
    change();
    // An agent asked to edit a role file is told its path, just as a reviewer is.
    finish({ host: "codex", images: [], role: "first-look", task: "tighten_the_wording" });
    expectNothingSaved();
  });

  test("a Codex subagent whose task only begins like a reviewer's name writes nothing", () => {
    startSession("session-1", "codex");
    change();
    finish({ host: "codex", images: [], role: null, task: "loupe_first_look_fix" });
    expectNothingSaved();
  });

  test("a Codex subagent that read the role file and opened no image writes nothing", () => {
    startSession("session-1", "codex");
    change();
    // An agent at work on Loupe itself reads the reviewers' role files too.
    finish({ host: "codex", images: [], role: null, task: "loupe_discovery", reads: "ui-reviewer" });
    expectNothingSaved();
  });

  test("a Codex reviewer whose script finds its images as it runs is saved as having opened images it cannot name", () => {
    startSession("session-1", "codex");
    change();
    const script =
      'const names = (await tools.exec_command({ cmd: "ls captures" })).output.trim().split("\\n");\nfor (const name of names) await tools.view_image({ path: "captures/" + name });';
    finish({ host: "codex", images: [], scripts: [script] });
    // Unknown, not stale: the reviewer did look at something, and the record cannot say it was old.
    expect(newestReview()).toMatchObject({ images: [], unlisted: true, imagesFresh: null });
  });

  test("a Codex subagent whose command only names view_image, and was shown no image, writes nothing", () => {
    startSession("session-1", "codex");
    change();
    // An agent at work on Loupe reads the role file and searches for the tool's name. It reviewed nothing.
    const search = 'const found = await tools.exec_command({ cmd: "grep -rn view_image src" });\ntext(found.output);';
    finish({ host: "codex", images: [], role: null, task: "loupe_discovery", reads: "first-look", scripts: [search] });
    expectNothingSaved();
  });

  test("a Codex reviewer whose every image failed to open is saved as having opened none", () => {
    startSession("session-1", "codex");
    change();
    finish({ host: "codex", task: "loupe_first_look", images: [image("home.png")], views: "failed" });
    expect(newestReview()).toMatchObject({ images: [], unlisted: false, imagesFresh: false });
  });

  test.each(["huge", "none"] as const)(
    "a Codex reviewer's image counts when the answer to its call is %s",
    (views) => {
      startSession("session-1", "codex");
      change();
      const opened = image("home.png");
      // An answer too long to read holds the image itself, and a missing one says nothing against the call.
      finish({ host: "codex", images: [opened], views });
      expect(newestReview()).toMatchObject({ images: [{ path: opened }], imagesFresh: true });
    },
  );

  test("a reviewer's stop with no baseline saves the review against the files that differ from the commit", () => {
    change();
    finish({ images: [image("home.png")] });
    // With no record of where the session began, what is uncommitted is the best account of what was reviewed.
    const review = newestReview();
    expect(review.files).toEqual({ [page]: repository.git("hash-object", page) });
    expect(review.lastChangeMs).toBeCloseTo(changedAt.getTime(), -1);
    // Nothing says what was committed since the session began, so the capture cannot be shown to follow the
    // last change.
    expect(review.imagesFresh).toBeNull();
    const baselines = rows<{ kind: string; root: string; source: string }>(
      work.home,
      join("sessions", "claude-session-1.jsonl"),
    ).filter((row) => row.kind === "baseline");
    expect(baselines).toHaveLength(1);
    expect(baselines[0]).toMatchObject({ root: repository.root, source: "review" });
  });
});

describe("ui-verify review --import with no baseline", () => {
  test("says when its capture is older than a change that is not committed", () => {
    change();
    const result = runVerify(
      work.home,
      repository.root,
      ["review", "--import", file("report.md", "Findings: 1\n"), "--image", image("old.png", beforeChange), "--session", "session-9", "--host", "claude"],
      { LOUPE_NOW: now.toISOString() },
    );
    expect(result.status).toBe(0);
    expect(newestReview()).toMatchObject({ imagesFresh: false, files: { [page]: repository.git("hash-object", page) } });
    expect(result.stdout).toContain("all made before the last change");
  });

  test("makes no claim for a capture that a committed change has outdated", () => {
    // The capture is older than a change that has since been committed, and newer than one that has not.
    const capture = image("capture.png", minutes(-30));
    change();
    repository.commit("Change the Patch editor");
    repository.write("src/app.css", "body { margin: 0; }\n", minutes(-40));
    const result = runVerify(
      work.home,
      repository.root,
      ["review", "--import", file("report.md", "Findings: 1\n"), "--image", capture, "--session", "session-9", "--host", "claude"],
      { LOUPE_NOW: now.toISOString() },
    );
    expect(result.status).toBe(0);
    expect(newestReview()).toMatchObject({ files: { "src/app.css": repository.git("hash-object", "src/app.css") }, imagesFresh: null });
    expect(result.stdout).not.toContain("after the last change");
    expect(result.stdout.trim()).toMatch(/^Loupe r-[0-9a-f]{4,} \(relayed\): 1 image reviewed \d\d:\d\d\. 1 finding\.$/);
  });
});

describe("ui-verify review --import", () => {
  const importReview = (args: string[], input?: string) =>
    runVerify(
      work.home,
      repository.root,
      ["review", "--import", ...args, "--session", "session-1", "--host", "claude"],
      { LOUPE_NOW: now.toISOString() },
      input,
    );

  beforeEach(() => {
    startSession("session-1");
    change();
  });

  test("saves the same shape marked relayed, with the images from --image, and prints the report line", () => {
    const first = image("first.png");
    const second = image("second.png");
    const words = `The list is clipped. I also saw ${image("mentioned.png")} in the folder.\n\nFindings: 1\n`;
    const result = importReview([file("report.md", words), "--image", first, "--image", second]);
    expect(result.status).toBe(0);
    const [finished, review, ...more] = saved();
    expect(more).toEqual([]);
    expect(finished?.kind).toBe("finished");
    expect(review?.kind).toBe("review");
    expect(finished?.id).toBe(review?.id ?? "");
    expect(review).toMatchObject({
      relayed: true,
      reviewer: "first-look",
      host: "claude",
      session: "session-1",
      root: repository.root,
      words,
      findings: 1,
      imagesFresh: true,
      files: { [page]: repository.git("hash-object", page) },
    });
    expect(review?.images.map((entry) => entry.path)).toEqual([first, second]);
    expect(copies(review?.id ?? "")).toHaveLength(2);
    expect(result.stdout.trim()).toMatch(
      new RegExp(
        `^Loupe ${review?.id} \\(relayed\\): 2 images reviewed \\d\\d:\\d\\d, after the last change\\. 1 finding\\.$`,
      ),
    );
  });

  test("saves the model and effort the agent names, and null for the ones it leaves out", () => {
    const report = file("report.md", "Findings: 0\n");
    importReview([report, "--model", "model-a", "--effort", "high"]);
    expect(newestReview()).toMatchObject({ relayed: true, model: "model-a", effort: "high" });
    importReview([report]);
    expect(newestReview()).toMatchObject({ relayed: true, model: null, effort: null });
  });

  test("takes no image from the text: without --image the review opened none, and the line says so", () => {
    const first = image("first.png");
    // A reviewer names the files it could not open, and the ones it left out, in the same words as the rest.
    const words = `I could not open ${first}, so I reviewed nothing.\n`;
    const result = importReview([file("report.md", words), "--reviewer", "ui-reviewer"]);
    expect(result.status).toBe(0);
    const review = newestReview();
    expect(review.reviewer).toBe("ui-reviewer");
    expect(review.images).toEqual([]);
    expect(review.imagesFresh).toBe(false);
    expect(review.findings).toBeNull();
    expect(result.stdout).toMatch(/^Loupe r-[0-9a-f]{4,} \(relayed\): reviewed \d\d:\d\d, but the reviewer opened no image\.$/m);
    expect(result.stderr).toContain("--image");
  });

  test("exits 2 for an --image that is not a file, and saves nothing", () => {
    const result = importReview([file("report.md", "Findings: 0\n"), "--image", join(work.folder, "no-such-capture.png")]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("no-such-capture.png");
    expectNothingSaved();
  });

  test("reads - as standard input", () => {
    const words = "Nothing overlaps.\n\nFindings: 0\n";
    const result = importReview(["-", "--image", image("home.png")], words);
    expect(result.status).toBe(0);
    expect(newestReview().words).toBe(words);
    expect(newestReview().relayed).toBe(true);
    expect(result.stdout).toMatch(/^Loupe r-[0-9a-f]{4,} \(relayed\): /);
  });

  test("exits 2 with a message for a file it cannot read, and saves nothing", () => {
    const result = importReview([join(work.folder, "no-such-report.md")]);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).not.toBe("");
    expectNothingSaved();
  });

  test("takes the session and the host from the shell an agent runs it in", () => {
    const words = "Nothing overlaps.\n\nFindings: 0\n";
    const env = { LOUPE_NOW: now.toISOString(), CODEX_THREAD_ID: "session-9", CLAUDE_CODE_SESSION_ID: "session-1" };
    startSession("session-9", "codex");
    const args = ["review", "--import", file("report.md", words), "--image", image("home.png")];
    expect(runVerify(work.home, repository.root, args, env).status).toBe(0);
    // Both ids are set when one host's agent runs inside the other's shell. The Codex one is the nearer.
    expect(newestReview()).toMatchObject({ session: "session-9", host: "codex", relayed: true });
  });

  test("saves a review a person imports by hand, with no session to name", () => {
    const words = "Nothing overlaps.\n\nFindings: 0\n";
    const args = ["review", "--import", file("report.md", words), "--image", image("home.png")];
    const result = runVerify(work.home, repository.root, args, { LOUPE_NOW: now.toISOString() });
    expect(result.status).toBe(0);
    expect(newestReview()).toMatchObject({ session: "by-hand", host: "claude", relayed: true, words });
    expect(result.stdout).toMatch(/^Loupe r-[0-9a-f]{4,} \(relayed\): 1 image reviewed /);
  });

  // The tests above call the command's function. These two start the real command, to cover the way in.
  test("as a new process, reads standard input and prints the report line", () => {
    const words = "Nothing overlaps.\n\nFindings: 0\n";
    const args = ["review", "--import", "-", "--image", image("home.png"), "--session", "session-1", "--host", "claude"];
    const result = spawnVerify(work.home, repository.root, args, { LOUPE_NOW: now.toISOString() }, words);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(newestReview()).toMatchObject({ words, relayed: true, session: "session-1" });
    expect(result.stdout).toMatch(/^Loupe r-[0-9a-f]{4,} \(relayed\): 1 image reviewed /);
  });

  test("as a new process, exits 2 for a file it cannot read", () => {
    const args = ["review", "--import", join(work.folder, "no-such-report.md"), "--session", "session-1"];
    const result = spawnVerify(work.home, repository.root, args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("no-such-report.md");
    expectNothingSaved();
  });
});
