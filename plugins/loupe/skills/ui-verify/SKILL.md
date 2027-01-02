---
name: ui-verify
description: Use when about to report interface work as done, ready for review, or fixed, before publishing a prototype or page, when a person says a screen looks wrong, and when asked to check, review, probe, or measure a rendered page. Captures the pages and their interactive states headless, runs the browser checks, has you judge each capture cold before comparing, sends the captures to a reviewer who hasn't seen the work, and reports the evidence, the environment, and what was not verified. For designing and writing interface code use ui-rules.
argument-hint: "[url ...] [full]"
---

# Verify interface work before calling it done

Interface work is not done until someone has looked at it rendered, in the environment it will run in, and written down what they saw. This skill makes that look happen and leaves evidence a script wrote, not a summary you wrote.

The aim is that you find the mistakes before the person does. People find them in three places: a state nobody captured, a detail too small to see in a shrunken screenshot, and a screen its builder had stopped seeing. The steps below take each one in turn.

## What was asked

- **No arguments, after a change**: verify every page and state the change touched.
- **One or more URLs**: verify those pages as they are, whether or not you changed them. This is how a person asks for a review of an existing screen.
- **`full`**: capture every width in light and dark. Run that tier in CI or a remote sandbox, not on the person's machine, unless they ask for it here.
- **Only the measurements**: when the person wants the rules measured on a page and no screenshots or review, run the probe script alone as [the probe reference](references/probes.md) describes.

The same capture command is also for looking while you build. Capturing a rough screen early needs no verdicts and no report.

## Set up

Everything runs through one script. Find the Loupe plugin root first:

- **Claude Code**: it is `${CLAUDE_PLUGIN_ROOT}`.
- **Codex**: it is two directories above this skill's directory. For a marketplace install that is `${CODEX_HOME:-$HOME/.codex}/plugins/cache/stevekinney/loupe/<version>`, and `codex plugin list --marketplace stevekinney --json` reports the version.
- **A checkout of Loupe**: it is `plugins/loupe`.

Run the script from the project's root. The project needs Playwright installed; the script says how to add it when it is missing. Records go to `.loupe/verify/<time>/`, so add `.loupe/` to the project's `.gitignore`. Use a new output folder for every capture and every repair round.

## List the states

Write the list before you capture, starting from the brief if you wrote one with `ui-rules`. For every page, list each state it can show:

- **Data states**: empty, one item, many items, loading, error, and content at its extremes (the longest name, a missing optional value).
- **Interactive states**: every menu, dialog, popover, tooltip and disclosure the change added or altered, open; every form with a validation error showing; a control hovered and focused by keyboard.
- **A neighbour**: one existing screen in the same product that the change didn't touch, to judge consistency against.
- **Its siblings**: when the change touches a page's frame (its width, padding, header or the shell around it), every other page of the same kind: all the list pages, all the settings sections. A frame that differs on one page is invisible until the two are captured side by side.
- **Navigation**: capture the full frame before hovering and after opening each changed destination, including views reached from header actions. Include the navigation, search and results together at desktop width and the equivalent phone state. Use explicit steps for known destinations. Never explore by clicking arbitrary commands.

For editors, capture a partly filled draft. Rotate it in both directions and check the selection, open panels, focus, caret and unsaved values. In a disposable session with external writes intercepted, scroll over a focused empty number field and a filled one, then blur. Check the outgoing command log and the pending changes as well as the field. Compare with deliberate typing and keyboard stepping. Never point these interaction checks at live hardware or personal data.

Give each starting state its own named page. Loupe keeps that capture and opens recognized inline disclosures one at a time. Review the expanded cells too. Check the record for each panel you expected, especially forms with segmented controls. If a custom panel is missing, capture it with an explicit `--step` and `--ready`. A state that needs a query parameter, a fixture, or a seeded record gets its own URL. A state that needs interaction gets the same URL under another name, with `--step` actions that reach it. A state you can reach neither way goes in your report as not verified, with the reason.

Capture with content a real account would have. Three short sample rows hide the overflow, wrapping and truncation that a long name or an empty list shows.

## Capture

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" capture \
  --page settings=http://localhost:3000/settings \
  --page settings-invalid=http://localhost:3000/settings \
  --step 'settings-invalid=fill:[name="email"]=not an address' \
  --step 'settings-invalid=click:button[type="submit"]' \
  --page settings-delete=http://localhost:3000/settings \
  --step 'settings-delete=click:text=Delete account' \
  --ready 'settings-delete=[role="dialog"]' \
  --page billing=http://localhost:3000/billing \
  --category forms,formmech,focus \
  --base origin/main
