import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveBoards } from "./canvas-boards";

const fetchText = async (origin: string, path: string) => {
  const response = await fetch(`${origin}${path}`);
  return { status: response.status, body: await response.text() };
};

test("a supplied runtime answers support.js at the root and in every subfolder", async () => {
  const folder = mkdtempSync(join(tmpdir(), "loupe-serve-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "loupe-runtime-"));
  try {
    mkdirSync(join(folder, "boards"));
    writeFileSync(join(folder, "boards", "Nested.dc.html"), "<x-dc></x-dc>");
    writeFileSync(join(elsewhere, "support.js"), "// supplied");
    const server = await serveBoards(folder, join(elsewhere, "support.js"));
    try {
      expect(await fetchText(server.origin, "/support.js")).toEqual({ status: 200, body: "// supplied" });
      expect(await fetchText(server.origin, "/boards/support.js")).toEqual({ status: 200, body: "// supplied" });
      expect((await fetchText(server.origin, "/boards/Nested.dc.html")).status).toBe(200);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test("without --runtime the design's own support.js answers in a subfolder that has none, and a subfolder's own wins", async () => {
  const folder = mkdtempSync(join(tmpdir(), "loupe-serve-"));
  try {
    mkdirSync(join(folder, "boards"));
    mkdirSync(join(folder, "own"));
    writeFileSync(join(folder, "support.js"), "// root");
    writeFileSync(join(folder, "own", "support.js"), "// own");
    const server = await serveBoards(folder, undefined);
    try {
      expect((await fetchText(server.origin, "/boards/support.js")).body).toBe("// root");
      expect((await fetchText(server.origin, "/own/support.js")).body).toBe("// own");
    } finally {
      await server.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a malformed percent escape in a request is answered with 400 and the server keeps serving", async () => {
  const folder = mkdtempSync(join(tmpdir(), "loupe-serve-"));
  try {
    writeFileSync(join(folder, "support.js"), "// root");
    const server = await serveBoards(folder, undefined);
    try {
      expect((await fetchText(server.origin, "/100%.svg")).status).toBe(400);
      expect((await fetchText(server.origin, "/support.js")).status).toBe(200);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
