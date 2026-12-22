import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { allProbes } from "./all";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser.close();
});

async function runProbe(html: string, id: string) {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    const probe = allProbes.find((candidate) => candidate.id === id);
    if (!probe) throw new Error(`${id} probe missing`);
    return await probe.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
      stepped: false,
    });
  } finally {
    await page.close();
  }
}

test("UI-032 ignores a gradient painted into the text itself", async () => {
  const text = (color: string) => `<p style="
    font: 700 16px sans-serif;
    background: linear-gradient(90deg, ${color}, ${color});
    background-clip: text;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  ">Gradient label</p>`;

  expect((await runProbe(text("white"), "UI-032")).status).toBe(
    "not-applicable",
  );
  expect(
    (await runProbe(
      `<div style="background:linear-gradient(#fff,#fff)"><p style="color:black">Plain label</p></div>`,
      "UI-032",
    )).status,
  ).toBe("pass");
});

test("UI-037 does not count semantic state colors or labeled swatches", async () => {
  const semantic = `<div role="radiogroup">
    <button role="radio" aria-checked="true" style="background:#2563eb">On</button>
    <button role="radio" aria-checked="false" style="background:#dc2626">Off</button>
  </div>`;
  const swatches = `<button aria-label="Red" style="width:24px;height:24px;background:#dc2626;border-radius:50%"></button>
    <button aria-label="Blue" style="width:24px;height:24px;background:#2563eb;border-radius:50%"></button>`;
  expect((await runProbe(semantic + swatches, "UI-037")).status).toBe(
    "not-applicable",
  );
  expect(
    (
      await runProbe(
        `<button style="background:#2563eb">Save</button><button style="background:#dc2626">Delete</button><button style="background:#16a34a">Share</button><button style="background:#9333ea">Archive</button>`,
        "UI-037",
      )
    ).status,
  ).toBe("fail");
});

test("UI-038 ignores swatches and dots but catches a bright widget surface", async () => {
  const marks = `<span aria-label="Blue swatch" style="display:inline-block;width:20px;height:20px;border-radius:50%;background:#fff"></span>
    <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#fff"></span>`;
  expect(
    (await runProbe(`<main style="background:#15181f">${marks}</main>`, "UI-038")).status,
  ).toBe("pass");
  expect(
    (
      await runProbe(
        `<main style="background:#15181f"><section style="background:#fff;padding:24px">Calendar</section></main>`,
        "UI-038",
      )
    ).status,
  ).toBe("fail");
});

test("UI-264 measures an enclosing frame and ignores a truly invisible control", async () => {
  const framed = `<div style="background:#fff;padding:4px;border:2px solid #333;width:220px">
    <input aria-label="Search" style="width:200px;border:0;outline:0;background:transparent">
  </div>`;
  expect((await runProbe(framed, "UI-264")).status).toBe("pass");

  const invisible = `<input aria-label="Search" style="opacity:0;width:200px;height:32px;border:0;background:transparent">`;
  expect((await runProbe(invisible, "UI-264")).status).toBe("not-applicable");
});
