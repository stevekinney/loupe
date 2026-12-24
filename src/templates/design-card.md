# Design before you build

The rule cards catch defects. A screen with none of them can still be badly designed: nothing stands out, nothing is grouped, and it looks like no other page in the product. This card is the work that comes before the first line of interface code and continues while you write it. Read it for a new screen or component, a changed layout, or a restyle.

## Read the product first

A new screen should look like it shipped with the screens beside it. Before designing anything, find what the project already decided:

- **Override file**: `ui.rules.md` at the repository root, for type scale, radii, casing, spacing steps and motion.
- **Tokens**: the custom properties, theme file or utility configuration that hold color, spacing, type and radius values. Use them by name. A raw hex code or a pixel value that isn't on the scale is a departure that needs a reason.
- **Components**: search the component folder and the installed component library before writing a control. Reuse first, compose second, build new last.
- **Neighbours**: pick the two existing screens closest to the one you are building. Read their source and capture them rendered. Note the page frame, the heading sizes, the gap between sections, and how a form, a table and an empty state look there.

Say in your plan which tokens, components and neighbouring screens you are following. If the project has none of these, say so and choose one small set of values to use everywhere.

## Write the brief

Write these five lines before the code. If you can't fill one in, ask the person or state your assumption.

- **Job**: who is on this screen and what they came to do.
- **Primary action**: the one thing most people will do here, and what is secondary to it.
- **Content**: every piece of content the screen shows, with its real extremes: the longest name, zero items, one item, five hundred items, a missing optional value, a string a third longer in another language.
- **States**: every state the screen can be in. That includes empty, loading, partial, error, success, disabled and no-permission, and the states one action away: an open menu, an open dialog, a field with a validation error, a row being hovered or focused.
- **Widths**: at least a 375 px phone and a 1280 px desktop, and whether people use it by touch.

Each state in the brief is something you will build and later capture. A state you didn't list is a state you didn't design.

## Compose the screen

### Hierarchy

- Decide what the eye should land on first, second and third, then check it: with the screen blurred or at arm's length, the order should be the page's subject, its main content, and the primary action.
- One primary button in a region. Everything else is a secondary or quiet style.
- Make the important thing stand out by making the rest quieter. Lower-contrast supporting text does more than larger headings.
- Reach for weight and color before size. Two weights and a few sizes carry a whole product.
- Where data is displayed as a label and a value, the value is the content and the label is the quieter of the two. A form field's label is different: it stays as strong as the text typed into the field.

### Grouping and spacing

- Things that belong together sit closer than things that don't. The gap inside a group is smaller than the gap between groups.
- Every gap comes from the project's spacing scale. If there isn't one, use 4, 8, 12, 16, 24, 32 and 48 px and nothing between.
- Separate with space and alignment, not with divider lines, borders or boxes. Don't put a card inside a card, and don't box content that a heading and a gap would separate.
- Align to a few shared edges. Text and forms are left-aligned in left-to-right languages; centering is for a short message alone on a screen.

### Layout

- Content sets the width. Running text is 45 to 75 characters a line. A form is as wide as its longest field needs, not as wide as the window. Tables and canvases may fill the space.
- Capture sibling views together at matching widths and themes (UI-290). Switch back and compare navigation and the first content edge. Check the selected segment at both ends. A control that only belongs to one view goes inside it. Ordinary internal links should preserve Back navigation (UI-167).
- Inspect forms with panels open and controls disabled. Compare actions with their input, excluding the label (UI-013). For short menus, show the same control with a real larger inventory if it varies (UI-046).
- Check first use, populated, filtered and zero-match collections separately (UI-061, UI-291, UI-293). Find the action inside the empty space and try it. Compare the space above and below a centered message (UI-302). Compare wide filter rows with their available space. Inspect task-oriented documentation at full desktop width. Compare alternate editors for the same gesture, controls hidden behind redundant tabs and inline help that shifts the workspace.
- Read generated and accessible copy as well as labels. Replace middle dots with meaning or layout (UI-292).
- Before opening help, quote each unfamiliar action and predict what changes, where and when. For “all”, “more” or “selected”, name exactly which items appear. Check both states against the preview. Flag a second plausible interpretation (UI-295). Look for a question mark beside the topic, a specific accessible name and focus returning on dismissal. A detected graphic still needs visual inspection (UI-294).
- Group destinations with their peers and show which view is open. Check before hover, especially when a header mixes destinations with commands. At desktop width, give search, results and detail the room they need. Apply reading width to paragraphs inside the workspace (UI-290, UI-291).
- The phone layout is its own design. Decide what stacks, what collapses and what moves, instead of letting the desktop layout squeeze.
- Design for the input as well as the width. A touch screen has no hover, so anything shown on hover needs another way to reach it, and targets grow for a finger.
- Decide what happens to text that doesn't fit: wrap it, shorten it, or truncate it with a way to read the rest. A tooltip is not a way on a touch screen.
- Match density to the job. A tool someone uses all day is compact and shows a lot. A flow someone uses once a year has room and explains itself.

