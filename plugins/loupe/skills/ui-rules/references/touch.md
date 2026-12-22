# Touch and mobile

Desktop assumptions that fall apart on a phone. Each rule names the defect, the fix, and one check with its pass condition.

### UI-121 Actions that only appear on hover

- **Why it fails**: Edit and Delete show up when the pointer hovers a row. A phone has no hover, so on a phone those actions don't exist.
- **Fix**: Give every row a visible menu button, and reveal hover-only extras inside @media (hover: hover).
- **Check** (Rendered measurement): Open the page in a Playwright context using a mobile device descriptor with `hasTouch: true` and `isMobile: true`, and first assert `matchMedia('(hover: none)').matches` is true. Without hovering, assert every row exposes at least one visible action control.
- **Passes when**: Every row has at least one button or role=button with computed `display` not none, `visibility` visible, `opacity` greater than 0, and a bounding box of at least 24x24 CSS px (WCAG 2.5.8) that opens its actions, with no hover applied.
- **Also**: stylelint: declaration-property-value-disallowed-list to review `opacity: 0` rules set under `:hover` ancestors

### UI-122 The keyboard covers the field you're typing in

- **Why it fails**: The on-screen keyboard slides over the focused field, so people type without seeing what they type.
- **Fix**: Let the layout resize with the keyboard (interactive-widget=resizes-content) or scroll the focused field into view.
- **Check** (Human judgment): Pre-filter statically by grepping the viewport meta for `interactive-widget` and the source for `scrollIntoView` or `visualViewport` handlers on focus; their absence only narrows where to look. Playwright cannot raise a real on-screen keyboard, so the visible result needs a person.
- **Reviewer asks**: With the on-screen keyboard open and the lowest form field focused on a phone, is the whole field and its text visible above the keyboard?

### UI-123 A 100vh section hides its button under the toolbar

- **Why it fails**: 100vh is the height with the browser's toolbars hidden, so on first load the bottom of the section, and its button, sit under them.
- **Fix**: Use 100dvh (or 100svh) so the section fits the space that's actually visible.
- **Check** (Source pattern): Grep stylesheets, inline styles and utility-class markup for full-height declarations using `vh`, and fail any `100vh` that has no `100dvh` or `100svh` declaration for the same property in the same rule.
- **Passes when**: Zero matches of /(min-|max-)?height:\s*100vh/ in a rule lacking a following `height: 100dvh` or `100svh` fallback pair, and zero uses of the Tailwind classes `h-screen` or `min-h-screen` on full-page containers without a `dvh` variant (such as `h-dvh`).
- **Also**: stylelint: declaration-property-value-disallowed-list (for example {"/height/": ["/100vh/"]}); Tailwind: h-dvh and min-h-dvh utilities

### UI-124 The wrong keyboard for the field

- **Why it fails**: A plain text field for a six-digit code brings up the full letter keyboard.
- **Fix**: inputmode="numeric" brings up the number pad, and autocomplete="one-time-code" offers the code from the text message.
- **Check** (Rendered measurement): In the rendered page, select every text input whose `name`, `id`, `autocomplete` or label text matches code, otp, pin, zip, postal, phone or card number, and read its `type`, `inputmode` and `autocomplete` attributes. Run axe-core `autocomplete-valid` for the autocomplete values.
- **Passes when**: Every one-time-code field has `inputmode="numeric"` and `autocomplete="one-time-code"`; every phone field has `type="tel"` or `inputmode="tel"`; every other numeric-only field has `inputmode="numeric"`; zero `autocomplete-valid` violations.
- **Also**: eslint-plugin-jsx-a11y: autocomplete-valid

### UI-125 Small input text makes the page zoom

- **Why it fails**: Text under 16px in a field makes iOS Safari zoom in when it gets focus, and the page stays zoomed and cropped afterward.
- **Fix**: Give form fields at least 16px text, so focusing one never zooms the page.
- **Check** (Rendered measurement): In the rendered page, read the computed `font-size` of every visible `input` (excluding checkbox, radio, range, file, hidden, button types), `select` and `textarea`, at a mobile viewport such as 390x844 in a touch-enabled context with a coarse primary pointer.
- **Passes when**: Computed `font-size` >= 16px for every such control (iOS Safari zooms on focus below 16px).
- **Also**: stylelint: declaration-property-value-disallowed-list to ban small `font-size` on form controls

