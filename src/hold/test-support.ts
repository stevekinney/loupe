/**
 * Shared fixtures for the tests of the review record, the report line and the hold. Each test gets its own state
 * folder and its own throwaway git repositories, so nothing here reads or writes a real `~/.loupe`.
 */
import { afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { handoffMain, reviewMain } from "../review/cli";
import { answerHook, holdMain } from "./cli";
import type { Io } from "./io";

export type Host = "claude" | "codex";

/** A valid 1 by 1 PNG, for captures a reviewer is said to have opened. */
export const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export type Repository = {
  root: string;
  /** Writes a file, creating its folders. `at` sets its modification time. */
  write(path: string, content: string | Buffer, at?: Date): string;
  remove(path: string): void;
  /** Sets a file's modification time. */
  touch(path: string, at: Date): void;
  /** Runs git in the repository and returns its trimmed output. Throws when git fails. */
  git(...args: string[]): string;
  /** Runs git where it may fail, as a merge that stops on a conflict does. Returns its exit code. */
  attempt(...args: string[]): number;
  /** Stages everything and commits. Returns the commit id. */
  commit(message?: string): string;
  /** Commits as if at a moment, which is also the time the checkout's own log gives the commit. */
  commitAt(at: Date, message?: string): string;
  /** Replaces the last commit as if at a moment, with what is staged and the same message. Returns the commit id. */
  amendAt(at: Date): string;
};

export type Scratch = {
  /** The folder to pass as `LOUPE_HOME`. */
  home: string;
  /** A folder for anything else a test writes: captures, transcripts, pages to publish. */
  folder: string;
  /** A new git repository with one commit holding `README.md`. */
  repository(name?: string): Repository;
  /** A new git repository with no commit at all, keeping its references the way `format` names. */
  emptyRepository(name?: string, format?: "files" | "reftable"): Repository;
  /** A linked worktree of `repository` on a new branch. */
  worktree(repository: Repository, name: string): Repository;
  cleanup(): void;
};

const spawnGit = (root: string, args: string[], more: Record<string, string> = {}) =>
  spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...more,
      GIT_AUTHOR_NAME: "Loupe test",
      GIT_AUTHOR_EMAIL: "loupe-test@example.invalid",
      GIT_COMMITTER_NAME: "Loupe test",
      GIT_COMMITTER_EMAIL: "loupe-test@example.invalid",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      // A merge or a revert that writes its own message must never wait for an editor.
      GIT_EDITOR: "true",
    },
  });

const git = (root: string, args: string[], more: Record<string, string> = {}) => {
  const result = spawnGit(root, args, more);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
};

const repositoryAt = (root: string): Repository => {
  const repository: Repository = {
    root,
    write(path, content, at) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      if (at) utimesSync(file, at, at);
      return file;
    },
    remove(path) {
      rmSync(join(root, path), { force: true });
    },
    touch(path, at) {
      utimesSync(join(root, path), at, at);
    },
    git: (...args) => git(root, args),
    attempt: (...args) => spawnGit(root, args).status ?? 1,
    commit(message = "Change") {
      git(root, ["add", "-A"]);
      git(root, ["commit", "-q", "--allow-empty", "-m", message]);
      return git(root, ["rev-parse", "HEAD"]);
    },
    commitAt(at, message = "Change") {
      const date = at.toISOString();
      git(root, ["add", "-A"]);
      git(root, ["commit", "-q", "--allow-empty", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return git(root, ["rev-parse", "HEAD"]);
    },
    amendAt(at) {
      // An amend keeps the time the commit was written at, and takes the time it was committed at from here.
      git(root, ["commit", "-q", "--amend", "--no-edit", "--allow-empty"], { GIT_COMMITTER_DATE: at.toISOString() });
      return git(root, ["rev-parse", "HEAD"]);
    },
  };
  return repository;
};

let template: string | null = null;

/**
 * A repository with one commit, made once for a test file. Each test's repository is a copy of it, which starts no
 * process.
 */
const templateRepository = () => {
  if (template) return template;
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loupe-hold-template-")));
  git(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "README.md"), "# Demo\n");
  git(root, ["add", "-A"]);
  // Made long before any test's session begins, as a project's first commit is.
  const longAgo = "2025-01-01T00:00:00Z";
  git(root, ["commit", "-q", "-m", "Start"], { GIT_AUTHOR_DATE: longAgo, GIT_COMMITTER_DATE: longAgo });
  template = root;
  return root;
};

