# Overflow and clipping

Content that escapes, gets cut off, or pushes its neighbors around. Each rule names the defect, the fix, and one check with its pass condition.

### UI-001 Long strings break out of their container

- **Why it fails**: An unbroken email address has no place to wrap, so it spills past the card edge.
- **Fix**: overflow-wrap: anywhere lets long tokens break inside the box.
- **Check** (Rendered measurement): At 320px and 375px viewports, fill every card and table cell with a 40-character unbroken string (an email address or URL) and read scrollWidth and clientWidth for each container. Also read document.documentElement.scrollWidth. Leave out containers inside visually hidden text, such as a table's header row kept for screen readers.
- **Passes when**: scrollWidth <= clientWidth + 1 for every card and table cell, and document.documentElement.scrollWidth <= window.innerWidth, at 320px and 375px (1px absorbs sub-pixel rounding).
- **Also**: stylelint: declaration-property-value-disallowed-list (flag overflow-wrap: normal on text containers)

### UI-002 Fixed-width buttons clip their labels

- **Why it fails**: A hard-coded width fits the label in the mockup and nothing else: longer copy, translations, or bigger text.
- **Fix**: Size buttons with padding and let the label set the width.
- **Check** (Rendered measurement): Check short labels beside icons in navigation and toolbars for unintended wrapping at the original size and at 200% text size. Measure the visible words together, including labels split across spans. Set a 30-character label on each button and set the root font size to 200% (WCAG 1.4.4 Resize Text). For each button, compare the label text range rect with the button rect and its scrollWidth with its clientWidth. The label is the button's visible text: leave out visually hidden words. Wait a frame after the text grows, so a list that restacks from a resize observer has settled.
- **Passes when**: For every button, scrollWidth <= clientWidth + 1 and the label's Range.getBoundingClientRect() lies fully inside the button's getBoundingClientRect() at 200% text size.
- **Also**: stylelint: declaration-property-value-disallowed-list (ban fixed px width on button selectors)

### UI-003 Hard clipping hides the part that matters

- **Why it fails**: overflow: hidden alone cuts text mid-letter, and here it hides the only part that tells the files apart.
- **Fix**: Truncate in the middle with an ellipsis so the distinguishing end stays visible, and keep the full name in a tooltip.
- **Check** (Rendered measurement): Seed a list with filenames that share a long prefix and differ only in their final characters (including the extension). For every element where scrollWidth > clientWidth, measure the Range rect of the differing suffix against the element's rect, and check a full-text fallback exists. For a closed native select, measure the selected option and its insets in an unconstrained copy. The field’s scroll width can hide clipping.
- **Passes when**: For every truncated element, the differing suffix's Range rect lies fully inside the element's rect (so the tail is not the clipped part), and the full text is exposed via a title attribute or equivalent accessible name.

### UI-004 A fixed height slices through a line

- **Why it fails**: The card height isn't a multiple of the line height, so the third line is cut in half.
- **Fix**: Clamp to whole lines and give people a way to read the rest.
- **Check** (Rendered measurement): Set the root font size to 200% (WCAG 1.4.4) and, for every text container with a non-auto computed height and overflow other than visible, compare scrollHeight with clientHeight. For line-clamped containers, check clientHeight is a whole multiple of the computed line height. Count a line once, even when a link around its words adds a second box.
- **Passes when**: scrollHeight <= clientHeight + 1 for every non-clamped text container, and for clamped containers |clientHeight - N * lineHeight| <= 1px where N is the clamp count.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag fixed height on text containers)

### UI-005 A 100vw element makes the page scroll sideways

- **Why it fails**: 100vw counts the scrollbar and ignores the parent's padding, so the banner pokes past the page and a horizontal scrollbar appears.
- **Fix**: width: 100% (or no width at all) respects the container.
- **Check** (Rendered measurement): Load each page at a 375px viewport and compare document.documentElement.scrollWidth with window.innerWidth. As a pre-filter, grep stylesheets for the literal 100vw used as a width.
- **Passes when**: document.documentElement.scrollWidth <= window.innerWidth at 375px (and 320px), with no horizontal scrollbar.
- **Also**: stylelint: declaration-property-value-disallowed-list ({"width": ["/100vw/"]})

### UI-006 Menus clipped by their container

- **Why it fails**: The card's overflow: hidden cuts the open menu off at the card's edge.
- **Fix**: Render menus in the top layer (a popover or a dialog) so no ancestor can clip them.
- **Check** (Scripted interaction): Open the menu from the last row of a scroll container and from an overflow: hidden card, then sample the menu's four corners (inset 1px) and center with document.elementFromPoint. Also compare the menu's bounding box with the viewport.
- **Passes when**: Every sampled point resolves to the menu or one of its descendants, and the menu's getBoundingClientRect() lies inside 0..innerWidth and 0..innerHeight.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag overflow: hidden on containers that host menus)

### UI-007 A count bursts out of a round badge

- **Why it fails**: A circle sized for one digit can't hold four.
- **Fix**: Use a pill with a minimum width and cap large counts.
- **Check** (Rendered measurement): Render the badge with the values 1, 99, 100 and 12345. For each, compare the text Range rect with the badge rect, and the badge scrollWidth with its clientWidth.
- **Passes when**: For every value, the text Range rect lies inside the badge's rect, scrollWidth <= clientWidth + 1, and the badge's width >= its height.

