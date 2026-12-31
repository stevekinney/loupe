import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tinyPng } from "../hold/test-support";
import { openCorpus } from "./corpus";
import { applyPlan, preview } from "./harvest";
import { duplicateOf, feedbackUnits, findCapture } from "./harvest-match";

const temporary = realpathSync(mkdtempSync(join(tmpdir(), "loupe-harvest-test-")));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));
const at = "2026-12-28T04:00:00.000Z";
const before = "2026-12-28T03:50:00.000Z";
const since = "2026-12-24T00:00:00.000Z";
const through = "2026-12-31T00:00:00.000Z";
const cwd = "/projects/example";

function setup() {
  const root = mkdtempSync(join(temporary, "case-"));
  const corpus = join(root, "corpus");
  const state = join(root, "state");
  const claude = join(root, "claude");
  const codex = join(root, "codex");
  for (const directory of [join(corpus, "cases"), join(corpus, "pages"), join(state, "reviews"),
    join(claude, "projects/example"), join(codex, "sessions/2026/12/28"), join(codex, "archived_sessions")])
    mkdirSync(directory, { recursive: true });
  return { corpus, root, state, claude, codex };
}

function lines(path: string, ...rows: object[]) {
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
}

const text = "Why is the Apply button stranded on its own row in settings?";
const claudeRow = (uuid: string, content: unknown, extra = {}) => ({
  type: "user", message: { role: "user", content }, origin: { kind: "human" },
  sessionId: "claude-one", uuid, timestamp: at, cwd, ...extra,
});
const user = (id: string, value: string, kind = "user.text") => ({
  type: "response_item", timestamp: at, payload: {
    type: "message", role: "user", id,
    content: [{ type: "input_text", text: value }],
    internal_chat_message_metadata_passthrough: { content_item_kinds: [kind] },
  },
});

test("previews actual typed turns from both hosts, deduplicates, and only applies approved candidates", async () => {
  const { corpus, state, claude, codex } = setup();
  const existing = join(corpus, "cases/feedback-live");
  mkdirSync(existing);
  writeFileSync(join(existing, "case.json"), JSON.stringify({
    id: "feedback-live", words: text, message: text, project: "example", at, defect: text, located: null, screenshots: [],
  }));
  lines(join(claude, "projects/example/chat.jsonl"),
    claudeRow("one", text),
    claudeRow("two", "Why is the modal title clipped at this width?"),
    claudeRow("tool", [{ type: "tool_result", content: "Why is the button clipped?" }]),
    claudeRow("synthetic", "The sidebar looks terrible.", { isMeta: true }));
  lines(join(codex, "sessions/2026/12/28/local.jsonl"),
    { type: "session_meta", payload: { id: "codex-one", cwd, source: "vscode" } },
    user("instructions", "The design looks terrible.", "agents_md.instructions"),
    user("real", "The sidebar icons are too large and the spacing looks off."),
    user("pending", "Why are the dialog buttons wrapping?"));
  lines(join(codex, "archived_sessions/fork.jsonl"),
    { type: "session_meta", payload: { id: "fork", cwd, source: { subagent: {} } } },
    user("fake", "Why does the sidebar look this bad?"));
  const plan = await preview(corpus, state, claude, codex, since, through);
  expect(plan.duplicates.map((item) => item.existing)).toEqual(["feedback-live"]);
  expect(plan.candidates.map((item) => item.turn.messageId).sort()).toEqual(["pending", "real", "two"]);
  expect(openCorpus(corpus).cases).toHaveLength(1);
  for (const candidate of plan.candidates) {
    if (candidate.turn.messageId !== "pending") candidate.decision = "include";
  }
  const added = applyPlan(plan, corpus, state);
  expect(added.saved.map((entry) => [entry.host, entry.match]).sort()).toEqual([
    ["claude", "flagged"], ["codex", "flagged"],
  ]);
  expect(added.pending).toBe(1);
  expect(applyPlan(plan, corpus, state).duplicates).toHaveLength(2);
  expect(openCorpus(corpus).cases).toHaveLength(3);
  expect(readFileSync(join(corpus, "cases", added.saved[0]!.id, "case.json"), "utf8")).toContain(at);
  expect(duplicateOf(plan.candidates.find((candidate) => candidate.decision === "include")!.turn,
    "example", openCorpus(corpus).cases)).toBeTruthy();
});