/** Removes the template repository. The next repository a test asks for makes a new one. */
const removeTemplateRepository = () => {
  if (template) rmSync(template, { recursive: true, force: true });
  template = null;
};

/**
 * The maker of scratch folders for one test file. Call it once at the top of the file, where the test runner still
 * accepts a hook: it removes the template repository when that file's tests end. The test runner never runs a
 * handler for the process's exit, so nothing later could.
 */
export function useScratch(): () => Scratch {
  afterAll(removeTemplateRepository);
  return scratch;
}

function scratch(): Scratch {
  // The real path, because git reports a checkout's root with symbolic links resolved.
  const base = realpathSync(mkdtempSync(join(tmpdir(), "loupe-hold-")));
  const home = join(base, "home");
  const folder = join(base, "work");
  mkdirSync(home, { recursive: true });
  mkdirSync(folder, { recursive: true });
  let count = 0;
  return {
    home,
    folder,
    repository(name = `demo-app-${++count}`) {
      const root = join(base, name);
      cpSync(templateRepository(), root, { recursive: true, preserveTimestamps: true });
      return repositoryAt(root);
    },
    emptyRepository(name = `demo-app-${++count}`, format = "files") {
      const root = join(base, name);
      mkdirSync(root, { recursive: true });
      git(root, ["init", "-q", "-b", "main", ...(format === "files" ? [] : [`--ref-format=${format}`])]);
      return repositoryAt(root);
    },
    worktree(repository, name) {
      const root = join(base, name);
      repository.git("worktree", "add", "-q", "-b", name, root);
      return repositoryAt(root);
    },
    cleanup() {
      rmSync(base, { recursive: true, force: true });
    },
  };
}

let tables: boolean | null = null;

/** Whether this machine's git can keep a repository's references in one table. Older gits cannot. */
export const gitKeepsReferenceTables = () => {
  if (tables === null) {
    const root = mkdtempSync(join(tmpdir(), "loupe-hold-table-"));
    tables = spawnGit(root, ["init", "-q", "--ref-format=reftable"]).status === 0;
    rmSync(root, { recursive: true, force: true });
  }
  return tables;
};

export type Run = { stdout: string; stderr: string; status: number | null };

const bun = process.execPath;

/** The time zone of this process. The test runner sets its own to UTC without saying so in the environment. */
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The environment a command under test runs in: the scratch state folder, no session id from the host, and this
 * process's time zone, so that a command run here and one run as a new process print the same clock time.
 */
export const environment = (home: string, extra: Record<string, string> = {}) => {
  const env: Record<string, string | undefined> = { ...process.env, TZ: timeZone, LOUPE_HOME: home, ...extra };
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_SESSION_ID"])
    if (!(name in extra)) delete env[name];
  return env;
};

const parsed = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
};

/**
 * Answers one hook input with the hold, in this process: starting a new one for each of a test's steps costs far
 * more than the step. `input` may be a string, to send bad input. `spawnHold` runs the real command.
 */
export function runHold(
  home: string,
  host: Host,
  input: unknown,
  extra: Record<string, string> = {},
): Run & { output: unknown } {
  const raw = typeof input === "string" ? input : JSON.stringify(input);
  const stdout = `${answerHook(host, raw, environment(home, extra))}\n`;
  return { stdout, stderr: "", status: 0, output: parsed(stdout) };
}

/** Runs the hold as a host's hook does: a new process, with one JSON input on standard input. */
export function spawnHold(
  home: string,
  host: Host,
  input: unknown,
  extra: Record<string, string> = {},
): Run & { output: unknown } {
  const result = spawnSync(bun, [join(repositoryRoot, "src", "cli", "ui-hold.ts"), "--host", host], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: environment(home, extra),
  });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status, output: parsed(result.stdout) };
}

/** Runs a command's own function with its output caught, as `ui-verify` runs it: a thrown error is exit 2. */
const inProcess = (
  home: string,
  cwd: string,
  extra: Record<string, string>,
  input: string | undefined,
  command: (io: Io) => number,
): Run => {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    cwd,
    env: environment(home, extra),
    out: (text) => out.push(`${text}\n`),
    err: (text) => err.push(`${text}\n`),
    input: () => input ?? "",
  };
  let status: number;
  try {
    status = command(io);
  } catch (error) {
    err.push(`${(error as Error).message}\n`);
    status = 2;
  }
  return { stdout: out.join(""), stderr: err.join(""), status };
};

/** Runs `ui-hold` with plain arguments, such as `--summary`, in this process. */
export const runHoldCommand = (home: string, args: string[], extra: Record<string, string> = {}): Run =>
  inProcess(home, process.cwd(), extra, undefined, (io) => holdMain(args, io));

