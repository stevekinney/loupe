import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright";
import { runProbes, selectProbes } from "../cli/run-probes";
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

async function runProbe(html: string, submitFirst: boolean, id = "UI-050", scopeSelector = "body") {
  const probe = allProbes.find((candidate) => candidate.id === id);
  if (!probe) throw new Error(`${id} probe missing`);
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    if (submitFirst) await page.click("button");
    // Fixture mode: these pages are set as content, and UI-061 reloads the page in page mode.
    return await probe.run({
      page,
      scope: page.locator(scopeSelector),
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

// Review findings on UI-264: a wrapper stands in for a field's edge only when it hugs the field, and a shadow with no
// size draws nothing.
test("UI-264 does not take a wide toolbar's fill as a small field's edge", async () => {
  const result = await runProbe(
    `<!doctype html><title>Toolbar</title><body style="background:#222">
<div style="background:#fff;width:1000px;padding:4px"><input aria-label="Search" style="border:0;outline:0;background:#fff;width:150px"></div></body>`,
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

test("UI-264 does not count a shadow with no offset, blur or spread", async () => {
  const result = await runProbe(
    `<!doctype html><title>Search</title><body style="background:#fff">
<input aria-label="Search" style="border:0;outline:0;background:#fff;box-shadow:0 0 0 0 #000"></body>`,
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-272: the rule is about fields with an empty value, so an unchecked box marked invalid on load
// (a required consent box, say) is outside it.
test("UI-272 leaves an unchecked checkbox marked invalid alone", async () => {
  const result = await runProbe(
    `<!doctype html><title>Terms</title><label><input type="checkbox" required aria-invalid="true"> I agree</label>`,
    false,
    "UI-272",
  );
  expect(result.status).not.toBe("fail");
});

// Review findings on UI-273: validation may live on the button's click handler, and may finish after a delay.
const lateSignup = (script: string) => `<!doctype html><title>Sign up</title>
<form novalidate><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>${script}</script>`;

test("UI-273 waits for validation that moves focus after a delay", async () => {
  const result = await runProbe(
    lateSignup(`document.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      setTimeout(() => {
        const email = document.getElementById("email");
        email.setAttribute("aria-invalid", "true");
        email.focus();
      }, 500);
    });`),
    false,
    "UI-273",
  );
  expect(result).toEqual({ status: "pass" });
});

test("UI-273 fails validation on the button's click handler that leaves focus there", async () => {
  const result = await runProbe(
    `<!doctype html><title>Sign up</title>
<form><label for="email">Email</label>
<input id="email" name="email" type="email" required><button type="submit">Sign up</button></form>
<script>document.querySelector("button").addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("email").setAttribute("aria-invalid", "true");
});</script>`,
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-275: a paragraph whose text is all inside one span is still a paragraph.
test("UI-275 measures a squeezed paragraph whose text sits in a span", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif"><span>Billing renews Monday unless payment details change</span></p>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

test("UI-275 does not measure text hidden with visibility: hidden", async () => {
  const result = await runProbe(
    `<!doctype html><title>Trial</title><p style="width:40px;font:14px sans-serif">Note <span style="visibility:hidden">Billing renews Monday unless payment details change</span></p>`,
    false,
    "UI-275",
  );
  expect(result.status).not.toBe("fail");
});

test("UI-274 does not report a split word in hidden label text", async () => {
  const result = await runProbe(
    labelRow("overflow-wrap:anywhere", 'Name <span style="visibility:hidden">Organization</span>'),
    false,
    "UI-274",
  );
  expect(result.status).not.toBe("fail");
});

// Review finding on UI-272: on the page the measurement probes share, UI-169 tabs through the form first, so a form
// that validates on blur reached UI-272 already marked invalid. The runner gives UI-272 a page of its own instead.
test("UI-272 reads a fresh page when an earlier probe has tabbed through a form that validates on blur", async () => {
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(form("touched"))}`;
  const rows = await runProbes(browser, url, selectProbes("UI-169,UI-272"), {
    scope: "body",
    width: 1280,
    height: 800,
  });
  expect(rows.map((row) => row.id)).toEqual(["UI-169", "UI-272"]);
  expect(rows[1]?.status).toBe("pass");
});

// Review finding on UI-273: any focused element that was not a native control counted as an error summary, so a form
// that moved focus to its Cancel link passed.
const rejecting = (focus: string, extra = "") => signup(
  `document.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    document.getElementById("email").setAttribute("aria-invalid", "true");
    ${focus}
  });`,
).replace("<button", `${extra}<button`);

test("UI-273 fails a rejected submit that moves focus to an unrelated link", async () => {
  const result = await runProbe(
    rejecting('document.getElementById("cancel").focus();', '<a id="cancel" href="/home">Cancel</a>'),
    false,
    "UI-273",
  );
  expect(result.status).toBe("fail");
});

test("UI-273 passes focus on a summary box or on a link to the invalid field", async () => {
  expect(
    await runProbe(
      rejecting('document.getElementById("summary").focus();', '<div id="summary" tabindex="-1">There is a problem</div>'),
      false,
      "UI-273",
    ),
  ).toEqual({ status: "pass" });
  expect(
    await runProbe(
      rejecting('document.getElementById("fix").focus();', '<a id="fix" href="#email">Enter an email address</a>'),
      false,
      "UI-273",
    ),
  ).toEqual({ status: "pass" });
});

// Review finding on UI-264: a field faded with opacity had its border read at full strength.
const fadedField = (fieldStyle: string, wrapperStyle = "") => `<!doctype html><title>Search</title>
<body style="background:#fff"><div style="${wrapperStyle}"><label for="q">Search</label>
<input id="q" style="border:1px solid #000;background:#fff;${fieldStyle}"></div></body>`;

test("UI-264 fails a field whose opacity, or a wrapper's, fades its border", async () => {
  expect((await runProbe(fadedField("opacity:0.1"), false, "UI-264")).status).toBe("fail");
  expect((await runProbe(fadedField("", "opacity:0.1"), false, "UI-264")).status).toBe("fail");
});

test("UI-264 passes a field at full or near-full opacity", async () => {
  expect(await runProbe(fadedField(""), false, "UI-264")).toEqual({ status: "pass" });
  expect(await runProbe(fadedField("opacity:0.9"), false, "UI-264")).toEqual({ status: "pass" });
});

// Review finding on UI-264: a see-through border is painted over the field's own fill, not over the page, so a
// 30% black border on a mid-gray field reads far darker than the same border on white.
const tintedField = (style: string) => `<!doctype html><title>Search</title>
<body style="background:#fff"><label for="q">Search</label><input id="q" style="${style}"></body>`;

test("UI-264 reads a see-through border over the field's own fill", async () => {
  expect(await runProbe(tintedField("background:#aaa;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).toEqual({
    status: "pass",
  });
  expect(
    (await runProbe(tintedField("background:#aaa;background-clip:padding-box;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).status,
  ).toBe("fail");
  expect((await runProbe(tintedField("background:#fff;border:1px solid rgba(0,0,0,.3)"), false, "UI-264")).status).toBe("fail");
});

// Review finding on UI-274 and UI-275: inline markup inside a word made two words of it, so a label could split
// between the halves and pass, and a squeezed paragraph counted two words on a line that holds one.
test("UI-274 fails a label word that splits where inline markup cuts it", async () => {
  const result = await runProbe(
    labelRow("width:5ch;overflow-wrap:anywhere", "Organi<span>zation</span>"),
    false,
    "UI-274",
  );
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings[0]?.message).toContain('"Organization"');
});

test("UI-274 passes a marked-up label word that stays on one line", async () => {
  expect(await runProbe(labelRow("", "Organi<b>zation</b>"), false, "UI-274")).toEqual({ status: "pass" });
});

test("UI-275 counts a word with inline markup inside it as one word", async () => {
  const result = await runProbe(
    `<!doctype html><title>Plan</title><body><div style="display:flex"><p style="margin:0;width:min-content">
Bill<b>ing</b> renews Mon<i>day</i> unless pay<b>ment</b> details change</p></div></body>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

// Review findings on the joined text: a line break between two words is the author's, not a split word; and a
// hidden child does not stop a paragraph from being running text.
test("UI-274 passes two label words the author put on two lines", async () => {
  expect(await runProbe(labelRow("", "first<br>name"), false, "UI-274")).toEqual({ status: "pass" });
});

test("UI-275 measures a squeezed paragraph that also holds a hidden child", async () => {
  const result = await runProbe(
    `<!doctype html><title>Plan</title><body><p style="width:40px;font:14px sans-serif">Billing renews Monday unless payment details change<span hidden>Extra detail</span></p></body>`,
    false,
    "UI-275",
  );
  expect(result.status).toBe("fail");
});

// Review finding on UI-265: content kept at visibility: hidden was never shown, so it can't go missing when reduced
// motion drops its opacity.
test("UI-265 does not report content that was never visible", async () => {
  const result = await runProbe(
    `<!doctype html><title>Order</title><style>
.tip { visibility: hidden }
@media (prefers-reduced-motion: reduce) { .tip { opacity: 0 } }</style>
<body><p>Order placed</p><p class="tip">Shown on hover</p></body>`,
    false,
    "UI-265",
  );
  expect(result).toEqual({ status: "pass" });
});

// UI-277: the Cinder component pages showed each example in a bordered card whose "Show code" accordion drew its own
// border, radius and shadow just inside the card. These are page-sized versions of that card and of the frames the
// probe must leave alone.
const exampleCard = (inner: string, extraStyle = "") => `<!doctype html><title>Button</title><style>
body { font: 14px sans-serif; padding: 32px; }
.example { width: 640px; border: 1px solid #d4d9e1; border-radius: 12px; padding: 16px; display: grid; gap: 12px; }
.preview { background: #f3f4f6; border-radius: 8px; padding: 32px; display: grid; place-items: center; }
${extraStyle}</style>
<body><section class="example"><h2 style="margin:0;font-size:12px;letter-spacing:.06em">LIVE PREVIEW</h2>
<div class="preview"><span>Save changes</span></div>${inner}</section></body>`;
const accordion = (style: string) =>
  `<details style="${style}"><summary style="padding:10px 12px">Show code</summary><pre>&lt;Button&gt;Save&lt;/Button&gt;</pre></details>`;

test("UI-277 fails an accordion that draws a second card inside the example card", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)")),
    false,
    "UI-277",
  );
  expect(result.status).toBe("fail");
});

test("UI-277 fails an inner panel that has only a shadow, or only a border", async () => {
  for (const style of ["box-shadow:0 2px 8px rgba(0,0,0,.15);border-radius:8px", "border:1px solid #d4d9e1"]) {
    expect((await runProbe(exampleCard(accordion(style)), false, "UI-277")).status).toBe("fail");
  }
});

test("UI-277 fails a ring used as a border on an inner panel that does not have focus", async () => {
  const result = await runProbe(exampleCard(accordion("box-shadow:0 0 0 1px rgba(0,0,0,.1);border-radius:8px")), false, "UI-277");
  expect(result.status).toBe("fail");
});

test("UI-277 passes the accordion as part of the card, behind a divider", async () => {
  const result = await runProbe(exampleCard(accordion("border-top:1px solid #d4d9e1;padding-top:4px")), false, "UI-277");
  expect(result).toEqual({ status: "pass" });
});

test("UI-277 passes an inner frame pulled out to the card's own edge", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:0 0 12px 12px;margin:0 -17px -17px")),
    false,
    "UI-277",
  );
  expect(result).toEqual({ status: "pass" });
});

test("UI-277 leaves fields, buttons, a field's wrapper and table cells alone", async () => {
  const inner = `<input aria-label="Name" style="display:block;width:100%;box-sizing:border-box;border:1px solid #7f8795;border-radius:6px;padding:8px">
<div style="border:1px solid #7f8795;border-radius:6px;display:flex"><span style="padding:8px">https://</span><input aria-label="Site" style="border:0;flex:1"></div>
<button type="button" style="width:100%;border:1px solid #d4d9e1;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.1);padding:8px">Save changes</button>
<table style="width:100%;border-collapse:collapse"><tr><td style="border:1px solid #d4d9e1;padding:8px">Plan</td><td style="border:1px solid #d4d9e1;padding:8px">Pro</td></tr></table>`;
  expect(await runProbe(exampleCard(inner), false, "UI-277")).toEqual({ status: "pass" });
});

test("UI-277 leaves a small bordered chip inside a card alone", async () => {
  const inner = `<p style="margin:0">Status <span style="border:1px solid #1f8a52;border-radius:999px;padding:2px 8px">Active</span></p>`;
  expect(await runProbe(exampleCard(inner), false, "UI-277")).toEqual({ status: "pass" });
});

test("UI-277 leaves a focus ring alone", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(
        `<div id="code" tabindex="0" style="padding:10px;border-radius:8px">Show code</div>`,
        "#code:focus { outline: none; box-shadow: 0 0 0 3px #2f5bd3; }",
      ),
    );
    await page.focus("#code");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result).toEqual({ status: "pass" });
  } finally {
    await page.close();
  }
});

test("UI-277 still fails a card inside a card when both sit in a dialog, and passes the card alone in one", async () => {
  const card = (inner: string) =>
    `<section style="width:480px;border:1px solid #d4d9e1;border-radius:12px;padding:16px">${inner}</section>`;
  const dialog = (body: string) =>
    `<!doctype html><title>Settings</title><body><dialog open style="border:1px solid #d4d9e1;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.2);padding:16px">${body}</dialog></body>`;
  const nested = await runProbe(
    dialog(card(accordion("border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)"))),
    false,
    "UI-277",
  );
  expect(nested.status).toBe("fail");
  expect(await runProbe(dialog(card("<p style='margin:0'>Notifications</p>")), false, "UI-277")).toEqual({
    status: "pass",
  });
});

// Cinder writes its colors in oklch, so the frame test must read an alpha after a slash as well as in rgba().
test("UI-277 reads borders and shadows written in oklch", async () => {
  const framed = accordion(
    "border:1px solid oklch(0.2 0.02 255 / 0.16);border-radius:8px;box-shadow:0 1px 2px 0 oklch(0 0 0 / 0.1)",
  );
  expect((await runProbe(exampleCard(framed), false, "UI-277")).status).toBe("fail");
  const clear = accordion("border:1px solid oklch(0.2 0.02 255 / 0);box-shadow:0 1px 2px 0 oklch(0 0 0 / 0)");
  expect(await runProbe(exampleCard(clear), false, "UI-277")).toEqual({ status: "pass" });
});

// Review finding: a panel faded out with opacity keeps its box and its visible style, but draws no frame.
test("UI-277 leaves a panel at opacity 0, or inside a faded wrapper, alone", async () => {
  const frame = "border:1px solid #d4d9e1;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12)";
  expect(await runProbe(exampleCard(accordion(`${frame};opacity:0`)), false, "UI-277")).toEqual({ status: "pass" });
  expect(
    await runProbe(exampleCard(`<div style="opacity:0">${accordion(frame)}</div>`), false, "UI-277"),
  ).toEqual({ status: "pass" });
});

// Review findings: focus adds a ring but does not take away a panel's own border, and a hidden card draws no frame
// around a child that turns itself visible again.
test("UI-277 still fails a bordered inner panel while it has focus", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(`<div id="code" tabindex="0" style="border:1px solid #d4d9e1;border-radius:8px;padding:10px">Show code</div>`),
    );
    await page.focus("#code");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

test("UI-277 does not take a hidden card's border as the frame around a visible child", async () => {
  const result = await runProbe(
    exampleCard(accordion("border:1px solid #d4d9e1;border-radius:8px;visibility:visible"), ".example { visibility: hidden; }"),
    false,
    "UI-277",
  );
  expect(result).toEqual({ status: "pass" });
});

// Review finding: a field's wrapper is its edge at any height; a framed box with a field and other content is not.
test("UI-277 leaves a tall textarea's wrapper alone, and measures a framed box that holds a label and a field", async () => {
  const wrapper = `<div style="border:1px solid #7f8795;border-radius:6px;padding:4px"><textarea aria-label="Notes" rows="8" style="display:block;width:100%;box-sizing:border-box;border:0"></textarea></div>`;
  expect(await runProbe(exampleCard(wrapper), false, "UI-277")).toEqual({ status: "pass" });
  const panel = `<div style="border:1px solid #d4d9e1;border-radius:8px;padding:12px"><label for="n" style="display:block">Notes</label><textarea id="n" rows="3" style="display:block;width:100%;box-sizing:border-box"></textarea></div>`;
  expect((await runProbe(exampleCard(panel), false, "UI-277")).status).toBe("fail");
});

// Review finding: focus on a control inside a ring-framed panel does not make the panel's permanent ring a focus ring.
test("UI-277 still fails a ring-framed inner panel while a button inside it has focus", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-277");
  const page = await browser.newPage();
  try {
    await page.setContent(
      exampleCard(
        `<div style="box-shadow:0 0 0 1px #c8cdd5;border-radius:8px;padding:10px">Show code <button id="copy" type="button">Copy</button></div>`,
      ),
    );
    await page.focus("#copy");
    const result = await probe?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(result?.status).toBe("fail");
  } finally {
    await page.close();
  }
});

// UI-206: a clock time is a number and a unit. "9:00 AM" broke as "9:00" over "AM" in a narrow schedule column.
const narrowTime = (inner: string, width: number) =>
  `<!doctype html><title>Schedule</title><body style="font:16px sans-serif;margin:0"><p style="width:${width}px;margin:0">${inner}</p></body>`;

test("UI-206 fails a clock time whose AM or PM breaks onto the next line", async () => {
  for (const time of ["9:00 AM", "9:00 pm", "9 PM", "9:00 a.m.", "11:30 p.m."]) {
    const result = await runProbe(narrowTime(time, 20), false, "UI-206");
    expect({ time, status: result.status }).toEqual({ time, status: "fail" });
  }
});

test("UI-206 passes a clock time kept on one line", async () => {
  const cases: [string, number][] = [
    ["9:00&nbsp;AM", 20],
    ['<span style="white-space:nowrap">9:00 AM</span>', 20],
    ["9:00 AM", 400],
  ];
  for (const [time, width] of cases) {
    const result = await runProbe(narrowTime(time, width), false, "UI-206");
    expect({ time, status: result.status }).toEqual({ time, status: "pass" });
  }
});

// UI-278: on a phone, a grouped data table stacked into cards put each day heading ("Today, Dec 15") at x=17 while the
// rows beneath it started their text at x=29, because the heading lost the inset the rows took.
const groupedTable = (headingPadding: string, rowPadding: string, headingAttributes = 'scope="colgroup" colspan="2"') =>
  `<!doctype html><title>Schedule</title><body style="margin:0;font:14px sans-serif">
<table style="border-collapse:collapse;width:320px"><tbody>
<tr><th ${headingAttributes} style="text-align:left;padding:${headingPadding}">Today, Dec 15</th></tr>
<tr><td style="padding:${rowPadding}">Standup</td><td style="padding:${rowPadding}">9:00 AM</td></tr>
<tr><td style="padding:${rowPadding}">Review</td><td style="padding:${rowPadding}">11:00 AM</td></tr>
<tr><th ${headingAttributes} style="text-align:left;padding:${headingPadding}">Tomorrow, Dec 16</th></tr>
<tr><td style="padding:${rowPadding}">Planning</td><td style="padding:${rowPadding}">10:00 AM</td></tr>
</tbody></table></body>`;

test("UI-278 fails a group heading flush left of rows whose text is inset 12px", async () => {
  const result = await runProbe(groupedTable("6px 0", "6px 12px"), false, "UI-278");
  expect(result.status).toBe("fail");
});

test("UI-278 fails a rowgroup heading cell that is off the rows' text edge", async () => {
  const result = await runProbe(groupedTable("6px 0", "6px 12px", 'scope="rowgroup" colspan="2"'), false, "UI-278");
  expect(result.status).toBe("fail");
});

test("UI-278 passes a heading and rows that share the same 16px inset, as a desktop table does", async () => {
  expect(await runProbe(groupedTable("6px 16px", "6px 16px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 passes a sub-group deliberately indented 28px from its heading", async () => {
  expect(await runProbe(groupedTable("6px 16px", "6px 44px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 fails a heading inside an ARIA rowgroup that is off its rows' text edge", async () => {
  const group = (headingPadding: string) => `<!doctype html><title>Schedule</title><body style="margin:0;font:14px sans-serif">
<div role="table" aria-label="Schedule" style="width:320px"><div role="rowgroup">
<h3 style="margin:0;font-size:14px;padding:6px ${headingPadding}">Today, Dec 15</h3>
<div role="row" style="padding:6px 12px"><span role="cell">Standup</span> <span role="cell">9:00 AM</span></div>
<div role="row" style="padding:6px 12px"><span role="cell">Review</span> <span role="cell">11:00 AM</span></div>
</div></div></body>`;
  expect((await runProbe(group("0"), false, "UI-278")).status).toBe("fail");
  expect(await runProbe(group("12px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 fails a heading followed by a list whose items are inset, and passes it when they line up", async () => {
  const list = (headingPadding: string) => `<!doctype html><title>Inbox</title><body style="margin:0;font:14px sans-serif">
<section role="group" aria-labelledby="today" style="width:320px"><h3 id="today" style="margin:0;font-size:14px;padding:6px ${headingPadding}">Today</h3>
<ul style="margin:0;padding:0;list-style:none"><li style="padding:6px 12px">Standup notes</li><li style="padding:6px 12px">Review comments</li></ul></section></body>`;
  expect((await runProbe(list("0"), false, "UI-278")).status).toBe("fail");
  expect(await runProbe(list("12px"), false, "UI-278")).toEqual({ status: "pass" });
});

test("UI-278 is not applicable to a page with no group headings", async () => {
  const result = await runProbe(`<!doctype html><title>Note</title><body><p>Plain prose.</p></body>`, false, "UI-278");
  expect(result.status).toBe("not-applicable");
});

// UI-279: a code block's wrapped URL token took the whole row and the JSON comma after it landed alone on the next line.
const wrapped = (style: string, body: string) =>
  `<!doctype html><title>Schema</title><body style="margin:0;font:14px monospace"><pre style="margin:0;${style}">${body}</pre></body>`;
const urlList =
  '<span style="white-space:nowrap">"https://json-schema.org/draft/2020-12/schema"</span>,\n"https://example.com"';

test("UI-279 fails a comma that wraps onto a line of its own after a URL that filled the row", async () => {
  const result = await runProbe(wrapped("width:46.5ch;white-space:pre-wrap;overflow-wrap:anywhere", urlList), false, "UI-279");
  expect(result.status).toBe("fail");
});

test("UI-279 fails a closing parenthesis and a full stop that wrap alone, in prose as well as code", async () => {
  const prose = (body: string) =>
    `<!doctype html><title>Note</title><body style="margin:0;font:14px monospace"><p style="margin:0;width:10.5ch;overflow-wrap:anywhere">${body}</p></body>`;
  expect((await runProbe(prose("abcdefghij."), false, "UI-279")).status).toBe("fail");
  expect((await runProbe(prose("abcdefghij)."), false, "UI-279")).status).toBe("fail");
});

test("UI-279 passes the same block when the long line scrolls instead of wrapping", async () => {
  const result = await runProbe(wrapped("width:46.5ch;white-space:pre;overflow-x:auto", urlList), false, "UI-279");
  expect(result).toEqual({ status: "pass" });
});

test("UI-279 passes a closing brace or parenthesis that is on its own line in the source", async () => {
  const source = 'run({\n  "name": "build",\n  "target": "browser"\n})\n}';
  for (const style of ["width:12ch;white-space:pre-wrap", "width:40ch;white-space:pre", "width:12ch;white-space:pre-line"]) {
    expect(await runProbe(wrapped(style, source), false, "UI-279")).toEqual({ status: "pass" });
  }
});

test("UI-279 passes a brace after a line break element, and ordinary prose that wraps", async () => {
  const withBreak = `<!doctype html><title>Note</title><body style="font:14px sans-serif"><p style="width:120px">Closing<br>}</p></body>`;
  expect(await runProbe(withBreak, false, "UI-279")).toEqual({ status: "pass" });
  const prose = `<!doctype html><title>Note</title><body style="font:14px sans-serif"><p style="width:140px">She said: yes, indeed (twice); then left. Nobody (really) minded, so we went on.</p></body>`;
  expect(await runProbe(prose, false, "UI-279")).toEqual({ status: "pass" });
});

test("UI-279 is not applicable to a page with no text", async () => {
  const result = await runProbe(`<!doctype html><title>Empty</title><body><div style="width:10px;height:10px"></div></body>`, false, "UI-279");
  expect(result.status).toBe("not-applicable");
});

// UI-280 to UI-286 came from a design review of a prototype whose screens read as "all over the place". Each block
// is a page-sized version of what the review found, then the near misses the probe has to leave alone.
const page = (body: string, style = "") =>
  `<!doctype html><title>Screen</title><style>body{font:14px sans-serif;padding:24px;margin:0}button{font:inherit}.card{width:360px;border:1px solid #d4d9e1;border-radius:8px;padding:16px;display:grid;gap:12px}${style}</style><body>${body}</body>`;

test("UI-280 fails actions that sit on a different edge in each row, and passes ones that share an edge", async () => {
  const scattered = page(
    `<section class="card"><h2>Plan</h2><div><button>Edit plan</button></div><p>Renews on the 1st.</p><div style="text-align:right"><button>Cancel plan</button></div></section>`,
  );
  expect((await runProbe(scattered, false, "UI-280")).status).toBe("fail");
  const right = page(
    `<section class="card"><h2>Plan</h2><p>Renews on the 1st.</p><div style="text-align:right"><button>Edit plan</button></div><div style="text-align:right"><button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(right, false, "UI-280")).toEqual({ status: "pass" });
  const left = page(
    `<section class="card"><div><button>Edit plan</button></div><p>Renews on the 1st.</p><div><button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(left, false, "UI-280")).toEqual({ status: "pass" });
});

test("UI-280 reads a label rendered through a display-contents wrapper", async () => {
  const contents = page(
    `<section class="card"><h2>Plan</h2><div><button><span style="display:contents">Edit plan</span></button></div><p>Renews on the 1st.</p><div style="text-align:right"><button><span style="display:contents">Cancel plan</span></button></div></section>`,
  );
  expect((await runProbe(contents, false, "UI-280")).status).toBe("fail");
});

test("UI-280 leaves a button inside a floating wrapper alone", async () => {
  const floating = page(
    `<section class="card" style="position:relative;height:160px"><div style="position:absolute;top:8px;right:8px"><button>Help</button></div><div style="position:absolute;left:8px;bottom:8px"><button>Save</button></div></section>`,
  );
  const result = await runProbe(floating, false, "UI-280");
  expect(result.status).not.toBe("fail");
  const flow = page(
    `<section class="card"><div style="text-align:right"><button>Help</button></div><p>Body</p><div><button>Save</button></div></section>`,
  );
  expect((await runProbe(flow, false, "UI-280")).status).toBe("fail");
});

test("UI-280 passes buttons side by side in one row, even at both ends of it", async () => {
  const row = page(
    `<section class="card"><div style="display:flex;justify-content:space-between"><button>Back</button><button>Next</button></div></section>`,
  );
  expect(await runProbe(row, false, "UI-280")).toEqual({ status: "pass" });
});

test("UI-280 leaves an icon-only menu button and a button in another container alone", async () => {
  const menu = page(
    `<section class="card"><div style="text-align:right"><button aria-label="More"><svg width="16" height="16"></svg></button></div><div><button>Edit plan</button> <button>Cancel plan</button></div></section>`,
  );
  expect(await runProbe(menu, false, "UI-280")).toEqual({ status: "pass" });
  const nested = page(
    `<section class="card"><div><button>Edit plan</button></div><div class="card" style="width:auto;text-align:right"><button>Pause</button></div></section>`,
  );
  expect(await runProbe(nested, false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
});

test("UI-280 does not count an icon-only button whose label is an SVG title or visually hidden text", async () => {
  const hiddenLabels = (icon: string) =>
    page(
      `<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}</style><section class="card" style="position:relative"><div style="text-align:right"><button>${icon}</button></div><p>Renews on the 1st.</p><div><button>Edit plan</button></div></section>`,
    );
  expect(await runProbe(hiddenLabels(`<svg width="16" height="16"><title>More options</title></svg>`), false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
  expect(await runProbe(hiddenLabels(`<svg width="16" height="16"></svg><span class="sr">More options</span>`), false, "UI-280")).toEqual({ status: "not-applicable", reason: "No container holds two or more labelled actions." });
});

const composer = (gap: string, buttonName = "Send") =>
  page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><div style="margin-top:${gap};text-align:right"><button type="submit">${buttonName}</button></div></form>`,
  );

test("UI-281 fails a send button far below its composer and passes one attached to it", async () => {
  const far = await runProbe(composer("48px"), false, "UI-281");
  expect(far.status).toBe("fail");
  expect(await runProbe(composer("8px"), false, "UI-281")).toEqual({ status: "pass" });
  expect(await runProbe(composer("12px"), false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 measures a submit button outside the form that names it with the form attribute", async () => {
  const outside = (gap: string) =>
    page(
      `<form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="width:100%"></textarea></form><button type="submit" form="composer" style="margin-top:${gap}">Send</button>`,
    );
  expect((await runProbe(outside("48px"), false, "UI-281")).status).toBe("fail");
  expect(await runProbe(outside("8px"), false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 does not count a field inside the form that belongs to another form", async () => {
  const mixed = page(
    `<form id="other"></form><form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="display:block;width:320px"></textarea><input form="other" aria-label="Unrelated"><button type="submit" style="display:block;margin-top:48px">Send</button></form>`,
  );
  expect((await runProbe(mixed, false, "UI-281")).status).toBe("fail");
});

test("UI-281 treats a plaintext-only editable composer as a multi-line field", async () => {
  const editable = page(
    `<form style="width:360px"><div contenteditable="plaintext-only" aria-label="Message" style="min-height:72px;border:1px solid #ccc"></div><div style="margin-top:48px"><button type="submit">Send</button></div></form>`,
  );
  expect((await runProbe(editable, false, "UI-281")).status).toBe("fail");
});

test("UI-281 reads a send button's label, not its submitted value", async () => {
  const valued = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="display:block;width:100%"></textarea><div style="margin-top:48px"><button type="button" value="x">Send</button></div></form>`,
  );
  expect((await runProbe(valued, false, "UI-281")).status).toBe("fail");
});

test("UI-281 takes a send action's name from its aria-label", async () => {
  const named = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="display:block;width:100%"></textarea><div style="margin-top:48px"><button type="button" aria-label="Send"><svg width="16" height="16"></svg></button></div></form>`,
  );
  expect((await runProbe(named, false, "UI-281")).status).toBe("fail");
});

test("UI-281 counts a field outside the form that names it with the form attribute", async () => {
  const two = page(
    `<form id="composer" style="width:320px"><textarea aria-label="Message" rows="3" style="width:100%"></textarea></form><input form="composer" aria-label="Subject"><button type="submit" form="composer" style="margin-top:48px">Send</button>`,
  );
  expect(await runProbe(two, false, "UI-281")).toEqual({ status: "not-applicable", reason: "No container holds one multi-line field and one submit button." });
});

test("UI-281 uses the form a textarea names with the form attribute, not the page around it", async () => {
  const outside = page(
    `<input aria-label="Search"><form id="composer" style="width:320px"></form><textarea form="composer" aria-label="Message" rows="3" style="display:block;width:320px"></textarea><button type="submit" form="composer" style="display:block;margin-top:48px">Send</button>`,
  );
  expect((await runProbe(outside, false, "UI-281")).status).toBe("fail");
});

test("UI-281 measures a send action that is an input button", async () => {
  const input = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><div style="margin-top:48px"><input type="button" value="Send"></div></form>`,
  );
  expect((await runProbe(input, false, "UI-281")).status).toBe("fail");
});

test("UI-281 passes a button laid over the composer's corner", async () => {
  const overlaid = page(
    `<form style="position:relative;width:360px"><textarea aria-label="Message" rows="3" style="width:100%;box-sizing:border-box"></textarea><button type="submit" style="position:absolute;right:8px;bottom:8px">Send</button></form>`,
  );
  expect(await runProbe(overlaid, false, "UI-281")).toEqual({ status: "pass" });
});

test("UI-281 leaves a form with several fields, or a button that doesn't submit, alone", async () => {
  const several = page(
    `<form style="width:360px"><input aria-label="Subject"><textarea aria-label="Message" rows="3"></textarea><div style="margin-top:48px"><button type="submit">Send</button></div></form>`,
  );
  expect(await runProbe(several, false, "UI-281")).toEqual({ status: "not-applicable", reason: "No container holds one multi-line field and one submit button." });
  const attach = page(
    `<form style="width:360px"><textarea aria-label="Message" rows="3"></textarea><div style="margin-top:8px"><button type="button">Attach</button> <button type="submit">Send</button></div></form>`,
  );
  expect(await runProbe(attach, false, "UI-281")).toEqual({ status: "pass" });
});

const toggle = `<div role="group" aria-label="View" style="display:flex;flex:none"><button aria-pressed="true">Table</button><button aria-pressed="false">Chart</button></div>`;
const longHeading = `<h2 style="margin:0">Quarterly revenue by region and product line, compared with last year</h2>`;

test("UI-282 fails a toggle beside a heading that wraps, and passes a short heading or a stacked toggle", async () => {
  const wrapped = page(`<div style="display:flex;gap:12px;align-items:center;width:340px">${longHeading}${toggle}</div>`);
  expect((await runProbe(wrapped, false, "UI-282")).status).toBe("fail");
  const short = page(`<div style="display:flex;gap:12px;align-items:center;width:340px"><h2 style="margin:0">Revenue</h2>${toggle}</div>`);
  expect(await runProbe(short, false, "UI-282")).toEqual({ status: "pass" });
  const stacked = page(`<div style="display:grid;gap:8px;width:340px">${toggle}${longHeading}</div>`);
  expect(await runProbe(stacked, false, "UI-282")).toEqual({ status: "pass" });
});

test("UI-282 counts the lines of heading text inside a display-contents wrapper", async () => {
  const wrapped = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px"><h2 style="margin:0"><span style="display:contents">Quarterly revenue by region and product line across every market we serve</span></h2>${toggle}</div>`,
  );
  expect((await runProbe(wrapped, false, "UI-282")).status).toBe("fail");
});

test("UI-282 treats native radios in labels as the control group", async () => {
  const radios = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px">${longHeading}<div style="flex:none"><label><input type="radio" name="view" checked>Table</label><label><input type="radio" name="view">Chart</label></div></div>`,
  );
  expect((await runProbe(radios, false, "UI-282")).status).toBe("fail");
});

test("UI-282 ignores hidden text when it classifies a control group", async () => {
  const hiddenText = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px">${longHeading}<div style="flex:none"><span hidden>Choose view</span><button>Table</button><button>Chart</button></div></div>`,
  );
  expect((await runProbe(hiddenText, false, "UI-282")).status).toBe("fail");
});

test("UI-282 counts only controls that render in the group", async () => {
  const hidden = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px">${longHeading}<div><button>Options</button><button hidden>Chart</button></div></div>`,
  );
  expect((await runProbe(hidden, false, "UI-282")).status).not.toBe("fail");
});

test("UI-282 counts rendered lines, so an inline size change inside one line is not a wrap", async () => {
  const inline = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px"><h2 style="margin:0;font-size:24px">Revenue <small style="font-size:10px">2026</small></h2>${toggle}</div>`,
  );
  expect(await runProbe(inline, false, "UI-282")).toEqual({ status: "pass" });
});

test("UI-282 ignores text taken out of the flow, such as an offscreen accessibility suffix", async () => {
  const hidden = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px"><h2 style="margin:0">Revenue<span style="position:absolute;top:-10000px;left:0">, section heading for the quarterly revenue chart</span></h2>${toggle}</div>`,
  );
  expect(await runProbe(hidden, false, "UI-282")).toEqual({ status: "pass" });
});

test("UI-282 ignores in-flow text that is not visible", async () => {
  const hidden = page(
    `<div style="display:flex;gap:12px;align-items:center;width:340px"><h2 style="margin:0">Revenue<span style="display:block;visibility:hidden">Internal forecast</span></h2>${toggle}</div>`,
  );
  expect(await runProbe(hidden, false, "UI-282")).toEqual({ status: "pass" });
});

test("UI-282 leaves a toggle that the neighbouring text names, and a row of three things, alone", async () => {
  const named = page(
    `<div style="display:flex;gap:12px;width:340px"><p id="view-name" style="margin:0">Choose how the quarterly revenue by region and product line is shown to everyone</p><div role="group" aria-labelledby="view-name" style="display:flex">${toggle.replace(/^<div[^>]*>|<\/div>$/g, "")}</div></div>`,
  );
  expect(await runProbe(named, false, "UI-282")).toEqual({ status: "not-applicable", reason: "No row pairs a group of controls with a block of text." });
  const three = page(`<div style="display:flex;gap:12px;width:340px">${longHeading}${toggle}<button>Export</button></div>`);
  expect(await runProbe(three, false, "UI-282")).toEqual({ status: "not-applicable", reason: "No row pairs a group of controls with a block of text." });
});

const rows = (style: string, items = ["Water the ferns", "Call the landlord", "Book the dentist"]) =>
  page(`<ul style="list-style:none;margin:0;padding:0;width:320px;display:grid;gap:6px">${items.map((item) => `<li style="padding:8px 10px;${style}">${item}</li>`).join("")}</ul>`);

test("UI-283 leaves rows that are themselves custom radios or options alone", async () => {
  const frame = "border:1px solid #c7ccd4;border-radius:8px";
  for (const role of ["radio", "option"]) {
    const rows = page(
      `<div style="width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<div role="${role}" aria-checked="false" style="padding:8px;${frame}">${item}</div>`).join("")}</div>`,
    );
    expect((await runProbe(rows, false, "UI-283")).status).not.toBe("fail");
  }
});

test("UI-283 fails a list whose every row draws its own frame, and passes dividers", async () => {
  expect((await runProbe(rows("border:1px solid #d4d9e1;border-radius:6px"), false, "UI-283")).status).toBe("fail");
  expect((await runProbe(rows("box-shadow:0 1px 4px rgba(0,0,0,.2)"), false, "UI-283")).status).toBe("fail");
  expect(await runProbe(rows("border-bottom:1px solid #d4d9e1"), false, "UI-283")).toEqual({ status: "pass" });
});

test("UI-283 counts a hard offset shadow on both axes as a frame, and one axis as a divider", async () => {
  expect((await runProbe(rows("box-shadow:2px 2px 0 #000"), false, "UI-283")).status).toBe("fail");
  expect(await runProbe(rows("box-shadow:0 1px 0 #d4d9e1"), false, "UI-283")).toEqual({ status: "pass" });
});

test("UI-283 leaves a grid alone when its columns carry different classes", async () => {
  const card = (cls: string) => `<div class="${cls}" style="border:1px solid #ccc;padding:8px">Card</div>`;
  const grid = page(
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;width:400px">${[0, 1, 2, 3, 4, 5].map((index) => card(index % 2 ? "secondary" : "primary")).join("")}</div>`,
  );
  expect((await runProbe(grid, false, "UI-283")).status).not.toBe("fail");
});

test("UI-283 leaves two rows, a grid of cards, tall cards and choice rows alone", async () => {
  const frame = "border:1px solid #d4d9e1;border-radius:6px";
  expect(await runProbe(rows(frame, ["One", "Two"]), false, "UI-283")).toEqual({ status: "not-applicable", reason: "No list of three or more stacked rows in scope." });
  const grid = page(
    `<ul style="list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,100px);gap:8px">${["A", "B", "C"].map((item) => `<li style="padding:8px;${frame}">${item}</li>`).join("")}</ul>`,
  );
  expect((await runProbe(grid, false, "UI-283")).status).not.toBe("fail");
  const tall = page(
    `<ul style="list-style:none;margin:0;padding:0;width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<li style="padding:8px;height:140px;${frame}">${item}</li>`).join("")}</ul>`,
  );
  expect((await runProbe(tall, false, "UI-283")).status).not.toBe("fail");
  const choices = page(
    `<div style="width:320px;display:grid;gap:6px">${["A", "B", "C"].map((item) => `<label style="padding:8px;${frame}"><input type="radio" name="plan"> ${item}</label>`).join("")}</div>`,
  );
  expect((await runProbe(choices, false, "UI-283")).status).not.toBe("fail");
});

const choice = (indent: string, described = true) =>
  page(
    `<div style="display:flex;gap:8px;align-items:flex-start;width:320px"><input type="checkbox" id="c" ${described ? 'aria-describedby="d"' : ""} style="margin:3px 0 0"><div><label for="c">Weekly digest</label><div id="d" style="margin-left:${indent}">A summary of new activity, every Monday.</div></div></div>`,
  );

test("UI-284 fails a description indented past its label, and passes one on the label's edge", async () => {
  expect((await runProbe(choice("24px"), false, "UI-284")).status).toBe("fail");
  expect(await runProbe(choice("0"), false, "UI-284")).toEqual({ status: "pass" });
  expect(await runProbe(choice("2px"), false, "UI-284")).toEqual({ status: "pass" });
});

test("UI-284 finds a description that follows the label with no aria-describedby, and ignores a description beside the label", async () => {
  expect((await runProbe(choice("24px", false), false, "UI-284")).status).toBe("fail");
  const beside = page(
    `<div style="display:flex;gap:8px;width:320px"><input type="checkbox" id="c" aria-describedby="d"><label for="c">Weekly digest</label><span id="d" style="margin-left:24px">Every Monday</span></div>`,
  );
  expect(await runProbe(beside, false, "UI-284")).toEqual({ status: "not-applicable", reason: "No checkbox, radio or switch has a description under its label." });
});

test("UI-284 finds a description nested inside a wrapping label", async () => {
  const nested = (indent: string) =>
    page(
      `<label style="display:block;width:320px"><input type="checkbox">Weekly digest<span style="display:block;margin-left:${indent}">Every Monday</span></label>`,
    );
  expect((await runProbe(nested("24px"), false, "UI-284")).status).toBe("fail");
  expect(await runProbe(nested("0"), false, "UI-284")).toEqual({ status: "pass" });
});

test("UI-284 finds a description in a wrapping label whose own text is a block too", async () => {
  const blocks = (indent: string) =>
    page(
      `<label style="display:block;width:320px"><input type="checkbox"><span style="display:block">Weekly digest</span><span style="display:block;margin-left:${indent}">Every Monday</span></label>`,
    );
  expect((await runProbe(blocks("24px"), false, "UI-284")).status).toBe("fail");
});

test("UI-284 measures a custom switch labelled and described by ARIA references", async () => {
  const custom = (indent: string) =>
    page(
      `<div style="width:320px"><div role="switch" aria-checked="false" aria-labelledby="n" aria-describedby="d" tabindex="0" style="display:inline-block;width:32px;height:18px;vertical-align:top"></div><span id="n">Weekly digest</span><div id="d" style="margin-left:${indent}">Every Monday</div></div>`,
    );
  expect((await runProbe(custom("40px"), false, "UI-284")).status).toBe("fail");
});

test("UI-284 still finds a nested description when a line break follows the label", async () => {
  const withBreak = page(
    `<div style="width:320px"><label style="display:block"><input type="checkbox"><span style="display:block">Weekly digest</span><span style="display:block;margin-left:24px">Every Monday</span></label><br></div>`,
  );
  expect((await runProbe(withBreak, false, "UI-284")).status).toBe("fail");
});

test("UI-284 reads a description held by a display-contents wrapper named by aria-describedby", async () => {
  const wrapped = page(
    `<div style="width:320px"><label for="w" style="display:block"><input id="w" type="checkbox" aria-describedby="d">Weekly digest</label><div id="d" style="display:contents"><p style="margin:0 0 0 24px">Every Monday</p></div></div>`,
  );
  expect((await runProbe(wrapped, false, "UI-284")).status).toBe("fail");
});

test("UI-284 does not take the next checkbox's label for a description", async () => {
  const stacked = page(
    `<div style="width:320px"><div><input type="checkbox" id="a"><label for="a">Enable alerts</label></div><div style="margin-left:24px"><input type="checkbox" id="b"><label for="b">Also email me</label></div></div>`,
  );
  expect(await runProbe(stacked, false, "UI-284")).toEqual({ status: "not-applicable", reason: "No checkbox, radio or switch has a description under its label." });
  const siblings = page(
    `<div style="width:320px"><input type="checkbox" id="a"><label for="a" style="display:block">Enable alerts</label><label style="display:block;margin-left:24px"><input type="checkbox">Also email me</label></div>`,
  );
  expect((await runProbe(siblings, false, "UI-284")).status).not.toBe("fail");
});

test("UI-284 measures the label's visible text, not a hidden fragment before it", async () => {
  const hiddenFirst = page(
    `<div style="display:flex;gap:8px;align-items:flex-start;width:320px"><input type="checkbox" id="c" aria-describedby="d" style="margin:3px 0 0"><div><label for="c"><span style="visibility:hidden;display:inline-block;width:30px;overflow:hidden">x</span>Weekly digest</label><div id="d" style="margin-left:30px">A summary of new activity, every Monday.</div></div></div>`,
  );
  expect(await runProbe(hiddenFirst, false, "UI-284")).toEqual({ status: "pass" });
});

const scrolling = (barStyle: string, listStyle = "") =>
  page(
    `<main><ul style="list-style:none;margin:0;padding:0 0 ${listStyle};">${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Item ${index + 1}</li>`).join("")}</ul></main><div id="bar" style="${barStyle};left:0;right:0;bottom:0;height:56px;background:#eef;border-top:1px solid #ccd;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
  );

test("UI-285 fails a fixed bar over the last item, and passes one the content leaves room for", async () => {
  const covered = await runProbe(scrolling("position:fixed"), false, "UI-285");
  expect(covered.status).toBe("fail");
  expect(await runProbe(scrolling("position:fixed", "64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect(await runProbe(scrolling("position:fixed", "56px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 measures at the end of the scroll when the page scrolls smoothly", async () => {
  const smooth = (listStyle = "") =>
    scrolling("position:fixed", listStyle).replace("<main>", "<style>html{scroll-behavior:smooth}</style><main>");
  expect((await runProbe(smooth(), false, "UI-285")).status).toBe("fail");
  expect(await runProbe(smooth("64px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 scrolls the container a fixed bar overlays, not only the document", async () => {
  const contained = (padding: string) =>
    page(
      `<style>html,body{height:100%;margin:0;padding:0;overflow:hidden}</style><div style="height:100vh;overflow-y:auto"><ul style="list-style:none;margin:0;padding:0 0 ${padding}">${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Item ${index + 1}</li>`).join("")}</ul></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect((await runProbe(contained("0"), false, "UI-285")).status).toBe("fail");
  expect(await runProbe(contained("64px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 measures the text, so bottom padding on the last element that reserves room for the bar passes", async () => {
  const last = (padding: string) =>
    page(
      `<main><p style="margin:0;padding:0 0 ${padding}">${"A long final paragraph of body text. ".repeat(900)}</p></main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect((await runProbe(last("0"), false, "UI-285")).status).toBe("fail");
  expect(await runProbe(last("64px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 scrolls a content region that ends where the bar begins, and ignores clipped overflow", async () => {
  const region = (padding: string) =>
    page(
      `<style>html,body{height:100%;margin:0;padding:0;overflow:hidden}</style><main style="height:calc(100vh - 56px);overflow:auto"><ul style="list-style:none;margin:0;padding:0 0 ${padding}">${Array.from({ length: 40 }, (_, index) => `<li style="padding:10px 0">Item ${index + 1}</li>`).join("")}</ul></main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(region("0"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 clips only along the axis an ancestor clips", async () => {
  const wrapper = (overflow: string) =>
    page(
      `<main><div style="height:300px;${overflow}"><p style="margin:0">${"A long paragraph of body text. ".repeat(900)}</p></div></main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect((await runProbe(wrapper("overflow-x:clip;overflow-y:visible"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 scrolls the scope itself when it is the container", async () => {
  const scope = page(
    `<style>html,body{height:100%;margin:0;padding:0;overflow:hidden}</style><div id="pane" style="height:100vh;overflow-y:auto"><ul style="list-style:none;margin:0;padding:0 0 64px">${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Item ${index + 1}</li>`).join("")}</ul><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div></div>`,
  );
  const probe = allProbes.find((candidate) => candidate.id === "UI-285")!;
  const tab = await browser.newPage();
  try {
    await tab.setContent(scope);
    expect(await probe.run({ page: tab, scope: tab.locator("#pane"), mode: "fixture" })).toEqual({ status: "pass" });
  } finally {
    await tab.close();
  }
});

test("UI-285 clips a text element against its own overflow", async () => {
  const truncated = page(
    `<main><ul style="list-style:none;margin:0;padding:0">${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Item ${index + 1}</li>`).join("")}</ul><p style="margin:0 0 64px;height:40px;overflow:hidden">${"A long closing note that is cut off by its own height. ".repeat(40)}</p></main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
  );
  expect(await runProbe(truncated, false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 measures every scroll region the bar overlays at its end", async () => {
  const panes = (padding: string) =>
    page(
      `<style>html,body{height:100%;margin:0;padding:0;overflow:hidden}.pane{height:100vh;overflow-y:auto;width:50%;float:left}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div class="pane"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Left ${index + 1}</li>`).join("")}</ul></div><div class="pane"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Right ${index + 1}</li>`).join("")}</ul></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(panes("64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(panes("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 measures the document too when it scrolls beside a pane", async () => {
  const mixed = (padding: string) =>
    page(
      `<style>body{margin:0}aside{position:fixed;left:0;top:0;width:200px;height:100vh;overflow-y:auto}main{margin-left:220px;padding-bottom:${padding}}</style><aside>${Array.from({ length: 40 }, (_, index) => `<div style="padding:10px 0">Side ${index + 1}</div>`).join("")}<div style="height:80px"></div></aside><main>${Array.from({ length: 40 }, (_, index) => `<p style="margin:0;padding:10px 0">Page ${index + 1}</p>`).join("")}</main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(mixed("80px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(mixed("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 finds a pane that starts below the fold", async () => {
  const lower = (padding: string) =>
    page(
      `<style>body{margin:0}.pane{height:100vh;overflow-y:auto}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div style="height:150vh">Intro</div><div class="pane"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Row ${index + 1}</li>`).join("")}</ul></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(lower("64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(lower("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 measures a short pane the bar overlays", async () => {
  const short = (padding: string) =>
    page(
      `<style>body{margin:0;height:100vh;overflow:hidden}.pane{margin-top:calc(100vh - 300px);height:300px;overflow-y:auto}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div class="pane"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Row ${index + 1}</li>`).join("")}</ul></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(short("64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(short("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 measures a pane nested at the end of another scrolling pane", async () => {
  const nested = (padding: string) =>
    page(
      `<style>html,body{margin:0;height:100%;overflow:hidden}.outer{height:100vh;overflow-y:auto}.inner{height:100vh;overflow-y:auto}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div class="outer"><div style="height:120vh">Intro</div><div class="inner"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Row ${index + 1}</li>`).join("")}</ul></div></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(nested("64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(nested("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 leaves a sticky header that sets bottom alone", async () => {
  const header = page(
    `<style>body{margin:0}</style><header style="position:sticky;top:0;bottom:0;height:56px;background:#eef;display:flex;gap:8px;align-items:center;padding:0 16px"><button>Menu</button><button>Search</button></header><main>${Array.from({ length: 60 }, (_, index) => `<p style="margin:0;padding:10px 16px">Line ${index + 1}</p>`).join("")}</main>`,
  );
  expect((await runProbe(header, false, "UI-285")).status).not.toBe("fail");
});

test("UI-285 ignores content inside a floating toast painted above the bar", async () => {
  const toast = page(
    `<style>body{margin:0}main{padding-bottom:80px}</style><main>${Array.from({ length: 5 }, (_, index) => `<p style="margin:0;padding:10px 16px">Line ${index + 1}</p>`).join("")}</main><div style="position:fixed;right:16px;bottom:8px;z-index:20;background:#fff;border:1px solid #ccc"><p style="margin:0;padding:8px">Saved</p></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
  );
  expect((await runProbe(toast, false, "UI-285")).status).not.toBe("fail");
});

test("UI-285 scrolls a container that holds the scope", async () => {
  const outerPage = (padding: string) =>
    `<style>html,body{margin:0;height:100%;overflow:hidden}.shell{height:100vh;overflow-y:auto}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div class="shell"><div id="scope"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Row ${index + 1}</li>`).join("")}</ul><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div></div></div>`;
  expect(await runProbe(page(outerPage("64px")), false, "UI-285", "#scope")).toEqual({ status: "pass" });
  expect((await runProbe(page(outerPage("0")), false, "UI-285", "#scope")).status).toBe("fail");
});

test("UI-285 measures absolutely positioned rows that scroll beneath the bar", async () => {
  const virtual = (height: string) =>
    page(
      `<style>html,body{margin:0;height:100%;overflow:hidden}.list{position:relative;height:100vh;overflow-y:auto}.row{position:absolute;left:0;right:0;height:40px;line-height:40px}</style><div class="list"><div style="position:relative;height:${height}">${Array.from({ length: 30 }, (_, index) => `<div class="row" style="top:${index * 40}px">Row ${index + 1}</div>`).join("")}</div></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;z-index:5;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
    );
  expect(await runProbe(virtual("1264px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(virtual("1200px"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 counts a bar that ignores pointer events as covering what is under it", async () => {
  const passThrough = (padding: string) =>
    page(
      `<style>body{margin:0}main{padding-bottom:${padding}}</style><main>${Array.from({ length: 40 }, (_, index) => `<p style="margin:0;padding:10px 16px">Line ${index + 1}</p>`).join("")}</main><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;pointer-events:none;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button style="pointer-events:auto">Cancel</button><button style="pointer-events:auto">Save</button></div>`,
    );
  expect((await runProbe(passThrough("0"), false, "UI-285")).status).toBe("fail");
  expect(await runProbe(passThrough("80px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 honours clipping by an ancestor outside the scope", async () => {
  const clipped = page(
    `<style>body{margin:0}</style><div style="height:300px;overflow:hidden"><section id="scope">${Array.from({ length: 40 }, (_, index) => `<p style="margin:0;padding:10px 16px">Line ${index + 1}</p>`).join("")}<div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div></section></div>`,
  );
  expect((await runProbe(clipped, false, "UI-285", "#scope")).status).not.toBe("fail");
});

test("UI-285 waits for rows that a scroll handler mounts before measuring", async () => {
  const mounted = (height: string) =>
    page(
      `<style>html,body{margin:0;height:100%;overflow:hidden}.list{position:relative;height:100vh;overflow-y:auto}.row{position:absolute;left:0;right:0;height:40px;line-height:40px}</style><div class="list" id="list"><div id="space" style="position:relative;height:${height}"></div></div><div style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eef;z-index:5;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div><script>const list=document.getElementById("list"),space=document.getElementById("space");const draw=()=>{requestAnimationFrame(()=>{space.innerHTML="";const first=Math.floor(list.scrollTop/40);for(let i=first;i<first+30&&i<40;i++){const row=document.createElement("div");row.className="row";row.style.top=i*40+"px";row.textContent="Row "+(i+1);space.append(row)}})};list.addEventListener("scroll",draw);draw();</script>`,
    );
  expect((await runProbe(mounted("1600px"), false, "UI-285")).status).toBe("fail");
  expect(await runProbe(mounted("1664px"), false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 takes a pane inside a sticky bar's scroller to its end", async () => {
  const sticky = (padding: string) =>
    page(
      `<style>html,body{margin:0;height:100%;overflow:hidden}.shell{height:100vh;overflow-y:auto}.pane{height:100vh;overflow-y:auto}ul{list-style:none;margin:0;padding:0 0 ${padding}}</style><div class="shell"><div style="height:120vh">Intro</div><div class="pane"><ul>${Array.from({ length: 30 }, (_, index) => `<li style="padding:10px 0">Row ${index + 1}</li>`).join("")}</ul></div><div style="position:sticky;bottom:0;margin-top:-56px;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div></div>`,
    );
  expect(await runProbe(sticky("64px"), false, "UI-285")).toEqual({ status: "pass" });
  expect((await runProbe(sticky("0"), false, "UI-285")).status).toBe("fail");
});

test("UI-285 leaves a sticky header that docks to the top only after scrolling", async () => {
  const late = page(
    `<style>body{margin:0}</style><div style="height:60vh">Opening section</div><header style="position:sticky;top:0;bottom:0;height:56px;background:#eef;display:flex;gap:8px;align-items:center;padding:0 16px"><button>Menu</button><button>Search</button></header><main>${Array.from({ length: 60 }, (_, index) => `<p style="margin:0;padding:10px 16px">Line ${index + 1}</p>`).join("")}</main>`,
  );
  expect((await runProbe(late, false, "UI-285")).status).not.toBe("fail");
});

test("UI-285 tests each text fragment, not the box around all of them", async () => {
  const sideBar = page(
    `<main><p style="margin:0;line-height:40px">${"Words that fill every line of the paragraph across the page. ".repeat(60)}<br>End.</p></main><div style="position:fixed;right:0;bottom:0;width:60%;height:56px;background:#eef;display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:0 16px"><button>Cancel</button><button>Save</button></div>`,
  );
  expect(await runProbe(sideBar, false, "UI-285")).toEqual({ status: "pass" });
});

test("UI-285 passes a bar that sits in the flow, and a floating button", async () => {
  const inFlow = page(
    `<main><ul style="list-style:none;margin:0;padding:0">${Array.from({ length: 30 }, (_, index) => `<li>Item ${index + 1}</li>`).join("")}</ul></main><div style="position:sticky;bottom:0;height:56px;background:#eef;display:flex;justify-content:flex-end"><button>Save</button></div>`,
  );
  expect(await runProbe(inFlow, false, "UI-285")).toEqual({ status: "pass" });
  const floating = page(
    `<ul style="list-style:none;margin:0;padding:0">${Array.from({ length: 30 }, (_, index) => `<li>Item ${index + 1}</li>`).join("")}</ul><button style="position:fixed;right:16px;bottom:16px;width:56px;height:56px">+</button>`,
  );
  expect(await runProbe(floating, false, "UI-285")).toEqual({ status: "not-applicable", reason: "No fixed or sticky bar with controls is docked to the bottom." });
});

test("UI-285 leaves the page scrolled where it was", async () => {
  const probe = allProbes.find((candidate) => candidate.id === "UI-285")!;
  const tab = await browser.newPage();
  try {
    await tab.setContent(scrolling("position:fixed"));
    await tab.evaluate(() => window.scrollTo(0, 40));
    await probe.run({ page: tab, scope: tab.locator("body"), mode: "fixture" });
    expect(await tab.evaluate(() => window.scrollY)).toBe(40);
  } finally {
    await tab.close();
  }
});

const profile = (inner: string) =>
  page(`<form style="width:320px"><label for="n">Display name</label><input id="n" value="Sam">${inner}</form>`);

test("UI-286 fails an instruction where the Save button belongs, and passes a Save button", async () => {
  expect((await runProbe(profile(`<p>Change a value to save</p>`), false, "UI-286")).status).toBe("fail");
  expect((await runProbe(profile(`<p>Edit your name to save it.</p>`), false, "UI-286")).status).toBe("fail");
  expect(await runProbe(profile(`<button type="submit">Save changes</button>`), false, "UI-286")).toEqual({ status: "pass" });
  expect(await runProbe(profile(`<p>Change a value to save</p><button type="submit" disabled>Save</button>`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 reads a hint that has inline markup inside it", async () => {
  expect((await runProbe(profile(`<p>Change a value to <strong>save</strong></p>`), false, "UI-286")).status).toBe("fail");
  expect(await runProbe(profile(`<p>Change a value to <strong>save</strong></p><button type="submit">Save</button>`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 ignores a hidden fragment of the hint, and accepts a native submit button of any name", async () => {
  expect(await runProbe(profile(`<p>Change a value <span hidden>to save</span> to preview it.</p>`), false, "UI-286")).toEqual({ status: "pass" });
  expect(await runProbe(profile(`<p>Change a value to submit</p><button>Publish</button>`), false, "UI-286")).toEqual({ status: "pass" });
  expect((await runProbe(profile(`<p>Change a value to submit</p><button type="button">Publish</button>`), false, "UI-286")).status).toBe("fail");
});

test("UI-286 accepts a save button outside the form that names it with the form attribute", async () => {
  const outside = page(
    `<form id="settings" style="width:320px"><label for="n">Display name</label><input id="n" value="Sam"><p>Change a value to save</p></form><button form="settings">Save</button>`,
  );
  expect(await runProbe(outside, false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 reads a hint broken by a line break, and accepts a named input button", async () => {
  expect((await runProbe(profile(`<p>Change a value<br>to save</p>`), false, "UI-286")).status).toBe("fail");
  expect(await runProbe(profile(`<p>Change a value to save</p><input type="button" value="Save">`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 ignores a button that submits a different form", async () => {
  const other = page(
    `<form id="other"></form><form style="width:320px"><label for="n">Display name</label><input id="n" value="Sam"><p>Change a value to save</p><button type="submit" form="other">Save</button></form>`,
  );
  expect((await runProbe(other, false, "UI-286")).status).toBe("fail");
});

test("UI-286 reads a button's label, not its submitted value", async () => {
  expect(await runProbe(profile(`<p>Change a value to save</p><button type="button" value="profile">Save</button>`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 reads hint text inside a display-contents wrapper", async () => {
  expect((await runProbe(profile(`<p>Change a value <span style="display:contents">to save</span></p>`), false, "UI-286")).status).toBe("fail");
});

test("UI-286 does not read a hidden display-contents wrapper inside a visible hint", async () => {
  expect(await runProbe(profile(`<p>Change a value <span style="display:contents;visibility:hidden">to save</span></p>`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 takes a save action's name from its aria-label", async () => {
  expect(await runProbe(profile(`<p>Change a value to save</p><button type="button" aria-label="Save"><svg width="16" height="16"></svg></button>`), false, "UI-286")).toEqual({ status: "pass" });
});

test("UI-286 reads a hint held entirely by a display-contents element", async () => {
  const whole = page(`<form style="width:320px"><label for="n">Display name</label><input id="n" value="Sam"><span style="display:contents">Change a value to save</span></form>`);
  expect((await runProbe(whole, false, "UI-286")).status).toBe("fail");
});

test("UI-286 leaves other uses of the words alone", async () => {
  expect(await runProbe(profile(`<p>No changes to save</p>`), false, "UI-286")).toEqual({ status: "pass" });
  expect(await runProbe(profile(`<p>Your name is shown to everyone</p>`), false, "UI-286")).toEqual({ status: "pass" });
  expect(await runProbe(page(`<p>Change a value to save</p>`), false, "UI-286")).toEqual({ status: "not-applicable", reason: "No form or group of fields in scope." });
});

// UI-161 compared rectangles alone, so it reported a badge and a title that sit on different layers: a page button
// under a modal sheet against the sheet's title, chips under a side sheet, a sticky bar over a heading scrolled
// beneath it, and the invisible words of a visually hidden heading (stevekinney/loupe#15).
const pill = "border-radius:6px;background:#eee;border:0;padding:4px 8px";
const parked = (where: string, extra = "") =>
  page(
    `${where}<div style="width:210px;position:relative"><b style="display:block">Quarterly billing report</b><span style="position:absolute;top:2px;left:120px;${pill};${extra}">New</span></div>`,
  );

async function runScrolled(html: string, top: number, id: string) {
  const probe = allProbes.find((candidate) => candidate.id === id);
  if (!probe) throw new Error(`${id} probe missing`);
  const tab = await browser.newPage();
  try {
    await tab.setContent(html);
    await tab.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
    const result = await probe.run({ page: tab, scope: tab.locator("body"), mode: "fixture" });
    return { result, scrollY: await tab.evaluate(() => scrollY) };
  } finally {
    await tab.close();
  }
}

test("UI-161 ignores a page button covered by a modal sheet whose title sits over it", async () => {
  const modal = `<!doctype html><title>Screen</title><body style="margin:0"><button style="${pill};position:relative;top:20px;left:10px">Import</button><div style="position:fixed;inset:0;background:white"><h2 style="margin:20px 10px">Radius presets</h2></div></body>`;
  expect(await runProbe(modal, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 ignores filter chips in the page under an open side sheet", async () => {
  const sheet = page(
    `<div style="display:flex;gap:6px"><span style="${pill}">All</span><span style="${pill}">Open</span><span style="${pill}">Closed</span></div><aside role="dialog" style="position:fixed;top:0;bottom:0;left:0;width:300px;background:white;padding:24px"><h2 style="margin:0">Filter runs</h2></aside>`,
  );
  expect(await runProbe(sheet, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 ignores a heading that has scrolled beneath a sticky bar's buttons", async () => {
  const bar = page(
    `<header style="position:sticky;top:0;height:48px;background:white;display:flex;gap:8px;align-items:center;padding:0 24px;margin:-24px -24px 0"><button style="${pill}">Export</button><button style="${pill}">Share</button></header><div style="height:200px"></div><h2 style="margin:0">Typography scale</h2><div style="height:2000px"></div>`,
  );
  const { result } = await runScrolled(bar, 240, "UI-161");
  expect(result).toEqual({ status: "pass" });
});

test("UI-161 ignores the words of a visually hidden heading beside a button", async () => {
  const hidden = page(
    `<div style="position:relative"><h2 style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0">Theme builder settings and checks</h2><button style="${pill}">Checks</button></div>`,
  );
  expect(await runProbe(hidden, false, "UI-161")).toEqual({ status: "pass" });
});

test("UI-161 still fails a badge parked on a title, below the fold, and with pointer-events none", async () => {
  expect((await runProbe(parked(""), false, "UI-161")).status).toBe("fail");
  const { result, scrollY } = await runScrolled(parked('<div style="height:3000px"></div>'), 0, "UI-161");
  expect(result.status).toBe("fail");
  expect(scrollY).toBe(0);
  expect((await runProbe(parked("", "pointer-events:none"), false, "UI-161")).status).toBe("fail");
});

test("UI-161 still fails a parked badge whose title sits in a boxless or zero-height wrapper", async () => {
  const wrapped = (wrapper: string) =>
    page(
      `<div style="width:210px;position:relative"><div style="${wrapper}"><b style="display:block">Quarterly billing report</b></div><span style="position:absolute;top:2px;left:120px;${pill}">New</span></div>`,
    );
  expect((await runProbe(wrapped("display:contents"), false, "UI-161")).status).toBe("fail");
  expect((await runProbe(wrapped("height:0"), false, "UI-161")).status).toBe("fail");
});

// UI-001 and UI-002 measured visually hidden text: the clipped header row of a table that reflows into labelled
// blocks on a phone, and a changed row's hidden ", shipped value" words. Text clipped to a pixel lays out at full
// width past its box, though nothing visible moves (found on the theme builder at 320px).
const srOnly = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";

test("UI-001 passes a table whose header row is visually hidden, and still fails visible overflow", async () => {
  const stacked = page(
    `<div style="width:272px"><table style="display:block;width:100%"><thead style="${srOnly}"><tr style="display:block"><th style="display:block;padding:4px 8px;white-space:nowrap">Token</th><th style="display:block;padding:4px 8px;white-space:nowrap">Applies in</th></tr></thead><tbody style="display:block"><tr style="display:block"><th style="display:block">accent.text</th><td style="display:flex;gap:8px">light mode</td></tr></tbody></table></div>`,
  );
  expect(await runProbe(stacked, false, "UI-001")).toEqual({ status: "pass" });
  const visible = page(`<div style="width:120px"><p style="width:120px">${"x".repeat(60)}</p></div>`);
  expect((await runProbe(visible, false, "UI-001")).status).toBe("fail");
});

test("UI-002 leaves out a button's visually hidden words, and still fails a visible label past the button", async () => {
  const changedRow = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start">text<span style="${srOnly}">, shipped value oklch(45% 0.22 270) before this change</span></button></div>`,
  );
  expect(await runProbe(changedRow, false, "UI-002")).toEqual({ status: "pass" });
  const spilled = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start;white-space:nowrap">text<span style="position:absolute;left:100%;white-space:nowrap">shipped value oklch(45% 0.22 270)</span></button></div>`,
  );
  expect((await runProbe(spilled, false, "UI-002")).status).toBe("fail");
});

test("UI-002 counts clip as hiding only when its rectangle is a pixel or two", async () => {
  // The label spills to the left, which scrollWidth does not count, so only the label measurement can catch it.
  const whole = page(
    `<div style="position:relative;width:300px;height:40px;margin-left:300px"><button style="position:absolute;clip:rect(auto,auto,auto,auto);width:300px;text-align:start;white-space:nowrap">text<span style="position:absolute;right:100%;white-space:nowrap">shipped value oklch(45% 0.22 270)</span></button></div>`,
  );
  expect((await runProbe(whole, false, "UI-002")).status).toBe("fail");
  const classic = page(
    `<div style="width:300px"><button style="position:relative;display:block;width:100%;text-align:start">text<span style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">, shipped value oklch(45% 0.22 270) before this change</span></button></div>`,
  );
  expect(await runProbe(classic, false, "UI-002")).toEqual({ status: "pass" });
});
