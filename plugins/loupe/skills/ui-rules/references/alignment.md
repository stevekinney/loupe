# Alignment and spacing

Edges, gaps, and rhythm that drift because nothing shared a system. Each rule names the defect, the fix, and one check with its pass condition.

### UI-011 Icons sit off the text's center line

- **Why it fails**: An inline icon on the text baseline floats above the text's visual center, and nudging each one by hand never matches.
- **Fix**: inline-flex with align-items: center lines icon and text up.
- **Check** (Rendered measurement): For each icon-plus-text pair, compare the vertical center of the icon's bounding rect with the vertical center of the text's Range rect.
- **Passes when**: |iconCenterY - textCenterY| <= 1px for every pair.

### UI-012 Siblings with inconsistent padding

- **Why it fails**: Each item was styled on its own, so the text starts at a different edge in each one.
- **Fix**: One padding value for every item in the list.
- **Check** (Rendered measurement): Compare sibling padding. Allow paired outer caps with equal inner seams and cross-axis insets. Named navigation sublists may share a gap with aligned sides. Compare both navigation rows’ visible starts, including icons.
- **Passes when**: One padding tuple after accounting for symmetric outer caps. Report a single shifted interior or outer edge. Allow at most 2px between visible navigation row starts.

### UI-013 Labels and fields on ragged edges

- **Why it fails**: Fields start wherever their labels end, especially when a segmented control sits beside shorter labels.
- **Fix**: Align labels or stack fields. Center checkboxes and radios on the first line.
- **Check** (Rendered measurement): Compare phone and desktop fields, including segmented and expanded controls. Align actions with inputs or groups of choices, excluding labels, even when disabled. Check indicators against the first line, including wrapped labels.
- **Passes when**: Field edges within 1px. Action tops, centers or bottoms and first-line indicator centers within 2px.

### UI-014 Button labels sag below center

- **Why it fails**: Uneven top and bottom padding, added to compensate for one font's metrics, leaves the label sitting low.
- **Fix**: Symmetric padding and a set line height center the label in any font.
- **Check** (Rendered measurement): Wait for document.fonts.ready so the production font is applied, then compare each button's computed padding-top and padding-bottom, and the vertical center of its label Range rect with the button's center.
- **Passes when**: padding-top == padding-bottom, and |labelCenterY - buttonCenterY| <= 1px, with the production font loaded.

### UI-015 Uneven gaps between stacked items

- **Why it fails**: Margins set item by item come out unequal, and in normal flow they collapse, so the spacing drifts.
- **Fix**: Let the parent own spacing with gap.
- **Check** (Rendered measurement): Check that wrapped chips, badges and pills leave space between lines. Compare consecutive gaps in stacked lists, accounting for flexible spacers. In semantic lists, intersect the visible text rectangles of adjacent items after clipping, including unselected rows.
- **Passes when**: Allow at most 1px of variation in fixed gaps for subpixel rounding. Fail when text from adjacent rows overlaps by more than 1px on both axes.

### UI-016 Cards of uneven height with drifting buttons

- **Why it fails**: Content length sets each card's height, so the actions land at different heights.
- **Fix**: Stretch cards to the row and push actions to the bottom with margin-top: auto.
- **Check** (Rendered measurement): Render a row with one card holding 3 lines of text and another holding 30, then read each card's rect and its action button's rect. Skip cards packed in columns, which have no rows to level. Cards whose shared choices line up may each end at their own content.
- **Passes when**: All cards in the row have equal height within 1px, and all action buttons share the same getBoundingClientRect().bottom within 1px.

### UI-017 One orphan stranded in the last row

- **Why it fails**: Four items in a three-column grid leave one tile alone on its own row.
- **Fix**: Choose a column count the items fill.
- **Check** (Rendered measurement): For each grid, seed 5, 7 and 11 items and, at 320px, 768px and 1280px, group items by getBoundingClientRect().top to count items per row.
- **Passes when**: The last row holds at least 2 items whenever the grid holds more than 1 item.

### UI-018 Labels closer to the wrong field

- **Why it fails**: Each label sits nearer the field above it than the one it names, so the groups read wrong.
- **Fix**: Keep a label tight to its field and put the larger space between groups.
- **Check** (Rendered measurement): For each label-and-field group in a form, measure the gap from the label to its own field and the gap from that field to the next group's label.
- **Passes when**: gap(label to own field) < gap(own field to next group's label) for every group.

### UI-019 Stretched avatars

- **Why it fails**: Forcing an image into the wrong aspect ratio distorts the face.
- **Fix**: object-fit: cover crops the image instead of stretching it.
- **Check** (Rendered measurement): Load a tall (300x600) and a wide (600x300) test image into every avatar img, then read the rendered box ratio, naturalWidth/naturalHeight and computed object-fit.
- **Passes when**: Rendered width/height within 1% of 1:1, and either computed object-fit is not fill or the box ratio is within 1% of naturalWidth/naturalHeight.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag object-fit: fill)

### UI-020 Nested corners that don't nest

- **Why it fails**: The inner and outer radius match, so the gap at the corners is wider than along the sides.
- **Fix**: Set the inner radius to the outer radius minus the padding.
- **Check** (Rendered measurement): For each parent with a non-zero border-radius whose direct child also has a non-zero border-radius, read both computed radii and the parent's padding and border width.
- **Passes when**: |childRadius - max(0, parentRadius - parentPadding - parentBorderWidth)| <= 1px.

### UI-162 Controls of different heights lined up on their bottoms

