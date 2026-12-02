# State and timing

Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. Each rule names the defect, the fix, and one check with its pass condition.

### UI-189 An old search result overwrites the new one

- **Why it fails**: Click the button to type “rep”. The request for “re” is slower and lands last, replacing the right results with stale ones.
- **Fix**: Tag each request and ignore any response that isn't for the latest query, or cancel the old request with an AbortController.
- **Check** (Scripted interaction): Use `page.route` to hold the response for the first query until the response for the second query has been fulfilled, then release the first. Assert the displayed results match the second query after both settle.
- **Passes when**: After both responses have arrived, in either order, the rendered results and the input value both correspond to the most recent query.

### UI-190 Saved, until the save fails

- **Why it fails**: The screen says Saved the moment you click, then the request fails, and nothing takes the message back.
- **Fix**: Show Saving while the request runs. If it fails, replace the status with the failure, and keep the changes so the person can retry.
- **Check** (Scripted interaction): Route the save request to a delayed response and then a 500 (and a network abort in a second run). Record the status text at the start, while the request is pending, and after the failure.
- **Passes when**: The status never reads Saved (or equivalent) before a success response arrives; after a failure it shows an error message, the edited values remain in the fields, and a retry action is available.

### UI-191 Undo brings back the wrong thing

- **Why it fails**: Remove Invoices, then click Undo. The list gets a second Quarterly report, and Invoices stays gone.
- **Fix**: Undo restores the exact record that was removed, in its old position.
- **Check** (Scripted interaction): Seed a list of five records, delete the third, press Undo, and compare the list. Repeat with two deletions queued and undo each.
- **Passes when**: After Undo, the restored record has the same id and content as the deleted one and sits at its original index (third of five); with two deletions, each Undo restores the most recent removal exactly.

### UI-192 Back throws away your edit without asking

- **Why it fails**: Change the title, then click Back. The edit is silently gone.
- **Fix**: When there are unsaved changes, ask before leaving, and offer to keep editing.
- **Check** (Scripted interaction): Change a field, then trigger leaving by clicking an in-app navigation link, calling `page.goBack()` and calling `page.goto` to another URL, listening for `dialog` events. Repeat once with no edit.
- **Passes when**: With unsaved edits, each leave attempt shows a confirmation (a `beforeunload` dialog or a visible in-app confirm) offering to keep editing, and the URL and field value are unchanged until the person confirms; with no edit, no confirmation appears.

### UI-193 A result count that doesn't follow the filter

- **Why it fails**: Click Unpaid. The list narrows to one invoice, but the count still says 3 results.
- **Fix**: Compute the count from the same filtered data the list renders.
- **Check** (Scripted interaction): Apply each filter and filter combination, including one that matches nothing, and compare the number in the count label with the number of rendered result rows.
- **Passes when**: The number in the count label equals the number of rendered result rows after every filter change, including 0 for an empty result.

### UI-194 Progress past 100%

- **Why it fails**: A retry counted some files twice, so the bar says 12 of 10 and overflows its track.
- **Fix**: Clamp progress to its range, count completed items rather than events, and say what's happening near the end.
- **Check** (Scripted interaction): Mock the progress source to deliver duplicate, retried and out-of-order events (for example 12 completion events for 10 files). Read the progressbar's `aria-valuenow` and `aria-valuemax`, the displayed text, and the fill element's width against its track.
- **Passes when**: `aria-valuenow` is between 0 and `aria-valuemax` inclusive at every step, the displayed text never shows a completed count above the total, and the fill element's `getBoundingClientRect().width` is no greater than its track's.

### UI-195 An error that vanishes when you click anything

- **Why it fails**: Click “Show comments”. The upload is still broken, but the error disappears because any click cleared it.
- **Fix**: Keep an error visible until the problem is fixed or the person dismisses it.
- **Check** (Scripted interaction): Trigger an error, then click an unrelated control, press Tab, scroll, and advance the clock with `page.clock.fastForward` well past any toast timeout. Assert the error stays visible after each step until the problem is fixed or its dismiss control is used.
- **Passes when**: The error element remains visible after every unrelated click, Tab press, scroll and 60 seconds of simulated time, and disappears only when the cause is fixed or the dismiss control is activated.

### UI-196 Looks disabled, but still works

- **Why it fails**: The button was greyed out with a class, not disabled. Click it and the half-finished report is published.
- **Fix**: Disable it for real, and say what's missing. Better still, keep it enabled and explain on click.
- **Check** (Scripted interaction): Find controls that look disabled (computed `cursor: not-allowed`, `opacity` below 1, or a class containing `disabled`) but are not `:disabled`, click each, and record network requests and state changes. A control that is not natively disabled must set `aria-disabled="true"` and ignore activation.
- **Passes when**: Every control that looks disabled is either natively `:disabled` or has `aria-disabled="true"`, and clicking it or pressing Enter or Space on it causes zero requests and zero state changes (or shows the explanation).
- **Also**: eslint-plugin-jsx-a11y: aria-proptypes

### UI-197 A spinner that outlives the request

- **Why it fails**: The request failed two minutes ago, but nobody handled the error, so the spinner turns forever.
- **Fix**: Handle failure and timeout as states of their own, with a message and a retry.
- **Check** (Scripted interaction): The writer's rewording stands: the 1 second after the failure is measured on the page's own clock (page.clock.runFor in 100 ms steps), not wall-clock time; the clock is installed before the reload so load-time timers are on it, and no timer is advanced between delivering the failure and the start of the window.
- **Passes when**: After a failed response the spinner element count is 0 within 1 second and a retry control is visible; for a hang, the same holds once simulated time passes the product's stated timeout.

### UI-198 The list ignores the edit you just made

- **Why it fails**: The toast confirms the rename, but the list still shows the old name until you refresh.
- **Fix**: Update the list from the save response (or refetch it), and briefly highlight the changed row.
- **Check** (Scripted interaction): Rename or edit a record, wait for the success confirmation, and read that record's value in the list without reloading. Run once with the response delayed.
- **Passes when**: The list shows the new value as soon as the success confirmation appears, with no page reload, and no stale value remains anywhere on the page.
