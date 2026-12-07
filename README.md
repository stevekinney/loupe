# Loupe

<img src="./plugins/loupe/assets/icon.png" width="96" height="96" alt="Loupe icon">

Loupe is a Claude Code and Codex plugin that helps coding agents build interfaces without the defects people keep sending back: text that overflows its box, focus that gets lost when a dialog closes, contrast that fails in dark mode, errors that blame the person, numbers that sort as strings. It carries a catalog of 263 known UI defects across 25 areas. Each one comes with why it fails, the fix, and one check with an exact pass condition. [The catalog](CATALOG.md) shows every one of them on a single page, each with a picture of the defect beside its fix.

Avoiding defects is half of it. Loupe also has the agent design before it builds, capture what it built in every state, and hand those captures to a reviewer that hasn't seen the work, so the mistakes are found before you look.

## How a change goes through Loupe

- **Design**: the agent reads the project's tokens, components and nearest existing screens, then writes a short brief naming the primary action and every state.
- **Build**: it reads the rule cards for the areas it is touching and looks at the rendered screen as it goes.
- **Capture**: `ui-verify` screenshots every page and state, including the ones that need a click or a keypress to reach, and runs the browser checks.
- **Judge**: the agent writes a verdict for each capture, in a fixed order, before comparing it with anything.
- **Review**: a read-only reviewer in a fresh context judges the same captures for defects and for design, and the agent fixes what it finds.
- **Report**: the agent tells you what the evidence shows and lists everything that was not verified.

## Install

