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

async function status(id: string, html: string) {
  await using page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  await page.setContent(
    `<!doctype html><style>body{margin:20px;font:16px/20px sans-serif}.frame{display:inline-flex;border:1px solid #888}.frame>*{border:0}</style>${html}`,
  );
  const probe = allProbes.find((candidate) => candidate.id === id)!;
  return (
    await probe.run({ page, scope: page.locator("body"), mode: "fixture" })
  ).status;
}

const field = (value: string, beside = "") =>
  `<div><label for="c">Color</label><div><input id="c" value="${value}">${beside}</div></div><div><label for="x">X</label><input id="x" value="0"></div>`;
const swatch = (color: string) =>
  `<button aria-label="Choose" style="width:24px;height:24px;background:${color}"></button>`;

test("UI-305 wants a color value to come with the color", async () => {
  expect(await status("UI-305", field("oklch(0.6 0.2 20)"))).toBe("fail");
  expect(
    await status(
      "UI-305",
      field(
        "#36f",
        "<details><summary>Color picker</summary><i style='display:block;height:9px;background:#36f'></i></details>",
      ),
    ),
  ).toBe("fail");
  // A swatch of some other color is not this value's.
  expect(await status("UI-305", field("#3366ff", swatch("#ff0000")))).toBe(
    "fail",
  );
  expect(await status("UI-305", field("#36f", swatch("rgb(51 102 255)")))).toBe(
    "pass",
  );
  expect(
    await status(
      "UI-305",
      field(
        "oklch(0.6 0.2 20)",
        swatch("linear-gradient(oklch(0.6 0.2 20),oklch(0.6 0.2 20))"),
      ),
    ),
  ).toBe("pass");
  expect(
    await status(
      "UI-305",
      field("#3366ff", '<input type="color" value="#3366ff">'),
    ),
  ).toBe("pass");
  expect(await status("UI-305", field("Tuesday"))).toBe("not-applicable");
});

test("UI-305 sees a swatch beside a field that shares its parent with other fields", async () => {
  const grid = (cells: string) =>
    `<div style="display:grid;grid-template-columns:80px 200px 24px;gap:8px">${cells}</div>`;
  const line = (value: string, last: string) =>
    `<span>Color</span><input value="${value}">${last}`;
  const empty = "<i></i>";
  expect(
    await status(
      "UI-305",
      grid(
        line("#3366ff", swatch("#3366ff")) + line("#ff0000", swatch("#ff0000")),
      ),
    ),
  ).toBe("pass");
  // The swatch on the next line is that line's, even when it shows this color.
  expect(
    await status(
      "UI-305",
      grid(line("#3366ff", empty) + line("Tuesday", swatch("#3366ff"))),
    ),
  ).toBe("fail");
  expect(
    await status(
      "UI-305",
      grid(line("#3366ff", empty) + swatch("#3366ff") + line("Tuesday", empty)),
    ),
  ).toBe("fail");
});

test("UI-305 takes only a swatch near the field, in both directions", async () => {
  const alone = (left: number) =>
    `<div style="position:relative;height:40px"><input value="#3366ff" style="position:absolute;left:400px;width:200px"><i style="position:absolute;left:${left}px;width:24px;height:24px;background:#3366ff"></i></div>`;
  expect(await status("UI-305", alone(1100))).toBe("fail");
  expect(await status("UI-305", alone(0))).toBe("fail");
  expect(await status("UI-305", alone(650))).toBe("pass");
  expect(await status("UI-305", alone(330))).toBe("pass");
});

const units = "<select><option>px</option><option>rem</option></select>";

