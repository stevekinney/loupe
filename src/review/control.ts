import { createHash } from "node:crypto";
import { controlPrompt } from "./control-prompt";

const model = "thinkingmachines/inkling-2-mini";
const effort = "medium";

export type State = "A" | "B";
type Input = {
  label: string;
  on: State;
  images: { name: string; data: string }[];
  measurements: unknown;
};

const nonempty = (value: unknown) => typeof value === "string" && !!value.trim();

export function parseVerdict(text: string) {
  const value = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/, ""),
  );
  const { verdict, state, observed, expected, correction } = value;
  const valid =
    verdict === "CLEAN"
      ? state === null && correction === null
      : verdict === "DEFECT" && (state === "A" || state === "B") && nonempty(correction);
  if (!valid || !nonempty(observed) || !nonempty(expected) || Object.keys(value).length !== 5)
    throw new Error("Mini returned an invalid paired control review.");
  return value;
}

// A control review has one request budget. Never send these captures to a fallback or retry an invalid answer.
export async function reviewControl(
  { label, on, images, measurements }: Input,
  key: string,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  if (!key.trim()) throw new Error("OPENROUTER_API_KEY is not set.");
  if (!label.trim() || !["A", "B"].includes(on) || images.length !== 4)
    throw new Error("Expected a control name, ON state and four images.");
  const names = images.map((image) => image.name);
  const states = on === "A" ? "A = ON (checked), B = OFF (unchecked)" : "A = OFF (unchecked), B = ON (checked)";
  const question = `Give your first look at the two attached captures. ${names[0]} and ${names[1]} are paired current-version screenshots of ${label} in its two states at the same width and theme. ${names[2]} is a close-up from the first screenshot and ${names[3]} is a close-up from the second, at the same scale and framing. The attached files are already open; there is nothing to Read.
Browser-verified logical states: ${states}
Rendered measurements of the named control: ${JSON.stringify(measurements)}`;
  const content = images.flatMap(({ name, data }) => [
    { type: "text", text: name },
    { type: "image_url", image_url: { url: "data:image/png;base64," + data } },
  ]);
  content.push({ type: "text", text: question });
  const system = controlPrompt;
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        model,
        system,
        question,
        images: images.map((image) => createHash("sha256").update(image.data, "base64").digest("hex")),
      }),
    )
    .digest("hex");
  const start = Date.now();
  const response = await send("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    redirect: "error",
    body: JSON.stringify({
      model,
      provider: {
        only: ["deepinfra/fp4"],
        allow_fallbacks: false,
        require_parameters: true,
        data_collection: "deny",
        zdr: true,
      },
      reasoning: { effort },
      max_tokens: 16000,
      plugins: ["web", "response-healing", "context-compression"].map((id) => ({ id, enabled: false })),
      messages: [
        { role: "system", content: system },
        { role: "user", content },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Paired review failed (OpenRouter HTTP ${response.status}).`);
  const result = await response.json();
  const { id, provider, usage, choices } = result;
  const text = choices?.[0]?.message?.content;
  if (
    result.model !== model ||
    provider !== "DeepInfra" ||
    !nonempty(id) ||
    !Number.isFinite(usage?.cost) ||
    choices?.[0]?.finish_reason !== "stop" ||
    !nonempty(text)
  )
    throw new Error("Incomplete or misrouted paired control review.");
  return { review: parseVerdict(text), id, model, provider, effort, usage, fingerprint, requestMs: Date.now() - start };
}