### UI-008 Tooltips run off the edge of the screen

- **Why it fails**: Centered on a trigger near the edge, the tooltip gets cut off by the viewport.
- **Fix**: Flip or shift the tooltip so it stays inside the viewport.
- **Check** (Scripted interaction): At 320x568, place a trigger at each of the four viewport edges, then hover or focus it and read the tooltip's bounding box. Repeat for every tooltip trigger on the page.
- **Passes when**: Tooltip rect: left >= 0, top >= 0, right <= window.innerWidth and bottom <= window.innerHeight for every trigger position.

### UI-009 A code block widens the whole card

- **Why it fails**: A long command in a pre with no overflow handling stretches past its card.
- **Fix**: Give code its own scroll container with overflow-x: auto.
- **Check** (Rendered measurement): At a 375px viewport, put a 200-character unbroken line in the code block and read the page, card and block metrics. Assert the block scrolls internally.
- **Passes when**: document.documentElement.scrollWidth <= window.innerWidth, the card's scrollWidth <= its clientWidth + 1, and the pre's computed overflow-x is auto or scroll with scrollWidth > clientWidth.
- **Also**: stylelint: declaration-property-value-allowed-list (require overflow-x: auto or scroll on pre)

### UI-010 A flex item refuses to shrink

- **Why it fails**: Flex items default to min-width: auto, so a long filename shoves the button out of the row.
- **Fix**: min-width: 0 on the text lets it shrink and truncate.
- **Check** (Rendered measurement): Feed a 120-character unbroken title into each flex row and read the row's and the sibling controls' rects. Assert nothing is pushed outside the row.
- **Passes when**: Every sibling control's right edge <= the row container's right edge (+1px), and the row's scrollWidth <= clientWidth + 1.

### UI-161 A badge parked on top of the title

- **Why it fails**: The “New” badge is absolutely positioned at a fixed offset, so a longer title runs underneath it.
- **Fix**: Put the badge in the flow beside the title and let the row wrap, so neither covers the other.
- **Check** (Rendered measurement): At 320px, render each card with a very long title and the badge, then compute the intersection of the badge rect and each title line Range rect. Count it only where both are painted: the badge and the title are in the hit stack at the intersection's centre with no other surface, such as a sheet or a sticky bar, between them. Skip visually hidden titles.
- **Passes when**: Intersection area is 0 px squared for every title line.

### UI-276 A file path cut in the middle of a name

- **Why it fails**: word-break: break-all wraps the path wherever the line runs out, so “navigation” is split in two and the path is hard to read back.
- **Fix**: Offer breaks only after separators: put a <wbr> after each slash, dot, hyphen and underscore. Keep overflow-wrap: anywhere as the last resort for one name longer than the line, and drop break-all.
- **Check** (Human judgment): Narrow where to look with a static grep for `word-break: break-all` and `overflow-wrap: anywhere` on code, kbd, samp and any element that holds a path, URL, command or identifier. View each one at 320px and inside its narrowest container.
- **Reviewer asks**: Where a path, URL, command or identifier wraps, does every line end right after a slash, dot, hyphen or underscore, and never in the middle of a name that would have fit on one line?

### UI-296 A turning icon makes the page scroll sideways

- **Why it fails**: A square is widest partway through a turn. An icon flush with the edge pokes a few pixels past it, so the page scrolls sideways until the turn ends, and every still looks fine.
- **Fix**: Turn the drawing inside the icon, not the icon's box: put the transform on the svg's `path` with `transform-box: view-box` and `transform-origin: center`, and the svg clips it. Or leave end padding of at least a quarter of the icon's size.
- **Check** (Scripted interaction): Open and close up to 12 different disclosures at the page's width and at 375px, once the change of width has settled. Never press a link, a submit button, anything in navigation, a toggle named like a command (delete, order, save) unless its name asks how, what or when, or a control inside the toggle. Hold the element, ask again right before each press, and say how many were left out. Pause every animation the click starts, step it through its frames with `currentTime`, and compare scrollWidth with clientWidth on the page and on each panel that scrolls. Do the same for one turn of anything already moving, such as a spinner.
- **Passes when**: Wherever scrollWidth <= clientWidth + 1 before and after a movement, it holds at every frame of the movement too.

### UI-301 An output's first line falls under a scroll fade

- **Why it fails**: The first line is only partly visible or fades into the scrolling region's edge.
- **Fix**: Bring the first line fully into the unfaded area when the output opens.
- **Check** (Rendered measurement): In an open disclosure, measure the first output line against its clipping scroll region and bottom mask fade without scrolling it. Leave an output scrolled within its own viewport alone.
- **Passes when**: The first line remains inside the unfaded visible region, allowing one pixel for rounding.

### UI-303 A short card stretched into dead space

- **Why it fails**: A taller neighbour sets its height, so the lower part is blank.
- **Fix**: Pack unrelated cards in columns. Keep matching cards level (UI-016).
- **Check** (Rendered measurement): Measure from the last content to the bottom of level cards. Skip lists and scroll areas.
- **Passes when**: Under 96px blank, or within 72px of its fullest peer.
