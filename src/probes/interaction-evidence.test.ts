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

async function runProbe(id: string, html: string) {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find((candidate) => candidate.id === id);
    if (!probe) throw new Error(`${id} probe missing`);
    await page.setContent(html);
    return await probe.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
    });
  } finally {
    await page.close();
  }
}

const sizeFixture = (hint: string, limit = 40000) => `<!doctype html>
  <label for="file">Import preset</label><input id="file" type="file" aria-describedby="hint">
  <p id="hint">${hint}</p><p id="error" role="alert" hidden>File exceeds the limit.</p>
  <script>
    document.querySelector('input').addEventListener('change', (event) => {
      if (event.target.files[0].size > ${limit}) document.querySelector('#error').hidden = false;
    });
  </script>`;

test("UI-235 accepts byte and MiB guidance but rejects an unmeasurable limit", async () => {
  expect(
    (
      await runProbe(
        "UI-235",
        sizeFixture("Files up to 40,000 bytes are checked before upload."),
      )
    ).status,
  ).toBe("pass");
  expect(
    (
      await runProbe(
        "UI-235",
        sizeFixture("Files up to 0.03 MiB are checked before upload.", 31457),
      )
    ).status,
  ).toBe("pass");
  expect(
    (await runProbe("UI-235", sizeFixture("Files are limited before upload.")))
      .status,
  ).toBe("fail");
});

const reorderFixture = (controls: boolean) => `<!doctype html>
  <ul id="items">
    <li class="tile" draggable="true"><span class="drag-handle">A</span>${controls ? '<button aria-label="Move A down">Down</button>' : ""}</li>
    <li class="tile" draggable="true"><span class="drag-handle">B</span>${controls ? '<button aria-label="Move B down">Down</button>' : ""}</li>
    <li class="tile" draggable="true"><span class="drag-handle">C</span>${controls ? '<button aria-label="Move C down">Down</button>' : ""}</li>
  </ul><p id="status" role="status" aria-live="polite"></p>
  <script>
    document.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => {
      const row = button.closest('li'); const next = row.nextElementSibling;
      if (!next) return; row.parentElement.insertBefore(next, row);
      document.querySelector('#status').textContent = row.textContent.trim().charAt(0) + ' is now in position 2';
    }));
  </script>`;

test("UI-236 measures the reorderable tiles and requires keyboard movement", async () => {
  expect((await runProbe("UI-236", reorderFixture(true))).status).toBe("pass");
  expect((await runProbe("UI-236", reorderFixture(false))).status).toBe("fail");
});

test("UI-236 uses row titles when each row has the same unrelated toggle", async () => {
  const rows = reorderFixture(true).replaceAll("</li>", '<button aria-label="Favorite" aria-pressed="false">☆</button></li>');
  expect((await runProbe("UI-236", rows)).status).toBe("pass");
  const stationary = rows.replace("row.parentElement.insertBefore(next, row);", "");
  expect((await runProbe("UI-236", stationary)).status).toBe("fail");
  const duplicate = rows.replace(">B</span>", ">A</span>");
  expect((await runProbe("UI-236", duplicate)).status).toBe("not-verified");
});

const searchFixture = (highlight: boolean) => `<!doctype html>
  <label>Search guide <input type="search" value="Phaser"></label>
  <aside><ul><li>Instruction: search Phaser here</li></ul></aside>
  <main><ul class="results"><li role="article"><h2>Phaser</h2><p>${highlight ? "<mark>Phaser</mark> is a modulation effect." : "A modulation effect."}</p></li>
    <li role="article"><h2>Calibration</h2><p>${highlight ? "<mark>Phaser</mark> routing notes." : "Routing notes."}</p></li></ul></main>`;

test("UI-249 checks real result cards rather than instruction lists", async () => {
  expect((await runProbe("UI-249", searchFixture(true))).status).toBe("pass");
  expect((await runProbe("UI-249", searchFixture(false))).status).toBe("fail");
});

