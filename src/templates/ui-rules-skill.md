---
name: ui-rules
description: Use while writing or editing user-interface code, styles, or interface copy in a web project, such as components, pages, forms, dialogs, tables, and CSS. Reads the project's rule overrides, then only the reference cards for the areas being touched. Each rule gives the defect, its fix, and one check with an exact pass condition.
---

# Interface rules

This skill holds {{RULE_COUNT}} rules for interface work, one per known defect, grouped into reference cards by area. Each rule says why the defect fails, what the fix does, and how to check for it, with a pass condition you can measure or a question a reviewer can answer.

## Precedence

- **The person's instructions** win over everything here.
- **The project override file** comes next: `ui.rules.md` at the repository root, when it exists. It may change taste values (type scale, radii, casing, motion timing, spacing steps) and record accepted debt, each entry with a reason. Read it before the cards.
- **These cards** apply to everything the override file doesn't address.
- **Accessibility floors never yield to taste**: contrast ratios, target sizes, visible focus, accessible names, and keyboard operation stay as the cards state them, whatever an override says.

## How to use it

Before editing, list the areas the change touches and read only those cards from the table below. A form change reads Forms, Form mechanics, and Microcopy, not all twenty-five.

While writing, apply the fix for every rule in those cards that the change could break. Take the earliest fix that works: delete the thing, use the platform's own element, reuse an existing component or token, correct the value, and only then add new code.

Before saying the work is done, check the rules you touched, using each rule's tier:

| Tier                 | How to run it                                                                                         |
| :------------------- | :---------------------------------------------------------------------------------------------------- |
| Source pattern       | Search the changed files for the pattern the check names                                              |
| Rendered measurement | Load the page in a real browser (Playwright when it is available) and read the values the check names |
| Accessibility engine | Run axe-core with the rule the check names                                                            |
| Scripted interaction | Drive the page with keyboard, pointer, network, or clock as the check describes, then assert          |
| Human judgment       | Look at the rendered screen and answer the reviewer's question with yes or no                         |

Report each touched rule by its ID with one of three results: passed, failed, or not verified. A check that could not run is not verified, never passed. Judge from the rendered screen, not from reading the code.

## Cards

{{CARD_TABLE}}

## The override file

A project that wants different taste values or has accepted debt adds `ui.rules.md` at its root:

```markdown
# Interface rule overrides

## Values

- Body text: 16px, line height 1.5
- Radii: 4px controls, 8px cards
- Casing: sentence case for buttons and headings

## Accepted debt

- UI-118 in the legacy billing pages: replaced in the billing redesign; reviewed when that ships
```

Each accepted-debt entry names the rule ID, where the exception applies, and when it will be reviewed.