### UI-126 Swipe as the only way to delete

- **Why it fails**: Deleting a message means swiping left, and nothing on screen says so.
- **Fix**: Keep the swipe as a shortcut, and offer a visible way too, like a Select mode.
- **Check** (Human judgment): Narrow where to look with a static grep for swipe handling (`touchstart`, `touchmove`, `pointermove` handlers, or a swipe-gesture library) on list rows. Then compare each swipe action against the controls the row exposes.
- **Reviewer asks**: Can every action that is available by swiping a row (such as delete) also be done through a visible control that works with a keyboard or a single tap?

### UI-127 Tabs under the home indicator

- **Why it fails**: The tab bar sits flush with the bottom edge, so the system's home indicator runs through the labels and steals taps.
- **Fix**: Set viewport-fit=cover and pad fixed bars with env(safe-area-inset-bottom).
- **Check** (Source pattern): Grep stylesheets and inline styles for every rule that combines `position: fixed` (or `sticky`) with `bottom: 0`, and require `env(safe-area-inset-bottom)` in that rule's padding or offset. Also require the viewport meta to contain `viewport-fit=cover`.
- **Passes when**: Zero fixed or sticky bottom-anchored rules lacking `env(safe-area-inset-bottom)`, and the viewport meta contains `viewport-fit=cover`.
- **Also**: stylelint: declaration-property-value-disallowed-list to flag `bottom: 0` for review

### UI-128 An embedded map that traps scrolling

- **Why it fails**: Swiping up over the map pans the map instead of scrolling the page, and the map fills the screen.
- **Fix**: Make one-finger swipes scroll the page, and pan the map with two fingers or after a tap.
- **Check** (Scripted interaction): At a mobile viewport with `hasTouch: true`, make the page scrollable past the map, then dispatch a one-finger swipe that starts inside the map (via a CDP session's `Input.dispatchTouchEvent`, since Playwright's `touchscreen` only taps). Assert `window.scrollY` changes.
- **Passes when**: After a 200px upward one-finger swipe starting on the map, `window.scrollY` increases by at least 100px; the map's own view must not be the only thing that moved.
- **Also**: Google Maps JavaScript API: option `gestureHandling: 'cooperative'`; Mapbox GL JS: option `cooperativeGestures`

### UI-129 Autocorrect mangles an email address

- **Why it fails**: The email field is a plain text input, so the phone capitalizes the first letter and "corrects" the domain.
- **Fix**: type="email" with autocapitalize="none" and spellcheck="false" leaves the address alone.
- **Check** (Rendered measurement): In the rendered page, select every input whose `name`, `id`, `autocomplete` or label matches email and assert its `type`, `autocapitalize`, `spellcheck` and `autocomplete` attributes.
- **Passes when**: Every email field has `type="email"`, `autocapitalize="none"` (or `off`), `spellcheck="false"`, and `autocomplete="email"` (or `username` on a sign-in form).
- **Also**: eslint-plugin-jsx-a11y: autocomplete-valid

### UI-130 A full-screen "Get the app" wall

- **Why it fails**: The page someone opened is hidden behind an app pitch, with the way to continue in tiny gray text.
- **Fix**: Use a slim, dismissible banner and show the page they asked for.
- **Check** (Rendered measurement): Open the site in a fresh Playwright context (no cookies or storage) at 375x812 with `isMobile: true`, with the page clock installed. After load, advance the clock 3 seconds so timer-driven first-visit prompts fire, then locate the page's primary heading in the main content and check that nothing covers it. Do not click any prompt first.
- **Passes when**: `document.elementFromPoint` at the center of the main-content `h1` returns the heading or one of its descendants, its bounding box is inside the viewport, and `document.body` computed `overflow` is not `hidden`.

### UI-271 Information you need, shown only on hover

- **Why it fails**: The order cutoff appears only in a tooltip on the delivery date. A phone has no hover, so there it can't be read at all.
- **Fix**: Put what people need on the page. For detail most people can skip, add a small info button that opens on tap, click and Enter.
- **Check** (Human judgment): Narrow where to look with a static grep for `title=` attributes, `role="tooltip"`, `popover="hint"` and `:hover` rules that reveal text. For each one, read what the hover shows and where else that text appears.
- **Reviewer asks**: Leaving aside tooltips that only name an icon button or give the full text of a truncated value, can a person with no hover (a phone, or a keyboard) still read everything they need to finish the task?
