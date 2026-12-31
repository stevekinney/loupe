# Using Loupe

Loupe changes how a coding agent does interface work. Most of it happens without you asking. This page says what to expect, the few things you can ask for, and how to read what comes back. For how the pieces work inside, read [How Loupe works](how-it-works.md).

## What happens on its own

Once Loupe is installed, you ask for interface work the way you always have. The agent does the rest:

- **When you ask it to build or change a screen**, it loads the `ui-rules` skill. For a new screen or a layout change, it first reads your project's tokens, components and the two nearest existing screens, and writes a short brief: the job, the one primary action, the content at its extremes, every state, and the widths. Then it reads the rule cards for the areas it is touching.
- **Before it tells you the work is done**, it loads the `ui-verify` skill. It screenshots every page and state, runs the browser checks, writes a verdict for each screenshot, and sends them to a reviewer that hasn't seen the work. It fixes what turns up and captures again.
- **When it reports**, it tells you what it captured, what it fixed, what is left, and what it could not verify. It ends with [the report line](#the-report-line).

You don't invoke `ui-rules`. It is hidden from the slash menu because it is guidance the agent follows, not a command.

## What you can ask for

There is one command, and you can also just say what you want.

| You want | Type or say |
| :-- | :-- |
| The current interface work checked before you look at it | `/loupe:ui-verify` |
| An existing page reviewed, whether or not the agent built it | `/loupe:ui-verify http://localhost:3000/settings` |
| Every width from 320 to 1920 px, in light and dark | `/loupe:ui-verify full` |
| Only the measurements for a page, with no screenshots or review | "Probe http://localhost:3000/settings against the forms and focus rules" |
| A blunt first impression of finished pages | "Give these captures a first look" |
| A design critique of screenshots you already have | "Have ui-reviewer look at these captures" |
| A screen that looks wrong fixed | Say what you see, with your browser width and a screenshot if you can |

In Codex, ask in words: "verify this interface work with Loupe". Codex has no bundled reviewer agent, so the session runs the same review as a fresh read-only role.

The agent picks the reviewer's model and effort, and the review uses whatever that session is signed in with, normally your Claude or ChatGPT subscription. To settle it yourself, say so: "have Opus at high effort take the first look".

Your own settings can overrule that choice. In Claude Code, `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` with `CLAUDE_CODE_SUBAGENT_MODEL` puts every subagent on one model. In Codex, if `~/.codex/config.toml` gives the `default` agent type a `config_file` that fixes a model, that model wins over the one the agent picks, and nothing says so. A type of its own with no `config_file` leaves the choice to the agent:

```toml
[agents.loupe_reviewer]
description = "Runs one of Loupe's read-only reviews on the model and effort the caller names."
```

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

## The report line

Loupe keeps a record of each review: which reviewer ran, the images it opened, when it finished, and what the project's interface files held at that moment. An agent that followed `ui-verify` ends its message with one line from that record:

```text
Loupe r-41c7: settings at 375 and 1280 px, reviewed 14:02, after the last change. 6 findings.
```

A script writes the line, not the agent, so it says the same thing whether the news is good or bad.

| The line says | What it means |
| :-- | :-- |
| `after the last change` | At least one capture the reviewer opened was made after the last edit to an interface file the session changed, and none of those files has changed since |
| `Changed since:` and file names | Those files were edited after the review, so nobody has reviewed them as they are |
| `all made before the last change` | The reviewer looked at captures older than the last edit |
| `but the reviewer opened no image` | A reviewer ran and never looked at a capture |
| Neither `after` nor `before` | Loupe could not put the captures and the edits in order. It knows of no interface file the session changed; a changed file was deleted or renamed, which leaves no time to compare; the host's record does not name the images, or none of them can be found; nothing recorded where the session began; or the starting record of the session that ran the review is gone |
| `(relayed)` after the id | The agent saved the reviewer's answer itself, because no hook reported the reviewer to Loupe |
| `No review on record.` | Nothing was saved for this checkout |

`Not reviewed by Loupe:` and a reason are the agent's own words for a hand-off with no review. A message about interface work that ends with neither that nor a line from the record was not checked with Loupe.

The line counts interface files by content, not by which tool wrote them. An edit made by a shell command counts like any other. A file is the session's when it differs from the last commit, or when a commit made in this checkout during the session touched it. Tests, stories, fixtures and generated files are left out, and so is a file that came in by a pull, a merge or a change of branch.

Which came first, a capture or an edit, goes by the time each file was last written. Two things follow. Putting a file back with a tool that writes it again, as `git stash` and then `git stash pop` do, makes it newer than the captures, and the line then says `all made before the last change` until there is a new capture. And a copy that keeps the original's time, as `cp -p` makes, looks as old as the original.

`ui-verify handoff` prints the line for the checkout you are in. It reports the newest review that covers the files as they are now, and the newest of all when none does, so a later reviewer that opened no image or was shown an old capture does not replace one that saw the work. It looks back through the reviews of the session that asks and of the last three sessions that had a reviewer in the checkout. The hold is not bound that way: it lets a stop through on any review that covers the files.

Reviews are saved by the hooks described next. Without them the agent saves the reviewer's answer itself with `ui-verify review --import`, naming each image the reviewer opened with `--image`, and the line says `(relayed)`. Loupe then has no record of where the session began until that first review is saved, so it cannot tell which committed edits are the session's. That first line never says `after the last change`. It still says `all made before the last change` when every capture is older than a file that is not yet committed. Later reviews in the same session are measured from the first.

## Hold unreviewed work

The record also shows which hand-offs had no review at all. Loupe's hold acts on that. It is one command that your host's hooks run:

- **Everywhere**, it saves a review when a Loupe reviewer finishes, and logs each time an agent stops with changed interface files, reviewed or not. It says nothing and changes nothing.
- **In a project you list as live**, it also refuses the stop, once, when no reviewer has seen the changed files. The agent is told which files, and to capture the pages and have the first look review them. If it changes files after that review it is held once more, told that this is the last time, and then let through whatever it does.
- **Publishing a page file** from a live project with Claude's artifact tools is refused on the same terms when the page changed after the newest review. A page sent as text has no file to compare with a review, so it is only counted.

Nothing runs until you add it. First, install the launcher. It finds the newest installed Loupe and runs its hold, so the hook entries stay the same when Loupe updates:

```bash
mkdir -p ~/.local/bin && cp "<Loupe plugin root>/scripts/loupe-hold.sh" ~/.local/bin/loupe-hold && chmod +x ~/.local/bin/loupe-hold
```

Next, add the hook entries. For Claude Code they go under `hooks` in `~/.claude/settings.json`, beside any you already have. Write your own home folder in place of `/Users/you`:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host claude", "timeout": 10 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host claude", "timeout": 10 }] }
    ],
    "SubagentStop": [
      {
        "matcher": "^loupe:(first-look|ui-reviewer)$",
        "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host claude", "timeout": 10 }]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "^mcp__claude-artifacts__(publish_files|publish_version|edit_version)$",
        "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host claude", "timeout": 10 }]
      }
    ]
  }
}
```

For Codex they go in `~/.codex/hooks.json`, and Codex asks you to review new hooks before it runs them:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host codex", "timeout": 10 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host codex", "timeout": 10 }] }
    ],
    "SubagentStop": [
      { "hooks": [{ "type": "command", "command": "/Users/you/.local/bin/loupe-hold --host codex", "timeout": 10 }] }
    ]
  }
}
```

