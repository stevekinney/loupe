# First-look test pages

Whole pages a person rejected on sight after every measurement and the detailed review had let them through. They hold the `first-look` agent to the job it exists for. The data in them is sample data.

| Page | What the person saw | The report must say |
| :-- | :-- | :-- |
| `failed-run-375.png` | "This is gross." | The error is a pink wall with a raw stack trace poured into it |
| `runs-list-375.png` | "A visual mess." | Each run is a stack of internal names and labels that say little, with uneven lines |
| `failed-run-1280.png` | "What is going on with the indentation here?" | The note under the header buttons starts on a left edge nothing else uses |
| `hook-row-1280-before.png` | A row that starts 154 px in from the page's edge | The row starts far from the edge the rest of the page uses |
| `hook-row-1280-after.png` | The same page, repaired | Nothing about that gap |
| `run-details-375-before.png` | A copy button alone on a line under its ID | The copy button is stranded from its value |
| `run-details-375-after.png` | The same page, repaired | Nothing about that button |
| `theme-builder-1440.png` | "What is going on with the spacing here?" "This is hideous." "Not a color input?" "Icons?" | The red notice touches the area below it and speaks in internal names; each number and its unit are two boxes; the color shows no color; Move up, Move down and Remove are spelled out on every layer |
| `shadow-editor-347.png` | The same editor on its own | The last three of those |

## Run it

Run this after changing `plugins/loupe/agents/first-look.md` or the design questions in `ui-reviewer.md`, in a fresh agent that has not seen this file. Copy the pages to a folder under names that say nothing, never put a page and its repaired version in the same set, and give the agent the folder and nothing else. Then read its report against the last column.

## Results, 2026-12-23, Sonnet

- **`ui-reviewer`, before this agent existed:** given the first three pages, it reported other faults on all three and none of the three reasons above in full. It never mentioned the header note, saw the pink card only as words breaking mid-line, and dropped the runs list's low copy icon as "isolated polish" because it was over its cap of 15 findings.
- **`first-look`:** gave the person's reason on all three, found both planted faults, and did not repeat either one on the repaired page.
- **What it gets wrong:** it is harsh. It called five of the seven pages above and most pages nobody had complained about a `mess`, the repaired ones included, for other reasons. Act on its findings, not on its one-word verdict.

The theme builder screens were added the same day. Nobody had run Loupe on them before the person saw them, so they were first given to 0.22.1 cold:

- **0.22.1:** `first-look` said the color showed no swatch and missed the split units and the worded buttons. `ui-reviewer` missed the color field and listed the worded Move up, Move down and Remove as a strength.
- **0.23.0, with the controls step and UI-305, UI-306 and UI-307:** both agents reported all four reasons, and `first-look` still found the planted faults on `failed-run-1280.png` and `run-details-375-before.png`. It gave the notice's words and contradiction but not its spacing; `ui-reviewer` gave both.

One run each is a small sample, and five of the pages shaped the prompt.

When a person rejects a page Loupe passed, add the page here with their words.
