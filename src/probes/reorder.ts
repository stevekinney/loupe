/** Runs in the page. Read the selected item and its order together, even when the move action is outside the list. */
export function reorderSnapshot([control]: Element[]) {
  if (!(control instanceof HTMLElement)) return null;
  const controlled = control.getAttribute("aria-controls");
  const group = controlled ? document.getElementById(controlled) : null;
  const action = control.getAttribute("aria-label") || control.innerText;
  const matching = [...(group ?? document).querySelectorAll<HTMLElement>(
    '[aria-pressed="true"], [aria-selected="true"]',
  )].filter((item) => {
    if (!item.checkVisibility({ visibilityProperty: true })) return false;
    if (group) return true;
    const name = (item.getAttribute("aria-label") || item.innerText)
      .replace(/^\s*(?:\d+|[A-Z])[.)]?\s+/, "").trim();
    return name && action.toLowerCase().includes(name.toLowerCase());
  });
  const selected = matching.length === 1 ? matching[0] : undefined;
  const rowSelector = 'li, [role="listitem"], [role="row"], [role="option"], tr';
  const anchor = group || !control.closest(rowSelector) ? selected ?? control : control;
  const label = (row: Element) => {
    const clone = row.cloneNode(true) as Element;
    const toggleSelector = "[aria-pressed], [aria-selected]";
    const ownName = clone.getAttribute("aria-label")?.trim();
    if (clone.matches(toggleSelector) && ownName) return ownName;
    // Repeated actions such as Favorite are not the title. Some sortable
    // tiles have no other content and use their selection button as the item.
    const toggles = clone.querySelectorAll(toggleSelector);
    for (const child of clone.querySelectorAll(
      "button, svg, [aria-hidden='true'], [role='button']",
    )) child.remove();
    const title = (clone.textContent ?? "").replace(/[⠿⋮≡☰↑↓]/g, "").replace(/\s+/g, " ").trim();
    if (title || ownName) return title || ownName;
    const toggle = toggles.length === 1 ? toggles[0] : undefined;
    return (toggle?.getAttribute("aria-label") || toggle?.textContent || "").trim();
  };
  for (let row: Element | null = anchor.closest(rowSelector) ?? anchor;
    row?.parentElement; row = row.parentElement) {
    const rows: Element[] = [...row.parentElement.children].filter((item) =>
      (row!.matches(rowSelector) ? item.matches(rowSelector) : item.tagName === row!.tagName) &&
      item.getAttribute("aria-hidden") !== "true" &&
      item.checkVisibility({ visibilityProperty: true }),
    );
    if (rows.length < 2 || !rows.includes(row)) continue;
    const names = rows.map(label);
    const index = rows.indexOf(row);
    if (!names[index] || names.some((name) => !name)) continue;
    return { index, names, reachable: control.tabIndex >= 0 };
  }
  return null;
}
