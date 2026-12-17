/**
 * The project decisions file, `ui.decisions.json`: the structured companion to `ui.rules.md`. A decision records
 * that the project considered a finding and is keeping it. Loupe owns the schema. Nothing here touches the file
 * system, so validation and matching are testable on plain objects, like record.ts.
 *
 * Matching, in full:
 * - `rules` are rule ids, compared case-insensitively. An entry with no `rules` is a judgment decision: it never
 *   touches a probe row and exists for judges and reviewers to cite.
 * - `where.pages` are glob patterns on the capture's page name, matched against the whole name. `*` matches any
 *   run of characters (including none), `?` matches exactly one, every other character matches itself, and case
 *   matters. A page matches when any pattern matches. No `pages` means any page.
 * - `where.elements` are plain substrings of a finding's `element` text (case-sensitive; no selector parsing). A
 *   finding matches when its element contains any of them. A finding with no element matches no entry that names
 *   elements. No `elements` means any element.
 * - `where.everywhere: true` is the explicit rule-wide waiver and cannot be combined with pages or elements.
 * - `conditions` are text for the judges. Code never evaluates them.
 */
import type { Finding } from "../probes/types";

export const decisionKinds = [
  "owner",
  "design",
  "accepted-debt",
  "reviewed",
] as const;
export type DecisionKind = (typeof decisionKinds)[number];

export type Decision = {
  id: string;
  decision: string;
  kind: DecisionKind;
  source: string;
  decidedBy?: string;
  decidedAt: string;
  reviewAt?: string;
  rules?: string[];
  where?: { pages?: string[]; elements?: string[]; everywhere?: boolean };
  conditions?: string[];
  subject?: string;
  /** The project's own fields. Loupe checks only that it is an object, and otherwise ignores it. */
  meta?: Record<string, unknown>;
};

export type DecisionsFile = { version: 1; decisions: Decision[] };

const topLevelKeys = new Set(["version", "decisions"]);
const entryKeys = new Set([
  "id",
  "decision",
  "kind",
  "source",
  "decidedBy",
  "decidedAt",
  "reviewAt",
  "rules",
  "where",
  "conditions",
  "subject",
  "meta",
]);
const whereKeys = new Set(["pages", "elements", "everywhere"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const filled = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || !value.every(filled))
    return undefined;
  return value as string[];
}

/** Checks one entry; returns the problems, each naming the entry. */
function entryProblems(entry: unknown, index: number): string[] {
  if (!isRecord(entry)) return [`decisions[${index}]: must be an object.`];
  const name = filled(entry.id)
    ? `decision "${entry.id}"`
    : `decisions[${index}]`;
  const problems: string[] = [];
  for (const key of Object.keys(entry))
    if (!entryKeys.has(key)) problems.push(`${name}: unknown key "${key}".`);
  for (const key of ["id", "decision", "kind", "source", "decidedAt"])
    if (!filled(entry[key]))
      problems.push(
        `${name}: "${key}" is required and must be non-empty text.`,
      );
  if (
    filled(entry.kind) &&
    !(decisionKinds as readonly string[]).includes(entry.kind)
  )
    problems.push(
      `${name}: unknown kind "${entry.kind}" (use ${decisionKinds.join(", ")}).`,
    );
  for (const key of ["decidedAt", "reviewAt"])
    if (
      entry[key] !== undefined &&
      !(
        typeof entry[key] === "string" && datePattern.test(entry[key] as string)
      )
    )
      problems.push(`${name}: "${key}" must be a date written YYYY-MM-DD.`);
  if (entry.meta !== undefined && !isRecord(entry.meta))
    problems.push(`${name}: "meta" must be an object.`);
  for (const key of ["decidedBy", "subject"])
    if (entry[key] !== undefined && !filled(entry[key]))
      problems.push(`${name}: "${key}" must be non-empty text when given.`);
  for (const key of ["rules", "conditions"])
    if (entry[key] !== undefined && !stringList(entry[key]))
      problems.push(
        `${name}: "${key}" must be a non-empty list of non-empty text.`,
      );
  let where: Record<string, unknown> = {};
  if (entry.where !== undefined) {
    if (!isRecord(entry.where))
      problems.push(`${name}: "where" must be an object.`);
    else {
      where = entry.where;
      for (const key of Object.keys(where))
        if (!whereKeys.has(key))
          problems.push(`${name}: unknown key "where.${key}".`);
      for (const key of ["pages", "elements"])
        if (where[key] !== undefined && !stringList(where[key]))
          problems.push(
            `${name}: "where.${key}" must be a non-empty list of non-empty text.`,
          );
      if (
        where.everywhere !== undefined &&
        typeof where.everywhere !== "boolean"
      )
        problems.push(`${name}: "where.everywhere" must be true or false.`);
      if (
        where.everywhere === true &&
        (where.pages !== undefined || where.elements !== undefined)
      )
        problems.push(
          `${name}: "where.everywhere" cannot be combined with pages or elements; name one or the other.`,
        );
    }
  }
  if (
    entry.rules !== undefined &&
    where.pages === undefined &&
    where.elements === undefined &&
    where.everywhere !== true
  )
    problems.push(
      `${name}: names rules but not where. Name where.pages or where.elements, or set where.everywhere to true to waive the rule everywhere on purpose.`,
    );
  return problems;
}

