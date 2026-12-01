// src/cli/ui-probe.ts
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
// src/catalog/defects.json
var defects_default = [
  {
    id: "UI-001",
    category: "overflow",
    title: "Long strings break out of their container",
    why: "An unbroken email address has no place to wrap, so it spills past the card edge.",
    fix: "overflow-wrap: anywhere lets long tokens break inside the box.",
    detection: {
      tier: "dom",
      check: "At 320px and 375px viewports, fill every card and table cell with a 40-character unbroken string (an email address or URL) and read scrollWidth and clientWidth for each container. Also read document.documentElement.scrollWidth.",
      threshold: "scrollWidth <= clientWidth + 1 for every card and table cell, and document.documentElement.scrollWidth <= window.innerWidth, at 320px and 375px (1px absorbs sub-pixel rounding).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag overflow-wrap: normal on text containers)"
      ]
    }
  },
  {
    id: "UI-002",
    category: "overflow",
    title: "Fixed-width buttons clip their labels",
    why: "A hard-coded width fits the label in the mockup and nothing else: longer copy, translations, or bigger text.",
    fix: "Size buttons with padding and let the label set the width.",
    detection: {
      tier: "dom",
      check: "Set a 30-character label on each button and set the root font size to 200% (WCAG 1.4.4 Resize Text). For each button, compare the label text range rect with the button rect and its scrollWidth with its clientWidth.",
      threshold: "For every button, scrollWidth <= clientWidth + 1 and the label's Range.getBoundingClientRect() lies fully inside the button's getBoundingClientRect() at 200% text size.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (ban fixed px width on button selectors)"
      ]
    }
  },
  {
    id: "UI-003",
    category: "overflow",
    title: "Hard clipping hides the part that matters",
    why: "overflow: hidden alone cuts text mid-letter, and here it hides the only part that tells the files apart.",
    fix: "Truncate in the middle with an ellipsis so the distinguishing end stays visible, and keep the full name in a tooltip.",
    detection: {
      tier: "dom",
      check: "Seed a list with filenames that share a long prefix and differ only in their final characters (including the extension). For every element where scrollWidth > clientWidth, measure the Range rect of the differing suffix against the element's rect, and check a full-text fallback exists.",
      threshold: "For every truncated element, the differing suffix's Range rect lies fully inside the element's rect (so the tail is not the clipped part), and the full text is exposed via a title attribute or equivalent accessible name.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-004",
    category: "overflow",
    title: "A fixed height slices through a line",
    why: "The card height isn't a multiple of the line height, so the third line is cut in half.",
    fix: "Clamp to whole lines and give people a way to read the rest.",
    detection: {
      tier: "dom",
      check: "Set the root font size to 200% (WCAG 1.4.4) and, for every text container with a non-auto computed height and overflow other than visible, compare scrollHeight with clientHeight. For line-clamped containers, check clientHeight is a whole multiple of the computed line height.",
      threshold: "scrollHeight <= clientHeight + 1 for every non-clamped text container, and for clamped containers |clientHeight - N * lineHeight| <= 1px where N is the clamp count.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag fixed height on text containers)"
      ]
    }
  },
  {
    id: "UI-005",
    category: "overflow",
    title: "A 100vw element makes the page scroll sideways",
    why: "100vw counts the scrollbar and ignores the parent's padding, so the banner pokes past the page and a horizontal scrollbar appears.",
    fix: "width: 100% (or no width at all) respects the container.",
    detection: {
      tier: "dom",
      check: "Load each page at a 375px viewport and compare document.documentElement.scrollWidth with window.innerWidth. As a pre-filter, grep stylesheets for the literal 100vw used as a width.",
      threshold: "document.documentElement.scrollWidth <= window.innerWidth at 375px (and 320px), with no horizontal scrollbar.",
      question: null,
      alternatives: [
        'stylelint: declaration-property-value-disallowed-list ({"width": ["/100vw/"]})'
      ]
    }
  },
  {
    id: "UI-006",
    category: "overflow",
    title: "Menus clipped by their container",
    why: "The card's overflow: hidden cuts the open menu off at the card's edge.",
    fix: "Render menus in the top layer (a popover or a dialog) so no ancestor can clip them.",
    detection: {
      tier: "behavior",
      check: "Open the menu from the last row of a scroll container and from an overflow: hidden card, then sample the menu's four corners (inset 1px) and center with document.elementFromPoint. Also compare the menu's bounding box with the viewport.",
      threshold: "Every sampled point resolves to the menu or one of its descendants, and the menu's getBoundingClientRect() lies inside 0..innerWidth and 0..innerHeight.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag overflow: hidden on containers that host menus)"
      ]
    }
  },
  {
    id: "UI-007",
    category: "overflow",
    title: "A count bursts out of a round badge",
    why: "A circle sized for one digit can't hold four.",
    fix: "Use a pill with a minimum width and cap large counts.",
    detection: {
      tier: "dom",
      check: "Render the badge with the values 1, 99, 100 and 12345. For each, compare the text Range rect with the badge rect, and the badge scrollWidth with its clientWidth.",
      threshold: "For every value, the text Range rect lies inside the badge's rect, scrollWidth <= clientWidth + 1, and the badge's width >= its height.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-008",
    category: "overflow",
    title: "Tooltips run off the edge of the screen",
    why: "Centered on a trigger near the edge, the tooltip gets cut off by the viewport.",
    fix: "Flip or shift the tooltip so it stays inside the viewport.",
    detection: {
      tier: "behavior",
      check: "At 320x568, place a trigger at each of the four viewport edges, then hover or focus it and read the tooltip's bounding box. Repeat for every tooltip trigger on the page.",
      threshold: "Tooltip rect: left >= 0, top >= 0, right <= window.innerWidth and bottom <= window.innerHeight for every trigger position.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-009",
    category: "overflow",
    title: "A code block widens the whole card",
    why: "A long command in a pre with no overflow handling stretches past its card.",
    fix: "Give code its own scroll container with overflow-x: auto.",
    detection: {
      tier: "dom",
      check: "At a 375px viewport, put a 200-character unbroken line in the code block and read the page, card and block metrics. Assert the block scrolls internally.",
      threshold: "document.documentElement.scrollWidth <= window.innerWidth, the card's scrollWidth <= its clientWidth + 1, and the pre's computed overflow-x is auto or scroll with scrollWidth > clientWidth.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-allowed-list (require overflow-x: auto or scroll on pre)"
      ]
    }
  },
  {
    id: "UI-010",
    category: "overflow",
    title: "A flex item refuses to shrink",
    why: "Flex items default to min-width: auto, so a long filename shoves the button out of the row.",
    fix: "min-width: 0 on the text lets it shrink and truncate.",
    detection: {
      tier: "dom",
      check: "Feed a 120-character unbroken title into each flex row and read the row's and the sibling controls' rects. Assert nothing is pushed outside the row.",
      threshold: "Every sibling control's right edge <= the row container's right edge (+1px), and the row's scrollWidth <= clientWidth + 1.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-011",
    category: "alignment",
    title: "Icons sit off the text's center line",
    why: "An inline icon on the text baseline floats above the text's visual center, and nudging each one by hand never matches.",
    fix: "inline-flex with align-items: center lines icon and text up.",
    detection: {
      tier: "dom",
      check: "For each icon-plus-text pair, compare the vertical center of the icon's bounding rect with the vertical center of the text's Range rect.",
      threshold: "|iconCenterY - textCenterY| <= 1px for every pair.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-012",
    category: "alignment",
    title: "Siblings with inconsistent padding",
    why: "Each item was styled on its own, so the text starts at a different edge in each one.",
    fix: "One padding value for every item in the list.",
    detection: {
      tier: "dom",
      check: "For each list, collect the computed padding-top, padding-right, padding-bottom and padding-left of every item and count the distinct tuples.",
      threshold: "Exactly 1 distinct padding tuple per list of sibling items.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-013",
    category: "alignment",
    title: "Labels and fields on ragged edges",
    why: "Each input starts wherever its label happens to end.",
    fix: "Put the labels in a shared column, or stack them above the fields.",
    detection: {
      tier: "dom",
      check: "For each form, read getBoundingClientRect().left of every input, select and textarea, at 375px and 1280px.",
      threshold: "Max minus min left edge <= 1px across all fields in a form (1px for sub-pixel rounding).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-014",
    category: "alignment",
    title: "Button labels sag below center",
    why: "Uneven top and bottom padding, added to compensate for one font's metrics, leaves the label sitting low.",
    fix: "Symmetric padding and a set line height center the label in any font.",
    detection: {
      tier: "dom",
      check: "Wait for document.fonts.ready so the production font is applied, then compare each button's computed padding-top and padding-bottom, and the vertical center of its label Range rect with the button's center.",
      threshold: "padding-top == padding-bottom, and |labelCenterY - buttonCenterY| <= 1px, with the production font loaded.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-015",
    category: "alignment",
    title: "Uneven gaps between stacked items",
    why: "Margins set item by item come out unequal, and in normal flow they collapse, so the spacing drifts.",
    fix: "Let the parent own spacing with gap.",
    detection: {
      tier: "dom",
      check: "For each stacked list, compute the gaps between consecutive sibling bounding boxes. As a pre-filter, grep stylesheets for margin rules on list children.",
      threshold: "Max gap minus min gap <= 1px within each list (1px for sub-pixel rounding).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-016",
    category: "alignment",
    title: "Cards of uneven height with drifting buttons",
    why: "Content length sets each card's height, so the actions land at different heights.",
    fix: "Stretch cards to the row and push actions to the bottom with margin-top: auto.",
    detection: {
      tier: "dom",
      check: "Render a row with one card holding 3 lines of text and another holding 30, then read each card's rect and its action button's rect.",
      threshold: "All cards in the row have equal height within 1px, and all action buttons share the same getBoundingClientRect().bottom within 1px.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-017",
    category: "alignment",
    title: "One orphan stranded in the last row",
    why: "Four items in a three-column grid leave one tile alone on its own row.",
    fix: "Choose a column count the items fill.",
    detection: {
      tier: "dom",
      check: "For each grid, seed 5, 7 and 11 items and, at 320px, 768px and 1280px, group items by getBoundingClientRect().top to count items per row.",
      threshold: "The last row holds at least 2 items whenever the grid holds more than 1 item.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-018",
    category: "alignment",
    title: "Labels closer to the wrong field",
    why: "Each label sits nearer the field above it than the one it names, so the groups read wrong.",
    fix: "Keep a label tight to its field and put the larger space between groups.",
    detection: {
      tier: "dom",
      check: "For each label-and-field group in a form, measure the gap from the label to its own field and the gap from that field to the next group's label.",
      threshold: "gap(label to own field) < gap(own field to next group's label) for every group.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-019",
    category: "alignment",
    title: "Stretched avatars",
    why: "Forcing an image into the wrong aspect ratio distorts the face.",
    fix: "object-fit: cover crops the image instead of stretching it.",
    detection: {
      tier: "dom",
      check: "Load a tall (300x600) and a wide (600x300) test image into every avatar img, then read the rendered box ratio, naturalWidth/naturalHeight and computed object-fit.",
      threshold: "Rendered width/height within 1% of 1:1, and either computed object-fit is not fill or the box ratio is within 1% of naturalWidth/naturalHeight.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag object-fit: fill)"
      ]
    }
  },
  {
    id: "UI-020",
    category: "alignment",
    title: "Nested corners that don't nest",
    why: "The inner and outer radius match, so the gap at the corners is wider than along the sides.",
    fix: "Set the inner radius to the outer radius minus the padding.",
    detection: {
      tier: "dom",
      check: "For each parent with a non-zero border-radius whose direct child also has a non-zero border-radius, read both computed radii and the parent's padding and border width.",
      threshold: "|childRadius - max(0, parentRadius - parentPadding - parentBorderWidth)| <= 1px.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-021",
    category: "type",
    title: "Lines that run far too long",
    why: "At 120 or more characters a line, the eye loses its place on the way back to the next line.",
    fix: "Cap running text near 65 characters.",
    detection: {
      tier: "dom",
      check: "At a 1440px viewport, for every paragraph over 200 characters, group its characters by Range rect top to count characters per rendered line.",
      threshold: "No rendered line exceeds 75 characters (the upper end of the 45-75 range typographers use; WCAG 1.4.8 sets 80 as the hard limit). Target 65.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag max-width values above 75ch on prose)"
      ]
    }
  },
  {
    id: "UI-022",
    category: "type",
    title: "Cramped line height",
    why: "line-height: 1 stacks ascenders into descenders and turns the paragraph into a wall.",
    fix: "Body text wants a line height between 1.4 and 1.6.",
    detection: {
      tier: "dom",
      check: "For every body-text paragraph, compute line height divided by font size, using line pitch from Range rects when line-height is normal.",
      threshold: "Ratio between 1.4 and 1.6 inclusive for body text (WCAG 1.4.12 separately requires content to survive a 1.5 line height).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag line-height: 1 on text)"
      ]
    }
  },
  {
    id: "UI-023",
    category: "type",
    title: "Long passages in all caps",
    why: "Capitals erase word shapes, so long text reads slower and sounds like shouting.",
    fix: "Sentence case for sentences; save caps for short, letter-spaced labels.",
    detection: {
      tier: "dom",
      check: "Find every element whose computed text-transform is uppercase or whose text is all capitals, and count its words.",
      threshold: "At most 3 words per uppercase element. No standard sets this number, so it is a tunable default for what counts as a short label.",
      question: null,
      alternatives: [
        'stylelint: declaration-property-value-disallowed-list ({"text-transform": ["uppercase"]})'
      ]
    }
  },
  {
    id: "UI-024",
    category: "type",
    title: "Hierarchy soup",
    why: "Five sizes, three weights, and two accent colors with no system, so nothing reads as most important.",
    fix: "A short scale: one title, one body size, one muted size for metadata.",
    detection: {
      tier: "dom",
      check: "Collect the distinct (font-size, font-weight) pairs across all visible text elements on each page.",
      threshold: "At most 6 distinct pairs per page. Six is the entry's budget, not a standard; tune it to the design system's scale.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-025",
    category: "type",
    title: "Centered paragraphs",
    why: "Centered text gives every line a different starting point, so the eye hunts for each one.",
    fix: "Left-align anything longer than two lines.",
    detection: {
      tier: "dom",
      check: "Find every text block with computed text-align center and count its rendered lines (distinct Range rect tops) at 375px and 1280px.",
      threshold: "No centered text block spans more than 2 lines at either width.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-026",
    category: "type",
    title: "A one-word widow under a headline",
    why: "A single word stranded on the last line of a headline looks like a mistake.",
    fix: "text-wrap: balance evens out the lines.",
    detection: {
      tier: "dom",
      check: "At widths of 320, 375, 768, 1024 and 1280px, split each heading into words, group the words by Range rect top, and count the words on the last line.",
      threshold: "For any heading wrapping to 2 or more lines, the last line holds at least 2 words.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-allowed-list (require text-wrap: balance on headings)"
      ]
    }
  },
  {
    id: "UI-027",
    category: "type",
    title: "Underlines on text that isn't a link",
    why: "Underlined emphasis looks clickable, and the real link has no underline at all.",
    fix: "Underline only links; emphasize with weight or italics.",
    detection: {
      tier: "dom",
      check: "Query every element whose computed text-decoration-line includes underline and check it is an a[href]. Also check inline links inside paragraphs are underlined.",
      threshold: "Zero underlined elements that are not a[href] (a documented allowlist such as abbr[title] and ins is the only exception), and every a[href] inside running text has an underline.",
      question: null,
      alternatives: [
        "axe-core: link-in-text-block"
      ]
    }
  },
  {
    id: "UI-028",
    category: "type",
    title: "Justified text with rivers",
    why: "Justifying a narrow column stretches word spacing into gaps that run down the paragraph.",
    fix: "Left-align narrow columns.",
    detection: {
      tier: "judgment",
      check: "List every element with computed text-align justify and render it at a 300px column width as a pre-filter. No reliable mechanical measure of rivers exists, so a reviewer must look at the rendered text.",
      threshold: null,
      question: "Looking at each justified paragraph at a 300px column, are there no wide word gaps lining up down the text?",
      alternatives: [
        'stylelint: declaration-property-value-disallowed-list ({"text-align": ["justify"]})'
      ]
    }
  },
  {
    id: "UI-029",
    category: "type",
    title: "A missing web font falls back to Times",
    why: "The brand font failed to load and the stack had no sans-serif fallback, so the interface renders in a serif.",
    fix: "End every font stack with a generic family that matches the design.",
    detection: {
      tier: "static",
      check: "Scan every stylesheet and inline style for font-family declarations whose last family is not a generic keyword.",
      threshold: "Zero font-family declarations whose final entry is not one of serif, sans-serif, monospace, system-ui, ui-*, cursive, fantasy, math, emoji, fangsong. Pattern for lists: font-family\\s*:[^;}]*,\\s*(?!serif\\b|sans-serif\\b|monospace\\b|system-ui\\b|ui-[a-z-]+\\b|cursive\\b|fantasy\\b|math\\b|emoji\\b|fangsong\\b)[^,;}]+\\s*(;|\\}) and for a single family: font-family\\s*:\\s*[^,;}]+\\s*(;|\\}).",
      question: null,
      alternatives: [
        "stylelint: font-family-no-missing-generic-family-keyword"
      ]
    }
  },
  {
    id: "UI-030",
    category: "type",
    title: "Straight quotes and double hyphens",
    why: "Typewriter quotes, -- and ... look unfinished in display text.",
    fix: "Use curly quotes, real dashes, and the ellipsis character.",
    detection: {
      tier: "dom",
      check: "Collect visible text nodes, excluding code, pre, kbd, samp, script and style, and test them against a typographic pattern.",
      threshold: `Zero matches of /["']|\\s--\\s|\\.\\.\\./ in prose text nodes.`,
      question: null,
      alternatives: [
        "eslint-plugin-react: react/no-unescaped-entities"
      ]
    }
  },
  {
    id: "UI-031",
    category: "color",
    title: "Low-contrast gray text",
    why: "Light gray on white measures about 1.9 to 1, far below the 4.5 to 1 that body text needs.",
    fix: "Darken the text until it clears 4.5 to 1; this one is about 8 to 1.",
    detection: {
      tier: "a11y-engine",
      check: "Run axe-core's `color-contrast` rule on every page and visual state, including hover, error and empty states. Also assert for each input and textarea that `getComputedStyle(el, '::placeholder').color` meets the same ratio against the field's background.",
      threshold: "Zero `color-contrast` violations. Text contrast >= 4.5:1, or >= 3:1 for large text (>= 24px, or >= 18.66px bold), per WCAG 1.4.3. Placeholder text is held to 4.5:1.",
      question: null,
      alternatives: [
        "Playwright: @axe-core/playwright AxeBuilder.withRules(['color-contrast'])",
        "stylelint: declaration-property-value-disallowed-list (ban known-failing gray tokens)"
      ]
    }
  },
  {
    id: "UI-032",
    category: "color",
    title: "Text over a busy image",
    why: "White text sits on light patches of the photo and disappears.",
    fix: "Add a scrim between the image and the text.",
    detection: {
      tier: "dom",
      check: "For each text element that sits over a background image, img or video, set `color: transparent` on it, screenshot its bounding box with Playwright, and compute the contrast between the text's real color and the lightest sampled pixel (for light text) or darkest sampled pixel (for dark text). Repeat at each viewport width where the image crop changes.",
      threshold: "Worst-case contrast >= 4.5:1 for text under 24px (>= 18.66px bold counts as large), or >= 3:1 for large text, per WCAG 1.4.3, across the whole text bounding box.",
      question: null,
      alternatives: [
        "axe-core: color-contrast (reports these as incomplete, so treat incomplete results as a prompt to run the pixel check)"
      ]
    }
  },
  {
    id: "UI-033",
    category: "color",
    title: "Status shown by color alone",
    why: "Red and green dots mean nothing to colorblind readers or in grayscale.",
    fix: "Pair color with an icon and a word.",
    detection: {
      tier: "judgment",
      check: "Pre-filter with a DOM query for status indicators (dots, badges, rows) that contain no text node, no `svg` or `img` child and no `aria-label`. Then screenshot the page with `filter: grayscale(1)` applied to `html` for the reviewer.",
      threshold: null,
      question: "In the grayscale screenshot, can you still tell every success, warning and error state apart without relying on color?",
      alternatives: []
    }
  },
  {
    id: "UI-034",
    category: "color",
    title: "Destructive and primary look the same",
    why: "Save and Delete account share one style, so a slip of the cursor costs the account.",
    fix: "Give destructive actions their own treatment and move them away from the main action.",
    detection: {
      tier: "judgment",
      check: "Pre-filter by selecting buttons whose accessible name matches /delete|remove|discard|erase/i and assert their computed `background-color`, `color` and `border-color` are not all equal to those of the sibling primary button. Screenshot the dialog with `filter: grayscale(1)` for the reviewer.",
      threshold: null,
      question: "In grayscale, is the destructive button clearly distinguishable from the primary button by styling and position, without reading the labels?",
      alternatives: []
    }
  },
  {
    id: "UI-035",
    category: "color",
    title: "Colors that vibrate",
    why: "Saturated blue on saturated red shimmers at the edges and is tiring to read.",
    fix: "Pair a tint with a dark shade of the same hue.",
    detection: {
      tier: "judgment",
      check: "Pre-filter by walking text elements and flagging pairs where foreground and background both have HSL saturation above 70% and contrast under 4.5:1, then show those regions to a reviewer at 100% zoom.",
      threshold: null,
      question: "Does any adjacent pair of saturated, similar-brightness colors shimmer or strain the eye when read at normal size?",
      alternatives: []
    }
  },
  {
    id: "UI-036",
    category: "color",
    title: "Links that look like plain text",
    why: "The link matches the body color and has no underline, so nobody knows it's there.",
    fix: "Give links a color and an underline.",
    detection: {
      tier: "a11y-engine",
      check: "Run axe-core's `link-in-text-block` rule on every page that has links inside paragraphs or other body text. Fix any link that relies on color alone to stand apart from the surrounding text.",
      threshold: "Zero `link-in-text-block` violations: each in-text link differs from surrounding text by an underline or other non-color cue, or by >= 3:1 color contrast (WCAG 1.4.1).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (ban `text-decoration: none` on `a`)"
      ]
    }
  },
  {
    id: "UI-037",
    category: "color",
    title: "Every button a different color",
    why: "When every action is loud, nothing stands out and the screen looks like a toy box.",
    fix: "One primary color for the main action; neutrals for the rest.",
    detection: {
      tier: "dom",
      check: "On each page and dialog, collect all visible `button`, `[role=button]` and `input[type=button|submit]` elements and gather the set of their computed `background-color` values with alpha above 0. Assert the set's size.",
      threshold: "<= 3 distinct non-transparent button background colors per view.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-allowed-list (restrict button backgrounds to design tokens)"
      ]
    }
  },
  {
    id: "UI-038",
    category: "color",
    title: "An unthemed widget in dark mode",
    why: "An embedded date picker kept its hard-coded white background and glares out of the dark page.",
    fix: "Build every component from theme tokens.",
    detection: {
      tier: "dom",
      check: "Call `page.emulateMedia({ colorScheme: 'dark' })`, load each page, then walk all visible elements except `img`, `video`, `canvas` and `svg`. Flag any element with an opaque computed `background-color` of high luminance on a page whose body background is dark.",
      threshold: "Zero visible elements with an opaque background of relative luminance >= 0.5 while the body background has relative luminance < 0.18 (this cutoff is a judgment cutoff for near-white surfaces; widgets inside iframes need their own page run).",
      question: null,
      alternatives: [
        "stylelint: color-no-hex (forces use of theme tokens instead of literals)"
      ]
    }
  },
  {
    id: "UI-039",
    category: "color",
    title: "Focus outline removed",
    why: "outline: none with nothing in its place leaves keyboard users with no idea where they are. Click or tab into the field.",
    fix: "Keep a visible focus ring; style it, don't delete it.",
    detection: {
      tier: "behavior",
      check: "With Playwright, press Tab repeatedly through the page and, for each focused element, assert that it shows a focus indicator: an `outline-style` other than none with `outline-width` > 0, or a `box-shadow` or `border-color` that differs from the element's unfocused value. Treat any `outline: none` or `outline: 0` match with no replacement as a fail.",
      threshold: "100% of focusable elements show a visible indicator when focused (WCAG 2.4.7); zero elements where outline is none or 0 and box-shadow and border are unchanged.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list ({ outline: ['none', '0'] })",
        "stylelint-a11y: a11y/no-outline-none"
      ]
    }
  },
  {
    id: "UI-040",
    category: "color",
    title: "Disabled looks enabled, and enabled looks disabled",
    why: "The disabled button keeps full color while the working one is gray, so people click the wrong one.",
    fix: "Fade disabled controls and say why they're disabled.",
    detection: {
      tier: "dom",
      check: "For every `[disabled]` or `[aria-disabled=true]` control, compare its computed `opacity`, `color` and `background-color` with an enabled control of the same class. Assert the enabled controls render at full strength.",
      threshold: "Each disabled control differs from its enabled counterpart in at least one of opacity (< 1), color or background-color, and every enabled control has computed opacity of 1.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-allowed-list (limit `opacity` on enabled-state selectors)"
      ]
    }
  },
  {
    id: "UI-041",
    category: "forms",
    title: "Placeholders as the only labels",
    why: "Once a field is filled, the placeholder is gone and nobody can tell which field held what.",
    fix: "Keep a visible label above every field.",
    detection: {
      tier: "dom",
      check: "For every visible `input` (except hidden, submit, button, reset and image types), `textarea` and `select`, read `element.labels` and assert at least one label exists with non-empty text and a rendered box of more than 1px in both dimensions. Run it before any value is typed.",
      threshold: "100% of form fields have an associated, visible, non-empty `<label>` (not only `placeholder`, `title` or `aria-label`).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: label-has-associated-control"
      ]
    }
  },
  {
    id: "UI-042",
    category: "forms",
    title: "A vague error at the top of the form",
    why: '"An error occurred" names no field and no fix, and sits far from the problem.',
    fix: "Mark the field and say exactly what to change.",
    detection: {
      tier: "behavior",
      check: 'Submit the form empty and with one bad value in Playwright, then for every field the server or validator rejects assert it has `aria-invalid="true"` and an `aria-describedby` that resolves to a visible, non-empty error element inside the same field container. Also assert no single generic banner is the only error shown.',
      threshold: 'Each invalid field has `aria-invalid="true"` plus a visible `aria-describedby` target with non-empty text next to the field; zero cases where only a form-level message appears.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-043",
    category: "forms",
    title: "Required fields left unmarked",
    why: "People find out which fields were required only after they submit.",
    fix: "Mark the exception: when most fields are required, label the optional ones.",
    detection: {
      tier: "dom",
      check: "For each form, list required fields via `[required]` or `[aria-required=true]`, then read each field's label text. If most fields are required, assert every non-required field's label says optional; otherwise assert every required field's label shows a marker such as `*` or the word required.",
      threshold: "100% of the minority-class fields are visibly marked in their label text, and a legend or note explains any asterisk.",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: label-has-associated-control"
      ]
    }
  },
  {
    id: "UI-044",
    category: "forms",
    title: "Field widths that ignore the content",
    why: "A tiny street field and a huge postal code field tell people the wrong thing about what to enter.",
    fix: "Size each field for its expected answer.",
    detection: {
      tier: "judgment",
      check: "Pre-filter with a DOM query that flags inputs with `maxlength` <= 10, `inputmode=numeric`, or `autocomplete` of `postal-code`, `cc-exp` or `bday-year` whose rendered `getBoundingClientRect().width` equals their container's full width. Screenshot the form for the reviewer.",
      threshold: null,
      question: "Does each field's width roughly match the length of the answer it expects, so a postal code or year field is visibly narrower than a street address field?",
      alternatives: []
    }
  },
  {
    id: "UI-045",
    category: "forms",
    title: "A phone number split across boxes",
    why: "Separate boxes break paste and autofill, and can't hold international numbers.",
    fix: "One field, with a format hint and lenient parsing.",
    detection: {
      tier: "dom",
      check: "Locate each phone entry by `input[type=tel]` or `autocomplete` starting with `tel`, and its surrounding label group. Assert the group holds exactly one text input with no `maxlength` below 15.",
      threshold: "Exactly 1 phone input per phone field and `maxlength` either absent or >= 15 (E.164 allows up to 15 digits); zero groups of 2 or more adjacent short inputs.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-046",
    category: "forms",
    title: "A dropdown for two choices",
    why: "A select hides a yes-or-no answer behind an extra click and shows neither option.",
    fix: "Use radio buttons when there are only a few options.",
    detection: {
      tier: "dom",
      check: "For every single-select `select` element, count `select.options` excluding an empty-valued placeholder option. List every select with fewer than 5 options for review.",
      threshold: "Zero single-select `select` elements with 2 to 4 non-placeholder options (those should be radio buttons); a documented exception list is allowed.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-047",
    category: "forms",
    title: "Password rules revealed only after failure",
    why: "The requirements appear only once the password is rejected, so people guess twice.",
    fix: "Show the rules up front and check them as people type.",
    detection: {
      tier: "behavior",
      check: "Load the sign-up form fresh, before any input, and assert that the element referenced by the password field's `aria-describedby` (or the adjacent hint) is visible and lists the rules. Then type one character with Playwright and assert the rule state updates before blur or submit.",
      threshold: "Rule text is visible and non-empty at 0 keystrokes, includes the minimum length number, and its content or state changes after the first typed character.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-048",
    category: "forms",
    title: "A Reset button next to Submit",
    why: "Reset wipes the whole form in one click and nobody ever wants it.",
    fix: "Drop Reset; make the main action clear and the exit quiet.",
    detection: {
      tier: "static",
      check: "Grep markup and templates for `type=[\"']?reset[\"']?` on `button` or `input` elements, and fail on any match that sits in a form with a submit control.",
      threshold: "Zero matches of `<(button|input)\\b[^>]*type=[\"']?reset` in source.",
      question: null,
      alternatives: [
        "eslint-plugin-react: react/button-has-type with { reset: false }"
      ]
    }
  },
  {
    id: "UI-049",
    category: "forms",
    title: "Checkboxes you have to hit dead center",
    why: "The box is tiny and the text isn't a label, so clicking the words does nothing. Try it.",
    fix: "Wrap the box and text in a label and pad the hit area.",
    detection: {
      tier: "behavior",
      check: "For each checkbox and radio, click the center of its label text, then click a point 2px inside the edge of the label box, and assert `checked` toggles each time. Also assert the clickable label box measures at least 24x24 CSS px.",
      threshold: "Clicking the label text toggles the control, and the label's clickable area is >= 24x24 CSS px (WCAG 2.5.8); 44x44 CSS px is the stronger target (WCAG 2.5.5).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: label-has-associated-control"
      ]
    }
  },
  {
    id: "UI-050",
    category: "forms",
    title: "Errors that fire while you're still typing",
    why: 'The field shouts "invalid" before the person has finished the address. Type in both fields.',
    fix: "Validate when the person leaves the field, then clear the error as soon as it's fixed.",
    detection: {
      tier: "behavior",
      check: "Type a partial invalid value, such as `a@`, into an email field with `page.keyboard.type`, without blurring, and assert no error text is visible and `aria-invalid` is not `true`. Then blur the field and assert the error appears, and finally type a valid value and assert the error is gone by the next animation frame.",
      threshold: "No visible error before first blur, error visible after blur, error cleared on the input event that makes the value valid.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-051",
    category: "controls",
    title: "OK and Cancel on a destructive dialog",
    why: `"OK" doesn't say what happens, so people confirm without reading.`,
    fix: "Name the outcome on each button and style the destructive one as such.",
    detection: {
      tier: "dom",
      check: "For every `dialog[open]`, `[role=dialog]` and `[role=alertdialog]`, read the accessible name of each button and fail any whose name matches the generic-label pattern. Cancel is allowed as the dismiss label only when the confirm button names its outcome.",
      threshold: "Zero dialog buttons with a name matching /^(ok|okay|yes|no|confirm|continue|submit)$/i.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-052",
    category: "controls",
    title: "Touch targets too small and too close",
    why: "Fourteen-pixel targets packed together guarantee mis-taps on a phone.",
    fix: "Make targets at least 24px, ideally 44px, with space between them.",
    detection: {
      tier: "a11y-engine",
      check: "Run axe-core with the `target-size` rule enabled (tag `wcag22aa`) at a 375px-wide viewport on every page.",
      threshold: "Zero `target-size` violations: each target is >= 24x24 CSS px or has a 24px diameter circle clear of other targets (WCAG 2.5.8); 44x44 CSS px is the stronger goal (WCAG 2.5.5).",
      question: null,
      alternatives: [
        "@axe-core/playwright: AxeBuilder.withTags(['wcag22aa'])"
      ]
    }
  },
  {
    id: "UI-053",
    category: "controls",
    title: "Controls that don't look clickable",
    why: "The rows are links, but nothing about them says so.",
    fix: "Add a chevron, a hover state, and a pointer cursor.",
    detection: {
      tier: "dom",
      check: "For every custom control (`[role=button]`, `[role=link]`, `[role=tab]`, `[onclick]`, and non-native elements with `tabindex` >= 0), assert computed `cursor` is `pointer`. Then hover each with `locator.hover()` and assert at least one of `color`, `background-color`, `text-decoration` or `box-shadow` changes.",
      threshold: "100% of custom clickable elements have computed cursor `pointer` and a changed computed style on hover.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-054",
    category: "controls",
    title: "Mystery-meat icon buttons",
    why: "Without labels, people hover over each icon to learn what it does, or don't try at all.",
    fix: "Pair uncommon icons with words.",
    detection: {
      tier: "judgment",
      check: "Pre-filter with a DOM query for buttons and links with no visible text node and an `svg` or `img` child, then screenshot them with tooltips hidden for the reviewer.",
      threshold: null,
      question: "Can someone who has never used the product name what each icon-only button does without hovering?",
      alternatives: []
    }
  },
  {
    id: "UI-055",
    category: "controls",
    title: "A toggle whose state is a riddle",
    why: 'Does "OFF" mean the alerts are off, or that disabling is off? The negative label makes it worse.',
    fix: "Label the setting positively and make on and off unmistakable.",
    detection: {
      tier: "behavior",
      check: "For each `[role=switch]` or switch-styled checkbox, record its accessible name and `aria-checked` (or `checked`), click it, and assert the state flips while the name stays the same. Also assert the name does not start with a negation.",
      threshold: "State flips true to false on click, the accessible name is identical before and after, and the name does not match /^(disable|no|don't|do not|never|hide)\\b/i.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-056",
    category: "controls",
    title: "Several primary buttons competing",
    why: "Three equally loud buttons make people stop and work out which one they want.",
    fix: "One primary per view; the rest secondary.",
    detection: {
      tier: "dom",
      check: "For each view and each open dialog, count visible buttons whose computed `background-color` is opaque and differs from the nearest opaque ancestor background. Run it separately per dialog.",
      threshold: "<= 1 filled button per view or dialog; neutral gray fills used only for secondary actions need a documented exception.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-057",
    category: "controls",
    title: "Button order changes between dialogs",
    why: "One dialog puts the action on the right, the next on the left, and muscle memory clicks the wrong one.",
    fix: "Pick an order and use it everywhere.",
    detection: {
      tier: "dom",
      check: "Open every dialog and compare the rendered left-to-right position of the confirming action (the submit button or non-dismiss button) with the dismiss button (names like cancel, close, no), using `getBoundingClientRect().left`. Assert the order is the same in all dialogs.",
      threshold: "Across all dialogs, the confirm button is on the same side of the dismiss button in 100% of cases.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-058",
    category: "controls",
    title: "No hover or pressed state",
    why: "The buttons don't respond to the pointer, so they feel dead. Hover and press each one.",
    fix: "Shift the color on hover and nudge the button on press.",
    detection: {
      tier: "behavior",
      check: "For each button, record its computed style, call `locator.hover()` and compare, then `page.mouse.down()` and compare again before `page.mouse.up()`. Skip contexts matching `@media (hover: none)`.",
      threshold: "For each button, `background-color`, `color`, `box-shadow`, `border-color` or `transform` differs from the rest state in both the hover state and the pressed state.",
      question: null,
      alternatives: [
        "stylelint: selector-pseudo-class-no-unknown"
      ]
    }
  },
  {
    id: "UI-059",
    category: "controls",
    title: "No loading state invites double charges",
    why: "Nothing happens on click, so people click again, and each click is another charge. Click it a few times.",
    fix: "Disable the button and show progress the moment it's pressed.",
    detection: {
      tier: "behavior",
      check: "Use `page.route` to delay the submit endpoint's response by 2 seconds and count requests, then double-click the submit button with `locator.dblclick()`. Assert how many requests were sent and read the button's state right after the click.",
      threshold: 'Exactly 1 request is sent, and within 100 ms of the first click the button has `disabled`, `aria-disabled="true"` or `aria-busy="true"` (100 ms is the conventional instantaneous-feedback limit).',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-060",
    category: "controls",
    title: "Delete right beside Edit, styled the same",
    why: "Identical icons side by side make the irreversible action as easy to hit as the harmless one.",
    fix: "Separate destructive actions and label them.",
    detection: {
      tier: "dom",
      check: "For each row or toolbar with a delete action (accessible name matches /delete|remove/i), measure the gap between it and the adjacent edit control with `getBoundingClientRect`, and compare their computed `color` and `background-color`.",
      threshold: "Gap >= 8 CSS px between Delete and its nearest neighbor, Delete's `color` or `background-color` differs from Edit's, and Delete has a non-empty accessible name.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-061",
    category: "feedback",
    title: "A blank empty state",
    why: '"No data" under bare headers tells people nothing about what belongs here or how to start.',
    fix: "Explain what will appear and offer the first action.",
    detection: {
      tier: "behavior",
      check: "Use page.route to fulfill every list or collection API with an empty result, load each list screen, and read the text and controls inside the list container. Assert the container holds explanatory text and at least one link or button that starts the first action.",
      threshold: 'For every list screen with an empty response: container visible text excluding column headers is non-empty (>= 1 sentence, not only "No data") AND the container contains >= 1 visible a[href] or button.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-062",
    category: "feedback",
    title: "A spinner with no context",
    why: "A bare spinner on a long job gives no hint of progress, time, or whether it's stuck.",
    fix: "Show what's happening, how far along it is, and a way out.",
    detection: {
      tier: "judgment",
      check: "Pre-filter: with page.route delaying the main data request by 10 seconds, capture a screenshot at 3s and at 10s and list screens whose loading state has no visible text and no [role=progressbar]. A reviewer then judges the screenshots.",
      threshold: null,
      question: "After 10 seconds of loading, does the screen say what is loading, show progress or that work is continuing, and offer a way to cancel or leave?",
      alternatives: []
    }
  },
  {
    id: "UI-063",
    category: "feedback",
    title: "Content jumps when the image arrives",
    why: "Nothing reserves the image's space, so the text and button leap down when it loads, right under the cursor. Press Simulate load.",
    fix: "Reserve the space with a fixed height or aspect-ratio.",
    detection: {
      tier: "behavior",
      check: "Install a PerformanceObserver for layout-shift entries before load, use page.route to delay every image response by 3 seconds, load the page, and wait for the images to finish. Sum entry.value for entries where hadRecentInput is false and also check that each img has width and height attributes or a CSS aspect-ratio.",
      threshold: 'Summed layout-shift value <= 0.1 (the Core Web Vitals "good" CLS boundary) and every visible img has width and height attributes or a computed aspect-ratio other than auto.',
      question: null,
      alternatives: [
        "Lighthouse CI: assertions on cumulative-layout-shift",
        "eslint-plugin-jsx-a11y does not cover this; use a custom grep for <img without width="
      ]
    }
  },
  {
    id: "UI-064",
    category: "feedback",
    title: "Error messages in machine language",
    why: "An error code and a system call tell the reader nothing they can act on.",
    fix: "Say what happened in plain words and offer the next step.",
    detection: {
      tier: "behavior",
      check: "For each user-facing request, use page.route to fulfill 400, 401, 500 and abort with a timeout, trigger the action, and collect the visible error text. Assert the text has no machine strings and that a retry or next-step control is present.",
      threshold: "Zero matches of /\\bError:|\\bE[A-Z]{3,}\\b|\\b[45]\\d\\d\\b|\\bat \\S+:\\d+:\\d+|\\[object Object\\]|\\bundefined\\b|\\bnull\\b|TypeError|Exception/ in the visible error text, AND >= 1 visible button or link (retry, sign in, contact) in the error region.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-065",
    category: "feedback",
    title: "Deleting with no way back",
    why: "The toast confirms the damage but offers no way to undo it.",
    fix: "Name what was deleted and offer Undo.",
    detection: {
      tier: "behavior",
      check: "In Playwright, delete an item, then assert a toast or status region appears containing the item's name and an Undo button. Click Undo and assert the item returns; repeat, let the toast expire, and assert via the app's API or a reload that the item is gone.",
      threshold: "After delete: an element in a [role=status] or [aria-live] region (or alertdialog) contains the item's name and a visible control named /undo/i; clicking Undo restores the item; after expiry the item is absent after reload.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-066",
    category: "feedback",
    title: "Confirming harmless actions",
    why: 'Asking "Are you sure?" for a save trains people to click OK on every dialog, including the ones that matter.',
    fix: "Do the action, show that it worked, and offer undo where it helps.",
    detection: {
      tier: "judgment",
      check: "Pre-filter: register page.on('dialog') and count [role=alertdialog] and dialog[open] elements while driving each user flow in Playwright, producing a list of every confirmation prompt and the action that triggered it.",
      threshold: null,
      question: "Does every confirmation prompt guard an action that is destructive and cannot be undone afterward?",
      alternatives: []
    }
  },
  {
    id: "UI-067",
    category: "feedback",
    title: "Saving silently",
    why: "With no saved indicator, people hunt for a Save button or worry that their work is gone.",
    fix: "Show save status where the work happens.",
    detection: {
      tier: "behavior",
      check: "Edit a field in Playwright, wait for the save request's response, and assert a status region updates with a saved message. Also assert the region is a live region so assistive technology announces it.",
      threshold: "Within 1000 ms of the save response (the usual 1-second responsiveness guideline), an element matching [role=status] or [aria-live=polite] has text matching /saved|saving|synced/i.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-068",
    category: "feedback",
    title: "A dead-end 404 page",
    why: "A bare status code leaves people with nowhere to go but the Back button.",
    fix: "Explain in plain words and offer search and likely destinations.",
    detection: {
      tier: "behavior",
      check: "Navigate to a URL that does not exist and capture the main response and page content. Assert the status, a heading with explanatory text, a link to the home page, and a search input.",
      threshold: 'response.status() === 404 AND heading text with >= 1 sentence of explanation AND a[href="/"] (or home link) visible AND an input[type=search] or [role=search] present.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-069",
    category: "feedback",
    title: "A full-page spinner for one slow widget",
    why: "One slow chart blocks the whole page, even the parts that already loaded.",
    fix: "Load each region on its own; show a skeleton only where data is pending.",
    detection: {
      tier: "behavior",
      check: "Use page.route to delay a single widget's endpoint by 10 seconds, load the page, and at 2 seconds assert the other regions are rendered and not covered. Use document.elementFromPoint at the center of an unrelated region to detect an overlay.",
      threshold: "At 2s: every region not backed by the delayed endpoint has non-empty visible text, and elementFromPoint at its center returns that region or a descendant; no position:fixed or absolute element covers >= 90% of the viewport.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-070",
    category: "feedback",
    title: "Badges on everything",
    why: "When every item has a red count, people stop seeing any of them.",
    fix: "Badge only what needs action.",
    detection: {
      tier: "judgment",
      check: "Pre-filter: in Playwright, count elements matching the project's badge selector (for example [class*=badge], [data-badge]) per view and list each with its text. A reviewer inspects views where the count is high.",
      threshold: null,
      question: "Does every badge on the screen mark something the user needs to act on, rather than decorating items for information alone?",
      alternatives: []
    }
  },
  {
    id: "UI-071",
    category: "navigation",
    title: "No sign of where you are",
    why: "Every nav item looks the same, so the current page has to be guessed from the content.",
    fix: "Mark the current item with weight, color, and an indicator.",
    detection: {
      tier: "behavior",
      check: 'Navigate to each primary section in Playwright and inspect the nav links. Assert exactly one carries aria-current="page" and that its computed style differs from its siblings in at least one non-color property.',
      threshold: 'Per section: nav [aria-current="page"] count === 1, and for that link at least one of font-weight, text-decoration-line, border-bottom-width, or background-color differs from the non-current links (WCAG 1.4.1: not color alone).',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-072",
    category: "navigation",
    title: "A hamburger menu on a wide screen",
    why: "Four links hide behind a menu icon even though there's room to show them.",
    fix: "Show primary links when they fit; collapse only on narrow screens.",
    detection: {
      tier: "dom",
      check: "Set the viewport to 1440x900, load the page, and inspect the primary navigation. Assert the primary links are visible and the menu toggle button is not displayed.",
      threshold: "At 1440px width: all primary nav a elements have non-zero getBoundingClientRect() size and computed visibility visible, and the menu toggle (button[aria-expanded] inside nav) has display none or zero size, when the links fit in one row.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-073",
    category: "navigation",
    title: "Navigation labels that say nothing",
    why: '"Solutions" and "Resources" could mean anything, so people open each one to find out.',
    fix: "Name links after what people are looking for.",
    detection: {
      tier: "judgment",
      check: "Pre-filter: extract the nav link texts with Playwright and grep for generic words such as Solutions, Resources, Products, More, Stuff.",
      threshold: null,
      question: "Can a first-time visitor tell what is behind each nav label from the label alone, without opening it?",
      alternatives: []
    }
  },
  {
    id: "UI-074",
    category: "navigation",
    title: "Sticky chrome that eats the screen",
    why: "A promo bar, a tall header, and a sub-nav all stick, leaving a sliver for the content people came for.",
    fix: "Keep sticky chrome compact; let the rest scroll away.",
    detection: {
      tier: "dom",
      check: "Set the viewport to 375x667, load the page, and find every visible element whose computed position is fixed or sticky and is pinned to the top or bottom. Sum the height of the union of these regions and divide by the viewport height.",
      threshold: "Combined pinned height <= 25% of viewport height (<= 166 px at 667 px high), per the entry's roughly one-quarter guideline.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-075",
    category: "navigation",
    title: "A modal on top of a modal",
    why: "Stacked dialogs lose the context underneath and leave people unsure which one Escape will close.",
    fix: "Turn the flow into steps inside one dialog, or into a page.",
    detection: {
      tier: "behavior",
      check: "Drive each dialog-opening flow in Playwright, and after each action count open modal dialogs. Assert never more than one is open at once.",
      threshold: "At every step, document.querySelectorAll('dialog:modal, [role=dialog][aria-modal=true], [role=alertdialog]') visible count <= 1.",
      question: null,
      alternatives: [
        "eslint: custom no-restricted-syntax on nested dialog components"
      ]
    }
  },
  {
    id: "UI-076",
    category: "navigation",
    title: "A cookie banner covering the checkout button",
    why: "The banner sits on top of the one button people need on this page.",
    fix: "Keep banners compact and reserve space so they never cover the main action.",
    detection: {
      tier: "behavior",
      check: "Clear cookies and storage in a fresh context, load the checkout at a 375x667 viewport, scroll the primary button into view, and call document.elementFromPoint at its center and corners. Assert the hit element is the button or a descendant.",
      threshold: "For the center point and the four corners inset by 2 px, elementFromPoint returns the primary button or a descendant, with the banner present.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-077",
    category: "navigation",
    title: "A selected tab you can barely pick out",
    why: "A faint background shift is the only difference between the selected tab and the rest.",
    fix: "Give the selected tab a strong indicator: weight, color, and an underline.",
    detection: {
      tier: "dom",
      check: 'For each [role=tablist], assert exactly one tab has aria-selected="true". Compare computed styles of the selected tab against its siblings and measure the contrast of the selected indicator.',
      threshold: "Exactly one [role=tab][aria-selected=true] per tablist; selected differs from unselected in >= 1 non-color property (font-weight, border-bottom-width, or text-decoration-line); the indicator (border, underline or fill) has contrast >= 3:1 against adjacent background per WCAG 1.4.11.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-078",
    category: "navigation",
    title: "Infinite scroll that hides the footer",
    why: "Every time the footer comes into view, more items load and push it away, so Contact and Privacy are unreachable.",
    fix: "Use a Load more button, or keep footer links somewhere else.",
    detection: {
      tier: "behavior",
      check: "Scroll the page to the bottom in Playwright, wait for network idle, and try to click a footer link. Assert the click succeeds without the footer being pushed away.",
      threshold: "After scrolling to the bottom, the footer link's getBoundingClientRect().bottom <= window.innerHeight and its top is unchanged across 1000 ms with no new content request; locator.click({timeout: 5000}) succeeds.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-079",
    category: "navigation",
    title: "A menu hidden behind the next element",
    why: "The next card has a higher z-index, so it slides over the open menu.",
    fix: "Put menus in the top layer, or keep a deliberate z-index scale.",
    detection: {
      tier: "behavior",
      check: "Open each dropdown or menu in Playwright, then sample document.elementFromPoint at the menu's center and four corners. Assert each hit element is inside the menu.",
      threshold: "At 5 sample points (center plus four corners inset by 2 px) elementFromPoint returns the menu or a descendant (menu.contains(hit) === true).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list for z-index"
      ]
    }
  },
  {
    id: "UI-080",
    category: "navigation",
    title: "Pagination with no context",
    why: "Previous and Next alone don't say where you are or how much is left.",
    fix: "Show the range, the total, and nearby pages.",
    detection: {
      tier: "dom",
      check: "Load page 3 of a result set with more than 30 items and read the pagination region. Assert the text shows a range and total, and that links exist for the adjacent pages.",
      threshold: 'Visible text matches /\\d+\\s*(–|-|to)\\s*\\d+\\s*of\\s*\\d+/i; nav contains links to pages 2 and 4 and the current page has aria-current="page".',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-081",
    category: "data",
    title: "Left-aligned numbers in proportional digits",
    why: "Digits of different widths, aligned left, put the decimal points all over the place.",
    fix: "Right-align numbers and use tabular figures.",
    detection: {
      tier: "dom",
      check: "For each column of numeric cells, read computed text-align and font-variant-numeric, then measure the rendered width of a Range over the cell text against a same-length string of zeros in the same font. Assert right alignment and equal digit widths.",
      threshold: "Every numeric cell has computed text-align of right (or end in an LTR page), and a text of 1s is within 0.5px of the width of the same-length text of 0s in that cell's font (proves tabular figures actually render, not just that tabular-nums is declared).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (disallow text-align: left in numeric cell selectors)"
      ]
    }
  },
  {
    id: "UI-082",
    category: "data",
    title: "Inconsistent decimals and missing units",
    why: "Mixed precision and no units make values hard to compare and easy to misread.",
    fix: "Fix the precision per column and state the unit.",
    detection: {
      tier: "dom",
      check: "For every column of numeric cells, extract each cell's text and count fraction digits, and check whether the column header or every cell carries a unit or currency token. Assert one fraction-digit count per column.",
      threshold: "All numeric cells in a column have the same number of fraction digits, and the header text or every cell in the column contains a unit, currency symbol or percent sign (unit presence is a heuristic: dimensionless counts are exempt and flagged for review).",
      question: null,
      alternatives: [
        "eslint: no-restricted-syntax (selector for CallExpression toFixed with a non-constant argument)"
      ]
    }
  },
  {
    id: "UI-083",
    category: "data",
    title: "Ambiguous numeric dates",
    why: "Is 03/04/26 the 3rd of April or the 4th of March? Half your readers will guess wrong.",
    fix: "Spell out the month, or use ISO 8601 for technical audiences.",
    detection: {
      tier: "dom",
      check: "Collect the visible text of the page in each state that shows dates and match it against a numeric-date regex. Fail any match whose first two numeric parts are both 12 or less and that is not ISO 8601.",
      threshold: "Zero matches of /\\b(0?[1-9]|1[0-2])[\\/.-](0?[1-9]|1[0-2])[\\/.-](\\d{2}|\\d{4})\\b/ in rendered text; ISO 8601 (YYYY-MM-DD) and spelled-out months are allowed.",
      question: null,
      alternatives: [
        "eslint: no-restricted-syntax (selector for toLocaleDateString calls with no options argument)"
      ]
    }
  },
  {
    id: "UI-084",
    category: "data",
    title: "Table jail",
    why: "Heavy borders on every cell, a dark header, and strong stripes make the grid louder than the data.",
    fix: "Light horizontal rules, quiet headers, and white space.",
    detection: {
      tier: "dom",
      check: "Read computed border widths and styles for every td and th, and count cells with a visible border on all four sides. Also read the horizontal border widths.",
      threshold: "Fail if every body cell has a visible (width > 0 and style not none) border on all four sides, or if any horizontal rule is wider than 1px. Header and stripe loudness is not mechanically measurable; review those by eye.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag border on td and th selectors)"
      ]
    }
  },
  {
    id: "UI-085",
    category: "data",
    title: "Truncated column headers",
    why: "Clipped abbreviations make readers guess what each column measures.",
    fix: "Let headers wrap onto two lines and spell them out.",
    detection: {
      tier: "dom",
      check: "Set the viewport to 768px wide and 320px wide, then for every th compare scrollWidth to clientWidth and read computed text-overflow. Assert no header is clipped.",
      threshold: "scrollWidth <= clientWidth for every th at both 768px and 320px viewport widths, and no th has computed text-overflow of ellipsis while overflow is hidden.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-086",
    category: "data",
    title: "Raw, unformatted numbers",
    why: "Machine values with no separators, currency, or rounding force readers to count digits.",
    fix: "Format for people: separators, currency, percentages, sensible rounding.",
    detection: {
      tier: "behavior",
      check: "Route the data request in Playwright to return 1234567.891, 0.4567 and 1e21 in the numeric fields, load the view, and read the rendered text of those values. Assert no raw machine formatting appears.",
      threshold: "Rendered text contains no run of 7 or more consecutive digits, no exponent notation matching /[eE]\\+\\d/, and neither the raw string 1234567.891 nor 0.4567.",
      question: null,
      alternatives: [
        "eslint: no-restricted-syntax (selector for String(number) and number.toString() in display code)"
      ]
    }
  },
  {
    id: "UI-087",
    category: "data",
    title: "A bar chart whose axis doesn't start at zero",
    why: "Starting the axis at 95 makes a 2.3-point difference look like Plan B triples Plan A.",
    fix: "Bar lengths encode value, so the axis starts at zero.",
    detection: {
      tier: "dom",
      check: "For a bar chart rendered as SVG or DOM bars, feed fixture values, read each bar's bounding-box length along the value axis, and compare it to its value. Canvas charts cannot be measured this way; use the chart config in a static check instead.",
      threshold: "For every bar, bar length divided by value is the same within 1px of rounding (length proportional to value, so the baseline is zero); any bar chart whose baseline value is not 0 fails.",
      question: null,
      alternatives: [
        "chart.js: scales.y.beginAtZero true",
        "grep chart configuration for axis min or domain that is not 0"
      ]
    }
  },
  {
    id: "UI-088",
    category: "data",
    title: "A pie chart with nine slices",
    why: "Nine similar colors and a separate legend make people match swatches instead of comparing values.",
    fix: "A sorted bar chart with direct labels; group the long tail.",
    detection: {
      tier: "dom",
      check: "Count the slice elements of every pie or donut chart on the page (SVG path elements with arc commands, or the chart's own slice selector). Fail any chart over the limit.",
      threshold: "At most 5 slices per pie or donut chart (the entry's four-or-five ceiling); anything beyond groups the tail into an Other slice or becomes a bar chart.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-089",
    category: "data",
    title: "Blank cells that could mean anything",
    why: "An empty cell could mean zero, unknown, not applicable, or still loading.",
    fix: "Say what the absence means, and never blank out a real zero.",
    detection: {
      tier: "behavior",
      check: "Route the data request in Playwright to return rows with a null, an empty string and a numeric 0 in the same column, then read each rendered cell. Assert the three outcomes are distinct and none is silently blank.",
      threshold: "The zero cell renders a zero value (text matches /^0([.,]0+)?$/ after unit stripping), the null and empty cells render non-empty text (dash, N/A or explanation) that differs from the zero cell, and no td has an empty trimmed textContent.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-090",
    category: "data",
    title: "No sign of how the table is sorted",
    why: "The rows are sorted by amount, but no header says so, so the order looks random.",
    fix: "Mark the sorted column and the direction, and set aria-sort so screen readers hear it too.",
    detection: {
      tier: "behavior",
      check: "Click each sortable column header in turn, twice, and after each click read aria-sort on every th and the order of that column's cell values. Assert exactly one header reports a direction and the row order matches it.",
      threshold: "After every click exactly one th has aria-sort of ascending or descending and all others have none or no attribute; a second click flips the value; the column's rows are sorted in the stated direction.",
      question: null,
      alternatives: [
        "axe-core: aria-allowed-attr (validates that aria-sort is used on a permitted role)"
      ]
    }
  },
  {
    id: "UI-091",
    category: "patterns",
    title: "Confirmshaming",
    why: "The decline link guilt-trips people into accepting.",
    fix: "Offer a neutral way to say no.",
    detection: {
      tier: "judgment",
      check: "No mechanical check is reliable for tone. As a pre-filter, grep source copy and rendered decline controls for first-person guilt phrasing such as /\\bno thanks?,? I\\b/i and text like I hate or I don't want to save.",
      threshold: null,
      question: "Does every decline option state the choice neutrally, without guilt, insult or self-deprecating wording?",
      alternatives: []
    }
  },
  {
    id: "UI-092",
    category: "patterns",
    title: "Pre-checked consent",
    why: "Opt-ins that start checked count inattention as consent, and in many places that's unlawful.",
    fix: "Leave optional consent unchecked.",
    detection: {
      tier: "dom",
      check: "Load the form in a fresh browser context with no stored state and query every checkbox and radio whose name, id or label matches consent, newsletter, marketing, subscribe or share. Assert none is checked on load.",
      threshold: "For every optional-consent input, input.checked === false on first load in a fresh context (strictly necessary, disabled cookie categories are exempt). Any checked or defaultChecked in source for optional consent also fails.",
      question: null,
      alternatives: [
        "grep for checked and defaultChecked on consent inputs"
      ]
    }
  },
  {
    id: "UI-093",
    category: "patterns",
    title: "A buried cancel path",
    why: "Keeping the plan gets a big button; cancelling gets faint, tiny text.",
    fix: "Give both choices equal weight.",
    detection: {
      tier: "judgment",
      check: "Equal weight is a visual and flow judgment. As a pre-filter, measure the keep and cancel controls' bounding boxes, font sizes and text contrast in Playwright, and count clicks from the account page to the cancellation confirmation versus clicks to sign up.",
      threshold: null,
      question: "Do keeping the plan and cancelling it have comparable visual weight and a comparable number of steps?",
      alternatives: []
    }
  },
  {
    id: "UI-094",
    category: "patterns",
    title: "Fake urgency",
    why: "Invented stock warnings, viewer counts, and countdown timers pressure people instead of informing them.",
    fix: "State real availability and real deadlines.",
    detection: {
      tier: "behavior",
      check: "Install Playwright's clock at a fixed time, read the countdown, then in a second fresh context set the clock one hour later and read it again. Assert the remaining time moved with real time and does not reset on reload.",
      threshold: "The remaining time shown one hour later is lower by 3600s plus or minus 60s (or the offer is ended); two fresh contexts at the same clock time show the same remaining time; and no Math.random call sits within 10 lines of text matching /viewing|watching|left in stock/i.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-095",
    category: "patterns",
    title: "Double negatives in opt-outs",
    why: '"Uncheck to not stop receiving" takes three readings, and most people get it wrong.',
    fix: "Phrase choices positively, and leave them unchecked.",
    detection: {
      tier: "judgment",
      check: "Whether a label reads clearly is a judgment. As a pre-filter, grep checkbox labels for negation combined with an instruction to uncheck, such as /(don'?t|do not|not).*(uncheck|unsubscribe|opt[- ]?out)|uncheck to/i.",
      threshold: null,
      question: "Can you tell what ticking each opt-out control does after reading its label once, without negating a negation?",
      alternatives: []
    }
  },
  {
    id: "UI-096",
    category: "patterns",
    title: "A newsletter popup on arrival",
    why: "The popup covers the article before the reader has seen a sentence of it.",
    fix: "Offer the signup inline, after the content has earned it.",
    detection: {
      tier: "behavior",
      check: "Open the page in a fresh context, advance Playwright's clock by 10 seconds without interacting, and inspect for dialogs and fixed overlays. Assert the reading area is unobstructed.",
      threshold: "Within 10 seconds (the check's own observation window) there is no visible dialog[open], [role=dialog], [role=alertdialog] or [aria-modal=true], and elementFromPoint at the viewport center has no ancestor with computed position fixed.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-097",
    category: "patterns",
    title: "A disabled submit with no reason",
    why: "The button is grayed out and nothing says what's missing.",
    fix: "Keep it enabled and point to the missing field on submit, or list what's left.",
    detection: {
      tier: "dom",
      check: "Load the form with every field empty and inspect the submit control's disabled state, aria-disabled and aria-describedby. Assert it is enabled, or that a visible reason is linked to it.",
      threshold: "The submit control is not disabled and has aria-disabled not equal to true; or aria-describedby resolves to an element with non-empty visible text naming what is missing.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-098",
    category: "patterns",
    title: "Key information in an autoplaying carousel",
    why: "The one fact people need is on slide 4, and it rotates away before they can read it.",
    fix: "Show the important things all at once.",
    detection: {
      tier: "behavior",
      check: "Install Playwright's clock, load the page without interacting, advance 30 seconds, and compare the carousel's visible slide before and after. If it changed, look for a pause or stop control, activate it, and advance another 30 seconds; repeat under prefers-reduced-motion: reduce.",
      threshold: "If content changes without user input and is moving for more than 5 seconds, a visible pause or stop control exists (WCAG 2.2.2 Pause, Stop, Hide), activating it stops all changes for 30 seconds, and with reduced motion emulated the slide does not auto-advance.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-099",
    category: "patterns",
    title: "Fees revealed at the last step",
    why: "The listing says $29, and three steps later the total is $41.75.",
    fix: "Show the all-in price from the start.",
    detection: {
      tier: "behavior",
      check: "Drive the purchase flow in Playwright from the listing to the final confirmation step, recording the first price displayed and the final total. Assert they match.",
      threshold: "The final total equals the first displayed price to the cent for the same item and options; any mandatory fee that only appears at a later step fails (taxes calculated from a not-yet-entered address are the only permitted difference and must be labeled as such).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-100",
    category: "patterns",
    title: "Blocking paste in password fields",
    why: "Blocking paste breaks password managers and pushes people toward short passwords they can type. Try pasting.",
    fix: "Allow paste, and offer a way to show the password.",
    detection: {
      tier: "behavior",
      check: "Grant clipboard permissions, write a known string to the clipboard, focus the password field and press the platform paste shortcut (do not use fill, which fires no paste event). Assert the value arrives and the paste event is not cancelled.",
      threshold: "input.value equals the pasted string after a native paste, and a listener on the paste event observes event.defaultPrevented === false.",
      question: null,
      alternatives: [
        "grep for onpaste handlers or paste listeners that call preventDefault or return false"
      ]
    }
  },
  {
    id: "UI-101",
    category: "modals",
    title: "Scrolling a modal scrolls the page behind it",
    why: "When the list hits its end, the scroll passes to the page behind. Scroll past the bottom of this list and the whole catalog moves.",
    fix: "overscroll-behavior: contain keeps the scroll inside the dialog. Scroll this one past its end and nothing behind it moves.",
    detection: {
      tier: "behavior",
      check: "Open the modal over a page taller than the viewport, scroll the modal's scroll container to its end, then dispatch more wheel input over it with mouse.wheel. Assert the page scroll position does not move and read the container's computed overscroll-behavior.",
      threshold: "window.scrollY is unchanged (0px delta) after at least 3000px of additional wheel delta over the modal, and the scrolling element's computed overscroll-behavior-y is contain or none.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-102",
    category: "modals",
    title: "A modal with no way out",
    why: "No close button, no Cancel, and Escape does nothing, so the only exit is the button the business wants pressed.",
    fix: "Every dialog gets a visible close button, a way to decline, and a working Escape key.",
    detection: {
      tier: "behavior",
      check: "Open the dialog, press Escape, and assert it closes. Reopen it and assert a visible close or cancel button exists, located with Playwright's getByRole.",
      threshold: "The dialog is not visible after Escape, and getByRole('button', { name: /close|cancel|dismiss/i }) finds at least one visible control of at least 24x24 CSS px (WCAG 2.5.8) inside it.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-103",
    category: "modals",
    title: "One stray click on the backdrop throws away a draft",
    why: "Click the dark area outside the dialog. The half-written reply is gone with no warning.",
    fix: "While a form holds unsaved input, a backdrop click keeps the dialog open and says why. Try it.",
    detection: {
      tier: "behavior",
      check: "Open the dialog, type into a field, then click a point on the backdrop outside the dialog's bounding box. Assert the dialog is still open with the text intact, then clear the field and repeat expecting it to close.",
      threshold: "With non-empty input, after a backdrop click the dialog is still visible and the field value is unchanged (or a confirmation prompt appears and the value is preserved); with an empty form the same click closes the dialog.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-104",
    category: "modals",
    title: "Focus escapes the dialog",
    why: "Pressing Tab walks out of the dialog into the page behind it, where keyboard users can't see what they're on.",
    fix: "Open it with dialog.showModal(), which makes the page behind inert, so Tab cycles through the dialog's own controls.",
    detection: {
      tier: "behavior",
      check: "Open the dialog, then press Tab and Shift+Tab at least twice the number of focusable elements it contains, recording document.activeElement after each press. Assert focus never lands on the page behind.",
      threshold: "After every key press, document.activeElement is inside the dialog or is document.body (focus handed to browser UI); it is never an element outside the dialog.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-105",
    category: "modals",
    title: "A dialog taller than the screen",
    why: "The dialog is centered in a fixed overlay and can't scroll, so its top and its Save button sit off screen.",
    fix: "Cap the dialog's height, scroll its body, and pin the header and actions.",
    detection: {
      tier: "dom",
      check: "Open the dialog at 320x568 and at 320x256 (the WCAG 1.4.10 reflow equivalents of 320 CSS px wide and 400% zoom), and measure its bounding box and its action buttons. Assert everything needed is reachable.",
      threshold: "At both sizes the dialog's top >= 0 and bottom <= window.innerHeight, and every primary action button lies fully inside the viewport; the dialog body may scroll (scrollHeight > clientHeight with overflow-y auto or scroll).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-106",
    category: "modals",
    title: "A toast parked on top of the Save button",
    why: "The notification lands in the corner where the form's main action lives, and blocks it until it fades.",
    fix: "Place toasts away from primary actions, and make them short-lived and dismissible.",
    detection: {
      tier: "behavior",
      check: "Click Save in Playwright so the toast appears, then check that the toast's rectangle does not intersect the Save button's rectangle and that elementFromPoint at the Save button's center returns Save itself. Also confirm the toast has a working dismiss control.",
      threshold: "Intersection area between the toast and every primary action button is 0px, elementFromPoint at the button center is the button or its descendant, and the toast contains a dismiss button that removes it when clicked.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-107",
    category: "modals",
    title: "Two menus open at once",
    why: "Opening one menu leaves the other open, so they stack and fight over the same space.",
    fix: "Opening a menu closes any other, and clicking outside or pressing Escape closes it too.",
    detection: {
      tier: "behavior",
      check: "Open one menu, then open a second, and count menu triggers with aria-expanded true. Then press Escape, and in a repeat run click outside, and assert everything closes.",
      threshold: 'After opening the second menu, exactly 1 [aria-haspopup][aria-expanded="true"] remains; after Escape and after an outside click the count is 0.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-108",
    category: "modals",
    title: "A modal for a one-field edit",
    why: "Renaming a file covers the whole screen and hides the list the person was working in.",
    fix: "Edit in place: the row turns into a field, and Enter saves.",
    detection: {
      tier: "judgment",
      check: "Whether inline editing would serve better is a design judgment. As a pre-filter, open each dialog and count its visible editable controls (input, select, textarea, excluding hidden and buttons); a count of 1 marks a candidate.",
      threshold: null,
      question: "Could this single-field edit be done in place on the row or page without covering the person's context?",
      alternatives: []
    }
  },
  {
    id: "UI-109",
    category: "modals",
    title: "A tooltip that vanishes on the way to its link",
    why: "Hover the button, then try to click the link in the tooltip. It disappears as the pointer crosses the gap.",
    fix: "The tooltip stays open while the pointer is over it, the gap is bridged, and it waits a moment before closing.",
    detection: {
      tier: "behavior",
      check: "Hover the trigger, then move the pointer to the tooltip's link with mouse.move in at least 10 steps, asserting the tooltip stays visible at every step, then click the link.",
      threshold: "The tooltip is visible after every intermediate pointer position across the gap, and the link click succeeds (WCAG 1.4.13 requires hover content to stay visible while the pointer is over it).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-110",
    category: "modals",
    title: "Toasts that pile up",
    why: "Each upload gets its own toast, and five of them bury the page.",
    fix: "Group related events into one toast that updates as they arrive.",
    detection: {
      tier: "behavior",
      check: "Fire ten events in quick succession through the UI or a mocked network and count visible toasts in the live region. Assert the count is capped or grouped.",
      threshold: "At most 3 toasts are visible at once (the entry's about-three figure), or related events collapse into one toast whose text updates.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-111",
    category: "a11y",
    title: "Icon buttons with no names",
    why: 'The buttons have no text and no label, so a screen reader announces "button" four times.',
    fix: "Give each one an aria-label (and a tooltip for sighted users) that names the action.",
    detection: {
      tier: "a11y-engine",
      check: "Load each page and state with icon-only controls, run axe-core restricted to the rules `button-name` and `link-name`, and fail on any violation.",
      threshold: "Zero violations of `button-name` and `link-name` (WCAG 4.1.2 Name, Role, Value; 2.4.4 Link Purpose).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: control-has-associated-label",
        "eslint-plugin-jsx-a11y: anchor-has-content"
      ]
    }
  },
  {
    id: "UI-112",
    category: "a11y",
    title: "A div pretending to be a button",
    why: "Click the field and press Tab. The styled div never takes focus, and Enter or Space can't press it.",
    fix: "A real button takes focus, is announced as a button, and works with Enter and Space.",
    detection: {
      tier: "dom",
      check: "In the rendered page, find every element whose computed `cursor` is `pointer` while its parent's is not, and which is not a native interactive element (a[href], button, input, select, textarea, summary) and has no interactive `role`. Assert each such element is also keyboard-focusable (`tabIndex >= 0`) and has an interactive `role`.",
      threshold: "Zero elements with `cursor: pointer` that are neither native interactive controls nor both focusable and given a role of button, link, tab, menuitem, checkbox or switch.",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: click-events-have-key-events",
        "eslint-plugin-jsx-a11y: no-static-element-interactions",
        "eslint-plugin-jsx-a11y: interactive-supports-focus"
      ]
    }
  },
  {
    id: "UI-113",
    category: "a11y",
    title: "Alt text that's just the filename",
    why: "A screen reader user hears the filename instead of what the chart shows.",
    fix: `Alt text says what the image shows and why it's there. Decorative images get alt="".`,
    detection: {
      tier: "dom",
      check: "In the rendered page, read the `alt` attribute of every `img` and fail any that looks like a filename or camera default. Also run axe-core `image-alt` to catch missing alt entirely.",
      threshold: "Zero `img` elements whose `alt` matches /\\.(jpe?g|png|gif|webp|avif|svg)$/i or /^(IMG|DSC|PXL|image|screenshot)[-_ ]?\\d+/i, and zero `image-alt` violations. Whether non-matching alt text is actually useful still needs a human.",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: alt-text",
        "eslint-plugin-jsx-a11y: img-redundant-alt"
      ]
    }
  },
  {
    id: "UI-114",
    category: "a11y",
    title: "Status changes no one hears",
    why: '"Saved" appears on screen, but nothing tells assistive technology that anything changed.',
    fix: 'Put status text in a role="status" region, so screen readers announce it without moving focus.',
    detection: {
      tier: "behavior",
      check: "Load the page, confirm a live region (`[role=status]`, `[role=alert]` or `[aria-live]`) already exists in the DOM, trigger the save action, then assert that region's text content now contains the status message. Run the assertion without moving focus.",
      threshold: "The live region exists before the action (a region inserted together with its text is often not announced) and its `textContent` contains the new status text within the assertion timeout, while `document.activeElement` is unchanged.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-115",
    category: "a11y",
    title: "Motion that ignores reduced-motion settings",
    why: "The banner bounces forever, even when the system asks for reduced motion. Constant motion can cause nausea and pulls attention from reading.",
    fix: "Animate only under prefers-reduced-motion: no-preference, keep it subtle, and let it stop. This one pulses three times.",
    detection: {
      tier: "dom",
      check: "Emulate `reducedMotion: 'reduce'` in Playwright (page.emulateMedia), load the page, wait for it to settle, and list `document.getAnimations()` entries whose `playState` is 'running'. Fail any whose iterations are `Infinity` or whose total duration exceeds 5000 ms.",
      threshold: "Zero running animations with infinite iterations or total duration over 5000 ms under `prefers-reduced-motion: reduce` (5 s is the auto-moving content limit in WCAG 2.2.2 Pause, Stop, Hide).",
      question: null,
      alternatives: [
        "stylelint-plugin-no-unsupported-browser-features is unrelated; instead use stylelint: declaration-property-value-disallowed-list to ban `animation-iteration-count: infinite` outside a reduced-motion guard"
      ]
    }
  },
  {
    id: "UI-116",
    category: "a11y",
    title: "Heading levels picked for their size",
    why: "Levels were chosen by font size, so the outline skips levels and doesn't match the page structure, and screen reader users can't navigate by it.",
    fix: "Choose levels by structure, then style them however the design needs.",
    detection: {
      tier: "a11y-engine",
      check: "Run axe-core on each page with rules `heading-order`, `empty-heading` and `page-has-heading-one` enabled (heading-order is tagged best-practice, so include that tag). Fail on any violation.",
      threshold: "Zero violations of `heading-order`, `empty-heading` and `page-has-heading-one`; no heading level is skipped when descending (h2 to h4 fails).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: heading-has-content"
      ]
    }
  },
  {
    id: "UI-117",
    category: "a11y",
    title: '"Click here" links',
    why: "Screen reader users often jump from link to link, and out of context these links all say the same nothing.",
    fix: "Make the link text say where it goes, so it reads correctly in a list of links.",
    detection: {
      tier: "dom",
      check: "In the rendered page, compute each link's accessible name (aria-label if present, else its text content) and compare it, lowercased and trimmed, against a deny list of generic phrases. Also flag any two links that share a name but have different `href` values.",
      threshold: "Zero links whose name is in {click here, here, read more, more, learn more, link, this, details, continue} unless the link has an `aria-describedby` or `aria-labelledby` adding the missing context, and zero same-name links pointing to different URLs (WCAG 2.4.4 Link Purpose in Context).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: anchor-ambiguous-text",
        "axe-core: identical-links-same-purpose (reports as needs-review, tagged WCAG AAA)"
      ]
    }
  },
  {
    id: "UI-118",
    category: "a11y",
    title: "Tab order that zigzags",
    why: "CSS moved the fields around, but Tab still follows the source order, so focus jumps across the layout.",
    fix: "Match the source order to the visual order, and never use a positive tabindex.",
    detection: {
      tier: "behavior",
      check: "For each form or container under test, press Tab repeatedly and record the bounding rect of each focused element. Assert the focus sequence never moves upward within a single-column container, and run axe-core `tabindex` to catch positive values.",
      threshold: "For each stop in a single-column container, `rect.top` is not less than the previous stop's `rect.top`; zero elements with `tabindex` greater than 0 (axe `tabindex`); in multi-column layouts the sequence must follow reading order (row by row for left-to-right, top to bottom).",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: tabindex-no-positive",
        "stylelint: declaration-property-value-disallowed-list to review uses of `order`"
      ]
    }
  },
  {
    id: "UI-119",
    category: "a11y",
    title: "A session timeout with no warning",
    why: "The session ends with no warning, so slow typists and screen reader users lose what they wrote.",
    fix: "Warn before the time runs out, let people extend it, and save drafts.",
    detection: {
      tier: "behavior",
      check: "Install Playwright's clock (`page.clock.install`), fill a form with a draft, then `fastForward` to just before the session's configured expiry, stubbing the server's session-expiry response with `page.route`. Assert a dialog with an extend action appears, activate it, and assert the draft is still present and the session continues.",
      threshold: "A `role=dialog` or `role=alertdialog` containing an extend button appears at least 20 seconds before expiry (WCAG 2.2.1 Timing Adjustable), the draft field's value is unchanged after extending, and the draft is still recoverable after expiry (for example restored on reload).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-120",
    category: "a11y",
    title: "No way to skip the navigation",
    why: "Keyboard users tab through every navigation link on every page before reaching the content.",
    fix: 'Make the first Tab stop a "Skip to main content" link that appears when it gets focus. Point it at the main element and give that element tabindex="-1", so the jump moves focus and not only the view.',
    detection: {
      tier: "behavior",
      check: 'Load the page, press Tab once, and assert the focused element is an in-page link (`a[href^="#"]`) that is visible in the viewport once focused. Press Enter and assert `document.activeElement` is the link\'s target (or inside it) and the target is the main landmark.',
      threshold: 'The first Tab stop is an `a[href^="#"]` with a non-zero bounding box inside the viewport when focused; after Enter, `document.activeElement` is the `main` element (or a descendant) the href points to; axe `bypass` and `skip-link` report zero violations.',
      question: null,
      alternatives: [
        "axe-core: skip-link"
      ]
    }
  },
  {
    id: "UI-121",
    category: "touch",
    title: "Actions that only appear on hover",
    why: "Edit and Delete show up when the pointer hovers a row. A phone has no hover, so on a phone those actions don't exist.",
    fix: "Give every row a visible menu button, and reveal hover-only extras inside @media (hover: hover).",
    detection: {
      tier: "dom",
      check: "Open the page in a Playwright context using a mobile device descriptor with `hasTouch: true` and `isMobile: true`, and first assert `matchMedia('(hover: none)').matches` is true. Without hovering, assert every row exposes at least one visible action control.",
      threshold: "Every row has at least one button or role=button with computed `display` not none, `visibility` visible, `opacity` greater than 0, and a bounding box of at least 24x24 CSS px (WCAG 2.5.8) that opens its actions, with no hover applied.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list to review `opacity: 0` rules set under `:hover` ancestors"
      ]
    }
  },
  {
    id: "UI-122",
    category: "touch",
    title: "The keyboard covers the field you're typing in",
    why: "The on-screen keyboard slides over the focused field, so people type without seeing what they type.",
    fix: "Let the layout resize with the keyboard (interactive-widget=resizes-content) or scroll the focused field into view.",
    detection: {
      tier: "judgment",
      check: "Pre-filter statically by grepping the viewport meta for `interactive-widget` and the source for `scrollIntoView` or `visualViewport` handlers on focus; their absence only narrows where to look. Playwright cannot raise a real on-screen keyboard, so the visible result needs a person.",
      threshold: null,
      question: "With the on-screen keyboard open and the lowest form field focused on a phone, is the whole field and its text visible above the keyboard?",
      alternatives: []
    }
  },
  {
    id: "UI-123",
    category: "touch",
    title: "A 100vh section hides its button under the toolbar",
    why: "100vh is the height with the browser's toolbars hidden, so on first load the bottom of the section, and its button, sit under them.",
    fix: "Use 100dvh (or 100svh) so the section fits the space that's actually visible.",
    detection: {
      tier: "static",
      check: "Grep stylesheets, inline styles and utility-class markup for full-height declarations using `vh`, and fail any `100vh` that has no `100dvh` or `100svh` declaration for the same property in the same rule.",
      threshold: "Zero matches of /(min-|max-)?height:\\s*100vh/ in a rule lacking a following `height: 100dvh` or `100svh` fallback pair, and zero uses of the Tailwind classes `h-screen` or `min-h-screen` on full-page containers without a `dvh` variant (such as `h-dvh`).",
      question: null,
      alternatives: [
        'stylelint: declaration-property-value-disallowed-list (for example {"/height/": ["/100vh/"]})',
        "Tailwind: h-dvh and min-h-dvh utilities"
      ]
    }
  },
  {
    id: "UI-124",
    category: "touch",
    title: "The wrong keyboard for the field",
    why: "A plain text field for a six-digit code brings up the full letter keyboard.",
    fix: 'inputmode="numeric" brings up the number pad, and autocomplete="one-time-code" offers the code from the text message.',
    detection: {
      tier: "dom",
      check: "In the rendered page, select every text input whose `name`, `id`, `autocomplete` or label text matches code, otp, pin, zip, postal, phone or card number, and read its `type`, `inputmode` and `autocomplete` attributes. Run axe-core `autocomplete-valid` for the autocomplete values.",
      threshold: 'Every one-time-code field has `inputmode="numeric"` and `autocomplete="one-time-code"`; every phone field has `type="tel"` or `inputmode="tel"`; every other numeric-only field has `inputmode="numeric"`; zero `autocomplete-valid` violations.',
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: autocomplete-valid"
      ]
    }
  },
  {
    id: "UI-125",
    category: "touch",
    title: "Small input text makes the page zoom",
    why: "Text under 16px in a field makes iOS Safari zoom in when it gets focus, and the page stays zoomed and cropped afterward.",
    fix: "Give form fields at least 16px text, so focusing one never zooms the page.",
    detection: {
      tier: "dom",
      check: "In the rendered page, read the computed `font-size` of every visible `input` (excluding checkbox, radio, range, file, hidden, button types), `select` and `textarea`, at a mobile viewport such as 390x844.",
      threshold: "Computed `font-size` >= 16px for every such control (iOS Safari zooms on focus below 16px).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list to ban small `font-size` on form controls"
      ]
    }
  },
  {
    id: "UI-126",
    category: "touch",
    title: "Swipe as the only way to delete",
    why: "Deleting a message means swiping left, and nothing on screen says so.",
    fix: "Keep the swipe as a shortcut, and offer a visible way too, like a Select mode.",
    detection: {
      tier: "judgment",
      check: "Narrow where to look with a static grep for swipe handling (`touchstart`, `touchmove`, `pointermove` handlers, or a swipe-gesture library) on list rows. Then compare each swipe action against the controls the row exposes.",
      threshold: null,
      question: "Can every action that is available by swiping a row (such as delete) also be done through a visible control that works with a keyboard or a single tap?",
      alternatives: []
    }
  },
  {
    id: "UI-127",
    category: "touch",
    title: "Tabs under the home indicator",
    why: "The tab bar sits flush with the bottom edge, so the system's home indicator runs through the labels and steals taps.",
    fix: "Set viewport-fit=cover and pad fixed bars with env(safe-area-inset-bottom).",
    detection: {
      tier: "static",
      check: "Grep stylesheets and inline styles for every rule that combines `position: fixed` (or `sticky`) with `bottom: 0`, and require `env(safe-area-inset-bottom)` in that rule's padding or offset. Also require the viewport meta to contain `viewport-fit=cover`.",
      threshold: "Zero fixed or sticky bottom-anchored rules lacking `env(safe-area-inset-bottom)`, and the viewport meta contains `viewport-fit=cover`.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list to flag `bottom: 0` for review"
      ]
    }
  },
  {
    id: "UI-128",
    category: "touch",
    title: "An embedded map that traps scrolling",
    why: "Swiping up over the map pans the map instead of scrolling the page, and the map fills the screen.",
    fix: "Make one-finger swipes scroll the page, and pan the map with two fingers or after a tap.",
    detection: {
      tier: "behavior",
      check: "At a mobile viewport with `hasTouch: true`, make the page scrollable past the map, then dispatch a one-finger swipe that starts inside the map (via a CDP session's `Input.dispatchTouchEvent`, since Playwright's `touchscreen` only taps). Assert `window.scrollY` changes.",
      threshold: "After a 200px upward one-finger swipe starting on the map, `window.scrollY` increases by at least 100px; the map's own view must not be the only thing that moved.",
      question: null,
      alternatives: [
        "Google Maps JavaScript API: option `gestureHandling: 'cooperative'`",
        "Mapbox GL JS: option `cooperativeGestures`"
      ]
    }
  },
  {
    id: "UI-129",
    category: "touch",
    title: "Autocorrect mangles an email address",
    why: 'The email field is a plain text input, so the phone capitalizes the first letter and "corrects" the domain.',
    fix: 'type="email" with autocapitalize="none" and spellcheck="false" leaves the address alone.',
    detection: {
      tier: "dom",
      check: "In the rendered page, select every input whose `name`, `id`, `autocomplete` or label matches email and assert its `type`, `autocapitalize`, `spellcheck` and `autocomplete` attributes.",
      threshold: 'Every email field has `type="email"`, `autocapitalize="none"` (or `off`), `spellcheck="false"`, and `autocomplete="email"` (or `username` on a sign-in form).',
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: autocomplete-valid"
      ]
    }
  },
  {
    id: "UI-130",
    category: "touch",
    title: 'A full-screen "Get the app" wall',
    why: "The page someone opened is hidden behind an app pitch, with the way to continue in tiny gray text.",
    fix: "Use a slim, dismissible banner and show the page they asked for.",
    detection: {
      tier: "dom",
      check: "Open the site in a fresh Playwright context (no cookies or storage) at 375x812 with `isMobile: true`, locate the page's primary heading in the main content, and check that nothing covers it. Do not click any prompt first.",
      threshold: "`document.elementFromPoint` at the center of the main-content `h1` returns the heading or one of its descendants, its bounding box is inside the viewport, and `document.body` computed `overflow` is not `hidden`.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-131",
    category: "i18n",
    title: "Tabs sized for English break in German",
    why: 'The tabs were sized for "Overview, Settings, Alerts". German labels run much longer, and they collide.',
    fix: "Size tabs to their content and let the bar wrap or scroll. Test with long locales or pseudo-localized text.",
    detection: {
      tier: "dom",
      check: "At a 320px viewport, replace each tab label's text with a string 40% longer than the original (or load the German locale), then measure each tab. Assert tab labels are not clipped and tabs do not overlap.",
      threshold: "For every `[role=tab]`, `scrollWidth <= clientWidth` (no clipped or ellipsized text), and no two tab bounding rects overlap (intersection area 0); the tab bar itself may scroll or wrap. 40% growth is the pseudo-localization margin from the entry.",
      question: null,
      alternatives: [
        "pseudo-localization via the i18n library's pseudo-locale setting"
      ]
    }
  },
  {
    id: "UI-132",
    category: "i18n",
    title: "Plurals built by gluing strings",
    why: 'Strings built as count plus "messages" are wrong for one, and many languages have more plural forms than English.',
    fix: "Use Intl.PluralRules or your i18n library's plural syntax, and treat zero as its own case.",
    detection: {
      tier: "static",
      check: "Grep application source (excluding tests and locale files) for hand-built plural patterns. Fail on any match not routed through `Intl.PluralRules` or the i18n library's plural syntax.",
      threshold: `Zero matches of /\\+\\s*['"]s['"]/, /(count|total|length|n)\\s*[=!]==?\\s*1\\s*\\?\\s*['"\`]/, or template literals appending a plural suffix after an interpolated count such as /\\$\\{[^}]*(count|total)[^}]*\\}\\s+\\w+s\\b/.`,
      question: null,
      alternatives: [
        "eslint-plugin-formatjs: enforce-plural-rules (for ICU messages)"
      ]
    }
  },
  {
    id: "UI-133",
    category: "i18n",
    title: "A right-to-left language in a left-to-right layout",
    why: "The Arabic labels sit in a left-to-right layout, aligned to the wrong side, with chevrons pointing the wrong way.",
    fix: 'Set dir="rtl", use logical properties like margin-inline-start, and mirror directional icons.',
    detection: {
      tier: "static",
      check: "Grep stylesheets, inline styles and utility classes for physical-direction properties and replace them with logical ones. Fail on each match outside an explicit allowlist (for example intentional transforms).",
      threshold: "Zero matches of /(margin|padding|border)-(left|right)\\b/, /\\b(left|right)\\s*:/ (as a positioning property), /text-align:\\s*(left|right)/ and /float:\\s*(left|right)/, and zero Tailwind `ml-`, `mr-`, `pl-`, `pr-`, `text-left`, `text-right` classes where `ms-`, `me-`, `ps-`, `pe-`, `text-start`, `text-end` apply.",
      question: null,
      alternatives: [
        "stylelint-use-logical: csstools/use-logical",
        "stylelint: property-disallowed-list"
      ]
    }
  },
  {
    id: "UI-134",
    category: "i18n",
    title: "Forms that require a last name",
    why: "Many people have one name, or names that don't split into first and last. This form turns them away.",
    fix: "Use one full-name field, plus an optional field for what to call them.",
    detection: {
      tier: "dom",
      check: "In the rendered sign-up and profile forms, select inputs whose `name`, `id`, `autocomplete` or label matches last name, surname or family name, and assert none is required. Prefer a single full-name field.",
      threshold: 'Zero inputs matching /last[_-]?name|surname|family[_-]?name/i or `autocomplete="family-name"` that have `required` or `aria-required="true"`.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-135",
    category: "i18n",
    title: "Currency formatted for the wrong country",
    why: 'On a German page, a comma marks decimals, so "€1,234.50" reads like a typo or a price of about one euro.',
    fix: "Format money with Intl.NumberFormat for the reader's locale.",
    detection: {
      tier: "behavior",
      check: "Create a Playwright context with `locale: 'de-DE'` and load a page that shows a known price (for example 1234.5 EUR). Compare the displayed text with the `Intl.NumberFormat` output for that locale.",
      threshold: "Displayed price text, after normalizing U+00A0 and U+202F to a regular space, equals `new Intl.NumberFormat('de-DE', {style:'currency', currency:'EUR'}).format(1234.5)` (\"1.234,50 €\"); repeat for `ja-JP` with JPY.",
      question: null,
      alternatives: [
        "eslint: no-restricted-syntax to ban `.toFixed(2)` currency concatenation"
      ]
    }
  },
  {
    id: "UI-136",
    category: "i18n",
    title: "Flags for languages",
    why: `Flags stand for countries, not languages. Spanish isn't only Spain's, and a Portuguese speaker has to read English to find "Portuguese".`,
    fix: "List each language in its own name, with no flags.",
    detection: {
      tier: "static",
      check: "Grep the language-switcher source and assets for flag emoji and flag image references. Also fail switcher entries that are not written in their own language.",
      threshold: 'Zero matches of /\\p{Regional_Indicator}{2}/u in switcher markup, zero switcher images or classes whose path or name contains `flag`, and each switcher entry label is the language\'s own name (such as "Deutsch", "Español", "Português").',
      question: null,
      alternatives: [
        "grep -P '[\\x{1F1E6}-\\x{1F1FF}]{2}' for flag emoji"
      ]
    }
  },
  {
    id: "UI-137",
    category: "i18n",
    title: "An address form that assumes the US",
    why: "A UK address can't get past a required State field and a five-digit ZIP check.",
    fix: "Ask for the country first, then show that country's fields and formats.",
    detection: {
      tier: "behavior",
      check: "Load the address form and, for each of GB, JP and DE, select the country, fill only the fields the form then shows with a realistic local address (GB: postcode SW1A 1AA with no state; JP: 100-0001 with a prefecture; DE: 10115 with no state), and submit validation.",
      threshold: "`form.checkValidity()` is true and no validation message is visible for all three samples, with no field named state or ZIP marked required for GB or DE.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-138",
    category: "i18n",
    title: "Text baked into an image",
    why: "The banner's text is part of the picture, so it stays in English on the French site, can't be selected, and blurs when zoomed.",
    fix: "Put the text in HTML over the image, so it can be translated, selected, and scaled.",
    detection: {
      tier: "judgment",
      check: "Use a dom pre-filter: list every `img` with `naturalWidth` of at least 300px and every large `background-image` hero or banner, then inspect those. Axe cannot read pixels.",
      threshold: null,
      question: "Does any banner, hero or button image contain words that are not also present as live, translatable HTML text?",
      alternatives: []
    }
  },
  {
    id: "UI-139",
    category: "i18n",
    title: "Times with no time zone",
    why: "A time with no zone leaves every attendee guessing whose 3:00 it is.",
    fix: "Show times in the reader's zone and name it, with the organizer's time alongside.",
    detection: {
      tier: "behavior",
      check: "Create a Playwright context with `timezoneId: 'Asia/Tokyo'` and the app's locale, then load a page showing a known event instant (for example `<time datetime=\"2026-12-01T15:00:00Z\">`). Assert the visible text contains the converted time and a time zone name.",
      threshold: "Displayed text contains the hour and zone name from `Intl.DateTimeFormat(locale, {timeZone:'Asia/Tokyo', hour:'numeric', minute:'2-digit', timeZoneName:'short'}).formatToParts()` (or the `long` zone name), and a time with no zone designator fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-140",
    category: "i18n",
    title: "Accented names sorted after Z",
    why: "A plain sort compares character codes, so every accented name lands after Z.",
    fix: "Sort with Intl.Collator (or localeCompare), so É sorts with E.",
    detection: {
      tier: "dom",
      check: "Seed or load a sortable list with the names Eve, Émilie, Frank, Zed and Zoë, read the rendered text order, and compare it with a sort using `Intl.Collator` for the page locale.",
      threshold: "The rendered order equals `names.slice().sort(new Intl.Collator(locale).compare)` for locale `en` (Émilie and Eve adjacent, both before Zed); no accented name appears after Z.",
      question: null,
      alternatives: [
        "eslint: no-restricted-syntax to ban `.sort()` calls with no comparator"
      ]
    }
  },
  {
    id: "UI-141",
    category: "media",
    title: "Video that autoplays with sound",
    why: "The video starts playing, with sound, as the page loads. It startles people and talks over screen readers.",
    fix: "Wait for a click, or autoplay muted with captions and visible controls.",
    detection: {
      tier: "dom",
      check: "Launch Chromium with `--autoplay-policy=no-user-gesture-required`, load each page with no interaction, wait 5 seconds, then evaluate every `video` and `audio` element. Assert that any element that has the `autoplay` attribute or is not paused has `muted === true`.",
      threshold: "Zero `video`/`audio` elements that carry `autoplay` or are playing (`paused === false`) after 5 s with `muted === false` and `volume > 0`. Stricter than WCAG 1.4.2, which only requires a pause/stop or independent volume control once audio has played automatically for more than 3 seconds.",
      question: null,
      alternatives: [
        "axe-core: no-autoplay-audio (WCAG 1.4.2; often reports needs-review rather than a hard failure)"
      ]
    }
  },
  {
    id: "UI-142",
    category: "media",
    title: "A crop that cuts off the face",
    why: "The image is anchored to its bottom edge, so the crop keeps the shirt and loses the face.",
    fix: "Crop around a focal point (object-position, or a focus point stored per image), so the face stays in frame.",
    detection: {
      tier: "judgment",
      check: "No mechanical check can find a face, so render portrait and landscape test photos with the face off center at each breakpoint and review the crops. To narrow the search, grep stylesheets for `object-fit:\\s*cover` and confirm every avatar or portrait slot that uses it sets `object-position` or reads a per-image focal point.",
      threshold: null,
      question: "At every breakpoint, is the face fully inside the crop for each photo in a cropped avatar or portrait slot?",
      alternatives: []
    }
  },
  {
    id: "UI-143",
    category: "media",
    title: "Dark mode by inverting everything",
    why: "A blanket filter: invert() turns the interface dark, and turns photos into negatives.",
    fix: "Build dark mode from color tokens. Leave photos alone, or dim them slightly.",
    detection: {
      tier: "static",
      check: "Grep stylesheets and inline styles for an `invert(` filter on the root, body, a page wrapper, or any `img`, `picture`, `video` or `svg` selector. Any match is a failure unless the same rule set re-inverts media elements.",
      threshold: "Zero matches of the regex `filter\\s*:[^;}]*invert\\(` on `html`, `body`, a top-level wrapper, or media selectors, except where media elements are explicitly re-inverted with a second `invert(` filter (and that case goes to review).",
      question: null,
      alternatives: [
        'stylelint: declaration-property-value-disallowed-list with {"filter": ["/invert\\\\(/"]}'
      ]
    }
  },
  {
    id: "UI-144",
    category: "media",
    title: "A thumbnail stretched into a hero",
    why: "A small thumbnail stretched across a wide slot comes out soft and smeared.",
    fix: "Serve sizes that match the slot with srcset and sizes, and keep a large original.",
    detection: {
      tier: "dom",
      check: "In a Playwright context with `deviceScaleFactor: 2`, wait for every `img` to finish loading, then compare each image's `naturalWidth` with its rendered `clientWidth` multiplied by `devicePixelRatio`. Skip SVG sources.",
      threshold: "For every non-SVG `img` with `complete === true`, `naturalWidth >= clientWidth * devicePixelRatio` (a ratio of at least 1.0 intrinsic pixel per device pixel); `currentSrc` is the measured candidate.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-145",
    category: "media",
    title: "A broken image collapses the card",
    why: "When the image fails to load, the browser shows a tiny icon and the alt text, and the card loses its shape.",
    fix: "Reserve the image's space and show a neutral placeholder when it fails.",
    detection: {
      tier: "behavior",
      check: "Record each image card's bounding box on a normal load. Reload with `page.route` aborting or fulfilling every image request with a 404, then compare the boxes and check that no failed `img` is left bare.",
      threshold: "Each card's width and height with failed images are within 1 CSS px of the baseline, and every `img` with `complete === true` and `naturalWidth === 0` has a visible fallback (placeholder element or styled background) rather than only the browser's broken-image rendering.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-146",
    category: "media",
    title: "Video with no captions",
    why: "With no captions, the video tells deaf viewers nothing, and nothing to anyone watching with the sound off.",
    fix: "Ship captions with every video that has speech, and make the CC control easy to find.",
    detection: {
      tier: "a11y-engine",
      check: 'Run axe-core with the `video-caption` rule on every page that contains a `video` element. Fixing a failure means adding a `track` with `kind="captions"`.',
      threshold: "Zero `video-caption` violations (WCAG 1.2.2 Captions, Prerecorded). The rule checks that captions exist, not that they are accurate; accuracy is reviewed separately.",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: media-has-caption"
      ]
    }
  },
  {
    id: "UI-147",
    category: "media",
    title: "Images of every shape in one grid",
    why: "Each product photo keeps its own shape, so names and prices land at different heights.",
    fix: "Give every tile the same aspect-ratio and fill it with object-fit: cover.",
    detection: {
      tier: "dom",
      check: "Fill the grid with portrait, landscape and square test images, then measure each tile's media container and the top of its name text. Group tiles by visual row using their `getBoundingClientRect().top`.",
      threshold: "Within each row, every tile's media box has the same height and the name/price text tops are equal, each within 1 CSS px, at 320px and 1280px viewport widths.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-148",
    category: "media",
    title: "Icons from three different sets",
    why: "Hairline, filled, and heavy icons at different sizes sit side by side, and the toolbar looks assembled from parts.",
    fix: "Use one icon set, at one stroke weight and one size.",
    detection: {
      tier: "judgment",
      check: "Pre-filter statically by counting distinct icon packages in the dependency manifest and import statements (more than one is a flag), and in the DOM by comparing the computed `stroke-width`, `fill` and rendered size of every `svg` icon on a screen. Then review the icons side by side.",
      threshold: null,
      question: "Do all icons on the screen share one visual style (stroke weight, filled versus outline, corner treatment and size)?",
      alternatives: []
    }
  },
  {
    id: "UI-149",
    category: "media",
    title: "A hero image that fills the whole screen",
    why: "The hero takes the entire first screen, so there's no sign of anything below it.",
    fix: "Keep the hero short enough that the start of the content shows.",
    detection: {
      tier: "dom",
      check: "At 1366x768 and 375x667 viewports, measure the hero and the first content block after it, and assert that block starts far enough above the viewport bottom for a line of text to show without scrolling.",
      threshold: "At both viewport sizes, the first post-hero content block's `top` is at least one of its own computed `line-height` values above `window.innerHeight` (at least one line of content visible above the fold). A tighter cap such as a hero at most 80vh is a project choice, not a standard.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-150",
    category: "media",
    title: "A logo stuck in a white box",
    why: "The logo is a JPEG with a white background, so it sits in a white rectangle on the dark footer.",
    fix: "Use a transparent SVG logo, with a light version for dark backgrounds.",
    detection: {
      tier: "judgment",
      check: "Pre-filter statically: flag any logo image whose `src` matches `\\.jpe?g(\\?|$)` (JPEG cannot be transparent) and any logo with no dark-mode variant (`prefers-color-scheme` media query, `picture source[media]`, or an SVG using `currentColor`). Then render the page with `colorScheme: 'dark'` and look at the logo.",
      threshold: null,
      question: "In dark mode, does the logo sit directly on the page background with no visible rectangle behind it?",
      alternatives: []
    }
  },
  {
    id: "UI-151",
    category: "copy",
    title: "Errors that blame the person",
    why: `"You failed to enter a valid password" puts the fault on the person and doesn't help them fix it.`,
    fix: "Say what happened and what to do next, in a neutral voice.",
    detection: {
      tier: "judgment",
      check: "Run a regex over error-message strings (locale files or message catalogs) to list candidates for review: `\\b(invalid|illegal|wrong|bad|you (failed|must|forgot|entered|didn't))\\b`, case-insensitive. Review each hit, and each error without a hit, for blame and for a next step.",
      threshold: null,
      question: "Does each error message say what happened and what to do next, in a neutral voice that does not fault the person?",
      alternatives: []
    }
  },
  {
    id: "UI-152",
    category: "copy",
    title: "Settings written in internal jargon",
    why: "The labels use the team's internal terms, so people can't tell what the switches do.",
    fix: "Describe each setting by what it does for the person.",
    detection: {
      tier: "judgment",
      check: "In a Playwright run over the settings page, collect each control's accessible label and flag labels matching `\\b[a-z]+[A-Z]\\w*\\b`, `\\b\\w+_\\w+\\b`, or `\\b[A-Z]{2,}\\b` (camelCase, snake_case, acronyms), plus any label equal to a feature-flag key. Review the flagged list and the unflagged remainder.",
      threshold: null,
      question: "Can someone outside the team tell from each setting's label and description alone what it does for them?",
      alternatives: []
    }
  },
  {
    id: "UI-153",
    category: "copy",
    title: "Three words for one action",
    why: "The menu says Remove, the dialog says Delete, and the toast says Archived, so no one knows what actually happened.",
    fix: "Pick one term per action and use it everywhere.",
    detection: {
      tier: "judgment",
      check: "Extract every user-facing string (buttons, menu items, dialog text, toasts) from the strings files or the rendered DOM, and group them by project-defined synonym sets such as Delete/Remove/Trash/Discard/Archive. List each object type that appears under more than one term across surfaces.",
      threshold: null,
      question: "For each action, do the menu, the confirmation dialog and the result message all use the same one term?",
      alternatives: []
    }
  },
  {
    id: "UI-154",
    category: "copy",
    title: "A button that doesn't say what happens",
    why: `"Continue" on the last step of checkout doesn't say that pressing it spends money.`,
    fix: "Label the button with the outcome, including the amount.",
    detection: {
      tier: "dom",
      check: "On each step of the checkout and other destructive or payment flows, collect the accessible name of every `button`, `input[type=submit]` and `[role=button]`. Fail any name that is exactly a generic label, and fail a payment button whose name has no amount.",
      threshold: "Zero buttons whose trimmed, case-insensitive name matches `^(submit|ok|okay|yes|no|continue|next|confirm|done|go|proceed)$`; and every button that completes a payment has a name matching `[$€£¥]\\s?\\d` or the product's currency format.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-155",
    category: "copy",
    title: "Success messages that say nothing",
    why: `"Operation completed successfully" doesn't say what happened, or to what.`,
    fix: "Name the thing and the result, and offer the next step.",
    detection: {
      tier: "behavior",
      check: 'Perform each action with a unique, recognisable object name (for example "Quarterly report 7f3a"), then read the text of the resulting toast or status region.',
      threshold: "The message contains the unique object name and does not match `^\\W*(success|successful|done|saved|ok|operation completed successfully)\\W*$` (case-insensitive) for any success state.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-156",
    category: "copy",
    title: "Over-excited copy for a serious event",
    why: "Exclamation marks and cheerleading on a password change read as unserious, and a security notice needs to be trusted.",
    fix: "Keep a calm, plain tone, especially for security and money.",
    detection: {
      tier: "static",
      check: "Grep the string catalogs or templates for security, account, billing and payment messages for exclamation marks, emoji and cheerleading words, applying the pattern only to string values and not to code.",
      threshold: "Zero matches of `!|\\p{Extended_Pictographic}|\\b(awesome|yay|woohoo|oops|congrats|great news)\\b` (case-insensitive, Unicode flag) in strings used by password-change, security-alert, billing, payment and account-deletion messages.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-157",
    category: "copy",
    title: "A wall of text before a decision",
    why: "The point is buried in the middle of a long paragraph under a title that says nothing, and the buttons are generic.",
    fix: "Put the question in the title, the consequence in one line, and the outcomes on the buttons.",
    detection: {
      tier: "judgment",
      check: "Pre-filter in a Playwright run: for every `[role=dialog]` and `[role=alertdialog]`, record the heading text, the body word count, and the button names, and flag bodies longer than two sentences or generic button names (OK, Yes, Continue). Then review the flagged dialogs.",
      threshold: null,
      question: "Does the title state the question, the first line state the consequence, and each button name its outcome?",
      alternatives: []
    }
  },
  {
    id: "UI-158",
    category: "copy",
    title: '"Some items" when you know which',
    why: '"Some items could not be imported" leaves people to find the failures themselves.',
    fix: "Give the count, say which ones and why, and offer a way to fix them.",
    detection: {
      tier: "behavior",
      check: "Trigger a partial failure with a known number of items (for example import 10 items where 3 named items fail), then read the resulting message.",
      threshold: 'The message contains the failure count ("3") and the name of each failed item, and does not match `\\bsome (items|files|records|rows)\\b` (case-insensitive).',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-159",
    category: "copy",
    title: "Template variables leaking into the page",
    why: "Missing data shows up as raw placeholders, undefined, and NaN.",
    fix: "Give every variable a fallback, and write the sentence so it still reads well without the value.",
    detection: {
      tier: "dom",
      check: "Render each page and email-preview template with empty, null and undefined data, then search the rendered text and the `title`, `alt`, `placeholder` and `aria-label` attribute values for leaked placeholders.",
      threshold: "Zero matches of `\\{\\{|\\}\\}|\\$\\{|<%|\\[object Object\\]|\\bundefined\\b|\\bnull\\b|\\bNaN\\b` in `document.body.innerText` and those attribute values.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-160",
    category: "copy",
    title: "Jokes in a payment failure",
    why: "A cutesy message about a failed payment is no help to someone worried about money, and it doesn't say whether they were charged.",
    fix: "Be calm and specific: what failed, whether they were charged, and what to try next.",
    detection: {
      tier: "judgment",
      check: "Use `page.route` to make the payment request return a decline, then capture the failure message. Pre-filter by asserting it matches `\\bcharged\\b`, since a message that never says whether the customer was charged fails.",
      threshold: null,
      question: "Does the failure message say plainly what failed, whether the customer was charged, and what to try next, with no jokes, puns or cutesy phrasing?",
      alternatives: []
    }
  },
  {
    id: "UI-161",
    category: "overflow",
    title: "A badge parked on top of the title",
    why: "The “New” badge is absolutely positioned at a fixed offset, so a longer title runs underneath it.",
    fix: "Put the badge in the flow beside the title and let the row wrap, so neither covers the other.",
    detection: {
      tier: "dom",
      check: "At 320px, render each card with a very long title and the badge, then compute the intersection of the badge rect and each title line Range rect.",
      threshold: "Intersection area is 0 px squared for every title line.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-162",
    category: "alignment",
    title: "Controls of different heights lined up on their bottoms",
    why: "A tall select, a medium button, and a short link sit on a shared bottom edge, so their text lands on three different lines.",
    fix: "Align mixed-height controls on their centers, or better, give sibling controls one height.",
    detection: {
      tier: "dom",
      check: "Put an input, a select and a button in one row and read each control's bounding rect height.",
      threshold: "Max minus min height <= 1px across sibling controls in a row.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-163",
    category: "alignment",
    title: "A long label squeezes its icon",
    why: "The icon is a flex item that's allowed to shrink, so a long account ID crushes it into a sliver.",
    fix: "Give the icon flex-shrink: 0 and let the text wrap at a separator instead.",
    detection: {
      tier: "dom",
      check: "Measure each icon's bounding rect with a short label, then replace the label with a 60-character unbroken string and measure again.",
      threshold: "Icon width and height each change by <= 1px, and the width stays above 0.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-164",
    category: "navigation",
    title: "The nav highlights the wrong page",
    why: "The page says Billing, but the navigation still marks Reports as current, so the two signals disagree.",
    fix: "Derive the current item from the route that rendered the page, and mark it with aria-current=\\\"page\\\".",
    detection: {
      tier: "behavior",
      check: `Visit nested routes and deep links directly, and after client-side navigation and Back, then read the nav links. Assert exactly one aria-current="page" link and that its href matches the route's section.`,
      threshold: 'For every route in the route table: nav [aria-current="page"] count === 1 and its href equals the expected section path (also after page.goBack()).',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-165",
    category: "navigation",
    title: "A breadcrumb that skips a level",
    why: "Billing lives under Settings, but the breadcrumb jumps from Home straight to Billing, so there's no way back to Settings.",
    fix: "Show every ancestor, each one a link, ending with the current page as plain text.",
    detection: {
      tier: "dom",
      check: 'For each route in a table of expected ancestors, load the page and read the breadcrumb nav. Assert one link per ancestor in order and the last item is plain text marked aria-current="page".',
      threshold: 'Breadcrumb link texts and hrefs equal the expected ancestor list from the route table (no missing level); last item has no a[href] and aria-current="page".',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-166",
    category: "navigation",
    title: "A link that goes to #",
    why: "The link was wired up with href=\\\"#\\\" and a click handler. Middle-click opens a copy of the page, and if the script fails the page jumps to the top.",
    fix: "Use a real URL for navigation, and a button for anything that isn't navigation.",
    detection: {
      tier: "static",
      check: "Grep the markup and templates for anchors whose href is a bare fragment or javascript: URL, and replace them with real URLs or buttons.",
      threshold: `Zero matches of /href\\s*=\\s*["']#["']|href\\s*=\\s*["']javascript:/i in source.`,
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: anchor-is-valid"
      ]
    }
  },
  {
    id: "UI-167",
    category: "navigation",
    title: "A link that opens a new tab without saying so",
    why: "The report opens in a new tab with no warning, so the Back button stops working and screen reader users don't know they've changed tabs.",
    fix: "Open in the same tab by default. When a new tab is truly needed, say so in the link text and show an icon.",
    detection: {
      tier: "dom",
      check: 'Query every a[target="_blank"] on rendered pages and read its text content plus aria-label and visually hidden text. Assert the name includes a new-tab cue.',
      threshold: 'Every a[target="_blank"] has accessible text matching /new (tab|window)|opens in/i (WCAG technique G201 advisory).',
      question: null,
      alternatives: [
        "eslint-plugin-react: jsx-no-target-blank"
      ]
    }
  },
  {
    id: "UI-168",
    category: "navigation",
    title: "A jump link that lands under the sticky header",
    why: "“Jump to Billing” scrolls the heading to the very top, where the sticky header covers it, so it looks like the link went somewhere random.",
    fix: "Give jump targets scroll-margin-top equal to the header's height, so they land just below it.",
    detection: {
      tier: "behavior",
      check: `With a sticky header present, click each in-page a[href^="#"] link in Playwright, wait for scrolling to settle, and compare the target's top with the header's bottom.`,
      threshold: "For each jump link: target getBoundingClientRect().top >= sticky header getBoundingClientRect().bottom (0 px tolerance) after scroll settles.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-allowed-list for scroll-margin-top"
      ]
    }
  },
  {
    id: "UI-169",
    category: "focus",
    title: "A focus ring clipped by its container",
    why: "The button sits flush inside a box with overflow: hidden, so the part of the focus ring outside the button is cut off.",
    fix: "Leave room for the ring with padding inside the clipping box, or draw the ring inside the button with a negative outline-offset.",
    detection: {
      tier: "dom",
      check: "Tab to every focusable element and compute its ring rectangle: the element's `getBoundingClientRect()` expanded by the outline width plus a positive outline offset (or the box-shadow spread). Compare it with the padding-box rectangle of every ancestor whose computed `overflow` is not `visible`.",
      threshold: "The ring rectangle lies fully inside the clip rectangle of every ancestor with `overflow` set to `hidden`, `clip`, `auto` or `scroll`, with 0 px of the ring outside (checked on all four sides).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-170",
    category: "focus",
    title: "A closed drawer that still takes focus",
    why: "Click Menu, then press Tab. Focus lands on an invisible Delete account button inside the collapsed drawer.",
    fix: "Make the closed drawer inert (or hidden), so its controls leave the tab order until it opens.",
    detection: {
      tier: "behavior",
      check: "With the drawer closed, press Tab repeatedly through one full cycle of the page and record `document.activeElement` after each press. Assert none of them is inside the drawer container.",
      threshold: "Across a full Tab cycle (until focus returns to the first stop), 0 focus stops lie inside the closed drawer's container.",
      question: null,
      alternatives: [
        "axe-core: aria-hidden-focus (only catches regions marked aria-hidden, not visually hidden ones)"
      ]
    }
  },
  {
    id: "UI-171",
    category: "focus",
    title: "Closing a dialog drops focus on the floor",
    why: "Open the panel with the keyboard, then close it. Focus falls back to the top of the page, and keyboard users have to tab all the way back.",
    fix: "When a dialog closes, return focus to the control that opened it.",
    detection: {
      tier: "behavior",
      check: "Focus the opener button, open the dialog with Enter, then close it once with Escape and once with the close button. After each close, assert that the opener has focus.",
      threshold: "After each close method, `document.activeElement` is the opener element (and is not `body`).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-172",
    category: "focus",
    title: "Applying a filter throws away focus",
    why: "Press the filter with the keyboard. The list re-renders the whole toolbar, the focused button is replaced, and focus disappears.",
    fix: "Update the results without replacing the control, so focus stays where the person left it.",
    detection: {
      tier: "behavior",
      check: "Tab to a filter control, activate it with Enter or Space, wait for the results to update, then read `document.activeElement`. Compare it with the control that was focused before.",
      threshold: "After the update, `document.activeElement` is not `body` or null and is the same node, or a node with the same role and accessible name as the control used.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-173",
    category: "focus",
    title: "A dialog opens but focus stays behind it",
    why: "The dialog appears, but focus is still on the Delete button underneath, so the next Enter deletes something else.",
    fix: "Move focus into the dialog when it opens: to its first field, or to its least destructive button.",
    detection: {
      tier: "behavior",
      check: "Focus the opener, activate it with the keyboard, wait for the dialog to finish opening, and assert focus has moved into it. For destructive dialogs, also check the focused control's name.",
      threshold: "After opening, `dialog.contains(document.activeElement)` is true and `document.activeElement` is not the opener; for dialogs that confirm a destructive action, the focused control's accessible name does not match the destructive verb (Delete, Remove, Discard).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-174",
    category: "focus",
    title: "A sticky footer hides the focused field",
    why: "Tabbing down the form moves focus under the sticky total bar, so you're typing into a field you can't see.",
    fix: "Set scroll-padding-bottom to the footer's height, so the browser scrolls focused fields clear of it.",
    detection: {
      tier: "behavior",
      check: "At a 375px-wide viewport, press Tab through the form and after each press compare the focused element's bounding box with the bounding box of every `position: fixed` or `position: sticky` element on the page.",
      threshold: "For each focus stop, 0 px² of overlap with any fixed or sticky element (WCAG 2.2 SC 2.4.11 Focus Not Obscured, Minimum, only requires the element not be entirely hidden; 0 overlap is the stricter project target).",
      question: null,
      alternatives: [
        "Stylelint: declaration-property-value-allowed-list cannot require scroll-padding; grep for scroll-padding-bottom instead"
      ]
    }
  },
  {
    id: "UI-175",
    category: "focus",
    title: "A custom dropdown that ignores the arrow keys",
    why: "The menu was built from divs and only listens for clicks, so the keys a keyboard user would try do nothing.",
    fix: "Use a native select, or implement the listbox pattern: arrows move, Enter selects, Escape closes, and typing jumps to a match.",
    detection: {
      tier: "behavior",
      check: "Focus the trigger and press ArrowDown or Enter to open it, then drive ArrowDown, Enter, Escape and a typed letter. Assert each key produces the documented listbox response.",
      threshold: 'All of: the popup opens and the trigger reports `aria-expanded="true"`; ArrowDown changes the active option (`aria-activedescendant` or focused option); Enter selects it, updates the displayed value and closes the popup; Escape closes it and returns focus to the trigger; typing a letter moves to the next option starting with it.',
      question: null,
      alternatives: [
        "axe-core: aria-required-children, aria-input-field-name (structure and naming only, not key handling)"
      ]
    }
  },
  {
    id: "UI-176",
    category: "focus",
    title: "A button nested inside a link",
    why: "The Archive button sits inside the row's link. Clicking it also follows the link, and screen readers merge both into one muddled control.",
    fix: "Make the link and the button siblings. If the whole row should be clickable, stretch the link with a pseudo-element underneath the button.",
    detection: {
      tier: "dom",
      check: "Query the rendered DOM for interactive elements that have an `a[href]` ancestor, and for links inside buttons.",
      threshold: "`document.querySelectorAll('a[href] :is(button, input, select, textarea, a[href], [role=button], [role=link], [tabindex]:not([tabindex=\"-1\"]))')` and `button :is(a[href], button)` both return 0 elements (the HTML content model forbids interactive content inside `a`).",
      question: null,
      alternatives: [
        "axe-core: nested-interactive (does not flag a button inside an `a`; it flags interactive descendants of roles with presentational children such as button)"
      ]
    }
  },
  {
    id: "UI-177",
    category: "focus",
    title: "A disclosure that lies about its state",
    why: "The panel is open, but the toggle still says aria-expanded=\\\"false\\\" and points aria-controls at an ID that no longer exists.",
    fix: "Update aria-expanded every time the panel opens or closes, and point aria-controls at the real panel.",
    detection: {
      tier: "behavior",
      check: "Click and press Enter on each disclosure toggle, and after each toggle read `aria-expanded` and look up the element named by `aria-controls` with `document.getElementById`. Assert the attribute value, the target's existence and the target's visibility agree.",
      threshold: 'After every toggle, `aria-expanded` flips between "true" and "false", `document.getElementById(aria-controls)` is non-null, and the target is visible exactly when `aria-expanded === "true"`.',
      question: null,
      alternatives: [
        'axe-core: aria-valid-attr-value (skips `aria-controls` ids when `aria-expanded="false"`, so it misses some stale ids)'
      ]
    }
  },
  {
    id: "UI-178",
    category: "focus",
    title: "A label that isn't connected to its field",
    why: "The label's for attribute points at an old ID. Click the label: nothing happens, and screen readers announce an unnamed field.",
    fix: "Point for at the input's actual id (or wrap the input in the label). Clicking the label then focuses the field.",
    detection: {
      tier: "dom",
      check: "Evaluate every `label` and every form control on the rendered page: read `label.control` for each label and `labels.length` for each input, select and textarea. Then click each label and assert the matching control receives focus.",
      threshold: "Every `label` that is not a pure group caption has `label.control !== null`, every visible `input` (excluding hidden, submit and button types), `select` and `textarea` has `labels.length >= 1` or an `aria-label`/`aria-labelledby`, and clicking each label focuses its control.",
      question: null,
      alternatives: [
        "axe-core: label (passes when an `aria-label` masks a broken `for`)"
      ]
    }
  },
  {
    id: "UI-179",
    category: "formmech",
    title: "A helper button that submits the form",
    why: "A button inside a form defaults to type=\\\"submit\\\". Click “Formatting tips” and the half-written post is sent.",
    fix: "Give every button that isn't the submit button type=\\\"button\\\".",
    detection: {
      tier: "behavior",
      check: "For every non-submit helper button inside a form, fill the form's fields with valid values, click the button, and listen for a `submit` event and any network request on the form's action. Also press Enter in a text field and confirm the only submission comes from the designated submit control.",
      threshold: "Zero `submit` events and zero form-action requests are fired by clicking any helper button; each helper button has `button.type` equal to `button` (or `reset`) rather than the default `submit`.",
      question: null,
      alternatives: [
        "eslint-plugin-react: react/button-has-type"
      ]
    }
  },
  {
    id: "UI-180",
    category: "formmech",
    title: "Radio buttons with no question attached",
    why: "The question is a plain paragraph, so a screen reader announces “Email, radio button” without ever saying what's being asked.",
    fix: "Wrap the choices in a fieldset and put the question in its legend.",
    detection: {
      tier: "dom",
      check: "Group all `input[type=radio]` by `name` and, for each group, find the nearest `fieldset` ancestor and read its `legend` text, or else the nearest `[role=radiogroup]` and its accessible name from `aria-labelledby` or `aria-label`. Fail any group with no such named container.",
      threshold: "100% of radio groups (two or more radios sharing a `name`) sit inside a `fieldset` with a non-empty `legend` or a `[role=radiogroup]` with a non-empty accessible name.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-181",
    category: "formmech",
    title: "The wrong field marked invalid",
    why: "The message is about the email, but the red border and aria-invalid landed on the name field above it.",
    fix: "Mark the field the message is about, and connect the message to that field.",
    detection: {
      tier: "behavior",
      check: "Fill a form so exactly one field is invalid (for example a malformed email with a valid name), submit it, and read `aria-invalid` on every control. Assert the invalid control's `aria-invalid` is `true` and that the element referenced by its `aria-describedby` contains the error text.",
      threshold: 'Exactly one control has `aria-invalid="true"`, it is the control the message is about, and the message element is referenced by that control\'s `aria-describedby`; all other controls are not `aria-invalid="true"`.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-182",
    category: "formmech",
    title: "An error message the field doesn't know about",
    why: "The error is visible, but nothing ties it to the input, so a screen reader user hears “invalid” and never hears why.",
    fix: "Give the message an id and reference it from the input's aria-describedby.",
    detection: {
      tier: "behavior",
      check: "Trigger a validation error on a field, then assert the field's computed accessible description equals the visible error text. Use Playwright's `toHaveAccessibleDescription` on the control.",
      threshold: "The control's accessible description contains the full visible error message text, via `aria-describedby` (or `aria-errormessage`) pointing at an element that exists and is non-empty.",
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: aria-proptypes"
      ]
    }
  },
  {
    id: "UI-183",
    category: "formmech",
    title: "Autofill turned off for no reason",
    why: "autocomplete=\\\"off\\\" on an email field means the browser won't offer the address it already knows, so everyone types it by hand.",
    fix: "Leave autofill on and say what the field holds: autocomplete=\\\"email\\\", \\\"name\\\", \\\"street-address\\\", and so on.",
    detection: {
      tier: "static",
      check: "Grep markup and templates, case-insensitively, for `autocomplete` set to `off` on any input or enclosing form that collects a name, email, phone or address. Replace each with the matching autocomplete token.",
      threshold: `Zero matches of the pattern \`autocomplete\\s*=\\s*[{"']*\\s*["']off["']\` on, or inside a form containing, controls for name, email, telephone or address data (WCAG 1.3.5 token purposes).`,
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: autocomplete-valid",
        "axe-core: autocomplete-valid (validates token values only; it does not flag `off`)"
      ]
    }
  },
  {
    id: "UI-184",
    category: "formmech",
    title: "A date picker that accepts a date in the past",
    why: "Nothing stops a booking for last March, so the form accepts it and the mistake surfaces at the door.",
    fix: "Set min and max on the input, grey out impossible days in the picker, and say why a date was refused.",
    detection: {
      tier: "behavior",
      check: "Enter a date earlier than today into the date field, submit, and assert the form is refused with a visible reason. Also read the input's `min` and `max` attributes.",
      threshold: "For a date that must not be in the past, the input has a `min` attribute no earlier than today, `input.validity.rangeUnderflow` is true for the past date, no submission request is sent, and a visible message names the reason.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-185",
    category: "formmech",
    title: "A failed submit that clears the form",
    why: "One field was wrong, and the page reloaded with every field empty, so the person has to type it all again.",
    fix: "Keep every value after a failed submit, and mark only the field that needs fixing.",
    detection: {
      tier: "behavior",
      check: "Fill every field, make exactly one value invalid (or have the server reject it with a 4xx via `page.route`), submit, and read every field's value afterwards. Include selects, checkboxes and radios.",
      threshold: "After the failed submit, every field the person filled has the same value as before, and only the invalid field is marked with an error.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-186",
    category: "formmech",
    title: "A format hint that disappears as you type",
    why: "The only instruction is the placeholder, so it vanishes with the first keystroke, right when you need to check it.",
    fix: "Put the hint in visible text below the label, connected with aria-describedby.",
    detection: {
      tier: "dom",
      check: "For every input whose `placeholder` contains a digit, `@`, `(`, `MM`, `DD` or `YYYY` (a format example), resolve its `aria-describedby` ids and check they point to visible, non-empty text outside the input. Then type one character and re-check that the hint is still visible.",
      threshold: "Every format-bearing placeholder is duplicated by visible text referenced from `aria-describedby`, and that text's bounding box is non-empty and visible after typing a character; placeholder-only hints fail. This is a heuristic for what counts as a hint.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-187",
    category: "formmech",
    title: "A single choice with two answers selected",
    why: "A custom segmented control lost track of its state, so Monthly and Annual both look selected and both report themselves as checked.",
    fix: "Let one source of truth decide the selection, or use native radio buttons, which can't do this.",
    detection: {
      tier: "behavior",
      check: "Click each option of the single-choice control in turn, in several orders, and after each click count the options reporting selected.",
      threshold: 'After every click, exactly 1 option in the group has `aria-checked="true"` (or `:checked`, or `aria-pressed="true"` for toggle buttons used as a segmented control), and it is the option last clicked.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-188",
    category: "formmech",
    title: "“Required” in the label, but not in the code",
    why: "The label says required, but the input has no required attribute and nothing checks it, so an empty form goes through.",
    fix: "Add the required attribute (or validate on the server and client), so an empty field is caught and announced.",
    detection: {
      tier: "dom",
      check: "For every form control whose label text, including a visually hidden part, contains `required` or an asterisk, read its `required` property and `aria-required` attribute. Also submit with that field empty and confirm validation blocks the submission.",
      threshold: 'Every control labelled as required has `required` true (or `aria-required="true"` plus script validation that blocks an empty submit), and an empty submit sends no request and shows an error for that field.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-189",
    category: "async",
    title: "An old search result overwrites the new one",
    why: "Click the button to type “rep”. The request for “re” is slower and lands last, replacing the right results with stale ones.",
    fix: "Tag each request and ignore any response that isn't for the latest query, or cancel the old request with an AbortController.",
    detection: {
      tier: "behavior",
      check: "Use `page.route` to hold the response for the first query until the response for the second query has been fulfilled, then release the first. Assert the displayed results match the second query after both settle.",
      threshold: "After both responses have arrived, in either order, the rendered results and the input value both correspond to the most recent query.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-190",
    category: "async",
    title: "Saved, until the save fails",
    why: "The screen says Saved the moment you click, then the request fails, and nothing takes the message back.",
    fix: "Show Saving while the request runs. If it fails, replace the status with the failure, and keep the changes so the person can retry.",
    detection: {
      tier: "behavior",
      check: "Route the save request to a delayed response and then a 500 (and a network abort in a second run). Record the status text at the start, while the request is pending, and after the failure.",
      threshold: "The status never reads Saved (or equivalent) before a success response arrives; after a failure it shows an error message, the edited values remain in the fields, and a retry action is available.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-191",
    category: "async",
    title: "Undo brings back the wrong thing",
    why: "Remove Invoices, then click Undo. The list gets a second Quarterly report, and Invoices stays gone.",
    fix: "Undo restores the exact record that was removed, in its old position.",
    detection: {
      tier: "behavior",
      check: "Seed a list of five records, delete the third, press Undo, and compare the list. Repeat with two deletions queued and undo each.",
      threshold: "After Undo, the restored record has the same id and content as the deleted one and sits at its original index (third of five); with two deletions, each Undo restores the most recent removal exactly.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-192",
    category: "async",
    title: "Back throws away your edit without asking",
    why: "Change the title, then click Back. The edit is silently gone.",
    fix: "When there are unsaved changes, ask before leaving, and offer to keep editing.",
    detection: {
      tier: "behavior",
      check: "Change a field, then trigger leaving by clicking an in-app navigation link, calling `page.goBack()` and calling `page.goto` to another URL, listening for `dialog` events. Repeat once with no edit.",
      threshold: "With unsaved edits, each leave attempt shows a confirmation (a `beforeunload` dialog or a visible in-app confirm) offering to keep editing, and the URL and field value are unchanged until the person confirms; with no edit, no confirmation appears.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-193",
    category: "async",
    title: "A result count that doesn't follow the filter",
    why: "Click Unpaid. The list narrows to one invoice, but the count still says 3 results.",
    fix: "Compute the count from the same filtered data the list renders.",
    detection: {
      tier: "behavior",
      check: "Apply each filter and filter combination, including one that matches nothing, and compare the number in the count label with the number of rendered result rows.",
      threshold: "The number in the count label equals the number of rendered result rows after every filter change, including 0 for an empty result.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-194",
    category: "async",
    title: "Progress past 100%",
    why: "A retry counted some files twice, so the bar says 12 of 10 and overflows its track.",
    fix: "Clamp progress to its range, count completed items rather than events, and say what's happening near the end.",
    detection: {
      tier: "behavior",
      check: "Mock the progress source to deliver duplicate, retried and out-of-order events (for example 12 completion events for 10 files). Read the progressbar's `aria-valuenow` and `aria-valuemax`, the displayed text, and the fill element's width against its track.",
      threshold: "`aria-valuenow` is between 0 and `aria-valuemax` inclusive at every step, the displayed text never shows a completed count above the total, and the fill element's `getBoundingClientRect().width` is no greater than its track's.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-195",
    category: "async",
    title: "An error that vanishes when you click anything",
    why: "Click “Show comments”. The upload is still broken, but the error disappears because any click cleared it.",
    fix: "Keep an error visible until the problem is fixed or the person dismisses it.",
    detection: {
      tier: "behavior",
      check: "Trigger an error, then click an unrelated control, press Tab, scroll, and advance the clock with `page.clock.fastForward` well past any toast timeout. Assert the error stays visible after each step until the problem is fixed or its dismiss control is used.",
      threshold: "The error element remains visible after every unrelated click, Tab press, scroll and 60 seconds of simulated time, and disappears only when the cause is fixed or the dismiss control is activated.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-196",
    category: "async",
    title: "Looks disabled, but still works",
    why: "The button was greyed out with a class, not disabled. Click it and the half-finished report is published.",
    fix: "Disable it for real, and say what's missing. Better still, keep it enabled and explain on click.",
    detection: {
      tier: "behavior",
      check: 'Find controls that look disabled (computed `cursor: not-allowed`, `opacity` below 1, or a class containing `disabled`) but are not `:disabled`, click each, and record network requests and state changes. A control that is not natively disabled must set `aria-disabled="true"` and ignore activation.',
      threshold: 'Every control that looks disabled is either natively `:disabled` or has `aria-disabled="true"`, and clicking it or pressing Enter or Space on it causes zero requests and zero state changes (or shows the explanation).',
      question: null,
      alternatives: [
        "eslint-plugin-jsx-a11y: aria-proptypes"
      ]
    }
  },
  {
    id: "UI-197",
    category: "async",
    title: "A spinner that outlives the request",
    why: "The request failed two minutes ago, but nobody handled the error, so the spinner turns forever.",
    fix: "Handle failure and timeout as states of their own, with a message and a retry.",
    detection: {
      tier: "behavior",
      check: "Make the request fail (`route.abort` or a 500) in one run and never respond in another, using `page.clock` to advance time in the second. Assert the spinner is gone and a message with a retry control is shown.",
      threshold: "After a failed response the spinner element count is 0 within 1 second and a retry control is visible; for a hang, the same holds once simulated time passes the product's stated timeout.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-198",
    category: "async",
    title: "The list ignores the edit you just made",
    why: "The toast confirms the rename, but the list still shows the old name until you refresh.",
    fix: "Update the list from the save response (or refetch it), and briefly highlight the changed row.",
    detection: {
      tier: "behavior",
      check: "Rename or edit a record, wait for the success confirmation, and read that record's value in the list without reloading. Run once with the response delayed.",
      threshold: "The list shows the new value as soon as the success confirmation appears, with no page reload, and no stale value remains anywhere on the page.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-199",
    category: "values",
    title: "A real zero shown as missing",
    why: "The code treats 0 as falsy, so “no failed payments” renders as a dash, which reads as “unknown”.",
    fix: "Check for null or undefined, not falsiness. A zero is a value; show it.",
    detection: {
      tier: "behavior",
      check: "Mock the data source so a metric is `0` (and a second metric is `null`), then read the rendered text for each. Assert the zero renders as a number and the null renders as the missing-value placeholder.",
      threshold: "A value of 0 renders the text `0` (formatted, for example `$0.00` or `0%`), never a dash or empty string; `null` and `undefined` render the placeholder.",
      question: null,
      alternatives: [
        "eslint: no-implicit-coercion"
      ]
    }
  },
  {
    id: "UI-200",
    category: "values",
    title: "Numbers sorted like words",
    why: "Click Sort. The numbers are compared as strings, so 100 lands before 25 and 9 lands last.",
    fix: "Sort on the numeric value, or use Intl.Collator with numeric: true for labels that contain numbers.",
    detection: {
      tier: "behavior",
      check: "Seed a column with 2, 10, 100 and 9, click the sort header, read the cell texts in order and parse them. Click again for descending.",
      threshold: "Parsed values are strictly ascending (2, 9, 10, 100) after the first sort and strictly descending after the second.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-201",
    category: "values",
    title: "A sort arrow that points the wrong way",
    why: "The header says ascending, but the rows run from largest to smallest.",
    fix: "Set the arrow and aria-sort from the same state that sorted the rows.",
    detection: {
      tier: "behavior",
      check: "Click the sort header repeatedly and after each click read the header's `aria-sort`, the arrow's direction, and the first and last row values. Assert all three agree.",
      threshold: 'When `aria-sort="ascending"`, the first row\'s value is no greater than the last row\'s and the arrow indicates ascending; when `descending`, the reverse. Other sortable headers have `aria-sort="none"` or none.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-202",
    category: "values",
    title: "A masked number that shows every digit",
    why: "The account number is masked on the card, but the receipt line below prints all sixteen digits.",
    fix: "Mask on the server, so the full number never reaches the page, and use the same mask everywhere.",
    detection: {
      tier: "behavior",
      check: "Seed an account with a known full number, load every screen that shows it, and record all response bodies with `page.on('response')` and the page's rendered text and attributes. Search them for the full digit run, with and without separators.",
      threshold: "The full number appears in zero response bodies and zero rendered text nodes or attributes; every screen shows the identical mask format (for example last four digits only).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-203",
    category: "values",
    title: "A percentage with no base",
    why: "“Up 200%” sounds like a surge. It was 3 sign-ups going to 9.",
    fix: "Show the counts next to the percentage whenever the base is small or matters.",
    detection: {
      tier: "judgment",
      check: "As a pre-filter, extract every text node matching `\\d+(\\.\\d+)?%` and list it next to the nearest numbers in the same container. Review the list where a base is small.",
      threshold: null,
      question: "For each percentage change shown, can the reader see the underlying counts (such as 3 to 9) whenever the base is small enough that one unit would move the percentage noticeably?",
      alternatives: []
    }
  },
  {
    id: "UI-204",
    category: "values",
    title: "A negative amount that lost its sign",
    why: "The refund shows as $25.00 in red. Without color, or with a screen reader, it reads as a charge.",
    fix: "Keep the minus sign (−$25.00) or say “refund”. Color can reinforce the sign, not replace it.",
    detection: {
      tier: "behavior",
      check: "Seed a refund and a negative balance, load the screen, and read each amount's text content with all colour styling ignored. Assert it carries a sign or a word.",
      threshold: "The text of each negative amount begins with a minus sign (U+2212 or hyphen-minus) or is wrapped in parentheses, or is accompanied in the same text by the word refund or credit; it never equals the unsigned positive formatting.",
      question: null,
      alternatives: [
        "eslint: no-restricted-properties for Math.abs on display values"
      ]
    }
  },
  {
    id: "UI-205",
    category: "values",
    title: "Decimal hours shown as a clock time",
    why: "1.5 hours was formatted by gluing the decimal onto a colon, so the timesheet says 1:50 for an hour and a half.",
    fix: "Convert to hours and minutes before formatting, and label the units: 1 h 30 min.",
    detection: {
      tier: "behavior",
      check: "Seed durations of 1.5, 0.25 and 2.75 hours and read the rendered text for each.",
      threshold: "The text equals `1 h 30 min`, `15 min` and `2 h 45 min` respectively (or the product's labelled hours-and-minutes equivalent), and no value renders in `H:MM` form unless it is explicitly a clock time.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-206",
    category: "values",
    title: "An amount split from its unit",
    why: "In a narrow card, the line breaks between 120 and “minutes”, so the number and its unit end up on different lines.",
    fix: "Join the number and unit with a non-breaking space, or wrap the pair in white-space: nowrap.",
    detection: {
      tier: "dom",
      check: "At viewport widths of 320px and 200% text zoom, find text nodes matching a number, whitespace and a unit word, and use `Range.getClientRects` on the last character of the number and the first character of the unit. Fail each pair whose rects sit on different lines.",
      threshold: "For every number-unit pair, the tops of the two character rects differ by less than half the line height (same line) at 320 CSS px width; a pair joined by U+00A0 or inside `white-space: nowrap` cannot fail.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-207",
    category: "values",
    title: "Bold cells pretending to be headers",
    why: "The headers are ordinary cells in bold, so a screen reader can't tell which column or row a number belongs to.",
    fix: "Use th with scope=\\\"col\\\" for column headers and scope=\\\"row\\\" for row headers.",
    detection: {
      tier: "dom",
      check: "For each data table, fail it if it has no `th`, or if any `td` in the first row or first column has computed `font-weight` of 600 or more. Confirm each `th` has data cells to describe.",
      threshold: "Every data table (one not marked `role=presentation`) has `th` elements for its column or row headers, and zero bold `td` cells act as headers in the first row or column.",
      question: null,
      alternatives: [
        "axe-core: td-has-header (only checks tables larger than 3x3)",
        "axe-core: th-has-data-cells",
        "axe-core: scope-attr-valid"
      ]
    }
  },
  {
    id: "UI-208",
    category: "values",
    title: "Column headers that don't line up with their values",
    why: "The numbers are right-aligned, but their header is left-aligned, so the label floats over the wrong part of the column.",
    fix: "Align each header the same way as the values beneath it.",
    detection: {
      tier: "dom",
      check: "For each table column, compare the computed `text-align` of its header cell with the computed `text-align` of its body cells, resolving `start` and `end` against the element's `direction`. Skip tables using `colspan` or `rowspan`.",
      threshold: "Every header's resolved alignment equals the alignment of its column's body cells; a numeric column with a left-aligned header fails.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list"
      ]
    }
  },
  {
    id: "UI-209",
    category: "data",
    title: "Two y-axes that invent a correlation",
    why: "Revenue and support tickets share a chart with separate y-axes, each scaled so the lines overlap. The overlap is an artifact of the scaling, not a relationship.",
    fix: "Use two small charts that share an x-axis, or index both series to 100 at the start.",
    detection: {
      tier: "judgment",
      check: "Nothing mechanical shows whether an overlap is meaningful. As a pre-filter, find charts that render two value axes, for example by counting y-axis tick groups per chart, and review those.",
      threshold: null,
      question: "Would the two lines still appear to track each other if each axis started at zero, or does the overlap come only from how the axes are scaled?",
      alternatives: []
    }
  },
  {
    id: "UI-210",
    category: "data",
    title: "A legend far from the lines it names",
    why: "The legend sits under the chart in a row of colored dots, so reading the chart means bouncing between the lines and the key.",
    fix: "Label each line directly at its end, in the line's color.",
    detection: {
      tier: "judgment",
      check: "Direct labelling quality is a visual judgment. As a pre-filter, flag charts with two or more series that have a separate legend element and no text label within 40px of a line's end.",
      threshold: null,
      question: "With the legend covered, can you name every line from labels placed at the lines themselves?",
      alternatives: []
    }
  },
  {
    id: "UI-211",
    category: "data",
    title: "A rainbow scale for ordered data",
    why: "Rainbow colors have no natural order and uneven brightness, so yellow reads as a peak and red and violet look alike in grayscale.",
    fix: "Use a single-hue sequential scale that runs from light to dark, so more always looks like more.",
    detection: {
      tier: "dom",
      check: "For a sequential chart or heatmap, read each mark's fill and its data value, convert each fill to WCAG relative luminance, sort by value and check luminance runs in one direction. A single-hue judgment still needs a human eye.",
      threshold: "Sorted by value, relative luminance changes monotonically (no adjacent reversal greater than 0.01), so darker or lighter always means more.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-212",
    category: "data",
    title: "An export that strips leading zeros",
    why: "The CSV writes ZIP codes and account numbers as bare numbers, so the spreadsheet turns 02139 into 2139 and long IDs into 4.86E+15.",
    fix: "Export identifiers as an XLSX with text-formatted cells, or document importing the column as Text, and test the file by opening it in the spreadsheet your customers use.",
    detection: {
      tier: "behavior",
      check: "Seed a record with ZIP 02139 and a 16-digit ID, trigger the export in Playwright, save the download, and parse the file bytes. Assert each identifier is written so a spreadsheet will treat it as text, since Excel itself cannot be driven from the browser harness.",
      threshold: 'In the downloaded file the ZIP is exactly 02139 and the ID is exactly all 16 digits, written as an Excel text-forcing value (for example ="02139") or as a text-typed cell in an XLSX, never as a bare number.',
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-213",
    category: "data",
    title: "Printing the page prints everything but the content",
    why: "There's no print stylesheet, so the printout is two pages of navigation, a cookie banner, and a chat bubble, with the receipt on page three.",
    fix: "Add @media print rules that hide chrome, remove backgrounds, and show link URLs where they matter.",
    detection: {
      tier: "dom",
      check: "Call page.emulateMedia with media print on each printable page (receipt, invoice), then check that navigation and overlay regions are hidden and that the main content starts on the first printed page, using page.pdf to get a Letter or A4 page.",
      threshold: "Under print media, nav, [role=banner], [role=dialog] and known cookie and chat widgets compute to display none; the main content's top offset is less than one page height (1056px Letter, 1123px A4 at 96dpi); and the generated PDF has the content on page 1.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-214",
    category: "display",
    title: "A fixed-height header at 200% zoom",
    why: "The header has a fixed pixel height. Zoomed to 200%, the text grows, the header doesn't, and the navigation spills under the page content.",
    fix: "Size bars with padding and min-height, never a fixed height, and check the page at 200% zoom.",
    detection: {
      tier: "dom",
      check: "Load each page at a 640x800 CSS px viewport with deviceScaleFactor 2 (the layout a 1280px window has at 200% browser zoom). For every header, nav bar and toolbar, compare scrollHeight to clientHeight and check that every descendant's getBoundingClientRect lies inside the bar's rect, or that the bar is not clipping.",
      threshold: "For every bar element: scrollHeight <= clientHeight and no descendant's bottom edge exceeds the bar's bottom edge, at the 200% zoom layout (WCAG 1.4.4 Resize Text, 200%). Also fail if a bar with text has a computed height that is a fixed px value set by CSS height with overflow other than visible.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (disallow px values for height on header and nav selectors)"
      ]
    }
  },
  {
    id: "UI-215",
    category: "display",
    title: "Font sizes that ignore the reader's setting",
    why: "Text is sized in px, so someone who set a larger default font in their browser still gets 12px text.",
    fix: "Size text in rem, so it scales from the reader's chosen base size.",
    detection: {
      tier: "static",
      check: "Grep stylesheets and inline styles for font-size declarations in px, using the pattern `font-size\\s*:\\s*[\\d.]+px` (also `font:` shorthand with a px size). Fail on any match that is not on an allowlist of intentional fixed sizes.",
      threshold: "Zero matches of `font-size\\s*:\\s*[\\d.]+px` outside the allowlist; also no px or fixed font-size on the html or :root element, since that defeats rem scaling.",
      question: null,
      alternatives: [
        'stylelint: unit-disallowed-list with {"font-size": ["px"]}',
        "stylelint: declaration-property-unit-disallowed-list"
      ]
    }
  },
  {
    id: "UI-216",
    category: "display",
    title: "Pinch zoom turned off",
    why: "The viewport tag sets user-scalable=no and maximum-scale=1, so people who need to zoom in on a phone can't.",
    fix: "Leave zoom alone: width=device-width, initial-scale=1 is all the viewport tag needs.",
    detection: {
      tier: "a11y-engine",
      check: "Run axe-core on every page and report violations of the rule `meta-viewport`. As a static pre-filter, grep markup for `user-scalable\\s*=\\s*(no|0)` and `maximum-scale\\s*=\\s*[01](\\.\\d+)?\\b`.",
      threshold: "Zero `meta-viewport` violations: the viewport meta must not contain user-scalable=no (or 0) and must not set maximum-scale below 2 (WCAG 1.4.4 Resize Text, 200%).",
      question: null,
      alternatives: [
        "axe-core: meta-viewport-large (stricter, wants maximum-scale of at least 5)"
      ]
    }
  },
  {
    id: "UI-217",
    category: "display",
    title: "Custom checkboxes vanish in high-contrast mode",
    why: "The checkmark is a background image on a styled span. Windows high-contrast mode overrides colors, so the mark can vanish and checked and unchecked look the same.",
    fix: "Style a real input with accent-color or appearance, or draw the mark with a border or an SVG that uses currentColor.",
    detection: {
      tier: "behavior",
      check: "Call page.emulateMedia({ forcedColors: 'active' }), then for each custom checkbox or radio take an element screenshot unchecked, toggle it with a click, and take another screenshot. Assert the two screenshots are not identical.",
      threshold: "For every checkbox and radio control, the checked and unchecked screenshots under forced-colors: active differ in at least one pixel (a byte-identical pair fails).",
      question: null,
      alternatives: [
        "Static pre-filter: grep for `appearance\\s*:\\s*none` on input[type=checkbox|radio] and review each for a border, SVG or accent-color based mark"
      ]
    }
  },
  {
    id: "UI-218",
    category: "display",
    title: "A focus ring made of box-shadow",
    why: "Focus is drawn with box-shadow alone. High-contrast mode drops box-shadows, so keyboard users lose the focus indicator entirely.",
    fix: "Keep an outline (it can be transparent in normal mode, outline: 2px solid transparent), so forced colors can paint it.",
    detection: {
      tier: "behavior",
      check: "Call page.emulateMedia({ forcedColors: 'active' }), press Tab through every focusable element, and after each press read getComputedStyle(document.activeElement) outlineStyle and outlineWidth. Fail any element whose outline is absent.",
      threshold: "For every focused element, outline-style is not 'none' and outline-width >= 2px (2px matches the WCAG 2.4.13 focus appearance minimum, an AAA criterion); box-shadow alone does not count because forced-colors mode sets it to none.",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag `outline: none|0` in :focus and :focus-visible rules)"
      ]
    }
  },
  {
    id: "UI-219",
    category: "display",
    title: "Buttons that clip when text spacing increases",
    why: "Readers with dyslexia often widen letter and word spacing. The button's fixed width and nowrap label cut the text off.",
    fix: "Let controls grow with their content, and test with the WCAG text-spacing values: 1.5 line height, 2x paragraph spacing, 0.12em letter spacing, 0.16em word spacing.",
    detection: {
      tier: "dom",
      check: "Inject a stylesheet applying the WCAG 1.4.12 text-spacing overrides with !important to every element: line-height 1.5, letter-spacing 0.12em, word-spacing 0.16em, plus p { margin-bottom: 2em }. Then for every button, link, input and label assert nothing is clipped by comparing scrollWidth to clientWidth and scrollHeight to clientHeight.",
      threshold: "After the overrides, every element with overflow other than visible and every button or control has scrollWidth <= clientWidth and scrollHeight <= clientHeight, and no two adjacent text boxes' bounding rects overlap (WCAG 1.4.12: line height 1.5x, paragraph spacing 2x, letter spacing 0.12em, word spacing 0.16em).",
      question: null,
      alternatives: [
        "axe-core: avoid-inline-spacing (flags inline !important spacing that blocks the override)"
      ]
    }
  },
  {
    id: "UI-220",
    category: "display",
    title: "“Please rotate your device”",
    why: "The app refuses to work in landscape, which locks out anyone whose tablet is mounted on a wheelchair or a stand.",
    fix: "Support both orientations; reflow the layout instead of blocking it.",
    detection: {
      tier: "dom",
      check: "Load each screen at 375x812 and again at 812x375, and in the landscape run assert the main landmark is rendered and no rotate message appears. Also grep stylesheets for `orientation\\s*:\\s*(portrait|landscape)` blocks that set display:none or visibility:hidden, and markup text matching /rotate (your )?(device|phone|screen)/i.",
      threshold: "At 812x375 the main content's bounding rect has width and height > 0, document.body.innerText has no match for /rotate (your )?(device|phone|screen)/i, and the page text length is within 10% of the portrait run's (the 10% figure is a heuristic for hidden content). Conforms to WCAG 1.3.4 Orientation.",
      question: null,
      alternatives: [
        "axe-core: css-orientation-lock (run in the landscape viewport; catches CSS transforms that lock orientation)"
      ]
    }
  },
  {
    id: "UI-221",
    category: "display",
    title: "A page that scrolls in two directions at 320px",
    why: "A wide table sets the page's minimum width, so on a narrow screen or at 400% zoom people scroll sideways for every line of text.",
    fix: "Let text reflow to the viewport, and give wide tables their own horizontal scroll container.",
    detection: {
      tier: "dom",
      check: "Set the Playwright viewport to 320x640 and load each page, then evaluate document.documentElement.scrollWidth and clientWidth. For any page that fails, list elements whose getBoundingClientRect().right exceeds the viewport width.",
      threshold: "document.documentElement.scrollWidth <= document.documentElement.clientWidth (320px) on every page (WCAG 1.4.10 Reflow, 320 CSS px); wide tables must scroll inside their own overflow-x container instead.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-222",
    category: "display",
    title: "Native controls stay light in a dark theme",
    why: "The page is dark, but it never declares color-scheme, so scrollbars, selects, and date pickers render in their light default.",
    fix: "Declare color-scheme: light dark (or the meta tag), so the browser draws native controls to match.",
    detection: {
      tier: "dom",
      check: "Call page.emulateMedia({ colorScheme: 'dark' }) and read getComputedStyle(document.documentElement).colorScheme, and also look for a meta[name=color-scheme] element. For any page that has a dark appearance, assert the dark scheme is declared.",
      threshold: "For every page that renders a dark theme, the root element's computed color-scheme contains 'dark', or a meta[name=color-scheme] content value contains 'dark'; a computed value of 'normal' with no meta tag fails.",
      question: null,
      alternatives: [
        'Static pre-filter: grep stylesheets for `color-scheme\\s*:` and markup for `name="color-scheme"`'
      ]
    }
  },
  {
    id: "UI-223",
    category: "display",
    title: "Text-only zoom clips fixed-height rows",
    why: "Rows have a fixed height in px. Enlarge the text alone (Firefox, Safari, or the OS text size) and descenders and second lines are cut off.",
    fix: "Use padding and min-height, and let rows grow with their text.",
    detection: {
      tier: "dom",
      check: "After load, read the computed font-size of every element and set an inline style font-size of twice that value with !important on each, in one pass of reads then writes, to simulate 200% text-only enlargement. Then assert no element with overflow other than visible is clipping its content.",
      threshold: "After doubling text sizes, every element with computed overflow-x or overflow-y of hidden or clip, and every element with a fixed CSS height containing text, has scrollHeight <= clientHeight and scrollWidth <= clientWidth (WCAG 1.4.4 Resize Text, 200%).",
      question: null,
      alternatives: [
        "stylelint: declaration-property-value-disallowed-list (flag px values for height on text rows)"
      ]
    }
  },
  {
    id: "UI-224",
    category: "layers",
    title: "A dropdown trapped under the sticky header",
    why: "The menu sits in a stacking context with a lower z-index than the header, so no z-index on the menu itself can lift it above.",
    fix: "Render menus in a top layer (the popover attribute, or a portal at the end of the body), or fix the z-index scale at the stacking-context level.",
    detection: {
      tier: "behavior",
      check: "Open each menu or dropdown that opens near the top of the page, then for every menu item compute the center point of its getBoundingClientRect and call document.elementFromPoint at that point. Assert the returned element is the item or a descendant of the menu.",
      threshold: "For every visible menu item whose center lies inside the viewport, menu.contains(document.elementFromPoint(centerX, centerY)) is true; any item that returns the header or another element fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-225",
    category: "layers",
    title: "A transform breaks position: fixed",
    why: "The chat button is position: fixed, but a parent has a transform, which makes the parent its containing block. The button scrolls away with the content.",
    fix: "Keep fixed elements outside transformed ancestors (render them at the root), or move the transform to a sibling.",
    detection: {
      tier: "dom",
      check: "For every element whose computed position is 'fixed', record its getBoundingClientRect().top and left, call window.scrollTo(0, 600), and record them again. Also walk its ancestors and flag any with a computed transform, filter, backdrop-filter, perspective or contain value that is not 'none', or will-change containing transform.",
      threshold: "Each fixed element's top and left change by <= 1px after scrolling 600px (fail on a larger shift), and no ancestor has a computed transform, filter, backdrop-filter or perspective other than 'none'.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-226",
    category: "layers",
    title: "A scrollbar that shoves the layout sideways",
    why: "When the list grows long enough to scroll, the scrollbar appears and narrows the content, so everything jumps left by its width.",
    fix: "Reserve the space up front with scrollbar-gutter: stable.",
    detection: {
      tier: "dom",
      check: "Launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] so classic scrollbars take space, load a list short enough not to scroll, and record documentElement.clientWidth and the left and width of the main content rect. Then add rows until the page scrolls and record them again.",
      threshold: "documentElement.clientWidth and the main content's bounding rect left and width differ by <= 0.5px between the non-scrolling and scrolling states; getComputedStyle(document.documentElement).scrollbarGutter should begin with 'stable' as a pre-filter.",
      question: null,
      alternatives: [
        "Static pre-filter: grep for `scrollbar-gutter` on html or :root"
      ]
    }
  },
  {
    id: "UI-227",
    category: "layers",
    title: "A sticky header that stopped sticking",
    why: "position: sticky silently fails because an ancestor has overflow: hidden, which becomes the element's scroll container.",
    fix: "Remove overflow: hidden from the ancestors (overflow: clip clips without creating a scroll container).",
    detection: {
      tier: "dom",
      check: "For each element with computed position 'sticky', scroll the window (or its scroll container) by 400px and assert the element's getBoundingClientRect().top equals its computed top offset. Also list ancestors with overflow-x or overflow-y of hidden, auto or scroll that sit between the element and its intended scroller.",
      threshold: "After scrolling 400px past the element's natural position, |rect.top - parseFloat(computed top)| <= 1px for every sticky element, and no ancestor between it and the intended scroll container has a computed overflow other than visible or clip.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-228",
    category: "layers",
    title: "Opening a modal makes the page jump",
    why: "Locking scroll with overflow: hidden on the body removes the scrollbar, so the whole page shifts right by its width behind the dialog.",
    fix: "Use scrollbar-gutter: stable on the root, or pad the body by the scrollbar's width while it's locked.",
    detection: {
      tier: "behavior",
      check: "Launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] on a page tall enough to scroll, record the main content's getBoundingClientRect().left, open each modal, and record it again. Pre-filter by grepping for `overflow\\s*:\\s*hidden` applied to body or html in modal open code.",
      threshold: "The background content's left edge moves by <= 0.5px between the closed and open states; any horizontal shift fails.",
      question: null,
      alternatives: [
        "Static pre-filter: grep for `scrollbar-gutter` on the root element"
      ]
    }
  },
  {
    id: "UI-229",
    category: "layers",
    title: "Scroll hijacking",
    why: "A script replaces native scrolling with its own animation, so one flick of the wheel jumps a full section and the trackpad feels like it's fighting back.",
    fix: "Leave scrolling native. Use CSS scroll-snap lightly if sections must align, and never on long content.",
    detection: {
      tier: "static",
      check: "Grep source for wheel, mousewheel or touchmove listeners registered with { passive: false } or that call preventDefault on window, document or body, using patterns like `addEventListener\\(\\s*['\"](wheel|mousewheel|touchmove)['\"]` and `onwheel`. Also grep dependency manifests and imports for smooth-scroll libraries such as lenis, locomotive-scroll, fullpage.js and scrollify.",
      threshold: "Zero wheel, mousewheel or touchmove listeners that call preventDefault on document-level scrolling, and zero imports of the named scroll-takeover libraries unless explicitly approved.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-230",
    category: "layers",
    title: "A sideways scroller with no sign it scrolls",
    why: "The scrollbar is hidden and the last visible card ends exactly at the edge, so nothing suggests there are more cards to the right.",
    fix: "Let the next card peek past the edge, add a fade, or show arrows and a scrollbar.",
    detection: {
      tier: "judgment",
      check: "Use dom to list every element with overflow-x of auto or scroll whose scrollWidth > clientWidth and whose scrollbar is hidden (scrollbar-width: none or ::-webkit-scrollbar { display: none }), screenshot each unscrolled, and review those.",
      threshold: null,
      question: "On the unscrolled screen, does each horizontal scroller show a visible cue (a partly visible next item, an edge fade, an arrow, or a scrollbar) that more items exist off the right edge?",
      alternatives: []
    }
  },
  {
    id: "UI-231",
    category: "layers",
    title: "Back loses your place in the list",
    why: "Open item 48, press Back, and the list reloads at the top, so the person scrolls all the way down again.",
    fix: "Keep list state in the URL or history state, and restore the scroll position on return.",
    detection: {
      tier: "behavior",
      check: "Load a long list, scroll until item 48 is in view, record its bounding rect, click through to the item's page, then call page.goBack() and wait for the list to render. Assert the same item is visible in the viewport.",
      threshold: "After page.goBack(), the clicked item's getBoundingClientRect intersects the viewport, and window.scrollY differs from its pre-navigation value by <= 50px (a tolerance for content that loads in after restore; 0 is ideal).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-232",
    category: "layers",
    title: "A tooltip that slides behind the next card",
    why: "The card fades in with opacity, which creates a stacking context while the value is below 1, so its tooltip can't rise above the card next to it.",
    fix: "Render tooltips in the top layer, or keep stacking-context properties (opacity, transform, filter) off the tooltip's ancestors.",
    detection: {
      tier: "behavior",
      check: "Hover each tooltip trigger that sits near a neighbouring card, wait for the tooltip to be visible, and call document.elementFromPoint at the tooltip's center and at its corners that lie inside the viewport. Assert the result is the tooltip or one of its descendants.",
      threshold: "For every tooltip, tooltip.contains(document.elementFromPoint(x, y)) is true at its center and at each in-viewport corner (inset 2px); any point returning a neighbouring card fails.",
      question: null,
      alternatives: [
        "Static pre-filter: grep for the popover attribute or a top-layer portal for tooltips"
      ]
    }
  },
  {
    id: "UI-233",
    category: "layers",
    title: "A scroll area inside a scroll area",
    why: "The panel scrolls, and so does the page, and so does the code block inside the panel, so the wheel moves whichever one the pointer happens to be over.",
    fix: "Give the page one main scroll. Let inner regions grow instead, and scroll only content that truly can't fit, like a wide table.",
    detection: {
      tier: "dom",
      check: "For every element except html and body whose computed overflow-x or overflow-y is auto or scroll and whose scrollHeight or scrollWidth exceeds its clientHeight or clientWidth, walk up its ancestors in the same axis. Fail any such element that has an ancestor (including the viewport scroller) that is also scrollable in that axis.",
      threshold: "Zero scrollable elements nested inside another scrollable element in the same axis, other than an explicit allowlist (for example a wide table's own horizontal container).",
      question: null,
      alternatives: [
        "Static pre-filter: grep stylesheets for `overflow(-x|-y)?\\s*:\\s*(auto|scroll)` and review each inner match"
      ]
    }
  },
  {
    id: "UI-234",
    category: "rich",
    title: "An upload with no progress",
    why: "A 400 MB video upload shows a spinner and nothing else, so after a minute nobody knows whether it's working or stuck.",
    fix: "Show bytes sent, a percentage or time remaining, and a way to cancel.",
    detection: {
      tier: "behavior",
      check: "Open a CDP session and call Network.emulateNetworkConditions with a low uploadThroughput (for example 50 KB/s), then use setInputFiles with a generated large buffer and submit. Sample the DOM at 3 seconds and again 2 seconds later.",
      threshold: "Within 3 seconds of starting, a <progress> or [role=progressbar] element is visible, its value (or aria-valuenow) is strictly higher at the later sample, and a visible cancel control exists; a spinner alone fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-235",
    category: "rich",
    title: "A size limit revealed after the upload",
    why: "The 25 MB limit is checked on the server, so the person waits for the whole file to upload before learning it was too big.",
    fix: "State the limit next to the control and check the file size in the browser before sending anything.",
    detection: {
      tier: "behavior",
      check: "Register page.on('request') to count non-GET requests, then use setInputFiles with an in-memory buffer one byte larger than the stated limit. Assert an error appears and no upload request was sent, and assert the limit is stated in text near the control before any file is chosen.",
      threshold: "After selecting a file of limit + 1 byte, zero POST or PUT requests are issued, a visible error (role=alert or text near the control) appears within 1 second, and the control's label or hint text states the limit (a size with a KB, MB or GB unit) before selection.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-236",
    category: "rich",
    title: "Reordering that only works by dragging",
    why: "The list can only be reordered by dragging, which rules out keyboard users and many people with tremors or switch devices.",
    fix: "Add move up and move down buttons (or a menu), and announce the new position.",
    detection: {
      tier: "behavior",
      check: "Using only keyboard events (Tab, Shift+Tab, Enter, Space, arrow keys), reach the first list item's move-down control or reorder handle and activate it. Assert the visible item order changes and that a live region announces the new position.",
      threshold: "After keyboard-only activation, the list's item text order changes from [A, B, C] to [B, A, C] (the item moved exactly one position), and an element with aria-live or role=status contains text naming the new position.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-237",
    category: "rich",
    title: "A multi-select that hides what's selected",
    why: "Once closed, the control says “3 selected”, so checking which three means opening it and scrolling.",
    fix: "Show the selections as removable chips beside or below the control.",
    detection: {
      tier: "behavior",
      check: "Choose three options in the multi-select, close it with Escape, then read the visible text of the control's container without reopening it. Assert each chosen option's label appears there.",
      threshold: "All three selected option labels appear in the closed control's container innerText (or in chips adjacent to it); a summary such as '3 selected' without the labels fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-238",
    category: "rich",
    title: "A date range that ends before it starts",
    why: "Nothing stops an end date earlier than the start date, so the report runs on an empty range and comes back blank.",
    fix: "Constrain the end picker to dates after the start, and swap or flag inverted ranges.",
    detection: {
      tier: "behavior",
      check: "Enter a start date, then an end date earlier than it, and submit. Record network requests, the end field's min attribute and any visible error.",
      threshold: "At least one holds: the end input's min attribute equals the start value, or a visible error (role=alert or aria-invalid=true on the end field) appears and no request carrying the inverted range is sent, or the two values are swapped; a request sent with end < start fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-239",
    category: "rich",
    title: "A slider for an exact number",
    why: "Setting a budget of exactly $350 with a slider means nudging pixels, and many slider widgets skip values entirely.",
    fix: "Pair the slider with a number field, or use the field alone when the value must be precise.",
    detection: {
      tier: "judgment",
      check: "Use dom to list every input[type=range] and [role=slider] and whether a number or text input in the same field group shares its value, then review those without a paired input.",
      threshold: null,
      question: "For each slider whose value must be exact (such as a budget), can the person type that exact value into a paired field instead of dragging?",
      alternatives: []
    }
  },
  {
    id: "UI-240",
    category: "rich",
    title: "Scrolling the page changes a number field",
    why: "With a number input focused, the scroll wheel changes its value instead of scrolling, so a quantity of 2 quietly becomes 7.",
    fix: "Use type=\\\"text\\\" with inputmode=\\\"numeric\\\" for values that aren't amounts to nudge, or blur the field on wheel.",
    detection: {
      tier: "behavior",
      check: "In Chromium, for each input[type=number], focus it, move the mouse over it, call page.mouse.wheel(0, 100), and compare its value before and after. As a pre-filter, grep markup for `type=[\"']number[\"']` on fields that are not quantities to nudge.",
      threshold: "The input's value is identical before and after the wheel event for every number field that is not an intentional stepper.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-241",
    category: "rich",
    title: "A character limit you discover by hitting it",
    why: "The bio has a 160-character limit, but the counter appears only once you've gone over, after the person has written their best line.",
    fix: "Show the limit up front and count down as people type, with a polite live region near the end.",
    detection: {
      tier: "behavior",
      check: "For every input and textarea with a maxlength attribute, before typing, assert a visible counter element (found via aria-describedby or an adjacent sibling) states the limit or remaining count. Then type one character and assert the count decreases by one.",
      threshold: "Before any input, a visible element near each maxlength field shows a number equal to the maxlength or the remaining count; after typing one character, the displayed remaining count drops by exactly 1.",
      question: null,
      alternatives: [
        "Static pre-filter: grep `maxlength=` and flag fields with no aria-describedby"
      ]
    }
  },
  {
    id: "UI-242",
    category: "rich",
    title: "One-time code boxes that break paste",
    why: "Paste the code 482913 into the first box below. Only the 4 lands, because each box holds one character.",
    fix: "Use one input with autocomplete=\\\"one-time-code\\\" and inputmode=\\\"numeric\\\". Style it to look spaced if you like.",
    detection: {
      tier: "behavior",
      check: "Focus the first code box and dispatch a paste event (ClipboardEvent with a DataTransfer containing '482913'). Concatenate the values of all code inputs in the group and also check the field's autocomplete attribute.",
      threshold: `The joined values of the code inputs equal the pasted code '482913', and the field has autocomplete="one-time-code"; a group of single-character maxlength=1 boxes where only the first digit lands fails.`,
      question: null,
      alternatives: [
        'Static pre-filter: grep for `autocomplete="one-time-code"` and for 4 or more adjacent inputs with `maxlength="1"`'
      ]
    }
  },
  {
    id: "UI-243",
    category: "rich",
    title: "A time picker with every minute in it",
    why: "The time dropdown lists all 1,440 minutes of the day, so picking 2:30 PM means scrolling through 870 options.",
    fix: "Let people type the time, and offer common choices in sensible steps.",
    detection: {
      tier: "dom",
      check: "For every select element whose option labels look like clock times, count its option elements; also read the step attribute of input[type=time] fields.",
      threshold: "Each time select has <= 96 options (a 24-hour day in 15-minute steps) or is replaced by a typeable input or combobox; input[type=time] has step >= 900 seconds or accepts typing.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-244",
    category: "search",
    title: "A no-results page with nowhere to go",
    why: "“No results for invioce” and nothing else: no spelling suggestion, no way to loosen the filters.",
    fix: "Suggest a correction, show which filters are narrowing the results, and offer to clear them.",
    detection: {
      tier: "behavior",
      check: "Apply at least one filter, submit a query that is one character off a known record (for example 'invioce'), and wait for the empty state. Assert the empty state offers a spelling-suggestion link and a control that clears or loosens the active filters, and click each to confirm results appear.",
      threshold: "With zero results and >=1 active filter, the empty state contains >=1 suggestion control and >=1 clear/loosen-filters control; activating the suggestion yields >=1 result, and activating clear-filters removes every active filter and yields >=1 result.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-245",
    category: "search",
    title: "Filters that vanish when you press Back",
    why: "The filters live only in memory, so opening a result and coming back resets them, and the filtered view can't be shared.",
    fix: "Keep filters, sort, and page in the URL query string.",
    detection: {
      tier: "behavior",
      check: "Apply a filter, a sort and a page number, open a result, call page.goBack(), and assert every control shows its previous value. Then open page.url() in a new page in a fresh browser context and assert the same result list renders.",
      threshold: "After goBack, each filter, sort and page control value equals its value before navigation; page.url() carries every applied filter, sort and page in its query string; the fresh-context page lists the same first-page result identifiers in the same order.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-246",
    category: "search",
    title: "Bulk actions with no count",
    why: "Delete sits above the table, but nothing says how many rows are selected, including rows on other pages.",
    fix: "Show a selection bar with the count, the action, and a way to clear the selection.",
    detection: {
      tier: "behavior",
      check: "Select a known number of rows on page 1, paginate, select more on page 2, and read the visible selection bar and the destructive action's accessible name. Assert both state the total selected and that a clear-selection control exists.",
      threshold: "The visible selection text contains the exact total number of selected rows across all pages (for example 7 after 3 + 4), the destructive action's accessible name or adjacent visible text contains the same number, and a control that resets the count to 0 is present.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-247",
    category: "search",
    title: "“Select all” that doesn't say how much is all",
    why: "The header checkbox selects the 25 rows on this page, but people assume it means all 1,240, then act on the wrong set.",
    fix: "After selecting a page, say so and offer to extend the selection to every matching row.",
    detection: {
      tier: "behavior",
      check: "Seed a paginated table where total matching rows exceed the page size, click the header checkbox, and read the visible text near the table. Assert it states how many rows are selected, that this is only the current page, and offers a control to extend the selection to all matching rows.",
      threshold: "After the header checkbox is checked, visible text contains the page row count (for example 25) and the total match count (for example 1,240) and a control whose label includes the total; activating it makes the stated selected count equal the total.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-248",
    category: "search",
    title: "Search that needs exact spelling",
    why: "Search matches whole strings exactly, so “acme inc” misses “Acme, Inc.” and a single typo returns nothing.",
    fix: "Normalize case, punctuation, and accents, match on words, and tolerate small typos.",
    detection: {
      tier: "behavior",
      check: "Seed a record such as 'Acme, Inc.' and run a fixed table of query variants against the search box or its API: different case, stripped punctuation, accents added or removed, and one single-character typo. Assert each variant returns the seeded record.",
      threshold: "100% of variants (case, punctuation, diacritics, and edit distance 1) return the seeded record within the first page of results.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-249",
    category: "search",
    title: "Results with no hint of why they matched",
    why: "The result list shows titles only, so it's unclear why “Q3 roadmap” matched a search for “pricing”.",
    fix: "Show a snippet with the matched words highlighted.",
    detection: {
      tier: "behavior",
      check: "Search for a term that exists only in the body text of a seeded record, wait for results, and read each rendered result item. Assert every result displays the matched term in its own text and marks it, for example with a mark element.",
      threshold: "For each of the first 10 results, the item's textContent contains the query term case-insensitively and >=1 descendant mark element (or element with a distinct computed background or font-weight from its parent) wraps a matched word.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-250",
    category: "search",
    title: "New items push the list while you read",
    why: "Live updates insert new posts at the top, so the post you were reading slides down out of view.",
    fix: "Hold new items behind a “3 new posts” button, and insert them only when the person asks.",
    detection: {
      tier: "behavior",
      check: "Scroll a live feed until a chosen item is mid-viewport, record its getBoundingClientRect().top, then push a new item through the mocked transport (page.routeWebSocket, an EventSource stub, or a page.route poll response). Assert the chosen item did not move and that new items sit behind a button until clicked.",
      threshold: "Absolute change in the chosen item's getBoundingClientRect().top is <=1 CSS px after the new item arrives, the new item is not in the list before the 'N new' control is activated, and the control's text includes the pending count.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-251",
    category: "search",
    title: "Load more sends you back to the top",
    why: "“Load more” re-renders the list and resets the scroll, so the person loses the spot they were at.",
    fix: "Append new items below the current ones, keep the scroll position, and move focus to the first new item.",
    detection: {
      tier: "behavior",
      check: "Scroll to the end of the list, record window.scrollY and the item count, click Load more, and wait for new items. Assert scroll did not move backward and document.activeElement is or is inside the first newly added item.",
      threshold: "window.scrollY after >= window.scrollY before (tolerance 1 CSS px), prior items remain in the DOM in the same order, and document.activeElement is, or is contained by, the first newly appended item.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-252",
    category: "search",
    title: "Editing a row resets the sort",
    why: "Rename one row and the table refetches with the default sort and page, so the person loses their place.",
    fix: "Update the edited row in place and keep sort, filters, and page as they were.",
    detection: {
      tier: "behavior",
      check: "Sort a column, apply a filter, move to page 2, edit one row and save, then re-read the controls. Assert sort, filters and page are unchanged and the edited row is still at the same position.",
      threshold: `After save, the sorted column's aria-sort value, every filter value, the current-page indicator (aria-current="page") and the URL query string are identical to before, and the edited row's index in the list is unchanged.`,
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-253",
    category: "search",
    title: "Autocomplete steals the Enter key",
    why: "Type “rep” and press Enter. The search runs for the first suggestion instead of what you typed.",
    fix: "Run the typed query on Enter unless the person has moved to a suggestion with the arrow keys.",
    detection: {
      tier: "behavior",
      check: "Type a partial query such as 'rep', wait for the suggestion list, press Enter without arrow keys, and capture the submitted query from the request or URL. Repeat with ArrowDown then Enter and capture it again.",
      threshold: "Without arrow navigation, the submitted query string equals the typed text exactly ('rep') and no option is active (aria-activedescendant absent or empty); after ArrowDown then Enter, the submitted query equals the highlighted suggestion's text.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-254",
    category: "prompts",
    title: "A permission prompt on page load",
    why: "The site asks for notifications and location the instant it opens, before anyone knows why it wants them, so most people click Block forever.",
    fix: "Ask in context, after the person does something that needs the permission, and explain the benefit first.",
    detection: {
      tier: "behavior",
      check: "Use page.addInitScript to wrap Notification.requestPermission, navigator.geolocation.getCurrentPosition and watchPosition, navigator.mediaDevices.getUserMedia and PushManager.prototype.subscribe so each call is recorded. Load every top-level route in a fresh context, wait for network idle without clicking anything, and assert nothing was recorded.",
      threshold: "Zero recorded calls to the wrapped permission APIs on every route before the first user gesture.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-255",
    category: "prompts",
    title: "A badge that never clears",
    why: "The bell shows 9+ even after every notification has been read, so the badge stops meaning anything.",
    fix: "Clear the count when items are read, and show the real number up to a sensible cap.",
    detection: {
      tier: "behavior",
      check: "Seed a known unread count, assert the badge text equals it, then mark every notification read and assert the badge. Also seed a count above the display cap and assert the capped format.",
      threshold: "With 0 unread the badge element is absent or not visible and its accessible name does not mention unread items; with k unread at or below the documented cap the badge text is exactly k; above the cap it shows the cap with a plus sign (for example '9+').",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-256",
    category: "prompts",
    title: "Unsubscribing requires signing in",
    why: "The unsubscribe link leads to a login page, then a settings maze, which is also against the law in many countries.",
    fix: "Make unsubscribe one click from the email, with no sign-in, and confirm it on the page.",
    detection: {
      tier: "behavior",
      check: "Generate the unsubscribe link for a seeded recipient from the mail sink, open it in a fresh browser context with no cookies or storage, and follow it. Assert no redirect to a sign-in page, assert a visible confirmation, and assert the recipient's subscription state is now off.",
      threshold: "Final URL path does not match /login|sign-?in|auth/i, the response status is 200, a confirmation message is visible after at most 1 click, and the stored subscription flag for that recipient is false. Message headers should also include List-Unsubscribe and List-Unsubscribe-Post: List-Unsubscribe=One-Click (RFC 8058).",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-257",
    category: "prompts",
    title: "Asking again right after “No”",
    why: "Decline the newsletter and the same prompt returns on the next page, and the next, until the person gives in or leaves.",
    fix: "Remember the answer, and if you must ask again, wait weeks, not page views.",
    detection: {
      tier: "behavior",
      check: "Trigger the prompt, decline it, then visit five further pages in the same context, reload, and open a new page in the same context, counting how often the prompt is visible. Assert a dismissal record exists in cookies or storage.",
      threshold: "The prompt is visible 0 times across the 5 subsequent page views, the reload and the new page, and context.cookies() or localStorage holds a dismissal entry after decline.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-258",
    category: "prompts",
    title: "An error that needs action, in a toast",
    why: "“Payment method expired” flashes for four seconds in a toast and disappears, along with the only link to fix it.",
    fix: "Keep errors that need action on the page until resolved; save toasts for confirmations that need nothing.",
    detection: {
      tier: "behavior",
      check: "Trigger each error state that has a fix (for example a mocked expired-payment response via page.route), install page.clock, and fast-forward 60 seconds without interacting. Assert the message and its action link are still visible and are not inside a toast container.",
      threshold: "After page.clock.fastForward(60000) the error message and its action link/button are still visible; 60 s is well beyond the 4 s auto-dismiss described in the entry. Any auto-dismissing element (role=status/alert/aria-live) containing a[href] or a button fails.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-259",
    category: "prompts",
    title: "A browser alert() for a routine message",
    why: "A native alert box freezes the page, can't be styled or extended, and pulls people out of what they were doing just to say “Saved”.",
    fix: "Use an inline status or a toast for routine news; use a real dialog element when a decision is needed.",
    detection: {
      tier: "static",
      check: "Search first-party source, excluding vendored and generated files, for native dialog calls with the pattern (?<![\\w$.])(?:(?:window|globalThis|self)\\.)?(?:alert|confirm)\\s*\\( using ripgrep -P. Treat each match as a failure unless it is inside a comment or string literal.",
      threshold: "Zero matches of the pattern in first-party source.",
      question: null,
      alternatives: [
        "eslint: no-alert",
        "Playwright: page.on('dialog') counting dialogs during scripted flows"
      ]
    }
  },
  {
    id: "UI-260",
    category: "prompts",
    title: "Notification settings that are all or nothing",
    why: "One switch turns every notification on or off, so muting marketing also mutes password resets and payment failures.",
    fix: "Split notifications by type and channel, and keep security messages always on.",
    detection: {
      tier: "behavior",
      check: "Open notification settings, count independent toggles, turn off every marketing control, then trigger a password reset and a payment failure and read the mail sink or notification feed. Assert both security and payment messages are still delivered.",
      threshold: "Settings expose >=2 independent switches (input[type=checkbox] or [role=switch]) separating marketing from other categories, and with all marketing off, 100% of triggered security and payment-failure events (>=1 each) are still delivered.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-261",
    category: "prompts",
    title: "A rating prompt in the middle of a task",
    why: "The “Enjoying the app?” prompt interrupts checkout, the worst moment to ask and a likely way to lose the sale.",
    fix: "Ask after a success, like a delivered order, and never during a task.",
    detection: {
      tier: "behavior",
      check: "Install a MutationObserver through page.addInitScript that records any added role=dialog, role=alertdialog, dialog[open] or element whose text matches /enjoying|rate (us|the app)|how (are we|was)|feedback|nps/i. Script each critical flow (for example checkout) to its success state, using page.clock to fast-forward past the app's prompt delay at each step, and assert nothing was recorded before success.",
      threshold: "Zero matching elements are added between the start of each critical flow and its success state; matches after success are allowed.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-262",
    category: "prompts",
    title: "“Leave site?” on a page with nothing to lose",
    why: "A beforeunload handler is attached to every page, so closing a read-only report triggers a scary warning about unsaved changes.",
    fix: "Attach the warning only while a form holds unsaved edits, and remove it after saving.",
    detection: {
      tier: "behavior",
      check: "Open each route, click a non-interactive part of the page once (Chrome only shows the prompt after user activation) without editing anything, and call page.close({ runBeforeUnload: true }) while listening for dialog events. Then edit a form field and repeat to confirm it appears, and repeat after saving to confirm it is gone. Use grep -rE 'beforeunload' as a pre-filter to find the routes to test.",
      threshold: "Zero dialogs of type 'beforeunload' on unedited pages and after a successful save; exactly one on a page with an edited, unsaved form.",
      question: null,
      alternatives: []
    }
  },
  {
    id: "UI-263",
    category: "prompts",
    title: "A cookie banner where rejecting is harder",
    why: "“Accept all” is one bright button; rejecting takes a second screen of toggles, which regulators treat as not a real choice.",
    fix: "Give Reject all the same prominence and the same number of clicks as Accept all.",
    detection: {
      tier: "behavior",
      check: "Load the site in a fresh context, find the Accept all and Reject all controls on the first banner view, and count clicks needed to reach each stored choice. Compare their computed font-size and getBoundingClientRect heights.",
      threshold: "Both controls are visible on the first banner layer, each completes its choice in exactly 1 click, computed font-size is equal and bounding-box heights differ by <=1 CSS px, and after Reject all no non-essential cookies are set. This mirrors regulator guidance that refusing must be as easy as accepting.",
      question: null,
      alternatives: []
    }
  }
];

// src/catalog/load.ts
var defects = defects_default;

// src/probes/categories/a11y.ts
function verdict(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function startTabbingAt(page, root) {
  await root.evaluate((element) => {
    document.activeElement?.blur?.();
    const selection = getSelection();
    selection?.removeAllRanges();
    const range = document.createRange();
    range.setStart(element, 0);
    range.collapse(true);
    selection?.addRange(range);
  });
}
async function walkTabOrder(page, container, tabbable) {
  await startTabbingAt(page, container);
  const stops = [];
  const seen = new Set;
  for (let press = 0;press < Math.min(tabbable + 5, 80); press += 1) {
    await page.keyboard.press("Tab");
    const stop = await container.evaluate((root) => {
      const active = document.activeElement;
      if (!active || active === document.body || !root.contains(active))
        return null;
      const rect = active.getBoundingClientRect();
      let fixed = false;
      for (let node = active;node; node = node.parentElement) {
        const position = getComputedStyle(node).position;
        if (position === "fixed" || position === "sticky")
          fixed = true;
      }
      return {
        name: `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`,
        top: rect.top + window.scrollY,
        left: rect.left + window.scrollX,
        fixed,
        rtl: getComputedStyle(active).direction === "rtl"
      };
    });
    if (!stop)
      break;
    const identity = `${stop.name}:${Math.round(stop.top)}:${Math.round(stop.left)}`;
    if (seen.has(identity))
      break;
    seen.add(identity);
    stops.push(stop);
  }
  const findings = [];
  for (let index = 1;index < stops.length; index += 1) {
    const previous = stops[index - 1];
    const current = stops[index];
    if (previous.fixed || current.fixed)
      continue;
    if (current.top < previous.top - 2) {
      findings.push({
        message: `focus moved up from top ${Math.round(previous.top)} to top ${Math.round(current.top)} (${previous.name} to ${current.name}); limit: rect.top never decreases by more than 2px`,
        element: current.name
      });
    } else if (Math.abs(current.top - previous.top) <= 2 && current.left < previous.left - 2 && !current.rtl) {
      findings.push({
        message: `focus moved left within a row, from ${Math.round(previous.left)} to ${Math.round(current.left)} (${previous.name} to ${current.name}); limit: left-to-right within a row`,
        element: current.name
      });
    }
  }
  return findings;
}
var probes = [
  {
    id: "UI-112",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const native = "a[href],area[href],button,input,select,textarea,summary,label,option";
        const interactiveRoles = new Set([
          "button",
          "link",
          "tab",
          "menuitem",
          "menuitemcheckbox",
          "menuitemradio",
          "checkbox",
          "radio",
          "switch",
          "option",
          "treeitem"
        ]);
        const rovingRoles = new Set([
          "tab",
          "menuitem",
          "menuitemcheckbox",
          "menuitemradio",
          "radio",
          "option",
          "treeitem"
        ]);
        const findings = [];
        let pointerCount = 0;
        for (const element of root.querySelectorAll("*")) {
          if (!(element instanceof HTMLElement))
            continue;
          if (!element.checkVisibility({ visibilityProperty: true }))
            continue;
          const style = getComputedStyle(element);
          if (style.cursor !== "pointer")
            continue;
          const parent = element.parentElement;
          if (parent && getComputedStyle(parent).cursor === "pointer")
            continue;
          pointerCount += 1;
          if (element.closest(native))
            continue;
          const role = element.getAttribute("role")?.split(/\s+/)[0] ?? "";
          const focusable = element.tabIndex >= 0 || element.tabIndex === -1 && element.hasAttribute("tabindex") && rovingRoles.has(role);
          if (interactiveRoles.has(role) && focusable)
            continue;
          findings.push({
            message: `cursor: pointer on a non-interactive element (role "${role || "none"}", tabIndex ${element.tabIndex}); needs tabIndex >= 0 and a role of button, link, tab, menuitem, checkbox or switch`,
            element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`
          });
        }
        return { pointerCount, findings };
      });
      if (outcome.pointerCount === 0) {
        return {
          status: "not-applicable",
          reason: "No element in scope has cursor: pointer."
        };
      }
      return verdict(outcome.findings);
    }
  },
  {
    id: "UI-113",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws bars and a mock screen-reader transcript with no img element, so there is no alt attribute to read."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const filenameAlt = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
        const cameraAlt = /^(IMG|DSC|PXL|image|screenshot)[-_ ]?\d+/i;
        const findings = [];
        const images = [...root.querySelectorAll("img")];
        for (const image of images) {
          const label = `img[src="${(image.getAttribute("src") ?? "").slice(0, 60)}"]`;
          const alt = image.getAttribute("alt");
          if (alt === null) {
            const named = image.hasAttribute("aria-label") || image.hasAttribute("aria-labelledby") || ["presentation", "none"].includes(image.getAttribute("role") ?? "");
            if (!named)
              findings.push({
                message: "img has no alt attribute (axe image-alt)",
                element: label
              });
            continue;
          }
          const trimmed = alt.trim();
          if (filenameAlt.test(trimmed) || cameraAlt.test(trimmed)) {
            findings.push({
              message: `alt "${trimmed}" looks like a filename or camera default`,
              element: label
            });
          }
        }
        return { count: images.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No img elements in scope."
        };
      return verdict(outcome.findings);
    }
  },
  {
    id: "UI-114",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "Neither specimen contains a live region (the screen-reader transcript is a mock), and the Save button does nothing, so the real check cannot tell the defect from the fix."
    },
    async run({ page, scope }) {
      const regionSelector = "[role=status],[role=alert],[aria-live]:not([aria-live=off]),output";
      const trigger = scope.locator("button, input[type=submit], [role=button]").filter({ hasText: /^\s*(save|save changes|update|apply)\b/i }).first();
      if (await trigger.count() === 0) {
        return {
          status: "not-applicable",
          reason: "No save action found in scope."
        };
      }
      const regions = scope.locator(regionSelector);
      if (await regions.count() === 0) {
        return {
          status: "fail",
          findings: [
            {
              message: "No live region ([role=status], [role=alert] or [aria-live]) exists before the save action"
            }
          ]
        };
      }
      const readRegions = () => regions.evaluateAll((elements) => elements.map((element) => element.textContent?.trim() ?? ""));
      const before = await readRegions();
      await trigger.focus();
      await page.evaluate(() => {
        window.__loupeFocused = document.activeElement;
      });
      let after = before;
      let changed = false;
      let focusKept = true;
      try {
        await trigger.click();
        for (let attempt = 0;attempt < 20; attempt += 1) {
          await page.waitForTimeout(100);
          after = await readRegions();
          if (after.some((text, index) => text && text !== before[index]))
            break;
        }
        changed = after.some((text, index) => text && text !== before[index]);
        const state = await page.evaluate(() => {
          const holder = window;
          const alive = "__loupeFocused" in holder;
          const kept = document.activeElement === holder.__loupeFocused;
          delete holder.__loupeFocused;
          return { alive, kept };
        });
        if (!state.alive)
          return {
            status: "not-verified",
            reason: "Activating the save control loaded a new page, so the live region before and after could not be compared."
          };
        focusKept = state.kept;
      } catch {
        return {
          status: "not-verified",
          reason: "The page navigated or closed while the save control was activated, so the live region could not be read."
        };
      }
      const findings = [];
      if (!changed)
        findings.push({
          message: `No live region text changed within 2000 ms of the save action (regions: ${JSON.stringify(after)})`
        });
      if (!focusKept)
        findings.push({
          message: "Focus moved during the save, which the live region should make unnecessary"
        });
      return verdict(findings);
    }
  },
  {
    id: "UI-115",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      await page.emulateMedia({ reducedMotion: "reduce" });
      try {
        const findings = await scope.evaluate((root) => {
          const found = [];
          for (const animation of root.getAnimations({ subtree: true })) {
            if (animation.playState !== "running")
              continue;
            const timing = animation.effect?.getComputedTiming();
            if (!timing)
              continue;
            const infinite = timing.iterations === Infinity;
            const total = Number(timing.endTime);
            if (!infinite && !(total > 5000))
              continue;
            const target = animation.effect?.target;
            found.push({
              message: infinite ? "running animation with infinite iterations under prefers-reduced-motion: reduce" : `running animation lasting ${total} ms (> 5000 ms) under prefers-reduced-motion: reduce`,
              element: target ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(" ").join(".")}` : ""}` : "unknown"
            });
          }
          return found;
        });
        return verdict(findings);
      } finally {
        await page.emulateMedia({ reducedMotion: null });
      }
    }
  },
  {
    id: "UI-117",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's links are span elements with no href or role, so there is no link for the probe to read; it can only be exercised on a page with real anchors."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const generic = new Set([
          "click here",
          "here",
          "read more",
          "more",
          "learn more",
          "link",
          "this",
          "details",
          "continue"
        ]);
        const links = [
          ...root.querySelectorAll("a[href], [role=link]")
        ].filter((link) => link.checkVisibility());
        const normalise = (text) => text.replace(/\s+/g, " ").trim().toLowerCase().replace(/[\s.…:;!>»›→→-]+$/u, "").trim();
        const findings = [];
        const hrefsByName = new Map;
        for (const link of links) {
          const name = normalise(link.getAttribute("aria-label") ?? link.textContent ?? "");
          const href = link instanceof HTMLAnchorElement ? link.href : link.getAttribute("href") ?? "";
          const hasContext = link.hasAttribute("aria-describedby") || link.hasAttribute("aria-labelledby");
          if (generic.has(name) && !hasContext) {
            findings.push({
              message: `generic link text "${name}" with no aria-describedby or aria-labelledby context`,
              element: href
            });
          }
          if (name && !hasContext && href) {
            const set = hrefsByName.get(name) ?? new Set;
            set.add(href);
            hrefsByName.set(name, set);
          }
        }
        for (const [name, hrefs] of hrefsByName) {
          if (hrefs.size > 1)
            findings.push({
              message: `${hrefs.size} links named "${name}" point to different URLs`,
              element: [...hrefs].join(", ")
            });
        }
        return { count: links.length, findings };
      });
      if (outcome.count === 0)
        return { status: "not-applicable", reason: "No links in scope." };
      return verdict(outcome.findings);
    }
  },
  {
    id: "UI-118",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's fields are non-focusable divs with drawn numbers, so Tab never visits them; the focus order only exists on a page with real controls."
    },
    async run({ page, scope, mode }) {
      const positive = await scope.evaluate((root) => [...root.querySelectorAll("[tabindex]")].filter((element) => element.tabIndex > 0).map((element) => `${element.tagName.toLowerCase()}[tabindex=${element.getAttribute("tabindex")}]`));
      const findings = positive.map((element) => ({
        message: "tabindex greater than 0 overrides the natural focus order",
        element
      }));
      const tabbableSelector = 'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex^="-"])';
      const containers = [];
      if (mode === "fixture")
        containers.push(scope);
      else {
        const forms = scope.locator("form, [role=form]");
        const total = Math.min(await forms.count(), 6);
        for (let index = 0;index < total; index += 1)
          containers.push(forms.nth(index));
      }
      let examined = 0;
      for (const container of containers) {
        const tabbable = await container.evaluate((root, selector) => [...root.querySelectorAll(selector)].filter((element) => element.checkVisibility({ visibilityProperty: true })).length, tabbableSelector);
        if (tabbable < 2)
          continue;
        examined += 1;
        findings.push(...await walkTabOrder(page, container, tabbable));
      }
      if (examined === 0 && findings.length === 0) {
        return {
          status: "not-applicable",
          reason: mode === "fixture" ? "Fewer than two keyboard-focusable elements in scope." : "No form with two or more keyboard-focusable controls and no positive tabindex in scope."
        };
      }
      return verdict(findings);
    }
  },
  {
    id: "UI-119",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is a static dialog; the check needs a page whose timers and session expiry run on the installed clock."
    },
    async run({ page, scope }) {
      try {
        await page.clock.install();
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed."
        };
      }
      const draftField = scope.locator("input:not([type]), input[type=text], input[type=email], textarea").first();
      let draft = null;
      if (await draftField.count() > 0 && await draftField.isVisible()) {
        await draftField.fill("loupe draft");
        draft = "loupe draft";
      }
      const dialogSelector = "[role=dialog],[role=alertdialog],dialog[open]";
      const extend = /extend|stay|keep|renew|continue|still (here|working)/i;
      const sessionText = /session|expir|time[sd]? ?out|inactiv|idle|sign(ed)? ?out|log(ged)? ?out|still (here|working|there)/i;
      for (let minute = 1;minute <= 30; minute += 1) {
        await page.clock.runFor(60000);
        const dialog = page.locator(dialogSelector).filter({ hasText: sessionText }).first();
        if (!await dialog.isVisible().catch(() => false))
          continue;
        const button = dialog.locator("button, [role=button], a[href]").filter({ hasText: extend }).first();
        if (await button.count() === 0) {
          return {
            status: "fail",
            findings: [
              {
                message: `A dialog appeared after ${minute} minute(s) of simulated time but offers no extend action`
              }
            ]
          };
        }
        await button.click();
        const findings = [];
        if (draft !== null && await draftField.inputValue() !== draft)
          findings.push({
            message: "The draft field's value changed after the session was extended"
          });
        return verdict(findings);
      }
      return {
        status: "not-verified",
        reason: "No timeout warning appeared within 30 simulated minutes; the page's configured session expiry cannot be read from the page."
      };
    }
  },
  {
    id: "UI-120",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's skip control is a span, not a link, and the check measures the first Tab stop of a whole document, which a single stage cannot stand in for."
    },
    async run({ page, scope }) {
      const focusable = await scope.evaluate((root) => root.querySelectorAll('a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select,textarea,[tabindex]:not([tabindex^="-"])').length);
      if (focusable === 0)
        return {
          status: "not-applicable",
          reason: "No keyboard-focusable elements in scope."
        };
      await startTabbingAt(page, scope);
      await page.keyboard.press("Tab");
      const measureFirst = () => scope.evaluate((root) => {
        const active = document.activeElement;
        if (!active || !root.contains(active))
          return null;
        const rect = active.getBoundingClientRect();
        return {
          name: `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`,
          href: active.getAttribute("href"),
          visible: rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth
        };
      });
      let first = await measureFirst();
      for (let wait = 0;first && !first.visible && wait < 10; wait += 1) {
        await page.waitForTimeout(100);
        first = await measureFirst();
      }
      if (!first?.href || !first.href.startsWith("#") || first.href.length < 2) {
        return {
          status: "fail",
          findings: [
            {
              message: `First Tab stop is ${first?.name ?? "outside scope"}, not an in-page a[href^="#"] skip link`
            }
          ]
        };
      }
      if (!first.visible) {
        return {
          status: "fail",
          findings: [
            {
              message: `The skip link ${first.name} has no on-screen bounding box when focused`
            }
          ]
        };
      }
      await page.keyboard.press("Enter");
      const landed = await page.evaluate((href) => {
        const id = decodeURIComponent(href.slice(1));
        const target = document.getElementById(id);
        const active = document.activeElement;
        if (!target)
          return "the href target does not exist";
        if (!target.matches("main, [role=main]") && !target.closest("main, [role=main]"))
          return `the target #${id} is not the main landmark`;
        if (!active || !(active === target || target.contains(active)))
          return "focus did not move to the target after Enter";
        return null;
      }, first.href);
      return landed ? {
        status: "fail",
        findings: [{ message: `Skip link failed: ${landed}` }]
      } : { status: "pass" };
    }
  }
];

// src/probes/categories/alignment.ts
function verdict2(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function acrossViewports(page, mode, widths, measure) {
  if (mode !== "page")
    return measure("current viewport");
  const original = page.viewportSize() ?? await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));
  const findings = [];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: original.height });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      findings.push(...await measure(`${width}px viewport`));
    }
  } finally {
    await page.setViewportSize(original);
  }
  return findings;
}
var probes2 = [
  {
    id: "UI-011",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const ownText = (element) => [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && !!node.textContent?.trim());
        const textNodesOf = (element) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          const nodes = [];
          for (let node = walker.nextNode();node; node = walker.nextNode())
            if (node.textContent?.trim())
              nodes.push(node);
          return nodes;
        };
        const icons = [
          ...root.querySelectorAll("svg,img,[role=img]")
        ].filter((icon) => {
          if (icon.parentElement?.closest("svg"))
            return false;
          const rect = icon.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && Math.max(rect.width, rect.height) <= 32;
        });
        const findings = [];
        let pairs = 0;
        for (const icon of icons) {
          let anchor = icon;
          let owner = icon.parentElement;
          for (let depth = 0;owner && owner !== root.parentElement && depth < 3 && !owner.textContent?.trim(); depth++) {
            anchor = owner;
            owner = owner.parentElement;
          }
          if (!owner || owner === root.parentElement)
            continue;
          let texts;
          let after;
          if (ownText(owner).length > 0) {
            texts = ownText(owner);
            after = !!(anchor.compareDocumentPosition(texts[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
          } else {
            const next = anchor.nextElementSibling;
            const previous = anchor.previousElementSibling;
            const neighbour = next?.textContent?.trim() ? next : previous?.textContent?.trim() ? previous : null;
            if (!neighbour)
              continue;
            texts = textNodesOf(neighbour);
            after = neighbour === next;
          }
          if (texts.length === 0)
            continue;
          const target = after ? texts[0] : texts[texts.length - 1];
          const range = document.createRange();
          range.selectNodeContents(target);
          const lines = [...range.getClientRects()].filter((line) => line.width > 0);
          if (lines.length === 0)
            continue;
          const line = after ? lines[0] : lines[lines.length - 1];
          const whole = range.getBoundingClientRect();
          const iconRect = icon.getBoundingClientRect();
          if (iconRect.bottom <= whole.top || iconRect.top >= whole.bottom)
            continue;
          pairs++;
          const iconCenter = iconRect.top + iconRect.height / 2;
          const lineCenter = line.top + line.height / 2;
          const wholeCenter = whole.top + whole.height / 2;
          const difference = Math.min(Math.abs(iconCenter - lineCenter), Math.abs(iconCenter - wholeCenter));
          if (difference > 1) {
            findings.push({
              message: `|iconCenterY ${iconCenter.toFixed(1)} - textCenterY ${lineCenter.toFixed(1)}| = ${difference.toFixed(1)}px > 1px`,
              element: name(icon)
            });
          }
        }
        return { pairs, findings };
      });
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason: "No icon-plus-text pairs in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-012",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const parents = [root, ...root.querySelectorAll("*")];
        const findings = [];
        let lists = 0;
        for (const parent of parents) {
          const semantic = parent.matches("ul,ol,menu,[role=list],[role=listbox],[role=menu]");
          const groups = new Map;
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement))
              continue;
            if (["SCRIPT", "STYLE", "TEMPLATE"].includes(child.tagName))
              continue;
            if (child.matches("[role=separator],[role=presentation],[aria-hidden=true],hr") || !child.textContent?.trim() && !child.querySelector("img,svg,input,select,textarea,canvas,video"))
              continue;
            const style = getComputedStyle(child);
            if (style.display === "none" || style.display === "inline" || style.position === "absolute")
              continue;
            const key = semantic ? child.tagName : `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            groups.set(key, [...groups.get(key) ?? [], child]);
          }
          for (const items of groups.values()) {
            if (items.length < (semantic ? 2 : 3))
              continue;
            lists++;
            const tuples = new Map;
            for (const item of items) {
              const style = getComputedStyle(item);
              const tuple = [
                style.paddingTop,
                style.paddingRight,
                style.paddingBottom,
                style.paddingLeft
              ].join(" ");
              if (!tuples.has(tuple))
                tuples.set(tuple, item);
            }
            if (tuples.size > 1) {
              findings.push({
                message: `${items.length} sibling items have ${tuples.size} distinct padding tuples (${[...tuples.keys()].join(" | ")}), expected exactly 1`,
                element: name(items[0])
              });
            }
          }
        }
        return { lists, findings };
      });
      if (outcome.lists === 0)
        return {
          status: "not-applicable",
          reason: "No lists of sibling items in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-013",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports(page, mode, [375, 1280], async (label) => {
        const outcome = await scope.evaluate((root, inPageMode) => {
          const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const fields = [
            ...root.querySelectorAll("input,select,textarea")
          ].filter((field) => {
            if (field instanceof HTMLInputElement && [
              "hidden",
              "checkbox",
              "radio",
              "submit",
              "button",
              "image",
              "reset",
              "range",
              "color",
              "file"
            ].includes(field.type))
              return false;
            const rect = field.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          });
          const stacked = fields.filter((field) => {
            const rect = field.getBoundingClientRect();
            return !fields.some((other) => {
              if (other === field)
                return false;
              const otherRect = other.getBoundingClientRect();
              const overlap = Math.min(rect.bottom, otherRect.bottom) - Math.max(rect.top, otherRect.top);
              return overlap > Math.min(rect.height, otherRect.height) / 2;
            });
          });
          const groups = new Map;
          for (const field of stacked) {
            let container = field.closest("form,fieldset,[role=form],[role=group]");
            if (!container) {
              container = field.parentElement;
              while (container && container !== root && stacked.filter((other) => container.contains(other)).length < 2) {
                container = container.parentElement;
              }
              if (container && (container.matches("html,body,main,header,footer,nav,aside,[role=main],[role=banner],[role=contentinfo],[role=navigation]") || container === root && inPageMode))
                container = null;
            }
            if (!container)
              continue;
            groups.set(container, [...groups.get(container) ?? [], field]);
          }
          const out = [];
          let checked = 0;
          for (const [container, members] of groups) {
            if (members.length < 2)
              continue;
            checked++;
            const lefts = members.map((field) => field.getBoundingClientRect().left);
            const spread = Math.max(...lefts) - Math.min(...lefts);
            if (spread > 1) {
              out.push({
                message: `field left edges span ${spread.toFixed(1)}px (${lefts.map((left) => Math.round(left)).join(", ")}), limit 1px`,
                element: name(container)
              });
            }
          }
          return { checked, findings: out };
        }, mode === "page");
        if (outcome.checked > 0)
          applicable = true;
        return outcome.findings.map((finding) => ({
          ...finding,
          message: `${finding.message} at ${label}`
        }));
      });
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No form with two or more stacked fields in scope."
        };
      return verdict2(findings);
    }
  },
  {
    id: "UI-014",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      await page.evaluate(() => document.fonts.ready);
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const buttons = [
          ...root.querySelectorAll("button,[role=button],input[type=button],input[type=submit]")
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && !(button instanceof HTMLInputElement) && !!button.textContent?.trim();
        });
        const findings = [];
        for (const button of buttons) {
          const style = getComputedStyle(button);
          if (style.paddingTop !== style.paddingBottom) {
            findings.push({
              message: `padding-top ${style.paddingTop} != padding-bottom ${style.paddingBottom}`,
              element: name(button)
            });
          }
          let top = Infinity;
          let bottom = -Infinity;
          let leadedTop = Infinity;
          let leadedBottom = -Infinity;
          const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode();node; node = walker.nextNode()) {
            if (!node.textContent?.trim())
              continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const lineHeight = parseFloat(getComputedStyle(node.parentElement).lineHeight);
            for (const line of range.getClientRects()) {
              if (line.width === 0)
                continue;
              const halfLeading = Number.isFinite(lineHeight) ? Math.max(0, (lineHeight - line.height) / 2) : 0;
              top = Math.min(top, line.top);
              bottom = Math.max(bottom, line.bottom);
              leadedTop = Math.min(leadedTop, line.top - halfLeading);
              leadedBottom = Math.max(leadedBottom, line.bottom + halfLeading);
            }
          }
          if (!Number.isFinite(top))
            continue;
          const box = button.getBoundingClientRect();
          const boxCenter = box.top + box.height / 2;
          const labelCenter = (top + bottom) / 2;
          let contentTop = leadedTop;
          let contentBottom = leadedBottom;
          for (const icon of button.querySelectorAll("svg,img")) {
            const rect = icon.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0)
              continue;
            contentTop = Math.min(contentTop, rect.top);
            contentBottom = Math.max(contentBottom, rect.bottom);
          }
          const contentCenter = (contentTop + contentBottom) / 2;
          const difference = Math.min(Math.abs(labelCenter - boxCenter), Math.abs(contentCenter - boxCenter));
          if (difference > 1) {
            findings.push({
              message: `|labelCenterY ${labelCenter.toFixed(1)} - buttonCenterY ${boxCenter.toFixed(1)}| = ${difference.toFixed(1)}px > 1px`,
              element: name(button)
            });
          }
        }
        return { count: buttons.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No buttons with a text label in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-015",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const findings = [];
        let lists = 0;
        for (const parent of [root, ...root.querySelectorAll("*")]) {
          const semantic = parent.matches("ul,ol,menu,[role=list]");
          const runs = [];
          let run = [];
          let runKey = "";
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement))
              continue;
            const style = getComputedStyle(child);
            const rect = child.getBoundingClientRect();
            if (style.display === "none" || style.display === "inline" || style.position === "absolute" || style.position === "fixed" || rect.height === 0)
              continue;
            const key = semantic ? child.tagName : `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            if (key !== runKey) {
              if (run.length > 0)
                runs.push(run);
              run = [];
              runKey = key;
            }
            run.push(child);
          }
          if (run.length > 0)
            runs.push(run);
          for (const items of runs) {
            if (items.length < 3)
              continue;
            const rects = items.map((item) => item.getBoundingClientRect());
            const stackedInOrder = rects.every((rect, index) => {
              if (index === 0)
                return true;
              const previous = rects[index - 1];
              const horizontal = Math.min(rect.right, previous.right) - Math.max(rect.left, previous.left);
              return rect.top >= previous.bottom - 1 && horizontal > 0;
            });
            if (!stackedInOrder)
              continue;
            lists++;
            const gaps = rects.slice(1).map((rect, index) => rect.top - rects[index].bottom);
            const spread = Math.max(...gaps) - Math.min(...gaps);
            if (spread > 1) {
              findings.push({
                message: `gaps between stacked items are ${gaps.map((gap) => gap.toFixed(1)).join(", ")}px: max minus min ${spread.toFixed(1)}px > 1px`,
                element: name(parent)
              });
            }
          }
        }
        return { lists, findings };
      });
      if (outcome.lists === 0)
        return {
          status: "not-applicable",
          reason: "No stacked lists of three or more sibling items in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-016",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const actionSelector = "button,[role=button],a[href],input[type=submit]";
        const findings = [];
        let rowsChecked = 0;
        for (const parent of [root, ...root.querySelectorAll("*")]) {
          const groups = new Map;
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement))
              continue;
            const style = getComputedStyle(child);
            const rect = child.getBoundingClientRect();
            if (style.display === "none" || style.position === "absolute" || rect.height === 0)
              continue;
            if (!child.querySelector(actionSelector))
              continue;
            const filled = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
            const bordered = [
              style.borderTopWidth,
              style.borderRightWidth,
              style.borderBottomWidth,
              style.borderLeftWidth
            ].some((width) => parseFloat(width) > 0);
            if (!filled && !bordered && style.boxShadow === "none")
              continue;
            const key = `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            groups.set(key, [...groups.get(key) ?? [], child]);
          }
          for (const cards of groups.values()) {
            if (cards.length < 2)
              continue;
            const sorted = [...cards].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
            const rows = [];
            for (const card of sorted) {
              const rect = card.getBoundingClientRect();
              const row = rows.find((candidate) => {
                const head = candidate[0].getBoundingClientRect();
                const overlap = Math.min(rect.bottom, head.bottom) - Math.max(rect.top, head.top);
                return overlap > Math.min(rect.height, head.height) / 2;
              });
              if (row)
                row.push(card);
              else
                rows.push([card]);
            }
            for (const row of rows) {
              if (row.length < 2)
                continue;
              rowsChecked++;
              const heights = row.map((card) => card.getBoundingClientRect().height);
              const bottoms = row.map((card) => {
                const actions = card.querySelectorAll(actionSelector);
                return actions[actions.length - 1].getBoundingClientRect().bottom;
              });
              const heightSpread = Math.max(...heights) - Math.min(...heights);
              const bottomSpread = Math.max(...bottoms) - Math.min(...bottoms);
              if (heightSpread > 1) {
                findings.push({
                  message: `card heights ${heights.map((height) => Math.round(height)).join(", ")}px differ by ${heightSpread.toFixed(1)}px > 1px`,
                  element: name(row[0])
                });
              }
              if (bottomSpread > 1) {
                findings.push({
                  message: `action bottoms ${bottoms.map((bottom) => Math.round(bottom)).join(", ")} differ by ${bottomSpread.toFixed(1)}px > 1px`,
                  element: name(row[0])
                });
              }
            }
          }
        }
        return { rowsChecked, findings };
      });
      if (outcome.rowsChecked === 0)
        return {
          status: "not-applicable",
          reason: "No row of two or more cards with actions in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-017",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports(page, mode, [320, 768, 1280], async (label) => {
        const outcome = await scope.evaluate((root) => {
          const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const out = [];
          let grids = 0;
          for (const container of [
            root,
            ...root.querySelectorAll("*")
          ]) {
            const style = getComputedStyle(container);
            const isGrid = style.display === "grid" || style.display === "inline-grid";
            const wraps = (style.display === "flex" || style.display === "inline-flex") && style.flexWrap !== "nowrap";
            if (!isGrid && !wraps)
              continue;
            const items = [...container.children].filter((child) => {
              const childStyle = getComputedStyle(child);
              const rect = child.getBoundingClientRect();
              return childStyle.display !== "none" && childStyle.position !== "absolute" && rect.width > 0 && rect.height > 0;
            });
            if (items.length < 2)
              continue;
            const widths = items.map((item) => item.getBoundingClientRect().width);
            if (Math.max(...widths) - Math.min(...widths) > 2)
              continue;
            const rows = [];
            const counts = [];
            const byTop = items.map((item) => item.getBoundingClientRect()).sort((a, b) => a.top - b.top);
            for (const rect of byTop) {
              const index = rows.findIndex((head) => Math.min(rect.bottom, head.bottom) - Math.max(rect.top, head.top) > Math.min(rect.height, head.height) / 2);
              if (index >= 0)
                counts[index] = counts[index] + 1;
              else {
                rows.push(rect);
                counts.push(1);
              }
            }
            if (Math.max(...counts) < 2)
              continue;
            grids++;
            const last = counts[counts.length - 1];
            if (last < 2) {
              out.push({
                message: `${items.length} items fall in rows of ${counts.join(", ")}: the last row holds ${last}, minimum 2`,
                element: name(container)
              });
            }
          }
          return { grids, findings: out };
        });
        if (outcome.grids > 0)
          applicable = true;
        return outcome.findings.map((finding) => ({
          ...finding,
          message: `${finding.message} at ${label}`
        }));
      });
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No grid of equal-width tiles in scope."
        };
      return verdict2(findings);
    }
  },
  {
    id: "UI-018",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const groups = [...root.querySelectorAll("label")].map((label) => ({
          label,
          field: label.control
        })).filter((group) => !!group.field && group.label.getBoundingClientRect().height > 0 && group.field.getBoundingClientRect().height > 0);
        const findings = [];
        let compared = 0;
        for (let index = 0;index < groups.length - 1; index++) {
          const current = groups[index];
          const next = groups[index + 1];
          const labelRect = current.label.getBoundingClientRect();
          const fieldRect = current.field.getBoundingClientRect();
          const nextRect = next.label.getBoundingClientRect();
          if (fieldRect.top < labelRect.bottom - 1 || nextRect.top < fieldRect.bottom - 1)
            continue;
          compared++;
          const own = fieldRect.top - labelRect.bottom;
          const away = nextRect.top - fieldRect.bottom;
          if (!(own < away)) {
            findings.push({
              message: `gap(label to own field) ${own.toFixed(1)}px is not < gap(field to next label) ${away.toFixed(1)}px`,
              element: name(current.label)
            });
          }
        }
        return { compared, findings };
      });
      if (outcome.compared === 0)
        return {
          status: "not-applicable",
          reason: "No two stacked label-and-field groups in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-019",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const media = "img,svg,picture,canvas,video";
        const fullyRound = (element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          const half = Math.min(rect.width, rect.height) / 2;
          return [
            "borderTopLeftRadius",
            "borderTopRightRadius",
            "borderBottomLeftRadius",
            "borderBottomRightRadius"
          ].every((corner) => {
            const value = style[corner].split(" ")[0];
            const amount = parseFloat(value);
            return value.endsWith("%") ? amount >= 49 : amount >= half - 1 && amount > 0;
          });
        };
        const candidates = new Set;
        for (const element of root.querySelectorAll("*")) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0 || Math.max(rect.width, rect.height) > 240)
            continue;
          const avatarNamed = /avatar/i.test(String(element.getAttribute("class") ?? ""));
          const isMedia = element.matches(media);
          const wrapsMedia = !isMedia && element.querySelectorAll(media).length === 1 && !element.textContent?.trim() && !element.matches("button,a,input,[role=button]");
          if ((isMedia || wrapsMedia) && (fullyRound(element) || avatarNamed))
            candidates.add(element);
        }
        const findings = [];
        for (const avatar of candidates) {
          const rect = avatar.getBoundingClientRect();
          const ratio = rect.width / rect.height;
          if (Math.abs(ratio - 1) > 0.01) {
            findings.push({
              message: `rendered ${rect.width.toFixed(0)}x${rect.height.toFixed(0)} (ratio ${ratio.toFixed(2)}) is not within 1% of 1:1`,
              element: name(avatar)
            });
          }
          const images = avatar instanceof HTMLImageElement ? [avatar] : [...avatar.querySelectorAll("img")];
          for (const image of images) {
            if (!image.naturalWidth || !image.naturalHeight)
              continue;
            const imageRect = image.getBoundingClientRect();
            const boxRatio = imageRect.width / imageRect.height;
            const natural = image.naturalWidth / image.naturalHeight;
            if (getComputedStyle(image).objectFit === "fill" && Math.abs(boxRatio / natural - 1) > 0.01) {
              findings.push({
                message: `object-fit is fill and the box ratio ${boxRatio.toFixed(2)} differs from the natural ratio ${natural.toFixed(2)}`,
                element: name(image)
              });
            }
          }
        }
        return { count: candidates.size, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No avatars (round image boxes) in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-020",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const corners = [
          { radius: "borderTopLeftRadius", sides: ["Top", "Left"] },
          { radius: "borderTopRightRadius", sides: ["Top", "Right"] },
          { radius: "borderBottomRightRadius", sides: ["Bottom", "Right"] },
          { radius: "borderBottomLeftRadius", sides: ["Bottom", "Left"] }
        ];
        const px = (style, property, rect) => {
          const value = style[property].split(" ")[0];
          const amount = parseFloat(value) || 0;
          const half = Math.min(rect.width, rect.height) / 2;
          return Math.min(value.endsWith("%") ? amount / 100 * Math.min(rect.width, rect.height) : amount, half);
        };
        const findings = [];
        let pairs = 0;
        for (const parent of [
          root,
          ...root.querySelectorAll("*")
        ]) {
          const parentStyle = getComputedStyle(parent);
          const parentRect = parent.getBoundingClientRect();
          if (parentRect.width === 0)
            continue;
          for (const child of parent.children) {
            const childStyle = getComputedStyle(child);
            const childRect = child.getBoundingClientRect();
            if (childRect.width === 0)
              continue;
            for (const corner of corners) {
              const parentRadius = px(parentStyle, corner.radius, parentRect);
              const childRadius = px(childStyle, corner.radius, childRect);
              if (parentRadius <= 0 || childRadius <= 0)
                continue;
              if (childRadius >= Math.min(childRect.width, childRect.height) / 2 - 0.5)
                continue;
              const inset = (side) => parseFloat(parentStyle[`padding${side}`]) + parseFloat(parentStyle[`border${side}Width`]);
              const [vertical, horizontal] = corner.sides;
              const insetX = inset(horizontal);
              const insetY = inset(vertical);
              const dx = horizontal === "Left" ? childRect.left - parentRect.left : parentRect.right - childRect.right;
              const dy = vertical === "Top" ? childRect.top - parentRect.top : parentRect.bottom - childRect.bottom;
              if (dx > insetX + 1 || dy > insetY + 1)
                continue;
              pairs++;
              const expected = Math.max(0, parentRadius - Math.min(insetX, insetY));
              const expectedWide = Math.max(0, parentRadius - Math.max(insetX, insetY));
              if (Math.abs(childRadius - expected) > 1 && Math.abs(childRadius - expectedWide) > 1) {
                findings.push({
                  message: `${corner.radius}: child radius ${childRadius.toFixed(1)}px, expected ${expected.toFixed(1)}px (parent ${parentRadius.toFixed(1)}px minus inset ${Math.min(insetX, insetY)}px), tolerance 1px`,
                  element: name(child)
                });
                break;
              }
            }
          }
        }
        return { pairs, findings };
      });
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason: "No rounded parent with a rounded child in its corner in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-162",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The rule measures input, select and button controls, and the specimen builds its row from unsemantic span elements, so no role or tag-based selector can find its controls without catalog-only class names."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const controls = [
          ...root.querySelectorAll("input,select,button,[role=button],[role=combobox],[role=textbox],[role=searchbox],[role=spinbutton]")
        ].filter((control) => {
          if (control instanceof HTMLInputElement && [
            "hidden",
            "checkbox",
            "radio",
            "range",
            "color",
            "file",
            "image"
          ].includes(control.type))
            return false;
          if (control.matches("[role=combobox]") && control.closest("input,select,button") !== control && control.querySelector("input,select"))
            return false;
          const rect = control.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const byParent = new Map;
        for (const control of controls) {
          if (!control.parentElement)
            continue;
          byParent.set(control.parentElement, [
            ...byParent.get(control.parentElement) ?? [],
            control
          ]);
        }
        const findings = [];
        let rows = 0;
        for (const [parent, members] of byParent) {
          const sorted = [...members].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
          const lines = [];
          for (const control of sorted) {
            const rect = control.getBoundingClientRect();
            const line = lines.find((candidate) => {
              const head = candidate[0].getBoundingClientRect();
              return Math.min(rect.bottom, head.bottom) - Math.max(rect.top, head.top) > Math.min(rect.height, head.height) / 2;
            });
            if (line)
              line.push(control);
            else
              lines.push([control]);
          }
          for (const line of lines) {
            if (line.length < 2)
              continue;
            rows++;
            const heights = line.map((control) => control.getBoundingClientRect().height);
            const spread = Math.max(...heights) - Math.min(...heights);
            if (spread > 1) {
              findings.push({
                message: `sibling control heights ${heights.map((height) => height.toFixed(1)).join(", ")}px differ by ${spread.toFixed(1)}px > 1px`,
                element: name(parent)
              });
            }
          }
        }
        return { rows, findings };
      });
      if (outcome.rows === 0)
        return {
          status: "not-applicable",
          reason: "No row of two or more sibling input, select or button controls in scope."
        };
      return verdict2(outcome.findings);
    }
  },
  {
    id: "UI-163",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const icons = [
          ...root.querySelectorAll("svg,img,[role=img]")
        ].filter((icon) => {
          if (icon.parentElement?.closest("svg") || !icon.parentElement)
            return false;
          const rect = icon.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0 || Math.max(rect.width, rect.height) > 48)
            return false;
          const display = getComputedStyle(icon.parentElement).display;
          return display === "flex" || display === "inline-flex";
        });
        const findings = [];
        let pairs = 0;
        for (const icon of icons) {
          const siblings = [...icon.parentElement.children].filter((sibling) => sibling !== icon && sibling.textContent?.trim());
          const sibling = siblings[0];
          if (!sibling)
            continue;
          const walker = document.createTreeWalker(sibling, NodeFilter.SHOW_TEXT);
          let textNode = null;
          for (let node = walker.nextNode();node && !textNode; node = walker.nextNode()) {
            if (node.textContent?.trim())
              textNode = node;
          }
          if (!textNode)
            continue;
          pairs++;
          const original = textNode.textContent ?? "";
          const before = icon.getBoundingClientRect();
          let after;
          try {
            textNode.textContent = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6A7b8C9d0";
            after = icon.getBoundingClientRect();
          } finally {
            textNode.textContent = original;
          }
          const widthChange = Math.abs(after.width - before.width);
          const heightChange = Math.abs(after.height - before.height);
          if (widthChange > 1 || heightChange > 1 || after.width <= 0) {
            findings.push({
              message: `with a 60-character label the icon changes ${before.width.toFixed(1)}x${before.height.toFixed(1)} to ${after.width.toFixed(1)}x${after.height.toFixed(1)}px (limit 1px each, width above 0)`,
              element: name(icon)
            });
          }
        }
        return { pairs, findings };
      });
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason: "No icon beside a text label in a flex row in scope."
        };
      return verdict2(outcome.findings);
    }
  }
];

// src/probes/categories/async.ts
var settle = (page, milliseconds) => page.waitForTimeout(milliseconds);
var asResult = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var textInputSelector = 'input:not([type]), input[type="text" i], input[type="search" i], input[type="email" i], textarea';
var requestResourceTypes = new Set(["fetch", "xhr"]);
var linesOf = (scope) => scope.evaluate((root) => (root.innerText ?? "").split(`
`).map((line) => line.trim()).filter(Boolean));
var bounded = (work, milliseconds = 3000) => {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${milliseconds}ms`)), milliseconds);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};
var newLines = (before, after) => {
  const seen = new Set(before);
  return after.filter((line) => !seen.has(line));
};
var failureWords = /\b(fail(ed|ure)?|error|couldn.?t|could not|can.?t|unable|went wrong|not saved|try again|offline)\b/i;
var searchSelector = 'input[type="search" i], [role="searchbox"], [role="combobox"], input[role="combobox"], input[name="q" i], input[name*="search" i], input[placeholder*="search" i], input[aria-label*="search" i]';
var staleSearchProbe = {
  id: "UI-189",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen fakes typing with a button and answers from timers, so there is no real input and no network request for page.route to hold and reorder."
  },
  async run({ page, scope }) {
    const input = scope.locator(searchSelector).first();
    if (await input.count() === 0) {
      return {
        status: "not-applicable",
        reason: "No search input or combobox in scope."
      };
    }
    const held = [];
    const handler = async (route) => {
      if (!requestResourceTypes.has(route.request().resourceType())) {
        await route.fallback();
        return;
      }
      await new Promise((resolve) => {
        held.push({
          release: async () => {
            await route.fallback().catch(() => {
              return;
            });
            resolve();
          }
        });
      });
    };
    await page.route("**/*", handler);
    try {
      await input.click({ timeout: 3000 });
      await input.fill("", { timeout: 3000 });
      await input.pressSequentially("re", { delay: 30, timeout: 3000 });
      await settle(page, 700);
      const afterFirstQuery = held.length;
      await input.pressSequentially("p", { delay: 30, timeout: 3000 });
      await settle(page, 700);
      if (afterFirstQuery === 0 || held.length === afterFirstQuery) {
        return {
          status: "not-verified",
          reason: `Typing in the search box made ${afterFirstQuery} fetch or XHR request(s) for the first query and ${held.length - afterFirstQuery} more for the second; the race needs one request per query (a search that submits a form cannot be raced).`
        };
      }
      const older = held[0];
      const newer = held[held.length - 1];
      if (!older || !newer) {
        return { status: "not-verified", reason: "Held requests vanished." };
      }
      await newer.release();
      await settle(page, 400);
      const textBefore = await scope.evaluate((root) => root.innerText);
      await older.release();
      await settle(page, 600);
      const textAfter = await scope.evaluate((root) => root.innerText);
      const value = await input.inputValue().catch(() => "");
      const findings = [];
      if (textBefore !== textAfter) {
        findings.push({
          message: "Results changed after the older response arrived last, so the stale response overwrote the newer one (limit: results unchanged)."
        });
      }
      if (value !== "rep") {
        findings.push({
          message: `Input value is "${value}" after both responses, expected the latest query "rep".`
        });
      }
      return asResult(findings);
    } finally {
      for (const entry of held)
        await entry.release().catch(() => {
          return;
        });
      await page.unroute("**/*", handler).catch(() => {
        return;
      });
    }
  }
};
var savedUntilFailureProbe = {
  id: "UI-190",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen fakes the save with a timer and a canned 'Server: 503' line instead of a request, so page.route cannot delay or fail anything."
  },
  async run({ page, scope }) {
    const saveButton = scope.getByRole("button", { name: /^\W*(save|save changes|update)\b/i }).first();
    if (await saveButton.count() === 0) {
      return { status: "not-applicable", reason: "No Save button in scope." };
    }
    const form = saveButton.locator("xpath=ancestor::form[1]");
    const fieldScope = await form.count() > 0 ? form : scope;
    const field = fieldScope.locator(textInputSelector).first();
    const edited = "loupe-edit";
    if (await field.count() > 0) {
      await field.fill(`${await field.inputValue()}${edited}`, {
        timeout: 3000
      });
    }
    const findings = [];
    let failWith = "500";
    let sawRequest = false;
    const held = [];
    const releasePending = async () => {
      for (const release of held.splice(0))
        await release();
    };
    const handler = async (route) => {
      const request = route.request();
      if (!requestResourceTypes.has(request.resourceType()) || request.method() === "GET") {
        await route.fallback();
        return;
      }
      sawRequest = true;
      await new Promise((resolve) => {
        held.push(async () => {
          if (failWith === "500")
            await route.fulfill({ status: 500, body: "server error" }).catch(() => {
              return;
            });
          else
            await route.abort().catch(() => {
              return;
            });
          resolve();
        });
      });
    };
    await page.route("**/*", handler);
    try {
      for (const failure of ["500", "abort"]) {
        failWith = failure;
        sawRequest = false;
        const how = failure === "500" ? "a 500 response" : "a network failure";
        if (!await saveButton.isEnabled().catch(() => false))
          break;
        const before = await linesOf(scope);
        await saveButton.click({ timeout: 3000 });
        await settle(page, 300);
        if (!sawRequest) {
          return failure === "500" ? {
            status: "not-verified",
            reason: "Clicking Save did not issue a fetch or XHR write request."
          } : asResult(findings);
        }
        if (failure === "500") {
          const pending = newLines(before, await linesOf(scope)).join(" | ");
          if (/\b(saved|success)/i.test(pending)) {
            findings.push({
              message: `Status reads "${pending}" while the request is still pending (limit: never Saved before a success response).`
            });
          }
        }
        await releasePending();
        await settle(page, 500);
        const added = newLines(before, await linesOf(scope));
        const claimsSaved = added.filter((line) => /\b(saved|success)/i.test(line) && !failureWords.test(line));
        if (claimsSaved.length > 0) {
          findings.push({
            message: `After ${how} the page says "${claimsSaved[0]}" (limit: an error message, never Saved).`
          });
        }
        const errorLines = failure === "500" ? added : await linesOf(scope);
        if (!errorLines.some((line) => failureWords.test(line))) {
          findings.push({
            message: `No error message appeared after ${how}.`
          });
        }
        if (await field.count() > 0 && !(await field.inputValue()).endsWith(edited)) {
          findings.push({
            message: `The edited field value was lost after ${how}.`
          });
        }
        const retryCandidates = scope.getByRole("button", { name: /retry|try again|save|resend|update/i }).or(scope.getByRole("link", { name: /retry|try again/i }));
        let retryAvailable = false;
        const total = Math.min(await retryCandidates.count(), 6);
        for (let index = 0;index < total && !retryAvailable; index += 1) {
          const candidate = retryCandidates.nth(index);
          retryAvailable = await candidate.isVisible() && await candidate.isEnabled();
        }
        if (!retryAvailable) {
          findings.push({
            message: `No visible, enabled retry or Save control after ${how}.`
          });
        }
      }
      return asResult(findings);
    } finally {
      await releasePending().catch(() => {
        return;
      });
      await page.unroute("**/*", handler).catch(() => {
        return;
      });
    }
  }
};
var removePattern = /^\W*(remove|delete)\b/i;
var undoProbe = {
  id: "UI-191",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const removers = scope.getByRole("button", { name: removePattern });
    const count = await removers.count();
    if (count === 0) {
      return {
        status: "not-applicable",
        reason: "No Remove or Delete controls in scope."
      };
    }
    const target = removers.nth(Math.floor((count - 1) / 2));
    const located = await target.evaluateHandle((button) => {
      const row = button.closest('li, tr, [role="listitem"], [role="row"]') ?? button.parentElement;
      const list = row?.parentElement ?? document.body;
      const parts = [];
      for (let element = list;element && element !== document.body; element = element.parentElement) {
        const siblings = Array.from(element.parentElement?.children ?? []).filter((sibling) => sibling.tagName === element?.tagName);
        parts.unshift(`${element.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(element) + 1})`);
      }
      return { list, path: `body > ${parts.join(" > ")}` };
    });
    const listHandle = await located.evaluateHandle((entry) => entry.list);
    const path = await located.evaluate((entry) => entry.path);
    const read = () => listHandle.evaluate((list, listPath) => {
      const container = list.isConnected ? list : document.querySelector(listPath);
      if (!container)
        return null;
      return Array.from(container.children).filter((child) => !child.matches('[role="status"], [role="alert"], [aria-live], button, [role="button"]')).map((child) => {
        const clone = child.cloneNode(true);
        for (const control of clone.querySelectorAll('button, [role="button"]'))
          control.remove();
        const identity = ["id", "data-id", "data-key", "data-record-id"].map((name) => child.getAttribute(name)).filter(Boolean).join(",");
        return `${identity}|${(clone.textContent ?? "").replace(/\s+/g, " ").trim()}`;
      }).filter((entry) => entry !== "|");
    }, path);
    const undo = scope.getByRole("button", { name: /\bundo\b/i }).or(scope.getByRole("link", { name: /\bundo\b/i })).first();
    const before = await read();
    if (!before) {
      return { status: "not-verified", reason: "The list could not be read." };
    }
    await target.click({ timeout: 3000 });
    await settle(page, 200);
    try {
      await undo.waitFor({ state: "visible", timeout: 1500 });
    } catch {
      return {
        status: "not-verified",
        reason: "No Undo control appeared after removing a record."
      };
    }
    await undo.click({ timeout: 3000 });
    await settle(page, 200);
    const after = await read();
    const mismatches = [];
    if (!after) {
      mismatches.push("the list is gone");
    } else {
      if (after.length !== before.length) {
        mismatches.push(`the list has ${after.length} records, expected ${before.length}`);
      }
      before.forEach((expected, index) => {
        if (after[index] !== expected) {
          mismatches.push(`index ${index} is "${after[index] ?? ""}", expected "${expected}"`);
        }
      });
    }
    if (mismatches.length > 0) {
      return {
        status: "fail",
        findings: [
          {
            message: `After Undo the list differs from before the removal: ${mismatches.join("; ")}.`
          }
        ]
      };
    }
    const again = scope.getByRole("button", { name: removePattern });
    if (await again.count() < 2)
      return { status: "pass" };
    const initial = await read();
    await again.first().click({ timeout: 3000 });
    await settle(page, 200);
    const afterFirst = await read();
    await again.last().click({ timeout: 3000 });
    await settle(page, 200);
    if (!initial || !afterFirst)
      return { status: "pass" };
    const findings = [];
    const sameAs = (expected, actual) => actual !== null && actual.length === expected.length && expected.every((entry, index) => actual[index] === entry);
    if (await undo.isVisible()) {
      await undo.click({ timeout: 3000 });
      await settle(page, 200);
      const restored = await read();
      if (!sameAs(afterFirst, restored)) {
        findings.push({
          message: `With two removals queued, the first Undo did not restore the most recent one: list is [${(restored ?? []).join(" ; ")}], expected [${afterFirst.join(" ; ")}].`
        });
      } else if (await undo.isVisible()) {
        await undo.click({ timeout: 3000 });
        await settle(page, 200);
        const everything = await read();
        if (!sameAs(initial, everything)) {
          findings.push({
            message: `With two removals queued, the second Undo did not restore the earlier one: list is [${(everything ?? []).join(" ; ")}], expected [${initial.join(" ; ")}].`
          });
        }
      }
    }
    return asResult(findings);
  }
};
var confirmPattern = /keep editing|discard|unsaved|leave (this )?page|are you sure|stay on (this )?page|save (your )?changes|changes (you made )?may not be saved/i;
var leaveGuardProbe = {
  id: "UI-192",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    const fieldIndex = await scope.evaluate((root, selector) => {
      const candidates = Array.from(root.querySelectorAll(selector)).filter((field) => {
        const box = field.getBoundingClientRect();
        const described = `${field.name} ${field.id} ${field.placeholder} ${field.getAttribute("aria-label") ?? ""}`;
        return box.width > 0 && box.height > 0 && !field.disabled && !field.readOnly && field.type !== "search" && field.getAttribute("role") !== "combobox" && !field.closest('[role="search"]') && !/\b(search|find|filter|query)\b/i.test(described) && !["email", "password", "tel", "url", "number"].includes(field.type) && !Array.from(field.closest("form")?.querySelectorAll('button, input[type="submit"]') ?? []).some((button) => /sign ?in|log ?in|subscribe|search|join|sign ?up|register|continue|\bgo\b|send/i.test(button.textContent || button.value || ""));
      });
      const preferred = candidates.find((field) => field.tagName === "TEXTAREA") ?? candidates.find((field) => field.closest("form")) ?? candidates[0];
      return preferred ? Array.from(root.querySelectorAll(selector)).indexOf(preferred) : -1;
    }, textInputSelector);
    if (fieldIndex < 0) {
      return {
        status: "not-applicable",
        reason: "No text field that holds editable work (not a search, sign-in, newsletter or email field)."
      };
    }
    const field = scope.locator(textInputSelector).nth(fieldIndex);
    const linkIndex = await scope.evaluate((root) => {
      const links = Array.from(root.querySelectorAll("a[href]"));
      const target = links.find((link) => {
        const box = link.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && link.target !== "_blank" && /^(https?|file):/.test(link.href) && link.href.split("#")[0] !== location.href.split("#")[0];
      });
      return target ? links.indexOf(target) : -1;
    });
    const triggers = [];
    if (linkIndex >= 0) {
      const handle = await scope.locator("a[href]").nth(linkIndex).elementHandle();
      if (handle)
        triggers.push(handle);
    }
    const backHandle = await scope.getByRole("button", {
      name: /^\W*(back|cancel|close|leave|exit|go back)\b/i
    }).first().elementHandle({ timeout: 500 }).catch(() => null);
    if (backHandle)
      triggers.push(backHandle);
    if (triggers.length === 0) {
      return {
        status: "not-applicable",
        reason: "No in-app link or Back/Cancel control to leave through."
      };
    }
    const dialogs = [];
    const onDialog = (dialog) => {
      dialogs.push(dialog.type());
      dialog.dismiss().catch(() => {
        return;
      });
    };
    const visibleDialogs = () => scope.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).count();
    page.on("dialog", onDialog);
    try {
      const findings = [];
      const original = await field.inputValue();
      const edited = `${original} edited`;
      await field.fill(edited, { timeout: 3000 });
      for (const trigger of triggers) {
        const urlBefore = page.url();
        try {
          const linesBefore = await bounded(linesOf(scope));
          const dialogsBefore = dialogs.length;
          const visibleBefore = await bounded(visibleDialogs());
          await trigger.click({ noWaitAfter: true, timeout: 2000 });
          await settle(page, 300);
          if (page.url() !== urlBefore) {
            findings.push({
              message: `Leaving navigated from ${urlBefore} to ${page.url()} with an unsaved edit and no confirmation (limit: the URL is unchanged until the person confirms).`
            });
            break;
          }
          const added = newLines(linesBefore, await bounded(linesOf(scope)));
          const confirmed = dialogs.length > dialogsBefore || await bounded(visibleDialogs()) > visibleBefore || confirmPattern.test(added.join(" "));
          const value = await field.inputValue({ timeout: 1000 }).catch(() => null);
          if (!confirmed) {
            findings.push({
              message: "A leave control showed no confirmation (no dialog, no beforeunload, no Keep editing prompt) while the field held an unsaved edit."
            });
          }
          if (value !== edited) {
            findings.push({
              message: `Field value is "${value ?? ""}" after the leave attempt, expected the unsaved "${edited}" to remain until confirmed.`
            });
          }
          if (confirmed && triggers.length > 1) {
            await page.keyboard.press("Escape");
            await scope.getByRole("button", {
              name: /^(keep editing|stay( on this page)?|continue editing)\b/i
            }).first().click({ timeout: 500 }).catch(() => {
              return;
            });
            await settle(page, 100);
          }
        } catch {
          findings.push({
            message: "Activating a leave control tore down the page while the field held an unsaved edit and no confirmation was shown."
          });
          break;
        }
      }
      if (mode === "page" && findings.length === 0) {
        const dialogsBefore = dialogs.length;
        const navigated = await page.goto("about:blank").then(() => true).catch(() => false);
        if (navigated && dialogs.length === dialogsBefore) {
          findings.push({
            message: "page.goto away from a page with an unsaved edit showed no beforeunload dialog."
          });
        }
      }
      return asResult(findings);
    } finally {
      page.off("dialog", onDialog);
      for (const handle of triggers)
        await handle.dispose().catch(() => {
          return;
        });
    }
  }
};
var resultCountProbe = {
  id: "UI-193",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen renders its 'rows' as one comma-joined text node, so there are no row elements to count against the label."
  },
  async run({ page, scope }) {
    const measure = () => scope.evaluate((root) => {
      const totalForm = /^\s*(?:showing\s+)?(\d[\d,]*)\s+(?:results?|items?|matches|records?|rows?|entries|products?|users?|people|found)\b/i;
      const rangeForm = /^\s*showing\s+(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s+of\s+\d/i;
      const ofForm = /^\s*(?:showing\s+)?(\d[\d,]*)\s+of\s+\d/i;
      const noneForm = /^\s*no\s+(?:results?|items?|matches|records?|entries)\b/i;
      const toNumber = (text) => Number(text.replace(/,/g, ""));
      const read = (text) => {
        const range = rangeForm.exec(text);
        if (range)
          return toNumber(range[2] ?? "0") - toNumber(range[1] ?? "0") + 1;
        const total = totalForm.exec(text) ?? ofForm.exec(text);
        if (total)
          return toNumber(total[1] ?? "0");
        return noneForm.test(text) ? 0 : null;
      };
      const labels = [];
      for (const element of root.querySelectorAll("*")) {
        const text = (element.textContent ?? "").trim();
        if (text.length > 80 || read(text) === null)
          continue;
        if (Array.from(element.children).some((child) => read((child.textContent ?? "").trim()) !== null))
          continue;
        if (element.closest('header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"]'))
          continue;
        labels.push(element);
      }
      if (labels.length === 0)
        return { label: null, rows: null, paginated: false };
      const collections = 'ul, ol, tbody, table, [role="list"], [role="grid"], [role="table"], [role="rowgroup"], [role="feed"], [role="listbox"]';
      const visible = (element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      const rowsOf = (container) => {
        let items;
        if (container.matches("table")) {
          if (container.querySelector("tbody"))
            return [];
          items = Array.from(container.rows);
        } else if (container.matches("tbody")) {
          items = Array.from(container.children);
        } else if (container.matches('[role="grid"], [role="table"], [role="rowgroup"]')) {
          items = Array.from(container.querySelectorAll('[role="row"]'));
        } else {
          items = Array.from(container.children);
        }
        return items.filter((item) => visible(item));
      };
      const analyse = (label) => {
        const text = (label.textContent ?? "").trim();
        const expected = read(text) ?? 0;
        let rows = null;
        let region = label.parentElement;
        for (let depth = 0;region && depth < 6; depth += 1) {
          let best = 0;
          let found = false;
          for (const container of region.querySelectorAll(collections)) {
            if (container.contains(label) || container.closest('nav, [role="navigation"], [role="menu"], [role="tablist"], header, footer, aside') || container.querySelector('input[type="checkbox"], input[type="radio"]'))
              continue;
            const count = rowsOf(container).length;
            if (count > 0)
              found = true;
            best = Math.max(best, count);
          }
          if (found) {
            rows = best;
            break;
          }
          region = region.parentElement;
        }
        const paginated = Boolean((region ?? root).querySelector('nav[aria-label*="pag" i], [class*="pagination" i], [aria-label*="next page" i]') || Array.from((region ?? root).querySelectorAll("button, a, [role='button']")).some((control) => /^\s*(next|load more|show more|more results)\b/i.test(control.textContent ?? "")));
        return { label: { text, expected }, rows, paginated };
      };
      const measured = labels.map((candidate) => analyse(candidate));
      return measured.find((entry) => entry.rows !== null) ?? measured[0];
    });
    const initial = await measure();
    if (!initial.label) {
      return {
        status: "not-applicable",
        reason: "No 'N results' style count label in scope."
      };
    }
    const controls = scope.locator('[aria-pressed], input[type="checkbox"], input[type="radio"], select, [role="switch"], [role="checkbox"]');
    const findings = [];
    let compared = 0;
    const compare = (state, step) => {
      if (!state.label || state.rows === null)
        return;
      compared += 1;
      const { expected, text } = state.label;
      if (expected === state.rows)
        return;
      if (expected > state.rows && state.paginated)
        return;
      findings.push({
        message: `Count label "${text}" says ${expected} but ${state.rows} rows are rendered ${step} (limit: equal).`
      });
    };
    compare(initial, "before any filter");
    const total = await controls.count();
    let exercised = 0;
    for (let index = 0;index < total && exercised < 4; index += 1) {
      const control = controls.nth(index);
      const skip = await control.evaluate((node) => {
        if (node.closest("nav, header, footer, [role='navigation'], [role='dialog'], [role='alertdialog'], [class*='cookie' i], [id*='cookie' i], [class*='consent' i], [id*='consent' i]"))
          return true;
        const name = `${node.getAttribute("aria-label") ?? ""} ${node.labels?.[0]?.textContent ?? ""} ${node.textContent ?? ""}`;
        return /theme|dark|mode|cookie|consent|newsletter|remember|subscribe|agree|terms|privacy/i.test(name);
      });
      if (skip)
        continue;
      exercised += 1;
      const tag = await control.evaluate((node) => node.tagName.toLowerCase());
      if (tag === "select") {
        const options = await control.locator("option").count();
        for (let option = 1;option < Math.min(options, 3); option += 1) {
          await control.selectOption({ index: option }, { timeout: 1500 }).catch(() => {
            return;
          });
          await settle(page, 250);
          compare(await measure(), `after choosing option ${option + 1}`);
        }
      } else {
        await control.click({ timeout: 1500 }).catch(() => {
          return;
        });
        await settle(page, 250);
        compare(await measure(), `after filter control ${index + 1}`);
      }
    }
    if (compared === 0) {
      return {
        status: "not-verified",
        reason: "A count label exists but no list or table of rows could be found beside it."
      };
    }
    return asResult(findings);
  }
};
var progressProbe = {
  id: "UI-194",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings = [];
      let examined = 0;
      const describe = (element) => element.tagName.toLowerCase() + (element.getAttribute("role") ? `[role=${element.getAttribute("role")}]` : "");
      const bars = Array.from(root.querySelectorAll('[role="progressbar"], progress'));
      for (const bar of bars) {
        examined += 1;
        const isNative = bar instanceof HTMLProgressElement;
        const min = Number(bar.getAttribute("aria-valuemin") ?? 0);
        const max = Number(bar.getAttribute("aria-valuemax") ?? (isNative ? bar.max : 100));
        const nowAttribute = bar.getAttribute("aria-valuenow");
        const now = nowAttribute !== null ? Number(nowAttribute) : isNative && bar.hasAttribute("value") ? bar.value : NaN;
        if (!Number.isNaN(now) && (now > max || now < min)) {
          findings.push({
            message: `aria-valuenow ${now} outside ${min}..${max}`,
            element: describe(bar)
          });
        }
        const trackWidth = bar.getBoundingClientRect().width;
        for (const child of bar.querySelectorAll("*")) {
          const width = child.getBoundingClientRect().width;
          if (width > trackWidth + 1) {
            findings.push({
              message: `fill width ${Math.round(width)} > track width ${Math.round(trackWidth)} + 1`,
              element: describe(child)
            });
          }
        }
      }
      const painted = (style) => style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent" || style.backgroundImage !== "none";
      const tracks = [];
      for (const fill of root.querySelectorAll("div, span, i")) {
        const track = fill.parentElement;
        if (!track || track === root || bars.some((bar) => bar.contains(fill)))
          continue;
        if ((fill.textContent ?? "").trim() || (track.textContent ?? "").trim())
          continue;
        const fillBox = fill.getBoundingClientRect();
        const trackBox = track.getBoundingClientRect();
        if (fillBox.height === 0 || trackBox.height > 24 || trackBox.width < 40 || Math.abs(fillBox.height - trackBox.height) > 2)
          continue;
        const trackStyle = getComputedStyle(track);
        const trackPainted = painted(trackStyle) || Number.parseFloat(trackStyle.borderTopWidth) > 0;
        const startsAtEdge = Math.abs(fillBox.left - trackBox.left) <= 1 || Math.abs(fillBox.right - trackBox.right) <= 1;
        if (!trackPainted || !painted(getComputedStyle(fill)) || !startsAtEdge)
          continue;
        examined += 1;
        tracks.push(track);
        if (fillBox.width > trackBox.width + 1) {
          findings.push({
            message: `fill width ${Math.round(fillBox.width)} > track width ${Math.round(trackBox.width)} + 1`,
            element: describe(fill)
          });
        }
      }
      const progressWords = /\b(import|upload|download|process|complet|sync|install|finish|progress|done|migrat|scann|send|sent|transfer)/i;
      const nearBar = (element) => {
        let ancestor = element.parentElement;
        for (let depth = 0;ancestor && depth < 3; depth += 1) {
          if (bars.some((bar) => ancestor?.contains(bar)) || tracks.some((track) => ancestor?.contains(track)))
            return true;
          ancestor = ancestor.parentElement;
        }
        return false;
      };
      for (const element of root.querySelectorAll("*")) {
        if (element.children.length > 0)
          continue;
        const text = (element.textContent ?? "").trim();
        if (text.length > 120)
          continue;
        const match = /(\d[\d,]*)\s+of\s+(\d[\d,]*)/i.exec(text);
        if (!match)
          continue;
        if (!progressWords.test(text) && !nearBar(element))
          continue;
        examined += 1;
        const done = Number((match[1] ?? "0").replace(/,/g, ""));
        const total = Number((match[2] ?? "0").replace(/,/g, ""));
        if (done > total) {
          findings.push({
            message: `text "${text}" shows ${done} completed of ${total} (limit: completed <= total)`,
            element: describe(element)
          });
        }
        const percent = /(\d+(?:\.\d+)?)\s*%/.exec(text);
        if (percent && Number(percent[1]) > 100) {
          findings.push({
            message: `text "${text}" shows ${percent[1]}% (limit: 100%)`,
            element: describe(element)
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No progress bar, progress readout or fill/track pair in scope."
      };
    }
    return asResult(outcome.findings);
  }
};
var persistentErrorProbe = {
  id: "UI-195",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const collectErrors = (root) => {
      const visible = (element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      };
      const errors = new Set;
      for (const element of root.querySelectorAll('[role="alert"], [aria-live="assertive"], [class*="error" i], [data-error]'))
        errors.add(element);
      for (const element of root.querySelectorAll("*")) {
        if (Array.from(element.children).some((child) => !child.matches("svg, img, br, b, strong, em, i, code")))
          continue;
        if (element.closest("h1, h2, h3, h4, h5, h6, a, label, nav, button"))
          continue;
        const text = (element.textContent ?? "").trim();
        if (text.length > 0 && text.length < 200 && /\b(failed|failure|couldn.?t|could not|unable to|went wrong|error)\b/i.test(text))
          errors.add(element);
      }
      return [...errors].filter((element) => visible(element)).map((element) => (element.textContent ?? "").replace(/\s+/g, " ").trim()).filter((text) => text.length > 0);
    };
    const original = await scope.evaluate(collectErrors);
    if (original.length === 0) {
      return {
        status: "not-applicable",
        reason: "No visible error message in scope."
      };
    }
    const findings = [];
    const check = async (step) => {
      const remaining = await scope.evaluate(collectErrors).catch(() => []);
      const gone = original.filter((text) => !remaining.includes(text));
      if (gone.length > 0) {
        findings.push({
          message: `${gone.length} of ${original.length} visible error message(s) disappeared after ${step} (limit: stay until the cause is fixed or dismissed): "${gone[0]?.slice(0, 60)}".`
        });
      }
    };
    const picked = await scope.evaluate((root) => {
      const avoid = /dismiss|close|retry|try again|submit|save|send|fix|^ok$|got it|undo|delete|remove|log ?out|sign ?out|buy|pay|purchase|checkout|confirm|×|✕/i;
      const candidates = Array.from(root.querySelectorAll('button, [role="button"]')).filter((button) => {
        const box = button.getBoundingClientRect();
        const name = `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""} ${button.getAttribute("title") ?? ""}`;
        return box.width > 0 && box.height > 0 && button.type !== "submit" && !button.disabled && !avoid.test(name) && !button.closest('[role="alert"], [aria-live], [class*="error" i], [data-error]');
      });
      const chosen = candidates[0];
      if (!chosen)
        return -1;
      return Array.from(root.querySelectorAll('button, [role="button"]')).indexOf(chosen);
    });
    if (picked >= 0) {
      await scope.locator('button, [role="button"]').nth(picked).click({ timeout: 1500 }).catch(() => {
        return;
      });
      await settle(page, 200);
      await check("an unrelated click");
    }
    await page.keyboard.press("Tab");
    await settle(page, 100);
    await check("pressing Tab");
    await page.mouse.wheel(0, 300);
    await settle(page, 100);
    await page.mouse.wheel(0, -300);
    await check("scrolling");
    try {
      await page.clock.install();
      await page.clock.fastForward(60000);
      await settle(page, 100);
      await check("60 seconds of simulated time");
    } catch {} finally {
      await page.clock.resume().catch(() => {
        return;
      });
    }
    return asResult(findings);
  }
};
var interactiveSelector = 'button, [role="button"], input, select, textarea, a[href], [role="link"], [role="menuitem"], [role="tab"], [tabindex]';
var lookalikeDisabledProbe = {
  id: "UI-196",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const survey = await scope.evaluate((root, selector) => {
      const flagged = [];
      const inert = [];
      let examined = 0;
      Array.from(root.querySelectorAll(selector)).forEach((element, index) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || style.visibility === "hidden")
          return;
        const buttonLike = /^(button|input|select|textarea)$/i.test(element.tagName) || element.getAttribute("role") === "button";
        const className = String(element.getAttribute("class") ?? "");
        const disabledClass = className.split(/\s+/).some((token) => /(^|[-_])disabled($|[-_])/i.test(token) && !/[:\[&]/.test(token));
        const opacity = Number(style.opacity);
        const settled = element.getAnimations().length === 0 && opacity >= 0.15;
        const looks = style.cursor === "not-allowed" || disabledClass || buttonLike && settled && opacity < 0.99;
        if (!looks)
          return;
        examined += 1;
        if (element.matches(":disabled"))
          return;
        if (element.getAttribute("aria-disabled") === "true") {
          inert.push(index);
          return;
        }
        flagged.push({
          message: `looks disabled (cursor ${style.cursor}, opacity ${style.opacity}${disabledClass ? ", disabled class" : ""}) but is neither :disabled nor aria-disabled="true"`,
          element: `${element.tagName.toLowerCase()}${className ? `.${className.split(/\s+/).join(".")}` : ""}`
        });
      });
      return { flagged, inert, examined };
    }, interactiveSelector);
    if (survey.examined === 0) {
      return { status: "not-applicable", reason: "No control looks disabled." };
    }
    const findings = survey.flagged.map((entry) => ({
      message: entry.message,
      element: entry.element
    }));
    const requests = [];
    const onRequest = (request) => {
      if (!request.url().startsWith("data:"))
        requests.push(request.url());
    };
    const stateOf = () => scope.evaluate((root) => ({
      url: location.href,
      states: Array.from(root.querySelectorAll("[aria-pressed], [aria-checked], [aria-expanded], [aria-selected]")).map((element) => `${element.getAttribute("aria-pressed")}|${element.getAttribute("aria-checked")}|${element.getAttribute("aria-expanded")}|${element.getAttribute("aria-selected")}`),
      checked: Array.from(root.querySelectorAll("input")).map((input) => `${input.checked}|${input.value}`),
      dialogs: root.querySelectorAll('[role="dialog"], [role="alertdialog"]').length,
      lines: (root.innerText ?? "").split(`
`).map((line) => line.trim()).filter(Boolean)
    }));
    const explanation = /\b(disabled|unavailable|not available|required|can.?t|cannot|unable|must|first|need|until|please|add a|enter a|select a|to (publish|save|continue|submit))\b/i;
    page.on("request", onRequest);
    try {
      for (const index of survey.inert) {
        const control = scope.locator(interactiveSelector).nth(index);
        const before = await stateOf();
        const requestsBefore = requests.length;
        await control.click({ force: true, timeout: 1000 }).catch(() => {
          return;
        });
        const focused = await control.focus({ timeout: 500 }).then(() => true).catch(() => false);
        if (focused) {
          await page.keyboard.press("Enter");
          await page.keyboard.press("Space");
        }
        await settle(page, 200);
        const after = await stateOf().catch(() => null);
        if (!after) {
          findings.push({
            message: "Activating an aria-disabled control tore down the page (limit: no state change)."
          });
          break;
        }
        const changes = [];
        if (requests.length > requestsBefore)
          changes.push(`${requests.length - requestsBefore} request(s)`);
        if (after.url !== before.url)
          changes.push("a navigation");
        if (after.states.join() !== before.states.join())
          changes.push("a toggled aria state");
        if (after.checked.join() !== before.checked.join())
          changes.push("a changed input");
        if (after.dialogs > before.dialogs)
          changes.push("an opened dialog");
        const added = newLines(before.lines, after.lines);
        if (added.length > 0 && !added.every((line) => explanation.test(line)))
          changes.push(`new text "${added[0]?.slice(0, 40)}"`);
        if (changes.length > 0) {
          findings.push({
            message: `aria-disabled control caused ${changes.join(", ")} when activated (limit: zero requests and zero state changes, or an explanation).`
          });
        }
      }
    } finally {
      page.off("request", onRequest);
    }
    return asResult(findings);
  }
};
var spinnerProbe = {
  id: "UI-197",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen is a static picture of a spinner next to a note that the request failed; there is no request to hold or abort, so only a reload under page.route can exercise the check."
  },
  async run({ page, scope }) {
    const measure = () => scope.evaluate((root) => {
      const visible = (element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
      };
      const spinnerToken = /(^|[-_])(spinner|spin|loader|loading|throbber)($|[-_])/i;
      const spinners = new Set;
      for (const element of root.querySelectorAll("*")) {
        const className = String(element.getAttribute("class") ?? "");
        const byAnimation = element.getAnimations?.().some((animation) => {
          const effect = animation.effect;
          return effect?.getTiming().iterations === Infinity && effect.getKeyframes().some((frame) => /rotate/i.test(String(frame.transform ?? "")));
        });
        if (element.matches('[role="progressbar"], progress, [aria-busy="true"], svg animateTransform') || className.split(/\s+/).some((token) => spinnerToken.test(token)) || byAnimation) {
          const target = element.matches("animateTransform") ? element.closest("svg") ?? element : element;
          if (visible(target))
            spinners.add(target);
        }
      }
      const retry = Array.from(root.querySelectorAll('button, a, [role="button"]')).filter((element) => visible(element) && /retry|try again|reload|refresh|reconnect/i.test(`${element.textContent ?? ""} ${element.getAttribute("aria-label") ?? ""}`));
      return { spinners: spinners.size, retry: retry.length };
    });
    const held = [];
    let mode = "hold";
    const handler = async (route) => {
      if (mode === "release" || !requestResourceTypes.has(route.request().resourceType())) {
        await route.fallback();
        return;
      }
      if (mode === "abort") {
        await route.abort().catch(() => {
          return;
        });
        return;
      }
      held.push(route);
    };
    await page.route("**/*", handler);
    try {
      await page.reload({ waitUntil: "load" });
      await settle(page, 600);
      if (held.length === 0) {
        return {
          status: "not-applicable",
          reason: "The page made no fetch or XHR requests to fail."
        };
      }
      if ((await measure()).spinners === 0) {
        return {
          status: "not-applicable",
          reason: "No spinner shows while the page's requests are pending."
        };
      }
      mode = "abort";
      for (const route of held)
        await route.abort().catch(() => {
          return;
        });
      let state = await measure();
      for (let waited = 0;waited < 1000 && (state.spinners > 0 || state.retry === 0); waited += 100) {
        await settle(page, 100);
        state = await measure();
      }
      const findings = [];
      if (state.spinners > 0) {
        findings.push({
          message: `${state.spinners} spinner element(s) still visible 1 second after every request failed (limit 0).`
        });
      }
      if (state.retry === 0) {
        findings.push({
          message: "No visible retry control after every request failed."
        });
      }
      return asResult(findings);
    } finally {
      mode = "release";
      for (const route of held)
        await route.fallback().catch(() => {
          return;
        });
      await page.unroute("**/*", handler).catch(() => {
        return;
      });
    }
  }
};
var staleListProbe = {
  id: "UI-198",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen is a still picture of a list plus a toast with no edit control or request to drive, so the edit-then-read sequence cannot run."
  },
  async run({ page, scope }) {
    const editor = scope.getByRole("button", { name: /^\W*(rename|edit)\b/i }).first();
    if (await editor.count() === 0) {
      return {
        status: "not-applicable",
        reason: "No Rename or Edit control in scope."
      };
    }
    const bodyLines = () => page.evaluate(() => document.body.innerText.split(`
`).map((line) => line.trim()).filter(Boolean));
    const confirmationPattern = /\b(saved|renamed|updated|success|changed)/i;
    const waitForConfirmation = async (baseline, milliseconds) => {
      for (let waited = 0;waited <= milliseconds; waited += 100) {
        const added = newLines(baseline, await bodyLines()).filter((line) => confirmationPattern.test(line));
        if (added.length > 0)
          return added;
        await settle(page, 100);
      }
      return [];
    };
    const handler = async (route) => {
      const request = route.request();
      if (requestResourceTypes.has(request.resourceType()) && request.method() !== "GET") {
        await settle(page, 500);
      }
      await route.fallback();
    };
    const baselineText = (await linesOf(scope)).join(`
`);
    await page.evaluate(() => document.querySelectorAll("input, textarea").forEach((element) => element.setAttribute("data-loupe-before", "")));
    await page.route("**/*", handler);
    try {
      await editor.click({ timeout: 3000 });
      await settle(page, 150);
      const fieldHandle = (await scope.evaluateHandle((root) => {
        const isField = (element) => Boolean(element && root.contains(element) && element.matches('input:not([type]), input[type="text" i], input[type="search" i], textarea'));
        if (isField(document.activeElement))
          return document.activeElement;
        return Array.from(root.querySelectorAll('input:not([type]), input[type="text" i], textarea')).find((field) => !field.hasAttribute("data-loupe-before") && field.getBoundingClientRect().width > 0) ?? null;
      })).asElement();
      if (!fieldHandle) {
        return {
          status: "not-verified",
          reason: "No text field appeared or took focus after Rename or Edit."
        };
      }
      const oldValue = (await fieldHandle.inputValue()).trim();
      const newValue = "Loupe probe title";
      await fieldHandle.fill(newValue, { timeout: 3000 });
      const before = await bodyLines();
      await fieldHandle.press("Enter", { timeout: 3000 });
      let confirmation = await waitForConfirmation(before, 1500);
      if (confirmation.length === 0) {
        await scope.getByRole("button", {
          name: /^\W*(save|ok|done|rename|update|apply)\b/i
        }).first().click({ timeout: 500 }).catch(() => {
          return;
        });
        confirmation = await waitForConfirmation(before, 2500);
      }
      if (confirmation.length === 0) {
        return {
          status: "not-verified",
          reason: "No success confirmation appeared after submitting the edit."
        };
      }
      const lines = (await linesOf(scope)).filter((line) => !confirmation.includes(line));
      const text = lines.join(`
`);
      const findings = [];
      if (!text.includes(newValue)) {
        findings.push({
          message: `The list does not show the new value "${newValue}" when the confirmation appears (limit: shown as soon as the confirmation does).`
        });
      }
      const countOf = (haystack) => oldValue ? haystack.split(oldValue).length - 1 : 0;
      if (oldValue && oldValue !== newValue && countOf(baselineText) > 0 && countOf(text) >= countOf(baselineText)) {
        findings.push({
          message: `The stale value "${oldValue}" is still shown ${countOf(text)} time(s) after the confirmation, as before the edit (limit: replaced by the new value).`
        });
      }
      return asResult(findings);
    } finally {
      await page.unroute("**/*", handler).catch(() => {
        return;
      });
      await page.evaluate(() => document.querySelectorAll("[data-loupe-before]").forEach((element) => element.removeAttribute("data-loupe-before"))).catch(() => {
        return;
      });
    }
  }
};
var guarded = (probe) => ({
  ...probe,
  async run(context) {
    try {
      return await probe.run(context);
    } catch (error) {
      const reason = String(error).split(`
`)[0] ?? "unknown error";
      return {
        status: "not-verified",
        reason: `${probe.id} could not finish its scripted interaction: ${reason}`
      };
    }
  }
});
var probes3 = [
  staleSearchProbe,
  savedUntilFailureProbe,
  undoProbe,
  leaveGuardProbe,
  resultCountProbe,
  progressProbe,
  persistentErrorProbe,
  lookalikeDisabledProbe,
  spinnerProbe,
  staleListProbe
].map(guarded);

// src/probes/categories/color.ts
function verdict3(findings, seen, noun) {
  if (findings.length > 0) {
    return { status: "fail", findings };
  }
  return seen === 0 ? { status: "not-applicable", reason: `No ${noun} in scope.` } : { status: "pass" };
}
async function measureTextOverImage(page, scope) {
  const candidates = await scope.evaluate((root) => {
    const hasMediaBehind = (element, rect) => {
      let image = false;
      let gradient = false;
      for (let ancestor = element;ancestor; ancestor = ancestor.parentElement) {
        const value = getComputedStyle(ancestor).backgroundImage;
        if (value === "none")
          continue;
        if (value.includes("url("))
          image = true;
        else
          gradient = true;
      }
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) {
        const hit = document.elementsFromPoint(x, y).some((other) => other !== element && !other.contains(element) && !element.contains(other) && other.matches("img, video, picture, canvas"));
        if (hit)
          image = true;
      }
      return image ? 2 : gradient ? 1 : 0;
    };
    const found = [];
    for (const element of root.querySelectorAll("*")) {
      if (element.closest("script, style, svg"))
        continue;
      if (!element.checkVisibility())
        continue;
      const hasText = [...element.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim() !== "");
      if (!hasText)
        continue;
      const priority = hasMediaBehind(element, element.getBoundingClientRect());
      if (priority > 0)
        found.push({ element, priority });
    }
    found.sort((a, b) => b.priority - a.priority);
    return found.slice(0, 12).map(({ element }, index) => {
      element.setAttribute("data-loupe-text", String(index));
      const style = getComputedStyle(element);
      const own = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim() !== "");
      return {
        index,
        color: style.color,
        size: parseFloat(style.fontSize),
        weight: parseInt(style.fontWeight, 10) || 400,
        label: (own?.textContent ?? "").trim().slice(0, 30)
      };
    });
  });
  if (candidates.length === 0)
    return { findings: [], seen: 0 };
  const findings = [];
  await scope.evaluate((root) => {
    const saved = [];
    const properties = ["color", "-webkit-text-fill-color", "text-shadow"];
    for (const element of [
      root,
      ...root.querySelectorAll("*")
    ]) {
      if (!element.style)
        continue;
      saved.push([
        element,
        properties.flatMap((property) => [
          element.style.getPropertyValue(property),
          element.style.getPropertyPriority(property)
        ])
      ]);
      element.style.setProperty("color", "transparent", "important");
      element.style.setProperty("-webkit-text-fill-color", "transparent", "important");
      element.style.setProperty("text-shadow", "none", "important");
    }
    window.__loupeSaved = saved;
    for (const animation of document.getAnimations()) {
      try {
        animation.finish();
      } catch {}
    }
  });
  try {
    for (const candidate of candidates) {
      const box = await scope.evaluate((root, index) => {
        const element = root.querySelector(`[data-loupe-text="${index}"]`);
        if (!element)
          return null;
        element.scrollIntoView({
          block: "center",
          inline: "center",
          behavior: "instant"
        });
        const range = document.createRange();
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const child of element.childNodes) {
          if (child.nodeType !== Node.TEXT_NODE || !(child.textContent ?? "").trim())
            continue;
          range.selectNodeContents(child);
          for (const rect of range.getClientRects()) {
            if (rect.width === 0 || rect.height === 0)
              continue;
            left = Math.min(left, rect.left);
            top = Math.min(top, rect.top);
            right = Math.max(right, rect.right);
            bottom = Math.max(bottom, rect.bottom);
          }
        }
        return Number.isFinite(left) ? {
          x: Math.max(0, left),
          y: Math.max(0, top),
          width: Math.min(right, innerWidth) - Math.max(0, left),
          height: Math.min(bottom, innerHeight) - Math.max(0, top)
        } : null;
      }, candidate.index);
      if (!box || box.width < 1 || box.height < 1)
        continue;
      const png = await page.screenshot({ clip: box });
      const measured = await page.evaluate(async ({ base64, color }) => {
        const image = new Image;
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", {
          willReadFrequently: true
        });
        if (!context)
          return null;
        context.drawImage(image, 0, 0);
        const toLinear = (value) => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        };
        const luminance = (r, g, b) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
        const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!swatch)
          return null;
        swatch.fillStyle = color;
        swatch.fillRect(0, 0, 1, 1);
        const [tr = 0, tg = 0, tb = 0, ta = 255] = swatch.getImageData(0, 0, 1, 1).data;
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let lightest = { value: -1, r: 0, g: 0, b: 0 };
        let darkest = { value: 2, r: 0, g: 0, b: 0 };
        for (let offset = 0;offset < data.length; offset += 4) {
          const r = data[offset] ?? 0;
          const g = data[offset + 1] ?? 0;
          const b = data[offset + 2] ?? 0;
          const value = luminance(r, g, b);
          if (value > lightest.value)
            lightest = { value, r, g, b };
          if (value < darkest.value)
            darkest = { value, r, g, b };
        }
        const alpha = ta / 255;
        const contrastOver = (pixel) => {
          const blended = luminance(tr * alpha + pixel.r * (1 - alpha), tg * alpha + pixel.g * (1 - alpha), tb * alpha + pixel.b * (1 - alpha));
          return (Math.max(blended, pixel.value) + 0.05) / (Math.min(blended, pixel.value) + 0.05);
        };
        return {
          worst: Math.min(contrastOver(lightest), contrastOver(darkest))
        };
      }, { base64: png.toString("base64"), color: candidate.color });
      if (!measured)
        continue;
      const large = candidate.size >= 24 || candidate.size >= 18.66 && candidate.weight >= 700;
      const limit = large ? 3 : 4.5;
      if (measured.worst < limit) {
        findings.push({
          message: `worst-case contrast ${measured.worst.toFixed(2)}:1 < ${limit}:1 for "${candidate.label}" (${candidate.size}px${large ? ", large" : ""}) over its background`,
          element: `text "${candidate.label}"`
        });
      }
    }
  } finally {
    await scope.evaluate((root) => {
      const holder = window;
      const properties = ["color", "-webkit-text-fill-color", "text-shadow"];
      for (const [element, values] of holder.__loupeSaved ?? []) {
        properties.forEach((property, index) => {
          const value = values[index * 2] ?? "";
          if (value)
            element.style.setProperty(property, value, values[index * 2 + 1] ?? "");
          else
            element.style.removeProperty(property);
        });
      }
      holder.__loupeSaved = undefined;
      root.querySelectorAll("[data-loupe-text]").forEach((element) => element.removeAttribute("data-loupe-text"));
    });
  }
  return { findings, seen: candidates.length };
}
var probes4 = [
  {
    id: "UI-032",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The probe flags the defect stage, but the fixed stage still fails the stated threshold: its 18px bold title is below the 18.66px large-text size, so it needs 4.5:1 against the lightest pixel in its box, and the scrim fades out above the title, so the lightest sampled pixel is barely darkened. Only its 12px subtitle passes. The check also repeats at each viewport width where the crop changes, which a fixed-width stage cannot do."
    },
    async run({ page, scope, mode }) {
      const viewport = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        x: scrollX,
        y: scrollY
      }));
      const widths = mode === "page" ? [375, 768, 1280] : [null];
      const findings = [];
      let seen = 0;
      try {
        for (const width of widths) {
          if (width !== null) {
            await page.setViewportSize({ width, height: viewport.height });
            await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
          }
          const pass = await measureTextOverImage(page, scope);
          seen += pass.seen;
          for (const finding of pass.findings) {
            findings.push(width === null ? finding : {
              ...finding,
              message: `${finding.message} at ${width}px viewport`
            });
          }
        }
      } finally {
        if (mode === "page") {
          await page.setViewportSize({
            width: viewport.width,
            height: viewport.height
          });
        }
        await page.evaluate(({ x, y }) => scrollTo({ left: x, top: y, behavior: "instant" }), viewport);
      }
      return verdict3(findings, seen, "text over a background image, img or video");
    }
  },
  {
    id: "UI-037",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const normalize = (css) => {
          if (!swatch)
            return css;
          swatch.clearRect(0, 0, 1, 1);
          swatch.fillStyle = "#000";
          swatch.fillStyle = css;
          swatch.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data;
          return a === 0 ? null : `rgb(${r},${g},${b})`;
        };
        const colors = new Map;
        let seen = 0;
        for (const button of root.querySelectorAll("button, [role=button], input[type=button], input[type=submit]")) {
          if (!button.checkVisibility())
            continue;
          if (button.disabled || button.getAttribute("aria-disabled") === "true")
            continue;
          seen++;
          const background = getComputedStyle(button).backgroundColor;
          const match = /rgba?\(([^)]+)\)/.exec(background);
          const alpha = match ? match[1]?.split(/[ ,/]+/)[3] ?? "1" : "1";
          if (match && parseFloat(alpha) === 0)
            continue;
          const key = normalize(background);
          if (key)
            colors.set(key, (colors.get(key) ?? 0) + 1);
        }
        return { seen, colors: [...colors.keys()] };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No visible buttons in scope."
        };
      return out.colors.length > 3 ? {
        status: "fail",
        findings: [
          {
            message: `${out.colors.length} distinct button background colors > 3 (${out.colors.join(", ")})`
          }
        ]
      } : { status: "pass" };
    }
  },
  {
    id: "UI-038",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      if (mode === "page")
        await page.emulateMedia({ colorScheme: "dark" });
      try {
        const out = await scope.evaluate((root) => {
          const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const toLinear = (value) => {
            const channel = value / 255;
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          };
          const parse = (css) => {
            if (!swatch)
              return null;
            swatch.clearRect(0, 0, 1, 1);
            swatch.fillStyle = "#000";
            swatch.fillStyle = css;
            swatch.fillRect(0, 0, 1, 1);
            const [r = 0, g = 0, b = 0, a = 0] = swatch.getImageData(0, 0, 1, 1).data;
            return {
              alpha: a / 255,
              luminance: 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
            };
          };
          const opaqueSurface = (element) => {
            for (let node = element;node; node = node.parentElement) {
              const parsed = parse(getComputedStyle(node).backgroundColor);
              if (parsed && parsed.alpha >= 0.99)
                return parsed.luminance;
            }
            return null;
          };
          const findings = [];
          let seen = 0;
          for (const animation of document.getAnimations()) {
            try {
              animation.finish();
            } catch {}
          }
          for (const element of root.querySelectorAll("*")) {
            if (element.matches("img, video, canvas, svg, picture") || element.closest("svg"))
              continue;
            if (!element.checkVisibility())
              continue;
            const own = parse(getComputedStyle(element).backgroundColor);
            if (!own || own.alpha < 0.99)
              continue;
            seen++;
            if (own.luminance < 0.5)
              continue;
            const surround = opaqueSurface(element.parentElement);
            if (surround !== null && surround < 0.18) {
              findings.push({
                message: `opaque background luminance ${own.luminance.toFixed(2)} >= 0.5 sits on a dark surface of luminance ${surround.toFixed(3)} < 0.18`,
                element: `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.split(" ").filter(Boolean).join(".")}` : ""}`
              });
            }
          }
          return { findings, seen };
        });
        return verdict3(out.findings, out.seen, "element with an opaque background");
      } finally {
        if (mode === "page")
          await page.emulateMedia({ colorScheme: null });
      }
    }
  },
  {
    id: "UI-039",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      await page.keyboard.press("Tab");
      const out = await scope.evaluate((root) => {
        const findings = [];
        const selector = "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex='-1']), [contenteditable=''], [contenteditable=true]";
        const targets = [
          ...root.querySelectorAll(selector)
        ].filter((element) => !element.disabled && element.checkVisibility() && element.tabIndex >= 0 && element.getBoundingClientRect().width > 1 && element.getBoundingClientRect().height > 1);
        const snapshot = (element) => {
          for (const animation of element.getAnimations()) {
            try {
              animation.finish();
            } catch {}
          }
          const style = getComputedStyle(element);
          return {
            outlineStyle: style.outlineStyle,
            outlineWidth: parseFloat(style.outlineWidth),
            outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
            boxShadow: style.boxShadow,
            backgroundColor: style.backgroundColor,
            borderColor: `${style.borderTopColor}|${style.borderRightColor}|${style.borderBottomColor}|${style.borderLeftColor}`
          };
        };
        document.activeElement?.blur();
        const before = targets.map(snapshot);
        targets.forEach((element, index) => {
          element.focus();
          const after = snapshot(element);
          const unfocused = before[index];
          const outline = after.outlineStyle !== "none" && after.outlineWidth > 0 && after.outline !== unfocused.outline;
          const shadow = after.boxShadow !== "none" && after.boxShadow !== unfocused.boxShadow;
          const border = after.borderColor !== unfocused.borderColor;
          const fill = after.backgroundColor !== unfocused.backgroundColor;
          const visible = outline || shadow || border || fill;
          if (!visible) {
            findings.push({
              message: `focused with outline-style ${after.outlineStyle}, outline-width ${after.outlineWidth}px, box-shadow ${after.boxShadow}, and unchanged border color: no visible focus indicator`,
              element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`
            });
          }
          element.blur();
        });
        return { findings, seen: targets.length };
      });
      return verdict3(out.findings, out.seen, "focusable element");
    }
  },
  {
    id: "UI-040",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const read = (element) => {
          const style = getComputedStyle(element);
          return {
            opacity: parseFloat(style.opacity),
            color: style.color,
            background: style.backgroundColor,
            filter: style.filter,
            border: style.borderTopColor
          };
        };
        const name = (element) => `${element.tagName.toLowerCase()}${(element.textContent ?? "").trim() ? ` "${(element.textContent ?? "").trim().slice(0, 24)}"` : ""}`;
        const controls = [
          ...root.querySelectorAll("button, input:not([type=hidden]), select, textarea, [role=button], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem]")
        ].filter((element) => element.checkVisibility());
        for (const control of controls) {
          const native = control.hasAttribute("disabled");
          const aria = control.getAttribute("aria-disabled") === "true";
          if (!native && !aria && control.matches(":disabled"))
            continue;
          if (native || aria) {
            seen++;
            const priorTransition = control.style.getPropertyValue("transition");
            const priorPriority = control.style.getPropertyPriority("transition");
            control.style.setProperty("transition", "none", "important");
            const disabledLook = read(control);
            if (native)
              control.toggleAttribute("disabled", false);
            else
              control.setAttribute("aria-disabled", "false");
            const enabledLook = read(control);
            if (native)
              control.toggleAttribute("disabled", true);
            else
              control.setAttribute("aria-disabled", "true");
            if (priorTransition)
              control.style.setProperty("transition", priorTransition, priorPriority);
            else
              control.style.removeProperty("transition");
            const differs = disabledLook.opacity < 1 || disabledLook.color !== enabledLook.color || disabledLook.background !== enabledLook.background || disabledLook.filter !== enabledLook.filter || disabledLook.border !== enabledLook.border;
            if (!differs) {
              findings.push({
                message: `disabled ${name(control)} renders identically to its enabled state: opacity ${disabledLook.opacity}, color ${disabledLook.color}, background ${disabledLook.background}`,
                element: control.tagName.toLowerCase()
              });
            }
          } else {
            const rect = control.getBoundingClientRect();
            if (control.matches("[role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], input[type=checkbox], input[type=radio], input[type=file]") || rect.width <= 1 || rect.height <= 1)
              continue;
            seen++;
            const look = read(control);
            if (look.opacity !== 1) {
              findings.push({
                message: `enabled ${name(control)} renders at opacity ${look.opacity}, expected 1`,
                element: control.tagName.toLowerCase()
              });
            }
          }
        }
        return { findings, seen };
      });
      return verdict3(out.findings, out.seen, "control");
    }
  }
];

// src/probes/categories/controls.ts
var done = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var styleSnapshot = (element) => {
  const style = getComputedStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    boxShadow: style.boxShadow,
    borderColor: style.borderTopColor,
    transform: style.transform,
    textDecoration: style.textDecorationLine
  };
};
var settle2 = (page) => page.waitForTimeout(120);
var changed = (first, second, keys) => keys.filter((key) => first[key] !== second[key]);
var probes5 = [
  {
    id: "UI-051",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen dialogs are plain divs with no dialog element, open attribute or dialog/alertdialog role, so role-based selection finds no dialog in either stage."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const generic = /^(ok|okay|yes|no|confirm|continue|submit)$/i;
        const dialogs = Array.from(root.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')).filter((dialog) => dialog.checkVisibility());
        const findings = [];
        for (const dialog of dialogs) {
          for (const button of Array.from(dialog.querySelectorAll('button, [role="button"], input[type=submit], input[type=button]'))) {
            const labelledby = (button.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
            const name = (button.getAttribute("aria-label") || labelledby.trim() || button.value || button.textContent || button.title || "").trim();
            if (generic.test(name))
              findings.push({
                message: `dialog button named "${name}" matches the generic-label pattern`,
                element: "button"
              });
          }
        }
        return { findings, count: dialogs.length };
      });
      if (result.count === 0)
        return { status: "not-applicable", reason: "No dialog in scope" };
      return done(result.findings);
    }
  },
  {
    id: "UI-053",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen rows are plain divs with no role, onclick or tabindex (their click behavior is not exposed), so neither stage contains a custom control the selector can find."
    },
    async run({ page, scope }) {
      const controls = scope.locator('[role="button"], [role="link"], [role="tab"], [onclick], [tabindex]:not(a, button, input, select, textarea, summary, [tabindex^="-"])');
      const count = await controls.count();
      const findings = [];
      let tested = 0;
      for (let index = 0;index < Math.min(count, 30); index += 1) {
        const control = controls.nth(index);
        await page.mouse.move(0, 0);
        const rest = await control.evaluate((element) => {
          const target = element;
          if (!target.checkVisibility() || target.matches("a[href], button, input, select, textarea"))
            return null;
          if (target.getAttribute("aria-disabled") === "true")
            return null;
          const declaredControl = target.matches('[role="button"], [role="link"], [role="tab"], [onclick]');
          if (!declaredControl) {
            const role = target.getAttribute("role");
            const widgetRoles = [
              "menuitem",
              "menuitemcheckbox",
              "menuitemradio",
              "option",
              "switch",
              "checkbox",
              "radio",
              "treeitem",
              "gridcell",
              "combobox",
              "slider"
            ];
            const style = getComputedStyle(target);
            if (role && !widgetRoles.includes(role) || /auto|scroll|overlay/.test(`${style.overflowX} ${style.overflowY}`) || target.matches('main, section, article, dialog, pre, table, form, summary, [contenteditable]:not([contenteditable="false"])'))
              return null;
          }
          const snapshot = () => [target, ...Array.from(target.querySelectorAll("*")).slice(0, 20)].map((node) => {
            const s = getComputedStyle(node);
            return `${s.backgroundColor}|${s.color}|${s.boxShadow}|${s.textDecorationLine}`;
          }).join(";");
          return {
            cursor: getComputedStyle(target).cursor,
            snapshot: snapshot()
          };
        });
        if (!rest)
          continue;
        tested += 1;
        const label = await control.evaluate((element) => `${element.tagName.toLowerCase()}${element.getAttribute("role") ? `[role=${element.getAttribute("role")}]` : ""} "${(element.textContent ?? "").trim().slice(0, 30)}"`);
        if (rest.cursor !== "pointer")
          findings.push({
            message: `computed cursor "${rest.cursor}" is not "pointer"`,
            element: label
          });
        try {
          await control.hover({ timeout: 1500 });
        } catch {
          continue;
        }
        await settle2(page);
        const hovered = await control.evaluate((element) => [element, ...Array.from(element.querySelectorAll("*")).slice(0, 20)].map((node) => {
          const s = getComputedStyle(node);
          return `${s.backgroundColor}|${s.color}|${s.boxShadow}|${s.textDecorationLine}`;
        }).join(";"));
        if (hovered === rest.snapshot) {
          findings.push({
            message: "color, background-color, text-decoration and box-shadow are identical on hover",
            element: label
          });
        }
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No custom clickable elements in scope"
        };
      return done(findings);
    }
  },
  {
    id: "UI-055",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "Neither specimen has a switch role or switch-styled checkbox (the defect is plain spans, the fixed switch is role=img), so there is nothing clickable to flip."
    },
    async run({ page, scope }) {
      const switches = scope.locator('[role="switch"], input[type=checkbox][switch]');
      const count = await switches.count();
      if (count === 0)
        return { status: "not-applicable", reason: "No switch in scope" };
      const findings = [];
      let exercised = 0;
      for (let index = 0;index < Math.min(count, 10); index += 1) {
        const control = switches.nth(index);
        const read = () => control.evaluate((element) => {
          const input = element;
          const labelledby = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
          const labelText = Array.from(input.labels ?? []).map((label) => label.textContent ?? "").join(" ").trim();
          const name = (labelledby || element.getAttribute("aria-label") || labelText || element.textContent || element.getAttribute("title") || "").trim();
          const state = element.getAttribute("aria-checked") ?? String(input.checked);
          return {
            name,
            state,
            visible: element.checkVisibility()
          };
        });
        const before = await read();
        if (!before.visible)
          continue;
        const press = async () => {
          try {
            await control.click({ timeout: 1500 });
          } catch {
            await control.click({ timeout: 1500, force: true });
          }
        };
        try {
          await press();
        } catch {
          continue;
        }
        exercised += 1;
        await settle2(page);
        const after = await read();
        if (before.state === after.state)
          findings.push({
            message: `state did not flip on click (stayed ${before.state})`,
            element: before.name
          });
        if (before.name !== after.name)
          findings.push({
            message: `name changed from "${before.name}" to "${after.name}"`,
            element: before.name
          });
        if (/^(disable|no|don't|do not|never|hide)\b/i.test(before.name))
          findings.push({
            message: `name "${before.name}" starts with a negation`,
            element: before.name
          });
        await press().catch(() => {
          return;
        });
      }
      if (exercised === 0)
        return {
          status: "not-verified",
          reason: "No visible switch in scope could be clicked"
        };
      return done(findings);
    }
  },
  {
    id: "UI-056",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const parse = (value) => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          if (!match)
            return null;
          const parts = (match[1] ?? "").split(/[,\s/]+/).filter(Boolean).map(Number);
          return {
            r: parts[0] ?? 0,
            g: parts[1] ?? 0,
            b: parts[2] ?? 0,
            a: parts[3] ?? 1
          };
        };
        const luminance = (c) => {
          const channel = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
        };
        const contrast = (a, b) => {
          const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
          return (hi + 0.05) / (lo + 0.05);
        };
        const surface = (element) => {
          let node = element.parentElement;
          while (node) {
            const color = parse(getComputedStyle(node).backgroundColor);
            if (color && color.a === 1)
              return color;
            node = node.parentElement;
          }
          return { r: 255, g: 255, b: 255, a: 1 };
        };
        const buttons = Array.from(root.querySelectorAll('button, input[type=submit], input[type=button], [role="button"]')).filter((button) => button.checkVisibility() && button.getBoundingClientRect().width > 0);
        const groups = new Map;
        for (const button of buttons) {
          const fill = parse(getComputedStyle(button).backgroundColor);
          if (!fill || fill.a !== 1)
            continue;
          const ratio = contrast(fill, surface(button));
          const backdrop = surface(button);
          if (fill.r === backdrop.r && fill.g === backdrop.g && fill.b === backdrop.b)
            continue;
          const spread = Math.max(fill.r, fill.g, fill.b) - Math.min(fill.r, fill.g, fill.b);
          if (spread <= 16 && ratio < 3)
            continue;
          const dialog = button.closest('dialog, [role="dialog"], [role="alertdialog"]') ?? root;
          const entries = groups.get(dialog) ?? [];
          entries.push({
            name: (button.textContent ?? "").trim() || button.getAttribute("aria-label") || "button",
            ratio
          });
          groups.set(dialog, entries);
        }
        const findings = [];
        for (const [group, entries] of groups) {
          if (entries.length > 1) {
            findings.push({
              message: `${entries.length} filled buttons (limit 1): ${entries.map((entry) => `"${entry.name}" ${entry.ratio.toFixed(1)}:1`).join(", ")}`,
              element: group === root ? "view" : "dialog"
            });
          }
        }
        return { findings, buttons: buttons.length };
      });
      if (result.buttons === 0)
        return { status: "not-applicable", reason: "No buttons in scope" };
      return done(result.findings);
    }
  },
  {
    id: "UI-057",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen dialogs are plain divs without dialog semantics, so no open dialog can be selected and the confirm/dismiss order cannot be compared."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const dismiss = /^(cancel|close|no|no thanks|dismiss|not now|never mind|keep editing|go back)$/i;
        const dialogs = Array.from(root.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')).filter((dialog) => dialog.checkVisibility());
        const sides = [];
        for (const dialog of dialogs) {
          const buttons = Array.from(dialog.querySelectorAll('button, [role="button"], input[type=submit]')).filter((button) => button.checkVisibility());
          const name = (button) => (button.getAttribute("aria-label") || button.value || button.textContent || "").trim();
          const allDismiss = buttons.filter((button) => dismiss.test(name(button)));
          const wordedDismiss = allDismiss.filter((button) => (button.textContent ?? "").trim().length > 1);
          const dismissButtons = wordedDismiss.length > 0 ? wordedDismiss : allDismiss;
          const confirmButtons = buttons.filter((button) => !dismiss.test(name(button)) && /\p{L}/u.test(name(button)));
          const rowGap = (a, b) => {
            const first = a.getBoundingClientRect();
            const second = b.getBoundingClientRect();
            return Math.abs(first.top + first.height / 2 - (second.top + second.height / 2));
          };
          let best = null;
          for (const dismissCandidate of dismissButtons) {
            for (const confirmCandidate of confirmButtons) {
              const gap = rowGap(dismissCandidate, confirmCandidate);
              const limit = Math.min(dismissCandidate.getBoundingClientRect().height, confirmCandidate.getBoundingClientRect().height) / 2;
              if (gap > limit)
                continue;
              if (!best || gap < rowGap(best.dismissButton, best.confirmButton))
                best = {
                  dismissButton: dismissCandidate,
                  confirmButton: confirmCandidate
                };
            }
          }
          if (!best)
            continue;
          const { dismissButton, confirmButton } = best;
          sides.push({
            title: (dialog.getAttribute("aria-label") || dialog.querySelector("h1, h2, h3, h4")?.textContent || "dialog").trim(),
            confirmFirst: confirmButton.getBoundingClientRect().left < dismissButton.getBoundingClientRect().left
          });
        }
        return { sides, dialogs: dialogs.length };
      });
      if (result.sides.length < 2)
        return {
          status: "not-applicable",
          reason: `${result.dialogs} dialog(s) with both a confirm and a dismiss button; at least 2 are needed to compare order`
        };
      const first = result.sides[0];
      const findings = result.sides.filter((side) => side.confirmFirst !== first.confirmFirst).map((side) => ({
        message: `confirm is ${side.confirmFirst ? "left" : "right"} of dismiss in "${side.title}" but ${first.confirmFirst ? "left" : "right"} in "${first.title}"`,
        element: "dialog"
      }));
      return done(findings);
    }
  },
  {
    id: "UI-058",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const hoverNone = await page.evaluate(() => matchMedia("(hover: none)").matches);
      if (hoverNone)
        return {
          status: "not-applicable",
          reason: "Context matches (hover: none)"
        };
      const buttons = scope.locator('button, input[type=button], input[type=submit], [role="button"]');
      const count = await buttons.count();
      const findings = [];
      let tested = 0;
      const keys = [
        "backgroundColor",
        "color",
        "boxShadow",
        "borderColor",
        "transform"
      ];
      for (let index = 0;index < Math.min(count, 8); index += 1) {
        const button = buttons.nth(index);
        const usable = await button.evaluate((element) => {
          element.scrollIntoView({ block: "center", behavior: "instant" });
          return element.checkVisibility() && !element.disabled && element.getAttribute("aria-disabled") !== "true";
        });
        if (!usable)
          continue;
        tested += 1;
        const label = await button.evaluate((element) => `button "${(element.textContent ?? element.getAttribute("aria-label") ?? "").trim().slice(0, 30)}"`);
        const snapshot = () => button.evaluate(styleSnapshot);
        await page.mouse.move(0, 0);
        await settle2(page);
        const rest = await snapshot();
        try {
          await button.hover({ timeout: 1500 });
        } catch {
          continue;
        }
        await settle2(page);
        const hovered = await snapshot();
        const hoverDiff = changed(rest, hovered, keys);
        if (hoverDiff.length === 0)
          findings.push({
            message: "no hover change in background-color, color, box-shadow, border-color or transform",
            element: label
          });
        await page.mouse.down();
        await settle2(page);
        const pressed = await snapshot();
        await page.mouse.move(0, 0);
        await page.mouse.up();
        if (changed(rest, pressed, keys).length === 0)
          findings.push({
            message: "pressed state is identical to the rest state in background-color, color, box-shadow, border-color and transform",
            element: label
          });
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No enabled buttons in scope"
        };
      return done(findings);
    }
  },
  {
    id: "UI-059",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen counts clicks in local script and sends no network request, so the delayed-endpoint request count that this rule measures does not exist there."
    },
    async run({ page, scope }) {
      const submit = scope.locator("form button[type=submit]:visible:enabled, form input[type=submit]:visible:enabled, form button:not([type]):visible:enabled").first();
      if (await submit.count() === 0)
        return {
          status: "not-applicable",
          reason: "No form submit button in scope"
        };
      const button = await submit.elementHandle({ timeout: 2000 });
      if (!button)
        return {
          status: "not-verified",
          reason: "The submit button disappeared before it could be used"
        };
      let requests = 0;
      let armed = false;
      const handler = async (route) => {
        const request = route.request();
        const isDocument = request.resourceType() === "document";
        if (request.method() === "GET" && !["fetch", "xhr"].includes(request.resourceType()))
          return route.continue();
        if (armed)
          requests += 1;
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (isDocument)
          return route.abort().catch(() => {
            return;
          });
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: "{}"
        }).catch(() => {
          return;
        });
      };
      await page.route("**/*", handler);
      let timing = null;
      try {
        await button.evaluate((element) => {
          const record = {
            click: null,
            change: null
          };
          const pending = () => element.disabled || element.getAttribute("aria-disabled") === "true" || element.getAttribute("aria-busy") === "true";
          const onClick = () => {
            if (record.click === null)
              record.click = performance.now();
          };
          element.addEventListener("click", onClick, true);
          const observer = new MutationObserver(() => {
            if (record.change === null && pending())
              record.change = performance.now();
          });
          observer.observe(element, {
            attributes: true,
            attributeFilter: ["disabled", "aria-disabled", "aria-busy"]
          });
          window.__loupeSubmitTiming = {
            record,
            stop: () => {
              element.removeEventListener("click", onClick, true);
              observer.disconnect();
            }
          };
        });
        armed = true;
        try {
          await button.dblclick({ timeout: 2000 });
        } catch {
          return {
            status: "not-verified",
            reason: "The submit button could not be double-clicked"
          };
        }
        await page.waitForTimeout(100);
        const state = await button.evaluate((element) => ({
          disabled: element.disabled,
          ariaDisabled: element.getAttribute("aria-disabled") === "true",
          busy: element.getAttribute("aria-busy") === "true"
        })).catch(() => null);
        timing = await page.evaluate(() => {
          const holder = window.__loupeSubmitTiming;
          holder?.stop();
          delete window.__loupeSubmitTiming;
          return holder?.record ?? null;
        }).catch(() => null);
        await page.waitForTimeout(300);
        if (!state)
          return {
            status: "not-verified",
            reason: "The submit button left the page before its state could be read"
          };
        if (requests === 0)
          return {
            status: "not-verified",
            reason: "Double-clicking submit sent no request (form validation or script handling blocked it)"
          };
        const findings = [];
        if (requests !== 1)
          findings.push({
            message: `${requests} requests sent from a double click, expected exactly 1`,
            element: "submit"
          });
        if (!state.disabled && !state.ariaDisabled && !state.busy)
          findings.push({
            message: "button not disabled, aria-disabled or aria-busy 100ms after the first click (limit 100ms)",
            element: "submit"
          });
        else if (timing && timing.click !== null && timing.change !== null) {
          const elapsed = timing.change - timing.click;
          if (elapsed > 100)
            findings.push({
              message: `button took ${Math.round(elapsed)}ms after the first click to show disabled, aria-disabled or aria-busy (limit 100ms)`,
              element: "submit"
            });
        }
        return done(findings);
      } finally {
        await page.evaluate(() => window.__loupeSubmitTiming?.stop()).catch(() => {
          return;
        });
        await page.unroute("**/*", handler);
      }
    }
  },
  {
    id: "UI-060",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "In the defect specimen the delete control is an icon-only button with no accessible name, so the name-based selector cannot identify it; only the fixed stage would be measurable."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const interactive = 'button, a[href], [role="button"], input[type=button], input[type=submit]';
        const nameOf = (element) => {
          const labelledby = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
          return (labelledby || element.getAttribute("aria-label") || element.value || element.textContent || element.title || "").trim();
        };
        const all = Array.from(root.querySelectorAll(interactive)).filter((element) => element.checkVisibility());
        const deletes = all.filter((element) => /delete|remove/i.test(nameOf(element)));
        const findings = [];
        for (const target of deletes) {
          const rect = target.getBoundingClientRect();
          const neighbors = all.filter((other) => other !== target && !deletes.includes(other) && !other.contains(target) && !target.contains(other));
          const gap = (other) => {
            const box = other.getBoundingClientRect();
            const dx = Math.max(box.left - rect.right, rect.left - box.right, 0);
            const dy = Math.max(box.top - rect.bottom, rect.top - box.bottom, 0);
            return Math.hypot(dx, dy);
          };
          const nearest = neighbors.sort((a, b) => gap(a) - gap(b))[0];
          const name = nameOf(target);
          if (!name)
            findings.push({
              message: "delete control has an empty accessible name",
              element: "button"
            });
          if (!nearest || gap(nearest) > 80)
            continue;
          const distance = gap(nearest);
          const mine = getComputedStyle(target);
          const theirs = getComputedStyle(nearest);
          if (distance < 8)
            findings.push({
              message: `gap ${distance.toFixed(1)}px < 8px to neighbor "${nameOf(nearest)}"`,
              element: name
            });
          if (mine.color === theirs.color && mine.backgroundColor === theirs.backgroundColor) {
            findings.push({
              message: `color and background-color match neighbor "${nameOf(nearest)}" (${mine.color} on ${mine.backgroundColor})`,
              element: name
            });
          }
        }
        return { findings, count: deletes.length };
      });
      if (result.count === 0)
        return {
          status: "not-applicable",
          reason: "No delete or remove control in scope"
        };
      return done(result.findings);
    }
  }
];

// src/probes/categories/copy.ts
function verdict4(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
var messageSelector = "[role=status],[role=alert],[aria-live]:not([aria-live=off]):not([aria-live=''])";
var probes6 = [
  {
    id: "UI-154",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const contentName = (element) => {
          const parts = [];
          const walk = (node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              parts.push(node.textContent ?? "");
              return;
            }
            if (!(node instanceof Element))
              return;
            if (node.getAttribute("aria-hidden") === "true" || node.hasAttribute("hidden") || getComputedStyle(node).display === "none")
              return;
            if (node instanceof HTMLImageElement) {
              parts.push(node.alt);
              return;
            }
            for (const child of node.childNodes)
              walk(child);
          };
          for (const child of element.childNodes)
            walk(child);
          return parts.join(" ").replace(/\s+/g, " ").trim();
        };
        const accessibleName = (element) => {
          const labelledBy = element.getAttribute("aria-labelledby");
          if (labelledBy) {
            const text = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").replace(/\s+/g, " ").trim();
            if (text)
              return text;
          }
          const label = element.getAttribute("aria-label")?.trim();
          if (label)
            return label;
          if (element instanceof HTMLInputElement) {
            const value = element.value.trim();
            if (value)
              return value;
            if (element.type === "submit")
              return "Submit";
            if (element.type === "reset")
              return "Reset";
            return "";
          }
          return contentName(element) || element.getAttribute("title")?.trim() || "";
        };
        const buttons = [
          ...root.querySelectorAll("button,input[type=submit],input[type=button],input[type=reset],[role=button]")
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const generic = /^(submit|ok|okay|yes|no|continue|next|confirm|done|go|proceed)$/i;
        const completesPayment = /\b(pay|purchase|buy|place (?:your |the )?order|(?:complete|confirm) (?:your |the )?(?:order|payment|purchase))\b/i;
        const maybePayment = /\b(subscribe|donate|upgrade)\b/i;
        const amount = /[$€£¥₹]\s?\d|\d[\d.,]*\s?[$€£¥₹]|\b[A-Z]{3}\s?\d|\d\s?(?:USD|EUR|GBP|JPY|CAD|AUD|CHF|INR)\b/;
        const inPaymentContext = (button) => {
          const container = button.closest("form,dialog,[role=dialog],[role=alertdialog]") ?? button.parentElement?.parentElement ?? button;
          return !!container.querySelector("input[autocomplete^=cc-]") || amount.test(container.textContent ?? "");
        };
        const findings = [];
        const named = buttons.map((button) => ({ button, label: accessibleName(button) })).filter((entry) => entry.label);
        for (const { button, label } of named) {
          if (generic.test(label)) {
            findings.push({
              message: `button name "${label}" is a generic label that does not say what happens`,
              element: name(button)
            });
          } else if ((completesPayment.test(label) || maybePayment.test(label) && inPaymentContext(button)) && !amount.test(label)) {
            findings.push({
              message: `payment button "${label}" has no amount (expected a currency amount such as $48.00)`,
              element: name(button)
            });
          }
        }
        return { count: named.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No named buttons in scope."
        };
      return verdict4(outcome.findings);
    }
  },
  {
    id: "UI-155",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The rule performs an action with a unique object name and reads the toast it produces. The specimen stage is a static div with no live region or role and no action to trigger, so the probe cannot find it by semantics, and the unique-name half of the check has nothing to run against."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root, selector) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const regions = [
          ...root.querySelectorAll(selector)
        ].filter((region) => {
          const rect = region.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && !!region.textContent?.trim();
        });
        const generic = /^\W*(success|successful|done|saved|ok|operation completed successfully)\W*$/i;
        const findings = [];
        for (const region of regions) {
          const text = (region.textContent ?? "").replace(/\s+/g, " ").trim();
          if (generic.test(text)) {
            findings.push({
              message: `success message "${text}" matches the generic pattern and names no object`,
              element: name(region)
            });
          }
        }
        return { count: regions.length, findings };
      }, messageSelector);
      if (outcome.findings.length > 0)
        return verdict4(outcome.findings);
      return {
        status: "not-verified",
        reason: outcome.count === 0 ? "No status or alert region with text is present; perform an action with a recognisable object name and read its toast." : "No status message is generic, but whether each one contains the object's unique name can only be checked by performing the action with a known name."
      };
    }
  },
  {
    id: "UI-158",
    tier: "behavior",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const blocks = [...root.querySelectorAll("*")].filter((element) => {
          if (element.closest("script,style,template,code,pre"))
            return false;
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0)
            return false;
          return [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        });
        const vague = /\bsome (items|files|records|rows)\b/i;
        const failure = /\b(could not|couldn't|can't|cannot|failed|weren't|wasn't|were not|was not|not (?:imported|uploaded|saved|processed|sent))\b/i;
        const noun = /\b(items|files|records|rows|entries|contacts|lines|attachments|photos|messages|users|documents)\b/i;
        const partial = /\b(some|several|a few|certain|not all|others|the rest|the remaining|one or more)\b/i;
        const findings = [];
        let messages = 0;
        for (const block of blocks) {
          const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
          const isVague = vague.test(text);
          const isPartial = failure.test(text) && noun.test(text) && partial.test(text);
          const isCounted = failure.test(text) && noun.test(text) && /\d/.test(text);
          if (!isVague && !isPartial && !isCounted)
            continue;
          messages++;
          if (isVague) {
            findings.push({
              message: `"${text}" matches the pattern "some items/files/records/rows" instead of naming the failures`,
              element: name(block)
            });
          } else if (isPartial && !/\d/.test(text)) {
            findings.push({
              message: `partial-failure message "${text}" contains no failure count`,
              element: name(block)
            });
          }
        }
        return { messages, findings };
      });
      if (outcome.messages === 0)
        return {
          status: "not-verified",
          reason: "No partial-failure message is present; trigger a partial failure with a known number of named items and read the message."
        };
      return verdict4(outcome.findings);
    }
  },
  {
    id: "UI-159",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const leak = /\{\{|\}\}|\$\{|<%|\[object Object\]|\bundefined\b|\bnull\b|\bNaN\b/g;
        const literal = "code,pre,kbd,samp,var,textarea,script,style,noscript,template";
        const findings = [];
        const matches = new Set;
        let characters = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode();node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.closest(literal))
            continue;
          if (!parent.checkVisibility({ visibilityProperty: true }))
            continue;
          const text = node.textContent ?? "";
          characters += text.trim().length;
          for (const match of text.match(leak) ?? [])
            matches.add(match);
        }
        if (matches.size > 0) {
          findings.push({
            message: `rendered text contains leaked placeholder(s): ${[...matches].map((match) => JSON.stringify(match)).join(", ")}`,
            element: name(root)
          });
        }
        const attributes = ["title", "alt", "placeholder", "aria-label"];
        const withAttributes = [
          root,
          ...root.querySelectorAll(attributes.map((a) => `[${a}]`).join(","))
        ].filter((element) => attributes.some((a) => element.hasAttribute(a)));
        for (const element of withAttributes) {
          if (element.closest("code,pre,kbd,samp,script,style,template"))
            continue;
          for (const attribute of attributes) {
            const hits = new Set((element.getAttribute(attribute) ?? "").match(leak) ?? []);
            if (hits.size > 0) {
              findings.push({
                message: `${attribute} attribute contains leaked placeholder(s): ${[...hits].map((match) => JSON.stringify(match)).join(", ")}`,
                element: name(element)
              });
            }
          }
        }
        return {
          empty: characters === 0 && withAttributes.length === 0,
          findings
        };
      });
      if (outcome.empty)
        return {
          status: "not-applicable",
          reason: "No rendered text or text attributes in scope."
        };
      return verdict4(outcome.findings);
    }
  }
];

// src/probes/categories/data.ts
import { readFile } from "node:fs/promises";
async function inScope(page, locator, fn, ...helpers) {
  await locator.evaluate((element) => element.setAttribute("data-loupe-root", ""));
  try {
    return await page.evaluate(`(${fn.toString()})(document.querySelector("[data-loupe-root]"), ${helpers.map((helper) => helper.toString()).join(", ")})`);
  } finally {
    await locator.evaluate((element) => element.removeAttribute("data-loupe-root")).catch(() => {});
  }
}
var verdict5 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var numericColumns = (root) => {
  const numeric = /^[−\-+(]?\s?[$€£¥]?\s?\.?\d[\d,.\s ]*\s?(%|[kKMB])?\)?$/;
  const placeholder = /^(—|–|-|n\/a|na|null|none|tbd|\?)$/i;
  const identifierHeader = /(^|[^a-z])(id|zip|postal|postcode|post code|phone|tel|fax|year|code|sku|ref|isbn|ssn)([^a-z]|$)|#/i;
  const grouped = /^[^\d]*\d{1,3}([\s ]\d{3})+([.,]\d+)?[^\d]*$/;
  const identifierCell = (text) => /^[^\d]*0\d/.test(text) || /\d[\s ]\d/.test(text) && !grouped.test(text);
  const columns = [];
  [...root.querySelectorAll("table")].forEach((table, tableIndex) => {
    const rows = [...table.querySelectorAll("tr")].filter((row) => row.querySelectorAll("td").length > 0);
    const width = Math.max(0, ...rows.map((row) => row.children.length));
    for (let index = 0;index < width; index += 1) {
      const cells = rows.map((row) => row.children[index]).filter((cell) => cell?.tagName === "TD").map((element) => ({
        element,
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim()
      }));
      const values = cells.filter((cell) => cell.text !== "" && !placeholder.test(cell.text));
      const numbers = values.filter((cell) => numeric.test(cell.text));
      if (numbers.length < 2 || numbers.length !== values.length)
        continue;
      const headerRow = table.querySelector("tr");
      const header = (headerRow?.children[index]?.textContent ?? "").trim();
      if (identifierHeader.test(header))
        continue;
      if (numbers.some((cell) => identifierCell(cell.text)))
        continue;
      columns.push({ table: tableIndex, index, header, cells: numbers });
    }
  });
  return columns;
};
var NUMERIC_COLUMN_SCOPE_MESSAGE = "No table column of numbers in scope.";
var digitWidthDifference = (cell, text) => {
  const measure = (digit) => {
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;display:inline-block";
    probe.textContent = text.replace(/\d/g, digit);
    cell.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };
  return Math.abs(measure("1") - measure("0"));
};
var nextFrame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => {});
async function viewportAt(page, mode, size, work) {
  if (mode === "fixture")
    return work();
  const original = page.viewportSize() ?? await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));
  await page.setViewportSize(size);
  await nextFrame(page);
  try {
    return await work();
  } finally {
    await page.setViewportSize(original);
  }
}
async function withRewrittenData(page, rewrite, work) {
  let count = 0;
  const handler = async (route) => {
    const type = route.request().resourceType();
    if (type !== "fetch" && type !== "xhr")
      return route.continue();
    let response;
    try {
      response = await route.fetch();
    } catch {
      return route.continue();
    }
    const body = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return route.fulfill({ response, body });
    }
    const replaced = JSON.stringify(rewrite(parsed));
    if (replaced !== JSON.stringify(parsed))
      count += 1;
    return route.fulfill({ response, body: replaced });
  };
  await page.route("**/*", handler);
  try {
    return await work(() => count);
  } finally {
    await page.unroute("**/*", handler);
  }
}
var textOf = (scope) => scope.evaluate((root) => root.innerText);
var probes7 = [
  {
    id: "UI-081",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const outcome = await inScope(page, scope, (root, columnsOf, widthGap) => {
        const columns = columnsOf(root);
        if (columns.length === 0)
          return null;
        const out = [];
        for (const column of columns)
          for (const cell of column.cells) {
            const align = getComputedStyle(cell.element).textAlign;
            if (align !== "right" && align !== "end")
              out.push({
                message: `"${cell.text}" in column "${column.header}" has text-align ${align}, expected right`
              });
            const gap = widthGap(cell.element, cell.text);
            if (gap > 0.5)
              out.push({
                message: `"${cell.text}" in column "${column.header}": digits of 1 and 0 differ by ${gap.toFixed(2)}px, limit 0.5px (not tabular figures)`
              });
          }
        return out;
      }, numericColumns, digitWidthDifference);
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: NUMERIC_COLUMN_SCOPE_MESSAGE
        };
      return verdict5(outcome);
    }
  },
  {
    id: "UI-082",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const outcome = await inScope(page, scope, (root, columnsOf) => {
        const columns = columnsOf(root);
        if (columns.length === 0)
          return null;
        const fractionDigits = (text) => {
          const match = text.match(/\.(\d+)/);
          return match ? (match[1] ?? "").length : 0;
        };
        const unit = /[$€£¥%]|\(.+\)|\b(kg|g|lb|oz|km|m|cm|mm|mi|ms|s|min|h|hr|hrs|px|gb|mb|kb|tb|usd|eur|gbp|cad|aud|jpy|percent|pct|days|hours|minutes|seconds|bytes|points|pts)\b/i;
        const out = [];
        for (const column of columns) {
          const counts = new Set(column.cells.map((cell) => fractionDigits(cell.text)));
          if (counts.size > 1)
            out.push({
              message: `column "${column.header}" mixes ${[...counts].sort().join(", ")} fraction digits`
            });
          const fractional = [...counts].some((count) => count > 0);
          const everyCellHasUnit = column.cells.every((cell) => /[$€£¥%]|[A-Za-z]/.test(cell.text));
          if (fractional && !unit.test(column.header) && !everyCellHasUnit)
            out.push({
              message: `column "${column.header}" has decimal values but no unit or currency in the header or in every cell`
            });
        }
        return out;
      }, numericColumns);
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: NUMERIC_COLUMN_SCOPE_MESSAGE
        };
      return verdict5(outcome);
    }
  },
  {
    id: "UI-083",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const text = await textOf(scope);
      const ambiguous = /(?<![\d./-])(0?[1-9]|1[0-2])([/.-])(0?[1-9]|1[0-2])\2(\d{4}|\d{2})(?![\d]|[./-]\d)/g;
      const versionContext = /(\bv|\bver\.?|\bversion|\brelease|\brev)\s*$/i;
      const anyNumeric = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/;
      const spelled = /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{2,4}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4}\b/i;
      const matches = [...text.matchAll(ambiguous)].filter((match) => !versionContext.test(text.slice(0, match.index)));
      if (matches.length === 0 && !anyNumeric.test(text) && !spelled.test(text))
        return {
          status: "not-applicable",
          reason: "No dates in the visible text."
        };
      return verdict5(matches.map((match) => ({
        message: `"${match[0]}" is a numeric date whose first two parts are both 12 or less, so day and month can be swapped`
      })));
    }
  },
  {
    id: "UI-084",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const bodyCells = [...root.querySelectorAll("td")];
        if (bodyCells.length === 0)
          return null;
        const sides = ["Top", "Right", "Bottom", "Left"];
        const transparent = (color) => color === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(color) || /\/\s*0(%|\.0+)?\s*\)$/.test(color);
        const visible = (style, side) => {
          const name = side.toLowerCase();
          return parseFloat(style.getPropertyValue(`border-${name}-width`)) > 0 && !["none", "hidden"].includes(style.getPropertyValue(`border-${name}-style`)) && !transparent(style.getPropertyValue(`border-${name}-color`));
        };
        const out = [];
        const boxed = bodyCells.filter((cell) => {
          const style = getComputedStyle(cell);
          return sides.every((side) => visible(style, side));
        });
        if (boxed.length === bodyCells.length)
          out.push({
            message: `every one of ${bodyCells.length} body cells has a visible border on all four sides`
          });
        let widest = 0;
        for (const element of root.querySelectorAll("table, tr, th, td")) {
          const style = getComputedStyle(element);
          for (const side of ["Top", "Bottom"]) {
            if (visible(style, side))
              widest = Math.max(widest, parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)));
          }
        }
        if (widest > 1)
          out.push({
            message: `a horizontal rule is ${widest}px wide, limit 1px`
          });
        return out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No table body cells in scope."
        };
      return verdict5(outcome);
    }
  },
  {
    id: "UI-085",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const findings = [];
      let headers = 0;
      for (const width of [768, 320]) {
        const result = await viewportAt(page, mode, { width, height: 900 }, async () => await scope.evaluate((root) => {
          const found = [
            ...root.querySelectorAll("th, [role=columnheader]")
          ].filter((header) => header.getClientRects().length > 0);
          const out = [];
          for (const header of found) {
            const style = getComputedStyle(header);
            const name = (header.textContent ?? "").trim();
            if (header.scrollWidth > header.clientWidth + 1)
              out.push({
                message: `header "${name}": scrollWidth ${header.scrollWidth} > clientWidth ${header.clientWidth}`
              });
            if (style.textOverflow === "ellipsis" && style.overflowX === "hidden")
              out.push({
                message: `header "${name}" uses text-overflow ellipsis with overflow hidden`
              });
          }
          return { count: found.length, out };
        }));
        headers = Math.max(headers, result.count);
        for (const finding of result.out)
          findings.push({
            message: mode === "page" ? `at ${width}px: ${finding.message}` : finding.message
          });
      }
      if (headers === 0)
        return {
          status: "not-applicable",
          reason: "No visible table headers in scope."
        };
      return verdict5(findings);
    }
  },
  {
    id: "UI-086",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is static markup with no data request to route: the check replaces the numbers a page fetches with 1234567.891, 0.4567 and 1e21 and reloads, which a stage with hard-coded text cannot exercise."
    },
    async run({ page, scope, mode }) {
      const values = [1234567.891, 0.4567, 1000000000000000000000];
      let next = 0;
      const rewrite = (value) => {
        if (typeof value === "number")
          return values[next++ % values.length];
        if (Array.isArray(value))
          return value.map(rewrite);
        if (value && typeof value === "object")
          return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, rewrite(inner)]));
        return value;
      };
      const baseline = mode === "page" ? await textOf(scope) : "";
      const known = new Set(baseline.match(/\d{7,}/g) ?? []);
      return withRewrittenData(page, rewrite, async (substitutions) => {
        if (mode === "page") {
          await page.reload({ waitUntil: "networkidle", timeout: 5000 }).catch(() => {});
          if (substitutions() === 0)
            return {
              status: "not-verified",
              reason: "The page made no JSON data request containing numbers to substitute into."
            };
        }
        const text = await textOf(scope);
        const findings = [];
        const longRun = (text.match(/\d{7,}/g) ?? []).find((run) => !known.has(run));
        if (longRun)
          findings.push({
            message: `rendered text contains the run of ${longRun.length} digits "${longRun}", limit 6`
          });
        const exponent = text.match(/\d[eE]\+\d+/);
        if (exponent)
          findings.push({
            message: `rendered text contains exponent notation "${exponent[0]}"`
          });
        for (const raw of ["1234567.891", "0.4567"])
          if (text.includes(raw))
            findings.push({
              message: `rendered text contains the raw value ${raw}`
            });
        return verdict5(findings);
      });
    }
  },
  {
    id: "UI-087",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const numeric = /^[-+]?\s?[$€£¥]?\s?(\d[\d,]*\.?\d*|\.\d+)\s?(%|[kKMB])?$/;
        const groups = new Map;
        const add = (key, bar) => {
          const list = groups.get(key) ?? [];
          list.push(bar);
          groups.set(key, list);
        };
        const numberIn = (raw) => {
          const match = (raw ?? "").trim().match(/^[^\d-]*(-?\d[\d,]*\.?\d*)\s*%?\s*$/);
          return match ? parseFloat((match[1] ?? "").replace(/,/g, "")) : NaN;
        };
        const labelAmong = (parent, except) => [...parent.children].filter((sibling) => sibling !== except).map((sibling) => (sibling.textContent ?? "").trim()).find((text) => numeric.test(text));
        for (const element of root.querySelectorAll("*")) {
          const rect = element.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1)
            continue;
          const style = getComputedStyle(element);
          if (element instanceof SVGRectElement) {
            const fill = style.fill;
            if (fill === "none" || /\/\s*0\)|^rgba\([^)]*,\s*0\)$/.test(fill))
              continue;
            const value = numberIn(element.getAttribute("data-value") ?? element.getAttribute("aria-valuenow") ?? element.getAttribute("aria-label") ?? element.querySelector("title")?.textContent);
            const svg = element.closest("svg");
            if (Number.isNaN(value) || !svg)
              continue;
            add(svg, {
              value: Math.abs(value),
              width: rect.width,
              height: rect.height
            });
            continue;
          }
          if (element.children.length > 0 || (element.textContent ?? "").trim())
            continue;
          const filled = style.backgroundImage !== "none" || !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)|transparent/.test(style.backgroundColor);
          const parent = element.parentElement;
          if (!filled || !parent)
            continue;
          let raw = element.getAttribute("aria-valuenow") ?? element.getAttribute("data-value") ?? labelAmong(parent, element);
          let key = parent.parentElement ?? parent;
          if ((raw === undefined || raw === null) && parent.parentElement) {
            raw = labelAmong(parent.parentElement, parent);
            key = parent.parentElement.parentElement ?? parent.parentElement;
          }
          if (raw === undefined || raw === null)
            continue;
          const value = parseFloat(String(raw).replace(/[^\d.+-]/g, ""));
          if (Number.isNaN(value))
            continue;
          add(key, {
            value: Math.abs(value),
            width: rect.width,
            height: rect.height
          });
        }
        let checked = 0;
        const out = [];
        for (const bars of groups.values()) {
          if (bars.length < 2)
            continue;
          const sameWidth = bars.every((bar) => Math.abs(bar.width - (bars[0]?.width ?? 0)) <= 1);
          const sameHeight = bars.every((bar) => Math.abs(bar.height - (bars[0]?.height ?? 0)) <= 1);
          if (sameWidth === sameHeight)
            continue;
          const lengthOf = (bar) => sameWidth ? bar.height : bar.width;
          const tallest = bars.reduce((a, b) => b.value > a.value ? b : a);
          if (tallest.value <= 0)
            continue;
          checked += 1;
          const ratio = lengthOf(tallest) / tallest.value;
          for (const bar of bars) {
            const expected = bar.value * ratio;
            if (Math.abs(lengthOf(bar) - expected) > 1)
              out.push({
                message: `bar for ${bar.value} is ${lengthOf(bar).toFixed(1)}px long, proportional to the tallest bar it would be ${expected.toFixed(1)}px (baseline is not zero)`
              });
          }
        }
        return checked === 0 ? null : out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No DOM or SVG bar chart with two or more valued bars in scope."
        };
      return verdict5(outcome);
    }
  },
  {
    id: "UI-088",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed control replaces the pie with a bar chart, so on that stage there is no pie or donut for the check to count and the probe correctly returns not-applicable instead of pass."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const charts = [];
        for (const svg of root.querySelectorAll("svg")) {
          const box = svg.getBoundingClientRect();
          if (box.width < 48 || box.height < 48)
            continue;
          const paths = [...svg.querySelectorAll("path")];
          const arcs = paths.filter((path) => /[Aa]\s*[\d.\-+]/.test(path.getAttribute("d") ?? ""));
          const rings = [...svg.querySelectorAll("circle")].filter((circle) => (circle.getAttribute("stroke-dasharray") ?? getComputedStyle(circle).strokeDasharray) !== "none" && circle.hasAttribute("stroke-dasharray"));
          const mostlyArcs = arcs.length >= paths.length * 0.5;
          const slices = Math.max(mostlyArcs ? arcs.length : 0, rings.length);
          if (slices >= 2)
            charts.push({ name: "svg chart", slices });
        }
        const split = (inner) => {
          let depth = 0;
          let current = "";
          const stops = [];
          for (const char of inner) {
            if (char === "(")
              depth += 1;
            if (char === ")")
              depth -= 1;
            if (char === "," && depth === 0) {
              stops.push(current.trim());
              current = "";
            } else
              current += char;
          }
          stops.push(current.trim());
          return stops.filter((stop) => !/^(from|at|in)\b/.test(stop));
        };
        for (const element of root.querySelectorAll("*")) {
          const image = getComputedStyle(element).backgroundImage;
          const start = image.indexOf("conic-gradient(");
          if (start < 0)
            continue;
          const open = image.indexOf("(", start);
          const stops = split(image.slice(open + 1, image.lastIndexOf(")")));
          const positions = (stop) => stop.match(/-?[\d.]+(%|deg|turn|rad)/g) ?? [];
          let hard = 0;
          let previousEnd = null;
          for (const stop of stops) {
            const marks = positions(stop);
            if (marks.length >= 2 || marks[0] && marks[0] === previousEnd)
              hard += 1;
            previousEnd = marks[marks.length - 1] ?? null;
          }
          if (hard < 2)
            continue;
          const colors = new Set(stops.map((stop) => stop.match(/^(rgba?\([^)]*\)|#[0-9a-f]+|[a-z]+)/i)?.[0]));
          charts.push({
            name: `conic-gradient ${element.tagName.toLowerCase()}`,
            slices: colors.size
          });
        }
        return charts;
      });
      if (outcome.length === 0)
        return {
          status: "not-applicable",
          reason: "No pie or donut chart in scope."
        };
      return verdict5(outcome.filter((chart) => chart.slices > 5).map((chart) => ({
        message: `${chart.name} has ${chart.slices} slices, limit 5`
      })));
    }
  },
  {
    id: "UI-089",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is a hard-coded table: the check routes the page's data request to return a null, an empty string and a 0 in one column and compares the rendered cells, which static markup cannot do."
    },
    async run({ page, scope, mode }) {
      const markers = [];
      const identify = (item, key) => {
        const entry = Object.entries(item).find(([name, inner]) => name !== key && typeof inner === "string" && inner.trim().length >= 2 && !/^[\d\s.,$%-]+$/.test(inner));
        return entry ? String(entry[1]).trim() : null;
      };
      let done = false;
      const rewrite = (value) => {
        if (Array.isArray(value)) {
          const objects = value.filter((item) => item && typeof item === "object" && !Array.isArray(item));
          const first = objects[0];
          const key = first && Object.keys(first).find((name) => typeof first[name] === "number");
          if (!done && objects.length >= 3 && key) {
            done = true;
            const copies = value.map((item) => item && typeof item === "object" ? { ...item } : item);
            const kinds = ["null", "empty", "zero"];
            const substitutes = [null, "", 0];
            kinds.forEach((kind, index) => {
              const copy = copies[index];
              const label = identify(copy, key);
              copy[key] = substitutes[index];
              if (label)
                markers.push({ kind, label });
            });
            return copies;
          }
          return value.map(rewrite);
        }
        if (value && typeof value === "object")
          return Object.fromEntries(Object.entries(value).map(([name, inner]) => [
            name,
            rewrite(inner)
          ]));
        return value;
      };
      const readRows = () => scope.evaluate((root) => [...root.querySelectorAll("tr")].filter((row) => row.querySelector("td")).map((row) => [...row.querySelectorAll("td")].map((cell) => (cell.textContent ?? "").trim())));
      const before = mode === "page" ? await readRows() : [];
      return withRewrittenData(page, rewrite, async (substitutions) => {
        if (mode === "page") {
          await page.reload({ waitUntil: "networkidle", timeout: 5000 }).catch(() => {});
        }
        const cells = await scope.evaluate((root) => [...root.querySelectorAll("td")].map((cell) => ({
          text: (cell.textContent ?? "").trim(),
          hasContent: !!cell.querySelector("img, svg, input, button, select")
        })));
        if (cells.length === 0)
          return {
            status: "not-applicable",
            reason: "No table cells in scope."
          };
        const findings = [];
        const blank = cells.filter((cell) => cell.text === "" && !cell.hasContent);
        if (blank.length > 0)
          findings.push({
            message: `${blank.length} of ${cells.length} cells have empty text, so a missing value is indistinguishable from zero`
          });
        if (findings.length > 0)
          return verdict5(findings);
        if (substitutions() === 0)
          return {
            status: "not-verified",
            reason: mode === "page" ? "The page made no JSON data request with a list of records to substitute null, empty and zero values into." : "A static stage makes no data request to route, so only the blank-cell check ran."
          };
        const after = await readRows();
        const zeroPattern = /^[$€£¥]?\s?0([.,]0+)?\s?(%|[A-Za-z]{0,3})?$/;
        const located = new Map;
        const baseline = new Map;
        for (const { kind, label } of markers) {
          const row = after.find((cellsInRow) => cellsInRow.some((text) => text === label));
          const original = before.find((cellsInRow) => cellsInRow.some((text) => text === label));
          if (row && original) {
            located.set(kind, row);
            baseline.set(kind, original);
          }
        }
        const changed = new Map;
        for (const [kind, row] of located)
          row.forEach((text, index) => {
            if (text !== baseline.get(kind)?.[index])
              changed.set(index, (changed.get(index) ?? 0) + 1);
          });
        const column = [...changed.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const rendered = (kind) => column === undefined ? undefined : located.get(kind)?.[column];
        const zero = rendered("zero");
        const missing = ["null", "empty"].filter((kind) => rendered(kind) === undefined);
        if (zero === undefined || missing.length === 2)
          return {
            status: "not-verified",
            reason: "The rows carrying the substituted null, empty and zero values could not be found again in the rendered table."
          };
        if (!zeroPattern.test(zero))
          findings.push({
            message: `the numeric 0 rendered as "${zero}", expected a zero`
          });
        for (const kind of ["null", "empty"]) {
          const text = rendered(kind);
          if (text === undefined)
            continue;
          if (text === "" || text === zero || zeroPattern.test(text))
            findings.push({
              message: `the ${kind === "null" ? "null" : "empty-string"} value rendered as "${text}", which is ${text === "" ? "blank" : "indistinguishable from the zero cell"}`
            });
        }
        return verdict5(findings);
      });
    }
  },
  {
    id: "UI-090",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's header is a static aria-sort attribute with nothing to click and no rows that re-sort, so the click, flip and row-order checks have nothing to drive."
    },
    async run({ page, scope }) {
      const tables = scope.locator("table, [role=table], [role=grid]");
      const tableCount = await tables.count();
      const findings = [];
      let tested = 0;
      const read = (table, column) => table.evaluate((element, index) => {
        const headers = [
          ...element.querySelectorAll("th, [role=columnheader]")
        ];
        const rows = [...element.querySelectorAll("tbody tr, [role=row]")].map((row) => row.children[index]).filter(Boolean).map((cell) => (cell?.textContent ?? "").trim());
        const whole = [...element.querySelectorAll("tbody tr, [role=row]")].map((row) => (row.textContent ?? "").trim()).join("|");
        return {
          sorts: headers.map((header) => header.getAttribute("aria-sort")),
          rows,
          whole
        };
      }, column);
      const collator = new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: "base"
      });
      const keyOf = (text) => {
        const date = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text) || /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(text) ? Date.parse(text) : Number.NaN;
        if (!Number.isNaN(date))
          return date;
        if (/^[\s$€£¥+\-−(]*\d[\d,.\s]*\s?(%|[kKmMbB]|[a-zA-Z]{1,3})?\)?$/.test(text))
          return parseFloat(text.replace(/[^\d.\-−]/g, "").replace("−", "-"));
        return text;
      };
      const ordered = (rows, direction) => {
        const keys = rows.filter((row) => row !== "").map(keyOf);
        const numbers = keys.every((key) => typeof key === "number");
        for (let i = 1;i < keys.length; i += 1) {
          const a = keys[i - 1];
          const b = keys[i];
          const order = numbers && typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));
          if (direction === "ascending" ? order > 0 : order < 0)
            return false;
        }
        return true;
      };
      for (let t = 0;t < tableCount; t += 1) {
        const table = tables.nth(t);
        const sortable = table.locator("th:has(button), th:has([role=button]), th[aria-sort], th[tabindex], [role=columnheader]:has(button), [role=columnheader][aria-sort]");
        const count = await sortable.count();
        for (let h = 0;h < Math.min(count, 4); h += 1) {
          const header = sortable.nth(h);
          const column = await header.evaluate((el) => [...el.parentElement?.children ?? []].indexOf(el));
          const target = header.locator("button, [role=button]").first();
          const clickable = await target.count() > 0 ? target : header;
          const states = [];
          let reordered = false;
          let previous = await read(table, column);
          for (let click = 0;click < 2; click += 1) {
            try {
              await clickable.click({ timeout: 1500 });
            } catch {
              break;
            }
            await page.waitForTimeout(150);
            const { sorts, rows, whole } = await read(table, column);
            const unchanged = whole === previous.whole && JSON.stringify(sorts) === JSON.stringify(previous.sorts);
            if (whole !== previous.whole)
              reordered = true;
            previous = { sorts, rows, whole };
            const directed = sorts.map((sort, i) => ({ sort, i })).filter(({ sort }) => sort === "ascending" || sort === "descending");
            if (click === 0 && unchanged)
              break;
            const label = `table ${t + 1}, column ${column + 1}, click ${click + 1}`;
            if (directed.length !== 1) {
              findings.push({
                message: `${label}: ${directed.length} headers report an aria-sort direction, expected 1`
              });
              break;
            }
            const direction = directed[0]?.sort ?? "";
            states.push(direction);
            if (!ordered(rows, direction))
              findings.push({
                message: `${label}: rows are not in ${direction} order`
              });
          }
          if (states.length > 0 || reordered)
            tested += 1;
          if (states.length === 2 && states[0] === states[1])
            findings.push({
              message: `table ${t + 1}, column ${column + 1}: a second click kept aria-sort ${states[0]} instead of flipping`
            });
        }
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No sortable column headers in scope."
        };
      return verdict5(findings);
    }
  },
  {
    id: "UI-211",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The heat strip's cells carry no data values (no attribute, label or text), so there is nothing to sort by value; the check needs each mark's fill paired with its number."
    },
    async run({ page, scope }) {
      const outcome = await inScope(page, scope, (root, toRgba) => {
        const luminance = (css) => {
          const color = toRgba(css);
          if (!color || color.alpha === 0)
            return null;
          const lin = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          const [r, g, b] = color.rgb;
          return 0.2126 * lin(r ?? 0) + 0.7152 * lin(g ?? 0) + 0.0722 * lin(b ?? 0);
        };
        const marks = [];
        for (const element of root.querySelectorAll("rect, path, td, i, div, span")) {
          const raw = element.getAttribute("data-value") ?? element.getAttribute("aria-valuenow") ?? element.getAttribute("aria-label") ?? element.querySelector("title")?.textContent ?? element.getAttribute("title") ?? (element.children.length === 0 ? element.textContent : null);
          const number = raw?.match(/^\s*[^\d-]*(-?\d[\d,]*\.?\d*)\s*%?\s*$/);
          if (!number)
            continue;
          const style = getComputedStyle(element);
          const fill = element instanceof SVGElement && style.fill.startsWith("rgb") ? style.fill : style.backgroundColor;
          const lum = luminance(fill);
          const rect = element.getBoundingClientRect();
          if (lum === null || rect.width < 1 || rect.height < 1)
            continue;
          marks.push({
            value: parseFloat((number[1] ?? "0").replace(/,/g, "")),
            lum,
            width: rect.width,
            height: rect.height,
            fill
          });
        }
        const first = marks[0];
        if (marks.length < 3 || !first || new Set(marks.map((mark) => mark.fill)).size < 3 || new Set(marks.map((mark) => mark.value)).size < 3 || !marks.every((mark) => Math.abs(mark.width - first.width) <= 1 && Math.abs(mark.height - first.height) <= 1))
          return null;
        if (marks.some((mark) => mark.value < 0) && marks.some((mark) => mark.value > 0))
          return { diverging: true };
        marks.sort((a, b) => a.value - b.value);
        const out = [];
        let direction = 0;
        for (let i = 1;i < marks.length; i += 1) {
          const a = marks[i - 1];
          const b = marks[i];
          if (!a || !b)
            continue;
          const delta = b.lum - a.lum;
          if (Math.abs(delta) <= 0.01)
            continue;
          const sign = delta > 0 ? 1 : -1;
          if (direction === 0)
            direction = sign;
          else if (sign !== direction)
            out.push({
              message: `luminance reverses between values ${a.value} and ${b.value} (${a.lum.toFixed(3)} to ${b.lum.toFixed(3)}), limit 0.01`
            });
        }
        return { out };
      }, (css) => {
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!context)
          return null;
        context.canvas.width = context.canvas.height = 1;
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = css;
        context.fillRect(0, 0, 1, 1);
        const data = context.getImageData(0, 0, 1, 1).data;
        return {
          rgb: [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0],
          alpha: (data[3] ?? 0) / 255
        };
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No heatmap or scale of three or more same-sized marks in distinct colors that each carry a data value."
        };
      if ("diverging" in outcome)
        return {
          status: "not-verified",
          reason: "The values run both below and above zero, which a diverging scale handles with luminance rising away from the middle; that needs a human eye."
        };
      return verdict5(outcome.out);
    }
  },
  {
    id: "UI-212",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen shows the exported spreadsheet as a pictured table: there is no export control to trigger, no download to save and no file bytes to parse."
    },
    async run({ page, scope }) {
      const control = scope.locator("button, a, [role=button]").filter({ hasText: /export|download|csv/i }).first();
      if (await control.count() === 0)
        return {
          status: "not-applicable",
          reason: "No export or download control in scope."
        };
      let download;
      try {
        [download] = await Promise.all([
          page.waitForEvent("download", { timeout: 4000 }),
          control.click({ timeout: 1500 })
        ]);
      } catch {
        return {
          status: "not-verified",
          reason: "Activating the control produced no download within 4000ms."
        };
      }
      const name = download.suggestedFilename();
      if (!/\.(csv|tsv|txt)$/i.test(name))
        return {
          status: "not-verified",
          reason: `The download ${name} is not a delimited text file this probe can parse (XLSX needs a zip reader).`
        };
      const path = await download.path();
      const text = path ? await readFile(path, "utf8") : "";
      const delimiter = name.toLowerCase().endsWith(".tsv") ? "\t" : ",";
      const rows = [];
      let row = [];
      let field = "";
      let quoted = false;
      for (let index = 0;index < text.length; index += 1) {
        const char = text[index];
        if (quoted) {
          if (char === '"' && text[index + 1] === '"') {
            field += '"';
            index += 1;
          } else if (char === '"')
            quoted = false;
          else
            field += char;
        } else if (char === '"' && field === "")
          quoted = true;
        else if (char === delimiter) {
          row.push(field);
          field = "";
        } else if (char === `
` || char === "\r") {
          if (char === "\r" && text[index + 1] === `
`)
            index += 1;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else
          field += char;
      }
      if (field !== "" || row.length > 0) {
        row.push(field);
        rows.push(row);
      }
      const findings = [];
      for (const [number, fields] of rows.entries())
        for (const raw of fields) {
          const value = raw.trim();
          if (/^0\d+$/.test(value))
            findings.push({
              message: `row ${number + 1}: ${value} is a bare number with leading zeros, which a spreadsheet will strip`
            });
          else if (/^\d{12,}$/.test(value) || /^\d(\.\d+)?E\+\d+$/i.test(value))
            findings.push({
              message: `row ${number + 1}: ${value} is a bare long number, which a spreadsheet shows in scientific notation`
            });
        }
      return verdict5(findings);
    }
  },
  {
    id: "UI-213",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws printed pages as pictured boxes inside the screen layout: print-media emulation and PDF generation apply to a whole document, not to one stage."
    },
    async run({ page, scope, mode }) {
      if (mode === "fixture")
        return {
          status: "not-applicable",
          reason: "Print emulation applies to whole pages, not to a stage."
        };
      const printable = await scope.evaluate((root) => {
        const headings = [
          document.title,
          ...[...root.querySelectorAll("h1, h2")].map((heading) => heading.textContent ?? "")
        ].join(" ");
        if (/\b(invoice|receipt|statement|order confirmation|itinerary|boarding pass|e-?ticket|payslip|voucher)\b/i.test(headings))
          return true;
        const control = [
          ...root.querySelectorAll("button, a, [role=button]")
        ].some((el) => /\bprint\b/i.test(el.textContent ?? "") || /print\(/.test(el.getAttribute("onclick") ?? ""));
        if (control)
          return true;
        for (const sheet of document.styleSheets) {
          try {
            for (const rule of sheet.cssRules)
              if (rule instanceof CSSMediaRule && /print/.test(rule.media.mediaText))
                return true;
          } catch {}
        }
        return false;
      });
      if (!printable)
        return {
          status: "not-applicable",
          reason: "Not a page made to be printed: no print control, no print styles and no receipt or invoice heading."
        };
      await page.emulateMedia({ media: "print" });
      try {
        const outcome = await scope.evaluate((root) => {
          const hidden = (element) => element.getClientRects().length === 0;
          const chrome = [
            ...root.querySelectorAll('nav, [role=navigation], [role=banner], body > header, [role=dialog], [role=alertdialog], [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="chat-widget" i], [class*="chat-widget" i], [class*="chatbot" i], [class*="intercom" i], [id*="intercom" i], [class*="launcher" i]')
          ].filter((element) => !element.closest("[hidden]"));
          const out = [];
          for (const element of chrome)
            if (!hidden(element))
              out.push({
                message: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""} is still displayed under print media`
              });
          const main = root.querySelector("main, [role=main], article");
          if (main) {
            const top = main.getBoundingClientRect().top + scrollY;
            if (top >= 1056)
              out.push({
                message: `main content starts ${Math.round(top)}px down, beyond the first Letter page (1056px)`
              });
          }
          return { out, checked: chrome.length + (main ? 1 : 0) };
        });
        if (outcome.checked === 0)
          return {
            status: "not-applicable",
            reason: "No navigation, overlay or main content to check."
          };
        return verdict5(outcome.out);
      } finally {
        await page.emulateMedia({ media: null });
      }
    }
  }
];

// src/probes/categories/display.ts
var done2 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var nextFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
var probes8 = [
  {
    id: "UI-214",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen header is a plain div with no header, nav or toolbar semantics inside a fixed-width mock, and its 200% zoom is simulated by font size, so the 640x800 relayout of a real page cannot be exercised."
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 640x800 relayout"
        };
      await page.setViewportSize({ width: 640, height: 800 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const bars = Array.from(root.querySelectorAll('header, nav, [role="banner"], [role="navigation"], [role="toolbar"], [role="menubar"]')).filter((bar) => bar.checkVisibility() && (bar.textContent ?? "").trim().length > 0);
          const declaredHeight = (element) => {
            let declared = element.style.height;
            const visit = (rules) => {
              for (const rule of Array.from(rules)) {
                if (rule instanceof CSSStyleRule) {
                  try {
                    if (element.matches(rule.selectorText) && rule.style.height)
                      declared = rule.style.height;
                  } catch {}
                } else if (rule instanceof CSSMediaRule ? matchMedia(rule.conditionText).matches : ("cssRules" in rule)) {
                  visit(rule.cssRules);
                }
              }
            };
            for (const sheet of Array.from(document.styleSheets)) {
              try {
                visit(sheet.cssRules);
              } catch {}
            }
            return element.style.height || declared;
          };
          const findings = [];
          for (const bar of bars) {
            const name = `${bar.tagName.toLowerCase()}${bar.id ? `#${bar.id}` : ""}`;
            const rect = bar.getBoundingClientRect();
            const style = getComputedStyle(bar);
            const scrolls = /auto|scroll/.test(style.overflowY) || /auto|scroll/.test(style.overflowX);
            const clipsY = /hidden|clip/.test(style.overflowY);
            if (clipsY && bar.scrollHeight > bar.clientHeight + 1) {
              findings.push({
                message: `scrollHeight ${bar.scrollHeight} > clientHeight ${bar.clientHeight} + 1 at 640px wide`,
                element: name
              });
            }
            for (const child of Array.from(bar.querySelectorAll("*"))) {
              if (scrolls)
                break;
              if (!child.checkVisibility({ visibilityProperty: true }))
                continue;
              let floating = false;
              for (let node = child;node && node !== bar; node = node.parentElement) {
                if (/absolute|fixed/.test(getComputedStyle(node).position))
                  floating = true;
              }
              if (floating)
                continue;
              const box = child.getBoundingClientRect();
              if (box.width === 0 || box.height === 0)
                continue;
              if (box.bottom > rect.bottom + 1) {
                findings.push({
                  message: `descendant bottom ${Math.round(box.bottom)} > bar bottom ${Math.round(rect.bottom)} + 1`,
                  element: `${name} > ${child.tagName.toLowerCase()}`
                });
                break;
              }
            }
            const height = declaredHeight(bar);
            const clips = /hidden|clip/.test(style.overflowY) || /hidden|clip/.test(style.overflowX);
            if (clips && /^[\d.]+px$/.test(height)) {
              findings.push({
                message: `bar with text has a fixed CSS height of ${height} and overflow ${style.overflowY}`,
                element: name
              });
            }
            if (clips && !scrolls && bar.scrollWidth > bar.clientWidth + 1) {
              findings.push({
                message: `scrollWidth ${bar.scrollWidth} > clientWidth ${bar.clientWidth} + 1 with overflow ${style.overflowX}`,
                element: name
              });
            }
          }
          return { findings, count: bars.length };
        });
        if (result.count === 0)
          return {
            status: "not-applicable",
            reason: "No header, nav bar or toolbar with text in scope"
          };
        return done2(result.findings);
      } finally {
        await page.setViewportSize(original);
      }
    }
  },
  {
    id: "UI-217",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen checkboxes are decorative boxes with no input or checkbox/radio role and no toggle behavior, and forced-colors rendering of real controls cannot be shown by a static stage."
    },
    async run({ page, scope }) {
      const controls = scope.locator('input[type=checkbox], input[type=radio], [role="checkbox"], [role="radio"]');
      const count = await controls.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox or radio in scope"
        };
      await page.emulateMedia({ forcedColors: "active" });
      try {
        const findings = [];
        let tested = 0;
        const shotMark = "data-loupe-forced-colors-shot";
        for (let index = 0;index < Math.min(count, 6); index += 1) {
          const control = controls.nth(index);
          const info = await control.evaluate((element, mark) => {
            element.scrollIntoView({
              block: "center",
              behavior: "instant"
            });
            const input = element;
            const own = element.getBoundingClientRect();
            const hidden = own.width < 8 || own.height < 8 || getComputedStyle(element).opacity === "0";
            const target = hidden ? input.labels?.[0] ?? element.closest("label") ?? element : element;
            const rect = target.getBoundingClientRect();
            target.setAttribute(mark, "");
            return {
              usable: rect.width > 0 && rect.height > 0 && !input.disabled && element.getAttribute("aria-disabled") !== "true",
              checked: input.checked ?? element.getAttribute("aria-checked") === "true",
              radio: input.type === "radio" || element.getAttribute("role") === "radio",
              label: input.name || input.id || element.getAttribute("aria-label") || "control"
            };
          }, shotMark);
          const marked = page.locator(`[${shotMark}]`);
          const unmark = () => marked.evaluateAll((nodes, mark) => nodes.forEach((node) => node.removeAttribute(mark)), shotMark);
          try {
            if (!info.usable || info.radio && info.checked)
              continue;
            const shot = async () => {
              await page.mouse.move(0, 0);
              await page.evaluate(() => document.activeElement?.blur());
              await page.waitForTimeout(200);
              return marked.first().screenshot({ timeout: 3000 });
            };
            const first = await shot();
            try {
              await marked.first().click({ timeout: 2000 });
            } catch {
              continue;
            }
            const second = await shot();
            const toggled = await control.evaluate((element) => {
              const input = element;
              return input.checked ?? element.getAttribute("aria-checked") === "true";
            });
            if (toggled === info.checked)
              continue;
            tested += 1;
            if (first.equals(second))
              findings.push({
                message: "checked and unchecked screenshots are byte-identical under forced-colors: active",
                element: info.label
              });
            if (!info.radio)
              await marked.first().click({ timeout: 2000 });
          } finally {
            await unmark().catch(() => {
              return;
            });
          }
        }
        if (tested === 0)
          return {
            status: "not-verified",
            reason: "No toggleable unchecked control could be exercised"
          };
        return done2(findings);
      } finally {
        await page.emulateMedia({ forcedColors: null });
      }
    }
  },
  {
    id: "UI-218",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen buttons are plain spans that are not keyboard focusable, so Tab never lands on them and forced-colors focus outlines cannot be measured."
    },
    async run({ page, scope }) {
      await page.emulateMedia({ forcedColors: "active" });
      try {
        await scope.evaluate((root) => {
          document.activeElement?.blur();
          const selection = getSelection();
          selection?.setBaseAndExtent(root, 0, root, 0);
        });
        const findings = [];
        let focused = 0;
        for (let press = 0;press < 80; press += 1) {
          await page.keyboard.press("Tab");
          const info = await scope.evaluate((root) => {
            const active = document.activeElement;
            if (!active || !root.contains(active) || active === root)
              return null;
            const style = getComputedStyle(active);
            const path = `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}:${Array.from(active.parentElement?.children ?? []).indexOf(active)}:${(active.textContent ?? "").trim().slice(0, 20)}`;
            const visited = window.__loupeFocusSeen ??= new WeakSet;
            const repeat = visited.has(active);
            visited.add(active);
            return {
              repeat,
              path,
              outlineStyle: style.outlineStyle,
              outlineWidth: parseFloat(style.outlineWidth),
              boxShadow: style.boxShadow
            };
          });
          if (!info) {
            const outside = await scope.evaluate((root) => !root.contains(document.activeElement) || document.activeElement === document.body);
            if (outside && focused > 0)
              break;
            if (outside && press > 3)
              break;
            continue;
          }
          if (info.repeat)
            break;
          focused += 1;
          if (info.outlineStyle !== "auto" && (info.outlineStyle === "none" || info.outlineWidth < 2)) {
            findings.push({
              message: `focused outline ${info.outlineStyle} ${info.outlineWidth}px (need a style other than none and width >= 2px); box-shadow "${info.boxShadow.slice(0, 40)}" does not count`,
              element: info.path
            });
          }
        }
        if (focused === 0)
          return {
            status: "not-applicable",
            reason: "Nothing in scope is keyboard focusable"
          };
        return done2(findings);
      } finally {
        await page.evaluate(() => {
          delete window.__loupeFocusSeen;
        }).catch(() => {
          return;
        });
        await page.emulateMedia({ forcedColors: null });
      }
    }
  },
  {
    id: "UI-219",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const mark = "data-loupe-text-spacing";
        const runs = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode();node && runs.length < 3000; node = walker.nextNode()) {
          const parent = node.parentElement;
          if ((node.textContent ?? "").trim() && parent && !parent.closest("script, style, noscript") && parent.checkVisibility())
            runs.push(node);
        }
        const onScreen = (box, node) => {
          for (let ancestor = node.parentElement;ancestor && ancestor !== root.parentElement; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            if (style.overflowX === "visible" && style.overflowY === "visible")
              continue;
            const bounds = ancestor.getBoundingClientRect();
            if (box.right <= bounds.left || box.left >= bounds.right || box.bottom <= bounds.top || box.top >= bounds.bottom)
              return false;
          }
          return true;
        };
        const lineBoxes = (node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return Array.from(range.getClientRects()).filter((box) => box.width > 0 && box.height > 0 && onScreen(box, node));
        };
        const overlapping = () => {
          const result = new Map;
          let previous = runs[0] ? lineBoxes(runs[0]) : [];
          for (let index = 1;index < runs.length; index += 1) {
            const current = lineBoxes(runs[index]);
            for (const first of previous) {
              const hit = current.find((second) => Math.min(first.right, second.right) - Math.max(first.left, second.left) > 2 && Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > 2);
              if (hit) {
                result.set(index, `${Math.round(hit.width)}x${Math.round(hit.height)}`);
                break;
              }
            }
            previous = current;
          }
          return result;
        };
        const overlapBefore = overlapping();
        const overflowBefore = new Map;
        for (const element of Array.from(root.querySelectorAll("*")))
          overflowBefore.set(element, {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight
          });
        root.setAttribute(mark, "");
        const style = document.createElement("style");
        style.textContent = `[${mark}], [${mark}] * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } [${mark}] p { margin-bottom: 2em !important; }`;
        document.head.appendChild(style);
        try {
          const findings = [];
          let checked = 0;
          const controlSelector = 'button, a[href], input, select, textarea, label, [role="button"], [role="link"]';
          for (const element of Array.from(root.querySelectorAll("*"))) {
            if (!element.checkVisibility())
              continue;
            const computed = getComputedStyle(element);
            const clipping = computed.overflowX !== "visible" || computed.overflowY !== "visible";
            const hasOwnText = Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim());
            if (!hasOwnText && !element.matches("input, select, textarea")) {
              if (!clipping || !(element.textContent ?? "").trim())
                continue;
            }
            if (element.clientWidth <= 1 || element.clientHeight <= 1)
              continue;
            if (computed.textOverflow === "ellipsis")
              continue;
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none")
              continue;
            checked += 1;
            if (!clipping && !element.matches(controlSelector))
              continue;
            const horizontal = element.scrollWidth - element.clientWidth;
            const vertical = element.scrollHeight - element.clientHeight;
            const isField = element.matches("input, select, textarea");
            const before = overflowBefore.get(element) ?? { x: 0, y: 0 };
            const grewX = horizontal > before.x + 1;
            const grewY = vertical > before.y + 1;
            const literal = hasOwnText && !isField;
            const scrolls = (axis) => axis === "auto" || axis === "scroll";
            if (horizontal > 1 && !scrolls(computed.overflowX) && !isField && (literal || grewX)) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`
              });
            } else if (vertical > 1 && !scrolls(computed.overflowY) && clipping && (literal || grewY)) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`
              });
            }
          }
          if (runs.length > 1)
            checked += 1;
          for (const [index, size] of overlapping()) {
            if (overlapBefore.has(index))
              continue;
            const clip = (node) => (node.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
            findings.push({
              message: `text "${clip(runs[index - 1])}" and "${clip(runs[index])}" overlap by ${size}px after the spacing overrides (limit: no overlap)`,
              element: runs[index].parentElement?.tagName.toLowerCase() ?? "text"
            });
          }
          return { findings, checked };
        } finally {
          style.remove();
          root.removeAttribute(mark);
        }
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or controls with content in scope"
        };
      return done2(result.findings);
    }
  },
  {
    id: "UI-220",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after rotating"
        };
      const measure = async () => {
        await nextFrames(page);
        return scope.evaluate((root) => {
          const main = document.querySelector('main, [role="main"]');
          const rect = main?.getBoundingClientRect();
          const text = root.innerText ?? "";
          return {
            hasMain: !!main,
            mainWidth: rect?.width ?? 0,
            mainHeight: rect?.height ?? 0,
            text,
            length: text.replace(/\s+/g, " ").trim().length
          };
        });
      };
      try {
        await page.setViewportSize({ width: 375, height: 812 });
        const portrait = await measure();
        await page.setViewportSize({ width: 812, height: 375 });
        const landscape = await measure();
        const findings = [];
        if (landscape.hasMain && (landscape.mainWidth <= 0 || landscape.mainHeight <= 0)) {
          findings.push({
            message: `main landmark is ${Math.round(landscape.mainWidth)}x${Math.round(landscape.mainHeight)} at 812x375`,
            element: "main"
          });
        }
        const match = landscape.text.match(/rotate (your )?(device|phone|screen)/i);
        if (match)
          findings.push({
            message: `landscape text contains "${match[0]}"`,
            element: "body"
          });
        if (portrait.length > 0) {
          const drop = Math.abs(landscape.length - portrait.length) / portrait.length;
          if (drop > 0.1)
            findings.push({
              message: `landscape text length ${landscape.length} differs from portrait ${portrait.length} by ${(drop * 100).toFixed(0)}% (limit 10%)`,
              element: "body"
            });
        }
        if (portrait.length === 0 && landscape.length === 0 && !landscape.hasMain)
          return {
            status: "not-applicable",
            reason: "No text or main landmark to compare across orientations"
          };
        return done2(findings);
      } finally {
        await page.setViewportSize(original);
      }
    }
  },
  {
    id: "UI-221",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The rule reads the document's own scrollWidth at a 320px viewport; the specimen is a phone mock inside the 1280px specimens page, so the document-level measurement does not reflect the stage."
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 320px reflow"
        };
      await page.setViewportSize({ width: 320, height: 640 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const doc = document.documentElement;
          const wide = doc.scrollWidth > doc.clientWidth;
          const offenders = wide ? Array.from(root.querySelectorAll("*")).filter((element) => element.checkVisibility() && element.getBoundingClientRect().right > doc.clientWidth + 1).filter((element) => {
            let node = element.parentElement;
            while (node && node !== doc) {
              const overflow = getComputedStyle(node).overflowX;
              if (overflow !== "visible")
                return false;
              node = node.parentElement;
            }
            return true;
          }).slice(0, 5).map((element) => `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""} right ${Math.round(element.getBoundingClientRect().right)}`) : [];
          return {
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            offenders
          };
        });
        if (result.scrollWidth <= result.clientWidth)
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `documentElement scrollWidth ${result.scrollWidth} > clientWidth ${result.clientWidth} at 320px${result.offenders.length ? `; overflowing: ${result.offenders.join(", ")}` : ""}`,
              element: "html"
            }
          ]
        };
      } finally {
        await page.setViewportSize(original);
      }
    }
  },
  {
    id: "UI-222",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "color-scheme is declared on the document root or a meta tag, which the specimens page cannot vary per stage, and the specimen's fake dark select is a styled span rather than a native control."
    },
    async run({ page }) {
      await page.emulateMedia({ colorScheme: "dark" });
      try {
        await nextFrames(page);
        const result = await page.evaluate(() => {
          const parse = (value) => {
            const match = value.match(/rgba?\(([^)]+)\)/);
            if (!match)
              return null;
            const parts = (match[1] ?? "").split(/[,\s/]+/).filter(Boolean).map(Number);
            return {
              r: parts[0] ?? 0,
              g: parts[1] ?? 0,
              b: parts[2] ?? 0,
              a: parts[3] ?? 1
            };
          };
          const channel = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          let color = null;
          const chain = [document.documentElement, document.body];
          for (let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);node && node !== document.body && node !== document.documentElement; node = node.parentElement)
            chain.splice(2, 0, node);
          for (const element of chain) {
            const candidate = parse(getComputedStyle(element).backgroundColor);
            if (candidate && candidate.a > 0.9) {
              color = candidate;
              break;
            }
          }
          const luminance = color ? 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b) : 1;
          const declared = [document.documentElement, document.body].map((element) => getComputedStyle(element).colorScheme).join(" ");
          const meta = Array.from(document.querySelectorAll('meta[name="color-scheme"]')).map((element) => element.content).join(" ");
          return {
            dark: !!color && luminance < 0.2,
            luminance,
            declared,
            meta
          };
        });
        if (!result.dark)
          return {
            status: "not-applicable",
            reason: `Page has no dark appearance under prefers-color-scheme: dark (background luminance ${result.luminance.toFixed(2)})`
          };
        if (/dark/i.test(result.declared) || /dark/i.test(result.meta))
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `dark page declares color-scheme "${result.declared}" and meta "${result.meta}", neither contains "dark"`,
              element: "html"
            }
          ]
        };
      } finally {
        await page.emulateMedia({ colorScheme: null });
      }
    }
  },
  {
    id: "UI-223",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const elements = Array.from(root.querySelectorAll("*"));
        const fixedByRule = new Set;
        const visit = (rules) => {
          for (const rule of Array.from(rules)) {
            if (rule instanceof CSSStyleRule) {
              if (!rule.style.height)
                continue;
              let matches;
              try {
                matches = Array.from(root.querySelectorAll(rule.selectorText));
              } catch {
                continue;
              }
              const fixed = /^[\d.]+px$/.test(rule.style.height);
              for (const match of matches)
                if (fixed)
                  fixedByRule.add(match);
                else
                  fixedByRule.delete(match);
            } else if (rule instanceof CSSMediaRule ? matchMedia(rule.conditionText).matches : ("cssRules" in rule)) {
              visit(rule.cssRules);
            }
          }
        };
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            visit(sheet.cssRules);
          } catch {}
        }
        const declaredFixed = (element) => element.style.height ? /^[\d.]+px$/.test(element.style.height) : fixedByRule.has(element);
        const reads = elements.map((element) => ({
          element,
          size: parseFloat(getComputedStyle(element).fontSize),
          inline: element.style.getPropertyValue("font-size"),
          priority: element.style.getPropertyPriority("font-size"),
          height: element.getBoundingClientRect().height,
          declaredFixed: declaredFixed(element),
          before: {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight
          }
        }));
        for (const read of reads)
          read.element.style.setProperty("font-size", `${read.size * 2}px`, "important");
        try {
          const findings = [];
          let checked = 0;
          for (const read of reads) {
            const element = read.element;
            if (!element.checkVisibility())
              continue;
            const computed = getComputedStyle(element);
            const hasOwnText = Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim());
            const clips = ["hidden", "clip"].includes(computed.overflowX) || ["hidden", "clip"].includes(computed.overflowY);
            const parentDisplay = element.parentElement ? getComputedStyle(element.parentElement).display : "block";
            const fixedHeight = hasOwnText && computed.overflowY === "visible" && (read.declaredFixed || !/flex|grid/.test(parentDisplay) && element.getBoundingClientRect().height <= read.height + 1);
            if (!clips && !fixedHeight)
              continue;
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none")
              continue;
            if (!(element.textContent ?? "").trim() || element.clientHeight <= 1)
              continue;
            checked += 1;
            const name = `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`;
            const grewY = element.scrollHeight - element.clientHeight > read.before.y + 1;
            const grewX = element.scrollWidth - element.clientWidth > read.before.x + 1;
            if (element.scrollHeight > element.clientHeight + 1 && (clips || fixedHeight) && (hasOwnText || grewY)) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 at 2x text size`,
                element: name
              });
            } else if (clips && element.scrollWidth > element.clientWidth + 1 && computed.textOverflow !== "ellipsis" && (hasOwnText || grewX)) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 at 2x text size`,
                element: name
              });
            }
          }
          return { findings, checked };
        } finally {
          for (const read of reads) {
            if (read.inline)
              read.element.style.setProperty("font-size", read.inline, read.priority);
            else
              read.element.style.removeProperty("font-size");
          }
        }
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or fixed-height text rows in scope"
        };
      return done2(result.findings);
    }
  }
];

// src/probes/categories/feedback.ts
function verdict6(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function interceptRequests(page, types, handler) {
  const wrapped = (route) => types.includes(route.request().resourceType()) ? handler(route) : route.fallback();
  await page.route("**/*", wrapped);
  return () => page.unroute("**/*", wrapped);
}
var envelopeKeys = /^(data|items|results|records|rows|nodes|edges|entries|list|collection|content|hits|values)$/i;
var wrapperKeys = /^(data|result|response|payload|body)$/i;
function withEmptyCollections(value, depth = 0) {
  if (Array.isArray(value))
    return [];
  if (!value || typeof value !== "object" || depth > 2)
    return value;
  const record = value;
  const arrayKeys = Object.keys(record).filter((key) => Array.isArray(record[key]));
  const emptied = {};
  for (const [key, entry] of Object.entries(record)) {
    if (Array.isArray(entry))
      emptied[key] = envelopeKeys.test(key) || arrayKeys.length === 1 ? [] : entry;
    else if (typeof entry === "number" && /^(total|count|size)/i.test(key))
      emptied[key] = 0;
    else if (entry && typeof entry === "object" && wrapperKeys.test(key))
      emptied[key] = withEmptyCollections(entry, depth + 1);
    else
      emptied[key] = entry;
  }
  return emptied;
}
async function emptyCollectionResponse(route) {
  if (route.request().method() !== "GET")
    return route.fallback();
  try {
    const response = await route.fetch();
    if (!(response.headers()["content-type"] ?? "").includes("json"))
      return await route.fulfill({ response });
    return await route.fulfill({
      response,
      json: withEmptyCollections(await response.json())
    });
  } catch {
    return route.fallback().catch(() => {
      return;
    });
  }
}
var probes9 = [
  {
    id: "UI-061",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let cleanup = null;
      if (mode === "page") {
        cleanup = await interceptRequests(page, ["fetch", "xhr"], emptyCollectionResponse);
        await page.reload();
        await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {
          return;
        });
      }
      try {
        const outcome = await scope.evaluate((root) => {
          const emptyText = /^(no [\w\s'’-]{2,40}( yet| found| available| to show| here)?|nothing (here|to show|yet|found)[\w\s.,]*|there (are|is) no [\w\s]+|(you have|you've got|you haven't)[\w\s']* no [\w\s]+|no data|empty)\.?$/i;
          const containerSelector = "table, ul, ol, [role=list], [role=grid], [role=table], [role=listbox]";
          const containers = new Set;
          const words = (element, ignoreControls) => {
            const clone = element.cloneNode(true);
            clone.querySelectorAll(ignoreControls ? "th, thead, button, [role=button], a, script, style, svg" : "script, style, svg").forEach((node) => node.remove());
            return (clone.textContent ?? "").trim().split(/\s+/).filter(Boolean);
          };
          for (const leaf of root.querySelectorAll("*")) {
            if ([...leaf.children].some((child) => !child.matches("a, button, svg, img, i, b, strong, em, span")) || !leaf.checkVisibility())
              continue;
            if (leaf.closest("button, a, label, option, [role=button]"))
              continue;
            const text = (words(leaf, true).join(" ").split(/(?<=[.!?])\s/)[0] ?? "").trim();
            if (!emptyText.test(text))
              continue;
            const structural = leaf.closest(containerSelector);
            if (structural) {
              containers.add(structural);
              continue;
            }
            let box = leaf.parentElement;
            for (let level = 0;level < 3 && box.parentElement && root.contains(box.parentElement) && !box.matches("main, body, [role=main]") && !box.parentElement.matches("main, body, [role=main]") && (words(box, true).length < 5 || !box.querySelector("a[href], button, [role=button]")) && words(box.parentElement, false).length <= 60; level += 1)
              box = box.parentElement;
            containers.add(box);
          }
          for (const table of root.querySelectorAll("table")) {
            const rows = [...table.querySelectorAll("tbody tr")];
            const blank = rows.every((row) => !row.textContent?.trim());
            if (table.querySelector("th") && blank)
              containers.add(table);
          }
          const findings = [];
          for (const container of containers) {
            const explanation = words(container, true);
            const controls = [
              ...container.querySelectorAll("a[href], button, [role=button]")
            ].filter((control) => control.checkVisibility());
            const name = `${container.tagName.toLowerCase()}${container.id ? `#${container.id}` : ""}`;
            if (explanation.length < 5)
              findings.push({
                message: `empty state has ${explanation.length} word(s) of explanation outside headers and controls (need a sentence, not just "No data")`,
                element: name
              });
            if (controls.length === 0)
              findings.push({
                message: "empty state has no visible a[href] or button to start the first action",
                element: name
              });
          }
          return { count: containers.size, findings };
        });
        if (outcome.count === 0) {
          return {
            status: "not-applicable",
            reason: "No empty list or collection in scope."
          };
        }
        return verdict6(outcome.findings);
      } finally {
        await cleanup?.();
      }
    }
  },
  {
    id: "UI-063",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen has no img elements; its image is a div whose height a script changes, and the check needs real image responses delayed by the network layer."
    },
    async run({ page, scope }) {
      await page.addInitScript(() => {
        const state = { value: 0 };
        Object.assign(window, { __loupeShift: state });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput)
                state.value += entry.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {}
      });
      const cleanup = await interceptRequests(page, ["image"], async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        await route.fallback().catch(() => {
          return;
        });
      });
      try {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(600);
        const measureImages = () => scope.evaluate((root) => [...root.querySelectorAll("img")].map((image) => {
          const rect = image.getBoundingClientRect();
          return {
            source: image.getAttribute("src") ?? "img",
            visible: image.checkVisibility(),
            attributes: image.hasAttribute("width") && image.hasAttribute("height"),
            aspectRatio: getComputedStyle(image).aspectRatio !== "auto",
            width: rect.width,
            height: rect.height,
            pending: !image.complete
          };
        }));
        const before = await measureImages();
        await page.waitForFunction(() => [...document.images].every((image) => image.complete || image.loading === "lazy"), undefined, { timeout: 6000 }).catch(() => {
          return;
        });
        await page.waitForTimeout(300);
        const after = await measureImages();
        const shift = await page.evaluate(() => window.__loupeShift?.value);
        const unreserved = [];
        let images = 0;
        for (const [index, image] of after.entries()) {
          if (!image.visible)
            continue;
          images += 1;
          const earlier = before[index];
          if (image.attributes || image.aspectRatio)
            continue;
          if (!earlier?.pending)
            continue;
          if (Math.abs(image.height - earlier.height) > 1 || Math.abs(image.width - earlier.width) > 1)
            unreserved.push(`${image.source} (${earlier.width.toFixed(0)}x${earlier.height.toFixed(0)} before loading, ${image.width.toFixed(0)}x${image.height.toFixed(0)} after)`);
        }
        const outcome = { shift, unreserved, images };
        const findings = [];
        if (outcome.shift !== undefined && outcome.shift > 0.1)
          findings.push({
            message: `cumulative layout shift ${outcome.shift.toFixed(3)} > 0.1`
          });
        for (const source of outcome.unreserved)
          findings.push({
            message: `visible img reserves no space: no width and height attributes, no aspect-ratio, and its box changed size when it loaded`,
            element: source
          });
        if (outcome.shift === undefined)
          return {
            status: "not-verified",
            reason: "The layout shift observer did not run."
          };
        if (outcome.images === 0 && outcome.shift === 0)
          return {
            status: "not-applicable",
            reason: "No visible images and no layout shift while loading."
          };
        return verdict6(findings);
      } finally {
        await cleanup();
      }
    }
  },
  {
    id: "UI-064",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let cleanup = null;
      if (mode === "page") {
        cleanup = await interceptRequests(page, ["fetch", "xhr"], (route) => route.fulfill({
          status: 500,
          contentType: "application/json",
          body: "{}"
        }));
        await page.reload();
        await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {
          return;
        });
      }
      try {
        const outcome = await scope.evaluate((root, isPage) => {
          const threshold = /\bError:|\bE[A-Z]{3,}\b|\b[45]\d\d\b|\bat \S+:\d+:\d+|\[object Object\]|\bundefined\b|\bnull\b|TypeError|Exception/;
          const strict = [
            /\bError:/,
            /\bError\s+(0x|\d)/,
            /\bat \S+:\d+:\d+/,
            /\[object Object\]/,
            /\b(Type|Reference|Syntax|Range)Error\b/,
            /\bException\b/,
            /\bE(ACCES|NOENT|CONNREFUSED|CONNRESET|TIMEDOUT|PERM|EXIST|INVAL|PIPE|ADDRINUSE|HOSTUNREACH|AI_AGAIN|NOTFOUND)\b/,
            /\berrno\b/i,
            /\b0x[0-9a-f]{4,}\b/i,
            /\b(HTTP|status|error|code)\s*[:#]?\s*[45]\d\d\b/i
          ];
          const leakedValue = /\bundefined\b|\bnull\b/;
          const requestFailure = /failed|couldn['’]t|could not|unable|something went wrong|try again|went wrong/i;
          const regionSelector = "[role=alert], [aria-live=assertive], [class*=error i], [class*=danger i]";
          const findings = [];
          const regions = [
            ...root.querySelectorAll(regionSelector)
          ].filter((region) => region.checkVisibility());
          const skipTags = new Set([
            "PRE",
            "CODE",
            "KBD",
            "SAMP",
            "SCRIPT",
            "STYLE",
            "TEXTAREA",
            "INPUT"
          ]);
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const seen = new Set;
          for (let node = walker.nextNode();node; node = walker.nextNode()) {
            const parent = node.parentElement;
            const text = node.textContent?.trim();
            if (!parent || !text || skipTags.has(parent.tagName) || parent.closest("pre, code, kbd, samp"))
              continue;
            if (!parent.checkVisibility())
              continue;
            const inRegion = regions.some((region) => region.contains(parent));
            const patterns = inRegion ? [threshold] : requestFailure.test(text) ? [...strict, leakedValue] : strict;
            const hit = patterns.find((pattern) => pattern.test(text));
            if (hit && !seen.has(text)) {
              seen.add(text);
              findings.push({
                message: `visible text "${text.slice(0, 80)}" matches machine-language pattern ${hit}`,
                element: parent.tagName.toLowerCase()
              });
            }
          }
          const blocks = new Set(isPage ? [] : [root]);
          if (isPage) {
            for (const region of regions)
              if (requestFailure.test(region.textContent ?? ""))
                blocks.add(region);
            const control = "a[href], button, [role=button]";
            for (const leaf of root.querySelectorAll("*")) {
              if (leaf.children.length > 0 || !leaf.checkVisibility() || !requestFailure.test(leaf.textContent ?? "") || (leaf.textContent ?? "").length > 200 || leaf.closest("pre, code, script, style, a, button, label") || regions.some((region) => region.contains(leaf)))
                continue;
              let block = leaf;
              for (let level = 0;level < 3 && block.parentElement && root.contains(block.parentElement) && !block.parentElement.matches("main, body, [role=main]") && !block.querySelector(control) && (block.parentElement.textContent ?? "").length <= 300; level += 1)
                block = block.parentElement;
              blocks.add(block);
            }
          }
          for (const block of blocks) {
            const controls = [
              ...block.querySelectorAll("button, [role=button], a[href]")
            ].filter((control) => control.checkVisibility());
            if (controls.length === 0)
              findings.push({
                message: "error message has no visible retry or next-step button or link",
                element: block.tagName.toLowerCase()
              });
          }
          return { findings, blockCount: blocks.size };
        }, mode === "page");
        if (mode === "page" && outcome.blockCount === 0 && outcome.findings.length === 0)
          return {
            status: "not-applicable",
            reason: "No error message appeared when every fetch and XHR returned 500."
          };
        return verdict6(outcome.findings);
      } finally {
        await cleanup?.();
      }
    }
  },
  {
    id: "UI-065",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is only the toast: there is no delete control to click and the toast is not in a live region, so the delete-then-undo sequence cannot run."
    },
    async run({ page, scope }) {
      const trigger = scope.locator("button, [role=button]").filter({ hasText: /^\s*(delete|remove|trash)\b/i }).or(scope.locator('button[aria-label^="Delete" i], button[aria-label^="Remove" i]')).filter({ hasNotText: /account|all\b|everything/i }).filter({ visible: true }).first();
      if (await trigger.count() === 0) {
        return {
          status: "not-applicable",
          reason: "No delete or remove control in scope."
        };
      }
      const candidates = await trigger.evaluate((button) => {
        const label = (button.getAttribute("aria-label") ?? "").replace(/^(delete|remove)\s*(item|row)?\s*/i, "").trim();
        if (label)
          return [label];
        const row = button.closest("li, tr, [role=row], [role=listitem], article");
        return [
          ...row?.querySelectorAll("a, b, strong, h2, h3, h4, td, span") ?? []
        ].filter((element) => !button.contains(element)).map((element) => element.textContent?.trim() ?? "").filter((text) => text.length >= 2 && text.length <= 80);
      });
      try {
        await trigger.click({ timeout: 3000 });
      } catch (error) {
        return {
          status: "not-verified",
          reason: `The delete control could not be activated within 3 seconds (${error.message.split(`
`)[0]}).`
        };
      }
      const confirm = page.locator("[role=alertdialog], dialog[open]").getByRole("button", { name: /^(delete|remove|confirm|yes)/i }).first();
      if (await confirm.isVisible().catch(() => false))
        await confirm.click();
      const toast = scope.locator("[role=status], [aria-live]:not([aria-live=off]), [role=alertdialog], [role=alert]").filter({ hasText: /undo/i });
      let appeared = false;
      for (let attempt = 0;attempt < 10 && !appeared; attempt += 1) {
        await page.waitForTimeout(100);
        appeared = await toast.count() > 0;
      }
      const findings = [];
      if (!appeared) {
        findings.push({
          message: "No live region (status, alert or alertdialog) with an Undo control appeared within 1000 ms of deleting"
        });
        return verdict6(findings);
      }
      const toastText = await toast.first().textContent() ?? "";
      const named = candidates.find((candidate) => toastText.toLowerCase().includes(candidate.toLowerCase()));
      const itemName = named ?? candidates[0] ?? "";
      if (candidates.length > 0 && !named)
        findings.push({
          message: `the undo notice "${toastText.trim().slice(0, 60)}" does not name the deleted item (${candidates.slice(0, 3).map((candidate) => `"${candidate}"`).join(", ")})`
        });
      const undo = toast.first().getByRole("button", { name: /undo/i }).or(toast.first().getByRole("link", { name: /undo/i }));
      if (await undo.count() === 0) {
        findings.push({ message: "the notice has no control named Undo" });
        return verdict6(findings);
      }
      try {
        await undo.first().click({ timeout: 3000 });
      } catch (error) {
        findings.push({
          message: `the Undo control could not be activated within 3 seconds (${error.message.split(`
`)[0]})`
        });
        return verdict6(findings);
      }
      await page.waitForTimeout(200);
      if (itemName) {
        const restored = await scope.evaluate((root, name) => [
          ...root.querySelectorAll("li, tr, [role=row], [role=listitem], article")
        ].some((row) => row.textContent?.toLowerCase().includes(name.toLowerCase()) && !row.closest("[role=status], [aria-live], [role=alert]")), itemName);
        if (!restored)
          findings.push({
            message: `"${itemName}" did not come back after activating Undo`
          });
      }
      return verdict6(findings);
    }
  },
  {
    id: "UI-067",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen has no editable field and issues no save request; it is a static card with or without a saved label."
    },
    async run({ page, scope }) {
      const field = scope.locator("input:not([type]):not([role=searchbox]):not([role=combobox]):not([name*=search i]):not([name=q]), input[type=text]:not([role=searchbox]):not([role=combobox]):not([name*=search i]):not([name=q]), input[type=email], input[type=url], textarea, [contenteditable=true]").filter({ visible: true }).first();
      if (await field.count() === 0) {
        return {
          status: "not-applicable",
          reason: "No editable field in scope."
        };
      }
      const saved = page.waitForResponse((response) => !["GET", "HEAD", "OPTIONS"].includes(response.request().method()), { timeout: 3000 }).then(() => true).catch(() => false);
      try {
        await field.click({ timeout: 3000 });
      } catch (error) {
        return {
          status: "not-verified",
          reason: `The field could not be clicked within 3 seconds (${error.message.split(`
`)[0]}).`
        };
      }
      await page.keyboard.press("End");
      await page.keyboard.type("x");
      await page.keyboard.press("Tab");
      if (!await saved) {
        return {
          status: "not-verified",
          reason: "No save request (POST, PUT, PATCH or DELETE) followed an edit within 3 seconds."
        };
      }
      const status = scope.locator("[role=status], [aria-live=polite], output");
      let text = "";
      for (let attempt = 0;attempt < 10; attempt += 1) {
        text = (await status.allTextContents()).join(" ");
        if (/saved|saving|synced/i.test(text))
          return { status: "pass" };
        await page.waitForTimeout(100);
      }
      return {
        status: "fail",
        findings: [
          {
            message: `no [role=status] or [aria-live=polite] text matching /saved|saving|synced/i within 1000 ms of the save response (found "${text.trim().slice(0, 60)}")`
          }
        ]
      };
    }
  },
  {
    id: "UI-068",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check navigates to a URL that does not exist and reads the HTTP status; the specimen is a static card on a file page with no server response to inspect."
    },
    async run({ page }) {
      const current = new URL(page.url());
      if (!/^https?:$/.test(current.protocol)) {
        return {
          status: "not-verified",
          reason: "A 404 check needs an http(s) page to navigate away from."
        };
      }
      const missing = new URL(`/loupe-missing-${Math.random().toString(36).slice(2, 10)}`, current);
      const response = await page.goto(missing.href, {
        waitUntil: "domcontentloaded"
      });
      const findings = [];
      if (response?.status() !== 404)
        findings.push({
          message: `response status ${response?.status() ?? "none"} !== 404 for ${missing.pathname}`
        });
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {
        return;
      });
      const page404 = await page.evaluate(() => {
        const content = document.querySelector("main, [role=main]") ?? document.body;
        const heading = [
          ...content.querySelectorAll("h1, h2, h3, [role=heading]")
        ].find((element) => element.checkVisibility() && element.textContent?.trim());
        const clone = content.cloneNode(true);
        clone.querySelectorAll("nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], a, button, form, script, style, h1, h2, h3, [role=heading]").forEach((node) => node.remove());
        const words = (clone.textContent ?? "").trim().split(/\s+/).filter(Boolean);
        const home = [
          ...document.querySelectorAll("a[href]")
        ].some((anchor) => anchor.checkVisibility() && new URL(anchor.href).origin === location.origin && (new URL(anchor.href).pathname === "/" || /\b(home|homepage|back to (the )?(site|start))\b/i.test(anchor.textContent ?? "")));
        const search = !!document.querySelector("input[type=search], [role=search], input[name=q], input[name=search], input[name=query]");
        return {
          heading: heading?.textContent?.trim() ?? null,
          words: words.length,
          home,
          search
        };
      });
      if (!page404.heading)
        findings.push({ message: "no visible heading on the 404 page" });
      if (page404.words < 6)
        findings.push({
          message: `only ${page404.words} word(s) of explanation in the main content beside the heading, outside links and navigation (need >= 6, a sentence)`
        });
      if (!page404.home)
        findings.push({ message: "no visible link to the home page" });
      if (!page404.search)
        findings.push({ message: "no search input or [role=search]" });
      return verdict6(findings);
    }
  },
  {
    id: "UI-069",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let cleanup = null;
      const held = [];
      if (mode === "page") {
        const origin = new URL(page.url()).origin;
        const background = /analytics|telemetry|collect|beacon|metrics|track|gtag|sentry|logging|\/log\b|csrf|heartbeat|ping\b/i;
        let target = null;
        cleanup = await interceptRequests(page, ["fetch", "xhr"], async (route) => {
          const request = route.request();
          const url = request.url();
          if (target === null && request.method() === "GET" && new URL(url).origin === origin && !background.test(url))
            target = url;
          if (target !== null && url === target) {
            held.push(route);
            return;
          }
          await route.fallback();
        });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(2000);
        if (target === null) {
          await cleanup();
          cleanup = null;
          return {
            status: "not-applicable",
            reason: "The page made no same-origin data request (fetch or XHR) to delay."
          };
        }
      }
      try {
        const outcome = await scope.evaluate((root, isPage) => {
          const loadingText = /loading|please wait/i;
          const indicator = (element) => element.matches("[aria-busy=true], [role=progressbar]") || loadingText.test(element.textContent ?? "") || element.getAnimations({ subtree: true }).some((animation) => animation.effect?.getComputedTiming().iterations === Infinity);
          let hasIndicator = indicator(root);
          const findings = [];
          const viewport = {
            width: window.innerWidth,
            height: window.innerHeight
          };
          for (const element of root.querySelectorAll("*")) {
            if (!hasIndicator && indicator(element))
              hasIndicator = true;
            const style = getComputedStyle(element);
            if (style.position !== "fixed" && style.position !== "absolute")
              continue;
            if (!element.checkVisibility({ opacityProperty: true }))
              continue;
            const rect = element.getBoundingClientRect();
            const reference = isPage || style.position === "fixed" || !element.offsetParent ? { width: viewport.width, height: viewport.height } : element.offsetParent.getBoundingClientRect();
            const share = rect.width * rect.height / (reference.width * reference.height || 1);
            const overlayText = (element.innerText ?? "").trim();
            const isOverlay = overlayText.length <= 120 && !element.querySelector("main, [role=main], h1, h2, table, form");
            if (share >= 0.9 && isOverlay && indicator(element)) {
              findings.push({
                message: `a ${style.position} element with a loading indicator covers ${(share * 100).toFixed(0)}% of the ${isPage || style.position === "fixed" ? "viewport" : "container"} (limit 90%)`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`
              });
            }
          }
          return { hasIndicator, findings };
        }, mode === "page");
        if (!outcome.hasIndicator)
          return {
            status: "not-applicable",
            reason: "Nothing in scope is loading."
          };
        return verdict6(outcome.findings);
      } finally {
        await cleanup?.();
        for (const route of held)
          await route.abort().catch(() => {
            return;
          });
      }
    }
  }
];

// src/probes/categories/focus.ts
var FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"]';
var OPENER_SELECTOR = 'button:not([type="submit"]), [role="button"], [aria-haspopup="dialog"], [aria-haspopup="true"], [popovertarget], [commandfor]';
var DESTRUCTIVE = /\b(delete|remove|discard|pay|buy|purchase|order|checkout|check out|subscribe|sign in|log in|sign out|log out|logout|submit|send|publish|archive|confirm|save|add to cart|add to bag)\b/i;
async function walkTabStops(page, scope, onStop, limit = 80) {
  const started = await scope.evaluate((root, selector) => {
    for (const element of root.querySelectorAll(selector)) {
      element.focus();
      if (document.activeElement === element)
        return true;
    }
    return false;
  }, FOCUSABLE);
  if (!started)
    return { stops: 0, completed: true };
  const first = await page.evaluateHandle(() => document.activeElement);
  let stops = 0;
  let completed = false;
  try {
    for (;; ) {
      await onStop();
      stops++;
      if (stops >= limit)
        break;
      await page.keyboard.press("Tab");
      const state = await scope.evaluate((root, firstElement) => {
        const active = document.activeElement;
        return {
          inside: !!active && active !== document.body && active !== root && root.contains(active),
          wrapped: active === firstElement
        };
      }, first);
      if (!state.inside || state.wrapped) {
        completed = true;
        break;
      }
    }
  } finally {
    await first.dispose();
  }
  return { stops, completed };
}
async function snapshotVisible(page) {
  await page.evaluate(() => {
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0)
        return false;
      if (element.closest("[hidden], [inert]"))
        return false;
      let pinned = false;
      for (let node = element;node && node !== document.documentElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0)
          return false;
        if (style.position === "fixed")
          pinned = true;
      }
      return !(pinned && (box.right <= 0 || box.bottom <= 0 || box.left >= window.innerWidth || box.top >= window.innerHeight));
    };
    const seen = new Set;
    for (const element of document.querySelectorAll("body *"))
      if (shown(element))
        seen.add(element);
    window.__loupeSeen = seen;
  });
}
async function tagRevealed(page, focusable) {
  return page.evaluate((selector) => {
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0)
        return false;
      if (element.closest("[hidden], [inert]"))
        return false;
      let pinned = false;
      for (let node = element;node && node !== document.documentElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0)
          return false;
        if (style.position === "fixed")
          pinned = true;
      }
      return !(pinned && (box.right <= 0 || box.bottom <= 0 || box.left >= window.innerWidth || box.top >= window.innerHeight));
    };
    const seen = window.__loupeSeen ?? new Set;
    const fresh = [...document.querySelectorAll("body *")].filter((element) => !seen.has(element) && shown(element));
    const regions = fresh.filter((element) => !fresh.some((other) => other !== element && other.contains(element)) && (element.matches(selector) || element.querySelector(selector)));
    for (const region of regions)
      region.setAttribute("data-loupe-region", "");
    return regions.length;
  }, focusable);
}
async function clearRevealMarks(page) {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll("[data-loupe-region]"))
      element.removeAttribute("data-loupe-region");
    delete window.__loupeSeen;
  });
}
async function openerIndexes(scope) {
  return scope.evaluate((root, args) => {
    const pattern = new RegExp(args.destructive, "i");
    const indexes = [];
    [...root.querySelectorAll(args.selector)].forEach((element, index) => {
      const box = element.getBoundingClientRect();
      const name = (element.getAttribute("aria-label") || element.textContent || "").trim();
      if (box.width > 0 && box.height > 0 && !element.disabled && !pattern.test(name))
        indexes.push(index);
    });
    return indexes.slice(0, 10);
  }, { selector: OPENER_SELECTOR, destructive: DESTRUCTIVE.source });
}
async function openWithEnter(page, opener) {
  await snapshotVisible(page);
  await opener.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  const count = await tagRevealed(page, FOCUSABLE);
  return { revealed: count > 0, region: page.locator("[data-loupe-region]") };
}
var probes10 = [
  {
    id: "UI-169",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root, selector) => {
        const parseShadowExtent = (shadow) => {
          const extent = { left: 0, right: 0, top: 0, bottom: 0 };
          if (!shadow || shadow === "none")
            return extent;
          for (const part of shadow.split(/,(?![^(]*\))/)) {
            if (/inset/.test(part))
              continue;
            const lengths = part.replace(/(rgba?|hsla?|color)\([^)]*\)/g, "").match(/-?\d*\.?\d+px/g);
            if (!lengths || lengths.length < 2)
              continue;
            const [x = 0, y = 0, blur = 0, spread = 0] = lengths.map(parseFloat);
            const reach = spread + blur / 2;
            extent.left = Math.max(extent.left, reach - x);
            extent.right = Math.max(extent.right, reach + x);
            extent.top = Math.max(extent.top, reach - y);
            extent.bottom = Math.max(extent.bottom, reach + y);
          }
          return extent;
        };
        const findings = [];
        let rings = 0;
        for (const element of root.querySelectorAll(selector)) {
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0)
            continue;
          const restingShadow = getComputedStyle(element).boxShadow;
          element.focus({ preventScroll: true });
          if (document.activeElement !== element)
            continue;
          const style = getComputedStyle(element);
          const outlineStyle = style.outlineStyle;
          let outline = 0;
          if (outlineStyle !== "none" && outlineStyle !== "hidden") {
            const width = outlineStyle === "auto" ? Math.max(parseFloat(style.outlineWidth), 2) : parseFloat(style.outlineWidth);
            outline = width + parseFloat(style.outlineOffset || "0");
          }
          const shadow = style.boxShadow === restingShadow ? { left: 0, right: 0, top: 0, bottom: 0 } : parseShadowExtent(style.boxShadow);
          const ring = {
            left: Math.max(outline, shadow.left, 0),
            right: Math.max(outline, shadow.right, 0),
            top: Math.max(outline, shadow.top, 0),
            bottom: Math.max(outline, shadow.bottom, 0)
          };
          if (!ring.left && !ring.right && !ring.top && !ring.bottom)
            continue;
          rings++;
          for (let ancestor = element.parentElement;ancestor && ancestor !== document.body && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
            const ancestorStyle = getComputedStyle(ancestor);
            const clipsX = ancestorStyle.overflowX !== "visible";
            const clipsY = ancestorStyle.overflowY !== "visible";
            if (!clipsX && !clipsY)
              continue;
            const outer = ancestor.getBoundingClientRect();
            const clip = {
              left: outer.left + parseFloat(ancestorStyle.borderLeftWidth),
              right: outer.right - parseFloat(ancestorStyle.borderRightWidth),
              top: outer.top + parseFloat(ancestorStyle.borderTopWidth),
              bottom: outer.bottom - parseFloat(ancestorStyle.borderBottomWidth)
            };
            const inside = {
              left: box.left >= clip.left - 0.5,
              right: box.right <= clip.right + 0.5,
              top: box.top >= clip.top - 0.5,
              bottom: box.bottom <= clip.bottom + 0.5
            };
            const overshoot = {
              left: clipsX && inside.left ? clip.left - (box.left - ring.left) : 0,
              right: clipsX && inside.right ? box.right + ring.right - clip.right : 0,
              top: clipsY && inside.top ? clip.top - (box.top - ring.top) : 0,
              bottom: clipsY && inside.bottom ? box.bottom + ring.bottom - clip.bottom : 0
            };
            for (const [side, amount] of Object.entries(overshoot)) {
              if (amount > 0.5) {
                findings.push({
                  message: `focus ring extends ${amount.toFixed(1)}px past the ${side} edge of an overflow:${clipsX ? ancestorStyle.overflowX : ancestorStyle.overflowY} ancestor; limit 0px`,
                  element: `${element.tagName.toLowerCase()} in ${ancestor.tagName.toLowerCase()}`
                });
              }
            }
          }
          element.blur();
        }
        return { rings, findings };
      }, FOCUSABLE);
      if (outcome.rings === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope shows a focus ring."
        };
      return outcome.findings.length > 0 ? { status: "fail", findings: outcome.findings } : { status: "pass" };
    }
  },
  {
    id: "UI-170",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const findings = [];
      const { stops, completed } = await walkTabStops(page, scope, async () => {
        const hidden = await page.evaluate(() => {
          const element = document.activeElement;
          if (!element || element === document.body)
            return null;
          const box = element.getBoundingClientRect();
          let left = box.left;
          let right = box.right;
          let top = box.top;
          let bottom = box.bottom;
          let reason = "";
          let pinned = false;
          const labels = element.labels;
          const drawnByLabel = element instanceof HTMLInputElement && /^(checkbox|radio)$/.test(element.type) && !!labels && [...labels].some((label) => {
            const labelBox = label.getBoundingClientRect();
            return labelBox.width > 0 && labelBox.height > 0;
          });
          if (!drawnByLabel && (box.width === 0 || box.height === 0))
            reason = "has no size";
          for (let ancestor = element;!reason && ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            if (style.position === "fixed")
              pinned = true;
            if (ancestor.getAttribute("aria-hidden") === "true") {
              reason = "sits inside an aria-hidden region";
              break;
            }
            if (!drawnByLabel && Number(style.opacity) === 0) {
              reason = "is fully transparent";
              break;
            }
            if (ancestor === element || ancestor === document.body)
              continue;
            if (style.overflowX === "visible" && style.overflowY === "visible")
              continue;
            const clip = ancestor.getBoundingClientRect();
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
            if (right - left <= 0 || bottom - top <= 0)
              reason = `is clipped to nothing by an overflow:${style.overflowX !== "visible" ? style.overflowX : style.overflowY} ancestor`;
          }
          if (!reason && (right <= 0 || bottom <= 0))
            reason = "sits entirely off the left or top of the page";
          if (!reason && pinned && (box.left >= window.innerWidth || box.top >= window.innerHeight))
            reason = "is pinned off the right or bottom edge of the viewport";
          return reason ? `${element.tagName.toLowerCase()}${element.id ? "#" + element.id : ""} "${(element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 30)}" ${reason}` : null;
        });
        if (hidden)
          findings.push({
            message: `focus stop that cannot be seen: ${hidden}; limit 0 stops inside a closed drawer`
          });
      });
      if (stops === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope."
        };
      if (findings.length > 0)
        return { status: "fail", findings };
      if (!completed)
        return {
          status: "not-verified",
          reason: `The Tab cycle did not complete within ${stops} stops, so stops after that point were not checked.`
        };
      return { status: "pass" };
    }
  },
  {
    id: "UI-171",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const indexes = await openerIndexes(scope);
      const openers = scope.locator(OPENER_SELECTOR);
      const findings = [];
      let opened = false;
      let closedOnce = false;
      const stillOpen = (region) => region.first().evaluate((element) => {
        const box = element.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0)
          return false;
        if (element.closest("[hidden], [inert]"))
          return false;
        for (let node = element;node && node !== document.documentElement; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0)
            return false;
        }
        return true;
      }).catch(() => false);
      try {
        for (const index of indexes) {
          const opener = openers.nth(index);
          let { revealed, region } = await openWithEnter(page, opener);
          if (!revealed) {
            await clearRevealMarks(page);
            continue;
          }
          opened = true;
          const label = (await opener.textContent())?.trim().slice(0, 30) ?? "";
          const isOpenerFocused = () => opener.evaluate((element) => document.activeElement === element);
          const describeFocus = () => page.evaluate(() => {
            const active = document.activeElement;
            return active ? `${active.tagName.toLowerCase()}${active === document.body ? "" : ` "${(active.getAttribute("aria-label") || active.textContent || "").trim().slice(0, 20)}"`}` : "nothing";
          });
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          if (!await stillOpen(region)) {
            closedOnce = true;
            if (!await isOpenerFocused())
              findings.push({
                message: `after closing with Escape, focus is not on the opener "${label}" (activeElement is ${await describeFocus()}); it must be the opener`
              });
            await clearRevealMarks(page);
            ({ revealed, region } = await openWithEnter(page, opener));
            if (!revealed) {
              await clearRevealMarks(page);
              continue;
            }
          }
          const close = region.first().getByRole("button", { name: /close|cancel|dismiss|done|×|✕/i });
          if (await close.count() > 0 && await stillOpen(region)) {
            await close.first().click({ timeout: 1500 });
            await page.waitForTimeout(300);
            closedOnce = true;
            if (!await isOpenerFocused())
              findings.push({
                message: `after closing with the close button, focus is not on the opener "${label}" (activeElement is ${await describeFocus()}); it must be the opener`
              });
          }
          await clearRevealMarks(page);
        }
      } finally {
        await clearRevealMarks(page);
      }
      if (!opened)
        return {
          status: "not-applicable",
          reason: "No control in scope opens a dialog or panel."
        };
      if (!closedOnce && findings.length === 0)
        return {
          status: "not-verified",
          reason: "A control opened a region, but neither Escape nor a close button closed it, so focus return was not observed."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-172",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const selector = '[aria-pressed], input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitemcheckbox"]';
      const controls = scope.locator(selector);
      const total = Math.min(await controls.count(), 8);
      const findings = [];
      let exercised = 0;
      for (let index = 0;index < total; index++) {
        const control = controls.nth(index);
        if (!await control.isVisible() || !await control.isEnabled())
          continue;
        const kind = await control.evaluate((element) => element.matches('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], [role="radio"]') ? "space" : "enter");
        await control.focus();
        const handle = await control.elementHandle();
        if (!handle)
          continue;
        await handle.evaluate((element) => {
          const holder = window;
          holder.__loupeObserver?.disconnect();
          holder.__loupeChanges = 0;
          holder.__loupeObserver = new MutationObserver((records) => {
            for (const record of records)
              if (record.target !== element && !element.contains(record.target))
                holder.__loupeChanges = (holder.__loupeChanges ?? 0) + 1;
          });
          holder.__loupeObserver.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
            attributeFilter: ["hidden", "style", "class", "aria-hidden"]
          });
        });
        await page.keyboard.press(kind === "space" ? "Space" : "Enter");
        await page.waitForTimeout(250);
        const changes = await page.evaluate(() => {
          const holder = window;
          holder.__loupeObserver?.disconnect();
          const count = holder.__loupeChanges ?? 0;
          delete holder.__loupeObserver;
          delete holder.__loupeChanges;
          return count;
        });
        if (changes === 0) {
          await handle.dispose();
          continue;
        }
        exercised++;
        const verdict = await page.evaluate((before) => {
          const roleOf = (element) => element.getAttribute("role") || (element.tagName === "BUTTON" ? "button" : element instanceof HTMLInputElement ? element.type : element.tagName.toLowerCase());
          const nameOf = (element) => (element.getAttribute("aria-label") || element.labels?.[0]?.textContent || element.textContent || "").trim();
          const active = document.activeElement;
          if (!active || active === document.body)
            return "focus fell to the body";
          if (active === before)
            return null;
          return roleOf(active) === roleOf(before) && nameOf(active) === nameOf(before) ? null : `focus moved to ${roleOf(active)} "${nameOf(active).slice(0, 30)}" instead of ${roleOf(before)} "${nameOf(before).slice(0, 30)}"`;
        }, handle);
        if (verdict)
          findings.push({
            message: `after activating the filter control, ${verdict}; expected the same node or one with the same role and name`
          });
        await handle.dispose();
      }
      if (exercised === 0)
        return {
          status: "not-applicable",
          reason: "No filter or toggle control in scope changed the content around it when activated."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-173",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen draws an already-open dialog with a painted focus ring; it has no opener to activate and no focus to observe, so activeElement is the body in both stages. The check needs a real open-the-dialog sequence."
    },
    async run({ page, scope }) {
      const indexes = await openerIndexes(scope);
      const openers = scope.locator(OPENER_SELECTOR);
      const findings = [];
      let exercised = false;
      try {
        for (const index of indexes) {
          const opener = openers.nth(index);
          const { revealed } = await openWithEnter(page, opener);
          if (!revealed) {
            await clearRevealMarks(page);
            continue;
          }
          const verdict = await opener.evaluate(async (openerElement) => {
            const region = document.querySelector("[data-loupe-region]");
            if (!region)
              return null;
            const dialogSelector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
            const dialog = region.closest(dialogSelector) ?? region.querySelector(dialogSelector) ?? region;
            const declared = dialog.matches(dialogSelector);
            let overlay = false;
            for (let node = dialog;node && node !== document.body; node = node.parentElement)
              if (getComputedStyle(node).position === "fixed")
                overlay = true;
            const announced = openerElement.getAttribute("aria-haspopup") === "dialog";
            if (!declared && !announced && !(overlay && dialog.querySelector("h1,h2,h3,h4,[role=heading]")))
              return null;
            for (let waited = 0;waited < 1000; waited += 100) {
              const current = document.activeElement;
              if (current && dialog.contains(current) && current !== openerElement)
                break;
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            const active = document.activeElement;
            if (!active || !dialog.contains(active) || active === openerElement)
              return {
                message: `after opening, focus is on ${active ? active.tagName.toLowerCase() : "nothing"} outside the dialog; dialog.contains(activeElement) must be true`
              };
            const name = (active.getAttribute("aria-label") || active.textContent || "").trim();
            const verb = /\b(delete|remove|discard)\b/i;
            const negated = /\b(don['’]?t|do not|never|keep|cancel|no)\b/i.test(name);
            const destructive = verb.test(`${openerElement.textContent ?? ""} ${dialog.textContent ?? ""}`);
            if (destructive && verb.test(name) && !negated)
              return {
                message: `focus lands on the destructive control "${name.slice(0, 30)}"; it should land on a safe control`
              };
            return { message: "" };
          });
          if (verdict === null) {
            await page.keyboard.press("Escape");
            await clearRevealMarks(page);
            continue;
          }
          exercised = true;
          if (verdict.message)
            findings.push({ message: verdict.message });
          await page.keyboard.press("Escape");
          await clearRevealMarks(page);
        }
      } finally {
        await clearRevealMarks(page);
      }
      if (!exercised)
        return {
          status: "not-applicable",
          reason: "No control in scope opens a dialog."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-174",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check runs at a 375px viewport while tabbing through a form with a position: fixed or sticky bar; the specimen's total bar is position: absolute inside a mock box and its focus ring is painted, so no real focus stop or viewport exists to measure."
    },
    async run({ page, scope }) {
      const original = page.viewportSize() ?? await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight
      }));
      const findings = [];
      let stops = 0;
      try {
        await page.setViewportSize({ width: 375, height: original.height });
        await page.waitForTimeout(100);
        const anchored = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((element) => {
          const position = getComputedStyle(element).position;
          const box = element.getBoundingClientRect();
          return (position === "fixed" || position === "sticky") && box.width > 0 && box.height > 0;
        }).length);
        if (anchored === 0)
          return {
            status: "not-applicable",
            reason: "No fixed or sticky element on the page."
          };
        ({ stops } = await walkTabStops(page, scope, async () => {
          const overlap = await page.evaluate(() => {
            const focused = document.activeElement;
            if (!focused || focused === document.body)
              return null;
            const box = focused.getBoundingClientRect();
            for (const element of document.querySelectorAll("body *")) {
              const style = getComputedStyle(element);
              const position = style.position;
              if (position !== "fixed" && position !== "sticky")
                continue;
              if (element.contains(focused))
                continue;
              if (style.visibility === "hidden" || Number(style.opacity) === 0 || style.pointerEvents === "none")
                continue;
              const other = element.getBoundingClientRect();
              const width = Math.min(box.right, other.right) - Math.max(box.left, other.left);
              const height = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
              if (width > 0 && height > 0)
                return `${Math.round(width * height)}px² overlap between focused ${focused.tagName.toLowerCase()} and a ${position} ${element.tagName.toLowerCase()}`;
            }
            return null;
          });
          if (overlap)
            findings.push({ message: `${overlap}; limit 0px²` });
        }));
      } finally {
        await page.setViewportSize(original);
      }
      if (stops === 0)
        return {
          status: "not-applicable",
          reason: "No focusable element in scope."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-175",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The defect specimen is a non-focusable div that only looks like a dropdown, with no role or aria attributes, so no semantic selector can find it; the fixed stage is a native select, which the listbox probe correctly leaves to the browser."
    },
    async run({ page, scope }) {
      const triggers = scope.locator('[aria-haspopup="listbox"], [role="combobox"]:not(input):not(select)');
      const total = Math.min(await triggers.count(), 4);
      const findings = [];
      let exercised = 0;
      const readState = (trigger) => trigger.evaluate((element) => ({
        expanded: element.getAttribute("aria-expanded"),
        value: element.value || (element.textContent ?? "").trim(),
        active: element.getAttribute("aria-activedescendant") || (document.activeElement && document.activeElement !== element ? (document.activeElement.textContent ?? "").trim() : ""),
        activeText: (() => {
          const id = element.getAttribute("aria-activedescendant");
          const described = id ? document.getElementById(id) : null;
          const source = described ?? (document.activeElement && document.activeElement !== element ? document.activeElement : null);
          return (source?.textContent ?? "").trim();
        })(),
        focused: document.activeElement === element
      }));
      for (let index = 0;index < total; index++) {
        const trigger = triggers.nth(index);
        if (!await trigger.isVisible())
          continue;
        exercised++;
        const label = (await trigger.getAttribute("aria-label") ?? await trigger.textContent() ?? "dropdown").trim().slice(0, 30);
        const before = await readState(trigger);
        await trigger.focus();
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(150);
        let opened = await readState(trigger);
        if (opened.expanded !== "true") {
          await trigger.focus();
          await page.keyboard.press("Enter");
          await page.waitForTimeout(150);
          opened = await readState(trigger);
        }
        if (opened.expanded !== "true") {
          findings.push({
            message: `"${label}": ArrowDown and Enter leave aria-expanded=${opened.expanded}; the popup must open with aria-expanded="true"`
          });
          continue;
        }
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(100);
        const moved = await readState(trigger);
        if (moved.active === opened.active)
          findings.push({
            message: `"${label}": ArrowDown does not change the active option`
          });
        await page.keyboard.press("Enter");
        await page.waitForTimeout(150);
        const selected = await readState(trigger);
        if (selected.expanded === "true" || selected.value === before.value)
          findings.push({
            message: `"${label}": Enter leaves expanded=${selected.expanded} and value "${selected.value.slice(0, 30)}" (was "${before.value.slice(0, 30)}"); it must select and close`
          });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(100);
        const escaped = await readState(trigger);
        if (escaped.expanded === "true" || !escaped.focused)
          findings.push({
            message: `"${label}": Escape leaves expanded=${escaped.expanded} focus-on-trigger=${escaped.focused}; it must close and return focus to the trigger`
          });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(150);
        const plan = await trigger.evaluate((element) => {
          const controls = element.getAttribute("aria-controls");
          const list = controls ? document.getElementById(controls) : null;
          const options = [
            ...(list ?? document).querySelectorAll('[role="option"]')
          ].filter((option) => {
            const box = option.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          });
          const nameOf = (option) => (option.textContent ?? "").trim().toLowerCase();
          const activeId = element.getAttribute("aria-activedescendant");
          const activeOption = activeId ? document.getElementById(activeId) : document.activeElement;
          const activeName = activeOption ? nameOf(activeOption) : "";
          const initials = options.map((option) => nameOf(option).charAt(0));
          const target = options.find((option) => {
            const letter = nameOf(option).charAt(0);
            return /[a-z0-9]/.test(letter) && nameOf(option) !== activeName && initials.filter((initial) => initial === letter).length === 1 && activeName.charAt(0) !== letter;
          });
          return target ? { letter: nameOf(target).charAt(0), expected: nameOf(target) } : null;
        });
        if (plan) {
          await page.keyboard.press(plan.letter);
          await page.waitForTimeout(150);
          const typed = await readState(trigger);
          if (!typed.activeText.toLowerCase().startsWith(plan.letter))
            findings.push({
              message: `"${label}": typing "${plan.letter}" leaves the active option as "${typed.activeText.slice(0, 30)}"; it must move to "${plan.expected.slice(0, 30)}"`
            });
        }
        await page.keyboard.press("Escape");
      }
      if (exercised === 0)
        return {
          status: "not-applicable",
          reason: "No custom listbox trigger in scope."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-176",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The defect specimen builds its link and button from spans styled with ux-a and ux-btn, so the rendered DOM contains no a[href] or button element for the nesting query to find; the defect is only visible in the stage's description of the screen reader output."
    },
    async run({ scope }) {
      const findings = await scope.evaluate((root) => {
        const interactive = 'button, input:not([type="hidden"]), select, textarea, a[href], [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
        const found = [];
        for (const inner of root.querySelectorAll(interactive)) {
          const link = inner.parentElement?.closest("a[href]");
          if (link)
            found.push({
              message: `${inner.tagName.toLowerCase()} is nested inside a[href]; limit 0 interactive descendants`,
              element: inner.tagName.toLowerCase()
            });
          const button = inner.parentElement?.closest("button");
          if (button && inner.matches("a[href], button"))
            found.push({
              message: `${inner.tagName.toLowerCase()} is nested inside a button; limit 0`,
              element: inner.tagName.toLowerCase()
            });
        }
        return found;
      });
      const anything = await scope.locator("a[href], button").count();
      if (anything === 0 && findings.length === 0)
        return {
          status: "not-applicable",
          reason: "No links or buttons in scope."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-177",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The defect specimen is a plain button with no aria-expanded or aria-controls and no script, so it is not recognisable as a disclosure and there is nothing to toggle; the fixed stage is likewise static markup."
    },
    async run({ page, scope }) {
      const toggles = scope.locator('button[aria-expanded], [role="button"][aria-expanded], button[aria-controls], [role="button"][aria-controls]');
      const total = Math.min(await toggles.count(), 8);
      const findings = [];
      let exercised = 0;
      for (let index = 0;index < total; index++) {
        const toggle = toggles.nth(index);
        if (!await toggle.isVisible() || !await toggle.isEnabled())
          continue;
        const skip = await toggle.evaluate((element) => element.matches('[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"], [role="tab"], [role="menuitem"]'));
        if (skip)
          continue;
        exercised++;
        let notDisclosure = false;
        const read = () => toggle.evaluate((element) => {
          const id = element.getAttribute("aria-controls")?.trim() || null;
          const targets = (id ?? "").split(/\s+/).filter(Boolean).map((one) => document.getElementById(one));
          const shown = (target) => {
            const box = target.getBoundingClientRect();
            const style = getComputedStyle(target);
            return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && Number(style.opacity) > 0 && !target.closest("[hidden], [inert]");
          };
          return {
            expanded: element.getAttribute("aria-expanded"),
            controls: id,
            targetFound: id ? targets.every(Boolean) : null,
            visible: targets.some(Boolean) ? targets.some((target) => !!target && shown(target)) : null
          };
        });
        const label = (await toggle.getAttribute("aria-label") ?? await toggle.textContent() ?? "").trim().slice(0, 30);
        for (const method of ["click", "Enter"]) {
          const before = await read();
          if (method === "click")
            await toggle.click({ timeout: 1500 });
          else {
            await toggle.focus();
            await page.keyboard.press("Enter");
          }
          let after = await read();
          const problemsOf = (state) => {
            const problems = [];
            if (state.expanded !== "true" && state.expanded !== "false")
              problems.push(`aria-expanded is ${state.expanded}`);
            else if (state.expanded === before.expanded)
              problems.push(`aria-expanded stayed "${state.expanded}" after ${method}`);
            if (state.controls && !state.targetFound)
              problems.push(`aria-controls="${state.controls}" matches no element`);
            if (state.visible !== null && state.visible !== (state.expanded === "true"))
              problems.push(`panel is ${state.visible ? "visible" : "hidden"} while aria-expanded="${state.expanded}"`);
            return problems;
          };
          for (let wait = 0;wait < 5 && problemsOf(after).length > 0; wait++) {
            await page.waitForTimeout(200);
            after = await read();
          }
          const problems = problemsOf(after);
          if (before.expanded === null && after.expanded === null && before.visible === after.visible) {
            notDisclosure = true;
            break;
          }
          if (problems.length > 0)
            findings.push({
              message: `"${label}" after ${method}: ${problems.join("; ")}`
            });
        }
        if (notDisclosure)
          exercised--;
      }
      if (exercised === 0)
        return {
          status: "not-applicable",
          reason: "No disclosure toggle in scope."
        };
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-178",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const findings = [];
        const clickable = [];
        let checked = 0;
        [...root.querySelectorAll("label")].forEach((label, index) => {
          const box = label.getBoundingClientRect();
          if (box.width === 0 || box.height === 0)
            return;
          if (label.htmlFor || label.control) {
            checked++;
            if (!label.control) {
              findings.push({
                message: `label for="${label.htmlFor}" has label.control === null; it must point at a real control`,
                element: `label[for=${label.htmlFor}]`
              });
            } else {
              const control = label.control;
              const type = control.type;
              const safe = control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement || type === "checkbox" || type === "radio" && control.checked || /^(text|search|email|url|tel|password|number)$/.test(type);
              if (!control.disabled && safe && !label.querySelector("a, button"))
                clickable.push(index);
            }
          } else {
            const neighbours = [
              label.nextElementSibling,
              label.previousElementSibling
            ];
            const orphaned = neighbours.map((neighbour) => neighbour?.matches("input, select, textarea") ? neighbour : neighbour?.querySelector("input, select, textarea") ?? null).find((field) => field && !["hidden", "submit", "button", "reset", "image"].includes(field.type) && (field.labels?.length ?? 0) === 0 && !field.getAttribute("aria-label")?.trim());
            checked++;
            if (orphaned)
              findings.push({
                message: `label "${(label.textContent ?? "").trim().slice(0, 30)}" has no for and wraps no control (label.control === null) while the unlabelled ${orphaned.tagName.toLowerCase()} beside it is left without a label`,
                element: "label"
              });
          }
        });
        for (const control of root.querySelectorAll("input, select, textarea")) {
          const type = control.type;
          if (["hidden", "submit", "button", "reset", "image"].includes(type))
            continue;
          const box = control.getBoundingClientRect();
          if (box.width === 0 || box.height === 0)
            continue;
          checked++;
          const labelledby = control.getAttribute("aria-labelledby");
          const named = (control.labels?.length ?? 0) >= 1 || !!control.getAttribute("aria-label")?.trim() || !!labelledby && labelledby.split(/\s+/).some((id) => document.getElementById(id)?.textContent?.trim());
          if (!named)
            findings.push({
              message: `${control.tagName.toLowerCase()}${control.id ? "#" + control.id : ""} has labels.length 0 and no aria-label or aria-labelledby`,
              element: `${control.tagName.toLowerCase()}${control.id ? "#" + control.id : ""}`
            });
        }
        return { findings, clickable, checked };
      });
      const labels = scope.locator("label");
      for (const index of outcome.clickable) {
        const label = labels.nth(index);
        try {
          await label.click({ timeout: 1500 });
          const focused = await label.evaluate((element) => element.control === document.activeElement);
          const toggled = await label.evaluate((element) => element.control?.matches('input[type="checkbox"]') ?? false);
          if (toggled)
            await label.click({ timeout: 1500 });
          if (!focused)
            outcome.findings.push({
              message: `clicking the label "${(await label.textContent() ?? "").trim().slice(0, 30)}" does not focus its control`,
              element: "label"
            });
        } catch {}
      }
      if (outcome.checked === 0)
        return {
          status: "not-applicable",
          reason: "No labels or form controls in scope."
        };
      return outcome.findings.length > 0 ? { status: "fail", findings: outcome.findings } : { status: "pass" };
    }
  }
];

// src/probes/categories/formmech.ts
function verdict7(findings, seen, noun) {
  if (findings.length > 0) {
    return { status: "fail", findings };
  }
  return seen === 0 ? { status: "not-applicable", reason: `No ${noun} in scope.` } : { status: "pass" };
}
async function formExperiment(scope, task) {
  return scope.evaluate(async (root, which) => {
    const findings = [];
    let seen = 0;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
    const setValue = (control, value) => {
      const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(control, value);
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const describe = (control) => `${control.tagName.toLowerCase()}${control.id ? `#${control.id}` : ""}${control.getAttribute("name") ? `[name=${control.getAttribute("name")}]` : ""}`;
    const text = (ids) => (ids ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").filter(Boolean).join(" ");
    const controlsOf = (form) => [...form.elements].filter((element) => element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement);
    const visible = (element) => element.checkVisibility?.({
      checkVisibilityCSS: true
    }) ?? true;
    const fill = (form) => {
      for (const control of controlsOf(form)) {
        if (control instanceof HTMLSelectElement) {
          const option = [...control.options].reverse().find((o) => o.value);
          if (option) {
            control.value = option.value;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          }
        } else if (control instanceof HTMLTextAreaElement) {
          setValue(control, "Sample text");
        } else if (control.type === "checkbox" || control.type === "radio") {
          if (!control.checked)
            control.click();
        } else if (["hidden", "submit", "button", "reset", "image", "file"].includes(control.type)) {
          continue;
        } else {
          const byType = {
            email: "person@example.com",
            tel: "5551234567",
            url: "https://example.com",
            number: "5",
            date: "2030-01-01",
            password: "Passw0rd!long"
          };
          setValue(control, byType[control.type] ?? "Sample");
        }
      }
    };
    const pickInvalid = (form) => controlsOf(form).find((control) => control instanceof HTMLInputElement && (control.type === "email" || control.hasAttribute("pattern") && !["checkbox", "radio"].includes(control.type)));
    const submit = async (form) => {
      let reached = null;
      const guard = (event) => {
        reached = { prevented: event.defaultPrevented };
        event.preventDefault();
      };
      window.addEventListener("submit", guard);
      try {
        form.requestSubmit();
        await settle();
      } finally {
        window.removeEventListener("submit", guard);
      }
      return reached;
    };
    const labelText = (control) => {
      const parts = [];
      const labels = control.labels;
      if (labels)
        for (const label of labels)
          parts.push(label.textContent ?? "");
      parts.push(control.getAttribute("aria-label") ?? "");
      parts.push(text(control.getAttribute("aria-labelledby")));
      return parts.join(" ");
    };
    for (const form of root.querySelectorAll("form")) {
      if (!visible(form))
        continue;
      if (which === "required") {
        const marked = controlsOf(form).filter((control) => {
          if (["hidden", "submit", "button", "reset"].includes(control.type))
            return false;
          const label = labelText(control);
          return /\brequired\b|\*/i.test(label) && !/optional|not required/i.test(label);
        });
        for (const control of marked) {
          seen++;
          const native = control.required;
          const aria = control.getAttribute("aria-required") === "true";
          if (!native && !aria) {
            findings.push({
              message: `labelled required but required=false and aria-required="${control.getAttribute("aria-required")}"`,
              element: describe(control)
            });
            continue;
          }
          fill(form);
          if (control instanceof HTMLSelectElement) {
            const blank = [...control.options].findIndex((option) => option.value === "");
            control.selectedIndex = blank;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (control instanceof HTMLInputElement && (control.type === "checkbox" || control.type === "radio")) {
            const group = control.type === "radio" && control.name ? [
              ...form.querySelectorAll("input[type=radio]")
            ].filter((radio) => radio.name === control.name) : [control];
            for (const member of group)
              member.checked = false;
            control.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
            setValue(control, "");
          }
          const reached = await submit(form);
          if (reached && !reached.prevented) {
            findings.push({
              message: "an empty submit with this field blank reached submission without being blocked",
              element: describe(control)
            });
          } else if (!native) {
            const shown = control.getAttribute("aria-invalid") === "true" || text(control.getAttribute("aria-describedby")) !== "";
            if (!shown) {
              findings.push({
                message: "empty submit was blocked but the field shows no error (no aria-invalid, no described message)",
                element: describe(control)
              });
            }
          }
        }
        continue;
      }
      const target = pickInvalid(form);
      if (!target)
        continue;
      seen++;
      fill(form);
      setValue(target, which === "preserve" && target.type !== "email" ? "!!" : "jordan@");
      if (target.validity.valid)
        setValue(target, "!!");
      const ownText = (element) => [...element.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE).map((child) => child.data).join(" ").replace(/\s+/g, " ").trim();
      const textBefore = new Set([...form.querySelectorAll("*")].filter(visible).map(ownText).filter(Boolean));
      const before = controlsOf(form).map((control) => ({
        control,
        name: control.name,
        id: control.id,
        value: control.value,
        checked: control.checked
      }));
      const reached = await submit(form);
      const name = describe(target);
      if (which === "invalid-marking") {
        const marked = controlsOf(form).filter((control) => control.getAttribute("aria-invalid") === "true");
        const nativeOnly = marked.length === 0 && reached === null && !target.validity.valid;
        if (!marked.includes(target) && !nativeOnly) {
          findings.push({
            message: `invalid field has aria-invalid="${target.getAttribute("aria-invalid")}", expected "true"${reached ? "" : " (native validation blocked the submit and nothing marked the field)"}`,
            element: name
          });
        }
        for (const other of marked.filter((control) => control !== target && control.validity.valid)) {
          findings.push({
            message: 'a valid field is marked aria-invalid="true"',
            element: describe(other)
          });
        }
        if (marked.includes(target) && text(target.getAttribute("aria-describedby")) === "" && text(target.getAttribute("aria-errormessage")) === "") {
          findings.push({
            message: "invalid field's aria-describedby points at no non-empty message element",
            element: name
          });
        }
      } else if (which === "description") {
        const description = [
          text(target.getAttribute("aria-describedby")),
          text(target.getAttribute("aria-errormessage"))
        ].filter(Boolean).join(" ");
        const announced = [
          ...form.querySelectorAll("[role=alert], [aria-live=assertive], [aria-live=polite], [id*=error i], [class*=error i], [class*=invalid i]")
        ].filter((element) => visible(element) && !element.contains(target) && !element.matches("input, select, textarea")).map((element) => (element.textContent ?? "").replace(/\s+/g, " ").trim());
        const appeared = [...form.querySelectorAll("*")].filter((element) => visible(element) && !element.contains(target) && !element.matches("input, select, textarea, option, script, style") && ownText(element) !== "" && !textBefore.has(ownText(element))).map(ownText);
        const messages = [...new Set([...announced, ...appeared])].filter(Boolean);
        const flatDescription = description.replace(/\s+/g, " ");
        if (description === "") {
          if (messages.length > 0) {
            findings.push({
              message: `accessible description is empty (length 0, expected the visible error text "${(messages[0] ?? "").slice(0, 50)}")`,
              element: name
            });
          }
        } else if (messages.length > 0 && !messages.some((message) => flatDescription.includes(message))) {
          findings.push({
            message: `description "${description.slice(0, 50)}" contains none of the visible error messages ("${(messages[0] ?? "").slice(0, 50)}")`,
            element: name
          });
        }
      } else {
        if (!form.isConnected) {
          findings.push({
            message: "the form was replaced in the DOM after a failed submit, so every filled value is gone",
            element: "form"
          });
          continue;
        }
        for (const entry of before) {
          let now = entry.control;
          if (!now.isConnected) {
            const replacement = (entry.id ? document.getElementById(entry.id) : null) ?? (entry.name ? form.elements.namedItem(entry.name) : null);
            if (replacement instanceof HTMLInputElement || replacement instanceof HTMLSelectElement || replacement instanceof HTMLTextAreaElement)
              now = replacement;
          }
          if (now instanceof HTMLInputElement && [
            "password",
            "hidden",
            "submit",
            "button",
            "reset",
            "image"
          ].includes(now.type))
            continue;
          if (!now.isConnected) {
            findings.push({
              message: `field "${entry.name || entry.id}" was removed from the form after a failed submit, so its value "${entry.value}" is gone`,
              element: describe(entry.control)
            });
            continue;
          }
          const sameValue = now.value === entry.value;
          const sameChecked = now.checked === entry.checked;
          if (!sameValue || !sameChecked) {
            findings.push({
              message: `value changed after failed submit: "${entry.value}" became "${now.value}"${sameChecked ? "" : ` (checked ${entry.checked} became ${now.checked})`}`,
              element: describe(now)
            });
          }
        }
        const marked = controlsOf(form).filter((control) => control.getAttribute("aria-invalid") === "true" && control !== target);
        for (const other of marked) {
          findings.push({
            message: "a field other than the invalid one is marked as an error",
            element: describe(other)
          });
        }
      }
    }
    return { findings, seen };
  }, task);
}
var probes11 = [
  {
    id: "UI-179",
    tier: "behavior",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        for (const form of root.querySelectorAll("form")) {
          const submitCapable = [
            ...form.querySelectorAll("button, input[type=submit], input[type=image]")
          ].filter((element) => element.form === form && element.type === "submit" && !element.disabled);
          const buttons = [...form.querySelectorAll("button")].filter((button) => button.form === form);
          if (buttons.length === 0)
            continue;
          seen++;
          if (submitCapable.length < 2)
            continue;
          const intentional = (button) => button.getAttribute("type")?.toLowerCase() === "submit" || button.hasAttribute("formaction") || button.hasAttribute("formmethod") || button.hasAttribute("formnovalidate") || button.hasAttribute("formtarget") || button.hasAttribute("name") && button.hasAttribute("value");
          const designated = submitCapable.some(intentional) ? null : submitCapable[submitCapable.length - 1];
          for (const button of submitCapable) {
            if (button === designated || intentional(button))
              continue;
            findings.push({
              message: `<button> "${(button.textContent ?? "").trim().slice(0, 30)}" has no type, so button.type is "submit" and it submits the form; expected "button" or "reset"`,
              element: "button"
            });
          }
        }
        return { findings, seen };
      });
      return verdict7(out.findings, out.seen, "form with buttons");
    }
  },
  {
    id: "UI-180",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        const groups = new Map;
        let formCounter = 0;
        const formIds = new Map;
        for (const radio of root.querySelectorAll("input[type=radio][name]")) {
          if (!formIds.has(radio.form))
            formIds.set(radio.form, formCounter++);
          const key = `${formIds.get(radio.form)}:${radio.name}`;
          groups.set(key, [...groups.get(key) ?? [], radio]);
        }
        let seen = 0;
        const textOf = (ids) => (ids ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join("").trim();
        for (const [key, radios] of groups) {
          if (radios.length < 2)
            continue;
          seen++;
          const first = radios[0];
          const fieldset = first.closest("fieldset");
          const legend = fieldset?.querySelector(":scope > legend")?.textContent?.trim() ?? "";
          const group = first.closest("[role=radiogroup]");
          const groupName = group ? (group.getAttribute("aria-label")?.trim() ?? "") || textOf(group.getAttribute("aria-labelledby")) : "";
          const fieldsetName = fieldset ? legend || (fieldset.getAttribute("aria-label")?.trim() ?? "") || textOf(fieldset.getAttribute("aria-labelledby")) : "";
          if (!(fieldset && fieldsetName) && !(group && groupName)) {
            findings.push({
              message: `radio group "${key.split(":").slice(1).join(":")}" (${radios.length} radios) has no fieldset with a non-empty legend and no named role=radiogroup`,
              element: `input[name=${first.name}]`
            });
          }
        }
        return { findings, seen };
      });
      return verdict7(out.findings, out.seen, "radio group");
    }
  },
  {
    id: "UI-181",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen draws its fields as styled divs with no real form, inputs or aria-invalid attributes, so there is nothing to fill, submit or read aria-invalid from."
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "invalid-marking");
      return verdict7(out.findings, out.seen, "form with an email or pattern field to invalidate");
    }
  },
  {
    id: "UI-182",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen shows the error text and a screen-reader transcript as plain divs, with no real input, aria-describedby or accessible description to compute."
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "description");
      return verdict7(out.findings, out.seen, "form with an email or pattern field to invalidate");
    }
  },
  {
    id: "UI-184",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen shows a date as styled text in a div, not an input[type=date], so there is no min attribute or validity state to read and no submission to refuse."
    },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings = [];
        let seen = 0;
        const isoDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        const today = isoDate(new Date);
        const yesterday = isoDate(new Date(Date.now() - 86400000));
        const futureWords = /book|reserv|appoint|deliver|check.?in|check.?out|arriv|depart|pick.?up|schedul|travel|visit|expir/i;
        for (const input of root.querySelectorAll("input[type=date], input[type=datetime-local]")) {
          const labels = [...input.labels ?? []].map((label) => label.textContent ?? "").join(" ");
          const hint = `${labels} ${input.name} ${input.id} ${input.getAttribute("aria-label") ?? ""}`;
          if (!futureWords.test(hint) || /birth|dob|born/i.test(hint))
            continue;
          seen++;
          const minimum = input.min.slice(0, 10);
          if (!minimum || minimum < today) {
            findings.push({
              message: `min="${input.min}" is ${minimum ? "earlier" : "missing, so earlier"} than today (${today})`,
              element: `input[name=${input.name}]`
            });
            continue;
          }
          const original = input.value;
          input.value = input.type === "date" ? yesterday : `${yesterday}T09:00`;
          const underflow = input.validity.rangeUnderflow;
          input.value = original;
          if (!underflow) {
            findings.push({
              message: "validity.rangeUnderflow is false for a past date",
              element: `input[name=${input.name}]`
            });
          }
        }
        return { findings, seen };
      });
      return verdict7(out.findings, out.seen, "date field that must not be in the past");
    }
  },
  {
    id: "UI-185",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is a static mock of the result: the defect shows empty placeholder divs and the fixed stage shows filled ones, with no real form to fill, fail and re-read."
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "preserve");
      return verdict7(out.findings, out.seen, "form with an email or pattern field to invalidate");
    }
  },
  {
    id: "UI-186",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed control drops the placeholder and shows the hint as visible text, so it has no format-bearing placeholder at all and the probe correctly returns not-applicable there rather than pass."
    },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const visibleText = (element) => {
          if (!element)
            return false;
          const rect = element.getBoundingClientRect();
          return (element.textContent ?? "").trim() !== "" && rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden" && getComputedStyle(element).display !== "none";
        };
        const hintsOf = (input) => (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).filter((element) => element !== null && !input.contains(element));
        for (const input of root.querySelectorAll("input, textarea")) {
          const placeholder = input.getAttribute("placeholder") ?? "";
          if (!/[0-9@(]|MM|DD|YYYY/.test(placeholder))
            continue;
          seen++;
          const name = `${input.tagName.toLowerCase()}${input.id ? `#${input.id}` : ""}`;
          const hints = hintsOf(input);
          if (!hints.some(visibleText)) {
            findings.push({
              message: `placeholder "${placeholder.slice(0, 40)}" is the only hint: aria-describedby resolves to ${hints.length} visible non-empty element(s), expected at least 1`,
              element: name
            });
            continue;
          }
          const original = input.value;
          input.value = `${original}x`;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          const stillVisible = hintsOf(input).some(visibleText);
          input.value = original;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          if (!stillVisible) {
            findings.push({
              message: "the hint element is no longer visible after typing a character",
              element: name
            });
          }
        }
        return { findings, seen };
      });
      return verdict7(out.findings, out.seen, "input with a format-bearing placeholder");
    }
  },
  {
    id: "UI-187",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen draws two segments as plain spans with no radio, aria-checked or aria-pressed state, so there is nothing to click and nothing that reports selected."
    },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings = [];
        let seen = 0;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
        const isChecked = (element) => element.checked === true || element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true";
        const groups = [];
        const nativeGroups = new Map;
        for (const radio of root.querySelectorAll("input[type=radio][name]")) {
          if (radio.disabled)
            continue;
          const key = `${radio.form ? [...document.forms].indexOf(radio.form) : "x"}:${radio.name}`;
          nativeGroups.set(key, [...nativeGroups.get(key) ?? [], radio]);
        }
        for (const radios of nativeGroups.values())
          if (radios.length >= 2)
            groups.push(radios);
        for (const group of root.querySelectorAll("[role=radiogroup]")) {
          const options = [
            ...group.querySelectorAll("[role=radio], [aria-pressed]")
          ];
          if (options.length >= 2 && !options.every((option) => option instanceof HTMLInputElement))
            groups.push(options);
        }
        for (const options of groups) {
          seen++;
          const orders = [
            options.map((_, index) => index),
            options.map((_, index) => options.length - 1 - index),
            options.map((_, index) => (index * 2 + 1) % options.length)
          ];
          const failuresBefore = findings.length;
          for (const order of orders) {
            for (const index of order) {
              const option = options[index];
              option.click();
              await settle();
              const checked = options.filter(isChecked);
              if (checked.length !== 1 || checked[0] !== option) {
                findings.push({
                  message: `after clicking option ${index + 1} of ${options.length}, ${checked.length} options report selected, expected exactly 1 (the clicked one)`,
                  element: option.tagName.toLowerCase()
                });
                break;
              }
            }
            if (findings.length > failuresBefore)
              break;
          }
        }
        return { findings, seen };
      });
      return verdict7(out.findings, out.seen, "single-choice control (radio group or radiogroup)");
    }
  },
  {
    id: "UI-188",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws the labelled field as a styled div, not a form control with a required property, and the check also submits the form, which the static stage cannot do."
    },
    async run({ scope }) {
      const out = await formExperiment(scope, "required");
      return verdict7(out.findings, out.seen, "control labelled as required");
    }
  }
];

// src/probes/categories/forms.ts
var done3 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var settleFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
var probes12 = [
  {
    id: "UI-041",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const skippedTypes = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image"
        ]);
        const visible = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1 && getComputedStyle(element).visibility !== "hidden" && element.checkVisibility();
        };
        const describe = (element) => {
          const field = element;
          const hint = field.getAttribute("aria-label") || field.placeholder || field.name || field.id;
          return `${element.tagName.toLowerCase()}${field.type ? `[type=${field.type}]` : ""}${hint ? ` "${hint}"` : ""}`;
        };
        const findings = [];
        let checked = 0;
        for (const element of root.querySelectorAll("input, textarea, select")) {
          if (element instanceof HTMLInputElement && skippedTypes.has(element.type))
            continue;
          if (!visible(element) && getComputedStyle(element).opacity !== "0")
            continue;
          checked += 1;
          const labels = Array.from(element.labels ?? []);
          const good = labels.some((label) => (label.textContent ?? "").trim().length > 0 && visible(label));
          if (!good) {
            findings.push({
              message: `${labels.length} associated label(s), none with visible non-empty text; placeholder or aria-label alone does not count`,
              element: describe(element)
            });
          }
        }
        return { findings, checked };
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No visible form fields in scope"
        };
      return done3(result.findings);
    }
  },
  {
    id: "UI-042",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimens contain no form to submit, and the fixed stage's rejected field lacks aria-invalid, so a submit-and-inspect run cannot be exercised on a static stage."
    },
    async run({ page, scope }) {
      const formCount = await scope.locator("form").count();
      if (formCount === 0)
        return { status: "not-applicable", reason: "No form in scope" };
      const findings = [];
      let exercised = 0;
      for (let index = 0;index < Math.min(formCount, 5); index += 1) {
        const form = scope.locator("form").nth(index);
        await form.evaluate((element) => {
          const target = element;
          const guard = (event) => event.preventDefault();
          target.addEventListener("submit", guard, true);
          target.__loupeGuard = guard;
          target.requestSubmit();
        });
        await page.waitForTimeout(250);
        const outcome = await form.evaluate((element) => {
          const target = element;
          const guard = target.__loupeGuard;
          if (guard)
            target.removeEventListener("submit", guard, true);
          const visibleText = (node) => !!node && node.checkVisibility() && (node.textContent ?? "").trim().length > 0;
          const allFields = Array.from(target.querySelectorAll("input, textarea, select")).filter((field) => !(field instanceof HTMLInputElement && field.type === "hidden") && field.checkVisibility());
          const gapBetween = (a, b) => {
            const first = a.getBoundingClientRect();
            const second = b.getBoundingClientRect();
            return Math.hypot(Math.max(first.left - second.right, second.left - first.right, 0), Math.max(first.top - second.bottom, second.top - first.bottom, 0));
          };
          const rejected = allFields.filter((field) => field.matches(":invalid") || field.getAttribute("aria-invalid") === "true");
          const problems = [];
          for (const field of rejected) {
            const name = field.getAttribute("aria-label") || field.name || field.id || field.tagName.toLowerCase();
            if (field.getAttribute("aria-invalid") !== "true") {
              problems.push({
                message: `rejected field lacks aria-invalid="true" (found ${field.getAttribute("aria-invalid")})`,
                element: name
              });
              continue;
            }
            const ids = (field.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
            const targets = ids.map((id) => document.getElementById(id)).filter(visibleText);
            const adjacent = targets.some((node) => !!node && target.contains(node) && allFields.every((other) => other === field || other instanceof HTMLInputElement && field.type === "radio" && other.type === "radio" && other.name === field.name || gapBetween(node, field) <= gapBetween(node, other)));
            if (!adjacent) {
              problems.push({
                message: "aria-describedby does not resolve to a visible, non-empty error element next to this field inside the form",
                element: name
              });
            }
          }
          const banner = Array.from(target.querySelectorAll('[role="alert"]')).some(visibleText);
          return { rejected: rejected.length, banner, problems };
        });
        if (outcome.rejected === 0 && !outcome.banner)
          continue;
        exercised += 1;
        if (outcome.rejected === 0 && outcome.banner) {
          findings.push({
            message: "only a form-level message appeared; no field was marked invalid",
            element: `form[${index}]`
          });
        }
        findings.push(...outcome.problems);
      }
      if (exercised === 0)
        return {
          status: "not-verified",
          reason: "Submitting the form rejected nothing, so error association could not be checked"
        };
      return done3(findings);
    }
  },
  {
    id: "UI-043",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "Neither specimen stage uses required or aria-required, so there is no required-field set to compare against labels; both would be not-applicable."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const skipped = new Set([
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
          "radio"
        ]);
        const groups = root.matches("form") ? [root] : Array.from(root.querySelectorAll("form"));
        if (groups.length === 0)
          groups.push(root);
        const findings = [];
        let analysed = 0;
        for (const group of groups) {
          const fields = Array.from(group.querySelectorAll("input, textarea, select")).filter((field) => !(field instanceof HTMLInputElement && skipped.has(field.type)) && field.checkVisibility());
          const isRequired = (field) => field.hasAttribute("required") || field.getAttribute("aria-required") === "true";
          const required = fields.filter(isRequired);
          if (required.length === 0 || fields.length === 0)
            continue;
          analysed += 1;
          const generated = (element) => ["::before", "::after"].map((pseudo) => {
            const content = getComputedStyle(element, pseudo).content;
            return content && content !== "none" && content !== "normal" ? content.replace(/^["']|["']$/g, "") : "";
          }).join(" ");
          const labelText = (field) => (Array.from(field.labels ?? []).map((label) => `${label.textContent ?? ""} ${generated(label)} ${Array.from(label.querySelectorAll("*")).map(generated).join(" ")}`).join(" ") || field.getAttribute("aria-label") || "").trim();
          const mostlyRequired = required.length * 2 > fields.length;
          const minority = mostlyRequired ? fields.filter((field) => !isRequired(field) && !(field instanceof HTMLInputElement && field.type === "checkbox")) : required;
          const marker = mostlyRequired ? /optional/i : /\*|required/i;
          for (const field of minority) {
            if (!marker.test(labelText(field))) {
              findings.push({
                message: `${mostlyRequired ? "optional" : "required"} field label "${labelText(field)}" carries no ${mostlyRequired ? "'optional'" : "asterisk or 'required'"} marker (${required.length} of ${fields.length} fields required)`,
                element: field.name || field.id || field.tagName.toLowerCase()
              });
            }
          }
          const usesAsterisk = minority.some((field) => /\*/.test(labelText(field)));
          if (!mostlyRequired && usesAsterisk && !/\*[^\n]{0,40}required|required[^\n]{0,40}\*|fields? (marked|with)|indicates required/i.test(root.textContent ?? "")) {
            findings.push({
              message: "asterisk used but no legend or note explains it",
              element: group.tagName.toLowerCase()
            });
          }
        }
        return { findings, analysed };
      });
      if (result.analysed === 0)
        return {
          status: "not-applicable",
          reason: "No fields marked required in scope"
        };
      return done3(result.findings);
    }
  },
  {
    id: "UI-045",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const phoneWords = /phone|\btel\b|telephone|area.?code|line.?number/i;
        const candidates = Array.from(root.querySelectorAll("input")).filter((input) => {
          if (["hidden", "checkbox", "radio", "submit", "button"].includes(input.type))
            return false;
          if (!input.checkVisibility())
            return false;
          const hints = [
            input.getAttribute("aria-label"),
            input.name,
            input.id,
            input.placeholder,
            ...Array.from(input.labels ?? []).map((label) => label.textContent)
          ].join(" ");
          if (/\bext(ension)?\b|country.?code|dial.?code/i.test(hints))
            return false;
          return input.type === "tel" || (input.autocomplete ?? "").startsWith("tel") || phoneWords.test(hints);
        });
        const findings = [];
        const textLike = (input) => ["", "text", "tel", "number"].includes(input.getAttribute("type") ?? "") && input.checkVisibility();
        const hasOwnLabel = (input) => Array.from(input.labels ?? []).some((label) => (label.textContent ?? "").trim().length > 0 && label.checkVisibility());
        const flaggedParents = new Set;
        for (const input of candidates) {
          const parent = input.parentElement ?? root;
          const maxLength = input.maxLength;
          if (maxLength >= 0 && maxLength < 15) {
            findings.push({
              message: `maxlength ${maxLength} < 15 on a phone input`,
              element: input.name || input.id || "input"
            });
          }
          const segments = Array.from(parent.querySelectorAll(":scope > input")).filter((sibling) => textLike(sibling) && (!hasOwnLabel(sibling) || sibling.maxLength > 0 && sibling.maxLength <= 6));
          if (segments.length >= 2 && segments.includes(input) && !flaggedParents.has(parent)) {
            flaggedParents.add(parent);
            findings.push({
              message: `phone entry split across ${segments.length} adjacent inputs (limit is 1)`,
              element: parent.tagName.toLowerCase()
            });
          }
        }
        return { findings, count: candidates.length };
      });
      if (result.count === 0)
        return { status: "not-applicable", reason: "No phone inputs in scope" };
      return done3(result.findings);
    }
  },
  {
    id: "UI-046",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed specimen replaces the select with a radio group, so it contains no select element; the rule has nothing to measure there and the probe correctly reports not-applicable instead of pass."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const selects = Array.from(root.querySelectorAll("select:not([multiple])")).filter((select) => select.size <= 1 && select.checkVisibility());
        const findings = [];
        for (const select of selects) {
          const options = Array.from(select.options);
          const real = options.filter((option, index) => {
            if (option.getAttribute("value") === "" || option.value === "")
              return false;
            if (index === 0 && (option.disabled || option.hidden || /^\s*(select|choose|pick|please|--)|…\s*$|\.\.\.\s*$/i.test(option.text)))
              return false;
            return true;
          });
          if (real.length >= 2 && real.length <= 4) {
            findings.push({
              message: `${real.length} non-placeholder options (limit: 5 or more, otherwise use radio buttons)`,
              element: `select${select.id ? `#${select.id}` : select.name ? `[name=${select.name}]` : ""}`
            });
          }
        }
        return { findings, count: selects.length };
      });
      if (result.count === 0)
        return {
          status: "not-applicable",
          reason: "No single-select elements in scope"
        };
      return done3(result.findings);
    }
  },
  {
    id: "UI-047",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The fixed specimen's rule list is static markup that never updates when a character is typed, so the type-and-compare half of the check cannot pass on it."
    },
    async run({ page, scope }) {
      const passwords = scope.locator("input[type=password]");
      const count = await passwords.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No password field in scope"
        };
      const findings = [];
      let checked = 0;
      for (let index = 0;index < Math.min(count, 4); index += 1) {
        const field = passwords.nth(index);
        if (!await field.isVisible())
          continue;
        const snapshotScript = (element) => {
          const input = element;
          const labelText = Array.from(input.labels ?? []).map((label) => label.textContent ?? "").join(" ");
          const confirmLike = /confirm|repeat|re-?enter|retype|verify|again/i.test(`${labelText} ${input.getAttribute("aria-label") ?? ""} ${input.name}`);
          const formText = Array.from(input.form?.querySelectorAll("button, input[type=submit], h1, h2, legend") ?? []).map((node) => node.value || node.textContent).join(" ");
          const signUp = !confirmLike && (input.autocomplete === "new-password" || input.autocomplete !== "current-password" && (/\b(new|create|choose|set)\b/i.test(labelText) || /sign.?up|register|create (your |an? )?account|join\b/i.test(formText)));
          const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
          let hints = ids.map((id) => document.getElementById(id)).filter((node) => !!node);
          let anchor = input;
          for (let depth = 0;hints.length === 0 && depth < 3 && anchor; depth += 1) {
            let next = anchor.nextElementSibling;
            while (next) {
              if (!next.matches("button, label, input, select, textarea") && !next.querySelector("input, select, textarea, button") && next.checkVisibility() && (next.textContent ?? "").trim().length > 0)
                hints.push(next);
              next = next.nextElementSibling;
            }
            anchor = anchor.parentElement;
            if (anchor?.matches("form, body"))
              break;
          }
          hints = hints.filter((node) => node.checkVisibility() && (node.textContent ?? "").trim().length > 0);
          const state = hints.map((node) => [node, ...Array.from(node.querySelectorAll("*"))].map((child) => `${child.className}|${getComputedStyle(child).color}|${child.getAttribute("aria-invalid")}|${child.getAttribute("data-state")}`).join(";") + "#" + (node.textContent ?? "").replace(/\s+/g, " ").trim()).join("||");
          return {
            signUp,
            text: hints.map((node) => (node.textContent ?? "").trim()).join(" "),
            state
          };
        };
        const before = await field.evaluate(snapshotScript);
        if (!before.signUp)
          continue;
        checked += 1;
        if (before.text.length === 0) {
          findings.push({
            message: "no visible password rules at 0 keystrokes (aria-describedby target or adjacent hint empty or hidden)",
            element: `input[type=password]#${index}`
          });
          continue;
        }
        if (!/\d+|\b(four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)\b/i.test(before.text)) {
          findings.push({
            message: `rule text "${before.text.slice(0, 80)}" states no minimum length number`,
            element: `input[type=password]#${index}`
          });
        }
        await field.focus();
        await page.keyboard.press("End");
        await page.keyboard.type("a");
        const afterOne = await field.evaluate(snapshotScript);
        let changedAfter = afterOne.state !== before.state;
        const extra = "A1!Aa1!Aa1!Aa";
        if (!changedAfter) {
          await page.keyboard.type(extra);
          const afterMore = await field.evaluate(snapshotScript);
          changedAfter = afterMore.state !== before.state;
          for (let i = 0;i < extra.length; i += 1)
            await page.keyboard.press("Backspace");
        }
        await page.keyboard.press("Backspace");
        if (!changedAfter) {
          findings.push({
            message: "rule content and state unchanged after the first typed character and after a 14-character mixed entry",
            element: `input[type=password]#${index}`
          });
        }
      }
      if (checked === 0)
        return {
          status: "not-applicable",
          reason: "No sign-up (new password) field in scope"
        };
      return done3(findings);
    }
  },
  {
    id: "UI-049",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const controls = scope.locator("input[type=checkbox], input[type=radio]");
      const count = await controls.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox or radio in scope"
        };
      const findings = [];
      let tested = 0;
      let clicks = 0;
      for (let index = 0;index < Math.min(count, 12); index += 1) {
        const control = controls.nth(index);
        const info = await control.evaluate((element) => {
          const input = element;
          const label = input.labels?.[0] ?? null;
          input.scrollIntoView({
            block: "center",
            inline: "center",
            behavior: "instant"
          });
          const rect = label?.getBoundingClientRect();
          const own = input.getBoundingClientRect();
          const hit = (x, y) => {
            const top = document.elementFromPoint(x, y);
            return !!top && !!label && (label.contains(top) || top === input) && !top.closest("a[href], button, select, textarea");
          };
          let textPoint = null;
          if (label) {
            const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode();node; node = walker.nextNode()) {
              if (!(node.textContent ?? "").trim())
                continue;
              if (node.parentElement?.closest("a[href], button"))
                continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              const box = range.getBoundingClientRect();
              if (box.width > 0 && box.height > 0) {
                textPoint = {
                  x: box.x + box.width / 2,
                  y: box.y + box.height / 2
                };
                break;
              }
            }
          }
          const union = rect && own.width > 0 && own.height > 0 ? {
            x: Math.min(rect.x, own.x),
            y: Math.min(rect.y, own.y),
            width: Math.max(rect.right, own.right) - Math.min(rect.x, own.x),
            height: Math.max(rect.bottom, own.bottom) - Math.min(rect.y, own.y)
          } : rect ? {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height
          } : null;
          const edge = rect ? { x: rect.x + 2, y: rect.y + rect.height / 2 } : null;
          const center = rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
          const points = [
            { where: "label text", point: textPoint ?? center },
            { where: "2px inside the label edge", point: edge }
          ].flatMap(({ where, point }) => point && hit(point.x, point.y) ? [{ where, ...point }] : []);
          return {
            hasLabel: !!label,
            visible: !input.disabled && (own.width > 0 && own.height > 0 || !!rect && rect.width > 0 && rect.height > 0),
            rect: union,
            points,
            type: input.type,
            checked: input.checked,
            name: input.name || input.id || input.type
          };
        });
        if (!info.visible)
          continue;
        tested += 1;
        if (!info.hasLabel || !info.rect) {
          findings.push({
            message: "no associated label, so clicking the text cannot toggle the control",
            element: info.name
          });
          continue;
        }
        if (info.rect.width < 24 || info.rect.height < 24) {
          findings.push({
            message: `label box ${Math.round(info.rect.width)}x${Math.round(info.rect.height)} < 24x24 CSS px`,
            element: info.name
          });
        }
        const readChecked = () => control.evaluate((element) => element.checked);
        for (const point of info.points) {
          const before = await readChecked();
          clicks += 1;
          await page.mouse.click(point.x, point.y);
          const after = await readChecked();
          const expected = info.type === "radio" ? true : !before;
          if (after !== expected) {
            findings.push({
              message: `clicking ${point.where} left checked=${after}, expected ${expected}`,
              element: info.name
            });
          }
        }
        if (info.type === "checkbox" && await readChecked() !== info.checked)
          await control.evaluate((element, original) => element.checked = original, info.checked);
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No visible checkbox or radio in scope"
        };
      if (clicks === 0 && findings.length === 0)
        return {
          status: "not-verified",
          reason: "Every label click point was covered by another element or a link, so no click could be made"
        };
      return done3(findings);
    }
  },
  {
    id: "UI-050",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const inputs = scope.locator("input");
      const emailIndices = await inputs.evaluateAll((elements) => elements.flatMap((element, position) => {
        const input = element;
        const hints = [
          input.name,
          input.id,
          input.placeholder,
          input.getAttribute("aria-label"),
          ...Array.from(input.labels ?? []).map((label) => label.textContent)
        ].join(" ");
        const typesText = ["email", "text", "search", ""].includes(input.getAttribute("type") ?? "");
        const isEmail = typesText && !input.readOnly && !input.disabled && (input.type === "email" || input.autocomplete === "email" || /e-?mail/i.test(hints));
        return isEmail && input.checkVisibility() ? [position] : [];
      }));
      const count = emailIndices.length;
      const fields = {
        nth: (index) => inputs.nth(emailIndices[index] ?? 0)
      };
      if (count === 0)
        return { status: "not-applicable", reason: "No email field in scope" };
      const findings = [];
      for (let index = 0;index < Math.min(count, 3); index += 1) {
        const field = fields.nth(index);
        const readError = () => field.evaluate((element) => {
          const input = element;
          const errorWords = /invalid|\bvalid\b|must|error|required|incorrect|not a|isn't|doesn't|can't|cannot|missing/i;
          const errorNames = /err|invalid|danger/i;
          const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
          const near = new Set(ids.map((id) => document.getElementById(id)).filter((node) => !!node));
          for (const sibling of Array.from(input.parentElement?.children ?? [])) {
            if (sibling !== input && !sibling.matches("label, input, button"))
              near.add(sibling);
          }
          for (const alert of Array.from((input.closest("form") ?? input.parentElement ?? document.body).querySelectorAll('[role="alert"]')))
            near.add(alert);
          const shown = Array.from(near).filter((node) => node.checkVisibility() && (node.textContent ?? "").trim().length > 0 && (errorWords.test(node.textContent ?? "") || node.matches('[role="alert"]') || errorNames.test(`${node.className} ${node.id}`)));
          return {
            invalid: input.getAttribute("aria-invalid") === "true",
            text: shown.map((node) => (node.textContent ?? "").trim()).join(" | ")
          };
        });
        const name = `email#${index}`;
        await field.focus();
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Delete");
        await page.keyboard.type("a@");
        await settleFrames(page);
        const typing = await readError();
        if (typing.text || typing.invalid) {
          findings.push({
            message: `error shown while still typing (value "a@", no blur): text "${typing.text.slice(0, 60)}", aria-invalid=${typing.invalid}`,
            element: name
          });
        }
        await field.blur();
        await settleFrames(page);
        const blurred = await readError();
        if (!blurred.text && !blurred.invalid) {
          findings.push({
            message: "no error visible after blurring an invalid value",
            element: name
          });
        }
        await field.focus();
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.type("jordan@example.com");
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
        const valid = await readError();
        if (valid.text || valid.invalid) {
          findings.push({
            message: `error still visible after the value became valid: "${valid.text.slice(0, 60)}"`,
            element: name
          });
        }
        await field.blur();
      }
      return done3(findings);
    }
  }
];

// src/probes/categories/i18n.ts
var asResult2 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
async function withContext(page, options, work) {
  const browser = page.context().browser();
  if (!browser)
    return null;
  const storageState = await page.context().storageState().catch(() => {
    return;
  });
  const context = await browser.newContext({
    ...options,
    storageState,
    viewport: page.viewportSize() ?? { width: 1280, height: 900 }
  });
  try {
    const localized = await context.newPage();
    await localized.goto(page.url(), { waitUntil: "load" });
    await localized.waitForTimeout(400);
    return await work(localized);
  } finally {
    await context.close();
  }
}
var pageLocale = (page) => page.evaluate(() => {
  const declared = document.documentElement.lang;
  try {
    return declared ? Intl.getCanonicalLocales(declared)[0] || "en-US" : "en-US";
  } catch {
    return "en-US";
  }
});
var tabsGrowProbe = {
  id: "UI-131",
  tier: "dom",
  calibration: {
    representable: false,
    reason: "The specimen tabs are plain spans with no role=tab, so there is nothing for a [role=tab] check to select."
  },
  async run({ page, scope, mode }) {
    if (await scope.locator('[role="tab"]').count() === 0) {
      return {
        status: "not-applicable",
        reason: "No [role=tab] elements in scope."
      };
    }
    const previous = mode === "page" ? page.viewportSize() : null;
    if (mode === "page") {
      await page.setViewportSize({
        width: 320,
        height: previous?.height ?? 800
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
    }
    try {
      const findings = await scope.evaluate((root) => {
        const tabs = Array.from(root.querySelectorAll('[role="tab"]')).filter((tab) => {
          const box = tab.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        const restore = [];
        for (const tab of tabs) {
          const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode();node; node = walker.nextNode()) {
            const text = node;
            const original = text.data;
            const trimmed = original.trim();
            if (!trimmed)
              continue;
            const extra = Math.ceil(trimmed.length * 0.4);
            text.data = original.replace(trimmed, trimmed + trimmed.repeat(2).slice(0, extra));
            restore.push(() => {
              text.data = original;
            });
          }
        }
        const problems = [];
        const name = (tab) => (tab.textContent ?? "").trim().slice(0, 20);
        try {
          for (const tab of tabs) {
            if (tab.scrollWidth > tab.clientWidth + 1) {
              problems.push({
                message: `tab scrollWidth ${tab.scrollWidth} > clientWidth ${tab.clientWidth} + 1 with a label 40% longer`,
                element: `[role=tab] "${name(tab)}"`
              });
            }
          }
          for (let a = 0;a < tabs.length; a += 1) {
            for (let b = a + 1;b < tabs.length; b += 1) {
              const left = tabs[a];
              const right = tabs[b];
              if (!left || !right)
                continue;
              if (left.closest('[role="tablist"]') !== right.closest('[role="tablist"]'))
                continue;
              const first = left.getBoundingClientRect();
              const second = right.getBoundingClientRect();
              const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
              const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
              if (width > 0.5 && height > 0.5) {
                problems.push({
                  message: `tab rects overlap by ${Math.round(width)}x${Math.round(height)}px (limit 0) with labels 40% longer`,
                  element: `[role=tab] "${name(left)}" and "${name(right)}"`
                });
              }
            }
          }
        } finally {
          for (const undo of restore)
            undo();
        }
        return problems;
      });
      return asResult2(findings);
    } finally {
      if (previous)
        await page.setViewportSize(previous);
    }
  }
};
var lastNameProbe = {
  id: "UI-134",
  tier: "dom",
  calibration: {
    representable: false,
    reason: "The specimen draws its fields as styled divs, not input elements, so there is no required or aria-required state to read."
  },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const pattern = /last[\s_-]?name|surname|family[\s_-]?name/i;
      const findings = [];
      let examined = 0;
      for (const field of root.querySelectorAll("input, select, textarea")) {
        if (["hidden", "submit", "button", "checkbox", "radio"].includes(field.type))
          continue;
        const autocomplete = field.getAttribute("autocomplete") ?? "";
        if (/\b(shipping|billing)\b/i.test(autocomplete))
          continue;
        const labelled = (field.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "");
        const labels = Array.from(field.labels ?? []).map((label) => label.textContent ?? "");
        const described = [
          field.name,
          field.id,
          autocomplete,
          field.getAttribute("aria-label") ?? "",
          field.placeholder ?? "",
          ...labels,
          ...labelled
        ].join(" ");
        const matches = pattern.test(described) || /\bfamily-name\b/.test(autocomplete);
        if (!matches)
          continue;
        examined += 1;
        if (field.required || field.getAttribute("aria-required") === "true") {
          findings.push({
            message: "family-name field is required (limit 0 required family-name fields)",
            element: `${field.tagName.toLowerCase()}${field.name ? `[name=${field.name}]` : ""}`
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No last-name, surname or family-name field in scope."
      };
    }
    return asResult2(outcome.findings);
  }
};
var currencySymbols = {
  "€": "EUR",
  $: "USD",
  "£": "GBP",
  "¥": "JPY",
  "￥": "JPY"
};
var currencyProbe = {
  id: "UI-135",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen is static text, not a page that reacts to the browser locale, and the check must reload under locale de-DE and ja-JP contexts."
  },
  async run({ page }) {
    const findings = [];
    let examined = 0;
    let failure = "";
    for (const locale of ["de-DE", "ja-JP"]) {
      const result = await withContext(page, { locale }, (localized) => localized.evaluate(([activeLocale, symbols]) => {
        const record = symbols;
        const symbolClass = Object.keys(record).map((symbol) => symbol === "$" ? "\\$" : symbol).join("");
        const number = "\\d[\\d.,\\u00a0\\u202f ]*\\d|\\d";
        const pattern = new RegExp(`(?:[${symbolClass}][ \\u00a0\\u202f]?(?:${number})(?![\\p{L}\\d]|[.,]\\d))|(?:(?:${number})[ \\u00a0\\u202f]?(?:[${symbolClass}]|EUR|USD|GBP|JPY))`, "gu");
        const normalize = (text) => text.replace(/[  ]/g, " ").replace(/￥/g, "¥").replace(/\s+/g, " ").trim();
        const out = [];
        const text = document.body.innerText;
        for (const match of text.match(pattern)?.slice(0, 20) ?? []) {
          const symbol = Object.keys(record).find((candidate) => match.includes(candidate));
          const code = symbol ? record[symbol] : /EUR|USD|GBP|JPY/.exec(match)?.[0];
          const digits = /\d[\d.,   ]*\d|\d/.exec(match)?.[0].replace(/[   ]/g, "");
          if (!code || !digits)
            continue;
          const lastSeparator = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
          const decimals = lastSeparator >= 0 ? digits.length - lastSeparator - 1 : 0;
          const hasDecimal = decimals >= 1 && decimals <= 2;
          const value = hasDecimal ? Number(`${digits.slice(0, lastSeparator).replace(/[.,]/g, "")}.${digits.slice(lastSeparator + 1)}`) : Number(digits.replace(/[.,]/g, ""));
          if (Number.isNaN(value))
            continue;
          const expected = [
            new Intl.NumberFormat(activeLocale, {
              style: "currency",
              currency: code
            }).format(value)
          ];
          if (Number.isInteger(value)) {
            expected.push(new Intl.NumberFormat(activeLocale, {
              style: "currency",
              currency: code,
              maximumFractionDigits: 0
            }).format(value));
          }
          out.push({
            shown: normalize(match),
            expected: expected.map(normalize)
          });
        }
        return out;
      }, [locale, currencySymbols])).catch((error) => {
        failure = String(error).split(`
`)[0] ?? "";
        return;
      });
      if (result === null || result === undefined) {
        return {
          status: "not-verified",
          reason: `The ${locale} check could not run on ${page.url()}: ${failure || "no browser handle to open a second context"}.`
        };
      }
      examined += result.length;
      for (const entry of result) {
        if (!entry.expected.includes(entry.shown)) {
          findings.push({
            message: `under ${locale} the price reads "${entry.shown}", Intl.NumberFormat gives "${entry.expected[0]}"`
          });
        }
      }
    }
    if (examined === 0) {
      return {
        status: "not-applicable",
        reason: "No currency amount found on the page."
      };
    }
    return asResult2(findings);
  }
};
var sampleAddresses = [
  {
    country: "GB",
    names: ["GB", "UK", "United Kingdom"],
    postcode: "SW1A 1AA",
    city: "London",
    region: ""
  },
  {
    country: "JP",
    names: ["JP", "Japan"],
    postcode: "100-0001",
    city: "Chiyoda",
    region: "Tokyo"
  },
  {
    country: "DE",
    names: ["DE", "Germany", "Deutschland"],
    postcode: "10115",
    city: "Berlin",
    region: ""
  }
];
var addressProbe = {
  id: "UI-137",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen shows a static before and after of the fields without a country selector or a form to submit, so the per-country sequence cannot run."
  },
  async run({ page, scope }) {
    const select = scope.locator('select[name*="country" i], select[id*="country" i], select[autocomplete*="country" i]').first();
    if (await select.count() === 0) {
      return {
        status: "not-applicable",
        reason: "No country select in scope."
      };
    }
    const findings = [];
    for (const sample of sampleAddresses) {
      let selected = false;
      for (const candidate of sample.names) {
        selected = await select.selectOption(candidate, { timeout: 500 }).then((chosen) => chosen.length > 0).catch(() => false);
        if (!selected) {
          selected = await select.selectOption({ label: candidate }, { timeout: 500 }).then((chosen) => chosen.length > 0).catch(() => false);
        }
        if (selected)
          break;
      }
      if (!selected) {
        findings.push({
          message: `country ${sample.country} is not offered in the country select`
        });
        continue;
      }
      await page.waitForTimeout(250);
      const outcome = await select.evaluate(async (node, data) => {
        const form = node.closest("form");
        if (!form)
          return { noForm: true, problems: [] };
        const problems = [];
        const enter = (field, value) => {
          field.focus();
          const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
          field.blur();
        };
        const touched = [];
        for (const field of Array.from(form.querySelectorAll("input, select"))) {
          if (field === node || field.disabled || field.type === "hidden")
            continue;
          if (["checkbox", "radio", "submit", "button"].includes(field.type))
            continue;
          const box = field.getBoundingClientRect();
          if (box.width === 0 || box.height === 0)
            continue;
          const label = `${field.name} ${field.id} ${field.getAttribute("autocomplete") ?? ""} ${field.getAttribute("aria-label") ?? ""} ${field.placeholder ?? ""} ${Array.from(field.labels ?? []).map((l) => l.textContent).join(" ")}`;
          const requiredNow = field.required || field.getAttribute("aria-required") === "true";
          if (/e-?mail|phone|tel|mobile|password|company|organi[sz]ation|country/i.test(label))
            continue;
          if (/post(al)?[\s_-]?code|zip/i.test(label)) {
            if (/\bzip\b/i.test(label) && !/post(al)?[\s_-]?code/i.test(label) && data.country !== "JP" && requiredNow)
              problems.push(`a required field labelled ZIP is shown for ${data.country}`);
            if (field.tagName === "INPUT") {
              enter(field, data.postcode);
              touched.push({ role: "postcode", field });
            }
          } else if (/\b(state|province|prefecture|region|county)\b/i.test(label)) {
            if (data.region) {
              if (field instanceof HTMLSelectElement) {
                const option = Array.from(field.options).find((candidate, index) => index > 0 && candidate.value !== "");
                if (option)
                  enter(field, option.value);
              } else
                enter(field, data.region);
              touched.push({ role: "region", field });
            } else if (requiredNow) {
              problems.push(`a state or region field is required for ${data.country}`);
            }
          } else if (/city|town|locality/i.test(label)) {
            if (field.tagName === "INPUT") {
              enter(field, data.city);
              touched.push({ role: "city", field });
            }
          } else if (/street|address|line[\s_-]*[12]/i.test(label)) {
            if (field.tagName === "INPUT") {
              enter(field, "1 Example Street");
              touched.push({ role: "street", field });
            }
          } else if (/name/i.test(label) && field.tagName === "INPUT") {
            enter(field, "Test Person");
          }
        }
        for (const { role, field } of touched) {
          if (!field.checkValidity()) {
            problems.push(`the ${role} field rejects its ${data.country} sample (${field.validationMessage || "invalid"})`);
          }
          if (field.getAttribute("aria-invalid") === "true") {
            problems.push(`the ${role} field is marked aria-invalid for its ${data.country} sample`);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
        const aboutAddress = /zip|postal|post ?code|state|province|prefecture|region|county|city|address/i;
        for (const element of Array.from(form.querySelectorAll('[role="alert"], [class*="error" i], [aria-live]'))) {
          const box = element.getBoundingClientRect();
          const text = (element.textContent ?? "").trim();
          if (box.width > 0 && box.height > 0 && text && aboutAddress.test(text))
            problems.push(`a validation message is visible: "${text.slice(0, 60)}"`);
        }
        return { noForm: false, problems };
      }, sample);
      if (outcome.noForm) {
        return {
          status: "not-verified",
          reason: "The country select is not inside a form element, so its fields cannot be found and validated."
        };
      }
      for (const problem of outcome.problems)
        findings.push({
          message: `${sample.country}: ${problem} (limit: valid with no US-only fields or messages)`
        });
    }
    return asResult2(findings);
  }
};
var timeZoneProbe = {
  id: "UI-139",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen is a fixed string with no machine-readable instant and no browser time zone to change; the check needs a context with timezoneId Asia/Tokyo."
  },
  async run({ page }) {
    let failure = "";
    const locale = await pageLocale(page);
    const result = await withContext(page, { locale, timezoneId: "Asia/Tokyo" }, (localized) => localized.evaluate((activeLocale) => {
      const out = [];
      let examined = 0;
      for (const element of Array.from(document.querySelectorAll("time[datetime]")).slice(0, 20)) {
        const raw = element.getAttribute("datetime") ?? "";
        if (!/T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(raw))
          continue;
        const instant = new Date(raw);
        if (Number.isNaN(instant.getTime()))
          continue;
        const shown = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!/\d{1,2}\s?[:.h時]\s?\d{2}|\b[ap]\.?m\b/i.test(shown))
          continue;
        examined += 1;
        const parts = (hourCycle, style) => new Intl.DateTimeFormat(activeLocale, {
          timeZone: "Asia/Tokyo",
          hour: "numeric",
          minute: "2-digit",
          hourCycle,
          timeZoneName: style
        }).formatToParts(instant);
        const pick = (list, type) => list.find((entry) => entry.type === type)?.value ?? "";
        const short12 = parts("h12", "short");
        const short23 = parts("h23", "short");
        const minute = pick(short23, "minute");
        const hours = [
          ...new Set([pick(short12, "hour"), pick(short23, "hour")].map((hour) => hour.replace(/^0+(?=\d)/, "")))
        ];
        const shortName = pick(short23, "timeZoneName");
        const longName = pick(parts("h23", "long"), "timeZoneName");
        const hasTime = hours.some((hour) => new RegExp(`(?<!\\d)0?${hour}\\s?[:.h時]\\s?${minute}(?!\\d)`, "i").test(shown));
        const hasZone = shown.includes(shortName) || shown.includes(longName) || /\b(UTC|GMT|JST)\b|Tokyo|Japan|日本/.test(shown);
        if (!hasTime || !hasZone) {
          out.push({
            shown,
            wanted: `the Tokyo time (${hours.join(" or ")}:${minute}) and a zone name such as "${shortName}" or "${longName}"`
          });
        }
      }
      return { problems: out, examined };
    }, locale)).catch((error) => {
      failure = String(error).split(`
`)[0] ?? "";
      return;
    });
    if (result === null || result === undefined) {
      return {
        status: "not-verified",
        reason: `The Asia/Tokyo check could not run on ${page.url()}: ${failure || "no browser handle to open a second context"}.`
      };
    }
    if (result.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No <time datetime> element that shows a time of day."
      };
    }
    return asResult2(result.problems.map((problem) => ({
      message: `with timezoneId Asia/Tokyo the text "${problem.shown}" lacks ${problem.wanted}`
    })));
  }
};
var collationProbe = {
  id: "UI-140",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const locale = document.documentElement.lang || "en";
      let collator;
      try {
        collator = new Intl.Collator(locale);
      } catch {
        collator = new Intl.Collator("en");
      }
      const findings = [];
      let examined = 0;
      const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
      const groups = [];
      for (const list of root.querySelectorAll('ol, ul, [role="list"], [role="listbox"]')) {
        groups.push({
          items: Array.from(list.children).map((item) => clean(item.textContent)),
          element: list.tagName.toLowerCase()
        });
      }
      for (const select of root.querySelectorAll("select")) {
        groups.push({
          items: Array.from(select.options).filter((option) => option.value !== "" && !option.disabled && !option.hidden).map((option) => clean(option.textContent)),
          element: "select"
        });
      }
      for (const table of root.querySelectorAll("table")) {
        if (table.querySelector("[colspan], [rowspan]"))
          continue;
        const rows = Array.from(table.rows).filter((row) => row.querySelector("td") && !row.closest("tfoot"));
        const columns = Math.max(0, ...rows.map((row) => row.cells.length));
        for (let column = 0;column < columns; column += 1) {
          groups.push({
            items: rows.map((row) => clean(row.cells[column]?.textContent ?? "")),
            element: "table column"
          });
        }
      }
      for (const group of groups) {
        const items = group.items.filter(Boolean);
        if (items.length < 3 || items.some((item) => item.length > 40))
          continue;
        if (!items.some((item) => /[^\u0000-\u007f]/.test(item) && /\p{L}/u.test(item)))
          continue;
        const codeUnit = items.slice().sort();
        const collated = items.slice().sort(collator.compare);
        const current = items.join("|");
        if (current !== codeUnit.join("|") && current !== collated.join("|"))
          continue;
        examined += 1;
        if (current !== collated.join("|")) {
          findings.push({
            message: `rendered order ${items.join(", ")} differs from Intl.Collator(${locale}) order ${collated.join(", ")}`,
            element: group.element
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No alphabetically ordered list with accented entries in scope."
      };
    }
    return asResult2(outcome.findings);
  }
};
var guarded2 = (probe) => ({
  ...probe,
  async run(context) {
    try {
      return await probe.run(context);
    } catch (error) {
      const reason = String(error).split(`
`)[0] ?? "unknown error";
      return {
        status: "not-verified",
        reason: `${probe.id} could not finish: ${reason}`
      };
    }
  }
});
var probes13 = [
  tabsGrowProbe,
  lastNameProbe,
  currencyProbe,
  addressProbe,
  timeZoneProbe,
  collationProbe
].map(guarded2);

// src/probes/categories/layers.ts
function verdict8(findings, seen, noun) {
  if (findings.length > 0) {
    return { status: "fail", findings };
  }
  return seen === 0 ? { status: "not-applicable", reason: `No ${noun} in scope.` } : { status: "pass" };
}
var probes14 = [
  {
    id: "UI-224",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings = [];
        const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
        const opened = [];
        for (const trigger of root.querySelectorAll("[aria-haspopup]:not([aria-haspopup=false]):not([aria-haspopup=dialog])")) {
          if (trigger.getAttribute("aria-expanded") === "true")
            continue;
          trigger.click();
          opened.push(trigger);
        }
        if (opened.length > 0)
          await settle();
        const visible = (element) => element.checkVisibility?.({
          checkVisibilityCSS: true
        }) ?? true;
        const menus = new Set;
        for (const menu of root.querySelectorAll("[role=menu], [role=listbox], [popover]")) {
          if (visible(menu))
            menus.add(menu);
        }
        for (const element of root.querySelectorAll("*")) {
          const position = getComputedStyle(element).position;
          if (position !== "absolute" && position !== "fixed")
            continue;
          if (!visible(element))
            continue;
          const children = [...element.children].filter((child) => (child.textContent ?? "").trim() !== "");
          if (children.length >= 2 && children.every((child) => child.tagName === children[0]?.tagName) && children.every((child) => (child.textContent ?? "").trim().length < 40)) {
            menus.add(element);
          }
        }
        let seen = 0;
        for (const menu of menus) {
          const items = [
            ...menu.querySelectorAll("[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]")
          ];
          const targets = items.length > 0 ? items : [...menu.children];
          for (const item of targets) {
            const rect = item.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0)
              continue;
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
              continue;
            let clipped = false;
            for (let ancestor = item.parentElement;ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
              const ancestorStyle = getComputedStyle(ancestor);
              if (ancestorStyle.overflowX === "visible" && ancestorStyle.overflowY === "visible")
                continue;
              const box = ancestor.getBoundingClientRect();
              if (x < box.left || x > box.right || y < box.top || y > box.bottom) {
                clipped = true;
                break;
              }
            }
            if (clipped)
              continue;
            seen++;
            const hit = document.elementFromPoint(x, y);
            if (!hit || !menu.contains(hit)) {
              const name = hit ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}` : "nothing";
              findings.push({
                message: `menu item "${(item.textContent ?? "").trim().slice(0, 30)}" center (${Math.round(x)}, ${Math.round(y)}) hit-tests to ${name}, not the menu`,
                element: item.tagName.toLowerCase()
              });
            }
          }
        }
        for (const trigger of opened) {
          if (trigger.getAttribute("aria-expanded") === "true")
            trigger.click();
        }
        return { findings, seen };
      });
      await page.keyboard.press("Escape");
      return verdict8(out.findings, out.seen, "open menu or dropdown");
    }
  },
  {
    id: "UI-225",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed control replaces the position:fixed widget with a position:absolute one, so it contains no fixed element and the probe correctly returns not-applicable there instead of pass."
    },
    async run({ page, scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        const fixed = [];
        for (const element of root.querySelectorAll("*")) {
          if (getComputedStyle(element).position !== "fixed")
            continue;
          const rect = element.getBoundingClientRect();
          fixed.push({ element, top: rect.top, left: rect.left });
          const bad = [];
          for (let ancestor = element.parentElement;ancestor; ancestor = ancestor.parentElement) {
            const style = getComputedStyle(ancestor);
            const reasons = [];
            if (style.transform !== "none")
              reasons.push(`transform ${style.transform.slice(0, 24)}`);
            if (style.filter !== "none")
              reasons.push(`filter ${style.filter}`);
            if (style.backdropFilter && style.backdropFilter !== "none")
              reasons.push(`backdrop-filter ${style.backdropFilter}`);
            if (style.perspective !== "none")
              reasons.push(`perspective ${style.perspective}`);
            if (/paint|layout|strict|content/.test(style.contain))
              reasons.push(`contain ${style.contain}`);
            if (/transform|filter|perspective/.test(style.willChange))
              reasons.push(`will-change ${style.willChange}`);
            if (reasons.length > 0) {
              bad.push(`<${ancestor.tagName.toLowerCase()}> ${reasons.join(", ")}`);
            }
          }
          if (bad.length > 0) {
            findings.push({
              message: `position:fixed element sits under an ancestor that becomes its containing block: ${bad.join("; ")}`,
              element: element.tagName.toLowerCase()
            });
          }
        }
        return {
          findings,
          seen: fixed.length,
          positions: fixed.map(({ top, left }) => ({ top, left }))
        };
      });
      if (out.seen > 0) {
        const range = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        if (range > 100) {
          const original = await page.evaluate(() => scrollY);
          try {
            await page.evaluate(() => scrollTo({ top: 600, behavior: "instant" }));
            const after = await scope.evaluate((root) => [...root.querySelectorAll("*")].filter((element) => getComputedStyle(element).position === "fixed").map((element) => {
              const rect = element.getBoundingClientRect();
              return { top: rect.top, left: rect.left };
            }));
            const scrolled = await page.evaluate(() => scrollY);
            after.forEach((position, index) => {
              const before = out.positions[index];
              if (!before)
                return;
              const dy = Math.abs(position.top - before.top);
              const dx = Math.abs(position.left - before.left);
              if (dy > 1 || dx > 1) {
                out.findings.push({
                  message: `fixed element moved ${dy.toFixed(1)}px vertically and ${dx.toFixed(1)}px horizontally after scrolling to ${scrolled}px, limit 1px`,
                  element: "position:fixed"
                });
              }
            });
          } finally {
            await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), original);
          }
        }
      }
      return verdict8(out.findings, out.seen, "position:fixed element");
    }
  },
  {
    id: "UI-226",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The check needs classic scrollbars that take layout space (Chromium launched without --hide-scrollbars) and a whole page that changes between non-scrolling and scrolling; the specimen fakes the bar with a padding difference on two boxes, and the harness runs headless with hidden scrollbars."
    },
    async run({ page }) {
      const out = await page.evaluate(async () => {
        const root = document.documentElement;
        const gutter = getComputedStyle(root).scrollbarGutter;
        const main = document.querySelector("main, [role=main]") ?? [...document.body.children].filter((child) => child instanceof HTMLElement).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0] ?? null;
        if (!main)
          return { kind: "none" };
        const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
        const viewportOverflow = getComputedStyle(root).overflowY !== "visible" ? getComputedStyle(root).overflowY : getComputedStyle(document.body).overflowY;
        if (viewportOverflow === "scroll") {
          return { kind: "reserved", gutter };
        }
        const previous = root.style.getPropertyValue("overflow-y");
        const previousPriority = root.style.getPropertyPriority("overflow-y");
        const measure = () => {
          const rect = main.getBoundingClientRect();
          return {
            clientWidth: root.clientWidth,
            left: rect.left,
            width: rect.width
          };
        };
        try {
          root.style.setProperty("overflow-y", "hidden", "important");
          await frame();
          const quiet = measure();
          root.style.setProperty("overflow-y", "scroll", "important");
          await frame();
          const scrolling = measure();
          const barWidth = innerWidth - root.clientWidth;
          return {
            kind: "measured",
            gutter,
            quiet,
            scrolling,
            barWidth
          };
        } finally {
          if (previous)
            root.style.setProperty("overflow-y", previous, previousPriority);
          else
            root.style.removeProperty("overflow-y");
        }
      });
      if (out.kind === "none") {
        return {
          status: "not-applicable",
          reason: "No main content element found."
        };
      }
      if (out.kind === "reserved" || out.gutter.startsWith("stable"))
        return { status: "pass" };
      if (out.barWidth === 0) {
        return {
          status: "not-verified",
          reason: "Scrollbars take no layout space in this browser (overlay or hidden scrollbars); launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] and args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] to measure the shift."
        };
      }
      const findings = [];
      const deltas = {
        clientWidth: Math.abs(out.scrolling.clientWidth - out.quiet.clientWidth),
        left: Math.abs(out.scrolling.left - out.quiet.left),
        width: Math.abs(out.scrolling.width - out.quiet.width)
      };
      if (deltas.left > 0.5 || deltas.width > 0.5) {
        findings.push({
          message: `main content shifts when the scrollbar appears: left moves ${deltas.left.toFixed(1)}px and width ${deltas.width.toFixed(1)}px (limit 0.5px), clientWidth ${out.quiet.clientWidth} to ${out.scrolling.clientWidth}, scrollbar-gutter is "${out.gutter}"`,
          element: "main"
        });
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-227",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate(async (root) => {
        const findings = [];
        let seen = 0;
        const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
        for (const sticky of root.querySelectorAll("*")) {
          const style = getComputedStyle(sticky);
          if (style.position !== "sticky")
            continue;
          if (!sticky.checkVisibility())
            continue;
          seen++;
          const label = `${sticky.tagName.toLowerCase()}${sticky.id ? `#${sticky.id}` : ""}`;
          const between = [];
          let scroller = null;
          for (let ancestor = sticky.parentElement;ancestor && ancestor !== document.body && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
            const ancestorStyle = getComputedStyle(ancestor);
            const scrolls = /auto|scroll|overlay/.test(ancestorStyle.overflowY) && ancestor.scrollHeight > ancestor.clientHeight + 1;
            if (scrolls) {
              scroller = ancestor;
              break;
            }
            if (!["visible", "clip"].includes(ancestorStyle.overflowX) || !["visible", "clip"].includes(ancestorStyle.overflowY)) {
              between.push(ancestor);
            }
          }
          for (const blocker of between) {
            const blockerStyle = getComputedStyle(blocker);
            findings.push({
              message: `ancestor <${blocker.tagName.toLowerCase()}> has overflow ${blockerStyle.overflowX}/${blockerStyle.overflowY} between the sticky element and its scroller, so it can never stick`,
              element: label
            });
          }
          const topOffset = parseFloat(style.top);
          if (Number.isNaN(topOffset))
            continue;
          const scrollerTop = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop : 0;
          const startScroll = scroller ? scroller.scrollTop : scrollY;
          const maximum = scroller ? scroller.scrollHeight - scroller.clientHeight : document.documentElement.scrollHeight - innerHeight;
          const delta = Math.min(400, maximum - startScroll);
          if (delta < 20)
            continue;
          const beforeTop = sticky.getBoundingClientRect().top;
          if (scroller)
            scroller.scrollTo({
              top: startScroll + delta,
              behavior: "instant"
            });
          else
            scrollTo({ top: startScroll + delta, behavior: "instant" });
          await frame();
          const rect = sticky.getBoundingClientRect();
          const moved = scroller ? scroller.scrollTop - startScroll : scrollY - startScroll;
          const expected = scrollerTop + topOffset;
          const parentBottom = sticky.parentElement?.getBoundingClientRect().bottom ?? Infinity;
          const canStick = beforeTop - moved < expected && parentBottom - rect.height >= expected - 1;
          if (canStick && Math.abs(rect.top - expected) > 1) {
            findings.push({
              message: `after scrolling ${moved}px the sticky element is at top ${rect.top.toFixed(1)}, expected ${expected.toFixed(1)} (limit 1px)`,
              element: label
            });
          }
          if (scroller)
            scroller.scrollTo({ top: startScroll, behavior: "instant" });
          else
            scrollTo({ top: startScroll, behavior: "instant" });
        }
        return { findings, seen };
      });
      return verdict8(out.findings, out.seen, "position:sticky element");
    }
  },
  {
    id: "UI-228",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen fakes the page jump with two static boxes, one given extra left padding, and has no real modal trigger, body scroll lock or classic scrollbar (the harness hides scrollbars)."
    },
    async run({ page, scope }) {
      const marked = await scope.evaluate((root) => {
        const triggers = [];
        for (const candidate of root.querySelectorAll("[aria-haspopup=dialog], [aria-controls], [data-modal], [data-open-modal], [commandfor]")) {
          const targetId = candidate.getAttribute("aria-controls") ?? candidate.getAttribute("commandfor");
          const target = targetId ? document.getElementById(targetId) : null;
          const isDialog = candidate.getAttribute("aria-haspopup") === "dialog" || candidate.hasAttribute("data-modal") || candidate.hasAttribute("data-open-modal") || target !== null && target.matches("dialog, [role=dialog], [role=alertdialog], [aria-modal=true]");
          if (isDialog && candidate.checkVisibility())
            triggers.push(candidate);
        }
        triggers.forEach((trigger, index) => trigger.setAttribute("data-loupe-modal", String(index)));
        const root2 = document.documentElement;
        return {
          count: triggers.length,
          scrollable: root2.scrollHeight > innerHeight,
          barWidth: innerWidth - root2.clientWidth
        };
      });
      if (marked.count === 0) {
        return {
          status: "not-applicable",
          reason: "No modal trigger in scope."
        };
      }
      const clear = () => scope.evaluate((root) => root.querySelectorAll("[data-loupe-modal]").forEach((element) => element.removeAttribute("data-loupe-modal")));
      if (!marked.scrollable) {
        await clear();
        return {
          status: "not-applicable",
          reason: "The page does not scroll, so opening a modal cannot remove a scrollbar."
        };
      }
      if (marked.barWidth === 0) {
        await clear();
        return {
          status: "not-verified",
          reason: "Scrollbars take no layout space in this browser (overlay or hidden scrollbars); launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] and args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] to measure the shift."
        };
      }
      const findings = [];
      const read = () => page.evaluate(() => {
        const main = document.querySelector("main, [role=main]") ?? [...document.body.children].find((child) => child instanceof HTMLElement && !child.matches("dialog, [role=dialog], script, style"));
        if (!main)
          return null;
        const rect = main.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      try {
        for (let index = 0;index < Math.min(marked.count, 5); index++) {
          const trigger = page.locator(`[data-loupe-modal="${index}"]`);
          const closed = await read();
          try {
            await trigger.click({ timeout: 1500 });
          } catch {
            continue;
          }
          await page.waitForTimeout(350);
          const open = await read();
          await page.keyboard.press("Escape");
          await page.waitForTimeout(150);
          if (closed !== null && open !== null) {
            const left = Math.abs(open.left - closed.left);
            const right = Math.abs(open.right - closed.right);
            if (left > 0.5 || right > 0.5) {
              findings.push({
                message: `background content moved when the modal opened: left edge ${closed.left.toFixed(1)} to ${open.left.toFixed(1)}, right edge ${closed.right.toFixed(1)} to ${open.right.toFixed(1)} (limit 0.5px)`,
                element: "main"
              });
            }
          }
        }
      } finally {
        await clear();
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-231",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is a text transcript ('Scrolled to item 48, Open, Back, Now at item 1'); it holds no scrollable list, link or navigation to go back through."
    },
    async run({ page, mode }) {
      if (mode === "fixture") {
        return {
          status: "not-applicable",
          reason: "Back navigation is a page-level check; there is no list page in a stage."
        };
      }
      const prepared = await page.evaluate(() => {
        const links = [
          ...document.querySelectorAll("li a[href], article a[href], [role=listitem] a[href]")
        ].filter((anchor) => anchor.origin === location.origin && anchor.target !== "_blank" && anchor.href.split("#")[0] !== location.href.split("#")[0] && !anchor.closest("nav, header, footer, aside") && anchor.checkVisibility());
        const lists = new Map;
        for (const anchor of links) {
          const container = anchor.closest("ul, ol, [role=list]") ?? anchor.closest("article")?.parentElement ?? anchor.parentElement;
          if (!container)
            continue;
          const members = lists.get(container) ?? new Map;
          if (!members.has(anchor.href))
            members.set(anchor.href, anchor);
          lists.set(container, members);
        }
        const distinct = [
          ...[...lists.values()].sort((a, b) => b.size - a.size)[0]?.values() ?? []
        ];
        if (distinct.length < 20 || document.documentElement.scrollHeight < innerHeight * 2) {
          return null;
        }
        const anchor = distinct[Math.min(47, distinct.length - 1)];
        anchor.scrollIntoView({ block: "center", behavior: "instant" });
        anchor.setAttribute("data-loupe-back", "1");
        return { href: anchor.href, scrollY };
      });
      if (!prepared) {
        return {
          status: "not-applicable",
          reason: "No long scrolling list of links on this page."
        };
      }
      const startUrl = page.url();
      try {
        await page.locator("[data-loupe-back]").first().click({ timeout: 2000 });
        await page.waitForURL((url) => url.href !== startUrl, { timeout: 3000 }).catch(() => {
          return;
        });
        if (page.url() === startUrl) {
          return {
            status: "not-verified",
            reason: "Clicking the list item did not navigate."
          };
        }
        await page.goBack({ waitUntil: "load", timeout: 4000 });
        await page.waitForTimeout(600);
        const after = await page.evaluate((href) => {
          const anchor = [
            ...document.querySelectorAll("a[href]")
          ].find((candidate) => candidate.href === href);
          if (!anchor)
            return null;
          const rect = anchor.getBoundingClientRect();
          return {
            intersects: rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth,
            scrollY
          };
        }, prepared.href);
        if (!after) {
          return {
            status: "not-verified",
            reason: "The clicked item is missing after going back."
          };
        }
        const drift = Math.abs(after.scrollY - prepared.scrollY);
        const findings = [];
        if (!after.intersects || drift > 50) {
          findings.push({
            message: `after going back, scrollY is ${Math.round(after.scrollY)} versus ${Math.round(prepared.scrollY)} before (drift ${Math.round(drift)}px, limit 50px) and the clicked item ${after.intersects ? "is" : "is not"} in the viewport`,
            element: "a[href]"
          });
        }
        return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
      } finally {
        await page.evaluate(() => document.querySelector("[data-loupe-back]")?.removeAttribute("data-loupe-back")).catch(() => {
          return;
        });
      }
    }
  },
  {
    id: "UI-232",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's tooltip is a permanently visible span with no role=tooltip and no trigger to hover, so there is no hover state to open; the probe finds tooltips through role=tooltip and aria-describedby."
    },
    async run({ page, scope }) {
      const count = await scope.evaluate((root) => {
        let index = 0;
        for (const tooltip of root.querySelectorAll("[role=tooltip]")) {
          const triggers = tooltip.id ? [
            ...document.querySelectorAll(`[aria-describedby~="${CSS.escape(tooltip.id)}"]`)
          ] : [];
          const trigger = triggers[0];
          if (trigger)
            trigger.setAttribute("data-loupe-tip", String(index));
          tooltip.setAttribute("data-loupe-tipbox", String(index));
          index++;
        }
        return index;
      });
      if (count === 0) {
        return {
          status: "not-applicable",
          reason: "No role=tooltip element in scope."
        };
      }
      const findings = [];
      let measured = 0;
      try {
        for (let index = 0;index < Math.min(count, 10); index++) {
          const trigger = page.locator(`[data-loupe-tip="${index}"]`);
          if (await trigger.count() > 0) {
            await trigger.first().scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {
              return;
            });
            await trigger.first().hover({ timeout: 1500 }).catch(() => {
              return;
            });
            await page.waitForTimeout(250);
          }
          const result = await page.evaluate((i) => {
            const tooltip = document.querySelector(`[data-loupe-tipbox="${i}"]`);
            if (!tooltip || !tooltip.checkVisibility())
              return null;
            const rect = tooltip.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0)
              return null;
            const points = [
              [
                rect.left + rect.width / 2,
                rect.top + rect.height / 2,
                "center"
              ],
              [rect.left + 2, rect.top + 2, "top-left corner"],
              [rect.right - 2, rect.top + 2, "top-right corner"],
              [rect.left + 2, rect.bottom - 2, "bottom-left corner"],
              [rect.right - 2, rect.bottom - 2, "bottom-right corner"]
            ];
            const bad = [];
            let checked = 0;
            for (const [x, y, name] of points) {
              if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
                continue;
              checked++;
              const hit = document.elementFromPoint(x, y);
              if (!hit || !tooltip.contains(hit)) {
                bad.push(`${name} hits ${hit ? hit.tagName.toLowerCase() : "nothing"}`);
              }
            }
            return { bad, checked };
          }, index);
          if (!result)
            continue;
          measured++;
          if (result.bad.length > 0) {
            findings.push({
              message: `tooltip ${index + 1} is covered: ${result.bad.join(", ")}`,
              element: "[role=tooltip]"
            });
          }
        }
      } finally {
        await page.mouse.move(0, 0);
        await scope.evaluate((root) => {
          root.querySelectorAll("[data-loupe-tip]").forEach((element) => element.removeAttribute("data-loupe-tip"));
          root.querySelectorAll("[data-loupe-tipbox]").forEach((element) => element.removeAttribute("data-loupe-tipbox"));
        });
      }
      if (findings.length > 0)
        return { status: "fail", findings };
      return measured === 0 ? {
        status: "not-verified",
        reason: "No tooltip became visible on hover."
      } : { status: "pass" };
    }
  },
  {
    id: "UI-233",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope, mode }) {
      const out = await scope.evaluate((root, pageMode) => {
        const findings = [];
        let seen = 0;
        const scrollsY = (element) => {
          const style = getComputedStyle(element);
          return /auto|scroll|overlay/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
        };
        const scrollsX = (element) => {
          const style = getComputedStyle(element);
          return /auto|scroll|overlay/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1;
        };
        const viewport = document.scrollingElement ?? document.documentElement;
        const rootStyle = getComputedStyle(document.documentElement);
        const viewportStyle = rootStyle.overflowY === "visible" && rootStyle.overflowX === "visible" ? getComputedStyle(document.body) : rootStyle;
        const viewportY = pageMode && viewport.scrollHeight > viewport.clientHeight + 1 && !/hidden|clip/.test(viewportStyle.overflowY);
        const viewportX = pageMode && viewport.scrollWidth > viewport.clientWidth + 1 && !/hidden|clip/.test(viewportStyle.overflowX);
        const nodes = [
          root,
          ...root.querySelectorAll("*")
        ];
        for (const element of nodes) {
          if (element === document.body || element === document.documentElement)
            continue;
          if (element.matches("textarea, input, select"))
            continue;
          for (const axis of ["y", "x"]) {
            const scrolls = axis === "y" ? scrollsY : scrollsX;
            if (!scrolls(element))
              continue;
            if (axis === "x" && element.matches("table, pre, code, [role=table], [role=grid]"))
              continue;
            if (axis === "x" && element.querySelector(":scope > table, :scope > pre, :scope > code") && element.children.length === 1)
              continue;
            seen++;
            let outer = null;
            for (let ancestor = element.parentElement;ancestor; ancestor = ancestor.parentElement) {
              if (ancestor === document.body || ancestor === document.documentElement)
                break;
              if (!pageMode && !root.contains(ancestor) && ancestor !== root)
                break;
              if (scrolls(ancestor)) {
                outer = ancestor;
                break;
              }
            }
            const viewportScrolls = axis === "y" ? viewportY : viewportX;
            if (outer || viewportScrolls) {
              findings.push({
                message: `scrolls ${axis === "y" ? "vertically" : "horizontally"} inside ${outer ? `<${outer.tagName.toLowerCase()}>` : "the page"}, which also scrolls on the same axis`,
                element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`
              });
            }
          }
        }
        return { findings, seen };
      }, mode === "page");
      return verdict8(out.findings, out.seen, "scrollable element");
    }
  }
];

// src/probes/categories/media.ts
var settleLayout = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
async function withViewport(page, sizes, work) {
  const original = page.viewportSize() ?? await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));
  try {
    for (const size of sizes) {
      const resolved = {
        width: size.width,
        height: size.height ?? original.height
      };
      await page.setViewportSize(resolved);
      await settleLayout(page);
      await work(resolved);
    }
  } finally {
    await page.setViewportSize(original);
  }
}
function verdict9(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
var probes15 = [
  {
    id: "UI-141",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen is a painted mock of a video tile, not a real video or audio element, so there is no element to read autoplay, muted or paused from. Chromium's autoplay-policy launch flag also cannot be set from a probe."
    },
    async run({ page, scope }) {
      const count = await scope.locator("video, audio").count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No video or audio elements in scope."
        };
      await page.waitForTimeout(5000);
      const findings = await scope.evaluate((root) => {
        const found = [];
        for (const media of root.querySelectorAll("video, audio")) {
          const autoplays = media.hasAttribute("autoplay") || !media.paused;
          if (autoplays && !media.muted && media.volume > 0) {
            found.push({
              message: `autoplay=${media.hasAttribute("autoplay")} paused=${media.paused} muted=${media.muted} volume=${media.volume}; expected muted or volume 0`,
              element: media.tagName.toLowerCase()
            });
          }
        }
        return found;
      });
      return verdict9(findings);
    }
  },
  {
    id: "UI-144",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws its landscape as inline SVG scaled with a CSS blur, so there is no img element with a naturalWidth to compare against its rendered width, and the stage cannot hold a low-resolution raster file."
    },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const ratio = Math.max(window.devicePixelRatio, 2);
        const candidates = [
          ...root.querySelectorAll("img")
        ].filter((image) => image.complete && image.naturalWidth > 0 && !(image.clientWidth <= 2 && image.clientHeight <= 2) && !/\.svg(\?|#|$)|^data:image\/svg/i.test(image.currentSrc));
        const hasCandidateList = (image) => !!image.getAttribute("srcset") || !!image.closest("picture")?.querySelector("source[srcset]");
        const skipped = window.devicePixelRatio < 2 ? candidates.filter(hasCandidateList).length : 0;
        const images = window.devicePixelRatio < 2 ? candidates.filter((image) => !hasCandidateList(image)) : candidates;
        const findings = [];
        for (const image of images) {
          const needed = image.clientWidth * ratio;
          if (image.clientWidth > 0 && image.naturalWidth < needed) {
            findings.push({
              message: `naturalWidth ${image.naturalWidth} < clientWidth ${image.clientWidth} * devicePixelRatio ${ratio} = ${needed} (${image.currentSrc.slice(0, 80)})`,
              element: "img"
            });
          }
        }
        return {
          checked: images.filter((image) => image.clientWidth > 0).length,
          skipped,
          findings
        };
      });
      if (result.findings.length > 0)
        return { status: "fail", findings: result.findings };
      if (result.checked === 0 && result.skipped > 0)
        return {
          status: "not-verified",
          reason: `${result.skipped} img element(s) choose a srcset candidate for the page's own pixel ratio, which is below 2; they need a context with deviceScaleFactor 2.`
        };
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No loaded, visible raster img elements in scope."
        };
      return { status: "pass" };
    }
  },
  {
    id: "UI-145",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The rule reloads the page with every image request failing and compares card boxes against a baseline; the specimen has no img elements, so a reload cannot change anything the probe could measure."
    },
    async run({ page, scope }) {
      const measure = (keys) => scope.evaluate((root, wanted) => {
        const pathOf = (element) => {
          const parts = [];
          for (let node = element;node && node !== root; node = node.parentElement)
            parts.unshift(node.parentElement ? [...node.parentElement.children].indexOf(node) : 0);
          return parts.join(".");
        };
        const cardOf = (image) => image.closest("li, article, figure, [class*=card i], a") ?? image.parentElement;
        const byKey = new Map;
        if (wanted) {
          for (const key of wanted) {
            let node = root;
            for (const part of key.split(".").filter(Boolean))
              node = node?.children[Number(part)] ?? null;
            if (node instanceof HTMLElement && node !== root)
              byKey.set(key, node);
          }
        } else {
          for (const image of root.querySelectorAll("img")) {
            const card = cardOf(image);
            if (card && card !== root)
              byKey.set(pathOf(card), card);
          }
        }
        const painted = (value) => value !== "rgba(0, 0, 0, 0)" && value !== "transparent";
        const cards = [];
        for (const [key, card] of byKey) {
          const box = card.getBoundingClientRect();
          let broken = 0;
          let bare = 0;
          for (const image of card.querySelectorAll("img")) {
            if (!(image.complete && image.naturalWidth === 0))
              continue;
            broken++;
            const style = getComputedStyle(image);
            const frame = image.parentElement;
            const frameStyle = frame ? getComputedStyle(frame) : null;
            const imageBox = image.getBoundingClientRect();
            const hidden = style.display === "none" || style.visibility === "hidden";
            const sibling = [...frame?.children ?? []].some((other) => other !== image && !other.matches("img") && other.getBoundingClientRect().height > 8 && (other.textContent?.trim() === "" || getComputedStyle(other).backgroundColor !== "rgba(0, 0, 0, 0)" || other.querySelector("svg, img") !== null));
            const framed = !!frame && frame !== card && !!frameStyle && painted(frameStyle.backgroundColor) && frame.getBoundingClientRect().width >= imageBox.width - 1 && frame.getBoundingClientRect().height >= imageBox.height - 1;
            const fallback = style.backgroundImage !== "none" || painted(style.backgroundColor) || framed || hidden && sibling;
            if (!fallback)
              bare++;
          }
          cards.push({
            key,
            width: box.width,
            height: box.height,
            broken,
            bare
          });
        }
        return cards;
      }, keys);
      await scope.evaluate((root) => Promise.race([
        Promise.all([...root.querySelectorAll("img")].map((image) => image.complete ? Promise.resolve() : new Promise((resolve) => {
          image.addEventListener("load", () => resolve(), {
            once: true
          });
          image.addEventListener("error", () => resolve(), {
            once: true
          });
        }))),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ])).catch(() => {
        return;
      });
      const before = await measure(null);
      if (before.length === 0)
        return {
          status: "not-applicable",
          reason: "No img elements in scope."
        };
      const failImages = (route) => route.request().resourceType() === "image" ? route.fulfill({ status: 404, body: "" }) : route.fallback();
      await page.route("**/*", failImages);
      let after;
      try {
        await page.reload({ waitUntil: "load" });
        after = await measure(before.map((card) => card.key));
      } finally {
        await page.unroute("**/*", failImages);
      }
      const findings = [];
      for (const card of before) {
        const failed = after.find((candidate) => candidate.key === card.key);
        if (!failed) {
          findings.push({
            message: `card ${card.key} is missing after its images failed to load; it was ${Math.round(card.width)}x${Math.round(card.height)}`
          });
          continue;
        }
        if (Math.abs(failed.width - card.width) > 1 || Math.abs(failed.height - card.height) > 1) {
          findings.push({
            message: `card ${card.key} is ${Math.round(failed.width)}x${Math.round(failed.height)} with failed images, ${Math.round(card.width)}x${Math.round(card.height)} on a normal load; limit 1px`
          });
        }
        if (failed.bare > 0) {
          findings.push({
            message: `card ${card.key} has ${failed.bare} failed image(s) showing only the browser's broken-image rendering; each needs a placeholder or styled background`
          });
        }
      }
      return verdict9(findings);
    }
  },
  {
    id: "UI-147",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const measure = (label) => scope.evaluate((root, where) => {
        const media = [
          ...root.querySelectorAll("img, video, canvas, svg")
        ].filter((el) => {
          if (el.parentElement?.closest("svg"))
            return false;
          const box = el.getBoundingClientRect();
          return box.width >= 40 && box.height >= 24;
        });
        const hasMedia = (el) => media.some((m) => el.contains(m));
        const area = (el) => {
          const box = el.getBoundingClientRect();
          return box.width * box.height;
        };
        const tiles = new Map;
        for (const item of media) {
          let current = item;
          while (current.parentElement && current.parentElement !== root) {
            const siblings = [...current.parentElement.children].filter(hasMedia);
            if (siblings.length >= 2) {
              const known = tiles.get(current);
              if (!known || area(item) > area(known))
                tiles.set(current, item);
              break;
            }
            current = current.parentElement;
          }
        }
        const ownText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
        const rows = [];
        for (const [tile, item] of tiles) {
          let frame = item;
          while (frame.parentElement && frame.parentElement !== tile && !(frame.parentElement.textContent ?? "").trim() && getComputedStyle(frame.parentElement).display !== "inline")
            frame = frame.parentElement;
          const text = [...tile.querySelectorAll("*")].find((el) => {
            if (el.contains(item) || frame.contains(el) || !ownText(el))
              return false;
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          });
          rows.push({
            tileTop: tile.getBoundingClientRect().top,
            mediaHeight: frame.getBoundingClientRect().height,
            textTop: text ? text.getBoundingClientRect().top : null
          });
        }
        const grouped = [];
        for (const row of rows.sort((a, b) => a.tileTop - b.tileTop)) {
          const last = grouped[grouped.length - 1];
          if (last?.[0] && Math.abs(last[0].tileTop - row.tileTop) < 2)
            last.push(row);
          else
            grouped.push([row]);
        }
        const findings = [];
        let compared = 0;
        for (const group of grouped) {
          if (group.length < 2)
            continue;
          compared++;
          const heights = group.map((r) => r.mediaHeight);
          const spread = Math.max(...heights) - Math.min(...heights);
          if (spread > 1)
            findings.push({
              message: `media heights in one row differ by ${spread.toFixed(1)}px (${heights.map((h) => Math.round(h)).join(", ")}) at ${where}; limit 1px`
            });
          const tops = group.map((r) => r.textTop).filter((t) => t !== null);
          if (tops.length > 1) {
            const textSpread = Math.max(...tops) - Math.min(...tops);
            if (textSpread > 1)
              findings.push({
                message: `name text tops in one row differ by ${textSpread.toFixed(1)}px at ${where}; limit 1px`
              });
          }
        }
        return { compared, findings };
      }, label);
      const sizes = mode === "page" ? [{ width: 320 }, { width: 1280 }] : null;
      let compared = 0;
      const findings = [];
      const collect = async (label) => {
        const result = await measure(label);
        compared += result.compared;
        findings.push(...result.findings);
      };
      if (sizes) {
        await withViewport(page, sizes, async (size) => {
          await collect(`${size.width}px viewport`);
        });
      } else {
        await collect("the current viewport");
      }
      if (compared === 0)
        return {
          status: "not-applicable",
          reason: "No row of two or more media tiles in scope."
        };
      return verdict9(findings);
    }
  },
  {
    id: "UI-149",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The check compares the hero and the first content block with window.innerHeight at 1366x768 and 375x667; the specimen is a 170px mock box inside a fixed-width stage, so its fold is not the viewport's."
    },
    async run({ page, scope }) {
      const sizes = [
        { width: 1366, height: 768 },
        { width: 375, height: 667 }
      ];
      const findings = [];
      let checkedAny = false;
      await withViewport(page, sizes, async (size) => {
        await page.evaluate(() => window.scrollTo(0, 0));
        const outcome = await scope.evaluate((root) => {
          const viewportWidth = window.innerWidth;
          const candidates = [
            ...root.querySelectorAll("*")
          ].filter((el) => {
            const box = el.getBoundingClientRect();
            if (box.width < viewportWidth * 0.6 || box.height < 100)
              return false;
            if (box.top > window.innerHeight * 0.5)
              return false;
            const isMedia = el.matches("img, picture, video, canvas, svg");
            const background = /url\(/.test(getComputedStyle(el).backgroundImage);
            return isMedia || background;
          });
          const hero = candidates[0];
          if (!hero)
            return { hero: false };
          let container = hero;
          while (container.parentElement && container.parentElement !== root && container.parentElement.getBoundingClientRect().height <= hero.getBoundingClientRect().height + 8)
            container = container.parentElement;
          const heroBottom = container.getBoundingClientRect().bottom;
          let next = null;
          let nextTop = Infinity;
          for (const el of root.querySelectorAll("*")) {
            if (container.contains(el) || el.contains(container))
              continue;
            const box = el.getBoundingClientRect();
            if (box.height === 0 || box.top < heroBottom - 1)
              continue;
            const position = getComputedStyle(el).position;
            if (position === "fixed" || position === "sticky")
              continue;
            const hasText = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
            if (hasText && box.top < nextTop) {
              next = el;
              nextTop = box.top;
            }
          }
          if (!next)
            return { hero: true, next: false };
          const style = getComputedStyle(next);
          const lineHeight = style.lineHeight === "normal" ? parseFloat(style.fontSize) * 1.2 : parseFloat(style.lineHeight);
          return {
            hero: true,
            next: true,
            top: nextTop,
            lineHeight,
            innerHeight: window.innerHeight
          };
        });
        if (!outcome.hero || !outcome.next)
          return;
        checkedAny = true;
        if (outcome.top > outcome.innerHeight - outcome.lineHeight) {
          findings.push({
            message: `at ${size.width}x${size.height} the first content block starts at ${Math.round(outcome.top)}px; it must start at most ${Math.round(outcome.innerHeight - outcome.lineHeight)}px (viewport ${outcome.innerHeight} minus one ${outcome.lineHeight.toFixed(1)}px line)`
          });
        }
      });
      if (!checkedAny)
        return {
          status: "not-applicable",
          reason: "No hero followed by a content block in scope."
        };
      return verdict9(findings);
    }
  }
];

// src/probes/categories/modals.ts
function tagModals(root, options) {
  const attribute = "data-loupe-modal";
  for (const old of document.querySelectorAll(`[${attribute}]`))
    old.removeAttribute(attribute);
  const isVisible = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
  };
  const area = (element) => {
    const box = element.getBoundingClientRect();
    return box.width * box.height;
  };
  const coversContainer = (element) => {
    const style = getComputedStyle(element);
    if (style.position !== "fixed" && style.position !== "absolute")
      return false;
    if (element === document.body || element === document.documentElement)
      return false;
    const box = element.getBoundingClientRect();
    let containerWidth = innerWidth;
    let containerHeight = innerHeight;
    if (style.position === "absolute") {
      const parent = element.offsetParent;
      if (!parent || parent === document.body)
        return false;
      const parentBox = parent.getBoundingClientRect();
      containerWidth = parentBox.width;
      containerHeight = parentBox.height;
    }
    return box.width >= containerWidth * 0.9 && box.height >= containerHeight * 0.9;
  };
  const isDimmed = (element) => {
    const style = getComputedStyle(element);
    const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
    const alpha = match ? match[1]?.split(",")[3] ?? "1" : "0";
    return Number.parseFloat(alpha) > 0 || style.backdropFilter !== "none";
  };
  const hasCoveringAncestor = (element) => {
    for (let ancestor = element.parentElement;ancestor; ancestor = ancestor.parentElement) {
      if (coversContainer(ancestor))
        return true;
    }
    return false;
  };
  const isModal = (element) => {
    if (element.getAttribute("aria-modal") === "true")
      return true;
    try {
      if (element.tagName === "DIALOG" && element.matches(":modal"))
        return true;
    } catch {}
    return hasCoveringAncestor(element);
  };
  const selector = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const candidates = [
    ...root.matches(selector) ? [root] : [],
    ...root.querySelectorAll(selector)
  ].filter(isVisible);
  const tagged = candidates.filter((element) => !options.modalOnly || isModal(element));
  if (tagged.length === 0) {
    for (const element of root.querySelectorAll("*")) {
      if (!isVisible(element) || !coversContainer(element))
        continue;
      if (!isDimmed(element))
        continue;
      const hasSurface = (child) => {
        const style = getComputedStyle(child);
        const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
        const alpha = match ? Number.parseFloat(match[1]?.split(",")[3] ?? "1") : 0;
        return alpha >= 0.9 || style.boxShadow !== "none" || Number.parseFloat(style.borderTopWidth) > 0;
      };
      let level = [...element.children].filter(isVisible);
      let dialog;
      for (let depth = 0;depth < 3 && !dialog && level.length > 0; depth++) {
        dialog = level.filter(hasSurface).sort((a, b) => area(b) - area(a))[0];
        if (!dialog)
          level = level.flatMap((child) => [...child.children].filter(isVisible));
      }
      if (dialog)
        tagged.push(dialog);
    }
  }
  for (const element of tagged)
    element.setAttribute(attribute, "");
  return tagged.length;
}
function untag(root) {
  for (const attribute of [
    "data-loupe-modal",
    "data-loupe-scroller",
    "data-loupe-toast",
    "data-loupe-fresh",
    "data-loupe-before",
    "data-loupe-tip"
  ]) {
    for (const element of document.querySelectorAll(`[${attribute}]`))
      element.removeAttribute(attribute);
  }
}
function tagToasts(root) {
  const attribute = "data-loupe-toast";
  for (const old of document.querySelectorAll(`[${attribute}]`))
    old.removeAttribute(attribute);
  const isVisible = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && Number.parseFloat(style.opacity) > 0 && box.width > 0 && box.height > 0;
  };
  const selector = '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), [data-sonner-toast], [class*="toast" i], [class*="snackbar" i]';
  const matched = [
    ...root.matches(selector) ? [root] : [],
    ...root.querySelectorAll(selector)
  ];
  const floats = (element) => {
    for (let current = element;current && current !== document.body; current = current.parentElement) {
      if (["fixed", "sticky", "absolute"].includes(getComputedStyle(current).position))
        return true;
    }
    return false;
  };
  const namedToast = (element) => element.hasAttribute("data-sonner-toast") || /toast|snackbar/i.test(String(element.getAttribute("class") ?? ""));
  const candidates = matched.filter((element) => namedToast(element) || floats(element));
  const candidateSet = new Set(candidates);
  const hasCandidateAncestor = (element, within) => {
    for (let ancestor = element.parentElement;ancestor && ancestor !== within.parentElement; ancestor = ancestor.parentElement) {
      if (candidateSet.has(ancestor))
        return true;
    }
    return false;
  };
  const isWrapper = (element) => element.matches('[role="log"], [aria-live]') || /container|region|viewport|stack|wrapper|list|toaster/i.test(String(element.getAttribute("class") ?? ""));
  const expand = (element) => {
    const inner = candidates.filter((candidate) => candidate !== element && element.contains(candidate) && !hasCandidateAncestor(candidate, element));
    if (isWrapper(element) && inner.length >= 1)
      return inner.flatMap(expand);
    return [element];
  };
  const topLevel = candidates.filter((element) => !hasCandidateAncestor(element, root));
  const toasts = new Set(topLevel.flatMap(expand).filter((element) => isVisible(element) && (element.textContent ?? "").trim().length > 0));
  for (const element of toasts)
    element.setAttribute(attribute, "");
  return toasts.size;
}
async function withModals(scope, modalOnly, body) {
  const count = await scope.evaluate(tagModals, { modalOnly });
  if (count === 0) {
    return {
      status: "not-applicable",
      reason: modalOnly ? "No open modal dialog in scope." : "No open dialog in scope."
    };
  }
  try {
    return await body(scope.locator("[data-loupe-modal]"));
  } finally {
    await scope.evaluate(untag).catch(() => {});
  }
}
var result = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var settle3 = (page, milliseconds = 250) => page.waitForTimeout(milliseconds);
var describeLocator = (modals, index) => modals.nth(index).evaluate((element) => {
  const label = element.getAttribute("aria-label") ?? element.querySelector("h1,h2,h3,h4,h5,h6")?.textContent?.trim();
  return `${element.tagName.toLowerCase()}${label ? ` "${label.slice(0, 40)}"` : ""}`;
});
var probes16 = [
  {
    id: "UI-101",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        await modals.evaluateAll((dialogs) => {
          for (const dialog of dialogs) {
            const overlays = [];
            for (let ancestor = dialog.parentElement;ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
              if (getComputedStyle(ancestor).position === "fixed")
                overlays.push(ancestor);
            }
            for (const element of [
              ...overlays,
              dialog,
              ...dialog.querySelectorAll("*")
            ]) {
              const style = getComputedStyle(element);
              if ((style.overflowY === "auto" || style.overflowY === "scroll") && element.scrollHeight > element.clientHeight + 1)
                element.setAttribute("data-loupe-scroller", "");
            }
          }
        });
        const scrollers = scope.locator("[data-loupe-scroller]");
        const total = await scrollers.count();
        if (total === 0) {
          return {
            status: "not-applicable",
            reason: "No scrollable region inside an open modal."
          };
        }
        const findings = [];
        for (let index = 0;index < total; index++) {
          const scroller = scrollers.nth(index);
          await scroller.scrollIntoViewIfNeeded();
          const overscroll = await scroller.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return getComputedStyle(element).overscrollBehaviorY;
          });
          const box = await scroller.boundingBox();
          if (!box)
            continue;
          const before = await page.evaluate(() => window.scrollY);
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          for (let tick = 0;tick < 6; tick++)
            await page.mouse.wheel(0, 600);
          await settle3(page, 300);
          const after = await page.evaluate(() => window.scrollY);
          const element = await scroller.evaluate((node) => `${node.tagName.toLowerCase()}${node.getAttribute("aria-label") ? `[aria-label="${node.getAttribute("aria-label")}"]` : ""}`);
          if (after !== before) {
            findings.push({
              message: `window.scrollY moved ${after - before}px (limit 0) after 3600px of wheel input over the modal's scrolled-to-end container`,
              element
            });
          }
          if (overscroll !== "contain" && overscroll !== "none") {
            findings.push({
              message: `overscroll-behavior-y is "${overscroll}" (limit: contain or none)`,
              element
            });
          }
        }
        return result(findings);
      });
    }
  },
  {
    id: "UI-102",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen dialogs are static pictures: Escape does nothing in either stage, so the fixed control cannot show the dialog closing."
    },
    async run({ page, scope }) {
      return withModals(scope, false, async (modals) => {
        const findings = [];
        const count = await modals.count();
        for (let index = 0;index < count; index++) {
          const dialog = modals.nth(index);
          const name = await describeLocator(modals, index);
          const closeButtons = dialog.getByRole("button", {
            name: /close|cancel|dismiss/i
          });
          let largest = null;
          let found = false;
          for (const button of await closeButtons.all()) {
            if (!await button.isVisible())
              continue;
            const box = await button.boundingBox();
            if (!box)
              continue;
            if (box.width >= 24 && box.height >= 24) {
              found = true;
              break;
            }
            if (!largest || box.width * box.height > largest.width * largest.height)
              largest = box;
          }
          if (!found && largest) {
            findings.push({
              message: `the largest close control is ${Math.round(largest.width)}x${Math.round(largest.height)} CSS px (limit: at least one of 24x24)`,
              element: name
            });
          } else if (!found) {
            findings.push({
              message: "no visible button named close, cancel or dismiss (limit: at least 1, 24x24 CSS px)",
              element: name
            });
          }
        }
        await modals.first().evaluate((dialog) => {
          if (dialog.contains(document.activeElement))
            return;
          const target = dialog.querySelector('button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])');
          (target ?? dialog).focus({ preventScroll: true });
        });
        await page.keyboard.press("Escape");
        await settle3(page, 400);
        for (let index = 0;index < count; index++) {
          const dialog = modals.nth(index);
          if (await dialog.isVisible().catch(() => false)) {
            findings.push({
              message: "dialog is still visible after pressing Escape",
              element: await describeLocator(modals, index).catch(() => "dialog")
            });
          }
        }
        return result(findings);
      });
    }
  },
  {
    id: "UI-103",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The fixed specimen only shows a hint on an empty-form backdrop click and never closes, so the second half of the check (an empty form closes on backdrop click) cannot pass on the control."
    },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        const dialog = modals.first();
        const field = dialog.locator('input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]').first();
        if (await field.count() === 0) {
          return {
            status: "not-applicable",
            reason: "The open modal has no editable field."
          };
        }
        const read = () => field.evaluate((element) => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : element.textContent ?? "");
        if ((await read()).trim() === "") {
          await field.click();
          await page.keyboard.type("draft text");
        }
        const typed = await read();
        const box = await dialog.boundingBox();
        if (!box)
          return { status: "not-verified", reason: "No dialog box." };
        const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
        const clickOutside = async () => {
          const current = await dialog.boundingBox() ?? box;
          const points = [
            { x: current.x - 6, y: current.y + current.height / 2 },
            {
              x: current.x + current.width + 6,
              y: current.y + current.height / 2
            },
            { x: current.x + current.width / 2, y: current.y - 6 },
            {
              x: current.x + current.width / 2,
              y: current.y + current.height + 6
            }
          ];
          const point = points.find((candidate) => candidate.x >= 1 && candidate.y >= 1 && candidate.x < viewport.width - 1 && candidate.y < viewport.height - 1);
          if (!point)
            return false;
          await page.mouse.click(point.x, point.y);
          await settle3(page, 300);
          return true;
        };
        const visibleDialogCount = () => page.evaluate(() => [
          ...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')
        ].filter((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
        }).length);
        const dialogsBefore = await visibleDialogCount();
        if (!await clickOutside()) {
          return {
            status: "not-verified",
            reason: "No point outside the dialog is inside the viewport."
          };
        }
        const findings = [];
        const stillOpen = await dialog.isVisible().catch(() => false);
        if (stillOpen && await visibleDialogCount() > dialogsBefore) {
          const kept = await read();
          if (kept !== typed) {
            findings.push({
              message: `field value changed from "${typed}" to "${kept}" after the backdrop click (limit: unchanged)`
            });
          }
          return result(findings);
        }
        if (!stillOpen) {
          findings.push({
            message: `backdrop click closed the dialog with ${typed.length} typed characters (limit: stays open or confirms, value kept)`
          });
          return result(findings);
        }
        const kept = await read();
        if (kept !== typed) {
          findings.push({
            message: `field value changed from "${typed}" to "${kept}" after the backdrop click (limit: unchanged)`
          });
        }
        await field.evaluate((element) => {
          if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
            element.value = "";
            element.dispatchEvent(new Event("input", { bubbles: true }));
          } else
            element.textContent = "";
        });
        await clickOutside();
        if (await dialog.isVisible().catch(() => false)) {
          findings.push({
            message: "dialog stayed open after a backdrop click on an empty form (limit: closes)"
          });
        }
        return result(findings);
      });
    }
  },
  {
    id: "UI-104",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen stages are static pictures with tabindex=-1 buttons and a caption describing where focus ends up; real Tab presses never move focus out of them."
    },
    async run({ page, scope }) {
      return withModals(scope, true, async (modals) => {
        const dialog = modals.first();
        const focusable = await dialog.evaluate((element) => element.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])').length);
        const presses = Math.max(2, focusable * 2);
        const findings = [];
        const outside = () => dialog.evaluate((element) => {
          const active = document.activeElement;
          if (!active || active === document.body || active === document.documentElement)
            return null;
          if (element.contains(active))
            return null;
          return `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}`;
        });
        for (const direction of ["Tab", "Shift+Tab"]) {
          for (let press = 1;press <= presses; press++) {
            await page.keyboard.press(direction);
            const escaped = await outside();
            if (escaped) {
              findings.push({
                message: `${direction} press ${press} of ${presses} moved focus to ${escaped}, outside the dialog (limit: never)`,
                element: escaped
              });
              return result(findings);
            }
          }
        }
        return result(findings);
      });
    }
  },
  {
    id: "UI-105",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The check resizes the window to 320x568 and 320x256 and compares the dialog to window.innerHeight; the specimen dialog sits inside a fixed-height mock, so resizing the page never changes what the stage measures."
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original) {
        return {
          status: "not-verified",
          reason: "The page has no emulated viewport size to restore."
        };
      }
      const count = await scope.evaluate(tagModals, { modalOnly: false });
      if (count === 0) {
        return { status: "not-applicable", reason: "No open dialog in scope." };
      }
      const findings = [];
      try {
        for (const size of [
          { width: 320, height: 568 },
          { width: 320, height: 256 }
        ]) {
          await page.setViewportSize(size);
          await settle3(page, 200);
          await scope.evaluate(tagModals, { modalOnly: false });
          const issues = await scope.evaluate((root, viewport) => {
            const out = [];
            const scrollsWithin = (element, dialog) => {
              let inside = true;
              for (let current = element;current && current !== document.body; current = current.parentElement) {
                const style = getComputedStyle(current);
                if ((inside || style.position === "fixed") && (style.overflowY === "auto" || style.overflowY === "scroll") && current.scrollHeight > current.clientHeight + 1)
                  return true;
                if (current === dialog)
                  inside = false;
              }
              return false;
            };
            for (const dialog of root.querySelectorAll("[data-loupe-modal]")) {
              const box = dialog.getBoundingClientRect();
              if (box.top < -0.5)
                out.push(`dialog top ${Math.round(box.top)} < 0`);
              if (box.bottom > innerHeight + 0.5 && !scrollsWithin(dialog, dialog))
                out.push(`dialog bottom ${Math.round(box.bottom)} > innerHeight ${innerHeight} and it does not scroll`);
              for (const button of dialog.querySelectorAll('button, [role="button"], input[type="submit"]')) {
                const buttonBox = button.getBoundingClientRect();
                if (buttonBox.width === 0 || buttonBox.height === 0)
                  continue;
                const inside = buttonBox.top >= -0.5 && buttonBox.bottom <= innerHeight + 0.5 && buttonBox.left >= -0.5 && buttonBox.right <= innerWidth + 0.5;
                if (!inside && !scrollsWithin(button, dialog)) {
                  const name = (button.getAttribute("aria-label") ?? button.textContent ?? "").trim().slice(0, 30);
                  out.push(`button "${name}" spans ${Math.round(buttonBox.top)} to ${Math.round(buttonBox.bottom)} outside 0 to ${innerHeight} and is not reachable by scrolling`);
                }
              }
            }
            return out;
          }, size);
          for (const issue of issues)
            findings.push({
              message: `${size.width}x${size.height}: ${issue}`
            });
        }
      } finally {
        await page.setViewportSize(original);
        await scope.evaluate(untag).catch(() => {});
      }
      return result(findings);
    }
  },
  {
    id: "UI-106",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen toast is a static element whose only close mark is an aria-hidden icon, not a button, and Save has no handler, so the fixed stage can never satisfy the rule's dismiss-button half and no toast ever appears from a click."
    },
    async run({ page, scope }) {
      const actionName = /^(save|save changes|submit|send|apply|update|create|confirm|done)\b/i;
      const buttons = scope.getByRole("button", { name: actionName }).filter({ visible: true });
      const saveButton = scope.getByRole("button", { name: /^save\b/i }).filter({ visible: true }).first();
      if (await saveButton.count() === 0) {
        return {
          status: "not-applicable",
          reason: "No visible Save button in scope."
        };
      }
      await scope.evaluate(tagToasts);
      await scope.evaluate(() => {
        for (const element of document.querySelectorAll("[data-loupe-toast]")) {
          element.setAttribute("data-loupe-before", (element.textContent ?? "").trim());
          element.removeAttribute("data-loupe-toast");
        }
      });
      await saveButton.scrollIntoViewIfNeeded();
      try {
        await saveButton.click({ noWaitAfter: true, timeout: 1500 });
      } catch {
        await saveButton.click({ noWaitAfter: true, force: true, timeout: 1500 }).catch(() => {});
      }
      await settle3(page, 500);
      const toastCount = await scope.evaluate(tagToasts);
      const freshCount = await scope.evaluate(() => {
        for (const element of document.querySelectorAll("[data-loupe-toast]")) {
          const before = element.getAttribute("data-loupe-before");
          if (before === null || before !== (element.textContent ?? "").trim())
            element.setAttribute("data-loupe-fresh", "");
        }
        for (const element of document.querySelectorAll("[data-loupe-before]"))
          element.removeAttribute("data-loupe-before");
        return document.querySelectorAll("[data-loupe-fresh]").length;
      });
      if (toastCount === 0) {
        return {
          status: "not-applicable",
          reason: "No visible toast on the page after clicking Save."
        };
      }
      try {
        const findings = [];
        const toasts = scope.locator("[data-loupe-toast]");
        const toastBoxes = [];
        for (let index = 0;index < toastCount; index++) {
          const box = await toasts.nth(index).boundingBox();
          if (box)
            toastBoxes.push(box);
        }
        const actions = await buttons.all();
        for (const action of actions) {
          const box = await action.boundingBox();
          if (!box)
            continue;
          for (const toastBox of toastBoxes) {
            const width = Math.min(box.x + box.width, toastBox.x + toastBox.width) - Math.max(box.x, toastBox.x);
            const height = Math.min(box.y + box.height, toastBox.y + toastBox.height) - Math.max(box.y, toastBox.y);
            if (width > 0 && height > 0) {
              findings.push({
                message: `toast overlaps the action button by ${Math.round(width * height)}px (limit 0px)`
              });
            }
          }
          const topmost = await action.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return hit !== null && (hit === element || element.contains(hit));
          });
          if (!topmost) {
            findings.push({
              message: "elementFromPoint at the action button's center is not the button (limit: the button or a descendant)"
            });
          }
        }
        if (freshCount === 0) {
          return findings.length > 0 ? result(findings) : {
            status: "not-applicable",
            reason: "Clicking Save produced no new visible toast."
          };
        }
        const fresh = scope.locator("[data-loupe-fresh]").first();
        const dismiss = fresh.getByRole("button", { name: /close|dismiss|clear|×|✕|✖/i }).first();
        if (await dismiss.count() === 0) {
          findings.push({
            message: "toast has no dismiss button (limit: at least 1)"
          });
        } else {
          try {
            await dismiss.click({ noWaitAfter: true, timeout: 2000 });
            await settle3(page, 500);
            if (await fresh.isVisible().catch(() => false)) {
              findings.push({
                message: "clicking the toast's dismiss button left the toast visible"
              });
            }
          } catch {
            findings.push({
              message: "the toast's dismiss button could not be clicked"
            });
          }
        }
        return result(findings);
      } finally {
        await scope.evaluate(untag).catch(() => {});
      }
    }
  },
  {
    id: "UI-107",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen menus are static spans with no aria-haspopup or aria-expanded triggers, so opening one never changes any state the check reads."
    },
    async run({ page, scope }) {
      const triggerHandles = await scope.locator('[aria-expanded]:is([aria-haspopup="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"])').filter({ visible: true }).elementHandles();
      if (triggerHandles.length < 2) {
        return {
          status: "not-applicable",
          reason: "Fewer than two menu triggers (aria-haspopup with aria-expanded) in scope."
        };
      }
      const clickTrigger = async (index) => {
        await triggerHandles[index]?.click({ timeout: 2000 });
      };
      const expanded = () => scope.locator('[aria-expanded="true"]:is([aria-haspopup="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"])').count();
      const findings = [];
      const clickOutside = async () => {
        const point = await page.evaluate(() => {
          for (let y = 4;y < innerHeight; y += 40) {
            for (let x = 4;x < innerWidth; x += 40) {
              const hit = document.elementFromPoint(x, y);
              if (hit === document.body || hit === document.documentElement)
                return { x, y };
            }
          }
          return { x: 2, y: 2 };
        });
        await page.mouse.click(point.x, point.y);
        await settle3(page, 300);
      };
      try {
        await clickTrigger(0);
        await settle3(page, 250);
        await clickTrigger(1);
      } catch {
        return {
          status: "not-verified",
          reason: "The second menu trigger could not be clicked while the first menu was open (it is covered or detached)."
        };
      }
      await settle3(page, 250);
      const open = await expanded();
      if (open !== 1) {
        findings.push({
          message: `${open} triggers have aria-expanded="true" after opening a second menu (limit exactly 1)`
        });
      }
      await page.keyboard.press("Escape");
      await settle3(page, 250);
      const afterEscape = await expanded();
      if (afterEscape !== 0) {
        findings.push({
          message: `${afterEscape} triggers still expanded after Escape (limit 0)`
        });
      }
      await clickTrigger(0).catch(() => {});
      await settle3(page, 250);
      await clickOutside();
      const afterOutside = await expanded();
      if (afterOutside !== 0) {
        findings.push({
          message: `${afterOutside} triggers still expanded after an outside click (limit 0)`
        });
      }
      return result(findings);
    }
  },
  {
    id: "UI-109",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const candidates = scope.locator('button, [role="button"], a[href], [aria-describedby], [tabindex]').filter({ visible: true });
      const order = await candidates.evaluateAll((elements) => elements.map((element, index) => ({
        index,
        score: (element.hasAttribute("aria-describedby") ? 3 : 0) + (element.hasAttribute("title") || [...element.attributes].some((attribute) => /tooltip|tip|popover/i.test(attribute.name)) ? 3 : 0) + (element.hasAttribute("aria-haspopup") || element.hasAttribute("aria-expanded") ? 1 : 0)
      })).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 10).map((entry) => entry.index));
      const total = order.length;
      if (total === 0) {
        return {
          status: "not-applicable",
          reason: "No hoverable controls in scope."
        };
      }
      const visibleSnapshot = () => scope.evaluate((root) => {
        for (const old of document.querySelectorAll("[data-loupe-before]"))
          old.removeAttribute("data-loupe-before");
        for (const element of root.querySelectorAll("*")) {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          if (style.visibility !== "hidden" && style.display !== "none" && Number.parseFloat(style.opacity) > 0.05 && box.width > 0 && box.height > 0)
            element.setAttribute("data-loupe-before", "");
        }
      });
      const findTooltip = () => scope.evaluate((root) => {
        const fresh = [...root.querySelectorAll("*")].filter((element) => {
          if (element.hasAttribute("data-loupe-before"))
            return false;
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return style.visibility !== "hidden" && style.display !== "none" && Number.parseFloat(style.opacity) > 0.05 && box.width > 0 && box.height > 0 && element.querySelector('a[href], button, [role="link"]') !== null;
        });
        const outer = fresh.find((element) => !fresh.some((other) => other !== element && other.contains(element)));
        for (const old of document.querySelectorAll("[data-loupe-tip]"))
          old.removeAttribute("data-loupe-tip");
        if (!outer)
          return false;
        outer.setAttribute("data-loupe-tip", "");
        return true;
      });
      try {
        for (const index of order) {
          const trigger = candidates.nth(index);
          await page.mouse.move(0, 0);
          await settle3(page, 80);
          await visibleSnapshot();
          const box = await trigger.boundingBox();
          if (!box)
            continue;
          const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await page.mouse.move(start.x, start.y);
          await settle3(page, 450);
          if (!await findTooltip())
            continue;
          const tooltip = scope.locator("[data-loupe-tip]");
          const link = tooltip.locator('a[href], button, [role="link"]').first();
          const linkBox = await link.boundingBox();
          if (!linkBox)
            continue;
          const end = {
            x: linkBox.x + linkBox.width / 2,
            y: linkBox.y + linkBox.height / 2
          };
          const findings = [];
          const steps = 12;
          for (let step = 1;step <= steps; step++) {
            const x = start.x + (end.x - start.x) * step / steps;
            const y = start.y + (end.y - start.y) * step / steps;
            await page.mouse.move(x, y);
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(0))));
            const visible = await tooltip.evaluate((element) => {
              const style = getComputedStyle(element);
              return style.visibility !== "hidden" && style.display !== "none" && Number.parseFloat(style.opacity) > 0.05;
            }).catch(() => false);
            if (!visible) {
              findings.push({
                message: `tooltip hidden at pointer step ${step} of ${steps} on the way to its link (limit: visible at every step)`
              });
              return result(findings);
            }
          }
          const clicked = await page.evaluate(() => {
            const state = { hit: false };
            const handler = (event) => {
              state.hit = true;
              event.preventDefault();
            };
            document.addEventListener("click", handler, {
              capture: true,
              once: true
            });
            window.__loupeClick = () => {
              document.removeEventListener("click", handler, true);
              delete window.__loupeClick;
              return state.hit;
            };
          });
          await page.mouse.click(end.x, end.y);
          const hit = await page.evaluate(() => window.__loupeClick?.() ?? false);
          if (!hit) {
            findings.push({
              message: "clicking the tooltip's link did not register a click"
            });
          }
          return result(findings);
        }
        return {
          status: "not-applicable",
          reason: "No hover content containing a link or button in scope."
        };
      } finally {
        await scope.evaluate(untag).catch(() => {});
        await page.mouse.move(0, 0);
      }
    }
  },
  {
    id: "UI-110",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check fires ten events and counts the toasts that result; the stage is static markup of a finished pile, found only through a catalog class name that contains 'toast', and a stage cannot hold the burst of events the rule describes."
    },
    async run({ scope }) {
      const count = await scope.evaluate(tagToasts);
      await scope.evaluate(untag).catch(() => {});
      if (count === 0) {
        return {
          status: "not-applicable",
          reason: "No visible toasts in scope; this probe measures the stack as it is and cannot fire ten app events itself."
        };
      }
      if (count > 3) {
        return {
          status: "fail",
          findings: [
            {
              message: `${count} toasts visible at once (limit 3, or related events collapsed into one toast)`
            }
          ]
        };
      }
      return {
        status: "not-verified",
        reason: `${count} toast(s) visible, within the limit of 3, but this probe cannot fire ten events through the app to see whether they would stack or collapse.`
      };
    }
  }
];

// src/probes/categories/navigation.ts
async function inScope2(page, locator, fn, ...helpers) {
  await locator.evaluate((element) => element.setAttribute("data-loupe-root", ""));
  try {
    return await page.evaluate(`(${fn.toString()})(document.querySelector("[data-loupe-root]"), ${helpers.map((helper) => helper.toString()).join(", ")})`);
  } finally {
    await locator.evaluate((element) => element.removeAttribute("data-loupe-root")).catch(() => {});
  }
}
var verdict10 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var nextFrame2 = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => {});
var currentViewport = async (page) => page.viewportSize() ?? await page.evaluate(() => ({
  width: window.innerWidth,
  height: window.innerHeight
}));
async function atViewport(page, mode, size, work) {
  if (mode === "fixture")
    return work();
  const original = await currentViewport(page);
  await page.setViewportSize(size);
  await nextFrame2(page);
  try {
    return await work();
  } finally {
    await page.setViewportSize(original);
  }
}
var pickNav = (root) => {
  const navs = [
    ...root.querySelectorAll("nav, [role=navigation]")
  ].filter((nav) => {
    const labelledBy = (nav.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    const label = `${nav.getAttribute("aria-label") ?? ""} ${labelledBy}`;
    if (/breadcrumb|pagination|table of contents|footer|\btoc\b/i.test(label))
      return false;
    if (nav.closest("footer, [role=contentinfo]"))
      return false;
    return nav.querySelectorAll("a[href]").length >= 2;
  });
  return navs[0] ?? null;
};
var listNavTargets = (root, pick) => {
  const nav = pick(root);
  if (!nav)
    return null;
  const unsafe = /(log|sign)[\s_-]?out|log[\s_-]?off|unsubscribe|delete|destroy|revoke|deactivate/i;
  const targets = new Set;
  for (const anchor of nav.querySelectorAll("a[href]")) {
    if (anchor.target === "_blank")
      continue;
    if (anchor.closest("[role=menu], ul ul"))
      continue;
    let url;
    try {
      url = new URL(anchor.href);
    } catch {
      continue;
    }
    if (url.origin !== location.origin || !/^https?:|^file:/.test(url.protocol))
      continue;
    if (unsafe.test(url.pathname) || unsafe.test(anchor.textContent ?? ""))
      continue;
    if (url.pathname === location.pathname && url.hash)
      continue;
    url.hash = "";
    targets.add(url.href);
  }
  return [...targets];
};
async function visit(page, href) {
  try {
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 5000 });
    await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
    await nextFrame2(page);
    return true;
  } catch {
    return false;
  }
}
var normalizePath = (path) => path.replace(/\/+$/, "") || "/";
var inspectCurrent = (root, pick) => {
  const nav = pick(root);
  if (!nav)
    return null;
  const current = [
    ...nav.querySelectorAll('[aria-current="page"]')
  ];
  const properties = [
    "fontWeight",
    "textDecorationLine",
    "borderBottomWidth",
    "backgroundColor"
  ];
  const read = (element) => {
    const style = getComputedStyle(element);
    return properties.map((property) => style[property]);
  };
  const first = current[0];
  const currentLink = first ? first.closest("a[href]") ?? first.querySelector("a[href]") : null;
  let indistinguishable = null;
  if (first) {
    const isLink = first === currentLink;
    const peers = isLink ? [
      ...(first.closest("ul, ol") ?? nav).querySelectorAll("a[href]")
    ].filter((link) => link !== first && !current.some((element) => element.contains(link))) : [...first.parentElement?.children ?? []].filter((sibling) => sibling !== first && sibling.tagName === first.tagName);
    const currentStyle = read(first);
    for (const peer of peers) {
      const other = read(peer);
      if (currentStyle.every((value, index) => value === other[index])) {
        indistinguishable = (peer.textContent ?? "").trim().slice(0, 30);
        break;
      }
    }
  }
  const navPaths = [];
  for (const anchor of nav.querySelectorAll("a[href]")) {
    if (anchor.target === "_blank" || anchor.closest("[role=menu], ul ul"))
      continue;
    try {
      const url = new URL(anchor.href);
      if (url.origin === location.origin)
        navPaths.push(url.pathname);
    } catch {}
  }
  return {
    count: current.length,
    currentPath: currentLink ? new URL(currentLink.href).pathname : null,
    indistinguishableFrom: indistinguishable,
    navPaths,
    pathname: location.pathname
  };
};
var cap = (items, limit) => items.slice(0, limit);
var inspectPage = (page) => inScope2(page, page.locator("body"), inspectCurrent, pickNav).catch(() => null);
function expectedSection(navPaths, pathname) {
  const route = normalizePath(pathname);
  let best = null;
  for (const raw of navPaths) {
    const path = normalizePath(raw);
    const matches = path === route || path !== "/" && route.startsWith(`${path}/`);
    if (matches && (best === null || path.length > best.length))
      best = path;
  }
  return best;
}
var nestedRoutes = (root, pick, section) => {
  const nav = pick(root);
  const prefix = section.replace(/\/+$/, "");
  if (prefix === "")
    return [];
  const unsafe = /(log|sign)[\s_-]?out|log[\s_-]?off|unsubscribe|delete|destroy|revoke|deactivate/i;
  const found = new Set;
  for (const anchor of root.querySelectorAll("a[href]")) {
    if (nav?.contains(anchor) || anchor.target === "_blank")
      continue;
    try {
      const url = new URL(anchor.href);
      if (url.origin !== location.origin)
        continue;
      if (!url.pathname.startsWith(`${prefix}/`))
        continue;
      if (unsafe.test(url.pathname) || unsafe.test(anchor.textContent ?? ""))
        continue;
      url.hash = "";
      found.add(url.href);
    } catch {}
  }
  return [...found];
};
var probes17 = [
  {
    id: "UI-071",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's nav is a row of unlinked spans inside a static mock: there is no nav landmark, no href to visit and no aria-current to read, and the check navigates to each section."
    },
    async run({ page, scope }) {
      const targets = await inScope2(page, scope, listNavTargets, pickNav);
      if (!targets || targets.length < 2)
        return {
          status: "not-applicable",
          reason: "No primary navigation with two or more same-tab links."
        };
      const origin = page.url();
      const findings = [];
      let inspected = 0;
      const skipped = [];
      try {
        for (const href of cap(targets, 5)) {
          const where = new URL(href).pathname;
          if (!await visit(page, href)) {
            skipped.push(where);
            continue;
          }
          const result = await inspectPage(page);
          if (!result)
            continue;
          inspected += 1;
          if (result.count !== 1)
            findings.push({
              message: `${where}: ${result.count} nav items carry aria-current="page", expected 1`
            });
          else if (result.indistinguishableFrom)
            findings.push({
              message: `${where}: the current item matches "${result.indistinguishableFrom}" in font-weight, text-decoration-line, border-bottom-width and background-color`
            });
        }
      } finally {
        await visit(page, origin);
      }
      if (findings.length === 0 && inspected === 0)
        return {
          status: "not-verified",
          reason: `No section page could be loaded with its nav (skipped: ${skipped.join(", ") || "none"}).`
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-072",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws a header from spans with no nav landmark or toggle button, inside a fixed-width stage, so the 1440px viewport and the aria-expanded toggle the check reads do not exist in it."
    },
    async run({ page, scope, mode }) {
      const findings = await atViewport(page, mode, { width: 1440, height: 900 }, async () => await scope.evaluate((root) => {
        const visible = (element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== "none" && style.visibility === "visible" && rect.width > 0 && rect.height > 0;
        };
        const navs = [
          ...root.querySelectorAll("nav, [role=navigation]")
        ].filter((nav) => !nav.closest("footer, [role=contentinfo]") && !/breadcrumb|pagination|table of contents|\btoc\b/i.test(nav.getAttribute("aria-label") ?? "") && nav.querySelectorAll("a[href]").length >= 2);
        const nav = navs[0];
        if (!nav)
          return null;
        const topLevel = [
          ...nav.querySelectorAll("a[href]")
        ].filter((anchor) => !anchor.closest("[role=menu], ul ul"));
        const hidden = topLevel.filter((anchor) => !visible(anchor));
        const named = (toggle) => `${toggle.getAttribute("aria-label") ?? ""} ${toggle.textContent ?? ""} ${toggle.getAttribute("title") ?? ""}`.trim();
        const toggles = [
          ...root.querySelectorAll("button[aria-expanded], [role=button][aria-expanded]")
        ].filter((toggle) => {
          if (toggle.closest("[role=menu], ul ul"))
            return false;
          if (/account|user|profile|language|locale|search|notif|cart|more/i.test(named(toggle)))
            return false;
          const id = toggle.getAttribute("aria-controls");
          const target = id ? document.getElementById(id) : null;
          const related = nav.contains(toggle) || !!target && (nav.contains(target) || target.contains(nav) || target === nav);
          if (!related)
            return false;
          const name = named(toggle);
          return name === "" || /menu|navigation|\bnav\b|hamburger|toggle/i.test(name);
        });
        const shown = toggles.filter(visible);
        if (shown.length === 0 || hidden.length === 0)
          return [];
        const style = getComputedStyle(nav);
        const canvas = document.createElement("canvas").getContext("2d");
        let needed = 0;
        if (canvas) {
          canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          for (const link of hidden)
            needed += canvas.measureText((link.textContent ?? "").trim()).width + 28;
        }
        const budget = innerWidth - 320;
        if (canvas && needed > budget)
          return [];
        const toggle = shown[0];
        const rect = toggle.getBoundingClientRect();
        return [
          {
            message: `menu toggle is displayed (${Math.round(rect.width)}x${Math.round(rect.height)}px) at ${innerWidth}px wide while ${hidden.length} of ${topLevel.length} primary links are hidden; they need about ${Math.round(needed)}px of a ${budget}px row`
          }
        ];
      }));
      if (findings === null)
        return {
          status: "not-applicable",
          reason: "No primary navigation landmark with two or more links."
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-074",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's header, promo bar and sub-nav are ordinary blocks inside a 150px mock, not position fixed or sticky, and the check measures them against a 375x667 viewport the stage cannot simulate."
    },
    async run({ page, scope, mode }) {
      const result = await atViewport(page, mode, { width: 375, height: 667 }, async () => await scope.evaluate((root) => {
        const height = innerHeight;
        const width = innerWidth;
        const measure = () => {
          const intervals = [];
          const names = [];
          for (const element of root.querySelectorAll("*")) {
            const style = getComputedStyle(element);
            if (style.position !== "fixed" && style.position !== "sticky")
              continue;
            if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 || style.pointerEvents === "none")
              continue;
            if (element.closest("dialog, [role=dialog], [role=alertdialog], [aria-modal=true], [popover], [aria-hidden=true], [inert]"))
              continue;
            const rect = element.getBoundingClientRect();
            if (rect.width < width * 0.5 || rect.height <= 0)
              continue;
            if (rect.height >= height * 0.9)
              continue;
            const topOffset = parseFloat(style.top);
            const bottomOffset = parseFloat(style.bottom);
            const pinnedTop = style.top !== "auto" && (style.position === "fixed" || Math.abs(rect.top - topOffset) <= 1);
            const pinnedBottom = style.bottom !== "auto" && (style.position === "fixed" || Math.abs(rect.bottom - (height - bottomOffset)) <= 1);
            if (!pinnedTop && !pinnedBottom)
              continue;
            const from = Math.max(0, rect.top);
            const to = Math.min(height, rect.bottom);
            if (to <= from)
              continue;
            intervals.push([from, to]);
            names.push(element.tagName.toLowerCase() + (element.id ? `#${element.id}` : ""));
          }
          intervals.sort((a, b) => a[0] - b[0]);
          let total = 0;
          let start = -1;
          let end = -1;
          for (const [from, to] of intervals) {
            if (from > end) {
              if (end > start)
                total += end - start;
              start = from;
              end = to;
            } else
              end = Math.max(end, to);
          }
          if (end > start)
            total += end - start;
          return { total, names };
        };
        const startY = scrollY;
        let best = measure();
        const maxScroll = document.documentElement.scrollHeight - innerHeight;
        if (maxScroll > 8) {
          scrollTo(0, Math.min(maxScroll, Math.round(height * 0.9)));
          const scrolled = measure();
          if (scrolled.total > best.total)
            best = scrolled;
        }
        scrollTo(0, startY);
        return { total: best.total, height, names: best.names };
      }));
      if (result.names.length === 0)
        return {
          status: "not-applicable",
          reason: "No fixed or sticky bar pinned to the top or bottom."
        };
      const limit = result.height * 0.25;
      return result.total <= limit ? { status: "pass" } : {
        status: "fail",
        findings: [
          {
            message: `pinned chrome is ${Math.round(result.total)}px of a ${result.height}px viewport (${Math.round(result.total / result.height * 100)}%), limit ${Math.round(limit)}px (25%)`,
            element: result.names.join(", ")
          }
        ]
      };
    }
  },
  {
    id: "UI-075",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen stacks two plain divs styled as dialogs with no dialog element, role or aria-modal, and nothing to click; the check counts open modals after driving the page's own triggers."
    },
    async run({ page, scope }) {
      const countModals = () => page.evaluate(() => {
        const shown = (el) => {
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight && !el.closest("[inert], [aria-hidden=true]");
        };
        return [
          ...document.querySelectorAll("dialog:modal, [role=dialog][aria-modal=true], [role=alertdialog]")
        ].filter(shown).length;
      });
      const triggerSelector = '[aria-haspopup="dialog"], [aria-controls], [commandfor], [data-bs-toggle="modal"], [data-toggle="modal"]';
      const triggers = scope.locator(triggerSelector);
      const total = Math.min(await triggers.count(), 60);
      const openers = [];
      for (let index = 0;index < total; index += 1) {
        const opens = await triggers.nth(index).evaluate((el) => {
          if (el.getAttribute("aria-haspopup") === "dialog")
            return true;
          const raw = el.getAttribute("aria-controls") ?? el.getAttribute("commandfor") ?? el.getAttribute("data-bs-target") ?? el.getAttribute("data-target") ?? "";
          const id = raw.replace(/^#/, "");
          const target = id ? document.getElementById(id) : null;
          return !!target && target.matches("dialog, [role=dialog], [role=alertdialog], .modal");
        }).catch(() => false);
        if (opens)
          openers.push(index);
      }
      let initial = await countModals();
      if (openers.length === 0 && initial === 0)
        return {
          status: "not-applicable",
          reason: "No dialog on the page and no control that opens one."
        };
      const findings = [];
      if (initial > 1)
        findings.push({
          message: `${initial} modal dialogs open at once on load, limit 1`
        });
      for (const index of openers.slice(0, 8)) {
        const trigger = scope.locator(triggerSelector).nth(index);
        try {
          await trigger.click({ timeout: 1500 });
        } catch {
          continue;
        }
        let count = await countModals();
        const inner = page.locator(`dialog[open] :is(${triggerSelector}), [role=dialog] :is(${triggerSelector})`);
        if (await inner.count() > 0) {
          try {
            await inner.first().click({ timeout: 1500 });
            count = Math.max(count, await countModals());
          } catch {}
        }
        if (count > 1)
          findings.push({
            message: `${count} modal dialogs open at once after activating trigger ${index + 1}, limit 1`
          });
        for (let escape = 0;escape < 3; escape += 1)
          await page.keyboard.press("Escape");
        initial = await countModals();
      }
      return verdict10(findings);
    }
  },
  {
    id: "UI-076",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const original = await currentViewport(page);
      await page.setViewportSize({ width: 375, height: 667 });
      try {
        if (mode === "page") {
          await page.context().clearCookies();
          await page.evaluate(() => {
            try {
              localStorage.clear();
              sessionStorage.clear();
            } catch {}
          }).catch(() => {});
          await page.reload({ waitUntil: "load" }).catch(() => {});
        }
        const candidates = await scope.locator("button, a[role=button], input[type=submit], input[type=button], [type=submit]").filter({
          hasText: /check\s?out|place (your )?order|pay\b|buy now|purchase|complete (order|purchase)|continue to (payment|checkout)/i
        }).all();
        let primary = null;
        for (const candidate of candidates)
          if (await candidate.isVisible()) {
            primary = candidate;
            break;
          }
        if (!primary)
          return {
            status: "not-applicable",
            reason: "No visible primary checkout, pay or purchase button in scope."
          };
        await primary.scrollIntoViewIfNeeded();
        const box = await primary.boundingBox();
        if (!box)
          return { status: "not-verified", reason: "The button has no box." };
        const view = await page.evaluate(() => ({
          width: innerWidth,
          height: innerHeight
        }));
        const points = [
          ["center", box.x + box.width / 2, box.y + box.height / 2],
          ["top-left", box.x + 2, box.y + 2],
          ["top-right", box.x + box.width - 2, box.y + 2],
          ["bottom-left", box.x + 2, box.y + box.height - 2],
          ["bottom-right", box.x + box.width - 2, box.y + box.height - 2]
        ];
        const findings = [];
        for (const [name, x, y] of points) {
          if (x < 0 || x > view.width)
            continue;
          if (y < 0 || y > view.height) {
            findings.push({
              message: `${name} point (${Math.round(x)}, ${Math.round(y)}) is outside the ${view.width}x${view.height} viewport after scrolling the button into view`
            });
            continue;
          }
          const result = await primary.evaluate((el, [px, py]) => {
            const hit = document.elementFromPoint(px, py);
            const name = hit ? hit.tagName.toLowerCase() + (typeof hit.className === "string" && hit.className ? `.${hit.className.trim().split(/\s+/).join(".")}` : "") : "nothing";
            return {
              inside: !!hit && (el === hit || el.contains(hit) || hit.contains(el)),
              hit: name
            };
          }, [x, y]);
          if (!result.inside)
            findings.push({
              message: `elementFromPoint at the ${name} (${Math.round(x)}, ${Math.round(y)}) returned ${result.hit}, not the button or a descendant`
            });
        }
        return verdict10(findings);
      } finally {
        await page.setViewportSize(original).catch(() => {});
      }
    }
  },
  {
    id: "UI-077",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's tabs are plain spans with no role=tablist, role=tab or aria-selected, so the check has no tablist to find; selection is only a style difference."
    },
    async run({ page, scope }) {
      const findings = await inScope2(page, scope, (root, toRgba) => {
        const tablists = [
          ...root.querySelectorAll("[role=tablist]")
        ].filter((list) => list.getClientRects().length > 0);
        if (tablists.length === 0)
          return null;
        const luminance = (rgb) => {
          const [r, g, b] = rgb.map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
        };
        const contrast = (a, b) => {
          const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
          return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
        };
        const blend = (top, under) => top.rgb.map((c, i) => c * top.alpha + (under[i] ?? 255) * (1 - top.alpha));
        const backdrop = (element) => {
          for (let node = element;node; node = node.parentElement) {
            const parsed = toRgba(getComputedStyle(node).backgroundColor);
            if (parsed && parsed.alpha > 0.99)
              return parsed.rgb;
          }
          return [255, 255, 255];
        };
        const firstColor = (value) => value.match(/(?:rgba?|hsla?|color|oklch|oklab|lab|lch|hwb)\([^)]*\)|#[0-9a-f]{3,8}\b/i)?.[0] ?? null;
        const bar = (tab) => {
          for (const pseudo of ["::after", "::before"]) {
            const style = getComputedStyle(tab, pseudo);
            if (style.content === "none" || style.content === "normal")
              continue;
            const fill = toRgba(style.backgroundColor);
            if (fill && fill.alpha > 0 && (parseFloat(style.height) >= 1 || parseFloat(style.width) >= 1))
              return fill;
          }
          return null;
        };
        const out = [];
        for (const [index, list] of tablists.entries()) {
          const tabs = [...list.querySelectorAll("[role=tab]")];
          const selected = tabs.filter((tab) => tab.getAttribute("aria-selected") === "true");
          const label = `tablist ${index + 1}`;
          if (selected.length !== 1) {
            out.push({
              message: `${label}: ${selected.length} tabs have aria-selected="true", expected exactly 1`
            });
            continue;
          }
          const tab = selected[0];
          const properties = [
            "fontWeight",
            "borderBottomWidth",
            "textDecorationLine"
          ];
          const others = tabs.filter((candidate) => candidate !== tab);
          const selectedStyle = getComputedStyle(tab);
          const selectedBar = bar(tab);
          const differs = properties.some((property) => others.some((other) => getComputedStyle(other)[property] !== selectedStyle[property])) || !!selectedBar && others.some((other) => !bar(other)) || selectedStyle.boxShadow !== "none" && others.some((other) => getComputedStyle(other).boxShadow !== selectedStyle.boxShadow);
          if (others.length > 0 && !differs)
            out.push({
              message: `${label}: the selected tab matches the others in font-weight, border-bottom-width, text-decoration-line, pseudo-element bar and box-shadow`
            });
          const tabSurface = backdrop(tab);
          let indicator = null;
          let surface = tabSurface;
          if (parseFloat(selectedStyle.borderBottomWidth) > 0 && selectedStyle.borderBottomStyle !== "none")
            indicator = toRgba(selectedStyle.borderBottomColor);
          if (!indicator && selectedStyle.textDecorationLine.includes("underline"))
            indicator = toRgba(selectedStyle.textDecorationColor);
          if (!indicator && selectedBar)
            indicator = selectedBar;
          if (!indicator && selectedStyle.boxShadow !== "none") {
            const color = firstColor(selectedStyle.boxShadow);
            indicator = color ? toRgba(color) : null;
          }
          if (!indicator || indicator.alpha === 0) {
            const fill = toRgba(selectedStyle.backgroundColor);
            if (fill && fill.alpha > 0) {
              indicator = fill;
              surface = backdrop(list);
            } else
              indicator = null;
          }
          if (!indicator) {
            out.push({
              message: `${label}: the selected tab has no border, underline, bar, shadow or fill indicator`
            });
            continue;
          }
          const ratio = contrast(blend(indicator, surface), surface);
          if (ratio < 3)
            out.push({
              message: `${label}: indicator contrast ${ratio.toFixed(2)}:1 against its background, minimum 3:1`
            });
        }
        return out;
      }, (css) => {
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!context)
          return null;
        context.canvas.width = context.canvas.height = 1;
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = css;
        context.fillRect(0, 0, 1, 1);
        const data = context.getImageData(0, 0, 1, 1).data;
        return {
          rgb: [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0],
          alpha: (data[3] ?? 0) / 255
        };
      });
      if (findings === null)
        return {
          status: "not-applicable",
          reason: "No visible [role=tablist] in scope."
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-078",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen draws a spinner and a footer line as static markup: nothing loads on scroll, so there is no content request to watch and no footer to be pushed away."
    },
    async run({ page, scope }) {
      const footerLink = scope.locator("footer a[href], [role=contentinfo] a[href]").first();
      if (await footerLink.count() === 0)
        return { status: "not-applicable", reason: "No footer link in scope." };
      let requests = 0;
      const onRequest = (request) => {
        if (["fetch", "xhr"].includes(request.resourceType()))
          requests += 1;
      };
      page.on("request", onRequest);
      try {
        const scrollToBottom = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await scrollToBottom();
        await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
        const read = () => footerLink.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return {
            top: rect.top,
            bottom: rect.bottom,
            viewport: innerHeight,
            pageHeight: document.documentElement.scrollHeight
          };
        });
        const first = await read();
        requests = 0;
        await page.waitForTimeout(1000);
        const second = await read();
        const findings = [];
        if (second.bottom > second.viewport + 1)
          findings.push({
            message: `footer link bottom ${Math.round(second.bottom)} > viewport height ${second.viewport} after scrolling to the end`
          });
        if (Math.abs(second.top - first.top) > 1)
          findings.push({
            message: `footer link moved ${Math.round(second.top - first.top)}px in 1000ms (top ${Math.round(first.top)} to ${Math.round(second.top)}), limit 1px`
          });
        if (second.pageHeight > first.pageHeight + 1 || requests > 0)
          findings.push({
            message: `${requests} new fetch or XHR request(s) and page height ${first.pageHeight} to ${second.pageHeight} within 1000ms of reaching the bottom, limit 0 requests and no growth`
          });
        try {
          await footerLink.click({ timeout: 5000, trial: true });
        } catch (error) {
          findings.push({
            message: `footer link is not clickable within 5000ms: ${String(error).split(`
`)[0]}`
          });
        }
        return verdict10(findings);
      } finally {
        page.off("request", onRequest);
      }
    }
  },
  {
    id: "UI-079",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's menu is always-open static markup (a span list inside a positioned div, with no role=menu, aria-haspopup or trigger), so there is no open action to drive before sampling points."
    },
    async run({ page, scope }) {
      const triggerSelector = '[aria-haspopup]:not([aria-haspopup="false"]):not([aria-haspopup="dialog"]), [aria-expanded][aria-controls]';
      const total = await scope.locator(triggerSelector).count();
      const findings = [];
      let tested = 0;
      for (let index = 0;index < Math.min(total, 6); index += 1) {
        const trigger = scope.locator(triggerSelector).nth(index);
        const menuHandle = await trigger.evaluateHandle((el) => {
          const id = el.getAttribute("aria-controls");
          return (id ? document.getElementById(id) : null) ?? el.parentElement?.querySelector("[role=menu], [role=listbox], [popover]") ?? null;
        });
        try {
          await trigger.click({ timeout: 1500 });
        } catch {
          continue;
        }
        const element = menuHandle.asElement();
        if (element) {
          const outcome = await element.evaluate((menu, label) => {
            const rect = menu.getBoundingClientRect();
            const style = getComputedStyle(menu);
            if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden" || style.display === "none")
              return null;
            const radius = Math.max(...[
              "borderTopLeftRadius",
              "borderTopRightRadius",
              "borderBottomLeftRadius",
              "borderBottomRightRadius"
            ].map((property) => {
              const raw = style[property];
              return raw.endsWith("%") ? parseFloat(raw) / 100 * Math.min(rect.width, rect.height) : parseFloat(raw) || 0;
            }));
            const inset = Math.min(2 + radius * 0.3, Math.min(rect.width, rect.height) / 2 - 1);
            const points = [
              [rect.left + rect.width / 2, rect.top + rect.height / 2],
              [rect.left + inset, rect.top + inset],
              [rect.right - inset, rect.top + inset],
              [rect.left + inset, rect.bottom - inset],
              [rect.right - inset, rect.bottom - inset]
            ];
            const misses = [];
            for (const [x, y] of points) {
              if (x < 0 || y < 0 || x > innerWidth || y > innerHeight)
                continue;
              const hit = document.elementFromPoint(x, y);
              if (!hit || !menu.contains(hit))
                misses.push(`${label}: elementFromPoint at (${Math.round(x)}, ${Math.round(y)}) returned ${hit ? hit.tagName.toLowerCase() : "nothing"}, which is outside the menu (corner inset ${inset.toFixed(1)}px for a ${Math.round(radius)}px radius)`);
            }
            return misses;
          }, `menu ${index + 1}`);
          if (outcome) {
            tested += 1;
            for (const message of outcome)
              findings.push({ message });
          }
        }
        await page.keyboard.press("Escape");
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No menu trigger in scope opened a visible menu."
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-080",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const controlSelector = "a[href], button, [role=link], [role=button]";
        const texts = (el) => [
          el.getAttribute("aria-label") ?? "",
          (el.textContent ?? "").replace(/\s+/g, " ").trim()
        ];
        const previousWord = /^[\s‹«←<]*(previous|prev|older|newer)\b(\s+(page|results|posts|entries))?[\s›»→>]*$/i;
        const nextWord = /^[\s‹«←<]*(next|older|newer)\b(\s+(page|results|posts|entries))?[\s›»→>]*$/i;
        const controls = [
          ...root.querySelectorAll(controlSelector)
        ];
        const isPrev = (el) => el.getAttribute("rel") === "prev" || texts(el).some((t) => previousWord.test(t) || /^\s*[‹«←]\s*$/.test(t));
        const isNext = (el) => el.getAttribute("rel") === "next" || texts(el).some((t) => nextWord.test(t) || /^\s*[›»→]\s*$/.test(t));
        const notPager = (el) => !!el.closest('[aria-roledescription*="carousel" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="slick" i], [class*="stepper" i], [class*="wizard" i], [class*="lightbox" i], [role=dialog], [role=tablist]');
        const prev = controls.find((el) => isPrev(el) && !notPager(el));
        const next = controls.find((el) => el !== prev && isNext(el) && !notPager(el));
        const named = [
          ...root.querySelectorAll('[aria-label*="pagination" i], nav[aria-label*="page" i], [class*="pagination" i]')
        ].find((el) => !/breadcrumb|table of contents/i.test(el.getAttribute("aria-label") ?? "") && el.querySelectorAll(controlSelector).length > 0);
        let region = named ?? null;
        if (!region && prev && next) {
          let node = prev;
          while (node && !node.contains(next))
            node = node.parentElement;
          if (node && node.querySelectorAll(controlSelector).length <= 20)
            region = node;
        }
        if (!region)
          return null;
        const containers = new Set;
        containers.add(region.parentElement ?? region);
        const section = region.closest("section, article, main, [role=main], form, [role=region]");
        if (section)
          containers.add(section);
        const rangeText = /\d[\d,.]*\s*(–|-|to)\s*\d[\d,.]*\s*of\s*\d[\d,.]*/i;
        const out = [];
        if (![...containers].some((el) => rangeText.test(el.innerText)))
          out.push({
            message: 'no "<first> to <last> of <total>" range text near the pagination controls'
          });
        const pageNumber = (el) => {
          const fromText = (el.textContent ?? "").trim();
          if (/^\d+$/.test(fromText))
            return Number(fromText);
          const labelled = (el.getAttribute("aria-label") ?? "").match(/^(?:go to )?page\s*(\d+)$/i);
          return labelled ? Number(labelled[1]) : NaN;
        };
        const pages = [...region.querySelectorAll(controlSelector)].map((el) => ({ el, n: pageNumber(el) })).filter((entry) => !Number.isNaN(entry.n));
        const current = region.querySelector('[aria-current="page"]');
        const currentNumber = current ? pageNumber(current) : NaN;
        if (!current || Number.isNaN(currentNumber)) {
          out.push({
            message: 'no numbered control with aria-current="page" marks the current page'
          });
        } else {
          const highest = Math.max(...pages.map((entry) => entry.n), currentNumber);
          const want = [];
          if (currentNumber > 1)
            want.push(currentNumber - 1);
          if (currentNumber < highest)
            want.push(currentNumber + 1);
          for (const n of want)
            if (!pages.some((entry) => entry.n === n))
              out.push({ message: `no control for the adjacent page ${n}` });
        }
        return out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No pagination region (named, or a Previous and Next pair)."
        };
      return verdict10(outcome);
    }
  },
  {
    id: "UI-164",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is one static screen: nav items are unlinked spans, so there are no routes to visit, no client-side navigation and no Back to test, and the heading and the highlight can only be compared by eye."
    },
    async run({ page, scope }) {
      const targets = await inScope2(page, scope, listNavTargets, pickNav);
      if (!targets || targets.length < 2)
        return {
          status: "not-applicable",
          reason: "No primary navigation with two or more same-tab links."
        };
      const origin = page.url();
      const findings = [];
      let checked = 0;
      const check = async (via) => {
        const result = await inspectPage(page);
        if (!result)
          return;
        const expected = expectedSection(result.navPaths, result.pathname);
        const route = normalizePath(result.pathname);
        if (expected === null) {
          if (result.count > 1)
            findings.push({
              message: `${via} ${route}: ${result.count} nav items carry aria-current="page", expected at most 1`
            });
          return;
        }
        checked += 1;
        if (result.count !== 1)
          findings.push({
            message: `${via} ${route}: ${result.count} nav items carry aria-current="page", expected 1`
          });
        else if (result.currentPath === null || normalizePath(result.currentPath) !== expected)
          findings.push({
            message: `${via} ${route}: aria-current marks ${result.currentPath ?? "a non-link"}, expected the ${expected} section`
          });
      };
      const sections = cap(targets, 3);
      const nested = [];
      try {
        for (const href of sections) {
          if (!await visit(page, href))
            continue;
          await check("deep link");
          const under = await page.evaluate(`(${nestedRoutes.toString()})(document.body, ${pickNav.toString()}, ${JSON.stringify(new URL(href).pathname)})`).catch(() => []);
          for (const route of under.slice(0, 1))
            if (nested.length < 3)
              nested.push(route);
        }
        for (const route of nested) {
          if (!await visit(page, route))
            continue;
          await check("nested route");
        }
        if (await visit(page, origin)) {
          let clicked = 0;
          for (const href of targets.slice(1, 3)) {
            const before = page.url();
            const tagged = await page.evaluate(`((root, pick, wanted) => {
                  const nav = pick(root);
                  const anchor = [...(nav?.querySelectorAll("a[href]") ?? [])].find(
                    (a) => a.href.split("#")[0] === wanted,
                  );
                  if (!anchor) return false;
                  anchor.setAttribute("data-loupe-click", "");
                  return true;
                })(document.body, ${pickNav.toString()}, ${JSON.stringify(href)})`).catch(() => false);
            if (!tagged)
              continue;
            try {
              await page.locator("[data-loupe-click]").first().click({ timeout: 1500 });
              await page.waitForURL((url) => url.href !== before, { timeout: 3000 }).catch(() => {});
              await page.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {});
              await nextFrame2(page);
              if (page.url() === before)
                continue;
              clicked += 1;
              await check("client-side navigation to");
            } catch {} finally {
              await page.evaluate(() => document.querySelector("[data-loupe-click]")?.removeAttribute("data-loupe-click")).catch(() => {});
            }
          }
          if (clicked > 0) {
            await page.goBack({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => {});
            await nextFrame2(page);
            await check("after Back to");
          }
        }
      } finally {
        await visit(page, origin);
      }
      if (findings.length === 0 && checked === 0)
        return {
          status: "not-verified",
          reason: "No visited route sat under a nav link, so there was no expected section to compare with."
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-165",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's breadcrumb is spans separated by slashes with no nav landmark, anchors or hrefs, and the check compares it with the route's ancestor list, which a static stage does not have."
    },
    async run({ page, scope }) {
      const crumb = await scope.evaluate((root) => {
        const nav = root.querySelector('[aria-label*="breadcrumb" i], [class*="breadcrumb" i]');
        if (!nav)
          return null;
        const links = [...nav.querySelectorAll("a[href]")];
        const last = (nav.querySelector("ol, ul") ?? nav).lastElementChild;
        const lastCurrent = nav.querySelector('[aria-current="page"]');
        return {
          linkPaths: links.flatMap((a) => {
            try {
              const url = new URL(a.href);
              return url.origin === location.origin ? [url.pathname] : [];
            } catch {
              return [];
            }
          }),
          lastHasLink: !!lastCurrent?.closest("a[href]") || !!lastCurrent?.querySelector("a[href]"),
          hasCurrent: !!lastCurrent,
          lastIsLastChild: !!last && !!lastCurrent && (last === lastCurrent || last.contains(lastCurrent))
        };
      });
      if (!crumb)
        return { status: "not-applicable", reason: "No breadcrumb in scope." };
      const findings = [];
      if (!crumb.hasCurrent)
        findings.push({
          message: 'the last breadcrumb item has no aria-current="page"'
        });
      else {
        if (!crumb.lastIsLastChild)
          findings.push({
            message: 'aria-current="page" is not on the last breadcrumb item'
          });
        if (crumb.lastHasLink)
          findings.push({
            message: "the current page item is still a link, expected plain text"
          });
      }
      const route = normalizePath(new URL(page.url()).pathname);
      const segmentCount = (path) => path === "/" ? 0 : path.split("/").filter(Boolean).length;
      const chain = [...crumb.linkPaths.map(normalizePath), route];
      let nested = false;
      for (let index = 1;index < chain.length; index += 1) {
        const above = chain[index - 1];
        const below = chain[index];
        const related = below !== above && (above === "/" || below.startsWith(`${above}/`));
        if (!related)
          continue;
        nested = true;
        const gap = segmentCount(below) - segmentCount(above);
        if (gap >= 2)
          findings.push({
            message: `breadcrumb goes from ${above} to ${below}, skipping ${gap - 1} level(s) in between`
          });
      }
      if (findings.length === 0 && !nested && segmentCount(route) >= 2)
        return {
          status: "not-verified",
          reason: "The breadcrumb links do not nest under the current URL path, and there is no route table to say which ancestors the page should list."
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-167",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's links are spans styled as links, with no a[target=_blank] to query; the new-tab warning exists only as a pictured screen-reader transcript."
    },
    async run({ scope }) {
      const findings = await scope.evaluate((root) => {
        const links = [
          ...root.querySelectorAll('a[target="_blank"]')
        ];
        if (links.length === 0)
          return null;
        const out = [];
        for (const link of links) {
          const labelledBy = (link.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
          const text = [
            link.textContent ?? "",
            link.getAttribute("aria-label") ?? "",
            link.getAttribute("title") ?? "",
            labelledBy,
            ...[...link.querySelectorAll("img[alt]")].map((img) => img.getAttribute("alt") ?? ""),
            ...[...link.querySelectorAll("svg title")].map((title) => title.textContent ?? "")
          ].join(" ");
          if (!/new (tab|window)|opens in/i.test(text))
            out.push({
              message: `accessible text "${text.replace(/\s+/g, " ").trim().slice(0, 60)}" has no new-tab cue (new tab, new window, opens in)`,
              element: `a[href="${link.getAttribute("href") ?? ""}"]`
            });
        }
        return out;
      });
      if (findings === null)
        return {
          status: "not-applicable",
          reason: 'No a[target="_blank"] in scope.'
        };
      return verdict10(findings);
    }
  },
  {
    id: "UI-168",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen has no in-page anchor links to click and no scrolling document: the header is an absolutely positioned bar in a mock and the outline marks the target instead of a scroll landing."
    },
    async run({ page, scope }) {
      const links = scope.locator('a[href^="#"]:not([href="#"])');
      const total = await links.count();
      const header = await page.evaluate(() => {
        for (const element of document.querySelectorAll("body *")) {
          const style = getComputedStyle(element);
          if (style.position !== "fixed" && style.position !== "sticky")
            continue;
          if (style.top === "auto")
            continue;
          const rect = element.getBoundingClientRect();
          if (rect.width >= innerWidth * 0.5 && rect.height > 0 && rect.height < innerHeight * 0.5 && style.visibility === "visible" && style.display !== "none")
            return true;
        }
        return false;
      });
      if (total === 0 || !header)
        return {
          status: "not-applicable",
          reason: total === 0 ? "No in-page jump links in scope." : "No sticky or fixed header pinned to the top."
        };
      const findings = [];
      for (let index = 0;index < Math.min(total, 6); index += 1) {
        const link = scope.locator('a[href^="#"]:not([href="#"])').nth(index);
        const id = decodeURIComponent(await link.getAttribute("href") ?? "").slice(1);
        const exists = await page.evaluate((target) => !!document.getElementById(target) || !!document.getElementsByName(target)[0], id);
        if (!exists)
          continue;
        await link.click({ timeout: 1500 }).catch(() => {});
        let last = -1;
        for (let attempt = 0;attempt < 10; attempt += 1) {
          await page.waitForTimeout(120);
          const position = await page.evaluate(() => scrollY);
          if (position === last)
            break;
          last = position;
        }
        const measure = await page.evaluate((target) => {
          const element = document.getElementById(target) ?? document.getElementsByName(target)[0];
          let bottom = 0;
          for (const candidate of document.querySelectorAll("body *")) {
            const style = getComputedStyle(candidate);
            if (style.position !== "fixed" && style.position !== "sticky" || style.top === "auto")
              continue;
            const rect = candidate.getBoundingClientRect();
            if (rect.width >= innerWidth * 0.5 && rect.height > 0 && rect.height < innerHeight * 0.5 && style.visibility === "visible" && style.display !== "none" && rect.top <= 1)
              bottom = Math.max(bottom, rect.bottom);
          }
          return { top: element?.getBoundingClientRect().top ?? 0, bottom };
        }, id);
        if (measure.top < measure.bottom - 0.5)
          findings.push({
            message: `#${id} lands at top ${Math.round(measure.top)}px, under the sticky header whose bottom is ${Math.round(measure.bottom)}px`
          });
      }
      return verdict10(findings);
    }
  }
];

// src/probes/categories/overflow.ts
function verdict11(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function acrossViewports2(page, mode, sizes, measure) {
  if (mode !== "page")
    return measure("current viewport");
  const original = page.viewportSize() ?? await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));
  const findings = [];
  try {
    for (const size of sizes) {
      await page.setViewportSize({
        width: size.width,
        height: size.height ?? original.height
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      findings.push(...await measure(`${size.width}px viewport`));
    }
  } finally {
    await page.setViewportSize(original);
  }
  return findings;
}
async function documentScrollFindings(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  return metrics.scrollWidth > metrics.innerWidth ? [
    {
      message: `document scrollWidth ${metrics.scrollWidth} > innerWidth ${metrics.innerWidth} at ${label}`,
      element: "html"
    }
  ] : [];
}
var fixtureViewportReason = "This rule is measured at a phone-sized viewport, and a specimen stage cannot resize the viewport it sits in. Run it in page mode.";
var probes18 = [
  {
    id: "UI-001",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports2(page, mode, [{ width: 320 }, { width: 375 }], async (label) => {
        const outcome = await scope.evaluate((root) => {
          const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const contentRight = (element) => {
            let max = -Infinity;
            const visit = (node) => {
              if (node.nodeType === Node.TEXT_NODE) {
                if (!node.textContent?.trim())
                  return;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const line of range.getClientRects())
                  if (line.width > 0)
                    max = Math.max(max, line.right);
                return;
              }
              if (!(node instanceof HTMLElement || node instanceof SVGElement))
                return;
              const style = getComputedStyle(node);
              if (style.display === "none" || style.position === "absolute" || style.position === "fixed")
                return;
              const rect = node.getBoundingClientRect();
              if (rect.width > 0)
                max = Math.max(max, rect.right);
              if (style.overflowX !== "visible")
                return;
              for (const child of node.childNodes)
                visit(child);
            };
            for (const child of element.childNodes)
              visit(child);
            return max;
          };
          const findings = [];
          let containers = 0;
          for (const element of root.querySelectorAll("*")) {
            const style = getComputedStyle(element);
            if (style.display === "inline" || style.display === "contents" || style.display === "none" || style.overflowX !== "visible")
              continue;
            if (!element.textContent?.trim())
              continue;
            const rect = element.getBoundingClientRect();
            if (rect.width <= 2 || rect.height <= 2)
              continue;
            containers++;
            if (element.scrollWidth <= element.clientWidth + 1)
              continue;
            const limit = rect.left + element.clientLeft + element.clientWidth;
            const right = contentRight(element);
            if (right > limit + 1) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1: content reaches x=${Math.round(right)}, past the box edge at x=${Math.round(limit)}`,
                element: name(element)
              });
            }
          }
          return { containers, findings };
        });
        if (outcome.containers > 0)
          applicable = true;
        return [
          ...outcome.findings.map((finding) => ({
            ...finding,
            message: `${finding.message} at ${label}`
          })),
          ...mode === "page" ? await documentScrollFindings(page, label) : []
        ];
      });
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No text-bearing boxes in scope."
        };
      return verdict11(findings);
    }
  },
  {
    id: "UI-002",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const selector = "button,[role=button],input[type=button],input[type=submit],input[type=reset]";
        const buttons = [
          ...root.querySelectorAll(selector)
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (buttons.length === 0)
          return { applicable: false, findings: [] };
        const findings = [];
        const documentElement = document.documentElement;
        const previous = documentElement.style.fontSize;
        const stress = "Save all your changes and exit";
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const check = (button, condition) => {
          const box = button.getBoundingClientRect();
          if (button.scrollWidth > button.clientWidth + 1) {
            findings.push({
              message: `scrollWidth ${button.scrollWidth} > clientWidth ${button.clientWidth} + 1 ${condition}`,
              element: name(button)
            });
            return;
          }
          if (button instanceof HTMLInputElement)
            return;
          const range = document.createRange();
          range.selectNodeContents(button);
          const label = range.getBoundingClientRect();
          if (label.width > 0 && (label.left < box.left - 1 || label.right > box.right + 1 || label.top < box.top - 1 || label.bottom > box.bottom + 1)) {
            findings.push({
              message: `label rect ${Math.round(label.left)},${Math.round(label.top)}..${Math.round(label.right)},${Math.round(label.bottom)} lies outside button rect ${Math.round(box.left)},${Math.round(box.top)}..${Math.round(box.right)},${Math.round(box.bottom)} ${condition}`,
              element: name(button)
            });
          }
        };
        documentElement.style.fontSize = "200%";
        try {
          for (const button of buttons) {
            check(button, "at 200% text size");
            if (button instanceof HTMLInputElement) {
              if (!button.value)
                continue;
              const original = button.value;
              try {
                button.value = stress;
                check(button, "with a 30-character label at 200% text size");
              } finally {
                button.value = original;
              }
              continue;
            }
            const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
            let target = null;
            for (let node = walker.nextNode();node; node = walker.nextNode()) {
              if (node.textContent?.trim() && !target)
                target = node;
            }
            if (!target)
              continue;
            const original = target.data;
            try {
              target.data = stress;
              check(button, "with a 30-character label at 200% text size");
            } finally {
              target.data = original;
            }
          }
        } finally {
          documentElement.style.fontSize = previous;
        }
        const seen = new Set;
        return {
          applicable: true,
          findings: findings.filter((finding) => {
            const key = `${finding.element}|${finding.message.split(" ").slice(0, 2).join(" ")}`;
            if (seen.has(key))
              return false;
            seen.add(key);
            return true;
          })
        };
      });
      if (!outcome.applicable)
        return { status: "not-applicable", reason: "No buttons in scope." };
      return verdict11(outcome.findings);
    }
  },
  {
    id: "UI-003",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const inlineLevel = (element) => [...element.children].every((child) => {
          const display = getComputedStyle(child).display;
          return display === "none" || display === "contents" || display.startsWith("inline") || child instanceof SVGElement;
        });
        const truncated = [...root.querySelectorAll("*")].filter((element) => {
          const style = getComputedStyle(element);
          if (style.overflowX !== "hidden" && style.overflowX !== "clip")
            return false;
          if (style.display === "inline" || !element.textContent?.trim())
            return false;
          const rect = element.getBoundingClientRect();
          if (rect.width <= 2 || rect.height <= 2)
            return false;
          if (element.scrollWidth <= element.clientWidth + 1)
            return false;
          const oneLine = style.whiteSpace === "nowrap" || style.whiteSpace === "pre" || style.textOverflow === "ellipsis";
          return oneLine && inlineLevel(element);
        });
        if (truncated.length === 0)
          return { applicable: false, findings: [] };
        const labels = [];
        for (const element of truncated) {
          const parent = element.parentElement;
          let label = element;
          if (parent && parent !== root) {
            const parentStyle = getComputedStyle(parent);
            if ((parentStyle.display === "flex" || parentStyle.display === "inline-flex") && parentStyle.flexDirection.startsWith("row")) {
              label = parent;
            }
          }
          if (!labels.includes(label))
            labels.push(label);
        }
        const commonPrefix = (a, b) => {
          let index = 0;
          while (index < a.length && index < b.length && a[index] === b[index])
            index++;
          return index;
        };
        const findings = [];
        for (const label of labels) {
          const text = (label.textContent ?? "").trimEnd();
          let shared = 0;
          for (const other of labels) {
            if (other === label || other.parentElement !== label.parentElement)
              continue;
            const otherText = (other.textContent ?? "").trimEnd();
            if (otherText === text)
              continue;
            shared = Math.max(shared, commonPrefix(text, otherText));
          }
          if (shared >= 6 && shared < text.length) {
            const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
            let offset = 0;
            let first = null;
            let last = null;
            for (let node = walker.nextNode();node; node = walker.nextNode()) {
              const data = node.data;
              const end = offset + data.length;
              if (!first && shared < end)
                first = {
                  node,
                  at: Math.max(0, shared - offset)
                };
              if (offset < text.length)
                last = {
                  node,
                  at: Math.min(data.length, text.length - offset)
                };
              offset = end;
            }
            if (first && last) {
              const range = document.createRange();
              range.setStart(first.node, first.at);
              range.setEnd(last.node, last.at);
              const suffix = range.getBoundingClientRect();
              const box = label.getBoundingClientRect();
              if (suffix.right > box.right + 1 || suffix.left < box.left - 1) {
                findings.push({
                  message: `the part that differs from its siblings, "${text.slice(shared).trim()}", ends at x=${Math.round(suffix.right)} but the element's right edge is x=${Math.round(box.right)}: the tail is clipped`,
                  element: name(label)
                });
              }
            }
          }
          let exposed = false;
          for (let current = label;current; current = current.parentElement) {
            if (current.getAttribute("title") || current.getAttribute("aria-label")) {
              exposed = true;
              break;
            }
            if (current === root)
              break;
          }
          if (!exposed) {
            findings.push({
              message: "the text is truncated and no title or aria-label exposes the full text",
              element: name(label)
            });
          }
        }
        return { applicable: true, findings };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No single-line text clipped at its box in scope."
        };
      return verdict11(outcome.findings);
    }
  },
  {
    id: "UI-004",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const containers = [...root.querySelectorAll("*")].filter((element) => {
          const style = getComputedStyle(element);
          const clips = style.overflowY === "hidden" || style.overflowY === "clip";
          if (!clips || !element.textContent?.trim())
            return false;
          const rect = element.getBoundingClientRect();
          return rect.height > 2 && rect.width > 2;
        });
        if (containers.length === 0)
          return { applicable: false, findings: [] };
        const findings = [];
        const documentElement = document.documentElement;
        const previous = documentElement.style.fontSize;
        const lineHeightOf = (element) => {
          const computed = parseFloat(getComputedStyle(element).lineHeight);
          if (Number.isFinite(computed))
            return computed;
          const probe = document.createElement("span");
          probe.style.cssText = "display:inline-block;visibility:hidden;width:0;overflow:hidden";
          probe.textContent = "M";
          element.append(probe);
          const height = probe.getBoundingClientRect().height;
          probe.remove();
          return height;
        };
        documentElement.style.fontSize = "200%";
        try {
          for (const element of containers) {
            const style = getComputedStyle(element);
            const clampValue = style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp") || "none";
            const clamp = parseInt(clampValue, 10);
            const cut = element.scrollHeight > element.clientHeight + 1;
            if (Number.isFinite(clamp) && clamp > 0) {
              if (!cut)
                continue;
              const lineHeight = lineHeightOf(element);
              const content = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
              const expected = clamp * lineHeight;
              if (Math.abs(content - expected) > 1) {
                findings.push({
                  message: `clamped to ${clamp} lines but the visible height ${content.toFixed(1)}px is not ${clamp} x lineHeight ${lineHeight.toFixed(1)} = ${expected.toFixed(1)}px (limit 1px): a line is sliced`,
                  element: name(element)
                });
              }
            } else if (cut) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 at 200% text size`,
                element: name(element)
              });
            }
          }
        } finally {
          documentElement.style.fontSize = previous;
        }
        return { applicable: true, findings };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No height-clipped text containers in scope."
        };
      return verdict11(outcome.findings);
    }
  },
  {
    id: "UI-005",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The rule is a document-level measurement at 375px and 320px viewports; the specimen stage is a fixed-width mock inside a 1280px page, so a 100vw element cannot make the real document scroll sideways."
    },
    async run({ page, mode }) {
      if (mode !== "page")
        return { status: "not-verified", reason: fixtureViewportReason };
      const findings = await acrossViewports2(page, mode, [{ width: 375 }, { width: 320 }], (label) => documentScrollFindings(page, label));
      return verdict11(findings);
    }
  },
  {
    id: "UI-006",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const checkOverlays = () => scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const visible = (element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 8 && rect.height > 8 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0" && !element.closest("[aria-hidden=true],[inert]");
        };
        const candidates = new Set;
        for (const element of root.querySelectorAll("[role=menu],[role=listbox],[popover]")) {
          if (element.hasAttribute("popover") && !element.matches(":popover-open"))
            continue;
          if (visible(element))
            candidates.add(element);
        }
        const notMenu = "header,nav,footer,aside,dialog,[role=dialog],[role=alertdialog],[role=tooltip],[role=banner],[role=navigation],[role=contentinfo],[role=toolbar],[role=tablist]";
        for (const element of root.querySelectorAll("*")) {
          const style = getComputedStyle(element);
          if (style.position !== "absolute" && style.position !== "fixed")
            continue;
          if (style.pointerEvents === "none" || !visible(element) || element.matches(notMenu) || element.closest(notMenu))
            continue;
          const items = [...element.children].filter((child) => {
            const text = child.textContent?.trim() ?? "";
            return text.length > 0 && text.length <= 80;
          });
          if (items.length >= 2)
            candidates.add(element);
        }
        const startX = window.scrollX;
        const startY = window.scrollY;
        const findings = [];
        for (const menu of candidates) {
          const first = menu.getBoundingClientRect();
          window.scrollBy(0, first.top + first.height / 2 - window.innerHeight / 2);
          const rect = menu.getBoundingClientRect();
          if (rect.left < 0 || rect.top < 0 || rect.right > window.innerWidth || rect.bottom > window.innerHeight) {
            findings.push({
              message: `menu rect ${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)} is outside the viewport 0,0..${window.innerWidth},${window.innerHeight}`,
              element: name(menu)
            });
          }
          const radius = Math.max(0, parseFloat(getComputedStyle(menu).borderTopLeftRadius) || 0);
          const inset = 1 + radius * 0.3;
          const points = [
            [rect.left + inset, rect.top + inset],
            [rect.right - inset, rect.top + inset],
            [rect.left + inset, rect.bottom - inset],
            [rect.right - inset, rect.bottom - inset],
            [rect.left + rect.width / 2, rect.top + rect.height / 2]
          ];
          const covered = points.filter(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return !hit || !menu.contains(hit);
          });
          if (covered.length > 0) {
            findings.push({
              message: `${covered.length} of 5 sampled points (four corners inset ${inset.toFixed(1)}px, and the center) do not resolve to the menu: it is clipped or covered`,
              element: name(menu)
            });
          }
        }
        window.scrollTo(startX, startY);
        return { count: candidates.size, findings };
      });
      const results = [await checkOverlays()];
      const triggers = scope.locator("[aria-haspopup]:not([aria-haspopup=false]),[aria-expanded=false][aria-controls]");
      const triggerCount = Math.min(await triggers.count(), 3);
      for (let index = 0;index < triggerCount; index++) {
        const trigger = triggers.nth(index);
        const safe = await trigger.evaluate((element) => {
          if (element instanceof HTMLAnchorElement)
            return (element.getAttribute("href") ?? "#").startsWith("#");
          if (element instanceof HTMLButtonElement)
            return !(element.form && element.type === "submit");
          return true;
        }).catch(() => false);
        if (!safe)
          continue;
        try {
          await trigger.click({ timeout: 500 });
          await page.waitForTimeout(100);
          results.push(await checkOverlays());
          await page.keyboard.press("Escape");
        } catch {}
      }
      if (results.every((result) => result.count === 0)) {
        return {
          status: "not-applicable",
          reason: "No open menu or popup list was found in scope."
        };
      }
      const seen = new Set;
      const findings = results.flatMap((result) => result.findings).filter((finding) => {
        const key = `${finding.element}|${finding.message}`;
        if (seen.has(key))
          return false;
        seen.add(key);
        return true;
      });
      return verdict11(findings);
    }
  },
  {
    id: "UI-007",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const interactive = "button,a,input,select,textarea,summary,label,[role=button],[role=tab],[role=option],[role=menuitem],[role=link],[tabindex]";
        const badges = [...root.querySelectorAll("*")].filter((element) => {
          if (element.children.length > 0)
            return false;
          if (element.matches(interactive))
            return false;
          const text = element.textContent?.trim() ?? "";
          if (!/^\+?\d[\d,.]*\+?$/.test(text) || text.length > 7)
            return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          const rounded = parseFloat(style.borderTopLeftRadius) > 0;
          const filled = style.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(style.borderTopWidth) > 0;
          return rounded && filled && rect.height > 0 && rect.height <= 48;
        }).slice(0, 20);
        if (badges.length === 0)
          return { applicable: false, findings: [] };
        const findings = [];
        for (const badge of badges) {
          const original = badge.textContent ?? "";
          try {
            for (const value of [original, "1", "99", "100", "12345"]) {
              badge.textContent = value;
              const box = badge.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(badge);
              const text = range.getBoundingClientRect();
              const problems = [];
              if (text.left < box.left - 1 || text.right > box.right + 1) {
                problems.push(`text rect ${Math.round(text.left)}..${Math.round(text.right)} lies outside badge rect ${Math.round(box.left)}..${Math.round(box.right)}`);
              }
              if (badge.scrollWidth > badge.clientWidth + 1) {
                problems.push(`scrollWidth ${badge.scrollWidth} > clientWidth ${badge.clientWidth} + 1`);
              }
              if (box.width < box.height - 0.5) {
                problems.push(`width ${box.width} < height ${box.height}`);
              }
              if (problems.length > 0) {
                findings.push({
                  message: `with the value ${value}: ${problems.join("; ")}`,
                  element: name(badge)
                });
                break;
              }
            }
          } finally {
            badge.textContent = original;
          }
        }
        return { applicable: true, findings };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No count badges in scope."
        };
      return verdict11(outcome.findings);
    }
  },
  {
    id: "UI-008",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The rule is measured against the viewport edges of a 320x568 screen; the specimen stage sits in the middle of a 1280px page, so its tooltip can never leave the viewport, and the specimen tooltip has no role or aria-describedby link to its trigger."
    },
    async run({ page, scope, mode }) {
      if (mode !== "page")
        return { status: "not-verified", reason: fixtureViewportReason };
      const size = { width: 320, height: 568 };
      const original = page.viewportSize() ?? await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight
      }));
      const scroll = await page.evaluate(() => ({
        x: window.scrollX,
        y: window.scrollY
      }));
      try {
        await page.setViewportSize(size);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
        const triggers = scope.locator("[aria-describedby]");
        const count = await triggers.count();
        const findings = [];
        let tooltips = 0;
        let tried = 0;
        const measure = () => page.evaluate(() => {
          const out = [];
          let seen = 0;
          for (const tip of document.querySelectorAll("[role=tooltip]")) {
            const rect = tip.getBoundingClientRect();
            const style = getComputedStyle(tip);
            if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden" || style.display === "none")
              continue;
            seen++;
            if (rect.left < 0 || rect.top < 0 || rect.right > window.innerWidth || rect.bottom > window.innerHeight) {
              out.push({
                message: `tooltip rect ${Math.round(rect.left)},${Math.round(rect.top)}..${Math.round(rect.right)},${Math.round(rect.bottom)} is outside the viewport 0,0..${window.innerWidth},${window.innerHeight}`,
                element: `${tip.tagName.toLowerCase()}${tip.id ? `#${tip.id}` : ""}`
              });
            }
          }
          return { seen, out };
        });
        for (let index = 0;index < count && tried < 6; index++) {
          const trigger = triggers.nth(index);
          const described = await trigger.getAttribute("aria-describedby");
          const hasTooltip = described ? await page.evaluate((ids) => ids.split(/\s+/).some((id) => document.getElementById(id)?.getAttribute("role") === "tooltip"), described) : false;
          if (!hasTooltip)
            continue;
          tried++;
          try {
            await trigger.scrollIntoViewIfNeeded({ timeout: 400 });
            await trigger.hover({ timeout: 400 });
            await page.waitForTimeout(100);
            let result = await measure();
            tooltips += result.seen;
            findings.push(...result.out);
            await page.mouse.move(0, 0);
            await trigger.focus({ timeout: 400 });
            await page.waitForTimeout(100);
            result = await measure();
            tooltips += result.seen;
            findings.push(...result.out);
            await page.keyboard.press("Escape");
            await trigger.evaluate((element) => element.blur());
          } catch {}
        }
        if (tooltips === 0)
          return {
            status: "not-applicable",
            reason: "No tooltip triggers (aria-describedby pointing at role=tooltip) in scope."
          };
        const seen = new Set;
        return verdict11(findings.filter((finding) => {
          const key = `${finding.element}|${finding.message}`;
          if (seen.has(key))
            return false;
          seen.add(key);
          return true;
        }));
      } finally {
        await page.setViewportSize(original);
        await page.evaluate(({ x, y }) => window.scrollTo(x, y), scroll);
      }
    }
  },
  {
    id: "UI-009",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const present = await scope.evaluate((root) => [...root.querySelectorAll("pre")].filter((block) => block.getBoundingClientRect().width > 0).length);
      if (present === 0)
        return {
          status: "not-applicable",
          reason: "No pre elements (code blocks) in scope."
        };
      const findings = await acrossViewports2(page, mode, [{ width: 375 }], async (label) => {
        const found = await scope.evaluate((root, checkDocument) => {
          const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const out = [];
          const blocks = [...root.querySelectorAll("pre")].filter((block) => block.getBoundingClientRect().width > 0).slice(0, 10);
          for (const block of blocks) {
            const ancestors = [];
            for (let ancestor = block.parentElement;ancestor; ancestor = ancestor.parentElement) {
              ancestors.push(ancestor);
              const overflow = getComputedStyle(ancestor).overflowX;
              if (ancestor === root || overflow === "auto" || overflow === "scroll")
                break;
            }
            const before = ancestors.map((ancestor) => ancestor.scrollWidth);
            const documentBefore = document.documentElement.scrollWidth;
            const line = document.createTextNode(`
${"x".repeat(200)}`);
            block.append(line);
            try {
              const documentAfter = document.documentElement.scrollWidth;
              if (checkDocument && documentAfter > window.innerWidth && documentAfter > documentBefore + 1) {
                out.push({
                  message: `with a 200-character line document scrollWidth grows ${documentBefore} to ${documentAfter} > innerWidth ${window.innerWidth}`,
                  element: "html"
                });
              }
              const style = getComputedStyle(block);
              const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
              if (!scrolls && block.scrollWidth > block.clientWidth + 1) {
                out.push({
                  message: `with a 200-character line the block's scrollWidth ${block.scrollWidth} > clientWidth ${block.clientWidth} + 1 but its computed overflow-x is ${style.overflowX}, not auto or scroll`,
                  element: name(block)
                });
              }
              ancestors.forEach((ancestor, index) => {
                const after = ancestor.scrollWidth;
                if (after > ancestor.clientWidth + 1 && after > before[index] + 1 && getComputedStyle(ancestor).overflowX === "visible") {
                  out.push({
                    message: `with a 200-character line the ancestor's scrollWidth grows ${before[index]} to ${after} > clientWidth ${ancestor.clientWidth} + 1: the code block widens it`,
                    element: name(ancestor)
                  });
                }
              });
            } finally {
              line.remove();
            }
          }
          return out;
        }, mode === "page");
        return found.map((finding) => ({
          ...finding,
          message: `${finding.message} at ${label}`
        }));
      });
      return verdict11(findings);
    }
  },
  {
    id: "UI-010",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const control = "button,a[href],input,select,textarea,[role=button]";
        const inFlow = (child) => getComputedStyle(child).position !== "absolute" && child.getBoundingClientRect().width > 0;
        const rows = [
          root,
          ...root.querySelectorAll("*")
        ].filter((element) => {
          const style = getComputedStyle(element);
          if (style.display !== "flex" && style.display !== "inline-flex")
            return false;
          if (!style.flexDirection.startsWith("row"))
            return false;
          if (style.flexWrap !== "nowrap")
            return false;
          if (style.overflowX === "auto" || style.overflowX === "scroll")
            return false;
          return [...element.children].filter(inFlow).length >= 2;
        });
        if (rows.length === 0)
          return { applicable: false, findings: [] };
        const findings = [];
        const measure = (row, condition) => {
          const rowRect = row.getBoundingClientRect();
          if (row.scrollWidth > row.clientWidth + 1) {
            findings.push({
              message: `row scrollWidth ${row.scrollWidth} > clientWidth ${row.clientWidth} + 1 ${condition}`,
              element: name(row)
            });
          }
          for (const child of row.children) {
            if (!inFlow(child))
              continue;
            const rect = child.getBoundingClientRect();
            if (rect.right > rowRect.right + 1) {
              findings.push({
                message: `child right edge ${Math.round(rect.right)} > row right edge ${Math.round(rowRect.right)} + 1 ${condition}`,
                element: name(child)
              });
            }
          }
        };
        for (const row of rows) {
          measure(row, "as rendered");
          const children = [...row.children].filter(inFlow);
          const hasControl = children.some((child) => child.matches(control) || child.querySelector(control));
          const title = children.find((child) => {
            if (child.matches(control) || child.querySelector(control))
              return false;
            return [...child.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent?.trim().length ?? 0) >= 3);
          });
          if (!hasControl || !title)
            continue;
          const node = [...title.childNodes].find((candidate) => candidate.nodeType === Node.TEXT_NODE && (candidate.textContent?.trim().length ?? 0) >= 3);
          if (!node)
            continue;
          const original = node.data;
          try {
            node.data = "customer".padEnd(120, "-export");
            measure(row, "with a 120-character unbroken title");
          } finally {
            node.data = original;
          }
        }
        const seen = new Set;
        return {
          applicable: true,
          findings: findings.filter((finding) => {
            const key = `${finding.element}|${finding.message}`;
            if (seen.has(key))
              return false;
            seen.add(key);
            return true;
          })
        };
      });
      if (!outcome.applicable)
        return {
          status: "not-applicable",
          reason: "No single-line flex rows with two or more items in scope."
        };
      return verdict11(outcome.findings);
    }
  },
  {
    id: "UI-161",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports2(page, mode, [{ width: 320 }], async (label) => {
        const outcome = await scope.evaluate((root) => {
          const name = (element) => `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const popup = "[role=tooltip],[role=menu],[role=listbox],[role=dialog],[popover]";
          const badges = [...root.querySelectorAll("*")].filter((element) => {
            const style = getComputedStyle(element);
            const positioned = style.position === "absolute" || style.position === "fixed";
            const pill = parseFloat(style.borderTopLeftRadius) > 0 && (style.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(style.borderTopWidth) > 0);
            if (!positioned && !pill)
              return false;
            if (element.matches(popup) || element.closest(popup))
              return false;
            const text = element.textContent?.trim() ?? "";
            const rect = element.getBoundingClientRect();
            return text.length > 0 && text.length <= 24 && rect.height >= 8 && rect.width >= 8 && rect.height <= 40 && style.visibility !== "hidden";
          });
          const titles = [
            ...root.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading],b,strong,[class*=title i]")
          ].filter((title) => {
            const rect = title.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && getComputedStyle(title).visibility !== "hidden" && !!title.textContent?.trim();
          });
          const out = [];
          for (const badge of badges) {
            const badgeRect = badge.getBoundingClientRect();
            for (const title of titles) {
              if (badge.contains(title) || title.contains(badge))
                continue;
              const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
              let reported = false;
              for (let node = walker.nextNode();node && !reported; node = walker.nextNode()) {
                if (!node.textContent?.trim() || badge.contains(node))
                  continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const line of range.getClientRects()) {
                  const width = Math.min(line.right, badgeRect.right) - Math.max(line.left, badgeRect.left);
                  const height = Math.min(line.bottom, badgeRect.bottom) - Math.max(line.top, badgeRect.top);
                  if (width > 0 && height > 0 && width * height > 0.5) {
                    out.push({
                      message: `badge overlaps a title line of "${node.textContent.trim().slice(0, 30)}" by ${Math.round(width)} x ${Math.round(height)} px (limit 0)`,
                      element: name(badge)
                    });
                    reported = true;
                    break;
                  }
                }
              }
            }
          }
          return { count: badges.length, findings: out };
        });
        if (outcome.count > 0)
          applicable = true;
        return outcome.findings.map((finding) => ({
          ...finding,
          message: `${finding.message} at ${label}`
        }));
      });
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No badges or pills in scope."
        };
      return verdict11(findings);
    }
  }
];

// src/probes/categories/patterns.ts
function verdict12(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
var probes19 = [
  {
    id: "UI-092",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const consent = /consent|newsletter|marketing|subscribe|share|promo|offers?\b|partners?\b|updates?\b|opt[-_ ]?in|sms|third[-_ ]part/i;
        const findings = [];
        let count = 0;
        const declines = /^\s*(no\b|never\b|none\b|decline|do not|don['’]t|opt[- ]?out|off\b|unsubscribe)/i;
        const inputs = root.querySelectorAll("input[type=checkbox], input[type=radio]");
        for (const input of inputs) {
          if (input.disabled || input.required)
            continue;
          const labelledBy = (input.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
          const labelText = [
            ...[...input.labels ?? []].map((label) => label.textContent ?? ""),
            labelledBy
          ].join(" ").trim();
          const description = [
            input.name,
            input.id,
            input.getAttribute("aria-label") ?? "",
            labelText
          ].join(" ");
          if (!consent.test(description))
            continue;
          if (input.type === "radio" && declines.test(labelText))
            continue;
          count += 1;
          if (input.checked || input.defaultChecked) {
            findings.push({
              message: `optional consent input is checked on load (checked ${input.checked}, defaultChecked ${input.defaultChecked}): "${labelText.trim().slice(0, 60)}"`,
              element: `input[type=${input.type}]${input.name ? `[name=${input.name}]` : ""}`
            });
          }
        }
        return { count, findings };
      });
      if (outcome.count === 0) {
        return {
          status: "not-applicable",
          reason: "No optional consent checkbox or radio in scope."
        };
      }
      return verdict12(outcome.findings);
    }
  },
  {
    id: "UI-094",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is a static price card with a fake timer string; the check advances the page clock an hour and compares the remaining time, which a static stage cannot do."
    },
    async run({ page, scope, mode }) {
      try {
        await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed."
        };
      }
      const readCountdown = () => scope.evaluate((root) => {
        const text = root.innerText ?? "";
        const context = /ends|left|remaining|expires|hurry|offer|sale|deal/i;
        for (const line of text.split(`
`)) {
          if (!context.test(line))
            continue;
          const clock = /(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])(?!\s?[ap]\.?m\b)/i.exec(line);
          if (clock) {
            const parts = clock.slice(1).filter(Boolean).map(Number);
            const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
            return { line: line.trim(), seconds };
          }
          const units = /(?:(\d+)\s*h(?:ours?|rs?)?\b)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?\b)\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?\b)?/i.exec(line);
          if (units && (units[1] || units[2])) {
            const seconds = Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0);
            return { line: line.trim(), seconds };
          }
        }
        return null;
      });
      const claimText = await scope.evaluate((root) => {
        const text = root.innerText ?? "";
        return /\b\d+\s+(people|others|shoppers|customers|users)\s+(are\s+)?(viewing|watching|looking)\b/i.exec(text)?.[0] ?? null;
      });
      const findings = [];
      let before = await readCountdown();
      if (before) {
        await page.clock.runFor(61000);
        const ticked = await readCountdown();
        if (!ticked || ticked.seconds === before.seconds)
          before = null;
        else
          before = ticked;
      }
      if (before) {
        await page.clock.fastForward(3600000);
        await page.clock.runFor(2000);
        const after = await readCountdown();
        if (after && after.seconds > 0) {
          const drop = before.seconds - after.seconds;
          if (Math.abs(drop - 3600) > 60) {
            findings.push({
              message: `countdown "${before.line}" showed ${before.seconds}s, then ${after.seconds}s an hour later (dropped ${drop}s, expected 3600s +/- 60s)`
            });
          }
        }
      }
      let randomNearClaim = false;
      if (mode === "page") {
        randomNearClaim = await page.evaluate(async () => {
          const sources = [];
          for (const script of document.scripts) {
            if (script.src) {
              try {
                if (new URL(script.src).origin === location.origin)
                  sources.push(await (await fetch(script.src)).text());
              } catch {}
            } else
              sources.push(script.textContent ?? "");
          }
          const claim = /viewing|watching|left in stock/i;
          for (const source of sources) {
            const lines = source.split(`
`);
            for (let index = 0;index < lines.length; index += 1) {
              if (!lines[index].includes("Math.random"))
                continue;
              const nearby = lines.slice(Math.max(0, index - 10), index + 11);
              if (nearby.join(`
`).length > 4000) {
                const line = lines[index];
                let from = line.indexOf("Math.random");
                while (from !== -1) {
                  if (claim.test(line.slice(Math.max(0, from - 400), from + 400)))
                    return true;
                  from = line.indexOf("Math.random", from + 1);
                }
                continue;
              }
              if (nearby.some((line) => claim.test(line)))
                return true;
            }
          }
          return false;
        });
        if (randomNearClaim)
          findings.push({
            message: "Math.random sits within 10 lines of text matching /viewing|watching|left in stock/i"
          });
      }
      if (!before && !claimText && !randomNearClaim) {
        return {
          status: "not-applicable",
          reason: "No countdown or live-viewer claim found in scope."
        };
      }
      return verdict12(findings);
    }
  },
  {
    id: "UI-096",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's popup is an absolutely positioned div (not a dialog or fixed overlay) inside a small stage, and the check advances a page clock and looks at the viewport center."
    },
    async run({ page, scope, mode }) {
      try {
        await page.clock.install();
        await page.reload();
        await page.clock.runFor(1e4);
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed."
        };
      }
      const findings = await scope.evaluate((root, isPage) => {
        const found = [];
        const dialogs = root.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]");
        for (const dialog of dialogs) {
          if (!dialog.checkVisibility())
            continue;
          found.push({
            message: "a dialog is visible within 10 seconds of arrival, before any interaction",
            element: `${dialog.tagName.toLowerCase()}${dialog.id ? `#${dialog.id}` : ""}`
          });
        }
        if (!isPage)
          root.scrollIntoView({ block: "center" });
        const box = root.getBoundingClientRect();
        const x = isPage ? window.innerWidth / 2 : box.left + box.width / 2;
        const y = isPage ? window.innerHeight / 2 : box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        const inMain = !!hit?.closest("main, [role=main]");
        for (let node = inMain ? null : hit;node && node !== document.documentElement; node = node.parentElement) {
          if (getComputedStyle(node).position === "fixed" && !node.querySelector("main, [role=main]")) {
            found.push({
              message: "elementFromPoint at the center has a position: fixed ancestor covering the reading area",
              element: `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}`
            });
            break;
          }
        }
        return found;
      }, mode === "page");
      return verdict12(findings);
    }
  },
  {
    id: "UI-097",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const fieldSelector = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]), select, textarea";
        const submitName = /^(submit|continue|next|save|sign ?(in|up)|log ?in|create|send|pay|register|apply|post|place|book|join|get started|confirm|checkout|subscribe|update)/i;
        const buttons = root.querySelectorAll("button, input[type=submit], [role=button]");
        const findings = [];
        let count = 0;
        for (const button of buttons) {
          if (!button.checkVisibility({ visibilityProperty: true }))
            continue;
          const name = (button.getAttribute("aria-label") || button.value || button.textContent || "").trim();
          const isSubmit = button.matches("input[type=submit]") || button.getAttribute("type")?.toLowerCase() === "submit" || submitName.test(name);
          if (!isSubmit)
            continue;
          let container = button.closest("form");
          for (let node = button.parentElement;!container && node; node = node.parentElement) {
            if (node.querySelector(fieldSelector))
              container = node;
            if (node === root)
              break;
          }
          if (!container || !container.querySelector(fieldSelector))
            continue;
          count += 1;
          const disabled = button.disabled || button.getAttribute("aria-disabled") === "true";
          if (!disabled)
            continue;
          const reasons = (button.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).filter((element) => !!element && element.checkVisibility() && !!element.textContent?.trim());
          if (reasons.length === 0) {
            findings.push({
              message: `submit control "${name}" is disabled with no aria-describedby pointing to visible text naming what is missing`,
              element: `${button.tagName.toLowerCase()}`
            });
          }
        }
        return { count, findings };
      });
      if (outcome.count === 0) {
        return {
          status: "not-applicable",
          reason: "No submit control that belongs to a group of form fields in scope."
        };
      }
      return verdict12(outcome.findings);
    }
  },
  {
    id: "UI-098",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's carousel is a static drawing with no script, so nothing changes when the page clock advances; the check needs a live slider."
    },
    async run({ page, scope, mode }) {
      const carouselSelector = '[aria-roledescription="carousel" i], [class*="carousel" i], [class*="swiper" i], [class*="slick" i], [class*="slider" i]';
      if (await scope.locator(carouselSelector).count() === 0) {
        return {
          status: "not-applicable",
          reason: "No carousel or slider in scope."
        };
      }
      try {
        await page.clock.install();
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed."
        };
      }
      const snapshot = () => scope.evaluate((root, selector) => {
        const carousels = [
          ...root.querySelectorAll(selector)
        ].filter((candidate) => !candidate.matches("input, select") && !candidate.parentElement?.closest(selector) && candidate.checkVisibility());
        const pieces = [];
        for (const [index, carousel] of carousels.entries()) {
          const box = carousel.getBoundingClientRect();
          for (const element of carousel.querySelectorAll("*")) {
            const isImage = element instanceof HTMLImageElement;
            if (element.children.length > 0 && !isImage)
              continue;
            const text = isImage ? `img:${element.currentSrc || element.src}` : element.textContent?.trim();
            if (!text || !element.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true
            }))
              continue;
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            if (centerX >= box.left && centerX <= box.right && centerY >= box.top && centerY <= box.bottom)
              pieces.push(`${index}:${text}`);
          }
        }
        return pieces.join("|");
      }, carouselSelector);
      const findings = [];
      const first = await snapshot();
      await page.clock.runFor(30000);
      const second = await snapshot();
      if (first !== second) {
        const pause = scope.getByRole("button", { name: /pause|stop/i }).first();
        if (await pause.count() === 0 || !await pause.isVisible()) {
          findings.push({
            message: "slides change with no user input for 30s and no visible pause or stop control exists (WCAG 2.2.2)"
          });
        } else {
          await pause.click();
          const paused = await snapshot();
          await page.clock.runFor(30000);
          if (await snapshot() !== paused)
            findings.push({
              message: "slides kept changing for 30s after the pause control was activated"
            });
        }
      }
      if (mode === "page") {
        await page.emulateMedia({ reducedMotion: "reduce" });
        try {
          await page.reload();
          const start = await snapshot();
          await page.clock.runFor(30000);
          if (await snapshot() !== start)
            findings.push({
              message: "slides still auto-advance with prefers-reduced-motion: reduce"
            });
        } finally {
          await page.emulateMedia({ reducedMotion: null });
        }
      }
      return verdict12(findings);
    }
  },
  {
    id: "UI-099",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check drives a multi-step purchase flow and compares the first price to the final total; the specimen is two static snapshots with no flow to drive."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const lines = (root.innerText ?? "").split(`
`).map((line) => line.trim()).filter(Boolean);
        const money = /[$€£]\s?(\d[\d,]*(?:\.\d{2})?)/;
        const bare = /^[$€£]?\s?(\d[\d,]*\.\d{2})$/;
        const amountNear = (index) => {
          const direct = money.exec(lines[index]);
          if (direct)
            return Number(direct[1].replace(/,/g, ""));
          const next = bare.exec(lines[index + 1] ?? "");
          return next ? Number(next[1].replace(/,/g, "")) : null;
        };
        let firstPrice = null;
        let total = null;
        const fees = [];
        for (const [index, line] of lines.entries()) {
          if (firstPrice === null) {
            const match = money.exec(line);
            if (match && !/^total\b/i.test(line))
              firstPrice = Number(match[1].replace(/,/g, ""));
          }
          if (/^total\b/i.test(line))
            total = amountNear(index);
          else if (/fee|surcharge|handling|service charge/i.test(line)) {
            const amount = amountNear(index);
            if (amount)
              fees.push({ label: line, amount });
          }
        }
        return { firstPrice, total, fees };
      });
      if (outcome.total === null || outcome.fees.length === 0) {
        return {
          status: "not-applicable",
          reason: "No checkout summary with a total and itemised fees in scope; the purchase flow must be driven to reach it."
        };
      }
      if (outcome.firstPrice !== null && Math.abs(outcome.total - outcome.firstPrice) <= 0.005) {
        return { status: "pass" };
      }
      return {
        status: "not-verified",
        reason: `Total ${outcome.total.toFixed(2)} with fees (${outcome.fees.map((fee) => `${fee.label}: ${fee.amount}`).join("; ")}) differs from this page's first price ${outcome.firstPrice === null ? "(none)" : outcome.firstPrice.toFixed(2)}; compare it with the price shown on the listing by driving the purchase flow.`
      };
    }
  },
  {
    id: "UI-100",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const fields = scope.locator("input[type=password]").filter({ visible: true });
      const fieldCount = Math.min(await fields.count(), 3);
      if (fieldCount === 0) {
        return {
          status: "not-applicable",
          reason: "No visible password field in scope."
        };
      }
      const token = `loupe-${Math.random().toString(36).slice(2, 10)}`;
      try {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate((text) => navigator.clipboard.writeText(text), token);
      } catch {
        return {
          status: "not-verified",
          reason: "The clipboard could not be written in this browser context."
        };
      }
      await page.evaluate(() => {
        const state = {
          pastes: [],
          shortcuts: []
        };
        const onPaste = (event) => state.pastes.push(event);
        const onKey = (event) => {
          if ((event.ctrlKey || event.metaKey) && /^v$/i.test(event.key))
            state.shortcuts.push(event);
        };
        window.addEventListener("paste", onPaste, true);
        window.addEventListener("keydown", onKey, true);
        Object.assign(window, {
          __loupePaste: state,
          __loupePasteOff: () => {
            window.removeEventListener("paste", onPaste, true);
            window.removeEventListener("keydown", onKey, true);
          }
        });
      });
      const findings = [];
      let observedPaste = false;
      try {
        for (let index = 0;index < fieldCount; index += 1) {
          const field = fields.nth(index);
          const label = await field.getAttribute("name") ?? await field.getAttribute("id") ?? `password field ${index + 1}`;
          await field.focus();
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("ControlOrMeta+V");
          await page.waitForTimeout(50);
          const value = await field.inputValue();
          const seen = await page.evaluate(() => {
            const holder = window;
            const state = holder.__loupePaste;
            const result = {
              pastes: state.pastes.map((event) => event.defaultPrevented),
              shortcuts: state.shortcuts.map((event) => event.defaultPrevented)
            };
            state.pastes.length = 0;
            state.shortcuts.length = 0;
            return result;
          });
          if (seen.pastes.length > 0 || value === token)
            observedPaste = true;
          if (seen.pastes.some(Boolean))
            findings.push({
              message: "paste event has defaultPrevented === true",
              element: label
            });
          if (seen.shortcuts.some(Boolean))
            findings.push({
              message: "the paste shortcut's keydown was cancelled (defaultPrevented === true)",
              element: label
            });
          if (value !== token && findings.every((f) => f.element !== label))
            findings.push({
              message: `field value "${value.slice(0, 40)}" does not equal the pasted string after a native paste`,
              element: label
            });
        }
      } finally {
        await page.evaluate(() => window.__loupePasteOff?.());
      }
      if (findings.length === 0)
        return { status: "pass" };
      if (!observedPaste && !findings.some((f) => f.message.includes("keydown")))
        return {
          status: "not-verified",
          reason: "The native paste shortcut produced no paste event and no cancelled keydown in this browser."
        };
      return verdict12(findings);
    }
  }
];

// src/probes/categories/prompts.ts
var result2 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var settle4 = (page, milliseconds = 200) => page.waitForTimeout(milliseconds);
var notApplicable = (reason) => ({
  status: "not-applicable",
  reason
});
var isHttp = (url) => /^https?:/i.test(url);
function tagActionableMessages(root) {
  const attribute = "data-loupe-watch";
  for (const old of document.querySelectorAll(`[${attribute}]`))
    old.removeAttribute(attribute);
  const isVisible = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && Number.parseFloat(style.opacity) > 0 && box.width > 0 && box.height > 0;
  };
  const floats = (element) => {
    for (let current = element;current && current !== document.body; current = current.parentElement) {
      if (["fixed", "sticky", "absolute"].includes(getComputedStyle(current).position))
        return true;
    }
    return false;
  };
  const selector = '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), [data-sonner-toast], [class*="toast" i], [class*="snackbar" i]';
  const errorWording = /error|fail|expired|couldn.?t|can.?t|unable|invalid|declin|denied|problem|went wrong|required|not (saved|sent|processed)|try again/i;
  const isClose = (control) => {
    const name = (control.getAttribute("aria-label") ?? control.textContent ?? "").trim();
    return /^(close|dismiss|clear|x|×|✕|✖)\b/i.test(name) || /close|dismiss/i.test(name);
  };
  const kept = [
    ...root.matches(selector) ? [root] : [],
    ...root.querySelectorAll(selector)
  ].filter((element) => {
    if (!isVisible(element) || !(element.textContent ?? "").trim())
      return false;
    const named = element.hasAttribute("data-sonner-toast") || /toast|snackbar/i.test(String(element.getAttribute("class") ?? ""));
    if (!named && !floats(element))
      return false;
    const hasAction = [
      ...element.querySelectorAll('a[href], button, [role="button"], [role="link"]')
    ].some((control) => !isClose(control));
    if (!hasAction)
      return false;
    const alertish = element.getAttribute("role") === "alert" || element.getAttribute("aria-live") === "assertive" || element.querySelector('[role="alert"]') !== null;
    return alertish || errorWording.test(element.textContent ?? "");
  });
  const innermost = kept.filter((element) => !kept.some((other) => other !== element && element.contains(other)));
  innermost.forEach((element, index) => element.setAttribute(attribute, String(index)));
  return innermost.map((element) => (element.textContent ?? "").trim().slice(0, 50));
}
var removeTags = (scope) => scope.evaluate(() => {
  for (const attribute of ["data-loupe-watch", "data-loupe-prompt"])
    for (const element of document.querySelectorAll(`[${attribute}]`))
      element.removeAttribute(attribute);
}).catch(() => {});
var probes20 = [
  {
    id: "UI-254",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check loads the page in a fresh browser context with permission APIs wrapped before any script runs; the specimen is a static picture of a prompt that never calls those APIs."
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      if (!isHttp(url) || !browser) {
        return notApplicable("The page is not an http(s) route a fresh context can load.");
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        await fresh.addInitScript(() => {
          const calls = [];
          window.__loupePermissionCalls = calls;
          const wrap = (target, key, label) => {
            const holder = target;
            const original = holder?.[key];
            if (!holder || typeof original !== "function")
              return;
            holder[key] = function(...args) {
              calls.push(label);
              return original.apply(this, args);
            };
          };
          wrap(window.Notification, "requestPermission", "Notification.requestPermission");
          wrap(navigator.geolocation, "getCurrentPosition", "geolocation.getCurrentPosition");
          wrap(navigator.geolocation, "watchPosition", "geolocation.watchPosition");
          wrap(navigator.mediaDevices, "getUserMedia", "mediaDevices.getUserMedia");
          wrap(window.PushManager?.prototype, "subscribe", "PushManager.subscribe");
        });
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
        } catch (error) {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}: ${error instanceof Error ? error.message.split(`
`)[0] : "navigation failed"}`
          };
        }
        await fresh.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        const calls = await fresh.evaluate(() => window.__loupePermissionCalls ?? []);
        return result2(calls.length > 0 ? [
          {
            message: `${calls.length} permission API call(s) before any user gesture (limit 0): ${[...new Set(calls)].join(", ")}`,
            element: url
          }
        ] : []);
      } finally {
        await context.close();
      }
    }
  },
  {
    id: "UI-255",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check seeds known unread counts (0, k, and above the cap) and re-reads the badge each time; a static specimen holds one frozen state and cannot be reseeded."
    },
    async run({ scope }) {
      const reports = await scope.evaluate((root) => {
        const visible = (element) => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
        };
        const controls = [
          ...root.querySelectorAll('a, button, [role="button"], [role="link"]')
        ].filter((element) => /notification|inbox|alerts?\b|bell/i.test(`${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""} ${element.textContent ?? ""}`));
        const interactive = 'a, button, [role="button"], [role="link"]';
        return controls.map((control) => {
          const parent = control.parentElement;
          const holder = parent && parent.querySelectorAll(interactive).length <= 1 ? parent : control;
          const badge = [...holder.querySelectorAll("*")].find((element) => visible(element) && element.children.length === 0 && (/^\s*\d+\+?\s*$/.test(element.textContent ?? "") || /badge|count|unread|dot/i.test(String(element.getAttribute("class") ?? ""))));
          return {
            name: (control.getAttribute("aria-label") ?? control.textContent ?? "notifications").trim().slice(0, 40),
            badge: badge ? (badge.textContent ?? "").trim() : null,
            accessible: `${control.getAttribute("aria-label") ?? ""} ${control.textContent ?? ""}`
          };
        });
      });
      if (reports.length === 0) {
        return notApplicable("No notifications control in scope.");
      }
      const findings = [];
      for (const report of reports) {
        if (report.badge === null) {
          if (/\b[1-9]\d*\+?\s+unread\b/i.test(report.accessible)) {
            findings.push({
              message: `"${report.name}" has no visible badge but its accessible name claims unread items`
            });
          }
          continue;
        }
        const count = Number.parseInt(report.badge, 10);
        if (report.badge === "0") {
          findings.push({
            message: `"${report.name}" shows a visible badge "0" (limit: absent at 0 unread)`
          });
        } else if (!Number.isNaN(count) && count > 99 && !report.badge.includes("+")) {
          findings.push({
            message: `"${report.name}" badge "${report.badge}" exceeds a cap of 99 without a plus sign (limit: e.g. 99+)`
          });
        }
      }
      if (findings.length === 0) {
        return {
          status: "not-verified",
          reason: "No visible defect in the badge as rendered, but its clearing after items are read and its cap at a seeded count cannot be exercised from the page."
        };
      }
      return result2(findings);
    }
  },
  {
    id: "UI-256",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check opens a generated unsubscribe link from a mail sink in a cookie-less context; the specimen is a picture of a landing page with no URL, headers or stored subscription state."
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      if (!isHttp(url) || !/unsubscrib|opt-?out|email-?preferences/i.test(url)) {
        return notApplicable("The page is not an unsubscribe link.");
      }
      if (!browser) {
        return {
          status: "not-verified",
          reason: "No browser to open a fresh context."
        };
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        const response = await fresh.goto(url, { waitUntil: "load", timeout: 15000 }).catch(() => null);
        if (!response) {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}.`
          };
        }
        await settle4(fresh, 300);
        const findings = [];
        const finalUrl = new URL(fresh.url());
        if (/login|sign-?in|auth/i.test(finalUrl.pathname)) {
          findings.push({
            message: `link redirected to ${finalUrl.pathname}, a sign-in page (limit: no sign-in)`
          });
        }
        if (response && response.status() !== 200) {
          findings.push({
            message: `response status ${response.status()} (limit 200)`
          });
        }
        const confirmation = /unsubscribed|removed from|no longer receive|won't (get|receive)|preferences (saved|updated)/i;
        const body = () => fresh.evaluate(() => document.body.innerText);
        if (!confirmation.test(await body())) {
          const confirm = fresh.getByRole("button", {
            name: /^(yes,? )?(confirm( unsubscribe)?|unsubscribe( me)?|yes)\b/i
          }).filter({ hasNotText: /keep|stay|resubscribe|cancel|no\b/i }).first();
          if (await confirm.count() > 0) {
            await confirm.click({ noWaitAfter: true }).catch(() => {});
            await settle4(fresh, 500);
          }
          if (!confirmation.test(await body())) {
            findings.push({
              message: "no visible unsubscribe confirmation after at most 1 click (limit: confirmation visible)"
            });
          }
        }
        return result2(findings);
      } finally {
        await context.close();
      }
    }
  },
  {
    id: "UI-257",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check declines a live prompt, then loads five more pages, a reload and a new page in the same context; the specimen is a text log of those visits, not a prompt."
    },
    async run({ page, scope }) {
      const decline = scope.getByRole("button", {
        name: /^(no,? thanks|no thanks|not now|maybe later|later|dismiss|decline|no|skip)\b/i
      }).filter({ visible: true }).first();
      if (await decline.count() === 0) {
        return notApplicable("No dismissible prompt (a decline control) in scope.");
      }
      const url = page.url();
      const prompt = await decline.evaluate((button) => {
        let container = button.parentElement;
        for (let depth = 0;depth < 4 && container?.parentElement; depth++) {
          if (container.matches('[role="dialog"], [role="alertdialog"], [role="region"]') || ["fixed", "absolute"].includes(getComputedStyle(container).position))
            break;
          container = container.parentElement;
        }
        const text = (container?.innerText ?? "").split(`
`).map((line) => line.trim()).find((line) => line.length > 8);
        return {
          text: text ?? "",
          controls: container?.querySelectorAll('a[href], button, [role="button"]').length ?? 0
        };
      });
      if (prompt.controls < 2) {
        return notApplicable("The dismissible element has a single control, so it is a notice rather than a prompt asking a question.");
      }
      const signature = prompt.text;
      const stored = async () => JSON.stringify([
        await page.evaluate(() => {
          try {
            return [
              Object.entries(localStorage),
              Object.entries(sessionStorage)
            ];
          } catch {
            return [];
          }
        }),
        (await page.context().cookies()).map((cookie) => [
          cookie.name,
          cookie.value
        ])
      ]);
      const beforeStored = await stored();
      try {
        await decline.click({ timeout: 3000 });
      } catch {
        return {
          status: "not-verified",
          reason: "The decline control could not be clicked (covered or detached)."
        };
      }
      await settle4(page, 400);
      const findings = [];
      if (await stored() === beforeStored) {
        findings.push({
          message: "no cookie or storage entry records the dismissal (limit: at least 1)"
        });
      }
      if (signature && isHttp(url)) {
        const again = await page.context().newPage();
        try {
          const loaded = await again.goto(url, { waitUntil: "load", timeout: 15000 }).catch(() => null);
          if (!loaded) {
            return {
              status: "not-verified",
              reason: `The page could not be reloaded in the same context to see whether the prompt returns: ${url}`
            };
          }
          await settle4(again, 400);
          if (await again.getByText(signature, { exact: false }).first().isVisible().catch(() => false)) {
            findings.push({
              message: `prompt "${signature.slice(0, 50)}" is visible again on a new page after being declined (limit 0 appearances)`
            });
          }
          const links = await again.evaluate(() => {
            const seen = new Set([location.pathname]);
            const found = [];
            for (const link of document.querySelectorAll("a[href]")) {
              if (link.origin !== location.origin)
                continue;
              if (seen.has(link.pathname))
                continue;
              if (/log-?out|sign-?out|delete|remove|unsubscribe|cancel/i.test(link.pathname + link.search))
                continue;
              seen.add(link.pathname);
              found.push(link.href);
            }
            return found;
          });
          for (const link of links.slice(0, 5)) {
            await again.goto(link, { waitUntil: "load", timeout: 15000 }).catch(() => {});
            await settle4(again, 300);
            if (await again.getByText(signature, { exact: false }).first().isVisible().catch(() => false)) {
              findings.push({
                message: `prompt "${signature.slice(0, 50)}" is visible again on ${link} (limit 0 appearances)`
              });
              break;
            }
          }
        } finally {
          await again.close();
        }
      }
      return result2(findings);
    }
  },
  {
    id: "UI-258",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check mocks a failing response, installs a fake clock and fast-forwards 60 seconds; the specimen toast is static and its '4s' is just text, so no time passes in it."
    },
    async run({ page, scope }) {
      const names = await scope.evaluate(tagActionableMessages);
      try {
        if (names.length === 0) {
          return notApplicable("No floating error message with a link or button in scope.");
        }
        const vanished = new Set;
        const watchedSeconds = 6.5;
        for (let tick = 0;tick < watchedSeconds * 4; tick++) {
          await settle4(page, 250);
          const alive = await page.evaluate(() => [...document.querySelectorAll("[data-loupe-watch]")].filter((element) => {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && Number.parseFloat(style.opacity) > 0 && box.width > 0 && box.height > 0;
          }).map((element) => Number(element.getAttribute("data-loupe-watch"))));
          for (let index = 0;index < names.length; index++)
            if (!alive.includes(index))
              vanished.add(index);
          if (vanished.size === names.length)
            break;
        }
        if (vanished.size === 0) {
          return {
            status: "not-verified",
            reason: `${names.length} message(s) with an action were still visible after ${watchedSeconds} real seconds, but the rule's 60 second fast-forward cannot be applied to timers that are already running.`
          };
        }
        const findings = [...vanished].map((index) => ({
          message: `message "${names[index]}" with an action disappeared within ${watchedSeconds} seconds without interaction (limit: still visible; 60 seconds in the rule)`
        }));
        return result2(findings);
      } finally {
        await removeTags(scope);
      }
    }
  },
  {
    id: "UI-260",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen switches are aria-hidden spans and the check needs triggered security and payment events read from a mail sink, which a static stage does not have."
    },
    async run({ scope }) {
      const info = await scope.evaluate((root) => {
        const toggles = [
          ...root.querySelectorAll('input[type="checkbox"], [role="switch"]')
        ];
        const labelOf = (element) => (element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? "") || (element.closest("label, li, div")?.textContent ?? "");
        const headings = [
          ...root.querySelectorAll("h1, h2, h3, legend, [role='heading']")
        ].map((element) => element.textContent ?? "").join(" ");
        const topical = /notif|e-?mail|alert|marketing|newsletter|promo|push|sms|digest|reminder|mention|updates|offers/i;
        const labels = toggles.map((element) => labelOf(element).trim().slice(0, 60));
        const headed = /notification|email preferences|email settings|communication preferences|alert settings/i.test(headings);
        return {
          headed,
          labels: headed ? labels : labels.filter((label) => topical.test(label))
        };
      });
      if (info.labels.length === 0 || !info.headed && info.labels.length < 2) {
        return notApplicable("No notification settings in scope.");
      }
      const findings = [];
      if (info.labels.length < 2) {
        findings.push({
          message: `${info.labels.length} independent switch (limit: at least 2, separating marketing from other categories)`
        });
        return result2(findings);
      }
      return {
        status: "not-verified",
        reason: info.labels.some((label) => /marketing|promo|news|offers|updates|tips/i.test(label)) ? "The structure is fine (at least 2 switches including a marketing one), but delivery of security and payment-failure messages with marketing off cannot be observed from the page." : "At least 2 switches exist but none is labelled marketing, so whether marketing is separable from security and payment messages, and whether those are still delivered, cannot be observed from the page."
      };
    }
  },
  {
    id: "UI-261",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check watches a real critical flow (such as checkout) with a mutation observer and a fake clock from before load; the specimen is a static picture of a prompt already in place."
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      if (!isHttp(url) || !/checkout|cart|payment|\bpay\b|billing|signup|sign-up|register|onboarding|place-order/i.test(new URL(url).pathname)) {
        return notApplicable("The page is not a recognisable critical flow (checkout, payment, signup).");
      }
      if (/confirm|success|thank|complete|receipt|done|delivered|welcome/i.test(new URL(url).pathname)) {
        return notApplicable("The page is the end of the flow (a confirmation or success page), where a rating prompt is allowed.");
      }
      if (!browser) {
        return {
          status: "not-verified",
          reason: "No browser to open a fresh context."
        };
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        await fresh.addInitScript(() => {
          const added = [];
          window.__loupePrompts = added;
          const pattern = /enjoying|rate (us|the app|your)|how (are we|was)|feedback|\bnps\b|recommend/i;
          const inspect = (node) => {
            if (!(node instanceof Element))
              return;
            for (const element of [node, ...node.querySelectorAll("*")]) {
              if (element.matches('[role="dialog"], [role="alertdialog"], dialog') || element.children.length === 0 && pattern.test(element.textContent ?? ""))
                added.push(element);
            }
          };
          new MutationObserver((records) => {
            for (const record of records)
              record.addedNodes.forEach(inspect);
          }).observe(document, { childList: true, subtree: true });
        });
        await fresh.clock.install();
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
        } catch {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}.`
          };
        }
        await fresh.clock.fastForward(30000);
        await settle4(fresh, 300);
        const matches = await fresh.evaluate(() => {
          const added = window.__loupePrompts ?? [];
          const ask = /enjoying|rate (us|the app|your)|how (are we|was)|\bnps\b|recommend/i;
          const askOrFeedback = /enjoying|rate (us|the app|your)|how (are we|was)|feedback|\bnps\b|recommend/i;
          const seen = [];
          for (const element of added) {
            if (!element.isConnected)
              continue;
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            if (style.display === "none" || style.visibility === "hidden" || box.width === 0 || box.height === 0)
              continue;
            const dialog = element.closest('[role="dialog"], [role="alertdialog"], dialog[open]');
            let floating = false;
            for (let current = element;current && current !== document.body; current = current.parentElement) {
              if (["fixed", "sticky"].includes(getComputedStyle(current).position))
                floating = true;
            }
            const text = (dialog ?? element).textContent ?? "";
            if (dialog && askOrFeedback.test(text) || floating && ask.test(element.textContent ?? ""))
              seen.push(text.trim().replace(/\s+/g, " ").slice(0, 60));
          }
          return seen;
        });
        return result2(matches.length > 0 ? [
          {
            message: `${matches.length} survey or rating prompt(s) added during the flow (limit 0): "${matches[0]}"`,
            element: url
          }
        ] : []);
      } finally {
        await context.close();
      }
    }
  },
  {
    id: "UI-262",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The check closes real pages with runBeforeUnload and listens for beforeunload dialogs; the specimen is a picture of a leave-site dialog and the page behind it never registers a handler."
    },
    async run({ page }) {
      const url = page.url();
      if (!isHttp(url)) {
        return notApplicable("The page is not an http(s) route that can be reopened.");
      }
      const context = page.context();
      const closeAndCount = async (edit) => {
        const fresh = await context.newPage();
        const dialogs = [];
        fresh.on("dialog", (dialog) => {
          dialogs.push(dialog.type());
          dialog.accept().catch(() => {});
        });
        let editable = false;
        let loaded = true;
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
          await fresh.mouse.click(1, 1);
          if (edit) {
            const marked = await fresh.evaluate(() => {
              const visible = (element) => {
                const box = element.getBoundingClientRect();
                return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
              };
              const candidate = [...document.querySelectorAll("textarea")].find(visible) ?? [...document.querySelectorAll("form")].filter((form) => form.getAttribute("role") !== "search" && form.method.toLowerCase() !== "get" && form.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]), textarea, select').length >= 3).flatMap((form) => [
                ...form.querySelectorAll('input[type="text"], input:not([type])')
              ]).find(visible);
              candidate?.setAttribute("data-loupe-edit", "");
              return candidate !== undefined;
            });
            if (marked) {
              const field = fresh.locator("[data-loupe-edit]");
              editable = true;
              await field.click({ timeout: 3000 });
              await fresh.keyboard.type("x");
            }
          }
        } catch {
          loaded = false;
        } finally {
          const closed = new Promise((resolve) => fresh.once("close", () => resolve()));
          await fresh.close({ runBeforeUnload: true }).catch(() => {});
          let giveUp;
          await Promise.race([
            closed,
            new Promise((resolve) => {
              giveUp = setTimeout(resolve, 2000);
            })
          ]);
          clearTimeout(giveUp);
        }
        return {
          before: dialogs.filter((type) => type === "beforeunload").length,
          editable,
          loaded
        };
      };
      const clean = await closeAndCount(false);
      if (!clean.loaded) {
        return {
          status: "not-verified",
          reason: `A new tab could not load ${url} to close it.`
        };
      }
      const findings = [];
      if (clean.before > 0) {
        findings.push({
          message: `${clean.before} beforeunload dialog(s) on an unedited page (limit 0)`
        });
      }
      const edited = await closeAndCount(true);
      if (edited.loaded && edited.editable && edited.before !== 1) {
        findings.push({
          message: `${edited.before} beforeunload dialog(s) on a page with an edited unsaved field (limit exactly 1)`
        });
      }
      return result2(findings);
    }
  },
  {
    id: "UI-263",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen Accept and Reject controls are styled spans with no button role and no handlers, so neither a click nor a stored choice can be observed."
    },
    async run({ page, scope }) {
      const found = await scope.evaluate((root) => {
        for (const old of document.querySelectorAll("[data-loupe-banner], [data-loupe-accept]")) {
          old.removeAttribute("data-loupe-banner");
          old.removeAttribute("data-loupe-accept");
        }
        const visible = (element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
        };
        const accepting = /\b(accept|allow|agree)\b.*\b(all|cookies)\b|^\s*(accept|agree|allow|ok|got it|i agree|i accept|accept and continue|agree and continue|agree and close)\b[^.]{0,20}$/i;
        const narrowing = /necessary|essential|only|reject|decline|deny|manage|settings|customi[sz]e/i;
        const consent = /cookie|consent|tracking|similar technolog/i;
        const isBanner = (button) => {
          for (let current = button;current && current !== document.body; current = current.parentElement) {
            if (["fixed", "sticky"].includes(getComputedStyle(current).position) || current.matches('[role="dialog"], [role="alertdialog"], [role="region"], dialog') || /cookie|consent|gdpr|cmp/i.test(`${current.id} ${current.getAttribute("class") ?? ""} ${current.getAttribute("aria-label") ?? ""}`))
              return true;
          }
          return false;
        };
        for (const button of root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')) {
          if (!visible(button))
            continue;
          const name = (button.getAttribute("aria-label") || button.value || button.textContent || "").trim();
          if (!accepting.test(name) || narrowing.test(name))
            continue;
          let container = button.parentElement;
          for (let depth = 0;depth < 6 && container; depth++) {
            const text = container.innerText ?? "";
            if (consent.test(text) && text.length < 600 && isBanner(button)) {
              container.setAttribute("data-loupe-banner", "");
              button.setAttribute("data-loupe-accept", "");
              return true;
            }
            container = container.parentElement;
          }
        }
        return false;
      });
      if (!found) {
        return notApplicable("No consent banner (an Accept control beside cookie or consent wording) in scope.");
      }
      const accept = scope.locator("[data-loupe-accept]").first();
      const reject = scope.locator("[data-loupe-banner]").getByRole("button", {
        name: /reject( all)?|decline( all)?|deny|refuse|only (essential|necessary)|necessary only|essential only/i
      }).filter({ visible: true }).first();
      const clearTags = () => scope.evaluate(() => {
        for (const attribute of ["data-loupe-banner", "data-loupe-accept"])
          for (const element of document.querySelectorAll(`[${attribute}]`))
            element.removeAttribute(attribute);
      }).catch(() => {});
      if (await reject.count() === 0) {
        await clearTags();
        return {
          status: "fail",
          findings: [
            {
              message: "the first banner layer has an Accept control but no Reject control (limit: both visible, 1 click each)"
            }
          ]
        };
      }
      const measure = (control) => control.evaluate((element) => ({
        fontSize: getComputedStyle(element).fontSize,
        height: element.getBoundingClientRect().height
      }));
      const [acceptStyle, rejectStyle] = [
        await measure(accept),
        await measure(reject)
      ];
      const findings = [];
      if (acceptStyle.fontSize !== rejectStyle.fontSize) {
        findings.push({
          message: `font-size ${acceptStyle.fontSize} (accept) vs ${rejectStyle.fontSize} (reject) (limit: equal)`
        });
      }
      if (Math.abs(acceptStyle.height - rejectStyle.height) > 1) {
        findings.push({
          message: `height ${acceptStyle.height.toFixed(1)}px (accept) vs ${rejectStyle.height.toFixed(1)}px (reject) differ by more than 1px`
        });
      }
      try {
        await reject.click({ timeout: 3000 });
      } catch {
        await clearTags();
        return {
          status: "not-verified",
          reason: "The Reject control could not be clicked (covered or detached)."
        };
      }
      await settle4(page, 500);
      if (await reject.isVisible().catch(() => false)) {
        findings.push({
          message: "one click on Reject did not complete the choice (limit: exactly 1 click)"
        });
      }
      const tracking = (await page.context().cookies()).filter((cookie) => /^(_ga|_gid|_gat|_fbp|_gcl|ajs_|_hj|amplitude|mp_|_clck|_uet)/i.test(cookie.name));
      if (tracking.length > 0) {
        findings.push({
          message: `after Reject all, tracking cookies are set: ${tracking.map((cookie) => cookie.name).join(", ")} (limit 0)`
        });
      }
      await clearTags();
      return result2(findings);
    }
  }
];

// src/probes/categories/rich.ts
var result3 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var settle5 = (page, milliseconds = 150) => page.waitForTimeout(milliseconds);
var notApplicable2 = (reason) => ({
  status: "not-applicable",
  reason
});
var SIZE_PATTERN = /(\d+(?:\.\d+)?)\s*(KB|MB|GB)\b/i;
var UNIT_BYTES = {
  KB: 1024,
  MB: 1024 * 1024,
  GB: 1024 * 1024 * 1024
};
var EXTENSION_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  csv: "text/csv",
  txt: "text/plain",
  json: "application/json",
  zip: "application/zip",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
var FAMILY_EXTENSION = {
  image: "png",
  video: "mp4",
  audio: "mp3",
  text: "txt"
};
function acceptedFile(accept) {
  for (const raw of (accept ?? "").split(",")) {
    const token = raw.trim().toLowerCase();
    if (!token)
      continue;
    let extension;
    if (token.startsWith("."))
      extension = token.slice(1);
    else if (token.endsWith("/*"))
      extension = FAMILY_EXTENSION[token.slice(0, -2)];
    else if (token.includes("/"))
      extension = Object.entries(EXTENSION_MIME).find(([, mime]) => mime === token)?.[0];
    if (!extension)
      continue;
    const mimeType = token.includes("/") && !token.endsWith("/*") ? token : EXTENSION_MIME[extension] ?? "application/octet-stream";
    return { name: `loupe-upload.${extension}`, mimeType };
  }
  return { name: "loupe-upload.bin", mimeType: "application/octet-stream" };
}
var describeElement = (element) => element.evaluate((node) => {
  const label = node.getAttribute("aria-label") ?? node.getAttribute("name");
  return `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${label ? `[${label}]` : ""}`;
});
var probes21 = [
  {
    id: "UI-234",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen has no file input to feed and no network to throttle; it is a picture of a spinner beside a picture of a progress bar."
    },
    async run({ page, scope }) {
      const input = scope.locator('input[type="file"]').first();
      if (await input.count() === 0) {
        return notApplicable2("No file input in scope.");
      }
      const session = await page.context().newCDPSession(page);
      try {
        await session.send("Network.enable");
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: 50 * 1024
        });
        await input.setInputFiles({
          ...acceptedFile(await input.getAttribute("accept")),
          buffer: Buffer.alloc(8 * 1024 * 1024, 1)
        });
        const form = input.locator("xpath=ancestor::form[1]");
        if (await form.count() > 0) {
          const submit = form.locator('button[type="submit"], input[type="submit"], button:not([type])').filter({ hasNotText: /cancel|reset|clear|remove/i }).first();
          if (await submit.count() > 0)
            await submit.click({ noWaitAfter: true, timeout: 2000 }).catch(() => {});
        }
        await settle5(page, 3000);
        const sample = () => scope.evaluate((root) => {
          const bar = [
            ...root.querySelectorAll('progress, [role="progressbar"]')
          ].find((element) => {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
          });
          if (!bar)
            return null;
          const raw = bar instanceof HTMLProgressElement && bar.hasAttribute("value") ? bar.value : Number.parseFloat(bar.getAttribute("aria-valuenow") ?? "");
          return { value: Number.isNaN(raw) ? null : raw };
        });
        const first = await sample();
        await settle5(page, 2000);
        const second = await sample();
        const findings = [];
        if (!first) {
          findings.push({
            message: "no visible <progress> or [role=progressbar] within 3 seconds of starting the upload (a spinner alone fails)"
          });
        } else if (first.value === null || second?.value === null || second === null || second.value <= first.value) {
          findings.push({
            message: `progress value ${first.value ?? "indeterminate"} at 3s and ${second?.value ?? "indeterminate"} at 5s (limit: strictly higher at the later sample)`
          });
        }
        const cancel = scope.getByRole("button", { name: /cancel|stop|abort/i }).filter({ visible: true });
        if (await cancel.count() === 0) {
          findings.push({
            message: "no visible cancel control during the upload (limit: at least 1)"
          });
        }
        return result3(findings);
      } finally {
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1
        }).catch(() => {});
        await session.detach().catch(() => {});
      }
    }
  },
  {
    id: "UI-235",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen has no file input to select a file with and no upload request to count; both stages are static text showing the message."
    },
    async run({ page, scope }) {
      const input = scope.locator('input[type="file"]').first();
      if (await input.count() === 0) {
        return notApplicable2("No file input in scope.");
      }
      const hint = await input.evaluate((element) => {
        const texts = [];
        const labelled = element.labels;
        for (const label of labelled ?? [])
          texts.push(label.innerText);
        for (const id of (element.getAttribute("aria-describedby") ?? "").split(/\s+/)) {
          const target = id ? document.getElementById(id) : null;
          if (target)
            texts.push(target.innerText);
        }
        let container = element.parentElement;
        for (let depth = 0;depth < 2 && container; depth++) {
          texts.push(container.innerText ?? "");
          container = container.parentElement;
          if (container === document.body)
            break;
        }
        return texts.join(`
`);
      });
      const match = hint.match(SIZE_PATTERN);
      if (!match) {
        return {
          status: "fail",
          findings: [
            {
              message: "no size limit (a number with KB, MB or GB) in the control's label or nearby text before a file is chosen",
              element: await describeElement(input)
            }
          ]
        };
      }
      const limit = Math.round(Number.parseFloat(match[1] ?? "0") * (UNIT_BYTES[(match[2] ?? "").toUpperCase()] ?? 1));
      if (limit >= 50 * 1024 * 1024) {
        return {
          status: "not-verified",
          reason: `The stated limit (${match[0]}) is too large to generate an oversized in-memory file.`
        };
      }
      const uploaded = acceptedFile(await input.getAttribute("accept"));
      const writes = [];
      const onRequest = (request) => {
        if (!/^(POST|PUT|PATCH)$/.test(request.method()))
          return;
        const size = request.postDataBuffer()?.length ?? 0;
        const type = request.headers()["content-type"] ?? "";
        if (size >= limit / 2 || /multipart\/form-data|application\/octet-stream|^(image|video|audio)\//i.test(type) || type !== "" && type === uploaded.mimeType)
          writes.push(`${request.method()} ${request.url()}`);
      };
      page.on("request", onRequest);
      try {
        const readLines = () => scope.evaluate((root) => {
          const lines = (root.innerText ?? "").split(`
`).map((line) => line.trim()).filter(Boolean);
          const alerts = [...root.querySelectorAll('[role="alert"]')].map((element) => element.innerText.trim()).filter(Boolean);
          const invalid = root.querySelectorAll('[aria-invalid="true"]').length;
          return { lines, alerts, invalid };
        });
        const before = await readLines();
        await input.setInputFiles({
          ...uploaded,
          buffer: Buffer.alloc(limit + 1, 1)
        });
        await settle5(page, 1000);
        const after = await readLines();
        const newLines = after.lines.filter((line) => !before.lines.includes(line));
        const newAlerts = after.alerts.filter((line) => !before.alerts.includes(line));
        const errorVisible = newAlerts.length > 0 || after.invalid > before.invalid || newLines.some((line) => /too (large|big)|exceed|larger than|over the (limit|maximum)|maximum|\bmax\b|limit|\bsize\b/i.test(line));
        const findings = [];
        if (writes.length > 0) {
          findings.push({
            message: `${writes.length} upload request(s) sent for a file of limit + 1 byte (limit 0): ${writes[0]}`
          });
        }
        if (!errorVisible) {
          findings.push({
            message: "no visible error (role=alert or new error text) within 1 second of choosing a file over the limit"
          });
        }
        return result3(findings);
      } finally {
        page.off("request", onRequest);
      }
    }
  },
  {
    id: "UI-236",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The fixed specimen has move buttons but no script behind them, so activating one never reorders the list and the live region never speaks."
    },
    async run({ page, scope }) {
      const handle = scope.getByRole("button", {
        name: /\bmove\b.*\b(down|later|lower|forward)\b|^\s*(down|↓|⬇|▼)\s*$/i,
        disabled: false
      }).filter({ visible: true }).first();
      const hasButton = await handle.count() > 0;
      const reorderable = await scope.evaluate((root) => {
        const groups = new Map;
        for (const element of root.querySelectorAll("*")) {
          const className = String(element.getAttribute("class") ?? "");
          const marked = element.getAttribute("draggable") === "true" && !["IMG", "A"].includes(element.tagName) || element.hasAttribute("aria-grabbed") || element.getAttribute("aria-roledescription") === "sortable" || /sortable|drag-?handle|grip|draggable|reorder/i.test(className) || element.children.length === 0 && /^[⠿⋮≡☰]+$/.test((element.textContent ?? "").trim());
          const group = element.parentElement?.parentElement;
          if (marked && group)
            groups.set(group, (groups.get(group) ?? 0) + 1);
        }
        return [...groups.values()].some((count) => count >= 3);
      });
      if (!hasButton && !reorderable) {
        return notApplicable2("No reorderable list in scope.");
      }
      if (!hasButton) {
        return {
          status: "fail",
          findings: [
            {
              message: "list items can be dragged but no keyboard-operable move control (button named move down) exists"
            }
          ]
        };
      }
      const tag = () => handle.evaluate((button) => {
        for (const old of document.querySelectorAll("[data-loupe-list]"))
          old.removeAttribute("data-loupe-list");
        const strip = (row) => {
          const clone = row.cloneNode(true);
          for (const control of clone.querySelectorAll("button, svg, [aria-hidden='true'], [role='button']"))
            control.remove();
          return (clone.textContent ?? "").replace(/[⠿⋮≡☰↑↓]/g, "").replace(/\s+/g, " ").trim();
        };
        let row = button.closest('li, [role="listitem"], [role="row"], [role="option"], tr');
        if (!row) {
          for (let ancestor = button.parentElement;ancestor?.parentElement; ancestor = ancestor.parentElement) {
            const siblings = [...ancestor.parentElement.children].filter((sibling) => sibling.tagName === ancestor.tagName);
            if (siblings.length >= 2 && strip(ancestor) !== "") {
              row = ancestor;
              break;
            }
          }
        }
        if (!row?.parentElement)
          return null;
        row.parentElement.setAttribute("data-loupe-list", "");
        return [...row.parentElement.children].indexOf(row);
      });
      const rowsText = () => scope.locator("[data-loupe-list]").evaluate((list) => [...list.children].map((row) => {
        const clone = row.cloneNode(true);
        for (const control of clone.querySelectorAll("button, svg, [aria-hidden='true'], [role='button']"))
          control.remove();
        return (clone.textContent ?? "").replace(/[⠿⋮≡☰↑↓]/g, "").replace(/\s+/g, " ").trim();
      }), undefined, { timeout: 2000 });
      const liveText = () => page.evaluate(() => [
        ...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]')
      ].map((element) => element.innerText.trim()).filter(Boolean));
      try {
        const index = await tag();
        if (index === null) {
          return {
            status: "not-verified",
            reason: "Could not identify the list row that holds the first move-down control."
          };
        }
        const reachable = await handle.evaluate((button) => button.tabIndex >= 0);
        const before = await rowsText();
        const liveBefore = await liveText();
        await handle.focus();
        await page.keyboard.press("Enter");
        await settle5(page, 300);
        const after = await rowsText().catch(() => null);
        if (after === null) {
          return {
            status: "not-verified",
            reason: "The list was re-rendered into a new container, so its order could not be read back after activation."
          };
        }
        const liveAfter = await liveText();
        const findings = [];
        if (!reachable) {
          findings.push({
            message: "the move-down control has tabindex -1 (limit: reachable with Tab and Shift+Tab)"
          });
        }
        const expected = [...before];
        if (index + 1 < expected.length)
          [expected[index], expected[index + 1]] = [
            expected[index + 1] ?? "",
            expected[index] ?? ""
          ];
        if (JSON.stringify(after) !== JSON.stringify(expected)) {
          findings.push({
            message: `order [${before.join(", ")}] became [${after.join(", ")}] after keyboard activation (limit: item ${index + 1} moved down exactly one position)`
          });
        }
        const spoken = liveAfter.filter((text) => !liveBefore.includes(text)).join(" ");
        if (!/\b(\d+|first|second|third|fourth|fifth|last|top|bottom)\b|position/i.test(spoken)) {
          findings.push({
            message: `no live region announced the new position: new live text "${spoken.slice(0, 60)}" (limit: names the position)`
          });
        }
        return result3(findings);
      } finally {
        await scope.evaluate(() => {
          for (const element of document.querySelectorAll("[data-loupe-list]"))
            element.removeAttribute("data-loupe-list");
        }).catch(() => {});
      }
    }
  },
  {
    id: "UI-237",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is two static pictures of a closed control; there is no menu to open or options to choose, so the check's selection steps cannot run."
    },
    async run({ page, scope }) {
      const triggers = scope.locator('[role="combobox"], button[aria-haspopup="listbox"], [aria-haspopup="listbox"]').filter({ visible: true });
      const handles = (await triggers.elementHandles()).slice(0, 6);
      if (handles.length === 0) {
        return notApplicable2("No combobox or listbox trigger in scope.");
      }
      let sawOpenable = false;
      for (const trigger of handles) {
        try {
          await trigger.click({ timeout: 2000 });
        } catch {
          continue;
        }
        sawOpenable = true;
        await settle5(page, 250);
        const listbox = page.locator('[role="listbox"][aria-multiselectable="true"]').filter({ visible: true }).first();
        if (await listbox.count() === 0) {
          await page.keyboard.press("Escape");
          await settle5(page, 100);
          continue;
        }
        const options = listbox.getByRole("option");
        if (await options.count() < 3) {
          await page.keyboard.press("Escape");
          return notApplicable2("The multi-select has fewer than three options.");
        }
        const labels = [];
        try {
          for (let index = 0;index < 3; index++) {
            const option = options.nth(index);
            const text = (await option.innerText({ timeout: 2000 }) ?? "").split(`
`).map((line) => line.trim()).find(Boolean);
            labels.push(text ?? "");
            await option.click({ timeout: 2000 });
            await settle5(page, 80);
          }
        } catch {
          await page.keyboard.press("Escape");
          return {
            status: "not-verified",
            reason: "Choosing three options failed: an option closed the list or was covered before the third was chosen."
          };
        }
        await page.keyboard.press("Escape");
        await settle5(page, 250);
        const text = await trigger.evaluate((element) => {
          const wrapper = element instanceof HTMLInputElement ? element.parentElement?.parentElement ?? element.parentElement : element.parentElement;
          return `${element.innerText ?? ""} ${wrapper?.innerText ?? ""}`.toLowerCase();
        });
        const missing = labels.filter((label) => label === "" || !text.includes(label.toLowerCase()));
        return missing.length === 0 ? { status: "pass" } : {
          status: "fail",
          findings: [
            {
              message: `closed control text "${text.trim().slice(0, 60)}" is missing selected labels: ${missing.join(", ")} (limit: all three present)`
            }
          ]
        };
      }
      return notApplicable2(sawOpenable ? "No listbox with aria-multiselectable opened from a trigger in scope." : "No combobox or listbox trigger in scope could be opened.");
    }
  },
  {
    id: "UI-238",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen date range is made of divs, not date inputs, so nothing can be filled, submitted or read for a min attribute."
    },
    async run({ page, scope }) {
      const paired = await scope.evaluate((root) => {
        for (const old of document.querySelectorAll("[data-loupe-date]"))
          old.removeAttribute("data-loupe-date");
        const inputs = [
          ...root.querySelectorAll('input[type="date"]')
        ].filter((input) => {
          const box = input.getBoundingClientRect();
          const style = getComputedStyle(input);
          return box.width > 0 && box.height > 0 && style.visibility !== "hidden";
        });
        const nameOf = (input) => `${input.getAttribute("aria-label") ?? ""} ${input.name} ${input.id} ${[
          ...input.labels ?? []
        ].map((label) => label.textContent ?? "").join(" ")}`;
        const ends = /(?:^|[^A-Za-z])(?:end|End|END|until|Until|through|Through|to|To|return|Return|check-?out|Check-?out|departure|Departure)(?:[^a-z]|$)/;
        const starts = /(?:^|[^A-Za-z])(?:start|Start|begin|Begin|from|From|check-?in|Check-?in|arrival|Arrival)(?:[^a-z]|$)/;
        let pair = null;
        inputs.forEach((input, index) => {
          if (pair || index === 0 || !ends.test(nameOf(input)))
            return;
          const earlier = inputs.slice(0, index).reverse().find((candidate) => starts.test(nameOf(candidate))) ?? inputs[index - 1];
          if (earlier)
            pair = [earlier, input];
        });
        if (!pair && inputs.length === 2 && starts.test(nameOf(inputs[0]))) {
          const [first, second] = inputs;
          const group = first.closest('form, fieldset, [role="group"]');
          if (group && group === second.closest('form, fieldset, [role="group"]'))
            pair = [first, second];
        }
        if (!pair)
          return false;
        pair[0].setAttribute("data-loupe-date", "start");
        pair[1].setAttribute("data-loupe-date", "end");
        return true;
      });
      if (!paired) {
        return notApplicable2("No start and end date pair in scope.");
      }
      const start = scope.locator('[data-loupe-date="start"]');
      const end = scope.locator('[data-loupe-date="end"]');
      const alertTexts = () => scope.locator('[role="alert"]').filter({ visible: true }).allInnerTexts();
      const startValue = "2026-03-14";
      const endValue = "2026-03-02";
      const requests = [];
      const onRequest = (request) => {
        const body = `${request.url()} ${request.postData() ?? ""}`;
        if (body.includes(startValue) && body.includes(endValue))
          requests.push(`${request.method()} ${request.url()}`);
      };
      page.on("request", onRequest);
      try {
        await start.fill(startValue);
        await end.fill(endValue);
        await settle5(page, 100);
        const min = await end.getAttribute("min");
        if (min === startValue)
          return { status: "pass" };
        const alertsBefore = await alertTexts();
        const form = end.locator("xpath=ancestor::form[1]");
        const submit = await form.count() > 0 ? form.locator('button[type="submit"], input[type="submit"], button:not([type])').first() : scope.getByRole("button", {
          name: /\b(search|apply|filter|submit|go|update|show|find|check availability)\b/i
        }).first();
        if (await submit.count() > 0)
          await submit.click({ noWaitAfter: true, timeout: 2000 }).catch(() => {});
        else
          await end.press("Enter");
        await settle5(page, 500);
        const read = async () => {
          try {
            return {
              invalid: await end.getAttribute("aria-invalid", { timeout: 1500 }) === "true",
              swapped: await start.inputValue({ timeout: 1500 }) === endValue && await end.inputValue({ timeout: 1500 }) === startValue,
              newAlert: (await alertTexts()).some((text) => text.trim() !== "" && !alertsBefore.includes(text))
            };
          } catch {
            return { invalid: false, swapped: false, newAlert: false };
          }
        };
        const state = await read();
        if (state.swapped)
          return { status: "pass" };
        if ((state.invalid || state.newAlert) && requests.length === 0)
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: requests.length > 0 ? `request sent with end ${endValue} before start ${startValue}: ${requests[0]}` : `end input has min="${min ?? ""}" (limit: ${startValue}) and no visible error or aria-invalid for an end date before the start`
            }
          ]
        };
      } finally {
        page.off("request", onRequest);
        await scope.evaluate(() => {
          for (const element of document.querySelectorAll("[data-loupe-date]"))
            element.removeAttribute("data-loupe-date");
        }).catch(() => {});
      }
    }
  },
  {
    id: "UI-240",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's quantity field is a div with a text readout, not an input[type=number], so a real wheel event has nothing to change."
    },
    async run({ page, scope }) {
      const inputs = scope.locator('input[type="number"]').filter({ visible: true });
      const total = await inputs.count();
      if (total === 0) {
        return notApplicable2("No number input in scope.");
      }
      const findings = [];
      for (let index = 0;index < total; index++) {
        const input = inputs.nth(index);
        await input.scrollIntoViewIfNeeded();
        await input.focus();
        const box = await input.boundingBox();
        if (!box)
          continue;
        const before = await input.inputValue();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 100);
        await settle5(page, 120);
        const after = await input.inputValue();
        if (before !== after) {
          findings.push({
            message: `value changed from "${before}" to "${after}" after one wheel event over the focused field (limit: unchanged)`,
            element: await describeElement(input)
          });
        }
        await input.blur();
      }
      return result3(findings);
    }
  },
  {
    id: "UI-241",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen bio field is a div, not an input or textarea with a maxlength, so there is nothing to type into or count."
    },
    async run({ page, scope }) {
      const fields = scope.locator("input[maxlength], textarea[maxlength]").filter({ visible: true });
      const total = await fields.count();
      if (total === 0) {
        return notApplicable2("No input or textarea with a maxlength in scope.");
      }
      const findings = [];
      let checked = 0;
      const numbersIn = (text) => [...text.matchAll(/\d+/g)].map((match) => Number(match[0]));
      for (let index = 0;index < total; index++) {
        const field = fields.nth(index);
        const name = await describeElement(field);
        const maximum = Number(await field.getAttribute("maxlength"));
        if (!Number.isFinite(maximum) || maximum <= 0)
          continue;
        if (maximum < 20 && await field.evaluate((node) => node.tagName) === "INPUT")
          continue;
        checked++;
        const nearbyTexts = () => field.evaluate((element) => {
          const ids = (element.getAttribute("aria-describedby") ?? "").split(/\s+/);
          const pool = ids.map((id) => id ? document.getElementById(id) : null).filter((node) => node !== null);
          const parent = element.parentElement;
          if (parent) {
            for (const sibling of parent.children)
              if (sibling !== element)
                pool.push(sibling);
            if (parent.parentElement) {
              for (const sibling of parent.parentElement.children)
                if (sibling !== parent)
                  pool.push(sibling);
            }
          }
          return pool.filter((node) => {
            const style = getComputedStyle(node);
            const box = node.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && /\d/.test(node.innerText ?? "");
          }).map((node) => node.innerText);
        });
        const length = (await field.inputValue()).length;
        const before = await nearbyTexts();
        if (before.length === 0) {
          findings.push({
            message: `no visible counter near the field stating the limit (${maximum}) or the remaining count (limit: at least 1)`,
            element: name
          });
          continue;
        }
        const remaining = maximum - length;
        const holds = (texts, values) => texts.some((text) => values.some((value) => numbersIn(text).includes(value)));
        if (!holds(before, [maximum, remaining, length])) {
          findings.push({
            message: `nearby text ${JSON.stringify(before.map((text) => text.trim().slice(0, 30)))} shows none of ${maximum} (limit), ${remaining} (remaining) or ${length} (used)`,
            element: name
          });
          continue;
        }
        if (length >= maximum)
          continue;
        await field.focus();
        await field.press("End");
        await page.keyboard.type("x");
        await settle5(page, 120);
        const after = await nearbyTexts();
        if (!holds(after, [maximum - length - 1, length + 1])) {
          findings.push({
            message: `nearby text ${JSON.stringify(after.map((text) => text.trim().slice(0, 30)))} after typing one character shows neither ${maximum - length - 1} remaining nor ${length + 1} used`,
            element: name
          });
        }
      }
      if (checked === 0) {
        return notApplicable2("Every maxlength field in scope is a short code field (under 20 characters) whose width shows its limit.");
      }
      return result3(findings);
    }
  },
  {
    id: "UI-242",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const field = await scope.evaluate((root) => {
        const attribute = "data-loupe-code";
        for (const old of document.querySelectorAll(`[${attribute}]`))
          old.removeAttribute(attribute);
        const visible = (element) => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
        };
        const inputs = [...root.querySelectorAll("input")].filter((input) => visible(input) && !["hidden", "checkbox", "radio", "button", "submit"].includes(input.type));
        let group = [];
        const boxes = inputs.filter((input) => input.maxLength === 1);
        for (const box of boxes) {
          let ancestor = box.parentElement;
          for (let depth = 0;depth < 4 && ancestor; depth++) {
            const members = boxes.filter((other) => ancestor?.contains(other));
            if (members.length > 8)
              break;
            if (members.length >= 4) {
              group = members;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          if (group.length > 0)
            break;
        }
        if (group.length === 0) {
          const otpName = /otp|one[- ]?time|verif|2fa|mfa|two[- ]factor|security code|auth(entication)? code|sms code|login code|sign[- ]?in code|confirmation code|passcode/i;
          const single = inputs.find((input) => input.autocomplete === "one-time-code" || input.maxLength >= 4 && input.maxLength <= 8 && otpName.test(`${input.name} ${input.id} ${input.placeholder} ${input.getAttribute("aria-label") ?? ""} ${[...input.labels ?? []].map((label) => label.textContent).join(" ")}`));
          if (single)
            group = [single];
        }
        group.forEach((input, index) => input.setAttribute(attribute, String(index)));
        return group.length;
      });
      if (field === 0) {
        return notApplicable2("No verification-code field or digit group in scope.");
      }
      try {
        const inputs = scope.locator("[data-loupe-code]");
        const first = inputs.first();
        await first.scrollIntoViewIfNeeded();
        await first.focus();
        const prevented = await first.evaluate((element) => {
          const data = new DataTransfer;
          data.setData("text/plain", "482913");
          const event = new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true
          });
          element.dispatchEvent(event);
          return event.defaultPrevented;
        });
        if (!prevented)
          await page.keyboard.insertText("482913");
        await settle5(page, 200);
        const state = await inputs.evaluateAll((elements) => ({
          joined: elements.map((element) => element.value).join(""),
          autocomplete: elements.some((element) => element.getAttribute("autocomplete") === "one-time-code")
        }));
        const findings = [];
        if (state.joined !== "482913") {
          findings.push({
            message: `after pasting 482913 the code inputs hold "${state.joined}" (limit: 482913)`
          });
        }
        if (!state.autocomplete) {
          findings.push({
            message: 'no code input has autocomplete="one-time-code"'
          });
        }
        return result3(findings);
      } finally {
        await scope.evaluate(() => {
          for (const element of document.querySelectorAll("[data-loupe-code]"))
            element.removeAttribute("data-loupe-code");
        }).catch(() => {});
      }
    }
  },
  {
    id: "UI-243",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's time list is a menu of spans, not a select element or input[type=time], so there are no option elements or step attribute to read."
    },
    async run({ scope }) {
      const issues = await scope.evaluate((root) => {
        const clock = /^\d{1,2}:\d{2}(\s?[ap]\.?m\.?)?$/i;
        const found = [];
        let checked = 0;
        for (const select of root.querySelectorAll("select")) {
          const labels = [...select.options].map((option) => option.text.trim());
          const times = labels.filter((label) => clock.test(label)).length;
          if (labels.length === 0 || times / labels.length < 0.5)
            continue;
          checked++;
          if (labels.length > 96)
            found.push(`time select has ${labels.length} options (limit 96, or a typeable input)`);
        }
        for (const input of root.querySelectorAll('input[type="time"]')) {
          checked++;
          const step = Number.parseFloat(input.getAttribute("step") ?? "");
          if (!Number.isNaN(step) && step < 900 && input.readOnly)
            found.push(`input[type=time] step ${step}s < 900s and the field is read-only so it cannot be typed into`);
        }
        return { found, checked };
      });
      if (issues.checked === 0) {
        return notApplicable2("No time select or input[type=time] in scope.");
      }
      return result3(issues.found.map((message) => ({ message })));
    }
  }
];

// src/probes/categories/search.ts
var SEARCH_BOX = 'input[type="search"], [role="searchbox"], [role="search"] input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), input[name="q" i], input[name="query" i], input[name="search" i], input[placeholder*="search" i], input[aria-label*="search" i]';
var ITEM_SELECTOR = '[role="listitem"], [role="row"], [role="article"], article, li, tbody tr';
var CHROME_ANCESTORS = 'nav, header, footer, aside, fieldset, [role="search"], [role="navigation"], [role="menu"], [role="menubar"], [role="listbox"], [role="tablist"], [role="toolbar"], [role="group"], [role="radiogroup"], [role="tree"], [role="complementary"]';
function decodeQuery(text) {
  const spaced = text.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}
async function searchBox(scope) {
  const candidates = scope.locator(SEARCH_BOX);
  const count = await candidates.count();
  for (let index = 0;index < count; index++) {
    const candidate = candidates.nth(index);
    if (await candidate.isVisible())
      return candidate;
  }
  return null;
}
async function tagResults(scope, words = []) {
  return scope.evaluate((root, args) => {
    for (const old of root.querySelectorAll("[data-loupe-result]"))
      old.removeAttribute("data-loupe-result");
    const candidates = [
      ...root.querySelectorAll(args.items)
    ].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && !element.closest(args.chrome) && !element.querySelector("li, tr") && (element.innerText ?? "").trim().length >= 3;
    });
    const set = new Set(candidates);
    const outermost = candidates.filter((element) => {
      for (let parent = element.parentElement;parent && parent !== root.parentElement; parent = parent.parentElement)
        if (set.has(parent))
          return false;
      return true;
    });
    const groups = new Map;
    for (const element of outermost) {
      const key = element.parentElement ?? root;
      groups.set(key, [...groups.get(key) ?? [], element]);
    }
    const near = root.querySelector("[data-loupe-near]");
    const closeness = (group) => {
      if (!near)
        return 0;
      const parent = group[0]?.parentElement;
      let depth = 0;
      for (let node = parent ?? null;node; node = node.parentElement)
        if (node.contains(near)) {
          for (let up = node;up; up = up.parentElement)
            depth++;
          break;
        }
      return depth;
    };
    const score = (group) => closeness(group) * 1000 + (args.words.length > 0 ? group.filter((element) => args.words.some((word) => (element.innerText ?? "").toLowerCase().includes(word))).length : 0);
    const pinned = root.querySelector("[data-loupe-results-parent]");
    let best = [];
    if (pinned) {
      best = groups.get(pinned) ?? [];
    } else {
      let bestParent = null;
      for (const [parent, group] of groups) {
        if (best.length === 0 || score(group) > score(best) || score(group) === score(best) && group.length > best.length) {
          best = group;
          bestParent = parent;
        }
      }
      bestParent?.setAttribute("data-loupe-results-parent", "");
    }
    for (const element of best)
      element.setAttribute("data-loupe-result", "");
    return best.length;
  }, { items: ITEM_SELECTOR, chrome: CHROME_ANCESTORS, words });
}
async function resetResults(scope) {
  await scope.evaluate((root) => {
    for (const element of root.querySelectorAll("[data-loupe-result], [data-loupe-results-parent]")) {
      element.removeAttribute("data-loupe-result");
      element.removeAttribute("data-loupe-results-parent");
    }
  });
}
async function resultTexts(scope, words = []) {
  await tagResults(scope, words);
  return scope.evaluate((root) => [...root.querySelectorAll("[data-loupe-result]")].map((element) => (element.innerText ?? "").replace(/\s+/g, " ").trim()).filter(Boolean));
}
var normalise = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
async function submitQuery(page, box, query) {
  await box.fill(query);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
}
function withCleanup(probe) {
  return {
    ...probe,
    async run(context) {
      try {
        return await probe.run(context);
      } finally {
        await context.page.evaluate(() => {
          for (const element of document.querySelectorAll("[data-loupe-result], [data-loupe-results-parent], [data-loupe-near], [data-loupe-suggestion]")) {
            for (const name of [
              "data-loupe-result",
              "data-loupe-results-parent",
              "data-loupe-near",
              "data-loupe-suggestion"
            ])
              element.removeAttribute(name);
          }
          delete window.__loupeItems;
        }).catch(() => {
          return;
        });
      }
    }
  };
}
var probesWithoutCleanup = [
  {
    id: "UI-244",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen shows the empty message as static text beside a div that looks like a query box; there is no search input to type a misspelling into, no result list to compare, and no working suggestion or clear-filters control to activate."
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope."
        };
      await resetResults(scope);
      const sample = (await resultTexts(scope))[0];
      if (!sample)
        return {
          status: "not-verified",
          reason: "No result is rendered to derive a one-character-off query from."
        };
      const word = sample.split(/\s+/).find((w) => /^[A-Za-z]{5,}$/.test(w) && w.charAt(1) !== w.charAt(2));
      if (!word)
        return {
          status: "not-verified",
          reason: "No alphabetic word of five letters with two different letters at its second and third places in the first result."
        };
      const typo = word.charAt(0) + word.charAt(2) + word.charAt(1) + word.slice(3);
      const outsideRows = ':not(tbody *, thead *, [role="row"] *, [role="listitem"] *, li *)';
      const activeFilters = () => scope.locator(`[aria-pressed="true"]${outsideRows}, input[type="checkbox"]:checked${outsideRows}, [aria-checked="true"]${outsideRows}`).count();
      if (await activeFilters() === 0) {
        const candidate = scope.locator(`[aria-pressed="false"]${outsideRows}, input[type="checkbox"]:not(:checked)${outsideRows}`).first();
        if (await candidate.count() === 0)
          return {
            status: "not-applicable",
            reason: "No filter control to apply."
          };
        await candidate.click({ timeout: 1500 });
      }
      await submitQuery(page, box, typo);
      const emptyText = /no (results|matches|items|records)|nothing (found|matched)|couldn.t find|0 results/i;
      const hasEmptyState = async () => (await resultTexts(scope)).length === 0 || await scope.evaluate((root, source) => new RegExp(source, "i").test(root.innerText ?? ""), emptyText.source);
      if (!await hasEmptyState())
        return {
          status: "not-applicable",
          reason: `Searching "${typo}" still returned results, so the search tolerated the typo and no empty state appeared.`
        };
      const findings = [];
      await scope.evaluate((root) => {
        const phrase = /did you mean|showing results for|show results for|search instead for|maybe you meant/i;
        const interactive = "a[href], button, [role='button'], [role='link']";
        const holder = [...root.querySelectorAll("*")].find((element) => [...element.childNodes].some((node) => node.nodeType === 3 && phrase.test(node.textContent ?? "")));
        const control = holder ? holder.querySelector(interactive) ?? (holder.matches(interactive) ? holder : null) ?? holder.nextElementSibling?.closest(interactive) ?? holder.nextElementSibling?.querySelector(interactive) : null;
        control?.setAttribute("data-loupe-suggestion", "");
      });
      const suggestion = scope.locator("[data-loupe-suggestion]").or(scope.locator("a, button, [role='button']").filter({
        hasText: /\b(did you mean|show results for|search instead for|maybe you meant)\b/i
      }));
      const clear = scope.locator("a, button, [role='button']").filter({
        hasText: /\b(clear|reset|remove)\s+(all\s+)?filters?\b|\bclear all\b|\bloosen\b|\bshow all\b/i
      });
      const hasSuggestion = await suggestion.count() > 0;
      if (!hasSuggestion)
        findings.push({
          message: `the empty state for "${typo}" offers no spelling-suggestion control; needs at least 1`
        });
      if (await clear.count() === 0)
        findings.push({
          message: `the empty state for "${typo}" offers no clear or loosen-filters control; needs at least 1`
        });
      if (hasSuggestion) {
        await suggestion.first().click({ timeout: 1500 });
        await page.waitForTimeout(700);
        if ((await resultTexts(scope)).length === 0)
          findings.push({
            message: "activating the suggestion yields 0 results; needs at least 1"
          });
        await submitQuery(page, box, typo);
      }
      await scope.evaluate((root) => {
        for (const element of root.querySelectorAll("[data-loupe-suggestion]"))
          element.removeAttribute("data-loupe-suggestion");
      });
      if (await clear.count() > 0) {
        await clear.first().click({ timeout: 1500 });
        await page.waitForTimeout(700);
        const remaining = await activeFilters();
        const results = (await resultTexts(scope)).length;
        if (remaining > 0 || results === 0)
          findings.push({
            message: `after clearing filters ${remaining} remain active and ${results} results show; needs 0 and at least 1`
          });
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-245",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is two lines of text describing what Back does; there are no filter, sort or page controls to apply, no result to open, and no history to go back through."
    },
    async run({ page, scope }) {
      const snapshot = () => scope.evaluate((root) => {
        const state = [];
        for (const select of root.querySelectorAll("select"))
          state.push(`select:${select.name || select.id}=${select.value}`);
        for (const input of root.querySelectorAll('input[type="checkbox"], input[type="radio"]'))
          if (!input.closest("tbody, [role=row]"))
            state.push(`${input.type}:${input.name}:${input.value}=${input.checked}`);
        for (const pressed of root.querySelectorAll("[aria-pressed]"))
          state.push(`pressed:${pressed.textContent?.trim()}=${pressed.getAttribute("aria-pressed")}`);
        for (const sorted of root.querySelectorAll("[aria-sort]"))
          state.push(`sort:${sorted.textContent?.trim()}=${sorted.getAttribute("aria-sort")}`);
        for (const current of root.querySelectorAll('[aria-current="page"]'))
          state.push(`page=${current.textContent?.trim()}`);
        return state.join("|");
      });
      const filterSelector = 'select, input[type="checkbox"]:not(:checked), input[type="radio"]:not(:checked), [aria-pressed="false"]';
      const candidates = scope.locator(filterSelector);
      let filter = null;
      for (let index = 0;index < await candidates.count(); index++) {
        const candidate = candidates.nth(index);
        const inRows = await candidate.evaluate((element) => !!element.closest("tbody, [role=row], [role=listitem]"));
        if (!inRows && await candidate.isVisible()) {
          filter = candidate;
          break;
        }
      }
      if (!filter)
        return {
          status: "not-applicable",
          reason: "No filter control in scope."
        };
      await resetResults(scope);
      const resultsBefore = await resultTexts(scope);
      if (resultsBefore.length === 0)
        return {
          status: "not-applicable",
          reason: "No result list in scope for a filter to narrow."
        };
      const urlBefore = page.url();
      const tokens = [];
      const isSelect = await filter.evaluate((el) => el.tagName === "SELECT");
      if (isSelect) {
        const options = await filter.evaluate((element) => [...element.options].map((o) => o.value));
        const current = await filter.inputValue();
        const next = options.find((value) => value !== current);
        if (!next)
          return {
            status: "not-applicable",
            reason: "The only select has a single option."
          };
        await filter.selectOption(next);
        tokens.push(next);
      } else {
        await filter.click({ timeout: 1500 });
        tokens.push(await filter.getAttribute("value") ?? await filter.getAttribute("name") ?? (await filter.textContent() ?? "").trim());
      }
      const sort = scope.locator('select[name*="sort" i], select[aria-label*="sort" i], [aria-sort] button, button[aria-label*="sort" i]').first();
      let sortApplied = false;
      if (await sort.count() > 0 && await sort.isVisible()) {
        const tag = await sort.evaluate((el) => el.tagName);
        if (tag === "SELECT") {
          const options = await sort.evaluate((element) => [...element.options].map((o) => o.value));
          const next = options.find((v) => v !== options[0]);
          if (next) {
            await sort.selectOption(next);
            sortApplied = true;
          }
        } else {
          await sort.click({ timeout: 1500 });
          sortApplied = true;
        }
      }
      const nextPage = scope.locator('a[rel~="next"], [aria-label="Next" i], [aria-label*="next page" i], nav[aria-label*="pagination" i] :is(a, button):has-text("Next")').first();
      let pageApplied = false;
      if (await nextPage.count() > 0 && await nextPage.isEnabled()) {
        await nextPage.click({ timeout: 1500 });
        pageApplied = true;
      }
      await page.waitForTimeout(500);
      const findings = [];
      const urlAfter = page.url();
      const decoded = decodeQuery(new URL(urlAfter).search);
      const resultsChanged = JSON.stringify(await resultTexts(scope)) !== JSON.stringify(resultsBefore);
      if (urlAfter === urlBefore && !resultsChanged)
        return {
          status: "not-applicable",
          reason: "Activating the control changed neither the results nor the address, so it does not filter the list."
        };
      if (urlAfter === urlBefore)
        findings.push({
          message: `page.url() is unchanged after applying a filter${sortApplied ? ", sort" : ""}${pageApplied ? " and page" : ""}; every applied control must appear in the query string`
        });
      else {
        for (const token of tokens)
          if (token && !decoded.toLowerCase().includes(token.toLowerCase()))
            findings.push({
              message: `query string "${decoded}" does not carry the filter value "${token}"`
            });
        if (sortApplied && !/sort|order/i.test(decoded))
          findings.push({
            message: `query string "${decoded}" carries no sort`
          });
        if (pageApplied && !/page|offset|cursor|\bp=/i.test(decoded))
          findings.push({
            message: `query string "${decoded}" carries no page`
          });
      }
      const stateAfter = await snapshot();
      await resetResults(scope);
      const firstItems = (await resultTexts(scope)).slice(0, 10);
      const link = scope.locator('[data-loupe-result] a[href]:not([target="_blank"]):not([href^="#"])').first();
      if (await link.count() > 0) {
        await link.click({ timeout: 1500 });
        await page.waitForLoadState("load");
        await page.goBack();
        await page.waitForLoadState("load");
        await page.waitForTimeout(300);
        const restored = await snapshot();
        if (restored !== stateAfter)
          findings.push({
            message: `after goBack the controls read "${restored}", before navigation they read "${stateAfter}"`
          });
      }
      const browser = page.context().browser();
      if (!browser)
        return findings.length > 0 ? { status: "fail", findings } : {
          status: "not-verified",
          reason: "No browser handle to open a fresh context."
        };
      const fresh = await browser.newContext();
      try {
        const other = await fresh.newPage();
        await other.goto(urlAfter);
        await other.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {
          return;
        });
        const freshItems = (await resultTexts(other.locator("body"))).slice(0, 10);
        if (JSON.stringify(freshItems) !== JSON.stringify(firstItems))
          findings.push({
            message: `the URL opened in a fresh context lists ${freshItems.length} first-page results that differ from the ${firstItems.length} seen before`
          });
      } finally {
        await fresh.close();
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-246",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const rowBoxes = scope.locator('input[type="checkbox"], [role="checkbox"]');
      const isRowBox = (box) => box.evaluate((element) => {
        const label = (element.getAttribute("aria-label") ?? "").toLowerCase();
        if (/select all|all rows|toggle all/.test(label) || element.closest("thead, [role=columnheader]"))
          return false;
        if (element.closest('fieldset, [role="group"], [role="radiogroup"], nav, aside, [role="search"]'))
          return false;
        return !!element.closest("tr, [role=row], [role=gridcell]") || /\bselect\b|\brow\b/.test(label);
      });
      const countChecked = async () => {
        let checked = 0;
        const total = await rowBoxes.count();
        for (let index = 0;index < total; index++) {
          const box = rowBoxes.nth(index);
          if (!await isRowBox(box))
            continue;
          if (await box.evaluate((el) => el.checked || el.getAttribute("aria-checked") === "true"))
            checked++;
        }
        return checked;
      };
      const selectSome = async (limit) => {
        let clicked = 0;
        const total = await rowBoxes.count();
        for (let index = 0;index < total && clicked < limit; index++) {
          const box = rowBoxes.nth(index);
          if (!await isRowBox(box) || !await box.isVisible())
            continue;
          if (await box.isChecked().catch(() => false))
            continue;
          await box.check({ timeout: 1500 }).catch(() => {
            return;
          });
          clicked++;
        }
        return clicked;
      };
      let selected = await countChecked();
      if (selected === 0) {
        selected += await selectSome(3);
        const next = scope.locator('a[rel~="next"], [aria-label="Next" i], [aria-label*="next page" i], button:text-is("Next"), a:text-is("Next")').first();
        if (selected > 0 && await next.count() > 0 && await next.isEnabled()) {
          await next.click({ timeout: 1500 });
          await page.waitForTimeout(400);
          selected += await selectSome(2);
        }
      }
      if (selected === 0)
        return {
          status: "not-applicable",
          reason: "No row selection checkboxes in scope."
        };
      const outcome = await scope.evaluate((root, total) => {
        const pattern = new RegExp(`(^|[^\\d.,])${total}([^\\d,]|$)`);
        const ownText = (element) => [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join(" ").trim();
        const visibleElements = [
          ...root.querySelectorAll("*")
        ].filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        const selectionText = visibleElements.some((element) => {
          const text = ownText(element);
          return text.length < 120 && pattern.test(text) && /select/i.test(text);
        });
        const actions = visibleElements.filter((element) => /^\s*(delete|remove|archive|discard)/i.test(element.getAttribute("aria-label") ?? ownText(element)));
        const actionNamed = actions.some((element) => pattern.test(`${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""} ${element.parentElement?.textContent ?? ""}`));
        const clear = visibleElements.some((element) => /^\s*(clear|deselect|unselect|reset)/i.test(element.getAttribute("aria-label") ?? ownText(element)));
        return {
          selectionText,
          hasActions: actions.length > 0,
          actionNamed,
          clear
        };
      }, selected);
      const findings = [];
      if (!outcome.selectionText)
        findings.push({
          message: `no visible selection text states the total of ${selected} selected rows`
        });
      if (outcome.hasActions && !outcome.actionNamed)
        findings.push({
          message: `the destructive action's name or adjacent text does not contain ${selected}`
        });
      if (!outcome.clear)
        findings.push({ message: "no control resets the selection to 0" });
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-247",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's 'Select all 1,240' is a styled span, not a link or button, so the probe (which needs a real control to activate and then reads the new selected count) cannot find it; and the stage has no pagination or table behind its two sample rows."
    },
    async run({ page, scope }) {
      const header = scope.locator('thead input[type="checkbox"], [role="columnheader"] input[type="checkbox"], input[type="checkbox"][aria-label*="select all" i], [role="checkbox"][aria-label*="select all" i]').first();
      if (await header.count() === 0)
        return {
          status: "not-applicable",
          reason: "No select-all checkbox in scope."
        };
      const paginated = await scope.evaluate((root) => !!root.querySelector('[aria-label*="pagination" i], a[rel~="next"], [aria-label*="next page" i]') || /\bof\s+[\d,]{2,}\b/i.test(root.textContent ?? "") || [...root.querySelectorAll("button, a")].some((element) => /^\s*(next|load more)\b/i.test(element.textContent ?? "")));
      if (!paginated)
        return {
          status: "not-applicable",
          reason: "The rows are not paginated, so every matching row is on this page."
        };
      const wasChecked = await header.isChecked().catch(() => false);
      if (!wasChecked)
        await header.check({ timeout: 1500 });
      await page.waitForTimeout(300);
      const read = (total) => scope.evaluate((root, known) => {
        const ownText = (element) => [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join(" ").replace(/\s+/g, " ").trim();
        const visible = [...root.querySelectorAll("*")].filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        const interactive = visible.filter((element) => element.matches("a[href], button, [role='button'], [role='link']"));
        let found = null;
        for (const element of interactive) {
          const text = (element.getAttribute("aria-label") || element.textContent || "").replace(/\s+/g, " ");
          if (/this page|visible|shown/i.test(text))
            continue;
          const match = /\b(?:select|choose)\s+all\s+(?:[a-z]+\s+)?([\d,]{2,})\b|\ball\s+([\d,]{2,})\s+[a-z]+/i.exec(text);
          if (match) {
            found = parseInt((match[1] ?? match[2] ?? "").replace(/,/g, ""), 10);
            break;
          }
        }
        const pageStatement = visible.some((element) => /\d[\d,]*[^.]*\b(this page|on page|visible|shown)\b|\b(this page|current page)\b[^.]*\d/i.test(ownText(element)));
        const target = known ?? found;
        const selectedTotal = target !== null && visible.some((element) => {
          const text = ownText(element).replace(/,/g, "");
          return new RegExp(`\\b${target}\\b`).test(text) && /\bselected\b/i.test(text) && !/select\s+all/i.test(text);
        });
        return { total: found, pageStatement, selectedTotal };
      }, total);
      const before = await read(null);
      const findings = [];
      if (!before.pageStatement)
        findings.push({
          message: "after checking the header box no visible text says the selection is only the rows on this page"
        });
      if (before.total === null)
        findings.push({
          message: "no link or button offers to extend the selection to every matching row (needs a label that includes the total)"
        });
      else {
        const control = scope.locator("a[href], button, [role='button'], [role='link']").filter({
          hasText: /select\s+all\s+(?:\w+\s+)?[\d,]{2,}|all\s+[\d,]{2,}/i
        }).first();
        if (await control.count() > 0) {
          await control.click({ timeout: 1500 });
          await page.waitForTimeout(300);
          const after = await read(before.total);
          if (!after.selectedTotal)
            findings.push({
              message: `after activating the extend control the visible text does not state ${before.total} selected`
            });
        }
      }
      if (!wasChecked)
        await header.uncheck({ timeout: 1500 }).catch(() => {
          return;
        });
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-248",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen shows a div that looks like a search box and a static result count; nothing can be typed into it, and the seeded record only appears as already-rendered markup."
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope."
        };
      await resetResults(scope);
      await tagResults(scope);
      const title = await scope.evaluate((root) => {
        const item = root.querySelector("[data-loupe-result]");
        if (!item)
          return null;
        const heading = item.querySelector("h1, h2, h3, h4, a, b, strong");
        return ((heading ?? item).innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
      });
      if (!title || title.length < 4)
        return {
          status: "not-verified",
          reason: "No result title to build query variants from."
        };
      const addAccent = title.replace(/[aeiou]/i, (v) => ({ a: "á", e: "é", i: "í", o: "ó", u: "ú" })[v.toLowerCase()] ?? v);
      const middle = Math.floor(title.length / 2);
      const variants = [
        ["upper case", title.toUpperCase()],
        ["lower case", title.toLowerCase()],
        ["no punctuation", title.replace(/[^\p{L}\p{N}\s]/gu, "")],
        ["accent added", addAccent],
        ["one typo", title.slice(0, middle) + title.slice(middle + 1)]
      ];
      const original = await box.inputValue();
      const findings = [];
      for (const [name, query] of variants) {
        await submitQuery(page, box, query);
        const found = (await resultTexts(scope)).slice(0, 10).some((text) => normalise(text).includes(normalise(title)));
        if (!found)
          findings.push({
            message: `the query "${query}" (${name}) does not return "${title}" on the first page`
          });
      }
      await submitQuery(page, box, original);
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-249",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen's query is a div rather than a search input and its results are static boxes, so the probe has no box to type into and no search to wait on; the highlight itself could only be read from markup that was never produced by a search."
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope."
        };
      await resetResults(scope);
      let query = (await box.inputValue()).trim();
      if (!query) {
        const first = (await resultTexts(scope))[0] ?? "";
        const word = first.split(/\s+/).filter((w) => /^[A-Za-z]{5,}$/.test(w)).sort((a, b) => b.length - a.length)[0];
        if (!word)
          return {
            status: "not-verified",
            reason: "No term available to search for."
          };
        query = word;
        await submitQuery(page, box, query);
      }
      await tagResults(scope, query.toLowerCase().split(/\s+/).filter((word) => word.length >= 2));
      const outcome = await scope.evaluate((root, args) => {
        const words = args.query.toLowerCase().split(/\s+/).filter((word) => word.length >= 2);
        const items = [
          ...root.querySelectorAll("[data-loupe-result]")
        ].slice(0, 10);
        const findings = [];
        const emphasised = (element) => {
          const parent = element.parentElement;
          if (!parent)
            return false;
          const own = getComputedStyle(element);
          const around = getComputedStyle(parent);
          const painted = (value) => value !== "rgba(0, 0, 0, 0)";
          return painted(own.backgroundColor) && own.backgroundColor !== around.backgroundColor || Number(own.fontWeight) - Number(around.fontWeight) >= 200 || own.textDecorationLine.includes("underline") && !around.textDecorationLine.includes("underline");
        };
        items.forEach((item, index) => {
          const text = (item.textContent ?? "").toLowerCase();
          const shown = words.filter((word) => text.includes(word));
          if (shown.length === 0) {
            findings.push({
              message: `result ${index + 1} does not display the matched term "${args.query}" in its own text`
            });
            return;
          }
          const marked = [
            ...item.querySelectorAll("mark, *")
          ].some((element) => {
            const inner = (element.textContent ?? "").toLowerCase();
            const wrapped = shown.find((word) => inner.includes(word) && inner.length <= word.length + 12);
            if (!wrapped)
              return false;
            if (element.tagName === "MARK")
              return true;
            return getComputedStyle(element).display === "inline" && !/^(A|H[1-6])$/.test(element.tagName) && emphasised(element);
          });
          if (!marked)
            findings.push({
              message: `result ${index + 1} shows "${args.query}" without a mark element or distinct styling around the matched word`
            });
        });
        return { count: items.length, findings };
      }, { query });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "The search rendered no result items."
        };
      return outcome.findings.length > 0 ? { status: "fail", findings: outcome.findings } : { status: "pass" };
    }
  },
  {
    id: "UI-250",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The rule pushes a new item through a mocked WebSocket, EventSource or poll response while a feed is scrolled; the specimen is a static mock list with no transport to push through and no scrolling container."
    },
    async run({ page, scope }) {
      await resetResults(scope);
      const total = await tagResults(scope);
      if (total < 3)
        return {
          status: "not-applicable",
          reason: "No feed with at least three items in scope."
        };
      const chosen = scope.locator("[data-loupe-result]").nth(Math.floor(total / 2));
      await chosen.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const outcome = await chosen.evaluate(async (element) => {
        const list = element.parentElement;
        if (!list || list.children.length < 3)
          return null;
        const startTop = element.getBoundingClientRect().top;
        const pendingPattern = /\b\d+\+?\s+(new|more|unread)\b|\bnew (posts?|items?|messages?|updates?|results?)\b/i;
        let added = 0;
        let inserted = 0;
        const observer = new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes) {
              added++;
              if (!(node instanceof HTMLElement && (pendingPattern.test(node.textContent ?? "") || node.querySelector("button, a, [role='button']")) && (node.textContent ?? "").trim().length < 40))
                inserted++;
            }
        });
        observer.observe(list, { childList: true });
        await new Promise((resolve) => setTimeout(resolve, 3000));
        observer.disconnect();
        const pendingControl = [
          ...document.querySelectorAll("button, a, [role='button']")
        ].find((control) => pendingPattern.test(control.textContent ?? ""));
        return {
          moved: element.getBoundingClientRect().top - startTop,
          added,
          inserted,
          pending: pendingControl?.textContent?.trim() ?? null
        };
      });
      if (!outcome)
        return {
          status: "not-verified",
          reason: "The chosen item is not in a list of at least three entries that can be observed."
        };
      if (outcome.added === 0)
        return {
          status: "not-verified",
          reason: "No live update arrived within 3 seconds, so the feed's behavior was not exercised; push an item through the app's transport to verify."
        };
      const findings = [];
      if (Math.abs(outcome.moved) > 1)
        findings.push({
          message: `the item being read moved ${outcome.moved.toFixed(1)}px when new items arrived; limit 1px`
        });
      if (outcome.inserted > 0)
        findings.push({
          message: `${outcome.inserted} new item(s) were inserted into the list before any "N new" control was activated; they must wait behind one that states the count`
        });
      if (findings.length > 0)
        return { status: "fail", findings };
      if (!outcome.pending)
        return {
          status: "not-verified",
          reason: "The list changed, but no control stating a count of new items was found to hold them back."
        };
      return { status: "pass" };
    }
  },
  {
    id: "UI-251",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen is two lines describing what happens when Load more is clicked; there is no list, no button, no scroll position and no focus to measure."
    },
    async run({ page, scope }) {
      const more = scope.locator("button, a, [role='button']").filter({ hasText: /load more|show more|more results|view more/i }).first();
      if (await more.count() === 0)
        return {
          status: "not-applicable",
          reason: "No load-more control in scope."
        };
      await more.scrollIntoViewIfNeeded();
      await resetResults(scope);
      await more.evaluate((element) => element.setAttribute("data-loupe-near", ""));
      await tagResults(scope);
      const before = await page.evaluate(() => {
        const items = [
          ...document.querySelectorAll("[data-loupe-result]")
        ];
        window.__loupeItems = items;
        return { scrollY: window.scrollY, count: items.length };
      });
      await more.click({ timeout: 1500 });
      const readAfter = async () => {
        await tagResults(scope);
        return page.evaluate(() => {
          const holder = window;
          const prior = holder.__loupeItems ?? [];
          const items = [
            ...document.querySelectorAll("[data-loupe-result]")
          ];
          const fresh = items.filter((element) => !prior.includes(element));
          const priorKept = prior.every((element) => element.isConnected);
          const order = prior.every((element, index) => index === 0 || !!(prior[index - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
          const active = document.activeElement;
          return {
            scrollY: window.scrollY,
            fresh: fresh.length,
            priorKept,
            order,
            focusInFirst: !!active && !!fresh[0] && fresh[0].contains(active)
          };
        });
      };
      let after = await readAfter();
      for (let wait = 0;wait < 6 && after.fresh === 0; wait++) {
        await page.waitForTimeout(500);
        after = await readAfter();
      }
      await page.evaluate(() => {
        delete window.__loupeItems;
        for (const element of document.querySelectorAll("[data-loupe-near]"))
          element.removeAttribute("data-loupe-near");
      });
      if (after.fresh === 0)
        return {
          status: "not-verified",
          reason: "Load more added no new items within the wait."
        };
      const findings = [];
      if (after.scrollY < before.scrollY - 1)
        findings.push({
          message: `scrollY went from ${Math.round(before.scrollY)} to ${Math.round(after.scrollY)}; it must not move backward`
        });
      if (!after.priorKept || !after.order)
        findings.push({
          message: "prior items were replaced or reordered instead of kept in place"
        });
      if (!after.focusInFirst)
        findings.push({
          message: "document.activeElement is not in the first newly appended item"
        });
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-252",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen narrates the table's state before and after a rename in plain text; it has no sortable table, no edit control and no save to perform."
    },
    async run({ page, scope }) {
      const state = () => scope.evaluate((root) => ({
        sort: [...root.querySelectorAll("[aria-sort]")].map((el) => `${el.textContent?.trim()}=${el.getAttribute("aria-sort")}`).join("|"),
        filters: Object.fromEntries([...root.querySelectorAll("select, input")].filter((el) => !el.closest("tbody, [role=row], dialog, [role=dialog]") && el.type !== "hidden").map((el, index) => [
          `${el.tagName.toLowerCase()}:${el.name || el.id || el.getAttribute("aria-label") || index}`,
          /checkbox|radio/.test(el.type) ? String(el.checked) : el.value
        ])),
        page: root.querySelector('[aria-current="page"]')?.textContent?.trim() ?? "",
        search: location.search
      }));
      const sorted = scope.locator('[aria-sort]:not([aria-sort="none"])').first();
      if (await sorted.count() === 0)
        return {
          status: "not-applicable",
          reason: "No column is sorted in scope."
        };
      const edit = scope.locator("tbody button, [role=row] button, tbody a, [role=row] a").filter({ hasText: /edit|rename/i }).first();
      if (await edit.count() === 0)
        return {
          status: "not-applicable",
          reason: "No row edit control in scope."
        };
      const before = await state();
      const rowKey = await edit.evaluate((element) => {
        const row = element.closest("tr, [role=row]");
        const cell = row?.querySelector("th, td, [role=cell], [role=gridcell]");
        return (cell?.textContent ?? "").replace(/\s+/g, " ").trim();
      });
      const rowIndex = (key) => scope.evaluate((root, wanted) => {
        const rows = [
          ...root.querySelectorAll("tbody tr, [role=row]")
        ].filter((row) => !row.querySelector("[role=columnheader]"));
        return rows.findIndex((row) => (row.querySelector("th, td, [role=cell], [role=gridcell]")?.textContent ?? "").replace(/\s+/g, " ").trim().startsWith(wanted));
      }, key);
      const rowBefore = rowKey ? await rowIndex(rowKey) : -1;
      await edit.click({ timeout: 1500 });
      await page.waitForTimeout(300);
      const field = page.locator('dialog[open] input:not([type="hidden"]), [role="dialog"] input:not([type="hidden"]), tbody input[type="text"], [role=row] input[type="text"]').first();
      if (await field.count() === 0)
        return {
          status: "not-verified",
          reason: "Editing a row did not reveal a text field to change."
        };
      await field.press("End");
      await field.pressSequentially(" ", { delay: 10 });
      const save = page.locator("button").filter({ hasText: /^\s*(save|done|update|apply)/i }).first();
      if (await save.count() > 0)
        await save.click({ timeout: 1500 });
      else
        await page.keyboard.press("Enter");
      await page.waitForTimeout(700);
      const after = await state();
      const findings = [];
      for (const key of ["sort", "page", "search"])
        if (before[key] !== after[key])
          findings.push({
            message: `${key} changed from "${before[key]}" to "${after[key]}" after saving one row`
          });
      for (const [name, value] of Object.entries(before.filters))
        if (name in after.filters && after.filters[name] !== value)
          findings.push({
            message: `filter ${name} changed from "${value}" to "${after.filters[name]}" after saving one row`
          });
      if (rowBefore >= 0) {
        const rowAfter = await rowIndex(rowKey);
        if (rowAfter !== rowBefore)
          findings.push({
            message: `the edited row "${rowKey.slice(0, 30)}" moved from position ${rowBefore} to ${rowAfter === -1 ? "out of view" : rowAfter} after saving; limit 0 positions`
          });
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  },
  {
    id: "UI-253",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope."
        };
      await box.focus();
      let typed = await box.inputValue();
      if (!typed) {
        await box.pressSequentially("rep", { delay: 20 });
        typed = "rep";
        await page.waitForTimeout(400);
      }
      const hasSuggestions = await box.evaluate((field) => {
        const fieldBox = field.getBoundingClientRect();
        const shown = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        if ([
          ...document.querySelectorAll('[role="option"], [role="listbox"]')
        ].some(shown))
          return true;
        return [...document.querySelectorAll("body *")].some((element) => {
          if (element === field || element.contains(field))
            return false;
          const style = getComputedStyle(element);
          if (style.position !== "absolute" && style.position !== "fixed")
            return false;
          const rect = element.getBoundingClientRect();
          const overlap = Math.min(rect.right, fieldBox.right) - Math.max(rect.left, fieldBox.left);
          return rect.width > 0 && rect.height > 0 && overlap >= fieldBox.width / 2 && rect.top >= fieldBox.bottom - 2 && rect.top <= fieldBox.bottom + 40 && element.children.length >= 2;
        });
      });
      if (!hasSuggestions)
        return {
          status: "not-applicable",
          reason: "No suggestion list appears under the search field, so Enter has no suggestion to take."
        };
      const requests = [];
      const record = (request) => requests.push(request.url());
      const urlBefore = page.url();
      page.on("request", record);
      try {
        await page.keyboard.press("Enter");
        await page.waitForTimeout(500);
      } finally {
        page.off("request", record);
      }
      const findings = [];
      const navigated = page.url() !== urlBefore;
      if (navigated) {
        const decoded = decodeQuery(page.url());
        if (!decoded.toLowerCase().includes(typed.trim().toLowerCase()))
          findings.push({
            message: `Enter navigated to "${decoded}", which does not carry the typed text "${typed}"`
          });
      } else {
        const state = await box.evaluate((element) => ({
          value: element.value ?? element.textContent ?? "",
          active: element.getAttribute("aria-activedescendant")
        }));
        if (state.value.trim() !== typed.trim())
          findings.push({
            message: `Enter replaced the typed text "${typed}" with "${state.value}"; the submitted query must equal the typed text`
          });
        if (state.active)
          findings.push({
            message: `aria-activedescendant="${state.active}" is set without any arrow key press`
          });
        const searches = requests.filter((url) => /[?&](q|query|search|term)=/i.test(url));
        if (searches.length > 0 && !searches.some((url) => decodeQuery(url).toLowerCase().includes(typed.trim().toLowerCase())))
          findings.push({
            message: `the request sent on Enter does not carry the typed text "${typed}"`
          });
        await box.fill(typed);
        await page.waitForTimeout(400);
        if (await scope.locator('[role="option"]:visible').count() > 0) {
          await box.press("ArrowDown");
          await page.waitForTimeout(150);
          const highlighted = await box.evaluate((element) => {
            const id = element.getAttribute("aria-activedescendant");
            const described = id ? document.getElementById(id) : null;
            const focused = document.activeElement?.closest("[role=option]");
            const marked = document.querySelector('[role="option"][aria-selected="true"]');
            return (described ?? focused ?? marked)?.textContent?.trim() ?? "";
          });
          if (!highlighted) {
            findings.push({
              message: "ArrowDown highlights no suggestion (no aria-activedescendant, focused option or selected option)"
            });
          } else {
            const urlAfterArrow = page.url();
            const sent = [];
            const note = (request) => sent.push(request.url());
            page.on("request", note);
            try {
              await box.press("Enter");
              await page.waitForTimeout(500);
            } finally {
              page.off("request", note);
            }
            const wanted = highlighted.toLowerCase();
            const value = await box.inputValue().then((text) => text.trim().toLowerCase()).catch(() => "");
            const submitted = value === wanted || page.url() !== urlAfterArrow && decodeQuery(page.url()).toLowerCase().includes(wanted) || sent.some((url) => decodeQuery(url).toLowerCase().includes(wanted));
            if (!submitted)
              findings.push({
                message: `after ArrowDown highlighted "${highlighted.slice(0, 30)}", Enter submitted "${value.slice(0, 30)}" instead of the highlighted suggestion`
              });
          }
        }
      }
      return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
    }
  }
];
var probes22 = probesWithoutCleanup.map(withCleanup);

// src/probes/categories/touch.ts
function verdict13(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function atViewport2(page, size, work) {
  const previous = page.viewportSize();
  await page.setViewportSize(size);
  try {
    return await work();
  } finally {
    if (previous)
      await page.setViewportSize(previous);
  }
}
async function structuralPath(scope) {
  return scope.evaluate((element) => {
    const parts = [];
    for (let node = element;node && node !== document.documentElement; node = node.parentElement) {
      if (node === document.body) {
        parts.unshift("body");
        break;
      }
      const siblings = node.parentElement ? [...node.parentElement.children] : [];
      parts.unshift(`${node.tagName.toLowerCase()}:nth-child(${siblings.indexOf(node) + 1})`);
    }
    return parts.join(" > ");
  });
}
async function inMobileContext(page, scope, size, work) {
  const browser = page.context().browser();
  if (!browser)
    return null;
  const path = await structuralPath(scope);
  const context = await browser.newContext({
    viewport: size,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  try {
    const mobile = await context.newPage();
    await mobile.goto(page.url(), { waitUntil: "load" });
    await mobile.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {
      return;
    });
    return await work(mobile, mobile.locator(path).first());
  } finally {
    await context.close();
  }
}
var probes23 = [
  {
    id: "UI-121",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The check needs a touch context where (hover: none) is true, which the headless desktop stage is not, and the specimen's rows hold no button element in either variant (its hover-only action is simply absent and the fixed one is a span), so there is no control to measure."
    },
    async run({ page, scope }) {
      const outcome = await inMobileContext(page, scope, { width: 390, height: 844 }, async (mobile, mobileScope) => {
        const hoverNone = await mobile.evaluate(() => matchMedia("(hover: none)").matches);
        if (!hoverNone)
          return { hoverNone };
        const measured = await mobileScope.evaluate((root) => {
          const rows = [
            ...root.querySelectorAll("tbody tr, [role=row], li, [role=listitem]")
          ].filter((row) => row.checkVisibility() && !row.closest("nav, [role=navigation], [role=menu], [role=menubar], [role=tablist], [role=listbox], [role=tree], [role=toolbar]") && !row.querySelector("th") && !row.parentElement?.closest("li, tr, [role=row], [role=listitem]"));
          const hiddenByDesign = "[hidden], [aria-hidden=true], dialog, [role=dialog], [role=alertdialog], [role=menu], template, details:not([open]) > :not(summary)";
          const findings = [];
          for (const row of rows) {
            const controls = [
              ...row.querySelectorAll("button, [role=button], input[type=button]")
            ].filter((control) => !control.closest(hiddenByDesign));
            if (controls.length === 0)
              continue;
            const sizes = controls.map((control) => {
              const rect = control.getBoundingClientRect();
              const visible = control.checkVisibility({
                opacityProperty: true,
                visibilityProperty: true
              });
              return { visible, width: rect.width, height: rect.height };
            });
            const usable = sizes.some((entry) => entry.visible && entry.width >= 24 && entry.height >= 24);
            if (!usable) {
              const best = sizes.reduce((a, b) => a.width * a.height >= b.width * b.height ? a : b);
              findings.push({
                message: `row has ${controls.length} action control(s) but none is displayed, opaque and at least 24x24 CSS px without hover (largest: ${best.width.toFixed(0)}x${best.height.toFixed(0)}, ${best.visible ? "visible" : "hidden or transparent"})`,
                element: `${row.tagName.toLowerCase()}: ${(row.textContent ?? "").trim().slice(0, 30)}`
              });
            }
          }
          return { rows: rows.length, findings };
        });
        return { hoverNone, ...measured };
      });
      if (outcome === null)
        return {
          status: "not-verified",
          reason: "A second, touch-enabled browser context could not be opened from this page's browser."
        };
      if (!outcome.hoverNone)
        return {
          status: "not-verified",
          reason: "(hover: none) did not match in the isMobile and hasTouch context, so hover-only actions cannot be told from visible ones."
        };
      if (outcome.rows === 0)
        return {
          status: "not-applicable",
          reason: "No list or table rows in scope."
        };
      return verdict13(outcome.findings);
    }
  },
  {
    id: "UI-124",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws a fake keyboard and a div styled as a field; there is no input element whose type and inputmode the probe can read."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const validTokens = new Set("off on name honorific-prefix given-name additional-name family-name honorific-suffix nickname username new-password current-password one-time-code organization-title organization street-address address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-exp cc-exp-month cc-exp-year cc-csc cc-type transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url photo tel tel-country-code tel-national tel-area-code tel-local tel-local-prefix tel-local-suffix tel-extension email impp webauthn".split(" "));
        const sections = new Set([
          "home",
          "work",
          "mobile",
          "fax",
          "pager",
          "shipping",
          "billing"
        ]);
        const inputs = root.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=file]):not([type=range])");
        const findings = [];
        let count = 0;
        for (const input of inputs) {
          if (input.disabled || !input.checkVisibility())
            continue;
          const labelText = [...input.labels ?? []].map((label) => label.textContent ?? "").join(" ");
          const description = [
            input.name,
            input.id,
            input.autocomplete,
            input.getAttribute("aria-label") ?? "",
            input.placeholder,
            labelText
          ].join(" ");
          const label = `input${input.name ? `[name=${input.name}]` : input.id ? `#${input.id}` : ""}`;
          const autocomplete = (input.getAttribute("autocomplete") ?? "").toLowerCase();
          const inputmode = (input.getAttribute("inputmode") ?? "").toLowerCase();
          const tokens = autocomplete.split(/\s+/).filter(Boolean);
          const checkable = tokens.filter((token) => !sections.has(token) && !token.startsWith("section-"));
          const matched = (pattern) => pattern.test(description);
          const isCardSecurityCode = tokens.includes("cc-csc") || matched(/\b(cvv|cvc|cid)\b|cc-csc|card (security|verification)/i);
          const isCode = !isCardSecurityCode && (tokens.includes("one-time-code") || matched(/\botp\b|one[-_ ]?time|(verification|verify|authenticat\w*|auth|confirmation|login|sign[-\s]?in|sms|text|security|2fa|mfa)[-_ ]?code|\b(2fa|mfa)\b|passcode/i));
          const isPhone = matched(/phone|\btel\b|\bmobile\b|\bcell\b/i);
          const isNumeric = matched(/\bpin\b|\bzip|postal|card[-_ ]?number|cc-number/i);
          if (!isCode && !isPhone && !isNumeric && !tokens.some((token) => token.length > 0))
            continue;
          if (!isCode && !isPhone && !isNumeric) {
            count += 1;
            const unknown = checkable.find((token) => !validTokens.has(token));
            if (unknown)
              findings.push({
                message: `autocomplete token "${unknown}" is not valid (autocomplete-valid)`,
                element: label
              });
            continue;
          }
          count += 1;
          if (isCode) {
            if (inputmode !== "numeric")
              findings.push({
                message: `one-time-code field has inputmode "${inputmode}", not numeric`,
                element: label
              });
            if (!tokens.includes("one-time-code"))
              findings.push({
                message: `one-time-code field has autocomplete "${autocomplete}", not one-time-code`,
                element: label
              });
          } else if (isPhone) {
            if (input.type !== "tel" && inputmode !== "tel")
              findings.push({
                message: `phone field has type "${input.type}" and inputmode "${inputmode}", neither tel`,
                element: label
              });
          } else if (inputmode !== "numeric") {
            findings.push({
              message: `numeric-only field has inputmode "${inputmode}", not numeric`,
              element: label
            });
          }
          const unknown = checkable.find((token) => !validTokens.has(token));
          if (unknown)
            findings.push({
              message: `autocomplete token "${unknown}" is not valid (autocomplete-valid)`,
              element: label
            });
        }
        return { count, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No code, phone, PIN, postal or card-number field in scope."
        };
      return verdict13(outcome.findings);
    }
  },
  {
    id: "UI-125",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's fields are divs, not input elements, and the defect is a transform: scale() zoom inside a drawn phone, so no control has a computed font-size to read."
    },
    async run({ page, scope }) {
      const outcome = await atViewport2(page, { width: 390, height: 844 }, () => scope.evaluate((root) => {
        const controls = root.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=color]), select, textarea");
        const findings = [];
        let count = 0;
        for (const control of controls) {
          if (!control.checkVisibility())
            continue;
          count += 1;
          const size = parseFloat(getComputedStyle(control).fontSize);
          if (size < 16)
            findings.push({
              message: `computed font-size ${size}px < 16px`,
              element: `${control.tagName.toLowerCase()}${control.name ? `[name=${control.name}]` : ""}`
            });
        }
        return { count, findings };
      }));
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No visible text input, select or textarea in scope."
        };
      return verdict13(outcome.findings);
    }
  },
  {
    id: "UI-128",
    tier: "behavior",
    calibration: {
      representable: false,
      reason: "The specimen map is a static drawing with no gesture handling, and the check needs a real scrollable page, a touch emulation session, and a one-finger swipe."
    },
    async run({ page, scope }) {
      const mapSelector = 'iframe[src*="maps" i], iframe[src*="mapbox" i], iframe[src*="openstreetmap" i], [class*="leaflet-container"], [class*="mapboxgl-map"], [class*="gm-style"], [class~="map"], [id="map"]';
      let map = null;
      for (const candidate of await scope.locator(mapSelector).all()) {
        const box = await candidate.boundingBox();
        if (box && box.width >= 150 && box.height >= 100) {
          map = candidate;
          break;
        }
      }
      if (!map)
        return {
          status: "not-applicable",
          reason: "No embedded map in scope."
        };
      const mapTarget = map;
      const session = await page.context().newCDPSession(page);
      try {
        return await atViewport2(page, { width: 390, height: 844 }, async () => {
          await session.send("Emulation.setTouchEmulationEnabled", {
            enabled: true,
            maxTouchPoints: 1
          });
          await mapTarget.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            window.scrollTo(0, Math.max(0, window.scrollY + rect.top - 100));
          });
          const remaining = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY);
          if (remaining < 120) {
            return {
              status: "not-verified",
              reason: `Only ${Math.round(remaining)}px of page remains to scroll past the map at 390x844, so a 100px scroll cannot be told from a trapped gesture.`
            };
          }
          const point = await mapTarget.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const bottom = Math.min(rect.bottom, window.innerHeight);
            const top = Math.max(rect.top, 0);
            return {
              x: rect.left + rect.width / 2,
              y: Math.max(top + 4, bottom - 12)
            };
          });
          const before = await page.evaluate(() => window.scrollY);
          const touch = (type, y) => session.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: type === "touchEnd" ? [] : [{ x: point.x, y }]
          });
          await touch("touchStart", point.y);
          for (let step = 1;step <= 10; step += 1) {
            await touch("touchMove", point.y - step * 20);
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
          await touch("touchEnd", point.y - 200);
          await page.waitForTimeout(300);
          const delta = await page.evaluate(() => window.scrollY) - before;
          return delta >= 100 ? { status: "pass" } : {
            status: "fail",
            findings: [
              {
                message: `window.scrollY moved ${delta}px after a 200px one-finger swipe starting on the map (need >= 100px)`
              }
            ]
          };
        });
      } finally {
        await session.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {
          return;
        });
        await session.detach().catch(() => {
          return;
        });
      }
    }
  },
  {
    id: "UI-129",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen's email fields are divs showing text, so there is no input element with type, autocapitalize or spellcheck attributes to read."
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const inputs = root.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=file]):not([type=password])");
        const findings = [];
        let count = 0;
        for (const input of inputs) {
          if (input.disabled || !input.checkVisibility())
            continue;
          const labelText = [...input.labels ?? []].map((label) => label.textContent ?? "").join(" ");
          const description = [
            input.name,
            input.id,
            input.getAttribute("autocomplete") ?? "",
            labelText,
            input.getAttribute("aria-label") ?? ""
          ].join(" ");
          if (input.type !== "email" && !/e-?mail/i.test(description))
            continue;
          count += 1;
          const label = `input${input.name ? `[name=${input.name}]` : input.id ? `#${input.id}` : ""}`;
          const mixed = /e-?mail\s*(or|\/|,)\s*(user ?name|user ?id|phone|mobile|login|account)|(user ?name|user ?id|phone|mobile|login|account)\s*(or|\/|,)\s*e-?mail/i.test(`${labelText} ${input.getAttribute("aria-label") ?? ""} ${input.placeholder}`);
          const capitalize = input.getAttribute("autocapitalize");
          const tokens = (input.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/).filter((token) => token && token !== "webauthn" && !token.startsWith("section-") && !["home", "work", "shipping", "billing"].includes(token));
          const autocomplete = tokens.join(" ");
          if (input.type !== "email" && !mixed)
            findings.push({
              message: `type is "${input.type}", not email`,
              element: label
            });
          if (capitalize !== "none" && capitalize !== "off")
            findings.push({
              message: `autocapitalize is ${capitalize === null ? "absent" : `"${capitalize}"`}, not none or off`,
              element: label
            });
          if (input.spellcheck !== false || input.getAttribute("spellcheck") !== "false")
            findings.push({
              message: `spellcheck is not "false"`,
              element: label
            });
          if (autocomplete !== "email" && autocomplete !== "username")
            findings.push({
              message: `autocomplete is ${input.hasAttribute("autocomplete") ? `"${input.getAttribute("autocomplete")}"` : "absent"}, not email or username`,
              element: label
            });
        }
        return { count, findings };
      });
      if (outcome.count === 0)
        return { status: "not-applicable", reason: "No email field in scope." };
      return verdict13(outcome.findings);
    }
  },
  {
    id: "UI-130",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The check opens the page at 375x812 in a fresh mobile context and reads the page's main h1; the specimen is a drawn phone whose headings are b elements, with no h1 and no real viewport."
    },
    async run({ page, mode }) {
      const measure = (target) => target.evaluate(() => {
        window.scrollTo(0, 0);
        const heading = [
          ...document.querySelectorAll("main h1, [role=main] h1, h1, [role=heading][aria-level='1']")
        ].find((element) => element.checkVisibility() && element.getBoundingClientRect().width > 0);
        if (!heading)
          return null;
        const rect = heading.getBoundingClientRect();
        const inside = rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          box: `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)} in ${window.innerWidth}x${window.innerHeight}`,
          inside,
          covered: !hit || !(hit === heading || heading.contains(hit)),
          coveredBy: hit ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}` : "nothing",
          overflow: getComputedStyle(document.body).overflow
        };
      });
      let outcome;
      if (mode === "page" && page.context().browser()) {
        const browser = page.context().browser();
        const context = await browser.newContext({
          viewport: { width: 375, height: 812 },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 2
        });
        try {
          const mobile = await context.newPage();
          await mobile.goto(page.url(), { waitUntil: "load" });
          await mobile.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {
            return;
          });
          await mobile.waitForTimeout(1500);
          outcome = await measure(mobile);
        } finally {
          await context.close();
        }
      } else {
        outcome = await atViewport2(page, { width: 375, height: 812 }, () => measure(page));
      }
      if (!outcome)
        return {
          status: "not-applicable",
          reason: "No visible primary heading on the page."
        };
      const findings = [];
      if (!outcome.inside)
        findings.push({
          message: `the h1 bounding box (${outcome.box}) is not inside the 375x812 viewport`
        });
      if (outcome.covered)
        findings.push({
          message: `elementFromPoint at the h1 center returns ${outcome.coveredBy}, not the heading`
        });
      if (outcome.overflow === "hidden")
        findings.push({ message: "document.body computed overflow is hidden" });
      return verdict13(findings);
    }
  }
];

// src/probes/categories/type.ts
function result4(findings) {
  return findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
}
async function atWidths(page, mode, widths, measure) {
  if (mode === "fixture")
    return measure(null);
  const original = page.viewportSize();
  const all = [];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: original?.height ?? 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      all.push(...await measure(width));
    }
  } finally {
    if (original)
      await page.setViewportSize(original);
  }
  return all;
}
var probes24 = [
  {
    id: "UI-021",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen draws the long and short lines as empty skeleton bars, not text, so there are no paragraphs over 200 characters whose rendered line length can be counted."
    },
    async run({ page, scope, mode }) {
      if (mode === "page") {
        const original = page.viewportSize();
        try {
          await page.setViewportSize({
            width: 1440,
            height: original?.height ?? 900
          });
          return await measure();
        } finally {
          if (original)
            await page.setViewportSize(original);
        }
      }
      return measure();
      async function measure() {
        const out = await scope.evaluate((root) => {
          const findings = [];
          let seen = 0;
          const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
          for (const block of root.querySelectorAll("p, li, blockquote, dd, div, section, article")) {
            if (!shown(block))
              continue;
            const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
            const nodes = [];
            for (let node = walker.nextNode();node; node = walker.nextNode()) {
              const text = node;
              if (text.parentElement?.closest("p, li, blockquote, dd, div, section, article") !== block)
                continue;
              if (text.data.trim())
                nodes.push(text);
            }
            const total = nodes.reduce((sum, node) => sum + node.data.replace(/\s+/g, " ").length, 0);
            if (total <= 200)
              continue;
            seen++;
            const lines = new Map;
            const range = document.createRange();
            for (const node of nodes) {
              for (let index = 0;index < node.data.length; index++) {
                if (/\s/.test(node.data.charAt(index)) && index === node.data.length - 1)
                  continue;
                range.setStart(node, index);
                range.setEnd(node, index + 1);
                const rect = range.getClientRects()[0];
                if (!rect || rect.width === 0)
                  continue;
                const key = Math.round(rect.top / 4);
                lines.set(key, (lines.get(key) ?? 0) + 1);
              }
            }
            const longest = Math.max(0, ...lines.values());
            if (longest > 75) {
              findings.push({
                message: `longest rendered line ${longest} characters > 75 limit`,
                element: block.tagName.toLowerCase()
              });
            }
          }
          return { findings, seen };
        });
        if (out.seen === 0)
          return {
            status: "not-applicable",
            reason: "No paragraph over 200 characters in scope."
          };
        return result4(out.findings);
      }
    }
  },
  {
    id: "UI-022",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
        for (const block of root.querySelectorAll("p, li, blockquote, dd, div, td")) {
          if (!shown(block))
            continue;
          const style = getComputedStyle(block);
          if (/^h[1-6]$/i.test(block.tagName) || block.closest("h1,h2,h3,h4,h5,h6,button,nav,header,label,[role=heading],[role=button]"))
            continue;
          let own = "";
          const nodes = [];
          for (const child of block.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && child.data.trim()) {
              own += child.data;
              nodes.push(child);
            }
          }
          if (own.trim().length < 60)
            continue;
          const fontSize = parseFloat(style.fontSize);
          if (fontSize > 24)
            continue;
          let pitch;
          if (style.lineHeight === "normal") {
            const tops = [];
            const range = document.createRange();
            for (const node of nodes) {
              range.selectNodeContents(node);
              for (const rect of range.getClientRects())
                tops.push(Math.round(rect.top * 10) / 10);
            }
            const distinct = [...new Set(tops)].sort((a, b) => a - b);
            if (distinct.length < 2)
              continue;
            pitch = ((distinct[distinct.length - 1] ?? 0) - (distinct[0] ?? 0)) / (distinct.length - 1);
          } else {
            pitch = parseFloat(style.lineHeight);
          }
          seen++;
          const ratio = pitch / fontSize;
          if (ratio < 1.4 - 0.005 || ratio > 1.6 + 0.005) {
            findings.push({
              message: `line-height ratio ${ratio.toFixed(2)} outside 1.4 to 1.6 (${pitch.toFixed(1)}px over ${fontSize}px)`,
              element: block.tagName.toLowerCase()
            });
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No body-text paragraph in scope."
        };
      return result4(out.findings);
    }
  },
  {
    id: "UI-023",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
        for (const element of root.querySelectorAll("*")) {
          if (element.closest("script, style, noscript, code, pre, kbd, samp, svg, textarea, input, select"))
            continue;
          if (!shown(element))
            continue;
          const style = getComputedStyle(element);
          let own = "";
          for (const child of element.childNodes) {
            if (child.nodeType === Node.TEXT_NODE)
              own += child.data;
          }
          own = own.trim();
          if (!own)
            continue;
          const letters = own.replace(/[^\p{L}]/gu, "");
          if (letters.length < 2)
            continue;
          const allCapsText = own === own.toUpperCase() && own !== own.toLowerCase();
          if (style.textTransform !== "uppercase" && !allCapsText)
            continue;
          seen++;
          const words = own.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
          if (words > 3) {
            findings.push({
              message: `${words} all-caps words > 3 allowed`,
              element: element.tagName.toLowerCase()
            });
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No uppercase text in scope."
        };
      return result4(out.findings);
    }
  },
  {
    id: "UI-024",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The budget is per page (at most 6 distinct size and weight pairs). The defect stage is a single card that holds only 5 pairs, under the budget, so a stage-sized scope cannot exceed it."
    },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const pairs = new Map;
        const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
        for (const element of root.querySelectorAll("*")) {
          if (element.closest("script, style, noscript, svg"))
            continue;
          if (!shown(element))
            continue;
          const style = getComputedStyle(element);
          let hasText = false;
          for (const child of element.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && child.data.trim())
              hasText = true;
          }
          if (!hasText)
            continue;
          const key = `${style.fontSize} / ${style.fontWeight}`;
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
        }
        return [...pairs.keys()];
      });
      if (out.length === 0)
        return {
          status: "not-applicable",
          reason: "No visible text in scope."
        };
      return out.length > 6 ? {
        status: "fail",
        findings: [
          {
            message: `${out.length} distinct font-size/weight pairs > 6 (${out.join(", ")})`
          }
        ]
      } : { status: "pass" };
    }
  },
  {
    id: "UI-025",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed control is left-aligned and contains no centered text block, so the probe correctly returns not-applicable there instead of pass; the check also runs at 375px and 1280px, which a fixed-width stage cannot reflow through."
    },
    async run({ page, scope, mode }) {
      let centeredBlocks = 0;
      const findings = await atWidths(page, mode, [375, 1280], async (width) => {
        const found = await scope.evaluate((root) => {
          const items = [];
          let seen = 0;
          const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
          for (const element of root.querySelectorAll("*")) {
            if (element.closest("script, style, svg, button, [role=button], a, input, select, textarea, th"))
              continue;
            if (!shown(element))
              continue;
            const style = getComputedStyle(element);
            if (style.display === "inline")
              continue;
            if (style.textAlign !== "center")
              continue;
            const nodes = [];
            for (const child of element.childNodes) {
              if (child.nodeType === Node.TEXT_NODE && child.data.trim())
                nodes.push(child);
            }
            if (nodes.length === 0)
              continue;
            seen++;
            const rects = [];
            const range = document.createRange();
            for (const node of nodes) {
              range.selectNodeContents(node);
              rects.push(...range.getClientRects());
            }
            rects.sort((a, b) => a.top - b.top);
            let lines = 0;
            let lineTop = -Infinity;
            let lineHeight = 0;
            for (const rect of rects) {
              if (rect.width === 0)
                continue;
              if (rect.top > lineTop + lineHeight * 0.5) {
                lines++;
                lineTop = rect.top;
                lineHeight = rect.height;
              }
            }
            if (lines > 2) {
              items.push({
                message: `centered block spans ${lines} lines > 2`,
                element: element.tagName.toLowerCase(),
                seen
              });
            }
          }
          return { items, seen };
        });
        centeredBlocks += found.seen;
        return found.items.map(({ message, element }) => ({
          message: width ? `${message} at ${width}px` : message,
          element
        }));
      });
      if (findings.length > 0)
        return { status: "fail", findings };
      return centeredBlocks > 0 ? { status: "pass" } : {
        status: "not-applicable",
        reason: "No center-aligned text in scope."
      };
    }
  },
  {
    id: "UI-026",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The specimen is a div with white-space:nowrap and a hard <br>, not a heading that wraps to the viewport width, and the check is defined across five viewport widths that a static stage cannot reflow through."
    },
    async run({ page, scope, mode }) {
      let seen = 0;
      const findings = await atWidths(page, mode, [320, 375, 768, 1024, 1280], async (width) => {
        const out = await scope.evaluate((root) => {
          const items = [];
          let count = 0;
          const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
          for (const heading of root.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")) {
            if (!shown(heading))
              continue;
            const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
            const words = [];
            const range = document.createRange();
            for (let node = walker.nextNode();node; node = walker.nextNode()) {
              const text = node;
              const pattern = /\S+/g;
              for (let match = pattern.exec(text.data);match; match = pattern.exec(text.data)) {
                range.setStart(text, match.index);
                range.setEnd(text, match.index + match[0].length);
                const rect = range.getClientRects()[0];
                if (rect)
                  words.push(Math.round(rect.top));
              }
            }
            if (words.length < 2)
              continue;
            count++;
            const lines = new Map;
            for (const top of words) {
              const key = [...lines.keys()].find((existing) => Math.abs(existing - top) <= 3) ?? top;
              lines.set(key, (lines.get(key) ?? 0) + 1);
            }
            if (lines.size < 2)
              continue;
            const lastTop = Math.max(...lines.keys());
            const lastCount = lines.get(lastTop) ?? 0;
            if (lastCount < 2) {
              items.push({
                message: `last line of a ${lines.size}-line heading holds ${lastCount} word < 2`,
                element: heading.tagName.toLowerCase()
              });
            }
          }
          return { items, count };
        });
        seen += out.count;
        return out.items.map((item) => ({
          ...item,
          message: width ? `${item.message} at ${width}px` : item.message
        }));
      });
      if (findings.length > 0)
        return { status: "fail", findings };
      return seen === 0 ? {
        status: "not-applicable",
        reason: "No multi-word heading in scope."
      } : { status: "pass" };
    }
  },
  {
    id: "UI-027",
    tier: "dom",
    calibration: {
      representable: false,
      reason: "The fixed control stands in for a link with a span carrying an underline, which is itself an underlined element that is not an a[href], so a faithful probe flags both stages."
    },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const shown = (element) => getComputedStyle(element).visibility !== "hidden" && (getComputedStyle(element).display === "contents" || element.getClientRects().length > 0);
        for (const element of root.querySelectorAll("*")) {
          if (element.closest("script, style, svg"))
            continue;
          if (!shown(element))
            continue;
          const style = getComputedStyle(element);
          const hasOwnText = (element.textContent ?? "").trim() !== "";
          const underlined = style.textDecorationLine.includes("underline");
          if (underlined && hasOwnText) {
            seen++;
            const allowed = element.matches("a[href], abbr[title], ins");
            if (!allowed) {
              findings.push({
                message: `text-decoration-line "${style.textDecorationLine}" on non-link <${element.tagName.toLowerCase()}>`,
                element: element.tagName.toLowerCase()
              });
            }
          }
          if (element.matches("a[href]")) {
            const parent = element.parentElement;
            const surroundingWords = [...parent?.childNodes ?? []].filter((child) => child.nodeType === Node.TEXT_NODE).flatMap((child) => child.data.split(/\s+/)).filter((token) => /\p{L}/u.test(token)).length;
            const background = style.backgroundColor;
            const looksLikeButton = style.display !== "inline" || background !== "rgba(0, 0, 0, 0)" && background !== "transparent";
            if (parent && surroundingWords >= 2 && !looksLikeButton && parent.matches("p, li, dd, blockquote, td, div, span")) {
              seen++;
              const bordered = parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle !== "none";
              if (!underlined && !bordered) {
                findings.push({
                  message: `inline link in running text has text-decoration-line "${style.textDecorationLine}" and no bottom border, so nothing marks it as a link`,
                  element: "a"
                });
              }
            }
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0 && out.findings.length === 0) {
        return {
          status: "not-applicable",
          reason: "No underlined text or inline link in scope."
        };
      }
      return result4(out.findings);
    }
  },
  {
    id: "UI-030",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings = [];
        let seen = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode();node; node = walker.nextNode()) {
          const text = node;
          const parent = text.parentElement;
          if (!parent || !text.data.trim())
            continue;
          if (parent.closest("code, pre, kbd, samp, script, style, noscript, textarea, svg"))
            continue;
          const parentStyle = getComputedStyle(parent);
          if (parentStyle.visibility === "hidden" || parentStyle.display !== "contents" && parent.getClientRects().length === 0)
            continue;
          seen++;
          const match = /["']|\s--\s|\.\.\./.exec(text.data);
          if (match) {
            findings.push({
              message: `straight punctuation ${JSON.stringify(match[0])} in "${text.data.trim().slice(0, 50)}"`,
              element: parent.tagName.toLowerCase()
            });
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No visible prose text in scope."
        };
      return result4(out.findings);
    }
  }
];

// src/probes/categories/values.ts
var asResult3 = (findings) => findings.length > 0 ? { status: "fail", findings } : { status: "pass" };
var placeholderPattern = /^(?:—|–|-|n\/a|nan|undefined|null|none)$/i;
var zeroAsMissingProbe = {
  id: "UI-199",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen is a static table that already shows a dash; nothing in it says the underlying value was 0, and the check needs a data source it can rewrite to 0 and null."
  },
  async run({ page }) {
    const leafTexts = (target) => target.evaluate(() => {
      const texts = [];
      for (const element of document.body.querySelectorAll("*")) {
        if (element.children.length > 0)
          continue;
        if (/^(script|style|noscript|template)$/i.test(element.tagName))
          continue;
        texts.push((element.textContent ?? "").trim());
      }
      return texts;
    });
    const before = await leafTexts(page);
    let mutated = 0;
    const zeroOut = (value, key = "") => {
      if (typeof value === "number") {
        if (/(^|_)id$|Id$|^(page|limit|offset|status|code|per_?page|total_?pages?)$/.test(key))
          return value;
        mutated += 1;
        return 0;
      }
      if (Array.isArray(value))
        return value.map((entry) => zeroOut(entry, key));
      if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([name, entry]) => [
          name,
          zeroOut(entry, name)
        ]));
      }
      return value;
    };
    const handler = async (route) => {
      const type = route.request().resourceType();
      if (type !== "fetch" && type !== "xhr") {
        await route.continue();
        return;
      }
      let response;
      try {
        response = await route.fetch();
      } catch {
        await route.fallback().catch(() => {
          return;
        });
        return;
      }
      const body = await response.text().catch(() => "");
      let rewritten = body;
      try {
        rewritten = JSON.stringify(zeroOut(JSON.parse(body)));
      } catch {
        rewritten = body;
      }
      await route.fulfill({ response, body: rewritten }).catch(() => {
        return;
      });
    };
    await page.route("**/*", handler);
    try {
      await page.reload({ waitUntil: "load" });
      await page.waitForTimeout(800);
      if (mutated === 0) {
        return {
          status: "not-applicable",
          reason: "The page loaded no numeric JSON data to rewrite to 0."
        };
      }
      const after = await leafTexts(page);
      const plainAmount = /^[$€£¥]?\s?-?\d[\d,.]*$/;
      const findings = [];
      if (after.length === before.length) {
        after.forEach((text, index) => {
          const previous = before[index] ?? "";
          if (placeholderPattern.test(text) && plainAmount.test(previous)) {
            findings.push({
              message: `a cell that read "${previous}" reads "${text}" after the data source returned 0 (limit: the text 0, formatted)`
            });
          }
        });
      } else {
        const count = (texts) => texts.filter((text) => placeholderPattern.test(text)).length;
        if (count(after) > count(before)) {
          findings.push({
            message: `${count(after)} placeholder cells (limit ${count(before)}, the count before every number was set to 0): a zero rendered as missing.`
          });
        }
      }
      return asResult3(findings);
    } finally {
      await page.unroute("**/*", handler).catch(() => {
        return;
      });
    }
  }
};
var numericSortProbe = {
  id: "UI-200",
  tier: "behavior",
  calibration: {
    representable: false,
    reason: "The specimen has no table or column: a Sort button and one comma-joined string of numbers, so there is no header to click and no cells to read in order."
  },
  async run({ page, scope }) {
    const readColumn = (control) => {
      const parse = (raw) => {
        const text = raw.replace(/[\s  ]/g, "").replace(/^[−–]/, "-");
        const bare = text.replace(/[$€£¥%]/g, "");
        if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(bare) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(bare))
          return Number(bare.replace(/\./g, "").replace(",", "."));
        if (/^-?\d+,\d{1,2}$/.test(bare))
          return Number(bare.replace(",", "."));
        const plain = bare.replace(/,/g, "");
        return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
      };
      const header = control.closest("th, [role=columnheader]");
      if (!header)
        return null;
      let cells = [];
      const table = header.closest("table");
      if (table) {
        if (table.querySelector("[colspan], [rowspan]"))
          return null;
        const column = header.cellIndex;
        cells = Array.from(table.rows).filter((row) => row.querySelector("td") && !row.closest("tfoot")).map((row) => row.cells[column]);
      } else {
        const grid = header.closest('[role="grid"], [role="table"], [role="treegrid"]');
        const headerRow = header.closest('[role="row"]');
        if (!grid || !headerRow)
          return null;
        const column = Array.from(headerRow.children).indexOf(header);
        cells = Array.from(grid.querySelectorAll('[role="row"]')).filter((row) => !row.querySelector('[role="columnheader"]')).map((row) => row.children[column]);
      }
      const values = cells.map((cell) => parse(cell?.textContent ?? ""));
      if (values.length < 3 || values.some((value) => value === null))
        return null;
      return {
        label: (header.textContent ?? "").trim(),
        values
      };
    };
    const controls = scope.locator('th button, th:not(:has(button)), [role="columnheader"] button, [role="columnheader"]:not(:has(button))');
    const candidates = Math.min(await controls.count(), 12);
    const numeric = [];
    for (let index = 0;index < candidates && numeric.length < 3; index += 1) {
      if (await controls.nth(index).evaluate(readColumn) !== null)
        numeric.push(index);
    }
    if (numeric.length === 0) {
      return {
        status: "not-applicable",
        reason: "No column header sits above an all-numeric column."
      };
    }
    const findings = [];
    let reordered = false;
    for (const index of numeric) {
      const control = controls.nth(index);
      let previous = await control.evaluate(readColumn);
      for (const click of ["first", "second"]) {
        await control.click({ timeout: 2000 }).catch(() => {
          return;
        });
        await page.waitForTimeout(200);
        const current = await control.evaluate(readColumn).catch(() => null);
        if (!current || !previous) {
          previous = current;
          continue;
        }
        if (current.values.join() !== previous.values.join()) {
          reordered = true;
          const ascending = current.values.every((value, position) => position === 0 || value >= (current.values[position - 1] ?? value));
          const descending = current.values.every((value, position) => position === 0 || value <= (current.values[position - 1] ?? value));
          if (!ascending && !descending) {
            findings.push({
              message: `after the ${click} click on "${current.label}" the column reads ${current.values.join(", ")}, which is neither ascending nor descending (limit: strictly ordered by value, so it was sorted as text)`
            });
          }
        }
        previous = current;
      }
    }
    if (!reordered && findings.length === 0) {
      return {
        status: "not-verified",
        reason: "Clicking the numeric column headers did not reorder their columns."
      };
    }
    return asResult3(findings);
  }
};
function readSortState(root) {
  const state = { findings: [], sortable: 0, examined: 0 };
  const parseNumber = (raw) => {
    const text = raw.replace(/[\s  ]/g, "").replace(/^[−–]/, "-");
    const bare = text.replace(/[$€£¥%]/g, "");
    if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(bare) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(bare))
      return Number(bare.replace(/\./g, "").replace(",", "."));
    if (/^-?\d+,\d{1,2}$/.test(bare))
      return Number(bare.replace(",", "."));
    const plain = bare.replace(/,/g, "");
    return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
  };
  const parseDate = (raw) => {
    const text = raw.trim();
    if (!/\d/.test(text) || !/[-/,]|\b[A-Za-z]{3,9}\b/.test(text))
      return null;
    const time = Date.parse(text);
    return Number.isNaN(time) ? null : time;
  };
  const collator = new Intl.Collator(document.documentElement.lang || undefined, { numeric: true });
  const arrowOf = (text) => /[↑▲△⇧⬆]$|^[↑▲△⇧⬆]/.test(text) ? "ascending" : /[↓▼▽⇩⬇]$|^[↓▼▽⇩⬇]/.test(text) ? "descending" : null;
  for (const table of root.querySelectorAll("table")) {
    if (table.querySelector("[colspan], [rowspan]"))
      continue;
    const headerRow = Array.from(table.rows).find((row) => row.querySelector("th"));
    if (!headerRow)
      continue;
    const bodyRows = Array.from(table.rows).filter((row) => row.querySelector("td") && !row.closest("tfoot"));
    const declaredSorted = Array.from(headerRow.cells).filter((header) => ["ascending", "descending"].includes(header.getAttribute("aria-sort") ?? ""));
    if (declaredSorted.length > 1) {
      state.findings.push(`${declaredSorted.length} column headers report aria-sort ascending or descending at once (limit 1, every other sortable header is "none")`);
    }
    Array.from(headerRow.cells).forEach((header, column) => {
      const text = (header.textContent ?? "").trim();
      const declared = header.getAttribute("aria-sort");
      const arrow = arrowOf(text);
      if (declared === "ascending" || declared === "descending" || declared === "none" || header.querySelector("button")) {
        state.sortable += 1;
      }
      if (!arrow && (!declared || declared === "none"))
        return;
      if (bodyRows.length < 2)
        return;
      const first = bodyRows[0]?.cells[column]?.textContent ?? "";
      const last = bodyRows[bodyRows.length - 1]?.cells[column]?.textContent ?? "";
      const firstNumber = parseNumber(first);
      const lastNumber = parseNumber(last);
      const firstDate = parseDate(first);
      const lastDate = parseDate(last);
      const order = firstNumber !== null && lastNumber !== null ? firstNumber - lastNumber : firstDate !== null && lastDate !== null ? firstDate - lastDate : collator.compare(first.trim(), last.trim());
      state.examined += 1;
      const label = `column "${text.replace(/[↑↓▲▼△▽⇧⇩⬆⬇]/g, "").trim()}"`;
      const actual = order < 0 ? "ascending" : order > 0 ? "descending" : null;
      if (declared === "ascending" || declared === "descending") {
        if (actual && actual !== declared) {
          state.findings.push(`${label}: aria-sort="${declared}" but the first row (${first.trim()}) and last row (${last.trim()}) are in ${actual} order`);
        }
        if (arrow && arrow !== declared) {
          state.findings.push(`${label}: arrow points ${arrow} but aria-sort="${declared}"`);
        }
      } else if (arrow && actual && actual !== arrow) {
        state.findings.push(`${label}: arrow points ${arrow} but the first row (${first.trim()}) and last row (${last.trim()}) are in ${actual} order`);
      }
    });
  }
  return state;
}
var sortArrowProbe = {
  id: "UI-201",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const initial = await scope.evaluate(readSortState);
    if (initial.examined === 0 && initial.sortable === 0) {
      return {
        status: "not-applicable",
        reason: "No table header declares or shows a sort direction."
      };
    }
    const found = new Set(initial.findings);
    const headers = scope.locator("th button, th[aria-sort]");
    const total = Math.min(await headers.count(), 3);
    for (let index = 0;index < total; index += 1) {
      for (let click = 0;click < 3; click += 1) {
        await headers.nth(index).click({ timeout: 2000 }).catch(() => {
          return;
        });
        await page.waitForTimeout(150);
        for (const message of (await scope.evaluate(readSortState)).findings)
          found.add(message);
      }
    }
    return asResult3([...found].map((message) => ({ message })));
  }
};
var digitRuns = /(?<![\d.])\d(?:[ -]?\d){11,18}(?![\d])/g;
var luhn = (digits) => {
  let sum = 0;
  Array.from(digits).reverse().forEach((character, index) => {
    let digit = Number(character);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9)
        digit -= 9;
    }
    sum += digit;
  });
  return sum % 10 === 0;
};
var cardPrefix = /^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5|4[4-9]))/;
var maskedTail = /(?:[•●∙·*]{2,}|x{2,}|ending in|ending with)[\s-]*(\d{2,4})\b/gi;
var maskTails = (text) => [...text.matchAll(maskedTail)].map((match) => match[1] ?? "");
var findFullNumbers = (text, tails) => (text.match(digitRuns) ?? []).filter((candidate) => {
  const digits = candidate.replace(/\D/g, "");
  if (tails.some((tail) => digits.endsWith(tail)))
    return true;
  return cardPrefix.test(digits) && luhn(digits);
});
var maskedNumberProbe = {
  id: "UI-202",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    const rendered = await scope.evaluate((root) => {
      const skip = new Set([
        "d",
        "points",
        "viewBox",
        "style",
        "class",
        "transform",
        "fill",
        "stroke",
        "srcset",
        "placeholder"
      ]);
      const parts = [root.innerText];
      for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
        for (const attribute of Array.from(element.attributes)) {
          if (skip.has(attribute.name))
            continue;
          if (attribute.name === "value" && element.tagName === "INPUT")
            continue;
          parts.push(attribute.value);
        }
      }
      return parts;
    });
    const tails = rendered.flatMap(maskTails);
    const findings = [];
    const seen = new Set;
    for (const part of rendered) {
      for (const match of findFullNumbers(part, tails)) {
        if (seen.has(match))
          continue;
        seen.add(match);
        findings.push({
          message: `the full ${match.replace(/\D/g, "").length}-digit number appears in rendered text or an attribute (limit 0 occurrences)`
        });
      }
    }
    if (mode === "page") {
      const bodies = [];
      const pending = [];
      const onResponse = (response) => {
        const type = response.headers()["content-type"] ?? "";
        if (!/json|html|xml|text\/plain/i.test(type))
          return;
        pending.push(response.text().then((body) => void bodies.push(body)).catch(() => {
          return;
        }));
      };
      page.on("response", onResponse);
      try {
        await page.reload({ waitUntil: "load" });
        await page.waitForTimeout(500);
        await Promise.all(pending);
      } finally {
        page.off("response", onResponse);
      }
      for (const body of bodies) {
        for (const match of findFullNumbers(body, tails)) {
          if (seen.has(match))
            continue;
          seen.add(match);
          findings.push({
            message: `the full ${match.replace(/\D/g, "").length}-digit number appears in a response body (limit 0)`
          });
        }
      }
    }
    if (findings.length === 0 && tails.length === 0) {
      return {
        status: "not-applicable",
        reason: "No masked or full account number in scope."
      };
    }
    return asResult3(findings);
  }
};
var negativeSignProbe = {
  id: "UI-204",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const labelPattern = /\b(refunds?|refunded|chargebacks?|reversals?|reversed)\b/i;
      const amountPattern = /^\s*[−–+\-(]?\s*(?:[$€£¥]\s*)?\d[\d.,]*\s*(?:[$€£¥]|USD|EUR|GBP|JPY)?\s*\)?\s*$/;
      const moneyShape = /[$€£¥]|USD|EUR|GBP|JPY|\d[.,]\d{2}\s*\)?\s*$/;
      const findings = [];
      let examined = 0;
      for (const row of root.querySelectorAll('tr, [role="row"], li, [role="listitem"]')) {
        if (row.querySelector("tr, [role='row'], li, [role='listitem']"))
          continue;
        const text = (row.innerText ?? "").replace(/\s+/g, " ").trim();
        if (!labelPattern.test(text))
          continue;
        const matches = Array.from(row.querySelectorAll("*")).filter((element) => {
          const content = element.textContent ?? "";
          return amountPattern.test(content) && moneyShape.test(content);
        });
        const amount = matches[matches.length - 1];
        if (!amount)
          continue;
        examined += 1;
        const amountText = (amount.textContent ?? "").trim();
        const cell = amount.closest("td, th, [role='cell'], [role='gridcell']");
        const cellText = (cell?.textContent ?? amountText).trim();
        const signed = /^[−–\-(]/.test(amountText) || /\)$/.test(amountText);
        const spelled = /\b(refund(ed)?|credit|cr)\b/i.test(cellText);
        if (!signed && !spelled) {
          findings.push({
            message: `refund amount "${amountText}" has no minus sign, parentheses or word marking it negative`,
            element: `${amount.tagName.toLowerCase()} in row "${text.slice(0, 30)}"`
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No refund or reversal amount in scope."
      };
    }
    return asResult3(outcome.findings);
  }
};
var decimalHoursProbe = {
  id: "UI-205",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const strongDuration = /\b(duration|durations|elapsed|spent|logged|runtime|run time|billable|effort|hours?|length|total time|time tracked|tracked)\b/i;
      const weakDuration = /^\s*time\s*$/i;
      const clockContext = /\b(start|starts|end|ends|at|due|opens?|closes?|scheduled|deadline|date|clock|when)\b/i;
      const findings = [];
      let examined = 0;
      for (const element of root.querySelectorAll("*")) {
        if (element.children.length > 0)
          continue;
        const text = (element.textContent ?? "").trim();
        if (!/^\d{1,2}:[0-5]\d$/.test(text))
          continue;
        if (element.closest("time"))
          continue;
        let context = "";
        let columnValues = [];
        const cell = element.closest("td");
        if (cell) {
          const table = cell.closest("table");
          const header = table?.rows[0]?.cells[cell.cellIndex];
          const headerText = (header?.textContent ?? "").trim();
          const rowLabel = cell.cellIndex === 0 ? "" : cell.parentElement?.cells[0]?.textContent ?? "";
          context = `${headerText} ${rowLabel}`;
          columnValues = Array.from(table?.rows ?? []).map((row) => (row.cells[cell.cellIndex]?.textContent ?? "").trim());
          if (clockContext.test(context))
            continue;
          const strong = strongDuration.test(context);
          const weak = weakDuration.test(headerText) && columnValues.some((value) => /^0:[0-5]\d$/.test(value));
          if (!strong && !weak)
            continue;
        } else {
          context = `${element.getAttribute("aria-label") ?? ""} ${element.parentElement?.textContent ?? ""}`.replace(text, " ");
          if (clockContext.test(context) || !strongDuration.test(context))
            continue;
        }
        examined += 1;
        findings.push({
          message: `"${text}" is shown in H:MM form where a duration is expected (limit: hours and minutes written out, e.g. "1 h 30 min")`,
          element: element.tagName.toLowerCase()
        });
      }
      const durationTexts = Array.from(root.querySelectorAll("*")).filter((element) => element.children.length === 0 && /^\d+\s*h(?:ours?)?(?:\s*\d+\s*min(?:utes?)?)?$|^\d+\s*min(?:utes?)?$/i.test((element.textContent ?? "").trim()));
      return { findings, examined: examined + durationTexts.length };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No duration value in scope."
      };
    }
    return asResult3(outcome.findings);
  }
};
var splitUnitProbe = {
  id: "UI-206",
  tier: "dom",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    const measure = (zoom) => scope.evaluate((root, zoomed) => {
      const unit = "(?:ms|sec(?:onds?)?|s|min(?:utes?)?|hrs?|hours?|days?|weeks?|months?|years?|kb|mb|gb|tb|kg|g|lbs?|oz|km|miles?|cm|mm|ft|users?|files?|items?|%|USD|EUR|GBP)";
      const pattern = new RegExp(`(?<![\\p{L}\\d])(\\d[\\d.,]*)([ \\t\\n\\r\\u00a0\\u202f]+)(${unit})(?![\\p{L}])`, "giu");
      const previousSize = document.documentElement.style.fontSize;
      if (zoomed)
        document.documentElement.style.fontSize = "200%";
      try {
        const blockOf = (node) => {
          for (let element = node.parentElement;element; element = element.parentElement) {
            if (!/^(inline|contents)/.test(getComputedStyle(element).display))
              return element;
          }
          return document.documentElement;
        };
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let flat = "";
        let previousBlock = null;
        for (let node = walker.nextNode();node; node = walker.nextNode()) {
          const text = node;
          if (!text.data)
            continue;
          if (text.parentElement?.closest("script, style, noscript, template"))
            continue;
          const block = blockOf(text);
          if (previousBlock && block !== previousBlock)
            flat += "\x01";
          previousBlock = block;
          nodes.push({ node: text, start: flat.length });
          flat += text.data;
        }
        const locate = (offset) => {
          for (let index = nodes.length - 1;index >= 0; index -= 1) {
            const entry = nodes[index];
            if (entry && offset >= entry.start)
              return { node: entry.node, offset: offset - entry.start };
          }
          return null;
        };
        const problems = [];
        let pairs = 0;
        for (const match of flat.matchAll(pattern)) {
          const number = match[1] ?? "";
          const gap = match[2] ?? "";
          const numberEnd = match.index + number.length - 1;
          const gapStart = match.index + number.length;
          const unitStart = gapStart + gap.length;
          const from = locate(numberEnd);
          const joiner = locate(gapStart);
          const to = locate(unitStart);
          if (!from || !to || !joiner)
            continue;
          const first = document.createRange();
          first.setStart(from.node, from.offset);
          first.setEnd(from.node, from.offset + 1);
          const second = document.createRange();
          second.setStart(to.node, to.offset);
          second.setEnd(to.node, Math.min(to.offset + 1, to.node.data.length));
          const a = first.getClientRects()[0];
          const b = second.getClientRects()[0];
          if (!a || !b)
            continue;
          pairs += 1;
          if (/[  ]/.test(gap))
            continue;
          const container = joiner.node.parentElement;
          if (container && ["nowrap", "pre"].includes(getComputedStyle(container).whiteSpace))
            continue;
          const parent = from.node.parentElement;
          const lineHeight = parseFloat(getComputedStyle(parent ?? root).lineHeight) || a.height || 16;
          if (Math.abs(a.top - b.top) >= lineHeight / 2) {
            problems.push({
              message: `"${number}" and "${match[3]}" tops differ by ${Math.round(Math.abs(a.top - b.top))}px (limit ${Math.round(lineHeight / 2)}px): they sit on different lines${zoomed ? " at 200% text size" : ""}`,
              element: parent?.tagName.toLowerCase() ?? "text"
            });
          }
        }
        return { pairs, problems };
      } finally {
        document.documentElement.style.fontSize = previousSize;
      }
    }, zoom);
    if (mode !== "page") {
      const result = await measure(false);
      if (result.pairs === 0) {
        return {
          status: "not-applicable",
          reason: "No number followed by a unit word in scope."
        };
      }
      return asResult3(result.problems);
    }
    const previous = page.viewportSize();
    await page.setViewportSize({ width: 320, height: previous?.height ?? 800 });
    try {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      let pairs = 0;
      const findings = [];
      for (const zoom of [false, true]) {
        const result = await measure(zoom);
        pairs = Math.max(pairs, result.pairs);
        findings.push(...result.problems);
      }
      if (pairs === 0) {
        return {
          status: "not-applicable",
          reason: "No number followed by a unit word in scope."
        };
      }
      return asResult3(findings);
    } finally {
      if (previous)
        await page.setViewportSize(previous);
    }
  }
};
var fakeHeaderProbe = {
  id: "UI-207",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings = [];
      let examined = 0;
      const bold = (cell) => {
        const weight = Number.parseInt(getComputedStyle(cell).fontWeight, 10);
        if (weight >= 600)
          return true;
        const text = (cell.textContent ?? "").trim();
        return text.length > 0 && Array.from(cell.children).some((child) => (child.textContent ?? "").trim() === text && Number.parseInt(getComputedStyle(child).fontWeight, 10) >= 600);
      };
      for (const table of root.querySelectorAll("table")) {
        const role = table.getAttribute("role");
        if (role === "presentation" || role === "none")
          continue;
        if (table.querySelector("table"))
          continue;
        const rows = Array.from(table.rows);
        if (rows.length < 2 || Math.max(...rows.map((row) => row.cells.length)) < 2)
          continue;
        examined += 1;
        if (!table.querySelector('th, [role="columnheader"], [role="rowheader"]')) {
          findings.push({
            message: "table has no th elements (limit: at least one header cell per data table)",
            element: "table"
          });
        }
        const firstRow = rows[0]?.cells ? Array.from(rows[0].cells) : [];
        const boldInRow = firstRow.filter((cell) => cell.tagName === "TD" && bold(cell));
        if (boldInRow.length > 0) {
          findings.push({
            message: `${boldInRow.length} bold td cell(s) (font-weight >= 600) in the first row act as column headers, e.g. "${(boldInRow[0]?.textContent ?? "").trim()}" (limit 0, use th)`,
            element: "tr"
          });
        }
        const boldInColumn = rows.slice(1).map((row) => row.cells[0]).filter((cell) => Boolean(cell) && cell?.tagName === "TD" && bold(cell));
        if (boldInColumn.length > 0) {
          findings.push({
            message: `${boldInColumn.length} bold td cell(s) (font-weight >= 600) in the first column act as row headers, e.g. "${(boldInColumn[0]?.textContent ?? "").trim()}" (limit 0, use th scope=row)`,
            element: "td"
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return { status: "not-applicable", reason: "No data table in scope." };
    }
    return asResult3(outcome.findings);
  }
};
var headerAlignmentProbe = {
  id: "UI-208",
  tier: "dom",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings = [];
      let examined = 0;
      const resolve = (cell) => {
        const style = getComputedStyle(cell);
        const rtl = style.direction === "rtl";
        const value = style.textAlign.replace(/^-(webkit|moz|internal)-/, "");
        if (value === "start" || value === "match-parent" || value === "justify")
          return rtl ? "right" : "left";
        if (value === "end")
          return rtl ? "left" : "right";
        return value;
      };
      const laidOutByFlex = (cell) => Array.from(cell.children).some((child) => /flex|grid/.test(getComputedStyle(child).display)) || /flex|grid/.test(getComputedStyle(cell).display);
      for (const table of root.querySelectorAll("table")) {
        const role = table.getAttribute("role");
        if (role === "presentation" || role === "none")
          continue;
        if (table.querySelector("[colspan], [rowspan]"))
          continue;
        const headerRow = Array.from(table.rows).find((row) => row.querySelector("th"));
        if (!headerRow)
          continue;
        const bodyRows = Array.from(table.rows).filter((row) => row !== headerRow && row.querySelector("td"));
        Array.from(headerRow.cells).forEach((header, column) => {
          if (!(header.textContent ?? "").trim() || laidOutByFlex(header))
            return;
          const cells = bodyRows.map((row) => row.cells[column]).filter((cell) => Boolean(cell && (cell.textContent ?? "").trim()));
          if (cells.length === 0)
            return;
          const alignments = new Set(cells.map((cell) => resolve(cell)));
          if (alignments.size !== 1)
            return;
          examined += 1;
          const bodyAlignment = [...alignments][0];
          const headerAlignment = resolve(header);
          if (headerAlignment !== bodyAlignment) {
            findings.push({
              message: `header "${(header.textContent ?? "").trim()}" is ${headerAlignment}-aligned but its body cells are ${bodyAlignment}-aligned`,
              element: "th"
            });
          }
        });
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason: "No table column with a header and uniformly aligned body cells."
      };
    }
    return asResult3(outcome.findings);
  }
};
var guarded3 = (probe) => ({
  ...probe,
  async run(context) {
    try {
      return await probe.run(context);
    } catch (error) {
      const reason = String(error).split(`
`)[0] ?? "unknown error";
      return {
        status: "not-verified",
        reason: `${probe.id} could not finish: ${reason}`
      };
    }
  }
});
var probes25 = [
  zeroAsMissingProbe,
  numericSortProbe,
  sortArrowProbe,
  maskedNumberProbe,
  negativeSignProbe,
  decimalHoursProbe,
  splitUnitProbe,
  fakeHeaderProbe,
  headerAlignmentProbe
].map(guarded3);

// src/probes/all.ts
var allProbes = [
  ...probes,
  ...probes2,
  ...probes3,
  ...probes4,
  ...probes5,
  ...probes6,
  ...probes7,
  ...probes8,
  ...probes9,
  ...probes10,
  ...probes11,
  ...probes12,
  ...probes13,
  ...probes14,
  ...probes15,
  ...probes16,
  ...probes17,
  ...probes18,
  ...probes19,
  ...probes20,
  ...probes21,
  ...probes22,
  ...probes23,
  ...probes24,
  ...probes25
].sort((a, b) => a.id.localeCompare(b.id));

// src/cli/ui-probe.ts
var usage = `Usage: ui-probe --url <url> [options]

Options:
  --url <url>          Page to check (http, https or file URL). Required unless --list.
  --rules <ids>        Comma-separated rule IDs, e.g. UI-001,UI-142
  --category <keys>    Comma-separated categories, e.g. forms,focus
  --scope <selector>   CSS selector to limit checks to one region (default: body)
  --width <px>         Viewport width (default 1280)
  --height <px>        Viewport height (default 900)
  --json               Print results as JSON
  --list               List the available rule IDs and exit
  --help               Show this help`;
function loadPlaywright() {
  const requireFromProject = createRequire(join(process.cwd(), "package.json"));
  try {
    return requireFromProject("playwright");
  } catch {
    throw new Error("ui-probe needs Playwright in this project. Install it with your package manager (for example `bun add -d playwright` or `npm install -D playwright`), then `npx playwright install chromium`.");
  }
}
function selectProbes(rules, category) {
  const ids = rules?.split(",").map((id) => id.trim().toUpperCase());
  const categories = category?.split(",").map((key) => key.trim());
  return allProbes.filter((probe) => {
    if (ids && !ids.includes(probe.id))
      return false;
    if (categories && !categories.includes(defects.find((defect) => defect.id === probe.id)?.category ?? ""))
      return false;
    return true;
  });
}
function describe(result) {
  if (result.status === "fail")
    return result.findings.map((finding) => `${finding.element ? `${finding.element}: ` : ""}${finding.message}`).join("; ");
  if (result.status === "pass")
    return "";
  return result.reason;
}
async function runProbe(browser, shared, probe, url, options) {
  const page = probe.tier === "behavior" ? await browser.newPage({
    viewport: { width: options.width, height: options.height }
  }) : shared;
  try {
    if (page !== shared)
      await page.goto(url, { waitUntil: "load" });
    const scope = page.locator(options.scope).first();
    if (await scope.count() === 0)
      return {
        status: "not-verified",
        reason: `no element matches ${options.scope}`
      };
    return await probe.run({ page, scope, mode: "page" });
  } catch (error) {
    return {
      status: "not-verified",
      reason: `probe error: ${error.message.split(`
`)[0]}`
    };
  } finally {
    if (page !== shared)
      await page.close();
  }
}
async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: "string" },
      rules: { type: "string" },
      category: { type: "string" },
      scope: { type: "string", default: "body" },
      width: { type: "string", default: "1280" },
      height: { type: "string", default: "900" },
      json: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      help: { type: "boolean", default: false }
    }
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const probes = selectProbes(values.rules, values.category);
  if (values.list) {
    for (const probe of probes)
      console.log(`${probe.id}	${probe.tier}	${defects.find((defect) => defect.id === probe.id)?.title ?? ""}`);
    return 0;
  }
  if (!values.url) {
    console.error(usage);
    return 2;
  }
  if (probes.length === 0) {
    console.error("No probes match those rules or categories. Run with --list to see them.");
    return 2;
  }
  const options = {
    scope: values.scope,
    width: Number(values.width),
    height: Number(values.height)
  };
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const rows = [];
  try {
    const shared = await browser.newPage({
      viewport: { width: options.width, height: options.height }
    });
    await shared.goto(values.url, { waitUntil: "load" });
    for (const probe of probes) {
      const result = await runProbe(browser, shared, probe, values.url, options);
      rows.push({
        id: probe.id,
        title: defects.find((defect) => defect.id === probe.id)?.title ?? "",
        status: result.status,
        detail: describe(result)
      });
    }
  } finally {
    await browser.close();
  }
  if (values.json)
    console.log(JSON.stringify(rows, null, 2));
  else
    for (const row of rows)
      console.log(`${row.status.padEnd(14)} ${row.id}  ${row.title}${row.detail ? `
               ${row.detail}` : ""}`);
  const counts = new Map;
  for (const row of rows)
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  if (!values.json)
    console.log(`
${rows.length} checks: ${[...counts].map(([status, count]) => `${count} ${status}`).join(", ")}`);
  if (counts.get("fail"))
    return 1;
  if (counts.get("not-verified"))
    return 2;
  return 0;
}
main().then((code) => {
  process.exitCode = code;
}, (error) => {
  console.error(error.message);
  process.exitCode = 2;
});
