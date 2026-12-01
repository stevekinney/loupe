import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { renderSkillFiles, skillDirectory } from "./generate";

const files = await renderSkillFiles();

describe("ui-rules skill output", () => {
  test("the committed files match the catalog (run `bun run generate` when this fails)", async () => {
    for (const [relativePath, contents] of files) {
      expect({
        relativePath,
        contents: await Bun.file(join(skillDirectory, relativePath)).text(),
      }).toEqual({
        relativePath,
        contents,
      });
    }
  });

  test("SKILL.md stays under 10 KB and each reference card under 12 KB", () => {
    for (const [relativePath, contents] of files) {
      if (!relativePath.endsWith(".md")) continue;
      const limit = relativePath === "SKILL.md" ? 10_000 : 12_000;
      expect({
        relativePath,
        overLimit: Buffer.byteLength(contents) > limit,
      }).toEqual({ relativePath, overLimit: false });
    }
  });

  test("rules.index.json lists exactly the rule IDs the cards define, each once", () => {
    const index: { id: string; card: string }[] = JSON.parse(
      files.get("rules.index.json") ?? "[]",
    );
    const defined = [...files]
      .filter(([relativePath]) => relativePath.startsWith("references"))
      .flatMap(([relativePath, contents]) =>
        [...contents.matchAll(/^### (UI-\d{3}) /gm)].map((match) => ({
          id: match[1] ?? "",
          card: relativePath,
        })),
      );
    expect(
      index
        .map(({ id, card }) => ({ id, card }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual(defined.sort((a, b) => a.id.localeCompare(b.id)));
  });
});
