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

// Review findings on UI-264. An icon-only button is one with no text a person can see: an SVG title or a visually
// hidden label does not make it a text button. Only paint that draws counts, at the opacity it is drawn with.
const iconButton = (svg: string) => `<!doctype html><title>Toolbar</title>
<body style="background:#fff"><button type="button" style="background:#fff;border:1px solid #555;padding:8px">
<svg viewBox="0 0 24 24" width="16" height="16">${svg}</svg></button></body>`;

test("UI-264 judges an icon-only button whose SVG carries a title", async () => {
  const result = await runProbe(
    iconButton('<title>Edit</title><path d="M4 20h16" stroke="#ddd" stroke-width="2" fill="none"/>'),
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

test("UI-264 does not count the fill a line never paints", async () => {
  const result = await runProbe(
    iconButton('<line x1="4" y1="12" x2="20" y2="12" stroke="#ddd" stroke-width="2"/>'),
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

test("UI-264 reads an icon's fill at the opacity it is painted with", async () => {
  const result = await runProbe(
    iconButton('<path d="M4 4h16v16H4z" fill="#000" fill-opacity="0.1"/>'),
    false,
    "UI-264",
  );
  expect(result.status).toBe("fail");
});

test("UI-264 still passes an icon drawn with a strong stroke", async () => {
  expect(
    await runProbe(
      iconButton('<path d="M4 20h16" stroke="#222" stroke-width="2" fill="none"/>'),
      false,
      "UI-264",
    ),
  ).toEqual({ status: "pass" });
});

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

// Second round of review findings: what nobody can see is not evidence either way.
test("UI-264 does not let a hidden shape stand in for a faint visible icon", async () => {
  const result = await runProbe(
    iconButton(
      '<path d="M4 4h16v16H4z" fill="#000" style="display:none"/><line x1="4" y1="12" x2="20" y2="12" stroke="#ddd" stroke-width="2"/>',
    ),
    false,
    "UI-264",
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

// Review finding on UI-264: an icon drawn from a sprite through <use> has no shapes inside the button, so the control
// was skipped however faint the icon was. The shapes take their paint from where they are used.
const sprite = (use: string, shape = '<path d="M4 4h16v16H4z"/>') =>
  `${iconButton(use)}<svg width="0" height="0" style="position:absolute"><symbol id="search" viewBox="0 0 24 24">${shape}</symbol></svg>`;

test("UI-264 fails a faint icon drawn from a sprite through <use>", async () => {
  const result = await runProbe(sprite('<use href="#search" fill="#ddd"/>'), false, "UI-264");
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings[0]?.message).toContain("icon in");
});

test("UI-264 passes a strong icon drawn from a sprite, by attribute or by the button's color", async () => {
  expect(await runProbe(sprite('<use href="#search" fill="#222"/>'), false, "UI-264")).toEqual({ status: "pass" });
  expect(
    await runProbe(sprite('<use xlink:href="#search"/>', '<path d="M4 4h16v16H4z" fill="currentColor"/>'), false, "UI-264"),
  ).toEqual({ status: "pass" });
});

test("UI-264 leaves the page as it found it after reading a sprite icon", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(sprite('<use href="#search" fill="#ddd"/>'));
    const before = await page.content();
    await allProbes.find((probe) => probe.id === "UI-264")?.run({ page, scope: page.locator("body"), mode: "fixture" });
    expect(await page.content()).toBe(before);
  } finally {
    await page.close();
  }
});

// Review finding on UI-264: a custom checkbox that holds its own label was read only by its edge, so a faint tick
// passed. A checked mark is measured against the box it sits on; an unchecked control's hidden mark is not read.
const labelledCheckbox = (checked: boolean, box: string, tick: string) => `<!doctype html><title>Settings</title>
<body style="background:#fff;color:#111"><div role="checkbox" aria-checked="${checked}" tabindex="0"
  style="display:flex;gap:8px;align-items:center;border:1px solid #333;padding:4px">
<span style="display:inline-flex;width:16px;height:16px;background:${box}">
<svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 8l3 3 7-7" stroke="${tick}" stroke-width="2" fill="none"/></svg>
</span>Email me updates</div></body>`;

test("UI-264 fails a faint tick in a checked custom checkbox that holds its label", async () => {
  const result = await runProbe(labelledCheckbox(true, "#fff", "#ddd"), false, "UI-264");
  expect(result.status).toBe("fail");
  if (result.status === "fail") expect(result.findings[0]?.message).toContain("checked mark");
});

test("UI-264 passes a white tick on a filled box, and does not read an unchecked control's mark", async () => {
  expect(await runProbe(labelledCheckbox(true, "#1d4ed8", "#fff"), false, "UI-264")).toEqual({ status: "pass" });
  expect(await runProbe(labelledCheckbox(false, "#fff", "#ddd"), false, "UI-264")).toEqual({ status: "pass" });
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

// Review findings on UI-264: a <symbol> that carries its own fill passed it on to nothing in the measured copy, so a
// faint sprite icon read as black; and a field faded with opacity had its border read at full strength.
test("UI-264 reads the paint a sprite's symbol carries", async () => {
  const page = iconButton('<use href="#find"/>');
  const symbol = (fill: string) =>
    `<svg width="0" height="0" style="position:absolute"><symbol id="find" viewBox="0 0 24 24" fill="${fill}"><path d="M4 4h16v16H4z"/></symbol></svg>`;
  expect((await runProbe(page + symbol("#ddd"), false, "UI-264")).status).toBe("fail");
  expect(await runProbe(page + symbol("#222"), false, "UI-264")).toEqual({ status: "pass" });
});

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

// Review finding on UI-264: paint that reaches a sprite icon through a selector, on the <use> or inside the symbol,
// was lost when the shapes were copied for measurement. Nothing is copied now; each shape is read where it is.
const styledSprite = (css: string, shape = '<path d="M4 4h16v16H4z"/>') =>
  `${iconButton('<use id="instance" href="#glyph"/>')}<style>${css}</style>
<svg width="0" height="0" style="position:absolute"><symbol id="glyph" viewBox="0 0 24 24">${shape}</symbol></svg>`;

test("UI-264 reads paint a selector gives a sprite icon", async () => {
  for (const css of ["use { fill: #ddd }", "#instance { fill: #ddd }", "#glyph path { fill: #ddd }", "button { color: #ddd } #glyph { fill: currentColor }"])
    expect((await runProbe(styledSprite(css), false, "UI-264")).status).toBe("fail");
  for (const css of ["use { fill: #222 }", "use { fill: #ddd } #glyph path { fill: #222 }", "button { color: #222 } #glyph path { fill: currentColor }"])
    expect(await runProbe(styledSprite(css), false, "UI-264")).toEqual({ status: "pass" });
});

// Review finding on UI-264: a checked control with no text of its own (its label is outside) was read against the
// control's background, so a white tick on a filled inner box failed at 1:1.
test("UI-264 reads a tick against the box it sits on when the label is outside the control", async () => {
  const outside = (box: string, tick: string) =>
    labelledCheckbox(true, box, tick).replace("Email me updates</div>", '</div><span id="l">Email me updates</span>');
  expect(await runProbe(outside("#1d4ed8", "#fff"), false, "UI-264")).toEqual({ status: "pass" });
  expect((await runProbe(outside("#fff", "#ddd"), false, "UI-264")).status).toBe("fail");
});
