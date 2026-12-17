import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { captureCell } from "./capture-cell";
import { parseSteps } from "./steps";

// Whether hasTouch alone makes (pointer: coarse) and (hover: none) match in headless Chromium decides whether a
// touch cell shows what a phone shows, so the capture asks the page instead of trusting the option.
const html = encodeURIComponent(
  `<!doctype html><title>Pointer</title><style>
  p::after { content: "fine"; }
  @media (pointer: coarse) { p::after { content: "coarse"; } }
  </style><button id="row">Row</button><p>Pointer</p>`,
);
const url = `data:text/html,${html}`;

let browser: Browser;
let folder: string;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  folder = mkdtempSync(join(tmpdir(), "loupe-touch-"));
  mkdirSync(join(folder, "captures"));
  mkdirSync(join(folder, "boxes"));
});
afterAll(async () => {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
});

test("a touch context matches (pointer: coarse) and (hover: none); a plain one does not", async () => {
  const media = async (hasTouch: boolean) => {
    const context = await browser.newContext({ hasTouch });
    try {
      const tab = await context.newPage();
      return await tab.evaluate(() => ({
        coarse: matchMedia("(pointer: coarse)").matches,
        hoverNone: matchMedia("(hover: none)").matches,
      }));
    } finally {
      await context.close();
    }
  };
  expect(await media(true)).toEqual({ coarse: true, hoverNone: true });
  expect(await media(false)).toEqual({ coarse: false, hoverNone: false });
});

test("a cell at a phone width is a touch cell, and a hover step in it is not applied", async () => {
  const steps = parseSteps(["p=hover:#row"], ["p"]).get("p");
  const touched = await captureCell(
    browser,
    folder,
    { name: "p", url, steps },
    375,
    "light",
    true,
  );
  expect(touched.touch).toBe(true);
  expect(touched.touchRequested).toBe(true);
  expect(touched.steps?.[0]?.ok).toBe(true);
  expect(touched.steps?.[0]?.skipped).toBeString();
});

test("a cell not asked to emulate touch carries no touch fields", async () => {
  const plain = await captureCell(
    browser,
    folder,
    { name: "p", url },
    1280,
    "light",
  );
  expect(plain.touch).toBeUndefined();
  expect(plain.touchRequested).toBeUndefined();
});
