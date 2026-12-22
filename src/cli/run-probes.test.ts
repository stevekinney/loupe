import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import type { Probe } from "../probes/types";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPlaywright, runPageProbes, runProbes, selectProbes } from "./run-probes";

const root = mkdtempSync(join(tmpdir(), "loupe-playwright-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A folder holding a project's package.json, so a require from it resolves through its node_modules. */
const project = (name: string) => {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "package.json"), "{}");
  return directory;
};

/** A package at `<directory>/<packageName>` whose entry exports its own label. */
const stub = (directory: string, packageName: string, label: string) => {
  const folder = join(directory, packageName);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({ name: packageName, main: "index.js" }),
  );
  writeFileSync(
    join(folder, "index.js"),
    `module.exports = { label: ${JSON.stringify(label)} };`,
  );
  return folder;
};

/**
 * Bun keeps each package's dependencies in its own store folder and links only the direct dependency into the
 * root's node_modules, so `playwright` is reachable from `@playwright/test` but not from the project.
 */
const hoistOnlyPlaywrightTest = (
  directory: string,
  playwrightLabel: string,
) => {
  const store = join(
    directory,
    "node_modules",
    ".bun",
    "playwright-test@1.0.0",
    "node_modules",
  );
  const installed = stub(store, "@playwright/test", "playwright test");
  stub(store, "playwright", playwrightLabel);
  mkdirSync(join(directory, "node_modules", "@playwright"), {
    recursive: true,
  });
  symlinkSync(
    installed,
    join(directory, "node_modules", "@playwright", "test"),
  );
};

const labelOf = (playwright: unknown) =>
  (playwright as { label: string }).label;

