import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Scratch,
  configure,
  rows,
  runHold,
  runHoldCommand,
  sessionStart,
  spawnHoldCommand,
  spawnVerify,
  stop,
  useScratch,
} from "./test-support";

const scratch = useScratch();
let fixture: Scratch;

beforeEach(() => {
  fixture = scratch();
});

afterEach(() => {
  fixture.cleanup();
});

const checkSettings = () => runHoldCommand(fixture.home, ["--check-settings"]);

const writeSettings = (content: string) => writeFileSync(join(fixture.home, "config.json"), content);

describe("ui-hold --check-settings", () => {
  test("prints the default patterns and exits 0 when there is no file", () => {
    const result = checkSettings();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("**/*.{svelte,vue,astro,tsx,jsx,html,htm,css,scss,sass,less,styl,pcss,postcss}");
    expect(result.stdout).toContain("**/*.min.{css,js}");
    expect(result.stdout).toContain("**/*.generated.*");
  });

  test("prints each entry of a valid file and exits 0", () => {
    const repository = fixture.repository("demo-app");
    configure(fixture.home, [repository.root], {
      interfaceFiles: { include: ["views/**/*.ts", "screens/**/*.rb"], exclude: ["views/private/**"] },
    });
    const result = checkSettings();
    expect(result.status).toBe(0);
    for (const entry of [repository.root, "views/**/*.ts", "screens/**/*.rb", "views/private/**"])
      expect(result.stdout).toContain(entry);
  });

  test("exits 1 when a live path is not a git checkout", () => {
    const repository = fixture.repository("demo-app");
    configure(fixture.home, [repository.root]);
    expect(checkSettings().status).toBe(0);

    const plain = join(fixture.folder, "not-a-checkout");
    mkdirSync(plain);
    configure(fixture.home, [repository.root, plain]);
    const result = checkSettings();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(plain);
  });

  test("exits 1 when the file does not parse", () => {
    writeSettings('{ "live": [] }\n');
    expect(checkSettings().status).toBe(0);

    writeSettings('{ "live": [ \n');
    expect(checkSettings().status).toBe(1);
  });

  test.each([
    ["live is a string", { live: "demo-app" }],
    ["live holds a number", { live: [7] }],
    ["interfaceFiles is a list", { interfaceFiles: [] }],
    ["include is a string", { interfaceFiles: { include: "**/*.svelte", exclude: [] } }],
    ["exclude holds a number", { interfaceFiles: { include: [], exclude: [7] } }],
  ])("exits 1 when %s", (_description, settings) => {
    writeSettings('{ "live": [] }\n');
    expect(checkSettings().status).toBe(0);

    writeSettings(JSON.stringify(settings));
    expect(checkSettings().status).toBe(1);
  });
});

