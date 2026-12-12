import { afterEach, describe, expect, it, vi } from "vitest";
import { setLlm } from "../src/server/ai/gateway.js";
import { fakeLlm } from "./fake-llm.js";
import { api, buildAll } from "./helpers.js";

describe("Account, sources and build control routes", () => {
  afterEach(() => { setLlm(null); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("updates the profile, imports GitHub over the API and reports build progress", async () => {
    setLlm(fakeLlm().llm);
    vi.stubEnv("GITHUB_TOKEN", "");
    const { body: f } = await api("POST", "/founders", { body: {} });
    const token = f.session_token;

    // Profile edits are validated, and a new goal queues a rebuild.
    expect((await api("PATCH", "/me", { token, body: { stated_goal: "x" } })).status).toBe(400);
    expect((await api("PATCH", "/me", { token, body: { display_name: "Ada", stated_goal: "Ship one paid tool" } })).body).toEqual({ ok: true });
    expect((await api("GET", "/me", { token })).body.founder).toMatchObject({ display_name: "Ada", stated_goal: "Ship one paid tool" });

    // GitHub import through the API; the token in the body is used once and never stored.
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace("https://api.github.com", "").split("?")[0];
      const routes: Record<string, unknown> = {
        "/users/ada": { login: "ada" },
        "/user": { login: "ada" },
        "/user/repos": [{ name: "quotebot", full_name: "ada/quotebot", fork: false, private: false, html_url: "h", homepage: null,
          has_pages: false, created_at: "2026-02-01T00:00:00Z", pushed_at: "2026-05-01T00:00:00Z", description: null, owner: { login: "ada" } }],
        "/repos/ada/quotebot/commits": [{ sha: "c1", html_url: "u1", commit: { author: { date: "2026-02-02T00:00:00Z" } } }],
        "/repos/ada/quotebot/releases": [],
      };
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ghp_once");
      return new Response(JSON.stringify(routes[path] ?? { message: "Not Found" }), { status: path in routes ? 200 : 404 });
    }));
    expect((await api("POST", "/import/github", { token, body: {} })).status).toBe(400);
    const gh = await api("POST", "/import/github", { token, body: { username: "ada", token: "ghp_once" } });
    expect(gh.status, JSON.stringify(gh.body)).toBe(201);
    expect(gh.body).toMatchObject({ repos_scanned: 1, events_imported: 2, used_token: true });
    const src = await api("GET", "/sources", { token });
    expect(src.body.counts.events).toBe(2);
    expect(src.body.sources.map((s: any) => s.kind)).toContain("github");
    expect(JSON.stringify(src.body)).not.toContain("ghp_once");

    // Build status before, during and after a build, then restart.
    const before = await api("GET", "/build/status", { token });
    expect(before.body.status).not.toBe("ready");
    expect(before.body.remaining_steps).toBeGreaterThan(0);
    await buildAll(token);
    const after = await api("GET", "/build/status", { token });
    expect(after.body).toMatchObject({ status: "ready", remaining_steps: 0, next: null, unclassified_events: 0 });
    const restart = await api("POST", "/build/restart", { token });
    expect(restart.body.ok).toBe(true);
    expect(restart.body.steps.map((s: any) => s.step)).toContain("finalize");
    const queued = await api("GET", "/build/status", { token });
    expect(queued.body.remaining_steps).toBe(restart.body.steps.length);
    expect(queued.body.next).toBe(restart.body.steps[0].label);
  });

  it("answers 503 ai_unavailable when AI Gateway isn't there, instead of a crash", async () => {
    setLlm(null);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { body: f } = await api("POST", "/founders", { body: {} });
    const token = f.session_token;
    const convs = [{ uuid: "x1", name: "Invoice tool", created_at: "2026-03-01T10:00:00Z", updated_at: null,
      chat_messages: [{ sender: "human", text: "hi" }, { sender: "assistant", text: "hello" }] }];
    expect((await api("POST", "/import/file?source=claude", { token, raw: JSON.stringify(convs) })).status).toBe(201);
    const r = await api("POST", "/build/step", { token });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("ai_unavailable");
  });

  it("gives a sample copy a yearbook to build or read, never a missing one", async () => {
    const { body: s } = await api("POST", "/sample");
    const yb = await api("GET", "/yearbook", { token: s.session_token });
    expect(yb.status).toBe(200);
    expect(["building", "ready"]).toContain(yb.body.status);
  });
});
