import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { allProbes } from "./all";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser.close(); });

test("UI-001 ignores SVG text metrics while detecting overflowing HTML text", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-001")!;
  const run = async (html: string) => {
    await page.setContent(html);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run('<svg width="200" height="40"><text x="10" y="20">Chart label</text></svg>')).status).not.toBe("fail");
  for (const style of ["opacity:0", "visibility:hidden", "clip-path:inset(50%)", "display:none"]) {
    const chart = `<svg width="40" height="40"><g style="${style}"><text x="30" y="20">Chart label</text></g></svg>`;
    expect((await run(chart)).status).toBe("not-applicable");
  }
  expect((await run('<svg width="40" height="40"><text x="30" y="20">Chart label</text></svg>')).status).toBe("fail");
  expect((await run('<div style="width:30px;white-space:nowrap">An overflowing label</div>')).status).toBe("fail");
});

test("UI-013 keeps fields in independent regions separate inside a boxless fieldset", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-013")!;
  const measure = async (offset: number) => {
    await page.setContent(`<fieldset style="display:contents"><div style="display:flex;gap:32px">
      <section style="display:grid;gap:8px"><input><input style="margin-left:${offset}px"></section>
      <section style="display:grid;gap:8px;margin-top:80px"><input><input></section>
    </div></fieldset>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await measure(0)).status).toBe("pass");
  expect((await measure(12)).status).toBe("fail");
});

test("UI-004 distinguishes empty overflow from a clipped text line", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-004")!;
  const run = async (html: string) => {
    await page.setContent(html);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run('<div style="height:40px;overflow:hidden"><div style="height:80px;margin-bottom:-40px">Visible</div></div>')).status).toBe("pass");
  for (const scale of [0.25, 2]) {
    const zoom = (height: number) => `<div style="transform:scale(${scale})">
      <div style="height:${height}px;overflow:hidden;font:1rem/1.2 sans-serif;border:2px solid">
        Text<div style="height:60px"></div>
      </div></div>`;
    expect((await run(zoom(16))).status).toBe("fail");
    expect((await run(zoom(48))).status).toBe("pass");
  }
  const animated = (clip: string, label = "") => `<div style="position:relative;width:32px;height:32px;overflow:clip">
    <div style="width:32px;height:32px;transform:rotate(45deg)"></div>
    <span style="position:absolute;top:40px;width:1px;height:1px;overflow:hidden;${clip}"><span>Working</span></span>${label}
  </div>`;
  expect((await run(animated("clip:rect(0,0,0,0)"))).status).toBe("pass");
  expect((await run(animated("clip-path:inset(50%)"))).status).toBe("pass");
  expect((await run(animated("clip-path:inset(50%)", "Cut off"))).status).toBe("fail");
  expect((await run('<div style="height:10px;overflow:hidden;line-height:30px">Clipped text</div>')).status).toBe("fail");
});

test("UI-004 treats a line clamp as a maximum when the heading fits on one line", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-004")!;
  const read = async (content: string, height: string) => {
    await page.setContent(`<style>
      h1{position:relative;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;
         overflow:hidden;font:1rem/1.25 sans-serif;height:${height};width:12em}
      h1::after{content:"";position:absolute;inset:0 0 -4px}
      </style><h1>${content}</h1>`);
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture" });
    return result.status;
  };
  expect(await read("Reports", "auto")).toBe("pass");
  expect(await read("Reports", "0.75em")).toBe("fail");
  expect(await read("Reports<br>Settings", "1.25em")).toBe("fail");
  expect(await read("Reports and settings for the whole workspace", "1.25em")).toBe("fail");
});

test("UI-162 compares independent controls, not inset actions", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-162")!;
  const run = async (height: number) => {
    await page.setContent(`<div style="display:flex;position:relative"><input style="box-sizing:border-box;width:150px;height:40px"><button style="position:absolute;left:120px;top:10px;width:20px;height:20px">x</button><button style="height:${height}px">Go</button></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(40)).status).toBe("pass");
  expect((await run(30)).status).toBe("fail");
  await page.setContent('<div style="display:flex;border:1px solid"><input style="height:40px"><button style="height:24px">Clear</button></div>');
  expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false })).status).not.toBe("fail");
  await page.setContent('<div style="display:flex;align-items:center;box-sizing:border-box;height:30px;border:1px solid"><button style="height:100%">Attachment</button><button aria-label="Remove" style="height:20px"><svg width="8" height="8"></svg></button></div>');
  expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false })).status).not.toBe("fail");
});

