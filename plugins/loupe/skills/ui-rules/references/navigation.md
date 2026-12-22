# Navigation and layout

Wayfinding and page chrome that get in the way. Each rule names the defect, the fix, and one check with its pass condition.

### UI-071 No sign of where you are

- **Why it fails**: Every nav item looks the same, so the current page has to be guessed from the content.
- **Fix**: Mark the current item with weight, color, and an indicator.
- **Check** (Scripted interaction): Navigate to each primary section in Playwright and inspect the nav links. Assert exactly one carries aria-current="page" and that its computed style differs from its siblings in at least one non-color property.
- **Passes when**: Per section: nav [aria-current="page"] count === 1, and for that link at least one of font-weight, text-decoration-line, border-bottom-width, or background-color differs from the non-current links (WCAG 1.4.1: not color alone).

### UI-072 A hamburger menu on a wide screen

- **Why it fails**: Four links hide behind a menu icon even though there's room to show them.
- **Fix**: Show primary links when they fit; collapse only on narrow screens.
- **Check** (Rendered measurement): Set the viewport to 1440x900, load the page, and inspect the primary navigation. Assert the primary links are visible and the menu toggle button is not displayed.
- **Passes when**: At 1440px width: all primary nav a elements have non-zero getBoundingClientRect() size and computed visibility visible, and the menu toggle (button[aria-expanded] inside nav) has display none or zero size, when the links fit in one row.

### UI-073 Navigation labels that say nothing

- **Why it fails**: "Solutions" and "Resources" could mean anything, so people open each one to find out.
- **Fix**: Name links after what people are looking for.
- **Check** (Human judgment): Pre-filter: extract the nav link texts with Playwright and grep for generic words such as Solutions, Resources, Products, More, Stuff.
- **Reviewer asks**: Can a first-time visitor tell what is behind each nav label from the label alone, without opening it?

### UI-074 Sticky chrome that eats the screen

- **Why it fails**: A promo bar, a tall header, and a sub-nav all stick, leaving a sliver for the content people came for.
- **Fix**: Keep sticky chrome compact; let the rest scroll away.
- **Check** (Rendered measurement): Set the viewport to 375x667, load the page, and find every visible element whose computed position is fixed or sticky and is pinned to the top or bottom. Sum the height of the union of these regions and divide by the viewport height.
- **Passes when**: Combined pinned height <= 25% of viewport height (<= 166 px at 667 px high), per the entry's roughly one-quarter guideline.

### UI-075 A modal on top of a modal

- **Why it fails**: Stacked dialogs lose the context underneath and leave people unsure which one Escape will close.
- **Fix**: Turn the flow into steps inside one dialog, or into a page.
- **Check** (Scripted interaction): Drive each dialog-opening flow in Playwright, and after each action count open modal dialogs. Assert never more than one is open at once.
- **Passes when**: At every step, document.querySelectorAll('dialog:modal, [role=dialog][aria-modal=true], [role=alertdialog]') visible count <= 1.
- **Also**: eslint: custom no-restricted-syntax on nested dialog components

### UI-076 A cookie banner covering the checkout button

- **Why it fails**: The banner sits on top of the one button people need on this page.
- **Fix**: Keep banners compact and reserve space so they never cover the main action.
- **Check** (Scripted interaction): Clear cookies and storage in a fresh context, load the checkout at a 375x667 viewport, scroll the primary button into view, and call document.elementFromPoint at its center and corners. Assert the hit element is the button or a descendant.
- **Passes when**: For the center point and the four corners inset by 2 px, elementFromPoint returns the primary button or a descendant, with the banner present.

### UI-077 A selected tab or segment you can barely pick out

- **Why it fails**: A faint background shift is the only difference between the selected destination or segment and the rest, or its edge is drawn twice where it meets the track.
- **Fix**: Give the selected tab a strong indicator that doesn't change its size: color plus an underline or bottom border in space every tab already reserves. For a segmented control, use one track edge and keep the selected option from drawing a second inset frame at the track's ends.
- **Check** (Rendered measurement): For each [role=tablist], assert exactly one tab has aria-selected="true". Compare computed styles of the selected tab against its siblings and measure the contrast of the selected indicator. For each visible [role=radiogroup] segmented control, inspect the selected radio at both ends of the group and compare its inset frame with the track's frame.
- **Passes when**: Exactly one [role=tab][aria-selected=true] per tablist; selected differs from unselected in >= 1 non-color property (font-weight, border-bottom-width, or text-decoration-line); the indicator (border, underline or fill) has contrast >= 3:1 against adjacent background per WCAG 1.4.11. A framed radiogroup has no selected option with an inset frame sitting inside the track's padded edge, which would draw doubled parallel edges.

### UI-078 Infinite scroll that hides the footer

- **Why it fails**: Every time the footer comes into view, more items load and push it away, so Contact and Privacy are unreachable.
- **Fix**: Use a Load more button, or keep footer links somewhere else.
- **Check** (Scripted interaction): After installing the page's fake clock and reloading, scroll to the bottom, run the page clock 500 ms and wait until no requests are in flight and the DOM is quiet (what network idle stood for), then advance the page clock 1000 ms with page.clock.runFor(1000) and wait for any requests that started to finish. The threshold is unchanged: the footer link's bottom stays <= window.innerHeight, its top moves by at most 1px, and no new fetch/XHR starts or page growth occurs in that 1000 ms window. locator.click({ trial: true, timeout: 5000 }) must succeed.
- **Passes when**: After scrolling to the bottom, the footer link's getBoundingClientRect().bottom <= window.innerHeight and its top is unchanged across 1000 ms with no new content request; locator.click({timeout: 5000}) succeeds.

