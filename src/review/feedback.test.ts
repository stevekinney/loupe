import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tinyPng } from "../hold/test-support";
import { openCorpus } from "./corpus";
import { feedbackMain } from "./feedback";
import { saveReview } from "./record";
import { setups } from "./client";

const temporary = mkdtempSync(join(tmpdir(), "loupe-feedback-test-"));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

const feedback = {
  words: "Why is Apply on its own row?",
  message: "Why is Apply on its own row? The label is also too long.",
  defect: "Apply is detached from the control it acts on.",
  project: "Example",
  page: "Settings",
  state: "Open dialog",
};

function setup() {
  const root = mkdtempSync(join(temporary, "run-"));
  const corpus = join(root, "corpus");
  const home = join(root, "state");
  mkdirSync(join(corpus, "cases"), { recursive: true });
  mkdirSync(join(corpus, "pages"));
  mkdirSync(home);
  writeFileSync(join(home, "config.json"), JSON.stringify({ corpus }));
  const output: string[] = [];
  return {
    root,
    corpus,
    home,
    output,
    run: (args: string[] = [], input: object = feedback, env: NodeJS.ProcessEnv = {}) =>
      feedbackMain(args, {
        cwd: root,
        env: { LOUPE_HOME: home, LOUPE_NOW: "2026-12-31T00:00:00Z", ...env },
        input: () => JSON.stringify(input),
        out: (line) => output.push(line),
        err: (line) => output.push(line),
      }),
  };
}

function capture(root: string) {
  const record = join(root, "record");
  mkdirSync(record);
  const image = join(record, "full.png");
  writeFileSync(image, tinyPng);
  writeFileSync(join(record, "slice.png"), tinyPng);
  const sha256 = createHash("sha256").update(tinyPng).digest("hex");
  const cell = "settings@375-light";
  writeFileSync(join(record, "record.json"), JSON.stringify({
    checkout: root,
    commit: null,
    cells: [{
      id: cell, page: "settings", width: 375, theme: "light",
      capture: "full.png", sha256, slices: [{ capture: "slice.png", sha256, top: 0 }],
    }],
  }));
  return { record, image, args: ["--record", record, "--cell", cell] };
}

test("saves exact feedback and reports a case ID even without a capture or review", () => {
  const { corpus, output, run } = setup();
  expect(run()).toBe(0);
  const [stored] = openCorpus(corpus).cases;
  expect(stored).toMatchObject({ words: feedback.words, message: feedback.message, defect: feedback.defect, project: feedback.project, located: null, screenshots: [], intake: {
    page: feedback.page, state: feedback.state, reviewOutcome: "unknown",
    evidenceGaps: ["No clean capture was supplied.", "No screenshot was supplied.", "No review was linked."],
  }});
  expect(output).toEqual([`Saved Loupe feedback ${stored?.id}.`]);
});

test("copies the rejected capture and slices independently of the source folder", () => {
  const { corpus, root, run } = setup();
  const { record, args } = capture(root);
  expect(run(args)).toBe(0);
  rmSync(record, { recursive: true });
  const loaded = openCorpus(corpus);
  const [stored] = loaded.cases;
  const page = loaded.pages.get(stored!.located!.page)!;
  expect(stored!.located).toMatchObject({ set: "held-out", bestImage: page.whole });
  expect([page.whole, ...page.parts].map((name) =>
    readFileSync(join(corpus, "pages", page.key, name)).equals(tinyPng))).toEqual([true, true]);
});

test("preserves a supplied screenshot as evidence without claiming a scored capture", () => {
  const { corpus, root, run } = setup();
  const image = join(root, "Owner screenshot.png");
  writeFileSync(image, tinyPng);
  expect(run(["--image", image], { ...feedback, reviewOutcome: "not-captured" })).toBe(0);
  const [stored] = openCorpus(corpus).cases;
  expect(stored!.located).toBeNull();
  expect(stored!.intake?.reviewOutcome).toBe("not-captured");
  expect(readFileSync(join(corpus, "cases", stored!.id, stored!.screenshots[0]!)).equals(tinyPng)).toBe(true);
});

test("rejects changed captures and leaves no partial case or page", () => {
  const { corpus, root, run } = setup();
  const { image, args } = capture(root);
  writeFileSync(image, "different bytes");
  expect(() => run(args)).toThrow("changed since capture");
  expect(readdirSync(join(corpus, "cases"))).toEqual([]);
  expect(readdirSync(join(corpus, "pages"))).toEqual([]);
});

test("refuses a corpus inside a Loupe checkout", () => {
  const { corpus, root, run } = setup();
  mkdirSync(join(root, "plugins/loupe/agents"), { recursive: true });
  expect(() => run()).toThrow("inside a Loupe checkout");
  expect(readdirSync(join(corpus, "cases"))).toEqual([]);
});

