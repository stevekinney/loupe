import { expect, test } from "bun:test";
import { captureHeight, maximumSlices, sliceOverlap, sliceTops } from "./capture-cell";
import { parseStep, parseSteps } from "./steps";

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
  expect(parseStep("fill:#name=")).toEqual({ kind: "fill", selector: "#name", value: "" });
  // Regression: the value used to follow the last equals sign, which cut a URL with a query string in two.
  expect(parseStep("fill:#url=https://example.com/?q=hello&page=2")).toEqual({
    kind: "fill",
    selector: "#url",
    value: "https://example.com/?q=hello&page=2",
  });
  expect(parseStep(`fill:form [data-test="a=b"] input[name='x']=1+1=2`)).toEqual({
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
  expect(steps.get("dialog")?.map(({ action }) => action)).toEqual(["click:#open", "press:Tab"]);
  expect(steps.get("menu")?.map(({ action }) => action)).toEqual(["hover:#row"]);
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
      expect((tops[index - 1] ?? 0) + captureHeight - top).toBeGreaterThanOrEqual(sliceOverlap);
  expect(sliceTops(50_000).length).toBeGreaterThan(maximumSlices);
});
