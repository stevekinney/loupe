import type { Locator, Page, Request } from "playwright";
import { trackNumberFields } from "../observations";
import type { Finding, Probe, ProbeResult } from "../types";

const result = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const settle = (page: Page, milliseconds = 150) =>
  page.waitForTimeout(milliseconds);

/** Waits for the page to render two frames, so a state change the click triggered has painted. */
const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

const notApplicable = (reason: string): ProbeResult => ({
  status: "not-applicable",
  reason,
});

const SIZE_PATTERN = /(?<![\d,])((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)(?![\d,])\s*(bytes?|B|KiB|MiB|GiB|KB|MB|GB)\b/i;
const UNIT_BYTES: Record<string, number> = {
  B: 1,
  BYTE: 1,
  BYTES: 1,
  KB: 1024,
  KIB: 1024,
  MB: 1024 * 1024,
  MIB: 1024 * 1024,
  GB: 1024 * 1024 * 1024,
  GIB: 1024 * 1024 * 1024,
};

const EXTENSION_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  csv: "text/csv",
  txt: "text/plain",
  json: "application/json",
  zip: "application/zip",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const FAMILY_EXTENSION: Record<string, string> = {
  image: "png",
  video: "mp4",
  audio: "mp3",
  text: "txt",
};

/**
 * A generated file the input's `accept` list takes, so the page's own type check does not reject the upload
 * before the behavior under test happens.
 */
function acceptedFile(accept: string | null): {
  name: string;
  mimeType: string;
} {
  for (const raw of (accept ?? "").split(",")) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;
    let extension: string | undefined;
    if (token.startsWith(".")) extension = token.slice(1);
    else if (token.endsWith("/*"))
      extension = FAMILY_EXTENSION[token.slice(0, -2)];
    else if (token.includes("/"))
      extension = Object.entries(EXTENSION_MIME).find(
        ([, mime]) => mime === token,
      )?.[0];
    if (!extension) continue;
    const mimeType =
      token.includes("/") && !token.endsWith("/*")
        ? token
        : (EXTENSION_MIME[extension] ?? "application/octet-stream");
    return { name: `loupe-upload.${extension}`, mimeType };
  }
  return { name: "loupe-upload.bin", mimeType: "application/octet-stream" };
}

