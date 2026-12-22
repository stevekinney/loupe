import { renderReport } from "./report";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { captureCell } from "./capture-cell";
import { assessReadiness } from "./record";

const folder = mkdtempSync(join(tmpdir(), "loupe-missing-"));
let browser: Browser;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/redirect") return Response.redirect(new URL("/missing", request.url));
    const status = path === "/soft" ? 200 : path === "/outage" ? 503 : 404;
    const html = `<!doctype html><link rel="icon" href="data:,"><main>
      <h1>Page not found</h1>
      <p>Check the address or find another destination here.</p>
      <a href="/">Home</a>
      <input type="search" aria-label="Find a page" ${path === "/hidden" ? "hidden" : ""}>
      ${path === "/asset" ? '<img src="/bad.png">' : ""}
      ${path === "/same" ? '<script>fetch(location.href)</script>' : ""}
      ${path === "/console" ? '<script>console.error("Failed to load resource: the server responded with a status of 404 (Not Found)")</script>' : ""}
      ${path === "/throw" ? '<script>throw Error("broken handler")</script>' : ""}
      ${path === "/replace" ? '<script>history.replaceState({}, "", "/elsewhere")</script>' : ""}
    </main>`;
    return new Response(html, { status, headers: { "content-type": "text/html" } });
  },
});

beforeAll(async () => {
  mkdirSync(join(folder, "captures"));
  mkdirSync(join(folder, "boxes"));
  browser = await chromium.launch();
});
afterAll(async () => {
  server.stop(true);
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
});

async function review(name: string, expect404 = true) {
  const page = { name, url: new URL(name, server.url).href, expect404 };
  const cell = await captureCell(browser, folder, page, 375, "light");
  const record = {
    tool: "Loupe", createdAt: "", commit: null, checkout: folder, base: null,
    environment: { platform: "", architecture: "", runtime: "", browser: "", origins: [], listeners: {} },
    tier: "quick" as const, cells: [cell], probes: [], weakenedChecks: [], notVerified: [],
  };
  const ledger = { verdicts: { [cell.id]: { result: "ok" as const, note: "Visible", at: "" } }, references: [] };
  const result = assessReadiness(record, ledger);
  return { cell, result, report: renderReport(record, result, ledger) };
}

test("an expected 404 verifies the actual missing page and records its status", async () => {
  const { cell, result, report } = await review("missing");
  expect(cell.status).toBe(404);
  expect(result.blockers).toEqual([]);
  expect(result.ready).toBe(true);
  expect(report).toContain("expected HTTP 404");
  expect((await review("missing", false)).result.ready).toBe(false);
});

for (const [path, reason] of [
  ["soft", "200"], ["outage", "503"], ["redirect", "redirect"],
  ["replace", "address"], ["hidden", "search"],
  ["asset", "console:"], ["same", "console:"], ["console", "console:"], ["throw", "broken handler"],
] as const) {
  test(`an expected 404 still rejects ${path}`, async () => {
    const { result } = await review(path);
    expect(result.ready).toBe(false);
    expect(result.blockers.join(" ")).toContain(reason);
  });
}

test("the packaged capture applies the 404 expectation to only the named page", async () => {
  const out = join(folder, "packaged");
  const url = new URL("missing", server.url).href;
  const child = Bun.spawn([
    "node", join(import.meta.dir, "../../plugins/loupe/scripts/ui-verify.mjs"), "capture",
    "--page", "wanted=" + url, "--page", "unexpected=" + url,
    "--expect-404", "wanted", "--rules", "UI-001", "--widths", "375", "--out", out,
  ], { stdout: "ignore", stderr: "inherit" });
  expect(await child.exited).toBe(0);
  const record = await Bun.file(join(out, "record.json")).json();
  const blockers = assessReadiness(record, { references: [], verdicts: {} }).blockers;
  expect(blockers.filter(item => item.startsWith("wanted@"))).toEqual(["wanted@375-light: no verdict yet."]);
  expect(blockers).toContain("unexpected@375-light: the page answered HTTP 404.");
});
