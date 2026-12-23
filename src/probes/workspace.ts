import type { Locator } from "playwright";
import type { ProbeResult } from "./types";

// These run inside the page. Keep every comparison local to one app frame.
export function checkDestinations(root: Element): ProbeResult {
  const visible = (node: Element) =>
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    node.getBoundingClientRect().width > 0 &&
    node.getBoundingClientRect().height > 0;
  const transparent = (color: string) =>
    color === "transparent" ||
    /^(?:rgba|hsla)\(.+,\s*0\)$|\/\s*0%?\)$/.test(color);
  const hasCue = (node: Element) => {
    const style = getComputedStyle(node);
    return (
      !transparent(style.backgroundColor) ||
      style.backgroundImage !== "none" ||
      style.boxShadow !== "none" ||
      style.textDecorationLine.includes("underline") ||
      Array.from(node.querySelectorAll("span, u, strong, em")).some(
        (child) =>
          visible(child) &&
          getComputedStyle(child).textDecorationLine.includes("underline"),
      ) ||
      ["top", "right", "bottom", "left"].some(
        (side) =>
          parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
          !transparent(style.getPropertyValue(`border-${side}-color`)),
      ) ||
      node.matches("svg, img, [role=img]") ||
      Array.from(node.querySelectorAll("svg, img, [role=img]")).some(visible)
    );
  };
  const navigation = 'nav, [role="navigation"], [role="tablist"]';
  const actions =
    'a[href], button, [role="link"], [role="button"], [role="tab"], [role="radio"], select';
  const bars = Array.from(root.querySelectorAll(navigation));
  if (root.matches(navigation)) bars.unshift(root);
  const findings = [];
  let tested = false;
  for (const bar of bars) {
    if (
      !visible(bar) ||
      bar.closest('footer, [role="contentinfo"], [role="dialog"], article')
    )
      continue;
    if (bar.matches('nav, [role="navigation"]') && !bar.matches('[role="tablist"]')) {
      const label = bar.getAttribute("aria-label") ||
        (bar.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim();
      const groups = Array.from(bar.querySelectorAll<HTMLElement>("[role=radiogroup]")).filter(
        (group) => visible(group) && !group.closest("form"),
      );
      const destinations = Array.from(bar.querySelectorAll(actions)).some((choice) =>
        visible(choice) && choice.matches('a[href], [role="link"], [role="tab"]'),
      );
      if (label && groups.length > 0 && !destinations) {
        tested = true;
        findings.push({
          element: "nav",
          message: `Named navigation "${label.slice(0, 60)}" contains only radio-style choices. Use links or tabs for destinations so the current view and navigation semantics are explicit.`,
        });
      }
    }
    const choices = Array.from(bar.querySelectorAll(actions)).filter(visible);
    if (choices.length < 2) continue;
    tested = true;
    // A selected button in the banner can't stand in for a current item in
    // the switcher. Only infer a missing selection from explicit false states.
    const empty = choices.every((choice) =>
      choice.matches(
        '[aria-checked="false"], [aria-selected="false"], [aria-pressed="false"]',
      ),
    );
    const frame = bar.closest('nav, [role="navigation"]') ?? bar;
    if (bar !== frame && root.contains(frame)) continue;
    const banner = frame.closest('header, [role="banner"]');
    const parent = frame.parentElement;
    if (!parent || !root.contains(parent)) continue;
    const headers =
      banner && root.contains(banner)
        ? [banner]
        : parent.querySelectorAll(':scope > header, :scope > [role="banner"]');
    for (const header of headers) {
      if (!visible(header)) continue;
      const items = Array.from(header.querySelectorAll(actions)).filter(
        (item) =>
          !item.closest(navigation) &&
          !item.matches(':disabled, [aria-disabled="true"]') &&
          visible(item),
      );
      for (const item of items) {
        if (
          !item.matches(
            'a[href], [role="link"], [aria-pressed], [aria-current], [aria-controls]',
          ) ||
          item.matches(
            '[aria-haspopup], [aria-expanded], [download], [target="_blank"]',
          )
        )
          continue;
        // SVG links and icon-only actions have no visible HTML text to mistake for a label.
        if (!(item instanceof HTMLElement)) continue;
        const label = item.innerText.trim().replace(/\s+/g, " ");
        if (!label) continue;
        const element = `${item.localName} "${label.slice(0, 60)}"`;
        if (
          empty &&
          item.matches(
            '[aria-pressed="true"], [aria-current]:not([aria-current="false"])',
          )
        ) {
          findings.push({
            element,
            message: `Active header destination outside navigation. All ${choices.length} choices are unselected. Show the current view in the same group as its peers.`,
          });
          continue;
        }
        if (
          hasCue(item) ||
          item.closest('h1, h2, [role="heading"]') ||
          item.querySelector("h1, h2, [role=heading]")
        )
          continue;
        const rect = item.getBoundingClientRect();
        const peers = items.filter((peer) => {
          if (peer === item || !item.parentElement?.contains(peer))
            return false;
          const other = peer.getBoundingClientRect();
          return other.top < rect.bottom && other.bottom > rect.top;
        });
        if (peers.length >= 2 && peers.every(hasCue)) {
          findings.push({
            element,
            message: `Only text destination without a visible cue beside ${peers.length} styled header controls. Group it with navigation or give it a visible resting state.`,
          });
        }
      }
    }
  }
  for (const bar of bars) {
    if (!visible(bar)) continue;
    const style = getComputedStyle(bar);
    const choices = Array.from(
      bar.querySelectorAll<HTMLElement>('a[href], [role="link"], [role="tab"], [role="radio"], button'),
    ).filter(visible);
    const selected = choices.find((choice) =>
      choice.matches('[aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]'),
    );
    if (!selected || choices.length < 2) continue;
    const selectedStyle = getComputedStyle(selected);
    const filled = !transparent(selectedStyle.backgroundColor) || selectedStyle.backgroundImage !== "none";
    if (!filled) continue;
    tested = true;
    const barRect = bar.getBoundingClientRect();
    const selectedRect = selected.getBoundingClientRect();
    const border = {
      top: parseFloat(style.borderTopWidth) || 0,
      right: parseFloat(style.borderRightWidth) || 0,
      bottom: parseFloat(style.borderBottomWidth) || 0,
      left: parseFloat(style.borderLeftWidth) || 0,
    };
    const padding = {
      top: parseFloat(style.paddingTop) || 0,
      right: parseFloat(style.paddingRight) || 0,
      bottom: parseFloat(style.paddingBottom) || 0,
      left: parseFloat(style.paddingLeft) || 0,
    };
    // Padding belongs to the ends of the complete strip. Its scrollport can
    // clip either end, even when the scrollable element is a nested wrapper.
    let left = barRect.left + border.left + padding.left;
    let right = barRect.right - border.right - padding.right;
    let top = barRect.top + border.top + padding.top;
    let bottom = barRect.bottom - border.bottom - padding.bottom;
    for (let parent = selected.parentElement; parent; parent = parent.parentElement) {
      const layout = getComputedStyle(parent);
      if (/^(auto|scroll|hidden|overlay)$/.test(layout.overflowX)) {
        const extra = parent.scrollWidth - parent.clientWidth;
        const origin = layout.direction === "rtl" ? -extra : 0;
        left += origin - parent.scrollLeft;
        right += origin - parent.scrollLeft + extra;
      }
      if (/^(auto|scroll|hidden|overlay)$/.test(layout.overflowY)) {
        const extra = parent.scrollHeight - parent.clientHeight;
        const origin = layout.flexDirection === "column-reverse" ? -extra : 0;
        top += origin - parent.scrollTop;
        bottom += origin - parent.scrollTop + extra;
      }
      if (parent === bar) break;
    }
    const stolen =
      (padding.left > 0 && selectedRect.left < left - 1) ||
      (padding.right > 0 && selectedRect.right > right + 1) ||
      (padding.top > 0 && selectedRect.top < top - 1) ||
      (padding.bottom > 0 && selectedRect.bottom > bottom + 1);
    const overlap = choices.some((choice) => {
      if (choice === selected) return false;
      const rect = choice.getBoundingClientRect();
      return selectedRect.left < rect.right - 1 && selectedRect.right > rect.left + 1 &&
        selectedRect.top < rect.bottom - 1 && selectedRect.bottom > rect.top + 1;
    });
    if (stolen || overlap) {
      findings.push({
        element: bar.localName,
        message: "Selected segmented navigation item overlaps its peers or steals the navigation inset.",
      });
    }
  }
  if (!tested)
    return {
      status: "not-applicable",
      reason: "No visible multi-choice navigation in scope.",
    };
  return findings.length ? { status: "fail", findings } : { status: "pass" };
}

