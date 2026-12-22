# Layers and scrolling

Stacking, sticking, and scrolling that behave differently from what anyone intended. Each rule names the defect, the fix, and one check with its pass condition.

### UI-224 A dropdown trapped under the sticky header

- **Why it fails**: The menu sits in a stacking context with a lower z-index than the header, so no z-index on the menu itself can lift it above.
- **Fix**: Render menus in a top layer (the popover attribute, or a portal at the end of the body), or fix the z-index scale at the stacking-context level.
- **Check** (Scripted interaction): Open each menu or dropdown that opens near the top of the page, then for every menu item compute the center point of its getBoundingClientRect and call document.elementFromPoint at that point. Assert the returned element is the item or a descendant of the menu.
- **Passes when**: For every visible menu item whose center lies inside the viewport, menu.contains(document.elementFromPoint(centerX, centerY)) is true; any item that returns the header or another element fails.

### UI-225 A transform breaks position: fixed

- **Why it fails**: The chat button is position: fixed, but a parent has a transform, which makes the parent its containing block. The button scrolls away with the content.
- **Fix**: Keep fixed elements outside transformed ancestors (render them at the root), or move the transform to a sibling.
- **Check** (Rendered measurement): For every element whose computed position is 'fixed', record its getBoundingClientRect().top and left, call window.scrollTo(0, 600), and record them again. Also walk its ancestors and flag any with a computed transform, filter, backdrop-filter, perspective or contain value that is not 'none', or will-change containing transform.
- **Passes when**: Each fixed element's top and left change by <= 1px after scrolling 600px (fail on a larger shift), and no ancestor has a computed transform, filter, backdrop-filter or perspective other than 'none'.

### UI-226 A scrollbar that shoves the layout sideways

- **Why it fails**: When the list grows long enough to scroll, the scrollbar appears and narrows the content, so everything jumps left by its width.
- **Fix**: Reserve the space up front with scrollbar-gutter: stable.
- **Check** (Rendered measurement): Launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] so classic scrollbars take space, load a list short enough not to scroll, and record documentElement.clientWidth and the left and width of the main content rect. Then add rows until the page scrolls and record them again.
- **Passes when**: documentElement.clientWidth and the main content's bounding rect left and width differ by <= 0.5px between the non-scrolling and scrolling states; getComputedStyle(document.documentElement).scrollbarGutter should begin with 'stable' as a pre-filter.
- **Also**: Static pre-filter: grep for `scrollbar-gutter` on html or :root

### UI-227 A sticky header that stopped sticking

- **Why it fails**: position: sticky silently fails because an ancestor has overflow: hidden, which becomes the element's scroll container.
- **Fix**: Remove overflow: hidden from the ancestors (overflow: clip clips without creating a scroll container).
- **Check** (Rendered measurement): For each element with computed position 'sticky', scroll the window (or its scroll container) by 400px and assert the element's getBoundingClientRect().top equals its computed top offset. Also list ancestors with overflow-x or overflow-y of hidden, auto or scroll that sit between the element and its intended scroller.
- **Passes when**: After scrolling 400px past the element's natural position, |rect.top - parseFloat(computed top)| <= 1px for every sticky element, and no ancestor between it and the intended scroll container has a computed overflow other than visible or clip.

### UI-228 Opening a modal makes the page jump

- **Why it fails**: Locking scroll with overflow: hidden on the body removes the scrollbar, so the whole page shifts right by its width behind the dialog.
- **Fix**: Use scrollbar-gutter: stable on the root, or pad the body by the scrollbar's width while it's locked.
- **Check** (Scripted interaction): Launch Chromium with ignoreDefaultArgs: ['--hide-scrollbars'] on a page tall enough to scroll, record the main content's getBoundingClientRect().left, open each modal, and record it again. Pre-filter by grepping for `overflow\s*:\s*hidden` applied to body or html in modal open code. Wait for active finite time-based transitions only. A paused or scroll-driven animation may never finish.
- **Passes when**: The background content's left edge moves by <= 0.5px between the closed and open states; any horizontal shift fails.
- **Also**: Static pre-filter: grep for `scrollbar-gutter` on the root element

### UI-229 Scroll hijacking

- **Why it fails**: A script replaces native scrolling with its own animation, so one flick of the wheel jumps a full section and the trackpad feels like it's fighting back.
- **Fix**: Leave scrolling native. Use CSS scroll-snap lightly if sections must align, and never on long content.
- **Check** (Source pattern): Grep source for wheel, mousewheel or touchmove listeners registered with { passive: false } or that call preventDefault on window, document or body, using patterns like `addEventListener\(\s*['"](wheel|mousewheel|touchmove)['"]` and `onwheel`. Also grep dependency manifests and imports for smooth-scroll libraries such as lenis, locomotive-scroll, fullpage.js and scrollify.
- **Passes when**: Zero wheel, mousewheel or touchmove listeners that call preventDefault on document-level scrolling, and zero imports of the named scroll-takeover libraries unless explicitly approved.

