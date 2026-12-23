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

test("UI-004 counts a clamped line once when a link holds its words", async () => {
  const title = (words: string, height = "auto") => `<style>.title{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
      width:300px;height:${height};font:20px/20px sans-serif}.title a{display:inline-block;padding-bottom:4px;margin-bottom:-4px}</style>
    <div class="title"><a href="#">${words}</a></div>`;
  expect((await run("UI-004", title("Goal attempts", "1lh"))).status).toBe("pass");
  expect((await run("UI-004", title("Goal attempts that ran for longer than anyone expected them to", "1lh"))).status).toBe("fail");
});

test("UI-169 allows a ring the room its ancestor's overflow-clip-margin gives", async () => {
  const cell = (style: string) => `<style>button:focus{outline:2px solid blue}</style>
    <div style="width:200px;margin:20px;${style}"><button style="display:block;width:100%">Show</button></div>`;
  expect((await run("UI-169", cell("overflow:clip;overflow-clip-margin:10px"))).status).toBe("pass");
  expect((await run("UI-169", cell("overflow:clip;overflow-clip-margin:1px"))).status).toBe("fail");
  expect((await run("UI-169", cell("overflow:clip"))).status).toBe("fail");
  // The margin has no effect on a box that hides its overflow.
  expect((await run("UI-169", cell("overflow:hidden;overflow-clip-margin:10px"))).status).toBe("fail");
});

test("UI-225 leaves out a closed tooltip, not a closed dialog or an open tooltip", async () => {
  const fixed = (attributes: string, display: string) =>
    `<div style="transform:translateY(-1px)"><span ${attributes} style="position:fixed;top:0;display:${display}">Copy</span></div>`;
  expect((await run("UI-225", fixed('role="tooltip"', "none"))).status).not.toBe("fail");
  expect((await run("UI-225", fixed('role="tooltip"', "block"))).status).toBe("fail");
  expect((await run("UI-225", fixed('role="dialog"', "none"))).status).toBe("fail");
});

test("UI-220 accepts phone tabs that become a menu button, not tabs or text that vanish", async () => {
  const page = (menu: string, text = "") => `<style>@media (min-width:600px){.phone{display:none}}</style>
    <header>${menu}</header><main><p>Pick a workflow to run.</p><p class="phone">${text}</p></main>
    <nav class="phone" aria-label="Main tabs"><a href="/">Home</a> <a href="/chat">Chat</a> <a href="/reviews">Reviews</a></nav>`;
  const menu = '<button aria-label="Open navigation" aria-expanded="false"><svg width="16" height="16"></svg></button>';
  expect((await run("UI-220", page(menu))).status).toBe("pass");
  expect((await run("UI-220", page('<a href="/">Home</a> <a href="/chat">Chat</a> <a href="/reviews">Reviews</a>'))).status).toBe("pass");
  expect((await run("UI-220", page(""))).status).toBe("fail");
  expect((await run("UI-220", page(menu, "It cannot be undone once it has started."))).status).toBe("fail");
});

test("UI-041 takes a table row's words as its checkbox's label, never a text field's", async () => {
  const table = (control: string, words: string) => `<table><tr><td>${control}</td><td>${words}</td></tr></table>`;
  const box = '<input type="checkbox" aria-label="Select order 4471">';
  expect((await run("UI-041", table(box, "Order 4471"))).status).toBe("pass");
  expect((await run("UI-041", table(box, ""))).status).toBe("fail");
  expect((await run("UI-041", table('<input type="checkbox">', "Order 4471"))).status).toBe("fail");
  expect((await run("UI-041", table('<input placeholder="Quantity" aria-label="Quantity">', "Order 4471"))).status).toBe("fail");
  expect((await run("UI-041", `<div>${box} Order 4471</div>`)).status).toBe("fail");
});

test("UI-280 measures a filled panel's actions apart from the page's, and still reports uneven rows", async () => {
  const page = (panel: string) => `<section style="width:328px"><button style="width:328px;display:block">General</button>
    <div style="${panel}"><button>Revert</button> <button>Restart</button></div></section>`;
  expect((await run("UI-280", page("background:#432;padding:12px"))).status).not.toBe("fail");
  expect((await run("UI-280", page("padding:12px"))).status).toBe("fail");
  expect((await run("UI-280", page("background:#432;padding:0 0 0 12px"))).status).toBe("fail");
  const uneven = '<div style="background:#432;padding:12px;width:300px"><div><button style="margin-left:40px">One action</button></div><div><button>Other</button></div></div>';
  expect((await run("UI-280", uneven)).status).toBe("fail");
});

test("UI-037 counts neutral fills a step apart as one color, and every loud one", async () => {
  const buttons = (...fills: string[]) => fills.map((fill) => `<button style="background:${fill}">Go</button>`).join("");
  expect((await run("UI-037", buttons("rgb(20,25,37)", "rgb(24,30,43)", "#fff", "rgb(131,159,252)"))).status).toBe("pass");
  expect((await run("UI-037", buttons("rgb(20,25,37)", "rgb(58,34,31)", "#fff", "rgb(131,159,252)"))).status).toBe("fail");
  expect((await run("UI-037", buttons("rgb(200,40,40)", "rgb(210,50,30)", "rgb(40,160,60)", "rgb(40,60,200)"))).status).toBe("fail");
});

