import { describe, expect, test } from "bun:test";
import { diffBoxes } from "./boxes";
import type { Decision } from "./decisions";
import {
  type Cell,
  type Ledger,
  type VerificationRecord,
  assessReadiness,
  coverageGaps,
  environmentLine,
  findWeakenedChecks,
  renderReport,
} from "./record";

const cell = (id: string, overrides: Partial<Cell> = {}): Cell => ({
  id,
  page: id.split("@")[0] ?? id,
  url: "http://localhost:3000/",
  width: 375,
  theme: "light",
  capture: `captures/${id}.png`,
  sha256: "0".repeat(64),
  status: 200,
  blank: false,
  pageErrors: [],
  unsettled: false,
  ...overrides,
});

const record = (
  overrides: Partial<VerificationRecord> = {},
): VerificationRecord => ({
  tool: "loupe test",
  createdAt: "2026-12-02T00:00:00.000Z",
  commit: { sha: "a".repeat(40), dirty: false },
  checkout: "/work/app",
  base: null,
  environment: {
    platform: "darwin",
    architecture: "arm64",
    runtime: "Node.js 22",
    browser: "Chromium",
    origins: ["http://localhost:3000"],
    listeners: {
      "http://localhost:3000": {
        checked: true,
        pid: 1,
        directory: "/work/app/web",
        inCheckout: true,
      },
    },
  },
  tier: "quick",
  cells: [cell("home@375-light")],
  probes: [],
  weakenedChecks: [],
  notVerified: [],
  ...overrides,
});

const judged = (
  result: "ok" | "problem" = "ok",
  at = "2026-12-02T00:01:00.000Z",
): Ledger => ({
  verdicts: { "home@375-light": { result, note: "seen", at } },
  references: [],
});

describe("assessReadiness", () => {
  test("is ready when every cell is judged ok and nothing failed", () => {
    expect(assessReadiness(record(), judged()).ready).toBe(true);
  });

  test("an unjudged cell blocks", () => {
    const readiness = assessReadiness(record(), {
      verdicts: {},
      references: [],
    });
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers).toEqual(["home@375-light: no verdict yet."]);
  });

  test("a problem verdict, a blank capture, an error status and a page error each block", () => {
    const readiness = assessReadiness(
      record({
        cells: [
          cell("home@375-light", {
            blank: true,
            status: 404,
            pageErrors: ["boom"],
          }),
        ],
      }),
      judged("problem"),
    );
    expect(readiness.blockers).toEqual([
      "home@375-light: the capture is blank.",
      "home@375-light: the page answered HTTP 404.",
      "home@375-light: page error: boom",
      "home@375-light: judged a problem: seen",
    ]);
  });

  test("a page served from another checkout blocks", () => {
    const readiness = assessReadiness(
      record({
        environment: {
          ...record().environment,
          listeners: {
            "http://localhost:3000": {
              checked: true,
              pid: 9,
              directory: "/work/other-worktree",
              inCheckout: false,
            },
          },
        },
      }),
      judged(),
    );
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers[0]).toContain("/work/other-worktree");
  });

  test("a failed probe and a weakened check block; a not-verified probe is listed, not passed", () => {
    const readiness = assessReadiness(
      record({
        probes: [
          {
            page: "home",
            url: "http://localhost:3000/",
            width: 1280,
            exitCode: 1,
            rows: [
              { id: "UI-001", title: "", status: "fail", detail: "overflow" },
              {
                id: "UI-002",
                title: "",
                status: "not-verified",
                detail: "no API",
              },
            ],
          },
        ],
        weakenedChecks: [{ file: "a.test.ts", line: "test.skip('x')" }],
      }),
      judged(),
    );
    expect(readiness.blockers).toHaveLength(2);
    expect(readiness.notVerified).toContain("UI-002 on home: no API");
  });

  test("an unchecked listener is not verified, not a blocker", () => {
    const readiness = assessReadiness(
      record({
        environment: {
          ...record().environment,
          listeners: {
            "http://localhost:3000": { checked: false, reason: "no lsof" },
          },
        },
      }),
      judged(),
    );
    expect(readiness.ready).toBe(true);
    expect(readiness.notVerified).toEqual([
      "Which checkout serves http://localhost:3000: no lsof",
    ]);
  });

  test.each(["missing", "not-applicable", "not-verified"] as const)(
    "a %s required result cannot borrow a pass from another capture",
    (result) => {
      const inputs = record({
        requiredProbes: { home: ["UI-178"] },
        probes: [
          {
            cell: "home@1280-dark",
            page: "home",
            width: 1280,
            url: "",
            exitCode: 0,
            rows: [{ id: "UI-178", title: "", status: "pass", detail: "" }],
          },
          {
            cell: "home@375-light",
            page: "home",
            width: 375,
            url: "",
            exitCode: 0,
            rows:
              result === "missing"
                ? []
                : [{ id: "UI-178", title: "", status: result, detail: "" }],
          },
        ],
      });
      const readiness = assessReadiness(inputs, judged());
      expect(readiness.ready).toBe(false);
      expect(readiness.blockers).toContain(
        `home@375-light: required probe UI-178 did not pass (${result}).`,
      );
    },
  );

  test("verdicts written after the first reference was opened are reported as warm", () => {
    const ledger = judged("ok", "2026-12-02T00:05:00.000Z");
    ledger.references.push({
      path: "design.png",
      at: "2026-12-02T00:02:00.000Z",
    });
    expect(assessReadiness(record(), ledger).warmVerdicts).toEqual([
      "home@375-light",
    ]);
  });
});

