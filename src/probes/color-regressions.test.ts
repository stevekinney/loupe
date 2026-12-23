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

async function runProbe(html: string, id: string, mode: "fixture" | "page" = "fixture", scopeSelector = "body") {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    const probe = allProbes.find((candidate) => candidate.id === id);
    if (!probe) throw new Error(`${id} probe missing`);
    return await probe.run({
      page,
      scope: page.locator(scopeSelector),
      mode,
      stepped: false,
    });
  } finally {
    await page.close();
  }
}

test("UI-032 measures gradient ink against the surface behind the glyphs", async () => {
  const text = (color: string) => `<p style="
    font: 700 16px sans-serif;
    background: linear-gradient(90deg, ${color}, ${color});
    background-clip: text;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  ">Gradient label</p>`;

  expect((await runProbe(text("white"), "UI-032")).status).toBe("fail");
  expect((await runProbe(text("color(display-p3 1 1 1)"), "UI-032")).status).toBe("fail");
  expect((await runProbe(text("black"), "UI-032")).status).toBe("pass");
  expect(
    (await runProbe(
      `<div style="background:linear-gradient(#fff,#fff)"><p style="color:black">Plain label</p></div>`,
      "UI-032",
    )).status,
  ).toBe("pass");
  const whiteGradient = `<p style="font:16px sans-serif;color:transparent;background:linear-gradient(white,white);background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent">Unreadable gradient</p>`;
  expect((await runProbe(whiteGradient, "UI-032")).status).toBe("fail");
  const inherited = (color: string) => `<div style="background:linear-gradient(${color},${color});background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent"><p>Inherited gradient label</p></div>`;
  expect((await runProbe(inherited("white"), "UI-032")).status).toBe("fail");
  expect((await runProbe(inherited("black"), "UI-032")).status).toBe("pass");
});

test("UI-032 measures a descendant fill and a gradient inherited outside the scope", async () => {
  const opaque = `<p style="color:black;-webkit-text-fill-color:black;background:linear-gradient(white,white);background-clip:text;-webkit-background-clip:text">Opaque text fill</p>`;
  expect((await runProbe(opaque, "UI-032")).status).toBe("pass");
  const filled = (fill: string) => opaque.replace("fill-color:black", "fill-color:" + fill);
  expect((await runProbe(filled("rgba(0,0,0,0.85)"), "UI-032")).status).toBe("pass");
  expect((await runProbe(filled("rgba(0,0,0,0.15)"), "UI-032")).status).toBe("fail");
  expect((await runProbe(filled("white"), "UI-032")).status).toBe("fail");
  const override = `<div style="background:linear-gradient(white,white);background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent"><p style="color:black;-webkit-text-fill-color:black">Override fill</p></div>`;
  expect((await runProbe(override, "UI-032")).status).toBe("pass");
  const outside = `<div style="background:linear-gradient(black,black);background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent"><div id="scope"><p>Scoped inherited gradient</p></div></div>`;
  expect((await runProbe(outside, "UI-032", "fixture", "#scope")).status).toBe("pass");
});

test("UI-037 does not count semantic state colors or labeled swatches", async () => {
  const semantic = `<div role="radiogroup">
    <button role="radio" aria-checked="true" style="background:#2563eb">On</button>
    <button role="radio" aria-checked="false" style="background:#dc2626">Off</button>
  </div>`;
  const swatches = `<button aria-label="Red" style="width:24px;height:24px;background:#dc2626;border-radius:50%"></button>
    <button aria-label="Blue" style="width:24px;height:24px;background:#2563eb;border-radius:50%"></button>`;
  expect((await runProbe(semantic + swatches, "UI-037")).status).toBe(
    "not-applicable",
  );
  expect(
    (
      await runProbe(
        `<button style="background:#2563eb">Save</button><button style="background:#dc2626">Delete</button><button style="background:#16a34a">Share</button><button style="background:#9333ea">Archive</button>`,
        "UI-037",
      )
    ).status,
  ).toBe("fail");
  const iconButtons = `<button aria-label="Save" style="width:24px;height:24px;background:#2563eb"><svg width="12" height="12"></svg></button>
    <button aria-label="Delete" style="width:24px;height:24px;background:#dc2626"><svg width="12" height="12"></svg></button>
    <button aria-label="Share" style="width:24px;height:24px;background:#16a34a"><svg width="12" height="12"></svg></button>
    <button aria-label="Archive" style="width:24px;height:24px;background:#9333ea"><svg width="12" height="12"></svg></button>`;
  expect((await runProbe(iconButtons, "UI-037")).status).toBe("fail");
});

