import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { allProbes } from "./all";

// Regression: with --step, a probe can start on a form that was already submitted. UI-050 then read the error the
// submit had put there as an error shown "while still typing", though the field had been validated before the probe
// typed anything. Correcting a field that already has an error may keep the error until the value is valid.
const form = (validateOnInput: string) => `<!doctype html><title>Invite</title>
<form novalidate>
  <label for="email">Email</label>
  <input id="email" type="email" aria-describedby="email-error">
  <p id="email-error" hidden>Enter a valid email address.</p>
  <button type="submit">Send</button>
</form>
<script>
  const input = document.getElementById("email");
  const error = document.getElementById("email-error");
  let touched = false;
  const validate = () => {
    const bad = !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(input.value);
    error.hidden = !bad;
    input.setAttribute("aria-invalid", String(bad));
  };
  document.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    touched = true;
    validate();
  });
  input.addEventListener("blur", () => { touched = true; validate(); });
  input.addEventListener("input", () => { if (${validateOnInput}) validate(); });
</script>`;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

async function runProbe(html: string, submitFirst: boolean, id = "UI-050") {
  const probe = allProbes.find((candidate) => candidate.id === id);
  if (!probe) throw new Error(`${id} probe missing`);
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    if (submitFirst) await page.click("button");
    // Fixture mode: these pages are set as content, and UI-061 reloads the page in page mode.
    return await probe.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
      stepped: submitFirst,
    });
  } finally {
    await page.close();
  }
}

test("UI-050 passes a form whose error was already showing from a submit", async () => {
  expect(await runProbe(form("touched"), true)).toEqual({ status: "pass" });
});

test("UI-050 fails the same submitted form when no step put it in that state", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-050");
  const page = await browser.newPage();
  try {
    await page.setContent(form("touched"));
    await page.click("button");
    const result = await probe?.run({
      page,
      scope: page.locator("body"),
      mode: "fixture",
    });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-050 still fails a field that shows an error on the first keystroke", async () => {
  const result = await runProbe(form("true"), false);
  expect(result.status).toBe("fail");
});

// Regression: UI-061 judged a table that the page had hidden in favour of a separate empty-state block, and failed
// the page for the hidden table's lack of words and actions.
const emptyTable = (
  tableHidden: boolean,
  block: string,
) => `<!doctype html><title>Team</title><main>
<table ${tableHidden ? "hidden" : ""}><thead><tr><th>Name</th><th>Role</th></tr></thead><tbody></tbody></table>
${block}</main>`;

test("UI-061 judges the visible empty-state block, not the hidden table it replaces", async () => {
  const block = `<div><p>No one is on the team yet. People you invite appear here with their role.</p><a href="#invite">Invite your first teammate</a></div>`;
  expect(await runProbe(emptyTable(true, block), false, "UI-061")).toEqual({
    status: "pass",
  });
});

test("UI-061 still fails a visible table with headers and no rows", async () => {
  const result = await runProbe(emptyTable(false, ""), false, "UI-061");
  expect(result.status).toBe("fail");
});
