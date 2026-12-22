import { expect, test } from "bun:test";
import { captureHeight, maximumSlices, sliceOverlap, sliceTops } from "./capture-cell";
import { parseStep, parseSteps, runSteps } from "./steps";
import { chromium } from "playwright";
import { waitForExpectedState } from "./page-ready";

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

test("runSteps waits for a visible target's owning region to leave inert and busy state", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.setContent(`<main inert aria-busy="true"><button id="open">Open</button></main><script>
      setTimeout(() => { const main = document.querySelector("main"); main.removeAttribute("inert"); main.setAttribute("aria-busy", "false"); }, 50);
      document.querySelector("button").addEventListener("click", () => document.body.dataset.clicked = document.querySelector("main").getAttribute("aria-busy"));
    </script>`);
    expect((await runSteps(page, [{ action: "click:#open", step: parseStep("click:#open") }]))[0]?.ok).toBe(true);
    expect(await page.locator("body").getAttribute("data-clicked")).toBe("false");
  } finally {
    await browser.close();
  }
});

test("waitForExpectedState waits for the readiness witness's owning region", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.setContent(`<main inert aria-busy="true"><div id="ready">Ready</div></main><script>
      setTimeout(() => { const main = document.querySelector("main"); main.removeAttribute("inert"); main.setAttribute("aria-busy", "false"); }, 50);
    </script>`);
    expect(await waitForExpectedState(page, 'div:has-text("Ready")')).toBe(true);
    expect(await page.locator("main").getAttribute("aria-busy")).toBe("false");
    expect(await page.locator("main").getAttribute("inert")).toBeNull();
  } finally {
    await browser.close();
  }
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
