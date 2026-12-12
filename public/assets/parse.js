// In-browser copy of src/server/importers/conversations.ts. Your export is read on your own device and only
// short, trimmed digests are sent to Afterbuild. test/client-parse.test.ts checks both give the same result.

const MAX_EXCERPT = 1200;
const MAX_PIECE = 300;

export class ParseError extends Error {}

function clip(s, n) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function buildExcerpt(messages) {
  const parts = [];
  let users = 0;
  let assistantTaken = false;
  for (const m of messages) {
    if (!m.text.trim()) continue;
    if (m.role === "user" && users < 3) { parts.push("User: " + clip(m.text, MAX_PIECE)); users++; }
    else if (m.role === "assistant" && !assistantTaken) { parts.push("AI: " + clip(m.text, MAX_PIECE)); assistantTaken = true; }
    if (users >= 3 && assistantTaken) break;
  }
  const joined = parts.join("\n");
  return joined.length > MAX_EXCERPT ? joined.slice(0, MAX_EXCERPT - 1) + "…" : joined;
}

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseChatGPT(data) {
  if (!Array.isArray(data)) throw new ParseError("This is not a ChatGPT conversations.json: expected a list of conversations.");
  return data.map((c, i) => {
    if (!isObj(c) || !isObj(c.mapping) || typeof c.create_time !== "number") {
      throw new ParseError(`Conversation #${i + 1} is not in ChatGPT's export format (needs "mapping" and a numeric "create_time"). Is this a Claude export?`);
    }
    const nodes = Object.values(c.mapping).map((n) => n?.message).filter((m) => isObj(m) && isObj(m.author) && isObj(m.content));
    nodes.sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0));
    const messages = nodes
      .filter((m) => m.author.role === "user" || m.author.role === "assistant")
      .map((m) => ({
        role: m.author.role,
        text: Array.isArray(m.content.parts) ? m.content.parts.filter((p) => typeof p === "string").join("\n")
          : typeof m.content.text === "string" ? m.content.text : "",
      }));
    const id = String(c.conversation_id ?? c.id ?? `idx-${i}-${c.create_time}`);
    return {
      id, title: clip(String(c.title || "Untitled chat"), 200),
      created_at: new Date(c.create_time * 1000).toISOString(),
      updated_at: typeof c.update_time === "number" ? new Date(c.update_time * 1000).toISOString() : null,
      message_count: messages.length,
      user_message_count: messages.filter((m) => m.role === "user").length,
      excerpt: buildExcerpt(messages),
    };
  });
}

export function parseClaude(data) {
  if (!Array.isArray(data)) throw new ParseError("This is not a Claude conversations.json: expected a list of conversations.");
  return data.map((c, i) => {
    if (!isObj(c) || typeof c.uuid !== "string" || !Array.isArray(c.chat_messages) || typeof c.created_at !== "string") {
      throw new ParseError(`Conversation #${i + 1} is not in Claude's export format (needs "uuid", "created_at" and "chat_messages"). Is this a ChatGPT export?`);
    }
    const messages = c.chat_messages.map((m) => {
      let text = typeof m?.text === "string" ? m.text : "";
      if (!text && Array.isArray(m?.content)) {
        text = m.content.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
      }
      return { role: m?.sender === "human" ? "user" : m?.sender === "assistant" ? "assistant" : "other", text };
    });
    const created = new Date(c.created_at);
    if (isNaN(created.getTime())) throw new ParseError(`Conversation #${i + 1} has an unreadable created_at date.`);
    return {
      id: c.uuid, title: clip(String(c.name || "Untitled chat"), 200),
      created_at: created.toISOString(),
      updated_at: typeof c.updated_at === "string" ? new Date(c.updated_at).toISOString() : null,
      message_count: messages.filter((m) => m.role !== "other").length,
      user_message_count: messages.filter((m) => m.role === "user").length,
      excerpt: buildExcerpt(messages),
    };
  });
}

/**
 * Reads a File (the export .zip or conversations.json) and returns trimmed digests.
 * unzip is fflate's unzipSync, passed in so this module has no imports and runs in Node tests too.
 */
export async function parseExportFile(source, bytes, unzip) {
  let text;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    if (!unzip) throw new ParseError("Zip files need the unzip helper.");
    let files;
    try { files = unzip(bytes, { filter: (f) => /(^|\/)conversations\.json$/.test(f.name) }); }
    catch { throw new ParseError("The zip file could not be opened."); }
    const name = Object.keys(files)[0];
    if (!name) throw new ParseError("The zip has no conversations.json inside.");
    text = new TextDecoder().decode(files[name]);
  } else {
    text = new TextDecoder().decode(bytes);
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new ParseError("The file is not valid JSON or a zip export."); }
  return source === "chatgpt" ? parseChatGPT(data) : parseClaude(data);
}
