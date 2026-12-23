# Keyboard and focus

Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. Each rule names the defect, the fix, and one check with its pass condition.

### UI-169 A focus ring clipped by its container

- **Why it fails**: The button sits flush inside a box with overflow: hidden, so the part of the focus ring outside the button is cut off.
- **Fix**: Leave room for the ring with padding inside the clipping box, or draw the ring inside the button with a negative outline-offset.
- **Check** (Rendered measurement): Tab to every focusable element and compute its ring rectangle: the element's `getBoundingClientRect()` expanded by the outline width plus a positive outline offset (or the box-shadow spread). Compare it with the padding-box rectangle of every ancestor whose computed `overflow` is not `visible`. Allow for `overflow-clip-margin` on an ancestor with `overflow: clip`.
- **Passes when**: The ring rectangle lies fully inside the clip rectangle of every ancestor with `overflow` set to `hidden`, `clip`, `auto` or `scroll`, with 0 px of the ring outside (checked on all four sides).

### UI-170 A closed drawer that still takes focus

- **Why it fails**: Click Menu, then press Tab. Focus lands on an invisible Delete account button inside the collapsed drawer.
- **Fix**: Make the closed drawer inert (or hidden), so its controls leave the tab order until it opens.
- **Check** (Scripted interaction): With the drawer closed, press Tab repeatedly through one full cycle of the page and record `document.activeElement` after each press. Assert none of them is inside the drawer container.
- **Passes when**: Across a full Tab cycle (until focus returns to the first stop), 0 focus stops lie inside the closed drawer's container.
- **Also**: axe-core: aria-hidden-focus (only catches regions marked aria-hidden, not visually hidden ones)

### UI-171 Closing a dialog drops focus on the floor

- **Why it fails**: Open the panel with the keyboard, then close it. Focus falls back to the top of the page, and keyboard users have to tab all the way back.
- **Fix**: When a dialog closes, return focus to the control that opened it.
- **Check** (Scripted interaction): Focus the opener button, open the dialog with Enter, then close it once with Escape and once with the close button. After each close, assert that the opener has focus.
- **Passes when**: After each close method, `document.activeElement` is the opener element (and is not `body`).

### UI-172 Applying a filter throws away focus

- **Why it fails**: Press the filter with the keyboard. The list re-renders the whole toolbar, the focused button is replaced, and focus disappears.
- **Fix**: Update the results without replacing the control, so focus stays where the person left it.
- **Check** (Scripted interaction): Tab to a filter control, activate it with Enter or Space, wait for the results to update, then read `document.activeElement`. Compare it with the control that was focused before.
- **Passes when**: After the update, `document.activeElement` is not `body` or null and is the same node, or a node with the same role and accessible name as the control used.

### UI-173 A dialog opens but focus stays behind it

- **Why it fails**: The dialog appears, but focus is still on the Delete button underneath, so the next Enter deletes something else.
- **Fix**: Move focus into the dialog when it opens: to its first field, or to its least destructive button.
- **Check** (Scripted interaction): Focus the opener, activate it with the keyboard, wait for the dialog to finish opening, and assert focus has moved into it. For destructive dialogs, also check the focused control's name.
- **Passes when**: After opening, `dialog.contains(document.activeElement)` is true and `document.activeElement` is not the opener; for dialogs that confirm a destructive action, the focused control's accessible name does not match the destructive verb (Delete, Remove, Discard).

### UI-174 A sticky footer hides the focused field

- **Why it fails**: Tabbing down the form moves focus under the sticky total bar, so you're typing into a field you can't see.
- **Fix**: Set scroll-padding-bottom to the footer's height, so the browser scrolls focused fields clear of it.
- **Check** (Scripted interaction): At a 375px-wide viewport, press Tab through the form and after each press compare the focused element's bounding box with the bounding box of every `position: fixed` or `position: sticky` element on the page.
- **Passes when**: For each focus stop, 0 px² of overlap with any fixed or sticky element (WCAG 2.2 SC 2.4.11 Focus Not Obscured, Minimum, only requires the element not be entirely hidden; 0 overlap is the stricter project target).
- **Also**: Stylelint: declaration-property-value-allowed-list cannot require scroll-padding; grep for scroll-padding-bottom instead

### UI-175 A custom dropdown that ignores the arrow keys

