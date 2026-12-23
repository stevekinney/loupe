# Typography

Text that is harder to read than it needs to be. Each rule names the defect, the fix, and one check with its pass condition.

### UI-021 Lines that run far too long

- **Why it fails**: At 120 or more characters a line, the eye loses its place on the way back to the next line.
- **Fix**: Cap running text near 65 characters.
- **Check** (Rendered measurement): At a 1440px viewport, for every paragraph over 200 characters, group its characters by Range rect top to count characters per rendered line.
- **Passes when**: No rendered line exceeds 75 characters (the upper end of the 45-75 range typographers use; WCAG 1.4.8 sets 80 as the hard limit). Target 65.
- **Also**: stylelint: declaration-property-value-disallowed-list (flag max-width values above 75ch on prose)

### UI-022 Cramped line height

- **Why it fails**: line-height: 1 stacks ascenders into descenders and turns the paragraph into a wall.
- **Fix**: Body text wants a line height between 1.4 and 1.6.
- **Check** (Rendered measurement): For every body-text paragraph, compute line height divided by font size, using line pitch from Range rects when line-height is normal.
- **Passes when**: Ratio between 1.4 and 1.6 inclusive for body text (WCAG 1.4.12 separately requires content to survive a 1.5 line height).
- **Also**: stylelint: declaration-property-value-disallowed-list (flag line-height: 1 on text)

### UI-023 Long passages in all caps

- **Why it fails**: Capitals erase word shapes, so long text reads slower and sounds like shouting.
- **Fix**: Sentence case for sentences; save caps for short, letter-spaced labels.
- **Check** (Rendered measurement): Find every element whose computed text-transform is uppercase or whose text is all capitals, and count its words.
- **Passes when**: At most 3 words per uppercase element. No standard sets this number, so it is a tunable default for what counts as a short label.
- **Also**: stylelint: declaration-property-value-disallowed-list ({"text-transform": ["uppercase"]})

### UI-024 Hierarchy soup

- **Why it fails**: Five sizes, three weights, and two accent colors with no system, so nothing reads as most important.
- **Fix**: A short scale: one title, one body size, one muted size for metadata.
- **Check** (Rendered measurement): Count distinct size and weight pairs for visible text. Check the shared navigation and page chrome together, then all content together including nested headings, navigation and loose text.
- **Passes when**: At most six pairs in either group unless the project explicitly sets a type hierarchy limit in the Values section of ui.rules.md. Never reset the count for each card or section.

### UI-025 Centered paragraphs

- **Why it fails**: Centered text gives every line a different starting point, so the eye hunts for each one.
- **Fix**: Left-align anything longer than two lines.
- **Check** (Rendered measurement): Find every text block with computed text-align center and count its rendered lines (distinct Range rect tops) at 375px and 1280px.
- **Passes when**: No centered text block spans more than 2 lines at either width.

### UI-026 A one-word widow under a headline

- **Why it fails**: A single word stranded on the last line of a headline looks like a mistake.
- **Fix**: text-wrap: balance evens out the lines.
- **Check** (Rendered measurement): At widths of 320, 375, 768, 1024 and 1280px, split each heading into words, group the words by Range rect top, and count the words on the last line. An identifier set as code may hold the last line alone.
- **Passes when**: For any heading wrapping to 2 or more lines, the last line holds at least 2 words.
- **Also**: stylelint: declaration-property-value-allowed-list (require text-wrap: balance on headings)

### UI-027 Underlines on text that isn't a link

- **Why it fails**: Underlined emphasis looks clickable, and the real link has no underline at all.
- **Fix**: Underline only links; emphasize with weight or italics.
- **Check** (Rendered measurement): Query every element whose computed text-decoration-line includes underline and check it is an a[href]. Also check inline links inside paragraphs are underlined.
- **Passes when**: Zero underlined elements that are not a[href] (a documented allowlist such as abbr[title] and ins is the only exception), and every a[href] inside running text has an underline.
- **Also**: axe-core: link-in-text-block

### UI-028 Justified text with rivers

- **Why it fails**: Justifying a narrow column stretches word spacing into gaps that run down the paragraph.
- **Fix**: Left-align narrow columns.
- **Check** (Human judgment): List every element with computed text-align justify and render it at a 300px column width as a pre-filter. No reliable mechanical measure of rivers exists, so a reviewer must look at the rendered text.
- **Reviewer asks**: Looking at each justified paragraph at a 300px column, are there no wide word gaps lining up down the text?
- **Also**: stylelint: declaration-property-value-disallowed-list ({"text-align": ["justify"]})

