import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type ProjectRules = {
  "UI-022"?: { minimum: number; maximum: number; largeMinimum: number; largeFrom: number };
  "UI-024"?: { maximumPairs: number };
};

// Prose, exceptions and debt are for review. Only explicit taste values enter a probe.
export function parseProjectRules(markdown: string): ProjectRules {
  const lines = markdown.split(/\r?\n/);
  const starts = lines.flatMap((line, index) => /^```loupe\s*$/.test(line) ? [index] : []);
  if (!starts.length) return {};
  const start = starts[0]!;
  const end = lines.findIndex((line, i) => i > start && /^```\s*$/.test(line));
  if (starts.length !== 1 || end < 0) throw new Error("ui.rules.md needs one closed loupe block");
  const parsed = JSON.parse(lines.slice(start + 1, end).join("\n"));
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
  return parsed;
}

export function readProjectRules(directory = process.cwd()): ProjectRules {
  for (let path = directory; ; path = dirname(path)) {
    const file = join(path, "ui.rules.md");
    if (existsSync(file)) return parseProjectRules(readFileSync(file, "utf8"));
    if (existsSync(join(path, ".git")) || path === dirname(path)) return {};
  }
}
