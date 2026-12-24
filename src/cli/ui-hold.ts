/**
 * ui-hold: Loupe's hold, as the small command a host's hooks run. Compiled to plugins/loupe/scripts/ui-hold.mjs
 * (Node.js 20+ or Bun). It is kept apart from ui-verify because it runs at every stop and must start fast.
 */
import { holdMain } from "../hold/cli";

const started = performance.now();
const args = process.argv.slice(2);
try {
  process.exitCode = holdMain(args, undefined, started);
} catch (error) {
  // A hook must always get its one JSON object, and nothing on standard error.
  if (args.includes("--host")) console.log("{}");
  else console.error((error as Error).message);
  process.exitCode = args.includes("--host") ? 0 : 2;
}
