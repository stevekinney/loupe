/**
 * The hold as it is installed: the compiled script, run by Node.js, reached through the launcher. The other test
 * files call the source; these few catch a bundle that is stale or that only Bun can run.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { type Scratch, configure, environment, rows, sessionStart, stop, useScratch } from "./test-support";

const scripts = join(repositoryRoot, "plugins", "loupe", "scripts");
const page = "src/routes/patch/+page.svelte";

const scratch = useScratch();
let fixture: Scratch;

beforeEach(() => {
  fixture = scratch();
});

afterEach(() => {
  fixture.cleanup();
});

const node = (args: string[], input?: unknown) => {
  const result = spawnSync("node", args, {
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: "utf8",
    env: environment(fixture.home),
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** A live repository in which a session has changed an interface file, so that its next stop is held. */
const changedRepository = () => {
  const repository = fixture.repository("demo-app");
  configure(fixture.home, [repository.root]);
  expect(node([join(scripts, "ui-hold.mjs"), "--host", "claude"], sessionStart("session-a", repository.root))).toEqual({
    status: 0,
    stdout: "{}\n",
    stderr: "",
  });
  repository.write(page, "<h1>Patch editor</h1>\n");
  return repository;
};

test("the compiled hold, run by Node.js, holds a stop and names the compiled command for the report line", () => {
  const repository = changedRepository();
  const result = node([join(scripts, "ui-hold.mjs"), "--host", "claude"], stop("claude", "session-a", repository.root));
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  const answer = JSON.parse(result.stdout) as { decision: string; reason: string };
  expect(answer.decision).toBe("block");
  expect(answer.reason).toContain(page);
  // The command the agent is told to run is the script beside the hold, run by the runtime that ran the hold, so
  // it works wherever Loupe is installed and whatever the agent's shell has on its path.
  const runtime = spawnSync("node", ["-p", "process.execPath"], { encoding: "utf8" }).stdout.trim();
  expect(answer.reason).toContain(`'${runtime}' '${join(scripts, "ui-verify.mjs")}' handoff --session session-a`);
  expect(rows(fixture.home, "holds.jsonl").at(-1)).toMatchObject({ outcome: "hold-first" });
});

test("the compiled hold, run by Bun, names Bun in the command for the report line", () => {
  const repository = changedRepository();
  const result = spawnSync(process.execPath, [join(scripts, "ui-hold.mjs"), "--host", "claude"], {
    input: JSON.stringify(stop("claude", "session-a", repository.root)),
    encoding: "utf8",
    env: environment(fixture.home),
  });
  expect(result.status).toBe(0);
  const answer = JSON.parse(result.stdout) as { reason: string };
  expect(answer.reason).toContain(`'${process.execPath}' '${join(scripts, "ui-verify.mjs")}' handoff --session session-a`);
});

test("the command for the report line runs as written, from a folder whose name a shell would otherwise read", () => {
  const folder = join(fixture.folder, 'it\'s "odd" $HOME `id` here');
  mkdirSync(folder, { recursive: true });
  for (const name of ["ui-hold.mjs", "ui-verify.mjs"]) copyFileSync(join(scripts, name), join(folder, name));
  const repository = changedRepository();
  const result = node([join(folder, "ui-hold.mjs"), "--host", "claude"], stop("claude", "session-a", repository.root));
  expect(result.status).toBe(0);
  const { reason } = JSON.parse(result.stdout) as { reason: string };
  const command = reason.match(/the line this prints: (.*)\. If a review can't run/)?.[1];
  expect(command).toBeString();
  // Run exactly as the agent is told to run it.
  const run = spawnSync("sh", ["-c", command!], { cwd: repository.root, encoding: "utf8", env: environment(fixture.home) });
  expect(run.status).toBe(0);
  expect(run.stdout.trim()).toBe("No review on record.");
});

/**
 * Runs a command and hands it its input late, as a host does that starts a hook before the input is ready.
 * `spawnSync` cannot show this: its input is in the pipe before the command has started.
 */
const late = (command: string, args: string[], input: string, more: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string }>((resolve) => {
    const child = spawn(command, args, { env: { ...environment(fixture.home), ...more }, stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.on("close", (status) => resolve({ status, stdout }));
    setTimeout(() => child.stdin.end(input), 300);
  });

/** A stop whose last message is far larger than a pipe holds, so it cannot be read in one piece. */
const largeStop = (root: string) =>
  JSON.stringify({ ...stop("claude", "session-a", root), last_assistant_message: "Done. ".repeat(40_000) });

test("the compiled hold reads an input that arrives late and is larger than a pipe holds", async () => {
  const repository = changedRepository();
  const result = await late("node", [join(scripts, "ui-hold.mjs"), "--host", "claude"], largeStop(repository.root));
  expect(result.status).toBe(0);
  // Only an input that was read whole names the session and the folder, which a hold needs.
  expect(JSON.parse(result.stdout)).toMatchObject({ decision: "block" });
  expect(rows(fixture.home, "holds.jsonl").filter((row) => row.event === "error")).toEqual([]);
});

test("the launcher passes on an input that arrives late and is larger than a pipe holds", async () => {
  const repository = changedRepository();
  const result = await late("sh", [join(scripts, "loupe-hold.sh"), "--host", "claude"], largeStop(repository.root), {
    HOME: join(fixture.folder, "user-home"),
    LOUPE_HOLD_SCRIPT: join(scripts, "ui-hold.mjs"),
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ decision: "block" });
});

/** Marks standard input as one that does not wait, then runs the command: what a host may hand a hook. */
const unwaiting = "use Fcntl; my $flags = fcntl(STDIN, F_GETFL, 0); fcntl(STDIN, F_SETFL, $flags | O_NONBLOCK); exec @ARGV;";

test.skipIf(!Bun.which("perl"))(
  "the compiled hold waits for its input when standard input does not wait",
  async () => {
    const repository = changedRepository();
    const hold = [join(scripts, "ui-hold.mjs"), "--host", "claude"];
    const result = await late("perl", ["-e", unwaiting, "node", ...hold], largeStop(repository.root));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ decision: "block" });
    expect(rows(fixture.home, "holds.jsonl").filter((row) => row.event === "error")).toEqual([]);
  },
);

test("the launcher runs the compiled hold and passes its answer on", () => {
  const repository = changedRepository();
  const result = spawnSync("sh", [join(scripts, "loupe-hold.sh"), "--host", "claude"], {
    input: JSON.stringify(stop("claude", "session-a", repository.root)),
    encoding: "utf8",
    env: {
      ...environment(fixture.home),
      HOME: join(fixture.folder, "user-home"),
      LOUPE_HOLD_SCRIPT: join(scripts, "ui-hold.mjs"),
    },
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ decision: "block" });
});

test("the compiled ui-verify runs the hold, the report line and the import under Node.js", () => {
  const help = node([join(scripts, "ui-verify.mjs"), "hold", "--help"]);
  expect(help.status).toBe(0);
  for (const option of ["--host", "--summary", "--check-settings"]) expect(help.stdout).toContain(option);

  const repository = fixture.repository("demo-app");
  const handoff = spawnSync("node", [join(scripts, "ui-verify.mjs"), "handoff"], {
    cwd: repository.root,
    encoding: "utf8",
    env: environment(fixture.home),
  });
  expect(handoff.status).toBe(0);
  expect(handoff.stdout.trim()).toBe("No review on record.");
  expect(handoff.stderr).toContain("Not reviewed by Loupe:");
});
