# How Loupe works

This page describes each moving piece of Loupe, how the pieces fit together, and how far each is proven. For what to expect as a user, read [Using Loupe](using-loupe.md).

## The idea

An agent that builds an interface fails in three ways. It writes a known defect, such as text that overflows or focus that gets lost. It builds a screen with no defect that is still badly designed. Or it reports the work as done without having looked at it, so the person finds the mistake first. Loupe has one piece for each:

- **The catalog and its rule cards** hold the known defects, each with its fix and one check.
- **The design card** has the agent read the product and plan the screen before it writes code.
- **The verification record and the reviewer** make the agent look at what it built, in every state, and then have someone else look.
- **The review record and the hold** say, from outside the agent, whether a reviewer saw the screen as it is now.

```mermaid
flowchart TD
  catalog[Defect catalog] --> generator[Generator]
  generator --> cards[Rule cards]
  generator --> specimens[Specimen page]
  generator --> catalogPage[CATALOG.md]
  designCard[Design card] --> rules[ui-rules skill]
  cards --> rules
  rules --> build[Agent designs and builds]
  build --> verify[ui-verify skill]
  verify --> script[ui-verify.mjs: capture, steps, slices]
  probes[Probes: 245 browser checks] --> script
  script --> record[Record: screenshots, results, gaps]
  record --> verdicts[Agent's cold verdicts]
  verdicts --> reviewer[ui-reviewer agent]
  reviewer --> repair[Fix and capture again]
  reviewer --> saved[Review record, saved by a hook]
  repair --> report[Report to the person]
  saved --> line[Report line]
  line --> report
```

## The catalog

`src/catalog/defects.json` is the single source for every rule. Each entry has a stable ID such as `UI-034`, an area, a title, why it fails, the fix, and one check. [CATALOG.md](../CATALOG.md) shows them all with a picture of each.

A check has one of five tiers, which says how it runs:

| Tier | How it runs | Rules |
| :-- | :-- | --: |
| Source pattern | A search over the changed files | 15 |
| Rendered measurement | Values read from the page in a real browser, such as `scrollWidth` or computed styles | 128 |
| Accessibility engine | A named axe-core rule | 11 |
| Scripted interaction | Keyboard, pointer, network or clock driven through Playwright, then asserted | 117 |
| Human judgment | A yes-or-no question a reviewer answers from the rendered screen | 36 |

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

The script is what makes the record trustworthy: the agent doesn't write the evidence, the script does. It has eight commands.

| Command | What it does |
| :-- | :-- |
| `capture` | Screenshots every named page at each width and theme, runs the steps and the selected probes, and writes `record.json` |
| `verdict` | Stamps one verdict, `ok` or `problem`, with a note and the time |
| `reference` | Records that a design or base capture is about to be opened, and refuses while any capture is unjudged |
| `compare` | Lists every box that moved, resized, appeared or disappeared against a base record |
| `check` | Prints the report and exits 0 only when nothing blocks |
| `handoff` | Prints the report line: the newest saved review that covers the checkout's files as they are, or the newest of all when none does, and what changed since |
| `review` | Saves a reviewer's answer that no hook saved, and marks it as relayed |
| `hold` | Answers the host's hooks, checks the settings file, and summarizes the log |

Four things in `capture` exist because of a specific way mistakes get through:

- **Steps**: a URL can only show a page's resting state. `--step` actions (click, hover, focus, fill, press, wait) reach the open dialog, the validation error and the focused control. A failed step blocks the check.
- **Slices**: a model reading a tall full-page screenshot sees it scaled down to fit its image-size limit, which hides small text and few-pixel misalignments. A page taller than the viewport is also written as viewport-height slices, which are read at the size they were rendered.
- **The served tree**: the script records which folder the page's server runs from, and blocks when it is another checkout, so the agent can't judge code that isn't the change.
- **Weakened checks**: with `--base`, the script searches the diff for added `.skip`, `.only`, `@ts-ignore` and lint-disable comments, and each one blocks.

