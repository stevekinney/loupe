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

async function run(id: string, html: string) {
  await using page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<!doctype html><style>body{margin:20px;font:16px/20px sans-serif}p,h2,h3{margin:0}.card{border:1px solid #888}</style>${html}`);
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  return await probe.run({ page, scope: page.locator("body"), mode: "fixture" });
}
const status = async (id: string, html: string) => (await run(id, html)).status;

const empty = (above: number, below: number, header = "<h2>Browser library</h2><p>Saved in this browser.</p>") =>
  `<section class="card" style="padding:24px;width:900px">${header}<div style="text-align:center;padding:${above}px 0 ${below}px"><svg width="48" height="48"></svg><h3>No saved sounds yet</h3><p>Save a sound here.</p><div><button>New sound</button> <button>Import</button></div></div></section>`;

test("UI-302 compares the space above and below a centered empty message, card padding included", async () => {
  expect(await status("UI-302", empty(32, 80))).toBe("fail");
  expect(await status("UI-302", empty(80, 0))).toBe("fail");
  expect(await status("UI-302", empty(56, 32))).toBe("pass");
  expect(await status("UI-302", empty(48, 48, ""))).toBe("pass");
  // A tall page lifts its message a little on purpose.
  expect(await status("UI-302", empty(220, 260))).toBe("pass");
});

test("UI-302 measures a message whose icon and actions sit directly in the card", async () => {
  const flat = (above: number, below: number, footer = "") =>
    `<section class="card" style="width:600px;text-align:center;padding:${above}px 24px ${below}px"><svg width="48" height="48"></svg><p>No saved sounds yet</p><button>New sound</button> <button>Import</button>${footer}</section>`;
  expect(await status("UI-302", flat(24, 90))).toBe("fail");
  expect(await status("UI-302", flat(32, 32))).toBe("pass");
  expect(await status("UI-302", flat(24, 90, '<p style="text-align:left">12 of 500 slots used</p>'))).toBe("not-applicable");
});

test("UI-302 measures a message whose wrapper has no box of its own", async () => {
  const wrapped = (below: number) =>
    `<section class="card" style="width:600px;padding:24px 24px ${below}px"><div style="display:contents"><p style="text-align:center">No saved sounds yet</p></div></section>`;
  expect(await status("UI-302", wrapped(90))).toBe("fail");
  expect(await status("UI-302", wrapped(24))).toBe("pass");
});

test("UI-302 keeps a full-width header out of the message group", async () => {
  const headed = (header: string, below: number, wrap = false) => {
    const content = `${header}<p style="text-align:center;margin-top:24px">No saved sounds yet</p>`;
    return `<section class="card" style="width:600px;padding:0 0 ${below}px">${wrap ? `<div>${content}</div>` : content}</section>`;
  };
  const filled = '<header style="background:#ddd;height:40px">Library</header>';
  const centered = '<header style="background:#ddd;height:40px;text-align:center">Library</header>';
  const nested = `<div>${filled}</div>`;
  const ruled = '<h2 style="text-align:center">Library</h2><hr style="margin:0">';
  for (const header of [filled, centered, nested, ruled]) {
    for (const wrap of [false, true]) {
      expect(await status("UI-302", headed(header, 24, wrap))).toBe("pass");
      expect(await status("UI-302", headed(header, 90, wrap))).toBe("fail");
    }
  }
  // A small badge above the words is part of the message.
  const badge = '<div style="width:60px;height:60px;margin:auto;background:#ddd"></div>';
  expect(await status("UI-302", headed(badge, 24).replace("padding:0", "padding:24px"))).toBe("pass");
});

test("UI-302 leaves other text alone", async () => {
  expect(await status("UI-302", empty(32, 80).replace("No saved sounds yet", "Welcome back"))).toBe("not-applicable");
  expect(await status("UI-302", empty(32, 80).replace("text-align:center", "text-align:left"))).toBe("not-applicable");
  expect(await status("UI-302", empty(32, 80).replace('class="card" ', ""))).toBe("not-applicable");
  expect(await status("UI-302", empty(32, 20).replace("</section>", "<p>12 of 500 slots used</p></section>"))).toBe("not-applicable");
});

const row = (short: string, tall: string, align = "stretch", columns = "1fr 1fr") =>
  `<div style="display:grid;gap:16px;grid-template-columns:${columns};align-items:${align}"><section class="card" style="padding:20px">${short}</section><section class="card" style="padding:20px">${tall}</section></div>`;
const short = "<h2>Tempo</h2><p>Set 60 to 200 BPM.</p>";
const tall = '<h2>Calibration</h2><p>Play a chord.</p><div style="height:240px;background:#ccc"></div>';

test("UI-303 finds a card stretched past its content to match its neighbour", async () => {
  expect(await status("UI-303", row(short, tall))).toBe("fail");
  expect(await status("UI-303", row(short, tall, "start"))).toBe("pass");
  expect(await status("UI-303", row(short + '<p style="margin-top:60px">Last line</p>', short + '<p style="margin-top:100px">Last line</p>'))).toBe("pass");
  const pinned = row(short, tall).replace(short, `<div style="display:flex;flex-direction:column;height:100%">${short}<button style="margin-top:auto">Apply</button></div>`);
  expect(await status("UI-303", pinned)).toBe("pass");
});

test("UI-303 allows room that waits for items and panels that are not peers", async () => {
  expect(await status("UI-303", row("<h2>To do</h2><ul><li>One</li></ul>", tall))).toBe("pass");
  expect(await status("UI-303", row(short, tall, "stretch", "240px 1fr"))).toBe("not-applicable");
  expect(await status("UI-303", row('<h2>Signal</h2><canvas width="200" height="230"></canvas>', tall))).toBe("pass");
});

test("UI-016 leaves cards packed in columns and cards that end at their own choices", async () => {
  const cards = `<section class="card" style="break-inside:avoid;height:90px"><button>One</button></section><section class="card" style="break-inside:avoid;height:140px"><button>Two</button></section>`;
  expect(await status("UI-016", `<div style="column-count:2">${cards}</div>`)).toBe("not-applicable");
  expect(await status("UI-016", `<div style="display:flex;align-items:start">${cards}</div>`)).toBe("fail");
  const choices = (label: string) => `<div role="radiogroup"><button role="radio">Keep</button><button role="radio">${label}</button></div>`;
  const modules = (align: string) => `<div style="display:flex;align-items:${align}"><section class="card">${choices("On")}</section><section class="card">${choices("On")}<div style="height:90px"></div>${choices("Filter")}</section></div>`;
  expect(await status("UI-016", modules("start"))).toBe("pass");
});

test("UI-304 finds a label whose value is only a dash", async () => {
  for (const broken of [
    "<p>Last set: —. Input clock: —</p>",
    "<div><span>Last set:</span> <span>—</span></div>",
    "<output>Latency: --</output>",
    "<p>Input clock: – </p>",
    "<p>Clock: — <button>Retry</button></p>",
    '<p style="white-space:pre-line">Last set: —\nInput clock: —</p>',
    '<p><a href="#">Help</a> Clock: —</p>',
    '<section>Clock: —<p style="opacity:0">Ready</p></section>',
  ]) expect(await status("UI-304", broken)).toBe("fail");
  expect(((await run("UI-304", "<section><div><p>Last set: —</p></div></section>")) as { findings: unknown[] }).findings).toHaveLength(1);
});

test("UI-304 leaves dashes that carry meaning", async () => {
  for (const fine of [
    "<p>Last set: 120 BPM</p>",
    "<p>Offset: -5 ms</p>",
    "<p>Note: — as the manual says — this erases the loop.</p>",
    "<p>Range: 60–200</p>",
    "<p>Offset: <input value='4'> — <button>Reset</button></p>",
  ]) expect(await status("UI-304", fine)).toBe("pass");
  for (const skipped of [
    "<table><tr><th>Clock:</th><td>—</td></tr></table>",
    "<dl><dt>Clock:</dt><dd>—</dd></dl>",
    "<pre>name: --</pre>",
    ...["combobox", "button", "spinbutton", "option", "tab", "menuitemradio"].map((role) => `<div role="${role}" tabindex="0">Preset: —</div>`),
    '<div contenteditable="true">Preset: —</div>',
    "<details><summary>Preset: —</summary></details>",
    "<p>Nothing to read here</p>",
    '<section><p style="opacity:0">Clock: —</p></section>',
    '<section><p style="visibility:hidden">Clock: —</p></section>',
  ]) expect(await status("UI-304", skipped)).toBe("not-applicable");
});
