# Buttons and controls

Actions that are hard to find, hit, or trust. Each rule names the defect, the fix, and one check with its pass condition.

### UI-051 OK and Cancel on a destructive dialog

- **Why it fails**: "OK" doesn't say what happens, so people confirm without reading.
- **Fix**: Name the outcome on each button and style the destructive one as such.
- **Check** (Rendered measurement): For every `dialog[open]`, `[role=dialog]` and `[role=alertdialog]`, read the accessible name of each button and fail any whose name matches the generic-label pattern. Cancel is allowed as the dismiss label only when the confirm button names its outcome.
- **Passes when**: Zero dialog buttons with a name matching /^(ok|okay|yes|no|confirm|continue|submit)$/i.

### UI-052 Touch targets too small and too close

- **Why it fails**: Fourteen-pixel targets packed together guarantee mis-taps on a phone.
- **Fix**: Make targets at least 24px, ideally 44px, with space between them.
- **Check** (Accessibility engine): Run axe-core with the `target-size` rule enabled (tag `wcag22aa`) at a 375px-wide viewport on every page.
- **Passes when**: Zero `target-size` violations: each target is >= 24x24 CSS px or has a 24px diameter circle clear of other targets (WCAG 2.5.8); 44x44 CSS px is the stronger goal (WCAG 2.5.5).
- **Also**: @axe-core/playwright: AxeBuilder.withTags(['wcag22aa'])

### UI-053 Controls that don't look clickable

- **Why it fails**: The rows are links, but nothing about them says so.
- **Fix**: Add a chevron, a hover state, and a pointer cursor.
- **Check** (Rendered measurement): For every custom control (`[role=button]`, `[role=link]`, `[role=tab]`, `[onclick]`, and non-native elements with `tabindex` >= 0), assert computed `cursor` is `pointer`. Then hover each with `locator.hover()` and assert at least one of `color`, `background-color`, `text-decoration` or `box-shadow` changes. A changed border color counts too. Leave out focusable words that only open a tooltip.
- **Passes when**: 100% of custom clickable elements have computed cursor `pointer` and a changed computed style on hover.

### UI-054 Mystery-meat icon buttons

- **Why it fails**: Without labels, people hover over each icon to learn what it does, or don't try at all.
- **Fix**: Pair uncommon icons with words.
- **Check** (Human judgment): Pre-filter with a DOM query for buttons and links with no visible text node and an `svg` or `img` child, then screenshot them with tooltips hidden for the reviewer.
- **Reviewer asks**: Can someone who has never used the product name what each icon-only button does without hovering?

### UI-055 A toggle whose state is a riddle

