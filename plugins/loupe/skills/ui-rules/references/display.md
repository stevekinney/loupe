# Zoom and display settings

Layouts that break when people zoom, enlarge text, or turn on high contrast. Each rule names the defect, the fix, and one check with its pass condition.

### UI-214 A fixed-height header at 200% zoom

- **Why it fails**: The header has a fixed pixel height. Zoomed to 200%, the text grows, the header doesn't, and the navigation spills under the page content.
- **Fix**: Size bars with padding and min-height, never a fixed height, and check the page at 200% zoom.
- **Check** (Rendered measurement): Load each page at a 640x800 CSS px viewport with deviceScaleFactor 2 (the layout a 1280px window has at 200% browser zoom). For every header, nav bar and toolbar, compare scrollHeight to clientHeight and check that every descendant's getBoundingClientRect lies inside the bar's rect, or that the bar is not clipping.
- **Passes when**: For every bar element: scrollHeight <= clientHeight and no descendant's bottom edge exceeds the bar's bottom edge, at the 200% zoom layout (WCAG 1.4.4 Resize Text, 200%). Also fail if a bar with text has a computed height that is a fixed px value set by CSS height with overflow other than visible.
- **Also**: stylelint: declaration-property-value-disallowed-list (disallow px values for height on header and nav selectors)

### UI-215 Font sizes that ignore the reader's setting

- **Why it fails**: Text is sized in px, so someone who set a larger default font in their browser still gets 12px text.
- **Fix**: Size text in rem, so it scales from the reader's chosen base size.
- **Check** (Source pattern): Grep stylesheets and inline styles for font-size declarations in px, using the pattern `font-size\s*:\s*[\d.]+px` (also `font:` shorthand with a px size). Fail on any match that is not on an allowlist of intentional fixed sizes.
- **Passes when**: Zero matches of `font-size\s*:\s*[\d.]+px` outside the allowlist; also no px or fixed font-size on the html or :root element, since that defeats rem scaling.
- **Also**: stylelint: unit-disallowed-list with {"font-size": ["px"]}; stylelint: declaration-property-unit-disallowed-list

### UI-216 Pinch zoom turned off

- **Why it fails**: The viewport tag sets user-scalable=no and maximum-scale=1, so people who need to zoom in on a phone can't.
- **Fix**: Leave zoom alone: width=device-width, initial-scale=1 is all the viewport tag needs.
- **Check** (Accessibility engine): Run axe-core on every page and report violations of the rule `meta-viewport`. As a static pre-filter, grep markup for `user-scalable\s*=\s*(no|0)` and `maximum-scale\s*=\s*[01](\.\d+)?\b`.
- **Passes when**: Zero `meta-viewport` violations: the viewport meta must not contain user-scalable=no (or 0) and must not set maximum-scale below 2 (WCAG 1.4.4 Resize Text, 200%).
- **Also**: axe-core: meta-viewport-large (stricter, wants maximum-scale of at least 5)

### UI-217 Custom checkboxes vanish in high-contrast mode

- **Why it fails**: The checkmark is a background image on a styled span. Windows high-contrast mode overrides colors, so the mark can vanish and checked and unchecked look the same.
- **Fix**: Style a real input with accent-color or appearance, or draw the mark with a border or an SVG that uses currentColor.
- **Check** (Scripted interaction): Call page.emulateMedia({ forcedColors: 'active' }), then for each custom checkbox or radio take an element screenshot unchecked, toggle it with a click, and take another screenshot. Assert the two screenshots are not identical. Compare the interior of each visible checkbox or radio so a changing border or focus ring alone cannot pass.
- **Passes when**: The checked mark must change at least one interior pixel under forced colors. Identical screenshots always fail.
- **Also**: Static pre-filter: grep for `appearance\s*:\s*none` on input[type=checkbox|radio] and review each for a border, SVG or accent-color based mark

### UI-218 A focus ring made of box-shadow

- **Why it fails**: Focus is drawn with box-shadow alone. High-contrast mode drops box-shadows, so keyboard users lose the focus indicator entirely.
- **Fix**: Keep an outline (it can be transparent in normal mode, outline: 2px solid transparent), so forced colors can paint it.
- **Check** (Scripted interaction): Call page.emulateMedia({ forcedColors: 'active' }), press Tab through every focusable element, and after each press read getComputedStyle(document.activeElement) outlineStyle and outlineWidth. Fail any element whose outline is absent.
- **Passes when**: For every focused element, outline-style is not 'none' and outline-width >= 2px (2px matches the WCAG 2.4.13 focus appearance minimum, an AAA criterion); box-shadow alone does not count because forced-colors mode sets it to none.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag `outline: none|0` in :focus and :focus-visible rules)

### UI-219 Buttons that clip when text spacing increases

- **Why it fails**: Readers with dyslexia often widen letter and word spacing. The button's fixed width and nowrap label cut the text off.
- **Fix**: Let controls grow with their content, and test with the WCAG text-spacing values: 1.5 line height, 2x paragraph spacing, 0.12em letter spacing, 0.16em word spacing.
- **Check** (Rendered measurement): Inject a stylesheet applying the WCAG 1.4.12 text-spacing overrides with !important to every element: line-height 1.5, letter-spacing 0.12em, word-spacing 0.16em, plus p { margin-bottom: 2em }. Then for every button, link, input and label assert nothing is clipped by comparing scrollWidth to clientWidth and scrollHeight to clientHeight.
- **Passes when**: After the overrides, every element with overflow other than visible and every button or control has scrollWidth <= clientWidth and scrollHeight <= clientHeight, and no two adjacent text boxes' bounding rects overlap (WCAG 1.4.12: line height 1.5x, paragraph spacing 2x, letter spacing 0.12em, word spacing 0.16em).
- **Also**: axe-core: avoid-inline-spacing (flags inline !important spacing that blocks the override)

