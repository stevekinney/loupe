/** The one answer to whether a dialog, a drawer or a menu is open now, for every rule and capture that asks. */
import type { ElementHandle, Locator, Page } from "playwright";

export type OpenCheck = (layer: Element) => boolean;
/** The page while the check is on it. */
export type OpenCheckWindow = Window & {
  __loupeIsOpen?: OpenCheck;
  __loupeFloatingLayer?: FloatingLayerCheck;
};
/** The open floating layer that holds `element` but not `other`, or null. */
export type FloatingLayerCheck = (
  element: Element,
  other: Element,
) => Element | null;

/**
 * Runs in the page. Leaves a function on the window that says whether a layer is open. A closed one often stays in the
 * page with every role it has when open: invisible, faded out, inert, or parked off screen. Leaves another that finds
 * the open dialog or popover floating over the page around an element.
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
    const page = document.scrollingElement ?? document.documentElement;
    const isPinned = (element: Element) => {
      for (
        let node: Element | null = element;
        node;
        node = node.parentElement
      )
        if (getComputedStyle(node).position === "fixed") return true;
      return false;
    };
    // The dialog itself can be an empty wrapper around a fixed panel, so any box in it will do.
    return [layer, ...layer.querySelectorAll("*")].some((element) => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || !shown(element)) return false;
      const meets = (
        left: number,
        top: number,
        right: number,
        bottom: number,
      ) =>
        box.right > left &&
        box.bottom > top &&
        box.left < right &&
        box.top < bottom;
      if (meets(0, 0, innerWidth, innerHeight)) return true;
      // One that is part of the page can be further down it. Scrolling never brings a pinned one into view.
      return (
        meets(
          -page.scrollLeft,
          -page.scrollTop,
          page.scrollWidth - page.scrollLeft,
          page.scrollHeight - page.scrollTop,
        ) && !isPinned(element)
      );
    });
  };
  (window as OpenCheckWindow).__loupeIsOpen = isOpen;
  (window as OpenCheckWindow).__loupeFloatingLayer = (element, other) => {
    let layer: Element | null = null;
    // A dialog can float by its own position or by that of a wrapper around it, as positioning libraries build it.
    for (
      let node: Element | null = element;
      node && !node.contains(other);
      node = node.parentElement
    ) {
      if (
        node.matches(
          "dialog[open], [role=dialog], [role=alertdialog], [popover]:popover-open",
        ) &&
        isOpen(node)
      )
        layer ??= node;
      if (
        layer &&
        ["absolute", "fixed"].includes(getComputedStyle(node).position)
      )
        return layer;
    }
    return null;
  };
}

/** Takes the functions off the window again. */
export function removeOpenCheck(): void {
  delete (window as OpenCheckWindow).__loupeIsOpen;
  delete (window as OpenCheckWindow).__loupeFloatingLayer;
}

/** Runs `body` with the check on the page. */
export async function withOpenCheck<T>(
  page: Page,
  body: () => Promise<T>,
): Promise<T> {
  await page.evaluate(installOpenCheck);
  try {
    return await body();
  } finally {
    // The page can be gone by now, and the check with it.
    await page.evaluate(removeOpenCheck).catch(() => undefined);
  }
}

/** How many layers that match `selector` are open, on the whole page or in `scope`. */
export const countOpen = (
  page: Page,
  selector: string,
  scope: Locator = page.locator("html"),
): Promise<number> =>
  withOpenCheck(page, () =>
    scope.evaluate(
      (root, layers) =>
        [...root.querySelectorAll(layers)].filter((layer) =>
          (window as OpenCheckWindow).__loupeIsOpen?.(layer),
        ).length,
      selector,
    ),
  );

/** Whether this one layer is open. False when it is gone. */
export async function isLayerOpen(
  page: Page,
  layer: Locator | ElementHandle<Element>,
): Promise<boolean> {
  if ("count" in layer && (await layer.count()) === 0) return false;
  return withOpenCheck(page, () =>
    (layer as ElementHandle<Element>).evaluate(
      (element) => (window as OpenCheckWindow).__loupeIsOpen?.(element) ?? false,
    ),
  ).catch(() => false);
}
