import { expect, test } from "bun:test";
import { findingsSection } from "./findings-section";

const table = "| HIGH | a | b | c | d | rendered |";

test("finds the Findings section under every heading style the reviewer has used", () => {
  for (const heading of [
    "## Findings",
    "## 4. Findings",
    "4. **Findings**",
    "**4. Findings**",
    "### Findings:",
  ])
    expect(
      findingsSection(
        `intro\n\n${heading}\n\n${table}\n\n5. **Show the person**\nnothing`,
      ),
    ).toContain(table);
});

test("stops at Show the person and returns nothing when there is no Findings heading", () => {
  expect(
    findingsSection(`## Findings\n${table}\n## 5. Show the person\nleaked`),
  ).not.toContain("leaked");
  expect(findingsSection("Findings remain open.\n| HIGH |")).toBe("");
});
