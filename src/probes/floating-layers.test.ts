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
  await using page = await browser.newPage();
  await page.setContent(html);
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  return await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
}

// A capture sheet: a modal dialog holds a text editor and its actions, and the editor's Insert Link box floats over
// both. The box is a non-modal dialog inside the editor's own frame.
type Sheet = { box?: string; boxStyle?: string; boxBody?: string; frame?: string; inFrame?: string; actionsStyle?: string };
const floating = "position:fixed;top:120px;left:40px;";
const surface = "background:#fff;border:1px solid #777;";
const linkFields = `<label>URL <input type="url" style="height:32px;border:1px solid #555"></label>`;
const linkActions = `<div style="position:relative;height:60px"><button style="margin:52px 0 0 180px;width:80px;height:28px">Insert</button></div>`;
const sheet = ({
  box = `role="dialog" aria-label="Insert Link"`,
  boxStyle = floating + surface,
  boxBody = linkFields + linkActions,
  frame = "border:1px solid #555",
  inFrame = "",
  actionsStyle = "",
}: Sheet = {}) => `<!doctype html><title>Capture</title><style>body{margin:0;background:#fff}button{box-sizing:border-box}</style>
<dialog id="sheet" aria-label="Capture" style="position:fixed;margin:0;top:20px;left:20px;width:600px;height:320px;padding:0;border:0;background:#fff">
  <div style="height:130px;${frame}">
    <div role="toolbar" style="height:36px"><button aria-label="Link">L</button></div>
    <div ${box} style="width:320px;height:120px;${boxStyle}">${boxBody}</div>
    ${inFrame}
    <div><div role="textbox" contenteditable="true" aria-label="Note" style="height:60px;border:0;outline:0">Ring the plumber</div></div>
  </div>
  <div style="margin-top:60px;padding-left:180px;${actionsStyle}"><button style="width:200px;height:32px">Add and capture another</button></div>
</dialog><script>document.querySelector("#sheet").showModal(); document.querySelector("[popover]")?.showPopover();</script>`;

const overlap = { status: "fail", findings: [expect.objectContaining({ message: expect.stringContaining("overlap by") })] };

test("UI-280 passes an open floating dialog or popover that covers an action beneath it", async () => {
  expect(await run("UI-280", sheet())).toEqual({ status: "pass" });
  expect(await run("UI-280", sheet({ box: "popover", boxStyle: `${floating}margin:0;padding:0;${surface}` }))).toEqual({ status: "pass" });
  // Positioning libraries often put the position on a wrapper around the dialog.
  const wrapped = `<div style="${floating}"><div role="dialog" aria-label="Insert Link" style="width:320px;height:120px;${surface}">${linkFields}${linkActions}</div></div>`;
  expect(await run("UI-280", sheet({ box: "", boxStyle: "position:absolute;width:0;height:0", boxBody: wrapped }))).toEqual({ status: "pass" });
});

test("UI-280 still fails two actions that overlap in one floating layer", async () => {
  const boxBody = `<div style="display:flex"><div style="width:60px"><button style="width:100px;height:28px">Cancel</button></div><button style="height:28px">Insert</button></div>`;
  expect(await run("UI-280", sheet({ boxBody }))).toMatchObject(overlap);
});

test("UI-280 still fails two separate floating layers whose actions overlap", async () => {
  const other = `<div role="dialog" aria-label="Mention" style="position:fixed;top:120px;left:40px;width:320px;height:120px;${surface}">${linkFields}${linkActions}</div>`;
  const result = await run("UI-280", sheet({ inFrame: other }));
  expect(result).toMatchObject(overlap);
});

test("UI-280 still fails a box that covers an action without being an open layer drawn on top of it", async () => {
  // A positioned box with no role, and a dialog that takes its place in the page.
  expect(await run("UI-280", sheet({ box: "" }))).toMatchObject(overlap);
  expect(await run("UI-280", sheet({ boxStyle: `margin:63px 0 -183px 20px;${surface}` }))).toMatchObject(overlap);
  // The covered action shows through the layer, or is painted over it.
  expect(await run("UI-280", sheet({ boxStyle: `${floating}border:1px solid #777` }))).toMatchObject(overlap);
  expect(await run("UI-280", sheet({ boxStyle: `${floating}${surface}opacity:0.5` }))).toMatchObject(overlap);
  expect(await run("UI-280", sheet({ actionsStyle: "position:relative;z-index:2" }))).toMatchObject(overlap);
});

test("UI-264 finds an editor's frame while its floating link box is open inside it", async () => {
  expect(await run("UI-264", sheet({ box: "hidden", boxStyle: "display:none", boxBody: "" }))).toEqual({ status: "pass" });
  expect(await run("UI-264", sheet())).toEqual({ status: "pass" });
  expect(await run("UI-264", sheet({ box: "popover", boxStyle: `${floating}margin:0;${surface}` }))).toEqual({ status: "pass" });
});

test("UI-264 still fails a field with no visible edge around an open floating layer", async () => {
  const note = { status: "fail", findings: [{ element: "div[role=textbox]" }] };
  expect(await run("UI-264", sheet({ frame: "border:1px solid #eee" }))).toMatchObject(note);
  // A second field that is part of the page, or in a box that is not a layer, still makes the frame a shared one.
  expect(await run("UI-264", sheet({ inFrame: `<input aria-label="Title" style="border:1px solid #555">` }))).toMatchObject(note);
  expect(await run("UI-264", sheet({ box: "" }))).toMatchObject(note);
  expect(await run("UI-264", sheet({ boxStyle: surface }))).toMatchObject(note);
  // The box's own field is still measured, and the editor's frame does not stand in for it.
  const faint = await run("UI-264", sheet({ boxStyle: `${floating}background:#fff;border:1px solid #eee`, boxBody: `<input aria-label="URL" style="border:1px solid #eee;outline:0">` }));
  expect(faint).toMatchObject({ status: "fail", findings: [{ element: "input" }] });
});
