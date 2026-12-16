/**
 * Claude Design canvas boards. A board is a `.dc.html` Design Component that the canvas host serves from the
 * design's project folder, with the canvas runtime (`support.js`) beside it. Nothing serves one locally, so
 * `ui-verify capture --board` serves the folder itself, on a loopback port, for the length of the capture.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

export type Board = { name: string; file: string; widths: number[] };

const boardSuffix = /\.dc\.html$/;

/** Parses `<file>@<width>[,<width>]` entries into named boards. A board's name is its file name without `.dc.html`. */
export function parseBoards(entries: string[]): Board[] {
  const boards = entries.map((entry) => {
    const split = entry.lastIndexOf("@");
    const file = split < 0 ? entry : entry.slice(0, split);
    const widths = (split < 0 ? "" : entry.slice(split + 1)).split(",").map(Number);
    if (!boardSuffix.test(file) || widths.some((width) => !Number.isInteger(width) || width < 200))
      throw new Error(`--board needs <file>.dc.html@<width> with a whole pixel width of at least 200, got "${entry}"`);
    const name = basename(file).replace(boardSuffix, "");
    if (!/^[\w.-]+$/.test(name))
      throw new Error(`board names use letters, digits, dots and dashes: "${name}"`);
    return { name, file, widths };
  });
  if (new Set(boards.map((board) => board.name)).size !== boards.length)
    throw new Error("Each --board needs a distinct file name.");
  return boards;
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

/**
 * Serves `root` on 127.0.0.1. The canvas runtime is `runtime` when given, else `<root>/support.js`; it answers
 * `support.js` at the root and in any subfolder, because every board loads it as `./support.js`. Throws when neither exists, because the host's
 * runtime is not served locally and a board does not render without it.
 */
export async function serveBoards(
  root: string,
  runtime: string | undefined,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const folder = resolve(root);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`--board-root ${root} is not a folder.`);
  const runtimeFile = runtime ? resolve(runtime) : join(folder, "support.js");
  if (!existsSync(runtimeFile))
    throw new Error(
      `No canvas runtime at ${runtimeFile}. The canvas host serves support.js and it is not in the design's files: pass --runtime <path to a copy of support.js>.`,
    );
  const server: Server = createServer((request, response) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    } catch {
      // An asset URL with a stray percent sign is one failed request, not the end of every capture.
      response.statusCode = 400;
      response.end();
      return;
    }
    // A board loads `./support.js`, so one in a subfolder asks for `/<subfolder>/support.js`: the supplied runtime
    // answers every such path, and without `--runtime` the design's own `support.js` does when the subfolder has none.
    const own = resolve(join(folder, path));
    const asksForRuntime =
      path === "/support.js" ||
      (basename(path) === "support.js" && (runtime !== undefined || !statSync(own, { throwIfNoEntry: false })?.isFile()));
    const file = asksForRuntime ? runtimeFile : own;
    const inside = file === runtimeFile || file.startsWith(folder + sep);
    if (!inside || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
    response.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
