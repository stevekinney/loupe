import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { type Scratch, useScratch } from "./test-support";

const launcher = join(repositoryRoot, "plugins", "loupe", "scripts", "loupe-hold.sh");

const scratch = useScratch();
let fixture: Scratch;

beforeEach(() => {
  fixture = scratch();
});

afterEach(() => {
  fixture.cleanup();
});

/** Writes a module, resolving a relative path in the scratch work folder, and returns its path. */
function fakeScript(path: string, source: string): string {
  const file = resolve(fixture.folder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  return file;
}

const printing = (value: unknown) => `process.stdout.write(${JSON.stringify(JSON.stringify(value))});\n`;

/** An installed plugin version, whose hold script (when it has one) says which version ran. */
function install(root: string, version: string, { withScript = true } = {}) {
  const plugin = join(root, "demo-market", "loupe", version);
  fakeScript(
    join(plugin, "scripts", withScript ? "ui-hold.mjs" : "ui-verify.mjs"),
    printing({ version }),
  );
}

/** The launcher's environment, with `HOME` in the scratch folder, so it can never find a real installation. */
function environmentWith(variables: Record<string, string>) {
  const environment: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(environment)) if (name.startsWith("LOUPE_")) delete environment[name];
  return {
    ...environment,
    HOME: join(fixture.folder, "user-home"),
    LOUPE_HOME: fixture.home,
    LOUPE_HOLD_RUNTIME: process.execPath,
    ...variables,
  };
}

function spawnLauncher(variables: Record<string, string>, input = "{}", args = ["--host", "claude"]) {
  return spawnSync("sh", [launcher, ...args], {
    input,
    encoding: "utf8",
    timeout: 15_000,
    env: environmentWith(variables),
  });
}

const pause = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

/** Waits, for at most `limit` milliseconds, until `met` is true, and says whether it came to be. */
async function eventually(met: () => boolean, limit: number) {
  for (let waited = 0; !met() && waited < limit; waited += 20) await pause(20);
  return met();
}

function launch(variables: Record<string, string>, input = "{}", args = ["--host", "claude"]) {
  const result = spawnLauncher(variables, input, args);
  return { status: result.status, stdout: result.stdout.trim() };
}

test("passes standard input and the arguments to the script and prints its output", () => {
  const script = fakeScript(
    "echo/ui-hold.mjs",
    [
      'let input = "";',
      "for await (const chunk of process.stdin) input += chunk;",
      "process.stdout.write(JSON.stringify({ input, args: process.argv.slice(2) }));",
      "",
    ].join("\n"),
  );
  const input = JSON.stringify({ hook_event_name: "Stop", last_assistant_message: "It's done: $HOME \\ `x`\nBye." });
  const result = launch({ LOUPE_HOLD_SCRIPT: script }, input, ["--host", "codex"]);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ input, args: ["--host", "codex"] });
});

test("prints {} when the script crashes", () => {
  const script = fakeScript("crash/ui-hold.mjs", 'throw new Error("boom");\n');
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints only {} when the script writes something and then fails", () => {
  const script = fakeScript("partial/ui-hold.mjs", `${printing({ decision: "block" })}throw new Error("boom");\n`);
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script prints nothing", () => {
  const script = fakeScript("silent/ui-hold.mjs", "// Prints nothing.\n");
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} and returns soon after the limit when the script runs too long", () => {
  const script = fakeScript("slow/ui-hold.mjs", `setTimeout(() => { ${printing({ late: true })} }, 30000);\n`);
  const started = performance.now();
  const result = launch({ LOUPE_HOLD_SCRIPT: script, LOUPE_HOLD_LIMIT: "1" });
  expect(performance.now() - started).toBeLessThan(4000);
  expect(result).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script prints something that is not a JSON object", () => {
  const script = fakeScript("chatty/ui-hold.mjs", 'process.stdout.write("Loupe is ready.\\n");\n');
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script prints text that only ends like an object", () => {
  const script = fakeScript("chatty/ui-hold.mjs", `process.stdout.write("Loupe is ready: ");\n${printing({ decision: "block" })}`);
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script prints more than one line", () => {
  const script = fakeScript("two-lines/ui-hold.mjs", `${printing({ decision: "block" })}process.stdout.write("\\nand more\\n");\n`);
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script prints two lines, though each is an object", () => {
  const twice = `${printing({ decision: "block" })}process.stdout.write("\\n");\n${printing({ decision: "block" })}`;
  const script = fakeScript("two-objects/ui-hold.mjs", twice);
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the script's output begins like an object and does not end like one", () => {
  const script = fakeScript("cut-short/ui-hold.mjs", 'process.stdout.write(\'{"decision":"blo\');\n');
  expect(launch({ LOUPE_HOLD_SCRIPT: script })).toEqual({ status: 0, stdout: "{}" });
});

