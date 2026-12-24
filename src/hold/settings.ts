/** A check of `config.json`, entry by entry, so a mistake in it shows before the hold quietly ignores it. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { checkoutAt } from "./git";
import { readSettings } from "./store";

/** One line per entry, and whether every entry is usable. */
export function checkSettings(home: string): { lines: string[]; valid: boolean } {
  const path = join(home, "config.json");
  const { settings, problems, exists } = readSettings(home);
  const lines = [exists ? `settings: ${path}` : `settings: ${path} does not exist, so the defaults apply and no project is live`];
  let valid = problems.length === 0;
  for (const problem of problems) lines.push(`problem: ${problem}`);
  for (const key of ["rules", "corpus"] as const) {
    const value = settings[key];
    lines.push(`${key}: ${value === null ? "not set" : `${value}${existsSync(value) ? "" : " (does not exist yet)"}`}`);
  }
  for (const pattern of settings.interfaceFiles.include) lines.push(`include: ${pattern}`);
  for (const pattern of settings.interfaceFiles.exclude) lines.push(`exclude: ${pattern}`);
  if (settings.live.length === 0) lines.push("live: no project, so the hold only logs");
  for (const project of settings.live) {
    let checkout = null;
    try {
      checkout = checkoutAt(project);
    } catch {
      checkout = null;
    }
    if (!checkout) valid = false;
    lines.push(`live: ${project} (${checkout ? "a git checkout" : "not a git checkout"})`);
  }
  return { lines, valid };
}
