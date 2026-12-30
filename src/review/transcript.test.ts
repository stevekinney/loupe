import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  claudeReviewerTranscript,
  codexReviewerRollout,
  tinyPng,
  useScratch,
  type Scratch,
} from "../hold/test-support";
import { countFindings, readTranscript, reviewerFromAgentType, rolloutReviewer } from "./transcript";

const scratch = useScratch();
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

describe("a line too long to be a tool call", () => {
  const limit = 4 * 1024 * 1024;
  /** A read of an image, written as a line of exactly `bytes` bytes. */
  const readOfLength = (file: string, bytes: number) => {
    const row = (padding: string) => JSON.stringify({ ...claudeRead(file), padding });
    return row("A".repeat(bytes - row("").length));
  };

  // In either order, one of the two lines lies across two of the pieces the file is read in.
  test.each(["first", "last"] as const)("is passed over, and one of exactly the limit is read, with the long one %s", (place) => {
    const long = readOfLength("/demo-app/long.png", limit + 1);
    const whole = readOfLength("/demo-app/a.png", limit);
    expect(Buffer.byteLength(whole)).toBe(limit);
    const path = transcript(place === "first" ? [long, whole] : [whole, long]);
    expect(readTranscript(path, "claude").images).toEqual(["/demo-app/a.png"]);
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
        model: null,
        effort: null,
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
    expect(readTranscript(path, "codex")).toMatchObject({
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
    expect(images(source)).toMatchObject({ images: [], unlisted: true, reviewer: "first-look" });
  });

  test("takes no image from a script that opens none", () => {
    const source = `await tools.exec_command({ cmd: "ls ${capture("home.png")}" });`;
    expect(images(source)).toMatchObject({ images: [], unlisted: false });
  });
});

// What the host writes back for each script is the only sign that an image was shown.
describe("what a Codex script was shown", () => {
  const asked = () => message("user", `Follow the role file exactly: ${roleFile}`);
  const completed = { type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" };
  const failed = {
    type: "input_text",
    text: "Script failed\nWall time 0.1 seconds\nOutput:\n\nScript error:\nimage path `/demo-app/gone.png` is not a file",
  };
  const picture = { type: "input_image", image_url: `data:image/png;base64,${tinyPng.toString("base64")}` };
  /** A script and the host's answer to it. With `answer` null the rollout holds no answer. */
  const answered = (input: string, answer: unknown[] | null, shape: "usual" | "answer first" | "spaced" = "usual") => {
    const id = `call_${++count}`;
    const call = item({ type: "custom_tool_call", status: "completed", call_id: id, name: "exec", input });
    if (!answer) return [call];
    const row =
      shape === "answer first"
        ? { type: "response_item", payload: { output: answer, type: "custom_tool_call_output", call_id: id } }
        : item({ type: "custom_tool_call_output", call_id: id, output: answer });
    // Another writer may put a space after each colon and comma.
    return [call, shape === "spaced" ? JSON.stringify(row).replaceAll('":', '": ').replaceAll(',"', ', "') : row];
  };
  const view = (path: string) => `const r = await tools.view_image({path:${JSON.stringify(path)}});\nimage(r.image_url);\n`;
  const opened = (...rows: unknown[][]) => readTranscript(transcript([asked(), ...rows.flat()]), "codex");

  test("counts an image the host showed", () => {
    expect(opened(answered(view("/demo-app/a.png"), [completed, picture]))).toMatchObject({
      images: ["/demo-app/a.png"],
      unlisted: false,
    });
  });

  test.each(["answer first", "spaced"] as const)("reads an answer written %s", (shape) => {
    expect(opened(answered(view("/demo-app/a.png"), [failed], shape)).images).toEqual([]);
    expect(opened(answered(view("/demo-app/a.png"), [completed, picture], shape)).images).toEqual(["/demo-app/a.png"]);
  });

  test("leaves out an image the host could not open", () => {
    expect(opened(answered(view("/demo-app/gone.png"), [failed]))).toMatchObject({ images: [], unlisted: false });
  });

  test("leaves out a call that was answered with text alone", () => {
    expect(opened(answered(view("/demo-app/a.png"), [completed]))).toMatchObject({ images: [], unlisted: false });
  });

  test("takes nothing from a command that only names view_image", () => {
    const search = 'const found = await tools.exec_command({ cmd: "grep -rn view_image /demo-app/a.png src" });\ntext(found.output);';
    const answer = [{ type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\nsrc/review/transcript.ts: view_image" }];
    expect(opened(answered(search, answer))).toMatchObject({ images: [], unlisted: false });
  });

  test("is not fooled by an answer whose text spells out an image part", () => {
    const spelled = { type: "input_text", text: 'Script completed\nOutput:\n{"type":"input_image","image_url":"x"}\n"type": "input_image"' };
    expect(opened(answered(view("/demo-app/a.png"), [spelled]))).toMatchObject({ images: [], unlisted: false });
    const named = { type: "input_text", text: "input_image" };
    expect(opened(answered(view("/demo-app/a.png"), [named]))).toMatchObject({ images: [], unlisted: false });
  });

  test("counts a failed script that still showed an image", () => {
    const source = `${view("/demo-app/a.png")}${view("/demo-app/gone.png")}`;
    expect(opened(answered(source, [failed, picture])).images).toEqual(["/demo-app/a.png", "/demo-app/gone.png"]);
  });

  test("counts a call whose answer is not in the rollout", () => {
    expect(opened(answered(view("/demo-app/a.png"), null)).images).toEqual(["/demo-app/a.png"]);
  });

  test("counts a call whose answer is too long to read", () => {
    const huge = { type: "input_image", image_url: `data:image/png;base64,${"A".repeat(5 * 1024 * 1024)}` };
    expect(opened(answered(view("/demo-app/a.png"), [completed, huge])).images).toEqual(["/demo-app/a.png"]);
  });

  test("keeps the images of the script that was shown them and drops the other's", () => {
    expect(
      opened(answered(view("/demo-app/a.png"), [completed, picture]), answered(view("/demo-app/gone.png"), [failed])).images,
    ).toEqual(["/demo-app/a.png"]);
  });

  test("a script that finds its files as it runs opened images only when it was shown some", () => {
    const source = 'const names = (await tools.exec_command({ cmd: "ls captures" })).output.trim().split("\\n");\nfor (const name of names) await tools.view_image({ path: "captures/" + name });';
    expect(opened(answered(source, [completed, picture, picture]))).toMatchObject({ images: [], unlisted: true });
    expect(opened(answered(source, [completed]))).toMatchObject({ images: [], unlisted: false });
  });

  test("goes by the first answer to a call when a later row answers it again", () => {
    // A rollout can hold a second row for one call. Real ones do, and the copy may have dropped the image.
    const [call, shown] = answered(view("/demo-app/a.png"), [completed, picture]);
    const again = item({ type: "custom_tool_call_output", call_id: `call_${count}`, output: [completed] });
    expect(readTranscript(transcript([asked(), call, shown, again]), "codex").images).toEqual(["/demo-app/a.png"]);
    const [other, text] = answered(view("/demo-app/b.png"), [failed]);
    const late = item({ type: "custom_tool_call_output", call_id: `call_${count}`, output: [completed, picture] });
    expect(readTranscript(transcript([asked(), other, text, late]), "codex").images).toEqual([]);
  });

  test("keeps a plain view_image call, whose answer has no known form", () => {
    expect(readTranscript(transcript([asked(), viewImage("/demo-app/a.png")]), "codex").images).toEqual(["/demo-app/a.png"]);
  });

  test("says images were opened, but not which, for a plain view_image call on a file that is not an image", () => {
    expect(readTranscript(transcript([asked(), viewImage("/demo-app/notes.txt")]), "codex")).toMatchObject({
      images: [],
      unlisted: true,
    });
  });

  test("takes only a row of the host's own for an answer", () => {
    // Another kind of row can carry the same call, and it says nothing of the image.
    const [call, shown] = answered(view("/demo-app/a.png"), [completed, picture]);
    const echo = {
      type: "event_msg",
      payload: { type: "custom_tool_call_output", call_id: `call_${count}`, output: [completed] },
    };
    expect(readTranscript(transcript([asked(), call, echo, shown]), "codex").images).toEqual(["/demo-app/a.png"]);
  });

  test("counts a script that itself speaks of the host's answer rows", () => {
    const source = `// The picture comes back in a custom_tool_call_output row.\n${view("/demo-app/a.png")}`;
    expect(opened(answered(source, [completed, picture])).images).toEqual(["/demo-app/a.png"]);
  });

  test("skips a row that was cut short, though it names view_image", () => {
    const cutShort = '{"type":"response_item","payload":{"type":"function_call","name":"view_image","argum';
    expect(readTranscript(transcript([asked(), viewImage("/demo-app/a.png"), cutShort]), "codex").images).toEqual([
      "/demo-app/a.png",
    ]);
  });

  test("takes nothing from a script that does not name view_image, whatever else its row says", () => {
    const call = item({
      type: "custom_tool_call",
      status: "completed",
      call_id: `call_${++count}`,
      name: "exec",
      input: 'text("/demo-app/a.png");',
      note: "view_image",
    });
    expect(readTranscript(transcript([asked(), call]), "codex")).toMatchObject({ images: [], unlisted: false });
  });
});

describe("the model and effort a reviewer ran on", () => {
  const claudeAnswer = (model: string, effort?: string) => ({
    type: "assistant",
    effort,
    message: { role: "assistant", model, content: [{ type: "text", text: "Findings: 0" }] },
  });
  const turn = (model: string, effort?: string) => ({ type: "turn_context", payload: { model, effort } });
  const ran = (lines: unknown[], host: "claude" | "codex") => {
    const { model, effort } = readTranscript(transcript(lines), host);
    return { model, effort };
  };

  test("are the ones that wrote a Claude Code reviewer's last answer", () => {
    expect(ran([claudeAnswer("model-a", "low"), claudeAnswer("model-b", "high")], "claude")).toEqual({
      model: "model-b",
      effort: "high",
    });
  });

  test("are not taken from a row Claude Code wrote itself", () => {
    expect(ran([claudeAnswer("model-a", "low"), claudeAnswer("<synthetic>")], "claude")).toEqual({
      model: "model-a",
      effort: "low",
    });
  });

  test("leave out the effort when an older Claude Code wrote none", () => {
    expect(ran([claudeAnswer("model-a")], "claude")).toEqual({ model: "model-a", effort: null });
  });

  test("are the ones a Codex reviewer's last turn ran on", () => {
    expect(ran([turn("model-a", "low"), turn("model-b", "high")], "codex")).toEqual({ model: "model-b", effort: "high" });
  });

  test("are not read out of what a Codex reviewer was told or ran", () => {
    const quoted = JSON.stringify(turn("model-b", "high"));
    expect(ran([turn("model-a", "low"), message("user", quoted), script(`text(${quoted})`)], "codex")).toEqual({
      model: "model-a",
      effort: "low",
    });
  });

  test("are null when the transcript names neither or is missing", () => {
    for (const host of ["claude", "codex"] as const) {
      expect(ran([{ type: "user" }], host)).toEqual({ model: null, effort: null });
      expect(readTranscript(join(work.folder, "gone.jsonl"), host)).toMatchObject({ model: null, effort: null });
    }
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
    ["Findings: **3**", 3],
    ["**Findings:** **3**.", 3],
    ["Findings: `3`", 3],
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
