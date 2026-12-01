/**
 * Generates the ui-rules skill from the catalog: SKILL.md, one reference card per category, and rules.index.json.
 * Run with `bun run generate`. `bun test` fails when the committed output is stale.
 */
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { categories, defects } from "../catalog/load";
import {
  renderCardTable,
  renderReferenceCards,
  renderRulesIndex,
} from "./render-references";

export const repositoryRoot = join(import.meta.dir, "..", "..");
export const skillDirectory = join(
  repositoryRoot,
  "plugins",
  "loupe",
  "skills",
  "ui-rules",
);

export async function renderSkillFiles(): Promise<Map<string, string>> {
  const template = await Bun.file(
    join(import.meta.dir, "..", "templates", "ui-rules-skill.md"),
  ).text();
  const cards = renderReferenceCards(categories, defects);
  const files = new Map<string, string>();
  files.set(
    "SKILL.md",
    template
      .replace("{{RULE_COUNT}}", String(defects.length))
      .replace("{{CARD_TABLE}}", renderCardTable(cards, defects)),
  );
  for (const card of cards)
    files.set(join("references", card.fileName), card.markdown);
  files.set(
    "rules.index.json",
    `${JSON.stringify(renderRulesIndex(cards, defects), null, 2)}\n`,
  );
  return files;
}

async function main() {
  const files = await renderSkillFiles();
  await rm(join(skillDirectory, "references"), {
    recursive: true,
    force: true,
  });
  await mkdir(join(skillDirectory, "references"), { recursive: true });
  for (const [relativePath, contents] of files)
    await Bun.write(join(skillDirectory, relativePath), contents);
  const written = await readdir(join(skillDirectory, "references"));
  console.log(
    `Wrote SKILL.md, rules.index.json and ${written.length} reference cards to ${skillDirectory}`,
  );
}

if (import.meta.main) await main();