Then, to have the hold send agents back in a project, list its main checkout in `~/.loupe/config.json`. A linked worktree counts as its project:

```json
{
  "live": ["/Users/you/Developer/demo-app"]
}
```

The same file can replace the patterns that say which files are interface files, under `interfaceFiles` with an `include` and an `exclude` list. `ui-verify hold --check-settings` prints every entry and exits 1 when one is unusable. `ui-verify hold --summary` prints what the log holds: how many stops had changed interface files, how many were reviewed, how many were held or would have been, how many left committed interface work on another branch, and how long the hold took.

The hold is built so that its failures cost you nothing:

- **It fails open**: if it crashes, finds no Loupe, takes longer than nine seconds, or answers with anything but one line in braces, the launcher prints `{}` and the agent stops as usual.
- **It holds a hand-off at most twice**, and never twice for the same state of the files.
- **It never holds a subagent**, a session it has no starting record for, or a stop while a Loupe reviewer is still running.
- **It is off** as soon as you remove its entries, and silent as soon as you take a project out of `live`.

It also has limits worth knowing:

- It looks at the checkout the agent is in when it stops. In a checkout the session did not start in, such as a worktree made partway through, what the agent did before its first stop there is not counted. Files the agent edits in another checkout by their full path are not counted.
- It looks at the files as they are in the folder. Work the agent committed on a branch and then left by changing branch is not held. The log counts each such stop, so you can see how often it happens.
- It reads only this checkout's own commits. Work committed in another checkout and brought into this one by a merge or a pull is not counted.
- What git wrote by itself is not the agent's work. Files that a merge, a pull or a rebase brought in are not counted. A cherry-pick, an applied patch and a squash merge are counted as the agent's work, because the agent chose to bring that work in.
- While a merge, a cherry-pick, a revert or a rebase is stopped partway, a file is left out only when it is exactly as the incoming commit has it. So a file that both sides changed counts until the operation is committed, and a stop in the middle of a conflict can be held once. Until it is committed, a merge of several branches at once counts what every branch but the first brought in, and a merge whose sides start from two commits, or from none, counts all it brought in.
- What the agent settles or stages where a rebase stopped counts once the rebase is continued, with the rest of the commit made then. A rebase run with `--apply` is the exception: it does not record which commit was made that way, so that work is not counted.
- A file git was ignoring when the session began, and stopped ignoring during it, counts as new. Edits inside a submodule are not counted.
- A session that was already open when you added the hooks gets its starting record at its next stop, so what it changed before that is not counted.
- Two sessions in one checkout share its files. A review by either covers a file for both when the newest capture the reviewer opened was made after the file was last written.
- Codex gives every subagent the same type, so Loupe knows a reviewer by its task name, `loupe_first_look` or `loupe_ui_reviewer`. A subagent with another name is saved only when its message or a command of its own names the role file and it opened an image. A reviewer started any other way is not saved, and the agent imports its answer.
- A Codex reviewer opens images from a script. The script counts when the host's record shows it was given at least one image, and it then counts for every image it names, including one that failed to open beside the others. A `view_image` call made directly, outside a script, always counts.
- Codex does not say whether a subagent is still running when the session stops, so a stop during a review can be held once by mistake.

