import { expect, test } from "bun:test";
import { join } from "node:path";
import { repositoryRoot } from "./generate/generate";
import { reportLine } from "./review/handoff";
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
  "%s fixes no model or effort, so the agent that starts it chooses both",
  async (agent) => {
    const source = await Bun.file(join(agentsPath, `${agent}.md`)).text();
    const frontmatter = source.match(/^---\n([\s\S]*?)\n---/)?.[1];
    expect(frontmatter).toContain(`name: ${agent}`);
    expect(frontmatter).not.toMatch(/^(model|effort):/m);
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

const skillPath = join(repositoryRoot, "plugins", "loupe", "skills", "ui-verify", "SKILL.md");

/** The part of the `ui-verify` skill that says how a hand-off ends. */
const reportLineSection = async () => {
  const skill = await Bun.file(skillPath).text();
  const start = skill.indexOf("\n## End with the report line\n");
  expect(start).toBeGreaterThan(-1);
  const rest = skill.slice(start + 1);
  const next = rest.indexOf("\n## ", 1);
  return next === -1 ? rest : rest.slice(0, next);
};

test("the ui-verify skill has the agent end a hand-off with the report line, or say that no review ran", async () => {
  const section = await reportLineSection();
  // The command that prints the line, and where the line goes.
  expect(section).toContain('scripts/ui-verify.mjs" handoff\n');
  expect(section).toContain("Make it the last line of your message to the person, exactly as printed.");
  expect(section).toContain("never reword it and never write one yourself");
  // The other way a hand-off of interface work may end.
  expect(section).toContain("end your message with `Not reviewed by Loupe:` and the reason");
});

test("the ui-verify skill has the agent import a review that no hook saved, naming its model, its effort and each image", async () => {
  const section = await reportLineSection();
  expect(section).toMatch(
    /scripts\/ui-verify\.mjs" review --import <[^>]+> \\\n\s+--reviewer first-look --model <[^>]+> --effort <[^>]+> --image </,
  );
  expect(section).toContain("Pass the `--model` and `--effort` you started it with");
  expect(section).toContain("`(relayed)`");
  expect(section).toContain("Pass `--image` once for each capture the reviewer opened");
});

test("the report line shown in the skill and in the guide is one the record prints", async () => {
  const reviewed = new Date(2026, 11, 23, 14, 2);
  const capture = (width: number) => ({
    path: `/demo-app/captures/settings@${width}.png`,
    mtimeMs: reviewed.getTime() - 60_000,
    bytes: 1,
    copy: null,
    page: "settings",
    width,
  });
  const line = reportLine({
    review: {
      kind: "review",
      id: "r-41c7",
      at: reviewed.toISOString(),
      host: "claude",
      session: "session-one",
      agent: "agent-1",
      reviewer: "first-look",
      relayed: false,
      cwd: "/demo-app",
      root: "/demo-app",
      commonDir: "/demo-app/.git",
      head: null,
      files: {},
      lastChangeMs: reviewed.getTime() - 120_000,
      images: [capture(1280), capture(375)],
      unlisted: false,
      imagesFresh: true,
      findings: 6,
      words: "Findings: 6",
      transcript: null,
      message: null,
    },
    changedSince: [],
    now: new Date(2026, 11, 23, 16, 30),
  });
  expect(await reportLineSection()).toContain(`It reads like \`${line}\``);
  const guide = await Bun.file(join(repositoryRoot, "docs", "using-loupe.md")).text();
  expect(guide).toContain(`\n${line}\n`);
});
