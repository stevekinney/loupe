import type { Locator } from "playwright";
import type { Finding, ProbeResult } from "./types";

// Executed in the inspected document. Match controls by page, stable identity and label.
// Only measurements live across captures, never input values or serialized form data.
export function observeControls(root: Element) {
  const route = location.origin + location.pathname;
  const visible = (element: Element) => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
  const selects = [];
  const context = document.createElement("canvas").getContext("2d");
  for (const select of root.querySelectorAll<HTMLSelectElement>("select:not([multiple])")) {
    if (select.size > 1 || !visible(select)) continue;
    const label = select.labels?.[0]?.cloneNode(true) as HTMLElement | undefined;
    label?.querySelectorAll("select").forEach((field) => field.remove());
    const name = select.getAttribute("aria-label") || label?.textContent?.trim() || select.name || select.id;
    const options = Array.from(select.options).filter((option, index) =>
      option.label.trim() && !option.hidden && !option.disabled && !option.closest("optgroup[disabled], optgroup[hidden]") &&
      !(index === 0 && /^(?:(?:select|choose|pick|please)\b|--)|(?:…|\.\.\.)$/i.test(option.label.trim())),
    );
    const style = getComputedStyle(select);
    if (context) context.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
    const lengths = options.map((option) => context?.measureText(option.label.trim()).width ?? 0);
    const width = Math.round(select.getBoundingClientRect().width);
    const identity = select.id || select.name;
    const key = identity && name ? JSON.stringify([route, identity, name]) : "";
    selects.push({ key, name, width, count: options.length,
      longest: Math.max(0, ...lengths), em: parseFloat(style.fontSize),
      textWidth: lengths.reduce((sum, length) => sum + length, 0) });
  }
  // A status message above the page takes its own space and moves the whole page down by its height.
  const main = document.querySelector<HTMLElement>("main, [role=main]");
  const inFlow = (element: Element) => {
    for (let node: Element | null = element; node && !node.contains(main); node = node.parentElement)
      if (/absolute|fixed|sticky/.test(getComputedStyle(node).position)) return false;
    return true;
  };
  // Restore the scroll of every panel around the page, as the regions below do.
  let scrolled = 0;
  for (let node = main?.parentElement; node; node = node.parentElement)
    scrolled += node === document.scrollingElement ? scrollY : node.scrollTop;
  const messages = '[role=status],[role=alert]';
  const pushed = main && {
    top: main.getBoundingClientRect().top + scrolled,
    messages: [...document.querySelectorAll(messages)].filter((item) => visible(item) && !item.parentElement?.closest(messages) &&
      !item.contains(main) && item.compareDocumentPosition(main) === Node.DOCUMENT_POSITION_FOLLOWING && inFlow(item))
      .reduce((sum, item) => sum + item.getBoundingClientRect().height, 0),
  };
  // A region pinned to the window, or placed against something outside the page, doesn't move with it.
  const movesWithPage = (bar: HTMLElement) => {
    for (let node: HTMLElement | null = bar; node && node !== main; node = node.parentElement) {
      const { position } = getComputedStyle(node);
      if (position === "fixed" || (position === "absolute" && !main?.contains(node.offsetParent))) return false;
    }
    return true;
  };
  const bars = [];
  const instances = new Map<string, number>();
  const navigation = 'nav, [role=navigation], [role=tablist]';
  const regions = [...root.querySelectorAll<HTMLElement>(navigation)];
  if (root instanceof HTMLElement && root.matches(navigation)) regions.unshift(root);
  for (const bar of regions) {
    if (!visible(bar)) continue;
    const candidates = [...bar.querySelectorAll<HTMLElement>('a[href],[role=tab],[role=radio],button[aria-pressed]')].filter(visible);
    const groups = new Map<Element, HTMLElement[]>();
    for (const choice of candidates) {
      const group = choice.closest<HTMLElement>('[role=tablist],[role=radiogroup]');
      const owner = group && bar.contains(group) ? group : bar;
      const choices = groups.get(owner) ?? [];
      choices.push(choice);
      groups.set(owner, choices);
    }
    const primary = [...groups.values()].find((choices) => choices.some((choice) =>
      choice.matches('[aria-current]:not([aria-current=false]),[aria-selected=true],[aria-checked=true],[aria-pressed=true]')) && choices.length >= 2);
    if (!primary) continue;
    const choices = primary;
    const labels = choices.map((item) => (item.getAttribute("aria-label") || item.innerText).trim());
    if (new Set(labels).size !== labels.length || labels.includes("")) continue;
    const name = bar.getAttribute("aria-label") || bar.localName;
    const box = bar.getBoundingClientRect();
    const first = choices[0]!.getBoundingClientRect();
    // Revealing a selected tab scrolls the strip or a wrapper inside it.
    // Compare the first item's layout position in the same unscrolled frame.
    let x = first.x;
    let y = first.y;
    for (let parent = choices[0]!.parentElement; parent; parent = parent.parentElement) {
      x += parent.scrollLeft;
      y += parent.scrollTop;
      if (parent === bar) break;
    }
    // Repeated destinations in a header and footer are distinct navigation instances.
    // Match by landmark and occurrence, independently of their geometry and selected item.
    const landmark = bar.closest('header,footer,main,aside,[role=banner],[role=contentinfo],[role=main],[role=complementary]');
    const identity = JSON.stringify([location.origin, landmark?.getAttribute("role") || landmark?.localName, name, labels]);
    const instance = instances.get(identity) ?? 0;
    instances.set(identity, instance + 1);
    // Restore scroll inside outer panels, stopping at a fixed viewport anchor.
    // A sticky header can reach the edge partway through a scroll. Record
    // which edge actually holds it so we only discount that part of the motion.
    let dx = 0;
    let dy = 0;
    let sticky;
    for (let node: HTMLElement | null = bar; node; node = node.parentElement) {
      if (node !== bar) {
        dx += node === document.scrollingElement ? scrollX : node.scrollLeft;
        dy += node === document.scrollingElement ? scrollY : node.scrollTop;
      }
      const css = getComputedStyle(node);
      if (css.position === "fixed") break;
      if (sticky || css.position !== "sticky") continue;
      let frame = node.parentElement;
      while (frame && frame !== document.scrollingElement &&
        !/(auto|scroll|hidden|overlay)/.test(getComputedStyle(frame).overflow)) frame = frame.parentElement;
      const viewport = !frame || frame === document.scrollingElement;
      const rect = node.getBoundingClientRect();
      const left = viewport ? 0 : frame!.getBoundingClientRect().left + frame!.clientLeft;
      const top = viewport ? 0 : frame!.getBoundingClientRect().top + frame!.clientTop;
      const right = left + (viewport ? document.documentElement.clientWidth : frame!.clientWidth);
      const bottom = top + (viewport ? document.documentElement.clientHeight : frame!.clientHeight);
      const pinned = (gap: number, inset: string) => Math.abs(gap - parseFloat(inset)) <= 1;
      sticky = {
        x: { inset: x + dx - rect.left, offset: viewport ? scrollX : frame!.scrollLeft, start: pinned(rect.left - left, css.left), end: pinned(right - rect.right, css.right) },
        y: { inset: y + dy - rect.top, offset: viewport ? scrollY : frame!.scrollTop, start: pinned(rect.top - top, css.top), end: pinned(bottom - rect.bottom, css.bottom) },
      };
    }
    bars.push({ key: identity + "#" + instance, name, insetX: x - box.x, insetY: y - box.y, height: box.height,
      x: x + dx, y: y + dy, bottom: box.bottom + dy, sticky,
      page: main?.contains(bar) && main !== bar && movesWithPage(bar) ? pushed ?? undefined : undefined });
  }
  return { selects, bars };
}

