/**
 * Every probe whose specimen can exercise it must flag the planted defect and pass the fixed control.
 * Behavior probes get a fresh page per run, because they click, type and focus.
 * Run one category with `bun test src/probes/calibration.test.ts -t <category>`.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { defects } from "../catalog/load";
import { fixturesPath, repositoryRoot } from "../generate/generate";
import { loadCategoryProbes } from "./registry";
import type { Probe, ProbeResult } from "./types";

const fixtureUrl = `file://${join(repositoryRoot, fixturesPath, "specimens.html")}`;
const byCategory = await loadCategoryProbes();
let browser: Browser;
let sharedPage: Page;

async function openFixturePage(): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  await page.route(/^https?:/, (route) => route.abort());
  await page.goto(fixtureUrl);
  return page;
}

async function runOn(
  probe: Probe,
  variant: "defect" | "fixed",
): Promise<ProbeResult> {
  // A timed-out test makes bun kill its child processes, Chromium included; relaunch so one timeout can't fail every later test.
  if (!browser.isConnected()) {
    browser = await chromium.launch({ headless: true });
    sharedPage = await openFixturePage();
  }
  const page = probe.tier === "behavior" || probe.isolatedPage ? await openFixturePage() : sharedPage;
  try {
    const scope = page.locator(
      `[data-defect-id="${probe.id}"][data-variant="${variant}"]`,
    );
    await scope.scrollIntoViewIfNeeded();
    return await probe.run({ page, scope, mode: "fixture" });
  } finally {
    if (page !== sharedPage) await page.close();
  }
}

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  sharedPage = await openFixturePage();
});

afterAll(async () => {
  await browser?.close();
});

for (const [category, probes] of byCategory) {
  describe(category, () => {
    test("probe IDs exist in the catalog, belong to this category, and appear once", () => {
      const ids = probes.map((probe) => probe.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const probe of probes) {
        const defect = defects.find((candidate) => candidate.id === probe.id);
        expect({
          id: probe.id,
          category: defect?.category,
          tier: defect?.detection.tier,
        }).toEqual({
          id: probe.id,
          category,
          tier: probe.tier,
        });
      }
    });

    for (const probe of probes.filter(
      (candidate) => candidate.calibration.representable,
    )) {
      test(`${probe.id} flags the defect and passes the fix`, async () => {
        const defect = await runOn(probe, "defect");
        const fixed = await runOn(probe, "fixed");
        expect({
          id: probe.id,
          defect: defect.status,
          fixed: fixed.status,
        }).toEqual({
          id: probe.id,
          defect: "fail",
          fixed: "pass",
        });
      });
    }
  });
}
