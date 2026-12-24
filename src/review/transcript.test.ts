import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  claudeReviewerTranscript,
  codexReviewerRollout,
  scratch,
  tinyPng,
  type Scratch,
} from "../hold/test-support";
import { countFindings, readTranscript, reviewerFromAgentType, rolloutReviewer } from "./transcript";

let work: Scratch;
let count = 0;

beforeEach(() => {
  work = scratch();
});
afterEach(() => {
  work.cleanup();
});

/** Writes a transcript of the given lines; a string line is written as it is, to stand for a damaged one. */
const transcript = (lines: unknown[]) => {
  const path = join(work.folder, `transcript-${++count}.jsonl`);
  writeFileSync(
    path,
    `${lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n")}\n`,
  );
  return path;
};

const claudeRead = (file: string, id = `toolu_${file}`) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", id, name: "Read", input: { file_path: file } }] },
});

/** What Claude Code writes when a `Read` fails, as it does for a file that is not there. */
const claudeFailure = (id: string) => ({
  type: "user",
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "File does not exist." }],
  },
});

const item = (payload: Record<string, unknown>) => ({ type: "response_item", payload });
const message = (role: string, text: string) =>
  item({ type: "message", role, content: [{ type: "input_text", text }] });
const script = (input: string) =>
  item({ type: "custom_tool_call", status: "completed", call_id: `call_${++count}`, name: "exec", input });
const viewImage = (path: string) =>
  item({
    type: "function_call",
    name: "view_image",
    call_id: `call_${++count}`,
    arguments: JSON.stringify({ path }),
  });

const roleFile = "/plugins/cache/example/loupe/0.0.0/agents/first-look.md";

describe("readTranscript on a Claude Code transcript", () => {
  test("lists the images the reviewer opened in the order opened, without repeats", () => {
    const path = claudeReviewerTranscript(
      work.folder,
      ["/demo-app/b.png", "/demo-app/a.png", "/demo-app/b.png"],
      "Looks fine.",
    );
    expect(readTranscript(path, "claude").images).toEqual(["/demo-app/b.png", "/demo-app/a.png"]);
  });

  test("counts each image extension and leaves out files that are not images", () => {
    const images = ["/demo-app/a.png", "/demo-app/b.jpg", "/demo-app/c.jpeg", "/demo-app/d.webp", "/demo-app/e.gif"];
    const path = transcript([
      claudeRead("/demo-app/src/routes/patch/+page.svelte"),
      ...images.map((file) => claudeRead(file)),
      claudeRead("/demo-app/record.json"),
    ]);
    expect(readTranscript(path, "claude").images).toEqual(images);
  });

  test("skips a line that does not parse and reads the rest", () => {
    const path = transcript([
      claudeRead("/demo-app/a.png"),
      '{"type":"assistant","message":{"content":[',
      claudeRead("/demo-app/b.png"),
    ]);
    expect(readTranscript(path, "claude").images).toEqual(["/demo-app/a.png", "/demo-app/b.png"]);
  });
});

describe("an image a Claude Code reviewer could not open", () => {
  test("is left out", () => {
    const path = transcript([
      claudeRead("/demo-app/gone.png"),
      claudeFailure("toolu_/demo-app/gone.png"),
      claudeRead("/demo-app/home.png"),
    ]);
    expect(readTranscript(path, "claude").images).toEqual(["/demo-app/home.png"]);
  });

  test("is kept when a second read of it worked", () => {
    const path = transcript([
      claudeRead("/demo-app/home.png", "toolu_first"),
      claudeFailure("toolu_first"),
      claudeRead("/demo-app/home.png", "toolu_second"),
    ]);
    expect(readTranscript(path, "claude").images).toEqual(["/demo-app/home.png"]);
  });

  test("leaves a reviewer that could open nothing with no image", () => {
    const path = transcript([claudeRead("/demo-app/gone.png"), claudeFailure("toolu_/demo-app/gone.png")]);
    expect(readTranscript(path, "claude")).toMatchObject({ images: [], unlisted: false });
  });
});