export type Observations = ReturnType<typeof observeControls>;

type NavigationBar = Observations["bars"][number];

export function navigationMoved(a: NavigationBar, b: NavigationBar) {
  // Navigation inside the page may move with it, only as far as status messages above the page explain.
  const down = a.page && b.page ? b.page.top - a.page.top : 0;
  const moved = a.page && b.page && Math.abs(down - (b.page.messages - a.page.messages)) <= 1 ? down : 0;
  const distance = (axis: "x" | "y", edge: "x" | "y" | "bottom") => {
    const from = a.sticky?.[axis];
    const to = b.sticky?.[axis];
    const held = [from, to].some((side) => side?.start || side?.end);
    const shift = b[edge] - a[edge] - (axis === "y" && !held ? moved : 0);
    if (!from || !to) return Math.abs(shift);
    if (Math.abs(to.inset - from.inset) > 1) return Math.abs(to.inset - from.inset);
    if (from.offset === to.offset) return Math.abs(shift);
    // When both are stuck to the same edge, compare viewport coordinates.
    // When only one is stuck, motion can only consume the intervening scroll.
    const delta = to.offset - from.offset;
    if ((from.start && to.start) || (from.end && to.end)) return Math.abs(shift - delta);
    if (delta > 0 ? to.start || from.end : from.start || to.end)
      return Math.max(0, Math.min(0, delta) - shift, shift - Math.max(0, delta));
    return Math.abs(shift);
  };
  return Math.max(Math.abs(a.insetX - b.insetX), Math.abs(a.insetY - b.insetY),
    Math.abs(a.height - b.height), distance("x", "x"), distance("y", "y"), distance("y", "bottom")) > 1;
}