test("a failed step blocks, because the capture is not the state it is named for", () => {
  const stepped = record({
    cells: [
      cell("dialog@375-light", {
        steps: [
          { action: "click:#open", ok: true },
          {
            action: "click:#confirm",
            ok: false,
            error: "Timeout 5000ms exceeded.",
          },
        ],
      }),
    ],
  });
  const ledger: Ledger = {
    verdicts: {
      "dialog@375-light": {
        result: "ok",
        note: "x",
        at: "2026-12-02T00:00:01.000Z",
      },
    },
    references: [],
  };
  const readiness = assessReadiness(stepped, ledger);
  expect(readiness.ready).toBe(false);
  expect(readiness.blockers).toEqual([
    'dialog@375-light: step "click:#confirm" failed, so the capture is not the named state: Timeout 5000ms exceeded.',
  ]);
});

describe("pages that should share one frame", () => {
  const wide = { left: 214, right: 1366, heading: "Runs" };
  const narrow = { left: 214, right: 1174, heading: "Goals" };
  const pages = (goals = narrow) => [
    cell("runs@1600-light", { width: 1600, column: wide }),
    cell("goals@1600-light", { width: 1600, column: goals }),
    cell("runs@375-light", {
      width: 375,
      column: { left: 16, right: 359, heading: "Runs" },
    }),
    cell("goals@375-light", {
      width: 375,
      column: { left: 16, right: 359, heading: "Goals" },
    }),
  ];
  const allJudged = (cells: Cell[]): Ledger => ({
    verdicts: Object.fromEntries(
      cells.map((each) => [
        each.id,
        { result: "ok" as const, note: "seen", at: "2026-12-02T00:01:00.000Z" },
      ]),
    ),
    references: [],
  });

  test("declared with --same-frame, a column that ends somewhere else blocks at that width only", () => {
    const cells = pages();
    const readiness = assessReadiness(
      record({ cells, sameFrame: [["runs", "goals"]] }),
      allJudged(cells),
    );
    expect(readiness.blockers).toEqual([
      "At 1600-light, pages declared as one frame place their main column at different edges: runs 214–1366, goals 214–1174.",
    ]);
  });

  test("a subpixel difference is the same edge", () => {
    const cells = pages({ left: 215, right: 1365, heading: "Goals" });
    expect(
      assessReadiness(
        record({ cells, sameFrame: [["runs", "goals"]] }),
        allJudged(cells),
      ).ready,
    ).toBe(true);
  });

  test("a declared page with no heading to measure blocks, because it was never compared", () => {
    const cells = pages().map((each) =>
      each.id === "goals@1600-light" ? { ...each, column: undefined } : each,
    );
    expect(
      assessReadiness(
        record({ cells, sameFrame: [["runs", "goals"]] }),
        allJudged(cells),
      ).blockers,
    ).toEqual([
      "At 1600-light, goals has no main heading, so its column could not be compared with runs, goals.",
    ]);
  });

  test("undeclared, different columns are listed for a look, not blocked", () => {
    const cells = pages();
    const readiness = assessReadiness(record({ cells }), allJudged(cells));
    expect(readiness.ready).toBe(true);
    expect(readiness.notVerified).toContain(
      "At 1600-light, the pages place their main column at 2 different edges (214–1366: runs; 214–1174: goals). If they should share one frame, capture them with --same-frame.",
    );
    expect(readiness.notVerified.join("\n")).not.toContain("At 375-light");
  });
});

