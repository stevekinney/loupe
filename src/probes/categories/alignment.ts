import type { Page } from "playwright";
import { measureVideoPosters } from "../observations";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Runs `measure` at each viewport width in page mode (restoring afterwards); in fixture mode runs once at the current size. */
async function acrossViewports(
  page: Page,
  mode: "fixture" | "page",
  widths: number[],
  measure: (label: string) => Promise<Finding[]>,
): Promise<Finding[]> {
  if (mode !== "page") return measure("current viewport");
  const original =
    page.viewportSize() ??
    (await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })));
  const findings: Finding[] = [];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: original.height });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      findings.push(...(await measure(`${width}px viewport`)));
    }
  } finally {
    await page.setViewportSize(original);
  }
  return findings;
}

export const probes: Probe[] = [
  {
    id: "UI-299",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let measured = 0;
        const currentSelector = '[aria-current]:not([aria-current="false"])';
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!canvas) return { findings, measured };
        const visibleInk = (color: string) => {
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          return canvas.getImageData(0, 0, 1, 1).data[3]! > 0;
        };
        const visible = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        const rule = (element: Element, pseudo?: string) => {
          if (!visible(element)) return null;
          const style = getComputedStyle(element, pseudo);
          if (pseudo && (style.content === "none" || style.content === "normal" ||
            style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0)) return null;
          const stroke = parseFloat(style.borderBottomWidth) > 0 &&
            !["none", "hidden"].includes(style.borderBottomStyle) && visibleInk(style.borderBottomColor);
          const height = parseFloat(style.height);
          const stripe = pseudo && height > 0 && height <= 2 && visibleInk(style.backgroundColor);
          if (!stroke && !stripe) return null;
          const left = pseudo ? parseFloat(style.left) : 0;
          const right = pseudo ? parseFloat(style.right) : 0;
          const box = element.getBoundingClientRect();
          const scale = element instanceof HTMLElement && element.offsetWidth ? box.width / element.offsetWidth : 1;
          if (!(box.width > (left + right) * scale)) return null;
          return { left: box.left + left * scale, right: box.right - right * scale };
        };
        const divider = (element: Element) => rule(element, "::after") ?? rule(element);
        for (const current of [root, ...root.querySelectorAll(currentSelector)]) {
          if (current === root && !root.matches(currentSelector)) continue;
          const row = current.closest('li,[role="listitem"]');
          const list = row?.parentElement;
          if (!row || !list || !visible(current)) continue;
          // The heading immediately preceding this list owns its rule. An earlier group
          // under the same parent must never provide evidence for this selection.
          const heading = list.previousElementSibling;
          if (!heading || heading.matches('ul,ol,[role="list"]')) continue;
          const groupEdge = divider(heading);
          if (!groupEdge) continue;
          const rows = [...list.children].filter((item) => item.matches('li,[role="listitem"]') && visible(item));
          const rowEdge = divider(row) ?? rows.map(divider).find((edge) => edge !== null);
          if (!rowEdge) continue;
          // A fill shared with unselected rows is the list backing. A distinct row
          // fill takes precedence over a tinted label or badge inside it.
          const rowFill = getComputedStyle(row).backgroundColor;
          const shared = rows.some((other) => other !== row && !other.matches(currentSelector) &&
            !other.querySelector(currentSelector) && getComputedStyle(other).backgroundColor === rowFill);
          const path: Element[] = [];
          for (let node: Element | null = current; node && node !== list; node = node.parentElement) path.push(node);
          const paint = path.reverse().find((element) => {
            const fill = getComputedStyle(element).backgroundColor;
            return (!shared || fill !== rowFill) && visibleInk(fill);
          });
          if (!paint) continue;
          const box = paint.getBoundingClientRect();
          measured++;
          const differs = (a: number, b: number) => Math.abs(a - b) > 2;
          if ((differs(box.left, rowEdge.left) && differs(box.left, groupEdge.left) && differs(rowEdge.left, groupEdge.left)) ||
              (differs(box.right, rowEdge.right) && differs(box.right, groupEdge.right) && differs(rowEdge.right, groupEdge.right))) {
            findings.push({ element: row.tagName.toLowerCase(), message: `selected paint, group rule and row rule have three different edges (left ${box.left.toFixed(1)}, ${groupEdge.left.toFixed(1)}, ${rowEdge.left.toFixed(1)}; right ${box.right.toFixed(1)}, ${groupEdge.right.toFixed(1)}, ${rowEdge.right.toFixed(1)})` });
          }
        }
        return { findings, measured };
      });
      return outcome.findings.length ? verdict(outcome.findings) : outcome.measured ? { status: "pass" } : { status: "not-applicable", reason: "No selected list row with group and row rules in scope." };
    },
  },
  {
    id: "UI-011",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const visibleText = (node: Node) => {
          if (!node.textContent?.trim() || !node.parentElement) return false;
          for (let element: Element | null = node.parentElement; element && element !== root.parentElement; element = element.parentElement) {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            const clip = style.clip.startsWith("rect(") ? style.clip.slice(5, -1).split(/[\s,]+/).map(parseFloat) : [];
            const clipped = clip.length === 4 && (clip[1]! - clip[3]! <= 2 || clip[2]! - clip[0]! <= 2);
            if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
              /inset\(\s*(50|100)%/.test(style.clipPath) ||
              (style.position === "absolute" && clipped) ||
              ((style.overflowX !== "visible" || style.overflowY !== "visible") && (box.width <= 2 || box.height <= 2))) return false;
          }
          return true;
        };
        const ownText = (element: Element) =>
          [...element.childNodes].filter(
            (node): node is Text =>
              node.nodeType === Node.TEXT_NODE && visibleText(node),
          );
        const textNodesOf = (element: Element) => {
          const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT,
          );
          const nodes: Text[] = [];
          for (let node = walker.nextNode(); node; node = walker.nextNode())
            if (visibleText(node)) nodes.push(node as Text);
          return nodes;
        };
        const icons = [
          ...root.querySelectorAll<Element>("svg,img,[role=img]"),
        ].filter((icon) => {
          if (icon.parentElement?.closest("svg")) return false;
          const rect = icon.getBoundingClientRect();
          // Icons are small; a bigger image beside text is a photo, not an icon.
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            Math.max(rect.width, rect.height) <= 32
          );
        });
        const findings: { message: string; element: string }[] = [];
        let pairs = 0;
        for (const icon of icons) {
          // An icon-only action has its own accessible name. Its neighbor's
          // caption does not label it, even if both share a toolbar or banner.
          const action = icon.closest('button, a[href], [role="button"]');
          if (action && !action.textContent?.trim()) continue;
          // Climb out of wrappers that hold only the icon, then find the text it labels.
          let anchor: Element = icon;
          let owner: Element | null = icon.parentElement;
          for (
            let depth = 0;
            owner &&
            owner !== root.parentElement &&
            depth < 3 &&
            textNodesOf(owner).length === 0 && !owner.querySelector("label");
            depth++
          ) {
            anchor = owner;
            owner = owner.parentElement;
          }
          if (!owner || owner === root.parentElement) continue;
          let texts: Text[];
          let after: boolean;
          if (ownText(owner).length > 0) {
            texts = ownText(owner);
            after = !!(
              anchor.compareDocumentPosition(texts[0]!) &
              Node.DOCUMENT_POSITION_FOLLOWING
            );
          } else {
            // The label is an adjacent element, as in an icon followed by a span.
            const next = anchor.nextElementSibling;
            const previous = anchor.previousElementSibling;
            const neighbour = next && (textNodesOf(next).length || next instanceof HTMLLabelElement)
              ? next
              : previous && (textNodesOf(previous).length || previous instanceof HTMLLabelElement)
                ? previous
                : null;
            if (!neighbour) continue;
            if (neighbour instanceof HTMLLabelElement && neighbour.getBoundingClientRect().width <= 1 &&
              getComputedStyle(neighbour).overflow === "hidden") {
              // A clipped accessible name has no visible baseline. Compare an
              // adjacent input's frame with its leading or trailing icon.
              const field = neighbour.control;
              if (!(field instanceof HTMLInputElement) || field.parentElement !== owner || !field.checkVisibility()) continue;
              const input = field.getBoundingClientRect();
              const mark = icon.getBoundingClientRect();
              if (input.bottom <= mark.top || input.top >= mark.bottom) continue;
              pairs++;
              const delta = Math.abs((input.top + input.bottom - mark.top - mark.bottom) / 2);
              if (delta > 1) findings.push({ element: name(icon), message: `Icon and input centers differ by ${delta.toFixed(1)}px > 1px` });
              continue;
            }
            texts = textNodesOf(neighbour);
            after = neighbour === next;
          }
          // A clipped accessible name still has a full-sized text Range.
          // It cannot supply a visible baseline for an icon-only action.
          texts = texts.filter(text => {
            for (let node = text.parentElement; node && node !== owner; node = node.parentElement) {
              const style = getComputedStyle(node);
              const rect = node.getBoundingClientRect();
              if (rect.width <= 1 && rect.height <= 1 &&
                (style.overflow === "hidden" || style.clipPath === "inset(50%)")) return false;
            }
            return true;
          });
          if (texts.length === 0) continue;
          const target = (after ? texts[0] : texts[texts.length - 1])!;
          const range = document.createRange();
          range.selectNodeContents(target);
          const lines = [...range.getClientRects()].filter(
            (line) => line.width > 0,
          );
          if (lines.length === 0) continue;
          const line = (after ? lines[0] : lines[lines.length - 1])!;
          // Adjacent title and subtitle nodes can share one centered icon.
          // Keep the nearest line as a second valid alignment target.
          if (texts.length > 1 && texts[0]!.parentElement !== owner) {
            range.setStart(texts[0]!, 0);
            range.setEnd(texts.at(-1)!, texts.at(-1)!.length);
          }
          const whole = range.getBoundingClientRect();
          const iconRect = icon.getBoundingClientRect();
          // An icon stacked above or below its label (a tab bar) shares no line with it.
          if (iconRect.bottom <= whole.top || iconRect.top >= whole.bottom)
            continue;
          pairs++;
          const iconCenter = iconRect.top + iconRect.height / 2;
          const lineCenter = line.top + line.height / 2;
          const wholeCenter = whole.top + whole.height / 2;
          // A wrapped label may be aligned to its nearest line or to the middle of the whole block.
          const difference = Math.min(
            Math.abs(iconCenter - lineCenter),
            Math.abs(iconCenter - wholeCenter),
          );
          if (difference > 1) {
            findings.push({
              message: `|iconCenterY ${iconCenter.toFixed(1)} - textCenterY ${lineCenter.toFixed(1)}| = ${difference.toFixed(1)}px > 1px`,
              element: name(icon),
            });
          }
        }
        return { pairs, findings };
      });
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason: "No icon-plus-text pairs in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-012",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const parents = [root, ...root.querySelectorAll<Element>("*")];
        const findings: { message: string; element: string }[] = [];
        let lists = 0;
        for (const parent of parents) {
          const semantic = parent.matches(
            "ul,ol,menu,[role=list],[role=listbox],[role=menu]",
          );
          const groups = new Map<string, HTMLElement[]>();
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement)) continue;
            if (["SCRIPT", "STYLE", "TEMPLATE"].includes(child.tagName))
              continue;
            // Dividers and spacers between items are not items.
            if (
              child.matches(
                "[role=separator],[role=presentation],[aria-hidden=true],hr",
              ) ||
              (!child.textContent?.trim() &&
                !child.querySelector(
                  "img,svg,input,select,textarea,canvas,video",
                ))
            )
              continue;
            const style = getComputedStyle(child);
            if (
              style.display === "none" ||
              style.display === "inline" ||
              style.position === "absolute"
            )
              continue;
            const key = semantic
              ? child.tagName
              : `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            groups.set(key, [...(groups.get(key) ?? []), child]);
          }
          for (const items of groups.values()) {
            if (items.length < (semantic ? 2 : 3)) continue;
            lists++;
            const values = items.map((item) => {
              const style = getComputedStyle(item);
              const sides = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
              // Hanging indentation adds padding and gives it back on the first line.
              // Compare that line's inset, not the continuation line's indentation.
              const indent = parseFloat(style.textIndent);
              if (Number.isFinite(indent) && indent < 0 && style.whiteSpace.includes("wrap")) {
                const side = style.direction === "rtl" ? 1 : 3;
                sides[side] = `${parseFloat(sides[side]!) + indent}px`;
              }
              return sides;
            });
            // A padding in ch or em units computes a hair differently per item. Treat those as one value.
            for (let side = 0; side < 4; side++) {
              const known: string[] = [];
              for (const row of values) {
                const same = known.find((value) => Math.abs(parseFloat(value) - parseFloat(row[side]!)) < 0.25);
                if (same) row[side] = same;
                else known.push(row[side]!);
              }
            }
            const tuples = new Set(values.map((row) => row.join(" ")));
            if (tuples.size === 1) continue;
            // Only the two outer edges may share a larger inset. Compare every remaining edge.
            const boxes = items.map((item) => item.getBoundingClientRect());
            const balanced = (start: number, end: number) => {
              const first = values[0]!;
              const last = values.at(-1)!;
              if (first[start] !== last[end] || parseFloat(first[start]!) <= parseFloat(first[end]!)) return false;
              const normal = [...first];
              normal[start] = first[end]!;
              return values.every((row, i) => row.every((value, side) =>
                (i === 0 && side === start) || (i === values.length - 1 && side === end) || value === normal[side],
              ));
            };
            const column = boxes.every((box, i) => !i || box.top >= boxes[i - 1]!.bottom - 1);
            // Padding used only as the gap between rows is left off the first row's top or the last
            // row's bottom. That is even spacing unless a fill or frame makes each row's inset visible.
            const unpainted = items.every((item) => {
              const style = getComputedStyle(item);
              return style.backgroundImage === "none" && style.boxShadow === "none" &&
                /^(transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor) &&
                parseFloat(style.borderLeftWidth) === 0 && parseFloat(style.borderRightWidth) === 0;
            });
            const gapOnly = (odd: number, side: number) => {
              const usual = values[odd === 0 ? 1 : 0]!;
              return parseFloat(values[odd]![side]!) === 0 && values.every((row, i) =>
                row.every((value, at) => (i === odd && at === side) || value === usual[at]));
            };
            // A navigation list mixes links and groups, whose uneven tops are a defect; it has its own rule below.
            if (column && unpainted && !parent.closest('nav,[role="navigation"]') && (gapOnly(0, 0) || gapOnly(values.length - 1, 2))) continue;
            const row = boxes.every((box, i) => !i || box.left >= boxes[i - 1]!.right - 1);
            // A named sublist can have a section gap before it. Require a
            // repeated pattern, identical link padding and aligned side insets.
            if (column && parent.closest('nav,[role="navigation"]')) {
              const sections = items.map(item =>
                item.children.length === 1 &&
                item.firstElementChild?.matches('ul[aria-label],ol[aria-label],[role="list"][aria-label]') &&
                !Array.from(item.childNodes).some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()));
              const gap = values[sections.indexOf(true)]?.[0];
              const base = values[sections.indexOf(false)];
              if (sections.filter(Boolean).length >= 2 && base && gap && parseFloat(gap) > parseFloat(base[0]!) &&
                values.every((tuple, i) => tuple.every((value, side) =>
                  value === (sections[i] && side === 0 ? gap : base[side])))) continue;
            }
            if (!(column && balanced(0, 2)) && !(row && balanced(3, 1))) {
              findings.push({
                message: `${items.length} sibling items have ${tuples.size} distinct padding tuples (${[...tuples.keys()].join(" | ")}), expected exactly 1`,
                element: name(items[0]!),
              });
            }
          }
        }
        // In a wrapped navigation bar, two aligned hit boxes can paint their labels
        // at different insets. Measure visible text and graphics on the leading edge.
        for (const nav of parents) {
          if (!nav.matches('nav,[role="navigation"]') || !nav.checkVisibility()) continue;
          const style = getComputedStyle(nav);
          if (
            !style.display.includes("flex") || style.flexDirection !== "row" ||
            style.flexWrap !== "wrap" ||
            !["normal", "start", "flex-start", "space-between"].includes(style.justifyContent)
          ) continue;
          const rtl = style.direction === "rtl";
          const edge = (box: DOMRect) => rtl ? -box.right : box.left;
          const visible = (element: Element) => {
            const box = element.getBoundingClientRect();
            return box.width > 1 && box.height > 1 &&
              element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
          };
          const rows: { center: number; starts: number[] }[] = [];
          for (const control of nav.querySelectorAll('a[href],button,input,[role="button"]')) {
            if (control.closest("ul,ol,menu") || control.closest('nav,[role="navigation"]') !== nav || !visible(control)) continue;
            const box = control.getBoundingClientRect();
            const starts: number[] = [];
            const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (!node.textContent?.trim() || !node.parentElement || !visible(node.parentElement)) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const rect of range.getClientRects())
                if (rect.width > 0 && rect.height > 0) starts.push(edge(rect));
            }
            for (const graphic of control.querySelectorAll("svg,img"))
              if (visible(graphic)) starts.push(edge(graphic.getBoundingClientRect()));
            const center = (box.top + box.bottom) / 2;
            const start = starts.length ? Math.min(...starts) : edge(box);
            const row = rows.find((candidate) => Math.abs(candidate.center - center) <= 2);
            if (row) row.starts.push(start);
            else rows.push({ center, starts: [start] });
          }
          if (rows.length !== 2 || rows.some((row) => row.starts.length < 2)) continue;
          rows.sort((a, b) => a.center - b.center);
          const first = Math.min(...rows[0]!.starts);
          const inset = edge(nav.getBoundingClientRect()) + parseFloat(style.paddingInlineStart) + parseFloat(style.borderInlineStartWidth);
          if (Math.abs(first - inset) > 2) continue;
          lists++;
          const drift = Math.abs(Math.min(...rows[1]!.starts) - first);
          if (drift > 2)
            findings.push({
              message: `Visible starts of wrapped navigation rows differ by ${drift.toFixed(1)}px (limit 2px). Align the painted text or icon, keeping the hit target intact.`,
              element: name(nav),
            });
        }
        return { lists, findings };
      });
      if (outcome.lists === 0)
        return {
          status: "not-applicable",
          reason: "No lists of sibling items in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-013",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      let ambiguousIndicator = false;
      const findings = await acrossViewports(
        page,
        mode,
        [375, 1280],
        async (label) => {
          const outcome = await scope.evaluate((root, inPageMode) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const visible = (element: HTMLElement) => {
              const rect = element.getBoundingClientRect();
              return (
                rect.width > 0 &&
                rect.height > 0 &&
                element.checkVisibility({ visibilityProperty: true })
              );
            };
            const nativeFields = [
              ...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input,select,textarea"),
            ].filter((field) => {
              if (
                field instanceof HTMLInputElement &&
                [
                  "hidden",
                  "checkbox",
                  "radio",
                  "submit",
                  "button",
                  "image",
                  "reset",
                  "range",
                  "color",
                  "file",
                ].includes(field.type)
              )
                return false;
              return visible(field);
            });
            // Measure the visible choice group, not the padding on a wrapper or each of its buttons.
            // A set of independent toolbar toggles is not a field.
            const candidates = [
              ...root.querySelectorAll<HTMLElement>(
                '[role="radiogroup"], [data-segmented], [class*="segment" i]',
              ),
            ].filter((group) =>
              visible(group) &&
              !group.closest('nav, [role="toolbar"], [role="navigation"], [role="tablist"]') &&
              !group.matches('[class*="choice-grid" i]') &&
              group.querySelectorAll('[role="radio"], input[type="radio"], button[aria-pressed]').length >= 2,
            );
            const segmented = candidates.filter(
              (group) => !candidates.some((other) => other !== group && group.contains(other)),
            );
            const fields = [
              ...nativeFields.filter(
                (field) => !segmented.some((group) => group.contains(field)),
              ),
              ...segmented,
            ];
            // A sidebar field beside a form neither shares its row nor belongs to its column.
            const landmarks = "html,body,main,header,footer,nav,aside,[role=main],[role=banner],[role=contentinfo],[role=navigation],[role=complementary]";
            const forms = "form,fieldset,[role=form]";
            const boundaries = landmarks + ",section,article,details,dialog,[role=region],[role=dialog]";
            const regions = new Map<Element, HTMLElement[]>();
            for (const field of fields) {
              // Wrappers inside one declared form do not split its column. A sidebar still does.
              const owner = field.parentElement?.closest(landmarks + "," + forms);
              // A display:contents fieldset can disable an entire workbench without
              // laying out its columns. Keep sections inside it independent.
              const nearest = owner?.matches(forms) && getComputedStyle(owner).display !== "contents"
                ? owner
                : field.parentElement?.closest(boundaries + "," + forms);
              const region = nearest && root.contains(nearest) ? nearest : root;
              const members = regions.get(region) ?? [];
              members.push(field);
              regions.set(region, members);
            }
            const groups = new Map<Element, HTMLElement[]>();
            for (const [region, members] of regions) {
              // Fields on the same row are side by side on purpose.
              const stacked = members.filter((field) => {
                const rect = field.getBoundingClientRect();
                return !members.some((other) => {
                  if (other === field) return false;
                  const box = other.getBoundingClientRect();
                  const overlap = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
                  return overlap > Math.min(rect.height, box.height) / 2;
                });
              });
              for (const field of stacked) {
                // Prefer a declared group when it contains multiple rows. A one-field role=group
                // wraps a single control. Otherwise use the nearest shared container inside this region.
                const shared = (box: Element) => stacked.some((other) => other !== field && box.contains(other));
                let container = field.parentElement?.closest("[role=group]") ?? null;
                while (container && region.contains(container) && !shared(container))
                  container = container.parentElement?.closest("[role=group]") ?? null;
                if (!container || !region.contains(container)) {
                  container = region.matches(forms) ? region : field.parentElement;
                  while (container && container !== region && !shared(container))
                    container = container.parentElement;
                  if (!container || container.matches(landmarks) ||
                      (container === root && inPageMode && !root.matches(boundaries + "," + forms))) continue;
                }
                groups.set(container, [...(groups.get(container) ?? []), field]);
              }
            }
            const out: { message: string; element: string }[] = [];
            let checked = 0;
            let ambiguous = false;
            // Compare the controls in adjacent field cells, not the cell tops.
            // A missing label can shift a trigger down by less than its height.
            const rows = new Map<Element, Map<Element, HTMLElement[]>>();
            for (const field of root.querySelectorAll<HTMLElement>(
              'button[role=combobox],input:not([type]),input:is([type=text],[type=email],[type=number],[type=search],[type=url],[type=tel],[type=password]),select:not([multiple])',
            )) {
              if (!visible(field)) continue;
              let cell: HTMLElement | null = field;
              while (cell && cell !== root && !cell.matches(boundaries + "," + forms)) {
                const grid: HTMLElement | null = cell.parentElement;
                if (!grid) break;
                if (getComputedStyle(grid).display === "grid") {
                  const cells = rows.get(grid) ?? new Map<Element, HTMLElement[]>();
                  cells.set(cell, [...(cells.get(cell) ?? []), field]);
                  rows.set(grid, cells);
                  break;
                }
                cell = grid;
              }
            }
            for (const cells of rows.values()) {
              const peers = [...cells].filter(([, controls]) => controls.length === 1);
              for (const [index, [cell, [field]]] of peers.entries()) {
                if (!field) continue;
                const a = field.getBoundingClientRect();
                for (const [other, [peer]] of peers.slice(index + 1)) {
                  if (!peer || Math.abs(cell.getBoundingClientRect().top - other.getBoundingClientRect().top) > 1) continue;
                  const b = peer.getBoundingClientRect();
                  if (Math.abs(a.height - b.height) > 1 || (a.right > b.left && b.right > a.left)) continue;
                  checked++;
                  const offset = Math.abs(a.top - b.top);
                  if (offset > 1) out.push({
                    element: name(peer),
                    message: `Adjacent fields in one grid row start ${offset.toFixed(1)}px apart vertically. Align the controls beneath their labels.`,
                  });
                }
              }
            }
            const actionSelector = ':is(button,[role=button],input:is([type=button],[type=submit],[type=reset],[type=image]))';
            const caption = (action: HTMLElement) => {
              const label = action.getAttribute("aria-label") || action.title;
              if (label) return label;
              if (action instanceof HTMLInputElement) {
                if (action.type === "image") return action.alt || "Submit";
                if (["submit", "reset", "button"].includes(action.type)) return action.value.trim() || action.type;
              }
              return action.innerText.trim() || action.querySelector("img")?.alt || "";
            };
            // A label adds height to the wrapper. Compare the actual input with the adjacent actions.
            for (const field of nativeFields) {
              const input = field.getBoundingClientRect();
              const label = field.labels?.[0];
              if (!label || !visible(label) || label.getBoundingClientRect().top >= input.top - 2) continue;
              for (let wrapper = field.parentElement; wrapper && wrapper !== root; wrapper = wrapper.parentElement) {
                const row = wrapper.parentElement;
                if (!row || !root.contains(row) || wrapper.matches(boundaries) || !wrapper.contains(label)) continue;
                const style = getComputedStyle(row);
                if (!style.display.includes("grid") && !(style.display.includes("flex") && style.flexDirection.startsWith("row"))) continue;
                const actions = [...row.querySelectorAll<HTMLElement>(
                  `:scope > ${actionSelector}, :scope > [role=group] > ${actionSelector}`,
                )].filter((button) => {
                  if (wrapper.contains(button) || !visible(button) || !caption(button)) return false;
                  // A sibling slider can have its own caption and value buttons.
                  // Only separate a slider explicitly named for the group it occupies.
                  const group = button.parentElement!;
                  if (group === row) return true;
                  const label = group.getAttribute("aria-label")?.trim();
                  if (!label || group.hasAttribute("aria-labelledby")) return true;
                  return ![...group.querySelectorAll<HTMLElement>(
                    'input[type=range], [role=slider]',
                  )].some((slider) => visible(slider) && !slider.hasAttribute("aria-labelledby") &&
                    slider.getAttribute("aria-label")?.trim() === label && slider.closest('[role="group"]') === group);
                });
                const fieldBox = wrapper.getBoundingClientRect();
                for (const action of actions) {
                  const box = action.getBoundingClientRect();
                  if (box.left < input.right && box.right > input.left) continue;
                  // Row membership comes from the labeled field. A button can sit entirely beside its label.
                  if (box.bottom <= fieldBox.top || box.top >= fieldBox.bottom) continue;
                  checked++;
                  const shift = (box.top + box.bottom - input.top - input.bottom) / 2;
                  if (Math.min(Math.abs(shift), Math.abs(box.bottom - input.bottom), Math.abs(box.top - input.top)) > 2)
                    out.push({ element: name(action), message: `Action “${caption(action).slice(0, 48)}” sits ${Math.abs(shift).toFixed(1)}px ${shift < 0 ? "above" : "below"} the input center. Align the input and action, excluding the label.` });
                }
                if (actions.length) break;
              }
            }
            // A labeled choice group can sit beside independent actions. Look through
            // plain wrappers, but only compare items in the same horizontal flex row.
            for (const group of segmented) {
              const parent = group.parentElement;
              if (!parent || ![...parent.children].some((label) =>
                label !== group && label instanceof HTMLElement && visible(label) &&
                label.textContent?.trim() && label.getBoundingClientRect().bottom <= group.getBoundingClientRect().top + 1,
              )) continue;
              const field = group.getBoundingClientRect();
              const wrapper = parent.getBoundingClientRect();
              for (let row = parent.parentElement; row && root.contains(row); row = row.parentElement) {
                const style = getComputedStyle(row);
                if (row.matches(boundaries) || style.display.includes("grid") && row !== parent.parentElement) break;
                if (!style.display.includes("flex") || !style.flexDirection.startsWith("row")) continue;
                for (const action of row.querySelectorAll<HTMLElement>(actionSelector)) {
                  if (parent.contains(action) || !visible(action) || !caption(action)) continue;
                  const branch = action.closest(boundaries);
                  if (branch && row.contains(branch)) continue;
                  const box = action.getBoundingClientRect();
                  if (box.left < field.right && box.right > field.left) continue;
                  if (box.bottom <= wrapper.top || box.top >= wrapper.bottom) continue;
                  checked++;
                  const delta = (box.top + box.bottom - field.top - field.bottom) / 2;
                  if (Math.min(Math.abs(delta), Math.abs(box.bottom - field.bottom), Math.abs(box.top - field.top)) > 2)
                    out.push({ element: name(action), message: `Action “${caption(action).slice(0, 48)}” sits ${Math.abs(delta).toFixed(1)}px ${delta < 0 ? "above" : "below"} the segmented field center. Align the choices and action, excluding the label.` });
                }
                break;
              }
            }
            for (const [container, members] of groups) {
              if (members.length < 2) continue;
              checked++;
              const boxes = members.map((field) => {
                // A borderless input and its prefix can share a single visible field border.
                const frame = field.parentElement;
                if (field instanceof HTMLInputElement && frame && frame !== container &&
                    parseFloat(getComputedStyle(field).borderLeftWidth) === 0 &&
                    parseFloat(getComputedStyle(frame).borderLeftWidth) > 0 &&
                    frame.querySelectorAll("input,textarea,select").length === 1 &&
                    frame.querySelector("svg,img,[role=img]") &&
                    getComputedStyle(frame).display.includes("flex") && getComputedStyle(frame).flexDirection.startsWith("row"))
                  return frame.getBoundingClientRect();
                return field.getBoundingClientRect();
              });
              // A settings row can anchor a short control to the inline end.
              // Require that layout on every row. Coincident right edges alone
              // are not evidence that a ragged stack is intentional.
              const endAligned = members.every((field) => {
                for (let item: HTMLElement | null = field; item && item !== container; item = item.parentElement) {
                  if (members.some((other) => other !== field && item?.contains(other))) break;
                  const parent: HTMLElement | null = item.parentElement;
                  if (!parent) break;
                  const layout = getComputedStyle(parent);
                  if (layout.direction !== "ltr") continue;
                  if (layout.display.endsWith("grid") && getComputedStyle(item).justifySelf === "end") return true;
                  if (layout.display.endsWith("flex") && layout.flexDirection === "row" &&
                      layout.justifyContent === "space-between" && parent.lastElementChild === item &&
                      item.previousElementSibling) return true;
                }
                return false;
              });
              const edge = endAligned ? "right" : "left";
              const positions = boxes.map((box) => box[edge]);
              const spread = Math.max(...positions) - Math.min(...positions);
              if (spread > 1) {
                out.push({
                  message: `field ${edge} edges span ${spread.toFixed(1)}px (${positions.map(Math.round).join(", ")}), limit 1px`,
                  element: name(container),
                });
              }
            }
            // Choice indicators belong to the first line of their label. Measuring the
            // whole label box misses the common wrapped-label defect: the indicator is
            // centered against all lines while the visible square sits beside line one.
            // Do this here rather than in the field-edge pass because the indicator and
            // its label are one control, not two stacked fields.
            const choiceSelector = 'input[type="checkbox"],input[type="radio"],[role="checkbox"],[role="radio"]';
            const suppressed = (element: Element) => {
              for (let current: Element | null = element; current; current = current.parentElement) {
                if (current.hasAttribute("hidden") || current.hasAttribute("inert") || current.getAttribute("aria-hidden") === "true") return true;
                const style = getComputedStyle(current);
                if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden") return true;
              }
              return false;
            };
            // Text ranges keep their layout bounds even inside a fully clipped
            // screen-reader description. A partial inset still paints text.
            const fullyClipped = (element: Element) => {
              for (let node: Element | null = element; node; node = node.parentElement) {
                const style = getComputedStyle(node);
                if (style.clip.startsWith("rect(") && (style.position === "absolute" || style.position === "fixed")) {
                  const [top, right, bottom, left] = style.clip.slice(5, -1).split(/[\s,]+/).map(parseFloat);
                  if (right! <= left! || bottom! <= top!) return true;
                }
                if (!style.clipPath.startsWith("inset(")) continue;
                const edges = style.clipPath.slice(6, -1).split(" round ")[0]!.trim().split(/\s+/);
                if (edges.some((edge) => !/^-?[\d.]+(?:%|px)$/.test(edge))) continue;
                const [top, right = top, bottom = top, left = right] = edges;
                const box = node.getBoundingClientRect();
                const inset = (edge: string, size: number) => parseFloat(edge) * (edge.endsWith("%") ? size / 100 : 1);
                if (inset(top!, box.height) + inset(bottom!, box.height) >= box.height ||
                    inset(left!, box.width) + inset(right!, box.width) >= box.width) return true;
              }
              return false;
            };
            const painted = (element: Element) => {
              const rect = element.getBoundingClientRect();
              return rect.width > 1 && rect.height > 1 && !fullyClipped(element) && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
            };
            const rendered = (element: Element) => !suppressed(element) && painted(element);
            const labelsFor = (control: Element): Element[] => {
              if (control instanceof HTMLInputElement) {
                const labels = [...(control.labels ?? [])].filter(rendered);
                if (labels.length) return labels;
              }
              const labelledBy = control.getAttribute("aria-labelledby");
              if (labelledBy) {
                const labels = labelledBy.split(/\s+/)
                  .map((id) => document.getElementById(id))
                  .filter((element): element is HTMLElement => !!element && rendered(element));
                if (labels.length) return labels;
              }
              const nearest = control.closest("label");
              if (nearest instanceof HTMLLabelElement && rendered(nearest)) return [nearest];
              // ARIA choices can take their name directly from their contents.
              // The text and indicator passes still require separate visible geometry.
              return control instanceof HTMLInputElement ? [] : [control];
            };
            const firstTextLine = (labels: Element[]) => {
              const fragments: DOMRect[] = [];
              for (const label of labels) {
                const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                  if (!node.textContent?.trim()) continue;
                  const parent = node.parentElement;
                  if (!parent || suppressed(parent) || fullyClipped(parent) || !parent.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  fragments.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
                }
              }
              // Raised markers share a line with the caption. Measure the median
              // text center by painted width, so a footnote cannot set the baseline.
              const top = fragments.sort((a, b) => a.top - b.top)[0];
              if (!top) return;
              const line = fragments.filter(rect =>
                Math.min(rect.bottom, top.bottom) - rect.top >= Math.min(rect.height, top.height) / 2
              );
              const halfway = line.reduce((total, rect) => total + rect.width, 0) / 2;
              let width = 0;
              for (const rect of line.sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
                width += rect.width;
                if (width >= halfway) return (rect.top + rect.bottom) / 2;
              }
            };
            const indicatorFor = (control: Element, labels: Element[]) => {
              // A semantic widget that owns its caption also encloses its
              // indicator. Its full hit area cannot stand in for the visible box.
              const ownsCaption = labels.some(label => control.contains(label));
              if (!ownsCaption && rendered(control)) return control.getBoundingClientRect();
              // A transparent input can sit inside the painted box or beside it.
              // Only consider a text-free decoration in that same label, never a
              // separate action, nested control, caption badge or the label itself.
              const parent = ownsCaption ? control : control.parentElement;
              if (!parent || (!ownsCaption && !labels.some(label => label.contains(control)))) return null;
              const interactive = 'button,input,select,textarea,a[href],summary,[contenteditable],[tabindex],[role]:not([role="none"],[role="presentation"],[role="img"])';
              const candidates = [parent, ...parent.children]
                .filter(element => element !== control && !labels.includes(element) && !element.textContent?.trim())
                .filter(element => !element.matches(interactive) &&
                  ![...element.querySelectorAll(interactive)].some(child => child !== control))
                // Painted decoration often hides from the accessibility tree.
                .filter(painted)
                .map(element => ({ rect: element.getBoundingClientRect(), style: getComputedStyle(element) }))
                .filter(({ rect, style }) => rect.width <= 48 && rect.height <= 48 &&
                  (parseFloat(style.borderWidth) > 0 || style.backgroundColor !== "rgba(0, 0, 0, 0)"));
              if (candidates.length > 1) ambiguous = true;
              return candidates.length === 1 ? candidates[0]!.rect : null;
            };
            const choices = [root, ...root.querySelectorAll<Element>(choiceSelector)]
              .filter((element) => element.matches(choiceSelector));
            for (const control of choices) {
              if (suppressed(control)) continue;
              const labels = labelsFor(control);
              if (!labels.length) continue;
              const lineCenter = firstTextLine(labels);
              const indicator = indicatorFor(control, labels);
              if (lineCenter === undefined || !indicator) continue;
              checked++;
              const indicatorCenter = (indicator.top + indicator.bottom) / 2;
              const difference = Math.abs(indicatorCenter - lineCenter);
              if (difference > 2) {
                out.push({
                  element: name(control),
                  message: `choice indicator center ${indicatorCenter.toFixed(1)}px differs from the first label line center ${lineCenter.toFixed(1)}px by ${difference.toFixed(1)}px > 2px`,
                });
              }
            }
            return { checked, ambiguous, findings: out };
          }, mode === "page");
          if (outcome.checked > 0) applicable = true;
          if (outcome.ambiguous) ambiguousIndicator = true;
          return outcome.findings.map((finding) => ({
            ...finding,
            message: `${finding.message} at ${label}`,
          }));
        },
      );
      if (!findings.length && ambiguousIndicator)
        return {
          status: "not-verified",
          reason: "Multiple painted siblings could be the checkbox or radio indicator.",
        };
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No comparable field rows, actions or visible choice labels in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-014",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      await page.evaluate(() => document.fonts.ready);
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const buttons = [
          ...root.querySelectorAll<HTMLElement>(
            "button,[role=button],input[type=button],input[type=submit]",
          ),
        ].filter((button) => {
          const rect = button.getBoundingClientRect();
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            !(button instanceof HTMLInputElement) &&
            !!button.textContent?.trim()
          );
        });
        const findings: { message: string; element: string }[] = [];
        for (const button of buttons) {
          const style = getComputedStyle(button);
          if (style.paddingTop !== style.paddingBottom) {
            findings.push({
              message: `padding-top ${style.paddingTop} != padding-bottom ${style.paddingBottom}`,
              element: name(button),
            });
          }
          // The label is all of the button's text, so a label that wraps onto two lines is measured as a block.
          let top = Infinity;
          let bottom = -Infinity;
          // The same lines including their half-leading, which is part of what the padding is centered around.
          let leadedTop = Infinity;
          let leadedBottom = -Infinity;
          const walker = document.createTreeWalker(
            button,
            NodeFilter.SHOW_TEXT,
          );
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim()) continue;
            // Range rectangles include the unclipped glyphs of screen reader text.
            const parent = node.parentElement!;
            let boxed = parent;
            while (boxed !== button && boxed.parentElement && getComputedStyle(boxed).display === "contents")
              boxed = boxed.parentElement;
            if (getComputedStyle(parent).visibility !== "visible" ||
                !boxed.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
            let clipped = false;
            for (let part: Element | null = parent; part && part !== button; part = part.parentElement) {
              const rect = part.getBoundingClientRect();
              if (rect.width > 1 || rect.height > 1) continue;
              if (["hidden", "clip"].includes(getComputedStyle(part).overflow)) {
                clipped = true;
                break;
              }
            }
            if (clipped) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const lineHeight = parseFloat(getComputedStyle(parent).lineHeight);
            for (const line of range.getClientRects()) {
              if (line.width === 0) continue;
              const halfLeading = Number.isFinite(lineHeight)
                ? Math.max(0, (lineHeight - line.height) / 2)
                : 0;
              top = Math.min(top, line.top);
              bottom = Math.max(bottom, line.bottom);
              leadedTop = Math.min(leadedTop, line.top - halfLeading);
              leadedBottom = Math.max(leadedBottom, line.bottom + halfLeading);
            }
          }
          if (!Number.isFinite(top)) continue;
          const box = button.getBoundingClientRect();
          const boxCenter = box.top + box.height / 2;
          const labelCenter = (top + bottom) / 2;
          // An icon stacked above the label moves the text off center on purpose, so the whole content block may be the centered part.
          let contentTop = leadedTop;
          let contentBottom = leadedBottom;
          for (const icon of button.querySelectorAll("svg,img")) {
            const rect = icon.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            contentTop = Math.min(contentTop, rect.top);
            contentBottom = Math.max(contentBottom, rect.bottom);
          }
          const contentCenter = (contentTop + contentBottom) / 2;
          // A flex item supplies the line box around its text. Glyph range
          // rectangles can be asymmetric within that box even when the item
          // itself is centered by the browser.
          const labels = [...button.children].filter((child) => child.textContent?.trim() &&
            child.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
          const labelBox = style.display.includes("flex") && labels.length === 1 && labels[0]!.children.length === 0
            ? labels[0]!.getBoundingClientRect() : null;
          const difference = Math.min(
            Math.abs(labelCenter - boxCenter),
            Math.abs(contentCenter - boxCenter),
            labelBox ? Math.abs((labelBox.top + labelBox.bottom) / 2 - boxCenter) : Infinity,
          );
          if (difference > 1) {
            findings.push({
              message: `|labelCenterY ${labelCenter.toFixed(1)} - buttonCenterY ${boxCenter.toFixed(1)}| = ${difference.toFixed(1)}px > 1px`,
              element: name(button),
            });
          }
        }
        return { count: buttons.length, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No buttons with a text label in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-015",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const findings: { message: string; element: string }[] = [];
        let lists = 0;
        for (const parent of [root, ...root.querySelectorAll<Element>("*")]) {
          const semantic = parent.matches("ul,ol,menu,[role=list]");
          if (semantic) {
            const items = [...parent.children].filter((item) => item.matches('li,[role="listitem"]') && item.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
            const textRects = (item: Element) => {
              const rects: { left: number; right: number; top: number; bottom: number }[] = [];
              const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.textContent?.trim() || !node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                // The menu may deliberately cover the next row. Measure its
                // own list items separately, and keep positioned row captions.
                const overlay = node.parentElement.closest('[role="tooltip"],[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"],dialog[open],:popover-open');
                if (overlay && item.contains(overlay) && overlay !== item &&
                  ["absolute", "fixed"].includes(getComputedStyle(overlay).position)) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const box of range.getClientRects()) {
                  let { left, right, top, bottom } = box;
                  for (let ancestor: Element | null = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    const style = getComputedStyle(ancestor);
                    if (style.display === "contents" || style.display === "inline") continue;
                    const clip = ancestor.getBoundingClientRect();
                    if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) {
                      const scale = ancestor instanceof HTMLElement && ancestor.offsetWidth ? clip.width / ancestor.offsetWidth : 1;
                      const start = clip.left + ancestor.clientLeft * scale;
                      left = Math.max(left, start);
                      right = Math.min(right, start + ancestor.clientWidth * scale);
                    }
                    if (["hidden", "clip", "auto", "scroll"].includes(style.overflowY)) {
                      const scale = ancestor instanceof HTMLElement && ancestor.offsetHeight ? clip.height / ancestor.offsetHeight : 1;
                      const start = clip.top + ancestor.clientTop * scale;
                      top = Math.max(top, start);
                      bottom = Math.min(bottom, start + ancestor.clientHeight * scale);
                    }
                  }
                  if (right > left && bottom > top) rects.push({ left, right, top, bottom });
                }
              }
              return rects;
            };
            if (items.length >= 2) lists++;
            for (let index = 1; index < items.length; index++) {
              const previous = textRects(items[index - 1]!), current = textRects(items[index]!);
              if (previous.some((a) => current.some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)))
                findings.push({ element: name(parent), message: "Visible text in adjacent list items overlaps." });
            }
          }
          // Pills often wrap as inline boxes, with word spacing between columns
          // but no space at all between lines. Variant classes need not match.
          const pills = [...parent.children].filter((child) =>
            /(?:^|[-_\s])(chip|badge|pill)(?:$|[-_\s])/i.test(child.getAttribute("class") ?? "") &&
            child.checkVisibility() && !child.closest('[role=radiogroup],[role=tablist]'),
          );
          if (pills.length >= 3) {
            const boxes = pills.map((pill) => pill.getBoundingClientRect()).filter((box) => box.width && box.height);
            const rows: { top: number; bottom: number }[] = [];
            for (const box of boxes) {
              const last = rows.at(-1);
              if (!last || box.top >= (last.top + last.bottom) / 2)
                rows.push({ top: box.top, bottom: box.bottom });
              else
                last.bottom = Math.max(last.bottom, box.bottom);
            }
            if (rows.length > 1 && rows.length < boxes.length) {
              lists++;
              const gap = Math.min(...rows.slice(1).map((row, index) => row.top - rows[index]!.bottom));
              if (gap <= 0)
                findings.push({ element: name(parent), message: `Wrapped chips or badges touch across rows (gap ${gap.toFixed(1)}px). Give the row a block gap.` });
            }
          }
          // A list is a run of consecutive siblings of one kind; a heading or figure between two paragraphs ends the run.
          const runs: HTMLElement[][] = [];
          let run: HTMLElement[] = [];
          let runKey = "";
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement)) continue;
            const style = getComputedStyle(child);
            const rect = child.getBoundingClientRect();
            if (child.matches('hr,[role="separator"],[aria-hidden="true"]') && !child.textContent?.trim()) {
              if (run.length > 0) runs.push(run);
              run = [];
              runKey = "";
              continue;
            }
            if (
              style.display === "none" ||
              style.display === "inline" ||
              style.position === "absolute" ||
              style.position === "fixed" ||
              rect.height === 0
            )
              continue;
            const key = semantic
              ? child.tagName
              : `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            if (key !== runKey) {
              if (run.length > 0) runs.push(run);
              run = [];
              runKey = key;
            }
            run.push(child);
          }
          if (run.length > 0) runs.push(run);
          for (const items of runs) {
            if (items.length < 3) continue;
            const rects = items.map((item) => item.getBoundingClientRect());
            const stackedInOrder = rects.every((rect, index) => {
              if (index === 0) return true;
              const previous = rects[index - 1]!;
              const horizontal =
                Math.min(rect.right, previous.right) -
                Math.max(rect.left, previous.left);
              return rect.top >= previous.bottom - 1 && horizontal > 0;
            });
            if (!stackedInOrder) continue;
            lists++;
            const gaps = rects
              .slice(1)
              .map((rect, index) => rect.top - rects[index]!.bottom);
            // A flex auto margin consumes available space and intentionally anchors
            // a group. A fixed margin does not grow when the container grows.
            const parentStyle = getComputedStyle(parent);
            const anchored = new Set<number>();
            if (parent instanceof HTMLElement && parentStyle.display === "flex" && parentStyle.flexDirection === "column") {
              const height = parseFloat(parentStyle.height);
              const beforeHeight = parent.getBoundingClientRect().height;
              const margins = items.map((item) => ({ top: parseFloat(getComputedStyle(item).marginTop), bottom: parseFloat(getComputedStyle(item).marginBottom) }));
              const previous = parent.getAttribute("style");
              try {
                if (Number.isFinite(height)) {
                  parent.style.setProperty("min-height", `${height + 20}px`, "important");
                  const growth = parent.getBoundingClientRect().height - beforeHeight;
                  if (growth > 1) for (let index = 1; index < items.length; index++) {
                    const top = parseFloat(getComputedStyle(items[index]!).marginTop) - margins[index]!.top;
                    const bottom = parseFloat(getComputedStyle(items[index - 1]!).marginBottom) - margins[index - 1]!.bottom;
                    const gap = items[index]!.getBoundingClientRect().top - items[index - 1]!.getBoundingClientRect().bottom;
                    if (top + bottom > 1 && Math.abs((gap - gaps[index - 1]!) - (top + bottom)) <= 1) anchored.add(index - 1);
                  }
                }
              } finally {
                if (previous !== null) parent.setAttribute("style", previous);
                else parent.removeAttribute("style");
              }
            }
            const comparable = gaps.filter((_, index) => !anchored.has(index));
            const spread = comparable.length > 1 ? Math.max(...comparable) - Math.min(...comparable) : 0;
            if (spread > 1) {
              findings.push({
                message: `gaps between stacked items are ${gaps.map((gap) => gap.toFixed(1)).join(", ")}px: max minus min ${spread.toFixed(1)}px > 1px`,
                element: name(parent),
              });
            }
          }
        }
        return { lists, findings };
      });
      if (outcome.lists === 0)
        return {
          status: "not-applicable",
          reason: "No stacked lists of three or more sibling items in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-016",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const actionSelector =
          "button,[role=button],a[href],input[type=submit]";
        const findings: { message: string; element: string }[] = [];
        let rowsChecked = 0;
        for (const parent of [root, ...root.querySelectorAll<Element>("*")]) {
          // Cards packed in columns end at their own content. They have no rows to level.
          const layout = getComputedStyle(parent);
          if (layout.columnCount !== "auto" || layout.columnWidth !== "auto") continue;
          const groups = new Map<string, HTMLElement[]>();
          for (const child of parent.children) {
            if (!(child instanceof HTMLElement)) continue;
            const style = getComputedStyle(child);
            const rect = child.getBoundingClientRect();
            if (
              style.display === "none" ||
              style.position === "absolute" ||
              rect.height === 0
            )
              continue;
            if (!child.querySelector(actionSelector)) continue;
            // A card is a box you can see: a border, a fill or a shadow. Plain columns of links are not cards.
            const filled =
              style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
              style.backgroundColor !== "transparent";
            const bordered = [
              style.borderTopWidth,
              style.borderRightWidth,
              style.borderBottomWidth,
              style.borderLeftWidth,
            ].some((width) => parseFloat(width) > 0);
            if (!filled && !bordered && style.boxShadow === "none") continue;
            const key = `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            groups.set(key, [...(groups.get(key) ?? []), child]);
          }
          for (const cards of groups.values()) {
            if (cards.length < 2) continue;
            const sorted = [...cards].sort(
              (a, b) =>
                a.getBoundingClientRect().top - b.getBoundingClientRect().top,
            );
            const rows: HTMLElement[][] = [];
            for (const card of sorted) {
              const rect = card.getBoundingClientRect();
              const row = rows.find((candidate) => {
                const head = candidate[0]!.getBoundingClientRect();
                const overlap =
                  Math.min(rect.bottom, head.bottom) -
                  Math.max(rect.top, head.top);
                return overlap > Math.min(rect.height, head.height) / 2;
              });
              if (row) row.push(card);
              else rows.push([card]);
            }
            for (const row of rows) {
              if (row.length < 2) continue;
              rowsChecked++;
              const heights = row.map(
                (card) => card.getBoundingClientRect().height,
              );
              const actions = row.map((card) => [...card.querySelectorAll(actionSelector)]);
              let footers = actions.map((buttons) => buttons.at(-1)!);
              let sharedChoices = false;
              // Some cards append another setting after the shared segmented control.
              // Compare the same choices at the same position. A later command button
              // or an unmatched set must still use the ordinary last-action check.
              if (footers.every((button) => button.matches('[role="radio"]'))) {
                const groups = actions.map((buttons) =>
                  [...new Set(buttons.map((button) => button.closest('[role="radiogroup"]')).filter(Boolean))],
                );
                const index = Math.min(...groups.map((list) => list.length)) - 1;
                if (index >= 0) {
                  const matches = groups.map((list) => [...list[index]!.querySelectorAll('[role="radio"]')]);
                  const signatures = matches.map((items) =>
                    JSON.stringify(items.map((item) => (item.getAttribute("aria-label") || item.textContent)?.trim())),
                  );
                  const comparable = matches.every((items, i) => {
                    const last = items.at(-1);
                    return items.length > 1 && signatures[i] === signatures[0] &&
                      items.every((item) => item.checkVisibility() && (item.textContent?.trim() || item.getAttribute("aria-label"))) &&
                      !!last && actions[i]!.includes(last) &&
                      actions[i]!.slice(actions[i]!.indexOf(last) + 1).every((button) =>
                        button.matches('[role="radio"]') && button.closest('[role="radiogroup"]'),
                      );
                  });
                  if (comparable) {
                    footers = matches.map((items) => items.at(-1)!);
                    // With the shared choices level, a card without the extra setting may end after its last control.
                    sharedChoices = row.every((card, i) =>
                      card.getBoundingClientRect().bottom - actions[i]!.at(-1)!.getBoundingClientRect().bottom <= 32);
                  }
                }
              }
              const bottoms = footers.map((button) => button.getBoundingClientRect().bottom);
              const heightSpread = Math.max(...heights) - Math.min(...heights);
              const bottomSpread = Math.max(...bottoms) - Math.min(...bottoms);
              if (heightSpread > 1 && !sharedChoices) {
                findings.push({
                  message: `card heights ${heights.map((height) => Math.round(height)).join(", ")}px differ by ${heightSpread.toFixed(1)}px > 1px`,
                  element: name(row[0]!),
                });
              }
              if (bottomSpread > 1) {
                findings.push({
                  message: `action bottoms ${bottoms.map((bottom) => Math.round(bottom)).join(", ")} differ by ${bottomSpread.toFixed(1)}px > 1px`,
                  element: name(row[0]!),
                });
              }
            }
          }
        }
        return { rowsChecked, findings };
      });
      if (outcome.rowsChecked === 0)
        return {
          status: "not-applicable",
          reason: "No row of two or more cards with actions in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-017",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let applicable = false;
      const findings = await acrossViewports(
        page,
        mode,
        [320, 768, 1280],
        async (label) => {
          const outcome = await scope.evaluate((root) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const out: { message: string; element: string }[] = [];
            let grids = 0;
            for (const container of [
              root,
              ...root.querySelectorAll<Element>("*"),
            ]) {
              const style = getComputedStyle(container);
              const isGrid =
                style.display === "grid" || style.display === "inline-grid";
              const wraps =
                (style.display === "flex" || style.display === "inline-flex") &&
                style.flexWrap !== "nowrap";
              if (!isGrid && !wraps) continue;
              const items = [...container.children].filter((child) => {
                const childStyle = getComputedStyle(child);
                const rect = child.getBoundingClientRect();
                return (
                  childStyle.display !== "none" &&
                  childStyle.position !== "absolute" &&
                  rect.width > 0 &&
                  rect.height > 0
                );
              });
              if (items.length < 2) continue;
              const widths = items.map(
                (item) => item.getBoundingClientRect().width,
              );
              // Tiles of one size form a grid of equals; mixed widths are a page layout, not tiles.
              if (Math.max(...widths) - Math.min(...widths) > 2) continue;
              // Tiles share a row when they overlap vertically, so rows of unequal tile heights still count as rows.
              const rows: DOMRect[] = [];
              const counts: number[] = [];
              const byTop = items
                .map((item) => item.getBoundingClientRect())
                .sort((a, b) => a.top - b.top);
              for (const rect of byTop) {
                const index = rows.findIndex(
                  (head) =>
                    Math.min(rect.bottom, head.bottom) -
                      Math.max(rect.top, head.top) >
                    Math.min(rect.height, head.height) / 2,
                );
                if (index >= 0) counts[index] = counts[index]! + 1;
                else {
                  rows.push(rect);
                  counts.push(1);
                }
              }
              if (Math.max(...counts) < 2) continue;
              grids++;
              const last = counts[counts.length - 1]!;
              if (last < 2) {
                out.push({
                  message: `${items.length} items fall in rows of ${counts.join(", ")}: the last row holds ${last}, minimum 2`,
                  element: name(container),
                });
              }
            }
            return { grids, findings: out };
          });
          if (outcome.grids > 0) applicable = true;
          return outcome.findings.map((finding) => ({
            ...finding,
            message: `${finding.message} at ${label}`,
          }));
        },
      );
      if (!applicable)
        return {
          status: "not-applicable",
          reason: "No grid of equal-width tiles in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-018",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const groups = [...root.querySelectorAll<HTMLLabelElement>("label")]
          .map((label) => ({
            label,
            field: label.control as HTMLElement | null,
          }))
          .filter(
            (group): group is { label: HTMLLabelElement; field: HTMLElement } =>
              !!group.field &&
              group.label.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
              group.label.getBoundingClientRect().height > 1 &&
              group.label.getBoundingClientRect().width > 1 &&
              group.field.getBoundingClientRect().height > 0,
          );
        const findings: { message: string; element: string }[] = [];
        let compared = 0;
        for (let index = 0; index < groups.length - 1; index++) {
          const current = groups[index]!;
          const next = groups[index + 1]!;
          const labelRect = current.label.getBoundingClientRect();
          const fieldRect = current.field.getBoundingClientRect();
          const nextRect = next.label.getBoundingClientRect();
          // Only stacked groups (label above field, next label below) have vertical gaps to compare.
          if (
            fieldRect.top < labelRect.bottom - 1 ||
            nextRect.top < fieldRect.bottom - 1
          )
            continue;
          compared++;
          // The field's own description between the two is content, not a gap.
          const described = (current.field.getAttribute("aria-describedby") ?? "").split(/\s+/)
            .map((id) => id && document.getElementById(id)?.getBoundingClientRect())
            .filter((rect) => !!rect && rect.top >= labelRect.bottom - 1 && rect.bottom <= fieldRect.top + 1)
            .reduce((total, rect) => total + (rect as DOMRect).height, 0);
          const own = fieldRect.top - labelRect.bottom - described;
          const away = nextRect.top - fieldRect.bottom;
          if (!(own < away)) {
            findings.push({
              message: `gap(label to own field) ${own.toFixed(1)}px is not < gap(field to next label) ${away.toFixed(1)}px`,
              element: name(current.label),
            });
          }
        }
        return { compared, findings };
      });
      if (outcome.compared === 0)
        return {
          status: "not-applicable",
          reason: "No two stacked label-and-field groups in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-019",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const media = "img,svg,picture,canvas,video";
        const fullyRound = (element: Element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          const half = Math.min(rect.width, rect.height) / 2;
          return [
            "borderTopLeftRadius",
            "borderTopRightRadius",
            "borderBottomLeftRadius",
            "borderBottomRightRadius",
          ].every((corner) => {
            const value = (style as unknown as Record<string, string>)[
              corner
            ]!.split(" ")[0]!;
            const amount = parseFloat(value);
            return value.endsWith("%")
              ? amount >= 49
              : amount >= half - 1 && amount > 0;
          });
        };
        const candidates = new Set<HTMLElement | SVGElement>();
        for (const element of root.querySelectorAll<HTMLElement | SVGElement>(
          "*",
        )) {
          const rect = element.getBoundingClientRect();
          if (
            rect.width === 0 ||
            rect.height === 0 ||
            Math.max(rect.width, rect.height) > 240
          )
            continue;
          const avatarNamed = /avatar/i.test(
            String(element.getAttribute("class") ?? ""),
          );
          const isMedia = element.matches(media);
          // A wrapper is one avatar only if it holds exactly one picture; an avatar stack holds several.
          const wrapsMedia =
            !isMedia &&
            element.querySelectorAll(media).length === 1 &&
            !element.textContent?.trim() &&
            !element.matches("button,a,input,[role=button]");
          if ((isMedia || wrapsMedia) && (fullyRound(element) || avatarNamed))
            candidates.add(element);
        }
        const findings: { message: string; element: string }[] = [];
        for (const avatar of candidates) {
          const rect = avatar.getBoundingClientRect();
          const ratio = rect.width / rect.height;
          if (Math.abs(ratio - 1) > 0.01) {
            findings.push({
              message: `rendered ${rect.width.toFixed(0)}x${rect.height.toFixed(0)} (ratio ${ratio.toFixed(2)}) is not within 1% of 1:1`,
              element: name(avatar),
            });
          }
          const images =
            avatar instanceof HTMLImageElement
              ? [avatar]
              : [...avatar.querySelectorAll("img")];
          for (const image of images) {
            if (!image.naturalWidth || !image.naturalHeight) continue;
            const imageRect = image.getBoundingClientRect();
            const boxRatio = imageRect.width / imageRect.height;
            const natural = image.naturalWidth / image.naturalHeight;
            if (
              getComputedStyle(image).objectFit === "fill" &&
              Math.abs(boxRatio / natural - 1) > 0.01
            ) {
              findings.push({
                message: `object-fit is fill and the box ratio ${boxRatio.toFixed(2)} differs from the natural ratio ${natural.toFixed(2)}`,
                element: name(image),
              });
            }
          }
        }
        return { count: candidates.size, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No avatars (round image boxes) in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-020",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const posters = (await measureVideoPosters(scope))
        .filter((poster) => poster.state === "loaded");
      const outcome = await scope.evaluate((root, loadedPosters) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const corners = [
          { radius: "borderTopLeftRadius", sides: ["Top", "Left"] },
          { radius: "borderTopRightRadius", sides: ["Top", "Right"] },
          { radius: "borderBottomRightRadius", sides: ["Bottom", "Right"] },
          { radius: "borderBottomLeftRadius", sides: ["Bottom", "Left"] },
        ] as const;
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const alpha = (color: string) => {
          if (!canvas) return 255;
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          return canvas.getImageData(0, 0, 1, 1).data[3]!;
        };
        const painted = (style: CSSStyleDeclaration) => {
          return alpha(style.backgroundColor) > 0 || style.backgroundImage !== "none" || style.boxShadow !== "none" ||
          (["Top", "Right", "Bottom", "Left"] as const).some((side) => {
            const values = style as unknown as Record<string, string>;
            return parseFloat(values[`border${side}Width`]!) > 0 &&
              !["none", "hidden"].includes(values[`border${side}Style`]!) && alpha(values[`border${side}Color`]!) > 0;
          });
        };
        // Letterboxing can keep the entire image clear of the rounded corners.
        const mediaInsets = (element: Element, style: CSSStyleDeclaration) => {
          if (!(element instanceof HTMLImageElement || element instanceof HTMLVideoElement)) return;
          const media = element instanceof HTMLImageElement
            ? { width: element.naturalWidth, height: element.naturalHeight }
            : element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
              ? { width: element.videoWidth, height: element.videoHeight }
              : loadedPosters.find((poster) => poster.address === element.poster);
          if (!media?.width || !media.height) return;
          const left = parseFloat(style.paddingLeft), right = parseFloat(style.paddingRight);
          const top = parseFloat(style.paddingTop), bottom = parseFloat(style.paddingBottom);
          const width = element.clientWidth - left - right, height = element.clientHeight - top - bottom;
          if (width <= 0 || height <= 0) return;
          const contain = Math.min(width / media.width, height / media.height);
          const scale = style.objectFit === "contain" ? contain
            : style.objectFit === "scale-down" ? Math.min(1, contain)
            : style.objectFit === "cover" ? Math.max(width / media.width, height / media.height) : 1;
          const gapX = style.objectFit === "fill" ? 0 : width - media.width * scale;
          const gapY = style.objectFit === "fill" ? 0 : height - media.height * scale;
          const [x, y] = style.objectPosition.match(/calc\([^)]+\)|[^ ]+/g) ?? [];
          const offset = (value: string | undefined, gap: number) => {
            if (!value) return gap / 2;
            const lengths = value.replaceAll(" ", "").match(/[+-]?[\d.]+(?:%|px)/g);
            return lengths?.reduce((sum, part) => sum + parseFloat(part) * (part.endsWith("%") ? gap / 100 : 1), 0) ?? gap / 2;
          };
          const dx = offset(x, gapX), dy = offset(y, gapY);
          return {
            Left: left + Math.max(0, dx), Right: right + Math.max(0, gapX - dx),
            Top: top + Math.max(0, dy), Bottom: bottom + Math.max(0, gapY - dy),
          };
        };
        const px = (
          style: CSSStyleDeclaration,
          property: string,
          rect: DOMRect,
        ) => {
          const value = (style as unknown as Record<string, string>)[
            property
          ]!.split(" ")[0]!;
          const amount = parseFloat(value) || 0;
          const half = Math.min(rect.width, rect.height) / 2;
          // A radius larger than half the box (999px, 9999px) is drawn as half the box.
          return Math.min(
            value.endsWith("%")
              ? (amount / 100) * Math.min(rect.width, rect.height)
              : amount,
            half,
          );
        };
        const findings: { message: string; element: string }[] = [];
        let pairs = 0;
        for (const parent of [
          root,
          ...root.querySelectorAll<HTMLElement>("*"),
        ]) {
          const parentStyle = getComputedStyle(parent);
          const parentRect = parent.getBoundingClientRect();
          if (parentRect.width === 0 || !painted(parentStyle) || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
          for (const child of parent.children) {
            const childStyle = getComputedStyle(child);
            const childRect = child.getBoundingClientRect();
            // A shadowed surface over a translucent backdrop floats above that backdrop.
            const backdropAlpha = alpha(parentStyle.backgroundColor);
            if (childRect.width === 0 || !child.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
                (childStyle.boxShadow !== "none" && backdropAlpha > 0 && backdropAlpha < 255)) continue;
            const hasPaint = painted(childStyle);
            const media = hasPaint ? undefined : mediaInsets(child, childStyle);
            if (!hasPaint && !media) continue;
            for (const corner of corners) {
              const parentRadius = px(parentStyle, corner.radius, parentRect);
              const childRadius = px(childStyle, corner.radius, childRect);
              if (parentRadius <= 0 || childRadius <= 0) continue;
              // A pill or circle is round on purpose; it has no corner to nest.
              if (
                childRadius >=
                Math.min(childRect.width, childRect.height) / 2 - 0.5
              )
                continue;
              const inset = (side: string) =>
                parseFloat(
                  (parentStyle as unknown as Record<string, string>)[
                    `padding${side}`
                  ]!,
                ) +
                parseFloat(
                  (parentStyle as unknown as Record<string, string>)[
                    `border${side}Width`
                  ]!,
                );
              const [vertical, horizontal] = corner.sides;
              const insetX = inset(horizontal);
              const insetY = inset(vertical);
              const dx =
                horizontal === "Left"
                  ? childRect.left - parentRect.left
                  : parentRect.right - childRect.right;
              const dy =
                vertical === "Top"
                  ? childRect.top - parentRect.top
                  : parentRect.bottom - childRect.bottom;
              // Only a child that sits in the parent's corner nests with it.
              if (dx > insetX + 1 || dy > insetY + 1) continue;
              if (media) {
                // Only the part of the quarter circle outside the media box is transparent.
                const x = Math.max(0, childRadius - media[horizontal]);
                const y = Math.max(0, childRadius - media[vertical]);
                if (Math.hypot(x, y) <= childRadius) continue;
              }
              pairs++;
              // With unequal padding on the two sides of a corner, either inset gives a defensible nested radius.
              const expected = Math.max(
                0,
                parentRadius - Math.min(insetX, insetY),
              );
              const expectedWide = Math.max(
                0,
                parentRadius - Math.max(insetX, insetY),
              );
              if (
                Math.abs(childRadius - expected) > 1 &&
                Math.abs(childRadius - expectedWide) > 1
              ) {
                findings.push({
                  message: `${corner.radius}: child radius ${childRadius.toFixed(1)}px, expected ${expected.toFixed(1)}px (parent ${parentRadius.toFixed(1)}px minus inset ${Math.min(insetX, insetY)}px), tolerance 1px`,
                  element: name(child),
                });
                break;
              }
            }
          }
        }
        return { pairs, findings };
      }, posters);
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason:
            "No rounded parent with a rounded child in its corner in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-162",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The rule measures input, select and button controls, and the specimen builds its row from unsemantic span elements, so no role or tag-based selector can find its controls without catalog-only class names.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const controls = [
          ...root.querySelectorAll<HTMLElement>(
            "input,select,button,[role=button],[role=combobox],[role=textbox],[role=searchbox],[role=spinbutton]",
          ),
        ].filter((control) => {
          if (
            control instanceof HTMLInputElement &&
            [
              "hidden",
              "checkbox",
              "radio",
              "range",
              "color",
              "file",
              "image",
            ].includes(control.type)
          )
            return false;
          if (
            control.matches("[role=combobox]") &&
            control.closest("input,select,button") !== control &&
            control.querySelector("input,select")
          )
            return false;
          const rect = control.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        // Controls share a row through their parent, or through the grandparent when each one sits in its own
        // field wrapper (a label and its input in a div, side by side in a flex row).
        const byParent = new Map<Element, HTMLElement[]>();
        for (const control of controls) {
          if (!control.parentElement) continue;
          const group =
            [control.parentElement, control.parentElement.parentElement].find(
              (ancestor) =>
                !!ancestor &&
                ancestor !== root.parentElement &&
                controls.some(
                  (other) => other !== control && ancestor.contains(other),
                ),
            ) ?? control.parentElement;
          byParent.set(group, [...(byParent.get(group) ?? []), control]);
        }
        const findings: { message: string; element: string }[] = [];
        let rows = 0;
        for (const [parent, members] of byParent) {
          const sorted = [...members].sort(
            (a, b) =>
              a.getBoundingClientRect().left - b.getBoundingClientRect().left,
          );
          const lines: HTMLElement[][] = [];
          for (const control of sorted) {
            const rect = control.getBoundingClientRect();
            const line = lines.find((candidate) => {
              const head = candidate[0]!.getBoundingClientRect();
              return (
                Math.min(rect.bottom, head.bottom) -
                  Math.max(rect.top, head.top) >
                Math.min(rect.height, head.height) / 2
              );
            });
            if (line) line.push(control);
            else lines.push([control]);
          }
          for (const line of lines) {
            const style = getComputedStyle(parent);
            const framed = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
              .filter((width) => parseFloat(width) > 0).length >= 3;
            const field = line.filter((control) => control.matches('input:not([type="button"]):not([type="submit"]),select,textarea,[role="combobox"],[role="textbox"],[role="searchbox"]'));
            const actions = line.filter((control) => control.matches('button,[role="button"]'));
            const composite = framed && field.length === 1 && actions.length > 0 &&
              line.length === field.length + actions.length &&
              [...parent.children].every((part) => line.some((control) => part === control || part.contains(control)) ||
                part.matches('svg,img') || !part.textContent?.trim());
            const innerHeight = parent.getBoundingClientRect().height -
              parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth) -
              parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
            const primary = framed && actions.find((control) =>
              control.getBoundingClientRect().height >= innerHeight - 1 && !!control.textContent?.trim());
            const iconAction = (control: Element) => !control.textContent?.trim() && !!control.querySelector("svg,img");
            // An inset action belongs to the field it overlays, not to a row
            // of independently sized controls beside that field.
            const independent = line.filter((control) => {
              if (composite && actions.includes(control)) return false;
              if (primary && control !== primary && actions.includes(control) && iconAction(control)) return false;
              const box = control.getBoundingClientRect();
              return !line.some((other) => {
                if (other === control) return false;
                const outer = other.getBoundingClientRect();
                return box.left >= outer.left && box.right <= outer.right &&
                  box.top >= outer.top && box.bottom <= outer.bottom &&
                  (box.width < outer.width || box.height < outer.height);
              });
            });
            if (independent.length < 2) continue;
            rows++;
            // A control that fills a frame of its own is as tall as that frame, which is the edge people see.
            const heights = independent.map((control) => {
              const height = control.getBoundingClientRect().height;
              const frame = control.parentElement!;
              if (frame === parent) return height;
              const edges = getComputedStyle(frame);
              const top = parseFloat(edges.borderTopWidth), bottom = parseFloat(edges.borderBottomWidth);
              const outer = frame.getBoundingClientRect().height;
              return top > 0 && bottom > 0 && parseFloat(edges.borderLeftWidth) > 0 &&
                Math.abs(outer - height - top - bottom) <= 1 ? outer : height;
            });
            const spread = Math.max(...heights) - Math.min(...heights);
            if (spread > 1) {
              findings.push({
                message: `sibling control heights ${heights.map((height) => height.toFixed(1)).join(", ")}px differ by ${spread.toFixed(1)}px > 1px`,
                element: name(parent),
              });
            }
          }
        }
        // Controls wrapped more deeply still read as one row: a field and its label in one box, a select in another,
        // a toolbar in a third. Compare a field with its neighbour when a flex or grid row places them level.
        const fieldSelector =
          'input:not([type="button"]):not([type="submit"]):not([type="reset"]),select,[role="combobox"],[role="textbox"],[role="searchbox"]';
        const partOf = (row: Element, control: Element) =>
          [...row.children].find((part) => part.contains(control))!;
        // The edge people see: the outermost close frame around this control, with any actions set inside it.
        const visibleBox = (control: HTMLElement, row: Element) => {
          let box = control.getBoundingClientRect();
          for (
            let frame = control.parentElement;
            frame && frame !== row;
            frame = frame.parentElement
          ) {
            const outer = frame.getBoundingClientRect();
            const edges = getComputedStyle(frame);
            if (
              outer.height > control.getBoundingClientRect().height + 24 ||
              controls.filter(
                (other) => other.matches(fieldSelector) && frame.contains(other),
              ).length > 1
            )
              break;
            if (
              [edges.borderTopWidth, edges.borderBottomWidth, edges.borderLeftWidth].every(
                (width) => parseFloat(width) > 0,
              )
            )
              box = outer;
          }
          return box;
        };
        const grouped = new Map<HTMLElement, Element>();
        for (const [parent, members] of byParent)
          for (const member of members) grouped.set(member, parent);
        // A border drawn tightly around one field makes it a single control, with any actions inside belonging to it.
        const isFieldFrame = (frame: Element, field: HTMLElement) => {
          const edges = getComputedStyle(frame);
          return (
            [edges.borderTopWidth, edges.borderBottomWidth, edges.borderLeftWidth].every(
              (width) => parseFloat(width) > 0,
            ) &&
            frame.getBoundingClientRect().height <=
              field.getBoundingClientRect().height +
                (parseFloat(getComputedStyle(field).borderBottomWidth) > 0 ? 8 : 24) &&
            controls.filter(
              (other) => other.matches(fieldSelector) && frame.contains(other),
            ).length === 1
          );
        };
        // Actions inside a field's frame, or laid over the field, are part of that field and never its neighbours.
        const inset = new Set<HTMLElement>();
        const fields = controls.filter((control) => control.matches(fieldSelector));
        for (const field of fields) {
          let frame: Element | null = field.parentElement;
          while (frame && !isFieldFrame(frame, field)) frame = frame.parentElement;
          const outer = field.getBoundingClientRect();
          for (const other of controls) {
            if (fields.includes(other)) continue;
            const box = other.getBoundingClientRect();
            if (
              frame?.contains(other) ||
              (box.left >= outer.left && box.right <= outer.right &&
                box.top >= outer.top && box.bottom <= outer.bottom)
            )
              inset.add(other);
          }
        }
        const neighbours = controls.filter((control) => !inset.has(control));
        const reported = new Set<Element>();
        for (const field of fields) {
          let row = field.parentElement?.parentElement;
          while (
            row &&
            row !== root.parentElement &&
            !neighbours.some(
              (other) => grouped.get(other) !== grouped.get(field) && row!.contains(other),
            )
          )
            row = row.parentElement;
          if (!row || row === root.parentElement || reported.has(row)) continue;
          if (!/flex|grid/.test(getComputedStyle(row).display)) continue;
          const own = partOf(row, field);
          const fieldBox = visibleBox(field, row);
          const level = neighbours.filter((other) => {
            if (other === field || !row!.contains(other)) return false;
            const part = partOf(row!, other);
            // Parts of a form row are about as tall as a labelled control. Taller ones are regions of the page.
            if (
              part === own ||
              [part, own].some(
                (candidate) => candidate.getBoundingClientRect().height > 120,
              )
            )
              return false;
            const box = visibleBox(other, row!);
            const gap = Math.max(box.left - fieldBox.right, fieldBox.left - box.right);
            return (
              gap >= 0 && gap <= 48 && Math.abs(box.bottom - fieldBox.bottom) <= 1.5
            );
          });
          if (level.length === 0) continue;
          rows++;
          const heights = [fieldBox, ...level.map((other) => visibleBox(other, row!))].map(
            (box) => box.height,
          );
          const spread = Math.max(...heights) - Math.min(...heights);
          if (spread <= 1) continue;
          reported.add(row);
          findings.push({
            message: `controls level on their bottoms are ${heights.map((height) => height.toFixed(1)).join(", ")}px tall and differ by ${spread.toFixed(1)}px > 1px`,
            element: name(row),
          });
        }
        return { rows, findings };
      });
      if (outcome.rows === 0)
        return {
          status: "not-applicable",
          reason:
            "No row of two or more sibling input, select or button controls in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-163",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const icons = [
          ...root.querySelectorAll<Element>("svg,img,[role=img]"),
        ].filter((icon) => {
          if (icon.parentElement?.closest("svg") || !icon.parentElement)
            return false;
          const rect = icon.getBoundingClientRect();
          if (
            rect.width === 0 ||
            rect.height === 0 ||
            Math.max(rect.width, rect.height) > 48
          )
            return false;
          const display = getComputedStyle(icon.parentElement).display;
          return display === "flex" || display === "inline-flex";
        });
        const findings: { message: string; element: string }[] = [];
        let pairs = 0;
        for (const icon of icons) {
          const siblings = [...icon.parentElement!.children].filter(
            (sibling) => sibling !== icon && sibling.textContent?.trim(),
          );
          const sibling = siblings[0];
          if (!sibling) continue;
          const walker = document.createTreeWalker(
            sibling,
            NodeFilter.SHOW_TEXT,
          );
          let textNode: Text | null = null;
          for (
            let node = walker.nextNode();
            node && !textNode;
            node = walker.nextNode()
          ) {
            if (node.textContent?.trim()) textNode = node as Text;
          }
          if (!textNode) continue;
          pairs++;
          const original = textNode.textContent ?? "";
          const before = icon.getBoundingClientRect();
          let after: DOMRect;
          try {
            textNode.textContent =
              "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6A7b8C9d0";
            after = icon.getBoundingClientRect();
          } finally {
            textNode.textContent = original;
          }
          const widthChange = Math.abs(after.width - before.width);
          const heightChange = Math.abs(after.height - before.height);
          if (widthChange > 1 || heightChange > 1 || after.width <= 0) {
            findings.push({
              message: `with a 60-character label the icon changes ${before.width.toFixed(1)}x${before.height.toFixed(1)} to ${after.width.toFixed(1)}x${after.height.toFixed(1)}px (limit 1px each, width above 0)`,
              element: name(icon),
            });
          }
        }
        return { pairs, findings };
      });
      if (outcome.pairs === 0)
        return {
          status: "not-applicable",
          reason: "No icon beside a text label in a flex row in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-277",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const limit = 24;
        const sides = ["Top", "Right", "Bottom", "Left"] as const;
        // Controls and table cells draw their own frames by design, and so does anything inside one.
        const control =
          "input, select, textarea, button, meter, progress, td, th, [role='button'], [role='textbox'], [role='searchbox'], [role='combobox'], [role='checkbox'], [role='radio'], [role='switch'], [role='slider'], [role='spinbutton'], [role='option'], [role='tab'], [contenteditable=''], [contenteditable='true']";
        // A dialog, or a list that acts as a field, is a surface of its own; what sits inside it is still measured.
        const surface =
          "dialog, [role='dialog'], [role='alertdialog'], [role='listbox'], [role='tree'], [role='grid'], [role='menu']";
        const field =
          "input:not([type='hidden']):not([type='checkbox']):not([type='radio']), select, textarea, [contenteditable=''], [contenteditable='true']";
        // Reads the alpha of a computed color in any notation: rgb(r, g, b, a), or a / a in oklch(), lab(), color().
        const alpha = (color: string) => {
          if (color === "transparent") return 0;
          const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
          if (slash)
            return parseFloat(slash[1]!) / (slash[2] === "%" ? 100 : 1);
          const parts = color.match(/\(([^)]*)\)/)?.[1]?.split(",") ?? [];
          return parts.length > 3 ? parseFloat(parts[3]!) : 1;
        };
        // Only the focused element's own ring is focus styling; focus inside a panel leaves the panel's ring a frame.
        // The probe never moves focus to compare, since a blur can run a page's validation.
        const focused = (element: Element) =>
          element.matches(":focus, :focus-visible");
        /** A visible border on three or more sides, or an outer shadow that draws an edge around the box. */
        const framed = (element: Element) => {
          const style = getComputedStyle(element);
          const bordered = sides.filter((side) => {
            const record = style as unknown as Record<string, string>;
            return (
              parseFloat(record[`border${side}Width`]!) > 0 &&
              !["none", "hidden"].includes(record[`border${side}Style`]!) &&
              alpha(record[`border${side}Color`]!) > 0
            );
          }).length;
          if (bordered >= 3) return true;
          if (style.boxShadow === "none") return false;
          // Split the computed list on the commas between shadows, not those inside rgb().
          return style.boxShadow
            .split(/,(?![^(]*\))/)
            .some((shadow) => {
              if (/\binset\b/.test(shadow)) return false;
              const color = shadow.match(/[a-z-]+\([^)]*\)|transparent/)?.[0];
              if (color !== undefined && alpha(color) <= 0) return false;
              const [x = 0, y = 0, blur = 0, spread = 0] = (
                shadow.replace(/[a-z-]+\([^)]*\)/, "").match(/-?[\d.]+px/g) ??
                []
              ).map(parseFloat);
              // A ring with no blur and no offset is a focus ring when the element has focus, and a border when it doesn't.
              if (blur === 0 && x === 0 && y === 0)
                return spread > 0 && !focused(element);
              // A hard offset with no blur or spread is a one-sided line, a divider.
              return blur > 0 || spread > 0;
            });
        };
        // A box faded to nothing by its own opacity or an ancestor's draws no frame.
        const transparent = (element: Element) => {
          let opacity = 1;
          for (
            let node: Element | null = element;
            node;
            node = node.parentElement
          )
            opacity *= parseFloat(getComputedStyle(node).opacity);
          return opacity <= 0.01;
        };
        const candidate = (element: Element) => {
          if (element.closest(control) || element.matches(surface))
            return false;
          const style = getComputedStyle(element);
          if (style.visibility !== "visible" || style.display === "contents")
            return false;
          // An overlay floats on its own layer; it is not part of the card it opens from.
          if (style.position === "fixed" || style.position === "absolute")
            return false;
          const rect = element.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1 || transparent(element))
            return false;
          // A frame around a single field that fills its height is the field's own edge, however tall the field.
          const fields = element.querySelectorAll(field);
          if (fields.length === 1) {
            // A field frame can also contain its icon and an inset clear or close action.
            // Those siblings are parts of the same control, not a second nested card.
            const fieldElement = fields[0]!;
            const parts = [...element.children];
            const fieldPart = parts.find((part) => part === fieldElement || part.contains(fieldElement));
            if (fieldPart && parts.some((part) => part.matches('button,[role="button"]')) && parts.every((part) => part === fieldPart ||
              part.matches('svg,img,button,[role="button"]') ||
              (!part.textContent?.trim() && !part.querySelector(field)))) return false;
            const inner =
              rect.height -
              parseFloat(style.borderTopWidth) -
              parseFloat(style.borderBottomWidth) -
              parseFloat(style.paddingTop) -
              parseFloat(style.paddingBottom);
            if (fields[0]!.getBoundingClientRect().height >= inner - 2)
              return false;
          }
          return framed(element);
        };
        const findings: { message: string; element: string }[] = [];
        let frames = 0;
        for (const element of root.querySelectorAll("*")) {
          if (!candidate(element)) continue;
          frames++;
          let ancestor = element.parentElement;
          while (ancestor) {
            if (
              !ancestor.matches(control) &&
              !ancestor.matches(surface) &&
              getComputedStyle(ancestor).display !== "contents" &&
              getComputedStyle(ancestor).visibility === "visible" &&
              framed(ancestor) &&
              !transparent(ancestor)
            )
              break;
            if (ancestor === root) {
              ancestor = null;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          if (!ancestor) continue;
          const inner = element.getBoundingClientRect();
          const outer = ancestor.getBoundingClientRect();
          const outerStyle = getComputedStyle(ancestor);
          const border = (side: string) =>
            parseFloat(
              (outerStyle as unknown as Record<string, string>)[
                `border${side}Width`
              ]!,
            ) || 0;
          const gaps = {
            top: inner.top - (outer.top + border("Top")),
            right: outer.right - border("Right") - inner.right,
            bottom: outer.bottom - border("Bottom") - inner.bottom,
            left: inner.left - (outer.left + border("Left")),
          };
          // A frame pulled out over the outer card's border merges with it; one sitting just inside draws a second frame.
          const near = (gap: number) => gap > -0.5 && gap <= limit;
          if (
            near(gaps.left) &&
            near(gaps.right) &&
            (near(gaps.top) || near(gaps.bottom))
          ) {
            findings.push({
              message: `framed box sits ${gaps.top.toFixed(0)}/${gaps.right.toFixed(0)}/${gaps.bottom.toFixed(0)}/${gaps.left.toFixed(0)}px (top/right/bottom/left) inside the padding box of framed ancestor ${name(ancestor)}; limit: not 0 to ${limit}px on both inline sides and one block side`,
              element: name(element),
            });
          }
        }
        return { frames, findings };
      });
      if (outcome.frames === 0)
        return {
          status: "not-applicable",
          reason: "No bordered or shadowed box in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-278",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let examined = 0;
      const findings = await acrossViewports(
        page,
        mode,
        [320, 1280],
        async (label) => {
          const outcome = await scope.evaluate((root) => {
            const name = (element: Element) =>
              `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
            const closest = 2;
            const indent = 20;
            const rowSelector =
              "tr, li, [role='row'], [role='listitem'], [role='treeitem']";
            const headingSelector =
              "h1, h2, h3, h4, h5, h6, th, label, legend, [role='heading'], [role='columnheader'], [role='rowheader']";
            const visible = (element: Element) =>
              getComputedStyle(element).visibility === "visible" &&
              element.getClientRects().length > 0;
            // The inline-start edge of the first character a person can see inside the element, or null when it has none.
            const textEdge = (element: Element) => {
              const walker = document.createTreeWalker(
                element,
                NodeFilter.SHOW_TEXT,
              );
              for (
                let node = walker.nextNode();
                node;
                node = walker.nextNode()
              ) {
                const text = node as Text;
                const parent = text.parentElement;
                if (
                  !parent ||
                  parent.closest("script, style, template, noscript")
                )
                  continue;
                if (!visible(parent)) continue;
                const index = text.data.search(/\S/);
                if (index < 0) continue;
                const range = document.createRange();
                range.setStart(text, index);
                range.setEnd(text, index + 1);
                const rect = range.getClientRects()[0];
                if (!rect || rect.width === 0) continue;
                return getComputedStyle(parent).direction === "rtl"
                  ? -rect.right
                  : rect.left;
              }
              return null;
            };
            const groups = new Map<Element, Element[]>();
            // A heading row in a table: th cells scoped to a group, and no data cell beside them.
            for (const cell of root.querySelectorAll(
              "th[scope='colgroup'], th[scope='rowgroup']",
            )) {
              const headingRow = cell.closest("tr");
              if (!headingRow || headingRow.querySelector("td")) continue;
              const isGroupRow = (row: Element) =>
                row.querySelector(
                  "th[scope='colgroup'], th[scope='rowgroup']",
                ) !== null && row.querySelector("td") === null;
              const rows: Element[] = [];
              for (
                let row = headingRow.nextElementSibling;
                row && !isGroupRow(row);
                row = row.nextElementSibling
              ) {
                if (row.matches("tr")) rows.push(row);
              }
              groups.set(cell, rows);
            }
            // A heading that opens a row group, an ARIA group or a list item, ahead of its rows or a list of them.
            for (const container of root.querySelectorAll(
              "[role='rowgroup'], [role='group'], li",
            )) {
              const heading = container.firstElementChild;
              if (!heading || !heading.matches(headingSelector)) continue;
              if (groups.has(heading)) continue;
              const rows: Element[] = [];
              for (
                let sibling = heading.nextElementSibling;
                sibling;
                sibling = sibling.nextElementSibling
              ) {
                if (sibling.matches(rowSelector)) rows.push(sibling);
                else rows.push(...sibling.querySelectorAll(rowSelector));
              }
              groups.set(heading, rows);
            }
            const findings: { message: string; element: string }[] = [];
            let examined = 0;
            for (const [heading, rows] of groups) {
              if (!visible(heading)) continue;
              const headingEdge = textEdge(heading);
              const rowEdge = rows
                .map((row) => textEdge(row))
                .find((edge) => edge !== null);
              if (
                headingEdge === null ||
                rowEdge === undefined ||
                rowEdge === null
              )
                continue;
              examined += 1;
              const difference = Math.abs(headingEdge - rowEdge);
              if (difference > closest && difference < indent) {
                findings.push({
                  message: `group heading text starts ${difference.toFixed(0)}px from the text of its first row (limit: 0 to ${closest}px, or ${indent}px or more for a deliberate indent)`,
                  element: name(heading),
                });
              }
            }
            return { examined, findings };
          });
          examined = Math.max(examined, outcome.examined);
          return outcome.findings.map((finding) => ({
            ...finding,
            message: `${finding.message}; ${label}`,
          }));
        },
      );
      if (examined === 0)
        return {
          status: "not-applicable",
          reason: "No group heading with rows beneath it in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-283",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const sides = ["Top", "Right", "Bottom", "Left"] as const;
        const alpha = (color: string) => {
          if (color === "transparent") return 0;
          const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
          if (slash)
            return parseFloat(slash[1]!) / (slash[2] === "%" ? 100 : 1);
          const parts = color.match(/\(([^)]*)\)/)?.[1]?.split(",") ?? [];
          return parts.length > 3 ? parseFloat(parts[3]!) : 1;
        };
        const framed = (element: Element) => {
          const style = getComputedStyle(element);
          const record = style as unknown as Record<string, string>;
          const bordered = sides.filter(
            (side) =>
              parseFloat(record[`border${side}Width`]!) > 0 &&
              !["none", "hidden"].includes(record[`border${side}Style`]!) &&
              alpha(record[`border${side}Color`]!) > 0,
          ).length;
          if (bordered >= 3) return true;
          if (style.boxShadow === "none") return false;
          return style.boxShadow.split(/,(?![^(]*\))/).some((shadow) => {
            if (/\binset\b/.test(shadow)) return false;
            const color = shadow.match(/[a-z-]+\([^)]*\)|transparent/)?.[0];
            if (color !== undefined && alpha(color) <= 0) return false;
            const [x = 0, y = 0, blur = 0, spread = 0] = (
              shadow.replace(/[a-z-]+\([^)]*\)/, "").match(/-?[\d.]+px/g) ?? []
            ).map(parseFloat);
            // A hard shadow offset on both axes draws two edges of a frame; one axis is a divider line.
            if (blur === 0 && spread === 0) return x !== 0 && y !== 0;
            return x === 0 && y === 0 && blur === 0 ? spread > 0 : blur > 0 || spread > 0;
          });
        };
        const shown = (element: Element) => {
          const rect = element.getBoundingClientRect();
          const position = getComputedStyle(element).position;
          return (
            element.checkVisibility({ visibilityProperty: true }) &&
            rect.width > 0 &&
            rect.height > 0 &&
            position !== "absolute" &&
            position !== "fixed"
          );
        };
        // A row that is a choice, or holds one, shows its frame as the selected state, and one that holds a picture is a card.
        const choiceSelector =
          "input[type='checkbox'], input[type='radio'], [role='checkbox'], [role='radio'], [role='option']";
        const namedContentGroup = (element: Element) => {
          // Individually named complementary regions are standalone notices,
          // not repeated rows. A plain bordered aside is still a candidate.
          if (element.matches('aside,[role="complementary"]') && element.getAttribute("aria-label")?.trim()) return true;
          if (!element.matches('article,[role="group"],[role="article"]')) return false;
          const labels = (element.getAttribute("aria-labelledby") ?? "").trim().split(/\s+/).filter(Boolean);
          return labels.length >= 2 && labels.every((id) => {
            const part = document.getElementById(id);
            return !!part && element.contains(part) && !!part.textContent?.trim();
          });
        };
        const isRow = (element: Element) =>
          !element.matches("tr, td, th, label") &&
          !namedContentGroup(element) &&
          element.getBoundingClientRect().height <= 96 &&
          !element.matches(choiceSelector) &&
          !element.querySelector(choiceSelector) &&
          ![...element.querySelectorAll("img, picture, video, canvas, svg")].some((media) => {
            const rect = media.getBoundingClientRect();
            return rect.width > 48 || rect.height > 48;
          });
        const findings: { message: string; element: string }[] = [];
        let measured = 0;
        for (const parent of [root, ...root.querySelectorAll("*")]) {
          if (parent.matches("table, thead, tbody, tfoot, tr")) continue;
          // A parent whose children sit side by side is a grid, whatever classes the columns carry.
          const kids = [...parent.children].filter(shown).map((child) => child.getBoundingClientRect());
          if (
            kids.some((a, index) =>
              kids.slice(index + 1).some(
                (b) => Math.abs(a.left - b.left) > 2 && a.top < b.bottom - 1 && b.top < a.bottom - 1,
              ),
            )
          )
            continue;
          const groups = new Map<string, Element[]>();
          for (const child of parent.children) {
            if (!shown(child)) continue;
            const key = `${child.tagName}|${child.getAttribute("class") ?? ""}`;
            groups.set(key, [...(groups.get(key) ?? []), child]);
          }
          for (const items of groups.values()) {
            const rows = items.filter(isRow);
            if (rows.length < 3 || rows.length !== items.length) continue;
            const rects = rows.map((row) => row.getBoundingClientRect());
            const oneColumn = rects.every(
              (rect, index) =>
                Math.abs(rect.left - rects[0]!.left) <= 2 &&
                (index === 0 || rect.top >= rects[index - 1]!.bottom - 1),
            );
            if (!oneColumn) continue;
            measured++;
            const boxed = rows.filter(framed).length;
            if (boxed === rows.length) {
              findings.push({
                message: `all ${boxed} rows of the list each draw their own border or shadow; limit: not every row of 3 or more`,
                element: name(parent),
              });
            }
          }
        }
        return { measured, findings };
      });
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason: "No list of three or more stacked rows in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-284",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`;
        const shown = (element: Element) =>
          element.checkVisibility({ visibilityProperty: true });
        const renders = (element: Element | null) => {
          // A display:contents wrapper has no box, so its text renders when the nearest ancestor with a box does.
          let boxed: Element | null = element;
          while (boxed && boxed.parentElement && getComputedStyle(boxed).display === "contents") boxed = boxed.parentElement;
          // The wrapper's own visibility still applies to its text, so it is read from the element itself.
          return (
            boxed !== null &&
            element !== null &&
            getComputedStyle(element).visibility === "visible" &&
            boxed.checkVisibility({ visibilityProperty: true })
          );
        };
        /** The left edge, top and bottom of the first rendered line of text under `element`, skipping `skip`. */
        const firstLine = (element: Element, skip: Element[]) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent?.trim()) continue;
            if (!renders(node.parentElement)) continue;
            if (skip.some((other) => other.contains(node))) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const rect = [...range.getClientRects()].find((candidate) => candidate.width > 0);
            if (rect) return { left: rect.left, top: rect.top, bottom: rect.bottom };
          }
          return null;
        };
        /** Where a description starts: a visible icon or image before its first words, on their line, or else the words. */
        const descriptionStart = (element: Element, line: { left: number; top: number; bottom: number }) =>
          Math.min(
            line.left,
            ...[...element.querySelectorAll("svg, img")]
              .filter((icon) => {
                const rect = icon.getBoundingClientRect();
                const overlap = Math.min(rect.bottom, line.bottom) - Math.max(rect.top, line.top);
                return (
                  getComputedStyle(icon).visibility === "visible" &&
                  icon.checkVisibility({ opacityProperty: true }) &&
                  rect.width > 0 &&
                  rect.right <= line.left + 1 &&
                  // Half of the shorter of the two, so an icon that only touches the line from above or below doesn't count.
                  overlap > Math.min(rect.height, line.bottom - line.top) / 2
                );
              })
              .map((icon) => icon.getBoundingClientRect().left),
          );
        const findings: { message: string; element: string }[] = [];
        let measured = 0;
        const choices = root.querySelectorAll(
          "input[type='checkbox'], input[type='radio'], [role='checkbox'], [role='radio'], [role='switch']",
        );
        for (const control of choices) {
          const label =
            (control as HTMLInputElement).labels?.[0] ??
            control.closest("label") ??
            (control.id ? document.querySelector(`label[for="${CSS.escape(control.id)}"]`) : null) ??
            // A custom choice names its label with aria-labelledby.
            (control.getAttribute("aria-labelledby") ?? "")
              .split(/\s+/)
              .filter(Boolean)
              .map((id) => document.getElementById(id))
              .find((element): element is HTMLElement => element !== null) ??
            null;
          if (!label || !root.contains(label)) continue;
          const described = (control.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => document.getElementById(id))
            .filter((element): element is HTMLElement => element !== null);
          // Another choice's label, or anything that holds a control, is a neighbour, not this choice's description.
          const holdsControl = (element: Element) =>
            element.matches("label, input, select, textarea, button, [role='checkbox'], [role='radio'], [role='switch']") ||
            element.querySelector("input, select, textarea, button, [role='checkbox'], [role='radio'], [role='switch']") !== null;
          const sibling = label.nextElementSibling;
          if (
            described.length === 0 &&
            sibling &&
            !holdsControl(sibling) &&
            renders(sibling) &&
            (sibling.textContent ?? "").trim() !== ""
          )
            described.push(sibling as HTMLElement);
          // A description can sit inside a wrapping label, below its text.
          if (described.length === 0) {
            // The label's first line is its own text; only a block that starts on a lower line is a description.
            const primary = firstLine(label, [control]);
            for (const child of label.querySelectorAll("*"))
              if (
                child !== control &&
                !child.contains(control) &&
                !control.contains(child) &&
                !holdsControl(child) &&
                getComputedStyle(child).display !== "inline"
              ) {
                const line = firstLine(child, []);
                if (primary && line && line.bottom > primary.bottom)
                  described.push(child as HTMLElement);
              }
          }
          const descriptions = described.filter(
            (element) => renders(element) && (element.textContent ?? "").trim() !== "",
          );
          const labelLine = firstLine(label, [control, ...descriptions]);
          if (!labelLine) continue;
          for (const description of descriptions) {
            const line = firstLine(description, []);
            if (!line || line.bottom <= labelLine.bottom) continue;
            measured++;
            const indent = descriptionStart(description, line) - labelLine.left;
            if (indent > 2) {
              findings.push({
                message: `the description starts ${indent.toFixed(0)}px to the right of its label's text; limit 2px`,
                element: name(description),
              });
            }
          }
        }
        return { measured, findings };
      });
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox, radio or switch has a description under its label.",
        };
      return verdict(outcome.findings);
    },
  },
];
