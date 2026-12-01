import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { defects } from "../catalog/load";
import { fixturesPath, repositoryRoot } from "../generate/generate";

let browser: Browser;
let page: Page;
const pageErrors: string[] = [];

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });
  // Block network so a missing local asset or a stray remote request shows up as a broken stage, not a slow test.
  await page.route(/^https?:/, (route) => route.abort());
  await page.goto(
    `file://${join(repositoryRoot, fixturesPath, "specimens.html")}`,
  );
});

afterAll(async () => {
  await browser?.close();
});

describe("specimen fixtures", () => {
  test("the page loads its behavior script without errors", () => {
    expect(pageErrors).toEqual([]);
  });

  test("every catalog defect has a rendered defect stage and a different fixed stage", async () => {
    const stages = await page.$$eval("[data-defect-id]", (elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          id: element.getAttribute("data-defect-id") ?? "",
          variant: element.getAttribute("data-variant") ?? "",
          markup: element.innerHTML.trim(),
          visible:
            rect.width > 0 && rect.height > 0 && element.childElementCount > 0,
        };
      }),
    );
    for (const { id } of defects) {
      const defect = stages.find(
        (stage) => stage.id === id && stage.variant === "defect",
      );
      const fixed = stages.find(
        (stage) => stage.id === id && stage.variant === "fixed",
      );
      expect({
        id,
        defectVisible: defect?.visible,
        fixedVisible: fixed?.visible,
        differ: defect?.markup !== fixed?.markup,
      }).toEqual({
        id,
        defectVisible: true,
        fixedVisible: true,
        differ: true,
      });
    }
    expect(stages.length).toBe(defects.length * 2);
  });
});