test("UI-053 reads a border as hover feedback, and leaves out words that only open a tooltip", async () => {
  const card = (hover: string) => `<style>[role=radio]{cursor:pointer;border:1px solid #888;width:200px}[role=radio]:hover{${hover}}</style>
    <div role="radio" tabindex="0" aria-checked="false">MCP server</div>`;
  expect((await run("UI-053", card("border-color:#00f"))).status).toBe("pass");
  expect((await run("UI-053", card(""))).status).toBe("fail");
  const words = (role: string, style = "") => `<span tabindex="0" aria-describedby="tip" style="${style}">agents/a.md</span><span id="tip" role="${role}" hidden>agents/a.md</span>`;
  expect((await run("UI-053", words("tooltip"))).status).not.toBe("fail");
  expect((await run("UI-053", words("tooltip", "cursor:pointer"))).status).toBe("fail");
  expect((await run("UI-053", words("note"))).status).toBe("fail");
});

test("UI-219 judges each axis by its own overflow", async () => {
  const box = (overflow: string) => `<div style="width:120px;height:20px;line-height:20px;${overflow}">All the statuses that wrap here</div>`;
  expect((await run("UI-219", box("overflow-x:clip;overflow-y:visible;overflow-wrap:anywhere"))).status).not.toBe("fail");
  expect((await run("UI-219", box("overflow:clip"))).status).toBe("fail");
  expect((await run("UI-219", box("overflow:hidden"))).status).toBe("fail");
  expect((await run("UI-219", box("overflow-x:clip;overflow-y:visible;white-space:nowrap"))).status).toBe("fail");
});

test("UI-097 leaves out a disabled choice that starts with a submit verb, not a disabled submit", async () => {
  const form = (role: string) => `<form><label for="u">URL</label><input id="u"><button type="button" ${role} aria-disabled="true">Send a webhook</button></form>`;
  expect((await run("UI-097", form('role="radio" aria-checked="true"'))).status).not.toBe("fail");
  expect((await run("UI-097", form(""))).status).toBe("fail");
});

test("UI-154 leaves out a filter chip's value, not a lone toggle or an action", async () => {
  const chips = '<div><button aria-pressed="false">Running</button><button aria-pressed="false">Done</button></div>';
  expect((await run("UI-154", chips)).status).not.toBe("fail");
  expect((await run("UI-154", '<div><button aria-pressed="false">Done</button></div>')).status).toBe("fail");
  expect((await run("UI-154", "<div><button>Running</button><button>Done</button></div>")).status).toBe("fail");
});

test("UI-117 tells same-named links apart by their row's words, never generic or repeated ones", async () => {
  const rows = (name: string, ...words: string[]) => `<ul>${words.map((word, at) => `<li><a href="/runs/${at}">${name}</a> <span>${word}</span></li>`).join("")}</ul>`;
  expect((await run("UI-117", rows("Summarize refunds", "Done, 2 minutes ago", "Failed, 3 days ago"))).status).toBe("pass");
  expect((await run("UI-117", rows("Summarize refunds", "Done", "Done"))).status).toBe("fail");
  expect((await run("UI-117", rows("Summarize refunds", "", ""))).status).toBe("fail");
  expect((await run("UI-117", rows("Learn more", "Refunds", "Orders"))).status).toBe("fail");
  expect((await run("UI-117", '<p><a href="/a">Runs</a> <a href="/b">Runs</a></p>')).status).toBe("fail");
});

test("UI-041 accepts a lone search box or composer beside its icon or button, not a form's fields", async () => {
  const icon = '<svg width="16" height="16"><circle r="6" cx="8" cy="8"/></svg>';
  const search = '<input type="search" aria-label="Search agents" placeholder="Search">';
  expect((await run("UI-041", `<div>${icon}${search}</div>`)).status).toBe("pass");
  expect((await run("UI-041", `<div>${search}</div>`)).status).toBe("fail");
  expect((await run("UI-041", `<div>${icon}<input type="search" placeholder="Search"></div>`)).status).toBe("fail");
  const send = '<button type="button">Send</button>';
  expect((await run("UI-041", `<div><textarea aria-label="Message"></textarea>${send}</div>`)).status).toBe("pass");
  expect((await run("UI-041", '<div><textarea aria-label="Message"></textarea><button aria-label="Send"><svg width="16" height="16"></svg></button></div>')).status).toBe("fail");
  expect((await run("UI-041", '<div><textarea aria-label="Message"></textarea></div>')).status).toBe("fail");
  expect((await run("UI-041", `<form><input placeholder="Email" aria-label="Email"><textarea aria-label="Message"></textarea>${send}</form>`)).status).toBe("fail");
});

test("UI-038 leaves out a dot beside a button's words, not a wordless button or a bright pill", async () => {
  const button = (width: string, words: string) => `<main style="background:black;color:white"><button style="background:#111;color:white"><span aria-hidden="true" style="display:inline-block;width:${width};height:8px;border-radius:50%;background:#fc6"></span>${words}</button></main>`;
  expect((await run("UI-038", button("8px", " Needs attention"))).status).toBe("pass");
  expect((await run("UI-038", button("8px", ""))).status).toBe("fail");
  expect((await run("UI-038", button("80px", " Needs attention"))).status).toBe("fail");
});

test("UI-293 counts a link that goes to where items come from, not a bare Go", async () => {
  const empty = (action: string) => `<main><section><h2>No models yet</h2><p>Models appear here once you connect a provider.</p>${action}</section></main>`;
  expect((await run("UI-293", empty('<a href="/providers">Go to Providers</a>'))).status).toBe("pass");
  expect((await run("UI-293", empty('<a href="/providers">Go</a>'))).status).toBe("fail");
  expect((await run("UI-293", empty(""))).status).toBe("fail");
});