const feedFixture = (hold: boolean) => `<!doctype html>
  <main><ul id="feed">
    <li role="article">One</li><li role="article">Reading item</li><li role="article">Three</li>
  </ul>${hold ? '<button id="new">0 new posts</button>' : ""}</main>
  <script>
    // Deliver the update only once the feed is being observed. A timer from
    // page load can expire before Playwright even starts the check.
    const Observer = window.MutationObserver;
    window.MutationObserver = class extends Observer {
      observe(target, options) {
        super.observe(target, options);
        if (target.id === 'feed') queueMicrotask(() => {
      ${hold ? "document.querySelector('#new').textContent = '2 new posts';" : "document.querySelector('#feed').insertAdjacentHTML('afterbegin', '<li role=\"article\">New post</li>');"}
        });
      }
    };
  </script>`;

test("UI-250 requires live updates to stay behind a counted control", async () => {
  expect((await runProbe("UI-250", feedFixture(true))).status).toBe("pass");
  expect((await runProbe("UI-250", feedFixture(false))).status).toBe("fail");
});

test("UI-038 checks visible light widgets and ignores a fully clipped surface only while clipped", async () => {
  const card = (clip: string) =>
    `<main style="background:black"><a style="display:block;background:white;${clip}">Skip to content</a></main>`;
  expect((await runProbe("UI-038", card("clip-path:inset(50%)"))).status).toBe(
    "pass",
  );
  expect((await runProbe("UI-038", card("clip-path:inset(5%)"))).status).toBe(
    "fail",
  );
  expect((await runProbe("UI-038", card(""))).status).toBe("fail");
});

test("UI-053 requires hover and a drag cursor or pointer on a slider", async () => {
  const slider = (cursor: string, hover: string) =>
    `<style>div:hover{color:${hover}}</style><div tabindex="0" role="slider" aria-label="Pan" style="cursor:${cursor};margin:60px">Pan</div>`;
  expect((await runProbe("UI-053", slider("ns-resize", "blue"))).status).toBe(
    "pass",
  );
  expect((await runProbe("UI-053", slider("ns-resize", "black"))).status).toBe(
    "fail",
  );
  expect((await runProbe("UI-053", slider("default", "blue"))).status).toBe(
    "fail",
  );
  expect(
    (
      await runProbe(
        "UI-053",
        slider("ns-resize", "blue").replace("slider", "button"),
      )
    ).status,
  ).toBe("fail");
});

test("UI-114 reports inaccessible actions accurately and checks the enabled save", async () => {
  const disabled = '<button disabled>Save</button><p role="status"></p>';
  const result = await runProbe("UI-114", disabled);
  expect(result.status).toBe("not-verified");
  expect(JSON.stringify(result)).toContain("disabled");
  const action =
    "<button onclick=\"document.querySelector('p').textContent='Saved'\">Update profile</button>";
  expect((await runProbe("UI-114", disabled + action)).status).toBe("pass");
  expect((await runProbe("UI-114", action)).status).toBe("fail");
});

test("UI-249 uses search-linked result actions even when an article has more list items", async () => {
  const page = (
    match: string,
  ) => `<nav><input type="search" aria-controls="topics" value="phaser">
    <div id="topics"><button>Effects ${match}</button><button>Sync <mark>Phaser</mark></button></div></nav>
    <article><ol><li>Press both switches</li><li>Turn left</li><li>Exit</li></ol></article>`;
  expect((await runProbe("UI-249", page("<mark>Phaser</mark>"))).status).toBe(
    "pass",
  );
  expect((await runProbe("UI-249", page("Phaser"))).status).toBe("fail");
  expect((await runProbe("UI-249", page("Noise"))).status).toBe("fail");
});

