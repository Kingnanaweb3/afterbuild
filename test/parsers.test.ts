import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { parseChatGPT, parseClaude, parseExportBytes } from "../src/server/importers/conversations.js";

const gpt = [{
  conversation_id: "c-1", title: "Pricing for my invoice tool", create_time: 1767600000, update_time: 1767603600,
  mapping: {
    a: { message: { author: { role: "system" }, content: { parts: ["hidden"] }, create_time: 1 } },
    b: { message: { author: { role: "user" }, content: { parts: ["How should I price " + "x".repeat(500)] }, create_time: 2 } },
    c: { message: { author: { role: "assistant" }, content: { parts: ["Charge monthly."] }, create_time: 3 } },
    d: { message: null },
  },
}];
const claude = [{
  uuid: "u-1", name: "Auth bug", created_at: "2026-03-01T10:00:00Z", updated_at: "2026-03-01T11:00:00Z",
  chat_messages: [
    { sender: "human", text: "Sessions expire" },
    { sender: "assistant", text: "", content: [{ type: "text", text: "Check the cookie domain." }] },
  ],
}];

describe("conversation parsers", () => {
  it("reads a ChatGPT export and keeps only a short excerpt", () => {
    const [c] = parseChatGPT(gpt);
    expect(c).toMatchObject({ id: "c-1", title: "Pricing for my invoice tool", message_count: 2, user_message_count: 1 });
    expect(c.created_at).toBe(new Date(1767600000 * 1000).toISOString());
    expect(c.excerpt).toContain("AI: Charge monthly.");
    expect(c.excerpt).not.toContain("hidden");
    expect(c.excerpt.length).toBeLessThanOrEqual(1200);
    expect(c.excerpt).toContain("…"); // the long user message was clipped
  });

  it("reads a Claude export, including content blocks", () => {
    const [c] = parseClaude(claude);
    expect(c).toMatchObject({ id: "u-1", title: "Auth bug", message_count: 2, user_message_count: 1 });
    expect(c.excerpt).toBe("User: Sessions expire\nAI: Check the cookie domain.");
  });

  it("refuses the wrong format with a clear message instead of guessing", () => {
    expect(() => parseChatGPT(claude)).toThrow(/Is this a Claude export/);
    expect(() => parseClaude(gpt)).toThrow(/Is this a ChatGPT export/);
    expect(() => parseClaude({})).toThrow(/expected a list/);
  });

  it("opens the export zip and finds conversations.json", () => {
    const zip = zipSync({ "export/conversations.json": strToU8(JSON.stringify(claude)), "export/users.json": strToU8("[]") });
    expect(parseExportBytes("claude", zip)).toHaveLength(1);
    expect(() => parseExportBytes("claude", zipSync({ "a.txt": strToU8("hi") }))).toThrow(/no conversations.json/);
    expect(() => parseExportBytes("chatgpt", strToU8("not json"))).toThrow(/not valid JSON/);
  });
});
