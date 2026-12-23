import type { Finding, Probe, ProbeResult } from "../types";

function result(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Runs `measure` once per width in page mode (resizing the viewport and restoring it), or once as-is in fixture mode. */
async function atWidths<T>(
  page: import("playwright").Page,
  mode: "fixture" | "page",
  widths: number[],
  measure: (width: number | null) => Promise<T[]>,
): Promise<T[]> {
  if (mode === "fixture") return measure(null);
  const original = page.viewportSize();
  const all: T[] = [];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: original?.height ?? 900 });
      // Let media queries and reflow settle before measuring.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      all.push(...(await measure(width)));
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
  return all;
}

/**
 * Finds the rendered line of every ordinary word, from its Range client rects. An ordinary word is all letters with
 * no lowercase-to-uppercase step, outside code, kbd, samp and pre, so URLs, paths and identifiers are left alone.
 * Scripts written without spaces between words (Chinese, Japanese, Korean, Thai and the like) are left alone too:
 * there a line may break between any two characters, so a run of them on two lines is not a split word.
 * `label` reports a label or text control whose word is split across lines; `prose` reports a block of
 * running text where most lines hold a single word. Both find their elements themselves.
 */
async function measureWords(
  scope: import("playwright").Locator,
  kind: "label" | "prose",
): Promise<{ findings: Finding[]; seen: number }> {
  return scope.evaluate(async (root, which) => {
    await document.fonts.ready;
    const findings: { message: string; element: string }[] = [];
    let seen = 0;
    const describe = (element: Element) =>
      `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""} "${(element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 30)}"`;
    const shown = (element: Element) => {
      // A stacked table can retain its desktop column labels in a one-pixel
      // clip for assistive technology. Their layout boxes still span lines.
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === "contents") continue;
        const box = node.getBoundingClientRect();
        if ((style.overflowX === "hidden" && box.width <= 2) ||
            (style.overflowY === "hidden" && box.height <= 2) ||
            /^inset\((?:50|100)%\)$/.test(style.clipPath)) return false;
      }
      const rect = element.getBoundingClientRect();
      return (
        (element as HTMLElement).checkVisibility({
          visibilityProperty: true,
        }) &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    type Line = { top: number; bottom: number; words: number };
    /** The line a rect belongs to: one it overlaps by more than half the shorter height, so mixed font sizes share a line. */
    const lineOf = (lines: Line[], rect: DOMRect) => {
      for (const line of lines) {
        const overlap =
          Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top);
        if (
          overlap >
          Math.min(line.bottom - line.top, rect.height) / 2
        )
          return line;
      }
      const line = { top: rect.top, bottom: rect.bottom, words: 0 };
      lines.push(line);
      return line;
    };
    /** Each ordinary word under `element` with the lines its rects fall on, recorded into `lines`. */
    const words = (element: Element, lines: Line[]) => {
      const found: { word: string; spans: number }[] = [];
      // Inline markup can cut a word in two ("Organi<span>zation</span>"), so the text is read as one string in
      // which text nodes joined only by inline elements run on, and anything else between two nodes is a gap.
      const pieces: { node: Node; at: number; length: number }[] = [];
      let text = "";
      let previous: Node | null = null;
      const inlineUpTo = (node: Node, ancestor: Node) => {
        for (let element = node.parentElement; element && element !== ancestor; element = element.parentElement)
          if (getComputedStyle(element).display !== "inline") return false;
        return true;
      };
      // A line break, or anything that is not plain inline markup (an image, an inline-block chip), between two text
      // nodes separates them even when they share a parent.
      let broken = false;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node instanceof Element) {
          if (node.matches("br, wbr") || getComputedStyle(node).display !== "inline") broken = true;
          continue;
        }
        const parent = node.parentElement;
        const skipped =
          !parent ||
          !!parent.closest("code, kbd, samp, pre, script, style") ||
          // Text nobody can see still has layout rects; it is not a rendered word.
          !parent.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          }) ||
          // Hyphenation is a word broken on purpose.
          getComputedStyle(parent).hyphens === "auto";
        if (skipped) {
          text += " ";
          previous = null;
          continue;
        }
        if (previous) {
          const range = document.createRange();
          range.setStart(previous, 0);
          range.setEnd(node, 0);
          const shared = range.commonAncestorContainer;
          if (broken || !inlineUpTo(previous, shared) || !inlineUpTo(node, shared)) text += " ";
        }
        broken = false;
        const content = node.textContent ?? "";
        pieces.push({ node, at: text.length, length: content.length });
        text += content;
        previous = node;
      }
      /** The text node and offset that hold position `index` of the joined text. */
      const locate = (index: number) => {
        const piece = pieces.find((candidate) => index >= candidate.at && index < candidate.at + candidate.length);
        return piece ? { node: piece.node, offset: index - piece.at } : undefined;
      };
      for (const match of text.matchAll(/\S+/gu)) {
        const whole = match[0];
        const word = whole.replace(
          /^[“‘("'«]+|[.,!?:;”’)"'»]+$/gu,
          "",
        );
        if (!/^\p{L}+$/u.test(word) || /\p{Ll}\p{Lu}/u.test(word)) continue;
        if (
          /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(
            word,
          )
        )
          continue;
        const first = (match.index ?? 0) + whole.indexOf(word);
        const from = locate(first);
        const to = locate(first + word.length - 1);
        if (!from || !to) continue;
        const range = document.createRange();
        range.setStart(from.node, from.offset);
        range.setEnd(to.node, to.offset + 1);
        const touched = new Set<Line>();
        for (const rect of range.getClientRects())
          if (rect.width > 0) touched.add(lineOf(lines, rect));
        if (touched.size === 0) continue;
        for (const line of touched) line.words++;
        found.push({ word, spans: touched.size });
      }
      return found;
    };

    if (which === "label") {
      const labels = new Set<Element>(
        root.querySelectorAll(
          "dt, th, label, legend, [role=rowheader], [role=columnheader], [role=term], button, a[href], summary, [role=button], [role=tab], [role=link], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option]",
        ),
      );
      // A row of exactly two cells, side by side, with a short piece of text on the left: a label and its value.
      for (const row of root.querySelectorAll("*")) {
        if (row.children.length !== 2) continue;
        const [left, right] = row.children as unknown as [Element, Element];
        if (!shown(left) || !shown(right)) continue;
        if (
          left.matches("a, button, input, select, textarea, [role=button]") ||
          left.querySelector("a, button, input, select, textarea, img, svg")
        )
          continue;
        const text = (left.textContent ?? "").trim();
        if (text === "" || text.length > 40) continue;
        if (
          left.getBoundingClientRect().right <=
          right.getBoundingClientRect().left + 1
        )
          labels.add(left);
      }
      for (const label of labels) {
        if (!shown(label) || label.closest("code, kbd, samp, pre")) continue;
        const found = words(label, []);
        if (found.length === 0) continue;
        seen++;
        for (const { word, spans } of found)
          if (spans > 1)
            findings.push({
              message: `the word "${word}" breaks across ${spans} lines in a label or control ${Math.round(label.getBoundingClientRect().width)}px wide; limit: every ordinary word on one line`,
              element: describe(label),
            });
      }
      return { findings, seen };
    }

    /**
     * How much of its row a sentence gets, when all it shares the row with is a button and short labels such as a
     * badge or an icon. Undefined for text in any other place: columns of text, a picture beside its caption, a table
     * row and the label of a control all have reasons to be narrow that stacking would not fix.
     */
    const shareOfNoticeRow = (block: Element) => {
      if (
        block.closest(
          "a, button, label, summary, table, [role=button], [role=row], [role=cell], [role=gridcell]",
        )
      )
        return undefined;
      let item = block;
      for (let level = 0; level < 4; level++) {
        const row = item.parentElement;
        if (!row || !root.contains(row)) return undefined;
        const box = item.getBoundingClientRect();
        const neighbors = [...row.children].filter((child) => {
          if (child === item || !shown(child)) return false;
          const other = child.getBoundingClientRect();
          return (
            Math.min(other.bottom, box.bottom) - Math.max(other.top, box.top) >
              1 &&
            (other.left >= box.right - 1 || other.right <= box.left + 1)
          );
        });
        if (neighbors.length === 0) {
          item = row;
          continue;
        }
        const button = "button, a[href], [role=button]";
        /** A plain link is a few words of text. One with a fill or a border takes the room a button takes. */
        const isButton = (part: Element) => {
          if (!part.matches("a[href]:not([role=button])")) return true;
          const drawn = getComputedStyle(part);
          return (
            !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(drawn.backgroundColor) ||
            (drawn.borderTopStyle !== "none" &&
              parseFloat(drawn.borderTopWidth) > 0)
          );
        };
        const short = (neighbor: Element) =>
          (neighbor.textContent ?? "").trim().split(/\s+/).length <= 5 &&
          [
            neighbor,
            ...neighbor.querySelectorAll("img, svg, video, canvas, input"),
          ].every(
            (part) =>
              !part.matches("img, svg, video, canvas, input") ||
              part.getBoundingClientRect().width <= 48,
          );
        if (
          neighbors.length > 3 ||
          !neighbors.every(short) ||
          !neighbors.some((neighbor) =>
            [neighbor, ...neighbor.querySelectorAll(button)].some(
              (part) => part.matches(button) && isButton(part),
            ),
          )
        )
          return undefined;
        const style = getComputedStyle(row);
        // Boxes are measured as drawn, so the row's own numbers are scaled by any transform it sits under.
        const scale =
          row instanceof HTMLElement && row.offsetWidth > 0
            ? row.getBoundingClientRect().width / row.offsetWidth
            : 1;
        const inner =
          (row.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight)) *
          scale;
        if (!(inner > 0)) return undefined;
        const taken = [item, ...neighbors].reduce(
          (sum, part) => sum + part.getBoundingClientRect().width,
          (parseFloat(style.columnGap) || 0) * scale * neighbors.length,
        );
        // With room to spare in the row the text is narrow by choice, and stacking would not widen it.
        if (taken < inner * 0.85) return undefined;
        // A row can be full only because it shrank to fit text of a set width. Give it more room for a moment: text
        // that the row squeezes takes it.
        if (row instanceof HTMLElement) {
          const hadStyle = row.hasAttribute("style");
          // The declarations as a whole keep their order and priorities. A strict content policy blocks writing the
          // attribute, but not this.
          const before = row.style.cssText;
          for (const [property, value] of [
            ["transition", "none"],
            ["max-width", "none"],
            ["flex", "none"],
            ["box-sizing", "content-box"],
            ["width", `${inner / scale + 200}px`],
          ])
            row.style.setProperty(property!, value!, "important");
          const grew = item.getBoundingClientRect().width > box.width + 1;
          // Lay the row out at its own width before its transition comes back, or it would animate there.
          row.style.cssText = before;
          row.style.setProperty("transition", "none", "important");
          row.getBoundingClientRect();
          row.style.cssText = before;
          // Chromium keeps an empty attribute unless the last change was read before it is removed.
          if (!hadStyle && row.getAttribute("style") !== null)
            row.removeAttribute("style");
          if (!grew) return undefined;
        }
        return box.width / inner;
      }
      return undefined;
    };

    for (const block of root.querySelectorAll<HTMLElement>("*")) {
      if (block.closest("code, kbd, samp, pre, script, style")) continue;
      const style = getComputedStyle(block);
      if (style.display.startsWith("inline") || style.display === "contents")
        continue;
      if (style.whiteSpace.startsWith("pre") || block.querySelector("br"))
        continue;
      // Running text sits directly in the block, with only inline elements (links, emphasis) inside it. A block
      // whose text is all inside plain inline elements (a paragraph holding one span) is running text too, but a row
      // of inline-block or inline-flex boxes with no text of its own is a toolbar, not a sentence.
      const ownText = [...block.childNodes].some(
        (child) =>
          child.nodeType === Node.TEXT_NODE &&
          (child.textContent ?? "").trim() !== "",
      );
      // A child that is not rendered (hidden, display: none) takes no part in the block's layout.
      const displays = [...block.children]
        .map((child) => getComputedStyle(child).display)
        .filter((display) => display !== "none");
      if (displays.some((display) => !display.startsWith("inline"))) continue;
      if (
        !ownText &&
        (displays.length === 0 ||
          displays.some((display) => display !== "inline"))
      )
        continue;
      if (!shown(block)) continue;
      const lines: Line[] = [];
      const found = words(block, lines);
      if (found.length < 4) continue;
      seen++;
      const single = lines.filter((line) => line.words === 1).length;
      if (lines.length >= 4 && single >= lines.length * 0.75)
        findings.push({
          message: `${single} of ${lines.length} lines hold one word in a block ${Math.round(block.getBoundingClientRect().width)}px wide; limit: under 75% of lines once there are 4 or more`,
          element: describe(block),
        });
      else if (lines.length >= 4) {
        const count = (block.textContent ?? "").trim().split(/\s+/).length;
        const share = count >= 8 && count <= lines.length * 3
          ? shareOfNoticeRow(block)
          : undefined;
        if (share !== undefined && share < 0.5)
          findings.push({
            message: `${count} words wrap onto ${lines.length} lines in a block ${Math.round(block.getBoundingClientRect().width)}px wide, ${Math.round(share * 100)}% of the row it shares with a button; limit: more than 3 words a line, or half of the row`,
            element: describe(block),
          });
      }
    }
    return { findings, seen };
  }, kind);
}

