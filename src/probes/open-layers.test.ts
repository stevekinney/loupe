import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { selectProbes } from "../cli/run-probes";
import { captureCell, isModalOpen } from "../verify/capture-cell";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

/** Ways a closed drawer stays in the page, and ways an open one is built. */
const closed = {
  invisible: "visibility:hidden;position:fixed;inset:0",
  "faded out": "opacity:0;pointer-events:none;position:fixed;inset:0",
  "off the left": "position:fixed;inset:0;transform:translateX(-100%)",
  "off the bottom": "position:fixed;inset:0;transform:translateY(100%)",
};
const open = {
  "over the page": "position:fixed;inset:0;background:white",
  "at one side": "position:fixed;inset:0 auto 0 0;width:200px;background:white",
  "further down the page": "margin-top:2000px",
};
const drawer = (style: string, content = "Menu", attributes = "") =>
  `<div role="dialog" aria-modal="true" aria-label="Menu" ${attributes} style="${style}">${content}</div>`;

test("UI-105 follows a fixed dialog's actual containing block across overflow wrappers", async () => {
  const panel = drawer("position:fixed;top:16px;left:12px;height:120px;width:180px", "<button>Accept</button>");
  const shell = (style: string) => `<div style="height:0;overflow:hidden;${style}">${panel}</div>`;
  expect((await run("UI-105", shell(""))).status).toBe("pass");
  expect((await run("UI-105", shell("position:relative"))).status).toBe("pass");
  expect((await run("UI-105", shell("transform:translateZ(0)"))).status).toBe("fail");
  expect((await run("UI-105", shell("contain:paint"))).status).toBe("fail");
  expect((await run("UI-105", `<div style="transform:translateZ(0)">${shell("")}</div>`)).status).toBe("pass");
});

test("UI-105 skips only the wrappers outside an absolute dialog's containing block", async () => {
  const dialog = drawer("position:absolute;top:16px;left:12px;height:120px;width:180px", "<button>Accept</button>");
  const shell = (css: string) => `<div style="height:0;overflow:hidden;${css}">${dialog}</div>`;
  expect((await run("UI-105", shell(""))).status).toBe("pass");
  expect((await run("UI-105", shell("position:relative"))).status).toBe("fail");
  expect((await run("UI-105", `<div style="position:relative;height:0;overflow:hidden">${shell("")}</div>`)).status).toBe("fail");
});

test("UI-105 measures scaled clipping in viewport pixels and scrolls in layout pixels", async () => {
  const scaled = (scale: number, overflow: string, gap: number) =>
    drawer(`position:fixed;top:0;left:0;width:150px;height:105px;transform-origin:0 0;transform:scale(${scale})`,
      `<div style="height:100px;overflow:${overflow};border:2px solid"><div style="height:${gap}px"></div><button style="display:block;height:20px">Accept</button><div style="height:180px"></div></div>`);
  expect((await run("UI-105", scaled(2, "hidden", 60))).status).toBe("pass");
  expect((await run("UI-105", scaled(0.5, "hidden", 125))).status).toBe("fail");
  for (const scale of [0.5, 2])
    expect((await run("UI-105", scaled(scale, "auto", 200))).status).toBe("pass");
});

test("UI-105 uses the visible part of an oversized inner scrollport", async () => {
  const clipped = (tail: number, overflow = "hidden") =>
    drawer(`position:fixed;top:0;left:8px;width:200px;height:100px;overflow:${overflow}`,
      `<div style="height:200px;overflow:auto"><div style="height:120px"></div><button style="display:block;height:20px">Accept</button><div style="height:${tail}px"></div></div>`);
  expect((await run("UI-105", clipped(200))).status).toBe("pass");
  expect((await run("UI-105", clipped(90))).status).toBe("fail");
  expect((await run("UI-105", clipped(0, "auto"))).status).toBe("pass");
});

