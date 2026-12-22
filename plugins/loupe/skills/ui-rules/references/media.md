# Images and media

Pictures, video, and icons that crop, blur, blare, or clash. Each rule names the defect, the fix, and one check with its pass condition.

### UI-141 Video that autoplays with sound

- **Why it fails**: The video starts playing, with sound, as the page loads. It startles people and talks over screen readers.
- **Fix**: Wait for a click, or autoplay muted with captions and visible controls.
- **Check** (Rendered measurement): Launch Chromium with `--autoplay-policy=no-user-gesture-required`, load each page with no interaction, wait 5 seconds, then evaluate every `video` and `audio` element. Assert that any element that has the `autoplay` attribute or is not paused has `muted === true`.
- **Passes when**: Zero `video`/`audio` elements that carry `autoplay` or are playing (`paused === false`) after 5 s with `muted === false` and `volume > 0`. Stricter than WCAG 1.4.2, which only requires a pause/stop or independent volume control once audio has played automatically for more than 3 seconds.
- **Also**: axe-core: no-autoplay-audio (WCAG 1.4.2; often reports needs-review rather than a hard failure)

### UI-142 A crop that cuts off the face

- **Why it fails**: The image is anchored to its bottom edge, so the crop keeps the shirt and loses the face.
- **Fix**: Crop around a focal point (object-position, or a focus point stored per image), so the face stays in frame.
- **Check** (Human judgment): No mechanical check can find a face, so render portrait and landscape test photos with the face off center at each breakpoint and review the crops. To narrow the search, grep stylesheets for `object-fit:\s*cover` and confirm every avatar or portrait slot that uses it sets `object-position` or reads a per-image focal point.
- **Reviewer asks**: At every breakpoint, is the face fully inside the crop for each photo in a cropped avatar or portrait slot?

### UI-143 Dark mode by inverting everything

- **Why it fails**: A blanket filter: invert() turns the interface dark, and turns photos into negatives.
- **Fix**: Build dark mode from color tokens. Leave photos alone, or dim them slightly.
- **Check** (Source pattern): Grep stylesheets and inline styles for an `invert(` filter on the root, body, a page wrapper, or any `img`, `picture`, `video` or `svg` selector. Any match is a failure unless the same rule set re-inverts media elements.
- **Passes when**: Zero matches of the regex `filter\s*:[^;}]*invert\(` on `html`, `body`, a top-level wrapper, or media selectors, except where media elements are explicitly re-inverted with a second `invert(` filter (and that case goes to review).
- **Also**: stylelint: declaration-property-value-disallowed-list with {"filter": ["/invert\\(/"]}

### UI-144 A thumbnail stretched into a hero

- **Why it fails**: A small thumbnail stretched across a wide slot comes out soft and smeared.
- **Fix**: Serve sizes that match the slot with srcset and sizes, and keep a large original.
- **Check** (Rendered measurement): In a Playwright context with `deviceScaleFactor: 2`, wait for every `img` to finish loading, then compare each image's `naturalWidth` with its rendered `clientWidth` multiplied by `devicePixelRatio`. Skip SVG sources.
- **Passes when**: For every non-SVG `img` with `complete === true`, `naturalWidth >= clientWidth * devicePixelRatio` (a ratio of at least 1.0 intrinsic pixel per device pixel); `currentSrc` is the measured candidate.

### UI-145 A broken image collapses the card

- **Why it fails**: When the image fails to load, the browser shows a tiny icon and the alt text, and the card loses its shape. A video whose poster fails shows an empty box, often in another shape.
- **Fix**: Reserve the space with a width and height or an aspect ratio, and show a neutral placeholder when the image or poster fails.
- **Check** (Scripted interaction): Record each image card's bounding box, and the box of each video that has a poster and does not play by itself, on a normal load. Load each poster address as an image too, because a server that answers a missing file with a page reports no failure. Reload once as it is, to see that the same boxes come back with every video's own size known, then reload with `page.route` aborting or fulfilling every image request with a 404, then compare the boxes and check that no failed `img` is left bare.
- **Passes when**: Every video poster loads as an image. With failed images, each card's and each such video's width and height are within 1 CSS px of the baseline, and every `img` with `complete === true` and `naturalWidth === 0` has a visible fallback (placeholder element or styled background) rather than only the browser's broken-image rendering.

### UI-146 Video with no captions

- **Why it fails**: With no captions, the video tells deaf viewers nothing, and nothing to anyone watching with the sound off.
- **Fix**: Ship captions with every video that has speech, and make the CC control easy to find.
- **Check** (Accessibility engine): Run axe-core with the `video-caption` rule on every page that contains a `video` element. Fixing a failure means adding a `track` with `kind="captions"`.
- **Passes when**: Zero `video-caption` violations (WCAG 1.2.2 Captions, Prerecorded). The rule checks that captions exist, not that they are accurate; accuracy is reviewed separately.
- **Also**: eslint-plugin-jsx-a11y: media-has-caption

### UI-147 Images of every shape in one grid

- **Why it fails**: Each product photo keeps its own shape, so names and prices land at different heights.
- **Fix**: Give every tile the same aspect-ratio and fill it with object-fit: cover.
- **Check** (Rendered measurement): Fill the grid with portrait, landscape and square test images, then measure each tile's media container and the top of its name text. Group tiles by visual row using their `getBoundingClientRect().top`.
- **Passes when**: Within each row, every tile's media box has the same height and the name/price text tops are equal, each within 1 CSS px, at 320px and 1280px viewport widths.

### UI-148 Icons from three different sets

- **Why it fails**: Hairline, filled, and heavy icons at different sizes sit side by side, and the toolbar looks assembled from parts.
- **Fix**: Use one icon set, at one stroke weight and one size.
- **Check** (Human judgment): Pre-filter statically by counting distinct icon packages in the dependency manifest and import statements (more than one is a flag), and in the DOM by comparing the computed `stroke-width`, `fill` and rendered size of every `svg` icon on a screen. Then review the icons side by side.
- **Reviewer asks**: Do all icons on the screen share one visual style (stroke weight, filled versus outline, corner treatment and size)?

### UI-149 A hero image that fills the whole screen

- **Why it fails**: The hero takes the entire first screen, so there's no sign of anything below it.
- **Fix**: Keep the hero short enough that the start of the content shows.
- **Check** (Rendered measurement): At 1366x768 and 375x667 viewports, measure the hero and the first content block after it, and assert that block starts far enough above the viewport bottom for a line of text to show without scrolling.
- **Passes when**: At both viewport sizes, the first post-hero content block's `top` is at least one of its own computed `line-height` values above `window.innerHeight` (at least one line of content visible above the fold). A tighter cap such as a hero at most 80vh is a project choice, not a standard.

### UI-150 A logo stuck in a white box

- **Why it fails**: The logo is a JPEG with a white background, so it sits in a white rectangle on the dark footer.
- **Fix**: Use a transparent SVG logo, with a light version for dark backgrounds.
- **Check** (Human judgment): Pre-filter statically: flag any logo image whose `src` matches `\.jpe?g(\?|$)` (JPEG cannot be transparent) and any logo with no dark-mode variant (`prefers-color-scheme` media query, `picture source[media]`, or an SVG using `currentColor`). Then render the page with `colorScheme: 'dark'` and look at the logo.
- **Reviewer asks**: In dark mode, does the logo sit directly on the page background with no visible rectangle behind it?
