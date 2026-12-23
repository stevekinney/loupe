// Layouts that work as designed and once failed, each beside the near misses that must still fail.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { observeControls } from "./observations";
import { allProbes } from "./all";
import { missingPageProblems } from "./not-found";

let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch();
  // One page for every case: opening one each is most of the time a case takes.
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

async function status(id: string, html: string): Promise<string> {
  await page.setContent(`<main style="background:#fff;padding:40px">${html}</main>`);
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  return (await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status;
}

const hidden = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
const oneField = (button: string, extra = "", label = `<label for="f" style="${hidden}">Capture a task</label>`) =>
  `<form style="display:flex">${label}<input id="f" type="text" placeholder="What’s on your mind?">${extra}${button}</form>`;

test("UI-041 accepts one field that the button beside it names", async () => {
  expect(await status("UI-041", oneField("<button>Capture</button>"))).toBe("pass");
  expect(await status("UI-041", oneField('<input type="submit" value="Search">'))).toBe("pass");
});

test("UI-041 still wants a visible label when the button can't stand in for one", async () => {
  for (const html of [
    oneField(""),
    oneField("<button>Continue</button>"),
    oneField('<button aria-label="Capture"><svg width="16" height="16"></svg></button>'),
    oneField('<button type="button">Capture</button>'),
    oneField("<button>Capture</button>", '<input type="text" aria-label="Note">'),
    oneField("<button>Capture</button>", "", ""),
    oneField('<button style="margin-top:80px">Capture</button>'),
    oneField('<button style="margin-left:300px">Capture</button>'),
    oneField('<button style="opacity:0">Capture</button>'),
    oneField('<span style="opacity:0"><button>Capture</button></span>'),
    oneField('<button style="font-size:0;padding:9px 30px">Capture</button>'),
    oneField('<button style="color:transparent">Capture</button>'),
    `<form><label for="p" style="${hidden}">Password</label><input id="p" type="password"><button>Sign in</button></form>`,
  ]) expect(await status("UI-041", html)).toBe("fail");
});

const switcher = ({ track = "#555", thumb = "#555", name = 'aria-label="Light"', at = 3, pseudo = false, fill = "transparent", hide = "" } = {}) => `
  <style>.t{position:relative;display:inline-flex;padding:2px;border:1px solid ${pseudo ? "transparent" : track};border-radius:99px}
  ${pseudo ? `.t::before{content:"";position:absolute;inset:-1px;border:1px solid ${track};border-radius:99px;background:${fill};${hide}}` : ""}
  .t button{width:34px;height:26px;border:0;padding:0;background:transparent;position:relative}
  .t span{position:absolute;top:2px;left:${at - 1}px;width:34px;height:26px;border-radius:99px;box-shadow:inset 0 0 0 1px ${thumb}}</style>
  <div class="t" role="radiogroup" aria-label="Theme"><span aria-hidden="true"></span>
  <button role="radio" aria-checked="true" ${name}><svg width="15" height="15"></svg></button><button role="radio" aria-checked="false" aria-label="Dark"><svg width="15" height="15"></svg></button></div>`;

test("UI-264 measures the track and the thumb of an icon-only segmented control", async () => {
  expect(await status("UI-264", switcher())).toBe("pass");
  expect(await status("UI-264", switcher({ pseudo: true }))).toBe("pass");
  // A thumb may overhang the segment it marks, as when a touch target is wider than what is drawn.
  expect(await status("UI-264", switcher({ at: 10 }))).toBe("pass");
});

test("UI-264 still fails an icon-only segmented control with a faint part", async () => {
  for (const html of [
    switcher({ track: "#ddd" }),
    switcher({ track: "#ddd", pseudo: true }),
    switcher({ thumb: "#ddd" }),
    // The thumb is told apart from the track it lies on, not from the page behind both.
    switcher({ pseudo: true, fill: "#555", thumb: "#555" }),
  ]) expect(await status("UI-264", html)).toBe("fail");
});

test("UI-264 still fails when the track or the thumb isn't really painted there", async () => {
  for (const html of [
    // A track that isn't painted marks nothing.
    switcher({ pseudo: true, hide: "visibility:hidden" }),
    switcher({ pseudo: true, hide: "opacity:0" }),
    switcher({ pseudo: true, hide: "display:none" }),
    // Nor does one that is painted somewhere other than around the segments.
    ...["transform:translateX(300px)", "translate:0 60px", "scale:.2", "rotate:90deg", "clip-path:inset(50%)", "inset:-1px -90px -1px 60px",
      "inset:40px -1px -40px", "margin-left:200px", "inset:auto -1px -6px;height:2px"].map((hide) => switcher({ pseudo: true, hide })),
    // An option with a fill of its own covers a thumb drawn behind it.
    `${switcher()}<style>.t button{background:#fff}</style>`,
    // Fading the control fades its painted track too.
    `<div class="faded">${switcher({ pseudo: true, thumb: "#000" })}</div><style>.faded .t{opacity:.5}</style>`,
    // A see-through track lets the group's own fill through, so this dark thumb is lost against it.
    `<div class="dark">${switcher({ pseudo: true, fill: "#fff", hide: "opacity:.1", thumb: "#222" })}</div><style>.dark .t{background:#000}</style>`,
    switcher({ name: "" }),
    switcher({ at: 37 }),
  ]) expect(await status("UI-264", html)).toBe("fail");
});

async function missing(links: string): Promise<string[]> {
  const page = await browser.newPage();
  try {
    await page.route("**/*", (route) => route.fulfill({ status: 404, contentType: "text/html", body: `<header><a href="/inbox">Barnegat</a></header>
      <main><h1>We couldn’t find that</h1><p>The page may have moved, or the link is wrong.</p>${links}</main>` }));
    await page.goto("http://loupe.test/nowhere");
    return await missingPageProblems(page);
  } finally {
    await page.close();
  }
}

test("UI-068 accepts home and one more place to go when there is no search", async () => {
  expect(await missing('<a href="/">Go to Home</a><a href="/inbox">Go to your Inbox</a>')).toEqual([]);
  expect(await missing('<a href="/">Go to Home</a><input type="search">')).toEqual([]);
});

test("UI-068 still reports a missing page that leads nowhere useful", async () => {
  const nowhere = "no visible, enabled search field, and no other place to go in the main content";
  expect(await missing('<a href="/">Go to Home</a>')).toEqual([nowhere]);
  for (const link of ["/nowhere", "#top", "/", "https://example.com/help", "javascript:history.back()"])
    expect(await missing(`<a href="/">Go to Home</a><a href="${link}">Elsewhere</a>`)).toEqual([nowhere]);
  expect(await missing('<a href="/">Go to Home</a><a href="/inbox" style="visibility:hidden">Inbox</a>')).toEqual([nowhere]);
  // One link is one place to go, whether or not home is the root, and however often it is repeated.
  expect(await missing('<a href="/dashboard">Back home</a>')).toEqual([nowhere]);
  expect(await missing('<a href="/dashboard">Home</a><a href="/dashboard?from=404">Dashboard</a>')).toEqual([nowhere]);
  expect(await missing('<a href="/dashboard">Back home</a><a href="/inbox">Go to your Inbox</a>')).toEqual([]);
  expect(await missing('<a href="/inbox">Go to your Inbox</a>')).toEqual(["no visible link to the home page"]);
});

// A page with a section menu, and room for whatever pushes it. The notice sits above the page, in the page or over it.
const sections = (above = "", inside = "", style = "") => `<div style="display:grid;grid-template-columns:200px 1fr;align-items:start">
  <nav aria-label="Main"><a href="/" aria-current="page">Home</a><a href="/settings">Settings</a></nav>
  <div>${above}<header style="height:50px">Settings</header><main style="${style}">${inside}
    <div role="tablist" aria-label="Sections"><button role="tab" aria-selected="true">General</button><button role="tab" aria-selected="false">Data</button></div>
  </main></div></div>`;
const notice = '<div role="status" style="height:45px">You’re offline.</div>';

async function statusAfter(before: string, after: string, scroll = 0): Promise<string> {
  await page.setContent("<!doctype html>" + before);
  const scope = page.locator("body");
  const peer = await scope.evaluate(observeControls);
  expect(peer.bars.length).toBeGreaterThan(0);
  await page.setContent("<!doctype html>" + after);
  if (scroll) expect(await page.locator("#panel").evaluate((node, by) => (node.scrollTop = by), scroll)).toBe(scroll);
  const probe = allProbes.find((candidate) => candidate.id === "UI-290")!;
  return (await probe.run({ page, scope, mode: "fixture", peers: [peer] })).status;
}

test("UI-290 lets a status message above the page move the page's own sections", async () => {
  const status = [sections(), sections(notice), sections('<div role="alert" style="height:99px">You’re signed out.</div>'),
    sections(`<div role="status">${notice}${notice}</div>`), sections('<div role="status"></div>')];
  for (const before of status) for (const after of status) expect(await statusAfter(before, after)).toBe("pass");
});

test("UI-290 still fails sections that move for any other reason", async () => {
  for (const after of [
    // Something else above the page, or a message inside it.
    sections('<div style="height:45px">Filters</div>'),
    sections('<div role="toolbar" style="height:45px"><button>Filter</button></div>'),
    sections("", notice),
    // A message that covers the page doesn't explain a page that moved.
    sections(notice.replace("height", "position:absolute;height"), "", "margin-top:45px"),
    // More movement than the message accounts for, above the page or in it.
    sections(notice, "", "margin-top:8px"),
    sections(notice, "", "padding-top:8px"),
    sections(notice, "", "padding-left:8px"),
    // The main navigation never moves.
    `${notice}${sections()}`,
  ]) expect(await statusAfter(sections(), after)).toBe("fail");
});

test("UI-290 gives no allowance to sections that are pinned outside the page", async () => {
  const pinned = (position: string, above = "", top = 60) => sections(above).replace('role="tablist"', `role="tablist" style="position:${position};top:${top}px"`);
  for (const position of ["fixed", "absolute"]) {
    expect(await statusAfter(pinned(position), pinned(position, notice))).toBe("pass");
    expect(await statusAfter(pinned(position), pinned(position, notice, 105))).toBe("fail");
  }
});

test("UI-290 measures a pushed page the same way inside a scrolled panel", async () => {
  const panel = (above = "", style = "") => `<div id="panel" style="height:300px;overflow:auto">${sections(above, "", style)}<div style="height:900px"></div></div>`;
  expect(await statusAfter(panel(), panel(notice), 20)).toBe("pass");
  expect(await statusAfter(panel(), panel(notice, "margin-top:8px"), 20)).toBe("fail");
});

test("UI-290 passes sections held at the bottom of the window when a message appears", async () => {
  const held = (above = "") => sections(above, '<div style="height:2000px"></div>').replace('role="tablist"', 'role="tablist" style="position:sticky;bottom:0"');
  expect(await statusAfter(held(), held(notice))).toBe("pass");
});
