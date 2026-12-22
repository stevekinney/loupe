import type { Locator, Page } from "playwright";
import { type OpenCheckWindow, withOpenCheck } from "../open-layers";
import type { Finding, Probe, ProbeResult } from "../types";

const result = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

/** Waits for the page to paint twice, which is when a change made by the last action has been rendered. */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

/**
 * Settles, then keeps looking at `done` for at most `capMilliseconds` and stops the first time it holds. For the
 * reaction to an action that is not on the same frame: an animation, a request in flight, a state set from a timer.
 * A page that reacts at once costs two paints; one that never does costs the cap, which is the longest the
 * reaction is waited for.
 */
async function settleUntil(
  page: Page,
  done: () => Promise<boolean>,
  capMilliseconds = 500,
) {
  await settle(page);
  for (
    let waited = 0;
    waited < capMilliseconds && !(await done().catch(() => false));
    waited += 50
  )
    await page.waitForTimeout(50);
}

const notApplicable = (reason: string): ProbeResult => ({
  status: "not-applicable",
  reason,
});

const isHttp = (url: string) => /^https?:/i.test(url);

/**
 * Opens another tab that sees the same cookies and local storage as `page`. A page created with `browser.newPage()`
 * lives in an implicit context that refuses `context.newPage()`, so the copy gets a context of its own, seeded with
 * the page's storage state. `dispose` closes it.
 */
async function openSiblingPage(page: Page) {
  const context = page.context();
  const browser = context.browser();
  if (!browser)
    return { page: await context.newPage(), dispose: async () => {} };
  const copy = await browser.newContext({
    storageState: await context.storageState(),
  });
  return { page: await copy.newPage(), dispose: () => copy.close() };
}

/**
 * Finds floating live-region messages that carry an action: a link or a button that is not a close control.
 * Only messages that read as errors are kept (role=alert, assertive, or error wording), because the rule is about
 * errors that need a fix, not about an "Undo" on a confirmation. Each is tagged `data-loupe-watch` with its index
 * and its text is returned. Self-contained for `evaluate`.
 */
function tagActionableMessages(root: Element): string[] {
  const attribute = "data-loupe-watch";
  for (const old of document.querySelectorAll(`[${attribute}]`)) {
    old.removeAttribute(attribute);
    old.removeAttribute("data-loupe-watch-kind");
  }
  const isVisible = (element: Element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number.parseFloat(style.opacity) > 0 &&
      box.width > 0 &&
      box.height > 0
    );
  };
  const floats = (element: Element) => {
    for (
      let current: Element | null = element;
      current && current !== document.body;
      current = current.parentElement
    ) {
      if (
        ["fixed", "sticky", "absolute"].includes(
          getComputedStyle(current).position,
        )
      )
        return true;
    }
    return false;
  };
  const selector =
    '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), [data-sonner-toast], [class*="toast" i], [class*="snackbar" i]';
  const errorWording =
    /error|fail|expired|couldn.?t|can.?t|unable|invalid|declin|denied|problem|went wrong|required|not (saved|sent|processed)|try again/i;
  const isClose = (control: Element) => {
    const name = (
      control.getAttribute("aria-label") ??
      control.textContent ??
      ""
    ).trim();
    return (
      /^(close|dismiss|clear|x|×|✕|✖)\b/i.test(name) ||
      /close|dismiss/i.test(name)
    );
  };
  const kept = [
    ...(root.matches(selector) ? [root] : []),
    ...root.querySelectorAll(selector),
  ].filter((element) => {
    if (!isVisible(element) || !(element.textContent ?? "").trim())
      return false;
    const named =
      element.hasAttribute("data-sonner-toast") ||
      /toast|snackbar/i.test(String(element.getAttribute("class") ?? ""));
    // Messages on the page itself are kept too: an error that auto-dismisses is the defect wherever it sits, and one
    // that stays is the fix. They are marked `inline` so a message that is still there is read as the fix.
    const hasAction = [
      ...element.querySelectorAll(
        'a[href], button, [role="button"], [role="link"]',
      ),
    ].some((control) => !isClose(control));
    if (!hasAction) return false;
    const alertish =
      element.getAttribute("role") === "alert" ||
      element.getAttribute("aria-live") === "assertive" ||
      element.querySelector('[role="alert"]') !== null;
    return alertish || errorWording.test(element.textContent ?? "");
  });
  // Keep the innermost message so a wrapper that holds one toast is not counted twice.
  const innermost = kept.filter(
    (element) =>
      !kept.some((other) => other !== element && element.contains(other)),
  );
  innermost.forEach((element, index) => {
    element.setAttribute(attribute, String(index));
    const named =
      element.hasAttribute("data-sonner-toast") ||
      /toast|snackbar/i.test(String(element.getAttribute("class") ?? ""));
    element.setAttribute(
      "data-loupe-watch-kind",
      named || floats(element) ? "floating" : "inline",
    );
  });
  return innermost.map((element) =>
    (element.textContent ?? "").trim().slice(0, 50),
  );
}