Register the [Steve Kinney marketplace](https://github.com/stevekinney/agent-plugins) once for each host. Run the project-scoped command from the project that will use Loupe. If you already installed `loupe@lostgradient`, follow the [migration guide](https://github.com/stevekinney/agent-plugins#move-an-existing-installation).

### Claude Code

```sh
claude plugin marketplace add 'stevekinney/agent-plugins#main'
claude plugin install loupe@stevekinney --scope project
```

### Codex

```sh
codex plugin marketplace add stevekinney/agent-plugins --ref main
codex plugin add loupe@stevekinney
```

Start a fresh session. Both hosts load the same skills and browser tools. Claude Code can call the bundled `loupe:ui-reviewer` agent. Codex follows the same review contract in a fresh read-only role using `ui-verify`.

## What Loupe looks for

The catalog has 25 areas, grouped here into eight. [CATALOG.md](CATALOG.md) has every rule in each area, with why it fails, the fix, and a picture of the defect beside the fixed version.

| Area | Examples |
| :-- | :-- |
| Layout, layers and zoom | Long strings break out of their container, icons sit off the text's center line, a dropdown trapped under the sticky header, a fixed-height header at 200% zoom |
| Type, color and media | Lines that run far too long, status shown by color alone, a crop that cuts off the face, dark mode by inverting everything |
| Forms and inputs | Placeholders as the only labels, a helper button that submits the form, a size limit revealed after the upload |
| Controls, feedback and timing | Mystery-meat icon buttons, a spinner with no context, an old search result overwrites the new one |
| Navigation, overlays, focus and prompts | No sign of where you are, a modal with no way out, closing a dialog drops focus on the floor, a permission prompt on page load |
| Data, search and lists | Numbers sorted like words, a percentage with no base, filters that vanish when you press Back |
| Accessibility, touch and languages | Icon buttons with no names, the keyboard covers the field you're typing in, tabs sized for English break in German |
| Copy and anti-patterns | Errors that blame the person, a button that doesn't say what happens, confirmshaming, a buried cancel path |

The pictures come from `fixtures/specimens.html`, which you can open from a checkout to try the specimens that respond to hover, focus or typing. Beyond the catalog, the [design card](plugins/loupe/skills/ui-rules/references/design.md) covers what makes a screen well designed and not only free of defects.

## What's in it

The `ui-rules` skill loads while an agent designs, writes or edits interface code, styles, or copy. For a new screen, a changed layout or a restyle it starts with the design card, which has the agent do three things before and during the build:

- read the project's tokens, components and the two closest existing screens;
- write a five-line brief: the job, the one primary action, the content at its extremes, every state, and the widths;
- capture the first rough version and fix hierarchy, grouping and width before adding detail.

It then reads the project's overrides and only the reference cards for the areas the change touches, so a form change reads the cards for forms, form mechanics, and microcopy instead of all 25.

Every rule's check is labeled by how it runs:

- **Source pattern**: a search over the changed files.
- **Rendered measurement**: values read from the page in a real browser, such as `scrollWidth` or computed styles.
- **Accessibility engine**: a named axe-core rule.
- **Scripted interaction**: keyboard, pointer, network, or clock driven through Playwright, then asserted.
- **Human judgment**: a yes-or-no question a reviewer answers from the rendered screen.

The agent reports each rule it touched as passed, failed, or not verified, by rule ID. A check that couldn't run is reported as not verified, never as passed.

The `ui-probe` skill runs only when you name it (`/loupe:ui-probe`). It loads a page in a headless browser and runs the 212 rules whose checks are rendered measurements or scripted interactions, using the Playwright installed in your project. It exits 0 when nothing failed and everything ran, 1 when a rule failed, and 2 when it couldn't run or some rules were not verified.

```bash
node "<Loupe plugin root>/scripts/ui-probe.mjs" --url http://localhost:3000 --category forms,focus
```

The `ui-verify` skill loads when an agent is about to report interface work as done, ready for review, or fixed, and when a person says a screen looks wrong. Its script, `ui-verify.mjs`, does the following:

- It screenshots each named page and state, at 375 and 1280 px by default or the full 320 to 1920 px ladder in light and dark on request. Selected probes start at each captured width and theme.
- It runs scripted steps (`--step <page>=click:<selector>`, and `hover`, `focus`, `fill`, `press` and `wait`) before a capture, so an open dialog, a menu, a validation error or a focused control is captured and not only listed as unverified. A step that fails blocks the check.
- It writes a page taller than the viewport as viewport-height slices beside the full-page image. A model reading a tall image sees it scaled down to fit its image-size limit, which hides small text and few-pixel misalignments; the slices are read at the size they were rendered.
- It records the commit, the environment, and which checkout is serving the page.
- It searches the diff for checks that were skipped or silenced.

The agent then writes a cold verdict for each capture before opening any design or reference, looking in a fixed order: the whole page, every slice, where the eye lands, the edges, like against like, and an untouched neighbouring screen. For every change a person can see, it then sends the record to a reviewer that has not seen the work. `ui-verify check` exits 0 only when every capture loaded, rendered something, and was judged `ok`, and nothing failed. Its report always ends with what was not verified. Records go to `.loupe/verify/` in the project, so add `.loupe/` to your `.gitignore`.

In Claude Code, the `ui-reviewer` agent (`loupe:ui-reviewer`) reviews captured work in a fresh context and can only read files. It does the following:

- It confirms the captures are usable.
- It judges each one cold before looking at references, reading every slice of a tall page.
- It judges the design against the design card and any neighbouring screens: hierarchy, grouping, width, and consistency. A design finding has to be a fact visible in a named capture; an impression goes to the person as a question.
- It gives each design row a status.
- It returns one ranked findings table, with an evidence class per finding (measured, rendered, source-only, or judgment), and a disposition derived from the findings: recapture, rebuild, fix, or ship.

### Use Loupe with Peanut Gallery

Loupe owns the generic UI Defect Catalog and the browser checks for its rules. [Peanut Gallery](https://github.com/stevekinney/peanut-gallery) owns the project's agreed design rows, required evidence and delivery review. Capture once with Loupe, then give Peanut Gallery the original record and screenshots. Use `ui-verify check --record <folder> --revision <full-candidate-sha>` to check capture hashes and the recorded revision. Peanut Gallery maps the applicable observations to its design rows and leads the independent review when both plugins are in use.

### How far the reviewer is calibrated

The bars are recall of at least 0.90 on planted judgment defects and zero false alarms on fixed controls, scored on 20 judgment rules the prompt was never tuned on.

- **Claude, before tuning:** the shipped Sonnet agent with a Haiku judge scored recall 0.60 with zero false alarms on those 20 (`calibration/ui-reviewer.json`). Read by hand, the misses were one the judge undercounted, two that a still can't show, and the rest real: unlabelled icon buttons, a spinner with no context, a cropped face, mixed icon sets and a scroller with no scroll cue.
- **After tuning, scored with Codex (before the 0.8.0 prompt, not rerun since):** the tuned prompt, with Codex as reviewer and judge, scored recall 0.90 (18 of 20) with zero false alarms (`calibration/ui-reviewer.codex.json`). It missed UI-122 (the on-screen keyboard covers the field, which a still can't show) and UI-230 (a scroller with no sign it scrolls). Twelve of the 20 fixed controls drew some other HIGH or MEDIUM finding, so expect findings beyond the planted defect.

- **Before the 0.8.0 prompt, scored on Claude through the API:** a Sonnet reviewer and a Haiku judge scored recall 0.90 (18 of 20) with 1 false alarm. It missed UI-122 and UI-230, the same two as Codex, and ten of the 20 controls drew some other HIGH or MEDIUM finding.
- **The 0.8.0 prompt, scored on Claude through the API:** the prompt that reads slices and stepped states and judges design scored recall 0.85 (17 of 20) with 1 false alarm, on two runs (`calibration/ui-reviewer.json` holds the second, 2.08 million tokens). Both runs missed UI-122 and UI-230 again. The third miss differed: UI-138 in one run and UI-066 in the other, so it is run-to-run variation on one rule and not a rule the new prompt stopped seeing. The false alarm was UI-203 in one run and UI-230 in the other. Eight of the 20 fixed controls drew some other HIGH or MEDIUM finding, down from ten.

`ui-reviewer` on the 0.8.0 prompt misses the recall bar by one planted defect and the zero-false-alarm bar by one. Treat its findings as a second opinion, not a gate. The calibration scores cropped single components against the judgment rules. It does not measure the design questions, which apply to whole screens, or the reading of slices and stepped states. To rerun, use `LOUPE_CALIBRATION_SPLIT=held-out with-anthropic-credentials bun run calibrate:reviewer`; it calls the Anthropic API directly, not `claude -p`.

### How far the probes are proven

Every probe has to fail a page with its defect and pass the same page with the fix:

- **84 probes** are proven against the catalog's own specimens in `fixtures/specimens.html`.
- **126 probes** measure something a specimen can't hold, such as a phone-sized viewport, a route change, a network response, or a real dialog. Each is proven against a purpose-built page pair in `fixtures/pages/<rule>/`, served from a local server.
- **2 probes** can't be proven in a headless browser against a local server. `fixtures/pages/unprovable.json` records why, and the tests fail if any other probe lacks a proof.

## Adapting it to a project

Add `ui.rules.md` at the repository root to change taste values (type scale, radii, casing, motion timing) or to record accepted debt with a reason. Accessibility floors such as contrast ratios, target sizes, and visible focus don't yield to overrides. The `ui-rules` skill shows the format.

## Repository layout

- `.claude-plugin/marketplace.json`: the marketplace this repository publishes.
- `plugins/loupe/`: the installable plugin. The `ui-rules` skill and the eval cases are generated; don't edit them by hand. The design card is copied from `src/templates/design-card.md`. The `ui-probe` and `ui-verify` skills and the `ui-reviewer` agent are hand-written, and `scripts/` is compiled from `src/cli/`.
- `CATALOG.md`: every rule on one page, generated from the catalog, with the specimen pictures in `fixtures/catalog/`.
- `src/catalog/`: the defect catalog, the single source for every rule.
- `src/generate/`: the generator that writes the skill, fixtures, and evals from the catalog.
- `src/probes/`: one browser probe per rendered-measurement or scripted-interaction rule, grouped by category, with the calibration test.
- `src/cli/`: the `ui-probe` and `ui-verify` scripts, compiled to `plugins/loupe/scripts/`.
- `src/verify/`: the verification record, readiness rules, scripted steps, page slices, and box comparison behind `ui-verify`.
- `src/calibrate/`: the `ui-reviewer` calibration run; its latest result is `calibration/ui-reviewer.json`.
- `src/templates/`: the hand-written parts of the generated files.
- `fixtures/specimens.html`: every catalog defect as a planted defect beside its fixed control, generated from the catalog. Each stage carries `data-defect-id` and `data-variant`, so a check scoped to one specimen can be shown to flag the defect and pass the fix.
- `plugins/loupe/evals/`: routing cases for `claude plugin eval`. The `ui-rules` and `ui-verify` skills must each load for the prompts in their scope (six for `ui-rules`, five for `ui-verify`) and stay out of five others.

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

After changing a specimen, run `bun run catalog:images` to redraw the pictures in `CATALOG.md`; a test fails when a rule has no picture.

`bun run check` type-checks, runs the tests (about two minutes, most of it the browser proofs), and validates the plugin and marketplace. The tests fail when any generated file is out of date with the catalog, and a headless browser test fails when a fixture stage is missing, empty, or identical to its counterpart.

The routing evals spend real model usage, so they stay out of `check`. Run them with `bun run eval:routing`, which caps the cost at eight US dollars. `bun run calibrate:reviewer` scores `ui-reviewer` on the 30 judgment rules' specimens. It reads `ANTHROPIC_API_KEY` from the environment (run it under `with-anthropic-credentials` or export the key yourself), calls the API directly with the agent's prompt and Read, Grep and Glob tools over the plugin folder, and stops starting captures after 8 million tokens (set `LOUPE_CALIBRATION_BUDGET_TOKENS` to change it). Set `LOUPE_CALIBRATION_MODEL=codex` to score with Codex instead, which writes `calibration/ui-reviewer.codex.json`. The specimens are cropped so no label shows. It measures recall (planted defects found) and false alarms (fixed controls flagged for the same defect) on a held-out two thirds of the rules.

Tested with Claude Code 2.1.333.

## License

MIT
