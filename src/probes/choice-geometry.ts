// A choice can move a redundant prefix to a wholly clipped second line.
// Keep measuring the value, partially visible lines and nondecorative labels.
export function choiceGeometry() {
  return (part: Element) => {
    if (part.getAttribute("aria-hidden") !== "true" || part.childElementCount) return false;
    const row = part.parentElement;
    const value = part.nextElementSibling;
    if (!row || row.children.length !== 2 ||
        Array.from(row.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) ||
        !value?.textContent?.trim() ||
        value.getAttribute("aria-hidden") === "true" ||
        !value.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
        !row.closest('[role="combobox"],button[aria-haspopup="listbox"]')) return false;
    const style = getComputedStyle(row);
    if (!style.display.includes("flex") || style.flexWrap !== "wrap" ||
        !["hidden", "clip"].includes(style.overflowY)) return false;
    const line = row.getBoundingClientRect();
    const visible = value.getBoundingClientRect();
    return part.getBoundingClientRect().top >= line.bottom &&
      visible.height > 0 && visible.width > 0 && value.scrollHeight <= value.clientHeight + 1 &&
      visible.top >= line.top && visible.bottom <= line.bottom &&
      visible.left >= line.left && visible.right <= line.right;
  };
}
