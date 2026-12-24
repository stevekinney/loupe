/** What a command reads and writes, so that a test can run one without starting a process for it. */
import { readSync, writeSync } from "node:fs";
import { isatty } from "node:tty";

export type Io = {
  /** The folder the command was run in. */
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Writes one line to standard output. */
  out: (text: string) => void;
  /** Writes one line to standard error. */
  err: (text: string) => void;
  /** Everything on standard input. */
  input: () => string;
};

/** The most a command reads from standard input. A hook's input is a few kilobytes, or a page sent as text. */
const inputLimit = 64 * 1024 * 1024;
/** How long to wait for input that has not arrived. A host gives a hook ten seconds in all. */
const inputWaitMs = 8000;

/**
 * Everything on standard input, or nothing when a person has a terminal there. It never asks `process.stdin`
 * anything: under Node.js that turns the descriptor into one that does not wait, and a read of input the host
 * has not written yet then fails. A host can hand over such a descriptor itself, so a read that finds nothing
 * ready waits and tries again.
 */
export function readStandardInput(): string {
  if (isatty(0)) return "";
  const pieces: Buffer[] = [];
  const piece = Buffer.alloc(64 * 1024);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const giveUp = Date.now() + inputWaitMs;
  let size = 0;
  for (;;) {
    let count: number;
    try {
      count = readSync(0, piece, 0, piece.length, null);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EOF") break;
      if (code !== "EAGAIN" || Date.now() > giveUp) throw error;
      Atomics.wait(pause, 0, 0, 5);
      continue;
    }
    if (count === 0) break;
    size += count;
    if (size > inputLimit) throw new Error("Standard input is too large to read.");
    pieces.push(Buffer.from(piece.subarray(0, count)));
  }
  return Buffer.concat(pieces).toString("utf8");
}

/** The real thing. Output is written at once, so it is all there however the process ends. */
export const processIo = (): Io => ({
  cwd: process.cwd(),
  env: process.env,
  out: (text) => {
    try {
      writeSync(1, `${text}\n`);
    } catch {
      // A pipe that is not ready to be written to. The stream waits for it.
      process.stdout.write(`${text}\n`);
    }
  },
  err: (text) => console.error(text),
  input: readStandardInput,
});
