import type { Locator } from "playwright";
import type { Finding } from "./types";

type Outcome = { measured: number; findings: Finding[] };

/**
 * Finds controls assembled from plain parts where one fitting control belongs. `color` finds a field holding a color
 * value with that color shown nowhere beside it (UI-305). `unit` finds a number and its unit drawn as two boxes
 * (UI-306). `reorder` finds rows that repeat Move up, Move down and Remove as words (UI-307).
 */
export async function inspectComposedControls(
  scope: Locator,
  kind: "color" | "unit" | "reorder",
): Promise<Outcome> {
  return await scope.evaluate((root, kind) => {
    const findings: { message: string; element: string }[] = [];
    let measured = 0;
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      return (
        box.width > 1 &&
        box.height > 1 &&
        element.checkVisibility({
          visibilityProperty: true,
          opacityProperty: true,
        })
      );
    };
    const name = (element: Element) => {
      const label =
        element.getAttribute("aria-label") ??
        (element.id
          ? document
              .querySelector(`label[for="${CSS.escape(element.id)}"]`)
              ?.textContent?.trim()
          : undefined);
      return (
        element.localName +
        (label ? ` “${label}”` : element.id ? `#${element.id}` : "")
      );
    };
    const all = <T extends Element>(selector: string) =>
      [...root.querySelectorAll<T>(selector)].filter(visible);
    const textFields =
      "input:not([type]),input[type=text],input[type=number],input[type=search],textarea";

    if (kind === "color") {
      const canvas = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      if (!canvas) return { measured, findings };
      const pixel = (color: string) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = "#000";
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
        return [...canvas.getImageData(0, 0, 1, 1).data];
      };
      const colors =
        /#[\da-f]{3,8}\b|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi;
      const written =
        /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\))$/i;
      for (const field of all<HTMLInputElement>(textFields)) {
        const value = field.value.trim();
        if (!written.test(value) || !CSS.supports("color", value)) continue;
        measured += 1;
        const wanted = pixel(value);
        const shows = (text: string) =>
          (text.match(colors) ?? []).some((color) =>
            pixel(color).every(
              (channel, index) => Math.abs(channel - wanted[index]!) <= 3,
            ),
          );
        // Everything that belongs to this field alone: climb until another text field comes into view.
        let group: Element = field;
        while (
          group.parentElement &&
          root.contains(group.parentElement) &&
          [...group.parentElement.querySelectorAll(textFields)].filter(visible)
            .length === 1
        )
          group = group.parentElement;
        const box = field.getBoundingClientRect();
        const own = [group, ...group.querySelectorAll("*")];
        // In a grid that several fields share, a field's swatch is its neighbor: on its line, with no other field between.
        for (const side of [
          "previousElementSibling",
          "nextElementSibling",
        ] as const) {
          let beside = group === root ? null : group[side];
          while (
            beside &&
            !beside.matches(textFields) &&
            !beside.querySelector(textFields)
          ) {
            const line = beside.getBoundingClientRect();
            if (line.top < box.bottom && line.bottom > box.top)
              own.push(beside, ...beside.querySelectorAll("*"));
            beside = beside[side];
          }
        }
        const shown = own.some((element) => {
          if (!visible(element)) return false;
          const near = element.getBoundingClientRect();
          // A page tinted with the color is not a sample of it, and neither is one far from the field.
          if (
            near.top > box.bottom + 120 ||
            near.bottom < box.top - 120 ||
            near.left > box.right + 120 ||
            near.right < box.left - 120 ||
            near.width * near.height > 160_000
          )
            return false;
          if (element.matches("input[type=color]"))
            return shows((element as HTMLInputElement).value);
          return ["", "::before", "::after"].some((pseudo) => {
            const style = getComputedStyle(element, pseudo || null);
            if (pseudo && ["none", "normal"].includes(style.content))
              return false;
            return (
              shows(style.backgroundColor) ||
              shows(style.backgroundImage) ||
              (element.matches("svg *") && shows(style.fill))
            );
          });
        });
        if (!shown)
          findings.push({
            element: name(field),
            message: `the field holds ${value} and shows that color nowhere beside it`,
          });
      }
      return { measured, findings };
    }

    if (kind === "unit") {
      const unit =
        /^(?:px|r?em|ch|ex|fr|%|[sld]?v(?:w|h|min|max|i|b)|m?s|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|deg|g?rad|turn|°[cf]?|mm|cm|km|m|in|ft|yd|mi|mg|kg|g|lbs?|oz|ml|l|[kmgt]i?b|bytes?|k?hz|bpm|db)$/i;
      const drawn = (element: Element) => {
        const style = getComputedStyle(element);
        return (
          ["Top", "Right", "Bottom", "Left"].filter(
            (side) =>
              parseFloat(
                style.getPropertyValue(`border-${side.toLowerCase()}-width`),
              ) > 0 &&
              !["none", "hidden"].includes(
                style.getPropertyValue(`border-${side.toLowerCase()}-style`),
              ) &&
              !/(?:, 0\)|\/ 0\)|^transparent$)/.test(
                style.getPropertyValue(`border-${side.toLowerCase()}-color`),
              ),
          ).length >= 4 || style.boxShadow !== "none"
        );
      };
      const number = /^[-+−]?(?:\d[\d.,\s]*|[.,]\d+)$/;
      // Sizes such as S, M and L read as units too, so the field has to be one for a number.
      const fields = all<HTMLInputElement>(
        "input:not([type]),input[type=text],input[type=number]",
      ).filter(
        (field) =>
          field.type === "number" ||
          ["numeric", "decimal"].includes(field.inputMode) ||
          number.test((field.value || field.placeholder).trim()),
      );
      for (const menu of all<HTMLSelectElement>("select")) {
        const options = [...menu.options].map((option) => option.text.trim());
        if (!options.length || !options.every((option) => unit.test(option)))
          continue;
        const end = menu.getBoundingClientRect();
        const partner = fields
          .map((field) => ({ field, box: field.getBoundingClientRect() }))
          .filter(({ box }) => {
            const shared =
              Math.min(box.bottom, end.bottom) - Math.max(box.top, end.top);
            const gap = Math.max(end.left - box.right, box.left - end.right);
            return (
              shared >= Math.min(box.height, end.height) / 2 &&
              gap >= -2 &&
              gap <= 32
            );
          })
          .toSorted(
            (a, b) =>
              Math.abs(end.left - a.box.right) -
              Math.abs(end.left - b.box.right),
          )[0];
        if (!partner) continue;
        measured += 1;
        const { field, box } = partner;
        const gap = Math.max(end.left - box.right, box.left - end.right);
        // One drawn frame round both, holding nothing else to fill in, makes them one control. It may be outside a
        // wrapper that only lays them out. A number with a box of its own is not joined by a card round it.
        const holdsOnlyThese = (element: Element) =>
          element.querySelectorAll("input:not([type=hidden]),select,textarea")
            .length === 2;
        let frame: Element | null = field.parentElement;
        while (
          frame &&
          (!frame.contains(menu) || (holdsOnlyThese(frame) && !drawn(frame)))
        )
          frame = frame === root ? null : frame.parentElement;
        const joined =
          !!frame && holdsOnlyThese(frame) && !drawn(menu) && !drawn(field);
        if (!joined && gap > 1)
          findings.push({
            element: name(menu),
            message: `the unit is a box of its own, ${Math.round(gap)}px from its number`,
          });
        else if (end.width > box.width)
          findings.push({
            element: name(menu),
            message: `the unit takes ${Math.round(end.width)}px and its number ${Math.round(box.width)}px`,
          });
      }
      return { measured, findings };
    }

    const verb = /^(?:move (?:up|down|left|right)|remove|delete|duplicate)$/i;
    const actions = all<HTMLElement>("button,a[href],[role=button]").filter(
      (action) => verb.test(action.innerText.trim()),
    );
    // A wrapper that shows its action and nothing else, such as one that carries a tooltip or a table cell.
    const wraps = (wrapper: Element, action: Element) =>
      ![...wrapper.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
      ) &&
      ![...wrapper.querySelectorAll("*")].some(
        (element) =>
          !element.contains(action) &&
          !action.contains(element) &&
          visible(element) &&
          (element.textContent!.trim() ||
            element.matches("button,a,input,select,textarea,svg,img")),
      );
    // A set of actions is one row's: neighbors in the same place, each perhaps in a wrapper of its own.
    const sets = new Map<Element, HTMLElement[]>();
    for (const action of actions) {
      let place = action.parentElement!;
      while (
        place !== root &&
        root.contains(place.parentElement) &&
        wraps(place, action)
      )
        place = place.parentElement!;
      sets.set(place, [...(sets.get(place) ?? []), action]);
    }
    const rows = [...sets.values()].filter((set) =>
      set.some((action) => /^move /i.test(action.innerText.trim())),
    );
    const signature = (set: HTMLElement[]) =>
      set.map((action) => action.innerText.trim().toLowerCase()).join(", ");
    const groups = new Map<string, HTMLElement[][]>();
    for (const set of rows)
      groups.set(signature(set), [...(groups.get(signature(set)) ?? []), set]);
    for (const [words, repeated] of groups) {
      if (repeated.length < 2) continue;
      measured += 1;
      const plain = repeated.filter(
        (set) =>
          set.length >= 2 &&
          set.every(
            (action) => !action.querySelector("svg,img,[class*=icon i]"),
          ),
      );
      if (plain.length >= 2)
        findings.push({
          element: name(plain[0]![0]!),
          message: `${plain.length} rows each spell out “${words}”`,
        });
    }
    // Rows whose arrows are icons are the fixed form: count them so the check is seen to have run.
    const labelled = all<HTMLElement>("button,[role=button]").filter(
      (action) =>
        !action.innerText.trim() &&
        /^move .*(?:up|down)$/i.test(action.getAttribute("aria-label") ?? ""),
    );
    if (labelled.length >= 2) measured += 1;
    return { measured, findings };
  }, kind);
}
