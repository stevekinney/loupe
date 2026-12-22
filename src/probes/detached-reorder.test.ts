import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { allProbes } from "./all";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser.close();
});

async function runReorder(moves: boolean, announces: boolean, works = true) {
  const page = await browser.newPage();
  try {
    const probe = allProbes.find((candidate) => candidate.id === "UI-236");
    if (!probe) throw new Error("UI-236 probe missing");
    const rows = ["Movement", "Character", "Diffusion", "Texture"];
    await page.setContent(`<!doctype html>
      <section aria-label="Signal chain">
        <div id="tiles" role="group" aria-label="Edit module">
          ${rows
            .map(
              (name, index) =>
                `${index ? '<svg aria-hidden="true"><path /></svg>' : ""}<div draggable="true" data-item="${name}"><button aria-label="${index === 1 ? "02 " : "0" + (index + 1) + " "}${name}" aria-pressed="${index === 1}">${name}</button></div>`,
            )
            .join("")}
        </div>
        <div class="moves"><span>Move Character</span>${moves ? '<button aria-label="Move Character later">Later</button>' : ""}</div>
        <span id="announcement" role="status" aria-live="polite"></span>
      </section>
      <script>
        const action = document.querySelector('button[aria-label="Move Character later"]');
        action?.addEventListener('click', () => {
          const selected = document.querySelector('[data-item="Character"]');
          const next = selected?.nextElementSibling?.nextElementSibling;
          if (!selected || !next) return;
          ${works ? "selected.parentElement.insertBefore(next, selected);" : ""}
          ${announces ? "document.querySelector('#announcement').textContent = 'Character moved to position 3.';" : ""}
        });
      </script>`);
    return await probe.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
    });
  } finally {
    await page.close();
  }
}

test("UI-236 follows a detached Move command to the selected tile", async () => {
  expect((await runReorder(true, true)).status).toBe("pass");
  expect((await runReorder(false, true)).status).toBe("fail");
  expect((await runReorder(true, true, false)).status).toBe("fail");
  expect((await runReorder(true, false)).status).toBe("fail");
});
