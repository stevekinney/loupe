import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Host } from "../hold/store";

export type Turn = {
  host: Host;
  session: string;
  messageId: string;
  at: string;
  cwd: string;
  text: string;
  imageDigests: string[];
};

export type Attachment = { digest: string; extension: string; bytes: Buffer; browserTarget?: string };
type ParsedTurn = Turn & { attachments: Attachment[] };

type Fields = Record<string, unknown>;
const object = (value: unknown): Fields => value && typeof value === "object" ? value as Fields : {};
const string = (value: unknown) => typeof value === "string" ? value : "";
const array = (value: unknown) => Array.isArray(value) ? value : [];
const timestamp = (value: unknown) => {
  const at = Date.parse(string(value));
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
};

function attachment(content: Fields): Attachment | null {
  const source = object(content.source);
  const tagged = string(content.image_url).match(/^data:image\/(png|jpeg|webp);base64,([\s\S]+)$/);
  const format = string(source.media_type).replace(/^image\//, "") || tagged?.[1];
  const data = string(source.data) || tagged?.[2];
  if (!data || !format || !["png", "jpeg", "webp"].includes(format)) return null;
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length) return null;
  return { digest: createHash("sha256").update(bytes).digest("hex"), extension: format, bytes };
}

function visibleText(text: string) {
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
}

export function claudeTurn(row: Fields): ParsedTurn | null {
  const message = object(row.message);
  if (row.type !== "user" || message.role !== "user" || row.isSidechain || row.isMeta ||
      row.isCompactSummary || row.hostSaysNotTyped || row.textNotTyped || row.toolUseResult ||
      row.isVisibleInTranscriptOnly ||
      (row.origin && object(row.origin).kind !== "human")) return null;
  const blocks = array(message.content).map(object);
  if (blocks.some((block) => block.type === "tool_result")) return null;
  const text = visibleText(typeof message.content === "string" ? message.content
    : blocks.filter((block) => block.type === "text").map((block) => string(block.text)).join("\n"));
  const at = timestamp(row.timestamp);
  const session = string(row.sessionId);
  const messageId = string(row.uuid);
  const cwd = string(row.cwd);
  if (!text || !at || !session || !messageId || !cwd) return null;
  const attachments = blocks.filter((block) => block.type === "image").map(attachment).filter((image) => image !== null);
  return {
    host: "claude", at, session, messageId, cwd, text,
    attachments, imageDigests: attachments.map((image) => image.digest),
  };
}

type CodexContext = { session: string; cwd: string; child: boolean; inheritedThrough: number };
const newContext = (): CodexContext => ({ session: "", cwd: "", child: false, inheritedThrough: -1 });

export function codexTurn(row: Fields, context: CodexContext): ParsedTurn | null {
  const payload = object(row.payload);
  if (row.type === "session_meta") {
    context.session = string(payload.id) || string(payload.session_id);
    context.cwd = string(payload.cwd);
    context.inheritedThrough = typeof payload.forked_from_ordinal_exclusive === "number" ? payload.forked_from_ordinal_exclusive - 1 : -1;
    context.child = Boolean(payload.parent_thread_id || payload.agent_role ||
      object(payload.source).subagent || ["exec", "review", "subagent"].includes(string(payload.source)));
    return null;
  }
  if (row.type === "turn_context") {
    context.cwd = string(payload.cwd) || context.cwd;
    return null;
  }
  if (context.child || !context.session || !context.cwd ||
      (typeof row.ordinal === "number" && row.ordinal <= context.inheritedThrough)) return null;
  if (row.type !== "response_item" || payload.type !== "message" || payload.role !== "user") return null;
  const kinds = array(object(payload.internal_chat_message_metadata_passthrough).content_item_kinds);
  const content = array(payload.content).map(object);
  const textBlocks = content.filter((block, index) =>
    block.type === "input_text" && (!kinds.length || kinds[index] === "user.text"));
  const text = visibleText(textBlocks.map((block) => string(block.text)).join("\n"));
  if (!text || /^\s*(?:# AGENTS\.md instructions|<environment_context>|<send_user_message_question_reply>|<subagent_notification>|<user_action>|<turn_aborted>)/i.test(text))
    return null;
  const at = timestamp(row.timestamp);
  const messageId = string(payload.id) || (typeof row.ordinal === "number" ? String(row.ordinal) : at);
  if (!at || !messageId) return null;
  const attachments = content.flatMap((block, index) => {
    if (block.type !== "input_image") return [];
    const image = attachment(block);
    if (!image) return [];
    const wrapper = string(content[index - 1]?.text);
    const target = /The element "(.*?)" that the user selected is outlined/.exec(wrapper)?.[1];
    if (target) image.browserTarget = target;
    return [image];
  });
  return {
    host: "codex", session: context.session, cwd: context.cwd, at, messageId, text,
    attachments, imageDigests: attachments.map((image) => image.digest),
  };
}

function filesIn(folder: string, levels: number, since: number): string[] {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && levels > 0) return filesIn(path, levels - 1, since);
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) return [];
    return (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since ? [path] : [];
  });
}

const claudeRows = '"type"\\s*:\\s*"user"\\s*,\\s*"message"\\s*:\\s*\\{\\s*"role"\\s*:\\s*"user"\\s*,\\s*"content"\\s*:\\s*("|\\[\\s*\\{\\s*"type"\\s*:\\s*"(text|image)")';
const codexRows = '"type"\\s*:\\s*"(session_meta|turn_context)"|"role"\\s*:\\s*"user"';

export async function scanHistory(claudeHome: string, codexHome: string, since: string, visit: (turn: Turn, attachments: Attachment[]) => void) {
  const sinceTime = Date.parse(since);
  const files = {
    claude: filesIn(join(claudeHome, "projects"), 1, sinceTime),
    codex: [
      ...filesIn(join(codexHome, "sessions"), 3, sinceTime),
      ...filesIn(join(codexHome, "archived_sessions"), 0, sinceTime),
    ],
  };
  const stats = { claude: { files: 0, turns: 0, unreadableRows: 0 }, codex: { files: 0, turns: 0, unreadableRows: 0 } };
  for (const host of ["claude", "codex"] as const) {
    stats[host].files = files[host].length;
    // One native, sequential scan per batch. Tool results and assistant rows never reach the JSON parser.
    for (let index = 0; index < files[host].length; index += 200) {
      const child = spawn("rg", [
        "--no-config", "--mmap", "--threads", "1", "--with-filename", "--null", "--no-line-number",
        "--color", "never", "-e", host === "claude" ? claudeRows : codexRows, "--",
        ...files[host].slice(index, index + 200),
      ], { stdio: ["ignore", "pipe", "inherit"] });
      const exit = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      let currentPath = "";
      let context = newContext();
      try {
        for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
          const separator = line.indexOf("\0");
          if (separator < 0) continue;
          const path = line.slice(0, separator);
          if (path !== currentPath) {
            currentPath = path;
            context = newContext();
          }
          let row: Fields;
          try {
            row = object(JSON.parse(line.slice(separator + 1)));
          } catch {
            stats[host].unreadableRows++;
            continue;
          }
          const turn = host === "claude" ? claudeTurn(row) : codexTurn(row, context);
          if (turn && Date.parse(turn.at) >= sinceTime) {
            stats[host].turns++;
            const { attachments, ...source } = turn;
            visit(source, attachments);
          }
        }
      } finally {
        const status = await exit;
        if (status !== 0 && status !== 1) throw new Error(`ripgrep could not scan ${host} history (exit ${status}).`);
      }
    }
  }
  return stats;
}