/** Runs `ui-hold <args>` as a new process. */
export function spawnHoldCommand(home: string, args: string[], extra: Record<string, string> = {}): Run {
  const result = spawnSync(bun, [join(repositoryRoot, "src", "cli", "ui-hold.ts"), ...args], {
    encoding: "utf8",
    env: environment(home, extra),
  });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

/** Runs `ui-verify <args>` in a folder as a new process. */
export function spawnVerify(
  home: string,
  cwd: string,
  args: string[],
  extra: Record<string, string> = {},
  input?: string,
): Run {
  const result = spawnSync(bun, [join(repositoryRoot, "src", "cli", "ui-verify.ts"), ...args], {
    cwd,
    input,
    encoding: "utf8",
    env: environment(home, extra),
  });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

/**
 * Runs `ui-verify <args>` in a folder. The commands about a review run in this process; any other, such as
 * `check`, starts the real command, as `spawnVerify` always does.
 */
export function runVerify(
  home: string,
  cwd: string,
  args: string[],
  extra: Record<string, string> = {},
  input?: string,
): Run {
  const [command, ...rest] = args;
  if (command === "handoff") return inProcess(home, cwd, extra, input, (io) => handoffMain(rest, io));
  if (command === "review") return inProcess(home, cwd, extra, input, (io) => reviewMain(rest, io));
  if (command === "hold") return inProcess(home, cwd, extra, input, (io) => holdMain(rest, io));
  return spawnVerify(home, cwd, args, extra, input);
}

/** Every row of one of the state folder's `.jsonl` files, or none when it does not exist. */
export function rows<Row = Record<string, unknown>>(home: string, file: string): Row[] {
  const path = join(home, file);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Row);
}

/** Writes `config.json` naming the live projects. */
export function configure(home: string, live: string[], more: Record<string, unknown> = {}) {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.json"), `${JSON.stringify({ live, ...more }, null, 2)}\n`);
}

let transcripts = 0;

/** A Claude Code subagent transcript in which a reviewer opened `images` with `Read` and then wrote `report`. */
export function claudeReviewerTranscript(
  folder: string,
  images: string[],
  report: string,
  ran: { model?: string; effort?: string } = {},
): string {
  const lines: unknown[] = [{ type: "user", message: { role: "user", content: images.join("\n") } }];
  images.forEach((image, index) => {
    const use = {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: `toolu_${index}`, name: "Read", input: { file_path: image } }],
      },
    };
    // The host writes each tool call twice while it streams.
    lines.push(use, use, {
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: `toolu_${index}`,
            content: [{ type: "image", source: { type: "base64", data: tinyPng.toString("base64") } }],
          },
        ],
      },
    });
  });
  lines.push({
    type: "assistant",
    effort: ran.effort,
    message: { role: "assistant", model: ran.model, content: [{ type: "text", text: report }] },
  });
  const path = join(folder, `agent-${++transcripts}.jsonl`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  return path;
}

/**
 * A Codex subagent rollout. With a `role`, the spawn message names that Loupe role file; with `role: null` it
 * names none, which is all the hold can see of a message the desktop app encrypts. `task` is the name the parent
 * gave the subagent, and `reads` a role file the subagent reads with a command of its own.
 */
