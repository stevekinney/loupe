import { join } from "node:path";
import type { Probe } from "./types";

const categoryDirectory = join(import.meta.dir, "categories");

/** Loads every `categories/<category>.ts` module's `probes` export, keyed by category. */
export async function loadCategoryProbes(): Promise<Map<string, Probe[]>> {
  const byCategory = new Map<string, Probe[]>();
  const glob = new Bun.Glob("*.ts");
  for await (const fileName of glob.scan(categoryDirectory)) {
    if (fileName.endsWith(".test.ts")) continue;
    const module: { probes: Probe[] } = await import(
      join(categoryDirectory, fileName)
    );
    byCategory.set(fileName.replace(/\.ts$/, ""), module.probes);
  }
  return new Map([...byCategory].sort(([a], [b]) => a.localeCompare(b)));
}
