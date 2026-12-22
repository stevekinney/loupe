import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type ProjectRules = {
  "UI-022"?: { minimum: number; maximum: number; largeMinimum: number; largeFrom: number };
  "UI-024"?: { maximumPairs: number };
};

// A single explicit type hierarchy declaration in Values also defines a budget.
// Ignore examples inside fenced blocks and ambiguous or repeated declarations.
function typeHierarchyLimit(lines: string[]): number | undefined {
  const sections = lines.join("\n").split(/^## /m);
  const values = sections.filter(section => /^Values\s*(?:\n|$)/.test(section));
  if (values.length !== 1 || (values[0]!.match(/\bUI-024\b/g) ?? []).length !== 1) return undefined;
  const match = values[0]!.match(/^- UI-024, type hierarchy: at most ([1-9]\d*) distinct font-size and font-weight pairs on a page, not 6(?:\.[ \t]+[^\r\n]+|\.?)[ \t]*$/m);
  const limit = Number(match?.[1]);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
}

export function parseProjectRules(markdown: string): ProjectRules {
  const lines: string[] = [];
  let block: string[] | undefined;
  let fence: { marker: string; length: number; rules: boolean } | undefined;
  const malformed = () => new Error("ui.rules.md needs one closed loupe block");
  for (const line of markdown.split(/\r?\n/)) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    const token = mark?.[1];
    if (fence) {
      if (token && token[0] === fence.marker && token.length >= fence.length && !mark?.[2]?.trim()) {
        fence = undefined;
      } else if (fence.rules) block!.push(line);
    } else if (token) {
      const rules = mark?.[2]?.trim() === "loupe";
      if (rules && block) throw malformed();
      if (rules) block = [];
      fence = { marker: token[0]!, length: token.length, rules };
    } else lines.push(line);
  }
  if (fence?.rules) throw malformed();
  const maximumPairs = typeHierarchyLimit(lines);
  const declared: ProjectRules = maximumPairs === undefined ? {} : { "UI-024": { maximumPairs } };
  if (!block) return declared;
  const parsed = JSON.parse(block.join("\n"));
  const invalid = (key: string): never => { throw new Error(`Invalid or unsupported ui.rules.md value for ${key}`); };
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid("loupe");
  for (const key of Object.keys(parsed)) {
    const rule = parsed[key];
    if (!rule || typeof rule !== "object" || !Object.values(rule).every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)) invalid(key);
    if (key === "UI-022") {
      if (Object.keys(rule).sort().join() !== "largeFrom,largeMinimum,maximum,minimum" ||
          rule.minimum > rule.maximum || rule.largeMinimum > rule.maximum) invalid(key);
    } else if (key === "UI-024") {
      if (Object.keys(rule).join() !== "maximumPairs" || !Number.isSafeInteger(rule.maximumPairs)) invalid(key);
    } else invalid(key);
  }
  return { ...declared, ...parsed };
}

export function readProjectRules(directory = process.cwd()): ProjectRules {
  for (let path = directory; ; path = dirname(path)) {
    const file = join(path, "ui.rules.md");
    if (existsSync(file)) return parseProjectRules(readFileSync(file, "utf8"));
    if (existsSync(join(path, ".git")) || path === dirname(path)) return {};
  }
}
