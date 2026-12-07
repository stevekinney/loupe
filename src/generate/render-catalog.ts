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
    const rows = defects
      .filter((defect) => defect.category === category.key)
      .map(
        (defect) =>
          `| ${defect.id} | ${cell(defect.title)} | ${cell(defect.why)} | ${cell(defect.fix)} | ${tierLabels[defect.detection.tier]} |`,
      );
    return [
      `## ${category.name}`,
      "",
      `${category.summary} The checks and pass conditions are in the [${category.name} card](plugins/loupe/skills/ui-rules/references/${category.key}.md).`,
      "",
      "| Rule | Defect | Why it fails | Fix | Checked by |",
      "| :-- | :-- | :-- | :-- | :-- |",
      ...rows,
    ].join("\n");
  });
  return [
    "# The Loupe catalog",
    "",
    `Every defect Loupe looks for: ${defects.length} rules in ${categories.length} areas. Each row names the defect, why it fails the person using the screen, and the fix. This page is generated from \`src/catalog/defects.json\`; don't edit it by hand.`,
    "",
    "To see the defects rendered, open `fixtures/specimens.html` from a checkout in a browser. It shows every rule as a planted defect on the left beside its fixed control on the right.",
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