export function checkCollectionWidth(root: Element): ProbeResult {
  const visible = (node: Element) =>
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    node.getBoundingClientRect().width > 0 &&
    node.getBoundingClientRect().height > 0;
  const searches = root.querySelectorAll<HTMLInputElement>(
    'input[type="search"], [role="searchbox"], input[type="text"], input:not([type])',
  );
  const inspected = new Set<Element>();
  const findings = [];
  for (const field of searches) {
    if (
      !visible(field) ||
      field.closest('article, dialog, [role="dialog"], aside, footer')
    )
      continue;
    const name = [
      field.getAttribute("aria-label"),
      field.placeholder,
      ...Array.from(field.labels ?? [], (label) => label.innerText),
      ...(field.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent),
    ].join(" ");
    if (
      !field.matches('input[type="search"], [role="searchbox"]') &&
      !field.closest('search, [role="search"]') &&
      !/\b(search|filter|find)\b/i.test(name)
    )
      continue;

    // Only compare related filters in the same workspace. A populated detail column is occupied space.
    const group = field.closest('search,[role=search],form,section,aside,main');
    const host = group?.closest('main,[role=main]') ?? group;
    // A checkbox in the first result may sit directly below the query. Require
    // a search control group or an explicit filter label outside result items.
    const labelOf = (node: HTMLElement) =>
      node.closest("label") ?? (node instanceof HTMLInputElement ? node.labels?.[0] : null);
    const toggles = group?.querySelectorAll<HTMLElement>('input[type=checkbox],[role=switch]') ?? [];
    const toggle = [...toggles].find((node) => {
      if (!visible(node)) return false;
      const item = node.closest('li,article,tr,[role=listitem],[role=article],[role=row],[role=option],[role=treeitem]');
      if (item && !item.contains(field)) return false;
      const controls = node.closest('search,[role=search],[role=toolbar],fieldset');
      if (controls?.contains(field) || controls?.matches('search,[role=search]')) return true;
      const title = node.getAttribute("aria-label") || labelOf(node)?.innerText ||
        (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" ").trim() ||
        node.innerText;
      return /\b(?:only|filter|show|hide|include|exclude|favorites?|favourites?|pinned|starred)\b/i.test(title);
    });
    if (group && host && toggle) {
      const fieldBox = field.getBoundingClientRect();
      const label = labelOf(toggle);
      const toggleBox = toggle.getBoundingClientRect();
      // Only count free space on this row. A grid or flex layout can be nested
      // between the main landmark and the filter, with a separate detail column.
      let right = host.getBoundingClientRect().right;
      for (let column: Element | null = field; column && column !== host; column = column.parentElement) {
        const parent: Element | null = column.parentElement;
        if (!parent) break;
        for (const peer of parent.children) {
          if (peer === column || peer.contains(toggle) || !visible(peer)) continue;
          const box = peer.getBoundingClientRect();
          if (box.left >= fieldBox.right && box.top < fieldBox.bottom && box.bottom > fieldBox.top)
            right = Math.min(right, box.left);
        }
      }
      const available = right - fieldBox.left;
      if (toggleBox.top > fieldBox.bottom - 1 && toggleBox.top - fieldBox.bottom <= 64 &&
          Math.abs(toggleBox.left - fieldBox.left) <= 16 && available > 2 * fieldBox.width &&
          available > fieldBox.width + Math.max(label?.getBoundingClientRect().width ?? 0, 160) + 48) {
        findings.push({ element: "search", message: `Search and its toggle stack with ${Math.round(available - fieldBox.width)}px unused beside the field. Keep related filters in one row when they fit.` });
        inspected.add(group);
      }
    }

    // Compare a whole collection with its own preceding chrome. A narrow
    // search box or article inside a full-width workspace is fine.
    for (
      let region = field.parentElement;
      region && region !== root;
      region = region.parentElement
    ) {
      if (region.matches('header, [role="banner"]')) break;
      if (region.matches('nav, [role="navigation"]')) continue;
      const parent = region.parentElement;
      if (!parent) break;
      const area = region.getBoundingClientRect();
      const frame = Array.from(parent.children).find(
        (sibling) =>
          sibling.matches(
            'header, nav, [role="banner"], [role="navigation"], [role="tablist"]',
          ) &&
          sibling.getBoundingClientRect().bottom <= area.top + 1 &&
          sibling.getBoundingClientRect().width >= 960 &&
          visible(sibling),
      );
      if (!frame) continue;
      if (inspected.has(region)) break;
      const results = region.querySelectorAll(
        'article, [role="article"], [role="row"], tbody tr, li, [role="listitem"], [role="option"], nav button, nav a[href], [role="navigation"] [role="link"]',
      );
      let count = 0;
      for (const result of results) {
        if (
          result.parentElement?.closest(
            'article, [role="article"], li, [role="listitem"]',
          )
        )
          continue;
        if (visible(result) && ++count === 2) break;
      }
      if (count < 2) continue;
      inspected.add(region);
      const bounds = frame.getBoundingClientRect();
      const left = area.left - bounds.left;
      const right = bounds.right - area.right;
      if (
        area.width < bounds.width * 0.6 &&
        Math.min(left, right) >= 192 &&
        Math.abs(left - right) <= 16
      ) {
        findings.push({
          element:
            region.getAttribute("aria-label") ||
            region.querySelector("h1,h2,h3")?.textContent?.trim() ||
            region.localName,
          message: `Search and results occupy ${Math.round(area.width)}px of a ${Math.round(bounds.width)}px frame with ${Math.round(left)}px and ${Math.round(right)}px gutters. Use the space for browsing and limit line length inside the detail.`,
        });
      }
      break;
    }
  }
  if (!inspected.size)
    return {
      status: "not-applicable",
      reason:
        "No searchable collection with wide sibling navigation or header in scope.",
    };
  return findings.length ? { status: "fail", findings } : { status: "pass" };
}