export function inspectCopy(root: Element) {
  const out: { element: string; message: string }[] = [];
  const inspect = (element: Element, source: string, text?: string | null) => {
    if (!text?.includes("·")) return;
    out.push({
      element: element.localName + (element.id ? "#" + element.id : ""),
      message: `Middle dot in ${source} “${text.trim().replace(/\s+/g, " ").slice(0, 80)}”. Name the relationship or use layout to separate fields.`,
    });
  };
  if (root === document.body) inspect(root, "page title", document.title);
  for (const element of [root, ...root.querySelectorAll("*")]) {
    const style = getComputedStyle(element);
    if (style.visibility !== "visible" || element.closest("script,style,template,noscript")) continue;
    // A display:contents node has no box. Its own computed visibility still applies
    // to its text, while the nearest box accounts for display and ancestor opacity.
    let box: Element | null = element;
    while (box && getComputedStyle(box).display === "contents") box = box.parentElement;
    if (!box?.checkVisibility({ checkOpacity: true })) continue;
    // Text nodes in editable controls represent their value data, not interface copy. A visible display:contents
    // wrapper is intentionally not excluded: its text still renders through its parent.
    if (!element.matches("textarea,option,optgroup") && !(element instanceof HTMLElement && element.isContentEditable)) {
      for (const node of element.childNodes)
        if (node.nodeType === Node.TEXT_NODE) inspect(element, "copy", node.textContent);
    }
    for (const attribute of ["aria-label", "alt", "placeholder", "title"])
      inspect(element, attribute, element.getAttribute(attribute));
    if (element instanceof HTMLInputElement && /^(submit|reset|button)$/.test(element.type))
      inspect(element, "button", element.value);
    if (element instanceof HTMLSelectElement) {
      // Closed native menus give even their usable options no layout box. Check
      // the styles on the item and group before reading the displayed label.
      for (const item of element.querySelectorAll<HTMLOptionElement | HTMLOptGroupElement>("option,optgroup")) {
        if (item.closest("[hidden]") || getComputedStyle(item).visibility !== "visible") continue;
        const group = item.closest("optgroup");
        const suppressed = [item, group].some((part) => {
          if (!part) return false;
          const style = getComputedStyle(part);
          return style.display === "none" || style.opacity === "0" || style.contentVisibility === "hidden";
        });
        if (!suppressed) inspect(item, "option label", item.label);
      }
    }
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      if (style.display !== "none" && style.visibility === "visible" && style.opacity !== "0")
        inspect(element, pseudo, style.content);
    }
  }
  return out;
}

