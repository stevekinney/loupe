# Color and contrast

Color that hides information or carries it alone. Each rule names the defect, the fix, and one check with its pass condition.

### UI-031 Low-contrast gray text

- **Why it fails**: Light gray on white measures about 1.9 to 1, far below the 4.5 to 1 that body text needs.
- **Fix**: Darken the text until it clears 4.5 to 1; this one is about 8 to 1.
- **Check** (Accessibility engine): Run axe-core's `color-contrast` rule on every page and visual state, including hover, error and empty states. Also assert for each input and textarea that `getComputedStyle(el, '::placeholder').color` meets the same ratio against the field's background.
- **Passes when**: Zero `color-contrast` violations. Text contrast >= 4.5:1, or >= 3:1 for large text (>= 24px, or >= 18.66px bold), per WCAG 1.4.3. Placeholder text is held to 4.5:1.
- **Also**: Playwright: @axe-core/playwright AxeBuilder.withRules(['color-contrast']); stylelint: declaration-property-value-disallowed-list (ban known-failing gray tokens)

### UI-032 Text over a busy image

- **Why it fails**: White text sits on light patches of the photo and disappears.
- **Fix**: Add a scrim between the image and the text.
- **Check** (Rendered measurement): For each text element that sits over a background image, img or video, set `color: transparent` on it, screenshot its bounding box with Playwright, and compute the contrast between the text's real color and the lightest sampled pixel (for light text) or darkest sampled pixel (for dark text). Repeat at each viewport width where the image crop changes.
- **Passes when**: Worst-case contrast >= 4.5:1 for text under 24px (>= 18.66px bold counts as large), or >= 3:1 for large text, per WCAG 1.4.3, across the whole text bounding box.
- **Also**: axe-core: color-contrast (reports these as incomplete, so treat incomplete results as a prompt to run the pixel check)

### UI-033 Status shown by color alone

- **Why it fails**: Red and green dots mean nothing to colorblind readers or in grayscale.
- **Fix**: Pair color with an icon and a word.
- **Check** (Human judgment): Pre-filter with a DOM query for status indicators (dots, badges, rows) that contain no text node, no `svg` or `img` child and no `aria-label`. Then screenshot the page with `filter: grayscale(1)` applied to `html` for the reviewer.
- **Reviewer asks**: In the grayscale screenshot, can you still tell every success, warning and error state apart without relying on color?

### UI-034 Destructive and primary look the same

- **Why it fails**: Save and Delete account share one style, so a slip of the cursor costs the account.
- **Fix**: Give destructive actions their own treatment and move them away from the main action.
- **Check** (Human judgment): Pre-filter by selecting buttons whose accessible name matches /delete|remove|discard|erase/i and assert their computed `background-color`, `color` and `border-color` are not all equal to those of the sibling primary button. Screenshot the dialog with `filter: grayscale(1)` for the reviewer.
- **Reviewer asks**: In grayscale, is the destructive button clearly distinguishable from the primary button by styling and position, without reading the labels?

### UI-035 Colors that vibrate

- **Why it fails**: Saturated blue on saturated red shimmers at the edges and is tiring to read.
- **Fix**: Pair a tint with a dark shade of the same hue.
- **Check** (Human judgment): Pre-filter by walking text elements and flagging pairs where foreground and background both have HSL saturation above 70% and contrast under 4.5:1, then show those regions to a reviewer at 100% zoom.
- **Reviewer asks**: Does any adjacent pair of saturated, similar-brightness colors shimmer or strain the eye when read at normal size?

### UI-036 Links that look like plain text

- **Why it fails**: The link matches the body color and has no underline, so nobody knows it's there.
- **Fix**: Give links a color and an underline.
- **Check** (Accessibility engine): Run axe-core's `link-in-text-block` rule on every page that has links inside paragraphs or other body text. Fix any link that relies on color alone to stand apart from the surrounding text.
- **Passes when**: Zero `link-in-text-block` violations: each in-text link differs from surrounding text by an underline or other non-color cue, or by >= 3:1 color contrast (WCAG 1.4.1).
- **Also**: stylelint: declaration-property-value-disallowed-list (ban `text-decoration: none` on `a`)

### UI-037 Every button a different color

- **Why it fails**: When every action is loud, nothing stands out and the screen looks like a toy box.
- **Fix**: One primary color for the main action; neutrals for the rest.
- **Check** (Rendered measurement): On each page and dialog, collect all visible `button`, `[role=button]` and `input[type=button|submit]` elements and gather the set of their computed `background-color` values with alpha above 0. Assert the set's size. Count neutral fills a step apart, such as a surface and the raised surface on it, as one color.
- **Passes when**: <= 3 distinct non-transparent button background colors per view.
- **Also**: stylelint: declaration-property-value-allowed-list (restrict button backgrounds to design tokens)