const removeTags = (scope: Locator) =>
  scope
    .evaluate(() => {
      for (const attribute of [
        "data-loupe-watch",
        "data-loupe-watch-kind",
        "data-loupe-prompt",
      ])
        for (const element of document.querySelectorAll(`[${attribute}]`))
          element.removeAttribute(attribute);
    })
    .catch(() => {});

/** The indexes of the tagged messages that are still on screen. Runs in the page. */
const visibleWatchedMessages = () =>
  [...document.querySelectorAll("[data-loupe-watch]")]
    .filter((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number.parseFloat(style.opacity) > 0 &&
        box.width > 0 &&
        box.height > 0
      );
    })
    .map((element) => Number(element.getAttribute("data-loupe-watch")));

/**
 * The rule's 60 seconds without interaction. The messages `names` found on the live page are already running real
 * timers that a fake clock installed now cannot reach, so the page is reopened in a sibling tab with the clock
 * installed before any script runs, 60 seconds pass at once, and the same messages are looked for again.
 *
 * `runFor` rather than `fastForward`: a dismissal that is a chain of timers (an interval that counts down, a timer
 * that starts a fade that removes the node) fires only its first link in a jump, and would read as still visible.
 *
 * Returns the messages that went away, or null when the page cannot be reopened or does not raise every one of
 * `names` again on a plain load, which leaves only watching the live page.
 */
async function messagesGoneAfterSixtySeconds(
  page: Page,
  names: string[],
): Promise<string[] | null> {
  const url = page.url();
  if (!isHttp(url)) return null;
  const sibling = await openSiblingPage(page);
  try {
    await sibling.page.clock.install();
    await sibling.page.goto(url, { waitUntil: "load", timeout: 15000 });
    await settle(sibling.page);
    const reopened = await sibling.page
      .locator("body")
      .evaluate(tagActionableMessages);
    if (names.some((name) => !reopened.includes(name))) return null;
    await sibling.page.clock.runFor(60000);
    // CSS animations and transitions run on the compositor clock, not the page's: finish them too.
    await sibling.page.evaluate(() => {
      for (const animation of document.getAnimations())
        try {
          animation.finish();
        } catch {
          /* an infinite animation has no end to jump to */
        }
    });
    await settle(sibling.page);
    const alive = await sibling.page.evaluate(visibleWatchedMessages);
    return reopened.filter(
      (text, index) => names.includes(text) && !alive.includes(index),
    );
  } catch {
    return null;
  } finally {
    await sibling.dispose().catch(() => {});
  }
}

