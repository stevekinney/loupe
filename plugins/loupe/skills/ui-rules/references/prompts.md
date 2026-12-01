# Prompts and notifications

Interruptions that ask at the wrong time, nag, or never go away. Each rule names the defect, the fix, and one check with its pass condition.

### UI-254 A permission prompt on page load

- **Why it fails**: The site asks for notifications and location the instant it opens, before anyone knows why it wants them, so most people click Block forever.
- **Fix**: Ask in context, after the person does something that needs the permission, and explain the benefit first.
- **Check** (Scripted interaction): Use page.addInitScript to wrap Notification.requestPermission, navigator.geolocation.getCurrentPosition and watchPosition, navigator.mediaDevices.getUserMedia and PushManager.prototype.subscribe so each call is recorded. Load every top-level route in a fresh context, wait for network idle without clicking anything, and assert nothing was recorded.
- **Passes when**: Zero recorded calls to the wrapped permission APIs on every route before the first user gesture.

### UI-255 A badge that never clears

- **Why it fails**: The bell shows 9+ even after every notification has been read, so the badge stops meaning anything.
- **Fix**: Clear the count when items are read, and show the real number up to a sensible cap.
- **Check** (Scripted interaction): Seed a known unread count, assert the badge text equals it, then mark every notification read and assert the badge. Also seed a count above the display cap and assert the capped format.
- **Passes when**: With 0 unread the badge element is absent or not visible and its accessible name does not mention unread items; with k unread at or below the documented cap the badge text is exactly k; above the cap it shows the cap with a plus sign (for example '9+').

### UI-256 Unsubscribing requires signing in

- **Why it fails**: The unsubscribe link leads to a login page, then a settings maze, which is also against the law in many countries.
- **Fix**: Make unsubscribe one click from the email, with no sign-in, and confirm it on the page.
- **Check** (Scripted interaction): Generate the unsubscribe link for a seeded recipient from the mail sink, open it in a fresh browser context with no cookies or storage, and follow it. Assert no redirect to a sign-in page, assert a visible confirmation, and assert the recipient's subscription state is now off.
- **Passes when**: Final URL path does not match /login|sign-?in|auth/i, the response status is 200, a confirmation message is visible after at most 1 click, and the stored subscription flag for that recipient is false. Message headers should also include List-Unsubscribe and List-Unsubscribe-Post: List-Unsubscribe=One-Click (RFC 8058).

### UI-257 Asking again right after “No”

- **Why it fails**: Decline the newsletter and the same prompt returns on the next page, and the next, until the person gives in or leaves.
- **Fix**: Remember the answer, and if you must ask again, wait weeks, not page views.
- **Check** (Scripted interaction): Trigger the prompt, decline it, then visit five further pages in the same context, reload, and open a new page in the same context, counting how often the prompt is visible. Assert a dismissal record exists in cookies or storage.
- **Passes when**: The prompt is visible 0 times across the 5 subsequent page views, the reload and the new page, and context.cookies() or localStorage holds a dismissal entry after decline.

### UI-258 An error that needs action, in a toast

- **Why it fails**: “Payment method expired” flashes for four seconds in a toast and disappears, along with the only link to fix it.
- **Fix**: Keep errors that need action on the page until resolved; save toasts for confirmations that need nothing.
- **Check** (Scripted interaction): Trigger each error state that has a fix (for example a mocked expired-payment response via page.route), install page.clock, and fast-forward 60 seconds without interacting. Assert the message and its action link are still visible and are not inside a toast container.
- **Passes when**: After page.clock.fastForward(60000) the error message and its action link/button are still visible; 60 s is well beyond the 4 s auto-dismiss described in the entry. Any auto-dismissing element (role=status/alert/aria-live) containing a[href] or a button fails.

### UI-259 A browser alert() for a routine message

- **Why it fails**: A native alert box freezes the page, can't be styled or extended, and pulls people out of what they were doing just to say “Saved”.
- **Fix**: Use an inline status or a toast for routine news; use a real dialog element when a decision is needed.
- **Check** (Source pattern): Search first-party source, excluding vendored and generated files, for native dialog calls with the pattern (?<![\w$.])(?:(?:window|globalThis|self)\.)?(?:alert|confirm)\s*\( using ripgrep -P. Treat each match as a failure unless it is inside a comment or string literal.
- **Passes when**: Zero matches of the pattern in first-party source.
- **Also**: eslint: no-alert; Playwright: page.on('dialog') counting dialogs during scripted flows

### UI-260 Notification settings that are all or nothing

- **Why it fails**: One switch turns every notification on or off, so muting marketing also mutes password resets and payment failures.
- **Fix**: Split notifications by type and channel, and keep security messages always on.
- **Check** (Scripted interaction): Open notification settings, count independent toggles, turn off every marketing control, then trigger a password reset and a payment failure and read the mail sink or notification feed. Assert both security and payment messages are still delivered.
- **Passes when**: Settings expose >=2 independent switches (input[type=checkbox] or [role=switch]) separating marketing from other categories, and with all marketing off, 100% of triggered security and payment-failure events (>=1 each) are still delivered.

### UI-261 A rating prompt in the middle of a task

- **Why it fails**: The “Enjoying the app?” prompt interrupts checkout, the worst moment to ask and a likely way to lose the sale.
- **Fix**: Ask after a success, like a delivered order, and never during a task.
- **Check** (Scripted interaction): Install a MutationObserver through page.addInitScript that records any added role=dialog, role=alertdialog, dialog[open] or element whose text matches /enjoying|rate (us|the app)|how (are we|was)|feedback|nps/i. Script each critical flow (for example checkout) to its success state, using page.clock to fast-forward past the app's prompt delay at each step, and assert nothing was recorded before success.
- **Passes when**: Zero matching elements are added between the start of each critical flow and its success state; matches after success are allowed.

### UI-262 “Leave site?” on a page with nothing to lose

- **Why it fails**: A beforeunload handler is attached to every page, so closing a read-only report triggers a scary warning about unsaved changes.
- **Fix**: Attach the warning only while a form holds unsaved edits, and remove it after saving.
- **Check** (Scripted interaction): Open each route, click a non-interactive part of the page once (Chrome only shows the prompt after user activation) without editing anything, and call page.close({ runBeforeUnload: true }) while listening for dialog events. Then edit a form field and repeat to confirm it appears, and repeat after saving to confirm it is gone. Use grep -rE 'beforeunload' as a pre-filter to find the routes to test.
- **Passes when**: Zero dialogs of type 'beforeunload' on unedited pages and after a successful save; exactly one on a page with an edited, unsaved form.

### UI-263 A cookie banner where rejecting is harder

- **Why it fails**: “Accept all” is one bright button; rejecting takes a second screen of toggles, which regulators treat as not a real choice.
- **Fix**: Give Reject all the same prominence and the same number of clicks as Accept all.
- **Check** (Scripted interaction): Load the site in a fresh context, find the Accept all and Reject all controls on the first banner view, and count clicks needed to reach each stored choice. Compare their computed font-size and getBoundingClientRect heights.
- **Passes when**: Both controls are visible on the first banner layer, each completes its choice in exactly 1 click, computed font-size is equal and bounding-box heights differ by <=1 CSS px, and after Reject all no non-essential cookies are set. This mirrors regulator guidance that refusing must be as easy as accepting.
