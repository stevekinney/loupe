/**
 * The hold: what a host's hook asks when a session starts, a subagent stops, the main agent stops, or a page is
 * about to be published. It compares files, not tool calls, so an edit made by a shell command counts like any
 * other. Everywhere it logs what it found; in a project listed as live it also sends the agent back, once.
 *
 * Every function here returns the one JSON object the hook prints. `{}` lets the host carry on.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { saveReview, writeBaseline } from "../review/record";
import { type Opened, readTranscript, reviewerFromAgentType, rolloutReviewer } from "../review/transcript";
import {
  type Changed,
  type Checkout,
  changedSince,
  checkoutAt,
  commitExists,
  inProject,
  leftElsewhere,
  projectFolder,
  stateKey,
} from "./git";
import { interfaceMatcher } from "./patterns";
import { assess, reviewsOf } from "./state";
import {
  type Decision,
  type HoldRow,
  type Host,
  type Outcome,
  type Review,
  type Settings,
  appendRow,
  appendSession,
  baselineFor,
  holdsFile,
  readReviews,
  readRows,
  readSession,
} from "./store";

export type Answer = Record<string, unknown>;

export type Context = {
  home: string;
  host: Host;
  settings: Settings;
  now: Date;
  /** Milliseconds since the command started, for the log. */
  elapsed: () => number;
  /** The folder the running script is in, to name the hand-off command beside it. */
  scriptFolder: string | null;
  version: string;
};

type Input = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

const sixHours = 6 * 60 * 60 * 1000;

/** `a, b and 3 more`, naming at most `limit` files. */
const named = (files: string[], limit: number) =>
  files.length > limit ? `${files.slice(0, limit).join(", ")} and ${files.length - limit} more` : files.join(", ");

/** A word as a shell reads it whole, whatever it holds. */
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * How to end the message with the report line. The command is given as the agent can run it: the script beside
 * this one, run by the runtime that is running this one, which the agent's own shell may not have on its path.
 * Where no such script is, no command is named, because none would run.
 */
function reportLineStep(context: Context, session: string): string {
  const named = /^[\w.:-]+$/.test(session) ? ` --session ${session}` : "";
  const script = context.scriptFolder ? join(context.scriptFolder, "ui-verify.mjs") : null;
  if (script && existsSync(script))
    return `Then end your message with the line this prints: ${quoted(process.execPath)} ${quoted(script)} handoff${named}.`;
  return `Then end your message with Loupe's report line: run the hand-off command the ui-verify skill gives${named ? `, with${named} added` : ""}.`;
}

const hostNote = (host: Host) =>
  host === "claude"
    ? " (the loupe:first-look agent)"
    : " (a fresh read-only subagent named loupe_first_look, whose message starts with the full path of Loupe's agents/first-look.md)";

const cannotReview = `If a review can't run, end with "Not reviewed by Loupe:" and the reason.`;

function firstMessage(context: Context, session: string, files: string[]): string {
  return `Loupe has not reviewed the interface files you changed: ${named(files, 8)}. Before you hand this over, capture only the pages you changed, at one phone width and one desktop width, and have Loupe's first look review them${hostNote(context.host)}. Fix findings in what you changed and list the rest for the owner. ${reportLineStep(context, session)} ${cannotReview}`;
}

function lastMessage(context: Context, session: string, files: string[]): string {
  return `You changed interface files after Loupe's last review: ${named(files, 8)}. Capture the pages they render once more, at one phone width and one desktop width, and have Loupe's first look review the new captures once${hostNote(context.host)}. Fix findings in what you changed and list the rest for the owner. ${reportLineStep(context, session)} This is the last time Loupe holds this hand-off: if you change files again after that review, say which and stop. ${cannotReview}`;
}

/** Why the newest review does not count, said before the hold's own message. */
const staleNote = (review: Review) =>
  review.images.length === 0
    ? "Loupe's last reviewer opened no image, so its review does not count. "
    : "Loupe's last review looked at images made before your last change, so it does not count. ";

const retryNote = `If a review can't run, publish again and end your message with "Not reviewed by Loupe:" and the reason. A second attempt with the same files goes through.`;

const refusalMessage = (files: string[]) =>
  `Loupe has not reviewed these pages since they last changed: ${named(files, 8)}. Before you publish, capture each one (a canvas board at its own width, any other page at one phone width and one desktop width) and have Loupe's first look review the captures (the loupe:first-look agent). Fix what it finds in these pages, then publish again. ${retryNote}`;