- **Why it fails**: Does "OFF" mean the alerts are off, or that disabling is off? The negative label makes it worse.
- **Fix**: Label the setting positively and make on and off unmistakable.
- **Check** (Scripted interaction): For each `[role=switch]` or switch-styled checkbox, record its accessible name and `aria-checked` (or `checked`), click it, and assert the state flips while the name stays the same. Also assert the name does not start with a negation.
- **Passes when**: State flips true to false on click, the accessible name is identical before and after, and the name does not match /^(disable|no|don't|do not|never|hide)\b/i.

### UI-056 Several primary buttons competing

- **Why it fails**: Three equally loud buttons make people stop and work out which one they want.
- **Fix**: One primary per view; the rest secondary.
- **Check** (Rendered measurement): For each view and each open dialog, count visible buttons whose computed `background-color` is opaque and differs from the nearest opaque ancestor background. Run it separately per dialog.
- **Passes when**: <= 1 filled button per view or dialog; neutral gray fills used only for secondary actions need a documented exception.

### UI-057 Button order changes between dialogs

- **Why it fails**: One dialog puts the action on the right, the next on the left, and muscle memory clicks the wrong one.
- **Fix**: Pick an order and use it everywhere.
- **Check** (Rendered measurement): Open every dialog and compare the rendered left-to-right position of the confirming action (the submit button or non-dismiss button) with the dismiss button (names like cancel, close, no), using `getBoundingClientRect().left`. Assert the order is the same in all dialogs.
- **Passes when**: Across all dialogs, the confirm button is on the same side of the dismiss button in 100% of cases.

### UI-058 No hover or pressed state

- **Why it fails**: The buttons don't respond to the pointer, so they feel dead. Hover and press each one.
- **Fix**: Shift the color on hover and nudge the button on press.
- **Check** (Scripted interaction): For one button of each kind, record its computed style, call `locator.hover()` and compare, then `page.mouse.down()` and compare again before `page.mouse.up()`. Skip the option already chosen in a single-choice group, and contexts matching `@media (hover: none)`.
- **Passes when**: For each button, `background-color`, `color`, `box-shadow`, `border-color`, `transform` or `filter` differs from the rest state in both the hover state and the pressed state. When only colors change on hover, one of them reaches 1.05:1 against its rest color or moves a color channel by at least 12 of 255.
- **Also**: stylelint: selector-pseudo-class-no-unknown

### UI-059 No loading state invites double charges

- **Why it fails**: Nothing happens on click, so people click again, and each click is another charge. Click it a few times.
- **Fix**: Disable the button and show progress the moment it's pressed.
- **Check** (Scripted interaction): Use `page.route` to delay the submit endpoint's response by 2 seconds and count requests, then double-click the submit button with `locator.dblclick()`. Assert how many requests were sent and read the button's state right after the click.
- **Passes when**: Exactly 1 request is sent, and within 100 ms of the first click the button has `disabled`, `aria-disabled="true"` or `aria-busy="true"` (100 ms is the conventional instantaneous-feedback limit).

### UI-060 Delete right beside Edit, styled the same

- **Why it fails**: Identical icons side by side make the irreversible action as easy to hit as the harmless one.
- **Fix**: Separate destructive actions and label them.
- **Check** (Rendered measurement): For each row or toolbar with a delete action (accessible name matches /delete|remove/i), measure the gap between it and the adjacent edit control with `getBoundingClientRect`, and compare their computed `color` and `background-color`.
- **Passes when**: Gap >= 8 CSS px between Delete and its nearest neighbor, Delete's `color` or `background-color` differs from Edit's, and Delete has a non-empty accessible name.

### UI-280 Actions scattered across one container

- **Why it fails**: The card's buttons sit on a different left edge and a different right edge in each row, so the eye has no line to follow and has to hunt for the next action.
- **Fix**: Put a container's actions in one group on one alignment line: a single row at the end of the container, or a stack that shares one left edge. Keep icon-only controls such as a menu button out of the count.
- **Check** (Rendered measurement): Check visible actions for overlapping hit areas, including nested groups. Compare row edges within each container. Inspect side-by-side columns separately. Separate a disclosure heading from its panel actions and check the expanded panel itself. A filled panel that insets its content on every side is a container. An icon-only control can be the visible end of a row.
- **Passes when**: Beyond a shared border, actions must not cover each other, unless one is in an open dialog or popover that floats over the other and hides it. A container with actions in two or more rows has every row start at one left edge (within 2px) or end at one right edge (within 2px).

### UI-307 Move up, Move down and Remove spelled out on every row

- **Why it fails**: The same words on each row take a line of their own and crowd out what tells the rows apart.
- **Fix**: Use arrow and trash icon buttons at the end of the row’s title line. Name the row in each accessible name, and give each a tooltip.
- **Check** (Rendered measurement): Collect the word-only buttons that sit side by side and include a Move action. Group the sets that say the same words.
- **Passes when**: No set of two or more word-only actions that includes Move repeats on two or more rows.

### UI-310 A worded button where an icon would do

- **Why it fails**: In a tight toolbar or row, words such as Copy, Undo and Save crowd out the content, though people know the icons on sight.
- **Fix**: Use the familiar icon, with its full name as the accessible name and tooltip. Keep the word on the main action, and wherever the icon alone would leave people guessing (UI-054).
- **Check** (Human judgment): List the word-only buttons in toolbars, card headers and rows. Leave out the main action, dialog and form buttons, and any action with no widely known icon.
- **Reviewer asks**: In tight spaces, does every secondary action with a widely known icon (copy, undo, save, restart, favorite, settings, delete) use that icon?
