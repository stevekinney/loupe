import { runSteps } from "../verify/steps";
import { observeControls } from "./observations";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, type Page, chromium } from "playwright";
import { defaultProbes, runProbes, selectProbes } from "../cli/run-probes";
import { allProbes } from "./all";

// Regression: with --step, a probe can start on a form that was already submitted. UI-050 then read the error the
// submit had put there as an error shown "while still typing", though the field had been validated before the probe
// typed anything. Correcting a field that already has an error may keep the error until the value is valid.
const form = (validateOnInput: string) => `<!doctype html><title>Invite</title>
<form novalidate>
  <label for="email">Email</label>
  <input id="email" type="email" aria-describedby="email-error">
  <p id="email-error" hidden>Enter a valid email address.</p>
  <button type="submit">Send</button>
</form>
<script>
  const input = document.getElementById("email");
  const error = document.getElementById("email-error");
  let touched = false;
  const validate = () => {
    const bad = !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(input.value);
    error.hidden = !bad;
    input.setAttribute("aria-invalid", String(bad));
  };
  document.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    touched = true;
    validate();
  });
  input.addEventListener("blur", () => { touched = true; validate(); });
  input.addEventListener("input", () => { if (${validateOnInput}) validate(); });
</script>`;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

function fixtureProbe(page: Page, id: string) {
  const probe = allProbes.find((candidate) => candidate.id === id);
  if (!probe) throw new Error(`${id} probe missing`);
  return async (html: string, scopeSelector = "body", submitFirst = false) => {
    await page.setContent(html);
    if (submitFirst) await page.click("button");
    // Fixture mode: these pages are set as content, and UI-061 reloads the page in page mode.
    return probe.run({
      page,
      scope: page.locator(scopeSelector),
      mode: "fixture",
      stepped: submitFirst,
    });
  };
}

async function runProbe(html: string, submitFirst: boolean, id = "UI-050", scopeSelector = "body") {
  await using page = await browser.newPage();
  return await fixtureProbe(page, id)(html, scopeSelector, submitFirst);
}

const insetList = (rows: string) => `<!doctype html><ul style="margin:0;padding:0;list-style:none">${rows}</ul>`;

test("UI-001 compares a transformed container and its contents on the same scale", async () => {
  const scaled = (width: number) => `<div style="transform-origin:top left;transform:scale(0.5);width:120px"><span style="display:block;width:${width}px">Title</span></div>`;
  expect((await runProbe(scaled(180), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(scaled(120), false, "UI-001")).status).toBe("pass");
});

test("UI-001 measures text inside balanced edge-to-edge rows", async () => {
  const list = (text: string, margin = "-16px") => `<section style="width:273px;margin:0 16px"><div style="margin-inline:${margin}"><ul style="padding:0;list-style:none;margin:0"><li><a href="#" style="display:block;padding-inline:16px">${text}</a></li></ul></div></section>`;
  expect((await runProbe(list("Short label"), false, "UI-001")).status).toBe("pass");
  expect((await runProbe(list("Unbreakable".repeat(30)), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(list("Short label", "-16px -24px"), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(list('Label<img alt="Image" style="display:block;margin-left:260px;width:30px;height:10px">'), false, "UI-001")).status).toBe("fail");
  const clipped = (text: string) => list(text).replace("margin-inline:", "overflow:hidden;margin-inline:");
  expect((await runProbe(clipped("Short label"), false, "UI-001")).status).toBe("pass");
  expect((await runProbe(clipped("Unbreakable".repeat(30)), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(`<div style="width:280px;overflow:hidden">${list("Short label")}</div>`, false, "UI-001")).status).toBe("fail");
});

test("UI-038 identifies an accessibility-hidden status dot inside a link", async () => {
  const dot = '<span aria-hidden="true" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:white"></span>';
  expect((await runProbe(`<main style="background:black"><a href="#">${dot} Ready</a></main>`, false, "UI-038")).status).toBe("pass");
  expect((await runProbe(`<main style="background:black"><a href="#" aria-label="Ready">${dot}</a></main>`, false, "UI-038")).status).toBe("fail");
});

test("UI-038 measures marks inside a focusable panel and a labelled chart without clearing widgets", async () => {
  const panel = (child: string) => `<main style="background:#111"><div role="tabpanel" tabindex="0">${child}</div></main>`;
  const dot = '<span aria-hidden="true" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:white"></span>';
  const chart = '<span role="img" aria-label="Started 6ms in, took 1ms" style="display:block;width:110px;height:8px;background:#222"><span style="display:block;width:38%;height:100%;background:white"></span></span>';
  const read = async (markup: string) => (await runProbe(panel(markup), false, "UI-038")).status;
  expect(await read("Needs you" + dot)).toBe("pass");
  const scaled = (scale: number, content: string) => `<div style="transform-origin:0 0;transform:scale(${scale});font-size:16px">Ready${content}</div>`;
  expect(await read(scaled(3, dot + chart))).toBe("pass");
  expect(await read(scaled(0.5, dot.replaceAll("8px", "24px")))).toBe("fail");
  expect(await read(scaled(0.5, chart.replace("height:8px", "height:24px")))).toBe("fail");
  expect(await read(`<button style="background:#222">${dot}</button>`)).toBe("fail");
  expect(await read(`<button style="background:#222">Step 1${chart}</button>`)).toBe("pass");
  expect(await read(`<button style="background:white">Step 1${chart}</button>`)).toBe("fail");
  expect(await read(chart.replace('role="img"', 'role="button"'))).toBe("fail");
  expect(await read(chart.replace('height:8px', 'height:80px'))).toBe("fail");
  expect(await read(chart.replace('<span style=', '<span tabindex="0" style='))).toBe("fail");
  expect(await read(chart + '<div style="background:white">Calendar</div>')).toBe("fail");
});

test("UI-024 counts rendered text but excludes clipped and invisible ancestors", async () => {
  const base = Array.from({ length: 6 }, (_, index) => `<span style="font-size:${12 + index}px">Visible</span>`).join("");
  const hidden = '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);font-size:30px">Hidden</span>';
  const menu = '<aside><nav style="font-size:30px">Menu</nav></aside>';
  expect((await runProbe(menu + '<main>' + base + '</main>', false, "UI-024")).status).toBe("pass");
  expect((await runProbe('<main>' + menu + base + '</main>', false, "UI-024")).status).toBe("fail");
  const scrolled = '<div style="height:14px;overflow:auto"><div style="margin-top:70px;font-size:30px">Reachable</div></div>';
  expect((await runProbe(base + scrolled, false, "UI-024")).status).toBe("fail");
  expect((await runProbe(base + hidden, false, "UI-024")).status).toBe("pass");
  expect((await runProbe(base + '<span style="opacity:0"><span style="font-size:30px">Hidden</span></span>', false, "UI-024")).status).toBe("pass");
  expect((await runProbe(base + '<span aria-hidden="true" style="display:contents;font-size:30px">Visible</span>', false, "UI-024")).status).toBe("fail");
  expect((await runProbe(base + '<span style="font-size:30px">Visible</span>', false, "UI-024")).status).toBe("fail");
});

test("UI-038 distinguishes decorative status markers from widgets", async () => {
  const frame = (content: string) => `<main style="background:#111;padding:20px">${content}</main>`;
  const style = 'style="display:inline-block;width:12px;height:12px;border-radius:50%;background:white"';
  expect((await runProbe(frame(`<span aria-hidden="true" ${style}></span>`), false, "UI-038")).status).toBe("pass");
  expect((await runProbe(frame(`<span aria-hidden="true" ${style.replaceAll("12px","120px")}></span>`), false, "UI-038")).status).toBe("fail");
  const status = `<a href="#"><span role="img" aria-label="Offline"><span aria-hidden="true" ${style}></span></span>Account</a>`;
  expect((await runProbe(frame(status), false, "UI-038")).status).toBe("pass");
  expect((await runProbe(frame(`<span ${style}></span>`), false, "UI-038")).status).toBe("fail");
  expect((await runProbe(frame(`<button><span aria-hidden="true" ${style}></span></button>`), false, "UI-038")).status).toBe("fail");
  expect((await runProbe(frame(`<span aria-hidden="true" ${style}>Text</span>`), false, "UI-038")).status).toBe("fail");
});

test("UI-125 measures coarse pointer styles and restores pointer state", async () => {
  for (const hasTouch of [false, true]) {
    const context = await browser.newContext({ hasTouch });
    try {
      const page = await context.newPage();
      const probe = allProbes.find((item) => item.id === "UI-125")!;
      await page.setContent(`<style>input{font-size:13px}@media (pointer:coarse){input{font-size:16px}}</style><input>`);
      const state = () => page.evaluate(() => ({ coarse: matchMedia("(pointer:coarse)").matches, fine: matchMedia("(pointer:fine)").matches, hover: matchMedia("(hover:hover)").matches, touches: navigator.maxTouchPoints, width: innerWidth }));
      const before = await state();
      const run = () => probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
      expect((await run()).status).toBe("pass");
      expect(await state()).toEqual(before);
      await page.addStyleTag({ content: "input{font-size:12px!important}" });
      expect((await run()).status).toBe("fail");
      expect(await state()).toEqual(before);
    } finally { await context.close(); }
  }
});

test("UI-226 tests the actual scroller when the viewport cannot scroll", async () => {
  const classic = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--disable-features=OverlayScrollbar,FluentOverlayScrollbar"] });
  try {
    const page = await classic.newPage();
    const probe = allProbes.find((item) => item.id === "UI-226")!;
    const run = () => probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
    for (const overflow of ["hidden", "clip"]) {
      await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}main{height:100%}</style><main>Fixed shell</main>`);
      expect((await run()).status).toBe("not-applicable");
      for (const stable of [false, true]) {
        await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}main{height:100%;overflow:auto;scrollbar-gutter:${stable ? "stable" : "auto"}}article{height:2000px}</style><main><article>Content</article></main>`);
        expect((await run()).status).toBe(stable ? "pass" : "fail");
        await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}div{height:100%;overflow:auto;scrollbar-gutter:${stable ? "stable" : "auto"}}main{height:2000px}</style><div><main>Content</main></div>`);
        expect((await run()).status).toBe(stable ? "pass" : "fail");
      }
      await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}main{height:100%;overflow:auto}article{height:2000px;width:200px}</style><main><article>Fixed width</article></main>`);
      expect((await run()).status).toBe("pass");
      await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}main{height:100%;overflow:auto}</style><main><article>Short content</article></main>`);
      expect((await run()).status).toBe("fail");
      await page.setContent(`<style>html,body{overflow:${overflow};height:100%;margin:0}main{height:100%;overflow:auto}</style><main>${"Text ".repeat(10000)}</main>`);
      expect((await run()).status).toBe("fail");
    }
    await page.setContent('<style>main{height:2000px}</style><main>Scrolling page</main>');
    expect((await run()).status).toBe("fail");
  } finally { await classic.close(); }
});

test("UI-001 distinguishes compensated empty padding from visible overflow", async () => {
  const panel = (contents: string, extra = "") => `<nav style="width:200px"><ol style="box-sizing:content-box;overflow:hidden;list-style:none;padding:2px 2px 2px 6px;margin:-2px -2px -2px -6px;width:100%">${contents}</ol></nav>${extra}`;
  expect((await runProbe(panel('<li>Home</li>'), false, "UI-001")).status).toBe("pass");
  expect((await runProbe(panel('<li><button style="width:210px">Action</button></li>'), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(panel('<li>Home</li>', '<style>ol{background:red}</style>'), false, "UI-001")).status).toBe("fail");
  const clipped = (contents: string, extra = "") =>
    `<div style="width:200px;overflow-x:clip">${panel(contents, extra)}</div>`;
  expect((await runProbe(clipped("<li>Home</li>"), false, "UI-001")).status).toBe("pass");
  expect((await runProbe(clipped("<li>Home</li>").replace("overflow-x:clip", "overflow-x:auto"), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(clipped('<li><button style="width:210px">Action</button></li>'), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(clipped("<li>Home</li>", "<style>ol{background:red}</style>"), false, "UI-001")).status).toBe("fail");
  expect((await runProbe(clipped("<li>Home</li>", "<style>ol{margin-right:-12px!important}</style>"), false, "UI-001")).status).toBe("fail");
  await using page = await browser.newPage();
  await page.setContent(panel('<li>Home</li>') + '<div style="width:600px">Page overflow</div>');
  const probe = allProbes.find((item) => item.id === "UI-001")!;
  const result = await probe.run({ page, scope: page.locator("body"), mode: "page", stepped: false });
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings.some((finding) => finding.element === "html")).toBe(true);
});

test("UI-226 measures every visible child and ignores unconstrained auto containers", async () => {
  const classic = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--disable-features=OverlayScrollbar,FluentOverlayScrollbar"] });
  try {
    const page = await classic.newPage();
    const probe = allProbes.find((item) => item.id === "UI-226")!;
    const run = () => probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
    const html = (stable: boolean) => `<style>html,body{overflow:hidden;height:100%;margin:0}main{height:100%;overflow:auto;scrollbar-gutter:${stable ? "stable" : "auto"}}.fixed{width:200px;height:20px}.fluid{height:2000px}</style><main><div class="fixed">Fixed</div><div class="fluid">Fluid</div></main>`;
    await page.setContent(html(false));
    expect((await run()).status).toBe("fail");
    await page.setContent(html(false).replace('<div class="fluid">Fluid</div>', '<div style="display:contents"><div class="fluid">Fluid</div></div>'));
    expect((await run()).status).toBe("fail");
    await page.setContent(html(true));
    expect((await run()).status).toBe("pass");
    await page.setContent('<style>html,body{overflow:hidden;height:100%;margin:0}main{overflow:auto}</style><main><div>Unconstrained</div></main>');
    expect((await run()).status).toBe("not-applicable");
    await page.setContent('<style>html{scrollbar-gutter:stable}html,body{margin:0;height:100%}.shell{height:100vh;overflow:hidden}.shell-inner{height:100%;overflow:clip}main{height:100%;overflow:auto}article{height:2000px}</style><div class="shell"><div class="shell-inner"><main><article>Content</article></main></div></div>');
    expect((await run()).status).toBe("fail");
    await page.setContent('<style>html,body{overflow:hidden;height:100%;margin:0}main{height:100%}.horizontal{display:flex;overflow:auto;width:150px;height:55px}.horizontal>*{flex:none;width:100px;height:40px}</style><main><div class="horizontal"><div>One</div><div>Two</div></div></main>');
    expect((await run()).status).toBe("not-applicable");
  } finally { await classic.close(); }
});

test("UI-015 separates floating overlays from positioned row labels", async () => {
  const rows = (role: string, position: string) =>
    `<ul style="list-style:none;font:16px/20px sans-serif"><li style="height:20px;position:relative">First<div role="${role}" style="position:${position};top:20px;left:0"><span>Details</span></div></li><li>Second item</li></ul>`;
  for (const role of ["tooltip", "menu", "listbox", "dialog"])
    expect((await runProbe(rows(role, "absolute"), false, "UI-015")).status).toBe("pass");
  expect((await runProbe(rows("note", "absolute"), false, "UI-015")).status).toBe("fail");
  expect((await runProbe(rows("menu", "static"), false, "UI-015")).status).toBe("fail");
});

test("UI-015 detects visible text intersecting adjacent list items", async () => {
  const rows = (height: number, extra = "") => `<ul style="padding:0;list-style:none"><li style="height:${height}px"><div>First item</div><div>Schedule details</div></li><li><div>Second item</div><div>More details</div></li></ul>${extra}`;
  expect((await runProbe(rows(25), false, "UI-015")).status).toBe("fail");
  const scaled = (scale: number, height: number) =>
    rows(25, `<style>ul{font:16px/18px sans-serif;overflow:hidden;height:${height}px;transform:scale(${scale});transform-origin:top left}</style>`);
  expect((await runProbe(scaled(2, 40), false, "UI-015")).status).toBe("fail");
  expect((await runProbe(scaled(0.5, 24), false, "UI-015")).status).toBe("pass");
  const inline = rows(25).replace("Schedule details", '<span style="overflow:hidden">Schedule details</span>');
  expect((await runProbe(inline, false, "UI-015")).status).toBe("fail");
  expect((await runProbe(rows(40), false, "UI-015")).status).toBe("pass");
  expect((await runProbe(rows(25, '<style>li{overflow:hidden}</style>'), false, "UI-015")).status).toBe("pass");
});

test("UI-300 measures the outside frame around numbered and floating code", async () => {
  const panel = (edge: string, unrelated = false) => `<section style="background:#0d131d;padding:20px"><div style="background:#0f1521;border:2px solid ${edge};position:relative"><div><span>SQL</span><button aria-label="Copy code" style="float:right">Copy</button></div><div><span aria-hidden="true" style="float:left">1</span><pre style="margin:0"><code style="display:block;background:#0f1521">select 1</code></pre></div>${unrelated ? '<p>Unrelated message</p>' : ''}</div></section>`;
  expect((await runProbe(panel("#111823"), false, "UI-300")).status).toBe("fail");
  expect((await runProbe(panel("white"), false, "UI-300")).status).toBe("pass");
  expect((await runProbe(panel("white", true), false, "UI-300")).status).toBe("fail");
  const highlighted = panel("white").replace('display:block;background:#0f1521', 'display:block;background:#0f1521;border:1px solid #111823');
  expect((await runProbe(highlighted, false, "UI-300")).status).toBe("pass");
  const floating = panel("white").replace('<div><span>SQL</span><button aria-label="Copy code" style="float:right">Copy</button></div>', '<button aria-label="Copy code" style="position:absolute;right:0;top:0">Copy</button>');
  expect((await runProbe(floating, false, "UI-300")).status).toBe("pass");
  expect((await runProbe(floating.replace('2px solid white', '2px solid #111823'), false, "UI-300")).status).toBe("fail");
});

test("UI-300 finds a shared frame when the copy button names the displayed data", async () => {
  const block = (label: string, edge: string, floating: boolean) =>
    `<section style="background:#111823;padding:20px"><div style="position:relative;background:#111823;border:1px solid ${edge}"><div style="${floating ? "position:absolute;right:0;top:0" : "display:flex;justify-content:space-between"}">${floating ? "" : "<span>json</span>"}<button aria-label="${label}">Copy</button><span role="tooltip" aria-hidden="true" hidden>${label}</span></div><div style="background:#111823"><div><pre style="background:#111823;margin:0;padding:24px"><code>{"enabled":true}</code></pre></div></div></div></section>`;
  for (const [label, floating] of [["Copy client configuration", true], ["Copy Input JSON Schema", false]] as const) {
    expect((await runProbe(block(label, "white", floating), false, "UI-300")).status).toBe("pass");
    expect((await runProbe(block(label, "#111823", floating), false, "UI-300")).status).toBe("fail");
  }
  expect((await runProbe(block("Edit configuration", "white", true), false, "UI-300")).status).toBe("fail");
  const unrelated = block("Copy link", "white", false).replace("<span>json</span>", "<span>My workspace</span>");
  expect((await runProbe(unrelated, false, "UI-300")).status).toBe("fail");
  const extra = block("Copy sample", "white", false).replace("</button>", "</button><a href='#'>View details</a>");
  expect((await runProbe(extra, false, "UI-300")).status).toBe("fail");
});

test("UI-300 accounts for an adjacent code copy rail without adopting unrelated frames", async () => {
  const panel = (edge: string, action: string, railWidth = 44) => `<section style="background:#0d131d;padding:10px"><div style="position:relative;box-sizing:border-box;width:768px;background:#0f1521;border:1px solid ${edge}"><div style="position:absolute;right:0;top:0;width:${railWidth}px"><button aria-label="${action}"></button></div><div style="width:722px;background:#0f1521"><div><pre style="margin:0;background:#0f1521">output</pre></div></div></div></section>`;
  expect((await runProbe(panel("white", "Copy JSON code"), false, "UI-300")).status).toBe("pass");
  expect((await runProbe(panel("#111823", "Copy JSON code"), false, "UI-300")).status).toBe("fail");
  expect((await runProbe(panel("white", "Copy message"), false, "UI-300")).status).toBe("fail");
  expect((await runProbe(panel("white", "Copy JSON code", 20), false, "UI-300")).status).toBe("fail");
});

test("UI-015 distinguishes a flex auto margin from uneven fixed gaps", async () => {
  const list = (margin: string) => `<ul style="display:flex;flex-direction:column;height:300px;list-style:none;padding:0;gap:2px"><li>First</li><li>Second</li><li>Third</li><li style="margin-top:${margin}">Last</li></ul>`;
  expect((await runProbe(list("auto"), false, "UI-015")).status).toBe("pass");
  expect((await runProbe(list("50px"), false, "UI-015")).status).toBe("fail");
  expect((await runProbe(list("auto").replace("<li>Second", '<li style="margin-top:12px">Second'), false, "UI-015")).status).toBe("fail");
  const flexChild = (margin: string) => `<nav style="height:300px;display:flex;flex-direction:column">${list(margin).replace('height:300px;', 'flex:1 1 0%;margin:0;')}</nav>`;
  expect((await runProbe(flexChild("auto"), false, "UI-015")).status).toBe("pass");
  expect((await runProbe(flexChild("50px"), false, "UI-015")).status).toBe("fail");
  await using page = await browser.newPage();
  await page.setContent(list("auto").replace("height:300px", "height:300px !important"));
  const before = await page.locator("ul").getAttribute("style");
  const probe = allProbes.find((item) => item.id === "UI-015")!;
  await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  expect(await page.locator("ul").getAttribute("style")).toBe(before);
});

test("UI-299 distinguishes three edges from consistent full-bleed rules", async () => {
  const collection = (groupInset: number, rowInset: number) => `<div style="width:200px"><div class="heading">Today</div><ul><li><a href="#" aria-current="page">Selected</a></li><li>Other</li></ul></div><style>ul{padding:0;list-style:none}.heading,li{position:relative}.heading:after,li:first-child:after{content:'';position:absolute;bottom:0;border-bottom:1px solid}.heading:after{left:${groupInset}px;right:${groupInset}px}li:first-child:after{left:${rowInset}px;right:${rowInset}px}li:first-child{background:#ddd}</style>`;
  expect((await runProbe(collection(8, 14), false, "UI-299")).status).toBe("fail");
  expect((await runProbe(collection(8, 14), false, "UI-299", "[aria-current]")).status).toBe("fail");
  expect((await runProbe(collection(14, 14), false, "UI-299")).status).toBe("pass");
  const nested = collection(8, 14) + "<style>li{background:white!important}a{display:block;margin:0 8px;background:blue}</style>";
  expect((await runProbe(nested, false, "UI-299")).status).toBe("pass");
  for (const scale of [0.5, 2]) {
    const zoom = `<style>body>div{transform:scale(${scale});transform-origin:top left}</style>`;
    expect((await runProbe(nested.replaceAll("14px", "20px") + zoom, false, "UI-299")).status).toBe("pass");
    expect((await runProbe(collection(8, 20) + zoom, false, "UI-299")).status).toBe("fail");
  }
  expect((await runProbe(nested.replace("0 8px", "0 4px"), false, "UI-299")).status).toBe("fail");
  const badge = collection(8, 14) + "<style>a{background:white;margin-left:8px}</style>";
  expect((await runProbe(badge, false, "UI-299")).status).toBe("fail");
  const earlier = '<div class="heading" style="margin-inline:6px">Older</div><ul><li>Earlier</li></ul>';
  expect((await runProbe(collection(14, 14).replace('<div class="heading">', earlier + '<div class="heading">'), false, "UI-299")).status).toBe("pass");
  for (const hidden of ["border-color:transparent", "border-width:0", "opacity:0"]) {
    const invisible = collection(8, 14) + `<style>.heading::after{${hidden}}</style>`;
    expect((await runProbe(invisible, false, "UI-299")).status).toBe("not-applicable");
  }
  expect((await runProbe(`<ul><li><a aria-current="page">Selected</a></li></ul>`, false, "UI-299")).status).toBe("not-applicable");
  expect((await runProbe(collection(8, 14).replaceAll("border-bottom:1px solid", "height:1px;background:black"), false, "UI-299")).status).toBe("fail");
});

test("UI-013 aligns checkbox and radio indicators with the first label line", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const choice = (type: "checkbox" | "radio", extra = "") => `
    <label style="display:flex;align-items:flex-start;gap:8px;width:180px;font:16px/16px sans-serif;${extra}">
      <input type="${type}" style="width:16px;height:16px;flex:none;margin:0" />
      <span>First line<br>Second line</span>
    </label>`;

  expect((await measure(choice("checkbox"))).status).toBe("pass");
  expect((await measure(choice("radio"))).status).toBe("pass");
  expect((await measure(choice("checkbox", "align-items:center"))).status).toBe("fail");
  expect((await measure(choice("radio", "align-items:center"))).status).toBe("fail");
  const custom = (extra = "") => `<div style="display:flex;align-items:flex-start;gap:8px"><div role="checkbox" aria-labelledby="choice-label" style="width:16px;height:16px;border:1px solid;${extra}"></div><div id="choice-label">Custom choice<br>with more detail</div></div>`;
  expect((await measure(custom())).status).toBe("pass");
  expect((await measure(custom("margin-top:12px"))).status).toBe("fail");
});

test("UI-013 uses the painted square under a transparent full-label hit area", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const choice = (style: string, decorative = "") => `
    <label style="position:relative;display:flex;align-items:start;gap:8px;width:180px;font:16px/16px sans-serif">
      <input type="checkbox" style="position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0">
      <span ${decorative} style="width:16px;height:16px;box-sizing:border-box;border:1px solid;${style}"></span>
      <span>First line<br>Second line</span>
    </label>`;
  for (const decorative of ["", 'aria-hidden="true"']) {
    expect((await measure(choice("", decorative))).status).toBe("pass");
    expect((await measure(choice("margin-top:8px", decorative))).status).toBe("fail");
  }
  expect((await measure(choice("opacity:0"))).status).toBe("not-applicable");
});

test("UI-013 distinguishes an input sibling from a second-line hint decoration", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const dot = '<i style="display:inline-block;width:4px;height:4px;background:green"></i>';
  const choice = (offset: number, extra = "") => `
    <label style="position:relative;display:flex;align-items:start;gap:8px;width:180px;font:16px/16px sans-serif">
      <input type="checkbox" style="position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0">
      <span aria-hidden="true" style="width:16px;height:16px;box-sizing:border-box;border:1px solid;margin-top:${offset}px"></span>
      ${extra}<span>First line<br>Second line${dot}</span>
    </label>`;
  expect((await measure(choice(0))).status).toBe("pass");
  expect((await measure(choice(8))).status).toBe("fail");
  expect((await measure(choice(0, dot))).status).toBe("not-verified");
  expect((await measure(choice(0, dot) + choice(8))).status).toBe("fail");
});

test("UI-013 measures a painted input wrapper and ignores other controls in the label", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const input = '<input type="checkbox" style="position:absolute;inset:0;opacity:0">';
  const label = (markup: string) => `<label style="position:relative;display:flex;align-items:start;gap:8px;width:180px;font:16px/16px sans-serif">
    ${markup}<span>First line<br>Second line</span></label>`;
  const box = (offset: number, content: string) => `<span style="position:relative;display:inline-block;width:16px;height:16px;box-sizing:border-box;border:1px solid;margin-top:${offset}px">${content}</span>`;
  expect((await measure(label(box(0, input)))).status).toBe("pass");
  expect((await measure(label(box(8, input)))).status).toBe("fail");
  for (const action of ['<button aria-label="Remove"></button>', '<span role="button" aria-label="Remove"></span>']) {
    const paintedAction = action.replace('aria-label', 'style="width:16px;height:16px;border:1px solid;margin-top:8px" aria-label');
    expect((await measure(label(input + paintedAction))).status).toBe("not-applicable");
    expect((await measure(label(input + box(8, action)))).status).toBe("not-applicable");
    expect((await measure(label(input + box(0, "") + paintedAction))).status).toBe("pass");
  }
});

test("UI-013 checks an explicit caption and indicator inside a custom choice", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  for (const role of ["checkbox", "radio"]) {
    const label = (offset: number | null) => `
      <div role="${role}" aria-checked="false" aria-labelledby="caption" tabindex="0" style="display:flex;gap:8px;width:200px;font:16px/16px sans-serif">
        ${offset === null ? "" : `<i aria-hidden="true" style="display:block;box-sizing:border-box;width:16px;height:16px;border:1px solid;margin-top:${offset}px"></i>`}
        <span id="caption">First line<br>Second line</span>
      </div>`;
    expect((await measure(label(0))).status).toBe("pass");
    expect((await measure(label(8))).status).toBe("fail");
    expect((await measure(label(null))).status).toBe("not-applicable");
  }
});

test("UI-013 measures custom choices named by their visible contents", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  for (const role of ["checkbox", "radio"]) {
    const choice = (offset: number, caption: string) => `
      <div role="${role}" aria-checked="false" tabindex="0" style="display:flex;gap:8px;width:200px;font:16px/16px sans-serif">
        <span aria-hidden="true" style="width:16px;height:16px;box-sizing:border-box;border:1px solid;margin-top:${offset}px"></span>
        ${caption}
      </div>`;
    for (const caption of ["Receive updates", "<span>Receive<br>updates</span>"]) {
      expect((await measure(choice(8, caption))).status).toBe("fail");
      expect((await measure(choice(0, caption))).status).toBe("pass");
    }
    expect((await measure(choice(8, "<span hidden>Hidden</span>"))).status).toBe("not-applicable");
    expect((await measure(choice(8, ""))).status).toBe("not-applicable");
  }
});

test("UI-013 measures the visible caption past clipped assistive text", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const choice = (clip: string, offset = 0, text = "Visible caption") => `
    <label style="position:relative;display:flex;gap:8px;margin-top:60px;font:16px/16px sans-serif">
      <input type="checkbox" style="width:16px;height:16px;margin:${offset}px 0 0">
      <span style="position:absolute;top:-40px;${clip}"><span>Assistive context</span></span>
      <span>${text}</span>
    </label>`;
  for (const clip of ["clip:rect(0,0,0,0)", "clip-path:inset(50%)", "clip-path:inset(0 100% 0 0)"]) {
    expect((await measure(choice(clip))).status).toBe("pass");
    expect((await measure(choice(clip, 8))).status).toBe("fail");
    expect((await measure(choice(clip, 0, ""))).status).toBe("not-applicable");
  }
  expect((await measure(choice("clip-path:inset(50% 0 0)"))).status).toBe("fail");
});

test("UI-013 follows the first caption line past raised markers and a longer second line", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  for (const caption of [
    '<sup style="line-height:0">*</sup>Caption',
    'Caption<sub style="line-height:0">1</sub>',
    '<span style="position:relative;top:-6px">*</span>Cap<strong>tion</strong>',
  ]) {
    const choice = (offset: number) => `<label style="display:flex;align-items:start;gap:8px;width:180px;font:16px/16px sans-serif">
      <input type="checkbox" style="width:16px;height:16px;flex:none;margin:${offset}px 0 0">
      <span>${caption}<br>Longer second line</span></label>`;
    expect((await measure(choice(0))).status).toBe("pass");
    expect((await measure(choice(8))).status).toBe("fail");
  }
});

test("UI-013 handles root-scoped and multi-fragment labels without treating detail as the first line", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const aligned = `<span id="title">Choose effect</span> <span id="hint">(optional)</span><div id="choice" role="checkbox" aria-labelledby="title hint" style="display:inline-block;vertical-align:middle;width:16px;height:16px;border:1px solid"></div>`;
  expect((await measure(aligned, "#choice")).status).toBe("pass");
  const wrapped = `<span id="title" style="display:inline-block;width:80px">Choose a very long effect name</span> <span id="hint">(optional detail)</span><div id="choice" role="checkbox" aria-labelledby="title hint" style="width:16px;height:16px;border:1px solid;margin-top:12px"></div>`;
  expect((await measure(wrapped, "#choice")).status).toBe("fail");
  const separateDetail = `<div style="display:flex;align-items:flex-start;gap:8px"><div id="choice" role="checkbox" aria-labelledby="title hint" style="width:16px;height:16px;border:1px solid"></div><div><span id="title">Choose effect</span><br><span id="hint">Detailed explanation</span></div></div>`;
  expect((await measure(separateDetail, "#choice")).status).toBe("pass");
});

