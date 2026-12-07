---
name: ui-probe
description: Run loupe's browser checks against a page and report every rule as fail, pass, not applicable, or not verified. Use when asked to probe, measure, or verify a rendered page or component against the interface rules.
disable-model-invocation: true
---

# Probe a page

`ui-probe` loads a page in a headless browser and runs the rules whose checks are rendered measurements or scripted interactions: overflow, alignment, focus, keyboard, dialogs, forms, async states, and the rest. Each rule reports one of four results:

- **fail**: the check ran and a measured value broke the pass condition. The detail names the element, the value, and the limit.
- **pass**: the check ran and every value met the pass condition.
- **not-applicable**: the page has nothing the rule applies to.
- **not-verified**: the check could not run here. This is never a pass.

## Run it

The page must be reachable from this machine: a running dev server, a preview URL, or a `file://` URL. The project needs Playwright installed. If it doesn't have it, the script says how to add it.

Resolve the installed Loupe plugin root before running the script. Claude Code exposes it as `${CLAUDE_PLUGIN_ROOT}`. In Codex, use the absolute path of this loaded skill and go up two directories from its skill directory. For a Git marketplace install, `codex plugin list --marketplace stevekinney --json` reports the installed version for `loupe@stevekinney`. Its package is at `${CODEX_HOME:-$HOME/.codex}/plugins/cache/stevekinney/loupe/<version>`. During local development, use the checkout path `plugins/loupe`. The script is always the copy under that root.

```bash
node "<Loupe plugin root>/scripts/ui-probe.mjs" --url http://localhost:3000/settings --category forms,formmech,focus
```

Useful options:

- `--rules UI-101,UI-142` runs specific rules; `--category forms,focus` runs whole areas. With neither, every rule runs, which takes a few minutes.
- `--scope "main form"` limits the checks to one region of the page.
- `--ready '[data-state="ready"]'` waits for a state-specific visible element before probing. Use it for hydrated pages and required interaction states.
- `--width 375 --height 812` sets the viewport; several rules also resize it themselves.
- `--json` prints machine-readable results; `--list` prints every rule the script can check.

Pick the categories from the areas the change touched, the same way the `ui-rules` skill picks reference cards.

## Report the results

Exit code 0 means nothing failed and everything ran, 1 means at least one rule failed, and 2 means the script couldn't run or some rules were not verified. Report failures with their rule ID and detail, fix them, and run the same command again. List not-verified rules as not verified, with the reason the script gave, and never fold them into a pass.

These checks cover what a browser can measure. Rules that need a source search, an accessibility engine, or a person's judgment are in the `ui-rules` cards and are not checked here.