test("UI-162 compares a field with the select and buttons beside it when each has its own wrapper", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-162")!;
  const run = async (body: string) => {
    await page.setContent(`<style>*{box-sizing:border-box;margin:0}input,select,button{display:block;border:1px solid;padding:0 8px}label{display:block}</style>${body}`);
    return probe.run({ page, scope: page.locator("body"), mode: "page", stepped: false });
  };
  // A name, a type and the actions, each wrapped with its label, along one bottom edge.
  const header = (field: number, align = "end") => `<header style="display:grid;grid-template-columns:1fr 160px auto;gap:16px;align-items:${align}">
    <div><div><label>Name</label></div><div><input style="width:100%;height:${field}px"></div></div>
    <div><label>Type</label><div><div><select style="width:100%;height:32px"><option>Variation</option></select></div></div></div>
    <div><div style="display:flex;gap:8px"><button style="height:32px">New</button><button style="height:32px">Save</button></div></div></header>`;
  const uneven = await run(header(48));
  expect(uneven.status).toBe("fail");
  expect(JSON.stringify(uneven)).toContain("48.0");
  expect((await run(header(32))).status).toBe("pass");
  // Separate regions side by side are not one row, even when controls in them happen to end level.
  expect((await run(`<div style="display:flex;gap:16px;align-items:end">
    <main style="height:400px;display:flex;align-items:end"><div><input style="height:48px"></div></main>
    <aside style="height:400px;display:flex;align-items:end"><div><button style="height:32px">Save</button></div></aside></div>`)).status).not.toBe("fail");
  // A framed search box is as tall as its frame.
  expect((await run(`<div style="display:flex;gap:8px;align-items:end">
    <div><div style="display:flex;align-items:end;height:40px;border:1px solid"><span><svg width="16" height="16"></svg></span><span><input style="border:0;height:24px"></span></div></div>
    <div><div><button style="height:40px">Search</button></div></div></div>`)).status).not.toBe("fail");
  // So is one with a clear button inside, and a frame of the wrong height still fails.
  const search = (height: number) => `<div style="display:flex;gap:8px;align-items:end">
    <div><div style="display:flex;width:200px;height:40px;border:1px solid"><input style="border:0;height:38px;flex:1;min-width:0"><button style="border:0;height:38px">x</button></div></div>
    <div><div><button style="height:${height}px">Search</button></div></div></div>`;
  expect((await run(search(40))).status).not.toBe("fail");
  expect((await run(search(32))).status).toBe("fail");
  // A frame isn't a row of its own: the action inside it may be smaller than the field.
  const inset = `<div style="display:flex;align-items:end;width:200px;height:40px;border:1px solid"><div><div><input style="border:0;height:38px;width:150px"></div></div><button style="border:0;height:24px">x</button></div>`;
  expect((await run(inset)).status).not.toBe("fail");
  expect((await run(`<div style="display:flex;gap:8px;align-items:end"><div>${inset}</div><div><div><button style="height:32px">Search</button></div></div></div>`)).status).toBe("fail");
  // The same goes for an action inside a neighbouring field, framed, padded or laid over the input.
  const beside = (field: string, height = 56) => `<div style="display:flex;gap:8px;align-items:end"><div><div><input style="height:${height}px"></div></div><div>${field}</div></div>`;
  const clear = '<button style="border:0;height:24px">x</button>';
  const framed = `<div style="display:flex;align-items:end;height:56px;border:1px solid"><div><input style="border:0;height:54px;width:120px"></div>${clear}</div>`;
  const padded = `<div style="display:flex;align-items:end;height:56px;padding:15px 8px;border:1px solid"><div><input style="border:0;height:24px;width:120px"></div>${clear.replace("24px", "20px")}</div>`;
  const overlaid = '<div style="position:relative"><div><input style="height:56px;width:150px"></div><button style="position:absolute;left:0;bottom:0;border:0;height:24px">x</button></div>';
  for (const field of [framed, padded, overlaid]) {
    expect((await run(beside(field))).status).not.toBe("fail");
  }
  expect((await run(beside(framed, 40))).status).toBe("fail");
});

