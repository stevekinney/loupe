/**
 * The model calls behind the reviewer calibration and the score: a minimal Anthropic Messages API client, which can
 * go through OpenRouter, and the switch that sends a review to Codex instead. Importing it does nothing.
 *
 * - `review` is a tool loop that gives the model Read, Grep and Glob over the plugin folder, which is what the
 *   ui-reviewer agent has in Claude Code.
 * - `look` runs one named setup of the first look over one page's images.
 * - `askForJson` gets an answer in a fixed shape, for a judge.
 *
 * The key comes from ANTHROPIC_API_KEY; run a script that uses this under `with-anthropic-credentials`. A call through
 * OpenRouter takes OPENROUTER_API_KEY instead.
 *
 * No call names a fallback model: a score has to come from the model it is recorded under, so a refusal is reported
 * as a review that did not finish.
 *
 * The tools approximate Claude Code's: Grep takes `pattern`, `path` and `context` (lines either side), and every
 * path must resolve inside the allowed root.
 */
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { repositoryRoot } from "../generate/generate";
import type { Page } from "./corpus";
import type { Finished, Unfinished, Usage } from "./result";

export const reviewerModel = "claude-sonnet-5-5";
export const judgeModel = "claude-haiku-5-5";

const maxToolTurns = 20;
const maxToolOutput = 30_000;

type MediaType = "image/png" | "image/webp" | "image/jpeg";

export type Block =
  | { type: "text"; text: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      tool_use_id: string;
      content: string;
      is_error?: boolean;
    }
  | {
      type: "image";
      source: { type: "base64"; media_type: MediaType; data: string };
    };

type Message = { role: "user" | "assistant"; content: string | Block[] };

type ApiResponse = {
  model: string;
  content: Block[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number; cost?: number };
};

export const tools = [
  {
    name: "Read",
    description:
      "Read a text file. file_path must be absolute and inside the plugin folder.",
    input_schema: {
      type: "object",
      properties: { file_path: { type: "string" } },
      required: ["file_path"],
    },
  },
  {
    name: "Grep",
    description:
      "Search files for a regular expression (extended syntax). Returns matching lines with line numbers and `context` lines either side.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: {
          type: "string",
          description: "A file or folder inside the plugin folder.",
        },
        context: {
          type: "integer",
          description: "Lines of context before and after each match.",
        },
      },
      required: ["pattern", "path"],
    },
  },
  {
    name: "Glob",
    description:
      "List files under the plugin folder matching a glob such as skills/ui-rules/references/*.md.",
    input_schema: {
      type: "object",
      properties: { pattern: { type: "string" } },
      required: ["pattern"],
    },
  },
] as const;

/** Resolves `path` and refuses anything that escapes `root`, including through a symlink. */
export function resolveInside(root: string, path: string): string {
  const absolute = isAbsolute(path) ? path : resolve(root, path);
  const real = realpathSync(absolute);
  const inside = relative(realpathSync(root), real);
  if (inside.startsWith("..") || isAbsolute(inside))
    throw new Error(`${path} is outside ${root}`);
  return real;
}

const truncate = (text: string) =>
  text.length > maxToolOutput
    ? `${text.slice(0, maxToolOutput)}\n[truncated]`
    : text;

/** Runs one tool call against `root`. Errors come back as text for the model to read, never as exceptions. */
export function runTool(
  root: string,
  name: string,
  input: Record<string, unknown>,
): { content: string; isError: boolean } {
  try {
    if (name === "Read") {
      const path = resolveInside(root, String(input.file_path ?? ""));
      if (statSync(path).isDirectory()) throw new Error(`${path} is a folder`);
      return { content: truncate(readFileSync(path, "utf8")), isError: false };
    }
    if (name === "Grep") {
      const path = resolveInside(root, String(input.path ?? root));
      const context = Math.max(0, Math.min(10, Number(input.context ?? 0)));
      const result = spawnSync(
        "grep",
        ["-rnE", `-C${context}`, "--", String(input.pattern ?? ""), path],
        { encoding: "utf8" },
      );
      // grep exits 1 for "no match", which is a result, not an error.
      if (result.status === 1)
        return { content: "No matches.", isError: false };
      if (result.status !== 0)
        throw new Error(result.stderr.trim() || "grep failed");
      return { content: truncate(result.stdout), isError: false };
    }
    if (name === "Glob") {
      const matches = [
        ...new Bun.Glob(String(input.pattern ?? "")).scanSync({ cwd: root }),
      ]
        .slice(0, 200)
        .map((file) => join(root, file));
      return { content: matches.join("\n") || "No files.", isError: false };
    }
    throw new Error(`unknown tool ${name}`);
  } catch (error) {
    return { content: (error as Error).message, isError: true };
  }
}

