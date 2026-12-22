import type {
  Dialog,
  ElementHandle,
  Locator,
  Page,
  Request,
  Route,
} from "playwright";
import { countOpen } from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

/**
 * Waits for the page to go quiet: no DOM mutation and no running finite animation for `quietFor` ms, giving up after
 * `milliseconds`. It covers what happens in real time (animations, responses); the page's own timers are advanced by
 * `settle`.
 */
const quiet = async (
  page: Page,
  milliseconds: number,
  quietFor = 80,
): Promise<void> => {
  if (milliseconds <= quietFor) return page.waitForTimeout(milliseconds);
  await page
    .evaluate(
      ({ cap, quiet }) =>
        new Promise<void>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(limit);
            resolve();
          };
          const arm = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
              const running = document
                .getAnimations()
                .filter(
                  (animation) =>
                    animation.playState === "running" &&
                    Number.isFinite(
                      animation.effect?.getComputedTiming().endTime ?? 0,
                    ),
                );
              if (running.length === 0) finish();
              else
                Promise.allSettled(running.map((one) => one.finished)).then(
                  arm,
                );
            }, quiet);
          };
          const observer = new MutationObserver(arm);
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
          const limit = setTimeout(finish, cap);
          arm();
        }),
      { cap: milliseconds, quiet: quietFor },
    )
    .catch(() => page.waitForTimeout(Math.min(milliseconds, 150)));
};

/**
 * Runs the page's own timers `milliseconds` forward at once. `guarded` installs the fake clock before every probe, so a
 * debounce, a delayed toast or an optimistic "Saved" timer is seen without waiting it out. A no-op without a clock.
 */
const advance = (page: Page, milliseconds: number): Promise<void> =>
  page.clock.runFor(milliseconds).catch(() => undefined);

/**
 * The window a fixed pause stood in for: let real-time work finish, then run the page's timers through the whole
 * `milliseconds`, then let whatever they started (an animation, a render) finish. A page that reacts promptly costs a
 * fraction of the pause, and a timer inside the window is still seen.
 */
const settle = async (
  page: Page,
  milliseconds: number,
  quietFor = 80,
): Promise<void> => {
  await quiet(page, milliseconds, quietFor);
  if (milliseconds <= quietFor) return;
  await advance(page, milliseconds);
  await quiet(page, 150, 50);
};

/** Resolves as soon as `ready()` is true, or after `milliseconds` if it never is. */
const until = async (
  page: Page,
  ready: () => boolean,
  milliseconds: number,
): Promise<void> => {
  for (let waited = 0; waited < milliseconds && !ready(); waited += 20)
    await page.waitForTimeout(20);
};

const asResult = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

const textInputSelector =
  'input:not([type]), input[type="text" i], input[type="search" i], input[type="email" i], textarea';

const requestResourceTypes = new Set(["fetch", "xhr"]);

