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

async function review(name: string, expect404 = true, origin = server.url.href) {
  let observed = false;
  const page = { name, url: new URL(name, origin).href, expect404, observe: () => { observed = true; } };
  const cell = await captureCell(browser, folder, page, 375, "light");
  const record = {
    tool: "Loupe", createdAt: "", commit: null, checkout: folder, base: null,
    environment: { platform: "", architecture: "", runtime: "", browser: "", origins: [], listeners: {} },
    tier: "quick" as const, cells: [cell], probes: [], weakenedChecks: [], notVerified: [],
  };
  const ledger = { verdicts: { [cell.id]: { result: "ok" as const, note: "Visible", at: "" } }, references: [] };
  const result = assessReadiness(record, ledger);
  return { cell, result, observed, report: renderReport(record, result, ledger) };
}

test("an expected 404 verifies the actual missing page and records its status", async () => {
  const { cell, result, report, observed } = await review("missing");
  expect(cell.status).toBe(404);
  expect(result.blockers).toEqual([]);
  expect(result.ready).toBe(true);
  expect(observed).toBe(true);
  expect(report).toContain("expected HTTP 404");
  expect((await review("missing", false)).result.ready).toBe(false);
});

test("a 404 without a reason phrase still contributes its controls to comparisons", async () => {
  // Chromium reports an empty pair of parentheses for the production response.
  const body = await (await fetch(new URL("missing", server.url))).text();
  const listener = Bun.listen({
    hostname: "127.0.0.1", port: 0,
    socket: {
      data(socket) {
        socket.end("HTTP/1.1 404 \r\nContent-Type: text/html\r\nConnection: close\r\n\r\n" + body);
      },
    },
  });
  try {
    const { cell, observed, result } = await review("no-reason", true, "http://127.0.0.1:" + listener.port);
    expect(cell.expected404?.diagnostic).toEndWith("404 ()");
    expect(result.blockers).toEqual([]);
    expect(observed).toBe(true);
  } finally {
    listener.stop(true);
  }
});

for (const [path, reason] of [
  ["soft", "200"], ["outage", "503"], ["redirect", "redirect"],
  ["replace", "address"], ["hidden", "search"],
  ["asset", "console:"], ["same", "console:"], ["console", "console:"], ["throw", "broken handler"],
] as const) {
  test(`an expected 404 still rejects ${path}`, async () => {
    const { result, observed } = await review(path);
    expect(observed).toBe(false);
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
