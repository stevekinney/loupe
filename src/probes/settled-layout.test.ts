import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { allProbes } from "./all";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser.close(); });

const run = async (id: string, html: string) => {
  await using page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent(html);
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  const fontSize = await page.evaluate(() => document.documentElement.style.fontSize);
  return { status: result.status, fontSize };
};

const shell = (pane: string, lines: number) => `<style>*{box-sizing:border-box}body{margin:0}</style>
  <div style="height:600px;overflow:hidden"><main style="height:600px;overflow:auto;${pane}">
    <div><div data-bar style="position:sticky;top:20px;height:30px">Bar</div><div style="height:${lines}px">Rows</div></div>
  </main></div>`;

test("UI-227 takes a pane with nothing to scroll as the scroller, not as a blocker", async () => {
  expect((await run("UI-227", shell("", 100))).status).toBe("pass");
});

test("UI-227 still reports a sideways table wrapper that stops its header from sticking", async () => {
  const wrapper = (style: string, height: number) => `<div style="${style}"><div style="position:sticky;top:0;height:30px">Head</div>
    <div style="height:${height}px">Rows</div></div>`;
  for (const height of [100, 3000]) {
    expect((await run("UI-227", wrapper("overflow-x:auto", height))).status).toBe("fail");
    expect((await run("UI-227", wrapper("overflow:hidden", height))).status).toBe("fail");
  }
});

test("UI-227 counts the scroller's own padding in where a sticky element rests", async () => {
  expect((await run("UI-227", shell("padding-top:16px", 3000))).status).toBe("pass");
  expect((await run("UI-227", shell("", 3000))).status).toBe("pass");
});

const row = (settles: boolean) => `<style>
    #list{width:700px} button{display:block;width:200px;overflow:hidden;white-space:nowrap;padding:0;border:0;font-size:1rem}
    #list.stacked button{width:100%}
  </style><div id="list"><button><span>Check the order</span></button></div><script>
    const list=document.querySelector("#list"),button=list.querySelector("button");
    new ResizeObserver(() => { if (${settles}) list.classList.toggle("stacked", parseFloat(getComputedStyle(button).fontSize) > 20); }).observe(button);
  </script>`;

test("UI-002 reads a list after it settles at 200% text, and leaves it as it was", async () => {
  const settled = await run("UI-002", row(true).replace("Check the order", "Check this order now"));
  expect(settled.fontSize).toBe("");
  expect(settled.status).not.toBe("fail");
  expect((await run("UI-002", row(false).replace("Check the order", "Check this order now"))).status).toBe("fail");
});