/** Sends one request body and returns the answer. Tests pass their own, so none of them reaches the network. */
export type Transport = (body: unknown) => Promise<ApiResponse>;

/** The company a call goes through. */
export const routes = ["anthropic", "openrouter"] as const;
export type Route = (typeof routes)[number];

/**
 * OpenRouter's name for each model a score uses, and the one company that may serve it. To try another model, add its
 * row here, its price in replay.ts and a setup that names it. `zdr` holds it to a host that keeps nothing it is sent.
 */
const openRouterModels: Record<
  string,
  {
    name: string;
    host: string;
    provider: string;
    zdr?: boolean;
    reasoning?: "effort" | "enabled";
  }
> = {
  "claude-sonnet-5-6": {
    name: "anthropic/claude-sonnet-5.6",
    host: "anthropic",
    provider: "Anthropic",
  },
  "claude-opus-5-6": {
    name: "anthropic/claude-opus-5.6",
    host: "anthropic",
    provider: "Anthropic",
  },
  "inkling-2-mini": {
    name: "thinkingmachines/inkling-2-mini",
    host: "deepinfra/fp4",
    provider: "DeepInfra",
    zdr: true,
    reasoning: "effort",
  },
  "inkling-2-small": {
    name: "thinkingmachines/inkling-2-small",
    host: "deepinfra/fp4",
    provider: "DeepInfra",
    zdr: true,
    reasoning: "effort",
  },
  "qwen4-35b-a3b": {
    name: "qwen/qwen4-35b-a3b",
    host: "deepinfra/fp4",
    provider: "DeepInfra",
    zdr: true,
    reasoning: "effort",
  },
  "gemma-4-26b-a4b-it": {
    name: "google/gemma-4-26b-a4b-it",
    host: "coreweave/bf16",
    provider: "CoreWeave",
    zdr: true,
    reasoning: "enabled",
  },
  "glm-4.6v": {
    name: "z-ai/glm-4.6v",
    host: "z-ai/fp8",
    provider: "Z.AI",
    zdr: true,
    reasoning: "enabled",
  },
};

export function providerFor(host: Setup["host"], model: string | null, route: Route): string {
  if (host === "codex") return "OpenAI (Codex)";
  if (route === "anthropic") return "Anthropic";
  const endpoint = model ? openRouterModels[model] : undefined;
  if (!endpoint) throw new Error(`no OpenRouter name for the model ${model}`);
  return `${endpoint.host} via OpenRouter`;
}

type ReviewRequest = {
  model: string;
  max_tokens: number;
  output_config: { effort: Effort };
  system: string;
  messages: { role: "user"; content: Block[] }[];
};

type ChatResponse = {
  model: string;
  provider?: string;
  error?: unknown;
  choices: {
    finish_reason: string;
    message: { content: string | null };
  }[];
  usage: { prompt_tokens: number; completion_tokens: number; cost?: number };
};

function chatAnswer(answer: ChatResponse): ApiResponse {
  const choice = answer.choices[0];
  return {
    model: answer.model,
    stop_reason: choice?.finish_reason === "stop" ? "end_turn" : choice?.finish_reason ?? "empty",
    content: choice?.message.content ? [{ type: "text", text: choice.message.content }] : [],
    usage: {
      input_tokens: answer.usage.prompt_tokens,
      output_tokens: answer.usage.completion_tokens,
      cost: answer.usage.cost,
    },
  };
}