test("UI-013 checks enabled controls in busy content but ignores inert content", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-013");
  const misaligned = `<label style="display:flex;align-items:center;gap:8px;width:180px"><input type="checkbox" style="width:16px;height:16px;flex:none"><span>Loading choice<br>with more detail</span></label>`;
  expect((await measure(`<section aria-busy="true">${misaligned}</section>`)).status).toBe("fail");
  expect((await measure(`<section inert>${misaligned}</section>`)).status).toBe("not-applicable");
  expect((await measure(`<section hidden>${misaligned}</section>`)).status).toBe("not-applicable");
});

test("UI-002 uses the painted label, not harmless internal scroll metrics", async () => {
  const compact = `<button class="depth" style="width:400px;padding:0 4px;overflow:hidden;white-space:nowrap">Depth</button><style>.depth::after{content:"";display:inline-block;width:401px}</style>`;
  expect((await runProbe(compact, false, "UI-002")).status).toBe("pass");
  const clipped = `<button style="width:36px;padding:0 4px;overflow:hidden;white-space:nowrap">Depth exceeds the box</button>`;
  expect((await runProbe(clipped, false, "UI-002")).status).toBe("fail");
});

test("UI-041 and UI-112 still inspect painted controls in inert regions", async () => {
  const inert = `<section inert><label for="name">Name</label><input id="name"><div style="cursor:pointer">Presentation</div></section>`;
  expect((await runProbe(inert, false, "UI-041")).status).toBe("pass");
  expect((await runProbe(inert, false, "UI-112")).status).toBe("fail");
});

test("UI-223 retains native control coverage while catching text-row clipping", async () => {
  const controls = `<select style="height:24px;overflow:hidden"><option>A long native option</option></select><p style="height:16px;overflow:hidden;white-space:nowrap">A long text row that must remain visible</p>`;
  expect((await runProbe(controls, false, "UI-223")).status).toBe("fail");
  const selectOnly = `<select style="height:24px;overflow:hidden"><option>A long native option</option></select>`;
  expect((await runProbe(selectOnly, false, "UI-223")).status).toBe("fail");
});

test("UI-300 reads modern colors and accepts a clear fill or border", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-300");
  const panel = (fill: string, border: string) => `<section style="background:oklch(18% .02 250);padding:10px"><pre style="width:80%;background:${fill};border:1px solid ${border}">output</pre></section>`;
  expect((await measure(panel("oklch(18.1% .02 250)", "oklch(18.2% .02 250)"))).status).toBe("fail");
  expect((await measure(panel("white", "white"))).status).toBe("pass");
  for (const target of ["pre", "section"]) {
    const hidden = panel("white", "white") + `<style>${target}{opacity:0}</style>`;
    expect((await measure(hidden)).status).toBe("not-applicable");
  }
  for (const target of ["pre", "section"]) {
    const image = panel("black", "transparent") + `<style>${target}{background-image:linear-gradient(white,white)!important}</style>`;
    expect((await measure(image)).status).toBe("not-verified");
  }
  const covered = panel("white", "white") + "<style>body{background-image:linear-gradient(white,white)}</style>";
  expect((await measure(covered)).status).toBe("pass");
  expect((await measure(panel("oklch(18.1% .02 250)", "transparent"), "pre")).status).toBe("fail");
  expect((await measure(panel("oklch(18.1% .02 250)", "white"))).status).toBe("pass");
  const wrapped = (edge: string) => `<section style="background:#0d131d"><div style="padding:10px"><div class="panel" style="position:relative;background:#0f1521"><div style="background:#0f1521"><pre style="margin:0;background:#0f1521">output</pre></div></div></div></section><style>.panel:after{content:'';position:absolute;inset:0;box-shadow:inset 0 0 0 1px ${edge}}</style>`;
  expect((await measure(wrapped("#111823"))).status).toBe("fail");
  expect((await measure(wrapped("white"))).status).toBe("pass");
  const titled = (edge: string, header = '<span>SQL</span><button aria-label="Copy SQL code"></button>') =>
    wrapped(edge).replace('<div style="background:#0f1521"><pre', `<div>${header}</div><div style="background:#0f1521"><pre`);
  expect((await measure(titled("white"), "pre")).status).toBe("pass");
  expect((await measure(titled("white").replaceAll("#0f1521", "#fff").replace("inset 0 0 0 1px white", "none"))).status).toBe("pass");
  expect((await measure(titled("#111823"))).status).toBe("fail");
  expect((await measure(titled("white", "<button>Copy</button>").replace("<div><button>", '<div role="toolbar"><button>'))).status).toBe("pass");
  for (const prose of ["Earlier message", "<span>Earlier message</span>", "<p>Earlier message</p>", "<span>Hello</span>"]) {
    expect((await measure(titled("white", prose + "<button>Reply</button>"))).status).toBe("fail");
  }
  const painted = (shadow: string) => panel("oklch(18% .02 250)", "transparent") + `<style>pre{box-shadow:${shadow}}</style>`;
  expect((await measure(painted("inset 0 0 0 1px white"))).status).toBe("pass");
  expect((await measure(painted("0 3px 4px black, inset 0 0 0 1px white"))).status).toBe("pass");
  expect((await measure(painted("inset 0 0 0 1px rgba(255,255,255,.01), inset 0 0 0 1px white"))).status).toBe("pass");
  expect((await measure(painted("inset 0 0 0 1px black, inset 0 0 0 1px white"))).status).toBe("fail");
  expect((await measure(painted("inset 0 0 0 1px black, inset 0 0 0 2px white"))).status).toBe("pass");
  expect((await measure(painted("inset 0 0 0 2px black, inset 0 0 0 1px white"))).status).toBe("fail");
  const sample = (display: string, fill: string) => `<section style="background:#0d131d"><p>Earlier</p><pre><code style="display:${display};background:${fill}">output</code></pre></section>`;
  expect((await measure(sample("block", "#0f1521"))).status).toBe("fail");
  expect((await measure(sample("block", "white"))).status).toBe("pass");
  expect((await measure(sample("inline", "#0f1521"))).status).toBe("not-applicable");
  expect((await measure(painted("inset 0 1px 0 white"))).status).toBe("fail");
  expect((await measure(wrapped("white").replace(":after", ":before"))).status).toBe("pass");
  for (const scope of ["pre", ".panel"]) {
    expect((await measure(wrapped("#111823"), scope)).status).toBe("fail");
    expect((await measure(wrapped("white"), scope)).status).toBe("pass");
  }
  for (const hidden of ["display:none", "visibility:hidden", "opacity:0", "opacity:.01"]) {
    const invisible = wrapped("white") + "<style>.panel:after{" + hidden + "}</style>";
    expect((await measure(invisible)).status).toBe("fail");
  }
  for (const faded of ["<pre style='background:white;opacity:.01'>output</pre>", "<div style='opacity:.01'><pre style='background:white'>output</pre></div>", "<pre style='background:black;border:1px solid white;opacity:.01'>output</pre>"]) {
    const markup = '<section style="background:black"><p>Conversation</p>' + faded + "</section>";
    expect((await measure(markup)).status).toBe("fail");
  }
  const equal = (edge: string) => `<section style="background:#222;padding:10px"><div><pre style="background:#222;border:1px solid ${edge}">output</pre></div></section>`;
  expect((await measure(equal("#242424"))).status).toBe("fail");
  expect((await measure(equal("white"))).status).toBe("pass");
  expect((await measure("<pre>plain output</pre>")).status).toBe("not-applicable");
  const transparentFrame = (edge: string, extra = "") => `<section style="background:#0d131d;padding:10px"><div style="border:1px solid ${edge};${extra}"><pre style="margin:0;background:#0f1521">output</pre></div></section>`;
  expect((await measure(transparentFrame("white"))).status).toBe("pass");
  expect((await measure(transparentFrame("#111823"))).status).toBe("fail");
  expect((await measure(transparentFrame("white", "height:300px"))).status).toBe("fail");
  const sharedSurface = `<section style="background:white;padding:10px"><article style="background:#0f1521;padding:10px"><p>Earlier message</p><pre style="margin:0;background:#0f1521">output</pre><p>Later message</p></article></section>`;
  expect((await measure(sharedSurface)).status).toBe("fail");
});

test("UI-301 measures a disclosure's own masked output viewport", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-301");
  const output = (padding: number) => `<button aria-expanded="true" aria-controls="code">Output</button><pre id="code" style="box-sizing:border-box;height:60px;padding-top:${padding}px;overflow:auto;mask-image:linear-gradient(black calc(100% - 24px),transparent)">output</pre>`;
  expect((await measure(output(45))).status).toBe("fail");
  expect((await measure(output(0))).status).toBe("pass");
  const nested = `<button aria-expanded="true" aria-controls="outer">Output</button><div id="outer" style="height:60px;overflow:auto;mask-image:linear-gradient(black calc(100% - 24px),transparent)"><div style="height:45px"></div><pre style="margin:0;height:30px;overflow:auto;mask-image:linear-gradient(black calc(100% - 4px),transparent)">output</pre></div>`;
  expect((await measure(nested)).status).toBe("fail");
  const gradient = (mask: string) => `<button aria-expanded="true" aria-controls="frame">Output</button><div id="frame" style="height:60px;overflow:hidden;mask-image:${mask}"><div style="height:40px"></div><pre style="margin:0">output</pre></div>`;
  for (const mask of ["linear-gradient(to right, black calc(100% - 24px), transparent)", "linear-gradient(45deg, black calc(100% - 24px), transparent)", "linear-gradient(to top, black calc(100% - 24px), transparent)", "radial-gradient(black calc(100% - 24px), transparent)"])
    expect((await measure(gradient(mask))).status).toBe("pass");
  expect((await measure(gradient("linear-gradient(to bottom, black 0px, transparent 0px, black 16px, black calc(100% - 24px), transparent)"))).status).toBe("fail");
  expect((await measure(gradient("linear-gradient(180deg, black calc(100% - 24px), transparent 100%)"))).status).toBe("fail");
  expect((await measure(gradient("linear-gradient(black calc(100% - 24px), transparent 65%, black 66%)"))).status).toBe("pass");
  expect((await measure(gradient("linear-gradient(black calc(100% - 24px), transparent 90%, black 100%)"))).status).toBe("fail");
  for (const start of ["60%", "36px", "calc(60% - 2px)"]) {
    expect((await measure(gradient(`linear-gradient(black ${start}, transparent)`))).status).toBe("fail");
  }
  expect((await measure(gradient("linear-gradient(black 96%, transparent)"))).status).toBe("pass");
  for (const geometry of ["mask-size:100% 200%;mask-repeat:no-repeat", "mask-position:0 8px", "mask-origin:content-box", "mask-mode:luminance"]) {
    const custom = gradient("linear-gradient(black 60%, transparent)").replace("overflow:hidden", "overflow:hidden;" + geometry);
    expect((await measure(custom)).status).toBe("not-verified");
  }
  for (const direction of ["to top", "0deg", "360deg", "1turn"]) {
    expect((await measure(gradient(`linear-gradient(${direction}, transparent 0px, black 24px)`))).status).toBe("fail");
    expect((await measure(gradient(`linear-gradient(${direction}, transparent 0px, black 2px)`))).status).toBe("pass");
  }
  expect((await measure(gradient("linear-gradient(black 0px, transparent 20px)"))).status).toBe("fail");
  expect((await measure(gradient("linear-gradient(transparent 58px, black 60px)"))).status).toBe("fail");
  expect((await measure(gradient("linear-gradient(black, black, transparent)"))).status).toBe("not-verified");
  const scoped = '<details open><summary>Details</summary><div style="height:10px;overflow:hidden"><pre style="margin:0;line-height:18px">output</pre></div></details>';
  expect((await measure(scoped, "details")).status).toBe("fail");
  expect((await measure(scoped, "pre")).status).toBe("fail");
  const scaled = (height: number, scale: number) => scoped.replace("height:10px", `height:${height}px;transform:scale(${scale});transform-origin:top left`).replace("line-height:18px", "line-height:28px");
  expect((await measure(scaled(40, 2))).status).toBe("pass");
  expect((await measure(scaled(10, 0.5))).status).toBe("fail");
  expect((await measure(scaled(40, 2).replace("overflow:hidden", "overflow:hidden;mask-image:linear-gradient(black calc(100% - 8px),transparent)"))).status).toBe("pass");
  expect((await measure(output(45), "#code")).status).toBe("fail");
  const clippedTop = `<button aria-expanded="true" aria-controls="frame">Output</button><div id="frame" style="height:60px;overflow:hidden"><pre style="margin:-6px 0 0">output</pre></div>`;
  expect((await measure(clippedTop)).status).toBe("fail");
  const below = gradient("none").replace("height:40px", "height:65px");
  expect((await measure(below)).status).toBe("fail");
  expect((await measure(below.replace("overflow:hidden", "overflow:clip"))).status).toBe("fail");
  expect((await measure(below.replace("overflow:hidden", "overflow:auto"))).status).toBe("not-applicable");
});

test("UI-301 finds a first line under a mask without moving the scroll position", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<button aria-expanded="true" aria-controls="output">Output</button><div id="scroll" style="height:60px;overflow:auto;mask-image:linear-gradient(black calc(100% - 24px),transparent)"><div style="height:45px"></div><div id="output" style="overflow:auto"><pre style="margin:0">output</pre></div><div style="height:80px"></div></div>`);
    const probe = allProbes.find((candidate) => candidate.id === "UI-301")!;
    const run = () => probe.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect((await run()).status).toBe("fail");
    expect(await page.locator("#scroll").evaluate((node) => node.scrollTop)).toBe(0);
    await page.locator("#scroll").evaluate((node) => { node.scrollTop = 30; });
    expect((await run()).status).toBe("pass");
    expect(await page.locator("#scroll").evaluate((node) => node.scrollTop)).toBe(30);
    // An internal scroll is different from exposing a new disclosure at the end of the conversation.
    await page.locator("#output").evaluate((node) => {
      node.style.height = "50px";
      node.style.maskImage = "linear-gradient(black calc(100% - 8px),transparent)";
      node.querySelector("pre")!.style.height = "100px";
      node.scrollTop = 5;
    });
    expect((await run()).status).toBe("not-applicable");
    expect(await page.locator("#output").evaluate((node) => node.scrollTop)).toBe(5);
  } finally { await page.close(); }
});

test("UI-004 distinguishes overhanging scroll padding from a clipped line", async () => {
  const frame = (offset: number, sibling = "") =>
    `<div style="height:60px;overflow:clip">
      <div style="height:40px;overflow:auto">First<br>Second<br>Third</div>
      <nav style="display:flex;flex-direction:column"><div style="height:20px;overflow-x:auto;padding-block:5px;margin-block:-5px">
        <div style="font:16px/20px sans-serif;transform:translateY(${offset}px)">Home</div>
      </div></nav>${sibling}
    </div>`;
  expect((await runProbe(frame(0), false, "UI-004")).status).toBe("pass");
  expect((await runProbe(frame(4), false, "UI-004")).status).toBe("fail");
  expect((await runProbe(frame(0, '<span style="position:relative;top:-8px">Cut</span>'), false, "UI-004")).status).toBe("fail");
});

test("UI-012 compares the insets of navigation groups separately from their links", async () => {
  const group = (top: number, side = 0) => `<li style="padding:${top}px ${side}px 0"><ul aria-label="Section"><li>Open</li></ul></li>`;
  const list = (last: string) => `<nav><ul><li>Home</li>${group(12)}${last}</ul></nav>`;
  expect((await runProbe(list(group(12)), false, "UI-012")).status).toBe("pass");
  expect((await runProbe(list(group(16)), false, "UI-012")).status).toBe("fail");
  expect((await runProbe(list(group(12, 8)), false, "UI-012")).status).toBe("fail");
  expect((await runProbe(list('<li style="padding-top:12px">Shifted</li>'), false, "UI-012")).status).toBe("fail");
});

test("UI-012 allows balanced outer caps but catches an interior inset mismatch", async () => {
  const balanced = insetList(
    `<li style="padding:8px 8px 2px">One</li><li style="padding:2px 8px 8px">Two</li>`,
  );
  expect(await runProbe(balanced, false, "UI-012")).toEqual({ status: "pass" });
  const mismatched = insetList(
    `<li style="padding:8px 8px 2px">One</li><li style="padding:2px 12px 8px">Two</li>`,
  );
  expect((await runProbe(mismatched, false, "UI-012")).status).toBe("fail");
  const interior = insetList(
    `<li style="padding:8px 8px 2px">One</li><li style="padding:2px 8px">Two</li><li style="padding:2px 8px 8px">Three</li>`,
  );
  expect(await runProbe(interior, false, "UI-012")).toEqual({ status: "pass" });
  const interiorMismatch = insetList(
    `<li style="padding:8px 8px 2px">One</li><li style="padding:2px 8px 4px">Two</li><li style="padding:2px 8px 8px">Three</li>`,
  );
  expect((await runProbe(interiorMismatch, false, "UI-012")).status).toBe("fail");
});

test("UI-024 budgets shell and content regions independently without splitting nested navigation", async () => {
  const repeated = Array.from({ length: 7 }, (_, index) => `<span style="font-size:${10 + index}px;font-weight:${400 + index}">Item</span>`).join("");
  expect((await runProbe(`<header>${repeated}</header><main><nav>${repeated}</nav></main>`, false, "UI-024")).status).toBe("fail");
  const six = Array.from({ length: 6 }, (_, index) => `<span style="font-size:${10 + index}px;font-weight:${400 + index}">Item</span>`).join("");
  expect(await runProbe(`<header><span style="font-size:12px">Shell</span></header><main><nav>${six}</nav></main>`, false, "UI-024")).toEqual({ status: "pass" });
});

test("UI-050 passes a form whose error was already showing from a submit", async () => {
  expect(await runProbe(form("touched"), true)).toEqual({ status: "pass" });
});

test("UI-050 fails the same submitted form when no step put it in that state", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-050");
  const page = await browser.newPage();
  try {
    await page.setContent(form("touched"));
    await page.click("button");
    const result = await probe?.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
    });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-050 still fails a field that shows an error on the first keystroke", async () => {
  const result = await runProbe(form("true"), false);
  expect(result.status).toBe("fail");
});

// Regression: UI-061 judged a table that the page had hidden in favour of a separate empty-state block, and failed
// the page for the hidden table's lack of words and actions.
const emptyTable = (
  tableHidden: boolean,
  block: string,
) => `<!doctype html><title>Team</title><main>
<table ${tableHidden ? "hidden" : ""}><thead><tr><th>Name</th><th>Role</th></tr></thead><tbody></tbody></table>
${block}</main>`;

test("UI-061 judges the visible empty-state block, not the hidden table it replaces", async () => {
  const block = `<div><p>No one is on the team yet. People you invite appear here with their role.</p><a href="#invite">Invite your first teammate</a></div>`;
  expect(await runProbe(emptyTable(true, block), false, "UI-061")).toEqual({
    status: "pass",
  });
});

test("UI-061 still fails a visible table with headers and no rows", async () => {
  const result = await runProbe(emptyTable(false, ""), false, "UI-061");
  expect(result.status).toBe("fail");
});

test("UI-061 does not mistake a static singular list item for an empty state", async () => {
  expect(
    await runProbe("<ul><li>No router.</li><li>Settings</li></ul>", false, "UI-061"),
  ).toEqual({ status: "not-applicable", reason: "No empty list or collection in scope." });
});

test("UI-220 recognizes additive reflow without hiding a missing portrait instruction", async () => {
  const view = (preserve: boolean) => `<style>@media (max-width:500px){nav{display:none}} @media (min-width:501px){.keep{display:${preserve ? "block" : "none"}}}</style>
    <nav>Overview Projects Support Organization Billing</nav><main><p>Project</p><p class="keep">Approve the estimate</p></main>`;
  expect((await runProbe(view(true), false, "UI-220")).status).toBe("pass");
  expect((await runProbe(view(false), false, "UI-220")).status).toBe("fail");
});

test("UI-220 allows reachable content inside a full-window fixed stage", async () => {
  const fixed = `<main style="width:0;height:0"><div style="position:fixed;inset:0"><button style="position:absolute;left:8px;top:8px">Continue</button></div></main>`;
  expect(await runProbe(fixed, false, "UI-220")).toEqual({ status: "pass" });
});

test("UI-220 still fails a zero-sized main whose fixed descendant is not reachable", async () => {
  const broken = `<main style="width:0;height:0"><div style="position:fixed;inset:0" inert><button>Continue</button></div></main>`;
  expect((await runProbe(broken, false, "UI-220")).status).toBe("fail");
});

test("UI-169 ignores transparent outlines but catches visible rings clipped by a wrapper", async () => {
  const transparent = `<div style="width:100px;height:40px;overflow:hidden"><button style="width:100px;height:40px;outline:3px solid transparent">Continue</button></div>`;
  expect((await runProbe(transparent, false, "UI-169")).status).toBe("not-applicable");
  const visible = transparent.replace("transparent", "#175cd3");
  expect((await runProbe(visible, false, "UI-169")).status).toBe("fail");
  const shadow = `<style>button:focus { box-shadow: 0 0 0 3px #175cd3; }</style><div style="width:100px;height:40px;overflow:hidden"><button style="width:100px;height:40px;outline:3px solid transparent">Continue</button></div>`;
  expect((await runProbe(shadow, false, "UI-169")).status).toBe("fail");
});

// UI-264 reads a field's own border and fill. A borderless input inside a wrapper that draws the box (a search field
// beside its icon) has a clear edge, and must not fail for the input's own invisible one.
const wrappedField = (wrapperBorder: string) => `<!doctype html><title>Search</title>
<body style="background:#fff">
<div style="display:flex;border:1px solid ${wrapperBorder};border-radius:6px;padding:4px;width:240px">
  <input aria-label="Search" style="border:0;outline:0;background:#fff;flex:1">
</div></body>`;

test("UI-264 passes a borderless field whose wrapper draws a strong edge", async () => {
  expect(await runProbe(wrappedField("#555"), false, "UI-264")).toEqual({
    status: "pass",
  });
});

test("UI-264 still fails when the wrapper's edge is faint too", async () => {
  const result = await runProbe(wrappedField("#e5e5e5"), false, "UI-264");
  expect(result.status).toBe("fail");
});

// UI-272 is about a fresh load. After --step actions an empty field may be marked invalid because the steps submitted
// the form, so that is not a finding; a stepped page with nothing marked, or with no fields, is still judged.
const markedField = (invalid: boolean) => `<!doctype html><title>Sign in</title>
<form novalidate><label for="email">Email</label>
<input id="email" type="email" required aria-invalid="${invalid}"><button type="submit">Sign in</button></form>
<script>document.querySelector("form").addEventListener("submit", (event) => event.preventDefault());</script>`;

test("UI-272 does not fail a marked empty field on a page that steps already submitted", async () => {
  const result = await runProbe(markedField(true), true, "UI-272");
  expect(result.status).toBe("not-verified");
});

test("UI-272 still passes a stepped page whose empty field is not marked", async () => {
  expect(await runProbe(markedField(false), true, "UI-272")).toEqual({
    status: "pass",
  });
});

test("UI-272 fails a marked empty field on a fresh load", async () => {
  const result = await runProbe(markedField(true), false, "UI-272");
  expect(result.status).toBe("fail");
});

// UI-273 judges where focus is after the page rejects a submit. A novalidate form that hands the value to the server
// rejected nothing on this page, so focus staying on the button is not a finding.
const signup = (script: string) => `<!doctype html><title>Sign up</title>
<form novalidate action="/signup" method="post"><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>${script}</script>`;

test("UI-273 does not judge a form that sends the invalid value to the server", async () => {
  const result = await runProbe(signup(""), false, "UI-273");
  expect(result.status).toBe("not-applicable");
});