test("UI-015 compares gaps within groups separated by a divider", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-015")!;
  const run = async (gap: number) => {
    await page.setContent(`<ul style="list-style:none;padding:0"><li style="margin-bottom:4px">One</li><li style="margin-bottom:${gap}px">Two</li><li>Three</li><li aria-hidden="true" style="height:1px;margin:8px 0;background:black"></li><li>Four</li></ul>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(4)).status).toBe("pass");
  expect((await run(10)).status).toBe("fail");
});

test("UI-011 compares the icon with visible text rather than its hidden name", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-011")!;
  const run = async (offset: number) => {
    await page.setContent(`<div style="display:flex;align-items:center"><span><svg width="16" height="16" style="transform:translateY(${offset}px)"></svg><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Loading</span></span><span>Visible label</span></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(0)).status).toBe("pass");
  expect((await run(4)).status).toBe("fail");
});

test("UI-012 compares first-line insets for hanging indentation", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-012")!;
  const run = async (indent: number) => {
    await page.setContent(`<ul><li style="padding-left:20px;text-indent:-10px;white-space:pre-wrap">First line</li><li style="padding-left:30px;text-indent:-${indent}px;white-space:pre-wrap">Second line</li><li style="padding-left:20px;text-indent:-10px;white-space:pre-wrap">Third line</li></ul>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(20)).status).toBe("pass");
  expect((await run(10)).status).toBe("fail");
});

test("UI-002 detects a label clipped while both parts of a choice fit", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-002")!;
  const run = async (size: number, limit: string, value = "All") => {
    await page.setContent(`<style>button{display:flex;width:${size}px;font:14px monospace;white-space:nowrap;gap:4px}
      span{overflow:hidden;text-overflow:ellipsis}span:first-child{max-inline-size:${limit}}span+span{flex:1}</style>
      <button aria-haspopup="listbox"><span>Started by:</span><span>${value}</span></button>`);
    const before = await page.locator("button").innerHTML();
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(await page.locator("button").innerHTML()).toBe(before);
    return result.status;
  };
  expect(await run(160, "50%")).toBe("fail");
  expect(await run(160, "none")).toBe("pass");
  expect(await run(100, "50%")).toBe("pass");
  expect(await run(160, "50%", "Someone else entirely")).toBe("pass");
});

test("UI-002 and UI-004 distinguish a folded decorative prefix from a lost choice label", async () => {
  await using page = await browser.newPage();
  const probes = allProbes.filter((candidate) => ["UI-002", "UI-004"].includes(candidate.id));
  const run = async (decorative: boolean, height: number, value = "All") => {
    await page.setContent(`<style>body{margin:0}button{display:flex;padding:0;border:0;width:120px;font:14px/20px monospace;white-space:nowrap}
      div{display:flex;flex-wrap:wrap;max-height:${height}px;overflow:hidden;width:100%}span:first-child{order:1;flex:none}
      span+span{flex:1;min-width:0;min-height:20px;overflow:hidden;text-overflow:ellipsis}</style>
      <button role="combobox" aria-label="Status"><div><span aria-hidden="${decorative}">Translated heading:</span><span>${value}</span></div></button>`);
    const results = [];
    for (const probe of probes) {
      results.push((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status);
    }
    return results;
  };
  expect(await run(true, 20)).toEqual(["pass", "pass"]);
  expect(await run(false, 20)).toEqual(["fail", "fail"]);
  expect(await run(true, 30)).toEqual(["fail", "fail"]);
  expect(await run(true, 20, "")).toEqual(["fail", "fail"]);
});

test("UI-223 measures the selected value when a prefix folds at double size", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-223")!;
  const run = async (decorative: boolean, height: number, value = "All", extra = "") => {
    await page.setContent(`<style>button{display:flex;padding:0;border:0;width:140px;font:12px/1.25 monospace;white-space:nowrap}
      div{display:flex;flex-wrap:wrap;max-height:${height}px;overflow:hidden;width:100%}
      span:first-child{order:1;flex:0 0 5em}span+span{flex:1 0 3em;min-width:0;overflow:hidden;text-overflow:ellipsis}</style>
      <button role="combobox" aria-label="Status"><div><span aria-hidden="${decorative}">Status:</span><span>${value}</span>${extra}</div></button>`);
    const row = page.locator("div");
    const before = await row.evaluate((element) => [element.scrollHeight, element.clientHeight]);
    expect(before[0]).toBe(before[1]);
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(await row.evaluate((element) => [element.scrollHeight, element.clientHeight])).toEqual(before);
    return result.status;
  };
  expect(await run(true, 30)).toBe("pass");
  expect(await run(false, 30)).toBe("fail");
  expect(await run(true, 38)).toBe("fail");
  expect(await run(true, 30, "All", "More")).toBe("fail");
  expect(await run(true, 30, "All", "<span>More</span>")).toBe("fail");
});

test("UI-002 distinguishes an ellipsis from a silently clipped label", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-002")!;
  const run = async (ellipsis: boolean) => {
    await page.setContent(`<button style="width:100px;height:50px"><span style="display:block;overflow:hidden;white-space:nowrap;${ellipsis ? "text-overflow:ellipsis" : ""}">A very long button label</span></button>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(true)).status).toBe("pass");
  expect((await run(false)).status).toBe("fail");
  await page.setContent('<div style="position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)"><button style="width:20px;white-space:nowrap">Hidden header</button></div>');
  expect((await probe.run({ page, scope: page.locator("body"), mode: "fixture" })).status).toBe("not-applicable");
  const overlay = async (paint: string) => {
    await page.setContent(`<style>button{position:relative;width:24px;height:40px;padding:0}button::after{content:'';position:absolute;left:0;right:-10px;top:0;bottom:0;${paint}}</style><button aria-label="Close"><svg width="10" height="10"></svg></button>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await overlay("")).status).toBe("pass");
  expect((await overlay("background:red")).status).toBe("fail");
});

test("UI-277 distinguishes a composite field frame from a nested card", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-277")!;
  const run = async (content: string) => {
    await page.setContent(`<div style="border:1px solid;padding:8px;width:300px"><div style="border:1px solid;padding:4px">${content}</div></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run('<input><button>Clear</button>')).status).not.toBe("fail");
  expect((await run('<p>Card content</p><input>')).status).toBe("fail");
});