```

- **Pages**: `--page <name>=<url>`, once for each state.
- **Steps**: `--step <page>=<action>` runs before that page is captured, in the order given. The actions are `click:<selector>`, `hover:<selector>`, `focus:<selector>`, `wait:<selector>`, `fill:<selector>=<value>` and `press:<key>`. `focus:` shows the keyboard focus ring. Pair steps with `--ready <page>=<selector>`, naming an element that proves the state arrived. A failed step or a state that never appears blocks the check.
- **Probes**: with no `--category` or `--rules`, the script runs every rendered-measurement check at each width and theme, after the page's steps, and lists the scripted-interaction checks it did not run under Not verified. `--category` narrows that to the areas the change touched, the same keys as the `ui-rules` cards, and also runs the scripted-interaction checks in them. An unknown key is an error that lists the valid ones.
- For an editor or form, keep the default measurement set or include `forms` and `copy` when filtering. A capture limited to `overflow,touch` misses short menus (UI-046), repeated empty captions (UI-287) and a setting name echoed beside its action (UI-288). Check the select arrow visually (UI-289). Capture the empty group, one edited value, and any preview before applying it.
- Capture sibling views together at matching widths and themes (UI-290). Switch back and compare navigation and the first content edge. Check the selected segment at both ends. A control that only belongs to one view goes inside it. Ordinary internal links should preserve Back navigation (UI-167).
- Inspect forms with panels open and controls disabled. Compare actions with their input, excluding the label (UI-013). In every row that mixes a field, a select and buttons, compare their heights, then the lines their labels sit on (UI-162). Hover one of each kind of row and button with a `hover:` step and look for the change (UI-058). For short menus, show the same control with a real larger inventory if it varies (UI-046).
- Check first use, populated, filtered and zero-match collections separately (UI-061, UI-291, UI-293). Find the action inside the empty space and try it. Compare the space above and below a centered message (UI-302). Compare wide filter rows with their available space. Inspect task-oriented documentation at full desktop width. Compare alternate editors for the same gesture, controls hidden behind redundant tabs and inline help that shifts the workspace.
- Read generated and accessible copy as well as labels. Replace middle dots with meaning or layout (UI-292).
- Before opening help, quote each unfamiliar action and predict what changes, where and when. Check both states against the preview. Flag a second plausible interpretation (UI-295). Look for a question mark beside the topic, a specific accessible name and focus returning on dismissal. A detected graphic still needs visual inspection (UI-294).
- For navigation and workspace layout, keep the default checks or include `UI-290,UI-291`. Capture the whole page at least once. A scope inside the content can exclude the header and make both checks inapplicable.
- **Time**: each probe runs at every page, width and theme. The default set adds about three seconds to each capture of a small page, so eight pages at two widths can take a few minutes. Name only the areas the change touched to cut that down, and run a capture that large in the background or with a longer command time limit, so it isn't cut off part-way.
- **Frame**: `--same-frame <page>,<page>,...` names pages that should place their main column at the same edges, such as every list page. At each width and theme, a column that starts or ends somewhere else blocks the check. Pages left out of a group and placed differently are listed under Not verified.
- **Base**: `--base <ref>` searches the diff for added `.skip`, `.only`, `.todo`, `@ts-ignore`, `@ts-expect-error` and lint-disable comments. Each is a blocker until you remove it or say in your report why it has to stay.
- **Slices**: a page taller than the viewport is also written as viewport-height slices, listed under its cell. A tall full-page image is scaled down when you read it, and small text, thin borders and few-pixel misalignments disappear. The slices are read at the size they were rendered.

A Claude Design canvas board has no URL, so capture it with `--board <file>.dc.html@<width>` instead of `--page`, once per board, with `--board-root <the design's folder>` and `--runtime <support.js>`. [The capture reference](references/capture.md) says what a board needs.

The default is the quick tier: 375 and 1280 px in the light theme. When the change touches layout, add a width past the project's widest layout breakpoint, such as `--widths 375,1280,1600`: a rule that applies only to wide screens is never seen at 1280. [The capture reference](references/capture.md) covers the full tier, required probes, probe regions, comparing against a base capture, the served-tree check, and exact-revision handoffs.

## Review paired checkboxes and switches

For a checkbox or switch reviewed in both states, default to one Inkling 2 Mini call per pair. Keep the usual page reviews for the rest of the interface. Use only a disposable test state where clicking is safe and the screenshots are approved for OpenRouter and DeepInfra. The command needs `OPENROUTER_API_KEY` and `uv` for local measurements. It pins medium effort and zero data retention with no fallback. If unavailable, report that the pair was unreviewed.

