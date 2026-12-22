import type { CDPSession, Locator, Page } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
}

/** Runs `work` at the given viewport size, then restores the previous size. */
async function atViewport<T>(
  page: Page,
  size: { width: number; height: number },
  work: () => Promise<T>,
): Promise<T> {
  const previous = page.viewportSize();
  await page.setViewportSize(size);
  try {
    return await work();
  } finally {
    if (previous) await page.setViewportSize(previous);
  }
}

/** A structural CSS path that finds the same element again in a fresh load of the same document. */
async function structuralPath(scope: Locator): Promise<string> {
  return scope.evaluate((element) => {
    const parts: string[] = [];
    for (
      let node: Element | null = element;
      node && node !== document.documentElement;
      node = node.parentElement
    ) {
      if (node === document.body) {
        parts.unshift("body");
        break;
      }
      const siblings = node.parentElement
        ? [...node.parentElement.children]
        : [];
      parts.unshift(
        `${node.tagName.toLowerCase()}:nth-child(${siblings.indexOf(node) + 1})`,
      );
    }
    return parts.join(" > ");
  });
}

/**
 * Loads `page`'s URL in a fresh mobile browser context (touch, `isMobile`, no cookies or storage, which also makes
 * `(hover: none)` true) and runs `work` against the counterpart of `scope`. Returns null when the browser that owns
 * `page` cannot open a second context. The context is closed afterwards.
 */