`check` blocks on a failed probe, a `problem` verdict, an unjudged capture, a blank page, a page error, a failed step, a missing required probe, and a screenshot changed after capture. Its report always ends with a Not verified list, built from what the capture did not cover.

## The probes

A probe is one rule's check as code, for the 245 rules whose tier is rendered measurement or scripted interaction. `src/probes/categories/` holds them by area. `ui-verify.mjs capture` runs the selected probes on every cell (every rendered-measurement probe when it is given no category or rules), and `ui-probe.mjs` runs them on one page without a record. Both use the Playwright installed in your project.

A probe reports fail, pass, not applicable, or not verified. Not verified is never folded into a pass.

### How far the probes are proven

Every probe has to fail a page with its defect and pass the same page with the fix:

- **111 probes** are proven against the catalog's own specimens in `fixtures/specimens.html`.
- **132 probes** measure something a specimen can't hold, such as a phone-sized viewport, a route change, a network response, or a real dialog. Each is proven against a purpose-built page pair in `fixtures/pages/<rule>/`, served from a local server.
- **2 probes** can't be proven in a headless browser against a local server. `fixtures/pages/unprovable.json` records why, and the tests fail if any other probe lacks a proof.

## The first-look agent

Measurements find broken things, and the detailed reviewer finds many small ones. Neither reliably says that a page simply looks bad. The first look does only that. It sees each page as it is now, never beside an earlier version, and reports the stray edges, the rows that say little, and whatever the eye lands on that it shouldn't. It can only read files. The pages it is tested on, how to run them and what it gets wrong are in `calibration/first-look/README.md`.

## The ui-reviewer agent

The reviewer is a subagent that can only read files. Its tool list is Read, Grep and Glob, and a test fails if that changes. It runs in a fresh context, so it has not seen the conversation that produced the screen, and it is told nothing about what the builder changed.

- **Validity**: it confirms the captures exist, are not blank, belong to the record's commit, and that every step ran.
- **Defects**: it judges each capture cold, reading every slice, and answers the catalog's judgment questions for what is on screen.
- **Design**: for whole screens it answers a fixed set of questions against the design card and the neighbouring screens: where the eye lands, whether related things are grouped, whether widths suit content, and what differs from the neighbours. A design finding must be a fact visible in a named capture. An impression goes to you as a question.
- **References**: only then does it open any design, and it gives each design row a status.
- **Report**: nine sections, including a ranked findings table with an evidence class per finding, the states nobody captured, and a disposition derived from the findings: recapture, rebuild, fix, or ship.

In Codex there is no bundled subagent. The `ui-verify` skill has the session run the same review as a fresh read-only role that follows the agent file.

### Which model reviews

Loupe names no model and no effort for either reviewer. The agent doing the work chooses both when it starts one, and with no choice made the host's own default applies. The reviewer is always a subagent of that session, so it uses whatever the session is signed in with, normally the Claude subscription in Claude Code and the ChatGPT subscription in Codex. Loupe never sends a review through an API key of its own or through OpenRouter. Up to 0.26.2 both agents were fixed to Sonnet in Claude Code.

The scores below are for the model each one names. They say nothing about another model the agent may choose.

### How the first look is scored

The first look is scored on screens a person really rejected. Those screens, the person's words and every review of them live in a private folder outside this repository, the corpus, and only counts are published. `src/review/corpus.ts` holds its format, and the commands refuse a corpus inside a Loupe checkout, because this repository is public.

`bun src/review/replay.ts --corpus <path> --setup shipped` gives each page to a fresh reviewer three times. A stored judge then answers two questions about each review: whether it named what the person complained about (yes, partly or no), and how many of its findings are real. The judge is never told which setup wrote the review. A review or a grade that didn't finish is counted as unfinished, never as a miss, and running the same command again resumes it with the reviews it already has. `shipped` runs the agent's brief on Sonnet 5.6 at medium effort, which is what the first look ran on in December 2026, so that scores stay comparable. `--brief-from <release>` replays an earlier release's agent, and `--compare <a> <b>` calls a gap real only when it is larger than the spread between identical runs. It refuses results that are unfinished or were graded by different judges.

