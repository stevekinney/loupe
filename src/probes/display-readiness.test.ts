import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { probes } from "./categories/display";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser.close(); });

async function measure(id: string, html: string) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  try {
    await page.setContent(html);
    return await probes.find(probe => probe.id === id)!.run({ page, scope: page.locator("body"), mode: "page" });
  } finally { await page.close(); }
}

test("UI-265 waits for a transient drawer but reports content left transparent", async () => {
  const drawer = (reveals: boolean) => `<style>
    @media (prefers-reduced-motion: reduce) { #drawer { opacity: 0 } }
    @media (prefers-reduced-motion: reduce) { #drawer.ready { opacity: 1 } }
  </style><div id="drawer"><button>Open settings</button></div>
  <script>matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', e => {
    if (e.matches && ${reveals}) setTimeout(() => document.querySelector('#drawer').classList.add('ready'), 100);
  });</script>`;
  expect((await measure("UI-265", drawer(true))).status).toBe("pass");
  expect((await measure("UI-265", drawer(false))).status).toBe("fail");
});

test("UI-214 ignores empty overflow while detecting clipped text and controls", async () => {
  const bar = (content: string) => `<header style="height:40px;overflow:hidden">${content}</header>`;
  expect((await measure("UI-214", bar('<span>Title</span><div style="height:30px;padding-bottom:20px"></div>'))).status).toBe("pass");
  expect((await measure("UI-214", bar('<div style="padding-top:38px">Lost text</div>'))).status).toBe("fail");
  expect((await measure("UI-214", bar('<button style="margin-top:38px">Go</button>'))).status).toBe("fail");
});

test("UI-214 checks clipping on each axis without treating scrollable content as clipped", async () => {
  const wide = (overflow: string) => `<header style="width:300px;height:40px;overflow-x:${overflow};overflow-y:visible;white-space:nowrap"><span style="display:inline-block;width:500px;text-align:right">Beyond the edge</span></header>`;
  expect((await measure("UI-214", wide("hidden"))).status).toBe("fail");
  expect((await measure("UI-214", wide("auto"))).status).toBe("pass");
  const tall = (overflow: string) => `<header style="height:40px;overflow-y:${overflow}"><div style="height:80px;padding-top:50px">Beyond the edge</div></header>`;
  expect((await measure("UI-214", tall("hidden"))).status).toBe("fail");
  expect((await measure("UI-214", tall("auto"))).status).toBe("pass");
});