test("matches exact attachment bytes, archives a capture, and downgrades changed evidence", async () => {
  const { root, corpus, state, claude, codex } = setup();
  const record = join(root, "capture");
  const cell = "settings@375-light";
  const image = join(record, "captures", `${cell}.png`);
  const copy = "reviews/saved.png";
  mkdirSync(join(record, "captures"), { recursive: true });
  writeFileSync(image, tinyPng);
  writeFileSync(join(state, copy), tinyPng);
  const hash = createHash("sha256").update(tinyPng).digest("hex");
  writeFileSync(join(record, "record.json"), JSON.stringify({
    checkout: cwd, createdAt: before, cells: [{ id: cell, width: 375, blank: false, capture: `captures/${cell}.png`, sha256: hash }],
  }));
  const review = { kind: "review", host: "claude", session: "claude-one", root: cwd,
    commonDir: `${cwd}/.git`, id: "r-one", at: before, images: [{ copy, path: image }] };
  lines(join(state, "reviews.jsonl"), review);
  lines(join(claude, "projects/example/chat.jsonl"),
    claudeRow("one", [{ type: "text", text }, { type: "image", source: { media_type: "image/png", data: tinyPng.toString("base64") } }]),
    claudeRow("two", `The sidebar has too much padding in ${cell}.png.`));
  const plan = await preview(corpus, state, claude, codex, since, through);
  expect(plan.candidates).toHaveLength(2);
  const [first, second] = plan.candidates.sort((a, b) => a.turn.messageId.localeCompare(b.turn.messageId));
  expect(first!.match).toMatchObject({ kind: "matched", cell });
  expect(second!.match).toMatchObject({ kind: "matched", cell });
  const reviewRows = [review] as unknown as Parameters<typeof findCapture>[2];
  expect(findCapture({ ...first!.turn, cwd: "/projects/agent-thread-root" }, state, reviewRows))
    .toMatchObject({ kind: "matched", cell });
  expect(findCapture({ ...second!.turn, cwd: "/projects/agent-thread-root" }, state, reviewRows))
    .toMatchObject({ kind: "flagged", reviewIds: ["r-one"] });
  expect(findCapture({ ...first!.turn, text: "Why is the button so low?", imageDigests: [] }, state,
    [review] as unknown as Parameters<typeof findCapture>[2])).toMatchObject({ kind: "flagged" });

  first!.decision = "include";
  const saved = applyPlan(plan, corpus, state);
  expect(saved.saved[0]?.match).toBe("matched");
  expect(readFileSync(join(corpus, "pages", first!.id, "whole.png")).equals(tinyPng)).toBe(true);
  second!.decision = "include";
  writeFileSync(image, "changed");
  expect(applyPlan(plan, corpus, state).saved[0]).toMatchObject({ match: "flagged" });
  expect(openCorpus(corpus).cases.find((entry) => entry.id === second!.id)?.located).toBeNull();
});

test("separates browser comments and preserves the owner image without treating it as a Loupe capture", async () => {
  const { corpus, state, claude, codex } = setup();
  const duplicate = "The Help button is much too far from the field it explains.";
  const existing = join(corpus, "cases/feedback-live");
  mkdirSync(existing);
  writeFileSync(join(existing, "case.json"), JSON.stringify({
    id: "feedback-live", words: duplicate, message: duplicate, project: "Display name", at,
    defect: duplicate, located: null, screenshots: [],
  }));
  const feedback = [
    "# Browser comments:",
    "## User Comment 1", "Page URL: https://example.test/settings", 'Target: "Help"', "Comment:", duplicate,
    "## User Comment 2", "Page URL: https://example.test/settings",
    "Node position: (160, 220) in 800x600 viewport", 'Target: "Apply"', "Comment:", "Seriously?",
    "## My request:", "",
  ].join("\n");
  lines(join(codex, "sessions/2026/12/28/local.jsonl"),
    { type: "session_meta", payload: { id: "codex-one", cwd, source: "vscode" } },
    {
      type: "response_item", timestamp: at, payload: {
        type: "message", role: "user", id: "browser",
        content: [
          { type: "input_text", text: feedback },
          { type: "input_text", text: 'The element "Help" that the user selected is outlined in blue.' },
          { type: "input_image", image_url: `data:image/png;base64,${tinyPng.toString("base64")}` },
          { type: "input_text", text: 'The element "Apply" that the user selected is outlined in blue.' },
          { type: "input_image", image_url: `data:image/png;base64,${tinyPng.toString("base64")}` },
        ],
      },
    });
  const plan = await preview(corpus, state, claude, codex, since, through);
  expect(plan.duplicates.map((item) => item.existing)).toEqual(["feedback-live"]);
  expect(plan.candidates).toHaveLength(1);
  const candidate = plan.candidates[0]!;
  expect(candidate.turn).toMatchObject({ messageId: "browser#comment-2", text: "Seriously?" });
  candidate.decision = "include";
  expect(applyPlan(plan, corpus, state).saved[0]).toMatchObject({ match: "flagged" });
  const saved = openCorpus(corpus).cases.find((entry) => entry.id === candidate.id)!;
  expect(saved.located).toBeNull();
  expect(saved.harvest?.ownerCaptures).toMatchObject([{
    source: "browser-comment", browser: { url: "https://example.test/settings", viewport: { width: 800, height: 600 },
      point: { x: 160, y: 220 }, target: '"Apply"' },
  }]);
  expect(readFileSync(join(corpus, "cases", saved.id, saved.screenshots[0]!)).equals(tinyPng)).toBe(true);
});

test("leaves an annotation unassigned when the image labels and comment targets disagree", () => {
  const text = '# Browser comments:\n## User Comment 1\nTarget: "Apply"\nComment:\nThis button is hard to find.';
  const turn = { host: "codex" as const, session: "thread", messageId: "msg",
    cwd, at, text, imageDigests: ["image"] };
  const [unit] = feedbackUnits(turn, [{ digest: "image", extension: "png", bytes: tinyPng, browserTarget: "Cancel" }]);
  expect(unit?.turn.text).toBe("This button is hard to find.");
  expect(unit?.attachments).toEqual([]);
});
