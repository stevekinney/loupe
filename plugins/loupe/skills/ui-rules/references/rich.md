# Rich inputs

Uploads, pickers, and specialty fields that make simple input slow or impossible. Each rule names the defect, the fix, and one check with its pass condition.

### UI-234 An upload with no progress

- **Why it fails**: A 400 MB video upload shows a spinner and nothing else, so after a minute nobody knows whether it's working or stuck.
- **Fix**: Show bytes sent, a percentage or time remaining, and a way to cancel.
- **Check** (Scripted interaction): Open a CDP session and call Network.emulateNetworkConditions with a low uploadThroughput (for example 50 KB/s), then use setInputFiles with a generated large buffer and submit. Wait until a visible <progress> or [role=progressbar] appears (or the DOM has been quiet for 1 second, at most 3 seconds) and sample it, then wait until its value rises (at most 2 seconds) and sample again. Verify a request carrying the file before judging upload feedback. A local file reader needs no upload progress. Report an apparent upload with no observed request as unverified.
- **Passes when**: Within 3 seconds of starting, a <progress> or [role=progressbar] element is visible, its value (or aria-valuenow) is strictly higher at the later sample, and a visible cancel control exists; a spinner alone fails.

### UI-235 A size limit revealed after the upload

- **Why it fails**: The 25 MB limit is checked on the server, so the person waits for the whole file to upload before learning it was too big.
- **Fix**: State the limit next to the control and check the file size in the browser before sending anything.
- **Check** (Scripted interaction): Register page.on('request') to count non-GET requests, then use setInputFiles with an in-memory buffer one byte larger than the stated limit. Assert an error appears and no upload request was sent, and assert the limit is stated in text near the control before any file is chosen.
- **Passes when**: After selecting a file of limit + 1 byte, zero POST or PUT requests are issued, a visible error (role=alert or text near the control) appears within 1 second, and the control's label or hint text states the limit (a size with a KB, MB or GB unit) before selection.

### UI-236 Reordering that only works by dragging

- **Why it fails**: The list can only be reordered by dragging, which rules out keyboard users and many people with tremors or switch devices.
- **Fix**: Add move up and move down buttons (or a menu), and announce the new position.
- **Check** (Scripted interaction): Using only keyboard events (Tab, Shift+Tab, Enter, Space, arrow keys), reach the first list item's move-down control or reorder handle and activate it. Assert the visible item order changes and that a live region announces the new position.
- **Passes when**: After keyboard-only activation, the list's item text order changes from [A, B, C] to [B, A, C] (the item moved exactly one position), and an element with aria-live or role=status contains text naming the new position.

### UI-237 A multi-select that hides what's selected

- **Why it fails**: Once closed, the control says “3 selected”, so checking which three means opening it and scrolling.
- **Fix**: Show the selections as removable chips beside or below the control.
- **Check** (Scripted interaction): Choose three options in the multi-select, close it with Escape, then read the visible text of the control's container without reopening it. Assert each chosen option's label appears there.
- **Passes when**: All three selected option labels appear in the closed control's container innerText (or in chips adjacent to it); a summary such as '3 selected' without the labels fails.

### UI-238 A date range that ends before it starts

- **Why it fails**: Nothing stops an end date earlier than the start date, so the report runs on an empty range and comes back blank.
- **Fix**: Constrain the end picker to dates after the start, and swap or flag inverted ranges.
- **Check** (Scripted interaction): Enter a start date, then an end date earlier than it, and submit. Record network requests, the end field's min attribute and any visible error.
- **Passes when**: At least one holds: the end input's min attribute equals the start value, or a visible error (role=alert or aria-invalid=true on the end field) appears and no request carrying the inverted range is sent, or the two values are swapped; a request sent with end < start fails.

### UI-239 A slider for an exact number

- **Why it fails**: Setting a budget of exactly $350 with a slider means nudging pixels, and many slider widgets skip values entirely.
- **Fix**: Pair the slider with a number field, or use the field alone when the value must be precise.
- **Check** (Human judgment): Use dom to list every input[type=range] and [role=slider] and whether a number or text input in the same field group shares its value, then review those without a paired input.
- **Reviewer asks**: For each slider whose value must be exact (such as a budget), can the person type that exact value into a paired field instead of dragging?