test("UI-273 still fails a form that rejects the submit and leaves focus on the button", async () => {
  const result = await runProbe(
    signup(
      `document.querySelector("form").addEventListener("submit", (event) => {
        event.preventDefault();
        document.getElementById("email").setAttribute("aria-invalid", "true");
      });`,
    ),
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

// UI-274 and UI-275 count ordinary words only. A word hyphenated on purpose, an identifier that wraps, and lines set
// by <br> are not the squeezed-column defect and must not be reported as one.
const labelRow = (labelStyle: string, label: string) => `<!doctype html><title>Details</title>
<dl style="display:grid;grid-template-columns:60px 1fr;font:14px sans-serif">
<dt lang="en" style="${labelStyle}">${label}</dt><dd>Northwind</dd></dl>`;

test("UI-274 passes a label word the page hyphenates on purpose", async () => {
  const result = await runProbe(
    labelRow("hyphens:auto", "Organization"),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 passes an identifier that wraps inside a label", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", "organizationId <code>organization</code>"),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 still fails an ordinary label word split across lines", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", "Organization"),
    false,
    "UI-274",
  );
  expect(result.status).toBe("fail");
});

test("UI-275 passes an address whose one-word lines are set by line breaks", async () => {
  const result = await runProbe(
    `<!doctype html><title>Address</title><p>Northwind<br>Hauptstrasse<br>Frankfurt<br>Germany<br>Europe</p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-275 still fails a sentence squeezed to one word a line", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif">Your trial ends Friday unless you add a card</p>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

test("UI-274 passes a label in a script that wraps between any two characters", async () => {
  const before = await runProbe(labelRow("width:30px", "組織名称"), false, "UI-274");
  expect(before.status).not.toBe("fail");
});

test("UI-275 passes a narrow column of text in a script written without spaces", async () => {
  const result = await runProbe(
    `<!doctype html><title>案内</title><p style="width:30px;font:14px sans-serif">組織 名称 環境 地域 設定 管理</p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});

// Review findings on UI-264: a wrapper stands in for a field's edge only when it hugs the field, and a shadow with no
// size draws nothing.
test("UI-264 does not take a wide toolbar's fill as a small field's edge", async () => {
  const result = await runProbe(
    `<!doctype html><title>Toolbar</title><body style="background:#222">
<div style="background:#fff;width:1000px;padding:4px"><input aria-label="Search" style="border:0;outline:0;background:#fff;width:150px"></div></body>`,
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

test("UI-264 does not count a shadow with no offset, blur or spread", async () => {
  const result = await runProbe(
    `<!doctype html><title>Search</title><body style="background:#fff">
<input aria-label="Search" style="border:0;outline:0;background:#fff;box-shadow:0 0 0 0 #000"></body>`,
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-272: the rule is about fields with an empty value, so an unchecked box marked invalid on load
// (a required consent box, say) is outside it.
test("UI-272 leaves an unchecked checkbox marked invalid alone", async () => {
  const result = await runProbe(
    `<!doctype html><title>Terms</title><label><input type="checkbox" required aria-invalid="true"> I agree</label>`,
    false,
    "UI-272",
  );
  expect(result.status).not.toBe("fail");
});

// Review findings on UI-273: validation may live on the button's click handler, and may finish after a delay.
const lateSignup = (script: string) => `<!doctype html><title>Sign up</title>
<form novalidate><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>${script}</script>`;

test("UI-273 waits for validation that moves focus after a delay", async () => {
  const result = await runProbe(
    lateSignup(`document.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      setTimeout(() => {
        const email = document.getElementById("email");
        email.setAttribute("aria-invalid", "true");
        email.focus();
      }, 500);
    });`),
    false,
    "UI-273",
  );
  expect(result).toEqual({ status: "pass" });
});

test("UI-273 fails validation on the button's click handler that leaves focus there", async () => {
  const result = await runProbe(
    `<!doctype html><title>Sign up</title>
<form><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>document.querySelector("button").addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("email").setAttribute("aria-invalid", "true");
});</script>`,
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-275: a paragraph whose text is all inside one span is still a paragraph.
test("UI-275 measures a squeezed paragraph whose text sits in a span", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif"><span>Billing renews Monday unless payment details change</span></p>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

test("UI-275 does not measure text hidden with visibility: hidden", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif">Note <span style="visibility:hidden">Billing renews Monday unless payment details change</span></p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 does not report a split word in hidden label text", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", 'Name <span style="visibility:hidden">Organization</span>'),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

// Review finding on UI-272: on the page the measurement probes share, UI-169 tabs through the form first, so a form
// that validates on blur reached UI-272 already marked invalid. The runner gives UI-272 a page of its own instead.
test("UI-272 reads a fresh page when an earlier probe has tabbed through a form that validates on blur", async () => {
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(form("touched"))}`;
  const rows = await runProbes(browser, url, selectProbes("UI-169,UI-272"), {
    scope: "body",
    width: 1280,
    height: 800,
  });
  expect(rows.map((row) => row.id)).toEqual(["UI-169", "UI-272"]);
  expect(rows[1]?.status).toBe("pass");
});

// Review finding on UI-273: any focused element that was not a native control counted as an error summary, so a form
// that moved focus to its Cancel link passed.
const rejecting = (focus: string, extra = "") => signup(
  `document.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    document.getElementById("email").setAttribute("aria-invalid", "true");
    ${focus}
  });`,
).replace("<button", `${extra}<button`);

test("UI-273 fails a rejected submit that moves focus to an unrelated link", async () => {
  const result = await runProbe(
    rejecting('document.getElementById("cancel").focus();', '<a id="cancel" href="/home">Cancel</a>'),
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

test("UI-273 passes focus on a summary box or on a link to the invalid field", async () => {
  expect(
    await runProbe(
      rejecting('document.getElementById("summary").focus();', '<div id="summary" tabindex="-1">There is a problem</div>'),
      false,
      "UI-273",
    ),
  ).toEqual({ status: "pass" });
  expect(
    await runProbe(
      rejecting('document.getElementById("fix").focus();', '<a id="fix" href="#email">Enter an email address</a>'),
      false,
      "UI-273",
    ),
  ).toEqual({ status: "pass" });
});

// Review finding on UI-264: a field faded with opacity had its border read at full strength.
const fadedField = (fieldStyle: string, wrapperStyle = "") => `<!doctype html><title>Search</title>
<body style="background:#fff"><div style="${wrapperStyle}"><label for="q">Search</label>
<input id="q" style="border:1px solid #000;background:#fff;${fieldStyle}"></div></body>`;

test("UI-264 fails a field whose opacity, or a wrapper's, fades its border", async () => {
  expect((await runProbe(fadedField("opacity:0.1"), false, "UI-264")).status).toBe("fail");
  expect((await runProbe(fadedField("", "opacity:0.1"), false, "UI-264")).status).toBe("fail");
});

test("UI-264 passes a field at full or near-full opacity", async () => {
  expect(await runProbe(fadedField(""), false, "UI-264")).toEqual({ status: "pass" });
  expect(await runProbe(fadedField("opacity:0.9"), false, "UI-264")).toEqual({ status: "pass" });
});

// Review finding on UI-264: a see-through border is painted over the field's own fill, not over the page, so a
// 30% black border on a mid-gray field reads far darker than the same border on white.
const tintedField = (style: string) => `<!doctype html><title>Search</title>
<body style="background:#fff"><label for="q">Search</label><input id="q" style="${style}"></body>`;

test("UI-264 reads a see-through border over the field's own fill", async () => {
  expect(await runProbe(tintedField("background:#aaa;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).toEqual({
    status: "pass",
  });
  expect(
    (await runProbe(tintedField("background:#aaa;background-clip:padding-box;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).status,
  ).toBe("fail");
  expect((await runProbe(tintedField("background:#fff;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).status).toBe("fail");
});

// Review finding on UI-274 and UI-275: inline markup inside a word made two words of it, so a label could split
// between the halves and pass, and a squeezed paragraph counted two words on a line that holds one.
test("UI-274 fails a label word that splits where inline markup cuts it", async () => {
  const result = await runProbe(
    labelRow("width:5ch;overflow-wrap:anywhere", "Organi<span>zation</span>"),
    false,
    "UI-274",
  );
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings[0]?.message).toContain('"Organization"');
});

test("UI-274 passes a marked-up label word that stays on one line", async () => {
  expect(await runProbe(labelRow("", "Organi<b>zation</b>"), false, "UI-274")).toEqual({ status: "pass" });
});

test("UI-275 counts a word with inline markup inside it as one word", async () => {
  const result = await runProbe(
    `<!doctype html><title>Plan</title><body><div style="display:flex"><p style="margin:0;width:min-content">
Bill<b>ing</b> renews Mon<i>day</i> unless pay<b>ment</b> details change</p></div></body>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

// Review findings on the joined text: a line break between two words is the author's, not a split word; and a
// hidden child does not stop a paragraph from being running text.
test("UI-274 passes two label words the author put on two lines", async () => {
  expect(await runProbe(labelRow("", "first<br>name"), false, "UI-274")).toEqual({ status: "pass" });
});

test("UI-275 measures a squeezed paragraph that also holds a hidden child", async () => {
  const result = await runProbe(
    `<!doctype html><title>Plan</title><body><p style="width:40px;font:14px sans-serif">Billing renews Monday unless payment details change<span hidden>Extra detail</span></p></body>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-265: content kept at visibility: hidden was never shown, so it can't go missing when reduced
// motion drops its opacity.
test("UI-265 does not report content that was never visible", async () => {
  const result = await runProbe(
    `<!doctype html><title>Order</title><style>
.tip { visibility: hidden }
@media (prefers-reduced-motion: reduce) { .tip { opacity: 0 } }</style>
<body><p>Order placed</p><p class="tip">Shown on hover</p></body>`,
    false,
    "UI-265",
  );
  expect(result).toEqual({ status: "pass" });
});

// UI-277: the Cinder component pages showed each example in a bordered card whose "Show code" accordion drew its own
// border, radius and shadow just inside the card. These are page-sized versions of that card and of the frames the
// probe must leave alone.
const exampleCard = (inner: string, extraStyle = "") => `<!doctype html><title>Button</title><style>
body { font: 14px sans-serif; padding: 32px; }
.example { width: 640px; border: 1px solid #d4d9e1; border-radius: 12px; padding: 16px; display: grid; gap: 12px; }
.preview { background: #f3f4f6; border-radius: 8px; padding: 32px; display: grid; place-items: center; }
${extraStyle}</style>
<body><section class="example"><h2 style="margin:0;font-size:12px;letter-spacing:.06em">LIVE PREVIEW</h2>
<div class="preview"><span>Save changes</span></div>${inner}</section></body>`;
const accordion = (style: string) =>
  `<details style="${style}"><summary style="padding:10px 12px">Show code</summary><pre>&lt;Button&gt;Save&lt;/Button&gt;</pre></details>`;

test("UI-277 fails an accordion that draws a second card inside the example card", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)")),
    false,
    "UI-277",
  );
  expect(result.status).toBe("fail");
});

test("UI-277 fails an inner panel that has only a shadow, or only a border", async () => {
  for (const style of ["box-shadow:0 2px 8px rgba(0,0,0,.15);border-radius:8px", "border:1px solid #d4d9e1"]) {
    expect((await runProbe(exampleCard(accordion(style)), false, "UI-277")).status).toBe("fail");
  }
});

test("UI-277 fails a ring used as a border on an inner panel that does not have focus", async () => {
  const result = await runProbe(exampleCard(accordion("box-shadow:0 0 0 1px rgba(0,0,0,.1);border-radius:8px")), false, "UI-277");
  expect(result.status).toBe("fail");
});

test("UI-277 passes the accordion as part of the card, behind a divider", async () => {
  const result = await runProbe(exampleCard(accordion("border-top:1px solid #d4d9e1;padding-top:4px")), false, "UI-277");
  expect(result).toEqual({ status: "pass" });
});

test("UI-277 passes an inner frame pulled out to the card's own edge", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:0 0 12px 12px;margin:0 -17px -17px")),
    false,
    "UI-277",
  );
  expect(result).toEqual({ status: "pass" });
});

test("UI-277 leaves fields, buttons, a field's wrapper and table cells alone", async () => {
  const inner = `<input aria-label="Name" style="display:block;width:100%;box-sizing:border-box;border:1px solid #7f8795;border-radius:6px;padding:8px">
<div style="border:1px solid #7f8795;border-radius:6px;display:flex"><span style="padding:8px">https://</span><input aria-label="Site" style="border:0;flex:1"></div>
<button type="button" style="width:100%;border:1px solid #d4d9e1;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.1);padding:8px">Save changes</button>
<table style="width:100%;border-collapse:collapse"><tr><td style="border:1px solid #d4d9e1;padding:8px">Plan</td><td style="border:1px solid #d4d9e1;padding:8px">Pro</td></tr></table>`;
  expect(await runProbe(exampleCard(inner), false, "UI-277")).toEqual({ status: "pass" });
});

test("UI-277 leaves a small bordered chip inside a card alone", async () => {
  const inner = `<p style="margin:0">Status <span style="border:1px solid #1f8a52;border-radius:999px;padding:2px 8px">Active</span></p>`;
  expect(await runProbe(exampleCard(inner), false, "UI-277")).toEqual({ status: "pass" });
});

test("UI-277 leaves a focus ring alone", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(
        `<div id="code" tabindex="0" style="padding:10px;border-radius:8px">Show code</div>`,
        "#code:focus { outline: none; box-shadow: 0 0 0 3px #2f5bd3; }",
      ),
    );
    await page.focus("#code");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result).toEqual({ status: "pass" });
  } finally {
    await page.close();
  }
});

test("UI-277 still fails a card inside a card when both sit in a dialog, and passes the card alone in one", async () => {
  const card = (inner: string) =>
    `<section style="width:480px;border:1px solid #d4d9e1;border-radius:12px;padding:16px">${inner}</section>`;
  const dialog = (body: string) =>
    `<!doctype html><title>Settings</title><body><dialog open style="border:1px solid #d4d9e1;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.2);padding:16px">${body}</dialog></body>`;
  const nested = await runProbe(
    dialog(card(accordion("border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)"))),
    false,
    "UI-277",
  );
  expect(nested.status).toBe("fail");
  expect(await runProbe(dialog(card("<p style='margin:0'>Notifications</p>")), false, "UI-277")).toEqual({
    status: "pass",
  });
});

// Cinder writes its colors in oklch, so the frame test must read an alpha after a slash as well as in rgba().
test("UI-277 reads borders and shadows written in oklch", async () => {
  const framed = accordion(
    "border:1px solid oklch(0.2 0.02 255 / 0.16);border-radius:8px;box-shadow:0 1px 2px 0 oklch(0 0 0 / 0.1)",
  );
  expect((await runProbe(exampleCard(framed), false, "UI-277")).status).toBe("fail");
  const clear = accordion("border:1px solid oklch(0.2 0.02 255 / 0);box-shadow:0 1px 2px 0 oklch(0 0 0 / 0)");
  expect(await runProbe(exampleCard(clear), false, "UI-277")).toEqual({ status: "pass" });
});

// Review finding: a panel faded out with opacity keeps its box and its visible style, but draws no frame.
test("UI-277 leaves a panel at opacity 0, or inside a faded wrapper, alone", async () => {
  const frame = "border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)";
  expect(await runProbe(exampleCard(accordion(`${frame};opacity:0`)), false, "UI-277")).toEqual({ status: "pass" });
  expect(
    await runProbe(exampleCard(`<div style="opacity:0">${accordion(frame)}</div>`), false, "UI-277"),
  ).toEqual({ status: "pass" });
});

// Review findings: focus adds a ring but does not take away a panel's own border, and a hidden card draws no frame
// around a child that turns itself visible again.
test("UI-277 still fails a bordered inner panel while it has focus", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(`<div id="code" tabindex="0" style="border:1px solid #d4d9e1;border-radius:8px;padding:10px">Show code</div>`),
    );
    await page.focus("#code");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-277 does not take a hidden card's border as the frame around a visible child", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:8px;visibility:visible"), ".example { visibility: hidden; }"),
    false,
    "UI-277",
  );
  expect(result).toEqual({ status: "pass" });
});

// Review finding: a field's wrapper is its edge at any height; a framed box with a field and other content is not.
test("UI-277 leaves a tall textarea's wrapper alone, and measures a framed box that holds a label and a field", async () => {
  const wrapper = `<div style="border:1px solid #7f8795;border-radius:6px;padding:4px"><textarea aria-label="Notes" rows="8" style="display:block;width:100%;box-sizing:border-box;border:0"></textarea></div>`;
  expect(await runProbe(exampleCard(wrapper), false, "UI-277")).toEqual({ status: "pass" });
  const panel = `<div style="border:1px solid #d4d9e1;border-radius:8px;padding:12px"><label for="n" style="display:block">Notes</label><textarea id="n" rows="3" style="display:block;width:100%;box-sizing:border-box"></textarea></div>`;
  expect((await runProbe(exampleCard(panel), false, "UI-277")).status).toBe("fail");
});

// Review finding: focus on a control inside a ring-framed panel does not make the panel's permanent ring a focus ring.
test("UI-277 still fails a ring-framed inner panel while a button inside it has focus", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(
        `<div style="box-shadow:0 0 0 1px #c8cdd5;border-radius:8px;padding:10px">Show code <button id="copy" type="button">Copy</button></div>`,
      ),
    );
    await page.focus("#copy");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

// UI-206: a clock time is a number and a unit. "9:00 AM" broke as "9:00" over "AM" in a narrow schedule column.
const narrowTime = (inner: string, width: number) =>
  `<!doctype html><title>Schedule</title><body style="font:16px sans-serif;margin:0"><p style="width:${width}px;margin:0">${inner}</p></body>`;

test("UI-206 fails a clock time whose AM or PM breaks onto the next line", async () => {
  for (const time of ["9:00 AM", "9:00 pm", "9 PM", "9:00 a.m.", "11:30 p.m."]) {
    const result = await runProbe(narrowTime(time, 20), false, "UI-206");
    expect({ time, status: result.status }).toEqual({ time, status: "fail" });
  }
});

test("UI-206 reads short hour and day units without matching prefixes of other words", async () => {
  for (const unit of ["h", "d"]) {
    expect((await runProbe(narrowTime("1204 " + unit, 40), false, "UI-206")).status).toBe("fail");
    expect((await runProbe(narrowTime("1204&nbsp;" + unit, 40), false, "UI-206")).status).toBe("pass");
  }
  expect((await runProbe(narrowTime("12 hosts, 10 disks", 20), false, "UI-206")).status).toBe("not-applicable");
});

test("UI-206 separates clauses and version labels from amounts without losing decimal and grouped numbers", async () => {
  for (const text of ["Failed at step 2, file template.json", "See step 2. File size follows.", "An OpenAPI 3 file", "An XML 1.1 file"]) {
    expect({ text, status: (await runProbe(narrowTime(text, 20), false, "UI-206")).status })
      .toEqual({ text, status: "not-applicable" });
  }
  for (const amount of ["1 file", "3 files", "1.6 GB", "1,6 GB", "1,234.50 kg", "XML 3 files", "MAX 3 file limit", "An OpenAPI 3 file with 45 items"]) {
    expect({ amount, status: (await runProbe(narrowTime(amount, 20), false, "UI-206")).status })
      .toEqual({ amount, status: "fail" });
  }
});

test("UI-206 checks the captured width even when a narrower layout keeps the pair together", async () => {
  await using page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await page.setContent(narrowTime("120 minutes", 40) + "<style>@media(max-width:320px){p{white-space:nowrap}}</style>");
  const result = await selectProbes("UI-206")[0]!.run({ page, scope: page.locator("body"), mode: "page" });
  expect(page.viewportSize()).toEqual({ width: 375, height: 800 });
  expect(result.status).toBe("fail");
});

test("UI-206 passes a clock time kept on one line", async () => {
  const cases: [string, number][] = [
    ["9:00&nbsp;AM", 20],
    ['<span style="white-space:nowrap">9:00 AM</span>', 20],
    ["9:00 AM", 400],
  ];
  for (const [time, width] of cases) {
    const result = await runProbe(narrowTime(time, width), false, "UI-206");
    expect({ time, status: result.status }).toEqual({ time, status: "pass" });
  }
});

// UI-278: on a phone, a grouped data table stacked into cards put each day heading ("Today, Dec 15") at x=17 while the
// rows beneath it started their text at x=29, because the heading lost the inset the rows took.
const groupedTable = (headingPadding: string, rowPadding: string, headingAttributes = 'scope="colgroup" colspan="2"') =>
  `<!doctype html><title>Schedule</title><body style="margin:0;font:14px sans-serif">
<table style="border-collapse:collapse;width:320px"><tbody>
<tr><th ${headingAttributes} style="text-align:left;padding:${headingPadding}">Today, Dec 15</th></tr>
<tr><td style="padding:${rowPadding}">Standup</td><td style="padding:${rowPadding}">9:00 AM</td></tr>
<tr><td style="padding:${rowPadding}">Review</td><td style="padding:${rowPadding}">11:00 AM</td></tr>
<tr><th ${headingAttributes} style="text-align:left;padding:${headingPadding}">Tomorrow, Dec 16</th></tr>
<tr><td style="padding:${rowPadding}">Planning</td><td style="padding:${rowPadding}">10:00 AM</td></tr>
</tbody></table></body>`;

test("UI-278 fails a group heading flush left of rows whose text is inset 12px", async () => {
  const result = await runProbe(groupedTable("6px 0", "6px 12px"), false, "UI-278");
  expect(result.status).toBe("fail");
});

test("UI-278 fails a rowgroup heading cell that is off the rows' text edge", async () => {
  const result = await runProbe(groupedTable("6px 0", "6px 12px", 'scope="rowgroup" colspan="2"'), false, "UI-278");
  expect(result.status).toBe("fail");
});

test("UI-278 passes a heading and rows that share the same 16px inset, as a desktop table does", async () => {
  expect(await runProbe(groupedTable("6px 16px", "6px 16px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 passes a sub-group deliberately indented 28px from its heading", async () => {
  expect(await runProbe(groupedTable("6px 16px", "6px 44px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 fails a heading inside an ARIA rowgroup that is off its rows' text edge", async () => {
  const group = (headingPadding: string) => `<!doctype html><title>Schedule</title><body style="margin:0;font:14px sans-serif">
<div role="table" aria-label="Schedule" style="width:320px"><div role="rowgroup">
<h3 style="margin:0;font-size:14px;padding:6px ${headingPadding}">Today, Dec 15</h3>
<div role="row" style="padding:6px 12px"><span role="cell">Standup</span> <span role="cell">9:00 AM</span></div>
<div role="row" style="padding:6px 12px"><span role="cell">Review</span> <span role="cell">11:00 AM</span></div>
</div></div></body>`;
  expect((await runProbe(group("0"), false, "UI-278")).status).toBe("fail");
  expect(await runProbe(group("12px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 fails a heading followed by a list whose items are inset, and passes it when they line up", async () => {
  const list = (headingPadding: string) => `<!doctype html><title>Inbox</title><body style="margin:0;font:14px sans-serif">
<section role="group" aria-labelledby="today" style="width:320px"><h3 id="today" style="margin:0;font-size:14px;padding:6px ${headingPadding}">Today</h3>
<ul style="margin:0;padding:0;list-style:none"><li style="padding:6px 12px">Standup notes</li><li style="padding:6px 12px">Review comments</li></ul></section></body>`;
  expect((await runProbe(list("0"), false, "UI-278")).status).toBe("fail");
  expect(await runProbe(list("12px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 is not applicable to a page with no group headings", async () => {
  const result = await runProbe(`<!doctype html><title>Note</title><body><p>Plain prose.</p></body>`, false, "UI-278");
  expect(result.status).toBe("not-applicable");
});

// UI-279: a code block's wrapped URL token took the whole row and the JSON comma after it landed alone on the next line.
const wrapped = (style: string, body: string) =>
  `<!doctype html><title>Schema</title><body style="margin:0;font:14px monospace"><pre style="margin:0;${style}">${body}</pre></body>`;
const urlList =
  '<span style="white-space:nowrap">"https://json-schema.org/draft/2020-12/schema"</span>,\n"https://example.com"';

test("UI-279 fails a comma that wraps onto a line of its own after a URL that filled the row", async () => {
  const result = await runProbe(wrapped("width:46.5ch;white-space:pre-wrap;overflow-wrap:anywhere", urlList), false, "UI-279");
  expect(result.status).toBe("fail");
});

test("UI-279 fails a closing parenthesis and a full stop that wrap alone, in prose as well as code", async () => {
  const prose = (body: string) =>
    `<!doctype html><title>Note</title><body style="margin:0;font:14px monospace"><p style="margin:0;width:10.5ch;overflow-wrap:anywhere">${body}</p></body>`;
  expect((await runProbe(prose("abcdefghij."), false, "UI-279")).status).toBe("fail");
  expect((await runProbe(prose("abcdefghij)."), false, "UI-279")).status).toBe("fail");
});

test("UI-279 passes the same block when the long line scrolls instead of wrapping", async () => {
  const result = await runProbe(wrapped("width:46.5ch;white-space:pre;overflow-x:auto", urlList), false, "UI-279");
  expect(result).toEqual({ status: "pass" });
});

test("UI-279 passes a closing brace or parenthesis that is on its own line in the source", async () => {
  const source = 'run({\n  "name": "build",\n  "target": "browser"\n})\n}';
  for (const style of ["width:12ch;white-space:pre-wrap", "width:40ch;white-space:pre", "width:12ch;white-space:pre-line"]) {
    expect(await runProbe(wrapped(style, source), false, "UI-279")).toEqual({ status: "pass" });
  }
});

test("UI-279 passes a brace after a line break element, and ordinary prose that wraps", async () => {
  const withBreak = `<!doctype html><title>Note</title><body style="font:14px sans-serif"><p style="width:120px">Closing<br>}</p></body>`;
  expect(await runProbe(withBreak, false, "UI-279")).toEqual({ status: "pass" });
  const prose = `<!doctype html><title>Note</title><body style="font:14px sans-serif"><p style="width:140px">She said: yes, indeed (twice); then left. Nobody (really) minded, so we went on.</p></body>`;
  expect(await runProbe(prose, false, "UI-279")).toEqual({ status: "pass" });
});

test("UI-279 is not applicable to a page with no text", async () => {
  const result = await runProbe(`<!doctype html><title>Empty</title><body><div style="width:10px;height:10px"></div></body>`, false, "UI-279");
  expect(result.status).toBe("not-applicable");
});

// UI-280 to UI-284 came from a design review of a prototype whose screens read as "all over the place". Each block
// is a page-sized version of what the review found, then the near misses the probe has to leave alone.
const page = (body: string, style = "") =>
  `<!doctype html><title>Screen</title><style>body{font:14px sans-serif;padding:24px;margin:0}button{font:inherit}.card{width:360px;border:1px solid #d4d9e1;border-radius:8px;padding:16px;display:grid;gap:12px}${style}</style><body>${body}</body>`;

test("UI-280 fails actions that sit on a different edge in each row, and passes ones that share an edge", async () => {
  const scattered = page(
    `<section class="card"><h2>Plan</h2><div><button>Edit plan</button></div><p>Renews on the 1st.</p><div style="text-align:right"><button>Cancel plan</button></div></section>`,
  );
  expect((await runProbe(scattered, false, "UI-280")).status).toBe("fail");
  const right = page(
    `<section class="card"><h2>Plan</h2><p>Renews on the 1st.</p><div style="text-align:right"><button>Edit plan</button></div><div style="text-align:right"><button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(right, false, "UI-280")).toEqual({ status: "pass" });
  const left = page(
    `<section class="card"><div><button>Edit plan</button></div><p>Renews on the 1st.</p><div><button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(left, false, "UI-280")).toEqual({ status: "pass" });
});

test("UI-280 reads a label rendered through a display-contents wrapper", async () => {
  const contents = page(
    `<section class="card"><h2>Plan</h2><div><button><span style="display:contents">Edit plan</span></button></div><p>Renews on the 1st.</p><div style="text-align:right"><button><span style="display:contents">Cancel plan</span></button></div></section>`,
  );
  expect((await runProbe(contents, false, "UI-280")).status).toBe("fail");
});

test("UI-280 leaves a button inside a floating wrapper alone", async () => {
  const floating = page(
    `<section class="card" style="position:relative;height:160px"><div style="position:absolute;top:8px;right:8px"><button>Help</button></div><div style="position:absolute;left:8px;bottom:8px"><button>Save</button></div></section>`,
  );
  const result = await runProbe(floating, false, "UI-280");
  expect(result.status).not.toBe("fail");
  const flow = page(
    `<section class="card"><div style="text-align:right"><button>Help</button></div><p>Body</p><div><button>Save</button></div></section>`,
  );
  expect((await runProbe(flow, false, "UI-280")).status).toBe("fail");
});

test("UI-280 passes buttons side by side in one row, even at both ends of it", async () => {
  const row = page(
    `<section class="card"><div style="display:flex;justify-content:space-between"><button>Back</button><button>Next</button></div></section>`,
  );
  expect(await runProbe(row, false, "UI-280")).toEqual({ status: "pass" });
});

test("UI-280 leaves a disclosure heading and its copy action alone when collapsed or expanded", async () => {
  const fixture = (hidden: boolean) =>
    page(
      `<section class="card"><div><button aria-expanded="${!hidden}" aria-controls="clipboard">Sound-design clipboard</button></div><div id="clipboard" ${hidden ? "hidden" : ""}><p>Copy settings within this session.</p><button>Copy confirmed settings</button></div></section>`,
    );
  expect((await runProbe(fixture(true), false, "UI-280")).status).not.toBe("fail");
  expect((await runProbe(fixture(false), false, "UI-280")).status).not.toBe("fail");
});

test("UI-280 separates parallel columns but still checks every row inside each", async () => {
  const columns = (edge: string) => page(
    `<section class="card" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
      <div><button>Edit A</button><p>A</p><div style="text-align:${edge}"><button>Cancel A</button></div></div>
      <div style="text-align:right"><p>B details</p><button>Edit B</button></div>
    </section>`,
  );
  expect(await runProbe(columns("left"), false, "UI-280")).toEqual({ status: "pass" });
  expect((await runProbe(columns("right"), false, "UI-280")).status).toBe("fail");
});

test("UI-280 still catches drifting actions inside an expanded panel", async () => {
  const expanded = page(
    `<section class="card"><button aria-expanded="true" aria-controls="panel">Details</button><div id="panel"><div><button>Apply setting</button></div><div style="text-align:right"><button>Choose another</button></div></div></section>`,
  );
  expect((await runProbe(expanded, false, "UI-280")).status).toBe("fail");
});

test("UI-280 does not discard an aria-expanded action that is part of an action group", async () => {
  const actions = page(
    `<section class="card"><div><button aria-expanded="true">Show options</button></div><div style="text-align:right"><button>Save plan</button></div></section>`,
  );
  expect((await runProbe(actions, false, "UI-280")).status).toBe("fail");
});

test("UI-280 leaves an icon-only menu button and a button in another container alone", async () => {
  const menu = page(
    `<section class="card"><div style="text-align:right"><button aria-label="More"><svg width="16" height="16"></svg></button></div><div><button>Edit plan</button> <button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(menu, false, "UI-280")).toEqual({ status: "pass" });
  const nested = page(
    `<section class="card"><div><button>Edit plan</button></div><div class="card" style="width:auto;text-align:right"><button>Pause</button></div></section>`,
  );
  expect(await runProbe(nested, false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
});

test("UI-280 does not count an icon-only button whose label is an SVG title or visually hidden text", async () => {
  const hiddenLabels = (icon: string) =>
    page(
      `<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}</style><section class="card" style="position:relative"><div style="text-align:right"><button>${icon}</button></div><p>Renews on the 1st.</p><div><button>Edit plan</button></div></section>`,
    );
  expect(await runProbe(hiddenLabels(`<svg width="16" height="16"><title>More options</title></svg>`), false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
  expect(await runProbe(hiddenLabels(`<svg width="16" height="16"></svg><span class="sr">More options</span>`), false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
});

const composer = (gap: string, buttonName = "Send") =>
  page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><div style="margin-top:${gap};text-align:right"><button type="submit">${buttonName}</button></div></form>`,
  );

test("UI-281 fails a send button far below its composer and passes one attached to it", async () => {
  const far = await runProbe(composer("48px"), false, "UI-281");
  expect(far.status).toBe("fail");
  expect(await runProbe(composer("8px"), false, "UI-281")).toEqual({ status: "pass" });
  expect(await runProbe(composer("12px"), false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 measures a submit button outside the form that names it with the form attribute", async () => {
  const outside = (gap: string) =>
    page(
      `<form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="width:100%"></textarea></form><button type="submit" form="composer" style="margin-top:${gap}">Send</button>`,
    );
  expect((await runProbe(outside("48px"), false, "UI-281")).status).toBe("fail");
  expect(await runProbe(outside("8px"), false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 does not count a field inside the form that belongs to another form", async () => {
  const mixed = page(
    `<form id="other"></form><form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="display:block;width:320px"></textarea><input form="other" aria-label="Unrelated"><button type="submit" style="display:block;margin-top:48px">Send</button></form>`,
  );
  expect((await runProbe(mixed, false, "UI-281")).status).toBe("fail");
});

test("UI-281 treats a plaintext-only editable composer as a multi-line field", async () => {
  const editable = page(
    `<form style="width:360px"><div contenteditable="plaintext-only" aria-label="Message" style="min-height:72px;border:1px solid #ccc"></div><div style="margin-top:48px"><button type="submit">Send</button></div></form>`,
  );
  expect((await runProbe(editable, false, "UI-281")).status).toBe("fail");
});

test("UI-281 reads a send button's label, not its submitted value", async () => {
  const valued = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="display:block;width:100%"></textarea><div style="margin-top:48px"><button type="button" value="x">Send</button></div></form>`,
  );
  expect((await runProbe(valued, false, "UI-281")).status).toBe("fail");
});

test("UI-281 takes a send action's name from its aria-label", async () => {
  const named = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="display:block;width:100%"></textarea><div style="margin-top:48px"><button type="button" aria-label="Send"><svg width="16" height="16"></svg></button></div></form>`,
  );
  expect((await runProbe(named, false, "UI-281")).status).toBe("fail");
});

test("UI-281 counts a field outside the form that names it with the form attribute", async () => {
  const two = page(
    `<form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="width:100%"></textarea></form><input form="composer" aria-label="Subject"><button type="submit" form="composer" style="margin-top:48px">Send</button>`,
  );
  expect(await runProbe(two, false, "UI-281")).toEqual({ status: "not-applicable", reason: "No container holds one multi-line field and one submit button." });
});

test("UI-281 uses the form a textarea names with the form attribute, not the page around it", async () => {
  const outside = page(
    `<input aria-label="Search"><form id="composer" style="width:320px"></form><textarea form="composer" aria-label="Message" rows="3" style="display:block;width:320px"></textarea><button type="submit" form="composer" style="display:block;margin-top:48px">Send</button>`,
  );
  expect((await runProbe(outside, false, "UI-281")).status).toBe("fail");
});

test("UI-281 measures a send action that is an input button", async () => {
  const input = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><div style="margin-top:48px"><input type="button" value="Send"></div></form>`,
  );
  expect((await runProbe(input, false, "UI-281")).status).toBe("fail");
});

test("UI-281 passes a button laid over the composer's corner", async () => {
  const overlaid = page(
    `<form style="position:relative;width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><button type="submit" style="position:absolute;right:8px;bottom:8px">Send</button></form>`,
  );
  expect(await runProbe(overlaid, false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 leaves a form with several fields, or a button that doesn't submit, alone", async () => {
  const several = page(
    `<form style="width:360px"><input aria-label="Subject"><textarea aria-label="Message" rows="3"></textarea><div style="margin-top:48px"><button type="submit">Send</button></div></form>`,
  );
  expect(await runProbe(several, false, "UI-281")).toEqual({ status: "not-applicable", reason: "No container holds one multi-line field and one submit button." });
  const attach = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3"></textarea><div style="margin-top:8px"><button type="button">Attach</button> <button type="submit">Send</button></div></form>`,
  );
  expect(await runProbe(attach, false, "UI-281")).toEqual({ status: "pass" });
});

const rows = (style: string, items = ["Water the ferns", "Call the landlord", "Book the dentist"]) =>
  page(`<ul style="list-style:none;margin:0;padding:0;width:320px;display:grid;gap:6px">${items.map((item) => `<li style="padding:8px 10px;${style}">${item}</li>`).join("")}</ul>`);

test("UI-283 leaves rows that are themselves custom radios or options alone", async () => {
  const frame = "border:1px solid #c7ccd4;border-radius:8px";
  for (const role of ["radio", "option"]) {
    const rows = page(
      `<div style="width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<div role="${role}" aria-checked="false" style="padding:8px;${frame}">${item}</div>`).join("")}</div>`,
    );
    expect((await runProbe(rows, false, "UI-283")).status).not.toBe("fail");
  }
});

test("UI-283 fails a list whose every row draws its own frame, and passes dividers", async () => {
  expect((await runProbe(rows("border:1px solid #d4d9e1;border-radius:6px"), false, "UI-283")).status).toBe("fail");
  expect((await runProbe(rows("box-shadow:0 1px 4px rgba(0,0,0,.2)"), false, "UI-283")).status).toBe("fail");
  expect(await runProbe(rows("border-bottom:1px solid #d4d9e1"), false, "UI-283")).toEqual({ status: "pass" });
});

test("UI-283 counts a hard offset shadow on both axes as a frame, and one axis as a divider", async () => {
  expect((await runProbe(rows("box-shadow:2px 2px 0 #000"), false, "UI-283")).status).toBe("fail");
  expect(await runProbe(rows("box-shadow:0 1px 0 #d4d9e1"), false, "UI-283")).toEqual({ status: "pass" });
});

test("UI-283 leaves a grid alone when its columns carry different classes", async () => {
  const card = (cls: string) => `<div class="${cls}" style="border:1px solid #ccc;padding:8px">Card</div>`;
  const grid = page(
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;width:400px">${[0, 1, 2, 3, 4, 5].map((index) => card(index % 2 ? "secondary" : "primary")).join("")}</div>`,
  );
  expect((await runProbe(grid, false, "UI-283")).status).not.toBe("fail");
});

test("UI-283 leaves two rows, a grid of cards, tall cards and choice rows alone", async () => {
  const frame = "border:1px solid #d4d9e1;border-radius:6px";
  expect(await runProbe(rows(frame, ["One", "Two"]), false, "UI-283")).toEqual({ status: "not-applicable", reason: "No list of three or more stacked rows in scope." });
  const grid = page(
    `<ul style="list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,100px);gap:8px">${["A", "B", "C"].map((item) => `<li style="padding:8px;${frame}">${item}</li>`).join("")}</ul>`,
  );
  expect((await runProbe(grid, false, "UI-283")).status).not.toBe("fail");
  const tall = page(
    `<ul style="list-style:none;margin:0;padding:0;width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<li style="padding:8px;height:140px;${frame}">${item}</li>`).join("")}</ul>`,
  );
  expect((await runProbe(tall, false, "UI-283")).status).not.toBe("fail");
  const choices = page(
    `<div style="width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<label style="padding:8px;${frame}"><input type="radio" name="plan"> ${item}</label>`).join("")}</div>`,
  );
  expect((await runProbe(choices, false, "UI-283")).status).not.toBe("fail");
});

const choice = (indent: string, described = true) =>
  page(
    `<div style="display:flex;gap:8px;align-items:flex-start;width:320px"><input type="checkbox" id="c" ${described ? 'aria-describedby="d"' : ""} style="margin:3px 0 0"><div><label for="c">Weekly digest</label><div id="d" style="margin-left:${indent}">A summary of new activity, every Monday.</div></div></div>`,
  );

test("UI-284 fails a description indented past its label, and passes one on the label's edge", async () => {
  expect((await runProbe(choice("24px"), false, "UI-284")).status).toBe("fail");
  expect(await runProbe(choice("0"), false, "UI-284")).toEqual({ status: "pass" });
  expect(await runProbe(choice("2px"), false, "UI-284")).toEqual({ status: "pass" });
});

test("UI-284 finds a description that follows the label with no aria-describedby, and ignores a description beside the label", async () => {
  expect((await runProbe(choice("24px", false), false, "UI-284")).status).toBe("fail");
  const beside = page(
    `<div style="display:flex;gap:8px;width:320px"><input type="checkbox" id="c" aria-describedby="d"><label for="c">Weekly digest</label><span id="d" style="margin-left:24px">Every Monday</span></div>`,
  );
  expect(await runProbe(beside, false, "UI-284")).toEqual({ status: "not-applicable", reason: "No checkbox, radio or switch has a description under its label." });
});

test("UI-284 finds a description nested inside a wrapping label", async () => {
  const nested = (indent: string) =>
    page(
      `<label style="display:block;width:320px"><input type="checkbox">Weekly digest<span style="display:block;margin-left:${indent}">Every Monday</span></label>`,
    );
  expect((await runProbe(nested("24px"), false, "UI-284")).status).toBe("fail");
  expect(await runProbe(nested("0"), false, "UI-284")).toEqual({ status: "pass" });
});

test("UI-284 finds a description in a wrapping label whose own text is a block too", async () => {
  const blocks = (indent: string) =>
    page(
      `<label style="display:block;width:320px"><input type="checkbox"><span style="display:block">Weekly digest</span><span style="display:block;margin-left:${indent}">Every Monday</span></label>`,
    );
  expect((await runProbe(blocks("24px"), false, "UI-284")).status).toBe("fail");
});

test("UI-284 measures a custom switch labelled and described by ARIA references", async () => {
  const custom = (indent: string) =>
    page(
      `<div style="width:320px"><div role="switch" aria-checked="false" aria-labelledby="n" aria-describedby="d" tabindex="0" style="display:inline-block;width:32px;height:18px;vertical-align:top"></div><span id="n">Weekly digest</span><div id="d" style="margin-left:${indent}">Every Monday</div></div>`,
    );
  expect((await runProbe(custom("40px"), false, "UI-284")).status).toBe("fail");
});

test("UI-284 still finds a nested description when a line break follows the label", async () => {
  const withBreak = page(
    `<div style="width:320px"><label style="display:block"><input type="checkbox"><span style="display:block">Weekly digest</span><span style="display:block;margin-left:24px">Every Monday</span></label><br></div>`,
  );
  expect((await runProbe(withBreak, false, "UI-284")).status).toBe("fail");
});

test("UI-284 reads a description held by a display-contents wrapper named by aria-describedby", async () => {
  const wrapped = page(
    `<div style="width:320px"><label for="w" style="display:block"><input id="w" type="checkbox" aria-describedby="d">Weekly digest</label><div id="d" style="display:contents"><p style="margin:0 0 0 24px">Every Monday</p></div></div>`,
  );
  expect((await runProbe(wrapped, false, "UI-284")).status).toBe("fail");
});

test("UI-284 does not take the next checkbox's label for a description", async () => {
  const stacked = page(
    `<div style="width:320px"><div><input type="checkbox" id="a"><label for="a">Enable alerts</label></div><div style="margin-left:24px"><input type="checkbox" id="b"><label for="b">Also email me</label></div></div>`,
  );
  expect(await runProbe(stacked, false, "UI-284")).toEqual({ status: "not-applicable", reason: "No checkbox, radio or switch has a description under its label." });
  const siblings = page(
    `<div style="width:320px"><input type="checkbox" id="a"><label for="a" style="display:block">Enable alerts</label><label style="display:block;margin-left:24px"><input type="checkbox">Also email me</label></div>`,
  );
  expect((await runProbe(siblings, false, "UI-284")).status).not.toBe("fail");
});

test("UI-284 measures the label's visible text, not a hidden fragment before it", async () => {
  const hiddenFirst = page(
    `<div style="display:flex;gap:8px;align-items:flex-start;width:320px"><input type="checkbox" id="c" aria-describedby="d" style="margin:3px 0 0"><div><label for="c"><span style="visibility:hidden;display:inline-block;width:30px;overflow:hidden">x</span>Weekly digest</label><div id="d" style="margin-left:30px">A summary of new activity, every Monday.</div></div></div>`,
  );
  expect(await runProbe(hiddenFirst, false, "UI-284")).toEqual({ status: "pass" });
});

// An error line can lead with a decorative icon on the label's edge, which puts its words to the right of that edge.
const errorLine = (icon: string, indent = "0", stacked = false) =>
  page(
    `<div style="display:flex;gap:8px;align-items:flex-start;width:320px"><input type="checkbox" id="c" aria-describedby="e" style="margin:3px 0 0"><div><label for="c">Accept the terms</label><p id="e" style="margin:0 0 0 ${indent};display:${stacked ? "block" : "flex"};gap:6px;align-items:flex-start">${icon}<span style="${stacked ? "display:block;margin-left:20px" : ""}">Accept the terms to continue.</span></p></div></div>`,
  );
const leadingIcon = (style = "") =>
  `<svg aria-hidden="true" viewBox="0 0 14 14" width="14" height="14" style="flex:none;${style}"><circle cx="7" cy="7" r="7"/></svg>`;
const leadingImage = `<img alt="" width="14" height="14" style="flex:none" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14'/%3E">`;

test("UI-284 starts a description at its leading icon or image", async () => {
  expect(await runProbe(errorLine(leadingIcon()), false, "UI-284")).toEqual({ status: "pass" });
  expect(await runProbe(errorLine(leadingImage), false, "UI-284")).toEqual({ status: "pass" });
});

test("UI-284 fails an indented description with no icon, or whose icon is indented too", async () => {
  expect((await runProbe(errorLine("", "20px"), false, "UI-284")).status).toBe("fail");
  expect((await runProbe(errorLine(leadingIcon(), "20px"), false, "UI-284")).status).toBe("fail");
});

test("UI-284 does not start a description at an icon that is hidden or on another line", async () => {
  // Each icon keeps its box on the label's edge, so only its visibility or its line rules it out.
  for (const style of ["visibility:hidden", "opacity:0"])
    expect((await runProbe(errorLine(leadingIcon(style)), false, "UI-284")).status).toBe("fail");
  expect((await runProbe(errorLine(leadingIcon("display:block"), "0", true), false, "UI-284")).status).toBe("fail");
});

// UI-161 compared rectangles alone, so it reported a badge and a title that sit on different layers: a page button
// under a modal sheet against the sheet's title, chips under a side sheet, a sticky bar over a heading scrolled
// beneath it, and the invisible words of a visually hidden heading (stevekinney/loupe#15).
const pill = "border-radius:6px;background:#eee;border:0;padding:4px 8px";
const parked = (where: string, extra = "") =>
  page(
    `${where}<div style="width:210px;position:relative"><b style="display:block">Quarterly billing report</b><span style="position:absolute;top:2px;left:120px;${pill};${extra}">New</span></div>`,
  );

async function runScrolled(html: string, top: number, id: string) {
  const probe = allProbes.find((candidate) => candidate.id === id);
  if (!probe) throw new Error(`${id} probe missing`);
  const tab = await browser.newPage();
  try {
    await tab.setContent(html);
    await tab.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
    const result = await probe.run({ page: tab, scope: tab.locator("body"), mode: "fixture" });
    return { result, scrollY: await tab.evaluate(() => scrollY) };
  } finally {
    await tab.close();
  }
}

test("UI-161 ignores a page button covered by a modal sheet whose title sits over it", async () => {
  const modal = `<!doctype html><title>Screen</title><body style="margin:0"><button style="${pill};position:relative;top:20px;left:10px">Import</button><div style="position:fixed;inset:0;background:white"><h2 style="margin:20px 10px">Radius presets</h2></div></body>`;
  expect(await runProbe(modal, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 ignores filter chips in the page under an open side sheet", async () => {
  const sheet = page(
    `<div style="display:flex;gap:6px"><span style="${pill}">All</span><span style="${pill}">Open</span><span style="${pill}">Closed</span></div><aside role="dialog" style="position:fixed;top:0;bottom:0;left:0;width:300px;background:white;padding:24px"><h2 style="margin:0">Filter runs</h2></aside>`,
  );
  expect(await runProbe(sheet, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 ignores a heading that has scrolled beneath a sticky bar's buttons", async () => {
  const bar = page(
    `<header style="position:sticky;top:0;height:48px;background:white;display:flex;gap:8px;align-items:center;padding:0 24px;margin:-24px -24px 0"><button style="${pill}">Export</button><button style="${pill}">Share</button></header><div style="height:200px"></div><h2 style="margin:0">Typography scale</h2><div style="height:2000px"></div>`,
  );
  const { result } = await runScrolled(bar, 240, "UI-161");
  expect(result).toEqual({ status: "pass" });
});

test("UI-161 ignores the words of a visually hidden heading beside a button", async () => {
  const hidden = page(
    `<div style="position:relative"><h2 style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0">Theme builder settings and checks</h2><button style="${pill}">Checks</button></div>`,
  );
  expect(await runProbe(hidden, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 still fails a badge parked on a title, below the fold, and with pointer-events none", async () => {
  expect((await runProbe(parked(""), false, "UI-161")).status).toBe("fail");
  const { result, scrollY } = await runScrolled(parked('<div style="height:3000px"></div>'), 0, "UI-161");
  expect(result.status).toBe("fail");
  expect(scrollY).toBe(0);
  expect((await runProbe(parked("", "pointer-events:none"), false, "UI-161")).status).toBe("fail");
});

test("UI-161 still fails a parked badge whose title sits in a boxless or zero-height wrapper", async () => {
  const wrapped = (wrapper: string) =>
    page(
      `<div style="width:210px;position:relative"><div style="${wrapper}"><b style="display:block">Quarterly billing report</b></div><span style="position:absolute;top:2px;left:120px;${pill}">New</span></div>`,
    );
  expect((await runProbe(wrapped("display:contents"), false, "UI-161")).status).toBe("fail");
  expect((await runProbe(wrapped("height:0"), false, "UI-161")).status).toBe("fail");
});

// UI-001 and UI-002 measured visually hidden text: the clipped header row of a table that reflows into labelled
// blocks on a phone, and a changed row's hidden ", shipped value" words. Text clipped to a pixel lays out at full
// width past its box, though nothing visible moves (found on the theme builder at 320px).
const srOnly = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";

test("UI-001 passes a table whose header row is visually hidden, and still fails visible overflow", async () => {
  const stacked = page(
    `<div style="width:272px"><table style="display:block;width:100%"><thead style="${srOnly}"><tr style="display:block"><th style="display:block;padding:4px 8px;white-space:nowrap">Token</th><th style="display:block;padding:4px 8px;white-space:nowrap">Applies in</th></tr></thead><tbody style="display:block"><tr style="display:block"><th style="display:block">accent.text</th><td style="display:flex;gap:8px">light mode</td></tr></tbody></table></div>`,
  );
  expect(await runProbe(stacked, false, "UI-001")).toEqual({ status: "pass" });
  const visible = page(`<div style="width:120px"><p style="width:120px">${"x".repeat(60)}</p></div>`);
  expect((await runProbe(visible, false, "UI-001")).status).toBe("fail");
});

test("UI-002 leaves out a button's visually hidden words, and still fails a visible label past the button", async () => {
  const changedRow = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start">text<span style="${srOnly}">, shipped value oklch(45% 0.22 270) before this change</span></button></div>`,
  );
  expect(await runProbe(changedRow, false, "UI-002")).toEqual({ status: "pass" });
  const spilled = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start;white-space:nowrap">text<span style="position:absolute;left:100%;white-space:nowrap">shipped value oklch(45% 0.22 270)</span></button></div>`,
  );
  expect((await runProbe(spilled, false, "UI-002")).status).toBe("fail");
});

test("UI-002 counts clip as hiding only when its rectangle is a pixel or two", async () => {
  // The label spills to the left, which scrollWidth does not count, so only the label measurement can catch it.
  const whole = page(
    `<div style="position:relative;width:300px;height:40px;margin-left:300px"><button style="position:absolute;clip:rect(auto,auto,auto,auto);width:300px;text-align:start;white-space:nowrap">text<span style="position:absolute;right:100%;white-space:nowrap">shipped value oklch(45% 0.22 270)</span></button></div>`,
  );
  expect((await runProbe(whole, false, "UI-002")).status).toBe("fail");
  const classic = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start">text<span style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">, shipped value oklch(45% 0.22 270) before this change</span></button></div>`,
  );
  expect(await runProbe(classic, false, "UI-002")).toEqual({ status: "pass" });
});

test("UI-287 groups repeated empty captions only within one set of empty controls", async () => {
  const controls = (states: string[], value = "") =>
    states.map((text, i) => `<div><label>Track ${i + 1}<input type="number" value="${value}"></label>${text}</div>`).join("");
  const caption = "<span>Unchanged</span>";
  const repeated = [caption, caption, caption];
  expect((await runProbe(controls(repeated), false, "UI-287")).status).toBe("fail");
  expect((await runProbe(controls([caption, "", caption]), false, "UI-287")).status).toBe("pass");
  expect((await runProbe(controls(repeated, "0"), false, "UI-287")).status).not.toBe("fail");
  for (const text of ['<span hidden>Unchanged</span>', '<button>Unchanged</button>', '<small>Hz</small>', '<span style="position:absolute;clip-path:inset(50%);width:1px;height:1px">Unset</span>']) {
    expect((await runProbe(controls([text, text, text]), false, "UI-287")).status).not.toBe("fail");
  }
  const wrapped = '<div class="field"><div><input><span>Unchanged</span></div></div>';
  expect((await runProbe(wrapped.repeat(3), false, "UI-287")).status).toBe("fail");
  expect((await runProbe("<section>" + wrapped.repeat(3) + "</section>", false, "UI-287")).status).toBe("fail");
  for (const region of ["section", "article", "fieldset", "form"]) {
    const independent = ("<" + region + ">" + wrapped + "</" + region + ">").repeat(3);
    expect(await runProbe(independent, false, "UI-287")).toEqual({status: "pass"});
  }
  const panels = ('<div role="tabpanel">' + wrapped + '</div>').repeat(3);
  expect(await runProbe(panels, false, "UI-287")).toEqual({status: "pass"});
  const pair = "<section>" + controls([caption, caption]) + "</section>";
  expect((await runProbe(pair + pair, false, "UI-287")).status).not.toBe("fail");
});

test("UI-288 distinguishes a repeated setting name from an actual value or a named action", async () => {
  const row = (status: string, action: string) => `<div><span>${status}</span><button>${action}</button></div>`;
  expect((await runProbe(row("Track order unchanged.", "Track order"), false, "UI-288")).status).toBe("fail");
  for (const [status, action] of [["Bass → Drums → Guitar", "Track order"], ["Track order unchanged", "Reorder tracks"], ["Order unchanged", "Order again"], ["<span hidden>Order unchanged</span>", "Order"]]) {
    expect(await runProbe(row(status!, action!), false, "UI-288")).toEqual({ status: "pass" });
  }
  expect(await runProbe('<span>Order unchanged</span><button aria-pressed="false">Order</button><button>Cancel</button>', false, "UI-288")).toEqual({status: "pass"});
});

test("UI-046 counts a selectable empty value and identifies the field, while excluding a prompt", async () => {
  const field = (first: string) => `<label>Notifications<select style="width:400px"><option value="">${first}</option><option>Mute</option></select></label>`;
  const finding = await runProbe(field("Leave unchanged"), false, "UI-046");
  expect(finding.status).toBe("fail");
  if (finding.status === "fail") {
    expect(finding.findings[0]?.message).toContain("400px");
    expect(finding.findings[0]?.element).toContain("Notifications");
  }
  expect(await runProbe(field("Choose…"), false, "UI-046")).toEqual({status: "pass"});
});

test("UI-013 measures one segmented control box without counting its buttons", async () => {
  const fixture = `<!doctype html><title>Routing</title>
    <form style="font:14px sans-serif;display:grid;gap:8px;width:520px">
      <div style="display:grid;grid-template-columns:120px 1fr"><label for="source">Source</label><select id="source"><option>Input</option></select></div>
      <div style="display:grid;grid-template-columns:120px 1fr"><span>Mode</span><div role="radiogroup" aria-label="Mode" style="margin-left:24px"><button type="button" aria-pressed="true">Keep</button><button type="button" aria-pressed="false">Replace</button></div></div>
      <div style="display:grid;grid-template-columns:120px 1fr"><label for="tempo">Tempo</label><input id="tempo" type="number"></div>
    </form>`;
  expect((await runProbe(fixture, false, "UI-013")).status).toBe("fail");
});

test("UI-013 passes aligned mixed controls when labels stack on a narrow layout", async () => {
  const fixture = `<!doctype html><title>Routing</title>
    <form style="font:14px sans-serif;display:grid;gap:8px;width:240px">
      <div style="display:grid;grid-template-columns:1fr"><label for="source">Source</label><select id="source"><option>Input</option></select></div>
      <div style="display:grid;grid-template-columns:1fr"><span>Mode</span><div role="radiogroup" aria-label="Mode"><button type="button" aria-pressed="true">Keep</button><button type="button" aria-pressed="false">Replace</button></div></div>
      <div style="display:grid;grid-template-columns:1fr"><label for="tempo">Tempo</label><input id="tempo" type="number"></div>
    </form>`;
  expect(await runProbe(fixture, false, "UI-013")).toEqual({ status: "pass" });
});

test("UI-013 measures the visible group inside a padded segmented wrapper", async () => {
  const fixture = `<!doctype html><title>Routing</title>
    <form style="font:14px sans-serif;display:grid;gap:8px;width:520px">
      <div><select style="margin-left:0"><option>Input</option></select></div>
      <div role="group"><div class="segmented-control-container"><div class="segmented-control" style="margin-left:18px" role="radiogroup" aria-label="Mode"><button type="button" role="radio" aria-pressed="true">Keep</button><button type="button" role="radio" aria-pressed="false">Replace</button></div></div></div>
      <div><input type="number"></div>
      <nav aria-label="Unrelated actions" style="margin-left:80px"><button type="button" aria-pressed="true">One</button><button type="button" aria-pressed="false">Two</button></nav>
    </form>`;
  expect((await runProbe(fixture, false, "UI-013")).status).toBe("fail");
});

test("UI-013 does not join separate effect grids through a role group", async () => {
  const fixture = `<!doctype html><title>Routing</title>
    <div role="group" style="font:14px sans-serif;display:grid;gap:8px;width:520px">
      <div class="effects" style="display:grid;grid-template-columns:1fr 1fr"><select><option>A</option></select><select><option>B</option></select></div>
      <div class="settings" style="display:grid;gap:8px"><select><option>Input</option></select><div class="segmented-control-container" style="margin-left:-3px;padding:3px"><div role="radiogroup" aria-orientation="vertical" aria-label="Mode"><button type="button" role="radio" aria-pressed="true">Keep</button><button type="button" role="radio" aria-pressed="false">Replace</button></div></div><input type="number"></div>
    </div>`;
  expect(await runProbe(fixture, false, "UI-013")).toEqual({ status: "pass" });
});

test("UI-013 counts segmented toggle buttons once and ignores toolbars and invisible groups", async () => {
  const fixture = (offset: number) => `<!doctype html><title>Output</title>
    <form>
      <input aria-label="Tempo">
      <div data-segmented role="group" style="margin-left:${offset}px">
        <button type="button" aria-pressed="true">On</button><button type="button" aria-pressed="false">Off</button>
      </div>
      <div role="toolbar" aria-label="Actions" style="margin-left:60px"><button aria-pressed="true">Bold</button><button aria-pressed="false">Italic</button></div>
      <div role="radiogroup" style="visibility:hidden;margin-left:90px"><button role="radio">Yes</button><button role="radio">No</button></div>
    </form>`;
  expect((await runProbe(fixture(12), false, "UI-013")).status).toBe("fail");
  expect((await runProbe(fixture(0), false, "UI-013")).status).toBe("pass");
});

test("UI-013 keeps fields in different page regions out of the same form and row", async () => {
  const fixture = (offset: number) => `<!doctype html><title>Settings</title>
    <div>
      <header><select><option>Channel</option></select></header>
      <main style="display:grid;grid-template-columns:1fr 1fr">
        <section>
          <div role="radiogroup" style="margin-left:${offset}px"><button role="radio">On</button><button role="radio">Off</button></div>
          <input style="display:block;margin-top:40px">
        </section>
        <aside><input aria-label="Search"></aside>
      </main>
      <footer style="margin-left:70px"><input aria-label="Subscribe"></footer>
    </div>`;
  expect((await runProbe(fixture(0), false, "UI-013")).status).toBe("pass");
  expect((await runProbe(fixture(15), false, "UI-013")).status).toBe("fail");
});

test("UI-013 keeps related rows of a declared form together across section wrappers", async () => {
  const fixture = `<!doctype html><title>Device</title><form>
    <section><select><option>Source</option></select></section>
    <article><div role="radiogroup" style="margin-left:24px"><button role="radio">On</button><button role="radio">Off</button></div></article>
  </form>`;
  expect((await runProbe(fixture, false, "UI-013")).status).toBe("fail");
});

test("UI-012 compares visible starts across wrapped navigation rows, excluding hit padding", async () => {
  const navigation = (offset: number) => `<!doctype html><nav style="display:flex;flex-flow:row wrap;align-items:center;gap:8px;padding:8px 12px;width:360px">
    <a href="/" style="padding:5px 0">CINDER</a><button style="flex:1">Search</button><a hidden href="/hidden">Hidden</a>
    <div style="flex-basis:100%;display:flex;align-items:center;gap:8px"><a href="/theme" style="padding:${offset}px"><svg width="16" height="16" aria-hidden="true"></svg><span>Theme builder</span></a>
    <div role="toolbar" style="display:flex;gap:4px;margin-left:auto"><button style="padding:8px"><svg width="16" height="16" aria-hidden="true"></svg></button><button style="padding:8px"><svg width="16" height="16" aria-hidden="true"></svg></button><button style="padding:8px"><svg width="16" height="16" aria-hidden="true"></svg></button></div></div>
    </nav>`;
  expect((await runProbe(navigation(0), false, "UI-012")).status).toBe("pass");
  for (const direction of ["ltr", "rtl"]) {
    const result = await runProbe(navigation(8).replace("<nav ", `<nav dir="${direction}" `), false, "UI-012", "nav");
    expect(result.status).toBe("fail");
    expect(JSON.stringify(result)).toContain("differ by 8.0px");
  }
});

test("UI-012 ignores vertical sidebars and centered wrapped navigation", async () => {
  const sidebar = `<nav style="display:flex;flex-direction:column;width:220px"><a href="/">CINDER</a><a href="/one">One</a><a href="/two">Two</a></nav>`;
  const centered = `<nav style="display:flex;flex-flow:row wrap;justify-content:center;gap:8px;width:140px"><a href="/">Brand</a><a href="/one">One</a><a href="/two">Two</a><a href="/three">Three</a></nav>`;
  const noList = `<nav style="display:flex;flex-flow:row wrap"><a href="/">Only</a></nav>`;
  expect((await runProbe(sidebar, false, "UI-012")).status).toBe("pass");
  expect((await runProbe(centered, false, "UI-012")).status).toBe("pass");
  expect(await runProbe(noList, false, "UI-012")).toEqual({ status: "not-applicable", reason: "No lists of sibling items in scope." });
});

test("UI-013 measures a native radio segment once at its group edge", async () => {
  const fixture = (offset: number) => `<!doctype html><title>Device</title><form>
    <input aria-label="Name">
    <div data-segmented style="margin-left:${offset}px">
      <label><input type="radio" name="mode">On</label><label><input type="radio" name="mode">Off</label>
    </div>
  </form>`;
  expect((await runProbe(fixture(16), false, "UI-013")).status).toBe("fail");
  expect((await runProbe(fixture(0), false, "UI-013")).status).toBe("pass");
});

test("UI-013 compares a labeled segmented group with actions nested in simple flex wrappers", async () => {
  const fixture = (offset: string) => `<!doctype html><title>Review</title>
    <form style="font:14px sans-serif;width:520px"><div style="display:flex;align-items:end;gap:8px">
      <div><span>Decision</span><div role="radiogroup" aria-label="Decision"><button role="radio">Approve</button><button role="radio">Reject</button></div></div>
      <div><div style="transform:translateY(${offset})"><button type="button">Save review</button></div></div>
    </div></form>`;
  expect(await runProbe(fixture("0px"), false, "UI-013")).toEqual({ status: "pass" });
  expect((await runProbe(fixture("10px"), false, "UI-013")).status).toBe("fail");
});

test("UI-013 does not compare a segmented group with actions in a separate column", async () => {
  const fixture = `<!doctype html><title>Review</title>
    <form style="font:14px sans-serif;display:grid;grid-template-columns:1fr 1fr;width:520px">
      <div><span>Decision</span><div role="radiogroup" aria-label="Decision"><button role="radio">Approve</button><button role="radio">Reject</button></div></div>
      <aside><button type="button">Save review</button></aside>
    </form>`;
  expect((await runProbe(fixture, false, "UI-013")).status).toBe("not-applicable");
});

test("UI-290 finds a lone text destination among outlined actions before hover", async () => {
  const screen = (action: string) => `<header><strong>Projects</strong>
    <div role="toolbar">${action}<button>Import</button><button>New project</button></div></header>
    <nav><a aria-current="page" href="/work">Work</a> <a href="/files">Files</a></nav>`;
  const plain = 'style="background:transparent;border:none;text-decoration:none"';
  for (const action of [
    `<button aria-pressed="false" ${plain}>Reference</button>`,
    `<a href="/directory" ${plain}>Directory</a>`,
  ]) {
    expect((await runProbe(screen(action), false, "UI-290")).status).toBe("fail");
    expect((await runProbe(screen(action), false, "UI-290", "nav")).status).toBe("pass");
  }
  for (const action of [
    '<button aria-pressed="false">Reference</button>',
    '<a href="/directory">Directory</a>',
    '<svg role="link" aria-label="Help" width="20" height="20"><text y="16">?</text></svg>',
    '<a href="/help" style="text-decoration:none"><span style="text-decoration:underline">Help</span></a>',
    `<button ${plain}>Cancel</button>`,
    `<button disabled aria-pressed="false" ${plain}>Reference</button>`,
    `<button aria-pressed="false" ${plain}><svg width="16" height="16"><circle cx="8" cy="8" r="7"/></svg>Help</button>`,
    `<button aria-pressed="false" ${plain}>Help</button><button aria-pressed="false" ${plain}>Updates</button>`,
  ]) expect((await runProbe(screen(action), false, "UI-290")).status).toBe("pass");
});

test("UI-290 distinguishes a displaced current destination from an unrelated active toggle", async () => {
  const screen = (selected: boolean) => `<header><button aria-pressed="true">Reports</button></header>
    <nav><div role="radiogroup"><button role="radio" aria-checked="${selected}">Account</button>
    <button role="radio" aria-checked="false">Team</button></div></nav>`;
  expect((await runProbe(screen(false), false, "UI-290")).status).toBe("fail");
  expect((await runProbe(screen(true), false, "UI-290")).status).toBe("pass");
});

test("UI-290 catches selected segmented links that steal the navigation inset", async () => {
  const screen = (links: string) => `<nav style="display:flex;gap:2px;padding:3px;border:1px solid #ccc;background:#eee">${links}</nav>`;
  const broken = '<a href="/live" aria-current="page" style="margin-left:-4px;background:#fff;padding:8px 16px">Live</a><a href="/library" style="padding:8px 16px">Library</a>';
  expect((await runProbe(screen(broken), false, "UI-290")).status).toBe("fail");
  const balanced = '<a href="/live" aria-current="page" style="background:#fff;padding:8px 16px">Live</a><a href="/library" style="padding:8px 16px">Library</a>';
  expect(await runProbe(screen(balanced), false, "UI-290")).toEqual({ status: "pass" });
  for (const container of ["article", 'div role="dialog"']) {
    const nested = (links: string) => `<${container}>${screen(links)}</${container.split(" ")[0]}>`;
    expect((await runProbe(nested(broken), false, "UI-290")).status).toBe("fail");
    expect((await runProbe(nested(balanced), false, "UI-290")).status).toBe("pass");
  }
  const plain = '<a href="/live" aria-current="page" style="padding:8px 16px">Live</a><a href="/library" style="padding:8px 16px">Library</a>';
  expect(await runProbe(screen(plain), false, "UI-290")).toEqual({ status: "pass" });
});

test("UI-290 measures a scrolled selected item against the full tab strip", async () => {
  const page = await browser.newPage();
  const scope = page.locator("body");
  const probe = allProbes.find((candidate) => candidate.id === "UI-290")!;
  try {
    for (const direction of ["ltr", "rtl"]) for (const nested of [false, true]) {
      const frame = "display:flex;width:128px;overflow:auto";
      const items = '<a href="/first" aria-current="page" style="flex:none;width:96px;background:gold">First</a><a href="/second" style="flex:none;width:96px">Second</a>';
      const strip = nested ? `<div style="${frame}">${items}</div>` : items;
      await page.setContent(`<nav dir="${direction}" style="padding:6px;${nested ? "width:128px" : frame}">${strip}</nav>`);
      const distance = await page.locator(nested ? "nav > div" : "nav").evaluate((element) => {
        element.scrollLeft = getComputedStyle(element).direction === "rtl" ? -38 : 38;
        return element.scrollLeft;
      });
      expect(Math.abs(distance)).toBe(38);
      const check = () => probe.run({ page, scope, mode: "fixture" });
      expect((await check()).status).toBe("pass");
      await page.locator("a").first().evaluate((first) => { first.style.marginInlineStart = "-4px"; });
      expect((await check()).status).toBe("fail");
    }
  } finally { await page.close(); }
});

test("UI-291 compares a searchable collection to its own frame, leaving reading columns alone", async () => {
  const search = '<input type="search" aria-label="Filter releases">';
  const results = '<article>November</article><article>October</article>';
  const screen = (content: string, width = 520, frame = 1120) => `<div style="width:${frame}px;margin:auto">
    <header>Releases</header><main style="width:${width}px;margin:auto">${content}</main></div>`;
  const result = await runProbe(screen(search + results), false, "UI-291");
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings[0]?.message).toMatch(/520.*1120/);
  const split = '<nav>' + search + '<button>Invoices</button><button>Expenses</button></nav><article>Detail</article>';
  expect((await runProbe(screen(split, 1120), false, "UI-291")).status).toBe("pass");
  expect((await runProbe(screen(split), false, "UI-291")).status).toBe("fail");
  expect((await runProbe(screen(search + results, 1120), false, "UI-291")).status).toBe("pass");
  for (const html of [
    screen(results), screen(search + '<article>Single guide</article>'),
    screen(search + results, 350, 375),
    screen(search + results, 480, 650),
    screen('<div hidden>' + search + '</div>' + results),
    screen('<form><input aria-label="Name"><input aria-label="Address"></form>'),
    screen(search + '<article>Story</article><article hidden>Draft</article>'),
    screen('<article style="max-width:40em;margin:auto">Long article</article>', 1120),
    screen('<div style="display:grid;grid-template-columns:1fr 1fr"><section>' + search + results + '</section><aside>Preview</aside></div>',1120),
  ]) expect((await runProbe(html, false, "UI-291")).status).not.toBe("fail");
});

test("UI-013 keeps independent slider groups separate from a field’s peer actions", async () => {
  const row = (slider: string, extra = "") => `<div style="display:grid;grid-template-columns:160px 160px 160px">
    <div role="group" aria-label="Gain" style="display:flex;flex-direction:column">
      <button>Gain</button>${slider}<button>Edit gain</button>
    </div>
    <div role="group" aria-label="Depth">
      <label style="display:block;line-height:24px" for="depth">Depth</label>
      <input style="width:80px;height:28px" id="depth" type="number">
    </div>${extra}</div>`;
  for (const slider of ['<div role="slider" aria-label="Gain" style="height:32px"></div>', '<input type="range" aria-label="Gain">']) {
    expect((await runProbe(row(slider), false, "UI-013")).status).not.toBe("fail");
    const shifted = await runProbe(row(slider, '<div role="group"><button disabled>Apply</button></div>'), false, "UI-013");
    expect(shifted.status).toBe("fail");
    expect(JSON.stringify(shifted)).toContain("Apply");
    expect(JSON.stringify(shifted)).not.toContain("Edit gain");
  }
  expect((await runProbe(row('<input type="range" hidden>'), false, "UI-013")).status).toBe("fail");
  // A slider somewhere in a generic action container does not establish ownership.
  const peers = row('<input type="range" aria-label="Volume">').replace('aria-label="Gain"', 'aria-label="Actions"');
  expect((await runProbe(peers, false, "UI-013")).status).toBe("fail");
});

test("UI-013 measures disabled peer actions against the input rather than its label", async () => {
  const row = (align: string) => `<div style="display:flex;align-items:${align}">
    <div><label for="rate" style="display:block;line-height:20px">Rate</label><input style="height:28px" id="rate"></div>
    <button disabled style="height:28px">Apply rate</button></div>`;
  for (const align of ["center", "flex-start"]) {
    expect((await runProbe(row(align), false, "UI-013")).status).toBe("fail");
  }
  expect((await runProbe(row("flex-start").replace("20px", "40px"), false, "UI-013")).status).toBe("fail");
  expect((await runProbe(row("flex-start").replace("display:flex", "display:flex;flex-wrap:wrap;width:180px"), false, "UI-013")).status).not.toBe("fail");
  expect((await runProbe(row("end"), false, "UI-013")).status).toBe("pass");
  for (const type of ["submit", "button", "reset", "image"]) {
    const native = (align: string) => row(align).replace(/<button.*?<\/button>/,
      `<input type="${type}" ${type === "image" ? 'alt="Apply rate"' : 'value="Apply rate"'} style="height:28px;width:96px">`);
    const broken = await runProbe(native("center"), false, "UI-013");
    expect(broken.status).toBe("fail");
    if (broken.status === "fail") expect(broken.findings[0]?.message).toContain("Apply rate");
    expect((await runProbe(native("end"), false, "UI-013")).status).toBe("pass");
  }
});

test("UI-024 counts loose content and all related sections inside app roots", async () => {
  const six = [10,11,12,13,14,15].map((size) => `<section style="font-size:${size}px">Details</section>`).join("");
  const app = (extra: string) => `<div><nav style="font-size:20px">Home</nav><main>${six}</main>${extra}</div>`;
  expect((await runProbe(app(""), false, "UI-024")).status).toBe("pass");
  expect((await runProbe(app("Footer copy"), false, "UI-024")).status).toBe("fail");
  expect((await runProbe("<header></header>", false, "UI-024")).status).toBe("not-applicable");
});

test("UI-292 detects interface middle dots in rendered text, attributes, options and pseudo-elements", async () => {
  for (const defect of ["<p>East &middot; West</p>", '<div aria-label="Item·Detail"></div>',
    '<select><option>Top · North</option></select>', '<style>span::after{content:"·"}</style><span>Tools</span>',
    '<div contenteditable aria-label="Editor · notes">Hello</div>',
    '<div contenteditable><p contenteditable="false">Pinned · help</p></div>',
    '<textarea placeholder="Notes · optional"></textarea>', '<textarea aria-label="Name · Role"></textarea>',
    '<textarea title="Name · Role"></textarea>', '<input placeholder="Hello · World">']) {
    expect((await runProbe(defect, false, "UI-292")).status).toBe("fail");
  }
  expect((await runProbe('<script>let mark = "·"</script><p hidden>Old · copy</p><input value="user · text"><textarea>user · text</textarea><p>Details for East</p>', false, "UI-292")).status).toBe("pass");
  expect((await runProbe('<div contenteditable>Title · text<p><span>Edited · content</span></p></div>', false, "UI-292")).status).toBe("pass");
  expect((await runProbe('<div style="display:contents">East · West</div>', false, "UI-292")).status).toBe("fail");
  expect((await runProbe('<div style="display:contents;visibility:hidden">Old · copy</div>', false, "UI-292")).status).toBe("pass");
  for (const style of ["display:none", "visibility:hidden", "opacity:0", "visibility:visible"]) {
    const expected = style === "visibility:visible" ? "fail" : "pass";
    for (const item of [`<option style="${style}">Old · item</option>`,
      `<optgroup style="${style}" label="Group"><option>Old · item</option></optgroup>`,
      `<optgroup style="${style}" label="Old · group"><option>Other</option></optgroup>`]) {
      expect((await runProbe(`<select><option>New</option>${item}</select>`, false, "UI-292")).status).toBe(expected);
    }
  }
  for (const pseudo of ["before", "after"]) {
    const generated = (opacity: number) => `<style>p::${pseudo}{content:"·";opacity:${opacity}}</style><p>Details</p>`;
    expect((await runProbe(generated(0), false, "UI-292")).status).toBe("pass");
    expect((await runProbe(generated(0.8), false, "UI-292")).status).toBe("fail");
  }
  expect((await runProbe('<div style="display:contents"><span style="display:contents">East · West</span></div>', false, "UI-292")).status).toBe("fail");
  expect((await runProbe('<div hidden><span style="display:contents">Old · copy</span></div>', false, "UI-292")).status).toBe("pass");
});

test("UI-293 expects relevant actions inside an empty collection and keeps active filters recoverable", async () => {
  const page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-293")!;
  const scope = page.locator("body");
  const inspect = async (html: string) => {
    await page.setContent(html);
    return probe.run({ page, scope, mode: "fixture" });
  };
  try {
    const empty = `<main><header><button>Add</button></header><section><input type="search"><p>No saved projects yet. Add one.</p></section></main>`;
    expect((await inspect(empty)).status).toBe("fail");
    const collection = "<div><h2>No projects yet.</h2><button>Create project</button></div>";
    for (const region of ["section", "header", "nav", "aside"]) for (const value of ["", "active"]) {
      const other = `<${region}><input type="search" value="${value}"></${region}>`;
      expect((await inspect(`<main>${other}${collection}</main>`)).status).toBe("pass");
      expect((await inspect(`<main>${other}<input type="search">${collection}</main>`)).status).toBe("fail");
    }
    expect((await inspect(`<main><input type="search" hidden value="active">${collection}</main>`)).status).toBe("pass");
    const toolbar = '<section><div role="toolbar"><button>Clear filters</button></div><h2>No results found</h2></section>';
    expect((await inspect(toolbar)).status).toBe("pass");
    for (const invalid of [
      toolbar.replace("Clear filters", "Reset password"),
      toolbar.replace("<button>", "<button disabled>"),
      toolbar.replace("<section>", "<section><header>").replace("</div>", "</div></header>"),
      toolbar.replace("<section>", "<main>").replace("</div>", "</div><section>").replace("</section>", "</section></main>"),
      toolbar.replace("No results found", "No saved items yet"),
    ]) expect((await inspect(invalid)).status).toBe("fail");
    const filtered = '<section><input type="search"><h2>No matching projects found</h2><button>Clear filters</button></section>';
    expect((await inspect(filtered)).status).toBe("pass");
    expect((await inspect(filtered.replace("<button>", "<button disabled>"))).status).toBe("fail");
    expect((await inspect("<section><h2>No saved projects yet</h2><button>Create project</button></section>")).status).toBe("pass");
    for (const message of ["Nothing here yet", "Your library is empty", "No projects yet."]) {
      expect((await inspect(`<section><h2>${message}</h2></section>`)).status).toBe("fail");
      expect((await inspect(`<section><h2>${message}</h2><button>Create project</button></section>`)).status).toBe("pass");
      expect((await inspect(`<section><h2>${message}</h2><button disabled>Create project</button></section>`)).status).toBe("fail");
    }
    expect((await inspect('<section><h2>No matching sounds</h2><button>Help</button></section>')).status).toBe("fail");
    expect((await inspect('<section><p>No matching files</p><button aria-label="Reset filters"></button></section>')).status).toBe("pass");
    for (const [notice, type, action] of [
      ["No saved projects yet", "button", 'value="Create project"'],
      ["No saved projects yet", "submit", 'value="Import project"'],
      ["No matching files", "reset", 'value="Reset filters"'],
      ["No saved projects yet", "image", 'alt="Add project"'],
    ]) {
      const view = `<section><h2>${notice}</h2><input type="${type}" ${action}></section>`;
      expect((await inspect(view)).status).toBe("pass");
      expect((await inspect(view.replace("<input", "<input disabled"))).status).toBe("fail");
    }
    for (const field of ["<select><option>Open</option></select>", "<input type=checkbox checked>"]) {
      const result = `<section>${field}<h2>No projects found</h2><button>Clear filters</button></section>`;
      expect((await inspect(result)).status).toBe("pass");
      expect((await inspect(result.replace("Clear filters", "Reset password"))).status).toBe("fail");
      expect((await inspect(result.replace("<button>", "<button disabled>"))).status).toBe("fail");
      expect((await inspect(result.replace("No projects found", "No projects yet"))).status).toBe("fail");
    }
    for (const graphic of [
      '<img src="data:," alt="Create project">',
      '<svg width="24" height="24"><title>Create project</title><circle r="8"/></svg>',
      '<span role="img" aria-label="Create project">+</span>',
    ]) {
      const panel = `<section><h2>No projects yet.</h2><button>${graphic}</button></section>`;
      expect((await inspect(panel)).status).toBe("pass");
      for (const invalid of [
        panel.replace("<button>", '<button aria-label="Help">'),
        panel.replace("<button>", "<button disabled>"),
        panel.replace("<button>", '<button><span aria-hidden="true">').replace("</button>", "</span></button>"),
      ]) expect((await inspect(invalid)).status).toBe("fail");
    }
    const members = "<section><h2>No members yet</h2><button>Invite people</button></section>";
    expect((await inspect(members)).status).toBe("pass");
    expect((await inspect(members.replace("<button>", "<button disabled>"))).status).toBe("fail");
    expect((await inspect(members.replace("No members yet", "No matching members"))).status).toBe("fail");
    const nested = "<main><div><div><h2>No projects yet.</h2></div><button>Create project</button></div></main>";
    expect((await inspect(nested)).status).toBe("pass");
    expect((await inspect(nested.replace("<button>", "<header><button>").replace("</button>", "</button></header>"))).status).toBe("fail");
    expect((await inspect("<p>No projects yet.</p>")).status).toBe("fail");
    expect((await inspect("<p>No changes yet.</p>")).status).toBe("not-applicable");
  } finally {
    await page.close();
  }
});

test("UI-293 accepts a local editable composer whose Send enables after typing", async () => {
  const page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-293")!;
  try {
    await page.setContent(`<main><section><p>No messages yet.</p><form><textarea aria-label="Message"></textarea><button type="submit" disabled>Send</button></form></section></main>`);
    expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status).toBe("pass");
    await page.setContent(`<main><section><p>No messages yet.</p><button disabled>Send</button></section></main>`);
    expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status).toBe("fail");
    await page.setContent(`<main><section><p>No messages yet.</p><form><textarea aria-label="Message"></textarea><button type="submit" disabled>Send</button></form></section><section><p>No projects yet.</p></section></main>`);
    expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-167 keeps announced internal navigation in the same tab but allows external reference documents", async () => {
  const probe = allProbes.find((probe) => probe.id === "UI-167")!;
  const page = await browser.newPage();
  try {
    await page.route("https://example.org/**", (route) => route.fulfill({ contentType: "text/html", body: "<nav></nav>" }));
    await page.goto("https://example.org/");
    for (const [href, expected] of [["/help","fail"],["https://other.example/help","pass"],["/manual.pdf","pass"]] as const) {
      await page.setContent(`<nav><a target="_blank" href="${href}">Open in new tab</a></nav>`);
      expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status).toBe(expected);
    }
  } finally { await page.close(); }
});

test("UI-046 needs actual label pressure or a matched large menu in another state", async () => {
  const menu = (width: number, choices: string[], label = "Scope") => `<select aria-label="${label}" id="scope" style="width:${width}px">${choices.map((name) => `<option>${name}</option>`).join("")}</select>`;
  const long = ["All sources", "Connected device", "Imported files and snapshots"];
  expect((await runProbe(menu(200, long), false, "UI-046")).status).toBe("pass");
  expect((await runProbe(menu(600, long), false, "UI-046")).status).toBe("fail");
  expect((await runProbe(menu(42, ["On", "Off"]), false, "UI-046")).status).toBe("fail");
  const probe = allProbes.find((probe) => probe.id === "UI-046")!;
  const page = await browser.newPage();
  try {
    const scope = page.locator("body");
    await page.route("https://example.org/**", (route) => route.fulfill({ contentType: "text/html", body: "<main></main>" }));
    await page.goto("https://example.org/overview");
    await page.setContent(menu(200, ["One", "Two", "Three", "Four", "Five"]));
    const peer = await scope.evaluate(observeControls);
    for (const label of ["Scope", "Channel"]) {
      await page.setContent(menu(200, ["One", "Two"], label));
      expect((await probe.run({ page, scope, mode: "fixture" })).status).toBe("fail");
      expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe(label === "Scope" ? "pass" : "fail");
    }
    await page.goto("https://example.org/inbox");
    await page.setContent(menu(200, ["One", "Two"]));
    expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe("fail");
  } finally { await page.close(); }
});

test("UI-290 compares the same switcher across views without treating normal content changes as jumps", async () => {
  const tab = (second: boolean, space: number) => `<nav role="tablist" style="padding-bottom:${space}px">
    <button role="tab" aria-selected="${!second}">Schedule</button><button role="tab" aria-selected="${second}">Inbox</button></nav>`;
  const page = await browser.newPage();
  const probe = allProbes.find((probe) => probe.id === "UI-290")!;
  try {
    const scope = page.locator("nav");
    await page.route("https://example.org/**", (route) => route.fulfill({ contentType: "text/html", body: "<main></main>" }));
    await page.goto("https://example.org/overview");
    await page.setContent(tab(false, 4));
    const peer = await scope.evaluate(observeControls);
    expect(peer.bars).toHaveLength(1);
    await page.goto("https://example.org/inbox");
    for (const second of [true, false]) for (const space of [4, 8]) {
      await page.setContent(tab(second, space) + "<main>Messages</main>");
      expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe(space === 4 ? "pass" : "fail");
    }
    const body = page.locator("body");
    for (const [top, bottom] of [["header", "footer"], ["div", "div"]]) {
      const pair = (gap: number) => `<${top}>${tab(false, 4)}</${top}><${bottom}>${tab(false, gap)}</${bottom}>`;
      await page.setContent(pair(20));
      const repeated = await body.evaluate(observeControls);
      expect(repeated.bars).toHaveLength(2);
      for (const gap of [20, 24]) {
        await page.setContent(pair(gap));
        const result = await probe.run({ page, scope: body, mode: "fixture", peers: [repeated] });
        expect(result.status).toBe(gap === 20 ? "pass" : "fail");
      }
    }
  } finally { await page.close(); }
});

test("UI-290 distinguishes scrolling to the active tab from layout movement", async () => {
  const page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-290")!;
  try {
    const scope = page.locator("body");
    for (const nested of [false, true]) {
      const tabs = (second: boolean, gap: number) => {
        const strip = `<div style="display:flex;width:max-content;margin-left:${gap}px">
          <button role="tab" aria-selected="${!second}" style="width:120px">Schedule</button>
          <button role="tab" aria-selected="${second}" style="width:120px">Inbox</button></div>`;
        const overflow = 'style="width:150px;overflow:auto"';
        return nested ? `<nav><div ${overflow}>${strip}</div></nav>` : `<nav ${overflow}>${strip}</nav>`;
      };
      await page.setContent(tabs(false, 0));
      const peer = await scope.evaluate(observeControls);
      expect(peer.bars).toHaveLength(1);
      for (const gap of [0, 6]) {
        await page.setContent(tabs(true, gap));
        const distance = await page.locator(nested ? "nav > div" : "nav").evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
          return node.scrollLeft;
        });
        expect(distance).toBeGreaterThan(0);
        const result = await probe.run({ page, scope, mode: "fixture", peers: [peer] });
        expect(result.status).toBe(gap ? "fail" : "pass");
      }
    }
  } finally { await page.close(); }
});

test("UI-290 distinguishes page and panel scrolling from moving fixed, sticky or in-flow navigation", async () => {
  const page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-290")!;
  const scope = page.locator("body");
  try {
    for (const position of ["fixed", "sticky", "static"]) {
      for (const nested of [false, true]) {
        const tabs = '<nav role="tablist"><button role="tab" aria-selected="true">Schedule</button><button role="tab">Inbox</button></nav>';
        const header = nested ? `<header style="position:${position};top:0">${tabs}</header>`
          : tabs.replace("<nav", `<nav style="position:${position};top:0;width:100%"`);
        await page.setContent(`<!doctype html><style>body{margin:0}</style>
          <div id="frame" style="${nested ? "height:300px;overflow:auto" : ""}">
          <div style="height:24px"></div>${header}<div style="height:1800px"></div></div>`);
        const scrolled = await page.evaluate((nested) => {
          window.scrollTo(0, 0);
          const frame = nested ? document.getElementById("frame")! : document.scrollingElement!;
          frame.scrollTop = 0;
          return frame.scrollTop;
        }, nested);
        expect(scrolled).toBe(0);
        const peer = await scope.evaluate(observeControls);
        expect(peer.bars).toHaveLength(1);
        const distance = await page.evaluate((nested) => {
          const frame = nested ? document.getElementById("frame")! : document.scrollingElement!;
          frame.scrollTop = 100;
          return frame.scrollTop;
        }, nested);
        expect(distance).toBe(100);
        const check = () => probe.run({ page, scope, mode: "fixture", peers: [peer] });
        expect((await check()).status).toBe("pass");
        await page.locator("nav").evaluate((nav) => { nav.style.transform = "translateY(8px)"; });
        expect((await check()).status).toBe("fail");
      }
    }
  } finally { await page.close(); }
});

test("UI-077 catches doubled end edges on a segmented radiogroup but keeps clean segments", async () => {
  const track = (selectedStyle: string) => `<!doctype html><style>
    [role=radiogroup] { display:flex; gap:0; padding:1px; box-shadow:inset 0 0 0 1px #8892a0; }
    [role=radio] { padding:8px 12px; border:0; background:#fff; }
  </style><div role="radiogroup" aria-label="Billing period">
    <button type="button" role="radio" aria-checked="true" style="${selectedStyle}">Monthly</button>
    <button type="button" role="radio" aria-checked="false">Annual</button>
  </div>`;
  expect((await runProbe(track("box-shadow:inset 0 0 0 1px #1769aa, 0 1px 2px rgb(0 0 0 / .2)"), false, "UI-077")).status).toBe("fail");
  expect(await runProbe(track("background:#e8f1ff"), false, "UI-077")).toEqual({ status: "pass" });
});

test("UI-077 leaves a legitimate tab focus ring alone", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-077")!;
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><style>
      [role=tablist] { display:flex; }
      [role=tab][aria-selected=true] { border:0; border-bottom:2px solid #1769aa; }
      [role=tab]:focus-visible { outline:2px solid #1769aa; box-shadow:0 0 0 3px rgb(23 105 170 / .25); }
    </style><nav role="tablist"><button role="tab" aria-selected="true">Overview</button><button role="tab" aria-selected="false">Details</button></nav>`);
    await page.locator('[role=tab][aria-selected=true]').focus();
    expect(await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).toEqual({ status: "pass" });
  } finally {
    await page.close();
  }
});

test("UI-077 catches doubled edges on selected navigation links and tabs, but ignores large intentional padding", async () => {
  const control = (tag: "nav" | "div", option: string, role = "") => `<!doctype html><style>
    ${tag}[data-track] { display:flex; padding:1px; box-shadow:inset 0 0 0 1px #8892a0; }
    ${option} { padding:8px 12px; border:0; background:#fff; }
  </style><${tag} data-track ${role ? `role="${role}"` : ""} aria-label="Workspace">
    <${option} ${tag === "nav" ? 'href="/overview" aria-current="page"' : 'role="tab" aria-selected="true"'} style="box-shadow:inset 0 0 0 1px #1769aa">Overview</${option}>
    <${option} ${tag === "nav" ? 'href="/settings"' : 'role="tab" aria-selected="false"'}>Settings</${option}>
  </${tag}>`;
  expect((await runProbe(control("nav", "a"), false, "UI-077")).status).toBe("fail");
  expect((await runProbe(control("div", "button", "tablist"), false, "UI-077")).status).toBe("fail");
  const padded = control("nav", "a").replace("padding:1px", "padding:30px");
  expect(await runProbe(padded, false, "UI-077")).toEqual({ status: "pass" });
  const underline = control("div", "button", "tablist").replace("inset 0 0 0 1px", "inset 0 -2px 0 0");
  expect(await runProbe(underline, false, "UI-077")).toEqual({ status: "pass" });
  expect((await runProbe(control("nav", "a").replace("<nav", '<nav style="visibility:hidden"'), false, "UI-077")).status).toBe("not-applicable");
  const transparentBorder = `<!doctype html><style>
    nav { display:flex; padding:1px; border:1px solid transparent; }
    a { padding:8px 12px; box-shadow:inset 0 0 0 1px #1769aa; }
  </style><nav aria-label="Workspace"><a href="/overview" aria-current="page">Overview</a><a href="/settings">Settings</a></nav>`;
  expect(await runProbe(transparentBorder, false, "UI-077")).toEqual({ status: "pass" });
});

test("UI-290 warns on named radio-only navigation but leaves forms, tabs and linked navigation alone", async () => {
  const radio = `<div role="radiogroup" aria-label="Workspace"><button role="radio" aria-checked="true">Overview</button><button role="radio" aria-checked="false">Settings</button></div>`;
  expect((await runProbe(`<nav aria-label="Workspace navigation">${radio}</nav>`, false, "UI-290")).status).toBe("fail");
  expect((await runProbe(`<form aria-label="Workspace settings">${radio}</form>`, false, "UI-290")).status).toBe("not-applicable");
  expect((await runProbe(`<nav role="tablist" aria-label="Workspace"><button role="tab" aria-selected="true">Overview</button><button role="tab" aria-selected="false">Settings</button></nav>`, false, "UI-290")).status).toBe("pass");
  expect((await runProbe(`<nav aria-label="Workspace navigation"><a href="/overview">Overview</a>${radio}</nav>`, false, "UI-290")).status).toBe("pass");
  expect((await runProbe(`<nav aria-label="Workspace navigation"><form>${radio}</form></nav>`, false, "UI-290")).status).toBe("pass");
});

test("UI-290 warns on radio-only navigation while still checking geometry across views", async () => {
  const navigation = (secondary: boolean, offset: number) => `<nav aria-label="Workspace" style="display:flex;align-items:center;height:44px">
    <div role="radiogroup" style="transform:translateY(${offset}px)"><button role="radio" aria-checked="${!secondary}">Overview</button><button role="radio" aria-checked="${secondary}">Controls</button></div>
    ${secondary ? '<div role="radiogroup" aria-label="Mode"><button role="radio" aria-checked="true">Manual</button><button role="radio" aria-checked="false">Automatic</button></div>' : ''}</nav>`;
  const page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-290")!;
  try {
    const scope = page.locator("body");
    await page.setContent(navigation(false, 0));
    const peer = await scope.evaluate(observeControls);
    await page.setContent(navigation(true, 0));
    expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe("fail");
    for (const selected of [false, true]) {
      await page.setContent('<div style="height:80px"></div>' + navigation(selected, 0));
      expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe("fail");
    }
    await page.setContent(navigation(true, 20));
    expect((await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status).toBe("fail");
  } finally { await page.close(); }
});

test("UI-291 finds stacked search and toggle controls with unused space in the same collection", async () => {
  const filter = (width: number, inline: boolean) => `<main style="width:${width}px">
    <section style="display:${inline ? "flex" : "block"};width:fit-content">
      <input style="display:block;width:225px" type="search"><label><input type="checkbox">Pinned only</label>
      <p>No saved documents yet.</p></section></main>`;
  expect((await runProbe(filter(1080, false), false, "UI-291")).status).toBe("fail");
  const related = '<label><input type="checkbox">Pinned only</label>';
  for (const item of [
    '<ul style="padding:0"><li><label><input type="checkbox">First document</label></li></ul>',
    '<article><input type="checkbox" aria-label="Select first document"></article>',
    '<div role="option"><input type="checkbox" aria-label="Pinned only"></div>',
    '<fieldset><label><input type="checkbox">First document</label></fieldset>',
    '<div role="row"><input type="checkbox" aria-label="Select first document"></div>',
    '<div role="listitem"><button role="switch">Available</button></div>',
    '<label><input type="checkbox">First document</label><label><input type="checkbox">Second document</label>',
  ]) {
    const results = filter(1080, false).replace(related, item);
    expect((await runProbe(results, false, "UI-291")).status).not.toBe("fail");
  }
  const filters = filter(1080, false).replace(related, '<div role="search"><label><input type="checkbox">Archived</label></div>');
  expect((await runProbe(filters, false, "UI-291")).status).toBe("fail");
  const columns = (width: number) => filter(1080, false)
    .replace("<section", `<div style="display:grid;grid-template-columns:${width}px 1fr"><section`)
    .replace("</main>", "<article>Selected document</article></div></main>");
  expect((await runProbe(columns(320), false, "UI-291")).status).not.toBe("fail");
  expect((await runProbe(columns(690), false, "UI-291")).status).toBe("fail");
  for (const html of [filter(320, false), filter(1080, true)])
    expect((await runProbe(html, false, "UI-291")).status).not.toBe("fail");
});

test("UI-294 distinguishes contextual help from support actions and requires a named, visible cue", async () => {
  for (const markup of [
    '<button>FX order help</button><button>Add order to sound</button>',
    '<button aria-label="Help with invoices"><span hidden>?</span></button>',
    '<button aria-label="Help with invoices"><span style="opacity:0">?</span></button>',
    '<span role="button" tabindex="0">Export help</span>',
    '<button title="Help with invoices"><svg width="12" height="12"></svg></button>',
    '<button aria-label="Export help"><svg style="display:none"><text>?</text></svg></button>',
    '<button>?</button>',
    '<button aria-label="Help">?</button>',
  ]) expect((await runProbe(markup, false, "UI-294")).status).toBe("fail");
  for (const markup of [
    '<button aria-label="How effect order works"><span aria-hidden="true">?</span></button>',
    '<button aria-label="Help with invoices"><svg width="16" height="16"><text y="12">?</text></svg></button>',
    '<span id="topic">Export help</span><button aria-labelledby="topic">?</button>',
    '<button title="Export help"><span aria-hidden="true">?</span></button>',
    '<style>button::before{content:"?"}</style><button>Sorting help</button>',
  ]) expect((await runProbe(markup, false, "UI-294")).status).toBe("pass");
  const unrelated = '<nav><a href="/help">Help</a></nav><button>Contact support</button><button>Get help</button><button>Need help?</button><button hidden>Export help</button>';
  expect((await runProbe(unrelated, false, "UI-294")).status).toBe("not-applicable");
});

/** Runs one probe on a page set as content, at a given viewport and motion preference. */
async function measure(
  id: string,
  html: string,
  options: { width?: number; height?: number; reducedMotion?: "reduce" } = {},
) {
  const page = await browser.newPage({
    viewport: { width: options.width ?? 1280, height: options.height ?? 900 },
    reducedMotion: options.reducedMotion,
  });
  try {
    await page.setContent(`<!doctype html><html lang="en"><title>Page</title>${html}</html>`);
    const [probe] = selectProbes(id);
    return await probe!.run({ page, scope: page.locator("body"), mode: "fixture" });
  } finally {
    await page.close();
  }
}

// UI-296 is about a page that scrolls sideways only while something moves. Each page below moves something near an edge.
const chevron = `<svg class="turn" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor"/></svg>`;
const disclosure = (style = "", { before = "", after = "", script = "" } = {}) => `<style>
  body { margin: 0; font: 16px/20px sans-serif }
  .row { display: flex; width: 100%; justify-content: space-between; border: 0; padding: 12px 0 }
  .turn { width: 20px; height: 20px; flex: none; transition: transform 200ms }
  [aria-expanded=true] .turn { transform: rotate(180deg) }
  ${style}</style>
${before}<button type="button" class="row" aria-expanded="false" aria-controls="panel">Shipping ${chevron}</button>
<div id="panel" hidden>Orders ship in two days.</div>${after}
<script>
  const button = document.querySelector(".row");
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") !== "true";
    const apply = () => {
      button.setAttribute("aria-expanded", String(open));
      document.getElementById("panel").hidden = !open;
      ${script}
    };
    apply();
  });
</script>`;

test("UI-296 fails an icon that pokes past the page while it turns", async () => {
  const onPage = await measure("UI-296", disclosure());
  expect(onPage).toMatchObject({ status: "fail", findings: [{ element: "svg.turn" }] });
});

test("UI-296 fails an icon that pokes past a scrolling panel, and one in a native disclosure", async () => {
  const inPanel = await measure(
    "UI-296",
    disclosure(".side { width: 300px; height: 400px; overflow-y: auto }", { before: `<div class="side">`, after: `</div>` }),
  );
  expect(inPanel.status === "fail" && inPanel.findings[0]!.message).toContain("<div.side> scrolls sideways");
  const native = await measure(
    "UI-296",
    `<style>body { margin: 0 } summary { display: flex; justify-content: space-between }
      .turn { width: 20px; height: 20px; transition: rotate 150ms } [open] .turn { rotate: 180deg }</style>
    <details><summary>Returns ${chevron}</summary>Send it back within 30 days.</details>`,
  );
  expect(native.status).toBe("fail");
});

test("UI-296 catches a turn that starts a moment after the click, and one driven by the Web Animations API", async () => {
  const late = disclosure().replace("apply();\n  });", "setTimeout(apply, 60);\n  });");
  expect(late).toContain("setTimeout(apply, 60)");
  expect((await measure("UI-296", late)).status).toBe("fail");
  const scripted = disclosure(".turn { transition: none }", {
    script: `button.querySelector("svg").animate([{ transform: "rotate(0)" }, { transform: "rotate(180deg)" }], 120);`,
  });
  expect((await measure("UI-296", scripted)).status).toBe("fail");
});

test("UI-296 passes a turn that stays inside its box", async () => {
  // The drawing turns inside the icon, or the row leaves room for the corners.
  const inside = `.turn { transition: none; transform: none !important } .turn path { transform-origin: 10px 10px; transition: transform 200ms }
    [aria-expanded=true] .turn path { transform: rotate(180deg) }`;
  expect(await measure("UI-296", disclosure(inside))).toEqual({ status: "pass" });
  expect(await measure("UI-296", disclosure(".row { padding-inline: 16px }"))).toEqual({ status: "pass" });
});

test("UI-296 passes a page that drops the turn under reduced motion, and fails it without the preference", async () => {
  const page = disclosure("@media (prefers-reduced-motion: reduce) { .turn { transition: none } }");
  expect(await measure("UI-296", page, { reducedMotion: "reduce" })).toEqual({ status: "pass" });
  expect((await measure("UI-296", page)).status).toBe("fail");
});

test("UI-296 passes a turn that an ancestor clips", async () => {
  const clipped = (overflow: string) =>
    disclosure(`.card { overflow: ${overflow} }`, { before: `<div class="card">`, after: `</div>` });
  expect(await measure("UI-296", clipped("hidden"))).toEqual({ status: "pass" });
  expect(await measure("UI-296", clipped("clip"))).toEqual({ status: "pass" });
});

test("UI-296 passes a turn on a page that can't scroll sideways", async () => {
  expect(await measure("UI-296", disclosure("body { overflow-x: hidden }"))).toEqual({ status: "pass" });
});

test("UI-296 leaves overflow that is there at rest to the rules that measure it", async () => {
  const wideTable = disclosure(".table { width: 400px; overflow-x: auto } .row { width: 700px }", {
    before: `<div class="table">`,
    after: `</div>`,
  });
  expect(await measure("UI-296", wideTable)).toEqual({ status: "pass" });
  const widePanel = disclosure("#panel { width: 2000px }");
  expect(await measure("UI-296", widePanel)).toEqual({ status: "pass" });
});

test("UI-296 passes a carousel that slides inside its frame and a toast that slides in over the page", async () => {
  const carousel = disclosure(
    `.row { padding-inline: 16px } .frame { overflow: hidden } .track { display: flex; transition: transform 300ms } .track div { flex: 0 0 100% }
     [aria-expanded=true] ~ .frame .track { transform: translateX(-100%) }`,
    { after: `<div class="frame"><div class="track"><div>One</div><div>Two</div></div></div>` },
  );
  expect(await measure("UI-296", carousel)).toEqual({ status: "pass" });
  const toast = disclosure(
    `.row { padding-inline: 16px } .toast { position: fixed; right: 0; bottom: 0; width: 200px; transform: translateX(100%); transition: transform 200ms }
     [aria-expanded=true] ~ .toast { transform: none }`,
    { after: `<div class="toast">Saved</div>` },
  );
  expect(await measure("UI-296", toast)).toEqual({ status: "pass" });
});

test("UI-296 measures one turn of an endless spinner and leaves it running", async () => {
  const spinner = (padding: number) => `<style>body { margin: 0 } @keyframes turn { to { transform: rotate(1turn) } }
    .bar { display: flex; justify-content: flex-end; padding: 8px ${padding}px 8px 0 } .spin { width: 24px; height: 24px; animation: turn 1s linear infinite }</style>
    <div class="bar"><div class="spin"></div></div>`;
  expect((await measure("UI-296", spinner(0))).status).toBe("fail");
  expect(await measure("UI-296", spinner(8))).toEqual({ status: "pass" });
  expect((await measure("UI-296", `<h1>About</h1><button>Save</button>`)).status).toBe("not-applicable");
});

// UI-297 is about the frame of a page that a script moved and nobody can move back. `move` runs after the page renders.
const frame = (content: string, { style = "", move = "document.querySelector('.region').scrollTop = 14", outside = "" } = {}) => `<style>
  * { box-sizing: border-box } html, body { height: 100%; margin: 0; font: 16px/24px sans-serif }
  .frame { height: 100%; display: grid; grid-template-rows: 48px minmax(0, 1fr) }
  .region { overflow: hidden; position: relative } .fill { height: calc(100% + 14px) } h1 { margin: 0; font-size: 24px; line-height: 32px }
  ${style}</style>
<div class="frame"><header>Workspace ${outside}</header><main class="region">${content}</main></div>
<script>${move}</script>`;
const orders = `<div class="fill"><h1>Orders</h1><p>Sixty orders this week.</p></div>`;

test("UI-297 fails a hidden frame that a script scrolled, down or sideways, and names what it cut", async () => {
  const down = await measure("UI-297", frame(orders));
  expect(down.status === "fail" && down.findings[0]!.message).toMatch(/scrolled 14px down, which cuts \d+px off "Orders"/);
  // Focus in a drawer parked off the end edge moves the frame sideways.
  const sideways = await measure(
    "UI-297",
    frame(`<h1>Orders</h1><aside><button>Filter</button></aside>`, {
      style: "aside { position: absolute; top: 60px; left: 100%; width: 240px }",
      move: "document.querySelector('aside button').focus()",
    }),
  );
  expect(sideways.status === "fail" && sideways.findings[0]!.message).toContain("sideways");
});

test("UI-297 fails a page that hides its own overflow and scrolled its top bar away", async () => {
  const html = `<style>html, body { height: 100%; margin: 0 } body { overflow: hidden } header { height: 48px; line-height: 24px } main { height: calc(100% - 20px) }</style>
    <header>Workspace</header><main>Orders</main><script>document.scrollingElement.scrollTop = 28</script>`;
  const result = await measure("UI-297", html);
  expect(result).toMatchObject({ status: "fail", findings: [{ element: "html" }] });
  // The same offset under an open modal, menu or drawer is a scroll lock, which ends when the layer closes.
  for (const layer of [
    `<div role="dialog" aria-modal="true" style="position:fixed;inset:100px">Delete this order?</div>`,
    `<ul role="menu" style="position:fixed;top:60px"><li role="menuitem">Rename</li></ul>`,
    `<button aria-expanded="true" style="position:fixed;top:60px">Menu</button>`,
  ])
    expect(await measure("UI-297", html.replace("<header>", `${layer}<header>`))).toEqual({ status: "pass" });
});

test("UI-297 passes frames that clip, that people can scroll, or that lost only blank space", async () => {
  expect(await measure("UI-297", frame(orders, { style: ".region { overflow: clip }" }))).toEqual({ status: "pass" });
  expect((await measure("UI-297", frame(orders, { style: ".region { overflow: auto }" }))).status).not.toBe("fail");
  expect(await measure("UI-297", frame(orders, { style: ".fill { padding-top: 24px }" }))).toEqual({ status: "pass" });
  expect(await measure("UI-297", frame(orders, { move: "" }))).toEqual({ status: "pass" });
  // Rows scrolled out of a panel inside the frame are that panel's business.
  const panel = `<div class="panel"><ul></ul></div><footer></footer>`;
  const style = ".region { padding-top: 14px } .panel { height: calc(100% - 14px); overflow: auto } ul { margin: 0; padding: 0 } footer { height: 14px } li { height: 24px }";
  const move = `for (let i = 0; i < 90; i++) document.querySelector("ul").append(Object.assign(document.createElement("li"), { textContent: "Order " + i }));
    document.querySelector(".panel").scrollTop = 605; document.querySelector(".region").scrollTop = 14;`;
  expect(await measure("UI-297", frame(panel, { style, move }))).toEqual({ status: "pass" });
});

test("UI-297 passes regions that a script pages on purpose", async () => {
  const slides = (width: string, count: number) =>
    `<div class="track">${Array.from({ length: count }, (_, i) => `<section><h2>Plan ${i + 1}</h2></section>`).join("")}</div>`
    + `<style>.track { display: flex; height: 100% } section { flex: 0 0 ${width} }</style>`;
  const sideways = (left: string) => `document.querySelector(".region").scrollLeft = ${left}`;
  // Whole slides, then cards of which three and a half fit.
  expect(await measure("UI-297", frame(slides("100%", 3), { move: sideways("innerWidth") }))).toEqual({ status: "pass" });
  expect(await measure("UI-297", frame(slides("30%", 4), { move: sideways("9999") }))).toEqual({ status: "pass" });
  // A list drawn a window at a time, moved by its own wheel handler.
  expect(await measure("UI-297", frame(orders, { style: ".fill { height: 6000px }" }))).toEqual({ status: "pass" });
  // A pager whose last page is short, with its buttons outside the region it moves.
  const short = { style: ".fill { height: 120% }", move: "document.querySelector('.region').scrollTop = 9999" };
  const controls = `<nav class="pages"><button>Previous</button><button>Next</button></nav>`;
  const paged = frame(orders, short).replace(`</main>`, `</main>${controls}`);
  expect(await measure("UI-297", paged)).toEqual({ status: "pass" });
  expect((await measure("UI-297", frame(orders, short))).status).toBe("fail");
  const customScrollbar = frame(orders).replace(`</main>`, `<div role="scrollbar" aria-valuenow="50"></div></main>`);
  expect(await measure("UI-297", customScrollbar)).toEqual({ status: "pass" });
  expect(await measure("UI-297", frame(orders, { style: ".region { scroll-snap-type: y mandatory }" }))).toEqual({ status: "pass" });
});

test("UI-297 leaves text fields, tab strips and the tail of a log alone", async () => {
  const fields = `<style>textarea { width: 700px; height: 600px; overflow: hidden } input { width: 200px }
    .tabs, .log { overflow: hidden; width: 300px; white-space: nowrap } .log { height: 60px; line-height: 20px }</style>
    <label>Notes <textarea>${"A line of notes.\n".repeat(40)}</textarea></label>
    <label>Title <input value="${"A long title ".repeat(20)}"></label>
    <div class="tabs">${"<button>Section</button> ".repeat(12)}</div>
    <div class="log">One<br>Two<br>Three<br>Four</div>
    <script>document.querySelector("textarea").scrollTop = 200; document.querySelector("input").scrollLeft = 90;
      document.querySelector(".tabs").scrollLeft = 70; document.querySelector(".log").scrollTop = 20;</script>`;
  expect((await measure("UI-297", fields)).status).toBe("not-applicable");
});

test("UI-297 judges a region inside the open dialog, and not the page behind it", async () => {
  const dialog = `<dialog><div class="region"><div class="fill"><h1>Export</h1><p>Choose a format.</p></div></div></dialog>`;
  const html = `<style>.region { height: 600px; width: 700px; overflow: hidden } .fill { height: 614px } h1 { margin: 0 }</style>${dialog}
    <script>document.querySelector("dialog").showModal(); document.querySelector("dialog .region").scrollTop = 14</script>`;
  expect((await measure("UI-297", html)).status).toBe("fail");
  const behind = frame(orders).replace(`</main></div>`, `</main></div><dialog>Delete this order?</dialog><script>document.querySelector("dialog").showModal()</script>`);
  expect(await measure("UI-297", behind)).toEqual({ status: "pass" });
});

// UI-275 also covers a sentence that gets two or three words a line because a badge and a button took its row.
// Monospace text and fixed boxes keep the wrapping the same on every platform.
const notice = (children: string, style = "") => `<style>
  body { margin: 0; font: 16px/20px monospace } p { margin: 0 }
  .notice { display: flex; gap: 12px; align-items: center; width: 343px } .notice > * { flex: none } .notice > .text { flex: 1; min-width: 0 }
  ${style}</style><div class="notice">${children}</div>`;
const sentence = "Your card on file expires at the end of this month.";
const chip = `<span style="width:70px">Action</span>`;
const update = `<button style="width:120px">Update card</button>`;

test("UI-275 fails a sentence squeezed to a few words a line between a badge and a button", async () => {
  const result = await measure("UI-275", notice(`${chip}<p class="text">${sentence}</p>${update}`));
  expect(result.status === "fail" && result.findings[0]!.message).toContain("of the row it shares with a button");
  // The sentence can sit in a wrapper under its heading.
  const wrapped = notice(`${chip}<div class="text"><strong>Card</strong><p>${sentence}</p></div>${update}`);
  expect((await measure("UI-275", wrapped)).status).toBe("fail");
});

test("UI-275 passes the same notice once it stacks or has room", async () => {
  const children = `${chip}<p class="text">${sentence}</p>${update}`;
  expect(await measure("UI-275", notice(children, ".notice { flex-direction: column; align-items: flex-start }"))).toEqual({ status: "pass" });
  expect(await measure("UI-275", notice(children, ".notice { width: 700px }"))).toEqual({ status: "pass" });
  // The sentence takes a line of its own and the button drops below it.
  expect(await measure("UI-275", notice(children, ".notice { flex-wrap: wrap } .notice > .text { flex: 1 0 200px }"))).toEqual({ status: "pass" });
});

test("UI-275 passes narrow text that stacking would not help", async () => {
  const text = `<p class="text">${sentence}</p>`;
  const pages = {
    "a person, a message and an action": notice(`<img alt="" style="width:40px;height:40px">${text}<button style="width:80px">Reply</button>`),
    "a setting and its switch": notice(`${text}<button role="switch" aria-checked="true" style="width:44px">On</button>`),
    "a picture beside its caption": notice(`<img alt="" style="width:200px;height:120px">${text}`),
    "a picture, a caption and a link": notice(`<img alt="" style="width:160px;height:120px">${text}<a href="#open" style="width:50px">Open</a>`),
    "columns of text": notice(`<p style="width:110px">${sentence}</p><p style="width:110px">${sentence}</p>${`<p style="width:99px">${sentence}</p>`}`),
    "a table row": `<style>body { font: 16px/20px monospace }</style><table style="width:700px"><tr><td>Card</td><td style="width:110px">${sentence}</td><td><button>Update</button></td></tr></table>`,
    "a choice whose label is a sentence": notice(`<button style="width:110px;font:inherit"><p>${sentence}</p></button>${update}`),
    "a narrow card with no neighbor": `<style>body { font: 16px/20px monospace }</style><p style="width:110px">${sentence}</p><button>Update</button>`,
  };
  for (const [name, html] of Object.entries(pages))
    expect({ name, status: (await measure("UI-275", html)).status }).toEqual({ name, status: "pass" });
});

// UI-145 also covers a video's poster. The page is served by a route, because the probe reloads it.
async function measurePoster(attributes: string) {
  const picture = Buffer.from(await Bun.file(new URL("../../fixtures/pages/UI-145/lake.jpg", import.meta.url)).arrayBuffer());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.route("http://posters.test/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/lake.jpg") return route.fulfill({ contentType: "image/jpeg", body: picture });
      if (path === "/missing.jpg") return route.fulfill({ status: 404, body: "" });
      // Any other address gets the page itself, as a single-page application's server does.
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Tour</title><main><article><video controls preload="none" ${attributes}></video><p>See it in two minutes.</p></article></main>`,
      });
    });
    await page.goto("http://posters.test/");
    const [probe] = selectProbes("UI-145");
    return await probe!.run({ page, scope: page.locator("body"), mode: "page" });
  } finally {
    await page.close();
  }
}
const sized = `style="width:640px;aspect-ratio:16/9"`;

test("UI-145 fails a video poster that is missing or that the server answers with a page", async () => {
  expect((await measurePoster(`${sized} poster="missing.jpg"`)).status).toBe("fail");
  const page = await measurePoster(`${sized} poster="gone.jpg"`);
  expect(page.status === "fail" && page.findings).toEqual([
    { message: "the video poster http://posters.test/gone.jpg did not load as an image", element: "video" },
  ]);
});

test("UI-145 fails a video that takes its shape from its poster, and passes one with a size of its own", async () => {
  const unsized = await measurePoster(`poster="lake.jpg"`);
  expect(unsized.status === "fail" && unsized.findings[0]!.message).toMatch(/^video .* is 300x150 with failed images/);
  expect(await measurePoster(`${sized} poster="lake.jpg"`)).toEqual({ status: "pass" });
});

test("UI-145 leaves the shape of a video that plays by itself alone, and still checks its poster", async () => {
  expect(await measurePoster(`autoplay muted poster="lake.jpg"`)).toEqual({ status: "pass" });
  expect((await measurePoster(`autoplay muted poster="missing.jpg"`)).status).toBe("fail");
});

test("UI-145 leaves a video without a poster alone", async () => {
  expect((await measurePoster(sized)).status).toBe("not-applicable");
});

// UI-298 compares what a person can reach in a tall window and in a short one. The frame below clips, and `inside`
// stops shrinking at 448px, so whatever sits at its bottom is lost in a short window unless something scrolls.
const shell = (frame: string, inside: string, after = "") => `
  <style>
    * { box-sizing: border-box }
    html, body { height: 100%; margin: 0; font: 16px/24px system-ui }
    .shell { height: 100%; display: grid; grid-template-rows: 48px minmax(0, 1fr) }
    .frame { min-height: 0; overflow: clip; ${frame} }
    .inside { height: max(448px, 100%); display: flex; flex-direction: column; justify-content: space-between }
    button { min-height: 40px }
  </style>
  <div class="shell"><header>Workspace</header><main class="frame">${inside}</main></div>${after}`;
const lowComposer = `<div class="inside"><h1>Chat</h1><button>Send</button></div>`;

test("UI-298 fails a frame that clips its bottom controls in a short window, and names both", async () => {
  const result = await measure("UI-298", shell("", lowComposer));
  expect(result.status === "fail" && result.findings.map((finding) => finding.message)).toEqual([
    `at 640x400, "Send" sits at 456 to 496px but main.frame shows only 48 to 400px, which can't scroll (overflow: clip)`,
    `at 844x390, "Send" sits at 456 to 496px but main.frame shows only 48 to 390px, which can't scroll (overflow: clip)`,
  ]);
  expect((await measure("UI-298", shell("overflow: hidden", lowComposer))).status).toBe("fail");
});

test("UI-298 fails a page that hides its own overflow, and a fixed panel taller than the short window", async () => {
  const page = await measure(
    "UI-298",
    `<style>html, body { height: 100%; margin: 0 } body { overflow: hidden } main { height: 100%; min-height: 480px; display: flex; flex-direction: column; justify-content: space-between }</style><main><h1>Timer</h1><button>Start</button></main>`,
  );
  expect(page.status === "fail" && page.findings[0]!.message).toContain("the page can't scroll (overflow: hidden on body)");
  const panel = await measure(
    "UI-298",
    `<main><p>Orders</p></main><aside style="position:fixed;top:0;right:0;width:240px;height:480px;display:flex;flex-direction:column;justify-content:space-between"><h2>Filters</h2><button>Apply</button></aside>`,
  );
  expect(panel.status === "fail" && panel.findings[0]!.message).toContain("scrolling doesn't move it");
});

test("UI-298 fails controls that an inner scroller can't bring back into a clipped frame", async () => {
  const rows = Array.from({ length: 30 }, (_, row) => `<p><button>Order ${row}</button></p>`).join("");
  const result = await measure(
    "UI-298",
    shell("", `<div class="inside"><div style="flex:1;min-height:0;overflow:auto">${rows}</div></div>`),
  );
  expect(result.status === "fail" && result.findings[0]!.message).toContain('"Order 29"');
});

test("UI-298 passes when the frame, the page or an inner scroller can bring the control back", async () => {
  expect(await measure("UI-298", shell("overflow: auto", lowComposer))).toEqual({ status: "pass" });
  expect(await measure("UI-298", `<main style="min-height:700px;display:grid;align-content:space-between"><h1>Chat</h1><button>Send</button></main>`)).toEqual({ status: "pass" });
  const rows = Array.from({ length: 40 }, (_, row) => `<p><button>Order ${row}</button></p>`).join("");
  expect(
    await measure("UI-298", shell("", `<div style="height:100%;overflow:auto">${rows}</div>`)),
  ).toEqual({ status: "pass" });
  // A list that grows upwards counts its offset from zero down.
  expect(
    await measure("UI-298", shell("", `<div style="height:100%;overflow:auto;display:flex;flex-direction:column-reverse">${rows}</div>`)),
  ).toEqual({ status: "pass" });
});

test("UI-298 passes controls that are out of sight at every height", async () => {
  expect(
    await measure(
      "UI-298",
      shell(
        "position: relative",
        `<div style="position:absolute;top:100%"><button>Parked sheet</button></div>
         <div hidden><button>Closed menu</button></div>
         <div style="height:0;overflow:hidden"><button>Closed panel</button></div>
         <button style="position:absolute;top:420px;clip-path:inset(50%);width:1px;height:1px">Hidden label</button>
         <button style="position:absolute;top:420px;opacity:0">Unseen</button>
         <button style="position:absolute;top:420px" disabled>Not yet</button>`,
        `<a href="#main" style="position:absolute;top:-60px">Skip to content</a>
         <nav style="position:fixed;top:0;left:0;width:280px;height:600px;transform:translateX(-100%)"><a href="#a" style="position:absolute;bottom:0">Settings</a></nav>
         <div style="position:fixed;left:0;right:0;bottom:0;transform:translateY(100%)"><button>Closed sheet</button></div>`,
      ),
    ),
  ).toEqual({ status: "not-applicable", reason: "No control in scope is within reach at an ordinary window height." });
});

test("UI-298 passes a carousel, a map and a preview that opens in full", async () => {
  const slides = Array.from({ length: 4 }, (_, slide) => `<div style="flex:none;width:100%;height:100%"><button>Buy ${slide}</button></div>`).join("");
  expect(await measure("UI-298", shell("", `<div style="height:100%;overflow:hidden;display:flex">${slides}</div>`))).toEqual({ status: "pass" });
  const pages = Array.from({ length: 4 }, (_, slide) => `<div style="height:300px"><button style="margin-top:200px">Plan ${slide}</button></div>`).join("");
  expect(
    await measure("UI-298", `<div><div style="height:80vh;overflow:hidden">${pages}</div><button aria-label="Next slide">Down</button></div>`),
  ).toEqual({ status: "pass" });
  expect(
    await measure("UI-298", `<div style="height:80vh;overflow:hidden;position:relative;cursor:grab"><button style="position:absolute;top:500px">Harbor</button></div>`),
  ).toEqual({ status: "pass" });
  expect(
    await measure("UI-298", `<article><div style="max-height:60vh;overflow:hidden"><p style="height:440px">Terms</p><a href="#fees">Fees</a><p style="height:300px">More terms</p></div><button>Show more</button></article>`),
  ).toEqual({ status: "pass" });
});

test("UI-298 leaves the page behind a modal or a full-screen drawer alone", async () => {
  const locked = `<style>html, body { height: 100%; margin: 0 } body { overflow: hidden } button { min-height: 40px }</style><main><div style="height:600px"></div><button>Send</button></main>`;
  expect((await measure("UI-298", locked)).status).toBe("fail");
  expect(
    await measure("UI-298", `${locked}<dialog><div style="max-height:200px;overflow:auto"><div style="height:600px"></div><button>Accept</button></div></dialog><script>document.querySelector("dialog").showModal()</script>`),
  ).toEqual({ status: "pass" });
  expect(await measure("UI-298", `${locked}<div style="position:fixed;inset:0;background:#0008"></div>`)).toEqual({ status: "pass" });
});

test("UI-298 passes controls a short window removes on purpose, and bars that stay in view", async () => {
  expect(
    await measure("UI-298", shell("", `<style>@media (max-height: 500px) { .extra { display: none } }</style><div class="inside"><h1>Chat</h1><button class="extra">Attach</button></div>`)),
  ).toEqual({ status: "pass" });
  expect(
    await measure("UI-298", shell("", `<div style="height:100%"><h1>Chat</h1><button id="late" style="margin-top:380px">Attach</button></div><script>addEventListener("resize", () => setTimeout(() => { document.getElementById("late").hidden = innerHeight < 500 }, 150))</script>`)),
  ).toEqual({ status: "pass" });
  expect(
    await measure(
      "UI-298",
      `<header style="position:sticky;top:0"><button>Menu</button></header><main style="height:2000px"><p>Orders</p></main><footer style="position:sticky;bottom:0"><button>Save</button></footer><div style="position:fixed;bottom:0;right:0"><button>Help</button></div>`,
    ),
  ).toEqual({ status: "pass" });
});

test("UI-298 measures the layout a short window ends at, not the slide there, and clicks nothing", async () => {
  const sliding = shell(
    "",
    `<style>.inside { height: 100% } .low { min-height: 40px; transition: transform 4s } @media (min-height: 500px) { .low { transform: translateY(-300px) } }</style>
     <div class="inside"><h1>Chat</h1><button class="low" onclick="document.title = 'pressed'">Send</button></div>`,
  );
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.setContent(`<!doctype html><html lang="en"><title>Page</title>${sliding}</html>`);
    expect(await selectProbes("UI-298")[0]!.run({ page, scope: page.locator("body"), mode: "page" })).toEqual({ status: "pass" });
    expect(await page.title()).toBe("Page");
  } finally {
    await page.close();
  }
  // A 4 second slide that ends under the edge is judged where it ends as well.
  const under = shell(
    "",
    `<style>.low { min-height: 40px; transition: transform 4s } @media (max-height: 500px) { .low { transform: translateY(300px) } }</style><h1>Chat</h1><button class="low">Send</button>`,
  );
  expect((await measure("UI-298", under)).status).toBe("fail");
});

test("UI-298 puts the window size and every scroll offset back, so later rules measure the same page", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.goto(new URL("../../fixtures/pages/UI-297/defect.html", import.meta.url).href);
    const read = () =>
      page.evaluate(() => ({
        size: [innerWidth, innerHeight],
        offsets: [...document.querySelectorAll("*")].map((element) => [element.scrollTop, element.scrollLeft]),
        html: document.documentElement.outerHTML,
      }));
    const before = await read();
    const context = { page, scope: page.locator("body"), mode: "page" as const };
    const [clipped] = selectProbes("UI-297");
    const first = await clipped!.run(context);
    await selectProbes("UI-298")[0]!.run(context);
    expect(await read()).toEqual(before);
    expect(await clipped!.run(context)).toEqual(first);
    expect(first.status).toBe("fail");
  } finally {
    await page.close();
  }
});

// What the probes do to a page they measure. `visit` runs them on a real address in page mode and returns what `read`
// finds on the page afterwards.
async function visit<T>(
  ids: string,
  html: string,
  read: (page: import("playwright").Page) => Promise<T>,
  options: { width?: number; scope?: string; routes?: Record<string, () => Promise<string>> } = {},
) {
  const page = await browser.newPage({ viewport: { width: options.width ?? 1280, height: 900 } });
  try {
    await page.route("http://pages.test/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const answer = options.routes?.[path];
      if (answer) return route.fulfill({ contentType: "application/json", body: await answer() });
      return route.fulfill({
        contentType: "text/html",
        body: path === "/" ? `<!doctype html><html lang="en"><title>Page</title><body>${html}</body></html>` : "<title>Elsewhere</title>",
      });
    });
    await page.goto("http://pages.test/");
    const results = [];
    for (const id of ids.split(","))
      results.push(await selectProbes(id)[0]!.run({ page, scope: page.locator(options.scope ?? "body"), mode: "page" }));
    return { results, seen: await read(page) };
  } finally {
    await page.close();
  }
}
/** Every press the page heard, by the text of the control that got it. */
const heard = `<script>window.presses = []; addEventListener("click", (event) => { const control = event.target.closest("button, a, summary, input"); presses.push(control ? (control.getAttribute("aria-label") || control.textContent.trim()) : "other") }, true)</script>`;
const presses = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as { presses: string[] }).presses);

test("UI-296 never presses a command nested in a native disclosure", async () => {
  // The button is in the middle of the row, right where a click on the row's center lands.
  const nested = `${heard}<style>summary { display: flex; justify-content: space-between; width: 300px }</style>
    <details><summary><span>Two chairs</span><button type="button">Cancel order</button><span>v</span></summary>Two chairs.</details>`;
  const summary = await visit("UI-296", nested, presses);
  expect(summary.seen).not.toContain("Cancel order");
  expect(summary.seen.length).toBeGreaterThan(0);
});

test("UI-296 and UI-177 never press a command nested in a button row", async () => {
  const row = `${heard}<div role="button" tabindex="0" aria-expanded="false" aria-controls="lines" style="display:flex;justify-content:space-between;width:300px" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); lines.hidden = !open"><span>Two chairs</span><button type="button">Cancel order</button><span>v</span></div><div id="lines" hidden>Two chairs.</div>`;
  for (const id of ["UI-296", "UI-177"]) expect({ id, seen: (await visit(id, row, presses)).seen.includes("Cancel order") }).toEqual({ id, seen: false });
});

test("UI-296 never presses a command that appears under the pointer", async () => {
  // The button shows only while the row is hovered, so nothing is there when the spot is chosen.
  const hidden = `${heard}<style>summary { position: relative; width: 300px; height: 40px } summary button { position: absolute; inset: 0; display: none } summary:hover button { display: block }</style>
    <details><summary>Two chairs<button type="button">Cancel order</button></summary>Oak.</details>`;
  const { results, seen } = await visit("UI-296", hidden, presses);
  expect(seen).toEqual([]);
  expect(results[0]!.status).toBe("not-verified");
});

test("UI-296 and UI-177 never follow a link that says it expands something", async () => {
  const link = `<a role="button" aria-expanded="false" aria-controls="products" href="/products">Products</a><div id="products" hidden>Chairs</div>`;
  for (const id of ["UI-296", "UI-177"]) {
    const { results, seen } = await visit(id, link, (page) => page.title());
    expect({ id, seen }).toEqual({ id, seen: "Page" });
    expect(results[0]!.status).toBe("not-verified");
  }
});

test("UI-296 and UI-177 leave a disclosure with the name of a command, a submit button and a menu alone", async () => {
  const commands = `${heard}<button type="button" aria-expanded="false" aria-controls="a">Delete account</button><div id="a" hidden>Sure?</div>
    <form onsubmit="return false"><button aria-expanded="false" aria-controls="b">Continue</button></form><div id="b" hidden>Next</div>
    <nav><button type="button" aria-expanded="false" aria-haspopup="menu" aria-controls="c">Account</button></nav><div id="c" role="menu" hidden>Settings</div>`;
  for (const id of ["UI-296", "UI-177"]) {
    const { results, seen } = await visit(id, commands, presses);
    expect({ id, seen }).toEqual({ id, seen: [] });
    expect(results[0]!.status).toBe("not-verified");
  }
});

test("UI-296 opens a question that has a command's name in it", async () => {
  const question = `${heard}<details><summary>How do I delete my account?</summary>Write to us.</details>`;
  const { results, seen } = await visit("UI-296", question, presses);
  expect(seen).toContain("How do I delete my account?");
  expect(results[0]).toEqual({ status: "pass" });
});

test("UI-296 measures the closing movement and the 375px layout too", async () => {
  const closing = disclosure(".turn { transition: none } [aria-expanded=false].used .turn { transition: transform 200ms }", {
    script: `button.classList.add("used");`,
  });
  expect((await measure("UI-296", closing)).status).toBe("fail");
  const narrow = disclosure("@media (min-width: 600px) { .row { padding-inline: 16px } }");
  const { results } = await visit("UI-296", narrow, async () => null);
  expect(results[0]).toMatchObject({ status: "fail" });
  expect(JSON.stringify(results[0])).toContain("at 375px viewport");
  expect(JSON.stringify(results[0])).not.toContain("at 1280px viewport");
});

test("UI-296 does not blame the page for a slide that its own change of width started", async () => {
  const drawer = `<style>body { margin: 0 } .drawer { position: absolute; top: 0; right: 0; width: 200px; transition: transform 2s }
    @media (max-width: 600px) { .drawer { animation: arrive 2s } @keyframes arrive { from { transform: translateX(100%) } } }</style>
    <main><button type="button" aria-expanded="false" aria-controls="more" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); more.hidden = !open">Shipping</button><div id="more" hidden>Two days.</div></main><div class="drawer">Filters</div>`;
  const { results } = await visit("UI-296", drawer, async () => null);
  expect(results[0]).toEqual({ status: "pass" });
});

test("UI-296 says how many disclosures it did not measure", async () => {
  const many = Array.from({ length: 15 }, (_, index) => `<details style="width:${200 + index * 10}px"><summary>Part ${index}</summary>Text</details>`).join("");
  const past = await measure("UI-296", many);
  expect(past.status === "pass" && past.note).toContain("3 disclosures were not measured");
  // Each of the twelve is opened and closed, and each movement is watched for a moment.
}, 20_000);

test("UI-296 does not pass what is covered or folded away", async () => {
  const covered = `<details><summary>Shipping</summary>Two days.</details><div style="position:fixed;inset:0;background:#fff"></div>`;
  expect((await measure("UI-296", covered)).status).toBe("not-verified");
  const nested = `<details><summary>Shipping</summary><details><summary>Abroad</summary>Ten days.</details></details>`;
  const inner = await measure("UI-296", nested);
  expect(inner.status === "pass" && inner.note).toContain("1 disclosure was not measured");
});

test("UI-296 leaves an endless spinner turning", async () => {
  const spinner = `<style>body { margin: 0 } @keyframes turn { to { transform: rotate(1turn) } } .spin { width: 24px; height: 24px; margin: 8px; animation: turn 1s linear infinite }</style><div class="spin"></div>`;
  const { seen } = await visit("UI-296", spinner, (page) =>
    page.evaluate(async () => {
      const [animation] = document.getAnimations();
      const before = Number(animation!.currentTime);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { state: animation!.playState, moved: Number(animation!.currentTime) > before };
    }),
  );
  expect(seen).toEqual({ state: "running", moved: true });
});

test("a frame that a rendered check scrolled is put back before the next rule reads it", async () => {
  // UI-032 brings text over a gradient into view, and that moves the clipping frame around it.
  const html = `<style>* { box-sizing: border-box } html, body { height: 100%; margin: 0; font: 16px/24px sans-serif } .region { height: 100%; overflow: hidden } h1 { margin: 0 }
    .banner { position: absolute; background: linear-gradient(#123, #345); color: #fff; padding: 8px; top: 880px } .region { position: relative }</style>
    <main class="region"><h1>Orders</h1><p class="banner">Sixty orders this week</p></main>`;
  const { results, seen } = await visit("UI-032,UI-297", html, (page) => page.evaluate(() => document.querySelector(".region")!.scrollTop));
  expect(seen).toBe(0);
  expect(results[1]).toEqual({ status: "pass" });
});

test("no default check leaves a clipped frame scrolled", async () => {
  const html = `<!doctype html><html lang="en"><title>Page</title><style>* { box-sizing: border-box } html, body { height: 100%; margin: 0; font: 16px/24px sans-serif } .region { position: relative; height: 100%; overflow: hidden } h1 { margin: 0 } .low { position: absolute; top: 880px }
    .banner { background: linear-gradient(#123, #345); color: #fff }</style><main class="region"><h1>Orders</h1><p>Sixty orders this week.</p>
    <div class="low"><p class="banner">Sixty orders this week</p><label>Name <input></label><button>Save</button><a href="#top">Up</a><div style="overflow:auto;height:40px;width:100px"><p>A longer line that scrolls inside its own panel.</p></div></div></main></html>`;
  const rows = await runProbes(browser, `data:text/html,${encodeURIComponent(html)}`, [...defaultProbes(), ...selectProbes("UI-297")], {
    scope: "body", width: 1280, height: 900,
  });
  expect(rows.at(-1)).toMatchObject({ id: "UI-297", status: "pass" });
}, 30_000);

test("UI-297 names a region once when the scope is that region", async () => {
  const { results } = await visit("UI-297", frame(orders), async () => null, { scope: "main" });
  expect(results[0]!.status === "fail" && results[0]!.findings.length).toBe(1);
});

test("UI-297 knows a pager by its shape, whatever its buttons say", async () => {
  const short = { style: ".fill { height: 120% }", move: "document.querySelector('.region').scrollTop = 9999" };
  const paged = (controls: string) => frame(orders, short).replace(`</main>`, `</main>${controls}`);
  expect(await measure("UI-297", paged(`<div><button>Zurück</button><button>Weiter</button></div>`))).toEqual({ status: "pass" });
  expect(await measure("UI-297", paged(`<div><button>Back</button><span>2 of 2</span><button disabled>Continue</button></div>`))).toEqual({ status: "pass" });
  // A top bar with two buttons, a message form and a lone button do not page anything.
  expect((await measure("UI-297", frame(orders, { outside: `<div><button>Share</button><button>Export</button></div>` }))).status).toBe("fail");
  const form = `<form><textarea aria-label="Message"></textarea><div><button type="button">Attach</button><button type="button">Send</button></div></form>`;
  expect((await measure("UI-297", frame(orders).replace("</main>", `</main>${form}`))).status).toBe("fail");
  expect((await measure("UI-297", frame(orders).replace("</main>", `</main><div><button>Help</button></div>`))).status).toBe("fail");
});

test("UI-297 does not take a dialog's own buttons or two plain links for a pager", async () => {
  const under = (controls: string) => frame(orders).replace("</main>", `</main>${controls}`);
  expect((await measure("UI-297", under(`<div><button>Cancel</button><button>Save</button></div>`))).status).toBe("fail");
  expect((await measure("UI-297", under(`<a href="#terms">Terms</a><a href="#privacy">Privacy</a>`))).status).toBe("fail");
});

const shellWith = (controls: string) =>
  shell("", lowComposer, "<style>.shell { grid-template-rows: 48px minmax(0, 1fr) auto }</style>").replace("</main>", `</main>${controls}`);

test("UI-298 still finds a control cut off above a row of two buttons", async () => {
  for (const [first, second] of [["Cancel", "Save"], ["Abbrechen", "Speichern"]])
    expect((await measure("UI-298", shellWith(`<div><button>${first}</button><button>${second}</button></div>`))).status).toBe("fail");
});

test("UI-298 passes a pager with arrows, a count or a button disabled at the end", async () => {
  expect(await measure("UI-298", shellWith(`<div><button aria-label="Zurück">‹</button><button aria-label="Weiter">›</button></div>`))).toEqual({ status: "pass" });
  expect(await measure("UI-298", shellWith(`<div><button>Zurück</button><span>1 / 3</span><button>Weiter</button></div>`))).toEqual({ status: "pass" });
  expect(await measure("UI-298", shellWith(`<div><button disabled>Zurück</button><button>Weiter</button></div>`))).toEqual({ status: "pass" });
});

test("UI-275 passes short text with room to spare beside it, at any scale", async () => {
  const tagline = "We build calm tools for small teams that care about details.";
  const footer = (link: string, style = "") => `<style>body { margin: 0; font: 16px/20px monospace } footer { display: flex; justify-content: space-between; width: 1200px; ${style} } p { width: 140px; margin: 0 }</style><footer><p>${tagline}</p>${link}</footer>`;
  expect(await measure("UI-275", footer(`<a href="#help">Help</a>`))).toEqual({ status: "pass" });
  expect(await measure("UI-275", footer(`<button>Help</button>`))).toEqual({ status: "pass" });
  // Drawn at half size, the sentence still has the same share of its row.
  const roomy = notice(`${chip}<p class="text">${sentence}</p>${update}`, ".notice { width: 460px; transform: scale(.5); transform-origin: 0 0 }");
  expect(await measure("UI-275", roomy)).toEqual({ status: "pass" });
  const squeezed = notice(`${chip}<p class="text">${sentence}</p>${update}`, ".notice { transform: scale(.5); transform-origin: 0 0 }");
  expect((await measure("UI-275", squeezed)).status).toBe("fail");
});

test("UI-275 measures a sentence and its row in the same scale", async () => {
  // At full size this sentence has over half of its row. Half the size, it still does.
  const half = (style: string) => notice(`<p class="text">${sentence}</p>${update}`, `.notice { width: 280px; ${style} }`);
  expect(await measure("UI-275", half(""))).toEqual({ status: "pass" });
  expect(await measure("UI-275", half("transform: scale(.5); transform-origin: 0 0"))).toEqual({ status: "pass" });
});

test("UI-275 counts a link beside the sentence only when it is drawn as a button", async () => {
  const beside = (style: string) => notice(`${chip}<p class="text">${sentence}</p><a href="#card" style="width:120px;${style}">Update card</a>`);
  expect(await measure("UI-275", beside(""))).toEqual({ status: "pass" });
  expect((await measure("UI-275", beside("background:#234;color:#fff"))).status).toBe("fail");
});

test("UI-145 waits for a video the page draws after a request, and says when it can't get the same page back", async () => {
  const drawn = (attributes: string) => `<main></main><script>
    fetch("/tour.json").then((answer) => answer.json()).then(({ show }) => { if (show) document.querySelector("main").innerHTML = '<article><video controls preload="none" ${attributes}></video></article>' })</script>`;
  const poster = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>')}`;
  const attributes = `style="width:640px;height:360px" poster="${poster}"`;
  const slow = async () => (await Bun.sleep(300), `{"show":true}`);
  const run = async (answers: (() => Promise<string>)[]) => {
    let call = 0;
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await page.route("http://pages.test/**", async (route) =>
        new URL(route.request().url()).pathname === "/tour.json"
          ? route.fulfill({ contentType: "application/json", body: await answers[Math.min(call++, answers.length - 1)]!() })
          : route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Tour</title>${drawn(attributes)}` }),
      );
      await page.goto("http://pages.test/");
      await page.locator("video").waitFor();
      return await selectProbes("UI-145")[0]!.run({ page, scope: page.locator("body"), mode: "page" });
    } finally {
      await page.close();
    }
  };
  expect(await run([slow])).toEqual({ status: "pass" });
  const gone = await run([slow, async () => `{"show":false}`]);
  expect(gone.status).toBe("not-verified");
});

test("UI-145 does not pass a poster that never answered", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.route("http://pages.test/**", async (route) => {
      if (new URL(route.request().url()).pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Tour</title><article><video controls preload="none" style="width:640px;height:360px" poster="/slow.jpg"></video></article>` });
      // The poster is never answered.
    });
    await page.goto("http://pages.test/", { waitUntil: "domcontentloaded" });
    const result = await selectProbes("UI-145")[0]!.run({ page, scope: page.locator("body"), mode: "page" });
    expect(result.status).toBe("not-verified");
  } finally {
    await page.close();
  }
}, 20_000);

test("UI-015 distinguishes wrapped pills that touch from spaced rows and joined segments", async () => {
  const tags = (gap: number) => `<div style="display:flex;flex-wrap:wrap;width:150px;gap:${gap}px">
    <span class="chip" style="width:70px">One</span><span class="chip" style="width:70px">Two</span>
    <span class="chip" style="width:70px">Three</span></div>`;
  expect((await runProbe(tags(0), false, "UI-015")).status).toBe("fail");
  const longFirst = tags(0).replace("width:70px", "width:130px");
  expect((await runProbe(longFirst, false, "UI-015")).status).toBe("fail");
  expect((await runProbe(tags(6), false, "UI-015")).status).toBe("pass");
  expect((await runProbe(tags(0).replace("<div", '<div role="radiogroup"'), false, "UI-015")).status).toBe("not-applicable");
});

test("UI-002 checks short navigation labels before stressing the text", async () => {
  const bar = (width: number) => `<nav><button style="display:flex;align-items:center;width:${width}px;font:14px sans-serif">
    <svg width="16" height="16"></svg><span>Search projects</span></button></nav>`;
  const narrow = await runProbe(bar(95), false, "UI-002");
  expect(narrow.status).toBe("fail");
  expect(JSON.stringify(narrow)).toContain("Short navigation label");
  expect((await runProbe(bar(240), false, "UI-002")).status).toBe("pass");
});

test("UI-002 rechecks the visible navigation label at double text size before inserting longer copy", async () => {
  const action = (extra: string) => `<style>
    nav { width: 180px; container-type: inline-size }
    button { display: flex; align-items: center; width: 100%; font: 0.875rem sans-serif; overflow-wrap: anywhere }
    svg { flex: none }
    ${extra}
    </style><nav><button aria-label="Search projects">
      <svg width="16" height="16"></svg><span>Search <span>projects</span></span></button></nav>`;
  const squeezed = await runProbe(action(""), false, "UI-002");
  expect(squeezed.status).toBe("fail");
  expect(JSON.stringify(squeezed)).toContain("wraps beside its icon at 200% text size");
  const adjacent = action("").replace(
    "<span>Search <span>projects</span></span>",
    "<span>Search</span><span>projects</span>",
  ).replace("display: flex;", "display: flex; flex-wrap: wrap; gap: 4px;");
  const wrapped = await runProbe(adjacent, false, "UI-002");
  expect(JSON.stringify(wrapped)).toContain("wraps beside its icon at 200% text size");
  const styled = action("").replace("Search <span>projects", "Search all pro<span>jects");
  const splitWord = await runProbe(styled, false, "UI-002");
  expect(JSON.stringify(splitWord)).toContain("Search all projects” wraps beside its icon at 200% text size");
  const compact = action("@container (width < 10rem) { button span span { display: none } }");
  expect((await runProbe(compact, false, "UI-002")).status).toBe("pass");
});

// The second review. A press belongs to the control that was checked, and only while that control is still the same.
test("UI-177 never presses the control that takes the place of one that removed itself", async () => {
  const list = `${heard}<div><button type="button" aria-expanded="false" aria-controls="rest" onclick="document.getElementById('rest').hidden = false; this.remove()">Show more</button>
    <button type="button" aria-expanded="false" aria-controls="danger">Delete account</button></div><p id="rest" hidden>More</p><p id="danger" hidden>Gone</p>`;
  const { seen } = await visit("UI-177", list, presses);
  expect(seen).toEqual(["Show more"]);
});

test("UI-177 and UI-296 give a toggle no second press once it is named like a command", async () => {
  const turned = `${heard}<button type="button" aria-expanded="false" aria-controls="totals" onclick="this.textContent = 'Confirm'; this.setAttribute('aria-expanded', 'true'); document.getElementById('totals').hidden = false">Totals</button><p id="totals" hidden>12</p>`;
  for (const id of ["UI-177", "UI-296"]) {
    const { seen } = await visit(id, turned, presses);
    expect({ id, seen }).toEqual({ id, seen: ["Totals"] });
  }
});

test("UI-177 and UI-296 leave a command alone when it is asked as a question, but open a real question", async () => {
  const toggle = (name: string) => `<button type="button" aria-expanded="false" aria-controls="answer" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('answer').hidden = !open">${name}</button><p id="answer" hidden>Write to us.</p>`;
  for (const id of ["UI-177", "UI-296"]) {
    const command = await visit(id, `${heard}${toggle("Sign out?")}`, presses);
    expect({ id, seen: command.seen, status: command.results[0]!.status }).toEqual({ id, seen: [], status: "not-verified" });
    const question = await visit(id, `${heard}${toggle("How do I cancel?")}`, presses);
    expect({ id, pressed: question.seen.length > 0 }).toEqual({ id, pressed: true });
  }
});

test("a drawer that is closed but still in the page does not keep UI-177 and UI-296 from the toggles behind it", async () => {
  const drawer = `${heard}<div role="dialog" aria-modal="true" aria-label="Menu" inert style="visibility:hidden;position:fixed;inset:0">Menu</div>
    <button type="button" aria-expanded="false" aria-controls="totals" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('totals').hidden = !open">Totals</button><p id="totals" hidden>12</p>`;
  for (const id of ["UI-177", "UI-296"]) {
    const { seen, results } = await visit(id, drawer, presses);
    // UI-296 opens and closes it at two widths.
    expect({ id, seen: [...new Set(seen)], result: results[0] }).toEqual({ id, seen: ["Totals"], result: { status: "pass" } });
  }
});

const drawer = (state: string, content = "Menu") => `<div role="dialog" aria-modal="true" ${state}>${content}</div>`;
const drawers = [
  ["invisible", drawer(`style="visibility:hidden;position:fixed;inset:0"`), "fail"],
  ["faded", drawer(`inert style="opacity:0;position:fixed;inset:0"`), "fail"],
  ["off screen", drawer(`style="position:fixed;inset:0;transform:translateX(-100%)"`), "fail"],
  ["open", drawer(`style="position:fixed;inset:0 auto 0 0;width:300px;background:white"`), "pass"],
  ["open in an empty wrapper", drawer("", `<div style="position:fixed;inset:0 auto 0 0;width:300px;background:white">Menu</div>`), "pass"],
] as const;
const behind = {
  "UI-297": `<main style="height:900px;overflow:hidden"><h1 style="margin:0;line-height:40px">Orders</h1><p style="height:900px">Rows</p></main><script>document.querySelector("main").scrollTo(0, 20)</script>`,
  "UI-298": `<style>body { margin: 0 }</style><main style="height:100vh;overflow:hidden"><div style="height:500px">Log</div><button>Send</button></main>`,
};
for (const id of ["UI-297", "UI-298"] as const)
  for (const [state, layer, expected] of drawers)
    test(`${id} reads the page behind a drawer that is ${state} as ${expected}`, async () => {
      expect((await measure(id, behind[id] + layer)).status).toBe(expected);
    });

test("UI-177 fails a toggle that the keyboard can't reach, and never presses what takes the focus from one", async () => {
  const flip = `onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('totals').hidden = !open"`;
  const toggle = (tag: string, rest: string) => `${heard}<${tag} aria-expanded="false" aria-controls="totals" ${flip} ${rest}>Totals</${tag}><p id="totals" hidden>12</p>`;
  expect(await measure("UI-177", toggle("div", 'role="button"'))).toMatchObject({
    status: "fail",
    findings: [{ message: expect.stringContaining("can't take the keyboard focus") }],
  });
  const moved = await visit("UI-177", `${toggle("button", `type="button" onfocus="document.getElementById('save').focus()"`)}<button type="button" id="save">Save</button>`, presses);
  expect({ seen: moved.seen, result: moved.results[0] }).toEqual({
    seen: ["Totals"],
    result: { status: "pass", note: "1 disclosure was not measured: 1 passing the focus on to another control." },
  });
});

test.each([
  ["closes on a click", "show(card.hidden)"],
  ["stays open on a click", "show(event.detail > 0 || card.hidden)"],
])("UI-177 passes a toggle that opens under the pointer and %s", async (_, click) => {
  expect(
    await measure("UI-177", `<button type="button" aria-expanded="false" aria-controls="card">Profile</button><p id="card" hidden>Ada</p><script>
      const button = document.querySelector("button"), show = (open) => { button.setAttribute("aria-expanded", open); card.hidden = !open };
      button.onpointerenter = () => show(true); button.onclick = (event) => ${click};
    </script>`),
  ).toEqual({ status: "pass" });
});

test("UI-298 passes a panel that a custom scrollbar moves", async () => {
  const links = Array.from({ length: 12 }, (_, link) => `<a href="#${link}" style="display:block;height:40px">Section ${link}</a>`).join("");
  const panel = (rail: string) => `<style>body { margin: 0 }</style><nav class="ps" style="position:relative;width:240px;height:100vh;overflow:hidden">${links}${rail}</nav>`;
  expect((await measure("UI-298", panel(""))).status).toBe("fail");
  expect(await measure("UI-298", panel(`<div class="ps__rail-y" style="position:absolute;top:0;right:0;width:8px;height:100%"></div>`))).toEqual({ status: "pass" });
});

test("UI-298 passes a large link that is cropped but still has room to press, and fails one with a sliver left", async () => {
  const hero = (top: number) => `<style>body { margin: 0 }</style><section style="height:60vh;overflow:hidden"><a href="#sale" style="display:block;margin-top:${top}px;height:400px;background:#ccd">Summer sale</a></section>`;
  expect(await measure("UI-298", hero(0))).toEqual({ status: "pass" });
  const sliver = await measure("UI-298", hero(130).replace("400px", "300px").replace("60vh", "50vh"));
  expect(sliver.status).toBe("pass");
  const lost = await measure("UI-298", hero(180).replace("400px", "250px").replace("60vh", "50vh"));
  expect(lost.status).toBe("fail");
});

test("UI-298 looks past a link to more content, and lets a button that opens the box excuse it", async () => {
  const box = (after: string, inside = "") => `<style>body { margin: 0 }</style><section><div id="box" style="height:60vh;overflow:hidden">${inside}<p style="height:440px;margin:0">Order</p><button>Send</button></div>${after}</section>`;
  expect((await measure("UI-298", box(`<a href="/all">View all</a>`))).status).toBe("fail");
  expect((await measure("UI-298", box("", `<a href="/more">Read more</a>`))).status).toBe("fail");
  expect(await measure("UI-298", box(`<button aria-expanded="false" aria-controls="box">Mehr anzeigen</button>`))).toEqual({ status: "pass" });
});

test("UI-297 does not take two actions above a scrolled frame for a pager", async () => {
  const above = (bar: string) => frame(orders).replace("<main", `${bar}<main`).replace("48px minmax", "48px 48px minmax");
  expect((await measure("UI-297", above(`<div>Workspace <button>Share</button> <button>Export</button></div>`))).status).toBe("fail");
  expect((await measure("UI-297", above(`<div>Orders 12 <button>Share</button> <button>Export</button></div>`))).status).toBe("fail");
  expect((await measure("UI-297", above(`<div><button>Share</button><button>Export</button></div>`))).status).toBe("fail");
  expect(await measure("UI-297", above(`<div><button>Zurück</button> 2 / 5 <button>Weiter</button></div>`))).toEqual({ status: "pass" });
});

test("UI-275 passes a row that is only as wide as a sentence of a set width, and still fails a squeezed one", async () => {
  const row = (style: string) => `<style>body { margin: 0; font: 16px/20px monospace } p { margin: 0 }</style><div style="display:inline-flex;gap:12px;${style}"><p style="width:140px;flex:none">${sentence}</p><button style="width:160px;flex:none">Update card</button></div>`;
  expect(await measure("UI-275", row(""))).toEqual({ status: "pass" });
  expect(await measure("UI-275", row("display:flex;width:320px"))).toEqual({ status: "pass" });
  // Here the row's own width is what squeezes the sentence.
  expect((await measure("UI-275", row("width:300px").replace("width:140px;flex:none", "flex:1;min-width:0"))).status).toBe("fail");
});

test("UI-145 waits for a video's own size before it compares, and says when that never came", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    // A real half-second clip, 320 by 240, recorded here so its size has to come from the file.
    const clip = Buffer.from(
      await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 240 });
        const context = canvas.getContext("2d")!;
        const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
        const parts: Blob[] = [];
        recorder.ondataavailable = (event) => parts.push(event.data);
        const stopped = new Promise((resolve) => (recorder.onstop = resolve));
        recorder.start();
        for (let step = 0; step < 10; step++) {
          context.fillStyle = step % 2 ? "teal" : "gold";
          context.fillRect(0, 0, 320, 240);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        recorder.stop();
        await stopped;
        return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
      }),
    );
    const run = async (delays: number[]) => {
      let call = 0;
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.route("http://pages.test/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/poster.svg") return route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"/>` });
        // Without a poster the video is as large as its file says, or 300 by 150 until the file has said so.
        if (pathname !== "/tour.webm") return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Tour</title><article><img src="/poster.svg" alt="Harbor" style="width:320px;height:240px;background:#ccd"><video controls muted preload="metadata" src="/tour.webm"></video></article>` });
        await Bun.sleep(delays[Math.min(call++, delays.length - 1)]!);
        return route.fulfill({ contentType: "video/webm", body: clip }).catch(() => undefined);
      });
      await page.goto("http://pages.test/");
      await page.waitForFunction(() => document.querySelector("video")!.readyState > 0);
      return selectProbes("UI-145")[0]!.run({ page, scope: page.locator("body"), mode: "page" });
    };
    // The clip answers late on the reload with failing images.
    expect(await run([0, 0, 900])).toEqual({ status: "pass" });
    const never = await run([0, 0, 6000]);
    expect(never.status).toBe("not-verified");
  } finally {
    await page.close();
  }
}, 20_000);

// UI-275 widens a row for a moment to see whether the row squeezes its text. Every later rule measures the same page.
test.each([
  ["no style of its own", "", ""],
  ["a style set by a script", "", "row.style.cssText = 'width: 300px; padding-left: 4px !important; flex: 0 1 auto'"],
  ["a transition on everything", "#row { transition: all 400ms }", "row.style.width = '300px'"],
])("UI-275 puts back a row with %s, under a strict content policy too", async (_, css, script) => {
  for (const policy of ["", "default-src 'none'; style-src 'self'; script-src 'unsafe-inline'"]) {
    const page = await browser.newPage();
    try {
      await page.route("http://pages.test/**", (route) =>
        route.request().url().endsWith(".css")
          ? route.fulfill({ contentType: "text/css", body: `body { font: 16px/20px sans-serif } #row { display: flex; width: 300px } p { margin: 0 } button { flex: none; width: 200px } ${css}` })
          : route.fulfill({
              contentType: "text/html",
              headers: policy ? { "content-security-policy": policy } : {},
              body: `<!doctype html><html lang="en"><title>Page</title><link rel="stylesheet" href="/site.css"><div id="row"><p>Your plan renews on Monday unless you change it first.</p><button>Change plan</button></div><script>const row = document.getElementById("row"); ${script}</script>`,
            }),
      );
      await page.goto("http://pages.test/");
      await page.waitForFunction(() => document.getElementById("row")!.getAnimations().length === 0);
      const read = () =>
        page.evaluate(() => {
          const row = document.getElementById("row")!;
          return { has: row.hasAttribute("style"), style: row.style.cssText, width: row.getBoundingClientRect().width, moving: row.getAnimations().length };
        });
      const before = await read();
      const [probe] = selectProbes("UI-275");
      const result = await probe!.run({ page, scope: page.locator("body"), mode: "page" });
      // The squeezed text is reported, so the row really was widened.
      expect({ policy, status: result.status, after: await read() }).toEqual({ policy, status: "fail", after: before });
    } finally {
      await page.close();
    }
  }
});

test("UI-177 lets a toggle hand its click to another control by script", async () => {
  const forwards = `<button type="button" aria-expanded="false" aria-controls="totals" onclick="document.getElementById('real').click()">Totals</button><button type="button" id="real" onclick="const toggle = document.querySelector('[aria-expanded]'), open = toggle.getAttribute('aria-expanded') !== 'true'; toggle.setAttribute('aria-expanded', open); document.getElementById('totals').hidden = !open">Switch</button><p id="totals" hidden>12</p>`;
  expect(await measure("UI-177", forwards)).toEqual({ status: "pass" });
});

test("UI-177 and UI-296 never press a submit input that is drawn as a toggle", async () => {
  const form = `${heard}<form onsubmit="return false"><input type="submit" role="button" aria-expanded="false" aria-controls="more" value="More"></form><p id="more" hidden>12</p>`;
  for (const id of ["UI-177", "UI-296"]) {
    const { seen } = await visit(id, form, presses);
    expect({ id, seen }).toEqual({ id, seen: [] });
  }
});

test("UI-177 and UI-296 read the name an input button takes from its value", async () => {
  const toggle = (value: string) =>
    `${heard}<input type="button" role="button" aria-expanded="false" aria-controls="more" value="${value}" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('more').hidden = !open"><p id="more" hidden>12</p>`;
  for (const id of ["UI-177", "UI-296"]) {
    const command = await visit(id, toggle("Delete"), presses);
    expect({ id, seen: command.seen }).toEqual({ id, seen: [] });
    const ordinary = await visit(id, toggle("More"), presses);
    expect({ id, pressed: ordinary.seen.length > 0 }).toEqual({ id, pressed: true });
  }
});

test("UI-298 measures an enlarged or shrunk frame at the size it is drawn", async () => {
  // Drawn, the button is 80 to 120 pixels down the frame, and the frame is 160 or more pixels tall in a short window.
  const enlarged = `<div style="height:20vh;overflow:hidden;transform:scale(2);transform-origin:top left;width:200px"><button style="display:block;margin-top:40px;height:20px">Attach</button></div>`;
  expect(await measure("UI-298", enlarged)).toEqual({ status: "pass" });
  const scrolls = `<div style="height:20vh;overflow:auto;transform:scale(2);transform-origin:top left;width:200px"><div style="height:300px"></div><button style="display:block;height:20px">Attach</button></div>`;
  expect(await measure("UI-298", scrolls)).toEqual({ status: "pass" });
  // Half size, the frame is 160 pixels tall or less in a short window, and the button is 200 pixels down it.
  const shrunk = `<div style="height:80vh;overflow:hidden;transform:scale(0.5);transform-origin:top left;width:400px"><div style="height:400px"></div><button style="display:block;height:60px">Attach</button></div>`;
  expect((await measure("UI-298", shrunk)).status).toBe("fail");
});

const sibling = `<style>body { margin: 0 } @keyframes spin { to { transform: rotate(1turn) } } .spin { width: 60px; height: 60px; margin-left: auto; animation: spin 900ms linear infinite }</style><aside><div class="spin"></div></aside>`;
const statusIn = async (html: string, scope: string) =>
  (await visit("UI-296", html, async () => null, { scope })).results[0]!.status;

test("UI-296 checks only its region for things that move by themselves", async () => {
  const still = `${sibling}<form><label>Name <input></label></form>`;
  expect(await statusIn(still, "aside")).toBe("fail");
  expect(await statusIn(still, "body")).toBe("fail");
  expect(await statusIn(still, "form")).toBe("not-applicable");
});

test("UI-296 measures a disclosure while something outside its region pokes past the edge", async () => {
  const opens = `<form><button type="button" aria-expanded="false" aria-controls="more" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('more').hidden = !open; this.animate([{ opacity: 0.5 }, { opacity: 1 }], 150)">More</button><p id="more" hidden>12</p></form>`;
  expect(await statusIn(`${sibling}${opens}`, "form")).toBe("pass");
});

test("UI-296 follows what a click moves outside its region", async () => {
  const elsewhere = `<style>body { margin: 0 } #icon { width: 60px; height: 60px; margin-left: auto; transition: transform 150ms } #icon.on { transform: rotate(180deg) }</style><div id="icon"></div><form><button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded', document.getElementById('icon').classList.toggle('on'))">More</button></form>`;
  expect(await statusIn(elsewhere, "form")).toBe("fail");
});

test("UI-297 finds what scrolled out of an enlarged frame", async () => {
  const enlarged = (move: string) =>
    `<style>body { margin: 0 }</style><div id="frame" style="width:600px;height:450px;overflow:hidden;transform:scale(2);transform-origin:top left"><button style="display:block;height:20px">Back</button><div style="height:480px">Orders</div></div><script>document.getElementById("frame").scrollTop = ${move}</script>`;
  expect((await measure("UI-297", enlarged("20"))).status).toBe("fail");
  expect(await measure("UI-297", enlarged("0"))).toEqual({ status: "pass" });
});

test("UI-297 judges only its region by what the page around it lost", async () => {
  const page = `<style>html { overflow: hidden } body { margin: 0 }</style><h1 style="margin:0;line-height:20px;font-size:16px">Orders</h1><form style="margin-top:40px"><label>Name <input></label><div style="height:1000px"></div></form><script>scrollTo(0, 20)</script>`;
  const statusOf = async (html: string, scope: string) =>
    (await visit("UI-297", html, async () => null, { scope })).results[0]!.status;
  expect(await statusOf(page, "body")).toBe("fail");
  expect(await statusOf(page, "form")).toBe("pass");
  expect(await statusOf(page.replace("margin-top:40px", "margin-top:-10px"), "form")).toBe("fail");
});

test("UI-296 sees a short turn that starts beside a long fade", async () => {
  const beside = (turn: string) =>
    `<style>body { margin: 0 } #icon { width: 60px; height: 60px; margin-left: auto }</style><p id="note">Note</p><button type="button" aria-expanded="false" onclick="const open = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', open); document.getElementById('note').animate([{ opacity: 0.5 }, { opacity: 1 }], 12000); document.getElementById('icon').animate([{ rotate: '0deg' }, { rotate: '${turn}' }], 150)">More</button><div id="icon"></div>`;
  expect((await visit("UI-296", beside("180deg"), async () => null, {})).results[0]!.status).toBe("fail");
  expect((await visit("UI-296", beside("0deg"), async () => null, {})).results[0]!.status).toBe("pass");
});

test("UI-040 compares both disabled attributes together and still catches an unchanged control", async () => {
  const button = '<button disabled aria-disabled="true">Billing</button>';
  const style = 'button{color:black;opacity:1;background:white;border:1px solid black}';
  expect((await runProbe(`<style>${style}[aria-disabled=true]{color:gray}</style>${button}`, false, "UI-040")).status).toBe("pass");
  expect((await runProbe(`<style>${style}</style>${button}`, false, "UI-040")).status).toBe("fail");
});

test("UI-112 accepts keyboard-owned options and a focusable slider but still rejects pointer-only rows", async () => {
  const widget = `<style>li,[role=slider]{cursor:pointer}</style>
    <input role="combobox" aria-controls="choices" aria-activedescendant="one">
    <ul id="choices" role="listbox"><li id="one" role="option">Red</li><li id="two" role="option">Blue</li></ul>
    <div role="slider" tabindex="0">Hue</div>`;
  expect((await runProbe(widget, false, "UI-112")).status).toBe("pass");
  for (const broken of [widget.replace('aria-controls="choices"', ''), widget.replace('tabindex="0"', ''), widget.replace('aria-activedescendant="one"', 'aria-activedescendant="missing"')])
    expect((await runProbe(broken, false, "UI-112")).status).toBe("fail");
});

test("UI-009 permits wider highlighted lines inside a bounded code scroller, with a failing uncontained control", async () => {
  const code = (overflow: string) => `<section style="width:250px"><div style="overflow-x:${overflow}"><div><pre style="width:max-content">hello</pre></div></div></section>`;
  expect((await runProbe(code("auto"), false, "UI-009")).status).toBe("pass");
  expect((await runProbe(code("visible"), false, "UI-009")).status).toBe("fail");
});

test("UI-014 measures visible labels without clipped screen reader punctuation", async () => {
  const control = (offset: number) => `<button style="display:inline-flex;position:relative;align-items:center;height:32px;padding:0;font:14px/20px sans-serif">
    <span style="transform:translateY(${offset}px)">All<span style="position:absolute;top:24px;overflow:hidden;width:0;height:0">,</span></span>
    <span style="transform:translateY(${offset}px)">19</span>
  </button>`;
  expect((await runProbe(control(0), false, "UI-014")).status).toBe("pass");
  expect((await runProbe(control(5), false, "UI-014")).status).toBe("fail");
  const unboxed = control(5).replaceAll(/(All|19)/g, '<span style="display:contents">$1</span>');
  expect((await runProbe(unboxed, false, "UI-014")).status).toBe("fail");
});

test("UI-011 compares painted captions and leaves clipped accessible names out of alignment", async () => {
  const button = (css: string) => `<button style="display:flex;align-items:center"><svg width="16" height="16"></svg><span style="position:relative;top:5px;${css}">Search</span></button>`;
  expect((await runProbe(button("position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)"), false, "UI-011")).status).toBe("not-applicable");
  expect((await runProbe(button(""), false, "UI-011")).status).toBe("fail");
});

test("UI-011 does not pair an icon-only action with a neighboring action's text", async () => {
  const icon = '<svg width="16" height="16" style="transform:translateY(5px)"></svg>';
  const bar = (content: string) => `<div style="display:flex;align-items:center;font:16px/24px sans-serif">${content}</div>`;
  const actions = bar(`<button aria-label="Close" style="display:flex">${icon}</button><button>Open</button>`);
  expect((await runProbe(actions, false, "UI-011")).status).toBe("not-applicable");
  expect((await runProbe(bar(`${icon}<span>Open</span>`), false, "UI-011")).status).toBe("fail");
});

test("UI-018 compares painted labels without mistaking clipped accessible names for captions", async () => {
  const form = (style: string) => `<style>label,input{display:block}#first{margin-top:50px}</style>
    <label for="first" style="${style}">Sort</label><input id="first"><label for="last">Direction</label><input id="last">`;
  expect((await runProbe(form("position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"), false, "UI-018")).status).toBe("not-applicable");
  expect((await runProbe(form(""), false, "UI-018")).status).toBe("fail");
});

test("UI-227 measures a sticky focus indicator only while it is visible", async () => {
  const fixture = (opacity: number) => `<div style="overflow:auto"><span style="position:sticky;top:0;opacity:${opacity}">Timeline</span></div>`;
  expect((await runProbe(fixture(0), false, "UI-227")).status).toBe("not-applicable");
  expect((await runProbe(fixture(1), false, "UI-227")).status).toBe("fail");
});

test("UI-297 catches clipped text when the font's glyph bounds protrude above the first line", async () => {
  const style = ".fill h1 { font: 32px/24px sans-serif }";
  const down = await measure("UI-297", frame(orders, { style }));
  expect(down.status === "fail" && down.findings[0]!.message).toMatch(/scrolled 14px down, which cuts 14px off "Orders"/);
  expect(await measure("UI-297", frame(orders, { style, move: "" }))).toEqual({ status: "pass" });
});

test("UI-080 distinguishes an in-page contents list from a pager", async () => {
  const contents = '<nav aria-label="On this page"><a href="#examples">Examples</a><a href="#usage">Usage</a></nav>';
  expect((await runProbe(contents, false, "UI-080")).status).toBe("not-applicable");
  expect((await runProbe(contents.replace("On this page", "Pages").replace("Examples", "1"), false, "UI-080")).status).toBe("fail");
});

test("UI-219 intersects glyphs with their scrolling viewport before measuring overlap", async () => {
  const rows = (overflow: string) => `<div style="font:16px monospace;position:relative">
    <div style="width:10ch;overflow:${overflow}"><span>Transcript</span></div>
    <div style="position:absolute;top:0;left:10.5ch">Composer</div>
  </div>`;
  expect((await runProbe(rows("auto"), false, "UI-219")).status).toBe("pass");
  expect((await runProbe(rows("visible"), false, "UI-219")).status).toBe("fail");
});

test("UI-219 only compares painted runs when text spacing changes", async () => {
  const rows = (opacity: number) => `<div style="position:relative;font:16px monospace"><span>Conference</span><span style="position:absolute;left:10.5ch;opacity:${opacity}">Time</span></div><p>Details</p>`;
  expect((await runProbe(rows(0), false, "UI-219")).status).toBe("pass");
  expect((await runProbe(rows(1), false, "UI-219")).status).toBe("fail");
});

test("UI-293 keeps an empty dialog's local recovery separate from its launcher's navigation", async () => {
  const dialog = (action: string) => `<nav><button>Clear search</button><dialog open><p>No matching projects.</p>${action}</dialog></nav>`;
  expect((await runProbe(dialog("<button>Clear search</button>"), false, "UI-293")).status).toBe("pass");
  expect((await runProbe(dialog("<button disabled>Clear search</button>"), false, "UI-293")).status).toBe("fail");
  expect((await runProbe(dialog("<header><button>Clear search</button></header>"), false, "UI-293")).status).toBe("fail");
});

test("UI-011 measures an icon against its visible field when its label is clipped", async () => {
  const search = (offset: number) => `<div style="display:flex;align-items:center;height:40px;position:relative">
    <svg width="20" height="20" style="position:relative;top:${offset}px"></svg><label for="q" style="position:absolute;top:5px;clip-path:inset(50%);width:1px;height:1px;overflow:hidden">Search</label><input id="q" placeholder="Projects"></div>`;
  expect((await runProbe(search(0), false, "UI-011")).status).toBe("pass");
  expect((await runProbe(search(6), false, "UI-011")).status).toBe("fail");
});

test("UI-013 uses the framed field's edge and still catches a shifted field", async () => {
  const form = (offset: number) => `<form style="width:240px"><div style="display:flex;align-items:center;border:1px solid;padding:3px;margin-left:${offset}px"><svg width="22" height="14"></svg><input style="border:0"></div><input style="display:block;margin-top:12px"></form>`;
  expect((await runProbe(form(0), false, "UI-013")).status).toBe("pass");
  expect((await runProbe(form(6), false, "UI-013")).status).toBe("fail");
});

test("UI-081 distinguishes stacked record fields from a shared numeric column", async () => {
  const table = (display: string) => `<style>td{display:${display};font-family:monospace}</style><table><tr><th>Owner</th><th>Score</th></tr><tr><td>Ellis</td><td>12</td></tr><tr><td>Kim</td><td>37</td></tr></table>`;
  expect((await runProbe(table("block"), false, "UI-081")).status).toBe("not-applicable");
  expect((await runProbe(table("table-cell"), false, "UI-081")).status).toBe("fail");
});

test("UI-130 checks the visible page title instead of a clipped accessible heading", async () => {
  const titles = (cover: string) => `<h1 style="position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)">Review</h1><h1>Pending jobs</h1><div style="position:fixed;inset:0 0 auto;height:${cover}"></div>`;
  expect((await runProbe(titles("14px"), false, "UI-130")).status).toBe("pass");
  expect((await runProbe(titles("90px"), false, "UI-130")).status).toBe("fail");
});

test("UI-214 measures navigation bars without treating visually hidden headers as pinned chrome", async () => {
  const header = (size: number) => `<header style="overflow:hidden;position:absolute;height:${size}px;width:${size}px;clip-path:inset(50%);white-space:nowrap"><span>Message from you</span></header><nav>Inbox</nav>`;
  expect((await runProbe(header(1), false, "UI-214")).status).toBe("pass");
  expect((await runProbe(header(24), false, "UI-214")).status).toBe("fail");
});

test("UI-003 checks the painted option in a closed native select, including its padding", async () => {
  const select = (width: number, chosen: boolean) =>
    `<select style="font: bold 17px/1.3 sans-serif; width:${width}px; appearance:none; padding-inline:12px 36px">
       <option>Mix</option><option ${chosen ? "selected" : ""} label="Movement Effect volume">Gain</option>
     </select>`;
  expect((await runProbe(select(130, true), false, "UI-003")).status).toBe("fail");
  expect((await runProbe(select(130, false), false, "UI-003")).status).toBe("pass");
  expect((await runProbe(select(430, true), false, "UI-003")).status).toBe("pass");
});

test("UI-032 samples an image even when the page disallows data URLs", async () => {
  const content = (color: string) =>
    `<meta http-equiv="Content-Security-Policy" content="img-src 'self'"><p style="color:${color}; background:linear-gradient(white,#fff)">Label</p>`;
  expect((await runProbe(content("black"), false, "UI-032")).status).toBe("pass");
  expect((await runProbe(content("white"), false, "UI-032")).status).toBe("fail");
});

test("UI-178 checks hidden associations without clicking and reports blocked visible labels", async () => {
  const clipped = '<label for="x" style="position:absolute;clip-path:inset(50%);width:1px;height:1px">Name</label>';
  expect((await runProbe(clipped + '<input id="x">', false, "UI-178")).status).toBe("pass");
  expect((await runProbe(clipped, false, "UI-178")).status).toBe("fail");
  const covered = '<label for="x">Name</label><input id="x"><div style="position:fixed;inset:0"></div>';
  expect((await runProbe(covered, false, "UI-178")).status).toBe("not-verified");
});

test("UI-112 distinguishes a keyboard file picker from a pointer-only drop area", async () => {
  const drop = (content: string) => `<div role="group" style="cursor:pointer"><input type=file tabindex="-1">${content}</div>`;
  expect((await runProbe(drop("<button>Open files</button>"), false, "UI-112")).status).toBe("pass");
  expect((await runProbe(drop("<button disabled>Open files</button>"), false, "UI-112")).status).toBe("fail");
  expect((await runProbe(drop("<button>Remove</button>"), false, "UI-112")).status).toBe("fail");
});

test("UI-058 includes filter feedback without accepting an unchanged button", async () => {
  const button = '<button style="appearance:none;background:teal;border:0;color:white">Connect</button>';
  expect((await runProbe('<style>button:hover{filter:brightness(.7)}button:active{filter:brightness(.5)}</style>'+button, false, "UI-058")).status).toBe("pass");
  expect((await runProbe(button, false, "UI-058")).status).toBe("fail");
});

test("UI-058 rejects a hover color nobody can see", async () => {
  const page = (rest: string, hover: string, extra = "") => `<style>body{background:#191b1b}button{appearance:none;border:0;color:#fff;background:${rest};${extra}}button:hover{background:${hover}}button:active{transform:translateY(1px)}</style><button>Slow vibrato</button>`;
  const faint = await runProbe(page("transparent", "#1a1b1b"), false, "UI-058");
  expect(faint.status).toBe("fail");
  expect(JSON.stringify(faint)).toContain("too faint to see");
  expect((await runProbe(page("transparent", "rgb(255 255 255 / 1%)"), false, "UI-058")).status).toBe("fail");
  expect((await runProbe(page("transparent", "rgb(255 255 255 / 12%)"), false, "UI-058")).status).toBe("pass");
});

test("UI-058 accepts slow fades, input buttons and changes of hue", async () => {
  const page = (rest: string, hover: string, extra = "") => `<style>body{background:#191b1b}button{appearance:none;border:0;color:#fff;background:${rest};${extra}}button:hover{background:${hover}}button:active{transform:translateY(1px)}</style><button>Slow vibrato</button>`;
  // A slow fade is measured where it ends, not where it was after a moment.
  expect((await runProbe(page("transparent", "#333", "transition:background .6s cubic-bezier(.9,0,1,1)"), false, "UI-058")).status).toBe("pass");
  // An input button keeps its label in its value.
  expect((await runProbe('<style>input{appearance:none;border:0;background:#fff;color:#888}input:hover{color:#000}input:active{color:#333}</style><input type="submit" value="Save">', false, "UI-058")).status).toBe("pass");
  // An underline drawn as a bottom border alone is a visible change too.
  expect((await runProbe('<style>button{appearance:none;background:none;border:solid #888;border-width:0 0 2px}button:hover{border-bottom-color:#000}button:active{border-bottom-color:#333}</style><button>Save</button>', false, "UI-058")).status).toBe("pass");
  // The same lightness in another hue is still a visible change.
  expect((await runProbe(page("#a03030", "#306030"), false, "UI-058")).status).toBe("pass");
});

test("UI-058 tests each kind of button, not only the first eight", async () => {
  const good = '<button class="good">Preset</button>'.repeat(10);
  const css = '<style>button{background:#ddd;border:0}.good:hover,.good:active{background:#888}</style>';
  expect((await runProbe(css + good, false, "UI-058")).status).toBe("pass");
  expect((await runProbe(css + good + '<div class="starters"><button>Slow vibrato</button></div>', false, "UI-058")).status).toBe("fail");
});

test("UI-058 tests a visible button behind a hidden one of the same kind", async () => {
  const css = "<style>button{appearance:none;background:#ddd;border:0}</style>";
  expect((await runProbe(css + '<div style="visibility:hidden"><button>Save</button></div><div><button>Save</button></div>', false, "UI-058")).status).toBe("fail");
});

test("UI-058 counts a border that appears on hover", async () => {
  const css = "<style>button{appearance:none;background:#fff;border:0 solid #fff}button:hover{border:2px solid #000}button:active{transform:translateY(1px)}</style>";
  expect((await runProbe(css + "<button>Save</button>", false, "UI-058")).status).toBe("pass");
});

test("UI-058 doesn't judge a hover color that is still fading", async () => {
  const css = "<style>body{background:#fff}button{appearance:none;border:0;background:#fff;transition:background 10s linear(0, .01 1%, .01 99%, 1)}button:hover{background:#000}button:active{transform:translateY(1px)}</style>";
  expect((await runProbe(css + "<button>Save</button>", false, "UI-058")).status).toBe("pass");
});

test("UI-058 tests an input button beside a native one", async () => {
  const css = "<style>button,input{appearance:none;background:#ddd;border:0}button:hover,button:active{background:#888}</style>";
  expect((await runProbe(css + '<button>Preview</button><input type="submit" value="Save">', false, "UI-058")).status).toBe("fail");
});

test("UI-058 leaves out the chosen option of a single-choice group and still tests the others", async () => {
  const group = (hover: string) => `<style>button{background:#ddd;border:0}[aria-checked=true]{background:#111;color:#fff}${hover}</style>
    <div role="radiogroup"><button role="radio" aria-checked="true">All modules</button><button role="radio" aria-checked="false">Character only</button></div>`;
  expect((await runProbe(group("[aria-checked=false]:hover{background:#aaa}"), false, "UI-058")).status).toBe("pass");
  expect((await runProbe(group(""), false, "UI-058")).status).toBe("fail");
});

test("UI-187 skips disabled choices but counts stale disabled selections", async () => {
  const group = (selected: boolean) => `<div role="radiogroup"><button role="radio" aria-checked="true">One</button><button disabled role="radio" aria-checked="${selected}">Two</button></div>`;
  expect((await runProbe(group(false), false, "UI-187")).status).toBe("pass");
  expect((await runProbe(group(true), false, "UI-187")).status).toBe("fail");
});

test("UI-220 catches a discarded unsent edit even if text and selection labels stay identical", async () => {
  const page = (reset: boolean) => `<main><label>New name <input id="name"></label></main><script>
    const input = document.querySelector("input");
    input.value="private draft";
    if (${reset}) addEventListener("resize",()=>{if(innerWidth===812) input.value=""});
    </script>`;
  expect((await runProbe(page(false),false,"UI-220")).status).toBe("pass");
  const lost = await runProbe(page(true),false,"UI-220");
  expect(lost.status).toBe("fail");
  expect(JSON.stringify(lost)).not.toContain("private draft");
});

test("UI-217 ignores the focus outline and requires a visible checked mark", async () => {
  const box = (mark: string) => `<style>input { appearance:none; width:22px; height:22px; border:2px solid CanvasText }
    input:checked { border-color:Highlight; ${mark} } </style><input type=checkbox aria-label="Send">`;
  expect((await runProbe(box(""),false,"UI-217")).status).toBe("fail");
  expect((await runProbe(box("background:ButtonText;forced-color-adjust:none"),false,"UI-217")).status).toBe("pass");
});

test("UI-217 waits for an asynchronous checkmark even if the border changes immediately", async () => {
  const html = `<style>
    input { appearance:none; forced-color-adjust:none; width:22px; height:22px; border:2px solid black; background:white }
    input:checked { border-color:blue }
    input:checked.marked { background:black }
    </style>
    <input type="checkbox" aria-label="Send" onchange="setTimeout(() => this.classList.toggle('marked', this.checked), 165)">`;
  expect((await runProbe(html, false, "UI-217")).status).toBe("pass");
});

test("UI-234 distinguishes local imports from a network upload without progress", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(item=>item.id==="UI-234")!;
    await page.route("https://example.test/**", route => route.fulfill({body:"<input type=file>",contentType:"text/html"}));
    await page.goto("https://example.test/");
    const run = () => probe.run({page,scope:page.locator("body"),mode:"fixture",stepped:false});
    expect((await run()).status).toBe("not-applicable");
    await page.evaluate(()=> {
      document.querySelector("input")!.onchange = (event) => {
        void fetch("/upload",{method:"POST",body:(event.target as HTMLInputElement).files![0]});
      };
    });
    expect((await run()).status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-228 samples both modal edges with an unfinished scroll animation", async () => {
  const classic = await chromium.launch({ ignoreDefaultArgs:["--hide-scrollbars"], args:["--disable-features=OverlayScrollbar,FluentOverlayScrollbar"] });
  try {
    const page = await classic.newPage();
    const probe = allProbes.find(item=>item.id==="UI-228")!;
    for (const stable of [false,true]) {
      await page.setContent(`<style>html{scrollbar-gutter:${stable?"stable":"auto"}}main{width:400px;margin:auto;height:2400px}
        @keyframes scroll {from {opacity:.9}to {opacity:1}} span{animation:scroll linear;animation-timeline:scroll(root)}</style>
        <main><button aria-haspopup="dialog" onclick="document.documentElement.style.overflow='hidden';document.querySelector('dialog').showModal()">Help</button><span>Scroll</span></main>
        <dialog onclose="document.documentElement.style.overflow=''">Help text</dialog>`);
      expect((await probe.run({page,scope:page.locator("body"),mode:"fixture",stepped:false})).status).toBe(stable?"pass":"fail");
    }
  } finally {
    await classic.close();
  }
});

test("UI-240 distinguishes blocked controls and catches a wheel edit reverted on blur", async () => {
  expect((await runProbe('<input type="number" disabled>',false,"UI-240")).status).toBe("not-applicable");
  const field = (change: string) => `<input type="number" value="5" onwheel="event.preventDefault();${change}" onblur="this.value='5'">`;
  expect((await runProbe(field(""),false,"UI-240")).status).toBe("pass");
  expect((await runProbe(field("this.value='4';this.dispatchEvent(new Event('input'));this.value='5'"),false,"UI-240")).status).toBe("fail");
});

test("UI-011 measures stacked title and description as one label without missing shifted icons", async () => {
  const item = (offset: number) => `<button style="display:flex;align-items:center;font:16px/22px sans-serif"><span><strong style="display:block">Title</strong><span>Subtitle</span></span><svg style="transform:translateY(${offset}px)" width="16" height="16"></svg></button>`;
  expect((await runProbe(item(0), false, "UI-011")).status).toBe("pass");
  expect((await runProbe(item(5), false, "UI-011")).status).toBe("fail");
});

test("UI-112 recognizes a single labeled native checkbox shell and still catches separate pointer actions", async () => {
  const shell = (attributes: string, extra = "") => `<label for="check">Include</label><div style="cursor:pointer"><span><input id="check" type="checkbox" ${attributes}><span aria-hidden="true"></span></span>${extra}</div>`;
  expect((await runProbe(shell(""), false, "UI-112")).status).toBe("pass");
  for (const page of [shell("disabled"), shell("tabindex=-1"), shell("", "Remove"), shell("hidden")])
    expect((await runProbe(page, false, "UI-112")).status).toBe("fail");
});

test("UI-016 compares corresponding segmented controls when a card has an extra radio group", async () => {
  const choices = (label: string) => `<div role="radiogroup"><button role="radio">Keep</button><button role="radio">${label}</button></div>`;
  const row = (drift: number, height = 120, footer = false) => `
    <div style="display:flex">
      <section style="height:120px;border:1px solid">${choices("On")}${footer ? "<button>Save</button>" : ""}</section>
      <section style="height:${height}px;border:1px solid"><div style="padding-top:${drift}px">${choices("On")}</div>${choices("Filter")}${footer ? "<button>Save</button>" : ""}</section>
    </div>`;
  expect((await runProbe(row(0), false, "UI-016")).status).toBe("pass");
  for (const broken of [row(6), row(0, 140), row(0, 120, true)]) {
    expect((await runProbe(broken, false, "UI-016")).status).toBe("fail");
  }
});

test("UI-112 accepts one explicitly labelled presentation caption for a reachable switch", async () => {
  const control = (attributes = "") => `<div><button id="toggle" role="switch" aria-checked="false" aria-labelledby="caption" ${attributes}></button><span id="caption" role="presentation" style="cursor:pointer">Favorite</span></div>`;
  expect((await runProbe(control(), false, "UI-112")).status).toBe("pass");
  for (const broken of [
    control('style="display:none"'),
    control().replace('aria-checked="false"', 'aria-checked="mixed"'),
    control().replace('<div>', '<div aria-disabled="true">'),
    control().replace('<div>', '<fieldset disabled>').replace('</div>', '</fieldset>'),
    control().replace('<div>', '<div><span id="caption">Other</span>'),
    control().replace('<span id="caption"', '<span tabindex="0" id="caption"'),
    control().replace('Favorite', '<button>Delete</button>'),
    control().replace('<span id="caption"', '<button disabled aria-labelledby="caption"></button><span id="caption"'),
    control('disabled'),
    control('aria-disabled="true"'),
    control('tabindex="-1"'),
    control().replace('aria-checked="false"', ''),
    control().replace('aria-labelledby="caption"', 'aria-labelledby="other"'),
    control().replace('<div><button', '<div inert><button'),
    control().replace('<span id="caption"', '<span id="other"'),
    `<div><button role="switch" aria-checked="false" aria-labelledby="caption"></button><button role="switch" aria-checked="false" aria-labelledby="caption"></button><span id="caption" role="presentation" style="cursor:pointer">Favorite</span></div>`,
  ])
    expect((await runProbe(broken, false, "UI-112")).status).toBe("fail");
});

test("UI-032 measures visible captions instead of zero-area clipped assistive text", async () => {
  const content = (color: string) => `<div style="background:linear-gradient(white,white)"><span style="position:absolute;width:1px;height:1px;clip:rect(0,0,0,0);color:white"><span>Hidden</span></span><span style="color:${color}">Visible</span></div>`;
  expect((await runProbe(content("black"), false, "UI-032")).status).toBe("pass");
  expect((await runProbe(content("white"), false, "UI-032")).status).toBe("fail");
});

test("UI-040 enables both a segment and its group for the comparison and restores both", async () => {
  const page = await browser.newPage();
  try {
    const group = '<div role="radiogroup" aria-disabled="true"><button role="radio" aria-disabled="true">Low</button></div>';
    const probe = allProbes.find(candidate => candidate.id === "UI-040")!;
    for (const [style, status] of [["[aria-disabled=true] button,button[aria-disabled=true]{color:gray}", "pass"], ["", "fail"]] as const) {
      await page.setContent(`<style>button{color:black;opacity:1;background:white;border:1px solid black}${style}</style>${group}`);
      expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false })).status).toBe(status);
      expect(await page.locator('[aria-disabled="true"]').count()).toBe(2);
    }
  } finally {
    await page.close();
  }
});

test("UI-280 spots obstructed sibling actions across groups even when both are in one row", async () => {
  const actions = (layout: string) => `<section style="display:flex;gap:8px">
    <div role="group" style="container-type:inline-size;${layout}"><button style="width:100px">Open files</button></div>
    <button>Find devices</button></section>`;
  expect((await runProbe(actions(""), false, "UI-280")).status).toBe("fail");
  for (const layout of ["width:120px", "width:99px", "overflow:hidden;width:80px"])
    expect((await runProbe(actions(layout), false, "UI-280")).status).toBe("pass");
});

test("UI-280 distinguishes an action scrolling behind a pinned footer from a trapped one", async () => {
  const page = await browser.newPage();
  try {
    const measure = fixtureProbe(page, "UI-280");
    const panel = (footer: string, extra = "") => `<section style="overflow:auto;height:120px">
      <div style="height:100px"></div><button style="height:20px">View details</button>
      <div style="height:120px"></div>
      <div style="position:sticky;bottom:0;background:${footer};${extra}"><button style="height:24px">Save</button></div>
    </section>`;
    expect((await measure(panel("white"))).status).toBe("pass");
    expect(await page.locator("section").evaluate(node => node.scrollTop)).toBe(0);
    expect((await measure(panel("transparent"))).status).toBe("fail");
    expect((await measure(panel("white", "height:110px;display:flex;align-items:end"))).status).toBe("fail");
    const header = `<section style="overflow:auto;height:120px">
      <div style="position:sticky;top:0;background:white"><button style="height:24px">Save</button></div>
      <div style="height:100px"></div><button style="height:20px">View details</button>
      <div style="height:120px"></div>
    </section><script>document.querySelector("section").scrollTop = 124</script>`;
    expect((await measure(header)).status).toBe("pass");
    expect(await page.locator("section").evaluate(node => node.scrollTop)).toBe(124);
  } finally {
    await page.close();
  }
});

test("UI-220 follows the current form through both rotations including a controlled edit", async () => {
  const probe = allProbes.find(item => item.id === "UI-220")!;
  const page = await browser.newPage();
  try {
    const mismatches: string[] = [];
    for (const [replace, controlled, reset, expected] of [
      [true, false, "never", "pass"],
      [true, false, "landscape", "fail"],
      [false, false, "portrait", "fail"],
      [false, true, "never", "pass"],
      [false, true, "landscape", "fail"],
      [true, true, "portrait", "fail"],
    ] as const) {
      await page.goto("about:blank");
      await page.setContent(`<main><label>Title<input></label></main>
        <script>
          if (${controlled}) document.oninput = e => e.target.defaultValue = e.target.value;
          let rotated = false;
          window.onresize = () => {
            const main = document.querySelector("main");
            if (${replace}) main.replaceWith(main.cloneNode(true));
            const reset = innerWidth === 812 ? "landscape" : rotated && innerWidth === 375 ? "portrait" : "";
            if (reset === "${reset}") document.querySelector("input").value = "";
            if (innerWidth === 812) rotated = true;
          };
        </script>`);
      const steps = await runSteps(page, [{ action: "edit", step: { kind: "fill", selector: "input", value: "private title" } }]);
      expect(steps[0]?.ok).toBe(true);
      const result = await probe.run({ page, scope: page.locator("main"), mode: "fixture", stepped: true });
      expect(JSON.stringify(result)).not.toContain("private title");
      if (result.status !== expected) mismatches.push(JSON.stringify({ replace, controlled, reset, expected, status: result.status }));
    }
    expect(mismatches).toEqual([]);
  } finally {
    await page.close();
  }
});

test("UI-220 detects a controlled draft lost after replay navigates to a new document", async () => {
  const probe = allProbes.find(item => item.id === "UI-220")!;
  const page = await browser.newPage();
  try {
    await page.route("https://fixture.test/**", route => route.fulfill({
      contentType: "text/html",
      body: route.request().url().endsWith("/edit")
        ? `<main><label>Title<input oninput="this.defaultValue = this.value"></label></main>
           <script>window.onresize = () => {
             if (innerWidth === 812) document.querySelector("input").value = "";
           };</script>`
        : '<a href="/edit">Edit</a>',
    }));
    await page.goto("https://fixture.test/");
    const outcomes = await runSteps(page, [
      { action: "open", step: { kind: "click", selector: "a" } },
      { action: "edit", step: { kind: "fill", selector: "input", value: "private draft" } },
    ]);
    expect(outcomes.map(outcome => outcome.ok)).toEqual([true, true]);
    const result = await probe.run({ page, scope: page.locator("main"), mode: "fixture", stepped: true });
    expect(JSON.stringify(result)).not.toContain("private draft");
    expect(result.status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-220 keeps a draft when its label shortens but its field identifier is stable", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(item => item.id === "UI-220")!;
    for (const identifier of ['id="title"', 'name="title"']) {
      await page.setContent(`<main><p>Edit the name of the selected Program. Your original file stays unchanged until you save a copy.</p><label>Program title<input ${identifier}></label></main>
        <script>
          window.onresize = () => {
            const label = document.querySelector("label");
            label.firstChild.textContent = innerWidth === 812 ? "Title" : "Program title";
            label.replaceWith(label.cloneNode(true));
          };
        </script>`);
      await page.fill("input", "unsaved edit");
      const result = await probe.run({ page, scope: page.locator("main"), mode: "fixture", stepped: true });
      expect(result.status).toBe("pass");
    }
  } finally {
    await page.close();
  }
});

test("UI-234 ignores a small same-type selection POST and exercises the actual upload", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(item => item.id === "UI-234")!;
    await page.route("https://files.test/**", route => route.fulfill({
      contentType: "text/html",
      body: `<form onsubmit="upload();return false">
        <input type="file" accept=".json" onchange="fetch('/event',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})">
        <button>Upload</button>
        <div hidden><progress value="1" max="100"></progress><button type="button">Cancel</button></div>
        </form><script>
        function upload() {
          document.querySelector("div").hidden = false;
          fetch("/file",{method:"POST",body:document.querySelector("input").files[0]});
          setInterval(() => document.querySelector("progress").value++, 80);
        }
        </script>`,
    }));
    await page.goto("https://files.test/");
    const requests: string[] = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
    expect(requests).toEqual(["/event", "/file"]);
    expect(result.status).toBe("pass");
  } finally {
    await page.close();
  }
});

