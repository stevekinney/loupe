import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { watchRequests } from "./page-ready";
import { parseStep, runSteps } from "./steps";

type Options = {
  url: string;
  selector: string;
  caption: string;
  widget?: string;
  thumb?: string;
  steps: string[];
  out: string;
};

type Rect = { x: number; y: number; width: number; height: number };

/** Capture in chronological order. The checked state comes from the app, never the color or thumb position. */
export async function captureControl(page: Page, options: Options) {
  const { url, selector, caption, widget = selector, thumb, out } = options;
  const steps = options.steps.map((action) => ({ action, step: parseStep(action) }));
  const watch = watchRequests(page);
  const control = page.locator(selector);
  const target = page.locator(widget);
  const label = page.locator(caption);
  const checked = () =>
    control.evaluate((element) => {
      if (element instanceof HTMLInputElement && element.type === "checkbox") return element.checked;
      const value = element.getAttribute("aria-checked");
      if (value === "true" || value === "false") return value === "true";
      throw new Error("Select a checkbox or a control with a binary aria-checked value.");
    });
  const files = ["a", "b", "a-detail", "b-detail"].map((name) => join(out, name + ".png"));
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new Error("Could not load the control page.");
    const failure = (await runSteps(page, steps)).find((step) => !step.ok);
    if (failure) throw new Error(failure.error ?? "Could not reach the control.");
    await target.scrollIntoViewIfNeeded();
    if (!(await watch.settled())) throw new Error("Control did not settle before capture.");
    const first = await checked();
    const box = await target.boundingBox();
    const text = await label.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !text || !viewport) throw new Error("The control and caption need visible starting regions.");
    const x = Math.max(0, Math.floor(Math.min(box.x, text.x)) - 36);
    const y = Math.max(0, Math.floor(Math.min(box.y, text.y)) - 45);
    const width = Math.min(
      viewport.width - x,
      Math.max(400, Math.ceil(Math.max(box.x + box.width, text.x + text.width)) - x + 48),
    );
    const height = Math.min(
      viewport.height - y,
      Math.max(106, Math.ceil(Math.max(box.y + box.height, text.y + text.height)) - y + 45),
    );
    const clip = { x, y, width, height };
    const region = (r: Rect) => {
      if (r.x < x || r.y < y || r.x + r.width > x + width || r.y + r.height > y + height)
        throw new Error("Both states must fit the same control close-up.");
      return [r.x - x, r.y - y, r.width, r.height].map((value) => Math.round(2 * value));
    };
    mkdirSync(out, { mode: 0o700 });
    const capture = async (i: number, expected: boolean) => {
      if (!(await watch.settled()) || (await checked()) !== expected)
        throw new Error("Could not verify the intended control state.");
      const detail = files[i + 2]!;
      await page.screenshot({ path: files[i], animations: "disabled", scale: "css" });
      const shot = { clip, animations: "disabled", scale: "device" } as const;
      await page.screenshot({ ...shot, path: detail });
      const geometry = { caption: region((await label.boundingBox()) ?? text) };
      const bounds = region((await target.boundingBox()) ?? box);
      let evidence;
      if (thumb) {
        // The subtraction image isolates the knob from the track, text and nearby icons.
        const pseudo = thumb === "::before" || thumb === "::after";
        const handle = pseudo ? target : target.locator(thumb);
        const background = detail.replace("-detail.png", "-background.png");
        const count = await handle.count();
        if (count > 1) throw new Error("The thumb selector matches more than one element.");
        if (count) await handle.evaluate((e) => e.setAttribute("data-loupe-thumb", ""));
        const pixels = await page.screenshot({
          ...shot,
          path: background,
          style: `[data-loupe-thumb]${pseudo ? thumb : ""}{opacity:0!important;transition:none!important}`,
        });
        if (count) await handle.evaluate((e) => e.removeAttribute("data-loupe-thumb"));
        evidence = { ...geometry, rail: bounds, background, digest: createHash("sha256").update(pixels).digest("hex") };
      } else evidence = { ...geometry, box: bounds };
      if ((await checked()) !== expected) throw new Error("Control changed during capture.");
      writeFileSync(detail + ".region", JSON.stringify(evidence));
    };
    await capture(0, first);
    await target.click();
    await page.mouse.move(0, 0);
    await capture(1, !first);
    const on = first ? "A" : "B";
    writeFileSync(join(out, "pair.json"), JSON.stringify({ files, on }));
    return { files, on } as const;
  } finally {
    watch.stop();
  }
}
