# Data integrity

Numbers that are formatted, sorted, or masked into something untrue. Each rule names the defect, the fix, and one check with its pass condition.

### UI-199 A real zero shown as missing

- **Why it fails**: The code treats 0 as falsy, so “no failed payments” renders as a dash, which reads as “unknown”.
- **Fix**: Check for null or undefined, not falsiness. A zero is a value; show it.
- **Check** (Scripted interaction): Mock the data source so a metric is `0` (and a second metric is `null`), then read the rendered text for each. Assert the zero renders as a number and the null renders as the missing-value placeholder.
- **Passes when**: A value of 0 renders the text `0` (formatted, for example `$0.00` or `0%`), never a dash or empty string; `null` and `undefined` render the placeholder.
- **Also**: eslint: no-implicit-coercion

### UI-200 Numbers sorted like words

- **Why it fails**: Click Sort. The numbers are compared as strings, so 100 lands before 25 and 9 lands last.
- **Fix**: Sort on the numeric value, or use Intl.Collator with numeric: true for labels that contain numbers.
- **Check** (Scripted interaction): Seed a column with 2, 10, 100 and 9, click the sort header, read the cell texts in order and parse them. Click again for descending.
- **Passes when**: Parsed values are strictly ascending (2, 9, 10, 100) after the first sort and strictly descending after the second.

### UI-201 A sort arrow that points the wrong way

- **Why it fails**: The header says ascending, but the rows run from largest to smallest.
- **Fix**: Set the arrow and aria-sort from the same state that sorted the rows.
- **Check** (Scripted interaction): Click the sort header repeatedly and after each click read the header's `aria-sort`, the arrow's direction, and the first and last row values. Assert all three agree.
- **Passes when**: When `aria-sort="ascending"`, the first row's value is no greater than the last row's and the arrow indicates ascending; when `descending`, the reverse. Other sortable headers have `aria-sort="none"` or none.

### UI-202 A masked number that shows every digit

- **Why it fails**: The account number is masked on the card, but the receipt line below prints all sixteen digits.
- **Fix**: Mask on the server, so the full number never reaches the page, and use the same mask everywhere.
- **Check** (Scripted interaction): Seed an account with a known full number, load every screen that shows it, and record all response bodies with `page.on('response')` and the page's rendered text and attributes. Search them for the full digit run, with and without separators.
- **Passes when**: The full number appears in zero response bodies and zero rendered text nodes or attributes; every screen shows the identical mask format (for example last four digits only).

### UI-203 A percentage with no base

- **Why it fails**: “Up 200%” sounds like a surge. It was 3 sign-ups going to 9.
- **Fix**: Show the counts next to the percentage whenever the base is small or matters.
- **Check** (Human judgment): As a pre-filter, extract every text node matching `\d+(\.\d+)?%` and list it next to the nearest numbers in the same container. Review the list where a base is small.
- **Reviewer asks**: For each percentage change shown, can the reader see the underlying counts (such as 3 to 9) whenever the base is small enough that one unit would move the percentage noticeably?

### UI-204 A negative amount that lost its sign

- **Why it fails**: The refund shows as $25.00 in red. Without color, or with a screen reader, it reads as a charge.
- **Fix**: Keep the minus sign (−$25.00) or say “refund”. Color can reinforce the sign, not replace it.
- **Check** (Scripted interaction): Seed a refund and a negative balance, load the screen, and read each amount's text content with all colour styling ignored. Assert it carries a sign or a word.
- **Passes when**: The text of each negative amount begins with a minus sign (U+2212 or hyphen-minus) or is wrapped in parentheses, or is accompanied in the same text by the word refund or credit; it never equals the unsigned positive formatting.
- **Also**: eslint: no-restricted-properties for Math.abs on display values

### UI-205 Decimal hours shown as a clock time

- **Why it fails**: 1.5 hours was formatted by gluing the decimal onto a colon, so the timesheet says 1:50 for an hour and a half.
- **Fix**: Convert to hours and minutes before formatting, and label the units: 1 h 30 min.
- **Check** (Scripted interaction): Seed durations of 1.5, 0.25 and 2.75 hours and read the rendered text for each.
- **Passes when**: The text equals `1 h 30 min`, `15 min` and `2 h 45 min` respectively (or the product's labelled hours-and-minutes equivalent), and no value renders in `H:MM` form unless it is explicitly a clock time.

### UI-206 An amount split from its unit

- **Why it fails**: In a narrow card, the line breaks between 120 and “minutes”, so the number and its unit end up on different lines.
- **Fix**: Join the number and unit with a non-breaking space, or wrap the pair in white-space: nowrap.
- **Check** (Rendered measurement): At viewport widths of 320px and 200% text zoom, find text nodes matching a number (or a clock time such as 9:00), whitespace and a unit word (including AM and PM), and use `Range.getClientRects` on the last character of the number and the first character of the unit. Fail each pair whose rects sit on different lines.
- **Passes when**: For every number-unit pair, the tops of the two character rects differ by less than half the line height (same line) at 320 CSS px width; a pair joined by U+00A0 or inside `white-space: nowrap` cannot fail.

### UI-207 Bold cells pretending to be headers

- **Why it fails**: The headers are ordinary cells in bold, so a screen reader can't tell which column or row a number belongs to.
- **Fix**: Use th with scope=\"col\" for column headers and scope=\"row\" for row headers.
- **Check** (Rendered measurement): For each data table, fail it if it has no `th`, or if any `td` in the first row or first column has computed `font-weight` of 600 or more. Confirm each `th` has data cells to describe.
- **Passes when**: Every data table (one not marked `role=presentation`) has `th` elements for its column or row headers, and zero bold `td` cells act as headers in the first row or column.
- **Also**: axe-core: td-has-header (only checks tables larger than 3x3); axe-core: th-has-data-cells; axe-core: scope-attr-valid

### UI-208 Column headers that don't line up with their values

- **Why it fails**: The numbers are right-aligned, but their header is left-aligned, so the label floats over the wrong part of the column.
- **Fix**: Align each header the same way as the values beneath it.
- **Check** (Rendered measurement): For each table column, compare the computed `text-align` of its header cell with the computed `text-align` of its body cells, resolving `start` and `end` against the element's `direction`. Skip tables using `colspan` or `rowspan`.
- **Passes when**: Every header's resolved alignment equals the alignment of its column's body cells; a numeric column with a left-aligned header fails.
- **Also**: stylelint: declaration-property-value-disallowed-list