test("UI-105 requires enough scroll travel for dialog links and buttons", async () => {
  const clipped = drawer("position:fixed;top:50px;height:240px;width:280px;overflow:auto", '<div style="height:208px"></div><a href="#" style="display:block;height:20px">Footer</a><div style="height:14px"></div>');
  const result = await run("UI-105", clipped);
  expect(result.status).toBe("fail");
  expect(JSON.stringify(result)).toContain("Footer");
  const nested = drawer("position:fixed;top:0;height:240px;width:280px", '<div style="height:200px;overflow:auto;scroll-behavior:smooth"><div style="height:300px"></div><a href="#">Footer</a><button>Accept</button></div>');
  expect((await run("UI-105", nested)).status).toBe("pass");
  const distant = drawer("position:fixed;top:0;height:200px;width:280px;overflow:auto",
    '<div style="height:700px"></div><div style="height:120px;overflow:auto"><div style="height:20px"></div><button>Accept</button><div style="height:500px"></div></div>');
  expect((await run("UI-105", distant)).status).toBe("pass");
  const wrapped = (display: string) => drawer(
    "position:fixed;top:0;height:240px;width:280px",
    '<span style="display:' + display + ';height:1px;overflow:hidden"><button>Accept</button></span>',
  );
  expect((await run("UI-105", wrapped("inline"))).status).toBe("pass");
  expect((await run("UI-105", wrapped("contents"))).status).toBe("pass");
  expect((await run("UI-105", wrapped("block"))).status).toBe("fail");
});

/** Runs one rule on a page with an address, so it can reload, and returns what the rule and the page say. */
async function run(id: string, html: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.route("http://pages.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><title>Page</title><script>window.presses = []; addEventListener("click", (event) => presses.push(event.target.closest("button")?.textContent), true)</script><body>${html}</body></html>`,
      }),
    );
    await page.goto("http://pages.test/");
    const result = await selectProbes(id)[0]!.run({ page, scope: page.locator("body"), mode: "page" });
    return { ...result, presses: await page.evaluate(() => (window as unknown as { presses?: string[] }).presses ?? []) };
  } finally {
    await page.close();
  }
}