/** The request that sends `body` through `route`, reading its key from `environment`. */
export function requestThrough(
  route: Route,
  body: { model: string },
  environment: Record<string, string | undefined> = process.env,
  allowRetention = false,
): { url: string; headers: Record<string, string>; body: string } {
  const headers = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (route === "anthropic") {
    if (!body.model.startsWith("claude-"))
      throw new Error(`${body.model} is only served through openrouter`);
    const key = environment.ANTHROPIC_API_KEY;
    if (!key)
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Run this under `with-anthropic-credentials`.",
      );
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: { ...headers, "x-api-key": key },
      body: JSON.stringify(body),
    };
  }
  const key = environment.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set.");
  const model = openRouterModels[body.model];
  if (!model) throw new Error(`no OpenRouter name for the model ${body.model}`);
  const provider = {
    only: [model.host],
    allow_fallbacks: false,
    data_collection: "deny",
    ...(model.zdr && !allowRetention ? { zdr: true } : {}),
    ...(model.reasoning ? { require_parameters: true } : {}),
  };
  const plugins = ["web", "response-healing", "context-compression"].map((id) => ({
    id,
    enabled: false,
  }));
  if (model.reasoning) {
    const { system, messages, max_tokens, output_config } = body as ReviewRequest;
    const reasoning = model.reasoning === "enabled"
      ? { enabled: output_config.effort === "on" }
      : { effort: output_config.effort };
    if (model.reasoning === "enabled" && !["on", "off"].includes(output_config.effort))
      throw new Error(`${body.model} requires an explicit effort of on or off`);
    return {
      url: "https://openrouter.ai/api/v1/chat/completions",
      headers: { ...headers, authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: model.name,
        provider,
        plugins,
        reasoning,
        max_tokens,
        messages: [
          { role: "system", content: system },
          ...messages.map(({ role, content }) => ({
            role,
            content: content.map((block) => {
              if (block.type === "text") return block;
              if (block.type !== "image") throw new Error("unexpected review content");
              const { media_type, data } = block.source;
              return { type: "image_url", image_url: { url: `data:${media_type};base64,${data}` } };
            }),
          })),
        ],
      }),
    };
  }
  return {
    url: "https://openrouter.ai/api/v1/messages",
    headers: { ...headers, authorization: `Bearer ${key}` },
    body: JSON.stringify({ ...body, model: model.name, provider, plugins }),
  };
}

/** Sends requests through `route`. An OpenRouter answer from any company but the one named for the model is refused. */
export const sendThrough =
  (route: Route, allowRetention = false): Transport =>
  async (body) => {
    const name = route === "anthropic" ? "Anthropic API" : "OpenRouter";
    const { model } = body as { model: string };
    const request = requestThrough(route, body as { model: string }, process.env, allowRetention);
    const provider = openRouterModels[model]?.provider;
    for (let attempt = 0; ; attempt += 1) {
      let failure: string;
      try {
        const response = await fetch(request.url, {
          method: "POST",
          headers: request.headers,
          body: request.body,
        });
        if (response.ok) {
          const answer = (await response.json()) as
            | (ApiResponse & { provider?: string; error?: unknown })
            | ChatResponse;
          if (!answer.error) {
            if (route === "anthropic" || answer.provider === provider)
              return "choices" in answer ? chatAnswer(answer) : answer;
            failure = `OpenRouter answered from ${answer.provider ?? "an unnamed provider"}, not ${provider}`;
            attempt = 3;
          } else {
            // OpenRouter answers 200 with only an error when the provider fails late, which is worth another try.
            failure = `${name}: ${JSON.stringify(answer.error).slice(0, 300)}`;
          }
        } else {
          failure = `${name} ${response.status}: ${(await response.text()).slice(0, 300)}`;
          if (![429, 500, 502, 503, 529].includes(response.status)) attempt = 3;
        }
      } catch (error) {
        failure = `${name}: ${(error as Error).message}`;
      }
      if (attempt >= 3) throw new Error(failure);
      await new Promise((done) => setTimeout(done, 2000 * 2 ** attempt));
    }
  };

const post = sendThrough("anthropic");

/** The image type from the file's first bytes, since a capture's name can lie about it. */
export function mediaType(bytes: Uint8Array): MediaType {
  const start = Buffer.from(bytes.subarray(0, 12));
  if (start.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (start[0] === 0xff && start[1] === 0xd8) return "image/jpeg";
  if (
    start.subarray(0, 4).toString("latin1") === "RIFF" &&
    start.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  throw new Error("not a PNG, WebP or JPEG image");
}

export function imageBlock(path: string): Block {
  const bytes = readFileSync(path);
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: mediaType(bytes),
      data: bytes.toString("base64"),
    },
  };
}

const textOf = (blocks: Block[]) =>
  blocks
    .filter(
      (block): block is Extract<Block, { type: "text" }> =>
        block.type === "text",
    )
    .map((block) => block.text)
    .join("\n");

/** One answer with no tools: used for the judge. */
export async function ask(
  model: string,
  prompt: string,
  // The models think by default and thinking counts against max_tokens, so a tiny limit returns no text at all.
  maxTokens = 2048,
): Promise<{ text: string; usage: Usage }> {
  const response = await post({
    model,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: prompt }],
  });
  return {
    text: textOf(response.content),
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
  ...(response.usage.cost === undefined ? {} : { billedCost: response.usage.cost }),
    },
  };
}

