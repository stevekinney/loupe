import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";

const script = join(
  repositoryRoot,
  "plugins",
  "loupe",
  "scripts",
  "ui-verify.mjs",
);
const page = `file://${join(repositoryRoot, "fixtures", "pages", "UI-005", "fixed.html")}`;
const folder = mkdtempSync(join(tmpdir(), "loupe-verify-"));

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const verify = (...args: string[]) => {
  const result = Bun.spawnSync(["node", script, ...args], {
    cwd: repositoryRoot,
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    error: result.stderr.toString(),
  };
};

test("explicit help succeeds and a missing command remains a usage error", () => {
  const help = verify("--help");
  expect(help.code).toBe(0);
  expect(help.out).toContain("Usage: ui-verify");
  expect(verify("check", "--help").code).toBe(0);
  expect(verify().code).toBe(2);
});

test("the committed ui-verify.mjs captures, refuses a reference before every cell is judged, and checks ready (run `bun run compile` when this fails)", () => {
  const capture = verify(
    "capture",
    "--page",
    `shop=${page}`,
    "--widths",
    "375",
    "--out",
    folder,
  );
  expect({
    code: capture.code,
    error: capture.error.includes("captured shop@375-light"),
  }).toEqual({ code: 0, error: true });

  expect(verify("check", "--record", folder).code).toBe(1);
  expect(
    verify("reference", "--record", folder, "--path", "design.png").code,
  ).toBe(1);

  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "ok",
      "--note",
      "banner fits",
    ).code,
  ).toBe(0);
  expect(
    verify("reference", "--record", folder, "--path", "design.png").code,
  ).toBe(0);

  const check = verify("check", "--record", folder);
  expect(check.code).toBe(0);
  expect(check.out).toContain("# UI verification: ready");
  expect(check.out).toContain("## Not verified");
});

test("a verdict needs a known cell, ok or problem, and a one-line note", () => {
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "nope@1-light",
      "--result",
      "ok",
      "--note",
      "x",
    ).code,
  ).toBe(2);
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "fine",
      "--note",
      "x",
    ).code,
  ).toBe(2);
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "ok",
      "--note",
      "",
    ).code,
  ).toBe(2);
});
