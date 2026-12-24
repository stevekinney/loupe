import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VerificationRecord } from "../verify/record";
import { repositoryRoot } from "../generate/generate";

const script = join(
  repositoryRoot,
  "plugins",
  "loupe",
  "scripts",
  "ui-verify.mjs",
);
const page = `file://${join(repositoryRoot, "fixtures", "pages", "UI-005", "fixed.html")}`;
const folder = mkdtempSync(join(tmpdir(), "loupe-verify-"));

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const verify = (...args: string[]) => {
  const result = Bun.spawnSync(["node", script, ...args], {
    cwd: repositoryRoot,
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    error: result.stderr.toString(),
  };
};

test("the install manifests agree on the packaged Loupe version", () => {
  const plugin = join(repositoryRoot, "plugins", "loupe");
  const version = (path: string) =>
    JSON.parse(readFileSync(join(plugin, path), "utf8")).version;
  expect(version(".codex-plugin/plugin.json")).toBe(version("plugin.json"));
  expect(version(".claude-plugin/plugin.json")).toBe(version("plugin.json"));
});

test("explicit help succeeds and a missing command remains a usage error", () => {
  const help = verify("--help");
  expect(help.code).toBe(0);
  expect(help.out).toContain("Usage: ui-verify");
  expect(verify("check", "--help").code).toBe(0);
  expect(verify().code).toBe(2);
});

test("the committed ui-verify.mjs captures, refuses a reference before every cell is judged, and checks ready (run `bun run compile` when this fails)", () => {
  const capture = verify(
    "capture",
    "--page",
    `shop=${page}`,
    "--widths",
    "375",
    "--rules",
    "UI-005",
    "--out",
    folder,
  );
  expect({
    code: capture.code,
    error: capture.error.includes("captured shop@375-light"),
  }).toEqual({ code: 0, error: true });

  expect(verify("check", "--record", folder).code).toBe(1);
  expect(
    verify("reference", "--record", folder, "--path", "design.png").code,
  ).toBe(1);

  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "ok",
      "--note",
      "banner fits",
    ).code,
  ).toBe(0);
  expect(
    verify("reference", "--record", folder, "--path", "design.png").code,
  ).toBe(0);

  const revision = JSON.parse(readFileSync(join(folder, "record.json"), "utf8")).commit.sha;
  const check = verify("check", "--record", folder, "--revision", revision);
  expect(check.code).toBe(0);
  expect(check.out).toContain("# UI verification: ready");
  expect(check.out).toContain("## Not verified");
  const required = verify("check", "--record", folder, "--require-probe", "shop=UI-178");
  expect(required.code).toBe(1);
  expect(required.out).toContain("shop@375-light: required probe UI-178 did not pass (missing)");
  // Two headless captures and a check take about 3.5 s on a CI-sized machine; the default 5 s limit failed once under
  // a full-suite run. The neighbouring capture tests already allow 20 to 30 s.
}, 20_000);

test("a record cannot be recaptured, reused for another revision, or checked after its PNG changed", () => {
  const recordPath = join(folder, "record.json");
  const original = readFileSync(recordPath, "utf8");
  const record = JSON.parse(original);
  const recapture = verify("capture", "--page", `shop=${page}`, "--out", folder);
  expect(recapture.code).toBe(2);
  expect(recapture.error).toContain("empty output folder");
  expect(readFileSync(recordPath, "utf8")).toBe(original);

  const stale = verify("check", "--record", folder, "--revision", "0".repeat(40));
  expect(stale.code).toBe(1);
  expect(stale.out).toContain("Captured revision");

  try {
    writeFileSync(recordPath, JSON.stringify({ ...record, commit: { ...record.commit, dirty: true } }));
    const dirty = verify("check", "--record", folder, "--revision", record.commit.sha);
    expect(dirty.code).toBe(1);
    expect(dirty.out).toContain("clean checkout");
  } finally {
    writeFileSync(recordPath, original);
  }

  const image = join(folder, record.cells[0].capture);
  const imageBytes = readFileSync(image);
  try {
    writeFileSync(image, "replacement");
    const changed = verify("check", "--record", folder);
    expect(changed.code).toBe(1);
    expect(changed.out).toContain("capture changed");
    rmSync(image);
    const missing = verify("check", "--record", folder);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("capture is missing");
  } finally {
    writeFileSync(image, imageBytes);
  }
});

