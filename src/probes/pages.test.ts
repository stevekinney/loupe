/**
 * Probes whose check a specimen stage can't hold (viewports, routes, network, real dialogs) are proven against
 * purpose-built page pairs instead: fixtures/pages/<rule>/defect.html must fail and fixed.html must pass, in page mode,
 * served over HTTP by a local server. A probe with neither a page pair nor an entry in fixtures/pages/unprovable.json
 * fails this suite. Run one rule with `bun test src/probes/pages.test.ts -t UI-123`.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { type Browser, chromium } from "playwright";
import { fixturesPath, repositoryRoot } from "../generate/generate";
import { loadCategoryProbes } from "./registry";
import { touchOnlyRules } from "./touch-only";
import type { Probe, ProbeResult } from "./types";

const fixturesDirectory = join(repositoryRoot, fixturesPath);
const pagesDirectory = join(fixturesDirectory, "pages");
const unprovable: Record<string, string> = await Bun.file(
  join(pagesDirectory, "unprovable.json"),
)
  .json()
  .catch(() => ({}));
const probes = [...(await loadCategoryProbes()).values()]
  .flat()
  .filter((probe) => !probe.calibration.representable);

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

/** Static files from fixtures/; any write request succeeds with an empty JSON body; unknown paths are 404. */
function serveFixtures() {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method !== "GET" && request.method !== "HEAD")
        return Response.json({ ok: true });
      const path = normalize(
        join(fixturesDirectory, decodeURIComponent(url.pathname)),
      );
      if (!path.startsWith(fixturesDirectory))
        return new Response("Forbidden", { status: 403 });
      const file = Bun.file(
        path.endsWith("/") ? join(path, "index.html") : path,
      );
      if (await file.exists()) return new Response(file);
      return new Response(
        "<!doctype html><title>Not found</title><h1>Not found</h1>",
        {
          status: 404,
          headers: { "content-type": "text/html" },
        },
      );
    },
  });
}

async function runOnPage(
  probe: Probe,
  variant: "defect" | "fixed",
): Promise<ProbeResult> {
  // A timed-out test makes bun kill its child processes, Chromium included; relaunch so one timeout can't fail every later test.
  if (!browser.isConnected())
    browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    // A touch-only rule is judged in a touch context; on a fine pointer it is not applicable.
    hasTouch: touchOnlyRules.includes(probe.id),
  });
  try {
    await page.goto(
      `http://localhost:${server.port}/pages/${probe.id}/${variant}.html`,
      { waitUntil: "load" },
    );
    return await probe.run({ page, scope: page.locator("body"), mode: "page" });
  } finally {
    await page.close();
  }
}

beforeAll(async () => {
  server = serveFixtures();
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  // Stop the server first: Chromium waits about three seconds on open keep-alive connections before it closes.
  await server?.stop(true);
  await browser?.close();
});

describe("page pairs", () => {
  test("every probe a specimen can't prove has a page pair or a recorded reason", () => {
    const missing = probes
      .map((probe) => probe.id)
      .filter(
        (id) =>
          !existsSync(join(pagesDirectory, id, "defect.html")) &&
          !(id in unprovable),
      );
    expect(missing).toEqual([]);
  });

  for (const probe of probes.filter((candidate) =>
    existsSync(join(pagesDirectory, candidate.id, "defect.html")),
  )) {
    test(`${probe.id} fails its defect page and passes its fixed page`, async () => {
      const defect = await runOnPage(probe, "defect");
      const fixed = await runOnPage(probe, "fixed");
      expect({
        id: probe.id,
        defect: defect.status,
        fixed: fixed.status,
      }).toEqual({
        id: probe.id,
        defect: "fail",
        fixed: "pass",
      });
    });
  }
});
