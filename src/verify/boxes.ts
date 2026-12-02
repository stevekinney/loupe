/**
 * Box maps: the position and size of every visible element, keyed by a DOM path, so a fix can be compared
 * against a fresh render of the base and every box that moved can be listed.
 */
export type Box = { x: number; y: number; width: number; height: number };
export type BoxMap = Record<string, Box>;

export type BoxChange =
  | { kind: "moved"; path: string; from: Box; to: Box }
  | { kind: "resized"; path: string; from: Box; to: Box }
  | { kind: "added"; path: string; to: Box }
  | { kind: "removed"; path: string; from: Box };

/**
 * Runs in the page. Keys each visible element by `tag:nth-of-type` steps from <body> (or from the nearest
 * element with a unique id), and records its document-relative box rounded to half a pixel.
 */
export function collectBoxes(limit: number): {
  boxes: Record<
    string,
    { x: number; y: number; width: number; height: number }
  >;
  truncated: boolean;
} {
  const round = (value: number) => Math.round(value * 2) / 2;
  const pathOf = (element: Element): string => {
    const steps: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.body) {
      if (
        current.id &&
        document.querySelectorAll(`#${CSS.escape(current.id)}`).length === 1
      ) {
        steps.unshift(`#${current.id}`);
        return steps.join(" > ");
      }
      const tag = current.tagName.toLowerCase();
      const parent: Element | null = current.parentElement;
      const index = parent
        ? [...parent.children]
            .filter((child) => child.tagName === current?.tagName)
            .indexOf(current) + 1
        : 1;
      steps.unshift(`${tag}:${index}`);
      current = parent;
    }
    return ["body", ...steps].join(" > ");
  };
  const boxes: Record<
    string,
    { x: number; y: number; width: number; height: number }
  > = {};
  let count = 0;
  for (const element of document.body.querySelectorAll("*")) {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (getComputedStyle(element).visibility === "hidden") continue;
    if (count >= limit) return { boxes, truncated: true };
    boxes[pathOf(element)] = {
      x: round(rect.left + scrollX),
      y: round(rect.top + scrollY),
      width: round(rect.width),
      height: round(rect.height),
    };
    count += 1;
  }
  return { boxes, truncated: false };
}

/** Every box that moved or changed size by at least `tolerance` pixels, plus boxes only one side has. */
export function diffBoxes(
  base: BoxMap,
  candidate: BoxMap,
  tolerance = 1,
): BoxChange[] {
  const changes: BoxChange[] = [];
  const differs = (a: number, b: number) => Math.abs(a - b) >= tolerance;
  for (const [path, from] of Object.entries(base)) {
    const to = candidate[path];
    if (!to) {
      changes.push({ kind: "removed", path, from });
      continue;
    }
    if (differs(from.width, to.width) || differs(from.height, to.height))
      changes.push({ kind: "resized", path, from, to });
    else if (differs(from.x, to.x) || differs(from.y, to.y))
      changes.push({ kind: "moved", path, from, to });
  }
  for (const [path, to] of Object.entries(candidate))
    if (!(path in base)) changes.push({ kind: "added", path, to });
  return changes;
}

const formatBox = (box: Box) =>
  `${box.width}x${box.height} at ${box.x},${box.y}`;

export function describeChange(change: BoxChange): string {
  switch (change.kind) {
    case "moved":
      return `moved ${change.path}: ${formatBox(change.from)} -> ${formatBox(change.to)}`;
    case "resized":
      return `resized ${change.path}: ${formatBox(change.from)} -> ${formatBox(change.to)}`;
    case "added":
      return `added ${change.path}: ${formatBox(change.to)}`;
    case "removed":
      return `removed ${change.path}: was ${formatBox(change.from)}`;
  }
}
