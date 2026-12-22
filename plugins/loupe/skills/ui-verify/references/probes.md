# Probe reference

A probe is one catalog rule's check, run in a headless browser: a rendered measurement or a scripted interaction. `ui-verify capture` runs probes as part of a record. Run them alone when the person wants the rules measured on a page and nothing else.

```bash
node "<Loupe plugin root>/scripts/ui-probe.mjs" --url http://localhost:3000/settings --category forms,formmech,focus
```

The page must be reachable from this machine: a running dev server, a preview URL, or a `file://` URL. The project needs Playwright installed.

- `--rules UI-101,UI-142` runs specific rules; `--category forms,focus` runs whole areas. With neither, every probe runs, which takes a few minutes.
- `--scope "main form"` limits the checks to one region of the page.
- `--width 375 --height 812` sets the viewport; several rules also resize it themselves.
- `--json` prints machine-readable results; `--list` prints every rule the script can check.

UI-290 and UI-291 run in the default rendered checks. Include the whole app frame and capture the destination both at rest and open. UI-290 looks for an isolated text link or view switch among styled header actions and for an active destination outside an explicitly unselected switcher. UI-291 measures a searchable collection against a wide header or navigation in its own container. It recognizes search semantics and English search labels. It leaves prose, compact layouts and single results to the reviewer. These checks read the current state without activating controls.

UI-297 also runs in the default rendered checks, and it reads the page as it is. Give it a state that scrolls itself, such as a link to one row, a chat that opens at its end, or a `--step` that moves focus to the last control. UI-296 clicks each disclosure to measure the movement frame by frame, so it runs only when you name it or its area (`--category overflow`). It never presses a link, a submit button, a toggle named like a command, or a control inside a toggle. The list of command names is English, so give a page in another language test data. A command asked as a longer question, such as "Would you like to delete it?", is taken for a question and pressed. A button whose script goes to another page looks like any other toggle, and is pressed.

UI-297 allows for text that sat slightly above its frame before anything scrolled, so it can miss a cut smaller than that. A pager made only of icons, with labels in a language other than English, is not recognized when it sits above its region, so UI-297 can report that region. UI-298 doesn't recognize one wherever it sits.

UI-298 runs in the default rendered checks at every capture size. It sets the window to 640x400 and 844x390 itself, compares what can be reached there with the same page 900px tall, and then puts the window and every scroll position back. It scrolls nothing and clicks nothing. It leaves dialogs to UI-105. One clipped header can fail both this rule and UI-214, and a full-window stage whose only control is out of reach can fail both this rule and UI-220. Fix the frame once. The check skips a preview that a button opens in full. The button says so with `aria-expanded` and `aria-controls`. Without them, a box with a single button right below it is taken for a preview too, but only if the box is already cropped in a window 900px tall. A preview that fits at that height and is cropped only in a short window is reported. If that button does something else, such as Send, the check misses controls that are cut off inside the box, so look at that box yourself in a short window. A canvas board can't change its height, so the check is reported there as not verified.

UI-145 reloads the page with every image failing, so it runs only when you name it or its area (`--category media`). Run it on any page with image cards or a video poster. The default checks report a poster that answers with an error such as 404, as a failed request. Only UI-145 reports one that answers with something other than an image, or a video that changes shape without its poster. It waits 1.5 seconds for a video's own size. It doesn't wait for a video that has no source until a script attaches one, so that video can be compared at the size the browser gives it before it loads.

The standalone command checks the starting view and each [expanded panel](capture.md#expanded-panels) in scope. It returns one result per rule. A failure in any panel wins, followed by an unverified state, a pass, then not applicable. Failure details name the panel. A panel it leaves closed is named on standard error. For screenshots and a separate result for every state, use `ui-verify capture`.

Pick the categories from the areas in question, the same way the `ui-rules` skill picks reference cards.

## Results

Each rule reports one of four results:

- **fail**: the check ran and a measured value broke the pass condition. The detail names the element, the value, and the limit.
- **pass**: the check ran and every value met the pass condition. When a pass has a detail, it says what the check left out, such as disclosures it would not press. Report those as not verified.
- **not-applicable**: the page has nothing the rule applies to.
- **not-verified**: the check could not run here. This is never a pass.

Exit code 0 means nothing failed and everything ran, 1 means at least one rule failed, and 2 means the script couldn't run or some rules were not verified. Report failures with their rule ID and detail, fix them, and run the same command again. List not-verified rules as not verified, with the reason the script gave, and never fold them into a pass.

Probes cover what a browser can measure. Rules checked by a source search, an accessibility engine, or a person's judgment are in the `ui-rules` cards and are not run here.