- **Why it fails**: A tall select, a medium button, and a short link sit on a shared bottom edge, so their text lands on three different lines.
- **Fix**: Align mixed-height controls on their centers, or better, give sibling controls one height.
- **Check** (Rendered measurement): Read the bounding rect height of each input, select and button in one row, including controls in their own labelled wrappers.
- **Passes when**: Max minus min height <= 1px across the controls in a row.

### UI-163 A long label squeezes its icon

- **Why it fails**: The icon is a flex item that's allowed to shrink, so a long account ID crushes it into a sliver.
- **Fix**: Give the icon flex-shrink: 0 and let the text wrap at a separator instead.
- **Check** (Rendered measurement): Measure each icon's bounding rect with a short label, then replace the label with a 60-character unbroken string and measure again.
- **Passes when**: Icon width and height each change by <= 1px, and the width stays above 0.

### UI-277 A card inside a card

- **Why it fails**: The inner panel draws its own border, corner and shadow a few pixels inside the outer card's, so the screen shows two frames around one piece of content. The doubled edge reads as a second, separate surface, and the inset gutter wastes width.
- **Fix**: Let the inner part belong to the outer card: drop its border and shadow, separate it from what sits above with a single divider, or run it to the card's outer edge so the two frames become one. Keep a nested frame only for a control, such as a form field or a button.
- **Check** (Rendered measurement): For every visible element with a framed box (a visible border on at least three sides, or a visible outer box-shadow other than a one-sided line), find its nearest framed ancestor. Measure the gap from the ancestor's padding box to the element's border box on each side. Skip form controls and a field's own wrapper, buttons, table cells and anything inside them, a dialog or listbox itself (but not what sits inside it), boxes positioned absolute or fixed, and the ring around a focused element.
- **Passes when**: Zero framed elements that sit 0 to 24px inside their nearest framed ancestor's padding box on both inline sides and on at least one block side.
- **Also**: Static pre-filter: find components that set both a border (or shadow) and a radius, and check where each is placed inside another such component

### UI-278 A group heading off its rows' text edge

- **Why it fails**: The rows took an inset and the heading above them did not, or the other way round, so the heading's first letter starts a few pixels left or right of the text it names. The near miss reads as a mistake: too small to be an indent, too large to be rounding. It shows up when a grouped table stacks into cards on a phone.
- **Fix**: Give the heading and its rows the same inline padding, from one shared value, so their text starts on one edge. Indent a nested level by a full step (20px or more), never by a few pixels.
- **Check** (Rendered measurement): For each group heading (a `th` with scope colgroup or rowgroup in a row of its own, or the first child heading of a `[role=rowgroup]`, `[role=group]` or list item) that has rows beneath it, use `Range.getClientRects` on the first non-space character of the heading and of the first row that has text, and compare their inline-start edges. Run it at 320px as well as at desktop width, since a stacked table changes both insets.
- **Passes when**: The two edges differ by 2px or less, or by 20px or more (a deliberate indent of a nested level). A difference of more than 2px and less than 20px fails.

### UI-283 A bordered box around every row of a list

- **Why it fails**: Every item of one list draws its own border or shadow, so a plain list of rows reads as a stack of separate cards and adds a frame for each item.
- **Fix**: Frame the list once and separate the rows with a divider line, or drop the frames and keep the spacing. Keep a frame on each item only when the item is a card with its own content, or a choice that shows it is selected.
- **Check** (Rendered measurement): For each parent, take its visible children that share one tag and one class, sit in one column on one left edge, and are 96px tall or less. Skip a child that holds a checkbox or radio, or an image larger than 48px, and any table or grid with more than one column. Count the children that draw a border on three or more sides or an outer shadow.
- **Passes when**: No list of 3 or more such rows has every row drawing its own frame.

### UI-284 A description indented past its label

- **Why it fails**: The description under a checkbox label starts to the right of the label's own text, so the extra indent reads as a second level that nothing else in the list has.
- **Fix**: Start the description at the label's left edge, the same line the label text starts on, so the checkbox and its two lines of text make one block.
- **Check** (Rendered measurement): For each checkbox, radio or switch, take the left edge of its label text (the first rendered line of its label, not counting the control) and the left edge of its description (the visible elements named by aria-describedby, or the label's own element that sits below the label text). Compare them when the description is below the label.
- **Passes when**: The description's left edge is no more than 2px to the right of the label text's left edge.

### UI-299 Three competing edges in a selected list

- **Why it fails**: The selected row, group rule and row rule end at different insets, making the collection look misaligned.
- **Fix**: Align the group and row rules, or align them with the selected surface.
- **Check** (Rendered measurement): Compare the painted selected row and its own collection's group and row rule edges. Allow two pixels for rounding.
- **Passes when**: The three edges are not all distinct by more than two pixels.

### UI-302 An empty message that sits off center in its card

- **Why it fails**: The message is centered from side to side but has far more space below it than above, so the card looks unfinished.
- **Fix**: Give the message the same space above and below, counting the card's own padding.
- **Check** (Rendered measurement): In a visible card that ends with a centered empty message, measure from the content above it (or the card's top) to the message group, then from the group to the card's bottom.
- **Passes when**: The two spaces differ by 16px or less, or the larger is at most 1.5 times the smaller.

### UI-303 A short card stretched into dead space

- **Why it fails**: A card is as tall as its longest neighbour, so its content stops partway and the rest is blank.
- **Fix**: Pack unrelated cards in columns, let the card end at its content, or move its action to the bottom. Matching cards should stay level (UI-016).
- **Check** (Rendered measurement): Compare cards of similar width that share a top and a bottom. Measure from each card's last visible content to its bottom edge. Skip lists, board columns and scrolling panels.
- **Passes when**: Under 96px of blank space below the content, or within 72px of the fullest card beside it.