async function inMobileContext<T>(
  page: Page,
  scope: Locator,
  size: { width: number; height: number },
  work: (mobilePage: Page, mobileScope: Locator) => Promise<T>,
): Promise<T | null> {
  const browser = page.context().browser();
  if (!browser) return null;
  const path = await structuralPath(scope);
  const context = await browser.newContext({
    viewport: size,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  try {
    const mobile = await context.newPage();
    await mobile.goto(page.url(), { waitUntil: "load" });
    await mobile
      .waitForLoadState("networkidle", { timeout: 3000 })
      .catch(() => undefined);
    return await work(mobile, mobile.locator(path).first());
  } finally {
    await context.close();
  }
}

export const probes: Probe[] = [
  {
    id: "UI-121",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The check needs a touch context where (hover: none) is true, which the headless desktop stage is not, and the specimen's rows hold no button element in either variant (its hover-only action is simply absent and the fixed one is a span), so there is no control to measure.",
    },
    async run({ page, scope }) {
      const outcome = await inMobileContext(
        page,
        scope,
        { width: 390, height: 844 },
        async (mobile, mobileScope) => {
          const hoverNone = await mobile.evaluate(
            () => matchMedia("(hover: none)").matches,
          );
          if (!hoverNone) return { hoverNone } as const;
          const measured = await mobileScope.evaluate((root) => {
            // Data rows only: not navigation, menu or tab lists, whose items are not rows of records.
            const listSelector = "tbody tr, [role=row], li, [role=listitem]";
            const controlSelector = "button, [role=button], input[type=button]";
            // Rows that are not list or table markup: blocks that repeat under one parent with the same tag and class
            // (a card grid, a list built from divs) and each hold a control.
            const repeated = (element: HTMLElement) => {
              const parent = element.parentElement;
              if (
                !parent ||
                !element.className ||
                !element.querySelector(controlSelector)
              )
                return false;
              const signature = `${element.tagName}.${element.className}`;
              return (
                [...parent.children].filter(
                  (sibling) =>
                    `${sibling.tagName}.${sibling.className}` === signature,
                ).length >= 2
              );
            };
            const blocks = [
              ...root.querySelectorAll<HTMLElement>("div, article, section"),
            ].filter(
              (block) =>
                repeated(block) &&
                !block.querySelector(listSelector) &&
                !block.closest(listSelector),
            );
            const rows = [
              ...root.querySelectorAll<HTMLElement>(listSelector),
              // Outermost blocks only, so a row's own cells are not judged as rows.
              ...blocks.filter(
                (block) =>
                  !blocks.some(
                    (other) => other !== block && other.contains(block),
                  ),
              ),
            ].filter(
              (row) =>
                // A whole row that is transparent or hidden (an inactive slide or panel) is not a row of records.
                row.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }) &&
                !row.closest(
                  "nav, [role=navigation], [role=menu], [role=menubar], [role=tablist], [role=listbox], [role=tree], [role=toolbar]",
                ) &&
                !row.querySelector("th") &&
                !row.parentElement?.closest(
                  "li, tr, [role=row], [role=listitem]",
                ),
            );
            const hiddenByDesign =
              "[hidden], [aria-hidden=true], dialog, [role=dialog], [role=alertdialog], [role=menu], template, details:not([open]) > :not(summary)";
            const findings: { message: string; element: string }[] = [];
            for (const row of rows) {
              const controls = [
                ...row.querySelectorAll<HTMLElement>(
                  "button, [role=button], input[type=button]",
                ),
              ].filter((control) => !control.closest(hiddenByDesign));
              if (controls.length === 0) continue;
              const sizes = controls.map((control) => {
                const rect = control.getBoundingClientRect();
                const visible = control.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                });
                return { visible, width: rect.width, height: rect.height };
              });
              const usable = sizes.some(
                (entry) =>
                  entry.visible && entry.width >= 24 && entry.height >= 24,
              );
              if (!usable) {
                const best = sizes.reduce((a, b) =>
                  a.width * a.height >= b.width * b.height ? a : b,
                );
                findings.push({
                  message: `row has ${controls.length} action control(s) but none is displayed, opaque and at least 24x24 CSS px without hover (largest: ${best.width.toFixed(0)}x${best.height.toFixed(0)}, ${best.visible ? "visible" : "hidden or transparent"})`,
                  element: `${row.tagName.toLowerCase()}: ${(row.textContent ?? "").trim().slice(0, 30)}`,
                });
              }
            }
            return { rows: rows.length, findings };
          });
          return { hoverNone, ...measured } as const;
        },
      );
      if (outcome === null)
        return {
          status: "not-verified",
          reason:
            "A second, touch-enabled browser context could not be opened from this page's browser.",
        };
      if (!outcome.hoverNone)
        return {
          status: "not-verified",
          reason:
            "(hover: none) did not match in the isMobile and hasTouch context, so hover-only actions cannot be told from visible ones.",
        };
      if (outcome.rows === 0)
        return {
          status: "not-applicable",
          reason: "No list or table rows in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-124",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen draws a fake keyboard and a div styled as a field; there is no input element whose type and inputmode the probe can read.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const validTokens = new Set(
          "off on name honorific-prefix given-name additional-name family-name honorific-suffix nickname username new-password current-password one-time-code organization-title organization street-address address-line1 address-line2 address-line3 address-level4 address-level3 address-level2 address-level1 country country-name postal-code cc-name cc-given-name cc-additional-name cc-family-name cc-number cc-exp cc-exp-month cc-exp-year cc-csc cc-type transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url photo tel tel-country-code tel-national tel-area-code tel-local tel-local-prefix tel-local-suffix tel-extension email impp webauthn".split(
            " ",
          ),
        );
        const sections = new Set([
          "home",
          "work",
          "mobile",
          "fax",
          "pager",
          "shipping",
          "billing",
        ]);
        const inputs = root.querySelectorAll<HTMLInputElement>(
          "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=file]):not([type=range])",
        );
        const findings: { message: string; element: string }[] = [];
        let count = 0;
        for (const input of inputs) {
          if (input.disabled || !input.checkVisibility()) continue;
          const labelText = [...(input.labels ?? [])]
            .map((label) => label.textContent ?? "")
            .join(" ");
          const description = [
            input.name,
            input.id,
            input.autocomplete,
            input.getAttribute("aria-label") ?? "",
            input.placeholder,
            labelText,
          ].join(" ");
          const label = `input${input.name ? `[name=${input.name}]` : input.id ? `#${input.id}` : ""}`;
          const autocomplete = (
            input.getAttribute("autocomplete") ?? ""
          ).toLowerCase();
          const inputmode = (
            input.getAttribute("inputmode") ?? ""
          ).toLowerCase();
          const tokens = autocomplete.split(/\s+/).filter(Boolean);
          const checkable = tokens.filter(
            (token) => !sections.has(token) && !token.startsWith("section-"),
          );
          const matched = (pattern: RegExp) => pattern.test(description);
          // A card's security code (CVC) is numeric but is not a one-time code; "code" alone is too ambiguous
          // (promo, invite and access codes are free text), so a one-time code needs OTP wording or its token.
          const isCardSecurityCode =
            tokens.includes("cc-csc") ||
            matched(/\b(cvv|cvc|cid)\b|cc-csc|card (security|verification)/i);
          // A bare "code" field is a one-time code when it is sized like one ("6-digit code", maxlength 4 to 8) and is not
          // a promo, postal, access or similar free-form code.
          const sizedLikeCode =
            matched(/\bcode\b/i) &&
            !matched(
              /promo|coupon|discount|voucher|referral|invite|gift|access|redeem|reward|zip|postal|area|country|language|source|vat|tracking|order|booking|reservation|confirmation (number|no)/i,
            ) &&
            (matched(/\b(\d|four|five|six|seven|eight)[-\s]?digit/i) ||
              (input.maxLength >= 4 && input.maxLength <= 8));
          const isCode =
            !isCardSecurityCode &&
            (tokens.includes("one-time-code") ||
              sizedLikeCode ||
              matched(
                /\botp\b|one[-_ ]?time|(verification|verify|authenticat\w*|auth|confirmation|login|sign[-\s]?in|sms|text|security|2fa|mfa)[-_ ]?code|\b(2fa|mfa)\b|passcode/i,
              ));
          const isPhone = matched(/phone|\btel\b|\bmobile\b|\bcell\b/i);
          const isNumeric = matched(
            /\bpin\b|\bzip|postal|card[-_ ]?number|cc-number/i,
          );
          if (
            !isCode &&
            !isPhone &&
            !isNumeric &&
            !tokens.some((token) => token.length > 0)
          )
            continue;
          if (!isCode && !isPhone && !isNumeric) {
            // Not one of the three kinds, but axe's autocomplete-valid still applies to whatever it declares.
            count += 1;
            const unknown = checkable.find((token) => !validTokens.has(token));
            if (unknown)
              findings.push({
                message: `autocomplete token "${unknown}" is not valid (autocomplete-valid)`,
                element: label,
              });
            continue;
          }
          count += 1;
          if (isCode) {
            if (inputmode !== "numeric")
              findings.push({
                message: `one-time-code field has inputmode "${inputmode}", not numeric`,
                element: label,
              });
            if (!tokens.includes("one-time-code"))
              findings.push({
                message: `one-time-code field has autocomplete "${autocomplete}", not one-time-code`,
                element: label,
              });
          } else if (isPhone) {
            if (input.type !== "tel" && inputmode !== "tel")
              findings.push({
                message: `phone field has type "${input.type}" and inputmode "${inputmode}", neither tel`,
                element: label,
              });
          } else if (inputmode !== "numeric") {
            findings.push({
              message: `numeric-only field has inputmode "${inputmode}", not numeric`,
              element: label,
            });
          }
          const unknown = checkable.find((token) => !validTokens.has(token));
          if (unknown)
            findings.push({
              message: `autocomplete token "${unknown}" is not valid (autocomplete-valid)`,
              element: label,
            });
        }
        return { count, findings };
      });
      if (outcome.count === 0)
        return {
          status: "not-applicable",
          reason: "No code, phone, PIN, postal or card-number field in scope.",
        };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-125",
    tier: "dom",
    isolatedPage: { hasTouch: true },
    calibration: {
      representable: false,
      reason:
        "The specimen's fields are divs, not input elements, and the defect is a transform: scale() zoom inside a drawn phone, so no control has a computed font-size to read.",
    },
    async run({ page, scope }) {
      const original = await page.evaluate(() => ({ coarse: matchMedia("(pointer: coarse)").matches, touches: navigator.maxTouchPoints }));
      if (!original.coarse && original.touches > 0) return { status: "not-verified", reason: "Cannot restore this mixed pointer and touch configuration after emulation." };
      let session: CDPSession | undefined;
      let emulated = false;
      try {
        if (!original.coarse) {
          try {
            session = await page.context().newCDPSession(page);
            await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
            emulated = true;
          } catch {
            return { status: "not-verified", reason: "Cannot emulate a coarse pointer on this page." };
          }
          if (!await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) return { status: "not-verified", reason: "Touch emulation did not produce a coarse pointer." };
        }
        const outcome = await atViewport(page, { width: 390, height: 844 }, () =>
        scope.evaluate((root) => {
          const controls = root.querySelectorAll<HTMLElement>(
            "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=color]), select, textarea",
          );
          const findings: { message: string; element: string }[] = [];
          let count = 0;
          for (const control of controls) {
            if (!control.checkVisibility()) continue;
            count += 1;
            const size = parseFloat(getComputedStyle(control).fontSize);
            if (size < 16)
              findings.push({
                message: `computed font-size ${size}px < 16px`,
                element: `${control.tagName.toLowerCase()}${(control as HTMLInputElement).name ? `[name=${(control as HTMLInputElement).name}]` : ""}`,
              });
          }
          return { count, findings };
        }),
      );
        if (outcome.count === 0)
          return {
            status: "not-applicable",
            reason: "No visible text input, select or textarea in scope.",
          };
        return verdict(outcome.findings);
      } finally {
        if (session) {
          try {
            if (emulated) await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
          } finally { await session.detach(); }
        }
      }
    },
  },
  {
    id: "UI-128",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen map is a static drawing with no gesture handling, and the check needs a real scrollable page, a touch emulation session, and a one-finger swipe.",
    },
    async run({ page, scope }) {
      const mapSelector =
        'iframe[src*="maps" i], iframe[src*="mapbox" i], iframe[src*="openstreetmap" i], [class*="leaflet-container"], [class*="mapboxgl-map"], [class*="gm-style"], [class~="map"], [id="map"]';
      // Maps that carry no library class or provider address are found by the word "map" in an id, class, label or
      // title ("venue-map", "map-container", an iframe titled "Map of the venue"), but not "sitemap" or "heatmap".
      const weakMapSelector =
        '[id*="map" i], [class*="map" i], [aria-label*="map" i], iframe[title*="map" i], [role=application]';
      const namedLikeMap =
        /(^|[^a-z])map($|[^a-z])|^map|mapbox|mapkit|mapview/i;
      // The first match that is actually a map-sized box (a class named "map" is also given to icons and markers).
      let map: Locator | null = null;
      for (const selector of [mapSelector, weakMapSelector]) {
        for (const candidate of await scope.locator(selector).all()) {
          const box = await candidate.boundingBox();
          if (!box || box.width < 150 || box.height < 100) continue;
          if (
            selector === weakMapSelector &&
            !(await candidate.evaluate((element, pattern) => {
              const label = [
                element.id,
                String(element.getAttribute("class") ?? ""),
                element.getAttribute("aria-label") ?? "",
                element.getAttribute("title") ?? "",
              ].join(" ");
              return (
                !/^(A|NAV|UL|OL|LI|TABLE|SELECT|INPUT|BUTTON|IMG|PICTURE|SVG)$/i.test(
                  element.tagName,
                ) &&
                (new RegExp(pattern, "i").test(label) ||
                  element.getAttribute("role") === "application")
              );
            }, namedLikeMap.source))
          )
            continue;
          map = candidate;
          break;
        }
        if (map) break;
      }
      if (!map)
        return {
          status: "not-applicable",
          reason: "No embedded map in scope.",
        };
      const mapTarget = map;
      const session = await page.context().newCDPSession(page);
      try {
        return await atViewport(page, { width: 390, height: 844 }, async () => {
          await session.send("Emulation.setTouchEmulationEnabled", {
            enabled: true,
            maxTouchPoints: 1,
          });
          // Put the top of the map near the top of the screen, then make sure there is page left to scroll to.
          await mapTarget.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            window.scrollTo(0, Math.max(0, window.scrollY + rect.top - 100));
          });
          const remaining = await page.evaluate(
            () =>
              document.documentElement.scrollHeight -
              window.innerHeight -
              window.scrollY,
          );
          if (remaining < 120) {
            return {
              status: "not-verified" as const,
              reason: `Only ${Math.round(remaining)}px of page remains to scroll past the map at 390x844, so a 100px scroll cannot be told from a trapped gesture.`,
            };
          }
          // Start the swipe inside the map, near its lower edge, so the whole upward drag begins on the map.
          const point = await mapTarget.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const bottom = Math.min(rect.bottom, window.innerHeight);
            const top = Math.max(rect.top, 0);
            return {
              x: rect.left + rect.width / 2,
              y: Math.max(top + 4, bottom - 12),
            };
          });
          const before = await page.evaluate(() => window.scrollY);
          const touch = (
            type: "touchStart" | "touchMove" | "touchEnd",
            y: number,
          ) =>
            session.send("Input.dispatchTouchEvent", {
              type,
              touchPoints: type === "touchEnd" ? [] : [{ x: point.x, y }],
            });
          await touch("touchStart", point.y);
          for (let step = 1; step <= 10; step += 1) {
            await touch("touchMove", point.y - step * 20);
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
          await touch("touchEnd", point.y - 200);
          await page.waitForTimeout(300);
          const delta = (await page.evaluate(() => window.scrollY)) - before;
          return delta >= 100
            ? { status: "pass" as const }
            : {
                status: "fail" as const,
                findings: [
                  {
                    message: `window.scrollY moved ${delta}px after a 200px one-finger swipe starting on the map (need >= 100px)`,
                  },
                ],
              };
        });
      } finally {
        await session
          .send("Emulation.setTouchEmulationEnabled", { enabled: false })
          .catch(() => undefined);
        await session.detach().catch(() => undefined);
      }
    },
  },
  {
    id: "UI-129",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The specimen's email fields are divs showing text, so there is no input element with type, autocapitalize or spellcheck attributes to read.",
    },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const inputs = root.querySelectorAll<HTMLInputElement>(
          "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=file]):not([type=password])",
        );
        const findings: { message: string; element: string }[] = [];
        let count = 0;
        for (const input of inputs) {
          if (input.disabled || !input.checkVisibility()) continue;
          const labelText = [...(input.labels ?? [])]
            .map((label) => label.textContent ?? "")
            .join(" ");
          const description = [
            input.name,
            input.id,
            input.getAttribute("autocomplete") ?? "",
            labelText,
            input.getAttribute("aria-label") ?? "",
          ].join(" ");
          if (input.type !== "email" && !/e-?mail/i.test(description)) continue;
          count += 1;
          const label = `input${input.name ? `[name=${input.name}]` : input.id ? `#${input.id}` : ""}`;
          // A single "email or username" or "email or phone" box cannot be type="email", and signs in with "username".
          const mixed =
            /e-?mail\s*(or|\/|,)\s*(user ?name|user ?id|phone|mobile|login|account)|(user ?name|user ?id|phone|mobile|login|account)\s*(or|\/|,)\s*e-?mail/i.test(
              `${labelText} ${input.getAttribute("aria-label") ?? ""} ${input.placeholder}`,
            );
          const capitalize = input.getAttribute("autocapitalize");
          const tokens = (input.getAttribute("autocomplete") ?? "")
            .toLowerCase()
            .split(/\s+/)
            .filter(
              (token) =>
                token &&
                token !== "webauthn" &&
                !token.startsWith("section-") &&
                !["home", "work", "shipping", "billing"].includes(token),
            );
          const autocomplete = tokens.join(" ");
          if (input.type !== "email" && !mixed)
            findings.push({
              message: `type is "${input.type}", not email`,
              element: label,
            });
          if (capitalize !== "none" && capitalize !== "off")
            findings.push({
              message: `autocapitalize is ${capitalize === null ? "absent" : `"${capitalize}"`}, not none or off`,
              element: label,
            });
          if (
            input.spellcheck !== false ||
            input.getAttribute("spellcheck") !== "false"
          )
            findings.push({
              message: `spellcheck is not "false"`,
              element: label,
            });
          if (autocomplete !== "email" && autocomplete !== "username")
            findings.push({
              message: `autocomplete is ${input.hasAttribute("autocomplete") ? `"${input.getAttribute("autocomplete")}"` : "absent"}, not email or username`,
              element: label,
            });
        }
        return { count, findings };
      });
      if (outcome.count === 0)
        return { status: "not-applicable", reason: "No email field in scope." };
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-130",
    tier: "dom",
    calibration: {
      representable: false,
      reason:
        "The check opens the page at 375x812 in a fresh mobile context and reads the page's main h1; the specimen is a drawn phone whose headings are b elements, with no h1 and no real viewport.",
    },
    async run({ page, mode }) {
      const measure = (target: Page) =>
        target.evaluate((requestedUrl) => {
          window.scrollTo(0, 0);
          // A URL can request a search surface directly. Verify the requested
          // query, keyboard focus and list ownership before measuring that surface.
          const field = document.activeElement;
          const modal = field?.closest("dialog:modal");
          const list = document.getElementById(field?.getAttribute("aria-controls") ?? "");
          const requested = field instanceof HTMLInputElement && field.value &&
            [...new URL(requestedUrl).searchParams.values()].includes(field.value) &&
            field.matches('[role=combobox][aria-expanded=true]') && modal && list &&
            modal.contains(list) && list.matches("[role=listbox]");
          const heading = requested ? field : [
            ...document.querySelectorAll<HTMLElement>(
              "main h1, [role=main] h1, h1, [role=heading][aria-level='1']",
            ),
          ].find(
            (element) =>
              element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
              element.getBoundingClientRect().width > 0 &&
              !(element.offsetWidth <= 1 && element.offsetHeight <= 1 && getComputedStyle(element).overflow === "hidden"),
          );
          if (!heading) return null;
          const rect = heading.getBoundingClientRect();
          const inside =
            rect.top >= 0 &&
            rect.left >= 0 &&
            rect.bottom <= window.innerHeight &&
            rect.right <= window.innerWidth;
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          return {
            box: `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)} in ${window.innerWidth}x${window.innerHeight}`,
            inside,
            covered: !hit || !(hit === heading || heading.contains(hit)),
            coveredBy: hit
              ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""}`
              : "nothing",
            overflow: requested ? getComputedStyle(modal).overflow : getComputedStyle(document.body).overflow,
            requested: Boolean(requested),
          };
        }, page.url());
      // A first visit on a phone: a fresh context (no cookies, so any first-visit prompt appears) with touch and
      // isMobile set, where script-driven interstitials run at load. A page already open at 1280px would not show them.
      let outcome: Awaited<ReturnType<typeof measure>> | undefined;
      if (mode === "page" && page.context().browser()) {
        const browser = page.context().browser()!;
        const context = await browser.newContext({
          viewport: { width: 375, height: 812 },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 2,
        });
        try {
          // The page's timers run on a controlled clock, so a prompt scheduled seconds after load fires on demand.
          await context.clock.install();
          const mobile = await context.newPage();
          await mobile.goto(page.url(), { waitUntil: "load" });
          await mobile
            .waitForLoadState("networkidle", { timeout: 3000 })
            .catch(() => undefined);
          // A "Get the app" prompt often appears a few seconds after load; do not click anything, only look.
          await mobile.clock.runFor(3000);
          // A prompt shown by a delayed CSS animation runs on the document timeline, not the fake clock; move it along too.
          await mobile.evaluate((milliseconds) => {
            for (const animation of document.getAnimations()) {
              try {
                animation.currentTime =
                  Number(animation.currentTime ?? 0) + milliseconds;
              } catch {
                /* an animation that cannot be moved is left where it is */
              }
            }
          }, 3000);
          await mobile.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                ),
              ),
          );
          outcome = await measure(mobile);
        } finally {
          await context.close();
        }
      } else {
        outcome = await atViewport(page, { width: 375, height: 812 }, () =>
          measure(page),
        );
      }
      if (!outcome)
        return {
          status: "not-applicable",
          reason: "No visible primary heading on the page.",
        };
      const findings: Finding[] = [];
      if (!outcome.inside)
        findings.push({
          message: `the h1 bounding box (${outcome.box}) is not inside the 375x812 viewport`,
        });
      if (outcome.covered)
        findings.push({
          message: `elementFromPoint at the h1 center returns ${outcome.coveredBy}, not the heading`,
        });
      if (!outcome.requested && outcome.overflow === "hidden")
        findings.push({ message: "document.body computed overflow is hidden" });
      return verdict(findings);
    },
  },
];
