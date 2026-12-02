import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { repositoryRoot } from "../generate/generate";
import { allProbes } from "./all";

// Regression: UI-199 read the page's text before its fetched data was drawn, so on a slow load the fixed page's
// legitimate dash for a null value looked like a zero turned into a placeholder.
const pageFolder = join(repositoryRoot, "fixtures", "pages", "UI-199");
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.endsWith("data.json"))
      await new Promise((resolve) => setTimeout(resolve, 500));
    const file = Bun.file(join(pageFolder, path.split("/").at(-1) ?? ""));
    return (await file.exists())
      ? new Response(file)
      : new Response("not found", { status: 404 });
  },
});

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  server.stop(true);
  await browser.close();
});

test("UI-199 passes the fixed page when its data arrives half a second after load", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-199");
  if (!probe) throw new Error("UI-199 probe missing");
  const page = await browser.newPage();
  try {
    await page.goto(`${server.url}fixed.html`, { waitUntil: "load" });
    const result = await probe.run({
      page,
      scope: page.locator("body"),
      mode: "page",
    });
    expect(result).toEqual({ status: "pass" });
  } finally {
    await page.close();
  }
});
