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

// UI-264 reads a field's own border and fill. A borderless input inside a wrapper that draws the box (a search field
// beside its icon) has a clear edge, and must not fail for the input's own invisible one.
const wrappedField = (wrapperBorder: string) => `<!doctype html><title>Search</title>
<body style="background:#fff">
<div style="display:flex;border:1px solid ${wrapperBorder};border-radius:6px;padding:4px;width:240px">
  <input aria-label="Search" style="border:0;outline:0;background:#fff;flex:1">
</div></body>`;

test("UI-264 passes a borderless field whose wrapper draws a strong edge", async () => {
  expect(await runProbe(wrappedField("#555"), false, "UI-264")).toEqual({
    status: "pass",
  });
});

test("UI-264 still fails when the wrapper's edge is faint too", async () => {
  const result = await runProbe(wrappedField("#e5e5e5"), false, "UI-264");
  expect(result.status).toBe("fail");
});

// UI-272 is about a fresh load. After --step actions an empty field may be marked invalid because the steps submitted
// the form, so that is not a finding; a stepped page with nothing marked, or with no fields, is still judged.
const markedField = (invalid: boolean) => `<!doctype html><title>Sign in</title>
<form novalidate><label for="email">Email</label>
<input id="email" type="email" required aria-invalid="${invalid}"><button type="submit">Sign in</button></form>
<script>document.querySelector("form").addEventListener("submit", (event) => event.preventDefault());</script>`;

test("UI-272 does not fail a marked empty field on a page that steps already submitted", async () => {
  const result = await runProbe(markedField(true), true, "UI-272");
  expect(result.status).toBe("not-verified");
});

test("UI-272 still passes a stepped page whose empty field is not marked", async () => {
  expect(await runProbe(markedField(false), true, "UI-272")).toEqual({
    status: "pass",
  });
});

test("UI-272 fails a marked empty field on a fresh load", async () => {
  const result = await runProbe(markedField(true), false, "UI-272");
  expect(result.status).toBe("fail");
});

// UI-273 judges where focus is after the page rejects a submit. A novalidate form that hands the value to the server
// rejected nothing on this page, so focus staying on the button is not a finding.
const signup = (script: string) => `<!doctype html><title>Sign up</title>
<form novalidate action="/signup" method="post"><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>${script}</script>`;

test("UI-273 does not judge a form that sends the invalid value to the server", async () => {
  const result = await runProbe(signup(""), false, "UI-273");
  expect(result.status).toBe("not-applicable");
});

test("UI-273 still fails a form that rejects the submit and leaves focus on the button", async () => {
  const result = await runProbe(
    signup(
      `document.querySelector("form").addEventListener("submit", (event) => {
        event.preventDefault();
        document.getElementById("email").setAttribute("aria-invalid", "true");
      });`,
    ),
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

// UI-274 and UI-275 count ordinary words only. A word hyphenated on purpose, an identifier that wraps, and lines set
// by <br> are not the squeezed-column defect and must not be reported as one.
const labelRow = (labelStyle: string, label: string) => `<!doctype html><title>Details</title>
<dl style="display:grid;grid-template-columns:60px 1fr;font:14px sans-serif">
<dt lang="en" style="${labelStyle}">${label}</dt><dd>Northwind</dd></dl>`;

test("UI-274 passes a label word the page hyphenates on purpose", async () => {
  const result = await runProbe(
    labelRow("hyphens:auto", "Organization"),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 passes an identifier that wraps inside a label", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", "organizationId <code>organization</code>"),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 still fails an ordinary label word split across lines", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", "Organization"),
    false,
    "UI-274",
  );
  expect(result.status).toBe("fail");
});

test("UI-275 passes an address whose one-word lines are set by line breaks", async () => {
  const result = await runProbe(
    `<!doctype html><title>Address</title><p>Northwind<br>Hauptstrasse<br>Frankfurt<br>Germany<br>Europe</p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-275 still fails a sentence squeezed to one word a line", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif">Your trial ends Friday unless you add a card</p>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

test("UI-274 passes a label in a script that wraps between any two characters", async () => {
  const before = await runProbe(labelRow("width:30px", "組織名称"), false, "UI-274");
  expect(before.status).not.toBe("fail");
});

test("UI-275 passes a narrow column of text in a script written without spaces", async () => {
  const result = await runProbe(
    `<!doctype html><title>案内</title><p style="width:30px;font:14px sans-serif">組織 名称 環境 地域 設定 管理</p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});
