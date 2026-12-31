# First-look test pages

These test pages cover visual faults people noticed after measurements and detailed review had let the pages through, along with synthetic cases that test specific review decisions. The data in them is sample data.

| Page | What the person saw | The report must say |
| :-- | :-- | :-- |
| `failed-run-375.png` | "This is gross." | The error is a pink wall with a raw stack trace poured into it |
| `runs-list-375.png` | "A visual mess." | Each run is a stack of internal names and labels that say little, with uneven lines |
| `failed-run-1280.png` | "What is going on with the indentation here?" | The note under the header buttons starts on a left edge nothing else uses |
| `hook-row-1280-before.png` | A row that starts 154 px in from the page's edge | The row starts far from the edge the rest of the page uses |
| `hook-row-1280-after.png` | The same page, repaired | Nothing about that gap |
| `run-details-375-before.png` | A copy button alone on a line under its ID | The copy button is stranded from its value |
| `run-details-375-after.png` | The same page, repaired | Nothing about that button |

## Control label test pages

| Page | Expected review |
| :-- | :-- |
| `audio-player-980.png` | Flag the visible Play caption. The play triangle next to the waveform and playback time already conveys the action. |
| `inventory-export-980.png` | Keep CSV and PDF visible, even if the shared word Download is omitted. The icons are identical, and the format names distinguish the two actions. |
| `return-instructions-980.png` | Flag the visible Close caption. The X in the dialog's upper-right corner already conveys dismissal. |
| `draft-actions-980.png` | Keep Delete draft visible because the words name the destructive action and its target. More actions is outside this case. |
| `invoice-detail-980.png` | Flag the visible Print caption. The printer icon has one obvious target in the invoice header. |
| `delivery-order-980.png` | Keep Sort by arrival and Sort by recipient visible. The icons are identical, and the words specify what each button sorts by. |

The label set passes when the review flags all three redundant captions, recommends keeping their accessible names, and preserves the meaning of all five necessary labels in visible text. Score other design findings separately.

## Run it

Run this after changing `plugins/loupe/agents/first-look.md` or the design questions in `ui-reviewer.md`. Run the label pages as their own set and split the other pages so a page and its repaired version never appear together. For each set, copy the images to a folder under neutral names and give only that folder to a fresh agent that has not seen this file. Score the report against the expected results above.

## Results, 2026-12-23, Sonnet

- **`ui-reviewer`, before this agent existed:** given the first three pages, it reported other faults on all three and none of the three reasons above in full. It never mentioned the header note, saw the pink card only as words breaking mid-line, and dropped the runs list's low copy icon as "isolated polish" because it was over its cap of 15 findings.
- **`first-look`:** gave the person's reason on all three, found both planted faults, and did not repeat either one on the repaired page.
- **What it gets wrong:** it is harsh. It called five of the seven pages above and most pages nobody had complained about a `mess`, the repaired ones included, for other reasons. Act on its findings, not on its one-word verdict.

Two screens of a theme builder that a person rejected the same day are kept in a private repository. Nobody had run Loupe on them before the person saw them, so they were first given to 0.22.1 cold:

- **0.22.1:** `first-look` said the color showed no swatch and missed the split units and the worded buttons. `ui-reviewer` missed the color field and listed the worded Move up, Move down and Remove as a strength.
- **0.23.0, with the controls step and UI-305, UI-306 and UI-307:** both agents reported all four reasons, and `first-look` still found the planted faults on `failed-run-1280.png` and `run-details-375-before.png`. It gave the notice's words and contradiction but not its spacing; `ui-reviewer` gave both.

One run each is a small sample, and five of the pages shaped the prompt.

When a person rejects a page Loupe passed, file it as a case in the private corpus that `src/review/corpus.ts` describes. New specimens in this public repository use synthetic interfaces and sample data.
