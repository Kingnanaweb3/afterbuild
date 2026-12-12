import { describe, expect, it } from "vitest";
import { handleMcp } from "../src/server/mcp/http.js";
import { api } from "./helpers.js";

async function rpc(key: string | null, method: string, params: unknown = {}, id = 1) {
  const res = await handleMcp(new Request("https://afterbuild.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  }));
  return { status: res.status, body: await res.json() as any };
}

describe("MCP server", () => {
  it("refuses calls without a valid API key", async () => {
    expect((await rpc(null, "tools/list")).status).toBe(401);
    expect((await rpc("ab_live_nope", "tools/list")).status).toBe(401);
  });

  it("lists six tools and logs a task that shows up in the agent record straight away", async () => {
    const { body: s } = await api("POST", "/sample");
    const token = s.session_token;
    const k = await api("POST", "/keys", { token, body: { name: "Test agent" } });
    expect(k.status).toBe(201);
    expect(k.body.key).toMatch(/^ab_live_/);
    expect(k.body.config.claude_code).toContain("https://afterbuild.test/mcp");
    const key = k.body.key;

    const init = await rpc(key, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("afterbuild");

    const list = await rpc(key, "tools/list");
    expect(list.body.result.tools.map((t: any) => t.name).sort()).toEqual(
      ["generate_review", "get_agent_history", "get_completed_tasks", "get_productivity_stats", "get_tool_usage", "log_activity"]);

    const before = (await api("GET", "/dashboard", { token })).body.headline.agent_tasks_recorded;
    const logged = await rpc(key, "tools/call", { name: "log_activity", arguments: {
      agent_name: "demo-agent", task: "Draft launch email", outcome: "completed", project: "QuoteBot", tools_used: ["gmail"], role: "writing" } });
    expect(logged.body.result.isError).toBeFalsy();
    expect(logged.body.result.structuredContent.ok).toBe(true);
    const dash = (await api("GET", "/dashboard", { token })).body;
    expect(dash.headline.agent_tasks_recorded).toBe(before + 1);
    expect(dash.recent_agent_tasks[0]).toMatchObject({ agent: "demo-agent", task: "Draft launch email" });
    // The QuoteBot project was matched, not duplicated.
    expect(dash.projects.filter((p: any) => p.name === "QuoteBot")).toHaveLength(1);

    const hist = await rpc(key, "tools/call", { name: "get_agent_history", arguments: { agent_name: "demo-agent" } });
    expect(hist.body.result.structuredContent.count).toBe(1);
    const usage = await rpc(key, "tools/call", { name: "get_tool_usage", arguments: { agent_name: "demo-agent" } });
    expect(usage.body.result.structuredContent.by_agent["demo-agent"]).toEqual([{ tool: "gmail", uses: 1 }]);
    const stats = await rpc(key, "tools/call", { name: "get_productivity_stats", arguments: {} });
    expect(stats.body.result.structuredContent.by_agent.length).toBe(4);
    expect(stats.body.result.structuredContent.period).toMatchObject({ start: "2026-01-01", end: "2026-12-31" });
    // A narrower range counts only the tasks inside it, and a range that ends before it starts is refused.
    const narrow = await rpc(key, "tools/call", { name: "get_productivity_stats", arguments: { start: "2026-01-01", end: "2026-01-31" } });
    expect(narrow.body.result.structuredContent.period).toMatchObject({ start: "2026-01-01", end: "2026-01-31" });
    const total = (r: any) => r.body.result.structuredContent.by_agent.reduce((n: number, a: any) => n + Number(a.tasks ?? a.total ?? 0), 0);
    expect(total(narrow)).toBeLessThan(total(stats));
    const backwards = await rpc(key, "tools/call", { name: "get_productivity_stats", arguments: { start: "2026-05-01", end: "2026-04-01" } });
    expect(backwards.body.result?.isError ?? Boolean(backwards.body.error)).toBe(true);

    // generate_review can switch the period and queue a rebuild.
    const gen = await rpc(key, "tools/call", { name: "generate_review", arguments: { start: "2026-07-01", end: "2026-09-30" } });
    expect(gen.body.result.isError).toBeFalsy();
    expect(gen.body.result.structuredContent.period).toMatchObject({ start: "2026-07-01", end: "2026-09-30", label: "Q3 2026" });
    expect((await api("GET", "/period", { token })).body.period).toMatchObject({ start: "2026-07-01", end: "2026-09-30" });

    const bad = await rpc(key, "tools/call", { name: "log_activity", arguments: { agent_name: "x", task: "y", outcome: "maybe" } });
    expect(bad.body.result?.isError ?? Boolean(bad.body.error)).toBe(true);

    // Revoked keys stop working.
    await api("DELETE", `/keys/${k.body.id}`, { token });
    expect((await rpc(key, "tools/list")).status).toBe(401);
  });
});
