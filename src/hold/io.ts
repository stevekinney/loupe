/** What a command reads and writes, so that a test can run one without starting a process for it. */
import { readFileSync, writeSync } from "node:fs";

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
  // A person who runs a command by hand has a terminal on standard input, not a file to read.
  input: () => (process.stdin.isTTY ? "" : readFileSync(0, "utf8")),
});