Everything the hold keeps is in `~/.loupe`: the settings, one small file for each session, the reviews with a copy of each image they opened, and the log. An image copy is deleted once it is thirty days old and a later review is saved. The written record of each review is kept.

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

## Save design feedback

Set `corpus` in Loupe’s user configuration (`~/.loupe/config.json` by default) to the absolute path of the existing private corpus. When you give an agent a design correction, it can save each distinct concern to that corpus before it edits the screen.

```bash
node "<Loupe plugin root>/scripts/ui-verify.mjs" feedback --help
```

For Codex browser comments, agents can save a clean viewport from the existing tab alongside the original annotation before making edits. The viewport is what the blind reviewer sees. Loupe preserves the annotation for grading and records any gap when the original state has changed. [Browser comment intake](../plugins/loupe/skills/ui-verify/references/capture.md#save-a-browser-comment)

The command reads one concern as JSON on standard input. The agent can link a Loupe capture cell and saved reviews, attach an original screenshot, or record a gap when evidence is unavailable. It prints the case ID for the handoff. A case with a Loupe capture can be replayed through the reviewer tooling.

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

Loupe knows what is generally wrong with interfaces. [Peanut Gallery](https://github.com/stevekinney/peanut-gallery) knows what your project agreed to build. When both are installed, the agent captures once with Loupe and hands the record to Peanut Gallery, which maps it to your design rows. Loupe's reviewers still look at the screens, because Peanut Gallery has none that does.

## Backfill earlier design feedback

From a Loupe checkout, run `bun src/review/harvest.ts --since YYYY-MM-DD --plan harvest-YYYY-MM-DD`. The command uses local Claude Code and Codex history, Loupe’s review records, and the existing private corpus configuration. It requires ripgrep on the path. It writes a preview under `results/` in the private corpus. The scan proposes feedback from wording and keeps available owner images in the private corpus cache. Read the candidates before importing them. Browser comments in one turn are reviewed individually.

In the private plan, mark a candidate’s `decision` as `include` or `exclude`. Optionally supply `words` as an exact excerpt and `defect` as a short description. Run `bun src/review/harvest.ts --apply --plan harvest-YYYY-MM-DD` to import the included cases. Existing cases and earlier imports are checked again before writing. An exact attachment match or a capture explicitly named in the feedback can identify earlier review evidence. Cases without a unique verified capture are saved with a reason and stay out of reviewer scoring. Owner screenshots keep their own provenance, including the reported URL, viewport, and target for browser comments. Browser annotations and resizing change the image bytes. An annotated viewport can independently locate the feedback and is kept out of the blind reviewer input. A review in another checkout of the same thread is eligible when the feedback explicitly names its capture path or its attachment matches the saved image bytes.
