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

test("UI-012 ignores rounding and a first item with no gap above it, and reports a real difference", async () => {
  const list = (paddings: string[], style = "") => `<ul style="margin:0;padding:0;list-style:none">${paddings.map((padding) =>
    `<li style="padding:${padding};${style}">Row</li>`).join("")}</ul>`;
  expect((await run("UI-012", list(["0 16px 0 47.6026px", "0 16px 0 47.6025px", "0 16px 0 47.6028px"]))).status).toBe("pass");
  expect((await run("UI-012", list(["0", "12px 0 0", "12px 0 0"]))).status).toBe("pass");
  // A filled row shows its own inset, so a first row without one is uneven.
  expect((await run("UI-012", list(["0", "12px 0 0", "12px 0 0"], "background:#ddd"))).status).toBe("fail");
  expect((await run("UI-012", list(["12px 0 0", "0", "12px 0 0"]))).status).toBe("fail");
  expect((await run("UI-012", list(["0 16px", "0 15px", "0 16px"]))).status).toBe("fail");
});

test("UI-018 leaves a field's own description out of the gap under its label", async () => {
  const field = (id: string, gap: number, described = true) => `<div style="margin-bottom:24px"><label for="${id}" style="display:block">Name</label>
    <p id="${id}-note" style="margin:${gap}px 0;height:60px">What this name is for.</p>
    <input id="${id}" style="display:block" ${described ? `aria-describedby="${id}-note"` : ""}></div>`;
  expect((await run("UI-018", field("a", 4) + field("b", 4))).status).toBe("pass");
  expect((await run("UI-018", field("a", 20) + field("b", 20))).status).toBe("fail");
  expect((await run("UI-018", field("a", 4, false) + field("b", 4, false))).status).toBe("fail");
});

test("UI-162 measures a control by the frame drawn tightly around it", async () => {
  const chips = (border: string) => `<style>button{height:32px;box-sizing:border-box;border:1px solid}</style><div style="display:flex">
    <button>All</button><span style="display:inline-flex;${border}"><button style="height:30px;border:0">Goals</button></span></div>`;
  expect((await run("UI-162", chips("border:1px solid"))).status).toBe("pass");
  expect((await run("UI-162", chips(""))).status).toBe("fail");
  expect((await run("UI-162", chips("border:1px solid;padding:6px 0"))).status).toBe("fail");
});

test("UI-026 lets an identifier fill a heading's last line, not a stray word", async () => {
  const heading = (last: string) => `<h1 style="width:220px;font:24px/1.2 sans-serif">Summarize the open refunds ${last}</h1>`;
  expect((await run("UI-026", heading('<code style="display:block">refunds-2026</code>'))).status).toBe("pass");
  expect((await run("UI-026", heading('<span style="display:block">today</span>'))).status).toBe("fail");
});

test("UI-280 counts an icon-only control at the end of a row of actions", async () => {
  const page = (search: string, end: number) => `<section style="width:360px"><div style="display:flex;gap:8px">
      <button style="width:200px">Status</button><button style="width:80px">Filter</button>${search}</div>
    <div style="margin-top:60px"><button style="display:block;width:130px;margin-left:${end - 130}px">Restart</button></div></section>`;
  const search = '<button aria-label="Search" style="width:32px"><svg width="16" height="16"></svg></button>';
  expect((await run("UI-280", page(search, 328))).status).toBe("pass");
  expect((await run("UI-280", page("", 328))).status).toBe("fail");
  expect((await run("UI-280", page(search, 300))).status).toBe("fail");
});
