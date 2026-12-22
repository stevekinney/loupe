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

test("UI-053 passes a keyboard-operable custom control with delegated hover paint", async () => {
  const fixed = `<div role="button" tabindex="0" style="cursor:pointer;padding:12px">
    <span style="display:block">Open details</span>
  </div><style>[role=button]:hover span { text-decoration:underline }</style>`;
  expect((await runProbe(fixed, "UI-053")).status).toBe("pass");
  const broken = `<div role="button" tabindex="0" style="cursor:pointer;padding:12px">Open details</div>`;
  expect((await runProbe(broken, "UI-053")).status).toBe("fail");
  const proxy = `<div onclick="this.querySelector('button').click()" style="cursor:pointer;padding:12px"><button type="button">Open details</button></div>`;
  expect((await runProbe(proxy, "UI-053")).status).not.toBe("fail");
});

test("UI-112 accepts a pointer proxy with one real keyboard target", async () => {
  const proxy = `<div style="cursor:pointer;padding:12px"><button type="button">Choose file</button></div>`;
  expect((await runProbe(proxy, "UI-112")).status).toBe("pass");
  const fake = `<div style="cursor:pointer;padding:12px">Choose file</div>`;
  expect((await runProbe(fake, "UI-112")).status).toBe("fail");
});

test("UI-233 ignores an independent fixed scroller but catches a contained one", async () => {
  const fixed = `<div style="position:fixed;inset:0"><div style="height:100px;overflow:auto"><div style="height:300px">Panel</div></div></div>`;
  expect((await runProbe(fixed, "UI-233")).status).not.toBe("fail");
  const contained = `<div style="height:200px;overflow:auto"><div style="transform:translateZ(0)"><div style="position:fixed;inset:0"><div style="height:100px;overflow:auto"><div style="height:300px">Panel</div></div></div></div><div style="height:300px"></div></div>`;
  expect((await runProbe(contained, "UI-233")).status).toBe("fail");
});