export function codexReviewerRollout(
  folder: string,
  options: {
    role: "first-look" | "ui-reviewer" | null;
    images: string[];
    report: string;
    task?: string;
    reads?: "first-look" | "ui-reviewer";
    /** Further scripts the subagent ran, as it wrote them. */
    scripts?: string[];
    /**
     * How each `view_image` call was answered. `shown` is the host's answer when the image opened: the script's
     * output and the image itself. `failed` is its answer when the file could not be opened, `text` an answer with
     * no image in it, `huge` an answer too long for the hold to read, and `none` no answer at all.
     */
    views?: "shown" | "failed" | "text" | "huge" | "none";
    ran?: { model?: string; effort?: string };
  },
): string {
  const roleFileOf = (role: string) => `/plugins/cache/example/loupe/0.0.0/agents/${role}.md`;
  const message = (role: string, text: string, kind = "input_text") => ({
    type: "response_item",
    payload: { type: "message", role, content: [{ type: kind, text }] },
  });
  const completed = { type: "input_text", text: "Script completed\nWall time 0.0 seconds\nOutput:\n" };
  const picture = (bytes: number) => ({
    type: "input_image",
    image_url: `data:image/png;base64,${tinyPng.toString("base64")}${"A".repeat(bytes)}`,
  });
  const answers: Record<NonNullable<typeof options.views>, unknown[] | null> = {
    shown: [completed, picture(0)],
    failed: [
      {
        type: "input_text",
        text: "Script failed\nWall time 0.0 seconds\nOutput:\n\nScript error:\nunable to locate image at `/captures/missing.png`: No such file or directory (os error 2)",
      },
    ],
    text: [completed],
    // Longer than the longest line the hold reads.
    huge: [completed, picture(5 * 1024 * 1024)],
    none: null,
  };
  const call = (id: string, input: string, output: unknown[] | null = [completed]) => [
    { type: "response_item", payload: { type: "custom_tool_call", status: "completed", call_id: id, name: "exec", input } },
    ...(output ? [{ type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output } }] : []),
  ];
  const lines: unknown[] = [
    {
      type: "session_meta",
      payload: { id: "child", thread_source: "subagent", cwd: folder, agent_path: `/root/${options.task ?? "helper"}` },
    },
    ...(options.ran ? [{ type: "turn_context", payload: { cwd: folder, ...options.ran } }] : []),
    message("developer", "You are Codex."),
    message("user", "# AGENTS.md instructions\n\nPlan first for non-trivial work."),
    message(
      "user",
      options.role
        ? `Follow the role file exactly: ${roleFileOf(options.role)}. Review these images: ${options.images.join(" and ")}`
        : `Describe these images in one sentence each: ${options.images.join(" and ")}`,
    ),
  ];
  if (options.reads)
    lines.push(...call("call_role", `const r = await tools.exec_command({cmd:"sed -n '1,240p' ${roleFileOf(options.reads)}"});\ntext(r.output);\n`));
  options.images.forEach((image, index) => {
    lines.push(
      ...call(
        `call_${index}`,
        `const r = await tools.view_image({path:${JSON.stringify(image)}});\nimage(r.image_url);\n`,
        answers[options.views ?? "shown"],
      ),
    );
  });
  (options.scripts ?? []).forEach((source, index) =>
    lines.push(
      ...call(
        `call_script_${index}`,
        source,
        // A script that opens images is answered like any other call that does; one that opens none gets text.
        source.includes("tools.view_image(") ? answers[options.views ?? "shown"] : [completed],
      ),
    ),
  );
  lines.push(message("assistant", options.report, "output_text"));
  const path = join(folder, `rollout-${++transcripts}.jsonl`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  return path;
}

/** The input a host hands a hook when a session starts. */
export const sessionStart = (session: string, cwd: string, source = "startup") => ({
  hook_event_name: "SessionStart",
  session_id: session,
  cwd,
  source,
});

/** The input a host hands a hook when the main agent stops. */
export const stop = (
  host: Host,
  session: string,
  cwd: string,
  more: { message?: string; backgroundTasks?: unknown[]; agentId?: string } = {},
) => ({
  hook_event_name: "Stop",
  session_id: session,
  cwd,
  ...(host === "claude" ? { prompt_id: "prompt-1", background_tasks: more.backgroundTasks ?? [] } : { turn_id: "turn-1" }),
  stop_hook_active: false,
  last_assistant_message: more.message ?? "Done.",
  ...(more.agentId ? { agent_id: more.agentId } : {}),
});

/** The input a host hands a hook when a subagent stops. On Codex every subagent has the type `default`. */
export const subagentStop = (
  host: Host,
  session: string,
  cwd: string,
  options: { agentType?: string; transcript: string; words: string; agentId?: string },
) => ({
  hook_event_name: "SubagentStop",
  session_id: session,
  cwd,
  ...(host === "claude" ? { prompt_id: "prompt-1" } : { turn_id: "turn-child" }),
  agent_id: options.agentId ?? "agent-1",
  agent_type: options.agentType ?? (host === "claude" ? "loupe:first-look" : "default"),
  agent_transcript_path: options.transcript,
  last_assistant_message: options.words,
  stop_hook_active: false,
});

/** The input Claude Code hands a hook before one of the artifact publishing tools runs. */
export const publish = (
  session: string,
  cwd: string,
  tool: "publish_files" | "publish_version" | "edit_version",
  toolInput: Record<string, unknown>,
) => ({
  hook_event_name: "PreToolUse",
  session_id: session,
  cwd,
  prompt_id: "prompt-1",
  tool_name: `mcp__claude-artifacts__${tool}`,
  tool_input: toolInput,
  tool_use_id: "toolu_publish",
});
