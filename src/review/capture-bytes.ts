import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export function captureBytes(folder: string, path: string, checksum: string) {
  const source = realpathSync(resolve(folder, path));
  const offset = relative(folder, source);
  if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset))
    throw new Error("A capture must be inside its record folder.");
  if (!statSync(source).isFile()) throw new Error("A capture must be a file.");
  const bytes = readFileSync(source);
  if (createHash("sha256").update(bytes).digest("hex") !== checksum)
    throw new Error(`Capture changed since capture: ${path}. Supply the original or record the evidence gap.`);
  return { source, bytes };
}
