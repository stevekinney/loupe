/**
 * A minimal Anthropic Messages API client for the reviewer calibration: one call with an optional image, and a
 * tool loop that gives the model Read, Grep and Glob over the plugin folder, which is what the ui-reviewer agent
 * has in Claude Code. The key comes from ANTHROPIC_API_KEY; run the script under `with-anthropic-credentials`.
 *
 * The tools approximate Claude Code's: Grep takes `pattern`, `path` and `context` (lines either side), and every
 * path must resolve inside the allowed root.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

export const reviewerModel = "claude-sonnet-5-5";
export const judgeModel = "claude-haiku-5-5";

const maxToolTurns = 20;
const maxToolOutput = 30_000;

export type Usage = { inputTokens: number; outputTokens: number };

type Block =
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
      source: { type: "base64"; media_type: "image/png"; data: string };
    };

type Message = { role: "user" | "assistant"; content: string | Block[] };

type ApiResponse = {
  content: Block[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number };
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

async function post(body: unknown): Promise<ApiResponse> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key)
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Run the calibration under `with-anthropic-credentials`.",
    );
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    });
    if (response.ok) return (await response.json()) as ApiResponse;
    const retryable = [429, 500, 502, 503, 529].includes(response.status);
    if (!retryable || attempt >= 3)
      throw new Error(
        `Anthropic API ${response.status}: ${(await response.text()).slice(0, 300)}`,
      );
    await new Promise((done) => setTimeout(done, 2000 * 2 ** attempt));
  }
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
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/png",
            data: readFileSync(options.imagePath).toString("base64"),
          },
        },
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