describe("loadPlaywright", () => {
  test("uses the playwright the project installed", () => {
    const directory = project("direct");
    stub(join(directory, "node_modules"), "playwright", "project playwright");
    expect(labelOf(loadPlaywright([], directory))).toBe("project playwright");
  });

  test("finds playwright beside @playwright/test when a Bun monorepo hoists only @playwright/test", () => {
    const directory = project("bun-monorepo");
    hoistOnlyPlaywrightTest(directory, "playwright beside test");
    expect(labelOf(loadPlaywright([], directory))).toBe(
      "playwright beside test",
    );
  });

  test("falls back to playwright-core when neither playwright nor @playwright/test is installed", () => {
    const directory = project("core-only");
    stub(join(directory, "node_modules"), "playwright-core", "playwright core");
    expect(labelOf(loadPlaywright([], directory))).toBe("playwright core");
  });

  test("tries the folder a local page is served from after the project's own", () => {
    const empty = project("empty-project");
    const served = project("served-checkout");
    stub(join(served, "node_modules"), "playwright", "served playwright");
    expect(labelOf(loadPlaywright([served], empty))).toBe("served playwright");
  });

  test("takes the project's playwright before the one beside @playwright/test", () => {
    const directory = project("project-over-test");
    hoistOnlyPlaywrightTest(directory, "playwright beside test");
    stub(join(directory, "node_modules"), "playwright", "project playwright");
    expect(labelOf(loadPlaywright([], directory))).toBe("project playwright");
  });

  test("takes the one beside @playwright/test before playwright-core", () => {
    const directory = project("test-over-core");
    hoistOnlyPlaywrightTest(directory, "playwright beside test");
    stub(join(directory, "node_modules"), "playwright-core", "playwright core");
    expect(labelOf(loadPlaywright([], directory))).toBe(
      "playwright beside test",
    );
  });

  test("takes the project's own playwright-core before the served folder's playwright", () => {
    const directory = project("core-over-served");
    const served = project("core-over-served-checkout");
    stub(join(directory, "node_modules"), "playwright-core", "project core");
    stub(join(served, "node_modules"), "playwright", "served playwright");
    expect(labelOf(loadPlaywright([served], directory))).toBe("project core");
  });

  test("names every place it looked when none has Playwright", () => {
    const empty = project("nothing");
    const served = project("nothing-served");
    let message = "";
    try {
      loadPlaywright([served], empty);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("needs Playwright");
    expect(message).toContain(empty);
    expect(message).toContain(served);
    expect(message).toContain("@playwright/test");
    expect(message).toContain("playwright-core");
    expect(message).toContain("bun add -d playwright");
  });
});

describe("runProbes on a page that fills in after load", () => {
  // A single-page app is empty at the load event and renders from a fetch. Probes that read it then report "not
  // applicable" for content the capture's own screenshot shows, and a later probe sees a different page than an
  // earlier one. The probes read the page once it has settled, as the capture does.
  const panelOptions = { scope: "main", width: 800, height: 600 };
  const panelUrl = (html: string) => `data:text/html,${encodeURIComponent(`<main>${html}</main>`)}`;

  test("UI-226 replays the open modal and measures the actual scroll lock", async () => {
    for (const reserve of [true, false]) {
      const url = panelUrl(`<style>
        html { scrollbar-gutter: stable }
        html:has(:modal) { overflow: hidden; scrollbar-gutter: auto }
        html:has(:modal) body { overflow: hidden; scrollbar-gutter: ${reserve ? "stable" : "auto"} }
        main { height: 1600px; }
      </style><button onclick="document.querySelector('dialog').showModal()">Open</button>
      <dialog><button>Inside</button></dialog>`);
      const rows = await runProbes(browser, url, selectProbes("UI-226"), {
        ...panelOptions, steps: [{ action: "click:button", step: { kind: "click", selector: "main > button" } }],
        readySelector: "dialog[open]",
      });
      expect(rows[0]?.status).toBe(reserve ? "pass" : "fail");
    }
  });

  test("a resize cannot silently replace an expanded state for later measurements", async () => {
    const rotate: Probe = {
      id: "UI-005", tier: "dom", calibration: { representable: true },
      run: async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 800 });
        await page.locator("details:not([open])").waitFor({ state: "visible" });
        await page.setViewportSize({ width: 800, height: 600 });
        return { status: "pass" };
      },
    };
    const inspect: Probe = {
      id: "UI-021", tier: "dom", calibration: { representable: true },
      run: async ({ scope }) => await scope.locator("details[open] input").isVisible()
        ? { status: "pass" }
        : { status: "fail", findings: [{ message: "wrong state" }] },
    };
    const url = panelUrl(`<details><summary>Details</summary><input></details>
      <script>addEventListener("resize", () => { if (innerWidth < 600) document.querySelector("details").open = false; })</script>`);
    const rows = await runProbes(browser, url, [rotate, inspect], {
      ...panelOptions, panels: [{ index: 0, kind: "details", label: "Details" }],
    });
    expect(rows.map(row => row.status)).toEqual(["not-verified", "pass"]);
    expect(rows[0]?.detail).toContain("Details");
  });

  test("a probe that closes a panel cannot persist its altered state into the replay", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response(`<main><details><summary>Tools</summary><input></details></main>
        <script>if (sessionStorage.closed) document.querySelector("input").remove()</script>`,
        { headers: { "content-type": "text/html" } }),
    });
    const change: Probe = {
      id: "UI-005", tier: "dom", calibration: { representable: true },
      async run({ page }) {
        await page.evaluate(() => {
          sessionStorage.closed = "1";
          document.querySelector("details")!.open = false;
        });
        return { status: "fail", findings: [{ message: "lost input" }] };
      },
    };
    const check: Probe = {
      id: "UI-021", tier: "dom", calibration: { representable: true },
      run: async ({ scope }) => await scope.locator("details[open] input").isVisible()
        ? { status: "pass" }
        : { status: "fail", findings: [{ message: "stale panel" }] },
    };
    try {
      const rows = await runProbes(browser, server.url.href, [change, check], {
        ...panelOptions, panels: [{ index: 0, kind: "details", label: "Tools" }],
      });
      expect(rows[0]?.detail).toContain("lost input");
      expect(rows[0]?.detail).toContain("Tools");
      expect(rows.map(row => row.status)).toEqual(["fail", "pass"]);
    } finally {
      await server.stop(true);
    }
  });

  test("keeps what a pass left out when only an opened panel has it", async () => {
    const partly: Probe = {
      id: "UI-296",
      tier: "dom",
      calibration: { representable: true },
      run: async ({ scope }) =>
        (await scope.locator("details[open]").count()) > 0
          ? { status: "pass", note: "2 disclosures were not measured: 2 a link." }
          : { status: "pass" },
    };
    const rows = await runPageProbes(browser, panelUrl("<details><summary>Lines</summary>Two chairs</details>"), [partly], panelOptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pass", detail: "Lines: 2 disclosures were not measured: 2 a link." });
  });

  test("leaves a panel named like a command closed and says so", async () => {
    const seen: string[] = [];
    const quiet: Probe = {
      id: "UI-296",
      tier: "dom",
      calibration: { representable: true },
      run: async () => ({ status: "pass" }),
    };
    const rows = await runPageProbes(browser, panelUrl("<details><summary>Delete account</summary>Gone</details>"), [quiet], panelOptions, (note) => seen.push(note));
    expect(rows[0]?.status).toBe("pass");
    expect(seen).toEqual(['"Delete account" stayed closed: named like a command']);
  });

  test("measures the content that a fetch delivers after the load event", async () => {
    const { chromium } = await import("playwright");
    const { runProbes, selectProbes } = await import("./run-probes");
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        if (new URL(request.url).pathname === "/data") {
          await Bun.sleep(900);
          return new Response("Opens at 9:00 AM");
        }
        return new Response(
          `<!doctype html><title>Late</title><main id="app"></main><script>
            fetch("/data").then((response) => response.text()).then((text) => {
              document.getElementById("app").innerHTML = '<p style="width:60px">' + text + "</p>";
            });
          </script>`,
          { headers: { "content-type": "text/html" } },
        );
      },
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const rows = await runProbes(browser, `http://127.0.0.1:${server.port}/`, selectProbes("UI-206"), {
        scope: "body",
        width: 375,
        height: 800,
      });
      expect(rows.map((row) => [row.id, row.status])).toEqual([["UI-206", "pass"]]);
    } finally {
      await browser.close();
      await server.stop(true);
    }
  }, 20_000);

  test("waits for a finite fetch while an event stream stays open", async () => {
    const { watchRequests } = await import("../verify/page-ready");
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/events") return new Response(new ReadableStream({
          start(controller) { controller.enqueue(new TextEncoder().encode(": connected\n\n")); },
        }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
        if (path === "/data") {
          await delayed;
          return new Response("Delivered");
        }
        return new Response(`<script>
          fetch('/events');
          fetch('/data').then(response => response.text()).then(text => document.body.textContent = text);
        </script>`, { headers: { "content-type": "text/html" } });
      },
    });
    const page = await browser.newPage();
    const watch = watchRequests(page);
    try {
      const streamResponse = page.waitForResponse(response => response.url().endsWith("/events"));
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await streamResponse;
      let completed = false;
      const settling = watch.settled().then(result => { completed = true; return result; });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(completed).toBe(false);
      release();
      expect(await settling).toBe(true);
      expect(await page.locator("body").textContent()).toBe("Delivered");
    } finally {
      release();
      watch.stop();
      await page.close();
      await server.stop(true);
    }
  }, 20_000);
});

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