describe("readTranscript on a Codex rollout", () => {
  test("reads the images and the reviewer of a subagent started with a Loupe role file", () => {
    for (const role of ["first-look", "ui-reviewer"] as const) {
      const path = codexReviewerRollout(work.folder, {
        role,
        images: ["/demo-app/a.png", "/demo-app/b.png"],
        report: "Looks fine.",
      });
      expect(readTranscript(path, "codex")).toEqual({
        images: ["/demo-app/a.png", "/demo-app/b.png"],
        unlisted: false,
        reviewer: role,
      });
    }
  });

  test("names no reviewer for a subagent whose rollout names no role file", () => {
    const path = codexReviewerRollout(work.folder, {
      role: null,
      images: ["/demo-app/a.png"],
      report: "A patch editor.",
    });
    expect(readTranscript(path, "codex").reviewer).toBeNull();
  });

  test("reads an image opened by a function call named view_image", () => {
    const path = transcript([
      message("user", `Follow the role file exactly: ${roleFile}`),
      viewImage("/demo-app/a.png"),
      script('const r = await tools.view_image({path:"/demo-app/b.png"});\nimage(r.image_url);\n'),
      viewImage("/demo-app/a.png"),
    ]);
    expect(readTranscript(path, "codex").images).toEqual(["/demo-app/a.png", "/demo-app/b.png"]);
  });

  test("reads every image one script opens", () => {
    const path = transcript([
      message("user", `Follow the role file exactly: ${roleFile}`),
      script(
        'const a = await tools.view_image({path:"/demo-app/a.png"});\nconst b = await tools.view_image({path:"/demo-app/b.png"});\n',
      ),
    ]);
    expect(readTranscript(path, "codex").images).toEqual(["/demo-app/a.png", "/demo-app/b.png"]);
  });

  test("finds the role file in a tool call", () => {
    const path = transcript([
      message("user", "Review the Patch editor captures."),
      script(`const r = await tools.exec_command({cmd:"cat ${roleFile}"});\ntext(r.output);\n`),
    ]);
    expect(readTranscript(path, "codex").reviewer).toBe("first-look");
  });

  test("ignores a role file that is not on a Loupe path", () => {
    const path = transcript([
      message("user", "Follow the role file exactly: /plugins/cache/example/other/agents/first-look.md"),
    ]);
    expect(readTranscript(path, "codex").reviewer).toBeNull();
  });

  test("ignores a role file that only the subagent's own answer names", () => {
    const path = transcript([
      message("user", "Where are the role files?"),
      item({ type: "message", role: "assistant", content: [{ type: "output_text", text: roleFile }] }),
    ]);
    expect(readTranscript(path, "codex").reviewer).toBeNull();
  });

  test("skips a line that does not parse and reads the rest", () => {
    const path = transcript([
      "not json",
      message("user", `Follow the role file exactly: ${roleFile}`),
      viewImage("/demo-app/a.png"),
    ]);
    expect(readTranscript(path, "codex")).toEqual({
      images: ["/demo-app/a.png"],
      unlisted: false,
      reviewer: "first-look",
    });
  });
});

// A Codex reviewer seldom writes one call per path. These are the forms real reviewers' scripts take.
describe("the images a Codex script opens", () => {
  const asked = () => message("user", `Follow the role file exactly: ${roleFile}`);
  const captures = () => join(work.folder, "captures");
  const capture = (name: string) => {
    mkdirSync(captures(), { recursive: true });
    const path = join(captures(), name);
    writeFileSync(path, tinyPng);
    return path;
  };
  const images = (source: string, more: unknown[] = []) =>
    readTranscript(transcript([...more, asked(), script(source)]), "codex");

  test("reads paths listed in an array and opened in a loop", () => {
    const listed = [capture("home.png"), capture("list.png")];
    const source = `const files = ${JSON.stringify(listed)};\nfor (const file of files) image((await tools.view_image({ path: file })).image_url);`;
    expect(images(source)).toMatchObject({ images: listed, unlisted: false });
  });

  test("joins a bare file name to the folder the script names", () => {
    const listed = [capture("home.png"), capture("list.png")];
    const source = `const base = ${JSON.stringify(`${captures()}/`)};\nfor (const f of ["home.png", "list.png"]) await tools.view_image({ path: base + f });`;
    expect(images(source).images).toEqual(listed);
  });

  test("reads the shorthand form over mapped names", () => {
    const listed = [capture("home.png"), capture("list.png")];
    const source = `const folder = ${JSON.stringify(captures())};\nconst paths = ['home.png', 'list.png'].map((name) => folder + "/" + name);\nfor (const path of paths) await tools.view_image({ path });`;
    expect(images(source).images).toEqual(listed);
  });

  test("reads names joined to a folder by a template", () => {
    const listed = [capture("home.png"), capture("list.png")];
    const source = `const folder = ${JSON.stringify(captures())};\nfor (const name of ["home.png", "list.png"]) await tools.view_image({ path: \`\${folder}/\${name}\` });`;
    expect(images(source).images).toEqual(listed);
  });

  test("joins a bare file name to the folder the subagent ran in", () => {
    const listed = [capture("home.png")];
    const meta = { type: "session_meta", payload: { cwd: captures() } };
    expect(images('await tools.view_image({ path: "home.png" });', [meta]).images).toEqual(listed);
  });

  test("leaves out a name that matches no file", () => {
    capture("home.png");
    const source = `const base = ${JSON.stringify(`${captures()}/`)};\nfor (const f of ["home.png", "gone.png"]) await tools.view_image({ path: base + f });`;
    expect(images(source).images).toEqual([join(captures(), "home.png")]);
  });

  test("says images were opened, but not which, when a script finds its files as it runs", () => {
    capture("home.png");
    const source = `const folder = ${JSON.stringify(captures())};\nconst listed = await tools.exec_command({ cmd: "ls " + folder });\nfor (const name of listed.output.trim().split("\\n")) await tools.view_image({ path: folder + "/" + name });`;
    expect(images(source)).toEqual({ images: [], unlisted: true, reviewer: "first-look" });
  });

  test("takes no image from a script that opens none", () => {
    const source = `await tools.exec_command({ cmd: "ls ${capture("home.png")}" });`;
    expect(images(source)).toMatchObject({ images: [], unlisted: false });
  });
});