export const probes: Probe[] = [
  {
    id: "UI-021",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws the long and short lines as empty skeleton bars, not text, so there are no paragraphs over 200 characters whose rendered line length can be counted.",
    },
    async run({ page, scope, mode }) {
      if (mode === "page") {
        const original = page.viewportSize();
        try {
          await page.setViewportSize({
            width: 1440,
            height: original?.height ?? 900,
          });
          return await measure();
        } finally {
          if (original) await page.setViewportSize(original);
        }
      }
      return measure();
      async function measure(): Promise<ProbeResult> {
        const out = await scope.evaluate((root) => {
          const findings: { message: string; element: string }[] = [];
          let seen = 0;
          // Rendered, not merely not display:none itself: a hidden ancestor leaves no client rects.
          const shown = (element: Element) =>
            getComputedStyle(element).visibility !== "hidden" &&
            (getComputedStyle(element).display === "contents" ||
              element.getClientRects().length > 0);
          for (const block of root.querySelectorAll<HTMLElement>(
            "p, li, blockquote, dd, div, section, article",
          )) {
            if (!shown(block)) continue;
            const walker = document.createTreeWalker(
              block,
              NodeFilter.SHOW_TEXT,
            );
            const nodes: Text[] = [];
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const text = node as Text;
              // Only text that belongs to this block, not to a nested block that is measured on its own.
              if (
                text.parentElement?.closest(
                  "p, li, blockquote, dd, div, section, article",
                ) !== block
              )
                continue;
              if (text.data.trim() && !text.parentElement?.closest("pre, td, th")) nodes.push(text);
            }
            // Source indentation and newlines collapse in rendering, so count the collapsed text.
            const total = nodes.reduce(
              (sum, node) => sum + node.data.replace(/\s+/g, " ").length,
              0,
            );
            if (total <= 200) continue;
            seen++;
            const lines = new Map<number, number>();
            const range = document.createRange();
            for (const node of nodes) {
              for (let index = 0; index < node.data.length; index++) {
                if (
                  /\s/.test(node.data.charAt(index)) &&
                  index === node.data.length - 1
                )
                  continue;
                range.setStart(node, index);
                range.setEnd(node, index + 1);
                const rect = range.getClientRects()[0];
                if (!rect || rect.width === 0) continue;
                const key = Math.round(rect.top / 4);
                lines.set(key, (lines.get(key) ?? 0) + 1);
              }
            }
            const longest = Math.max(0, ...lines.values());
            if (longest > 75) {
              findings.push({
                message: `longest rendered line ${longest} characters > 75 limit`,
                element: block.tagName.toLowerCase(),
              });
            }
          }
          return { findings, seen };
        });
        if (out.seen === 0)
          return {
            status: "not-applicable",
            reason: "No paragraph over 200 characters in scope.",
          };
        return result(out.findings);
      }
    },
  },
  {
    id: "UI-022",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope, projectRules }) {
      const limits = projectRules?.["UI-022"] ?? { minimum: 1.4, maximum: 1.6, largeMinimum: 1.4, largeFrom: 18 };
      const out = await scope.evaluate((root, limits) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const shown = (element: Element) =>
          getComputedStyle(element).visibility !== "hidden" &&
          (getComputedStyle(element).display === "contents" ||
            element.getClientRects().length > 0);
        for (const block of root.querySelectorAll<HTMLElement>(
          "p, li, blockquote, dd, div, td",
        )) {
          if (!shown(block)) continue;
          const style = getComputedStyle(block);
          if (
            /^h[1-6]$/i.test(block.tagName) ||
            block.closest(
              "h1,h2,h3,h4,h5,h6,button,nav,header,label,[role=heading],[role=button]",
            )
          )
            continue;
          let own = "";
          const nodes: Text[] = [];
          for (const child of block.childNodes) {
            if (
              child.nodeType === Node.TEXT_NODE &&
              (child as Text).data.trim()
            ) {
              own += (child as Text).data;
              nodes.push(child as Text);
            }
          }
          if (own.trim().length < 60) continue; // body text means a real sentence, not a label
          const fontSize = parseFloat(style.fontSize);
          if (fontSize > 24) continue;
          let pitch: number;
          if (style.lineHeight === "normal") {
            const tops: number[] = [];
            const range = document.createRange();
            for (const node of nodes) {
              range.selectNodeContents(node);
              for (const rect of range.getClientRects())
                tops.push(Math.round(rect.top * 10) / 10);
            }
            const distinct = [...new Set(tops)].sort((a, b) => a - b);
            if (distinct.length < 2) continue;
            pitch =
              ((distinct[distinct.length - 1] ?? 0) - (distinct[0] ?? 0)) /
              (distinct.length - 1);
          } else {
            pitch = parseFloat(style.lineHeight);
          }
          seen++;
          const ratio = pitch / fontSize;
          const minimum = fontSize >= limits.largeFrom ? limits.largeMinimum : limits.minimum;
          if (ratio < minimum - 0.005 || ratio > limits.maximum + 0.005) {
            findings.push({
              message: `line-height ratio ${ratio.toFixed(2)} outside ${minimum} to ${limits.maximum} (${pitch.toFixed(1)}px over ${fontSize}px)`,
              element: block.tagName.toLowerCase(),
            });
          }
        }
        return { findings, seen };
      }, limits);
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No body-text paragraph in scope.",
        };
      return result(out.findings);
    },
  },
  {
    id: "UI-023",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const shown = (element: Element) =>
          getComputedStyle(element).visibility !== "hidden" &&
          (getComputedStyle(element).display === "contents" ||
            element.getClientRects().length > 0);
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          if (
            element.closest(
              "script, style, noscript, code, pre, kbd, samp, svg, textarea, input, select",
            )
          )
            continue;
          if (!shown(element)) continue;
          const style = getComputedStyle(element);
          let own = "";
          for (const child of element.childNodes) {
            if (child.nodeType === Node.TEXT_NODE) own += (child as Text).data;
          }
          own = own.trim();
          if (!own) continue;
          const letters = own.replace(/[^\p{L}]/gu, "");
          if (letters.length < 2) continue;
          const allCapsText =
            own === own.toUpperCase() && own !== own.toLowerCase();
          if (style.textTransform !== "uppercase" && !allCapsText) continue;
          seen++;
          // Count words, not stray symbols: "CPU / GPU / RAM" is three words and two slashes.
          const words = own
            .split(/\s+/)
            .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
          if (words > 3) {
            findings.push({
              message: `${words} all-caps words > 3 allowed`,
              element: element.tagName.toLowerCase(),
            });
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No uppercase text in scope.",
        };
      return result(out.findings);
    },
  },
  {
    id: "UI-024",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The budget is per page (at most 6 distinct size and weight pairs). The defect stage is a single card that holds only 5 pairs, under the budget, so a stage-sized scope cannot exceed it.",
    },
    async run({ scope, projectRules }) {
      const typeHierarchyLimit = projectRules?.["UI-024"]?.maximumPairs;
      const out = await scope.evaluate((root) => {
        const shown = (element: Element) => {
          const own = getComputedStyle(element);
          if (own.visibility !== "visible" ||
             (own.display !== "contents" && !element.getClientRects().length)) return false;
          // Count the whole scrollable page. Only ignore content that is
          // intentionally invisible, including clipped screen reader labels.
          for (let node: Element | null = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.display === "contents") continue;
            if (Number(style.opacity) === 0) return false;
            if (/^inset\((50|100)%\)$/.test(style.clipPath)) return false;
            if (/absolute|fixed/.test(style.position) && style.clip.startsWith("rect(")) {
              const [top, right, bottom, left] = style.clip.slice(5,-1).split(/[\s,]+/).map(parseFloat);
              if (top === bottom || left === right) return false;
            }
          }
          return true;
        };
        const shell = new Set<string>();
        const content = new Set<string>();
        for (const element of [root, ...root.querySelectorAll("*")]) {
          if (element.closest("script, style, noscript, svg") || !shown(element)) continue;
          if (![...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) continue;
          const style = getComputedStyle(element);
          let clipped = false;
          for (let parent: Element | null = element; parent; parent = parent.parentElement) {
            const box = parent.getBoundingClientRect();
            if (box.width > 1 || box.height > 1) continue;
            const css = getComputedStyle(parent);
            if (css.overflow === "hidden" && (css.clipPath !== "none" || css.clip !== "auto")) {
              clipped = true;
              break;
            }
          }
          if (clipped) continue;
          const chrome = element.closest('header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]');
          // A site's navigation can be in its own sidebar beside main. A
          // navigation landmark inside an article or the page is still content.
          const sidebar = chrome?.closest("aside");
          const main = sidebar?.parentElement?.querySelector('main, [role=main]');
          const shellNavigation = main && !sidebar?.contains(main) && chrome?.matches('nav, [role=navigation]');
          const nested = chrome?.closest('main, article, section, dialog, [role=main], [role=region], [role=dialog]') ||
            (sidebar && !shellNavigation);
          const pairs = chrome && !nested ? shell : content;
          pairs.add(`${style.fontSize} / ${style.fontWeight}`);
        }
        return [
          { name: "navigation and page chrome", pairs: [...shell] },
          { name: "page content", pairs: [...content] },
        ].filter((region) => region.pairs.length);
      });
      if (out.length === 0)
        return {
          status: "not-applicable",
          reason: "No visible text in scope.",
        };
      const limit = typeHierarchyLimit ?? 6;
      const offenders = out.filter((region) => region.pairs.length > limit);
      const measured = out.map((region) => `${region.name}: ${region.pairs.length} distinct font-size/weight pairs`).join("; ");
      const source = typeHierarchyLimit === undefined ? "" : " (ui.rules.md)";
      return offenders.length > 0
        ? {
            status: "fail",
            findings: [
              {
                message: (typeHierarchyLimit === undefined ? "" : `${measured}; limit ${limit}${source}; `) + offenders
                  .map((region) => `${region.name}: ${region.pairs.length} distinct font-size/weight pairs > ${limit}${source} (${region.pairs.join(", ")})`)
                  .join("; "),
              },
            ],
          }
        : typeHierarchyLimit === undefined ? { status: "pass" } : { status: "pass", note: `${measured}; limit ${limit}${source}` };
    },
  },
  {
    id: "UI-025",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed control is left-aligned and contains no centered text block, so the probe correctly returns not-applicable there instead of pass; the check also runs at 375px and 1280px, which a fixed-width stage cannot reflow through.",
    },
    async run({ page, scope, mode }) {
      let centeredBlocks = 0;
      const findings = await atWidths(
        page,
        mode,
        [375, 1280],
        async (width) => {
          const found = await scope.evaluate((root) => {
            const items: { message: string; element: string; seen: number }[] =
              [];
            let seen = 0;
            const shown = (element: Element) =>
              getComputedStyle(element).visibility !== "hidden" &&
              (getComputedStyle(element).display === "contents" ||
                element.getClientRects().length > 0);
            for (const element of root.querySelectorAll<HTMLElement>("*")) {
              if (
                element.closest(
                  "script, style, svg, button, [role=button], a, input, select, textarea, th",
                )
              )
                continue;
              if (!shown(element)) continue;
              const style = getComputedStyle(element);
              // An inline element is part of its block's lines; the block is what the rule measures.
              if (style.display === "inline") continue;
              if (style.textAlign !== "center") continue;
              // The block's own text, including text wrapped in inline elements (<p><em>...</em></p>), which
              // still sits in this block's lines. A nested block is measured on its own.
              const nodes: Text[] = [];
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
                if (!text.data.trim()) continue;
                let owner: Element | null = text.parentElement;
                while (
                  owner &&
                  owner !== element &&
                  ["inline", "contents"].includes(
                    getComputedStyle(owner).display,
                  )
                )
                  owner = owner.parentElement;
                if (owner === element) nodes.push(text);
              }
              if (nodes.length === 0) continue;
              seen++;
              const rects: DOMRect[] = [];
              const range = document.createRange();
              for (const node of nodes) {
                range.selectNodeContents(node);
                rects.push(...range.getClientRects());
              }
              rects.sort((a, b) => a.top - b.top);
              let lines = 0;
              let lineTop = -Infinity;
              let lineHeight = 0;
              for (const rect of rects) {
                if (rect.width === 0) continue;
                if (rect.top > lineTop + lineHeight * 0.5) {
                  lines++;
                  lineTop = rect.top;
                  lineHeight = rect.height;
                }
              }
              if (lines > 2) {
                items.push({
                  message: `centered block spans ${lines} lines > 2`,
                  element: element.tagName.toLowerCase(),
                  seen,
                });
              }
            }
            return { items, seen };
          });
          centeredBlocks += found.seen;
          return found.items.map(({ message, element }) => ({
            message: width ? `${message} at ${width}px` : message,
            element,
          }));
        },
      );
      if (findings.length > 0) return { status: "fail", findings };
      return centeredBlocks > 0
        ? { status: "pass" }
        : {
            status: "not-applicable",
            reason: "No center-aligned text in scope.",
          };
    },
  },
  {
    id: "UI-026",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen is a div with white-space:nowrap and a hard <br>, not a heading that wraps to the viewport width, and the check is defined across five viewport widths that a static stage cannot reflow through.",
    },
    async run({ page, scope, mode }) {
      let seen = 0;
      const findings = await atWidths(
        page,
        mode,
        [320, 375, 768, 1024, 1280],
        async (width) => {
          const out = await scope.evaluate((root) => {
            const items: { message: string; element: string }[] = [];
            let count = 0;
            const shown = (element: Element) =>
              getComputedStyle(element).visibility !== "hidden" &&
              (getComputedStyle(element).display === "contents" ||
                element.getClientRects().length > 0);
            for (const heading of root.querySelectorAll<HTMLElement>(
              "h1,h2,h3,h4,h5,h6,[role=heading]",
            )) {
              if (!shown(heading)) continue;
              const walker = document.createTreeWalker(
                heading,
                NodeFilter.SHOW_TEXT,
              );
              const words: number[] = [];
              const codes: (Element | null)[] = [];
              const range = document.createRange();
              for (
                let node = walker.nextNode();
                node;
                node = walker.nextNode()
              ) {
                const text = node as Text;
                const pattern = /\S+/g;
                for (
                  let match = pattern.exec(text.data);
                  match;
                  match = pattern.exec(text.data)
                ) {
                  range.setStart(text, match.index);
                  range.setEnd(text, match.index + match[0].length);
                  const rect = range.getClientRects()[0];
                  if (rect) {
                    words.push(Math.round(rect.top));
                    codes.push(text.parentElement?.closest("code,kbd,samp") ?? null);
                  }
                }
              }
              if (words.length < 2) continue;
              count++;
              const lines = new Map<number, number>();
              for (const top of words) {
                const key =
                  [...lines.keys()].find(
                    (existing) => Math.abs(existing - top) <= 3,
                  ) ?? top;
                lines.set(key, (lines.get(key) ?? 0) + 1);
              }
              if (lines.size < 2) continue;
              const lastTop = Math.max(...lines.keys());
              const lastCount = lines.get(lastTop) ?? 0;
              // An identifier set as code is a unit of its own, so it can hold the last line alone.
              const code = codes[words.findIndex((top) => Math.abs(top - lastTop) <= 3)];
              const wholeCode = !!code && codes.every((other, index) => other !== code || Math.abs(words[index]! - lastTop) <= 3);
              if (lastCount < 2 && !wholeCode) {
                items.push({
                  message: `last line of a ${lines.size}-line heading holds ${lastCount} word < 2`,
                  element: heading.tagName.toLowerCase(),
                });
              }
            }
            return { items, count };
          });
          seen += out.count;
          return out.items.map((item) => ({
            ...item,
            message: width ? `${item.message} at ${width}px` : item.message,
          }));
        },
      );
      if (findings.length > 0) return { status: "fail", findings };
      return seen === 0
        ? {
            status: "not-applicable",
            reason: "No multi-word heading in scope.",
          }
        : { status: "pass" };
    },
  },
  {
    id: "UI-027",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The fixed control stands in for a link with a span carrying an underline, which is itself an underlined element that is not an a[href], so a faithful probe flags both stages.",
    },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const shown = (element: Element) =>
          getComputedStyle(element).visibility !== "hidden" &&
          (getComputedStyle(element).display === "contents" ||
            element.getClientRects().length > 0);
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          if (element.closest("script, style, svg")) continue;
          if (!shown(element)) continue;
          const style = getComputedStyle(element);
          // text-decoration-line is not inherited, so the element that declares an underline is the one that reports it,
          // even when its text sits inside a child (<span style="text-decoration:underline"><b>text</b></span>).
          const hasOwnText = (element.textContent ?? "").trim() !== "";
          const underlined = style.textDecorationLine.includes("underline");
          if (underlined && hasOwnText) {
            seen++;
            const allowed = element.matches("a[href], abbr[title], ins");
            if (!allowed) {
              findings.push({
                message: `text-decoration-line "${style.textDecorationLine}" on non-link <${element.tagName.toLowerCase()}>`,
                element: element.tagName.toLowerCase(),
              });
            }
          }
          if (element.matches("a[href]")) {
            const parent = element.parentElement;
            // Running text means the link sits among at least two words of sentence text, not a separator or a label.
            const surroundingWords = [...(parent?.childNodes ?? [])]
              .filter((child) => child.nodeType === Node.TEXT_NODE)
              .flatMap((child) => (child as Text).data.split(/\s+/))
              .filter((token) => /\p{L}/u.test(token)).length;
            const background = style.backgroundColor;
            const looksLikeButton =
              style.display !== "inline" ||
              (background !== "rgba(0, 0, 0, 0)" &&
                background !== "transparent");
            if (
              parent &&
              surroundingWords >= 2 &&
              !looksLikeButton &&
              parent.matches("p, li, dd, blockquote, td, div, span")
            ) {
              seen++;
              // A bottom border drawn under the link is an underline too.
              const bordered =
                parseFloat(style.borderBottomWidth) > 0 &&
                style.borderBottomStyle !== "none";
              if (!underlined && !bordered) {
                findings.push({
                  message: `inline link in running text has text-decoration-line "${style.textDecorationLine}" and no bottom border, so nothing marks it as a link`,
                  element: "a",
                });
              }
            }
          }
        }
        return { findings, seen };
      });
      if (out.seen === 0 && out.findings.length === 0) {
        return {
          status: "not-applicable",
          reason: "No underlined text or inline link in scope.",
        };
      }
      return result(out.findings);
    },
  },
  {
    id: "UI-030",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          const parent = text.parentElement;
          if (!parent || !text.data.trim()) continue;
          if (
            parent.closest(
              "code, pre, kbd, samp, script, style, noscript, textarea, svg",
            )
          )
            continue;
          // Rendered text: no display:none ancestor and not visibility:hidden (display:contents has no box of its own).
          const parentStyle = getComputedStyle(parent);
          if (
            parentStyle.visibility === "hidden" ||
            (parentStyle.display !== "contents" &&
              parent.getClientRects().length === 0)
          )
            continue;
          seen++;
          const match = /["']|\s--\s|\.\.\./.exec(text.data);
          if (match) {
            findings.push({
              message: `straight punctuation ${JSON.stringify(match[0])} in "${text.data.trim().slice(0, 50)}"`,
              element: parent.tagName.toLowerCase(),
            });
          }
        }
        // A "--" that opens or closes a text node still counts: it sits next to a boundary, not a space.
        return { findings, seen };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No visible prose text in scope.",
        };
      return result(out.findings);
    },
  },
  {
    id: "UI-274",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await measureWords(scope, "label");
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No ordinary text in a label or control in scope.",
        };
      return result(out.findings);
    },
  },
  {
    id: "UI-275",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await measureWords(scope, "prose");
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No block of running text in scope.",
        };
      return result(out.findings);
    },
  },
  {
    id: "UI-279",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let seen = 0;
      const findings = await atWidths(
        page,
        mode,
        [320, 1280],
        async (width) => {
          const outcome = await scope.evaluate(async (root) => {
            await document.fonts.ready;
            const closing = /[,.;:)\]}"'”’»›]+/g;
            const problems: { message: string; element: string }[] = [];
            let blocks = 0;
            // The block a text node lays out in: the nearest ancestor that is not inline.
            const blockOf = (node: Node) => {
              for (
                let element = node.parentElement;
                element;
                element = element.parentElement
              ) {
                if (!/^(inline|contents)/.test(getComputedStyle(element).display))
                  return element;
              }
              return document.documentElement;
            };
            type Piece = { node: Text | null; start: number };
            const pieces = new Map<Element, { flat: string; pieces: Piece[] }>();
            const walker = document.createTreeWalker(
              root,
              NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
            );
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const isText = node.nodeType === Node.TEXT_NODE;
              const parent = isText
                ? (node as Text).parentElement
                : (node as Element);
              if (!parent || parent.closest("script, style, noscript, template"))
                continue;
              if (!isText && !(node as Element).matches("br")) continue;
              const block = blockOf(node);
              const entry = pieces.get(block) ?? { flat: "", pieces: [] };
              pieces.set(block, entry);
              // A <br> is the author's own line break, the same as a newline in preformatted text.
              const text = isText ? (node as Text).data : "\n";
              entry.pieces.push({
                node: isText ? (node as Text) : null,
                start: entry.flat.length,
              });
              entry.flat += text;
            }
            const preserved = (node: Text | null) =>
              node === null ||
              /^(pre|break-spaces)/.test(
                getComputedStyle(node.parentElement!).whiteSpace,
              );
            for (const [block, entry] of pieces) {
              if (entry.flat.trim() === "") continue;
              const { flat } = entry;
              const locate = (offset: number) => {
                for (let index = entry.pieces.length - 1; index >= 0; index -= 1) {
                  const piece = entry.pieces[index]!;
                  if (offset >= piece.start)
                    return { piece, offset: offset - piece.start };
                }
                return null;
              };
              const rectOf = (offset: number) => {
                const at = locate(offset);
                if (!at?.piece.node) return null;
                if (at.offset >= at.piece.node.data.length) return null;
                const range = document.createRange();
                range.setStart(at.piece.node, at.offset);
                range.setEnd(at.piece.node, at.offset + 1);
                return range.getClientRects()[0] ?? null;
              };
              const middle = (rect: DOMRect) => rect.top + rect.height / 2;
              const sameLine = (a: DOMRect, b: DOMRect) =>
                Math.abs(middle(a) - middle(b)) <
                Math.min(a.height, b.height) / 2;
              let counted = false;
              for (const match of flat.matchAll(closing)) {
                const runStart = match.index;
                const runEnd = runStart + match[0].length - 1;
                // The previous character a person can see, and whether the source broke a line on the way to this run.
                let before = runStart - 1;
                let sourceBreak = false;
                for (; before >= 0 && /\s/.test(flat[before]!); before -= 1) {
                  if (
                    flat[before] === "\n" &&
                    preserved(locate(before)?.piece.node ?? null)
                  )
                    sourceBreak = true;
                }
                if (before < 0) continue;
                let after = runEnd + 1;
                while (after < flat.length && /\s/.test(flat[after]!)) after += 1;
                const rects = [...Array(runEnd - runStart + 1).keys()].map(
                  (index) => rectOf(runStart + index),
                );
                const last = rects[rects.length - 1];
                if (!last || rects.some((rect) => !rect)) continue;
                if (!counted) {
                  blocks += 1;
                  counted = true;
                }
                // A closing quote can end one line and the comma after it start the next, so take the part of the run on its last line.
                let lineStart = rects.length - 1;
                while (
                  lineStart > 0 &&
                  sameLine(rects[lineStart - 1]!, last)
                )
                  lineStart -= 1;
                const first = rects[lineStart]!;
                const previous =
                  lineStart > 0 ? rects[lineStart - 1]! : rectOf(before);
                if (!previous) continue;
                // The part must start a line: the visible character before it is on an earlier one, and the source did not put it there.
                if (lineStart === 0 && sourceBreak) continue;
                if (sameLine(previous, first) || middle(previous) > middle(first))
                  continue;
                if (after < flat.length) {
                  const next = rectOf(after);
                  // Text after the run on the same line means the punctuation is not alone.
                  if (!next || sameLine(next, last)) continue;
                }
                const wordEnd = lineStart > 0 ? runStart + lineStart - 1 : before;
                const word = flat
                  .slice(Math.max(0, wordEnd - 20), wordEnd + 1)
                  .trim();
                problems.push({
                  message: `"${match[0].slice(lineStart)}" sits alone on a line, wrapped off the end of "…${word}"`,
                  element: `${block.tagName.toLowerCase()}${block.getAttribute("class") ? `.${String(block.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`,
                });
              }
              if (!counted) blocks += 1;
            }
            return { blocks, problems };
          });
          seen = Math.max(seen, outcome.blocks);
          return outcome.problems.map((problem) => ({
            ...problem,
            message: `${problem.message}${width === null ? "" : ` at ${width}px`}`,
          }));
        },
      );
      if (seen === 0)
        return {
          status: "not-applicable",
          reason: "No visible text in scope.",
        };
      return result(findings);
    },
  },
];