/** The reviewer: instructions as the system prompt, one capture as an image, and tools over `root` until it answers. */
export async function review(options: {
  model: string;
  system: string;
  task: string;
  imagePath: string;
  root: string;
}): Promise<{ text: string; usage: Usage }> {
  const messages: Message[] = [
    {
      role: "user",
      content: [
        imageBlock(options.imagePath),
        { type: "text", text: options.task },
      ],
    },
  ];
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  for (let turn = 0; turn < maxToolTurns; turn += 1) {
    const response = await post({
      model: options.model,
      max_tokens: 8192,
      system: options.system,
      tools,
      messages,
    });
    usage.inputTokens += response.usage.input_tokens;
    usage.outputTokens += response.usage.output_tokens;
    if (response.stop_reason !== "tool_use")
      return { text: textOf(response.content), usage };
    messages.push({ role: "assistant", content: response.content });
    messages.push({
      role: "user",
      content: response.content
        .filter(
          (block): block is Extract<Block, { type: "tool_use" }> =>
            block.type === "tool_use",
        )
        .map((call) => {
          const result = runTool(options.root, call.name, call.input);
          return {
            type: "tool_result" as const,
            tool_use_id: call.id,
            content: result.content,
            ...(result.isError ? { is_error: true } : {}),
          };
        }),
    });
  }
  throw new Error(
    `the reviewer used all ${maxToolTurns} tool turns without answering`,
  );
}

/** An agent file's body with the plugin root filled in, since neither Codex nor the API fills in `${CLAUDE_PLUGIN_ROOT}`. */
export function agentBrief(agent: "first-look" | "ui-reviewer"): string {
  const plugin = join(repositoryRoot, "plugins", "loupe");
  return readFileSync(join(plugin, "agents", `${agent}.md`), "utf8")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", plugin);
}