```sh
node "<plugin root>/scripts/ui-verify.mjs" review-control --kind switch --label "Grid" --url "$TEST_URL" --selector '#grid' --caption '#grid-caption' --thumb '.thumb' --out .loupe/grid-pair
```

Select the native checkbox or element with `aria-checked`. Use `--widget` for a separate visible box or rail, and select just the caption text with `--caption`. For a switch, give the thumb selector relative to the rail or use `::before` or `::after`. For a checkbox use `--kind checkbox` and omit `--thumb`. Repeat `--step` with capture actions to reach the control. The command captures A, clicks once, verifies the opposite state, and captures B. Save its JSON receipt with the findings. Exit 0 means clean, 1 means defect, and 2 means unreviewed.

To review a saved pair, keep the kind and label and replace live capture options with `--on A` or `--on B` from `pair.json` and four `--image` paths in order (A, B, A-detail, B-detail). Keep the adjacent `.region` files and switch background PNGs.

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
- Find each destination before hover, then identify its selected state after opening it. Compare the width of the workspace with its header and peers. Flag a narrow reading column that traps search and results along with prose, even when the automated checks had no matching markup.
- Compare like with like: every button of the same kind, every card, every row, every gap between sections. One that differs is a problem unless you can say why it should.
- For a stepped state, look at what the step produced (the dialog, the error, the menu) and at what it covers or pushes.
- For a notice or shared control, name the part of the page it governs and check that its placement and width agree with that scope.
- For a control group, read the visible label, value and action aloud. Identify repeated captions, menu choices that could be visible together and indicators that hug a border. For a sequence, trace the order from the screen and state what will be applied. If you cannot tell, record a problem even when the measurements pass.
- Compare the cell with the neighbour capture: page frame, heading sizes, spacing between sections, and the look of shared controls.

Write the verdict note about the weakest thing you found, not the first thing that looks fine. When the note claims a relationship, name the two things compared. If every cell is `ok` on the first capture of new work, look again: that result is rare.

Only then record the reference and open it:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" reference --record <folder> --path designs/settings.png
```

The script refuses while any capture is unjudged, and the report lists any verdict written after the first reference. This ordering is recorded, not enforced: nothing stops you opening a file. Keep to it anyway.

## Get a review from someone who hasn't seen it

Your own verdicts are not the review. You know what the screen is supposed to look like, and that is what stops you seeing it. For every change a person can see, and for every page a person asked you to check, get the captures in front of a reviewer that has not seen your work, after your verdicts are written and before you report. The only changes that skip it are ones that alter no rendered pixel.

Two reviews run, and the first one is the one that says whether the page is any good.

**Model and effort.** You choose both for each review, by how much there is to see and how much a missed fault would cost, and you name them when you start the reviewer. Loupe sets no default. Any model you pick has to read images, and saving on a small one is a false economy: a review that misses the fault costs another round.

- **Claude Code**: pass `model` and `effort` on the Agent call. This skill is the instruction that asks for both.
- **Codex**: pass `model` and `reasoning_effort` on `spawn_agent`, with `fork_turns` set to `"none"`. This skill is the instruction that asks for both. When it offers the agent type `loupe_reviewer`, name that too: a type whose own settings fix a model ignores the one you pass, and the person's `default` type may be one of those.
- **Where the tool offers neither**: leave them out, and the reviewer runs on the person's own subagent settings, or on the session's model when they have none. Don't tell them which model it ran on unless you know.

Run both reviews as subagents of this session, so they use the account it is signed in with: Claude's in Claude Code, OpenAI's in Codex. Never run one through a model API, OpenRouter or the other host's command line.

**First look.** Dispatch the read-only `first-look` agent with only the captures of the changed pages as they are now: each page at phone and desktop width, up to eight images to a dispatch, unlabelled beyond page and width. Never give it a before capture, the comparison, a change summary, or a list of settled points. A reviewer shown before and after answers "is it better?", and a page can be better and still be a mess. Fix every finding or say in the report why it stays; its one-word verdict runs harsh, so act on what it found and not on the word. Do this before the detailed review, so that review sees the repaired page.

**Detailed review.** Then:

- **Claude Code**: dispatch the read-only `ui-reviewer` agent.
- **Codex**: run each review as its own fresh read-only role, the first look following `<Loupe plugin root>/agents/first-look.md` and the detailed one following `<Loupe plugin root>/agents/ui-reviewer.md`. Name the first one's task `loupe_first_look` and the second's `loupe_ui_reviewer`, and start each one's message with the full path of its file, which it reads before anything else. That name and that file are how Loupe tells a reviewer from any other subagent. The detailed one uses only read-only inspection, judges each capture before opening comparisons, and returns `Not reviewed` for anything the evidence cannot establish.
- **With Peanut Gallery**: run both reviews here all the same. It checks a record against the project's agreed design rows and has no reviewer that looks at screens, so give it this record and the detailed review's report.

Give the detailed reviewer the record folder, which cells are neighbours and not part of the change, the design or design rows if there are any, and the changed source paths. Don't tell it what you changed or what you think is wrong: that would teach it to see what you see. Require the nine-section report the agent file specifies.

## Repair

Fix what the review and your own verdicts found in one batch grouped by cause. A finding in a page or state the change touched is yours, even when its cause is older than the change: fix it, or put it to the person as a question before you report. Don't list it as pre-existing and leave it. Capture again into a new folder, and judge the new captures the same way. Capture any state the reviewer listed as never captured. Stop after two repair rounds and report what is left rather than going round again.

- Never quiet a check to make the record pass: no skipped test, no raised threshold, no lint-disable comment.
- A regression test counts only if it fails with the fix reverted. Say that you checked.
- A fix tested only in a DOM without layout (jsdom, happy-dom) isn't proof of anything visual. Name the capture or probe that proves it.

## Check and report

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" check --record <folder>
```

