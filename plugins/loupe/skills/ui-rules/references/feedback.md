# Feedback and states

Empty, loading, saving, and error moments left unhandled. Each rule names the defect, the fix, and one check with its pass condition.

### UI-061 A blank empty state

- **Why it fails**: "No data" under bare headers tells people nothing about what belongs here or how to start.
- **Fix**: Explain what will appear and offer the first action.
- **Check** (Scripted interaction): Inspect the empty view after scripted navigation. On a fresh page intercept collection responses and reload. Check the visible explanation and a local first action.
- **Passes when**: For every list screen with an empty response: container visible text excluding column headers is non-empty (>= 1 sentence, not only "No data") AND the container contains >= 1 visible a[href] or button.

### UI-062 A spinner with no context

- **Why it fails**: A bare spinner on a long job gives no hint of progress, time, or whether it's stuck.
- **Fix**: Show what's happening, how far along it is, and a way out.
- **Check** (Human judgment): Pre-filter: with page.route delaying the main data request by 10 seconds, capture a screenshot at 3s and at 10s and list screens whose loading state has no visible text and no [role=progressbar]. A reviewer then judges the screenshots.
- **Reviewer asks**: After 10 seconds of loading, does the screen say what is loading, show progress or that work is continuing, and offer a way to cancel or leave?

### UI-063 Content jumps when the image arrives

- **Why it fails**: Nothing reserves the image's space, so the text and button leap down when it loads, right under the cursor. Press Simulate load.
- **Fix**: Reserve the space with a fixed height or aspect-ratio.
- **Check** (Scripted interaction): Install a PerformanceObserver for layout-shift entries before load, use page.route to hold every image response until the page has painted its text and its own startup scripts have had 600 ms to request their images (so the images arrive after the text, as with a 3 second delay), then release them and wait for the images to finish. Sum entry.value for entries where hadRecentInput is false and also check that each img has width and height attributes or a CSS aspect-ratio.
- **Passes when**: Summed layout-shift value <= 0.1 (the Core Web Vitals "good" CLS boundary) and every visible img has width and height attributes or a computed aspect-ratio other than auto.
- **Also**: Lighthouse CI: assertions on cumulative-layout-shift; eslint-plugin-jsx-a11y does not cover this; use a custom grep for <img without width=

### UI-064 Error messages in machine language

- **Why it fails**: An error code and a system call tell the reader nothing they can act on.
- **Fix**: Say what happened in plain words and offer the next step.
- **Check** (Scripted interaction): For each user-facing request, use page.route to fulfill 400, 401, 500 and abort with a timeout, trigger the action, and collect the visible error text. Assert the text has no machine strings and that a retry or next-step control is present.
- **Passes when**: Zero matches of /\bError:|\bE[A-Z]{3,}\b|\b[45]\d\d\b|\bat \S+:\d+:\d+|\[object Object\]|\bundefined\b|\bnull\b|TypeError|Exception/ in the visible error text, AND >= 1 visible button or link (retry, sign in, contact) in the error region.

### UI-065 Deleting with no way back

- **Why it fails**: The toast confirms the damage but offers no way to undo it.
- **Fix**: Name what was deleted and offer Undo.
- **Check** (Scripted interaction): In Playwright, delete an item, then assert a toast or status region appears containing the item's name and an Undo button. Click Undo and assert the item returns; repeat, let the toast expire, and assert via the app's API or a reload that the item is gone.
- **Passes when**: After delete: an element in a [role=status] or [aria-live] region (or alertdialog) contains the item's name and a visible control named /undo/i; clicking Undo restores the item; after expiry the item is absent after reload.

### UI-066 Confirming harmless actions

- **Why it fails**: Asking "Are you sure?" for a save trains people to click OK on every dialog, including the ones that matter.
- **Fix**: Do the action, show that it worked, and offer undo where it helps.
- **Check** (Human judgment): Pre-filter: register page.on('dialog') and count [role=alertdialog] and dialog[open] elements while driving each user flow in Playwright, producing a list of every confirmation prompt and the action that triggered it.
- **Reviewer asks**: Does every confirmation prompt guard an action that is destructive and cannot be undone afterward?

### UI-067 Saving silently

- **Why it fails**: With no saved indicator, people hunt for a Save button or worry that their work is gone.
- **Fix**: Show save status where the work happens.
- **Check** (Scripted interaction): Edit a field in Playwright, wait for the save request's response, and assert a status region updates with a saved message. Also assert the region is a live region so assistive technology announces it.
- **Passes when**: Within 1000 ms of the save response (the usual 1-second responsiveness guideline), an element matching [role=status] or [aria-live=polite] has text matching /saved|saving|synced/i.

### UI-068 A dead-end 404 page

- **Why it fails**: A bare status code leaves people with nowhere to go but the Back button.
- **Fix**: Explain in plain words and offer search and likely destinations.
- **Check** (Scripted interaction): Navigate to a URL that does not exist and capture the main response and page content. Assert the status, a heading with explanatory text, a link to the home page, and a search input or, in a product with no search, a second link in the main content to another page of the same site.
- **Passes when**: response.status() === 404 AND heading text with >= 1 sentence of explanation AND a[href="/"] (or home link) visible AND an input[type=search] or [role=search] present. In a product with no search, one more link to a page of its own in the main content will do.

### UI-069 A full-page spinner for one slow widget

- **Why it fails**: One slow chart blocks the whole page, even the parts that already loaded.
- **Fix**: Load each region on its own; show a skeleton only where data is pending.
- **Check** (Scripted interaction): Use page.route to delay a single widget's endpoint by 10 seconds, load the page, and at 2 seconds assert the other regions are rendered and not covered. Use document.elementFromPoint at the center of an unrelated region to detect an overlay.
- **Passes when**: At 2s: every region not backed by the delayed endpoint has non-empty visible text, and elementFromPoint at its center returns that region or a descendant; no position:fixed or absolute element covers >= 90% of the viewport.

### UI-070 Badges on everything

- **Why it fails**: When every item has a red count, people stop seeing any of them.
- **Fix**: Badge only what needs action.
- **Check** (Human judgment): Pre-filter: in Playwright, count elements matching the project's badge selector (for example [class*=badge], [data-badge]) per view and list each with its text. A reviewer inspects views where the count is high.
- **Reviewer asks**: Does every badge on the screen mark something the user needs to act on, rather than decorating items for information alone?

### UI-293 An empty collection without a useful next step

- **Why it fails**: A filter over an empty list or instructions far from the action leave people stranded.
- **Fix**: Give first-time visitors a way to add or import an item. Keep applied filters visible and offer to clear them when nothing matches.
- **Check** (Rendered measurement): Read the displayed empty collection in place after navigation. Check for a local enabled action, including in collections backed by browser storage. The action may be a link to where the items come from, such as Go to Providers.
- **Passes when**: A first-use collection offers an action without premature filters. An empty search has a usable way out.

### UI-302 An empty message that sits off center in its card

- **Why it fails**: The message is centered from side to side but has far more space below it than above, so the card looks unfinished.
- **Fix**: Give the message the same space above and below, counting the card's own padding.
- **Check** (Rendered measurement): In a visible card that ends with a centered empty message, measure from the content above it (or the card's top) to the message group, then from the group to the card's bottom.
- **Passes when**: The two spaces differ by 16px or less, or the larger is at most 1.5 times the smaller.
