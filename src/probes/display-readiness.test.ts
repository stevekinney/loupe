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

test("UI-214 scales both axes of bars and their nested scrollports", async () => {
  const bar = (scale: number, body: string) =>
    `<header style="width:200px;border:2px solid;${scale < 1 ? "height:40px;" : ""}overflow:hidden;transform:scale(${scale});transform-origin:top left">${body}</header>`;
  expect((await measure("UI-214", bar(2, "<span>Title</span>"))).status).toBe("pass");
  const buttons = '<button style="width:150px">Action</button>'.repeat(5);
  expect((await measure("UI-214", bar(2, `<div style="white-space:nowrap;width:180px;overflow:auto">${buttons}</div>`))).status).toBe("pass");
  expect((await measure("UI-214", bar(0.5, '<button style="margin-top:35px">Exit</button>'))).status).toBe("fail");
  expect((await measure("UI-214", bar(0.5, '<button style="margin-left:210px">Exit</button>'))).status).toBe("fail");
});

test("UI-214 measures nested scrolling controls through the viewport that paints them", async () => {
  const buttons = '<button style="width:150px">Action</button>'.repeat(5);
  const bar = (css: string) => `<header><div style="white-space:nowrap;width:200px;${css}">${buttons}</div></header>`;
  expect((await measure("UI-214", bar("overflow:auto"))).status).toBe("pass");
  expect((await measure("UI-214", bar("overflow:visible"))).status).toBe("fail");
  expect((await measure("UI-214", bar("overflow:hidden"))).status).toBe("fail");
  expect((await measure("UI-214", bar("overflow:auto;margin-left:550px"))).status).toBe("fail");
});

test("UI-214 checks clipping on each axis without treating scrollable content as clipped", async () => {
  const wide = (overflow: string) => `<header style="width:300px;height:40px;overflow-x:${overflow};overflow-y:visible;white-space:nowrap"><span style="display:inline-block;width:500px;text-align:right">Beyond the edge</span></header>`;
  expect((await measure("UI-214", wide("hidden"))).status).toBe("fail");
  expect((await measure("UI-214", wide("auto"))).status).toBe("pass");
  const tall = (overflow: string) => `<header style="height:40px;overflow-y:${overflow}"><div style="height:80px;padding-top:50px">Beyond the edge</div></header>`;
  expect((await measure("UI-214", tall("hidden"))).status).toBe("fail");
  expect((await measure("UI-214", tall("auto"))).status).toBe("fail");
  expect((await measure("UI-214", `<nav style="max-height:40px;overflow-y:auto"><div style="height:80px;padding-top:50px">Reachable</div></nav>`)).status).toBe("pass");
  expect((await measure("UI-214", `<header style="height:40px;overflow-y:auto"><span>Title</span><div style="height:80px"></div></header>`)).status).toBe("pass");
  // Scrolling the bar to the end must not turn the same clipped rows into a pass.
  for (const position of [0, 20]) {
    const bar = (height: string) => `<header style="${height}:40px;overflow-y:auto"><div style="height:30px">First row</div><div style="height:30px">Second row</div></header><script>document.querySelector("header").scrollTop=${position}</script>`;
    expect((await measure("UI-214", bar("height"))).status).toBe("fail");
    expect((await measure("UI-214", bar("max-height"))).status).toBe("pass");
  }
  const bordered = (padding: number) => '<header style="height:40px;border-bottom:20px solid;overflow:hidden"><div style="padding-top:' + padding + 'px">Title</div></header>';
  expect((await measure("UI-214", bordered(30))).status).toBe("fail");
  expect((await measure("UI-214", bordered(5))).status).toBe("pass");
  const inline = '<header style="height:24px;overflow:hidden"><span style="font-size:40px;overflow:hidden">Title</span></header>';
  expect((await measure("UI-214", inline)).status).toBe("fail");
  const ellipsis = '<header><span style="display:block;width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">' + "A long title ".repeat(20) + '</span></header>';
  expect((await measure("UI-214", ellipsis)).status).toBe("pass");
  expect((await measure("UI-214", ellipsis.replace("overflow:hidden", "overflow:visible"))).status).toBe("fail");
  expect((await measure("UI-214", wide("visible"))).status).toBe("pass");
  expect((await measure("UI-214", wide("visible").replace("500px", "800px"))).status).toBe("fail");
});

test("UI-223 detects newly unreadable nested navigation labels while preserving intentional ellipses", async () => {
  const navigation = (width: number, label: string) => `<style>
    nav a { display:block; width:${width}px; font:12px/1.2 sans-serif }
    nav span { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  </style><nav><a href="#"><span>${label}</span></a></nav>`;
  expect((await measure("UI-223", navigation(50, "Reviews"))).status).toBe("fail");
  const scaled = (scale: number, width: number) => navigation(width, "Home")
    .replace("12px/1.2 sans-serif", "10px/1.2 monospace")
    .replace("<nav>", `<nav style="transform-origin:top left;transform:scale(${scale})">`);
  for (const scale of [0.5, 1, 2]) {
    expect((await measure("UI-223", scaled(scale, 32))).status).toBe("fail");
    expect((await measure("UI-223", scaled(scale, 40))).status).toBe("pass");
  }
  // Each initial takes multiple UTF-16 positions but renders as one character.
  for (const initial of ["A\u0301", "𝙰", "H\u200b"]) {
    const label = (width: number) => scaled(1, width).replace("Home", initial + "omes");
    expect((await measure("UI-223", label(32))).status).toBe("fail");
    expect((await measure("UI-223", label(46))).status).toBe("pass");
  }
  expect((await measure("UI-223", scaled(1, 46).replace("Home", "📦 Box"))).status).toBe("fail");
  expect((await measure("UI-223", scaled(1, 70).replace("Home", "📦 Box"))).status).toBe("pass");
  const tabular = navigation(44, "Hero").replace("12px/1.2 sans-serif", "13px/1.3 system-ui; font-variant-numeric: tabular-nums");
  expect((await measure("UI-223", tabular)).status).toBe("fail");
  expect((await measure("UI-223", navigation(120, "Reviews"))).status).toBe("pass");
  expect((await measure("UI-223", navigation(50, "A long intentionally truncated title"))).status).toBe("pass");
  expect((await measure("UI-223", `<div style="height:20px;overflow:hidden;font:12px/1.2 sans-serif">Clipped text</div>`)).status).toBe("fail");
  expect((await measure("UI-223", `<div style="overflow:hidden;font:12px/1.2 sans-serif">Flexible text</div>`)).status).toBe("pass");
  const select = (overflow: string) => `<div style="display:flex"><span style="display:block;overflow-x:clip;overflow-y:${overflow};font:13px/20px sans-serif">Selected value</span></div>`;
  expect((await measure("UI-223", select("visible"))).status).toBe("pass");
  expect((await measure("UI-223", select("hidden"))).status).toBe("fail");
});
