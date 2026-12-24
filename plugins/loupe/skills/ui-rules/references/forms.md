# Forms

Inputs that make people guess, retype, or fail. Each rule names the defect, the fix, and one check with its pass condition.

### UI-041 Placeholders as the only labels

- **Why it fails**: Once a field is filled, the placeholder is gone and nobody can tell which field held what.
- **Fix**: Keep a visible label above every field.
- **Check** (Rendered measurement): For every visible `input` (except hidden, submit, button, reset and image types), `textarea` and `select`, read `element.labels` and assert at least one label exists with non-empty text and a rendered box of more than 1px in both dimensions. Run it before any value is typed. The only field in a form may instead be named by the submit button beside it, no further away than the field is tall, such as Search, when it also has an accessible name. A named checkbox or radio in a table may be named by the words of its row. A named search box alone beside its visible search icon, and a named message box alone beside a button that shows the word Send, Reply or Post, keep their purpose once filled.
- **Passes when**: 100% of form fields have an associated, visible, non-empty `<label>` (not only `placeholder`, `title` or `aria-label`), or are a form's only field beside a submit button whose words name it (WCAG technique G167). Submit, Continue and Save name nothing. A table choice may be named by its row, a lone search box by its search icon, and a lone message box by its Send button.
- **Also**: eslint-plugin-jsx-a11y: label-has-associated-control

### UI-042 A vague error at the top of the form

- **Why it fails**: "An error occurred" names no field and no fix, and sits far from the problem.
- **Fix**: Mark the field and say exactly what to change.
- **Check** (Scripted interaction): Submit the form empty and with one bad value in Playwright, then for every field the server or validator rejects assert it has `aria-invalid="true"` and an `aria-describedby` that resolves to a visible, non-empty error element inside the same field container. Also assert no single generic banner is the only error shown.
- **Passes when**: Each invalid field has `aria-invalid="true"` plus a visible `aria-describedby` target with non-empty text next to the field; zero cases where only a form-level message appears.

### UI-043 Required fields left unmarked

- **Why it fails**: People find out which fields were required only after they submit.
- **Fix**: Mark the exception: when most fields are required, label the optional ones.
- **Check** (Rendered measurement): For each form, list required fields via `[required]` or `[aria-required=true]`, then read each field's label text. If most fields are required, assert every non-required field's label says optional; otherwise assert every required field's label shows a marker such as `*` or the word required.
- **Passes when**: 100% of the minority-class fields are visibly marked in their label text, and a legend or note explains any asterisk.
- **Also**: eslint-plugin-jsx-a11y: label-has-associated-control

### UI-044 Field widths that ignore the content

- **Why it fails**: A tiny street field and a huge postal code field tell people the wrong thing about what to enter.
- **Fix**: Size each field for its expected answer.
- **Check** (Human judgment): Pre-filter with a DOM query that flags inputs with `maxlength` <= 10, `inputmode=numeric`, or `autocomplete` of `postal-code`, `cc-exp` or `bday-year` whose rendered `getBoundingClientRect().width` equals their container's full width. Screenshot the form for the reviewer.
- **Reviewer asks**: Does each field's width roughly match the length of the answer it expects, so a postal code or year field is visibly narrower than a street address field?

### UI-045 A phone number split across boxes

- **Why it fails**: Separate boxes break paste and autofill, and can't hold international numbers.
- **Fix**: One field, with a format hint and lenient parsing.
- **Check** (Rendered measurement): Locate each phone entry by `input[type=tel]` or `autocomplete` starting with `tel`, and its surrounding label group. Assert the group holds exactly one text input with no `maxlength` below 15.
- **Passes when**: Exactly 1 phone input per phone field and `maxlength` either absent or >= 15 (E.164 allows up to 15 digits); zero groups of 2 or more adjacent short inputs.

### UI-046 A dropdown hides a handful of choices

- **Why it fails**: A menu costs an extra click to compare two or three short choices. A wide, mostly empty field gives them more space than they need.
- **Fix**: Show short choices together as radios or a segmented control. Keep an explicit option for leaving a setting alone when that differs from turning it off.
- **Check** (Rendered measurement): Count meaningful choices, including selectable empty values. Compare text in the rendered font with the field width. Check the same named field in other successful captures at this size and theme.
- **Passes when**: Flag two to four choices unless long labels require more space than the field offers or the same identified field has more than four choices in another captured state. Short binary menus still fail in narrow fields.

