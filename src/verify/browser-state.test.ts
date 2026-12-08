import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { isModalOpen } from "./capture-cell";
import { parseStep, runSteps } from "./steps";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

const steps = (...actions: string[]) =>
  actions.map((action) => ({ action, step: parseStep(action) }));

// Regression: a click leaves the browser in pointer mode, where a scripted focus matches :focus but not
// :focus-visible, so a focus step after a click captured a control with no focus ring.
test("a focus step after a click still shows the keyboard focus ring", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<button id="open">Open</button><button id="target">Target</button>`,
    );
    const outcomes = await runSteps(
      page,
      steps("click:#open", "focus:#target"),
    );
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    expect(
      await page
        .locator("#target")
        .evaluate((element) => element.matches(":focus-visible")),
    ).toBe(true);
  } finally {
    await page.close();
  }
});

// Regression: any dialog[open] counted as a modal, so a page with a non-modal dialog lost its full-page capture
// and its slices.
test("only a modal dialog or a visible aria-modal element counts as an open modal", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(
      `<dialog id="plain"><p>Note</p></dialog><dialog id="modal"><p>Confirm</p></dialog><div id="custom" role="dialog" aria-modal="true" hidden>Custom</div>`,
    );
    expect(await isModalOpen(page)).toBe(false);
    await page.evaluate(() =>
      (document.getElementById("plain") as HTMLDialogElement).show(),
    );
    expect(await isModalOpen(page)).toBe(false);
    await page.evaluate(() => {
      (document.getElementById("custom") as HTMLElement).hidden = false;
    });
    expect(await isModalOpen(page)).toBe(true);
    await page.evaluate(() => {
      (document.getElementById("custom") as HTMLElement).hidden = true;
      (document.getElementById("modal") as HTMLDialogElement).showModal();
    });
    expect(await isModalOpen(page)).toBe(true);
  } finally {
    await page.close();
  }
});
