import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linuxListener } from "./linux-listener";

// A folder laid out like Linux's /proc, so these tests run on any system.
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const header = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
const row = (local: string, state: string, inode: number) =>
  `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1001        0 ${inode} 1 0000000000000000 100 0 0 10 0`;

function processFolder(options: {
  tcp?: string[];
  tcp6?: string[];
  processes?: Record<number, { sockets: number[]; workingFolder?: boolean }>;
}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loupe-proc-")));
  folders.push(root);
  mkdirSync(join(root, "net"));
  if (options.tcp) writeFileSync(join(root, "net/tcp"), [header, ...options.tcp, ""].join("\n"));
  if (options.tcp6) writeFileSync(join(root, "net/tcp6"), [header, ...options.tcp6, ""].join("\n"));
  for (const [pid, { sockets, workingFolder = true }] of Object.entries(options.processes ?? {})) {
    mkdirSync(join(root, pid, "fd"), { recursive: true });
    symlinkSync("/dev/null", join(root, pid, "fd/0"));
    sockets.forEach((inode, index) => symlinkSync(`socket:[${inode}]`, join(root, pid, "fd", String(index + 3))));
    if (workingFolder) symlinkSync(`/work/${pid}`, join(root, pid, "cwd"));
  }
  return root;
}

test("finds the process listening on a port and the folder it runs from", () => {
  // 0BB8 is port 3000.
  const root = processFolder({
    tcp: [row("0100007F:0BB9", "0A", 501), row("0100007F:0BB8", "0A", 502)],
    processes: { 40: { sockets: [501] }, 41: { sockets: [502] } },
  });
  expect(linuxListener(3000, root)).toEqual({ pid: 41, directory: "/work/41" });
});

test("finds a server that listens on IPv6 only", () => {
  const root = processFolder({
    tcp: [],
    tcp6: [row("00000000000000000000000001000000:0BB8", "0A", 601)],
    processes: { 51: { sockets: [601] } },
  });
  expect(linuxListener(3000, root)).toEqual({ pid: 51, directory: "/work/51" });
});

test("does not take a connection on the port for its server", () => {
  const root = processFolder({
    tcp: [row("0100007F:0BB8", "01", 701)],
    processes: { 61: { sockets: [701] } },
  });
  expect(linuxListener(3000, root)).toEqual({ reason: "no listener found on port 3000" });
});

test("takes the lowest process ID when a server shares its socket with its workers", () => {
  const root = processFolder({
    tcp: [row("0100007F:0BB8", "0A", 801)],
    processes: { 100: { sockets: [801] }, 99: { sockets: [801] } },
  });
  expect(linuxListener(3000, root)).toEqual({ pid: 99, directory: "/work/99" });
});

test("says so when the listening process, or its working folder, cannot be read", () => {
  const tcp = [row("0100007F:0BB8", "0A", 901)];
  // Another user's process: its open files are not readable, so nothing readable holds the socket.
  expect(linuxListener(3000, processFolder({ tcp, processes: { 71: { sockets: [] } } }))).toEqual({
    reason: "the process listening on port 3000 is not readable by this user",
  });
  expect(linuxListener(3000, processFolder({ tcp, processes: { 72: { sockets: [901], workingFolder: false } } }))).toEqual({
    reason: "could not read the working folder of process 72",
  });
});

test("reports no listener where the system has no process folder", () => {
  expect(linuxListener(3000, join(tmpdir(), "loupe-no-such-proc"))).toEqual({ reason: "no listener found on port 3000" });
});