### UI-029 A missing web font falls back to Times

- **Why it fails**: The brand font failed to load and the stack had no sans-serif fallback, so the interface renders in a serif.
- **Fix**: End every font stack with a generic family that matches the design.
- **Check** (Source pattern): Scan every stylesheet and inline style for font-family declarations whose last family is not a generic keyword.
- **Passes when**: Zero font-family declarations whose final entry is not one of serif, sans-serif, monospace, system-ui, ui-*, cursive, fantasy, math, emoji, fangsong. Pattern for lists: font-family\s*:[^;}]*,\s*(?!serif\b|sans-serif\b|monospace\b|system-ui\b|ui-[a-z-]+\b|cursive\b|fantasy\b|math\b|emoji\b|fangsong\b)[^,;}]+\s*(;|\}) and for a single family: font-family\s*:\s*[^,;}]+\s*(;|\}).
- **Also**: stylelint: font-family-no-missing-generic-family-keyword

### UI-030 Straight quotes and double hyphens

- **Why it fails**: Typewriter quotes, -- and ... look unfinished in display text.
- **Fix**: Use curly quotes, real dashes, and the ellipsis character.
- **Check** (Rendered measurement): Collect visible text nodes, excluding code, pre, kbd, samp, script and style, and test them against a typographic pattern.
- **Passes when**: Zero matches of /["']|\s--\s|\.\.\./ in prose text nodes.
- **Also**: eslint-plugin-react: react/no-unescaped-entities

### UI-274 A label that breaks in the middle of a word

- **Why it fails**: A narrow column or an icon can squeeze the last letter of a control label onto a second line. The box grows, so an overflow check still passes.
- **Fix**: Give ordinary words their intrinsic width. Let phrases wrap between words. Shrink decorative artwork or stack the label above the value before space runs out.
- **Check** (Rendered measurement): For labels, two-cell rows, buttons, links, disclosures and semantic controls including tabs and options, take every ordinary word, read its Range client rects, and count the rendered lines they fall on. Skip text in code, kbd, samp and pre, any word that is not all letters or has a lowercase-to-uppercase step, and scripts written without spaces between words (Chinese, Japanese, Korean, Thai).
- **Passes when**: Every ordinary word in a label or control sits on one rendered line. Text hyphenated on purpose (`hyphens: auto`, or a soft hyphen in the word) is exempt.

### UI-275 A column so narrow it fits a word or two a line

- **Why it fails**: A button and a badge take most of the row, so the sentence between them is squeezed into a strip that fits a word or two on each line.
- **Fix**: Give the text the width: stack the row, let the neighbour drop below, or set a min-width on the text so it wraps before it is squeezed.
- **Check** (Rendered measurement): For each block of running text, group its ordinary words by rendered line using Range client rects, and count the lines that hold exactly one word. For a sentence that shares a full row with a button, or a link drawn as one, and at most two other short items, also compare its width with the row's. Skip text in code, kbd, samp and pre, words that are not all letters or have a lowercase-to-uppercase step, scripts written without spaces between words (Chinese, Japanese, Korean, Thai), and blocks whose lines are set by `<br>` or preformatted white space.
- **Passes when**: No block of text with 4 or more rendered lines has 75% or more of them holding exactly one ordinary word. No sentence of 8 or more words beside a button, in a row at least 85% full that would widen the sentence if it could, has under half of the row's width while it wraps onto 4 or more lines averaging 3 words or fewer.

### UI-279 Punctuation stranded on a line of its own

- **Why it fails**: When a long token (a URL, a hash, a quoted string) fills the row, the comma, full stop or closing bracket that follows it has nowhere to go and wraps onto a line by itself. A lone comma on a line reads as a rendering glitch, and in a code block it looks like a line of source that is not there.
- **Fix**: Let the long line scroll (white-space: pre with overflow-x: auto) instead of wrapping a code block, or give the token a break opportunity before its last characters so the punctuation travels with a piece of the word. Do not rely on overflow-wrap: anywhere or word-break alone for text that ends in punctuation.
- **Check** (Rendered measurement): In every block of visible text, including pre and code with `white-space: pre-wrap`, find each run of closing punctuation (a comma, full stop, semicolon, colon, closing bracket, brace or parenthesis, or a quote) and use `Range.getClientRects` on its characters and on the visible character before and after it. At 320px as well as at desktop width, fail a run that starts a rendered line and ends it. A run that starts a line because the source put it there (a `}` after a newline in preformatted text, or after a `<br>`) is not a failure.
- **Passes when**: Zero rendered lines whose only visible content is closing punctuation and that the source did not start itself.
