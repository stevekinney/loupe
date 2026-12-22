import type { Locator, Page } from "playwright";
import type { Finding, Probe } from "../types";

const SEARCH_BOX =
  'input[type="search"], [role="searchbox"], [role="search"] input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), input[name="q" i], input[name="query" i], input[name="search" i], input[placeholder*="search" i], input[aria-label*="search" i]';

const ITEM_SELECTOR =
  '[role="listitem"], [role="row"], [role="article"], article, li, tbody tr';
/** Containers whose list items are navigation, filters or menu choices, never search results. */
const CHROME_ANCESTORS =
  'nav, header, footer, aside, fieldset, [role="search"], [role="navigation"], [role="menu"], [role="menubar"], [role="listbox"], [role="tablist"], [role="toolbar"], [role="group"], [role="radiogroup"], [role="tree"], [role="complementary"]';

/** A URL or query string with percent escapes undone and plus signs read as spaces. */
function decodeQuery(text: string): string {
  const spaced = text.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

async function searchBox(scope: Locator): Promise<Locator | null> {
  const candidates = scope.locator(SEARCH_BOX);
  const count = await candidates.count();
  for (let index = 0; index < count; index++) {
    const candidate = candidates.nth(index);
    if (await candidate.isVisible()) return candidate;
  }
  return null;
}

/**
 * Finds the page's result list and tags its items with `data-loupe-result`, replacing earlier tags.
 * Candidates are visible list items, rows and articles outside navigation, filters and menus; a nested
 * candidate yields to the item that contains it. Candidates are grouped by their parent, and the group
 * is chosen by the number of items that contain one of `words` (so a gallery beside the results is not
 * mistaken for them), falling back to the largest group. Returns the number of items tagged.
 */
async function tagResults(
  scope: Locator,
  words: string[] = [],
): Promise<number> {
  return scope.evaluate(
    (root, args) => {
      for (const old of root.querySelectorAll("[data-loupe-result]"))
        old.removeAttribute("data-loupe-result");
      // A search can target a set of links or buttons in a navigation region.
      // Article instructions nearby are not results, even if their list is longer.
      const search = [...root.querySelectorAll<HTMLElement>(args.search)]
        .find((box) => box.checkVisibility({ visibilityProperty: true }));
      const id = search?.getAttribute("aria-controls");
      const linked = id && document.getElementById(id);
      if (linked && root.contains(linked) && !linked.matches('[role="listbox"], [role="menu"]')) {
        const rows = [...linked.children].filter((item) =>
          item.matches(args.items + ', button, a[href], [role="button"], [role="link"]') &&
          item.checkVisibility({ visibilityProperty: true }) && item.getClientRects().length > 0,
        );
        if (rows.length || linked.hasAttribute("data-loupe-results-parent")) {
          linked.setAttribute("data-loupe-results-parent", "");
          for (const row of rows) row.setAttribute("data-loupe-result", "");
          return rows.length;
        }
      }
      const candidates = [
        ...root.querySelectorAll<HTMLElement>(args.items),
      ].filter((element) => {
        const box = element.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          !element.closest(args.chrome) &&
          !element.querySelector("li, tr") &&
          (element.innerText ?? "").trim().length >= 3
        );
      });
      const set = new Set(candidates);
      const outermost = candidates.filter((element) => {
        for (
          let parent = element.parentElement;
          parent && parent !== root.parentElement;
          parent = parent.parentElement
        )
          if (set.has(parent)) return false;
        return true;
      });
      const groups = new Map<Element, HTMLElement[]>();
      for (const element of outermost) {
        const key = element.parentElement ?? root;
        groups.set(key, [...(groups.get(key) ?? []), element]);
      }
      // A control marked data-loupe-near (the "Load more" button) says which list is meant: the one
      // that shares the deepest common ancestor with it.
      const near = root.querySelector("[data-loupe-near]");
      const closeness = (group: HTMLElement[]) => {
        if (!near) return 0;
        const parent = group[0]?.parentElement;
        let depth = 0;
        for (
          let node: Element | null = parent ?? null;
          node;
          node = node.parentElement
        )
          if (node.contains(near)) {
            for (let up: Element | null = node; up; up = up.parentElement)
              depth++;
            break;
          }
        return depth;
      };
      const score = (group: HTMLElement[]) =>
        closeness(group) * 1000 +
        (args.words.length > 0
          ? group.filter((element) =>
              args.words.some((word) =>
                (element.innerText ?? "").toLowerCase().includes(word),
              ),
            ).length
          : 0);
      // Once a list has been chosen its container is remembered, so that a search which empties it
      // reads as "no results" rather than switching to some other list on the page.
      const pinned = root.querySelector("[data-loupe-results-parent]");
      let best: HTMLElement[] = [];
      if (pinned) {
        best = groups.get(pinned) ?? [];
      } else {
        let bestParent: Element | null = null;
        for (const [parent, group] of groups) {
          if (
            best.length === 0 ||
            score(group) > score(best) ||
            (score(group) === score(best) && group.length > best.length)
          ) {
            best = group;
            bestParent = parent;
          }
        }
        bestParent?.setAttribute("data-loupe-results-parent", "");
      }
      for (const element of best) element.setAttribute("data-loupe-result", "");
      return best.length;
    },
    { items: ITEM_SELECTOR, chrome: CHROME_ANCESTORS, search: SEARCH_BOX, words },
  );
}

/** Forgets the remembered result list and clears every tag this module has left on the page. */
async function resetResults(scope: Locator): Promise<void> {
  await scope.evaluate((root) => {
    for (const element of root.querySelectorAll(
      "[data-loupe-result], [data-loupe-results-parent]",
    )) {
      element.removeAttribute("data-loupe-result");
      element.removeAttribute("data-loupe-results-parent");
    }
  });
}

/** Normalised text of every item in the page's result list. */
async function resultTexts(
  scope: Locator,
  words: string[] = [],
): Promise<string[]> {
  await tagResults(scope, words);
  return scope.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("[data-loupe-result]")]
      .map((element) => (element.innerText ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean),
  );
}

const normalise = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const pendingRequests = new WeakMap<Page, Set<unknown>>();

/** Counts the page's fetch, XHR and document requests that have started and not yet finished. */
function trackRequests(page: Page): Set<unknown> {
  let pending = pendingRequests.get(page);
  if (pending) return pending;
  const tracked = new Set<unknown>();
  pending = tracked;
  const counts = (request: { resourceType(): string }) =>
    ["fetch", "xhr", "document"].includes(request.resourceType());
  page.on("request", (request) => {
    if (counts(request)) tracked.add(request);
  });
  page.on("requestfinished", (request) => tracked.delete(request));
  page.on("requestfailed", (request) => tracked.delete(request));
  pendingRequests.set(page, pending);
  return pending;
}

/** What `armSettle` leaves on the page for `settle`: a mutation counter and the short timers the page has set since. */
type SettleWindow = {
  __loupeSettle?: { count: number; last: number; observer: MutationObserver };
  __loupeTimers?: {
    pending: Set<number>;
    setTimeout: typeof window.setTimeout;
  };
};

/**
 * Starts counting DOM mutations and short `setTimeout` calls (a debounce, a delayed save) so that a following `settle`
 * sees changes made, and work scheduled, while an action ran.
 */
