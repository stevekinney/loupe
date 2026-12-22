/**
 * Whether buttons outside a region move what is in it. With `sure`, two buttons need a sign of paging: a count, a pair
 * of arrows, or one of them disabled at an end.
 */
export type PagerCheck = (region: HTMLElement, sure: boolean) => boolean;

/**
 * Runs in the page. Leaves a function on the window that UI-297 and UI-298 share. English names are one sign of a pager.
 * The other works in any language: a pair of buttons with a place of their own under or beside the region, with nothing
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
  const isPair = (group: Element[], rest: string, sure: boolean) => {
    if (group.length !== 2) return false;
    if (!/^[^\d]{0,12}(\d+[^\d]{0,12}){0,2}$/.test(rest)) return false;
    if (
      group.some((button) => button.matches("[aria-expanded], [aria-haspopup]"))
    )
      return false;
    const words = group.map((button) => (button.textContent ?? "").trim());
    const signs =
      /\d/.test(rest) ||
      words.every((word) => arrow.test(word)) ||
      group.filter((button) =>
        button.matches(":disabled, [aria-disabled=true]"),
      ).length === 1;
    if (
      words.some((word) => commands.test(word)) ||
      (!signs && (sure || group.some((button) => button.matches("a[href]"))))
    )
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
    if (!whole && isPair(loose, "", sure)) return true;
    return places.some((place) => {
      // A top bar's actions and a message form's buttons don't page anything.
      if (
        place.matches(`${buttons}, header, [role=banner], form`) ||
        place.querySelector("form, input, textarea, select, [contenteditable]")
      )
        return false;
      const group = [...place.querySelectorAll(buttons)].filter(shown);
      let rest = place.textContent ?? "";
      for (const button of group)
        rest = rest.replace(button.textContent ?? "", "");
      return isPair(group, rest.trim(), sure);
    });
  };
  (window as Window & { __loupePager?: PagerCheck }).__loupePager = isPager;
}

/** Takes the function off the window again. */
export function removePagerCheck(): void {
  delete (window as Window & { __loupePager?: PagerCheck }).__loupePager;
}