/** The visible text of a region as trimmed, non-empty lines. */
const linesOf = (scope: Locator): Promise<string[]> =>
  scope.evaluate((root) =>
    ((root as HTMLElement).innerText ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );

/** Rejects when `work` takes longer than `milliseconds`, so a page that navigated away cannot stall a probe. */
const bounded = <T>(work: Promise<T>, milliseconds = 3000): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer within ${milliseconds}ms`)),
      milliseconds,
    );
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};

/** Lines present in `after` that were not in `before`. */
const newLines = (before: string[], after: string[]): string[] => {
  // A second identical confirmation still announces a new event.
  const remaining = new Map<string, number>();
  for (const line of before) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  return after.filter((line) => {
    const count = remaining.get(line) ?? 0;
    if (!count) return true;
    remaining.set(line, count - 1);
    return false;
  });
};

const failureWords =
  /\b(fail(ed|ure)?|error|couldn.?t|could not|can.?t|unable|went wrong|not saved|try again|offline)\b/i;

const searchSelector =
  'input[type="search" i], [role="searchbox"], [role="combobox"], input[role="combobox"], input[name="q" i], input[name*="search" i], input[placeholder*="search" i], input[aria-label*="search" i]';

/** UI-189: hold the first response until the second has been fulfilled, then release it and look for an overwrite. */
const staleSearchProbe: Probe = {
  id: "UI-189",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen fakes typing with a button and answers from timers, so there is no real input and no network request for page.route to hold and reorder.",
  },
  async run({ page, scope }) {
    const input = scope.locator(searchSelector).first();
    if ((await input.count()) === 0) {
      return {
        status: "not-applicable",
        reason: "No search input or combobox in scope.",
      };
    }
    const held: { release: () => Promise<void> }[] = [];
    const handler = async (route: Route) => {
      if (!requestResourceTypes.has(route.request().resourceType())) {
        await route.fallback();
        return;
      }
      await new Promise<void>((resolve) => {
        held.push({
          release: async () => {
            // A request the page aborted can no longer be continued; that is not a failure of the probe.
            await route.fallback().catch(() => undefined);
            resolve();
          },
        });
      });
    };
    await page.route("**/*", handler);
    try {
      await input.click({ timeout: 3000 });
      await input.fill("", { timeout: 3000 });
      // Wait for the requests a query causes instead of a fixed pause, so a prompt page is judged quickly.
      const waitForRequests = async (above: number) => {
        for (let waited = 0; waited < 700 && held.length <= above; waited += 25)
          await settle(page, 25);
        await settle(page, 75);
      };
      await input.pressSequentially("re", { delay: 30, timeout: 3000 });
      await waitForRequests(0);
      const afterFirstQuery = held.length;
      await input.pressSequentially("p", { delay: 30, timeout: 3000 });
      await waitForRequests(afterFirstQuery);
      if (afterFirstQuery === 0 || held.length === afterFirstQuery) {
        return {
          status: "not-verified",
          reason: `Typing in the search box made ${afterFirstQuery} fetch or XHR request(s) for the first query and ${held.length - afterFirstQuery} more for the second; the race needs one request per query (a search that submits a form cannot be raced).`,
        };
      }
      const older = held[0];
      const newer = held[held.length - 1];
      if (!older || !newer) {
        return { status: "not-verified", reason: "Held requests vanished." };
      }
      // Read the newer results once they appear and settle (up to 800 ms), so a page that renders slowly is not misjudged.
      const readText = () =>
        scope.evaluate((root) => (root as HTMLElement).innerText);
      const beforeRelease = await readText();
      await newer.release();
      let textBefore = beforeRelease;
      for (let waited = 0; waited < 800; waited += 50) {
        await settle(page, 50);
        textBefore = await readText();
        if (textBefore !== beforeRelease) break;
      }
      await settle(page, 100);
      textBefore = await readText();
      await older.release();
      await settle(page, 300);
      const textAfter = await scope.evaluate(
        (root) => (root as HTMLElement).innerText,
      );
      const value = await input.inputValue().catch(() => "");
      const findings: Finding[] = [];
      if (textBefore !== textAfter) {
        findings.push({
          message:
            "Results changed after the older response arrived last, so the stale response overwrote the newer one (limit: results unchanged).",
        });
      }
      if (value !== "rep") {
        findings.push({
          message: `Input value is "${value}" after both responses, expected the latest query "rep".`,
        });
      }
      return asResult(findings);
    } finally {
      for (const entry of held) await entry.release().catch(() => undefined);
      await page.unroute("**/*", handler).catch(() => undefined);
    }
  },
};

/** UI-190: the status must not claim success before a success response, and a failure must leave an error, the edits and a retry. */
const savedUntilFailureProbe: Probe = {
  id: "UI-190",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen fakes the save with a timer and a canned 'Server: 503' line instead of a request, so page.route cannot delay or fail anything.",
  },
  async run({ page, scope }) {
    const saveButton = scope
      .getByRole("button", { name: /^\W*(save|save changes|update)\b/i })
      .first();
    if ((await saveButton.count()) === 0) {
      return { status: "not-applicable", reason: "No Save button in scope." };
    }
    const form = saveButton.locator("xpath=ancestor::form[1]");
    const fieldScope = (await form.count()) > 0 ? form : scope;
    const field = fieldScope.locator(textInputSelector).first();
    const edited = "loupe-edit";
    if ((await field.count()) > 0) {
      await field.fill(`${await field.inputValue()}${edited}`, {
        timeout: 3000,
      });
    }
    const findings: Finding[] = [];
    let failWith: "500" | "abort" = "500";
    let sawRequest = false;
    // Every write the page makes while the probe is holding them, so a second request cannot strand the first.
    const held: (() => Promise<void>)[] = [];
    const releasePending = async () => {
      for (const release of held.splice(0)) await release();
    };
    const handler = async (route: Route) => {
      const request = route.request();
      if (
        !requestResourceTypes.has(request.resourceType()) ||
        request.method() === "GET"
      ) {
        await route.fallback();
        return;
      }
      sawRequest = true;
      await new Promise<void>((resolve) => {
        held.push(async () => {
          if (failWith === "500")
            await route
              .fulfill({ status: 500, body: "server error" })
              .catch(() => undefined);
          else await route.abort().catch(() => undefined);
          resolve();
        });
      });
    };
    await page.route("**/*", handler);
    try {
      for (const failure of ["500", "abort"] as const) {
        failWith = failure;
        sawRequest = false;
        const how = failure === "500" ? "a 500 response" : "a network failure";
        if (!(await saveButton.isEnabled().catch(() => false))) break;
        const before = await linesOf(scope);
        await saveButton.click({ timeout: 3000 });
        await until(page, () => sawRequest, 300);
        await settle(page, 300);
        if (!sawRequest) {
          return failure === "500"
            ? {
                status: "not-verified",
                reason:
                  "Clicking Save did not issue a fetch or XHR write request.",
              }
            : asResult(findings);
        }
        if (failure === "500") {
          const pending = newLines(before, await linesOf(scope)).join(" | ");
          if (/\b(saved|success)/i.test(pending)) {
            findings.push({
              message: `Status reads "${pending}" while the request is still pending (limit: never Saved before a success response).`,
            });
          }
        }
        await releasePending();
        await settle(page, 500);
        const added = newLines(before, await linesOf(scope));
        const claimsSaved = added.filter(
          (line) => /\b(saved|success)/i.test(line) && !failureWords.test(line),
        );
        if (claimsSaved.length > 0) {
          findings.push({
            message: `After ${how} the page says "${claimsSaved[0]}" (limit: an error message, never Saved).`,
          });
        }
        // On the second run the first run's error may still be on screen, so it cannot show up as new text.
        const errorLines = failure === "500" ? added : await linesOf(scope);
        if (!errorLines.some((line) => failureWords.test(line))) {
          findings.push({
            message: `No error message appeared after ${how}.`,
          });
        }
        if (
          (await field.count()) > 0 &&
          !(await field.inputValue()).endsWith(edited)
        ) {
          findings.push({
            message: `The edited field value was lost after ${how}.`,
          });
        }
        const retryCandidates = scope
          .getByRole("button", { name: /retry|try again|save|resend|update/i })
          .or(scope.getByRole("link", { name: /retry|try again/i }));
        let retryAvailable = false;
        const total = Math.min(await retryCandidates.count(), 6);
        for (let index = 0; index < total && !retryAvailable; index += 1) {
          const candidate = retryCandidates.nth(index);
          retryAvailable =
            (await candidate.isVisible()) && (await candidate.isEnabled());
        }
        if (!retryAvailable) {
          findings.push({
            message: `No visible, enabled retry or Save control after ${how}.`,
          });
        }
      }
      return asResult(findings);
    } finally {
      await releasePending().catch(() => undefined);
      await page.unroute("**/*", handler).catch(() => undefined);
    }
  },
};

type ListSnapshot = string[];

const removePattern = /^\W*(remove|delete)\b/i;

/** UI-191: remove a record, press Undo, and expect the same record at the same index. */
const undoProbe: Probe = {
  id: "UI-191",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const removers = scope.getByRole("button", { name: removePattern });
    const count = await removers.count();
    if (count === 0) {
      return {
        status: "not-applicable",
        reason: "No Remove or Delete controls in scope.",
      };
    }
    const target = removers.nth(Math.floor((count - 1) / 2));
    const located = await target.evaluateHandle((button) => {
      const row =
        button.closest('li, tr, [role="listitem"], [role="row"]') ??
        button.parentElement;
      const list = row?.parentElement ?? document.body;
      const parts: string[] = [];
      for (
        let element: Element | null = list;
        element && element !== document.body;
        element = element.parentElement
      ) {
        const siblings = Array.from(
          element.parentElement?.children ?? [],
        ).filter((sibling) => sibling.tagName === element?.tagName);
        parts.unshift(
          `${element.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(element) + 1})`,
        );
      }
      return { list, path: `body > ${parts.join(" > ")}` };
    });
    const listHandle = await located.evaluateHandle((entry) => entry.list);
    const path = await located.evaluate((entry) => entry.path);
    // Reads the list the removed row lived in; if the page re-rendered the container, find it again by path.
    const read = (): Promise<ListSnapshot | null> =>
      listHandle.evaluate((list: Element, listPath: string) => {
        const container = list.isConnected
          ? list
          : document.querySelector(listPath);
        if (!container) return null;
        return (
          Array.from(container.children)
            .filter(
              (child) =>
                !child.matches(
                  '[role="status"], [role="alert"], [aria-live], button, [role="button"]',
                ),
            )
            .map((child) => {
              const clone = child.cloneNode(true) as Element;
              for (const control of clone.querySelectorAll(
                'button, [role="button"]',
              ))
                control.remove();
              const identity = ["id", "data-id", "data-key", "data-record-id"]
                .map((name) => child.getAttribute(name))
                .filter(Boolean)
                .join(",");
              return `${identity}|${(clone.textContent ?? "").replace(/\s+/g, " ").trim()}`;
            })
            // A child that is only controls (a Reset button) is not a record.
            .filter((entry) => entry !== "|")
        );
      }, path);
    const undo = scope
      .getByRole("button", { name: /\bundo\b/i })
      .or(scope.getByRole("link", { name: /\bundo\b/i }))
      .first();
    const before = await read();
    if (!before) {
      return { status: "not-verified", reason: "The list could not be read." };
    }
    await target.click({ timeout: 3000 });
    await settle(page, 200);
    try {
      await undo.waitFor({ state: "visible", timeout: 1500 });
    } catch {
      return {
        status: "not-verified",
        reason: "No Undo control appeared after removing a record.",
      };
    }
    await undo.click({ timeout: 3000 });
    await settle(page, 200);
    const after = await read();
    const mismatches: string[] = [];
    if (!after) {
      mismatches.push("the list is gone");
    } else {
      if (after.length !== before.length) {
        mismatches.push(
          `the list has ${after.length} records, expected ${before.length}`,
        );
      }
      before.forEach((expected, index) => {
        if (after[index] !== expected) {
          mismatches.push(
            `index ${index} is "${after[index] ?? ""}", expected "${expected}"`,
          );
        }
      });
    }
    if (mismatches.length > 0) {
      return {
        status: "fail",
        findings: [
          {
            message: `After Undo the list differs from before the removal: ${mismatches.join("; ")}.`,
          },
        ],
      };
    }
    // Two removals: each Undo restores the most recent one exactly.
    const again = scope.getByRole("button", { name: removePattern });
    if ((await again.count()) < 2) return { status: "pass" };
    const initial = await read();
    await again.first().click({ timeout: 3000 });
    await settle(page, 200);
    const afterFirst = await read();
    await again.last().click({ timeout: 3000 });
    await settle(page, 200);
    if (!initial || !afterFirst) return { status: "pass" };
    const findings: Finding[] = [];
    const sameAs = (expected: string[], actual: string[] | null) =>
      actual !== null &&
      actual.length === expected.length &&
      expected.every((entry, index) => actual[index] === entry);
    if (await undo.isVisible()) {
      await undo.click({ timeout: 3000 });
      await settle(page, 200);
      const restored = await read();
      if (!sameAs(afterFirst, restored)) {
        findings.push({
          message: `With two removals queued, the first Undo did not restore the most recent one: list is [${(restored ?? []).join(" ; ")}], expected [${afterFirst.join(" ; ")}].`,
        });
      } else if (await undo.isVisible()) {
        await undo.click({ timeout: 3000 });
        await settle(page, 200);
        const everything = await read();
        if (!sameAs(initial, everything)) {
          findings.push({
            message: `With two removals queued, the second Undo did not restore the earlier one: list is [${(everything ?? []).join(" ; ")}], expected [${initial.join(" ; ")}].`,
          });
        }
      }
    }
    return asResult(findings);
  },
};

const confirmPattern =
  /keep editing|discard|unsaved|leave (this )?page|are you sure|stay on (this )?page|save (your )?changes|changes (you made )?may not be saved/i;

/** UI-192: with an unsaved edit, every leave attempt must ask first and leave the URL and value alone. */
const leaveGuardProbe: Probe = {
  id: "UI-192",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope, mode }) {
    // The field to edit: a visible text field that is not a search box, preferring one inside a form.
    const fieldIndex = await scope.evaluate((root, selector) => {
      const candidates = Array.from(
        root.querySelectorAll<HTMLInputElement>(selector),
      ).filter((field) => {
        const box = field.getBoundingClientRect();
        const described = `${field.name} ${field.id} ${field.placeholder} ${field.getAttribute("aria-label") ?? ""}`;
        return (
          box.width > 0 &&
          box.height > 0 &&
          !field.disabled &&
          !field.readOnly &&
          field.type !== "search" &&
          field.getAttribute("role") !== "combobox" &&
          !field.closest('[role="search"]') &&
          !/\b(search|find|filter|query)\b/i.test(described) &&
          // Work worth keeping: not an email, password or number box, and not a sign-in, newsletter or contact-sized form.
          !["email", "password", "tel", "url", "number"].includes(field.type) &&
          !Array.from(
            field
              .closest("form")
              ?.querySelectorAll<HTMLElement>('button, input[type="submit"]') ??
              [],
          ).some((button) =>
            /sign ?in|log ?in|subscribe|search|join|sign ?up|register|continue|\bgo\b|send/i.test(
              button.textContent || (button as HTMLInputElement).value || "",
            ),
          )
        );
      });
      const preferred =
        candidates.find((field) => field.tagName === "TEXTAREA") ??
        candidates.find((field) => field.closest("form")) ??
        candidates[0];
      return preferred
        ? Array.from(root.querySelectorAll(selector)).indexOf(preferred)
        : -1;
    }, textInputSelector);
    if (fieldIndex < 0) {
      return {
        status: "not-applicable",
        reason:
          "No text field that holds editable work (not a search, sign-in, newsletter or email field).",
      };
    }
    const field = scope.locator(textInputSelector).nth(fieldIndex);
    // Resolve the leave controls before anything is clicked, so a confirmation dialog's own Cancel is never picked.
    const linkIndex = await scope.evaluate((root) => {
      const links = Array.from(
        root.querySelectorAll<HTMLAnchorElement>("a[href]"),
      );
      const target = links.find((link) => {
        const box = link.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          link.target !== "_blank" &&
          /^(https?|file):/.test(link.href) &&
          link.href.split("#")[0] !== location.href.split("#")[0]
        );
      });
      return target ? links.indexOf(target) : -1;
    });
    const triggers: ElementHandle[] = [];
    if (linkIndex >= 0) {
      const handle = await scope
        .locator("a[href]")
        .nth(linkIndex)
        .elementHandle();
      if (handle) triggers.push(handle);
    }
    const backHandle = await scope
      .getByRole("button", {
        name: /^\W*(back|cancel|close|leave|exit|go back)\b/i,
      })
      .first()
      .elementHandle({ timeout: 500 })
      .catch(() => null);
    if (backHandle) triggers.push(backHandle);
    if (triggers.length === 0) {
      return {
        status: "not-applicable",
        reason: "No in-app link or Back/Cancel control to leave through.",
      };
    }
    const dialogs: string[] = [];
    const onDialog = (dialog: Dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss().catch(() => undefined);
    };
    const visibleDialogs = () =>
      countOpen(page, '[role="dialog"], [role="alertdialog"]', scope);
    page.on("dialog", onDialog);
    try {
      const findings: Finding[] = [];
      const original = await field.inputValue();
      const edited = `${original} edited`;
      await field.fill(edited, { timeout: 3000 });
      for (const trigger of triggers) {
        const urlBefore = page.url();
        try {
          const linesBefore = await bounded(linesOf(scope));
          const dialogsBefore = dialogs.length;
          const visibleBefore = await bounded(visibleDialogs());
          await trigger.click({ noWaitAfter: true, timeout: 2000 });
          await settle(page, 300);
          // A real navigation ends the check at once; nothing on the old page can be read after it.
          if (page.url() !== urlBefore) {
            findings.push({
              message: `Leaving navigated from ${urlBefore} to ${page.url()} with an unsaved edit and no confirmation (limit: the URL is unchanged until the person confirms).`,
            });
            break;
          }
          const added = newLines(linesBefore, await bounded(linesOf(scope)));
          const confirmed =
            dialogs.length > dialogsBefore ||
            (await bounded(visibleDialogs())) > visibleBefore ||
            confirmPattern.test(added.join(" "));
          const value = await field
            .inputValue({ timeout: 1000 })
            .catch(() => null);
          if (!confirmed) {
            findings.push({
              message:
                "A leave control showed no confirmation (no dialog, no beforeunload, no Keep editing prompt) while the field held an unsaved edit.",
            });
          }
          if (value !== edited) {
            findings.push({
              message: `Field value is "${value ?? ""}" after the leave attempt, expected the unsaved "${edited}" to remain until confirmed.`,
            });
          }
          if (confirmed && triggers.length > 1) {
            // Back out of the confirmation so the next control starts from the same state.
            await page.keyboard.press("Escape");
            await scope
              .getByRole("button", {
                name: /^(keep editing|stay( on this page)?|continue editing)\b/i,
              })
              .first()
              .click({ timeout: 500 })
              .catch(() => undefined);
            await settle(page, 100);
          }
        } catch {
          findings.push({
            message:
              "Activating a leave control tore down the page while the field held an unsaved edit and no confirmation was shown.",
          });
          break;
        }
      }
      if (mode === "page" && findings.length === 0) {
        const dialogsBefore = dialogs.length;
        const navigated = await page
          .goto("about:blank")
          .then(() => true)
          .catch(() => false);
        if (navigated && dialogs.length === dialogsBefore) {
          findings.push({
            message:
              "page.goto away from a page with an unsaved edit showed no beforeunload dialog.",
          });
        }
      }
      return asResult(findings);
    } finally {
      page.off("dialog", onDialog);
      for (const handle of triggers)
        await handle.dispose().catch(() => undefined);
    }
  },
};

/** UI-193: the number in a count label must equal the rendered rows after every filter change. */
const resultCountProbe: Probe = {
  id: "UI-193",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen renders its 'rows' as one comma-joined text node, so there are no row elements to count against the label.",
  },
  async run({ page, scope }) {
    type Measurement = {
      label: { text: string; expected: number } | null;
      rows: number | null;
      paginated: boolean;
      sample?: string;
    };
    const measure = (): Promise<Measurement> =>
      scope.evaluate((root) => {
        const totalForm =
          /^\s*(?:showing\s+)?(\d[\d,]*)\s+(?:results?|items?|matches|records?|rows?|entries|products?|users?|people|found)\b/i;
        const rangeForm =
          /^\s*showing\s+(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s+of\s+\d/i;
        const ofForm = /^\s*(?:showing\s+)?(\d[\d,]*)\s+of\s+\d/i;
        const noneForm =
          /^\s*no\s+(?:results?|items?|matches|records?|entries)\b/i;
        const toNumber = (text: string) => Number(text.replace(/,/g, ""));
        const read = (text: string): number | null => {
          const range = rangeForm.exec(text);
          if (range)
            return toNumber(range[2] ?? "0") - toNumber(range[1] ?? "0") + 1;
          const total = totalForm.exec(text) ?? ofForm.exec(text);
          if (total) return toNumber(total[1] ?? "0");
          return noneForm.test(text) ? 0 : null;
        };
        // Every element that reads like a result count, innermost first, outside the page chrome (a cart badge is not one).
        const labels: Element[] = [];
        for (const element of root.querySelectorAll("*")) {
          const text = (element.textContent ?? "").trim();
          if (text.length > 80 || read(text) === null) continue;
          if (
            Array.from(element.children).some(
              (child) => read((child.textContent ?? "").trim()) !== null,
            )
          )
            continue;
          if (
            element.closest(
              'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"]',
            )
          )
            continue;
          labels.push(element);
        }
        if (labels.length === 0)
          return { label: null, rows: null, paginated: false };
        const collections =
          'ul, ol, tbody, table, [role="list"], [role="grid"], [role="table"], [role="rowgroup"], [role="feed"], [role="listbox"]';
        const visible = (element: Element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        };
        const rowsOf = (container: Element): Element[] => {
          let items: Element[];
          if (container.matches("table")) {
            if (container.querySelector("tbody")) return [];
            items = Array.from((container as HTMLTableElement).rows);
          } else if (container.matches("tbody")) {
            items = Array.from(container.children);
          } else if (
            container.matches(
              '[role="grid"], [role="table"], [role="rowgroup"]',
            )
          ) {
            items = Array.from(container.querySelectorAll('[role="row"]'));
          } else {
            items = Array.from(container.children);
          }
          return items.filter((item) => visible(item));
        };
        const analyse = (label: Element) => {
          const text = (label.textContent ?? "").trim();
          const expected = read(text) ?? 0;
          let rows: number | null = null;
          let sample = "";
          // A list that exists but is empty (an empty-result filter) counts as zero rows, not as no list at all.
          let emptyList = false;
          let region: Element | null = label.parentElement;
          for (let depth = 0; region && depth < 6; depth += 1) {
            let best = 0;
            let found = false;
            for (const container of region.querySelectorAll(collections)) {
              if (
                container.contains(label) ||
                container.closest(
                  'nav, [role="navigation"], [role="menu"], [role="tablist"], header, footer, aside',
                ) ||
                container.querySelector(
                  'input[type="checkbox"], input[type="radio"]',
                )
              )
                continue;
              const items = rowsOf(container);
              const count = items.length;
              if (count > 0) found = true;
              else emptyList = true;
              if (count > best)
                sample = (items[0]?.textContent ?? "")
                  .replace(/\s+/g, " ")
                  .trim();
              best = Math.max(best, count);
            }
            if (found) {
              rows = best;
              break;
            }
            region = region.parentElement;
          }
          if (rows === null && emptyList) rows = 0;
          const paginated = Boolean(
            (region ?? root).querySelector(
              'nav[aria-label*="pag" i], [class*="pagination" i], [aria-label*="next page" i]',
            ) ||
            Array.from(
              (region ?? root).querySelectorAll("button, a, [role='button']"),
            ).some((control) =>
              /^\s*(next|load more|show more|more results)\b/i.test(
                control.textContent ?? "",
              ),
            ),
          );
          return { label: { text, expected }, rows, paginated, sample };
        };
        // The first count label that has a list or table of rows beside it.
        const measured = labels.map((candidate) => analyse(candidate));
        return measured.find((entry) => entry.rows !== null) ?? measured[0]!;
      });
    const initial = await measure();
    if (!initial.label) {
      return {
        status: "not-applicable",
        reason: "No 'N results' style count label in scope.",
      };
    }
    const controls = scope.locator(
      '[aria-pressed], input[type="checkbox"], input[type="radio"], select, [role="switch"], [role="checkbox"]',
    );
    const findings: Finding[] = [];
    let compared = 0;
    const compare = (state: Measurement, step: string) => {
      if (!state.label || state.rows === null) return;
      compared += 1;
      const { expected, text } = state.label;
      if (expected === state.rows) return;
      // "143 results" over a page of 10 rows is a paginated list, not a wrong count.
      if (expected > state.rows && state.paginated) return;
      findings.push({
        message: `Count label "${text}" says ${expected} but ${state.rows} rows are rendered ${step} (limit: equal).`,
      });
    };
    compare(initial, "before any filter");
    const total = await controls.count();
    let exercised = 0;
    for (let index = 0; index < total && exercised < 4; index += 1) {
      const control = controls.nth(index);
      const skip = await control.evaluate((node) => {
        // Page chrome, consent banners and dialogs are not result filters, and toggling them has side effects.
        if (
          node.closest(
            "nav, header, footer, [role='navigation'], [role='dialog'], [role='alertdialog'], [class*='cookie' i], [id*='cookie' i], [class*='consent' i], [id*='consent' i]",
          )
        )
          return true;
        const name = `${node.getAttribute("aria-label") ?? ""} ${(node as HTMLInputElement).labels?.[0]?.textContent ?? ""} ${node.textContent ?? ""}`;
        return /theme|dark|mode|cookie|consent|newsletter|remember|subscribe|agree|terms|privacy/i.test(
          name,
        );
      });
      if (skip) continue;
      exercised += 1;
      const tag = await control.evaluate((node) => node.tagName.toLowerCase());
      if (tag === "select") {
        const options = await control.locator("option").count();
        for (let option = 1; option < Math.min(options, 3); option += 1) {
          await control
            .selectOption({ index: option }, { timeout: 1500 })
            .catch(() => undefined);
          await settle(page, 250);
          compare(await measure(), `after choosing option ${option + 1}`);
        }
      } else {
        await control.click({ timeout: 1500 }).catch(() => undefined);
        await settle(page, 250);
        compare(await measure(), `after filter control ${index + 1}`);
      }
    }
    // A text filter is a filter too: type a prefix of the first row (matches something), then a query that matches nothing.
    const textFilters = scope.locator(
      'input[type="search" i], input[type="text" i], input:not([type]), [role="searchbox"]',
    );
    const sample = (initial.sample ?? "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .slice(0, 3)
      .toLowerCase();
    const filterCount = await textFilters.count();
    for (
      let index = 0, tried = 0;
      index < filterCount && tried < 2 && sample.length >= 2;
      index += 1
    ) {
      const field = textFilters.nth(index);
      const usable = await field.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          !(node as HTMLInputElement).disabled &&
          !node.closest(
            "nav, header, footer, [role='navigation'], [role='dialog'], [role='alertdialog']",
          )
        );
      });
      if (!usable) continue;
      tried += 1;
      for (const [query, step] of [
        [sample, `after typing "${sample}"`],
        ["zzqxjv", 'after typing "zzqxjv" (matches nothing)'],
      ] as const) {
        await field.fill(query, { timeout: 1500 }).catch(() => undefined);
        await settle(page, 450);
        compare(await measure(), step);
      }
      await field.fill("", { timeout: 1500 }).catch(() => undefined);
      await settle(page, 300);
    }
    if (compared === 0) {
      return {
        status: "not-verified",
        reason:
          "A count label exists but no list or table of rows could be found beside it.",
      };
    }
    return asResult(findings);
  },
};

/** UI-194: a progress readout must never exceed its total, and a fill never its track. */
const progressProbe: Probe = {
  id: "UI-194",
  tier: "behavior",
  calibration: { representable: true },
  async run({ scope }) {
    const outcome = await scope.evaluate((root) => {
      const findings: { message: string; element?: string }[] = [];
      let examined = 0;
      const describe = (element: Element) =>
        element.tagName.toLowerCase() +
        (element.getAttribute("role")
          ? `[role=${element.getAttribute("role")}]`
          : "");
      const bars = Array.from(
        root.querySelectorAll('[role="progressbar"], progress'),
      );
      for (const bar of bars) {
        examined += 1;
        const isNative = bar instanceof HTMLProgressElement;
        const min = Number(bar.getAttribute("aria-valuemin") ?? 0);
        const max = Number(
          bar.getAttribute("aria-valuemax") ?? (isNative ? bar.max : 100),
        );
        const nowAttribute = bar.getAttribute("aria-valuenow");
        const now =
          nowAttribute !== null
            ? Number(nowAttribute)
            : isNative && bar.hasAttribute("value")
              ? bar.value
              : NaN;
        if (!Number.isNaN(now) && (now > max || now < min)) {
          findings.push({
            message: `aria-valuenow ${now} outside ${min}..${max}`,
            element: describe(bar),
          });
        }
        const trackWidth = bar.getBoundingClientRect().width;
        for (const child of bar.querySelectorAll("*")) {
          const width = child.getBoundingClientRect().width;
          if (width > trackWidth + 1) {
            findings.push({
              message: `fill width ${Math.round(width)} > track width ${Math.round(trackWidth)} + 1`,
              element: describe(child),
            });
          }
        }
      }
      // A bar drawn without semantics: an empty, painted box that starts at the left edge of an empty, painted,
      // equally tall parent. Its width against that parent is the same invariant as a progressbar's fill.
      const painted = (style: CSSStyleDeclaration) =>
        (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") ||
        style.backgroundImage !== "none";
      const tracks: Element[] = [];
      for (const fill of root.querySelectorAll<HTMLElement>("div, span, i")) {
        const track = fill.parentElement;
        if (!track || track === root || bars.some((bar) => bar.contains(fill)))
          continue;
        if ((fill.textContent ?? "").trim() || (track.textContent ?? "").trim())
          continue;
        const fillBox = fill.getBoundingClientRect();
        const trackBox = track.getBoundingClientRect();
        if (
          fillBox.height === 0 ||
          trackBox.height > 24 ||
          trackBox.width < 40 ||
          Math.abs(fillBox.height - trackBox.height) > 2
        )
          continue;
        const trackStyle = getComputedStyle(track);
        const trackPainted =
          painted(trackStyle) ||
          Number.parseFloat(trackStyle.borderTopWidth) > 0;
        const startsAtEdge =
          Math.abs(fillBox.left - trackBox.left) <= 1 ||
          Math.abs(fillBox.right - trackBox.right) <= 1;
        if (!trackPainted || !painted(getComputedStyle(fill)) || !startsAtEdge)
          continue;
        examined += 1;
        tracks.push(track);
        if (fillBox.width > trackBox.width + 1) {
          findings.push({
            message: `fill width ${Math.round(fillBox.width)} > track width ${Math.round(trackBox.width)} + 1`,
            element: describe(fill),
          });
        }
      }
      // A readout such as "12 of 10 files": only text about progress counts, not "Page 1 of 10".
      const progressWords =
        /\b(import|upload|download|process|complet|sync|install|finish|progress|done|migrat|scann|send|sent|transfer)/i;
      const nearBar = (element: Element) => {
        let ancestor: Element | null = element.parentElement;
        for (let depth = 0; ancestor && depth < 3; depth += 1) {
          if (
            bars.some((bar) => ancestor?.contains(bar)) ||
            tracks.some((track) => ancestor?.contains(track))
          )
            return true;
          ancestor = ancestor.parentElement;
        }
        return false;
      };
      for (const element of root.querySelectorAll("*")) {
        if (element.children.length > 0) continue;
        const text = (element.textContent ?? "").trim();
        if (text.length > 120) continue;
        const match = /(\d[\d,]*)\s+of\s+(\d[\d,]*)/i.exec(text);
        if (!match) continue;
        if (!progressWords.test(text) && !nearBar(element)) continue;
        examined += 1;
        const done = Number((match[1] ?? "0").replace(/,/g, ""));
        const total = Number((match[2] ?? "0").replace(/,/g, ""));
        if (done > total) {
          findings.push({
            message: `text "${text}" shows ${done} completed of ${total} (limit: completed <= total)`,
            element: describe(element),
          });
        }
        const percent = /(\d+(?:\.\d+)?)\s*%/.exec(text);
        if (percent && Number(percent[1]) > 100) {
          findings.push({
            message: `text "${text}" shows ${percent[1]}% (limit: 100%)`,
            element: describe(element),
          });
        }
      }
      return { findings, examined };
    });
    if (outcome.examined === 0) {
      return {
        status: "not-applicable",
        reason:
          "No progress bar, progress readout or fill/track pair in scope.",
      };
    }
    return asResult(outcome.findings);
  },
};

/** UI-195: a visible error must survive unrelated clicks, Tab, scrolling and time. */
const persistentErrorProbe: Probe = {
  id: "UI-195",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    // Runs in the page: the text of every visible error message in the region.
    const collectErrors = (root: Element): string[] => {
      const visible = (element: Element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return (
          box.width > 0 &&
          box.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      };
      const errors = new Set<Element>();
      for (const element of root.querySelectorAll(
        '[role="alert"], [aria-live="assertive"], [class*="error" i], [data-error]',
      ))
        errors.add(element);
      for (const element of root.querySelectorAll("*")) {
        // Only elements that are the message itself: text with at most icons and emphasis inside.
        if (
          Array.from(element.children).some(
            (child) => !child.matches("svg, img, br, b, strong, em, i, code"),
          )
        )
          continue;
        if (element.closest("h1, h2, h3, h4, h5, h6, a, label, nav, button"))
          continue;
        const text = (element.textContent ?? "").trim();
        if (
          text.length > 0 &&
          text.length < 200 &&
          /\b(failed|failure|couldn.?t|could not|unable to|went wrong|error)\b/i.test(
            text,
          )
        )
          errors.add(element);
      }
      return [...errors]
        .filter((element) => visible(element))
        .map((element) =>
          (element.textContent ?? "").replace(/\s+/g, " ").trim(),
        )
        .filter((text) => text.length > 0);
    };
    const original = await scope.evaluate(collectErrors);
    if (original.length === 0) {
      return {
        status: "not-applicable",
        reason: "No visible error message in scope.",
      };
    }
    const findings: Finding[] = [];
    const check = async (step: string) => {
      const remaining = await scope
        .evaluate(collectErrors)
        .catch((): string[] => []);
      const gone = original.filter((text) => !remaining.includes(text));
      if (gone.length > 0) {
        findings.push({
          message: `${gone.length} of ${original.length} visible error message(s) disappeared after ${step} (limit: stay until the cause is fixed or dismissed): "${gone[0]?.slice(0, 60)}".`,
        });
      }
    };
    // An unrelated control: a plain button that is not part of an error, is not a dismiss or retry, and does not commit anything.
    const picked = await scope.evaluate((root) => {
      const avoid =
        /dismiss|close|retry|try again|submit|save|send|fix|^ok$|got it|undo|delete|remove|log ?out|sign ?out|buy|pay|purchase|checkout|confirm|×|✕/i;
      const candidates = Array.from(
        root.querySelectorAll<HTMLElement>('button, [role="button"]'),
      ).filter((button) => {
        const box = button.getBoundingClientRect();
        const name = `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""} ${button.getAttribute("title") ?? ""}`;
        return (
          box.width > 0 &&
          box.height > 0 &&
          (button as HTMLButtonElement).type !== "submit" &&
          !(button as HTMLButtonElement).disabled &&
          !avoid.test(name) &&
          !button.closest(
            '[role="alert"], [aria-live], [class*="error" i], [data-error]',
          )
        );
      });
      const chosen = candidates[0];
      if (!chosen) return -1;
      return Array.from(
        root.querySelectorAll('button, [role="button"]'),
      ).indexOf(chosen);
    });
    if (picked >= 0) {
      await scope
        .locator('button, [role="button"]')
        .nth(picked)
        .click({ timeout: 1500 })
        .catch(() => undefined);
      await settle(page, 200);
      await check("an unrelated click");
    }
    await page.keyboard.press("Tab");
    await settle(page, 100);
    await check("pressing Tab");
    await page.mouse.wheel(0, 300);
    await settle(page, 100);
    await page.mouse.wheel(0, -300);
    await check("scrolling");
    try {
      await page.clock.install();
      await page.clock.fastForward(60_000);
      await settle(page, 100);
      await check("60 seconds of simulated time");
    } catch {
      // The clock cannot be installed after load in some environments; the other steps still ran.
    } finally {
      // Hand time back to the page, so the fake clock does not freeze everything that runs after this probe.
      await page.clock.resume().catch(() => undefined);
    }
    return asResult(findings);
  },
};

const interactiveSelector =
  'button, [role="button"], input, select, textarea, a[href], [role="link"], [role="menuitem"], [role="tab"], [tabindex]';

/** UI-196: anything that looks disabled is natively disabled, or aria-disabled and inert. */
const lookalikeDisabledProbe: Probe = {
  id: "UI-196",
  tier: "behavior",
  calibration: { representable: true },
  async run({ page, scope }) {
    const survey = await scope.evaluate((root, selector) => {
      const flagged: { message: string; element: string }[] = [];
      const inert: number[] = [];
      let examined = 0;
      Array.from(root.querySelectorAll(selector)).forEach((element, index) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        if (
          box.width === 0 ||
          box.height === 0 ||
          style.visibility === "hidden"
        )
          return;
        const buttonLike =
          /^(button|input|select|textarea)$/i.test(element.tagName) ||
          element.getAttribute("role") === "button";
        const className = String(element.getAttribute("class") ?? "");
        // A class token that says disabled, not a utility variant such as "disabled:opacity-50".
        const disabledClass = className
          .split(/\s+/)
          .some(
            (token) =>
              /(^|[-_])disabled($|[-_])/i.test(token) && !/[:\[&]/.test(token),
          );
        const opacity = Number(style.opacity);
        // A control mid-fade or hidden until hover is not styled as disabled.
        const settled =
          (element as HTMLElement).getAnimations().length === 0 &&
          opacity >= 0.15;
        const looks =
          style.cursor === "not-allowed" ||
          disabledClass ||
          (buttonLike && settled && opacity < 0.99);
        if (!looks) return;
        examined += 1;
        if (element.matches(":disabled")) return;
        if (element.getAttribute("aria-disabled") === "true") {
          inert.push(index);
          return;
        }
        flagged.push({
          message: `looks disabled (cursor ${style.cursor}, opacity ${style.opacity}${disabledClass ? ", disabled class" : ""}) but is neither :disabled nor aria-disabled="true"`,
          element: `${element.tagName.toLowerCase()}${className ? `.${className.split(/\s+/).join(".")}` : ""}`,
        });
      });
      return { flagged, inert, examined };
    }, interactiveSelector);
    if (survey.examined === 0) {
      return { status: "not-applicable", reason: "No control looks disabled." };
    }
    const findings: Finding[] = survey.flagged.map((entry) => ({
      message: entry.message,
      element: entry.element,
    }));
    const requests: string[] = [];
    const onRequest = (request: Request) => {
      if (!request.url().startsWith("data:")) requests.push(request.url());
    };
    // Everything a click could change besides text: toggled states and open dialogs.
    const stateOf = async () => ({
      dialogs: await countOpen(
        page,
        '[role="dialog"], [role="alertdialog"]',
        scope,
      ),
      ...(await scope.evaluate((root) => ({
        url: location.href,
        states: Array.from(
          root.querySelectorAll(
            "[aria-pressed], [aria-checked], [aria-expanded], [aria-selected]",
          ),
        ).map(
          (element) =>
            `${element.getAttribute("aria-pressed")}|${element.getAttribute("aria-checked")}|${element.getAttribute("aria-expanded")}|${element.getAttribute("aria-selected")}`,
        ),
        checked: Array.from(
          root.querySelectorAll<HTMLInputElement>("input"),
        ).map((input) => `${input.checked}|${input.value}`),
        lines: ((root as HTMLElement).innerText ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      }))),
    });
    // Text that explains why the control is unavailable is the allowed response to activation.
    const explanation =
      /\b(disabled|unavailable|not available|required|can.?t|cannot|unable|must|first|need|until|please|add a|enter a|select a|to (publish|save|continue|submit))\b/i;
    page.on("request", onRequest);
    try {
      for (const index of survey.inert) {
        const control = scope.locator(interactiveSelector).nth(index);
        const before = await stateOf();
        const requestsBefore = requests.length;
        await control
          .click({ force: true, timeout: 1000 })
          .catch(() => undefined);
        const focused = await control
          .focus({ timeout: 500 })
          .then(() => true)
          .catch(() => false);
        if (focused) {
          await page.keyboard.press("Enter");
          await page.keyboard.press("Space");
        }
        await settle(page, 200);
        const after = await stateOf().catch(() => null);
        if (!after) {
          findings.push({
            message:
              "Activating an aria-disabled control tore down the page (limit: no state change).",
          });
          break;
        }
        const changes: string[] = [];
        if (requests.length > requestsBefore)
          changes.push(`${requests.length - requestsBefore} request(s)`);
        if (after.url !== before.url) changes.push("a navigation");
        if (after.states.join() !== before.states.join())
          changes.push("a toggled aria state");
        if (after.checked.join() !== before.checked.join())
          changes.push("a changed input");
        if (after.dialogs > before.dialogs) changes.push("an opened dialog");
        const added = newLines(before.lines, after.lines);
        if (added.length > 0 && !added.every((line) => explanation.test(line)))
          changes.push(`new text "${added[0]?.slice(0, 40)}"`);
        if (changes.length > 0) {
          findings.push({
            message: `aria-disabled control caused ${changes.join(", ")} when activated (limit: zero requests and zero state changes, or an explanation).`,
          });
        }
      }
    } finally {
      page.off("request", onRequest);
    }
    return asResult(findings);
  },
};

/** UI-197: after a failed request the spinner is gone and a retry control is shown. */
const spinnerProbe: Probe = {
  id: "UI-197",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen is a static picture of a spinner next to a note that the request failed; there is no request to hold or abort, so only a reload under page.route can exercise the check.",
  },
  async run({ page, scope }) {
    type State = { spinners: number; retry: number };
    const measure = (): Promise<State> =>
      scope.evaluate((root) => {
        const visible = (element: Element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return (
            box.width > 0 &&
            box.height > 0 &&
            style.visibility !== "hidden" &&
            style.display !== "none" &&
            Number(style.opacity) > 0
          );
        };
        const spinnerToken =
          /(^|[-_])(spinner|spin|loader|loading|throbber)($|[-_])/i;
        const spinners = new Set<Element>();
        for (const element of root.querySelectorAll("*")) {
          const className = String(element.getAttribute("class") ?? "");
          const byAnimation = (element as HTMLElement)
            .getAnimations?.()
            .some((animation) => {
              const effect = animation.effect as KeyframeEffect | null;
              return (
                effect?.getTiming().iterations === Infinity &&
                effect
                  .getKeyframes()
                  .some((frame) =>
                    /rotate/i.test(String(frame.transform ?? "")),
                  )
              );
            });
          if (
            element.matches(
              '[role="progressbar"], progress, [aria-busy="true"], svg animateTransform',
            ) ||
            className.split(/\s+/).some((token) => spinnerToken.test(token)) ||
            byAnimation
          ) {
            const target = element.matches("animateTransform")
              ? (element.closest("svg") ?? element)
              : element;
            if (visible(target)) spinners.add(target);
          }
        }
        const retry = Array.from(
          root.querySelectorAll('button, a, [role="button"]'),
        ).filter(
          (element) =>
            visible(element) &&
            /retry|try again|reload|refresh|reconnect/i.test(
              `${element.textContent ?? ""} ${element.getAttribute("aria-label") ?? ""}`,
            ),
        );
        return { spinners: spinners.size, retry: retry.length };
      });
    const held: Route[] = [];
    let mode: "hold" | "release" = "hold";
    const handler = async (route: Route) => {
      if (
        mode === "release" ||
        !requestResourceTypes.has(route.request().resourceType())
      ) {
        await route.fallback();
        return;
      }
      held.push(route);
    };
    await page.route("**/*", handler);
    try {
      const findings: Finding[] = [];
      let requestsMade = 0;
      // The page's timers run on a clock the probe can advance, so the 1 second limit costs no real second.
      await page.clock.install();
      // The same load fails twice: once as a network failure and once as a server error.
      for (const failure of ["abort", "500"] as const) {
        held.length = 0;
        await page.reload({ waitUntil: "load" });
        // The first load gets a fixed 600 ms to make its requests; the second waits only for as many as the first made.
        if (requestsMade === 0) {
          // Wait for the first request the load makes, then for the burst to end, instead of a fixed 600 ms.
          await until(page, () => held.length > 0, 600);
          let seen = -1;
          while (held.length !== seen) {
            seen = held.length;
            await page.waitForTimeout(60);
          }
        } else {
          for (
            let waited = 0;
            waited < 600 && held.length < requestsMade;
            waited += 50
          )
            await quiet(page, 50);
          await quiet(page, 50);
        }
        requestsMade = Math.max(requestsMade, held.length);
        if (held.length === 0) {
          return {
            status: "not-applicable",
            reason: "The page made no fetch or XHR requests to fail.",
          };
        }
        if ((await measure()).spinners === 0) {
          return {
            status: "not-applicable",
            reason: "No spinner shows while the page's requests are pending.",
          };
        }
        const how =
          failure === "abort" ? "failed (network error)" : "failed (a 500)";
        for (const route of held.splice(0))
          await (
            failure === "abort"
              ? route.abort()
              : route.fulfill({ status: 500, body: "server error" })
          ).catch(() => undefined);
        // Let the page receive the failures in real time, without moving its clock, then run the clock up to the 1
        // second limit: the page's timers must not get a head start on the window being measured.
        await quiet(page, 300);
        let state = await measure();
        for (
          let waited = 0;
          waited < 1000 && (state.spinners > 0 || state.retry === 0);
          waited += 100
        ) {
          await page.clock.runFor(100);
          state = await measure();
        }
        if (state.spinners > 0) {
          findings.push({
            message: `${state.spinners} spinner element(s) still visible 1 second after every request ${how} (limit 0).`,
          });
        }
        if (state.retry === 0) {
          findings.push({
            message: `No visible retry control after every request ${how}.`,
          });
        }
      }
      return asResult(findings);
    } finally {
      // Let any request still held (the early exits) reach the network, so the page is not left waiting forever.
      mode = "release";
      for (const route of held) await route.fallback().catch(() => undefined);
      await page.unroute("**/*", handler).catch(() => undefined);
    }
  },
};

/** UI-198: after a success confirmation the list shows the new value with no stale copy. */
const staleListProbe: Probe = {
  id: "UI-198",
  tier: "behavior",
  calibration: {
    representable: false,
    reason:
      "The specimen is a still picture of a list plus a toast with no edit control or request to drive, so the edit-then-read sequence cannot run.",
  },
  async run({ page, scope }) {
    // The confirmation belongs to a row edit. A page-level "Edit" action
    // (for example, opening a color picker) has no list item to synchronize.
    const editor = scope
      .locator("li, tr, [role=listitem], [role=row], [role=treeitem]")
      .getByRole("button", { name: /^\W*(rename|edit)\b/i })
      .first();
    if ((await editor.count()) === 0) {
      return {
        status: "not-applicable",
        reason: "No Rename or Edit control in a list row.",
      };
    }
    const bodyLines = () =>
      page.evaluate(() =>
        document.body.innerText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      );
    const confirmationPattern = /\b(saved|renamed|updated|success|changed)/i;
    const waitForConfirmation = async (
      baseline: string[],
      milliseconds: number,
    ): Promise<string[]> => {
      for (let waited = 0; waited <= milliseconds; waited += 100) {
        const added = newLines(baseline, await bodyLines()).filter((line) =>
          confirmationPattern.test(line),
        );
        if (added.length > 0) return added;
        await settle(page, 100);
      }
      return [];
    };
    const handler = async (route: Route) => {
      const request = route.request();
      if (
        requestResourceTypes.has(request.resourceType()) &&
        request.method() !== "GET"
      ) {
        await settle(page, 500);
      }
      await route.fallback();
    };
    const baselineText = (await linesOf(scope)).join("\n");
    await page.evaluate(() =>
      document
        .querySelectorAll("input, textarea")
        .forEach((element) => element.setAttribute("data-loupe-before", "")),
    );
    await page.route("**/*", handler);
    try {
      await editor.click({ timeout: 3000 });
      await settle(page, 150);
      // The field that took focus or appeared after the click, not whatever text field comes first on the page.
      const fieldHandle = (
        await scope.evaluateHandle((root) => {
          const isField = (
            element: Element | null,
          ): element is HTMLInputElement =>
            Boolean(
              element &&
              root.contains(element) &&
              element.matches(
                'input:not([type]), input[type="text" i], input[type="search" i], textarea',
              ),
            );
          if (isField(document.activeElement)) return document.activeElement;
          return (
            Array.from(
              root.querySelectorAll<HTMLInputElement>(
                'input:not([type]), input[type="text" i], textarea',
              ),
            ).find(
              (field) =>
                !field.hasAttribute("data-loupe-before") &&
                field.getBoundingClientRect().width > 0,
            ) ?? null
          );
        })
      ).asElement();
      if (!fieldHandle) {
        return {
          status: "not-verified",
          reason: "No text field appeared or took focus after Rename or Edit.",
        };
      }
      const oldValue = (await fieldHandle.inputValue()).trim();
      // Free of the words a confirmation message uses, so the list row is not mistaken for one.
      const newValue = "Loupe probe title";
      await fieldHandle.fill(newValue, { timeout: 3000 });
      const before = await bodyLines();
      await fieldHandle.press("Enter", { timeout: 3000 });
      let confirmation = await waitForConfirmation(before, 1500);
      if (confirmation.length === 0) {
        // Prefer a Save-style button: a "Rename" button earlier on the page is usually the control that opened the editor.
        const saveStyle = scope
          .getByRole("button", {
            name: /^\W*(save|ok|done|update|apply)\b/i,
          })
          .first();
        await (
          (await saveStyle.count()) > 0
            ? saveStyle
            : scope.getByRole("button", { name: /^\W*rename\b/i }).first()
        )
          .click({ timeout: 500 })
          .catch(() => undefined);
        confirmation = await waitForConfirmation(before, 2500);
      }
      if (confirmation.length === 0) {
        return {
          status: "not-verified",
          reason: "No success confirmation appeared after submitting the edit.",
        };
      }
      const lines = (await linesOf(scope)).filter(
        (line) => !confirmation.includes(line),
      );
      const text = lines.join("\n");
      const findings: Finding[] = [];
      if (!text.includes(newValue)) {
        findings.push({
          message: `The list does not show the new value "${newValue}" when the confirmation appears (limit: shown as soon as the confirmation does).`,
        });
      }
      const countOf = (haystack: string) =>
        oldValue ? haystack.split(oldValue).length - 1 : 0;
      if (
        oldValue &&
        oldValue !== newValue &&
        countOf(baselineText) > 0 &&
        countOf(text) >= countOf(baselineText)
      ) {
        findings.push({
          message: `The stale value "${oldValue}" is still shown ${countOf(text)} time(s) after the confirmation, as before the edit (limit: replaced by the new value).`,
        });
      }
      return asResult(findings);
    } finally {
      await page.unroute("**/*", handler).catch(() => undefined);
      await page
        .evaluate(() =>
          document
            .querySelectorAll("[data-loupe-before]")
            .forEach((element) => element.removeAttribute("data-loupe-before")),
        )
        .catch(() => undefined);
    }
  },
};

/** A probe that cannot finish (an element that never became actionable, a page that went away) reports not-verified, never a pass or a throw. */
const guarded = (probe: Probe): Probe => ({
  ...probe,
  async run(context) {
    try {
      // Install the page's fake clock before the probe acts, so every timer the page sets afterwards can be advanced.
      await context.page.clock.install().catch(() => undefined);
      return await probe.run(context);
    } catch (error) {
      const reason = String(error).split("\n")[0] ?? "unknown error";
      return {
        status: "not-verified",
        reason: `${probe.id} could not finish its scripted interaction: ${reason}`,
      };
    }
  },
});

export const probes: Probe[] = [
  staleSearchProbe,
  savedUntilFailureProbe,
  undoProbe,
  leaveGuardProbe,
  resultCountProbe,
  progressProbe,
  persistentErrorProbe,
  lookalikeDisabledProbe,
  spinnerProbe,
  staleListProbe,
].map(guarded);