// Match rendered action names using the same accessible-name algorithm as the
// browser tests. A child image, referenced label or SVG can name a button.
export async function inspectEmptyCollections(scope: Locator) {
  const namedActions = (name: RegExp) =>
    scope.getByRole("button", { name, disabled: false }).or(scope.getByRole("link", { name, disabled: false })).elementHandles();
  const create = await namedActions(/\b(create|import|add|invite|start|new|save|upload|open|browse|choose|connect|load|go to)\b/i);
  const recovery = await namedActions(/\b(clear|reset|remove|show all|try again|change|edit|search|back)\b/i);
  const filterRecovery = await namedActions(/\b(?:(?:clear|reset|remove|edit|change) (?:all )?(?:filters?|search|criteria)|show all)\b/i);
  try {
    return await scope.evaluate((root, { create, recovery, filterRecovery }) => {
      const findings: { message: string; element: string }[] = [];
      let checked = 0;
      const visible = (element: Element) => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
      const emptyMessage = /^(?:no (?:matching|saved) [^.!?\n]{2,80}|no (?:results|matches)\b|nothing here yet\b|your [\w ’'-]{2,45} is empty\b)/i;
      const generic = /^no [\w ’'-]{2,45}(?: yet| found| available| to show| here| results| matches)(?:[.!?]|$)/i;
      for (const notice of root.querySelectorAll<HTMLElement>("p,h1,h2,h3,h4,[role=status],[role=heading]")) {
        const text = (notice.innerText || notice.textContent || "").trim();
        if (!visible(notice) || !(emptyMessage.test(text) || generic.test(text))) continue;
        const regions = 'main,section,article,aside,[role=region],[role=main],[role=list],dialog';
        const panel = notice.closest(regions) ?? root;
        // The notice, its filters and its actions can have separate wrappers,
        // but they must all belong to this collection in the inspected scope.
        const local = (control: Node): control is Element => {
          if (!(control instanceof Element) || !root.contains(control) || (control.closest(regions) ?? root) !== panel ||
            control.closest("[inert]") || !visible(control)) return false;
          // A dialog may live inside its launcher's navigation. Only chrome inside
          // that dialog disqualifies an action in its own empty state.
          const chrome = control.closest("header,nav,[role=banner],[role=navigation]");
          const dialog = panel.closest("dialog");
          return !chrome || (dialog !== null && !dialog.contains(chrome));
        };
        const searches = [...panel.querySelectorAll('input[type=search],[role=searchbox]')].filter(local);
        // A plural collection can be empty even when the whole action area was omitted.
        // A standalone status such as “No changes yet” does not identify a collection.
        const collection = /^no (?!changes?\b|updates?\b|errors?\b|warnings?\b)[\w ’'-]+s (?:yet|found|available|to show|here)\b/i.test(text);
        if (!emptyMessage.test(text) && !collection && !searches.length && !create.some(local)) continue;
        const filtered = /^no (matching|results|matches)\b/i.test(text) || searches.some((search) => search instanceof HTMLInputElement && !!search.value);
        // “No projects found” can follow a non-text filter or an empty collection.
        // Accept explicit filter recovery in this case without counting unrelated resets.
        const ambiguousResults = /\bfound\b/i.test(text);
        const relevant = filtered ? recovery : ambiguousResults ? [...create, ...filterRecovery] : create;
        checked++;
        const element = text.slice(0, 60);
        const actions = relevant.filter((control) =>
          local(control) &&
          (!control.closest('[role=toolbar]') || ((filtered || ambiguousResults) && filterRecovery.includes(control))));
        // An editable composer is the local first action for a new conversation.
        // Send often stays disabled until the author enters the first character.
        const composer = !filtered && /\b(messages|comments|replies)\b/i.test(text) &&
          [...panel.querySelectorAll('textarea:enabled:not([readonly]), [contenteditable="true"]')].some((editor) =>
            local(editor) && !editor.closest('[aria-disabled=true],[aria-readonly=true]') &&
            [...(editor.closest("form") ?? panel).querySelectorAll<HTMLElement>('button,[role=button],input[type=submit]')]
              .some((control) => local(control) && /\b(send|post|reply)\b/i.test(
                control.getAttribute("aria-label") || control.innerText || (control as HTMLInputElement).value || "",
              )));
        if (!actions.length && !composer)
          findings.push({ element, message: "Empty results need a usable local action to start or recover. Header actions alone leave the empty area stranded." });
        if (!filtered && searches.length && /\byet\b/i.test(notice.innerText))
          findings.push({ element, message: "Search is visible before the first item exists. Offer creation or import in the empty workspace." });
      }
      return { checked, findings };
    }, { create, recovery, filterRecovery });
  } finally {
    await Promise.all([...create, ...recovery, ...filterRecovery].map((handle) => handle.dispose()));
  }
}
