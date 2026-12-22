import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { expandPanels, openablePanels } from "../verify/panels";
import { allProbes } from "./all";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser.close();
});

async function runProbe(html: string, id: string, url?: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    if (url) {
      await page.route(url, route => route.fulfill({ contentType: "text/html", body: html }));
      await page.goto(url);
    } else await page.setContent(html);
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

test("UI-214 distinguishes focus padding from real navigation overflow", async () => {
  const padded = `<header><div style="padding-bottom:6px;margin-bottom:-6px"><a href="#">Home</a></div></header>`;
  expect((await runProbe(padded, "UI-214")).status).toBe("pass");
  const emptyTail = `<header style="height:48px;overflow:hidden"><nav style="height:80px"><a href="#">Home</a><a href="#">Settings</a></nav></header>`;
  expect((await runProbe(emptyTail, "UI-214")).status).toBe("pass");
  const clipped = emptyTail.replace("height:80px", "height:80px;display:flex;align-items:flex-end");
  expect((await runProbe(clipped, "UI-214")).status).toBe("fail");
});

test("UI-223 allows a horizontal scroller with clipped vertical overflow but catches hidden horizontal overflow", async () => {
  const horizontal = `<div style="width:140px;height:48px;overflow-x:auto;overflow-y:hidden;white-space:nowrap"><span >A wide table row</span></div>`;
  expect((await runProbe(horizontal, "UI-223")).status).not.toBe("fail");
  const hidden = `<div style="width:140px;height:48px;overflow-x:hidden;overflow-y:visible;white-space:nowrap"><span >A clipped row</span></div>`;
  expect((await runProbe(hidden, "UI-223")).status).toBe("fail");
});

test("UI-220 measures text retained across inserted navigation and repeated instructions", async () => {
  const insert = (hide: string) => `<style>
    @media(max-width:500px){nav{display:none}}
    @media(min-width:501px){.mobile{display:none}${hide}}
    </style><main><h1>Review invoice and approve payment</h1><button class="mobile">Back</button>
    <nav>Home Projects Support Organization Billing</nav>
    <p>Confirm each payment method</p><p class="repeat">Confirm each payment method</p></main>`;
  expect((await runProbe(insert(""), "UI-220")).status).toBe("pass");
  for (const hidden of ["display:none", "opacity:0", "clip-path:inset(50%)", "height:0;overflow:hidden"]) {
    expect((await runProbe(insert(".repeat{" + hidden + "}"), "UI-220")).status).toBe("fail");
  }
});

test("UI-220 keeps landscape-only content and a temporary returning field, but catches a lost edit", async () => {
  const responsive = `<main>Title<input id="name"><p id="landscape">Landscape details</p></main><script>
    const main = document.querySelector('main');
    const field = document.querySelector('#name'); field.value = 'Ada';
    addEventListener('resize', () => {
      const narrow = innerWidth < 500;
      field.hidden = narrow;
      document.querySelector('#landscape').hidden = narrow;
      if (!narrow) field.hidden = false;
    });
  </script>`;
  expect((await runProbe(responsive, "UI-220")).status).not.toBe("fail");
  const lost = responsive.replace("if (!narrow) field.hidden = false;", "if (!narrow) field.remove();");
  expect((await runProbe(lost, "UI-220")).status).toBe("fail");
});

test("UI-074 excludes a focused expanded listbox from pinned chrome but measures a real oversized toolbar", async () => {
  const picker = `<main style="height:1200px"><div role="toolbar" style="position:sticky;top:0;height:80px;background:#fff">Toolbar</div><input id="search" role="combobox" aria-expanded="true" aria-controls="choices"><div id="choices" role="listbox" tabindex="-1" style="position:fixed;top:100px;left:0;width:100%;height:300px;background:#fff"><div role="option">One</div></div></main><script>search.focus()</script>`;
  expect((await runProbe(picker, "UI-074")).status).toBe("pass");
  const oversized = picker.replace("height:80px", "height:320px");
  expect((await runProbe(oversized, "UI-074")).status).toBe("fail");
});

test("UI-178 ignores labels behind inert or modal content but catches a broken association", async () => {
  const inert = `<div inert><label for="email">Email</label><input id="email"></div>`;
  expect((await runProbe(inert, "UI-178")).status).not.toBe("fail");
  const modal = `<label for="email">Email</label><input id="email"><dialog><p>Dialog</p></dialog><script>document.querySelector("dialog").showModal()</script>`;
  expect((await runProbe(modal, "UI-178")).status).not.toBe("fail");
  expect((await runProbe('<label for="missing">Email</label>', "UI-178")).status).toBe("fail");
});

test("UI-169 tolerates focus-driven geometry changes but catches a clipped focus ring", async () => {
  const moving = `<button id="move" style="margin:4px">Open</button><style>#move:focus{transform:translateY(20px);outline:3px solid #2563eb}</style>`;
  expect((await runProbe(moving, "UI-169")).status).toBe("pass");
  const clipped = `<div style="width:100px;height:32px;overflow:hidden"><button style="width:100px;height:32px;outline:3px solid #2563eb">Open</button></div>`;
  expect((await runProbe(clipped, "UI-169")).status).toBe("fail");
});

test("UI-130 accepts a parameter-matched deep-link search surface but catches an unsolicited modal", async () => {
  const requested = `<main><h1>Search</h1><dialog><input id="q" role="combobox" value="needle" aria-expanded="true" aria-controls="results"><div id="results" role="listbox"><div role="option">needle</div></div></dialog></main><script>document.querySelector("dialog").showModal();q.focus()</script>`;
  expect((await runProbe(requested, "UI-130", "https://example.test/search?q=needle")).status).not.toBe("fail");
  const unsolicited = `<main><h1>Home</h1><dialog>Install app</dialog><script>document.querySelector("dialog").showModal()</script></main>`;
  expect((await runProbe(unsolicited, "UI-130")).status).toBe("fail");
});

test("disclosure discovery leaves the content open without a synthetic hover on the trigger", async () => {
  await using page = await browser.newPage();
  await page.setContent('<details><summary>Input</summary>Value</details>');
  const scope = page.locator("body");
  const { panels } = await openablePanels(scope);
  expect(panels).toHaveLength(1);
  const { steps } = await expandPanels(page, scope, panels);
  expect(steps[0]?.ok).toBe(true);
  expect(await page.locator("details[open]").count()).toBe(1);
  expect(await page.locator("summary:hover").count()).toBe(0);
});