test("a page that runs past its last slice is listed as not verified", () => {
  const long = record({
    cells: [cell("feed@375-light", { slicesTruncated: true })],
  });
  expect(
    assessReadiness(long, { verdicts: {}, references: [] }).notVerified.some(
      (item) => item.includes("runs past the last slice"),
    ),
  ).toBe(true);
});

test("findWeakenedChecks returns only added lines that skip, focus or silence a check", () => {
  const diff = [
    "+++ b/src/form.test.ts",
    "+  test.skip('saves', () => {});",
    "+  it.only('loads', () => {});",
    "-  test.todo('removed line is ignored');",
    "+++ b/src/form.ts",
    "+  // @ts-ignore",
    "+  // eslint-disable-next-line no-console",
    "+  const skipped = items.skip;",
  ].join("\n");
  expect(findWeakenedChecks(diff)).toEqual([
    { file: "src/form.test.ts", line: "test.skip('saves', () => {});" },
    { file: "src/form.test.ts", line: "it.only('loads', () => {});" },
    { file: "src/form.ts", line: "// @ts-ignore" },
    { file: "src/form.ts", line: "// eslint-disable-next-line no-console" },
  ]);
});

test("coverageGaps names what the quick tier leaves out", () => {
  const gaps = coverageGaps({
    widths: [375, 1280],
    themes: ["light"],
    probesSelected: false,
    base: null,
  });
  expect(gaps.some((gap) => gap.includes("320, 768, 1920"))).toBe(true);
  expect(gaps.some((gap) => gap.includes("dark theme"))).toBe(true);
  expect(gaps.some((gap) => gap.includes("no probes were selected"))).toBe(
    true,
  );
  expect(gaps.some((gap) => gap.includes("no --base"))).toBe(true);
  expect(gaps.some((gap) => gap.includes("no page was given a --step"))).toBe(
    true,
  );
});

test("coverageGaps says which pages had steps and that probes measured them before the steps", () => {
  const gaps = coverageGaps({
    widths: [375, 1280],
    themes: ["light"],
    probesSelected: true,
    base: "origin/main",
    steppedPages: ["dialog"],
  });
  expect(
    gaps.some((gap) => gap.includes("only for the pages with steps: dialog")),
  ).toBe(true);
  expect(
    gaps.some((gap) => gap.includes("probes ran after the page's steps")),
  ).toBe(true);
});

test("diffBoxes separates moved, resized, added and removed boxes and ignores sub-pixel jitter", () => {
  const box = (x: number, y: number, width = 10, height = 10) => ({
    x,
    y,
    width,
    height,
  });
  expect(
    diffBoxes(
      { a: box(0, 0), b: box(0, 0), c: box(0, 0), d: box(0, 0) },
      { a: box(0, 0.5), b: box(0, 4), c: box(0, 0, 12), e: box(1, 1) },
    ).map((change) => `${change.kind} ${change.path}`),
  ).toEqual(["moved b", "resized c", "removed d", "added e"]);
});

