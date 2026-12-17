# Using Loupe

Loupe changes how a coding agent does interface work. Most of it happens without you asking. This page says what to expect, the few things you can ask for, and how to read what comes back. For how the pieces work inside, read [How Loupe works](how-it-works.md).

## What happens on its own

Once Loupe is installed, you ask for interface work the way you always have. The agent does the rest:

- **When you ask it to build or change a screen**, it loads the `ui-rules` skill. For a new screen or a layout change, it first reads your project's tokens, components and the two nearest existing screens, and writes a short brief: the job, the one primary action, the content at its extremes, every state, and the widths. Then it reads the rule cards for the areas it is touching.
- **Before it tells you the work is done**, it loads the `ui-verify` skill. It screenshots every page and state, runs the browser checks, writes a verdict for each screenshot, and sends them to a reviewer that hasn't seen the work. It fixes what turns up and captures again.
- **When it reports**, it tells you what it captured, what it fixed, what is left, and what it could not verify.

You don't invoke `ui-rules`. It is hidden from the slash menu because it is guidance the agent follows, not a command.

## What you can ask for

There is one command, and you can also just say what you want.

| You want                                                        | Type or say                                                              |
| :-------------------------------------------------------------- | :----------------------------------------------------------------------- |
| The current interface work checked before you look at it        | `/loupe:ui-verify`                                                       |
| An existing page reviewed, whether or not the agent built it    | `/loupe:ui-verify http://localhost:3000/settings`                        |
| Every width from 320 to 1920 px, in light and dark              | `/loupe:ui-verify full`                                                  |
| Only the measurements for a page, with no screenshots or review | "Probe http://localhost:3000/settings against the forms and focus rules" |
| A design critique of screenshots you already have               | "Have ui-reviewer look at these captures"                                |
| A screen that looks wrong fixed                                 | Say what you see, with your browser width and a screenshot if you can    |

In Codex, ask in words: "verify this interface work with Loupe". Codex has no bundled reviewer agent, so the session runs the same review as a fresh read-only role.

## What you need

- **Playwright in the project**: the scripts use your project's own copy. When it is missing, the script prints the command to add it.
- **A page the agent can reach**: a running dev server, a preview URL, or a `file://` URL.
- **`.loupe/` in `.gitignore`**: records are written to `.loupe/verify/<time>/` in your project.

The quick tier (375 and 1280 px, light theme) is the default and is light enough to run on your machine. The full tier is meant for CI or a remote sandbox.

## What a record is

Each verification leaves a folder you can open:

- **`captures/`**: a full-page screenshot of each page at each width and theme, plus viewport-height slices of any page taller than the viewport.
- **`record.json`**: the commit, the environment, the steps that were run, and every check's result.
- **`ledger.json`**: the agent's verdict on each screenshot, with the time it was written.
- **`report.md`**: the report, ending with what was not verified.

A screenshot is named for its page, width and theme, such as `settings-delete@375-light.png`.

## How to read the report

The agent's message to you is built from `report.md` and the reviewer's findings. Look for these parts:

- **The environment line**: the commit, the browser, and which folder served the page. If it names a different checkout from the one you are looking at, the evidence is about other code.
- **Blockers**: anything that stopped the check passing, such as a failed browser check, a screenshot the agent judged a problem, or a state that never appeared.
- **Findings**: the reviewer's table, most severe first. Each has an evidence class: `measured` (a check gave the number), `rendered` (visible in a screenshot), `source-only` (read from code, not seen), or `judgment` (an assessment).
- **Show the person**: questions the reviewer could not settle from the screenshots. These are yours to answer.
- **Not verified**: what nobody looked at. This list is never empty. Widths and themes that weren't captured are here, and so are states nobody opened.

The reviewer is a second opinion and not a gate. On its calibration set it finds about 17 of 20 planted defects, and it sometimes reports something that isn't wrong. [How Loupe works](how-it-works.md#how-far-the-reviewer-is-calibrated) has the numbers.

