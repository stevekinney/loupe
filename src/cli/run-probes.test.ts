import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPlaywright } from "./run-probes";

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