test("selected probes start at each capture width and color scheme", () => {
  const matrix = mkdtempSync(join(tmpdir(), "loupe-matrix-"));
  try {
    const pagePath = join(matrix, "matrix.html");
    writeFileSync(pagePath, `<!doctype html><style>
      .dialog-sample { display: none; width: 24px; white-space: nowrap; overflow: hidden }
      @media (prefers-color-scheme: dark) and (max-width: 400px) {
        .dialog-sample { display: block }
      }
    </style><main>Matrix control<button class="dialog-sample">Save changes</button></main>`);
    const output = join(matrix, "record");
    const capture = verify(
      "capture", "--page", `matrix=file://${pagePath}`, "--rules", "UI-002",
      "--widths", "375,1280", "--themes", "light,dark", "--out", output,
    );
    expect({ code: capture.code, error: capture.code === 0 ? "" : capture.error }).toEqual({ code: 0, error: "" });
    const record = JSON.parse(readFileSync(join(output, "record.json"), "utf8"));
    expect(record.probes.map((probe: {
      cell: string; width: number; theme: string; rows: { status: string }[];
    }) => [probe.cell, probe.width, probe.theme, probe.rows[0]?.status])).toEqual([
      ["matrix@375-light", 375, "light", "not-applicable"],
      ["matrix@1280-light", 1280, "light", "not-applicable"],
      ["matrix@375-dark", 375, "dark", "fail"],
      ["matrix@1280-dark", 1280, "dark", "not-applicable"],
    ]);
  } finally {
    rmSync(matrix, { recursive: true, force: true });
  }
});

