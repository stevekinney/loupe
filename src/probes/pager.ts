export type PagerCheck = (region: HTMLElement) => boolean;

/**
 * Runs in the page. Leaves a function on the window that says whether buttons outside a region move what is in it, so
 * that UI-297 and UI-298 agree on what a pager is. English names are one sign. The other works in any language: a pair
 * of buttons with a place of their own under or beside the region, with nothing between them but a page count.
 */
export function installPagerCheck(): void {
  const names =
    /^(next|previous|prev|newer|older|(next|previous) (page|slide|item|section|step)|scroll (up|down|left|right|back|forward)|(page|slide) (up|down|\d+))$/i;
  const buttons = "button, a, [role=button]";
  const shown = (element: Element) =>
    element.checkVisibility({ visibilityProperty: true });
  /** Two buttons side by side or stacked, and at most a count such as "2 / 5" beside them. */
  const isPair = (group: Element[], rest: string) => {
    if (group.length !== 2) return false;
    if (!/^[^\d]{0,12}(\d+[^\d]{0,12}){0,2}$/.test(rest)) return false;
    if (
      group.some((button) => button.matches("[aria-expanded], [aria-haspopup]"))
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
  const isPager: PagerCheck = (region) => {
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
    if (!whole && isPair(loose, "")) return true;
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
      return isPair(group, rest.trim());
    });
  };
  (window as Window & { __loupePager?: PagerCheck }).__loupePager = isPager;
}

/** Takes the function off the window again. */
export function removePagerCheck(): void {
  delete (window as Window & { __loupePager?: PagerCheck }).__loupePager;
}