export const probes: Probe[] = [
  {
    id: "UI-254",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check loads the page in a fresh browser context with permission APIs wrapped before any script runs; the specimen is a static picture of a prompt that never calls those APIs.",
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      if (!isHttp(url) || !browser) {
        return notApplicable(
          "The page is not an http(s) route a fresh context can load.",
        );
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        await fresh.addInitScript(() => {
          const calls: string[] = [];
          (
            window as unknown as { __loupePermissionCalls: string[] }
          ).__loupePermissionCalls = calls;
          const wrap = (target: unknown, key: string, label: string) => {
            const holder = target as Record<string, unknown> | undefined;
            const original = holder?.[key];
            if (!holder || typeof original !== "function") return;
            holder[key] = function (...args: unknown[]) {
              calls.push(label);
              return (original as (...a: unknown[]) => unknown).apply(
                this,
                args,
              );
            };
          };
          wrap(
            window.Notification,
            "requestPermission",
            "Notification.requestPermission",
          );
          wrap(
            navigator.geolocation,
            "getCurrentPosition",
            "geolocation.getCurrentPosition",
          );
          wrap(
            navigator.geolocation,
            "watchPosition",
            "geolocation.watchPosition",
          );
          wrap(
            navigator.mediaDevices,
            "getUserMedia",
            "mediaDevices.getUserMedia",
          );
          wrap(
            (window as unknown as { PushManager?: { prototype: unknown } })
              .PushManager?.prototype,
            "subscribe",
            "PushManager.subscribe",
          );
        });
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
        } catch (error) {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}: ${error instanceof Error ? error.message.split("\n")[0] : "navigation failed"}`,
          };
        }
        await fresh
          .waitForLoadState("networkidle", { timeout: 5000 })
          .catch(() => {});
        const calls = await fresh.evaluate(
          () =>
            (window as unknown as { __loupePermissionCalls?: string[] })
              .__loupePermissionCalls ?? [],
        );
        return result(
          calls.length > 0
            ? [
                {
                  message: `${calls.length} permission API call(s) before any user gesture (limit 0): ${[...new Set(calls)].join(", ")}`,
                  element: url,
                },
              ]
            : [],
        );
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "UI-255",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check seeds known unread counts (0, k, and above the cap) and re-reads the badge each time; a static specimen holds one frozen state and cannot be reseeded.",
    },
    async run({ page, scope }) {
      const readReports = () =>
        scope.evaluate((root) => {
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
          const controls = [
            ...root.querySelectorAll(
              'a, button, [role="button"], [role="link"]',
            ),
          ].filter((element) =>
            /notification|inbox|alerts?\b|bell/i.test(
              `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""} ${element.textContent ?? ""}`,
            ),
          );
          const interactive = 'a, button, [role="button"], [role="link"]';
          return controls.map((control) => {
            // The badge sits inside the control or in a wrapper built around just this control. A wrapper that holds
            // other controls (a toolbar with a cart count) would lend this control someone else's badge.
            const parent = control.parentElement;
            const holder =
              parent && parent.querySelectorAll(interactive).length <= 1
                ? parent
                : control;
            const badge = [...holder.querySelectorAll("*")].find(
              (element) =>
                visible(element) &&
                element.children.length === 0 &&
                (/^\s*\d+\+?\s*$/.test(element.textContent ?? "") ||
                  /badge|count|unread|dot/i.test(
                    String(element.getAttribute("class") ?? ""),
                  )),
            );
            return {
              name: (
                control.getAttribute("aria-label") ??
                control.textContent ??
                "notifications"
              )
                .trim()
                .slice(0, 40),
              badge: badge ? (badge.textContent ?? "").trim() : null,
              accessible: `${control.getAttribute("aria-label") ?? ""} ${control.textContent ?? ""}`,
            };
          });
        });
      const reports = await readReports();
      if (reports.length === 0) {
        return notApplicable("No notifications control in scope.");
      }
      const findings: Finding[] = [];
      for (const report of reports) {
        if (report.badge === null) {
          if (/\b[1-9]\d*\+?\s+unread\b/i.test(report.accessible)) {
            findings.push({
              message: `"${report.name}" has no visible badge but its accessible name claims unread items`,
            });
          }
          continue;
        }
        const count = Number.parseInt(report.badge, 10);
        if (report.badge === "0") {
          findings.push({
            message: `"${report.name}" shows a visible badge "0" (limit: absent at 0 unread)`,
          });
        } else if (
          !Number.isNaN(count) &&
          count > 99 &&
          !report.badge.includes("+")
        ) {
          findings.push({
            message: `"${report.name}" badge "${report.badge}" exceeds a cap of 99 without a plus sign (limit: e.g. 99+)`,
          });
        }
      }
      if (findings.length === 0) {
        // Marking everything read is the one state change the page offers itself. Without such a control, a badge
        // that merely looks sane is not a pass: its clearing and its cap at a seeded count cannot be exercised.
        const markRead = scope
          .locator('button, a, [role="button"]')
          .filter({
            hasText:
              /mark (all|everything)( as)? read|clear all notifications/i,
          })
          .filter({ visible: true })
          .first();
        if ((await markRead.count()) === 0) {
          return {
            status: "not-verified",
            reason:
              "No visible defect in the badge as rendered, but its clearing after items are read and its cap at a seeded count cannot be exercised from the page.",
          };
        }
        try {
          await markRead.click({ timeout: 3000 });
        } catch {
          return {
            status: "not-verified",
            reason: "The mark-all-read control could not be clicked.",
          };
        }
        // Marking read can go through a request: look until the badge is gone, for at most the 200 milliseconds the
        // fixed wait gave it.
        await settleUntil(
          page,
          async () =>
            (await readReports()).every(
              (report) =>
                report.badge === null &&
                !/\b[1-9]\d*\+?\s+unread\b/i.test(report.accessible),
            ),
          200,
        );
        for (const report of await readReports()) {
          if (report.badge !== null) {
            findings.push({
              message: `"${report.name}" still shows badge "${report.badge}" after every notification was marked read (limit: absent at 0 unread)`,
            });
          } else if (/\b[1-9]\d*\+?\s+unread\b/i.test(report.accessible)) {
            findings.push({
              message: `"${report.name}" accessible name still claims unread items after every notification was marked read`,
            });
          }
        }
      }
      return result(findings);
    },
  },
  {
    id: "UI-256",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check opens a generated unsubscribe link from a mail sink in a cookie-less context; the specimen is a picture of a landing page with no URL, headers or stored subscription state.",
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      const unsubscribeWords = /unsubscrib|opt-?out|email-?preferences/i;
      // A link is named for what it does in its address, or by the landing page it opens (a link such as /u/Xk3 has
      // neither in its address), so the page's own title and headings count too. Only "unsubscribe" counts there:
      // a settings page headed "Email preferences" or a privacy page headed "Opt out" is not an unsubscribe link.
      const headlines = isHttp(url)
        ? await page
            .evaluate(() =>
              [...document.querySelectorAll("title, h1, h2")]
                .map((element) => element.textContent ?? "")
                .join(" "),
            )
            .catch(() => "")
        : "";
      if (
        !isHttp(url) ||
        !(unsubscribeWords.test(url) || /unsubscrib/i.test(headlines))
      ) {
        return notApplicable("The page is not an unsubscribe link.");
      }
      if (!browser) {
        return {
          status: "not-verified",
          reason: "No browser to open a fresh context.",
        };
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        const response = await fresh
          .goto(url, { waitUntil: "load", timeout: 15000 })
          .catch(() => null);
        if (!response) {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}.`,
          };
        }
        const confirmation =
          /unsubscribed|removed from|no longer receive|won't (get|receive)|preferences (saved|updated)/i;
        const body = () => fresh.evaluate(() => document.body.innerText);
        // Never click a button that keeps or restores the subscription ("Keep me subscribed", "Resubscribe").
        const confirm = fresh
          .getByRole("button", {
            name: /^(yes,? )?(confirm( unsubscribe)?|unsubscribe( me)?|yes)\b/i,
          })
          .filter({ hasNotText: /keep|stay|resubscribe|cancel|no\b/i })
          .first();
        // A link that unsubscribes on load does it with a request, so the confirmation can arrive after the load
        // event: wait for it, or for the control that asks for the click.
        await settleUntil(
          fresh,
          async () =>
            confirmation.test(await body()) || (await confirm.count()) > 0,
        );
        const findings: Finding[] = [];
        const finalUrl = new URL(fresh.url());
        if (/login|sign-?in|auth/i.test(finalUrl.pathname)) {
          findings.push({
            message: `link redirected to ${finalUrl.pathname}, a sign-in page (limit: no sign-in)`,
          });
        }
        if (response && response.status() !== 200) {
          findings.push({
            message: `response status ${response.status()} (limit 200)`,
          });
        }
        if (!confirmation.test(await body())) {
          if ((await confirm.count()) > 0) {
            await confirm.click({ noWaitAfter: true }).catch(() => {});
            await settleUntil(fresh, async () =>
              confirmation.test(await body()),
            );
          }
          if (!confirmation.test(await body())) {
            findings.push({
              message:
                "no visible unsubscribe confirmation after at most 1 click (limit: confirmation visible)",
            });
          }
        }
        return result(findings);
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "UI-257",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check declines a live prompt, then loads five more pages, a reload and a new page in the same context; the specimen is a text log of those visits, not a prompt.",
    },
    async run({ page, scope }) {
      const decline = scope
        .getByRole("button", {
          name: /^(no,? thanks|no thanks|not now|maybe later|later|dismiss|decline|no|skip)\b/i,
        })
        .filter({ visible: true })
        .first();
      if ((await decline.count()) === 0) {
        return notApplicable(
          "No dismissible prompt (a decline control) in scope.",
        );
      }
      const url = page.url();
      const prompt = await decline.evaluate((button) => {
        let container: Element | null = button.parentElement;
        for (let depth = 0; depth < 4 && container?.parentElement; depth++) {
          if (
            container.matches(
              '[role="dialog"], [role="alertdialog"], [role="region"]',
            ) ||
            ["fixed", "absolute"].includes(getComputedStyle(container).position)
          )
            break;
          container = container.parentElement;
        }
        const text = ((container as HTMLElement | null)?.innerText ?? "")
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 8);
        return {
          text: text ?? "",
          controls:
            container?.querySelectorAll('a[href], button, [role="button"]')
              .length ?? 0,
        };
      });
      // A prompt offers a choice. A banner with a single Dismiss is a notice, which the rule does not cover.
      if (prompt.controls < 2) {
        return notApplicable(
          "The dismissible element has a single control, so it is a notice rather than a prompt asking a question.",
        );
      }
      const signature = prompt.text;
      const stored = async () =>
        JSON.stringify([
          await page.evaluate(() => {
            try {
              return [
                Object.entries(localStorage),
                Object.entries(sessionStorage),
              ];
            } catch {
              return [];
            }
          }),
          (await page.context().cookies()).map((cookie) => [
            cookie.name,
            cookie.value,
          ]),
        ]);
      const beforeStored = await stored();
      try {
        await decline.click({ timeout: 3000 });
      } catch {
        return {
          status: "not-verified",
          reason:
            "The decline control could not be clicked (covered or detached).",
        };
      }
      await settle(page);
      // A dismissal is often written a beat after the click (a debounce, an awaited request). Look for it for up to
      // 400 milliseconds and stop at the first change, so a page that records it at once costs nothing.
      for (
        let attempt = 0;
        attempt < 8 && (await stored()) === beforeStored;
        attempt++
      )
        await page.waitForTimeout(50);
      const findings: Finding[] = [];
      if ((await stored()) === beforeStored) {
        findings.push({
          message:
            "no cookie or storage entry records the dismissal (limit: at least 1)",
        });
      }
      if (signature && isHttp(url)) {
        const sibling = await openSiblingPage(page);
        const again = sibling.page;
        // A prompt that comes back after a delay (a timer, a debounce) is still a prompt that came back: run 5 seconds
        // of page time at once after every load instead of looking at the first paint only.
        const afterLoad = async () => {
          await again.clock.runFor(5000).catch(() => {});
          await settle(again);
        };
        try {
          await again.clock.install();
          const loaded = await again
            .goto(url, { waitUntil: "load", timeout: 15000 })
            .catch(() => null);
          if (!loaded) {
            return {
              status: "not-verified",
              reason: `The page could not be reloaded in the same context to see whether the prompt returns: ${url}`,
            };
          }
          await afterLoad();
          if (
            await again
              .getByText(signature, { exact: false })
              .first()
              .isVisible()
              .catch(() => false)
          ) {
            findings.push({
              message: `prompt "${signature.slice(0, 50)}" is visible again on a new page after being declined (limit 0 appearances)`,
            });
          }
          // Further pages of the same site. Links that act (sign out, delete, unsubscribe) are never followed.
          const links = await again.evaluate(() => {
            const seen = new Set<string>([location.pathname]);
            const found: string[] = [];
            for (const link of document.querySelectorAll<HTMLAnchorElement>(
              "a[href]",
            )) {
              if (link.origin !== location.origin) continue;
              if (seen.has(link.pathname)) continue;
              if (
                /log-?out|sign-?out|delete|remove|unsubscribe|cancel/i.test(
                  link.pathname + link.search,
                )
              )
                continue;
              seen.add(link.pathname);
              found.push(link.href);
            }
            return found;
          });
          for (const link of links.slice(0, 5)) {
            await again
              .goto(link, { waitUntil: "load", timeout: 15000 })
              .catch(() => {});
            await afterLoad();
            if (
              await again
                .getByText(signature, { exact: false })
                .first()
                .isVisible()
                .catch(() => false)
            ) {
              findings.push({
                message: `prompt "${signature.slice(0, 50)}" is visible again on ${link} (limit 0 appearances)`,
              });
              break;
            }
          }
        } finally {
          await sibling.dispose();
        }
      }
      return result(findings);
    },
  },
  {
    id: "UI-258",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check mocks a failing response, installs a fake clock and fast-forwards 60 seconds; the specimen toast is static and its '4s' is just text, so no time passes in it.",
    },
    async run({ page, scope }) {
      // The messages are already on screen, so their timers are real timers that a fake clock installed now cannot
      // reach. Watch them for real time instead, long enough to outlast the common 4 to 6 second auto-dismiss.
      const names = await scope.evaluate(tagActionableMessages);
      try {
        if (names.length === 0) {
          return notApplicable(
            "No floating error message with a link or button in scope.",
          );
        }
        // Only a page that does not raise these messages again on a plain load falls through to watching the live
        // page in real time.
        const gone = await messagesGoneAfterSixtySeconds(page, names);
        if (gone !== null) {
          return result(
            gone.map((text) => ({
              message: `message "${text}" with an action disappeared within 60 seconds without interaction (limit: still visible)`,
            })),
          );
        }
        const vanished = new Set<number>();
        const watchedSeconds = 6.5;
        for (let tick = 0; tick < watchedSeconds * 4; tick++) {
          await page.waitForTimeout(250);
          const alive = await page.evaluate(visibleWatchedMessages);
          for (let index = 0; index < names.length; index++)
            if (!alive.includes(index)) vanished.add(index);
          if (vanished.size === names.length) break;
        }
        if (vanished.size === 0) {
          const floating = await page.evaluate(
            () =>
              document.querySelectorAll('[data-loupe-watch-kind="floating"]')
                .length,
          );
          // Every message is part of the page and none went away in 6.5 seconds. Only a page that is not served over
          // http(s) cannot be reopened under a fake clock; one that can was already judged above.
          if (floating === 0 && !isHttp(page.url())) return { status: "pass" };
          // Still there after 6.5 seconds does not show it is still there after the rule's 60.
          return {
            status: "not-verified",
            reason: `${names.length} message(s) with an action were still visible after ${watchedSeconds} real seconds, but the rule's 60 second fast-forward cannot be applied to timers that are already running, and a plain reload of the page does not raise them again.`,
          };
        }
        const findings: Finding[] = [...vanished].map((index) => ({
          message: `message "${names[index]}" with an action disappeared within ${watchedSeconds} seconds without interaction (limit: still visible; 60 seconds in the rule)`,
        }));
        return result(findings);
      } finally {
        await removeTags(scope);
      }
    },
  },
  {
    id: "UI-260",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen switches are aria-hidden spans and the check needs triggered security and payment events read from a mail sink, which a static stage does not have.",
    },
    async run({ scope }) {
      const info = await scope.evaluate((root) => {
        const toggles = [
          ...root.querySelectorAll('input[type="checkbox"], [role="switch"]'),
        ];
        const labelOf = (element: Element) =>
          (element.getAttribute("aria-label") ??
            (element as HTMLInputElement).labels?.[0]?.textContent ??
            "") ||
          (element.closest("label, li, div")?.textContent ?? "");
        // A page counts as notification settings only when a heading says so or the switches are about messages.
        // A lone "remember me" checkbox on a sign-in form is not a notification setting.
        const headings = [
          ...root.querySelectorAll("h1, h2, h3, legend, [role='heading']"),
        ]
          .map((element) => element.textContent ?? "")
          .join(" ");
        const topical =
          /notif|e-?mail|alert|marketing|newsletter|promo|push|sms|digest|reminder|mention|updates|offers/i;
        const labels = toggles.map((element) =>
          labelOf(element).trim().slice(0, 60),
        );
        const headed =
          /notification|email preferences|email settings|communication preferences|alert settings/i.test(
            headings,
          );
        return {
          headed,
          labels: headed
            ? labels
            : labels.filter((label) => topical.test(label)),
        };
      });
      // Without a settings heading, one "Email me updates" box on a form is a form field, not a settings page.
      if (
        info.labels.length === 0 ||
        (!info.headed && info.labels.length < 2)
      ) {
        return notApplicable("No notification settings in scope.");
      }
      const findings: Finding[] = [];
      if (info.labels.length < 2) {
        findings.push({
          message: `${info.labels.length} independent switch (limit: at least 2, separating marketing from other categories)`,
        });
        return result(findings);
      }
      return {
        status: "not-verified",
        reason: info.labels.some((label) =>
          /marketing|promo|news|offers|updates|tips/i.test(label),
        )
          ? "The structure is fine (at least 2 switches including a marketing one), but delivery of security and payment-failure messages with marketing off cannot be observed from the page."
          : "At least 2 switches exist but none is labelled marketing, so whether marketing is separable from security and payment messages, and whether those are still delivered, cannot be observed from the page.",
      };
    },
  },
  {
    id: "UI-261",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check watches a real critical flow (such as checkout) with a mutation observer and a fake clock from before load; the specimen is a static picture of a prompt already in place.",
    },
    async run({ page }) {
      const url = page.url();
      const browser = page.context().browser();
      if (!isHttp(url)) {
        return notApplicable("The page is not an http(s) route.");
      }
      // A flow is named by its route or, for an app that serves every step from one route, by what the page says.
      const headlines = await page
        .evaluate(() =>
          [...document.querySelectorAll("title, h1, h2")]
            .filter((element) => element.checkVisibility())
            .map((element) => element.textContent ?? "")
            .join(" "),
        )
        .catch(() => "");
      const flowWords =
        /checkout|cart|payment|\bpay\b|billing|signup|sign-up|register|onboarding|place-order/i;
      if (
        !flowWords.test(new URL(url).pathname) &&
        !flowWords.test(headlines.replace(/place order/gi, "place-order"))
      ) {
        return notApplicable(
          "The page is not a recognisable critical flow (checkout, payment, signup).",
        );
      }
      // The rule allows a rating prompt once the task has succeeded, and a confirmation page is exactly that.
      if (
        /confirm|success|thank|complete|receipt|done|delivered|welcome/i.test(
          new URL(url).pathname,
        ) ||
        /thank you|confirmed|order placed|payment (received|successful)|all done|you.re all set/i.test(
          headlines,
        )
      ) {
        return notApplicable(
          "The page is the end of the flow (a confirmation or success page), where a rating prompt is allowed.",
        );
      }
      if (!browser) {
        return {
          status: "not-verified",
          reason: "No browser to open a fresh context.",
        };
      }
      const context = await browser.newContext();
      try {
        const fresh = await context.newPage();
        await fresh.addInitScript(() => {
          // Every dialog, and every leaf whose text reads like a rating ask, that the page adds. Whether each one
          // is a real interruption is judged at the end, when the layout has settled.
          const added: Element[] = [];
          (window as unknown as { __loupePrompts: Element[] }).__loupePrompts =
            added;
          const pattern =
            /enjoying|rate (us|the app|your)|how (are we|was)|feedback|\bnps\b|recommend/i;
          const inspect = (node: Node) => {
            if (!(node instanceof Element)) return;
            for (const element of [node, ...node.querySelectorAll("*")]) {
              if (
                element.matches(
                  '[role="dialog"], [role="alertdialog"], dialog',
                ) ||
                (element.children.length === 0 &&
                  pattern.test(element.textContent ?? ""))
              )
                added.push(element);
            }
          };
          new MutationObserver((records) => {
            for (const record of records) record.addedNodes.forEach(inspect);
          }).observe(document, { childList: true, subtree: true });
        });
        await fresh.clock.install();
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
        } catch {
          return {
            status: "not-verified",
            reason: `A fresh context could not load ${url}.`,
          };
        }
        await fresh.clock.fastForward(30000);
        await settle(fresh);
        const matches = await withOpenCheck(fresh, () => fresh.evaluate(() => {
          const isOpen = (window as OpenCheckWindow).__loupeIsOpen;
          const added =
            (window as unknown as { __loupePrompts?: Element[] })
              .__loupePrompts ?? [];
          const ask =
            /enjoying|rate (us|the app|your)|how (are we|was)|\bnps\b|recommend/i;
          const askOrFeedback =
            /enjoying|rate (us|the app|your)|how (are we|was)|feedback|\bnps\b|recommend/i;
          const seen: string[] = [];
          for (const element of added) {
            if (!element.isConnected) continue;
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            if (
              style.display === "none" ||
              style.visibility === "hidden" ||
              box.width === 0 ||
              box.height === 0
            )
              continue;
            const dialog = element.closest(
              '[role="dialog"], [role="alertdialog"], dialog[open]',
            );
            if (dialog && !isOpen?.(dialog)) continue;
            let floating = false;
            for (
              let current: Element | null = element;
              current && current !== document.body;
              current = current.parentElement
            ) {
              if (
                ["fixed", "sticky"].includes(getComputedStyle(current).position)
              )
                floating = true;
            }
            const text = (dialog ?? element).textContent ?? "";
            // Inside a dialog any feedback wording counts. A floating element must read as an ask, because a
            // permanent "Feedback" tab is not an interruption.
            if (
              (dialog && askOrFeedback.test(text)) ||
              (floating && ask.test(element.textContent ?? ""))
            )
              seen.push(text.trim().replace(/\s+/g, " ").slice(0, 60));
          }
          return seen;
        }));
        return result(
          matches.length > 0
            ? [
                {
                  message: `${matches.length} survey or rating prompt(s) added during the flow (limit 0): "${matches[0]}"`,
                  element: url,
                },
              ]
            : [],
        );
      } finally {
        await context.close();
      }
    },
  },
  {
    id: "UI-262",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check closes real pages with runBeforeUnload and listens for beforeunload dialogs; the specimen is a picture of a leave-site dialog and the page behind it never registers a handler.",
    },
    async run({ page }) {
      const url = page.url();
      if (!isHttp(url)) {
        return notApplicable(
          "The page is not an http(s) route that can be reopened.",
        );
      }
      const closeAndCount = async (edit: boolean) => {
        const sibling = await openSiblingPage(page);
        const fresh = sibling.page;
        const dialogs: string[] = [];
        fresh.on("dialog", (dialog) => {
          dialogs.push(dialog.type());
          void dialog.accept().catch(() => {});
        });
        let editable = false;
        let loaded = true;
        try {
          await fresh.goto(url, { waitUntil: "load", timeout: 15000 });
          await fresh.mouse.click(1, 1);
          if (edit) {
            // A search box or a sign-in field holds nothing worth a warning. Edit a free-text area, or a text
            // field in a data-entry form (three or more fields, not a search form).
            const marked = await fresh.evaluate(() => {
              const visible = (element: Element) => {
                const box = element.getBoundingClientRect();
                return (
                  box.width > 0 &&
                  box.height > 0 &&
                  getComputedStyle(element).visibility !== "hidden"
                );
              };
              const candidate =
                [...document.querySelectorAll("textarea")].find(visible) ??
                [...document.querySelectorAll("form")]
                  .filter(
                    (form) =>
                      form.getAttribute("role") !== "search" &&
                      form.method.toLowerCase() !== "get" &&
                      form.querySelectorAll(
                        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]), textarea, select',
                      ).length >= 3,
                  )
                  .flatMap((form) => [
                    ...form.querySelectorAll<HTMLInputElement>(
                      'input[type="text"], input:not([type])',
                    ),
                  ])
                  .find(visible);
              candidate?.setAttribute("data-loupe-edit", "");
              return candidate !== undefined;
            });
            if (marked) {
              const field = fresh.locator("[data-loupe-edit]");
              editable = true;
              await field.click({ timeout: 3000 });
              await fresh.keyboard.type("x");
            }
          }
        } catch {
          loaded = false;
        } finally {
          // close() with runBeforeUnload returns once the request is sent; the dialog event, and then the close
          // event, arrive afterwards, so wait for the page to actually go away before counting dialogs.
          const closed = new Promise<void>((resolve) =>
            fresh.once("close", () => resolve()),
          );
          await fresh.close({ runBeforeUnload: true }).catch(() => {});
          let giveUp: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            closed,
            new Promise<void>((resolve) => {
              giveUp = setTimeout(resolve, 2000);
            }),
          ]);
          clearTimeout(giveUp);
          await sibling.dispose().catch(() => {});
        }
        return {
          before: dialogs.filter((type) => type === "beforeunload").length,
          editable,
          loaded,
        };
      };
      const clean = await closeAndCount(false);
      if (!clean.loaded) {
        return {
          status: "not-verified",
          reason: `A new tab could not load ${url} to close it.`,
        };
      }
      const findings: Finding[] = [];
      if (clean.before > 0) {
        findings.push({
          message: `${clean.before} beforeunload dialog(s) on an unedited page (limit 0)`,
        });
      }
      const edited = await closeAndCount(true);
      if (edited.loaded && edited.editable && edited.before !== 1) {
        findings.push({
          message: `${edited.before} beforeunload dialog(s) on a page with an edited unsaved field (limit exactly 1)`,
        });
      }
      return result(findings);
    },
  },
  {
    id: "UI-263",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen Accept and Reject controls are styled spans with no button role and no handlers, so neither a click nor a stored choice can be observed.",
    },
    async run({ page, scope }) {
      // A consent banner is a container that talks about cookies or consent and holds an Accept control. An "I agree"
      // button in a sign-up form is not one.
      const found = await scope.evaluate((root) => {
        for (const old of document.querySelectorAll(
          "[data-loupe-banner], [data-loupe-accept]",
        )) {
          old.removeAttribute("data-loupe-banner");
          old.removeAttribute("data-loupe-accept");
        }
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
        const accepting =
          /\b(accept|allow|agree)\b.*\b(all|cookies)\b|^\s*(accept|agree|allow|ok|got it|i agree|i accept|accept and continue|agree and continue|agree and close)\b[^.]{0,20}$/i;
        const narrowing =
          /necessary|essential|only|reject|decline|deny|manage|settings|customi[sz]e/i;
        // "Privacy" alone is too common (a sign-up form's "Privacy Policy" link), so the wording must be about
        // cookies, consent or tracking, in a short block of text as a banner is.
        const consent = /cookie|consent|tracking|similar technolog/i;
        // A banner floats over the page, is a dialog or region, or is named for cookies or consent. The same words
        // in a static sign-up form, beside an "I agree" button, are not a banner.
        const isBanner = (button: Element) => {
          for (
            let current: Element | null = button;
            current && current !== document.body;
            current = current.parentElement
          ) {
            if (
              ["fixed", "sticky"].includes(
                getComputedStyle(current).position,
              ) ||
              current.matches(
                '[role="dialog"], [role="alertdialog"], [role="region"], dialog',
              ) ||
              /cookie|consent|gdpr|cmp/i.test(
                `${current.id} ${current.getAttribute("class") ?? ""} ${current.getAttribute("aria-label") ?? ""}`,
              )
            )
              return true;
          }
          return false;
        };
        for (const button of root.querySelectorAll(
          'button, [role="button"], input[type="button"], input[type="submit"]',
        )) {
          if (!visible(button)) continue;
          const name = (
            button.getAttribute("aria-label") ||
            (button as HTMLInputElement).value ||
            button.textContent ||
            ""
          ).trim();
          if (!accepting.test(name) || narrowing.test(name)) continue;
          let container = button.parentElement;
          for (let depth = 0; depth < 6 && container; depth++) {
            const text = (container as HTMLElement).innerText ?? "";
            if (consent.test(text) && text.length < 600 && isBanner(button)) {
              container.setAttribute("data-loupe-banner", "");
              button.setAttribute("data-loupe-accept", "");
              return true;
            }
            container = container.parentElement;
          }
        }
        return false;
      });
      if (!found) {
        return notApplicable(
          "No consent banner (an Accept control beside cookie or consent wording) in scope.",
        );
      }
      const accept = scope.locator("[data-loupe-accept]").first();
      const reject = scope
        .locator("[data-loupe-banner]")
        .getByRole("button", {
          name: /reject( all)?|decline( all)?|deny|refuse|only (essential|necessary)|necessary only|essential only/i,
        })
        .filter({ visible: true })
        .first();
      const clearTags = () =>
        scope
          .evaluate(() => {
            for (const attribute of ["data-loupe-banner", "data-loupe-accept"])
              for (const element of document.querySelectorAll(`[${attribute}]`))
                element.removeAttribute(attribute);
          })
          .catch(() => {});
      if ((await reject.count()) === 0) {
        await clearTags();
        return {
          status: "fail",
          findings: [
            {
              message:
                "the first banner layer has an Accept control but no Reject control (limit: both visible, 1 click each)",
            },
          ],
        };
      }
      const measure = (control: Locator) =>
        control.evaluate((element) => ({
          fontSize: getComputedStyle(element).fontSize,
          height: element.getBoundingClientRect().height,
        }));
      const [acceptStyle, rejectStyle] = [
        await measure(accept),
        await measure(reject),
      ];
      const findings: Finding[] = [];
      if (acceptStyle.fontSize !== rejectStyle.fontSize) {
        findings.push({
          message: `font-size ${acceptStyle.fontSize} (accept) vs ${rejectStyle.fontSize} (reject) (limit: equal)`,
        });
      }
      if (Math.abs(acceptStyle.height - rejectStyle.height) > 1) {
        findings.push({
          message: `height ${acceptStyle.height.toFixed(1)}px (accept) vs ${rejectStyle.height.toFixed(1)}px (reject) differ by more than 1px`,
        });
      }
      try {
        await reject.click({ timeout: 3000 });
      } catch {
        await clearTags();
        return {
          status: "not-verified",
          reason:
            "The Reject control could not be clicked (covered or detached).",
        };
      }
      // The banner fades out, and a consent script sets or withholds its cookies a beat after the click. Nothing
      // announces "no cookie was set", so this is the one wait that stays a duration: half a second.
      await page.waitForTimeout(500);
      // The choice is complete when the banner is gone, or no longer offers a choice. The Reject control is not
      // enough to ask: a second layer ("Are you sure?") renames it, and a locator by name no longer finds it.
      const stillAsking = await scope
        .locator("[data-loupe-banner]")
        .first()
        .evaluate((banner) => {
          const style = getComputedStyle(banner);
          const box = banner.getBoundingClientRect();
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            box.width === 0 ||
            box.height === 0
          )
            return false;
          return [
            ...banner.querySelectorAll(
              'button, [role="button"], a[href], input[type="button"], input[type="submit"]',
            ),
          ].some((control) => {
            const controlBox = control.getBoundingClientRect();
            return (
              controlBox.width > 0 &&
              controlBox.height > 0 &&
              getComputedStyle(control).visibility !== "hidden" &&
              /accept|reject|decline|deny|agree|allow|confirm|sure/i.test(
                `${control.textContent ?? ""} ${(control as HTMLInputElement).value ?? ""}`,
              )
            );
          });
        })
        .catch(() => false);
      if (stillAsking || (await reject.isVisible().catch(() => false))) {
        findings.push({
          message:
            "one click on Reject did not complete the choice (limit: exactly 1 click)",
        });
      }
      const tracking = (await page.context().cookies()).filter((cookie) =>
        /^(_ga|_gid|_gat|_fbp|_gcl|ajs_|_hj|amplitude|mp_|_clck|_uet)/i.test(
          cookie.name,
        ),
      );
      if (tracking.length > 0) {
        findings.push({
          message: `after Reject all, tracking cookies are set: ${tracking.map((cookie) => cookie.name).join(", ")} (limit 0)`,
        });
      }
      await clearTags();
      return result(findings);
    },
  },
];
