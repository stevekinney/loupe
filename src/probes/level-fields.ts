import type { Locator } from "playwright";
import type { Finding } from "./types";

/**
 * Finds a level that can only be typed (UI-308): a number field with both ends of its range set and a name such as
 * Volume or Opacity, with no slider or knob beside it. Unbounded fields are left alone, because a volume with no
 * maximum may be a measurement and not a level.
 */
export async function inspectLevelFields(
  scope: Locator,
): Promise<{ measured: number; findings: Finding[] }> {
  return await scope.evaluate((root) => {
    const level =
      /\b(?:volume|opacity|transparency|brightness|contrast|saturation|loudness|gain|balance|intensity|blur|feedback|resonance|sensitivity|wet|dry|mix)\b/i;
    const fieldSelector =
      "input:not([type]),input[type=text],input[type=number],[role=spinbutton]";
    const sliderSelector = "input[type=range],[role=slider]";
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      return (
        box.width > 1 &&
        box.height > 1 &&
        element.checkVisibility({ visibilityProperty: true })
      );
    };
    // A styled slider often hides its native input with opacity or a tiny size, and it still works.
    const rendered = (element: Element) =>
      element.checkVisibility({ visibilityProperty: true });
    const nameOf = (field: Element) => {
      const labelledBy = (field.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id ? document.getElementById(id)?.textContent : ""))
        .join(" ")
        .trim();
      return (
        labelledBy ||
        field.getAttribute("aria-label") ||
        [...((field as HTMLInputElement).labels ?? [])]
          .map((label) => label.textContent ?? "")
          .join(" ")
      )
        .replace(/\s+/g, " ")
        .trim();
    };
    const bound = (field: Element, end: "min" | "max") => {
      const value =
        field.getAttribute(end) ?? field.getAttribute(`aria-value${end}`);
      return value !== null && value.trim() !== "" && Number.isFinite(Number(value));
    };
    // Different words for one level, so a Mix field may sit beside a Dry/Wet slider.
    const levelsIn = (name: string) =>
      new Set(
        [...name.toLowerCase().matchAll(new RegExp(level, "gi"))].map(([word]) =>
          /^(?:wet|dry|mix|balance)$/.test(word)
            ? "mix"
            : /^(?:volume|loudness|gain)$/.test(word)
              ? "volume"
              : /^(?:opacity|transparency)$/.test(word)
                ? "opacity"
                : word,
        ),
      );
    const distance = (one: Element, other: Element) => {
      const a = one.getBoundingClientRect();
      const b = other.getBoundingClientRect();
      return Math.hypot(
        Math.max(0, a.left - b.right, b.left - a.right),
        Math.max(0, a.top - b.bottom, b.top - a.bottom),
      );
    };
    const unusable = (element: Element) =>
      element.matches(":disabled") ||
      element.closest("[aria-disabled=true],[inert]") !== null;
    const fields = [...root.querySelectorAll(fieldSelector)].filter(
      (field) =>
        visible(field) &&
        level.test(nameOf(field)) &&
        bound(field, "min") &&
        bound(field, "max") &&
        !field.matches("[readonly],[aria-readonly=true]") &&
        !unusable(field),
    );
    // Each slider belongs to the closest level field. One that names a level belongs only to a field for that level, and one
    // that names none has to be within 120px. Wrappers don't matter, so pairs may share one grid.
    const paired = new Set<Element>();
    for (const slider of root.querySelectorAll(sliderSelector)) {
      if (!rendered(slider) || unusable(slider)) continue;
      const sliderLevels = levelsIn(nameOf(slider));
      const candidates = fields
        .filter(
          (field) =>
            sliderLevels.size === 0 ||
            [...levelsIn(nameOf(field))].some((word) => sliderLevels.has(word)),
        )
        .map((field) => ({ field, gap: distance(field, slider) }))
        .filter(({ gap }) => sliderLevels.size > 0 || gap <= 120);
      const closest = Math.min(...candidates.map(({ gap }) => gap));
      // Equal gaps leave the owner unknown, so both fields get the benefit of the doubt.
      for (const { field, gap } of candidates)
        if (gap <= closest + 1) paired.add(field);
    }
    const findings: { message: string; element: string }[] = [];
    for (const field of fields)
      if (!paired.has(field))
        findings.push({
          element: `${field.localName} “${nameOf(field)}”`,
          message: "this level can only be typed, with no slider or knob beside it",
        });
    return { measured: fields.length, findings };
  });
}
