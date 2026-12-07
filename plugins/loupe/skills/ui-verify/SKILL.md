---
name: ui-verify
description: Use when about to report interface work as done, ready for review, or fixed, before publishing a prototype or page, and when a person says a screen looks wrong. Captures the changed pages and their interactive states headless, has you judge each capture cold before comparing, sends the captures to a reviewer who hasn't seen the work, and reports the evidence, the environment, and what was not verified. For measuring one page against the rules use ui-probe; for writing interface code use ui-rules.
argument-hint: "[quick|full]"
---

# Verify interface work before calling it done

Interface work is not done until someone has looked at it rendered, in the environment it will run in, and written down what they saw. This skill makes that look happen and leaves evidence a script wrote, not a summary you wrote.

The aim is that you find the mistakes before the person does. People find them in three places: a state nobody captured, a detail too small to see in a shrunken screenshot, and a screen its builder had stopped seeing. The steps below take each one in turn. The same capture command is for looking while you build, not only at the end.

Run the script from the project's root. Use a new output folder for every capture and repair round. It needs Playwright in the project, like `ui-probe`, and writes its record to `.loupe/verify/<time>/`. Add `.loupe/` to the project's `.gitignore` if it isn't there.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" --help
```

Resolve `<Loupe plugin root>` as described by `ui-probe`. Claude Code may use `${CLAUDE_PLUGIN_ROOT}`. In Codex, resolve the root from the loaded skill directory or from the exact installed marketplace version as described in `ui-probe`.

## Capture

Write the list of states before you capture, starting from the brief if you wrote one with `ui-rules`. For every page the change touched, list each state the change can show:

- **Data states**: empty, one item, many items, loading, error, and content at its extremes (the longest name, a missing optional value).
- **Interactive states**: every menu, dialog, popover, tooltip and disclosure the change added or altered, open; every form with a validation error showing; a control hovered and focused by keyboard.
- **A neighbour**: one existing screen in the same product that the change didn't touch, to judge consistency against.

Each state is its own named page. A state that needs a query parameter, a fixture, or a seeded record gets its own URL. A state that needs interaction gets the same URL under another name, with `--step` actions that reach it. A state you can reach neither way goes in your report as not verified, with the reason.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" capture \
  --page settings=http://localhost:3000/settings \
  --page settings-error=http://localhost:3000/settings?simulate=save-error \
  --page settings-invalid=http://localhost:3000/settings \
  --step 'settings-invalid=fill:[name="email"]=not an address' \
  --step 'settings-invalid=click:button[type="submit"]' \
  --page settings-delete=http://localhost:3000/settings \
  --step 'settings-delete=click:text=Delete account' \
  --ready 'settings-delete=[role="dialog"]' \
  --page billing=http://localhost:3000/billing \
  --category forms,formmech,focus \
  --probe-scope 'settings=[data-testid="settings-form"]' \
  --base origin/main
```

- **Steps**: `--step <page>=<action>` runs before that page is captured, in the order given. The actions are `click:<selector>`, `hover:<selector>`, `focus:<selector>`, `wait:<selector>`, `fill:<selector>=<value>` and `press:<key>` (`press:Tab` shows keyboard focus). A step that fails blocks the check, because the capture is not the state it is named for. Pair steps with `--ready` naming an element that proves the state arrived. Probes run the same steps before they measure, so a required probe sees the stepped state. A probe that reloads or navigates the page itself measures it before the steps, and the report says so.
- **Slices**: a page taller than the viewport is also written as viewport-height slices, listed under its cell. A tall full-page image is scaled down when you read it, and small text, thin borders and few-pixel misalignments disappear. The slices are read at the size they were rendered.
- **Content**: capture with content a real account would have. Three short sample rows hide the overflow, wrapping and truncation that a long name or an empty list shows.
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

A verdict is `ok` or `problem` with one line saying what you saw. `ok` means you would show it to the person as it is. You built this screen, so you will see what you meant to build unless you look in a fixed order. For each cell:

- Read the full-page image for the layout, then every slice for the detail. A verdict written from the full-page image alone on a sliced cell is a guess.
- Say what is on the screen, region by region, top to bottom, before judging any of it. Read the words that are actually rendered, not the ones in your source.
- Name where the eye lands first, second and third. If that isn't the page's subject, its main content and its primary action, that is a problem.
- Walk the edges: follow the left edge of the content down the page, then each row across. Look for anything that starts at a different edge, wraps, is cut off, touches its neighbour, or overlaps.
- Compare like with like: every button of the same kind, every card, every row, every gap between sections. One that differs is a problem unless you can say why it should.
- For a stepped state, look at what the step produced (the dialog, the error, the menu) and at what it covers or pushes.
- Compare the cell with the neighbour capture: page frame, heading sizes, spacing between sections, and the look of shared controls.

Write the verdict note about the weakest thing you found, not the first thing that looks fine. If every cell is `ok` on the first capture of new work, look again: that result is rare.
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

Your own verdicts are not the review. You know what the screen is supposed to look like, and that is what stops you seeing it. For every change a person can see, get the captures in front of a reviewer that has not seen your work, after your verdicts are written and before you report. The only changes that skip it are ones that alter no rendered pixel.

In Claude Code, dispatch the read-only `ui-reviewer` agent. In Codex, run the same review as a fresh read-only role in the current session. Supply the record folder, which cells are neighbours and not part of the change, the design or design rows if there are any, and the changed source paths. Don't tell it what you changed or what you think is wrong: that would teach it to see what you see. Require the exact nine-section report in `<Loupe plugin root>/agents/ui-reviewer.md`. The Codex review must use only read-only inspection, must judge each capture before opening comparisons, and must return `Not reviewed` for anything the supplied evidence cannot establish. This is the supported Codex equivalent of the Claude reviewer. Fix what it finds in one batch grouped by cause, then capture again into a new folder and judge the new captures the same way. Anything under its Show the person heading goes into your report to the person with its capture, unanswered. Stop after two repair rounds and report what is left rather than going round again.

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
- the reviewer's disposition and each finding you fixed or left, or that no review ran and why;
- the capture files for the main states, so the person can look without running anything;
- the Not verified list, in full. It is never empty in practice, so never write that everything was verified.

Don't call work "pixel-perfect", "fully accessible", "matching the design", or "verified" unless the record holds the check that shows it. Say what the evidence shows and stop there.

## When a person says it looks wrong

Their screen is the ground truth, even when your capture looks fine. Don't answer with a measurement from your environment.

- Reproduce in their environment: ask for, or match, their viewport width, device, browser, zoom, theme, and the build they were looking at (local, preview, or production).
- If you can't reproduce it, ask for a screenshot and say exactly what you need: the full window, the URL, and the width.
- Once reproduced, fix it, capture again at their width, and include that capture in your report.
