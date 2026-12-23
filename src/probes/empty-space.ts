import type { Locator } from "playwright";
import type { Finding } from "./types";

type Outcome = { measured: number; findings: Finding[] };

/**
 * Measures blank space inside visible cards. `centered` compares the space above and below an empty message (UI-302).
 * `stretched` finds a card that ends far below its own content because a neighbour in its row is taller (UI-303).
 */
export async function inspectEmptySpace(scope: Locator, kind: "centered" | "stretched"): Promise<Outcome> {
  return await scope.evaluate((root, kind) => {
    type Box = { left: number; right: number; top: number; bottom: number };
    const findings: { message: string; element: string }[] = [];
    let measured = 0;
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!canvas) return { measured, findings };
    const inked = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return canvas.getImageData(0, 0, 1, 1).data[3]! > 0;
    };
    const visible = (element: Element) =>
      element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const name = (element: Element) => {
      const classes = (element.getAttribute("class") ?? "").trim();
      return element.localName + (classes ? `.${classes.split(/\s+/).join(".")}` : "");
    };
    const sides = ["Top", "Right", "Bottom", "Left"] as const;
    const painted = (element: Element) => {
      const style = getComputedStyle(element);
      return inked(style.backgroundColor) || style.backgroundImage !== "none" || sides.some((side) =>
        parseFloat(style[`border${side}Width`]) > 0 && !["none", "hidden"].includes(style[`border${side}Style`]) &&
        inked(style[`border${side}Color`]));
    };
    /** A box a person can see all the way round: four borders, a shadow, or a fill unlike what is behind it. */
    const isCard = (element: Element) => {
      if (!(element instanceof HTMLElement) || element === document.body || !visible(element)) return false;
      const style = getComputedStyle(element);
      if (/^(inline|contents)$/.test(style.display) || element.matches("button,a,input,select,textarea,label,table,tr,td,th"))
        return false;
      if (style.boxShadow !== "none") return true;
      if (sides.every((side) => parseFloat(style[`border${side}Width`]) > 0 && inked(style[`border${side}Color`]))) return true;
      if (!inked(style.backgroundColor)) return false;
      let behind = element.parentElement;
      while (behind && !inked(getComputedStyle(behind).backgroundColor)) behind = behind.parentElement;
      return !behind || getComputedStyle(behind).backgroundColor !== style.backgroundColor;
    };
    const solid = (element: Element) =>
      element.matches("svg,img,video,canvas,iframe,object,input,select,textarea,button,meter,progress,hr") || painted(element);
    /** Everything drawn inside an element: words, media, controls and painted boxes. */
    const drawn = (container: Element, skip: Element[] = []): Box[] => {
      const boxes: Box[] = [];
      const add = (rect: DOMRect) => { if (rect.width > 1 && rect.height > 1) boxes.push(rect); };
      const walk = (element: Element) => {
        for (const node of element.childNodes) {
          if (node instanceof Text) {
            if (!node.data.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) add(rect);
          } else if (node instanceof Element && !skip.includes(node) && !node.matches("script,style,template")) {
            if (getComputedStyle(node).display !== "contents" && !visible(node)) continue;
            if (solid(node))
              add(node.getBoundingClientRect());
            if (!node.matches("svg,video,canvas,iframe,object,select,textarea")) walk(node);
          }
        }
      };
      walk(container);
      return boxes;
    };
    const union = (boxes: Box[]): Box | null => boxes.length ? {
      left: Math.min(...boxes.map((box) => box.left)), right: Math.max(...boxes.map((box) => box.right)),
      top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)),
    } : null;

    if (kind === "centered") {
      const message = /^(?:no (?!longer\b)[\w ’'-]{2,60}|nothing (?:here|to show|yet|found)\b.*|[\w ’'-]{2,45} is empty)[.!]?$/i;
      for (const notice of root.querySelectorAll<HTMLElement>("p,h1,h2,h3,h4,h5,h6,[role=status],[role=heading]")) {
        const text = notice.innerText.trim();
        if (!visible(notice) || !message.test(text)) continue;
        let card: Element | null = notice.parentElement;
        while (card && root.contains(card) && !isCard(card)) card = card.parentElement;
        if (!card || !root.contains(card)) continue;
        const frame = card.getBoundingClientRect();
        const middle = (frame.left + frame.right) / 2;
        // A filled band or a rule across the card marks off its header, whatever the header's words align to.
        const banded = (element: Element) => [element, ...element.querySelectorAll("*")].some((part) =>
          visible(part) && (part.localName === "hr" || painted(part)) && part.getBoundingClientRect().width >= frame.width * 0.8);
        const centered = (box: Box | null) => !!box && Math.abs((box.left + box.right) / 2 - middle) <= 4;
        // Take the largest group around the message that is still centered as a whole: its icon, words and actions.
        let block: Element = notice;
        if (!centered(union(drawn(block)))) continue;
        while (block.parentElement && block.parentElement !== card) {
          const parent: Element = block.parentElement;
          const others = drawn(parent, [block]);
          const mine = union(drawn(block))!;
          // A heading that starts at the card's edge belongs to the card, even when it is wide enough to look centered.
          const starts = others.some((box) => box.bottom <= mine.top && box.left - frame.left < 48 && frame.right - box.right > 48);
          if (starts || [...parent.children].some((child) => child !== block && banded(child)) || !centered(union(drawn(parent)))) break;
          block = parent;
        }
        // An icon, a heading or an action can also sit beside the message, directly in the card.
        const boxesOf = (element: Element): Box[] =>
          getComputedStyle(element).display === "contents" ? drawn(element) : !visible(element) ? [] : solid(element) ? [element.getBoundingClientRect(), ...drawn(element)] : drawn(element);
        const members = [block];
        const siblings = [...block.parentElement!.children].filter((sibling) => sibling === block || boxesOf(sibling).length);
        const place = siblings.indexOf(block);
        const after = siblings.slice(place + 1);
        while (after.length && !centered(union(after.flatMap(boxesOf)))) after.pop();
        members.push(...after);
        for (const sibling of siblings.slice(0, place).reverse()) {
          const box = union(boxesOf(sibling))!;
          if (banded(sibling) || !centered(box) || union(members.flatMap(boxesOf))!.top - box.bottom > 24) break;
          members.unshift(sibling);
        }
        const area = union(members.flatMap(boxesOf))!;
        const others = drawn(card, members);
        if (others.some((box) => box.bottom > area.top + 1)) continue;
        measured++;
        const above = area.top - Math.max(frame.top, ...others.map((box) => box.bottom));
        const below = frame.bottom - area.bottom;
        const [small, large] = [Math.min(above, below), Math.max(above, below)];
        if (large - small > 16 && large > small * 1.5)
          findings.push({ element: name(card), message: `“${text.slice(0, 40)}” has ${Math.round(above)}px above it and ${Math.round(below)}px below it in its card` });
      }
      return { measured, findings };
    }

    for (const parent of [root, ...root.querySelectorAll("*")]) {
      const cards = [...parent.children].filter((child) =>
        isCard(child) && !["absolute", "fixed"].includes(getComputedStyle(child).position));
      if (cards.length < 2) continue;
      const rects = new Map(cards.map((card) => [card, card.getBoundingClientRect()]));
      const ends = new Map(cards.map((card) => [card, union(drawn(card))?.bottom]));
      for (const card of cards) {
        const box = rects.get(card)!;
        const end = ends.get(card);
        // A list, a board column or a scrolling panel is a container waiting for items, so its spare room has a use.
        const overflow = getComputedStyle(card).overflowY;
        if (end === undefined || /auto|scroll/.test(overflow) || card.querySelector("ul,ol,[role=list],[role=listbox],[draggable=true]"))
          continue;
        const peers = cards.filter((other) => {
          const rect = rects.get(other)!;
          return other !== card && Math.abs(rect.top - box.top) <= 1 &&
            Math.max(rect.width, box.width) <= 1.5 * Math.min(rect.width, box.width);
        });
        if (!peers.length) continue;
        measured++;
        const level = peers.filter((peer) => Math.abs(rects.get(peer)!.bottom - box.bottom) <= 1);
        if (!level.length) continue;
        const blank = box.bottom - end;
        const fullest = Math.min(...level.map((peer) => rects.get(peer)!.bottom - (ends.get(peer) ?? -Infinity)));
        if (blank >= 96 && blank - fullest >= 72)
          findings.push({ element: name(card), message: `${Math.round(blank)}px blank below the content of a ${Math.round(box.height)}px card, stretched to match a neighbour with ${Math.round(fullest)}px` });
      }
    }
    return { measured, findings };
  }, kind);
}
