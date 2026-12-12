import { describe, expect, it } from "vitest";
import { zipSync, unzipSync, strToU8 } from "fflate";
import * as server from "../src/server/importers/conversations.js";
import * as client from "../public/assets/parse.js";

// The browser reads exports itself and sends only digests, so its parser must agree with the server's.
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

describe("browser parser matches the server parser", () => {
  it("gives the same digests for both export kinds", () => {
    expect(client.parseChatGPT(gpt)).toEqual(server.parseChatGPT(gpt));
    expect(client.parseClaude(claude)).toEqual(server.parseClaude(claude));
  });

  it("refuses the wrong format the same way", () => {
    expect(() => client.parseChatGPT(claude)).toThrow(/Is this a Claude export/);
    expect(() => client.parseClaude(gpt)).toThrow(/Is this a ChatGPT export/);
  });

  it("opens zips and plain JSON files", async () => {
    const zip = zipSync({ "export/conversations.json": strToU8(JSON.stringify(claude)) });
    expect(await client.parseExportFile("claude", zip, unzipSync)).toEqual(server.parseExportBytes("claude", zip));
    const json = strToU8(JSON.stringify(gpt));
    expect(await client.parseExportFile("chatgpt", json, unzipSync)).toEqual(server.parseExportBytes("chatgpt", json));
    await expect(client.parseExportFile("chatgpt", strToU8("not json"), unzipSync)).rejects.toThrow(/not valid JSON/);
  });
});