To compare reviewers on identical inputs, use `--setup slices --set held-out --reviewer-host <anthropic|codex> --reviewer-model <id> --reviewer-effort <level>` with the same corpus and run count for each model. The replay saves model and effort in the result and uses both when resuming unfinished work. A page may include its own house or domain rules in its corpus metadata. The replay sends those rules only for that page, records them in the result, and includes them in the resume key. A case describes one expected finding. Optional grading notes define acceptable matches and nearby misses for the judge without showing the answer to the reviewer. Provide every required state to the reviewer before making a case scoreable. Codex runs through the signed-in CLI and reports turn tokens. Its subscription cost is unavailable, so the replay reports the Anthropic judge's list-price cost separately. To route just the reviewer through OpenRouter, add `--reviewer-through openrouter`; the judge still uses the direct Anthropic API unless `--through` changes it. Open-weight reviewers use pinned OpenRouter endpoints and the billed cost OpenRouter returns. Use `on` or `off` for a model that exposes a reasoning toggle. With explicit approval for an endpoint that lacks zero data retention, `--allow-reviewer-retention` records the permission in the result and still disallows provider data collection.

The judge has its own check. `--check-judge` regrades 20 reviews that were already graded by reading them against the images, and passes at 18 of 20. Run it again after any change to the judge's prompt or model. These runs call the Anthropic API directly (`shipped-codex` calls Codex for the reviews). `--through openrouter` sends the same calls through OpenRouter and takes its key from `OPENROUTER_API_KEY`. Each model may be served by one named company, Anthropic for the Claude models, so the judge doesn't change, and an answer from anyone else is refused. It is off unless a run asks for it, and it is where a new model can be tried: a live review never uses it. The account's defaults for web search, response healing and context compression are switched off for these calls, unless the account forbids that. It does mean the private screens and the person's words pass through a second company. A result says so when any of its reviews or grades came that way, and an answer saved from one route is never reused for the other. A run starts no new call after 6 million tokens unless `--ceiling` says otherwise. The older `calibrate:reviewer` has neither option.

The score is reviewed on 2027-03-01. It is a removal candidate if no change to the first look has been accepted or rejected on its numbers by then, and so is the OpenRouter route if nothing new has been tried through it.

### How far the reviewer is calibrated

The bars are recall of at least 0.90 on planted judgment defects and zero false alarms on fixed controls, scored on 20 judgment rules the prompt was never tuned on.