test("returns soon after the limit when the runtime is a wrapper that leaves the script running", () => {
  // A version manager's shim starts the real runtime and waits for it. Stopping the shim does not stop that.
  const wrapper = fakeScript("shim/node", `#!/bin/sh\n"${process.execPath}" "$@"\n`);
  chmodSync(wrapper, 0o755);
  const script = fakeScript("slow/ui-hold.mjs", `setTimeout(() => { ${printing({ late: true })} }, 6000);\n`);
  const started = performance.now();
  const result = launch({ LOUPE_HOLD_SCRIPT: script, LOUPE_HOLD_RUNTIME: wrapper, LOUPE_HOLD_LIMIT: "1" });
  expect(performance.now() - started).toBeLessThan(4000);
  expect(result).toEqual({ status: 0, stdout: "{}" });
});

test("says nothing on standard error when it stops a script at the limit", () => {
  // A shell reports a child it has seen stopped, and a host may show that to its owner as the hook's complaint.
  const script = fakeScript("slow/ui-hold.mjs", `setTimeout(() => { ${printing({ late: true })} }, 6000);\n`);
  const result = spawnLauncher({ LOUPE_HOLD_SCRIPT: script, LOUPE_HOLD_LIMIT: "1" });
  expect({ status: result.status, stdout: result.stdout.trim(), stderr: result.stderr }).toEqual({
    status: 0,
    stdout: "{}",
    stderr: "",
  });
});

test("stops a script that ignores being asked to stop", () => {
  const script = fakeScript("deaf/ui-hold.mjs", 'process.on("SIGTERM", () => {});\nsetTimeout(() => {}, 30000);\n');
  const started = performance.now();
  const result = launch({ LOUPE_HOLD_SCRIPT: script, LOUPE_HOLD_LIMIT: "1" });
  expect(performance.now() - started).toBeLessThan(4000);
  expect(result).toEqual({ status: 0, stdout: "{}" });
});

test("stops its own timer when the script answers in time", async () => {
  // A stand-in for sleep says which process the timer is, and the script answers once the timer is running.
  const nap = join(fixture.folder, "nap");
  const sleep = fakeScript("tools/sleep", '#!/bin/sh\necho "$$" > "$NAP_FILE"\nexec /bin/sleep "$@"\n');
  chmodSync(sleep, 0o755);
  const script = fakeScript(
    "patient/ui-hold.mjs",
    [
      'import { existsSync } from "node:fs";',
      "while (!existsSync(process.env.NAP_FILE)) await new Promise((done) => setTimeout(done, 10));",
      printing({ quick: true }),
    ].join("\n"),
  );
  const result = launch({ LOUPE_HOLD_SCRIPT: script, NAP_FILE: nap, PATH: `${dirname(sleep)}:${process.env.PATH}` });
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ quick: true }) });
  const timer = Number(readFileSync(nap, "utf8"));
  expect(timer).toBeGreaterThan(1);
  const running = () => {
    try {
      process.kill(timer, 0);
      return true;
    } catch {
      return false;
    }
  };
  // Left alone, the timer would run for the nine seconds of the default limit.
  expect(await eventually(() => !running(), 3000)).toBe(true);
});

test("answers only once its timer has ended, so that no ended process is left for something else to collect", () => {
  // A stand-in timer that takes a moment to end once it is told to, and says when it has. A launcher that did
  // not wait for it would leave it to the first process of the system, which in some containers collects nothing.
  const begun = join(fixture.folder, "begun");
  const ended = join(fixture.folder, "ended");
  const sleep = fakeScript(
    "tools/sleep",
    [
      "#!/bin/sh",
      `trap 'kill "$real" 2>/dev/null; /bin/sleep 0.3; echo ended > "$ENDED_FILE"; exit 0' TERM`,
      '/bin/sleep "$@" &',
      "real=$!",
      'echo begun > "$BEGUN_FILE"',
      'wait "$real"',
      "",
    ].join("\n"),
  );
  chmodSync(sleep, 0o755);
  const script = fakeScript(
    "patient/ui-hold.mjs",
    [
      'import { existsSync } from "node:fs";',
      "while (!existsSync(process.env.BEGUN_FILE)) await new Promise((done) => setTimeout(done, 10));",
      printing({ quick: true }),
    ].join("\n"),
  );
  const result = launch({
    LOUPE_HOLD_SCRIPT: script,
    BEGUN_FILE: begun,
    ENDED_FILE: ended,
    PATH: `${dirname(sleep)}:${process.env.PATH}`,
  });
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ quick: true }) });
  expect(existsSync(ended)).toBe(true);
});

