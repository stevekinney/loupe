# Loupe

<img src="./plugins/loupe/assets/icon.png" width="96" height="96" alt="Loupe icon">

Loupe is a Claude Code and Codex plugin that helps coding agents build interfaces without the defects people keep sending back: text that overflows its box, focus that gets lost when a dialog closes, contrast that fails in dark mode, errors that blame the person, numbers that sort as strings. Its catalog groups known UI defects by area. Each one comes with why it fails, the fix, and one check with an exact pass condition. [The catalog](CATALOG.md) shows every one of them on a single page, each with a picture of the defect beside its fix.

Avoiding defects is half of it. Loupe also has the agent design before it builds, capture what it built in every state, and hand those captures to a reviewer that hasn't seen the work, so the mistakes are found before you look.

## How a change goes through Loupe

- **Design**: the agent reads the project's tokens, components and nearest existing screens, then writes a short brief naming the primary action and every state.
- **Build**: it reads the rule cards for the areas it is touching and looks at the rendered screen as it goes.
- **Capture**: `ui-verify` screenshots every page and state, including the ones that need a click or a keypress to reach, and runs the browser checks.
- **Judge**: the agent writes a verdict for each capture, in a fixed order, before comparing it with anything.
- **Review**: a read-only reviewer in a fresh context judges the same captures for defects and for design, and the agent fixes what it finds.
- **Report**: the agent tells you what the evidence shows and lists everything that was not verified. Its last line comes from Loupe's own record of the review, and says whether anything changed afterwards.

## Install

Register the [Steve Kinney marketplace](https://github.com/stevekinney/agent-plugins) once for each host. Run the project-scoped command from the project that will use Loupe. If you already installed `loupe@lostgradient`, follow the [migration guide](https://github.com/stevekinney/agent-plugins#move-an-existing-installation).

### Claude Code

```sh
claude plugin marketplace add 'stevekinney/agent-plugins#main'
claude plugin install loupe@stevekinney --scope project
```

### Codex

```sh
codex plugin marketplace add stevekinney/agent-plugins --ref main
codex plugin add loupe@stevekinney
```

Start a fresh session. Both hosts load the same skills and browser tools. Claude Code can call the bundled `loupe:ui-reviewer` agent. Codex follows the same review contract in a fresh read-only role using `ui-verify`.

## What Loupe looks for

The catalog has 25 areas, grouped here into eight. [CATALOG.md](CATALOG.md) has every rule in each area, with why it fails, the fix, and a picture of the defect beside the fixed version.

| Area | Examples |
| :-- | :-- |
| Layout, layers and zoom | Long strings break out of their container, icons sit off the text's center line, a dropdown trapped under the sticky header, a fixed-height header at 200% zoom |
| Type, color and media | Lines that run far too long, status shown by color alone, a crop that cuts off the face, dark mode by inverting everything |
| Forms and inputs | Placeholders as the only labels, a helper button that submits the form, a size limit revealed after the upload |
| Controls, feedback and timing | Mystery-meat icon buttons, a spinner with no context, an old search result overwrites the new one |
| Navigation, overlays, focus and prompts | No sign of where you are, a modal with no way out, closing a dialog drops focus on the floor, a permission prompt on page load |
| Data, search and lists | Numbers sorted like words, a percentage with no base, filters that vanish when you press Back |
| Accessibility, touch and languages | Icon buttons with no names, the keyboard covers the field you're typing in, tabs sized for English break in German |
| Copy and anti-patterns | Errors that blame the person, a button that doesn't say what happens, confirmshaming, a buried cancel path |

The pictures come from `fixtures/specimens.html`, which you can open from a checkout to try the specimens that respond to hover, focus or typing. Beyond the catalog, the [design card](plugins/loupe/skills/ui-rules/references/design.md) covers what makes a screen well designed and not only free of defects.

## The pieces

Loupe is two skills, two reviewer agents and three scripts. Almost all of it runs without you asking.

| Piece | What it does | Who starts it |
| :-- | :-- | :-- |
| `ui-rules` skill | Has the agent design the screen first, then follow the rule cards for the areas it is touching | The agent, whenever it designs, writes or edits interface code, styles or copy |
| `ui-verify` skill | Captures every page and state, runs the browser checks, has the agent judge each capture, gets a fresh review, and reports | The agent, before it calls interface work done or when you say something looks wrong. You can also type `/loupe:ui-verify` |
| `first-look` agent | Looks at each finished page on its own, as an owner opening it for the first time, and says what looks wrong | The agent, from `ui-verify`, before the detailed review |
| `ui-reviewer` agent | Judges the captures for defects and for design in a fresh context, read-only | The agent, from `ui-verify` |
| `ui-verify.mjs` script | Takes the screenshots, runs the steps and checks, and keeps the record | The agent, from `ui-verify`. You can run it yourself or in CI |
| `ui-probe.mjs` script | Measures one page against the rules, with no screenshots | The agent, when you ask for measurements only. You can run it yourself |
| `ui-hold.mjs` script | Saves each review as its reviewer finishes and logs every hand-off of interface work. In a project you list, it sends the agent back once when no reviewer has seen its changes | Your host's hooks, and only after you add them |

The one thing you might type is `/loupe:ui-verify`:

- `/loupe:ui-verify` checks the interface work in the current session.
- `/loupe:ui-verify http://localhost:3000/settings` reviews that page as it is, whether or not the agent built it.
- `/loupe:ui-verify full` captures every width in light and dark.

[Using Loupe](docs/using-loupe.md) covers what to expect, what to ask for, how to read a report and its last line, how to turn on the hold, and how to adapt Loupe to a project. [How Loupe works](docs/how-it-works.md) covers each moving piece, how far the checks and the reviewer are proven, the repository layout, and development.

## Adapting it to a project

Add `ui.rules.md` at the repository root to change taste values (type scale, radii, casing, motion timing) or to record accepted debt with a reason. Accessibility floors such as contrast ratios, target sizes, and visible focus don't yield to overrides. [Using Loupe](docs/using-loupe.md#adapt-it-to-your-project) shows the format.

## Use Loupe with Peanut Gallery

Loupe owns the generic UI Defect Catalog and the browser checks for its rules. [Peanut Gallery](https://github.com/stevekinney/peanut-gallery) owns the project's agreed design rows, required evidence and delivery review. Capture once with Loupe, then give Peanut Gallery the original record and screenshots. Use `ui-verify check --record <folder> --revision <full-candidate-sha>` to check capture hashes and the recorded revision. Peanut Gallery maps the applicable observations to its design rows and leads the delivery review when both plugins are in use. The reviewers that look at the screens are Loupe's.

## Use Loupe with Chrome's Modern Web Guidance

Loupe says what must be true of a finished screen and checks it. It doesn't teach how to build a dialog, a combobox or a scroll effect with current browser features. Chrome's Modern Web Guidance does: its `modern-web-guidance` skill looks up a guide for a pattern, with browser support and a fallback. The two fit together, so install it beside Loupe if you want both. When that skill is in the session, `ui-rules` tells the agent to use it for how to build a pattern, and Loupe's rules still decide whether the result is right.

## License

MIT
