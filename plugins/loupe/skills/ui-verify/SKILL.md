---
name: ui-verify
description: Use when about to report interface work as done, ready for review, or fixed, before publishing a prototype or page, and when a person says a screen looks wrong. Captures the changed pages headless, has you judge each capture cold before comparing, and reports the evidence, the environment, and what was not verified. For measuring one page against the rules use ui-probe; for writing interface code use ui-rules.
argument-hint: "[quick|full]"
---

# Verify interface work before calling it done

Interface work is not done until someone has looked at it rendered, in the environment it will run in, and written down what they saw. This skill makes that look happen and leaves evidence a script wrote, not a summary you wrote.

Run the script from the project's root. Use a new output folder for every capture and repair round. It needs Playwright in the project, like `ui-probe`, and writes its record to `.loupe/verify/<time>/`. Add `.loupe/` to the project's `.gitignore` if it isn't there.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" --help
```

Resolve `<Loupe plugin root>` as described by `ui-probe`. Claude Code may use `${CLAUDE_PLUGIN_ROOT}`. In Codex, resolve the root from the loaded skill directory or from the exact installed marketplace version as described in `ui-probe`.

## Capture

List every page the change touched, and every state of it the change can show, each as its own named page. A state that needs a query parameter, a fixture, or a seeded record gets its own URL; a state you can't reach by URL goes in your report as not verified.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" capture \
  --page settings=http://localhost:3000/settings \
  --page settings-error=http://localhost:3000/settings?simulate=save-error \
  --category forms,formmech,focus \
  --probe-scope 'settings=[data-testid="settings-form"]' \
  --base origin/main
```

- **Tier**: the quick tier (375 and 1280 px, light theme) is the default and the only one to run on this machine unless the person asks. `--tier full` captures 320, 375, 768, 1280 and 1920 px in light and dark; run it in CI or a remote sandbox.
- **Probes**: pass the categories the change touched with `--category`, the same ones the `ui-rules` cards cover. Loupe starts the selected probes at each capture width and color scheme. Individual rules can exercise additional conditions. Without a selection, the record lists probes as a coverage gap.
- **Required evidence**: for a rule you need to establish, name it with `--require-probe <page>=<ids>` (for example `--require-probe settings=UI-178`). Loupe runs it even if a category excludes it, and every cell for that page must record a pass. Missing, not applicable, and not verified block approval of required probes. A state-dependent page should declare `--ready <page>=<selector>`; pick an element that proves that state has mounted, such as the pending-restart notice. Loupe waits for it before capturing and probing, and a missing state blocks approval.
- **Probe region**: use `--probe-scope <page>=<selector>` when evidence applies to a particular region. Choose one container around the elements the rule should inspect. Each probe uses that container, and a scope matching zero or several elements produces a not verified result. The capture still shows the whole page.
- **Base**: `--base <ref>` searches the diff for added `.skip`, `.only`, `.todo`, `@ts-ignore`, `@ts-expect-error` and lint-disable comments. Each one is a blocker until you remove it or say in your report why it has to stay.
- **Served tree**: for a page on this machine, the script finds the process listening on the port and records the folder it runs from. A server started from another checkout or worktree is a blocker: you would be judging code that isn't yours.

## Judge each capture cold

Open each capture the script lists and write one verdict for it before you open anything to compare it with: the design, the prototype, the base capture, the issue's screenshots, or your own list of what you changed. Comparing first teaches you what to expect, and then you see that instead of the screen.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" verdict --record <folder> --cell settings@375-light --result problem --note "Save button wraps to two lines and sits below the fold"
```

A verdict is `ok` or `problem` with one line saying what you saw. Look at the whole capture: overflow, clipping, overlap, alignment, spacing, hierarchy, empty or broken regions, and copy. `ok` means you would show it to the person as it is.
Start with the whole page. For a notice or shared control, identify the part of the page it governs and what moves when it appears. Check that its placement and width agree with that scope, including empty grid space and displaced navigation. For a claim about a relationship, specify the two things compared and the observed relationship in the verdict. Capture the same route with and without the state when a component can move neighboring regions.

Only then record the reference and open it:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" reference --record <folder> --path designs/settings.png
```

The script refuses while any capture is unjudged, and the report lists any verdict written after the first reference. This ordering is recorded, not enforced: nothing stops you opening a file. Keep to it anyway.

## A fix: compare against the base

For a fix to an existing screen, capture the base the same way (check out the base in a separate worktree, serve it on another port, and capture it into its own folder), then:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" compare --base <base folder> --candidate <folder>
```

It lists every box that moved, resized, appeared or disappeared. Explain each change you didn't intend, or fix it.

## Review and repair

If Peanut Gallery owns the design review, hand it this record and use its required independent reviewer for the full-screen pass. Run the standalone review below when Loupe owns the review.

For a change to more than one component or page, Claude Code can dispatch the read-only `ui-reviewer` agent with the record folder after your own verdicts are written. In Codex, run the same review as a fresh read-only role in the current session after verdicts are written. Supply the record folder, captures, design rows, and changed source paths, then require the exact eight-section report in `<Loupe plugin root>/agents/ui-reviewer.md`. The Codex review must use only read-only inspection, must judge each capture before opening comparisons, and must return `Not reviewed` for anything the supplied evidence cannot establish. This is the supported Codex equivalent of the Claude reviewer. Fix what it finds in one batch grouped by cause, then capture again. Stop after two repair rounds and report what is left rather than going round again.

While repairing:

- Never quiet a check to make the record pass: no skipped test, no raised threshold, no lint-disable comment.
- A regression test counts only if it fails with the fix reverted. Say that you checked.
- A fix tested only in a DOM without layout (jsdom, happy-dom) isn't proof of anything visual. Name the capture or probe that proves it.

## Check and report

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" check --record <folder>
```

It prints the report and saves it as `report.md`. It checks that each screenshot still matches its recorded hash. It exits 0 when every capture loaded, rendered something, has an `ok` verdict, and the report has no blockers. Exit 1 lists blockers. Read the coverage gaps even after a successful check.

For a handoff tied to an exact Git candidate, add `--revision <full-candidate-sha>`. The record must name that commit and come from a clean checkout. Supply `record.json`, `report.md`, and the original screenshots from the record folder. The caller still checks the named route, fixture, and required states against the project contract.
In CI, repeat the expected `--require-probe <page>=<ids>` and `--probe-scope <page>=<selector>` on `check`. The record must contain the named rule and match the requested scope. A project-specific placement rule still needs a rendered app assertion. General Loupe probe success cannot substitute for it.

Report to the person from that output:

- what you captured, with the environment line exactly as the script printed it;
- each blocker you fixed and each one left;
- the Not verified list, in full. It is never empty in practice, so never write that everything was verified.

Don't call work "pixel-perfect", "fully accessible", "matching the design", or "verified" unless the record holds the check that shows it. Say what the evidence shows and stop there.

## When a person says it looks wrong

Their screen is the ground truth, even when your capture looks fine. Don't answer with a measurement from your environment.

- Reproduce in their environment: ask for, or match, their viewport width, device, browser, zoom, theme, and the build they were looking at (local, preview, or production).
- If you can't reproduce it, ask for a screenshot and say exactly what you need: the full window, the URL, and the width.
- Once reproduced, fix it, capture again at their width, and include that capture in your report.
