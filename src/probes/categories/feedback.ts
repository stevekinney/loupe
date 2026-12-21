import type { Page, Route } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

type RouteHandler = (route: Route) => void | Promise<void>;

/** Routes every fetch and XHR request through `handler`; other resources pass through. Returns the cleanup. */
async function interceptRequests(
  page: Page,
  types: string[],
  handler: RouteHandler,
): Promise<() => Promise<void>> {
  const wrapped: RouteHandler = (route) =>
    types.includes(route.request().resourceType())
      ? handler(route)
      : route.fallback();
  await page.route("**/*", wrapped);
  return () => page.unroute("**/*", wrapped);
}

const envelopeKeys =
  /^(data|items|results|records|rows|nodes|edges|entries|list|collection|content|hits|values)$/i;
const wrapperKeys = /^(data|result|response|payload|body)$/i;

/** The same response with its collection emptied, keeping the envelope (`{ items: [], total: 0 }`) the app expects. */
function withEmptyCollections(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return [];
  if (!value || typeof value !== "object" || depth > 2) return value;
  const record = value as Record<string, unknown>;
  const arrayKeys = Object.keys(record).filter((key) =>
    Array.isArray(record[key]),
  );
  const emptied: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (Array.isArray(entry))
      emptied[key] =
        envelopeKeys.test(key) || arrayKeys.length === 1 ? [] : entry;
    else if (typeof entry === "number" && /^(total|count|size)/i.test(key))
      emptied[key] = 0;
    else if (entry && typeof entry === "object" && wrapperKeys.test(key))
      emptied[key] = withEmptyCollections(entry, depth + 1);
    else emptied[key] = entry;
  }
  return emptied;
}

/** Answers a GET with the real response minus its list items; other requests and non-JSON bodies pass through. */
async function emptyCollectionResponse(route: Route): Promise<void> {
  if (route.request().method() !== "GET") return route.fallback();
  try {
    const response = await route.fetch();
    if (!(response.headers()["content-type"] ?? "").includes("json"))
      return await route.fulfill({ response });
    return await route.fulfill({
      response,
      json: withEmptyCollections(await response.json()),
    });
  } catch {
    return route.fallback().catch(() => undefined);
  }
}

