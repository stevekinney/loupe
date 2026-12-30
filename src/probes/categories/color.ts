import type { Locator, Page } from "playwright";
import { type OpenCheckWindow, withOpenCheck } from "../open-layers";
import { rememberScroll } from "../page-state";
import type { Finding, Probe, ProbeResult } from "../types";

type Raw = { message: string; element?: string };

function verdict(findings: Raw[], seen: number, noun: string): ProbeResult {
  if (findings.length > 0) {
    return { status: "fail", findings: findings as Finding[] };
  }
  return seen === 0
    ? { status: "not-applicable", reason: `No ${noun} in scope.` }
    : { status: "pass" };
}

/**
 * One pass of the text-over-image measurement at the current viewport width. The text is made transparent with
 * inline styles (a style tag could be blocked by a page's content security policy), the box it occupied is
 * screenshotted, and the contrast between the real text color and the lightest and darkest pixels behind it is
 * the worst case.
 */
async function measureTextOverImage(
  page: Page,
  scope: Locator,
): Promise<{ findings: Raw[]; seen: number; unmeasured?: boolean }> {
  const candidates = await scope.evaluate((root) => {
    const hasMediaBehind = (element: HTMLElement, rect: DOMRect) => {
      let image = false;
      let gradient = false;
      let inheritedTextPaint = false;
      const ownStyle = getComputedStyle(element);
      const ownTextPaint =
        ownStyle.backgroundClip === "text" ||
        ownStyle.getPropertyValue("-webkit-background-clip") === "text";
      for (
        let ancestor: HTMLElement | null = element;
        ancestor;
        ancestor = ancestor.parentElement
      ) {
        const style = getComputedStyle(ancestor);
        // Clipped labels remain in layout but paint no text over the image.
        if ((["absolute", "fixed"].includes(style.position) && style.clip === "rect(0px, 0px, 0px, 0px)") ||
            /^inset\((?:50|100)%\)$/.test(style.clipPath)) return 0;
        const value = style.backgroundImage;
        const textPaint =
          style.backgroundClip === "text" ||
          style.getPropertyValue("-webkit-background-clip") === "text";
        if (textPaint) {
          if (ancestor !== element) inheritedTextPaint = true;
          continue;
        }
        if (value === "none") continue;
        if (value.includes("url(")) image = true;
        else gradient = true;
      }
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) {
        const hit = document
          .elementsFromPoint(x, y)
          .some(
            (other) =>
              other !== element &&
              !other.contains(element) &&
              !element.contains(other) &&
              other.matches("img, video, picture, canvas"),
          );
        if (hit) image = true;
      }
      return image ? 2 : gradient || ownTextPaint || inheritedTextPaint ? 1 : 0;
    };
    const found: { element: HTMLElement; priority: number }[] = [];
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.closest("script, style, svg")) continue;
      if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const hasText = [...element.childNodes].some(
        (child) =>
          child.nodeType === Node.TEXT_NODE &&
          (child.textContent ?? "").trim() !== "",
      );
      if (!hasText) continue;
      const priority = hasMediaBehind(element, element.getBoundingClientRect());
      if (priority > 0) found.push({ element, priority });
    }
    // Real images and video first, then gradients, then document order, capped to keep the screenshots few.
    found.sort((a, b) => b.priority - a.priority);
    return found.slice(0, 12).map(({ element }, index) => {
      element.setAttribute("data-loupe-text", String(index));
      const style = getComputedStyle(element);
      const own = [...element.childNodes].find(
        (child) =>
          child.nodeType === Node.TEXT_NODE &&
          (child.textContent ?? "").trim() !== "",
      );
      let paint = style.backgroundImage;
      let fallback = style.backgroundColor;
      let depth = 0;
      let gradientText =
        style.backgroundClip === "text" ||
        style.getPropertyValue("-webkit-background-clip") === "text";
      if (!gradientText) {
        for (let owner = element.parentElement; owner; owner = owner.parentElement) {
          depth++;
          const ownerStyle = getComputedStyle(owner);
          const textPaint =
            ownerStyle.backgroundClip === "text" ||
            ownerStyle.getPropertyValue("-webkit-background-clip") === "text";
          if (textPaint) {
            paint = ownerStyle.backgroundImage;
            fallback = ownerStyle.backgroundColor;
            gradientText = true;
            break;
          }
        }
      }
      return {
        index,
        color: style.getPropertyValue("-webkit-text-fill-color") || style.color,
        paint, fallback, depth,
        gradientText,
        size: parseFloat(style.fontSize),
        weight: parseInt(style.fontWeight, 10) || 400,
        label: (own?.textContent ?? "").trim().slice(0, 30),
      };
    });
  });
  if (candidates.length === 0) return { findings: [], seen: 0 };

  const findings: Raw[] = [];
  let unmeasured = false;
  let measuredCount = 0;
  // Make every piece of text under the scope transparent so the screenshot shows only what is behind it.
  await scope.evaluate((root, candidates) => {
    const saved: [HTMLElement, string[]][] = [];
    const properties = ["color", "-webkit-text-fill-color", "text-shadow", "background-image", "background-color"];
    const elements = new Set([root as HTMLElement, ...root.querySelectorAll<HTMLElement>("*")]);
    // A scoped descendant may inherit its gradient from outside the selection.
    // The baseline needs that paint removed too, or it contains the glyphs.
    for (const { gradientText, index, depth } of candidates) {
      if (!gradientText) continue;
      let owner = root.querySelector<HTMLElement>(`[data-loupe-text="${index}"]`);
      for (let i = 0; owner && i < depth; i++) owner = owner.parentElement;
      if (owner) elements.add(owner);
    }
    for (const element of elements) {
      if (!element.style) continue;
      saved.push([
        element,
        properties.flatMap((property) => [
          element.style.getPropertyValue(property),
          element.style.getPropertyPriority(property),
        ]),
      ]);
      if (getComputedStyle(element).backgroundClip === "text") {
        // Both the image and its fallback color are clipped to glyphs.
        element.style.setProperty("background-image", "none", "important");
        element.style.setProperty("background-color", "transparent", "important");
      }
      if (!root.contains(element)) continue;
      element.style.setProperty("color", "transparent", "important");
      element.style.setProperty(
        "-webkit-text-fill-color",
        "transparent",
        "important",
      );
      element.style.setProperty("text-shadow", "none", "important");
    }
    (window as unknown as { __loupeSaved?: typeof saved }).__loupeSaved = saved;
    // Skip any color transition so the text is transparent in the very next frame.
    for (const animation of document.getAnimations()) {
      try {
        animation.finish();
      } catch {
        // An infinite animation has no end to jump to.
      }
    }
  }, candidates);
  try {
    for (const candidate of candidates) {
      const geometry = await scope.evaluate((root, index) => {
        const element = root.querySelector<HTMLElement>(
          `[data-loupe-text="${index}"]`,
        );
        if (!element) return null;
        element.scrollIntoView({
          block: "center",
          inline: "center",
          behavior: "instant",
        });
        // A text range can paint beyond its owner's border box. Only intersect
        // it with the viewport and scrollports that actually clip each axis.
        const visible = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        for (let box: HTMLElement | null = element; box; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (style.display === "contents" || style.display === "inline") continue;
          const paint = /\b(paint|content|strict)\b/.test(style.contain);
          const clipsX = paint || style.overflowX !== "visible";
          const clipsY = paint || style.overflowY !== "visible";
          if (!clipsX && !clipsY) continue;
          const rect = box.getBoundingClientRect();
          // DOMRects include transforms. Client dimensions exclude borders
          // and scrollbar gutters and are reported in untransformed pixels.
          if (clipsX) {
            const scale = box.offsetWidth ? rect.width / box.offsetWidth : 1;
            const left = rect.left + box.clientLeft * scale;
            visible.left = Math.max(visible.left, left);
            visible.right = Math.min(visible.right, left + box.clientWidth * scale);
          }
          if (clipsY) {
            const scale = box.offsetHeight ? rect.height / box.offsetHeight : 1;
            const top = rect.top + box.clientTop * scale;
            visible.top = Math.max(visible.top, top);
            visible.bottom = Math.min(visible.bottom, top + box.clientHeight * scale);
          }
        }
        const range = document.createRange();
        const fragments: { x: number; y: number; width: number; height: number }[] = [];
        for (const child of element.childNodes) {
          if (
            child.nodeType !== Node.TEXT_NODE ||
            !(child.textContent ?? "").trim()
          )
            continue;
          range.selectNodeContents(child);
          for (const rect of range.getClientRects()) {
            if (rect.width === 0 || rect.height === 0) continue;
            // Inward rounding keeps fractional edges from admitting a pixel
            // in which the browser drew neither the label nor its fill.
            const x = Math.ceil(Math.max(visible.left, rect.left));
            const y = Math.ceil(Math.max(visible.top, rect.top));
            const fragmentRight = Math.floor(Math.min(visible.right, rect.right));
            const fragmentBottom = Math.floor(Math.min(visible.bottom, rect.bottom));
            if (fragmentRight - x >= 1 && fragmentBottom - y >= 1) {
              fragments.push({
                x,
                y,
                width: fragmentRight - x,
                height: fragmentBottom - y,
              });
            }
          }
        }
        if (!fragments.length) return null;
        const x = Math.min(...fragments.map(r => r.x));
        const y = Math.min(...fragments.map(r => r.y));
        const width = Math.max(...fragments.map(r => r.x + r.width)) - x;
        const height = Math.max(...fragments.map(r => r.y + r.height)) - y;
        return { box: { x, y, width, height }, fragments };
      }, candidate.index);
      if (!geometry) continue;
      const clips = candidate.gradientText ? geometry.fragments : [geometry.box];
      const baseline = [] as { base64: string; ink?: string }[];
      for (const clip of clips) {
        baseline.push({
          base64: (await page.screenshot({ clip })).toString("base64"),
        });
      }
      if (candidate.gradientText) {
        // Ask the browser to paint the gradient over the same pixels without
        // its glyph mask. Endpoints alone miss low-contrast interpolated colors.
        const element = scope.locator(`[data-loupe-text="${candidate.index}"]`);
        const saved = await element.evaluate((text, { paint, fallback, depth, color }) => {
          let owner: HTMLElement | null = text as HTMLElement;
          for (let i = 0; owner && i < depth; i++) owner = owner.parentElement;
          if (!owner) return null;
          const previous = { owner: owner.style.cssText, text: text.style.cssText };
          owner.style.setProperty("transition", "none", "important");
          owner.style.setProperty("background-clip", "border-box", "important");
          owner.style.setProperty("background-color", fallback, "important");
          owner.style.setProperty("background-image", paint, "important");
          // Paint the fill above the gradient but inside the text element's
          // compositing group. The browser applies fill alpha, then the element
          // and ancestor opacities once, including when a child overrides fill.
          text.style.setProperty("transition", "none", "important");
          text.style.setProperty("box-shadow", `inset 0 0 0 100vmax ${color}`, "important");
          return previous;
        }, candidate);
        try {
          if (saved === null) {
            unmeasured = true;
            continue;
          }
          for (let index = 0; index < baseline.length; index++) {
            baseline[index]!.ink = (await page.screenshot({ clip: clips[index]! })).toString("base64");
          }
        } finally {
          if (saved !== null) await element.evaluate((text, { previous, depth }) => {
            let owner: HTMLElement | null = text as HTMLElement;
            for (let i = 0; owner && i < depth; i++) owner = owner.parentElement;
            text.style.cssText = previous.text;
            if (owner) owner.style.cssText = previous.owner;
          }, { previous: saved, depth: candidate.depth });
        }
      }
      const measured = await page.evaluate(
        async ({ samples, color }) => {
          let worstOverall = Infinity;
          for (const { base64, ink } of samples) {
            // Decode the captured bytes directly. A page may legitimately forbid
            // data: image sources. Its content security policy stays in force.
            const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
            const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d", {
              willReadFrequently: true,
            });
            if (!context) return null;
            context.drawImage(image, 0, 0);
            image.close();
            const toLinear = (value: number) => {
              const channel = value / 255;
              return channel <= 0.04045
                ? channel / 12.92
                : ((channel + 0.055) / 1.055) ** 2.4;
            };
            const luminance = (r: number, g: number, b: number) =>
              0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
            const swatch = document
              .createElement("canvas")
              .getContext("2d", { willReadFrequently: true });
            if (!swatch) return null;
            const data = context.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            ).data;
            if (ink) {
              const pixels = Uint8Array.from(atob(ink), c => c.charCodeAt(0));
              const foreground = await createImageBitmap(new Blob([pixels], { type: "image/png" }));
              context.drawImage(foreground, 0, 0);
              foreground.close();
              const painted = context.getImageData(0, 0, canvas.width, canvas.height).data;
              let worst = Infinity;
              for (let offset = 0; offset < data.length; offset += 4) {
                const a = luminance(data[offset]!, data[offset + 1]!, data[offset + 2]!);
                const b = luminance(painted[offset]!, painted[offset + 1]!, painted[offset + 2]!);
                worst = Math.min(worst, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
              }
              worstOverall = Math.min(worstOverall, worst);
              continue;
            }
            let lightest = { value: -1, r: 0, g: 0, b: 0 };
            let darkest = { value: 2, r: 0, g: 0, b: 0 };
            for (let offset = 0; offset < data.length; offset += 4) {
              const r = data[offset] ?? 0;
              const g = data[offset + 1] ?? 0;
              const b = data[offset + 2] ?? 0;
              const value = luminance(r, g, b);
              if (value > lightest.value) lightest = { value, r, g, b };
              if (value < darkest.value) darkest = { value, r, g, b };
            }
            const contrastOver = (paintColor: string, pixel: typeof lightest) => {
              swatch.clearRect(0, 0, 1, 1);
              swatch.fillStyle = paintColor;
              swatch.fillRect(0, 0, 1, 1);
              const [tr = 0, tg = 0, tb = 0, ta = 255] = swatch.getImageData(0, 0, 1, 1).data;
              const alpha = ta / 255;
              const blended = luminance(tr * alpha + pixel.r * (1 - alpha), tg * alpha + pixel.g * (1 - alpha), tb * alpha + pixel.b * (1 - alpha));
              return (Math.max(blended, pixel.value) + 0.05) / (Math.min(blended, pixel.value) + 0.05);
            };
            const worst = Math.min(contrastOver(color, lightest), contrastOver(color, darkest));
            worstOverall = Math.min(worstOverall, worst);
          }
          return Number.isFinite(worstOverall) ? { worst: worstOverall } : null;
        },
        {
          samples: baseline,
          color: candidate.color,
        },
      );
      if (!measured) {
        unmeasured = true;
        continue;
      }
      measuredCount++;
      const large =
        candidate.size >= 24 ||
        (candidate.size >= 18.66 && candidate.weight >= 700);
      const limit = large ? 3 : 4.5;
      if (measured.worst < limit) {
        findings.push({
          message: `worst-case contrast ${measured.worst.toFixed(2)}:1 < ${limit}:1 for "${candidate.label}" (${candidate.size}px${large ? ", large" : ""}) over its background`,
          element: `text "${candidate.label}"`,
        });
      }
    }
  } finally {
    await scope.evaluate((root) => {
      const holder = window as unknown as {
        __loupeSaved?: [HTMLElement, string[]][];
      };
      const properties = ["color", "-webkit-text-fill-color", "text-shadow", "background-image", "background-color"];
      for (const [element, values] of holder.__loupeSaved ?? []) {
        properties.forEach((property, index) => {
          const value = values[index * 2] ?? "";
          if (value)
            element.style.setProperty(
              property,
              value,
              values[index * 2 + 1] ?? "",
            );
          else element.style.removeProperty(property);
        });
      }
      holder.__loupeSaved = undefined;
      root
        .querySelectorAll("[data-loupe-text]")
        .forEach((element) => element.removeAttribute("data-loupe-text"));
    });
  }
  return { findings, seen: measuredCount, unmeasured };
}

