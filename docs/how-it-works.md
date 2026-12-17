# How Loupe works

This page describes each moving piece of Loupe, how the pieces fit together, and how far each is proven. For what to expect as a user, read [Using Loupe](using-loupe.md).

## The idea

An agent that builds an interface fails in three ways. It writes a known defect, such as text that overflows or focus that gets lost. It builds a screen with no defect that is still badly designed. Or it reports the work as done without having looked at it, so the person finds the mistake first. Loupe has one piece for each:

- **The catalog and its rule cards** hold the known defects, each with its fix and one check.
- **The design card** has the agent read the product and plan the screen before it writes code.
- **The verification record and the reviewer** make the agent look at what it built, in every state, and then have someone else look.

```mermaid
flowchart TD
  catalog[Catalog: 283 defects] --> generator[Generator]
  generator --> cards[Rule cards]
  generator --> specimens[Specimen page]
  generator --> catalogPage[CATALOG.md]
  designCard[Design card] --> rules[ui-rules skill]
  cards --> rules
  rules --> build[Agent designs and builds]
  build --> verify[ui-verify skill]
  verify --> script[ui-verify.mjs: capture, steps, slices]
  probes[Probes: 225 browser checks] --> script
  script --> record[Record: screenshots, results, gaps]
  record --> verdicts[Agent's cold verdicts]
  verdicts --> reviewer[ui-reviewer agent]
  reviewer --> repair[Fix and capture again]
  repair --> report[Report to the person]
```

## The catalog

`src/catalog/defects.json` is the single source for every rule. Each of the 283 entries has a stable ID such as `UI-034`, an area, a title, why it fails, the fix, and one check. [CATALOG.md](../CATALOG.md) shows them all with a picture of each.

A check has one of five tiers, which says how it runs:

| Tier                 | How it runs                                                                           | Rules |
| :------------------- | :------------------------------------------------------------------------------------ | ----: |
| Source pattern       | A search over the changed files                                                       |    15 |
| Rendered measurement | Values read from the page in a real browser, such as `scrollWidth` or computed styles |   109 |
| Accessibility engine | A named axe-core rule                                                                 |    11 |
| Scripted interaction | Keyboard, pointer, network or clock driven through Playwright, then asserted          |   116 |
| Human judgment       | A yes-or-no question a reviewer answers from the rendered screen                      |    32 |

A measured check has an exact pass condition. A judgment check has a question in place of one.

## The generator

`bun run generate` reads the catalog and writes everything derived from it, so nothing drifts:

- the `ui-rules` skill, with one reference card per area and `rules.index.json`;
- [CATALOG.md](../CATALOG.md);
- `fixtures/specimens.html`, which plants every defect beside its fixed control;
- the routing eval cases under `plugins/loupe/evals/`;
- the compiled scripts under `plugins/loupe/scripts/`.

The tests fail when a committed generated file differs from what the generator would write. `bun run catalog:images` redraws the specimen pictures; it is separate because it needs a browser.

## The ui-rules skill

The agent loads `ui-rules` on its own whenever it designs, writes or edits interface code, styles or copy. It is hidden from the slash menu because there is nothing to run: it is guidance the agent follows while it works.

- **Design first**: for a new screen, a changed layout or a restyle, the agent reads the [design card](../plugins/loupe/skills/ui-rules/references/design.md). It reads the project's tokens, components and two nearest screens, writes a five-line brief, and captures the first rough version before adding detail.
- **Rule cards**: the agent lists the areas the change touches and reads only those cards. A form change reads Forms, Form mechanics and Microcopy, not all 25.
- **Precedence**: your instructions win, then the project's `ui.rules.md`, then the cards. Accessibility floors never yield to an override.
- **Reporting**: the agent reports each rule it touched by ID as passed, failed, or not verified. A check that could not run is never reported as passed.

## The ui-verify skill

The agent loads `ui-verify` before it reports interface work as done, when you say a screen looks wrong, and when you ask it to check or measure a page. You can also type `/loupe:ui-verify`. The skill is a procedure in six parts:

- **List the states**: every data state, every interactive state, and one untouched neighbouring screen.
- **Capture**: run `ui-verify.mjs capture`, which is described below.
- **Judge cold**: write a verdict for each capture, in a fixed order, before opening any design or reference.
- **Review**: send the record to a reviewer that has not seen the work.
- **Repair**: fix what was found in one batch, capture again, and stop after two rounds.
- **Report**: say what the evidence shows, and list everything not verified.

The skill's [capture reference](../plugins/loupe/skills/ui-verify/references/capture.md) lists every option of the script, and its [probe reference](../plugins/loupe/skills/ui-verify/references/probes.md) covers running the measurements alone.

