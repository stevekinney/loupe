import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProjectRules, readProjectRules } from "./project-rules";
import { runProbes, selectProbes } from "./run-probes";

const block = (value: unknown) => ["# Values", "```loupe", JSON.stringify(value), "```"].join("\n");
const rules = {
  "UI-022": { minimum: 1.4, maximum: 1.7, largeMinimum: 1.3, largeFrom: 18 },
  "UI-024": { maximumPairs: 7 },
};
test("repository rules apply in a nested folder and never escape a nested checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "loupe-rules-"));
  try {
    const nested = join(root, "application");
    mkdirSync(nested);
    writeFileSync(join(root, "ui.rules.md"), block(rules));
    expect(readProjectRules(nested)).toEqual(rules);
    mkdirSync(join(nested, ".git"));
    expect(readProjectRules(nested)).toEqual({});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a numeric block overrides the declared hierarchy budget without discarding other rules", () => {
  const declaration = "## Values\n- UI-024, type hierarchy: at most 11 distinct font-size and font-weight pairs on a page, not 6.\n";
  expect(parseProjectRules(declaration + block(rules))).toEqual(rules);
  expect(parseProjectRules(declaration + block({ "UI-022": rules["UI-022"] }))).toEqual({
    ...rules, "UI-024": { maximumPairs: 11 },
  });
  expect(() => parseProjectRules(declaration + block({ "UI-024": { maximumPairs: 0 } }))).toThrow();
});

test("prose cannot waive a probe, and unsupported or ambiguous values stop measurement", () => {
  expect(parseProjectRules("UI-024 accepted debt, cap 60")).toEqual({});
  const example = ["````markdown", block(rules), "````"].join("\n");
  expect(parseProjectRules(example)).toEqual({});
  expect(parseProjectRules(example + "\n" + block(rules))).toEqual(rules);
  for (const value of [
    { "UI-125": { minimum: 12 } },
    { "UI-024": { maximumPairs: 6.5 } },
    { "UI-022": { ...rules["UI-022"], maximum: 1 } },
    { "UI-022": { ...rules["UI-022"], skip: true } },
    { "UI-024": { maximumPairs: 0 } },
  ]) expect(() => parseProjectRules(block(value))).toThrow();
  expect(() => parseProjectRules(block(rules) + "\n" + block(rules))).toThrow();
  expect(() => parseProjectRules("```loupe\n{}")).toThrow();
});

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });
const read = async (html: string, id: string, projectRules = {}) => {
  const rows = await runProbes(browser, "data:text/html," + encodeURIComponent(html),
    selectProbes(id), { width: 1000, height: 800, scope: "body", projectRules });
  return rows[0]?.status;
};

test("line height uses the configured band including the large type boundary", async () => {
  const paragraph = (size: number, ratio: number) => `<p style="font-size:${size}px;line-height:${ratio}">${"A sentence long enough to flow over multiple lines in the example. ".repeat(4)}</p>`;
  expect(await read(paragraph(16, 1.625), "UI-022")).toBe("fail");
  expect(await read(paragraph(16, 1.625), "UI-022", rules)).toBe("pass");
  expect(await read(paragraph(18, 1.3), "UI-022", rules)).toBe("pass");
  expect(await read(paragraph(17, 1.3), "UI-022", rules)).toBe("fail");
  expect(await read(paragraph(18, 1.8), "UI-022", rules)).toBe("fail");
});

test("only visible type pairs consume the project budget and the next pair still fails", async () => {
  const set = Array.from({ length: 7 }, (_, i) => `<span style="font-size:${12+i}px">Pair ${i}</span>`).join("");
  const extra = '<span style="font-size:24px">More</span>';
  expect(await read(set, "UI-024")).toBe("fail");
  expect(await read(set + `<div style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">${extra}</div>`, "UI-024", rules)).toBe("pass");
  expect(await read(set + extra, "UI-024", rules)).toBe("fail");
});

test("UI-021 measures long prose, excluding preformatted lines and separate cells", async () => {
  const line = "readable prose ".repeat(20);
  const rendered = (body: string) => `<div style="white-space:nowrap">${body}</div>`;
  expect(await read(rendered(`<pre>${line}</pre><table><tr><td>${line}</td></tr></table>`), "UI-021")).toBe("not-applicable");
  expect(await read(rendered(`<p>${line}</p>`), "UI-021")).toBe("fail");
});

test("UI-125 reads coarse pointer styles and catches small touch fields", async () => {
  const field = (condition: string) => `<style>input{font-size:13px}@media (pointer:${condition}){input{font-size:16px}}</style><input>`;
  expect(await read(field("coarse"), "UI-125")).toBe("pass");
  expect(await read(field("fine"), "UI-125")).toBe("fail");
});