test("UI-038 ignores swatches and dots but catches a bright widget surface", async () => {
  const marks = `<span aria-hidden="true" style="display:inline-block;width:6px;height:6px;background:#fff;border-radius:99px"></span>
    <span aria-label="Blue swatch" style="display:inline-block;width:20px;height:20px;border-radius:50%;background:#fff"></span>
    <span role="presentation" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#fff"></span>`;
  expect(
    (await runProbe(`<main style="background:#15181f">${marks}</main>`, "UI-038")).status,
  ).toBe("pass");
  expect(
    (
      await runProbe(
        `<main style="background:#15181f"><section style="background:#fff;padding:24px">Calendar</section></main>`,
        "UI-038",
      )
    ).status,
  ).toBe("fail");
  const meter = `<main style="background:#15181f"><div role="meter" aria-valuenow="60" style="width:120px;height:12px;background:#fff"><span style="display:block;width:60%;height:100%;background:#fff"></span></div></main>`;
  expect((await runProbe(meter, "UI-038")).status).toBe("pass");
});

test("UI-264 measures a spinbutton frame shared with its steppers, not the enclosing panel", async () => {
  const control = (edge: string, gap = 0) => `<div style="display:inline-flex;align-items:center;border:1px solid ${edge};background:white;gap:${gap}px">
    <input role="spinbutton" aria-label="Interval" style="width:30px;height:30px;border:0;background:transparent">
    <span>minutes</span><button aria-label="Decrease">−</button><button aria-label="Increase">+</button>
  </div>`;
  expect((await runProbe(control("#333"), "UI-264")).status).toBe("pass");
  for (const html of [control("#eee"), control("#333", 40), control("#333").replace("spinbutton", "textbox"),
    control("#333").replace("<span>minutes</span>", '<input aria-label="Other">')])
    expect((await runProbe(html, "UI-264")).status).toBe("fail");
});

test("UI-264 does not lend a toolbar edge to a distant numeric input", async () => {
  for (const direction of ["ltr", "rtl"]) {
    const toolbar = (middle: string) => `<div dir="${direction}" style="display:flex;width:360px;border:1px solid #333;background:white;align-items:center">
      <input type="number" aria-label="Amount" style="width:30px;height:30px;border:0;background:transparent">
      ${middle}<button>Save</button><button>Cancel</button>
    </div>`;
    const quantity = (middle: string) => toolbar(middle).replace("Save", "−").replace("Cancel", "+");
    for (const middle of ['<span style="flex:1"></span>', '<span style="margin-inline-end:auto">days</span>']) {
      expect((await runProbe(toolbar(middle), "UI-264")).status).toBe("fail");
      expect((await runProbe(quantity(middle), "UI-264")).status).toBe("fail");
    }
    const unit = '<span style="flex:1">days</span>';
    expect((await runProbe(toolbar(unit), "UI-264")).status).toBe("fail");
    expect((await runProbe(quantity(unit), "UI-264")).status).toBe("pass");
  }
});

test("UI-264 follows coincident editor layers to their frame without crediting a separate panel", async () => {
  const editor = (edge: string, padding = 0) => `<div style="width:240px;border:1px solid ${edge};padding:${padding}px">
    <div><div><div><textarea style="display:block;box-sizing:border-box;width:100%;border:0;background:transparent" aria-label="Text"></textarea></div></div></div>
  </div>`;
  expect((await runProbe(editor("#333"), "UI-264")).status).toBe("pass");
  for (const html of [editor("#eee"), editor("#333", 40)])
    expect((await runProbe(html, "UI-264")).status).toBe("fail");
});

test("UI-264 measures an enclosing frame and ignores a truly invisible control", async () => {
  const framed = `<div style="background:#fff;padding:4px;border:2px solid #333;width:220px">
    <input aria-label="Search" style="width:200px;border:0;outline:0;background:transparent">
  </div>`;
  expect((await runProbe(framed, "UI-264")).status).toBe("pass");

  const invisible = `<input aria-label="Search" style="opacity:0;width:200px;height:32px;border:0;background:transparent">`;
  expect((await runProbe(invisible, "UI-264")).status).toBe("not-applicable");

  const group = `<div role="radiogroup" style="border:2px solid #333;padding:4px;background:#fff;display:flex">
    <div role="radio" aria-checked="true" tabindex="0" style="width:80px;height:32px;border:0;background:transparent">One</div>
    <div role="radio" aria-checked="false" tabindex="-1" style="width:80px;height:32px;border:0;background:transparent">Two</div>
  </div>`;
  expect((await runProbe(group, "UI-264")).status).toBe("fail");
  const strip = group.replace("padding:4px;background:#fff;display:flex", "display:inline-flex;background:#fff")
    .replace("background:transparent", "background:#111;color:white");
  expect((await runProbe(strip, "UI-264")).status).toBe("pass");
  const unframedGroup = strip.replace("border:2px solid #333;", "border:0;");
  expect((await runProbe(unframedGroup, "UI-264")).status).toBe("fail");

  const composer = `<div style="padding:8px"><div><div><div><div style="border:2px solid #333;background:#fff;padding:8px"><div role="toolbar" style="height:24px">Tools</div><div role="textbox" contenteditable="true" style="height:40px;border:0;background:transparent">Write</div><div style="height:20px">Attachments</div></div></div></div></div></div>`;
  expect((await runProbe(composer, "UI-264")).status).toBe("pass");

  const radio = (indicator: string) => `<button role="radio" aria-checked="true" style="width:220px;height:40px;border:0;background:transparent;text-align:left"><span aria-hidden="true" style="display:inline-grid;place-items:center;width:18px;height:18px;border:1px solid ${indicator};background:${indicator}"><span data-checked style="width:6px;height:6px;background:#fff"></span></span>Selected</button>`;
  expect((await runProbe(radio("#333"), "UI-264")).status).toBe("pass");
  expect((await runProbe(radio("#f5f5f5"), "UI-264")).status).toBe("fail");
  const nested = (color: string) => radio(color).replace('<span aria-hidden="true"', '<span aria-hidden="true"><span').replace("Selected", "</span>Selected");
  expect((await runProbe(nested("#333"), "UI-264")).status).toBe("pass");
  expect((await runProbe(nested("#f5f5f5"), "UI-264")).status).toBe("fail");
});

