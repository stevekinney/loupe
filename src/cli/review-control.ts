import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { reviewControl } from "../review/control";
import { captureControl } from "../verify/capture-control";
import { loadPlaywright } from "./run-probes";

const usage = `ui-verify review-control --kind checkbox|switch --label <name>
  --url <test URL> --selector <state selector> --caption <text selector> --out <new directory>
  [--widget <visible target>] [--thumb <relative selector|::before|::after>] [--step <action>]...
or:
  --on A|B --image <A.png> --image <B.png> --image <A-detail.png> --image <B-detail.png>

Clicks the live control once or reads a saved pair with .region sidecars. Sends four PNGs
to Inkling 2 Mini via OpenRouter. Requires OPENROUTER_API_KEY and uv. Prints one JSON receipt.
Exit codes: 0 clean, 1 defect, 2 not reviewed.`;

export async function reviewControlMain(args: string[]): Promise<number> {
  const string = { type: "string" } as const;
  const { values } = parseArgs({
    args,
    options: {
      kind: string,
      label: string,
      url: string,
      selector: string,
      caption: string,
      out: string,
      widget: string,
      thumb: string,
      on: string,
      step: { ...string, multiple: true },
      image: { ...string, multiple: true },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const { kind, label, url, selector, caption, out, widget, thumb, step, image } = values;
  if (!label?.trim() || (kind !== "checkbox" && kind !== "switch")) throw new Error(usage);
  const key = process.env.OPENROUTER_API_KEY;
  if (!key?.trim()) throw new Error("OPENROUTER_API_KEY is not set. Control not reviewed.");
  // Neither the project browser nor the measurement process needs the provider key.
  delete process.env.OPENROUTER_API_KEY;
  let files: string[];
  let on: "A" | "B";
  if (url) {
    if (
      !/^https?:$/.test(new URL(url).protocol) ||
      !selector ||
      !caption ||
      !out ||
      image ||
      values.on ||
      (kind === "switch") !== !!thumb
    )
      throw new Error(usage);
    const browser = await loadPlaywright().chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      ({ files, on } = await captureControl(page, { url, selector, caption, out, widget, thumb, steps: step ?? [] }));
    } finally {
      await browser.close();
    }
  } else {
    if (
      selector ||
      caption ||
      out ||
      thumb ||
      widget ||
      step ||
      image?.length !== 4 ||
      (values.on !== "A" && values.on !== "B")
    )
      throw new Error(usage);
    on = values.on;
    files = image;
  }
  const images = files.map((file) => {
    const bytes = readFileSync(file);
    if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
      throw new Error("Expected a PNG capture.");
    return { name: basename(file), data: bytes.toString("base64") };
  });
  if (
    new Set(files.map((file) => resolve(file))).size !== 4 ||
    files.slice(2).some((file) => !file.endsWith("-detail.png"))
  )
    throw new Error(usage);
  const script = fileURLToPath(
    new URL(
      import.meta.url.endsWith(".ts")
        ? "../../plugins/loupe/scripts/control-measurements.py"
        : "./control-measurements.py",
      import.meta.url,
    ),
  );
  const result = spawnSync(
    "uv",
    ["run", "--no-project", "--script", script, kind, ...files.slice(2).map((file) => resolve(file))],
    { encoding: "utf8" },
  );
  if (result.error || result.status !== 0)
    throw new Error(
      `Control measurements failed. Check uv and the capture sidecars. ${result.error?.message ?? result.stderr.trim()}`,
    );
  const measurements: unknown = JSON.parse(result.stdout);
  const receipt = await reviewControl({ label, on, images, measurements }, key);
  console.log(JSON.stringify({ ...receipt, on, measurements }));
  return receipt.review.verdict === "CLEAN" ? 0 : 1;
}
