import { expect, test } from "bun:test";
import { join } from "node:path";
import { repositoryRoot } from "./generate/generate";
import { countFindings } from "./review/transcript";

const agentsPath = join(repositoryRoot, "plugins", "loupe", "agents");

/** Tools that let an agent change files, run commands, or reach the network. A reviewer gets none of them. */
const changingTools = [
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "Bash",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Task",
];

test.each([
  ["ui-reviewer", ["Read", "Grep", "Glob"]],
  ["first-look", ["Read"]],
])(
  "%s can only read: its tool list names no tool that writes, edits, runs commands or delegates",
  async (agent, allowed) => {
    const source = await Bun.file(join(agentsPath, `${agent}.md`)).text();
    const frontmatter = source.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    const tools = frontmatter
      .match(/^tools:\s*(.*)$/m)?.[1]
      ?.split(",")
      .map((tool) => tool.trim());
    // A missing tools line would inherit every tool, so it fails too.
    expect(tools).toEqual(allowed);
    expect(tools?.filter((tool) => changingTools.includes(tool))).toEqual([]);
  },
);

test.each(["ui-reviewer", "first-look"])(
  "%s is told to end its answer with a count of its findings that the review record can read",
  async (agent) => {
    const source = await Bun.file(join(agentsPath, `${agent}.md`)).text();
    const instructions = source.split(/\n{2,}/).filter((paragraph) => /end your answer with one line that counts/i.test(paragraph));
    expect(instructions).toHaveLength(1);
    const instruction = instructions[0]!;
    // The count closes the answer, so it is asked for after the rest of the answer's shape is.
    expect(source.indexOf(instruction)).toBeGreaterThan(source.lastIndexOf("Return "));
    expect(instruction).toContain("write nothing after it");
    // Each line the brief shows as an example is one the record reads the number from.
    const examples = [...instruction.matchAll(/`(Findings: (\d+))`/g)];
    expect(examples.map((example) => example[1])).toEqual(["Findings: 6", "Findings: 0"]);
    for (const example of examples) expect(countFindings(`The page is fine.\n\n${example[1]}`)).toBe(Number(example[2]));
  },
);
