# The Loupe catalog

Every defect Loupe looks for: 263 rules in 25 areas. Each row names the defect, why it fails the person using the screen, and the fix. This page is generated from `src/catalog/defects.json`; don't edit it by hand.

To see the defects rendered, open `fixtures/specimens.html` from a checkout in a browser. It shows every rule as a planted defect on the left beside its fixed control on the right.

## How each rule is checked

| Check | Rules |
| :-- | --: |
| Source pattern | 14 |
| Rendered measurement | 98 |
| Accessibility engine | 7 |
| Scripted interaction | 114 |
| Human judgment | 30 |

A source pattern is a search over the changed files. A rendered measurement reads values from the page in a real browser. An accessibility engine check is a named axe-core rule. A scripted interaction drives the page with keyboard, pointer, network or clock, then asserts. A human judgment is a yes-or-no question a reviewer answers from the rendered screen.

## Areas

| Area | Rules | Covers |
| :-- | --: | :-- |
| [Overflow and clipping](#overflow-and-clipping) | 11 | Content that escapes, gets cut off, or pushes its neighbors around. |
| [Alignment and spacing](#alignment-and-spacing) | 12 | Edges, gaps, and rhythm that drift because nothing shared a system. |
| [Typography](#typography) | 10 | Text that is harder to read than it needs to be. |
| [Color and contrast](#color-and-contrast) | 10 | Color that hides information or carries it alone. |
| [Forms](#forms) | 10 | Inputs that make people guess, retype, or fail. |
| [Buttons and controls](#buttons-and-controls) | 10 | Actions that are hard to find, hit, or trust. |
| [Feedback and states](#feedback-and-states) | 10 | Empty, loading, saving, and error moments left unhandled. |
| [Navigation and layout](#navigation-and-layout) | 15 | Wayfinding and page chrome that get in the way. |
| [Tables and data](#tables-and-data) | 15 | Numbers, dates, and charts that mislead or slow reading. |
| [Anti-patterns](#anti-patterns) | 10 | Designs that work against the person using them. |
| [Modals and overlays](#modals-and-overlays) | 10 | Layers that trap people, cover things, or throw away their work. |
| [Accessibility](#accessibility) | 10 | Interfaces that only work for people who see, point, and move like the designer. |
| [Touch and mobile](#touch-and-mobile) | 10 | Desktop assumptions that fall apart on a phone. |
| [Internationalization](#internationalization) | 10 | Text, names, and numbers that only work in one language or country. |
| [Images and media](#images-and-media) | 10 | Pictures, video, and icons that crop, blur, blare, or clash. |
| [Microcopy](#microcopy) | 10 | Words in the interface that confuse, blame, or say nothing. |
| [Keyboard and focus](#keyboard-and-focus) | 10 | Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. |
| [Form mechanics](#form-mechanics) | 10 | Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. |
| [State and timing](#state-and-timing) | 10 | Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. |
| [Data integrity](#data-integrity) | 10 | Numbers that are formatted, sorted, or masked into something untrue. |
| [Zoom and display settings](#zoom-and-display-settings) | 10 | Layouts that break when people zoom, enlarge text, or turn on high contrast. |
| [Layers and scrolling](#layers-and-scrolling) | 10 | Stacking, sticking, and scrolling that behave differently from what anyone intended. |
| [Rich inputs](#rich-inputs) | 10 | Uploads, pickers, and specialty fields that make simple input slow or impossible. |
| [Search and lists](#search-and-lists) | 10 | Finding, filtering, and acting on many items at once. |
| [Prompts and notifications](#prompts-and-notifications) | 10 | Interruptions that ask at the wrong time, nag, or never go away. |

## Overflow and clipping

Content that escapes, gets cut off, or pushes its neighbors around. The checks and pass conditions are in the [Overflow and clipping card](plugins/loupe/skills/ui-rules/references/overflow.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-001 | Long strings break out of their container | An unbroken email address has no place to wrap, so it spills past the card edge. | overflow-wrap: anywhere lets long tokens break inside the box. | Rendered measurement |
| UI-002 | Fixed-width buttons clip their labels | A hard-coded width fits the label in the mockup and nothing else: longer copy, translations, or bigger text. | Size buttons with padding and let the label set the width. | Rendered measurement |
| UI-003 | Hard clipping hides the part that matters | overflow: hidden alone cuts text mid-letter, and here it hides the only part that tells the files apart. | Truncate in the middle with an ellipsis so the distinguishing end stays visible, and keep the full name in a tooltip. | Rendered measurement |
| UI-004 | A fixed height slices through a line | The card height isn't a multiple of the line height, so the third line is cut in half. | Clamp to whole lines and give people a way to read the rest. | Rendered measurement |
| UI-005 | A 100vw element makes the page scroll sideways | 100vw counts the scrollbar and ignores the parent's padding, so the banner pokes past the page and a horizontal scrollbar appears. | width: 100% (or no width at all) respects the container. | Rendered measurement |
| UI-006 | Menus clipped by their container | The card's overflow: hidden cuts the open menu off at the card's edge. | Render menus in the top layer (a popover or a dialog) so no ancestor can clip them. | Scripted interaction |
| UI-007 | A count bursts out of a round badge | A circle sized for one digit can't hold four. | Use a pill with a minimum width and cap large counts. | Rendered measurement |
| UI-008 | Tooltips run off the edge of the screen | Centered on a trigger near the edge, the tooltip gets cut off by the viewport. | Flip or shift the tooltip so it stays inside the viewport. | Scripted interaction |
| UI-009 | A code block widens the whole card | A long command in a pre with no overflow handling stretches past its card. | Give code its own scroll container with overflow-x: auto. | Rendered measurement |
| UI-010 | A flex item refuses to shrink | Flex items default to min-width: auto, so a long filename shoves the button out of the row. | min-width: 0 on the text lets it shrink and truncate. | Rendered measurement |
| UI-161 | A badge parked on top of the title | The “New” badge is absolutely positioned at a fixed offset, so a longer title runs underneath it. | Put the badge in the flow beside the title and let the row wrap, so neither covers the other. | Rendered measurement |

## Alignment and spacing

Edges, gaps, and rhythm that drift because nothing shared a system. The checks and pass conditions are in the [Alignment and spacing card](plugins/loupe/skills/ui-rules/references/alignment.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-011 | Icons sit off the text's center line | An inline icon on the text baseline floats above the text's visual center, and nudging each one by hand never matches. | inline-flex with align-items: center lines icon and text up. | Rendered measurement |
| UI-012 | Siblings with inconsistent padding | Each item was styled on its own, so the text starts at a different edge in each one. | One padding value for every item in the list. | Rendered measurement |
| UI-013 | Labels and fields on ragged edges | Each input starts wherever its label happens to end. | Put the labels in a shared column, or stack them above the fields. | Rendered measurement |
| UI-014 | Button labels sag below center | Uneven top and bottom padding, added to compensate for one font's metrics, leaves the label sitting low. | Symmetric padding and a set line height center the label in any font. | Rendered measurement |
| UI-015 | Uneven gaps between stacked items | Margins set item by item come out unequal, and in normal flow they collapse, so the spacing drifts. | Let the parent own spacing with gap. | Rendered measurement |
| UI-016 | Cards of uneven height with drifting buttons | Content length sets each card's height, so the actions land at different heights. | Stretch cards to the row and push actions to the bottom with margin-top: auto. | Rendered measurement |
| UI-017 | One orphan stranded in the last row | Four items in a three-column grid leave one tile alone on its own row. | Choose a column count the items fill. | Rendered measurement |
| UI-018 | Labels closer to the wrong field | Each label sits nearer the field above it than the one it names, so the groups read wrong. | Keep a label tight to its field and put the larger space between groups. | Rendered measurement |
| UI-019 | Stretched avatars | Forcing an image into the wrong aspect ratio distorts the face. | object-fit: cover crops the image instead of stretching it. | Rendered measurement |
| UI-020 | Nested corners that don't nest | The inner and outer radius match, so the gap at the corners is wider than along the sides. | Set the inner radius to the outer radius minus the padding. | Rendered measurement |
| UI-162 | Controls of different heights lined up on their bottoms | A tall select, a medium button, and a short link sit on a shared bottom edge, so their text lands on three different lines. | Align mixed-height controls on their centers, or better, give sibling controls one height. | Rendered measurement |
| UI-163 | A long label squeezes its icon | The icon is a flex item that's allowed to shrink, so a long account ID crushes it into a sliver. | Give the icon flex-shrink: 0 and let the text wrap at a separator instead. | Rendered measurement |

## Typography

Text that is harder to read than it needs to be. The checks and pass conditions are in the [Typography card](plugins/loupe/skills/ui-rules/references/type.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-021 | Lines that run far too long | At 120 or more characters a line, the eye loses its place on the way back to the next line. | Cap running text near 65 characters. | Rendered measurement |
| UI-022 | Cramped line height | line-height: 1 stacks ascenders into descenders and turns the paragraph into a wall. | Body text wants a line height between 1.4 and 1.6. | Rendered measurement |
| UI-023 | Long passages in all caps | Capitals erase word shapes, so long text reads slower and sounds like shouting. | Sentence case for sentences; save caps for short, letter-spaced labels. | Rendered measurement |
| UI-024 | Hierarchy soup | Five sizes, three weights, and two accent colors with no system, so nothing reads as most important. | A short scale: one title, one body size, one muted size for metadata. | Rendered measurement |
| UI-025 | Centered paragraphs | Centered text gives every line a different starting point, so the eye hunts for each one. | Left-align anything longer than two lines. | Rendered measurement |
| UI-026 | A one-word widow under a headline | A single word stranded on the last line of a headline looks like a mistake. | text-wrap: balance evens out the lines. | Rendered measurement |
| UI-027 | Underlines on text that isn't a link | Underlined emphasis looks clickable, and the real link has no underline at all. | Underline only links; emphasize with weight or italics. | Rendered measurement |
| UI-028 | Justified text with rivers | Justifying a narrow column stretches word spacing into gaps that run down the paragraph. | Left-align narrow columns. | Human judgment |
| UI-029 | A missing web font falls back to Times | The brand font failed to load and the stack had no sans-serif fallback, so the interface renders in a serif. | End every font stack with a generic family that matches the design. | Source pattern |
| UI-030 | Straight quotes and double hyphens | Typewriter quotes, -- and ... look unfinished in display text. | Use curly quotes, real dashes, and the ellipsis character. | Rendered measurement |

## Color and contrast

Color that hides information or carries it alone. The checks and pass conditions are in the [Color and contrast card](plugins/loupe/skills/ui-rules/references/color.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-031 | Low-contrast gray text | Light gray on white measures about 1.9 to 1, far below the 4.5 to 1 that body text needs. | Darken the text until it clears 4.5 to 1; this one is about 8 to 1. | Accessibility engine |
| UI-032 | Text over a busy image | White text sits on light patches of the photo and disappears. | Add a scrim between the image and the text. | Rendered measurement |
| UI-033 | Status shown by color alone | Red and green dots mean nothing to colorblind readers or in grayscale. | Pair color with an icon and a word. | Human judgment |
| UI-034 | Destructive and primary look the same | Save and Delete account share one style, so a slip of the cursor costs the account. | Give destructive actions their own treatment and move them away from the main action. | Human judgment |
| UI-035 | Colors that vibrate | Saturated blue on saturated red shimmers at the edges and is tiring to read. | Pair a tint with a dark shade of the same hue. | Human judgment |
| UI-036 | Links that look like plain text | The link matches the body color and has no underline, so nobody knows it's there. | Give links a color and an underline. | Accessibility engine |
| UI-037 | Every button a different color | When every action is loud, nothing stands out and the screen looks like a toy box. | One primary color for the main action; neutrals for the rest. | Rendered measurement |
| UI-038 | An unthemed widget in dark mode | An embedded date picker kept its hard-coded white background and glares out of the dark page. | Build every component from theme tokens. | Rendered measurement |
| UI-039 | Focus outline removed | outline: none with nothing in its place leaves keyboard users with no idea where they are. Click or tab into the field. | Keep a visible focus ring; style it, don't delete it. | Scripted interaction |
| UI-040 | Disabled looks enabled, and enabled looks disabled | The disabled button keeps full color while the working one is gray, so people click the wrong one. | Fade disabled controls and say why they're disabled. | Rendered measurement |

## Forms

Inputs that make people guess, retype, or fail. The checks and pass conditions are in the [Forms card](plugins/loupe/skills/ui-rules/references/forms.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-041 | Placeholders as the only labels | Once a field is filled, the placeholder is gone and nobody can tell which field held what. | Keep a visible label above every field. | Rendered measurement |
| UI-042 | A vague error at the top of the form | "An error occurred" names no field and no fix, and sits far from the problem. | Mark the field and say exactly what to change. | Scripted interaction |
| UI-043 | Required fields left unmarked | People find out which fields were required only after they submit. | Mark the exception: when most fields are required, label the optional ones. | Rendered measurement |
| UI-044 | Field widths that ignore the content | A tiny street field and a huge postal code field tell people the wrong thing about what to enter. | Size each field for its expected answer. | Human judgment |
| UI-045 | A phone number split across boxes | Separate boxes break paste and autofill, and can't hold international numbers. | One field, with a format hint and lenient parsing. | Rendered measurement |
| UI-046 | A dropdown for two choices | A select hides a yes-or-no answer behind an extra click and shows neither option. | Use radio buttons when there are only a few options. | Rendered measurement |
| UI-047 | Password rules revealed only after failure | The requirements appear only once the password is rejected, so people guess twice. | Show the rules up front and check them as people type. | Scripted interaction |
| UI-048 | A Reset button next to Submit | Reset wipes the whole form in one click and nobody ever wants it. | Drop Reset; make the main action clear and the exit quiet. | Source pattern |
| UI-049 | Checkboxes you have to hit dead center | The box is tiny and the text isn't a label, so clicking the words does nothing. Try it. | Wrap the box and text in a label and pad the hit area. | Scripted interaction |
| UI-050 | Errors that fire while you're still typing | The field shouts "invalid" before the person has finished the address. Type in both fields. | Validate when the person leaves the field, then clear the error as soon as it's fixed. | Scripted interaction |

## Buttons and controls

Actions that are hard to find, hit, or trust. The checks and pass conditions are in the [Buttons and controls card](plugins/loupe/skills/ui-rules/references/controls.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-051 | OK and Cancel on a destructive dialog | "OK" doesn't say what happens, so people confirm without reading. | Name the outcome on each button and style the destructive one as such. | Rendered measurement |
| UI-052 | Touch targets too small and too close | Fourteen-pixel targets packed together guarantee mis-taps on a phone. | Make targets at least 24px, ideally 44px, with space between them. | Accessibility engine |
| UI-053 | Controls that don't look clickable | The rows are links, but nothing about them says so. | Add a chevron, a hover state, and a pointer cursor. | Rendered measurement |
| UI-054 | Mystery-meat icon buttons | Without labels, people hover over each icon to learn what it does, or don't try at all. | Pair uncommon icons with words. | Human judgment |
| UI-055 | A toggle whose state is a riddle | Does "OFF" mean the alerts are off, or that disabling is off? The negative label makes it worse. | Label the setting positively and make on and off unmistakable. | Scripted interaction |
| UI-056 | Several primary buttons competing | Three equally loud buttons make people stop and work out which one they want. | One primary per view; the rest secondary. | Rendered measurement |
| UI-057 | Button order changes between dialogs | One dialog puts the action on the right, the next on the left, and muscle memory clicks the wrong one. | Pick an order and use it everywhere. | Rendered measurement |
| UI-058 | No hover or pressed state | The buttons don't respond to the pointer, so they feel dead. Hover and press each one. | Shift the color on hover and nudge the button on press. | Scripted interaction |
| UI-059 | No loading state invites double charges | Nothing happens on click, so people click again, and each click is another charge. Click it a few times. | Disable the button and show progress the moment it's pressed. | Scripted interaction |
| UI-060 | Delete right beside Edit, styled the same | Identical icons side by side make the irreversible action as easy to hit as the harmless one. | Separate destructive actions and label them. | Rendered measurement |

## Feedback and states

Empty, loading, saving, and error moments left unhandled. The checks and pass conditions are in the [Feedback and states card](plugins/loupe/skills/ui-rules/references/feedback.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-061 | A blank empty state | "No data" under bare headers tells people nothing about what belongs here or how to start. | Explain what will appear and offer the first action. | Scripted interaction |
| UI-062 | A spinner with no context | A bare spinner on a long job gives no hint of progress, time, or whether it's stuck. | Show what's happening, how far along it is, and a way out. | Human judgment |
| UI-063 | Content jumps when the image arrives | Nothing reserves the image's space, so the text and button leap down when it loads, right under the cursor. Press Simulate load. | Reserve the space with a fixed height or aspect-ratio. | Scripted interaction |
| UI-064 | Error messages in machine language | An error code and a system call tell the reader nothing they can act on. | Say what happened in plain words and offer the next step. | Scripted interaction |
| UI-065 | Deleting with no way back | The toast confirms the damage but offers no way to undo it. | Name what was deleted and offer Undo. | Scripted interaction |
| UI-066 | Confirming harmless actions | Asking "Are you sure?" for a save trains people to click OK on every dialog, including the ones that matter. | Do the action, show that it worked, and offer undo where it helps. | Human judgment |
| UI-067 | Saving silently | With no saved indicator, people hunt for a Save button or worry that their work is gone. | Show save status where the work happens. | Scripted interaction |
| UI-068 | A dead-end 404 page | A bare status code leaves people with nowhere to go but the Back button. | Explain in plain words and offer search and likely destinations. | Scripted interaction |
| UI-069 | A full-page spinner for one slow widget | One slow chart blocks the whole page, even the parts that already loaded. | Load each region on its own; show a skeleton only where data is pending. | Scripted interaction |
| UI-070 | Badges on everything | When every item has a red count, people stop seeing any of them. | Badge only what needs action. | Human judgment |

## Navigation and layout

Wayfinding and page chrome that get in the way. The checks and pass conditions are in the [Navigation and layout card](plugins/loupe/skills/ui-rules/references/navigation.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-071 | No sign of where you are | Every nav item looks the same, so the current page has to be guessed from the content. | Mark the current item with weight, color, and an indicator. | Scripted interaction |
| UI-072 | A hamburger menu on a wide screen | Four links hide behind a menu icon even though there's room to show them. | Show primary links when they fit; collapse only on narrow screens. | Rendered measurement |
| UI-073 | Navigation labels that say nothing | "Solutions" and "Resources" could mean anything, so people open each one to find out. | Name links after what people are looking for. | Human judgment |
| UI-074 | Sticky chrome that eats the screen | A promo bar, a tall header, and a sub-nav all stick, leaving a sliver for the content people came for. | Keep sticky chrome compact; let the rest scroll away. | Rendered measurement |
| UI-075 | A modal on top of a modal | Stacked dialogs lose the context underneath and leave people unsure which one Escape will close. | Turn the flow into steps inside one dialog, or into a page. | Scripted interaction |
| UI-076 | A cookie banner covering the checkout button | The banner sits on top of the one button people need on this page. | Keep banners compact and reserve space so they never cover the main action. | Scripted interaction |
| UI-077 | A selected tab you can barely pick out | A faint background shift is the only difference between the selected tab and the rest. | Give the selected tab a strong indicator: weight, color, and an underline. | Rendered measurement |
| UI-078 | Infinite scroll that hides the footer | Every time the footer comes into view, more items load and push it away, so Contact and Privacy are unreachable. | Use a Load more button, or keep footer links somewhere else. | Scripted interaction |
| UI-079 | A menu hidden behind the next element | The next card has a higher z-index, so it slides over the open menu. | Put menus in the top layer, or keep a deliberate z-index scale. | Scripted interaction |
| UI-080 | Pagination with no context | Previous and Next alone don't say where you are or how much is left. | Show the range, the total, and nearby pages. | Rendered measurement |
| UI-164 | The nav highlights the wrong page | The page says Billing, but the navigation still marks Reports as current, so the two signals disagree. | Derive the current item from the route that rendered the page, and mark it with aria-current=\"page\". | Scripted interaction |
| UI-165 | A breadcrumb that skips a level | Billing lives under Settings, but the breadcrumb jumps from Home straight to Billing, so there's no way back to Settings. | Show every ancestor, each one a link, ending with the current page as plain text. | Rendered measurement |
| UI-166 | A link that goes to # | The link was wired up with href=\"#\" and a click handler. Middle-click opens a copy of the page, and if the script fails the page jumps to the top. | Use a real URL for navigation, and a button for anything that isn't navigation. | Source pattern |
| UI-167 | A link that opens a new tab without saying so | The report opens in a new tab with no warning, so the Back button stops working and screen reader users don't know they've changed tabs. | Open in the same tab by default. When a new tab is truly needed, say so in the link text and show an icon. | Rendered measurement |
| UI-168 | A jump link that lands under the sticky header | “Jump to Billing” scrolls the heading to the very top, where the sticky header covers it, so it looks like the link went somewhere random. | Give jump targets scroll-margin-top equal to the header's height, so they land just below it. | Scripted interaction |

## Tables and data

Numbers, dates, and charts that mislead or slow reading. The checks and pass conditions are in the [Tables and data card](plugins/loupe/skills/ui-rules/references/data.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-081 | Left-aligned numbers in proportional digits | Digits of different widths, aligned left, put the decimal points all over the place. | Right-align numbers and use tabular figures. | Rendered measurement |
| UI-082 | Inconsistent decimals and missing units | Mixed precision and no units make values hard to compare and easy to misread. | Fix the precision per column and state the unit. | Rendered measurement |
| UI-083 | Ambiguous numeric dates | Is 03/04/26 the 3rd of April or the 4th of March? Half your readers will guess wrong. | Spell out the month, or use ISO 8601 for technical audiences. | Rendered measurement |
| UI-084 | Table jail | Heavy borders on every cell, a dark header, and strong stripes make the grid louder than the data. | Light horizontal rules, quiet headers, and white space. | Rendered measurement |
| UI-085 | Truncated column headers | Clipped abbreviations make readers guess what each column measures. | Let headers wrap onto two lines and spell them out. | Rendered measurement |
| UI-086 | Raw, unformatted numbers | Machine values with no separators, currency, or rounding force readers to count digits. | Format for people: separators, currency, percentages, sensible rounding. | Scripted interaction |
| UI-087 | A bar chart whose axis doesn't start at zero | Starting the axis at 95 makes a 2.3-point difference look like Plan B triples Plan A. | Bar lengths encode value, so the axis starts at zero. | Rendered measurement |
| UI-088 | A pie chart with nine slices | Nine similar colors and a separate legend make people match swatches instead of comparing values. | A sorted bar chart with direct labels; group the long tail. | Rendered measurement |
| UI-089 | Blank cells that could mean anything | An empty cell could mean zero, unknown, not applicable, or still loading. | Say what the absence means, and never blank out a real zero. | Scripted interaction |
| UI-090 | No sign of how the table is sorted | The rows are sorted by amount, but no header says so, so the order looks random. | Mark the sorted column and the direction, and set aria-sort so screen readers hear it too. | Scripted interaction |
| UI-209 | Two y-axes that invent a correlation | Revenue and support tickets share a chart with separate y-axes, each scaled so the lines overlap. The overlap is an artifact of the scaling, not a relationship. | Use two small charts that share an x-axis, or index both series to 100 at the start. | Human judgment |
| UI-210 | A legend far from the lines it names | The legend sits under the chart in a row of colored dots, so reading the chart means bouncing between the lines and the key. | Label each line directly at its end, in the line's color. | Human judgment |
| UI-211 | A rainbow scale for ordered data | Rainbow colors have no natural order and uneven brightness, so yellow reads as a peak and red and violet look alike in grayscale. | Use a single-hue sequential scale that runs from light to dark, so more always looks like more. | Rendered measurement |
| UI-212 | An export that strips leading zeros | The CSV writes ZIP codes and account numbers as bare numbers, so the spreadsheet turns 02139 into 2139 and long IDs into 4.86E+15. | Export identifiers as an XLSX with text-formatted cells, or document importing the column as Text, and test the file by opening it in the spreadsheet your customers use. | Scripted interaction |
| UI-213 | Printing the page prints everything but the content | There's no print stylesheet, so the printout is two pages of navigation, a cookie banner, and a chat bubble, with the receipt on page three. | Add @media print rules that hide chrome, remove backgrounds, and show link URLs where they matter. | Rendered measurement |

## Anti-patterns

Designs that work against the person using them. The checks and pass conditions are in the [Anti-patterns card](plugins/loupe/skills/ui-rules/references/patterns.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-091 | Confirmshaming | The decline link guilt-trips people into accepting. | Offer a neutral way to say no. | Human judgment |
| UI-092 | Pre-checked consent | Opt-ins that start checked count inattention as consent, and in many places that's unlawful. | Leave optional consent unchecked. | Rendered measurement |
| UI-093 | A buried cancel path | Keeping the plan gets a big button; cancelling gets faint, tiny text. | Give both choices equal weight. | Human judgment |
| UI-094 | Fake urgency | Invented stock warnings, viewer counts, and countdown timers pressure people instead of informing them. | State real availability and real deadlines. | Scripted interaction |
| UI-095 | Double negatives in opt-outs | "Uncheck to not stop receiving" takes three readings, and most people get it wrong. | Phrase choices positively, and leave them unchecked. | Human judgment |
| UI-096 | A newsletter popup on arrival | The popup covers the article before the reader has seen a sentence of it. | Offer the signup inline, after the content has earned it. | Scripted interaction |
| UI-097 | A disabled submit with no reason | The button is grayed out and nothing says what's missing. | Keep it enabled and point to the missing field on submit, or list what's left. | Rendered measurement |
| UI-098 | Key information in an autoplaying carousel | The one fact people need is on slide 4, and it rotates away before they can read it. | Show the important things all at once. | Scripted interaction |
| UI-099 | Fees revealed at the last step | The listing says $29, and three steps later the total is $41.75. | Show the all-in price from the start. | Scripted interaction |
| UI-100 | Blocking paste in password fields | Blocking paste breaks password managers and pushes people toward short passwords they can type. Try pasting. | Allow paste, and offer a way to show the password. | Scripted interaction |

## Modals and overlays

Layers that trap people, cover things, or throw away their work. The checks and pass conditions are in the [Modals and overlays card](plugins/loupe/skills/ui-rules/references/modals.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-101 | Scrolling a modal scrolls the page behind it | When the list hits its end, the scroll passes to the page behind. Scroll past the bottom of this list and the whole catalog moves. | overscroll-behavior: contain keeps the scroll inside the dialog. Scroll this one past its end and nothing behind it moves. | Scripted interaction |
| UI-102 | A modal with no way out | No close button, no Cancel, and Escape does nothing, so the only exit is the button the business wants pressed. | Every dialog gets a visible close button, a way to decline, and a working Escape key. | Scripted interaction |
| UI-103 | One stray click on the backdrop throws away a draft | Click the dark area outside the dialog. The half-written reply is gone with no warning. | While a form holds unsaved input, a backdrop click keeps the dialog open and says why. Try it. | Scripted interaction |
| UI-104 | Focus escapes the dialog | Pressing Tab walks out of the dialog into the page behind it, where keyboard users can't see what they're on. | Open it with dialog.showModal(), which makes the page behind inert, so Tab cycles through the dialog's own controls. | Scripted interaction |
| UI-105 | A dialog taller than the screen | The dialog is centered in a fixed overlay and can't scroll, so its top and its Save button sit off screen. | Cap the dialog's height, scroll its body, and pin the header and actions. | Rendered measurement |
| UI-106 | A toast parked on top of the Save button | The notification lands in the corner where the form's main action lives, and blocks it until it fades. | Place toasts away from primary actions, and make them short-lived and dismissible. | Scripted interaction |
| UI-107 | Two menus open at once | Opening one menu leaves the other open, so they stack and fight over the same space. | Opening a menu closes any other, and clicking outside or pressing Escape closes it too. | Scripted interaction |
| UI-108 | A modal for a one-field edit | Renaming a file covers the whole screen and hides the list the person was working in. | Edit in place: the row turns into a field, and Enter saves. | Human judgment |
| UI-109 | A tooltip that vanishes on the way to its link | Hover the button, then try to click the link in the tooltip. It disappears as the pointer crosses the gap. | The tooltip stays open while the pointer is over it, the gap is bridged, and it waits a moment before closing. | Scripted interaction |
| UI-110 | Toasts that pile up | Each upload gets its own toast, and five of them bury the page. | Group related events into one toast that updates as they arrive. | Scripted interaction |

## Accessibility

Interfaces that only work for people who see, point, and move like the designer. The checks and pass conditions are in the [Accessibility card](plugins/loupe/skills/ui-rules/references/a11y.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-111 | Icon buttons with no names | The buttons have no text and no label, so a screen reader announces "button" four times. | Give each one an aria-label (and a tooltip for sighted users) that names the action. | Accessibility engine |
| UI-112 | A div pretending to be a button | Click the field and press Tab. The styled div never takes focus, and Enter or Space can't press it. | A real button takes focus, is announced as a button, and works with Enter and Space. | Rendered measurement |
| UI-113 | Alt text that's just the filename | A screen reader user hears the filename instead of what the chart shows. | Alt text says what the image shows and why it's there. Decorative images get alt="". | Rendered measurement |
| UI-114 | Status changes no one hears | "Saved" appears on screen, but nothing tells assistive technology that anything changed. | Put status text in a role="status" region, so screen readers announce it without moving focus. | Scripted interaction |
| UI-115 | Motion that ignores reduced-motion settings | The banner bounces forever, even when the system asks for reduced motion. Constant motion can cause nausea and pulls attention from reading. | Animate only under prefers-reduced-motion: no-preference, keep it subtle, and let it stop. This one pulses three times. | Rendered measurement |
| UI-116 | Heading levels picked for their size | Levels were chosen by font size, so the outline skips levels and doesn't match the page structure, and screen reader users can't navigate by it. | Choose levels by structure, then style them however the design needs. | Accessibility engine |
| UI-117 | "Click here" links | Screen reader users often jump from link to link, and out of context these links all say the same nothing. | Make the link text say where it goes, so it reads correctly in a list of links. | Rendered measurement |
| UI-118 | Tab order that zigzags | CSS moved the fields around, but Tab still follows the source order, so focus jumps across the layout. | Match the source order to the visual order, and never use a positive tabindex. | Scripted interaction |
| UI-119 | A session timeout with no warning | The session ends with no warning, so slow typists and screen reader users lose what they wrote. | Warn before the time runs out, let people extend it, and save drafts. | Scripted interaction |
| UI-120 | No way to skip the navigation | Keyboard users tab through every navigation link on every page before reaching the content. | Make the first Tab stop a "Skip to main content" link that appears when it gets focus. Point it at the main element and give that element tabindex="-1", so the jump moves focus and not only the view. | Scripted interaction |

## Touch and mobile

Desktop assumptions that fall apart on a phone. The checks and pass conditions are in the [Touch and mobile card](plugins/loupe/skills/ui-rules/references/touch.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-121 | Actions that only appear on hover | Edit and Delete show up when the pointer hovers a row. A phone has no hover, so on a phone those actions don't exist. | Give every row a visible menu button, and reveal hover-only extras inside @media (hover: hover). | Rendered measurement |
| UI-122 | The keyboard covers the field you're typing in | The on-screen keyboard slides over the focused field, so people type without seeing what they type. | Let the layout resize with the keyboard (interactive-widget=resizes-content) or scroll the focused field into view. | Human judgment |
| UI-123 | A 100vh section hides its button under the toolbar | 100vh is the height with the browser's toolbars hidden, so on first load the bottom of the section, and its button, sit under them. | Use 100dvh (or 100svh) so the section fits the space that's actually visible. | Source pattern |
| UI-124 | The wrong keyboard for the field | A plain text field for a six-digit code brings up the full letter keyboard. | inputmode="numeric" brings up the number pad, and autocomplete="one-time-code" offers the code from the text message. | Rendered measurement |
| UI-125 | Small input text makes the page zoom | Text under 16px in a field makes iOS Safari zoom in when it gets focus, and the page stays zoomed and cropped afterward. | Give form fields at least 16px text, so focusing one never zooms the page. | Rendered measurement |
| UI-126 | Swipe as the only way to delete | Deleting a message means swiping left, and nothing on screen says so. | Keep the swipe as a shortcut, and offer a visible way too, like a Select mode. | Human judgment |
| UI-127 | Tabs under the home indicator | The tab bar sits flush with the bottom edge, so the system's home indicator runs through the labels and steals taps. | Set viewport-fit=cover and pad fixed bars with env(safe-area-inset-bottom). | Source pattern |
| UI-128 | An embedded map that traps scrolling | Swiping up over the map pans the map instead of scrolling the page, and the map fills the screen. | Make one-finger swipes scroll the page, and pan the map with two fingers or after a tap. | Scripted interaction |
| UI-129 | Autocorrect mangles an email address | The email field is a plain text input, so the phone capitalizes the first letter and "corrects" the domain. | type="email" with autocapitalize="none" and spellcheck="false" leaves the address alone. | Rendered measurement |
| UI-130 | A full-screen "Get the app" wall | The page someone opened is hidden behind an app pitch, with the way to continue in tiny gray text. | Use a slim, dismissible banner and show the page they asked for. | Rendered measurement |

## Internationalization

Text, names, and numbers that only work in one language or country. The checks and pass conditions are in the [Internationalization card](plugins/loupe/skills/ui-rules/references/i18n.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-131 | Tabs sized for English break in German | The tabs were sized for "Overview, Settings, Alerts". German labels run much longer, and they collide. | Size tabs to their content and let the bar wrap or scroll. Test with long locales or pseudo-localized text. | Rendered measurement |
| UI-132 | Plurals built by gluing strings | Strings built as count plus "messages" are wrong for one, and many languages have more plural forms than English. | Use Intl.PluralRules or your i18n library's plural syntax, and treat zero as its own case. | Source pattern |
| UI-133 | A right-to-left language in a left-to-right layout | The Arabic labels sit in a left-to-right layout, aligned to the wrong side, with chevrons pointing the wrong way. | Set dir="rtl", use logical properties like margin-inline-start, and mirror directional icons. | Source pattern |
| UI-134 | Forms that require a last name | Many people have one name, or names that don't split into first and last. This form turns them away. | Use one full-name field, plus an optional field for what to call them. | Rendered measurement |
| UI-135 | Currency formatted for the wrong country | On a German page, a comma marks decimals, so "€1,234.50" reads like a typo or a price of about one euro. | Format money with Intl.NumberFormat for the reader's locale. | Scripted interaction |
| UI-136 | Flags for languages | Flags stand for countries, not languages. Spanish isn't only Spain's, and a Portuguese speaker has to read English to find "Portuguese". | List each language in its own name, with no flags. | Source pattern |
| UI-137 | An address form that assumes the US | A UK address can't get past a required State field and a five-digit ZIP check. | Ask for the country first, then show that country's fields and formats. | Scripted interaction |
| UI-138 | Text baked into an image | The banner's text is part of the picture, so it stays in English on the French site, can't be selected, and blurs when zoomed. | Put the text in HTML over the image, so it can be translated, selected, and scaled. | Human judgment |
| UI-139 | Times with no time zone | A time with no zone leaves every attendee guessing whose 3:00 it is. | Show times in the reader's zone and name it, with the organizer's time alongside. | Scripted interaction |
| UI-140 | Accented names sorted after Z | A plain sort compares character codes, so every accented name lands after Z. | Sort with Intl.Collator (or localeCompare), so É sorts with E. | Rendered measurement |

## Images and media

Pictures, video, and icons that crop, blur, blare, or clash. The checks and pass conditions are in the [Images and media card](plugins/loupe/skills/ui-rules/references/media.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-141 | Video that autoplays with sound | The video starts playing, with sound, as the page loads. It startles people and talks over screen readers. | Wait for a click, or autoplay muted with captions and visible controls. | Rendered measurement |
| UI-142 | A crop that cuts off the face | The image is anchored to its bottom edge, so the crop keeps the shirt and loses the face. | Crop around a focal point (object-position, or a focus point stored per image), so the face stays in frame. | Human judgment |
| UI-143 | Dark mode by inverting everything | A blanket filter: invert() turns the interface dark, and turns photos into negatives. | Build dark mode from color tokens. Leave photos alone, or dim them slightly. | Source pattern |
| UI-144 | A thumbnail stretched into a hero | A small thumbnail stretched across a wide slot comes out soft and smeared. | Serve sizes that match the slot with srcset and sizes, and keep a large original. | Rendered measurement |
| UI-145 | A broken image collapses the card | When the image fails to load, the browser shows a tiny icon and the alt text, and the card loses its shape. | Reserve the image's space and show a neutral placeholder when it fails. | Scripted interaction |
| UI-146 | Video with no captions | With no captions, the video tells deaf viewers nothing, and nothing to anyone watching with the sound off. | Ship captions with every video that has speech, and make the CC control easy to find. | Accessibility engine |
| UI-147 | Images of every shape in one grid | Each product photo keeps its own shape, so names and prices land at different heights. | Give every tile the same aspect-ratio and fill it with object-fit: cover. | Rendered measurement |
| UI-148 | Icons from three different sets | Hairline, filled, and heavy icons at different sizes sit side by side, and the toolbar looks assembled from parts. | Use one icon set, at one stroke weight and one size. | Human judgment |
| UI-149 | A hero image that fills the whole screen | The hero takes the entire first screen, so there's no sign of anything below it. | Keep the hero short enough that the start of the content shows. | Rendered measurement |
| UI-150 | A logo stuck in a white box | The logo is a JPEG with a white background, so it sits in a white rectangle on the dark footer. | Use a transparent SVG logo, with a light version for dark backgrounds. | Human judgment |

## Microcopy

Words in the interface that confuse, blame, or say nothing. The checks and pass conditions are in the [Microcopy card](plugins/loupe/skills/ui-rules/references/copy.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-151 | Errors that blame the person | "You failed to enter a valid password" puts the fault on the person and doesn't help them fix it. | Say what happened and what to do next, in a neutral voice. | Human judgment |
| UI-152 | Settings written in internal jargon | The labels use the team's internal terms, so people can't tell what the switches do. | Describe each setting by what it does for the person. | Human judgment |
| UI-153 | Three words for one action | The menu says Remove, the dialog says Delete, and the toast says Archived, so no one knows what actually happened. | Pick one term per action and use it everywhere. | Human judgment |
| UI-154 | A button that doesn't say what happens | "Continue" on the last step of checkout doesn't say that pressing it spends money. | Label the button with the outcome, including the amount. | Rendered measurement |
| UI-155 | Success messages that say nothing | "Operation completed successfully" doesn't say what happened, or to what. | Name the thing and the result, and offer the next step. | Scripted interaction |
| UI-156 | Over-excited copy for a serious event | Exclamation marks and cheerleading on a password change read as unserious, and a security notice needs to be trusted. | Keep a calm, plain tone, especially for security and money. | Source pattern |
| UI-157 | A wall of text before a decision | The point is buried in the middle of a long paragraph under a title that says nothing, and the buttons are generic. | Put the question in the title, the consequence in one line, and the outcomes on the buttons. | Human judgment |
| UI-158 | "Some items" when you know which | "Some items could not be imported" leaves people to find the failures themselves. | Give the count, say which ones and why, and offer a way to fix them. | Scripted interaction |
| UI-159 | Template variables leaking into the page | Missing data shows up as raw placeholders, undefined, and NaN. | Give every variable a fallback, and write the sentence so it still reads well without the value. | Rendered measurement |
| UI-160 | Jokes in a payment failure | A cutesy message about a failed payment is no help to someone worried about money, and it doesn't say whether they were charged. | Be calm and specific: what failed, whether they were charged, and what to try next. | Human judgment |

## Keyboard and focus

Focus that gets clipped, hidden, lost, or sent somewhere the person can't see. The checks and pass conditions are in the [Keyboard and focus card](plugins/loupe/skills/ui-rules/references/focus.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-169 | A focus ring clipped by its container | The button sits flush inside a box with overflow: hidden, so the part of the focus ring outside the button is cut off. | Leave room for the ring with padding inside the clipping box, or draw the ring inside the button with a negative outline-offset. | Rendered measurement |
| UI-170 | A closed drawer that still takes focus | Click Menu, then press Tab. Focus lands on an invisible Delete account button inside the collapsed drawer. | Make the closed drawer inert (or hidden), so its controls leave the tab order until it opens. | Scripted interaction |
| UI-171 | Closing a dialog drops focus on the floor | Open the panel with the keyboard, then close it. Focus falls back to the top of the page, and keyboard users have to tab all the way back. | When a dialog closes, return focus to the control that opened it. | Scripted interaction |
| UI-172 | Applying a filter throws away focus | Press the filter with the keyboard. The list re-renders the whole toolbar, the focused button is replaced, and focus disappears. | Update the results without replacing the control, so focus stays where the person left it. | Scripted interaction |
| UI-173 | A dialog opens but focus stays behind it | The dialog appears, but focus is still on the Delete button underneath, so the next Enter deletes something else. | Move focus into the dialog when it opens: to its first field, or to its least destructive button. | Scripted interaction |
| UI-174 | A sticky footer hides the focused field | Tabbing down the form moves focus under the sticky total bar, so you're typing into a field you can't see. | Set scroll-padding-bottom to the footer's height, so the browser scrolls focused fields clear of it. | Scripted interaction |
| UI-175 | A custom dropdown that ignores the arrow keys | The menu was built from divs and only listens for clicks, so the keys a keyboard user would try do nothing. | Use a native select, or implement the listbox pattern: arrows move, Enter selects, Escape closes, and typing jumps to a match. | Scripted interaction |
| UI-176 | A button nested inside a link | The Archive button sits inside the row's link. Clicking it also follows the link, and screen readers merge both into one muddled control. | Make the link and the button siblings. If the whole row should be clickable, stretch the link with a pseudo-element underneath the button. | Rendered measurement |
| UI-177 | A disclosure that lies about its state | The panel is open, but the toggle still says aria-expanded=\"false\" and points aria-controls at an ID that no longer exists. | Update aria-expanded every time the panel opens or closes, and point aria-controls at the real panel. | Scripted interaction |
| UI-178 | A label that isn't connected to its field | The label's for attribute points at an old ID. Click the label: nothing happens, and screen readers announce an unnamed field. | Point for at the input's actual id (or wrap the input in the label). Clicking the label then focuses the field. | Rendered measurement |

## Form mechanics

Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. The checks and pass conditions are in the [Form mechanics card](plugins/loupe/skills/ui-rules/references/formmech.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-179 | A helper button that submits the form | A button inside a form defaults to type=\"submit\". Click “Formatting tips” and the half-written post is sent. | Give every button that isn't the submit button type=\"button\". | Scripted interaction |
| UI-180 | Radio buttons with no question attached | The question is a plain paragraph, so a screen reader announces “Email, radio button” without ever saying what's being asked. | Wrap the choices in a fieldset and put the question in its legend. | Rendered measurement |
| UI-181 | The wrong field marked invalid | The message is about the email, but the red border and aria-invalid landed on the name field above it. | Mark the field the message is about, and connect the message to that field. | Scripted interaction |
| UI-182 | An error message the field doesn't know about | The error is visible, but nothing ties it to the input, so a screen reader user hears “invalid” and never hears why. | Give the message an id and reference it from the input's aria-describedby. | Scripted interaction |
| UI-183 | Autofill turned off for no reason | autocomplete=\"off\" on an email field means the browser won't offer the address it already knows, so everyone types it by hand. | Leave autofill on and say what the field holds: autocomplete=\"email\", \"name\", \"street-address\", and so on. | Source pattern |
| UI-184 | A date picker that accepts a date in the past | Nothing stops a booking for last March, so the form accepts it and the mistake surfaces at the door. | Set min and max on the input, grey out impossible days in the picker, and say why a date was refused. | Scripted interaction |
| UI-185 | A failed submit that clears the form | One field was wrong, and the page reloaded with every field empty, so the person has to type it all again. | Keep every value after a failed submit, and mark only the field that needs fixing. | Scripted interaction |
| UI-186 | A format hint that disappears as you type | The only instruction is the placeholder, so it vanishes with the first keystroke, right when you need to check it. | Put the hint in visible text below the label, connected with aria-describedby. | Rendered measurement |
| UI-187 | A single choice with two answers selected | A custom segmented control lost track of its state, so Monthly and Annual both look selected and both report themselves as checked. | Let one source of truth decide the selection, or use native radio buttons, which can't do this. | Scripted interaction |
| UI-188 | “Required” in the label, but not in the code | The label says required, but the input has no required attribute and nothing checks it, so an empty form goes through. | Add the required attribute (or validate on the server and client), so an empty field is caught and announced. | Rendered measurement |

## State and timing

Interfaces that tell the wrong story once requests are slow, fail, or arrive out of order. The checks and pass conditions are in the [State and timing card](plugins/loupe/skills/ui-rules/references/async.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-189 | An old search result overwrites the new one | Click the button to type “rep”. The request for “re” is slower and lands last, replacing the right results with stale ones. | Tag each request and ignore any response that isn't for the latest query, or cancel the old request with an AbortController. | Scripted interaction |
| UI-190 | Saved, until the save fails | The screen says Saved the moment you click, then the request fails, and nothing takes the message back. | Show Saving while the request runs. If it fails, replace the status with the failure, and keep the changes so the person can retry. | Scripted interaction |
| UI-191 | Undo brings back the wrong thing | Remove Invoices, then click Undo. The list gets a second Quarterly report, and Invoices stays gone. | Undo restores the exact record that was removed, in its old position. | Scripted interaction |
| UI-192 | Back throws away your edit without asking | Change the title, then click Back. The edit is silently gone. | When there are unsaved changes, ask before leaving, and offer to keep editing. | Scripted interaction |
| UI-193 | A result count that doesn't follow the filter | Click Unpaid. The list narrows to one invoice, but the count still says 3 results. | Compute the count from the same filtered data the list renders. | Scripted interaction |
| UI-194 | Progress past 100% | A retry counted some files twice, so the bar says 12 of 10 and overflows its track. | Clamp progress to its range, count completed items rather than events, and say what's happening near the end. | Scripted interaction |
| UI-195 | An error that vanishes when you click anything | Click “Show comments”. The upload is still broken, but the error disappears because any click cleared it. | Keep an error visible until the problem is fixed or the person dismisses it. | Scripted interaction |
| UI-196 | Looks disabled, but still works | The button was greyed out with a class, not disabled. Click it and the half-finished report is published. | Disable it for real, and say what's missing. Better still, keep it enabled and explain on click. | Scripted interaction |
| UI-197 | A spinner that outlives the request | The request failed two minutes ago, but nobody handled the error, so the spinner turns forever. | Handle failure and timeout as states of their own, with a message and a retry. | Scripted interaction |
| UI-198 | The list ignores the edit you just made | The toast confirms the rename, but the list still shows the old name until you refresh. | Update the list from the save response (or refetch it), and briefly highlight the changed row. | Scripted interaction |

## Data integrity

Numbers that are formatted, sorted, or masked into something untrue. The checks and pass conditions are in the [Data integrity card](plugins/loupe/skills/ui-rules/references/values.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-199 | A real zero shown as missing | The code treats 0 as falsy, so “no failed payments” renders as a dash, which reads as “unknown”. | Check for null or undefined, not falsiness. A zero is a value; show it. | Scripted interaction |
| UI-200 | Numbers sorted like words | Click Sort. The numbers are compared as strings, so 100 lands before 25 and 9 lands last. | Sort on the numeric value, or use Intl.Collator with numeric: true for labels that contain numbers. | Scripted interaction |
| UI-201 | A sort arrow that points the wrong way | The header says ascending, but the rows run from largest to smallest. | Set the arrow and aria-sort from the same state that sorted the rows. | Scripted interaction |
| UI-202 | A masked number that shows every digit | The account number is masked on the card, but the receipt line below prints all sixteen digits. | Mask on the server, so the full number never reaches the page, and use the same mask everywhere. | Scripted interaction |
| UI-203 | A percentage with no base | “Up 200%” sounds like a surge. It was 3 sign-ups going to 9. | Show the counts next to the percentage whenever the base is small or matters. | Human judgment |
| UI-204 | A negative amount that lost its sign | The refund shows as $25.00 in red. Without color, or with a screen reader, it reads as a charge. | Keep the minus sign (−$25.00) or say “refund”. Color can reinforce the sign, not replace it. | Scripted interaction |
| UI-205 | Decimal hours shown as a clock time | 1.5 hours was formatted by gluing the decimal onto a colon, so the timesheet says 1:50 for an hour and a half. | Convert to hours and minutes before formatting, and label the units: 1 h 30 min. | Scripted interaction |
| UI-206 | An amount split from its unit | In a narrow card, the line breaks between 120 and “minutes”, so the number and its unit end up on different lines. | Join the number and unit with a non-breaking space, or wrap the pair in white-space: nowrap. | Rendered measurement |
| UI-207 | Bold cells pretending to be headers | The headers are ordinary cells in bold, so a screen reader can't tell which column or row a number belongs to. | Use th with scope=\"col\" for column headers and scope=\"row\" for row headers. | Rendered measurement |
| UI-208 | Column headers that don't line up with their values | The numbers are right-aligned, but their header is left-aligned, so the label floats over the wrong part of the column. | Align each header the same way as the values beneath it. | Rendered measurement |

## Zoom and display settings

Layouts that break when people zoom, enlarge text, or turn on high contrast. The checks and pass conditions are in the [Zoom and display settings card](plugins/loupe/skills/ui-rules/references/display.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-214 | A fixed-height header at 200% zoom | The header has a fixed pixel height. Zoomed to 200%, the text grows, the header doesn't, and the navigation spills under the page content. | Size bars with padding and min-height, never a fixed height, and check the page at 200% zoom. | Rendered measurement |
| UI-215 | Font sizes that ignore the reader's setting | Text is sized in px, so someone who set a larger default font in their browser still gets 12px text. | Size text in rem, so it scales from the reader's chosen base size. | Source pattern |
| UI-216 | Pinch zoom turned off | The viewport tag sets user-scalable=no and maximum-scale=1, so people who need to zoom in on a phone can't. | Leave zoom alone: width=device-width, initial-scale=1 is all the viewport tag needs. | Accessibility engine |
| UI-217 | Custom checkboxes vanish in high-contrast mode | The checkmark is a background image on a styled span. Windows high-contrast mode overrides colors, so the mark can vanish and checked and unchecked look the same. | Style a real input with accent-color or appearance, or draw the mark with a border or an SVG that uses currentColor. | Scripted interaction |
| UI-218 | A focus ring made of box-shadow | Focus is drawn with box-shadow alone. High-contrast mode drops box-shadows, so keyboard users lose the focus indicator entirely. | Keep an outline (it can be transparent in normal mode, outline: 2px solid transparent), so forced colors can paint it. | Scripted interaction |
| UI-219 | Buttons that clip when text spacing increases | Readers with dyslexia often widen letter and word spacing. The button's fixed width and nowrap label cut the text off. | Let controls grow with their content, and test with the WCAG text-spacing values: 1.5 line height, 2x paragraph spacing, 0.12em letter spacing, 0.16em word spacing. | Rendered measurement |
| UI-220 | “Please rotate your device” | The app refuses to work in landscape, which locks out anyone whose tablet is mounted on a wheelchair or a stand. | Support both orientations; reflow the layout instead of blocking it. | Rendered measurement |
| UI-221 | A page that scrolls in two directions at 320px | A wide table sets the page's minimum width, so on a narrow screen or at 400% zoom people scroll sideways for every line of text. | Let text reflow to the viewport, and give wide tables their own horizontal scroll container. | Rendered measurement |
| UI-222 | Native controls stay light in a dark theme | The page is dark, but it never declares color-scheme, so scrollbars, selects, and date pickers render in their light default. | Declare color-scheme: light dark (or the meta tag), so the browser draws native controls to match. | Rendered measurement |
| UI-223 | Text-only zoom clips fixed-height rows | Rows have a fixed height in px. Enlarge the text alone (Firefox, Safari, or the OS text size) and descenders and second lines are cut off. | Use padding and min-height, and let rows grow with their text. | Rendered measurement |

## Layers and scrolling

Stacking, sticking, and scrolling that behave differently from what anyone intended. The checks and pass conditions are in the [Layers and scrolling card](plugins/loupe/skills/ui-rules/references/layers.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-224 | A dropdown trapped under the sticky header | The menu sits in a stacking context with a lower z-index than the header, so no z-index on the menu itself can lift it above. | Render menus in a top layer (the popover attribute, or a portal at the end of the body), or fix the z-index scale at the stacking-context level. | Scripted interaction |
| UI-225 | A transform breaks position: fixed | The chat button is position: fixed, but a parent has a transform, which makes the parent its containing block. The button scrolls away with the content. | Keep fixed elements outside transformed ancestors (render them at the root), or move the transform to a sibling. | Rendered measurement |
| UI-226 | A scrollbar that shoves the layout sideways | When the list grows long enough to scroll, the scrollbar appears and narrows the content, so everything jumps left by its width. | Reserve the space up front with scrollbar-gutter: stable. | Rendered measurement |
| UI-227 | A sticky header that stopped sticking | position: sticky silently fails because an ancestor has overflow: hidden, which becomes the element's scroll container. | Remove overflow: hidden from the ancestors (overflow: clip clips without creating a scroll container). | Rendered measurement |
| UI-228 | Opening a modal makes the page jump | Locking scroll with overflow: hidden on the body removes the scrollbar, so the whole page shifts right by its width behind the dialog. | Use scrollbar-gutter: stable on the root, or pad the body by the scrollbar's width while it's locked. | Scripted interaction |
| UI-229 | Scroll hijacking | A script replaces native scrolling with its own animation, so one flick of the wheel jumps a full section and the trackpad feels like it's fighting back. | Leave scrolling native. Use CSS scroll-snap lightly if sections must align, and never on long content. | Source pattern |
| UI-230 | A sideways scroller with no sign it scrolls | The scrollbar is hidden and the last visible card ends exactly at the edge, so nothing suggests there are more cards to the right. | Let the next card peek past the edge, add a fade, or show arrows and a scrollbar. | Human judgment |
| UI-231 | Back loses your place in the list | Open item 48, press Back, and the list reloads at the top, so the person scrolls all the way down again. | Keep list state in the URL or history state, and restore the scroll position on return. | Scripted interaction |
| UI-232 | A tooltip that slides behind the next card | The card fades in with opacity, which creates a stacking context while the value is below 1, so its tooltip can't rise above the card next to it. | Render tooltips in the top layer, or keep stacking-context properties (opacity, transform, filter) off the tooltip's ancestors. | Scripted interaction |
| UI-233 | A scroll area inside a scroll area | The panel scrolls, and so does the page, and so does the code block inside the panel, so the wheel moves whichever one the pointer happens to be over. | Give the page one main scroll. Let inner regions grow instead, and scroll only content that truly can't fit, like a wide table. | Rendered measurement |

## Rich inputs

Uploads, pickers, and specialty fields that make simple input slow or impossible. The checks and pass conditions are in the [Rich inputs card](plugins/loupe/skills/ui-rules/references/rich.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-234 | An upload with no progress | A 400 MB video upload shows a spinner and nothing else, so after a minute nobody knows whether it's working or stuck. | Show bytes sent, a percentage or time remaining, and a way to cancel. | Scripted interaction |
| UI-235 | A size limit revealed after the upload | The 25 MB limit is checked on the server, so the person waits for the whole file to upload before learning it was too big. | State the limit next to the control and check the file size in the browser before sending anything. | Scripted interaction |
| UI-236 | Reordering that only works by dragging | The list can only be reordered by dragging, which rules out keyboard users and many people with tremors or switch devices. | Add move up and move down buttons (or a menu), and announce the new position. | Scripted interaction |
| UI-237 | A multi-select that hides what's selected | Once closed, the control says “3 selected”, so checking which three means opening it and scrolling. | Show the selections as removable chips beside or below the control. | Scripted interaction |
| UI-238 | A date range that ends before it starts | Nothing stops an end date earlier than the start date, so the report runs on an empty range and comes back blank. | Constrain the end picker to dates after the start, and swap or flag inverted ranges. | Scripted interaction |
| UI-239 | A slider for an exact number | Setting a budget of exactly $350 with a slider means nudging pixels, and many slider widgets skip values entirely. | Pair the slider with a number field, or use the field alone when the value must be precise. | Human judgment |
| UI-240 | Scrolling the page changes a number field | With a number input focused, the scroll wheel changes its value instead of scrolling, so a quantity of 2 quietly becomes 7. | Use type=\"text\" with inputmode=\"numeric\" for values that aren't amounts to nudge, or blur the field on wheel. | Scripted interaction |
| UI-241 | A character limit you discover by hitting it | The bio has a 160-character limit, but the counter appears only once you've gone over, after the person has written their best line. | Show the limit up front and count down as people type, with a polite live region near the end. | Scripted interaction |
| UI-242 | One-time code boxes that break paste | Paste the code 482913 into the first box below. Only the 4 lands, because each box holds one character. | Use one input with autocomplete=\"one-time-code\" and inputmode=\"numeric\". Style it to look spaced if you like. | Scripted interaction |
| UI-243 | A time picker with every minute in it | The time dropdown lists all 1,440 minutes of the day, so picking 2:30 PM means scrolling through 870 options. | Let people type the time, and offer common choices in sensible steps. | Rendered measurement |

## Search and lists

Finding, filtering, and acting on many items at once. The checks and pass conditions are in the [Search and lists card](plugins/loupe/skills/ui-rules/references/search.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-244 | A no-results page with nowhere to go | “No results for invioce” and nothing else: no spelling suggestion, no way to loosen the filters. | Suggest a correction, show which filters are narrowing the results, and offer to clear them. | Scripted interaction |
| UI-245 | Filters that vanish when you press Back | The filters live only in memory, so opening a result and coming back resets them, and the filtered view can't be shared. | Keep filters, sort, and page in the URL query string. | Scripted interaction |
| UI-246 | Bulk actions with no count | Delete sits above the table, but nothing says how many rows are selected, including rows on other pages. | Show a selection bar with the count, the action, and a way to clear the selection. | Scripted interaction |
| UI-247 | “Select all” that doesn't say how much is all | The header checkbox selects the 25 rows on this page, but people assume it means all 1,240, then act on the wrong set. | After selecting a page, say so and offer to extend the selection to every matching row. | Scripted interaction |
| UI-248 | Search that needs exact spelling | Search matches whole strings exactly, so “acme inc” misses “Acme, Inc.” and a single typo returns nothing. | Normalize case, punctuation, and accents, match on words, and tolerate small typos. | Scripted interaction |
| UI-249 | Results with no hint of why they matched | The result list shows titles only, so it's unclear why “Q3 roadmap” matched a search for “pricing”. | Show a snippet with the matched words highlighted. | Scripted interaction |
| UI-250 | New items push the list while you read | Live updates insert new posts at the top, so the post you were reading slides down out of view. | Hold new items behind a “3 new posts” button, and insert them only when the person asks. | Scripted interaction |
| UI-251 | Load more sends you back to the top | “Load more” re-renders the list and resets the scroll, so the person loses the spot they were at. | Append new items below the current ones, keep the scroll position, and move focus to the first new item. | Scripted interaction |
| UI-252 | Editing a row resets the sort | Rename one row and the table refetches with the default sort and page, so the person loses their place. | Update the edited row in place and keep sort, filters, and page as they were. | Scripted interaction |
| UI-253 | Autocomplete steals the Enter key | Type “rep” and press Enter. The search runs for the first suggestion instead of what you typed. | Run the typed query on Enter unless the person has moved to a suggestion with the arrow keys. | Scripted interaction |

## Prompts and notifications

Interruptions that ask at the wrong time, nag, or never go away. The checks and pass conditions are in the [Prompts and notifications card](plugins/loupe/skills/ui-rules/references/prompts.md).

| Rule | Defect | Why it fails | Fix | Checked by |
| :-- | :-- | :-- | :-- | :-- |
| UI-254 | A permission prompt on page load | The site asks for notifications and location the instant it opens, before anyone knows why it wants them, so most people click Block forever. | Ask in context, after the person does something that needs the permission, and explain the benefit first. | Scripted interaction |
| UI-255 | A badge that never clears | The bell shows 9+ even after every notification has been read, so the badge stops meaning anything. | Clear the count when items are read, and show the real number up to a sensible cap. | Scripted interaction |
| UI-256 | Unsubscribing requires signing in | The unsubscribe link leads to a login page, then a settings maze, which is also against the law in many countries. | Make unsubscribe one click from the email, with no sign-in, and confirm it on the page. | Scripted interaction |
| UI-257 | Asking again right after “No” | Decline the newsletter and the same prompt returns on the next page, and the next, until the person gives in or leaves. | Remember the answer, and if you must ask again, wait weeks, not page views. | Scripted interaction |
| UI-258 | An error that needs action, in a toast | “Payment method expired” flashes for four seconds in a toast and disappears, along with the only link to fix it. | Keep errors that need action on the page until resolved; save toasts for confirmations that need nothing. | Scripted interaction |
| UI-259 | A browser alert() for a routine message | A native alert box freezes the page, can't be styled or extended, and pulls people out of what they were doing just to say “Saved”. | Use an inline status or a toast for routine news; use a real dialog element when a decision is needed. | Source pattern |
| UI-260 | Notification settings that are all or nothing | One switch turns every notification on or off, so muting marketing also mutes password resets and payment failures. | Split notifications by type and channel, and keep security messages always on. | Scripted interaction |
| UI-261 | A rating prompt in the middle of a task | The “Enjoying the app?” prompt interrupts checkout, the worst moment to ask and a likely way to lose the sale. | Ask after a success, like a delivered order, and never during a task. | Scripted interaction |
| UI-262 | “Leave site?” on a page with nothing to lose | A beforeunload handler is attached to every page, so closing a read-only report triggers a scary warning about unsaved changes. | Attach the warning only while a form holds unsaved edits, and remove it after saving. | Scripted interaction |
| UI-263 | A cookie banner where rejecting is harder | “Accept all” is one bright button; rejecting takes a second screen of toggles, which regulators treat as not a real choice. | Give Reject all the same prominence and the same number of clicks as Accept all. | Scripted interaction |