export const probes: Probe[] = [
  {
    id: "UI-061",
    tier: "behavior",
    // The specimen is the already-empty screen: the probe reads the rendered empty state, and in page mode it
    // first fulfils every fetch and XHR with an empty collection.
    calibration: { representable: true },
    async run({ page, scope, mode, stepped }) {
      let cleanup: (() => Promise<void>) | null = null;
      if (mode === "page" && !stepped) {
        cleanup = await interceptRequests(
          page,
          ["fetch", "xhr"],
          emptyCollectionResponse,
        );
        await page.reload();
        await page
          .waitForLoadState("networkidle", { timeout: 4000 })
          .catch(() => undefined);
      }
      try {
        const outcome = await scope.evaluate((root) => {
          const emptyText =
            /^(no [\w\s'’-]{2,40}( yet| found| available| to show| here)?|nothing (here|to show|yet|found)[\w\s.,]*|there (are|is) no [\w\s]+|(you have|you've got|you haven't)[\w\s']* no [\w\s]+|no data|empty)\.?$/i;
          const containerSelector =
            "table, ul, ol, [role=list], [role=grid], [role=table], [role=listbox]";
          const containers = new Set<Element>();
          const words = (element: Element, ignoreControls: boolean) => {
            const clone = element.cloneNode(true) as HTMLElement;
            clone
              .querySelectorAll(
                ignoreControls
                  ? "th, thead, button, [role=button], a, script, style, svg"
                  : "script, style, svg",
              )
              .forEach((node) => node.remove());
            return (clone.textContent ?? "")
              .trim()
              .split(/\s+/)
              .filter(Boolean);
          };
          for (const leaf of root.querySelectorAll<HTMLElement>("*")) {
            // A message element: it may hold inline emphasis or a link ("No results. Clear filters"), not blocks.
            if (
              [...leaf.children].some(
                (child) =>
                  !child.matches("a, button, svg, img, i, b, strong, em, span"),
              ) ||
              !leaf.checkVisibility()
            )
              continue;
            if (leaf.closest("button, a, label, option, [role=button]"))
              continue;
            // Judge the opening sentence: a good empty state continues with an explanation after "No invoices yet."
            const text = (
              words(leaf, true)
                .join(" ")
                .split(/(?<=[.!?])\s/)[0] ?? ""
            ).trim();
            if (!emptyText.test(text)) continue;
            const structural = leaf.closest(containerSelector);
            if (structural) {
              containers.add(structural);
              continue;
            }
            // Climb out of the message's own wrapper to the box that also holds the explanation and the action,
            // stopping before the box grows into the page.
            let box: HTMLElement = leaf.parentElement!;
            for (
              let level = 0;
              level < 3 &&
              box.parentElement &&
              root.contains(box.parentElement) &&
              !box.matches("main, body, [role=main]") &&
              !box.parentElement.matches("main, body, [role=main]") &&
              (words(box, true).length < 5 ||
                !box.querySelector("a[href], button, [role=button]")) &&
              words(box.parentElement, false).length <= 60;
              level += 1
            )
              box = box.parentElement;
            containers.add(box);
          }
          for (const table of root.querySelectorAll("table")) {
            const rows = [...table.querySelectorAll("tbody tr")];
            const blank = rows.every((row) => !row.textContent?.trim());
            // A table hidden while a separate empty-state block stands in for it is judged through that block.
            if (table.querySelector("th") && blank && table.checkVisibility())
              containers.add(table);
          }
          const findings: { message: string; element: string }[] = [];
          for (const container of containers) {
            const explanation = words(container, true);
            const controls = [
              ...container.querySelectorAll<HTMLElement>(
                "a[href], button, [role=button]",
              ),
            ].filter((control) => control.checkVisibility());
            const name = `${container.tagName.toLowerCase()}${container.id ? `#${container.id}` : ""}`;
            if (explanation.length < 5)
              findings.push({
                message: `empty state has ${explanation.length} word(s) of explanation outside headers and controls (need a sentence, not just "No data")`,
                element: name,
              });
            if (controls.length === 0)
              findings.push({
                message:
                  "empty state has no visible a[href] or button to start the first action",
                element: name,
              });
          }
          return { count: containers.size, findings };
        });
        if (outcome.count === 0) {
          return {
            status: "not-applicable",
            reason: "No empty list or collection in scope.",
          };
        }
        return verdict(outcome.findings);
      } finally {
        await cleanup?.();
      }
    },
  },
  {
    id: "UI-063",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen has no img elements; its image is a div whose height a script changes, and the check needs real image responses delayed by the network layer.",
    },
    async run({ page, scope }) {
      await page.addInitScript(() => {
        const state = { value: 0 };
        Object.assign(window, { __loupeShift: state });
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as unknown as {
              value: number;
              hadRecentInput: boolean;
            }[]) {
              if (!entry.hadRecentInput) state.value += entry.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {
          /* layout-shift unsupported */
        }
      });
      // Every image response is held until the page has painted its text, then released: the images arrive after
      // the text, as they would after a 3 second network delay, without spending the 3 seconds.
      let release: () => void = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stopIntercepting = await interceptRequests(
        page,
        ["image"],
        async (route) => {
          await released;
          await route.fallback().catch(() => undefined);
        },
      );
      const cleanup = async () => {
        release();
        await stopIntercepting();
      };
      try {
        await page.reload({ waitUntil: "domcontentloaded" });
        // No image has arrived yet: every response is held. Two paints put the text on screen, and the page's own
        // startup scripts then get 600 milliseconds to ask for the images they add after the first paint (a list
        // rendered from a response, a hydrated component). Nothing announces "no more images are coming", so this
        // stays a duration; it is the window the held 3 seconds used to start with.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        await page.waitForTimeout(600);
        const measureImages = () =>
          scope.evaluate((root) =>
            [...root.querySelectorAll<HTMLImageElement>("img")].map((image) => {
              const rect = image.getBoundingClientRect();
              return {
                source: image.getAttribute("src") ?? "img",
                visible: image.checkVisibility(),
                attributes:
                  image.hasAttribute("width") && image.hasAttribute("height"),
                aspectRatio: getComputedStyle(image).aspectRatio !== "auto",
                width: rect.width,
                height: rect.height,
                pending: !image.complete,
              };
            }),
          );
        const before = await measureImages();
        release();
        await page
          .waitForFunction(
            () =>
              [...document.images].every(
                (image) => image.complete || image.loading === "lazy",
              ),
            undefined,
            { timeout: 6000 },
          )
          .catch(() => undefined);
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        const after = await measureImages();
        const shift = await page.evaluate(
          () =>
            (window as unknown as { __loupeShift?: { value: number } })
              .__loupeShift?.value,
        );
        const unreserved: string[] = [];
        let images = 0;
        for (const [index, image] of after.entries()) {
          if (!image.visible) continue;
          images += 1;
          const earlier = before[index];
          // Width and height attributes or an aspect-ratio reserve the space; so does a stylesheet that sizes the image
          // outright, which shows as a box that does not change size when the image arrives.
          if (image.attributes || image.aspectRatio) continue;
          if (!earlier?.pending) continue;
          if (
            Math.abs(image.height - earlier.height) > 1 ||
            Math.abs(image.width - earlier.width) > 1
          )
            unreserved.push(
              `${image.source} (${earlier.width.toFixed(0)}x${earlier.height.toFixed(0)} before loading, ${image.width.toFixed(0)}x${image.height.toFixed(0)} after)`,
            );
        }
        const outcome = { shift, unreserved, images };
        const findings: Finding[] = [];
        if (outcome.shift !== undefined && outcome.shift > 0.1)
          findings.push({
            message: `cumulative layout shift ${outcome.shift.toFixed(3)} > 0.1`,
          });
        for (const source of outcome.unreserved)
          findings.push({
            message: `visible img reserves no space: no width and height attributes, no aspect-ratio, and its box changed size when it loaded`,
            element: source,
          });
        if (outcome.shift === undefined)
          return {
            status: "not-verified",
            reason: "The layout shift observer did not run.",
          };
        if (outcome.images === 0 && outcome.shift === 0)
          return {
            status: "not-applicable",
            reason: "No visible images and no layout shift while loading.",
          };
        return verdict(findings);
      } finally {
        await cleanup();
      }
    },
  },
  {
    id: "UI-064",
    tier: "behavior",
    // The specimen is the rendered error. In page mode the probe first fails every fetch and XHR with a 500.
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let cleanup: (() => Promise<void>) | null = null;
      if (mode === "page") {
        cleanup = await interceptRequests(page, ["fetch", "xhr"], (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/json",
            body: "{}",
          }),
        );
        await page.reload();
        await page
          .waitForLoadState("networkidle", { timeout: 4000 })
          .catch(() => undefined);
      }
      try {
        const outcome = await scope.evaluate((root, isPage) => {
          const threshold =
            /\bError:|\bE[A-Z]{3,}\b|\b[45]\d\d\b|\bat \S+:\d+:\d+|\[object Object\]|\bundefined\b|\bnull\b|TypeError|Exception/;
          const strict = [
            /\bError:/,
            /\bError\s+(0x|\d)/,
            /\bat \S+:\d+:\d+/,
            /\[object Object\]/,
            /\b(Type|Reference|Syntax|Range)Error\b/,
            /\bException\b/,
            /\bE(ACCES|NOENT|CONNREFUSED|CONNRESET|TIMEDOUT|PERM|EXIST|INVAL|PIPE|ADDRINUSE|HOSTUNREACH|AI_AGAIN|NOTFOUND)\b/,
            /\berrno\b/i,
            /\b0x[0-9a-f]{4,}\b/i,
            /\b(HTTP|status|error|code)\s*[:#]?\s*[45]\d\d\b/i,
          ];
          const leakedValue = /\bundefined\b|\bnull\b/;
          const requestFailure =
            /failed|couldn['’]t|could not|unable|something went wrong|try again|went wrong/i;
          const regionSelector =
            "[role=alert], [aria-live=assertive], [class*=error i], [class*=danger i]";
          const findings: { message: string; element: string }[] = [];
          const regions = [
            ...root.querySelectorAll<HTMLElement>(regionSelector),
          ].filter((region) => region.checkVisibility());
          const skipTags = new Set([
            "PRE",
            "CODE",
            "KBD",
            "SAMP",
            "SCRIPT",
            "STYLE",
            "TEXTAREA",
            "INPUT",
          ]);
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const seen = new Set<string>();
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const parent = node.parentElement;
            const text = node.textContent?.trim();
            if (
              !parent ||
              !text ||
              skipTags.has(parent.tagName) ||
              parent.closest("pre, code, kbd, samp")
            )
              continue;
            if (!parent.checkVisibility()) continue;
            const inRegion = regions.some((region) => region.contains(parent));
            // "null" and "undefined" are ordinary words in ordinary copy; they only mean a leaked value when the
            // text is an error message, which the alert regions and failure wording identify.
            const patterns = inRegion
              ? [threshold]
              : requestFailure.test(text)
                ? [...strict, leakedValue]
                : strict;
            const hit = patterns.find((pattern) => pattern.test(text));
            if (hit && !seen.has(text)) {
              seen.add(text);
              findings.push({
                message: `visible text "${text.slice(0, 80)}" matches machine-language pattern ${hit}`,
                element: parent.tagName.toLowerCase(),
              });
            }
          }
          // The blocks that count as "the error": in a fixture the whole stage is the error state; on a real page,
          // an alert or error-classed region, or the box around a failure message that sits outside any region.
          const blocks = new Set<Element>(isPage ? [] : [root]);
          if (isPage) {
            for (const region of regions)
              if (requestFailure.test(region.textContent ?? ""))
                blocks.add(region);
            const control = "a[href], button, [role=button]";
            for (const leaf of root.querySelectorAll<HTMLElement>("*")) {
              if (
                leaf.children.length > 0 ||
                !leaf.checkVisibility() ||
                !requestFailure.test(leaf.textContent ?? "") ||
                (leaf.textContent ?? "").length > 200 ||
                leaf.closest("pre, code, script, style, a, button, label") ||
                regions.some((region) => region.contains(leaf))
              )
                continue;
              let block: HTMLElement = leaf;
              for (
                let level = 0;
                level < 3 &&
                block.parentElement &&
                root.contains(block.parentElement) &&
                !block.parentElement.matches("main, body, [role=main]") &&
                !block.querySelector(control) &&
                (block.parentElement.textContent ?? "").length <= 300;
                level += 1
              )
                block = block.parentElement;
              blocks.add(block);
            }
          }
          for (const block of blocks) {
            const controls = [
              ...block.querySelectorAll<HTMLElement>(
                "button, [role=button], a[href]",
              ),
            ].filter((control) => control.checkVisibility());
            if (controls.length === 0)
              findings.push({
                message:
                  "error message has no visible retry or next-step button or link",
                element: block.tagName.toLowerCase(),
              });
          }
          return { findings, blockCount: blocks.size };
        }, mode === "page");
        if (
          mode === "page" &&
          outcome.blockCount === 0 &&
          outcome.findings.length === 0
        )
          return {
            status: "not-applicable",
            reason:
              "No error message appeared when every fetch and XHR returned 500.",
          };
        return verdict(outcome.findings);
      } finally {
        await cleanup?.();
      }
    },
  },
  {
    id: "UI-065",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is only the toast: there is no delete control to click and the toast is not in a live region, so the delete-then-undo sequence cannot run.",
    },
    async run({ page, scope }) {
      const trigger = scope
        .locator("button, [role=button]")
        .filter({ hasText: /^\s*(delete|remove|trash)\b/i })
        .or(
          scope.locator(
            'button[aria-label^="Delete" i], button[aria-label^="Remove" i]',
          ),
        )
        .filter({ hasNotText: /account|all\b|everything/i })
        .filter({ visible: true })
        .first();
      if ((await trigger.count()) === 0) {
        return {
          status: "not-applicable",
          reason: "No delete or remove control in scope.",
        };
      }
      // Candidate names for the item: the control's own label ("Delete Q3 plan"), else the short texts in its row.
      const candidates = await trigger.evaluate((button) => {
        const label = (button.getAttribute("aria-label") ?? "")
          .replace(/^(delete|remove)\s*(item|row)?\s*/i, "")
          .trim();
        if (label) return [label];
        const row = button.closest(
          "li, tr, [role=row], [role=listitem], article",
        );
        const names = [
          ...(row?.querySelectorAll("a, b, strong, h2, h3, h4, td, span") ??
            []),
        ]
          .filter((element) => !button.contains(element))
          .map((element) => element.textContent?.trim() ?? "")
          .filter((text) => text.length >= 2 && text.length <= 80);
        // A row whose name is a bare text node ("<li>Alpha <button>Delete</button></li>") has no element to read.
        const rowText = (row?.textContent ?? "")
          .replace(button.textContent ?? "", "")
          .replace(/\s+/g, " ")
          .trim();
        if (rowText.length >= 2 && rowText.length <= 80) names.push(rowText);
        return names;
      });
      try {
        await trigger.click({ timeout: 3000 });
      } catch (error) {
        return {
          status: "not-verified",
          reason: `The delete control could not be activated within 3 seconds (${(error as Error).message.split("\n")[0]}).`,
        };
      }
      const confirm = page
        .locator("[role=alertdialog], dialog[open]")
        .getByRole("button", { name: /^(delete|remove|confirm|yes)/i })
        .first();
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      const toast = scope
        .locator(
          "[role=status], [aria-live]:not([aria-live=off]), [role=alertdialog], [role=alert]",
        )
        .filter({ hasText: /undo/i });
      let appeared = false;
      for (let attempt = 0; attempt < 10 && !appeared; attempt += 1) {
        await page.waitForTimeout(100);
        appeared = (await toast.count()) > 0;
      }
      const findings: Finding[] = [];
      if (!appeared) {
        findings.push({
          message:
            "No live region (status, alert or alertdialog) with an Undo control appeared within 1000 ms of deleting",
        });
        return verdict(findings);
      }
      const toastText = (await toast.first().textContent()) ?? "";
      const named = candidates.find((candidate) =>
        toastText.toLowerCase().includes(candidate.toLowerCase()),
      );
      const itemName = named ?? candidates[0] ?? "";
      if (candidates.length > 0 && !named)
        findings.push({
          message: `the undo notice "${toastText.trim().slice(0, 60)}" does not name the deleted item (${candidates
            .slice(0, 3)
            .map((candidate) => `"${candidate}"`)
            .join(", ")})`,
        });
      const undo = toast
        .first()
        .getByRole("button", { name: /undo/i })
        .or(toast.first().getByRole("link", { name: /undo/i }));
      if ((await undo.count()) === 0) {
        findings.push({ message: "the notice has no control named Undo" });
        return verdict(findings);
      }
      try {
        await undo.first().click({ timeout: 3000 });
      } catch (error) {
        findings.push({
          message: `the Undo control could not be activated within 3 seconds (${(error as Error).message.split("\n")[0]})`,
        });
        return verdict(findings);
      }
      await page.waitForTimeout(200);
      if (itemName) {
        const restored = await scope.evaluate(
          (root, name) =>
            [
              ...root.querySelectorAll<HTMLElement>(
                "li, tr, [role=row], [role=listitem], article",
              ),
            ].some(
              (row) =>
                // A row hidden with display none or the hidden attribute is still in the DOM but not back.
                row.checkVisibility() &&
                row.textContent?.toLowerCase().includes(name.toLowerCase()) &&
                !row.closest("[role=status], [aria-live], [role=alert]"),
            ),
          itemName,
        );
        if (!restored)
          findings.push({
            message: `"${itemName}" did not come back after activating Undo`,
          });
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-067",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen has no editable field and issues no save request; it is a static card with or without a saved label.",
    },
    async run({ page, scope }) {
      const field = scope
        .locator(
          // A search or filter box never saves anything, and typing into it would only start a search.
          "input:not([type]):not([role=searchbox]):not([role=combobox]):not([name*=search i]):not([name=q]), input[type=text]:not([role=searchbox]):not([role=combobox]):not([name*=search i]):not([name=q]), input[type=email], input[type=url], textarea, [contenteditable=true]",
        )
        .filter({ visible: true })
        .first();
      if ((await field.count()) === 0) {
        return {
          status: "not-applicable",
          reason: "No editable field in scope.",
        };
      }
      const saved = page
        .waitForResponse(
          (response) =>
            !["GET", "HEAD", "OPTIONS"].includes(response.request().method()),
          { timeout: 3000 },
        )
        .then(() => true)
        .catch(() => false);
      try {
        await field.click({ timeout: 3000 });
      } catch (error) {
        return {
          status: "not-verified",
          reason: `The field could not be clicked within 3 seconds (${(error as Error).message.split("\n")[0]}).`,
        };
      }
      await page.keyboard.press("End");
      await page.keyboard.type("x");
      await page.keyboard.press("Tab");
      if (!(await saved)) {
        return {
          status: "not-verified",
          reason:
            "No save request (POST, PUT, PATCH or DELETE) followed an edit within 3 seconds.",
        };
      }
      const status = scope.locator("[role=status], [aria-live=polite], output");
      let text = "";
      for (let attempt = 0; attempt < 10; attempt += 1) {
        text = (await status.allTextContents()).join(" ");
        if (/saved|saving|synced/i.test(text)) return { status: "pass" };
        await page.waitForTimeout(100);
      }
      return {
        status: "fail",
        findings: [
          {
            message: `no [role=status] or [aria-live=polite] text matching /saved|saving|synced/i within 1000 ms of the save response (found "${text.trim().slice(0, 60)}")`,
          },
        ],
      };
    },
  },
  {
    id: "UI-068",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check navigates to a URL that does not exist and reads the HTTP status; the specimen is a static card on a file page with no server response to inspect.",
    },
    async run({ page }) {
      const current = new URL(page.url());
      if (!/^https?:$/.test(current.protocol)) {
        return {
          status: "not-verified",
          reason: "A 404 check needs an http(s) page to navigate away from.",
        };
      }
      const missing = new URL(
        `/loupe-missing-${Math.random().toString(36).slice(2, 10)}`,
        current,
      );
      const response = await page.goto(missing.href, {
        waitUntil: "domcontentloaded",
      });
      const findings: Finding[] = [];
      if (response?.status() !== 404)
        findings.push({
          message: `response status ${response?.status() ?? "none"} !== 404 for ${missing.pathname}`,
        });
      await page
        .waitForLoadState("networkidle", { timeout: 3000 })
        .catch(() => undefined);
      const page404 = await page.evaluate(() => {
        const content =
          document.querySelector<HTMLElement>("main, [role=main]") ??
          document.body;
        const heading = [
          ...content.querySelectorAll<HTMLElement>(
            "h1, h2, h3, [role=heading]",
          ),
        ].find(
          (element) => element.checkVisibility() && element.textContent?.trim(),
        );
        // The explanation is prose in the main content: not the site's navigation or footer, which every page has
        // and which would let a bare "404" pass, and not link or button labels.
        const clone = content.cloneNode(true) as HTMLElement;
        clone
          .querySelectorAll(
            "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], a, button, form, script, style, h1, h2, h3, [role=heading]",
          )
          .forEach((node) => node.remove());
        const words = (clone.textContent ?? "")
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        const home = [
          ...document.querySelectorAll<HTMLAnchorElement>("a[href]"),
        ].some(
          (anchor) =>
            anchor.checkVisibility() &&
            new URL(anchor.href).origin === location.origin &&
            (new URL(anchor.href).pathname === "/" ||
              /\b(home|homepage|back to (the )?(site|start))\b/i.test(
                anchor.textContent ?? "",
              )),
        );
        const search = !!document.querySelector(
          "input[type=search], [role=search], input[name=q], input[name=search], input[name=query]",
        );
        return {
          heading: heading?.textContent?.trim() ?? null,
          words: words.length,
          home,
          search,
        };
      });
      if (!page404.heading)
        findings.push({ message: "no visible heading on the 404 page" });
      if (page404.words < 6)
        findings.push({
          message: `only ${page404.words} word(s) of explanation in the main content beside the heading, outside links and navigation (need >= 6, a sentence)`,
        });
      if (!page404.home)
        findings.push({ message: "no visible link to the home page" });
      if (!page404.search)
        findings.push({ message: "no search input or [role=search]" });
      return verdict(findings);
    },
  },
  {
    id: "UI-069",
    tier: "behavior",
    // The specimen is the in-flight state. In page mode the probe holds the first data request for 10 s, reloads,
    // and looks at 2 s.
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      let cleanup: (() => Promise<void>) | null = null;
      const held: Route[] = [];
      if (mode === "page") {
        // Hold one widget's endpoint: the first same-origin GET that is not analytics or logging.
        const origin = new URL(page.url()).origin;
        const background =
          /analytics|telemetry|collect|beacon|metrics|track|gtag|sentry|logging|\/log\b|csrf|heartbeat|ping\b/i;
        let target: string | null = null;
        cleanup = await interceptRequests(
          page,
          ["fetch", "xhr"],
          async (route) => {
            const request = route.request();
            const url = request.url();
            if (
              target === null &&
              request.method() === "GET" &&
              new URL(url).origin === origin &&
              !background.test(url)
            )
              target = url;
            if (target !== null && url === target) {
              held.push(route);
              return;
            }
            await route.fallback();
          },
        );
        await page.reload({ waitUntil: "domcontentloaded" });
        // The rule looks at 2 seconds: a spinner that is shown only after a delay (to avoid a flash) is not on screen
        // at the first request, and nothing announces the moment it should be.
        await page.waitForTimeout(2000);
        if (target === null) {
          await cleanup();
          cleanup = null;
          return {
            status: "not-applicable",
            reason:
              "The page made no same-origin data request (fetch or XHR) to delay.",
          };
        }
      }
      try {
        const outcome = await scope.evaluate((root, isPage) => {
          const loadingText = /loading|please wait/i;
          const indicator = (element: Element) =>
            element.matches("[aria-busy=true], [role=progressbar]") ||
            loadingText.test(element.textContent ?? "") ||
            element
              .getAnimations({ subtree: true })
              .some(
                (animation) =>
                  animation.effect?.getComputedTiming().iterations === Infinity,
              );
          let hasIndicator = indicator(root);
          const findings: { message: string; element: string }[] = [];
          const viewport = {
            width: window.innerWidth,
            height: window.innerHeight,
          };
          for (const element of root.querySelectorAll<HTMLElement>("*")) {
            if (!hasIndicator && indicator(element)) hasIndicator = true;
            const style = getComputedStyle(element);
            if (style.position !== "fixed" && style.position !== "absolute")
              continue;
            if (!element.checkVisibility({ opacityProperty: true })) continue;
            const rect = element.getBoundingClientRect();
            // On a page the reference is the viewport, so a widget's own spinner covering the widget is fine. A
            // fixture stage stands in for the viewport, so its positioned container is the reference there.
            const reference =
              isPage || style.position === "fixed" || !element.offsetParent
                ? { width: viewport.width, height: viewport.height }
                : element.offsetParent.getBoundingClientRect();
            const share =
              (rect.width * rect.height) /
              (reference.width * reference.height || 1);
            // An overlay is mostly spinner: an absolutely positioned page shell that merely contains a
            // "Loading comments" widget plus the rest of the page is not one.
            const overlayText = (element.innerText ?? "").trim();
            const isOverlay =
              overlayText.length <= 120 &&
              !element.querySelector("main, [role=main], h1, h2, table, form");
            if (share >= 0.9 && isOverlay && indicator(element)) {
              findings.push({
                message: `a ${style.position} element with a loading indicator covers ${(share * 100).toFixed(0)}% of the ${isPage || style.position === "fixed" ? "viewport" : "container"} (limit 90%)`,
                element: `${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ").join(".")}` : ""}`,
              });
            }
          }
          return { hasIndicator, findings };
        }, mode === "page");
        if (!outcome.hasIndicator)
          return {
            status: "not-applicable",
            reason: "Nothing in scope is loading.",
          };
        return verdict(outcome.findings);
      } finally {
        await cleanup?.();
        for (const route of held) await route.abort().catch(() => undefined);
      }
    },
  },
  {
    id: "UI-293",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const result = await scope.evaluate((root) => {
        const findings: { message: string; element: string }[] = [];
        let checked = 0;
        const visible = (element: Element) => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
        const emptyMessage = /^(?:no (?:matching|saved) [^.!?\n]{2,80}|no (?:results|matches)\b|nothing here yet\b|your [\w ’'-]{2,45} is empty\b)/i;
        const generic = /^no [\w ’'-]{2,45}(?: yet| found| available| to show| here| results| matches)(?:[.!?]|$)/i;
        for (const notice of root.querySelectorAll<HTMLElement>("p,h1,h2,h3,h4,[role=status],[role=heading]")) {
          const text = (notice.innerText || notice.textContent || "").trim();
          if (!visible(notice) || !(emptyMessage.test(text) || generic.test(text))) continue;
          const regions = 'main,section,article,aside,[role=region],[role=main],[role=list],dialog';
          const panel = notice.closest(regions) ?? root;
          const search = panel.querySelector('input[type=search],[role=searchbox]');
          // Text and actions may have separate wrappers. Stay within the same collection
          // and never use another region's action to satisfy this notice.
          const controls = [...panel.querySelectorAll<HTMLElement>(
            'a[href],button,[role=button],input:is([type=button],[type=submit],[type=reset],[type=image])',
          )]
            .filter((control) => root.contains(control) && (control.closest(regions) ?? root) === panel);
          const label = (control: HTMLElement) => {
            const labelledBy = control.getAttribute("aria-labelledby")?.trim().split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent).join(" ").trim();
            if (labelledBy) return labelledBy;
            const caption = control instanceof HTMLInputElement
              ? control.type === "image" ? control.alt : control.value || (control.type === "reset" ? "Reset" : "")
              : control.innerText;
            return control.getAttribute("aria-label") || caption || control.title;
          };
          const create = /\b(create|import|add|invite|start|new|save|upload|open|browse|choose|connect|load)\b/i;
          // A plural collection can be empty even when the whole action area was omitted.
          // A standalone status such as “No changes yet” does not identify a collection.
          const collection = /^no (?!changes?\b|updates?\b|errors?\b|warnings?\b)[\w ’'-]+s (?:yet|found|available|to show|here)\b/i.test(text);
          if (!emptyMessage.test(text) && !collection && !search && !controls.some((control) => create.test(label(control)))) continue;
          const filtered = /^no (matching|results|matches)\b/i.test(text) || (search instanceof HTMLInputElement && !!search.value);
          // “No projects found” can follow a non-text filter or an empty collection.
          // Accept explicit filter recovery in this case without counting unrelated resets.
          const ambiguousResults = /\bfound\b/i.test(text);
          const recovery = /\b(clear|reset|remove|show all|try again|change|edit|search|back)\b/i;
          const filterRecovery = /\b(?:(?:clear|reset|remove|edit|change) (?:all )?(?:filters?|search|criteria)|show all)\b/i;
          const relevant = (name: string) => filtered ? recovery.test(name) :
            create.test(name) || (ambiguousResults && filterRecovery.test(name));
          checked++;
          const element = text.slice(0, 60);
          const actions = controls.filter((control) =>
            visible(control) && !control.matches(':disabled,[aria-disabled=true]') &&
            !control.closest('header,nav,[role=toolbar],[inert]') && relevant(label(control)));
          if (!actions.length)
            findings.push({ element, message: "Empty results need a usable local action to start or recover. Header actions alone leave the empty area stranded." });
          if (!filtered && search && visible(search) && /\byet\b/i.test(notice.innerText))
            findings.push({ element, message: "Search is visible before the first item exists. Offer creation or import in the empty workspace." });
        }
        return { checked, findings };
      });
      return result.checked ? verdict(result.findings) : { status: "not-applicable", reason: "No visible empty collection message." };
    },
  },
];
