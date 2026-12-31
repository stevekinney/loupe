# The Loupe catalog

Every defect Loupe looks for: 310 rules in 25 areas. Each rule names the defect, why it fails the person using the screen, and the fix, with a picture of the defect on the left and the fixed version on the right. This page is generated from `src/catalog/defects.json`; don't edit it by hand.

The pictures are screenshots of `fixtures/specimens.html`, which holds every rule as a planted defect beside its fixed control. Open it from a checkout to try the ones that respond to hover, focus or typing. A still can't show a defect that only appears on interaction, at another width, or over time, so some pairs look alike.

## How each rule is checked

| Check | Rules |
| :-- | --: |
| Source pattern | 15 |
| Rendered measurement | 128 |
| Accessibility engine | 11 |
| Scripted interaction | 117 |
| Human judgment | 39 |

A source pattern is a search over the changed files. A rendered measurement reads values from the page in a real browser. An accessibility engine check is a named axe-core rule. A scripted interaction drives the page with keyboard, pointer, network or clock, then asserts. A human judgment is a yes-or-no question a reviewer answers from the rendered screen.

## Areas

| Area | Rules | Covers |
| :-- | --: | :-- |
| [Overflow and clipping](#overflow-and-clipping) | 15 | Content that escapes, gets cut off, or pushes its neighbors around. |
| [Alignment and spacing](#alignment-and-spacing) | 17 | Edges, gaps, and rhythm that drift because nothing shared a system. |
| [Typography](#typography) | 13 | Text that is harder to read than it needs to be. |
| [Color and contrast](#color-and-contrast) | 13 | Color that hides information or carries it alone. |
| [Forms](#forms) | 13 | Inputs that make people guess, retype, or fail. |
| [Buttons and controls](#buttons-and-controls) | 13 | Actions that are hard to find, hit, or trust. |
| [Feedback and states](#feedback-and-states) | 12 | Empty, loading, saving, and error moments left unhandled. |
| [Navigation and layout](#navigation-and-layout) | 17 | Wayfinding and page chrome that get in the way. |
| [Tables and data](#tables-and-data) | 16 | Numbers, dates, and charts that mislead or slow reading. |
| [Anti-patterns](#anti-patterns) | 10 | Designs that work against the person using them. |
| [Modals and overlays](#modals-and-overlays) | 10 | Layers that trap people, cover things, or throw away their work. |
| [Accessibility](#accessibility) | 12 | Interfaces that only work for people who see, point, and move like the designer. |
| [Touch and mobile](#touch-and-mobile) | 11 | Desktop assumptions that fall apart on a phone. |
| [Internationalization](#internationalization) | 12 | Text, names, and numbers that only work in one language or country. |
| [Images and media](#images-and-media) | 10 | Pictures, video, and icons that crop, blur, blare, or clash. |
| [Microcopy](#microcopy) | 17 | Words in the interface that confuse, blame, or say nothing. |
| [Keyboard and focus](#keyboard-and-focus) | 12 | Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. |
| [Form mechanics](#form-mechanics) | 12 | Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. |
| [State and timing](#state-and-timing) | 10 | Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. |
| [Data integrity](#data-integrity) | 10 | Numbers that are formatted, sorted, or masked into something untrue. |
| [Zoom and display settings](#zoom-and-display-settings) | 12 | Layouts that break when people zoom, enlarge text, or turn on high contrast. |
| [Layers and scrolling](#layers-and-scrolling) | 11 | Stacking, sticking, and scrolling that behave differently from what anyone intended. |
| [Rich inputs](#rich-inputs) | 12 | Uploads, pickers, and specialty fields that make simple input slow or impossible. |
| [Search and lists](#search-and-lists) | 10 | Finding, filtering, and acting on many items at once. |
| [Prompts and notifications](#prompts-and-notifications) | 10 | Interruptions that ask at the wrong time, nag, or never go away. |

## Overflow and clipping

Content that escapes, gets cut off, or pushes its neighbors around. The checks and pass conditions are in the [Overflow and clipping card](plugins/loupe/skills/ui-rules/references/overflow.md).

### UI-001 Long strings break out of their container

An unbroken email address has no place to wrap, so it spills past the card edge. The fix: overflow-wrap: anywhere lets long tokens break inside the box. Checked by: rendered measurement.

![Long strings break out of their container: the defect on the left, the fix on the right](fixtures/catalog/UI-001.png)

### UI-002 Fixed-width buttons clip their labels

A hard-coded width fits the label in the mockup and nothing else: longer copy, translations, or bigger text. The fix: Size buttons with padding and let the label set the width. Checked by: rendered measurement.

![Fixed-width buttons clip their labels: the defect on the left, the fix on the right](fixtures/catalog/UI-002.png)

### UI-003 Hard clipping hides the part that matters

overflow: hidden alone cuts text mid-letter, and here it hides the only part that tells the files apart. The fix: Truncate in the middle with an ellipsis so the distinguishing end stays visible, and keep the full name in a tooltip. Checked by: rendered measurement.

![Hard clipping hides the part that matters: the defect on the left, the fix on the right](fixtures/catalog/UI-003.png)

### UI-004 A fixed height slices through a line

The card height isn't a multiple of the line height, so the third line is cut in half. The fix: Clamp to whole lines and give people a way to read the rest. Checked by: rendered measurement.

![A fixed height slices through a line: the defect on the left, the fix on the right](fixtures/catalog/UI-004.png)

### UI-005 A 100vw element makes the page scroll sideways

100vw counts the scrollbar and ignores the parent's padding, so the banner pokes past the page and a horizontal scrollbar appears. The fix: width: 100% (or no width at all) respects the container. Checked by: rendered measurement.

![A 100vw element makes the page scroll sideways: the defect on the left, the fix on the right](fixtures/catalog/UI-005.png)

### UI-006 Menus clipped by their container

The card's overflow: hidden cuts the open menu off at the card's edge. The fix: Render menus in the top layer (a popover or a dialog) so no ancestor can clip them. Checked by: scripted interaction.

![Menus clipped by their container: the defect on the left, the fix on the right](fixtures/catalog/UI-006.png)

### UI-007 A count bursts out of a round badge

A circle sized for one digit can't hold four. The fix: Use a pill with a minimum width and cap large counts. Checked by: rendered measurement.

![A count bursts out of a round badge: the defect on the left, the fix on the right](fixtures/catalog/UI-007.png)

### UI-008 Tooltips run off the edge of the screen

Centered on a trigger near the edge, the tooltip gets cut off by the viewport. The fix: Flip or shift the tooltip so it stays inside the viewport. Checked by: scripted interaction.

![Tooltips run off the edge of the screen: the defect on the left, the fix on the right](fixtures/catalog/UI-008.png)

### UI-009 A code block widens the whole card

A long command in a pre with no overflow handling stretches past its card. The fix: Give code its own scroll container with overflow-x: auto. Checked by: rendered measurement.

![A code block widens the whole card: the defect on the left, the fix on the right](fixtures/catalog/UI-009.png)

### UI-010 A flex item refuses to shrink

Flex items default to min-width: auto, so a long filename shoves the button out of the row. The fix: min-width: 0 on the text lets it shrink and truncate. Checked by: rendered measurement.

![A flex item refuses to shrink: the defect on the left, the fix on the right](fixtures/catalog/UI-010.png)

### UI-161 A badge parked on top of the title

The “New” badge is absolutely positioned at a fixed offset, so a longer title runs underneath it. The fix: Put the badge in the flow beside the title and let the row wrap, so neither covers the other. Checked by: rendered measurement.

![A badge parked on top of the title: the defect on the left, the fix on the right](fixtures/catalog/UI-161.png)

### UI-276 A file path cut in the middle of a name

word-break: break-all wraps the path wherever the line runs out, so “navigation” is split in two and the path is hard to read back. The fix: Offer breaks only after separators: put a <wbr> after each slash, dot, hyphen and underscore. Keep overflow-wrap: anywhere as the last resort for one name longer than the line, and drop break-all. Checked by: human judgment.

![A file path cut in the middle of a name: the defect on the left, the fix on the right](fixtures/catalog/UI-276.png)

### UI-296 A turning icon makes the page scroll sideways

A square is widest partway through a turn. An icon flush with the edge pokes a few pixels past it, so the page scrolls sideways until the turn ends, and every still looks fine. The fix: Turn the drawing inside the icon, not the icon's box: put the transform on the svg's `path` with `transform-box: view-box` and `transform-origin: center`, and the svg clips it. Or leave end padding of at least a quarter of the icon's size. Checked by: scripted interaction.

![A turning icon makes the page scroll sideways: the defect on the left, the fix on the right](fixtures/catalog/UI-296.png)

### UI-301 An output's first line falls under a scroll fade

The first line is only partly visible or fades into the scrolling region's edge. The fix: Bring the first line fully into the unfaded area when the output opens. Checked by: rendered measurement.

![An output's first line falls under a scroll fade: the defect on the left, the fix on the right](fixtures/catalog/UI-301.png)

### UI-303 A short card stretched into dead space

A taller neighbour sets its height, so the lower part is blank. The fix: Pack unrelated cards in columns. Keep matching cards level (UI-016). Checked by: rendered measurement.

![A short card stretched into dead space: the defect on the left, the fix on the right](fixtures/catalog/UI-303.png)

## Alignment and spacing

Edges, gaps, and rhythm that drift because nothing shared a system. The checks and pass conditions are in the [Alignment and spacing card](plugins/loupe/skills/ui-rules/references/alignment.md).

### UI-011 Icons sit off the text's center line

An inline icon on the text baseline floats above the text's visual center, and nudging each one by hand never matches. The fix: inline-flex with align-items: center lines icon and text up. Checked by: rendered measurement.

![Icons sit off the text's center line: the defect on the left, the fix on the right](fixtures/catalog/UI-011.png)

### UI-012 Siblings with inconsistent padding

Each item was styled on its own, so the text starts at a different edge in each one. The fix: One padding value for every item in the list. Checked by: rendered measurement.

![Siblings with inconsistent padding: the defect on the left, the fix on the right](fixtures/catalog/UI-012.png)

### UI-013 Labels and fields on ragged edges

Fields start wherever their labels end, especially when a segmented control sits beside shorter labels. The fix: Align labels or stack fields. Center checkboxes and radios on the first line. Checked by: rendered measurement.

![Labels and fields on ragged edges: the defect on the left, the fix on the right](fixtures/catalog/UI-013.png)

### UI-014 Button labels sag below center

Uneven top and bottom padding, added to compensate for one font's metrics, leaves the label sitting low. The fix: Symmetric padding and a set line height center the label in any font. Checked by: rendered measurement.

![Button labels sag below center: the defect on the left, the fix on the right](fixtures/catalog/UI-014.png)

### UI-015 Uneven gaps between stacked items

Margins set item by item come out unequal, and in normal flow they collapse, so the spacing drifts. The fix: Let the parent own spacing with gap. Checked by: rendered measurement.

![Uneven gaps between stacked items: the defect on the left, the fix on the right](fixtures/catalog/UI-015.png)

### UI-016 Cards of uneven height with drifting buttons

Content length sets each card's height, so the actions land at different heights. The fix: Stretch cards to the row and push actions to the bottom with margin-top: auto. Checked by: rendered measurement.

![Cards of uneven height with drifting buttons: the defect on the left, the fix on the right](fixtures/catalog/UI-016.png)

### UI-017 One orphan stranded in the last row

Four items in a three-column grid leave one tile alone on its own row. The fix: Choose a column count the items fill. Checked by: rendered measurement.

![One orphan stranded in the last row: the defect on the left, the fix on the right](fixtures/catalog/UI-017.png)

### UI-018 Labels closer to the wrong field

Each label sits nearer the field above it than the one it names, so the groups read wrong. The fix: Keep a label tight to its field and put the larger space between groups. Checked by: rendered measurement.

![Labels closer to the wrong field: the defect on the left, the fix on the right](fixtures/catalog/UI-018.png)

### UI-019 Stretched avatars

Forcing an image into the wrong aspect ratio distorts the face. The fix: object-fit: cover crops the image instead of stretching it. Checked by: rendered measurement.

![Stretched avatars: the defect on the left, the fix on the right](fixtures/catalog/UI-019.png)

### UI-020 Nested corners that don't nest

The inner and outer radius match, so the gap at the corners is wider than along the sides. The fix: Set the inner radius to the outer radius minus the padding. Checked by: rendered measurement.

![Nested corners that don't nest: the defect on the left, the fix on the right](fixtures/catalog/UI-020.png)

### UI-162 Controls of different heights lined up on their bottoms

A tall select, a medium button, and a short link sit on a shared bottom edge, so their text lands on three different lines. The fix: Align mixed-height controls on their centers, or better, give sibling controls one height. Checked by: rendered measurement.

![Controls of different heights lined up on their bottoms: the defect on the left, the fix on the right](fixtures/catalog/UI-162.png)

### UI-163 A long label squeezes its icon

The icon is a flex item that's allowed to shrink, so a long account ID crushes it into a sliver. The fix: Give the icon flex-shrink: 0 and let the text wrap at a separator instead. Checked by: rendered measurement.

![A long label squeezes its icon: the defect on the left, the fix on the right](fixtures/catalog/UI-163.png)

### UI-277 A card inside a card

The inner panel draws its own border, corner and shadow a few pixels inside the outer card's, so the screen shows two frames around one piece of content. The doubled edge reads as a second, separate surface, and the inset gutter wastes width. The fix: Let the inner part belong to the outer card: drop its border and shadow and separate it from what sits above with space, or run it to the card's outer edge so the two frames become one. Keep a nested frame only for a control, such as a form field or a button. Checked by: rendered measurement.

![A card inside a card: the defect on the left, the fix on the right](fixtures/catalog/UI-277.png)

### UI-278 A group heading off its rows' text edge

The rows took an inset and the heading above them did not, or the other way round, so the heading's first letter starts a few pixels left or right of the text it names. The near miss reads as a mistake: too small to be an indent, too large to be rounding. It shows up when a grouped table stacks into cards on a phone. The fix: Give the heading and its rows the same inline padding, from one shared value, so their text starts on one edge. Indent a nested level by a full step (20px or more), never by a few pixels. Checked by: rendered measurement.

![A group heading off its rows' text edge: the defect on the left, the fix on the right](fixtures/catalog/UI-278.png)

### UI-283 A bordered box around every row of a list

Every item of one list draws its own border or shadow, so a plain list of rows reads as a stack of separate cards and adds a frame for each item. The fix: Drop the frames and separate the rows with space. If the list needs an edge, frame it once around all the rows. Keep a frame on each item only when the item is a card with its own content, or a choice that shows it is selected. Checked by: rendered measurement.

![A bordered box around every row of a list: the defect on the left, the fix on the right](fixtures/catalog/UI-283.png)

### UI-284 A description indented past its label

The description under a checkbox label starts to the right of the label's own text, so the extra indent reads as a second level that nothing else in the list has. The fix: Start the description at the label's left edge, the same line the label text starts on, so the checkbox and its two lines of text make one block. Checked by: rendered measurement.

![A description indented past its label: the defect on the left, the fix on the right](fixtures/catalog/UI-284.png)

### UI-299 Three competing edges in a selected list

The selected row, group rule and row rule end at different insets, making the collection look misaligned. The fix: Align the group and row rules, or align them with the selected surface. Checked by: rendered measurement.

![Three competing edges in a selected list: the defect on the left, the fix on the right](fixtures/catalog/UI-299.png)

## Typography

Text that is harder to read than it needs to be. The checks and pass conditions are in the [Typography card](plugins/loupe/skills/ui-rules/references/type.md).

### UI-021 Lines that run far too long

At 120 or more characters a line, the eye loses its place on the way back to the next line. The fix: Cap running text near 65 characters. Checked by: rendered measurement.

![Lines that run far too long: the defect on the left, the fix on the right](fixtures/catalog/UI-021.png)

### UI-022 Cramped line height

line-height: 1 stacks ascenders into descenders and turns the paragraph into a wall. The fix: Body text wants a line height between 1.4 and 1.6. Checked by: rendered measurement.

![Cramped line height: the defect on the left, the fix on the right](fixtures/catalog/UI-022.png)

### UI-023 Long passages in all caps

Capitals erase word shapes, so long text reads slower and sounds like shouting. The fix: Sentence case for sentences; save caps for short, letter-spaced labels. Checked by: rendered measurement.

![Long passages in all caps: the defect on the left, the fix on the right](fixtures/catalog/UI-023.png)

### UI-024 Hierarchy soup

Five sizes, three weights, and two accent colors with no system, so nothing reads as most important. The fix: A short scale: one title, one body size, one muted size for metadata. Checked by: rendered measurement.

![Hierarchy soup: the defect on the left, the fix on the right](fixtures/catalog/UI-024.png)

### UI-025 Centered paragraphs

Centered text gives every line a different starting point, so the eye hunts for each one. The fix: Left-align anything longer than two lines. Checked by: rendered measurement.

![Centered paragraphs: the defect on the left, the fix on the right](fixtures/catalog/UI-025.png)

### UI-026 A one-word widow under a headline

A single word stranded on the last line of a headline looks like a mistake. The fix: text-wrap: balance evens out the lines. Checked by: rendered measurement.

![A one-word widow under a headline: the defect on the left, the fix on the right](fixtures/catalog/UI-026.png)

### UI-027 Underlines on text that isn't a link

Underlined emphasis looks clickable, and the real link has no underline at all. The fix: Underline only links; emphasize with weight or italics. Checked by: rendered measurement.

![Underlines on text that isn't a link: the defect on the left, the fix on the right](fixtures/catalog/UI-027.png)

### UI-028 Justified text with rivers

Justifying a narrow column stretches word spacing into gaps that run down the paragraph. The fix: Left-align narrow columns. Checked by: human judgment.

![Justified text with rivers: the defect on the left, the fix on the right](fixtures/catalog/UI-028.png)

### UI-029 A missing web font falls back to Times

The brand font failed to load and the stack had no sans-serif fallback, so the interface renders in a serif. The fix: End every font stack with a generic family that matches the design. Checked by: source pattern.

![A missing web font falls back to Times: the defect on the left, the fix on the right](fixtures/catalog/UI-029.png)

### UI-030 Straight quotes and double hyphens

Typewriter quotes, -- and ... look unfinished in display text. The fix: Use curly quotes, real dashes, and the ellipsis character. Checked by: rendered measurement.

![Straight quotes and double hyphens: the defect on the left, the fix on the right](fixtures/catalog/UI-030.png)

### UI-274 A label that breaks in the middle of a word

A narrow column or an icon can squeeze the last letter of a control label onto a second line. The box grows, so an overflow check still passes. The fix: Give ordinary words their intrinsic width. Let phrases wrap between words. Shrink decorative artwork or stack the label above the value before space runs out. Checked by: rendered measurement.

![A label that breaks in the middle of a word: the defect on the left, the fix on the right](fixtures/catalog/UI-274.png)

### UI-275 A column so narrow it fits a word or two a line

A button and a badge take most of the row, so the sentence between them is squeezed into a strip that fits a word or two on each line. The fix: Give the text the width: stack the row, let the neighbour drop below, or set a min-width on the text so it wraps before it is squeezed. Checked by: rendered measurement.

![A column so narrow it fits a word or two a line: the defect on the left, the fix on the right](fixtures/catalog/UI-275.png)

### UI-279 Punctuation stranded on a line of its own

When a long token (a URL, a hash, a quoted string) fills the row, the comma, full stop or closing bracket that follows it has nowhere to go and wraps onto a line by itself. A lone comma on a line reads as a rendering glitch, and in a code block it looks like a line of source that is not there. The fix: Let the long line scroll (white-space: pre with overflow-x: auto) instead of wrapping a code block, or give the token a break opportunity before its last characters so the punctuation travels with a piece of the word. Do not rely on overflow-wrap: anywhere or word-break alone for text that ends in punctuation. Checked by: rendered measurement.

![Punctuation stranded on a line of its own: the defect on the left, the fix on the right](fixtures/catalog/UI-279.png)

## Color and contrast

Color that hides information or carries it alone. The checks and pass conditions are in the [Color and contrast card](plugins/loupe/skills/ui-rules/references/color.md).

### UI-031 Low-contrast gray text

Light gray on white measures about 1.9 to 1, far below the 4.5 to 1 that body text needs. The fix: Darken the text until it clears 4.5 to 1; this one is about 8 to 1. Checked by: accessibility engine.

![Low-contrast gray text: the defect on the left, the fix on the right](fixtures/catalog/UI-031.png)

### UI-032 Text over a busy image

White text sits on light patches of the photo and disappears. The fix: Add a scrim between the image and the text. Checked by: rendered measurement.

![Text over a busy image: the defect on the left, the fix on the right](fixtures/catalog/UI-032.png)

### UI-033 Status shown by color alone

Red and green dots mean nothing to colorblind readers or in grayscale. The fix: Pair color with an icon and a word. Checked by: human judgment.

![Status shown by color alone: the defect on the left, the fix on the right](fixtures/catalog/UI-033.png)

### UI-034 Destructive and primary look the same

Save and Delete account share one style, so a slip of the cursor costs the account. The fix: Give destructive actions their own treatment and move them away from the main action. Checked by: human judgment.

![Destructive and primary look the same: the defect on the left, the fix on the right](fixtures/catalog/UI-034.png)

### UI-035 Colors that vibrate

Saturated blue on saturated red shimmers at the edges and is tiring to read. The fix: Pair a tint with a dark shade of the same hue. Checked by: human judgment.

![Colors that vibrate: the defect on the left, the fix on the right](fixtures/catalog/UI-035.png)

### UI-036 Links that look like plain text

The link matches the body color and has no underline, so nobody knows it's there. The fix: Give links a color and an underline. Checked by: accessibility engine.

![Links that look like plain text: the defect on the left, the fix on the right](fixtures/catalog/UI-036.png)

### UI-037 Every button a different color

When every action is loud, nothing stands out and the screen looks like a toy box. The fix: One primary color for the main action; neutrals for the rest. Checked by: rendered measurement.

![Every button a different color: the defect on the left, the fix on the right](fixtures/catalog/UI-037.png)

### UI-038 An unthemed widget in dark mode

An embedded date picker kept its hard-coded white background and glares out of the dark page. The fix: Build every component from theme tokens. Checked by: rendered measurement.

![An unthemed widget in dark mode: the defect on the left, the fix on the right](fixtures/catalog/UI-038.png)

### UI-039 Focus outline removed

outline: none with nothing in its place leaves keyboard users with no idea where they are. Click or tab into the field. The fix: Keep a visible focus ring; style it, don't delete it. Checked by: scripted interaction.

![Focus outline removed: the defect on the left, the fix on the right](fixtures/catalog/UI-039.png)

### UI-040 Disabled looks enabled, and enabled looks disabled

The disabled button keeps full color while the working one is gray, so people click the wrong one. The fix: Fade disabled controls and say why they're disabled. Checked by: rendered measurement.

![Disabled looks enabled, and enabled looks disabled: the defect on the left, the fix on the right](fixtures/catalog/UI-040.png)

### UI-264 A field outline too faint to see

The text field's border is a pale gray on a near-white page, so nothing shows where to click. The checkbox's tick is just as faint. The fix: Give each control's edge, icon and checked mark at least 3:1 contrast against what sits behind it. Checked by: rendered measurement.

![A field outline too faint to see: the defect on the left, the fix on the right](fixtures/catalog/UI-264.png)

### UI-300 An inset code panel disappears into its surroundings

Near-identical surfaces and a faint border leave the extent of the output hard to see. The fix: Give the panel a distinct fill or a visible border. Checked by: rendered measurement.

![An inset code panel disappears into its surroundings: the defect on the left, the fix on the right](fixtures/catalog/UI-300.png)

### UI-313 One chart cue with two meanings

Related timelines use the same darker fill for time remaining and for the selected interval, so people can carry the wrong meaning between views. The fix: Keep the time cue consistent. Use a separate marker or outline for selection. Checked by: human judgment.

![One chart cue with two meanings: the defect on the left, the fix on the right](fixtures/catalog/UI-313.png)

## Forms

Inputs that make people guess, retype, or fail. The checks and pass conditions are in the [Forms card](plugins/loupe/skills/ui-rules/references/forms.md).

### UI-041 Placeholders as the only labels

Once a field is filled, the placeholder is gone and nobody can tell which field held what. The fix: Keep a visible label above every field. Checked by: rendered measurement.

![Placeholders as the only labels: the defect on the left, the fix on the right](fixtures/catalog/UI-041.png)

### UI-042 A vague error at the top of the form

"An error occurred" names no field and no fix, and sits far from the problem. The fix: Mark the field and say exactly what to change. Checked by: scripted interaction.

![A vague error at the top of the form: the defect on the left, the fix on the right](fixtures/catalog/UI-042.png)

### UI-043 Required fields left unmarked

People find out which fields were required only after they submit. The fix: Mark the exception: when most fields are required, label the optional ones. Checked by: rendered measurement.

![Required fields left unmarked: the defect on the left, the fix on the right](fixtures/catalog/UI-043.png)

### UI-044 Field widths that ignore the content

A tiny street field and a huge postal code field tell people the wrong thing about what to enter. The fix: Size each field for its expected answer. Checked by: human judgment.

![Field widths that ignore the content: the defect on the left, the fix on the right](fixtures/catalog/UI-044.png)

### UI-045 A phone number split across boxes

Separate boxes break paste and autofill, and can't hold international numbers. The fix: One field, with a format hint and lenient parsing. Checked by: rendered measurement.

![A phone number split across boxes: the defect on the left, the fix on the right](fixtures/catalog/UI-045.png)

### UI-046 A dropdown hides a handful of choices

A menu costs an extra click to compare two or three short choices. A wide, mostly empty field gives them more space than they need. The fix: Show short choices together as radios or a segmented control. Keep an explicit option for leaving a setting alone when that differs from turning it off. Checked by: rendered measurement.

![A dropdown hides a handful of choices: the defect on the left, the fix on the right](fixtures/catalog/UI-046.png)

### UI-047 Password rules revealed only after failure

The requirements appear only once the password is rejected, so people guess twice. The fix: Show the rules up front and check them as people type. Checked by: scripted interaction.

![Password rules revealed only after failure: the defect on the left, the fix on the right](fixtures/catalog/UI-047.png)

### UI-048 A Reset button next to Submit

Reset wipes the whole form in one click and nobody ever wants it. The fix: Drop Reset; make the main action clear and the exit quiet. Checked by: source pattern.

![A Reset button next to Submit: the defect on the left, the fix on the right](fixtures/catalog/UI-048.png)

### UI-049 Checkboxes you have to hit dead center

The box is tiny and the text isn't a label, so clicking the words does nothing. Try it. The fix: Wrap the box and text in a label and pad the hit area. Checked by: scripted interaction.

![Checkboxes you have to hit dead center: the defect on the left, the fix on the right](fixtures/catalog/UI-049.png)

### UI-050 Errors that fire while you're still typing

The field shouts "invalid" before the person has finished the address. Type in both fields. The fix: Validate when the person leaves the field, then clear the error as soon as it's fixed. Checked by: scripted interaction.

![Errors that fire while you're still typing: the defect on the left, the fix on the right](fixtures/catalog/UI-050.png)

### UI-281 A send button stranded from the box it submits

The button sits on its own row far below the composer, or off to one side, so it doesn't read as the end of that input and the person looks for how to send. The fix: Attach the button to the composer: inside the field's frame, on the same row beside it, or directly under it on one of its edges, within 16px. Checked by: rendered measurement.

![A send button stranded from the box it submits: the defect on the left, the fix on the right](fixtures/catalog/UI-281.png)

### UI-289 A select arrow crowds the edge or the selected value

An arrow against the border looks clipped. An arrow over the last letters hides the chosen value. The fix: Reserve space for one indicator. Inset it from the edge, keep the field clickable across its width and check the longest value with the actual theme and host styles. Checked by: human judgment.

![A select arrow crowds the edge or the selected value: the defect on the left, the fix on the right](fixtures/catalog/UI-289.png)

### UI-306 A number and its unit in two boxes

Side by side, two full-size controls read as two settings, and the unit takes more room than the number people came to change. The fix: Draw one field and put the unit menu inside it at the end, only as wide as its longest unit. Checked by: rendered measurement.

![A number and its unit in two boxes: the defect on the left, the fix on the right](fixtures/catalog/UI-306.png)

## Buttons and controls

Actions that are hard to find, hit, or trust. The checks and pass conditions are in the [Buttons and controls card](plugins/loupe/skills/ui-rules/references/controls.md).

### UI-051 OK and Cancel on a destructive dialog

"OK" doesn't say what happens, so people confirm without reading. The fix: Name the outcome on each button and style the destructive one as such. Checked by: rendered measurement.

![OK and Cancel on a destructive dialog: the defect on the left, the fix on the right](fixtures/catalog/UI-051.png)

### UI-052 Touch targets too small and too close

Fourteen-pixel targets packed together guarantee mis-taps on a phone. The fix: Make targets at least 24px, ideally 44px, with space between them. Checked by: accessibility engine.

![Touch targets too small and too close: the defect on the left, the fix on the right](fixtures/catalog/UI-052.png)

### UI-053 Controls that don't look clickable

The rows are links, but nothing about them says so. The fix: Add a chevron, a hover state, and a pointer cursor. Checked by: rendered measurement.

![Controls that don't look clickable: the defect on the left, the fix on the right](fixtures/catalog/UI-053.png)

### UI-054 Mystery-meat icon buttons

Without labels, people hover over each icon to learn what it does, or don't try at all. The fix: Pair uncommon icons with words. Checked by: human judgment.

![Mystery-meat icon buttons: the defect on the left, the fix on the right](fixtures/catalog/UI-054.png)

### UI-055 A toggle whose state is a riddle

Does "OFF" mean the alerts are off, or that disabling is off? The negative label makes it worse. The fix: Label the setting positively and make on and off unmistakable. Checked by: scripted interaction.

![A toggle whose state is a riddle: the defect on the left, the fix on the right](fixtures/catalog/UI-055.png)

### UI-056 Several primary buttons competing

Three equally loud buttons make people stop and work out which one they want. The fix: One primary per view; the rest secondary. Checked by: rendered measurement.

![Several primary buttons competing: the defect on the left, the fix on the right](fixtures/catalog/UI-056.png)

### UI-057 Button order changes between dialogs

One dialog puts the action on the right, the next on the left, and muscle memory clicks the wrong one. The fix: Pick an order and use it everywhere. Checked by: rendered measurement.

![Button order changes between dialogs: the defect on the left, the fix on the right](fixtures/catalog/UI-057.png)

### UI-058 No hover or pressed state

The buttons don't respond to the pointer, so they feel dead. Hover and press each one. The fix: Shift the color on hover and nudge the button on press. Checked by: scripted interaction.

![No hover or pressed state: the defect on the left, the fix on the right](fixtures/catalog/UI-058.png)

### UI-059 No loading state invites double charges

Nothing happens on click, so people click again, and each click is another charge. Click it a few times. The fix: Disable the button and show progress the moment it's pressed. Checked by: scripted interaction.

![No loading state invites double charges: the defect on the left, the fix on the right](fixtures/catalog/UI-059.png)

### UI-060 Delete right beside Edit, styled the same

Identical icons side by side make the irreversible action as easy to hit as the harmless one. The fix: Separate destructive actions and label them. Checked by: rendered measurement.

![Delete right beside Edit, styled the same: the defect on the left, the fix on the right](fixtures/catalog/UI-060.png)

### UI-280 Actions scattered across one container

The card's buttons sit on a different left edge and a different right edge in each row, so the eye has no line to follow and has to hunt for the next action. The fix: Put a container's actions in one group on one alignment line: a single row at the end of the container, or a stack that shares one left edge. Keep icon-only controls such as a menu button out of the count. Checked by: rendered measurement.

![Actions scattered across one container: the defect on the left, the fix on the right](fixtures/catalog/UI-280.png)

### UI-307 Move up, Move down and Remove spelled out on every row

The same words on each row take a line of their own and crowd out what tells the rows apart. The fix: Use arrow and trash icon buttons at the end of the row’s title line. Name the row in each accessible name, and give each a tooltip. Checked by: rendered measurement.

![Move up, Move down and Remove spelled out on every row: the defect on the left, the fix on the right](fixtures/catalog/UI-307.png)

### UI-310 A worded button where an icon would do

In a tight toolbar or row, words such as Copy, Undo and Save crowd out the content, though people know the icons on sight. The fix: Use the familiar icon, with its full name as the accessible name and tooltip. Keep the word on the main action, and wherever the icon alone would leave people guessing (UI-054). Checked by: human judgment.

![A worded button where an icon would do: the defect on the left, the fix on the right](fixtures/catalog/UI-310.png)

## Feedback and states

Empty, loading, saving, and error moments left unhandled. The checks and pass conditions are in the [Feedback and states card](plugins/loupe/skills/ui-rules/references/feedback.md).

### UI-061 A blank empty state

"No data" under bare headers tells people nothing about what belongs here or how to start. The fix: Explain what will appear and offer the first action. Checked by: scripted interaction.

![A blank empty state: the defect on the left, the fix on the right](fixtures/catalog/UI-061.png)

### UI-062 A spinner with no context

A bare spinner on a long job gives no hint of progress, time, or whether it's stuck. The fix: Show what's happening, how far along it is, and a way out. Checked by: human judgment.

![A spinner with no context: the defect on the left, the fix on the right](fixtures/catalog/UI-062.png)

### UI-063 Content jumps when the image arrives

Nothing reserves the image's space, so the text and button leap down when it loads, right under the cursor. Press Simulate load. The fix: Reserve the space with a fixed height or aspect-ratio. Checked by: scripted interaction.

![Content jumps when the image arrives: the defect on the left, the fix on the right](fixtures/catalog/UI-063.png)

### UI-064 Error messages in machine language

An error code and a system call tell the reader nothing they can act on. The fix: Say what happened in plain words and offer the next step. Checked by: scripted interaction.

![Error messages in machine language: the defect on the left, the fix on the right](fixtures/catalog/UI-064.png)

### UI-065 Deleting with no way back

The toast confirms the damage but offers no way to undo it. The fix: Name what was deleted and offer Undo. Checked by: scripted interaction.

![Deleting with no way back: the defect on the left, the fix on the right](fixtures/catalog/UI-065.png)

### UI-066 Confirming harmless actions

Asking "Are you sure?" for a save trains people to click OK on every dialog, including the ones that matter. The fix: Do the action, show that it worked, and offer undo where it helps. Checked by: human judgment.

![Confirming harmless actions: the defect on the left, the fix on the right](fixtures/catalog/UI-066.png)

### UI-067 Saving silently

With no saved indicator, people hunt for a Save button or worry that their work is gone. The fix: Show save status where the work happens. Checked by: scripted interaction.

![Saving silently: the defect on the left, the fix on the right](fixtures/catalog/UI-067.png)

### UI-068 A dead-end 404 page

A bare status code leaves people with nowhere to go but the Back button. The fix: Explain in plain words and offer search and likely destinations. Checked by: scripted interaction.

![A dead-end 404 page: the defect on the left, the fix on the right](fixtures/catalog/UI-068.png)

### UI-069 A full-page spinner for one slow widget

One slow chart blocks the whole page, even the parts that already loaded. The fix: Load each region on its own; show a skeleton only where data is pending. Checked by: scripted interaction.

![A full-page spinner for one slow widget: the defect on the left, the fix on the right](fixtures/catalog/UI-069.png)

### UI-070 Badges on everything

When every item has a red count, people stop seeing any of them. The fix: Badge only what needs action. Checked by: human judgment.

![Badges on everything: the defect on the left, the fix on the right](fixtures/catalog/UI-070.png)

### UI-293 An empty collection without a useful next step

A filter over an empty list or instructions far from the action leave people stranded. The fix: Give first-time visitors a way to add or import an item. Keep applied filters visible and offer to clear them when nothing matches. Checked by: rendered measurement.

![An empty collection without a useful next step: the defect on the left, the fix on the right](fixtures/catalog/UI-293.png)

### UI-302 An empty message that sits off center in its card

The message is centered from side to side but has far more space below it than above, so the card looks unfinished. The fix: Give the message the same space above and below, counting the card's own padding. Checked by: rendered measurement.

![An empty message that sits off center in its card: the defect on the left, the fix on the right](fixtures/catalog/UI-302.png)

## Navigation and layout

Wayfinding and page chrome that get in the way. The checks and pass conditions are in the [Navigation and layout card](plugins/loupe/skills/ui-rules/references/navigation.md).

### UI-071 No sign of where you are

Every nav item looks the same, so the current page has to be guessed from the content. The fix: Mark the current item with weight, color, and an indicator. Checked by: scripted interaction.

![No sign of where you are: the defect on the left, the fix on the right](fixtures/catalog/UI-071.png)

### UI-072 A hamburger menu on a wide screen

Four links hide behind a menu icon even though there's room to show them. The fix: Show primary links when they fit; collapse only on narrow screens. Checked by: rendered measurement.

![A hamburger menu on a wide screen: the defect on the left, the fix on the right](fixtures/catalog/UI-072.png)

### UI-073 Navigation labels that say nothing

"Solutions" and "Resources" could mean anything, so people open each one to find out. The fix: Name links after what people are looking for. Checked by: human judgment.

![Navigation labels that say nothing: the defect on the left, the fix on the right](fixtures/catalog/UI-073.png)

### UI-074 Sticky chrome that eats the screen

A promo bar, a tall header, and a sub-nav all stick, leaving a sliver for the content people came for. The fix: Keep sticky chrome compact; let the rest scroll away. Checked by: rendered measurement.

![Sticky chrome that eats the screen: the defect on the left, the fix on the right](fixtures/catalog/UI-074.png)

### UI-075 A modal on top of a modal

Stacked dialogs lose the context underneath and leave people unsure which one Escape will close. The fix: Turn the flow into steps inside one dialog, or into a page. Checked by: scripted interaction.

![A modal on top of a modal: the defect on the left, the fix on the right](fixtures/catalog/UI-075.png)

### UI-076 A cookie banner covering the checkout button

The banner sits on top of the one button people need on this page. The fix: Keep banners compact and reserve space so they never cover the main action. Checked by: scripted interaction.

![A cookie banner covering the checkout button: the defect on the left, the fix on the right](fixtures/catalog/UI-076.png)

### UI-077 A selected tab or segment you can barely pick out

A faint tint can hide the selection. A second frame doubles the edge of a selected end segment. The fix: Reserve space for an underline or border on every tab. Use one track edge for segments. Checked by: rendered measurement.

![A selected tab or segment you can barely pick out: the defect on the left, the fix on the right](fixtures/catalog/UI-077.png)

### UI-078 Infinite scroll that hides the footer

Every time the footer comes into view, more items load and push it away, so Contact and Privacy are unreachable. The fix: Use a Load more button, or keep footer links somewhere else. Checked by: scripted interaction.

![Infinite scroll that hides the footer: the defect on the left, the fix on the right](fixtures/catalog/UI-078.png)

### UI-079 A menu hidden behind the next element

The next card has a higher z-index, so it slides over the open menu. The fix: Put menus in the top layer, or keep a deliberate z-index scale. Checked by: scripted interaction.

![A menu hidden behind the next element: the defect on the left, the fix on the right](fixtures/catalog/UI-079.png)

### UI-080 Pagination with no context

Previous and Next alone don't say where you are or how much is left. The fix: Show the range, the total, and nearby pages. Checked by: rendered measurement.

![Pagination with no context: the defect on the left, the fix on the right](fixtures/catalog/UI-080.png)

### UI-164 The nav highlights the wrong page

The page says Billing, but the navigation still marks Reports as current, so the two signals disagree. The fix: Derive the current item from the route that rendered the page, and mark it with aria-current=\"page\". Checked by: scripted interaction.

![The nav highlights the wrong page: the defect on the left, the fix on the right](fixtures/catalog/UI-164.png)

### UI-165 A breadcrumb that skips a level

Billing lives under Settings, but the breadcrumb jumps from Home straight to Billing, so there's no way back to Settings. The fix: Show every ancestor, each one a link, ending with the current page as plain text. Checked by: rendered measurement.

![A breadcrumb that skips a level: the defect on the left, the fix on the right](fixtures/catalog/UI-165.png)

### UI-166 A link that goes to #

The link was wired up with href=\"#\" and a click handler. Middle-click opens a copy of the page, and if the script fails the page jumps to the top. The fix: Use a real URL for navigation, and a button for anything that isn't navigation. Checked by: source pattern.

![A link that goes to #: the defect on the left, the fix on the right](fixtures/catalog/UI-166.png)

### UI-167 A link that opens a new tab without saying so

The report opens in a new tab with no warning, so the Back button stops working and screen reader users don't know they've changed tabs. The fix: Open in the same tab by default. When a new tab is truly needed, say so in the link text and show an icon. Checked by: rendered measurement.

![A link that opens a new tab without saying so: the defect on the left, the fix on the right](fixtures/catalog/UI-167.png)

### UI-168 A jump link that lands under the sticky header

“Jump to Billing” scrolls the heading to the very top, where the sticky header covers it, so it looks like the link went somewhere random. The fix: Give jump targets scroll-margin-top equal to the header's height, so they land just below it. Checked by: scripted interaction.

![A jump link that lands under the sticky header: the defect on the left, the fix on the right](fixtures/catalog/UI-168.png)

### UI-290 A destination lost among header actions

A plain label beside buttons looks like status text. Opening it can leave the navigation with no current view. The fix: Put peer destinations together. Give a separate link a visible cue at rest and mark the current view where people navigate. Checked by: rendered measurement.

![A destination lost among header actions: the defect on the left, the fix on the right](fixtures/catalog/UI-290.png)

### UI-291 A whole workspace squeezed to reading width

Capping search and results at paragraph width leaves room unused and pushes choices down the page. The fix: Use the frame for browsing and constrain the prose inside it. On phones stack the regions. Checked by: rendered measurement.

![A whole workspace squeezed to reading width: the defect on the left, the fix on the right](fixtures/catalog/UI-291.png)

## Tables and data

Numbers, dates, and charts that mislead or slow reading. The checks and pass conditions are in the [Tables and data card](plugins/loupe/skills/ui-rules/references/data.md).

### UI-081 Left-aligned numbers in proportional digits

Digits of different widths, aligned left, put the decimal points all over the place. The fix: Right-align numbers and use tabular figures. Checked by: rendered measurement.

![Left-aligned numbers in proportional digits: the defect on the left, the fix on the right](fixtures/catalog/UI-081.png)

### UI-082 Inconsistent decimals and missing units

Mixed precision and no units make values hard to compare and easy to misread. The fix: Fix the precision per column and state the unit. Checked by: rendered measurement.

![Inconsistent decimals and missing units: the defect on the left, the fix on the right](fixtures/catalog/UI-082.png)

### UI-083 Ambiguous numeric dates

Is 03/04/26 the 3rd of April or the 4th of March? Half your readers will guess wrong. The fix: Spell out the month, or use ISO 8601 for technical audiences. Checked by: rendered measurement.

![Ambiguous numeric dates: the defect on the left, the fix on the right](fixtures/catalog/UI-083.png)

### UI-084 Table jail

Heavy borders on every cell, a dark header, and strong stripes make the grid louder than the data. The fix: Light horizontal rules, quiet headers, and white space. Checked by: rendered measurement.

![Table jail: the defect on the left, the fix on the right](fixtures/catalog/UI-084.png)

### UI-085 Truncated column headers

Clipped abbreviations make readers guess what each column measures. The fix: Let headers wrap onto two lines and spell them out. Checked by: rendered measurement.

![Truncated column headers: the defect on the left, the fix on the right](fixtures/catalog/UI-085.png)

### UI-086 Raw, unformatted numbers

Machine values with no separators, currency, or rounding force readers to count digits. The fix: Format for people: separators, currency, percentages, sensible rounding. Checked by: scripted interaction.

![Raw, unformatted numbers: the defect on the left, the fix on the right](fixtures/catalog/UI-086.png)

### UI-087 A bar chart whose axis doesn't start at zero

Starting the axis at 95 makes a 2.3-point difference look like Plan B triples Plan A. The fix: Bar lengths encode value, so the axis starts at zero. Checked by: rendered measurement.

![A bar chart whose axis doesn't start at zero: the defect on the left, the fix on the right](fixtures/catalog/UI-087.png)

### UI-088 A pie chart with nine slices

Nine similar colors and a separate legend make people match swatches instead of comparing values. The fix: A sorted bar chart with direct labels; group the long tail. Checked by: rendered measurement.

![A pie chart with nine slices: the defect on the left, the fix on the right](fixtures/catalog/UI-088.png)

### UI-089 Blank cells that could mean anything

An empty cell could mean zero, unknown, not applicable, or still loading. The fix: Say what the absence means, and never blank out a real zero. Checked by: scripted interaction.

![Blank cells that could mean anything: the defect on the left, the fix on the right](fixtures/catalog/UI-089.png)

### UI-090 No sign of how the table is sorted

The rows are sorted by amount, but no header says so, so the order looks random. The fix: Mark the sorted column and the direction, and set aria-sort so screen readers hear it too. Checked by: scripted interaction.

![No sign of how the table is sorted: the defect on the left, the fix on the right](fixtures/catalog/UI-090.png)

### UI-209 Two y-axes that invent a correlation

Revenue and support tickets share a chart with separate y-axes, each scaled so the lines overlap. The overlap is an artifact of the scaling, not a relationship. The fix: Use two small charts that share an x-axis, or index both series to 100 at the start. Checked by: human judgment.

![Two y-axes that invent a correlation: the defect on the left, the fix on the right](fixtures/catalog/UI-209.png)

### UI-210 A legend far from the lines it names

The legend sits under the chart in a row of colored dots, so reading the chart means bouncing between the lines and the key. The fix: Label each line directly at its end, in the line's color. Checked by: human judgment.

![A legend far from the lines it names: the defect on the left, the fix on the right](fixtures/catalog/UI-210.png)

### UI-211 A rainbow scale for ordered data

Rainbow colors have no natural order and uneven brightness, so yellow reads as a peak and red and violet look alike in grayscale. The fix: Use a single-hue sequential scale that runs from light to dark, so more always looks like more. Checked by: rendered measurement.

![A rainbow scale for ordered data: the defect on the left, the fix on the right](fixtures/catalog/UI-211.png)

### UI-212 An export that strips leading zeros

The CSV writes ZIP codes and account numbers as bare numbers, so the spreadsheet turns 02139 into 2139 and long IDs into 4.86E+15. The fix: Export identifiers as an XLSX with text-formatted cells, or document importing the column as Text, and test the file by opening it in the spreadsheet your customers use. Checked by: scripted interaction.

![An export that strips leading zeros: the defect on the left, the fix on the right](fixtures/catalog/UI-212.png)

### UI-213 Printing the page prints everything but the content

There's no print stylesheet, so the printout is two pages of navigation, a cookie banner, and a chat bubble, with the receipt on page three. The fix: Add @media print rules that hide chrome, remove backgrounds, and show link URLs where they matter. Checked by: rendered measurement.

![Printing the page prints everything but the content: the defect on the left, the fix on the right](fixtures/catalog/UI-213.png)

### UI-311 A schedule block with no identifying label

A price or code alone leaves people guessing what is scheduled. The fix: Name each item on the chart or in a visible key or list. Checked by: human judgment.

![A schedule block with no identifying label: the defect on the left, the fix on the right](fixtures/catalog/UI-311.png)

## Anti-patterns

Designs that work against the person using them. The checks and pass conditions are in the [Anti-patterns card](plugins/loupe/skills/ui-rules/references/patterns.md).

### UI-091 Confirmshaming

The decline link guilt-trips people into accepting. The fix: Offer a neutral way to say no. Checked by: human judgment.

![Confirmshaming: the defect on the left, the fix on the right](fixtures/catalog/UI-091.png)

### UI-092 Pre-checked consent

Opt-ins that start checked count inattention as consent, and in many places that's unlawful. The fix: Leave optional consent unchecked. Checked by: rendered measurement.

![Pre-checked consent: the defect on the left, the fix on the right](fixtures/catalog/UI-092.png)

### UI-093 A buried cancel path

Keeping the plan gets a big button; cancelling gets faint, tiny text. The fix: Give both choices equal weight. Checked by: human judgment.

![A buried cancel path: the defect on the left, the fix on the right](fixtures/catalog/UI-093.png)

### UI-094 Fake urgency

Invented stock warnings, viewer counts, and countdown timers pressure people instead of informing them. The fix: State real availability and real deadlines. Checked by: scripted interaction.

![Fake urgency: the defect on the left, the fix on the right](fixtures/catalog/UI-094.png)

### UI-095 Double negatives in opt-outs

"Uncheck to not stop receiving" takes three readings, and most people get it wrong. The fix: Phrase choices positively, and leave them unchecked. Checked by: human judgment.

![Double negatives in opt-outs: the defect on the left, the fix on the right](fixtures/catalog/UI-095.png)

### UI-096 A newsletter popup on arrival

The popup covers the article before the reader has seen a sentence of it. The fix: Offer the signup inline, after the content has earned it. Checked by: scripted interaction.

![A newsletter popup on arrival: the defect on the left, the fix on the right](fixtures/catalog/UI-096.png)

### UI-097 A disabled submit with no reason

The button is grayed out and nothing says what's missing. The fix: Keep it enabled and point to the missing field on submit, or list what's left. Checked by: rendered measurement.

![A disabled submit with no reason: the defect on the left, the fix on the right](fixtures/catalog/UI-097.png)

### UI-098 Key information in an autoplaying carousel

The one fact people need is on slide 4, and it rotates away before they can read it. The fix: Show the important things all at once. Checked by: scripted interaction.

![Key information in an autoplaying carousel: the defect on the left, the fix on the right](fixtures/catalog/UI-098.png)

### UI-099 Fees revealed at the last step

The listing says $29, and three steps later the total is $41.75. The fix: Show the all-in price from the start. Checked by: scripted interaction.

![Fees revealed at the last step: the defect on the left, the fix on the right](fixtures/catalog/UI-099.png)

### UI-100 Blocking paste in password fields

Blocking paste breaks password managers and pushes people toward short passwords they can type. Try pasting. The fix: Allow paste, and offer a way to show the password. Checked by: scripted interaction.

![Blocking paste in password fields: the defect on the left, the fix on the right](fixtures/catalog/UI-100.png)

## Modals and overlays

Layers that trap people, cover things, or throw away their work. The checks and pass conditions are in the [Modals and overlays card](plugins/loupe/skills/ui-rules/references/modals.md).

### UI-101 Scrolling a modal scrolls the page behind it

When the list hits its end, the scroll passes to the page behind. Scroll past the bottom of this list and the whole catalog moves. The fix: overscroll-behavior: contain keeps the scroll inside the dialog. Scroll this one past its end and nothing behind it moves. Checked by: scripted interaction.

![Scrolling a modal scrolls the page behind it: the defect on the left, the fix on the right](fixtures/catalog/UI-101.png)

### UI-102 A modal with no way out

No close button, no Cancel, and Escape does nothing, so the only exit is the button the business wants pressed. The fix: Every dialog gets a visible close button, a way to decline, and a working Escape key. Checked by: scripted interaction.

![A modal with no way out: the defect on the left, the fix on the right](fixtures/catalog/UI-102.png)

### UI-103 One stray click on the backdrop throws away a draft

Click the dark area outside the dialog. The half-written reply is gone with no warning. The fix: While a form holds unsaved input, a backdrop click keeps the dialog open and says why. Try it. Checked by: scripted interaction.

![One stray click on the backdrop throws away a draft: the defect on the left, the fix on the right](fixtures/catalog/UI-103.png)

### UI-104 Focus escapes the dialog

Pressing Tab walks out of the dialog into the page behind it, where keyboard users can't see what they're on. The fix: Open it with dialog.showModal(), which makes the page behind inert, so Tab cycles through the dialog's own controls. Checked by: scripted interaction.

![Focus escapes the dialog: the defect on the left, the fix on the right](fixtures/catalog/UI-104.png)

### UI-105 A dialog taller than the screen

The dialog is centered in a fixed overlay and can't scroll, so its top and its Save button sit off screen. The fix: Cap the dialog's height, scroll its body, and pin the header and actions. Checked by: rendered measurement.

![A dialog taller than the screen: the defect on the left, the fix on the right](fixtures/catalog/UI-105.png)

### UI-106 A toast parked on top of the Save button

The notification lands in the corner where the form's main action lives, and blocks it until it fades. The fix: Place toasts away from primary actions, and make them short-lived and dismissible. Checked by: scripted interaction.

![A toast parked on top of the Save button: the defect on the left, the fix on the right](fixtures/catalog/UI-106.png)

### UI-107 Two menus open at once

Opening one menu leaves the other open, so they stack and fight over the same space. The fix: Opening a menu closes any other, and clicking outside or pressing Escape closes it too. Checked by: scripted interaction.

![Two menus open at once: the defect on the left, the fix on the right](fixtures/catalog/UI-107.png)

### UI-108 A modal for a one-field edit

Renaming a file covers the whole screen and hides the list the person was working in. The fix: Edit in place: the row turns into a field, and Enter saves. Checked by: human judgment.

![A modal for a one-field edit: the defect on the left, the fix on the right](fixtures/catalog/UI-108.png)

### UI-109 A tooltip that vanishes on the way to its link

Hover the button, then try to click the link in the tooltip. It disappears as the pointer crosses the gap. The fix: The tooltip stays open while the pointer is over it, the gap is bridged, and it waits a moment before closing. Checked by: scripted interaction.

![A tooltip that vanishes on the way to its link: the defect on the left, the fix on the right](fixtures/catalog/UI-109.png)

### UI-110 Toasts that pile up

Each upload gets its own toast, and five of them bury the page. The fix: Group related events into one toast that updates as they arrive. Checked by: scripted interaction.

![Toasts that pile up: the defect on the left, the fix on the right](fixtures/catalog/UI-110.png)

## Accessibility

Interfaces that only work for people who see, point, and move like the designer. The checks and pass conditions are in the [Accessibility card](plugins/loupe/skills/ui-rules/references/a11y.md).

### UI-111 Icon buttons with no names

The buttons have no text and no label, so a screen reader announces "button" four times. The fix: Give each one an aria-label (and a tooltip for sighted users) that names the action. Checked by: accessibility engine.

![Icon buttons with no names: the defect on the left, the fix on the right](fixtures/catalog/UI-111.png)

### UI-112 A div pretending to be a button

Click the field and press Tab. The styled div never takes focus, and Enter or Space can't press it. The fix: A real button takes focus, is announced as a button, and works with Enter and Space. Checked by: rendered measurement.

![A div pretending to be a button: the defect on the left, the fix on the right](fixtures/catalog/UI-112.png)

### UI-113 Alt text that's just the filename

A screen reader user hears the filename instead of what the chart shows. The fix: Alt text says what the image shows and why it's there. Decorative images get alt="". Checked by: rendered measurement.

![Alt text that's just the filename: the defect on the left, the fix on the right](fixtures/catalog/UI-113.png)

### UI-114 Status changes no one hears

"Saved" appears on screen, but nothing tells assistive technology that anything changed. The fix: Put status text in a role="status" region, so screen readers announce it without moving focus. Checked by: scripted interaction.

![Status changes no one hears: the defect on the left, the fix on the right](fixtures/catalog/UI-114.png)

### UI-115 Motion that ignores reduced-motion settings

The banner bounces forever, even when the system asks for reduced motion. Constant motion can cause nausea and pulls attention from reading. The fix: Animate only under prefers-reduced-motion: no-preference, keep it subtle, and let it stop. This one pulses three times. Checked by: rendered measurement.

![Motion that ignores reduced-motion settings: the defect on the left, the fix on the right](fixtures/catalog/UI-115.png)

### UI-116 Heading levels picked for their size

Levels were chosen by font size, so the outline skips levels and doesn't match the page structure, and screen reader users can't navigate by it. The fix: Choose levels by structure, then style them however the design needs. Checked by: accessibility engine.

![Heading levels picked for their size: the defect on the left, the fix on the right](fixtures/catalog/UI-116.png)

### UI-117 "Click here" links

Screen reader users often jump from link to link, and out of context these links all say the same nothing. The fix: Make the link text say where it goes, so it reads correctly in a list of links. Checked by: rendered measurement.

!["Click here" links: the defect on the left, the fix on the right](fixtures/catalog/UI-117.png)

### UI-118 Tab order that zigzags

CSS moved the fields around, but Tab still follows the source order, so focus jumps across the layout. The fix: Match the source order to the visual order, and never use a positive tabindex. Checked by: scripted interaction.

![Tab order that zigzags: the defect on the left, the fix on the right](fixtures/catalog/UI-118.png)

### UI-119 A session timeout with no warning

The session ends with no warning, so slow typists and screen reader users lose what they wrote. The fix: Warn before the time runs out, let people extend it, and save drafts. Checked by: scripted interaction.

![A session timeout with no warning: the defect on the left, the fix on the right](fixtures/catalog/UI-119.png)

### UI-120 No way to skip the navigation

Keyboard users tab through every navigation link on every page before reaching the content. The fix: Make the first Tab stop a "Skip to main content" link that appears when it gets focus. Point it at the main element and give that element tabindex="-1", so the jump moves focus and not only the view. Checked by: scripted interaction.

![No way to skip the navigation: the defect on the left, the fix on the right](fixtures/catalog/UI-120.png)

### UI-266 A button whose spoken name isn't its label

The button reads “Send” but its aria-label is “Submit form”, so someone using voice control says “Click Send” and nothing happens. The fix: Start the accessible name with the visible text, word for word. Put any extra context after it, or drop the aria-label. Checked by: accessibility engine.

![A button whose spoken name isn't its label: the defect on the left, the fix on the right](fixtures/catalog/UI-266.png)

### UI-267 A page with no title or language

The tab shows a bare URL, and a screen reader reads the page in the wrong accent, because the document has no title and no lang. The fix: Give every page a title that names it, unique part first, and set lang on the html element. Checked by: accessibility engine.

![A page with no title or language: the defect on the left, the fix on the right](fixtures/catalog/UI-267.png)

## Touch and mobile

Desktop assumptions that fall apart on a phone. The checks and pass conditions are in the [Touch and mobile card](plugins/loupe/skills/ui-rules/references/touch.md).

### UI-121 Actions that only appear on hover

Edit and Delete show up when the pointer hovers a row. A phone has no hover, so on a phone those actions don't exist. The fix: Give every row a visible menu button, and reveal hover-only extras inside @media (hover: hover). Checked by: rendered measurement.

![Actions that only appear on hover: the defect on the left, the fix on the right](fixtures/catalog/UI-121.png)

### UI-122 The keyboard covers the field you're typing in

The on-screen keyboard slides over the focused field, so people type without seeing what they type. The fix: Let the layout resize with the keyboard (interactive-widget=resizes-content) or scroll the focused field into view. Checked by: human judgment.

![The keyboard covers the field you're typing in: the defect on the left, the fix on the right](fixtures/catalog/UI-122.png)

### UI-123 A 100vh section hides its button under the toolbar

100vh is the height with the browser's toolbars hidden, so on first load the bottom of the section, and its button, sit under them. The fix: Use 100dvh (or 100svh) so the section fits the space that's actually visible. Checked by: source pattern.

![A 100vh section hides its button under the toolbar: the defect on the left, the fix on the right](fixtures/catalog/UI-123.png)

### UI-124 The wrong keyboard for the field

A plain text field for a six-digit code brings up the full letter keyboard. The fix: inputmode="numeric" brings up the number pad, and autocomplete="one-time-code" offers the code from the text message. Checked by: rendered measurement.

![The wrong keyboard for the field: the defect on the left, the fix on the right](fixtures/catalog/UI-124.png)

### UI-125 Small input text makes the page zoom

Text under 16px in a field makes iOS Safari zoom in when it gets focus, and the page stays zoomed and cropped afterward. The fix: Give form fields at least 16px text, so focusing one never zooms the page. Checked by: rendered measurement.

![Small input text makes the page zoom: the defect on the left, the fix on the right](fixtures/catalog/UI-125.png)

### UI-126 Swipe as the only way to delete

Deleting a message means swiping left, and nothing on screen says so. The fix: Keep the swipe as a shortcut, and offer a visible way too, like a Select mode. Checked by: human judgment.

![Swipe as the only way to delete: the defect on the left, the fix on the right](fixtures/catalog/UI-126.png)

### UI-127 Tabs under the home indicator

The tab bar sits flush with the bottom edge, so the system's home indicator runs through the labels and steals taps. The fix: Set viewport-fit=cover and pad fixed bars with env(safe-area-inset-bottom). Checked by: source pattern.

![Tabs under the home indicator: the defect on the left, the fix on the right](fixtures/catalog/UI-127.png)

### UI-128 An embedded map that traps scrolling

Swiping up over the map pans the map instead of scrolling the page, and the map fills the screen. The fix: Make one-finger swipes scroll the page, and pan the map with two fingers or after a tap. Checked by: scripted interaction.

![An embedded map that traps scrolling: the defect on the left, the fix on the right](fixtures/catalog/UI-128.png)

### UI-129 Autocorrect mangles an email address

The email field is a plain text input, so the phone capitalizes the first letter and "corrects" the domain. The fix: type="email" with autocapitalize="none" and spellcheck="false" leaves the address alone. Checked by: rendered measurement.

![Autocorrect mangles an email address: the defect on the left, the fix on the right](fixtures/catalog/UI-129.png)

### UI-130 A full-screen "Get the app" wall

The page someone opened is hidden behind an app pitch, with the way to continue in tiny gray text. The fix: Use a slim, dismissible banner and show the page they asked for. Checked by: rendered measurement.

![A full-screen "Get the app" wall: the defect on the left, the fix on the right](fixtures/catalog/UI-130.png)

### UI-271 Information you need, shown only on hover

The order cutoff appears only in a tooltip on the delivery date. A phone has no hover, so there it can't be read at all. The fix: Put what people need on the page. For detail most people can skip, add a small info button that opens on tap, click and Enter. Checked by: human judgment.

![Information you need, shown only on hover: the defect on the left, the fix on the right](fixtures/catalog/UI-271.png)

## Internationalization

Text, names, and numbers that only work in one language or country. The checks and pass conditions are in the [Internationalization card](plugins/loupe/skills/ui-rules/references/i18n.md).

### UI-131 Tabs sized for English break in German

The tabs were sized for "Overview, Settings, Alerts". German labels run much longer, and they collide. The fix: Size tabs to their content and let the bar wrap or scroll. Test with long locales or pseudo-localized text. Checked by: rendered measurement.

![Tabs sized for English break in German: the defect on the left, the fix on the right](fixtures/catalog/UI-131.png)

### UI-132 Plurals built by gluing strings

Strings built as count plus "messages" are wrong for one, and many languages have more plural forms than English. The fix: Use Intl.PluralRules or your i18n library's plural syntax, and treat zero as its own case. Checked by: source pattern.

![Plurals built by gluing strings: the defect on the left, the fix on the right](fixtures/catalog/UI-132.png)

### UI-133 A right-to-left language in a left-to-right layout

The Arabic labels sit in a left-to-right layout, aligned to the wrong side, with chevrons pointing the wrong way. The fix: Set dir="rtl", use logical properties like margin-inline-start, and mirror directional icons. Checked by: source pattern.

![A right-to-left language in a left-to-right layout: the defect on the left, the fix on the right](fixtures/catalog/UI-133.png)

### UI-134 Forms that require a last name

Many people have one name, or names that don't split into first and last. This form turns them away. The fix: Use one full-name field, plus an optional field for what to call them. Checked by: rendered measurement.

![Forms that require a last name: the defect on the left, the fix on the right](fixtures/catalog/UI-134.png)

### UI-135 Currency formatted for the wrong country

On a German page, a comma marks decimals, so "€1,234.50" reads like a typo or a price of about one euro. The fix: Format money with Intl.NumberFormat for the reader's locale. Checked by: scripted interaction.

![Currency formatted for the wrong country: the defect on the left, the fix on the right](fixtures/catalog/UI-135.png)

### UI-136 Flags for languages

Flags stand for countries, not languages. Spanish isn't only Spain's, and a Portuguese speaker has to read English to find "Portuguese". The fix: List each language in its own name, with no flags. Checked by: source pattern.

![Flags for languages: the defect on the left, the fix on the right](fixtures/catalog/UI-136.png)

### UI-137 An address form that assumes the US

A UK address can't get past a required State field and a five-digit ZIP check. The fix: Ask for the country first, then show that country's fields and formats. Checked by: scripted interaction.

![An address form that assumes the US: the defect on the left, the fix on the right](fixtures/catalog/UI-137.png)

### UI-138 Text baked into an image

The banner's text is part of the picture, so it stays in English on the French site, can't be selected, and blurs when zoomed. The fix: Put the text in HTML over the image, so it can be translated, selected, and scaled. Checked by: human judgment.

![Text baked into an image: the defect on the left, the fix on the right](fixtures/catalog/UI-138.png)

### UI-139 Times with no time zone

A time with no zone leaves every attendee guessing whose 3:00 it is. The fix: Show times in the reader's zone and name it, with the organizer's time alongside. Checked by: scripted interaction.

![Times with no time zone: the defect on the left, the fix on the right](fixtures/catalog/UI-139.png)

### UI-140 Accented names sorted after Z

A plain sort compares character codes, so every accented name lands after Z. The fix: Sort with Intl.Collator (or localeCompare), so É sorts with E. Checked by: rendered measurement.

![Accented names sorted after Z: the defect on the left, the fix on the right](fixtures/catalog/UI-140.png)

### UI-269 Enter sends a half-typed message

Someone typing Japanese presses Enter to confirm a word, and the chat box sends the unfinished message, because the keydown handler treats every Enter as send. The fix: Return early from the Enter handler while event.isComposing is true, so the Enter that confirms a word only confirms it. Checked by: source pattern.

![Enter sends a half-typed message: the defect on the left, the fix on the right](fixtures/catalog/UI-269.png)

### UI-312 A clock scale that hides the change from pm to am

Bare hours on a 12-hour scale make a schedule hard to read, especially across noon or midnight. The fix: Name the starting period and mark each change on the scale. A 24-hour scale or explicit day boundary can also make the timing clear. Checked by: human judgment.

![A clock scale that hides the change from pm to am: the defect on the left, the fix on the right](fixtures/catalog/UI-312.png)

## Images and media

Pictures, video, and icons that crop, blur, blare, or clash. The checks and pass conditions are in the [Images and media card](plugins/loupe/skills/ui-rules/references/media.md).

### UI-141 Video that autoplays with sound

The video starts playing, with sound, as the page loads. It startles people and talks over screen readers. The fix: Wait for a click, or autoplay muted with captions and visible controls. Checked by: rendered measurement.

![Video that autoplays with sound: the defect on the left, the fix on the right](fixtures/catalog/UI-141.png)

### UI-142 A crop that cuts off the face

The image is anchored to its bottom edge, so the crop keeps the shirt and loses the face. The fix: Crop around a focal point (object-position, or a focus point stored per image), so the face stays in frame. Checked by: human judgment.

![A crop that cuts off the face: the defect on the left, the fix on the right](fixtures/catalog/UI-142.png)

### UI-143 Dark mode by inverting everything

A blanket filter: invert() turns the interface dark, and turns photos into negatives. The fix: Build dark mode from color tokens. Leave photos alone, or dim them slightly. Checked by: source pattern.

![Dark mode by inverting everything: the defect on the left, the fix on the right](fixtures/catalog/UI-143.png)

### UI-144 A thumbnail stretched into a hero

A small thumbnail stretched across a wide slot comes out soft and smeared. The fix: Serve sizes that match the slot with srcset and sizes, and keep a large original. Checked by: rendered measurement.

![A thumbnail stretched into a hero: the defect on the left, the fix on the right](fixtures/catalog/UI-144.png)

### UI-145 A broken image collapses the card

When the image fails to load, the browser shows a tiny icon and the alt text, and the card loses its shape. A video whose poster fails shows an empty box, often in another shape. The fix: Reserve the space with a width and height or an aspect ratio, and show a neutral placeholder when the image or poster fails. Checked by: scripted interaction.

![A broken image collapses the card: the defect on the left, the fix on the right](fixtures/catalog/UI-145.png)

### UI-146 Video with no captions

With no captions, the video tells deaf viewers nothing, and nothing to anyone watching with the sound off. The fix: Ship captions with every video that has speech, and make the CC control easy to find. Checked by: accessibility engine.

![Video with no captions: the defect on the left, the fix on the right](fixtures/catalog/UI-146.png)

### UI-147 Images of every shape in one grid

Each product photo keeps its own shape, so names and prices land at different heights. The fix: Give every tile the same aspect-ratio and fill it with object-fit: cover. Checked by: rendered measurement.

![Images of every shape in one grid: the defect on the left, the fix on the right](fixtures/catalog/UI-147.png)

### UI-148 Icons from three different sets

Hairline, filled, and heavy icons at different sizes sit side by side, and the toolbar looks assembled from parts. The fix: Use one icon set, at one stroke weight and one size. Checked by: human judgment.

![Icons from three different sets: the defect on the left, the fix on the right](fixtures/catalog/UI-148.png)

### UI-149 A hero image that fills the whole screen

The hero takes the entire first screen, so there's no sign of anything below it. The fix: Keep the hero short enough that the start of the content shows. Checked by: rendered measurement.

![A hero image that fills the whole screen: the defect on the left, the fix on the right](fixtures/catalog/UI-149.png)

### UI-150 A logo stuck in a white box

The logo is a JPEG with a white background, so it sits in a white rectangle on the dark footer. The fix: Use a transparent SVG logo, with a light version for dark backgrounds. Checked by: human judgment.

![A logo stuck in a white box: the defect on the left, the fix on the right](fixtures/catalog/UI-150.png)

## Microcopy

Words in the interface that confuse, blame, or say nothing. The checks and pass conditions are in the [Microcopy card](plugins/loupe/skills/ui-rules/references/copy.md).

### UI-151 Errors that blame the person

"You failed to enter a valid password" puts the fault on the person and doesn't help them fix it. The fix: Say what happened and what to do next, in a neutral voice. Checked by: human judgment.

![Errors that blame the person: the defect on the left, the fix on the right](fixtures/catalog/UI-151.png)

### UI-152 Settings written in internal jargon

The labels use the team's internal terms, so people can't tell what the switches do. The fix: Describe each setting by what it does for the person. Checked by: human judgment.

![Settings written in internal jargon: the defect on the left, the fix on the right](fixtures/catalog/UI-152.png)

### UI-153 Three words for one action

The menu says Remove, the dialog says Delete, and the toast says Archived, so no one knows what actually happened. The fix: Pick one term per action and use it everywhere. Checked by: human judgment.

![Three words for one action: the defect on the left, the fix on the right](fixtures/catalog/UI-153.png)

### UI-154 A button that doesn't say what happens

"Continue" on the last step of checkout doesn't say that pressing it spends money. The fix: Label the button with the outcome, including the amount. Checked by: rendered measurement.

![A button that doesn't say what happens: the defect on the left, the fix on the right](fixtures/catalog/UI-154.png)

### UI-155 Success messages that say nothing

"Operation completed successfully" doesn't say what happened, or to what. The fix: Name the thing and the result, and offer the next step. Checked by: scripted interaction.

![Success messages that say nothing: the defect on the left, the fix on the right](fixtures/catalog/UI-155.png)

### UI-156 Over-excited copy for a serious event

Exclamation marks and cheerleading on a password change read as unserious, and a security notice needs to be trusted. The fix: Keep a calm, plain tone, especially for security and money. Checked by: source pattern.

![Over-excited copy for a serious event: the defect on the left, the fix on the right](fixtures/catalog/UI-156.png)

### UI-157 A wall of text before a decision

The point is buried in the middle of a long paragraph under a title that says nothing, and the buttons are generic. The fix: Put the question in the title, the consequence in one line, and the outcomes on the buttons. Checked by: human judgment.

![A wall of text before a decision: the defect on the left, the fix on the right](fixtures/catalog/UI-157.png)

### UI-158 "Some items" when you know which

"Some items could not be imported" leaves people to find the failures themselves. The fix: Give the count, say which ones and why, and offer a way to fix them. Checked by: scripted interaction.

!["Some items" when you know which: the defect on the left, the fix on the right](fixtures/catalog/UI-158.png)

### UI-159 Template variables leaking into the page

Missing data shows up as raw placeholders, undefined, and NaN. The fix: Give every variable a fallback, and write the sentence so it still reads well without the value. Checked by: rendered measurement.

![Template variables leaking into the page: the defect on the left, the fix on the right](fixtures/catalog/UI-159.png)

### UI-160 Jokes in a payment failure

A cutesy message about a failed payment is no help to someone worried about money, and it doesn't say whether they were charged. The fix: Be calm and specific: what failed, whether they were charged, and what to try next. Checked by: human judgment.

![Jokes in a payment failure: the defect on the left, the fix on the right](fixtures/catalog/UI-160.png)

### UI-287 The same empty-state caption under every control

A row of blank fields with the same caption makes people scan each message for a difference. The setting names and values get lost. The fix: Explain the empty state once for the group. Give each control one legible value, keep zero distinct from unset, and let people edit it precisely. Checked by: rendered measurement.

![The same empty-state caption under every control: the defect on the left, the fix on the right](fixtures/catalog/UI-287.png)

### UI-288 A status repeats the button without showing the setting

“Track order unchanged” beside “Track order” leaves the sequence and the next action hidden. The fix: Show the current value or a clearly labeled draft and name the action. If the value is unknown, say what the user can do next without implying a live reading. Checked by: rendered measurement.

![A status repeats the button without showing the setting: the defect on the left, the fix on the right](fixtures/catalog/UI-288.png)

### UI-292 Middle dots in interface copy

A middle dot leaves readers to guess how two labels or values relate. The fix: Use sentences for status, explicit units for values and separate layout elements for independent facts. Checked by: rendered measurement.

![Middle dots in interface copy: the defect on the left, the fix on the right](fixtures/catalog/UI-292.png)

### UI-294 Contextual help looks like another command

A text button such as “Export help” competes with Export. A question mark alone leaves screen reader users guessing what it explains. The fix: Put a question mark next to the label it explains. Give the button a specific accessible name such as “How export works”. Show the same help by keyboard and touch. Keep support and documentation destinations in navigation. Checked by: rendered measurement.

![Contextual help looks like another command: the defect on the left, the fix on the right](fixtures/catalog/UI-294.png)

### UI-295 An action makes sense only after you try it

“Show all controls” could reveal advanced settings or show the same settings for more items. “Use this order” leaves people guessing when it takes effect. The fix: Name the scope and the consequence. For a view choice, show both alternatives together, such as “All tracks” and “Vocals only”. For a deferred change, say when it takes effect and show the pending result. Checked by: human judgment.

![An action makes sense only after you try it: the defect on the left, the fix on the right](fixtures/catalog/UI-295.png)

### UI-304 A readout that shows only a dash

“Last set: —” takes up room to say nothing, and people can't tell whether it means none, unknown or broken. The fix: Leave the readout out until it has a value, or say what is missing and how to get it. Checked by: rendered measurement.

![A readout that shows only a dash: the defect on the left, the fix on the right](fixtures/catalog/UI-304.png)

### UI-309 Labels shortened to abbreviations

“Exp”, “Lvl” and “Cfg” save a few pixels and leave people guessing. The fix: Write the whole word and make room for it. Drop a word that adds nothing. Checked by: human judgment.

![Labels shortened to abbreviations: the defect on the left, the fix on the right](fixtures/catalog/UI-309.png)

## Keyboard and focus

Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. The checks and pass conditions are in the [Keyboard and focus card](plugins/loupe/skills/ui-rules/references/focus.md).

### UI-169 A focus ring clipped by its container

The button sits flush inside a box with overflow: hidden, so the part of the focus ring outside the button is cut off. The fix: Leave room for the ring with padding inside the clipping box, or draw the ring inside the button with a negative outline-offset. Checked by: rendered measurement.

![A focus ring clipped by its container: the defect on the left, the fix on the right](fixtures/catalog/UI-169.png)

### UI-170 A closed drawer that still takes focus

Click Menu, then press Tab. Focus lands on an invisible Delete account button inside the collapsed drawer. The fix: Make the closed drawer inert (or hidden), so its controls leave the tab order until it opens. Checked by: scripted interaction.

![A closed drawer that still takes focus: the defect on the left, the fix on the right](fixtures/catalog/UI-170.png)

### UI-171 Closing a dialog drops focus on the floor

Open the panel with the keyboard, then close it. Focus falls back to the top of the page, and keyboard users have to tab all the way back. The fix: When a dialog closes, return focus to the control that opened it. Checked by: scripted interaction.

![Closing a dialog drops focus on the floor: the defect on the left, the fix on the right](fixtures/catalog/UI-171.png)

### UI-172 Applying a filter throws away focus

Press the filter with the keyboard. The list re-renders the whole toolbar, the focused button is replaced, and focus disappears. The fix: Update the results without replacing the control, so focus stays where the person left it. Checked by: scripted interaction.

![Applying a filter throws away focus: the defect on the left, the fix on the right](fixtures/catalog/UI-172.png)

### UI-173 A dialog opens but focus stays behind it

The dialog appears, but focus is still on the Delete button underneath, so the next Enter deletes something else. The fix: Move focus into the dialog when it opens: to its first field, or to its least destructive button. Checked by: scripted interaction.

![A dialog opens but focus stays behind it: the defect on the left, the fix on the right](fixtures/catalog/UI-173.png)

### UI-174 A sticky footer hides the focused field

Tabbing down the form moves focus under the sticky total bar, so you're typing into a field you can't see. The fix: Set scroll-padding-bottom to the footer's height, so the browser scrolls focused fields clear of it. Checked by: scripted interaction.

![A sticky footer hides the focused field: the defect on the left, the fix on the right](fixtures/catalog/UI-174.png)

### UI-175 A custom dropdown that ignores the arrow keys

The menu was built from divs and only listens for clicks, so the keys a keyboard user would try do nothing. The fix: Use a native select, or implement the listbox pattern: arrows move, Enter selects, Escape closes, and typing jumps to a match. Checked by: scripted interaction.

![A custom dropdown that ignores the arrow keys: the defect on the left, the fix on the right](fixtures/catalog/UI-175.png)

### UI-176 A button nested inside a link

The Archive button sits inside the row's link. Clicking it also follows the link, and screen readers merge both into one muddled control. The fix: Make the link and the button siblings. If the whole row should be clickable, stretch the link with a pseudo-element underneath the button. Checked by: rendered measurement.

![A button nested inside a link: the defect on the left, the fix on the right](fixtures/catalog/UI-176.png)

### UI-177 A disclosure that lies about its state

The panel is open, but the toggle still says aria-expanded=\"false\" and points aria-controls at an ID that no longer exists. The fix: Update aria-expanded every time the panel opens or closes, and point aria-controls at the real panel. Checked by: scripted interaction.

![A disclosure that lies about its state: the defect on the left, the fix on the right](fixtures/catalog/UI-177.png)

### UI-178 A label that isn't connected to its field

The label's for attribute points at an old ID. Click the label: nothing happens, and screen readers announce an unnamed field. The fix: Point for at the input's actual id (or wrap the input in the label). Clicking the label then focuses the field. Checked by: rendered measurement.

![A label that isn't connected to its field: the defect on the left, the fix on the right](fixtures/catalog/UI-178.png)

### UI-268 A visible button hidden from screen readers

The toolbar carries aria-hidden="true" but its buttons still take focus, so a screen reader user tabs onto a control that is announced as nothing. The fix: Take aria-hidden off anything that holds a focusable control. To hide a region for real, use hidden or inert, which also remove it from the tab order. Checked by: accessibility engine.

![A visible button hidden from screen readers: the defect on the left, the fix on the right](fixtures/catalog/UI-268.png)

### UI-270 A scrolling box the keyboard can't scroll

The code block scrolls sideways, but nothing in it takes focus, so a keyboard user can't reach it to scroll and never sees the end of the line. The fix: Put tabindex="0" on the scrolling element and give it a role and an accessible name, so it can be focused and scrolled with the arrow keys. Checked by: accessibility engine.

![A scrolling box the keyboard can't scroll: the defect on the left, the fix on the right](fixtures/catalog/UI-270.png)

## Form mechanics

Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. The checks and pass conditions are in the [Form mechanics card](plugins/loupe/skills/ui-rules/references/formmech.md).

### UI-179 A helper button that submits the form

A button inside a form defaults to type=\"submit\". Click “Formatting tips” and the half-written post is sent. The fix: Give every button that isn't the submit button type=\"button\". Checked by: scripted interaction.

![A helper button that submits the form: the defect on the left, the fix on the right](fixtures/catalog/UI-179.png)

### UI-180 Radio buttons with no question attached

The question is a plain paragraph, so a screen reader announces “Email, radio button” without ever saying what's being asked. The fix: Wrap the choices in a fieldset and put the question in its legend. Checked by: rendered measurement.

![Radio buttons with no question attached: the defect on the left, the fix on the right](fixtures/catalog/UI-180.png)

### UI-181 The wrong field marked invalid

The message is about the email, but the red border and aria-invalid landed on the name field above it. The fix: Mark the field the message is about, and connect the message to that field. Checked by: scripted interaction.

![The wrong field marked invalid: the defect on the left, the fix on the right](fixtures/catalog/UI-181.png)

### UI-182 An error message the field doesn't know about

The error is visible, but nothing ties it to the input, so a screen reader user hears “invalid” and never hears why. The fix: Give the message an id and reference it from the input's aria-describedby. Checked by: scripted interaction.

![An error message the field doesn't know about: the defect on the left, the fix on the right](fixtures/catalog/UI-182.png)

### UI-183 Autofill turned off for no reason

autocomplete=\"off\" on an email field means the browser won't offer the address it already knows, so everyone types it by hand. The fix: Leave autofill on and say what the field holds: autocomplete=\"email\", \"name\", \"street-address\", and so on. Checked by: source pattern.

![Autofill turned off for no reason: the defect on the left, the fix on the right](fixtures/catalog/UI-183.png)

### UI-184 A date picker that accepts a date in the past

Nothing stops a booking for last March, so the form accepts it and the mistake surfaces at the door. The fix: Set min and max on the input, grey out impossible days in the picker, and say why a date was refused. Checked by: scripted interaction.

![A date picker that accepts a date in the past: the defect on the left, the fix on the right](fixtures/catalog/UI-184.png)

### UI-185 A failed submit that clears the form

One field was wrong, and the page reloaded with every field empty, so the person has to type it all again. The fix: Keep every value after a failed submit, and mark only the field that needs fixing. Checked by: scripted interaction.

![A failed submit that clears the form: the defect on the left, the fix on the right](fixtures/catalog/UI-185.png)

### UI-186 A format hint that disappears as you type

The only instruction is the placeholder, so it vanishes with the first keystroke, right when you need to check it. The fix: Put the hint in visible text below the label, connected with aria-describedby. Checked by: rendered measurement.

![A format hint that disappears as you type: the defect on the left, the fix on the right](fixtures/catalog/UI-186.png)

### UI-187 A single choice with two answers selected

A custom segmented control lost track of its state, so Monthly and Annual both look selected and both report themselves as checked. The fix: Let one source of truth decide the selection, or use native radio buttons, which can't do this. Checked by: scripted interaction.

![A single choice with two answers selected: the defect on the left, the fix on the right](fixtures/catalog/UI-187.png)

### UI-188 “Required” in the label, but not in the code

The label says required, but the input has no required attribute and nothing checks it, so an empty form goes through. The fix: Add the required attribute (or validate on the server and client), so an empty field is caught and announced. Checked by: rendered measurement.

![“Required” in the label, but not in the code: the defect on the left, the fix on the right](fixtures/catalog/UI-188.png)

### UI-272 A required field marked wrong before you touch it

The form loads with the empty Email field already set to aria-invalid, so a screen reader says “invalid entry” before the person has typed anything. The fix: Keep aria-invalid="false" until the person has left the field or tried to submit, then set it to match the error shown. Checked by: scripted interaction.

![A required field marked wrong before you touch it: the defect on the left, the fix on the right](fixtures/catalog/UI-272.png)

### UI-273 A failed submit leaves focus on the button

The email is wrong, but focus stays on Create account. A keyboard or screen reader user hears nothing and has to hunt back up the form for the error. The fix: After a failed submit, move focus to the first invalid field, or to an error summary that links to each one. Checked by: scripted interaction.

![A failed submit leaves focus on the button: the defect on the left, the fix on the right](fixtures/catalog/UI-273.png)

## State and timing

Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. The checks and pass conditions are in the [State and timing card](plugins/loupe/skills/ui-rules/references/async.md).

### UI-189 An old search result overwrites the new one

Click the button to type “rep”. The request for “re” is slower and lands last, replacing the right results with stale ones. The fix: Tag each request and ignore any response that isn't for the latest query, or cancel the old request with an AbortController. Checked by: scripted interaction.

![An old search result overwrites the new one: the defect on the left, the fix on the right](fixtures/catalog/UI-189.png)

### UI-190 Saved, until the save fails

The screen says Saved the moment you click, then the request fails, and nothing takes the message back. The fix: Show Saving while the request runs. If it fails, replace the status with the failure, and keep the changes so the person can retry. Checked by: scripted interaction.

![Saved, until the save fails: the defect on the left, the fix on the right](fixtures/catalog/UI-190.png)

### UI-191 Undo brings back the wrong thing

Remove Invoices, then click Undo. The list gets a second Quarterly report, and Invoices stays gone. The fix: Undo restores the exact record that was removed, in its old position. Checked by: scripted interaction.

![Undo brings back the wrong thing: the defect on the left, the fix on the right](fixtures/catalog/UI-191.png)

### UI-192 Back throws away your edit without asking

Change the title, then click Back. The edit is silently gone. The fix: When there are unsaved changes, ask before leaving, and offer to keep editing. Checked by: scripted interaction.

![Back throws away your edit without asking: the defect on the left, the fix on the right](fixtures/catalog/UI-192.png)

### UI-193 A result count that doesn't follow the filter

Click Unpaid. The list narrows to one invoice, but the count still says 3 results. The fix: Compute the count from the same filtered data the list renders. Checked by: scripted interaction.

![A result count that doesn't follow the filter: the defect on the left, the fix on the right](fixtures/catalog/UI-193.png)

### UI-194 Progress past 100%

A retry counted some files twice, so the bar says 12 of 10 and overflows its track. The fix: Clamp progress to its range, count completed items rather than events, and say what's happening near the end. Checked by: scripted interaction.

![Progress past 100%: the defect on the left, the fix on the right](fixtures/catalog/UI-194.png)

### UI-195 An error that vanishes when you click anything

Click “Show comments”. The upload is still broken, but the error disappears because any click cleared it. The fix: Keep an error visible until the problem is fixed or the person dismisses it. Checked by: scripted interaction.

![An error that vanishes when you click anything: the defect on the left, the fix on the right](fixtures/catalog/UI-195.png)

### UI-196 Looks disabled, but still works

The button was greyed out with a class, not disabled. Click it and the half-finished report is published. The fix: Disable it for real, and say what's missing. Better still, keep it enabled and explain on click. Checked by: scripted interaction.

![Looks disabled, but still works: the defect on the left, the fix on the right](fixtures/catalog/UI-196.png)

### UI-197 A spinner that outlives the request

The request failed two minutes ago, but nobody handled the error, so the spinner turns forever. The fix: Handle failure and timeout as states of their own, with a message and a retry. Checked by: scripted interaction.

![A spinner that outlives the request: the defect on the left, the fix on the right](fixtures/catalog/UI-197.png)

### UI-198 The list ignores the edit you just made

The toast confirms the rename, but the list still shows the old name until you refresh. The fix: Update the list from the save response (or refetch it), and briefly highlight the changed row. Checked by: scripted interaction.

![The list ignores the edit you just made: the defect on the left, the fix on the right](fixtures/catalog/UI-198.png)

## Data integrity

Numbers that are formatted, sorted, or masked into something untrue. The checks and pass conditions are in the [Data integrity card](plugins/loupe/skills/ui-rules/references/values.md).

### UI-199 A real zero shown as missing

The code treats 0 as falsy, so “no failed payments” renders as a dash, which reads as “unknown”. The fix: Check for null or undefined, not falsiness. A zero is a value; show it. Checked by: scripted interaction.

![A real zero shown as missing: the defect on the left, the fix on the right](fixtures/catalog/UI-199.png)

### UI-200 Numbers sorted like words

Click Sort. The numbers are compared as strings, so 100 lands before 25 and 9 lands last. The fix: Sort on the numeric value, or use Intl.Collator with numeric: true for labels that contain numbers. Checked by: scripted interaction.

![Numbers sorted like words: the defect on the left, the fix on the right](fixtures/catalog/UI-200.png)

### UI-201 A sort arrow that points the wrong way

The header says ascending, but the rows run from largest to smallest. The fix: Set the arrow and aria-sort from the same state that sorted the rows. Checked by: scripted interaction.

![A sort arrow that points the wrong way: the defect on the left, the fix on the right](fixtures/catalog/UI-201.png)

### UI-202 A masked number that shows every digit

The account number is masked on the card, but the receipt line below prints all sixteen digits. The fix: Mask on the server, so the full number never reaches the page, and use the same mask everywhere. Checked by: scripted interaction.

![A masked number that shows every digit: the defect on the left, the fix on the right](fixtures/catalog/UI-202.png)

### UI-203 A percentage with no base

“Up 200%” sounds like a surge. It was 3 sign-ups going to 9. The fix: Show the counts next to the percentage whenever the base is small or matters. Checked by: human judgment.

![A percentage with no base: the defect on the left, the fix on the right](fixtures/catalog/UI-203.png)

### UI-204 A negative amount that lost its sign

The refund shows as $25.00 in red. Without color, or with a screen reader, it reads as a charge. The fix: Keep the minus sign (−$25.00) or say “refund”. Color can reinforce the sign, not replace it. Checked by: scripted interaction.

![A negative amount that lost its sign: the defect on the left, the fix on the right](fixtures/catalog/UI-204.png)

### UI-205 Decimal hours shown as a clock time

1.5 hours was formatted by gluing the decimal onto a colon, so the timesheet says 1:50 for an hour and a half. The fix: Convert to hours and minutes before formatting, and label the units: 1 h 30 min. Checked by: scripted interaction.

![Decimal hours shown as a clock time: the defect on the left, the fix on the right](fixtures/catalog/UI-205.png)

### UI-206 An amount split from its unit

In a narrow card, the line breaks between 120 and “minutes”, so the number and its unit end up on different lines. The fix: Join the number and unit with a non-breaking space, or wrap the pair in white-space: nowrap. Checked by: rendered measurement.

![An amount split from its unit: the defect on the left, the fix on the right](fixtures/catalog/UI-206.png)

### UI-207 Bold cells pretending to be headers

The headers are ordinary cells in bold, so a screen reader can't tell which column or row a number belongs to. The fix: Use th with scope=\"col\" for column headers and scope=\"row\" for row headers. Checked by: rendered measurement.

![Bold cells pretending to be headers: the defect on the left, the fix on the right](fixtures/catalog/UI-207.png)

### UI-208 Column headers that don't line up with their values

The numbers are right-aligned, but their header is left-aligned, so the label floats over the wrong part of the column. The fix: Align each header the same way as the values beneath it. Checked by: rendered measurement.

![Column headers that don't line up with their values: the defect on the left, the fix on the right](fixtures/catalog/UI-208.png)

## Zoom and display settings

Layouts that break when people zoom, enlarge text, or turn on high contrast. The checks and pass conditions are in the [Zoom and display settings card](plugins/loupe/skills/ui-rules/references/display.md).

### UI-214 A fixed-height header at 200% zoom

The header has a fixed pixel height. Zoomed to 200%, the text grows, the header doesn't, and the navigation spills under the page content. The fix: Size bars with padding and min-height, never a fixed height, and check the page at 200% zoom. Checked by: rendered measurement.

![A fixed-height header at 200% zoom: the defect on the left, the fix on the right](fixtures/catalog/UI-214.png)

### UI-215 Font sizes that ignore the reader's setting

Text is sized in px, so someone who set a larger default font in their browser still gets 12px text. The fix: Size text in rem, so it scales from the reader's chosen base size. Checked by: source pattern.

![Font sizes that ignore the reader's setting: the defect on the left, the fix on the right](fixtures/catalog/UI-215.png)

### UI-216 Pinch zoom turned off

The viewport tag sets user-scalable=no and maximum-scale=1, so people who need to zoom in on a phone can't. The fix: Leave zoom alone: width=device-width, initial-scale=1 is all the viewport tag needs. Checked by: accessibility engine.

![Pinch zoom turned off: the defect on the left, the fix on the right](fixtures/catalog/UI-216.png)

### UI-217 Custom checkboxes vanish in high-contrast mode

The checkmark is a background image on a styled span. Windows high-contrast mode overrides colors, so the mark can vanish and checked and unchecked look the same. The fix: Style a real input with accent-color or appearance, or draw the mark with a border or an SVG that uses currentColor. Checked by: scripted interaction.

![Custom checkboxes vanish in high-contrast mode: the defect on the left, the fix on the right](fixtures/catalog/UI-217.png)

### UI-218 A focus ring made of box-shadow

Focus is drawn with box-shadow alone. High-contrast mode drops box-shadows, so keyboard users lose the focus indicator entirely. The fix: Keep an outline (it can be transparent in normal mode, outline: 2px solid transparent), so forced colors can paint it. Checked by: scripted interaction.

![A focus ring made of box-shadow: the defect on the left, the fix on the right](fixtures/catalog/UI-218.png)

### UI-219 Buttons that clip when text spacing increases

Readers with dyslexia often widen letter and word spacing. The button's fixed width and nowrap label cut the text off. The fix: Let controls grow with their content, and test with the WCAG text-spacing values: 1.5 line height, 2x paragraph spacing, 0.12em letter spacing, 0.16em word spacing. Checked by: rendered measurement.

![Buttons that clip when text spacing increases: the defect on the left, the fix on the right](fixtures/catalog/UI-219.png)

### UI-220 “Please rotate your device”

The app refuses to work in landscape, which locks out anyone whose tablet is mounted on a wheelchair or a stand. The fix: Support both orientations; reflow the layout instead of blocking it. Checked by: rendered measurement.

![“Please rotate your device”: the defect on the left, the fix on the right](fixtures/catalog/UI-220.png)

### UI-221 A page that scrolls in two directions at 320px

A wide table sets the page's minimum width, so on a narrow screen or at 400% zoom people scroll sideways for every line of text. The fix: Let text reflow to the viewport, and give wide tables their own horizontal scroll container. Checked by: rendered measurement.

![A page that scrolls in two directions at 320px: the defect on the left, the fix on the right](fixtures/catalog/UI-221.png)

### UI-222 Native controls stay light in a dark theme

The page is dark, but it never declares color-scheme, so scrollbars, selects, and date pickers render in their light default. The fix: Declare color-scheme: light dark (or the meta tag), so the browser draws native controls to match. Checked by: rendered measurement.

![Native controls stay light in a dark theme: the defect on the left, the fix on the right](fixtures/catalog/UI-222.png)

### UI-223 Text-only zoom clips fixed-height rows

Rows have a fixed height in px. Enlarge the text alone (Firefox, Safari, or the OS text size) and descenders and second lines are cut off. The fix: Use padding and min-height, and let rows grow with their text. Checked by: rendered measurement.

![Text-only zoom clips fixed-height rows: the defect on the left, the fix on the right](fixtures/catalog/UI-223.png)

### UI-265 Content that never appears with reduced motion

The card starts at opacity: 0 and fades in. With reduced motion on, the fade is switched off and the card stays invisible. The fix: Make the visible state the default, and add the entry animation only inside prefers-reduced-motion: no-preference. Checked by: rendered measurement.

![Content that never appears with reduced motion: the defect on the left, the fix on the right](fixtures/catalog/UI-265.png)

### UI-298 A short window cuts off the controls at the bottom

The page stops shrinking at a minimum height and the frame around it clips the rest. On a phone held sideways, or a laptop at 200% zoom, the message box and its Send button are below the edge and nothing scrolls to them. The fix: Let the content shrink to the frame, with one list inside that scrolls. Where it has a minimum height, give the frame `overflow: auto` in windows shorter than that. Checked by: rendered measurement.

![A short window cuts off the controls at the bottom: the defect on the left, the fix on the right](fixtures/catalog/UI-298.png)

## Layers and scrolling

Stacking, sticking, and scrolling that behave differently from what anyone intended. The checks and pass conditions are in the [Layers and scrolling card](plugins/loupe/skills/ui-rules/references/layers.md).

### UI-224 A dropdown trapped under the sticky header

The menu sits in a stacking context with a lower z-index than the header, so no z-index on the menu itself can lift it above. The fix: Render menus in a top layer (the popover attribute, or a portal at the end of the body), or fix the z-index scale at the stacking-context level. Checked by: scripted interaction.

![A dropdown trapped under the sticky header: the defect on the left, the fix on the right](fixtures/catalog/UI-224.png)

### UI-225 A transform breaks position: fixed

The chat button is position: fixed, but a parent has a transform, which makes the parent its containing block. The button scrolls away with the content. The fix: Keep fixed elements outside transformed ancestors (render them at the root), or move the transform to a sibling. Checked by: rendered measurement.

![A transform breaks position: fixed: the defect on the left, the fix on the right](fixtures/catalog/UI-225.png)

### UI-226 A scrollbar that shoves the layout sideways

When the list grows long enough to scroll, the scrollbar appears and narrows the content, so everything jumps left by its width. The fix: Reserve the space up front with scrollbar-gutter: stable. Checked by: rendered measurement.

![A scrollbar that shoves the layout sideways: the defect on the left, the fix on the right](fixtures/catalog/UI-226.png)

### UI-227 A sticky header that stopped sticking

position: sticky silently fails because an ancestor has overflow: hidden, which becomes the element's scroll container. The fix: Remove overflow: hidden from the ancestors (overflow: clip clips without creating a scroll container). Checked by: rendered measurement.

![A sticky header that stopped sticking: the defect on the left, the fix on the right](fixtures/catalog/UI-227.png)

### UI-228 Opening a modal makes the page jump

Locking scroll with overflow: hidden on the body removes the scrollbar, so the whole page shifts right by its width behind the dialog. The fix: Use scrollbar-gutter: stable on the root, or pad the body by the scrollbar's width while it's locked. Checked by: scripted interaction.

![Opening a modal makes the page jump: the defect on the left, the fix on the right](fixtures/catalog/UI-228.png)

### UI-229 Scroll hijacking

A script replaces native scrolling with its own animation, so one flick of the wheel jumps a full section and the trackpad feels like it's fighting back. The fix: Leave scrolling native. Use CSS scroll-snap lightly if sections must align, and never on long content. Checked by: source pattern.

![Scroll hijacking: the defect on the left, the fix on the right](fixtures/catalog/UI-229.png)

### UI-230 A sideways scroller with no sign it scrolls

The scrollbar is hidden and the last visible card ends exactly at the edge, so nothing suggests there are more cards to the right. The fix: Let the next card peek past the edge, add a fade, or show arrows and a scrollbar. Checked by: human judgment.

![A sideways scroller with no sign it scrolls: the defect on the left, the fix on the right](fixtures/catalog/UI-230.png)

### UI-231 Back loses your place in the list

Open item 48, press Back, and the list reloads at the top, so the person scrolls all the way down again. The fix: Keep list state in the URL or history state, and restore the scroll position on return. Checked by: scripted interaction.

![Back loses your place in the list: the defect on the left, the fix on the right](fixtures/catalog/UI-231.png)

### UI-232 A tooltip that slides behind the next card

The card fades in with opacity, which creates a stacking context while the value is below 1, so its tooltip can't rise above the card next to it. The fix: Render tooltips in the top layer, or keep stacking-context properties (opacity, transform, filter) off the tooltip's ancestors. Checked by: scripted interaction.

![A tooltip that slides behind the next card: the defect on the left, the fix on the right](fixtures/catalog/UI-232.png)

### UI-233 A scroll area inside a scroll area

The panel scrolls, and so does the page, and so does the code block inside the panel, so the wheel moves whichever one the pointer happens to be over. The fix: Give the page one main scroll. Let inner regions grow instead, and scroll only content that truly can't fit, like a wide table. Checked by: rendered measurement.

![A scroll area inside a scroll area: the defect on the left, the fix on the right](fixtures/catalog/UI-233.png)

### UI-297 A clipped region that scrolled and can't be scrolled back

`overflow: hidden` removes the scrollbar, not the scrolling. A script or a focus change that brings a row into view also moves the frame around it, and the page title ends up half hidden under the top bar. The fix: Remove the spacer or margin that overflows the frame, so there is nothing to scroll. `overflow: clip` also stops a script from moving it, but it cuts off whatever doesn't fit, so keep `overflow: auto` for windows too short to hold the content (UI-298). Checked by: rendered measurement.

![A clipped region that scrolled and can't be scrolled back: the defect on the left, the fix on the right](fixtures/catalog/UI-297.png)

## Rich inputs

Uploads, pickers, and specialty fields that make simple input slow or impossible. The checks and pass conditions are in the [Rich inputs card](plugins/loupe/skills/ui-rules/references/rich.md).

### UI-234 An upload with no progress

A 400 MB video upload shows a spinner and nothing else, so after a minute nobody knows whether it's working or stuck. The fix: Show bytes sent, a percentage or time remaining, and a way to cancel. Checked by: scripted interaction.

![An upload with no progress: the defect on the left, the fix on the right](fixtures/catalog/UI-234.png)

### UI-235 A size limit revealed after the upload

The 25 MB limit is checked on the server, so the person waits for the whole file to upload before learning it was too big. The fix: State the limit next to the control and check the file size in the browser before sending anything. Checked by: scripted interaction.

![A size limit revealed after the upload: the defect on the left, the fix on the right](fixtures/catalog/UI-235.png)

### UI-236 Reordering that only works by dragging

The list can only be reordered by dragging, which rules out keyboard users and many people with tremors or switch devices. The fix: Add move up and move down buttons (or a menu), and announce the new position. Checked by: scripted interaction.

![Reordering that only works by dragging: the defect on the left, the fix on the right](fixtures/catalog/UI-236.png)

### UI-237 A multi-select that hides what's selected

Once closed, the control says “3 selected”, so checking which three means opening it and scrolling. The fix: Show the selections as removable chips beside or below the control. Checked by: scripted interaction.

![A multi-select that hides what's selected: the defect on the left, the fix on the right](fixtures/catalog/UI-237.png)

### UI-238 A date range that ends before it starts

Nothing stops an end date earlier than the start date, so the report runs on an empty range and comes back blank. The fix: Constrain the end picker to dates after the start, and swap or flag inverted ranges. Checked by: scripted interaction.

![A date range that ends before it starts: the defect on the left, the fix on the right](fixtures/catalog/UI-238.png)

### UI-239 A slider for an exact number

Setting a budget of exactly $350 with a slider means nudging pixels, and many slider widgets skip values entirely. The fix: Pair the slider with a number field, or use the field alone when the value must be precise. Checked by: human judgment.

![A slider for an exact number: the defect on the left, the fix on the right](fixtures/catalog/UI-239.png)

### UI-240 Scrolling the page changes a number field

With a number input focused, the scroll wheel changes its value instead of scrolling, so a quantity of 2 quietly becomes 7. The fix: Use type=\"text\" with inputmode=\"numeric\" for values that aren't amounts to nudge, or blur the field on wheel. Checked by: scripted interaction.

![Scrolling the page changes a number field: the defect on the left, the fix on the right](fixtures/catalog/UI-240.png)

### UI-241 A character limit you discover by hitting it

The bio has a 160-character limit, but the counter appears only once you've gone over, after the person has written their best line. The fix: Show the limit up front and count down as people type, with a polite live region near the end. Checked by: scripted interaction.

![A character limit you discover by hitting it: the defect on the left, the fix on the right](fixtures/catalog/UI-241.png)

### UI-242 One-time code boxes that break paste

Paste the code 482913 into the first box below. Only the 4 lands, because each box holds one character. The fix: Use one input with autocomplete=\"one-time-code\" and inputmode=\"numeric\". Style it to look spaced if you like. Checked by: scripted interaction.

![One-time code boxes that break paste: the defect on the left, the fix on the right](fixtures/catalog/UI-242.png)

### UI-243 A time picker with every minute in it

The time dropdown lists all 1,440 minutes of the day, so picking 2:30 PM means scrolling through 870 options. The fix: Let people type the time, and offer common choices in sensible steps. Checked by: rendered measurement.

![A time picker with every minute in it: the defect on the left, the fix on the right](fixtures/catalog/UI-243.png)

### UI-305 A color field that shows no color

Nobody can read “oklch(0.62 0.19 259)” as a blue, and a picker kept somewhere else looks like a second setting. The fix: Put a swatch of the value inside the field and open the picker from it. Keep the text as it was typed. Checked by: rendered measurement.

![A color field that shows no color: the defect on the left, the fix on the right](fixtures/catalog/UI-305.png)

### UI-308 A level you can only type

A volume or an opacity is set by feel, and a bare number field makes people type a guess, look, and type again. The fix: Put a slider or knob beside the number field and keep the two in step. Keep the field for an exact value (UI-239). Checked by: rendered measurement.

![A level you can only type: the defect on the left, the fix on the right](fixtures/catalog/UI-308.png)

## Search and lists

Finding, filtering, and acting on many items at once. The checks and pass conditions are in the [Search and lists card](plugins/loupe/skills/ui-rules/references/search.md).

### UI-244 A no-results page with nowhere to go

“No results for invioce” and nothing else: no spelling suggestion, no way to loosen the filters. The fix: Suggest a correction, show which filters are narrowing the results, and offer to clear them. Checked by: scripted interaction.

![A no-results page with nowhere to go: the defect on the left, the fix on the right](fixtures/catalog/UI-244.png)

### UI-245 Filters that vanish when you press Back

The filters live only in memory, so opening a result and coming back resets them, and the filtered view can't be shared. The fix: Keep filters, sort, and page in the URL query string. Checked by: scripted interaction.

![Filters that vanish when you press Back: the defect on the left, the fix on the right](fixtures/catalog/UI-245.png)

### UI-246 Bulk actions with no count

Delete sits above the table, but nothing says how many rows are selected, including rows on other pages. The fix: Show a selection bar with the count, the action, and a way to clear the selection. Checked by: scripted interaction.

![Bulk actions with no count: the defect on the left, the fix on the right](fixtures/catalog/UI-246.png)

### UI-247 “Select all” that doesn't say how much is all

The header checkbox selects the 25 rows on this page, but people assume it means all 1,240, then act on the wrong set. The fix: After selecting a page, say so and offer to extend the selection to every matching row. Checked by: scripted interaction.

![“Select all” that doesn't say how much is all: the defect on the left, the fix on the right](fixtures/catalog/UI-247.png)

### UI-248 Search that needs exact spelling

Search matches whole strings exactly, so “acme inc” misses “Acme, Inc.” and a single typo returns nothing. The fix: Normalize case, punctuation, and accents, match on words, and tolerate small typos. Checked by: scripted interaction.

![Search that needs exact spelling: the defect on the left, the fix on the right](fixtures/catalog/UI-248.png)

### UI-249 Results with no hint of why they matched

The result list shows titles only, so it's unclear why “Q3 roadmap” matched a search for “pricing”. The fix: Show a snippet with the matched words highlighted. Checked by: scripted interaction.

![Results with no hint of why they matched: the defect on the left, the fix on the right](fixtures/catalog/UI-249.png)

### UI-250 New items push the list while you read

Live updates insert new posts at the top, so the post you were reading slides down out of view. The fix: Hold new items behind a “3 new posts” button, and insert them only when the person asks. Checked by: scripted interaction.

![New items push the list while you read: the defect on the left, the fix on the right](fixtures/catalog/UI-250.png)

### UI-251 Load more sends you back to the top

“Load more” re-renders the list and resets the scroll, so the person loses the spot they were at. The fix: Append new items below the current ones, keep the scroll position, and move focus to the first new item. Checked by: scripted interaction.

![Load more sends you back to the top: the defect on the left, the fix on the right](fixtures/catalog/UI-251.png)

### UI-252 Editing a row resets the sort

Rename one row and the table refetches with the default sort and page, so the person loses their place. The fix: Update the edited row in place and keep sort, filters, and page as they were. Checked by: scripted interaction.

![Editing a row resets the sort: the defect on the left, the fix on the right](fixtures/catalog/UI-252.png)

### UI-253 Autocomplete steals the Enter key

Type “rep” and press Enter. The search runs for the first suggestion instead of what you typed. The fix: Run the typed query on Enter unless the person has moved to a suggestion with the arrow keys. Checked by: scripted interaction.

![Autocomplete steals the Enter key: the defect on the left, the fix on the right](fixtures/catalog/UI-253.png)

## Prompts and notifications

Interruptions that ask at the wrong time, nag, or never go away. The checks and pass conditions are in the [Prompts and notifications card](plugins/loupe/skills/ui-rules/references/prompts.md).

### UI-254 A permission prompt on page load

The site asks for notifications and location the instant it opens, before anyone knows why it wants them, so most people click Block forever. The fix: Ask in context, after the person does something that needs the permission, and explain the benefit first. Checked by: scripted interaction.

![A permission prompt on page load: the defect on the left, the fix on the right](fixtures/catalog/UI-254.png)

### UI-255 A badge that never clears

The bell shows 9+ even after every notification has been read, so the badge stops meaning anything. The fix: Clear the count when items are read, and show the real number up to a sensible cap. Checked by: scripted interaction.

![A badge that never clears: the defect on the left, the fix on the right](fixtures/catalog/UI-255.png)

### UI-256 Unsubscribing requires signing in

The unsubscribe link leads to a login page, then a settings maze, which is also against the law in many countries. The fix: Make unsubscribe one click from the email, with no sign-in, and confirm it on the page. Checked by: scripted interaction.

![Unsubscribing requires signing in: the defect on the left, the fix on the right](fixtures/catalog/UI-256.png)

### UI-257 Asking again right after “No”

Decline the newsletter and the same prompt returns on the next page, and the next, until the person gives in or leaves. The fix: Remember the answer, and if you must ask again, wait weeks, not page views. Checked by: scripted interaction.

![Asking again right after “No”: the defect on the left, the fix on the right](fixtures/catalog/UI-257.png)

### UI-258 An error that needs action, in a toast

“Payment method expired” flashes for four seconds in a toast and disappears, along with the only link to fix it. The fix: Keep errors that need action on the page until resolved; save toasts for confirmations that need nothing. Checked by: scripted interaction.

![An error that needs action, in a toast: the defect on the left, the fix on the right](fixtures/catalog/UI-258.png)

### UI-259 A browser alert() for a routine message

A native alert box freezes the page, can't be styled or extended, and pulls people out of what they were doing just to say “Saved”. The fix: Use an inline status or a toast for routine news; use a real dialog element when a decision is needed. Checked by: source pattern.

![A browser alert() for a routine message: the defect on the left, the fix on the right](fixtures/catalog/UI-259.png)

### UI-260 Notification settings that are all or nothing

One switch turns every notification on or off, so muting marketing also mutes password resets and payment failures. The fix: Split notifications by type and channel, and keep security messages always on. Checked by: scripted interaction.

![Notification settings that are all or nothing: the defect on the left, the fix on the right](fixtures/catalog/UI-260.png)

### UI-261 A rating prompt in the middle of a task

The “Enjoying the app?” prompt interrupts checkout, the worst moment to ask and a likely way to lose the sale. The fix: Ask after a success, like a delivered order, and never during a task. Checked by: scripted interaction.

![A rating prompt in the middle of a task: the defect on the left, the fix on the right](fixtures/catalog/UI-261.png)

### UI-262 “Leave site?” on a page with nothing to lose

A beforeunload handler is attached to every page, so closing a read-only report triggers a scary warning about unsaved changes. The fix: Attach the warning only while a form holds unsaved edits, and remove it after saving. Checked by: scripted interaction.

![“Leave site?” on a page with nothing to lose: the defect on the left, the fix on the right](fixtures/catalog/UI-262.png)

### UI-263 A cookie banner where rejecting is harder

“Accept all” is one bright button; rejecting takes a second screen of toggles, which regulators treat as not a real choice. The fix: Give Reject all the same prominence and the same number of clicks as Accept all. Checked by: scripted interaction.

![A cookie banner where rejecting is harder: the defect on the left, the fix on the right](fixtures/catalog/UI-263.png)