test("UI-306 wants a number and its unit in one frame", async () => {
  expect(
    await status(
      "UI-306",
      `<div style="display:flex;gap:8px"><input value="4" style="width:60px">${units}</div>`,
    ),
  ).toBe("fail");
  expect(
    await status(
      "UI-306",
      `<div class="frame"><input value="4" style="width:80px">${units}</div>`,
    ),
  ).toBe("pass");
  expect(
    await status(
      "UI-306",
      `<div style="display:flex"><input value="4" style="width:80px">${units}</div>`,
    ),
  ).toBe("pass");
  // Joined, but the unit outweighs the number.
  expect(
    await status(
      "UI-306",
      `<div class="frame"><input value="4" style="width:30px"><select style="width:90px"><option>px</option></select></div>`,
    ),
  ).toBe("fail");
  expect(
    await status(
      "UI-306",
      `<div style="display:flex;gap:8px"><input value="4"><select><option>Visa</option></select></div>`,
    ),
  ).toBe("not-applicable");
});

test("UI-306 pairs a unit menu only with a field that holds a number", async () => {
  const beside = (input: string, options: string[]) =>
    `<div style="display:flex;gap:8px">${input}<select>${options.map((option) => `<option>${option}</option>`).join("")}</select></div>`;
  const sizes = ["S", "M", "L"];
  for (const input of ['<input value="T-shirt">', "<input>"])
    expect(await status("UI-306", beside(input, sizes))).toBe("not-applicable");
  for (const input of [
    '<input type="number">',
    '<input inputmode="decimal">',
    '<input value="-1.5">',
    '<input value=".5">',
    '<input placeholder="16">',
  ])
    expect(await status("UI-306", beside(input, ["px", "rem"]))).toBe("fail");
});

test("UI-306 finds the frame outside a layout wrapper, but not a card round two boxes", async () => {
  const inside = (number: string) =>
    `<div style="display:flex;gap:8px"><input value="4" style="width:80px;${number}"><select style="border:0"><option>px</option><option>rem</option></select></div>`;
  expect(
    await status("UI-306", `<div class="frame">${inside("border:0")}</div>`),
  ).toBe("pass");
  expect(
    await status(
      "UI-306",
      `<div class="frame">${inside("border:1px solid #888")}</div>`,
    ),
  ).toBe("fail");
});

const row = (actions: string) => `<li><b>Layer</b><div>${actions}</div></li>`;
const words =
  "<button disabled>Move up</button><button>Move down</button><button>Remove</button>";
const icons = ["Move layer up", "Move layer down", "Remove layer"]
  .map(
    (label) =>
      `<button aria-label="${label}"><svg width="16" height="16"></svg></button>`,
  )
  .join("");

test("UI-307 reads a row's actions through a wrapper round each one", async () => {
  const wrapped = (tag: string, tooltip = "") =>
    ["Move up", "Move down", "Remove"]
      .map(
        (label) =>
          `<${tag}><span><button>${label}</button>${tooltip}</span></${tag}>`,
      )
      .join("");
  const hidden = '<span role="tooltip" style="display:none">Moves it</span>';
  for (const actions of [wrapped("span"), wrapped("span", hidden)])
    expect(
      await status("UI-307", `<ol>${row(actions)}${row(actions)}</ol>`),
    ).toBe("fail");
  const cells = `<tr><td>Layer</td>${wrapped("td")}</tr>`;
  expect(await status("UI-307", `<table>${cells}${cells}</table>`)).toBe(
    "fail",
  );
  // One action to a row stays one action, however the rows are nested: other rows are not its neighbors.
  for (const title of ["<b>Layer</b>", '<input value="Layer">']) {
    const single = `<li>${title}<span><button>Move up</button></span></li>`;
    const list = `<ol>${single}${single}</ol>`;
    expect(await status("UI-307", list + list)).toBe("pass");
  }
});

test("UI-307 wants row actions that repeat to be icons", async () => {
  expect(await status("UI-307", `<ol>${row(words)}${row(words)}</ol>`)).toBe(
    "fail",
  );
  expect(await status("UI-307", `<ol>${row(icons)}${row(icons)}</ol>`)).toBe(
    "pass",
  );
  // One item is not a repeated row, and plain Delete words in a table are a choice.
  expect(await status("UI-307", `<ol>${row(words)}</ol>`)).toBe(
    "not-applicable",
  );
  expect(
    await status(
      "UI-307",
      `<ol>${row("<button>Delete</button>")}${row("<button>Delete</button>")}</ol>`,
    ),
  ).toBe("not-applicable");
});