### UI-079 A menu hidden behind the next element

- **Why it fails**: The next card has a higher z-index, so it slides over the open menu.
- **Fix**: Put menus in the top layer, or keep a deliberate z-index scale.
- **Check** (Scripted interaction): Open each dropdown or menu in Playwright, then sample document.elementFromPoint at the menu's center and four corners. Assert each hit element is inside the menu.
- **Passes when**: At 5 sample points (center plus four corners inset by 2 px) elementFromPoint returns the menu or a descendant (menu.contains(hit) === true).
- **Also**: stylelint: declaration-property-value-disallowed-list for z-index

### UI-080 Pagination with no context

- **Why it fails**: Previous and Next alone don't say where you are or how much is left.
- **Fix**: Show the range, the total, and nearby pages.
- **Check** (Rendered measurement): Load page 3 of a result set with more than 30 items and read the pagination region. Assert the text shows a range and total, and that links exist for the adjacent pages.
- **Passes when**: Visible text matches /\d+\s*(–|-|to)\s*\d+\s*of\s*\d+/i; nav contains links to pages 2 and 4 and the current page has aria-current="page".

### UI-164 The nav highlights the wrong page

- **Why it fails**: The page says Billing, but the navigation still marks Reports as current, so the two signals disagree.
- **Fix**: Derive the current item from the route that rendered the page, and mark it with aria-current=\"page\".
- **Check** (Scripted interaction): Visit nested routes and deep links directly, and after client-side navigation and Back, then read the nav links. Assert exactly one aria-current="page" link and that its href matches the route's section.
- **Passes when**: For every route in the route table: nav [aria-current="page"] count === 1 and its href equals the expected section path (also after page.goBack()).

### UI-165 A breadcrumb that skips a level

- **Why it fails**: Billing lives under Settings, but the breadcrumb jumps from Home straight to Billing, so there's no way back to Settings.
- **Fix**: Show every ancestor, each one a link, ending with the current page as plain text.
- **Check** (Rendered measurement): For each route in a table of expected ancestors, load the page and read the breadcrumb nav. Assert one link per ancestor in order and the last item is plain text marked aria-current="page".
- **Passes when**: Breadcrumb link texts and hrefs equal the expected ancestor list from the route table (no missing level); last item has no a[href] and aria-current="page".

### UI-166 A link that goes to #

- **Why it fails**: The link was wired up with href=\"#\" and a click handler. Middle-click opens a copy of the page, and if the script fails the page jumps to the top.
- **Fix**: Use a real URL for navigation, and a button for anything that isn't navigation.
- **Check** (Source pattern): Grep the markup and templates for anchors whose href is a bare fragment or javascript: URL, and replace them with real URLs or buttons.
- **Passes when**: Zero matches of /href\s*=\s*["']#["']|href\s*=\s*["']javascript:/i in source.
- **Also**: eslint-plugin-jsx-a11y: anchor-is-valid

### UI-167 A link that opens a new tab without saying so

- **Why it fails**: The report opens in a new tab with no warning, so the Back button stops working and screen reader users don't know they've changed tabs.
- **Fix**: Open in the same tab by default. When a new tab is truly needed, say so in the link text and show an icon.
- **Check** (Rendered measurement): Check accessible names for new-tab warnings. Even with a warning, flag same-origin header and navigation destinations that force a new tab. Distinguish file references and downloads.
- **Passes when**: Ordinary internal navigation stays in the current tab. Links opening new tabs announce that behavior.
- **Also**: eslint-plugin-react: jsx-no-target-blank

### UI-168 A jump link that lands under the sticky header

- **Why it fails**: “Jump to Billing” scrolls the heading to the very top, where the sticky header covers it, so it looks like the link went somewhere random.
- **Fix**: Give jump targets scroll-margin-top equal to the header's height, so they land just below it.
- **Check** (Scripted interaction): With a sticky header present, click each in-page a[href^="#"] link in Playwright, wait for scrolling to settle, and compare the target's top with the header's bottom.
- **Passes when**: For each jump link: target getBoundingClientRect().top >= sticky header getBoundingClientRect().bottom (0 px tolerance) after scroll settles.
- **Also**: stylelint: declaration-property-value-allowed-list for scroll-margin-top

### UI-290 A destination lost among header actions

- **Why it fails**: A plain label beside buttons looks like status text. Opening it can leave the navigation with no current view.
- **Fix**: Put peer destinations together. Give a separate link a visible cue at rest and mark the current view where people navigate.
- **Check** (Rendered measurement): Check navigation at rest, including selection insets and overlap. Compare its edges across states at the same width and theme. Flag a visible, named nav or role=navigation whose only destinations are radio-style choices; exclude radiogroups in forms, tabs, and navs that contain links.
- **Passes when**: Mark destinations among actions. Preserve insets and avoid overlap. Keep shared navigation edges within 1px across views. A named navigation region uses links or tabs for destinations rather than only radio-style choices.

### UI-291 A whole workspace squeezed to reading width

- **Why it fails**: Capping search and results at paragraph width leaves room unused and pushes choices down the page.
- **Fix**: Use the frame for browsing and constrain the prose inside it. On phones stack the regions.
- **Check** (Rendered measurement): Compare the collection and frame. Check for needlessly stacked search and toggle filters. Distinguish documentation with multiple destinations from long-form prose.
- **Passes when**: In a frame at least 960px wide, a collection under 60% wide must not leave two gutters of at least 192px that differ by 16px or less.
