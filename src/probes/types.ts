import type { Locator, Page } from "playwright";

/**
 * Where a probe runs. In `fixture` mode the scope is one specimen stage from fixtures/specimens.html; in `page`
 * mode it is the body of a real page. A probe reads and asserts only inside `scope`, except when its check is
 * about the document itself (scroll width, focus order), which it reads from `page`.
 */
export type ProbeContext = {
  projectRules?: import("../cli/project-rules").ProjectRules;
  page: Page;
  /** Reproduce the requested route, steps and disclosures in a different browser. */
  replay?: (target: Page) => Promise<string | undefined>;
  scope: Locator;
  mode: "fixture" | "page";
  /** True when the page was put into this state by --step actions, so it is not a page nobody has touched. */
  stepped?: boolean;
  /** Successfully captured peers at this viewport and theme in the current run. */
  peers?: import("./observations").Observations[];
};

export type Finding = {
  /** What is wrong, with the measured value and the limit, e.g. "scrollWidth 412 > clientWidth 150 + 1". */
  message: string;
  /** A short CSS path or description of the offending element, when there is one. */
  element?: string;
};

export type ProbeResult =
  /** The check ran and every measured value met the pass condition. `note` says what it had to leave unmeasured. */
  | { status: "pass"; note?: string }
  /** The check ran and at least one value broke the pass condition. */
  | { status: "fail"; findings: Finding[] }
  /** The scope has nothing this rule applies to (no buttons for a button rule). Never use this to hide a check that could not run. */
  | { status: "not-applicable"; reason: string }
  /** The check could not run here (missing API, cross-origin frame). Reported, never counted as a pass. */
  | { status: "not-verified"; reason: string };

export type Calibration =
  /** The probe flags the defect specimen and passes the fixed one. Enforced by the calibration test. */
  | { representable: true }
  /** The specimen can't exercise this check (it simulates a viewport, a device, or a sequence the stage can't hold). */
  | { representable: false; reason: string };

export type Probe = {
  /** The catalog rule this probe implements, e.g. "UI-001". */
  id: string;
  tier: "dom" | "behavior";
  /** Replay a rendered measurement separately when it needs a device capability or moves focus. */
  isolatedPage?: { hasTouch?: boolean };
  calibration: Calibration;
  run(context: ProbeContext): Promise<ProbeResult>;
};
