import type { Locator, Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

/**
 * Calls `fn(root, ...helpers)` inside the page with `locator`'s element as `root`, so several probes can share
 * small helpers (functions passed to `evaluate` are serialized and must be self-contained). The element is tagged
 * for the duration of the call and untagged afterwards.
 */
async function inScope<T>(
  page: Page,
  locator: Locator,
  fn: Function,
  ...helpers: Function[]
): Promise<T> {
  await locator.evaluate((element) =>
    element.setAttribute("data-loupe-root", ""),
  );
  try {
    return (await page.evaluate(
      `(${fn.toString()})(document.querySelector("[data-loupe-root]"), ${helpers.map((helper) => helper.toString()).join(", ")})`,
    )) as T;
  } finally {
    await locator
      .evaluate((element) => element.removeAttribute("data-loupe-root"))
      .catch(() => {});
  }
}

/**
 * Waits for the page to go quiet: no DOM mutation and no running finite animation for `quietFor` ms, giving up after
 * `milliseconds`. It replaces a fixed pause that stood in for "let the page react".
 */
async function quiet(
  page: Page,
  milliseconds: number,
  quietFor = 80,
): Promise<void> {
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
}

const verdict = (findings: Finding[]): ProbeResult =>
  findings.length > 0 ? { status: "fail", findings } : { status: "pass" };

/** Waits two animation frames so layout driven by a resize or a route change has settled. */
const nextFrame = (page: Page): Promise<void> =>
  page
    .evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    .catch(() => {});

const currentViewport = async (
  page: Page,
): Promise<{ width: number; height: number }> =>
  page.viewportSize() ??
  (await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  })));

/**
 * Runs `work` at `size` and restores the viewport afterwards. A fixture stage has a fixed width of its own, so in
 * fixture mode the shared page is left alone and `work` runs at the current size.
 */
async function atViewport<T>(
  page: Page,
  mode: "fixture" | "page",
  size: { width: number; height: number },
  work: () => Promise<T>,
): Promise<T> {
  if (mode === "fixture") return work();
  const original = await currentViewport(page);
  await page.setViewportSize(size);
  await nextFrame(page);
  try {
    return await work();
  } finally {
    await page.setViewportSize(original);
  }
}

/** The first navigation landmark that looks like primary navigation: not a breadcrumb, pager, TOC or footer. */
const pickNav = (root: ParentNode): HTMLElement | null => {
  const navs = [
    ...root.querySelectorAll<HTMLElement>("nav, [role=navigation]"),
  ].filter((nav) => {
    const labelledBy = (nav.getAttribute("aria-labelledby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    const label = `${nav.getAttribute("aria-label") ?? ""} ${labelledBy}`;
    if (/breadcrumb|pagination|table of contents|footer|\btoc\b/i.test(label))
      return false;
    if (nav.closest("footer, [role=contentinfo]")) return false;
    return nav.querySelectorAll("a[href]").length >= 2;
  });
  return navs[0] ?? null;
};

/**
 * Same-origin, same-tab link targets of the primary nav, or null when there is no primary nav. Links that sign the
 * person out or change data are never visited.
 */
const listNavTargets = (
  root: HTMLElement,
  pick: (root: ParentNode) => HTMLElement | null,
): string[] | null => {
  const nav = pick(root);
  if (!nav) return null;
  const unsafe =
    /(log|sign)[\s_-]?out|log[\s_-]?off|unsubscribe|delete|destroy|revoke|deactivate/i;
  const targets = new Set<string>();
  for (const anchor of nav.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (anchor.target === "_blank") continue;
    if (anchor.closest("[role=menu], ul ul")) continue;
    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      continue;
    }
    if (url.origin !== location.origin || !/^https?:|^file:/.test(url.protocol))
      continue;
    if (unsafe.test(url.pathname) || unsafe.test(anchor.textContent ?? ""))
      continue;
    if (url.pathname === location.pathname && url.hash) continue;
    url.hash = "";
    targets.add(url.href);
  }
  return [...targets];
};

/** Navigates and reports whether the page loaded; a failed or slow navigation is skipped, never thrown. */
async function visit(page: Page, href: string): Promise<boolean> {
  try {
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 5000 });
    await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
    await nextFrame(page);
    return true;
  } catch {
    return false;
  }
}

/** A directory index is its directory (`/billing/index.html` is `/billing`), and a trailing slash is not part of a route. */
const normalizePath = (path: string): string =>
  path.replace(/\/index\.html?$/i, "").replace(/\/+$/, "") || "/";

/**
 * Reads aria-current state and the properties that tell the current item apart from its peers. `peerOf` is the
 * list of the current item's peers: other links in its list, or sibling items when aria-current is on a list item.
 */
const inspectCurrent = (
  root: HTMLElement,
  pick: (root: ParentNode) => HTMLElement | null,
) => {
  const nav = pick(root);
  if (!nav) return null;
  const current = [
    ...nav.querySelectorAll<HTMLElement>('[aria-current="page"]'),
  ];
  const properties = [
    "fontWeight",
    "textDecorationLine",
    "borderBottomWidth",
    "backgroundColor",
  ] as const;
  const read = (element: Element) => {
    const style = getComputedStyle(element);
    return properties.map((property) => style[property]);
  };
  const first = current[0];
  const currentLink = first
    ? (first.closest<HTMLAnchorElement>("a[href]") ??
      first.querySelector<HTMLAnchorElement>("a[href]"))
    : null;
  let indistinguishable: string | null = null;
  if (first) {
    const isLink = first === currentLink;
    const peers = isLink
      ? [
          ...(
            first.closest("ul, ol") ?? nav
          ).querySelectorAll<HTMLAnchorElement>("a[href]"),
        ].filter(
          (link) =>
            link !== first &&
            !current.some((element) => element.contains(link)),
        )
      : [...(first.parentElement?.children ?? [])].filter(
          (sibling) => sibling !== first && sibling.tagName === first.tagName,
        );
    const currentStyle = read(first);
    for (const peer of peers) {
      const other = read(peer);
      if (currentStyle.every((value, index) => value === other[index])) {
        indistinguishable = (peer.textContent ?? "").trim().slice(0, 30);
        break;
      }
    }
  }
  const navPaths: string[] = [];
  for (const anchor of nav.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (anchor.target === "_blank" || anchor.closest("[role=menu], ul ul"))
      continue;
    try {
      const url = new URL(anchor.href);
      if (url.origin === location.origin) navPaths.push(url.pathname);
    } catch {
      // A malformed href has no path to compare.
    }
  }
  return {
    count: current.length,
    currentPath: currentLink ? new URL(currentLink.href).pathname : null,
    indistinguishableFrom: indistinguishable,
    navPaths,
    pathname: location.pathname,
  };
};

type Inspected = {
  count: number;
  currentPath: string | null;
  indistinguishableFrom: string | null;
  navPaths: string[];
  pathname: string;
} | null;

const cap = <T>(items: T[], limit: number): T[] => items.slice(0, limit);

const inspectPage = (page: Page): Promise<Inspected> =>
  inScope<Inspected>(page, page.locator("body"), inspectCurrent, pickNav).catch(
    () => null,
  );

/** The nav section a route belongs to: the nav link whose path equals the route or is its longest path prefix. */
function expectedSection(navPaths: string[], pathname: string): string | null {
  const route = normalizePath(pathname);
  let best: string | null = null;
  for (const raw of navPaths) {
    const path = normalizePath(raw);
    const matches =
      path === route || (path !== "/" && route.startsWith(`${path}/`));
    if (matches && (best === null || path.length > best.length)) best = path;
  }
  return best;
}