### UI-230 A sideways scroller with no sign it scrolls

- **Why it fails**: The scrollbar is hidden and the last visible card ends exactly at the edge, so nothing suggests there are more cards to the right.
- **Fix**: Let the next card peek past the edge, add a fade, or show arrows and a scrollbar.
- **Check** (Human judgment): Use dom to list every element with overflow-x of auto or scroll whose scrollWidth > clientWidth and whose scrollbar is hidden (scrollbar-width: none or ::-webkit-scrollbar { display: none }), screenshot each unscrolled, and review those.
- **Reviewer asks**: On the unscrolled screen, does each horizontal scroller show a visible cue (a partly visible next item, an edge fade, an arrow, or a scrollbar) that more items exist off the right edge?

### UI-231 Back loses your place in the list

- **Why it fails**: Open item 48, press Back, and the list reloads at the top, so the person scrolls all the way down again.
- **Fix**: Keep list state in the URL or history state, and restore the scroll position on return.
- **Check** (Scripted interaction): Load a long list, scroll until item 48 is in view, record its bounding rect, click through to the item's page, then call page.goBack() and wait for the list to render. Assert the same item is visible in the viewport.
- **Passes when**: After page.goBack(), the clicked item's getBoundingClientRect intersects the viewport, and window.scrollY differs from its pre-navigation value by <= 50px (a tolerance for content that loads in after restore; 0 is ideal).

### UI-232 A tooltip that slides behind the next card

- **Why it fails**: The card fades in with opacity, which creates a stacking context while the value is below 1, so its tooltip can't rise above the card next to it.
- **Fix**: Render tooltips in the top layer, or keep stacking-context properties (opacity, transform, filter) off the tooltip's ancestors.
- **Check** (Scripted interaction): Hover each tooltip trigger that sits near a neighbouring card, wait for the tooltip to be visible, and call document.elementFromPoint at the tooltip's center and at its corners that lie inside the viewport. Assert the result is the tooltip or one of its descendants.
- **Passes when**: For every tooltip, tooltip.contains(document.elementFromPoint(x, y)) is true at its center and at each in-viewport corner (inset 2px); any point returning a neighbouring card fails.
- **Also**: Static pre-filter: grep for the popover attribute or a top-layer portal for tooltips

### UI-233 A scroll area inside a scroll area

- **Why it fails**: The panel scrolls, and so does the page, and so does the code block inside the panel, so the wheel moves whichever one the pointer happens to be over.
- **Fix**: Give the page one main scroll. Let inner regions grow instead, and scroll only content that truly can't fit, like a wide table.
- **Check** (Rendered measurement): For every element except html and body whose computed overflow-x or overflow-y is auto or scroll and whose scrollHeight or scrollWidth exceeds its clientHeight or clientWidth, walk up its ancestors in the same axis. Fail any such element that has an ancestor (including the viewport scroller) that is also scrollable in that axis.
- **Passes when**: Zero scrollable elements nested inside another scrollable element in the same axis, other than an explicit allowlist (for example a wide table's own horizontal container).
- **Also**: Static pre-filter: grep stylesheets for `overflow(-x|-y)?\s*:\s*(auto|scroll)` and review each inner match

### UI-297 A clipped region that scrolled and can't be scrolled back

- **Why it fails**: `overflow: hidden` removes the scrollbar, not the scrolling. A script or a focus change that brings a row into view also moves the frame around it, and the page title ends up half hidden under the top bar.
- **Fix**: Remove the spacer or margin that overflows the frame, so there is nothing to scroll. `overflow: clip` also stops a script from moving it, but it cuts off whatever doesn't fit, so keep `overflow: auto` for windows too short to hold the content (UI-298).
- **Check** (Rendered measurement): Load a page that brings something into view, such as a link to one row or a chat that opens at its end. For each region at least half the viewport's height with a computed overflow of hidden, read scrollTop and scrollLeft and look for text or controls cut off at its starting edge. Skip carousels, pagers, text fields, anything behind an open modal, and any region with half a view or more left to scroll. Skip the page itself while a menu, a drawer or any expanded control is open, because pages lock their scroll then.
- **Passes when**: No such region has a scroll offset of 1px or more that cuts more than 1px off text or a control at its starting edge.
