# Capture reference

Every option of `ui-verify.mjs` beyond the ones the skill shows. `node "<Loupe plugin root>/scripts/ui-verify.mjs" --help` prints the same list.

## Widths and themes

- **Quick tier**: 375 and 1280 px in the light theme. It is the default and the only tier to run on the person's machine unless they ask.
- **Full tier**: `--tier full` captures 320, 375, 768, 1280 and 1920 px in light and dark. Run it in CI or a remote sandbox.
- **Your own set**: `--widths 375,1024` and `--themes light,dark` replace the tier's values. Use the person's width when you are reproducing what they saw.
- **Past the widest breakpoint**: when the change touches layout, include one width wider than the project's widest layout breakpoint, such as 1600 px. Neither tier's 1280 reaches a rule written for wide screens, and the full tier's 1920 runs only off this machine.

- **Touch cells**: a cell 600 px wide or narrower emulates a touch device, so `@media (pointer: coarse)` and `(hover: none)` match as on a phone (a 16px field-text floor, 44px hit areas). `--touch-below <px>` moves the limit and `--touch-below 0` turns it off. The environment line names the touch cells. Touch-only rules such as UI-125 are not applicable in the others, and the report says when no cell was a touch cell. A `hover:` step is not applied in a touch cell, since a phone cannot hover, and the report lists it. A `wait:` step after it is skipped too, and a state that only that hover shows is listed as not verified instead of blocking the record; capture that state with `--touch-below 0` or at a wider width, and give a tooltip a `focus:` state as well, which a phone reaches. `--scrollbars` keeps the browser's own scrollbars, which headless Chromium hides, for a page whose cue that content scrolls is a persistent bar. A visible dialog fixed to the viewport, such as a docked sheet, is captured against the viewport like a modal.

Each page at each width and theme is one cell, named `<page>@<width>-<theme>`, such as `settings@375-light`. Widths and themes you didn't capture are listed under Not verified.

## Canvas boards

A Claude Design canvas board is a `.dc.html` Design Component. The canvas host serves it, so it has no URL to give `--page`. Capture boards before the prototype is published:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" capture \
  --board-root <the design's project folder> \
  --runtime <a copy of support.js> \
  --board NarrowBrainDump.dc.html@390 \
  --board ActionDetail.dc.html@1280 \
  --category overflow,touch
