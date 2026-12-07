/**
 * Generates everything derived from the catalog: the ui-rules skill (SKILL.md, one reference card per
 * category, the hand-written design card, rules.index.json), CATALOG.md and the specimen fixtures. Run with `bun run generate`.
 * `bun test` fails when the committed output is stale.
 */
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { categories, defects } from "../catalog/load";
import specimens from "../catalog/specimens.json";
import { renderCatalog } from "./render-catalog";
import { renderFixturePage } from "./render-fixtures";
import { renderRoutingCase, routingCases } from "./render-routing-evals";
import {
  renderCardTable,
  renderReferenceCards,
  renderRulesIndex,
} from "./render-references";

export const repositoryRoot = join(import.meta.dir, "..", "..");
export const skillPath = join("plugins", "loupe", "skills", "ui-rules");
export const fixturesPath = "fixtures";
export const evalsPath = join("plugins", "loupe", "evals");
const catalogDirectory = join(import.meta.dir, "..", "catalog");

/** Every generated file, keyed by its path relative to the repository root. */
export async function renderGeneratedFiles(): Promise<Map<string, string>> {
  const template = await Bun.file(
    join(import.meta.dir, "..", "templates", "ui-rules-skill.md"),
  ).text();
  const cards = renderReferenceCards(categories, defects);
  const files = new Map<string, string>();
  files.set(
    join(skillPath, "SKILL.md"),
    template
      .replace("{{RULE_COUNT}}", String(defects.length))
      .replace("{{CARD_TABLE}}", renderCardTable(cards, defects)),
  );
  for (const card of cards)
    files.set(join(skillPath, "references", card.fileName), card.markdown);
  // The design card is written by hand: it is guidance for composing a screen, not a list of catalog defects.
  files.set(
    join(skillPath, "references", "design.md"),
    await Bun.file(join(import.meta.dir, "..", "templates", "design-card.md")).text(),
  );
  files.set(
    join(skillPath, "rules.index.json"),
    `${JSON.stringify(renderRulesIndex(cards, defects), null, 2)}\n`,
  );
  files.set("CATALOG.md", renderCatalog(categories, defects));
  files.set(
    join(fixturesPath, "specimens.html"),
    renderFixturePage(defects, specimens),
  );
  for (const routingCase of routingCases)
    files.set(
      join(evalsPath, routingCase.name, "case.yaml"),
      renderRoutingCase(routingCase),
    );
  for (const asset of ["specimens.css", "specimen-behavior.js"])
    files.set(
      join(fixturesPath, asset),
      await Bun.file(join(catalogDirectory, asset)).text(),
    );
  return files;
}

/**
 * Folders `generate` empties before writing. Only folders that hold nothing but generated files belong here:
 * fixtures/ also holds the hand-written page pairs in fixtures/pages, so its generated files are overwritten in place.
 */
export const clearedDirectories = [join(skillPath, "references")];

async function main() {
  const files = await renderGeneratedFiles();
  // Results from eval runs live beside the cases; only the generated case folders are replaced.
  for (const routingCase of routingCases)
    await rm(join(repositoryRoot, evalsPath, routingCase.name), {
      recursive: true,
      force: true,
    });
  for (const directory of clearedDirectories)
    await rm(join(repositoryRoot, directory), { recursive: true, force: true });
  for (const [relativePath, contents] of files) {
    await mkdir(dirname(join(repositoryRoot, relativePath)), {
      recursive: true,
    });
    await Bun.write(join(repositoryRoot, relativePath), contents);
  }
  console.log(`Wrote ${files.size} generated files under ${repositoryRoot}`);
}

if (import.meta.main) await main();