## The ui-verify.mjs script

The script is what makes the record trustworthy: the agent doesn't write the evidence, the script does. It has six commands.

| Command     | What it does                                                                                                           |
| :---------- | :--------------------------------------------------------------------------------------------------------------------- |
| `capture`   | Screenshots every named page at each width and theme, runs the steps and the selected probes, and writes `record.json` |
| `verdict`   | Stamps one verdict, `ok` or `problem`, with a note and the time                                                        |
| `reference` | Records that a design or base capture is about to be opened, and refuses while any capture is unjudged                 |
| `compare`   | Lists every box that moved, resized, appeared or disappeared against a base record                                     |
| `check`     | Prints the report and exits 0 only when nothing blocks                                                                 |
| `decisions` | Validates `ui.decisions.json` and prints the entries a judge needs                                                     |

Four things in `capture` exist because of a specific way mistakes get through:

- **Steps**: a URL can only show a page's resting state. `--step` actions (click, hover, focus, fill, press, wait) reach the open dialog, the validation error and the focused control. A failed step blocks the check.
- **Slices**: a model reading a tall full-page screenshot sees it scaled down to fit its image-size limit, which hides small text and few-pixel misalignments. A page taller than the viewport is also written as viewport-height slices, which are read at the size they were rendered.
- **The served tree**: the script records which folder the page's server runs from, and blocks when it is another checkout, so the agent can't judge code that isn't the change.
- **Weakened checks**: with `--base`, the script searches the diff for added `.skip`, `.only`, `@ts-ignore` and lint-disable comments, and each one blocks.

A failing probe row keeps its structured findings (`element` and `message`) next to the text, so a project's `ui.decisions.json` can match a rule on a page and an element. `decisions.ts` owns the schema and is pure, like `record.ts`. `where.pages` are globs on the whole page name (`*` any run, `?` one character, case matters); `where.elements` are substrings of a finding's element, and a finding without an element matches no entry that names elements. A covered finding is not a blocker but is always listed under Decided; an entry with `rules` and no page, element or `everywhere: true`, or with no `source`, is refused. Judges read the file only after their cold verdicts, and a reviewer may challenge an entry only with evidence it did not consider.

Cells at or below `--touch-below` (default 600 px) are captured with Playwright's `hasTouch`, so a page's `(pointer: coarse)` rules render as on a phone. The capture asks the page whether the media query matched and records that as the cell's `touch`; the probes for that cell run in the same kind of context. A rule whose defect exists only on touch devices (`src/probes/touch-only.ts`) is not applicable in any other cell.

`check` blocks on a failed probe, a `problem` verdict, an unjudged capture, a blank page, a page error, a failed step, a missing required probe, and a screenshot changed after capture. Its report always ends with a Not verified list, built from what the capture did not cover.

## The probes

A probe is one rule's check as code, for the 225 rules whose tier is rendered measurement or scripted interaction. `src/probes/categories/` holds them by area. `ui-verify.mjs capture` runs the selected probes on every cell (every rendered-measurement probe when it is given no category or rules), and `ui-probe.mjs` runs them on one page without a record. Both use the Playwright installed in your project.

A probe reports fail, pass, not applicable, or not verified. Not verified is never folded into a pass.

### How far the probes are proven

Every probe has to fail a page with its defect and pass the same page with the fix:

- **95 probes** are proven against the catalog's own specimens in `fixtures/specimens.html`.
- **128 probes** measure something a specimen can't hold, such as a phone-sized viewport, a route change, a network response, or a real dialog. Each is proven against a purpose-built page pair in `fixtures/pages/<rule>/`, served from a local server.
- **2 probes** can't be proven in a headless browser against a local server. `fixtures/pages/unprovable.json` records why, and the tests fail if any other probe lacks a proof.

## The ui-reviewer agent

The reviewer is a subagent that can only read files. Its tool list is Read, Grep and Glob, and a test fails if that changes. It runs in a fresh context, so it has not seen the conversation that produced the screen, and it is told nothing about what the builder changed.

- **Validity**: it confirms the captures exist, are not blank, belong to the record's commit, and that every step ran.
- **Defects**: it judges each capture cold, reading every slice, and answers the catalog's judgment questions for what is on screen.
- **Design**: for whole screens it answers a fixed set of questions against the design card and the neighbouring screens: where the eye lands, whether related things are grouped, whether widths suit content, and what differs from the neighbours. A design finding must be a fact visible in a named capture. An impression goes to you as a question.
- **References**: only then does it open any design, and it gives each design row a status.
- **Report**: nine sections, including a ranked findings table with an evidence class per finding, the states nobody captured, and a disposition derived from the findings: recapture, rebuild, fix, or ship.