/** Validates the parsed JSON of a decisions file. Returns the file, or every problem found. */
export function validateDecisions(
  input: unknown,
): { ok: true; file: DecisionsFile } | { ok: false; problems: string[] } {
  if (!isRecord(input))
    return {
      ok: false,
      problems: ["The decisions file must be a JSON object."],
    };
  const problems: string[] = [];
  for (const key of Object.keys(input))
    if (!topLevelKeys.has(key))
      problems.push(`Unknown top-level key "${key}".`);
  if (input.version !== 1) problems.push(`"version" must be 1.`);
  if (!Array.isArray(input.decisions))
    problems.push(`"decisions" must be a list.`);
  else {
    const seen = new Set<string>();
    input.decisions.forEach((entry, index) => {
      problems.push(...entryProblems(entry, index));
      const id = isRecord(entry) ? entry.id : undefined;
      if (filled(id)) {
        if (seen.has(id))
          problems.push(`decision "${id}": the id is used more than once.`);
        seen.add(id);
      }
    });
  }
  return problems.length
    ? { ok: false, problems }
    : { ok: true, file: input as DecisionsFile };
}

/** Whether a glob pattern matches a whole page name: `*` is any run, `?` is one character. */
export function globMatches(pattern: string, name: string): boolean {
  const source = [...pattern]
    .map((character) =>
      character === "*"
        ? ".*"
        : character === "?"
          ? "."
          : character.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`, "s").test(name);
}

const upper = (id: string) => id.trim().toUpperCase();

/** Whether the entry's `where` covers a page (not the element). */
export function coversPage(decision: Decision, page: string): boolean {
  const pages = decision.where?.pages;
  return !pages || pages.some((pattern) => globMatches(pattern, page));
}

/** Whether a decision covers one finding of a rule on a page. A judgment decision (no rules) never does. */
export function decisionCovers(
  decision: Decision,
  rule: string,
  page: string,
  finding: Finding,
): boolean {
  if (!decision.rules?.some((id) => upper(id) === upper(rule))) return false;
  if (!coversPage(decision, page)) return false;
  const elements = decision.where?.elements;
  if (!elements) return true;
  return (
    finding.element !== undefined &&
    elements.some((part) => finding.element?.includes(part))
  );
}

/** The first decision, in file order, that covers the finding. */
export function findDecision(
  decisions: Decision[],
  rule: string,
  page: string,
  finding: Finding,
): Decision | undefined {
  return decisions.find((decision) =>
    decisionCovers(decision, rule, page, finding),
  );
}

export const reviewIsDue = (decision: Decision, today: string) =>
  decision.reviewAt !== undefined && decision.reviewAt < today;

const describeWhere = (decision: Decision): string => {
  const where = decision.where;
  if (!where) return "anywhere";
  if (where.everywhere) return "everywhere";
  return [
    where.pages ? `pages ${where.pages.join(", ")}` : "",
    where.elements ? `elements ${where.elements.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
};

/**
 * What a judge reads: one block per entry. With `pages` (a record's page names), entries that name pages print only
 * when one of them matches; entries that name none always print.
 */
export function formatDecisions(
  decisions: Decision[],
  pages?: string[],
): string {
  const shown = decisions.filter(
    (decision) =>
      !pages ||
      !decision.where?.pages ||
      pages.some((page) => coversPage(decision, page)),
  );
  if (!shown.length) return "No recorded decisions apply.";
  return shown
    .map((decision) =>
      [
        `${decision.id} [${decision.kind}]${decision.rules ? ` ${decision.rules.join(", ")}` : ""}`,
        `  ${decision.decision}`,
        `  source: ${decision.source}`,
        `  where: ${describeWhere(decision)}`,
        ...(decision.conditions
          ? [`  conditions: ${decision.conditions.join("; ")}`]
          : []),
      ].join("\n"),
    )
    .join("\n");
}
