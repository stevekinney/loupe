# Loupe

Loupe is a Claude Code plugin that helps coding agents build interfaces without the defects people keep sending back: text that overflows its box, focus that gets lost when a dialog closes, contrast that fails in dark mode, errors that blame the person, numbers that sort as strings. It carries a catalog of 263 known UI defects across 25 areas. Each one comes with why it fails, the fix, and one check with an exact pass condition.

## Install

```bash
claude plugin marketplace add stevekinney/loupe
```

```bash
claude plugin install loupe@loupe
```

## What's in it

The `ui-rules` skill loads while an agent writes or edits interface code, styles, or copy. It reads the project's overrides, then only the reference cards for the areas the change touches, so a form change reads the cards for forms, form mechanics, and microcopy instead of all 25.

Every rule's check is labeled by how it runs:

- **Source pattern**: a search over the changed files.
- **Rendered measurement**: values read from the page in a real browser, such as `scrollWidth` or computed styles.
- **Accessibility engine**: a named axe-core rule.
- **Scripted interaction**: keyboard, pointer, network, or clock driven through Playwright, then asserted.
- **Human judgment**: a yes-or-no question a reviewer answers from the rendered screen.

The agent reports each rule it touched as passed, failed, or not verified, by rule ID. A check that couldn't run is reported as not verified, never as passed.

## Adapting it to a project

Add `ui.rules.md` at the repository root to change taste values (type scale, radii, casing, motion timing) or to record accepted debt with a reason. Accessibility floors such as contrast ratios, target sizes, and visible focus don't yield to overrides. The `ui-rules` skill shows the format.

## Repository layout

- `.claude-plugin/marketplace.json`: the marketplace this repository publishes.
- `plugins/loupe/`: the installable plugin. Its skill files are generated; don't edit them by hand.
- `src/catalog/`: the defect catalog, the single source for every rule.
- `src/generate/`: the generator that writes the skill from the catalog.
- `src/templates/`: the hand-written parts of the generated files.
- `fixtures/specimens.html`: every catalog defect as a planted defect beside its fixed control, generated from the catalog. Each stage carries `data-defect-id` and `data-variant`, so a check scoped to one specimen can be shown to flag the defect and pass the fix.
- `plugins/loupe/evals/`: routing cases for `claude plugin eval`. The `ui-rules` skill must load for five interface prompts and stay out of five others.

## Development

The tooling is TypeScript run with [Bun](https://bun.sh). Anything the plugin executes at runtime is compiled to plain JavaScript that runs on Node.js or Bun and committed, so installing the plugin needs no build step.

```bash
bun install
```

```bash
bun run generate
```

```bash
bun run check
```

`bun run check` type-checks, runs the tests, and validates the plugin and marketplace. The tests fail when any generated file is out of date with the catalog, and a headless browser test fails when a fixture stage is missing, empty, or identical to its counterpart.

The routing evals spend real model usage, so they stay out of `check`. Run them with `bun run eval:routing`, which caps the cost at four US dollars.

Tested with Claude Code 2.1.333.

## License

MIT
