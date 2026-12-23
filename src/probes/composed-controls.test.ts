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

const row = (actions: string) => `<li><b>Layer</b><div>${actions}</div></li>`;
const words =
  "<button disabled>Move up</button><button>Move down</button><button>Remove</button>";
const icons = ["Move layer up", "Move layer down", "Remove layer"]
  .map(
    (label) =>
      `<button aria-label="${label}"><svg width="16" height="16"></svg></button>`,
  )
  .join("");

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