/** Same-origin links on the page, outside the primary nav, that sit under the section's path. */
const nestedRoutes = (
  root: HTMLElement,
  pick: (root: ParentNode) => HTMLElement | null,
  section: string,
): string[] => {
  const nav = pick(root);
  const prefix = section.replace(/\/+$/, "");
  if (prefix === "") return [];
  const unsafe =
    /(log|sign)[\s_-]?out|log[\s_-]?off|unsubscribe|delete|destroy|revoke|deactivate/i;
  const found = new Set<string>();
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (nav?.contains(anchor) || anchor.target === "_blank") continue;
    try {
      const url = new URL(anchor.href);
      if (url.origin !== location.origin) continue;
      if (!url.pathname.startsWith(`${prefix}/`)) continue;
      if (unsafe.test(url.pathname) || unsafe.test(anchor.textContent ?? ""))
        continue;
      url.hash = "";
      found.add(url.href);
    } catch {
      // Not a followable link.
    }
  }
  return [...found];
};

export const probes: Probe[] = [
  {
    id: "UI-071",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's nav is a row of unlinked spans inside a static mock: there is no nav landmark, no href to visit and no aria-current to read, and the check navigates to each section.",
    },
    async run({ page, scope }) {
      const targets = await inScope<string[] | null>(
        page,
        scope,
        listNavTargets,
        pickNav,
      );
      if (!targets || targets.length < 2)
        return {
          status: "not-applicable",
          reason: "No primary navigation with two or more same-tab links.",
        };
      const origin = page.url();
      const findings: Finding[] = [];
      let inspected = 0;
      const skipped: string[] = [];
      try {
        for (const href of cap(targets, 5)) {
          const where = new URL(href).pathname;
          if (!(await visit(page, href))) {
            skipped.push(where);
            continue;
          }
          const result = await inspectPage(page);
          if (!result) continue;
          inspected += 1;
          if (result.count !== 1)
            findings.push({
              message: `${where}: ${result.count} nav items carry aria-current="page", expected 1`,
            });
          else if (result.indistinguishableFrom)
            findings.push({
              message: `${where}: the current item matches "${result.indistinguishableFrom}" in font-weight, text-decoration-line, border-bottom-width and background-color`,
            });
        }
      } finally {
        await visit(page, origin);
      }
      if (findings.length === 0 && inspected === 0)
        return {
          status: "not-verified",
          reason: `No section page could be loaded with its nav (skipped: ${skipped.join(", ") || "none"}).`,
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-072",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws a header from spans with no nav landmark or toggle button, inside a fixed-width stage, so the 1440px viewport and the aria-expanded toggle the check reads do not exist in it.",
    },
    async run({ page, scope, mode }) {
      const findings = await atViewport(
        page,
        mode,
        { width: 1440, height: 900 },
        async () =>
          (await scope.evaluate((root) => {
            const visible = (element: Element) => {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              return (
                style.display !== "none" &&
                style.visibility === "visible" &&
                rect.width > 0 &&
                rect.height > 0
              );
            };
            const navs = [
              ...root.querySelectorAll<HTMLElement>("nav, [role=navigation]"),
            ].filter(
              (nav) =>
                !nav.closest("footer, [role=contentinfo]") &&
                !/breadcrumb|pagination|table of contents|\btoc\b/i.test(
                  nav.getAttribute("aria-label") ?? "",
                ) &&
                nav.querySelectorAll("a[href]").length >= 2,
            );
            const nav = navs[0];
            if (!nav) return null;
            const topLevel = [
              ...nav.querySelectorAll<HTMLAnchorElement>("a[href]"),
            ].filter((anchor) => !anchor.closest("[role=menu], ul ul"));
            // A link parked off-canvas (a drawer translated out of view) is as hidden as display: none.
            const hidden = topLevel.filter((anchor) => {
              if (!visible(anchor)) return true;
              const rect = anchor.getBoundingClientRect();
              return (
                rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0
              );
            });
            // A hamburger is a disclosure button that lives in the nav or controls it, and is not an account,
            // language or search disclosure.
            const named = (toggle: Element) =>
              `${toggle.getAttribute("aria-label") ?? ""} ${toggle.textContent ?? ""} ${toggle.getAttribute("title") ?? ""}`.trim();
            const toggles = [
              ...root.querySelectorAll<HTMLElement>(
                "button[aria-expanded], [role=button][aria-expanded]",
              ),
            ].filter((toggle) => {
              if (toggle.closest("[role=menu], ul ul")) return false;
              if (
                /account|user|profile|language|locale|search|notif|cart|more/i.test(
                  named(toggle),
                )
              )
                return false;
              const id = toggle.getAttribute("aria-controls");
              const target = id ? document.getElementById(id) : null;
              const related =
                nav.contains(toggle) ||
                (!!target &&
                  (nav.contains(target) ||
                    target.contains(nav) ||
                    target === nav));
              if (!related) return false;
              const name = named(toggle);
              return (
                name === "" ||
                /menu|navigation|\bnav\b|hamburger|toggle/i.test(name)
              );
            });
            const shown = toggles.filter(visible);
            if (shown.length === 0) return [];
            // "When the links fit in one row": estimate the row from every primary link's text in the nav's font.
            const style = getComputedStyle(nav);
            const canvas = document.createElement("canvas").getContext("2d");
            let needed = 0;
            if (canvas) {
              canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
              for (const link of topLevel)
                needed +=
                  canvas.measureText((link.textContent ?? "").trim()).width +
                  28;
            }
            const budget = innerWidth - 320;
            if (canvas && needed > budget) return [];
            const toggle = shown[0] as HTMLElement;
            const rect = toggle.getBoundingClientRect();
            return [
              {
                message: `menu toggle is displayed (${Math.round(rect.width)}x${Math.round(rect.height)}px) at ${innerWidth}px wide while ${hidden.length} of ${topLevel.length} primary links are hidden or off-screen; the links need about ${Math.round(needed)}px of a ${budget}px row`,
              },
            ];
          })) as Finding[] | null,
      );
      if (findings === null)
        return {
          status: "not-applicable",
          reason: "No primary navigation landmark with two or more links.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-074",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's header, promo bar and sub-nav are ordinary blocks inside a 150px mock, not position fixed or sticky, and the check measures them against a 375x667 viewport the stage cannot simulate.",
    },
    async run({ page, scope, mode }) {
      const result = await atViewport(
        page,
        mode,
        { width: 375, height: 667 },
        async () =>
          (await scope.evaluate((root) => {
            const height = innerHeight;
            const width = innerWidth;
            const measure = () => {
              const intervals: [number, number][] = [];
              const names: string[] = [];
              for (const element of root.querySelectorAll<HTMLElement>("*")) {
                const style = getComputedStyle(element);
                if (style.position !== "fixed" && style.position !== "sticky")
                  continue;
                if (
                  style.display === "none" ||
                  style.visibility !== "visible" ||
                  Number(style.opacity) === 0 ||
                  style.pointerEvents === "none"
                )
                  continue;
                if (
                  element.closest(
                    "dialog, [role=dialog], [role=alertdialog], [aria-modal=true], [popover], [aria-hidden=true], [inert]",
                  )
                )
                  continue;
                const rect = element.getBoundingClientRect();
                if (rect.width < width * 0.5 || rect.height <= 0) continue;
                if (rect.height >= height * 0.9) continue;
                const topOffset = parseFloat(style.top);
                const bottomOffset = parseFloat(style.bottom);
                const pinnedTop =
                  style.top !== "auto" &&
                  (style.position === "fixed" ||
                    Math.abs(rect.top - topOffset) <= 1);
                const pinnedBottom =
                  style.bottom !== "auto" &&
                  (style.position === "fixed" ||
                    Math.abs(rect.bottom - (height - bottomOffset)) <= 1);
                if (!pinnedTop && !pinnedBottom) continue;
                const from = Math.max(0, rect.top);
                const to = Math.min(height, rect.bottom);
                if (to <= from) continue;
                intervals.push([from, to]);
                names.push(
                  element.tagName.toLowerCase() +
                    (element.id ? `#${element.id}` : ""),
                );
              }
              intervals.sort((a, b) => a[0] - b[0]);
              let total = 0;
              let start = -1;
              let end = -1;
              for (const [from, to] of intervals) {
                if (from > end) {
                  if (end > start) total += end - start;
                  start = from;
                  end = to;
                } else end = Math.max(end, to);
              }
              if (end > start) total += end - start;
              return { total, names };
            };
            // Sticky bars only pin once the page has scrolled, so measure at the top and again scrolled down.
            const startY = scrollY;
            let best = measure();
            const maxScroll =
              document.documentElement.scrollHeight - innerHeight;
            if (maxScroll > 8) {
              scrollTo(0, Math.min(maxScroll, Math.round(height * 0.9)));
              const scrolled = measure();
              if (scrolled.total > best.total) best = scrolled;
            }
            scrollTo(0, startY);
            return { total: best.total, height, names: best.names };
          })) as { total: number; height: number; names: string[] },
      );
      if (result.names.length === 0)
        return {
          status: "not-applicable",
          reason: "No fixed or sticky bar pinned to the top or bottom.",
        };
      const limit = result.height * 0.25;
      return result.total <= limit
        ? { status: "pass" }
        : {
            status: "fail",
            findings: [
              {
                message: `pinned chrome is ${Math.round(result.total)}px of a ${result.height}px viewport (${Math.round((result.total / result.height) * 100)}%), limit ${Math.round(limit)}px (25%)`,
                element: result.names.join(", "),
              },
            ],
          };
    },
  },
  {
    id: "UI-075",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen stacks two plain divs styled as dialogs with no dialog element, role or aria-modal, and nothing to click; the check counts open modals after driving the page's own triggers.",
    },
    async run({ page, scope }) {
      const countModals = (): Promise<number> =>
        page.evaluate(() => {
          const shown = (el: Element) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return (
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              rect.width > 0 &&
              rect.height > 0 &&
              rect.right > 0 &&
              rect.bottom > 0 &&
              rect.left < innerWidth &&
              rect.top < innerHeight &&
              !el.closest("[inert], [aria-hidden=true]")
            );
          };
          return [
            ...document.querySelectorAll(
              "dialog:modal, [role=dialog][aria-modal=true], [role=alertdialog]",
            ),
          ].filter(shown).length;
        });
      const triggerSelector =
        '[aria-haspopup="dialog"], [aria-controls], [commandfor], [data-bs-toggle="modal"], [data-toggle="modal"]';
      const triggers = scope.locator(triggerSelector);
      const total = Math.min(await triggers.count(), 60);
      // Only triggers that open a dialog count as flows; tabs and accordions share aria-controls.
      const openers: number[] = [];
      for (let index = 0; index < total; index += 1) {
        const opens = await triggers
          .nth(index)
          .evaluate((el) => {
            if (el.getAttribute("aria-haspopup") === "dialog") return true;
            const raw =
              el.getAttribute("aria-controls") ??
              el.getAttribute("commandfor") ??
              el.getAttribute("data-bs-target") ??
              el.getAttribute("data-target") ??
              "";
            const id = raw.replace(/^#/, "");
            const target = id ? document.getElementById(id) : null;
            return (
              !!target &&
              target.matches(
                "dialog, [role=dialog], [role=alertdialog], .modal",
              )
            );
          })
          .catch(() => false);
        if (opens) openers.push(index);
      }
      let initial = await countModals();
      const findings: Finding[] = [];
      let sawDialog = false;
      // Many pages open dialogs from plain buttons that carry no aria-haspopup or aria-controls. With no marked
      // trigger, press each plain button that is not a dismiss, destructive or submit control, then follow the
      // flow one level inside whatever dialog opened.
      if (openers.length === 0 && initial === 0) {
        const modalSelector =
          "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";
        const skip =
          /close|cancel|dismiss|back|delete|remove|sign.?out|log.?out|pay|buy|purchase|order|submit|send|confirm|save|subscribe|yes|accept|reject|agree/i
            .source;
        const eligible = (element: Element, pattern: string) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          const form = (element as HTMLButtonElement).form;
          const type = (element as HTMLButtonElement).type;
          const label = `${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""}`;
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            rect.width > 0 &&
            rect.height > 0 &&
            !(element as HTMLButtonElement).disabled &&
            element.getAttribute("aria-disabled") !== "true" &&
            !(form && type === "submit") &&
            !new RegExp(pattern, "i").test(label)
          );
        };
        const plain = scope.locator(
          `:is(button, [role=button]):not(:is(${modalSelector}) *)`,
        );
        const inside = page.locator(
          `:is(${modalSelector}) :is(button, [role=button])`,
        );
        const guesses: number[] = [];
        const plainTotal = Math.min(await plain.count(), 40);
        for (let index = 0; index < plainTotal; index += 1)
          if (
            await plain
              .nth(index)
              .evaluate(eligible, skip)
              .catch(() => false)
          )
            guesses.push(index);
        for (const index of guesses.slice(0, 10)) {
          try {
            await plain.nth(index).click({ timeout: 1000 });
          } catch {
            continue;
          }
          let count = await countModals();
          if (count > 0) {
            sawDialog = true;
            const innerTotal = Math.min(await inside.count(), 8);
            let pressed = 0;
            for (let at = 0; at < innerTotal && pressed < 3; at += 1) {
              const button = inside.nth(at);
              if (!(await button.evaluate(eligible, skip).catch(() => false)))
                continue;
              pressed += 1;
              try {
                await button.click({ timeout: 1000 });
                count = Math.max(count, await countModals());
              } catch {
                // The inner button could not be pressed; the count so far stands.
              }
            }
          }
          if (count > 1)
            findings.push({
              message: `${count} modal dialogs open at once after pressing button ${index + 1}, limit 1`,
            });
          for (let escape = 0; escape < 3; escape += 1)
            await page.keyboard.press("Escape");
        }
      }
      if (openers.length === 0 && initial === 0 && !sawDialog)
        return {
          status: "not-applicable",
          reason: "No dialog on the page and no control that opens one.",
        };
      if (initial > 1)
        findings.push({
          message: `${initial} modal dialogs open at once on load, limit 1`,
        });
      for (const index of openers.slice(0, 8)) {
        const trigger = scope.locator(triggerSelector).nth(index);
        try {
          await trigger.click({ timeout: 1500 });
        } catch {
          continue;
        }
        let count = await countModals();
        // Follow the flow one level: a trigger inside the open dialog that opens another.
        const inner = page.locator(
          `dialog[open] :is(${triggerSelector}), [role=dialog] :is(${triggerSelector})`,
        );
        if ((await inner.count()) > 0) {
          try {
            await inner.first().click({ timeout: 1500 });
            count = Math.max(count, await countModals());
          } catch {
            // The inner trigger was not clickable; the count so far stands.
          }
        }
        if (count > 1)
          findings.push({
            message: `${count} modal dialogs open at once after activating trigger ${index + 1}, limit 1`,
          });
        for (let escape = 0; escape < 3; escape += 1)
          await page.keyboard.press("Escape");
        initial = await countModals();
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-076",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope, mode }) {
      const original = await currentViewport(page);
      await page.setViewportSize({ width: 375, height: 667 });
      try {
        if (mode === "page") {
          await page.context().clearCookies();
          await page
            .evaluate(() => {
              try {
                localStorage.clear();
                sessionStorage.clear();
              } catch {
                // Storage is unavailable here; the banner state is whatever the page chose.
              }
            })
            .catch(() => {});
          await page.reload({ waitUntil: "load" }).catch(() => {});
        }
        const candidates = await scope
          .locator(
            "button, a[role=button], input[type=submit], input[type=button], [type=submit]",
          )
          .filter({
            hasText:
              /check\s?out|place (your )?order|pay\b|buy now|purchase|complete (order|purchase)|continue to (payment|checkout)/i,
          })
          .all();
        let primary: Locator | null = null;
        for (const candidate of candidates)
          if (await candidate.isVisible()) {
            primary = candidate;
            break;
          }
        if (!primary)
          return {
            status: "not-applicable",
            reason:
              "No visible primary checkout, pay or purchase button in scope.",
          };
        await primary.scrollIntoViewIfNeeded();
        const box = await primary.boundingBox();
        if (!box)
          return { status: "not-verified", reason: "The button has no box." };
        const view = await page.evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
        }));
        const points: [string, number, number][] = [
          ["center", box.x + box.width / 2, box.y + box.height / 2],
          ["top-left", box.x + 2, box.y + 2],
          ["top-right", box.x + box.width - 2, box.y + 2],
          ["bottom-left", box.x + 2, box.y + box.height - 2],
          ["bottom-right", box.x + box.width - 2, box.y + box.height - 2],
        ];
        const findings: Finding[] = [];
        for (const [name, x, y] of points) {
          // A point beyond the right or left edge is a horizontal overflow, not a covered button.
          if (x < 0 || x > view.width) continue;
          if (y < 0 || y > view.height) {
            findings.push({
              message: `${name} point (${Math.round(x)}, ${Math.round(y)}) is outside the ${view.width}x${view.height} viewport after scrolling the button into view`,
            });
            continue;
          }
          const result = await primary.evaluate(
            (el, [px, py]) => {
              const hit = document.elementFromPoint(px as number, py as number);
              const name = hit
                ? hit.tagName.toLowerCase() +
                  (typeof hit.className === "string" && hit.className
                    ? `.${hit.className.trim().split(/\s+/).join(".")}`
                    : "")
                : "nothing";
              // A hit on an ancestor of the button is a rounded corner or padding, not something covering it.
              return {
                inside:
                  !!hit && (el === hit || el.contains(hit) || hit.contains(el)),
                hit: name,
              };
            },
            [x, y],
          );
          if (!result.inside)
            findings.push({
              message: `elementFromPoint at the ${name} (${Math.round(x)}, ${Math.round(y)}) returned ${result.hit}, not the button or a descendant`,
            });
        }
        return verdict(findings);
      } finally {
        await page.setViewportSize(original).catch(() => {});
      }
    },
  },
  {
    id: "UI-077",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's tabs are plain spans with no role=tablist, role=tab or aria-selected, so the check has no tablist to find; selection is only a style difference.",
    },
    async run({ page, scope }) {
      const findings = await inScope<Finding[] | null>(
        page,
        scope,
        (
          root: HTMLElement,
          toRgba: (css: string) => { rgb: number[]; alpha: number } | null,
        ) => {
          const tablists = [
            ...root.querySelectorAll<HTMLElement>("[role=tablist]"),
          ].filter((list) => list.getClientRects().length > 0);
          if (tablists.length === 0) return null;
          const luminance = (rgb: number[]) => {
            const [r, g, b] = rgb.map((v) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
          };
          const contrast = (a: number[], b: number[]) => {
            const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
            return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
          };
          const blend = (
            top: { rgb: number[]; alpha: number },
            under: number[],
          ) =>
            top.rgb.map(
              (c, i) => c * top.alpha + (under[i] ?? 255) * (1 - top.alpha),
            );
          const backdrop = (element: Element): number[] => {
            for (
              let node: Element | null = element;
              node;
              node = node.parentElement
            ) {
              const parsed = toRgba(getComputedStyle(node).backgroundColor);
              if (parsed && parsed.alpha > 0.99) return parsed.rgb;
            }
            return [255, 255, 255];
          };
          const firstColor = (value: string) =>
            value.match(
              /(?:rgba?|hsla?|color|oklch|oklab|lab|lch|hwb)\([^)]*\)|#[0-9a-f]{3,8}\b/i,
            )?.[0] ?? null;
          const bar = (tab: Element) => {
            for (const pseudo of ["::after", "::before"]) {
              const style = getComputedStyle(tab, pseudo);
              if (style.content === "none" || style.content === "normal")
                continue;
              const fill = toRgba(style.backgroundColor);
              if (
                fill &&
                fill.alpha > 0 &&
                (parseFloat(style.height) >= 1 || parseFloat(style.width) >= 1)
              )
                return fill;
            }
            return null;
          };
          const out: { message: string }[] = [];
          for (const [index, list] of tablists.entries()) {
            const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
            const selected = tabs.filter(
              (tab) => tab.getAttribute("aria-selected") === "true",
            );
            const label = `tablist ${index + 1}`;
            if (selected.length !== 1) {
              out.push({
                message: `${label}: ${selected.length} tabs have aria-selected="true", expected exactly 1`,
              });
              continue;
            }
            const tab = selected[0] as HTMLElement;
            const properties = [
              "fontWeight",
              "borderBottomWidth",
              "textDecorationLine",
            ] as const;
            const others = tabs.filter((candidate) => candidate !== tab);
            const selectedStyle = getComputedStyle(tab);
            const selectedBar = bar(tab);
            // The catalog names three properties; a bar or shadow only the selected tab has is also a cue that is
            // not color alone, so it counts as a difference too.
            const differs =
              properties.some((property) =>
                others.some(
                  (other) =>
                    getComputedStyle(other)[property] !==
                    selectedStyle[property],
                ),
              ) ||
              (!!selectedBar && others.some((other) => !bar(other))) ||
              (selectedStyle.boxShadow !== "none" &&
                others.some(
                  (other) =>
                    getComputedStyle(other).boxShadow !==
                    selectedStyle.boxShadow,
                ));
            if (others.length > 0 && !differs)
              out.push({
                message: `${label}: the selected tab matches the others in font-weight, border-bottom-width, text-decoration-line, pseudo-element bar and box-shadow`,
              });
            const tabSurface = backdrop(tab);
            let indicator: { rgb: number[]; alpha: number } | null = null;
            let surface = tabSurface;
            if (
              parseFloat(selectedStyle.borderBottomWidth) > 0 &&
              selectedStyle.borderBottomStyle !== "none"
            )
              indicator = toRgba(selectedStyle.borderBottomColor);
            if (
              !indicator &&
              selectedStyle.textDecorationLine.includes("underline")
            )
              indicator = toRgba(selectedStyle.textDecorationColor);
            if (!indicator && selectedBar) indicator = selectedBar;
            if (!indicator && selectedStyle.boxShadow !== "none") {
              const color = firstColor(selectedStyle.boxShadow);
              indicator = color ? toRgba(color) : null;
            }
            if (!indicator || indicator.alpha === 0) {
              const fill = toRgba(selectedStyle.backgroundColor);
              if (fill && fill.alpha > 0) {
                indicator = fill;
                surface = backdrop(list);
              } else indicator = null;
            }
            if (!indicator) {
              out.push({
                message: `${label}: the selected tab has no border, underline, bar, shadow or fill indicator`,
              });
              continue;
            }
            const ratio = contrast(blend(indicator, surface), surface);
            if (ratio < 3)
              out.push({
                message: `${label}: indicator contrast ${ratio.toFixed(2)}:1 against its background, minimum 3:1`,
              });
          }
          return out;
        },
        (css: string): { rgb: number[]; alpha: number } | null => {
          const context = document
            .createElement("canvas")
            .getContext("2d", { willReadFrequently: true });
          if (!context) return null;
          context.canvas.width = context.canvas.height = 1;
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = css;
          context.fillRect(0, 0, 1, 1);
          const data = context.getImageData(0, 0, 1, 1).data;
          return {
            rgb: [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0],
            alpha: (data[3] ?? 0) / 255,
          };
        },
      );
      if (findings === null)
        return {
          status: "not-applicable",
          reason: "No visible [role=tablist] in scope.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-078",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen draws a spinner and a footer line as static markup: nothing loads on scroll, so there is no content request to watch and no footer to be pushed away.",
    },
    async run({ page, scope }) {
      const footerLink = scope
        .locator("footer a[href], [role=contentinfo] a[href]")
        .first();
      if ((await footerLink.count()) === 0)
        return { status: "not-applicable", reason: "No footer link in scope." };
      let requests = 0;
      const onRequest = (request: { resourceType(): string }) => {
        // Beacons and images are not content; a fetch or XHR on reaching the bottom is the infinite-scroll signal.
        if (["fetch", "xhr"].includes(request.resourceType())) requests += 1;
      };
      page.on("request", onRequest);
      let inflight = 0;
      const onStart = () => {
        inflight += 1;
      };
      const onEnd = () => {
        inflight = Math.max(0, inflight - 1);
      };
      page.on("request", onStart);
      page.on("requestfinished", onEnd);
      page.on("requestfailed", onEnd);
      /** The page's requests have finished and its DOM has stopped changing: what network idle stands for, without its fixed 500 ms. */
      const idle = async (milliseconds: number) => {
        for (let waited = 0; waited < milliseconds; waited += 100) {
          await quiet(page, 300, 100);
          if (inflight === 0) return;
        }
      };
      try {
        const scrollToBottom = () =>
          page.evaluate(() =>
            window.scrollTo(0, document.documentElement.scrollHeight),
          );
        // The page's own timers run on a clock the probe can advance, so the 1000 ms window costs no real second. The
        // clock is installed before a reload, so a timer the page sets while loading (a late ad slot, a deferred
        // module) is on the clock too and cannot slip past the window.
        const clocked = await page.clock
          .install()
          .then(() => true)
          .catch(() => false);
        if (clocked) await page.reload({ waitUntil: "load" });
        await scrollToBottom();
        // Network idle stands for 500 ms with nothing in flight: run the page's timers through those 500 ms first.
        if (clocked) await page.clock.runFor(500).catch(() => undefined);
        await idle(2500);
        const read = () =>
          footerLink.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return {
              top: rect.top,
              bottom: rect.bottom,
              viewport: innerHeight,
              pageHeight: document.documentElement.scrollHeight,
            };
          });
        const first = await read();
        requests = 0;
        if (clocked) {
          // Let the page's timers run through the whole window, then let whatever they started finish.
          await page.clock.runFor(1000);
          await idle(1000);
        } else await page.waitForTimeout(1000);
        const second = await read();
        const findings: Finding[] = [];
        if (second.bottom > second.viewport + 1)
          findings.push({
            message: `footer link bottom ${Math.round(second.bottom)} > viewport height ${second.viewport} after scrolling to the end`,
          });
        if (Math.abs(second.top - first.top) > 1)
          findings.push({
            message: `footer link moved ${Math.round(second.top - first.top)}px in 1000ms (top ${Math.round(first.top)} to ${Math.round(second.top)}), limit 1px`,
          });
        if (second.pageHeight > first.pageHeight + 1 || requests > 0)
          findings.push({
            message: `${requests} new fetch or XHR request(s) and page height ${first.pageHeight} to ${second.pageHeight} within 1000ms of reaching the bottom, limit 0 requests and no growth`,
          });
        try {
          await footerLink.click({ timeout: 5000, trial: true });
        } catch (error) {
          findings.push({
            message: `footer link is not clickable within 5000ms: ${String(error).split("\n")[0]}`,
          });
        }
        return verdict(findings);
      } finally {
        page.off("request", onRequest);
        page.off("request", onStart);
        page.off("requestfinished", onEnd);
        page.off("requestfailed", onEnd);
      }
    },
  },
  {
    id: "UI-079",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's menu is always-open static markup (a span list inside a positioned div, with no role=menu, aria-haspopup or trigger), so there is no open action to drive before sampling points.",
    },
    async run({ page, scope }) {
      const triggerSelector =
        '[aria-haspopup]:not([aria-haspopup="false"]):not([aria-haspopup="dialog"]), [aria-expanded][aria-controls]';
      const total = await scope.locator(triggerSelector).count();
      const findings: Finding[] = [];
      let tested = 0;
      for (let index = 0; index < Math.min(total, 6); index += 1) {
        const trigger = scope.locator(triggerSelector).nth(index);
        const menuHandle = await trigger.evaluateHandle((el) => {
          const id = el.getAttribute("aria-controls");
          return (
            (id ? document.getElementById(id) : null) ??
            el.parentElement?.querySelector<HTMLElement>(
              "[role=menu], [role=listbox], [popover]",
            ) ??
            null
          );
        });
        try {
          await trigger.click({ timeout: 1500 });
        } catch {
          continue;
        }
        const element = menuHandle.asElement();
        if (element) {
          // Chromium hit-tests rounded corners, so the 2px corner inset the catalog names would land outside any
          // menu with a border radius. The inset grows by 30% of the radius, which is where a corner curve
          // starts to cover the point.
          const outcome = await element.evaluate(
            (menu, label) => {
              const rect = menu.getBoundingClientRect();
              const style = getComputedStyle(menu);
              if (
                rect.width === 0 ||
                rect.height === 0 ||
                style.visibility === "hidden" ||
                style.display === "none"
              )
                return null;
              const radius = Math.max(
                ...[
                  "borderTopLeftRadius",
                  "borderTopRightRadius",
                  "borderBottomLeftRadius",
                  "borderBottomRightRadius",
                ].map((property) => {
                  const raw = style[property as "borderTopLeftRadius"];
                  return raw.endsWith("%")
                    ? (parseFloat(raw) / 100) *
                        Math.min(rect.width, rect.height)
                    : parseFloat(raw) || 0;
                }),
              );
              const inset = Math.min(
                2 + radius * 0.3,
                Math.min(rect.width, rect.height) / 2 - 1,
              );
              const points: [number, number][] = [
                [rect.left + rect.width / 2, rect.top + rect.height / 2],
                [rect.left + inset, rect.top + inset],
                [rect.right - inset, rect.top + inset],
                [rect.left + inset, rect.bottom - inset],
                [rect.right - inset, rect.bottom - inset],
              ];
              const misses: string[] = [];
              for (const [x, y] of points) {
                if (x < 0 || y < 0 || x > innerWidth || y > innerHeight)
                  continue;
                const hit = document.elementFromPoint(x, y);
                if (!hit || !menu.contains(hit))
                  misses.push(
                    `${label}: elementFromPoint at (${Math.round(x)}, ${Math.round(y)}) returned ${hit ? hit.tagName.toLowerCase() : "nothing"}, which is outside the menu (corner inset ${inset.toFixed(1)}px for a ${Math.round(radius)}px radius)`,
                  );
              }
              return misses;
            },
            `menu ${index + 1}`,
          );
          if (outcome) {
            tested += 1;
            for (const message of outcome) findings.push({ message });
          }
        }
        await page.keyboard.press("Escape");
      }
      if (tested === 0)
        return {
          status: "not-applicable",
          reason: "No menu trigger in scope opened a visible menu.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-080",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const controlSelector = "a[href], button, [role=link], [role=button]";
        const texts = (el: Element) => [
          el.getAttribute("aria-label") ?? "",
          (el.textContent ?? "").replace(/\s+/g, " ").trim(),
        ];
        // Whole-label matches: "Preview" or "Next step" are not pager controls.
        const previousWord =
          /^[\s‹«←<]*(previous|prev|older|newer)\b(\s+(page|results|posts|entries))?[\s›»→>]*$/i;
        const nextWord =
          /^[\s‹«←<]*(next|older|newer)\b(\s+(page|results|posts|entries))?[\s›»→>]*$/i;
        const controls = [
          ...root.querySelectorAll<HTMLElement>(controlSelector),
        ];
        const isPrev = (el: HTMLElement) =>
          el.getAttribute("rel") === "prev" ||
          texts(el).some(
            (t) => previousWord.test(t) || /^\s*[‹«←]\s*$/.test(t),
          );
        const isNext = (el: HTMLElement) =>
          el.getAttribute("rel") === "next" ||
          texts(el).some((t) => nextWord.test(t) || /^\s*[›»→]\s*$/.test(t));
        const notPager = (el: Element) =>
          !!el.closest(
            '[aria-roledescription*="carousel" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="slick" i], [class*="stepper" i], [class*="wizard" i], [class*="lightbox" i], [role=dialog], [role=tablist]',
          );
        const prev = controls.find((el) => isPrev(el) && !notPager(el));
        const next = controls.find(
          (el) => el !== prev && isNext(el) && !notPager(el),
        );
        const named = [
          ...root.querySelectorAll<HTMLElement>(
            '[aria-label*="pagination" i], nav[aria-label*="page" i], [class*="pagination" i]',
          ),
        ].find(
          (el) =>
            !/breadcrumb|table of contents/i.test(
              el.getAttribute("aria-label") ?? "",
            ) && el.querySelectorAll(controlSelector).length > 0,
        );
        let region: HTMLElement | null = named ?? null;
        if (!region && prev && next) {
          let node: HTMLElement | null = prev;
          while (node && !node.contains(next)) node = node.parentElement;
          if (node && node.querySelectorAll(controlSelector).length <= 20)
            region = node;
        }
        if (!region) return null;
        const containers = new Set<HTMLElement>();
        containers.add(region.parentElement ?? region);
        const section = region.closest<HTMLElement>(
          "section, article, main, [role=main], form, [role=region]",
        );
        if (section) containers.add(section);
        const rangeText = /\d[\d,.]*\s*(–|-|to)\s*\d[\d,.]*\s*of\s*\d[\d,.]*/i;
        const out: { message: string }[] = [];
        if (![...containers].some((el) => rangeText.test(el.innerText)))
          out.push({
            message:
              'no "<first> to <last> of <total>" range text near the pagination controls',
          });
        const pageNumber = (el: HTMLElement): number => {
          const fromText = (el.textContent ?? "").trim();
          if (/^\d+$/.test(fromText)) return Number(fromText);
          const labelled = (el.getAttribute("aria-label") ?? "").match(
            /^(?:go to )?page\s*(\d+)$/i,
          );
          return labelled ? Number(labelled[1]) : NaN;
        };
        const pages = [...region.querySelectorAll<HTMLElement>(controlSelector)]
          .map((el) => ({ el, n: pageNumber(el) }))
          .filter((entry) => !Number.isNaN(entry.n));
        const current = region.querySelector<HTMLElement>(
          '[aria-current="page"]',
        );
        const currentNumber = current ? pageNumber(current) : NaN;
        if (!current || Number.isNaN(currentNumber)) {
          out.push({
            message:
              'no numbered control with aria-current="page" marks the current page',
          });
        } else {
          const highest = Math.max(
            ...pages.map((entry) => entry.n),
            currentNumber,
          );
          const want: number[] = [];
          if (currentNumber > 1) want.push(currentNumber - 1);
          if (currentNumber < highest) want.push(currentNumber + 1);
          for (const n of want)
            if (!pages.some((entry) => entry.n === n))
              out.push({ message: `no control for the adjacent page ${n}` });
        }
        return out;
      });
      if (outcome === null)
        return {
          status: "not-applicable",
          reason: "No pagination region (named, or a Previous and Next pair).",
        };
      return verdict(outcome as Finding[]);
    },
  },
  {
    id: "UI-164",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is one static screen: nav items are unlinked spans, so there are no routes to visit, no client-side navigation and no Back to test, and the heading and the highlight can only be compared by eye.",
    },
    async run({ page, scope }) {
      const targets = await inScope<string[] | null>(
        page,
        scope,
        listNavTargets,
        pickNav,
      );
      if (!targets || targets.length < 2)
        return {
          status: "not-applicable",
          reason: "No primary navigation with two or more same-tab links.",
        };
      const origin = page.url();
      const findings: Finding[] = [];
      let checked = 0;
      // The route's section is the nav link whose path is the route or its longest path prefix; a route under no
      // nav link has no expected section, so only a second highlight is wrong there.
      const check = async (via: string) => {
        const result = await inspectPage(page);
        if (!result) return;
        const expected = expectedSection(result.navPaths, result.pathname);
        const route = normalizePath(result.pathname);
        if (expected === null) {
          if (result.count > 1)
            findings.push({
              message: `${via} ${route}: ${result.count} nav items carry aria-current="page", expected at most 1`,
            });
          return;
        }
        checked += 1;
        if (result.count !== 1)
          findings.push({
            message: `${via} ${route}: ${result.count} nav items carry aria-current="page", expected 1`,
          });
        else if (
          result.currentPath === null ||
          normalizePath(result.currentPath) !== expected
        )
          findings.push({
            message: `${via} ${route}: aria-current marks ${result.currentPath ?? "a non-link"}, expected the ${expected} section`,
          });
      };
      const sections = cap(targets, 3);
      const nested: string[] = [];
      try {
        for (const href of sections) {
          if (!(await visit(page, href))) continue;
          await check("deep link");
          const under = await page
            .evaluate(
              `(${nestedRoutes.toString()})(document.body, ${pickNav.toString()}, ${JSON.stringify(normalizePath(new URL(href).pathname))})`,
            )
            .catch(() => [] as string[]);
          for (const route of (under as string[]).slice(0, 1))
            if (nested.length < 3) nested.push(route);
        }
        for (const route of nested) {
          if (!(await visit(page, route))) continue;
          await check("nested route");
        }
        // Client-side navigation: click the nav from the first page and check each landing, then go Back.
        if (await visit(page, origin)) {
          let clicked = 0;
          for (const href of targets.slice(1, 3)) {
            const before = page.url();
            const tagged = await page
              .evaluate(
                `((root, pick, wanted) => {
                  const nav = pick(root);
                  const anchor = [...(nav?.querySelectorAll("a[href]") ?? [])].find(
                    (a) => a.href.split("#")[0] === wanted,
                  );
                  if (!anchor) return false;
                  anchor.setAttribute("data-loupe-click", "");
                  return true;
                })(document.body, ${pickNav.toString()}, ${JSON.stringify(href)})`,
              )
              .catch(() => false);
            if (!tagged) continue;
            try {
              await page
                .locator("[data-loupe-click]")
                .first()
                .click({ timeout: 1500 });
              await page
                .waitForURL((url) => url.href !== before, { timeout: 3000 })
                .catch(() => {});
              await page
                .waitForLoadState("domcontentloaded", { timeout: 3000 })
                .catch(() => {});
              await nextFrame(page);
              if (page.url() === before) continue;
              clicked += 1;
              await check("client-side navigation to");
            } catch {
              // The link could not be clicked; deep links already covered it.
            } finally {
              await page
                .evaluate(() =>
                  document
                    .querySelector("[data-loupe-click]")
                    ?.removeAttribute("data-loupe-click"),
                )
                .catch(() => {});
            }
          }
          if (clicked > 0) {
            await page
              .goBack({ waitUntil: "domcontentloaded", timeout: 5000 })
              .catch(() => {});
            await nextFrame(page);
            await check("after Back to");
          }
        }
      } finally {
        await visit(page, origin);
      }
      if (findings.length === 0 && checked === 0)
        return {
          status: "not-verified",
          reason:
            "No visited route sat under a nav link, so there was no expected section to compare with.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-165",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's breadcrumb is spans separated by slashes with no nav landmark, anchors or hrefs, and the check compares it with the route's ancestor list, which a static stage does not have.",
    },
    async run({ page, scope }) {
      const crumb = (await scope.evaluate((root) => {
        const nav = root.querySelector<HTMLElement>(
          '[aria-label*="breadcrumb" i], [class*="breadcrumb" i]',
        );
        if (!nav) return null;
        const links = [...nav.querySelectorAll<HTMLAnchorElement>("a[href]")];
        const last = (nav.querySelector("ol, ul") ?? nav)
          .lastElementChild as HTMLElement | null;
        const lastCurrent = nav.querySelector<HTMLElement>(
          '[aria-current="page"]',
        );
        return {
          linkPaths: links.flatMap((a) => {
            try {
              const url = new URL(a.href);
              return url.origin === location.origin ? [url.pathname] : [];
            } catch {
              return [];
            }
          }),
          lastHasLink:
            !!lastCurrent?.closest("a[href]") ||
            !!lastCurrent?.querySelector("a[href]"),
          hasCurrent: !!lastCurrent,
          lastIsLastChild:
            !!last &&
            !!lastCurrent &&
            (last === lastCurrent || last.contains(lastCurrent)),
        };
      })) as {
        linkPaths: string[];
        lastHasLink: boolean;
        hasCurrent: boolean;
        lastIsLastChild: boolean;
      } | null;
      if (!crumb)
        return { status: "not-applicable", reason: "No breadcrumb in scope." };
      const findings: Finding[] = [];
      if (!crumb.hasCurrent)
        findings.push({
          message: 'the last breadcrumb item has no aria-current="page"',
        });
      else {
        if (!crumb.lastIsLastChild)
          findings.push({
            message: 'aria-current="page" is not on the last breadcrumb item',
          });
        if (crumb.lastHasLink)
          findings.push({
            message:
              "the current page item is still a link, expected plain text",
          });
      }
      // No route table is available, so a skipped level is only knowable where the crumbs nest by path: a crumb
      // whose path is a prefix of the next one (or of the current URL) must be exactly one segment above it.
      const route = normalizePath(new URL(page.url()).pathname);
      const segmentCount = (path: string) =>
        path === "/" ? 0 : path.split("/").filter(Boolean).length;
      const chain = [...crumb.linkPaths.map(normalizePath), route];
      let nested = false;
      for (let index = 1; index < chain.length; index += 1) {
        const above = chain[index - 1] as string;
        const below = chain[index] as string;
        const related =
          below !== above && (above === "/" || below.startsWith(`${above}/`));
        if (!related) continue;
        nested = true;
        const gap = segmentCount(below) - segmentCount(above);
        if (gap >= 2)
          findings.push({
            message: `breadcrumb goes from ${above} to ${below}, skipping ${gap - 1} level(s) in between`,
          });
      }
      if (findings.length === 0 && !nested && segmentCount(route) >= 2)
        return {
          status: "not-verified",
          reason:
            "The breadcrumb links do not nest under the current URL path, and there is no route table to say which ancestors the page should list.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-167",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's links are spans styled as links, with no a[target=_blank] to query; the new-tab warning exists only as a pictured screen-reader transcript.",
    },
    async run({ scope }) {
      const findings = (await scope.evaluate((root) => {
        const links = [
          ...root.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'),
        ];
        if (links.length === 0) return null;
        const out: { message: string; element: string }[] = [];
        for (const link of links) {
          const labelledBy = (link.getAttribute("aria-labelledby") ?? "")
            .split(" ")
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ");
          const text = [
            link.textContent ?? "",
            link.getAttribute("aria-label") ?? "",
            link.getAttribute("title") ?? "",
            labelledBy,
            ...[...link.querySelectorAll("img[alt]")].map(
              (img) => img.getAttribute("alt") ?? "",
            ),
            ...[...link.querySelectorAll("svg title")].map(
              (title) => title.textContent ?? "",
            ),
          ].join(" ");
          if (!/new (tab|window)|opens in/i.test(text))
            out.push({
              message: `accessible text "${text.replace(/\s+/g, " ").trim().slice(0, 60)}" has no new-tab cue (new tab, new window, opens in)`,
              element: `a[href="${link.getAttribute("href") ?? ""}"]`,
            });
        }
        return out;
      })) as Finding[] | null;
      if (findings === null)
        return {
          status: "not-applicable",
          reason: 'No a[target="_blank"] in scope.',
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-168",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen has no in-page anchor links to click and no scrolling document: the header is an absolutely positioned bar in a mock and the outline marks the target instead of a scroll landing.",
    },
    async run({ page, scope }) {
      const links = scope.locator('a[href^="#"]:not([href="#"])');
      const total = await links.count();
      const header = await page.evaluate(() => {
        for (const element of document.querySelectorAll<HTMLElement>(
          "body *",
        )) {
          const style = getComputedStyle(element);
          if (style.position !== "fixed" && style.position !== "sticky")
            continue;
          if (style.top === "auto") continue;
          const rect = element.getBoundingClientRect();
          if (
            rect.width >= innerWidth * 0.5 &&
            rect.height > 0 &&
            rect.height < innerHeight * 0.5 &&
            style.visibility === "visible" &&
            style.display !== "none"
          )
            return true;
        }
        return false;
      });
      if (total === 0 || !header)
        return {
          status: "not-applicable",
          reason:
            total === 0
              ? "No in-page jump links in scope."
              : "No sticky or fixed header pinned to the top.",
        };
      const findings: Finding[] = [];
      for (let index = 0; index < Math.min(total, 6); index += 1) {
        const link = scope.locator('a[href^="#"]:not([href="#"])').nth(index);
        const id = decodeURIComponent(
          (await link.getAttribute("href")) ?? "",
        ).slice(1);
        const exists = await page.evaluate(
          (target) =>
            !!document.getElementById(target) ||
            !!document.getElementsByName(target)[0],
          id,
        );
        if (!exists) continue;
        await link.click({ timeout: 1500 }).catch(() => {});
        let last = -1;
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await page.waitForTimeout(120);
          const position = await page.evaluate(() => scrollY);
          if (position === last) break;
          last = position;
        }
        const measure = await page.evaluate((target) => {
          const element =
            document.getElementById(target) ??
            document.getElementsByName(target)[0];
          let bottom = 0;
          for (const candidate of document.querySelectorAll<HTMLElement>(
            "body *",
          )) {
            const style = getComputedStyle(candidate);
            if (
              (style.position !== "fixed" && style.position !== "sticky") ||
              style.top === "auto"
            )
              continue;
            const rect = candidate.getBoundingClientRect();
            if (
              rect.width >= innerWidth * 0.5 &&
              rect.height > 0 &&
              rect.height < innerHeight * 0.5 &&
              style.visibility === "visible" &&
              style.display !== "none" &&
              rect.top <= 1
            )
              bottom = Math.max(bottom, rect.bottom);
          }
          return { top: element?.getBoundingClientRect().top ?? 0, bottom };
        }, id);
        if (measure.top < measure.bottom - 0.5)
          findings.push({
            message: `#${id} lands at top ${Math.round(measure.top)}px, under the sticky header whose bottom is ${Math.round(measure.bottom)}px`,
          });
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-285",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate(async (root) => {
          const name = (element: Element) =>
            `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
          const controls =
            "button, a[href], input:not([type='hidden']), select, textarea, [role='button']";
          const media = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "PICTURE", "INPUT", "TEXTAREA", "SELECT", "BUTTON"]);
          const shown = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return (
              element.checkVisibility({ visibilityProperty: true }) &&
              rect.width > 0 &&
              rect.height > 0
            );
          };
          const scrollersOf = (bar: Element): { regions: Element[]; frame: Element } => {
            // A sticky bar sticks inside its nearest scrolling ancestor, which is the frame it docks to.
            let stuckTo: Element | null = null;
            if (getComputedStyle(bar).position === "sticky") {
              for (
                let node = bar.parentElement;
                node && node !== document.documentElement && node !== document.body && !stuckTo;
                node = node.parentElement
              )
                if (/auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) stuckTo = node;
            }
            // A fixed bar overlays the viewport, so what it covers may sit in the document or in any scrolling region.
            // Every region is taken to its end, outer before inner, so a region that only reaches the bar once its
            // ancestor has moved is still measured at its own end.
            const regions: Element[] = [document.scrollingElement ?? document.documentElement];
            // A scope that sits inside a scrolling container scrolls with it, so its ancestors count too.
            const ancestors: Element[] = [];
            for (let up = root.parentElement; up; up = up.parentElement) ancestors.push(up);
            for (const element of [...ancestors.reverse(), root, ...root.querySelectorAll("*")])
              if (
                !bar.contains(element) &&
                /auto|scroll|overlay/.test(getComputedStyle(element).overflowY) &&
                element.scrollHeight > element.clientHeight + 1 &&
                !regions.includes(element)
              )
                regions.push(element);
            return { regions, frame: stuckTo ?? regions[0]! };
          };
          const bars = [...root.querySelectorAll("*")].filter((element) => {
            const style = getComputedStyle(element);
            return (
              (style.position === "fixed" || style.position === "sticky") &&
              style.bottom !== "auto" &&
              shown(element) &&
              element.querySelector(controls) !== null
            );
          });
          const findings: { message: string; element: string }[] = [];
          let measured = 0;
          for (const bar of bars) {
            const { regions: scrollers, frame: scroller } = scrollersOf(bar);
            const frame =
              scroller === document.scrollingElement || scroller === document.documentElement || getComputedStyle(bar).position === "fixed"
                ? { width: window.innerWidth, height: window.innerHeight }
                : { width: scroller.clientWidth, height: scroller.clientHeight };
            const barRect = bar.getBoundingClientRect();
            // A floating button or a side panel is not a bar across the bottom.
            if (barRect.width < frame.width * 0.5 || barRect.height > frame.height * 0.5) continue;
            // A header that happens to set `bottom` is docked to the top, not the bottom, of its frame.
            const frameTop =
              scroller === document.scrollingElement || scroller === document.documentElement || getComputedStyle(bar).position === "fixed"
                ? 0
                : scroller.getBoundingClientRect().top;
            const dockedLow = () => bar.getBoundingClientRect().top + bar.getBoundingClientRect().height / 2 - frameTop >= frame.height / 2;
            if (!dockedLow()) continue;
            measured++;
            let stillLow = true;
            const saved = scrollers.map((each) => each.scrollTop);
            // An instant jump, so a scroller with `scroll-behavior: smooth` is at the end before measuring.
            const jump = (each: Element, top: number) => each.scrollTo({ top, behavior: "instant" });
            let covered: { element: Element; overlap: number } | null = null;
            // Hit testing follows paint order only when every box can be hit, so pointer-events is lifted while measuring.
            const lift = document.createElement("style");
            lift.textContent = "*{pointer-events:auto !important}";
            document.head.append(lift);
            try {
              for (const each of scrollers) jump(each, each.scrollHeight);
              // A list that mounts its rows in a scroll handler has only the final rows after the next frames.
              await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              const dock = bar.getBoundingClientRect();
              // A header can start low and stick to the top once the content has scrolled, so docking is judged here too.
              stillLow = dockedLow();
              for (const element of stillLow ? root.querySelectorAll("*") : []) {
                if (bar.contains(element) || element.contains(bar)) continue;
                const style = getComputedStyle(element);
                // A fixed element does not scroll with the content, so it is not content the bar could strand.
                // Absolute and sticky content scrolls with its region, so it is judged by what is painted on top below.
                if (style.position === "fixed") continue;
                let pinned = false;
                for (let up = element.parentElement; up && up !== root.parentElement && !pinned; up = up.parentElement)
                  if (getComputedStyle(up).position === "fixed" && !scrollers.some((region) => region === up || up.contains(region)))
                    pinned = true;
                if (pinned) continue;
                // A display:contents wrapper has no box, but its text renders where its parent's does.
                if (getComputedStyle(element).display === "contents" ? !element.parentElement || !shown(element.parentElement) || getComputedStyle(element).visibility !== "visible" : !shown(element)) continue;
                // Text is measured by where each rendered fragment is, so padding that reserves room for the bar is not
                // content and two fragments are never tested as one box.
                type Box = { left: number; right: number; top: number; bottom: number };
                const parts: Box[] = [];
                if (media.has(element.tagName.toUpperCase())) parts.push(element.getBoundingClientRect());
                else
                  for (const node of element.childNodes) {
                    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    for (const part of range.getClientRects())
                      if (part.width > 0 && part.height > 0) parts.push(part);
                  }
                for (const part of parts) {
                  let rect: Box | null = {
                    left: part.left,
                    right: part.right,
                    top: part.top,
                    bottom: part.bottom,
                  };
                  // Content the element or an ancestor clips is not on screen, so only the part inside every clipping box counts.
                  // Clipping ancestors outside the scope hide content too, so the walk runs to the top of the document.
                  for (let ancestor: Element | null = element; rect && ancestor; ancestor = ancestor.parentElement) {
                    const style = getComputedStyle(ancestor);
                    const clipsX = style.overflowX !== "visible";
                    const clipsY = style.overflowY !== "visible";
                    if (!clipsX && !clipsY) continue;
                    // Only an axis that clips cuts the content on that axis.
                    const box = ancestor.getBoundingClientRect();
                    rect = {
                      left: clipsX ? Math.max(rect.left, box.left) : rect.left,
                      right: clipsX ? Math.min(rect.right, box.right) : rect.right,
                      top: clipsY ? Math.max(rect.top, box.top) : rect.top,
                      bottom: clipsY ? Math.min(rect.bottom, box.bottom) : rect.bottom,
                    };
                    if (rect.right <= rect.left || rect.bottom <= rect.top) rect = null;
                  }
                  if (!rect) continue;
                  const sideways = Math.min(rect.right, dock.right) - Math.max(rect.left, dock.left);
                  const overlap = Math.min(rect.bottom, dock.bottom) - Math.max(rect.top, dock.top);
                  // Only content that runs under the bar, not content that is wholly above it.
                  if (sideways > 0 && overlap > 1 && rect.bottom > dock.top + 1) {
                    // Only what the bar is actually painted over is hidden: something above it (a toast, a menu) is not.
                    const x = Math.max(rect.left, dock.left) + sideways / 2;
                    const y = Math.max(rect.top, dock.top) + overlap / 2;
                    const top = document.elementFromPoint(x, y);
                    if (top && !bar.contains(top)) continue;
                    if (!covered || overlap > covered.overlap) covered = { element, overlap };
                  }
                }
              }
            } finally {
              lift.remove();
              scrollers.forEach((each, index) => jump(each, saved[index]!));
            }
            if (!stillLow) measured--;
            if (covered) {
              findings.push({
                message: `at the end of the scroll the bar covers ${covered.overlap.toFixed(0)}px of ${name(covered.element)}; limit: content ends at or above the bar's top edge, within 1px`,
                element: name(bar),
              });
            }
          }
          return { measured, findings };
      });
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason: "No fixed or sticky bar with controls is docked to the bottom.",
        };
      return verdict(outcome.findings);
    },
  },
];
