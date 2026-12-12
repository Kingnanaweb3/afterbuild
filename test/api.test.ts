import { afterEach, describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { setLlm } from "../src/server/ai/gateway.js";
import { q } from "../src/server/db.js";
import { fakeLlm } from "./fake-llm.js";
import { api, buildAll } from "./helpers.js";

const claudeExport = (n: number) => Array.from({ length: n }, (_, i) => ({
  uuid: `conv-${i}`, name: ["Invoice tool auth bug", "Decide pricing for invoice tool", "Launch the invoice tool", "Idea: token airdrops",
    "Learn Postgres indexes", "Advice on token thing", "Weekly planning", "Token Thing smart contract"][i % 8] + ` #${i}`,
  created_at: new Date(Date.UTC(2026, i % 12, 1 + (i % 27), 10)).toISOString(), updated_at: null,
  chat_messages: [{ sender: "human", text: `Message ${i}` }, { sender: "assistant", text: "Reply" }],
}));

describe("API", () => {
  afterEach(() => setLlm(null));

  it("creates a founder session and rejects requests without it", async () => {
    expect((await api("GET", "/me")).status).toBe(401);
    expect((await api("GET", "/me", { token: "ab_sess_wrong" })).status).toBe(401);
    const bad = await api("POST", "/founders", { body: { stated_goal: "x" } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0]).toMatch(/stated_goal/);
    const r = await api("POST", "/founders", { body: { display_name: "Ada", stated_goal: "Ship one profitable tool" } });
    expect(r.status).toBe(201);
    expect(r.body.session_token).toMatch(/^ab_sess_/);
    const me = await api("GET", "/me", { token: r.body.session_token });
    expect(me.body.founder).toMatchObject({ display_name: "Ada", stated_goal: "Ship one profitable tool" });
    expect(JSON.stringify(me.body)).not.toContain("session_token_hash");
  });

  it("imports a Claude export, classifies it in batches and builds a yearbook", async () => {
    const fake = fakeLlm();
    setLlm(fake.llm);
    const { body: f } = await api("POST", "/founders", { body: { stated_goal: "Ship one profitable tool" } });
    const token = f.session_token;
    const zip = zipSync({ "data/conversations.json": strToU8(JSON.stringify(claudeExport(40))) });
    const imp = await api("POST", "/import/file?source=claude", { token, raw: zip });
    expect(imp.status).toBe(201);
    expect(imp.body).toMatchObject({ imported: 40 });
    // Importing the same file again adds nothing.
    const again = await api("POST", "/import/file?source=claude", { token, raw: zip });
    expect(again.body.imported).toBe(0);
    expect((await api("POST", "/import/file?source=chatgpt", { token, raw: zip })).status).toBe(422);

    const steps = await buildAll(token);
    expect(steps.filter((s) => s.step === "classify")).toHaveLength(4); // 40 events in batches of 10
    const me = await api("GET", "/me", { token });
    const left = await q(`SELECT count(*)::int AS n FROM activity_events WHERE founder_id = $1 AND (metadata ? 'excerpt' OR classified = false)`, [me.body.founder.id]);
    expect(left[0].n).toBe(0); // excerpts are deleted after classification

    const dash = await api("GET", "/dashboard", { token });
    expect(dash.body.headline.projects_found).toBe(2);
    expect(dash.body.projects.map((p: any) => p.name).sort()).toEqual(["Invoice Tool", "Token Thing"]);

    const yb = await api("GET", "/yearbook", { token });
    expect(yb.body.status).toBe("ready");
    const cards = yb.body.chapters.flatMap((c: any) => c.cards);
    expect(cards.find((c: any) => c.card_key === "shipped_stalled_dropped").numbers.shipped).toBe(1);

    // "Show me": evidence for a card resolves to the founder's own events, with no chat text.
    const blockers = cards.find((c: any) => c.card_key === "repeated_blockers");
    const ev = await api("GET", `/events?insight=${cards.find((c: any) => c.card_key === "decision_log").id}`, { token });
    expect(ev.status).toBe(200);
    expect(ev.body.events.length).toBeGreaterThan(0);
    expect(ev.body.events[0].source_link.kind).toBe("claude_conversation");
    expect(ev.body.events[0].metadata.excerpt).toBeUndefined();
    expect(blockers).toBeDefined();
  });

  it("records an AI outage per step without failing the build, and the numbers still render", async () => {
    setLlm(fakeLlm({ failOn: /body text of cards|theme of a founder/ }).llm);
    const { body } = await api("POST", "/sample");
    const steps = await buildAll(body.session_token);
    expect(steps.filter((s) => s.ai_error).map((s) => s.step)).toEqual(["write_1", "write_2", "write_3", "write_opening"]);
    const yb = await api("GET", "/yearbook", { token: body.session_token });
    expect(yb.body.status).toBe("ready");
    expect(yb.body.ai.failed_steps.map((s: any) => s.step)).toEqual(["write_1", "write_2", "write_3", "write_opening"]);
    expect(yb.body.opening.headline).toBe("Your 2026, rebuilt.");
    expect(yb.body.chapters[0].cards[1].numbers.shipped).toBe(5);
  });

  it("shares only chapter 1 and chosen highlights, and hides private cards unless allowed", async () => {
    setLlm(fakeLlm().llm);
    const { body } = await api("POST", "/sample");
    const token = body.session_token;
    await buildAll(token);
    const yb = await api("GET", "/yearbook", { token });
    const slug = yb.body.share.slug;
    expect((await api("GET", `/share/${slug}`)).status).toBe(404); // sharing starts off
    await api("PATCH", "/share", { token, body: { enabled: true, highlights: ["your_pace", "goal_vs_reality"] } });
    const pub = await api("GET", `/share/${slug}`);
    expect(pub.status).toBe(200);
    const keys = pub.body.chapters.flatMap((c: any) => c.cards.map((x: any) => x.card_key));
    expect(keys).toContain("your_pace");
    expect(keys).toContain("timeline");
    expect(keys).not.toContain("decision_log"); // private, chapter 1
    expect(keys).not.toContain("goal_vs_reality"); // private highlight
    expect(keys).not.toContain("agent_record");
    expect(pub.body.stated_goal).toBeNull();
    expect(pub.body.share).toBeNull();
    expect(pub.body.chapters.flatMap((c: any) => c.cards).every((c: any) => c.evidence_event_ids.length === 0)).toBe(true);
    await api("PATCH", "/share", { token, body: { enabled: true, show_private: true, highlights: ["goal_vs_reality"] } });
    const pub2 = await api("GET", `/share/${slug}`);
    expect(pub2.body.chapters.flatMap((c: any) => c.cards.map((x: any) => x.card_key))).toContain("goal_vs_reality");
  });

  it("renames and merges projects, sets tool prices, and deletes all data on request", async () => {
    const { body } = await api("POST", "/sample");
    const token = body.session_token;
    const dash = await api("GET", "/dashboard", { token });
    const [a, b] = dash.body.projects;
    const ren = await api("PATCH", `/projects/${a.id}`, { token, body: { name: "Renamed" } });
    expect(ren.body.name).toBe("Renamed");
    const merged = await api("POST", "/projects/merge", { token, body: { into: a.id, from: [b.id] } });
    expect(merged.body.events_moved).toBeGreaterThan(0);
    expect((await api("GET", "/dashboard", { token })).body.projects).toHaveLength(17);
    const tool = await api("PUT", "/tools/research-agent", { token, body: { is_paid: true, monthly_cost: 15 } });
    expect(tool.body).toMatchObject({ name: "research-agent", is_paid: true, monthly_cost: 15 });
    const me = await api("GET", "/me", { token });
    expect((await api("DELETE", "/me", { token })).status).toBe(200);
    expect((await q(`SELECT 1 FROM activity_events WHERE founder_id = $1`, [me.body.founder.id])).length).toBe(0);
    expect((await api("GET", "/me", { token })).status).toBe(401);
  });

  it("returns clear errors for unknown routes, bad ids and bad JSON", async () => {
    const { body } = await api("POST", "/founders", { body: {} });
    expect((await api("GET", "/nope")).status).toBe(404);
    expect((await api("DELETE", "/health")).status).toBe(405);
    expect((await api("PATCH", "/projects/not-a-uuid", { token: body.session_token, body: { name: "x" } })).status).toBe(400);
    const bad = await api("POST", "/import/conversations", { token: body.session_token, raw: "{oops" });
    expect(bad.body.error.code).toBe("invalid_json");
    const health = await api("GET", "/health");
    expect(health.body).toMatchObject({ ok: true, sample_seeded: true, ai_gateway_configured: false });
    expect(health.body.ai_env_present).toMatchObject({ ANTHROPIC_API_KEY: false, NETLIFY_AI_GATEWAY_KEY: false });
  });
});
