import { expect, test } from "bun:test";
import { reviewControl, parseVerdict } from "./control";

const clean = {
  verdict: "CLEAN",
  state: null,
  observed: "A empty, B ticked",
  expected: "One box per state",
  correction: null,
};
const defect = {
  verdict: "DEFECT",
  state: "A",
  observed: "No box",
  expected: "Empty outline",
  correction: "Restore the empty box in A",
};

test("only complete, consistent verdicts are reviews", () => {
  for (const value of [clean, defect]) expect(parseVerdict(JSON.stringify(value))).toEqual(value);
  for (const value of [
    { ...clean, state: "A" },
    { ...defect, correction: "" },
    { ...defect, state: null },
    { ...clean, extra: true },
  ]) {
    expect(() => parseVerdict(JSON.stringify(value))).toThrow();
  }
});

test("a paired control uses one pinned Mini request with the logical states and four images", async () => {
  let calls = 0;
  const images = ["a.png", "b.png", "a-detail.png", "b-detail.png"].map((name, i) => ({ name, data: String(i) }));
  const answer = await reviewControl(
    { images, label: "Grid", on: "B", measurements: { travel: "stationary" } },
    "test",
    async (url, init) => {
      calls++;
      expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe("thinkingmachines/inkling-2-mini");
      expect(body.provider).toEqual({
        only: ["deepinfra/fp4"],
        allow_fallbacks: false,
        require_parameters: true,
        data_collection: "deny",
        zdr: true,
      });
      expect(body.reasoning.effort).toBe("medium");
      expect(body.messages[0].content).toContain(
        "Preserve every property you have not independently shown to be defective",
      );
      const content = body.messages[1].content;
      expect(
        content
          .filter((b: { type: string }) => b.type === "image_url")
          .map((b: { image_url: { url: string } }) => b.image_url.url),
      ).toEqual(images.map((image) => "data:image/png;base64," + image.data));
      expect(content.at(-1).text).toContain("A = OFF (unchecked), B = ON (checked)");
      expect(content.at(-1).text).toContain('"travel":"stationary"');
      return Response.json({
        id: "one",
        model: body.model,
        provider: "DeepInfra",
        usage: { cost: 0.001 },
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(defect) } }],
      });
    },
  );
  expect(answer.review).toEqual(defect);
  expect(calls).toBe(1);
});

test("a failed call is not retried or recorded as clean", async () => {
  let calls = 0;
  const images = ["a", "b", "ad", "bd"].map((name) => ({ name, data: "image" }));
  await expect(
    reviewControl({ images, label: "Grid", on: "A", measurements: {} }, "test", async () => {
      calls++;
      return new Response("unavailable", { status: 503 });
    }),
  ).rejects.toThrow("503");
  expect(calls).toBe(1);
});
