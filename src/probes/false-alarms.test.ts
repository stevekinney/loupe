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