test("UI-001 discounts empty handed-back scroller padding but detects painted overflow", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-001")!;
  const run = async (painted: boolean) => {
    await page.setContent(`<div style="width:100px"><div style="overflow:auto;margin-right:-3px;padding-right:3px"><div style="${painted ? "margin-right:-3px;background:red" : ""}">Hello</div></div></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(false)).status).toBe("pass");
  expect((await run(true)).status).toBe("fail");
  const nested = async (inner: string, style = "") => {
    await page.setContent(`<style>${style}</style><div style="width:100px"><div style="overflow:hidden;margin-right:-3px;padding-right:3px">${inner}</div></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await nested('<div style="width:40px;overflow:hidden"><div style="width:140px;background:red">Visible</div></div>')).status).toBe("pass");
  expect((await nested('<div class="marker">Text</div>', '.marker{position:relative;width:30px}.marker::after{content:"";position:absolute;right:0;width:4px;height:4px;background:red}')).status).toBe("pass");
  expect((await nested('<div class="marker">Text</div>', '.marker{position:relative}.marker::after{content:"";position:absolute;right:-3px;width:4px;height:4px;background:red}')).status).toBe("fail");
  expect((await nested('<div style="margin-right:-3px;background:rgba(255,0,0,0)">Text</div>')).status).toBe("pass");
  expect((await nested('<form style="background:white;box-shadow:0 4px 6px -1px #0003">Text</form>')).status).toBe("pass");
  expect((await nested('<form style="background:white;box-shadow:3px 0 0 red">Text</form>')).status).toBe("fail");
});