In Codex there is no bundled subagent. The `ui-verify` skill has the session run the same review as a fresh read-only role that follows the agent file.

### How far the reviewer is calibrated

The bars are recall of at least 0.90 on planted judgment defects and zero false alarms on fixed controls, scored on 20 judgment rules the prompt was never tuned on.

- **Claude, before tuning:** the shipped Sonnet agent with a Haiku judge scored recall 0.60 with zero false alarms on those 20 (`calibration/ui-reviewer.json`). Read by hand, the misses were one the judge undercounted, two that a still can't show, and the rest real: unlabelled icon buttons, a spinner with no context, a cropped face, mixed icon sets and a scroller with no scroll cue.
- **After tuning, scored with Codex (before the 0.8.0 prompt, not rerun since):** the tuned prompt, with Codex as reviewer and judge, scored recall 0.90 (18 of 20) with zero false alarms (`calibration/ui-reviewer.codex.json`). It missed UI-122 (the on-screen keyboard covers the field, which a still can't show) and UI-230 (a scroller with no sign it scrolls). Twelve of the 20 fixed controls drew some other HIGH or MEDIUM finding, so expect findings beyond the planted defect.

- **Before the 0.8.0 prompt, scored on Claude through the API:** a Sonnet reviewer and a Haiku judge scored recall 0.90 (18 of 20) with 1 false alarm. It missed UI-122 and UI-230, the same two as Codex, and ten of the 20 controls drew some other HIGH or MEDIUM finding.
- **The 0.8.0 prompt, scored on Claude through the API:** the prompt that reads slices and stepped states and judges design scored recall 0.85 (17 of 20) with 1 false alarm, on two runs (`calibration/ui-reviewer.json` holds the second, 2.08 million tokens). Both runs missed UI-122 and UI-230 again. The third miss differed: UI-138 in one run and UI-066 in the other, so it is run-to-run variation on one rule and not a rule the new prompt stopped seeing. The false alarm was UI-203 in one run and UI-230 in the other. Eight of the 20 fixed controls drew some other HIGH or MEDIUM finding, down from ten.

`ui-reviewer` on the 0.8.0 prompt misses the recall bar by one planted defect and the zero-false-alarm bar by one. The 0.9.0 prompt adds one sentence, that a problem in a page or state the change touched is never labelled pre-existing; it was not scored again. The checklist question about a container nested in a container of the same kind was added after that and was not scored either. Treat its findings as a second opinion, not a gate. The calibration scores cropped single components against the judgment rules. It does not measure the design questions, which apply to whole screens, or the reading of slices and stepped states. To rerun, use `LOUPE_CALIBRATION_SPLIT=held-out with-anthropic-credentials bun run calibrate:reviewer`; it calls the Anthropic API directly, not `claude -p`.

## The routing evals

`plugins/loupe/evals/` holds cases for `claude plugin eval`. Each skill must load for the prompts in its scope and stay out of the others, such as a database migration or a question about Git. They spend real model usage, so they are not part of `check`.

## Repository layout

- `.claude-plugin/marketplace.json`: the marketplace this repository publishes.
- `plugins/loupe/`: the installable plugin. The `ui-rules` skill and the eval cases are generated; don't edit them by hand. The design card is copied from `src/templates/design-card.md`. The `ui-verify` skill and the `ui-reviewer` agent are hand-written, and `scripts/` is compiled from `src/cli/`.
- `CATALOG.md`: every rule on one page, generated from the catalog, with the specimen pictures in `fixtures/catalog/`.
- `src/catalog/`: the defect catalog, the single source for every rule.
- `src/generate/`: the generator that writes the skill, fixtures, and evals from the catalog.
- `src/probes/`: one browser probe per rendered-measurement or scripted-interaction rule, grouped by category, with the calibration test.
- `src/cli/`: the `ui-probe` and `ui-verify` scripts, compiled to `plugins/loupe/scripts/`.
- `src/verify/`: the verification record, readiness rules, scripted steps, page slices, and box comparison behind `ui-verify`.
- `src/calibrate/`: the `ui-reviewer` calibration run; its latest result is `calibration/ui-reviewer.json`.
- `src/templates/`: the hand-written parts of the generated files.
- `docs/`: this documentation.
- `fixtures/specimens.html`: every catalog defect as a planted defect beside its fixed control, generated from the catalog. Each stage carries `data-defect-id` and `data-variant`, so a check scoped to one specimen can be shown to flag the defect and pass the fix.
- `plugins/loupe/evals/`: routing cases for `claude plugin eval`. The `ui-rules` and `ui-verify` skills must each load for the prompts in their scope (six for `ui-rules`, seven for `ui-verify`) and stay out of five others.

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