test("declared evidence blocks approval when the named state or required target is absent", () => {
  const fixture = mkdtempSync(join(tmpdir(), "loupe-required-"));
  try {
    const pagePath = join(fixture, "settings.html");
    writeFileSync(pagePath, `<!doctype html><main>Settings</main>
      <script>
        document.addEventListener("DOMContentLoaded", () => {
          setTimeout(() => {
            document.querySelector("main").insertAdjacentHTML("beforeend",
              '<section id="ready"><label for="days">Days</label><input id="days"></section>');
          }, 250);
        });
      </script>`);
    const output = join(fixture, "record");
    const url = new URL(`file://${pagePath}`).href;
    const capture = verify(
      "capture", "--page", `settled=${url}`, "--page", `restart=${url}`,
      "--ready", "settled=#ready", "--ready", "restart=#pending-restart",
      "--require-probe", "settled=UI-178", "--require-probe", "restart=UI-178", "--rules", "UI-178",
      "--widths", "1280", "--out", output,
    );
    expect({ code: capture.code, error: capture.code === 0 ? "" : capture.error }).toEqual({ code: 0, error: "" });
    for (const name of ["settled", "restart"])
      expect(verify("verdict", "--record", output, "--cell", `${name}@1280-light`,
        "--result", "ok", "--note", "Settings rendered.").code).toBe(0);
    const result = verify("check", "--record", output);
    expect(result.code).toBe(1);
    expect(result.out).toContain("restart@1280-light: expected state never became visible");
    expect(result.out).toContain("restart@1280-light: required probe UI-178 did not pass (not-verified)");
    expect(result.out).not.toContain("settled@1280-light: required probe");
    expect(result.out).toContain("settled at 1280 px (light): exit 0, 1 pass");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 20_000);

test("steps capture a state the URL cannot reach, a failed step blocks, and a tall page is sliced", () => {
  const fixture = mkdtempSync(join(tmpdir(), "loupe-steps-"));
  try {
    const pagePath = join(fixture, "account.html");
    writeFileSync(pagePath, `<!doctype html><body style="margin: 0"><main style="height: 2400px">
      <button id="open">Delete account</button>
      <label for="name">Name</label><input id="name">
      <dialog id="confirm"><p id="typed"></p><label for="reason">Reason</label><input id="reason"><button>Delete forever</button></dialog>
      <script>
        document.querySelector("#open").addEventListener("click", () => {
          document.querySelector("#typed").textContent = document.querySelector("#name").value;
          document.querySelector("#confirm").showModal();
        });
      </script></main>`);
    const url = new URL(`file://${pagePath}`).href;
    const output = join(fixture, "record");
    const capture = verify(
      "capture", "--page", `closed=${url}`, "--page", `open=${url}`, "--page", `broken=${url}`,
      "--step", "open=fill:#name=Ada Lovelace", "--step", "open=click:#open", "--step", "open=wait:#confirm[open]",
      "--step", "broken=click:#missing", "--step", "broken=click:#open",
      "--ready", "open=#confirm[open]",
      "--require-probe", "open=UI-178", "--probe-scope", "open=#confirm",
      "--require-probe", "broken=UI-178", "--rules", "UI-178",
      "--widths", "375", "--out", output,
    );
    expect({ code: capture.code, error: capture.code === 0 ? "" : capture.error }).toEqual({ code: 0, error: "" });
    const record = JSON.parse(readFileSync(join(output, "record.json"), "utf8"));
    const byPage = Object.fromEntries(record.cells.map((cell: { page: string }) => [cell.page, cell]));
    expect(byPage.closed.steps).toBeUndefined();
    expect(byPage.open.steps.map((step: { ok: boolean }) => step.ok)).toEqual([true, true, true]);
    expect(byPage.open.readiness).toEqual({ selector: "#confirm[open]", visible: true });
    // The open dialog is a different picture from the closed page: the steps reached the state.
    expect(byPage.open.sha256).not.toBe(byPage.closed.sha256);
    // The first failed step stops the rest, which would act on the wrong state.
    expect(byPage.broken.steps.map((step: { ok: boolean }) => step.ok)).toEqual([false]);
    expect(byPage.closed.slices.map((slice: { top: number }) => slice.top)).toEqual([0, 800, 1500]);
    // An open modal is captured as the viewport a person sees, not a full page with its backdrop cut short.
    expect({ viewportOnly: byPage.open.viewportOnly, slices: byPage.open.slices }).toEqual({ viewportOnly: true, slices: undefined });
    expect(byPage.closed.viewportOnly).toBeUndefined();
    const pngHeight = (file: string) => readFileSync(join(output, file)).readUInt32BE(20);
    expect({ open: pngHeight(byPage.open.capture), closed: pngHeight(byPage.closed.capture) }).toEqual({ open: 900, closed: 2400 });
    expect(capture.out).toContain("slice at 800 px");

    for (const name of ["closed", "open", "broken"])
      expect(verify("verdict", "--record", output, "--cell", `${name}@375-light`,
        "--result", "ok", "--note", "Rendered.").code).toBe(0);
    const blocked = verify("check", "--record", output);
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain('broken@375-light: step "click:#missing" failed');
    expect(blocked.out).not.toContain("open@375-light: step");
    // The probe ran the same steps: it measured the open dialog, and could not measure the state that never arrived.
    expect(blocked.out).not.toContain("open@375-light: required probe");
    expect(blocked.out).toContain("broken@375-light: required probe UI-178 did not pass (not-verified)");
    expect(blocked.out).toContain("- open@375-light: `fill:#name=Ada Lovelace`, then `click:#open`, then `wait:#confirm[open]`");
    expect(blocked.out).toContain("only for the pages with steps: open, broken");
    expect(blocked.out).toContain("open@375-light: a modal was open, so only the viewport was captured");

    const slice = join(output, byPage.closed.slices[1].capture);
    writeFileSync(slice, "replacement");
    expect(verify("check", "--record", output).out).toContain("closed@375-light: slice 2 changed after it was recorded.");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 30_000);

test("pages captured with --same-frame block when their main columns end at different edges", () => {
  const fixture = mkdtempSync(join(tmpdir(), "loupe-frame-"));
  try {
    // One page caps its own column, the other fills the shell's: the defect that moves header actions between pages.
    const pageWith = (name: string, column: string) => {
      const path = join(fixture, `${name}.html`);
      writeFileSync(
        path,
        `<!doctype html><body style="margin: 0"><main style="padding: 24px">
        <section style="${column}"><header style="display: flex; padding: 16px"><h1 style="margin: 0">${name}</h1></header><p>Nothing here yet.</p></section></main>`,
      );
      return new URL(`file://${path}`).href;
    };
    const runs = pageWith("Runs", "");
    const goals = pageWith("Goals", "max-width: 600px");
    const capture = (out: string, ...extra: string[]) =>
      verify(
        "capture",
        "--page",
        `runs=${runs}`,
        "--page",
        `goals=${goals}`,
        "--widths",
        "375,1280",
        "--rules",
        "UI-001",
        "--out",
        join(fixture, out),
        ...extra,
      );
    const judgeAll = (out: string) => {
      for (const id of [
        "runs@375-light",
        "runs@1280-light",
        "goals@375-light",
        "goals@1280-light",
      ])
        expect(
          verify(
            "verdict",
            "--record",
            join(fixture, out),
            "--cell",
            id,
            "--result",
            "ok",
            "--note",
            "Rendered.",
          ).code,
        ).toBe(0);
      return verify("check", "--record", join(fixture, out));
    };

    expect(capture("declared", "--same-frame", "runs,goals").code).toBe(0);
    const record = JSON.parse(
      readFileSync(join(fixture, "declared", "record.json"), "utf8"),
    );
    expect(
      record.cells.map((cell: { id: string; column: unknown }) => [
        cell.id,
        cell.column,
      ]),
    ).toEqual([
      // The heading sits in a padded flex header, so the header's content box is the column, not the title's width.
      ["runs@375-light", { left: 40, right: 335, heading: "Runs" }],
      ["runs@1280-light", { left: 40, right: 1240, heading: "Runs" }],
      ["goals@375-light", { left: 40, right: 335, heading: "Goals" }],
      ["goals@1280-light", { left: 40, right: 608, heading: "Goals" }],
    ]);
    const blocked = judgeAll("declared");
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain(
      "At 1280-light, pages declared as one frame place their main column at different edges: runs 40–1240, goals 40–608.",
    );
    expect(blocked.out).not.toContain("At 375-light");

    expect(capture("undeclared").code).toBe(0);
    const listed = judgeAll("undeclared");
    expect(listed.code).toBe(0);
    expect(listed.out).toContain(
      "If they should share one frame, capture them with --same-frame.",
    );

    expect(capture("unknown", "--same-frame", "runs,settings").error).toContain(
      "--same-frame names pages that were not captured: settings.",
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 60_000);

test("an unknown step action is a usage error before anything is captured", () => {
  const result = verify("capture", "--page", `shop=${page}`, "--step", "shop=tap:#save", "--out", join(folder, "never"));
  expect(result.code).toBe(2);
  expect(result.error).toContain("A step is one of");
});

test("a verdict needs a known cell, ok or problem, and a one-line note", () => {
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "nope@1-light",
      "--result",
      "ok",
      "--note",
      "x",
    ).code,
  ).toBe(2);
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "fine",
      "--note",
      "x",
    ).code,
  ).toBe(2);
  expect(
    verify(
      "verdict",
      "--record",
      folder,
      "--cell",
      "shop@375-light",
      "--result",
      "ok",
      "--note",
      "",
    ).code,
  ).toBe(2);
});

test("a required probe cannot use a passing control outside the declared scope", () => {
  const fixture = mkdtempSync(join(tmpdir(), "loupe-scope-"));
  try {
    const pagePath = join(fixture, "page.html");
    writeFileSync(pagePath, `<!doctype html>
      <main id="table">Namespace table</main>
      <aside id="filter"><label for="search">Search</label><input id="search"></aside>`);
    const url = new URL(`file://${pagePath}`).href;
    const output = join(fixture, "record");
    const capture = verify(
      "capture", "--page", `table=${url}`, "--page", `filter=${url}`,
      "--probe-scope", "table=#table", "--probe-scope", "filter=#filter",
      "--require-probe", "table=UI-178", "--require-probe", "filter=UI-178", "--rules", "UI-178",
      "--widths", "320", "--out", output,
    );
    expect({ code: capture.code, error: capture.code === 0 ? "" : capture.error }).toEqual({ code: 0, error: "" });
    for (const name of ["table", "filter"])
      expect(verify("verdict", "--record", output, "--cell", `${name}@320-light`,
        "--result", "ok", "--note", "The region is visible.").code).toBe(0);

    const result = verify("check", "--record", output, "--probe-scope", "table=#table");
    expect(result.code).toBe(1);
    expect(result.out).toContain("table@320-light: required probe UI-178 did not pass (not-applicable)");
    expect(result.out).toContain("filter at 320 px (light): exit 0, 1 pass");
    expect(result.out).toContain("scope: \`#filter\`");
    const broadened = verify("check", "--record", output, "--probe-scope", "filter=body");
    expect(broadened.code).toBe(1);
    expect(broadened.out).toContain("filter: expected probe scope body; capture declared #filter.");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 20_000);

test("canvas boards are served with their own runtime, captured at their own width, and probed at that width", () => {
  const boards = mkdtempSync(join(tmpdir(), "loupe-boards-"));
  const root = join(repositoryRoot, "fixtures", "canvas");
  try {
    const out = join(boards, "record");
    const capture = verify(
      "capture",
      "--board", "FixtureOverflowing.dc.html@390",
      "--board", "FixtureFitting.dc.html@390",
      "--board-root", root,
      "--rules", "UI-001,UI-010",
      "--out", out,
    );
    expect(capture.code).toBe(0);
    expect(capture.error).toContain("captured FixtureOverflowing@390-light");
    const record = JSON.parse(readFileSync(join(out, "record.json"), "utf8"));
    expect(record.cells.map((cell: { id: string; width: number }) => [cell.id, cell.width])).toEqual([
      ["FixtureOverflowing@390-light", 390],
      ["FixtureFitting@390-light", 390],
    ]);
    const status = (cell: string, id: string) =>
      record.probes.find((run: { cell: string }) => run.cell === cell).rows.find(
        (row: { id: string }) => row.id === id,
      ).status;
    expect(status("FixtureOverflowing@390-light", "UI-001")).toBe("fail");
    expect(status("FixtureOverflowing@390-light", "UI-010")).toBe("fail");
    expect(status("FixtureFitting@390-light", "UI-001")).toBe("pass");
    expect(status("FixtureFitting@390-light", "UI-010")).toBe("pass");
    expect(record.notVerified.join("\n")).toContain("own width only");
    expect(record.environment.browser).toContain("headless");
    expect(verify("check", "--record", out).out).toContain("FixtureOverflowing@390-light");
  } finally {
    rmSync(boards, { recursive: true, force: true });
  }
}, 30_000);

test("a board's pass is not evidence for a check that needs a rotation (UI-220 turns the viewport to landscape)", () => {
  const boards = mkdtempSync(join(tmpdir(), "loupe-boards-"));
  try {
    const out = join(boards, "record");
    const capture = verify(
      "capture", "--board", "FixtureFitting.dc.html@390", "--board-root", join(repositoryRoot, "fixtures", "canvas"),
      "--rules", "UI-220", "--out", out,
    );
    expect(capture.code).toBe(0);
    const record = JSON.parse(readFileSync(join(out, "record.json"), "utf8"));
    const row = record.probes[0].rows.find((candidate: { id: string }) => candidate.id === "UI-220");
    expect(row.status).toBe("not-verified");
    expect(row.detail).toContain("has one width");
    expect(row.detail).toContain("rotates");
  } finally {
    rmSync(boards, { recursive: true, force: true });
  }
}, 30_000);

test("a capture that cannot load Playwright exits instead of leaving the board server listening", () => {
  const empty = mkdtempSync(join(tmpdir(), "loupe-boards-"));
  try {
    writeFileSync(join(empty, "Lonely.dc.html"), "<!doctype html><x-dc></x-dc>");
    const result = Bun.spawnSync(
      [
        "node", script, "capture", "--board", "Lonely.dc.html@390", "--board-root", empty,
        "--runtime", join(repositoryRoot, "fixtures", "canvas", "support.js"), "--out", join(empty, "out"),
      ],
      { cwd: empty, timeout: 15_000 },
    );
    expect(result.exitedDueToTimeout).toBeFalsy();
    expect(result.exitCode).toBeGreaterThan(0);
    expect(result.stderr.toString()).toContain("needs Playwright");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}, 30_000);

test("a board without a canvas runtime, a bad width, or a missing file is refused with a reason", () => {
  const empty = mkdtempSync(join(tmpdir(), "loupe-boards-"));
  try {
    writeFileSync(join(empty, "Lonely.dc.html"), "<!doctype html><x-dc></x-dc>");
    const noRuntime = verify("capture", "--board", "Lonely.dc.html@390", "--board-root", empty, "--out", join(empty, "a"));
    expect(noRuntime.code).toBe(2);
    expect(noRuntime.error).toContain("--runtime");
    const badWidth = verify("capture", "--board", "Lonely.dc.html@50", "--board-root", empty, "--out", join(empty, "b"));
    expect(badWidth.code).toBe(2);
    expect(badWidth.error).toContain("whole pixel width");
    const missing = verify(
      "capture", "--board", "Gone.dc.html@390", "--board-root", empty,
      "--runtime", join(repositoryRoot, "fixtures", "canvas", "support.js"), "--out", join(empty, "c"),
    );
    expect(missing.code).toBe(2);
    expect(missing.error).toContain("Gone.dc.html is not in");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}, 30_000);

test("capture with no --category or --rules runs every rendered-measurement probe", async () => {
  const { allProbes } = await import("../probes/all");
  const fixture = mkdtempSync(join(tmpdir(), "loupe-default-probes-"));
  try {
    const pagePath = join(fixture, "page.html");
    writeFileSync(pagePath, `<!doctype html><title>Plain</title><main><h1>Plain page</h1><p>Some text.</p>
      <style>input{font-size:16px}@media(pointer:coarse){input{font-size:13px}}</style>
      <label>Name <input></label>
      <div style="width:100px;height:32px;overflow:hidden"><button style="width:100px;height:32px;outline:3px solid blue">Open</button></div>
    </main>`);
    const output = join(fixture, "record");
    const capture = verify("capture", "--page", `plain=file://${pagePath}`, "--widths", "375", "--out", output);
    expect({ code: capture.code, error: capture.code === 0 ? "" : capture.error }).toEqual({ code: 0, error: "" });
    const record = JSON.parse(readFileSync(join(output, "record.json"), "utf8"));
    const expected = allProbes.filter((probe) => probe.tier === "dom").map((probe) => probe.id);
    expect(record.probes).toHaveLength(1);
    expect(record.probes[0].rows.map((row: { id: string }) => row.id)).toEqual(expected);
    // Both need fresh contexts, but omitting either would miss visible defects on a default run.
    expect(record.probes[0].rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "UI-125", status: "fail" }),
      expect.objectContaining({ id: "UI-169", status: "fail" }),
    ]));
    // The report names what the default left out, so a clean report is not read as covering scripted interaction.
    const notVerified: string[] = record.notVerified;
    expect(notVerified.some((line) => line.includes("Scripted-interaction"))).toBe(true);
    expect(notVerified.some((line) => line.includes("no probes were selected"))).toBe(false);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 60_000);

test("capture names an unknown category and lists the valid keys", async () => {
  const { categories } = await import("../catalog/load");
  const capture = verify("capture", "--page", `shop=${page}`, "--category", "forms,nonsense", "--out", join(folder, "unknown-category"));
  expect(capture.code).toBe(2);
  expect(capture.error).toContain('Unknown category "nonsense"');
  for (const category of categories) expect(capture.error).toContain(category.key);
  expect(capture.error).not.toContain("No probes match");
});

// Capture run from a folder that is not the checkout serving the page. The server's folder is what the system reports, so
// these tests serve from a real temporary git repository.
describe("the commit of a served page", () => {
  const git = (directory: string, ...args: string[]) =>
    Bun.spawnSync(["git", "-c", "commit.gpgsign=false", "-c", "user.name=Loupe Test", "-c", "user.email=test@example.com", ...args], {
      cwd: directory,
    }).stdout.toString().trim();
  const repository = (parent: string, name: string, content: string) => {
    const directory = join(parent, name);
    mkdirSync(directory);
    git(directory, "init", "-q");
    writeFileSync(join(directory, "page.html"), `<!doctype html><title>${content}</title><main><h1>${content}</h1></main>`);
    git(directory, "add", "page.html");
    git(directory, "commit", "-q", "-m", content);
    return { directory: realpathSync(directory), sha: git(directory, "rev-parse", "HEAD") };
  };
  /** A folder with this checkout's node_modules linked in, so Playwright resolves from it. */
  const workingFolder = (parent: string, name: string) => {
    const directory = join(parent, name);
    mkdirSync(directory);
    symlinkSync(join(repositoryRoot, "node_modules"), join(directory, "node_modules"));
    return directory;
  };
  const serve = async (directory: string) => {
    const server = Bun.spawn(
      ["node", "-e", "const s=require('http').createServer((q,r)=>{r.setHeader('content-type','text/html');r.end(require('fs').readFileSync('page.html'))}).listen(0,'127.0.0.1',()=>console.log(s.address().port))"],
      { cwd: directory, stdout: "pipe" },
    );
    const reader = server.stdout.getReader();
    const port = Number(new TextDecoder().decode((await reader.read()).value).trim());
    return { port, stop: () => server.kill() };
  };
  const captureFrom = (cwd: string, port: number, out: string) => {
    const result = Bun.spawnSync(
      ["node", script, "capture", "--page", `served=http://127.0.0.1:${port}/page.html`, "--widths", "375", "--rules", "UI-178", "--out", out],
      { cwd },
    );
    expect({ code: result.exitCode, error: result.exitCode === 0 ? "" : result.stderr.toString() }).toEqual({ code: 0, error: "" });
    const read = Bun.spawnSync(["node", script, "verdict", "--record", out, "--cell", "served@375-light", "--result", "ok", "--note", "seen"], { cwd });
    expect(read.exitCode).toBe(0);
    return JSON.parse(readFileSync(join(out, "record.json"), "utf8"));
  };
  const check = (cwd: string, out: string) => {
    const result = Bun.spawnSync(["node", script, "check", "--record", out], { cwd });
    return { code: result.exitCode, out: result.stdout.toString() };
  };

  test("is read from the served checkout when capture runs outside any git checkout", async () => {
    const parent = mkdtempSync(join(tmpdir(), "loupe-served-"));
    const served = repository(parent, "served", "Served");
    const server = await serve(served.directory);
    try {
      const cwd = workingFolder(parent, "outside");
      const record = captureFrom(cwd, server.port, join(parent, "record"));
      expect(record.commit?.sha).toBe(served.sha);
      expect(record.checkout).toBe(served.directory);
      const report = check(cwd, join(parent, "record"));
      expect(report.out).not.toContain("not from this checkout");
    } finally {
      server.stop();
      rmSync(parent, { recursive: true, force: true });
    }
  }, 30_000);

  test("still blocks when capture ran in another checkout at a different commit", async () => {
    const parent = mkdtempSync(join(tmpdir(), "loupe-served-"));
    const served = repository(parent, "served", "Served");
    const other = repository(parent, "other", "Other");
    const server = await serve(served.directory);
    try {
      symlinkSync(join(repositoryRoot, "node_modules"), join(other.directory, "node_modules"));
      const record = captureFrom(other.directory, server.port, join(parent, "record"));
      expect(record.commit?.sha).toBe(other.sha);
      const report = check(other.directory, join(parent, "record"));
      expect(report.code).toBe(1);
      expect(report.out).toContain("not from this checkout");
    } finally {
      server.stop();
      rmSync(parent, { recursive: true, force: true });
    }
  }, 30_000);

  test("does not block when capture ran in another checkout at the same commit", async () => {
    const parent = mkdtempSync(join(tmpdir(), "loupe-served-"));
    const served = repository(parent, "served", "Served");
    const clone = join(parent, "clone");
    git(parent, "clone", "-q", served.directory, clone);
    const server = await serve(served.directory);
    try {
      symlinkSync(join(repositoryRoot, "node_modules"), join(clone, "node_modules"));
      captureFrom(clone, server.port, join(parent, "record"));
      const report = check(clone, join(parent, "record"));
      expect(report.out).not.toContain("not from this checkout");
      expect(report.out).toContain("same commit");
    } finally {
      server.stop();
      rmSync(parent, { recursive: true, force: true });
    }
  }, 30_000);
});

test("closed disclosures get distinct screenshots and scoped probes, including lazy and nested panels", () => {
  const html = join(folder, "disclosures.html");
  const out = join(folder, "panels");
  writeFileSync(html, `<!doctype html><title>Settings</title>
    <style>input {display:block} [role=radiogroup] {margin-left:28px}</style>
    <details><summary>Out of scope</summary>Other</details>
    <main>
      <details><summary>Info</summary>Help</details>
      <div class="collapsible">
        <button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');this.setAttribute('aria-controls','settings');this.nextElementSibling.hidden=false;setTimeout(() => this.nextElementSibling.querySelector('details').hidden=false, 180)">Settings</button>
        <section id="settings" hidden><h2>Audio settings</h2>
          <details hidden ontoggle="if(this.open)setTimeout(() => this.querySelector('form').hidden=false, 180)"><summary>Output</summary>
            <form hidden><input aria-label="Name"><div role="radiogroup" aria-label="Mode"><button role="radio">A</button><button role="radio">B</button></div></form>
          </details>
        </section>
      </div>
      <form><button aria-expanded="false" aria-controls="settings">Submit</button></form>
      <button type="button" aria-expanded="false" aria-haspopup="menu" aria-controls="settings">Menu</button>
      <button type="button" aria-expanded="false" aria-controls="broken">Broken</button><div id="broken" hidden>Not opened</div>
    </main>`);
  const capture = verify("capture", "--page", `form=file://${html}`, "--widths", "800",
    "--rules", "UI-013", "--probe-scope", "form=main", "--out", out);
  expect(capture.code).toBe(0);
  const { cells, probes }: VerificationRecord = JSON.parse(readFileSync(join(out, "record.json"), "utf8"));
  expect(cells.map((cell) => cell.steps?.map((step) => step.action) ?? [])).toEqual([
    [], ["expand Info"], ["expand Settings"], ["expand Broken"], ["expand Settings", "expand Output"],
  ]);
  expect(new Set(cells.map((cell) => cell.capture)).size).toBe(5);
  expect(cells[4]?.steps?.every((step) => step.ok)).toBe(true);
  expect(probes.map((run) => [run.scope, run.rows[0]?.status])).toEqual([
    ["main", "not-applicable"], ["main", "not-applicable"], ["main", "not-applicable"],
    ["main", "not-verified"], ["main", "fail"],
  ]);
  const check = verify("check", "--record", out);
  expect(check.code).toBe(1);
  expect(check.out).toContain("form at 800 px (light): exit 0, 1 not-applicable");
  expect(check.out).toContain("form / Settings / Output at 800 px (light): exit 1, 1 fail");
  expect(check.out).toContain('step "expand Broken" failed');
  expect(check.out).toContain(`UI-013 failed on ${cells[4]?.id}`);
}, 30_000);

test("expected 404s must name HTTP pages once and only at capture time", () => {
  const named = ["--page", "lost=http://localhost:3000/missing"];
  for (const args of [
    ["capture", ...named, "--expect-404", "other"],
    ["capture", ...named, "--expect-404", "lost", "--expect-404", "lost"],
    ["capture", "--page", "lost=" + page, "--expect-404", "lost"],
    ["check", "--expect-404", "lost"],
  ]) {
    const result = verify(...args);
    expect(result.code).toBe(2);
    expect(result.error).toContain("--expect-404");
  }
});
