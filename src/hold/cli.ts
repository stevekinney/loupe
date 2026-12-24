/**
 * The hold as a command. Run by a host's hook it must never get in the way: whatever goes wrong, it prints one
 * JSON object, `{}` unless it holds, and exits 0.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pluginManifest from "../../plugins/loupe/.claude-plugin/plugin.json";
import { setDeadline } from "./git";
import { type Answer, type Context, answer, log } from "./hold";
import { type Io, processIo } from "./io";
import { checkSettings } from "./settings";
import { type Host, loupeHome, now, readSettings } from "./store";
import { summary } from "./summary";

export const holdUsage = `ui-hold: Loupe's hold, run by a host's hooks.

  ui-hold --host claude|codex   reads one hook input as JSON on standard input, prints one JSON object, exits 0
  ui-hold --summary             prints what the log holds: stops, holds, how long they cost, errors
  ui-hold --check-settings      prints each entry of the settings file; exits 1 when one is unusable
  ui-hold --help                prints this

It answers four events: SessionStart, SubagentStop, Stop and PreToolUse (for the artifact publishing tools). It
prints {} unless it holds a stop or refuses a publish, and it does that only in a project listed under "live" in
the settings file. State lives in the folder LOUPE_HOME names, ~/.loupe by default.`;

/** The whole of the time the hold may spend on git. A host waits ten seconds for a hook. */
const limit = 8000;

/**
 * Answers one hook input, given as the text the host wrote. Returns the one JSON object to print, and never
 * throws: whatever goes wrong, the answer is `{}` and the log says why.
 */
export function answerHook(
  host: Host,
  raw: string,
  env: NodeJS.ProcessEnv = process.env,
  started = performance.now(),
): string {
  let result: Answer = {};
  let session: string | null = null;
  const context = (): Context => {
    const home = loupeHome(env);
    return {
      home,
      host,
      settings: readSettings(home).settings,
      now: now(env),
      elapsed: () => performance.now() - started,
      scriptFolder: dirname(fileURLToPath(import.meta.url)),
      version: pluginManifest.version,
    };
  };
  try {
    setDeadline(Date.now() + limit);
    const input: unknown = JSON.parse(raw);
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("The hook input is not an object.");
    const fields = input as Record<string, unknown>;
    session = typeof fields.session_id === "string" ? fields.session_id : null;
    result = answer(context(), fields);
  } catch (error) {
    result = {};
    try {
      log(context(), session, {
        event: "error",
        state: "error",
        outcome: "allow",
        error: String((error as Error)?.message ?? error).slice(0, 500),
      });
    } catch {
      // Nowhere to write. The host still gets its answer.
    }
  } finally {
    setDeadline(Number.POSITIVE_INFINITY);
  }
  try {
    return JSON.stringify(result);
  } catch {
    return "{}";
  }
}

/** `ui-hold …` and `ui-verify hold …`. Returns the exit code. */
export function holdMain(args: string[], io: Io = processIo(), started = performance.now()): number {
  const at = args.indexOf("--host");
  if (at !== -1) {
    let raw = "";
    try {
      raw = io.input();
    } catch {
      raw = "";
    }
    // A hook entry with a mistyped host must still answer the host, and say nothing else.
    io.out(answerHook(args[at + 1] === "codex" ? "codex" : "claude", raw, io.env, started));
    return 0;
  }
  if (args.includes("--help") || args.includes("-h")) {
    io.out(holdUsage);
    return 0;
  }
  if (args.includes("--summary")) {
    io.out(summary(loupeHome(io.env)).join("\n"));
    return 0;
  }
  if (args.includes("--check-settings")) {
    const { lines, valid } = checkSettings(loupeHome(io.env));
    io.out(lines.join("\n"));
    return valid ? 0 : 1;
  }
  io.err(holdUsage);
  return 2;
}