- **Claude, before tuning:** the shipped Sonnet agent with a Haiku judge scored recall 0.60 with zero false alarms on those 20 (`calibration/ui-reviewer.json`). Read by hand, the misses were one the judge undercounted, two that a still can't show, and the rest real: unlabelled icon buttons, a spinner with no context, a cropped face, mixed icon sets and a scroller with no scroll cue.
- **After tuning, scored with Codex (before the 0.8.0 prompt, not rerun since):** the tuned prompt, with Codex as reviewer and judge, scored recall 0.90 (18 of 20) with zero false alarms (`calibration/ui-reviewer.codex.json`). It missed UI-122 (the on-screen keyboard covers the field, which a still can't show) and UI-230 (a scroller with no sign it scrolls). Twelve of the 20 fixed controls drew some other HIGH or MEDIUM finding, so expect findings beyond the planted defect.

- **Before the 0.8.0 prompt, scored on Claude through the API:** a Sonnet reviewer and a Haiku judge scored recall 0.90 (18 of 20) with 1 false alarm. It missed UI-122 and UI-230, the same two as Codex, and ten of the 20 controls drew some other HIGH or MEDIUM finding.
- **The 0.8.0 prompt, scored on Claude through the API:** the prompt that reads slices and stepped states and judges design scored recall 0.85 (17 of 20) with 1 false alarm, on two runs (`calibration/ui-reviewer.json` holds the second, 2.08 million tokens). Both runs missed UI-122 and UI-230 again. The third miss differed: UI-138 in one run and UI-066 in the other, so it is run-to-run variation on one rule and not a rule the new prompt stopped seeing. The false alarm was UI-203 in one run and UI-230 in the other. Eight of the 20 fixed controls drew some other HIGH or MEDIUM finding, down from ten.

`ui-reviewer` on the 0.8.0 prompt misses the recall bar by one planted defect and the zero-false-alarm bar by one. The 0.9.0 prompt adds one sentence, that a problem in a page or state the change touched is never labelled pre-existing; it was not scored again. The checklist questions added after that, from a container nested in a container of the same kind to where a screen that scrolls itself comes to rest, were not scored either. Treat its findings as a second opinion, not a gate. The calibration scores cropped single components against the judgment rules. It does not measure the design questions, which apply to whole screens, or the reading of slices and stepped states. To rerun, use `LOUPE_CALIBRATION_SPLIT=held-out with-anthropic-credentials bun run calibrate:reviewer`; it calls the Anthropic API directly, not `claude -p`.

## The review record and the hold

A reviewer's findings are worth something only if the reviewer saw the screen as it is now. Three things go wrong: no review runs, the review runs on captures made before the last edit, or the agent edits after the review and reports the old result. The agent's own account can't settle which happened, so Loupe keeps one.

`ui-hold.mjs` is run by the host's hooks, through the launcher `loupe-hold.sh`, at four moments:

| Moment | What it does |
| :-- | :-- |
| A session starts | Writes the session's baseline: the commit the checkout is on, and the interface files that already differ from it |
| A Loupe reviewer finishes | Saves the review: the reviewer, its words, the images it opened with a copy of each, the interface files changed since the baseline, and whether the images are newer than the last change |
| The agent stops | Compares the files changed since the baseline with the newest review and logs the result. In a live project it refuses the stop when no review covers them |
| A page file is about to be published | In Claude Code, checks that a review finished after the page was last written, on images newer than it. In a live project it refuses the publish when none did |

Changes are measured by content. An interface file is the session's when it differs from the last commit, or a commit made in this checkout since the baseline touched it, and it does not hold what the baseline says it held. So an edit made by a shell command counts like one made by an editing tool, and an edit that was undone counts for nothing. Everything else that differs from the baseline's commit came in by a pull, a merge or a change of branch, and is not counted. Only the checkout's own log of where `HEAD` has been tells a commit made here from one that arrived: the history shows them alike, and so does the upstream branch once the work is pushed. The price is that work committed in another checkout and merged into this one is not counted. The rule was chosen that way round because a hold for someone else's files is what gets a hold switched off.

What git writes by itself is treated the same way. For a merge the agent concluded by hand, only the files it wrote differently from git's own merge of the two sides are counted, not everything the other side brought in. An amend counts what it changed in the commit it replaced, which may have been someone else's. The commits a rebase replays by itself are not the session's, but the one it makes from what the agent staged where it had stopped, on a conflict or for an edit, is. While a merge, a cherry-pick, a revert or a rebase is stopped partway, a file is left out only when it is byte for byte the incoming commit's file, at a path that commit changes. A file whose bytes are still what the baseline's commit stores is left out too, whatever line endings git would now convert it to. A cherry-pick, an applied patch and a squash merge are counted as the session's work, because the agent chose to bring that work in.

The rule has limits that are known and kept:

- A file git was ignoring when the session began, and stopped ignoring during it, counts as new.
- Edits inside a submodule are not seen.
- Work committed on a branch the agent then leaves is not held, because the files in the folder no longer hold it. A stop that finds such work adds a row of its own to the log, `committed-elsewhere`, once for each set of commits.
- The log of `HEAD` keeps whole seconds, so a commit made in the second the session began is not counted. Only its newest 2,000 entries are read. With no such log nothing committed is counted.
- A file that already differed from the commit when the session began, and was then put back as the commit has it, is not counted.
- A revert made with `--no-commit` leaves git's mark until it is committed. Until then a file it put back exactly as it was before the undone commit is not counted. That holds for one undone commit with one parent: a revert of several commits at once, of a merge or of the first commit counts more of what it put back. Once committed, the revert is the session's work.
- While a merge, a cherry-pick, a revert or a rebase is stopped partway, a file both sides changed counts until the operation is committed, whether git merged it or left conflict marks in it, unless it ends up byte for byte as the incoming commit has it. So a stop in the middle of a conflict can be held once. git keeps a record of what it merged by itself, and the hold does not read it, because that record can hold the session's own edits too.
- The commit a stopped rebase makes when it is continued counts whole: a file git merged by itself in that commit counts with what the agent wrote, when it is not as the session found it.
- A rebase run by applying patches, `git rebase --apply`, records that commit like one it replayed by itself. What the agent settles or stages where such a rebase stopped is not counted once the rebase is continued.
- git names one incoming commit, and can list what that commit changes only from a single starting point. So a merge of two branches at once counts the second branch's files, and a merge whose sides start from two commits, or from none, counts everything it brought in, until it is committed. A cherry-pick or a revert of a commit that is itself a merge counts everything it brought in as well.
- A branch or tag named like one of git's own marks, such as `MERGE_HEAD`, is read as that mark, so a file written exactly as that branch has it can be left out.
- git redoes a merge to compare with only when the merge has two sides, and a git older than 2.46.1 is not asked to: before 2.36 it does not know how, and from 2.36 to 2.46.0 it aborts when asked. Where it cannot, a merge concluded by hand counts every file that differs from all of its sides.
- A stop can be held for a file and, in the same run, log that file as left on another branch: the hold is for what the folder holds now, and the row is for an earlier commit.

A review covers the changed files when each still holds what it held as the reviewer finished, unless the reviewer opened no image, or only images made before the last change. A file the review does not list, because another session changed it, is covered when it was last written before the newest image the reviewer opened was made. An image dated after the reviewer finished stands for the moment it finished, and so does a review none of whose images has a time. Such a file that has since been deleted has no time, and is not covered. Which came first goes by the time each file was last written, and an image made at the very moment of a change is not taken to show it. A file that was deleted or renamed leaves no time. The record then cannot say that the images are newer than the last change, though it still says they are older when they are older than a change that has a time. So a file deleted after the images were made does not set the review aside.

The log records each such stop's state: `reviewed`, `never-reviewed` or `changed-after-review`, and two more that are never held: `reviewed-unsaved`, when a reviewer finished and its review could not be saved, and `no-baseline`, for a session first seen at that stop.

On Codex a reviewer opens images from a script, and the script's text alone does not show that it was given any. The host's answer to the script does: an answer that holds an image counts, and an answer of text alone, as when every image failed to open or the script only mentions the tool's name, does not. An answer that is missing or too long to read is taken to hold an image, because the long ones do. A `view_image` call made directly, outside a script, always counts, even when it failed, because the form of its answer is not known.

The state lives in `~/.loupe`, or in the folder `LOUPE_HOME` names:

- `config.json`: the live projects and the interface file patterns.
- `sessions/`: one file for each session, with its baseline and the hold's decisions about it.
- `reviews.jsonl` and `reviews/`: each review, with the model and effort the reviewer ran on, and a copy of each image it opened. Those two come from the reviewer's own transcript, or from the agent for a review marked as relayed, and are empty when neither says. A copy is deleted once it is thirty days old and a later review is saved; the rows are kept.
- `holds.jsonl`: one row for each stop with changed interface files, each stop that left committed interface work on another branch, each publish and each error.

Each file is only appended to, one JSON object to a line, so two sessions writing at once cannot lose each other's rows.

### What keeps the hold safe

A hook that misbehaves can stop every session on the machine, so the hold does nothing when in doubt:

- The launcher prints `{}`, which tells the host to carry on, when it finds no Loupe or no runtime, when the script fails or prints anything but one line in braces, and when no answer comes within nine seconds. It keeps the answer in a temporary file and not in a pipe, so a runtime that leaves the script running cannot keep the host waiting.
- The script answers `{}` to an input it cannot read and to any error, and logs the error. It reads its input without asking Node.js about standard input: that makes the descriptor stop waiting, and a read of input the host has not written yet then fails.
- A decision is written to the session's file before it is printed. When it cannot be written no hold is made, because a hold that left no trace could repeat without end.
- A round of work is held at most twice: once when no review covers the changes, and once more when files changed after the review. The same state of the files is never held twice.
- A failure of git never resets a session's baseline. The baseline is replaced only when its commit is gone.

Each of these has a test that fails when the rule is broken, in `src/hold/hold.test.ts`, `src/hold/launcher.test.ts` and `src/hold/compiled.test.ts`. The last runs the compiled scripts under Node.js, as a host does, with an input larger than a pipe holds that arrives after the script has started.

### How far the hold is proven

The hold was written after a test of what each host's hooks can do, on Claude Code 2.1.352 and Codex CLI 0.179.0. On both, a refused stop makes the agent continue with the reason in front of it, and a hook that crashes, prints nothing or runs past its limit lets the agent stop. What has not been measured is how often a hold leads to a fix. `ui-verify hold --summary` reads that from the log: how many stops had unreviewed changes, how many were held, and how long a hold cost.

## The routing evals

`plugins/loupe/evals/` holds cases for `claude plugin eval`. Each skill must load for the prompts in its scope and stay out of the others, such as a database migration or a question about Git. They spend real model usage, so they are not part of `check`.

## Repository layout

- `.claude-plugin/marketplace.json`: the marketplace this repository publishes.
- `plugins/loupe/`: the installable plugin. The `ui-rules` skill and the eval cases are generated; don't edit them by hand. The design card is copied from `src/templates/design-card.md`. The `ui-verify` skill and both agents are hand-written, and `scripts/` is compiled from `src/cli/`, apart from the launcher `loupe-hold.sh`.
- `CATALOG.md`: every rule on one page, generated from the catalog, with the specimen pictures in `fixtures/catalog/`.
- `src/catalog/`: the defect catalog, the single source for every rule.
- `src/generate/`: the generator that writes the skill, fixtures, and evals from the catalog.
- `src/probes/`: one browser probe per rendered-measurement or scripted-interaction rule, grouped by category, with the calibration test.
- `src/cli/`: the `ui-probe`, `ui-verify` and `ui-hold` scripts, compiled to `plugins/loupe/scripts/`.
- `src/review/`: the review record, the report line, and the reading of a reviewer's transcript on each host.
- `src/hold/`: the hold: which files are interface files, what a session changed, the state on disk, and the answer to each hook.
- `src/verify/`: the verification record, readiness rules, scripted steps, page slices, and box comparison behind `ui-verify`.
- `src/review/`: the reviewer setups, the private corpus's format and importer, and the replay that scores a setup on it.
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

The routing evals spend real model usage, so they stay out of `check`. Run them with `bun run eval:routing`, which caps the cost at eight US dollars. `bun run calibrate:reviewer` scores `ui-reviewer` on the 36 judgment rules' specimens. It reads `ANTHROPIC_API_KEY` from the environment (run it under `with-anthropic-credentials` or export the key yourself), calls the API directly with the agent's prompt and Read, Grep and Glob tools over the plugin folder, and stops starting captures after 8 million tokens (set `LOUPE_CALIBRATION_BUDGET_TOKENS` to change it). Set `LOUPE_CALIBRATION_MODEL=codex` to score with Codex instead, which writes `calibration/ui-reviewer.codex.json`. The specimens are cropped so no label shows. It measures recall (planted defects found) and false alarms (fixed controls flagged for the same defect) on a held-out two thirds of the rules.

Tested with Claude Code 2.1.333.

