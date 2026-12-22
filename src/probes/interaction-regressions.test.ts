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

test("UI-218 measures focus on a field frame and inside nested documents", async () => {
  const field = '<style>input{outline:none}label{display:inline-flex}label:focus-within{outline:2px solid Highlight}</style><label><input></label>';
  expect((await runProbe(field, "UI-218")).status).toBe("pass");
  expect((await runProbe(field.replace("2px solid", "1px solid"), "UI-218")).status).toBe("fail");
  const nested = `<iframe srcdoc="<button style='outline:2px solid Highlight'>First</button><button style='outline:none'>Next</button>"></iframe>`;
  expect((await runProbe(nested, "UI-218")).status).toBe("fail");
  expect((await runProbe(nested.replace("outline:none", "outline:auto"), "UI-218")).status).toBe("pass");
  const chart = (x: number) => `<svg width="100" height="60">
    <style>.halo{display:none}circle:focus + .halo{display:block}</style>
    <circle tabindex="0" style="outline:none" cx="25" cy="25" r="8"/>
    <circle class="halo" aria-hidden="true" cx="${x}" cy="25" r="10" fill="none" stroke="Highlight" stroke-width="2"/>
  </svg>`;
  const editor = field.replace("<input>", '<div contenteditable="true" style="outline:none">Type here</div>');
  expect((await runProbe(editor, "UI-218")).status).toBe("pass");
  expect((await runProbe(editor.replace("2px solid", "1px solid"), "UI-218")).status).toBe("fail");
  expect((await runProbe(chart(25), "UI-218")).status).toBe("pass");
  const marker = '<circle aria-hidden="true" cx="25" cy="25" r="2.5" fill="none" stroke="Highlight" stroke-width="2"/>';
  const edge = chart(29).replace(".halo{", ".halo,.halo + circle{").replace(" + .halo{", " + .halo, circle:focus ~ circle{").replace("</svg>", marker + "</svg>");
  expect((await runProbe(edge, "UI-218")).status).toBe("pass");
  expect((await runProbe(chart(29), "UI-218")).status).toBe("fail");
  expect((await runProbe(chart(55), "UI-218")).status).toBe("fail");
  expect((await runProbe(chart(25).replace("display:none", "display:block"), "UI-218")).status).toBe("fail");
});

test("UI-224 measures each opened menu independently and respects its scrollport", async () => {
  const fixture = (covered: boolean) => `<button aria-haspopup="listbox" aria-expanded="false" onclick="const open=this.getAttribute('aria-expanded')!=='true';this.setAttribute('aria-expanded',String(open));document.getElementById('list').hidden=!open">Open</button><div id="list" role="listbox" hidden style="position:absolute;top:40px;height:30px;width:100px;overflow:auto"><div role="option" style="height:30px">First</div><div role="option" style="height:30px">Second</div></div><button aria-haspopup="menu" aria-expanded="false" onclick="const open=this.getAttribute('aria-expanded')!=='true';this.setAttribute('aria-expanded',String(open));document.getElementById('menu').hidden=!open">More</button><div id="menu" role="menu" hidden style="position:absolute;top:40px;background:white"><div role="menuitem">Action</div></div>${covered ? '<div style="position:absolute;top:40px;left:0;width:120px;height:30px;background:red;z-index:2"></div>' : ''}`;
  expect((await runProbe(fixture(false), "UI-224")).status).not.toBe("fail");
  expect((await runProbe(fixture(true), "UI-224")).status).toBe("fail");
});

