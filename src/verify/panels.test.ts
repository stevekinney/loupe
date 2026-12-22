import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright";
import { closedPanels, expandPanels, openablePanels } from "./panels";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

/** Records the name of every control that a click reached. */
const heard = `<script>window.presses = []; addEventListener("click", (event) => presses.push(event.target.closest("button, summary, a").textContent.trim()), true)</script>`;
const presses = (page: Page) =>
  page.evaluate(() => (window as unknown as { presses: string[] }).presses);

const open = async (html: string) => {
  const page = await browser.newPage();
  await page.setContent(`${heard}<main>${html}</main>`);
  return page;
};

test("opening a panel never presses a command nested in its row", async () => {
  const page = await open(`<style>summary { display: flex; justify-content: space-between; width: 300px }</style>
    <details><summary><span>Chairs</span><button type="button">Delete</button><span>v</span></summary>Oak.</details>`);
  try {
    const [panel] = await closedPanels(page.locator("main"));
    const { steps } = await expandPanels(page, page.locator("main"), [panel!]);
    expect(steps.map((step) => step.ok)).toEqual([true]);
    expect(await presses(page)).toEqual(["ChairsDeletev"]);
  } finally {
    await page.close();
  }
});

test("a panel whose button is named like a command stays closed", async () => {
  const page = await open(`<h2><button type="button" aria-expanded="false" aria-controls="danger">Delete account</button></h2><div id="danger" hidden>Gone</div>`);
  try {
    const [panel] = await closedPanels(page.locator("main"));
    const { steps } = await expandPanels(page, page.locator("main"), [panel!]);
    expect(steps[0]).toMatchObject({ ok: false, error: expect.stringContaining("named like a command") });
    expect(await presses(page)).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a drawer that is closed but still in the page leaves the panels behind it to be opened", async () => {
  const page = await open(`<div role="dialog" aria-modal="true" inert style="visibility:hidden;position:fixed;inset:0">Menu</div><details><summary>Chairs</summary>Oak.</details>`);
  try {
    const { panels, leftClosed } = await openablePanels(page.locator("main"));
    expect({ labels: panels.map((panel) => panel.label), leftClosed }).toEqual({ labels: ["Chairs"], leftClosed: [] });
  } finally {
    await page.close();
  }
});