export async function inspectContextualHelp(scope: Locator): Promise<ProbeResult> {
  // Use the browser-facing role and name, including aria-labelledby. Support
  // links and requests for assistance are distinct from local explanations.
  const contextual = scope.getByRole("button", {
    name: /^(?:help (?:with|for|about|on) .+|how .+ works?|(?!(?:get|need|request|ask for|seek|contact|open|show|find|provide|offer|send)\b).+ help)$/i,
  });
  const generic = scope.getByRole("button", { name: /^(?:help|\?)$/i });
  const unnamed = scope.getByRole("button", { name: "", exact: true }).filter({ hasText: /^\s*\?\s*$/ });
  const missingTopic = await generic.or(unnamed).evaluateAll((nodes) => nodes
    .filter((node) => !node.closest('nav,[role=navigation],[role=menubar]') &&
      node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    .map((node) => ({ element: node.localName, message: "Give the help button an accessible name that identifies what it explains." })));
  const result = await contextual.evaluateAll((nodes) => {
    const findings: Finding[] = [];
    let checked = 0;
    for (const node of nodes) {
      if (!(node instanceof HTMLElement) || node.closest('nav,[role=navigation],[role=menubar]') ||
          !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      checked++;
      // The capture review distinguishes a question mark from unrelated artwork.
      const graphic = [node, ...node.querySelectorAll("*")].some((part) => {
        const style = getComputedStyle(part);
        if (!part.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
            !part.getBoundingClientRect().width || !part.getBoundingClientRect().height) return false;
        if ([...part.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim() === "?")) return true;
        if (part.matches("img,canvas,svg :is(path,use,circle,rect,polygon,polyline,ellipse,text,image)") || style.maskImage !== "none" || style.backgroundImage.includes("url(")) return true;
        return ["::before", "::after"].some((pseudo) => {
          const icon = getComputedStyle(part, pseudo);
          return icon.display !== "none" && icon.visibility === "visible" && icon.opacity !== "0" &&
            (icon.content.includes("?") || (icon.content !== "none" && (icon.maskImage !== "none" || icon.backgroundImage.includes("url("))));
        });
      });
      if (!graphic)
        findings.push({ element: node.innerText.trim().slice(0, 60) || node.localName,
          message: "Contextual help lacks a visible cue. Put a question mark beside the control it explains and keep the topic in its accessible name." });
    }
    return { checked, findings };
  });
  if (!result.checked && !missingTopic.length)
    return { status: "not-applicable", reason: "No contextual help buttons in scope." };
  const findings = [...missingTopic, ...result.findings];
  return findings.length ? { status: "fail", findings } : { status: "pass" };
}

// Playwright's nth() follows a position. After blur that position may belong to
// an unrelated field. Retain the original nodes and identify replacements in
// the inspected document without exporting their values or tagging the DOM.
export function trackNumberFields(_root: Element, nodes: Node[]) {
  const originals = nodes as Element[];
  const identity = (node: Element) => {
    const field = node as HTMLInputElement;
    const caption = field.getAttribute("aria-label") || field.labels?.[0]?.textContent?.trim();
    if (field.id) return "id:" + field.id;
    if (field.name) return "name:" + field.name;
    if (caption) return "label:" + caption;
    return undefined;
  };
  const keys = originals.map(identity);
  return (fields: Element[], index: number): HTMLInputElement | undefined => {
    const node = originals[index];
    if (!node) return;
    if (fields.includes(node)) return node as HTMLInputElement;
    const key = keys[index];
    if (!key) {
      // A lone anonymous input can be cloned by a wheel handler. Never
      // infer a match from its position among multiple anonymous fields.
      if (originals.length === 1 && fields.length === 1 && node.isEqualNode(fields[0]!))
        return fields[0] as HTMLInputElement;
      return;
    }
    if (keys.indexOf(key) !== keys.lastIndexOf(key)) return;
    const matches = fields.filter(field => identity(field) === key);
    const replacement = matches[0];
    if (matches.length === 1 && replacement && !originals.includes(replacement))
      return replacement as HTMLInputElement;
  };
}

/** A video does not expose the load status or intrinsic dimensions of its poster. */
export function measureVideoPosters(scope: Locator) {
  return scope.evaluate((root) =>
    Promise.all(
      [...root.querySelectorAll<HTMLVideoElement>("video[poster]")]
        .filter((video) => video.poster !== "")
        .map(
          (video) =>
            new Promise<{
              address: string;
              width?: number;
              height?: number;
              state: "loaded" | "broken" | "waiting";
            }>((resolve) => {
              const address = video.poster;
              const image = new Image();
              image.onload = () => resolve({
                address, state: "loaded", width: image.naturalWidth, height: image.naturalHeight,
              });
              image.onerror = () => resolve({ address, state: "broken" });
              setTimeout(
                () => resolve({ address, state: "waiting" }),
                1500,
              );
              image.src = video.poster;
            }),
        ),
    ),
  );
}