## When it still gets something wrong

Tell the agent what you see. Your screen is the ground truth, even when its screenshot looks fine. Give it your browser width, device, zoom and theme, and a screenshot if you can. It should reproduce the problem at your width before it claims a fix, and include the new screenshot in its reply.

If the same kind of miss keeps coming back, it is usually one of three things:

- **A state it never captured**: ask it to capture that state by name, such as the open menu or the empty list.
- **Content that was too tidy**: ask it to capture with your longest real values and with nothing at all.
- **A convention it didn't know**: write it into `ui.rules.md`, described next.

## Adapt it to your project

Add `ui.rules.md` at the repository root. The agent reads it before the rule cards and before designing anything.

```markdown
# Interface rule overrides

## Values

- Body text: 16px, line height 1.5
- Spacing scale: 4, 8, 12, 16, 24, 32, 48
- Radii: 4px controls, 8px cards
- Casing: sentence case for buttons and headings
- Accent: one, the brand blue; never a gradient

## Accepted debt

- UI-118 in the legacy billing pages: replaced in the billing redesign; reviewed when that ships
```

- **Values** change matters of taste: type scale, spacing, radii, casing, motion timing.
- **Accepted debt** records a rule you are knowingly breaking, where, and when you will look again.
- **Accessibility floors** don't yield: contrast ratios, target sizes, visible focus, accessible names and keyboard operation stay as the cards state them.

## Record decisions

When your project has looked at a finding and is keeping it, say so in `ui.decisions.json` at the project root, the structured companion to `ui.rules.md`:

```json
{
  "version": 1,
  "decisions": [
    {
      "id": "field-text-floor",
      "decision": "Fields keep 14px text under a fine pointer; the 16px floor applies under pointer: coarse.",
      "kind": "owner",
      "source": "COR-1234",
      "decidedAt": "2026-12-17",
      "rules": ["UI-125"],
      "where": { "pages": ["form*"], "elements": [".cinder-input"] }
    }
  ]
}
```

Pass it with `--decisions` to `capture` (the record remembers it) or `check`. A failing finding the file covers no longer blocks, but it is never hidden: the report's Decided section lists each decision, its source and where it applied, and a row with other findings still blocks on those. The report also lists entries that matched nothing, so the file shrinks, and entries whose `reviewAt` has passed, which still apply. `ui-verify decisions --file ui.decisions.json --record <folder>` validates the file and prints what applies to a record.

Loupe refuses a file in which an entry names `rules` but no `where.pages`, `where.elements` or `where.everywhere: true` (a rule-wide waiver must be deliberate), an entry with no `source`, an unknown `kind`, a duplicate `id`, or an unknown key. An entry without `rules` is a judgment decision, kept for the judges to cite. An entry may carry a `meta` object of the project's own fields (for example which component option satisfies a rule); Loupe checks only that it is an object and otherwise ignores it. Only the project's owner or an independent review adds an entry; the agent that would fix a finding never does.

## Run the scripts yourself

Both scripts run on Node.js 20 or later, or Bun, from your project's root. The plugin root is the installed plugin's folder; in a checkout of Loupe it is `plugins/loupe`.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" --help
```

```bash
node "<Loupe plugin root>/scripts/ui-probe.mjs" --help
```

The [capture reference](../plugins/loupe/skills/ui-verify/references/capture.md) lists every option of `ui-verify.mjs`, and the [probe reference](../plugins/loupe/skills/ui-verify/references/probes.md) covers `ui-probe.mjs`. To check a record an agent handed you, run `check --record <folder> --revision <full-commit-sha>`. It exits 1 when anything blocks, including a screenshot that changed after it was captured.

## Use it with Peanut Gallery

Loupe knows what is generally wrong with interfaces. [Peanut Gallery](https://github.com/stevekinney/peanut-gallery) knows what your project agreed to build. When both are installed, the agent captures once with Loupe and hands the record to Peanut Gallery, which maps it to your design rows and runs its own independent review in place of Loupe's reviewer.
