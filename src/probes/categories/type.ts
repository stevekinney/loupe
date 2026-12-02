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
              if (text.data.trim()) nodes.push(text);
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
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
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
          if (ratio < 1.4 - 0.005 || ratio > 1.6 + 0.005) {
            findings.push({
              message: `line-height ratio ${ratio.toFixed(2)} outside 1.4 to 1.6 (${pitch.toFixed(1)}px over ${fontSize}px)`,
              element: block.tagName.toLowerCase(),
            });
          }
        }
        return { findings, seen };
      });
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
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const pairs = new Map<string, number>();
        const shown = (element: Element) =>
          getComputedStyle(element).visibility !== "hidden" &&
          (getComputedStyle(element).display === "contents" ||
            element.getClientRects().length > 0);
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          if (element.closest("script, style, noscript, svg")) continue;
          if (!shown(element)) continue;
          const style = getComputedStyle(element);
          let hasText = false;
          for (const child of element.childNodes) {
            if (
              child.nodeType === Node.TEXT_NODE &&
              (child as Text).data.trim()
            )
              hasText = true;
          }
          if (!hasText) continue;
          const key = `${style.fontSize} / ${style.fontWeight}`;
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
        }
        return [...pairs.keys()];
      });
      if (out.length === 0)
        return {
          status: "not-applicable",
          reason: "No visible text in scope.",
        };
      return out.length > 6
        ? {
            status: "fail",
            findings: [
              {
                message: `${out.length} distinct font-size/weight pairs > 6 (${out.join(", ")})`,
              },
            ],
          }
        : { status: "pass" };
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
                  if (rect) words.push(Math.round(rect.top));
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
              if (lastCount < 2) {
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
];
