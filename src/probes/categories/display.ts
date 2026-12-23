import { choiceGeometry } from "../choice-geometry";
import type { Finding, Probe, ProbeResult } from "../types";
import { waitForQuietDom } from "../../verify/page-ready";
import { rememberScroll, resizeAndFinish } from "../page-state";
import {
  installOpenCheck,
  type OpenCheckWindow,
  removeOpenCheck,
} from "../open-layers";
import {
  installPagerCheck,
  type PagerCheck,
  removePagerCheck,
  type ScrollbarCheck,
} from "../pager";

const done = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const nextFrames = (page: import("playwright").Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

/** Where a control sits and, when no scrolling brings it fully into view, the box that cuts it off. */
type Reach = {
  name: string;
  top: number;
  bottom: number;
  cut: null | {
    box: Element;
    label: string;
    from: number;
    to: number;
    why: string;
  };
};

type ShortWindow = {
  remember(): number;
  compare(): number;
  confirm(): { message: string; element: string }[];
};

/**
 * Runs in the page. Works out, without scrolling anything, whether a person can bring each control fully into view:
 * it walks out from the control through the boxes that hold it and keeps the range of positions the control can take.
 * A box that scrolls widens the range by what is left to scroll; every box then cuts the range to what it shows.
 * `overflow: hidden` counts as a box that can't scroll, because it gives people no way to do it.
 */
function installShortWindow(root: Element): ShortWindow {
  const controls =
    "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=textbox], [contenteditable=true], [contenteditable='']";
  // An open dialog is measured by UI-105, and a menu is placed again by a script each time it opens.
  const layers =
    "dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], [popover]";
  const page = document.scrollingElement ?? document.documentElement;
  let styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => {
    let style = styles.get(element);
    if (!style) styles.set(element, (style = getComputedStyle(element)));
    return style;
  };
  const describe = (element: Element) =>
    `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.getAttribute("class") ? `.${element.getAttribute("class")!.trim().split(/\s+/).join(".")}` : ""}`;
  const nameOf = (control: Element) =>
    (
      control.getAttribute("aria-label") ||
      (control as HTMLInputElement).labels?.[0]?.textContent ||
      control.textContent?.trim() ||
      control.getAttribute("placeholder") ||
      control.getAttribute("title") ||
      (control as HTMLInputElement).value ||
      control.tagName.toLowerCase()
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
  /** The element whose overflow the browser applies to the window instead of to the element's own box. */
  const windowOwner = () => {
    const html = styleOf(document.documentElement);
    return html.overflowX === "visible" && html.overflowY === "visible"
      ? document.body
      : document.documentElement;
  };
  /** The height in pixels that a control has to keep to be found and pressed. */
  const usable = 48;
  const holdsFixed = (style: CSSStyleDeclaration) =>
    style.transform !== "none" ||
    style.translate !== "none" ||
    style.rotate !== "none" ||
    style.scale !== "none" ||
    style.perspective !== "none" ||
    style.filter !== "none" ||
    (style.backdropFilter ?? "none") !== "none" ||
    /transform|perspective|filter/.test(style.willChange) ||
    /paint|layout|strict|content/.test(style.contain);

  /**
   * Null when the control is not on show at all: hidden, disabled, or parked off to the side. With `whole` all of it has
   * to fit. Otherwise a control taller than a button, such as a picture that is a link, needs only a button's height of
   * itself in view, since it still works when the rest is cropped.
   */
  const reachOf = (control: Element, whole: boolean): Reach | null => {
    if (
      !control.isConnected ||
      !(control as HTMLElement).checkVisibility({
        visibilityProperty: true,
        opacityProperty: true,
      }) ||
      control.matches(":disabled, [aria-disabled=true]") ||
      control.closest(`[inert], [aria-hidden=true], ${layers}`)
    )
      return null;
    const rect = control.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return null;
    const owner = windowOwner();
    const middle = (rect.left + rect.right) / 2;
    let low = rect.top;
    let high = rect.top;
    let needed = whole ? rect.height : Math.min(rect.height, usable);
    let scrollsSideways = false;
    let position = "static";
    let cut: Reach["cut"] = null;
    /** Narrows the range to the box; the first box the control can't be fitted into is the one to report. */
    const fit = (
      box: Element,
      label: string,
      top: number,
      height: number,
      why: string,
      canScroll: boolean,
    ) => {
      // A control taller than the box that scrolls it can still be read and used a part at a time.
      if (canScroll && needed > height && height >= 24) needed = height;
      const nextLow = Math.max(low, top - (rect.height - needed) - 1);
      const nextHigh = Math.min(high, top + height - needed + 1);
      if (nextLow > nextHigh && !cut)
        cut = { box, label, from: top, to: top + height, why };
      low = nextLow;
      high = nextHigh;
    };
    for (
      let element: Element | null = control;
      element && element !== document.documentElement;
      element = element.parentElement
    ) {
      const style = styleOf(element);
      // The clip patterns that hide a label or a skip link from sight and leave it to a screen reader.
      if (
        style.position === "absolute" &&
        (/^rect\(/.test(style.clip) || /^inset\((50|100)%/.test(style.clipPath))
      )
        return null;
      if (element !== control) {
        const holds =
          position === "fixed"
            ? holdsFixed(style)
            : position === "absolute"
              ? style.position !== "static" || holdsFixed(style)
              : true;
        if (!holds) continue;
        if (element !== owner && !/^(inline|contents)$/.test(style.display)) {
          const box = element.getBoundingClientRect();
          if (style.overflowX === "auto" || style.overflowX === "scroll")
            scrollsSideways ||= element.scrollWidth > element.clientWidth;
          else if (
            style.overflowX !== "visible" &&
            !scrollsSideways &&
            (middle < box.left || middle > box.right)
          )
            return null;
          if (style.overflowY !== "visible") {
            const scrolls = /auto|scroll/.test(style.overflowY);
            // A transform changes the size a box is drawn at, and the control's, but not the client and scroll sizes.
            // A difference below a hundredth is only the layout height's rounding.
            const laidOut =
              element instanceof HTMLElement ? element.offsetHeight : 0;
            const drawn = laidOut > 0 ? box.height / laidOut : 1;
            const scale = Math.abs(drawn - 1) < 0.01 ? 1 : drawn;
            if (scrolls) {
              const range = Math.max(
                0,
                element.scrollHeight - element.clientHeight,
              );
              // A list that grows upwards counts its scroll offset from zero down.
              const reversed =
                element.scrollTop < 0 ||
                (/flex/.test(style.display) &&
                  style.flexDirection === "column-reverse");
              const scrolled = reversed
                ? range + element.scrollTop
                : element.scrollTop;
              low -= (range - scrolled) * scale;
              high += scrolled * scale;
            }
            fit(
              element,
              describe(element),
              box.top + element.clientTop * scale,
              element.clientHeight * scale,
              scrolls
                ? "which can't scroll far enough to show it"
                : `which can't scroll (overflow: ${style.overflowY})`,
              scrolls,
            );
          }
        }
      }
      if (element === control || position !== "fixed" || holdsFixed(style))
        position = style.position;
    }
    const fixed = position === "fixed";
    const windowStyle = styleOf(owner);
    const locked = /hidden|clip/.test(windowStyle.overflowY);
    if (!fixed && !locked) {
      const range = Math.max(0, page.scrollHeight - innerHeight);
      low -= range - page.scrollTop;
      high += page.scrollTop;
    }
    if (
      !scrollsSideways &&
      (middle < 0 ||
        (middle > innerWidth &&
          (fixed || /hidden|clip/.test(windowStyle.overflowX))))
    )
      return null;
    fit(
      page,
      "the window",
      0,
      innerHeight,
      fixed
        ? "and it is fixed there, so scrolling doesn't move it"
        : locked
          ? `and the page can't scroll (overflow: ${windowStyle.overflowY} on ${describe(owner)})`
          : "and the page can't scroll far enough to show it",
      !fixed && !locked,
    );
    return { name: nameOf(control), top: rect.top, bottom: rect.bottom, cut };
  };

  const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
  /** The page behind an open modal or a full-screen drawer waits for it to close, so it owes nobody a scroll. */
  const isCovered = (control: Element, box: Element) => {
    if (document.querySelector("[data-scroll-locked]")) return true;
    const shown = (element: Element) => isOpen?.(element) ?? false;
    if (
      [...document.querySelectorAll("dialog:modal, [aria-modal=true]")].some(
        (modal) => shown(modal) && !modal.contains(control),
      )
    )
      return true;
    if (
      box === page &&
      [
        ...document.querySelectorAll(
          "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [popover]:popover-open",
        ),
      ].some((layer) => shown(layer) && !layer.contains(control))
    )
      return true;
    const area =
      box === page
        ? new DOMRect(0, 0, innerWidth, innerHeight)
        : box.getBoundingClientRect();
    let covered = 0;
    for (const x of [0.2, 0.5, 0.8])
      for (const y of [0.2, 0.5, 0.8]) {
        let hit = document.elementFromPoint(
          area.left + area.width * x,
          area.top + area.height * y,
        );
        while (hit && styleOf(hit).position !== "fixed")
          hit = hit.parentElement;
        if (hit && !hit.contains(control) && !hit.contains(box)) covered += 1;
      }
    return covered >= 5;
  };
  const { __loupePager: isPager, __loupeScrollbar: hasOwnScrollbar } =
    window as Window & {
      __loupePager?: PagerCheck;
      __loupeScrollbar?: ScrollbarCheck;
    };
  /**
   * Whether a closed disclosure opens this box in full, as "Show more" does under a preview. The button says so itself:
   * it controls the box, or something in it. A button that says nothing counts only right under a box that was cropped
   * at the ordinary height already. A link to more content opens nothing here, whatever it is called.
   */
  const hasOpener = (box: Element) => {
    const buttons = [
      ...(box.parentElement ?? box).querySelectorAll("button, [role=button]"),
    ];
    const under = box.nextElementSibling;
    const isUnder = (button: Element) =>
      under === button ||
      (under?.children.length === 1 && under.firstElementChild === button);
    const opens = buttons.some((button) => {
      if (button.getAttribute("aria-expanded") !== "false") return false;
      const targets = (button.getAttribute("aria-controls") ?? "")
        .split(/\s+/)
        .map((id) => (id ? document.getElementById(id) : null))
        .filter((target) => target !== null);
      return targets.length === 0
        ? isUnder(button)
        : targets.some(
            (target) => target === box || target.parentElement === box,
          );
    });
    const outside = buttons.filter((button) => !box.contains(button));
    return (
      opens ||
      (cropped.has(box) && outside.length === 1 && isUnder(outside[0]!))
    );
  };
  /** A box that people move without a scrollbar, or that opens in full: a carousel, a map, a preview with Show more. */
  const movedAnotherWay = (box: Element) => {
    if (box === page) return false;
    const style = styleOf(box);
    if (style.scrollSnapType !== "none") return true;
    if (/grab|move|all-scroll/.test(style.cursor)) return true;
    if (style.touchAction === "none") return true;
    if (box.closest("[aria-roledescription], [role=application]")) return true;
    if (hasOwnScrollbar?.(box)) return true;
    if (box instanceof HTMLElement && isPager?.(box, true)) return true;
    return hasOpener(box);
  };

  let current = new Map<Element, Reach>();
  let tall = new Map<Element, Reach>();
  let heights = new Map<Element, number>();
  /** The boxes that already hide some of their content at the ordinary height. */
  let cropped = new Set<Element>();
  let lost = new Map<Element, Reach>();
  let size = "";
  const measure = (whole: boolean) => {
    styles = new Map();
    current = new Map();
    for (const control of root.querySelectorAll(controls)) {
      const reach = reachOf(control, whole);
      if (reach) current.set(control, reach);
    }
  };
  return {
    /** Keeps what is within reach at the ordinary height, and returns how many controls that is. */
    remember() {
      measure(true);
      tall = new Map([...current].filter(([, reach]) => !reach.cut));
      heights = new Map();
      cropped = new Set();
      for (const control of tall.keys())
        for (
          let element = control.parentElement;
          element && !heights.has(element);
          element = element.parentElement
        ) {
          heights.set(element, element.clientHeight);
          if (element.scrollHeight > element.clientHeight + 1)
            cropped.add(element);
        }
      return tall.size;
    },
    compare() {
      measure(false);
      size = `${innerWidth}x${innerHeight}`;
      lost = new Map();
      for (const [control, reach] of current) {
        if (!reach.cut || !tall.has(control)) continue;
        const { box } = reach.cut;
        // A box that kept its height did not lose the control to the short window: a ticker or a slideshow moved on.
        if (box !== page && box.clientHeight >= (heights.get(box) ?? Infinity))
          continue;
        if (movedAnotherWay(box) || isCovered(control, box)) continue;
        lost.set(control, reach);
      }
      return lost.size;
    },
    /** Back at the ordinary height, only a control that is within reach again was lost to the short window. */
    confirm() {
      measure(true);
      const boxes = new Map<Element, Reach[]>();
      for (const [control, reach] of lost) {
        const again = current.get(control);
        if (!again || again.cut) continue;
        const list = boxes.get(reach.cut!.box) ?? [];
        list.push(reach);
        boxes.set(reach.cut!.box, list);
      }
      return [...boxes.values()].map((list) => {
        const [first] = list;
        const { label, from, to, why } = first!.cut!;
        const others = list.slice(1, 4).map((reach) => `"${reach.name}"`);
        const more = list.length - 1 - others.length;
        return {
          message: `at ${size}, "${first!.name}" sits at ${Math.round(first!.top)} to ${Math.round(first!.bottom)}px but ${label} shows only ${Math.round(from)} to ${Math.round(to)}px, ${why}${others.length ? `; it also cuts off ${others.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : ""}`,
          element: label === "the window" ? "html" : label,
        };
      });
    },
  };
}

/** 1280x800 at 200% zoom, and a phone on its side. */
const shortWindows = [
  { width: 640, height: 400 },
  { width: 844, height: 390 },
];
const ordinaryHeight = 900;
/** Long enough for a page that lays itself out from a debounced resize handler. */
const RESIZE_HANDLER_MILLISECONDS = 400;

const shortWindow: Probe = {
  id: "UI-298",
  tier: "dom",
  calibration: {
    representable: false,
    reason:
      "The rule compares what can be reached at an ordinary window height and at a short one; the specimen draws the short window in miniature.",
  },
  async run({ page, scope }) {
    const original = page.viewportSize();
    if (!original)
      return {
        status: "not-verified",
        reason: "No viewport size to restore after the short windows",
      };
    const restoreScroll = await rememberScroll(page);
    await page.evaluate(installPagerCheck);
    await page.evaluate(installOpenCheck);
    const recorder = await scope.evaluateHandle(installShortWindow);
    const findings: Finding[] = [];
    let seen = 0;
    try {
      for (const size of shortWindows) {
        // Same width both times, so the height is the only thing that changed.
        const ordinary = { width: size.width, height: ordinaryHeight };
        await resizeAndFinish(page, ordinary);
        seen += await recorder.evaluate((window) => window.remember());
        await resizeAndFinish(page, size);
        if ((await recorder.evaluate((window) => window.compare())) === 0)
          continue;
        // Give a page that answers a resize late the time to do it, then look again.
        await resizeAndFinish(page, size, RESIZE_HANDLER_MILLISECONDS);
        if ((await recorder.evaluate((window) => window.compare())) === 0)
          continue;
        await resizeAndFinish(page, ordinary, RESIZE_HANDLER_MILLISECONDS);
        findings.push(
          ...(await recorder.evaluate((window) => window.confirm())),
        );
      }
    } finally {
      await resizeAndFinish(page, original);
      await restoreScroll();
      await recorder.dispose();
      await page.evaluate(removePagerCheck);
      await page.evaluate(removeOpenCheck);
    }
    if (seen === 0)
      return {
        status: "not-applicable",
        reason:
          "No control in scope is within reach at an ordinary window height.",
      };
    return done(findings);
  },
};

export const probes: Probe[] = [
  {
    id: "UI-214",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen header is a plain div with no header, nav or toolbar semantics inside a fixed-width mock, and its 200% zoom is simulated by font size, so the 640x800 relayout of a real page cannot be exercised.",
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 640x800 relayout",
        };
      await page.setViewportSize({ width: 640, height: 800 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const bars = Array.from(
            root.querySelectorAll<HTMLElement>(
              'header, nav, [role="banner"], [role="navigation"], [role="toolbar"], [role="menubar"]',
            ),
          ).filter(
            (bar) =>
              bar.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
              !(bar.offsetWidth <= 1 && bar.offsetHeight <= 1 && getComputedStyle(bar).overflow === "hidden") &&
              (bar.textContent ?? "").trim().length > 0,
          );
          const declaredHeight = (element: HTMLElement) => {
            let declared = element.style.height;
            const visit = (rules: CSSRuleList) => {
              for (const rule of Array.from(rules)) {
                if (rule instanceof CSSStyleRule) {
                  try {
                    if (element.matches(rule.selectorText) && rule.style.height) declared = rule.style.height;
                  } catch { /* An invalid selector cannot match. */ }
                } else if (rule instanceof CSSMediaRule ? matchMedia(rule.conditionText).matches : "cssRules" in rule) {
                  visit((rule as CSSGroupingRule).cssRules);
                }
              }
            };
            for (const sheet of Array.from(document.styleSheets)) {
              try { visit(sheet.cssRules); } catch { /* Cross-origin rules are unavailable. */ }
            }
            return element.style.height || declared;
          };
          const findings: { message: string; element: string }[] = [];
          // Both the bar and nested scrollports can inherit a transform.
          // Text and controls already report their painted coordinates.
          const clientBounds = (element: HTMLElement, rect = element.getBoundingClientRect()) => {
            const scaleX = element.offsetWidth ? rect.width / element.offsetWidth : 1;
            const scaleY = element.offsetHeight ? rect.height / element.offsetHeight : 1;
            const left = rect.left + element.clientLeft * scaleX;
            const top = rect.top + element.clientTop * scaleY;
            return { left, top, right: left + element.clientWidth * scaleX, bottom: top + element.clientHeight * scaleY };
          };
          for (const bar of bars) {
            const name = `${bar.tagName.toLowerCase()}${bar.id ? `#${bar.id}` : ""}`;
            const rect = bar.getBoundingClientRect();
            const style = getComputedStyle(bar);
            // Scrolling on one axis does not make content clipped on the other axis reachable.
            const scrollsX = /auto|scroll/.test(style.overflowX);
            const scrollsY = /auto|scroll/.test(style.overflowY);
            const fixedScrollY = scrollsY && /^[\d.]+px$/.test(declaredHeight(bar));
            // Empty padding can overflow without hiding anything. Measure in-flow text and controls instead.
            const clipsY = fixedScrollY || /hidden|clip/.test(style.overflowY);
            // With visible horizontal overflow the limit is the viewport, not
            // the bar's own width. A wider title can still be fully readable.
            const clipsX = /hidden|clip/.test(style.overflowX);
            const bounds = clientBounds(bar, rect);
            const left = clipsX ? bounds.left : 0;
            const right = clipsX ? bounds.right : document.documentElement.clientWidth;
            const top = clipsY ? bounds.top : rect.top;
            const bottom = clipsY ? bounds.bottom : rect.bottom;
            for (const child of [bar, ...bar.querySelectorAll<HTMLElement>("*")]) {
              if (!child.checkVisibility({ visibilityProperty: true }))
                continue;
              // Menus, tooltips and visually hidden text are taken out of flow on purpose.
              let floating = false;
              for (
                let node: HTMLElement | null = child;
                node && node !== bar;
                node = node.parentElement
              ) {
                if (/absolute|fixed/.test(getComputedStyle(node).position))
                  floating = true;
              }
              if (floating) continue;
              const boxes: DOMRect[] = [];
              const addBox = (box: DOMRect, control: boolean) => {
                let { left, right, top, bottom } = box;
                // Text ranges include unpainted ellipsis tails. For controls,
                // only an actual scrolling ancestor can reveal an offscreen box.
                const clips = (overflow: string) => control
                  ? overflow === "scroll" || overflow === "auto"
                  : overflow !== "visible";
                for (let inner: HTMLElement | null = control ? child.parentElement : child; inner && inner !== bar; inner = inner.parentElement) {
                  const css = getComputedStyle(inner);
                  if (css.display === "contents" || css.display === "inline") continue;
                  const frame = clientBounds(inner);
                  if (clips(css.overflowX)) {
                    left = Math.max(left, frame.left);
                    right = Math.min(right, frame.right);
                  }
                  if (clips(css.overflowY)) {
                    top = Math.max(top, frame.top);
                    bottom = Math.min(bottom, frame.bottom);
                  }
                }
                if (right > left && bottom > top)
                  boxes.push(new DOMRect(left, top, right - left, bottom - top));
              };
              for (const node of child.childNodes) {
                if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const text of range.getClientRects()) addBox(text, false);
              }
              if (child.matches('button, input, select, textarea, img, svg, canvas, video, [role="button"]'))
                addBox(child.getBoundingClientRect(), true);
              if (boxes.some(box => ((!scrollsY || fixedScrollY) && (box.bottom > bottom + 1 ||
                (clipsY && box.top < top - 1))) ||
                (!scrollsX && (box.left < left - 1 || box.right > right + 1)))) {
                findings.push({
                  message: "Text or a control extends beyond the bar at 640px wide",
                  element: `${name} > ${child.tagName.toLowerCase()}`,
                });
                break;
              }
            }
          }
          return { findings, count: bars.length };
        });
        if (result.count === 0)
          return {
            status: "not-applicable",
            reason: "No header, nav bar or toolbar with text in scope",
          };
        return done(result.findings);
      } finally {
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-217",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen checkboxes are decorative boxes with no input or checkbox/radio role and no toggle behavior, and forced-colors rendering of real controls cannot be shown by a static stage.",
    },
    async run({ page, scope }) {
      const controls = scope.locator(
        'input[type=checkbox], input[type=radio], [role="checkbox"], [role="radio"]',
      );
      const count = await controls.count();
      if (count === 0)
        return {
          status: "not-applicable",
          reason: "No checkbox or radio in scope",
        };
      if (await controls.evaluateAll((nodes) => nodes.every((node) =>
        node.closest(':disabled, [aria-disabled="true"], [inert]'))))
        return { status: "not-verified", reason: "All checkbox and radio controls are disabled. Enable them before comparing checkmarks." };
      await page.emulateMedia({ forcedColors: "active" });
      try {
        const findings: Finding[] = [];
        let tested = 0;
        const shotMark = "data-loupe-forced-colors-shot";
        for (let index = 0; index < count && tested < 6; index += 1) {
          const control = controls.nth(index);
          // Photograph the control itself, or its label when the real input is visually hidden behind a custom box.
          const info = await control.evaluate((element, mark) => {
            element.scrollIntoView({
              block: "center",
              behavior: "instant",
            });
            const input = element as HTMLInputElement;
            const own = element.getBoundingClientRect();
            const hidden =
              own.width < 8 ||
              own.height < 8 ||
              getComputedStyle(element).opacity === "0";
            const target: Element = hidden
              ? (input.labels?.[0] ?? element.closest("label") ?? element)
              : element;
            const rect = target.getBoundingClientRect();
            target.setAttribute(mark, "");
            return {
              interior: !hidden && rect.width >= 10 && rect.height >= 10 && rect.width <= rect.height * 2,
              usable:
                rect.width > 0 &&
                rect.height > 0 &&
                !(input as HTMLInputElement).disabled &&
                element.getAttribute("aria-disabled") !== "true",
              checked:
                input.checked ??
                element.getAttribute("aria-checked") === "true",
              radio:
                input.type === "radio" ||
                element.getAttribute("role") === "radio",
              label:
                input.name ||
                input.id ||
                element.getAttribute("aria-label") ||
                "control",
            };
          }, shotMark);
          const marked = page.locator(`[${shotMark}]`);
          const unmark = () =>
            marked.evaluateAll(
              (nodes, mark) =>
                nodes.forEach((node) => node.removeAttribute(mark)),
              shotMark,
            );
          try {
            if (!info.usable || (info.radio && info.checked)) continue;
            const shot = async () => {
              // The pointer and focus ring would change the picture without the checked state changing.
              await page.mouse.move(0, 0);
              await page.evaluate(() =>
                (document.activeElement as HTMLElement | null)?.blur(),
              );
              await page.evaluate(async () => {
                const frame = () =>
                  new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve()),
                  );
                await frame();
                await Promise.all(
                  document
                    .getAnimations()
                    .filter(
                      (animation) =>
                        animation.timeline instanceof DocumentTimeline &&
                        animation.playState === "running" && animation.playbackRate !== 0 &&
                        Number.isFinite(animation.effect?.getComputedTiming().endTime),
                    )
                    .map((animation) =>
                      animation.finished.catch(() => undefined),
                    ),
                );
                await frame();
                await frame();
              });
              return marked.first().screenshot({ timeout: 3000 });
            };
            const first = await shot();
            try {
              await marked.first().click({ timeout: 2000 });
            } catch {
              continue;
            }
            // A border or focus ring can change even when the checkmark disappeared.
            const sameMark = async (second: Buffer) => first.equals(second) || (info.interior && await page.evaluate(async (images) => {
              const read = async (bytes: number[]) => {
                const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
                const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
                const context = canvas.getContext("2d")!;
                const inset = Math.ceil(Math.min(bitmap.width, bitmap.height) / 5);
                context.drawImage(bitmap, 0, 0);
                bitmap.close();
                return context.getImageData(inset, inset, canvas.width - 2 * inset, canvas.height - 2 * inset).data;
              };
              const before = await read(images.before);
              const after = await read(images.after);
              return before.length === after.length && before.every((value, i) => value === after[i]);
            }, { before: [...first], after: [...second] }));
            let second = await shot();
            // An immediate border change must not end the settling window
            // before a deferred checkmark has appeared inside the control.
            const deadline = Date.now() + 200;
            let unchanged = await sameMark(second);
            while (unchanged && Date.now() < deadline) {
              second = await marked.first().screenshot({ timeout: 3000 });
              unchanged = await sameMark(second);
            }
            const toggled = await control.evaluate((element) => {
              const input = element as HTMLInputElement;
              return (
                input.checked ?? element.getAttribute("aria-checked") === "true"
              );
            });
            if (toggled === info.checked) continue;
            tested += 1;
            if (unchanged)
              findings.push({
                message: first.equals(second)
                  ? "checked and unchecked screenshots are byte-identical under forced-colors: active"
                  : "the checked mark is missing under forced-colors: active, only the outside edge changed",
                element: info.label,
              });
            if (!info.radio) await marked.first().click({ timeout: 2000 });
          } finally {
            await unmark().catch(() => undefined);
          }
        }
        if (tested === 0)
          return {
            status: "not-verified",
            reason: "No toggleable unchecked control could be exercised",
          };
        return done(findings);
      } finally {
        await page.emulateMedia({ forcedColors: null });
      }
    },
  },
  {
    id: "UI-218",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen buttons are plain spans that are not keyboard focusable, so Tab never lands on them and forced-colors focus outlines cannot be measured.",
    },
    async run({ page, scope }) {
      await page.emulateMedia({ forcedColors: "active" });
      try {
        await scope.evaluate((root) => {
          (document.activeElement as HTMLElement | null)?.blur();
          // Remember decorative strokes already present before keyboard focus.
          const shapes = new WeakSet<Element>();
          const collect = (container: Element) => {
            for (const shape of container.querySelectorAll("svg circle,svg ellipse,svg rect,svg path")) {
              const paint = getComputedStyle(shape);
              if (shape.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                  paint.stroke !== "none" && parseFloat(paint.strokeWidth) >= 2 && parseFloat(paint.strokeOpacity) > 0)
                shapes.add(shape);
            }
            for (const frame of container.querySelectorAll("iframe")) {
              const nested = frame.contentDocument?.documentElement;
              if (nested) collect(nested);
            }
          };
          collect(root);
          (window as unknown as { __loupeRestingShapes: WeakSet<Element> }).__loupeRestingShapes = shapes;
          const selection = getSelection();
          selection?.setBaseAndExtent(root, 0, root, 0);
        });
        const findings: Finding[] = [];
        let focused = 0;
        for (let press = 0; press < 80; press += 1) {
          await page.keyboard.press("Tab");
          const info = await scope.evaluate((root) => {
            const outer = document.activeElement;
            if (!outer || !root.contains(outer) || outer === root)
              return null;
            let active: Element = outer;
            // A focused document presents its frame as the outer active element.
            // Measure the keyboard stop inside it and keep that stop's identity.
            while (active.localName === "iframe") {
              const child: Document | null = (active as HTMLIFrameElement).contentDocument;
              if (!child) return { inaccessible: true } as const;
              if (!child.activeElement || child.activeElement === child.body) break;
              active = child.activeElement;
            }
            let style = getComputedStyle(active);
            // A compound control can draw its forced-colors outline on the field
            // frame. An unrelated form or page outline cannot stand in for it.
            const fields = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
            if (style.outlineStyle === "none" && active.matches(fields)) {
              const rect = active.getBoundingClientRect();
              for (let frame = active.parentElement; frame; frame = frame.parentElement) {
                const box = frame.getBoundingClientRect();
                if (box.height > rect.height * 2 || box.width > rect.width * 2 ||
                    frame.querySelectorAll(fields).length !== 1) break;
                const wrapper = getComputedStyle(frame);
                if (wrapper.outlineStyle === "none" || !frame.matches(":focus-within")) continue;
                style = wrapper;
                break;
              }
            }
            // A chart can move its ring inward at the plot boundary, leaving
            // a small marker at the exact point. Both strokes must be new.
            const svg = active.closest("svg");
            const target = active.getBoundingClientRect();
            const resting = (window as unknown as { __loupeRestingShapes?: WeakSet<Element> }).__loupeRestingShapes;
            const strokes = svg ? [...svg.querySelectorAll("circle,ellipse,rect,path")].flatMap(shape => {
              if (resting?.has(shape) || shape === active || !shape.closest('[aria-hidden="true"]') ||
                  !shape.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
              const paint = getComputedStyle(shape);
              if (paint.fill !== "none" || paint.stroke === "none" || parseFloat(paint.strokeWidth) < 2 ||
                  !parseFloat(paint.strokeOpacity)) return [];
              const box = shape.getBoundingClientRect();
              return box.width && box.height ? [box] : [];
            }) : [];
            const x = target.left + target.width / 2;
            const y = target.top + target.height / 2;
            const centered = (box: DOMRect) => Math.abs(box.left + box.width / 2 - x) <= 1 &&
              Math.abs(box.top + box.height / 2 - y) <= 1;
            const marker = strokes.some(box => centered(box) && box.width < target.width && box.height < target.height);
            const ring = strokes.some(box =>
              box.width >= target.width - 1 && box.height >= target.height - 1 &&
              box.width <= target.width * 2 && box.height <= target.height * 2 &&
              (centered(box) || (marker && box.left < x && box.right > x && box.top < y && box.bottom > y)));
            const path = `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ""}:${Array.from(active.parentElement?.children ?? []).indexOf(active)}:${(active.textContent ?? "").trim().slice(0, 20)}`;
            // Elements are tracked by identity, so two look-alike fields never read as one stop.
            const visited = ((
              window as unknown as { __loupeFocusSeen?: WeakSet<Element> }
            ).__loupeFocusSeen ??= new WeakSet<Element>());
            const repeat = visited.has(active);
            visited.add(active);
            return {
              repeat,
              path,
              ring,
              outlineStyle: style.outlineStyle,
              outlineWidth: parseFloat(style.outlineWidth),
              boxShadow: style.boxShadow,
            };
          });
          if (!info) {
            const outside = await scope.evaluate(
              (root) =>
                !root.contains(document.activeElement) ||
                document.activeElement === document.body,
            );
            if (outside && focused > 0) break;
            if (outside && press > 3) break;
            continue;
          }
          if ("inaccessible" in info)
            return findings.length ? done(findings) : {
              status: "not-verified", reason: "The focused cross-origin frame does not expose its keyboard target.",
            };
          if (info.repeat) break;
          focused += 1;
          // outline-style: auto is the browser's own focus ring, drawn with system colors and its own thickness.
          if (
            !info.ring && info.outlineStyle !== "auto" &&
            (info.outlineStyle === "none" || info.outlineWidth < 2)
          ) {
            findings.push({
              message: `focused outline ${info.outlineStyle} ${info.outlineWidth}px (need a style other than none and width >= 2px); box-shadow "${info.boxShadow.slice(0, 40)}" does not count`,
              element: info.path,
            });
          }
        }
        if (focused === 0)
          return {
            status: "not-applicable",
            reason: "Nothing in scope is keyboard focusable",
          };
        return done(findings);
      } finally {
        await page
          .evaluate(() => {
            delete (window as unknown as { __loupeRestingShapes?: unknown }).__loupeRestingShapes;
            delete (window as unknown as { __loupeFocusSeen?: unknown })
              .__loupeFocusSeen;
          })
          .catch(() => undefined);
        await page.emulateMedia({ forcedColors: null });
      }
    },
  },
  {
    id: "UI-219",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const mark = "data-loupe-text-spacing";
        // Consecutive text runs in reading order, for the "adjacent text boxes must not overlap" half of the rule.
        const runs: Text[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (
          let node = walker.nextNode();
          node && runs.length < 3000;
          node = walker.nextNode()
        ) {
          const parent = node.parentElement;
          if (
            (node.textContent ?? "").trim() &&
            parent &&
            !parent.closest("script, style, noscript") &&
            parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          )
            runs.push(node as Text);
        }
        // A partially scrolled line still has its full Range rectangle. Only its
        // painted portion can collide with text beyond the scrolling viewport.
        const visiblePart = (box: DOMRect, node: Text) => {
          let { left, right, top, bottom } = box;
          for (
            let ancestor = node.parentElement;
            ancestor && ancestor !== root.parentElement;
            ancestor = ancestor.parentElement
          ) {
            const style = getComputedStyle(ancestor);
            if (style.overflowX === "visible" && style.overflowY === "visible")
              continue;
            const bounds = ancestor.getBoundingClientRect();
            if (style.overflowX !== "visible") {
              left = Math.max(left, bounds.left);
              right = Math.min(right, bounds.right);
            }
            if (style.overflowY !== "visible") {
              top = Math.max(top, bounds.top);
              bottom = Math.min(bottom, bounds.bottom);
            }
            if (left >= right || top >= bottom) break;
          }
          return { left, right, top, bottom };
        };
        const lineBoxes = (node: Text) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return Array.from(range.getClientRects(), (box) => visiblePart(box, node)).filter(
            (box) => box.right > box.left && box.bottom > box.top,
          );
        };
        const overlapping = () => {
          const result = new Map<number, string>();
          let previous = runs[0] ? lineBoxes(runs[0]) : [];
          for (let index = 1; index < runs.length; index += 1) {
            const current = lineBoxes(runs[index]!);
            for (const first of previous) {
              const hit = current.find(
                (second) =>
                  Math.min(first.right, second.right) -
                    Math.max(first.left, second.left) >
                    2 &&
                  Math.min(first.bottom, second.bottom) -
                    Math.max(first.top, second.top) >
                    2,
              );
              if (hit) {
                const width = Math.min(first.right, hit.right) - Math.max(first.left, hit.left);
                const height = Math.min(first.bottom, hit.bottom) - Math.max(first.top, hit.top);
                result.set(index, `${Math.round(width)}x${Math.round(height)}`);
                break;
              }
            }
            previous = current;
          }
          return result;
        };
        const overlapBefore = overlapping();
        // Overflow before the overrides. A clipping box that holds no text of its own (a carousel, a card grid) may
        // clip by design, so only growth caused by the spacing counts there; a box that clips its own words is held to the limit.
        const overflowBefore = new Map<Element, { x: number; y: number }>();
        for (const element of Array.from(
          root.querySelectorAll<HTMLElement>("*"),
        ))
          overflowBefore.set(element, {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight,
          });
        root.setAttribute(mark, "");
        const style = document.createElement("style");
        style.textContent = `[${mark}], [${mark}] * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } [${mark}] p { margin-bottom: 2em !important; }`;
        document.head.appendChild(style);
        try {
          const findings: { message: string; element: string }[] = [];
          let checked = 0;
          const controlSelector =
            'button, a[href], input, select, textarea, label, [role="button"], [role="link"]';
          for (const element of Array.from(
            root.querySelectorAll<HTMLElement>("*"),
          )) {
            if (!element.checkVisibility()) continue;
            const computed = getComputedStyle(element);
            const clipping =
              computed.overflowX !== "visible" ||
              computed.overflowY !== "visible";
            const hasOwnText = Array.from(element.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                (node.textContent ?? "").trim(),
            );
            if (!hasOwnText && !element.matches("input, select, textarea")) {
              if (!clipping || !(element.textContent ?? "").trim()) continue;
            }
            if (element.clientWidth <= 1 || element.clientHeight <= 1) continue;
            if (computed.textOverflow === "ellipsis") continue;
            // A line clamp truncates on purpose, at any text spacing.
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none") continue;
            checked += 1;
            if (!clipping && !element.matches(controlSelector)) continue;
            const horizontal = element.scrollWidth - element.clientWidth;
            const vertical = element.scrollHeight - element.clientHeight;
            const isField = element.matches("input, select, textarea");
            const before = overflowBefore.get(element) ?? { x: 0, y: 0 };
            // A field's value scrolls inside its box, so a long value is not clipping; a box that holds only child
            // elements is judged by what the spacing added.
            const grewX = horizontal > before.x + 1;
            const grewY = vertical > before.y + 1;
            const literal = hasOwnText && !isField;
            const scrolls = (axis: string) =>
              axis === "auto" || axis === "scroll";
            if (
              horizontal > 1 &&
              !scrolls(computed.overflowX) &&
              !isField &&
              (literal || grewX)
            ) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`,
              });
            } else if (
              vertical > 1 &&
              !scrolls(computed.overflowY) &&
              // overflow-x: clip leaves the vertical axis open, so nothing is cut there.
              computed.overflowY !== "visible" &&
              (literal || grewY)
            ) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 after text-spacing overrides`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`,
              });
            }
          }
          if (runs.length > 1) checked += 1;
          for (const [index, size] of overlapping()) {
            if (overlapBefore.has(index)) continue;
            const clip = (node: Text) =>
              (node.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
            findings.push({
              message: `text "${clip(runs[index - 1]!)}" and "${clip(runs[index]!)}" overlap by ${size}px after the spacing overrides (limit: no overlap)`,
              element:
                runs[index]!.parentElement?.tagName.toLowerCase() ?? "text",
            });
          }
          return { findings, checked };
        } finally {
          style.remove();
          root.removeAttribute(mark);
        }
      });
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or controls with content in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-220",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after rotating",
        };
      const measure = async () => {
        await nextFrames(page);
        return scope.evaluate((root) => {
          const main = document.querySelector<HTMLElement>(
            'main, [role="main"]',
          );
          const rect = main?.getBoundingClientRect();
          const text = (root as HTMLElement).innerText ?? "";
          // innerText joins labels on either side of an inline field when
          // reflow removes their whitespace. Preserve text-node boundaries.
          const rendered: string[] = [];
          // Phone tabs often become a sidebar or a menu button when there is room. A tab is kept when
          // its link, or a button that opens the navigation, still shows. Its label is not page text.
          const tabs: { href: string; value: string }[] = [];
          const seen = (element: Element) => element.getBoundingClientRect().width > 1 &&
            element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
          const reachable = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(seen).map((link) => link.href);
          const menu = [...document.querySelectorAll("button,[role=button]")].some((button) => seen(button) &&
            /\b(menu|navigation)\b/i.test(button.getAttribute("aria-label") ?? button.textContent ?? ""));
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const value = node.textContent?.trim();
            const parent = node.parentElement;
            if (!value || !parent || getComputedStyle(parent).visibility !== "visible") continue;
            // Text in a display:contents node paints through its nearest box.
            let box: HTMLElement | null = parent;
            while (box && getComputedStyle(box).display === "contents") box = box.parentElement;
            if (!box?.checkVisibility({ opacityProperty: true })) continue;
            let hidden = false;
            for (let ancestor: HTMLElement | null = box; ancestor; ancestor = ancestor.parentElement) {
              const style = getComputedStyle(ancestor);
              if (/^inset\((50|100)%\)$/.test(style.clipPath) ||
                  (/^(hidden|clip)$/.test(style.overflowY) && !ancestor.clientHeight && style.display !== "inline") ||
                  (/^(hidden|clip)$/.test(style.overflowX) && !ancestor.clientWidth && style.display !== "inline")) {
                hidden = true;
                break;
              }
            }
            if (hidden) continue;
            range.selectNodeContents(node);
            if (![...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) continue;
            const link = parent.closest<HTMLAnchorElement>("a[href]");
            if (link?.closest('nav,[role="navigation"]')) tabs.push({ href: link.href, value });
            else rendered.push(value);
          }
          const content = rendered.join(" ").replace(/\s+/g, " ");
          // A fixed full-screen panel can leave its main landmark with no flow height.
          // Only count it when a visible, enabled control inside can actually be reached.
          const fixedStage =
            !!main &&
            !!rect &&
            (!rect.width || !rect.height) &&
            [...main.querySelectorAll<HTMLElement>("*")].some((stage) => {
              if (getComputedStyle(stage).position !== "fixed") return false;
              const box = stage.getBoundingClientRect();
              if (
                box.left > 0 ||
                box.top > 0 ||
                box.right < innerWidth ||
                box.bottom < innerHeight
              )
                return false;
              return [
                ...stage.querySelectorAll<HTMLElement>(
                  "a[href],button,input,textarea,select,summary,[tabindex],[contenteditable=true]",
                ),
              ].some((control) => {
                if (
                  control.closest("[inert],:disabled,[aria-disabled=true]") ||
                  !control.checkVisibility({
                    checkVisibilityCSS: true,
                    checkOpacity: true,
                  })
                )
                  return false;
                const target = control.getBoundingClientRect();
                return (
                  target.width > 0 &&
                  target.height > 0 &&
                  control.contains(
                    document.elementFromPoint(
                      target.x + target.width / 2,
                      target.y + target.height / 2,
                    ),
                  )
                );
              });
            });
          return {
            hasMain: !!main,
            mainWidth: rect?.width ?? 0,
            mainHeight: rect?.height ?? 0,
            fixedStage,
            text,
            content,
            tabs,
            reachable,
            menu,
            length: [content, ...tabs.map((tab) => tab.value)].filter(Boolean).join(" ").length,
          };
        });
      };
      // Keep values inside this page. Only the number of lost edits enters the report.
      const edits = await scope.evaluateHandle((root) => {
        const fields = (current: Element) => [...current.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
          'textarea,input:not([type]),input[type=text],input[type=search],input[type=number],input[type=email],input[type=tel],input[type=url]',
        )].filter(field => field.checkVisibility({ visibilityProperty: true }) && !field.closest("[inert],:disabled") && !field.readOnly);
        const snapshot = (current: Element) => fields(current).map(field => ({
          field, id: field.id, name: field.name, value: field.value,
          caption: field.getAttribute("aria-label") || field.labels?.[0]?.innerText,
        }));
        const edited = (window as Window & { __loupeEditedFields?: WeakSet<Element> }).__loupeEditedFields;
        const original = snapshot(root);
        const drafts = original.filter(({ field }) => edited?.has(field) || field.value !== field.defaultValue);
        return ({ current, restored }: { current: Element; restored: boolean }) => {
          if (!drafts.length) return 0;
          const candidates = snapshot(current);
          // Resolve identity before comparing values. Reserve surviving nodes
          // and unique IDs first, including those of unedited siblings. Never
          // pair repeated inputs by their shared name or by their position.
          type Entry = typeof original[number];
          const matches = new Map<Entry, Entry>();
          const used = new Set<Entry>();
          for (const key of ["field", "id", "name", "caption"] as const) {
            const unique = (entries: Entry[]) => {
              const index = new Map<Entry[typeof key], Entry | null>();
              for (const entry of entries) {
                const value = entry[key];
                if (value) index.set(value, index.has(value) ? null : entry);
              }
              return index;
            };
            const targets = unique(candidates);
            for (const [value, source] of unique(original)) {
              const target = targets.get(value);
              if (!source || !target || matches.has(source) || used.has(target)) continue;
              if (key === "caption" && source.name !== target.name) continue;
              matches.set(source, target);
              used.add(target);
            }
          }
          // A responsive inspector can unmount a populated field on a phone.
          // An observed edit must stay available. For an inferred draft, verify
          // its value wherever it exists and require it back at the original size.
          return drafts.filter(source => {
            const target = matches.get(source);
            return target ? target.value !== source.value : restored || edited?.has(source.field);
          }).length;
        };
      });
      // Re-resolve the locator each time. Responsive layouts may replace the
      // entire scoped form while retaining its edited values.
      const losses = (restored = false) =>
        scope.evaluate((current, { check, restored }) => check({ current, restored }), { check: edits, restored });
      try {
        await page.setViewportSize({ width: 375, height: 812 });
        const portrait = await measure();
        const portraitLoss = await losses();
        await page.setViewportSize({ width: 812, height: 375 });
        const landscape = await measure();
        const landscapeLoss = await losses();
        await page.setViewportSize({ width: 375, height: 812 });
        await nextFrames(page);
        const returnedLoss = await losses();
        await page.setViewportSize(original);
        await nextFrames(page);
        const lost = Math.max(portraitLoss, landscapeLoss, returnedLoss, await losses(true));
        const findings: Finding[] = [];
        if (lost) findings.push({ message: `${lost} edited field(s) lost their value or became unavailable on rotation` });
        if (
          landscape.hasMain &&
          !landscape.fixedStage &&
          (landscape.mainWidth <= 0 || landscape.mainHeight <= 0)
        ) {
          findings.push({
            message: `main landmark is ${Math.round(landscape.mainWidth)}x${Math.round(landscape.mainHeight)} at 812x375`,
            element: "main",
          });
        }
        const match = landscape.text.match(
          /rotate (your )?(device|phone|screen)/i,
        );
        if (match)
          findings.push({
            message: `landscape text contains "${match[0]}"`,
            element: "body",
          });
        if (portrait.length > 0) {
          // Layout can reorder fields, shorten labels or add whole navigation
          // sections. Count each retained word once so new text cannot mask a
          // removed instruction or a repeated line. Draft identity is separate.
          const words = (text: string) => text.trim().toLowerCase().split(/\s+/);
          const remaining = new Map<string, number>();
          for (const word of words(landscape.content))
            remaining.set(word, (remaining.get(word) ?? 0) + 1);
          let missing = 0;
          if (!landscape.menu)
            for (const tab of portrait.tabs)
              if (!landscape.reachable.includes(tab.href)) missing += tab.value.length + 1;
          for (const word of words(portrait.content).filter(Boolean)) {
            const count = remaining.get(word) ?? 0;
            if (count) remaining.set(word, count - 1);
            else missing += word.length + 1;
          }
          const loss = Math.min(missing, portrait.length) / portrait.length;
          if (loss > 0.1)
            findings.push({
              message: `landscape does not retain ${(loss * 100).toFixed(0)}% of portrait text (limit 10%)`,
              element: "body",
            });
        }
        if (
          !lost &&
          portrait.length === 0 &&
          landscape.length === 0 &&
          !landscape.hasMain
        )
          return {
            status: "not-applicable",
            reason: "No text or main landmark to compare across orientations",
          };
        return done(findings);
      } finally {
        await edits.dispose();
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-221",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The rule reads the document's own scrollWidth at a 320px viewport; the specimen is a phone mock inside the 1280px specimens page, so the document-level measurement does not reflect the stage.",
    },
    async run({ page, scope }) {
      const original = page.viewportSize();
      if (!original)
        return {
          status: "not-verified",
          reason: "No viewport size to restore after the 320px reflow",
        };
      await page.setViewportSize({ width: 320, height: 640 });
      try {
        await nextFrames(page);
        const result = await scope.evaluate((root) => {
          const doc = document.documentElement;
          const wide = doc.scrollWidth > doc.clientWidth;
          const offenders = wide
            ? Array.from(root.querySelectorAll<HTMLElement>("*"))
                .filter(
                  (element) =>
                    element.checkVisibility() &&
                    element.getBoundingClientRect().right > doc.clientWidth + 1,
                )
                .filter((element) => {
                  let node = element.parentElement;
                  while (node && node !== doc) {
                    const overflow = getComputedStyle(node).overflowX;
                    if (overflow !== "visible") return false;
                    node = node.parentElement;
                  }
                  return true;
                })
                .slice(0, 5)
                .map(
                  (element) =>
                    `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""} right ${Math.round(element.getBoundingClientRect().right)}`,
                )
            : [];
          return {
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            offenders,
          };
        });
        if (result.scrollWidth <= result.clientWidth) return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `documentElement scrollWidth ${result.scrollWidth} > clientWidth ${result.clientWidth} at 320px${result.offenders.length ? `; overflowing: ${result.offenders.join(", ")}` : ""}`,
              element: "html",
            },
          ],
        };
      } finally {
        await page.setViewportSize(original);
      }
    },
  },
  {
    id: "UI-222",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "color-scheme is declared on the document root or a meta tag, which the specimens page cannot vary per stage, and the specimen's fake dark select is a styled span rather than a native control.",
    },
    async run({ page }) {
      await page.emulateMedia({ colorScheme: "dark" });
      try {
        await nextFrames(page);
        const result = await page.evaluate(() => {
          const parse = (value: string) => {
            const match = value.match(/rgba?\(([^)]+)\)/);
            if (!match) return null;
            const parts = (match[1] ?? "")
              .split(/[,\s/]+/)
              .filter(Boolean)
              .map(Number);
            return {
              r: parts[0] ?? 0,
              g: parts[1] ?? 0,
              b: parts[2] ?? 0,
              a: parts[3] ?? 1,
            };
          };
          const channel = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          let color = null as ReturnType<typeof parse>;
          // Outermost opaque background wins: the root, then the body, then wrappers down to what sits mid-screen.
          const chain: Element[] = [document.documentElement, document.body];
          for (
            let node: Element | null = document.elementFromPoint(
              innerWidth / 2,
              innerHeight / 2,
            );
            node && node !== document.body && node !== document.documentElement;
            node = node.parentElement
          )
            chain.splice(2, 0, node);
          for (const element of chain) {
            const candidate = parse(getComputedStyle(element).backgroundColor);
            if (candidate && candidate.a > 0.9) {
              color = candidate;
              break;
            }
          }
          const luminance = color
            ? 0.2126 * channel(color.r) +
              0.7152 * channel(color.g) +
              0.0722 * channel(color.b)
            : 1;
          // The root element only: the viewport scrollbar and the page canvas follow it, not the body.
          const declared = getComputedStyle(
            document.documentElement,
          ).colorScheme;
          const meta = Array.from(
            document.querySelectorAll<HTMLMetaElement>(
              'meta[name="color-scheme"]',
            ),
          )
            .map((element) => element.content)
            .join(" ");
          return {
            dark: !!color && luminance < 0.2,
            luminance,
            declared,
            meta,
          };
        });
        if (!result.dark)
          return {
            status: "not-applicable",
            reason: `Page has no dark appearance under prefers-color-scheme: dark (background luminance ${result.luminance.toFixed(2)})`,
          };
        if (/dark/i.test(result.declared) || /dark/i.test(result.meta))
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message: `dark page declares color-scheme "${result.declared}" and meta "${result.meta}", neither contains "dark"`,
              element: "html",
            },
          ],
        };
      } finally {
        await page.emulateMedia({ colorScheme: null });
      }
    },
  },
  {
    id: "UI-223",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      await using geometry = await scope.evaluateHandle(choiceGeometry);
      const result = await scope.evaluate((root, foldedPrefix) => {
        const elements = Array.from(root.querySelectorAll<HTMLElement>("*"));
        // The height CSS declares for an element, read from inline style and same-origin rules (the last match wins).
        // Walk the rules once, so a large page costs one pass over its stylesheets rather than one per element.
        const fixedByRule = new Set<Element>();
        const visit = (rules: CSSRuleList) => {
          for (const rule of Array.from(rules)) {
            if (rule instanceof CSSStyleRule) {
              if (!rule.style.height) continue;
              let matches: Element[];
              try {
                matches = Array.from(root.querySelectorAll(rule.selectorText));
              } catch {
                continue; // An unparseable selector cannot match.
              }
              const fixed = /^[\d.]+px$/.test(rule.style.height);
              for (const match of matches)
                if (fixed) fixedByRule.add(match);
                else fixedByRule.delete(match);
            } else if (
              rule instanceof CSSMediaRule
                ? matchMedia(rule.conditionText).matches
                : "cssRules" in rule
            ) {
              visit((rule as CSSGroupingRule).cssRules);
            }
          }
        };
        for (const sheet of Array.from(document.styleSheets)) {
          try {
            visit(sheet.cssRules);
          } catch {
            // A cross-origin stylesheet cannot be read.
          }
        }
        const declaredFixed = (element: HTMLElement) =>
          element.style.height
            ? /^[\d.]+px$/.test(element.style.height)
            : fixedByRule.has(element);
        const reads = elements.map((element) => ({
          element,
          size: parseFloat(getComputedStyle(element).fontSize),
          inline: element.style.getPropertyValue("font-size"),
          priority: element.style.getPropertyPriority("font-size"),
          height: element.getBoundingClientRect().height,
          declaredFixed: declaredFixed(element),
          before: {
            x: element.scrollWidth - element.clientWidth,
            y: element.scrollHeight - element.clientHeight,
          },
        }));
        for (const read of reads)
          read.element.style.setProperty(
            "font-size",
            `${read.size * 2}px`,
            "important",
          );
        try {
          const findings: { message: string; element: string }[] = [];
          let checked = 0;
          for (const read of reads) {
            const element = read.element;
            if (!element.checkVisibility()) continue;
            const computed = getComputedStyle(element);
            const hasOwnText = Array.from(element.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE &&
                (node.textContent ?? "").trim(),
            );
            const clipsX = ["hidden", "clip"].includes(computed.overflowX);
            const clipsY = ["hidden", "clip"].includes(computed.overflowY);
            // A fixed height is one CSS declares; a box whose height merely failed to grow may be stretched by a
            // flex or grid parent, so that fallback is only trusted outside flex and grid layouts.
            const parentDisplay = element.parentElement
              ? getComputedStyle(element.parentElement).display
              : "block";
            const fixedHeight =
              hasOwnText &&
              computed.overflowY === "visible" &&
              (read.declaredFixed ||
                (!/flex|grid/.test(parentDisplay) &&
                  element.getBoundingClientRect().height <= read.height + 1));
            if (!clipsX && !clipsY && !fixedHeight) continue;
            // A line clamp truncates on purpose, at any text size.
            const clamp = computed.getPropertyValue("-webkit-line-clamp");
            if (clamp && clamp !== "none") continue;
            if (
              !(element.textContent ?? "").trim() ||
              element.clientHeight <= 1
            )
              continue;
            checked += 1;
            const name = `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`;
            // A box holding only child elements (a carousel, a card grid) may clip by design, so it is judged by
            // growth caused by the larger text; a box that clips its own words is held to the limit.
            const grewY =
              element.scrollHeight - element.clientHeight > read.before.y + 1;
            const grewX =
              element.scrollWidth - element.clientWidth > read.before.x + 1;
            // A newly truncated navigation label that leaves only an initial is no longer distinguishable.
            // A title already truncated at the original size is an intentional ellipsis, not this regression.
            if (computed.textOverflow === "ellipsis" && read.before.x <= 1 &&
              element.scrollWidth > element.clientWidth + 1 &&
              element.closest('nav, [role="navigation"]') &&
              element.closest('a[href], button, [role="link"], [role="button"], [role="tab"]')) {
              const box = element.getBoundingClientRect();
              const canvas = document.createElement("canvas");
              const context = canvas.getContext("2d");
              if (context) {
                // Variant settings can make the shorthand empty. Canvas would then
                // silently measure the ellipsis at its default 10px.
                context.font = computed.font ||
                  `${computed.fontStyle} ${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
                const scale = element.offsetWidth ? box.width / element.offsetWidth : 1;
                const ellipsis = context.measureText("…").width * scale;
                const left = box.left + (parseFloat(computed.borderLeftWidth) + parseFloat(computed.paddingLeft)) * scale;
                const right = box.right - (parseFloat(computed.borderRightWidth) + parseFloat(computed.paddingRight)) * scale;
                const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
                let visible = 0;
                for (let node = walker.nextNode(); node && visible < 2; node = walker.nextNode()) {
                  const text = node as Text;
                  for (const { index, segment } of graphemes.segment(text.data)) {
                    if (visible >= 2) break;
                    if (!segment.trim()) continue;
                    const range = document.createRange();
                    range.setStart(text, index);
                    range.setEnd(text, index + segment.length);
                    const character = range.getBoundingClientRect();
                    if (!character.width || !character.height) continue;
                    if (computed.direction === "rtl"
                      ? character.left >= left + ellipsis && character.right <= right
                      : character.left >= left && character.right <= right - ellipsis) visible++;
                  }
                }
                if (visible < 2) findings.push({
                  message: "Navigation label is reduced to at most one visible character at 2x text size",
                  element: name,
                });
              }
            }
            if (
              element.scrollHeight > element.clientHeight + 1 &&
              (clipsY || fixedHeight) &&
              (hasOwnText || grewY) &&
              !(element.firstElementChild && foldedPrefix(element.firstElementChild))
            ) {
              findings.push({
                message: `scrollHeight ${element.scrollHeight} > clientHeight ${element.clientHeight} + 1 at 2x text size`,
                element: name,
              });
            } else if (
              clipsX &&
              element.scrollWidth > element.clientWidth + 1 &&
              computed.textOverflow !== "ellipsis" &&
              (hasOwnText || grewX)
            ) {
              findings.push({
                message: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth} + 1 at 2x text size`,
                element: name,
              });
            }
          }
          return { findings, checked };
        } finally {
          for (const read of reads) {
            if (read.inline)
              read.element.style.setProperty(
                "font-size",
                read.inline,
                read.priority,
              );
            else read.element.style.removeProperty("font-size");
          }
        }
      }, geometry);
      if (result.checked === 0)
        return {
          status: "not-applicable",
          reason: "No clipping containers or fixed-height text rows in scope",
        };
      return done(result.findings);
    },
  },
  {
    id: "UI-265",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The catalog picture is taken with motion allowed and every animation finished, so a live entry animation would look the same on both stages; the specimen draws the result instead, and the page pair holds the real animation.",
    },
    async run({ page, scope }) {
      /** Jumps finite animations to their end, then reads the opacity each element ends up with through its ancestors. */
      const read = (phase: "before" | "after") =>
        scope.evaluate(async (root, which) => {
          for (const animation of root.getAnimations({ subtree: true })) {
            try {
              animation.finish();
            } catch {
              // An infinite animation has no end to jump to.
            }
          }
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          const effective = (element: Element) => {
            let opacity = 1;
            for (
              let node: Element | null = element;
              node;
              node = node.parentElement
            )
              opacity *= parseFloat(getComputedStyle(node).opacity);
            return opacity;
          };
          const label = (element: Element) =>
            `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${
              typeof element.className === "string" && element.className
                ? `.${element.className.trim().split(/\s+/).join(".")}`
                : ""
            }`;
          if (which === "before") {
            let marked = 0;
            for (const element of root.querySelectorAll<HTMLElement>("*")) {
              if (marked >= 2000) break;
              if (element.closest("script, style, template")) continue;
              const holdsContent =
                element.matches("img, svg, canvas, video, picture") ||
                [...element.childNodes].some(
                  (child) =>
                    child.nodeType === Node.TEXT_NODE &&
                    (child.textContent ?? "").trim() !== "",
                );
              if (
                !holdsContent ||
                !element.checkVisibility({ visibilityProperty: true })
              )
                continue;
              if (effective(element) <= 0.01) continue;
              element.setAttribute("data-loupe-shown", "");
              marked++;
            }
            return { seen: marked, gone: [] as string[] };
          }
          // Report the element that is itself at opacity 0, once, rather than every piece of text inside it.
          const culprits = new Set<Element>();
          const shown = [...root.querySelectorAll("[data-loupe-shown]")];
          for (const element of shown) {
            element.removeAttribute("data-loupe-shown");
            if (!element.isConnected || effective(element) > 0.01) continue;
            for (
              let node: Element | null = element;
              node;
              node = node.parentElement
            )
              if (parseFloat(getComputedStyle(node).opacity) <= 0.01) {
                culprits.add(node);
                break;
              }
          }
          return { seen: shown.length, gone: [...culprits].map(label) };
        }, phase);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      try {
        const before = await read("before");
        await page.emulateMedia({ reducedMotion: "reduce" });
        if (!(await waitForQuietDom(page)))
          return { status: "not-verified", reason: "The page kept changing after reduced motion was enabled." };
        const after = await read("after");
        if (before.seen === 0)
          return {
            status: "not-applicable",
            reason: "No visible text or images in scope.",
          };
        return done(
          after.gone.map((element) => ({
            message:
              "opacity is above 0 with no motion preference and 0 under prefers-reduced-motion: reduce, so its content never appears",
            element,
          })),
        );
      } finally {
        await page.emulateMedia({ reducedMotion: null });
        await scope
          .evaluate((root) => {
            for (const element of root.querySelectorAll("[data-loupe-shown]"))
              element.removeAttribute("data-loupe-shown");
          })
          .catch(() => undefined);
      }
    },
  },
  shortWindow,
];
