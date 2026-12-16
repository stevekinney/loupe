# Anti-patterns

Designs that work against the person using them. Each rule names the defect, the fix, and one check with its pass condition.

### UI-091 Confirmshaming

- **Why it fails**: The decline link guilt-trips people into accepting.
- **Fix**: Offer a neutral way to say no.
- **Check** (Human judgment): No mechanical check is reliable for tone. As a pre-filter, grep source copy and rendered decline controls for first-person guilt phrasing such as /\bno thanks?,? I\b/i and text like I hate or I don't want to save.
- **Reviewer asks**: Does every decline option state the choice neutrally, without guilt, insult or self-deprecating wording?

### UI-092 Pre-checked consent

- **Why it fails**: Opt-ins that start checked count inattention as consent, and in many places that's unlawful.
- **Fix**: Leave optional consent unchecked.
- **Check** (Rendered measurement): Load the form in a fresh browser context with no stored state and query every checkbox and radio whose name, id or label matches consent, newsletter, marketing, subscribe or share. Assert none is checked on load.
- **Passes when**: For every optional-consent input, input.checked === false on first load in a fresh context (strictly necessary, disabled cookie categories are exempt). Any checked or defaultChecked in source for optional consent also fails.
- **Also**: grep for checked and defaultChecked on consent inputs

### UI-093 A buried cancel path

- **Why it fails**: Keeping the plan gets a big button; cancelling gets faint, tiny text.
- **Fix**: Give both choices equal weight.
- **Check** (Human judgment): Equal weight is a visual and flow judgment. As a pre-filter, measure the keep and cancel controls' bounding boxes, font sizes and text contrast in Playwright, and count clicks from the account page to the cancellation confirmation versus clicks to sign up.
- **Reviewer asks**: Do keeping the plan and cancelling it have comparable visual weight and a comparable number of steps?

### UI-094 Fake urgency

- **Why it fails**: Invented stock warnings, viewer counts, and countdown timers pressure people instead of informing them.
- **Fix**: State real availability and real deadlines.
- **Check** (Scripted interaction): Install Playwright's clock at a fixed time, read the countdown, then in a second fresh context set the clock one hour later and read it again. Assert the remaining time moved with real time and does not reset on reload.
- **Passes when**: The remaining time shown one hour later is lower by 3600s plus or minus 60s (or the offer is ended); two fresh contexts at the same clock time show the same remaining time; and no Math.random call sits within 10 lines of text matching /viewing|watching|left in stock/i.

### UI-095 Double negatives in opt-outs

- **Why it fails**: "Uncheck to not stop receiving" takes three readings, and most people get it wrong.
- **Fix**: Phrase choices positively, and leave them unchecked.
- **Check** (Human judgment): Whether a label reads clearly is a judgment. As a pre-filter, grep checkbox labels for negation combined with an instruction to uncheck, such as /(don'?t|do not|not).*(uncheck|unsubscribe|opt[- ]?out)|uncheck to/i.
- **Reviewer asks**: Can you tell what ticking each opt-out control does after reading its label once, without negating a negation?

### UI-096 A newsletter popup on arrival

- **Why it fails**: The popup covers the article before the reader has seen a sentence of it.
- **Fix**: Offer the signup inline, after the content has earned it.
- **Check** (Scripted interaction): Open the page in a fresh context, advance Playwright's clock by 10 seconds without interacting, and inspect for dialogs and fixed overlays. Assert the reading area is unobstructed.
- **Passes when**: Within 10 seconds (the check's own observation window) there is no visible dialog[open], [role=dialog], [role=alertdialog] or [aria-modal=true], and elementFromPoint at the viewport center has no ancestor with computed position fixed.

### UI-097 A disabled submit with no reason

- **Why it fails**: The button is grayed out and nothing says what's missing.
- **Fix**: Keep it enabled and point to the missing field on submit, or list what's left.
- **Check** (Rendered measurement): Load the form with every field empty and inspect the submit control's disabled state, aria-disabled and aria-describedby. Assert it is enabled, or that a visible reason is linked to it.
- **Passes when**: The submit control is not disabled and has aria-disabled not equal to true; or aria-describedby resolves to an element with non-empty visible text naming what is missing.

### UI-098 Key information in an autoplaying carousel

- **Why it fails**: The one fact people need is on slide 4, and it rotates away before they can read it.
- **Fix**: Show the important things all at once.
- **Check** (Scripted interaction): Install Playwright's clock, load the page without interacting, advance 30 seconds, and compare the carousel's visible slide before and after. If it changed, look for a pause or stop control, activate it, and advance another 30 seconds; repeat under prefers-reduced-motion: reduce.
- **Passes when**: If content changes without user input and is moving for more than 5 seconds, a visible pause or stop control exists (WCAG 2.2.2 Pause, Stop, Hide), activating it stops all changes for 30 seconds, and with reduced motion emulated the slide does not auto-advance.

### UI-099 Fees revealed at the last step

- **Why it fails**: The listing says $29, and three steps later the total is $41.75.
- **Fix**: Show the all-in price from the start.
- **Check** (Scripted interaction): Drive the purchase flow in Playwright from the listing to the final confirmation step, recording the first price displayed and the final total. Assert they match.
- **Passes when**: The final total equals the first displayed price to the cent for the same item and options; any mandatory fee that only appears at a later step fails (taxes calculated from a not-yet-entered address are the only permitted difference and must be labeled as such).

### UI-100 Blocking paste in password fields

- **Why it fails**: Blocking paste breaks password managers and pushes people toward short passwords they can type. Try pasting.
- **Fix**: Allow paste, and offer a way to show the password.
- **Check** (Scripted interaction): Grant clipboard permissions, write a known string to the clipboard, focus the password field and press the platform paste shortcut (do not use fill, which fires no paste event). Assert the value arrives and the paste event is not cancelled.
- **Passes when**: input.value equals the pasted string after a native paste, and a listener on the paste event observes event.defaultPrevented === false.
- **Also**: grep for onpaste handlers or paste listeners that call preventDefault or return false

### UI-286 A hint where the action should be

- **Why it fails**: A line such as “Change a value to save” stands where a Save button belongs, so the person is told how to reach an action that isn't there and can't tell whether the page saves itself.
- **Fix**: Show the action. Put a Save button in the form and keep it enabled (see UI-097), or save on change and say so with a status line such as “Saved”.
- **Check** (Rendered measurement): For each visible text element whose words tell the person to do something before they can save, submit or apply (a verb such as change, edit, update, enter, fill, select or add, then “to save”, “to submit” or “to apply”), find its form, or the nearest ancestor that holds a field. Look in that container for a visible button or submit input named save, submit, apply, update, continue, done or confirm.
- **Passes when**: Every container with such a hint also holds a visible save, submit or apply control.
