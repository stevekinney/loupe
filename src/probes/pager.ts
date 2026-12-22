/**
 * Whether buttons outside a region move what is in it. With `sure`, two buttons need a sign of paging: a count, a pair
 * of arrows, or one of them disabled at an end.
 */
export type PagerCheck = (region: HTMLElement, sure: boolean) => boolean;
/** Whether the page draws a scrollbar of its own for a region, which then moves by wheel, touch and drag. */
export type ScrollbarCheck = (region: Element) => boolean;
type PageWithChecks = Window & {
  __loupePager?: PagerCheck;
  __loupeScrollbar?: ScrollbarCheck;
};

/**
 * Runs in the page. Leaves two functions on the window that UI-297 and UI-298 share. English names are one sign of a
 * pager. The other works in any language: a pair of buttons with a place of their own under or beside the region, with nothing
 * between them but a page count. A dialog's two buttons have that shape too, so UI-298, which looks for controls cut off
 * in dialogs, asks to be sure.
 */
export function installPagerCheck(): void {
  const names =
    /^(next|previous|prev|newer|older|(next|previous) (page|slide|item|section|step)|scroll (up|down|left|right|back|forward)|(page|slide) (up|down|\d+))$/i;
  const buttons = "button, a, [role=button]";
  const commands =
    /^(cancel|close|dismiss|ok|okay|done|apply|save|confirm|delete|remove|submit|send|reset|clear|yes|no)\b/i;
  const arrow = /^[\s‹›«»<>←→↑↓⟨⟩❮❯◀▶▲▼]+$/;
  const shown = (element: Element) =>
    element.checkVisibility({ visibilityProperty: true });
  /** Two buttons side by side or stacked, and at most a count such as "2 / 5" beside them. */
  const isPair = (
    group: Element[],
    { place, plain }: { place: string; plain: boolean },
  ) => {
    if (group.length !== 2) return false;
    if (
      group.some((button) => button.matches("[aria-expanded], [aria-haspopup]"))
    )
      return false;
    const words = group.map((button) => (button.textContent ?? "").trim());
    if (words.some((word) => commands.test(word))) return false;
    // What the place says besides its two buttons: a page count, or a title that makes it a bar of actions.
    const start = place.indexOf(words[0]!);
    const end = place.indexOf(words[1]!, start + words[0]!.length);
    const between = place.slice(start + words[0]!.length, end).trim();
    const beside = `${place.slice(0, start)} ${place.slice(end + words[1]!.length)}`;
    const count =
      (/\d/.test(between) && between.length <= 24) ||
      /^\D{0,12}\d+\D{1,12}\d+\D{0,12}$/.test(beside.trim());
    if (!count && /\p{L}|\d/u.test(between + beside)) return false;
    const signs =
      count ||
      words.every((word) => arrow.test(word)) ||
      group.filter((button) =>
        button.matches(":disabled, [aria-disabled=true]"),
      ).length === 1;
    if (!signs && (!plain || group.some((button) => button.matches("a[href]"))))
      return false;
    const [first, second] = group.map((button) =>
      button.getBoundingClientRect(),
    );
    return (
      Math.abs(first!.top - second!.top) <= 4 ||
      Math.abs(first!.left - second!.left) <= 4
    );
  };
  const isPager: PagerCheck = (region, sure) => {
    const whole =
      region === (document.scrollingElement ?? document.documentElement);
    const around = whole ? document.body : region.parentElement;
    if (!around) return false;
    const outside = (element: Element) => whole || !region.contains(element);
    for (const control of around.querySelectorAll(buttons)) {
      if (!outside(control)) continue;
      if (
        region.id !== "" &&
        !control.hasAttribute("aria-expanded") &&
        control.getAttribute("aria-controls") === region.id
      )
        return true;
      if (
        names.test(
          (
            control.getAttribute("aria-label") ??
            control.textContent ??
            ""
          ).trim(),
        )
      )
        return true;
    }
    // On a whole page any two buttons are "outside", so there the pair has to be pinned over it.
    const places = [...around.children].filter(
      (place) =>
        place !== region &&
        !place.contains(region) &&
        shown(place) &&
        (!whole || getComputedStyle(place).position === "fixed"),
    );
    const loose = places.filter((place) => place.matches(buttons));
    const edge = region.getBoundingClientRect();
    /** Without a sign, a pair counts only under or beside the region. Above it, two buttons are its actions. */
    const isPlain = (element: Element) =>
      !sure && !whole && element.getBoundingClientRect().bottom > edge.top + 1;
    const spoken = (elements: Element[]) =>
      elements.map((element) => (element.textContent ?? "").trim()).join(" ");
    if (
      !whole &&
      loose.length === 2 &&
      isPair(loose, { place: spoken(loose), plain: isPlain(loose[0]!) })
    )
      return true;
    return places.some((place) => {
      // A top bar's actions and a message form's buttons don't page anything.
      if (
        place.matches(`${buttons}, header, [role=banner], form`) ||
        place.querySelector("form, input, textarea, select, [contenteditable]")
      )
        return false;
      const group = [...place.querySelectorAll(buttons)].filter(shown);
      return isPair(group, {
        place: place.textContent ?? "",
        plain: isPlain(place),
      });
    });
  };
  const hasOwnScrollbar: ScrollbarCheck = (region) =>
    [
      ...region.children,
      ...(region === document.scrollingElement
        ? document.body
        : (region.parentElement ?? region)
      ).children,
    ].some(
      (child) =>
        child.matches("[role=scrollbar]") ||
        (/scroll-?bar([-_ ]|$)|ps__rail/i.test(
          child.getAttribute("class") ?? "",
        ) &&
          /absolute|fixed|sticky/.test(getComputedStyle(child).position)),
    );
  const target = window as PageWithChecks;
  target.__loupePager = isPager;
  target.__loupeScrollbar = hasOwnScrollbar;
}

/** Takes both functions off the window again. */
export function removePagerCheck(): void {
  const target = window as Window & {
    __loupePager?: PagerCheck;
    __loupeScrollbar?: ScrollbarCheck;
  };
  delete target.__loupePager;
  delete target.__loupeScrollbar;
}
