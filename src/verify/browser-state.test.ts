import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureCell, isModalOpen } from "./capture-cell";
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

test("full-page captures paint deferred content but keep hidden content out of the slices", async () => {
  const folder = mkdtempSync(join(tmpdir(), "loupe-capture-"));
  try {
    mkdirSync(join(folder, "captures"));
    mkdirSync(join(folder, "boxes"));
    const html = `<!doctype html><body style="margin:0">
      <div style="height:4000px">Thread</div>
      <div style="content-visibility:auto;contain-intrinsic-size:100px">
        <div style="height:50px;background:rgb(32,96,128)">Last message</div>
      </div>
      <div style="content-visibility:hidden"><div style="height:400px">Hidden</div></div>`;
    const page = { name: "thread", url: "data:text/html," + encodeURIComponent(html) };
    const cell = await captureCell(browser, folder, page, 375, "light");
    // The PNG header records the actual full-page height, independent of later measurements.
    expect(readFileSync(join(folder, cell.capture)).readUInt32BE(20)).toBe(4050);
    const last = cell.slices!.at(-1)!;
    expect(last.top).toBe(3150);
    const inspector = await browser.newPage();
    try {
      for (const path of [cell.capture, last.capture]) {
        const png = readFileSync(join(folder, path)).toString("base64");
        const pixel = await inspector.evaluate(async (data) => {
          const image = new Image();
          image.src = "data:image/png;base64," + data;
          await image.decode();
          const context = document.createElement("canvas").getContext("2d")!;
          context.drawImage(image, 0, 20 - image.height);
          return [...context.getImageData(200, 0, 1, 1).data];
        }, png);
        expect(pixel).toEqual([32, 96, 128, 255]);
      }
    } finally {
      await inspector.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("disclosure replay waits for the identified trigger and labels failed evidence separately", async () => {
  const folder = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    mkdirSync(join(folder, "captures"));
    mkdirSync(join(folder, "boxes"));
    const page = {
      name: "edit",
      readySelector: "main",
      url: "data:text/html," + encodeURIComponent(`<main><details><summary>Loading</summary>Temporary</details></main>
        <script>setTimeout(() => document.querySelector("summary").textContent = "Advanced", 150)</script>`),
    };
    const path = [{ index: 0, label: "Advanced", kind: "details" as const }];
    const captured = await captureCell(browser, folder, page, 375, "light", path);
    expect(captured.steps).toEqual([{ action: "expand Advanced", ok: true }]);
    const mismatch = await captureCell(browser, folder, page, 375, "dark", [{ ...path[0]!, label: "Other" }]);
    expect(mismatch.steps?.[0]?.ok).toBe(false);
    expect(mismatch.capture).toContain("unverified");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
