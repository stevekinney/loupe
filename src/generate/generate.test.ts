import { describe, expect, test } from "bun:test";
import { join, relative } from "node:path";
import {
  clearedDirectories,
  renderGeneratedFiles,
  repositoryRoot,
  skillPath,
} from "./generate";

const files = await renderGeneratedFiles();
const skillFiles = new Map(
  [...files]
    .filter(([path]) => path.startsWith(skillPath))
    .map(([path, contents]) => [relative(skillPath, path), contents]),
);

describe("generated output", () => {
  test("the committed files match the catalog (run `bun run generate` when this fails)", async () => {
    for (const [relativePath, contents] of files) {
      const committed = await Bun.file(
        join(repositoryRoot, relativePath),
      ).text();
      expect({ relativePath, contents: committed }).toEqual({
        relativePath,
        contents,
      });
    }
  });
});

test("generate clears only folders whose every file it writes", async () => {
  // Regression: generate once removed all of fixtures/ and deleted every hand-written page pair in fixtures/pages.
  for (const directory of clearedDirectories) {
    const onDisk = [
      ...new Bun.Glob("**/*").scanSync(join(repositoryRoot, directory)),
    ].map((file) => join(directory, file));
    const generated = new Set(files.keys());
    expect({
      directory,
      notGenerated: onDisk.filter((file) => !generated.has(file)),
    }).toEqual({ directory, notGenerated: [] });
  }
});

test("every rule has its specimen image for CATALOG.md (run `bun run catalog:images` when this fails)", async () => {
  const { defects } = await import("../catalog/load");
  const missing = [];
  for (const defect of defects)
    if (!(await Bun.file(join(repositoryRoot, "fixtures", "catalog", `${defect.id}.png`)).exists()))
      missing.push(defect.id);
  expect(missing).toEqual([]);
});

describe("ui-rules skill", () => {
  test("SKILL.md stays under 10 KB and each reference card under 12 KB", () => {
    for (const [relativePath, contents] of skillFiles) {
      if (!relativePath.endsWith(".md")) continue;
      const limit = relativePath === "SKILL.md" ? 10_000 : 12_000;
      expect({
        relativePath,
        overLimit: Buffer.byteLength(contents) > limit,
      }).toEqual({
        relativePath,
        overLimit: false,
      });
    }
  });

  test("rules.index.json lists exactly the rule IDs the cards define, each once", () => {
    const index: { id: string; card: string }[] = JSON.parse(
      skillFiles.get("rules.index.json") ?? "[]",
    );
    const defined = [...skillFiles]
      .filter(([relativePath]) => relativePath.startsWith("references"))
      .flatMap(([relativePath, contents]) =>
        [...contents.matchAll(/^### (UI-\d{3}) /gm)].map((match) => ({
          id: match[1] ?? "",
          card: relativePath,
        })),
      );
    const byId = (a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id);
    expect(index.map(({ id, card }) => ({ id, card })).sort(byId)).toEqual(
      defined.sort(byId),
    );
  });
});
