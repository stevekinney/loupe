/**
 * The hold as it is installed: the compiled script, run by Node.js, reached through the launcher. The other test
 * files call the source; these few catch a bundle that is stale or that only Bun can run.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { type Scratch, configure, environment, rows, scratch, sessionStart, stop } from "./test-support";

const scripts = join(repositoryRoot, "plugins", "loupe", "scripts");
const page = "src/routes/patch/+page.svelte";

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
  // The command the agent is told to run is the script beside the hold, so it works wherever Loupe is installed.
  expect(answer.reason).toContain(`node "${join(scripts, "ui-verify.mjs")}" handoff --session session-a`);
  expect(rows(fixture.home, "holds.jsonl").at(-1)).toMatchObject({ outcome: "hold-first" });
});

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