test("ends without an error when it is told to stop, and leaves no file behind", async () => {
  const temporary = join(fixture.folder, "temporary");
  mkdirSync(temporary);
  const begun = join(fixture.folder, "begun");
  const script = fakeScript(
    "waiting/ui-hold.mjs",
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(begun)}, "");\nsetTimeout(() => {}, 30000);\n`,
  );
  // The limit ends the script two seconds on, when the launcher itself is gone.
  const launched = spawn("sh", [launcher, "--host", "claude"], {
    env: environmentWith({ LOUPE_HOLD_SCRIPT: script, LOUPE_HOLD_LIMIT: "2", TMPDIR: temporary }),
    stdio: ["pipe", "ignore", "ignore"],
  });
  const ended = new Promise<{ code: number | null; signal: string | null }>((done) =>
    launched.on("exit", (code, signal) => done({ code, signal })),
  );
  launched.stdin.end("{}");
  expect(await eventually(() => existsSync(begun), 5000)).toBe(true);
  launched.kill("SIGTERM");
  // A host can read an error from its hook as a refusal.
  expect(await ended).toEqual({ code: 0, signal: null });
  expect(readdirSync(temporary)).toEqual([]);
});

test("leaves nothing behind in the folder it keeps the answer in", () => {
  const temporary = join(fixture.folder, "temporary");
  mkdirSync(temporary);
  const script = fakeScript("quick/ui-hold.mjs", printing({ quick: true }));
  expect(launch({ LOUPE_HOLD_SCRIPT: script, TMPDIR: temporary })).toEqual({ status: 0, stdout: JSON.stringify({ quick: true }) });
  expect(readdirSync(temporary)).toEqual([]);
});

test("prints {} when it has nowhere to keep the answer", () => {
  // Which folders are tried differs from one system to the next, so the tool that makes the file is made to fail.
  const failing = fakeScript("no-room/mktemp", "#!/bin/sh\nexit 1\n");
  chmodSync(failing, 0o755);
  const script = fakeScript("quick/ui-hold.mjs", printing({ quick: true }));
  const result = spawnLauncher({ LOUPE_HOLD_SCRIPT: script, PATH: `${dirname(failing)}:${process.env.PATH}` });
  // It does not go on to run the script with no file to write to, which a shell would complain of.
  expect({ status: result.status, stdout: result.stdout.trim(), stderr: result.stderr }).toEqual({
    status: 0,
    stdout: "{}",
    stderr: "",
  });
});

test("runs the script with an empty input when it is started with no standard input at all", () => {
  const script = fakeScript(
    "echo/ui-hold.mjs",
    [
      'let input = "";',
      "for await (const chunk of process.stdin) input += chunk;",
      "process.stdout.write(JSON.stringify({ input }));",
      "",
    ].join("\n"),
  );
  const environment: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(environment)) if (name.startsWith("LOUPE_")) delete environment[name];
  // A shell closes the launcher's standard input before starting it, as a host might.
  const result = spawnSync("sh", ["-c", 'sh "$1" --host claude <&-', "sh", launcher], {
    encoding: "utf8",
    timeout: 15_000,
    env: {
      ...environment,
      HOME: join(fixture.folder, "user-home"),
      LOUPE_HOME: fixture.home,
      LOUPE_HOLD_RUNTIME: process.execPath,
      LOUPE_HOLD_SCRIPT: script,
    },
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ input: "" });
});

test("returns as soon as the script answers, well inside the limit", () => {
  const script = fakeScript("quick/ui-hold.mjs", printing({ quick: true }));
  const started = performance.now();
  // The default limit is nine seconds. A launcher that waited for its own timer would take that long.
  const result = launch({ LOUPE_HOLD_SCRIPT: script });
  expect(performance.now() - started).toBeLessThan(4000);
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ quick: true }) });
});

test("prints {} when no installed Loupe is found", () => {
  const root = join(fixture.folder, "empty-cache");
  mkdirSync(root, { recursive: true });
  expect(launch({ LOUPE_HOLD_ROOTS: root })).toEqual({ status: 0, stdout: "{}" });
});

test("prints {} when the runtime does not exist", () => {
  const script = fakeScript("fine/ui-hold.mjs", printing({ ran: true }));
  const result = launch({
    LOUPE_HOLD_SCRIPT: script,
    LOUPE_HOLD_RUNTIME: join(fixture.folder, "no-such-runtime"),
  });
  expect(result).toEqual({ status: 0, stdout: "{}" });
});

test("runs the newest installed version that has the hold script, comparing version parts as numbers", () => {
  const root = join(fixture.folder, "cache");
  install(root, "0.9.9");
  install(root, "0.20.2");
  install(root, "0.20.10");
  install(root, "0.21.0", { withScript: false });
  const result = launch({ LOUPE_HOLD_ROOTS: root });
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ version: "0.20.10" }) });
});

test("picks the newest version across every folder listed in LOUPE_HOLD_ROOTS", () => {
  const first = join(fixture.folder, "first-cache");
  const second = join(fixture.folder, "second-cache");
  install(first, "0.20.2");
  install(second, "1.0.0");
  const result = launch({ LOUPE_HOLD_ROOTS: `${first}:${second}` });
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ version: "1.0.0" }) });
});

test("searches both hosts' plugin caches under HOME when no folders are named", () => {
  const userHome = join(fixture.folder, "user-home");
  install(join(userHome, ".claude", "plugins", "cache"), "0.20.2");
  install(join(userHome, ".codex", "plugins", "cache"), "0.20.10");
  const result = launch({});
  expect(result).toEqual({ status: 0, stdout: JSON.stringify({ version: "0.20.10" }) });
});