describe("ui-hold --summary", () => {
  test("says nothing is logged and exits 0 when there are no rows", () => {
    const result = runHoldCommand(fixture.home, ["--summary"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/(nothing|no\b)[^\n]*logged/i);
  });

  test(
    "counts the logged rows by state, host and project, with the report line share and the time to the next stop",
    () => {
      const live = fixture.repository("demo-app");
      const quiet = fixture.repository("demo-shop");
      configure(fixture.home, [live.root]);
      const start = Date.parse("2026-12-20T10:00:00.000Z");
      const at = (seconds: number) => ({ LOUPE_NOW: new Date(start + seconds * 1000).toISOString() });
      const page = "src/routes/patch/+page.svelte";

      // A live project: held once, then allowed 137 seconds later with a report line in the message.
      runHold(fixture.home, "claude", sessionStart("session-live", live.root), at(0));
      live.write(page, "<h1>Patch editor</h1>\n");
      runHold(fixture.home, "claude", stop("claude", "session-live", live.root), at(10));
      runHold(
        fixture.home,
        "claude",
        stop("claude", "session-live", live.root, { message: "Done.\nNot reviewed by Loupe: no browser here." }),
        at(147),
      );
      // A project that is not live: one stop with no baseline, then two that would have been held.
      runHold(fixture.home, "codex", stop("codex", "session-quiet", quiet.root), at(200));
      quiet.write(page, "<h1>Patch editor</h1>\n");
      runHold(fixture.home, "codex", stop("codex", "session-quiet", quiet.root), at(210));
      quiet.write(page, "<h1>Patch editor, again</h1>\n");
      runHold(fixture.home, "codex", stop("codex", "session-quiet", quiet.root), at(220));
      runHold(fixture.home, "claude", "this is not JSON", at(230));

      const logged = rows<{ event: string; state: string; outcome: string; reason: string; would: string | null }>(
        fixture.home,
        "holds.jsonl",
      );
      const stops = logged.filter((row) => row.event === "stop");
      expect(stops.map((row) => [row.state, row.outcome])).toEqual([
        ["never-reviewed", "hold-first"],
        ["never-reviewed", "allow"],
        ["no-baseline", "allow"],
        ["never-reviewed", "allow"],
        ["never-reviewed", "allow"],
      ]);
      expect(stops[1]?.reason).toBe("same-state");
      expect(stops.slice(3).map((row) => [row.reason, row.would])).toEqual([
        ["not-live", "hold-first"],
        ["not-live", "hold-first"],
      ]);
      expect(logged.filter((row) => row.event === "error")).toHaveLength(1);

      const result = runHoldCommand(fixture.home, ["--summary"], at(300));
      expect(result.status).toBe(0);
      // The count sits beside its label, before or after it.
      const counted = (label: string, count: number) =>
        new RegExp(`${label}[^\\w\\n]{0,24}${count}\\b|\\b${count}[^\\w\\n]{1,4}${label}`, "i");
      expect(result.stdout).toMatch(counted("stops?", 5));
      expect(result.stdout).toMatch(counted("never-reviewed", 4));
      expect(result.stdout).toMatch(counted("no-baseline", 1));
      expect(result.stdout).toMatch(counted("claude", 2));
      expect(result.stdout).toMatch(counted("codex", 3));
      expect(result.stdout).toMatch(counted("demo-app", 2));
      expect(result.stdout).toMatch(counted("demo-shop", 3));
      expect(result.stdout).toMatch(/error[^\n]*\b1\b|\b1\b[^\n]*error/i);
      // One of the four stops in an unreviewed state carried the report line.
      expect(result.stdout).toMatch(/report[^\n]*(\b25(\.0+)?\s*%|\b1\s*(of|\/)\s*4\b|\b0\.25\b)/i);
      // The one gap between a hold and the next stop is 137 seconds.
      expect(result.stdout).toMatch(/(hold|next stop|median)[^\n]*\b137(\.\d+)?(?!\d)|\b137(\.\d+)?\s*s(ec(ond)?s?)?\b/i);
    },
  );
});

describe("ui-hold --summary and the time a run takes", () => {
  test("is given from the rows that say how long theirs took, and a row that does not is skipped", () => {
    const row = (ms?: number) =>
      `${JSON.stringify({
        at: "2026-03-02T10:00:00.000Z",
        host: "claude",
        session: "session-a",
        event: "stop",
        state: "reviewed",
        outcome: "allow",
        ...(ms === undefined ? {} : { ms }),
      })}\n`;
    mkdirSync(fixture.home, { recursive: true });
    // The second row is as a version that did not time its runs would have written it.
    writeFileSync(join(fixture.home, "holds.jsonl"), [row(200), row(), row(40), row(60)].join(""));
    const result = runHoldCommand(fixture.home, ["--summary"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Milliseconds per run: median 60, 95th percentile 200\n");
  });
});

describe("ui-hold --summary and work left on another branch", () => {
  test("counts it on a line of its own, apart from the stops and their times", () => {
    const live = fixture.repository("demo-app");
    configure(fixture.home, [live.root]);
    const start = Date.parse("2026-03-02T10:00:00.000Z");
    const at = (seconds: number) => new Date(start + seconds * 1000);
    const clock = (seconds: number) => ({ LOUPE_NOW: at(seconds).toISOString() });
    const page = "src/routes/patch/+page.svelte";

    runHold(fixture.home, "claude", sessionStart("session-live", live.root), clock(0));
    live.git("checkout", "-q", "-b", "patch-editor");
    live.write(page, "<h1>Patch editor</h1>\n", at(60));
    live.commitAt(at(60), "Add the patch editor");
    live.git("checkout", "-q", "main");
    runHold(fixture.home, "claude", stop("claude", "session-live", live.root), clock(120));

    const logged = rows<{ event: string; state: string; ms: number }>(fixture.home, "holds.jsonl");
    expect(logged.map((row) => [row.event, row.state])).toEqual([["elsewhere", "committed-elsewhere"]]);
    const result = runHoldCommand(fixture.home, ["--summary"], clock(300));
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/left committed interface work on another branch: 1\b/);
    expect(result.stdout).toMatch(/Stops held: 0\b/);
    // The row is part of a stop's run and not a run of its own, so it adds no time to the runs.
    expect(result.stdout).not.toMatch(/Milliseconds per run/);
  });
});

describe("help", () => {
  test.each([
    // New processes: these are the two ways the command is reached.
    ["ui-hold --help", () => spawnHoldCommand(fixture.home, ["--help"])],
    ["ui-verify hold --help", () => spawnVerify(fixture.home, fixture.folder, ["hold", "--help"])],
  ])("%s prints usage and exits 0", (_command, run) => {
    const result = run();
    expect(result.status).toBe(0);
    for (const option of ["--host", "--summary", "--check-settings"]) expect(result.stdout).toContain(option);
  });
});