test("UI-001 measures a negative-margin action by its visible glyph", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-001")!;
  const run = async (size: number) => {
    await page.setContent(`<div style="width:100px;display:flex;justify-content:flex-end"><time>Now</time><span style="display:inline-flex;margin-right:-7px"><button aria-label="Copy" style="width:24px;height:24px;border:0;padding:0;background:transparent;display:flex;align-items:center;justify-content:center"><svg width="${size}" height="10"><rect width="100%" height="100%"/></svg></button></span></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(10)).status).toBe("pass");
  expect((await run(16)).status).toBe("fail");
});

test("UI-001 permits an aligned symmetric code panel only inside its padded card", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-001")!;
  const run = async (bleed: number, inset: number, extra = "") => {
    await page.setContent(`<section style="box-sizing:border-box;width:140px;padding:12px;border:1px solid"><dl style="margin:0"><div><dd style="margin:0 -${bleed}px"><div style="background:#ddd;${extra}"><pre style="margin:0;padding:${inset}px;white-space:pre-wrap">command</pre></div></dd></div></dl></section>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(6, 6)).status).toBe("pass");
  expect((await run(6, 0)).status).toBe("fail");
  expect((await run(16, 16)).status).toBe("fail");
  expect((await run(6, 6, "position:relative;left:20px")).status).toBe("fail");
});

test("UI-010 measures painted flex overflow rather than empty focus room", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-010")!;
  const run = async (content: string) => {
    await page.setContent(`<div style="display:flex;width:100px"><span>One</span><span style="flex:1;margin-right:-3px;padding-right:3px;overflow:hidden">${content}</span></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run("Two")).status).toBe("pass");
  expect((await run('<span style="display:block;width:120px;background:red">Overflow</span>')).status).toBe("fail");
  expect((await run('<span style="display:block;outline:3px solid red">Two</span>')).status).toBe("fail");
});

test("UI-283 distinguishes named content groups from individually framed list rows", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-283")!;
  const run = async (cards: boolean) => {
    const items = [1, 2, 3].map((index) => cards
      ? `<div role="group" aria-labelledby="label${index} value${index}" style="border:1px solid"><span id="label${index}">Metric</span><span id="value${index}">${index}</span></div>`
      : `<div style="border:1px solid">Row ${index}</div>`).join("");
    await page.setContent(`<div>${items}</div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(true)).status).not.toBe("fail");
  expect((await run(false)).status).toBe("fail");
  for (const named of [true, false]) {
    await page.setContent([1, 2, 3].map(i => `<aside ${named ? `aria-label="Notice ${i}"` : ""} style="border:1px solid">Update ${i}</aside>`).join(""));
    const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
    expect(result.status === "fail").toBe(!named);
  }
});