test("links the saved review to the exact copied image and retains its findings", () => {
  const { corpus, home, root, run } = setup();
  execFileSync("git", ["init", "-q", root]);
  const { image, args } = capture(root);
  const review = saveReview({
    home, cwd: root, at: new Date("2026-12-30T10:00:00Z"),
    host: "claude", session: "feedback-test", agent: null, reviewer: "first-look",
    relayed: false, words: "The dialog has a clear title.", transcript: null, message: null,
    opened: () => ({ images: [image], unlisted: false, model: null, effort: null }),
    matches: () => false,
  });
  expect(() => run([...args, "--review", "r-missing"])).toThrow("not found in this checkout");
  expect(run([...args, "--review", review.id], { ...feedback, reviewOutcome: "missed" })).toBe(0);
  expect(openCorpus(corpus).cases[0]?.intake).toMatchObject({
    reviewOutcome: "missed", reviews: [{ id: review.id, openedCapture: true, words: review.words }],
    evidenceGaps: [],
  });
});

const viewport = { url: "https://example.test/settings", width: 320, height: 320, scrollX: 0, scrollY: 12 };
const capturedAt = "2026-12-30T23:58:00Z";
const annotation = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3a0AAAAASUVORK5CYII=", "base64");

test("pairs the viewport and marked image, while replay receives only the clean viewport", () => {
  const { corpus, root, run } = setup();
  const clean = join(root, "clean.png");
  const annotated = join(root, "marked.png");
  writeFileSync(clean, tinyPng);
  writeFileSync(annotated, annotation);
  const args = ["--clean-viewport", clean, "--annotated-viewport", annotated];
  const input = { ...feedback, browserViewport: { ...viewport, capturedAt } };
  expect(() => run(args, input)).toThrow("Confirm the clean viewport");
  expect(run([...args, "--same-visible-state"], input)).toBe(0);
  const loaded = openCorpus(corpus);
  const entry = loaded.cases[0]!;
  const page = loaded.pages.get(entry.located!.page)!;
  expect(page.viewport).toMatchObject({ url: viewport.url, height: 320, scrollY: 12, capturedAt });
  expect(setups.slices!.images(page)).toEqual(["viewport.png"]);
  expect(setups.slices!.task(page)).toContain("visible browser viewport");
  expect(setups.slices!.task(page)).not.toContain("annotated");
  expect(readFileSync(join(corpus, "pages", page.key, page.whole))).toEqual(tinyPng);
  expect(readFileSync(join(corpus, "cases", entry.id, entry.screenshots[0]!))).toEqual(annotation);
});

test("reads one trusted browser-tool frame and its owner annotation from the current Codex thread", () => {
  const { corpus, root, run } = setup();
  const codexHome = join(root, "codex");
  const directory = join(codexHome, "sessions/2026/12/30");
  mkdirSync(directory, { recursive: true });
  const thread = "12345678-1234-1234-1234-123456789abc";
  const path = join(directory, `rollout-${thread}.jsonl`);
  const token = "fixture-shot-001";
  const env = { CODEX_HOME: codexHome, CODEX_THREAD_ID: thread };
  const image = (bytes: Buffer) => ({
    type: "input_image", image_url: `data:image/png;base64,${bytes.toString("base64")}`,
  });
  const row = (payload: object) => ({ type: "response_item", timestamp: capturedAt, payload });
  const user = row({ type: "message", role: "user", id: "comment-turn", content: [
    { type: "input_text", text: `# Browser comments:\n## User Comment 1\nPage URL: ${viewport.url}\nNode position: (21, 19) in 320x320 viewport\nTarget: "Apply"\nComment:\n${feedback.words}\n## My request:` },
    { type: "input_text", text: 'The element "Apply" that the user selected is outlined in blue.' },
    image(annotation),
  ] });
  const screenshot = (url: string) => row({ type: "function_call_output", call_id: "shot", output: [
    { type: "input_text", text: "loupe-viewport " + JSON.stringify({ id: token, ...viewport, url }) },
    image(tinyPng),
  ] });
  const save = (namespace: string, url: string) => writeFileSync(path, [user,
    row({ type: "function_call", namespace, name: "js", call_id: "shot" }), screenshot(url),
  ].map((value) => JSON.stringify(value)).join("\n") + "\n");
  const args = ["--browser-shot", token, "--browser-comment", "1", "--same-visible-state"];
  save("mcp__unrelated", viewport.url);
  expect(() => run(args, feedback, env)).toThrow("No browser screenshot");
  save("mcp__cua_repl", "https://example.test/other");
  expect(() => run(args, feedback, env)).toThrow("URL or viewport differs");
  save("mcp__cua_repl", viewport.url);
  expect(() => run(args, { ...feedback, words: "The wrong comment." }, env)).toThrow("exact excerpt");
  expect(openCorpus(corpus).cases).toHaveLength(0);
  expect(run(args, feedback, env)).toBe(0);
  const loaded = openCorpus(corpus);
  const entry = loaded.cases[0]!;
  expect(loaded.pages.get(entry.located!.page)?.whole).toBe("viewport.png");
  expect(readFileSync(join(corpus, "cases", entry.id, "annotated.png"))).toEqual(annotation);
});