export const probes: Probe[] = [
  {
    id: "UI-300",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        let unknownPaint = false;
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const strokes = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!canvas || !strokes) return { findings, seen, unknownPaint: true };
        strokes.canvas.width = strokes.canvas.height = canvas.canvas.width = canvas.canvas.height = 1;
        const color = (value: string) => {
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = "transparent";
          canvas.fillStyle = value;
          canvas.fillRect(0, 0, 1, 1);
          return [...canvas.getImageData(0, 0, 1, 1).data];
        };
        // Composite from the panel out. A parent's opacity applies once to its
        // entire painted subtree, including the foreground edge and child fills.
        const backdrop = (node: Element | null, edge?: number[]): number[] | null => {
          canvas.save();
          canvas.clearRect(0, 0, 1, 1);
          if (edge) canvas.putImageData(new ImageData(new Uint8ClampedArray(edge), 1, 1), 0, 0);
          for (let surface = node; surface; surface = surface.parentElement) {
            const style = getComputedStyle(surface);
            // A background image can change every pixel. A solid foreground layer
            // completely covering the image is the only safe color-only comparison.
            if (style.backgroundImage !== "none" && canvas.getImageData(0, 0, 1, 1).data[3] !== 255) {
              canvas.restore();
              return null;
            }
            canvas.globalCompositeOperation = "destination-over";
            canvas.fillStyle = style.backgroundColor;
            canvas.fillRect(0, 0, 1, 1);
            if (Number(style.opacity) < 1) {
              canvas.globalCompositeOperation = "destination-in";
              canvas.fillStyle = "rgba(0,0,0," + style.opacity + ")";
              canvas.fillRect(0, 0, 1, 1);
            }
          }
          canvas.globalCompositeOperation = "destination-over";
          canvas.fillStyle = "white";
          canvas.fillRect(0, 0, 1, 1);
          canvas.restore();
          return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        };
        const luminance = (rgb: number[]) => rgb.reduce((sum, value, index) => {
          const channel = value / 255;
          return sum + (index === 0 ? 0.2126 : index === 1 ? 0.7152 : 0.0722) * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
        }, 0);
        const contrast = (a: number[], b: number[]) => {
          const x = luminance(a), y = luminance(b);
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        };
        const shadowEdges = (element: Element): number[][] => {
          // Check the same continuous stroke whether the box or a full-size
          // pseudo-element paints it. Ancestor opacity is applied by backdrop.
          const layers: { opacity: number; strokes: { width: number; paint: string }[] }[] = [];
          const widths = new Set<number>();
          for (const layer of ["::after", "::before", null]) {
            const style = getComputedStyle(element, layer);
            if (!style.boxShadow.includes("inset")) continue;
            if (layer && (style.content === "none" || style.content === "normal" ||
              style.display === "none" || style.visibility !== "visible" ||
              Number(style.opacity) === 0 || style.position !== "absolute" ||
              [style.left, style.right, style.top, style.bottom].some((edge) => !Number.isFinite(parseFloat(edge)) || Math.abs(parseFloat(edge)) > 2))) continue;
            const paints: { width: number; paint: string }[] = [];
            for (const shadow of style.boxShadow.split(/,\s*(?![^(]*\))/)) {
              if (!shadow.includes("inset")) continue;
              const match = shadow.match(/(?:rgba?|color|oklch|oklab|lab|lch|hsl|hwb)\([^)]*\)/i);
              if (!match) continue;
              const lengths = shadow.replace(match[0], "").match(/-?[\d.]+px/g)?.map(parseFloat) ?? [];
              if (lengths.length < 4 || lengths[0] !== 0 || lengths[1] !== 0 || lengths[2] !== 0 || (lengths[3] ?? 0) < 1) continue;
              const width = lengths[3]!;
              if (!color(match[0])[3]) continue;
              paints.push({ width, paint: match[0] });
              widths.add(width);
            }
            if (paints.length) layers.push({ opacity: layer ? Number(style.opacity) : 1, strokes: paints });
          }
          // Between two spread widths the same strokes overlap. Sample each
          // exposed band once, keeping the narrower strokes out of wider bands.
          const bands: number[][] = [];
          for (const width of widths) {
            strokes.clearRect(0, 0, 1, 1);
            strokes.globalCompositeOperation = "destination-over";
            for (const layer of layers) {
              canvas.save();
              canvas.clearRect(0, 0, 1, 1);
              canvas.globalCompositeOperation = "destination-over";
              for (const stroke of layer.strokes) {
                if (stroke.width < width) continue;
                canvas.fillStyle = stroke.paint;
                canvas.fillRect(0, 0, 1, 1);
              }
              canvas.restore();
              strokes.globalAlpha = layer.opacity;
              strokes.drawImage(canvas.canvas, 0, 0);
            }
            const ink = [...strokes.getImageData(0, 0, 1, 1).data];
            if (ink[3]) bands.push(ink);
          }
          return bands;
        };
        const hasEdge = (element: Element) => {
          const style = getComputedStyle(element);
          const values = style as unknown as Record<string, string>;
          return ["Top", "Right", "Bottom", "Left"].some((side) => values[`border${side}Style`] !== "none" && parseFloat(values[`border${side}Width`] ?? "0") >= 1 && (color(values[`border${side}Color`] ?? "transparent")[3] ?? 0) > 0) || shadowEdges(element).length > 0;
        };
        const owns = (wrapper: Element, child: Element, pre: Element) => {
          const box = wrapper.getBoundingClientRect(), inside = child.getBoundingClientRect();
          const style = getComputedStyle(wrapper);
          const inset = (value: string) => parseFloat(value) || 0;
          // A language label and copy action can share the panel's fill. Measure
          // that panel against its surroundings, not its viewport against itself.
          let extraHeight = 0;
          let extraWidth = 0;
          if (wrapper.children.length > 1 || wrapper.textContent?.trim() !== pre.textContent?.trim()) {
            if ([...wrapper.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) return false;
            const codeCopy = (name: string) => /^copy\b.*\bcode\b/i.test(name.trim());
            const copy = [...wrapper.querySelectorAll('button, [role="button"]')].some((action) => codeCopy(action.getAttribute("aria-label") || action.textContent || action.getAttribute("title") || ""));
            for (const sibling of wrapper.children) {
              if (sibling === child) continue;
              const action = sibling.matches('button, [role="button"]') ? sibling : sibling.querySelector('button, [role="button"]');
              const name = action?.getAttribute("aria-label") || action?.textContent || action?.getAttribute("title") || "";
              const numbers = sibling.getAttribute("aria-hidden") === "true" && /^[\d\s]+$/.test(sibling.textContent ?? "");
              const toolbar = sibling.matches('[role="toolbar"], figcaption');
              // A copy control over the sample or in its full-width heading can
              // name the data. An adjacent rail still needs an explicit code link.
              const bounds = sibling.getBoundingClientRect();
              const overSample = getComputedStyle(sibling).position === "absolute" &&
                bounds.top >= inside.top - 1 && bounds.bottom <= inside.bottom + 1;
              const heading = bounds.bottom <= inside.top + 2 &&
                Math.abs(bounds.width - inside.width) <= 2;
              const embeddedCopy = () => {
                if (!action || !/^copy\b/i.test(name.trim()) || !(heading || overSample) ||
                    bounds.left < inside.left - 1 || bounds.right > inside.right + 1) return false;
                if (sibling === action) return true;
                // Only a language tag may accompany the single action. A
                // heading with its own navigation belongs to another surface.
                const other = sibling.cloneNode(true) as Element;
                other.querySelector('button, [role="button"]')?.remove();
                for (const tooltip of other.querySelectorAll('[role="tooltip"][aria-hidden="true"]'))
                  tooltip.remove();
                return !other.querySelector('button, [role="button"], a[href], input, select, textarea') &&
                  /^\S*$/.test(other.textContent?.trim() ?? "");
              };
              const bar = (toolbar && !action) || codeCopy(name) || embeddedCopy() ||
                (toolbar && /^copy$/i.test(name.trim()));
              const label = copy && sibling.matches("span") && !sibling.children.length && (sibling.textContent?.trim().length ?? 0) <= 20;
              if (!numbers && !bar && !label) return false;
              if (sibling.matches("article, section, p, pre") || sibling.querySelector("p, pre, article, section, ul, ol, table")) return false;
              if (bounds.height <= 0) return false;
              if (bounds.bottom <= inside.top + 2) extraHeight += bounds.height;
              else if (!numbers && !label && getComputedStyle(sibling).position !== "absolute" && getComputedStyle(sibling).float === "none") return false;
              if (bar && getComputedStyle(sibling).position === "absolute" && bounds.bottom > inside.top && bounds.top < inside.bottom) {
                const left = box.left + inset(style.borderLeftWidth) + inset(style.paddingLeft);
                const right = box.right - inset(style.borderRightWidth) - inset(style.paddingRight);
                if (Math.abs(bounds.left - inside.right) <= 2 && Math.abs(bounds.right - right) <= 2) extraWidth += bounds.width;
                else if (Math.abs(bounds.right - inside.left) <= 2 && Math.abs(bounds.left - left) <= 2) extraWidth += bounds.width;
              }
            }
          }
          return box.height <= extraHeight + inside.height + inset(style.paddingTop) + inset(style.paddingBottom) + inset(style.borderTopWidth) + inset(style.borderBottomWidth) + 2 &&
            box.width <= extraWidth + inside.width + inset(style.paddingLeft) + inset(style.paddingRight) + inset(style.borderLeftWidth) + inset(style.borderRightWidth) + 2;
        };
        // Scope selects the code. Its painted frame and backdrop can be outside it.
        for (const pre of root.matches("pre") ? [root] : root.querySelectorAll("pre")) {
          if (!pre.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || !pre.textContent?.trim()) continue;
          // Only a block containing the whole sample can own the output surface.
          // Inline syntax highlighting is part of its content.
          const child = pre.querySelector(":scope > code:only-child");
          const surface = child && child.textContent?.trim() === pre.textContent?.trim() &&
            child.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
            ["block", "flow-root", "grid", "flex"].includes(getComputedStyle(child).display) &&
            (getComputedStyle(child).backgroundImage !== "none" || color(getComputedStyle(child).backgroundColor)[3] !== 0 || hasEdge(child))
            ? child : pre;
          let panel: Element = surface;
          while (panel.parentElement && panel.parentElement !== document.body && getComputedStyle(panel).backgroundImage === "none" && color(getComputedStyle(panel).backgroundColor)[3] === 0 && !hasEdge(panel) && owns(panel.parentElement, panel, pre)) panel = panel.parentElement;
          if (!panel.parentElement) continue;
          if (getComputedStyle(panel).backgroundImage === "none" && color(getComputedStyle(panel).backgroundColor)[3] === 0 && !hasEdge(panel)) continue;
          const initial = getComputedStyle(panel).backgroundColor;
          let contained = panel;
          for (let ancestor: Element | null = panel.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
            if (!owns(ancestor, contained, pre)) break;
            contained = ancestor;
            const fill = color(getComputedStyle(ancestor).backgroundColor);
            if ((fill[3] ?? 0) === 0) {
              if (hasEdge(ancestor)) { panel = ancestor; break; }
              continue;
            }
            if (getComputedStyle(ancestor).backgroundColor !== initial) break;
            if (hasEdge(ancestor) || !hasEdge(panel)) panel = ancestor;
          }
          if (!panel.parentElement) continue;
          const box = panel.getBoundingClientRect();
          if (box.width <= 1 || box.height <= 1) continue;
          const outside = backdrop(panel.parentElement);
          const inside = backdrop(surface);
          if (!inside || !outside) { unknownPaint = true; continue; }
          const style = getComputedStyle(panel);
          const border = ["Top", "Right", "Bottom", "Left"].map((side) => {
            const values = style as unknown as Record<string, string>;
            if (values[`border${side}Style`] === "none" || parseFloat(values[`border${side}Width`] ?? "0") < 1) return 1;
            const edge = backdrop(panel, color(values[`border${side}Color`] ?? "transparent"));
            return edge ? contrast(edge, outside) : null;
          });
          const shadows = shadowEdges(panel).map((ink) => backdrop(panel, ink));
          if (shadows.includes(null) || border.includes(null)) { unknownPaint = true; continue; }
          seen++;
          const shadowRatio = Math.max(1, ...shadows.map((shadow) => contrast(shadow!, outside)));
          const fillRatio = contrast(inside, outside), edgeRatio = Math.max(Math.min(...border.filter((edge) => edge !== null)), shadowRatio);
          if (fillRatio < 1.2 && edgeRatio < 1.5) findings.push({ element: panel.tagName.toLowerCase(), message: `inset code panel fill is ${fillRatio.toFixed(2)}:1 against its surroundings and its weakest border is ${edgeRatio.toFixed(2)}:1` });
        }
        return { findings, seen, unknownPaint };
      });
      if (out.unknownPaint && !out.findings.length) return { status: "not-verified", reason: "Could not measure the panel colors from solid paint alone." };
      return verdict(out.findings, out.seen, "inset code panel");
    },
  },
  {
    id: "UI-032",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The probe flags the defect stage, but the fixed stage still fails the stated threshold: its 18px bold title is below the 18.66px large-text size, so it needs 4.5:1 against the lightest pixel in its box, and the scrim fades out above the title, so the lightest sampled pixel is barely darkened. Only its 12px subtitle passes. The check also repeats at each viewport width where the crop changes, which a fixed-width stage cannot do.",
    },
    async run({ page, scope, mode }) {
      const viewport = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
      }));
      // Bringing text into view scrolls every box around it, a clipping frame as well as the window.
      const restoreScroll = await rememberScroll(page);
      // The image crop changes with the viewport, so a real page is measured at phone, tablet and desktop widths.
      const widths: (number | null)[] =
        mode === "page" ? [375, 768, 1280] : [null];
      const findings: Raw[] = [];
      let seen = 0;
      let unmeasured = false;
      try {
        for (const width of widths) {
          if (width !== null) {
            await page.setViewportSize({ width, height: viewport.height });
            await page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() => resolve()),
                ),
            );
          }
          const pass = await measureTextOverImage(page, scope);
          seen += pass.seen;
          if (pass.unmeasured) unmeasured = true;
          for (const finding of pass.findings) {
            findings.push(
              width === null
                ? finding
                : {
                    ...finding,
                    message: `${finding.message} at ${width}px viewport`,
                  },
            );
          }
        }
      } finally {
        if (mode === "page") {
          await page.setViewportSize({
            width: viewport.width,
            height: viewport.height,
          });
        }
        await restoreScroll();
      }
      if (unmeasured && !findings.length)
        return { status: "not-verified", reason: "Could not resolve the text paint against its background." };
      return verdict(
        findings,
        seen,
        "text over a background image, img or video",
      );
    },
  },
  {
    id: "UI-037",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const swatch = document
          .createElement("canvas")
          .getContext("2d", { willReadFrequently: true });
        const normalize = (css: string) => {
          if (!swatch) return css;
          swatch.clearRect(0, 0, 1, 1);
          swatch.fillStyle = "#000";
          swatch.fillStyle = css;
          swatch.fillRect(0, 0, 1, 1);
          if (!swatch.getImageData(0, 0, 1, 1).data[3]) return null;
          // Distinguish pigments, not opacity states. Reading a translucent
          // pixel back as 8-bit RGB rounds each premultiplied channel twice.
          swatch.fillStyle = `rgb(from ${css} r g b / 1)`;
          swatch.fillRect(0, 0, 1, 1);
          const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
          return `rgb(${r},${g},${b})`;
        };
        const colors = new Map<string, number>();
        let seen = 0;
        for (const button of root.querySelectorAll<HTMLElement>(
          "button, [role=button], input[type=button], input[type=submit]",
        )) {
          if (!button.checkVisibility()) continue;
          // A disabled button is a state of a button, not another button style, so its washed-out fill is not counted.
          if (
            (button as HTMLButtonElement).disabled ||
            button.getAttribute("aria-disabled") === "true"
          )
            continue;
          const rectangle = button.getBoundingClientRect();
          const label = (button.textContent ?? "").trim();
          const semanticState =
            button.hasAttribute("aria-pressed") ||
            button.hasAttribute("aria-selected") ||
            button.hasAttribute("aria-checked") ||
            button.hasAttribute("aria-current") ||
            ["tab", "radio", "checkbox", "switch"].includes(
              button.getAttribute("role") ?? "",
            );
          // Toggle/state controls intentionally use a selected color, while a
          // labeled square button with no text is a color swatch rather than an
          // action style. Neither should inflate the action palette.
          if (
            semanticState ||
            (!label &&
              rectangle.width > 1 &&
              rectangle.height > 1 &&
              rectangle.width <= 48 &&
              rectangle.height <= 48 &&
              Math.abs(rectangle.width - rectangle.height) <= 2 &&
              !button.querySelector("svg, img") &&
              (button.hasAttribute("aria-label") ||
                button.hasAttribute("title")))
          )
            continue;
          seen++;
          const background = getComputedStyle(button).backgroundColor;
          const match = /rgba?\(([^)]+)\)/.exec(background);
          const alpha = match ? (match[1]?.split(/[ ,/]+/)[3] ?? "1") : "1";
          if (match && parseFloat(alpha) === 0) continue;
          const key = normalize(background);
          if (key) colors.set(key, (colors.get(key) ?? 0) + 1);
        }
        // Neutral fills a step apart (a surface and the raised surface on it) read as one color.
        const channels = (key: string) => key.match(/\d+/g)!.map(Number);
        const neutral = (key: string) => Math.max(...channels(key)) - Math.min(...channels(key)) <= 20;
        const distinct: string[] = [];
        for (const key of colors.keys()) {
          const same = distinct.some((other) => neutral(key) && neutral(other) &&
            channels(key).every((value, index) => Math.abs(value - channels(other)[index]!) <= 16));
          if (!same) distinct.push(key);
        }
        return { seen, colors: distinct };
      });
      if (out.seen === 0)
        return {
          status: "not-applicable",
          reason: "No visible buttons in scope.",
        };
      return out.colors.length > 3
        ? {
            status: "fail",
            findings: [
              {
                message: `${out.colors.length} distinct button background colors > 3 (${out.colors.join(", ")})`,
              },
            ],
          }
        : { status: "pass" };
    },
  },
  {
    id: "UI-038",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      if (mode === "page") await page.emulateMedia({ colorScheme: "light" });
      const light = await scope.evaluateHandle((root, pageMode) => {
        const colors = new WeakMap<Element, { background: string; foreground: string }>();
        // A page the person fixed to dark ignores the light emulation, so an inversion it draws on
        // purpose has no light version to be compared with. Ask the page itself for one.
        const page = document.documentElement;
        const fixed = pageMode && getComputedStyle(page).colorScheme === "dark";
        const written = page.getAttribute("style");
        if (fixed) {
          page.style.setProperty("color-scheme", "light", "important");
          getComputedStyle(document.body).backgroundColor;
        }
        for (const transition of document.getAnimations()) {
          if (transition instanceof CSSTransition) transition.finish();
        }
        for (const node of root.querySelectorAll("*")) {
          const style = getComputedStyle(node);
          colors.set(node, { background: style.backgroundColor, foreground: style.color });
        }
        if (fixed) {
          // Chromium writes the attribute lazily: reading it first is what lets it be removed.
          page.getAttribute("style");
          if (written === null) page.removeAttribute("style");
          else page.setAttribute("style", written);
        }
        return colors;
      }, mode === "page");
      try {
        if (mode === "page") await page.emulateMedia({ colorScheme: "dark" });
        const out = await scope.evaluate((root, before) => {
          const swatch = document
            .createElement("canvas")
            .getContext("2d", { willReadFrequently: true });
          const toLinear = (value: number) => {
            const channel = value / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          };
          const parse = (css: string) => {
            if (!swatch) return null;
            swatch.clearRect(0, 0, 1, 1);
            swatch.fillStyle = "#000";
            swatch.fillStyle = css;
            swatch.fillRect(0, 0, 1, 1);
            const [r = 0, g = 0, b = 0, a = 0] = swatch.getImageData(
              0,
              0,
              1,
              1,
            ).data;
            return {
              alpha: a / 255,
              luminance:
                0.2126 * toLinear(r) +
                0.7152 * toLinear(g) +
                0.0722 * toLinear(b),
            };
          };
          const opaqueSurface = (element: Element | null) => {
            for (let node = element; node; node = node.parentElement) {
              const parsed = parse(getComputedStyle(node).backgroundColor);
              if (parsed && parsed.alpha >= 0.99) return parsed.luminance;
            }
            return null;
          };
          const findings: { message: string; element: string }[] = [];
          let seen = 0;
          let indicators = 0;
          // Force the new scheme through style resolution before enumerating
          // transitions, including a round trip that started in dark mode.
          void getComputedStyle(document.body).backgroundColor;
          for (const transition of document.getAnimations()) {
            if (transition instanceof CSSTransition) transition.finish();
          }
          for (const element of root.querySelectorAll<HTMLElement>("*")) {
            if (
              element.matches("img, video, canvas, svg, picture") ||
              element.closest("svg")
            )
              continue;
            if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
            // A fully inset clip paints no pixels. Partial clips and focused links still count.
            const style = getComputedStyle(element);
            const bounds = element.getBoundingClientRect();
            if (!bounds.width || !bounds.height) continue;
            if (/^inset\(50%\)$/.test(style.clipPath)) continue;
            if (element.closest("[role=progressbar], [role=meter]")) continue;
            const own = parse(style.backgroundColor);
            if (!own || own.alpha < 0.99) continue;
            seen++;
            if (own.luminance < 0.5) continue;
            const surround = opaqueSurface(element.parentElement);
            if (surround !== null && surround < 0.18) {
              // An inverse theme surface (for example, a tooltip) is dark in
              // light mode and reverses both paints in dark mode. A hard-coded
              // light panel cannot demonstrate this change on the same node.
              const lightPaint = before.get(element);
              const previous = parse(lightPaint?.background ?? "transparent");
              const previousText = parse(lightPaint?.foreground ?? "transparent");
              const foreground = parse(getComputedStyle(element).color);
              if (previous && previous.alpha >= 0.99 && previous.luminance < 0.18 &&
                  previousText && previousText.alpha >= 0.99 && previousText.luminance >= 0.5 &&
                  foreground && foreground.alpha >= 0.99 && foreground.luminance < 0.18) continue;
              // Compact, explicitly identified swatches and state marks can
              // remain bright by design. Shape alone is not a semantic cue.
              const artwork = element.matches('[role="img"]') &&
                (element.getAttribute("aria-label")?.trim() || element.getAttribute("aria-labelledby")?.trim()) &&
                !element.textContent?.trim() && element.tabIndex < 0 &&
                !element.querySelector("button, a[href], input, textarea, select, [role=button], [tabindex], [contenteditable]");
              if (artwork) {
                indicators++;
                continue;
              }
              const labeledMark = element.matches('[aria-label], [aria-labelledby], [role="presentation"], [aria-current], [aria-checked], [aria-selected], [aria-pressed]');
              if (labeledMark && !element.textContent?.trim() &&
                  bounds.width <= 24 && bounds.height <= 24 &&
                  !element.matches('input, select, textarea, a[href], [contenteditable]')) {
                indicators++;
                continue;
              }
              // Keep measuring bright dots, but distinguish decorative
              // status marks from the surfaces that hold interactive content.
              const box = bounds;
              // Font sizes and corner radii are layout lengths. Compare them with
              // layout dimensions, retaining painted bounds for shape and containment.
              const layoutWidth = element instanceof HTMLElement ? element.offsetWidth : box.width;
              const showsText = (host: Element | null) => !host || (() => {
                const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                  if (!node.textContent?.trim() || !node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
                  const range = document.createRange();
                  range.selectNodeContents(node);
                  const rect = range.getBoundingClientRect();
                  if (rect.width > 1 && rect.height > 1) return true;
                }
                return false;
              })();
              const linkText = showsText(element.closest('a[href]'));
              // A button or focusable region that shows words is named by them, and a dot in it only decorates it.
              const hostText = () => !element.closest('input, select, textarea') &&
                showsText(element.closest('button, [role="button"], [tabindex]:not([role="tabpanel"])'));
              // A small bar painted within a labelled chart is data, even if the
              // whole chart belongs to a selectable row. Its track and any
              // focusable descendants still get their own surface checks.
              const chart = element.parentElement;
              // A single non-interactive paint inside a transparent, labelled
              // graphic is artwork. A painted track needs the geometry check below.
              if (chart?.matches('[role="img"]') &&
                  (chart.getAttribute("aria-label")?.trim() || chart.getAttribute("aria-labelledby")?.trim()) &&
                  chart.childElementCount === 1 && !chart.textContent?.trim() &&
                  getComputedStyle(chart).backgroundColor === "rgba(0, 0, 0, 0)" &&
                  element.matches(':empty:not(button, input, select, textarea, a, [tabindex], [role], [onclick], [contenteditable])')) {
                indicators++;
                continue;
              }
              if (
                chart?.matches('span[role="img"][aria-label]') &&
                chart.getAttribute("aria-label")?.trim() &&
                element.matches('span:empty:not([tabindex], [role], [contenteditable], [onclick])')
              ) {
                const track = chart.getBoundingClientRect();
                if (
                  track.height > 0 && chart instanceof HTMLElement && chart.offsetHeight <= parseFloat(style.fontSize) &&
                  track.width > track.height && box.width > 0 &&
                  box.left >= track.left && box.right <= track.right &&
                  box.top === track.top && box.bottom === track.bottom
                ) {
                  indicators++;
                  continue;
                }
              }
              if (
                element.matches('span[aria-hidden="true"]:empty') &&
                linkText &&
                !element.matches('[role="button"], [tabindex]') &&
                (element.parentElement?.matches('[role="img"][aria-label], [role="status"][aria-label], [role="status"][aria-labelledby]') ||
                  hostText()) &&
                // A fractional translation can round the two painted edges differently.
                // Compare the rendered dimensions so a stretched dot is still checked.
                box.width > 0 && Math.abs(box.width - box.height) < 0.01 && layoutWidth <= parseFloat(style.fontSize) &&
                [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius]
                  .every(radius => radius.endsWith("%") ? parseFloat(radius) >= 50 : parseFloat(radius) >= layoutWidth / 2)
              ) {
                indicators++;
                continue;
              }
              findings.push({
                message: `opaque background luminance ${own.luminance.toFixed(2)} >= 0.5 sits on a dark surface of luminance ${surround.toFixed(3)} < 0.18`,
                element: `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.split(" ").filter(Boolean).join(".")}` : ""}`,
              });
            }
          }
          return { findings, seen, indicators };
        }, light);
        if (!out.findings.length && out.indicators)
          return { status: "pass", note: "Measured bright status dots or chart marks on dark surfaces (" + out.indicators + ")." };
        return verdict(
          out.findings,
          out.seen,
          "element with an opaque background",
        );
      } finally {
        await light.dispose();
        if (mode === "page") await page.emulateMedia({ colorScheme: null });
      }
    },
  },
  {
    id: "UI-039",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      // A key press first, so that script focus is treated as keyboard focus and :focus-visible rules apply.
      await page.keyboard.press("Tab");
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        const selector =
          "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex='-1']), [contenteditable=''], [contenteditable=true]";
        const targets = [
          ...root.querySelectorAll<HTMLElement>(selector),
        ].filter(
          (element) =>
            !(element as HTMLButtonElement).disabled &&
            element.checkVisibility() &&
            element.tabIndex >= 0 &&
            // A visually hidden native input (a custom checkbox or radio) shows its focus on its label, not itself.
            element.getBoundingClientRect().width > 1 &&
            element.getBoundingClientRect().height > 1,
        );
        const snapshot = (element: HTMLElement) => {
          // A focus transition would still be at its start value right after focus(); jump to the end.
          for (const animation of element.getAnimations()) {
            try {
              animation.finish();
            } catch {
              // An infinite animation has no end to jump to.
            }
          }
          const style = getComputedStyle(element);
          return {
            outlineStyle: style.outlineStyle,
            outlineWidth: parseFloat(style.outlineWidth),
            outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
            boxShadow: style.boxShadow,
            backgroundColor: style.backgroundColor,
            borderColor: `${style.borderTopColor}|${style.borderRightColor}|${style.borderBottomColor}|${style.borderLeftColor}`,
          };
        };
        (document.activeElement as HTMLElement | null)?.blur();
        const before = targets.map(snapshot);
        targets.forEach((element, index) => {
          element.focus();
          const after = snapshot(element);
          const unfocused = before[index] as ReturnType<typeof snapshot>;
          // An outline that was already there before focus marks nothing; it has to appear or change.
          const outline =
            after.outlineStyle !== "none" &&
            after.outlineWidth > 0 &&
            after.outline !== unfocused.outline;
          const shadow =
            after.boxShadow !== "none" &&
            after.boxShadow !== unfocused.boxShadow;
          const border = after.borderColor !== unfocused.borderColor;
          const fill = after.backgroundColor !== unfocused.backgroundColor;
          const visible = outline || shadow || border || fill;
          if (!visible) {
            findings.push({
              message: `focused with outline-style ${after.outlineStyle}, outline-width ${after.outlineWidth}px, box-shadow ${after.boxShadow}, and unchanged border color: no visible focus indicator`,
              element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`,
            });
          }
          element.blur();
        });
        return { findings, seen: targets.length };
      });
      return verdict(out.findings, out.seen, "focusable element");
    },
  },
  {
    id: "UI-040",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const out = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const read = (element: HTMLElement) => {
          const style = getComputedStyle(element);
          return {
            opacity: parseFloat(style.opacity),
            color: style.color,
            background: style.backgroundColor,
            filter: style.filter,
            border: style.borderTopColor,
          };
        };
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${(element.textContent ?? "").trim() ? ` "${(element.textContent ?? "").trim().slice(0, 24)}"` : ""}`;
        const controls = [
          ...root.querySelectorAll<HTMLElement>(
            "button, input:not([type=hidden]), select, textarea, [role=button], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem]",
          ),
        ].filter((element) => element.checkVisibility());
        for (const control of controls) {
          const native = control.hasAttribute("disabled");
          const aria = control.getAttribute("aria-disabled") === "true";
          // Disabled through a disabled fieldset: the browser's own disabled look applies and there is no attribute to flip.
          if (!native && !aria && control.matches(":disabled")) continue;
          if (native || aria) {
            seen++;
            // Compare the control with itself once it is switched back on, with transitions off so neither read is
            // caught half way between the two looks.
            const priorTransition =
              control.style.getPropertyValue("transition");
            const priorPriority =
              control.style.getPropertyPriority("transition");
            control.style.setProperty("transition", "none", "important");
            const disabledLook = read(control);
            // A segment may be disabled both individually and through its group.
            // Removing only its own flag leaves the inherited disabled style intact.
            const disabled = control.getAttribute("disabled");
            const groups: Element[] = [];
            for (let parent = control.parentElement; parent; parent = parent.parentElement)
              if (parent.getAttribute("aria-disabled") === "true") groups.push(parent);
            let enabledLook;
            try {
              if (native) control.removeAttribute("disabled");
              if (aria) control.removeAttribute("aria-disabled");
              for (const group of groups) group.removeAttribute("aria-disabled");
              enabledLook = read(control);
            } finally {
              for (const group of groups) group.setAttribute("aria-disabled", "true");
              if (disabled !== null) control.setAttribute("disabled", disabled);
              if (aria) control.setAttribute("aria-disabled", "true");
              if (priorTransition)
                control.style.setProperty("transition", priorTransition, priorPriority);
              else control.style.removeProperty("transition");
            }
            const differs =
              disabledLook.opacity < 1 ||
              disabledLook.color !== enabledLook.color ||
              disabledLook.background !== enabledLook.background ||
              disabledLook.filter !== enabledLook.filter ||
              disabledLook.border !== enabledLook.border;
            if (!differs) {
              findings.push({
                message: `disabled ${name(control)} renders identically to its enabled state: opacity ${disabledLook.opacity}, color ${disabledLook.color}, background ${disabledLook.background}`,
                element: control.tagName.toLowerCase(),
              });
            }
          } else {
            // Opacity below 1 on an enabled control is only a defect for something that looks like a button or a
            // field: a dimmed inactive tab, or a native checkbox hidden behind a custom one, is deliberate.
            const rect = control.getBoundingClientRect();
            if (
              control.matches(
                "[role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], input[type=checkbox], input[type=radio], input[type=file]",
              ) ||
              rect.width <= 1 ||
              rect.height <= 1
            )
              continue;
            seen++;
            const look = read(control);
            if (look.opacity !== 1) {
              findings.push({
                message: `enabled ${name(control)} renders at opacity ${look.opacity}, expected 1`,
                element: control.tagName.toLowerCase(),
              });
            }
          }
        }
        return { findings, seen };
      });
      return verdict(out.findings, out.seen, "control");
    },
  },
  {
    id: "UI-264",
    tier: "dom",
    calibration: { representable: true },
    async run({ page, scope }) {
      const out = await withOpenCheck(page, () => scope.evaluate((root) => {
        const floatingLayer = (window as OpenCheckWindow).__loupeFloatingLayer;
        const findings: { message: string; element: string }[] = [];
        let seen = 0;
        const swatch = document
          .createElement("canvas")
          .getContext("2d", { willReadFrequently: true });
        // The canvas resolves any CSS color (named, hsl, color-mix) to the sRGB bytes the browser paints.
        const parse = (css: string): { rgb: number[]; alpha: number } | null => {
          if (!swatch) return null;
          swatch.clearRect(0, 0, 1, 1);
          swatch.fillStyle = "rgba(0, 0, 0, 0)";
          swatch.fillStyle = css;
          swatch.fillRect(0, 0, 1, 1);
          const [r = 0, g = 0, b = 0, a = 0] = swatch.getImageData(
            0,
            0,
            1,
            1,
          ).data;
          return { rgb: [r, g, b], alpha: a / 255 };
        };
        const luminance = (rgb: number[]) => {
          const [r = 0, g = 0, b = 0] = rgb.map((value) => {
            const channel = value / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const contrast = (a: number[], b: number[]) => {
          const [high = 0, low = 0] = [luminance(a), luminance(b)].sort(
            (x, y) => y - x,
          );
          return (high + 0.05) / (low + 0.05);
        };
        const blend = (top: { rgb: number[]; alpha: number }, under: number[]) =>
          top.rgb.map(
            (value, index) =>
              value * top.alpha + (under[index] ?? 255) * (1 - top.alpha),
          );
        /** The color painted behind `element`'s content: its own background over whatever its ancestors paint. */
        const backdrop = (element: Element | null): number[] => {
          if (!element) return [255, 255, 255];
          const fill = parse(getComputedStyle(element).backgroundColor);
          if (!fill || fill.alpha === 0) return backdrop(element.parentElement);
          if (fill.alpha > 0.99) return fill.rgb;
          return blend(fill, backdrop(element.parentElement));
        };
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.getAttribute("role") ? `[role=${element.getAttribute("role")}]` : ""}`;
        const shown = (element: HTMLElement) => {
          const rect = element.getBoundingClientRect();
          return (
            element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
            rect.width > 1 &&
            rect.height > 1
          );
        };
        const off = (element: Element) =>
          element.matches(":disabled") ||
          element.getAttribute("aria-disabled") === "true";
        /** The color of each shadow that paints something: one with no offset, blur or spread draws nothing. */
        const shadowColors = (value: string) => {
          if (value === "none") return [];
          const colorPattern =
            /(?:rgba?|hsla?|color|oklch|oklab|lab|lch|hwb)\([^)]*\)|#[0-9a-f]{3,8}\b/i;
          const colors: string[] = [];
          for (const shadow of value.split(/,(?![^(]*\))/)) {
            const color = shadow.match(colorPattern)?.[0];
            if (!color) continue;
            const lengths = (
              shadow.replace(colorPattern, "").match(/-?[\d.]+px/g) ?? []
            ).map(parseFloat);
            if (lengths.some((length) => length !== 0)) colors.push(color);
          }
          return colors;
        };
        /** Every contrast ratio a box's own border, outline, shadow and fill reach against `surface`. */
        const edges = (box: Element, surface: number[], pseudo?: "::before") => {
          const style = getComputedStyle(box, pseudo);
          // Opacity fades the whole box, edge included: the box's own, and that of each ancestor up to the one that
          // paints the surface (past there, the edge and the surface fade together).
          let opacity = parseFloat(style.opacity) * (pseudo ? parseFloat(getComputedStyle(box).opacity) : 1);
          for (let node = box.parentElement; node; node = node.parentElement) {
            const fill = parse(getComputedStyle(node).backgroundColor);
            if (fill && fill.alpha > 0) break;
            opacity *= parseFloat(getComputedStyle(node).opacity);
          }
          // The box's fill runs under its border unless background-clip keeps it inside, so a see-through border is
          // painted over the fill; an outline and a shadow lie outside the box, over the surface.
          const fill = parse(style.backgroundColor);
          const filled = fill && fill.alpha > 0 ? blend(fill, surface) : surface;
          const underBorder = style.backgroundClip.startsWith("border-box") ? filled : surface;
          const paints: { color: string; over: number[] }[] = [];
          for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
            if (
              parseFloat(style[`border${side}Width`]) > 0 &&
              !["none", "hidden"].includes(style[`border${side}Style`])
            )
              paints.push({ color: style[`border${side}Color`], over: underBorder });
          }
          if (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none")
            paints.push({ color: style.outlineColor, over: surface });
          for (const color of shadowColors(style.boxShadow)) paints.push({ color, over: surface });
          paints.push({ color: style.backgroundColor, over: surface });
          return paints.flatMap(({ color, over }) => {
            const parsed = parse(color);
            if (!parsed || parsed.alpha === 0) return [];
            return [contrast(blend({ rgb: blend(parsed, over), alpha: opacity }, surface), surface)];
          });
        };

        const fieldSelector =
          "input:not([type=hidden], [type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=submit], [type=button], [type=reset], [type=image]), select, textarea, [role=textbox], [role=combobox], [role=checkbox], [role=radio], [role=switch]";
        const fields = [
          ...root.querySelectorAll<HTMLElement>(fieldSelector),
        ].filter((element) => shown(element) && !off(element));
        for (const field of fields) {
          seen++;
          // A field with no strong edge of its own often sits in a wrapper that draws the box (a search field beside
          // its icon), so look a few levels up, but only at a wrapper that holds this one field and hugs it.
          let box: Element = field;
          let ratios = edges(box, backdrop(box.parentElement));
          const fieldRect = field.getBoundingClientRect();
          // A dialog or popover open over the wrapper, such as an editor's link box, brings fields of its own.
          const holdsOnlyThisField = (wrapper: Element) =>
            [...wrapper.querySelectorAll(fieldSelector)].filter((other) => !floatingLayer?.(other, field)).length === 1;
          const spinFrame = (wrapper: Element, rect: DOMRect) => {
            if (!field.matches('input[type="number"], [role="spinbutton"]') ||
                Math.abs(rect.top - fieldRect.top) > 2 || Math.abs(rect.bottom - fieldRect.bottom) > 2)
              return false;
            const actions = [...wrapper.querySelectorAll<HTMLElement>('button, [role="button"]')].filter(shown);
            if (actions.length !== 2) return false;
            const names = actions.map(button =>
              (button.getAttribute("aria-label") || button.innerText || button.getAttribute("title") || "").trim());
            const steps = (minus: string, plus: string) =>
              /^(?:[-−]$|decrease\b|decrement\b)/i.test(minus) && /^(?:\+$|increase\b|increment\b)/i.test(plus);
            if (!steps(names[0]!, names[1]!) && !steps(names[1]!, names[0]!)) return false;
            const buttons = actions.map(button => button.getBoundingClientRect()).sort((a, b) => a.left - b.left);
            const first = buttons[0]!;
            const last = buttons[1]!;
            if (Math.abs(first.right - last.left) > 2 ||
                buttons.some(b => b.top < rect.top || b.bottom > rect.bottom)) return false;
            const inputFirst = fieldRect.right <= first.left;
            const left = inputFirst ? fieldRect.left : first.left;
            const right = inputFirst ? last.right : fieldRect.right;
            if (Math.abs(left - rect.left) > 2 || Math.abs(right - rect.right) > 2) return false;
            const start = inputFirst ? fieldRect.right : last.right;
            const end = inputFirst ? first.left : fieldRect.left;
            if (end - start <= 2) return end >= start;
            // A rendered unit can occupy the entire gap. Empty toolbar space cannot.
            return [...wrapper.querySelectorAll<HTMLElement>("*")].some(unit => {
              if (!shown(unit) || !unit.innerText?.trim() || unit.contains(field) ||
                  actions.some(action => unit.contains(action) || action.contains(unit))) return false;
              const bounds = unit.getBoundingClientRect();
              return Math.abs(bounds.left - start) <= 2 && Math.abs(bounds.right - end) <= 2 &&
                bounds.top >= rect.top && bounds.bottom <= rect.bottom;
            });
          };
          // Plain text editors can stack a transparent textarea over syntax highlighting.
          // Traversing coincident layers does not leave the editor's footprint.
          if (field.matches("textarea")) {
            while (box.parentElement && box.parentElement !== root) {
              const wrapper = box.parentElement;
              const rect = wrapper.getBoundingClientRect();
              if (rect.left !== fieldRect.left || rect.top !== fieldRect.top ||
                  rect.right !== fieldRect.right || rect.bottom !== fieldRect.bottom ||
                  !holdsOnlyThisField(wrapper)) break;
              box = wrapper;
              ratios.push(...edges(box, backdrop(box.parentElement)));
            }
          }
          const nestedEditor = field.matches('[role="textbox"]:not(input, textarea)');
          for (let depth = 0; Math.max(0, ...ratios) < 3 && depth < (nestedEditor ? 6 : 3); depth++) {
            const wrapper: Element | null = box.parentElement;
            if (!wrapper || wrapper === root) break;
            const rect = wrapper.getBoundingClientRect();
            if (
              !holdsOnlyThisField(wrapper) ||
              (!nestedEditor && rect.height > fieldRect.height + 24) ||
              (!nestedEditor && rect.width > fieldRect.width * 2 && !spinFrame(wrapper, rect)) ||
              (nestedEditor && (rect.width > innerWidth || rect.height > innerHeight))
            )
              break;
            box = wrapper;
            ratios = [...ratios, ...edges(box, backdrop(box.parentElement))];
          }
          if (field.matches('[role="checkbox"], [role="switch"]') ||
              (field.matches('[role="radio"]') && !field.closest('[role="radiogroup"]'))) {
            const indicators = [...field.querySelectorAll<HTMLElement>(
              '[aria-hidden="true"], [aria-hidden="true"] > *, [aria-checked]'
            )].filter((indicator) => {
              const rect = indicator.getBoundingClientRect();
              return (
                shown(indicator) &&
                rect.left >= fieldRect.left && rect.right <= fieldRect.right &&
                rect.top >= fieldRect.top && rect.bottom <= fieldRect.bottom &&
                !indicator.textContent?.trim() &&
                rect.width < fieldRect.width &&
                rect.height < fieldRect.height &&
                (rect.width > 1 || rect.height > 1)
              );
            });
            for (const indicator of indicators)
              ratios = [...ratios, ...edges(indicator, backdrop(indicator.parentElement))];
          }
          // An editable numeric readout can sit directly over the slider that
          // controls it. Require the explicit link, the shared center and an
          // actual painted boundary around the digits, not a nearby widget.
          if (field.matches('input[type="number"][id]') && getComputedStyle(field).pointerEvents === "none") {
            const slider = root.querySelector<HTMLElement>(`[role="slider"][aria-controls~="${CSS.escape(field.id)}"]`);
            if (slider && shown(slider) && !off(slider)) {
              const cx = fieldRect.left + fieldRect.width / 2;
              const cy = fieldRect.top + fieldRect.height / 2;
              for (const dial of [slider, ...slider.querySelectorAll<HTMLElement>("*")]) {
                if (!shown(dial)) continue;
                const rect = dial.getBoundingClientRect();
                if (Math.abs(rect.left + rect.width / 2 - cx) > 1 ||
                    Math.abs(rect.top + rect.height / 2 - cy) > 1 ||
                    rect.width < fieldRect.height || rect.height < fieldRect.height ||
                    rect.width > fieldRect.width * 2 || rect.height > fieldRect.width * 2) continue;
                ratios.push(...edges(dial, backdrop(dial.parentElement)));
              }
            }
          }
          const group = field.parentElement;
          if (field.matches('[role="radio"][aria-checked]') && group?.matches('[role="radiogroup"]')) {
            const options = [...group.children].filter((item) => item.getClientRects().length);
            // Some radio rows wrap the actual ring and its label in one button.
            // Require a matching column of visible rings with a distinct selected
            // fill. A decorative dot or an outer panel cannot stand in for them.
            const rings = options.map((option) => {
              if (!option.matches('[role="radio"][aria-checked]') || !option.textContent?.trim()) return;
              const row = option.getBoundingClientRect();
              return [...option.querySelectorAll<HTMLElement>(':scope > [aria-hidden="true"], :scope > [aria-hidden="true"] > *')].find((part) => {
                const rect = part.getBoundingClientRect();
                const marker = part.closest('[aria-hidden="true"]')!.getBoundingClientRect();
                const radius = getComputedStyle(part).borderRadius;
                return part.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                  !part.textContent?.trim() && rect.width >= 10 && rect.width <= row.height &&
                  Math.abs(rect.width - rect.height) <= 1 && rect.left >= row.left && rect.right <= row.right &&
                  rect.left >= marker.left && rect.right <= marker.right &&
                  Math.min(rect.left - row.left, row.right - rect.right) <= rect.width &&
                  Math.abs(rect.top + rect.height / 2 - row.top - row.height / 2) <= 2 &&
                  (radius === "50%" || (radius.endsWith("px") && parseFloat(radius) >= rect.width / 2));
              });
            });
            const ring = rings[options.indexOf(field)];
            const on = options.findIndex((item) => item.getAttribute("aria-checked") === "true");
            if (ring && options.length > 1 && on >= 0 && rings[on] &&
                options.filter((item) => item.getAttribute("aria-checked") === "true").length === 1 &&
                rings.every((part, index) => part &&
                  Math.abs(part.getBoundingClientRect().left - ring.getBoundingClientRect().left) <= 1 &&
                  Math.abs(part.getBoundingClientRect().width - ring.getBoundingClientRect().width) <= 1 &&
                  (index === on || contrast(backdrop(part), backdrop(rings[on]!)) >= 3)))
              ratios.push(...edges(ring, backdrop(ring.parentElement)));
          }
          // A tightly packed, labelled radio strip has a shared outside edge.
          // Verify both its perimeter and the selected segment independently.
          if (field.matches('[role="radio"][aria-checked="false"]') &&
              group?.matches('[role="radiogroup"]')) {
            const options = [...group.children].filter((item) => item.getClientRects().length);
            const selected = options.filter((item) => item.matches('[aria-checked="true"]'));
            const bounds = group.getBoundingClientRect();
            const rectangles = options.map((item) => item.getBoundingClientRect()).sort((a,b) => a.left - b.left);
            const tight = options.length > 1 && options.every((item) =>
              item.matches('[role="radio"]') && item.textContent?.trim()) &&
              rectangles.every((r, index) =>
                Math.abs(r.top - bounds.top) <= 2 && Math.abs(r.bottom - bounds.bottom) <= 2 &&
                Math.abs(r.left - (rectangles[index - 1]?.right ?? bounds.left)) <= 2) &&
              Math.abs(bounds.right - rectangles.at(-1)!.right) <= 2;
            if (tight && selected.length === 1 &&
                Math.max(0, ...edges(selected[0]!, backdrop(group))) >= 3)
              ratios.push(...edges(group, backdrop(group.parentElement)));
          }
          // An icon-only strip is one control too: a track around its segments, and a thumb behind the chosen one. The
          // thumb may be a decorative sibling, and the track may be painted by ::before. Both must be visible.
          if (field.matches('[role="radio"][aria-checked]') && group?.matches('[role="radiogroup"]')) {
            const options = [...group.children].filter((item) => item.matches('[role="radio"]') && item.getClientRects().length);
            const selected = options.filter((item) => item.matches('[aria-checked="true"]'));
            const bounds = group.getBoundingClientRect();
            const rectangles = options.map((item) => item.getBoundingClientRect()).sort((a, b) => a.left - b.left);
            const strip = options.length > 1 && selected.length === 1 && options.every((item) =>
              !item.textContent?.trim() && item.getAttribute("aria-label")?.trim() && item.querySelector("svg, img")) &&
              rectangles.every((r, index) => Math.abs(r.top - bounds.top) <= 4 && Math.abs(r.bottom - bounds.bottom) <= 4 &&
                (index === 0 ? r.left - bounds.left <= 4 : Math.abs(r.left - rectangles[index - 1]!.right) <= 2)) &&
              bounds.right - rectangles.at(-1)!.right <= 4;
            if (strip) {
              const chosen = selected[0]!;
              const place = chosen.getBoundingClientRect();
              const icon = chosen.querySelector("svg, img")!.getBoundingClientRect();
              const middle = { x: icon.left + icon.width / 2, y: icon.top + icon.height / 2 };
              // A thumb sits behind the chosen icon, is about one segment wide, and isn't covered by the option's own fill.
              const cover = parse(getComputedStyle(chosen).backgroundColor);
              const thumbs: Element[] = [chosen, ...(cover && cover.alpha > 0 ? [] : [...group.children]).filter((item): item is HTMLElement => {
                const r = item.getBoundingClientRect();
                return item instanceof HTMLElement && item.matches('[aria-hidden="true"]') && !item.textContent?.trim() && shown(item) &&
                  r.left < middle.x && r.right > middle.x && r.top < middle.y && r.bottom > middle.y &&
                  r.width >= place.height / 2 && r.width <= place.width + 4;
              })];
              const surface = backdrop(group.parentElement);
              const before = getComputedStyle(group, "::before");
              // A pseudo-element can't be measured directly. One counts as the track only when its place is certain,
              // from its insets, and it encloses every icon and the thumb.
              const px = (value: string) => parseFloat(value) || 0;
              const plain = getComputedStyle(group).position !== "static" && before.position === "absolute" &&
                !["none", "normal"].includes(before.content) && before.display !== "none" && before.visibility === "visible" &&
                [before.transform, before.translate, before.scale, before.rotate, before.clipPath, before.maskImage, before.filter]
                  .every((value) => !value || value === "none");
              const inner = {
                left: bounds.left + group.clientLeft, top: bounds.top + group.clientTop,
                right: bounds.left + group.clientLeft + group.clientWidth, bottom: bounds.top + group.clientTop + group.clientHeight,
              };
              const box = {
                left: inner.left + px(before.left) + px(before.marginLeft), top: inner.top + px(before.top) + px(before.marginTop),
                right: inner.right - px(before.right) - px(before.marginRight), bottom: inner.bottom - px(before.bottom) - px(before.marginBottom),
              };
              const enclosed = [...options.map((item) => item.querySelector("svg, img")!), ...thumbs.filter((item) => item !== chosen)];
              const drawn = plain && enclosed.every((item) => {
                const r = item.getBoundingClientRect();
                return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
              });
              const track = Math.max(0, ...edges(group, surface), ...(drawn ? edges(group, surface, "::before") : []));
              const inside = drawn ? parse(before.backgroundColor) : null;
              const under = inside && inside.alpha > 0 ? blend({ ...inside, alpha: inside.alpha * parseFloat(before.opacity) }, backdrop(group)) : backdrop(group);
              const thumb = Math.max(0, ...thumbs.flatMap((item) => edges(item, under)));
              ratios.push(Math.min(track, thumb));
            }
          }
          const best = Math.max(0, ...ratios);
          if (best < 3)
            findings.push({
              message:
                ratios.length === 0
                  ? `${name(field)} has no border, outline or fill to mark its edge; minimum 3:1 against the surface behind it`
                  : `${name(field)}: strongest edge contrast ${best.toFixed(2)}:1 against the surface behind it, minimum 3:1`,
              element: name(field),
            });
        }
        return { findings, seen };
      }));
      return verdict(out.findings, out.seen, "field");
    },
  },
];
