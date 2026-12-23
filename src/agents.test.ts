import { expect, test } from "bun:test";
import { join } from "node:path";
import { repositoryRoot } from "./generate/generate";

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
