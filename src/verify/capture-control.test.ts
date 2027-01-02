import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { captureControl } from "./capture-control";

test("paired capture reads both logical directions and rejects a click with no state change", async () => {
  const root = mkdtempSync(join(tmpdir(), "loupe-pairs-"));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    await page.route("https://example.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<input type="checkbox" checked><span>Grid</span><button aria-checked="false" onclick="this.setAttribute(\'aria-checked\',\'true\')"><i>o</i></button><button aria-checked="true">Static</button>',
      }),
    );
    const common = { url: "https://example.test/", caption: "span", steps: [] };
    const box = await captureControl(page, { ...common, selector: "input", out: join(root, "box") });
    expect(box.on).toBe("A");
    expect(JSON.parse(readFileSync(box.files[2] + ".region", "utf8")).box).toHaveLength(4);
    const rail = await captureControl(page, {
      ...common,
      selector: "button:first-of-type",
      thumb: "i",
      out: join(root, "rail"),
    });
    expect(rail.on).toBe("B");
    expect(JSON.parse(readFileSync(rail.files[3] + ".region", "utf8")).digest).toHaveLength(64);
    const failure = await captureControl(page, {
      ...common,
      selector: "button:last-of-type",
      out: join(root, "static"),
    }).catch((error: Error) => error.message);
    expect(failure).toBe("Could not verify the intended control state.");
  } finally {
    await browser.close();
    rmSync(root, { recursive: true, force: true });
  }
});
