/** How a defect's check runs, cheapest first. */
export type DetectionTier =
  "static" | "dom" | "a11y-engine" | "behavior" | "judgment";

export type Detection = {
  tier: DetectionTier;
  /** One framework-neutral check: what to set up and what to read or assert. */
  check: string;
  /** The exact pass condition. Null only for judgment-tier checks. */
  threshold: string | null;
  /** The yes-or-no question a reviewer answers. Set only for judgment-tier checks. */
  question: string | null;
  /** Optional ecosystem-specific aids such as lint rules. */
  alternatives: string[];
};

export type Defect = {
  /** Stable identifier, `UI-` followed by three digits. Never reused or renumbered. */
  id: string;
  category: string;
  title: string;
  why: string;
  fix: string;
  detection: Detection;
};

export type Category = {
  key: string;
  name: string;
  summary: string;
};

export const tierLabels: Record<DetectionTier, string> = {
  static: "Source pattern",
  dom: "Rendered measurement",
  "a11y-engine": "Accessibility engine",
  behavior: "Scripted interaction",
  judgment: "Human judgment",
};