test("UI-240 measures a replacement number input before and after blur", async () => {
  for (const [value, expected] of [["5", "pass"], ["4", "fail"]] as const) {
    const html = `<input type="number" value="5" onwheel="event.preventDefault();
      const next = this.cloneNode(); next.value = '${value}'; this.replaceWith(next);
      next.focus(); next.onblur = () => next.value = '5';">`;
    expect((await runProbe(html, false, "UI-240")).status).toBe(expected);
  }
});

test("UI-235 catches raw and ranged file chunks sent before the size error", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(item => item.id === "UI-235")!;
    await page.route("https://files.test/**", route => route.fulfill({
      contentType: "text/html",
      body: '<label>Limit 1 KB<input type=file accept=".json"></label><span role="alert"></span>',
    }));
    const outcomes = [];
    for (const mode of ["local", "raw", "range"]) {
      await page.goto("https://files.test/");
      await page.evaluate(mode => {
        const input = document.querySelector("input")!;
        input.onchange = async () => {
          const file = input.files![0]!;
          if (mode === "local") {
            await fetch("/event", { method: "POST", headers: { "Content-Type": file.type }, body: "{}" });
          } else {
            const headers = new Headers();
            if (mode === "range") headers.set("Content-Range", "bytes 0-127/" + file.size);
            await fetch("/upload", { method: "PUT", headers, body: file.slice(0, 128, file.type) });
          }
          document.querySelector("[role=alert]")!.textContent = "File too large";
        };
      }, mode);
      const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
      outcomes.push([mode, result.status, JSON.stringify(result).includes("upload request")]);
    }
    expect(outcomes).toEqual([["local", "pass", false], ["raw", "fail", true], ["range", "fail", true]]);
  } finally {
    await page.close();
  }
});