test("UI-170 distinguishes a scroll offset from a pinned or unreachable control", async () => {
  const frame = (style: string) =>
    `<button style="${style}">Open</button><main style="height:4000px"></main><script>document.documentElement.style.scrollBehavior="smooth";window.scrollTo({top:2000,behavior:"instant"})</script>`;
  expect((await runProbe("UI-170", frame(""))).status).toBe("pass");
  for (const style of [
    "position:fixed;top:-80px",
    "position:absolute;top:-80px",
  ]) {
    expect((await runProbe("UI-170", frame(style))).status).toBe("fail");
  }
});

test("UI-250 rejects a different-looking new row and observes a held count", async () => {
  const html = feedFixture(false).replace(
    '<li role="article">New post',
    '<li class="new" role="article">New post',
  );
  expect((await runProbe("UI-250", html)).status).toBe("fail");
});

test("UI-250 detects a feed that recycles its visible rows", async () => {
  const html = feedFixture(false).replace(
    /document.querySelector\('#feed'\).insertAdjacentHTML[^;]+;/,
    "document.querySelectorAll('li').forEach((row, i) => row.textContent = ['New', 'One', 'Reading item'][i]);",
  );
  expect((await runProbe("UI-250", html)).status).toBe("fail");
});

test("UI-232 hovers a named sibling trigger and still catches an obscured tooltip", async () => {
  const tooltip = (obstruction: string) =>
    `<span><button aria-label="Details" onmouseenter="this.nextElementSibling.hidden=false">?</button><span role="tooltip" hidden style="position:absolute;background:white;inset:60px auto auto 30px;padding:15px;border-radius:12px">Details</span></span>${obstruction}`;
  expect((await runProbe("UI-232", tooltip(""))).status).toBe("pass");
  expect(
    (
      await runProbe(
        "UI-232",
        tooltip(
          '<div style="position:absolute;inset:60px 0 0;background:red"></div>',
        ),
      )
    ).status,
  ).toBe("fail");
});

test("UI-232 catches a thin obstruction at a rounded tooltip edge", async () => {
  const html =
    '<div role="tooltip" style="position:absolute;top:50px;left:20px;width:160px;height:44px;border-radius:16px;background:white">Tip</div><div style="position:absolute;top:50px;left:86px;width:28px;height:5px;background:red"></div>';
  expect((await runProbe("UI-232", html)).status).toBe("fail");
});

test("a disabled burst or radio does not count as an interaction", async () => {
  for (const [id, fixture] of [
    ["UI-110", "<button disabled>Save</button>"],
    ["UI-217", '<button role="radio" aria-disabled="true">Low</button>'],
  ] as const) {
    const outcome = await runProbe(id, fixture);
    expect(outcome.status).toBe("not-verified");
    expect(JSON.stringify(outcome)).toContain("disabled");
  }
});

test("UI-264 measures a centered readout's linked dial, preserving the edge threshold", async () => {
  const dial = (stroke: string, offset = 0, linked = true) =>
    `<main style="background:white"><div role="slider" aria-controls="${linked ? "level" : "other"}" style="position:absolute;top:20px;left:20px;width:60px;height:60px;border-radius:50%;box-sizing:border-box;border:1px solid ${stroke}"></div><input type="number" id="level" style="position:absolute;left:${30 + offset}px;top:40px;width:40px;height:20px;padding:0;border:0;background:transparent;pointer-events:none"></main>`;
  expect((await runProbe("UI-264", dial("black"))).status).toBe("pass");
  for (const example of [
    dial("#ccc"),
    dial("black", 40),
    dial("black", 0, false),
  ])
    expect((await runProbe("UI-264", example)).status).toBe("fail");
});

test("UI-264 distinguishes an outlined segmented group from an unrelated frame", async () => {
  const group = (edge: string, selected: string, gap: number) =>
    `<div style="background:white"><div role="radiogroup" style="display:inline-flex;gap:${gap}px;border:1px solid ${edge}"><button aria-checked="true" role="radio" style="border:0;background:${selected}">One</button><button aria-checked="false" role="radio" style="border:0;background:transparent">Two</button></div></div>`;
  expect((await runProbe("UI-264", group("black", "black", 0))).status).toBe(
    "pass",
  );
  for (const example of [
    group("#ddd", "black", 0),
    group("black", "#ccc", 0),
    group("black", "black", 30),
  ])
    expect((await runProbe("UI-264", example)).status).toBe("fail");
});