for (const covered of [false, true]) {
  test(`UI-224 inspects a lazy submenu and preserves its open parent (${covered ? "covered" : "clear"})`, async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<button id="parent" aria-haspopup="menu" aria-expanded="true" aria-controls="outer">Parent</button><div id="outer" role="menu" style="position:absolute;left:10px;top:40px;width:100px"><button role="menuitem" aria-haspopup="menu" aria-expanded="false" aria-controls="inner" onclick="toggle(this)">Nested menu</button></div>${covered ? '<div style="position:absolute;left:150px;top:40px;width:100px;height:30px;background:red;z-index:2"></div>' : ''}<script>function toggle(button){if(button.getAttribute('aria-expanded')==='true'){button.setAttribute('aria-expanded','false');document.getElementById('inner').remove()}else{button.setAttribute('aria-expanded','true');const menu=document.createElement('div');menu.id='inner';menu.setAttribute('role','menu');menu.style.cssText='position:absolute;left:150px;top:40px;width:100px';const item=document.createElement('div');item.setAttribute('role','menuitem');item.textContent='Nested';menu.append(item);document.body.append(menu)}}</script>`);
      const probe = allProbes.find((candidate) => candidate.id === "UI-224")!;
      const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
      expect(result.status).toBe(covered ? "fail" : "pass");
      expect(await page.locator("#parent").getAttribute("aria-expanded")).toBe("true");
    } finally { await page.close(); }
  });
}

const searchablePicker = (broken: boolean) => `<button id="trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="list">Apple</button><div id="panel" hidden><input id="search" role="combobox" aria-controls="list" aria-activedescendant="apple"><div id="list" role="listbox"><div id="apple" role="option">Apple</div><div id="banana" role="option">Banana</div></div></div><script>const t=document.getElementById('trigger'), p=document.getElementById('panel'), s=document.getElementById('search');t.onkeydown=e=>{if(['Enter','ArrowDown'].includes(e.key)){e.preventDefault();t.setAttribute('aria-expanded','true');p.hidden=false;s.focus()}};s.onkeydown=e=>{if(e.key==='ArrowDown')s.setAttribute('aria-activedescendant','banana');if(e.key==='Enter'){t.textContent=document.getElementById(s.getAttribute('aria-activedescendant')).textContent;t.setAttribute('aria-expanded','false');p.hidden=true;t.focus()}if(e.key==='Escape'){t.setAttribute('aria-expanded','false');p.hidden=true;t.focus()}};s.oninput=()=>{if(!${broken}) for(const o of document.querySelectorAll('[role=option]'))o.hidden=!o.textContent.toLowerCase().includes(s.value.toLowerCase())}</script>`;
for (const shared of [false, true]) for (const broken of [false, true]) {
  test(`UI-175 ${shared ? "shared initials" : "distinct initials"}, filtering ${broken ? "broken" : "working"}`, async () => {
    let html = searchablePicker(broken);
    html = shared ? html.replaceAll("Apple", "Grape").replaceAll("Banana", "Orange").replace("Orange</div>", 'Orange</div><div role="option">Mango</div>') : html.replaceAll("Banana", "Berry");
    expect((await runProbe(html, "UI-175")).status).toBe(broken ? "fail" : "pass");
  });
}
for (const broken of [false, true]) {
  test(`UI-175 replaces a retained search before testing ${broken ? "broken" : "working"} filtering`, async () => {
    const html = searchablePicker(broken).replace("s.focus()", "s.value='Banana';s.focus()");
    expect((await runProbe(html, "UI-175")).status).toBe(broken ? "fail" : "pass");
  });
  test(`UI-175 uses trigger-owned list when filtering is ${broken ? "broken" : "working"}`, async () => {
    const html = searchablePicker(broken).replace('id="search" role="combobox" aria-controls="list"', 'id="search" role="combobox"').replaceAll("Banana", "Berry");
    expect((await runProbe(html, "UI-175")).status).toBe(broken ? "fail" : "pass");
  });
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
  const slider = `<div role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50" style="cursor:grab;width:160px;height:20px"><span style="display:block;width:50%;height:100%"></span></div><style>[role=slider]:hover span { background: currentColor }</style>`;
  expect((await runProbe(slider, "UI-053")).status).not.toBe("fail");
  const ordinaryGrab = `<div onclick="void 0" style="cursor:grab;width:160px;height:20px">Drag</div>`;
  expect((await runProbe(ordinaryGrab, "UI-053")).status).toBe("fail");
});

test("UI-112 accepts a pointer proxy with one real keyboard target", async () => {
  const proxy = `<div style="cursor:pointer;padding:12px"><button type="button">Choose file</button></div>`;
  expect((await runProbe(proxy, "UI-112")).status).toBe("pass");
  const fake = `<div style="cursor:pointer;padding:12px">Choose file</div>`;
  expect((await runProbe(fake, "UI-112")).status).toBe("fail");
  const labelledToggle = `<h2 id="notifications">Notifications</h2><div role="group" style="cursor:pointer"><div role="switch" tabindex="0" aria-checked="true" aria-labelledby="notifications" style="width:40px;height:20px"></div></div>`;
  expect((await runProbe(labelledToggle, "UI-112")).status).not.toBe("fail");
  const presentational = `<div role="presentation" style="cursor:pointer"><span>Toggle</span></div>`;
  expect((await runProbe(presentational, "UI-112")).status).toBe("fail");
});

test("UI-233 ignores an independent fixed scroller but catches a contained one", async () => {
  const fixed = `<div style="position:fixed;inset:0"><div style="height:100px;overflow:auto"><div style="height:300px">Panel</div></div></div>`;
  expect((await runProbe(fixed, "UI-233")).status).toBe("pass");
  const pane = fixed.replace("inset:0", "inset:0;height:60px;overflow:auto");
  expect((await runProbe(pane, "UI-233")).status).toBe("fail");
  const modal = `<div style="height:60px;overflow:auto">${fixed}<div style="height:150px"></div></div>`;
  expect((await runProbe(modal, "UI-233")).status).toBe("pass");
  const contained = `<div style="height:200px;overflow:auto"><div style="transform:translateZ(0)"><div style="position:fixed;inset:0"><div style="height:100px;overflow:auto"><div style="height:300px">Panel</div></div></div></div><div style="height:300px"></div></div>`;
  expect((await runProbe(contained, "UI-233")).status).toBe("fail");
});
