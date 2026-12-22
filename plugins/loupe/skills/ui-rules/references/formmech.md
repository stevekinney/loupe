# Form mechanics

Form wiring that looks right and behaves wrong: the wrong button submits, the wrong field turns red. Each rule names the defect, the fix, and one check with its pass condition.

### UI-179 A helper button that submits the form

- **Why it fails**: A button inside a form defaults to type=\"submit\". Click “Formatting tips” and the half-written post is sent.
- **Fix**: Give every button that isn't the submit button type=\"button\".
- **Check** (Scripted interaction): For every non-submit helper button inside a form, fill the form's fields with valid values, click the button, and listen for a `submit` event and any network request on the form's action. Also press Enter in a text field and confirm the only submission comes from the designated submit control.
- **Passes when**: Zero `submit` events and zero form-action requests are fired by clicking any helper button; each helper button has `button.type` equal to `button` (or `reset`) rather than the default `submit`.
- **Also**: eslint-plugin-react: react/button-has-type

### UI-180 Radio buttons with no question attached

- **Why it fails**: The question is a plain paragraph, so a screen reader announces “Email, radio button” without ever saying what's being asked.
- **Fix**: Wrap the choices in a fieldset and put the question in its legend.
- **Check** (Rendered measurement): Group all `input[type=radio]` by `name` and, for each group, find the nearest `fieldset` ancestor and read its `legend` text, or else the nearest `[role=radiogroup]` and its accessible name from `aria-labelledby` or `aria-label`. Fail any group with no such named container.
- **Passes when**: 100% of radio groups (two or more radios sharing a `name`) sit inside a `fieldset` with a non-empty `legend` or a `[role=radiogroup]` with a non-empty accessible name.

### UI-181 The wrong field marked invalid

- **Why it fails**: The message is about the email, but the red border and aria-invalid landed on the name field above it.
- **Fix**: Mark the field the message is about, and connect the message to that field.
- **Check** (Scripted interaction): Fill a form so exactly one field is invalid (for example a malformed email with a valid name), submit it, and read `aria-invalid` on every control. Assert the invalid control's `aria-invalid` is `true` and that the element referenced by its `aria-describedby` contains the error text.
- **Passes when**: Exactly one control has `aria-invalid="true"`, it is the control the message is about, and the message element is referenced by that control's `aria-describedby`; all other controls are not `aria-invalid="true"`.

### UI-182 An error message the field doesn't know about

- **Why it fails**: The error is visible, but nothing ties it to the input, so a screen reader user hears “invalid” and never hears why.
- **Fix**: Give the message an id and reference it from the input's aria-describedby.
- **Check** (Scripted interaction): Trigger a validation error on a field, then assert the field's computed accessible description equals the visible error text. Use Playwright's `toHaveAccessibleDescription` on the control.
- **Passes when**: The control's accessible description contains the full visible error message text, via `aria-describedby` (or `aria-errormessage`) pointing at an element that exists and is non-empty.
- **Also**: eslint-plugin-jsx-a11y: aria-proptypes

### UI-183 Autofill turned off for no reason

- **Why it fails**: autocomplete=\"off\" on an email field means the browser won't offer the address it already knows, so everyone types it by hand.
- **Fix**: Leave autofill on and say what the field holds: autocomplete=\"email\", \"name\", \"street-address\", and so on.
- **Check** (Source pattern): Grep markup and templates, case-insensitively, for `autocomplete` set to `off` on any input or enclosing form that collects a name, email, phone or address. Replace each with the matching autocomplete token.
- **Passes when**: Zero matches of the pattern `autocomplete\s*=\s*[{"']*\s*["']off["']` on, or inside a form containing, controls for name, email, telephone or address data (WCAG 1.3.5 token purposes).
- **Also**: eslint-plugin-jsx-a11y: autocomplete-valid; axe-core: autocomplete-valid (validates token values only; it does not flag `off`)

### UI-184 A date picker that accepts a date in the past

