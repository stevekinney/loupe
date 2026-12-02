# Search and lists

Finding, filtering, and acting on many items at once. Each rule names the defect, the fix, and one check with its pass condition.

### UI-244 A no-results page with nowhere to go

- **Why it fails**: “No results for invioce” and nothing else: no spelling suggestion, no way to loosen the filters.
- **Fix**: Suggest a correction, show which filters are narrowing the results, and offer to clear them.
- **Check** (Scripted interaction): Apply at least one filter, submit a query that is one character off a known record (for example 'invioce'), and wait for the empty state. Assert the empty state offers a spelling-suggestion link and a control that clears or loosens the active filters, and click each to confirm results appear.
- **Passes when**: With zero results and >=1 active filter, the empty state contains >=1 suggestion control and >=1 clear/loosen-filters control; activating the suggestion yields >=1 result, and activating clear-filters removes every active filter and yields >=1 result.

### UI-245 Filters that vanish when you press Back

- **Why it fails**: The filters live only in memory, so opening a result and coming back resets them, and the filtered view can't be shared.
- **Fix**: Keep filters, sort, and page in the URL query string.
- **Check** (Scripted interaction): Apply a filter, a sort and a page number, open a result, call page.goBack(), and assert every control shows its previous value. Then open page.url() in a new page in a fresh browser context and assert the same result list renders.
- **Passes when**: After goBack, each filter, sort and page control value equals its value before navigation; page.url() carries every applied filter, sort and page in its query string; the fresh-context page lists the same first-page result identifiers in the same order.

### UI-246 Bulk actions with no count

- **Why it fails**: Delete sits above the table, but nothing says how many rows are selected, including rows on other pages.
- **Fix**: Show a selection bar with the count, the action, and a way to clear the selection.
- **Check** (Scripted interaction): Select a known number of rows on page 1, paginate, select more on page 2, and read the visible selection bar and the destructive action's accessible name. Assert both state the total selected and that a clear-selection control exists.
- **Passes when**: The visible selection text contains the exact total number of selected rows across all pages (for example 7 after 3 + 4), the destructive action's accessible name or adjacent visible text contains the same number, and a control that resets the count to 0 is present.

### UI-247 “Select all” that doesn't say how much is all

- **Why it fails**: The header checkbox selects the 25 rows on this page, but people assume it means all 1,240, then act on the wrong set.
- **Fix**: After selecting a page, say so and offer to extend the selection to every matching row.
- **Check** (Scripted interaction): Seed a paginated table where total matching rows exceed the page size, click the header checkbox, and read the visible text near the table. Assert it states how many rows are selected, that this is only the current page, and offers a control to extend the selection to all matching rows.
- **Passes when**: After the header checkbox is checked, visible text contains the page row count (for example 25) and the total match count (for example 1,240) and a control whose label includes the total; activating it makes the stated selected count equal the total.

### UI-248 Search that needs exact spelling

- **Why it fails**: Search matches whole strings exactly, so “acme inc” misses “Acme, Inc.” and a single typo returns nothing.
- **Fix**: Normalize case, punctuation, and accents, match on words, and tolerate small typos.
- **Check** (Scripted interaction): Seed a record such as 'Acme, Inc.' and run a fixed table of query variants against the search box or its API: different case, stripped punctuation, accents added or removed, and one single-character typo. Assert each variant returns the seeded record.
- **Passes when**: 100% of variants (case, punctuation, diacritics, and edit distance 1) return the seeded record within the first page of results.

### UI-249 Results with no hint of why they matched

- **Why it fails**: The result list shows titles only, so it's unclear why “Q3 roadmap” matched a search for “pricing”.
- **Fix**: Show a snippet with the matched words highlighted.
- **Check** (Scripted interaction): Search for a term that exists only in the body text of a seeded record, wait for results, and read each rendered result item. Assert every result displays the matched term in its own text and marks it, for example with a mark element.
- **Passes when**: For each of the first 10 results, the item's textContent contains the query term case-insensitively and >=1 descendant mark element (or element with a distinct computed background or font-weight from its parent) wraps a matched word.

### UI-250 New items push the list while you read

- **Why it fails**: Live updates insert new posts at the top, so the post you were reading slides down out of view.
- **Fix**: Hold new items behind a “3 new posts” button, and insert them only when the person asks.
- **Check** (Scripted interaction): Scroll a live feed until a chosen item is mid-viewport, record its getBoundingClientRect().top, then wait for the first live update (a change to the list, or to the 'N new' control), at most 3 seconds, plus a 250 ms beat for it to land, pushed through the mocked transport (page.routeWebSocket, an EventSource stub, or a page.route poll response). Assert the chosen item did not move and that new items sit behind a button until clicked.
- **Passes when**: Absolute change in the chosen item's getBoundingClientRect().top is <=1 CSS px after the new item arrives, the new item is not in the list before the 'N new' control is activated, and the control's text includes the pending count.

### UI-251 Load more sends you back to the top

- **Why it fails**: “Load more” re-renders the list and resets the scroll, so the person loses the spot they were at.
- **Fix**: Append new items below the current ones, keep the scroll position, and move focus to the first new item.
- **Check** (Scripted interaction): Scroll to the end of the list, record window.scrollY and the item count, click Load more, and wait for new items. Assert scroll did not move backward and document.activeElement is or is inside the first newly added item.
- **Passes when**: window.scrollY after >= window.scrollY before (tolerance 1 CSS px), prior items remain in the DOM in the same order, and document.activeElement is, or is contained by, the first newly appended item.

### UI-252 Editing a row resets the sort

- **Why it fails**: Rename one row and the table refetches with the default sort and page, so the person loses their place.
- **Fix**: Update the edited row in place and keep sort, filters, and page as they were.
- **Check** (Scripted interaction): Sort a column, apply a filter, move to page 2, edit one row and save, then re-read the controls. Assert sort, filters and page are unchanged and the edited row is still at the same position.
- **Passes when**: After save, the sorted column's aria-sort value, every filter value, the current-page indicator (aria-current="page") and the URL query string are identical to before, and the edited row's index in the list is unchanged.

### UI-253 Autocomplete steals the Enter key

- **Why it fails**: Type “rep” and press Enter. The search runs for the first suggestion instead of what you typed.
- **Fix**: Run the typed query on Enter unless the person has moved to a suggestion with the arrow keys.
- **Check** (Scripted interaction): Type a partial query such as 'rep', wait for the suggestion list, press Enter without arrow keys, and capture the submitted query from the request or URL. Repeat with ArrowDown then Enter and capture it again.
- **Passes when**: Without arrow navigation, the submitted query string equals the typed text exactly ('rep') and no option is active (aria-activedescendant absent or empty); after ArrowDown then Enter, the submitted query equals the highlighted suggestion's text.
