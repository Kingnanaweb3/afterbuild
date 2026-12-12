import { unzipSync, strFromU8 } from "fflate";
import { HttpError } from "../http.js";

/** The small, privacy-trimmed shape we keep from each AI chat. Full transcripts are never stored. */
export type ConversationDigest = {
  id: string;
  title: string;
  created_at: string; // ISO
  updated_at: string | null;
  message_count: number;
  user_message_count: number;
  /** At most ~1200 chars: opening user messages and the first assistant reply. Deleted after classification. */
  excerpt: string;
};

export type ChatSource = "chatgpt" | "claude";

const MAX_EXCERPT = 1200;
const MAX_PIECE = 300;

function clip(s: string, n: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function buildExcerpt(messages: { role: string; text: string }[]): string {
  const parts: string[] = [];
  let users = 0;
  let assistantTaken = false;
  for (const m of messages) {
    if (!m.text.trim()) continue;
    if (m.role === "user" && users < 3) {
      parts.push("User: " + clip(m.text, MAX_PIECE));
      users++;
    } else if (m.role === "assistant" && !assistantTaken) {
      parts.push("AI: " + clip(m.text, MAX_PIECE));
      assistantTaken = true;
    }
    if (users >= 3 && assistantTaken) break;
  }
  const joined = parts.join("\n");
  return joined.length > MAX_EXCERPT ? joined.slice(0, MAX_EXCERPT - 1) + "…" : joined;
}

function isObj(v: unknown): v is Record<string, any> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** ChatGPT export: conversations.json is an array of {title, create_time, update_time, mapping{...}}. */
export function parseChatGPT(data: unknown): ConversationDigest[] {
  if (!Array.isArray(data)) {
    throw new HttpError(422, "unknown_format", "This is not a ChatGPT conversations.json: expected a list of conversations.");
  }
  return data.map((c, i) => {
    if (!isObj(c) || !isObj(c.mapping) || typeof c.create_time !== "number") {
      throw new HttpError(422, "unknown_format",
        `Conversation #${i + 1} is not in ChatGPT's export format (needs "mapping" and a numeric "create_time"). Is this a Claude export?`);
    }
    const nodes = Object.values(c.mapping as Record<string, any>)
      .map((n) => n?.message)
      .filter((m) => isObj(m) && isObj(m.author) && isObj(m.content));
    nodes.sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0));
    const messages = nodes
      .filter((m) => m.author.role === "user" || m.author.role === "assistant")
      .map((m) => ({
        role: m.author.role as string,
        text: Array.isArray(m.content.parts)
          ? m.content.parts.filter((p: unknown) => typeof p === "string").join("\n")
          : typeof m.content.text === "string" ? m.content.text : "",
      }));
    const id = String(c.conversation_id ?? c.id ?? `idx-${i}-${c.create_time}`);
    return {
      id,
      title: clip(String(c.title || "Untitled chat"), 200),
      created_at: new Date(c.create_time * 1000).toISOString(),
      updated_at: typeof c.update_time === "number" ? new Date(c.update_time * 1000).toISOString() : null,
      message_count: messages.length,
      user_message_count: messages.filter((m) => m.role === "user").length,
      excerpt: buildExcerpt(messages),
    };
  });
}

/** Claude export: conversations.json is an array of {uuid, name, created_at, updated_at, chat_messages[]}. */
export function parseClaude(data: unknown): ConversationDigest[] {
  if (!Array.isArray(data)) {
    throw new HttpError(422, "unknown_format", "This is not a Claude conversations.json: expected a list of conversations.");
  }
  return data.map((c, i) => {
    if (!isObj(c) || typeof c.uuid !== "string" || !Array.isArray(c.chat_messages) || typeof c.created_at !== "string") {
      throw new HttpError(422, "unknown_format",
        `Conversation #${i + 1} is not in Claude's export format (needs "uuid", "created_at" and "chat_messages"). Is this a ChatGPT export?`);
    }
    const messages = (c.chat_messages as any[]).map((m) => {
      let text = typeof m?.text === "string" ? m.text : "";
      if (!text && Array.isArray(m?.content)) {
        text = m.content.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n");
      }
      return { role: m?.sender === "human" ? "user" : m?.sender === "assistant" ? "assistant" : "other", text };
    });
    const created = new Date(c.created_at);
    if (isNaN(created.getTime())) {
      throw new HttpError(422, "unknown_format", `Conversation #${i + 1} has an unreadable created_at date.`);
    }
    return {
      id: c.uuid,
      title: clip(String(c.name || "Untitled chat"), 200),
      created_at: created.toISOString(),
      updated_at: typeof c.updated_at === "string" ? new Date(c.updated_at).toISOString() : null,
      message_count: messages.filter((m) => m.role !== "other").length,
      user_message_count: messages.filter((m) => m.role === "user").length,
      excerpt: buildExcerpt(messages),
    };
  });
}

/** Accepts the export zip or conversations.json bytes. Never guesses the source: the caller says which it is. */
export function parseExportBytes(source: ChatSource, bytes: Uint8Array): ConversationDigest[] {
  let jsonText: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes, { filter: (f) => /(^|\/)conversations\.json$/.test(f.name) });
    } catch {
      throw new HttpError(422, "bad_zip", "The zip file could not be opened.");
    }
    const name = Object.keys(files)[0];
    if (!name) throw new HttpError(422, "unknown_format", "The zip has no conversations.json inside.");
    jsonText = strFromU8(files[name]);
  } else {
    jsonText = strFromU8(bytes);
  }
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new HttpError(422, "unknown_format", "The file is not valid JSON or a zip export.");
  }
  return source === "chatgpt" ? parseChatGPT(data) : parseClaude(data);
}
