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

async function status(html: string, id = "UI-308") {
  await using page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<!doctype html><style>body{margin:20px;font:16px/20px sans-serif}</style>${html}`);
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  return (await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status;
}
const number = (label: string, attributes = 'min="0" max="100"') =>
  `<label>${label} <input type="number" value="40" ${attributes}></label>`;

test("UI-308 fails a bounded level that can only be typed", async () => {
  expect(await status(number("Volume"))).toBe("fail");
  expect(await status(number("Shadow opacity (%)"))).toBe("fail");
  expect(await status('<span id="mix">Mix</span><div role="spinbutton" tabindex="0" aria-labelledby="mix" aria-valuemin="0" aria-valuemax="127">64</div>')).toBe("fail");
});

test("UI-308 passes a level with a slider beside its field", async () => {
  const slider = '<input type="range" aria-label="Volume slider" min="0" max="100">';
  expect(await status(`<div>${number("Volume")}${slider}</div>`)).toBe("pass");
  expect(await status(`<div>${number("Volume")}<div role="slider" tabindex="0" aria-label="Volume knob" aria-valuenow="40">●</div></div>`)).toBe("pass");
  // A custom slider that hides its native input still has one.
  expect(await status(`<div>${number("Volume")}${slider.replace("<input", '<input style="opacity:0"')}</div>`)).toBe("pass");
});

test("UI-308 does not credit a slider that belongs to another field", async () => {
  const paired = `<div>${number("Volume")}<input type="range" aria-label="Volume slider"></div>`;
  expect(await status(`${paired}<div>${number("Opacity")}</div>`)).toBe("fail");
});

test("UI-308 does not credit an unrelated slider when the page has one field", async () => {
  const volume = `<section>${number("Volume")}</section>`;
  expect(await status(`${volume}<section><label>Brightness <input type="range"></label></section>`)).toBe("fail");
  expect(await status(`${volume}<section style="margin-top:400px"><input type="range" aria-label="Zoom"></section>`)).toBe("fail");
  expect(await status(`${volume}<section style="margin-left:900px"><input type="range" aria-label="Zoom"></section>`)).toBe("fail");
});

test("UI-308 accepts a nearby slider with no level name, or another word for the same level", async () => {
  expect(await status(`<div>${number("Volume")}<input type="range"></div>`)).toBe("pass");
  expect(await status(`<div>${number("Mix")}<input type="range" aria-label="Dry/Wet"></div>`)).toBe("pass");
  expect(await status(`<div>${number("Volume")}<input type="range" aria-label="Gain"></div>`)).toBe("fail");
  expect(await status(`<div>${number("Mix")}<input type="range" aria-label="Balance"></div>`)).toBe("fail");
});

test("UI-308 pairs fields and sliders that share one grid", async () => {
  const grid = (cells: string) => `<div style="display:grid;grid-template-columns:80px 80px 200px;gap:8px">${cells}</div>`;
  const row = (name: string, slider: string) =>
    `<label for="${name}">${name}</label><input id="${name}" type="number" min="0" max="100" value="40">${slider}`;
  const range = (name: string) => `<input type="range"${name && ` aria-label="${name}"`}>`;
  expect(await status(grid(row("Volume", range("Volume")) + row("Opacity", range("Opacity"))))).toBe("pass");
  expect(await status(grid(row("Volume", range("")) + row("Opacity", range(""))))).toBe("pass");
  expect(await status(grid(row("Volume", range("")) + row("Opacity", "<span></span>")))).toBe("fail");
  // Two channels with the same level: one slider can't serve both.
  expect(await status(`<div>${number("Volume")}${range("Volume")}</div><div style="margin-top:20px">${number("Volume")}</div>`)).toBe("fail");
});

test("UI-308 does not credit a slider nobody can move", async () => {
  expect(await status(`${number("Volume")}<input type="range" aria-label="Volume" disabled>`)).toBe("fail");
  expect(await status(`${number("Volume")}<input type="range" aria-label="Volume" style="visibility:hidden">`)).toBe("fail");
  expect(await status(`${number("Volume")}<fieldset disabled><input type="range" aria-label="Volume"></fieldset>`)).toBe("fail");
  expect(await status(`${number("Volume")}<div role="slider" aria-label="Volume" aria-disabled="true">●</div>`)).toBe("fail");
});

test("UI-308 ignores fields that are not levels when it pairs a slider", async () => {
  const slider = '<input type="range" style="margin-left:40px">';
  expect(await status(`<div style="display:flex">${number("Volume")}${slider}<input aria-label="Preset name"></div>`)).toBe("pass");
});

test("UI-308 leaves a field nobody can edit alone", async () => {
  const custom = (attributes: string) =>
    `<div role="spinbutton" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" ${attributes}>40</div>`;
  expect(await status(custom('tabindex="0"'))).toBe("fail");
  expect(await status(custom('aria-disabled="true"'))).toBe("not-applicable");
  expect(await status(`<div role="group" aria-disabled="true">${custom("")}</div>`)).toBe("not-applicable");
  expect(await status(`<div inert>${number("Volume")}</div>`)).toBe("not-applicable");
  expect(await status(`<div style="opacity:0">${number("Volume")}</div>`)).toBe("not-applicable");
});

test("UI-308 leaves counts, measurements and read-only values alone", async () => {
  expect(await status(number("Guests"))).toBe("not-applicable");
  expect(await status(number("Volume in liters", 'min="0"'))).toBe("not-applicable");
  expect(await status(number("Mixer channels"))).toBe("not-applicable");
  expect(await status(number("Volume", 'min="0" max="100" readonly'))).toBe("not-applicable");
});