### Controls as a group

- Try the decision in words before picking a widget. When two to four short answers fit together, show them side by side. A setting you can leave alone needs a distinct choice for that state. Check the arrow inset on any select you keep.
- Sketch the empty, partly filled and complete group. Give each setting a name and one readable value. Keep zero distinct from unset. Explain a shared range or empty state once. Try precise entry and clearing with a keyboard and by touch.
- For a sequence or route, show what connects to what and where it starts. Name the action that changes it. Distinguish a proposed layout from a known live value, and make the consequence of applying it visible before the user commits.

### Type and color

- Use the project's type scale. Tighten line height on headings, keep body text near 1.5, and use tabular numerals in any column of numbers.
- Start from neutrals. One accent color marks the primary action and the current selection. Red, amber and green mean error, warning and success and are used for nothing else.
- A dark theme is designed, not inverted: surfaces get lighter as they come forward, and saturated colors are toned down.

### Words

- Write the real copy as you build. Placeholder text hides overflow and hides a screen that has nothing to say.
- A heading says what the page is. A button names what will happen, with a verb and a noun: "Delete project", not "OK".
- Use the product's existing word for a thing. Check a neighbouring screen before choosing one.

### States and feedback

- An empty state says what will appear here and offers the first action.
- A loading state has the shape of what is loading, so the layout doesn't jump when it arrives.
- An error says what happened and what to do next, beside the thing that failed.
- Interrupt in proportion to the stakes. A blocking dialog is for an action with consequences, such as deleting or paying. Everything else is a message that doesn't block, and nothing opens over the page on arrival.
- Motion starts from the finished state. Add the animation for people who haven't asked for less motion, so that turning it off never leaves content hidden.
- Every interactive element has a hover, a keyboard focus, a pressed and a disabled appearance, and something visibly responds within a tenth of a second.

## Marks of an unconsidered screen

These are what a screen looks like when nobody made a decision. Each is fine when the project's own design calls for it. None is fine as a default.

- Everything centered, including forms and paragraphs.
- Every section in its own rounded, shadowed card, or cards inside cards.
- A gradient background or gradient text with no brand reason, and a purple-to-blue accent nobody chose.
- Emoji used as icons, or an icon in front of every heading and list item.
- A badge or pill on every item.
- The same gap everywhere, so nothing is grouped.
- Marketing-page scale (a huge heading and deep padding) on a working screen.
- Statistics, testimonials, feature lists or sections the person didn't ask for.
- Three or more accent colors, or a border and a shadow on the same box.
- Sample content that is all the same convenient length.

## Look while you build

Reading code tells you what you meant. Only the rendered screen tells you what you made.

- Capture the first rough version as soon as it renders, with the `ui-verify` capture command, and look at it before adding detail. Fix the composition first: hierarchy, grouping, width. Polish comes after.
- Put your capture beside the neighbouring screen's capture. The page frame, heading size and section spacing should match.
- Capture again after each substantial change. Don't write a whole screen blind and look once at the end.
- Build each state in the brief so that it can be reached, by a URL or by a few clicks, because `ui-verify` will capture it.

When the screen is built, the `ui-verify` skill is the next step, not an optional one.