test("UI-220 compares each repeated field with its own draft even when the values swap", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(item => item.id === "UI-220")!;
    const results = [];
    for (const change of ["retain", "swap", "swap on remount", "swap without ids", "reorder"]) {
      await page.goto("about:blank");
      await page.setContent(`<main>
        <label>Title A<input name="items[]" id="first"></label>
        <label>Title B<input name="items[]" id="second"></label></main>
        <script>
          const change = "${change}";
          if (change === "swap without ids") document.querySelectorAll("input").forEach(field => field.removeAttribute("id"));
          let rotated = false;
          window.onresize = () => {
            if (innerWidth !== 812 || rotated) return;
            rotated = true;
            const main = document.querySelector("main");
            if (change !== "swap") main.replaceWith(main.cloneNode(true));
            const [a, b] = document.querySelectorAll("input");
            if (change.startsWith("swap")) [a.value, b.value] = [b.value, a.value];
            if (change === "reorder") a.parentElement.before(b.parentElement);
          };
        </script>`);
      await page.getByLabel("Title A").fill("one");
      await page.getByLabel("Title B").fill("two");
      const result = await probe.run({ page, scope: page.locator("main"), mode: "fixture", stepped: true });
      results.push(result.status);
    }
    expect(results).toEqual(["pass", "fail", "fail", "fail", "pass"]);
  } finally {
    await page.close();
  }
});