describe("a capture", () => {
  const capture = async (style: string) => {
    const folder = mkdtempSync(join(tmpdir(), "loupe-open-"));
    try {
      mkdirSync(join(folder, "captures"));
      mkdirSync(join(folder, "boxes"));
      const html = `<!doctype html><body style="margin:0"><div style="height:3000px">Orders</div>${drawer(style)}`;
      const cell = await captureCell(browser, folder, { name: "orders", url: "data:text/html," + encodeURIComponent(html) }, 375, "light");
      return { viewportOnly: cell.viewportOnly ?? false, sliced: (cell.slices ?? []).length > 1 };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  for (const [state, style] of Object.entries(closed))
    test(`takes the full page behind a drawer that is ${state}`, async () => {
      expect(await capture(style)).toEqual({ viewportOnly: false, sliced: true });
    });
  for (const state of ["over the page", "at one side"] as const)
    test(`keeps to the window when a drawer is open ${state}`, async () => {
      expect(await capture(open[state])).toEqual({ viewportOnly: true, sliced: false });
    });
});

test("a layer counts as open when it can be seen, wherever it is on the page", async () => {
  const page = await browser.newPage();
  const states = async (styles: Record<string, string>) => {
    const found: Record<string, boolean> = {};
    for (const [state, style] of Object.entries(styles)) {
      await page.setContent(`<p>Orders</p>${drawer(style)}`);
      found[state] = await isModalOpen(page);
    }
    return found;
  };
  const all = (styles: Record<string, string>, value: boolean) =>
    Object.fromEntries(Object.keys(styles).map((state) => [state, value]));
  try {
    expect(await states(closed)).toEqual(all(closed, false));
    expect(await states(open)).toEqual(all(open, true));
    await page.setContent(drawer("", `<div style="${open["at one side"]}">Menu</div>`));
    expect(await isModalOpen(page)).toBe(true);
    await page.setContent(drawer(open["over the page"], "Menu", "inert"));
    expect(await isModalOpen(page)).toBe(false);
  } finally {
    await page.close();
  }
});

test("does not treat an ordinary disclosure as a menu or modal", async () => {
  const disclosure = `
    <button id="toggle" aria-expanded="false" aria-controls="panel" onclick="const panel = document.getElementById('panel'); const open = panel.hidden; panel.hidden = !open; this.setAttribute('aria-expanded', String(open))">Details</button>
    <div id="panel" hidden><h2>Details</h2><button id="close" onclick="document.getElementById('panel').hidden = true">Close details</button></div>
  `;
  expect((await run("UI-079", disclosure)).status).toBe("not-applicable");
  expect((await run("UI-171", disclosure)).status).toBe("not-applicable");
  expect((await run("UI-173", disclosure)).status).toBe("not-applicable");
});

test("UI-079 only activates announced menus and preserves an already-open one", async () => {
  const disclosure = `<button aria-expanded="false" aria-controls="details" onclick="window.disclosureClicks=(window.disclosureClicks||0)+1">Details</button><div id="details" hidden>Details</div>`;
  const ignored = await run("UI-079", disclosure);
  expect(ignored.status).toBe("not-applicable");
  expect(ignored.presses).toEqual([]);

  const obscured = `<button aria-haspopup="menu" aria-controls="menu">Open menu</button><div id="menu" role="menu" style="position:fixed;inset:20px;background:white"><button role="menuitem">Item</button></div><div style="position:fixed;inset:20px;background:black;z-index:2"></div>`;
  const covered = await run("UI-079", obscured);
  expect(covered.status).toBe("fail");
  expect(covered.presses).toEqual([]);
});

for (const [state, style] of Object.entries(closed)) {
  test(`UI-079 opens a mounted menu that is ${state} before sampling it`, async () => {
    const menu = (action: string) => `<button aria-haspopup="menu" aria-controls="popup" onclick="${action}">Options</button>
      <div id="popup" role="menu" style="${style}"><button role="menuitem">Item</button></div>`;
    const opened = await run("UI-079", menu("document.getElementById('popup').style.cssText='position:fixed;inset:60px'"));
    expect(opened.presses).toEqual(["Options"]);
    expect(opened.status).toBe("pass");
    const stuck = await run("UI-079", menu(""));
    expect(stuck.presses).toEqual(["Options"]);
    expect(stuck.status).toBe("not-verified");
  });
}

test("UI-079 finds portal-mounted and custom announced menus after activation", async () => {
  const portal = `<button aria-haspopup="menu" aria-controls="portal-menu" onclick="const menu=document.createElement('div');menu.id='portal-menu';menu.style='position:fixed;top:20px;left:20px;width:180px;height:120px;background:white';menu.innerHTML='<button>Item</button>';document.body.append(menu)">Open portal menu</button>`;
  expect((await run("UI-079", portal)).status).toBe("pass");

  const custom = `<button aria-haspopup="menu" aria-controls="custom-menu" onclick="document.getElementById('custom-menu').hidden=false">Open custom menu</button><div id="custom-menu" hidden style="position:fixed;top:20px;left:20px;width:180px;height:120px;background:white">Custom menu</div>`;
  expect((await run("UI-079", custom)).status).toBe("pass");
});

test("requires a real skip link to focus the main landmark", async () => {
  const good = `<a href="#main" style="position:absolute;left:-10000px" onfocus="this.style.left='0'" onclick="event.preventDefault();document.getElementById('main').focus()">Skip to content</a><button>First action</button><main id="main" tabindex="-1">Content</main>`;
  expect((await run("UI-120", good)).status).toBe("pass");

  const missing = `<button>First action</button><main id="main" tabindex="-1">Content</main>`;
  expect((await run("UI-120", missing)).status).toBe("fail");
});

test("keeps real hidden-focus failures while ignoring visible content", async () => {
  const hidden = `<div aria-hidden="true"><button>Hidden action</button></div><button>Visible action</button>`;
  expect((await run("UI-170", hidden)).status).toBe("fail");
  expect((await run("UI-170", `<button>Visible action</button>`)).status).toBe(
    "pass",
  );
});

test("does not spend 30 seconds trying to focus an inert opener", async () => {
  const started = Date.now();
  const result = await run(
    "UI-173",
    `<div inert><button>Open dialog</button></div><div role="dialog" hidden><button>Confirm</button></div>`,
  );
  expect(Date.now() - started).toBeLessThan(5000);
  expect(result.status).toBe("not-applicable");

  const modal = `<button onclick="const dialog = document.getElementById('dialog'); dialog.hidden = false; dialog.querySelector('button').focus()">Open dialog</button><div id="dialog" role="dialog" hidden><button>Confirm</button></div>`;
  expect((await run("UI-173", modal)).status).toBe("pass");
});

// Each of these rules looks for an open dialog. A closed one gave it a false alarm, or hid a real defect.
describe("a dialog that is closed but still in the page", () => {
  const away = closed["off the left"];
  const faded = closed["faded out"];

  test("is not a dialog on screen to UI-051, UI-096 and UI-105", async () => {
    const buttons = "<h2>Delete plan?</h2><button>OK</button><button>Cancel</button>";
    expect((await run("UI-051", drawer(open["over the page"], buttons))).status).toBe("fail");
    expect((await run("UI-051", drawer(away, buttons))).status).toBe("not-applicable");
    expect((await run("UI-096", drawer(open["over the page"]))).status).toBe("fail");
    expect((await run("UI-096", `<main>Orders</main>${drawer(away)}`)).status).toBe("pass");
    expect((await run("UI-105", drawer("opacity:0;position:fixed;top:0;height:2000px;width:300px"))).status).toBe("not-applicable");
  });

  test("is not one of two open dialogs to UI-075", async () => {
    const buttons = `<button aria-haspopup="dialog" onclick="document.getElementById('one').style.cssText = 'position:fixed;top:0'">Edit</button>`;
    const dialogs = `<div id="one" role="alertdialog" style="${faded}">One</div><div role="alertdialog" style="${faded}">Two</div>`;
    expect((await run("UI-075", buttons + dialogs)).status).toBe("pass");
  });

  test("has closed on Escape, for UI-102", async () => {
    const slides = `${drawer(open["over the page"], '<button style="height:32px">Close menu</button>', 'id="menu"')}<script>addEventListener("keydown", (event) => { if (event.key === "Escape") document.getElementById("menu").style.transform = "translateX(-100%)" })</script>`;
    expect(await run("UI-102", slides)).toMatchObject({ status: "pass" });
  });

  test("UI-119 distinguishes session search results from an expiry warning", async () => {
    const search = '<dialog open><input type="search"><div role="option">Review session</div></dialog>';
    const warning = '<dialog open>Your session will expire in 30 seconds</dialog>';
    expect(await run("UI-119", search)).toMatchObject({ status: "not-verified" });
    const notice = '<dialog open>Session search will continue in another tab</dialog><dialog open>The export is still working</dialog>';
    expect(await run("UI-119", notice)).toMatchObject({ status: "not-verified" });
    expect(await run("UI-119", search + warning)).toMatchObject({
      status: "fail",
      findings: [{ message: expect.stringContaining("no extend action") }],
    });
  });

  test("has not warned that the session ends, for UI-119", async () => {
    const session = `<textarea>Note</textarea>${drawer(faded, "Your session is about to expire <button>Stay signed in</button>")}<script>setTimeout(() => { document.querySelector("textarea").value = "" }, 60000)</script>`;
    expect(await run("UI-119", session)).toMatchObject({
      status: "fail",
      findings: [{ message: expect.stringContaining("with no dialog warning") }],
    });
  });

  test("counts as asking once it opens, for UI-192 and UI-196", async () => {
    const show = "document.getElementById('ask').style.cssText = 'position:fixed;top:0'";
    const ask = `<div id="ask" role="dialog" style="${faded}">Are you sure?</div>`;
    expect((await run("UI-196", `<button aria-disabled="true" style="cursor:not-allowed" onclick="${show}">Publish</button>${ask}`)).status).toBe("fail");
    const { status: _, presses: __, ...leaving } = await run("UI-192", `<textarea>Note</textarea><button onclick="${show}">Back</button>${ask}`);
    expect(JSON.stringify(leaving)).not.toContain("A leave control showed no confirmation");
  });

  test("gets no press on its Delete button from UI-065", async () => {
    const row = `<ul><li><span>Q3 plan</span> <button onclick="this.closest('li').remove()">Remove</button></li></ul>`;
    const { presses } = await run("UI-065", `${row}<div role="alertdialog" style="opacity:0;position:fixed;top:300px;left:0">Delete workspace? <button>Delete</button></div>`);
    expect(presses).toEqual(["Remove"]);
  });

  test("is not a menu under something else to UI-224", async () => {
    const menu = `<div role="menu" style="opacity:0;pointer-events:none;position:absolute;top:0;left:0"><button role="menuitem">Rename</button></div>`;
    expect((await run("UI-224", menu + `<main style="height:300px">Orders</main>`)).status).toBe("not-applicable");
  });
});

// UI-105 shrinks the window, which can leave an open dialog wholly above or below it. That is the defect, not a close.
describe("a dialog that was open before the window shrank", () => {
  const low = "position:fixed;top:600px;left:0;width:200px;height:100px";

  test("is still measured by UI-105 when the short window leaves it out of sight", async () => {
    const { status, ...rest } = await run("UI-105", drawer(low, "<button>Accept</button>"));
    expect(status).toBe("fail");
    expect(JSON.stringify(rest)).toContain("320x256");
    expect(JSON.stringify(rest)).toContain("320x568");
  });

  test("is left alone by UI-105 once the page closes it there", async () => {
    for (const close of ["visibility:hidden", "transform:translateX(-100%)"]) {
      const style = `<style>@media (max-width: 600px) { [role=dialog] { ${close} } }</style>`;
      expect({ close, status: (await run("UI-105", style + drawer(low, "<button>Accept</button>"))).status }).toEqual({ close, status: "pass" });
    }
  });
});

test("UI-171 observes focus after a detached dialog closes", async () => {
  const page = (restore: boolean) => `<main><button id="opener" onclick="const modal=document.getElementById('panel');modal.hidden=false;modal.querySelector('button').focus()">Display settings</button></main>
    <section role="dialog" id="panel" hidden><button onclick="this.parentElement.hidden=true;${restore ? "document.getElementById('opener').focus()" : ""}">Close</button></section>`;
  expect((await run("UI-171", page(true))).status).toBe("pass");
  expect((await run("UI-171", page(false))).status).toBe("fail");
});

test("announcing a dialog without revealing one cannot prove focus handling", async () => {
  const page = (move: boolean) => `<button id="show" aria-haspopup="dialog" onclick="const panel = document.getElementById('plain');panel.hidden=false;${move ? "panel.querySelector('button').focus()" : ""}">Show details</button>
    <div hidden id="plain"><button onclick="this.parentElement.hidden=true;document.getElementById('show').focus()">Close</button></div>`;
  expect((await run("UI-171", page(true))).status).toBe("not-verified");
  expect((await run("UI-173", page(true))).status).toBe("not-verified");
  expect((await run("UI-173", page(false))).status).toBe("fail");
});