test("UI-037 treats opaque and translucent states of one pigment consistently", async () => {
  const buttons = ["white", "blue", "oklch(0.95 0.025 25)", "oklch(0.95 0.025 25 / 0.65)"]
    .map(color => `<button style="background:${color}">Action</button>`).join("");
  expect((await runProbe(buttons, "UI-037")).status).toBe("pass");
  expect((await runProbe(buttons + '<button style="background:green">Save</button>', "UI-037")).status).toBe("fail");
});

test("UI-038 recognizes labelled color samples and status marks inside a focusable log", async () => {
  const frame = (content: string) => `<main style="background:black" tabindex="0">${content}</main>`;
  const dot = '<span aria-hidden="true" style="display:inline-block;width:6px;height:6px;border-radius:50%;background:white"></span>';
  const status = '<div role="status" aria-label="Working">' + dot.repeat(3) + '</div>';
  const artwork = '<span role="img" aria-label="Border on white" style="display:block;padding:6px;background:white"><span style="display:block;height:20px;border:1px solid red"></span></span>';
  expect((await runProbe(frame(status + artwork), "UI-038")).status).toBe("pass");
  expect((await runProbe(frame(artwork.replace('role="img"', 'role="button"')), "UI-038")).status).toBe("fail");
  expect((await runProbe(frame(artwork.replace("<span style", "<span tabindex='0' style")), "UI-038")).status).toBe("fail");
});

test("UI-038 recognizes a translated status dot but still checks stretched surfaces", async () => {
  // The edges straddle 256px, where Chromium changes coordinate precision.
  const status = (transform: string) => `<main tabindex="0" style="background:black">
    <div role="status" aria-label="Working">
      <span aria-hidden="true" style="position:absolute;top:253px;width:6px;height:6px;border-radius:50%;background:white;transform:${transform}"></span>
    </div>
  </main>`;
  expect((await runProbe(status("translateY(-0.002px)"), "UI-038")).status).toBe("pass");
  expect((await runProbe(status("scaleY(1.05)"), "UI-038")).status).toBe("fail");
});

test("UI-038 distinguishes labeled artwork and theme inversions from a stuck white panel", async () => {
  const shell = `<style>
    main { background: white; }
    p { background: black; color: white }
    @media(prefers-color-scheme: dark) {
      main { background: black; } p { background: white; color: black }
    }
    i { display:block; width:70px; height:30px; background:white }
  </style><main><p>Copied</p><span role="img" aria-label="White sample"><i></i></span></main>`;
  expect((await runProbe(shell, "UI-038", "page")).status).toBe("pass");
  expect((await runProbe(shell.replace("background: black; color: white", "background: white; color: black"), "UI-038", "page")).status).toBe("fail");
});

