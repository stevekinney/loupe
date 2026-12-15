import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import type { Probe } from "../probes/types";
import { runProbes } from "./run-probes";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

// A probe that opens a context of its own, as a first-visit or locale check does, and reports the width it got.
const opensOwnContext = (width: number): Probe => ({
  id: "UI-999",
  tier: "dom",
  calibration: { representable: true },
  async run({ page }) {
    const context = await page.context().browser()!.newContext({ viewport: { width, height: 812 } });
    try {
      const other = await context.newPage();
      const seen = await other.evaluate(() => window.innerWidth);
      return seen === 390 ? { status: "pass" } : { status: "fail", findings: [{ message: `opened at ${seen}` }] };
    } finally {
      await context.close();
    }
  },
});

const url = "data:text/html,<p>board</p>";
const options = { scope: "body", width: 390, height: 800 };

test("on a board, a context a probe opens keeps the board's width, and the browser is put back afterwards", async () => {
  const [row] = await runProbes(browser, url, [opensOwnContext(375)], { ...options, fixedWidth: true });
  expect(row!.status).toBe("pass");
  expect(Object.hasOwn(browser, "newContext")).toBe(false);
});

test("on a page, a context a probe opens keeps the size the probe asked for", async () => {
  const [row] = await runProbes(browser, url, [opensOwnContext(375)], options);
  expect(row!.status).toBe("fail");
});
