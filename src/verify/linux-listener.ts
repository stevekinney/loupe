import { readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const attempt = <T>(read: () => T, otherwise: T): T => {
  try {
    return read();
  } catch {
    // The process ended, belongs to another user, or this system has no such file.
    return otherwise;
  }
};

/**
 * Which process listens on a local TCP port, and which folder it runs from, read from /proc. Many Linux machines,
 * containers above all, have no `lsof`, and without this a page served from another checkout went unnoticed there.
 */
export function linuxListener(
  port: number,
  processes = "/proc",
): { pid: number; directory: string } | { reason: string } {
  const suffix = `:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  const sockets = new Set(
    ["net/tcp", "net/tcp6"]
      .flatMap((table) => attempt(() => readFileSync(join(processes, table), "utf8"), "").split("\n"))
      .map((line) => line.trim().split(/\s+/))
      // Columns: slot, local address, remote address, state (0A is LISTEN), five more, then the socket's inode.
      .filter((columns) => columns[1]?.endsWith(suffix) && columns[3] === "0A")
      .map((columns) => `socket:[${columns[9]}]`),
  );
  if (!sockets.size) return { reason: `no listener found on port ${port}` };
  const pid = attempt(() => readdirSync(processes), [])
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .sort((a, b) => a - b)
    .find((id) => {
      const files = join(processes, String(id), "fd");
      return attempt(() => readdirSync(files), []).some((file) =>
        sockets.has(attempt(() => readlinkSync(join(files, file)), "")),
      );
    });
  if (pid === undefined) return { reason: `the process listening on port ${port} is not readable by this user` };
  const directory = attempt(() => readlinkSync(join(processes, String(pid), "cwd")), "");
  return directory ? { pid, directory } : { reason: `could not read the working folder of process ${pid}` };
}