It prints the report and saves it as `report.md`. It exits 0 when every capture loaded, rendered something, has an `ok` verdict, and nothing blocks. Exit 1 lists the blockers. Read the Not verified list even after a successful check.

Report to the person from that output:

- what you captured, with the environment line exactly as the script printed it;
- each blocker you fixed and each one left;
- what the first look found on each page, and each finding you fixed or left;
- the reviewer's disposition and each finding you fixed or left, or that no review ran and why;
- everything under the reviewer's Show the person heading, each with its capture, unanswered;
- the capture files for the main states, so the person can look without running anything;
- the Not verified list, in full. It is never empty in practice, so never write that everything was verified;
- the report line, described next, as the last line of your message.

Don't call work "pixel-perfect", "fully accessible", "matching the design", or "verified" unless the record holds the check that shows it. Say what the evidence shows and stop there.

## End with the report line

Loupe saves each review when its reviewer finishes: which reviewer it was, the images it opened, and the state of the project's interface files at that moment. `check` prints one line from that record after its report, and this prints the line alone:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" handoff
```

It reads like `Loupe r-41c7: settings at 375 and 1280 px, reviewed 14:02, after the last change. 6 findings.` Make it the last line of your message to the person, exactly as printed. It is how they know whether a reviewer saw the screen as it is now, so never reword it and never write one yourself.

What the line says decides what you do before you hand over:

- **`Changed since:` and file names**: you changed those files after the review. Capture the pages they render, have the first look review the new captures once, and print the line again.
- **`all made before the last change`**: the reviewer saw captures older than your last edit. Capture again and review once more.
- **`but the reviewer opened no image`**: the reviewer never looked. Dispatch it again with the capture files.
- **Neither `after the last change` nor any of the above**: Loupe could not compare the captures with your edits. Don't say the review covers your changes.
- **`No review on record.`**: nothing was saved for this checkout. If a reviewer did run, save its answer with the command below and use the line that prints, which says `(relayed)`. If no review ran, end your message with `Not reviewed by Loupe:` and the reason.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" review --import <file holding the reviewer's whole answer> \
  --reviewer first-look --model <its model> --effort <its effort> --image <a capture it opened> --image <another>
```

Use `--reviewer ui-reviewer` for the detailed review. Save what the reviewer wrote, whole and unedited. Pass the `--model` and `--effort` you started it with, and leave out either one you didn't set. Pass `--image` once for each capture the reviewer opened: an image is never taken from its answer, and with none the line says it opened no image.

The person can also have Loupe hold a hand-off or a publish when no reviewer has seen the interface files you changed. Its message names the files and says what to capture and review. Do that once, then end with the line.

## When a person says it looks wrong

Their screen is the ground truth, even when your capture looks fine. Don't answer with a measurement from your environment.

- Reproduce in their environment: ask for, or match, their viewport width, device, browser, zoom, theme, and the build they were looking at (local, preview, or production).
- If you can't reproduce it, ask for a screenshot and say exactly what you need: the full window, the URL, and the width.
- Once reproduced, fix it, capture again at their width, and include that capture in your report.