async function armSettle(page: Page): Promise<void> {
  trackRequests(page);
  await page
    .evaluate(() => {
      const holder = window as unknown as SettleWindow;
      holder.__loupeSettle?.observer.disconnect();
      const state = {
        count: 0,
        last: performance.now(),
        observer: new MutationObserver(() => {
          state.count++;
          state.last = performance.now();
        }),
      };
      state.observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      holder.__loupeSettle = state;
      if (!holder.__loupeTimers) {
        const pending = new Set<number>();
        const nativeSet = window.setTimeout.bind(window);
        const nativeClear = window.clearTimeout.bind(window);
        holder.__loupeTimers = { pending, setTimeout: nativeSet };
        // While a settle is armed, a timer of 700 ms or less counts as work the page still has to do.
        window.setTimeout = ((
          handler: TimerHandler,
          delay?: number,
          ...args: unknown[]
        ) => {
          if (
            typeof handler !== "function" ||
            !holder.__loupeSettle ||
            (Number(delay) || 0) > 700
          )
            return nativeSet(handler, delay, ...args);
          const id: number = nativeSet(
            (...inner: unknown[]) => {
              pending.delete(id);
              return handler.apply(window, inner);
            },
            delay,
            ...args,
          );
          pending.add(id);
          return id;
        }) as typeof window.setTimeout;
        window.clearTimeout = ((id?: number) => {
          if (id !== undefined) pending.delete(id);
          nativeClear(id);
        }) as typeof window.clearTimeout;
      }
      holder.__loupeTimers.pending.clear();
    })
    .catch(() => undefined);
}

/**
 * Stand-in for a fixed sleep after an action: resolves when the document has been quiet for `quiet` ms, the page has no
 * short timer (a debounce, a delayed save) left to fire, and no fetch or XHR is in flight. When nothing has changed at
 * all, gives up after `firstWait` ms (a request may still be coming), and never waits longer than `cap`. A navigation
 * ends the wait at the next load.
 */
async function settle(
  page: Page,
  { quiet = 120, firstWait = 0, cap = 700 } = {},
): Promise<void> {
  const pending = trackRequests(page);
  const deadline = Date.now() + cap;
  const pass = (quietFor: number, firstFor: number, capFor: number) =>
    page.evaluate(
      ([quietMilliseconds, firstMilliseconds, capMilliseconds]) =>
        new Promise<void>((resolve) => {
          const holder = window as unknown as SettleWindow;
          // Without an earlier `armSettle`, count only the changes from here on.
          if (!holder.__loupeSettle) {
            const fresh = {
              count: 0,
              last: performance.now(),
              observer: new MutationObserver(() => {
                fresh.count++;
                fresh.last = performance.now();
              }),
            };
            fresh.observer.observe(document, {
              subtree: true,
              childList: true,
              attributes: true,
              characterData: true,
            });
            holder.__loupeSettle = fresh;
          }
          const state = holder.__loupeSettle;
          const later = holder.__loupeTimers?.setTimeout ?? window.setTimeout;
          const started = performance.now();
          const done = () => {
            state.observer.disconnect();
            delete holder.__loupeSettle;
            resolve();
          };
          const tick = () => {
            const now = performance.now();
            if (now - started >= capMilliseconds) return done();
            const timersLeft = (holder.__loupeTimers?.pending.size ?? 0) > 0;
            const idle =
              state.count > 0
                ? now - state.last >= quietMilliseconds
                : now - started >= firstMilliseconds;
            if (idle && !timersLeft) return done();
            later(tick, 15);
          };
          requestAnimationFrame(() => requestAnimationFrame(tick));
        }),
      [quietFor, firstFor, capFor] as const,
    );
  try {
    await pass(quiet, firstWait, cap);
    let waited = false;
    while (pending.size > 0 && Date.now() < deadline) {
      waited = true;
      await page.waitForTimeout(25);
    }
    // A response has landed: give the page the frames it needs to render it.
    if (waited) await pass(0, 0, 100);
  } catch {
    await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  }
}

async function submitQuery(
  page: Page,
  box: Locator,
  query: string,
): Promise<void> {
  await armSettle(page);
  await box.fill(query);
  await page.keyboard.press("Enter");
  await settle(page, { firstWait: 400 });
}

/** Wraps a probe so that the tags and window state it leaves on the page are cleared however it ends. */
function withCleanup(probe: Probe): Probe {
  return {
    ...probe,
    async run(context) {
      try {
        return await probe.run(context);
      } finally {
        await context.page
          .evaluate(() => {
            for (const element of document.querySelectorAll(
              "[data-loupe-result], [data-loupe-results-parent], [data-loupe-near], [data-loupe-suggestion]",
            )) {
              for (const name of [
                "data-loupe-result",
                "data-loupe-results-parent",
                "data-loupe-near",
                "data-loupe-suggestion",
              ])
                element.removeAttribute(name);
            }
            delete (window as unknown as { __loupeItems?: Element[] })
              .__loupeItems;
          })
          .catch(() => undefined);
      }
    },
  };
}

