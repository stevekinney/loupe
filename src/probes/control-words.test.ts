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

async function measure(markup: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.setContent(`<style>
      button, a, summary, [role=button], [role=tab] { font:16px/20px monospace; }
      button { display:flex; align-items:center; padding:8px; gap:4px; }
      .label { width:7ch; overflow-wrap:anywhere; }
      .badge { display:inline-block; }
      svg { width:16px; height:16px; flex:none; }
    </style>${markup}`);
    const probe = allProbes.find(({ id }) => id === "UI-274");
    if (!probe) throw new Error("UI-274 probe missing");
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture" });
    const geometry = await page.locator("button").evaluateAll((buttons) => buttons.map((button) => ({
      height: button.getBoundingClientRect().height,
      fits: button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight,
    })));
    return { result, geometry };
  } finally {
    await page.close();
  }
}

const icon = '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M0 0h16v16H0z" /></svg>';

test("UI-274 catches a final letter wrapped inside a nested desktop flex button", async () => {
  const { result, geometry } = await measure(`<button><span class="label">Movement</span><span class="badge">2</span>${icon}</button>
    <button>Filter</button><button>Drive</button><button>Space</button>`);
  expect(geometry.every(({ fits }) => fits)).toBe(true);
  expect(geometry[0]!.height).toBeGreaterThan(geometry[1]!.height);
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings).toEqual([
    expect.objectContaining({ message: expect.stringContaining('word "Movement" breaks across 2 lines'), element: expect.stringContaining("button") }),
  ]);
});

test("UI-274 accepts wrapped control phrases, badges, inline markup and ordinary languages", async () => {
  const { result } = await measure(`<button><span class="label">Save draft</span><span class="badge">New</span>${icon}</button>
    <button><span class="label">名前を変更する</span>${icon}</button>
    <button><span class="label">설정변경하기</span></button>
    <button><span>Édi<b>ter</b></span><span class="badge">Compte</span></button>
    <button><span lang="ar">حفظ</span></button>
    <button><span class="label">first<br>name</span></button>`);
  expect(result).toEqual({ status: "pass" });
});

test("UI-274 measures links, disclosures and semantic controls using the same rendered word check", async () => {
  for (const markup of [
    '<a href="#"><span class="label" style="display:inline-block">Move<b>ment</b></span></a>',
    '<details open><summary><span class="label" style="display:inline-block">Movement</span></summary></details>',
    '<span role="tab" class="label" style="display:inline-block">Movement</span>',
  ]) {
    expect((await measure(markup)).result.status).toBe("fail");
  }
});

test("UI-274 preserves intentional breaks and identifier exclusions in controls", async () => {
  const { result } = await measure(`<button><span class="label" style="hyphens:auto" lang="en">Organization</span></button>
    <button><span class="label">organizationId</span></button>
    <button><code class="label">organization</code></button>
    <button><span class="label">Move<wbr>ment</span></button>
    <button>Save<span hidden class="label">Movement</span></button>`);
  expect(result).toEqual({ status: "pass" });
});

test("UI-274 checks the visible sort label, excluding a clipped desktop header", async () => {
  const control = '<button><span class="label">Alphabetical</span></button>';
  const hidden = `<div style="position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)">${control}</div>`;
  expect((await measure(hidden + "<button>Grade</button>")).result.status).toBe("pass");
  expect((await measure(hidden + control)).result.status).toBe("fail");
});