describe("rolloutReviewer", () => {
  const meta = (task: string) => ({ type: "session_meta", payload: { cwd: "/demo-app", agent_path: `/root/${task}` } });
  const reads = (file: string) => script(`const r = await tools.exec_command({cmd:"sed -n '1,240p' ${file}"});\ntext(r.output);`);

  test.each([
    ["loupe_first_look", "first-look"],
    ["loupe_first_look_2", "first-look"],
    ["loupe-first-look", "first-look"],
    ["loupe_ui_reviewer", "ui-reviewer"],
    ["Loupe_UI_Reviewer", "ui-reviewer"],
  ] as const)("knows a subagent whose task is named %s", (task, reviewer) => {
    expect(rolloutReviewer(transcript([meta(task), message("user", "Review the captures.")]))).toEqual({
      reviewer,
      sure: true,
    });
  });

  test.each([
    "visual_review",
    "loupe_discovery",
    "first_look",
    "loupe_first_look/helper",
    "loupe_first_look_fix",
    "loupe-ui-reviewer-tests",
    "loupe_first_look_2b",
  ])(
    "does not take a task named %s for a reviewer",
    (task) => {
      expect(rolloutReviewer(transcript([meta(task), message("user", "Review the captures.")]))).toBeNull();
    },
  );

  test("is not sure of a subagent whose message names the role file, as a request to edit that file does too", () => {
    const path = transcript([meta("helper"), message("user", `Follow the role file exactly: ${roleFile}`)]);
    expect(rolloutReviewer(path)).toEqual({ reviewer: "first-look", sure: false });
    const edit = transcript([meta("helper"), message("user", `Tighten the wording of ${roleFile}`)]);
    expect(rolloutReviewer(edit)).toEqual({ reviewer: "first-look", sure: false });
  });

  test("is not sure of a subagent that only read the role file", () => {
    const path = transcript([
      meta("visual_review"),
      reads("/plugins/cache/example/loupe/0.0.0/agents/ui-reviewer.md"),
    ]);
    expect(rolloutReviewer(path)).toEqual({ reviewer: "ui-reviewer", sure: false });
  });

  test("prefers what the message says to what the task is called", () => {
    const path = transcript([
      meta("loupe_ui_reviewer"),
      message("user", `Follow the role file exactly: ${roleFile}`),
    ]);
    expect(rolloutReviewer(path)).toEqual({ reviewer: "first-look", sure: true });
  });

  test("does not read the role file out of the instructions every subagent is given", () => {
    const path = transcript([
      meta("helper"),
      message("user", `# AGENTS.md instructions\n\nLoupe's reviewers follow ${roleFile}.`),
      message("user", `<environment_context>${roleFile}</environment_context>`),
    ]);
    expect(rolloutReviewer(path)).toBeNull();
  });

  test("reads only the start of a long rollout", () => {
    // Nine megabytes of other rows come first, each short enough to be read.
    const filler = Array.from({ length: 9 }, () => message("assistant", "x".repeat(1024 * 1024)));
    const late = transcript([meta("helper"), ...filler, message("user", `Follow the role file exactly: ${roleFile}`)]);
    expect(rolloutReviewer(late)).toBeNull();
    const early = transcript([meta("helper"), message("user", `Follow the role file exactly: ${roleFile}`), ...filler]);
    expect(rolloutReviewer(early)).toEqual({ reviewer: "first-look", sure: false });
  });

  test("gives null for a rollout that is missing", () => {
    expect(rolloutReviewer(join(work.folder, "no-such-rollout.jsonl"))).toBeNull();
  });
});

describe("reviewerFromAgentType", () => {
  test("knows Loupe's two reviewers", () => {
    expect(reviewerFromAgentType("loupe:first-look")).toBe("first-look");
    expect(reviewerFromAgentType("loupe:ui-reviewer")).toBe("ui-reviewer");
  });

  test.each([["general-purpose"], ["default"], ["first-look"], ["other:ui-reviewer"], [""], [undefined], [null], [4]])(
    "ignores %p",
    (agentType) => {
      expect(reviewerFromAgentType(agentType)).toBeNull();
    },
  );
});

describe("countFindings", () => {
  test.each([
    ["The footer overlaps.\n\nFindings: 6", 6],
    ["Findings: 0", 0],
    ["Findings: 12.", 12],
    ["**Findings: 3**", 3],
    ["**Findings:** 3", 3],
    ["**Findings: 3.**", 3],
    ["Findings: 4\n", 4],
    ["Findings: 9\nAfter the second pass:\nFindings: 2", 2],
    ["**Findings**: 3", 3],
    ["__Findings__: 3", 3],
    ["Findings: 2\n\n## Block two\n\n**Findings**: 5", 5],
  ])("reads the number from %p", (words, expected) => {
    expect(countFindings(words)).toBe(expected);
  });

  test.each([[""], ["Looks fine."], ["Findings: several"], ["The findings: 6 of them are small."]])(
    "gives null for %p",
    (words) => {
      expect(countFindings(words)).toBeNull();
    },
  );
});