### UI-047 Password rules revealed only after failure

- **Why it fails**: The requirements appear only once the password is rejected, so people guess twice.
- **Fix**: Show the rules up front and check them as people type.
- **Check** (Scripted interaction): Load the sign-up form fresh, before any input, and assert that the element referenced by the password field's `aria-describedby` (or the adjacent hint) is visible and lists the rules. Then type one character with Playwright and assert the rule state updates before blur or submit.
- **Passes when**: Rule text is visible and non-empty at 0 keystrokes, includes the minimum length number, and its content or state changes after the first typed character.

### UI-048 A Reset button next to Submit

- **Why it fails**: Reset wipes the whole form in one click and nobody ever wants it.
- **Fix**: Drop Reset; make the main action clear and the exit quiet.
- **Check** (Source pattern): Grep markup and templates for `type=["']?reset["']?` on `button` or `input` elements, and fail on any match that sits in a form with a submit control.
- **Passes when**: Zero matches of `<(button|input)\b[^>]*type=["']?reset` in source.
- **Also**: eslint-plugin-react: react/button-has-type with { reset: false }

### UI-049 Checkboxes you have to hit dead center

- **Why it fails**: The box is tiny and the text isn't a label, so clicking the words does nothing. Try it.
- **Fix**: Wrap the box and text in a label and pad the hit area.
- **Check** (Scripted interaction): For each checkbox and radio, click the center of its label text, then click a point 2px inside the edge of the label box, and assert `checked` toggles each time. Also assert the clickable label box measures at least 24x24 CSS px.
- **Passes when**: Clicking the label text toggles the control, and the label's clickable area is >= 24x24 CSS px (WCAG 2.5.8); 44x44 CSS px is the stronger target (WCAG 2.5.5).
- **Also**: eslint-plugin-jsx-a11y: label-has-associated-control

### UI-050 Errors that fire while you're still typing

- **Why it fails**: The field shouts "invalid" before the person has finished the address. Type in both fields.
- **Fix**: Validate when the person leaves the field, then clear the error as soon as it's fixed.
- **Check** (Scripted interaction): Type a partial invalid value, such as `a@`, into an email field with `page.keyboard.type`, without blurring, and assert no error text is visible and `aria-invalid` is not `true`. Then blur the field and assert the error appears, and finally type a valid value and assert the error is gone by the next animation frame.
- **Passes when**: No visible error before first blur, error visible after blur, error cleared on the input event that makes the value valid.

### UI-281 A send button stranded from the box it submits

- **Why it fails**: The button sits on its own row far below the composer, or off to one side, so it doesn't read as the end of that input and the person looks for how to send.
- **Fix**: Attach the button to the composer: inside the field's frame, on the same row beside it, or directly under it on one of its edges, within 16px.
- **Check** (Rendered measurement): For each form or container that holds exactly one field, a multi-line one (textarea, [contenteditable] or [role=textbox]), and exactly one submit action (type=submit, or a name that starts with send, post, reply, comment, submit, add, ask or save), measure the distance between the field's border box and the button's border box.
- **Passes when**: The button overlaps the field, or the distance between their border boxes is 16px or less.

### UI-289 A select arrow crowds the edge or the selected value

- **Why it fails**: An arrow against the border looks clipped. An arrow over the last letters hides the chosen value.
- **Fix**: Reserve space for one indicator. Inset it from the edge, keep the field clickable across its width and check the longest value with the actual theme and host styles.
- **Check** (Human judgment): Inspect a closed select at native scale, idle and focused. Compare the space around the arrow with the text inset in a narrow and a wide capture. Check the host that draws it, since browser indicators can differ.
- **Reviewer asks**: Is there one visible, vertically centered arrow with clear space between it, the value and the field’s end edge?

### UI-306 A number and its unit in two boxes

- **Why it fails**: Side by side, two full-size controls read as two settings, and the unit takes more room than the number people came to change.
- **Fix**: Draw one field and put the unit menu inside it at the end, only as wide as its longest unit.
- **Check** (Rendered measurement): Find each menu whose options are all units and the number field on the same line. Measure the gap between them, look for one frame drawn round both, and compare their widths.
- **Passes when**: The two touch or share one frame, and the unit is no wider than the number. A pair with a gap between two frames fails.
