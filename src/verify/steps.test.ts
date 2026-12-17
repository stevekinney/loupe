import { describe, expect, test } from "bun:test";
import type { Page } from "playwright";
import {
  captureHeight,
  maximumSlices,
  sliceOverlap,
  sliceTops,
} from "./capture-cell";
import {
  parseStep,
  parseSteps,
  runSteps,
  touchHoverReason,
  touchWaitReason,
} from "./steps";

test("parseStep reads each kind of action and keeps an attribute selector whole", () => {
  expect(parseStep("click:text=Delete account")).toEqual({
    kind: "click",
    selector: "text=Delete account",
  });
  expect(parseStep("press:Tab")).toEqual({ kind: "press", key: "Tab" });
  expect(parseStep('fill:[name="email"]=not an address')).toEqual({
    kind: "fill",
    selector: '[name="email"]',
    value: "not an address",
  });
  expect(parseStep("fill:#name=")).toEqual({
    kind: "fill",
    selector: "#name",
    value: "",
  });
  // Regression: the value used to follow the last equals sign, which cut a URL with a query string in two.
  expect(parseStep("fill:#url=https://example.com/?q=hello&page=2")).toEqual({
    kind: "fill",
    selector: "#url",
    value: "https://example.com/?q=hello&page=2",
  });
  expect(
    parseStep(`fill:form [data-test="a=b"] input[name='x']=1+1=2`),
  ).toEqual({
    kind: "fill",
    selector: `form [data-test="a=b"] input[name='x']`,
    value: "1+1=2",
  });
});

test("parseStep refuses an unknown action, a missing target, and a fill with no value part", () => {
  for (const action of ["tap:#save", "click:", "click", "fill:#name"])
    expect(() => parseStep(action)).toThrow();
});

test("parseSteps keeps each page's steps in the order given and refuses an unnamed page", () => {
  const steps = parseSteps(
    ["dialog=click:#open", "menu=hover:#row", "dialog=press:Tab"],
    ["dialog", "menu"],
  );
  expect(steps.get("dialog")?.map(({ action }) => action)).toEqual([
    "click:#open",
    "press:Tab",
  ]);
  expect(steps.get("menu")?.map(({ action }) => action)).toEqual([
    "hover:#row",
  ]);
  expect(() => parseSteps(["other=click:#open"], ["dialog"])).toThrow();
});

test("sliceTops leaves a short page whole and covers a tall one to its last pixel with overlap", () => {
  expect(sliceTops(captureHeight)).toEqual([]);
  expect(sliceTops(captureHeight + 1)).toEqual([0, 1]);
  const pageHeight = 2_500;
  const tops = sliceTops(pageHeight);
  expect(tops[0]).toBe(0);
  expect((tops.at(-1) ?? 0) + captureHeight).toBe(pageHeight);
  for (const [index, top] of tops.entries())
    if (index > 0)
      expect(
        (tops[index - 1] ?? 0) + captureHeight - top,
      ).toBeGreaterThanOrEqual(sliceOverlap);
  expect(sliceTops(50_000).length).toBeGreaterThan(maximumSlices);
});

describe("steps in a touch cell", () => {
  const pressed: string[] = [];
  const page = {
    keyboard: { press: async (key: string) => void pressed.push(key) },
  } as unknown as Page;
  const steps =
    parseSteps(["menu=hover:#row", "menu=press:Tab"], ["menu"]).get("menu") ??
    [];

  test("a hover step is reported as not applied, and the steps after it still run", async () => {
    const outcomes = await runSteps(page, steps, { touch: true });
    expect(outcomes[0]).toEqual({
      action: "hover:#row",
      ok: true,
      skipped: touchHoverReason,
    });
    expect(outcomes[1]).toEqual({ action: "press:Tab", ok: true });
    expect(pressed).toEqual(["Tab"]);
  });
});

describe("a wait after a hover a touch cell skipped", () => {
  const timeout = "Timeout 5000ms exceeded";
  const never = (hover: boolean) =>
    ({
      keyboard: { press: async () => undefined },
      locator: () => ({
        first: () => ({
          ...(hover ? { hover: async () => undefined } : {}),
          waitFor: async () => {
            throw new Error(timeout);
          },
        }),
      }),
    }) as unknown as Page;
  const hoverThenWait =
    parseSteps(
      ["tip=hover:#trigger", 'tip=wait:[role="tooltip"]'],
      ["tip"],
    ).get("tip") ?? [];

  test("is skipped with its reason instead of failing the cell", async () => {
    const outcomes = await runSteps(never(false), hoverThenWait, {
      touch: true,
    });
    expect(outcomes).toEqual([
      { action: "hover:#trigger", ok: true, skipped: touchHoverReason },
      { action: 'wait:[role="tooltip"]', ok: true, skipped: touchWaitReason },
    ]);
  });

  test("still fails on a pointer cell, where the hover really ran", async () => {
    const outcomes = await runSteps(never(true), hoverThenWait);
    expect(outcomes[1]).toEqual({
      action: 'wait:[role="tooltip"]',
      ok: false,
      error: timeout,
    });
  });

  test("still fails when no hover was skipped before it", async () => {
    const waitOnly =
      parseSteps(['tip=wait:[role="tooltip"]'], ["tip"]).get("tip") ?? [];
    const outcomes = await runSteps(never(false), waitOnly, { touch: true });
    expect(outcomes[0]?.ok).toBe(false);
  });
});

describe("the scroll step", () => {
  test("parses scroll:top and scroll:<selector>", () => {
    expect(parseStep("scroll:top")).toEqual({ kind: "scroll", selector: "top" });
    expect(parseStep("scroll:#footer")).toEqual({
      kind: "scroll",
      selector: "#footer",
    });
  });

  test("scroll:top puts the window at its top, and a selector is brought to the middle", async () => {
    const calls: string[] = [];
    const page = {
      keyboard: { press: async () => undefined },
      evaluate: async () => void calls.push("window"),
      locator: () => ({
        first: () => ({ evaluate: async () => void calls.push("element") }),
      }),
    } as unknown as Page;
    const outcomes = await runSteps(
      page,
      parseSteps(["p=scroll:top", "p=scroll:#footer"], ["p"]).get("p") ?? [],
    );
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
    expect(calls).toEqual(["window", "element"]);
  });
});
