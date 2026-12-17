import { describe, expect, test } from "bun:test";
import {
  type Decision,
  formatDecisions,
  findDecision,
  globMatches,
  reviewIsDue,
  validateDecisions,
} from "./decisions";

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: "field-text-floor",
  decision: "Fields keep 14px text under a fine pointer.",
  kind: "owner",
  source: "COR-1",
  decidedAt: "2026-12-17",
  rules: ["UI-125"],
  where: { elements: [".cinder-input"] },
  ...overrides,
});
const file = (...decisions: unknown[]) => ({ version: 1, decisions });
const problemsOf = (input: unknown) => {
  const result = validateDecisions(input);
  return result.ok ? [] : result.problems;
};

describe("validateDecisions", () => {
  test("accepts a full entry and a judgment entry with no rules", () => {
    expect(
      validateDecisions(
        file(entry(), {
          ...entry({ id: "tone", rules: undefined, where: undefined }),
        }),
      ).ok,
    ).toBe(true);
  });

  test("a rule-wide waiver must say everywhere on purpose", () => {
    expect(problemsOf(file(entry({ where: undefined })))[0]).toContain(
      "field-text-floor",
    );
    expect(problemsOf(file(entry({ where: {} }))).length).toBe(1);
    expect(
      validateDecisions(file(entry({ where: { everywhere: true } }))).ok,
    ).toBe(true);
    expect(
      validateDecisions(file(entry({ where: { pages: ["a*"] } }))).ok,
    ).toBe(true);
  });

  test("everywhere cannot be combined with a narrowing", () => {
    expect(
      problemsOf(file(entry({ where: { everywhere: true, pages: ["a"] } }))),
    ).toHaveLength(1);
  });

  test.each([
    ["source", { source: "" }],
    ["source", { source: undefined }],
    ["id", { id: " " }],
    ["decision", { decision: undefined }],
    ["decidedAt", { decidedAt: "" }],
    ["kind", { kind: "whim" }],
    ["decidedAt", { decidedAt: "Dec 17" }],
    ["key", { colour: "red" }],
  ])("refuses a bad %s", (_name, overrides) => {
    expect(problemsOf(file(entry(overrides))).length).toBeGreaterThan(0);
  });

  test("refuses duplicate ids, unknown top-level keys and a wrong version, naming the entry", () => {
    expect(problemsOf(file(entry(), entry()))).toEqual([
      `decision "field-text-floor": the id is used more than once.`,
    ]);
    expect(problemsOf({ ...file(entry()), extra: 1 })[0]).toContain("extra");
    expect(problemsOf({ version: 2, decisions: [] })[0]).toContain("version");
    expect(problemsOf([])[0]).toContain("object");
  });
});

describe("matching", () => {
  const decision = entry({
    rules: ["ui-125"],
    where: { pages: ["button*", "form-?"], elements: [".cinder-input"] },
  }) as unknown as Decision;
  const finding = { element: "div > input.cinder-input", message: "14px" };

  test("a glob covers the whole page name; * and ? only", () => {
    expect(globMatches("button*", "button-primary")).toBe(true);
    expect(globMatches("button*", "my-button")).toBe(false);
    expect(globMatches("form-?", "form-a")).toBe(true);
    expect(globMatches("form-?", "form-ab")).toBe(false);
    expect(globMatches("a.b", "axb")).toBe(false);
    expect(globMatches("Home", "home")).toBe(false);
  });

  test("covers a finding only for its rule (any case), a matching page and an element substring", () => {
    expect(findDecision([decision], "UI-125", "button-primary", finding)).toBe(
      decision,
    );
    expect(
      findDecision([decision], "UI-126", "button-primary", finding),
    ).toBeUndefined();
    expect(
      findDecision([decision], "UI-125", "settings", finding),
    ).toBeUndefined();
    expect(
      findDecision([decision], "UI-125", "form-a", {
        ...finding,
        element: "button.other",
      }),
    ).toBeUndefined();
    expect(
      findDecision([decision], "UI-125", "form-a", { message: "no element" }),
    ).toBeUndefined();
  });

  test("an entry naming no elements covers findings with and without one; a judgment entry covers none", () => {
    const pagesOnly = entry({
      where: { pages: ["home"] },
    }) as unknown as Decision;
    expect(findDecision([pagesOnly], "UI-125", "home", { message: "x" })).toBe(
      pagesOnly,
    );
    const judgment = entry({
      rules: undefined,
      where: undefined,
    }) as unknown as Decision;
    expect(findDecision([judgment], "UI-125", "home", finding)).toBeUndefined();
  });
});

test("reviewIsDue compares dates, and formatDecisions filters by page", () => {
  const dated = entry({ reviewAt: "2026-12-01" }) as unknown as Decision;
  expect(reviewIsDue(dated, "2026-12-17")).toBe(true);
  expect(reviewIsDue(dated, "2026-12-01")).toBe(false);
  const scoped = entry({
    id: "scoped",
    where: { pages: ["button*"] },
  }) as unknown as Decision;
  const unscoped = entry({
    id: "unscoped",
    rules: undefined,
    where: undefined,
  }) as unknown as Decision;
  expect(formatDecisions([scoped, unscoped], ["home"])).not.toMatch(
    /^scoped \[/m,
  );
  expect(formatDecisions([scoped, unscoped], ["home"])).toMatch(
    /^unscoped \[/m,
  );
  expect(formatDecisions([scoped, unscoped], ["button-x"])).toMatch(
    /^scoped \[/m,
  );
});

test("meta may hold any JSON object and must be an object", () => {
  expect(validateDecisions(file(entry({ meta: { option: "compact", n: [1, { a: null }] } }))).ok).toBe(true);
  expect(problemsOf(file(entry({ meta: "x" })))).toHaveLength(1);
  expect(problemsOf(file(entry({ meta: [] })))).toHaveLength(1);
});
