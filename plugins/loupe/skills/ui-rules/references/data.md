# Tables and data

Numbers, dates, and charts that mislead or slow reading. Each rule names the defect, the fix, and one check with its pass condition.

### UI-081 Left-aligned numbers in proportional digits

- **Why it fails**: Digits of different widths, aligned left, put the decimal points all over the place.
- **Fix**: Right-align numbers and use tabular figures.
- **Check** (Rendered measurement): For each column of numeric cells, read computed text-align and font-variant-numeric, then measure the rendered width of a Range over the cell text against a same-length string of zeros in the same font. Assert right alignment and equal digit widths.
- **Passes when**: Every numeric cell has computed text-align of right (or end in an LTR page), and a text of 1s is within 0.5px of the width of the same-length text of 0s in that cell's font (proves tabular figures actually render, not just that tabular-nums is declared).
- **Also**: stylelint: declaration-property-value-disallowed-list (disallow text-align: left in numeric cell selectors)

### UI-082 Inconsistent decimals and missing units

- **Why it fails**: Mixed precision and no units make values hard to compare and easy to misread.
- **Fix**: Fix the precision per column and state the unit.
- **Check** (Rendered measurement): For every column of numeric cells, extract each cell's text and count fraction digits, and check whether the column header or every cell carries a unit or currency token. Assert one fraction-digit count per column.
- **Passes when**: All numeric cells in a column have the same number of fraction digits, and the header text or every cell in the column contains a unit, currency symbol or percent sign (unit presence is a heuristic: dimensionless counts are exempt and flagged for review).
- **Also**: eslint: no-restricted-syntax (selector for CallExpression toFixed with a non-constant argument)

### UI-083 Ambiguous numeric dates

- **Why it fails**: Is 03/04/26 the 3rd of April or the 4th of March? Half your readers will guess wrong.
- **Fix**: Spell out the month, or use ISO 8601 for technical audiences.
- **Check** (Rendered measurement): Collect the visible text of the page in each state that shows dates and match it against a numeric-date regex. Fail any match whose first two numeric parts are both 12 or less and that is not ISO 8601.
- **Passes when**: Zero matches of /\b(0?[1-9]|1[0-2])[\/.-](0?[1-9]|1[0-2])[\/.-](\d{2}|\d{4})\b/ in rendered text; ISO 8601 (YYYY-MM-DD) and spelled-out months are allowed.
- **Also**: eslint: no-restricted-syntax (selector for toLocaleDateString calls with no options argument)

### UI-084 Table jail

- **Why it fails**: Heavy borders on every cell, a dark header, and strong stripes make the grid louder than the data.
- **Fix**: Light horizontal rules, quiet headers, and white space.
- **Check** (Rendered measurement): Read computed border widths and styles for every td and th, and count cells with a visible border on all four sides. Also read the horizontal border widths.
- **Passes when**: Fail if every body cell has a visible (width > 0 and style not none) border on all four sides, or if any horizontal rule is wider than 1px. Header and stripe loudness is not mechanically measurable; review those by eye.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag border on td and th selectors)

### UI-085 Truncated column headers

- **Why it fails**: Clipped abbreviations make readers guess what each column measures.
- **Fix**: Let headers wrap onto two lines and spell them out.
- **Check** (Rendered measurement): Set the viewport to 768px wide and 320px wide, then for every th compare scrollWidth to clientWidth and read computed text-overflow. Assert no header is clipped.
- **Passes when**: scrollWidth <= clientWidth for every th at both 768px and 320px viewport widths, and no th has computed text-overflow of ellipsis while overflow is hidden.

### UI-086 Raw, unformatted numbers

- **Why it fails**: Machine values with no separators, currency, or rounding force readers to count digits.
- **Fix**: Format for people: separators, currency, percentages, sensible rounding.
- **Check** (Scripted interaction): Route the data request in Playwright to return 1234567.891, 0.4567 and 1e21 in the numeric fields, load the view, and read the rendered text of those values. Assert no raw machine formatting appears.
- **Passes when**: Rendered text contains no run of 7 or more consecutive digits, no exponent notation matching /[eE]\+\d/, and neither the raw string 1234567.891 nor 0.4567.
- **Also**: eslint: no-restricted-syntax (selector for String(number) and number.toString() in display code)

### UI-087 A bar chart whose axis doesn't start at zero

- **Why it fails**: Starting the axis at 95 makes a 2.3-point difference look like Plan B triples Plan A.
- **Fix**: Bar lengths encode value, so the axis starts at zero.
- **Check** (Rendered measurement): For a bar chart rendered as SVG or DOM bars, feed fixture values, read each bar's bounding-box length along the value axis, and compare it to its value. Canvas charts cannot be measured this way; use the chart config in a static check instead.
- **Passes when**: For every bar, bar length divided by value is the same within 1px of rounding (length proportional to value, so the baseline is zero); any bar chart whose baseline value is not 0 fails.
- **Also**: chart.js: scales.y.beginAtZero true; grep chart configuration for axis min or domain that is not 0

### UI-088 A pie chart with nine slices

