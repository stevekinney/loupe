import { afterAll, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveInside, runTool } from "./anthropic";

const root = mkdtempSync(join(tmpdir(), "loupe-tools-root-"));
const outside = mkdtempSync(join(tmpdir(), "loupe-tools-outside-"));
mkdirSync(join(root, "cards"));
writeFileSync(join(root, "cards", "a.md"), "alpha\nbeta\ngamma\n");
writeFileSync(join(outside, "secret.txt"), "secret");
symlinkSync(join(outside, "secret.txt"), join(root, "cards", "link.txt"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

test("the reviewer's tools read inside the plugin folder and refuse anything that escapes it", () => {
  expect(
    runTool(root, "Read", { file_path: join(root, "cards", "a.md") }),
  ).toEqual({
    content: "alpha\nbeta\ngamma\n",
    isError: false,
  });
  expect(() => resolveInside(root, join(outside, "secret.txt"))).toThrow(
    "outside",
  );
  expect(() => resolveInside(root, "../../etc/passwd")).toThrow();
  // A symlink inside the folder that points outside it must not be followed.
  expect(
    runTool(root, "Read", { file_path: join(root, "cards", "link.txt") })
      .isError,
  ).toBe(true);
});

test("Grep returns context lines and treats no match as a result, and Glob lists matches", () => {
  const found = runTool(root, "Grep", {
    pattern: "beta",
    path: root,
    context: 1,
  });
  expect(found.isError).toBe(false);
  expect(found.content).toContain("alpha");
  expect(found.content).toContain("gamma");
  expect(runTool(root, "Grep", { pattern: "zzz", path: root })).toEqual({
    content: "No matches.",
    isError: false,
  });
  expect(runTool(root, "Glob", { pattern: "cards/*.md" }).content).toBe(
    join(root, "cards", "a.md"),
  );
  expect(runTool(root, "Bash", { command: "ls" }).isError).toBe(true);
});