test("UI-020 compares painted nested corners and distinguishes a floating surface", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-020")!;
  const run = async (parent: string, child: string) => {
    await page.setContent(`<div style="width:100px;padding:5px;border-radius:12px;${parent}"><div style="height:40px;border-radius:3px;${child}">Content</div></div>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run("background:#ddd", "background:#fff")).status).toBe("fail");
  expect((await run("background:#ddd", "background:transparent")).status).not.toBe("fail");
  expect((await run("background:rgba(0,0,0,.4)", "background:white;box-shadow:0 2px 4px black")).status).not.toBe("fail");
});

test("UI-020 follows media pixels even without a CSS background", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-020")!;
  const landscape = (height: number) => "data:image/svg+xml," +
    encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="${height}"><rect width="100" height="${height}" fill="navy"/></svg>`);
  const image = landscape(64);
  const media = async (radius: number, markup: string) => {
    await page.setContent(`<style>.card{width:100px;padding:8px;border-radius:16px;background:white}.card>*{display:block;width:100px;height:64px;border-radius:${radius}px}</style><div class="card">${markup}</div>`);
    return (await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false })).status;
  };
  for (const markup of [`<img src="${image}" alt="Sky">`, `<video poster="${image}"></video>`]) {
    expect(await media(16, markup)).toBe("fail");
    expect(await media(8, markup)).toBe("pass");
  }
  const wide = landscape(24);
  const fitted = (style: string) => media(16, `<img style="${style}" src="${wide}" alt="">`);
  expect(await fitted("object-fit:contain")).toBe("not-applicable");
  expect(await fitted("object-fit:scale-down")).toBe("not-applicable");
  expect(await fitted("object-fit:contain;object-position:left top")).toBe("fail");
  expect(await fitted("object-fit:cover")).toBe("fail");
  expect(await fitted("object-fit:contain;background:navy")).toBe("fail");
  expect(await media(16, '<img alt="">')).toBe("not-applicable");
  expect(await media(16, '<video poster="data:image/png,invalid"></video>')).toBe("not-applicable");
  expect(await media(16, `<img style="visibility:hidden" src="${image}" alt="">`)).toBe("not-applicable");
});

test("UI-014 measures the centered flex line box while catching a displaced label", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-014")!;
  const run = async (offset: number) => {
    await page.setContent(`<button style="display:flex;align-items:center;height:48px;padding:0 8px"><svg width="16" height="16"></svg><span style="line-height:24px;transform:translateY(${offset}px)">Label</span></button>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await run(0)).status).toBe("pass");
  expect((await run(4)).status).toBe("fail");
});

test("UI-013 compares adjacent grid controls beneath their labels, excluding stacks and independent panels", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-013")!;
  const measure = async (caption: string, columns = 2, wrapper = "div") => {
    await page.setContent(`<style>button,select{display:block;height:32px;width:100%}label{display:block;line-height:21px}</style>
      <form style="display:grid;grid-template-columns:repeat(${columns},1fr)">
        <${wrapper}>${caption}<button role="combobox" aria-label="Model">Choose</button><p>Model help</p></${wrapper}>
        <${wrapper}><label for="effort">Default effort</label><select id="effort"><option>None</option></select></${wrapper}>
      </form>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  expect((await measure("")).status).toBe("fail");
  expect((await measure("<label>Model</label>")).status).toBe("pass");
  expect((await measure("", 1)).status).not.toBe("fail");
  expect((await measure("", 2, "section")).status).not.toBe("fail");
});

test("UI-013 measures the declared trailing edge of settings rows without excusing shifted controls", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-013")!;
  const measure = async (layout: string, offset = 0) => {
    await page.setContent(`<style>form{width:320px}div{${layout}}input{justify-self:end}</style>
      <form><div><span>Interval</span><input style="width:100px"></div>
        <div><span>Tasks</span><input style="width:60px;transform:translateX(-${offset}px)"></div></form>`);
    return probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
  };
  for (const layout of ["display:grid;grid-template-columns:1fr auto", "display:flex;justify-content:space-between"]) {
    expect((await measure(layout)).status).toBe("pass");
    expect((await measure(layout, 8)).status).toBe("fail");
  }
  expect((await measure("display:block")).status).toBe("fail");
});

test("UI-013 does not transfer a whole stack's alignment to its fields", async () => {
  await using page = await browser.newPage();
  const probe = allProbes.find((candidate) => candidate.id === "UI-013")!;
  for (const layout of ["display:grid;grid-template-columns:1fr auto", "display:flex;justify-content:space-between"]) {
    for (const offset of [0, 8]) {
      await page.setContent(`<form role="group" style="${layout}"><span>Options</span>
        <div style="justify-self:end"><input style="display:block;width:100px">
        <input style="display:block;width:60px;margin-left:${offset}px"></div></form>`);
      const result = await probe.run({ page, scope: page.locator("body"), mode: "fixture", stepped: false });
      expect(result.status).toBe(offset ? "fail" : "pass");
    }
  }
});