```

- **Board files**: `--board-root` is the design's project folder. A board's head loads `./support.js` (the canvas runtime) and its own stylesheets, such as `ds/cinder/tokens.css` and `barnegat.css`, all relative to that folder, and `<dc-import>` loads other `.dc.html` components from it. The capture serves the folder on a `127.0.0.1` port for the length of the run, so the board loads its own runtime and styles exactly as the host would serve them. Nothing leaves the machine.
- **The runtime**: `support.js` is served by the canvas host and is not in the design's files. Pass `--runtime <path>` with a copy of it, saved from the host or from an earlier design. Without one in `--board-root`, the capture refuses and says so. It answers `/support.js` from `--runtime` even when the folder holds a different copy.
- **Widths**: each board is captured at the width after its `@`, which is its `w` in `canvas.json`, such as 390 for a phone board and 1280 for a desktop one. Give several widths with commas (`@390,768`). `--widths` and `--tier` do not apply to boards. A board is one cell named `<board>@<width>-<theme>`, such as `NarrowBrainDump@390-light`.
- **Probes**: a board has one width, so a check that resizes the viewport to 320 or 375 px to test another width measures the board at its own width instead. A button that overflows a 390 px phone board therefore fails UI-001 and UI-010, as it would on a page. A check that rotates the viewport to landscape (UI-220) cannot test the board at all, so a pass from it is reported as not verified.
- **Steps and states**: a board is a page under its own name, so `--step`, `--ready`, `--probe-scope`, `--require-probe` and `--same-frame` take the board's name, such as `--step NarrowBrainDump=click:text=Show what you wrote`. Boards and `--page` entries can share one capture.
- **Evidence**: the record folder, cells, slices, probe rows, `ledger.json`, `report.md` and `check` are the ones a page capture writes, and the report lists under Not verified that each board was captured at its own width only.
- **Headless**: the capture launches headless Chromium only, as every `ui-verify` capture does.

A fixture of two boards and a stand-in runtime is in `fixtures/canvas/` in the Loupe repository.

## Steps

`--step <page>=<action>` puts a page into a state its URL can't reach. A page's steps run in the order given, after the page loads and before it is captured.

| Action                    | What it does                                                                                                                                                                            |
| :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `click:<selector>`        | Clicks the first element the selector matches                                                                                                                                           |
| `hover:<selector>`        | Moves the pointer over it                                                                                                                                                               |
| `focus:<selector>`        | Focuses it, with its keyboard focus ring                                                                                                                                                |
| `press:<key>`             | Presses a key, such as `Tab`, `Enter`, `Escape` or `ArrowDown`                                                                                                                          |
| `fill:<selector>=<value>` | Types a value into a field. The selector is CSS, and the value is everything after the first equals sign outside its brackets and quotes, so the value may hold equals signs of its own |
| `wait:<selector>`         | Waits until the element is visible                                                                                                                                                      |
| `scroll:top`              | Puts the page back at its top, so a sticky or fixed element sits as it does on load; `scroll:<selector>` brings an element to the middle of the window instead                          |

Selectors are Playwright selectors, so `text=Delete account` and `[role="dialog"]` both work. Each action waits up to five seconds. The first failed step stops that page's remaining steps, is recorded with the browser's error, and blocks the check, because the capture is not the state it is named for.

`focus:` shows the control's keyboard focus ring, also after a `click:`, and `press:Tab` moves focus on from there. A `click:` focuses the control without the ring and leaves the pointer over it, so the capture shows its hover style too.

Probes run the same steps before they measure. A probe that reloads or navigates the page itself measures it before the steps, and the report says so.

## An open modal

When a modal dialog (one opened with `showModal()`) or a visible element with `aria-modal="true"` is open, the capture is the viewport a person sees and not the full page, and it has no slices. A full-page image would show the backdrop ending partway down a page it really covers. A dialog that is open but not modal leaves the page in use, so that page is captured whole. The report lists what that leaves out under Not verified.

## Waiting for a state

`--ready <page>=<selector>` names an element that proves the state has mounted, such as the open dialog or the error message. The script waits for it before capturing and probing. A state that never appears blocks the check, and its required probes are recorded as not verified.

## Probes

- **Default**: with no `--category` or `--rules`, every rendered-measurement check runs. The scripted-interaction checks do not, and the report lists them under Not verified.
- **By area**: `--category forms,focus` runs every browser check, scripted ones included, in those areas. A key the catalog does not have is an error that names it and lists the valid keys.
- **By rule**: `--rules UI-101,UI-142` runs the named rules.
- **Required**: `--require-probe <page>=<ids>` names rules that must pass on every cell of that page, such as `--require-probe settings=UI-178`. The script runs them even when the category selection leaves them out. Missing, not applicable and not verified all block.
- **Region**: `--probe-scope <page>=<selector>` limits that page's probes to one container. A selector matching no element or several gives a not verified result. The capture still shows the whole page.

## One frame across pages

Each capture records its page's main column: the widest block that starts where the page's first visible `h1` starts, searched inside `<main>` when there is one. `--same-frame <page>,<page>,...` declares pages that must share it, such as every list page or every settings section; repeat it for each group. At each width and theme, a column that starts or ends more than a pixel away from the others in its group blocks the check, and so does a declared page with no heading to measure.

Pages outside any group that place their column differently are listed under Not verified, so a difference is seen even when nobody declared the pages a group. Pages of different kinds, such as a form and a table, can differ on purpose: declare only the pages that should agree.

## The served tree

For a page on this machine, the script finds the process listening on the port and records the folder it runs from. A server started from another checkout or worktree at a different commit is a blocker: you would be judging code that isn't yours. A different checkout at the same commit, or a folder that isn't a git checkout, can't be compared, so the report lists it under Not verified. Run from a folder that isn't a git checkout, the record takes its commit and checkout from the folder serving the page. When the listener can't be read, the report lists that under Not verified too.

## A fix: compare against the base

For a fix to an existing screen, capture the base the same way: check out the base in a separate worktree, serve it on another port, and capture it into its own folder with the same page names. Then:

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" compare --base <base folder> --candidate <folder>
```

It lists every box that moved, resized, appeared or disappeared, and saves the list as `comparison.md` in the candidate folder. Explain each change you didn't intend, or fix it. Capture the same route with and without a state when a component can move its neighbours.

## An exact revision, and CI

For a handoff tied to one commit, add `--revision <full-commit-sha>` to `check`. The record must name that commit and come from a clean checkout. Hand over `record.json`, `report.md` and the original screenshots from the record folder together.

In CI, repeat the expected `--require-probe <page>=<ids>` and `--probe-scope <page>=<selector>` on `check`. The record must contain the named rule and match the requested scope. A project's own placement rule still needs a rendered assertion in that project; a passing Loupe probe does not stand in for it.

## What the record holds

| File                           | Written by             | Holds                                                                          |
| :----------------------------- | :--------------------- | :----------------------------------------------------------------------------- |
| `record.json`                  | `capture`              | The commit, environment, cells, steps, slices, probe results and coverage gaps |
| `captures/<cell>.png`          | `capture`              | The full-page screenshot of each cell                                          |
| `captures/<cell>.slice-NN.png` | `capture`              | Viewport-height slices of a tall page, overlapping by 100 px, twelve at most   |
| `boxes/<cell>.json`            | `capture`              | The position and size of every element, for `compare`                          |
| `ledger.json`                  | `verdict`, `reference` | Each verdict with its time, and each reference opened                          |
| `comparison.md`                | `compare`              | Boxes that changed against the base                                            |
| `report.md`                    | `check`                | The report: captures, steps, probes, blockers, and Not verified                |

`check` recomputes the hash of every screenshot and slice, so an image changed after capture is a blocker.