- **Why it fails**: Nothing stops a booking for last March, so the form accepts it and the mistake surfaces at the door.
- **Fix**: Set min and max on the input, grey out impossible days in the picker, and say why a date was refused.
- **Check** (Scripted interaction): Enter a date earlier than today into the date field, submit, and assert the form is refused with a visible reason. Also read the input's `min` and `max` attributes.
- **Passes when**: For a date that must not be in the past, the input has a `min` attribute no earlier than today, `input.validity.rangeUnderflow` is true for the past date, no submission request is sent, and a visible message names the reason.

### UI-185 A failed submit that clears the form

- **Why it fails**: One field was wrong, and the page reloaded with every field empty, so the person has to type it all again.
- **Fix**: Keep every value after a failed submit, and mark only the field that needs fixing.
- **Check** (Scripted interaction): Fill every field, make exactly one value invalid (or have the server reject it with a 4xx via `page.route`), submit, and read every field's value afterwards. Include selects, checkboxes and radios.
- **Passes when**: After the failed submit, every field the person filled has the same value as before, and only the invalid field is marked with an error.

### UI-186 A format hint that disappears as you type

- **Why it fails**: The only instruction is the placeholder, so it vanishes with the first keystroke, right when you need to check it.
- **Fix**: Put the hint in visible text below the label, connected with aria-describedby.
- **Check** (Rendered measurement): For every input whose `placeholder` contains a digit, `@`, `(`, `MM`, `DD` or `YYYY` (a format example), resolve its `aria-describedby` ids and check they point to visible, non-empty text outside the input. Then type one character and re-check that the hint is still visible.
- **Passes when**: Every format-bearing placeholder is duplicated by visible text referenced from `aria-describedby`, and that text's bounding box is non-empty and visible after typing a character; placeholder-only hints fail. This is a heuristic for what counts as a hint.

### UI-187 A single choice with two answers selected

- **Why it fails**: A custom segmented control lost track of its state, so Monthly and Annual both look selected and both report themselves as checked.
- **Fix**: Let one source of truth decide the selection, or use native radio buttons, which can't do this.
- **Check** (Scripted interaction): Click each visible enabled option in several orders. Count every selected option after each click, including any disabled option that stayed selected.
- **Passes when**: After every click, exactly 1 option in the group has `aria-checked="true"` (or `:checked`, or `aria-pressed="true"` for toggle buttons used as a segmented control), and it is the option last clicked.

### UI-188 “Required” in the label, but not in the code

- **Why it fails**: The label says required, but the input has no required attribute and nothing checks it, so an empty form goes through.
- **Fix**: Add the required attribute (or validate on the server and client), so an empty field is caught and announced.
- **Check** (Rendered measurement): For every form control whose label text, including a visually hidden part, contains `required` or an asterisk, read its `required` property and `aria-required` attribute. Also submit with that field empty and confirm validation blocks the submission.
- **Passes when**: Every control labelled as required has `required` true (or `aria-required="true"` plus script validation that blocks an empty submit), and an empty submit sends no request and shows an error for that field.

### UI-272 A required field marked wrong before you touch it

- **Why it fails**: The form loads with the empty Email field already set to aria-invalid, so a screen reader says “invalid entry” before the person has typed anything.
- **Fix**: Keep aria-invalid="false" until the person has left the field or tried to submit, then set it to match the error shown.
- **Check** (Scripted interaction): Open the form in a fresh page with a GET, without typing, focusing or submitting anything, and read `aria-invalid` on every enabled input, select and textarea whose value is empty.
- **Passes when**: Zero empty, untouched controls with `aria-invalid="true"` on a fresh load. A value the server rejected and sent back filled in and marked invalid is fine.

### UI-273 A failed submit leaves focus on the button

- **Why it fails**: The email is wrong, but focus stays on Create account. A keyboard or screen reader user hears nothing and has to hunt back up the form for the error.
- **Fix**: After a failed submit, move focus to the first invalid field, or to an error summary that links to each one.
- **Check** (Scripted interaction): Fill the form, make one field invalid, focus the submit button and submit. Wait for validation to finish, then read `document.activeElement`.
- **Passes when**: After the failed submit, `document.activeElement` is the first invalid field in DOM order, or an error summary (a focused element that is not a form control, or one inside `role="alert"`). It is not the submit button or `body`.
