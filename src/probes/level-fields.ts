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
    // A styled slider often hides its native input with opacity, so only its presence matters.
    const rendered = (element: Element) => element.checkVisibility();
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
    const near = (field: Element, slider: Element) => {
      const a = field.getBoundingClientRect();
      const b = slider.getBoundingClientRect();
      return (
        Math.max(a.left - b.right, b.left - a.right) <= 120 &&
        Math.max(a.top - b.bottom, b.top - a.bottom) <= 120
      );
    };
    // A slider that names a level belongs to the field for that level. One that names none has to be close by.
    const sets = (slider: Element, field: Element, name: string) => {
      const sliderLevels = levelsIn(nameOf(slider));
      return sliderLevels.size > 0
        ? [...levelsIn(name)].some((word) => sliderLevels.has(word))
        : near(field, slider);
    };
    const findings: { message: string; element: string }[] = [];
    let measured = 0;
    for (const field of root.querySelectorAll(fieldSelector)) {
      const name = nameOf(field);
      if (
        !visible(field) ||
        !level.test(name) ||
        !bound(field, "min") ||
        !bound(field, "max") ||
        field.matches(":disabled,[readonly],[aria-readonly=true]")
      )
        continue;
      measured += 1;
      // Everything that belongs to this field alone: climb until another number or text field comes into view.
      let group: Element = field;
      while (
        group !== root &&
        group.parentElement &&
        [...group.parentElement.querySelectorAll(fieldSelector)].filter(visible)
          .length === 1
      )
        group = group.parentElement;
      if (
        ![...group.querySelectorAll(sliderSelector)].some(
          (slider) => rendered(slider) && sets(slider, field, name),
        )
      )
        findings.push({
          element: `${field.localName} “${name}”`,
          message: "this level can only be typed, with no slider or knob beside it",
        });
    }
    return { measured, findings };
  });
}