// A second refusal follows a change to the pages, whether or not a reviewer ran in between, so it claims no
// earlier look.
const lastRefusalMessage = (files: string[]) =>
  `Loupe has still not reviewed these pages as they are now: ${named(files, 8)}. Capture each one as it is now and have Loupe's first look review those captures (the loupe:first-look agent), then publish again. This is the last time Loupe refuses this publish: if you change the pages again after that review, say which and publish. ${retryNote}`;

/** The project a checkout belongs to, and whether the hold may send an agent back there. */
function projectOf(context: Context, checkout: Checkout | null): { project: string | null; live: boolean } {
  if (!checkout) return { project: null, live: false };
  return {
    project: basename(projectFolder(checkout)) || basename(checkout.root),
    live: context.settings.live.some((project) => inProject(checkout, project)),
  };
}

type Logged = Partial<HoldRow> & Pick<HoldRow, "event" | "state" | "outcome">;

/** Appends a row to the log every session shares. */
export function log(context: Context, session: string | null, row: Logged) {
  const full: HoldRow = {
    at: context.now.toISOString(),
    host: context.host,
    session,
    root: null,
    project: null,
    live: false,
    stateKey: null,
    would: null,
    reason: null,
    files: [],
    fileCount: 0,
    review: null,
    shared: false,
    reportLine: false,
    message: null,
    ...row,
    ms: Math.round(context.elapsed()),
    version: context.version,
  };
  appendRow(holdsFile(context.home), full);
}

/** True when another session logged a stop in this checkout in the last six hours. */
function sharedCheckout(context: Context, session: string, root: string): boolean {
  const since = context.now.getTime() - sixHours;
  return readRows<HoldRow>(holdsFile(context.home), 256 * 1024).some(
    (row) => row.root === root && row.session !== null && row.session !== session && Date.parse(row.at) >= since,
  );
}

function sessionStart(context: Context, session: string, input: Input): Answer {
  const checkout = checkoutAt(text(input.cwd) ?? "");
  if (!checkout || baselineFor(context.home, session, checkout.root, context.host)) return {};
  const matches = interfaceMatcher(context.settings.interfaceFiles);
  writeBaseline(context.home, context.host, session, checkout, text(input.source) ?? "startup", matches, context.now);
  return {};
}

function subagentStop(context: Context, session: string, input: Input): Answer {
  const transcript = text(input.agent_transcript_path);
  let seen: Opened | null = null;
  const opened = () => (seen ??= transcript ? readTranscript(transcript, context.host) : { images: [], unlisted: false });
  let reviewer = context.host === "claude" ? reviewerFromAgentType(input.agent_type) : null;
  if (context.host === "codex") {
    // Every Codex subagent has the same type, so the rollout says whether this one was a reviewer.
    const found = transcript ? rolloutReviewer(transcript) : null;
    if (!found) return {};
    // A message that names the role file, or a command that reads it, is not enough: an agent at work on Loupe
    // has both. A reviewer opens images.
    if (!found.sure && opened().images.length === 0 && !opened().unlisted) return {};
    reviewer = found.reviewer;
  }
  if (!reviewer) return {};
  saveReview({
    home: context.home,
    at: context.now,
    host: context.host,
    session,
    agent: text(input.agent_id),
    reviewer,
    relayed: false,
    cwd: text(input.cwd) ?? process.cwd(),
    words: text(input.last_assistant_message) ?? "",
    transcript,
    message: text(input.prompt_id) ?? text(input.turn_id),
    opened,
    matches: interfaceMatcher(context.settings.interfaceFiles),
  });
  return {};
}

