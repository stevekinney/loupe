/** Whether a dialog, a drawer or a menu is open now. */
export type OpenCheck = (layer: Element) => boolean;

/**
 * Runs in the page. Leaves a function on the window that says whether a layer is open. A closed one often stays in the
 * page with every role it has when open: invisible, faded out, inert, or parked off screen.
 */
export function installOpenCheck(): void {
  const isOpen: OpenCheck = (layer) => {
    const shown = (element: Element) =>
      element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      });
    if (!shown(layer) || layer.closest("[inert], [aria-hidden=true]"))
      return false;
    // The dialog itself can be an empty wrapper around a fixed panel, so any box in it will do.
    return [layer, ...layer.querySelectorAll("*")].some((element) => {
      const box = element.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.right > 0 &&
        box.bottom > 0 &&
        box.left < innerWidth &&
        box.top < innerHeight &&
        shown(element)
      );
    });
  };
  (window as Window & { __loupeIsOpen?: OpenCheck }).__loupeIsOpen = isOpen;
}

/** Takes the function off the window again. */
export function removeOpenCheck(): void {
  delete (window as Window & { __loupeIsOpen?: OpenCheck }).__loupeIsOpen;
}