### UI-240 Scrolling the page changes a number field

- **Why it fails**: With a number input focused, the scroll wheel changes its value instead of scrolling, so a quantity of 2 quietly becomes 7.
- **Fix**: Use type=\"text\" with inputmode=\"numeric\" for values that aren't amounts to nudge, or blur the field on wheel.
- **Check** (Scripted interaction): In Chromium focus each editable number input in an isolated test session. Verify that the wheel reaches it, observe input and change events, then blur. Compare with the initial value throughout, including transient edits.
- **Passes when**: The value stays unchanged through the wheel event and blur. Disabled and read-only controls cannot establish a pass.

### UI-241 A character limit you discover by hitting it

- **Why it fails**: The bio has a 160-character limit, but the counter appears only once you've gone over, after the person has written their best line.
- **Fix**: Show the limit up front and count down as people type, with a polite live region near the end.
- **Check** (Scripted interaction): For every input and textarea with a maxlength attribute, before typing, assert a visible counter element (found via aria-describedby or an adjacent sibling) states the limit or remaining count. Then type one character and assert the count decreases by one.
- **Passes when**: Before any input, a visible element near each maxlength field shows a number equal to the maxlength or the remaining count; after typing one character, the displayed remaining count drops by exactly 1.
- **Also**: Static pre-filter: grep `maxlength=` and flag fields with no aria-describedby

### UI-242 One-time code boxes that break paste

- **Why it fails**: Paste the code 482913 into the first box below. Only the 4 lands, because each box holds one character.
- **Fix**: Use one input with autocomplete=\"one-time-code\" and inputmode=\"numeric\". Style it to look spaced if you like.
- **Check** (Scripted interaction): Focus the first code box and dispatch a paste event (ClipboardEvent with a DataTransfer containing '482913'). Concatenate the values of all code inputs in the group and also check the field's autocomplete attribute.
- **Passes when**: The joined values of the code inputs equal the pasted code '482913', and the field has autocomplete="one-time-code"; a group of single-character maxlength=1 boxes where only the first digit lands fails.
- **Also**: Static pre-filter: grep for `autocomplete="one-time-code"` and for 4 or more adjacent inputs with `maxlength="1"`

### UI-243 A time picker with every minute in it

- **Why it fails**: The time dropdown lists all 1,440 minutes of the day, so picking 2:30 PM means scrolling through 870 options.
- **Fix**: Let people type the time, and offer common choices in sensible steps.
- **Check** (Rendered measurement): For every select element whose option labels look like clock times, count its option elements; also read the step attribute of input[type=time] fields.
- **Passes when**: Each time select has <= 96 options (a 24-hour day in 15-minute steps) or is replaced by a typeable input or combobox; input[type=time] has step >= 900 seconds or accepts typing.

### UI-305 A color field that shows no color

- **Why it fails**: Nobody can read “oklch(0.62 0.19 259)” as a blue, and a picker kept somewhere else looks like a second setting.
- **Fix**: Put a swatch of the value inside the field and open the picker from it. Keep the text as it was typed.
- **Check** (Rendered measurement): For each visible text field whose value is a hex or functional CSS color, look at the elements that belong to that field alone, within 120px of it, for one that paints the same color. A closed picker shows nothing.
- **Passes when**: Every field that holds a color has that color painted beside it.

### UI-308 A level you can only type

- **Why it fails**: A volume or an opacity is set by feel, and a bare number field makes people type a guess, look, and type again.
- **Fix**: Put a slider or knob beside the number field and keep the two in step. Keep the field for an exact value (UI-239).
- **Check** (Rendered measurement): For each visible, editable number field with a minimum, a maximum and a name for a level (volume, opacity, brightness, mix, gain), look for a slider that works and is closer to it than to any other such field: one named for the same level, or one within 120px that names no level.
- **Passes when**: Every such field has its own working range input or slider role.