test("UI-264 measures radio rings inside rows without crediting arbitrary decoration", async () => {
  const group = (edge: string, selected = "black", extra = "") =>
    `<div role="radiogroup" style="background:white;display:grid">
     ${[true, false].map((checked) => `<button role="radio" aria-checked="${checked}" style="display:flex;align-items:center;gap:8px;border:0;background:transparent">
       <span aria-hidden="true" style="display:grid"><span style="display:block;width:16px;height:16px;border-radius:50%;border:1px solid ${edge};background:${checked ? selected : "white"};${extra}"></span></span>
       ${checked ? "One" : "Two"}</button>`).join("")}</div>`;
  expect((await runProbe("UI-264", group("#111"))).status).toBe("pass");
  for (const example of [
    group("#ddd"),
    group("#111", "white"),
    group("#111", "black", "opacity:0"),
    group("#111", "black", "transform:translateX(500px)"),
    group("#111", "black", "border-radius:0"),
  ]) expect((await runProbe("UI-264", example)).status).toBe("fail");
});

test("UI-114 stops at a focused confirmation without claiming a save", async () => {
  const confirmation = `<button onclick="document.querySelector('dialog').showModal()">Apply choice</button>
    <div role="status"></div><dialog><button autofocus>Cancel</button><button onclick="throw Error('unexpected confirmation')">Apply choice</button></dialog>`;
  const pending = await runProbe("UI-114", confirmation);
  expect(pending.status).toBe("not-verified");
  expect(JSON.stringify(pending)).toContain("confirmation");
});

for (const existingDialog of ["", '<dialog open><button>Cancel</button></dialog>']) {
  test(`UI-114 detects a silent save and lost focus ${existingDialog ? "with an earlier dialog" : "outside a dialog"}`, async () => {
    const silent = `<button onclick="document.querySelector('input').focus()">Save</button><input /><div role="status"></div>`;
    const result = await runProbe("UI-114", silent + existingDialog);
    expect(result.status).toBe("fail");
    expect(JSON.stringify(result)).toContain("No live region text changed");
    expect(JSON.stringify(result)).toContain("Focus moved");
  });
}

test("UI-110 never retargets a burst from Save to Save a copy", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<button onclick="this.disabled=true">Save</button>
      <button onclick="this.textContent='Unwanted copy'">Save a copy</button>`);
    const result = await allProbes.find((probe) => probe.id === "UI-110")!.run({
      page, scope: page.locator("body"), mode: "fixture",
    });
    expect(await page.getByText("Unwanted copy").count()).toBe(0);
    expect(result.status).toBe("not-verified");
  } finally {
    await page.close();
  }
});

test("UI-110 retains a pile-up finding even if the burst ends early", async () => {
  const result = await runProbe("UI-110", `<button onclick="this.disabled=true;document.querySelector('section').hidden=false">Save</button>
    <section hidden>${Array.from({length:4}, (_,i) => `<div role="alert" style="position:fixed;right:0;top:${i*32}px">Problem ${i}</div>`).join("")}</section>`);
  expect(result.status).toBe("fail");
});

test("UI-158 recognizes counts and missing counts with typographic apostrophes", async () => {
  const counted = "<p role='alert'>Couldn’t open 2 files. Blue.wav and Red.wav have invalid headers.</p>";
  expect((await runProbe("UI-158", counted)).status).toBe("pass");
  expect((await runProbe("UI-158", "<p>Several files couldn’t be imported.</p>")).status).toBe("fail");
  expect((await runProbe("UI-158", "<p>2 files ready to import.</p>")).status).toBe("not-verified");
});
