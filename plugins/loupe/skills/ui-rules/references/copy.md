# Microcopy

Words in the interface that confuse, blame, or say nothing. Each rule names the defect, the fix, and one check with its pass condition.

### UI-151 Errors that blame the person

- **Why it fails**: "You failed to enter a valid password" puts the fault on the person and doesn't help them fix it.
- **Fix**: Say what happened and what to do next, in a neutral voice.
- **Check** (Human judgment): Run a regex over error-message strings (locale files or message catalogs) to list candidates for review: `\b(invalid|illegal|wrong|bad|you (failed|must|forgot|entered|didn't))\b`, case-insensitive. Review each hit, and each error without a hit, for blame and for a next step.
- **Reviewer asks**: Does each error message say what happened and what to do next, in a neutral voice that does not fault the person?

### UI-152 Settings written in internal jargon

- **Why it fails**: The labels use the team's internal terms, so people can't tell what the switches do.
- **Fix**: Describe each setting by what it does for the person.
- **Check** (Human judgment): In a Playwright run over the settings page, collect each control's accessible label and flag labels matching `\b[a-z]+[A-Z]\w*\b`, `\b\w+_\w+\b`, or `\b[A-Z]{2,}\b` (camelCase, snake_case, acronyms), plus any label equal to a feature-flag key. Review the flagged list and the unflagged remainder.
- **Reviewer asks**: Can someone outside the team tell from each setting's label and description alone what it does for them?

### UI-153 Three words for one action

- **Why it fails**: The menu says Remove, the dialog says Delete, and the toast says Archived, so no one knows what actually happened.
- **Fix**: Pick one term per action and use it everywhere.
- **Check** (Human judgment): Extract every user-facing string (buttons, menu items, dialog text, toasts) from the strings files or the rendered DOM, and group them by project-defined synonym sets such as Delete/Remove/Trash/Discard/Archive. List each object type that appears under more than one term across surfaces.
- **Reviewer asks**: For each action, do the menu, the confirmation dialog and the result message all use the same one term?

### UI-154 A button that doesn't say what happens

- **Why it fails**: "Continue" on the last step of checkout doesn't say that pressing it spends money.
- **Fix**: Label the button with the outcome, including the amount.
- **Check** (Rendered measurement): On each step of the checkout and other destructive or payment flows, collect the accessible name of every `button`, `input[type=submit]` and `[role=button]`. Fail any name that is exactly a generic label, and fail a payment button whose name has no amount. Leave out filter chips: two or more sibling buttons with `aria-pressed`.
- **Passes when**: Zero buttons whose trimmed, case-insensitive name matches `^(submit|ok|okay|yes|no|continue|next|confirm|done|go|proceed)$`; and every button that completes a payment has a name matching `[$€£¥]\s?\d` or the product's currency format.

### UI-155 Success messages that say nothing

- **Why it fails**: "Operation completed successfully" doesn't say what happened, or to what.
- **Fix**: Name the thing and the result, and offer the next step.
- **Check** (Scripted interaction): Perform each action with a unique, recognisable object name (for example "Quarterly report 7f3a"), then read the text of the resulting toast or status region.
- **Passes when**: The message contains the unique object name and does not match `^\W*(success|successful|done|saved|ok|operation completed successfully)\W*$` (case-insensitive) for any success state.

### UI-156 Over-excited copy for a serious event

- **Why it fails**: Exclamation marks and cheerleading on a password change read as unserious, and a security notice needs to be trusted.
- **Fix**: Keep a calm, plain tone, especially for security and money.
- **Check** (Source pattern): Grep the string catalogs or templates for security, account, billing and payment messages for exclamation marks, emoji and cheerleading words, applying the pattern only to string values and not to code.
- **Passes when**: Zero matches of `!|\p{Extended_Pictographic}|\b(awesome|yay|woohoo|oops|congrats|great news)\b` (case-insensitive, Unicode flag) in strings used by password-change, security-alert, billing, payment and account-deletion messages.

### UI-157 A wall of text before a decision

- **Why it fails**: The point is buried in the middle of a long paragraph under a title that says nothing, and the buttons are generic.
- **Fix**: Put the question in the title, the consequence in one line, and the outcomes on the buttons.
- **Check** (Human judgment): Pre-filter in a Playwright run: for every `[role=dialog]` and `[role=alertdialog]`, record the heading text, the body word count, and the button names, and flag bodies longer than two sentences or generic button names (OK, Yes, Continue). Then review the flagged dialogs.
- **Reviewer asks**: Does the title state the question, the first line state the consequence, and each button name its outcome?

### UI-158 "Some items" when you know which

- **Why it fails**: "Some items could not be imported" leaves people to find the failures themselves.
- **Fix**: Give the count, say which ones and why, and offer a way to fix them.
- **Check** (Scripted interaction): Trigger a partial failure with a known number of items (for example import 10 items where 3 named items fail), then read the resulting message.
- **Passes when**: The message contains the failure count ("3") and the name of each failed item, and does not match `\bsome (items|files|records|rows)\b` (case-insensitive).

### UI-159 Template variables leaking into the page