// A probe that opens a context of its own, as a first-visit or locale check does, and reports the width it got.
const opensOwnContext = (width: number): Probe => ({
  id: "UI-999",
  tier: "dom",
  calibration: { representable: true },
  async run({ page }) {
    const context = await page.context().browser()!.newContext({ viewport: { width, height: 812 } });
    try {
      const other = await context.newPage();
      const seen = await other.evaluate(() => window.innerWidth);
      return seen === 390 ? { status: "pass" } : { status: "fail", findings: [{ message: `opened at ${seen}` }] };
    } finally {
      await context.close();
    }
  },
});

const url = "data:text/html,<p>board</p>";
const options = { scope: "body", width: 390, height: 800 };

test("on a board, a context a probe opens keeps the board's width, and the browser is put back afterwards", async () => {
  const [row] = await runProbes(browser, url, [opensOwnContext(375)], { ...options, fixedWidth: true });
  expect(row!.status).toBe("pass");
  expect(Object.hasOwn(browser, "newContext")).toBe(false);
});

test("on a page, a context a probe opens keeps the size the probe asked for", async () => {
  const [row] = await runProbes(browser, url, [opensOwnContext(375)], options);
  expect(row!.status).toBe("fail");
});

const resizes = (width: number, height: number): Probe => ({
  id: "UI-998",
  tier: "dom",
  calibration: { representable: true },
  async run({ page }) {
    await page.setViewportSize({ width, height });
    return { status: "pass" };
  },
});

test("on a board, a width sweep passes at the board's width and a rotation is not verified", async () => {
  const desktop = { ...options, width: 1280, height: 900, fixedWidth: true };
  const [sweep] = await runProbes(browser, url, [resizes(320, 900)], desktop);
  expect(sweep!.status).toBe("pass");
  const [rotation] = await runProbes(browser, url, [resizes(375, 812)], desktop);
  expect(rotation!.status).toBe("not-verified");
  const [landscape] = await runProbes(browser, url, [resizes(812, 375)], { ...options, fixedWidth: true });
  expect(landscape!.status).toBe("not-verified");
});