### UI-038 An unthemed widget in dark mode

- **Why it fails**: An embedded date picker kept its hard-coded white background and glares out of the dark page.
- **Fix**: Build every component from theme tokens.
- **Check** (Rendered measurement): Call `page.emulateMedia({ colorScheme: 'dark' })`, load each page, then walk all visible elements except `img`, `video`, `canvas` and `svg`. Measure opaque backgrounds against their surrounding dark surface. Count small decorative status dots and data bars contained in thin, labelled chart tracks separately from widget backgrounds. A small dot inside a button or focusable region that shows words counts as a status dot. A surface that is dark with light text in the light theme and light with dark text in the dark one is a deliberate inversion; on a page fixed to dark, read the light side with the root's `color-scheme` set to light.
- **Passes when**: Zero visible elements with an opaque background of relative luminance >= 0.5 while the body background has relative luminance < 0.18 (this cutoff is a judgment cutoff for near-white surfaces; widgets inside iframes need their own page run).
- **Also**: stylelint: color-no-hex (forces use of theme tokens instead of literals)

### UI-039 Focus outline removed

- **Why it fails**: outline: none with nothing in its place leaves keyboard users with no idea where they are. Click or tab into the field.
- **Fix**: Keep a visible focus ring; style it, don't delete it.
- **Check** (Scripted interaction): With Playwright, press Tab repeatedly through the page and, for each focused element, assert that it shows a focus indicator: an `outline-style` other than none with `outline-width` > 0, or a `box-shadow` or `border-color` that differs from the element's unfocused value. Treat any `outline: none` or `outline: 0` match with no replacement as a fail.
- **Passes when**: 100% of focusable elements show a visible indicator when focused (WCAG 2.4.7); zero elements where outline is none or 0 and box-shadow and border are unchanged.
- **Also**: stylelint: declaration-property-value-disallowed-list ({ outline: ['none', '0'] }); stylelint-a11y: a11y/no-outline-none

### UI-040 Disabled looks enabled, and enabled looks disabled

- **Why it fails**: The disabled button keeps full color while the working one is gray, so people click the wrong one.
- **Fix**: Fade disabled controls and say why they're disabled.
- **Check** (Rendered measurement): For every `[disabled]` or `[aria-disabled=true]` control, compare its computed `opacity`, `color` and `background-color` with its own enabled state. Remove both its disabled flags and inherited aria-disabled flags for the comparison, then restore them. Check enabled controls at full strength.
- **Passes when**: Each disabled control differs from its enabled counterpart in at least one of opacity (< 1), color or background-color, and every enabled control has computed opacity of 1.
- **Also**: stylelint: declaration-property-value-allowed-list (limit `opacity` on enabled-state selectors)

### UI-264 A field outline too faint to see

- **Why it fails**: The text field's border is a pale gray on a near-white page, so nothing shows where to click. The checkbox's tick is just as faint.
- **Fix**: Give each control's edge, icon and checked mark at least 3:1 contrast against what sits behind it.
- **Check** (Rendered measurement): For every enabled text field, select, textarea and custom checkbox, radio or switch, compute the contrast of its border, outline, shadow and fill against the surface behind it. In a segmented control, measure the track around the segments and the chosen segment. A frame around one field counts as its edge, and the fields of a dialog or popover open over that frame don't make it a shared one. An icon or a checked mark inside a control that has no text of its own is not measured: judge it by eye against the same 3:1.
- **Passes when**: Each control has a border, outline, shadow or fill with contrast >= 3:1 against the surface behind it (WCAG 1.4.11 Non-text Contrast). Disabled controls are exempt.

### UI-300 An inset code panel disappears into its surroundings

- **Why it fails**: Near-identical surfaces and a faint border leave the extent of the output hard to see.
- **Fix**: Give the panel a distinct fill or a visible border.
- **Check** (Rendered measurement): Compare an inset code panel’s rendered fill and complete outside border with the surrounding surface. Include a code toolbar or adjoining copy rail when it forms part of the frame. Ignore unrelated surrounding cards.
- **Passes when**: The fill reaches 1.2:1 or the border reaches 1.5:1 against the surrounding surface.

### UI-313 One chart cue with two meanings

- **Why it fails**: Related timelines use the same darker fill for time remaining and for the selected interval, so people can carry the wrong meaning between views.
- **Fix**: Keep the time cue consistent. Use a separate marker or outline for selection.
- **Check** (Human judgment): Compare related charts for the same time and data. Identify what the shared visual treatment means in each view from its labels and states.
- **Reviewer asks**: Does the same treatment mean different things when a person moves between these charts?