test("UI-038 recognizes an inversion on a page the person fixed to dark", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find((candidate) => candidate.id === "UI-038")!;
    const read = async (link: string, root = 'data-theme="dark"') => {
      await page.setContent(`<!doctype html><html ${root}><style>
        :root { color-scheme: light dark } :root[data-theme=dark] { color-scheme: dark }
        body { background: light-dark(white, black); color: light-dark(black, white) }
        a { display:block; width:160px; ${link} }
      </style><body><a href="#main">Skip to content</a></body></html>`);
      return (await probe.run({ page, scope: page.locator("body"), mode: "page", stepped: false })).status;
    };
    const inverse = "background: light-dark(black, white); color: light-dark(white, black)";
    expect(await read(inverse, "")).toBe("pass");
    expect(await read(inverse)).toBe("pass");
    expect(await page.evaluate(() => [getComputedStyle(document.documentElement).colorScheme, document.documentElement.getAttribute("style")])).toEqual(["dark", null]);
    expect(await read(inverse, 'data-theme="dark" style="color-scheme: dark !important; margin: 0px"')).toBe("pass");
    expect(await page.evaluate(() => document.documentElement.getAttribute("style"))).toBe("color-scheme: dark !important; margin: 0px");
    expect(await read("background: white; color: black")).toBe("fail");
    expect(await read("background: light-dark(white, white); color: black", "")).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-032 measures the interpolated gradient between readable stops", async () => {
  const sample = (start: string) => `<div style="background:black"><span style="display:inline-block;font:16px monospace;background:linear-gradient(90deg in srgb,${start},lime);background-clip:text;-webkit-text-fill-color:transparent">Gradient label</span></div>`;
  expect((await runProbe(sample("red"), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("white"), "UI-032")).status).toBe("pass");
});

test("UI-032 measures wrapped gradient fragments without sampling the gaps between them", async () => {
  const sample = (color: string) => `<div style="background:white"><span style="display:inline-block;width:120px;font:16px/20px monospace;background:linear-gradient(${color},${color});background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent">Wrapped gradient text with several words</span></div>`;
  expect((await runProbe(sample("black"), "UI-032")).status).toBe("pass");
  expect((await runProbe(sample("#888"), "UI-032")).status).toBe("fail");
});

test("UI-038 finishes dark surface transitions after starting in dark mode", async () => {
  await using page = await browser.newPage({ colorScheme: "dark" });
  await page.setContent(`<style>
    main { background:white; transition:background-color 20s; }
    @media (prefers-color-scheme:dark) { main { background:black } }
  </style><main><section style="background:white">Stuck panel</section></main>`);
  const probe = allProbes.find(candidate => candidate.id === "UI-038")!;
  expect((await probe.run({ page, scope: page.locator("body"), mode: "page" })).status).toBe("fail");
});

test("UI-032 composites gradient text fill before element and ancestor opacity", async () => {
  const sample = (surface: string, label: string, paint = "white") =>
    `<div style="opacity:${surface}"><p style="font:16px sans-serif;opacity:${label};color:black;background:linear-gradient(${paint},${paint});background-clip:text">Gradient with fill</p></div>`;
  expect((await runProbe(sample("1", "0.2"), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("0.2", "1"), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("0.6", "0.6", "black"), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("0.9", "0.9"), "UI-032")).status).toBe("pass");
});

test("UI-032 measures clipped fallback color as ink and restores the original paint", async () => {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find(candidate => candidate.id === "UI-032")!;
    for (const [fallback, image, status] of [
      ["black", "linear-gradient(black,black)", "pass"],
      ["black", "linear-gradient(transparent,transparent)", "pass"],
      ["white", "linear-gradient(transparent,transparent)", "fail"],
      ["black", "none", "pass"],
    ] as const) {
      await page.setContent(`<div style="color:transparent;background:${fallback} ${image} !important;background-clip:text !important"><div id="scope"><span>Text over white</span></div></div>`);
      const owner = page.locator("body > div");
      const paint = () => owner.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).backgroundImage, el.style.getPropertyPriority("background-color")]);
      const before = await paint();
      const result = await probe.run({ page, scope: page.locator("#scope"), mode: "fixture", stepped: false });
      expect(result.status).toBe(status);
      expect(await paint()).toEqual(before);
    }
  } finally {
    await page.close();
  }
});

test("UI-032 samples only visible ink through a transformed clipping ancestor", async () => {
  const sample = (color: string, width: number) =>
    `<div style="width:${width}px;overflow:hidden;transform:scale(.85);transform-origin:left;border:2px solid white">
      <span style="white-space:nowrap;background:linear-gradient(${color},${color});background-clip:text;color:transparent">A long label past the visible right edge</span>
    </div>`;
  expect((await runProbe(sample("black", 65), "UI-032")).status).toBe("pass");
  expect((await runProbe(sample("#eee", 65), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("black", 0), "UI-032")).status).toBe("not-applicable");
});

test("UI-032 follows visible text outside its label box up to the actual clip", async () => {
  const sample = (overflow: string, container: string) =>
    `<div style="width:100px;background:linear-gradient(black,black);overflow:${container}">
      <div style="width:50px;font:16px monospace;color:white;white-space:nowrap;overflow:${overflow}">This line crosses onto white</div>
    </div>`;
  expect((await runProbe(sample("visible", "visible"), "UI-032")).status).toBe("fail");
  expect((await runProbe(sample("hidden", "visible"), "UI-032")).status).toBe("pass");
  expect((await runProbe(sample("visible", "hidden"), "UI-032")).status).toBe("pass");
});