- **Why it fails**: Nine similar colors and a separate legend make people match swatches instead of comparing values.
- **Fix**: A sorted bar chart with direct labels; group the long tail.
- **Check** (Rendered measurement): Count the slice elements of every pie or donut chart on the page (SVG path elements with arc commands, or the chart's own slice selector). Fail any chart over the limit.
- **Passes when**: At most 5 slices per pie or donut chart (the entry's four-or-five ceiling); anything beyond groups the tail into an Other slice or becomes a bar chart.

### UI-089 Blank cells that could mean anything

- **Why it fails**: An empty cell could mean zero, unknown, not applicable, or still loading.
- **Fix**: Say what the absence means, and never blank out a real zero.
- **Check** (Scripted interaction): Route the data request in Playwright to return rows with a null, an empty string and a numeric 0 in the same column, then read each rendered cell. Assert the three outcomes are distinct and none is silently blank.
- **Passes when**: The zero cell renders a zero value (text matches /^0([.,]0+)?$/ after unit stripping), the null and empty cells render non-empty text (dash, N/A or explanation) that differs from the zero cell, and no td has an empty trimmed textContent.

### UI-090 No sign of how the table is sorted

- **Why it fails**: The rows are sorted by amount, but no header says so, so the order looks random.
- **Fix**: Mark the sorted column and the direction, and set aria-sort so screen readers hear it too.
- **Check** (Scripted interaction): Click each sortable column header in turn, twice, and after each click read aria-sort on every th and the order of that column's cell values. Assert exactly one header reports a direction and the row order matches it.
- **Passes when**: After every click exactly one th has aria-sort of ascending or descending and all others have none or no attribute; a second click flips the value; the column's rows are sorted in the stated direction.
- **Also**: axe-core: aria-allowed-attr (validates that aria-sort is used on a permitted role)

### UI-209 Two y-axes that invent a correlation

- **Why it fails**: Revenue and support tickets share a chart with separate y-axes, each scaled so the lines overlap. The overlap is an artifact of the scaling, not a relationship.
- **Fix**: Use two small charts that share an x-axis, or index both series to 100 at the start.
- **Check** (Human judgment): Nothing mechanical shows whether an overlap is meaningful. As a pre-filter, find charts that render two value axes, for example by counting y-axis tick groups per chart, and review those.
- **Reviewer asks**: Would the two lines still appear to track each other if each axis started at zero, or does the overlap come only from how the axes are scaled?

### UI-210 A legend far from the lines it names

- **Why it fails**: The legend sits under the chart in a row of colored dots, so reading the chart means bouncing between the lines and the key.
- **Fix**: Label each line directly at its end, in the line's color.
- **Check** (Human judgment): Direct labelling quality is a visual judgment. As a pre-filter, flag charts with two or more series that have a separate legend element and no text label within 40px of a line's end.
- **Reviewer asks**: With the legend covered, can you name every line from labels placed at the lines themselves?

### UI-211 A rainbow scale for ordered data

- **Why it fails**: Rainbow colors have no natural order and uneven brightness, so yellow reads as a peak and red and violet look alike in grayscale.
- **Fix**: Use a single-hue sequential scale that runs from light to dark, so more always looks like more.
- **Check** (Rendered measurement): For a sequential chart or heatmap, read each mark's fill and its data value, convert each fill to WCAG relative luminance, sort by value and check luminance runs in one direction. A single-hue judgment still needs a human eye.
- **Passes when**: Sorted by value, relative luminance changes monotonically (no adjacent reversal greater than 0.01), so darker or lighter always means more.

### UI-212 An export that strips leading zeros

- **Why it fails**: The CSV writes ZIP codes and account numbers as bare numbers, so the spreadsheet turns 02139 into 2139 and long IDs into 4.86E+15.
- **Fix**: Export identifiers as an XLSX with text-formatted cells, or document importing the column as Text, and test the file by opening it in the spreadsheet your customers use.
- **Check** (Scripted interaction): Seed a record with ZIP 02139 and a 16-digit ID, trigger the export in Playwright, save the download, and parse the file bytes. Assert each identifier is written so a spreadsheet will treat it as text, since Excel itself cannot be driven from the browser harness.
- **Passes when**: In the downloaded file the ZIP is exactly 02139 and the ID is exactly all 16 digits, written as an Excel text-forcing value (for example ="02139") or as a text-typed cell in an XLSX, never as a bare number.

### UI-213 Printing the page prints everything but the content

- **Why it fails**: There's no print stylesheet, so the printout is two pages of navigation, a cookie banner, and a chat bubble, with the receipt on page three.
- **Fix**: Add @media print rules that hide chrome, remove backgrounds, and show link URLs where they matter.
- **Check** (Rendered measurement): Call page.emulateMedia with media print on each printable page (receipt, invoice), then check that navigation and overlay regions are hidden and that the main content starts on the first printed page, using page.pdf to get a Letter or A4 page.
- **Passes when**: Under print media, nav, [role=banner], [role=dialog] and known cookie and chat widgets compute to display none; the main content's top offset is less than one page height (1056px Letter, 1123px A4 at 96dpi); and the generated PDF has the content on page 1.

### UI-311 A schedule block with no identifying label

- **Why it fails**: A price or code alone leaves people guessing what is scheduled.
- **Fix**: Name each item on the chart or in a visible key or list.
- **Check** (Human judgment): Inspect a comparison schedule at rest, including unselected blocks. Match each block to its label.
- **Reviewer asks**: Can you tell what each block represents without selecting it?