// Every slice of the synthetic file has the same bytes, even without a
// Content-Range header. A small event sent with the same MIME does not.
const uploadByte = 1;
function carriesFile(request: Request, size: number, mimeType: string) {
  if (!/^(POST|PUT|PATCH)$/.test(request.method())) return false;
  const headers = request.headers();
  const type = (headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  const body = request.postDataBuffer();
  if (type === "multipart/form-data" && body?.includes('filename="')) return true;
  if (headers["content-range"]?.endsWith(`/${size}`)) return true;
  // A small JSON event about a selected file is not the selected JSON file.
  // Only fall back to MIME when the request size is unavailable.
  const length = body?.length ?? Number(headers["content-length"]);
  if (Number.isFinite(length)) {
    if (length >= size / 2) return true;
    return !!body?.length && body.every(byte => byte === uploadByte);
  }
  return type === mimeType || type === "multipart/form-data" ||
    type === "application/octet-stream" || /^(image|video|audio)\//.test(type);
}

const describeElement = (element: Locator) =>
  element.evaluate((node) => {
    const label = node.getAttribute("aria-label") ?? node.getAttribute("name");
    return `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${label ? `[${label}]` : ""}`;
  });

export const probes: Probe[] = [
  {
    id: "UI-234",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen has no file input to feed and no network to throttle; it is a picture of a spinner beside a picture of a progress bar.",
    },
    async run({ page, scope }) {
      const input = scope.locator('input[type="file"]').first();
      if ((await input.count()) === 0) {
        return notApplicable("No file input in scope.");
      }
      const file = acceptedFile(await input.getAttribute("accept"));
      const size = 2 * 1024 * 1024;
      let uploading = false;
      const onRequest = (request: Request) => {
        if (carriesFile(request, size, file.mimeType)) uploading = true;
      };
      const session = await page.context().newCDPSession(page);
      page.on("request", onRequest);
      try {
        await session.send("Network.enable");
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: 50 * 1024,
        });
        await input.setInputFiles({
          ...file,
          // Large enough to take far longer than the whole check at 50 KB/s (40 seconds), small enough that handing it
          // to the browser costs little of the budget.
          buffer: Buffer.alloc(size, uploadByte),
        });
        const form = input.locator("xpath=ancestor::form[1]");
        let submit: Locator | null = null;
        if ((await form.count()) > 0) {
          const candidate = form
            .locator(
              'button[type="submit"], input[type="submit"], button:not([type])',
            )
            .filter({ hasNotText: /cancel|reset|clear|remove/i })
            .first();
          if ((await candidate.count()) > 0) submit = candidate;
        }
        if (!submit && !uploading) {
          // An upload control outside a form, or in one without a submit button: the nearest visible button that
          // says it uploads or sends.
          for (let depth = 1; depth <= 3 && !submit; depth++) {
            const candidate = input
              .locator(`xpath=ancestor::*[${depth}]`)
              .getByRole("button", {
                name: /upload|attach|send (?:the )?files?/i,
              })
              .filter({ visible: true })
              .filter({
                hasNotText:
                  /cancel|stop|abort|reset|clear|remove|choose|browse/i,
              })
              .first();
            if ((await candidate.count()) > 0) submit = candidate;
          }
        }
        if (submit && !uploading)
          await submit
            .click({ noWaitAfter: true, timeout: 2000 })
            .catch(() => {});
        const sample = () =>
          scope.evaluate((root) => {
            const bar = [
              ...root.querySelectorAll('progress, [role="progressbar"]'),
            ].find((element) => {
              const style = getComputedStyle(element);
              const box = element.getBoundingClientRect();
              return (
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                box.width > 0 &&
                box.height > 0
              );
            });
            if (!bar) return null;
            const raw =
              bar instanceof HTMLProgressElement && bar.hasAttribute("value")
                ? bar.value
                : Number.parseFloat(bar.getAttribute("aria-valuenow") ?? "");
            return { value: Number.isNaN(raw) ? null : raw };
          });
        // Stand-in for the 3 second wait: resolve once a visible bar exists, or the DOM has gone quiet for a full second, capped at 3 seconds.
        await page
          .waitForFunction(
            () =>
              new Promise<boolean>((resolve) => {
                const visibleBar = () =>
                  [
                    ...document.querySelectorAll(
                      'progress, [role="progressbar"]',
                    ),
                  ].some((element) => {
                    const style = getComputedStyle(element);
                    const box = element.getBoundingClientRect();
                    return (
                      style.display !== "none" &&
                      style.visibility !== "hidden" &&
                      box.width > 0 &&
                      box.height > 0
                    );
                  });
                let quiet: ReturnType<typeof setTimeout> | undefined;
                const finish = () => {
                  observer.disconnect();
                  clearTimeout(quiet);
                  clearTimeout(cap);
                  resolve(true);
                };
                const arm = () => {
                  clearTimeout(quiet);
                  quiet = setTimeout(finish, 1000);
                };
                const observer = new MutationObserver(() => {
                  if (visibleBar()) finish();
                  else arm();
                });
                observer.observe(document, {
                  subtree: true,
                  childList: true,
                  attributes: true,
                  characterData: true,
                });
                const cap = setTimeout(finish, 3000);
                if (visibleBar()) finish();
                else arm();
              }),
            undefined,
            { timeout: 4000 },
          )
          .catch(() => {});
        const first = await sample();
        // Stand-in for the 2 second wait: poll until the value rises, capped at 2 seconds.
        if (first && first.value !== null) {
          await scope
            .evaluate(
              (root, base) =>
                new Promise<void>((resolve) => {
                  const read = () => {
                    // The same bar `sample` reads: the first visible one.
                    const bar = [
                      ...root.querySelectorAll(
                        'progress, [role="progressbar"]',
                      ),
                    ].find((element) => {
                      const style = getComputedStyle(element);
                      const box = element.getBoundingClientRect();
                      return (
                        style.display !== "none" &&
                        style.visibility !== "hidden" &&
                        box.width > 0 &&
                        box.height > 0
                      );
                    });
                    if (!bar) return null;
                    return bar instanceof HTMLProgressElement &&
                      bar.hasAttribute("value")
                      ? bar.value
                      : Number.parseFloat(
                          bar.getAttribute("aria-valuenow") ?? "",
                        );
                  };
                  const started = performance.now();
                  const tick = () => {
                    const value = read();
                    if (
                      (value !== null && value > base) ||
                      performance.now() - started > 2000
                    )
                      return resolve();
                    requestAnimationFrame(tick);
                  };
                  tick();
                }),
              first.value,
            )
            .catch(() => {});
        }
        if (!uploading) {
          if (submit || first) return {
            status: "not-verified",
            reason: "The control suggested an upload but no request carrying the file was observed.",
          };
          return notApplicable("File selection produced no network upload or upload action.");
        }
        const second = await sample();
        const findings: Finding[] = [];
        if (!first) {
          findings.push({
            message:
              "no visible <progress> or [role=progressbar] within 3 seconds of starting the upload (a spinner alone fails)",
          });
        } else if (
          first.value === null ||
          second?.value === null ||
          second === null ||
          second.value <= first.value
        ) {
          findings.push({
            message: `progress value ${first.value ?? "indeterminate"} when first seen and ${second?.value ?? "indeterminate"} up to 2 seconds later (limit: strictly higher at the later sample)`,
          });
        }
        const cancel = scope
          .getByRole("button", { name: /cancel|stop|abort/i })
          .filter({ visible: true });
        if ((await cancel.count()) === 0) {
          findings.push({
            message:
              "no visible cancel control during the upload (limit: at least 1)",
          });
        }
        return result(findings);
      } finally {
        page.off("request", onRequest);
        await session
          .send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          })
          .catch(() => {});
        await session.detach().catch(() => {});
      }
    },
  },
  {
    id: "UI-235",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen has no file input to select a file with and no upload request to count; both stages are static text showing the message.",
    },
    async run({ page, scope }) {
      const input = scope.locator('input[type="file"]').first();
      if ((await input.count()) === 0) {
        return notApplicable("No file input in scope.");
      }
      const hint = await input.evaluate((element) => {
        const texts: string[] = [];
        const labelled = (element as HTMLInputElement).labels;
        for (const label of labelled ?? []) texts.push(label.innerText);
        for (const id of (element.getAttribute("aria-describedby") ?? "").split(
          /\s+/,
        )) {
          const target = id ? document.getElementById(id) : null;
          if (target) texts.push(target.innerText);
        }
        let container: Element | null = element.parentElement;
        for (let depth = 0; depth < 2 && container; depth++) {
          texts.push((container as HTMLElement).innerText ?? "");
          container = container.parentElement;
          if (container === document.body) break;
        }
        return texts.join("\n");
      });
      const match = hint.match(SIZE_PATTERN);
      if (!match) {
        return {
          status: "fail",
          findings: [
            {
              message:
                "no size limit (a number with bytes, KB, KiB, MB, MiB, GB or GiB) in the control's label or nearby text before a file is chosen",
              element: await describeElement(input),
            },
          ],
        };
      }
      const unit = (match[2] ?? "").toUpperCase();
      const limit = Math.round(
        Number.parseFloat((match[1] ?? "0").replaceAll(",", "")) *
          (UNIT_BYTES[unit] ?? 1),
      );
      // Playwright refuses in-memory file payloads over 50 MB.
      if (limit >= 50 * 1024 * 1024) {
        return {
          status: "not-verified",
          reason: `The stated limit (${match[0]}) is too large to generate an oversized in-memory file.`,
        };
      }
      const uploaded = acceptedFile(await input.getAttribute("accept"));
      const size = limit + 1;
      const writes: string[] = [];
      const onRequest = (request: Request) => {
        if (carriesFile(request, size, uploaded.mimeType))
          writes.push(`${request.method()} ${request.url()}`);
      };
      page.on("request", onRequest);
      try {
        const readLines = () =>
          scope.evaluate((root) => {
            const lines = ((root as HTMLElement).innerText ?? "")
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean);
            const alerts = [...root.querySelectorAll('[role="alert"]')]
              .map((element) => (element as HTMLElement).innerText.trim())
              .filter(Boolean);
            const invalid = root.querySelectorAll(
              '[aria-invalid="true"]',
            ).length;
            return { lines, alerts, invalid };
          });
        const before = await readLines();
        await input.setInputFiles({
          ...uploaded,
          buffer: Buffer.alloc(size, uploadByte),
        });
        await settle(page, 1000);
        const after = await readLines();
        // Only lines and alerts that were not on the page before the file was chosen can be the error.
        const newLines = after.lines.filter(
          (line) => !before.lines.includes(line),
        );
        const newAlerts = after.alerts.filter(
          (line) => !before.alerts.includes(line),
        );
        const errorVisible =
          newAlerts.length > 0 ||
          after.invalid > before.invalid ||
          newLines.some((line) =>
            /too (large|big)|exceed|larger than|over the (limit|maximum)|maximum|\bmax\b|limit|\bsize\b/i.test(
              line,
            ),
          );
        const findings: Finding[] = [];
        if (writes.length > 0) {
          findings.push({
            message: `${writes.length} upload request(s) sent for a file of limit + 1 byte (limit 0): ${writes[0]}`,
          });
        }
        if (!errorVisible) {
          findings.push({
            message:
              "no visible error (role=alert or new error text) within 1 second of choosing a file over the limit",
          });
        }
        return result(findings);
      } finally {
        page.off("request", onRequest);
      }
    },
  },
  {
    id: "UI-236",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The fixed specimen has move buttons but no script behind them, so activating one never reorders the list and the live region never speaks.",
    },
    async run({ page, scope }) {
      const genericMoveDown = scope
        .getByRole("button", {
          name: /\bmove\b.*\b(down|later|lower|forward)\b|^\s*(down|↓|⬇|▼)\s*$/i,
          disabled: false,
        })
        .filter({ visible: true })
        .first();
      const selectedItem = scope
        .locator('[aria-pressed="true"]')
        .filter({ visible: true })
        .first();
      const selectedName =
        (await selectedItem.count()) > 0
          ? await selectedItem.evaluate((element) => {
              const named =
                element.getAttribute("aria-label") ??
                element.textContent ??
                "";
              return named
                .replace(/^\s*\d+[.)]?\s*/, "")
                .replace(/\b(?:selected|active|current)\b/gi, "")
                .replace(/\s+/g, " ")
                .trim();
            })
          : "";
      let associatedMove: Locator | null = null;
      const selectedId =
        (await selectedItem.count()) > 0
          ? await selectedItem.getAttribute("id")
          : null;
      if (selectedId) {
        const controls = scope
          .locator("button[aria-controls]")
          .filter({ visible: true });
        for (let index = 0; index < (await controls.count()); index++) {
          const candidate = controls.nth(index);
          if ((await candidate.getAttribute("aria-controls")) !== selectedId)
            continue;
          const name =
            (await candidate.getAttribute("aria-label")) ??
            (await candidate.innerText());
          if (
            /\b(move|later|down|forward|lower)\b/i.test(name) &&
            (!selectedName || name.toLowerCase().includes(selectedName.toLowerCase()))
          ) {
            associatedMove = candidate;
            break;
          }
        }
      }
      const detachedMove = selectedName
        ? scope
            .getByRole("button", {
              name: new RegExp(
                `^\\s*Move\\s+${selectedName.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\s+(?:later|down|forward|lower)\\s*$`,
                "i",
              ),
              disabled: false,
            })
            .filter({ visible: true })
            .first()
        : genericMoveDown;
      const hasButton = associatedMove !== null || (await detachedMove.count()) > 0;
      const moveDown = associatedMove ?? (hasButton ? detachedMove : genericMoveDown);
      // Drag-only reordering shows up as the same handle or draggable marker repeated across three or more sibling
      // rows. A single slider or resize handle is not a list.
      const reorderable = await scope.evaluate((root) => {
        const groups = new Map<Element, number>();
        for (const element of root.querySelectorAll("*")) {
          const className = String(element.getAttribute("class") ?? "");
          const marked =
            (element.getAttribute("draggable") === "true" &&
              !["IMG", "A"].includes(element.tagName)) ||
            element.hasAttribute("aria-grabbed") ||
            element.getAttribute("aria-roledescription") === "sortable" ||
            /sortable|drag-?handle|grip|draggable|reorder/i.test(className) ||
            /\bdrag\b|reorder/i.test(
              `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""}`,
            ) ||
            (element.children.length === 0 &&
              /^[⠿⋮≡☰]+$/.test((element.textContent ?? "").trim()));
          const group = element.parentElement?.parentElement;
          if (marked && group) groups.set(group, (groups.get(group) ?? 0) + 1);
        }
        return [...groups.values()].some((count) => count >= 3);
      });
      if (!hasButton && !reorderable) {
        return notApplicable("No reorderable list in scope.");
      }
      // Without move buttons, a reorder handle that works from the keyboard (Space to pick up, an arrow key to move,
      // Space to drop) also satisfies the rule: the first focusable control marked as a handle.
      let keyboardHandle = false;
      if (!hasButton) {
        keyboardHandle = await scope.evaluate((root) => {
          for (const old of document.querySelectorAll("[data-loupe-handle]"))
            old.removeAttribute("data-loupe-handle");
          const marker = /drag|reorder|grab|grip|handle|sortable|move/i;
          const candidate = [
            ...root.querySelectorAll<HTMLElement>(
              'button, [role="button"], [tabindex], [aria-roledescription="sortable"]',
            ),
          ].find((element) => {
            const box = element.getBoundingClientRect();
            if (element.tabIndex < 0 || box.width === 0 || box.height === 0)
              return false;
            const text = (element.textContent ?? "").trim();
            return (
              /^[⠿⋮≡☰]+$/.test(text) ||
              marker.test(
                `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""} ${element.getAttribute("class") ?? ""} ${element.getAttribute("aria-roledescription") ?? ""}`,
              )
            );
          });
          candidate?.setAttribute("data-loupe-handle", "");
          return candidate !== undefined;
        });
      }
      const handle = keyboardHandle
        ? scope.locator("[data-loupe-handle]").first()
        : moveDown;
      const rowAnchor =
        !keyboardHandle && (await selectedItem.count()) > 0
          ? selectedItem
          : handle;
      if (!hasButton && !keyboardHandle) {
        return {
          status: "fail",
          findings: [
            {
              message:
                "list items can be dragged but no keyboard-operable move control (button named move down) exists",
            },
          ],
        };
      }
      // Marks the list that holds the row with the move-down control and returns that row's index.
      const tag = () =>
        rowAnchor.evaluate((button) => {
          for (const old of document.querySelectorAll("[data-loupe-list]"))
            old.removeAttribute("data-loupe-list");
          for (const old of document.querySelectorAll("[data-loupe-row]"))
            old.removeAttribute("data-loupe-row");
          const strip = (row: Element) => {
            const clone = row.cloneNode(true) as Element;
            const item = clone.querySelector<HTMLElement>(
              '[aria-pressed="true"], [data-chroma-module] > button',
            );
            const itemLabel =
              item?.getAttribute("aria-label") ?? item?.textContent ?? "";
            for (const control of clone.querySelectorAll(
              "button, svg, [aria-hidden='true'], [role='button']",
            ))
              control.remove();
            return (itemLabel || clone.textContent || "")
              .replace(/[⠿⋮≡☰↑↓]/g, "")
              .replace(/\s+/g, " ")
              .trim();
          };
          let row: Element | null = button.closest(
            '[data-chroma-module], [aria-pressed="true"]',
          );
          if (!row) row = button.closest(
            'li, [role="listitem"], [role="row"], [role="option"], tr',
          );
          if (!row) {
            for (
              let ancestor = button.parentElement;
              ancestor?.parentElement;
              ancestor = ancestor.parentElement
            ) {
              const siblings = [...ancestor.parentElement.children].filter(
                (sibling) => sibling.tagName === ancestor.tagName,
              );
              if (siblings.length >= 2 && strip(ancestor) !== "") {
                row = ancestor;
                break;
              }
            }
          }
          if (!row?.parentElement) return null;
          const parent = row.parentElement;
          const siblings = [...parent.children].filter((candidate) => {
            if (candidate.tagName !== row?.tagName) return false;
            return (
              candidate.hasAttribute("draggable") ||
              candidate.hasAttribute("data-chroma-module") ||
              candidate.querySelector(
                'button, [role="button"], [data-loupe-handle], [aria-roledescription="sortable"]',
              ) !== null
            );
          });
          if (siblings.length < 2 || !siblings.includes(row)) return null;
          parent.setAttribute("data-loupe-list", "");
          siblings.forEach((candidate) =>
            candidate.setAttribute("data-loupe-row", ""),
          );
          return siblings.indexOf(row);
        });
      const rowsText = () =>
        scope.locator("[data-loupe-list]").evaluate(
          (list) =>
            [...list.querySelectorAll<HTMLElement>(":scope > [data-loupe-row]")].map((row) => {
              const clone = row.cloneNode(true) as Element;
              const item = clone.querySelector<HTMLElement>(
                '[aria-pressed="true"], [data-chroma-module] > button',
              );
              const itemLabel =
                item?.getAttribute("aria-label") ?? item?.textContent ?? "";
              for (const control of clone.querySelectorAll(
                "button, svg, [aria-hidden='true'], [role='button']",
              ))
                control.remove();
              return (itemLabel || clone.textContent || "")
                .replace(/[⠿⋮≡☰↑↓]/g, "")
                .replace(/\s+/g, " ")
                .trim();
            }),
          undefined,
          { timeout: 2000 },
        );
      const liveText = () =>
        page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]',
            ),
          ]
            .map((element) => (element as HTMLElement).innerText.trim())
            .filter(Boolean),
        );
      try {
        const index = await tag();
        if (index === null) {
          return {
            status: "not-verified",
            reason:
              "Could not identify the list row that holds the first move-down control.",
          };
        }
        const reachable = await moveDown.evaluate(
          (button) => (button as HTMLElement).tabIndex >= 0,
        );
        const before = await rowsText();
        const liveBefore = await liveText();
        // Everything a live region says while the keys are pressed: a handle may announce each step, and the last
        // message alone (such as "Dropped") need not name the position.
        await page.evaluate(() => {
          const live =
            '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]';
          const heard: string[] = [];
          const hear = (node: Node) => {
            const element = node instanceof Element ? node : node.parentElement;
            const region =
              element?.closest(live) ?? element?.querySelector(live);
            const text = (region as HTMLElement | null)?.innerText?.trim();
            if (text) heard.push(text);
          };
          const observer = new MutationObserver((records) => {
            for (const record of records) {
              hear(record.target);
              for (const node of record.addedNodes) hear(node);
            }
          });
          observer.observe(document, {
            subtree: true,
            childList: true,
            characterData: true,
          });
          (window as unknown as Record<string, unknown>).__loupeHeard = {
            heard,
            observer,
          };
        });
        await moveDown.focus();
        if (keyboardHandle) {
          for (const key of ["Space", "ArrowDown", "Space"]) {
            await page.keyboard.press(key);
            await settle(page, 100);
          }
        } else await page.keyboard.press("Enter");
        await settle(page, 300);
        // Re-tag after activation because a reactive list may recreate every tile and discard probe markers.
        await tag();
        const after = await rowsText().catch(() => null);
        if (after === null) {
          return {
            status: "not-verified",
            reason:
              "The list was re-rendered into a new container, so its order could not be read back after activation.",
          };
        }
        const liveAfter = await liveText();
        const heard = await page.evaluate(() => {
          const holder = (window as unknown as Record<string, unknown>)
            .__loupeHeard as
            { heard: string[]; observer: MutationObserver } | undefined;
          holder?.observer.disconnect();
          delete (window as unknown as Record<string, unknown>).__loupeHeard;
          return holder?.heard ?? [];
        });
        const findings: Finding[] = [];
        if (!reachable) {
          findings.push({
            message:
              "the move-down control has tabindex -1 (limit: reachable with Tab and Shift+Tab)",
          });
        }
        const expected = [...before];
        if (index + 1 < expected.length)
          [expected[index], expected[index + 1]] = [
            expected[index + 1] ?? "",
            expected[index] ?? "",
          ];
        if (JSON.stringify(after) !== JSON.stringify(expected)) {
          findings.push({
            message: `order [${before.join(", ")}] became [${after.join(", ")}] after keyboard activation (limit: item ${index + 1} moved down exactly one position)`,
          });
        }
        const spoken = [
          ...heard.filter((text) => !liveBefore.includes(text)),
          ...liveAfter.filter((text) => !liveBefore.includes(text)),
        ].join(" ");
        if (
          !/\b(\d+|first|second|third|fourth|fifth|last|top|bottom)\b|position/i.test(
            spoken,
          )
        ) {
          findings.push({
            message: `no live region announced the new position: new live text "${spoken.slice(0, 60)}" (limit: names the position)`,
          });
        }
        return result(findings);
      } finally {
        await scope
          .evaluate(() => {
            for (const element of document.querySelectorAll(
              "[data-loupe-list], [data-loupe-row], [data-loupe-handle]",
            )) {
              element.removeAttribute("data-loupe-list");
              element.removeAttribute("data-loupe-row");
              element.removeAttribute("data-loupe-handle");
            }
          })
          .catch(() => {});
      }
    },
  },
  {
    id: "UI-237",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is two static pictures of a closed control; there is no menu to open or options to choose, so the check's selection steps cannot run.",
    },
    async run({ page, scope }) {
      const triggers = scope
        .locator(
          '[role="combobox"], button[aria-haspopup="listbox"], [aria-haspopup="listbox"]',
        )
        .filter({ visible: true });
      const handles = (await triggers.elementHandles()).slice(0, 6);
      if (handles.length === 0) {
        return notApplicable("No combobox or listbox trigger in scope.");
      }
      let sawOpenable = false;
      for (const trigger of handles) {
        try {
          await trigger.click({ timeout: 2000 });
        } catch {
          continue;
        }
        sawOpenable = true;
        const listbox = page
          .locator('[role="listbox"][aria-multiselectable="true"]')
          .filter({ visible: true })
          .first();
        // The menu is the opening's result: wait for it (up to the old 250 ms) rather than for a fixed delay.
        await listbox
          .waitFor({ state: "attached", timeout: 250 })
          .catch(() => {});
        await frames(page);
        if ((await listbox.count()) === 0) {
          await page.keyboard.press("Escape");
          await settle(page, 100);
          continue;
        }
        const options = listbox.getByRole("option");
        if ((await options.count()) < 3) {
          await page.keyboard.press("Escape");
          return notApplicable(
            "The multi-select has fewer than three options.",
          );
        }
        const labels: string[] = [];
        try {
          for (let index = 0; index < 3; index++) {
            const option = options.nth(index);
            // An option may carry a check mark or count on later lines; its label is the first line.
            const text = ((await option.innerText({ timeout: 2000 })) ?? "")
              .split("\n")
              .map((line) => line.trim())
              .find(Boolean);
            labels.push(text ?? "");
            await option.click({ timeout: 2000 });
            await frames(page);
          }
        } catch {
          await page.keyboard.press("Escape");
          return {
            status: "not-verified",
            reason:
              "Choosing three options failed: an option closed the list or was covered before the third was chosen.",
          };
        }
        await page.keyboard.press("Escape");
        // The labels must show in the closed control, not in the menu: wait for the menu to close (up to the old 250 ms).
        await listbox
          .waitFor({ state: "hidden", timeout: 250 })
          .catch(() => {});
        // The closed control updates after the menu closes: read what it shows, waiting until every label does (up to
        // the old 250 ms). The control's own text, its wrapper's and its grandparent's count, so chips beside the
        // control are read; the menu's own text never does, whether it is closed by display, visibility, opacity or
        // a clip, and neither does any other text a person cannot see.
        const text = await trigger.evaluate(async (handle, wanted) => {
          const element = handle as Element;
          const popup =
            '[role="listbox"], [role="menu"], [role="dialog"], dialog, [popover]';
          const containers: Element[] = [element];
          for (
            let parent = element.parentElement, depth = 0;
            parent && depth < 2;
            parent = parent.parentElement, depth++
          ) {
            if (["BODY", "HTML", "MAIN"].includes(parent.tagName)) break;
            containers.push(parent);
          }
          const read = () => {
            const parts: string[] = [];
            if (element instanceof HTMLInputElement) parts.push(element.value);
            for (const container of containers) {
              const walker = document.createTreeWalker(
                container,
                NodeFilter.SHOW_TEXT,
              );
              for (
                let node = walker.nextNode();
                node;
                node = walker.nextNode()
              ) {
                const parent = node.parentElement;
                const owner = parent?.closest(popup);
                if (
                  !parent ||
                  (owner && !owner.contains(element)) ||
                  !parent.checkVisibility({
                    opacityProperty: true,
                    visibilityProperty: true,
                  })
                )
                  continue;
                parts.push(node.textContent ?? "");
              }
            }
            return parts.join(" ").toLowerCase();
          };
          const present = (current: string) =>
            wanted.every(
              (label) => label !== "" && current.includes(label.toLowerCase()),
            );
          const deadline = performance.now() + 250;
          let current = read();
          while (!present(current) && performance.now() < deadline) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            current = read();
          }
          return current;
        }, labels);
        const missing = labels.filter(
          (label) => label === "" || !text.includes(label.toLowerCase()),
        );
        return missing.length === 0
          ? { status: "pass" }
          : {
              status: "fail",
              findings: [
                {
                  message: `closed control text "${text.trim().slice(0, 60)}" is missing selected labels: ${missing.join(", ")} (limit: all three present)`,
                },
              ],
            };
      }
      return notApplicable(
        sawOpenable
          ? "No listbox with aria-multiselectable opened from a trigger in scope."
          : "No combobox or listbox trigger in scope could be opened.",
      );
    },
  },
  {
    id: "UI-238",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen date range is made of divs, not date inputs, so nothing can be filled, submitted or read for a min attribute.",
    },
    async run({ page, scope }) {
      // Two unrelated date fields (a birth date and a start date) are not a range. Pair them by their names, or by
      // being the only two date inputs in a shared form, fieldset or group.
      const paired = await scope.evaluate((root) => {
        for (const old of document.querySelectorAll("[data-loupe-date]"))
          old.removeAttribute("data-loupe-date");
        const inputs = [
          ...root.querySelectorAll<HTMLInputElement>('input[type="date"]'),
        ].filter((input) => {
          const box = input.getBoundingClientRect();
          const style = getComputedStyle(input);
          return (
            box.width > 0 && box.height > 0 && style.visibility !== "hidden"
          );
        });
        const nameOf = (input: HTMLInputElement) =>
          `${input.getAttribute("aria-label") ?? ""} ${input.name} ${input.id} ${[
            ...(input.labels ?? []),
          ]
            .map((label) => label.textContent ?? "")
            .join(" ")}`;
        const ends =
          /(?:^|[^A-Za-z])(?:end|End|END|until|Until|through|Through|to|To|return|Return|check-?out|Check-?out|departure|Departure)(?:[^a-z]|$)/;
        const starts =
          /(?:^|[^A-Za-z])(?:start|Start|begin|Begin|from|From|check-?in|Check-?in|arrival|Arrival)(?:[^a-z]|$)/;
        let pair: [HTMLInputElement, HTMLInputElement] | null = null;
        inputs.forEach((input, index) => {
          if (pair || index === 0 || !ends.test(nameOf(input))) return;
          const earlier =
            inputs
              .slice(0, index)
              .reverse()
              .find((candidate) => starts.test(nameOf(candidate))) ??
            inputs[index - 1];
          if (earlier) pair = [earlier, input];
        });
        // Two date fields in one group, the first of which is named like the start of a range.
        if (
          !pair &&
          inputs.length === 2 &&
          starts.test(nameOf(inputs[0] as HTMLInputElement))
        ) {
          const [first, second] = inputs as [
            HTMLInputElement,
            HTMLInputElement,
          ];
          const group = first.closest('form, fieldset, [role="group"]');
          if (
            group &&
            group === second.closest('form, fieldset, [role="group"]')
          )
            pair = [first, second];
        }
        if (!pair) return false;
        (pair as [HTMLInputElement, HTMLInputElement])[0].setAttribute(
          "data-loupe-date",
          "start",
        );
        (pair as [HTMLInputElement, HTMLInputElement])[1].setAttribute(
          "data-loupe-date",
          "end",
        );
        return true;
      });
      if (!paired) {
        return notApplicable("No start and end date pair in scope.");
      }
      const start = scope.locator('[data-loupe-date="start"]');
      const end = scope.locator('[data-loupe-date="end"]');
      const alertTexts = () =>
        scope
          .locator('[role="alert"]')
          .filter({ visible: true })
          .allInnerTexts();
      const startValue = "2026-03-14";
      const endValue = "2026-03-02";
      const requests: string[] = [];
      const onRequest = (request: {
        method(): string;
        url(): string;
        postData(): string | null;
      }) => {
        const body = `${request.url()} ${request.postData() ?? ""}`;
        if (body.includes(startValue) && body.includes(endValue))
          requests.push(`${request.method()} ${request.url()}`);
      };
      page.on("request", onRequest);
      try {
        await start.fill(startValue);
        await end.fill(endValue);
        await settle(page, 100);
        const min = await end.getAttribute("min");
        // A minimum on the start date, or the day after it (a check-out must follow its check-in), leaves no way to
        // pick an end before the start. ISO dates sort as text.
        if (
          min !== null &&
          /^\d{4}-\d{2}-\d{2}$/.test(min) &&
          min >= startValue
        )
          return { status: "pass" };
        const alertsBefore = await alertTexts();
        const form = end.locator("xpath=ancestor::form[1]");
        const submit =
          (await form.count()) > 0
            ? form
                .locator(
                  'button[type="submit"], input[type="submit"], button:not([type])',
                )
                .first()
            : scope
                .getByRole("button", {
                  name: /\b(search|apply|filter|submit|go|update|show|find|check availability)\b/i,
                })
                .first();
        if ((await submit.count()) > 0)
          await submit
            .click({ noWaitAfter: true, timeout: 2000 })
            .catch(() => {});
        else await end.press("Enter");
        await settle(page, 500);
        // A GET form navigates away on submit, which removes the marked inputs; read them only if they remain.
        const read = async () => {
          try {
            return {
              invalid:
                (await end.getAttribute("aria-invalid", { timeout: 1500 })) ===
                "true",
              swapped:
                (await start.inputValue({ timeout: 1500 })) === endValue &&
                (await end.inputValue({ timeout: 1500 })) === startValue,
              newAlert: (await alertTexts()).some(
                (text) => text.trim() !== "" && !alertsBefore.includes(text),
              ),
            };
          } catch {
            return { invalid: false, swapped: false, newAlert: false };
          }
        };
        const state = await read();
        if (state.swapped) return { status: "pass" };
        if ((state.invalid || state.newAlert) && requests.length === 0)
          return { status: "pass" };
        return {
          status: "fail",
          findings: [
            {
              message:
                requests.length > 0
                  ? `request sent with end ${endValue} before start ${startValue}: ${requests[0]}`
                  : `end input has min="${min ?? ""}" (limit: ${startValue}) and no visible error or aria-invalid for an end date before the start`,
            },
          ],
        };
      } finally {
        page.off("request", onRequest);
        await scope
          .evaluate(() => {
            for (const element of document.querySelectorAll(
              "[data-loupe-date]",
            ))
              element.removeAttribute("data-loupe-date");
          })
          .catch(() => {});
      }
    },
  },
  {
    id: "UI-240",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's quantity field is a div with a text readout, not an input[type=number], so a real wheel event has nothing to change.",
    },
    async run({ page, scope }) {
      const inputs = scope
        .locator('input[type="number"]:enabled:not([readonly]):not([inert] *)')
        .filter({ visible: true });
      const originals = await inputs.elementHandles();
      if (!originals.length) return notApplicable("No editable number input in scope.");
      const findings: Finding[] = [];
      let missed = 0;
      const find = await scope.evaluateHandle(trackNumberFields, originals);
      try {
        for (let index = 0; index < originals.length; index++) {
          const target = { find, index };
          const position = await inputs.evaluateAll((fields, { find, index }) => {
            const current = find(fields, index);
            return current ? fields.indexOf(current) : -1;
          }, target);
          if (position === -1) {
            missed++;
            continue;
          }
          const input = inputs.nth(position);
          await input.scrollIntoViewIfNeeded();
          await input.focus();
          const box = await input.boundingBox();
          if (!box || !(await inputs.evaluateAll((fields, { find, index }) =>
            document.activeElement === find(fields, index), target))) {
            missed++;
            continue;
          }
          const observe = await input.evaluateHandle((field: HTMLInputElement) => {
            const initial = field.value;
            let reached = false;
            let changed = false;
            const wheel = () => { reached = true; };
            const check = () => { if (field.value !== initial) changed = true; };
            field.addEventListener("wheel", wheel, { capture: true, passive: true });
            field.addEventListener("input", check, true);
            field.addEventListener("change", check, true);
            return () => {
              check();
              field.removeEventListener("wheel", wheel, true);
              field.removeEventListener("input", check, true);
              field.removeEventListener("change", check, true);
              return { initial, reached, changed };
            };
          });
          const element = await describeElement(input);
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.wheel(0, 100);
          await settle(page, 120);
          // Resolve again after each event. Blur can remove or reorder fields.
          const beforeBlur = await inputs.evaluateAll((fields, { find, index }) => {
            const current = find(fields, index);
            const value = current?.value;
            current?.blur();
            return value;
          }, target);
          const afterBlur = await inputs.evaluateAll((fields, { find, index }) =>
            find(fields, index)?.value, target);
          const { initial, changed, reached } = await observe.evaluate(finish => finish());
          await observe.dispose();
          if (changed || [beforeBlur, afterBlur].some(value => value !== undefined && value !== initial))
            findings.push({ message: "The value changed during a wheel event or blur on a focused number field.", element });
          if (!reached || beforeBlur === undefined || afterBlur === undefined) missed++;
        }
      } finally {
        await find.dispose();
        await Promise.all(originals.map(node => node.dispose()));
      }
      if (missed && !findings.length) return { status: "not-verified", reason: `Could not track ${missed} number field(s) through focus, wheel and blur.` };
      return result(findings);
    },
  },
  {
    id: "UI-241",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen bio field is a div, not an input or textarea with a maxlength, so there is nothing to type into or count.",
    },
    async run({ page, scope }) {
      const fields = scope
        .locator("input[maxlength], textarea[maxlength]")
        .filter({ visible: true });
      const total = await fields.count();
      if (total === 0) {
        return notApplicable("No input or textarea with a maxlength in scope.");
      }
      const findings: Finding[] = [];
      let checked = 0;
      const numbersIn = (text: string) =>
        [...text.matchAll(/\d+/g)].map((match) => Number(match[0]));
      for (let index = 0; index < total; index++) {
        const field = fields.nth(index);
        const name = await describeElement(field);
        const maximum = Number(await field.getAttribute("maxlength"));
        if (!Number.isFinite(maximum) || maximum <= 0) continue;
        // A short code field (a one-digit OTP box, a postcode, a state) shows its limit through its width. The
        // rule is about free text, where the limit is invisible until it is hit.
        if (
          maximum < 20 &&
          (await field.evaluate((node) => node.tagName)) === "INPUT"
        )
          continue;
        checked++;
        // Every visible text near the field that holds a digit: the described-by targets, then its siblings and
        // its parent's siblings. The counter is the one that carries the limit or the remaining count.
        const nearbyTexts = () =>
          field.evaluate((element) => {
            const ids = (element.getAttribute("aria-describedby") ?? "").split(
              /\s+/,
            );
            const pool: Element[] = ids
              .map((id) => (id ? document.getElementById(id) : null))
              .filter((node): node is HTMLElement => node !== null);
            const parent = element.parentElement;
            if (parent) {
              for (const sibling of parent.children)
                if (sibling !== element) pool.push(sibling);
              if (parent.parentElement)
                for (const sibling of parent.parentElement.children)
                  if (sibling !== parent) pool.push(sibling);
            }
            return pool
              .filter((node) => {
                const style = getComputedStyle(node);
                const box = node.getBoundingClientRect();
                return (
                  style.display !== "none" &&
                  style.visibility !== "hidden" &&
                  box.width > 0 &&
                  /\d/.test((node as HTMLElement).innerText ?? "")
                );
              })
              .map((node) => (node as HTMLElement).innerText);
          });
        const length = (await field.inputValue()).length;
        const before = await nearbyTexts();
        if (before.length === 0) {
          findings.push({
            message: `no visible counter near the field stating the limit (${maximum}) or the remaining count (limit: at least 1)`,
            element: name,
          });
          continue;
        }
        const remaining = maximum - length;
        const holds = (texts: string[], values: number[]) =>
          texts.some((text) =>
            values.some((value) => numbersIn(text).includes(value)),
          );
        if (!holds(before, [maximum, remaining, length])) {
          findings.push({
            message: `nearby text ${JSON.stringify(before.map((text) => text.trim().slice(0, 30)))} shows none of ${maximum} (limit), ${remaining} (remaining) or ${length} (used)`,
            element: name,
          });
          continue;
        }
        if (length >= maximum) continue;
        await field.focus();
        await field.press("End");
        await page.keyboard.type("x");
        await settle(page, 120);
        const after = await nearbyTexts();
        if (!holds(after, [maximum - length - 1, length + 1])) {
          findings.push({
            message: `nearby text ${JSON.stringify(after.map((text) => text.trim().slice(0, 30)))} after typing one character shows neither ${maximum - length - 1} remaining nor ${length + 1} used`,
            element: name,
          });
        }
      }
      if (checked === 0) {
        return notApplicable(
          "Every maxlength field in scope is a short code field (under 20 characters) whose width shows its limit.",
        );
      }
      return result(findings);
    },
  },
  {
    id: "UI-242",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const field = await scope.evaluate((root) => {
        const attribute = "data-loupe-code";
        for (const old of document.querySelectorAll(`[${attribute}]`))
          old.removeAttribute(attribute);
        const visible = (element: Element) => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            box.width > 0 &&
            box.height > 0
          );
        };
        const inputs = [...root.querySelectorAll("input")].filter(
          (input) =>
            visible(input) &&
            !["hidden", "checkbox", "radio", "button", "submit"].includes(
              input.type,
            ),
        );
        let group: HTMLInputElement[] = [];
        // Digit boxes: four to eight one-character inputs that share an ancestor, either directly or because each
        // box sits in its own wrapper.
        const boxes = inputs.filter((input) => input.maxLength === 1);
        for (const box of boxes) {
          let ancestor: Element | null = box.parentElement;
          for (let depth = 0; depth < 4 && ancestor; depth++) {
            const members = boxes.filter((other) => ancestor?.contains(other));
            if (members.length > 8) break;
            if (members.length >= 4) {
              group = members;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          if (group.length > 0) break;
        }
        if (group.length === 0) {
          // A single code field. A bare "code" label is too loose (zip code, promo code), so the name must say it
          // is a one-time or verification code.
          const otpName =
            /otp|one[- ]?time|verif|2fa|mfa|two[- ]factor|security code|auth(entication)? code|sms code|login code|sign[- ]?in code|confirmation code|passcode/i;
          const single = inputs.find(
            (input) =>
              input.autocomplete === "one-time-code" ||
              (input.maxLength >= 4 &&
                input.maxLength <= 8 &&
                otpName.test(
                  `${input.name} ${input.id} ${input.placeholder} ${input.getAttribute("aria-label") ?? ""} ${[...(input.labels ?? [])].map((label) => label.textContent).join(" ")}`,
                )),
          );
          if (single) group = [single];
        }
        group.forEach((input, index) =>
          input.setAttribute(attribute, String(index)),
        );
        return group.length;
      });
      if (field === 0) {
        return notApplicable(
          "No verification-code field or digit group in scope.",
        );
      }
      try {
        const inputs = scope.locator("[data-loupe-code]");
        const first = inputs.first();
        await first.scrollIntoViewIfNeeded();
        await first.focus();
        const prevented = await first.evaluate((element) => {
          const data = new DataTransfer();
          data.setData("text/plain", "482913");
          const event = new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          });
          element.dispatchEvent(event);
          return event.defaultPrevented;
        });
        if (!prevented) await page.keyboard.insertText("482913");
        await settle(page, 200);
        const state = await inputs.evaluateAll((elements) => ({
          joined: elements
            .map((element) => (element as HTMLInputElement).value)
            .join(""),
          autocomplete: elements.some(
            (element) =>
              (element as HTMLInputElement).getAttribute("autocomplete") ===
              "one-time-code",
          ),
        }));
        const findings: Finding[] = [];
        if (state.joined !== "482913") {
          findings.push({
            message: `after pasting 482913 the code inputs hold "${state.joined}" (limit: 482913)`,
          });
        }
        if (!state.autocomplete) {
          findings.push({
            message: 'no code input has autocomplete="one-time-code"',
          });
        }
        return result(findings);
      } finally {
        await scope
          .evaluate(() => {
            for (const element of document.querySelectorAll(
              "[data-loupe-code]",
            ))
              element.removeAttribute("data-loupe-code");
          })
          .catch(() => {});
      }
    },
  },
  {
    id: "UI-243",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's time list is a menu of spans, not a select element or input[type=time], so there are no option elements or step attribute to read.",
    },
    async run({ scope }) {
      const issues = await scope.evaluate((root) => {
        const clock = /^\d{1,2}:\d{2}(:\d{2})?(\s?[ap]\.?m\.?)?$/i;
        const found: string[] = [];
        let checked = 0;
        for (const select of root.querySelectorAll("select")) {
          const labels = [...select.options].map((option) =>
            option.text.trim(),
          );
          const times = labels.filter((label) => clock.test(label)).length;
          if (labels.length === 0 || times / labels.length < 0.5) continue;
          checked++;
          if (labels.length > 96)
            found.push(
              `time select has ${labels.length} options (limit 96, or a typeable input)`,
            );
        }
        for (const input of root.querySelectorAll<HTMLInputElement>(
          'input[type="time"]',
        )) {
          checked++;
          const step = Number.parseFloat(input.getAttribute("step") ?? "");
          if (!Number.isNaN(step) && step < 900 && input.readOnly)
            found.push(
              `input[type=time] step ${step}s < 900s and the field is read-only so it cannot be typed into`,
            );
        }
        return { found, checked };
      });
      if (issues.checked === 0) {
        return notApplicable("No time select or input[type=time] in scope.");
      }
      return result(issues.found.map((message) => ({ message })));
    },
  },
];
