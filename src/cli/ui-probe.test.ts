import { expect, test } from "bun:test";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { allProbes } from "../probes/all";

const script = join(
  repositoryRoot,
  "plugins",
  "loupe",
  "scripts",
  "ui-probe.mjs",
);

test("the committed ui-probe.mjs runs on Node and lists every probe (run `bun run compile` when this fails)", () => {
  const result = Bun.spawnSync(["node", script, "--list"]);
  expect(result.exitCode).toBe(0);
  const listed = result.stdout
    .toString()
    .trim()
    .split("\n")
    .map((line) => line.split("\t")[0]);
  expect(listed).toEqual(allProbes.map((probe) => probe.id));
});