describe("a page served from a different folder than the one capture ran in", () => {
  const servedFrom = (listener: Record<string, unknown>) =>
    record({
      environment: {
        ...record().environment,
        listeners: {
          "http://localhost:3000": {
            checked: true,
            pid: 9,
            directory: "/work/other-worktree/web",
            inCheckout: false,
            ...listener,
          } as never,
        },
      },
    });

  test("blocks when both are checkouts at different commits", () => {
    const readiness = assessReadiness(
      servedFrom({ checkout: "/work/other-worktree", commit: "b".repeat(40) }),
      judged(),
    );
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers[0]).toContain("/work/other-worktree");
    expect(readiness.blockers[0]).toContain("bbbbbbbbbbbb");
  });

  test("lists, and does not block, a different checkout at the same commit", () => {
    const readiness = assessReadiness(
      servedFrom({ checkout: "/work/other-worktree", commit: "a".repeat(40) }),
      judged(),
    );
    expect(readiness.ready).toBe(true);
    expect(readiness.notVerified.join("\n")).toContain("same commit");
  });

  test("lists, and does not block, a served folder that is not a checkout", () => {
    const readiness = assessReadiness(
      servedFrom({ checkout: null, commit: null }),
      judged(),
    );
    expect(readiness.ready).toBe(true);
    expect(readiness.notVerified.join("\n")).toContain("not a git checkout");
  });

  test("lists, and does not block, a capture that ran outside any checkout against a served checkout", () => {
    const readiness = assessReadiness(
      {
        ...servedFrom({
          checkout: "/work/other-worktree",
          commit: "b".repeat(40),
        }),
        commit: null,
      },
      judged(),
    );
    expect(readiness.ready).toBe(true);
    expect(readiness.notVerified.join("\n")).toContain("not a git checkout");
  });
});

describe("recorded decisions", () => {
  const failing = (findings: { element?: string; message: string }[]) =>
    record({
      probes: [
        {
          cell: "home@375-light",
          page: "home",
          url: "http://localhost:3000/",
          width: 375,
          exitCode: 1,
          rows: [
            {
              id: "UI-125",
              title: "Field text",
              status: "fail",
              detail: findings
                .map(
                  (finding) =>
                    `${finding.element ? `${finding.element}: ` : ""}${finding.message}`,
                )
                .join("; "),
              findings,
            },
          ],
        },
      ],
    });
  const decision = (overrides: Partial<Decision> = {}): Decision => ({
    id: "field-text-floor",
    decision: "Fields keep 14px text.",
    kind: "owner",
    source: "COR-1",
    decidedAt: "2026-12-17",
    rules: ["UI-125"],
    where: { elements: [".cinder-input"] },
    ...overrides,
  });
  const today = "2026-12-17";

  test("without decisions the row blocks and the report has no decision sections", () => {
    const run = failing([{ element: "input.cinder-input", message: "14px" }]);
    const readiness = assessReadiness(run, judged());
    expect(readiness.blockers).toEqual([
      "UI-125 failed on home@375-light: input.cinder-input: 14px",
    ]);
    expect(renderReport(run, readiness, judged())).not.toContain("Decided");
  });

  test("a covered finding does not block, and the report lists it", () => {
    const run = failing([{ element: "input.cinder-input", message: "14px" }]);
    const readiness = assessReadiness(run, judged(), {
      decisions: [decision()],
      today,
    });
    expect(readiness.ready).toBe(true);
    const report = renderReport(run, readiness, judged());
    expect(report).toContain("## Decided");
    expect(report).toContain(
      "field-text-floor: Fields keep 14px text. (source: COR-1) covered 1 finding in home@375-light (1)",
    );
  });

  test("a row with findings the decision does not cover still blocks on those", () => {
    const run = failing([
      { element: "input.cinder-input", message: "14px" },
      { element: "input.cinder-input", message: "13px" },
      { element: "select.native", message: "12px" },
    ]);
    const readiness = assessReadiness(run, judged(), {
      decisions: [decision()],
      today,
    });
    expect(readiness.blockers).toEqual([
      "UI-125 failed on home@375-light: select.native: 12px (2 more covered by field-text-floor)",
    ]);
    expect(readiness.decisions?.decided[0]?.count).toBe(2);
  });

  test("a row from an older record without findings blocks even when a decision names its rule", () => {
    const run = failing([{ element: "input.cinder-input", message: "14px" }]);
    delete run.probes[0]?.rows[0]?.findings;
    const readiness = assessReadiness(run, judged(), {
      decisions: [decision({ where: { everywhere: true } })],
      today,
    });
    expect(readiness.ready).toBe(false);
  });

  test("an entry whose rule ran and covered nothing is listed as matching nothing; a rule that did not run is not", () => {
    const run = failing([{ element: "select.native", message: "12px" }]);
    const readiness = assessReadiness(run, judged(), {
      decisions: [
        decision(),
        decision({ id: "other-rule", rules: ["UI-001"] }),
      ],
      today,
    });
    expect(readiness.decisions?.unmatched.map((entry) => entry.id)).toEqual([
      "field-text-floor",
    ]);
    expect(renderReport(run, readiness, judged())).toContain(
      "## Decisions that matched nothing",
    );
  });

  test("a decision past its review date still applies and is listed as due", () => {
    const run = failing([{ element: "input.cinder-input", message: "14px" }]);
    const readiness = assessReadiness(run, judged(), {
      decisions: [decision({ reviewAt: "2026-12-01" })],
      today,
    });
    expect(readiness.ready).toBe(true);
    const report = renderReport(run, readiness, judged());
    expect(report).toContain("review is due");
    expect(report).toContain("## Decisions due for review");
  });
});

