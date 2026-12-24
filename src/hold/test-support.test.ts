import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a test file that makes a repository leaves nothing of the fixtures in the temporary folder", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "loupe-support-")));
  try {
    // The run gets a temporary folder of its own, so that what it leaves is told apart from any other run's.
    const temporary = join(base, "temporary");
    mkdirSync(temporary);
    const file = join(base, "leftover.test.ts");
    writeFileSync(
      file,
      [
        `import { expect, test } from "bun:test";`,
        `import { useScratch } from ${JSON.stringify(join(import.meta.dir, "test-support"))};`,
        ``,
        `const scratch = useScratch();`,
        ``,
        `test("makes a repository", () => {`,
        `  const fixture = scratch();`,
        `  expect(fixture.repository().git("log", "--format=%s")).toBe("Start");`,
        `  fixture.cleanup();`,
        `});`,
        ``,
      ].join("\n"),
    );

    const run = spawnSync(process.execPath, ["test", file], {
      cwd: base,
      env: { ...process.env, TMPDIR: temporary },
      encoding: "utf8",
    });

    expect({ status: run.status, output: run.status === 0 ? "" : run.stderr + run.stdout }).toEqual({ status: 0, output: "" });
    expect(readdirSync(temporary).filter((name) => name.startsWith("loupe-hold"))).toEqual([]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
