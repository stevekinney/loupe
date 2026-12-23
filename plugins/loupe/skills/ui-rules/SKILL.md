---
name: ui-rules
user-invocable: false
description: Use while designing, writing, or editing user-interface code, styles, or interface copy in a web project, such as components, pages, forms, dialogs, tables, and CSS. Has you read the project's existing design and plan the screen before coding, then read only the reference cards for the areas being touched. Each rule gives the defect, its fix, and one check with an exact pass condition.
---

# Interface rules

This skill holds 301 rules for interface work, one per known defect, grouped into reference cards by area. Each rule says why the defect fails, what the fix does, and how to check for it, with a pass condition you can measure or a question a reviewer can answer.

## Precedence

- **The person's instructions** win over everything here.
- **The project override file** comes next: `ui.rules.md` at the repository root, when it exists. It may change taste values (type scale, radii, casing, motion timing, spacing steps) and record accepted debt, each entry with a reason. Read it before the cards.
- **These cards** apply to everything the override file doesn't address.
- **Accessibility floors never yield to taste**: contrast ratios, target sizes, visible focus, accessible names, and keyboard operation stay as the cards state them, whatever an override says.

## Design first

A screen can break none of these rules and still be badly designed. For a new screen or component, a changed layout, or a restyle, read [Design before you build](references/design.md) before writing code, and do what it says:

- Read what the project already decided: its tokens, its components, and the two existing screens closest to this one.
- Write the brief: the job, the one primary action, the content with its real extremes, every state the screen can be in, and the widths.
- Capture the first rough version as soon as it renders and look at it. Fix hierarchy, grouping and width before adding detail.

Skip the card for a change that moves nothing a person would see as design, such as a copy fix or a corrected value.

## How to use it

Before editing, list the areas the change touches and read only those cards from the table below. A form change reads Forms, Form mechanics, and Microcopy, not all twenty-five.

While writing, apply the fix for every rule in those cards that the change could break. Take the earliest fix that works: delete the thing, use the platform's own element, reuse an existing component or token, correct the value, and only then add new code.

Before saying the work is done, load the `ui-verify` skill. It captures every page and state the change touched, has you judge each capture, and sends the captures to a reviewer who hasn't seen your work. The rule checks below are part of that, not a replacement for it. Check the rules you touched, using each rule's tier:

| Tier                 | How to run it                                                                                         |
| :------------------- | :---------------------------------------------------------------------------------------------------- |
| Source pattern       | Search the changed files for the pattern the check names                                              |
| Rendered measurement | Pass the card's area to `ui-verify` capture as `--category`; its probe measures the rendered page         |
| Accessibility engine | Run axe-core with the rule the check names                                                            |
| Scripted interaction | The same `--category` run drives the page with keyboard, pointer, network, or clock, then asserts      |
| Human judgment       | Look at the rendered screen and answer the reviewer's question with yes or no                         |

An area's key for `--category` is its card's file name without `.md`, such as `forms` or `focus`. A rule with no probe is one you check by hand as its card describes.

Report each touched rule by its ID with one of three results: passed, failed, or not verified. A check that could not run is not verified, never passed. Judge from the rendered screen, not from reading the code.

## How to build a pattern

These cards say what must be true of the result. They don't teach how to build a dialog, a combobox or a scroll effect with current browser features. When the session has the `modern-web-guidance` skill from Chrome's Modern Web Guidance, use it for that: the element or API to reach for, its browser support, and its fallback. Where one of its guides and a rule here disagree about the result, the rule here applies, and the project override file can change it.

## Cards

| Card | Rules | Covers |
| :-- | --: | :-- |
| [Overflow and clipping](references/overflow.md) | 15 | Content that escapes, gets cut off, or pushes its neighbors around. |
| [Alignment and spacing](references/alignment.md) | 17 | Edges, gaps, and rhythm that drift because nothing shared a system. |
| [Typography](references/type.md) | 13 | Text that is harder to read than it needs to be. |
| [Color and contrast](references/color.md) | 12 | Color that hides information or carries it alone. |
| [Forms](references/forms.md) | 12 | Inputs that make people guess, retype, or fail. |
| [Buttons and controls](references/controls.md) | 11 | Actions that are hard to find, hit, or trust. |
| [Feedback and states](references/feedback.md) | 12 | Empty, loading, saving, and error moments left unhandled. |
| [Navigation and layout](references/navigation.md) | 17 | Wayfinding and page chrome that get in the way. |
| [Tables and data](references/data.md) | 15 | Numbers, dates, and charts that mislead or slow reading. |
| [Anti-patterns](references/patterns.md) | 10 | Designs that work against the person using them. |
| [Modals and overlays](references/modals.md) | 10 | Layers that trap people, cover things, or throw away their work. |
| [Accessibility](references/a11y.md) | 12 | Interfaces that only work for people who see, point, and move like the designer. |
| [Touch and mobile](references/touch.md) | 11 | Desktop assumptions that fall apart on a phone. |
| [Internationalization](references/i18n.md) | 11 | Text, names, and numbers that only work in one language or country. |
| [Images and media](references/media.md) | 10 | Pictures, video, and icons that crop, blur, blare, or clash. |
| [Microcopy](references/copy.md) | 16 | Words in the interface that confuse, blame, or say nothing. |
| [Keyboard and focus](references/focus.md) | 12 | Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. |
| [Form mechanics](references/formmech.md) | 12 | Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. |
| [State and timing](references/async.md) | 10 | Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. |
| [Data integrity](references/values.md) | 10 | Numbers that are formatted, sorted, or masked into something untrue. |
| [Zoom and display settings](references/display.md) | 12 | Layouts that break when people zoom, enlarge text, or turn on high contrast. |
| [Layers and scrolling](references/layers.md) | 11 | Stacking, sticking, and scrolling that behave differently from what anyone intended. |
| [Rich inputs](references/rich.md) | 10 | Uploads, pickers, and specialty fields that make simple input slow or impossible. |
| [Search and lists](references/search.md) | 10 | Finding, filtering, and acting on many items at once. |
| [Prompts and notifications](references/prompts.md) | 10 | Interruptions that ask at the wrong time, nag, or never go away. |

## The override file

Both command-line tools read one optional fenced `loupe` block in `ui.rules.md`. Use JSON for the numeric type scale and explain the choices in prose. Other fields, unsupported rules and invalid ranges stop the run. A single UI-024 declaration in the exact Values format below also sets the type hierarchy budget. The JSON value takes precedence when both are present. Examples in code fences, accepted debt and other prose cannot change a measurement. Undeclared values use the catalog defaults.

```loupe
{
  "UI-022": { "minimum": 1.4, "maximum": 1.6, "largeMinimum": 1.4, "largeFrom": 18 },
  "UI-024": { "maximumPairs": 6 }
}
```

`largeFrom` is the inclusive font size in CSS pixels for `largeMinimum`. The upper bound applies to both sizes. `maximumPairs` counts distinct visible size and weight combinations within each measured region.

A project that wants different taste values or has accepted debt adds `ui.rules.md` at its root:

```markdown
# Interface rule overrides

## Values

- Body text: 16px, line height 1.5
- Radii: 4px controls, 8px cards
- Casing: sentence case for buttons and headings
- UI-024, type hierarchy: at most 11 distinct font-size and font-weight pairs on a page, not 6.

## Accepted debt

- UI-118 in the legacy billing pages: replaced in the billing redesign; reviewed when that ships
```

Each accepted-debt entry names the rule ID, where the exception applies, and when it will be reviewed.
