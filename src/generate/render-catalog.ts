import { type Category, type Defect, tierLabels } from "../catalog/types";

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to dashes. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

/**
 * CATALOG.md: every rule in the catalog on one page, grouped by area, for a person deciding whether Loupe looks
 * for the things they care about. The reference cards hold the same rules with their full checks, for the agent.
 */
export function renderCatalog(categories: Category[], defects: Defect[]): string {
  const tiers = Object.entries(tierLabels).map(([tier, label]) => {
    const count = defects.filter((defect) => defect.detection.tier === tier).length;
    return `| ${label} | ${count} |`;
  });
  const contents = categories.map((category) => {
    const count = defects.filter((defect) => defect.category === category.key).length;
    return `| [${category.name}](#${anchor(category.name)}) | ${count} | ${cell(category.summary)} |`;
  });
  const sections = categories.map((category) => {
    const rules = defects
      .filter((defect) => defect.category === category.key)
      .map((defect) =>
        [
          `### ${defect.id} ${defect.title}`,
          "",
          `${defect.why} The fix: ${defect.fix} Checked by: ${tierLabels[defect.detection.tier].toLowerCase()}.`,
          "",
          `![${defect.title.replaceAll("[", "(").replaceAll("]", ")")}: the defect on the left, the fix on the right](fixtures/catalog/${defect.id}.png)`,
        ].join("\n"),
      );
    return [
      `## ${category.name}`,
      "",
      `${category.summary} The checks and pass conditions are in the [${category.name} card](plugins/loupe/skills/ui-rules/references/${category.key}.md).`,
      "",
      rules.join("\n\n"),
    ].join("\n");
  });
  return [
    "# The Loupe catalog",
    "",
    `Every defect Loupe looks for: ${defects.length} rules in ${categories.length} areas. Each rule names the defect, why it fails the person using the screen, and the fix, with a picture of the defect on the left and the fixed version on the right. This page is generated from \`src/catalog/defects.json\`; don't edit it by hand.`,
    "",
    "The pictures are screenshots of `fixtures/specimens.html`, which holds every rule as a planted defect beside its fixed control. Open it from a checkout to try the ones that respond to hover, focus or typing. A still can't show a defect that only appears on interaction, at another width, or over time, so some pairs look alike.",
    "",
    "## How each rule is checked",
    "",
    "| Check | Rules |",
    "| :-- | --: |",
    ...tiers,
    "",
    "A source pattern is a search over the changed files. A rendered measurement reads values from the page in a real browser. An accessibility engine check is a named axe-core rule. A scripted interaction drives the page with keyboard, pointer, network or clock, then asserts. A human judgment is a yes-or-no question a reviewer answers from the rendered screen.",
    "",
    "## Areas",
    "",
    "| Area | Rules | Covers |",
    "| :-- | --: | :-- |",
    ...contents,
    "",
    sections.join("\n\n"),
    "",
  ].join("\n");
}