- **Why it fails**: Missing data shows up as raw placeholders, undefined, and NaN.
- **Fix**: Give every variable a fallback, and write the sentence so it still reads well without the value.
- **Check** (Rendered measurement): Render each page and email-preview template with empty, null and undefined data, then search the rendered text and the `title`, `alt`, `placeholder` and `aria-label` attribute values for leaked placeholders.
- **Passes when**: Zero matches of `\{\{|\}\}|\$\{|<%|\[object Object\]|\bundefined\b|\bnull\b|\bNaN\b` in `document.body.innerText` and those attribute values.

### UI-160 Jokes in a payment failure

- **Why it fails**: A cutesy message about a failed payment is no help to someone worried about money, and it doesn't say whether they were charged.
- **Fix**: Be calm and specific: what failed, whether they were charged, and what to try next.
- **Check** (Human judgment): Use `page.route` to make the payment request return a decline, then capture the failure message. Pre-filter by asserting it matches `\bcharged\b`, since a message that never says whether the customer was charged fails.
- **Reviewer asks**: Does the failure message say plainly what failed, whether the customer was charged, and what to try next, with no jokes, puns or cutesy phrasing?

### UI-287 The same empty-state caption under every control

- **Why it fails**: A row of blank fields with the same caption makes people scan each message for a difference. The setting names and values get lost.
- **Fix**: Explain the empty state once for the group. Give each control one legible value, keep zero distinct from unset, and let people edit it precisely.
- **Check** (Rendered measurement): Group visible, empty text and number fields by sibling containers. Look for the same short English caption such as “Unchanged” or “Not set” in at least three containers. Exclude field names, actions, alerts and hidden text.
- **Passes when**: Fewer than three sibling fields repeat the same empty-state caption.

### UI-288 A status repeats the button without showing the setting

- **Why it fails**: “Track order unchanged” beside “Track order” leaves the sequence and the next action hidden.
- **Fix**: Show the current value or a clearly labeled draft and name the action. If the value is unknown, say what the user can do next without implying a live reading.
- **Check** (Rendered measurement): Compare a visible button’s text with its adjacent passive text. Look for the exact button name followed only by “unchanged”, “not set”, “unset” or “not selected”, ignoring case and trailing punctuation.
- **Passes when**: No adjacent status consists solely of the action label and one of these empty-state phrases.

### UI-292 Middle dots in interface copy

- **Why it fails**: A middle dot leaves readers to guess how two labels or values relate.
- **Fix**: Use sentences for status, explicit units for values and separate layout elements for independent facts.
- **Check** (Rendered measurement): Inspect visible copy, labels, options, placeholders, titles and generated separators. Exclude hidden content and typed field values.
- **Passes when**: No U+00B7 characters in interface copy.

### UI-294 Contextual help looks like another command

- **Why it fails**: A text button such as “Export help” competes with Export. A question mark alone leaves screen reader users guessing what it explains.
- **Fix**: Put a question mark next to the label it explains. Give the button a specific accessible name such as “How export works”. Show the same help by keyboard and touch. Keep support and documentation destinations in navigation.
- **Check** (Rendered measurement): Inspect visible contextual help buttons outside navigation. Check the accessible name for a topic and look for a visible question mark or graphic. Verify the graphic is a question mark in the capture, open help, dismiss it and check that focus returns without changing the work.
- **Passes when**: Every detected contextual help button names its topic and has a visible icon or question mark. The reviewer confirms the glyph and behavior.

### UI-295 An action makes sense only after you try it

- **Why it fails**: “Show all controls” could reveal advanced settings or show the same settings for more items. “Use this order” leaves people guessing when it takes effect.
- **Fix**: Name the scope and the consequence. For a view choice, show both alternatives together, such as “All tracks” and “Vocals only”. For a deferred change, say when it takes effect and show the pending result.
- **Check** (Human judgment): Before opening help, quote the visible action and predict which item changes, what changes and when. For all, more or selected, name the set that grows and what stays the same. Compare visible items before and after. Check the preview, the result and the reverse action in a safe test state. Flag unexplained abbreviations and plausible alternate interpretations. Do not perform irreversible or external actions to verify wording.
- **Reviewer asks**: Can a first-time user tell what changes, where and when, and distinguish a draft edit from saving or applying it without opening help?

### UI-304 A readout that shows only a dash

- **Why it fails**: “Last set: —” takes up room to say nothing, and people can't tell whether it means none, unknown or broken.
- **Fix**: Leave the readout out until it has a value, or say what is missing and how to get it.
- **Check** (Rendered measurement): Read visible text for a label and colon followed by nothing but a dash. Skip tables, definition lists, form fields and controls, where a dash can keep a column aligned.
- **Passes when**: No labelled readout shows only a dash.

### UI-309 Labels shortened to abbreviations

- **Why it fails**: “Exp”, “Lvl” and “Cfg” save a few pixels and leave people guessing.
- **Fix**: Write the whole word and make room for it. Drop a word that adds nothing.
- **Check** (Human judgment): Read every shortened word in labels, buttons, tabs, headings and menus. Leave out units, names and familiar forms such as ID, URL and max.
- **Reviewer asks**: Is every label in whole words, apart from units, names and familiar short forms?
