import type { Finding, Probe, ProbeResult } from "../types";

function verdict(findings: Finding[]): ProbeResult {
  return findings.length > 0
    ? { status: "fail", findings }
    : { status: "pass" };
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
      const readCountdown = () =>
        scope.evaluate((root) => {
          const text = (root as HTMLElement).innerText ?? "";
          const context = /ends|left|remaining|expires|hurry|offer|sale|deal/i;
          for (const line of text.split("\n")) {
            if (!context.test(line)) continue;
            // "02:15:30" or "15:30" (hours:minutes:seconds or minutes:seconds), but not a clock time such as "11:59 PM".
            const clock =
              /(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])(?!\s?[ap]\.?m\b)/i.exec(
                line,
              );
            if (clock) {
              const parts = clock.slice(1).filter(Boolean).map(Number);
              const seconds =
                parts.length === 3
                  ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
                  : parts[0]! * 60 + parts[1]!;
              return { line: line.trim(), seconds };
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
              return { line: line.trim(), seconds };
            }
          }
          return null;
        });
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
      if (!before && !claimText && !randomNearClaim) {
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
        '[aria-roledescription="carousel" i], [class*="carousel" i], [class*="swiper" i], [class*="slick" i], [class*="slider" i]';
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
      const snapshot = () =>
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
      const first = await snapshot();
      await page.clock.runFor(30_000);
      const second = await snapshot();
      if (first !== second) {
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
          await page.clock.runFor(30_000);
          if ((await snapshot()) !== paused)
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
          await page.clock.runFor(30_000);
          if ((await snapshot()) !== start)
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
    async run({ scope }) {
      const outcome = await scope.evaluate((root) => {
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
        let firstPrice: number | null = null;
        let total: number | null = null;
        const fees: { label: string; amount: number }[] = [];
        for (const [index, line] of lines.entries()) {
          if (firstPrice === null) {
            const match = money.exec(line);
            if (match && !/^total\b/i.test(line))
              firstPrice = Number(match[1]!.replace(/,/g, ""));
          }
          if (/^total\b/i.test(line)) total = amountNear(index);
          else if (/fee|surcharge|handling|service charge/i.test(line)) {
            const amount = amountNear(index);
            if (amount) fees.push({ label: line, amount });
          }
        }
        return { firstPrice, total, fees };
      });
      if (outcome.total === null || outcome.fees.length === 0) {
        return {
          status: "not-applicable",
          reason:
            "No checkout summary with a total and itemised fees in scope; the purchase flow must be driven to reach it.",
        };
      }
      if (
        outcome.firstPrice !== null &&
        Math.abs(outcome.total - outcome.firstPrice) <= 0.005
      ) {
        return { status: "pass" };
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
];
