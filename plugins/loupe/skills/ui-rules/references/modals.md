# Modals and overlays

Layers that trap people, cover things, or throw away their work. Each rule names the defect, the fix, and one check with its pass condition.

### UI-101 Scrolling a modal scrolls the page behind it

- **Why it fails**: When the list hits its end, the scroll passes to the page behind. Scroll past the bottom of this list and the whole catalog moves.
- **Fix**: overscroll-behavior: contain keeps the scroll inside the dialog. Scroll this one past its end and nothing behind it moves.
- **Check** (Scripted interaction): Open the modal over a page taller than the viewport, scroll the modal's scroll container to its end, then dispatch more wheel input over it with mouse.wheel. Assert the page scroll position does not move and read the container's computed overscroll-behavior.
- **Passes when**: window.scrollY is unchanged (0px delta) after at least 3000px of additional wheel delta over the modal, and the scrolling element's computed overscroll-behavior-y is contain or none.

### UI-102 A modal with no way out

- **Why it fails**: No close button, no Cancel, and Escape does nothing, so the only exit is the button the business wants pressed.
- **Fix**: Every dialog gets a visible close button, a way to decline, and a working Escape key.
- **Check** (Scripted interaction): Open the dialog, press Escape, and assert it closes. Reopen it and assert a visible close or cancel button exists, located with Playwright's getByRole.
- **Passes when**: The dialog is not visible after Escape, and getByRole('button', { name: /close|cancel|dismiss/i }) finds at least one visible control of at least 24x24 CSS px (WCAG 2.5.8) inside it.

### UI-103 One stray click on the backdrop throws away a draft

- **Why it fails**: Click the dark area outside the dialog. The half-written reply is gone with no warning.
- **Fix**: While a form holds unsaved input, a backdrop click keeps the dialog open and says why. Try it.
- **Check** (Scripted interaction): Open the dialog, type into a field, then click a point on the backdrop outside the dialog's bounding box. Assert the dialog is still open with the text intact, then clear the field and repeat expecting it to close.
- **Passes when**: With non-empty input, after a backdrop click the dialog is still visible and the field value is unchanged (or a confirmation prompt appears and the value is preserved); with an empty form the same click closes the dialog.

### UI-104 Focus escapes the dialog

- **Why it fails**: Pressing Tab walks out of the dialog into the page behind it, where keyboard users can't see what they're on.
- **Fix**: Open it with dialog.showModal(), which makes the page behind inert, so Tab cycles through the dialog's own controls.
- **Check** (Scripted interaction): Open the dialog, then press Tab and Shift+Tab at least twice the number of focusable elements it contains, recording document.activeElement after each press. Assert focus never lands on the page behind.
- **Passes when**: After every key press, document.activeElement is inside the dialog or is document.body (focus handed to browser UI); it is never an element outside the dialog.

### UI-105 A dialog taller than the screen

- **Why it fails**: The dialog is centered in a fixed overlay and can't scroll, so its top and its Save button sit off screen.
- **Fix**: Cap the dialog's height, scroll its body, and pin the header and actions.
- **Check** (Rendered measurement): Open the dialog at 320x568 and at 320x256 (the WCAG 1.4.10 reflow equivalents of 320 CSS px wide and 400% zoom), and measure its bounding box and its action buttons. Assert everything needed is reachable.
- **Passes when**: At both sizes the dialog's top >= 0 and bottom <= window.innerHeight, and every primary action button lies fully inside the viewport; the dialog body may scroll (scrollHeight > clientHeight with overflow-y auto or scroll).

### UI-106 A toast parked on top of the Save button

- **Why it fails**: The notification lands in the corner where the form's main action lives, and blocks it until it fades.
- **Fix**: Place toasts away from primary actions, and make them short-lived and dismissible.
- **Check** (Scripted interaction): Click Save in Playwright so the toast appears, then check that the toast's rectangle does not intersect the Save button's rectangle and that elementFromPoint at the Save button's center returns Save itself. Also confirm the toast has a working dismiss control.
- **Passes when**: Intersection area between the toast and every primary action button is 0px, elementFromPoint at the button center is the button or its descendant, and the toast contains a dismiss button that removes it when clicked.

### UI-107 Two menus open at once

- **Why it fails**: Opening one menu leaves the other open, so they stack and fight over the same space.
- **Fix**: Opening a menu closes any other, and clicking outside or pressing Escape closes it too.
- **Check** (Scripted interaction): Open one menu, then open a second, and count menu triggers with aria-expanded true. Then press Escape, and in a repeat run click outside, and assert everything closes.
- **Passes when**: After opening the second menu, exactly 1 [aria-haspopup][aria-expanded="true"] remains; after Escape and after an outside click the count is 0.

### UI-108 A modal for a one-field edit

- **Why it fails**: Renaming a file covers the whole screen and hides the list the person was working in.
- **Fix**: Edit in place: the row turns into a field, and Enter saves.
- **Check** (Human judgment): Whether inline editing would serve better is a design judgment. As a pre-filter, open each dialog and count its visible editable controls (input, select, textarea, excluding hidden and buttons); a count of 1 marks a candidate.
- **Reviewer asks**: Could this single-field edit be done in place on the row or page without covering the person's context?

### UI-109 A tooltip that vanishes on the way to its link

- **Why it fails**: Hover the button, then try to click the link in the tooltip. It disappears as the pointer crosses the gap.
- **Fix**: The tooltip stays open while the pointer is over it, the gap is bridged, and it waits a moment before closing.
- **Check** (Scripted interaction): Hover the trigger, then move the pointer to the tooltip's link with mouse.move in at least 10 steps, asserting the tooltip stays visible at every step, then click the link.
- **Passes when**: The tooltip is visible after every intermediate pointer position across the gap, and the link click succeeds (WCAG 1.4.13 requires hover content to stay visible while the pointer is over it).

### UI-110 Toasts that pile up

- **Why it fails**: Each upload gets its own toast, and five of them bury the page.
- **Fix**: Group related events into one toast that updates as they arrive.
- **Check** (Scripted interaction): Fire ten events in quick succession through the UI or a mocked network and count visible toasts in the live region. Assert the count is capped or grouped.
- **Passes when**: At most 3 toasts are visible at once (the entry's about-three figure), or related events collapse into one toast whose text updates.
