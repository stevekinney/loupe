import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { runPageProbes, runProbes, selectProbes } from "./run-probes";

const initialDirectory = process.cwd();
let directory: string;
let browser: Browser;
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "loupe-type-"));
  writeFileSync(join(directory, ".git"), "gitdir: unused");
  process.chdir(directory);
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
  process.chdir(initialDirectory);
  rmSync(directory, { recursive: true, force: true });
});

test("UI-024 applies only a single valid project budget in both runners", async () => {
  const options = { scope: "body", width: 1280, height: 900 };
  const url = (count: number) => "data:text/html," + encodeURIComponent(
    `<main>${Array.from({ length: count }, (_, index) => `<p style="font-size:${index + 10}px">Text</p>`).join("")}</main>`,
  );
  const probes = selectProbes("UI-024");
  const run = async (count: number, pageRunner = false) => (await (pageRunner ? runPageProbes : runProbes)(browser, url(count), probes, options))[0]!;
  expect((await run(7)).status).toBe("fail");
  const rule = "- UI-024, type hierarchy: at most 11 distinct font-size and font-weight pairs on a page, not 6.";
  writeFileSync(join(directory, "ui.rules.md"), `# Overrides\n\n## Values\n\n${rule}\n`);
  for (const pageRunner of [false, true]) {
    const pass = await run(11, pageRunner);
    expect(pass.status).toBe("pass");
    expect(pass.detail).toContain("11 distinct font-size/weight pairs; limit 11 (ui.rules.md)");
    const fail = await run(12, pageRunner);
    expect(fail.status).toBe("fail");
    expect(fail.detail).toContain("12 distinct font-size/weight pairs");
    expect(fail.detail).toContain("11 (ui.rules.md)");
  }
  for (const invalid of [rule.replace("11", "eleven"), `${rule}\n${rule}`, rule.replace("11", "1.5")]) {
    writeFileSync(join(directory, "ui.rules.md"), `## Values\n${invalid}\n`);
    expect((await run(7)).status).toBe("fail");
  }
  writeFileSync(join(directory, "ui.rules.md"), `## Values\n\`\`\`markdown\n${rule}\n\`\`\`\n`);
  expect((await run(7)).status).toBe("fail");
});