### UI-220 “Please rotate your device”

- **Why it fails**: The app refuses to work in landscape, which locks out anyone whose tablet is mounted on a wheelchair or a stand.
- **Fix**: Support both orientations; reflow the layout instead of blocking it.
- **Check** (Rendered measurement): Load each screen at 375x812 and again at 812x375, and in the landscape run assert the main landmark is rendered and no rotate message appears. Also grep stylesheets for `orientation\s*:\s*(portrait|landscape)` blocks that set display:none or visibility:hidden, and markup text matching /rotate (your )?(device|phone|screen)/i. Start with an edited form. Check that unsaved text and number values remain available across both layout changes without recording the values in the report.
- **Passes when**: At 812x375 the main content's bounding rect has width and height > 0, document.body.innerText has no match for /rotate (your )?(device|phone|screen)/i, and the page text length is within 10% of the portrait run's (the 10% figure is a heuristic for hidden content). Conforms to WCAG 1.3.4 Orientation. Losing an in-progress edit also fails.
- **Also**: axe-core: css-orientation-lock (run in the landscape viewport; catches CSS transforms that lock orientation)

### UI-221 A page that scrolls in two directions at 320px

- **Why it fails**: A wide table sets the page's minimum width, so on a narrow screen or at 400% zoom people scroll sideways for every line of text.
- **Fix**: Let text reflow to the viewport, and give wide tables their own horizontal scroll container.
- **Check** (Rendered measurement): Set the Playwright viewport to 320x640 and load each page, then evaluate document.documentElement.scrollWidth and clientWidth. For any page that fails, list elements whose getBoundingClientRect().right exceeds the viewport width.
- **Passes when**: document.documentElement.scrollWidth <= document.documentElement.clientWidth (320px) on every page (WCAG 1.4.10 Reflow, 320 CSS px); wide tables must scroll inside their own overflow-x container instead.

### UI-222 Native controls stay light in a dark theme

- **Why it fails**: The page is dark, but it never declares color-scheme, so scrollbars, selects, and date pickers render in their light default.
- **Fix**: Declare color-scheme: light dark (or the meta tag), so the browser draws native controls to match.
- **Check** (Rendered measurement): Call page.emulateMedia({ colorScheme: 'dark' }) and read getComputedStyle(document.documentElement).colorScheme, and also look for a meta[name=color-scheme] element. For any page that has a dark appearance, assert the dark scheme is declared.
- **Passes when**: For every page that renders a dark theme, the root element's computed color-scheme contains 'dark', or a meta[name=color-scheme] content value contains 'dark'; a computed value of 'normal' with no meta tag fails.
- **Also**: Static pre-filter: grep stylesheets for `color-scheme\s*:` and markup for `name="color-scheme"`

### UI-223 Text-only zoom clips fixed-height rows

- **Why it fails**: Rows have a fixed height in px. Enlarge the text alone (Firefox, Safari, or the OS text size) and descenders and second lines are cut off.
- **Fix**: Use padding and min-height, and let rows grow with their text.
- **Check** (Rendered measurement): After load, read the computed font-size of every element and set an inline style font-size of twice that value with !important on each, in one pass of reads then writes, to simulate 200% text-only enlargement. Then assert no element with overflow other than visible is clipping its content.
- **Passes when**: After doubling text sizes, every element with computed overflow-x or overflow-y of hidden or clip, and every element with a fixed CSS height containing text, has scrollHeight <= clientHeight and scrollWidth <= clientWidth (WCAG 1.4.4 Resize Text, 200%).
- **Also**: stylelint: declaration-property-value-disallowed-list (flag px values for height on text rows)

### UI-265 Content that never appears with reduced motion

- **Why it fails**: The card starts at opacity: 0 and fades in. With reduced motion on, the fade is switched off and the card stays invisible.
- **Fix**: Make the visible state the default, and add the entry animation only inside prefers-reduced-motion: no-preference.
- **Check** (Rendered measurement): Load the page, let every finite animation finish, and record the opacity of each element that holds text or an image, multiplied through its ancestors. Emulate `prefers-reduced-motion: reduce`, let animations finish again, and read the same elements.
- **Passes when**: Zero elements whose opacity is above 0 with no motion preference and 0 under `prefers-reduced-motion: reduce`.

### UI-298 A short window cuts off the controls at the bottom

- **Why it fails**: The page stops shrinking at a minimum height and the frame around it clips the rest. On a phone held sideways, or a laptop at 200% zoom, the message box and its Send button are below the edge and nothing scrolls to them.
- **Fix**: Let the content shrink to the frame, with one list inside that scrolls. Where it has a minimum height, give the frame `overflow: auto` in windows shorter than that.
- **Check** (Rendered measurement): Load each page at 640x900 and again at 640x400 (a 1280x800 window at 200% zoom), then at 844x900 and 844x390 (a phone on its side). For every visible, enabled control that can be brought fully into view at the taller size, check that scrolling the page or a box with a computed overflow-y of auto or scroll still brings it into view at the shorter one. All of a control up to 48px tall has to fit, and 48px of a taller one, such as a picture that is a link. Skip dialogs (UI-105), menus, the page behind an open modal, carousels, maps, boxes with a scrollbar of their own or a button that expands them, and controls the page removes at that height.
- **Passes when**: No such control loses more than 1px of that height, at either short size, by the window or by a box whose overflow-y is hidden or clip (WCAG 1.4.4 Resize Text, 200%).