/** Runs `codex exec` read-only with the prompt on standard input; `-i` is variadic and would swallow a prompt argument. */
export async function codex(
  prompt: string,
  cwd: string,
  images: string[] = [],
  selection?: Pick<Setup, "model" | "effort">,
): Promise<{ text: string; usage: Usage }> {
  const folder = mkdtempSync(join(tmpdir(), "loupe-codex-out-"));
  const output = join(folder, "message.md");
  try {
    const child = Bun.spawn(
      [
        "codex",
        "exec",
        "-s",
        "read-only",
        "-C",
        cwd,
        "--skip-git-repo-check",
        "--ephemeral",
        "--json",
        ...(selection?.model ? ["--ignore-user-config", "--ignore-rules"] : []),
        ...(selection?.model ? ["--model", selection.model] : []),
        ...(selection?.effort ? ["-c", `model_reasoning_effort=${JSON.stringify(selection.effort)}`] : []),
        "-o",
        output,
        ...images.flatMap((image) => ["-i", image]),
      ],
      { stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe" },
    );
    const [events, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (code !== 0)
      throw new Error(
        `codex exited ${code}: ${stderr.trim().split("\n").at(-1)}`,
      );
    const completed = events
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line))
      .findLast((event) => event.type === "turn.completed");
    if (!completed?.usage)
      throw new Error("Codex did not report a completed turn with usage");
    return {
      text: await Bun.file(output).text(),
      usage: usageOf(completed),
    };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export const efforts = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent", "on", "off"] as const;
export type Effort = (typeof efforts)[number];

/** One way of reviewing a page. Everything that can move a score is a field here, and the result file records it. */
export type Setup = {
  name: string;
  host: "anthropic" | "codex";
  /** Null where the host picks its own model. */
  model: string | null;
  effort: Effort | null;
  brief: () => string;
  /** The files handed over, by name beside page.json. */
  images: (page: Page) => string[];
  /** The message sent with the images. */
  task: (page: Page) => string;
};

const attached =
  "The image files are attached to this message and already open, so there is nothing to Read.";

const shipped: Setup = {
  name: "shipped",
  host: "anthropic",
  // What the first look ran on in December 2026, from its transcripts. A live one runs on what the agent picks.
  model: "claude-sonnet-5-6",
  effort: "medium",
  brief: () => agentBrief("first-look"),
  images: (page) => [page.whole],
  task: (page) =>
    `Give your first look at this page as it is now: ${page.whole}\n\n${attached}`,
};

const slices: Setup = {
  ...shipped,
  name: "slices",
  images: (page) => [page.whole, ...page.parts],
  task: (
    page,
  ) => `Give your first look at one page. These image files all show the same page as it is now:
${[
  `- The whole page (reaches you scaled down when it is tall): ${page.whole}`,
  ...page.parts.map(
    (part, index) =>
      `- Screen-height piece ${index + 1} of ${page.parts.length}, at full size, counted from the top: ${part}`,
  ),
].join("\n")}

${attached} Report on the page as one thing, not file by file: your blunt first sentence, one verdict (ship, fix or mess), and at most eight findings, worst first. For each finding say where on the page it is, what is wrong with the evidence you can see, and what it should be.`,
};

/** The setups a replay can name. */
export const setups: Record<string, Setup> = {
  shipped,
  "shipped-codex": {
    ...shipped,
    name: "shipped-codex",
    host: "codex",
    model: null,
    effort: null,
  },
  slices,
};

/** Thinking counts against this, so a small limit would cut a review off before it says anything. */
const maxAnswerTokens = 16_000;

const none: Usage = { inputTokens: 0, outputTokens: 0 };

const usageOf = (response: ApiResponse): Usage => ({
  inputTokens: response.usage.input_tokens,
  outputTokens: response.usage.output_tokens,
  ...(response.usage.cost === undefined ? {} : { billedCost: response.usage.cost }),
});

/** The answer's text, or why there is none to trust: it was cut off, refused, empty or stopped for another reason. */
function settle(response: ApiResponse): Finished | Unfinished {
  if (response.stop_reason !== "end_turn")
    return { finished: false, reason: `stopped: ${response.stop_reason}` };
  const text = textOf(response.content).trim();
  return text
    ? { finished: true, text, model: response.model }
    : { finished: false, reason: "the answer was empty" };
}

/**
 * One review of one page by one setup. `rules` is text the page is held to as well, such as a project's design rules.
 * An answer that did not finish comes back as such; a request that failed throws.
 */
export async function look(
  setup: Setup,
  page: Page,
  folder: string,
  options: { rules?: string; transport?: Transport } = {},
): Promise<{ answer: Finished | Unfinished; usage: Usage }> {
  const files = setup.images(page).map((file) => join(folder, file));
  const task = options.rules
    ? `Hold the page to these standing design rules as well as to your own eye. A broken rule is a finding even when the page looks tidy, and it outranks a fault you had to hunt for.\n\n${options.rules}\n\n${setup.task(page)}`
    : setup.task(page);
  if (setup.host === "codex") {
    const emptyDirectory = mkdtempSync(join(tmpdir(), "loupe-codex-input-"));
    const result = await codex(
      `${setup.brief()}\n\n${task}`,
      emptyDirectory,
      files,
      setup,
    ).finally(() => rmSync(emptyDirectory, { recursive: true, force: true }));
    const text = result.text.trim();
    return {
      answer: text
        ? { finished: true, text, model: setup.model ?? "codex" }
        : { finished: false, reason: "the answer was empty" },
      usage: result.usage,
    };
  }
  const response = await (options.transport ?? post)({
    model: setup.model,
    max_tokens: maxAnswerTokens,
    output_config: { effort: setup.effort },
    system: setup.brief(),
    messages: [
      {
        role: "user",
        content: [
          ...files.flatMap((file): Block[] => [
            { type: "text", text: basename(file) },
            imageBlock(file),
          ]),
          { type: "text", text: task },
        ],
      },
    ],
  });
  return { answer: settle(response), usage: usageOf(response) };
}

/** An answer in the shape `schema` gives. Asks once more when the model's output did not fit it. */
export async function askForJson<T>(options: {
  model: string;
  effort: Effort;
  content: Block[];
  schema: Record<string, unknown>;
  transport?: Transport;
}): Promise<{ value: T | null; reason: string; usage: Usage }> {
  const usage: Usage = { ...none };
  let reason = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await (options.transport ?? post)({
      model: options.model,
      max_tokens: maxAnswerTokens,
      output_config: {
        effort: options.effort,
        format: { type: "json_schema", schema: options.schema },
      },
      messages: [{ role: "user", content: options.content }],
    });
    usage.inputTokens += response.usage.input_tokens;
    usage.outputTokens += response.usage.output_tokens;
    const answer = settle(response);
    if (answer.finished) {
      try {
        return { value: JSON.parse(answer.text) as T, reason: "", usage };
      } catch {
        reason = "the answer was not JSON";
        continue;
      }
    }
    reason = answer.reason;
    if (response.stop_reason !== "schema_enforcement_failed") break;
  }
  return { value: null, reason, usage };
}