test("UI-240 never mistakes the next field for a closed inline editor", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-240");
  for (const close of ["this.remove()", "this.hidden = true"]) {
    const fields = (change: string) => `<input type="number" value="5" onwheel="event.preventDefault()" onblur="${close}">
      <input type="number" value="20" onwheel="event.preventDefault(); ${change}">`;
    expect((await measure(fields(""))).status).toBe("not-verified");
    expect((await measure(fields("this.value = '19'"))).status).toBe("fail");
  }
});

test("UI-240 follows the same field through a reorder and a keyed replacement on blur", async () => {
  await using page = await browser.newPage();
  const measure = fixtureProbe(page, "UI-240");
  for (const [value, status] of [["5", "pass"], ["4", "fail"]] as const) {
    const html = `<input id="gain" type="number" value="5" onwheel="event.preventDefault()"
        onblur="const next = document.createElement('input'); next.type='number'; next.id=this.id;
        next.value='${value}'; this.remove(); document.body.append(next)">
      <input id="volume" type="number" value="20" onwheel="event.preventDefault()">`;
    expect((await measure(html)).status).toBe(status);
  }
});

test("UI-198 ignores standalone Theme Builder edits but checks an actual editable list row", async () => {
  const standalone = `<button onclick="this.insertAdjacentHTML('afterend','<input value=Theme>'); this.remove()">Edit theme</button><div role="status">Saved</div>`;
  expect((await runProbe(standalone, false, "UI-198")).status).toBe("not-applicable");

  const list = `<ul><li id="theme"><span>Old theme</span><button onclick="const row=this.closest('li'); const input=document.createElement('input'); input.value='Old theme'; this.replaceWith(input); input.focus(); input.addEventListener('keydown',event=>{if(event.key==='Enter'){row.querySelector('span').textContent=input.value; input.remove(); row.insertAdjacentHTML('beforeend','<div role=status>Saved</div>')}})">Edit theme</button></li></ul>`;
  expect((await runProbe(standalone + list, false, "UI-198")).status).toBe("pass");
  const stale = list.replace("textContent=input.value", "textContent='Old theme'");
  expect((await runProbe(stale, false, "UI-198")).status).toBe("fail");
});