const probesWithoutCleanup: Probe[] = [
  {
    id: "UI-244",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen shows the empty message as static text beside a div that looks like a query box; there is no search input to type a misspelling into, no result list to compare, and no working suggestion or clear-filters control to activate.",
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope.",
        };
      await resetResults(scope);
      const sample = (await resultTexts(scope))[0];
      if (!sample)
        return {
          status: "not-verified",
          reason:
            "No result is rendered to derive a one-character-off query from.",
        };
      // A transposition of two different letters is one character off and never spells the word again.
      const word = sample
        .split(/\s+/)
        .find((w) => /^[A-Za-z]{5,}$/.test(w) && w.charAt(1) !== w.charAt(2));
      if (!word)
        return {
          status: "not-verified",
          reason:
            "No alphabetic word of five letters with two different letters at its second and third places in the first result.",
        };
      const typo =
        word.charAt(0) + word.charAt(2) + word.charAt(1) + word.slice(3);
      // Filters are controls outside the result rows; a row's own checkbox is not one.
      const outsideRows =
        ':not(tbody *, thead *, [role="row"] *, [role="listitem"] *, li *)';
      const activeFilters = () =>
        scope
          .locator(
            `[aria-pressed="true"]${outsideRows}, input[type="checkbox"]:checked${outsideRows}, [aria-checked="true"]${outsideRows}`,
          )
          .count();
      if ((await activeFilters()) === 0) {
        const candidate = scope
          .locator(
            `[aria-pressed="false"]${outsideRows}, input[type="checkbox"]:not(:checked)${outsideRows}`,
          )
          .first();
        if ((await candidate.count()) === 0)
          return {
            status: "not-applicable",
            reason: "No filter control to apply.",
          };
        await candidate.click({ timeout: 1500 });
      }
      await submitQuery(page, box, typo);
      const emptyText =
        /no (results|matches|items|records)|nothing (found|matched)|couldn.t find|0 results/i;
      const hasEmptyState = async () =>
        (await resultTexts(scope)).length === 0 ||
        (await scope.evaluate(
          (root, source) =>
            // Rendered text only: inline script, style and hidden markup do not count.
            new RegExp(source, "i").test((root as HTMLElement).innerText ?? ""),
          emptyText.source,
        ));
      if (!(await hasEmptyState()))
        return {
          status: "not-applicable",
          reason: `Searching "${typo}" still returned results, so the search tolerated the typo and no empty state appeared.`,
        };
      const findings: Finding[] = [];
      // A spelling suggestion is a control inside, or right after, a "did you mean" sentence, or one
      // whose own label offers other results.
      const tagSuggestion = () =>
        scope.evaluate((root) => {
          const phrase =
            /did you mean|showing results for|show results for|search instead for|maybe you meant/i;
          const interactive = "a[href], button, [role='button'], [role='link']";
          const holder = [...root.querySelectorAll<HTMLElement>("*")].find(
            (element) =>
              [...element.childNodes].some(
                (node) =>
                  node.nodeType === 3 && phrase.test(node.textContent ?? ""),
              ),
          );
          const control = holder
            ? (holder.querySelector<HTMLElement>(interactive) ??
              (holder.matches(interactive) ? holder : null) ??
              holder.nextElementSibling?.closest<HTMLElement>(interactive) ??
              holder.nextElementSibling?.querySelector<HTMLElement>(
                interactive,
              ))
            : null;
          control?.setAttribute("data-loupe-suggestion", "");
        });
      await tagSuggestion();
      const suggestion = scope.locator("[data-loupe-suggestion]").or(
        scope.locator("a, button, [role='button']").filter({
          hasText:
            /\b(did you mean|show results for|search instead for|maybe you meant)\b/i,
        }),
      );
      const clear = scope.locator("a, button, [role='button']").filter({
        hasText:
          /\b(clear|reset|remove)\s+(all\s+)?filters?\b|\bclear all\b|\bloosen\b|\bshow all\b/i,
      });
      const hasSuggestion = (await suggestion.count()) > 0;
      if (!hasSuggestion)
        findings.push({
          message: `the empty state for "${typo}" offers no spelling-suggestion control; needs at least 1`,
        });
      if ((await clear.count()) === 0)
        findings.push({
          message: `the empty state for "${typo}" offers no clear or loosen-filters control; needs at least 1`,
        });
      if (hasSuggestion) {
        await armSettle(page);
        await suggestion.first().click({ timeout: 1500 });
        await settle(page, { firstWait: 400 });
        if ((await resultTexts(scope)).length === 0)
          findings.push({
            message:
              "activating the suggestion yields 0 results; needs at least 1",
          });
        await submitQuery(page, box, typo);
      }
      await scope.evaluate((root) => {
        for (const element of root.querySelectorAll("[data-loupe-suggestion]"))
          element.removeAttribute("data-loupe-suggestion");
      });
      if ((await clear.count()) > 0) {
        await armSettle(page);
        await clear.first().click({ timeout: 1500 });
        await settle(page, { firstWait: 400 });
        const remaining = await activeFilters();
        let results = (await resultTexts(scope)).length;
        // A control that clears the filters and leaves the misspelt query standing cannot bring results back by
        // itself: no filter change fixes a typo. With every filter gone, the suggestion has to find them.
        if (remaining === 0 && results === 0 && hasSuggestion) {
          if ((await box.inputValue()) !== typo)
            await submitQuery(page, box, typo);
          await tagSuggestion();
          if ((await suggestion.count()) > 0) {
            await armSettle(page);
            await suggestion.first().click({ timeout: 1500 });
            await settle(page, { firstWait: 400 });
            results = (await resultTexts(scope)).length;
          }
        }
        if (remaining > 0 || results === 0)
          findings.push({
            message: `after clearing filters ${remaining} remain active and ${results} results show; needs 0 and at least 1`,
          });
      }
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-245",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is two lines of text describing what Back does; there are no filter, sort or page controls to apply, no result to open, and no history to go back through.",
    },
    async run({ page, scope }) {
      const snapshot = () =>
        scope.evaluate((root) => {
          const state: string[] = [];
          for (const select of root.querySelectorAll("select"))
            state.push(`select:${select.name || select.id}=${select.value}`);
          for (const input of root.querySelectorAll<HTMLInputElement>(
            'input[type="checkbox"], input[type="radio"]',
          ))
            if (!input.closest("tbody, [role=row]"))
              state.push(
                `${input.type}:${input.name}:${input.value}=${input.checked}`,
              );
          for (const pressed of root.querySelectorAll("[aria-pressed]"))
            state.push(
              `pressed:${pressed.textContent?.trim()}=${pressed.getAttribute("aria-pressed")}`,
            );
          for (const sorted of root.querySelectorAll("[aria-sort]"))
            state.push(
              `sort:${sorted.textContent?.trim()}=${sorted.getAttribute("aria-sort")}`,
            );
          for (const current of root.querySelectorAll('[aria-current="page"]'))
            state.push(`page=${current.textContent?.trim()}`);
          return state.join("|");
        });
      const filterSelector =
        'select, input[type="checkbox"]:not(:checked), input[type="radio"]:not(:checked), [aria-pressed="false"]';
      const candidates = scope.locator(filterSelector);
      let filter: Locator | null = null;
      for (let index = 0; index < (await candidates.count()); index++) {
        const candidate = candidates.nth(index);
        const inRows = await candidate.evaluate(
          (element) => !!element.closest("tbody, [role=row], [role=listitem]"),
        );
        if (!inRows && (await candidate.isVisible())) {
          filter = candidate;
          break;
        }
      }
      if (!filter)
        return {
          status: "not-applicable",
          reason: "No filter control in scope.",
        };
      // A filter narrows a result list. Without a list on the page there is nothing for a control
      // to filter, and the rule does not apply to a contact form or a settings panel.
      await resetResults(scope);
      const resultsBefore = await resultTexts(scope);
      if (resultsBefore.length === 0)
        return {
          status: "not-applicable",
          reason: "No result list in scope for a filter to narrow.",
        };
      const urlBefore = page.url();
      await armSettle(page);
      const tokens: string[] = [];
      const isSelect = await filter.evaluate((el) => el.tagName === "SELECT");
      if (isSelect) {
        const options = await filter.evaluate((element) =>
          [...(element as HTMLSelectElement).options].map((o) => o.value),
        );
        const current = await filter.inputValue();
        const next = options.find((value) => value !== current);
        if (!next)
          return {
            status: "not-applicable",
            reason: "The only select has a single option.",
          };
        await filter.selectOption(next);
        tokens.push(next);
      } else {
        await filter.click({ timeout: 1500 });
        tokens.push(
          (await filter.getAttribute("value")) ??
            (await filter.getAttribute("name")) ??
            ((await filter.textContent()) ?? "").trim(),
        );
      }
      const sort = scope
        .locator(
          'select[name*="sort" i], select[aria-label*="sort" i], [aria-sort] button, button[aria-label*="sort" i]',
        )
        .first();
      let sortApplied = false;
      if ((await sort.count()) > 0 && (await sort.isVisible())) {
        const tag = await sort.evaluate((el) => el.tagName);
        if (tag === "SELECT") {
          const options = await sort.evaluate((element) =>
            [...(element as HTMLSelectElement).options].map((o) => o.value),
          );
          const next = options.find((v) => v !== options[0]);
          if (next) {
            await sort.selectOption(next);
            sortApplied = true;
          }
        } else {
          await sort.click({ timeout: 1500 });
          sortApplied = true;
        }
      }
      const nextPage = scope
        .locator(
          'a[rel~="next"], [aria-label="Next" i], [aria-label*="next page" i], nav[aria-label*="pagination" i] :is(a, button):has-text("Next")',
        )
        .first();
      let pageApplied = false;
      if ((await nextPage.count()) > 0 && (await nextPage.isEnabled())) {
        await nextPage.click({ timeout: 1500 });
        pageApplied = true;
      }
      await settle(page, { firstWait: 300, cap: 500 });
      const findings: Finding[] = [];
      const urlAfter = page.url();
      const decoded = decodeQuery(new URL(urlAfter).search);
      // A control that neither changed the results nor the address is not wired to the list, so
      // it is not a filter whose state could be lost.
      const resultsChanged =
        JSON.stringify(await resultTexts(scope)) !==
        JSON.stringify(resultsBefore);
      if (urlAfter === urlBefore && !resultsChanged)
        return {
          status: "not-applicable",
          reason:
            "Activating the control changed neither the results nor the address, so it does not filter the list.",
        };
      if (urlAfter === urlBefore)
        findings.push({
          message: `page.url() is unchanged after applying a filter${sortApplied ? ", sort" : ""}${pageApplied ? " and page" : ""}; every applied control must appear in the query string`,
        });
      else {
        for (const token of tokens)
          if (token && !decoded.toLowerCase().includes(token.toLowerCase()))
            findings.push({
              message: `query string "${decoded}" does not carry the filter value "${token}"`,
            });
        if (sortApplied && !/sort|order/i.test(decoded))
          findings.push({
            message: `query string "${decoded}" carries no sort`,
          });
        if (pageApplied && !/page|offset|cursor|\bp=/i.test(decoded))
          findings.push({
            message: `query string "${decoded}" carries no page`,
          });
      }
      const stateAfter = await snapshot();
      await resetResults(scope);
      const firstItems = (await resultTexts(scope)).slice(0, 10);
      const link = scope
        .locator(
          '[data-loupe-result] a[href]:not([target="_blank"]):not([href^="#"])',
        )
        .first();
      if ((await link.count()) > 0) {
        await link.click({ timeout: 1500 });
        await page.waitForLoadState("load");
        await page.goBack();
        await page.waitForLoadState("load");
        await settle(page, { firstWait: 200, cap: 300 });
        const restored = await snapshot();
        if (restored !== stateAfter)
          findings.push({
            message: `after goBack the controls read "${restored}", before navigation they read "${stateAfter}"`,
          });
      }
      const browser = page.context().browser();
      if (!browser)
        return findings.length > 0
          ? { status: "fail", findings }
          : {
              status: "not-verified",
              reason: "No browser handle to open a fresh context.",
            };
      const fresh = await browser.newContext();
      try {
        const other = await fresh.newPage();
        await other.goto(urlAfter);
        await other
          .waitForLoadState("networkidle", { timeout: 3000 })
          .catch(() => undefined);
        const freshItems = (await resultTexts(other.locator("body"))).slice(
          0,
          10,
        );
        if (JSON.stringify(freshItems) !== JSON.stringify(firstItems))
          findings.push({
            message: `the URL opened in a fresh context lists ${freshItems.length} first-page results that differ from the ${firstItems.length} seen before`,
          });
      } finally {
        await fresh.close();
      }
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-246",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const rowBoxes = scope.locator(
        'input[type="checkbox"], [role="checkbox"]',
      );
      const isRowBox = (box: Locator) =>
        box.evaluate((element) => {
          const label = (
            element.getAttribute("aria-label") ?? ""
          ).toLowerCase();
          if (
            /select all|all rows|toggle all/.test(label) ||
            element.closest("thead, [role=columnheader]")
          )
            return false;
          // A filter list, a settings form or a consent box is not a row. A row checkbox sits in a
          // table row or is named as a selection control ("Select", "Select row 3").
          if (
            element.closest(
              'fieldset, [role="group"], [role="radiogroup"], nav, aside, [role="search"]',
            )
          )
            return false;
          return (
            !!element.closest("tr, [role=row], [role=gridcell]") ||
            /\bselect\b|\brow\b/.test(label)
          );
        });
      const countChecked = async () => {
        let checked = 0;
        const total = await rowBoxes.count();
        for (let index = 0; index < total; index++) {
          const box = rowBoxes.nth(index);
          if (!(await isRowBox(box))) continue;
          if (
            await box.evaluate(
              (el) =>
                (el as HTMLInputElement).checked ||
                el.getAttribute("aria-checked") === "true",
            )
          )
            checked++;
        }
        return checked;
      };
      const selectSome = async (limit: number) => {
        let clicked = 0;
        const total = await rowBoxes.count();
        for (let index = 0; index < total && clicked < limit; index++) {
          const box = rowBoxes.nth(index);
          if (!(await isRowBox(box)) || !(await box.isVisible())) continue;
          if (await box.isChecked().catch(() => false)) continue;
          await box.check({ timeout: 1500 }).catch(() => undefined);
          clicked++;
        }
        return clicked;
      };
      let selected = await countChecked();
      if (selected === 0) {
        selected += await selectSome(3);
        const next = scope
          .locator(
            'a[rel~="next"], [aria-label="Next" i], [aria-label*="next page" i], button:text-is("Next"), a:text-is("Next")',
          )
          .first();
        if (
          selected > 0 &&
          (await next.count()) > 0 &&
          (await next.isEnabled())
        ) {
          await armSettle(page);
          await next.click({ timeout: 1500 });
          await settle(page, { firstWait: 300, cap: 400 });
          selected += await selectSome(2);
        }
      }
      if (selected === 0)
        return {
          status: "not-applicable",
          reason: "No row selection checkboxes in scope.",
        };
      const outcome = await scope.evaluate((root, total) => {
        const pattern = new RegExp(`(^|[^\\d.,])${total}([^\\d,]|$)`);
        const ownText = (element: Element) =>
          [...element.childNodes]
            .filter((node) => node.nodeType === 3)
            .map((node) => node.textContent ?? "")
            .join(" ")
            .trim();
        const visibleElements = [
          ...root.querySelectorAll<HTMLElement>("*"),
        ].filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        const selectionText = visibleElements.some((element) => {
          const text = ownText(element);
          return (
            text.length < 120 && pattern.test(text) && /select/i.test(text)
          );
        });
        const actions = visibleElements.filter((element) =>
          /^\s*(delete|remove|archive|discard)/i.test(
            element.getAttribute("aria-label") ?? ownText(element),
          ),
        );
        const actionNamed = actions.some((element) =>
          pattern.test(
            `${element.getAttribute("aria-label") ?? ""} ${element.textContent ?? ""} ${element.parentElement?.textContent ?? ""}`,
          ),
        );
        const clear = visibleElements.some((element) =>
          /^\s*(clear|deselect|unselect|reset)/i.test(
            element.getAttribute("aria-label") ?? ownText(element),
          ),
        );
        return {
          selectionText,
          hasActions: actions.length > 0,
          actionNamed,
          clear,
        };
      }, selected);
      const findings: Finding[] = [];
      if (!outcome.selectionText)
        findings.push({
          message: `no visible selection text states the total of ${selected} selected rows`,
        });
      // The destructive action is judged only when the page offers one; a table whose bulk actions
      // are not destructive has no count to put in a delete button.
      if (outcome.hasActions && !outcome.actionNamed)
        findings.push({
          message: `the destructive action's name or adjacent text does not contain ${selected}`,
        });
      if (!outcome.clear)
        findings.push({ message: "no control resets the selection to 0" });
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-247",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's 'Select all 1,240' is a styled span, not a link or button, so the probe (which needs a real control to activate and then reads the new selected count) cannot find it; and the stage has no pagination or table behind its two sample rows.",
    },
    async run({ page, scope }) {
      const header = scope
        .locator(
          'thead input[type="checkbox"], [role="columnheader"] input[type="checkbox"], input[type="checkbox"][aria-label*="select all" i], [role="checkbox"][aria-label*="select all" i]',
        )
        .first();
      if ((await header.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No select-all checkbox in scope.",
        };
      // The rule is about a table with more matching rows than one page. A list that fits on one
      // page has nothing to extend the selection to.
      const paginated = await scope.evaluate(
        (root) =>
          !!root.querySelector(
            '[aria-label*="pagination" i], a[rel~="next"], [aria-label*="next page" i]',
          ) ||
          /\bof\s+[\d,]{2,}\b/i.test(root.textContent ?? "") ||
          [...root.querySelectorAll("button, a")].some((element) =>
            /^\s*(next|load more)\b/i.test(element.textContent ?? ""),
          ),
      );
      if (!paginated)
        return {
          status: "not-applicable",
          reason:
            "The rows are not paginated, so every matching row is on this page.",
        };
      const wasChecked = await header.isChecked().catch(() => false);
      await armSettle(page);
      if (!wasChecked) await header.check({ timeout: 1500 });
      await settle(page, { firstWait: 200, cap: 300 });
      const read = (total: number | null) =>
        scope.evaluate((root, known) => {
          const ownText = (element: Element) =>
            [...element.childNodes]
              .filter((node) => node.nodeType === 3)
              .map((node) => node.textContent ?? "")
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
          const visible = [...root.querySelectorAll<HTMLElement>("*")].filter(
            (element) => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && box.height > 0;
            },
          );
          // The control that extends the selection is a real link or button, so a sentence such as
          // "All 25 on this page selected" never counts as one.
          const interactive = visible.filter((element) =>
            element.matches("a[href], button, [role='button'], [role='link']"),
          );
          let found: number | null = null;
          for (const element of interactive) {
            const text = (
              element.getAttribute("aria-label") ||
              element.textContent ||
              ""
            ).replace(/\s+/g, " ");
            if (/this page|visible|shown/i.test(text)) continue;
            const match =
              /\b(?:select|choose)\s+all\b[^\d.]{0,40}?([\d,]{2,})\b|\ball\s+([\d,]{2,})\s+[a-z]+/i.exec(
                text,
              );
            if (match) {
              found = parseInt(
                (match[1] ?? match[2] ?? "").replace(/,/g, ""),
                10,
              );
              break;
            }
          }
          const pageStatement = visible.some((element) =>
            /\d[\d,]*[^.]*\b(this page|current page|on page|on the page|visible|shown)\b|\b(this page|current page)\b[^.]*\d/i.test(
              ownText(element),
            ),
          );
          const target = known ?? found;
          // "All 1,240 selected" counts only as a statement, never as the "select all" control.
          const selectedTotal =
            target !== null &&
            visible.some((element) => {
              const text = ownText(element).replace(/,/g, "");
              return (
                new RegExp(`\\b${target}\\b`).test(text) &&
                /\bselected\b/i.test(text) &&
                !/select\s+all/i.test(text)
              );
            });
          return { total: found, pageStatement, selectedTotal };
        }, total);
      const before = await read(null);
      const findings: Finding[] = [];
      if (!before.pageStatement)
        findings.push({
          message:
            "after checking the header box no visible text says the selection is only the rows on this page",
        });
      if (before.total === null)
        findings.push({
          message:
            "no link or button offers to extend the selection to every matching row (needs a label that includes the total)",
        });
      else {
        const control = scope
          .locator("a[href], button, [role='button'], [role='link']")
          .filter({
            hasText: /select\s+all\b[^\d.]{0,40}?[\d,]{2,}|all\s+[\d,]{2,}/i,
          })
          .first();
        if ((await control.count()) > 0) {
          await armSettle(page);
          await control.click({ timeout: 1500 });
          await settle(page, { firstWait: 200, cap: 300 });
          const after = await read(before.total);
          if (!after.selectedTotal)
            findings.push({
              message: `after activating the extend control the visible text does not state ${before.total} selected`,
            });
        }
      }
      if (!wasChecked)
        await header.uncheck({ timeout: 1500 }).catch(() => undefined);
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-248",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen shows a div that looks like a search box and a static result count; nothing can be typed into it, and the seeded record only appears as already-rendered markup.",
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope.",
        };
      await resetResults(scope);
      await tagResults(scope);
      const title = await scope.evaluate((root) => {
        const item = root.querySelector<HTMLElement>("[data-loupe-result]");
        if (!item) return null;
        const heading = item.querySelector<HTMLElement>(
          "h1, h2, h3, h4, a, b, strong",
        );
        return ((heading ?? item).innerText ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 40);
      });
      if (!title || title.length < 4)
        return {
          status: "not-verified",
          reason: "No result title to build query variants from.",
        };
      const addAccent = title.replace(
        /[aeiou]/i,
        (v) =>
          ({ a: "á", e: "é", i: "í", o: "ó", u: "ú" })[
            v.toLowerCase() as "a"
          ] ?? v,
      );
      // One letter dropped from the middle of the longest word: a space or a comma at the midpoint would make
      // the "typo" a punctuation change that the case and punctuation variants already cover.
      const longest = [...title.matchAll(/\p{L}+/gu)].sort(
        (a, b) => b[0].length - a[0].length,
      )[0];
      const middle = longest
        ? longest.index + Math.floor(longest[0].length / 2)
        : Math.floor(title.length / 2);
      const variants: [string, string][] = [
        ["upper case", title.toUpperCase()],
        ["lower case", title.toLowerCase()],
        ["no punctuation", title.replace(/[^\p{L}\p{N}\s]/gu, "")],
        ["accent added", addAccent],
        ["one typo", title.slice(0, middle) + title.slice(middle + 1)],
      ];
      // A title that carries accents is also searched without them.
      const unaccented = title.normalize("NFD").replace(/[̀-ͯ]/g, "");
      if (unaccented !== title.normalize("NFD"))
        variants.push(["accent removed", unaccented]);
      const original = await box.inputValue();
      const findings: Finding[] = [];
      for (const [name, query] of variants) {
        await submitQuery(page, box, query);
        const found = (await resultTexts(scope))
          .slice(0, 10)
          .some((text) => normalise(text).includes(normalise(title)));
        if (!found)
          findings.push({
            message: `the query "${query}" (${name}) does not return "${title}" on the first page`,
          });
      }
      await submitQuery(page, box, original);
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-249",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's query is a div rather than a search input and its results are static boxes, so the probe has no box to type into and no search to wait on; the highlight itself could only be read from markup that was never produced by a search.",
    },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope.",
        };
      await resetResults(scope);
      let query = (await box.inputValue()).trim();
      if (!query) {
        const first = (await resultTexts(scope))[0] ?? "";
        const word = first
          .split(/\s+/)
          .filter((w) => /^[A-Za-z]{5,}$/.test(w))
          .sort((a, b) => b.length - a.length)[0];
        if (!word)
          return {
            status: "not-verified",
            reason: "No term available to search for.",
          };
        query = word;
        await submitQuery(page, box, query);
      }
      // Choose the result list by where the query's words appear, so a gallery beside it is ignored.
      await tagResults(
        scope,
        query
          .toLowerCase()
          .split(/\s+/)
          .filter((word) => word.length >= 2),
      );
      const outcome = await scope.evaluate(
        (root, args) => {
          // A query of several words matches when any of its words is shown and marked.
          const words = args.query
            .toLowerCase()
            .split(/\s+/)
            .filter((word) => word.length >= 2);
          const items = [
            ...root.querySelectorAll<HTMLElement>("[data-loupe-result]"),
          ].slice(0, 10);
          const findings: { message: string }[] = [];
          const emphasised = (element: HTMLElement) => {
            const parent = element.parentElement;
            if (!parent) return false;
            const own = getComputedStyle(element);
            const around = getComputedStyle(parent);
            const painted = (value: string) => value !== "rgba(0, 0, 0, 0)";
            return (
              (painted(own.backgroundColor) &&
                own.backgroundColor !== around.backgroundColor) ||
              Number(own.fontWeight) - Number(around.fontWeight) >= 200 ||
              (own.textDecorationLine.includes("underline") &&
                !around.textDecorationLine.includes("underline"))
            );
          };
          items.forEach((item, index) => {
            const text = (item.textContent ?? "").toLowerCase();
            const shown = words.filter((word) => text.includes(word));
            if (shown.length === 0) {
              findings.push({
                message: `result ${index + 1} does not display the matched term "${args.query}" in its own text`,
              });
              return;
            }
            // The mark wraps a matched word: a <mark>, or a small inline element that looks different
            // from the text around it. A heading or a whole block that merely contains the word is not
            // a highlight.
            const marked = [
              ...item.querySelectorAll<HTMLElement>("mark, *"),
            ].some((element) => {
              const inner = (element.textContent ?? "").toLowerCase();
              const wrapped = shown.find(
                (word) =>
                  inner.includes(word) && inner.length <= word.length + 12,
              );
              if (!wrapped) return false;
              if (element.tagName === "MARK") return true;
              return (
                getComputedStyle(element).display === "inline" &&
                !/^(A|H[1-6])$/.test(element.tagName) &&
                emphasised(element)
              );
            });
            if (!marked)
              findings.push({
                message: `result ${index + 1} shows "${args.query}" without a mark element or distinct styling around the matched word`,
              });
          });
          return { count: items.length, findings };
        },
        { query },
      );
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "The search rendered no result items.",
        };
      return outcome.findings.length > 0
        ? { status: "fail", findings: outcome.findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-250",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The rule pushes a new item through a mocked WebSocket, EventSource or poll response while a feed is scrolled; the specimen is a static mock list with no transport to push through and no scrolling container.",
    },
    async run({ page, scope }) {
      // The feed is the page's result list: list items and rows outside navigation, filters and menus.
      await resetResults(scope);
      const total = await tagResults(scope);
      if (total < 3)
        return {
          status: "not-applicable",
          reason: "No feed with at least three items in scope.",
        };
      const chosen = scope
        .locator("[data-loupe-result]")
        .nth(Math.floor(total / 2));
      await chosen.evaluate((element) =>
        element.scrollIntoView({ block: "center" }),
      );
      const outcome = await chosen.evaluate(async (element) => {
        const list = element.parentElement;
        if (!list || list.children.length < 3) return null;
        const startTop = element.getBoundingClientRect().top;
        // A feed that renders its whole list again replaces the item being read; the same item is then the one
        // with the same text.
        const readingText = (element.textContent ?? "").trim();
        const initialIndex = [...list.children].indexOf(element);
        const pendingPattern =
          /\b\d+\+?\s+(new|more|unread)\b|\bnew (posts?|items?|messages?|updates?|results?)\b/i;
        let added = 0;
        let inserted = 0;
        let activity = 0;
        let arrived: () => void = () => {};
        const firstUpdate = new Promise<void>((resolve) => {
          arrived = resolve;
        });
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.target !== list) continue;
            for (const node of record.addedNodes) {
              if (!(node instanceof HTMLElement)) continue;
              const control = node.matches("button, a, [role='button']")
                ? node : node.querySelector("button, a, [role='button']");
              if (control && pendingPattern.test(control.textContent ?? "") &&
                  node.textContent?.trim() === control.textContent?.trim()) continue;
              added++;
              inserted++;
              arrived();
            }
          }
          // Virtualized feeds can shift the same story into a recycled row.
          if (list.children[initialIndex]?.textContent?.trim() !== readingText &&
              [...list.children].some((row) => row.textContent?.trim() === readingText)) {
            added++;
            arrived();
          }
        });
        observer.observe(list, { childList: true, characterData: true, subtree: true });
        // A feed that holds updates behind a control changes that control (its text, its presence or its visibility)
        // rather than the list, so a change to such a control shows that an update arrived. A change elsewhere on the
        // page (a clock, a cursor) does not: the wait goes on for the feed's own update.
        const controlState = () =>
          [
            ...document.querySelectorAll<HTMLElement>(
              "button, a, [role='button']",
            ),
          ]
            .filter((control) => pendingPattern.test(control.textContent ?? ""))
            .map(
              (control) =>
                `${(control.textContent ?? "").trim()}|${control.checkVisibility()}`,
            )
            .join("\n");
        const baseline = controlState();
        const pageObserver = new MutationObserver(() => {
          if (controlState() === baseline) return;
          activity++;
          arrived();
        });
        pageObserver.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
        // Wait for the first update (at most 3 seconds), then a beat for the rest of that update to land.
        await Promise.race([
          firstUpdate,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
        await new Promise((resolve) => setTimeout(resolve, 250));
        observer.disconnect();
        pageObserver.disconnect();
        const pendingControl = [
          ...document.querySelectorAll<HTMLElement>(
            "button, a, [role='button']",
          ),
        ].find((control) => control.checkVisibility({ visibilityProperty: true }) && pendingPattern.test(control.textContent ?? ""));
        const reading = element.isConnected && element.textContent?.trim() === readingText
          ? element : [...list.children].find((row) => row.textContent?.trim() === readingText);
        if (reading && reading !== element && !inserted &&
            [...list.children].indexOf(reading) !== initialIndex) inserted++;
        return {
          moved: (reading ?? element).getBoundingClientRect().top - startTop,
          added,
          activity,
          inserted,
          pending: pendingControl?.textContent?.trim() ?? null,
        };
      });
      if (!outcome)
        return {
          status: "not-verified",
          reason:
            "The chosen item is not in a list of at least three entries that can be observed.",
        };
      // Nothing changed in the list while it was watched, so a shifted item has another cause.
      if (outcome.added === 0 && outcome.activity === 0)
        return {
          status: "not-verified",
          reason:
            "No live update arrived within 3 seconds, so the feed's behavior was not exercised; push an item through the app's transport to verify.",
        };
      const findings: Finding[] = [];
      if (Math.abs(outcome.moved) > 1)
        findings.push({
          message: `the item being read moved ${outcome.moved.toFixed(1)}px when new items arrived; limit 1px`,
        });
      if (outcome.inserted > 0)
        findings.push({
          message: `${outcome.inserted} new item(s) were inserted into the list before any "N new" control was activated; they must wait behind one that states the count`,
        });
      // The control that holds the items back says how many are waiting.
      if (outcome.pending && !/\d/.test(outcome.pending))
        findings.push({
          message: `the control holding the new items reads "${outcome.pending.slice(0, 40)}" and states no count; limit: its text includes the pending count`,
        });
      if (findings.length > 0) return { status: "fail", findings };
      if (!outcome.pending)
        return {
          status: "not-verified",
          reason:
            "The list changed, but no control stating a count of new items was found to hold them back.",
        };
      return { status: "pass" };
    },
  },
  {
    id: "UI-251",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is two lines describing what happens when Load more is clicked; there is no list, no button, no scroll position and no focus to measure.",
    },
    async run({ page, scope }) {
      const more = scope
        .locator("button, a, [role='button']")
        .filter({ hasText: /load more|show more|more results|view more/i })
        .first();
      if ((await more.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No load-more control in scope.",
        };
      await more.scrollIntoViewIfNeeded();
      await resetResults(scope);
      await more.evaluate((element) =>
        element.setAttribute("data-loupe-near", ""),
      );
      await tagResults(scope);
      const before = await page.evaluate(() => {
        const items = [
          ...document.querySelectorAll<HTMLElement>("[data-loupe-result]"),
        ];
        (window as unknown as { __loupeItems?: Element[] }).__loupeItems =
          items;
        return { scrollY: window.scrollY, count: items.length };
      });
      await more.click({ timeout: 1500 });
      const readAfter = async () => {
        await tagResults(scope);
        return page.evaluate(() => {
          const holder = window as unknown as { __loupeItems?: Element[] };
          const prior = holder.__loupeItems ?? [];
          const items = [
            ...document.querySelectorAll<HTMLElement>("[data-loupe-result]"),
          ];
          const fresh = items.filter((element) => !prior.includes(element));
          const priorKept = prior.every((element) => element.isConnected);
          const order = prior.every(
            (element, index) =>
              index === 0 ||
              !!(
                prior[index - 1]!.compareDocumentPosition(element) &
                Node.DOCUMENT_POSITION_FOLLOWING
              ),
          );
          const active = document.activeElement;
          return {
            scrollY: window.scrollY,
            fresh: fresh.length,
            priorKept,
            order,
            focusInFirst: !!active && !!fresh[0] && fresh[0].contains(active),
          };
        });
      };
      // New items can take a moment to arrive: look every half second for up to three seconds.
      let after = await readAfter();
      for (let wait = 0; wait < 6 && after.fresh === 0; wait++) {
        await armSettle(page);
        await settle(page, { quiet: 100, firstWait: 500, cap: 500 });
        after = await readAfter();
      }
      await page.evaluate(() => {
        delete (window as unknown as { __loupeItems?: Element[] }).__loupeItems;
        for (const element of document.querySelectorAll("[data-loupe-near]"))
          element.removeAttribute("data-loupe-near");
      });
      if (after.fresh === 0)
        return {
          status: "not-verified",
          reason: "Load more added no new items within the wait.",
        };
      const findings: Finding[] = [];
      if (after.scrollY < before.scrollY - 1)
        findings.push({
          message: `scrollY went from ${Math.round(before.scrollY)} to ${Math.round(after.scrollY)}; it must not move backward`,
        });
      if (!after.priorKept || !after.order)
        findings.push({
          message:
            "prior items were replaced or reordered instead of kept in place",
        });
      if (!after.focusInFirst)
        findings.push({
          message:
            "document.activeElement is not in the first newly appended item",
        });
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-252",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen narrates the table's state before and after a rename in plain text; it has no sortable table, no edit control and no save to perform.",
    },
    async run({ page, scope }) {
      const state = () =>
        scope.evaluate((root) => ({
          sort: [...root.querySelectorAll("[aria-sort]")]
            .map(
              (el) =>
                `${el.textContent?.trim()}=${el.getAttribute("aria-sort")}`,
            )
            .join("|"),
          // Filters are keyed by name so that a control that only exists while a row is being edited
          // is compared only when it is present both before and after.
          filters: Object.fromEntries(
            [...root.querySelectorAll<HTMLInputElement>("select, input")]
              .filter(
                (el) =>
                  !el.closest("tbody, [role=row], dialog, [role=dialog]") &&
                  el.type !== "hidden",
              )
              .map((el, index) => [
                `${el.tagName.toLowerCase()}:${el.name || el.id || el.getAttribute("aria-label") || index}`,
                /checkbox|radio/.test(el.type) ? String(el.checked) : el.value,
              ]),
          ) as Record<string, string>,
          page:
            root.querySelector('[aria-current="page"]')?.textContent?.trim() ??
            "",
          search: location.search,
        }));
      const sortable = scope.locator("[aria-sort]");
      if ((await sortable.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No sortable column in scope.",
        };
      const edit = scope
        .locator("tbody button, [role=row] button, tbody a, [role=row] a")
        .filter({ hasText: /edit|rename/i })
        .first();
      if ((await edit.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No row edit control in scope.",
        };
      // Move the view away from its defaults the way a person would (sort a column, apply a filter, go to
      // page 2), so a save that falls back to the default view is a change the comparison can see.
      const outsideRows = ':not(tbody *, [role="row"] *, dialog *)';
      const sortedNow = scope.locator('[aria-sort]:not([aria-sort="none"])');
      const header =
        (await sortedNow.count()) > 0 ? sortedNow.first() : sortable.first();
      const headerControl = header.locator("button, a, [role=button]").first();
      await ((await headerControl.count()) > 0 ? headerControl : header)
        .click({ timeout: 1500 })
        .catch(() => undefined);
      await settle(page, { firstWait: 100, cap: 250 });
      const filterSelect = scope.locator(`select${outsideRows}`).first();
      if ((await filterSelect.count()) > 0) {
        const other = await filterSelect.evaluate((element) => {
          const select = element as HTMLSelectElement;
          return (
            [...select.options].find(
              (option) => option.value !== select.value && !option.disabled,
            )?.value ?? null
          );
        });
        if (other !== null)
          await filterSelect
            .selectOption(other, { timeout: 1500 })
            .catch(() => undefined);
        await settle(page, { firstWait: 100, cap: 250 });
      }
      const pageTwo = scope
        .locator(
          `a${outsideRows}, button${outsideRows}, [role=button]${outsideRows}`,
        )
        .filter({ hasText: /^\s*(2|next|next page)\s*$/i })
        .or(
          scope.locator(
            `[aria-label="Next" i], [aria-label*="next page" i], a[rel~="next"]`,
          ),
        )
        .first();
      if ((await pageTwo.count()) > 0 && (await pageTwo.isEnabled()))
        await pageTwo.click({ timeout: 1500 }).catch(() => undefined);
      await settle(page, { firstWait: 100, cap: 250 });
      if ((await sortedNow.count()) === 0)
        return {
          status: "not-applicable",
          reason: "No column is sorted in scope.",
        };
      const before = await state();
      // Remember which row is edited, by the text of its first cell, to find its place again.
      const rowKey = await edit.evaluate((element) => {
        const row = element.closest("tr, [role=row]");
        const cell = row?.querySelector("th, td, [role=cell], [role=gridcell]");
        return (cell?.textContent ?? "").replace(/\s+/g, " ").trim();
      });
      const rowIndex = (key: string) =>
        scope.evaluate((root, wanted) => {
          const rows = [
            ...root.querySelectorAll("tbody tr, [role=row]"),
          ].filter((row) => !row.querySelector("[role=columnheader]"));
          return rows.findIndex((row) =>
            (
              row.querySelector("th, td, [role=cell], [role=gridcell]")
                ?.textContent ?? ""
            )
              .replace(/\s+/g, " ")
              .trim()
              .startsWith(wanted),
          );
        }, key);
      const rowBefore = rowKey ? await rowIndex(rowKey) : -1;
      await edit.click({ timeout: 1500 });
      const field = page
        .locator(
          'dialog[open] input:not([type="hidden"]), [role="dialog"] input:not([type="hidden"]), tbody input[type="text"], [role=row] input[type="text"]',
        )
        .first();
      // The field is the edit form's arrival: wait for it (up to the old 300 ms) rather than for a fixed delay.
      await field
        .waitFor({ state: "attached", timeout: 300 })
        .catch(() => undefined);
      if ((await field.count()) === 0)
        return {
          status: "not-verified",
          reason: "Editing a row did not reveal a text field to change.",
        };
      await field.press("End");
      await field.pressSequentially(" ", { delay: 10 });
      const save = page
        .locator("button")
        .filter({ hasText: /^\s*(save|done|update|apply)/i })
        .first();
      await armSettle(page);
      if ((await save.count()) > 0) await save.click({ timeout: 1500 });
      else await page.keyboard.press("Enter");
      await settle(page, { firstWait: 400 });
      const after = await state();
      const findings: Finding[] = [];
      for (const key of ["sort", "page", "search"] as const)
        if (before[key] !== after[key])
          findings.push({
            message: `${key} changed from "${before[key]}" to "${after[key]}" after saving one row`,
          });
      for (const [name, value] of Object.entries(before.filters))
        if (name in after.filters && after.filters[name] !== value)
          findings.push({
            message: `filter ${name} changed from "${value}" to "${after.filters[name]}" after saving one row`,
          });
      if (rowBefore >= 0) {
        const rowAfter = await rowIndex(rowKey);
        if (rowAfter !== rowBefore)
          findings.push({
            message: `the edited row "${rowKey.slice(0, 30)}" moved from position ${rowBefore} to ${rowAfter === -1 ? "out of view" : rowAfter} after saving; limit 0 positions`,
          });
      }
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
  {
    id: "UI-253",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      const box = await searchBox(scope);
      if (!box)
        return {
          status: "not-applicable",
          reason: "No search box in scope.",
        };
      await box.focus();
      let typed = await box.inputValue();
      if (!typed) {
        await armSettle(page);
        await box.pressSequentially("rep", { delay: 20 });
        typed = "rep";
        await settle(page, { firstWait: 400, cap: 400 });
      }
      // The rule is about a field that shows suggestions: a listbox or options, or a box laid out
      // right under the field. A plain search form with no suggestion list has no Enter to steal.
      const hasSuggestions = await box.evaluate((field) => {
        const fieldBox = field.getBoundingClientRect();
        const shown = (element: Element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        if (
          [
            ...document.querySelectorAll('[role="option"], [role="listbox"]'),
          ].some(shown)
        )
          return true;
        return [...document.querySelectorAll<HTMLElement>("body *")].some(
          (element) => {
            if (element === field || element.contains(field)) return false;
            const style = getComputedStyle(element);
            if (style.position !== "absolute" && style.position !== "fixed")
              return false;
            const rect = element.getBoundingClientRect();
            const overlap =
              Math.min(rect.right, fieldBox.right) -
              Math.max(rect.left, fieldBox.left);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              overlap >= fieldBox.width / 2 &&
              rect.top >= fieldBox.bottom - 2 &&
              rect.top <= fieldBox.bottom + 40 &&
              element.children.length >= 2
            );
          },
        );
      });
      if (!hasSuggestions)
        return {
          status: "not-applicable",
          reason:
            "No suggestion list appears under the search field, so Enter has no suggestion to take.",
        };
      const requests: string[] = [];
      const record = (request: { url(): string }) =>
        requests.push(request.url());
      const urlBefore = page.url();
      page.on("request", record);
      try {
        await armSettle(page);
        await page.keyboard.press("Enter");
        await settle(page, { firstWait: 300, cap: 500 });
      } finally {
        page.off("request", record);
      }
      const findings: Finding[] = [];
      const navigated = page.url() !== urlBefore;
      if (navigated) {
        const decoded = decodeQuery(page.url());
        if (!decoded.toLowerCase().includes(typed.trim().toLowerCase()))
          findings.push({
            message: `Enter navigated to "${decoded}", which does not carry the typed text "${typed}"`,
          });
      } else {
        const state = await box.evaluate((element) => ({
          value:
            (element as HTMLInputElement).value ?? element.textContent ?? "",
          active: element.getAttribute("aria-activedescendant"),
        }));
        if (state.value.trim() !== typed.trim())
          findings.push({
            message: `Enter replaced the typed text "${typed}" with "${state.value}"; the submitted query must equal the typed text`,
          });
        if (state.active)
          findings.push({
            message: `aria-activedescendant="${state.active}" is set without any arrow key press`,
          });
        const searches = requests.filter((url) =>
          /[?&](q|query|search|term)=/i.test(url),
        );
        if (
          searches.length > 0 &&
          !searches.some((url) =>
            decodeQuery(url).toLowerCase().includes(typed.trim().toLowerCase()),
          )
        )
          findings.push({
            message: `the request sent on Enter does not carry the typed text "${typed}"`,
          });
        // Second half of the rule: with a suggestion highlighted by ArrowDown, Enter submits that
        // suggestion. It runs only when the field really shows a list of options to arrow through.
        await armSettle(page);
        await box.fill(typed);
        await settle(page, { firstWait: 300, cap: 400 });
        if ((await scope.locator('[role="option"]:visible').count()) > 0) {
          await box.press("ArrowDown");
          await page.waitForTimeout(150);
          const highlighted = await box.evaluate((element) => {
            const id = element.getAttribute("aria-activedescendant");
            const described = id ? document.getElementById(id) : null;
            const focused = document.activeElement?.closest("[role=option]");
            const marked = document.querySelector(
              '[role="option"][aria-selected="true"]',
            );
            return (described ?? focused ?? marked)?.textContent?.trim() ?? "";
          });
          if (!highlighted) {
            findings.push({
              message:
                "ArrowDown highlights no suggestion (no aria-activedescendant, focused option or selected option)",
            });
          } else {
            const urlAfterArrow = page.url();
            const sent: string[] = [];
            const note = (request: { url(): string }) =>
              sent.push(request.url());
            page.on("request", note);
            try {
              await armSettle(page);
              await box.press("Enter");
              await settle(page, { firstWait: 300, cap: 500 });
            } finally {
              page.off("request", note);
            }
            const wanted = highlighted.toLowerCase();
            const value = await box
              .inputValue()
              .then((text) => text.trim().toLowerCase())
              .catch(() => "");
            const submitted =
              value === wanted ||
              (page.url() !== urlAfterArrow &&
                decodeQuery(page.url()).toLowerCase().includes(wanted)) ||
              sent.some((url) =>
                decodeQuery(url).toLowerCase().includes(wanted),
              );
            if (!submitted)
              findings.push({
                message: `after ArrowDown highlighted "${highlighted.slice(0, 30)}", Enter submitted "${value.slice(0, 30)}" instead of the highlighted suggestion`,
              });
          }
        }
      }
      return findings.length > 0
        ? { status: "fail", findings }
        : { status: "pass" };
    },
  },
];

export const probes: Probe[] = probesWithoutCleanup.map(withCleanup);