- **Why it fails**: The menu was built from divs and only listens for clicks, so the keys a keyboard user would try do nothing.
- **Fix**: Use a native select, or implement the listbox pattern: arrows move, Enter selects, Escape closes, and typing jumps to a match.
- **Check** (Scripted interaction): Focus the trigger and press ArrowDown or Enter to open it, then drive ArrowDown, Enter, Escape and a typed letter. Assert each key produces the documented listbox response.
- **Passes when**: All of: the popup opens and the trigger reports `aria-expanded="true"`; ArrowDown changes the active option (`aria-activedescendant` or focused option); Enter selects it, updates the displayed value and closes the popup; Escape closes it and returns focus to the trigger; typing a letter moves to the next option starting with it.
- **Also**: axe-core: aria-required-children, aria-input-field-name (structure and naming only, not key handling)

### UI-176 A button nested inside a link

- **Why it fails**: The Archive button sits inside the row's link. Clicking it also follows the link, and screen readers merge both into one muddled control.
- **Fix**: Make the link and the button siblings. If the whole row should be clickable, stretch the link with a pseudo-element underneath the button.
- **Check** (Rendered measurement): Query the rendered DOM for interactive elements that have an `a[href]` ancestor, and for links inside buttons.
- **Passes when**: `document.querySelectorAll('a[href] :is(button, input, select, textarea, a[href], [role=button], [role=link], [tabindex]:not([tabindex="-1"]))')` and `button :is(a[href], button)` both return 0 elements (the HTML content model forbids interactive content inside `a`).
- **Also**: axe-core: nested-interactive (does not flag a button inside an `a`; it flags interactive descendants of roles with presentational children such as button)

### UI-177 A disclosure that lies about its state

- **Why it fails**: The panel is open, but the toggle still says aria-expanded=\"false\" and points aria-controls at an ID that no longer exists.
- **Fix**: Update aria-expanded every time the panel opens or closes, and point aria-controls at the real panel.
- **Check** (Scripted interaction): Click and press Enter on each disclosure toggle that is not a link, a submit button or named like a command, never on a control inside it. Hold the element and ask again right before the second press, because the first can replace or rename it. After each toggle read `aria-expanded` and look up the element named by `aria-controls` with `document.getElementById`. Assert the attribute value, the target's existence and the target's visibility agree.
- **Passes when**: After every toggle, `aria-expanded` flips between "true" and "false", `document.getElementById(aria-controls)` is non-null, and the target is visible exactly when `aria-expanded === "true"`.
- **Also**: axe-core: aria-valid-attr-value (skips `aria-controls` ids when `aria-expanded="false"`, so it misses some stale ids)

### UI-178 A label that isn't connected to its field

- **Why it fails**: The label's for attribute points at an old ID. Click the label: nothing happens, and screen readers announce an unnamed field.
- **Fix**: Point for at the input's actual id (or wrap the input in the label). Clicking the label then focuses the field.
- **Check** (Rendered measurement): Evaluate every `label` and every form control on the rendered page: read `label.control` for each label and `labels.length` for each input, select and textarea. Then click each label and assert the matching control receives focus. Check associations for visually hidden labels too. Try pointer activation only on visible labels with a usable target. A blocked click leaves that activation unverified.
- **Passes when**: Every `label` that is not a pure group caption has `label.control !== null`, every visible `input` (excluding hidden, submit and button types), `select` and `textarea` has `labels.length >= 1` or an `aria-label`/`aria-labelledby`, and clicking each label focuses its control.
- **Also**: axe-core: label (passes when an `aria-label` masks a broken `for`)

### UI-268 A visible button hidden from screen readers

- **Why it fails**: The toolbar carries aria-hidden="true" but its buttons still take focus, so a screen reader user tabs onto a control that is announced as nothing.
- **Fix**: Take aria-hidden off anything that holds a focusable control. To hide a region for real, use hidden or inert, which also remove it from the tab order.
- **Check** (Accessibility engine): Run axe-core on every page and state restricted to the rule `aria-hidden-focus`, and fail on any violation.
- **Passes when**: Zero `aria-hidden-focus` violations: no element with `aria-hidden="true"` is focusable or contains a focusable element (WCAG 4.1.2 Name, Role, Value).

### UI-270 A scrolling box the keyboard can't scroll

- **Why it fails**: The code block scrolls sideways, but nothing in it takes focus, so a keyboard user can't reach it to scroll and never sees the end of the line.
- **Fix**: Put tabindex="0" on the scrolling element and give it a role and an accessible name, so it can be focused and scrolled with the arrow keys.
- **Check** (Accessibility engine): Run axe-core on every page and state restricted to the rule `scrollable-region-focusable`, and fail on any violation.
- **Passes when**: Zero `scrollable-region-focusable` violations: every element that scrolls its own content is focusable or contains a focusable element (WCAG 2.1.1 Keyboard).
