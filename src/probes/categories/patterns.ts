import type { Locator } from "playwright";
import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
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

export const probes: Probe[] = [
  {
    id: "UI-092",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const consent =
          /consent|newsletter|marketing|subscribe|share|promo|offers?\b|partners?\b|updates?\b|opt[-_ ]?in|sms|third[-_ ]part/i;
        const findings: { message: string; element: string }[] = [];
        let count = 0;
        // A radio whose own label declines ("No thanks", "Never") is the safe default, not a pre-ticked consent.
        const declines =
          /^\s*(no\b|never\b|none\b|decline|do not|don['’]t|opt[- ]?out|off\b|unsubscribe)/i;
        const inputs = root.querySelectorAll<HTMLInputElement>(
          "input[type=checkbox], input[type=radio]",
        );
        for (const input of inputs) {
          if (input.disabled || input.required) continue;
          const labelledBy = (input.getAttribute("aria-labelledby") ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ");
          const labelText = [
            ...[...(input.labels ?? [])].map(
              (label) => label.textContent ?? "",
            ),
            labelledBy,
          ]
            .join(" ")
            .trim();
          const description = [
            input.name,
            input.id,
            input.getAttribute("aria-label") ?? "",
            labelText,
          ].join(" ");
          if (!consent.test(description)) continue;
          if (input.type === "radio" && declines.test(labelText)) continue;
          count += 1;
          if (input.checked || input.defaultChecked) {
            findings.push({
              message: `optional consent input is checked on load (checked ${input.checked}, defaultChecked ${input.defaultChecked}): "${labelText.trim().slice(0, 60)}"`,
              element: `input[type=${input.type}]${input.name ? `[name=${input.name}]` : ""}`,
            });
          }
        }
        return { count, findings };
      });
      if (outcome.count === 0) {
        return {
          status: "not-applicable",
          reason: "No optional consent checkbox or radio in scope.",
        };
      }
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-094",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen is a static price card with a fake timer string; the check advances the page clock an hour and compares the remaining time, which a static stage cannot do.",
    },
    async run({ page, scope, mode }) {
      try {
        await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed.",
        };
      }
      // Self-contained, so the same function can read the countdown on this page and on a fresh visitor's copy of it.
      const readCountdownIn = (root: Element) => {
        const text = (root as HTMLElement).innerText ?? "";
        const context = /ends|left|remaining|expires|hurry|offer|sale|deal/i;
        for (const line of text.split("\n")) {
          if (!context.test(line)) continue;
          // "02:15:30" or "15:30" (hours:minutes:seconds or minutes:seconds), but not a clock time such as "11:59 PM".
          const clock =
            /(?<![\d:])(\d{1,3}):(\d{2})(?::(\d{2}))?(?![\d:])(?!\s?[ap]\.?m\b)/i.exec(
              line,
            );
          if (clock) {
            const parts = clock.slice(1).filter(Boolean).map(Number);
            const seconds =
              parts.length === 3
                ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
                : parts[0]! * 60 + parts[1]!;
            return { line: line.trim(), seconds, now: Date.now() };
          }
          // "2h 15m 30s" or "15m 30s".
          const units =
            /(?:(\d+)\s*h(?:ours?|rs?)?\b)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?\b)\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?\b)?/i.exec(
              line,
            );
          if (units && (units[1] || units[2])) {
            const seconds =
              Number(units[1] ?? 0) * 3600 +
              Number(units[2] ?? 0) * 60 +
              Number(units[3] ?? 0);
            return { line: line.trim(), seconds, now: Date.now() };
          }
        }
        return null;
      };
      const readCountdown = () => scope.evaluate(readCountdownIn);
      const claimText = await scope.evaluate((root) => {
        const text = (root as HTMLElement).innerText ?? "";
        return (
          /\b\d+\s+(people|others|shoppers|customers|users)\s+(are\s+)?(viewing|watching|looking)\b/i.exec(
            text,
          )?.[0] ?? null
        );
      });
      const findings: Finding[] = [];
      let before = await readCountdown();
      if (before) {
        // A countdown ticks; a static "ends 11:59" label does not, and cannot be told apart from a fake by an hour jump.
        await page.clock.runFor(61_000);
        const ticked = await readCountdown();
        if (!ticked || ticked.seconds === before.seconds) before = null;
        else before = ticked;
      }
      if (before) {
        await page.clock.fastForward(3_600_000);
        await page.clock.runFor(2000);
        const after = await readCountdown();
        if (after && after.seconds > 0) {
          const drop = before.seconds - after.seconds;
          if (Math.abs(drop - 3600) > 60) {
            findings.push({
              message: `countdown "${before.line}" showed ${before.seconds}s, then ${after.seconds}s an hour later (dropped ${drop}s, expected 3600s +/- 60s)`,
            });
          }
        }
      }
      if (before && findings.length === 0) {
        // A timer that starts at fifteen minutes on every load and stops at zero looks finished an hour later, so
        // the same hour is also checked on a fresh load: a real deadline keeps counting down from where it was.
        try {
          await page.reload();
          const reloaded = await readCountdown();
          if (reloaded && reloaded.seconds > 0) {
            const elapsed = (reloaded.now - before.now) / 1000;
            const drop = before.seconds - reloaded.seconds;
            if (Math.abs(drop - elapsed) > 60) {
              findings.push({
                message: `countdown "${before.line}" showed ${before.seconds}s, then ${reloaded.seconds}s on a fresh load ${Math.round(elapsed)}s later (dropped ${drop}s, expected ${Math.round(elapsed)}s +/- 60s), so it restarts on every visit`,
              });
            }
          }
        } catch {
          /* the reload failed; the in-page comparison above stands */
        }
      }
      let randomNearClaim = false;
      if (mode === "page") {
        randomNearClaim = await page.evaluate(async () => {
          const sources: string[] = [];
          for (const script of document.scripts) {
            if (script.src) {
              try {
                if (new URL(script.src).origin === location.origin)
                  sources.push(await (await fetch(script.src)).text());
              } catch {
                /* cross-origin or unavailable */
              }
            } else sources.push(script.textContent ?? "");
          }
          const claim = /viewing|watching|left in stock/i;
          for (const source of sources) {
            const lines = source.split("\n");
            for (let index = 0; index < lines.length; index += 1) {
              if (!lines[index]!.includes("Math.random")) continue;
              const nearby = lines.slice(Math.max(0, index - 10), index + 11);
              // A minified bundle is a few enormous lines, where "within 10 lines" would mean the whole file.
              // There, look 400 characters either side of each Math.random instead.
              if (nearby.join("\n").length > 4000) {
                const line = lines[index]!;
                let from = line.indexOf("Math.random");
                while (from !== -1) {
                  if (
                    claim.test(line.slice(Math.max(0, from - 400), from + 400))
                  )
                    return true;
                  from = line.indexOf("Math.random", from + 1);
                }
                continue;
              }
              if (nearby.some((line) => claim.test(line))) return true;
            }
          }
          return false;
        });
        if (randomNearClaim)
          findings.push({
            message:
              "Math.random sits within 10 lines of text matching /viewing|watching|left in stock/i",
          });
      }
      // A deadline kept in storage or a cookie restarts for every new visitor, and a reload in this same browser would
      // never show it. Two fresh contexts, an hour apart on the page clock, show whether the offer itself ends at a fixed
      // moment: the second visitor must see about an hour less, or an ended offer.
      let freshCountdown = false;
      const browser = page.context().browser();
      if (mode === "page" && browser && findings.length === 0) {
        const path = await structuralPath(scope);
        const visit = async (time: Date, wait: number) => {
          const context = await browser.newContext();
          try {
            await context.clock.install({ time });
            const fresh = await context.newPage();
            await fresh.goto(page.url(), { waitUntil: "load" });
            const read = () =>
              fresh.locator(path).first().evaluate(readCountdownIn);
            const first = await read();
            if (first && wait > 0) await fresh.clock.runFor(wait);
            return { first, later: first && wait > 0 ? await read() : null };
          } finally {
            await context.close();
          }
        };
        try {
          const start = new Date("2026-01-01T12:00:00Z");
          const firstVisitor = await visit(start, 61_000);
          // Only a countdown that moves counts; a static "ends 11:59" label cannot be told from a fake by an hour jump.
          if (
            firstVisitor.first &&
            firstVisitor.later &&
            firstVisitor.later.seconds !== firstVisitor.first.seconds
          ) {
            freshCountdown = true;
            const hourLater = await visit(
              new Date(start.getTime() + 3_600_000),
              0,
            );
            if (hourLater.first && hourLater.first.seconds > 0) {
              const elapsed =
                (hourLater.first.now - firstVisitor.first.now) / 1000;
              const drop = firstVisitor.first.seconds - hourLater.first.seconds;
              if (Math.abs(drop - elapsed) > 60)
                findings.push({
                  message: `countdown "${firstVisitor.first.line}" showed ${firstVisitor.first.seconds}s to one visitor and ${hourLater.first.seconds}s to a fresh visitor ${Math.round(elapsed)}s later (dropped ${drop}s, expected ${Math.round(elapsed)}s +/- 60s), so the deadline is set per visitor and not by the offer`,
                });
            }
          }
        } catch {
          /* a second browser context could not be opened; the in-page comparisons above stand */
        }
      }
      if (!before && !freshCountdown && !claimText && !randomNearClaim) {
        return {
          status: "not-applicable",
          reason: "No countdown or live-viewer claim found in scope.",
        };
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-096",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's popup is an absolutely positioned div (not a dialog or fixed overlay) inside a small stage, and the check advances a page clock and looks at the viewport center.",
    },
    async run({ page, scope, mode }) {
      try {
        await page.clock.install();
        await page.reload();
        await page.clock.runFor(10_000);
        // A popup brought in by a delayed CSS animation runs on the document timeline, not the fake clock; move it along too.
        await page.evaluate((milliseconds) => {
          for (const animation of document.getAnimations()) {
            try {
              animation.currentTime =
                Number(animation.currentTime ?? 0) + milliseconds;
            } catch {
              /* an animation that cannot be moved is left where it is */
            }
          }
        }, 10_000);
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed.",
        };
      }
      const findings = await scope.evaluate((root, isPage) => {
        const found: { message: string; element: string }[] = [];
        const dialogs = root.querySelectorAll<HTMLElement>(
          "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]",
        );
        for (const dialog of dialogs) {
          if (!dialog.checkVisibility()) continue;
          found.push({
            message:
              "a dialog is visible within 10 seconds of arrival, before any interaction",
            element: `${dialog.tagName.toLowerCase()}${dialog.id ? `#${dialog.id}` : ""}`,
          });
        }
        if (!isPage) root.scrollIntoView({ block: "center" });
        const box = root.getBoundingClientRect();
        const x = isPage ? window.innerWidth / 2 : box.left + box.width / 2;
        const y = isPage ? window.innerHeight / 2 : box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        // Content inside the main landmark is the reading area itself, even when an app shell is position: fixed.
        const inMain = !!hit?.closest("main, [role=main]");
        for (
          let node: Element | null = inMain ? null : hit;
          node && node !== document.documentElement;
          node = node.parentElement
        ) {
          if (
            getComputedStyle(node).position === "fixed" &&
            !node.querySelector("main, [role=main]")
          ) {
            found.push({
              message:
                "elementFromPoint at the center has a position: fixed ancestor covering the reading area",
              element: `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}`,
            });
            break;
          }
        }
        return found;
      }, mode === "page");
      return verdict(findings);
    },
  },
  {
    id: "UI-097",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const fieldSelector =
          "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]), select, textarea";
        const submitName =
          /^(submit|continue|next|save|sign ?(in|up)|log ?in|create|send|pay|register|apply|post|place|book|join|get started|confirm|checkout|subscribe|update)/i;
        const buttons = root.querySelectorAll<HTMLElement>(
          "button, input[type=submit], [role=button]",
        );
        const findings: { message: string; element: string }[] = [];
        let count = 0;
        for (const button of buttons) {
          if (!button.checkVisibility({ visibilityProperty: true })) continue;
          const name = (
            button.getAttribute("aria-label") ||
            (button as HTMLInputElement).value ||
            button.textContent ||
            ""
          ).trim();
          // A <button> with no type attribute is a submit button by default, so "Previous" or "Show password" in a
          // form would count; only an explicit type="submit", an input[type=submit], or a submit-like name does.
          const isSubmit =
            button.matches("input[type=submit]") ||
            button.getAttribute("type")?.toLowerCase() === "submit" ||
            submitName.test(name);
          if (!isSubmit) continue;
          let container: Element | null = button.closest("form");
          for (
            let node: Element | null = button.parentElement;
            !container && node;
            node = node.parentElement
          ) {
            if (node.querySelector(fieldSelector)) container = node;
            if (node === root) break;
          }
          if (!container || !container.querySelector(fieldSelector)) continue;
          count += 1;
          const disabled =
            (button as HTMLButtonElement).disabled ||
            button.getAttribute("aria-disabled") === "true";
          if (!disabled) continue;
          const reasons = (button.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => document.getElementById(id))
            .filter(
              (element): element is HTMLElement =>
                !!element &&
                element.checkVisibility() &&
                !!element.textContent?.trim(),
            );
          if (reasons.length === 0) {
            findings.push({
              message: `submit control "${name}" is disabled with no aria-describedby pointing to visible text naming what is missing`,
              element: `${button.tagName.toLowerCase()}`,
            });
          }
        }
        return { count, findings };
      });
      if (outcome.count === 0) {
        return {
          status: "not-applicable",
          reason:
            "No submit control that belongs to a group of form fields in scope.",
        };
      }
      return verdict(outcome.findings);
    },
  },
  {
    id: "UI-098",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The specimen's carousel is a static drawing with no script, so nothing changes when the page clock advances; the check needs a live slider.",
    },
    async run({ page, scope, mode }) {
      const carouselSelector =
        '[aria-roledescription="carousel" i], [aria-roledescription="slideshow" i], [class*="carousel" i], [class*="swiper" i], [class*="slick" i], [class*="slider" i], [class*="slideshow" i], [class*="splide" i], [class*="glide" i], [class*="flickity" i], [class*="owl-" i], [class*="rotator" i]';
      if ((await scope.locator(carouselSelector).count()) === 0) {
        return {
          status: "not-applicable",
          reason: "No carousel or slider in scope.",
        };
      }
      try {
        await page.clock.install();
        await page.reload();
      } catch {
        return {
          status: "not-verified",
          reason: "The page clock could not be installed.",
        };
      }
      const snapshot = async () => {
        // Slides usually move with a CSS transition, which runs on real time rather than the fake clock; settle every
        // finite one so the read sees where the slide ended up. Endless animations (a marquee) throw and are left alone.
        await page.evaluate(() => {
          for (const animation of document.getAnimations()) {
            try {
              animation.finish();
            } catch {
              /* an animation with no end cannot be finished */
            }
          }
        });
        return readSlides();
      };
      const readSlides = () =>
        scope.evaluate((root, selector) => {
          // Outermost carousels only; a range input styled "slider" is not one.
          const carousels = [
            ...root.querySelectorAll<HTMLElement>(selector),
          ].filter(
            (candidate) =>
              !candidate.matches("input, select") &&
              !candidate.parentElement?.closest(selector) &&
              candidate.checkVisibility(),
          );
          const pieces: string[] = [];
          for (const [index, carousel] of carousels.entries()) {
            const box = carousel.getBoundingClientRect();
            for (const element of carousel.querySelectorAll<HTMLElement>("*")) {
              const isImage = element instanceof HTMLImageElement;
              if (element.children.length > 0 && !isImage) continue;
              const text = isImage
                ? `img:${element.currentSrc || element.src}`
                : element.textContent?.trim();
              if (
                !text ||
                !element.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                })
              )
                continue;
              const rect = element.getBoundingClientRect();
              const centerX = rect.left + rect.width / 2;
              const centerY = rect.top + rect.height / 2;
              if (
                centerX >= box.left &&
                centerX <= box.right &&
                centerY >= box.top &&
                centerY <= box.bottom
              )
                pieces.push(`${index}:${text}`);
            }
          }
          return pieces.join("|");
        }, carouselSelector);
      const findings: Finding[] = [];
      // Sampled every second, because a carousel whose full cycle divides 30 seconds evenly looks unchanged at the end.
      const changesWithin = async (start: string, milliseconds: number) => {
        let changed = false;
        for (let elapsed = 0; elapsed < milliseconds; elapsed += 1000) {
          await page.clock.runFor(1000);
          if ((await snapshot()) !== start) changed = true;
        }
        return changed;
      };
      const first = await snapshot();
      if (await changesWithin(first, 30_000)) {
        const pause = scope
          .getByRole("button", { name: /pause|stop/i })
          .first();
        if ((await pause.count()) === 0 || !(await pause.isVisible())) {
          findings.push({
            message:
              "slides change with no user input for 30s and no visible pause or stop control exists (WCAG 2.2.2)",
          });
        } else {
          await pause.click();
          const paused = await snapshot();
          if (await changesWithin(paused, 30_000))
            findings.push({
              message:
                "slides kept changing for 30s after the pause control was activated",
            });
        }
      }
      if (mode === "page") {
        await page.emulateMedia({ reducedMotion: "reduce" });
        try {
          await page.reload();
          const start = await snapshot();
          if (await changesWithin(start, 30_000))
            findings.push({
              message:
                "slides still auto-advance with prefers-reduced-motion: reduce",
            });
        } finally {
          await page.emulateMedia({ reducedMotion: null });
        }
      }
      return verdict(findings);
    },
  },
  {
    id: "UI-099",
    tier: "behavior",
    calibration: {
      representable: false,
      reason:
        "The check drives a multi-step purchase flow and compares the first price to the final total; the specimen is two static snapshots with no flow to drive.",
    },
    async run({ page, scope }) {
      const summarise = () =>
        scope.evaluate((root) => {
          const lines = ((root as HTMLElement).innerText ?? "")
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
          const money = /[$€£]\s?(\d[\d,]*(?:\.\d{2})?)/;
          const bare = /^[$€£]?\s?(\d[\d,]*\.\d{2})$/;
          const amountNear = (index: number) => {
            const direct = money.exec(lines[index]!);
            if (direct) return Number(direct[1]!.replace(/,/g, ""));
            const next = bare.exec(lines[index + 1] ?? "");
            return next ? Number(next[1]!.replace(/,/g, "")) : null;
          };
          // "Total", "Order total", "Grand total", "Estimated total", "Total due" and "Amount due"; never "Subtotal".
          const isTotal = (line: string) =>
            /^((order|grand|estimated|final|cart|basket|booking|trip|purchase|payment)\s+)?total\b/i.test(
              line,
            ) || /^(amount|balance) due\b/i.test(line);
          let firstPrice: number | null = null;
          let total: number | null = null;
          const fees: { label: string; amount: number }[] = [];
          let taxes = 0;
          let taxLabelled = false;
          for (const [index, line] of lines.entries()) {
            if (firstPrice === null) {
              const match = money.exec(line);
              if (match && !isTotal(line))
                firstPrice = Number(match[1]!.replace(/,/g, ""));
            }
            if (isTotal(line)) total = amountNear(index);
            else if (/\b(sales\s+)?tax(es)?\b|\bvat\b|\bgst\b/i.test(line)) {
              const amount = amountNear(index);
              if (amount) {
                taxes += amount;
                // Tax is the one permitted difference, and only when it says it depends on an address not entered yet.
                taxLabelled ||=
                  /estimat|calculat|address|zip|postcode|at checkout|will be|depend/i.test(
                    line,
                  );
              }
            } else if (
              /fee|surcharge|handling|\bcharge\b|processing|convenience|resort|destination/i.test(
                line,
              ) &&
              !/\b(free|no|waived|included|over|minimum|up to|from|save|off)\b/i.test(
                line,
              )
            ) {
              const amount = amountNear(index);
              if (amount) fees.push({ label: line, amount });
            }
          }
          return { firstPrice, total, fees, taxes, taxLabelled };
        });
      let outcome = await summarise();
      // The price shown first is on the page the flow starts from; carry it forward while stepping to the summary.
      const startPrice = outcome.firstPrice;
      let driven = false;
      // Buttons that move the flow along. Once a total is on screen, the buttons that would commit to the order are left
      // alone: this probe reads the summary, it never places an order.
      const stepLabel =
        /^\s*(continue|next|check ?out|proceed|review|add to (cart|basket|bag|trolley)|view (cart|basket|bag)|buy|book|get tickets|purchase|reserve|select|confirm)/i;
      // Only phrases that can mean nothing but "finish": "Book now" or "Purchase" on a cart page still leads to a later step.
      const commitLabel =
        /place (your |my )?order|\bpay (now|with|[$£€])|complete (my |your )?(order|purchase|booking)|submit (your |my )?order|confirm (your |my )?(order|payment)|confirm and pay/i;
      const advance = (haveTotal: boolean) => {
        const candidates = scope
          .locator("button, input[type=submit], [role=button], a[href]")
          .filter({ hasText: stepLabel })
          .filter({ visible: true });
        return haveTotal
          ? candidates.filter({ hasNotText: commitLabel })
          : candidates;
      };
      try {
        for (
          let step = 0;
          step < 6 && (outcome.total === null || outcome.fees.length === 0);
          step += 1
        ) {
          const button = advance(outcome.total !== null).first();
          if ((await button.count()) === 0 || !(await button.isEnabled()))
            break;
          await button.click({ timeout: 2000 });
          driven = true;
          await page.waitForTimeout(150);
          outcome = await summarise();
        }
      } catch {
        return {
          status: "not-verified",
          reason:
            "The page navigated or changed while the purchase flow was being driven, so the final total could not be read.",
        };
      }
      if (outcome.total === null) {
        return {
          status: "not-applicable",
          reason:
            "No checkout summary with a total in scope; the purchase flow must be driven to reach it.",
        };
      }
      const first = driven ? startPrice : outcome.firstPrice;
      if (first !== null && Math.abs(outcome.total - first) <= 0.005) {
        return { status: "pass" };
      }
      // Tax worked out from an address that has not been entered yet is the one difference the rule allows.
      const extra = first === null ? null : outcome.total - first;
      if (
        extra !== null &&
        outcome.taxLabelled &&
        Math.abs(extra - outcome.taxes) <= 0.005
      ) {
        return { status: "pass" };
      }
      if (driven && first !== null) {
        const itemised =
          outcome.fees.length > 0
            ? `with fees (${outcome.fees.map((fee) => `${fee.label}: ${fee.amount}`).join("; ")})`
            : `an extra ${(outcome.total - first).toFixed(2)} that no estimated tax explains`;
        return {
          status: "fail",
          findings: [
            {
              message: `first price shown was ${first.toFixed(2)} but the final total is ${outcome.total.toFixed(2)}, ${itemised} that only appeared at a later step`,
            },
          ],
        };
      }
      if (outcome.fees.length === 0) {
        return {
          status: "not-applicable",
          reason:
            "No itemised fees and no earlier price to compare the total with; the purchase flow must be driven to reach it.",
        };
      }
      // A summary that lists fees and a total larger than its first price is what an honest all-in checkout looks
      // like too (price, fee and total shown together). Only the price shown earlier in the flow can say whether the
      // fees were hidden until here, and a single page cannot see that, so report it instead of guessing.
      return {
        status: "not-verified",
        reason: `Total ${outcome.total.toFixed(2)} with fees (${outcome.fees.map((fee) => `${fee.label}: ${fee.amount}`).join("; ")}) differs from this page's first price ${outcome.firstPrice === null ? "(none)" : outcome.firstPrice.toFixed(2)}; compare it with the price shown on the listing by driving the purchase flow.`,
      };
    },
  },
  {
    id: "UI-100",
    tier: "behavior",
    calibration: { representable: true },
    async run({ page, scope }) {
      // Every visible password field: a sign-up form's "confirm" field is the one most often blocked.
      const fields = scope
        .locator("input[type=password]")
        .filter({ visible: true });
      const fieldCount = Math.min(await fields.count(), 3);
      if (fieldCount === 0) {
        return {
          status: "not-applicable",
          reason: "No visible password field in scope.",
        };
      }
      const token = `loupe-${Math.random().toString(36).slice(2, 10)}`;
      try {
        await page
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate(
          (text) => navigator.clipboard.writeText(text),
          token,
        );
      } catch {
        return {
          status: "not-verified",
          reason: "The clipboard could not be written in this browser context.",
        };
      }
      // Capture-phase listeners on the window run before any handler on the field and cannot be stopped by one, so a
      // handler that cancels the paste, or the shortcut's keydown, or stops propagation, is still seen. The event
      // objects are kept and their defaultPrevented read afterwards, once every handler has had its say.
      await page.evaluate(() => {
        const state = {
          pastes: [] as Event[],
          shortcuts: [] as KeyboardEvent[],
        };
        const onPaste = (event: Event) => state.pastes.push(event);
        const onKey = (event: KeyboardEvent) => {
          if ((event.ctrlKey || event.metaKey) && /^v$/i.test(event.key))
            state.shortcuts.push(event);
        };
        window.addEventListener("paste", onPaste, true);
        window.addEventListener("keydown", onKey, true);
        Object.assign(window, {
          __loupePaste: state,
          __loupePasteOff: () => {
            window.removeEventListener("paste", onPaste, true);
            window.removeEventListener("keydown", onKey, true);
          },
        });
      });
      const findings: Finding[] = [];
      let observedPaste = false;
      try {
        for (let index = 0; index < fieldCount; index += 1) {
          const field = fields.nth(index);
          const label =
            (await field.getAttribute("name")) ??
            (await field.getAttribute("id")) ??
            `password field ${index + 1}`;
          await field.focus();
          await page.keyboard.press("ControlOrMeta+A");
          await page.keyboard.press("ControlOrMeta+V");
          await page.waitForTimeout(50);
          const value = await field.inputValue();
          const seen = await page.evaluate(() => {
            const holder = window as unknown as {
              __loupePaste: { pastes: Event[]; shortcuts: KeyboardEvent[] };
            };
            const state = holder.__loupePaste;
            const result = {
              pastes: state.pastes.map((event) => event.defaultPrevented),
              shortcuts: state.shortcuts.map((event) => event.defaultPrevented),
            };
            state.pastes.length = 0;
            state.shortcuts.length = 0;
            return result;
          });
          if (seen.pastes.length > 0 || value === token) observedPaste = true;
          if (seen.pastes.some(Boolean))
            findings.push({
              message: "paste event has defaultPrevented === true",
              element: label,
            });
          if (seen.shortcuts.some(Boolean))
            findings.push({
              message:
                "the paste shortcut's keydown was cancelled (defaultPrevented === true)",
              element: label,
            });
          if (value !== token && findings.every((f) => f.element !== label))
            findings.push({
              message: `field value "${value.slice(0, 40)}" does not equal the pasted string after a native paste`,
              element: label,
            });
        }
      } finally {
        await page.evaluate(() =>
          (
            window as unknown as { __loupePasteOff?: () => void }
          ).__loupePasteOff?.(),
        );
      }
      if (findings.length === 0) return { status: "pass" };
      if (
        !observedPaste &&
        !findings.some((f) => f.message.includes("keydown"))
      )
        return {
          status: "not-verified",
          reason:
            "The native paste shortcut produced no paste event and no cancelled keydown in this browser.",
        };
      return verdict(findings);
    },
  },
  {
    id: "UI-286",
    tier: "dom",
    calibration: { representable: true },
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
        const name = (element: Element) =>
          `${element.tagName.toLowerCase()}${element.getAttribute("class") ? `.${String(element.getAttribute("class")).trim().split(/\s+/).join(".")}` : ""}`;
        const field =
          "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']), select, textarea, [contenteditable=''], [contenteditable='true'], [role='textbox']";
        const hint =
          /\b(change|edit|modify|update|add|enter|fill(?: in)?|type|select|choose|make)\b[^.!?\n]{0,60}\bto (save|submit|apply)\b/i;
        const actionName = /^(save|submit|apply|update|continue|done|confirm)\b/i;
        const shown = (element: Element) =>
          element.checkVisibility({ visibilityProperty: true });
        const hasField = (container: Element) =>
          [...container.querySelectorAll(field)].some(shown);
        // A control outside the form that names it with the form attribute belongs to it too.
        const actionsOf = (container: Element) => [
          // A button that names a different form with the form attribute belongs to that form, not this one.
          ...[...container.querySelectorAll("button, input[type='submit'], input[type='button'], [role='button']")].filter(
            (control) =>
              !(container instanceof HTMLFormElement) ||
              !("form" in control) ||
              control.form === null ||
              control.form === container,
          ),
          ...(container instanceof HTMLFormElement
            ? [...container.elements].filter(
                (control) =>
                  !container.contains(control) &&
                  (control instanceof HTMLButtonElement ||
                    (control instanceof HTMLInputElement && ["submit", "button"].includes(control.type))),
              )
            : []),
        ];
        const hasAction = (container: Element) =>
          actionsOf(container).some(
            (button) =>
              shown(button) &&
              // A <button> with no type is a submit button when it belongs to a form.
              (button.matches("input[type='submit'], button[type='submit']") ||
                (button instanceof HTMLButtonElement && button.type === "submit" && button.form !== null) ||
                actionName.test(
                  (
                    button instanceof HTMLInputElement
                      ? button.value
                      : button.getAttribute("aria-label")?.trim() ||
                        (button.getAttribute("aria-labelledby") ?? "")
                          .split(/\s+/)
                          .map((id) => document.getElementById(id)?.textContent ?? "")
                          .join(" ")
                          .trim() ||
                        (button.textContent ?? "") ||
                        button.getAttribute("title") ||
                        ""
                  ).trim(),
                )),
          );
        const containers = new Set<Element>();
        for (const form of root.querySelectorAll("form"))
          if (hasField(form)) containers.add(form);
        const findings: { message: string; element: string }[] = [];
        const hints = new Map<Element, string>();
        // The hint is matched on an element's combined text, so inline markup inside it does not split the phrase.
        // Only text that renders counts: a hidden fragment inside the hint is not part of what the person reads.
        const renders = (element: Element | null) => {
          // A display:contents wrapper has no box, so its text renders when the nearest ancestor with a box does.
          let boxed: Element | null = element;
          while (boxed && boxed.parentElement && getComputedStyle(boxed).display === "contents") boxed = boxed.parentElement;
          // The wrapper's own visibility still applies to its text, so it is read from the element itself.
          return (
            boxed !== null &&
            element !== null &&
            getComputedStyle(element).visibility === "visible" &&
            boxed.checkVisibility({ visibilityProperty: true })
          );
        };
        const visibleText = (element: Element) => {
          let text = "";
          let previous: Node | null = null;
          let previousBlock: Element | null = null;
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const owner = node.parentElement;
            if (!owner || !renders(owner)) continue;
            // A line break or a block boundary between two pieces of text is a space, as it is on screen.
            let block: Element | null = owner;
            while (block && block !== element && /^(inline|contents)/.test(getComputedStyle(block).display)) block = block.parentElement;
            let breaks = previous !== null && block !== previousBlock;
            if (previous && !breaks) {
              const gap = document.createRange();
              gap.setStartAfter(previous);
              gap.setEndBefore(node);
              breaks = gap.cloneContents().querySelector("br") !== null;
            }
            if (breaks) text += " ";
            text += node.textContent ?? "";
            previous = node;
            previousBlock = block;
          }
          return text.replace(/\s+/g, " ");
        };
        for (const owner of [root, ...root.querySelectorAll("*")]) {
          const text = visibleText(owner);
          if (
            !hint.test(text) ||
            [...owner.children].some((child) => hint.test(visibleText(child))) ||
            !renders(owner) ||
            owner.closest("button, a, label, option, script, style, [role='button']")
          )
            continue;
          let container: Element | null = owner.closest("form");
          for (
            let ancestor: Element | null = owner.parentElement;
            !container && ancestor;
            ancestor = ancestor.parentElement
          ) {
            if (hasField(ancestor)) container = ancestor;
            if (ancestor === root) break;
          }
          if (!container) continue;
          containers.add(container);
          hints.set(container, text.length > 100 ? `${text.slice(0, 97).trim()}...` : text.trim());
        }
        for (const [container, text] of hints) {
          if (!hasAction(container)) {
            findings.push({
              message: `the text "${text}" tells the person how to save, and the form has no save, submit or apply control`,
              element: name(container),
            });
          }
        }
        return { measured: containers.size, findings };
      });
      if (outcome.measured === 0)
        return {
          status: "not-applicable",
          reason: "No form or group of fields in scope.",
        };
      return verdict(outcome.findings);
    },
  },
];