function stop(context: Context, session: string, input: Input): Answer {
  // A subagent's stop is not a hand-off.
  if (input.agent_id) return {};
  const checkout = checkoutAt(text(input.cwd) ?? "");
  if (!checkout) return {};
  const { home, host } = context;
  const { root } = checkout;
  const matches = interfaceMatcher(context.settings.interfaceFiles);
  const { project, live } = projectOf(context, checkout);
  const lastWords = text(input.last_assistant_message) ?? "";
  const decisions = readSession(home, host, session).filter(
    (row): row is Decision => row.kind === "decision" && row.root === root,
  );
  const stops = decisions.filter((row) => row.event === "stop");
  const round = stops.slice(stops.findLastIndex((row) => row.roundEnd) + 1);

  /** Records the answer for this session first, so a hold is counted before the agent is sent back. */
  const decide = (
    decision: { state: string; stateKey: string | null; outcome: Outcome; reason: string | null; roundEnd: boolean },
    more: Partial<HoldRow> = {},
    answer: Answer = {},
  ): Answer => {
    appendSession(home, { kind: "decision", at: context.now.toISOString(), host, session, event: "stop", root, ...decision });
    try {
      log(context, session, {
        event: "stop",
        root,
        project,
        live,
        state: decision.state,
        stateKey: decision.stateKey,
        outcome: decision.outcome,
        reason: decision.reason,
        shared: sharedCheckout(context, session, root),
        reportLine: /^\s*(?:Loupe r-|Not reviewed by Loupe:)/m.test(lastWords),
        message: text(input.prompt_id) ?? text(input.turn_id),
        ...more,
      });
    } catch {
      // The session's own record is what stops a second hold. The shared log is for counting.
    }
    return answer;
  };

  const baseline = baselineFor(home, session, root, host);
  let changed: Changed | null = null;
  if (baseline) {
    try {
      changed = changedSince(checkout, baseline, matches);
    } catch (error) {
      // A baseline whose commit has since been pruned measures nothing. Any other failure is a failure.
      if (baseline.head === null || commitExists(root, baseline.head)) throw error;
    }
  }
  if (!baseline || !changed) {
    writeBaseline(home, host, session, checkout, "stop", matches, context.now);
    return decide({ state: "no-baseline", stateKey: null, outcome: "allow", reason: null, roundEnd: true });
  }

  // Work the session committed on a branch it has since left is not in this folder, so the stop is not held for
  // it. It is logged, once, so that how often this happens can be counted.
  try {
    const left = leftElsewhere(checkout, changed.made, matches);
    const leftKey = left ? stateKey(Object.fromEntries(left.commits.map((commit) => [commit, "left"]))) : null;
    if (left && leftKey !== decisions.findLast((row) => row.event === "elsewhere")?.stateKey) {
      const found = { state: "committed-elsewhere", stateKey: leftKey, outcome: "allow" as const };
      appendSession(home, {
        kind: "decision",
        at: context.now.toISOString(),
        host,
        session,
        event: "elsewhere",
        root,
        ...found,
        reason: null,
        roundEnd: false,
      });
      log(context, session, {
        event: "elsewhere",
        root,
        project,
        live,
        ...found,
        files: left.files.slice(0, 20),
        fileCount: left.files.length,
        message: text(input.prompt_id) ?? text(input.turn_id),
      });
    }
  } catch {
    // A count that cannot be taken must not cost the stop its answer.
  }

  const files = Object.keys(changed.files).sort();
  const key = stateKey(changed.files);
  if (files.length === 0) {
    // Nothing to log, but a round left open by a hold must not carry into the next piece of work.
    if (round.length > 0)
      appendSession(home, {
        kind: "decision",
        at: context.now.toISOString(),
        host,
        session,
        event: "stop",
        root,
        state: "unchanged",
        stateKey: key,
        outcome: "allow",
        reason: null,
        roundEnd: true,
      });
    return {};
  }

  const assessment = assess(reviewsOf(home, root), changed, root, baseline.at, session);
  const { state } = assessment;
  const more = { files: files.slice(0, 20), fileCount: files.length, review: assessment.review };
  if (state === "reviewed" || state === "reviewed-unsaved")
    return decide({ state, stateKey: key, outcome: "allow", reason: null, roundEnd: true }, more);

  const wanted = state === "never-reviewed" ? "hold-first" : "hold-last";
  const tasks = Array.isArray(input.background_tasks) ? (input.background_tasks as Input[]) : [];
  const reviewing = tasks.some(
    (task) => task?.type === "subagent" && task.status === "running" && reviewerFromAgentType(task.agent_type) !== null,
  );
  // A stop while a reviewer is still looking is not the hand-off; the real one follows when it finishes.
  if (reviewing)
    return decide({ state, stateKey: key, outcome: "allow", reason: "review-running", roundEnd: false }, more);
  // The files are as they were when the hold last answered, whatever it answered.
  if (stops.findLast((row) => row.reason !== "review-running")?.stateKey === key)
    return decide({ state, stateKey: key, outcome: "allow", reason: "same-state", roundEnd: true }, more);
  if (!live)
    return decide({ state, stateKey: key, outcome: "allow", reason: "not-live", roundEnd: true }, { ...more, would: wanted });
  const held = round.filter((row) => row.outcome === "hold-first" || row.outcome === "hold-last");
  if (held.length >= 2 || held.some((row) => row.outcome === wanted))
    return decide({ state, stateKey: key, outcome: "allow", reason: "holds-used", roundEnd: true }, more);

  const message =
    (assessment.stale ? staleNote(assessment.stale) : "") +
    (wanted === "hold-first"
      ? firstMessage(context, session, files)
      : lastMessage(context, session, assessment.changedSince));
  return decide({ state, stateKey: key, outcome: wanted, reason: null, roundEnd: false }, more, {
    decision: "block",
    reason: message,
  });
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function publish(context: Context, session: string, input: Input): Answer {
  const tool = text(input.tool_name) ?? "";
  const kind = tool.match(/__(publish_files|publish_version|edit_version)$/)?.[1];
  if (!kind) return {};
  const { home, host } = context;
  const cwd = text(input.cwd) ?? "";
  const checkout = checkoutAt(cwd);
  const root = checkout?.root ?? null;
  const { project, live } = projectOf(context, checkout);
  const shared = { event: "publish" as const, root, project, live, tool, message: text(input.prompt_id) };
  // A page sent as text has no file to compare with a review, so it is only counted.
  if (kind !== "publish_files") {
    log(context, session, { ...shared, state: "inline", outcome: "allow" });
    return {};
  }

  const entries = Array.isArray((input.tool_input as Input | undefined)?.files)
    ? ((input.tool_input as Input).files as Input[])
    : [];
  const pages = [
    ...new Set(
      entries
        .map((entry) => text(entry?.path))
        .filter((path): path is string => path !== null && /\.html?$/i.test(path))
        .map((path) => resolve(cwd || "/", path)),
    ),
  ].filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
  if (pages.length === 0) {
    log(context, session, { ...shared, state: "no-pages", outcome: "allow" });
    return {};
  }

  // A board is built in a scratch folder, not the checkout, so a review counts by who asked for it or where.
  const rows = readReviews(home);
  const saved = new Set(rows.filter((row) => row.kind === "review").map((row) => row.id));
  const ours = rows.filter((row) => row.session === session || (root !== null && row.root === root));
  const reviewOf = (page: string) => {
    const written = statSync(page).mtimeMs;
    return ours.findLast((row) => {
      if (Date.parse(row.at) <= written) return false;
      if (row.kind === "finished") return !saved.has(row.id);
      return row.images.some((image) => image.mtimeMs !== null && image.mtimeMs > written);
    });
  };
  const reviews = pages.map(reviewOf);
  const unreviewed = pages.filter((_, index) => !reviews[index]);
  const more = { files: (unreviewed.length ? unreviewed : pages).slice(0, 20), fileCount: unreviewed.length || pages.length };

  const publishes = readSession(home, host, session).filter(
    (row): row is Decision => row.kind === "decision" && row.event === "publish",
  );
  const decide = (
    decision: { state: string; stateKey: string | null; outcome: Outcome; reason: string | null; roundEnd: boolean },
    extra: Partial<HoldRow> = {},
    answer: Answer = {},
  ): Answer => {
    appendSession(home, { kind: "decision", at: context.now.toISOString(), host, session, event: "publish", root, ...decision });
    const { roundEnd: _, ...logged } = decision;
    try {
      log(context, session, { ...shared, ...more, ...extra, ...logged });
    } catch {
      // As for a stop: the session's own record is the one that matters.
    }
    return answer;
  };

  if (unreviewed.length === 0)
    return decide(
      { state: "reviewed", stateKey: null, outcome: "allow", reason: null, roundEnd: true },
      { review: reviews.at(-1)?.id ?? null },
    );

  const key = stateKey(Object.fromEntries(unreviewed.map((page) => [page, sha256(page)])));
  const state = "unreviewed";
  if (publishes.at(-1)?.stateKey === key)
    return decide({ state, stateKey: key, outcome: "allow", reason: "same-state", roundEnd: true });
  if (!live)
    return decide({ state, stateKey: key, outcome: "allow", reason: "not-live", roundEnd: true }, { would: "refuse" });
  // As at a stop: one refusal, one more when the pages change after that, and then it goes through.
  const refused = publishes
    .slice(publishes.findLastIndex((row) => row.roundEnd) + 1)
    .filter((row) => row.outcome === "refuse").length;
  if (refused >= 2) return decide({ state, stateKey: key, outcome: "allow", reason: "holds-used", roundEnd: true });
  return decide({ state, stateKey: key, outcome: "refuse", reason: null, roundEnd: false }, {}, {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: (refused === 0 ? refusalMessage : lastRefusalMessage)(unreviewed),
    },
  });
}

/** Answers one hook input. Throws when the input cannot be used; the caller turns that into `{}` and a log row. */
export function answer(context: Context, input: Input): Answer {
  const event = text(input.hook_event_name);
  const handlers = new Map([
    ["SessionStart", sessionStart],
    ["SubagentStop", subagentStop],
    ["Stop", stop],
    ["PreToolUse", publish],
  ]);
  const handler = handlers.get(event ?? "");
  if (!handler) return {};
  const session = text(input.session_id);
  if (!session) throw new Error(`The ${event} input names no session.`);
  return handler(context, session, input);
}