describe("touch cells", () => {
  const withRow = (cells: Cell[]) =>
    record({
      cells,
      probes: [
        {
          cell: cells[0]?.id,
          page: "home",
          url: "http://localhost:3000/",
          width: 375,
          exitCode: 0,
          rows: [
            {
              id: "UI-125",
              title: "Field text",
              status: "not-applicable",
              detail: "no coarse pointer",
            },
          ],
        },
      ],
    });
  const gaps = (cells: Cell[]) =>
    assessReadiness(withRow(cells), judged()).notVerified.filter((line) =>
      line.includes("ouch"),
    );

  test("a record with a touch-only rule and no touch cell says so once", () => {
    const lines = gaps([
      cell("home@375-light"),
      cell("home@1280-light", { width: 1280 }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("UI-125");
  });

  test("a touch cell clears that line, and the environment line names the cell", () => {
    const touched = [
      cell("home@375-light", { touch: true, touchRequested: true }),
    ];
    expect(gaps(touched)).toEqual([]);
    expect(environmentLine(withRow(touched))).toContain(
      "touch device emulated (pointer: coarse, hover: none) in home@375-light",
    );
    expect(environmentLine(record())).not.toContain("touch");
  });

  test("a cell whose emulation did not match a coarse pointer is not counted as a touch cell", () => {
    const lines = gaps([
      cell("home@375-light", { touch: false, touchRequested: true }),
    ]);
    expect(lines.some((line) => line.includes("did not match"))).toBe(true);
    expect(lines.some((line) => line.includes("were not exercised"))).toBe(
      true,
    );
  });

  test("a step a touch cell did not apply is listed, and does not block", () => {
    const touched = cell("home@375-light", {
      touch: true,
      touchRequested: true,
      steps: [
        {
          action: "hover:#row",
          ok: true,
          skipped: "a touch device has no hover",
        },
      ],
    });
    const readiness = assessReadiness(withRow([touched]), judged());
    expect(readiness.blockers).toEqual([]);
    expect(
      readiness.notVerified.some((line) =>
        line.includes('step "hover:#row" was not applied'),
      ),
    ).toBe(true);
  });

  test("a state only a skipped hover shows is a gap in a touch cell, and still a blocker where the hover ran", () => {
    const tooltip = { selector: '[role="tooltip"]', visible: false };
    const touched = cell("home@375-light", {
      touch: true,
      touchRequested: true,
      readiness: tooltip,
      steps: [
        {
          action: "hover:#row",
          ok: true,
          skipped: "a touch device has no hover",
        },
      ],
    });
    const skipped = assessReadiness(withRow([touched]), judged());
    expect(skipped.blockers).toEqual([]);
    expect(
      skipped.notVerified.some((line) =>
        line.includes('the expected state ([role="tooltip"]) was not reached'),
      ),
    ).toBe(true);
    const pointer = cell("home@1280-light", {
      width: 1280,
      readiness: tooltip,
      steps: [{ action: "hover:#row", ok: true }],
    });
    expect(
      assessReadiness(withRow([pointer]), judged()).blockers.some((line) =>
        line.includes("expected state never became visible"),
      ),
    ).toBe(true);
  });
});
