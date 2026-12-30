import { afterAll, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { tinyPng } from "../hold/test-support";
import {
  answerThrough,
  askForJson,
  look,
  mediaType,
  requestThrough,
  resolveInside,
  runTool,
  setups,
  type Transport,
} from "./client";
import type { Page } from "./corpus";
import { judge } from "./judge";

const root = mkdtempSync(join(tmpdir(), "loupe-tools-root-"));
const outside = mkdtempSync(join(tmpdir(), "loupe-tools-outside-"));
mkdirSync(join(root, "cards"));
writeFileSync(join(root, "cards", "a.md"), "alpha\nbeta\ngamma\n");
writeFileSync(join(outside, "secret.txt"), "secret");
symlinkSync(join(outside, "secret.txt"), join(root, "cards", "link.txt"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

test("the reviewer's tools read inside the plugin folder and refuse anything that escapes it", () => {
  expect(
    runTool(root, "Read", { file_path: join(root, "cards", "a.md") }),
  ).toEqual({
    content: "alpha\nbeta\ngamma\n",
    isError: false,
  });
  expect(() => resolveInside(root, join(outside, "secret.txt"))).toThrow(
    "outside",
  );
  expect(() => resolveInside(root, "../../etc/passwd")).toThrow();
  // A symlink inside the folder that points outside it must not be followed.
  expect(
    runTool(root, "Read", { file_path: join(root, "cards", "link.txt") })
      .isError,
  ).toBe(true);
});

test("Grep returns context lines and treats no match as a result, and Glob lists matches", () => {
  const found = runTool(root, "Grep", {
    pattern: "beta",
    path: root,
    context: 1,
  });
  expect(found.isError).toBe(false);
  expect(found.content).toContain("alpha");
  expect(found.content).toContain("gamma");
  expect(runTool(root, "Grep", { pattern: "zzz", path: root })).toEqual({
    content: "No matches.",
    isError: false,
  });
  expect(runTool(root, "Glob", { pattern: "cards/*.md" }).content).toBe(
    join(root, "cards", "a.md"),
  );
  expect(runTool(root, "Bash", { command: "ls" }).isError).toBe(true);
});

const page: Page = {
  key: "aaaa",
  project: "demo-app",
  width: 1280,
  whole: "whole.png",
  parts: ["part-1.png", "part-2.png"],
};
for (const file of [page.whole, ...page.parts])
  writeFileSync(join(root, file), tinyPng);

type Sent = {
  model: string;
  output_config: { effort: string };
  system: string;
  messages: { content: { type: string; text?: string }[] }[];
};

/** A transport that answers with `replies` in turn and keeps what it was sent. */
function fake(...replies: { stop_reason: string; text?: string }[]) {
  const sent: Sent[] = [];
  const transport: Transport = async (body) => {
    sent.push(body as Sent);
    const reply = replies[Math.min(sent.length, replies.length) - 1]!;
    return {
      model: "the-model-that-answered",
      stop_reason: reply.stop_reason,
      content: reply.text ? [{ type: "text", text: reply.text }] : [],
      usage: { input_tokens: 10, output_tokens: 5 },
    };
  };
  return { sent, transport };
}

test("the shipped setup sends the agent's own brief and the whole page alone, and records the model that answered", async () => {
  const { sent, transport } = fake({ stop_reason: "end_turn", text: "fix" });
  const { answer, usage } = await look(setups.shipped!, page, root, {
    transport,
  });
  expect(answer).toEqual({
    finished: true,
    text: "fix",
    model: "the-model-that-answered",
  });
  expect(usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  const source = readFileSync(
    join(repositoryRoot, "plugins/loupe/agents/first-look.md"),
    "utf8",
  );
  expect(sent[0]!.system.length).toBeGreaterThan(1000);
  expect(source.endsWith(sent[0]!.system)).toBe(true);
  expect(sent[0]).toMatchObject({
    model: "claude-sonnet-5-6",
    output_config: { effort: "medium" },
  });
  expect(sent[0]).not.toHaveProperty("fallbacks");
  const content = sent[0]!.messages[0]!.content;
  expect(content.filter((block) => block.type === "image")).toHaveLength(1);
});

test("the slices setup hands over every part in order, and rules text reaches the reviewer", async () => {
  const { sent, transport } = fake({ stop_reason: "end_turn", text: "fix" });
  await look(setups.slices!, page, root, {
    transport,
    rules: "Never use a divider line.",
  });
  const content = sent[0]!.messages[0]!.content;
  expect(content.filter((block) => block.type === "image")).toHaveLength(3);
  expect(
    content.flatMap((block) => (block.text ? [block.text] : [])).slice(0, 3),
  ).toEqual(["whole.png", "part-1.png", "part-2.png"]);
  expect(content.at(-1)?.text).toContain("Never use a divider line.");
});

test.each(["max_tokens", "refusal", "schema_enforcement_failed"])(
  "a review that stopped on %s did not finish, even with text in it",
  async (stop_reason) => {
    const { transport } = fake({ stop_reason, text: "half a rev" });
    const { answer } = await look(setups.shipped!, page, root, { transport });
    expect(answer).toEqual({
      finished: false,
      reason: `stopped: ${stop_reason}`,
    });
  },
);

test("an empty answer did not finish", async () => {
  const { transport } = fake({ stop_reason: "end_turn" });
  const { answer } = await look(setups.shipped!, page, root, { transport });
  expect(answer.finished).toBe(false);
});

test("a judge is asked once more when its answer does not fit the shape, and both calls are counted", async () => {
  const options = { model: "judge", effort: "medium", schema: {} } as const;
  const again = fake(
    { stop_reason: "schema_enforcement_failed", text: "{" },
    { stop_reason: "end_turn", text: '{"named":"yes"}' },
  );
  expect(
    await askForJson({ ...options, content: [], transport: again.transport }),
  ).toEqual({
    value: { named: "yes" },
    reason: "",
    usage: { inputTokens: 20, outputTokens: 10 },
  });
  const refused = fake({ stop_reason: "refusal" });
  const answer = await askForJson({
    ...options,
    content: [],
    transport: refused.transport,
  });
  expect(answer.value).toBeNull();
  expect(refused.sent).toHaveLength(1);
});

test("an image's type comes from its bytes, not its name", () => {
  expect(mediaType(tinyPng)).toBe("image/png");
  expect(mediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  expect(mediaType(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
  expect(() => mediaType(Buffer.from("<svg/>"))).toThrow();
});

test("a call through OpenRouter keeps the request, renames the model and lets only Anthropic serve it", () => {
  const body = { model: "claude-opus-5-6", max_tokens: 5, messages: [] };
  const keys = { ANTHROPIC_API_KEY: "first", OPENROUTER_API_KEY: "second" };
  const direct = requestThrough("anthropic", body, keys);
  expect(direct.url).toBe("https://api.anthropic.com/v1/messages");
  expect(direct.headers["x-api-key"]).toBe("first");
  expect(JSON.parse(direct.body)).toEqual(body);

  const routed = requestThrough("openrouter", body, keys);
  expect(routed.url).toBe("https://openrouter.ai/api/v1/messages");
  expect(routed.headers.authorization).toBe("Bearer second");
  expect(JSON.stringify(routed)).not.toContain("first");
  expect(JSON.parse(routed.body)).toEqual({
    ...body,
    model: "anthropic/claude-opus-5.6",
    provider: {
      only: ["anthropic"],
      allow_fallbacks: false,
      data_collection: "deny",
    },
  });
});

test("every model a score uses has an OpenRouter name, and an unknown model or a missing key stops the call", () => {
  const keys = { OPENROUTER_API_KEY: "key" };
  for (const model of [
    judge.model,
    ...Object.values(setups).flatMap((setup) => setup.model ?? []),
  ])
    expect(() => requestThrough("openrouter", { model }, keys)).not.toThrow();
  expect(() =>
    requestThrough("openrouter", { model: "claude-other" }, keys),
  ).toThrow("no OpenRouter name");
  expect(() =>
    requestThrough("openrouter", { model: judge.model }, {}),
  ).toThrow("OPENROUTER_API_KEY");
});

test("an OpenRouter answer from another provider is refused", () => {
  const answer = {
    model: "anthropic/claude-opus-5.6",
    content: [],
    stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const served = { ...answer, provider: "Anthropic" };
  expect(answerThrough("openrouter", served)).toEqual(served);
  expect(answerThrough("anthropic", answer)).toEqual(answer);
  expect(() =>
    answerThrough("openrouter", { ...answer, provider: "Amazon Bedrock" }),
  ).toThrow("Amazon Bedrock");
  expect(() => answerThrough("openrouter", answer)).toThrow("unnamed");
});
